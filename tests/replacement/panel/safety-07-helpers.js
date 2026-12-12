// Fakes for safety-07.test.js beyond harness.js: the panel opened with its clock stopped (nothing it
// waits for outlives a test), and the rater page's kit as Chrome runs the panel's calls in a tab.
import fs from 'node:fs';
import { vi } from 'vitest';
import { makeChrome } from './chrome-fake.js';
import { loadPanel, put } from './harness.js';

/** @typedef {import('./chrome-fake.js').FakeChrome} FakeChrome */
/** @typedef {Awaited<ReturnType<typeof loadPanel>>} Panel */
/** @typedef {Record<string, Function>} KitMethods the kit's methods a test gives, by name (RaterKit in types.js) */

/** A value as stored and read back (plain data, no Maps or class instances). @param {unknown} v */
export const plain = (v) => JSON.parse(JSON.stringify(v));

/** The agent's edits (or any Map of Sets) as plain data, scopes with none left out. @param {Map<string, Set<string>>} keys */
export const edited = (keys) =>
  Object.fromEntries([...keys].filter(([, k]) => k.size).map(([scope, k]) => [scope, [...k]]));

/** Lets the promises the panel has started run out: the fake chrome answers at once, so a few turns do. */
export async function settle(turns = 12) {
  for (let i = 0; i < turns; i++)
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
}

/** The panel's clock moved on, and what that started run out. @param {number} ms */
export async function tick(ms) {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
}

/** A promise the test settles by hand. */
export function gate() {
  /** @type {(value?: unknown) => void} */
  let open = () => {};
  /** @type {(error: unknown) => void} */
  let fail = () => {};
  const promise = new Promise((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { promise, open, fail };
}

/**
 * The panel's modules (loadPanel) on a stopped clock (setImmediate stays real: settle), with what
 * jsdom lacks of a page: ResizeObserver, matchMedia and scrolling into view. Luna is off in Settings
 * unless `ai` says otherwise, so nothing is asked of a server.
 * @param {{ chrome?: FakeChrome, search?: string, ai?: boolean }} [options]
 */
export async function panelOf({ ai = false, chrome = makeChrome(), ...options } = {}) {
  if (!vi.isFakeTimers())
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
      now: new Date('2026-12-01T15:00:00Z'),
    });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', (/** @type {string} */ media) => ({
    matches: false,
    media,
    addEventListener() {},
    removeEventListener() {},
  }));
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  const local = chrome.api.storage.local.data;
  if (!ai)
    local.set('settings', { .../** @type {object} */ (local.get('settings') ?? {}), aiOn: false });
  return loadPanel({ ...options, chrome });
}

/**
 * The whole panel as the extension opens it: its modules, then sidepanel.js, which wires the page's
 * controls to them, draws its views and starts. Resolved once that start is done.
 * @param {Parameters<typeof panelOf>[0] & { loaded?: (panel: Panel) => void }} [options] loaded: given the panel's modules before its page script starts
 */
export async function openPanel({ loaded, ...options } = {}) {
  const panel = await panelOf(options);
  loaded?.(panel);
  await import('../../../sidepanel/sidepanel.js');
  await settle(40);
  if (!panel.chrome.callsTo('tabs.query').length)
    throw new Error('the panel did not start: it never looked for the tab in front');
  return panel;
}

/** What the test started ends with it: the clock's waits are dropped, the page's own globals put back. */
export async function closePanels() {
  await settle(4);
  vi.useRealTimers();
  vi.unstubAllGlobals();
}

/**
 * An intake loaded, as its own quote (usage session).
 * @param {Panel} panel @param {object} record @param {string} [intakeId]
 */
export function setIntake(panel, record, intakeId = 'intake-A') {
  panel.usageLog.startSession(intakeId);
  put(panel.core.state, { intake: { intakeId, record, warnings: [], done: [] } });
}

/**
 * A tab in front, open in Chrome too, its quote the loaded intake's (quote-owner.js).
 * @param {Panel} panel @param {{ id?: number, url: string, carrier: object | null }} tab
 */
export function setTab(panel, { id = 7, url, carrier }) {
  panel.chrome.openTab({ id, url, active: true });
  put(panel.core.state, { tab: { id, url, carrier } });
  const intakeId = panel.usageLog.currentSession()?.intakeId;
  if (intakeId) panel.core.state.quoteOwners.set(id, intakeId);
}

/** The events the usage log is given from now on, as plain records. @param {Panel} panel */
export function eventsLogged(panel) {
  /** @type {Record<string, unknown>[]} */
  const logged = [];
  panel.usageLog.onLogged((events) =>
    logged.push(...events.map((e) => /** @type {Record<string, unknown>} */ (e))),
  );
  return logged;
}

/**
 * Puts a stand-in kit in the tab's frames: every executeScript with a `func` runs it here, once per
 * frame, with that frame's kit as `globalThis.__raterKit`; one with `files` (the kit, the recorder)
 * puts nothing in. A method that isn't given answers as a page without it.
 * @param {FakeChrome} chrome
 * @param {KitMethods | ((frameId: number) => KitMethods)} methods the kit's methods (per frame)
 * @param {{ frames?: number[] }} [options] the tab's frames (the top one, 0, by default)
 */
export function kitPage(chrome, methods, { frames = [0] } = {}) {
  const holder = /** @type {{ __raterKit?: unknown }} */ (/** @type {unknown} */ (globalThis));
  chrome.answer.executeScript = async (injection) => {
    const ids = injection.target.frameIds ?? frames;
    const { func } = injection;
    if (!func) return ids.map((frameId) => ({ frameId, documentId: `doc-${frameId}` }));
    return Promise.all(
      ids.map(async (frameId) => {
        holder.__raterKit = {
          version: 'test',
          build: '1',
          ...(typeof methods === 'function' ? methods(frameId) : methods),
        };
        let answer;
        // The function starts at once, while its frame's kit is the page's; its answer may take a while.
        try {
          answer = func(...(injection.args ?? []));
        } finally {
          delete holder.__raterKit;
        }
        const result = await answer;
        // Chrome hands back what the page returned, serialized; nothing comes back as null.
        return {
          frameId,
          documentId: `doc-${frameId}`,
          result: result === undefined ? null : structuredClone(result),
        };
      }),
    );
  };
}

/** A fill's report as the kit answers it, with only what a test gives. @param {Record<string, unknown>} [patch] */
export const report = (patch = {}) => ({
  fields: 0,
  filled: [],
  kept: [],
  failed: [],
  leftRequired: [],
  noData: [],
  actions: [],
  protectedKeys: [],
  stepKey: '',
  halted: false,
  ...patch,
});

/**
 * A page whose fills the test sees and answers: `fills` gets each fill's plan and options, `answer`
 * gives its report (or a promise of one).
 * @param {FakeChrome} chrome
 * @param {{ answer?: (options: Record<string, unknown>) => unknown, kit?: KitMethods }} [options]
 */
export function fillsOn(chrome, { answer = () => report({ fields: 1 }), kit = {} } = {}) {
  const page = {
    answer,
    fills: /** @type {{ plan: unknown[], options: Record<string, unknown> }[]} */ ([]),
  };
  kitPage(chrome, {
    fill: (plan, options) => {
      page.fills.push({ plan, options });
      return page.answer(options);
    },
    ...kit,
  });
  return page;
}

/** A made intake PDF of the fixtures, read by pdf.js on the page's own thread (a browser runs its worker beside it). */
export async function pdfFile(fixture = 'sample-intake.pdf') {
  vi.stubGlobal('pdfjsWorker', await import('../../../lib/pdf.worker.min.mjs'));
  return new File([fs.readFileSync(`test/fixtures/${fixture}`)], fixture, {
    type: 'application/pdf',
  });
}
