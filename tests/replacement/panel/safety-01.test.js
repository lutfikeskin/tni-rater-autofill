// Replaces test/sidepanel-safety.test.mjs lines 51–1528: the panel's page, fills' bookkeeping, tab switches, AI holds and the fill report, through its real modules.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { eventsOf, loadPanel, put } from './harness.js';
import {
  headCards,
  headOf,
  kitWith,
  mountReportBox,
  pageOfFrames,
  reportBox,
  reportParts,
} from './safety-01-helpers.js';

// A panel an earlier test left behind never acts in a later one: the timers it set are cleared (its
// late work would run on the next test's chrome and page), and the page's body is a new one, without
// the listeners a wired panel (sidepanel.js) put on it.
const setTimer = globalThis.setTimeout;
/** @type {Set<number>} */
const leftTimers = new Set();
beforeEach(() => {
  document.documentElement.replaceChild(document.createElement('body'), document.body);
  const tracked = (
    /** @type {TimerHandler} */ fn,
    /** @type {number} */ ms,
    /** @type {unknown[]} */ ...args
  ) => {
    const id = setTimer(fn, ms, ...args);
    leftTimers.add(id);
    return id;
  };
  globalThis.setTimeout = /** @type {typeof setTimeout} */ (/** @type {unknown} */ (tracked));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  globalThis.setTimeout = setTimer;
  for (const id of leftTimers) clearTimeout(id);
  leftTimers.clear();
});

const quoteTab = (id, page = 'AddVehicle') => ({
  id,
  url: `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${page}`,
});
// An address whose page (pageOf) is `page`.
const at = (page) => `https://rater.test/q?pageName=${page}`;
/** The tab Chrome has in front: only `id` is active in its window. @param {import('./chrome-fake.js').FakeChrome} chrome @param {number} id */
const front = (chrome, id) => {
  for (const t of chrome.tabs.values()) t.active = t.id === id;
};
/** The recorder put into a tab (tab.js injectRecorder → ensureRecorder), by tab. @param {import('./chrome-fake.js').FakeChrome} chrome */
const recorderInto = (chrome) =>
  chrome
    .callsTo('scripting.executeScript')
    .map(([i]) => /** @type {import('./chrome-fake.js').Injection} */ (i))
    .filter((i) => i.files?.includes('src/content/recorder.js'))
    .map((i) => i.target.tabId);
/**
 * The panel as loadPanel() gives it, with its page view's list mounted (the report's box, #report),
 * as sidepanel.js mounts it.
 * @param {Parameters<typeof loadPanel>[0]} [options]
 */
const openPanel = async (options) => {
  const panel = await loadPanel(options);
  await mountReportBox();
  return panel;
};
// What the panel does once its calls into the page come back: `check` holds then, and still holds
// a moment later (nothing more came after).
const settled = async (/** @type {() => void} */ check) => {
  await vi.waitFor(check);
  await new Promise((resolve) => {
    setTimeout(resolve, 30);
  });
  check();
};
// The page the wired panel (sidepanel.js) runs in: a ResizeObserver (jsdom has none), no network (its
// usage upload is refused at once), and its usage card's 5-second redraw held (a fake setInterval),
// so nothing of it runs on into a later test's page.
const wiredPage = () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('no network in the tests');
  });
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
};
/** @typedef {Awaited<ReturnType<typeof loadPanel>>} Panel */
/**
 * rememberFill with the frames a fill's kit returned, given with only the fields a test needs.
 * @param {Panel['coordinator']} coordinator @param {object[]} frames @param {Parameters<Panel['coordinator']['rememberFill']>[1]} [ctx]
 */
const remember = (coordinator, frames, ctx) =>
  coordinator.rememberFill(
    /** @type {import('../../../types.js').FillReport[]} */ (/** @type {unknown} */ (frames)),
    ctx,
  );
/** A carrier with only the settings a test needs. @param {object} settings */
const carrierWith = (settings) =>
  /** @type {import('../../../types.js').CarrierConfig} */ (/** @type {unknown} */ (settings));
/** A message from the page's recorder. @param {object} msg */
const fromRecorder = (msg) =>
  /** @type {import('../../../types.js').PanelMessage} */ (/** @type {unknown} */ (msg));
// The wired panel (sidepanel.js) started: its init ran to its last step, the tab in front read, and
// what that set going has come back (so nothing of it runs on into the next test's page).
const started = async (/** @type {import('./chrome-fake.js').FakeChrome} */ chrome) => {
  await vi.waitFor(() => expect(chrome.callsTo('tabs.query').length).toBeGreaterThan(0));
  await new Promise((resolve) => {
    setTimeout(resolve, 100);
  });
};
// An intake as the panel keeps one loaded (intake.js loadFile), with `record` over a client's basics.
const intakeOf = (record = {}) => ({
  record: {
    applicant: { name: 'Sample Trucking' },
    drivers: [],
    vehicles: [],
    trailers: [],
    ...record,
  },
  warnings: [],
  done: [],
  agentEdited: [],
  stats: { filled: 0 },
  fileName: 'intake.pdf',
  intakeId: 'intake-a',
});
// What the panel said to screen readers (#announce), once its timer ran.
const announced = () => {
  vi.advanceTimersByTime(100);
  return document.getElementById('announce')?.textContent;
};

test('the panel script parses', async () => {
  // The script that wires the panel (sidepanel.js) loads and starts: it parsed.
  wiredPage();
  const { chrome } = await loadPanel();
  await expect(import('../../../sidepanel/sidepanel.js')).resolves.toBeTruthy();
  await started(chrome);
  expect(chrome.events.tabs.onActivated.listeners.length).toBeGreaterThan(0);
});

/**
 * The sentences (two words or more) anywhere in `value`: its strings, its objects' and lists', and a
 * module's groups; functions aside.
 * @param {unknown} value @returns {string[]}
 */
const sayings = (value) =>
  typeof value === 'string'
    ? /[A-Za-z]{2,} [A-Za-z]/.test(value)
      ? [value]
      : []
    : value && typeof value === 'object'
      ? Object.values(value).flatMap(sayings)
      : [];

// What the dock, a report's head, the intake checks' title and the answers' source tags say is in
// the panel's messages (sidepanel/panel/messages.js: audit 2026-11-07, UX-17), not in the code that
// decides which is said. So each of them, whatever the state it is drawn in, says only words the
// messages give (their plain words, and those given with what it is about).
test("the dock, the report head, the checks' title and the source tags take their words from messages.js", async () => {
  const panel = await openPanel();
  const { core, coordinator, fill, record, messages: m } = panel;
  const { state } = core;
  const carrier = carrierWith({
    id: 'progressive',
    name: 'Progressive',
    rules: [],
    advance: { text: '^continue$', pages: ['Rates'] },
  });
  const given = new Set([
    ...sayings(m),
    ...sayings([
      m.DOCK.ready(null),
      m.DOCK.ready('Rates'),
      m.DOCK.stoppedFill(2),
      m.DOCK.checksLeft(1),
      m.DOCK.ai.eyebrow(1),
      m.DOCK.ai.title(1),
      m.DOCK.ai.sub(false, true),
      m.DOCK.ai.label(1, true),
      m.FILLING.eyebrow(2),
      m.FILLING.justFilled('VIN'),
      m.FILLING.elsewhere('Progressive'),
      m.FILLING.about(1, 2),
      m.CONTINUE.continued('Continue'),
      m.CONTINUE.filled(1),
      m.CONTINUE.needs.eyebrow(2, 1),
      m.CONTINUE.needs.eyebrow(2, 2),
      m.CONTINUE.needs.title(1),
      m.CONTINUE.needs.title(2),
      m.REPORT.covered(['Continue']),
      m.REPORT.fillStopped('The page is still waiting on its server.'),
      m.REPORT.pageChanged('Progressive', 1, ''),
      m.REPORT.continued(2, 'Continue'),
      `${m.REPORT.youStopped.title}. ${m.REPORT.youStopped.text}`,
      m.CHECKS.title(0),
      m.CHECKS.sub(0),
      m.SOURCE.tag.intake(null),
      m.SOURCE.open.intake(null),
    ]),
  ]);
  /** @type {string[]} */
  const said = [];
  // `what` said in this state, all of it: its words (whose sources are elsewhere, carriers.js and the
  // intake, are left out: a rater's name, an answer's own words).
  const say = (/** @type {string} */ what, /** @type {unknown} */ value) =>
    said.push(
      ...sayings(value)
        .filter((x) => !given.has(x))
        .map((x) => `${what}: ${x}`),
    );
  const dock = (/** @type {string} */ what) => {
    coordinator.renderDock();
    const { eyebrow, title, sub, label, altLabel, progressSaid } = state.dock;
    say(`dock, ${what}`, {
      eyebrow,
      title,
      label,
      altLabel,
      progressSaid,
      ...(what === 'a rater to open' ? {} : { sub }),
    });
  };
  dock('no intake');
  state.intake = intakeOf();
  dock('a rater to open');
  state.tab = { id: 1, unreadable: true };
  dock("a page it can't read");
  put(state, {
    tab: { id: 1, url: at('Rates'), carrier },
    switches: { autoAdvance: true, checkBeforeContinue: true },
  });
  state.quoteOwners.set(1, 'intake-a');
  dock('a page to fill');
  state.tab = { id: 1, url: at('Portal'), carrier: { ...carrier, autoFillUrl: /quote/ } };
  dock('the portal');
  state.tab = { id: 1, url: at('Rates'), carrier };
  // The fill going in, stopping, and running on another tab.
  put(state, {
    filling: true,
    fillingFor: {
      run: 'r',
      tabId: 1,
      carrier,
      filled: 2,
      rows: [{ label: 'VIN' }],
      stopping: false,
    },
  });
  dock('filling');
  state.fillingFor = { ...state.fillingFor, count: { judged: 1, seen: 2 } };
  dock('filling, measured');
  state.fillingFor = { ...state.fillingFor, stopping: true };
  dock('stopping');
  state.fillingFor = { ...state.fillingFor, tabId: 2, stopping: false };
  dock('filling another tab');
  put(state, { filling: false, fillingFor: null });

  // A report's head, its notice or error, the rows' source tags, and the dock on it.
  const frame = {
    fields: 2,
    filled: [
      { label: 'VIN', key: 'v', shown: '1FT' },
      { label: 'Waiver', key: 'w', shown: 'NO', standard: true },
    ],
    kept: [],
    failed: [],
    noData: [],
    leftRequired: [],
    actions: [],
  };
  const empty = {
    fields: 0,
    filled: [],
    kept: [],
    failed: [],
    noData: [],
    leftRequired: [],
    actions: [],
  };
  for (const [what, frames, ctx] of /** @type {[string, object[], object?][]} */ ([
    ['a fill that finished', [frame]],
    ['a page continued', [{ ...frame, advanced: 'Continue' }]],
    ['an item left', [{ ...frame, unknown: [{ key: 'u', label: 'New question' }] }]],
    [
      'two items left',
      [
        {
          ...frame,
          unknown: [
            { key: 'u', label: 'New question' },
            { key: 't', label: 'Another' },
          ],
        },
      ],
    ],
    ['a Continue covered', [{ ...frame, covered: true }]],
    ['held for the check', [{ ...frame, held: 'Continue' }]],
    [
      'a fill stopped by the page',
      [{ ...frame, halted: true, reason: 'The page is still waiting on its server.' }],
    ],
    ['a fill the agent stopped', [{ ...frame, halted: true }], { stopped: true }],
    [
      'a page the carrier changed',
      [{ ...frame, pageChanged: true, unknown: [{ key: 'u', label: 'New question' }] }],
    ],
    ['a frame left out', [frame], { leftOut: true }],
    ['no question found', [{ ...empty, notDrawn: true }]],
    ['nothing to fill', [empty]],
    ['nothing filled, stopped', [{ ...empty, halted: true }], { stopped: true }],
    ["a step it couldn't read", [{ ...empty, halted: true, stepUnread: true }]],
  ])) {
    fill.renderReport(frames, { tabId: 1, page: 'Rates', carrier, ...ctx });
    say(`report, ${what}`, headOf());
    const { notice, error } = state.reportFor;
    say(`report, ${what}`, { notice, error });
    for (const rec of state.reportFor.list ?? [])
      if (rec.source)
        say(`source, ${what}`, {
          tag: rec.source.tag,
          quiet: rec.source.quiet,
          title: rec.source.title,
          seeTitle: rec.source.seeTitle,
        });
    dock(`a report, ${what}`);
  }
  expect(said).toEqual([]);
  // The checks' title, with none open and one open.
  record.renderWarnings();
  say('checks', { title: state.checks.title, sub: state.checks.sub });
  expect([state.checks.title, said]).toEqual([m.CHECKS.title(0), []]);
});

test("every id in the panel's page is used once", async () => {
  await loadPanel();
  const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
  expect(ids.length).toBeGreaterThan(50);
  expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
});

test('a halted fill persists the pause, clears pending work, and protects keys', async () => {
  vi.useFakeTimers();
  const { core, coordinator } = await openPanel();
  const { state } = core;
  state.tab = { ...quoteTab(1), carrier: { id: 'progressive' } };
  state.agentKeys.set('AddVehicle', new Set(['agent-edited']));
  // A follow-up already waiting to run.
  let followedUp = 0;
  state.autoTimer = setTimeout(() => {
    followedUp++;
  }, 600);
  state.autoPending = true;
  remember(coordinator, [
    {
      fields: 2,
      halted: true,
      reason: 'Unknown relevant question',
      protectedKeys: ['newly-revealed'],
      filled: [],
      actions: [],
    },
  ]);
  expect(state.autoPaused).toBe(true);
  expect(state.autoPending).toBe(false);
  expect([...state.agentKeys.get('AddVehicle')].sort()).toEqual(['agent-edited', 'newly-revealed']);
  vi.advanceTimersByTime(5000);
  expect(followedUp).toBe(0);
  // A paused session schedules no follow-up; the same page unpaused does.
  state.autoPages.add('AddVehicle');
  const timers = vi.getTimerCount();
  coordinator.scheduleAutoFill('AddVehicle');
  expect(vi.getTimerCount()).toBe(timers);
  state.autoPaused = false;
  coordinator.scheduleAutoFill('AddVehicle');
  expect(vi.getTimerCount()).toBe(timers + 1);
});

test('a rejected automatic choice keeps blocking until manual change or explicit confirmation', async () => {
  const { core, assistant } = await openPanel();
  const sig = '1\nQuote\ngpt-6-luna\nluna-v1\ncontext\nitem';
  const pick = {
    done: 'auto',
    rejected: true,
    key: 'optional-choice',
    manual: false,
    confirmed: false,
  };
  core.state.aiCache = new Map([[sig, pick]]);
  expect(assistant.pendingAi(1, 'Quote').length).toBe(1);
  pick.manual = true;
  expect(assistant.pendingAi(1, 'Quote').length).toBe(0);
  pick.manual = false;
  pick.confirmed = true;
  expect(assistant.pendingAi(1, 'Quote').length).toBe(0);
});

test("the fill options hold Continue for the fill's own tab's AI picks, by that tab's quote", async () => {
  const { core, coordinator } = await openPanel();
  const carrier = carrierWith({ id: 'amwins', advance: { text: '^continue$', pages: ['/quote'] } });
  // Tab 7's pick, made on its quote A; tab 8 (quote B) is in front.
  put(core.state, {
    tab: { id: 8, url: 'https://carrier.test/quote?id=B', carrier },
    intake: { record: {} },
    switches: { checkBeforeContinue: false },
    aiCache: new Map([
      [
        '7\n/quote\nm\np\nc\nitem',
        {
          done: 'auto',
          key: 'k',
          quoteHash: core.aiFingerprint('https://carrier.test/quote?id=A'),
        },
      ],
    ]),
  });
  const options = coordinator.fillOptions(carrier, {}, true, {}, false, {
    tabId: 7,
    tabUrl: 'https://carrier.test/quote?id=A',
    intake: core.state.intake,
  });
  expect(options.advance).toBe(null);
  // A pick from another quote that tab showed before: not this quote's, so the carrier's Continue
  // (advanceFor gives the carrier's own, with the pages it lists).
  const other = coordinator.fillOptions(carrier, {}, true, {}, false, {
    tabId: 7,
    tabUrl: 'https://carrier.test/quote?id=C',
    intake: core.state.intake,
  });
  expect(other.advance).toEqual({ text: '^continue$', pages: ['/quote'] });
});

test('a persisted manual correction is protected after the panel reloads', async () => {
  const { core } = await openPanel();
  const sig = '1\nQuote\ngpt-6-luna\nluna-v1\ncontext\nitem';
  core.state.aiCache = new Map([[sig, { key: 'optional-choice', manual: true }]]);
  expect(core.aiSettledOnPage(1, 'Quote', { key: 'optional-choice', current: 'Yes' })).toBe(true);
  expect(core.aiSettledOnPage(1, 'Quote', { key: 'other-choice', current: 'Yes' })).toBe(false);
  core.state.aiCache.set(`${sig}-pending`, {
    key: 'pending-choice',
    done: 'auto',
    approved: false,
    manual: false,
    confirmed: false,
  });
  expect(core.aiSettledOnPage(1, 'Quote', { key: 'pending-choice', current: '' })).toBe(true);
});

test('invalidated actions are removed before newly successful actions are recorded', async () => {
  const { core, coordinator } = await openPanel();
  put(core.state, {
    tab: { ...quoteTab(1), carrier: { id: 'progressive' } },
    doneActions: new Set(['stale-lookup', 'keep-me']),
  });
  remember(coordinator, [
    {
      fields: 1,
      filled: [],
      invalidatedActions: ['stale-lookup'],
      actions: [{ id: 'fresh-lookup' }],
    },
  ]);
  expect([...core.state.doneActions].sort()).toEqual(['fresh-lookup', 'keep-me']);
  // In that order: an action both invalidated and clicked again by the fill stays done.
  remember(coordinator, [
    {
      fields: 1,
      filled: [],
      invalidatedActions: ['fresh-lookup'],
      actions: [{ id: 'fresh-lookup' }],
    },
  ]);
  expect(core.state.doneActions.has('fresh-lookup')).toBe(true);
});

test('an intake correction after a fill names each page and tab that holds the old answer', async () => {
  const { core, coordinator, record } = await openPanel();
  const { state } = core;
  const prog = carrierWith({ id: 'progressive', name: 'Progressive' });
  state.tab = { ...quoteTab(1), carrier: prog };
  state.staleFills = [];
  remember(
    coordinator,
    [
      {
        fields: 2,
        stepKey: 'AddVehicle',
        filled: [
          { key: 'zip', path: 'garaging.zip', shown: '33101', label: 'Garaging ZIP' },
          { key: 'yr', path: 'vehicles[0].year', shown: '2020', label: 'Year' },
        ],
      },
    ],
    { tabId: 1, carrier: prog, page: 'AddVehicle' },
  );
  expect(state.filled.get('zip')).toEqual({
    path: 'garaging.zip',
    shown: '33101',
    standard: false,
    own: false,
    page: 'AddVehicle',
    step: null,
    label: 'Garaging ZIP',
    carrier: 'Progressive',
  });

  // Another tab (2) a GEICO fill answered.
  coordinator
    .tabMaps(2)
    .filled.set('dob', {
      path: 'drivers[0].dob',
      page: '/drivers',
      step: 'Drivers & Incidents',
      label: 'Date of birth',
      carrier: 'GEICO',
    });
  coordinator.noteStaleFills(['operations.radius']);
  expect(state.cards.stale ?? null).toBe(null);
  coordinator.noteStaleFills(['drivers[0].dob']);
  expect(state.cards.stale.title).toBe('You corrected the intake after this answer was filled');
  expect(state.cards.stale.compare).toEqual([['GEICO · Drivers & Incidents', 'Date of birth']]);
  // A derived path too, and the same answer once.
  coordinator.noteStaleFills(['garaging.zip', 'drivers[0].dob']);
  expect(state.cards.stale.title).toBe('You corrected the intake after 2 answers were filled');
  expect(state.cards.stale.compare).toEqual([
    ['GEICO · Drivers & Incidents', 'Date of birth'],
    ['Progressive · AddVehicle', 'Garaging ZIP'],
  ]);
  expect(state.cards.stale.text).toMatch(
    /Fill the page again and check what it flags, or change the answer on the carrier page/,
  );
  // That page filled again with it (rememberFill retires what it put in again): lifted there only.
  const refill = (/** @type {Record<string, unknown>} */ x) =>
    remember(coordinator, [{ fields: 1, filled: [x] }], {
      tabId: 1,
      carrier: prog,
      page: 'AddVehicle',
    });
  refill({ key: 'yr', path: 'vehicles[0].year', shown: '2021', label: 'Year' });
  expect(state.staleFills.length).toBe(2);
  refill({ key: 'zip', path: 'garaging.zip', shown: '33102', label: 'Garaging ZIP' });
  expect(state.staleFills.map((x) => x.label)).toEqual(['Date of birth']);
  state.cards.stale.actions[0].onClick();
  expect([state.staleFills.length, state.cards.stale]).toEqual([0, null]);

  // One address, two steps, the same label (GEICO's /quote): two notices, and a fill on one step
  // lifts that step's only.
  const geico = carrierWith({
    id: 'geico',
    name: 'GEICO',
    layoutSteps: ['Customer Information', 'Vehicles'],
  });
  state.tabSessions = new Map();
  const tab3 = coordinator.tabMaps(3).filled;
  tab3.set('zipA', {
    path: 'garaging.zip',
    page: '/quote',
    step: 'Customer Information',
    label: 'ZIP code',
    carrier: 'GEICO',
  });
  tab3.set('zipB', {
    path: 'garaging.zip',
    page: '/quote',
    step: 'Vehicles',
    label: 'ZIP code',
    carrier: 'GEICO',
  });
  state.tab = { id: 9 };
  state.filled = new Map();
  coordinator.noteStaleFills(['garaging.zip']);
  expect(state.staleFills.map((x) => x.step)).toEqual(['Customer Information', 'Vehicles']);
  remember(
    coordinator,
    [
      {
        fields: 1,
        stepKey: 'Vehicles',
        filled: [{ key: 'zipB', path: 'garaging.zip', shown: '33101', label: 'ZIP code' }],
      },
    ],
    { tabId: 3, carrier: geico, page: '/quote' },
  );
  expect(state.staleFills.map((x) => x.step)).toEqual(['Customer Information']);

  // agentEdit says it after the rederive, with the edited and the derived paths: the claims box's
  // first line answers the claims question (normalize.js rederive).
  state.staleFills = [];
  state.tab = { ...quoteTab(1), carrier: prog };
  state.intake = intakeOf({ claims: { text: 'Yes, one claim' } });
  remember(
    coordinator,
    [
      {
        fields: 2,
        filled: [
          { key: 'cl', path: 'claims.text', shown: 'Yes, one claim', label: 'Claims' },
          { key: 'any', path: 'claims.hasClaims', shown: 'Yes', label: 'Any claims' },
        ],
      },
    ],
    { tabId: 1, carrier: prog, page: 'BusinessOwnerInfo' },
  );
  const revision = state.intakeRevision;
  await record.agentEdit('claims.text', 'No claims', 'text');
  expect(state.intakeRevision).toBe(revision + 1);
  expect(state.cards.stale.compare).toEqual([
    ['Progressive · BusinessOwnerInfo', 'Claims'],
    ['Progressive · BusinessOwnerInfo', 'Any claims'],
  ]);
});

test('combo choices from every fill are kept per tab, for the usage log', async () => {
  const { chrome, core, coordinator, tab } = await openPanel();
  core.state.tab = { ...quoteTab(1), carrier: { id: 'progressive' } };
  remember(coordinator, [{ filled: [], choices: [['2C1A', ['Transit 150', 'Transit 250']]] }]);
  // A searched combo lists other options on the next fill; the earlier ones are still options.
  remember(coordinator, [
    {
      filled: [],
      choices: [
        ['2C1A', ['Transit 350']],
        ['2C1B', ['Yes', 'No']],
      ],
    },
  ]);
  expect([...core.state.choices.get('2C1A')]).toEqual([
    'Transit 150',
    'Transit 250',
    'Transit 350',
  ]);
  expect([...core.state.choices.get('2C1B')]).toEqual(['Yes', 'No']);

  chrome.openTab({ ...quoteTab(1) });
  chrome.openTab({ ...quoteTab(2) });
  front(chrome, 2);
  await tab.refreshTab();
  expect(core.state.tab.id).toBe(2);
  expect(core.state.choices.size).toBe(0);
  front(chrome, 1);
  await tab.refreshTab();
  expect([...core.state.choices.get('2C1A')]).toEqual([
    'Transit 150',
    'Transit 250',
    'Transit 350',
  ]);
});

// What a refresh draws shows in what it does after drawing: the recorder goes into the tab drawn
// (injectRecorder, right after renderSite). Counting those stands for counting the draws.
test('overlapping tab refreshes: the latest wins, and one overtaken stops where it waited', async () => {
  const { chrome, core, tab, usageLog } = await openPanel();
  usageLog.startSession('intake-a');
  put(core.state, { intake: intakeOf(), tab: { ...quoteTab(1), carrier: { id: 'progressive' } } });
  /** @type {((tabs: import('./chrome-fake.js').FakeTab[]) => void)[]} */
  const answers = [];
  const query = chrome.api.tabs.query;
  chrome.api.tabs.query = () => new Promise((resolve) => answers.push(resolve));
  // The agent goes to tab 2, then straight to tab 3: tab 3's answer comes first, tab 2's late.
  const first = tab.refreshTab();
  const second = tab.refreshTab();
  await vi.waitFor(() => expect(answers.length).toBe(2));
  answers[1]([{ ...quoteTab(3), status: 'complete' }]);
  await second;
  answers[0]([{ ...quoteTab(2), status: 'complete' }]);
  await first;
  expect(core.state.tab.id).toBe(3);
  expect(core.state.tabSessions.has(3)).toBe(false);
  expect(core.state.tabSessions.has(2)).toBe(false);
  await settled(() => expect(recorderInto(chrome)).toEqual([3]));
  // A later call overtaking one past the swap: the earlier stops before drawing, the later draws.
  chrome.api.tabs.query = query;
  chrome.openTab({ ...quoteTab(3), active: true });
  /** @type {() => void} */
  let release = () => {};
  const get = chrome.api.storage.local.get;
  let held = false;
  chrome.api.storage.local.get = async (keys) => {
    if (!held) {
      held = true;
      await new Promise((resolve) => {
        release = () => resolve(undefined);
      });
    }
    return get(keys);
  };
  const slow = tab.refreshTab();
  await vi.waitFor(() => expect(held).toBe(true));
  await tab.refreshTab();
  release();
  await slow;
  await settled(() => expect(recorderInto(chrome)).toEqual([3, 3]));
  // A closed tab's session and quote state go with it (its view number stays: viewOf counts them),
  // as the wired panel (sidepanel.js) hears Chrome close it.
  wiredPage();
  const wired = await openPanel();
  await import('../../../sidepanel/sidepanel.js');
  await started(wired.chrome);
  const { state } = wired.core;
  state.tabSessions.set(5, { autoPaused: true });
  state.quoteStates.set(5, { code: 'FL' });
  state.viewTabs.set(5, 2);
  wired.chrome.events.tabs.onRemoved.fire(5, { windowId: 1, isWindowClosing: false });
  expect([state.tabSessions.has(5), state.quoteStates.has(5), state.viewTabs.get(5)]).toEqual([
    false,
    false,
    2,
  ]);
});

test('switching tabs stores and restores agent keys and the persistent pause', async () => {
  const { chrome, core, tab } = await openPanel();
  const { state } = core;
  put(state, {
    tab: { ...quoteTab(1, 'BusinessOwnerInfo'), carrier: { id: 'progressive' } },
    agentKeys: new Map([['BusinessOwnerInfo', new Set(['agent-key'])]]),
    autoPaused: true,
    autoPending: true,
  });
  chrome.openTab(quoteTab(1, 'BusinessOwnerInfo'));
  chrome.openTab(quoteTab(2));
  front(chrome, 2);
  await tab.refreshTab();
  expect(state.tab.id).toBe(2);
  expect(state.autoPaused).toBe(false);
  expect(state.autoPending).toBe(false);
  expect(state.agentKeys.size).toBe(0);
  expect(state.tabSessions.has(1)).toBe(true);
  expect(state.tabSessions.get(1)?.autoPaused).toBe(true);
  expect(state.tabSessions.get(1)?.agentKeys.get('BusinessOwnerInfo')?.has('agent-key')).toBe(true);

  const secondTabKeys = state.agentKeys;
  state.agentKeys.set('AddVehicle', new Set(['second-tab-key']));
  state.autoPaused = true;
  front(chrome, 1);
  await tab.refreshTab();
  expect(state.tab.id).toBe(1);
  expect(state.autoPaused).toBe(true);
  expect(state.agentKeys).not.toBe(secondTabKeys);
  expect([...state.agentKeys.get('BusinessOwnerInfo')]).toEqual(['agent-key']);
  expect(state.agentKeys.has('AddVehicle')).toBe(false);
});

test("a quote tab the panel has no record for starts on vehicle 1 and driver 1; the reopened panel keeps its tab's", async () => {
  const { chrome, core, tab } = await openPanel();
  const { state } = core;
  put(state, {
    tab: { ...quoteTab(1), carrier: { id: 'progressive' } },
    active: { drivers: 1, vehicles: 2, trailers: 0 },
  });
  chrome.openTab(quoteTab(1));
  chrome.openTab(quoteTab(2, 'AddDriver'));
  front(chrome, 2);
  await tab.refreshTab();
  expect({ ...state.active }).toEqual({ drivers: 0, vehicles: 0, trailers: 0 });
  state.active.drivers = 1;
  front(chrome, 1);
  await tab.refreshTab();
  expect({ ...state.active }).toEqual({ drivers: 1, vehicles: 2, trailers: 0 });

  // The panel opened again: the selection saved is that tab's, and only that tab's.
  for (const [saved, shown, drivers] of /** @type {const} */ ([
    [5, 5, 1],
    [4, 5, 0],
    [null, 5, 0],
  ])) {
    const reopened = await openPanel();
    put(reopened.core.state, {
      active: { drivers: 1, vehicles: 0, trailers: 0 },
      activeTab: saved,
    });
    reopened.chrome.openTab({ ...quoteTab(shown, 'AddDriver'), active: true });
    await reopened.tab.refreshTab();
    expect(reopened.core.state.active.drivers, `saved for tab ${saved}`).toBe(drivers);
  }
});

test('the driver a form named is the one entered once the list comes back; a form for no intake driver marks none', async () => {
  const { core, coordinator, usage } = await openPanel();
  const { state } = core;
  const carrier = { id: 'progressive', driverPage: 'AddDriver', driverList: 'DriverSummary' };
  put(state, {
    tab: { ...quoteTab(1, 'AddDriver'), carrier },
    active: { drivers: 1, vehicles: 0, trailers: 0 },
    intake: { record: {} },
    switches: { autoPages: false, autoFollowUps: false },
  });
  remember(
    coordinator,
    [
      {
        filled: [],
        halted: true,
        reason: 'This form is for Jordan Sample, not Casey Example',
        unitNamed: { list: 'drivers', index: 0 },
      },
    ],
    { page: 'AddDriver' },
  );
  expect({ ...state.unitNamed }).toEqual({ list: 'drivers', index: 0, page: 'AddDriver' });
  // The driver list comes back from the driver's form (the recorder's page_view).
  const back = () =>
    usage.onRecorderMessage(
      { ra: 'usage', event: 'page_view', page: 'DriverSummary', from: 'AddDriver', fields: 0 },
      { tab: { id: 1 }, frameId: 0 },
    );
  back();
  expect([...state.doneActions]).toEqual(['driverEntered:0']);
  expect(state.unitNamed).toBe(null);
  state.unitNamed = { list: 'drivers', index: null, page: 'AddDriver' };
  back();
  expect([...state.doneActions]).toEqual(['driverEntered:0']);
  // A blank form named no one: the selected driver, as before.
  back();
  expect([...state.doneActions].sort()).toEqual(['driverEntered:0', 'driverEntered:1']);
});

// A report's rows as the agent reads them: its label, what it says, its source tag (none for an
// intake answer, whose source is said only to screen readers: `quiet`), and whether it needs them.
/** @param {Panel} panel @param {import('./safety-01-helpers.js').ReportRow} rec */
const rowSaid = (panel, rec) => {
  const head = panel.reportRows.rowHead(rec, rec.source?.tag ?? null);
  return {
    label: rec.label,
    value: head.value,
    tag: head.tag?.text ?? null,
    quiet: rec.source?.quiet ?? null,
    need: rec.type === 'need',
  };
};
/** The report shown's rows, said. @param {Awaited<ReturnType<typeof loadPanel>>} panel */
const rowsSaid = (panel) =>
  /** @type {import('./safety-01-helpers.js').ReportRow[]} */ (panel.core.state.reportFor.list).map(
    (rec) => rowSaid(panel, rec),
  );
/** A panel on `page` of tab `id`, with its report box. @param {string} page @param {number} [id] @param {object} [extra] */
const onPage = async (page, id = 1, extra = {}) => {
  const panel = await openPanel();
  put(panel.core.state, { tab: { id, url: at(page), ...extra } });
  return panel;
};
const where = (/** @type {string} */ cls) => reportParts().findIndex(([c]) => c === cls);

test('fill report omits absent sections without rendering null text', async () => {
  const panel = await onPage('AddVehicle');
  panel.fill.renderReport([
    {
      fields: 1,
      filled: [{ label: 'Zip Code', shown: '21000' }],
      kept: [],
      failed: [],
      noData: [],
      leftRequired: [],
      actions: [],
    },
  ]);
  const nodes = [...reportBox().childNodes];
  expect(nodes.length).toBeGreaterThan(0);
  // Only the report's own nodes: no text node, no "null" or "false" said.
  expect(nodes.every((n) => n.nodeType === Node.ELEMENT_NODE)).toBe(true);
  expect(reportBox().textContent).not.toMatch(/null|false/);
  expect(rowsSaid(panel).map((r) => [r.label, r.value])).toEqual([['Zip Code', '21000']]);
});

test('fill report names an answer picked in place of one the page does not offer', async () => {
  const panel = await onPage('quote');
  const said =
    'The page doesn\'t offer "11 Payments" here: the fill picked "9 Payments", the plan with the most payments GEICO offers.';
  panel.fill.renderReport([
    {
      fields: 2,
      filled: [
        { label: 'give pay plan v2', shown: '9 Payments', standard: true, said },
        { label: 'Liability Coverage', shown: 'Bodily Injury and Property Damage Liability' },
      ],
      kept: [],
      failed: [],
      noData: [],
      leftRequired: [],
      actions: [{ id: 'printProposal', text: 'Print Quote Proposal' }],
    },
  ]);
  expect(headOf()).toEqual([{ line: 'said', text: said }]);
  expect(where('report-head')).toBeGreaterThanOrEqual(0);
  expect(where('report-head')).toBeLessThan(where('rows'));
  expect(panel.core.state.reportFor.left).toBe(0);
});

test('fill report counts answers an earlier pass on the page filled', async () => {
  const panel = await onPage('AddVehicle');
  panel.core.state.filled = new Map([
    ['ref:RiskInput.VIN', { path: 'vehicles[0].vin', shown: '1FTBR3X87MKA12345' }],
  ]);
  panel.fill.renderReport([
    {
      fields: 3,
      filled: [],
      failed: [],
      noData: [],
      leftRequired: [],
      actions: [],
      kept: [
        { label: 'VIN', key: 'ref:RiskInput.VIN' },
        { label: 'Annual Mileage', key: 'ref:RiskInput.AnnualMileage' },
      ],
    },
  ]);
  expect(panel.core.state.reportFor.filled).toBe(1);
  expect(rowsSaid(panel).map((r) => [r.label, r.value, r.tag])).toEqual([
    ['VIN', '1FTBR3X87MKA12345', null],
    ['Annual Mileage', 'left as the page had it', 'On the page'],
  ]);
});

test('fill report tags standards that an earlier pass filled or the page already had', async () => {
  const panel = await onPage('AddDriver');
  panel.core.state.filled = new Map([
    ['earlier-std', { path: null, shown: 'No', standard: true }],
    ['earlier-intake', { path: 'drivers[0].first', shown: 'Test' }],
  ]);
  panel.fill.renderReport([
    {
      fields: 4,
      filled: [],
      failed: [],
      noData: [],
      leftRequired: [],
      actions: [],
      kept: [
        { label: 'Defensive driver', key: 'earlier-std' },
        { label: 'First name', key: 'earlier-intake' },
        { label: 'Waiver', key: 'page-std', standard: true },
        { label: 'Middle', key: 'page-intake' },
      ],
    },
  ]);
  expect(rowsSaid(panel).map((r) => [r.label, r.tag])).toEqual([
    ['Defensive driver', 'TNI standard'],
    ['First name', null],
    ['Waiver', 'TNI standard'],
    ['Middle', 'On the page'],
  ]);
});

test("fill report tags answers filled from the agent's edits as theirs, and worked-out ones as such", async () => {
  const panel = await onPage('Drivers');
  panel.core.state.intake = {
    ...intakeOf(),
    agentEdited: ['drivers[0].gender', 'applicant.yearsInBusiness'],
  };
  panel.fill.renderReport(
    [
      {
        fields: 5,
        kept: [],
        failed: [],
        noData: [],
        leftRequired: [],
        actions: [],
        filled: [
          { label: 'First name', shown: 'Ann', path: 'drivers[0].first', stepId: 's1' },
          { label: 'Gender', shown: 'FEMALE', stepId: 's2' },
          {
            label: 'Years in business',
            shown: '3',
            path: 'applicant.yearsInBusiness',
            stepId: 's3',
          },
          { label: 'Year licensed', shown: '1997', stepId: 's4', standard: true },
          { label: 'Radius', shown: '300', stepId: 's5' },
        ],
      },
    ],
    {
      plan: [
        { id: 's2', from: ['drivers[0].gender'] },
        { id: 's4', from: ['drivers[0].dob'] },
        { id: 's5', from: ['operations.radius'] },
      ],
    },
  );
  expect(rowsSaid(panel).map((r) => [r.label, r.tag])).toEqual([
    ['First name', null],
    ['Gender', 'Your edit'],
    ['Years in business', 'Your edit'],
    ['Year licensed', 'TNI standard'],
    ['Radius', 'Worked out'],
  ]);
});

test('fill report lists every answer and item in the page order of their fields, the first item open', async () => {
  const panel = await onPage('Quote');
  panel.fill.renderReport([
    {
      fields: 10,
      kept: [],
      failed: [],
      noData: [],
      leftRequired: [],
      actions: [{ id: 'addNtl', text: 'Add NTL' }],
      filled: Array.from({ length: 9 }, (_, i) => ({
        label: `Q${i}`,
        key: `k${i}`,
        shown: 'x',
        order: i * 2,
      })),
      unknown: [{ key: 'u', label: 'Unfamiliar', order: 5 }],
    },
  ]);
  const rows = rowsSaid(panel);
  expect(rows.map((r) => r.label)).toEqual([
    'Q0',
    'Q1',
    'Q2',
    'Unfamiliar',
    'Q3',
    'Q4',
    'Q5',
    'Q6',
    'Q7',
    'Q8',
    'Clicked',
  ]);
  expect(rows.filter((r) => !r.need).map((r) => r.tag)).toEqual([
    ...Array(9).fill(null),
    'Clicked',
  ]);
  // An intake answer has no tag to read past, and says where it came from to screen readers.
  expect(rows.filter((r) => !r.need && !r.tag).map((r) => r.quiet)).toEqual(
    Array(9).fill('From the intake'),
  );
  expect(panel.core.state.reportFor.filled).toBe(9);
  expect(panel.core.state.reportFor.list.filter((r) => r.open).map((r) => r.label)).toEqual([
    'Unfamiliar',
  ]);
});

test('fill report lists a question asked as several boxes once, with the boxes ticked', async () => {
  const panel = await onPage('Quote');
  const boxes = [1, 2, 6, 9].map((n, i) => ({
    stepId: i,
    label: String(n),
    key: `s${n}`,
    shown: n === 6 ? 'checked' : 'unchecked',
    standard: true,
  }));
  panel.fill.renderReport(
    [
      {
        fields: 6,
        kept: [],
        failed: [],
        noData: [],
        leftRequired: [],
        actions: [],
        // An earlier step's field, filled again while hidden (pagekit otherStep): not this step's.
        filled: [
          { stepId: 9, label: 'Medical payment', key: 'm', shown: '$5,000', standard: true },
          ...boxes,
          {
            stepId: 8,
            label: '',
            name: 'Prior carrier 1',
            key: 'p',
            shown: 'NO PRIOR',
            otherStep: true,
          },
        ],
      },
    ],
    {
      plan: [0, 1, 2, 3].map((id) => ({
        id,
        group: 'Liability coverage auto symbol',
        value: id === 2,
      })),
    },
  );
  expect(rowsSaid(panel).map((r) => [r.label, r.value, r.tag])).toEqual([
    ['Medical payment', '$5,000', 'TNI standard'],
    ['Liability coverage auto symbol', '6', 'TNI standard'],
  ]);
  expect(panel.core.state.reportFor.filled).toBe(2);
});

// Answers on this page, opened (refreshAnswers, which reads the report shown back from the page).
test('answers on this page mark an answer the page shows differently now', async () => {
  const panel = await onPage('Quote', 1, { carrier: { id: 'progressive' } });
  const { core, fill, chrome } = panel;
  /** @param {string} key @param {string} field @param {string} value @param {number | null} [stepId] */
  const row = (key, field, value, stepId = null) => ({
    type: 'answer',
    key,
    field,
    value,
    stepId,
    changed: /** @type {string | null} */ (null),
  });
  const rows = [
    row('phone', 'Phone', '(312) 555-0100'),
    row('limit', 'Limit', '$1,000,000'),
    row('box', 'Box', 'checked'),
    row('gone', 'Gone', 'x'),
    row('off', 'Off', 'unchecked'),
    row('text', 'Text', 'Main St'),
    // The Google suggestion picked; the page then keeps the street only (the kit says it agrees).
    row('addr', 'Address', '5001 Sheridan Street Davenport, IA, USA', 7),
  ];
  // An item left for the agent, and a click: no answers of the fill's to read back.
  const body = [
    ...rows,
    { type: 'need', key: 'q', field: 'Q', settled: null },
    { type: 'answer', key: null, kind: 'clicked', value: 'Rates' },
  ];
  const plan = [
    { id: 7, kind: 'address-suggest', value: '5001 Sheridan Street Davenport, IA, USA' },
    { id: 8, kind: 'text', value: 'other' },
  ];
  core.state.reportFor = {
    key: 'r',
    fields: 8,
    tabId: 1,
    page: 'Quote',
    carrier: core.state.tab.carrier,
    plan,
    list: body,
  };
  /** @type {unknown[][]} */
  const asked = [];
  /** @type {Record<number, unknown[]>} */
  let shows = {
    0: [
      { key: 'phone', label: 'Phone', shown: '3125550100', empty: false },
      { key: 'limit', label: 'Limit', shown: '$500,000', empty: false },
    ],
    3: [
      { key: 'box', label: 'Box', shown: 'unchecked', empty: true },
      { key: 'off', label: 'Off', shown: 'unchecked', empty: true },
      { key: 'text', label: 'Text', shown: '', empty: true },
      { key: 'addr', label: 'Address', shown: '5001 Sheridan St', empty: false, agrees: true },
    ],
  };
  const frameKit = (/** @type {number} */ id) =>
    kitWith({
      readBack: (items, steps) => {
        asked.push(structuredClone([items, steps]));
        return shows[id] ?? [];
      },
    });
  pageOfFrames(chrome, () => [
    { frameId: 0, kit: frameKit(0) },
    { frameId: 3, kit: frameKit(3) },
  ]);
  fill.refreshAnswers();
  await vi.waitFor(() =>
    expect(document.getElementById('announce')?.textContent).toBe(
      '3 answers on the page changed since the fill.',
    ),
  );
  const [items, steps] = /** @type {[{ key: string }[], { id: number }[]]} */ (asked[0]);
  expect(items.map((x) => x.key)).toEqual(['phone', 'limit', 'box', 'gone', 'off', 'text', 'addr']);
  expect(steps.map((s) => s.id)).toEqual([7]);
  expect(rows[6].changed).toBe(null);
  expect(rows[0].changed).toBe(null);
  expect(rows[1].changed).toBe('Now on the page: $500,000');
  expect(rows[2].changed).toBe('Now on the page: unchecked');
  expect(rows[4].changed).toBe(null);
  expect(rows[5].changed).toBe('Now on the page: empty');
  expect(rows[3].changed).toBe(null);
  expect(items.length).toBe(rows.length);
  // Opened again once the agent put it back: no longer said changed.
  shows = { 0: [{ key: 'limit', label: 'Limit', shown: '$1,000,000', empty: false }] };
  fill.refreshAnswers();
  await vi.waitFor(() => expect(rows[1].changed).toBe(null));
  await vi.waitFor(() =>
    expect(document.getElementById('announce')?.textContent).toBe(
      '2 answers on the page changed since the fill.',
    ),
  );
  // Another page in front: nothing read.
  const reads = asked.length;
  core.state.tab.url = at('Drivers');
  fill.refreshAnswers();
  await new Promise((resolve) => {
    setTimeout(resolve, 30);
  });
  expect(asked.length).toBe(reads);
});

// A derived answer (plan.js `from`) links to the intake answers it was worked out from; a TNI
// standard is tagged, never linked; nothing links while the PDF isn't kept.
test('fill report links each answer to its source on the intake PDF', async () => {
  const panel = await onPage('Quote');
  const { core, fill } = panel;
  // Where each answer was read from on the PDF (intake.readFrom), and those fields' places.
  const places = {
    fields: {
      dot_number: { page: 0, rect: [74, 681, 162, 695] },
      company_name: { page: 1, rect: [10, 10, 20, 20] },
    },
  };
  const intake = {
    ...intakeOf(),
    places,
    rows: {},
    pdfKept: true,
    readFrom: { 'applicant.dot': ['dot_number'], 'applicant.name': [], 'amwins.q9': [] },
  };
  core.state.intake = intake;
  const frame = {
    fields: 3,
    kept: [],
    failed: [],
    noData: [],
    leftRequired: [],
    actions: [],
    filled: [
      { stepId: 0, label: 'DOT number', path: 'amwins.q4', shown: '1234567' },
      { stepId: 1, label: 'Company', path: 'applicant.name', shown: 'X' },
      { stepId: 2, label: 'Waiver', path: 'amwins.q9', shown: 'NONE', standard: true },
    ],
  };
  const recs = () =>
    /** @type {import('./safety-01-helpers.js').ReportRow[]} */ (core.state.reportFor.list);
  // The PDF's sheet, which See in intake opens (pdf-sheet-view.jsx, as sidepanel.js mounts it).
  const { mountPdf } = await import('../../../sidepanel/panel/pdf-sheet-view.jsx');
  mountPdf(document.getElementById('pdf-view'), {});
  // jsdom scrolls nothing: the sheet's page area takes the call.
  const scroller = /** @type {HTMLElement} */ (document.getElementById('pdf-scroll'));
  scroller.scrollTo = () => {};
  // A row with a place on the PDF has See in intake (report-view.jsx), which opens it there (seeRow).
  const links = () => recs().map((rec) => (rec.source?.place ? rec : null));
  fill.renderReport([frame], { plan: [{ id: 0, from: ['applicant.dot'] }] });
  expect(links()[0]).toBeTruthy();
  expect(rowsSaid(panel).map((r) => r.tag)).toEqual(['Worked out', null, 'TNI standard']);
  expect(recs()[1].source.title).toBe('Intake');
  await fill.rowActs.seeRow(links()[0]);
  expect(core.state.pdf.mark).toMatchObject({
    path: 'amwins.q4',
    from: ['applicant.dot'],
    label: 'DOT number',
    kind: 'derived',
    place: { page: 0 },
  });
  expect(links()[1]).toBe(null);
  expect(links()[2]).toBe(null);
  // An intake answer the PDF has a field for, on an intake of several pages: which page.
  intake.readFrom['applicant.name'] = ['company_name'];
  Object.assign(places, { pages: [{}, {}] });
  fill.renderReport([frame], { plan: [{ id: 0, from: ['applicant.dot'] }] });
  expect(recs()[1].source.title).toBe('Intake, page 2');
  expect(links()[1]).toBeTruthy();
  intake.pdfKept = false;
  core.state.pdfBytes = null;
  fill.renderReport([frame], { plan: [{ id: 0, from: ['applicant.dot'] }] });
  expect(links()).toEqual([null, null, null]);
  expect(recs()[1].source.title).toBe('Intake');
});

test('fill report names a field without a caption after its rule', async () => {
  const panel = await onPage('CoveragesRates');
  panel.fill.renderReport([
    {
      fields: 2,
      kept: [],
      noData: [],
      leftRequired: [],
      actions: [],
      filled: [{ label: '', name: 'Cargo commodity category', key: 'a', shown: 'Consumer Goods' }],
      failed: [{ label: '', name: 'Cargo commodity', key: 'b', reason: 'no option matches' }],
    },
  ]);
  expect(rowsSaid(panel).map((r) => [r.label, r.need])).toEqual([
    ['Cargo commodity', true],
    ['Cargo commodity category', false],
  ]);
});

test('fill report says when the carrier seems to have changed the page', async () => {
  const panel = await onPage('BusinessOwnerInfo', 1, { carrier: { name: 'Progressive' } });
  const frame = {
    fields: 8,
    filled: [],
    kept: [],
    failed: [],
    noData: [],
    leftRequired: [],
    actions: [],
    unknown: Array.from({ length: 5 }, (_, i) => ({ label: `Q${i}`, key: `k${i}` })),
    renamed: [{ name: 'Business / sole proprietor name' }],
    pageChanged: true,
  };
  panel.fill.renderReport([frame]);
  const alarmIn = () => headCards().find((c) => c.title === 'This page seems to have changed');
  const alarm = alarmIn();
  expect(alarm).toBeTruthy();
  // Red (no tone) and said at once.
  expect([alarm?.tone, alarm?.role]).toEqual(['', 'alert']);
  expect(alarm?.text).toMatch(
    /^Progressive seems to have changed this page: 5 question\(s\) aren't known, and "Business \/ sole proprietor name" moved/,
  );
  expect(where('report-head')).toBeLessThan(where('rows'));
  panel.fill.renderReport([{ ...frame, pageChanged: false }]);
  expect(alarmIn()).toBe(undefined);
});

test('fill report says a frame of the page was left out, and such a page is not said done', async () => {
  const panel = await onPage('AddVehicle');
  const { core, fill } = panel;
  const frame = {
    fields: 2,
    filled: [{ label: 'VIN', shown: '1FTBR3X87MKA12345' }],
    kept: [],
    failed: [],
    noData: [],
    leftRequired: [],
    actions: [],
  };
  fill.renderReport([frame], { tabId: 1, page: 'AddVehicle', leftOut: true });
  expect(headCards()).toEqual([
    {
      tone: 'warn',
      title: 'Part of this page wasn’t filled',
      text: 'A part of the page hadn’t loaded, so its questions weren’t read or filled. Check the page, then fill again.',
      notes: [],
      compare: [],
      actions: [],
      role: 'status',
    },
  ]);
  fill.renderReport([frame], { tabId: 1, page: 'AddVehicle' });
  expect(headOf()).toEqual([]);
  const empty = {
    fields: 0,
    filled: [],
    kept: [],
    failed: [],
    noData: [],
    leftRequired: [],
    actions: [],
  };
  fill.renderReport([empty], { tabId: 1, page: 'AddVehicle', leftOut: true });
  expect(core.state.reportFor.empty).toBe(undefined);
  expect(core.state.reportFor.notice).toMatch(/^Part of this page wasn’t filled. /);
  fill.renderReport([empty], { tabId: 1, page: 'AddVehicle' });
  expect(core.state.reportFor.empty).toBe(true);
});

test('fill report says a fill stopped short above its list, and a page continued is done', async () => {
  const { fill } = await onPage('AddVehicle');
  const frame = {
    fields: 2,
    filled: [{ label: 'VIN', shown: '1FTBR3X87MKA12345' }],
    kept: [],
    failed: [],
    noData: [],
    leftRequired: [],
    actions: [],
  };
  fill.renderReport([
    { ...frame, halted: true, reason: 'The page is still waiting on its server.' },
  ]);
  expect(headCards()).toEqual([
    {
      tone: '',
      title: 'Filling stopped',
      text: 'The page is still waiting on its server. Check the page, then fill again.',
      notes: [],
      compare: [],
      actions: [],
      role: 'alert',
    },
  ]);
  fill.renderReport([{ ...frame, halted: true }]);
  expect(headCards()[0].text).toBe('Check the page, then fill again.');
  fill.renderReport([{ ...frame, halted: true, reason: 'You stopped the fill.' }], {
    tabId: 1,
    page: 'AddVehicle',
    stopped: true,
  });
  expect(headCards()).toEqual([
    {
      tone: 'quiet',
      title: 'You stopped the fill',
      text: 'Nothing more was filled or clicked. What went in stays.',
      notes: [],
      compare: [],
      actions: [],
      role: 'status',
    },
  ]);
  fill.renderReport([frame]);
  expect(headOf()).toEqual([]);
  expect(where('report-head')).toBe(-1);
  // The AI's place, hidden, then the list (the list's own node is drawn, not hidden).
  expect(reportParts()).toEqual([
    ['needs-head', true],
    ['rows', false],
  ]);
  fill.renderReport([{ ...frame, advanced: 'Continue' }]);
  expect(headOf()).toEqual([{ done: '1 answer in. Clicked “Continue” for you.' }]);
});

// Mark done is a row's button (report-view.jsx), which does what rowActs.markRow says.
test('Mark done settles only the chosen field on the current page, without filling or continuing', async () => {
  const { chrome, core, fill } = await onPage('Rates');
  const { state } = core;
  fill.renderReport([
    {
      fields: 3,
      unknown: [
        { key: '200F', label: 'First', order: 0 },
        { key: 'other', label: 'Second', order: 1 },
        { key: '200F', label: 'Third', order: 2 },
      ],
    },
  ]);
  const [first, second, third] = /** @type {import('./safety-01-helpers.js').ReportRow[]} */ (
    state.reportFor.list
  );
  await fill.rowActs.markRow(first, { tabId: 1, page: 'Rates' });
  expect([first.settled, typeof first.note?.undo]).toEqual(['marked', 'function']);
  // Another tab or page, or a fill running: nothing.
  await fill.rowActs.markRow(second, { tabId: 2, page: 'Rates' });
  await fill.rowActs.markRow(second, { tabId: 1, page: 'OldPage' });
  state.filling = true;
  await fill.rowActs.markRow(second, { tabId: 1, page: 'Rates' });
  expect(second.settled).toBe(null);
  expect([...state.agentKeys.get('Rates')]).toEqual(['200F']);
  // A field the agent already edited on the page is theirs: nothing to undo.
  state.filling = false;
  await fill.rowActs.markRow(third, { tabId: 1, page: 'Rates' });
  expect([third.settled, third.note?.undo]).toEqual(['marked', null]);
  // Nothing was filled or clicked: nothing was asked of the page.
  expect(chrome.callsTo('scripting.executeScript')).toEqual([]);
});

test("Undo after Mark done gives the field back only while the agent hasn't answered it on the page", async () => {
  vi.useFakeTimers();
  const { core, fill, reportRows } = await onPage('Rates');
  const { state } = core;
  const ask = (/** @type {string} */ key) => ({
    key,
    label: key,
    controlKind: 'select',
    options: ['Yes', 'No'],
    order: key === '200F' ? 0 : 1,
  });
  fill.renderReport([{ fields: 2, unknown: [ask('200F'), ask('300F')] }]);
  const [answered, item] = /** @type {import('./safety-01-helpers.js').ReportRow[]} */ (
    state.reportFor.list
  );
  await fill.rowActs.markRow(answered, { tabId: 1, page: 'Rates' });
  expect(announced()).toBe('Filled 0 answers. 2 left for you. 1 left for you on this page.');
  const undo = answered.note.undo;
  // Answered on the page since it was marked: the agent's edit stays protected.
  fill.answeredOnPage('Rates', [{ key: '200F', label: '200F', after: 'Yes' }]);
  const note = answered.note;
  const left = state.reportFor.left;
  const live = /** @type {HTMLElement} */ (document.getElementById('announce'));
  live.textContent = '';
  await undo();
  expect([...state.agentKeys.get('Rates')]).toContain('200F');
  // Not counted again: nothing said.
  expect([answered.settled, answered.note, state.reportFor.left, announced()]).toEqual([
    'answered',
    note,
    left,
    '',
  ]);
  // Marked, then undone: the field is given back, and what's left is counted again.
  await fill.rowActs.markRow(item, { tabId: 1, page: 'Rates' });
  expect(announced()).toBe('Nothing is left for you on this page.');
  await item.note.undo();
  expect([...state.agentKeys.get('Rates')]).toEqual(['200F']);
  expect([item.settled, state.reportFor.left]).toEqual([null, 1]);
  expect(announced()).toBe('1 left for you on this page.');
  // Open again: Mark done is back (drawRow shows it on a row not settled), its row says what it
  // waits on and its note is empty (the row itself says where to answer it).
  expect([reportRows.rowClass(item), reportRows.rowHead(item), item.note]).toEqual([
    'row need',
    { icon: '?', value: 'Needs your answer', tag: null },
    null,
  ]);
});

test("fill report says Continue wasn't clicked when something was open over it", async () => {
  const { fill } = await onPage('AddVehicle');
  const said = (/** @type {object[]} */ frames) => {
    fill.renderReport(frames);
    // A yellow card, said politely.
    for (const card of headCards())
      expect([card.tone, card.role, card.text]).toEqual([
        'warn',
        'status',
        `Close what is open over ${/weren’t/.test(card.title ?? '') ? 'them' : 'it'}, then fill again.`,
      ]);
    return headCards().map((c) => c.title);
  };
  const frame = {
    fields: 1,
    filled: [{ label: 'VIN', shown: '1FTBR3X87MKA12345' }],
    kept: [],
    failed: [],
    noData: [],
    leftRequired: [],
    actions: [],
  };
  expect(
    said([
      {
        ...frame,
        covered: true,
        blockers: ['something on the page is open over Continue: close it, then fill again'],
      },
    ]),
  ).toEqual(['Continue wasn’t clicked']);
  expect(said([frame])).toEqual([]);
  // Continued in another frame: nothing to say.
  expect(
    said([
      { ...frame, covered: true },
      { ...frame, advanced: 'Continue' },
    ]),
  ).toEqual([]);
  // A helper held for it (pagekit `coveredHelpers`), by its words.
  expect(said([{ ...frame, coveredHelpers: ['Lookup VIN'] }])).toEqual([
    'Lookup VIN wasn’t clicked',
  ]);
  expect(
    said([
      { ...frame, coveredHelpers: ['Lookup VIN'] },
      { ...frame, covered: true },
    ]),
  ).toEqual(['Lookup VIN and Continue weren’t clicked']);
});

test('each item left for the agent has a labelled Mark done bound to its field and page', async () => {
  const { core, fill, usageLog } = await onPage('Rates', 7);
  core.state.intake = intakeOf();
  /** @type {Record<string, unknown>[]} */
  const dismissed = [];
  usageLog.onLogged((events) => dismissed.push(...eventsOf(events, 'check_dismissed')));
  fill.renderReport([
    {
      fields: 3,
      halted: true,
      unknown: [{ key: '200F', label: 'Vehicle field' }],
      failed: [{ key: 'failed', label: 'Rejected', reason: 'invalid' }],
      noData: [{ key: 'missing', label: 'Missing' }],
    },
  ]);
  // Each has a field, so its row has a Mark done labelled with it (report-view.jsx), which marks it on
  // the report's tab and page (markRow).
  const needs = /** @type {import('./safety-01-helpers.js').ReportRow[]} */ (
    core.state.reportFor.list
  ).filter((r) => r.type === 'need');
  expect(needs.map((r) => [r.label, r.x.key])).toEqual([
    ['Vehicle field', '200F'],
    ['Rejected', 'failed'],
    ['Missing', 'missing'],
  ]);
  expect(core.state.reportFor.ctx).toMatchObject({ tabId: 7, page: 'Rates' });
  for (const rec of needs) await fill.rowActs.markRow(rec, core.state.reportFor.ctx);
  expect([...core.state.agentKeys.get('Rates')]).toEqual(['200F', 'failed', 'missing']);
  expect(needs.map((r) => r.settled)).toEqual(['marked', 'marked', 'marked']);
  // And the row, for the log of what was dismissed.
  expect(dismissed.map((e) => e.label)).toEqual(['Vehicle field', 'Rejected', 'Missing']);
});

test('the page list keeps items in the page order of their fields, the first open, their notes empty', async () => {
  const panel = await onPage('Rates', 7);
  const { core, fill, reportRows } = panel;
  fill.renderReport([
    {
      fields: 7,
      filled: [],
      actions: [],
      unknown: [
        { key: 'u', label: 'Unfamiliar', order: 5 },
        { key: 'z', label: 'No place' },
      ],
      failed: [{ key: 'f', label: 'Failed', reason: 'invalid', order: 1 }],
      noData: [
        { key: null, label: 'Helper', note: 'Click it yourself.' },
        { key: 'n', label: 'Missing', order: 3 },
      ],
      leftRequired: [{ key: 'r', label: 'Required', order: 4 }],
      kept: [
        { key: 'k', label: 'Differs', differs: true, order: 2 },
        { key: 'same', label: 'Kept', order: 0 },
      ],
      checks: [{ key: 'c', label: 'Check', note: 'Check it.', order: 0 }],
    },
    { fields: 1, filled: [], actions: [], noData: [{ key: 'g', label: 'Other frame', order: 0 }] },
  ]);
  const recs = /** @type {import('./safety-01-helpers.js').ReportRow[]} */ (
    core.state.reportFor.list
  );
  expect(recs.map((r) => rowSaid(panel, r).label)).toEqual([
    'Kept',
    'Check',
    'Failed',
    'Differs',
    'Missing',
    'Required',
    'Unfamiliar',
    'Other frame',
    'No place',
    'Helper',
  ]);
  const needs = recs.filter((r) => rowSaid(panel, r).need);
  expect(needs.map((r) => r.label)).toEqual([
    'Check',
    'Failed',
    'Differs',
    'Missing',
    'Required',
    'Unfamiliar',
    'Other frame',
    'No place',
    'Helper',
  ]);
  expect(needs.map((r) => r.open)).toEqual([true, ...Array(8).fill(false)]);
  // No line above the list.
  expect(reportBox().querySelector('.needs-say')).toBe(null);
  // An item with a field, or a helper's reminder, can be marked done here; one with neither (a
  // helper the fill couldn't click) has no Mark done, so its row says only where to do it.
  expect(needs.map((r) => (r.pickable ? undefined : reportRows.needSay(r)))).toEqual([
    ...Array(8).fill('Answer it on the page, then mark it done.'),
    'Do it on the rater page.',
  ]);
  expect(needs.every((r) => r.note === null)).toBe(true);
  expect(core.state.reportFor.left).toBe(9);
});

test('each item with a field has a labelled Show on page bound to its field, tab, page and carrier', async () => {
  const carrier = { id: 'progressive', world: 'MAIN' };
  const { chrome, core, fill } = await onPage('Rates', 7, { carrier });
  /** @type {unknown[][]} */
  const revealed = [];
  pageOfFrames(chrome, () => [
    {
      frameId: 0,
      kit: kitWith({
        reveal: (...args) => {
          revealed.push(args);
          return true;
        },
      }),
    },
  ]);
  fill.renderReport([
    {
      fields: 2,
      unknown: [{ key: '200F', label: 'Vehicle field', order: 0 }],
      noData: [{ key: null, label: 'Helper', note: 'Click it yourself.' }],
    },
  ]);
  // An item with a field has Show on page, labelled with it (report-view.jsx); one without has none.
  const shown = /** @type {import('./safety-01-helpers.js').ReportRow[]} */ (
    core.state.reportFor.list
  ).filter((r) => r.type === 'need' && r.x.key);
  expect(shown.map((r) => r.label)).toEqual(['Vehicle field']);
  // It shows the field on the report's tab and page, in the carrier's world (showRow).
  await fill.rowActs.showRow(shown[0], core.state.reportFor.ctx);
  expect(revealed).toEqual([['200F', 'Vehicle field']]);
  const asked = chrome
    .callsTo('scripting.executeScript')
    .map(([i]) => /** @type {import('./chrome-fake.js').Injection} */ (i))
    .filter((i) => i.args?.[0] === '200F');
  expect(asked.map((i) => [i.target.tabId, i.world])).toEqual([[7, 'MAIN']]);
});

// Show on page only scrolls and flashes the field (pagekit reveal), in whichever frame of the item's
// own tab has it; it is never sent to another tab or page.
test("Show on page asks every frame of the item's own tab to reveal its field, and says when none has it", async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const carrier = { id: 'progressive', world: 'MAIN' };
  const { chrome, core, fill } = await onPage('Rates', 7, { carrier });
  /** @type {unknown[][]} */
  const revealed = [];
  let presentReads = 0;
  const never = () => {
    throw new Error('Show on page only reveals');
  };
  const present = () => {
    presentReads++;
    return [];
  };
  /** @type {import('./safety-01-helpers.js').PageFrame[] | Error} */
  let frames = [
    { frameId: 0, kit: kitWith({ reveal: () => false, present }) },
    {
      frameId: 3,
      kit: kitWith({
        reveal: (...args) => {
          revealed.push(args);
          return true;
        },
        fill: never,
        answer: never,
        present,
      }),
    },
  ];
  pageOfFrames(chrome, () => {
    if (frames instanceof Error) throw frames;
    return frames;
  });
  fill.renderReport([
    {
      fields: 2,
      unknown: [{ key: '200F', label: 'Vehicle field', order: 0 }],
      noData: [{ key: null, label: 'Helper', note: 'Click it yourself.' }],
    },
  ]);
  const [item, helper] = /** @type {import('./safety-01-helpers.js').ReportRow[]} */ (
    core.state.reportFor.list
  );
  const show = (
    /** @type {import('./safety-01-helpers.js').ReportRow} */ rec,
    tabId = 7,
    page = 'Rates',
  ) => fill.rowActs.showRow(rec, { tabId, page, carrier });
  const live = /** @type {HTMLElement} */ (document.getElementById('announce'));
  await vi.advanceTimersByTimeAsync(100);
  live.textContent = '';
  // Another tab or page, or an item without a field: nothing is asked of any page.
  await show(item, 8);
  await show(item, 7, 'OldPage');
  await show(helper);
  expect(chrome.callsTo('scripting.executeScript')).toEqual([]);
  await show(item);
  expect(revealed).toEqual([['200F', 'Vehicle field']]);
  const asked = chrome
    .callsTo('scripting.executeScript')
    .map(([i]) => /** @type {import('./chrome-fake.js').Injection} */ (i))
    .filter((i) => i.args?.[0] === '200F');
  expect(asked.map((i) => [i.target.tabId, i.world, i.args])).toEqual([
    [7, 'MAIN', ['200F', 'Vehicle field']],
  ]);
  await vi.advanceTimersByTimeAsync(100);
  expect([item.where, live.textContent, presentReads]).toEqual([null, '', 0]);
  // No frame has it (a kit without reveal finds nothing either): said on the item and announced, for
  // a few seconds, and the list is checked against the page (checkItems: one read of it).
  frames = [{ frameId: 0, kit: kitWith({ present }) }];
  await show(item);
  expect(item.where).toBe('Not on the page now (it may be in a closed section).');
  await vi.advanceTimersByTimeAsync(100);
  // Said first; what follows is checkItems' recount (the item gone from the page leaves the list).
  expect(live.textContent).toMatch(/^Not on the page now \(it may be in a closed section\)\./);
  await vi.waitFor(() => expect(presentReads).toBe(1));
  await vi.advanceTimersByTimeAsync(6000);
  expect(item.where).toBe(null);
  // The page navigating meanwhile: not found either.
  frames = new Error('Frame was removed');
  await show(item);
  expect(item.where).toBe('Not on the page now (it may be in a closed section).');
});

// Live run 2026-10-19: a step shown again without any change (AmWINS' Drivers and Vehicles tabs) left
// the panel on the other step's report. The recorder's step_shown moves it.
test('the panel follows a step the recorder saw shown, and only a known step of this tab', async () => {
  const { core, pdfView } = await openPanel();
  const { state } = core;
  put(state, {
    tab: {
      id: 1,
      url: at('application'),
      carrier: {
        id: 'amwins',
        layoutSteps: ['Drivers', 'Vehicles'],
        quoteSteps: [
          { name: 'Drivers', step: 'Drivers' },
          { name: 'Vehicles', step: 'Vehicles' },
        ],
      },
    },
    intake: intakeOf(),
    tabSteps: new Map([[1, 'Vehicles']]),
  });
  // The header says the step the tab is on (renderSite).
  const header = /** @type {HTMLElement} */ (document.getElementById('site-step'));
  pdfView.noteStep(
    fromRecorder({
      ra: 'usage',
      event: 'step_shown',
      page: '/application/businessauto',
      step: 'Drivers',
    }),
    { tab: { id: 1 } },
  );
  expect([state.tabSteps.get(1), header.textContent]).toEqual(['Drivers', 'Drivers page']);
  // The same step: nothing to redraw.
  header.textContent = 'as drawn';
  pdfView.noteStep(fromRecorder({ ra: 'usage', event: 'step_shown', step: 'Drivers' }), {
    tab: { id: 1 },
  });
  expect([state.tabSteps.get(1), header.textContent]).toEqual(['Drivers', 'as drawn']);
  // An unknown heading or another tab: kept.
  pdfView.noteStep(fromRecorder({ ra: 'usage', event: 'step_shown', step: 'Insured by Jane' }), {
    tab: { id: 1 },
  });
  pdfView.noteStep(fromRecorder({ ra: 'usage', event: 'step_shown', step: 'Vehicles' }), {
    tab: { id: 2 },
  });
  expect([state.tabSteps.get(1), state.tabSteps.has(2), header.textContent]).toEqual([
    'Drivers',
    false,
    'as drawn',
  ]);
});

test('a fill report does not list the buttons waiting on others', async () => {
  const panel = await onPage('Rates');
  panel.fill.renderReport([
    {
      fields: 1,
      filled: [{ label: 'A', key: 'a', shown: 'x' }],
      kept: [],
      failed: [],
      noData: [],
      leftRequired: [],
      actions: [],
      blocked: [{ text: 'Recalculate', label: 'Recalculate', reason: 'waits on the bill plan' }],
    },
  ]);
  // Counted (the dock's Buttons left to click), never a row nor a section of its own.
  expect(panel.core.state.reportFor.waiting).toBe(1);
  expect(rowsSaid(panel).map((r) => r.label)).toEqual(['A']);
  expect(reportBox().textContent).not.toMatch(/Buttons waiting|Recalculate/);
});

test('an automatic fill says so on This page and brings it into view, unless the agent is working on the Intake tab', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const { core, fill, coordinator } = await onPage('Quote', 1, { carrier: { id: 'progressive' } });
  const { state } = core;
  state.intake = intakeOf();
  const frame = {
    fields: 2,
    kept: [],
    failed: [],
    noData: [],
    leftRequired: [],
    actions: [],
    filled: [{ label: 'A', key: 'a', shown: 'x' }],
  };
  fill.renderReport([frame], { auto: 'page' });
  expect(state.reportFor.auto).toBe(true);
  expect(state.reportFor.list.length).toBe(1);
  // This page says it was filled automatically (pageTabSaid); a fill asked for doesn't.
  expect(state.steps.fill.note).toBe('1 filled automatically');
  fill.renderReport([frame]);
  expect(state.steps.fill.note).toBe('1 filled');
  // showFinish: the page's answers in view (steps 2 and 3), unless the agent works in step 1.
  const pageView = /** @type {HTMLElement} */ (document.getElementById('page-view'));
  let scrolled = 0;
  pageView.scrollIntoView = () => {
    scrolled++;
  };
  const field = Object.assign(document.createElement('input'), { id: 'working-here' });
  const checkView = /** @type {HTMLElement} */ (document.getElementById('check-view'));
  checkView.append(field);
  const shown = () => [state.view, pageView.hidden, scrolled];
  // Step 1 in view, the agent typing in it.
  const working = () => {
    state.view = 'check';
    pageView.hidden = true;
    checkView.hidden = false;
    field.focus();
  };
  working();
  coordinator.showFinish({ auto: true });
  expect(shown()).toEqual(['check', true, 0]);
  expect(document.activeElement).toBe(field);
  field.blur();
  coordinator.showFinish({ auto: true });
  expect(shown()).toEqual(['page', false, 1]);
  // Asked for (Fill this page): the answers come into view wherever the agent is.
  working();
  coordinator.showFinish();
  expect(shown()).toEqual(['page', false, 2]);
});

// Live review 2026-10-09 (r20): switching to another quote tab and back lost the fill report, and a
// fill finishing on another tab put its report on the tab in front. Each tab and page (on AmWINS,
// each step) keeps its own, with its nodes, so its buttons and AI cards work again.
test('each tab, page and AmWINS step keeps its own fill report, shown again with its nodes', async () => {
  const { core, coordinator, reportModel } = await openPanel();
  const { state } = core;
  const amw = { layoutSteps: ['Applicant', 'Vehicles'] };
  const prog = { vehiclePages: ['AddVehicle'] };
  put(state, {
    tab: { id: 1, url: at('Rates'), carrier: prog },
    reports: new Map(),
    reportFor: null,
    active: { vehicles: 0, drivers: 0, trailers: 0 },
    tabSteps: new Map(),
  });
  const node = (/** @type {string} */ text) =>
    Object.assign(document.createElement('div'), { textContent: text });
  const shown = () => [...reportBox().childNodes].map((n) => n.textContent);
  const a = {
    key: reportModel.reportKey(1, 'Rates', prog),
    tabId: 1,
    fields: 3,
    restored: undefined,
  };
  coordinator.putReport(a, [node('A-row')]);
  expect([shown(), state.reportFor]).toEqual([['A-row'], a]);
  // A fill finishing on tab 2 while tab 1 is in front: kept for tab 2, not shown here.
  const b = { key: reportModel.reportKey(2, 'Quote', amw, {}, 'Vehicles'), tabId: 2, fields: 5 };
  coordinator.putReport(b, [node('B-row')]);
  expect([shown(), state.reportFor]).toEqual([['A-row'], a]);
  // Tab 2 in front on that step; then its next step, at the same address: a different report.
  state.tab = { id: 2, url: at('Quote'), carrier: amw };
  state.tabSteps.set(2, 'Vehicles');
  expect(coordinator.showReport()).toBe(b);
  expect(shown()).toEqual(['B-row']);
  state.tabSteps.set(2, 'Applicant');
  expect(coordinator.showReport()).toBe(null);
  expect(shown()).toEqual([]);
  // Back on tab 1: its report as it was, said to be from an earlier fill.
  state.tab = { id: 1, url: at('Rates'), carrier: prog };
  expect(coordinator.showReport()).toBe(a);
  expect(shown()).toEqual(['A-row']);
  expect(a.restored).toBe(true);
  // One vehicle's page is not the next one's.
  state.tab = { id: 1, url: at('AddVehicle'), carrier: prog };
  const v0 = { key: reportModel.reportKey(1, 'AddVehicle', prog), tabId: 1, fields: 1 };
  coordinator.putReport(v0, [node('V0')]);
  state.active = { vehicles: 1, drivers: 0, trailers: 0 };
  expect(coordinator.showReport()).toBe(null);
  // A fill problem on a page without a report makes one there; on one with a report, it's said in it.
  coordinator.fillProblem({ tabId: 1, page: 'AddVehicle', carrier: prog }, 'The tab was closed');
  expect(state.reportFor.error).toBe('The tab was closed');
  coordinator.fillProblem(
    { tabId: 1, page: 'AddVehicle', carrier: prog },
    'No questions found.',
    'notice',
  );
  expect([state.reportFor.error, state.reportFor.notice]).toEqual([null, 'No questions found.']);
  // A closed tab's reports go with it; the one shown, when it's among them, leaves steps 2 and 3.
  state.tab = { id: 2, url: at('Quote'), carrier: amw };
  state.tabSteps.set(2, 'Vehicles');
  coordinator.showReport();
  coordinator.dropReports((e) => e.tabId === 2);
  expect([state.reports.has(b.key), state.reportFor, shown()]).toEqual([false, null, []]);
  expect(state.reports.has(a.key)).toBe(true);
  coordinator.dropReports();
  expect(state.reports.size).toBe(0);
});

// Live review 2026-10-09: "3 left for you" stayed at 3 after the agent answered them on the page. An
// answer that went in and that the agent changed on the page is theirs now: said so on its row.
test('"left for you" follows what the agent settles, without a refill', async () => {
  vi.useFakeTimers();
  const { core, fill, reportRows } = await onPage('Rates');
  const need = (/** @type {string} */ key) =>
    reportRows.needRecord({ key, label: key.toUpperCase() }, undefined, 'Rates');
  const items = [need('a'), need('b')];
  const done = {
    type: 'answer',
    kind: 'intake',
    key: 'c',
    field: 'C',
    value: 'Old',
    changed: /** @type {string | null} */ ('Now on the page: x'),
    head: null,
  };
  const entry = {
    key: 'k',
    fields: 4,
    left: 2,
    advanced: null,
    list: [...items, done],
    settled: undefined,
  };
  core.state.reportFor = entry;
  fill.answeredOnPage('Rates', [{ key: 'a', label: 'A', after: 'Yes' }, { key: 'zzz' }]);
  expect([entry.left, entry.settled, announced()]).toEqual([
    1,
    false,
    '1 left for you on this page.',
  ]);
  // Settled with what the page holds now.
  expect([items[0].settled, reportRows.rowHead(items[0]).value]).toEqual(['answered', 'Yes']);
  fill.answeredOnPage('OtherPage', [{ key: 'b' }]);
  expect(entry.left).toBe(1);
  fill.answeredOnPage('Rates', [{ key: 'b' }, { key: 'c', label: 'Something else', after: 'New' }]);
  expect([entry.left, entry.settled]).toEqual([0, true]);
  expect(announced()).toBe('Nothing is left for you on this page.');
  expect([done.value, done.changed]).toEqual(['New', null]);
  expect(reportRows.rowHead(done)).toEqual({
    icon: '✓',
    value: 'New',
    tag: { kind: 'you', text: 'You', title: 'You changed it on the page: no fill puts it back' },
  });
  // An answer changed without a value read: left as it was.
  const head = done.head;
  fill.answeredOnPage('Rates', [{ key: 'c' }]);
  expect([done.value, done.head]).toEqual(['New', head]);
});

// Review 2026-10-22: rows of one repeated question share its key (one per driver). The agent's change
// to one of them retags that row only, by its label; one that doesn't say which leaves them all.
test('an answer the agent changes on the page retags only its own row where rows share a key', async () => {
  const { core, fill, reportRows } = await onPage('Drivers');
  const row = (/** @type {string} */ field) => ({
    type: 'answer',
    kind: 'intake',
    key: 'k',
    field,
    value: 'Old',
    head: null,
  });
  const rows = [row('Driver 1'), row('Driver 2')];
  core.state.reportFor = { key: 'k', fields: 2, left: 0, list: rows };
  fill.answeredOnPage('Drivers', [{ key: 'k', label: 'Driver 2', after: 'No' }]);
  expect(
    rows.map((r) => [r.value, reportRows.rowHead(r).value, !!reportRows.rowHead(r).tag]),
  ).toEqual([
    ['Old', 'Old', false],
    ['No', 'No', true],
  ]);
  fill.answeredOnPage('Drivers', [{ key: 'k', label: 'Driver', after: 'Yes' }]);
  expect(rows.map((r) => r.value)).toEqual(['Old', 'No']);
});

// Audit 2026-11-07 (ENG-07): a fill whose call rejected logs fill_error with the kit's timeline, read
// from the tab's frames (the first that has one) and redacted as a fill_run's.
test("a fill error carries the kit's timeline, read from the page and redacted", async () => {
  const { chrome, coordinator, usageLog } = await openPanel();
  /** @type {Record<string, unknown>[]} */
  const logged = [];
  usageLog.onLogged((events) => logged.push(...eventsOf(events, 'fill_error')));
  const timeline = [
    {
      what: 'answer',
      at: 5,
      key: 'ref:Role',
      label: "Jordan's Role",
      kind: 'choice',
      ok: false,
      ms: 9,
    },
  ];
  chrome.openTab({ id: 1, url: at('quote') });
  // A frame with an empty timeline, one with the fill's, and one without the kit (which answers null).
  pageOfFrames(chrome, () => [
    { frameId: 0, kit: kitWith({ timeline: () => [] }) },
    { frameId: 1, kit: kitWith({ timeline: () => timeline }) },
    { frameId: 2, kit: null },
  ]);
  const ctx = {
    tabId: 1,
    carrier: { id: 'geico' },
    page: '/quote',
    run: 'r',
    intake: { record: { applicant: { owner1: 'Jordan Sample' } } },
  };
  coordinator.logFillError(ctx, new Error('x'), await coordinator.fillTimeline(ctx));
  const [entry] = /** @type {Record<string, unknown>[]} */ (logged[0].timeline);
  expect(/** @type {unknown[]} */ (logged[0].timeline).length).toBe(1);
  expect(entry).toMatchObject({ what: 'answer', at: 5, kind: 'choice', ok: false, ms: 9 });
  expect(entry.label).toMatch(/'s Role$/);
  expect(String(entry.label)).not.toContain('Jordan');
  // Nothing read (the page gone, or the call slow): the event without one.
  chrome.answer.executeScript = () => {
    throw new Error('No tab with id: 1');
  };
  coordinator.logFillError(ctx, new Error('x'), await coordinator.fillTimeline(ctx));
  expect('timeline' in logged[1]).toBe(false);
  expect(await coordinator.fillTimeline({ ...ctx, carrier: { id: 'test', practice: true } })).toBe(
    null,
  );
});

test('during a quote, switching to a non-rater tab keeps the panel on the quote tab (background)', async () => {
  const { chrome, core, tab } = await openPanel();
  const { state } = core;
  put(state, {
    intake: intakeOf(),
    tab: { ...quoteTab(1, 'AddVehicle'), carrier: { id: 'progressive', name: 'Progressive' } },
    autoPages: new Set(['AddVehicle']),
  });
  chrome.openTab(quoteTab(1, 'AddDriver'));
  chrome.openTab({ id: 9, url: 'https://mail.example.test/inbox' });
  front(chrome, 9);
  await tab.refreshTab();
  expect(state.tab.id).toBe(1);
  expect(state.tab.background).toBe(true);
  // It follows the quote tab as it moves on, and keeps the quote's progress.
  expect(state.tab.url).toMatch(/AddDriver/);
  expect(state.autoPages.has('AddVehicle')).toBe(true);
  // No card for a site that is not a rater.
  expect(state.cards.held).toBe(null);
  // The quote tab closed: the panel follows the active tab.
  state.tab = { ...quoteTab(3), carrier: { id: 'progressive', name: 'Progressive' } };
  await tab.refreshTab();
  expect(state.tab.id).toBe(9);
});

// The agent opens GEICO to look something up while Progressive fills: the panel stays on the
// Progressive tab, its follow-ups and Continue going on there, and nothing fills GEICO.
const geicoTab = (id, extra = {}) => ({
  id,
  url: 'https://gateway.geico.com/quote#/vehicles',
  windowId: 1,
  ...extra,
});

test('during a quote, another rater tab in front is only looked at: the panel stays on the quote tab until the agent moves the quote', async () => {
  const { chrome, core, coordinator, tab } = await openPanel();
  const { state } = core;
  put(state, {
    intake: intakeOf(),
    tab: {
      ...quoteTab(1, 'AddVehicle'),
      carrier: { id: 'progressive', name: 'Progressive' },
      windowId: 1,
    },
    autoPages: new Set(['AddVehicle']),
    filled: new Map([['vin', { path: 'vehicles[0].vin', shown: '1FT' }]]),
  });
  // The Progressive quote was started with this intake (quote-owner.js).
  state.quoteOwners.set(1, 'intake-a');
  chrome.openTab({ ...quoteTab(1, 'AddDriver'), windowId: 1 });
  chrome.openTab(geicoTab(2));
  front(chrome, 2);
  await tab.refreshTab();
  expect(state.tab.id).toBe(1);
  expect(state.tab.background).toBe(true);
  expect(state.tab.carrier.id).toBe('progressive');
  expect(state.tab.url).toMatch(/AddDriver/);
  // The quote tab keeps its records; nothing was put away.
  expect(state.autoPages.has('AddVehicle') && state.filled.has('vin')).toBe(true);
  expect(state.tabSessions.has(1)).toBe(false);
  expect(state.lookingAt.id).toBe(2);
  expect(state.cards.held.title).toMatch(
    /GEICO is in front\. The panel stays on the Progressive quote/,
  );
  expect(state.cards.held.actions.map((a) => a.label)).toEqual([
    'Quote GEICO here',
    'Back to Progressive',
  ]);

  // Follow-ups for the quote tab still run: the panel is on its page.
  coordinator.scheduleAutoFill('AddDriver');
  expect(state.autoTimer).toBe(null);
  state.autoPages.add('AddDriver');
  coordinator.scheduleAutoFill('AddDriver');
  expect(state.autoTimer).not.toBe(null);
  clearTimeout(state.autoTimer);

  // Back to Progressive: the quote tab in front again, without leaving its window (its own window is
  // in front already).
  state.cards.held.actions[1].onClick();
  expect(chrome.callsTo('tabs.update')).toEqual([[1, { active: true }]]);
  expect(chrome.callsTo('windows.update')).toEqual([]);
  front(chrome, 1);
  await tab.refreshTab();
  expect(state.tab.background).toBe(false);
  expect(state.cards.held).toBe(null);
  expect(state.lookingAt).toBe(null);

  // "Quote GEICO here": the quote moves to the GEICO tab, the Progressive tab keeps what it had.
  front(chrome, 2);
  await tab.refreshTab();
  expect(state.tab.id).toBe(1);
  await tab.quoteHere();
  expect(state.tab.id).toBe(2);
  expect(state.tab.background).toBe(false);
  expect(state.tab.carrier.id).toBe('geico');
  expect(state.cards.held).toBe(null);
  // Followed once.
  expect(state.quoteMove).toBe(null);
  expect(state.filled.size).toBe(0);
  expect(state.tabSessions.get(1)?.filled.has('vin')).toBe(true);
  // GEICO's quote has nothing done yet: the Progressive tab made active again is followed.
  front(chrome, 1);
  await tab.refreshTab();
  expect(state.tab.id).toBe(1);
  expect(state.filled.has('vin')).toBe(true);
});

// The maintainer, 2026-11-09 (a GEICO recording: the quote tab dragged out of its window and back): a
// side panel holds the quote's tab only while it is in the panel's own window, so a tab dragged to
// another window isn't worked by two copies at once. Popped out, the panel keeps holding it.
test('a quote tab dragged to another window is let go by the side panel, held popped out, and held again back in its window', async () => {
  const start = async (/** @type {boolean} */ popped, quoteWindow = 2) => {
    const panel = await openPanel(popped ? { search: '?window=popup' } : {});
    put(panel.core.state, {
      intake: intakeOf(),
      tab: {
        ...quoteTab(1, 'AddVehicle'),
        carrier: { id: 'progressive', name: 'Progressive' },
        windowId: 1,
      },
      filled: new Map([['vin', { path: 'vehicles[0].vin', shown: '1FT' }]]),
    });
    panel.chrome.openTab({ ...quoteTab(1, 'AddVehicle'), windowId: quoteWindow });
    panel.chrome.openTab({ id: 3, url: 'https://mail.example/inbox', windowId: 1, active: true });
    await panel.tab.refreshTab();
    return panel.core.state;
  };
  const side = await start(false);
  expect([side.tab?.id, side.tab?.background]).toEqual([3, false]);
  expect(side.cards.held).toBe(null);
  expect(side.tabSessions.get(1)?.filled.has('vin')).toBe(true);
  // Popped out (the agent's last window is 1, where the mail is): the quote tab is still held.
  const pop = await start(true);
  expect([pop.tab?.id, pop.tab?.background]).toEqual([1, true]);
  // Dragged back into the side panel's window: held again.
  const back = await start(false, 1);
  expect([back.tab?.id, back.tab?.background]).toEqual([1, true]);
  // The panel reads the tab again when a tab moves between windows (sidepanel.js wires it).
  wiredPage();
  const wired = await openPanel();
  await import('../../../sidepanel/sidepanel.js');
  await started(wired.chrome);
  for (const moved of [wired.chrome.events.tabs.onAttached, wired.chrome.events.tabs.onDetached]) {
    const reads = wired.chrome.callsTo('tabs.query').length;
    await Promise.all(moved.fire(1, { newWindowId: 2, newPosition: 0 }));
    expect(wired.chrome.callsTo('tabs.query').length).toBe(reads + 1);
  }
});

/**
 * A panel on a quote tab of `carrier` (tab 1, at `page`) with an intake whose quote this tab is, and
 * the page behind it holding a kit whose `fill` answers what `report` gives for each call (the
 * fill's plan and options): what an automatic fill needs to run end to end. `runs`: the fills logged.
 * @param {object} carrier @param {string} page @param {(options: Record<string, unknown>) => object} report
 * @param {Record<string, unknown>} [kit] the kit's other methods
 */
const quotePanel = async (carrier, page, report, kit = {}) => {
  const panel = await openPanel();
  const { chrome, core, usageLog } = panel;
  put(core.state, {
    intake: intakeOf(),
    tab: { id: 1, url: at(page), carrier },
    switches: { autoAdvance: false, checkBeforeContinue: false },
  });
  core.state.quoteOwners.set(1, 'intake-a');
  chrome.openTab({ id: 1, url: at(page), active: true });
  // jsdom has no media queries nor scrolling: the page view takes both (showFinish).
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('no network in the tests');
  });
  const pageView = /** @type {HTMLElement} */ (document.getElementById('page-view'));
  pageView.scrollIntoView = () => {};
  /** @type {Record<string, unknown>[]} */
  const runs = [];
  usageLog.onLogged((events) => runs.push(...eventsOf(events, 'fill_run')));
  pageOfFrames(chrome, () => [
    {
      frameId: 0,
      kit: kitWith({
        fill: (/** @type {unknown} */ plan, /** @type {Record<string, unknown>} */ options) =>
          report(options),
        ...kit,
      }),
    },
  ]);
  return { ...panel, runs };
};
/**
 * An automatic follow-up fill of `page` (autoFill), as the panel starts one: asked for
 * (scheduleAutoFill) and run 600 ms later. Needs fake timers.
 * @param {Panel} panel @param {string} page
 */
const followUp = async (panel, page) => {
  panel.core.state.autoPages.add(page);
  panel.coordinator.scheduleAutoFill(page);
  await vi.advanceTimersByTimeAsync(600);
  await vi.waitFor(() => expect(panel.core.state.filling).toBe(false));
};
/** A whole kit, as the page has one: the methods given, and any other answering nothing. @param {Record<string, unknown>} methods @returns {Record<string, unknown>} */
const wholeKit = (methods) =>
  new Proxy(kitWith(methods), {
    get: (kit, name) => (Reflect.has(kit, name) ? Reflect.get(kit, name) : () => null),
  });
/** What a frame's fill gave: `extra` over a frame that filled nothing. @param {object} [extra] */
const filledFrame = (extra = {}) => ({
  fields: 1,
  filled: [],
  kept: [],
  failed: [],
  noData: [],
  leftRequired: [],
  actions: [],
  unknown: [],
  halted: false,
  ...extra,
});

// Live run 2026-10-09: with automatic filling on, the agent moved to AmWINS' Vehicles step (same
// address, new questions) and it was filled as a quiet follow-up: no report, and "Fill this page
// again" as if done. A page or step without a report is filled as a new page, with its report.
test('an automatic follow-up on a step without a report fills it as a new page, with its report', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const carrier = carrierWith({
    id: 'amwins',
    name: 'AmWINS',
    rules: [],
    layoutSteps: ['Insured Info', 'Vehicles'],
  });
  const panel = await quotePanel(carrier, 'Quote', () =>
    filledFrame({ filled: [{ key: 'a', label: 'A', shown: 'x' }] }),
  );
  const { core, reportModel, runs } = panel;
  const { state } = core;
  const insured = reportModel.reportKey(1, 'Quote', carrier, state.active, 'Insured Info');
  const vehicles = reportModel.reportKey(1, 'Quote', carrier, state.active, 'Vehicles');
  state.reports.set(insured, { key: insured, tabId: 1, page: 'Quote', fields: 9 });
  state.tabSteps.set(1, 'Vehicles');
  await followUp(panel, 'Quote');
  // Filled as a page that opened (Fill each new page), with its own report.
  await vi.waitFor(() => expect(runs.map((e) => e.auto)).toEqual(['page']));
  await vi.waitFor(() => expect(state.filling).toBe(false));
  expect(state.reports.get(vehicles)?.fields).toBe(1);
  // Back on the step that has its report: a follow-up there stays a follow-up.
  state.tabSteps.set(1, 'Insured Info');
  await followUp(panel, 'Quote');
  await vi.waitFor(() => expect(runs.map((e) => e.auto)).toEqual(['page', true]));
});

// A follow-up that found questions nobody's rules know: the report says them, the log has them, the
// page's layout is read, and the AI is asked once the fill has let go of the page.
test('warning-only automatic follow-ups render and log unfamiliar fields without pausing', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const carrier = carrierWith({ id: 'progressive', name: 'Progressive', rules: [] });
  let captures = 0;
  const panel = await quotePanel(
    carrier,
    'Rates',
    () =>
      filledFrame({
        unknown: [
          { key: 'new', label: 'New question', controlKind: 'select', options: ['Yes', 'No'] },
        ],
      }),
    {
      capture: () => {
        captures++;
        return null;
      },
      decisionSnapshot: () => ({ fields: [] }),
    },
  );
  const { core, reportModel, usageLog, runs } = panel;
  const { state } = core;
  usageLog.startSession('intake-a');
  // The AI assistant's request: when it was made, and what it asked.
  /** @type {{ filling: unknown, body: string }[]} */
  const asked = [];
  vi.stubGlobal(
    'fetch',
    async (/** @type {unknown} */ url, /** @type {{ body?: unknown }} */ init) => {
      asked.push({ filling: state.filling, body: String(init?.body ?? '') });
      throw new TypeError('no network in the tests');
    },
  );
  /** @type {Record<string, unknown>[]} */
  const fields = [];
  usageLog.onLogged((events) => fields.push(...eventsOf(events, 'fill_field')));
  // The page's report from its opening fill: this one is a follow-up.
  const key = reportModel.reportKey(1, 'Rates', carrier);
  const opening = { key, tabId: 1, page: 'Rates', fields: 1, list: [] };
  state.reports.set(key, opening);
  state.reportFor = opening;
  await followUp(panel, 'Rates');
  expect(state.autoPaused).toBe(false);
  expect(state.filling).toBe(false);
  // Rendered: a new report of the page, with the question left for the agent.
  expect(state.reportFor).not.toBe(opening);
  expect(state.reportFor.list.map((r) => [r.type, r.label])).toEqual([['need', 'New question']]);
  expect(runs.length).toBe(1);
  expect(fields.map((e) => e.result)).toEqual(['unfamiliar']);
  await vi.waitFor(() => expect(captures).toBe(1));
  // The AI assistant gets the flagged questions of the page, only once the fill has let go of it.
  await vi.waitFor(() => expect(asked.length).toBe(1));
  expect(asked[0].filling).toBe(false);
  expect(asked[0].body).toContain('New question');
  expect(asked[0].body).toMatch(/Rates/);
});

// FL live run 6, 2026-10-21: follow-up fills answered vehicles 2 and 3 on GEICO while the panel kept
// showing the vehicle before's answers. A unit with no report yet gets its report shown; a follow-up
// on one that has a report adds a line to it, as before.
test('an automatic fill shows the report of a unit that has none yet', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // A vehicle list page: the list moves the picker to the next vehicle not added yet (pickListItem).
  const carrier = carrierWith({
    id: 'progressive',
    name: 'Progressive',
    rules: [],
    vehicleList: 'quote',
    vehiclePages: ['quote'],
  });
  const panel = await quotePanel(carrier, 'quote', () =>
    filledFrame({ fields: 3, filled: [{ key: 'ref:GiveVinPreQuote', label: 'VIN' }] }),
  );
  const { core, reportModel } = panel;
  const { state } = core;
  state.intake = intakeOf({ vehicles: [{}, {}, {}] });
  state.doneActions = new Set(['lookupVin:0']);
  state.active = { vehicles: 0, drivers: 0, trailers: 0 };
  const unit = (/** @type {number} */ i) =>
    reportModel.reportKey(1, 'quote', carrier, { vehicles: i, drivers: 0, trailers: 0 });
  // Vehicle 1's report, from its opening fill.
  const opening = { key: unit(0), tabId: 1, page: 'quote', fields: 3, list: [] };
  state.reports.set(unit(0), opening);
  state.reportFor = opening;
  await followUp(panel, 'quote');
  expect([state.active.vehicles, state.reportFor.key]).toEqual([1, unit(1)]);
  // A follow-up on vehicle 2: a line on its report, marked new, and counted.
  const second = state.reportFor;
  const { filled } = second;
  await followUp(panel, 'quote');
  expect(state.reportFor).toBe(second);
  const last = /** @type {Record<string, unknown>} */ (second.list.at(-1));
  expect([last.label, last.fresh, last.type]).toEqual(['VIN', true, 'answer']);
  expect(second.filled).toBe(filled + 1);
  state.doneActions.add('lookupVin:1');
  await followUp(panel, 'quote');
  expect([state.active.vehicles, state.reportFor.key]).toEqual([2, unit(2)]);
});

// A follow-up fill shows its report for a Continue (or helper) it couldn't click, as for a page held
// for the agent's check: the page's answers come into view with the card.
test("fill report says Continue wasn't clicked when something was open over it (part 2)", async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const carrier = carrierWith({ id: 'progressive', name: 'Progressive', rules: [] });
  let covered = {};
  const panel = await quotePanel(carrier, 'AddVehicle', () =>
    filledFrame({ filled: [{ key: 'vin', label: 'VIN', shown: '1FT' }], ...covered }),
  );
  const { state } = panel.core;
  const key = panel.reportModel.reportKey(1, 'AddVehicle', carrier);
  const opening = { key, tabId: 1, page: 'AddVehicle', fields: 1, list: [] };
  state.reports.set(key, opening);
  state.reportFor = opening;
  state.view = 'check';
  // Nothing held: a quiet follow-up, a line on the report, the agent left where they are.
  await followUp(panel, 'AddVehicle');
  expect([state.reportFor, state.view]).toEqual([opening, 'check']);
  for (const [held, said] of /** @type {const} */ ([
    [{ covered: true }, 'Continue wasn’t clicked'],
    [{ coveredHelpers: ['Lookup VIN'] }, 'Lookup VIN wasn’t clicked'],
  ])) {
    covered = held;
    state.view = 'check';
    await followUp(panel, 'AddVehicle');
    expect(headCards().map((c) => c.title)).toEqual([said]);
    expect(state.view).toBe('page');
  }
});

// Audit 2026-11-07, QA-03: the kit is injected by one executeScript and called by a second, so a tab
// that navigates between them has no kit. Every call the panel makes answers null in a frame without
// it, never throws on the carrier's page, and a fill whose top frame had none is a page that moved.
test('every kit call the panel makes is guarded: a frame without the kit answers null, never throws', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const carrier = carrierWith({ id: 'progressive', name: 'Progressive', rules: [] });
  const panel = await quotePanel(carrier, 'Rates', () =>
    filledFrame({ filled: [{ key: 'a', label: 'A', shown: 'x' }] }),
  );
  const { chrome, core, coordinator, fill, usageLog, runs } = panel;
  const { state } = core;
  /** @type {Record<string, unknown>[]} */
  const errors = [];
  usageLog.onLogged((events) => errors.push(...eventsOf(events, 'fill_error')));
  // What the panel's calls did in the page: a call that threw there.
  /** @type {unknown[]} */
  const threw = [];
  /** @type {import('./safety-01-helpers.js').PageFrame[]} */
  let frames = [];
  pageOfFrames(chrome, () => frames);
  const inPage = chrome.answer.executeScript;
  chrome.answer.executeScript = (injection) => {
    try {
      return inPage(injection);
    } catch (e) {
      threw.push(e);
      throw e;
    }
  };
  const withKit = {
    frameId: 0,
    kit: wholeKit({ fill: () => filledFrame({ filled: [{ key: 'a', label: 'A', shown: 'x' }] }) }),
  };
  const childKit = {
    frameId: 3,
    kit: wholeKit({ fill: () => filledFrame({ filled: [{ key: 'b', label: 'B', shown: 'y' }] }) }),
  };
  const fills = async () => {
    await fill.fillPage();
    await vi.waitFor(() => expect(state.filling).toBe(false));
  };
  // The panel's other calls into the page, on a page without the kit: the fill's progress, its Stop,
  // its timeline, the answers read back, Looks right, the items checked, a row's Show on page and
  // Change answer, the layout, the AI's marks.
  frames = [
    { frameId: 0, kit: null },
    { frameId: 3, kit: null },
  ];
  const row = {
    type: 'answer',
    key: 'a',
    field: 'A',
    value: 'x',
    stepId: null,
    changed: null,
    x: { key: 'a', label: 'A' },
    source: null,
  };
  state.reportFor = {
    key: 'r',
    tabId: 1,
    page: 'Rates',
    carrier,
    fields: 1,
    list: [row],
    plan: [],
  };
  const ctx = { tabId: 1, page: 'Rates', carrier };
  state.fillingFor = {
    run: 'r1',
    tabId: 1,
    carrier,
    key: 'r',
    filled: 0,
    rows: [],
    stopping: false,
  };
  const unwatch = coordinator.watchFill({ run: 'r1', tabId: 1, carrier, page: 'Rates' });
  await vi.advanceTimersByTimeAsync(2000);
  // The dock's Stop, which stopFill greys while it stops.
  document
    .getElementById('dock-root')
    ?.append(Object.assign(document.createElement('button'), { id: 'fill-stop' }));
  await coordinator.stopFill();
  unwatch();
  state.fillingFor = null;
  await coordinator.fillTimeline({ tabId: 1, carrier });
  fill.refreshAnswers();
  await fill.lookRight(1, 'Rates', carrier);
  await fill.checkItems();
  await fill.rowActs.showRow(row, ctx);
  await fill.rowActs.changeRow(row, ctx);
  await fill.capturePage();
  await coordinator.recordLayout('Rates');
  await vi.advanceTimersByTimeAsync(2000);
  expect(threw).toEqual([]);
  expect(chrome.callsTo('scripting.executeScript').length).toBeGreaterThan(8);

  // A fill on a page whose top frame lost the kit: a page that moved on, said so, nothing filled.
  state.reportFor = null;
  state.reports.clear();
  await fills();
  expect(runs).toEqual([]);
  expect(errors.map((e) => e.error)).toEqual(['page moved before the fill began']);
  expect(state.reportFor?.notice).toMatch(/^The page changed before the fill began\./);
  // The top frame has the kit: filled.
  frames = [withKit];
  await fills();
  expect(runs.length).toBe(1);
  expect(state.reportFor?.list.map((r) => r.label)).toEqual(['A']);
  // The top frame without it, a child frame's filled: still moved on (the quote's page is the top).
  frames = [{ frameId: 0, kit: null }, childKit];
  await fills();
  expect(runs.length).toBe(1);
  expect(errors.length).toBe(2);
  // Its fill gave nothing back (no result at all): moved on.
  frames = [{ frameId: 0, kit: wholeKit({ fill: () => undefined }) }];
  await fills();
  expect(errors.length).toBe(3);
  // A child frame without the kit, no top frame named: not a page that moved.
  frames = [{ frameId: 3, kit: null }];
  await fills();
  expect(errors.length).toBe(3);
  // An automatic follow-up too: a page that moved on says nothing and fills nothing.
  frames = [withKit];
  await fills();
  const before = state.reportFor;
  const n = runs.length;
  frames = [{ frameId: 0, kit: null }];
  await followUp(panel, 'Rates');
  expect([state.reportFor, runs.length, errors.length]).toEqual([before, n, 3]);
  expect(threw).toEqual([]);
});

// Live review 2026-10-09: a file loaded again (to see it in the panel again, or by mistake) took the
// agent's corrections and checks; the same intake keeps them, another one starts over.
test("a file loaded again keeps the agent's corrections and checks, and says what stayed", async () => {
  const { core, intake, pdfView, usageLog } = await openPanel();
  const { state } = core;
  // Suggest answers off in Settings: loading an intake asks the AI assistant nothing, so what is
  // kept of its review of the notes is the agent's copy, never a new review's.
  await usageLog.saveSettings({ aiOn: false });
  // Settings drawn, as sidepanel.js has it: loading an intake uploads the log, then fills its usage card.
  const { mountSettings } = await import('../../../sidepanel/panel/settings-view.jsx');
  mountSettings(document.getElementById('settings'), {});
  /** Loads a PDF, and waits for the upload it starts and the usage card drawn after it. @param {string} name */
  const load = async (name) => {
    state.usageCard = null;
    await intake.loadFile(await pdf(name));
    await usageLog.upload();
    await vi.waitFor(() => expect(state.usageCard).not.toBe(null));
  };
  // The PDF reader's worker, loaded from disk (the panel's page loads it by its own address).
  const pdfjs = await import('../../../lib/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL('lib/pdf.worker.min.mjs').href;
  const pdf = async (/** @type {string} */ name) =>
    new File([await fs.promises.readFile(`test/fixtures/${name}`)], name, {
      type: 'application/pdf',
    });
  await load('sample-intake.pdf');
  const read = state.intake;
  expect(read.warnings.length).toBeGreaterThan(0);
  const nameRead = read.record.applicant.name;
  // The agent's work: a correction, a check, what the AI review said, and an NTL added on the quote.
  read.record.applicant.name = 'Corrected';
  const warnings = [...read.warnings, { ...read.warnings[0], text: 'A check the agent saw' }];
  Object.assign(read, {
    warnings,
    done: [0],
    agentEdited: ['applicant.name'],
    notesReview: { a: 1 },
    ntlAdded: true,
  });
  // The same PDF again: a fresh intake, with that work, as copies (not the old intake's lists).
  await load('sample-intake.pdf');
  const again = state.intake;
  expect(again).not.toBe(read);
  expect(again.record.applicant.name).toBe('Corrected');
  expect(again.warnings).toEqual(warnings);
  expect([again.done, again.agentEdited, again.notesReview, again.ntlAdded]).toEqual([
    [0],
    ['applicant.name'],
    { a: 1 },
    true,
  ]);
  expect(again.done).not.toBe(read.done);
  expect(again.agentEdited).not.toBe(read.agentEdited);
  // Where its answers are on the PDF is read again (fresh), not carried over.
  expect(again.places).not.toBe(read.places);
  expect(again.places).toEqual(read.places);
  expect(pdfView.workSaid(2, 1)).toBe('corrected 2 answers and checked 1 item');
  expect(pdfView.workSaid(0, 0)).toBe('');
  // Only the same intake keeps them: another one starts over.
  await load('sample-intake-2026-10.pdf');
  expect(state.intake.fileName).toBe('sample-intake-2026-10.pdf');
  expect(state.intake.record.applicant.name).not.toBe('Corrected');
  expect([state.intake.done, state.intake.agentEdited, state.intake.ntlAdded ?? false]).toEqual([
    [],
    [],
    false,
  ]);
  expect(nameRead).not.toBe('Corrected');
});

// Live review 2026-10-09: "Clear this client" and "Change file" took the agent's work in one click.
// The header's buttons (client-view.jsx) in the wired panel (sidepanel.js).
test('Clear always asks first, and Change file asks once the agent has done work', async () => {
  wiredPage();
  const panel = await openPanel();
  await import('../../../sidepanel/sidepanel.js');
  await started(panel.chrome);
  const { state } = panel.core;
  const el = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const press = (/** @type {string} */ id) => el(id).click();
  const draw = () => panel.record.render();
  state.intake = intakeOf();
  const { intake } = state;
  draw();
  // The file picker, opened (its click), and a file picked in it.
  let picked = 0;
  el('file').addEventListener('click', (e) => {
    e.preventDefault();
    picked++;
  });
  const loadError = () => (el('load-error').hidden ? null : el('load-error').textContent);
  const notPdf = new File(['x'], 'notes.txt', { type: 'text/plain' });
  // The question as the agent sees it, once React drew it: its words, or null when none shows.
  const asks = async (/** @type {string | null} */ text) => {
    await vi.waitFor(() =>
      expect(el('file-confirm').hidden ? null : el('file-confirm-text').textContent).toBe(text),
    );
  };

  // Clear asks, even before the agent did anything; Cancel forgets the question.
  press('clear-client');
  expect(state.fileConfirm).toBe('clear');
  await asks('Your edits, checks and reports go.');
  expect(state.intake).toBe(intake);
  press('file-confirm-no');
  expect([state.fileConfirm, state.intake]).toEqual([null, intake]);
  await asks(null);

  // Change file with nothing done on this intake: straight to the file picker.
  press('replace');
  expect([picked, state.fileConfirm]).toEqual([1, null]);
  // Once the agent corrected or checked something: asked first, with what they did.
  Object.assign(state.intake, { agentEdited: ['applicant.name'], done: [0] });
  draw();
  press('replace');
  expect([picked, state.fileConfirm]).toEqual([1, 'replace']);
  await asks('You corrected 1 answer and checked 1 item. A different file starts over.');
  press('file-confirm-no');
  expect([picked, state.fileConfirm]).toEqual([1, null]);
  press('replace');
  press('file-confirm-yes');
  expect([picked, state.fileConfirm]).toEqual([2, null]);

  // Audit 2026-11-07, UX-01: a PDF dropped anywhere on the panel was loaded at once, even while
  // answers went in and over the agent's corrections and checks.
  const drop = (/** @type {File} */ file) => {
    const event = Object.assign(new Event('drop', { bubbles: true, cancelable: true }), {
      dataTransfer: { files: [file] },
    });
    el('view').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  };
  drop(notPdf);
  expect([state.fileConfirm, loadError()]).toEqual(['replace', null]);
  press('file-confirm-yes');
  // Yes loads the file dropped (here one that is no PDF, so the panel says why).
  await vi.waitFor(() => expect(loadError()).toMatch(/That is not a PDF/));
  state.loadError = null;
  el('load-error').hidden = true;
  state.filling = true;
  drop(notPdf);
  expect([state.fileConfirm, loadError()]).toEqual([null, null]);
  await vi.waitFor(() =>
    expect(el('client-note').textContent).toBe(
      'Answers are going in. Stop the fill, then drop the file again.',
    ),
  );
  state.filling = false;
  // Nothing done on the intake: a dropped file, and one picked, load at once.
  Object.assign(state.intake, { agentEdited: [], done: [] });
  draw();
  drop(notPdf);
  await vi.waitFor(() => expect(loadError()).toMatch(/That is not a PDF/));
  el('load-error').hidden = true;
  Object.defineProperty(el('file'), 'files', { configurable: true, value: [notPdf] });
  el('file').dispatchEvent(new Event('change', { bubbles: true }));
  await vi.waitFor(() => expect(loadError()).toMatch(/That is not a PDF/));
});

// The AI's answer on a question's row (Use this answer, or its pick among the row's choices): put in
// only while the driver, vehicle and intake it was asked about are still the panel's.
test('AI accept refuses a suggestion for a previous driver, vehicle or intake', async () => {
  const carrier = carrierWith({ id: 'progressive', name: 'Progressive', rules: [] });
  const panel = await quotePanel(carrier, 'Quote', () => filledFrame());
  const { chrome, core, assistant, fill, usageLog } = panel;
  const { state } = core;
  usageLog.startSession('intake-a');
  const record = { vehicles: [{ value: 34000 }, { value: 36000 }] };
  put(state, {
    intake: intakeOf(record),
    active: { drivers: 0, vehicles: 0, trailers: 0 },
    switches: { autoAdvance: false },
  });
  const frame = filledFrame({
    unknown: [
      {
        key: 'radius',
        label: 'Radius of operation',
        controlKind: 'select',
        options: ['50', '200'],
        current: '',
        order: 0,
      },
    ],
  });
  pageOfFrames(chrome, () => [
    { frameId: 0, kit: wholeKit({ decisionSnapshot: () => ({ fields: [] }) }) },
  ]);
  // What the AI assistant was asked: its signature (tab, page, model, intake, question), learned
  // from the request it made, which then failed.
  /** @type {(() => void)[]} */
  const fail = [];
  vi.stubGlobal(
    'fetch',
    () =>
      new Promise((_, reject) => {
        fail.push(() => reject(new TypeError('no network in the tests')));
      }),
  );
  const ctx = { tabId: 1, page: 'Quote', carrier };
  fill.renderReport([frame], ctx);
  const asking = assistant.runAssist([frame], ctx);
  await vi.waitFor(() => expect(state.aiAsking.size).toBe(1));
  const [sig] = [...state.aiAsking.keys()];
  fail.forEach((f) => f());
  await asking;
  // Its answer, as the assistant keeps one: said on the question's row.
  state.aiCache.set(sig, {
    key: 'radius',
    label: 'Radius of operation',
    controlKind: 'select',
    options: ['50', '200'],
    current: '',
    choice: '200',
    tip: 'Within 200 miles.',
    applyable: true,
    autoOk: false,
    leave: false,
  });
  await assistant.runAssist([frame], ctx);
  const row = /** @type {import('./safety-01-helpers.js').ReportRow} */ (
    state.reportFor.list.find((r) => r.type === 'need')
  );
  expect([row.aiPick, typeof row.aiAccept]).toEqual(['200', 'function']);
  // Putting an answer in starts with the page's recorder paused.
  const pauses = () =>
    chrome
      .callsTo('tabs.sendMessage')
      .filter(([, msg]) => /** @type {{ cmd?: string }} */ (msg)?.cmd === 'pause').length;
  const accept = () => fill.rowActs.pickRow(row, '200', ctx);
  const before = pauses();
  state.active = { drivers: 0, vehicles: 1, trailers: 0 };
  await accept();
  state.active = { drivers: 1, vehicles: 0, trailers: 0 };
  await accept();
  state.active = { drivers: 0, vehicles: 0, trailers: 0 };
  state.intake.record.vehicles[0].value = 50000;
  await accept();
  // Stale choices never reach the page.
  expect(pauses()).toBe(before);
  // The intake as it was asked about: put in.
  state.intake.record.vehicles[0].value = 34000;
  await accept();
  expect(pauses()).toBe(before + 1);
});
