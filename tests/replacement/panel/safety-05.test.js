// Replaces test/sidepanel-safety.test.mjs lines 6003–7481: a fill from its preparation to its end, its tab, intake and records, the watchers after it, the live list, the dock's word and the holds, through the real modules.
import { afterEach, expect, test, vi } from 'vitest';
import { makeChrome } from './chrome-fake.js';
import {
  QUOTE_A,
  QUOTE_B,
  closePanels,
  control,
  fakePage,
  fillPanel,
  filledReport,
  flush,
  gate,
  intakeOf,
  mountSettingsBox,
  openPanel,
  pdfFile,
  recordOf,
  reportOf,
  stepCarrier,
} from './safety-05-helpers.js';
import { eventsOf, loadPanel, put } from './harness.js';

/** @typedef {import('./safety-05-helpers.js').FillPanel} FillPanel */

afterEach(closePanels);

const DROPPED =
  'You moved to another tab before the fill began. Nothing was filled or clicked; fill this page again.';
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/;

/** The agent moves to another tab: that one is in front, with its own maps (as refreshTab leaves them). @param {FillPanel} t @param {number} [id] @param {string} [url] */
const moveTo = (t, id = 8, url = QUOTE_B) =>
  put(t.state, {
    tab: { id, url, carrier: t.carrier },
    filled: new Map(),
    labels: new Map(),
    choices: new Map(),
    agentKeys: new Map(),
    doneActions: new Set(),
    autoPages: new Set(),
    doneSteps: new Set(),
    advanceRetried: new Set(),
    autoPaused: false,
  });

/** Another intake is loaded: its record, and its own quote (usage session). @param {FillPanel} t */
const loadB = (t) => {
  put(t.state, { intake: intakeOf('intake-B', recordOf({ applicant: { name: 'Blue Hauling' } })) });
  t.usageLog.startSession('intake-B');
};

/** What Chrome answers when the panel asks for the fill's tab, its last wait before the kit is asked (pageMoved). @param {FillPanel} t @param {() => unknown} during its address then (/quote-A unless it says) */
const onTabRead = (t, during) => {
  const reads = { n: 0 };
  t.chrome.api.tabs.get = async (id) => {
    reads.n++;
    const url = during();
    return { id, url: typeof url === 'string' ? url : QUOTE_A };
  };
  return reads;
};

/** A fill of the page in front: the agent's, or a follow-up its new questions ask for. @param {FillPanel} t @param {boolean} auto */
const startFill = async (t, auto) => {
  if (!auto) return { done: t.fill.fillPage() };
  t.reported();
  await t.followUp();
  return { done: Promise.resolve() };
};

/** A kit's report as the panel's typed functions take it. @param {Record<string, unknown>} report */
const frameOf = (report) =>
  /** @type {import('../../../types.js').FillReport} */ (/** @type {unknown} */ (report));

/** @param {FillPanel} t */
const errorsOf = (t) => eventsOf(t.logged, 'fill_error').map((e) => e.error);
/** @param {FillPanel} t */
const settingsOf = (t) =>
  /** @type {Record<string, unknown>} */ (eventsOf(t.logged, 'fill_run')[0]?.settings);

test('a fill whose preparation fails ends: filling is off, the kit is not asked, and the page says so', async () => {
  // The list page moves the tab to its second vehicle (the first is on the quote), then saving the pick fails.
  const t = await fillPanel({
    carrier: stepCarrier({ vehicleList: '/quote-A', vehiclePages: ['/quote-A'] }),
    record: recordOf({ vehicles: [{ year: 2020 }, { year: 2021 }] }),
  });
  t.state.doneActions.add('lookupVin:0');
  const { session } = t.chrome.api.storage;
  const set = session.set;
  session.set = async (items) => {
    if ('intake' in items) throw new Error('Resource::kQuotaBytes quota exceeded');
    return set.call(session, items);
  };
  await t.fill.fillPage();
  expect(t.state.active.vehicles).toBe(1);
  expect(t.said()).toEqual([
    {
      key: t.reportModel.reportKey(7, '/quote-A', t.carrier, { vehicles: 1 }),
      tabId: 7,
      text: 'Filling couldn’t start: fill again, or reload the panel if it happens again. (Resource::kQuotaBytes quota exceeded)',
    },
  ]);
  expect(t.said()[0].key).toContain('|v1|');
  expect(t.state.filling).toBe(false);
  expect(t.fills).toEqual([]);
  expect(t.state.autoPaused).toBe(true);
  expect(t.logged.map((e) => [e.type, e.error])).toEqual([
    ['fill_error', 'Resource::kQuotaBytes quota exceeded'],
  ]);
  // And the next Fill goes ahead.
  session.set = set;
  t.page.answer = () => reportOf();
  await t.fill.fillPage();
  expect(t.fills.length).toBe(1);
  expect(t.state.filling).toBe(false);
});

test("a fill whose tab stopped being the panel's during its last wait is not sent to the kit", async () => {
  for (const auto of [true, false]) {
    const t = await fillPanel();
    const reads = onTabRead(t, () => moveTo(t));
    await (
      await startFill(t, auto)
    ).done;
    await t.ended();
    expect([reads.n, t.fills.length], auto ? 'a follow-up' : 'a fill the agent asked for').toEqual([
      1, 0,
    ]);
    // It got as far as that wait, and let go of the page's recorder.
    expect(t.recorder()).toEqual([
      ['pause', 7],
      ['resume', 7],
    ]);
    expect(t.said().map(({ tabId, text }) => ({ tabId, text }))).toEqual(
      auto ? [] : [{ tabId: 7, text: DROPPED }],
    );
  }
});

test('a dropped fill says why on its page, keeping an earlier error there', async () => {
  const opening = await fillPanel();
  onTabRead(opening, () => moveTo(opening));
  await opening.fill.fillPage({ auto: 'page' });
  expect(opening.said()).toEqual([
    {
      key: opening.reportModel.reportKey(7, '/quote-A', opening.carrier),
      tabId: 7,
      text: 'You moved to another tab before this page’s automatic fill began. Nothing was filled or clicked; fill this page.',
    },
  ]);

  const failed = await fillPanel();
  const error = 'Automatic filling paused after an error. Check the page, then fill again.';
  failed.coordinator.fillProblem({ tabId: 7, page: '/quote-A', carrier: failed.carrier }, error);
  const reads = onTabRead(failed, () => moveTo(failed));
  await failed.fill.fillPage();
  expect([reads.n, failed.fills.length]).toEqual([1, 0]);
  expect(failed.said().map((x) => x.text)).toEqual([error]);
  expect([...failed.state.reports.values()].map((e) => e.notice ?? null)).toEqual([null]);

  const corrected = await fillPanel();
  onTabRead(corrected, () => {
    corrected.state.intakeRevision++;
  });
  await corrected.fill.fillPage();
  expect(corrected.fills).toEqual([]);
  expect(corrected.said().length).toBe(1);
  expect(corrected.said()[0].text).toMatch(/You corrected the intake during the fill/);
  expect(corrected.logged.map((e) => e.error)).toEqual(['stale: intake changed during the fill']);

  // The tab switched while the unit list was read, the fill's first wait.
  const listed = await fillPanel({
    carrier: stepCarrier({ driverList: '/quote-A' }),
    record: recordOf({ drivers: [{ first: 'Jordan', last: 'Sample' }] }),
  });
  let lists = 0;
  listed.kit.listed = () => {
    lists++;
    moveTo(listed);
    return [false];
  };
  await listed.fill.fillPage();
  expect([lists, listed.fills.length]).toEqual([1, 0]);
  expect(listed.recorder()).toEqual([]);
  expect(listed.said().map(({ tabId, text }) => ({ tabId, text }))).toEqual([
    { tabId: 7, text: DROPPED },
  ]);
});

test('a page whose only report says its fill was dropped gets an opening fill next, not a follow-up', async () => {
  const t = await fillPanel();
  onTabRead(t, () => moveTo(t));
  await t.fill.fillPage({ auto: 'page' });
  const key = String(t.reportModel.reportKey(7, '/quote-A', t.carrier));
  expect(t.state.reports.get(key).unfilled).toBe(true);
  // Back on tab 7: the follow-up there fills the page as a new one.
  moveTo(t, 7, QUOTE_A);
  onTabRead(t, () => QUOTE_A);
  t.state.autoPages.add('/quote-A');
  t.page.answer = () => filledReport({ actions: [], protectedKeys: [], stepKey: undefined });
  await t.followUp();
  await t.ended();
  expect(t.fills.map((f) => f.how)).toEqual(['page']);
  expect(eventsOf(t.logged, 'fill_run').map((e) => e.auto)).toEqual(['page']);
  expect([t.state.reports.get(key).fields, t.state.reports.get(key).unfilled]).toEqual([
    1,
    undefined,
  ]);
  // A report a fill made is a filled page's: a follow-up there stays one.
  await t.followUp();
  await t.ended();
  expect(t.fills.map((f) => f.how)).toEqual(['page', 'follow-up']);
  expect(eventsOf(t.logged, 'fill_run').map((e) => e.auto)).toEqual(['page', true]);
});

test('a follow-up that answered nothing logs its fill run when its Continue had another on the page', async () => {
  const seen = { n: 2, dialog: 1, form: 0, pair: 0, clickedDialog: true };
  const runs = [];
  for (const extra of [{}, { ambiguousContinue: seen }]) {
    const t = await fillPanel();
    t.page.answer = () => reportOf({ advanced: 'Continue', ...extra });
    t.reported();
    await t.followUp();
    await t.ended();
    expect(t.fills.map((f) => f.how)).toEqual(['follow-up']);
    runs.push(eventsOf(t.logged, 'fill_run').map((e) => [e.advanced, e.ambiguousContinue ?? null]));
  }
  expect(runs).toEqual([[], [['Continue', seen]]]);
});

test('a fill whose intake changed while the carrier worked is dropped: the new intake and tab are untouched', async () => {
  const t = await fillPanel({ record: recordOf({ vehicles: [{ year: 2020 }] }) });
  const run = t.fill.fillPage();
  const asked = await t.started();
  expect(t.state.filling).toBe(true);
  // Intake A's answers, for its first units.
  expect(asked.plan.map((s) => [s.name, s.value])).toEqual([['Client', 'Avery Freight']]);
  expect(asked.options.units).toEqual({
    active: { drivers: 0, vehicles: 0, trailers: 0 },
    count: { vehicles: 1, drivers: 0, trailers: 0 },
    bound: { vehicles: {}, drivers: {}, trailers: {} },
  });
  // Another intake is loaded and its quote tab comes to the front while the carrier works.
  loadB(t);
  moveTo(t);
  put(t.state, { active: { drivers: 1, vehicles: 1, trailers: 0 } });
  t.release();
  await run;
  await t.ended();
  const { state } = t;
  expect([
    state.filled.size,
    state.labels.size,
    state.choices.size,
    state.agentKeys.size,
    state.doneActions.size,
    state.autoPages.size,
  ]).toEqual([0, 0, 0, 0, 0, 0]);
  expect(state.tabSessions.size).toBe(0);
  expect(state.layoutReadyTabs.has(7)).toBe(false);
  // No report of answers, no layout read, nothing kept for either intake.
  expect([...state.reports.values()].map((e) => e.fields ?? null)).toEqual([null]);
  expect(t.page.captures).toBe(0);
  expect(
    [...t.chrome.api.storage.local.data.keys()].filter((k) =>
      /^doneActions|^agentEditedKeys/.test(k),
    ),
  ).toEqual([]);
  expect(t.logged.map((e) => [e.type, e.carrier, e.page, e.auto, e.error])).toEqual([
    ['fill_error', 'amwins', '/quote-A', false, 'stale: intake changed during the fill'],
  ]);
  expect(t.logged[0].run).toMatch(/^[\w-]{8,64}$/);
  // Logged after B was loaded, the event is still A's quote and intake.
  expect(t.usageLog.currentSession()?.intakeId).toBe('intake-B');
  expect([t.logged[0].session, t.logged[0].intakeId]).toEqual([t.session.id, 'intake-A']);
  expect(t.said().map((p) => p.tabId)).toEqual([7]);
  expect(t.said()[0].text).toMatch(/intake changed during the fill/);
  expect(JSON.stringify(t.logged)).not.toMatch(/Avery|applicant/);
  // Nor does the helper it clicked get a follow-up.
  await vi.advanceTimersByTimeAsync(10_000);
  expect(t.fills.length).toBe(1);
});

test("every fill, the agent's Fill this page too, keeps an answer the page took back", async () => {
  const carrier = stepCarrier({ id: 'geico', name: 'GEICO', keepTakenBack: ['Quote & Coverages'] });
  for (const options of [{}, { auto: 'page' }, { confirmed: 'receipt' }]) {
    const t = await fillPanel({ carrier });
    t.page.answer = () => reportOf();
    await t.fill.fillPage(options);
    expect(
      t.fills.map((f) => f.options.takenBack),
      JSON.stringify(options),
    ).toEqual([{ steps: ['Quote & Coverages'], keys: {} }]);
  }
  // The keys a fill on the tab gave before the panel was opened again (its kept reports), as well as this panel's own.
  const t = await fillPanel({ carrier });
  t.page.answer = () => reportOf();
  t.state.givenEarlier = new Map([
    [
      7,
      {
        scope: 'intake-A',
        given: new Map([['cov:BI#1', { path: 'coverages.bi', shown: '100/300' }]]),
      },
    ],
  ]);
  t.state.filled.set('cov:PD#1', { path: 'coverages.pd', shown: '100,000' });
  await t.fill.fillPage();
  const { keys } = /** @type {{ keys: Record<string, boolean> }} */ (t.fills[0].options.takenBack);
  expect(Object.keys(keys).sort()).toEqual(['cov:BI#1', 'cov:PD#1']);
});

test('an intake correction during a fill makes its results stale too, for automatic fills as well', async () => {
  const t = await fillPanel();
  const before = t.reported();
  await t.followUp();
  await t.started(1);
  t.state.intakeRevision++;
  t.release();
  await t.ended();
  expect([t.state.filled.size, t.state.doneActions.size, t.state.layoutReadyTabs.size]).toEqual([
    0, 0, 0,
  ]);
  expect(t.logged.map((e) => [e.type, e.auto, e.error])).toEqual([
    ['fill_error', true, 'stale: intake changed during the fill'],
  ]);
  expect(before.list).toEqual([]);
  // No follow-up for the helper it clicked.
  await vi.advanceTimersByTimeAsync(10_000);
  expect(t.fills.length).toBe(1);
});

test('a fill that stays current is remembered for its tab, and its events share a run with the rules, settings and step', async () => {
  const t = await fillPanel();
  const run = t.fill.fillPage();
  await t.started();
  // The agent looks at another quote tab meanwhile: the results still belong to tab 7.
  moveTo(t);
  t.release();
  await run;
  await flush(20);
  expect(t.state.filled.size).toBe(0);
  const tab7 = t.state.tabSessions.get(7);
  expect([
    [...tab7.doneActions],
    tab7.filled.get('old-field').path,
    [...tab7.agentKeys.get('/quote-A')],
    tab7.labels.get('old-field'),
  ]).toEqual([['old-helper'], 'applicant.name', ['old-manual-edit'], 'Old field']);
  // Persisted as tab 7's.
  const kept = t.chrome.api.storage.local.data;
  expect(kept.get('agentEditedKeys')).toEqual([
    { scope: 'intake-A', tabId: 7, page: '/quote-A', keys: ['old-manual-edit'] },
  ]);
  expect([...kept.keys()].filter((k) => k.startsWith('doneActions:'))).toEqual([
    'doneActions:intake-A:7',
  ]);
  expect(kept.get('doneActions:intake-A:7')).toEqual(['old-helper']);
  expect(t.state.layoutReadyTabs.has(7)).toBe(true);
  const [fillRun, ...fields] = t.logged;
  expect(fillRun.type).toBe('fill_run');
  expect(fillRun.run).toMatch(RUN_ID);
  expect([fillRun.settings, fillRun.step, fillRun.view, fillRun.overwrite, fillRun.auto]).toEqual([
    { autoAdvance: true, autoFollowUps: true, autoPages: false, overwrite: false },
    'Vehicles',
    't1',
    false,
    false,
  ]);
  expect(fields.length).toBeGreaterThan(0);
  expect(
    fields.every((e) => e.type === 'fill_field' && e.run === fillRun.run && e.step === 'Vehicles'),
  ).toBe(true);
  expect(JSON.stringify(t.logged)).not.toMatch(/Avery/);
});

test('a fill that stays current is remembered for its tab, and its events share a run with the rules, settings and step (part 2)', async () => {
  // The step watcher knows the run: a Continue that doesn't take is logged with the fill's.
  const t = await fillPanel({ carrier: stepCarrier({ continueRetry: false }) });
  t.page.answer = () =>
    filledReport({
      actions: [],
      protectedKeys: [],
      advanced: 'Continue',
      signatureBefore: 'same',
      stepKey: 'Vehicles',
    });
  await t.fill.fillPage();
  await vi.advanceTimersByTimeAsync(20_000);
  const [fillRun] = eventsOf(t.logged, 'fill_run');
  expect(eventsOf(t.logged, 'fill_error').map((e) => [e.error, e.run])).toEqual([
    ['continue did not take', fillRun.run],
  ]);
});

test("a run's settings name the overwrite the fill used: never for an automatic fill, the checkbox for a manual one", async () => {
  for (const [auto, expected] of [
    [true, false],
    [false, true],
  ]) {
    const t = await fillPanel({ switches: { overwrite: true } });
    t.page.answer = () => filledReport();
    await (
      await startFill(t, auto)
    ).done;
    await t.ended();
    const [fillRun] = eventsOf(t.logged, 'fill_run');
    expect([
      fillRun.auto,
      fillRun.overwrite,
      settingsOf(t).overwrite,
      t.fills[0].options.overwrite,
    ]).toEqual([auto, expected, expected, expected]);
  }
});

test('without a rules fingerprint the run carries none, and a carrier with page names carries no step', async () => {
  const t = await fillPanel({ carrier: { id: 'progressive', practice: false } });
  t.page.answer = () => filledReport();
  await t.fill.fillPage();
  const [fillRun] = t.logged;
  expect(fillRun.type).toBe('fill_run');
  expect('rules' in fillRun).toBe(false);
  expect('step' in fillRun).toBe(false);
  expect(t.state.filled.get('old-field').path).toBe('applicant.name');
});

test('a fill error is logged redacted, with its run, and not from a practice page', async () => {
  for (const practice of [false, true]) {
    const t = await fillPanel({ carrier: { id: 'progressive', practice } });
    t.page.answer = () => {
      throw new Error('Avery Freight could not be put in Business Name');
    };
    await t.fill.fillPage();
    expect(t.state.autoPaused).toBe(true);
    expect(t.said().map((x) => x.text)).toEqual([
      'Filling failed. Check the page, then fill again. ([client] could not be put in Business Name)',
    ]);
    if (practice) {
      expect(t.logged).toEqual([]);
      continue;
    }
    expect(t.logged.map((e) => [e.type, e.error])).toEqual([
      ['fill_error', '[client] could not be put in Business Name'],
    ]);
    expect(t.logged[0].run).toMatch(RUN_ID);
  }
});

test('a retry fill that continued another step is not logged as a retry', async () => {
  for (const [stepKey, expected] of /** @type {const} */ ([
    ['Vehicles', true],
    ['Drivers', undefined],
  ])) {
    const t = await fillPanel();
    t.page.answer = () => filledReport({ advanced: 'Continue', signatureBefore: 'old', stepKey });
    await t.fill.fillPage({ auto: 'page', retried: '/quote-A||Vehicles' });
    expect([...t.state.doneSteps]).toEqual([`/quote-A||${stepKey}`]);
    const [fillRun] = eventsOf(t.logged, 'fill_run');
    expect([fillRun.auto, fillRun.retried], stepKey).toEqual(['page', expected]);
  }
});

/** A report whose Continue was clicked on a step, the page's questions then as `same`. @param {string} [stepKey] */
const continued = (stepKey = 'Vehicles') =>
  filledReport({
    actions: [],
    protectedKeys: [],
    advanced: 'Continue',
    signatureBefore: 'same',
    stepKey,
  });
const NOT_TAKEN = "Continue didn't take: click it yourself.";

test('a Continue that did not take after its retry pauses automatic filling, tells the agent and is logged', async () => {
  for (const practice of [false, true]) {
    const t = await fillPanel({ carrier: stepCarrier({ practice }) });
    const key = '/quote-A||Vehicles';
    t.page.answer = () => continued();
    await t.fill.fillPage();
    expect([...t.state.doneSteps]).toEqual([key]);
    // Read every 150 ms: nothing is done before about 6 s of an unchanged page.
    await vi.advanceTimersByTimeAsync(5900);
    expect(t.fills.length).toBe(1);
    t.page.answer = null;
    await vi.advanceTimersByTimeAsync(400);
    // The lost Continue is clicked once more, silently, its step let go of for it.
    expect(t.fills.map((f) => f.how)).toEqual(['agent', 'page']);
    expect([
      [...t.state.advanceRetried],
      t.state.doneSteps.has(key),
      t.state.autoPaused,
      errorsOf(t),
      t.said(),
    ]).toEqual([[key], false, false, [], []]);
    // The retried fill clicked Continue again and watches again; the step still doesn't change.
    t.release(continued());
    await t.ended();
    if (!practice)
      expect(eventsOf(t.logged, 'fill_run').map((e) => [e.auto, e.retried])).toEqual([
        [false, undefined],
        ['page', true],
      ]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(t.fills.length).toBe(2);
    expect(t.state.autoPaused).toBe(true);
    expect(t.said().map((x) => x.text)).toEqual([NOT_TAKEN]);
    // A practice page says it but logs nothing.
    expect(eventsOf(t.logged, 'fill_error')).toEqual(
      practice
        ? []
        : [
            {
              type: 'fill_error',
              carrier: 'amwins',
              page: '/quote-A',
              run: eventsOf(t.logged, 'fill_run')[1].run,
              auto: 'page',
              error: 'continue did not take',
            },
          ],
    );
  }
});

test('a Continue that did not take after its retry pauses automatic filling, tells the agent and is logged (part 2)', async () => {
  // A step that does change is filled as a page that opened.
  const t = await fillPanel();
  let reads = 0;
  t.kit.signature = () => (++reads > 2 ? 'next' : 'same');
  t.page.answer = () => continued();
  await t.fill.fillPage();
  t.page.answer = null;
  await vi.advanceTimersByTimeAsync(150 * 5);
  expect(t.fills.map((f) => f.how)).toEqual(['agent', 'page']);
  expect([reads, t.state.advanceRetried.size]).toEqual([5, 0]);
  // A retry the page rejects says so in its error too; a fill that isn't one doesn't.
  for (const retried of [/** @type {const} */ (false), '/quote-A||Vehicles']) {
    const failed = await fillPanel();
    failed.page.answer = () => {
      throw new Error('boom');
    };
    await failed.fill.fillPage({ auto: 'page', retried });
    expect(eventsOf(failed.logged, 'fill_error').map((e) => [e.error, e.retried])).toEqual([
      ['boom', retried ? true : undefined],
    ]);
  }
});

test('a Continue on a carrier without the retry is never clicked again: waited for, then the agent is told', async () => {
  const carrier = stepCarrier({ id: 'geico', name: 'GEICO', continueRetry: false });
  const t = await fillPanel({ carrier });
  let reads = 0;
  t.kit.signature = () => {
    reads++;
    return 'same';
  };
  t.page.answer = () => continued();
  await t.fill.fillPage();
  // Longer than the retry's 6 s (40 reads), nothing said meanwhile.
  await vi.advanceTimersByTimeAsync(17_000);
  expect(reads).toBeGreaterThan(40);
  expect([t.state.autoPaused, t.said()]).toEqual([false, []]);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(t.fills.length).toBe(1);
  expect(t.state.autoPaused).toBe(true);
  expect(t.state.doneSteps.has('/quote-A||Vehicles')).toBe(true);
  expect(t.said().map((x) => x.text)).toEqual([NOT_TAKEN]);
  expect(eventsOf(t.logged, 'fill_error')).toEqual([
    {
      type: 'fill_error',
      carrier: 'geico',
      page: '/quote-A',
      run: eventsOf(t.logged, 'fill_run')[0].run,
      auto: 'page',
      error: 'continue did not take',
    },
  ]);
  // While GEICO's page loads, nothing counts: the next step is filled when it comes, up to a minute.
  const slow = await fillPanel({ carrier });
  let loading = 0;
  slow.kit.busy = () => ++loading < 300;
  slow.kit.signature = () => 'next';
  slow.page.answer = () => continued();
  await slow.fill.fillPage();
  slow.page.answer = null;
  await vi.advanceTimersByTimeAsync(44_000);
  expect(slow.fills.length).toBe(1);
  await vi.advanceTimersByTimeAsync(3000);
  expect(slow.fills.map((f) => f.how)).toEqual(['agent', 'page']);
  expect(slow.state.autoPaused).toBe(false);
});

test('fills finishing on another tab keep origin markers and never start its helpers, watcher, report or AI', async () => {
  for (const auto of [false, true]) {
    const t = await fillPanel({
      carrier: { id: 'progressive', name: 'Progressive', vehiclePages: ['/quote-A'] },
    });
    let reads = 0;
    t.kit.signature = () => {
      reads++;
      return 'next';
    };
    const run = await startFill(t, auto);
    await t.started(1);
    const before = t.state.reports.get('7|/quote-A|v0|');
    // Tab 8, on a page at the same address, is in front with its own report.
    moveTo(t, 8, QUOTE_A);
    put(t.state, { active: { drivers: 2, vehicles: 2, trailers: 2 } });
    const shown = {
      key: t.reportModel.currentReportKey(),
      tabId: 8,
      page: '/quote-A',
      fields: 1,
      at: 2,
    };
    const tabB = document.createElement('div');
    tabB.textContent = 'Tab B report';
    t.coordinator.putReport(shown, [tabB]);
    t.release(filledReport({ advanced: 'Continue', signatureBefore: 'old', stepKey: 'Vehicles' }));
    await run.done;
    await t.ended();
    // No wait is started for that tab (what is announced takes 100 ms; a Continue watcher's first read, 150).
    await vi.advanceTimersByTimeAsync(120);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    const origin = t.state.tabSessions.get(7);
    expect(origin.autoPages.has('/quote-A')).toBe(!auto);
    expect([...origin.doneSteps]).toEqual(['/quote-A|v0|Vehicles']);
    expect([...origin.doneActions]).toEqual(['old-helper']);
    expect([
      t.state.autoPages.size,
      t.state.doneSteps.size,
      t.page.captures,
      t.fills.length,
      reads,
    ]).toEqual([0, 0, 0, 1, 0]);
    // A manual fill's report is kept for tab 7; an automatic one's isn't made at all.
    const after = t.state.reports.get('7|/quote-A|v0|');
    if (auto) expect([after === before, after.filled, after.list]).toEqual([true, 0, []]);
    else expect([before, after.tabId, after.fields]).toEqual([undefined, 7, 1]);
    expect(t.state.reportFor).toBe(shown);
    expect([...(document.getElementById('report')?.childNodes ?? [])]).toEqual([tabB]);
  }
});

test('helper follow-ups and pending-page timers discard a switched tab or changed intake', async () => {
  for (const change of ['none', 'tab', 'replacement', 'correction']) {
    const t = await fillPanel();
    t.page.answer = () => reportOf();
    const ctx = t.coordinator.fillContext({
      tabId: 7,
      carrier: t.carrier,
      page: '/quote-A',
      tabUrl: QUOTE_A,
    });
    t.state.autoPages.add('/quote-A');
    t.fill.afterFill([frameOf(reportOf({ actions: [{ id: 'helper' }] }))], ctx);
    put(t.state, { pagePending: { tabId: 7, page: '/quote-A' } });
    t.coordinator.runPendingPage(ctx);
    if (change === 'tab') put(t.state, { tab: { ...t.state.tab, id: 8 } });
    if (change === 'replacement') put(t.state, { intake: intakeOf('intake-A') });
    if (change === 'correction') t.state.intakeRevision++;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(
      t.fills.map((f) => f.how),
      change,
    ).toEqual(change === 'none' ? ['page', 'follow-up'] : []);
  }
});

test('a page that opened on the tab the agent moved to while another tab filled is filled once that fill ends', async () => {
  for (const ending of ['done', 'stopped']) {
    const t = await fillPanel();
    const run = t.fill.fillPage();
    await t.started(1);
    // Tab 8 comes to the front and its page opens: its opening fill waits for this one.
    moveTo(t);
    await t.fill.fillPage({ auto: 'page' });
    expect(t.state.pagePending).toEqual({ tabId: 8, page: '/quote-B' });
    if (ending === 'stopped') await t.coordinator.stopFill();
    t.release(filledReport({ halted: ending === 'stopped' }));
    await run;
    await t.ended();
    await vi.advanceTimersByTimeAsync(5000);
    expect(
      t.fills.map((f) => [f.how, f.tabId, f.options.expectPage]),
      ending,
    ).toEqual([
      ['agent', 7, '/quote-A'],
      ['page', 8, '/quote-B'],
    ]);
    expect(t.state.pagePending).toBe(null);
  }
  // Not once the agent moved on again, or for another intake.
  const t = await fillPanel();
  t.page.answer = () => reportOf();
  const ctx = t.coordinator.fillContext({
    tabId: 7,
    carrier: t.carrier,
    page: '/quote-A',
    tabUrl: QUOTE_A,
  });
  moveTo(t);
  put(t.state, { pagePending: { tabId: 8, page: '/quote-B' } });
  t.coordinator.runPendingPage(ctx);
  moveTo(t, 9, 'https://carrier.test/quote-C');
  await vi.advanceTimersByTimeAsync(5000);
  moveTo(t);
  put(t.state, { pagePending: { tabId: 8, page: '/quote-B' } });
  t.state.intakeRevision++;
  t.coordinator.runPendingPage(ctx);
  await vi.advanceTimersByTimeAsync(5000);
  expect(t.fills).toEqual([]);
});

test('a follow-up the tab the agent moved to asked for while an automatic fill ran elsewhere is scheduled when it ends', async () => {
  const t = await fillPanel();
  t.reported();
  await t.followUp();
  await t.started(1);
  // Tab 8 is in front, a page filled before; its recorder asks for a follow-up meanwhile.
  moveTo(t);
  t.reported();
  t.coordinator.scheduleAutoFill('/quote-B');
  expect(t.state.autoPending).toBe(true);
  t.release();
  await t.ended();
  await vi.advanceTimersByTimeAsync(5000);
  expect(t.fills.map((f) => [f.how, f.tabId, f.options.expectPage])).toEqual([
    ['follow-up', 7, '/quote-A'],
    ['follow-up', 8, '/quote-B'],
  ]);
});

test('list verification discards driver and trailer reads after intake replacement or correction before writing helpers', async () => {
  const record = recordOf({
    vehicles: [{ vin: '1XPWD40X1DD000001' }],
    trailers: [{ vin: '1W1MAFZB0KA000002' }],
    drivers: [{ first: 'Jordan', last: 'Sample' }],
  });
  for (const list of ['drivers', 'trailers'])
    for (const change of ['none', 'replacement', 'correction']) {
      const carrier = { id: 'progressive', driverList: 'Drivers', trailerList: 'Vehicles' };
      const t = await fillPanel({ carrier, record });
      const { state } = t;
      const { local, session } = t.chrome.api.storage;
      put(state, { doneActions: new Set(['trailerEntered:0']) });
      const pickers = state.pickers;
      const answer = gate();
      let asked = 0;
      t.kit.listed = () => {
        asked++;
        return answer.promise;
      };
      const run = t.fill.pickListItem(carrier, list === 'drivers' ? 'Drivers' : 'Vehicles');
      await flush();
      expect(asked).toBe(1);
      if (change === 'replacement') put(state, { intake: intakeOf('intake-A', { ...record }) });
      if (change === 'correction') state.intakeRevision++;
      put(state, { doneActions: new Set(['replacement-helper', 'trailerEntered:0']) });
      // The driver is on the list; the trailer isn't, beside a vehicle that is.
      answer.release(list === 'drivers' ? [true] : [true, false]);
      await run;
      await flush(20);
      const kept = local.data.get('doneActions:intake-A:7');
      if (change === 'none') {
        const marks = {
          drivers: ['replacement-helper', 'trailerEntered:0', 'driverEntered:0'],
          trailers: ['replacement-helper'],
        }[list];
        expect([[...state.doneActions], kept], list).toEqual([marks, marks]);
        continue;
      }
      expect([...state.doneActions], `${list}: no add or deletion from the old read`).toEqual([
        'replacement-helper',
        'trailerEntered:0',
      ]);
      expect(
        [kept, session.data.has('intake'), session.data.has('active')],
        `${list}: no storage writes`,
      ).toEqual([undefined, false, false]);
      expect(state.pickers).toBe(pickers);
      expect(state.active).toEqual({ drivers: 0, trailers: 0, vehicles: 0 });
    }
});

test('manual and automatic fill rejections after intake replacement or correction use only the stale warning', async () => {
  for (const auto of [false, true])
    for (const change of ['replacement', 'correction']) {
      const t = await fillPanel();
      const run = await startFill(t, auto);
      await t.started(1);
      if (change === 'replacement') loadB(t);
      else t.state.intakeRevision++;
      t.reject(new Error('Old carrier error with Avery Freight'));
      await run.done;
      await t.ended();
      expect(t.state.autoPaused).toBe(false);
      expect(t.state.tabSessions.size).toBe(0);
      expect(t.logged.map((e) => [e.error, e.session, e.intakeId])).toEqual([
        ['stale: intake changed during the fill', t.session.id, 'intake-A'],
      ]);
      expect(t.said().length).toBe(1);
      expect(t.said()[0].text).toMatch(
        change === 'replacement'
          ? /intake changed during the fill/
          : /corrected the intake during the fill: this page may hold answers from before the correction/,
      );
      expect(JSON.stringify([t.said(), t.logged])).not.toMatch(/Old carrier error|Avery/);
    }
});

test('Continue watchers recheck their tab and intake after each awaited page read', async () => {
  // The next step is filled after its third read: changed during the second, or during that one.
  for (const at of [2, 3])
    for (const change of ['none', 'tab', 'replacement', 'correction']) {
      const t = await fillPanel();
      let reads = 0;
      t.kit.signature = () => {
        if (++reads === at) {
          if (change === 'tab') put(t.state, { tab: { ...t.state.tab, id: 8 } });
          if (change === 'replacement') put(t.state, { intake: intakeOf('intake-A') });
          if (change === 'correction') t.state.intakeRevision++;
        }
        return 'next';
      };
      t.page.answer = () =>
        filledReport({
          actions: [],
          protectedKeys: [],
          advanced: 'Continue',
          signatureBefore: 'old',
          stepKey: 'Vehicles',
        });
      await t.fill.fillPage();
      t.page.answer = null;
      await vi.advanceTimersByTimeAsync(40_000);
      expect([reads, t.fills.length], `${change} at read ${at}`).toEqual(
        change === 'none' ? [3, 2] : [at, 1],
      );
      expect([t.state.autoPaused, [...t.state.doneSteps], t.state.advanceRetried.size]).toEqual([
        false,
        ['/quote-A||Vehicles'],
        0,
      ]);
      for (const { args } of t.chrome.calls.filter((c) => c.api === 'scripting.executeScript'))
        expect(args[0]).toMatchObject({ target: { tabId: 7 } });
    }
});

test('a scheduled automatic fill keeps its tab and intake through the final timer', async () => {
  for (const change of ['none', 'tab', 'replacement', 'correction']) {
    const t = await fillPanel();
    t.reported();
    t.coordinator.scheduleAutoFill('/quote-A');
    await vi.advanceTimersByTimeAsync(500);
    if (change === 'tab') put(t.state, { tab: { ...t.state.tab, id: 8 } });
    if (change === 'replacement') put(t.state, { intake: intakeOf('intake-A') });
    if (change === 'correction') t.state.intakeRevision++;
    expect(t.fills).toEqual([]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(
      t.fills.map((f) => f.how),
      change,
    ).toEqual(change === 'none' ? ['follow-up'] : []);
  }
});

/** A Progressive quote tab's address. @param {string} [page] */
const progressiveUrl = (page = 'AddVehicle') =>
  `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${page}`;

test("a fill's bookkeeping lands on the tab it filled when the agent has moved to another, and follows a switch back", async () => {
  const chrome = makeChrome();
  const t = await fillPanel({ chrome });
  const { state } = t;
  const front = (/** @type {number} */ id) => {
    for (const tab of chrome.tabs.values()) tab.active = tab.id === id;
  };
  put(state, { intake: null });
  chrome.openTab({ id: 1, url: progressiveUrl() });
  chrome.openTab({ id: 2, url: progressiveUrl('Drivers') });
  front(1);
  await t.tab.refreshTab();
  expect(state.tab.id).toBe(1);
  front(2);
  await t.tab.refreshTab();
  expect(state.tab.id).toBe(2);
  const { carrier } = state.tab;
  t.coordinator.rememberFill(
    [
      frameOf({
        fields: 1,
        filled: [{ key: 'k', path: 'p', shown: 'v' }],
        actions: [{ id: 'lookupVin:0' }],
        protectedKeys: ['pk'],
        labels: [['k', 'Key']],
        choices: [['c', ['A']]],
        halted: true,
      }),
    ],
    { tabId: 1, carrier, page: 'AddVehicle', scope: 'AddVehicle|v0' },
  );
  expect([
    state.filled.size,
    state.doneActions.size,
    state.agentKeys.size,
    state.autoPaused,
  ]).toEqual([0, 0, 0, false]);
  const saved = state.tabSessions.get(1);
  expect([
    [...saved.doneActions],
    saved.filled.get('k').path,
    [...saved.agentKeys.get('AddVehicle|v0')],
    saved.labels.get('k'),
    [...saved.choices.get('c')],
    saved.autoPaused,
  ]).toEqual([['lookupVin:0'], 'p', ['pk'], 'Key', ['A'], true]);
  front(1);
  await t.tab.refreshTab();
  expect([state.tab.id, [...state.doneActions], state.autoPaused]).toEqual([
    1,
    ['lookupVin:0'],
    true,
  ]);
  // A tab the panel has no session for yet (its sessions were cleared) gets one of its own.
  t.coordinator.rememberFill([frameOf({ filled: [], actions: [{ id: 'x' }] })], {
    tabId: 9,
    carrier,
    page: 'P',
    scope: 'P',
  });
  expect([...state.tabSessions.get(9).doneActions]).toEqual(['x']);
  expect(state.doneActions.has('x')).toBe(false);
});

/** One browser session's storage: what is stored of tabs there is this session's. @param {Record<string, unknown>} [stored] */
async function sessionChrome(stored = {}) {
  const chrome = makeChrome();
  await chrome.api.storage.session.set({ tabRecordsSession: 'this-browser' });
  await chrome.api.storage.local.set({ tabRecordsSession: 'this-browser', ...stored });
  return { chrome, local: chrome.api.storage.local, data: chrome.api.storage.local.data };
}

/** A panel on quote tab 7 for an intake, with nothing filled. @param {import('./chrome-fake.js').FakeChrome} chrome @param {string} [intakeId] */
async function panelFor(chrome, intakeId = 'A') {
  const panel = await loadPanel({ chrome });
  const { state } = panel.core;
  panel.usageLog.startSession(intakeId);
  put(state, { tab: { id: 7, url: QUOTE_A, carrier: null } });
  return { ...panel, state };
}

const DAY = 86_400_000;
/** Intake A's edit keys, buttons clicked and unit forms on tab 7, as the panel stores them. */
const recordsOfA = () => ({
  agentEditedKeys: [{ scope: 'A', tabId: 7, page: 'Quote', keys: ['k'] }],
  'doneActions:A:7': ['addVehicle:0'],
  'unitForms:A:7': { vehicles: { form1: 0 } },
});
/** The stored edit keys' intakes, and the helper and unit-form records' keys. @param {Map<string, unknown>} data */
const recordsIn = (data) => [
  /** @type {{ scope: string }[]} */ (data.get('agentEditedKeys') ?? []).map((x) => x.scope),
  [...data.keys()].filter((k) => /^(doneActions|unitForms):/.test(k)).sort(),
];

test("loading another intake keeps the first intake's edit keys and helper records; Clear forgets only the current one", async () => {
  const { chrome, local, data } = await sessionChrome(recordsOfA());
  const { core } = await panelFor(chrome);
  const ofA = [['A'], ['doneActions:A:7', 'unitForms:A:7']];
  expect(await core.pruneAgentRecords('A', 1000 * DAY)).toEqual([]);
  expect(await core.pruneAgentRecords('B', 1001 * DAY)).toEqual([]);
  expect([recordsIn(data), data.get('doneActions:A:7'), data.get('unitForms:A:7')]).toEqual([
    ofA,
    ['addVehicle:0'],
    { vehicles: { form1: 0 } },
  ]);
  // A again (the same PDF): its records are still there.
  expect(await core.pruneAgentRecords('A', 1002 * DAY)).toEqual([]);
  await core.clearAgentKeys('B');
  expect(recordsIn(data)).toEqual(ofA);
  // Nothing is cleared without an intake.
  await core.clearAgentKeys(null);
  expect(recordsIn(data)).toEqual(ofA);
  await core.clearAgentKeys('A');
  expect(recordsIn(data)).toEqual([[], []]);
  // A unit-form record alone still dates its intake, so it is let go in time.
  const seen = data.get('intakesSeen');
  await local.set({ intakesSeen: {}, 'unitForms:old:3': { drivers: { form2: 1 } } });
  await core.pruneAgentRecords('A', 1000 * DAY);
  expect(data.get('intakesSeen')).toMatchObject({ old: new Date(1000 * DAY).toISOString() });
  await local.remove('unitForms:old:3');
  // Another intake's records go after 30 days without being loaded...
  await local.set({ intakesSeen: seen, ...recordsOfA() });
  await core.pruneAgentRecords('A', 1000 * DAY);
  expect(await core.pruneAgentRecords('B', 1031 * DAY)).toEqual(['A']);
  expect([recordsIn(data), Object.keys(/** @type {object} */ (data.get('intakesSeen')))]).toEqual([
    [[], []],
    ['B'],
  ]);
  // ...or once more than 20 intakes have records (the ones loaded longest ago go first); a record
  // from before intakes were stamped counts from now.
  await local.set({ intakesSeen: {} });
  for (let i = 1; i <= 21; i++) await core.pruneAgentRecords(`C${i}`, (2000 + i) * DAY);
  await local.set({ agentEditedKeys: [{ scope: 'old', tabId: 1, page: 'P', keys: ['k'] }] });
  expect(await core.pruneAgentRecords('D', 2030 * DAY)).toEqual(['C3', 'C2']);
  expect(recordsIn(data)).toEqual([['old'], []]);
  expect(data.get('intakesSeen')).toMatchObject({ old: new Date(2030 * DAY).toISOString() });
});

test("loading another intake keeps the first intake's edit keys and helper records; Clear forgets only the current one (part 2)", async () => {
  // The panel itself: a PDF loaded, loaded again, then cleared from its button.
  const { chrome, local, data } = await sessionChrome({
    agentEditedKeys: [
      { scope: 'A', tabId: 7, page: 'Quote', keys: ['k'] },
      { scope: 'gone', tabId: 7, page: 'Quote', keys: ['k'] },
    ],
    'doneActions:A:7': ['addVehicle:0'],
    'doneActions:gone:7': ['x'],
  });
  chrome.openTab({ id: 7, url: progressiveUrl(), active: true });
  const panel = await openPanel({ chrome });
  const { state } = panel.core;
  await local.set({
    intakesSeen: {
      A: new Date(Date.now() - 2 * DAY).toISOString(),
      gone: new Date(Date.now() - 31 * DAY).toISOString(),
    },
  });
  await panel.intake.loadFile(await pdfFile());
  await flush(20);
  const scope = String(state.intake.intakeId);
  expect(panel.usageLog.currentSession()?.intakeId).toBe(scope);
  // On load the intakes not loaded for a month go; A's records stay.
  expect(recordsIn(data)).toEqual([['A'], ['doneActions:A:7']]);
  expect(Object.keys(/** @type {object} */ (data.get('intakesSeen'))).sort()).toEqual(
    ['A', scope].sort(),
  );
  // The same PDF again: its records on the tab are restored again, though they were once already.
  state.doneActions.add('addVehicle:0');
  state.agentKeys.set('AddVehicle', new Set(['vin']));
  await panel.core.persistDoneActions();
  await panel.core.persistAgentKeys();
  expect(panel.core.doneRestored.has(`${scope}|7`)).toBe(true);
  await panel.intake.loadFile(await pdfFile());
  await flush(20);
  expect(state.intake.intakeId).toBe(scope);
  expect([[...state.doneActions], [...(state.agentKeys.get('AddVehicle') ?? [])]]).toEqual([
    ['addVehicle:0'],
    ['vin'],
  ]);
  expect(recordsIn(data)).toEqual([
    ['A', scope],
    ['doneActions:A:7', `doneActions:${scope}:7`].sort(),
  ]);
  // Clear asks first, then forgets this intake's records only.
  control('clear-client').click();
  await flush();
  expect(recordsIn(data)[0]).toEqual(['A', scope]);
  expect(state.fileConfirm).toBe('clear');
  control('file-confirm-yes').click();
  await vi.advanceTimersByTimeAsync(1000);
  await flush(20);
  expect([state.intake, panel.usageLog.currentSession()]).toEqual([null, null]);
  expect(recordsIn(data)).toEqual([['A'], ['doneActions:A:7']]);
});

test('Clear is done only once the helper records are gone, and a restore waits for it', async () => {
  const { chrome, local, data } = await sessionChrome({ 'doneActions:A:7': ['addVehicle:0'] });
  const { core, state } = await panelFor(chrome);
  const removal = gate();
  const { remove } = local;
  let removing = 0;
  local.remove = async (keys) => {
    if ([keys].flat().includes('doneActions:A:7')) {
      removing++;
      await removal.promise;
    }
    return remove.call(local, keys);
  };
  let cleared = false;
  const clear = core.clearAgentKeys('A').then(() => {
    cleared = true;
  });
  const restore = core.restoreDoneActions(7);
  await flush();
  // Still removing the helper records.
  expect([removing, cleared, data.has('doneActions:A:7')]).toEqual([1, false, true]);
  removal.release();
  await Promise.all([clear, restore]);
  expect(cleared).toBe(true);
  expect([...state.doneActions]).toEqual([]);
  expect(data.has('doneActions:A:7')).toBe(false);
});

test('helper records are listed by key, without reading the stored values where Chrome can', async () => {
  for (const modern of [true, false]) {
    const { chrome, local, data } = await sessionChrome({
      'doneActions:A:7': ['x'],
      usageLog: [{}, {}, {}],
    });
    // Chrome before 130 can't list its keys.
    if (!modern) Object.assign(local, { getKeys: undefined });
    /** @type {unknown[]} */
    const reads = [];
    const { get } = local;
    local.get = async (keys) => {
      reads.push(keys);
      return get.call(local, keys);
    };
    const { core } = await panelFor(chrome);
    await core.pruneAgentRecords('B', 1000 * DAY);
    // A's record was found among the keys, and dated.
    expect(Object.keys(/** @type {object} */ (data.get('intakesSeen'))).sort()).toEqual(['A', 'B']);
    await core.clearAgentKeys('A');
    expect([data.has('doneActions:A:7'), data.has('usageLog')]).toEqual([false, true]);
    expect(reads.length).toBeGreaterThan(0);
    expect(
      reads.some((keys) => keys == null),
      modern ? 'nothing reads everything stored' : 'all of it is read',
    ).toBe(!modern);
  }
});

test('a recorder already in the page is told to resume, unless a fill or AI apply is under way', async () => {
  const t = await fillPanel();
  const recorderFiles = () =>
    t.chrome
      .callsTo('scripting.executeScript')
      .filter(([x]) =>
        /** @type {{ files?: string[] }} */ (x).files?.includes('src/content/recorder.js'),
      ).length;
  await t.usage.ensureRecorder();
  expect([recorderFiles(), t.recorder()]).toEqual([1, [['resume', 7]]]);
  // A fill (or an AI apply) paused it on purpose.
  t.state.filling = true;
  await t.usage.ensureRecorder();
  expect([recorderFiles(), t.recorder().length]).toEqual([2, 1]);
  t.state.filling = false;
  // No recorder in the page: nothing to resume.
  const { executeScript } = t.chrome.answer;
  t.chrome.answer.executeScript = async () => {
    throw new Error('no access');
  };
  await t.usage.ensureRecorder();
  expect([recorderFiles(), t.recorder().length]).toEqual([3, 1]);
  t.chrome.answer.executeScript = executeScript;
  // A fill puts the recorder in, then pauses it, with filling already set: it isn't resumed until the fill ends.
  const before = t.chrome.calls.length;
  const run = t.fill.fillPage();
  await t.started(1);
  expect([recorderFiles(), t.recorder().slice(1)]).toEqual([4, [['pause', 7]]]);
  const order = t.chrome.calls
    .slice(before)
    .filter(
      (c) =>
        c.api === 'tabs.sendMessage' || JSON.stringify(c.args).includes('src/content/recorder.js'),
    )
    .map((c) => c.api);
  expect(order).toEqual(['scripting.executeScript', 'tabs.sendMessage']);
  t.release();
  await run;
  expect(t.recorder().slice(1)).toEqual([
    ['pause', 7],
    ['resume', 7],
  ]);
});

test('field changes carry the step the recorder read, only for one-address applications', async () => {
  const t = await fillPanel({
    url: 'https://x.test/application/businessauto',
    switches: { autoFollowUps: false, autoAdvance: false },
  });
  /** The recorder says a question changed, under a heading; the step it was logged with. */
  const change = (step = 'Vehicles ') => {
    const message = {
      ra: 'usage',
      event: 'field_changes',
      page: '/application/businessauto',
      step,
      changes: [{ key: 'vin', before: '', after: 'x', agent: true }],
    };
    t.usage.onRecorderMessage(
      /** @type {import('../../../types.js').PanelMessage} */ (/** @type {unknown} */ (message)),
      { tab: { id: 7 }, frameId: 0 },
    );
    t.usage.flushPendingTextChanges();
    const events = eventsOf(t.logged, 'field_change');
    return [events.length, events.at(-1)?.step];
  };
  expect(change()).toEqual([1, 'Vehicles']);
  // Only a known step name is sent: a dialog heading beside the step gives the step.
  expect(change('Draft Application Saved! / Coverages')).toEqual([2, 'Coverages']);
  // A heading that is no step name: nothing.
  expect(change('Jordan Avery Trucking LLC')).toEqual([3, undefined]);
  // A carrier with page names: no step.
  put(t.state, { tab: { ...t.state.tab, carrier: { id: 'progressive' } } });
  expect(change()).toEqual([4, undefined]);
});

test('reused numeric tab ids never restore edit or helper records from a fresh browser session or unmarked legacy records', async () => {
  for (const marked of [false, true]) {
    const chrome = makeChrome();
    const { local, session } = chrome.api.storage;
    await local.set({
      agentEditedKeys: [{ scope: 'A', tabId: 7, page: 'Quote', keys: ['old-edit'] }],
      'doneActions:A:7': ['lookupVin:0'],
      settings: { keep: true },
      ...(marked ? { tabRecordsSession: 'earlier-browser' } : {}),
    });
    const { core, state } = await panelFor(chrome);
    await Promise.all([core.restoreAgentKeys(7), core.restoreDoneActions(7)]);
    expect([state.agentKeys.size, state.doneActions.size]).toEqual([0, 0]);
    expect(recordsIn(local.data)).toEqual([[], []]);
    // Only tab-scoped edit and helper records expire.
    expect(local.data.get('settings')).toEqual({ keep: true });
    expect(local.data.get('tabRecordsSession')).toBe(session.data.get('tabRecordsSession'));
    expect(local.data.get('tabRecordsSession')).toMatch(RUN_ID);
  }
});

test('the same browser session preserves records across panel reloads and intake switching, and Clear stays intake-scoped', async () => {
  const chrome = makeChrome();
  const restored = async () => {
    const panel = await panelFor(chrome);
    await Promise.all([panel.core.restoreAgentKeys(7), panel.core.restoreDoneActions(7)]);
    return {
      ...panel,
      kept: () => [
        [...panel.state.agentKeys].map(([page, keys]) => [page, [...keys]]),
        [...panel.state.doneActions],
      ],
    };
  };
  const first = await panelFor(chrome);
  first.state.agentKeys.set('Quote', new Set(['edit-A']));
  first.state.doneActions.add('lookupVin:0');
  await Promise.all([first.core.persistAgentKeys(), first.core.persistDoneActions()]);
  const reload = await restored();
  expect(reload.kept()).toEqual([[['Quote', ['edit-A']]], ['lookupVin:0']]);
  reload.usageLog.startSession('B');
  put(reload.state, {
    agentKeys: new Map([['Quote', new Set(['edit-B'])]]),
    doneActions: new Set(['driverEntered:0']),
  });
  await Promise.all([reload.core.persistAgentKeys(), reload.core.persistDoneActions()]);
  expect(recordsIn(chrome.api.storage.local.data)).toEqual([
    ['A', 'B'],
    ['doneActions:A:7', 'doneActions:B:7'],
  ]);
  await reload.core.clearAgentKeys('B');
  const back = await restored();
  expect(back.kept()).toEqual([[['Quote', ['edit-A']]], ['lookupVin:0']]);
  await back.core.clearAgentKeys('A');
  expect((await restored()).kept()).toEqual([[], []]);
});

test('simultaneous panels share one session initialization before writing edit/helper records', async () => {
  const chrome = makeChrome();
  const { local, session } = chrome.api.storage;
  await local.set({ tabRecordsSession: 'old-browser', 'doneActions:A:7': ['old'] });
  const first = await panelFor(chrome);
  // The second panel opens beside the first: the same storage, and the locks every panel shares.
  const { locks } = navigator;
  const second = await panelFor(chrome);
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
  first.state.agentKeys.set('Quote', new Set(['new-edit']));
  second.state.doneActions.add('new-helper');
  // Were this browser session marked a second time, that would come only after the first panel's write, and clear it.
  const written = gate();
  const { set } = session;
  let marked = 0;
  session.set = async (items) => {
    if ('tabRecordsSession' in items && ++marked > 1) await written.promise;
    return set.call(session, items);
  };
  await Promise.all([
    first.core.persistAgentKeys().then(() => written.release()),
    second.core.persistDoneActions(),
  ]);
  expect(marked).toBe(1);
  expect(local.data.get('agentEditedKeys')).toEqual([
    { scope: 'A', tabId: 7, page: 'Quote', keys: ['new-edit'] },
  ]);
  // A second initialization never deletes the first panel's write.
  expect(local.data.get('doneActions:A:7')).toEqual(['new-helper']);
  expect(local.data.get('tabRecordsSession')).toBe(session.data.get('tabRecordsSession'));
  expect(local.data.get('tabRecordsSession')).not.toBe('old-browser');
});

test('failed session expiry blocks reads and writes and retries initialization safely', async () => {
  const chrome = makeChrome();
  const { local, session } = chrome.api.storage;
  await local.set({ tabRecordsSession: 'old-browser', 'doneActions:A:7': ['old'] });
  const { remove } = local;
  local.remove = async () => {
    throw new Error('temporary storage failure');
  };
  const { core, state } = await panelFor(chrome);
  await expect(core.restoreDoneActions(7)).rejects.toThrow(/temporary storage failure/);
  // Nor is anything written over them.
  state.doneActions.add('new');
  await core.persistDoneActions();
  expect([local.data.get('tabRecordsSession'), local.data.get('doneActions:A:7')]).toEqual([
    'old-browser',
    ['old'],
  ]);
  put(state, { doneActions: new Set() });
  local.remove = remove;
  await core.restoreDoneActions(7);
  expect([...state.doneActions]).toEqual([]);
  expect(local.data.has('doneActions:A:7')).toBe(false);
  expect(local.data.get('tabRecordsSession')).toBe(session.data.get('tabRecordsSession'));
});

/** What the panel says to screen readers now (#announce, a moment after the words). */
const announced = async () => {
  await vi.advanceTimersByTimeAsync(200);
  return document.getElementById('announce')?.textContent ?? '';
};

/**
 * The panel with Report a problem wired (wireUsage), its server answering an upload when the test
 * lets it (`answerUpload`): 'sent' takes every event, 'refused' none.
 */
async function reportPanel() {
  const t = await fillPanel();
  await mountSettingsBox(t);
  put(t.state, { intake: null, tab: null });
  /** @type {{ url: string, events: Record<string, unknown>[], answer: (fate: 'sent' | 'refused') => void }[]} */
  const uploads = [];
  vi.stubGlobal(
    'fetch',
    async (/** @type {unknown} */ url, /** @type {{ body?: string }} */ init = {}) => {
      const { events = [] } = init.body
        ? /** @type {{ events?: Record<string, unknown>[] }} */ (JSON.parse(init.body))
        : {};
      const reply = gate();
      uploads.push({
        url: String(url),
        events,
        answer: (fate) =>
          reply.release({
            accepted: fate === 'sent' ? events.length : 0,
            duplicates: 0,
            rejected:
              fate === 'sent' ? [] : events.map((_, index) => ({ index, error: 'not taken' })),
          }),
      });
      const body = await reply.promise;
      return { ok: true, status: 200, json: async () => body };
    },
  );
  t.usagePanel.wireUsage();
  const text = /** @type {HTMLTextAreaElement} */ (control('problem-text'));
  const said = control('problem-said');
  /** The agent opens the box, types what went wrong and sends it. */
  const report = async (words = 'The vehicle page froze') => {
    control('report-problem').click();
    text.value = words;
    control('send-problem').click();
    await flush();
  };
  const reports = () => eventsOf(t.logged, 'problem_report');
  return { ...t, uploads, text, said, form: control('problem-form'), report, reports };
}

test('a problem report is uploaded as soon as it is logged', async () => {
  const t = await reportPanel();
  await t.report();
  expect(t.reports().length).toBe(1);
  // Sent with no minute passing, and said under the usage card.
  expect(
    t.uploads.map((u) => [new URL(u.url).pathname, u.events.map((e) => [e.type, e.text])]),
  ).toEqual([['/v1/events', [['problem_report', 'The vehicle page froze']]]]);
  expect(t.state.usageNote).toBe('Thanks — saved with the usage log.');
  t.uploads[0].answer('sent');
});

test('a saved problem report says in the footer whether it reached TNI', async () => {
  const t = await reportPanel();
  const { problemSaid } = t.usagePanel;
  const at = new Date(2026, 10, 7, 15, 42);
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  expect(problemSaid('sent', { state: 'ok' }, true, at)).toBe(
    `Report saved and sent to TNI at ${time}, with this page's last fill.`,
  );
  expect(problemSaid('sent', { state: 'ok' }, false, at)).toBe(
    `Report saved and sent to TNI at ${time}.`,
  );
  expect(problemSaid('refused', { state: 'ok', sent: 0 }, false, at)).toBe(
    "Report saved on this computer, but the usage server didn't take it: it stays here, so tell TNI about the problem yourself.",
  );
  expect(problemSaid('queued', { state: 'ok', sent: 0 }, false, at)).toBe(
    'Report saved on this computer. It goes to TNI with the next upload.',
  );
  expect(problemSaid('queued', { state: 'error' }, false, at)).toBe(
    'Report saved on this computer. It goes to TNI with the next upload.',
  );
  expect(problemSaid('queued', { state: 'off' }, true, at)).toBe(
    "Report saved on this computer, with this page's last fill. No usage server is set, so it isn't sent.",
  );
  expect(problemSaid('unknown', { state: 'ok' }, false, at)).toBe(
    "Report saved. Whether it reached TNI couldn't be confirmed.",
  );
  // Refused by the server, though the upload ended ok: not said as sent.
  await t.report();
  expect(t.said.textContent).toBe('Report saved. Sending it to TNI…');
  // Each line the footer shows is said to screen readers too, through #announce.
  expect(await announced()).toContain('Report saved. Sending it to TNI…');
  t.uploads[0].answer('refused');
  await flush(20);
  expect(t.usageLog.lastUpload().state).toBe('ok');
  expect(t.said.textContent).toMatch(/didn't take it/);
  expect([t.said.hidden, await announced()]).toEqual([false, t.said.textContent]);
  // Logged with the id its fate is read by, and the reference it gives the agent.
  const ref = String(t.reports()[0].id).replace(/-/g, '').slice(0, 8).toUpperCase();
  expect(t.reports()[0].id).toBe(t.uploads[0].events[0].id);
  expect(t.said.textContent).toContain(` Reference: ${ref}.`);
  // The line has no live role: what it says goes through #announce as it shows. It sits below the box, empty until then.
  const page = await fillPanel();
  expect(page.state.intake).not.toBe(null);
  const line = control('problem-said');
  expect([line.tagName, line.className, line.hidden, line.childNodes.length]).toEqual([
    'P',
    'problem-said',
    true,
    0,
  ]);
  expect(line.getAttributeNames().sort()).toEqual(['class', 'hidden', 'id']);
  expect(line.previousElementSibling).toBe(control('problem-form'));
});

test('a saved problem report says in the footer whether it reached TNI (part 2)', async () => {
  // Not saved: said, its text kept and the box left open; nothing is sent.
  const lost = await reportPanel();
  const { local } = lost.chrome.api.storage;
  const { set } = local;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  local.set = async (items) => {
    if ('usageLog' in items) throw new Error('quota');
    return set.call(local, items);
  };
  await lost.report();
  await flush(20);
  expect([
    lost.text.value,
    lost.form.hidden,
    /** @type {HTMLButtonElement} */ (control('send-problem')).disabled,
  ]).toEqual(['The vehicle page froze', false, false]);
  expect(lost.said.textContent).toMatch(/couldn't be saved/);
  expect(lost.uploads).toEqual([]);
  vi.restoreAllMocks();
  // The box opened again while the report went: its outcome isn't said over it.
  const reopened = await reportPanel();
  await reopened.report();
  expect(reopened.form.hidden).toBe(true);
  control('report-problem').click();
  reopened.uploads[0].answer('sent');
  await flush(20);
  expect(await reopened.usageLog.eventFate(String(reopened.reports()[0].id))).toBe('sent');
  expect([reopened.said.textContent, reopened.said.hidden, reopened.form.hidden]).toEqual([
    '',
    true,
    false,
  ]);
  // Where the report is couldn't be read: not said as sent, nor as waiting.
  const unread = await reportPanel();
  await unread.report();
  const { get } = unread.chrome.api.storage.local;
  // Once uploaded the log is counted for Settings, then read for the report's own place: that read fails.
  let reads = 0;
  unread.chrome.api.storage.local.get = async (keys) => {
    if (keys === 'usageLog' && unread.usageLog.lastUpload().state === 'ok' && ++reads === 2)
      throw new Error('storage');
    return get.call(unread.chrome.api.storage.local, keys);
  };
  unread.uploads[0].answer('sent');
  await flush(20);
  expect(reads).toBe(2);
  const ref = String(unread.reports()[0].id).replace(/-/g, '').slice(0, 8).toUpperCase();
  expect(unread.said.textContent).toBe(
    `Report saved. Whether it reached TNI couldn't be confirmed. Reference: ${ref}.`,
  );
  // Logged with the kind picked in its box; one not in the list is `other`.
  expect(unread.reports()[0].kind).toBe('other');
  for (const [value, kind] of [
    ['stuck', 'stuck'],
    ['made-up', 'other'],
  ]) {
    const select = /** @type {HTMLSelectElement} */ (control('problem-kind'));
    if (value === 'made-up') select.append(new Option(value, value));
    select.value = value;
    await unread.report();
    expect([select.value, unread.reports().at(-1)?.kind]).toEqual(['other', kind]);
    unread.uploads.at(-1)?.answer('sent');
    await flush(20);
  }
  // The box opened again while the report was still being saved: what the agent types there stays.
  const slow = await reportPanel();
  const saving = gate();
  const slowLocal = slow.chrome.api.storage.local;
  const slowSet = slowLocal.set;
  slowLocal.set = async (items) => {
    if ('usageLog' in items) await saving.promise;
    return slowSet.call(slowLocal, items);
  };
  await slow.report();
  expect(slow.uploads).toEqual([]);
  control('report-problem').click();
  control('report-problem').click();
  slow.text.value = 'And the drivers page';
  saving.release();
  await flush(20);
  expect(slow.uploads.length).toBe(1);
  slow.uploads[0].answer('sent');
  await flush(20);
  expect([slow.text.value, slow.form.hidden, slow.said.textContent]).toEqual([
    'And the drivers page',
    false,
    '',
  ]);
  // The first report is still saved, and sent.
  expect(slow.reports().length).toBe(1);
});

test("Home's setup checklist is ticked by the health checks, and gone once all is done", async () => {
  /** The panel's setup, as its health checks find it with these settings saved. */
  const run = async ({
    settings = {},
    uploaded = true,
    saveFails = false,
    locked = false,
  } = {}) => {
    const t = await fillPanel();
    await mountSettingsBox(t);
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => ({}) }));
    const { local } = t.chrome.api.storage;
    await t.usageLog.saveSettings(settings);
    if (saveFails) {
      const { set } = local;
      local.set = async (items) => {
        if ('usageLog' in items) throw new Error('quota');
        return set.call(local, items);
      };
      vi.spyOn(console, 'error').mockImplementation(() => {});
      await t.usageLog.log({ type: 'intake_closed' });
      vi.restoreAllMocks();
    }
    if (locked) {
      // The store copy, which no test runs (its channel is stamped by the build): its usage card says it is locked, as here.
      expect((await t.usageLog.serverConfig('store')).locked).toBe(true);
      const { panelStore } = await import('../../../sidepanel/panel/state-store.js');
      panelStore.subscribe((now) => {
        if (now.usageCard && !now.usageCard.locked)
          put(t.state, { usageCard: { ...now.usageCard, locked: true } });
      });
    }
    await (uploaded ? t.usagePanel.uploadNow() : t.usagePanel.renderUsage());
    await flush(20);
    const health =
      /** @type {{ setup: string | null, checklist: { id: string, label: string, done: boolean, focus: string | null }[] | null }} */ (
        t.state.health
      );
    return { health, dot: control('settings-dot').hidden, notes: t.state.notes };
  };
  const fresh = await run({ settings: { serverUrl: '' } });
  expect(fresh.health.checklist).toEqual([
    {
      id: 'initials',
      label: 'Add your initials, so your quotes count as yours',
      done: false,
      focus: 'agent',
    },
    {
      id: 'ai',
      label: 'Turn the AI assistant on with its key, or leave it off',
      done: false,
      focus: 'ai-on',
    },
    {
      id: 'server',
      label: 'Set the usage server, so TNI gets your runs',
      done: false,
      focus: 'server-url',
    },
  ]);
  expect(fresh.health.setup).toBe(
    'To finish setup, add your initials, add the OpenAI API key and set the usage server (Advanced).',
  );
  expect(fresh.dot).toBe(false);
  // The store copy has no Advanced: its server item opens no box and says to tell TNI, and a log that can't be saved says only to tell TNI.
  const store = await run({ settings: { serverUrl: '' }, locked: true, saveFails: true });
  expect(store.health.checklist?.at(-1)).toEqual({
    id: 'server',
    label: "No usage server is set, so TNI doesn't get your runs: tell TNI",
    done: false,
    focus: null,
  });
  expect(store.health.setup).toBe(
    'To finish setup, add your initials, add the OpenAI API key and tell TNI no usage server is set.',
  );
  expect(store.notes.usage.text).toBe('Nothing is recorded now (quota). Tell TNI.');
  // TNI's server: nothing to set up.
  expect((await run({ settings: { agent: 'JK' }, locked: true })).health.checklist).toBe(null);
  expect((await run({ saveFails: true, uploaded: false })).notes.usage.text).toBe(
    'Nothing is recorded now (quota). Export the log (Settings, Advanced) and tell TNI.',
  );
  // The AI off, the server shipped: only the initials' item is open.
  const half = await run({ settings: { aiOn: false } });
  expect(half.health.checklist?.map((x) => [x.id, x.done])).toEqual([
    ['initials', false],
    ['ai', true],
    ['server', true],
  ]);
  expect(half.health.setup).toBe('To finish setup, add your initials.');
  const done = await run({ settings: { agent: 'JK', lunaKey: 'test-key' } });
  expect([done.health.checklist, done.health.setup, done.dot]).toEqual([null, null, true]);
});

test("Home's setup checklist is ticked by the health checks, and gone once all is done (part 2)", async () => {
  // On Home, drawn by the panel itself: Set up opens Settings at the item's box, its fold opened, without smooth scrolling for an agent who asked for less motion.
  const chrome = makeChrome();
  await chrome.api.storage.local.set({ settings: { serverUrl: '' } });
  /** @type {[string, unknown][]} */
  const scrolled = [];
  await openPanel({ chrome });
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  const scroll = vi
    .spyOn(Element.prototype, 'scrollIntoView')
    .mockImplementation(function scrollIntoView(options) {
      scrolled.push([this.id, typeof options === 'object' ? options.behavior : options]);
    });
  expect(control('home').contains(control('setup-root'))).toBe(true);
  const items = () => [...control('setup-root').querySelectorAll('li')];
  expect(items().map((li) => [li.dataset.item, li.className])).toEqual([
    ['initials', ''],
    ['ai', ''],
    ['server', ''],
  ]);
  for (const [item, focus] of [
    ['initials', 'agent'],
    ['ai', 'ai-on'],
    ['server', 'server-url'],
  ]) {
    const advanced = /** @type {HTMLDetailsElement} */ (control('advanced'));
    const assistant = /** @type {HTMLDetailsElement} */ (control('assistant'));
    advanced.open = false;
    assistant.open = false;
    scrolled.length = 0;
    items()
      .find((li) => li.dataset.item === item)
      ?.querySelector('button')
      ?.click();
    await flush();
    expect([document.activeElement?.id, advanced.open, assistant.open], focus).toEqual([
      focus,
      focus === 'server-url',
      focus === 'ai-on',
    ]);
    expect(scrolled).toEqual([[focus, 'auto']]);
  }
  scroll.mockRestore();
});

/** AmWINS with a Continue the panel may click on /quote-A. @param {Record<string, unknown>} [extra] */
const advancing = (extra = {}) =>
  stepCarrier({ advance: { text: 'Continue', pages: ['/quote-A'] }, ...extra });
/** What the recorder was told, as the page hears it: the panel's last wait before the AI's earlier picks are read. @param {FillPanel} t @param {() => void} during */
const onPause = (t, during) => {
  t.chrome.answer.tabMessage = (_tabId, message) => {
    if (/** @type {{ cmd?: string }} */ (message).cmd === 'pause') during();
  };
};

test('manual and automatic fills log the Auto-advance switch used after async preparation', async () => {
  for (const auto of [false, true])
    for (const waitAt of ['the list read', "the recorder's pause"])
      for (const enabled of [false, true]) {
        const t = await fillPanel({
          carrier: advancing({ driverList: '/quote-A' }),
          record: recordOf({ drivers: [{ first: 'Jordan', last: 'Sample' }] }),
          switches: { autoAdvance: !enabled },
        });
        let turned = 0;
        const turn = () => {
          turned++;
          put(t.state, { switches: { ...t.state.switches, autoAdvance: enabled } });
        };
        if (waitAt === 'the list read')
          t.kit.listed = () => {
            turn();
            return [false];
          };
        else onPause(t, turn);
        t.page.answer = () => filledReport();
        await (
          await startFill(t, auto)
        ).done;
        await t.ended();
        const where = `${auto}/${waitAt}/${enabled}`;
        expect([turned, t.fills.length], where).toEqual([1, 1]);
        expect(t.fills[0].options.advance, where).toEqual(
          enabled ? { text: 'Continue', pages: ['/quote-A'] } : null,
        );
        expect(settingsOf(t).autoAdvance, where).toBe(enabled);
      }
  // The switch can't bypass an AI pick waiting for approval; the log still records the switch.
  const t = await fillPanel({ carrier: advancing() });
  t.state.aiCache.set(
    t.core.aiCacheSignature({
      tabId: 7,
      page: '/quote-A',
      model: 'm',
      contextHash: 'c',
      itemHash: 'i',
      quoteHash: null,
    }),
    { key: 'k', done: 'auto', approved: false },
  );
  t.page.answer = () => filledReport();
  await t.fill.fillPage();
  expect(t.fills[0].options.advance).toBe(null);
  expect(settingsOf(t).autoAdvance).toBe(true);
});

test('a fill asks the kit to trace only while a recording runs on its tab, and never logs it', async () => {
  for (const [recording, traced] of /** @type {const} */ ([
    [{ tabId: 7, stopping: false }, true],
    [{ tabId: 8, stopping: false }, false],
    [{ tabId: 7, stopping: true }, false],
    [null, false],
  ])) {
    const t = await fillPanel({ carrier: advancing() });
    put(t.state, { recording: recording && { ...recording, fills: [], store: { add: () => {} } } });
    t.page.answer = () => filledReport();
    await t.fill.fillPage();
    expect([t.fills.length, t.fills[0].options.trace], JSON.stringify(recording)).toEqual([
      1,
      traced ? true : undefined,
    ]);
    expect('trace' in t.fills[0].options).toBe(traced);
    expect(eventsOf(t.logged, 'fill_run').length).toBe(1);
    expect(JSON.stringify(t.logged)).not.toContain('"trace"');
    put(t.state, { recording: null });
  }
});

test('Check answers before Continue reaches the kit as hold and is never logged', async () => {
  const t = await fillPanel({
    carrier: advancing(),
    switches: { checkBeforeContinue: true, overwrite: true },
  });
  t.page.answer = () => filledReport();
  await t.fill.fillPage();
  const asked = (/** @type {number} */ i) => [
    t.fills[i].options.hold,
    t.fills[i].options.confirmed,
    t.fills[i].options.overwrite,
  ];
  // A plain manual fill keeps the overwrite switch.
  expect(asked(0)).toEqual([true, null, true]);
  expect(Object.keys(settingsOf(t)).sort()).toEqual([
    'autoAdvance',
    'autoFollowUps',
    'autoPages',
    'overwrite',
  ]);
  // Looks right replaces nothing.
  await t.fill.fillPage({ confirmed: 'r1-seen' });
  expect(asked(1)).toEqual([true, 'r1-seen', false]);
});

test('a Stop that comes after the kit was done does not mark the page stopped', async () => {
  for (const halted of [false, true]) {
    const t = await fillPanel({ carrier: advancing() });
    /** @type {unknown[]} */
    const stops = [];
    t.kit.stop = (/** @type {unknown} */ run) => {
      stops.push(run);
      return true;
    };
    const run = t.fill.fillPage();
    const { options } = await t.started(1);
    await t.coordinator.stopFill();
    expect(stops).toEqual([options.run]);
    t.release(filledReport({ halted }));
    await run;
    const entry = t.state.reports.get(String(t.reportModel.currentReportKey()));
    expect(
      [entry.fields, entry.stopped],
      halted ? 'halted by the Stop' : 'done before the Stop reached it',
    ).toEqual([1, halted]);
  }
});

/**
 * The panel watching a fill (run r1) on tab 7 as it runs: the page's frames say how far it got every
 * half second. `frames`: each frame's answer to that reading; `asked`: what the panel says it has;
 * `drawn`: how often what the fill says was drawn again (an assignment of state.fillingFor).
 */
async function watchedPanel() {
  const t = await fillPanel({ carrier: { id: 'progressive', name: 'Progressive', world: 'MAIN' } });
  const { panelStore } = await import('../../../sidepanel/panel/state-store.js');
  put(t.state, {
    filling: true,
    fillingFor: { run: 'r1', tabId: 7, carrier: t.carrier, filled: 0, rows: [], stopping: false },
  });
  const seen = { drawn: 0 };
  panelStore.subscribe((now, was) => {
    if (now.fillingFor !== was.fillingFor) seen.drawn++;
  });
  /** @type {{ frames: unknown[], asked: unknown[][] }} */
  const live = { frames: [], asked: [] };
  const progress = (/** @type {number} */ frame) => (/** @type {unknown} */ have) => {
    (live.asked[frame] ??= []).push(structuredClone(have));
    return live.frames[frame] ?? null;
  };
  t.kit.progress = progress(0);
  t.page.others = [{ frameId: 1, kit: { progress: progress(1) } }];
  const stop = t.coordinator.watchFill({ run: 'r1', tabId: 7, carrier: t.carrier });
  /** Half a second on, with the frames' answers then. @param {...unknown} frames */
  const tick = async (...frames) => {
    live.frames = frames;
    await vi.advanceTimersByTimeAsync(500);
    await flush();
  };
  return { ...t, liveEntries: t.live.liveEntries, seen, live, tick, stop };
}

test('while a fill runs the panel asks each frame only for new rows and keeps those it has', async () => {
  const t = await watchedPanel();
  const row = (/** @type {string} */ label, extra = {}) => ({ label, shown: 'x', ...extra });
  const labels = () => t.state.fillingFor.rows.map((/** @type {{ label: string }} */ x) => x.label);
  await t.tick({ frame: 'f', list: 'f:1', since: 0, rows: [row('A'), row('B')] }, null);
  const [a, b] = t.state.fillingFor.rows;
  expect(labels()).toEqual(['A', 'B']);
  await t.tick({
    frame: 'f',
    list: 'f:1',
    since: 2,
    rows: [row('C'), row('Hidden', { otherStep: true })],
  });
  expect(t.live.asked[0]).toEqual([{}, { 'f:1': 2 }]);
  // Another step's field filled again is not this step's; the rows it had stay as they were.
  expect(labels()).toEqual(['A', 'B', 'C']);
  expect(t.state.fillingFor.rows[0]).toBe(a);
  expect(t.state.fillingFor.rows[1]).toBe(b);
  // The frame rewrote its list (an answer given again): taken whole, in place of the old one.
  await t.tick({ frame: 'f', list: 'f:2', since: 0, rows: [row('A2')] });
  expect(t.live.asked[0].at(-1)).toEqual({ 'f:1': 4 });
  expect([labels(), t.state.fillingFor.filled, t.seen.drawn]).toEqual([['A2'], 1, 3]);
  // Nothing new: nothing drawn again.
  await t.tick({ frame: 'f', list: 'f:2', since: 1, rows: [] });
  expect(t.live.asked[0].length).toBe(4);
  expect(t.seen.drawn).toBe(3);
});

test('while a fill runs the panel streams the items judged with the answers, in the page order', async () => {
  const t = await watchedPanel();
  // Round 1: the first answer; nothing judged above it.
  await t.tick({
    frame: 'f',
    list: 'f:1',
    since: 0,
    rows: [{ key: 'kind', label: 'Kind', shown: 'Owner', order: 0 }],
    itemsAt: 1,
    items: [],
  });
  // Round 2: the next answer, and the items above it (the kit's snapshot); another frame's own.
  await t.tick(
    {
      frame: 'f',
      list: 'f:1',
      since: 1,
      rows: [{ key: 'size', label: 'Size', shown: 'Large', order: 3 }],
      itemsAt: 2,
      items: [
        { kind: 'unknown', key: 'deed', label: 'Deed year', order: 1 },
        { kind: 'failed', key: 'zip', label: 'Zip', order: 2 },
      ],
    },
    {
      frame: 'g',
      list: 'g:1',
      since: 0,
      rows: [],
      itemsAt: 1,
      items: [{ kind: 'noData', key: 'x', label: 'Other frame', order: 0 }],
    },
  );
  expect(t.live.asked[0].at(-1)).toEqual({ 'f:1': 1, 'items@f': 1 });
  // A round with nothing new: nothing sent again, nothing drawn again.
  const { drawn } = t.seen;
  expect(drawn).toBe(2);
  await t.tick(
    { frame: 'f', list: 'f:1', since: 2, rows: [], itemsAt: 2 },
    { frame: 'g', list: 'g:1', since: 0, rows: [], itemsAt: 1 },
  );
  expect(t.live.asked[0].at(-1)).toEqual({ 'f:1': 2, 'g:1': 0, 'items@f': 2, 'items@g': 1 });
  expect(t.seen.drawn).toBe(drawn);
  const f = t.state.fillingFor;
  expect(t.liveEntries(f.rows, f.items, f.frames).map((e) => (e.row ?? e.item).label)).toEqual([
    'Kind',
    'Deed year',
    'Zip',
    'Size',
    'Other frame',
  ]);
});

test('a fill whose page stops answering is said in the dock, and the word goes when it answers', async () => {
  const t = await watchedPanel();
  const answer = gate();
  await t.tick(answer.promise);
  // Asked half a second in; 4.5 s later: not yet.
  for (let i = 0; i < 9; i++) await t.tick(answer.promise);
  expect([t.state.fillingFor.unanswered, t.seen.drawn]).toEqual([undefined, 0]);
  await t.tick(answer.promise);
  expect([t.state.fillingFor.unanswered, t.seen.drawn]).toEqual([true, 1]);
  // Said once, and no second reading meanwhile. The dock says so, with Stop as ever.
  await t.tick(answer.promise);
  expect([t.seen.drawn, t.live.asked[0].length]).toEqual([1, 1]);
  const { dock } = t.state;
  expect([dock.phase, dock.tone, dock.title, dock.sub, dock.button, dock.label]).toEqual([
    'filling',
    'warn',
    'The page isn’t answering',
    'If it shows a message box, answer it there. The fill goes on after.',
    'fill-stop',
    'Stop',
  ]);
  // It answered: the word goes.
  answer.release({ frame: 'f', list: 'f:1', since: 0, rows: [] });
  await flush();
  expect([t.state.fillingFor.unanswered, t.seen.drawn]).toEqual([false, 2]);
  expect([t.state.dock.phase, t.state.dock.tone]).toEqual(['filling', 'blue']);
  expect(t.state.dock.title).not.toBe(dock.title);
});

test('the page not answering and Stop are said in a new fillingFor', async () => {
  const t = await watchedPanel();
  /** @type {unknown[]} */
  const stopped = [];
  t.kit.stop = (/** @type {unknown} */ run) => {
    stopped.push(run);
    return true;
  };
  const f = t.state.fillingFor;
  for (let i = 0; i < 11; i++) await t.tick(new Promise(() => {}));
  expect(t.state.fillingFor).not.toBe(f);
  expect([t.state.fillingFor.unanswered, f.unanswered]).toEqual([true, undefined]);
  const before = t.state.fillingFor;
  const button = /** @type {HTMLButtonElement} */ (control('fill-stop'));
  expect(button.disabled).toBe(false);
  await t.coordinator.stopFill();
  expect(t.state.fillingFor).not.toBe(before);
  expect([t.state.fillingFor.stopping, before.stopping, t.state.fillingFor.run]).toEqual([
    true,
    false,
    'r1',
  ]);
  expect([stopped, button.disabled]).toEqual([['r1'], true]);
  const [call] = t.chrome
    .callsTo('scripting.executeScript')
    .filter(([x]) => /** @type {{ args?: unknown[] }} */ (x).args?.[0] === 'r1');
  expect(call[0]).toMatchObject({ target: { tabId: 7 } });
});

test("a fill whose page moved on before it began fills nothing, and only the agent's own says so", async () => {
  const MOVED =
    'The page changed before the fill began. Nothing was filled or clicked; fill the page in front.';
  for (const how of ['agent', 'page', 'follow-up']) {
    const t = await fillPanel();
    // Chrome has the tab on its next page already, which the panel hears of meanwhile; its fill waits for this one.
    const reads = onTabRead(t, () => {
      put(t.state, {
        tab: { ...t.state.tab, url: QUOTE_B },
        pagePending: { tabId: 7, page: '/quote-B' },
      });
      return QUOTE_B;
    });
    if (how === 'follow-up') await startFill(t, true);
    else await t.fill.fillPage({ auto: how === 'page' ? 'page' : false });
    await t.ended();
    expect([reads.n, t.fills.length], how).toEqual([1, 0]);
    expect(t.said().map((p) => p.text)).toEqual(how === 'agent' ? [MOVED] : []);
    // Logged only for the agent's own fill: an automatic one's is routine (a Continue just left the page).
    expect(errorsOf(t)).toEqual(how === 'agent' ? ['page moved before the fill began'] : []);
    // Automatic filling goes on for the page in front: filled now, after this fill.
    expect([t.state.filling, t.state.layoutReadyTabs.size, t.state.autoPaused]).toEqual([
      false,
      0,
      false,
    ]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.fills.map((f) => [f.how, f.options.expectPage])).toEqual([['page', '/quote-B']]);
  }
  // The kit found another page as it began (pagekit `pageMoved`), or the page has no kit: nothing is remembered from it.
  for (const auto of [false, true])
    for (const [answer, notice] of [
      [reportOf({ pageMoved: '/quote-B' }), MOVED],
      [filledReport({ pageMoved: '/quote-B', halted: true }), 'The page changed during filling. Check the quote and any answers already entered before filling again.'],
      [null, 'The page did not report the fill result. Check the answers on the page before trying again.'],
    ]) {
      const t = await fillPanel();
      const run = await startFill(t, auto);
      const before = t.state.reports.size;
      const { options } = await t.started(1);
      // The kit is told the page.
      expect(options.expectPage).toBe('/quote-A');
      t.release(answer);
      await run.done;
      await t.ended();
      expect([
        t.state.filled.size,
        t.state.doneActions.size,
        t.state.layoutReadyTabs.size,
        t.page.captures,
      ]).toEqual([0, 0, 0, 0]);
      expect(t.said().map((p) => p.text)).toEqual(auto ? [] : [notice]);
      expect(t.state.reports.size).toBe(auto ? before : 1);
      expect(eventsOf(t.logged, 'fill_run')).toEqual([]);
    }
  // A follow-up that found its page gone shows the stop card of the one in front, when it is a stop.
  const t = await fillPanel({
    carrier: stepCarrier({ stopPages: { '/quote-B': 'The carrier declined this quote.' } }),
  });
  onTabRead(t, () => {
    put(t.state, { tab: { ...t.state.tab, url: QUOTE_B } });
    return QUOTE_B;
  });
  await startFill(t, true);
  await t.ended();
  expect(t.fills).toEqual([]);
  expect(JSON.stringify(t.state.cards.stop)).toContain('The carrier declined this quote.');
});

test('a follow-up fill lists its answers with their sources and groups, as the report does', async () => {
  const t = await fillPanel({
    record: recordOf({ applicant: { name: 'Avery Freight', owner1: 'Jordan Sample' } }),
    carrier: stepCarrier({
      rules: [
        {
          name: 'Owner',
          source: 'derived',
          value: (/** @type {{ applicant: { owner1: string } }} */ r) => r.applicant.owner1,
        },
        { name: 'Any auto', group: 'Symbols', source: 'standard', value: () => true },
        { name: 'Owned autos', group: 'Symbols', source: 'standard', value: () => false },
        { name: 'Plain', source: 'standard', value: () => 'x' },
      ],
    }),
  });
  put(t.state.intake, { agentEdited: ['applicant.owner1'] });
  const { answerSources, groupRows } = t.reportModel;
  const plan = [
    { id: 's1', from: ['applicant.owner1', 'applicant.name'] },
    { id: 'g1', group: 'Symbols', value: true },
    { id: 'g2', group: 'Symbols', value: false },
    { id: 'p1' },
  ];
  const { fromOf, groupOf, ticks, editedBy } = answerSources(plan);
  expect([[...fromOf.keys()], [...groupOf.keys()], [...ticks]]).toEqual([
    ['s1'],
    ['g1', 'g2'],
    ['g1'],
  ]);
  expect([
    editedBy('x.y', fromOf.get('s1')),
    editedBy('x.y'),
    editedBy('applicant.owner1'),
  ]).toEqual([true, false, true]);
  const rows = groupRows(
    [
      { label: 'Name', answer: true },
      { label: '1', group: 'Symbols', stepId: 'g1', answer: true, standard: true },
      { label: '2', group: 'Symbols', stepId: 'g2', answer: false, standard: true },
    ],
    ticks,
  );
  expect(JSON.parse(JSON.stringify(rows))).toEqual([
    { label: 'Name', answer: true },
    {
      label: 'Symbols',
      grouped: 'Symbols',
      ticked: ['1'],
      standard: true,
      answer: true,
      value: '1',
    },
  ]);

  // The report of the agent's fill, then a follow-up's answers at the end of its list, marked new: each says where it came from, and the boxes of one question are one row.
  /** @param {{ label: string, value: string, kind: string, fresh?: boolean, source: { tag: { text: string } | null } }} r */
  const saidOf = (r) => [r.label, r.value, r.kind, r.source.tag?.text ?? null, !!r.fresh];
  /** Every step of the plan answered, under these names. @param {string} note */
  const answers = (note) => () => {
    const steps = /** @type {{ id: string, name: string }[]} */ (
      /** @type {unknown} */ (t.fills.at(-1)?.plan)
    );
    const [owner, any, owned] = steps;
    const x = (
      /** @type {{ id: string, name: string }} */ step,
      /** @type {string} */ shown,
      extra = {},
    ) => ({
      key: `${note}-${step.name}`,
      label: `${step.name}${note}`,
      stepId: step.id,
      shown,
      ...extra,
    });
    return reportOf({
      fields: 3,
      filled: [
        x(owner, 'Jordan', { path: 'amwins.q1', source: 'derived' }),
        x(any, 'checked', { source: 'standard' }),
        x(owned, 'unchecked', { source: 'standard' }),
      ],
    });
  };
  t.page.answer = answers('');
  await t.fill.fillPage();
  const entry = t.state.reportFor;
  const first = [
    ['Owner', 'Jordan', 'edited', 'Your edit', false],
    ['Symbols', 'Any auto', 'standard', 'TNI standard', false],
  ];
  expect(entry.list.map(saidOf)).toEqual(first);
  t.page.answer = answers(' 2');
  await t.followUp();
  await t.ended();
  expect(t.fills.map((f) => f.how)).toEqual(['agent', 'follow-up']);
  expect(t.state.reportFor).toBe(entry);
  expect(entry.list.map(saidOf)).toEqual([
    ...first,
    ['Owner 2', 'Jordan', 'edited', 'Your edit', true],
    ['Symbols', 'Any auto 2', 'standard', 'TNI standard', true],
  ]);
  expect(entry.filled).toBe(4);
});

test('answerSource quotes the real intake fields for edited derived rows instead of synthetic carrier paths', async () => {
  const t = await fillPanel({
    record: recordOf({ applicant: { dot: '1234567' }, drivers: [{ dob: '04/29/1971' }] }),
  });
  const { fieldInfo } = await import('../../../src/product-parts.js');
  /** A row of the agent's edit, with where it came from. @param {Record<string, unknown>} row */
  const sourceOf = (row) =>
    t.fill.answerOf({ label: 'A question', answer: true, edited: true, ...row }).source;
  const derived = sourceOf({ path: 'amwins.q15', from: ['drivers[0].dob'], value: '04/29/1971' });
  // The row's Your edit tag says it: the open row doesn't again.
  expect([derived.title, derived.tag?.text]).toEqual([null, 'Your edit']);
  expect(derived.quote).toBe(`${fieldInfo('drivers[0].dob').label}: 04/29/1971`);
  expect(derived.quote).not.toMatch(/amwins\.q15|not on the intake/);
  expect(sourceOf({ path: 'applicant.dot', value: '1234567' }).quote).toBe(
    `${fieldInfo('applicant.dot').label}: 1234567`,
  );
  const synthetic = sourceOf({ path: 'amwins.q15', value: '04/29/1971' });
  expect(synthetic.quote).toBe(t.messages.SOURCE.answer('04/29/1971'));
  expect(synthetic.quote).not.toMatch(/amwins\.q15|not on the intake/);
});

test('Stop pressed before the kit is asked to fill means no fill at all', async () => {
  const t = await fillPanel({ carrier: advancing() });
  let stops = 0;
  onPause(t, () => {
    stops++;
    t.coordinator.stopFill();
  });
  await t.fill.fillPage();
  expect([stops, t.fills.length]).toEqual([1, 0]);
  expect(t.state.autoPaused).toBe(true);
  expect(t.said().map((p) => p.text)).toEqual([
    'You stopped the fill. Nothing was filled or clicked.',
  ]);
  expect(t.state.filling).toBe(false);
  // The fill's run id goes to the kit, so a Stop that reaches a frame first still counts.
  const u = await fillPanel({ carrier: advancing() });
  u.page.answer = () => filledReport();
  await u.fill.fillPage();
  expect(u.fills[0].options.run).toMatch(RUN_ID);
  expect(u.fills[0].options.run).toBe(eventsOf(u.logged, 'fill_run')[0].run);
});

test("an automatic fill held for the agent's check shows its report", async () => {
  for (const held of ['check', undefined]) {
    const t = await fillPanel({
      carrier: { id: 'progressive', advance: { text: 'Continue', pages: ['/quote-A'] } },
    });
    const before = t.reported();
    t.page.answer = () => filledReport({ held, protectedKeys: [] });
    await t.followUp();
    await t.ended();
    expect(t.fills.map((f) => f.how)).toEqual(['follow-up']);
    // Looks right is in the report, not behind a follow-up note.
    const shown = t.state.reportFor;
    if (held)
      expect([shown !== before, shown.held, shown.fields, t.state.dock.button]).toEqual([
        true,
        'check',
        1,
        'look-right',
      ]);
    else expect(shown).toBe(before);
  }
});

/** A quote tab's address for a page the carrier names in its query. @param {string} page */
const pageUrl = (page) => `https://carrier.test/quote?pageName=${page}`;

/**
 * The dock's word on a page the fill went through: its phase, its one button and the alternative
 * beside it, for a report (`entry`) of a page of the carrier's.
 * @param {Record<string, boolean>} [switches]
 */
async function continuePanel(switches = {}) {
  const listed = { name: 'Progressive', advance: { text: 'Continue', pages: ['Quote'] } };
  const t = await fillPanel({
    carrier: listed,
    url: pageUrl('Quote'),
    switches: { autoAdvance: true, checkBeforeContinue: false, autoFollowUps: true, ...switches },
  });
  /** @param {Record<string, unknown>} entry @param {Record<string, unknown>} [carrier] */
  const said = (entry, carrier = listed) => {
    const page = String(entry.page ?? 'Quote');
    put(t.state, {
      tab: { id: 7, url: pageUrl(page), carrier: { name: 'Progressive', ...carrier } },
    });
    const key = String(t.reportModel.currentReportKey());
    put(t.state, {
      reportFor: null,
      reports: new Map([
        [key, { key, tabId: 7, page, fields: 1, left: 0, waiting: 0, list: [], ...entry }],
      ]),
    });
    t.coordinator.renderDock();
    const d = t.state.dock;
    return {
      phase: d.phase,
      title: d.title,
      sub: d.sub,
      button: d.button ?? null,
      label: d.label ?? null,
      go: d.go ?? null,
      alt: d.alt ?? null,
      altLabel: d.altLabel ?? null,
    };
  };
  /** A filling switch turned in Settings. @param {Record<string, boolean>} patch */
  const turn = (patch) => put(t.state, { switches: { ...t.state.switches, ...patch } });
  return { ...t, said, turn };
}

test("Continue's word asks for Looks right while Continue waits for the agent's check", async () => {
  const { said, turn } = await continuePanel({ checkBeforeContinue: true });
  const held = said({ held: 'check' });
  expect([held.phase, held.title, held.button, held.label, held.alt]).toEqual([
    'check',
    'Look over the answers, then continue',
    'look-right',
    'Looks right, continue',
    null,
  ]);
  const changed = said({ held: 'changed' });
  expect([changed.phase, changed.title, changed.button]).toEqual([
    'check',
    'Check the answers again',
    'look-right',
  ]);
  // Items left: nothing to approve yet; the dock shows the next one, and says Looks right comes after.
  const left = said({ left: 2, filled: 5 });
  expect([left.phase, left.title, left.button, left.label]).toEqual([
    'needs',
    'Answer 2 questions',
    'dock-next',
    'Show the next one',
  ]);
  expect(left.sub).toBe('Then check the answers and click Looks right.');
  const settled = said({ settled: true });
  expect([settled.phase, settled.button, settled.label]).toEqual([
    'check',
    'look-right',
    'Looks right, continue',
  ]);
  // A page gone back to, or a report made again in a panel opened again, can be filled again.
  const advanced = said({ advanced: 'Continue', held: null });
  expect([
    advanced.phase,
    advanced.title,
    advanced.button,
    advanced.alt,
    advanced.altLabel,
  ]).toEqual(['done', 'Continue clicked', null, 'fill-again', 'Fill this page again']);
  expect(advanced.sub).toBe('Clicked “Continue” for you. Nothing is submitted or bound.');
  // Switch off, what was left settled by the agent: Continue, the same fill that replaces nothing as below.
  turn({ checkBeforeContinue: false });
  const off = said({ settled: true });
  expect([off.phase, off.title, off.button, off.label, off.go]).toEqual([
    'ready-continue',
    'Ready for Continue',
    'fill',
    'Continue',
    'continue',
  ]);
  // Nothing left and the page not moved on: the main button continues, replacing nothing.
  const nothing = said({});
  expect([
    nothing.phase,
    nothing.button,
    nothing.label,
    nothing.go,
    nothing.alt,
    nothing.altLabel,
  ]).toEqual([
    'ready-continue',
    'fill',
    'Continue',
    'continue',
    'fill-again',
    'Fill this page again',
  ]);
  // Where the panel's own Continue is next, it says once that nothing is bound or submitted.
  expect(nothing.sub).toBe('Nothing is bound or submitted.');
});

test("Continue's word offers Fill this page again wherever it may tell the agent to fill again", async () => {
  const { said, turn } = await continuePanel({ autoFollowUps: false });
  const needs = said({ left: 1, filled: 3 });
  expect([needs.phase, needs.title, needs.button, needs.alt, needs.altLabel]).toEqual([
    'needs',
    'Answer the last question',
    'dock-next',
    'fill-again',
    'Fill this page again',
  ]);
  expect(needs.sub).toBe('Then Fill this page again to continue.');
  // Only buttons left: the main button is the fill that clicks them in turn.
  const waiting = said({ waiting: 2, filled: 3 });
  expect([
    waiting.phase,
    waiting.title,
    waiting.button,
    waiting.label,
    waiting.go,
    waiting.alt,
    waiting.altLabel,
  ]).toEqual([
    'waiting',
    'Buttons left to click',
    'fill',
    'Continue',
    'continue',
    'fill-again',
    'Fill this page again',
  ]);
  expect(waiting.sub).toBe(
    'Continue clicks the ones it can in turn, and the page’s Continue once none is left.',
  );
  // Where the panel may not click Continue, the button only clicks the buttons.
  turn({ autoAdvance: false });
  const own = said({ waiting: 2, filled: 3 });
  expect([own.button, own.label, own.sub]).toEqual([
    'fill',
    'Click them for me',
    'Then click Continue yourself, and Fill this page on the next one.',
  ]);
  // With follow-ups on, the panel continues by itself; the alternative stays.
  turn({ autoAdvance: true, autoFollowUps: true });
  expect(said({ left: 1 }).sub).toBe('Then the panel continues to the next page.');
  expect(said({ waiting: 1 }).alt).toBe('fill-again');
});

test("Continue's word leaves Continue to the agent where the panel may not click it", async () => {
  const { said, turn, state } = await continuePanel();
  const except = { advance: { text: 'Continue', exceptPages: ['Quote'] } };
  const pageOff = said({}, except);
  expect([pageOff.phase, pageOff.button, pageOff.alt]).toEqual([
    'ready-continue',
    null,
    'fill-again',
  ]);
  expect(pageOff.sub).toBe('Click Continue on this page yourself.');
  expect(said({ left: 1 }, except).sub).toBe(
    'Then click Continue on this page yourself. Nothing is submitted or bound.',
  );
  // GEICO's Quote & Coverages: its Next is never clicked (advance `steps`).
  const geico = {
    layoutSteps: ['Vehicles', 'Quote & Coverages'],
    advance: { text: 'Next', steps: ['Vehicles'] },
  };
  state.tabSteps.set(7, 'Quote & Coverages');
  const off = said({}, geico);
  expect([off.phase, off.title, off.button, off.alt]).toEqual([
    'yours',
    'Moving on is yours',
    null,
    'fill-again',
  ]);
  expect(off.sub).toBe('Nothing here is clicked for you.');
  expect(said({ left: 2 }, geico).sub).toBe(
    'Then moving on is yours: nothing on this step is clicked for you.',
  );
  // Not even once all is settled.
  expect(said({ settled: true }, geico).button).toBe(null);
  state.tabSteps.set(7, 'Vehicles');
  expect(said({ settled: true }, geico).button).toBe('fill');
  // The setting off, or no advance pattern: the agent clicks Continue.
  turn({ autoAdvance: false });
  for (const carrier of [{ advance: { text: 'Continue' } }, {}]) {
    const own = said({ settled: true }, carrier);
    expect([own.phase, own.button, own.alt]).toEqual(['ready-continue', null, 'fill-again']);
    expect(own.sub).toBe('Click Continue, then fill the next page.');
    expect(said({ left: 1 }, carrier).sub).toBe(
      'Then click Continue yourself, and Fill this page on the next one.',
    );
  }
  // With "Let me look" on but the panel not clicking Continue, there is nothing to approve.
  turn({ checkBeforeContinue: true });
  expect(said({ held: null, settled: true }).button).toBe(null);
});

test("Continue's word on a page the carrier doesn't list: the agent clicks Continue", async () => {
  const { said, turn, state } = await continuePanel({ checkBeforeContinue: true });
  for (const entry of [
    { page: 'PaymentDetails' },
    { page: 'Quote', unlisted: true },
    { page: 'PaymentDetails', settled: true },
  ]) {
    const d = said(entry);
    expect([d.phase, d.title, d.button, d.alt], JSON.stringify(entry)).toEqual([
      'yours',
      'Click Continue yourself',
      null,
      'fill-again',
    ]);
    expect(d.sub).toBe('This page isn’t one the extension continues on.');
  }
  expect(said({ page: 'PaymentDetails', left: 1 }).sub).toBe(
    'Then click Continue yourself: this page isn’t one the extension continues on.',
  );
  // An advance that lists no page or step continues nowhere (advanceFor).
  expect(said({ settled: true }, { advance: { text: 'Continue' } }).title).toBe(
    'Click Continue yourself',
  );
  // A listed page is unchanged: Looks right with the hold on.
  expect(said({ settled: true }).button).toBe('look-right');
  // A one-address application's step the fill found unlisted (the panel's step lags on a heading it doesn't know): the same word.
  const steps = {
    layoutSteps: ['Drivers'],
    advance: { text: 'Save & Continue', steps: ['Drivers'] },
  };
  state.tabSteps.set(7, 'Drivers');
  expect(said({ unlisted: true }, steps).title).toBe('Click Continue yourself');
  expect(said({ settled: true }, steps).button).toBe('look-right');
  // The setting off: the agent's Continue as before, whatever the list.
  turn({ autoAdvance: false });
  expect(said({ page: 'PaymentDetails' }).sub).toBe('Click Continue, then fill the next page.');
});

/** What the agent's own defaults are stored as: JK's profile, with another UM limit than TNI's. */
const JK_DEFAULTS = {
  v: 1,
  active: 'p1',
  activeFor: 'JK',
  profiles: { p1: { name: 'JK', values: { umCsl: { value: 500_000 } } } },
};

/** The quote waits on whose defaults it takes: the agent has a profile, and hasn't answered for this quote. @param {FillPanel} t */
async function holdForDefaults(t) {
  const store = await import('../../../sidepanel/panel/agent-defaults/store.js');
  await t.chrome.api.storage.local.set({ settings: { agent: 'JK' }, agentDefaults: JK_DEFAULTS });
  await store.loadDefaults();
  expect(store.defaultsHold()).toBe(true);
  return store;
}

/** The quote on tab 7 was started for Texas; the intake says Florida. The card that says so, and its "Texas is right". @param {FillPanel} t */
function holdForState(t) {
  t.state.quoteStates.set(7, { carrier: 'amwins', code: 'TX', session: t.session.id });
  expect(t.coordinator.stateIssue()).toMatchObject({ picked: 'Texas', intake: 'Florida' });
  return {
    title: () => t.state.cards.state?.title ?? null,
    isRight: () =>
      t.state.cards.state.actions
        .find((/** @type {{ label: string }} */ a) => a.label === 'Texas is right')
        .onClick(),
  };
}
const florida = () => recordOf({ garaging: { state: 'FL' } });

/** The panel opened by the extension on a quote already under way: intake JK's client, a Progressive quote page in front, its kit answering. @param {{ storage?: Record<string, unknown> }} [options] */
async function openedOnQuote({ storage = {} } = {}) {
  const chrome = makeChrome();
  const url = 'https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=BusinessOwnerInfo';
  chrome.openTab({ id: 7, url, active: true });
  const { local, session } = chrome.api.storage;
  await local.set({ settings: { agent: 'JK', aiOn: false, autoPages: true }, ...storage });
  await session.set({
    intake: { ...intakeOf('intake-A'), fileName: 'intake.pdf', stats: { filled: 1 } },
    session: { id: 'quote-1', intakeId: 'intake-A' },
    quoteOwners: { owners: { 7: 'intake-A' } },
  });
  /** @type {Record<string, unknown>[]} */
  const fills = [];
  fakePage(chrome, () => [
    {
      frameId: 0,
      kit: {
        fill: (/** @type {unknown} */ _plan, /** @type {Record<string, unknown>} */ options) => {
          fills.push(options);
          return reportOf();
        },
      },
    },
  ]);
  /** @type {Record<string, unknown>[]} */
  const logged = [];
  const panel = await openPanel({
    chrome,
    loaded: ({ usageLog }) => {
      usageLog.onLogged((events) =>
        logged.push(...events.map((e) => /** @type {Record<string, unknown>} */ (e))),
      );
    },
  });
  return { ...panel, state: panel.core.state, fills, logged, url };
}
/** The button on the panel's page that says these words. @param {string} text */
const buttonSaying = (text) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) ??
  expect.fail(`no button "${text}"`);

test("the defaults hold opens the quote's question from the intake's checks, and holds Fill under it", async () => {
  const t = await fillPanel();
  await holdForDefaults(t);
  const held = (/** @type {string} */ view) => {
    put(t.state, { view });
    t.coordinator.renderDock();
    return t.state.dock;
  };
  const page = held('page');
  expect([page.phase, page.title, page.button, page.disabled]).toEqual([
    'hold',
    'Answer the question above',
    'fill',
    true,
  ]);
  const check = held('check');
  expect([check.phase, check.title, check.button, check.label, !!check.disabled]).toEqual([
    'hold',
    'Whose defaults does this quote take?',
    'dock-defaults',
    'Show the question',
    false,
  ]);
  // The dock's button opens the page's answers, where the card is.
  const opened = await openedOnQuote({ storage: { agentDefaults: JK_DEFAULTS } });
  opened.record.setView('check');
  await flush();
  control('dock-defaults').click();
  await flush();
  expect(opened.state.view).toBe('page');
  expect([control('page-view').closest('[hidden]'), control('defaults-note').textContent]).toEqual([
    null,
    expect.stringContaining("Fill this quote with JK's defaults?"),
  ]);
  expect(opened.state.dock.title).toBe('Answer the question above');
});

test('after a hold lifts, the page whose opening fill it held fills as on opening, once', async () => {
  /** A page of intake A whose opening fill the quote's state held, when `held`. */
  const heldPanel = async ({ held = true, switches = {} } = {}) => {
    const t = await fillPanel({ record: florida(), switches: { autoPages: true, ...switches } });
    const card = holdForState(t);
    if (held) await t.fill.fillPage({ auto: 'page' });
    if (held) expect(card.title()).toBe('This AmWINS quote is for Texas. The intake says Florida.');
    expect([t.fills.length, t.state.filling]).toEqual([0, false]);
    /** The hold lifts, and what waited on it goes on. */
    const lift = async () => {
      t.coordinator.dismissState();
      t.fill.resumeHeldFill();
      await flush();
    };
    return { ...t, card, lift, hows: () => t.fills.map((f) => f.how) };
  };
  const t = await heldPanel();
  expect(t.state.cards.state.actions[0]).toMatchObject({
    label: 'Texas is right',
    className: 'tinted',
  });
  t.card.isRight();
  await t.started(1);
  expect(t.hows()).toEqual(['page']);
  t.release(reportOf());
  await t.ended();
  // Once: not again, even with its report gone.
  t.coordinator.dropReports();
  t.fill.resumeHeldFill();
  await flush();
  expect(t.hows()).toEqual(['page']);

  // No fill waited on the hold, or only the agent's own: the page in front is not filled.
  const none = await heldPanel({ held: false });
  await none.fill.fillPage();
  expect(none.card.title()).not.toBe(null);
  none.card.isRight();
  await flush();
  expect(none.hows()).toEqual([]);
  // Held for another intake; another page in front; a page filled since keeps its answers; the switch off.
  const replaced = await heldPanel();
  put(replaced.state, { intake: intakeOf('intake-A', florida()) });
  await replaced.lift();
  expect(replaced.hows()).toEqual([]);
  const other = await heldPanel();
  put(other.state, { tab: { ...other.state.tab, url: QUOTE_B } });
  await other.lift();
  expect(other.hows()).toEqual([]);
  const filled = await heldPanel();
  filled.reported();
  await filled.lift();
  expect(filled.hows()).toEqual([]);
  const off = await heldPanel({ switches: { autoPages: false } });
  await off.lift();
  expect(off.hows()).toEqual([]);

  // Still held: kept for the hold to lift.
  const still = await heldPanel();
  still.fill.resumeHeldFill();
  await flush();
  expect(still.hows()).toEqual([]);
  await still.lift();
  expect(still.hows()).toEqual(['page']);
  // The defaults question holds it the same way, beside the state or alone.
  const both = await heldPanel();
  const store = await holdForDefaults(both);
  await both.lift();
  expect(both.hows()).toEqual([]);
  await store.answerDefaults('tni');
  both.fill.resumeHeldFill();
  await flush();
  expect(both.hows()).toEqual(['page']);
  const alone = await fillPanel({ switches: { autoPages: true } });
  const question = await holdForDefaults(alone);
  await alone.fill.fillPage({ auto: 'page' });
  await question.answerDefaults('tni');
  expect(alone.fills).toEqual([]);
  alone.fill.resumeHeldFill();
  await flush();
  expect(alone.fills.map((f) => f.how)).toEqual(['page']);

  // The dock's Fill anyway fills the page as the agent's: letting the state go fills nothing by itself.
  const anyway = await heldPanel();
  anyway.coordinator.dismissState();
  await flush();
  expect([anyway.hows(), anyway.coordinator.stateIssue()]).toEqual([[], null]);
});

test('after a hold lifts, the page whose opening fill it held fills as on opening, once (part 2)', async () => {
  // A hold that lifts while something goes in: kept, and the page filled once that ends, whatever went in.
  for (const going of ['a fill', 'an automatic fill', 'a pick from a row', 'an AI answer']) {
    const carrier = stepCarrier();
    const t = await fillPanel({ carrier, record: florida(), switches: { autoPages: true } });
    /** The page's answer to what goes in first, let go by the test. */
    const entry = gate();
    let begun = 0;
    const question = {
      key: 'choice',
      label: 'Choice',
      kind: 'radio',
      controlKind: 'radio',
      options: ['Yes', 'No'],
      current: '',
    };
    t.kit.answerEdits = (/** @type {string} */ command) => {
      if (command !== 'begin') return [];
      begun++;
      return entry.promise;
    };
    t.kit.decisionSnapshot = () => JSON.stringify(['/quote-A', []]);
    /** The page's opening fill, held by its quote's state. */
    const hold = async () => {
      const card = holdForState(t);
      await t.fill.fillPage({ auto: 'page' });
      expect(card.title(), going).not.toBe(null);
      return card;
    };
    let card;
    if (going === 'a fill' || going === 'an automatic fill') {
      // It runs on another tab (8) of this client's, whose quote nothing holds; then tab 7 is in front.
      moveTo(t);
      t.state.quoteOwners.set(8, 'intake-A');
      await startFill(t, going === 'an automatic fill');
      await t.started(1);
      moveTo(t, 7, QUOTE_A);
      card = await hold();
    } else if (going === 'a pick from a row') {
      card = await hold();
      const rec = t.reportRows.needRecord(question, carrier, '/quote-A');
      t.fill.rowActs.pickRow(rec, 'No', { tabId: 7, page: '/quote-A', carrier });
    } else {
      card = await hold();
      await startAiAnswer(t, question);
    }
    await flush(20);
    expect([begun, t.state.filling, t.state.fillingKind], going).toEqual([
      /fill/.test(going) ? 0 : 1,
      true,
      { 'a pick from a row': 'pick', 'an AI answer': 'ai' }[going] ?? 'fill',
    ]);
    const before = t.fills.length;
    card.isRight();
    await flush();
    expect(t.fills.length, going).toBe(before);
    if (/fill/.test(going)) t.release(reportOf());
    else entry.release([]);
    await t.started(before + 1);
    await flush();
    expect(
      t.fills.slice(before).map((f) => [f.how, f.tabId]),
      going,
    ).toEqual([['page', 7]]);
  }
});

/**
 * The AI putting in its answer to a question left on the page (its pick kept from before, so nothing
 * is asked of the network), as after a fill.
 * @param {FillPanel} t @param {{ key: string, label: string, controlKind: string, options: string[], current: string }} question
 */
async function startAiAnswer(t, question) {
  const { assistContextKey, collectItems } = await import('../../../src/ai/common.js');
  const { DEFAULT_MODEL } = await import('../../../src/ai/luna.js');
  const { PROVIDERS } = await import('../../../src/ai/providers.js');
  await t.usageLog.saveSettings({ lunaAuto: true, lunaKey: 'test-key' });
  const { core, state } = t;
  const frames = [frameOf(reportOf({ unknown: [question] }))];
  const pick = { ...question, choice: 'No', autoOk: true, applyable: true, tip: '', checks: [] };
  for (const item of collectItems(frames).items) {
    state.aiCache.set(
      core.aiCacheSignature({
        tabId: 7,
        page: '/quote-A',
        model: DEFAULT_MODEL,
        policy: PROVIDERS.luna.policy,
        contextHash: core.aiFingerprint(
          assistContextKey(state.intake.record, state.active, 'amwins'),
        ),
        itemHash: core.aiItemFingerprint(item),
        quoteHash: core.aiFingerprint(QUOTE_A),
      }),
      pick,
    );
  }
  t.assistant.runAssist(frames, { tabId: 7, page: '/quote-A', carrier: t.carrier });
}

test('after a hold lifts, the page whose opening fill it held fills as on opening, once (part 3)', async () => {
  // In the panel as it opens: the agent's answer to the quote's question is logged and fills the page it held.
  for (const how of ['answered', 'hidden']) {
    const t = await openedOnQuote({ storage: { agentDefaults: JK_DEFAULTS } });
    await t.fill.fillPage({ auto: 'page' });
    expect([t.fills.length, t.state.dock.title], how).toEqual([0, 'Answer the question above']);
    t.record.setView('page');
    await flush();
    t.logged.length = 0;
    if (how === 'answered') buttonSaying("Use TNI's").click();
    // Or the developer hides the feature in this copy: the hold lifts too.
    else control('defaults-shown').click();
    await flush(30);
    expect(
      t.fills.map((o) => o.expectPage),
      how,
    ).toEqual(['BusinessOwnerInfo']);
    const settings = eventsOf(t.logged, 'agent_settings').map((e) => [
      e.reason,
      e.changed,
      e.defaults,
    ]);
    expect(settings).toEqual(how === 'answered' ? [['changed', 'defaults', []]] : []);
  }
});
