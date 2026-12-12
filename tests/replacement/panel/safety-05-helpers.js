// Fakes for safety-05.test.js beyond harness.js: the quote page behind chrome.scripting (the kit in
// each frame, its fill answered when the test says so), and a panel set up for a fill on it.
import fs from 'node:fs';
import { expect, vi } from 'vitest';
import { amwins } from '../../../src/carriers/amwins.js';
import { FakeEvent, makeChrome } from './chrome-fake.js';
import { loadPanel, put } from './harness.js';

/**
 * A frame's kit: its methods the panel calls, each a stand-in the test may replace.
 * @typedef {Record<string, unknown> & { fill: (plan: unknown, options: Record<string, unknown>) => unknown }} FakeKit
 * @typedef {{ frameId: number, kit: Record<string, unknown> | null }} PageFrame
 * @typedef {Record<string, unknown>} Report  what the kit's fill gives back for a frame
 * @typedef {{ plan: { id: string | number, name?: string, value?: unknown, from?: string[], group?: string }[], options: Record<string, unknown>,
 *   how: string | null, tabId: number | null }} FillAsked
 */

/**
 * The quote page behind chrome.scripting.executeScript: an injected function runs in each frame with
 * that frame's kit as `globalThis.__raterKit` (read as the call begins, as the panel's functions do);
 * files put in are taken as loaded. `frames` is read on every call.
 * @param {import('./chrome-fake.js').FakeChrome} chrome
 * @param {() => PageFrame[]} frames
 */
export function fakePage(chrome, frames) {
  const holder = /** @type {{ __raterKit?: unknown }} */ (/** @type {unknown} */ (globalThis));
  chrome.answer.executeScript = (injection) => {
    const named = injection.target.frameIds;
    const here = frames().filter((f) => !named || named.includes(f.frameId));
    const func = /** @type {((...args: unknown[]) => unknown) | undefined} */ (injection.func);
    return Promise.all(
      here.map(async (f) => {
        if (!func) return { frameId: f.frameId, documentId: `doc-${f.frameId}`, result: undefined };
        let answer;
        holder.__raterKit = f.kit ? { version: 'test', build: '1', ...f.kit } : undefined;
        try {
          answer = func(...(injection.args ?? []));
        } finally {
          delete holder.__raterKit;
        }
        return { frameId: f.frameId, documentId: `doc-${f.frameId}`, result: await answer };
      }),
    );
  };
}

/** Promise jobs, and what Chrome's stand-ins answer, a few rounds (setImmediate stays real). */
export async function flush(rounds = 6) {
  for (let i = 0; i < rounds; i++)
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
}

/** A promise the test settles. */
export function gate() {
  /** @type {(value?: unknown) => void} */
  let release = () => {};
  /** @type {(error: Error) => void} */
  let reject = () => {};
  const promise = new Promise((resolve, fail) => {
    release = resolve;
    reject = fail;
  });
  return { promise, release, reject };
}

/**
 * Timers and the clock faked; setImmediate and promise jobs stay real (flush). What an earlier panel
 * of the same test still waited for is dropped: the modules read the one `chrome` on the page, so
 * its follow-up fill would ask the next panel's.
 */
export function fakeTimers() {
  if (vi.isFakeTimers()) vi.clearAllTimers();
  else
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
}

/** The browser pieces jsdom lacks: scrolling into view, the motion setting, and no network. */
export function browserPieces() {
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('offline');
  });
}

/** Mounts the page view's list (#report) and the dock (#fill-stop), as sidepanel.js does. */
export async function mountReportBox() {
  const { mountFeed } = await import('../../../sidepanel/panel/feed-view.jsx');
  const { mountDock } = await import('../../../sidepanel/panel/steps-view.jsx');
  const { flushSync } = await import('react-dom');
  const none = () => {};
  flushSync(() => {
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

/** Mounts Settings (its usage card's boxes), as sidepanel.js does, without the developer's parts. @param {Awaited<ReturnType<typeof loadPanel>>} panel */
export async function mountSettingsBox({ usagePanel, assistant }) {
  const { mountSettings } = await import('../../../sidepanel/panel/settings-view.jsx');
  mountSettings(control('settings'), {
    done: () => {},
    ...usagePanel.settingsActs(),
    ...assistant.aiActs(),
    testRun: () => {},
    capture: () => {},
    devrec: null,
  });
  await flush();
}

/** The quote tab's address in these tests: the panel reads its page as /quote-A. */
export const QUOTE_A = 'https://carrier.test/quote-A';
export const QUOTE_B = 'https://carrier.test/quote-B';

/** Intake A's record: `Avery Freight` is the client's name, redacted from everything logged. @param {Record<string, unknown>} [extra] */
export const recordOf = (extra = {}) => ({
  applicant: { name: 'Avery Freight' },
  garaging: {},
  operations: {},
  vehicles: [],
  trailers: [],
  drivers: [],
  coverage: {},
  ...extra,
});

/** An intake as the panel holds it. @param {string} intakeId @param {Record<string, unknown>} [record] */
export const intakeOf = (intakeId, record = recordOf()) => ({
  intakeId,
  record,
  warnings: [],
  done: [],
  agentEdited: [],
});

/** AmWINS as the fill tests use it: its name and steps on one address, no rules of its own unless given. @param {Record<string, unknown>} [extra] */
export const stepCarrier = (extra = {}) => ({
  id: 'amwins',
  name: 'AmWINS',
  practice: false,
  layoutSteps: amwins.layoutSteps,
  rules: [
    {
      name: 'Client',
      value: (/** @type {{ applicant?: { name?: string } }} */ r) => r.applicant?.name,
    },
  ],
  ...extra,
});

/** What the kit says of a page it filled. @param {Report} [extra] @returns {Report} */
export const reportOf = (extra = {}) => ({
  fields: 1,
  filled: [],
  kept: [],
  failed: [],
  noData: [],
  leftRequired: [],
  unknown: [],
  actions: [],
  blocked: [],
  blockers: [],
  skipped: [],
  invalidatedActions: [],
  protectedKeys: [],
  labels: [],
  choices: [],
  halted: false,
  ...extra,
});

/** A fill of /quote-A that answered one question, clicked a helper and met an edit of the agent's. @param {Report} [extra] */
export const filledReport = (extra = {}) =>
  reportOf({
    filled: [
      { key: 'old-field', path: 'applicant.name', shown: 'Avery Freight', controlKind: 'select' },
    ],
    actions: [{ id: 'old-helper' }],
    protectedKeys: ['old-manual-edit'],
    labels: [['old-field', 'Old field']],
    choices: [['old-choice', ['A']]],
    stepKey: 'Vehicles / Avery Freight',
    ...extra,
  });

/** Every timer of the panels a test opened ends with it, once what they asked for has come back: the next test's page is never asked. */
export async function closePanels() {
  await flush();
  if (vi.isFakeTimers()) vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
}

/**
 * The panel with intake A loaded and its quote tab (7, /quote-A) in front, for a fill there. The
 * page's kit answers a fill when the test lets it (`release`, `reject`), or with what `answer` gives.
 * Timers are faked: advance them with `vi`.
 * @param {{ carrier?: Record<string, unknown>, record?: Record<string, unknown>, url?: string, switches?: Record<string, boolean>,
 *   chrome?: import('./chrome-fake.js').FakeChrome }} [options]
 */
export async function fillPanel({
  carrier = stepCarrier(),
  record = recordOf(),
  url = QUOTE_A,
  switches = {},
  chrome = makeChrome(),
} = {}) {
  // What an earlier panel of the same test still had under way ends on its own page.
  await flush();
  fakeTimers();
  browserPieces();
  const panel = await loadPanel({ chrome });
  const { core, coordinator, usageLog, reportModel, usage } = panel;
  const { state } = core;
  await mountReportBox();
  const session = usageLog.startSession('intake-A');
  /** @type {Record<string, unknown>[]} */
  const logged = [];
  usageLog.onLogged((events) =>
    logged.push(...events.map((e) => /** @type {Record<string, unknown>} */ (e))),
  );
  const intakeA = intakeOf('intake-A', record);
  put(state, {
    intake: intakeA,
    tab: { id: 7, url, carrier },
    active: { drivers: 0, vehicles: 0, trailers: 0 },
    view: 'page',
    switches: {
      autoPages: false,
      autoFollowUps: true,
      autoAdvance: true,
      checkBeforeContinue: false,
      overwrite: false,
      finishSound: false,
      turnSound: false,
      ...switches,
    },
  });
  state.quoteOwners.set(7, 'intake-A');
  for (const [id, address] of [
    [7, url],
    [8, QUOTE_B],
  ])
    chrome.openTab({ id: Number(id), url: String(address), active: id === 7 });

  /** Each fill the kit was asked for, in order, with how the panel asked it and on which tab. @type {FillAsked[]} */
  const fills = [];
  let waiting = gate();
  /** What the page says of itself: the kit's other methods, the test's to replace. */
  const page = {
    /** What a fill gives back (else it waits for `release`). @type {((options: Record<string, unknown>) => unknown) | null} */
    answer: null,
    /** The layouts the panel asked the page for. */
    captures: 0,
    /** The frames of the page besides the top one. @type {PageFrame[]} */
    others: [],
  };
  /** @type {FakeKit} */
  const kit = {
    fill: (plan, options) => {
      const { how = null, tabId = null } = state.fillingFor ?? {};
      fills.push({ plan: /** @type {FillAsked['plan']} */ (plan), options, how, tabId });
      return page.answer ? page.answer(options) : waiting.promise;
    },
    capture: () => {
      page.captures++;
      return {
        isTopFrame: true,
        page: usage.pageOf(state.tab?.url),
        step: '',
        buttons: [],
        controls: [],
        messages: [],
      };
    },
    busy: () => false,
    signature: () => 'same',
    timeline: () => null,
    decisionSnapshot: () => null,
  };
  fakePage(chrome, () => [{ frameId: 0, kit }, ...page.others]);
  /** The recorder's orders, as the page's recorder got them: [order, tab]. */
  const recorder = () =>
    chrome
      .callsTo('tabs.sendMessage')
      .filter(([, m]) => /** @type {{ ra?: string }} */ (m)?.ra === 'recorder')
      .map(([tabId, m]) => [/** @type {{ cmd: string }} */ (m).cmd, tabId]);
  /** What the page's report says went wrong or didn't run: each report with a word of that kind, its key, tab and text. */
  const said = () =>
    [...state.reports.values()]
      .filter((e) => e.error || e.notice)
      .map((e) => ({ key: e.key, tabId: e.tabId, text: String(e.error ?? e.notice) }));
  /** Waits until the kit has been asked for `n` fills in all. */
  const started = async (n = fills.length + 1) => {
    for (let i = 0; i < 60 && fills.length < n; i++) await flush(1);
    expect(fills.length, 'the kit was asked to fill').toBeGreaterThanOrEqual(n);
    return fills[n - 1];
  };
  /** The waiting fill comes back with a report (the next one waits again). @param {unknown} [report] */
  const release = (report = filledReport()) => {
    const g = waiting;
    waiting = gate();
    g.release(report);
  };
  /** @param {Error} error */
  const reject = (error) => {
    const g = waiting;
    waiting = gate();
    g.reject(error);
  };
  /** A page filled before: its report, so the next automatic fill there is a follow-up. */
  const reported = () => {
    const key = String(reportModel.currentReportKey());
    const entry = {
      key,
      tabId: state.tab?.id,
      page: usage.pageOf(state.tab?.url),
      fields: 1,
      filled: 0,
      left: 0,
      list: [],
      at: 1,
    };
    state.reports.set(key, entry);
    state.autoPages.add(String(entry.page));
    return entry;
  };
  /** A follow-up fill of the page in front, as new questions there ask for one: its 600 ms wait runs out. */
  const followUp = async () => {
    coordinator.scheduleAutoFill(String(usage.pageOf(state.tab?.url)));
    await vi.advanceTimersByTimeAsync(600);
  };
  /** The fill asked for has ended, with what it set off at once. */
  const ended = async () => {
    for (let i = 0; i < 80 && state.filling; i++) await flush(1);
    expect(state.filling).toBe(false);
    await flush();
    await state.layoutChain;
  };
  return {
    ...panel,
    chrome,
    state,
    session,
    logged,
    intakeA,
    carrier: /** @type {import('../../../types.js').CarrierConfig} */ (
      /** @type {unknown} */ (carrier)
    ),
    fills,
    page,
    kit,
    recorder,
    said,
    started,
    release,
    reject,
    reported,
    followUp,
    ended,
  };
}
/** @typedef {Awaited<ReturnType<typeof fillPanel>>} FillPanel */

/** chrome.commands, which the fake chrome lacks (the capture shortcut). @param {import('./chrome-fake.js').FakeChrome} chrome */
function addCommands(chrome) {
  const api = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (chrome.api));
  if (!api.commands) api.commands = { onCommand: new FakeEvent() };
}

/** pdf.js run in this thread (jsdom has no Worker), and an intake PDF of test/fixtures as the file picker hands it over. @param {string} [fixture] */
export async function pdfFile(fixture = 'sample-intake.pdf') {
  vi.stubGlobal('pdfjsWorker', await import('../../../lib/pdf.worker.min.mjs'));
  return new File([fs.readFileSync(`test/fixtures/${fixture}`)], fixture, {
    type: 'application/pdf',
  });
}

/**
 * The panel as the extension opens it: its modules (loadPanel), then its page script (sidepanel.js),
 * which wires the page's controls and starts it. Resolves once it has read the tabs. Timers are
 * faked, so its every-minute upload and five-second counts never run by themselves.
 * @param {{ chrome?: import('./chrome-fake.js').FakeChrome, loaded?: (panel: Awaited<ReturnType<typeof loadPanel>>) => void }} [options]
 *   loaded: given the panel's modules before its page script starts
 */
export async function openPanel({ chrome = makeChrome(), loaded } = {}) {
  await flush();
  fakeTimers();
  browserPieces();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  addCommands(chrome);
  for (const group of Object.values(chrome.events))
    for (const event of Object.values(group)) event.listeners = [];
  const before = chrome.callsTo('tabs.query').length;
  const panel = await loadPanel({ chrome });
  loaded?.(panel);
  await import('../../../sidepanel/sidepanel.js');
  for (let i = 0; i < 80 && chrome.callsTo('tabs.query').length === before; i++) await flush(1);
  expect(chrome.callsTo('tabs.query').length).toBeGreaterThan(before);
  await flush(20);
  return panel;
}

/** A control of the panel's page, by id. @template {HTMLElement} T @param {string} id @returns {T} */
export function control(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`no #${id} on the panel's page`);
  return /** @type {T} */ (el);
}
