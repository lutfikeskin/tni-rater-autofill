// Replaces test/sidepanel-safety.test.mjs lines 13515–14698: settled text edits at the panel's
// boundaries, fill-time premiums, page edits holding Continue, and the recorder's injection.
import { afterEach, expect, onTestFinished, test, vi } from 'vitest';
import { amwins } from '../../../src/carriers/amwins.js';
import { geico } from '../../../src/carriers/geico.js';
import { geicoPa } from '../../../src/carriers/geico-pa.js';
import { progressive } from '../../../src/carriers/progressive.js';
import { PREMIUM_EVENT, readPremium } from '../../../src/premium.js';
import { LOG_KEY } from '../../../src/usage.js';
import { makeChrome } from './chrome-fake.js';
import { eventsOf, put } from './harness.js';
import {
  AMWINS_APP,
  AMWINS_PAGE,
  GEICO_QUOTE,
  asCarrier,
  bootPanel,
  closePanels,
  emptyRecord,
  fakeClock,
  later,
  message,
  panelWithReport,
  pdfFile,
  progressiveAt,
  raterPage,
  settingsBoxes,
  settle,
  textPanel,
  until,
} from './safety-10-helpers.js';

/** @typedef {import('./safety-10-helpers.js').LoggedEvent} LoggedEvent */

afterEach(closePanels);

/** The trace's stop, as the panel tells the recorded tab. @param {unknown} msg */
const isTraceStop = (msg) => JSON.stringify(msg) === JSON.stringify({ ra: 'trace', cmd: 'stop' });

test('session boundaries (loadFile, clearClient, newQuote) and copyUsage keep pending edits under their original session', async () => {
  vi.stubGlobal('pdfjsWorker', await import('../../../lib/pdf.worker.min.mjs'));
  const chrome = makeChrome();
  const t = await textPanel({ chrome });
  const { state, logged, type, devRecording, intake, pdfView, usageLog } = t;
  raterPage(chrome);
  settingsBoxes();
  /** The log, as [type, key, session]. */
  const said = () => logged.map((e) => [e.type, e.key ?? null, e.session]);
  const stops = () =>
    chrome.callsTo('tabs.sendMessage').filter(([, msg]) => isTraceStop(msg)).length;
  /** The usage events a recording kept. @param {{ events: () => Promise<object[]> }} store */
  const kept = async (store) =>
    (await store.events())
      .map(
        (e) =>
          /** @type {{ kind: string, t: number, event: Record<string, unknown> }} */ (
            /** @type {unknown} */ (e)
          ),
      )
      .filter((e) => e.kind === 'usage');

  // 1. loadFile: the pending edit, and a tick that arrives while the recording stops, both log under
  //    the first client's session, before the next one's begins.
  await devRecording.startRecording();
  const rec = state.recording;
  expect(rec?.store.manifest.session).toBe('sess-1');
  const typedAt = Date.now();
  type('box1', '', 'old client');
  await later(1000);
  expect(said()).toEqual([]);
  // The late tick: the recorder's, as the panel waits for the trace to stop.
  chrome.answer.tabMessage = (_id, msg) => {
    if (isTraceStop(msg)) type('box2', '', 'during stop wait');
  };
  const stopped = stops();
  const loading = intake.loadFile(pdfFile('sample-intake-2026-10.pdf'));
  await until(() => stops() > stopped, 'the recording stops');
  await later(600);
  await until(() => said().some(([what]) => what === 'intake_loaded'), 'the next intake loads');
  await loading;
  await settle();
  chrome.answer.tabMessage = () => undefined;
  const second = usageLog.currentSession();
  expect(second?.id).not.toBe('sess-1');
  expect(said().slice(0, 4)).toEqual([
    ['field_change', 'box1', 'sess-1'],
    ['intake_closed', null, 'sess-1'],
    ['field_change', 'box2', 'sess-1'],
    ['intake_loaded', null, second?.id],
  ]);
  // What loading logs after it (settings, the client's profile) is the new session's, and no edit is.
  expect(
    logged.slice(4).filter((e) => e.session !== second?.id || e.type === 'field_change'),
  ).toEqual([]);
  // The recording kept the first session's events until it stopped, never the next one's.
  const recorded = await kept(rec.store);
  expect(recorded.map((e) => e.event.type)).toEqual(['field_change', 'intake_closed']);
  // On its timeline, an edit is when it was typed, not when it was logged.
  expect(recorded[0].t).toBe(typedAt);
  expect(recorded[0].t).toBe(Date.parse(String(logged[0].t)));
  expect(recorded[1].t).toBe(typedAt + 1000);

  // 2. clearClient: the pending edit is logged under the session it closes.
  logged.length = 0;
  type('box3', '', 'before clear');
  expect(said()).toEqual([]);
  await pdfView.clearClient();
  expect(said()).toEqual([
    ['field_change', 'box3', second?.id],
    ['intake_closed', null, second?.id],
  ]);
  expect(usageLog.currentSession()).toBe(null);

  // 3. newQuote: the pending edit is logged under the quote it was made in, before anything else.
  await intake.loadFile(pdfFile('sample-intake-2026-10.pdf'));
  await settle();
  const third = usageLog.currentSession();
  logged.length = 0;
  type('box4', '', 'before newQuote');
  expect(said()).toEqual([]);
  await pdfView.newQuote();
  expect(said()[0]).toEqual(['field_change', 'box4', third?.id]);
  expect(said()[1]).toEqual(['intake_closed', null, third?.id]);
  expect(usageLog.currentSession()?.id).not.toBe(third?.id);
  await settle();

  // A recording keeps the events of its own session only: by the session an event names (none, named
  // as none, is no session's), else the one logged under.
  usageLog.restoreSession({ id: 'sess-A', intakeId: 'int-A', keySalt: 'salt-A' });
  await devRecording.startRecording();
  const second2 = state.recording;
  usageLog.log({
    type: 'field_change',
    session: null,
    t: '2026-11-19T12:00:04.000Z',
    key: 'explicitNull',
  });
  usageLog.restoreSession({ id: 'sess-B', intakeId: 'int-B', keySalt: 'salt-B' });
  usageLog.log({
    type: 'field_change',
    session: 'sess-A',
    t: '2026-11-19T12:00:05.000Z',
    key: 'fromA',
  });
  usageLog.log({
    type: 'field_change',
    session: 'sess-B',
    t: '2026-11-19T12:00:06.000Z',
    key: 'fromB',
  });
  expect((await kept(second2.store)).map((e) => [e.event.key, e.t])).toEqual([
    ['fromA', Date.parse('2026-11-19T12:00:05.000Z')],
  ]);
});

test('giveWay awaits pending text flush writes both before handOver and for late ticks arriving during handOver before closeSelf', async () => {
  const chrome = makeChrome();
  const t = await textPanel({ chrome });
  /** @type {string[]} */
  const order = [];
  // The log's writes to this computer, each held until the test lets it finish.
  /** @type {(() => void)[]} */
  const writes = [];
  const { local } = chrome.api.storage;
  const set = local.set.bind(local);
  local.set = async (items) => {
    if (LOG_KEY in items) {
      const n = writes.length + 1;
      await new Promise((resolve) => {
        writes.push(() => {
          order.push(`writeDone:${n}`);
          resolve(undefined);
        });
      });
    }
    return set(items);
  };
  let late = false;
  chrome.answer.runtimeMessage = (msg) => {
    if (/** @type {{ event?: string }} */ (msg).event !== 'handoff') return;
    order.push('handOver');
    if (!late) {
      late = true;
      t.type('lateBox', '', 'typed during handOver');
    }
  };
  const { close } = chrome.api.sidePanel;
  chrome.api.sidePanel.close = async (options) => {
    order.push('closeSelf');
    return close(options);
  };

  t.type('closingBox', '', 'final words');
  expect(t.logged).toEqual([]);
  // A newer copy of the panel, in its own window, says it opened.
  t.window.onPanelMessage(
    message({
      ra: 'panel',
      event: 'opened',
      id: 'newer-panel',
      at: Date.now() + 1000,
      popped: true,
    }),
  );
  await settle();
  expect(order, 'handing over and closing wait for the first write').toEqual([]);
  expect(t.logged.map((e) => e.key)).toEqual(['closingBox']);
  expect(writes.length).toBe(1);
  writes[0]();
  await settle();
  expect(order, "closing waits for the late tick's write").toEqual(['writeDone:1', 'handOver']);
  expect(t.logged.map((e) => e.key)).toEqual(['closingBox', 'lateBox']);
  expect(writes.length).toBe(2);
  writes[1]();
  await settle();
  expect(order, 'both writes finish before the panel closes').toEqual([
    'writeDone:1',
    'handOver',
    'writeDone:2',
    'closeSelf',
  ]);
});

test('GEICO unit forms split repeating keys across forms while ignoring blank transitions, and mismatched session logs text immediately uncoalesced', async () => {
  const step = 'Drivers & Incidents';
  const { state, logged, type, send } = await textPanel({ carrier: geico, url: GEICO_QUOTE, step });
  const first = (
    /** @type {string} */ before,
    /** @type {string} */ after,
    /** @type {string} */ id,
    /** @type {boolean} */ blank,
  ) =>
    type('ref:GiveFirstName', before, after, {
      page: '/quote',
      step,
      forms: [{ list: 'drivers', id, blank }],
    });
  // The same unit form (blank, then not) coalesces.
  first('', 'Jo', 'drv-1', true);
  first('Jo', 'Jordan', 'drv-1', false);
  expect(logged.length, 'same GEICO unit form coalesces even when blank flips').toBe(0);
  // Another unit's form on the same step, with the same key, splits at once.
  first('', 'Alex', 'drv-2', false);
  expect(
    logged.map((e) => [e.type, e.key]),
    'switching GEICO unit form flushes the first driver form',
  ).toEqual([['field_change', 'ref:GiveFirstName']]);
  await later(4000);
  expect(
    logged.map((e) => [e.type, e.key]),
    'second driver form logs its own event',
  ).toEqual([
    ['field_change', 'ref:GiveFirstName'],
    ['field_change', 'ref:GiveFirstName'],
  ]);

  // The stored intake and session don't match (a reopened panel, or loadFile mid-swap): typed edits
  // are never dropped and never coalesced across the mismatch; each is logged at once.
  logged.length = 0;
  put(state, { intake: { ...state.intake, intakeId: 'int-2' } });
  const lastName = (/** @type {string} */ before, /** @type {string} */ after) => ({
    key: 'ref:GiveLastName',
    label: 'Last Name',
    kind: 'text',
    before,
    after,
    agent: true,
  });
  send({ event: 'field_changes', page: '/quote', step, changes: [lastName('', 'Av')] });
  send({
    event: 'field_changes',
    page: '/quote',
    step,
    changes: [
      lastName('Av', 'Avery'),
      {
        key: 'ref:MaritalStatus',
        label: 'Marital Status',
        kind: 'select',
        before: '',
        after: 'Single',
        agent: true,
      },
    ],
  });
  expect(logged.map((e) => [e.key, e.kind, e.change ?? null, e.to ?? null])).toEqual([
    ['ref:GiveLastName', 'text', 'entered', null],
    ['ref:GiveLastName', 'text', 'edited', null],
    ['ref:MaritalStatus', 'select', null, 'Single'],
  ]);
});

test('wire() connects tabs.onRemoved, pagehide and visibilitychange to flushPendingTextChanges, and step_shown flushes directly in onRecorderMessage', async () => {
  // 1. step_shown through onRecorderMessage alone (no noteStep before it) flushes the pending edit.
  const t = await textPanel();
  t.type('stepBox', '', 'before step_shown');
  expect(t.logged.length).toBe(0);
  t.send({ event: 'step_shown', page: AMWINS_PAGE, step: 'Drivers' });
  expect(t.logged.map((e) => [e.type, e.key, e.step])).toEqual([
    ['field_change', 'stepBox', 'Insured Info'],
  ]);
  await closePanels();

  // 2. The panel's page script (wire) listens for the tab closing, the page going and the page hidden.
  const { chrome, logged } = await bootPanel();
  /** The agent types in the quote's tab, as Chrome hands the recorder's message to the panel. @param {string} key */
  const type = (key) => {
    logged.length = 0;
    chrome.events.runtime.onMessage.fire(
      message({
        ra: 'usage',
        event: 'field_changes',
        page: AMWINS_PAGE,
        changes: [{ key, label: 'Notes', kind: 'text', before: '', after: 'typed', agent: true }],
      }),
      { tab: { id: 1 }, frameId: 0 },
      () => {},
    );
    expect(logged).toEqual([]);
  };
  const flushed = () => logged.map((e) => [e.type, e.key]);
  let visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  onTestFinished(() => {
    Reflect.deleteProperty(document, 'visibilityState');
  });

  type('hiddenBox');
  document.dispatchEvent(new Event('visibilitychange'));
  expect(flushed(), 'still visible: the edit waits').toEqual([]);
  visibility = 'hidden';
  document.dispatchEvent(new Event('visibilitychange'));
  expect(flushed()).toEqual([['field_change', 'hiddenBox']]);

  type('leavingBox');
  window.dispatchEvent(new Event('pagehide'));
  expect(flushed()).toEqual([['field_change', 'leavingBox']]);

  type('closedBox');
  chrome.events.tabs.onRemoved.fire(42, {});
  expect(flushed(), "another tab closed: this one's edit waits").toEqual([]);
  chrome.events.tabs.onRemoved.fire(1, {});
  expect(flushed()).toEqual([['field_change', 'closedBox']]);
});

test('real flush paths (page_view, noteStep, fillPage, pickUnit, refreshTab, tabs.onRemoved, agent_click, recording stop), no-op drop and practice suppression', async () => {
  const chrome = makeChrome();
  const t = await textPanel({ chrome });
  const { state, logged, type, send } = t;
  const page = raterPage(chrome);
  settingsBoxes();

  // 1. page_view: the edit is logged on the old page, before the page_view.
  type('boxA', '', 'hello', { page: 'PageA' });
  expect(logged).toEqual([]);
  send({ event: 'page_view', page: 'PageB', from: 'PageA', fields: 5 });
  expect(logged.map((e) => [e.type, e.page, e.step ?? null])).toEqual([
    ['field_change', 'PageA', 'Insured Info'],
    ['page_view', 'PageB', null],
  ]);
  logged.length = 0;

  // 2. noteStep: logged under the old step.
  state.tabSteps.set(1, 'Insured Info');
  type('boxB', '', 'step one');
  expect(logged).toEqual([]);
  t.pdfView.noteStep(
    message({ ra: 'usage', event: 'step_shown', page: AMWINS_PAGE, step: 'Drivers' }),
    { tab: { id: 1 } },
  );
  expect(logged.map((e) => [e.key, e.step])).toEqual([['boxB', 'Insured Info']]);
  expect(state.tabSteps.get(1)).toBe('Drivers');
  logged.length = 0;

  // 3. agent_click: logged before the click.
  type('boxClick', '', 'typed', { step: 'Drivers' });
  send({ event: 'agent_click', page: AMWINS_PAGE, step: 'Drivers', text: 'Continue' });
  expect(logged.map((e) => e.type)).toEqual(['field_change', 'agent_click']);
  logged.length = 0;

  // 4. pickUnit: logged under the unit the page was about, before the panel moves to the next one
  //    (Progressive's Add Vehicle: one page for every vehicle).
  const amwinsTab = { ...state.tab };
  put(state, {
    tab: { id: 1, url: progressiveAt('AddVehicle'), carrier: progressive },
    active: { drivers: 0, vehicles: 0, trailers: 0 },
  });
  type('vehNote', '', 'unit 0', { page: 'AddVehicle', step: null });
  expect(logged).toEqual([]);
  await t.record.pickUnit('vehicles', 1);
  expect(logged.map((e) => [e.key, e.view])).toEqual([['vehNote', 't1:v0']]);
  expect(state.active.vehicles).toBe(1);
  put(state, { tab: amwinsTab });
  logged.length = 0;

  // 5. fillPage: logged before the page is filled.
  type('boxFill', '', 'before fill', { step: 'Drivers' });
  expect(logged).toEqual([]);
  let before = /** @type {unknown[]} */ ([]);
  const { fillReport } = page;
  page.fillReport = () => {
    before = logged.map((e) => [e.type, e.key]);
    return fillReport();
  };
  await t.fill.fillPage();
  expect(page.fills.length).toBe(1);
  expect(before).toEqual([['field_change', 'boxFill']]);
  await settle();
  logged.length = 0;

  // 6. Another tab closing leaves tab 1's edit pending; the panel moving to tab 2 logs it, as tab 1's.
  type('boxTab', '', 'on tab 1', { step: 'Drivers' });
  t.usage.flushPendingTextChanges(99);
  expect(logged.length, 'removing another tab does not flush tab 1').toBe(0);
  state.autoPages.clear();
  state.filled.clear();
  put(chrome.tabs.get(1) ?? {}, { active: false });
  chrome.openTab({ id: 2, url: AMWINS_APP, active: true });
  await t.tab.refreshTab();
  expect(state.tab?.id).toBe(2);
  expect(
    logged.filter((e) => e.type === 'field_change').map((e) => [e.key, e.view]),
    'refreshTab to tab 2 flushes tab 1',
  ).toEqual([['boxTab', 't1']]);

  // 7. stopRecording: the edit, coalesced, is in the recording's timeline before it stops.
  put(chrome.tabs.get(2) ?? {}, { active: false });
  put(chrome.tabs.get(1) ?? {}, { active: true });
  await t.tab.refreshTab();
  expect(state.tab?.id).toBe(1);
  await t.devRecording.startRecording();
  const { store } = state.recording;
  type('recBox', '', 'part 1');
  type('recBox', 'part 1', 'part 1 + 2');
  const stopping = t.devRecording.stopRecording();
  await settle();
  await later(600);
  await stopping;
  const kept = (await store.events())
    .map((/** @type {{ kind: string, event?: LoggedEvent }} */ e) => e)
    .filter((e) => e.kind === 'usage');
  expect(kept.map((e) => [e.event?.type, e.event?.key])).toEqual([['field_change', 'recBox']]);

  // 8. Typed and taken back to the starting value: no event.
  logged.length = 0;
  type('undo', 'same', 'sameX');
  type('undo', 'sameX', 'same');
  await later(4000);
  expect(eventsOf(logged, 'field_change'), 'no-op settled edit is dropped').toEqual([]);
  await closePanels();

  // 9. A practice page logs nothing, and the agent's edit there is still theirs.
  const p = await textPanel({
    carrier: asCarrier({ id: 'test', name: 'Test', practice: true }),
    url: 'https://practice.test/quote',
    step: null,
  });
  p.type('txt', '', 'abc', { page: '/quote', step: null });
  await later(4000);
  expect(p.logged, 'practice carrier logs nothing').toEqual([]);
  expect(
    p.state.agentKeys.get('/quote')?.has('txt'),
    'practice carrier still protects agent key',
  ).toBe(true);
});

const freightRecord = () =>
  emptyRecord({ garaging: { state: 'FL' }, operations: { businessClass: 'Freight Hauler' } });

/** @typedef {import('../../../types.js').FillReport} FillReport */
/** @typedef {import('../../../types.js').CarrierConfig} CarrierConfig */

/** A report as the kit gives it, for the panel's typed calls. @param {object} report */
const asReport = (report) => /** @type {FillReport} */ (/** @type {unknown} */ (report));

// Issues #584, #585: quote_premium is logged when a fill sees a current premium on a premium page,
// even when the fill navigates or opens a new tab before captureLayout can read the page, while
// sharing premiumsSeen dedupe with captureLayout and respecting stale, stop-step and practice guards.
test('fill-time quote_premium logs once across navigation/tab switch, deduplicates with captureLayout, and respects guards (#584, #585)', async () => {
  const { core, coordinator, usageLog, chrome } = await panelWithReport();
  const quoteOwner = await import('../../../sidepanel/panel/quote-owner.js');
  const page = raterPage(chrome);
  const { state } = core;
  usageLog.restoreSession({ id: 'sess-p1', intakeId: 'int-p1', keySalt: 'salt' });
  put(state, {
    intake: { intakeId: 'int-p1', record: freightRecord(), warnings: [], done: [] },
    viewTabs: new Map([[7, 1]]),
  });
  state.tab = { id: 7, url: progressiveAt('CoveragesRates'), carrier: progressive };
  // The quote tabs below are this intake's (a fill with it went through there), all but tab 12.
  for (const id of [7, 8, 9]) quoteOwner.bindQuoteTab(id, 'int-p1');
  /** @type {object[]} */
  const logged = [];
  usageLog.onLogged((events) => {
    logged.push(...events);
  });
  const premiums = () => eventsOf(logged, PREMIUM_EVENT);
  const layouts = () => eventsOf(logged, 'page_layout');
  const logFill = (
    /** @type {ReturnType<typeof coordinator.fillContext>} */ ctx,
    /** @type {object} */ report,
  ) => {
    coordinator.logFill(ctx, [asReport(report)], [{ frameId: 0, result: report }], Date.now());
  };

  // 1. Progressive: the fill recalculates and clicks billPlan, so the tab moves to ChangePaymentPlan
  //    before captureLayout.
  const progCtx = coordinator.fillContext({
    tabId: 7,
    carrier: progressive,
    page: 'CoveragesRates',
    tabUrl: progressiveAt('CoveragesRates'),
  });
  const progReport = {
    fields: 1,
    filled: [],
    kept: [],
    failed: [],
    noData: [],
    leftRequired: [],
    unknown: [],
    blockers: [],
    actions: [
      { id: 'recalculate', text: 'Recalculate' },
      { id: 'billPlan', text: 'View bill plan options' },
    ],
    navigatedTo: 'ChangePaymentPlan',
    premium: readPremium('Total premium amount $12,815.00 per year'),
  };
  state.tab.url = progressiveAt('ChangePaymentPlan');
  page.top.page = 'ChangePaymentPlan';
  logFill(progCtx, progReport);
  await coordinator.recordLayout('CoveragesRates');
  expect(premiums()).toHaveLength(1);
  expect({ ...premiums()[0] }).toStrictEqual({
    type: PREMIUM_EVENT,
    carrier: 'progressive',
    page: 'CoveragesRates',
    view: 't1',
    total: 12815,
    termMonths: 12,
    dueToday: null,
    payments: null,
    payment: null,
  });

  // 2. A later layout capture back on CoveragesRates reads the exact same premium: not logged twice.
  state.tab.url = progressiveAt('CoveragesRates');
  page.top.page = 'CoveragesRates';
  page.text = 'Total premium amount $12,815.00 per year';
  await coordinator.recordLayout('CoveragesRates');
  await settle();
  // The capture went through and read the page's premium (so the dedupe is what kept it out).
  expect([layouts().length, page.reads]).toEqual([1, 1]);
  expect(premiums()).toHaveLength(1);

  // 3. Stale page (no report.premium, stale text in captureLayout): logs nothing new.
  const staleReport = {
    fields: 1,
    filled: [],
    kept: [],
    failed: [],
    noData: [],
    leftRequired: [],
    unknown: [],
    blockers: [],
    actions: [],
  };
  page.text = 'Total premium amount **** per year\nPlease recalculate';
  logFill(progCtx, staleReport);
  await coordinator.recordLayout('CoveragesRates');
  await settle();
  expect(page.reads).toBe(2);
  expect(premiums()).toHaveLength(1);

  // 4. A changed premium before Print (EFT discount) logs a second quote_premium.
  const eftReport = {
    ...progReport,
    actions: [{ id: 'print', text: 'Print, Email, Fax' }],
    navigatedTo: 'PrintEmailFax',
    premium: readPremium('Total premium amount $12,500.00 per year including EFT'),
  };
  state.tab.url = progressiveAt('PrintEmailFax');
  logFill(progCtx, eftReport);
  expect(premiums().map((e) => e.total)).toEqual([12815, 12500]);

  // 5. A practice carrier, and a recon or other carrier without premiumPages, log nothing.
  const practiceCarrier = { ...progressive, practice: true };
  const reconCarrier = asCarrier({ id: 'recon', name: 'Recon', rules: [] });
  const pracCtx = coordinator.fillContext({
    tabId: 7,
    carrier: practiceCarrier,
    page: 'CoveragesRates',
    tabUrl: progressiveAt('CoveragesRates'),
  });
  const reconCtx = coordinator.fillContext({
    tabId: 7,
    carrier: reconCarrier,
    page: 'CoveragesRates',
    tabUrl: progressiveAt('CoveragesRates'),
  });
  const amwinsCtx = coordinator.fillContext({
    tabId: 7,
    carrier: amwins,
    page: AMWINS_PAGE,
    tabUrl: AMWINS_APP,
  });
  for (const c of [pracCtx, reconCtx, amwinsCtx])
    logFill(c, {
      ...progReport,
      premium: { total: 9999, termMonths: 12, dueToday: null, payments: null, payment: null },
    });
  expect(premiums()).toHaveLength(2);

  // 6. GEICO on Quote & Coverages: Print Quote Proposal opens /PrintQuote in a new tab (state.tab
  //    changes), so captureLayout never runs there, yet the fill logs quote_premium with its step; a
  //    later layout capture deduplicates; a stop step logs nothing.
  state.tab = { id: 8, url: GEICO_QUOTE, carrier: geico };
  const geicoCtx = coordinator.fillContext({
    tabId: 8,
    carrier: geico,
    page: '/quote',
    tabUrl: GEICO_QUOTE,
  });
  const geicoText =
    '12 Month Total Premium: $101,287.00\nDue Today $16,908.71\n10 Additional Payments of $8,437.83';
  const geicoReport = {
    fields: 2,
    filled: [],
    kept: [],
    failed: [],
    noData: [],
    leftRequired: [],
    unknown: [],
    blockers: [],
    stepKey: 'Quote & Coverages',
    actions: [
      { id: 'recalculate', text: 'Recalculate' },
      { id: 'printProposal', text: 'Print Quote Proposal' },
    ],
    premium: readPremium(geicoText),
  };
  // The new tab /PrintQuote took focus before the fill returned.
  state.tab = { id: 9, url: 'https://sales.geico.com/PrintQuote', carrier: geico };
  logFill(geicoCtx, geicoReport);
  expect(premiums()).toHaveLength(3);
  // Tab 8 is the quote's second tab (the old harness's view was a stub's 't1').
  expect({ ...premiums()[2] }).toStrictEqual({
    type: PREMIUM_EVENT,
    carrier: 'geico',
    page: '/quote',
    view: 't2',
    step: 'Quote & Coverages',
    total: 101287,
    termMonths: 12,
    dueToday: 16908.71,
    payments: 10,
    payment: 8437.83,
  });
  // Back on Quote & Coverages: the layout capture reads the same premium and logs no duplicate.
  state.tab = { id: 8, url: GEICO_QUOTE, carrier: geico };
  put(page.top, { page: '/quote', step: 'Quote & Coverages', title: 'Quote & Coverages' });
  page.text = geicoText;
  await coordinator.recordLayout('/quote');
  await settle();
  expect(page.reads).toBe(3);
  expect(premiums()).toHaveLength(3);
  // A stop step logs nothing even if a report somehow carried a premium (both when stepKey is the
  // stop step and when stepKey stayed 'Quote & Coverages' while stopStep is 'Final Quote Details').
  logFill(geicoCtx, {
    ...geicoReport,
    stepKey: 'Final Quote Details',
    premium: { total: 55555, termMonths: 12, dueToday: null, payments: null, payment: null },
  });
  logFill(geicoCtx, {
    ...geicoReport,
    stepKey: 'Quote & Coverages',
    stopStep: 'Final Quote Details',
    premium: { total: 66666, termMonths: 12, dueToday: null, payments: null, payment: null },
  });
  expect(premiums()).toHaveLength(3);

  // 6b. A quote not shown to be this intake's (opened from GEICO's list: another client's) logs no
  //     premium as this intake's, from a fill or from a layout capture; shown to be, it does.
  const otherCtx = coordinator.fillContext({
    tabId: 12,
    carrier: geico,
    page: '/quote',
    tabUrl: GEICO_QUOTE,
  });
  const otherText =
    '12 Month Total Premium: $5,000.00\nDue Today $500.00\n10 Additional Payments of $450.00';
  const otherReport = { ...geicoReport, premium: readPremium(otherText) };
  expect(quoteOwner.quoteOwnerIssue(12)).toEqual({ owner: null, intakeId: 'int-p1' });
  logFill(otherCtx, otherReport);
  expect(premiums()).toHaveLength(3);
  state.tab = { id: 12, url: GEICO_QUOTE, carrier: geico };
  page.text = otherText;
  const layoutsBefore = layouts().length;
  await coordinator.recordLayout('/quote');
  await settle();
  // The capture went through (its layout logged) without reading the premium.
  expect([layouts().length, page.reads]).toEqual([layoutsBefore + 1, 3]);
  expect(premiums()).toHaveLength(3);
  // The agent says it is this client's quote.
  quoteOwner.bindQuoteTab(12, 'int-p1');
  logFill(otherCtx, otherReport);
  expect(premiums()).toHaveLength(4);
  expect(premiums()[3].total).toBe(5000);

  // 7. The fill's options pass carrier.premiumPages to the kit.
  const premiumPages = (/** @type {CarrierConfig} */ carrier) => [
    ...(coordinator.fillOptions(carrier, {}, false, state.active, false, {
      tabId: 8,
      tabUrl: 'https://carrier.test/quote',
      intake: state.intake,
    }).premiumPages ?? []),
  ];
  expect(premiumPages(progressive)).toEqual(['CoveragesRates']);
  expect(premiumPages(geico)).toEqual(['Quote & Coverages']);
  expect(premiumPages(amwins)).toEqual([]);
});

test('fill-time quote_premium logs once across navigation/tab switch, deduplicates with captureLayout, and respects guards (#584, #585) (part 2)', async () => {
  // 8. A no-op automatic follow-up (0 filled, 0 actions, 0 warnings, no advanceDue/held/unlisted)
  //    still logs a brand-new quote_premium, without a fill_run.
  fakeClock();
  const { core, coordinator, usageLog, chrome } = await panelWithReport();
  const quoteOwner = await import('../../../sidepanel/panel/quote-owner.js');
  const page = raterPage(chrome);
  const { state } = core;
  usageLog.restoreSession({ id: 'sess-p2', intakeId: 'int-p2', keySalt: 'salt' });
  put(state, {
    intake: { intakeId: 'int-p2', record: freightRecord(), warnings: [], done: [] },
    switches: { autoFollowUps: true, autoAdvance: false },
  });
  const url = progressiveAt('CoveragesRates');
  chrome.openTab({ id: 7, url, active: true });
  state.tab = { id: 7, url, carrier: progressive };
  quoteOwner.bindQuoteTab(7, 'int-p2');
  // The page was filled before (a follow-up fills a page that has its report).
  state.autoPages.add('CoveragesRates');
  state.reports.set(`7|CoveragesRates||`, { key: '7|CoveragesRates||', fields: 1, filled: 1 });
  /** @type {object[]} */
  const logged = [];
  usageLog.onLogged((events) => {
    logged.push(...events);
  });
  page.fillReport = () => ({
    fields: 1,
    filled: [],
    kept: [],
    failed: [],
    noData: [],
    leftRequired: [],
    unknown: [],
    actions: [],
    blockers: [],
    invalidatedActions: [],
    protectedKeys: [],
    labels: [],
    choices: [],
    halted: false,
    premium: readPremium('Total premium amount $14,200.00 per year'),
  });
  const followUp = async (/** @type {number} */ n) => {
    coordinator.scheduleAutoFill('CoveragesRates');
    await later(600);
    expect(page.fills).toHaveLength(n);
    expect(state.filling).toBe(false);
  };
  await followUp(1);
  expect(eventsOf(logged, 'fill_run')).toHaveLength(0);
  expect(
    eventsOf(logged, PREMIUM_EVENT).map((e) => [e.carrier, e.page, e.total, e.termMonths]),
  ).toEqual([['progressive', 'CoveragesRates', 14200, 12]]);
  // A second no-op follow-up with the same premium deduplicates.
  await followUp(2);
  expect(eventsOf(logged, PREMIUM_EVENT)).toHaveLength(1);
});

test('direct rater-page edit suppresses autoAdvance in autoFill and automatic fillPage on that step/page only', async () => {
  const chrome = makeChrome();
  const first = 'Policyholder Information';
  const t = await textPanel({ chrome, carrier: geicoPa, url: GEICO_QUOTE, step: first });
  const { state, coordinator, fill } = t;
  const page = raterPage(chrome);
  put(state, {
    switches: {
      autoFollowUps: true,
      autoAdvance: true,
      autoPages: false,
      overwrite: false,
      checkBeforeContinue: false,
    },
    view: 'page',
  });
  state.autoPages.add('/quote');
  // Both steps were filled before (a follow-up runs on a step that has its report), each with one
  // question left for the agent.
  for (const step of [first, 'Current Insurance']) {
    const key = t.reportModel.reportKey(1, '/quote', geicoPa, state.active, step) ?? '';
    state.reports.set(key, {
      key,
      tabId: 1,
      page: '/quote',
      step,
      fields: 2,
      filled: 1,
      left: 1,
      list: [],
    });
  }
  page.fillReport = () => ({
    fields: 2,
    filled: [{ key: 'k2', label: 'Own or rent', controlKind: 'select', shown: 'Yes' }],
    kept: [],
    failed: [],
    noData: [],
    leftRequired: [],
    unknown: [],
    actions: [],
    blockers: [],
    invalidatedActions: [],
    protectedKeys: [],
    labels: [],
    choices: [],
    halted: false,
    stepKey: state.tabSteps.get(1),
  });
  /** Continue, as the kit's fills were told to click it, each in turn (null: not). */
  const advances = () => page.fills.map((options) => !!options.advance);
  const followUp = async () => {
    coordinator.scheduleAutoFill('/quote');
    await later(600);
  };

  // Before any edit on the page: a follow-up may continue.
  await followUp();
  expect(state.autoPaused, 'the follow-up completes without pausing').toBe(false);
  expect(advances(), 'a follow-up allows Continue before any page edit').toEqual([true]);
  coordinator.renderSteps();
  expect(state.dock?.sub).toBe(t.messages.CONTINUE.next.followUps);

  // The agent answers on the page itself, on Policyholder Information.
  t.send({
    event: 'field_changes',
    page: '/quote',
    step: first,
    changes: [
      { key: 'ref:Opt', label: 'Opt', kind: 'radio', before: 'No', after: 'Yes', agent: true },
    ],
  });
  expect([...state.agentPageEdits]).toEqual([`/quote|s:${first}`]);
  expect(state.dock?.sub, 'the dock is drawn again as the edit is noted').toBe(
    t.messages.CONTINUE.next.editedOnPage,
  );

  // The follow-up that edit asks for still fills, and doesn't continue.
  await later(600);
  expect(state.autoPaused).toBe(false);
  expect(advances(), 'the follow-up after the edit ran, without Continue').toEqual([true, false]);
  expect(page.fills.at(-1)?.advance).toBe(null);

  // Nor does a page's automatic fill, opening or tried again.
  await fill.fillPage({ auto: 'page' });
  expect(advances(), 'an opening fill').toEqual([true, false, false]);
  expect(page.fills.at(-1)?.advance).toBe(null);
  await fill.fillPage({ auto: 'retry' });
  expect(advances(), 'a fill tried again').toEqual([true, false, false, false]);
  expect(page.fills.at(-1)?.advance).toBe(null);

  // The agent's own Fill this page still does.
  await fill.fillPage({ auto: false });
  expect(advances(), "the agent's fill").toEqual([true, false, false, false, true]);

  // The next step isn't held by it.
  state.tabSteps.set(1, 'Current Insurance');
  await followUp();
  expect(advances().slice(5), 'a follow-up on the next step').toEqual([true]);
  await fill.fillPage({ auto: 'page' });
  expect(advances().slice(5), 'an opening fill on the next step').toEqual([true, true]);
});

test('rememberFill records agentPageEdits when guarded rater-page edits (protectedKeys) occur during a fill', async () => {
  const { state, coordinator, scope } = await textPanel({
    carrier: geico,
    url: GEICO_QUOTE,
    step: 'Vehicles',
  });
  const active = (/** @type {number} */ vehicles) => ({ vehicles, drivers: 0, trailers: 0 });
  put(state, { active: active(0) });
  const report = asReport({
    fields: 2,
    filled: [],
    kept: [],
    failed: [],
    noData: [],
    leftRequired: [],
    unknown: [],
    actions: [],
    protectedKeys: ['ref:GiveYear'],
    stepKey: 'Vehicles',
    unitForm: { list: 'vehicles', id: 'Id_V0' },
  });
  coordinator.rememberFill([report], {
    tabId: 1,
    carrier: geico,
    page: '/quote',
    scope: '/quote|v0',
    active: active(0),
  });
  expect(state.agentPageEdits.has('/quote|v0'), 'records unit scope for protectedKeys').toBe(true);
  expect(
    state.agentPageEdits.has('/quote|f:Id_V0'),
    'records unitForm scope for protectedKeys',
  ).toBe(true);
  // Another vehicle's form, or another step, is not held by it.
  expect(
    scope.hasAgentPageEdit(state, '/quote', geico, 'Vehicles', {
      active: active(0),
      shown: { step: 'Vehicles', list: 'vehicles', id: 'Id_V0', held: false },
    }),
  ).toBe(true);
  expect(
    scope.hasAgentPageEdit(state, '/quote', geico, 'Vehicles', {
      active: active(1),
      shown: { step: 'Vehicles', list: 'vehicles', id: 'Id_V1', held: false },
    }),
  ).toBe(false);
  expect(
    scope.hasAgentPageEdit(state, '/quote', geico, 'Business & Owner Info', { active: active(0) }),
  ).toBe(false);
});

test('agentPageEdits is preserved across tab switches and cleared on New Quote and Clear', async () => {
  vi.stubGlobal('pdfjsWorker', await import('../../../lib/pdf.worker.min.mjs'));
  const chrome = makeChrome();
  const t = await textPanel({
    chrome,
    carrier: progressive,
    url: progressiveAt('AddVehicle'),
    step: null,
  });
  const { state } = t;
  raterPage(chrome);
  settingsBoxes();
  put(state, { agentPageEdits: new Set(['AddVehicle|v0']) });
  const inFront = (/** @type {number} */ id) => {
    for (const tab of chrome.tabs.values()) tab.active = tab.id === id;
  };
  chrome.openTab({ id: 2, url: progressiveAt('BusinessOwnerInfo') });
  // From tab 1 to tab 2, and back.
  inFront(2);
  await t.tab.refreshTab();
  expect(state.tab?.id).toBe(2);
  expect(state.agentPageEdits.size, 'new tab starts with empty agentPageEdits').toBe(0);
  expect(
    [...state.tabSessions.get(1).agentPageEdits],
    'tab 1 session preserves agentPageEdits',
  ).toEqual(['AddVehicle|v0']);
  inFront(1);
  await t.tab.refreshTab();
  expect(state.tab?.id).toBe(1);
  expect([...state.agentPageEdits], 'returning to tab 1 restores agentPageEdits').toEqual([
    'AddVehicle|v0',
  ]);

  // Another intake, a New quote and a Clear each start over.
  await t.intake.loadFile(pdfFile('sample-intake-2026-10.pdf'));
  await settle();
  expect(state.agentPageEdits.size, 'loadFile').toBe(0);
  put(state, { agentPageEdits: new Set(['AddVehicle|v0']) });
  await t.pdfView.newQuote();
  await settle();
  expect(state.agentPageEdits.size, 'New quote').toBe(0);
  // Also one that fails before the intake loads again: the quote on screen lost its records.
  put(state, { agentPageEdits: new Set(['AddVehicle|v0']) });
  const { local } = chrome.api.storage;
  const set = local.set.bind(local);
  local.set = async (items) => {
    if ('agentEditedKeys' in items) throw new Error('storage refused');
    return set(items);
  };
  await expect(t.pdfView.newQuote()).rejects.toThrow();
  expect(state.newQuoteFailed).toBe(true);
  expect(state.agentPageEdits.size, 'a New quote that failed').toBe(0);
  local.set = set;
  put(state, { agentPageEdits: new Set(['AddVehicle|v0']) });
  await t.pdfView.clearClient();
  expect(state.intake).toBe(null);
  expect(state.agentPageEdits.size, 'Clear').toBe(0);
});

test('continueSaid tells the agent to continue manually after a rater-page edit, never claiming auto-advance', async () => {
  const first = 'Policyholder Information';
  const t = await textPanel({ carrier: geicoPa, url: GEICO_QUOTE, step: first });
  const { state } = t;
  const { CONTINUE } = t.messages;
  const switches = (/** @type {boolean} */ checkBeforeContinue) =>
    put(state, {
      switches: { autoAdvance: true, autoFollowUps: true, autoPages: false, checkBeforeContinue },
    });
  switches(false);
  put(state, { view: 'page' });
  /** The dock on the step in front, once a fill left this report there. @param {Record<string, unknown>} report */
  const dockWith = (report) => {
    const step = state.tabSteps.get(1);
    const key = t.reportModel.currentReportKey() ?? '';
    t.coordinator.putReport(
      { key, tabId: 1, page: '/quote', step, fields: 4, list: [], ...report },
      [],
    );
    t.coordinator.renderSteps();
    return /** @type {Record<string, unknown>} */ (state.dock);
  };

  // Before an edit on the page: the panel continues once nothing is left, or offers to.
  expect(dockWith({ filled: 3, left: 1 }).sub).toBe(CONTINUE.next.followUps);
  const beforeReady = dockWith({ filled: 4, left: 0 });
  expect([beforeReady.button, beforeReady.label]).toEqual(['fill', CONTINUE.ready.label]);

  // After one on Policyholder Information: Continue is the agent's, with questions left or none, and
  // also where the fill held for their check, so Looks right is never asked for.
  t.send({
    event: 'field_changes',
    page: '/quote',
    step: first,
    changes: [
      { key: 'ref:Opt', label: 'Opt', kind: 'radio', before: 'No', after: 'Yes', agent: true },
    ],
  });
  expect([...state.agentPageEdits]).toEqual([`/quote|s:${first}`]);
  expect(dockWith({ filled: 3, left: 1 }).sub).toBe(CONTINUE.next.editedOnPage);
  const afterReady = dockWith({ filled: 4, left: 0 });
  expect([afterReady.phase, afterReady.button, afterReady.sub]).toEqual([
    'ready-continue',
    undefined,
    CONTINUE.ready.editedOnPage,
  ]);
  switches(true);
  const afterHeld = dockWith({ filled: 4, left: 0, held: 'check' });
  expect([afterHeld.phase, afterHeld.sub]).toEqual(['ready-continue', CONTINUE.ready.editedOnPage]);

  // On the next step the dock is back to the panel continuing.
  state.tabSteps.set(1, 'Current Insurance');
  switches(false);
  const next = dockWith({ filled: 2, left: 0 });
  expect([next.button, next.label]).toEqual(['fill', CONTINUE.ready.label]);
});

test('panel-side Put it in (agentAnswer) and Mark done do NOT add to agentPageEdits', async () => {
  const chrome = makeChrome();
  const t = await textPanel({
    chrome,
    carrier: progressive,
    url: progressiveAt('BusinessOwnerInfo'),
    step: null,
  });
  const { state } = t;
  const page = raterPage(chrome);
  page.name = 'BusinessOwnerInfo';
  page.fields = [
    {
      key: 'k1',
      label: 'Hauls hazmat?',
      section: '',
      kind: 'radio',
      current: '',
      options: ['Yes', 'No'],
    },
  ];
  /** A question the fill left for the agent, as its row. @param {string} key @param {string} label */
  const need = (key, label) =>
    t.reportRows.needRecord(
      {
        key,
        label,
        name: label,
        section: '',
        controlKind: 'radio',
        current: '',
        options: ['Yes', 'No'],
      },
      progressive,
      'BusinessOwnerInfo',
    );
  const [hazmat, other] = [need('k1', 'Hauls hazmat?'), need('k2', 'Other')];
  const key = t.reportModel.currentReportKey() ?? '';
  state.reports.set(key, {
    key,
    tabId: 1,
    page: 'BusinessOwnerInfo',
    fields: 2,
    filled: 0,
    left: 2,
    list: [hazmat, other],
  });
  t.coordinator.renderSteps();
  const ctx = { tabId: 1, page: 'BusinessOwnerInfo', carrier: progressive };

  await t.fill.rowActs.pickRow(hazmat, 'No', ctx);
  expect(
    page.answers.map((a) => [a.key, a.value]),
    'the pick went into the page',
  ).toEqual([['k1', 'No']]);
  expect(hazmat.settled).toBe('picked');
  expect(state.agentPageEdits.size, 'Put it in from panel does not add to agentPageEdits').toBe(0);
  expect(
    state.agentKeys.get('BusinessOwnerInfo')?.has('k1'),
    'Put it in still protects the field in agentKeys',
  ).toBe(true);

  await t.fill.rowActs.markRow(other, ctx);
  expect(other.settled).toBe('marked');
  expect(state.agentPageEdits.size, 'Mark done from panel does not add to agentPageEdits').toBe(0);
  expect(
    state.agentKeys.get('BusinessOwnerInfo')?.has('k2'),
    'Mark done still protects the field in agentKeys',
  ).toBe(true);
});

test('direct rater-page edit while AI picks are pending suppresses Approve & continue in dockFor and decide/confirmRejected', async () => {
  const step = 'Policyholder Information';
  const edit = `/quote|s:${step}`;
  /**
   * The panel on a page where the AI put one answer in, waiting for the agent (approve it, or confirm
   * the page's answer once rejected), as the assistant shows it after a fill.
   * @param {{ rejected: boolean }} options
   */
  const waiting = async ({ rejected }) => {
    const chrome = makeChrome();
    const t = await textPanel({ chrome, carrier: geicoPa, url: GEICO_QUOTE, step, ai: true });
    const { state, core } = t;
    const page = raterPage(chrome);
    page.name = '/quote';
    page.fields = [
      {
        key: 'k1',
        label: 'Q1',
        section: '',
        kind: 'radio',
        current: 'Yes',
        options: ['Yes', 'No'],
      },
    ];
    put(state, {
      view: 'page',
      switches: {
        autoAdvance: true,
        autoFollowUps: true,
        autoPages: false,
        checkBeforeContinue: false,
      },
    });
    const key = t.reportModel.currentReportKey() ?? '';
    state.reports.set(key, {
      key,
      tabId: 1,
      page: '/quote',
      step,
      fields: 3,
      filled: 2,
      left: 1,
      list: [],
    });
    const { runKit } = t.fill;
    const snapshots = await runKit(
      1,
      geicoPa,
      () => globalThis.__raterKit?.decisionSnapshot() ?? null,
    );
    const pick = {
      key: 'k1',
      label: 'Q1',
      controlKind: 'radio',
      choice: 'Yes',
      done: 'auto',
      approved: false,
      confirmed: false,
      rejected,
      unconfirmed: false,
      snapshotHash: core.snapshotFingerprint(snapshots),
    };
    state.aiCache.set(
      core.aiCacheSignature({
        tabId: 1,
        page: '/quote',
        model: 'm',
        policy: 'p',
        contextHash: 'c',
        itemHash: 'i',
        quoteHash: 'q',
      }),
      pick,
    );
    await t.assistant.runAssist([], { tabId: 1, page: '/quote', carrier: geicoPa });
    const editPage = () =>
      t.send({
        event: 'field_changes',
        page: '/quote',
        step,
        changes: [
          { key: 'ref:Opt', label: 'Opt', kind: 'radio', before: 'No', after: 'Yes', agent: true },
        ],
      });
    return {
      ...t,
      page,
      pick,
      editPage,
      dock: () => /** @type {Record<string, unknown>} */ (state.dock),
      aiDock: () => state.aiDocks.get('1|/quote'),
    };
  };

  // 1. The dock: an edit on the page after the picks were shown drops "and continue" from Approve.
  let t = await waiting({ rejected: false });
  const { DOCK } = t.messages;
  expect(t.aiDock().canContinue).toBe(true);
  expect(
    [t.dock().phase, t.dock().label],
    'before direct page edit, dock offers Approve and continue',
  ).toEqual(['ai', DOCK.ai.label(1, true)]);
  t.editPage();
  expect([...t.state.agentPageEdits]).toEqual([edit]);
  expect(t.aiDock().canContinue, 'the picks were shown before the edit').toBe(true);
  expect(
    [t.dock().phase, t.dock().label, t.dock().sub],
    'after direct page edit, dock drops "and continue"',
  ).toEqual(['ai', DOCK.ai.label(1, false), DOCK.ai.sub(false, false)]);

  // 2. Approve goes by the edits as they are when it is pressed: nothing fills or continues.
  await t.aiDock().go();
  await settle();
  expect(t.pick.approved).toBe(true);
  expect(t.page.fills.length, 'Approve never continues after a direct page edit').toBe(0);
  await closePanels();

  // So does confirming the page's answer to a rejected pick.
  t = await waiting({ rejected: true });
  expect(t.aiDock().canContinue).toBe(true);
  t.editPage();
  await t.aiDock().go();
  await settle();
  expect(t.pick.confirmed).toBe(true);
  expect(t.page.fills.length, 'confirming never continues after a direct page edit').toBe(0);
  await closePanels();

  // With no edit on the page each of them does continue: a fill, which clicks Continue.
  for (const rejected of [false, true]) {
    t = await waiting({ rejected });
    await t.aiDock().go();
    await until(() => t.page.fills.length > 0, 'the fill that continues');
    expect(t.page.fills.map((options) => !!options.advance)).toEqual([true]);
    await settle();
    await closePanels();
  }
});

test('showReport strips data-search-hide before stashing nodes, and showNextNeed switches from All to Needs', async () => {
  // 1. The rows a search hid are shown again before the page's report is put away for another page's
  //    (so that page, shown later among the earlier ones, never misses rows).
  const t = await textPanel({ carrier: progressive, url: progressiveAt('AddDriver'), step: null });
  const { state } = t;
  const report = document.getElementById('report');
  report?.insertAdjacentHTML(
    'beforeend',
    '<div class="rows"><div class="row" data-search-hide="1">Hidden by the search</div><div class="row">Shown</div></div>',
  );
  const hidden = report?.querySelector('.row[data-search-hide]');
  expect(hidden).not.toBe(null);
  const before = {
    key: 'page-a',
    tabId: 1,
    nodes: /** @type {Node[] | null} */ (null),
    restored: false,
    list: [],
  };
  const key = t.reportModel.currentReportKey() ?? '';
  const rowsB = document.createElement('p');
  const here = {
    key,
    tabId: 1,
    page: 'AddDriver',
    fields: 2,
    filled: 1,
    left: 1,
    nodes: [rowsB],
    restored: false,
    list: /** @type {object[]} */ ([]),
  };
  put(state, {
    reports: new Map([
      ['page-a', before],
      [key, here],
    ]),
    reportFor: before,
  });
  expect(t.coordinator.showReport()).toBe(here);
  expect(
    hidden?.hasAttribute('data-search-hide'),
    'showReport removes data-search-hide before stashing nodes',
  ).toBe(false);
  expect(before.nodes?.length).toBe(1);
  expect(before.nodes?.[0].contains(hidden ?? null)).toBe(true);
  expect([...(report?.childNodes ?? [])]).toEqual([rowsB]);

  // 2. Show the next one, from the All tab: the Needs tab, so a search there can't hide the question
  //    it opens, which is brought into view with focus on its head.
  const need = t.reportRows.needRecord(
    {
      key: 'k1',
      label: 'Hauls hazmat?',
      name: 'k1',
      controlKind: 'radio',
      current: '',
      options: ['Yes', 'No'],
    },
    progressive,
    'AddDriver',
  );
  here.list.push(need);
  const row = document.createElement('div');
  row.innerHTML = '<button class="row-head">Hauls hazmat?</button>';
  document.body.append(row);
  let scrolled = 0;
  row.scrollIntoView = () => {
    scrolled += 1;
  };
  t.fill.rowActs.node(need, row);
  put(state, { view: 'page', filter: 'all', pastKey: null });
  t.coordinator.renderSteps();
  expect(state.feed?.filter).toBe('all');
  const pageView = document.getElementById('page-view');
  put(pageView ?? {}, { hidden: true });
  t.fill.showNextNeed();
  expect(state.filter, 'showNextNeed switches from All to Needs').toBe('needs');
  expect(pageView?.hidden, 'the page view is shown').toBe(false);
  expect(state.feed?.filter, 'the list is drawn again').toBe('needs');
  expect(need.open).toBe(true);
  expect(scrolled).toBe(1);
  expect(document.activeElement).toBe(row.querySelector('.row-head'));
});

/**
 * @typedef {import('./chrome-fake.js').FakeChrome} FakeChrome
 * @typedef {import('./chrome-fake.js').Injection & { injectImmediately?: boolean }} Injection
 * @typedef {import('./chrome-fake.js').InjectionResult} InjectionResult
 */

const quoteTab = (/** @type {number} */ id, page = 'AddVehicle') => ({
  id,
  url: progressiveAt(page),
});
const geicoTab = (/** @type {number} */ id) => ({
  id,
  url: 'https://gateway.geico.com/quote#/vehicles',
  windowId: 1,
});

/** A panel with an intake loaded. The last one's timers (a poll still running) are gone with it, rather than reading through this one's chrome. */
async function panelWithViews() {
  vi.clearAllTimers();
  const panel = await panelWithReport();
  put(panel.core.state, {
    intake: { record: emptyRecord(), warnings: [], done: [], intakeId: 'int-a' },
  });
  return panel;
}

/** @param {FakeChrome} chrome */
const executed = (chrome) =>
  chrome.callsTo('scripting.executeScript').map(([i]) => /** @type {Injection} */ (i));
/** The recorder going into a tab. @param {FakeChrome} chrome */
const injections = (chrome) =>
  executed(chrome).filter((i) => i.files?.includes('src/content/recorder.js'));
/** A read made at once in the top frame alone: the panel asking a loading tab's document how far it is. @param {Injection} i */
const isTopFrameRead = (i) =>
  !!i.injectImmediately && !i.target.allFrames && JSON.stringify(i.target.frameIds) === '[0]';
/** @param {FakeChrome} chrome */
const topFrameReads = (chrome) => executed(chrome).filter(isTopFrameRead);

/**
 * The quote's tab held in the background while another rater (GEICO) is in front: the quote is under
 * way on tab 1 (a page filled, an answer given), which is on another page now.
 * @param {Awaited<ReturnType<typeof panelWithViews>>} panel
 * @param {string | undefined} status
 */
function holdQuoteTab(panel, status) {
  put(panel.core.state, {
    tab: { ...quoteTab(1, 'AddVehicle'), carrier: progressive, windowId: 1 },
    autoPages: new Set(['AddVehicle']),
    filled: new Map([['vin', { path: 'vehicles[0].vin', shown: '1FT' }]]),
  });
  panel.chrome.openTab({ ...quoteTab(1, 'AddDriver'), windowId: 1, status });
  panel.chrome.openTab({ ...geicoTab(2), active: true });
}

// W51-02: the panel's tab-update reinjection waited on a page still loading. Chrome holds an
// executeScript made without injectImmediately until the documents load, so on a slow page it ran
// past the 2.5 s bound and was noted as a "recorder injection" frame timeout with nothing hung.
test('refreshTab injects the recorder once the tab has loaded, not while it is loading (W51-02)', async () => {
  fakeClock();
  // The normal branch: the active tab is the quote's tab.
  let panel = await panelWithViews();
  const tab = panel.chrome.openTab({ ...quoteTab(1), active: true, status: 'loading' });
  await panel.tab.refreshTab();
  await settle();
  expect(injections(panel.chrome).length, 'no injection while the tab loads').toBe(0);
  expect(panel.core.state.tab?.id, 'the tab is followed all the same').toBe(1);
  tab.status = 'complete';
  await panel.tab.refreshTab();
  await settle();
  expect(injections(panel.chrome).length, 'the update that says complete injects, once').toBe(1);
  // A same-document address change (pushState, hash) arrives complete: it injects again.
  await panel.tab.refreshTab();
  await settle();
  expect(injections(panel.chrome).length).toBe(2);
  // A tab without a status still injects.
  panel = await panelWithViews();
  panel.chrome.openTab({ ...quoteTab(1), active: true, status: undefined });
  await panel.tab.refreshTab();
  await settle();
  expect(injections(panel.chrome).length).toBe(1);
  // The held branch: another rater is in front, the quote's tab is the one looked up.
  for (const [status, count] of /** @type {const} */ ([
    ['loading', 0],
    ['complete', 1],
    [undefined, 1],
  ])) {
    panel = await panelWithViews();
    holdQuoteTab(panel, status);
    await panel.tab.refreshTab();
    await settle();
    expect(panel.core.state.tab?.background, 'held').toBe(true);
    expect(panel.core.state.tab?.id).toBe(1);
    expect(injections(panel.chrome).length, `held quote tab ${status}`).toBe(count);
  }
});

// A tab says 'loading' while any frame loads, so one with an iframe that never loads never says
// 'complete'. The panel asks the top frame's document instead, every second, for a while.
test('refreshTab injects into a tab that stays loading once its top frame has parsed, polling until then', async () => {
  fakeClock();
  /**
   * A panel following (or holding) tab 1, which says 'loading'; its top frame's document says each of
   * `readyStates` in turn, the last one from then on. Every other call gets the fake's usual answer.
   * @param {string[]} readyStates
   */
  const rig = async (readyStates, { held = false } = {}) => {
    const panel = await panelWithViews();
    /** @type {() => InjectionResult[] | Promise<InjectionResult[]>} */
    let read = () => [
      { frameId: 0, result: readyStates.length > 1 ? readyStates.shift() : readyStates[0] },
    ];
    panel.chrome.answer.executeScript = (i) =>
      isTopFrameRead(i) ? read() : [{ frameId: 0, documentId: 'doc-0', result: undefined }];
    if (held) holdQuoteTab(panel, 'loading');
    else panel.chrome.openTab({ ...quoteTab(1), active: true, status: 'loading' });
    // One second of the clock: the poll's next read, if one is due, and what it leads to.
    const tick = async () => {
      await vi.advanceTimersByTimeAsync(1000);
      await settle();
    };
    return {
      panel,
      tick,
      reads: () => topFrameReads(panel.chrome),
      injected: () => injections(panel.chrome).length,
      /** @param {typeof read} fn */ readWith: (fn) => {
        read = fn;
      },
    };
  };

  for (const held of [false, true]) {
    const label = held ? 'held' : 'followed';
    // The top frame is parsing for two reads, then interactive; the tab says loading throughout.
    const r = await rig(['loading', 'loading', 'interactive'], { held });
    await r.panel.tab.refreshTab();
    await settle();
    expect(r.injected(), `${label}: not at once`).toBe(0);
    expect(r.reads().length, `${label}: the first read is a second away`).toBe(0);
    await r.tick();
    await r.tick();
    expect(r.injected(), `${label}: not while the top frame is parsing`).toBe(0);
    await r.tick();
    expect(r.injected(), `${label}: once it is interactive`).toBe(1);
    expect(JSON.stringify(r.reads()[0].target)).toBe(JSON.stringify({ tabId: 1, frameIds: [0] }));
    expect(r.reads()[0].injectImmediately, 'the read waits on nothing').toBe(true);
    const reads = r.reads().length;
    await r.tick();
    await r.tick();
    expect(r.reads().length, `${label}: the poll ended`).toBe(reads);
    expect(r.injected(), `${label}: exactly once`).toBe(1);
  }

  // A top frame that never leaves 'loading': no injection, and the polling stops at the limit.
  let r = await rig(['loading']);
  await r.panel.tab.refreshTab();
  for (let i = 0; i < 40; i++) await r.tick();
  expect(r.reads().length).toBe(30);
  expect(r.injected()).toBe(0);

  // The tab says complete between reads: its own update injects, the poll does not.
  r = await rig(['loading']);
  await r.panel.tab.refreshTab();
  r.panel.chrome.openTab({ ...quoteTab(1), active: true, status: 'complete' });
  await r.tick();
  expect(r.reads().length).toBe(0);
  expect(r.injected()).toBe(0);
  r.panel.chrome.openTab({ ...quoteTab(1), active: true, status: 'loading' });
  await r.tick();
  expect(r.reads().length, 'the poll ended').toBe(0);

  // A read refused for a moment (a navigation committing) is asked again: the next one injects.
  r = await rig(['loading']);
  let refused = 0;
  r.readWith(() => {
    if (r.reads().length === 1) {
      refused += 1;
      throw new Error('Frame with ID 0 was removed.');
    }
    return [{ frameId: 0, result: 'interactive' }];
  });
  await r.panel.tab.refreshTab();
  await r.tick();
  expect(refused).toBe(1);
  expect(r.injected(), 'not on the refused read').toBe(0);
  await r.tick();
  expect(r.reads().length, 'asked again after a refused read').toBe(2);
  expect(r.injected(), 'the next read injects').toBe(1);

  // A read refused every time still stops at the limit.
  r = await rig(['loading']);
  r.readWith(() => {
    throw new Error('Cannot access contents of the page');
  });
  await r.panel.tab.refreshTab();
  for (let i = 0; i < 40; i++) await r.tick();
  expect(r.reads().length).toBe(30);
  expect(r.injected()).toBe(0);

  // The tab gone (tabs.get refused) ends the poll.
  r = await rig(['interactive']);
  await r.panel.tab.refreshTab();
  r.panel.chrome.tabs.delete(1);
  await r.tick();
  expect(r.reads().length, 'no read of a tab that is gone').toBe(0);
  r.panel.chrome.openTab({ ...quoteTab(1), active: true, status: 'loading' });
  await r.tick();
  expect(r.reads().length, 'the poll ended').toBe(0);
  expect(r.injected()).toBe(0);

  // A navigation not yet committed: the top frame is still the page being left ('complete'), so it
  // is not read; once the new page commits, its own state decides.
  r = await rig(['complete', 'interactive']);
  await r.panel.tab.refreshTab();
  r.panel.chrome.openTab({
    ...quoteTab(1),
    active: true,
    status: 'loading',
    pendingUrl: 'https://www.foragentsonly.com/next',
  });
  await r.tick();
  expect(r.reads().length, 'the page being left is not read').toBe(0);
  expect(r.injected()).toBe(0);
  r.panel.chrome.openTab({ ...quoteTab(1), active: true, status: 'loading' });
  r.readWith(() => [{ frameId: 0, result: 'interactive' }]);
  await r.tick();
  expect(r.injected(), 'the committed page is read and injected').toBe(1);

  // A read that doesn't answer in time counts as still loading: the poll goes on.
  r = await rig(['loading']);
  r.readWith(() => new Promise(() => {}));
  await r.panel.tab.refreshTab();
  await r.tick();
  expect(r.reads().length).toBe(1);
  // The read is bounded (1.5 s): past it, the next read is a second away.
  await vi.advanceTimersByTimeAsync(1499);
  await settle();
  await vi.advanceTimersByTimeAsync(1000);
  await settle();
  expect(r.reads().length, 'not asked again before the bound and a second').toBe(1);
  expect(r.injected()).toBe(0);
  await r.tick();
  expect(r.reads().length, 'asked again after an unanswered read').toBe(2);

  // The panel moving to another tab ends the poll: nothing goes into the old one.
  r = await rig(['interactive']);
  await r.panel.tab.refreshTab();
  put(r.panel.core.state, { tab: { ...r.panel.core.state.tab, id: 7 } });
  await r.tick();
  expect(r.reads().length, 'no read of a tab no longer followed').toBe(0);
  expect(r.injected()).toBe(0);

  // A new refreshTab call cancels the poll before it, and a read of the old one that comes back
  // late does nothing.
  r = await rig(['interactive']);
  /** @type {() => void} */
  let release = () => {};
  r.readWith(
    () =>
      new Promise((resolve) => {
        release = () => resolve([{ frameId: 0, result: 'interactive' }]);
      }),
  );
  await r.panel.tab.refreshTab();
  await vi.advanceTimersByTimeAsync(1000);
  expect(r.reads().length).toBe(1);
  r.readWith(() => [{ frameId: 0, result: 'loading' }]);
  await r.panel.tab.refreshTab();
  release();
  await settle();
  expect(r.injected(), 'the late answer of a cancelled poll injects nothing').toBe(0);
  await r.tick();
  expect(r.reads().length, 'the new call started its own poll').toBe(2);
  expect(r.injected()).toBe(0);
});

test('the fill injects the recorder whatever the tab is doing, and only the logging sites clear what gave up', async () => {
  fakeClock();
  const panel = await panelWithViews();
  const { chrome, core, fill, tab } = panel;
  /** @type {Record<string, unknown>[]} */
  const logged = [];
  panel.usageLog.onLogged((events) => logged.push(...eventsOf(events, 'fill_error')));
  panel.usageLog.startSession('int-a');
  // The recorder's injection into every frame hangs on this loaded tab (a frame that never answers):
  // noted, and the top frame gets it alone.
  let hang = true;
  chrome.answer.executeScript = (i) =>
    hang && i.files?.includes('src/content/recorder.js') && i.target.allFrames
      ? new Promise(() => {})
      : [{ frameId: 0, documentId: 'doc-0', result: undefined }];
  const quote = chrome.openTab({ ...quoteTab(1), active: true, status: 'complete' });
  await tab.refreshTab();
  await vi.advanceTimersByTimeAsync(2500);
  await settle();
  expect([...(core.state.frameTimeouts.get(1) ?? [])]).toEqual(['recorder injection']);
  // Following the tab again (its recorder going in again) is no logging site: what gave up stays
  // noted for the tab's next fill.
  hang = false;
  await tab.refreshTab();
  await settle();
  expect(injections(chrome).length).toBe(3);
  expect([...(core.state.frameTimeouts.get(1) ?? [])]).toEqual(['recorder injection']);
  expect(logged).toEqual([]);

  // The page goes on loading (an iframe that never loads): the agent's Fill still injects the
  // recorder, whatever the tab says, before pausing it.
  quote.status = 'loading';
  const before = chrome.calls.length;
  const filling = fill.fillPage();
  await vi.advanceTimersByTimeAsync(10_000);
  await filling;
  const sinceFill = chrome.calls.slice(before);
  const injected = sinceFill.findIndex(
    (c) =>
      c.api === 'scripting.executeScript' &&
      /** @type {Injection} */ (c.args[0]).files?.includes('src/content/recorder.js'),
  );
  const paused = sinceFill.findIndex(
    (c) =>
      c.api === 'tabs.sendMessage' &&
      JSON.stringify(c.args[1]) === JSON.stringify({ ra: 'recorder', cmd: 'pause' }),
  );
  expect(injected).toBeGreaterThanOrEqual(0);
  expect(paused).toBeGreaterThan(injected);
  // The fill is a logging site: what gave up is logged once, with its run, and let go of.
  expect(logged.filter((e) => e.error === 'frame timeout: recorder injection').length).toBe(1);
  expect(core.state.frameTimeouts.has(1)).toBe(false);
  const errors = logged.length;
  const again = fill.fillPage();
  await vi.advanceTimersByTimeAsync(10_000);
  await again;
  expect(
    logged.slice(errors).filter((e) => String(e.error).startsWith('frame timeout')).length,
  ).toBe(0);

  // So is an automatic follow-up, on a page filled before.
  core.noteFrameTimeout(1, 'kit check');
  const { state } = core;
  const key = panel.reportModel.currentReportKey() ?? '';
  state.reports.set(key, { key, tabId: 1, page: 'AddVehicle', fields: 1, filled: 1, list: [] });
  state.autoPages.add('AddVehicle');
  state.quoteOwners.set(1, 'int-a');
  const soFar = logged.length;
  panel.coordinator.scheduleAutoFill('AddVehicle');
  await vi.advanceTimersByTimeAsync(10_000);
  await settle();
  expect(logged.slice(soFar).map((e) => [e.auto, e.error])).toEqual([
    [true, 'frame timeout: kit check'],
  ]);
  expect(state.frameTimeouts.has(1)).toBe(false);
});

test('GEICO recorder starts even when a new frame is loading after the readiness probe', async () => {
  fakeClock();
  const { chrome, core, usage } = await panelWithViews();
  put(core.state, {
    tab: { id: 4, url: GEICO_QUOTE, carrier: geico },
    filling: true,
    recording: null,
  });
  chrome.answer.executeScript = (/** @type {Injection} */ i) =>
    i.files && i.target.allFrames && !i.injectImmediately
      ? new Promise(() => {})
      : [{ frameId: 0, documentId: 'doc-0', result: undefined }];
  const going = usage.ensureRecorder();
  await vi.advanceTimersByTimeAsync(2500);
  await going;
  expect(core.state.frameTimeouts.has(4)).toBe(false);
  expect(injections(chrome).map((i) => i.target)).toEqual([{ tabId: 4, allFrames: true }]);
});

test('a recorder injection that hangs on a loaded tab is still noted', async () => {
  fakeClock();
  const { chrome, core, usage } = await panelWithViews();
  put(core.state, {
    tab: { id: 4, url: 'https://amwins.test/application/businessauto', carrier: amwins },
    filling: true,
    recording: null,
  });
  // Every frame's injection never answers; the top frame's alone does.
  chrome.answer.executeScript = (i) =>
    i.files && i.target.allFrames
      ? new Promise(() => {})
      : [{ frameId: 0, documentId: 'doc-0', result: undefined }];
  const going = usage.ensureRecorder();
  await vi.advanceTimersByTimeAsync(2500);
  await going;
  expect([...core.state.frameTimeouts].map(([id, what]) => [id, [...what]])).toEqual([
    [4, ['recorder injection']],
  ]);
  // And the recorder went into the top frame after all.
  expect(injections(chrome).map((i) => i.target)).toEqual([
    { tabId: 4, allFrames: true },
    { tabId: 4, frameIds: [0] },
  ]);
});

test('framesReady: a first read that never answers is bounded, noted as "frame not ready", and the callers go on', async () => {
  fakeClock();
  const { chrome, core } = await panelWithViews();
  chrome.answer.executeScript = () => new Promise(() => {});
  /** @type {unknown} */
  let got = 'pending';
  const asked = core.framesReady(3).then((v) => {
    got = v;
  });
  await vi.advanceTimersByTimeAsync(3999);
  expect(got, 'still within the bound').toBe('pending');
  await vi.advanceTimersByTimeAsync(1);
  await asked;
  expect(got, "every frame is called as one, by the caller's own bounded call").toBe(null);
  expect([...core.state.frameTimeouts].map(([id, what]) => [id, [...what]])).toEqual([
    [3, ['frame not ready']],
  ]);
  // A probe that rejects after the bound leaves nothing unhandled (Vitest fails the test on one).
  /** @type {(e: Error) => void} */
  let reject = () => {};
  chrome.answer.executeScript = () =>
    new Promise((_, r) => {
      reject = r;
    });
  const second = core.framesReady(3);
  await vi.advanceTimersByTimeAsync(4000);
  expect(await second).toBe(null);
  reject(new Error('Frame was removed'));
  await settle();
  // A healthy page: no note, no wait.
  core.state.frameTimeouts.clear();
  chrome.answer.executeScript = () => [{ frameId: 0, documentId: 'd0', result: [false, false] }];
  expect(await core.framesReady(3)).toBe(null);
  expect(core.state.frameTimeouts.size).toBe(0);
});
