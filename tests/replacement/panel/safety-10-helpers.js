// Fakes for safety-10.test.js beyond harness.js: a panel with the nodes its React views draw, closed
// after its test; the quote page behind chrome.scripting (a stand-in page kit); and the panel as the
// text-edit tests need it (a quote tab, a usage session, what is logged).
import fs from 'node:fs';
import { onTestFinished, vi } from 'vitest';
import { amwins } from '../../../src/carriers/amwins.js';
import { makeChrome } from './chrome-fake.js';
import { loadPanel, put } from './harness.js';

/**
 * @typedef {import('./chrome-fake.js').FakeChrome} FakeChrome
 * @typedef {import('../../../types.js').CarrierConfig} CarrierConfig
 * @typedef {import('../../../types.js').PanelMessage} PanelMessage
 * @typedef {Record<string, unknown>} LoggedEvent
 */

/** A carrier made up for a case (no hosts, no pages). @param {object} carrier */
export const asCarrier = (carrier) =>
  /** @type {CarrierConfig} */ (/** @type {unknown} */ (carrier));

/** A recorder's message as the panel takes it, with only the fields a test needs. @param {Record<string, unknown>} m */
export const message = (m) => /** @type {PanelMessage} */ (/** @type {unknown} */ (m));

export const AMWINS_APP = 'https://www.amwinsadmittedplacement.com/application/businessauto';
export const AMWINS_PAGE = '/application/businessauto';
export const GEICO_QUOTE = 'https://sales.geico.com/quote';
export const progressiveAt = (/** @type {string} */ pageName) =>
  `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${pageName}`;

/** An intake's record with nothing on it but what `more` says. @param {Record<string, unknown>} [more] */
export const emptyRecord = (more = {}) => ({
  applicant: {},
  operations: {},
  garaging: {},
  vehicles: [],
  trailers: [],
  drivers: [],
  coverage: {},
  ...more,
});

/** An intake PDF from test/fixtures, as the file picker hands it over. @param {string} fixture */
export const pdfFile = (fixture) =>
  new File([fs.readFileSync(`test/fixtures/${fixture}`)], fixture, { type: 'application/pdf' });

/**
 * The clock faked (timers and Date); Promise jobs and setImmediate stay real, so what the panel has
 * under way can run out without time passing.
 */
export function fakeClock(now = '2026-11-19T12:00:00.000Z') {
  vi.useFakeTimers({
    now: Date.parse(now),
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
}

/** Everything under way that waits on no timer runs to its end. @param {number} [rounds] */
export async function settle(rounds = 12) {
  for (let i = 0; i < rounds; i++)
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
}

/** The clock moves on `ms` (a faked one: fakeClock), and what that starts runs to its end. @param {number} ms */
export async function later(ms) {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
}

/** Rounds of `settle` until `ready()`, without the clock moving. @param {() => boolean} ready @param {string} what */
export async function until(ready, what) {
  for (let i = 0; i < 2000; i++) {
    if (ready()) return;
    await settle(1);
  }
  throw new Error(`never happened: ${what}`);
}

/**
 * Ends the test's panel: its timers stop, then what it has under way runs out, so nothing of it
 * reaches the next test's page or chrome. For afterEach.
 */
export async function closePanels() {
  if (vi.isFakeTimers()) vi.clearAllTimers();
  await settle();
  if (vi.isFakeTimers()) vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
}

/** What the panel scrolls with and jsdom, which draws nothing, lacks: the agent's motion setting, and scrolling into view. */
function motionAndScrolling() {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
}

/**
 * A fresh panel (loadPanel) with the two nodes its views draw and its own code fills (feed-view.jsx:
 * the page's report and an earlier one); these tests don't mount the views. The AI is off in
 * Settings, so no review goes out by itself.
 * @param {{ chrome?: FakeChrome, ai?: boolean }} [options]
 */
export async function panelWithReport({ chrome = makeChrome(), ai = false } = {}) {
  chrome.api.storage.local.data.set('settings', { aiOn: ai });
  motionAndScrolling();
  const panel = await loadPanel({ chrome });
  document
    .getElementById('feed-root')
    ?.insertAdjacentHTML(
      'beforeend',
      '<div id="report" class="report"></div><div id="past" class="report past" hidden></div>',
    );
  return panel;
}

/** Every event as it enters the log, with the time and the session it is stamped with. @param {Awaited<ReturnType<typeof loadPanel>>} panel */
export function logOf(panel) {
  /** @type {LoggedEvent[]} */
  const logged = [];
  panel.usageLog.onLogged((events, at) =>
    logged.push(...events.map((e) => ({ t: at.t, session: at.session, ...e }))),
  );
  return logged;
}

/**
 * The boxes of Settings the panel's own code reads and writes (settings-view.jsx draws them, and no
 * test here opens Settings), and the browser's downloads, which jsdom can't make: a link clicked to
 * save a file (a recording's zip) is kept by its name instead.
 */
export function settingsBoxes() {
  for (const id of ['agent', 'server-url', 'server-token', 'capture-scenario'])
    document.body.insertAdjacentHTML('beforeend', `<input id="${id}">`);
  /** @type {string[]} */
  const downloads = [];
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function save() {
    downloads.push(this.download);
  });
  onTestFinished(() => {
    click.mockRestore();
  });
  return { downloads };
}

/**
 * The quote page behind chrome.scripting.executeScript, one top frame: each function the panel
 * injects runs here against a stand-in page kit (`globalThis.__raterKit`). Its fill answers
 * `fillReport()`, its capture `top`, its snapshot `fields` (the questions as the page shows them, on
 * `name`), its answer puts the choice in. What each was given is kept; `asked` names the calls in
 * order. `text` is the page's own text, read for the premium.
 * @param {FakeChrome} chrome
 */
export function raterPage(chrome) {
  const page = {
    text: '',
    reads: 0,
    top: /** @type {Record<string, unknown>} */ ({
      isTopFrame: true,
      page: 'CoveragesRates',
      step: '',
      title: '',
      controls: [{ q: '1', kind: 'select', label: 'Liability', options: ['$1M'] }],
      buttons: [],
      messages: [],
    }),
    /** @type {() => object} */
    fillReport: () => ({
      fields: 0,
      filled: [],
      kept: [],
      failed: [],
      noData: [],
      leftRequired: [],
      unknown: [],
      actions: [],
      blockers: [],
    }),
    /** @type {Record<string, unknown>[]} */
    fills: [],
    name: '',
    /** @type {{ key: string, label: string, section: string, kind: string, current: string, options: string[] }[]} */
    fields: [],
    /** @type {{ key: string, label: string, value: string }[]} */
    answers: [],
    /** @type {string[]} */
    asked: [],
  };
  vi.stubGlobal('__raterKit', {
    version: 'test',
    build: 'test',
    /** @param {unknown} _plan @param {Record<string, unknown>} options */
    fill: (_plan, options) => {
      page.asked.push('fill');
      page.fills.push(options);
      return page.fillReport();
    },
    capture: () => page.top,
    clear: () => {
      page.asked.push('clear');
    },
    markKey: () => undefined,
    aiBanner: () => undefined,
    answerEdits: () => [],
    decisionSnapshot: () => JSON.stringify([page.name, page.fields]),
    /** @param {{ key: string, label: string, value: string }[]} list */
    answer: (list) => {
      page.asked.push('answer');
      page.answers.push(...list);
      return list.map(({ key, label, value }) => {
        const field = page.fields.find((f) => f.key === key);
        if (field) field.current = value;
        return { key, label, ok: true, shown: value };
      });
    },
  });
  Object.defineProperty(document.body, 'innerText', {
    configurable: true,
    get: () => {
      page.reads += 1;
      return page.text;
    },
  });
  onTestFinished(() => {
    Reflect.deleteProperty(document.body, 'innerText');
  });
  chrome.answer.executeScript = (injection) =>
    injection.files
      ? [{ frameId: 0, documentId: 'doc-0', result: undefined }]
      : [{ frameId: 0, documentId: 'doc-0', result: injection.func?.(...(injection.args ?? [])) }];
  return page;
}

const SWITCHES_OFF = {
  autoFollowUps: false,
  autoAdvance: false,
  autoPages: false,
  overwrite: false,
  checkBeforeContinue: false,
};

/**
 * The panel as the text-edit tests need it: the clock faked, an intake with its usage session, its
 * quote in tab 1 (AmWINS' Insured Info unless given), the filling switches off (nothing fills on its
 * own) and its layouts waiting, as after an intake loads. `send` hands the panel a recorder's message.
 * @param {{ carrier?: CarrierConfig, url?: string, step?: string | null, chrome?: FakeChrome, ai?: boolean }} [options]
 */
export async function textPanel({
  carrier = amwins,
  url = AMWINS_APP,
  step = 'Insured Info',
  chrome = makeChrome(),
  ai = false,
} = {}) {
  fakeClock();
  const panel = await panelWithReport({ chrome, ai });
  const { state } = panel.core;
  panel.usageLog.restoreSession({ id: 'sess-1', intakeId: 'int-1', keySalt: 'salt-1' });
  chrome.openTab({ id: 1, url, active: true });
  put(state, {
    intake: {
      record: emptyRecord({ applicant: { email: 'jordan@avery.test', name: 'Avery Freight' } }),
      warnings: [],
      done: [],
      intakeId: 'int-1',
    },
    tab: { id: 1, url, carrier },
    switches: SWITCHES_OFF,
    tabSteps: new Map(step ? [[1, step]] : []),
  });
  state.quoteOwners.set(1, 'int-1');
  panel.coordinator.holdLayouts();
  const logged = logOf(panel);
  /** @param {Record<string, unknown>} msg */
  const send = (msg) =>
    panel.usage.onRecorderMessage(message({ ra: 'usage', ...msg }), { tab: { id: 1 }, frameId: 0 });
  /** One tick of the agent typing in a text box. @param {string} key @param {string} before @param {string} after @param {Record<string, unknown>} [more] */
  const type = (
    key,
    before,
    after,
    { page = AMWINS_PAGE, step: at = 'Insured Info', ...more } = {},
  ) =>
    send({
      event: 'field_changes',
      page,
      ...(at ? { step: at } : {}),
      ...more,
      changes: [{ key, label: `Box ${key}`, kind: 'text', before, after, agent: true }],
    });
  return { ...panel, state, logged, send, type };
}

/**
 * The panel as the extension opens it on a saved intake, its quote (AmWINS) in tab 1 in front: its
 * modules, then its page script (sidepanel.js), which draws the views, adds the panel's listeners and
 * follows the tab. The clock is faked; the page's own listeners (window, document) go after the test.
 */
export async function bootPanel() {
  fakeClock();
  const chrome = makeChrome();
  chrome.api.storage.local.data.set('settings', { ...SWITCHES_OFF, aiOn: false });
  chrome.api.storage.session.data.set('intake', {
    record: emptyRecord(),
    warnings: [],
    done: [],
    stats: { filled: 0 },
    intakeId: 'int-1',
    fileName: 'intake.pdf',
  });
  chrome.api.storage.session.data.set('session', {
    id: 'sess-1',
    intakeId: 'int-1',
    keySalt: 'salt-1',
  });
  chrome.openTab({ id: 1, url: AMWINS_APP, active: true });
  motionAndScrolling();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const panel = await loadPanel({ chrome });
  const ended = new AbortController();
  onTestFinished(() => {
    ended.abort();
  });
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target);
    target.addEventListener = (/** @type {string} */ name, /** @type {EventListener} */ fn) => {
      add(name, fn, { signal: ended.signal });
    };
    onTestFinished(() => {
      Reflect.deleteProperty(target, 'addEventListener');
    });
  }
  await import('../../../sidepanel/sidepanel.js');
  await until(
    () => panel.core.state.tab?.id === 1 && !!panel.core.state.dock,
    'the panel follows the tab in front',
  );
  await settle();
  return { ...panel, state: panel.core.state, logged: logOf(panel) };
}
