// A stand-in for the chrome.* APIs the side panel calls, kept in memory: storage areas, tabs,
// windows, scripting, runtime messages and their events. The panel's own modules run against it
// unchanged; a test reads what the panel asked for in `calls` and answers through `answer`.
import fs from 'node:fs';

const MANIFEST = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));

/** @typedef {(...args: unknown[]) => unknown} Listener */

/** A chrome.events.Event: listeners added, removed and fired by the test. */
export class FakeEvent {
  /** @type {Listener[]} */
  listeners = [];
  /** @param {Listener} fn */
  addListener(fn) {
    this.listeners.push(fn);
  }
  /** @param {Listener} fn */
  removeListener(fn) {
    this.listeners = this.listeners.filter((l) => l !== fn);
  }
  /** @param {Listener} fn */
  hasListener(fn) {
    return this.listeners.includes(fn);
  }
  /** @param {...unknown} args */
  fire(...args) {
    return this.listeners.map((fn) => fn(...args));
  }
}

/** @param {unknown} v */
const copy = (v) => (v === undefined ? undefined : structuredClone(v));

/**
 * A chrome.storage area: values are copied in and out, as Chrome serializes them.
 * @param {string} areaName
 * @param {FakeEvent} onChanged storage.onChanged, fired with (changes, areaName)
 */
function storageArea(areaName, onChanged) {
  /** @type {Map<string, unknown>} */
  const data = new Map();
  /** @param {Record<string, { oldValue?: unknown, newValue?: unknown }>} changes */
  const changed = (changes) => {
    if (Object.keys(changes).length) onChanged.fire(changes, areaName);
  };
  return {
    data,
    /** @param {string | string[] | Record<string, unknown> | null} [keys] */
    async get(keys) {
      /** @type {Record<string, unknown>} */
      const out = {};
      if (keys == null) {
        for (const [k, v] of data) out[k] = copy(v);
      } else if (typeof keys === 'string' || Array.isArray(keys)) {
        for (const k of [keys].flat()) if (data.has(k)) out[k] = copy(data.get(k));
      } else {
        for (const [k, fallback] of Object.entries(keys))
          out[k] = data.has(k) ? copy(data.get(k)) : fallback;
      }
      return out;
    },
    /** @param {Record<string, unknown>} items */
    async set(items) {
      /** @type {Record<string, { oldValue?: unknown, newValue?: unknown }>} */
      const changes = {};
      for (const [k, v] of Object.entries(items)) {
        changes[k] = { oldValue: copy(data.get(k)), newValue: copy(v) };
        data.set(k, copy(v));
      }
      changed(changes);
    },
    /** @param {string | string[]} keys */
    async remove(keys) {
      /** @type {Record<string, { oldValue?: unknown }>} */
      const changes = {};
      for (const k of [keys].flat()) {
        if (data.has(k)) changes[k] = { oldValue: copy(data.get(k)) };
        data.delete(k);
      }
      changed(changes);
    },
    async clear() {
      await this.remove([...data.keys()]);
    },
    async getKeys() {
      return [...data.keys()];
    },
  };
}

/**
 * @typedef {{ id: number, url?: string, pendingUrl?: string, windowId?: number, active?: boolean,
 *   status?: string, openerTabId?: number, title?: string }} FakeTab
 * @typedef {{ target: { tabId: number, frameIds?: number[], allFrames?: boolean, documentIds?: string[] },
 *   files?: string[], func?: Function, args?: unknown[], world?: string }} Injection
 * @typedef {{ frameId: number, documentId?: string, result?: unknown }} InjectionResult
 */

/** A fresh set of chrome.* stand-ins with nothing stored, one normal window and no tab. */
export function makeChrome() {
  /** @type {{ api: string, args: unknown[] }[]} */
  const calls = [];
  /** @param {string} api @param {unknown[]} args */
  const note = (api, args) => calls.push({ api, args });
  /** @type {Map<number, FakeTab>} */
  const tabs = new Map();
  let nextTab = 100;
  let nextWindow = 10;
  /** @type {Map<number, { id: number, type: string, focused: boolean, state?: string, left?: number, top?: number, width?: number, height?: number }>} */
  const windows = new Map([[1, { id: 1, type: 'normal', focused: true }]]);
  let currentWindow = 1;
  let focusedWindow = 1;
  let currentTab = /** @type {FakeTab | undefined} */ (undefined);

  const answer = {
    /** What chrome.scripting.executeScript resolves to: one top frame with no result, unless the test says. */
    executeScript:
      /** @type {(injection: Injection) => InjectionResult[] | Promise<InjectionResult[]>} */ (
        () => [{ frameId: 0, documentId: 'doc-0', result: undefined }]
      ),
    /** What chrome.tabs.sendMessage resolves to. */
    tabMessage: /** @type {(tabId: number, message: unknown, options?: unknown) => unknown} */ (
      () => undefined
    ),
    /** What chrome.runtime.sendMessage resolves to. */
    runtimeMessage: /** @type {(message: unknown) => unknown} */ (() => undefined),
    /** Whether chrome.permissions.contains says yes. */
    permission: /** @type {(query: unknown) => boolean} */ (() => true),
  };

  /** @typedef {{ name: string, onMessage: FakeEvent, onDisconnect: FakeEvent, sent: unknown[], postMessage: (message: unknown) => void, disconnect: () => void }} FakePort */
  /** @type {FakePort[]} */
  const ports = [];
  const storageChanged = new FakeEvent();
  const events = {
    tabs: {
      onUpdated: new FakeEvent(),
      onRemoved: new FakeEvent(),
      onCreated: new FakeEvent(),
      onActivated: new FakeEvent(),
      onAttached: new FakeEvent(),
      onDetached: new FakeEvent(),
    },
    windows: {
      onFocusChanged: new FakeEvent(),
      onBoundsChanged: new FakeEvent(),
      onRemoved: new FakeEvent(),
    },
    runtime: { onMessage: new FakeEvent(), onConnect: new FakeEvent() },
    permissions: { onAdded: new FakeEvent(), onRemoved: new FakeEvent() },
  };

  /** @param {number} id */
  const tabOrThrow = (id) => {
    const tab = tabs.get(id);
    if (!tab) throw new Error(`No tab with id: ${id}.`);
    return tab;
  };
  /** @param {number} id */
  const windowOrThrow = (id) => {
    const win = windows.get(id);
    if (!win) throw new Error(`No window with id: ${id}.`);
    return win;
  };

  const api = {
    storage: {
      local: storageArea('local', storageChanged),
      session: storageArea('session', storageChanged),
      managed: storageArea('managed', storageChanged),
      onChanged: storageChanged,
    },
    runtime: {
      id: 'test-extension-id',
      lastError: undefined,
      getManifest: () => structuredClone(MANIFEST),
      /** @param {string} path */
      getURL: (path) => `chrome-extension://test-extension-id/${path.replace(/^\//, '')}`,
      /** @param {unknown} message */
      async sendMessage(message) {
        note('runtime.sendMessage', [message]);
        return answer.runtimeMessage(message);
      },
      /** @param {{ name?: string }} [info] */
      connect(info) {
        note('runtime.connect', [info]);
        /** @type {FakePort} */
        const port = {
          name: info?.name ?? '',
          onMessage: new FakeEvent(),
          onDisconnect: new FakeEvent(),
          /** @type {unknown[]} */
          sent: [],
          /** @param {unknown} message */
          postMessage(message) {
            port.sent.push(message);
          },
          disconnect() {
            note('port.disconnect', [port.name]);
          },
        };
        ports.push(port);
        return port;
      },
      reload() {
        note('runtime.reload', []);
      },
      onMessage: events.runtime.onMessage,
      onConnect: events.runtime.onConnect,
    },
    tabs: {
      /** @param {number} id */
      async get(id) {
        return { ...tabOrThrow(id) };
      },
      async getCurrent() {
        return currentTab ? { ...currentTab } : undefined;
      },
      /** @param {{ active?: boolean, currentWindow?: boolean, windowId?: number, url?: string }} query */
      async query(query) {
        note('tabs.query', [query]);
        return [...tabs.values()]
          .filter((t) => query.active === undefined || !!t.active === query.active)
          .filter((t) => !query.currentWindow || t.windowId === currentWindow)
          .filter((t) => query.windowId === undefined || t.windowId === query.windowId)
          .map((t) => ({ ...t }));
      },
      /** @param {{ url?: string, active?: boolean, windowId?: number, openerTabId?: number }} props */
      async create(props) {
        note('tabs.create', [props]);
        const tab = {
          id: nextTab++,
          windowId: currentWindow,
          active: props.active ?? true,
          status: 'loading',
          ...props,
        };
        tabs.set(tab.id, tab);
        return { ...tab };
      },
      /** @param {number} id @param {Partial<FakeTab>} props */
      async update(id, props) {
        note('tabs.update', [id, props]);
        Object.assign(tabOrThrow(id), props);
        return { ...tabOrThrow(id) };
      },
      /** @param {number | number[]} ids */
      async remove(ids) {
        note('tabs.remove', [ids]);
        for (const id of [ids].flat()) tabs.delete(id);
      },
      /** @param {number} tabId @param {unknown} message @param {unknown} [options] */
      async sendMessage(tabId, message, options) {
        note('tabs.sendMessage', [tabId, message, options]);
        return answer.tabMessage(tabId, message, options);
      },
      ...events.tabs,
    },
    windows: {
      async getCurrent() {
        return { ...windowOrThrow(currentWindow) };
      },
      /** @param {{ windowTypes?: string[] }} [filter] */
      async getLastFocused(filter) {
        note('windows.getLastFocused', [filter]);
        return { ...windowOrThrow(focusedWindow) };
      },
      /** @param {Record<string, unknown>} props */
      async create(props) {
        note('windows.create', [props]);
        const win = {
          id: nextWindow++,
          type: String(props.type ?? 'normal'),
          focused: true,
          ...props,
        };
        windows.set(win.id, win);
        return { ...win };
      },
      /** @param {number} id @param {Record<string, unknown>} props */
      async update(id, props) {
        note('windows.update', [id, props]);
        Object.assign(windowOrThrow(id), props);
        return { ...windowOrThrow(id) };
      },
      /** @param {number} id */
      async remove(id) {
        note('windows.remove', [id]);
        windows.delete(id);
      },
      ...events.windows,
    },
    scripting: {
      /** @param {Injection} injection */
      async executeScript(injection) {
        note('scripting.executeScript', [injection]);
        return answer.executeScript(injection);
      },
    },
    sidePanel: {
      /** @param {unknown} options */
      async open(options) {
        note('sidePanel.open', [options]);
      },
      /** @param {unknown} options */
      async close(options) {
        note('sidePanel.close', [options]);
      },
    },
    permissions: {
      /** @param {unknown} query */
      async contains(query) {
        return answer.permission(query);
      },
      ...events.permissions,
    },
  };

  return {
    api,
    calls,
    answer,
    events,
    ports,
    tabs,
    windows,
    /** The calls made to one API, by name ('scripting.executeScript', 'tabs.update', …). @param {string} name */
    callsTo: (name) => calls.filter((c) => c.api === name).map((c) => c.args),
    /** Open a tab (in the current window unless it says), as Chrome would have it. @param {Partial<FakeTab> & { id: number }} tab */
    openTab(tab) {
      const t = { windowId: currentWindow, status: 'complete', ...tab };
      tabs.set(t.id, t);
      return t;
    },
    /** @param {number} id */
    setCurrentWindow(id) {
      currentWindow = id;
    },
    /** @param {number} id */
    setFocusedWindow(id) {
      focusedWindow = id;
    },
    /** What chrome.tabs.getCurrent gives: the panel's own tab when it is open as a page. @param {FakeTab | undefined} tab */
    setCurrentTab(tab) {
      currentTab = tab;
    },
  };
}

/** @typedef {ReturnType<typeof makeChrome>} FakeChrome */
