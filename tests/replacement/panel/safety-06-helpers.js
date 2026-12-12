// Fakes for safety-06.test.js beyond harness.js: the rater page's kit as Chrome runs the panel's
// calls in a tab, the boxes the panel's React views draw (Settings' usage boxes, the fill report),
// and the whole panel as the extension opens it (sidepanel.js) for what only its wiring does.
import fs from 'node:fs';
import { vi } from 'vitest';
import { FakeEvent, makeChrome } from './chrome-fake.js';
import { loadPanel, put } from './harness.js';

/** @typedef {import('./chrome-fake.js').FakeChrome} FakeChrome */

/**
 * A promise the test settles by hand.
 * @template T
 */
export function gate() {
  /** @type {(value: T) => void} */
  let open = () => {};
  /** @type {(error: unknown) => void} */
  let fail = () => {};
  /** @type {Promise<T>} */
  const promise = new Promise((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { promise, open, fail };
}

/** Lets every promise queued so far (and what they queue, a few rounds deep) run. */
export async function settle(rounds = 8) {
  for (let i = 0; i < rounds; i++)
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
}

/**
 * The quote page behind chrome.scripting.executeScript: every call with a `func` runs it here, once
 * per frame, with that frame's kit as `globalThis.__raterKit` (as Chrome runs it in the page); one
 * with `files` (the kit, the recorder) puts nothing new in. The kit reports its build, so the panel
 * puts it in once. `touched` lists the kit's methods the panel's calls asked for, in order (by name,
 * as the page sees them), so a test can say nothing was filled or read without reading the panel's
 * code.
 * @param {FakeChrome} chrome
 * @param {Record<string, Function> | ((frameId: number) => Record<string, Function>)} [methods]
 * @param {{ frames?: number[] }} [options]
 */
export function kitPage(chrome, methods = {}, { frames = [0] } = {}) {
  /** @type {string[]} */
  const touched = [];
  /** The same, with the tab each was asked in. @type {{ name: string, tabId: number }[]} */
  const askedIn = [];
  const kitOf = (/** @type {number} */ frameId, /** @type {number} */ tabId) => {
    /** @type {Record<string, unknown>} */
    const kit = {
      version: 'test',
      build: '1',
      ...(typeof methods === 'function' ? methods(frameId) : methods),
    };
    return new Proxy(kit, {
      get(target, name) {
        if (typeof name === 'string' && name !== 'version' && name !== 'build' && name !== 'then') {
          touched.push(name);
          askedIn.push({ name, tabId });
        }
        return target[/** @type {string} */ (name)];
      },
    });
  };
  chrome.answer.executeScript = async (injection) => {
    const ids = injection.target.frameIds ?? frames;
    if (!injection.func) return ids.map((frameId) => ({ frameId, documentId: `doc-${frameId}` }));
    const func = injection.func;
    const out = [];
    for (const frameId of ids) {
      globalThis.__raterKit = /** @type {typeof globalThis.__raterKit} */ (
        /** @type {unknown} */ (kitOf(frameId, injection.target.tabId))
      );
      try {
        // The kit is this frame's while the call starts (no other call runs meanwhile).
        const asked = func(...(injection.args ?? []));
        globalThis.__raterKit = undefined;
        const result = await asked;
        // Chrome hands back what the page returned, serialized; nothing (undefined) comes back as null.
        out.push({
          frameId,
          documentId: `doc-${frameId}`,
          result: result === undefined ? null : structuredClone(result),
        });
      } finally {
        globalThis.__raterKit = undefined;
      }
    }
    return out;
  };
  return { touched, askedIn };
}

/** Settings' usage boxes, which settings-view.jsx draws and the usage card fills by id, as plain inputs. */
export function usageBoxes() {
  document.body.insertAdjacentHTML(
    'beforeend',
    '<input id="agent"><input id="server-url"><input id="server-token">',
  );
}

/**
 * Export log's download as jsdom has it: no object URLs, so a stand-in for the Blob's address
 * (taken back after the test).
 */
export function noDownloads() {
  const was = {
    create: URL.createObjectURL,
    revoke: URL.revokeObjectURL,
    click: HTMLAnchorElement.prototype.click,
  };
  URL.createObjectURL = () => 'blob:test';
  URL.revokeObjectURL = () => {};
  // jsdom doesn't navigate: a click on the download link would only log that.
  HTMLAnchorElement.prototype.click = function click() {};
  return () => {
    URL.createObjectURL = was.create;
    URL.revokeObjectURL = was.revoke;
    HTMLAnchorElement.prototype.click = was.click;
  };
}

/** The clock and the timers are the test's (setImmediate stays the real one: `settle`). */
function testTimers() {
  if (!vi.isFakeTimers())
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
}

/** What jsdom lacks that the panel's page has, and no network (harness.js: offline already). */
function browserGaps() {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('offline');
  });
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  Element.prototype.scrollTo ??= function scrollTo() {};
}

/**
 * The whole panel as the extension opens it: its modules (loadPanel), then sidepanel.js, which wires
 * the page's controls to them, mounts its views and starts. Resolves once it has followed the tab in
 * front. The same FakeChrome again is the panel opened again: the closed copy's listeners go with it.
 * @param {{ chrome?: FakeChrome, aiOff?: boolean, waitForTab?: boolean }} [options] aiOff: the assistant's
 *   switches off, so no review of the intake goes out; waitForTab: false outside the extension, where
 *   there is no tab to look for
 */
export async function openPanel({ chrome = makeChrome(), aiOff = true, waitForTab = true } = {}) {
  testTimers();
  browserGaps();
  await pdfWorker();
  const { local } = chrome.api.storage;
  if (aiOff)
    local.data.set('settings', {
      .../** @type {object} */ (local.data.get('settings') ?? {}),
      aiOn: false,
      lunaNames: false,
    });
  for (const group of Object.values(chrome.events))
    for (const event of Object.values(group)) event.listeners = [];
  chrome.api.storage.onChanged.listeners = [];
  // Chrome's keyboard shortcuts, which the fake chrome lacks.
  put(chrome.api, { commands: { onCommand: new FakeEvent() } });
  const before = chrome.callsTo('tabs.query').length;
  const panel = await panelOf({ chrome });
  await import('../../../sidepanel/sidepanel.js');
  await vi.waitFor(() => {
    if (waitForTab && chrome.callsTo('tabs.query').length <= before)
      throw new Error('the panel has not looked for its tab yet');
  });
  await settle();
  return panel;
}

/** A Progressive address for a page (`?pageName=`), as the panel reads one (pageOf). @param {string} page */
export const progressiveUrl = (page) =>
  `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${page}`;
/** GEICO's quote: every step at this one address. */
export const GEICO_QUOTE = 'https://sales.geico.com/quote';

/** A value as stored and read back (plain data, no Maps, Sets or class instances). @param {unknown} v */
export const plain = (v) => JSON.parse(JSON.stringify(v));

/** A carrier for a test that needs only some of its fields. @param {Record<string, unknown>} fields */
export const carrierOf = (fields) =>
  /** @type {import('../../../types.js').CarrierConfig} */ (/** @type {unknown} */ (fields));

/** A recorder's message as the panel takes it, with only the fields a test needs. @param {Record<string, unknown>} m */
export const message = (m) =>
  /** @type {import('../../../types.js').PanelMessage} */ (/** @type {unknown} */ (m));

/** What a kit's fill answers when it answered nothing. @param {Record<string, unknown>} [over] */
export const fillReport = (over = {}) => ({
  frame: 'top',
  fields: 1,
  rounds: 1,
  filled: [],
  kept: [],
  failed: [],
  noData: [],
  leftRequired: [],
  unknown: [],
  checks: [],
  actions: [],
  blockers: [],
  labels: [],
  choices: [],
  protectedKeys: [],
  invalidatedActions: [],
  halted: false,
  ...over,
});

/** The panels this test opened, closed after it (closePanels). @type {Awaited<ReturnType<typeof loadPanel>>[]} */
const opened = [];

/** A fresh panel (loadPanel), closed after the test. @param {Parameters<typeof loadPanel>[0]} [options] */
export async function panelOf(options) {
  const panel = await loadPanel(options);
  opened.push(panel);
  return panel;
}

/**
 * The test's panels closed: their waits for a layout or a follow-up fill end, and what they listen to
 * on the page's body goes with it. The modules read the one `chrome` on the page, so a wait left
 * running would ask the next test's page.
 */
export async function closePanels() {
  // What they had under way (a save, the usage card) ends on their own page.
  await settle();
  for (const { coordinator, core } of opened.splice(0)) {
    coordinator.cancelLayouts();
    clearTimeout(core.state.autoTimer ?? undefined);
  }
  document.body.replaceWith(document.body.cloneNode(false));
}

/**
 * Mounts the page view's list (feed-view.jsx) and the dock (steps-view.jsx), as sidepanel.js does, so
 * the fill report has its box (#report) and Stop its button (#fill-stop). Call after loadPanel().
 */
export async function mountReportBox() {
  const { mountFeed } = await import('../../../sidepanel/panel/feed-view.jsx');
  const { mountDock } = await import('../../../sidepanel/panel/steps-view.jsx');
  const none = () => {};
  mountFeed(document.getElementById('feed-root'), {
    setFilter: none,
    showPast: none,
    toggleKey: none,
    clearMarks: none,
  });
  mountDock(document.getElementById('dock-root'), {
    fill: none,
    stop: none,
    next: none,
    lookRight: none,
    approve: none,
    defaults: none,
    summary: none,
    alt: none,
  });
  await vi.waitFor(() => {
    if (!document.getElementById('report') || !document.getElementById('fill-stop'))
      throw new Error('not drawn yet');
  });
}

/**
 * The panel with an intake and a quote tab in front that is this intake's: the page's kit answers a
 * fill with `fillReport()` unless `kit` says otherwise, every event logged is collected, and
 * the clock and setTimeout are the test's (`vi.advanceTimersByTimeAsync`), so a fill scheduled is one the test runs.
 * @param {{ carrier: unknown, url: string, step?: string | null, tabId?: number, record?: Record<string, unknown>,
 *   kit?: Record<string, Function> | ((frameId: number) => Record<string, Function>), frames?: number[], intakeId?: string,
 *   switches?: Record<string, boolean>, chrome?: FakeChrome, owned?: boolean, ai?: boolean }} options
 *   owned: false for a quote not shown to be this intake's (quote-owner.js); ai: the assistant's
 *   switches on (off here unless a test asks, so no review of the intake goes out)
 */
export async function quotePanel({
  carrier,
  url,
  step = null,
  tabId = 4,
  record = {},
  kit = {},
  frames = [0],
  intakeId = 'intake-a',
  switches = {},
  chrome = makeChrome(),
  owned = true,
  ai = false,
}) {
  testTimers();
  browserGaps();
  if (!ai)
    chrome.api.storage.local.data.set('settings', {
      .../** @type {object} */ (chrome.api.storage.local.data.get('settings') ?? {}),
      aiOn: false,
      lunaNames: false,
    });
  const panel = await panelOf({ chrome });
  await mountReportBox();
  usageBoxes();
  /** The plan and options of each fill the page was asked for. @type {{ plan: unknown, options: Record<string, unknown> }[]} */
  const fills = [];
  const page = kitPage(
    panel.chrome,
    (frameId) => ({
      fill: (/** @type {unknown} */ plan, /** @type {Record<string, unknown>} */ options) => {
        fills.push({ plan, options });
        return fillReport();
      },
      list: () => null,
      present: () => [],
      busy: () => false,
      stop: () => true,
      timeline: () => null,
      ...(typeof kit === 'function' ? kit(frameId) : kit),
    }),
    { frames },
  );
  /** @type {Record<string, unknown>[]} */
  const logged = [];
  panel.usageLog.onLogged((events) =>
    logged.push(...events.map((e) => /** @type {Record<string, unknown>} */ (e))),
  );
  panel.usageLog.restoreSession({ id: 'quote-1', intakeId });
  panel.chrome.openTab({ id: tabId, url, active: true });
  const { state } = panel.core;
  const intake = {
    record: {
      applicant: {},
      garaging: {},
      operations: {},
      vehicles: [],
      trailers: [],
      drivers: [],
      coverage: {},
      priorInsurance: [],
      claims: {},
      notes: {},
      ...record,
    },
    warnings:
      /** @type {{ code: string, path?: string, level: string, msg: string, alert?: boolean }[]} */ ([]),
    done: /** @type {number[]} */ ([]),
    agentEdited: /** @type {string[]} */ ([]),
    stats: { filled: 0 },
    fileName: 'intake.pdf',
    intakeId,
  };
  put(state, {
    intake,
    tab: { id: tabId, url, carrier },
    view: 'page',
    switches: {
      autoPages: true,
      autoFollowUps: true,
      autoAdvance: true,
      checkBeforeContinue: false,
      ...switches,
    },
  });
  if (step) state.tabSteps.set(tabId, step);
  if (owned) state.quoteOwners.set(tabId, intakeId);
  /** A fill scheduled (a follow-up, a page waiting) runs to its end. */
  const run = async (ms = 700) => {
    for (let i = 0; i < 3; i++) {
      await settle();
      await vi.advanceTimersByTimeAsync(ms);
    }
    await settle();
  };
  // `loading`: the panel's intake module (`intake` is the client's).
  return {
    ...panel,
    loading: panel.intake,
    state,
    intake,
    fills,
    touched: page.touched,
    askedIn: page.askedIn,
    logged,
    run,
  };
}

/** An intake PDF from test/fixtures, as the file picker hands it over. @param {string} fixture @param {string} [name] */
export const pdfFile = (fixture, name = fixture) =>
  new File([fs.readFileSync(`test/fixtures/${fixture}`)], name, { type: 'application/pdf' });

/** pdf.js's worker, which jsdom can't start: run in this thread, as pdf.js does when it is on the page. */
export async function pdfWorker() {
  vi.stubGlobal('pdfjsWorker', await import('../../../lib/pdf.worker.min.mjs'));
}

/** The usage log as stored, in order. @param {FakeChrome} chrome @returns {Record<string, unknown>[]} */
export const storedEvents = (chrome) =>
  /** @type {Record<string, unknown>[]} */ (chrome.api.storage.local.data.get('usageLog') ?? []);

/**
 * The AI's answers to questions a fill left on the page in front, kept as the panel keeps Luna's
 * (nothing is asked of the network), and the AI putting its answers in itself: `assist()` is what
 * follows that fill (runAssist), so the answers go in through the page's kit. `picks` are the
 * answers as the panel holds them. The kit needs `decisionSnapshot: () => snapshot(keys)`.
 * @param {Awaited<ReturnType<typeof quotePanel>>} t
 * @param {string[]} keys each question, a Yes/No answered No
 */
export async function assistOn(t, keys) {
  const { PROVIDERS } = await import('../../../src/ai/providers.js');
  const { DEFAULT_MODEL } = await import('../../../src/ai/luna.js');
  const { assistContextKey, collectItems } = await import('../../../src/ai/common.js');
  const { state, core, usage } = t;
  await t.usageLog.saveSettings({ aiOn: true, lunaAuto: true });
  const tab =
    /** @type {{ id: number, url: string, carrier: import('../../../types.js').CarrierConfig }} */ (
      state.tab
    );
  const page = /** @type {string} */ (usage.pageOf(tab.url));
  const fill = /** @type {import('../../../types.js').FillReport[]} */ (
    /** @type {unknown} */ ([
      {
        unknown: keys.map((key) => ({
          key,
          label: `Question ${key}`,
          controlKind: 'radio',
          options: ['Yes', 'No'],
          current: '',
        })),
      },
    ])
  );
  /** @type {{ key: string, done?: unknown, error?: string | null }[]} */
  const picks = keys.map((key) => ({
    key,
    label: `Question ${key}`,
    controlKind: 'radio',
    choice: 'No',
    autoOk: true,
    applyable: true,
    options: ['Yes', 'No'],
    tip: '',
    checks: [],
  }));
  for (const [i, item] of collectItems(fill).items.entries()) {
    state.aiCache.set(
      core.aiCacheSignature({
        tabId: tab.id,
        page,
        model: DEFAULT_MODEL,
        policy: PROVIDERS.luna.policy,
        contextHash: core.aiFingerprint(
          assistContextKey(state.intake.record, state.active, tab.carrier.id),
        ),
        itemHash: core.aiItemFingerprint(item),
        quoteHash: core.aiFingerprint(tab.url),
      }),
      picks[i],
    );
  }
  return {
    picks,
    page,
    assist: () => t.assistant.runAssist(fill, { tabId: tab.id, page, carrier: tab.carrier }),
  };
}

/** What the page's kit says of those questions before any is answered (decisionSnapshot). @param {string} page @param {string[]} keys */
export const snapshot = (page, keys) =>
  JSON.stringify([
    page,
    keys.map((key) => ({ key, label: `Question ${key}`, current: '', options: ['Yes', 'No'] })),
  ]);

/** Records kept per tab belong to the browser session: the same one as before, so what is stored stays. @param {FakeChrome} chrome @param {Record<string, unknown>} local */
export function storedBefore(chrome, local) {
  chrome.api.storage.session.data.set('tabRecordsSession', 'browser-session');
  for (const [key, value] of Object.entries({ tabRecordsSession: 'browser-session', ...local }))
    chrome.api.storage.local.data.set(key, structuredClone(value));
}

/**
 * A quote panel whose page answers a layout's capture with what `shown` holds (its questions, buttons
 * and messages, changed by the test as the page would change). `layouts()`: those logged.
 * @param {{ carrier: unknown, url: string, owned?: boolean }} options
 */
export async function layoutPanel({ carrier, url, owned = true }) {
  const shown = {
    controls: /** @type {object[]} */ ([]),
    buttons: ['Continue'],
    messages: /** @type {string[]} */ ([]),
    step: '',
  };
  /** @type {{ page: string | null }} */
  const at = { page: null };
  const t = await quotePanel({
    carrier,
    url,
    owned,
    tabId: 1,
    switches: { autoPages: false, autoFollowUps: false, autoAdvance: false },
    record: {
      garaging: { state: 'FL' },
      operations: { businessClass: 'Expediter' },
      vehicles: [{ type: 'Cargo Van' }],
      drivers: [{}],
    },
    kit: { capture: () => structuredClone({ ...shown, isTopFrame: true, page: at.page }) },
  });
  at.page = t.usage.pageOf(url);
  return {
    ...t,
    shown,
    layouts: () => t.logged.filter((e) => e.type === 'page_layout'),
    stops: () => t.logged.filter((e) => e.type === 'fill_run'),
  };
}
