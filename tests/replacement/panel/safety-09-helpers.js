// Fakes for safety-09.test.js beyond harness.js: the quote page behind chrome.scripting (the page kit
// in each frame), the panel with a quote in front or opened as the extension opens it, the sounds it
// plays, and the browser's origin private file system, where the developer recording keeps its files.
import fs from 'node:fs';
import vm from 'node:vm';
import { expect, vi } from 'vitest';
import { amwins } from '../../../src/carriers/amwins.js';
import { readScripts } from '../content/injected.js';
import { FakeEvent, makeChrome } from './chrome-fake.js';
import { loadPanel, put } from './harness.js';

/** @typedef {import('./chrome-fake.js').FakeChrome} FakeChrome */
/** @typedef {{ frameId: number, kit: Record<string, unknown> | null }} PageFrame  a frame of the quote tab, and the kit it holds (null: none) */

/** A Progressive quote tab on one of its pages. @param {number} id @param {string} [page] */
export const quoteTab = (id, page = 'AddVehicle') => ({
  id,
  url: `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${page}`,
});

/** A carrier with only the fields a test needs. @param {Record<string, unknown>} c */
export const carrierOf = (c) =>
  /** @type {import('../../../types.js').CarrierConfig} */ (/** @type {unknown} */ (c));

/** What the kit gives back for a frame it filled, with only the parts a test needs. @param {Record<string, unknown>[]} frames */
export const framesOf = (...frames) =>
  /** @type {import('../../../types.js').FillReport[]} */ (
    /** @type {unknown} */ (
      frames.map((f) => ({
        fields: 1,
        filled: [],
        kept: [],
        failed: [],
        noData: [],
        leftRequired: [],
        unknown: [],
        actions: [],
        ...f,
      }))
    )
  );

/** A recorder's message as the panel takes it, with only the fields a test needs. @param {Record<string, unknown>} m */
export const message = (m) =>
  /** @type {import('../../../types.js').PanelMessage} */ (/** @type {unknown} */ (m));

/** A value as stored and read back (plain data). @param {unknown} v */
export const plain = (v) => JSON.parse(JSON.stringify(v));

/**
 * The quote page behind chrome.scripting.executeScript: an injected function runs in each frame with
 * that frame's kit as globalThis.__raterKit (read as the call begins, as the panel's functions do);
 * files put in are taken as loaded. Unhandled frame errors are recorded for the assertions
 * and propagated to the panel. `frames` is read on every call.
 * `answers`: what each call's frames gave back, in order.
 * @param {FakeChrome} chrome
 * @param {() => PageFrame[]} frames
 */
export function fakePage(chrome, frames) {
  /** @type {unknown[]} */
  const thrown = [];
  /** @type {Promise<{ frameId: number, result?: unknown }[]>[]} */
  const answers = [];
  const holder = /** @type {{ __raterKit?: unknown }} */ (/** @type {unknown} */ (globalThis));
  chrome.answer.executeScript = (injection) => {
    const named = injection.target.frameIds;
    const here = frames().filter((f) => !named || named.includes(f.frameId));
    const func = /** @type {((...args: unknown[]) => unknown) | undefined} */ (injection.func);
    const answered = Promise.all(
      here.map(async (f) => {
        const where = { frameId: f.frameId, documentId: `doc-${f.frameId}` };
        if (!func) return { ...where, result: undefined };
        let answer;
        holder.__raterKit = f.kit ? { version: 'test', build: '1', ...f.kit } : undefined;
        try {
          answer = func(...(injection.args ?? []));
        } catch (error) {
          thrown.push(error);
          throw error;
        } finally {
          delete holder.__raterKit;
        }
        return { ...where, result: await answer };
      }),
    );
    if (func) answers.push(answered);
    return answered;
  };
  return { thrown, answers };
}

/** A kit on a quiet page that answers nothing: what the panel asks around a fill. */
export const QUIET_KIT = {
  busy: () => false,
  signature: () => 'same',
  capture: () => null,
  timeline: () => null,
  decisionSnapshot: () => null,
  progress: () => null,
  present: () => [],
};

/** Promise jobs, and what Chrome's stand-ins answer, a few rounds (setImmediate stays real). */
export async function flush(rounds = 6) {
  for (let i = 0; i < rounds; i++)
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
}

/**
 * Timers and the clock faked; setImmediate and promise jobs stay real (flush). What an earlier panel
 * of the same test still waited for is dropped: the modules read the one `chrome` on the page.
 */
function fakeTimers() {
  if (vi.isFakeTimers()) vi.clearAllTimers();
  else
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
}

/** The browser pieces jsdom lacks: scrolling into view, the motion setting, the panel's width watcher. */
function browserPieces() {
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
}

// What an opened panel listens to on its page (sidepanel.js), which outlives the page's content here.
/** @type {(() => void)[]} */
let unlisten = [];
/** The last opened panel's own listeners on the page go with it. */
function stopListening() {
  for (const off of unlisten.splice(0)) off();
}
/** Notes each listener the panel puts on its page from now, for stopListening. */
function watchListeners() {
  for (const target of [document, window]) {
    const add = target.addEventListener;
    const own = Object.getOwnPropertyDescriptor(target, 'addEventListener');
    Object.defineProperty(target, 'addEventListener', {
      configurable: true,
      writable: true,
      value(/** @type {Parameters<typeof add>} */ ...args) {
        unlisten.push(() => target.removeEventListener(args[0], args[1], args[2]));
        return add.apply(target, args);
      },
    });
    unlisten.push(() => {
      if (own) Object.defineProperty(target, 'addEventListener', own);
      else Reflect.deleteProperty(target, 'addEventListener');
    });
  }
}

/** What the panels of a test still had under way ends with it: the next test's page is never asked. */
export async function closePanels() {
  await flush();
  stopListening();
  Reflect.deleteProperty(globalThis.navigator, 'storage');
  Reflect.deleteProperty(HTMLAnchorElement.prototype, 'click');
  if (vi.isFakeTimers()) vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
}

/** A control of the panel's page, by id. @template {HTMLElement} T @param {string} id @returns {T} */
export function control(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`no #${id} on the panel's page`);
  return /** @type {T} */ (el);
}

/** Mounts the page view's list (#report), the dock (#fill-stop) and Settings' boxes, as sidepanel.js does. @param {Awaited<ReturnType<typeof loadPanel>>} panel */
async function mountViews({ usagePanel, assistant }) {
  const { mountSettings } = await import('../../../sidepanel/panel/settings-view.jsx');
  const { mountFeed } = await import('../../../sidepanel/panel/feed-view.jsx');
  const { mountDock } = await import('../../../sidepanel/panel/steps-view.jsx');
  const { flushSync } = await import('react-dom');
  const none = () => {};
  flushSync(() => {
    mountFeed(control('feed-root'), {
      setFilter: none,
      showPast: none,
      toggleKey: none,
      clearMarks: none,
    });
    mountDock(control('dock-root'), {
      fill: none,
      stop: none,
      next: none,
      lookRight: none,
      approve: none,
      defaults: none,
      summary: none,
      alt: none,
    });
    mountSettings(control('settings'), {
      done: none,
      ...usagePanel.settingsActs(),
      ...assistant.aiActs(),
      testRun: none,
      capture: none,
      devrec: null,
    });
  });
  for (
    let i = 0;
    i < 20 && !(document.getElementById('report') && document.getElementById('fill-stop'));
    i++
  )
    await flush(1);
  expect([document.getElementById('report'), document.getElementById('fill-stop')]).not.toContain(
    null,
  );
}

/** An intake record with nothing on it but what a test gives. @param {Record<string, unknown>} [extra] */
export const recordOf = (extra = {}) => ({
  applicant: { name: 'Avery Freight' },
  garaging: {},
  operations: {},
  vehicles: [],
  trailers: [],
  drivers: [],
  coverage: {},
  claims: {},
  notes: {},
  ...extra,
});

/** An intake as the panel keeps it, with this record. @param {Record<string, unknown>} [record] */
export const intakeOf = (record = recordOf()) => ({
  intakeId: 'intake-A',
  fileName: 'client.pdf',
  stats: { filled: 3, total: 10 },
  record,
  warnings: [],
  done: [],
  agentEdited: [],
});

/**
 * The panel with an intake loaded and its quote tab in front (tab 7, this intake's), the page's
 * answers shown. Timers are faked: advance them with `vi`. Nothing fills by itself unless `switches`
 * say so. `kit` is the page's kit in its top frame; a test changes its methods or `page.frames`.
 * @param {{ carrier?: Record<string, unknown>, record?: Record<string, unknown>, url?: string, tabId?: number,
 *   switches?: Record<string, boolean>, chrome?: FakeChrome, kit?: Record<string, unknown> }} [options]
 */
export async function quotePanel({
  carrier = { id: 'progressive', name: 'Progressive' },
  record = recordOf(),
  url = quoteTab(7, 'Quote').url,
  tabId = 7,
  switches = {},
  chrome = makeChrome(),
  kit = {},
} = {}) {
  await flush();
  fakeTimers();
  browserPieces();
  const panel = await loadPanel({ chrome });
  await mountViews(panel);
  const { state } = panel.core;
  panel.usageLog.startSession('intake-A');
  /** @type {Record<string, unknown>[]} */
  const logged = [];
  panel.usageLog.onLogged((events) =>
    logged.push(...events.map((e) => /** @type {Record<string, unknown>} */ (e))),
  );
  put(state, {
    intake: intakeOf(record),
    tab: { id: tabId, url, carrier },
    active: { drivers: 0, vehicles: 0, trailers: 0 },
    view: 'page',
    switches: {
      autoPages: false,
      autoFollowUps: false,
      autoAdvance: false,
      checkBeforeContinue: false,
      overwrite: false,
      finishSound: true,
      turnSound: false,
      ...switches,
    },
  });
  state.quoteOwners.set(tabId, 'intake-A');
  chrome.openTab({ id: tabId, url, active: true });
  const page = { kit, frames: /** @type {PageFrame[] | null} */ (null) };
  const { thrown, answers } = fakePage(
    chrome,
    () => page.frames ?? [{ frameId: 0, kit: page.kit }],
  );
  return { ...panel, chrome, state, logged, page, thrown, answers, carrier: carrierOf(carrier) };
}

/**
 * The panel as the extension opens it: its modules (loadPanel), then its page script (sidepanel.js),
 * which wires the page's controls, draws every view and starts. Resolves once it has read the tabs.
 * Timers are faked, so its uploads and counts never run by themselves.
 * @param {{ chrome?: FakeChrome }} [options]
 */
export async function openPanel({ chrome = makeChrome() } = {}) {
  await flush();
  fakeTimers();
  browserPieces();
  const api = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (chrome.api));
  api.commands ??= { onCommand: new FakeEvent() };
  for (const group of Object.values(chrome.events))
    for (const event of Object.values(group)) event.listeners = [];
  stopListening();
  const before = chrome.callsTo('tabs.query').length;
  const panel = await loadPanel({ chrome });
  watchListeners();
  await import('../../../sidepanel/sidepanel.js');
  for (let i = 0; i < 80 && chrome.callsTo('tabs.query').length === before; i++) await flush(1);
  expect(chrome.callsTo('tabs.query').length).toBeGreaterThan(before);
  await flush(20);
  return { ...panel, chrome, state: panel.core.state };
}

/** A stand-in Chrome with the agent's settings saved on this computer. @param {Record<string, unknown>} settings */
export function withSettings(settings) {
  const chrome = makeChrome();
  chrome.api.storage.local.data.set('settings', settings);
  return chrome;
}

/** Every text held anywhere in a value (the panel's state: its records, maps and sets), the page's own elements aside. @param {unknown} value @returns {string[]} */
export function textsIn(value) {
  const seen = new Set();
  /** @type {string[]} */
  const texts = [];
  /** @param {unknown} v */
  const read = (v) => {
    if (typeof v === 'string') texts.push(v);
    if (!v || typeof v !== 'object' || v instanceof Node || ArrayBuffer.isView(v) || seen.has(v))
      return;
    seen.add(v);
    if (v instanceof Map) for (const entry of v) read(entry);
    else if (v instanceof Set) v.forEach(read);
    else
      for (const [key, x] of Object.entries(v)) {
        texts.push(key);
        read(x);
      }
  };
  read(value);
  return texts;
}

/**
 * The page's <audio>: what was played, in order, as [file, the second it began at]. `refuse`: Chrome
 * refuses to play, as before anyone has clicked in the panel.
 */
export function fakeAudio({ refuse = false } = {}) {
  const heard = { played: /** @type {[string, number][]} */ ([]), made: 0 };
  vi.stubGlobal(
    'Audio',
    class {
      /** @param {string} src */
      constructor(src) {
        heard.made++;
        this.src = src;
        this.currentTime = 0;
        this.preload = '';
      }

      play() {
        heard.played.push([this.src, this.currentTime]);
        this.currentTime = 2;
        return refuse ? Promise.reject(new Error('NotAllowedError')) : Promise.resolve();
      }
    },
  );
  return heard;
}

/**
 * The panel's own tones (WebAudio), which jsdom lacks: how many were played, a tone being the notes
 * started together (two, one after the other).
 */
export function fakeTones() {
  let notes = 0;
  const param = { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} };
  vi.stubGlobal(
    'AudioContext',
    class {
      currentTime = 0;
      destination = {};
      async resume() {}
      createOscillator() {
        return {
          frequency: { ...param },
          connect: (/** @type {unknown} */ to) => to,
          start: () => {
            notes++;
          },
          stop() {},
        };
      }
      createGain() {
        return { gain: { ...param }, connect: (/** @type {unknown} */ to) => to };
      }
    },
  );
  return {
    get played() {
      return notes / 2;
    },
  };
}

/**
 * The files the panel saves to Downloads (a link to an object URL, clicked), kept instead: `files(n)`
 * is the n-th one unzipped, each text by its name in the zip's folder.
 */
export function fakeDownloads() {
  /** @type {Blob[]} */
  const blobs = [];
  vi.stubGlobal(
    'URL',
    class extends URL {
      /** @param {Blob} blob */
      static createObjectURL(blob) {
        return `blob:test/${blobs.push(blob)}`;
      }
      static revokeObjectURL() {}
    },
  );
  HTMLAnchorElement.prototype.click = function click() {};
  return {
    blobs,
    /** @param {number} n */
    async files(n) {
      const { unzipSync, strFromU8 } = await import('../../../lib/fflate.mjs');
      const zip = unzipSync(new Uint8Array(await blobs[n].arrayBuffer()));
      return Object.fromEntries(
        Object.entries(zip).map(([name, bytes]) => [
          name.split('/').slice(1).join('/'),
          strFromU8(bytes),
        ]),
      );
    },
  };
}

/** An intake PDF of test/fixtures as the file picker hands it over, and pdf.js able to read it in this thread (jsdom has no Worker). @param {string} [fixture] */
export async function pdfFile(fixture = 'sample-intake.pdf') {
  vi.stubGlobal('pdfjsWorker', await import('../../../lib/pdf.worker.min.mjs'));
  return new File([fs.readFileSync(`test/fixtures/${fixture}`)], fixture, {
    type: 'application/pdf',
  });
}

/**
 * The usage recorder as the panel puts it into an AmWINS page (the files ensureRecorder injects, in
 * their order: AmWINS's page adapter, the field keys, the recorder), run on a page holding `html` at
 * `path`: each edit ([control's id, its new value]) is made, then the recorder polled. Gives the
 * field_changes messages it sent for each. It runs on the test's one page, so before any panel of
 * the test is loaded there.
 * @param {string} html
 * @param {string} path
 * @param {[string, string][]} edits
 */
export async function recordedOn(html, path, edits) {
  fakeTimers();
  const { core, usage, chrome } = await loadPanel();
  if (!chrome) throw new Error('no stand-in chrome');
  put(core.state, {
    intake: intakeOf(),
    tab: { id: 7, url: `https://amwins.test${path}`, carrier: amwins },
  });
  await usage.ensureRecorder();
  const injected = chrome
    .callsTo('scripting.executeScript')
    .map(([x]) => /** @type {import('./chrome-fake.js').Injection} */ (x))
    .filter((x) => x.files?.length);
  expect(injected.length, 'one injection of the recorder').toBe(1);
  const scripts = readScripts(injected[0].files ?? []);
  chrome.answer.runtimeMessage = () => ({ ok: true });
  window.history.replaceState(null, '', path);
  document.body.innerHTML = html;
  // jsdom draws nothing: every control on this page is on screen.
  const { getClientRects } = Element.prototype;
  Element.prototype.getClientRects = () =>
    /** @type {DOMRectList} */ (/** @type {unknown} */ ([{ width: 100, height: 20 }]));
  const before = new Set(Object.getOwnPropertyNames(globalThis));
  for (const { file, code } of scripts) vm.runInThisContext(code, { filename: file });
  const page = /** @type {{ __raterRecorder?: { poll: () => void, dispose: () => void } }} */ (
    /** @type {unknown} */ (globalThis)
  );
  const recorder = page.__raterRecorder;
  if (!recorder) throw new Error('the recorder did not start');
  let read = chrome.callsTo('runtime.sendMessage').length;
  /** @type {Record<string, unknown>[][]} */
  const batches = [];
  for (const [id, value] of edits) {
    /** @type {HTMLInputElement} */ (control(id)).value = value;
    recorder.poll();
    await flush(1);
    const sent = chrome.callsTo('runtime.sendMessage');
    batches.push(
      sent
        .slice(read)
        .map(([m]) => /** @type {Record<string, unknown>} */ (m))
        .filter((m) => m.event === 'field_changes'),
    );
    read = sent.length;
  }
  recorder.dispose();
  Element.prototype.getClientRects = getClientRects;
  // What the scripts left on the page goes with it.
  for (const name of Object.getOwnPropertyNames(globalThis))
    if (!before.has(name)) Reflect.deleteProperty(globalThis, name);
  return batches;
}

/** A NotFoundError, as the file system throws for an entry that isn't there. @param {string} name */
const notFound = (name) =>
  Object.assign(new Error(`A requested file or directory could not be found: ${name}`), {
    name: 'NotFoundError',
  });

/** An in-memory directory of the origin private file system: folders and text files by name. */
class FakeDirectory {
  /** @param {string} name */
  constructor(name) {
    this.kind = 'directory';
    this.name = name;
    /** @type {Map<string, FakeDirectory | FakeFile>} */
    this.children = new Map();
  }

  /** @param {string} name @param {{ create?: boolean }} [options] */
  async getDirectoryHandle(name, options = {}) {
    const found = this.children.get(name);
    if (found instanceof FakeDirectory) return found;
    if (found || !options.create) throw notFound(name);
    const dir = new FakeDirectory(name);
    this.children.set(name, dir);
    return dir;
  }

  /** @param {string} name @param {{ create?: boolean }} [options] */
  async getFileHandle(name, options = {}) {
    const found = this.children.get(name);
    if (found instanceof FakeFile) return found;
    if (found || !options.create) throw notFound(name);
    const file = new FakeFile(name);
    this.children.set(name, file);
    return file;
  }

  /** @param {string} name */
  async removeEntry(name) {
    if (!this.children.delete(name)) throw notFound(name);
  }

  async *entries() {
    for (const entry of [...this.children]) yield entry;
  }
}

class FakeFile {
  /** @param {string} name */
  constructor(name) {
    this.kind = 'file';
    this.name = name;
    this.text = '';
  }

  async createWritable() {
    let written = '';
    return {
      /** @param {string} text */
      write: async (text) => {
        written += text;
      },
      close: async () => {
        this.text = written;
      },
    };
  }

  async getFile() {
    const { text } = this;
    return { text: async () => text };
  }
}

/**
 * Gives navigator.storage.getDirectory an empty in-memory file system (jsdom has none) and returns
 * its root, for the recording's files to be put in and read back.
 */
export function fakeFileSystem() {
  const root = new FakeDirectory('');
  Object.defineProperty(globalThis.navigator, 'storage', {
    value: { getDirectory: async () => root },
    configurable: true,
  });
  return root;
}

/**
 * Puts a recording a closed panel left behind into the file system: its manifest, and when it was
 * last said to be under way (live.json), if ever.
 * @param {FakeDirectory} root
 * @param {{ id: string, started?: string, [key: string]: unknown }} manifest
 * @param {number | null} [liveAt]
 */
export async function leftRecording(root, manifest, liveAt = null) {
  const folder = await root.getDirectoryHandle('recordings', { create: true });
  const dir = await folder.getDirectoryHandle(manifest.id, { create: true });
  const put = async (/** @type {string} */ name, /** @type {string} */ text) => {
    const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await out.write(text);
    await out.close();
  };
  await put('recording.json', JSON.stringify(manifest));
  if (liveAt != null) await put('live.json', JSON.stringify({ at: liveAt }));
  return dir;
}
