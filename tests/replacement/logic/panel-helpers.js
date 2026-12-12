// What the logic tests share beyond the panel's harness: the quote page behind chrome.scripting
// (each frame with its page kit), the panel with a quote in front or opened as the extension opens
// it, the service worker loaded against a stand-in chrome.*, and the panels of a test closed after it.
import fs from 'node:fs';
import { flushSync } from 'react-dom';
import { expect, vi } from 'vitest';
import { FakeEvent, makeChrome } from '../panel/chrome-fake.js';
import { loadPanel, put } from '../panel/harness.js';

/** @typedef {import('../panel/chrome-fake.js').FakeChrome} FakeChrome */
/** @typedef {Awaited<ReturnType<typeof loadPanel>>} Panel */
/** A frame of the quote tab: the kit it holds, and the document it shows. @typedef {{ frameId: number, documentId?: string, kit: Record<string, unknown> | null }} PageFrame */

// The test's panels, closed after it (closePanels).
/** @type {(() => void)[]} */
let unlisten = [];

/** Promise jobs, and what Chrome's stand-ins answer, a few rounds (setImmediate stays real). */
export async function flush(rounds = 6) {
  for (let i = 0; i < rounds; i++)
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
}

/** Timers and the clock faked; setImmediate and promise jobs stay real (flush). */
export function fakeTimers() {
  if (vi.isFakeTimers()) vi.clearAllTimers();
  else
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
}

/** The browser pieces jsdom lacks: scrolling into view, the motion setting, the width watcher. No network. */
export function browserPieces() {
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
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('offline');
  });
}

/** Notes each listener the panel puts on its page from now, so closePanels takes them off. */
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
  for (const off of unlisten.splice(0)) off();
  if (vi.isFakeTimers()) vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await flush();
}

/**
 * The quote page behind chrome.scripting.executeScript: an injected function runs in each frame with
 * that frame's kit as globalThis.__raterKit, which it reads as the call begins; files put in are
 * taken as loaded. A kit method that throws rejects the whole call, as when a frame goes away.
 * `asked`: the kit methods called, in order, with their arguments.
 * @param {FakeChrome} chrome
 * @param {() => PageFrame[]} frames read on every call
 */
export function fakePage(chrome, frames) {
  /** @type {{ name: string, frameId: number, args: unknown[] }[]} */
  const asked = [];
  const holder = /** @type {{ __raterKit?: unknown }} */ (/** @type {unknown} */ (globalThis));
  chrome.answer.executeScript = (injection) => {
    const named = injection.target.frameIds;
    const here = frames().filter((f) => !named || named.includes(f.frameId));
    const func = /** @type {((...args: unknown[]) => unknown) | undefined} */ (injection.func);
    return Promise.all(
      here.map(async (f) => {
        const where = { frameId: f.frameId, documentId: f.documentId ?? `doc-${f.frameId}` };
        if (!func) return { ...where, result: undefined };
        const kit =
          f.kit &&
          new Proxy(
            { version: 'test', build: '1', ...f.kit },
            {
              get(target, key) {
                const value = Reflect.get(target, key);
                if (typeof value !== 'function') return value;
                return (/** @type {unknown[]} */ ...args) => {
                  asked.push({ name: String(key), frameId: f.frameId, args });
                  return value(...args);
                };
              },
            },
          );
        let answer;
        holder.__raterKit = kit ?? undefined;
        try {
          answer = func(...(injection.args ?? []));
        } finally {
          delete holder.__raterKit;
        }
        return { ...where, result: await answer };
      }),
    );
  };
  return { asked };
}

/** Chrome couldn't carry a call to the page or its answer back. */
export class TransportError extends Error {}

/** A kit on a quiet page that answers nothing: what the panel asks around a fill. */
export const QUIET_KIT = {
  busy: () => false,
  signature: () => 'same',
  capture: () => null,
  timeline: () => null,
  decisionSnapshot: () => null,
  progress: () => null,
  present: () => [],
  markKey: () => undefined,
  aiBanner: () => undefined,
  answerEdits: () => [],
  stop: () => true,
};

/** What the kit gives back for a frame it filled, with only the parts a test needs. @param {Record<string, unknown>} f */
export const filledFrame = (f) => ({
  fields: 1,
  filled: [],
  kept: [],
  failed: [],
  noData: [],
  leftRequired: [],
  unknown: [],
  actions: [],
  blockers: [],
  blocked: [],
  ...f,
});

/** A control of the panel's page, by id. @param {string} id */
export function control(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`no #${id} on the panel's page`);
  return el;
}

/** Mounts the page view's list (#report) and the dock (#fill-stop), as sidepanel.js does. */
export async function mountViews() {
  const { mountFeed } = await import('../../../sidepanel/panel/feed-view.jsx');
  const { mountDock } = await import('../../../sidepanel/panel/steps-view.jsx');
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

/** A Progressive address for a page (`?pageName=`), as the panel reads one. @param {string} page */
export const progressiveUrl = (page) =>
  `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${page}`;

/** A carrier with only the fields a test needs. @param {Record<string, unknown>} c */
export const carrierOf = (c) =>
  /** @type {import('../../../types.js').CarrierConfig} */ (/** @type {unknown} */ (c));

/** An intake record (synthetic) with everything the commercial rules read. @param {Record<string, unknown>} [extra] @returns {import('../../../types.js').ClientRecord} */
export const recordOf = (extra = {}) =>
  /** @type {import('../../../types.js').ClientRecord} */ (
    /** @type {unknown} */ ({
      applicant: {
        name: 'Synthetic Expediter LLC',
        dot: '1234567',
        owner1: 'Amina Kone',
        ownerDrives: true,
      },
      garaging: { street: '1 Test Way', city: 'Testville', state: 'OH', zip: '07000' },
      operations: {
        businessClass: 'Expediter',
        whatHaul: 'General freight',
        vehicleOwnership: 'Owned',
      },
      drivers: [
        {
          first: 'Amina',
          last: 'Kone',
          dob: '01/02/1980',
          licenseNumber: 'NJ1234567',
          licenseState: 'OH',
          cdl: true,
        },
      ],
      vehicles: [
        {
          type: 'Van',
          year: 2022,
          make: 'FORD',
          model: 'Transit',
          vin: '1FTBR3X87MKA12345',
          value: 45000,
        },
      ],
      trailers: [],
      trailerInfo: {},
      priorInsurance: [],
      coverage: { autoLiabLimit: '$1M CSL', cargo: false },
      claims: { hasClaims: false },
      notes: {},
      ...extra,
    })
  );

/** An intake as the panel keeps it, with this record. @param {import('../../../types.js').ClientRecord} [record] @param {string} [intakeId] */
export const intakeOf = (record = recordOf(), intakeId = 'intake-A') => ({
  intakeId,
  fileName: 'client.pdf',
  stats: { filled: 3, total: 10 },
  record,
  warnings: [],
  done: /** @type {number[]} */ ([]),
  agentEdited: /** @type {string[]} */ ([]),
});

/**
 * The panel with an intake loaded and its quote tab (tab 7, this intake's) in front. Timers are
 * faked: advance them with `vi`. Nothing fills by itself unless `switches` say so. `page.kit` is the
 * page's kit in its top frame; a test changes its methods, or `page.frames`.
 * @param {{ carrier: import('../../../types.js').CarrierConfig, record?: import('../../../types.js').ClientRecord, url?: string,
 *   switches?: Record<string, boolean>, chrome?: FakeChrome, kit?: Record<string, unknown> }} options
 */
export async function quotePanel({
  carrier,
  record = recordOf(),
  url = progressiveUrl('AddVehicle'),
  switches = {},
  chrome = makeChrome(),
  kit = {},
}) {
  await flush();
  fakeTimers();
  browserPieces();
  const panel = await loadPanel({ chrome });
  watchListeners();
  await mountViews();
  const { state } = panel.core;
  if (panel.usageLog.currentSession()?.intakeId !== 'intake-A')
    panel.usageLog.startSession('intake-A');
  /** @type {Record<string, unknown>[]} */
  const logged = [];
  panel.usageLog.onLogged((events) =>
    logged.push(...events.map((e) => /** @type {Record<string, unknown>} */ (e))),
  );
  put(state, {
    intake: intakeOf(record),
    tab: { id: 7, url, carrier },
    active: { drivers: 0, vehicles: 0, trailers: 0 },
    view: 'page',
    switches: {
      autoPages: false,
      autoFollowUps: false,
      autoAdvance: false,
      checkBeforeContinue: false,
      overwrite: false,
      finishSound: false,
      turnSound: false,
      ...switches,
    },
  });
  state.quoteOwners.set(7, 'intake-A');
  chrome.openTab({ id: 7, url, active: true });
  /** @type {{ kit: NonNullable<PageFrame['kit']>, frames: PageFrame[] | null }} */
  const page = { kit: { ...QUIET_KIT, ...kit }, frames: null };
  const { asked } = fakePage(chrome, () => page.frames ?? [{ frameId: 0, kit: page.kit }]);
  /** Runs what is due within `ms` and everything it starts. @param {number} [ms] */
  const pass = async (ms = 0) => {
    await flush();
    await vi.advanceTimersByTimeAsync(ms);
    await flush();
  };
  /** A panel call that waits on timers, run to its end. @template T @param {Promise<T>} call @param {number} [ms] at most */
  const finish = async (call, ms = 20_000) => {
    let over = false;
    const done = call.finally(() => {
      over = true;
    });
    for (let t = 0; t < ms && !over; t += 100) await pass(100);
    return done;
  };
  return { ...panel, chrome, state, logged, page, asked, carrier, pass, finish };
}

/**
 * The panel as the extension opens it: its modules (loadPanel), then its page script (sidepanel.js),
 * which wires the page's controls, draws every view and starts. Returns as soon as the script has
 * run: what it starts is under way (`opened()` waits until it has read the tabs). Timers are faked.
 * @param {{ chrome?: FakeChrome, loaded?: (panel: Panel) => void }} [options] loaded: called before the page script runs
 */
export async function openPanel({ chrome = makeChrome(), loaded } = {}) {
  await flush();
  fakeTimers();
  browserPieces();
  const api = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (chrome.api));
  api.commands ??= { onCommand: new FakeEvent() };
  const before = chrome.callsTo('tabs.query').length;
  const panel = await loadPanel({ chrome });
  watchListeners();
  loaded?.(panel);
  await import('../../../sidepanel/sidepanel.js');
  const opened = async () => {
    for (let i = 0; i < 80 && chrome.callsTo('tabs.query').length === before; i++) await flush(1);
    expect(chrome.callsTo('tabs.query').length).toBeGreaterThan(before);
    await flush(20);
  };
  return { ...panel, chrome, state: panel.core.state, opened };
}

/**
 * The service worker (background.js) as Chrome starts it, against a stand-in chrome.* with what the
 * worker alone uses: the toolbar button, the side panel's behavior and the extension's own events.
 * Returns its events, to fire, and its storage.
 */
export async function startWorker(chrome = makeChrome()) {
  vi.resetModules();
  const events = {
    onInstalled: new FakeEvent(),
    onStartup: new FakeEvent(),
    onUpdateAvailable: new FakeEvent(),
    onConnect: chrome.events.runtime.onConnect,
  };
  Object.assign(chrome.api.runtime, events);
  Object.assign(chrome.api.sidePanel, { setPanelBehavior: async () => {} });
  const none = async () => {};
  Object.assign(chrome.api, {
    action: {
      setBadgeText: none,
      setBadgeBackgroundColor: none,
      setBadgeTextColor: none,
      setTitle: none,
    },
  });
  globalThis.chrome = /** @type {typeof globalThis.chrome} */ (/** @type {unknown} */ (chrome.api));
  await import('../../../background.js');
  await flush();
  return { chrome, events };
}

/** A port from the panel to the worker, as the worker's onConnect gets it. @param {string} name */
export function panelPort(name) {
  const port = {
    name,
    onMessage: new FakeEvent(),
    onDisconnect: new FakeEvent(),
    postMessage() {},
  };
  return {
    port,
    say: (/** @type {unknown} */ message) => port.onMessage.fire(message),
    close: () => port.onDisconnect.fire(port),
  };
}

/** An intake PDF of test/fixtures as the file picker hands it over, and pdf.js able to read it in this thread (jsdom has no Worker). @param {string} [fixture] */
export async function pdfFile(fixture = 'sample-intake.pdf') {
  vi.stubGlobal('pdfjsWorker', await import('../../../lib/pdf.worker.min.mjs'));
  return new File([fs.readFileSync(`test/fixtures/${fixture}`)], fixture, {
    type: 'application/pdf',
  });
}
