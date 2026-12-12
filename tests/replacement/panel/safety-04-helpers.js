// Fakes for safety-04.test.js beyond harness.js: the quote page's side of chrome.scripting (the
// page kit in each frame, run as Chrome would run an injected function there), and a panel set up
// as the layout recorder's tests need it (an intake, a usage session, a quote tab).
import fs from 'node:fs';
import { expect, vi } from 'vitest';
import { assistContextKey, collectItems } from '../../../src/ai/common.js';
import { DEFAULT_MODEL } from '../../../src/ai/luna.js';
import { PROVIDERS } from '../../../src/ai/providers.js';
import { progressive } from '../../../src/carriers/progressive.js';
import { FakeEvent, makeChrome } from './chrome-fake.js';
import { loadPanel, put } from './harness.js';

/**
 * What a frame of the quote page answers: the kit's methods the panel calls (capture, busy, fill,
 * timeline), each a stand-in the test writes.
 * @typedef {{ capture?: (...args: unknown[]) => unknown, busy?: () => unknown, fill?: (...args: unknown[]) => unknown,
 *   timeline?: () => unknown, stop?: (...args: unknown[]) => unknown, answer?: (...args: unknown[]) => unknown, version?: string, build?: string }} FakeKit
 */

/**
 * The quote page behind chrome.scripting.executeScript: each frame holds a kit, and an injected
 * function runs there with `globalThis.__raterKit` set to that frame's kit (the panel's own
 * functions read nothing else of the page but `document` and `location`). Files put in are taken as
 * loaded. A function that throws makes the call reject, as Chrome's does when the frame went away.
 * @param {import('./chrome-fake.js').FakeChrome} chrome
 * @param {() => { frameId: number, kit: FakeKit | null }[]} frames the page's frames as they are now
 */
export function fakePage(chrome, frames) {
  /** @type {{ frameIds?: number[], func: string | null, files: string[] | null }[]} */
  const injections = [];
  chrome.answer.executeScript = async (injection) => {
    const named = injection.target.frameIds;
    const here = frames().filter((f) => !named || named.includes(f.frameId));
    injections.push({
      frameIds: named,
      func: injection.func ? 'func' : null,
      files: injection.files ?? null,
    });
    if (!injection.func)
      return here.map((f) => ({
        frameId: f.frameId,
        documentId: `doc-${f.frameId}`,
        result: undefined,
      }));
    const func = injection.func;
    const out = [];
    for (const f of here) {
      const holder = /** @type {{ __raterKit?: FakeKit | null }} */ (
        /** @type {unknown} */ (globalThis)
      );
      holder.__raterKit = f.kit ? { version: 'test', build: '1', ...f.kit } : undefined;
      try {
        out.push({
          frameId: f.frameId,
          documentId: `doc-${f.frameId}`,
          result: await func(...(injection.args ?? [])),
        });
      } finally {
        delete holder.__raterKit;
      }
    }
    return out;
  };
  return { injections };
}

/** Promise jobs, and what Chrome's stand-ins answer, a few rounds (setImmediate stays real). */
export async function flush(rounds = 3) {
  for (let i = 0; i < rounds; i++)
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
}

/** A promise the test lets go of: another capture still running, a page still answering. */
export function gate() {
  /** @type {(value?: unknown) => void} */
  let release = () => {};
  const promise = new Promise((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

/** A recorder's message as the panel takes it, with only the fields a test needs. @param {Record<string, unknown>} m */
export const message = (m) =>
  /** @type {import('../../../types.js').PanelMessage} */ (/** @type {unknown} */ (m));

/** The panels this test opened, closed after it (closePanels). @type {Awaited<ReturnType<typeof loadPanel>>[]} */
const opened = [];
/** @type {ReturnType<typeof setInterval>[]} */
const intervals = [];

/** A fresh panel (loadPanel), closed after the test. @param {Parameters<typeof loadPanel>[0]} [options] */
export async function panelOf(options) {
  const panel = await loadPanel(options);
  opened.push(panel);
  return panel;
}

/**
 * The test's panels closed: their waits for a layout or a follow-up fill end. The modules read the
 * one `chrome` on the page, so a wait left running would ask the next test's page.
 */
export function closePanels() {
  for (const id of intervals.splice(0)) clearInterval(id);
  for (const { coordinator, core } of opened.splice(0)) {
    coordinator.cancelLayouts();
    clearTimeout(core.state.autoTimer ?? undefined);
  }
}

/** A Progressive address for a page (`?pageName=`), as the panel reads one (pageOf). @param {string} page */
export const progressiveUrl = (page) =>
  `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${page}`;

/** The intake record the layout tests capture with (its facts are the layout's context). */
export const layoutRecord = () => ({
  garaging: { state: 'FL' },
  operations: { businessClass: 'Expediter' },
  vehicles: [{ type: 'Cargo Van' }],
  trailers: [],
  drivers: [{}],
  coverage: {},
});

/**
 * The panel as the layout recorder's tests need it: a quote (usage session) with an intake, the
 * quote tab in front on Vehicles, a carrier whose every address is a quote page, the filling
 * switches off (nothing fills on its own), the page's kit answering `controls()` to a capture, and
 * every event logged collected. Timers are faked (setTimeout only): `fire()` runs the wait a page
 * change started, and what it starts, to the end.
 * @param {() => object[]} controls what the page shows when captured
 * @param {{ session?: string, chrome?: import('./chrome-fake.js').FakeChrome }} [options]
 */
export async function layoutPanel(controls, { session = 'quote-1', chrome: given } = {}) {
  if (!vi.isFakeTimers()) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // jsdom draws nothing, so it has no scrolling into view.
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  // How the panel scrolls (scrollBehavior) asks for the agent's motion setting, which jsdom lacks.
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  const panel = await panelOf(given ? { chrome: given } : {});
  const { core, usageLog, chrome } = panel;
  usageLog.restoreSession({ id: session, intakeId: 'intake-1' });
  /** @type {Record<string, unknown>[]} */
  const logged = [];
  usageLog.onLogged((events) =>
    logged.push(...events.map((e) => /** @type {Record<string, unknown>} */ (e))),
  );
  put(core.state, {
    tab: { id: 1, url: progressiveUrl('Vehicles'), carrier: { id: 'progressive', layoutUrl: /./ } },
    intake: { record: layoutRecord(), warnings: [], done: [] },
    active: {},
    switches: {
      autoPages: false,
      autoFollowUps: false,
      autoAdvance: false,
      checkBeforeContinue: false,
    },
  });
  // The quote tabs are this intake's (quote-owner.js), as a quote it started is.
  for (const id of [1, 2]) core.state.quoteOwners.set(id, 'intake-1');
  /** What the page answers besides its questions; `busy`: still loading; `busyError`: can't be asked. */
  const page = {
    /** @type {unknown} */ busy: false,
    /** @type {Error | null} */ busyError: null,
    /** @type {string | undefined} */ domPage: undefined,
    /** @type {string} */ domStep: '',
    /** @type {string[]} */ buttons: ['Continue'],
    /** @type {string[]} */ messages: [],
    /** @type {string[]} */ reads: [],
    /** Called as the page is read for a capture, before it answers (a test changes things then). @type {(() => void) | null} */ onCapture:
      null,
    /** Called as the page is asked whether it is quiet. @type {(() => void) | null} */ onBusy:
      null,
    /** The options of each fill the kit was asked for. @type {Record<string, unknown>[]} */ fills:
      [],
    /** What a fill answers (a function: called as the kit fills). @type {unknown} */ report:
      undefined,
    /** Called as the kit fills, before it answers. @type {(() => void) | null} */ onFill: null,
    /** The kit's timeline, as it answers the panel (fillTimeline). @type {unknown} */ timeline:
      null,
    /** The run ids the kit was told to stop. @type {unknown[]} */ stops: [],
  };
  const kit = {
    capture: () => {
      page.reads.push('capture');
      const hook = page.onCapture;
      page.onCapture = null;
      hook?.();
      const tab = /** @type {{ url: string }} */ (core.state.tab);
      return {
        controls: controls(),
        buttons: page.buttons,
        isTopFrame: true,
        page: page.domPage ?? panel.usage.pageOf(tab.url),
        step: page.domStep,
        messages: page.messages,
      };
    },
    fill: (/** @type {unknown} */ _plan, /** @type {Record<string, unknown>} */ options) => {
      page.fills.push(options);
      const hook = page.onFill;
      page.onFill = null;
      hook?.();
      const report = typeof page.report === 'function' ? page.report() : page.report;
      return report === undefined ? { fields: 1, filled: [], actions: [], unknown: [] } : report;
    },
    timeline: () => page.timeline,
    stop: (/** @type {unknown} */ run) => {
      page.stops.push(run);
      return true;
    },
    busy: () => {
      page.reads.push('busy');
      const hook = page.onBusy;
      page.onBusy = null;
      hook?.();
      if (page.busyError) throw page.busyError;
      return page.busy;
    },
  };
  fakePage(chrome, () => [{ frameId: 0, kit }]);
  /** Everything queued so far run to its end: promises, then the capture queue. */
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await flush();
      await core.state.layoutChain;
    }
  };
  /** The wait a page change started runs out (LAYOUT_DELAY_MS), and what it starts runs to the end. */
  const fire = async () => {
    await vi.advanceTimersByTimeAsync(1200);
    await settle();
  };
  /** The wait runs out, without waiting on the capture queue (a test holds it). */
  const tick = async () => {
    await vi.advanceTimersByTimeAsync(1200);
    await flush();
  };
  const layouts = () => logged.filter((e) => e.type === 'page_layout');
  return { ...panel, logged, layouts, page, kit, settle, fire, tick };
}

/**
 * The browser pieces jsdom lacks, faked at their boundary: ResizeObserver (the PDF sheet watches its
 * width), pdf.js's worker (run in this thread), the network (offline: uploads fail), and Chrome's
 * keyboard shortcuts (chrome.commands, which the fake chrome lacks).
 * @param {import('./chrome-fake.js').FakeChrome} chrome
 */
async function browserBoundaries(chrome) {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('pdfjsWorker', await import('../../../lib/pdf.worker.min.mjs'));
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('offline');
  });
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  const api = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (chrome.api));
  if (!api.commands) api.commands = { onCommand: new FakeEvent() };
}

/** chrome.commands.onCommand, as browserBoundaries put it on the fake. @param {import('./chrome-fake.js').FakeChrome} chrome */
export const commandsOf = (chrome) =>
  /** @type {{ onCommand: FakeEvent }} */ (
    /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (chrome.api)).commands
  );

/** Lets what the panel queued run: promise jobs and zero-delay timers, a few rounds (real timers). */
export async function settleReal(rounds = 8) {
  for (let i = 0; i < rounds; i++)
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
}

/**
 * The panel as the extension opens it: a fresh copy of its modules (loadPanel), then its page script
 * (sidepanel.js), which wires the page's controls and starts it (init). Resolves once it has
 * followed the tab in front. The same FakeChrome again is the panel opened again: the closed copy's
 * listeners go with it.
 * @param {{ chrome?: import('./chrome-fake.js').FakeChrome, search?: string, loaded?: (panel: Awaited<ReturnType<typeof loadPanel>>) => void }} [options]
 *   loaded: given the panel's modules before its page script starts
 */
export async function openPanel({ chrome = makeChrome(), search = '', loaded } = {}) {
  await browserBoundaries(chrome);
  // wireUsage starts periodic redraws and uploads. These belong to the panel
  // document, which jsdom reuses for the next test after the panel closes.
  if (!intervals.length) {
    const start = globalThis.setInterval;
    vi.stubGlobal('setInterval', (/** @type {Parameters<typeof start>} */ ...args) => {
      const id = start(...args);
      intervals.push(id);
      return id;
    });
  }
  for (const group of Object.values(chrome.events))
    for (const event of Object.values(group)) event.listeners = [];
  chrome.api.storage.onChanged.listeners = [];
  commandsOf(chrome).onCommand.listeners = [];
  const before = chrome.callsTo('tabs.query').length;
  const panel = await panelOf({ chrome, search });
  loaded?.(panel);
  await import('../../../sidepanel/sidepanel.js');
  await vi.waitFor(() => expect(chrome.callsTo('tabs.query').length).toBeGreaterThan(before));
  await settleReal();
  return panel;
}

/**
 * An intake as the panel keeps it (loadFile), read from a fixture PDF of test/fixtures: its record and
 * checks. Call after loadPanel (the same fresh modules).
 * @param {string} [fixture]
 */
export async function fixtureIntake(fixture = 'sample-intake.pdf') {
  vi.stubGlobal('pdfjsWorker', await import('../../../lib/pdf.worker.min.mjs'));
  const pdfjs = await import('../../../lib/pdf.min.mjs');
  const { readIntakeFields } = await import('../../../src/intake.js');
  const { readIntake } = await import('../../../src/intake-forms.js');
  const result = readIntake(
    await readIntakeFields(pdfjs, new Uint8Array(fs.readFileSync(`test/fixtures/${fixture}`))),
  );
  if ('error' in result) throw new Error(result.error);
  return {
    ...result,
    fileName: fixture,
    done: /** @type {number[]} */ ([]),
    agentEdited: [],
    intakeId: 'intake-1',
  };
}

/** An intake PDF from test/fixtures, as the file picker hands it over. @param {string} fixture @param {string} [name] */
export const pdfFile = (fixture, name = fixture) =>
  new File([fs.readFileSync(`test/fixtures/${fixture}`)], name, { type: 'application/pdf' });

/**
 * Mounts the page view's list (feed-view.jsx) and the dock (steps-view.jsx), as sidepanel.js wires
 * them, so the fill report has its box (#report) and Stop its button (#fill-stop). Call after
 * loadPanel().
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
  await vi.waitFor(() =>
    expect([document.getElementById('report'), document.getElementById('fill-stop')]).not.toContain(
      null,
    ),
  );
}

/**
 * The panel with the AI's answer to the one question a fill left on Progressive's Add Vehicle, kept as
 * it keeps Luna's (nothing is asked of the network), and the AI putting its answers in itself.
 * `assist()` is what follows that fill (runAssist): the answer goes in, through the page's kit.
 * `answered`: called as the page gets the answer.
 * @param {{ answered?: (panel: Awaited<ReturnType<typeof layoutPanel>>) => void }} [options]
 */
export async function assistPanel({ answered = () => {} } = {}) {
  const t = await layoutPanel(() => []);
  await mountReportBox();
  const { state } = t.core;
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('offline');
  });
  await t.usageLog.saveSettings({ lunaAuto: true });
  const url = progressiveUrl('AddVehicle');
  const record = layoutRecord();
  put(state, {
    intake: { record, warnings: [], done: [] },
    active: { drivers: 0, vehicles: 0, trailers: 0 },
    tab: { id: 1, url, carrier: progressive },
  });
  const question = {
    key: 'choice',
    label: 'Choice',
    controlKind: 'radio',
    options: ['Yes', 'No'],
    current: '',
  };
  /** @type {Record<string, unknown>} */
  const pick = {
    key: 'choice',
    label: 'Choice',
    controlKind: 'radio',
    choice: 'No',
    autoOk: true,
    applyable: true,
    options: ['Yes', 'No'],
    tip: '',
    checks: [],
  };
  /** The answers the page was given. @type {unknown[]} */
  const given = [];
  const kit = {
    ...t.kit,
    markKey: () => undefined,
    aiBanner: () => undefined,
    answerEdits: () => [],
    decisionSnapshot: () =>
      JSON.stringify([
        'AddVehicle',
        [{ key: 'choice', label: 'Choice', current: '', options: ['Yes', 'No'] }],
      ]),
    answer: (/** @type {unknown} */ list) => {
      given.push(list);
      answered(t);
      return [{ key: 'choice', label: 'Choice', ok: true, shown: 'No' }];
    },
  };
  fakePage(t.chrome, () => [{ frameId: 0, kit }]);
  const fill = [{ unknown: [question] }];
  for (const item of collectItems(fill).items) {
    state.aiCache.set(
      t.core.aiCacheSignature({
        tabId: 1,
        page: 'AddVehicle',
        model: DEFAULT_MODEL,
        policy: PROVIDERS.luna.policy,
        contextHash: t.core.aiFingerprint(assistContextKey(record, state.active, progressive.id)),
        itemHash: t.core.aiItemFingerprint(item),
        quoteHash: t.core.aiFingerprint(url),
      }),
      pick,
    );
  }
  const assist = async () => {
    await t.assistant.runAssist(fill, { tabId: 1, page: 'AddVehicle', carrier: progressive });
    await flush();
  };
  return { ...t, given, pick, assist };
}
