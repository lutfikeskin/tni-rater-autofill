// Replaces test/sidepanel-safety.test.mjs lines 10474–11945: intake changes, the kit's frames, the developer recording, the PDF sheet, client details and the quote's end.
import { flushSync } from 'react-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { strFromU8, unzipSync } from '../../../lib/fflate.mjs';
import { geico } from '../../../src/carriers/geico.js';
import { progressive } from '../../../src/carriers/progressive.js';
import { makeChrome } from './chrome-fake.js';
import {
  assistPanel,
  closePanels,
  fillPanel,
  fillReport,
  fixtureRecord,
  flush,
  gate,
  intakePdf,
  openPanel,
  openPreview,
  pdfFile,
  pdfScreen,
  plain,
  privateFiles,
  quotePage,
  runClock,
  settle,
} from './safety-08-helpers.js';
import { eventsOf, loadPanel, panelStylesheet, put } from './harness.js';

// These start the whole panel and read real PDFs, several times over in some: on a busy machine that
// takes longer than the runner's 5 s, with nothing wrong. No test waits on the real clock for itself.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
/** How long a wait for the panel may take on such a machine. */
const PATIENT = { timeout: 20_000 };

/** What a test put on jsdom's own prototypes, taken back after it. @type {(() => void)[]} */
const undo = [];
afterEach(async () => {
  vi.useRealTimers();
  undo
    .splice(0)
    .reverse()
    .forEach((fn) => {
      fn();
    });
  await closePanels();
  vi.unstubAllGlobals();
});

/** @typedef {import('../../../types.js').CarrierConfig} CarrierConfig */
/** @typedef {Awaited<ReturnType<typeof openPanel>>} Panel */

/** A carrier with only the fields a test needs. @param {object} c */
const carrierOf = (c) => /** @type {CarrierConfig} */ (/** @type {unknown} */ (c));

/** A frame's fill report, as the kit gives one back, with only the parts a test needs. @param {object} [r] */
const reportOf = (r = {}) =>
  /** @type {import('../../../types.js').FillReport} */ (
    /** @type {unknown} */ ({
      fields: 0,
      filled: [],
      kept: [],
      failed: [],
      leftRequired: [],
      actions: [],
      noData: [],
      ...r,
    })
  );

const GEICO_QUOTE = 'https://sales.geico.com/quote';

const quoteUrl = (/** @type {string} */ page) =>
  `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${page}`;

/** A page as the panel names it: GEICO's address has one name for every step. @param {string | undefined} url */
const panelPage = (url) => new URL(url ?? '').pathname;

/** Every event logged from now on, with the quote (session) each was logged in. @param {Panel} panel */
function watchLog(panel) {
  /** @type {Record<string, unknown>[]} */
  const logged = [];
  panel.usageLog.onLogged((events, at) =>
    logged.push(...events.map((e) => ({ ...e, session: at.session }))),
  );
  return logged;
}

/**
 * The panel open on a client's quote: the sample intake loaded, the quote tab (7) in front and known
 * as this client's, the page's answers in view, and nothing filling by itself.
 * @param {{ url: string, step?: string, fixture?: string }} options
 */
async function quotePanel({ url, step, fixture = 'sample-intake.pdf' }) {
  const chrome = makeChrome();
  chrome.api.storage.local.data.set('settings', { autoPages: false, autoFollowUps: false });
  chrome.openTab({ id: 7, url, active: true });
  const panel = await openPanel({ chrome });
  await panel.intake.loadFile(pdfFile(fixture));
  await settle();
  const { state } = panel.core;
  state.quoteOwners.set(7, panel.usageLog.currentSession()?.intakeId);
  if (step) state.tabSteps.set(7, step);
  state.view = 'page';
  /** The report of the last fill of the page in front. @param {Record<string, unknown>} report */
  const reported = (report) => {
    const key = panel.reportModel.currentReportKey();
    state.reportFor = null;
    state.reports.set(key, { key, tabId: 7, at: Date.now(), list: [], ...report });
    panel.coordinator.renderSteps();
    return { dock: state.dock, note: state.steps.fill.note };
  };
  return { ...panel, reported };
}

/**
 * A panel on a Progressive quote tab (4) with an intake, as the recorder's messages find it: what the
 * agent clicked on `page` is handed to it as the recorder sends it (agent_click).
 * @param {(record: import('../../../types.js').ClientRecord) => void} shape the intake's coverage, say
 */
async function clickPanel(shape) {
  const panel = await loadPanel();
  const record = await fixtureRecord();
  shape(record);
  panel.usageLog.restoreSession({ id: 's1', intakeId: 'intake-1' });
  put(panel.core.state, {
    intake: { record, warnings: [], done: [], agentEdited: [] },
    tab: { id: 4, url: quoteUrl('CoveragesRates'), carrier: progressive },
    active: { vehicles: 0, drivers: 0, trailers: 0 },
    doneActions: new Set(),
  });
  /** Saves of the tab's helper records, as chrome.storage.local hears them. */
  const saved = /** @type {unknown[]} */ ([]);
  panel.chrome.api.storage.onChanged.addListener((changes) => {
    const change = /** @type {Record<string, { newValue?: unknown }>} */ (changes)[
      'doneActions:intake-1:4'
    ];
    if (change) saved.push(change.newValue ?? null);
  });
  /** The agent clicks `text` on `page`; what is done then, and how many saves. @param {string} page @param {string} text */
  const click = async (page, text) => {
    panel.core.state.doneActions = new Set();
    saved.length = 0;
    panel.core.state.tab = { id: 4, url: quoteUrl(page), carrier: progressive };
    panel.usage.onRecorderMessage(
      { ra: 'usage', event: 'agent_click', page, text },
      { tab: { id: 4, url: quoteUrl(page) }, frameId: 0 },
      () => {},
    );
    await settle();
    return [[...panel.core.state.doneActions], saved.length];
  };
  return { ...panel, click };
}

// Live recording, 2026-10-23 (Progressive): the agent clicked View bill plan options themselves, the
// panel only logged it, and back on Rates the fill clicked it again: the payment plan page twice.
test('a quote-wide helper the agent clicks themselves is done, as if the fill had clicked it', async () => {
  // Every helper of the quote in its plan: cargo and general liability asked for, no NTL.
  const { click } = await clickPanel((record) =>
    Object.assign(record.coverage, { cargo: true, gl: true, ntl: false }),
  );
  // The words of the live run's buttons.
  expect(await click('CoveragesRates', 'View bill plan options')).toEqual([['billPlan'], 1]);
  expect(await click('CoveragesRates', 'Print, Email, Fax')).toEqual([['print'], 1]);
  // Recalculate is due by the rates on the page; "+" and Done with this coverage are cargo's or general
  // liability's; Add Vehicle may be another vehicle's; another page's button reading the same is not this one.
  for (const [page, text] of [
    ['CoveragesRates', 'Recalculate'],
    ['CoveragesRates', '+'],
    ['CoveragesRates', 'Done with this coverage'],
    ['VehicleSummary', 'Add Vehicle'],
    ['ChangePaymentPlan', 'View bill plan options'],
    ['CoveragesRates', 'Continue'],
  ]) {
    expect(await click(page, text), `${page}: ${text}`).toEqual([[], 0]);
  }
});

// A cargo-only quote has one Done with this coverage in its plan (general liability's isn't asked
// for): the agent's click of another coverage's Done, or one Progressive refused, isn't cargo closed.
// The fill's own click counts only once its check (`verify: { closed: 'cargo' }`) passes.
test('a helper the fill checks after its click is not done by the agent clicking its words', async () => {
  // (Nor an NTL quote's Done, doneNtl: not in a cargo quote's plan.)
  const { click, core } = await clickPanel((record) =>
    Object.assign(record.coverage, { cargo: true, gl: false, ntl: false }),
  );
  // Nor one its words alone don't name (`near`: the Search beside Business type).
  expect(await click('BusinessOwnerInfo', 'Search')).toEqual([[], 0]);
  expect(await click('CoveragesRates', 'Done with this coverage')).toEqual([[], 0]);
  expect(await click('CoveragesRates', 'View bill plan options')).toEqual([['billPlan'], 1]);
  expect([...core.state.doneActions]).toEqual(['billPlan']);
});

// The end of a GEICO quote read like every other page: "Ready", "Moving on is yours" (the maintainer,
// 2026-10-23). Where TNI stops on a rater (the carrier's `finishedBy` action clicked on its step, nothing
// left for the agent), the dock and the strip say the quote is done.
test('the quote is done where TNI stops on the rater: the finishing action clicked on its step, nothing left', async () => {
  const { core, reportModel, reported } = await quotePanel({
    url: GEICO_QUOTE,
    step: 'Quote & Coverages',
  });
  const { state } = core;
  const { quoteFinished } = reportModel;
  expect(geico.finishedBy).toBe('printProposal');
  expect(geico.actions?.find((a) => a.id === 'printProposal')?.steps).toContain(
    'Quote & Coverages',
  );
  state.doneActions = new Set(['recalculate', 'printProposal']);
  const report = { fields: 12, filled: 12, left: 0, waiting: 0 };
  expect(quoteFinished(geico, report)).toBe(true);
  expect(quoteFinished(geico, { ...report, left: 1 }), 'something left for the agent').toBe(false);
  expect(quoteFinished(geico, { ...report, waiting: 1 }), 'a button left to click').toBe(false);
  expect(quoteFinished(geico, report, 'quote', 'Vehicles'), "another step's report").toBe(false);
  expect(
    quoteFinished(geico, report, 'quote', 'Quote & Coverages', new Set(['recalculate'])),
    'not printed yet',
  ).toBe(false);
  expect(
    quoteFinished(carrierOf({ name: 'Progressive', actions: [] }), report),
    'no finishing action on this rater',
  ).toBe(false);
  const prog = carrierOf({
    name: 'Progressive',
    finishedBy: 'print',
    actions: [{ id: 'print', page: 'CoveragesRates' }],
  });
  expect(quoteFinished(prog, report, 'CoveragesRates', undefined, new Set(['print']))).toBe(true);
  expect(
    quoteFinished(prog, report, 'Drivers', undefined, new Set(['print'])),
    "another page's report",
  ).toBe(false);
  // The dock says so, with the quote's summary to open (UX-05) and Fill this page again beside it;
  // the strip's Review page says Quote done.
  const { dock, note } = reported(report);
  expect([dock.phase, dock.eyebrow, dock.title, dock.button, dock.label, dock.alt]).toEqual([
    'finished',
    'Quote done',
    'The quote proposal is printed',
    'dock-summary',
    'Quote summary',
    'fill-again',
  ]);
  expect(dock.sub).toBe('This is where TNI stops on GEICO.');
  expect(note).toBe('Quote done');
  // An AI pick still waiting for the agent on the page: not done, for the dock and the strip alike.
  const sig = `7\n${panelPage(state.tab?.url)}\npick`;
  state.aiCache.set(sig, { done: 'auto', approved: false });
  const waiting = reported(report);
  expect([waiting.dock.phase, waiting.note]).not.toContain('finished');
  expect(waiting.note).toBe('1 AI pick to approve');
  state.aiCache.delete(sig);
  expect(reported(report).note).toBe('Quote done');
  // Nothing filled on the page yet: ready to fill, though the proposal was printed.
  expect(reported({ fields: 0 }).note).toBe('Ready to fill');
  state.doneActions.delete('printProposal');
  const yours = reported(report);
  expect(yours.dock.phase, "not printed: moving on is the agent's, as before").toBe('yours');
  expect(yours.note).not.toBe('Quote done');
});

// Review of PR #170: "Quote done" stayed after the agent changed the quote on the page once the
// proposal was printed (GEICO's Recalculate is clicked once a quote, so no fill re-rates or
// re-prints), and a fill the agent stopped after the print read as done too. The agent's change
// on the finishing step is marked with the done actions (`printProposal:changed`), until a fill
// clicks the action again.
test('an agent change on the finishing step after the print, or a stopped fill, is not "Quote done"', async () => {
  const panel = await quotePanel({ url: GEICO_QUOTE, step: 'Quote & Coverages' });
  const { core, coordinator, reportModel, reported, chrome } = panel;
  const { state } = core;
  const { quoteFinished } = reportModel;
  const { noteChangedAfterDone } = coordinator;
  const page = panelPage(GEICO_QUOTE);
  const kept = () =>
    chrome.api.storage.local.data.get(
      `doneActions:${panel.usageLog.currentSession()?.intakeId}:7`,
    ) ?? null;
  state.doneActions = new Set(['printProposal']);
  const report = { fields: 12, filled: 12, left: 0, waiting: 0 };
  expect(quoteFinished(geico, report)).toBe(true);
  expect(quoteFinished(geico, { ...report, stopped: true }), 'a fill the agent stopped').toBe(
    false,
  );
  // A change on another step, or on a rater without a finishing action, marks nothing.
  expect(noteChangedAfterDone(geico, page, 'Vehicles', 7)).toBe(false);
  expect(
    noteChangedAfterDone(
      carrierOf({ name: 'Progressive', actions: [] }),
      page,
      'Quote & Coverages',
      7,
    ),
  ).toBe(false);
  expect([...state.doneActions]).toEqual(['printProposal']);
  await settle();
  expect(kept(), 'nothing saved').toBe(null);
  // The agent changed a limit on Quote & Coverages after the print: marked, kept, not done.
  expect(noteChangedAfterDone(geico, page, 'Quote & Coverages', 7)).toBe(true);
  expect([...state.doneActions]).toEqual(['printProposal', 'printProposal:changed']);
  await settle();
  expect(kept()).toEqual(['printProposal', 'printProposal:changed']);
  expect(
    quoteFinished(geico, report),
    'the printed proposal is no longer the quote on the page',
  ).toBe(false);
  expect(noteChangedAfterDone(geico, page, 'Quote & Coverages', 7), 'marked once').toBe(false);
  // Before the print, a change marks nothing.
  state.doneActions = new Set();
  expect(noteChangedAfterDone(geico, page, 'Quote & Coverages', 7)).toBe(false);

  // Wired: the recorder's field_changes by the agent on the tab in front mark it, and the strip and
  // the dock follow at once; a change the page made itself doesn't.
  state.doneActions = new Set(['printProposal']);
  expect(reported(report).note).toBe('Quote done');
  const changed = (/** @type {boolean} */ agent) => {
    chrome.events.runtime.onMessage.fire(
      {
        ra: 'usage',
        event: 'field_changes',
        page,
        step: 'Quote & Coverages',
        forms: [],
        changes: [{ key: 'limit', label: 'Limit', before: '1', after: '2', agent }],
      },
      { tab: { id: 7, url: GEICO_QUOTE }, frameId: 0 },
      () => {},
    );
    return [state.steps.fill.note === 'Quote done', state.dock.phase === 'finished'];
  };
  expect(changed(false)).toEqual([true, true]);
  expect(changed(true)).toEqual([false, false]);
  expect([...state.doneActions]).toEqual(['printProposal', 'printProposal:changed']);
  // A fill that clicks the action again lifts the mark.
  const opts = { page, intake: state.intake, revision: state.intakeRevision };
  coordinator.rememberFill([reportOf({ fields: 1, actions: [{ id: 'printProposal' }] })], opts);
  expect([...state.doneActions]).toEqual(['printProposal']);
  expect(reported(report).note).toBe('Quote done');
});

// A fill waiting on GEICO's Recalculate, the premium or a quiet page read as stuck on "Working…"
// (the maintainer, 2026-10-23). The kit says what it waits on (`phase`), the live list's last row
// says it, and the dock names the long waits.
test('the live list and the dock say what the kit waits on (its phase), and a phase alone redraws them', async () => {
  const { live, core, coordinator, chrome } = await quotePanel({
    url: GEICO_QUOTE,
    step: 'Quote & Coverages',
  });
  const { phaseSaid } = live;
  expect(phaseSaid(null, 0)).toEqual(['Reading the page', 'Working…']);
  expect(phaseSaid(null, 3)).toEqual(['Next answer', 'Working…']);
  expect(phaseSaid({ name: 'premium' })).toEqual([
    'Waiting for the premium',
    'The rater is rating the quote…',
  ]);
  expect(phaseSaid({ name: 'helper', what: 'Recalculate' })[0]).toBe('Clicked: Recalculate');
  expect(phaseSaid({ name: 'waiting' })[0]).toBe('Waiting for the page');
  expect(phaseSaid({ name: 'continue' })[0]).toBe('Clicking Continue');
  // watchFill keeps the phase with the rows, and a changed phase alone is a change.
  const { state } = core;
  let phase = { name: 'reading', what: /** @type {string | null} */ (null) };
  quotePage(chrome, {
    frames: [
      {
        id: 0,
        doc: 'd0',
        kit: {
          progress: () => ({ frame: 'f', list: 'f:1', since: 0, rows: [], phase: { ...phase } }),
        },
      },
    ],
  });
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  put(state, { filling: true, fillingFor: { run: 'r1', tabId: 7, filled: 0, rows: [] } });
  const stop = coordinator.watchFill({ run: 'r1', tabId: 7, carrier: geico });
  const tick = async () => {
    await vi.advanceTimersByTimeAsync(500);
    await settle();
  };
  const began = state.fillingFor;
  const drawn = state.dock;
  await tick();
  expect(state.fillingFor?.phase).toEqual({ name: 'reading', what: null });
  // Drawn again: the dock is said anew (state.dock is assigned on each draw).
  expect(state.dock).not.toBe(drawn);
  // React PR 3: a new fillingFor is assigned (the live list redraws on it), the one before left as it was.
  expect(state.fillingFor).not.toBe(began);
  expect(began?.phase).toBeUndefined();
  const [read, dock] = [state.fillingFor, state.dock];
  await tick();
  expect(state.dock, 'the same phase: nothing redrawn').toBe(dock);
  expect(state.fillingFor, 'and nothing assigned').toBe(read);
  phase = { name: 'premium', what: null };
  await tick();
  expect(state.fillingFor?.phase?.name).toBe('premium');
  expect(state.dock).not.toBe(dock);
  stop();
  // The dock names the long waits; the wait after each answer keeps "Just filled" (no flicker).
  const title = (/** @type {{ name: string }} */ at) => {
    put(state, {
      fillingFor: { run: 'r1', tabId: 7, filled: 3, rows: [{ label: 'Liability' }], phase: at },
    });
    coordinator.renderDock();
    return state.dock.title;
  };
  expect(title({ name: 'premium' })).toBe('Waiting for the premium…');
  expect(title({ name: 'waiting' })).toBe('Just filled: Liability');
  expect([...live.DOCK_PHASES]).toEqual(['reading', 'helper', 'premium', 'continue']);
  for (const name of ['reading', 'helper', 'continue'])
    expect(title({ name }), name).toBe(`${phaseSaid({ name })[0]}…`);
  // The live list follows its last row only while the agent is at its end: test/panel/live-view.test.jsx.
  put(state, { filling: false, fillingFor: null });
});

/** The row client details say for a record path, or undefined. @param {Panel} panel @param {string} path */
const detailsRow = (panel, path) =>
  panel.core.state.details.sections.flatMap((s) => s.rows).find((r) => r.path === path);

/** An intake with only these parts of its record, as the panel holds one. @param {object} record @param {object} [more] */
const intakeOf = (record, more = {}) => ({
  record: {
    applicant: {},
    garaging: {},
    operations: {},
    coverage: {},
    drivers: [],
    vehicles: [],
    trailers: [],
    priorInsurance: [],
    ...record,
  },
  agentEdited: [],
  done: [],
  warnings: [],
  stats: { filled: 0 },
  fileName: 'client.pdf',
  ...more,
});

// The maintainer, 2026-11-07 (answer 1 on PR #367): "No" typed into the USDOT box in the panel is
// saved as no number, as the intake's own No: the box empty, noDot true, the note said, and the row
// and the checks said again.
test('a panel edit of "No" into the USDOT box saves no number, and says the row and the note again', async () => {
  const panel = await openPanel();
  const { core, record, chrome } = panel;
  const { state } = core;
  panel.usageLog.restoreSession({ id: 's1', intakeId: 'intake-1' });
  const logged = watchLog(panel);
  put(state, {
    intake: intakeOf({ applicant: { name: 'Acme', dot: '1234567', noDot: null } }),
    fieldRevs: new Map(),
  });
  record.render();
  record.renderSections();
  const edits = () => eventsOf(logged, 'intake_edit').map((e) => e.path);
  // What the panel drew last of the details and the checks, to see each said again.
  let [details, checks] = [state.details, plain(state.checks ?? null)];
  const row = () => detailsRow(panel, 'applicant.dot');

  await record.agentEdit('applicant.dot', 'No', 'text');
  const intake = state.intake;
  expect([intake.record.applicant.dot, intake.record.applicant.noDot, intake.agentEdited]).toEqual([
    null,
    true,
    ['applicant.dot'],
  ]);
  expect(intake.warnings.map((w) => [w.code, w.level])).toEqual([['dot.none', 'info']]);
  expect(
    state.fieldRevs.get('applicant.dot'),
    'its box is said again with the record value (details-view.jsx rev)',
  ).toBe(1);
  expect(state.details).not.toBe(details);
  expect([row()?.value, row()?.rev, row()?.empty], 'the box empty, its row kept in view').toEqual([
    '',
    1,
    false,
  ]);
  expect(plain(state.checks ?? null), 'the checks say the note').not.toEqual(checks);
  expect(edits()).toEqual(['applicant.dot']);

  [details, checks] = [state.details, plain(state.checks ?? null)];
  await record.agentEdit('applicant.dot', '7654321', 'text');
  expect(intake.record.applicant.dot, 'a number stays as typed').toBe('7654321');
  // Reviews of PR #376: the number clears the No and retires its note (rederive), said again.
  expect([
    intake.record.applicant.noDot,
    intake.warnings[0].msg.startsWith('No longer applies after your edit: '),
  ]).toEqual([null, true]);
  expect(state.details).not.toBe(details);
  expect(plain(state.checks ?? null)).not.toEqual(checks);
  expect(edits()).toEqual(['applicant.dot', 'applicant.dot']);
  // Review of PR #376 (CodeRabbit): words near a No ("none yet") are not one: kept as typed, no No.
  await record.agentEdit('applicant.dot', 'none yet', 'text');
  expect([
    intake.record.applicant.dot,
    intake.record.applicant.noDot,
    state.fieldRevs.get('applicant.dot'),
  ]).toEqual(['none yet', null, 1]);
  const stored = /** @type {{ record: { applicant: object } }} */ (
    chrome.api.storage.session.data.get('intake')
  );
  expect(stored.record.applicant, 'and saved').toMatchObject({ dot: 'none yet', noDot: null });
});

// Review of PR #170: a field the agent emptied in the drawer went with the blank ones (hidden at the
// next render, its focus with it), and a derived row vanished as the agent typed. The agent's own
// fields are never hidden, and a derived row that empties waits for the next render.
test('client details never hide a field the agent edited, and a derived row that empties stays until the next render', async () => {
  const panel = await openPanel();
  const { core, record } = panel;
  panel.usageLog.restoreSession({ id: 's1', intakeId: 'intake-1' });
  put(core.state, {
    intake: intakeOf(
      {
        applicant: { name: null, email: null, phone: 'kept' },
        operations: { radius: '250 miles', radiusMiles: 250 },
      },
      { agentEdited: ['applicant.name'] },
    ),
  });
  record.renderSections();
  const empty = (/** @type {string} */ path) => detailsRow(panel, path)?.empty;
  expect(empty('applicant.name'), 'emptied by the agent: shown').toBe(false);
  expect(empty('applicant.email'), 'blank on the intake: hidden unless flagged').toBe(true);
  expect(empty('applicant.phone')).toBe(false);
  // The miles worked out from the radius empty with it: their row, a derived one that just emptied,
  // stays until the drawer is said again without it.
  expect(empty('operations.radiusMiles')).toBe(false);
  await record.agentEdit('operations.radius', null, 'text');
  expect(core.state.intake.record.operations.radiusMiles ?? null).toBe(null);
  expect(empty('operations.radiusMiles')).toBe(false);
  record.renderSections();
  expect(empty('operations.radiusMiles')).toBe(true);
});

// TNI, 2026-10-27: the intake's dropdowns (business class, vehicle type, limits …) were plain text
// boxes in client details. They are the form's dropdown, a value off the list kept as written.
test("client details offer the intake form's dropdown options, and keep a value off the list", async () => {
  const panel = await openPanel();
  const { STATES } = await import('../../../src/util.js');
  const { SECTIONS, fieldInfo } = await import('../../../src/schema.js');
  put(panel.core.state, {
    intake: intakeOf({
      operations: { businessClass: 'Expediter' },
      vehicles: [{ type: 'Cargo Van' }],
      coverage: { autoLiabLimit: null },
      drivers: [{ licenseState: 'TX' }],
      applicant: { name: 'X' },
    }),
  });
  panel.record.renderSections();
  // Said as data: the box, its options and the value it shows (details-view.jsx picks that option:
  // test/panel/details-view.test.jsx).
  const input = (/** @type {string} */ path) =>
    /** @type {{ control: string, value: string, options: [string, string][] }} */ (
      detailsRow(panel, path)
    );
  const options = (/** @type {ReturnType<typeof input>} */ row) =>
    row.options.map(([value]) => [value, value !== '' && value === row.value]);
  const cls = input('operations.businessClass');
  expect(cls.control).toBe('select');
  expect(options(cls).slice(0, 3)).toEqual([
    ['', false],
    ['Expediter', true],
    ['Freight Hauler', false],
  ]);
  expect(options(input('vehicles[0].type')).slice(0, 3), 'off the list: kept, first').toEqual([
    ['', false],
    ['Cargo Van', true],
    ['Van', false],
  ]);
  expect(
    [
      options(input('coverage.autoLiabLimit')).filter(([, on]) => on),
      input('coverage.autoLiabLimit').value,
    ],
    'blank: nothing picked',
  ).toEqual([[], '']);
  expect(options(input('drivers[0].licenseState'))).toEqual([
    ['', false],
    ...Object.keys(STATES).map((code) => [code, code === 'TX']),
  ]);
  expect(input('applicant.name').control, 'a text box stays one').toBe('input');
  // Every choice field has its list.
  for (const s of SECTIONS)
    for (const [path, , kind] of s.fields)
      if (kind === 'choice')
        expect(
          /** @type {{ options?: string[] }} */ (fieldInfo(String(path))).options?.length,
          String(path),
        ).toBeGreaterThan(0);
});

// Client details: 96 fields on the sample intake, 44 px each, a third of them blank; the drawer was
// too long to scroll (the maintainer, 2026-10-23). Dense rows, sections that fold, and the blank
// fields hidden unless flagged, behind "Show N empty fields"; Show in client details brings one out.
test('client details hide the fields the intake leaves blank unless flagged, fold by section, and a jump brings a hidden field out', async () => {
  const css = panelStylesheet();
  expect(css).toMatch(
    /\.drawer-panel\[data-empty="hidden"\] \.field\.empty:not\(\.flagged\) \{ display: none; \}/,
  );
  const fieldHeight = Number(css.match(/\.field \{[^}]*min-height:\s*(\d+)px;/)?.[1]);
  expect(fieldHeight, 'dense .field min-height').toBeGreaterThan(0);
  expect(fieldHeight).toBeLessThanOrEqual(30);
  const panel = await openPanel();
  const { state } = panel.core;
  put(state, {
    intake: intakeOf(
      { applicant: { name: 'Acme' }, garaging: { city: 'Austin' }, drivers: [{ first: 'A' }] },
      { warnings: [{ code: 'x', level: 'check', path: 'garaging.zip', msg: 'Zip missing' }] },
    ),
    detailsClosed: new Set(['coverage']),
    showEmpty: false,
  });
  panel.record.render();
  panel.record.renderSections();
  const said = state.details;
  const section = (/** @type {string} */ id) => state.details.sections.find((s) => s.id === id);
  const rows = (/** @type {string} */ id) => (section(id)?.rows ?? []).filter((r) => r.path);
  const blank = said.sections
    .flatMap((s) => s.rows)
    .filter((r) => r.path && r.empty && !r.flagged).length;
  expect(blank).toBeGreaterThan(10);
  expect(said.toggle).toBe(`Show ${blank} empty fields`);
  expect(
    rows('garaging')
      .filter((r) => !r.empty || r.flagged)
      .map((r) => r.path)
      .sort(),
    'the answered field and the flagged blank one are shown',
  ).toEqual(['garaging.city', 'garaging.zip']);
  expect(section('garaging')?.flags).toBe(1);
  expect(section('garaging')?.hiddenSaid).toBe(`${rows('garaging').length - 2} empty`);
  expect(section('coverage')?.open, 'a section the agent folded stays folded').toBe(false);
  expect(section('drivers')?.rows[0].item).toBe('Driver 1');
  expect(
    said.sections.some((s) => s.id === 'vehicles'),
    'an empty list has no section',
  ).toBe(false);
  said.fold('coverage', true);
  expect(state.detailsClosed.has('coverage')).toBe(false);
  // Shown: every field, and the button says Hide.
  state.showEmpty = true;
  panel.record.renderSections();
  expect([state.details.toggle, state.details.showEmpty, section('garaging')?.hiddenSaid]).toEqual([
    'Hide empty fields',
    true,
    null,
  ]);

  // A jump to a blank field in a folded section shows the empty fields and opens the section; one to
  // a field in view, or to a flagged blank one, leaves the blank fields hidden.
  const shownAt = (/** @type {string} */ path, /** @type {string} */ id) => {
    state.showEmpty = false;
    state.detailsClosed = new Set([id]);
    flushSync(() => panel.record.renderSections());
    panel.record.jumpTo(path);
    const row = document.querySelector(`.field[data-path="${path}"]`);
    return [
      state.showEmpty,
      /** @type {HTMLDetailsElement | null} */ (document.querySelector(`.section[data-id="${id}"]`))
        ?.open,
      row?.classList.contains('pulse'),
    ];
  };
  expect(shownAt('coverage.autoLiabLimit', 'coverage')).toEqual([true, true, true]);
  expect(shownAt('garaging.city', 'garaging')).toEqual([false, true, true]);
  expect(shownAt('garaging.zip', 'garaging')).toEqual([false, true, true]);
});

// The maintainer, 2026-10-23: on GEICO's last steps, in a short popped-out window, the header and the
// client strip went out of view, and the panel began at the answers. A hidden overflow is still a
// scroll container, and a focus() or scrollIntoView() scrolled the body once the header, the client
// strip and the dock outgrew the window. The body is clipped, so nothing can scroll it; the dock
// gives way (and scrolls) instead, and the middle keeps a minimum.
test("nothing scrolls the panel's body: it is clipped, and the dock shrinks before the header goes", () => {
  const css = panelStylesheet();
  const start = css.indexOf('\nbody {');
  expect(start).toBeGreaterThan(-1);
  const body = css.slice(start, css.indexOf('\n}', start));
  expect(body).toMatch(/overflow: clip;/);
  expect(body).not.toMatch(/overflow: hidden/);
  expect(css).toMatch(/\.foot \{ flex: 0 1 auto; min-height: 0; overflow-y: auto;/);
  expect(css).toMatch(/\.view \{ position: relative; flex: 1; min-height: 96px;/);
  // W44-10 (AmWINS' declaration, 2026-10-26): body's overflow passes to the viewport, where clip is
  // hidden, which code still scrolls; html is clipped too. The middle is positioned, so the
  // screen-reader text in its rows (absolutely placed) doesn't make the document taller than the
  // window (npm run e2e:extension fails if the panel's document scrolls).
  expect(css).toMatch(/\nhtml \{[^}]*overflow: clip;/);
  // The PDF sheet is a column: its hint row comes and goes with a marked item, and with fixed grid
  // rows the whole-PDF view (no hint) had the footer over the page controls (zoom unreachable).
  expect(css).toMatch(/\.sheet-panel \{[^}]*display: flex; flex-direction: column;/);
  expect(css).not.toMatch(/grid-template-rows: auto auto minmax\(0, 1fr\) auto auto/);
  expect(css).toMatch(/\.pdf-scroll \{ flex: 1 1 auto; min-height: 0; overflow: auto;/);
});

/** An element of the panel's page. @param {string} id */
const el = (id) =>
  /** @type {HTMLElement & { disabled?: boolean }} */ (document.getElementById(id));

/**
 * The panel with an intake and its PDF, laid out as a browser does (pdfScreen): `file` is kept as a
 * loaded intake's is, and the places of its fields are read from it.
 * @param {File} file
 * @param {object} [more] the intake's own parts
 */
async function pdfPanel(file, more = {}) {
  const panel = await openPanel();
  const screen = pdfScreen();
  undo.push(screen.restore);
  const pdfjs = await import('../../../lib/pdf.min.mjs');
  const { readIntakePlaces } = await import('../../../src/intake.js');
  /** The intake's PDF from now on. @param {File} next */
  const keep = async (next) => {
    const bytes = new Uint8Array(await next.arrayBuffer());
    panel.core.state.intake.places = await readIntakePlaces(pdfjs, bytes.slice());
    await panel.pdfView.keepPdf(bytes);
  };
  put(panel.core.state, { intake: intakeOf({}, { fileName: 'acme.pdf', ...more }) });
  await keep(file);
  panel.record.render();
  /** The page drawn at the zoom shown. */
  const drawn = () =>
    vi.waitFor(() => {
      expect(panel.core.state.pdfSheet?.shown).toBe('page');
      expect(parseFloat(screen.canvas.style.width)).toBe(600 * (panel.core.state.pdf?.zoom ?? 0));
    }, PATIENT);
  return { ...panel, ...screen, keep, drawn };
}

const onePage = () =>
  intakePdf({ garaging_address: { value: '1 Main St, Austin, TX 78701', rect: [10, 10, 50, 20] } });

// The PDF sheet is drawn by pdf-sheet-view.jsx (React PR, 2026-11-01) from what openPdf and drawPdf
// say (state.pdfSheet); the page itself is still drawn by drawPdf on the sheet's canvas. What the
// sheet draws from that, and what each button asks: test/panel/pdf-sheet-view.test.jsx. Here, the
// real functions: what they say for a marked item, a PDF no longer kept or one that can't be read,
// the page copied onto the sheet's canvas, the marks drawn before the view moves to them, and the
// view's page and zoom assigned anew (so the sheet redraws), never reopened by a draw after Back.
test("the PDF sheet: what openPdf and drawPdf say, the page copied onto the sheet's canvas, and its buttons wired as before", async () => {
  const panel = await pdfPanel(onePage());
  const { core, pdfView, copies, canvas, scroll, keep, chrome } = panel;
  const { state } = core;
  const opener = el('step-check');
  opener.focus();

  // A check item marked on a one-page intake: at 200%, its label the title. The sheet is in view and
  // loading, at its start, before Back takes focus; then the page and its mark, then the view moves
  // to the mark.
  scroll.scrollTop = 99;
  const opening = pdfView.openPdf({
    path: 'garaging.state',
    label: 'Garaging state',
    kind: 'check',
  });
  expect([el('pdf-view').hidden, el('pdf-loading').hidden, el('pdf-sheet').hidden]).toEqual([
    false,
    false,
    true,
  ]);
  expect([scroll.scrollLeft, scroll.scrollTop, document.activeElement?.id]).toEqual([
    0,
    0,
    'pdf-back',
  ]);
  await opening;
  expect([state.pdf?.page, state.pdf?.zoom, state.pdf?.pages, state.pdf?.mark?.kind]).toEqual([
    0,
    2,
    1,
    'check',
  ]);
  expect(state.pdfReturn).toBe(opener);
  expect(plain(state.pdfSheet)).toEqual({
    title: 'Garaging state',
    name: 'Intake · marked',
    shown: 'page',
    error: null,
    hint: { kind: 'check', label: 'Garaging state', where: '', several: false },
    controls: {
      pages: '1 / 1',
      prev: false,
      next: false,
      zoomOut: true,
      zoomIn: true,
      fit: true,
      tab: true,
      focus: true,
      zoom: 200,
    },
    marks: [{ filled: false, left: 18, top: (800 - 20) * 2 - 2, width: 84, height: 24 }],
  });
  // The marks are drawn before the view moves to them: the mark stands in the middle of the view.
  expect(scroll.scrollTop).toBe(1558 - (400 - 24) / 2);
  // The page, drawn off screen at the panel's width times the zoom, copied onto the sheet's canvas.
  expect([canvas.width, canvas.height, canvas.style.width, canvas.style.height]).toEqual([
    1200,
    1600,
    '1200px',
    '1600px',
  ]);
  expect(copies).toEqual([[1200, 1600, 0, 0]]);

  // Zoom and page are assigned anew, so the sheet hears them; a step past the last page does nothing.
  let before = state.pdf;
  pdfView.pdfZoom(3);
  expect(state.pdf).not.toBe(before);
  expect([before?.zoom, state.pdf?.zoom, state.pdfSheet?.controls.zoom]).toEqual([2, 3, 300]);
  await panel.drawn();
  before = state.pdf;
  pdfView.pdfPage(1);
  expect(state.pdf, 'no page after the last').toBe(before);

  // The whole PDF on an intake of three pages: its name, at the page's width, no hint; Next to page 2.
  await keep(
    intakePdf(
      {
        garaging_address: { value: '1 Main St, Austin, TX 78701', page: 1, rect: [0, 0, 10, 10] },
        email: { value: 'a@b.test', page: 1, rect: [20, 20, 30, 30] },
      },
      { pages: 3 },
    ),
  );
  await pdfView.openPdf();
  expect([
    state.pdfSheet?.title,
    state.pdfSheet?.name,
    state.pdfSheet?.hint,
    state.pdfSheet?.marks.length,
  ]).toEqual(['Intake PDF', 'acme.pdf', null, 0]);
  expect(plain(state.pdfSheet?.controls)).toEqual({
    pages: '1 / 3',
    prev: false,
    next: true,
    zoomOut: false,
    zoomIn: true,
    fit: true,
    tab: true,
    focus: true,
    zoom: 100,
  });
  before = state.pdf;
  pdfView.pdfPage(1);
  expect(state.pdf).not.toBe(before);
  expect(state.pdf?.page).toBe(1);
  await settle();
  expect(state.pdfSheet?.controls.pages).toBe('2 / 3');
  expect([state.pdfSheet?.controls.prev, state.pdfSheet?.controls.next]).toEqual([true, true]);

  // A filled answer the agent corrected, worked out from two fields: its hint by its kind.
  state.intake.agentEdited = ['garaging.state'];
  await pdfView.openPdf({
    path: 'x',
    from: ['garaging.state', 'applicant.email'],
    label: 'Garaging',
    kind: 'filled',
  });
  expect(plain(state.pdfSheet?.hint)).toEqual({
    kind: 'edited',
    label: 'Garaging',
    where: ' on page 2',
    several: true,
  });
  expect(state.pdfSheet?.name).toBe('Intake, page 2 · marked');
  expect(state.pdfSheet?.marks.map((/** @type {{ filled: boolean }} */ m) => m.filled)).toEqual([
    true,
    true,
  ]);

  // Its buttons, wired as before: the zoom steps and Fit, Zoom to it, the pages, the full PDF in a
  // tab; Back, Close, the scrim and Escape close it.
  const zoomed = async (/** @type {string} */ id) => {
    el(id).click();
    await panel.drawn();
    return state.pdf?.zoom;
  };
  expect([
    await zoomed('pdf-zoom-in'),
    await zoomed('pdf-zoom-in'),
    await zoomed('pdf-zoom-out'),
    await zoomed('pdf-zoom-fit'),
  ]).toEqual([3, 4, 3, 1]);
  expect(await zoomed('pdf-focus'), 'Zoom to it: 200% at least').toBe(2);
  expect(scroll.scrollTop, 'at the marks').toBe((800 - 30) * 2 - 2 - (400 - 64) / 2);
  expect(
    [await zoomed('pdf-zoom-in'), await zoomed('pdf-focus')],
    'more than 200% is kept',
  ).toEqual([3, 3]);
  el('pdf-next').click();
  expect(state.pdf?.page).toBe(2);
  el('pdf-prev').click();
  expect(state.pdf?.page).toBe(1);
  const { createObjectURL } = URL;
  URL.createObjectURL = () => 'blob:intake';
  undo.push(() => {
    URL.createObjectURL = createObjectURL;
  });
  el('pdf-tab').click();
  await vi.waitFor(
    () => expect(chrome.callsTo('tabs.create')).toEqual([[{ url: 'blob:intake' }]]),
    PATIENT,
  );
  for (const close of ['pdf-back', 'pdf-close', 'pdf-scrim']) {
    await pdfView.openPdf();
    el(close).click();
    expect([state.pdf, el('pdf-view').hidden], close).toEqual([null, true]);
  }

  // A PDF no longer kept: said, nothing to page, zoom or mark, and no tab. One that can't be read:
  // said, and the tab can still try.
  put(state, { pdfBytes: null, pdfDoc: null });
  state.intake.pdfKept = false;
  await pdfView.openPdf();
  expect([state.pdfSheet?.shown, state.pdfSheet?.error, state.pdfSheet?.hint]).toEqual([
    'error',
    'This PDF is no longer kept. Load the same file again (Change file); your work stays.',
    null,
  ]);
  expect(
    ['prev', 'next', 'zoomOut', 'fit', 'zoomIn', 'focus', 'tab'].map(
      (k) => state.pdfSheet?.controls[k],
    ),
  ).toEqual(Array(7).fill(false));
  await pdfView.keepPdf(new TextEncoder().encode('not a PDF'));
  await pdfView.openPdf();
  expect([
    state.pdfSheet?.shown,
    state.pdfSheet?.error,
    state.pdfSheet?.controls.tab,
    state.pdfSheet?.controls.next,
  ]).toEqual(['error', 'Couldn’t show this PDF here. Open it in a new tab instead.', true, false]);
  pdfView.closePdf();

  // Back while the PDF is still opening: the draw that finishes after it doesn't open it again.
  await keep(onePage());
  opener.focus();
  const late = pdfView.openPdf();
  expect(state.pdf).not.toBe(null);
  pdfView.closePdf();
  await late;
  await settle();
  expect(state.pdf, 'closed stays closed').toBe(null);
  expect(document.activeElement, 'Back gives focus back where it was').toBe(opener);

  // Escape closes the layer in front: the sheet over client details, then the details, then the file
  // popover, counted only while it shows (Settings hides it), and Settings.
  const escape = () => {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    return [!!state.pdf, !!state.detailsOpen, state.fileConfirm ?? null, !!state.settingsOpen];
  };
  pdfView.openDetails();
  await pdfView.openPdf();
  expect(escape()).toEqual([false, true, null, false]);
  expect(escape()).toEqual([false, false, null, false]);
  el('clear-client').click();
  expect(state.fileConfirm).toBe('clear');
  expect(escape()).toEqual([false, false, null, false]);
  el('clear-client').click();
  await panel.record.openSettings();
  expect(state.settingsOpen).toBe(true);
  expect(escape(), 'hidden under Settings: Settings closes').toEqual([
    false,
    false,
    'clear',
    false,
  ]);
  expect(escape()).toEqual([false, false, null, false]);
});

// The intake PDF opened at 200%, and at a side panel's width the agent scrolled sideways to find
// anything (the maintainer, 2026-10-23). It opens at the panel's width; a marked item still at 200%;
// the page pans with left-click drag and zooms toward the cursor with the scroll wheel.
test("the PDF opens at the panel's width, a marked item at 200%, and pans or zooms with the wheel", async () => {
  const { core, pdfView, scroll, drawn } = await pdfPanel(onePage());
  const { state } = core;
  await pdfView.openPdf();
  expect(state.pdf?.zoom).toBe(1);
  expect(pdfView.PDF_FOCUS_ZOOM).toBe(2);
  await pdfView.openPdf({ path: 'garaging.state', label: 'Garaging state', kind: 'check' });
  expect(state.pdf?.zoom).toBe(2);
  // The sheet's own page area is the one wired: a drag pans it, the wheel zooms.
  const from = [scroll.scrollLeft, scroll.scrollTop];
  scroll.dispatchEvent(
    pointer('pointerdown', { button: 0, pointerId: 1, clientX: 50, clientY: 50 }),
  );
  scroll.dispatchEvent(
    pointer('pointermove', { pointerId: 1, clientX: 40, clientY: 45, buttons: 1 }),
  );
  expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([from[0] + 10, from[1] + 5]);
  scroll.dispatchEvent(pointer('pointerup', { pointerId: 1 }));
  const wheel = (/** @type {number} */ deltaY) => {
    const event = new WheelEvent('wheel', { deltaY, cancelable: true, bubbles: true });
    scroll.dispatchEvent(event);
    return [event.defaultPrevented, state.pdf?.zoom];
  };
  expect(wheel(0), 'nothing turned: the page scrolls as it would').toEqual([false, 2]);
  expect(wheel(-100)).toEqual([true, 3]);
  await drawn();
  pdfView.closePdf();
  expect(wheel(-100), 'no PDF open').toEqual([false, undefined]);
});

/** A pointer event on the PDF's page area. @param {string} type @param {PointerEventInit} init */
const pointer = (type, init) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, ...init });

// Review of PR #170: a drag whose pointerup the panel never heard (the button went up on the
// scrollbar, or in another window) left the page panning under a free mouse. The next move with
// no button held ends it, as does losing the pointer capture.
test('a PDF drag ends when the button is no longer held, or the capture is lost', async () => {
  const { core, pdfView, scroll, drawn } = await pdfPanel(onePage());
  const { state } = core;
  const send = (/** @type {string} */ type, /** @type {PointerEventInit} */ init) =>
    scroll.dispatchEvent(pointer(type, init));
  const panning = () => scroll.classList.contains('panning');
  scroll.getBoundingClientRect = () => new DOMRect(10, 20, 628, 400);
  // The right button, or no PDF, starts nothing.
  send('pointerdown', { button: 0, pointerId: 9, clientX: 0, clientY: 0 });
  expect(panning(), 'no PDF').toBe(false);
  await pdfView.openPdf();
  send('pointerdown', { button: 2, pointerId: 3, clientX: 0, clientY: 0 });
  expect(panning(), 'the right button').toBe(false);
  scroll.scrollTo(100, 100);
  send('pointerdown', { button: 0, pointerId: 1, clientX: 50, clientY: 50 });
  send('pointermove', { pointerId: 1, clientX: 40, clientY: 45, buttons: 1 });
  expect([scroll.scrollLeft, scroll.scrollTop, panning()]).toEqual([110, 105, true]);
  send('pointermove', { pointerId: 1, clientX: 0, clientY: 0, buttons: 0 });
  expect(
    [scroll.scrollLeft, scroll.scrollTop, panning()],
    'the button is up: the drag is over',
  ).toEqual([110, 105, false]);
  send('pointermove', { pointerId: 1, clientX: 0, clientY: 0, buttons: 1 });
  expect(scroll.scrollLeft, 'and stays over').toBe(110);
  send('pointerdown', { button: 0, pointerId: 2, clientX: 0, clientY: 0 });
  expect(panning()).toBe(true);
  send('lostpointercapture', { pointerId: 2 });
  expect(panning()).toBe(false);

  // The plain scroll wheel zooms toward the cursor, once per tick window: the point under it keeps its
  // place once the page is drawn at the new scale.
  let now = 1000;
  vi.useFakeTimers({ toFake: ['Date'], now });
  /** One wheel turn at a point of the window; whether the page's own scroll was prevented. @param {WheelEventInit} init */
  const wheel = (init) => {
    const event = new WheelEvent('wheel', { cancelable: true, bubbles: true, ...init });
    scroll.dispatchEvent(event);
    return event.defaultPrevented;
  };
  scroll.scrollTo(0, 0);
  // The page is 628 by 800 in view at 100%, 900 by 1200 at 150%.
  expect(wheel({ ctrlKey: false, deltaY: -100, clientX: 90, clientY: 70 })).toBe(true);
  expect(state.pdf?.zoom).toBe(1.5);
  // Rapid second tick within 120ms is prevented without skipping another step.
  vi.setSystemTime((now += 50));
  expect(wheel({ ctrlKey: false, deltaY: -100, clientX: 90, clientY: 70 })).toBe(true);
  expect(state.pdf?.zoom).toBe(1.5);
  await drawn();
  await settle();
  expect([scroll.scrollLeft, scroll.scrollTop].map((n) => Math.round(n * 100) / 100)).toEqual([
    Math.round(((80 / 628) * 900 - 80) * 100) / 100,
    (50 / 800) * 1200 - 50,
  ]);
  // After the debounce window, zooming out works too (with or without Ctrl).
  vi.setSystemTime((now += 150));
  const held = [(scroll.scrollLeft + 50) / 900, (scroll.scrollTop + 30) / 1200];
  expect(wheel({ ctrlKey: true, deltaY: 100, clientX: 60, clientY: 50 })).toBe(true);
  expect(state.pdf?.zoom).toBe(1);
  await drawn();
  await settle();
  expect(scroll.scrollLeft).toBeCloseTo(held[0] * 628 - 50, 5);
  expect(scroll.scrollTop).toBeCloseTo(held[1] * 800 - 30, 5);
  // Horizontal-only wheel (deltaY 0) is ignored.
  vi.setSystemTime((now += 150));
  expect(wheel({ ctrlKey: false, deltaY: 0, clientX: 60, clientY: 50 })).toBe(false);
  expect(state.pdf?.zoom).toBe(1);
  pdfView.closePdf();
});

const FAILED_STOP = 'stop unanswered: the fill’s call did not return within 3 s of Stop';
const errorsOf = (/** @type {Record<string, unknown>[]} */ logged) =>
  eventsOf(logged, 'fill_error').map((e) => e.error);

// A Stop the page never answered (runKit's rejection above) ends the fill as one that failed. It was
// handed on as a kit report of no fields, so the fill went through a finished fill's bookkeeping (the
// tab's layouts may be taken, its quote bound to the intake, the page one that fills by itself), and
// the usage log held an ordinary stopped run in place of the call that never returned.
test('a Stop the page never answers ends the fill as a failed one, with no report made up for it', async () => {
  for (const auto of [false, true]) {
    const which = auto ? 'a follow-up' : 'a fill the agent asked for';
    const t = await fillPanel();
    const { state } = t;
    state.quoteOwners.clear();
    if (auto) state.quoteOwners.set(7, 'intake-A');
    const before = await t.start(auto);
    await t.coordinator.stopFill();
    await vi.advanceTimersByTimeAsync(3000);
    await flush(20);
    const entry = state.reports.get(t.reportModel.currentReportKey());
    expect([entry?.fields, entry?.filled], `${which}: no report of its own`).toEqual(
      auto ? [1, 0] : [undefined, undefined],
    );
    if (auto) expect(entry, which).toBe(before);
    expect(state.layoutReadyTabs.size, `${which}: the fill didn't go through`).toBe(0);
    if (!auto)
      expect(
        [state.autoPages.size, state.quoteOwners.size],
        `${which}: the page isn't one that fills by itself, nor the quote this intake's by it`,
      ).toEqual([0, 0]);
    // No follow-up of a finished fill: nothing waits to fill the page again.
    await vi.advanceTimersByTimeAsync(5000);
    await flush();
    expect(t.fills.length, which).toBe(1);
    expect(entry?.error, which).toBe(
      'You stopped the fill, but the page didn’t answer: it may hold some of the answers. Check it, then fill again.',
    );
    expect(errorsOf(t.logged), which).toEqual([FAILED_STOP]);
    expect(eventsOf(t.logged, 'fill_run'), `${which}: not logged as a run`).toEqual([]);
    expect(state.autoPaused, `${which}: automatic filling pauses`).toBe(true);
    expect(state.filling, which).toBe(false);
  }
});

// `filling` let go of by an intake change (stopFillFirst) may be held by something else when the fill
// it was taken from ends, much later (a wedged call rejects as its page reloads). That fill's
// `finally` let go of it again whenever no fill was named (`fillingFor`, which a fill names only
// after its first waits and an AI apply or a row pick never does) and resumed the recorder under
// what was writing.
test("a fill an intake change let go of leaves the next holder's lock and the recorder alone as it ends", async () => {
  // Everything that takes `filling` lets go of it only while it still holds it: a fill the agent
  // asked for, a follow-up, the agent's pick from a row, the AI's answers going in.
  const question = {
    key: 'k1',
    label: 'Hauls freight?',
    controlKind: 'radio',
    options: ['Yes', 'No'],
  };
  const pickRow = async () => {
    const guard = /** @type {ReturnType<typeof gate<unknown>>} */ (gate());
    const t = await fillPanel({
      kit: { answerEdits: (/** @type {string} */ cmd) => (cmd === 'begin' ? guard.promise : []) },
    });
    void t.fill.rowActs.pickRow({ type: 'need', x: question }, 'Yes', {
      tabId: 7,
      page: '/quote-A',
      carrier: t.carrier,
    });
    await flush(20);
    return {
      ...t,
      fail: async () => {
        guard.fail(new Error('Frame was removed'));
        await flush(20);
      },
    };
  };
  const aiAnswers = async () => {
    const guard = /** @type {ReturnType<typeof gate<unknown>>} */ (gate());
    const t = await assistPanel({
      answerEdits: (/** @type {string} */ cmd) => (cmd === 'begin' ? guard.promise : []),
    });
    void t.assist();
    await flush(20);
    return {
      ...t,
      fail: async () => {
        guard.fail(new Error('Frame was removed'));
        await flush(20);
      },
    };
  };
  const filling = (/** @type {boolean} */ auto) => async () => {
    const t = await fillPanel();
    await t.start(auto);
    return { ...t, fail: () => t.reject(new Error('Frame was removed')) };
  };
  for (const [which, begin] of /** @type {const} */ ([
    ['a fill the agent asked for', filling(false)],
    ['a follow-up', filling(true)],
    ['a pick from a row', pickRow],
    ["the AI's answers", aiAnswers],
  ])) {
    const t = await begin();
    expect(
      [t.state.filling, typeof t.state.fillingLock],
      `${which}: holds the lock by its run`,
    ).toEqual([true, 'string']);
    expect(t.recorder(), which).toEqual(['pause']);
    // stopFillFirst let go of it, and an AI apply took it since.
    put(t.state, { filling: false, fillingLock: null, fillingFor: null });
    put(t.state, { filling: true, fillingLock: 'ai-apply' });
    await t.fail();
    expect([t.state.filling, t.state.fillingLock], `${which}: the apply still holds it`).toEqual([
      true,
      'ai-apply',
    ]);
    expect(t.recorder(), `${which}: the recorder stays paused under the apply`).toEqual(['pause']);
    // With nothing holding it since, it still resumes the recorder it paused.
    const u = await begin();
    put(u.state, { filling: false, fillingLock: null, fillingFor: null });
    await u.fail();
    expect(u.recorder(), which).toEqual(['pause', 'resume']);
    expect(u.state.filling, which).toBe(false);
    // Still its own as it ends: let go of.
    const v = await begin();
    await v.fail();
    expect([v.state.filling, v.state.fillingLock, v.recorder().at(-1)], which).toEqual([
      false,
      null,
      'resume',
    ]);
  }
});

// A call that gave up on a frame went on in the top frame alone, and nothing said so: a fill that took
// four seconds longer, or left a frame's questions unread, looked like any other in the usage log.
// Each fill logs what gave up on its tab since the last one, once, as a fill_error with its run.
test('a fill logs the calls that gave up on a frame of its tab, once, with its run', async () => {
  const filled = fillReport({
    filled: [
      { key: 'old-field', path: 'applicant.name', shown: 'Avery Freight', controlKind: 'select' },
    ],
    actions: [{ id: 'old-helper' }],
  });
  for (const auto of [false, true]) {
    const which = auto ? 'a follow-up' : 'a fill the agent asked for';
    const t = await fillPanel();
    for (const [tabId, what] of /** @type {const} */ ([
      [7, 'recorder injection'],
      [7, 'kit check'],
      [8, 'stop'],
    ]))
      t.core.noteFrameTimeout(tabId, what);
    await t.start(auto);
    // A follow-up that answers nothing logs no run of its own: what gave up is logged all the same.
    const report = auto ? { ...filled, filled: [], actions: [] } : filled;
    await t.release(report);
    const errors = eventsOf(t.logged, 'fill_error');
    expect(
      errors.map((e) => e.error),
      which,
    ).toEqual(['frame timeout: recorder injection, kit check']);
    if (auto) {
      expect(errors[0].run, which).toMatch(/^[0-9a-f-]{36}$/);
      expect(eventsOf(t.logged, 'fill_run'), which).toEqual([]);
    } else
      expect(errors[0].run, `${which}: the fill's own run`).toBe(
        eventsOf(t.logged, 'fill_run')[0].run,
      );
    expect(
      [...t.state.frameTimeouts.keys()],
      `${which}: another tab's wait for its own fill`,
    ).toEqual([8]);
    // Nothing gave up since: the next fill logs none.
    const u = await fillPanel();
    await u.start(auto);
    await u.release(report);
    expect(u.state.filling, which).toBe(false);
    expect(errorsOf(u.logged), which).toEqual([]);
  }
});

// An intake correction while a fill runs doesn't stop it: the fill goes on with the answers it
// started with (its plan was taken before the kit was asked), and its results are dropped as stale
// with a note that the page may hold the answers from before the correction.
test('a correction during a fill: the fill keeps the answers it started with, and the page is said to hold them', async () => {
  for (const auto of [false, true]) {
    const which = auto ? 'a follow-up' : 'a fill the agent asked for';
    const t = await fillPanel();
    const before = await t.start(auto);
    // agentEdit: the record changed in place, then intakeEdited.
    await t.record.agentEdit('applicant.name', 'Avery Freight Corrected', 'text');
    await t.release(
      fillReport({
        filled: [
          {
            key: 'old-field',
            path: 'applicant.name',
            shown: 'Avery Freight',
            controlKind: 'select',
          },
        ],
        actions: [{ id: 'old-helper' }],
      }),
    );
    expect(
      t.fills[0].plan.map((s) => s.value),
      'the kit was given the answers from before the correction',
    ).toEqual(['Avery Freight']);
    expect(t.state.filling, which).toBe(false);
    const entry = t.state.reports.get(t.reportModel.currentReportKey());
    expect(
      [t.state.filled.size, t.state.doneActions.size, t.state.tabSessions.size, entry?.fields],
      "nothing remembered or shown as the corrected intake's",
    ).toEqual([0, 0, 0, auto ? 1 : undefined]);
    if (auto) expect(entry, which).toBe(before);
    expect(
      [...t.state.reports.values()].filter((e) => e.error || e.notice).map((e) => e.tabId),
      which,
    ).toEqual([7]);
    expect(entry?.error ?? entry?.notice, which).toMatch(
      /^You corrected the intake during the fill: this page may hold answers from before the correction\./,
    );
    // None of a finished fill's follow-ups: the page isn't filled again by itself.
    await vi.advanceTimersByTimeAsync(5000);
    await flush();
    expect(t.fills.length, which).toBe(1);
  }
});

// The automatic fill carries its run id too, so a stop sent before it begins in a frame halts it
// there (the kit's stoppedRuns), as the agent's own fill does.
test('an automatic fill gives the kit its run id, for a stop sent before it begins', async () => {
  const t = await fillPanel();
  await t.start(true);
  await t.release(
    fillReport({
      filled: [
        { key: 'old-field', path: 'applicant.name', shown: 'Avery Freight', controlKind: 'select' },
      ],
    }),
  );
  expect(String(t.fills[0].options.run)).toMatch(/^[0-9a-f]{8}-[0-9a-f-]{27}$/);
  expect(t.fills[0].options.run, "the fill's own run").toBe(eventsOf(t.logged, 'fill_run')[0]?.run);
});

/** Never answered: a call held by a frame whose page doesn't load. */
const hangs = () => new Promise(() => {});

/** A panel and its tab's frames (quotePage), under faked timers. @param {Parameters<typeof quotePage>[1]} options */
async function framesPanel(options) {
  if (vi.isFakeTimers()) vi.clearAllTimers();
  else
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
  const panel = await loadPanel();
  const chrome = /** @type {import('./chrome-fake.js').FakeChrome} */ (panel.chrome);
  const page = quotePage(chrome, options);
  const { state } = panel.core;
  put(state, { intake: intakeOf({}) });
  return { ...panel, chrome, page, state };
}

/** What a kit call gave back in each frame. @param {{ result?: unknown }[]} results */
const given = (results) => results.map((r) => r.result ?? null);

/** The kit's own word in a frame, a function the page runs (it reads its frame's kit only). */
const kitValue = () => {
  const { __raterKit: kit } = /** @type {{ __raterKit?: { build?: string } }} */ (
    /** @type {unknown} */ (globalThis)
  );
  return kit ? `kit ${kit.build}` : null;
};

// Audit 2026-11-07 (FLOW-10, LIVE-03): every kit call put the 211 KB kit into every frame first,
// every 150 ms while a Continue's next step drew. It goes only into a frame without this build of it.
test('runKit puts the kit only into frames that lack this build, and calls again where a document was replaced meanwhile', async () => {
  /** Run as the call itself reaches the page, once. @type {(() => void) | null} */
  let beforeCall = null;
  const { fill, page } = await framesPanel({
    frames: [
      { id: 0, doc: 'd0', kit: null },
      { id: 1, doc: 'd1', kit: null },
    ],
    before: ({ func }) => {
      if (func === kitValue) {
        beforeCall?.();
        beforeCall = null;
      }
    },
  });
  const carrier = carrierOf({ id: 'amwins' });
  const read = async (/** @type {number[]} */ ...frameIds) =>
    given(await fill.runKit(1, carrier, kitValue, [], frameIds.length ? frameIds : undefined));
  /** The panel's calls into the page since the last look, less its at-once read of which frames have loaded. */
  const calls = () => page.seen.splice(0).filter((c) => !c.injectImmediately).length;
  // The first call: the kit goes into every frame (its build learned there).
  expect(await read()).toEqual(['kit b2', 'kit b2']);
  expect(page.injected).toEqual([[0, 1]]);
  // Then: no frame gets it again, call after call; two calls each, the check and the call.
  calls();
  for (let i = 0; i < 5; i++) expect(await read()).toEqual(['kit b2', 'kit b2']);
  expect([page.injected.length, calls()]).toEqual([1, 10]);
  // A frame's new document, and another's earlier build: only those get the kit.
  page.frames[1] = { id: 1, doc: 'd1b', kit: null };
  page.frames[0].kit = { version: 94, build: 'b1' };
  expect(await read()).toEqual(['kit b2', 'kit b2']);
  expect(page.injected.at(-1)).toEqual([0, 1]);
  page.frames[1] = { id: 1, doc: 'd1c', kit: null };
  await read();
  expect(page.injected.at(-1)).toEqual([1]);
  // The top frame's document replaced between the check and the call: it gets the kit, and the call again.
  const before = page.injected.length;
  beforeCall = () => {
    page.frames[0] = { id: 0, doc: 'd0b', kit: null };
  };
  expect(await read()).toEqual(['kit b2', 'kit b2']);
  expect(page.injected.slice(before)).toEqual([[0]]);
  // Asked for the top frame only: only it is checked and called.
  calls();
  expect(await read(0)).toEqual(['kit b2']);
  expect(calls()).toBe(2);
});

// runKit calls again only where a frame's call gave null: a call that answers for a frame without
// the kit (an empty list, false) would leave a document replaced meanwhile unread. Reading answers
// back and Show on page give null there (CodeRabbit on #394).
test('the answer read-back and Show on page give null in a frame without the kit, so runKit calls there again', async () => {
  const asked = /** @type {string[]} */ ([]);
  const kit = () => ({
    version: 94,
    build: 'b2',
    readBack: () => {
      asked.push('readBack');
      return [{ key: 'limit', label: 'Limit', shown: '$2,000,000' }];
    },
    reveal: () => {
      asked.push('reveal');
      return true;
    },
  });
  const t = await fillPanel();
  const answer = {
    type: 'answer',
    key: 'limit',
    field: 'Limit',
    value: '$1,000,000',
    changed: null,
  };
  const entry = { ...t.reported(), carrier: t.carrier, list: [answer] };
  t.state.reports.set(entry.key, entry);
  t.state.reportFor = entry;
  // The kit is in the page (its build known); then the page's document is replaced as each call reaches it.
  quotePage(t.chrome, { frames: [{ id: 0, doc: 'd0', kit: null }], kit });
  await t.fill.runKit(7, t.carrier, kitValue);
  const replaced = (/** @type {() => unknown} */ ask) => {
    const page = quotePage(t.chrome, {
      frames: [{ id: 0, doc: 'd1', kit: kit() }],
      kit,
      before: ({ func, injectImmediately }) => {
        // Past the check (the panel's read of the kit's version), the next call meets a new document, once.
        if (injectImmediately || !func || page.frames[0].doc === 'd2') return;
        if (page.seen.filter((c) => c.func && !c.injectImmediately).length === 2)
          page.frames[0] = { id: 0, doc: 'd2', kit: null };
      },
    });
    return Promise.resolve(ask())
      .then(() => flush(10))
      .then(() => page.injected);
  };
  expect(
    await replaced(() => t.fill.refreshAnswers()),
    'the kit goes into the new document',
  ).toEqual([[0]]);
  expect(
    asked.filter((what) => what === 'readBack'),
    'and it is asked there',
  ).toEqual(['readBack']);
  expect(answer.changed).toBe('Now on the page: $2,000,000');
  const row = { type: 'need', where: 'before', x: { key: 'limit', label: 'Limit' } };
  expect(
    await replaced(() =>
      t.fill.rowActs.showRow(row, { tabId: 7, page: '/quote-A', carrier: t.carrier }),
    ),
  ).toEqual([[0]]);
  expect(asked.filter((what) => what === 'reveal')).toEqual(['reveal']);
  expect(row.where, 'found there').toBe(null);
});

// Developer recording (docs/developer-recording.md): the trace goes into the recorded tab only, with
// the recorder whose readers it uses, and not once the recording is stopping.
test("the developer recording's trace is injected with the recorder, into the recorded tab only", async () => {
  // The carrier's page adapter goes in first.
  const withAdapter = { id: 'geico', pageAdapter: 'src/content/carriers/geico.js' };
  const { usage, state, page } = await framesPanel({});
  put(state, { tab: { id: 4, carrier: withAdapter }, filling: false, recording: null });
  await usage.ensureRecorder();
  put(state, { recording: { tabId: 4, stopping: false } });
  await usage.ensureRecorder();
  put(state, { tab: { id: 5, carrier: withAdapter } });
  await usage.ensureRecorder();
  put(state, { tab: { id: 4, carrier: { id: 'plain' } } });
  put(state.recording ?? {}, { stopping: true });
  await usage.ensureRecorder();
  expect(
    page.seen
      .filter((c) => c.files)
      .map((c) => [c.target.tabId, c.files?.map((f) => f.split('/').pop())]),
  ).toEqual([
    [4, ['geico.js', 'field-key.js', 'recorder.js']],
    [4, ['geico.js', 'field-key.js', 'recorder.js', 'trace.js']],
    [5, ['geico.js', 'field-key.js', 'recorder.js']],
    // A carrier without an adapter: none.
    [4, ['field-key.js', 'recorder.js']],
  ]);
});

test('runKit and ensureRecorder fall back to the top frame when allFrames hangs, and Stop unwinds a wedged fill', async () => {
  // Every frame read as loaded (the at-once read; framesReady has its own test, below): one stops answering after.
  // 1. ensureRecorder falls back to frameIds: [0] when allFrames: true times out.
  const rec = await framesPanel({
    before: ({ target, injectImmediately }) =>
      target.allFrames && !injectImmediately ? hangs() : undefined,
  });
  put(rec.state, { tab: { id: 4, carrier: { id: 'amwins' } }, filling: true });
  const timeouts = () => [...rec.state.frameTimeouts].map(([tabId, what]) => [tabId, [...what]]);
  const injecting = rec.usage.ensureRecorder();
  await vi.advanceTimersByTimeAsync(2500);
  await injecting;
  expect(rec.page.seen.filter((c) => c.files).map((c) => c.target)).toEqual([
    { tabId: 4, allFrames: true },
    { tabId: 4, frameIds: [0] },
  ]);
  expect(timeouts()).toEqual([[4, ['recorder injection']]]);
  // A pause or resume the page doesn't answer in time is noted too (3000 ms bound), and one it answers isn't.
  rec.chrome.answer.tabMessage = (_tab, message) =>
    /** @type {{ cmd: string }} */ (message).cmd === 'pause' ? hangs() : undefined;
  let told = false;
  const pausing = rec.usage.tellRecorder('pause').then(() => {
    told = true;
  });
  await vi.advanceTimersByTimeAsync(2999);
  expect([told, timeouts()]).toEqual([false, [[4, ['recorder injection']]]]);
  await vi.advanceTimersByTimeAsync(1);
  await pausing;
  expect(timeouts()).toEqual([[4, ['recorder injection', 'recorder pause']]]);
  await rec.usage.tellRecorder('resume');
  expect(timeouts()).toEqual([[4, ['recorder injection', 'recorder pause']]]);

  // 2. runKit falls back to frameIds: [0] when allFrames: true hangs on its check of the kit, and
  //    pressing Stop unwinds a wedged fill call once its grace runs out.
  const kit = await fillPanel({ kit: { fill: hangs } });
  const { state, chrome, carrier } = kit;
  const answered = chrome.answer.executeScript;
  /** The calls made, less the at-once read of the frames; Stop's by its own. @type {{ target: object, stop: boolean }[]} */
  const calls = [];
  chrome.answer.executeScript = (
    /** @type {import('./safety-08-helpers.js').Injection} */ injection,
  ) => {
    const stop = injection.args?.[0] === 'run-stuck';
    const atOnce = !!injection.injectImmediately;
    if (!atOnce || stop) calls.push({ target: injection.target, stop });
    // A frame stopped answering since it was read: every call made in all frames waits on it.
    return stop || (injection.target.allFrames && !atOnce)
      ? /** @type {ReturnType<typeof answered>} */ (hangs())
      : answered(injection);
  };
  put(state, { fillingFor: { run: 'run-stuck', tabId: 7, carrier, stopping: false } });
  const run = kit.fill.runKit(
    7,
    carrier,
    (/** @type {object[]} */ p, /** @type {{ run: string }} */ o) =>
      globalThis.__raterKit?.fill?.(/** @type {never} */ (p), /** @type {never} */ (o)),
    [[], { run: 'run-stuck' }],
  );
  // No report is made up for the call that never came back: it rejects as a Stop left unanswered.
  const unanswered = expect(run).rejects.toMatchObject({
    stopUnanswered: true,
    message: expect.stringMatching(/^stop unanswered: /),
  });
  // The check falls back and the fill's call begins; then Stop.
  await vi.advanceTimersByTimeAsync(4000);
  await flush();
  const stopping = kit.coordinator.stopFill();
  expect(el('fill-stop').disabled).toBe(true);
  await vi.advanceTimersByTimeAsync(3000);
  await Promise.all([unanswered, stopping]);
  expect([...state.frameTimeouts].map(([tabId, what]) => [tabId, [...what]])).toEqual([
    [7, ['kit check', 'stop']],
  ]);
  expect(calls[0]).toEqual({ target: { tabId: 7, allFrames: true }, stop: false });
  expect(calls[1]).toEqual({ target: { tabId: 7, frameIds: [0] }, stop: false });
  expect(calls.filter((c) => c.stop).map((c) => c.target)).toEqual([
    { tabId: 7, allFrames: true },
    { tabId: 7, frameIds: [0] },
  ]);
});

/**
 * Frames as they load, for the panel's at-once read (document.readyState and the address): `loading`,
 * `blank` (on its first, empty document), and `never`: a call made in that frame alone doesn't answer.
 * @typedef {{ id: number, doc: string, kit: Record<string, unknown> | null, loading?: boolean, blank?: boolean, never?: boolean }} LoadingFrame
 */

/**
 * quotePage's `before`, for frames still loading: the at-once read says each frame's own state, and a
 * frame asked by itself answers unless its page never loads (`pending`: those calls, by frame).
 * @param {() => LoadingFrame[]} frames
 */
function loadingFrames(frames) {
  const asked = /** @type {number[]} */ ([]);
  /** @type {Map<number, ReturnType<typeof gate<unknown>>>} */
  const pending = new Map();
  const before = (
    /** @type {import('./safety-08-helpers.js').Injection} */ {
      target,
      func,
      files,
      injectImmediately,
      args,
    },
  ) => {
    if (injectImmediately && func && !args) {
      expect(target.allFrames, 'the read is made in every frame, at once').toBe(true);
      return Promise.resolve(
        frames().map((f) => {
          vi.stubGlobal('document', { readyState: f.loading ? 'loading' : 'complete' });
          vi.stubGlobal('location', { href: f.blank ? 'about:blank' : 'https://carrier.test/' });
          try {
            return { frameId: f.id, documentId: f.doc, result: func() };
          } finally {
            vi.stubGlobal('document', page);
            vi.stubGlobal('location', address);
          }
        }),
      );
    }
    const [id, ...more] = target.frameIds ?? [];
    const f = frames().find((x) => x.id === id);
    if (id === undefined || more.length || files || !f || !(f.loading || f.blank)) return undefined;
    asked.push(id);
    if (!f.never) return Promise.resolve([{ frameId: id, result: true }]);
    const wait = /** @type {ReturnType<typeof gate<unknown>>} */ (gate());
    pending.set(id, wait);
    return wait.promise;
  };
  const [page, address] = [document, location];
  return { before, asked, pending };
}

// Review of #596: what runKit returns says when a frame was left out of the call, for the report.
test('runKit says on its results when a frame of the page was left out', async () => {
  const frames = /** @type {LoadingFrame[]} */ ([
    { id: 0, doc: 'd0', kit: null },
    { id: 5, doc: 'd5', kit: null },
  ]);
  const { fill } = await framesPanel({ frames, before: loadingFrames(() => frames).before });
  const carrier = carrierOf({ id: 'amwins' });
  expect((await fill.runKit(1, carrier, kitValue)).leftOut, 'every frame called').toBe(undefined);
  frames[1] = { id: 5, doc: 'd5b', kit: null, loading: true, never: true };
  const run = fill.runKit(1, carrier, kitValue);
  await vi.advanceTimersByTimeAsync(4000);
  const results = await run;
  expect([results.map((r) => r.frameId), results.leftOut]).toEqual([[0], true]);
  expect(
    (await fill.runKit(1, carrier, kitValue, [], [0])).leftOut,
    'the caller named the frames',
  ).toBe(undefined);
});

// Real Chromium, 2026-11-22: a call made in every frame comes back only once each frame's document
// has loaded, so an iframe whose page never answered held every fill, Stop and Clear, and with the
// calls bounded each one still waited four seconds and then went into the top frame alone. A read
// made at once says which frames may not have loaded; each of those is asked by itself, once, and one
// that doesn't answer is left out of the calls until it does.
test('the frames a call is made in leave out one whose document never loads, until it does', async () => {
  let frames = /** @type {LoadingFrame[]} */ ([
    { id: 0, doc: 'd0', kit: null },
    { id: 3, doc: 'd3', kit: null },
  ]);
  const { before, asked, pending } = loadingFrames(() => frames);
  const { core, chrome, state } = await framesPanel({ before });
  const noted = () => {
    const out = [...state.frameTimeouts].map(([tabId, what]) => [tabId, [...what]]);
    state.frameTimeouts.clear();
    return out;
  };
  // The panel told that a frame left out answered after all.
  const late = /** @type {number[]} */ ([]);
  core.whenFrameLate((tabId) => {
    late.push(tabId);
  });
  /** The frames ready, once the wait for `ms` is over. @param {number} [ms] */
  const ready = async (ms = 0) => {
    let out = /** @type {number[] | null | undefined} */ (undefined);
    core.framesReady(1).then((ids) => {
      out = ids;
    });
    await flush();
    if (ms) {
      await vi.advanceTimersByTimeAsync(ms - 1);
      expect(out, `waited for ${ms} ms`).toBe(undefined);
      await vi.advanceTimersByTimeAsync(1);
      await flush();
    }
    return out;
  };
  // Every frame loaded: all are called as one, and none is asked by itself.
  expect(await ready()).toBe(null);
  expect(asked).toEqual([]);
  // A frame still on its first, empty document whose page never answers (5), one still loading that
  // never ends (6), an empty one that is just empty (7) and one loading that answers (8).
  frames = [
    { id: 0, doc: 'd0', kit: null, loading: true },
    { id: 3, doc: 'd3', kit: null },
    { id: 5, doc: 'd5', kit: null, blank: true, never: true },
    { id: 6, doc: 'd6', kit: null, loading: true, never: true },
    { id: 7, doc: 'd7', kit: null, blank: true },
    { id: 8, doc: 'd8', kit: null, loading: true },
  ];
  expect(await ready(4000), 'the top frame is never left out').toEqual([0, 3, 7, 8]);
  expect(
    asked.splice(0),
    'only the frames that may not have loaded are asked, and never the top one',
  ).toEqual([5, 6, 7, 8]);
  expect(noted()).toEqual([[1, ['frame not ready']]]);
  // From then on neither is waited for, nor asked again, and the ones that answered aren't either.
  expect(await ready(), 'no wait').toEqual([0, 3, 7, 8]);
  expect([asked.splice(0), noted()]).toEqual([[], []]);
  // The empty frame's page came in the end: its own call comes back, and it is called again.
  expect(late, 'a frame that answered in time is no news').toEqual([]);
  pending.get(5)?.open([{ frameId: 5, result: true }]);
  await flush();
  expect(late, 'the panel is told, so the recorder goes into it').toEqual([1]);
  expect(await ready()).toEqual([0, 3, 5, 7, 8]);
  // A frame that went (its call rejects) isn't remembered as stuck: a document there is asked anew.
  pending.get(6)?.fail(new Error('Frame with ID 6 was removed.'));
  await flush();
  expect(late, 'and a frame that went is no news').toEqual([1]);
  frames = frames.map((f) => ({ ...f, never: false }));
  expect(await ready()).toBe(null);
  expect(asked.splice(0)).toEqual([6]);
  // An empty frame is waited for as long as a loading one: its page may only be slow.
  frames = [
    { id: 0, doc: 'd0', kit: null },
    { id: 9, doc: 'd9', kit: null, blank: true, never: true },
  ];
  expect(await ready(4000)).toEqual([0]);
  // No page to ask (a tab gone, a page the extension can't script): the call itself says so.
  chrome.answer.executeScript = () => Promise.reject(new Error('No tab with id: 1'));
  expect(await ready()).toBe(null);
});

// What the calls made in every frame do with the frames read as loaded (framesReady): they go into
// those; a caller's own frames are its own. A frame named in a call went meanwhile: Chrome refuses the
// whole call (real Chromium, 2026-11-22: "No frame with id 6 in tab with id …", where a call in every
// frame has one frame less), so the frames are read again, once, and the call made in those.
test('the frames a call is made in leave out one whose document never loads, until it does (part 2)', async () => {
  let frames = /** @type {LoadingFrame[]} */ ([]);
  /** A frame gone by the time a call names it (`with` another), at the panel's check or the call itself. @type {{ id: number, at: 'check' | 'call', with?: number } | null} */
  let going = null;
  const loading = loadingFrames(() => frames);
  const calls = /** @type {[string, number[] | 'all'][]} */ ([]);
  const start = async (/** @type {LoadingFrame[]} */ list) => {
    frames = list;
    const t = await framesPanel({
      before: (injection) => {
        const own = loading.before(injection);
        if (own !== undefined) return own;
        if (injection.injectImmediately) return undefined;
        const { target, func, files } = injection;
        const what = files ? 'files' : func === kitValue ? 'call' : 'check';
        calls.push([what, target.frameIds ?? 'all']);
        if (going && target.frameIds?.includes(going.id) && (files || what === going.at)) {
          const { id, with: other } = going;
          frames = frames.filter((f) => f.id !== id && f.id !== other);
          return Promise.reject(new Error(`No frame with id ${id} in tab with id 4`));
        }
        t.page.frames = frames;
        return undefined;
      },
    });
    t.page.frames = frames;
    return t;
  };
  const kit = { version: 94, build: 'b2' };
  // A frame that never loads (9) has the others named in each call.
  const stuck = (/** @type {number[]} */ ...ids) => [
    ...ids.map((id) => ({ id, doc: `d${id}`, kit: { ...kit } })),
    { id: 9, doc: 'd9', kit: null, loading: true, never: true },
  ];
  const carrier = carrierOf({ id: 'amwins' });
  const t = await start(stuck(0, 5, 6));
  const first = t.fill.runKit(4, carrier, kitValue);
  await vi.advanceTimersByTimeAsync(4000);
  expect(
    (await first).map((r) => r.frameId),
    'the frames that loaded',
  ).toEqual([0, 5, 6]);
  calls.length = 0;
  going = { id: 6, at: 'check' };
  expect((await t.fill.runKit(4, carrier, kitValue)).map((r) => r.frameId)).toEqual([0, 5]);
  expect(calls.splice(0)).toEqual([
    ['check', [0, 5, 6]],
    ['check', [0, 5]],
    ['call', [0, 5]],
  ]);
  // And where it went between the check and the call itself.
  going = { id: 5, at: 'call' };
  expect((await t.fill.runKit(4, carrier, kitValue)).map((r) => r.frameId)).toEqual([0]);
  expect(calls.splice(0)).toEqual([
    ['check', [0, 5]],
    ['call', [0, 5]],
    ['call', [0]],
  ]);
  // A caller's own frames aren't read again: its error is its own.
  frames = stuck(0, 5);
  await expect(t.fill.runKit(4, carrier, kitValue, [], [5])).rejects.toThrow(/No frame with id 5/);
  expect(calls.splice(0)).toEqual([
    ['check', [5]],
    ['call', [5]],
  ]);

  // The recorder's injection, the same; with no frame left out any more, it goes into all.
  put(t.state, { tab: { id: 4, carrier }, filling: true });
  frames = stuck(0, 6);
  going = null;
  await t.usage.ensureRecorder();
  expect(calls.splice(0), 'the frames that loaded').toEqual([['files', [0, 6]]]);
  going = { id: 6, at: 'check', with: 9 };
  await t.usage.ensureRecorder();
  expect(calls.splice(0)).toEqual([
    ['files', [0, 6]],
    ['files', 'all'],
  ]);
  // Stop and the fill's progress go in at once, which waits on no frame.
  const f = await fillPanel();
  await f.start(false);
  await vi.advanceTimersByTimeAsync(500);
  const { run } = /** @type {{ run: string }} */ (f.state.fillingFor);
  await f.coordinator.stopFill();
  const atOnce = f.page.seen.filter((c) => c.args && c.injectImmediately);
  expect(atOnce.map((c) => [c.target, c.args])).toEqual([
    [{ tabId: 7, allFrames: true }, [{}]],
    [{ tabId: 7, allFrames: true }, [run]],
  ]);
  await f.release(fillReport());
});

/** A panel's timers, faked from here (its clock too); promise jobs and setImmediate stay real. */
const fakeClock = () =>
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });

/**
 * A panel open on a Progressive quote tab (4) with client Sam Sampleton's intake, ready to record:
 * `order` holds what the recording does to the world outside, as it happens: its orders to the page's
 * trace, the trace going in, the files it writes, the zip downloaded, the panel's hand-over and close.
 * @param {{ files?: boolean, search?: string }} [options] files: whether the browser has a private file system
 */
async function recordPanel({ files = true, search = '' } = {}) {
  const order = /** @type {string[]} */ ([]);
  const written = /** @type {Map<string, string>} */ (new Map());
  if (files)
    undo.push(
      privateFiles((path, text) => {
        written.set(path, text);
        if (path.endsWith('recording.json')) order.push('store');
      }).remove,
    );
  const chrome = makeChrome();
  const panel = await openPanel({ chrome, search });
  const { state } = panel.core;
  quotePage(chrome, {
    before: ({ files: put_, target }) => {
      if (put_?.some((f) => f.endsWith('trace.js'))) order.push(`inject:${target.tabId}`);
    },
  });
  chrome.answer.tabMessage = (tabId, message) => {
    const { ra, cmd } = /** @type {{ ra: string, cmd: string }} */ (message);
    if (ra === 'trace') order.push(`trace:${cmd}:${tabId}`);
  };
  chrome.answer.runtimeMessage = (message) => {
    if (/** @type {{ event?: string }} */ (message).event === 'handoff') order.push('handoff');
  };
  const { createObjectURL, revokeObjectURL } = URL;
  const { click } = HTMLAnchorElement.prototype;
  /** The zips saved to Downloads. @type {Blob[]} */
  const zips = [];
  Object.assign(URL, {
    createObjectURL: (/** @type {Blob} */ blob) => {
      zips.push(blob);
      return 'blob:recording';
    },
    revokeObjectURL: () => {},
  });
  HTMLAnchorElement.prototype.click = function clicked() {
    if (this.download) order.push(`download:${this.download}`);
    else click.call(this);
  };
  undo.push(() => {
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    HTMLAnchorElement.prototype.click = click;
  });
  panel.usageLog.restoreSession({ id: 'session-1', intakeId: 'intake-1' });
  put(state, {
    intake: intakeOf({ applicant: { name: 'Sam Sampleton' } }),
    tab: { id: 4, url: quoteUrl('AddVehicle'), carrier: progressive },
    switches: {
      autoPages: false,
      autoFollowUps: true,
      autoAdvance: true,
      checkBeforeContinue: false,
    },
  });
  const { startRecording } = panel.devRecording;
  /** Starts recording; the recording as the panel holds it. */
  const record = async () => {
    await startRecording();
    return /** @type {NonNullable<typeof state.recording>} */ (state.recording);
  };
  /** The page's trace sends its events. @param {object} message @param {number} [tabId] @param {number} [frameId] */
  const trace = (message, tabId = 4, frameId = 0) => {
    const replies = /** @type {unknown[]} */ ([]);
    chrome.events.runtime.onMessage.fire(
      { ra: 'trace', events: [], ...message },
      { tab: { id: tabId }, frameId },
      (/** @type {unknown} */ r) => {
        replies.push(r);
      },
    );
    return replies;
  };
  return { ...panel, chrome, state, order, written, zips, record, trace };
}

test("the panel keeps only the recorded tab's trace events, redacted with their frame and a fill by their time, and says it took them", async () => {
  const { state, record, trace, chrome, devRecording } = await recordPanel();
  const click = (
    /** @type {number} */ t,
    /** @type {string} */ label,
    /** @type {object} */ more = {},
  ) => ({ kind: 'click', t, text: label, ...more });
  expect(trace({ events: [click(1, 'x')] }), 'no recording runs').toEqual([]);
  // A fill ran from 3 to 5: the panel gets the batch afterwards, and still dates each event.
  const rec = await record();
  put(rec, { fills: [{ start: 3, end: 5 }], carrier: geico });
  expect(trace({ events: [click(2, 'Sam Sampleton')] }, 5), "another tab's").toEqual([]);
  expect(trace({ ra: 'usage', events: [click(3, 'Sam Sampleton')] }), "the recorder's").toEqual([]);
  expect(
    trace(
      {
        events: [
          click(4, 'Sam Sampleton', { step: 'About Sam Sampleton' }),
          click(6, 'x', { step: 'Vehicles' }),
        ],
        dropped: 3,
      },
      4,
      2,
    ),
    'only the batch it kept is answered',
  ).toEqual([{ ok: true }]);
  const kept = (await rec.store.events()).filter((e) => ['click', 'gap'].includes(e.kind));
  expect(
    kept.map((e) => [
      e.kind,
      e.t < 10 ? e.t : 'now',
      e.frame,
      e.filling ?? null,
      e.text ?? null,
      e.dropped ?? null,
    ]),
  ).toEqual([
    ['click', 4, 2, true, '[client]', null],
    ['click', 6, 2, null, 'x', null],
    ['gap', 'now', 2, null, null, 3],
  ]);
  expect(
    kept.map((e) => e.step ?? null),
    "steps go through the carrier's step names",
  ).toEqual([null, 'Vehicles', null]);

  // Settings draws its card, and the footer its pill, with the recording's buttons wired, where the
  // build may record: an unpacked or source copy (canRecord), in the extension.
  expect(el('devrec').hidden).toBe(false);
  expect(
    chrome.events.runtime.onMessage.hasListener(/** @type {never} */ (devRecording.onTraceMessage)),
    'its trace is taken',
  ).toBe(true);
  await settle();
  expect(el('recording-root').querySelector('#devrec-pill')).not.toBe(null);
  expect(el('devrec-stop').hidden).toBe(false);
  fakeClock();
  el('devrec-pill-stop').click();
  expect(rec.stopping).toBe(true);
  await vi.advanceTimersByTimeAsync(600);
  await flush(20);
  expect(state.recording).toBe(null);
  expect(el('devrec-start').hidden).toBe(false);
  el('devrec-start').click();
  await flush(20);
  expect(state.recording?.tabId, 'Record this quote starts one').toBe(4);
  el('devrec-stop').click();
  expect(state.recording?.stopping).toBe(true);
  await vi.advanceTimersByTimeAsync(600);
  await flush(20);
  expect(state.recording).toBe(null);
  vi.useRealTimers();
});

test("the panel keeps only the recorded tab's trace events, redacted with their frame and a fill by their time, and says it took them (part 2)", async () => {
  // A build that may not record (the store's; here the panel outside the extension): no card, no
  // pill, and no trace taken.
  const { canRecord } = await import('../../../src/recording.js');
  expect(['source', 'unpacked', 'store'].map((channel) => canRecord(channel))).toEqual([
    true,
    true,
    false,
  ]);
  const panel = await openPreview();
  expect(el('devrec').hidden).toBe(true);
  put(panel.core.state, { devrec: { on: true, pill: '0:01' } });
  await settle();
  expect(el('recording-root').querySelector('#devrec-pill')).toBe(null);
});

// Review of PR #166: the developer recording ends with its client and its panel, and starts clean.
test('a panel that pops out or docks stops and saves its recording first', async () => {
  const { state, record, order, chrome } = await recordPanel();
  chrome.setCurrentTab({ id: 60 });
  chrome.openTab({ id: 60 });
  await record();
  order.length = 0;
  fakeClock();
  // A newer copy of the panel opens in its own window: this one gives way.
  chrome.events.runtime.onMessage.fire(
    { ra: 'panel', event: 'opened', id: 'window', at: Date.now() + 1000, popped: true },
    {},
    () => {},
  );
  await flush(10);
  expect(
    [state.closing, chrome.callsTo('tabs.remove').length],
    'not closed while the recording stops',
  ).toEqual([true, 0]);
  await vi.advanceTimersByTimeAsync(600);
  await flush(20);
  expect(order.map((what) => what.split(':')[0])).toEqual(['trace', 'download', 'handoff']);
  expect(state.recording).toBe(null);
  expect(state.devrec?.status).toMatch(/recording stopped/);
  expect(chrome.callsTo('tabs.remove'), 'then it closes').toEqual([[60]]);
  vi.useRealTimers();
});

test('a new recording first stops a trace a closed panel left in the tab', async () => {
  Object.defineProperty(navigator, 'userAgentData', {
    value: { platform: 'Windows' },
    configurable: true,
  });
  undo.push(() => {
    Reflect.deleteProperty(navigator, 'userAgentData');
  });
  const { record, order, written, coordinator } = await recordPanel();
  await record();
  expect(order).toEqual(['trace:stop:4', 'store', 'inject:4']);
  // REC-10 (audit 2026-11-07): what the run needs to be reproduced, beside the build.
  const manifest = JSON.parse(
    [...written].find(([path]) => path.endsWith('recording.json'))?.[1] ?? '{}',
  );
  // (The rules' fingerprint is written into a packaged build only; this copy, the source, has none.)
  expect(Object.keys(manifest)).toContain('rules');
  expect([
    manifest.session,
    manifest.intake,
    manifest.rules,
    manifest.defaultsHash,
    manifest.settings,
    manifest.platform,
  ]).toEqual([
    'session-1',
    'intake-1',
    coordinator.rulesFingerprint(),
    null,
    { autoAdvance: true, autoFollowUps: true, autoPages: false, checkBeforeContinue: false },
    'Windows',
  ]);
});

test("the recording's manifest names the trace and recorder its top frame's first batch came from", async () => {
  const { record, trace } = await recordPanel();
  const { store } = await record();
  expect(store.manifest.versions).toEqual({ trace: null, recorder: null });
  trace({ v: 2, recorder: 12 }, 4, 3);
  expect(store.manifest.versions, "a frame's is not the page's").toEqual({
    trace: null,
    recorder: null,
  });
  trace({ v: 2, recorder: 12 });
  trace({ v: 3, recorder: 13 });
  expect(store.manifest.versions).toEqual({ trace: 2, recorder: 12 });
});

test("a recording started during a fill begins with that fill, so its end isn't one without a start", async () => {
  const { state, record } = await recordPanel();
  put(state, { fillingKind: 'pick' });
  state.filling = true;
  const rec = await record();
  // What went in, on the store's span and the recording's own entry alike (#412 review).
  expect(
    (await rec.store.events())
      .filter((e) => e.kind === 'fill')
      .map((e) => [e.kind, e.on, e.t, e.frame, e.what]),
  ).toEqual([['fill', true, rec.started, 0, 'pick']]);
  expect(rec.fills).toEqual([{ start: rec.started, end: null, what: 'pick' }]);
  state.filling = false;
});

test('a recording kept in memory only that could not be saved is said to be lost, not kept', async () => {
  for (const files of [false, true]) {
    const { state, record, order, devRecording } = await recordPanel({ files });
    await record();
    URL.createObjectURL = () => {
      throw new Error('no space');
    };
    fakeClock();
    const stopping = devRecording.stopRecording();
    await vi.advanceTimersByTimeAsync(600);
    await stopping;
    vi.useRealTimers();
    expect(order.filter((what) => what.startsWith('download'))).toEqual([]);
    expect(state.devrec?.status).toMatch(/Couldn't save the recording: no space/);
    if (files) expect(state.devrec?.status, 'one on disk stays').toMatch(/stays in the browser/);
    else {
      expect(state.devrec?.status).not.toMatch(/stays in the browser/);
      expect(state.devrec?.status).toMatch(/lost/);
    }
  }
});

test("loading another client's intake stops and saves the recording, redacted with the first client's", async () => {
  const { state, record, order, chrome, intake, trace, zips } = await recordPanel();
  await intake.loadFile(pdfFile('sample-intake.pdf'));
  await settle();
  put(state, { tab: { id: 4, url: quoteUrl('AddVehicle'), carrier: progressive } });
  expect(state.intake.record.garaging.state).toBe('IL');
  const rec = await record();
  // The same PDF again keeps the recording: the same client.
  await intake.loadFile(pdfFile('sample-intake.pdf'));
  await settle();
  expect([state.recording, rec.stopping]).toEqual([rec, false]);
  expect(state.clientNote, 'and is said to be, as a file loaded again, not a New quote').toBe(
    'Same intake.',
  );
  order.length = 0;
  const at = /** @type {unknown[]} */ ([]);
  const { tabMessage } = chrome.answer;
  chrome.answer.tabMessage = (tabId, message, options) => {
    if (/** @type {{ ra: string }} */ (message).ra === 'trace') {
      at.push(state.intake?.record.garaging.state);
      // The trace sends what it still holds as it stops.
      trace({ events: [{ kind: 'click', t: 1, text: 'Sample Expedite LLC' }] });
    }
    return tabMessage(tabId, message, options);
  };
  fakeClock();
  await runClock(intake.loadFile(pdfFile('multi-vehicle-intake.pdf')));
  vi.useRealTimers();
  expect(at, 'stopped while the first client was still the intake').toEqual(['IL']);
  expect(state.intake.record.garaging.state).toBe('FL');
  expect(order.map((what) => what.split(':')[0])).toEqual(['trace', 'download']);
  expect(state.devrec?.status).toMatch(/recording stopped/);
  const saved = Object.entries(unzipSync(new Uint8Array(await zips[0].arrayBuffer()))).find(
    ([name]) => name.endsWith('/events.jsonl'),
  );
  const events = strFromU8(saved?.[1] ?? new Uint8Array())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(events.filter((e) => e.kind === 'click').map((e) => e.text)).toEqual(['[client]']);
});

const SAMPLE = 'sample-intake.pdf'; // Illinois
const OTHER = 'multi-vehicle-intake.pdf'; // Florida, another client

test('a profile still waiting when another intake is loaded goes to its own quote, and its timer is gone', async () => {
  const panel = await openPanel();
  const {
    intake,
    record,
    usageLog,
    core: { state },
  } = panel;
  const logged = watchLog(panel);
  await intake.loadFile(pdfFile(SAMPLE));
  const first = usageLog.currentSession()?.id;
  fakeClock();
  await record.agentEdit('garaging.state', 'OK', 'text');
  expect(intake.profileTimer, 'the corrected profile waits').not.toBe(null);
  await runClock(intake.loadFile(pdfFile(OTHER)));
  const second = usageLog.currentSession()?.id;
  expect(second).not.toBe(first);
  const seen = () =>
    logged
      .filter((e) => ['intake_loaded', 'intake_profile', 'intake_closed'].includes(String(e.type)))
      .map((e) => [
        e.type,
        e.session,
        /** @type {{ state?: string } | undefined} */ (e.business)?.state ?? null,
      ]);
  const expected = [
    ['intake_loaded', first, null],
    ['intake_profile', first, 'IL'],
    ['intake_profile', first, 'OK'],
    ['intake_closed', first, null],
    ['intake_loaded', second, null],
    ['intake_profile', second, 'FL'],
  ];
  expect(seen()).toEqual(expected);
  // No timer outlives the switch: the new client's profile, changed meanwhile, isn't logged by it.
  expect(intake.profileTimer).toBe(null);
  state.intake.record.garaging.state = 'GA';
  await vi.advanceTimersByTimeAsync(20_000);
  await flush();
  expect(seen()).toEqual(expected);
  vi.useRealTimers();
});

// Audit 2026-11-07, FLOW-02: Clear and Change file let a running fill go on entering the earlier
// intake's answers for the rest of its rounds. Now the fill, on any tab, gets Stop's stop first and
// is waited for, with no fill starting meanwhile (`resetting`), before the intake changes.
/**
 * The panel with a client loaded and a tab (4) in front, while a fill runs on another (9): it ends
 * a little after its stop reaches the page, unless `ends` is off. Clock faked.
 */
async function changePanel({ ends = true } = {}) {
  vi.useRealTimers();
  const chrome = makeChrome();
  chrome.openTab({ id: 4, url: 'https://mail.test/', active: true });
  const panel = await openPanel({ chrome });
  await panel.intake.loadFile(pdfFile(SAMPLE));
  await settle();
  fakeClock();
  const { state } = panel.core;
  const intakeA = state.intake;
  const seen = { stops: /** @type {unknown[]} */ ([]), order: /** @type {unknown[]} */ ([]) };
  const logged = watchLog(panel);
  panel.usageLog.onLogged((events) =>
    seen.order.push(
      ...events.map((e) => [/** @type {{ type: string }} */ (e).type, state.resetting]),
    ),
  );
  quotePage(chrome, {
    before: ({ target, args }) => {
      // The stop goes with its run id (`args`), as Stop's does.
      if (target.tabId !== 9 || !args) return;
      seen.stops.push([target.tabId, args, state.intake === intakeA, state.resetting]);
      if (ends)
        setTimeout(() => {
          seen.order.push(['fill ended', state.intake === intakeA]);
          put(state, { filling: false, fillingFor: null });
        }, 20);
    },
  });
  const fillingFor = {
    run: 'run-1',
    tabId: 9,
    page: '/quote',
    carrier: { id: 'progressive' },
    stopping: false,
    filled: 0,
    rows: [],
  };
  put(state, { filling: true, fillingLock: 'run-1', fillingFor });
  return { ...panel, chrome, state, intakeA, seen, logged, fillingFor };
}

test('Change file and Clear stop a fill running on any tab first, and no fill starts until the intake has changed', async () => {
  for (const change of ['change file', 'clear']) {
    const t = await changePanel();
    await runClock(
      change === 'clear' ? t.pdfView.clearClient() : t.intake.loadFile(pdfFile(OTHER)),
    );
    // Stop's stop, on the fill's own tab (9, not the one in front), while the first intake was still
    // the panel's and nothing new could start (`resetting`).
    expect(t.seen.stops, change).toEqual([[9, ['run-1'], true, true]]);
    // The intake changed only after the fill ended, its results coming back for the intake it filled from.
    const closed = t.seen.order.findIndex(
      (x) => /** @type {unknown[]} */ (x)[0] === 'intake_closed',
    );
    expect(t.seen.order.slice(0, closed + 1), change).toEqual([
      ['fill ended', true],
      ['intake_closed', true],
    ]);
    expect(t.state.resetting, `${change}: fills may start again once it is done`).toBe(false);
    expect(t.state.intake).not.toBe(t.intakeA);
    if (change === 'clear') expect(t.state.intake).toBe(null);
    else expect(t.state.intake.record.garaging.state).toBe('FL');
  }
});

// Review of PR #368 (Claude, CodeRabbit): each change saved and restored `resetting` itself, so a
// Clear confirmed while Change file waited on the fill (or the other way round) lifted it while the
// other was still swapping, then left it set for good, and no fill started until the panel reloaded.
test('overlapping Change file and Clear hold resetting until the last is done, then lift it', async () => {
  for (const first of ['change file', 'clear']) {
    const t = await changePanel();
    const seen = /** @type {unknown[]} */ ([]);
    const load = () => t.intake.loadFile(pdfFile(OTHER));
    const clear = () => t.pdfView.clearClient();
    const done = [false, false];
    // Whichever ends first finds it still held for the other.
    const held = /** @type {unknown[]} */ ([]);
    const runs = (first === 'clear' ? [clear, load] : [load, clear]).map((change, i) =>
      change().then(() => {
        done[i] = true;
        held.push(done.every(Boolean) ? null : t.state.resetting);
      }),
    );
    const all = Promise.all(runs);
    // Held from the moment the first has read its file, and at every step until both are done.
    await vi.waitUntil(() => t.state.resetDepth === 2, { interval: 0, ...PATIENT });
    const watch = setInterval(() => {
      if (!done.every(Boolean)) seen.push(t.state.resetting);
    }, 10);
    await runClock(all);
    clearInterval(watch);
    expect(held, `${first}: still held for the other change`).toEqual([true, null]);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(Boolean), `${first}: never lifted while either ran`).toBe(true);
    expect([t.state.resetting, t.state.resetDepth], `${first}: lifted once both are done`).toEqual([
      false,
      0,
    ]);
  }
  // New quote holds it over its own load, and lifts it after.
  const t = await changePanel();
  put(t.state, { filling: false, fillingFor: null, fillingLock: null });
  const during = /** @type {unknown[]} */ ([]);
  t.usageLog.onLogged((events) => {
    for (const e of events)
      if (['intake_closed', 'intake_loaded'].includes(/** @type {{ type: string }} */ (e).type))
        during.push([t.state.resetting, t.state.resetDepth]);
  });
  await runClock(t.pdfView.newQuote());
  expect(during).toEqual([
    [true, 2],
    [true, 2],
  ]);
  expect([t.state.resetting, t.state.resetDepth]).toEqual([false, 0]);
});

test("a fill that only gets its tab's word while the intake waits is stopped then; one that never ends doesn't hold the intake", async () => {
  // Getting ready (no fillingFor yet): stopped once it has one.
  let t = await changePanel();
  const { fillingFor } = t;
  t.state.fillingFor = null;
  // The file's own reading takes none of the faked clock: 150 ms on it is inside the wait for the fill.
  setTimeout(() => {
    t.state.fillingFor = fillingFor;
  }, 150);
  await runClock(t.intake.loadFile(pdfFile(OTHER)));
  expect(t.seen.stops).toEqual([[9, ['run-1'], true, true]]);
  // A fill that doesn't end: the intake changes after its wait (4000 ms), abandons the stuck fill lock so
  // Clear / Change file / adding a new intake are never blocked behind it, and late results are
  // dropped as stale (staleFill: the intake it filled from isn't the panel's).
  const letGo = 'let go: fill still going 4000 ms after Stop and an intake change';
  t = await changePanel({ ends: false });
  t.state.fillingKind = 'fill';
  await runClock(t.pdfView.clearClient());
  expect(t.seen.stops.length, 'stopped once').toBe(1);
  expect(t.state.intake).toBe(null);
  expect(t.state.filling, 'abandoned stuck fill releases panel lock').toBe(false);
  expect(t.state.fillingFor).toBe(null);
  expect(
    t.state.fillingLock,
    'and its holder has it no more, so it lets go of nothing as it ends',
  ).toBe(null);
  // Said in the usage log as it happens, with the fill's run: the fill may never end to say it.
  expect(eventsOf(t.logged, 'fill_error').map(({ session: _session, ...e }) => e)).toEqual([
    { type: 'fill_error', carrier: 'progressive', page: '/quote', run: 'run-1', error: letGo },
  ]);
  // With the calls that gave up on a frame of its tab, and nothing logged on a practice page.
  t = await changePanel({ ends: false });
  t.state.fillingKind = 'fill';
  for (const [tabId, what] of /** @type {const} */ ([
    [9, 'kit check'],
    [9, 'stop'],
    [4, 'recorder injection'],
  ]))
    t.core.noteFrameTimeout(tabId, what);
  await runClock(t.pdfView.clearClient());
  expect(errorsOf(t.logged)).toEqual([`${letGo} (frame timeout: kit check, stop)`]);
  expect([...t.state.frameTimeouts.keys()], "the other tab's wait for its own fill").toEqual([4]);
  t = await changePanel({ ends: false });
  put(t.state, { fillingFor: { ...t.fillingFor, carrier: { id: 'amwins', practice: true } } });
  await runClock(t.pdfView.clearClient());
  expect(t.state.filling).toBe(false);
  expect(errorsOf(t.logged)).toEqual([]);
  expect(t.state.resetting).toBe(false);
  // A bad file stops nothing: the intake doesn't change.
  t = await changePanel();
  await runClock(t.intake.loadFile(new File(['x'], 'notes.txt', { type: 'text/plain' })));
  expect(t.seen.stops).toEqual([]);
  expect(t.state.intake).toBe(t.intakeA);
  expect(t.state.filling).toBe(true);
});

// ---------------------------------------------------------------------------------------------
// Intakes whose New quote failed: their fills are held (core.js fillsHeld), in the session store.

/**
 * The session store answering later, as Chrome's does, so two panels' calls interleave; `broken`
 * fails writes of a hold, `unreadable` fails its reads.
 */
function slowHolds(/** @type {import('./chrome-fake.js').FakeChrome} */ chrome) {
  const { session } = chrome.api.storage;
  const { get, set, remove } = session;
  const trouble = { broken: false, unreadable: false };
  const later = async (
    /** @type {unknown} */ keys,
    /** @type {boolean} */ failing,
    /** @type {string} */ why,
  ) => {
    if (!JSON.stringify(keys ?? null).includes('fillsHeld:')) return;
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    if (failing) throw new Error(why);
  };
  session.get = async (keys) => {
    await later(keys, trouble.unreadable, 'storage read failed');
    return get(keys);
  };
  session.set = async (items) => {
    await later(items, trouble.broken, 'QUOTA_BYTES quota exceeded');
    return set(items);
  };
  session.remove = async (keys) => {
    await later(keys, trouble.broken, 'storage write failed');
    return remove(keys);
  };
  return trouble;
}

/** The panel opened again on a saved intake: whether its fills are held, and what its note says. */
async function openedOn(
  /** @type {import('./chrome-fake.js').FakeChrome} */ chrome,
  /** @type {string} */ intakeId,
) {
  chrome.api.storage.session.data.set('intake', intakeOf({}, { intakeId }));
  const { core } = await openPanel({ chrome });
  return [core.state.newQuoteFailed, core.state.clientNote ?? null];
}

// CodeRabbit on PR #395, the maintainer 2026-11-07: after a New quote that failed, the intake's fills
// stay held (fillsHeld) through the same PDF loaded again, after a Clear or another intake too, and
// only New quote's own load lifts it; another intake isn't held.
test("a failed New quote holds its intake's fills through any load of it but New quote's own", async () => {
  const chrome = makeChrome();
  const { intake, pdfView, core } = await openPanel({ chrome });
  const { state } = core;
  await intake.loadFile(pdfFile(SAMPLE));
  expect(state.newQuoteFailed).toBe(false);
  await core.holdFills(state.intake.intakeId);
  await intake.loadFile(pdfFile(SAMPLE));
  expect(state.newQuoteFailed, 'the same PDF again').toBe(true);
  await pdfView.clearClient();
  await intake.loadFile(pdfFile(SAMPLE));
  expect(state.newQuoteFailed, 'the same PDF after a Clear').toBe(true);
  await intake.loadFile(pdfFile(OTHER));
  expect(state.newQuoteFailed, 'another intake, not held').toBe(false);
  await intake.loadFile(pdfFile(SAMPLE));
  expect(state.newQuoteFailed, 'the same PDF after another').toBe(true);
  await intake.loadFile(pdfFile(SAMPLE), { reset: true });
  expect(state.newQuoteFailed, "New quote's own load").toBe(false);
  // The panel opened again reads the hold of the intake it saved.
  await intake.loadFile(pdfFile(SAMPLE));
  const again = await openPanel({ chrome });
  expect([again.core.state.intake?.intakeId, again.core.state.newQuoteFailed]).toEqual([
    state.intake.intakeId,
    true,
  ]);
});

test("the intakes whose fills are held are kept in the session store; one that can't be read is held", async () => {
  const chrome = makeChrome();
  const store = slowHolds(chrome);
  let p = (await loadPanel({ chrome })).core;
  const note = p.FILLS_HELD_NOTE;
  expect(await p.holdFills('a')).toBe(true);
  expect([await p.fillsHeld('a'), await p.fillsHeld('b'), await p.fillsHeld(undefined)]).toEqual([
    true,
    false,
    false,
  ]);
  // Opened again: held for that intake, said; not for another.
  expect(await openedOn(chrome, 'a')).toEqual([true, note]);
  expect(await openedOn(chrome, 'b')).toEqual([false, null]);
  // A hold that can't be saved: false, said; held in this panel's memory only (New quote doesn't start).
  store.broken = true;
  expect(p.state.notes?.storage ?? null).toBe(null);
  expect(await p.holdFills('b')).toBe(false);
  expect(p.state.notes?.storage?.text, 'said').toMatch(
    /^The panel couldn't keep that this quote waits for New quote on this computer\./,
  );
  expect(await p.fillsHeld('b'), 'held in memory').toBe(true);
  // A release that can't be saved: still held when opened again.
  await p.releaseFills('a');
  store.broken = false;
  expect(await openedOn(chrome, 'a'), 'a release not saved lets nothing go').toEqual([true, note]);
  // A hold that can't be read: held, also on opening.
  store.unreadable = true;
  expect(await openedOn(chrome, 'c'), "held when it can't be read").toEqual([true, note]);
  store.unreadable = false;
  // Released, saved: not held, also on opening.
  p = (await loadPanel({ chrome })).core;
  await p.releaseFills('a');
  expect(await openedOn(chrome, 'a')).toEqual([false, null]);
});

test('two panels holding two intakes at once each keep their hold, and letting one go keeps the other', async () => {
  const chrome = makeChrome();
  slowHolds(chrome);
  const [one, two] = [(await loadPanel({ chrome })).core, (await loadPanel({ chrome })).core];
  expect(one.state).not.toBe(two.state);
  expect(await Promise.all([one.holdFills('a'), two.holdFills('b')])).toEqual([true, true]);
  // The New quote for a then fails: its panel, opened again, is still held; so is b's.
  expect(await openedOn(chrome, 'a'), 'a, held by the first panel').toEqual([
    true,
    one.FILLS_HELD_NOTE,
  ]);
  expect(await openedOn(chrome, 'b'), 'b, held by the second').toEqual([true, two.FILLS_HELD_NOTE]);
  // b's New quote finishes while a holds again: a stays held.
  await Promise.all([one.holdFills('a'), two.releaseFills('b')]);
  expect([await openedOn(chrome, 'a'), await openedOn(chrome, 'b')]).toEqual([
    [true, one.FILLS_HELD_NOTE],
    [false, null],
  ]);
});

// CodeRabbit on PR #395: a New quote whose hold can't be saved, then the panel opened again: the
// last quote's stored records (edit keys, helper actions) are all still there, the panel opened again
// restores them (core.js's own restore), and its next fill leaves the agent's edit alone and doesn't
// redo a helper already done; nothing is held that needn't be.
test("a New quote whose hold can't be saved removes nothing, and the panel opened again keeps every protection", async () => {
  const { core, pdfView, chrome, usageLog } = await quotePanel({
    url: quoteUrl('MoreAboutBusiness'),
  });
  const store = slowHolds(chrome);
  const { state } = core;
  const intakeId = String(usageLog.currentSession()?.intakeId);
  // The tab's records: the agent's edit on the page, a vehicle already added.
  state.agentKeys = new Map([['MoreAboutBusiness', new Set(['ref:Name'])]]);
  state.doneActions = new Set(['addVehicle:0']);
  await core.persistAgentKeys();
  await core.persistDoneActions();
  const records = () => [
    chrome.api.storage.local.data.get('agentEditedKeys'),
    chrome.api.storage.local.data.get(`doneActions:${intakeId}:7`),
  ];
  const kept = [
    [{ scope: intakeId, tabId: 7, page: 'MoreAboutBusiness', keys: ['ref:Name'] }],
    ['addVehicle:0'],
  ];
  expect(records()).toEqual(kept);
  store.broken = true;
  await pdfView.newQuote();
  store.broken = false;
  expect(records(), 'nothing removed').toEqual(kept);
  expect(state.clientNote).toMatch(/Nothing was changed: try New quote again/);
  expect(chrome.api.storage.session.data.get('intake')).toMatchObject({ intakeId });
  // The panel opened again: not held, and its records back from the store.
  const again = await openPanel({ chrome });
  const now = again.core.state;
  expect(
    [now.intake?.intakeId, now.newQuoteFailed, now.clientNote ?? null],
    'opened again: nothing held',
  ).toEqual([intakeId, false, null]);
  expect(
    [...again.scope.fillSkip(now.agentKeys, 'MoreAboutBusiness', 'MoreAboutBusiness', progressive)],
    "the agent's edit is left alone",
  ).toEqual(['ref:Name']);
  expect(now.doneActions.has('addVehicle:0'), "the vehicle already added isn't added again").toBe(
    true,
  );
  // Its next fill says so to the kit: that field skipped, that helper not clicked again.
  const asked =
    /** @type {{ plan: { action?: string }[], options: { skip?: string[], doneActions?: string[] } }[]} */ ([]);
  quotePage(chrome, {
    frames: [
      {
        id: 0,
        doc: 'd0',
        kit: {
          busy: () => false,
          fill: (/** @type {never} */ plan, /** @type {never} */ options) => {
            asked.push({ plan, options });
            return fillReport({ fields: 0 });
          },
        },
      },
    ],
  });
  now.quoteOwners.set(7, intakeId);
  put(now, { switches: { ...now.switches, autoPages: false, autoFollowUps: false } });
  await again.fill.fillPage();
  expect(asked.length).toBe(1);
  expect([...(asked[0].options.skip ?? [])]).toEqual(['ref:Name']);
  expect(JSON.stringify(asked[0].options)).toContain('addVehicle:0');
});

// New quote with this intake: the agent quotes the same client on the next carrier, or again, and
// this quote's fills, marks and clicks must not carry over (a report "from the fill at 10:12" on a
// page reached again in the same tab, a vehicle taken as already added), while the intake and their
// corrections stay. The kept PDF is loaded again as the same file (loadFile keeps the work on the
// same intake), after the page's marks and this intake's per-tab records go.
test("New quote with this intake loads the kept PDF again as the same file, after the page marks and this intake's tab records go", async () => {
  const panel = await quotePanel({ url: quoteUrl('AddVehicle') });
  const { core, pdfView, chrome, usageLog, record } = panel;
  const { state } = core;
  const { local, session } = chrome.api.storage;
  const intakeId = String(usageLog.currentSession()?.intakeId);
  const held = `fillsHeld:${intakeId}`;
  await record.agentEdit('applicant.email', 'new@client.test', 'text');
  /** What the New quote does outside the panel, in order: holds and releases, the page's marks, the records, the load. */
  const calls = /** @type {unknown[][]} */ ([]);
  quotePage(chrome, {
    frames: [
      {
        id: 0,
        doc: 'd0',
        kit: {
          clear: () => {
            calls.push(['clear']);
          },
        },
      },
    ],
  });
  chrome.api.storage.onChanged.addListener((changes, area) => {
    const { [held]: hold, agentEditedKeys: keys } =
      /** @type {Record<string, { newValue?: unknown }>} */ (changes);
    if (area === 'session' && hold) calls.push([hold.newValue ? 'hold' : 'release']);
    if (area === 'local' && keys) calls.push(['keys', keys.newValue]);
  });
  usageLog.onLogged((events) => {
    for (const e of /** @type {{ type: string, reason?: string }[]} */ (events))
      if (['intake_closed', 'intake_loaded'].includes(e.type))
        calls.push([e.type, e.reason ?? null]);
  });
  const seed = async () => {
    state.agentKeys = new Map([['AddVehicle', new Set(['ref:Name'])]]);
    state.doneActions = new Set(['addVehicle:0']);
    await Promise.all([core.persistAgentKeys(), core.persistDoneActions()]);
    calls.length = 0;
  };
  const doneKept = () => local.data.get(`doneActions:${intakeId}:7`) ?? null;
  await seed();
  state.intake.ntlAdded = true;
  const { fileName } = state.intake;
  const PDF = session.data.get('intakePdf');
  await pdfView.newQuote();
  expect(calls, 'held before anything goes, and let go once a New quote finishes').toEqual([
    ['hold'],
    ['clear'],
    ['keys', []],
    ['release'],
    ['intake_closed', 'reset'],
    ['intake_loaded', null],
  ]);
  expect(doneKept()).toBe(null);
  expect(
    [state.agentKeys.size, state.doneActions.size],
    "this quote's marks and clicks don't carry over",
  ).toEqual([0, 0]);
  expect(
    [
      state.intake.fileName,
      session.data.get('intakePdf') === PDF,
      usageLog.currentSession()?.intakeId,
    ],
    'the same file',
  ).toEqual([fileName, true, intakeId]);
  expect(state.intake.ntlAdded, 'NTL is added again on the new quote').toBe(false);
  expect(state.intake.record.applicant.email, 'their corrections stay').toBe('new@client.test');
  expect(state.clientNote).toBe(
    'New quote with the same intake: you corrected 1 answer, and that stays.',
  );
  // While answers go in, or without the PDF kept: said, nothing done.
  await settle();
  await seed();
  state.filling = true;
  await pdfView.newQuote();
  state.filling = false;
  expect([state.clientNote, calls]).toEqual([
    'Wait for the answers going in to finish, then start the new quote.',
    [],
  ]);
  const { pdfBytes } = state;
  put(state, { pdfBytes: null });
  state.intake.pdfKept = false;
  await pdfView.newQuote();
  expect([state.clientNote, calls]).toEqual([
    'The PDF isn’t kept here: load it again with Change file to start a new quote.',
    [],
  ]);
  put(state, { pdfBytes });
  // CodeRabbit on PR #395: records that couldn't be removed fail the New quote, and the quote on
  // screen, without the panel's records of it, gets no fill until a New quote or a load finishes.
  const { set } = local;
  local.set = async (items) => {
    if ('agentEditedKeys' in items) throw new Error('storage write failed');
    return set(items);
  };
  const drawn = state.dock;
  await expect(pdfView.newQuote()).rejects.toMatchObject({ name: 'StorageSaid' });
  expect(state.newQuoteFailed).toBe(true);
  expect(calls, 'still held for its intake, and no new quote loaded').toEqual([
    ['hold'],
    ['clear'],
  ]);
  expect([state.clientNote, state.dock !== drawn], 'said, and drawn').toEqual([
    core.FILLS_HELD_NOTE,
    true,
  ]);
  expect(session.data.get(held)).toBe(true);
  // Asked first, under the client's name (the header's button); one the storage refused, already said,
  // goes no further than its note.
  calls.length = 0;
  state.filling = true;
  el('new-quote').click();
  expect(state.fileConfirm ?? null, 'not while answers go in').toBe(null);
  state.filling = false;
  panel.coordinator.renderSteps();
  await settle();
  el('new-quote').click();
  await settle();
  expect([
    state.fileConfirm,
    el('file-confirm').hidden,
    el('file-confirm-text').textContent,
    el('file-confirm-yes').textContent,
  ]).toEqual([
    'new-quote',
    false,
    'Fills and marks are forgotten. The intake and your edits stay.',
    'New quote',
  ]);
  expect(calls, 'asked first').toEqual([]);
  el('file-confirm-yes').click();
  await vi.waitFor(() => expect(calls).toEqual([['hold'], ['clear']]), PATIENT);
  await settle();
  expect(state.newQuoteFailed).toBe(true);
  local.set = set;
  // A hold that can't be saved: the New quote doesn't start, and nothing is let go.
  await core.releaseFills(intakeId);
  await seed();
  state.newQuoteFailed = false;
  const { set: setSession } = session;
  session.set = async (items) => {
    if (held in items) throw new Error('QUOTA_BYTES quota exceeded');
    return setSession(items);
  };
  const before = state.dock;
  await pdfView.newQuote();
  session.set = setSession;
  expect(calls, 'nothing cleared').toEqual([]);
  expect(doneKept()).toEqual(['addVehicle:0']);
  expect(state.clientNote).toMatch(/couldn’t save that it was starting\. Nothing was changed/);
  expect([state.newQuoteFailed, state.dock !== before]).toEqual([false, true]);
});

test("New quote with this intake loads the kept PDF again as the same file, after the page marks and this intake's tab records go (part 2)", async () => {
  // No fill starts, asked for or by itself, while the intake changes (`resetting`) or its New quote
  // failed (newQuoteFailed); once neither is, it does.
  for (const auto of [false, true])
    for (const hold of /** @type {const} */ (['resetting', 'newQuoteFailed'])) {
      const t = await fillPanel();
      put(t.state, { [hold]: true });
      if (auto) {
        t.reported();
        t.coordinator.scheduleAutoFill('/quote-A');
        await vi.advanceTimersByTimeAsync(600);
      } else void t.fill.fillPage();
      await flush(20);
      expect(
        [t.fills.length, t.state.filling],
        `${auto ? 'a follow-up' : 'Fill this page'}, ${hold}`,
      ).toEqual([0, false]);
      put(t.state, { [hold]: false });
      await t.start(auto);
      expect(t.fills.length).toBe(1);
      await t.release(fillReport());
    }
});

// The client strip (the maintainer, 2026-10-23): Change file and Clear were behind a ⋯ menu (three
// clicks to start the next client); the name card opens the client details, and the file tools are
// buttons in view, with New quote with this intake beside them. The steps name the intake, then the
// page in front filled and reviewed: "Confirm" read as the quote's end on every page.
test('the client strip: the name opens client details, and Change file, New quote and Clear are buttons in view, no menu', async () => {
  const { core, record, coordinator, chrome, reported } = await quotePanel({
    url: quoteUrl('AddVehicle'),
  });
  const { state } = core;
  const strip = el('quote');
  // The header is drawn by client-view.jsx (React PR 9, 2026-11-01): what it draws and that its
  // buttons say whether client details are open, test/panel/client-view.test.jsx.
  expect([strip.tagName, strip.className, strip.hidden]).toEqual(['SECTION', 'client', false]);
  expect(strip.firstElementChild?.id).toBe('client-root');
  const card = el('client-card');
  expect([
    card.tagName,
    card.getAttribute('type'),
    card.className,
    card.getAttribute('aria-controls'),
  ]).toEqual(['BUTTON', 'button', 'client-title', 'details-view']);
  expect(
    [card.children.length, card.firstElementChild?.id, el('client-name').textContent],
    'the name in the button',
  ).toEqual([1, 'client-name', 'Sample Expedite LLC']);
  // The intake's line right after it, out of the button: in view off a rater, not on one.
  expect(card.nextElementSibling?.id).toBe('client-meta');
  expect(el('client-meta').hidden, 'on a rater').toBe(true);
  const { tab } = state;
  put(state, { tab: { id: 8, url: 'https://mail.test/', carrier: null } });
  record.render();
  await settle();
  expect([el('client-meta').hidden, el('client-meta').textContent?.startsWith('Illinois')]).toEqual(
    [false, true],
  );
  put(state, { tab });
  record.render();
  await settle();
  // The file tools, in view; no menu.
  for (const id of ['open-pdf', 'replace', 'new-quote', 'clear-client'])
    expect(
      [el(id).closest('.client-tools') !== null, el(id).closest('[hidden]'), el(id).disabled],
      id,
    ).toEqual([true, null, false]);
  expect(document.querySelector('#file-menu-btn, #details-btn')).toBe(null);
  expect(document.body.textContent).not.toContain('⋯');

  // Both openers say whether client details are open, from the same state: the name (client-view.jsx)
  // and the checks' All client details row (test/panel/checks-view.test.jsx). The name closes them too.
  const openers = () =>
    ['client-card', 'details-row'].map((id) => el(id).getAttribute('aria-expanded'));
  const press = async (/** @type {string} */ id) => {
    el(id).click();
    await settle();
    return [!!state.detailsOpen, el('details-view').hidden, ...openers()];
  };
  expect(openers()).toEqual(['false', 'false']);
  expect(await press('client-card')).toEqual([true, false, 'true', 'true']);
  expect(await press('client-card')).toEqual([false, true, 'false', 'false']);
  expect(await press('details-row')).toEqual([true, false, 'true', 'true']);
  await press('client-card');
  // The checks view's focus and list modes.
  expect(!!state.checksAll).toBe(false);
  el('see-all-checks').click();
  await settle();
  expect(state.checksAll).toBe(true);
  el('one-check-mode').click();
  await settle();
  expect(state.checksAll).toBe(false);

  // Cancel gives focus back to the button that asked.
  for (const [id, what] of [
    ['new-quote', 'new-quote'],
    ['clear-client', 'clear'],
  ]) {
    el(id).click();
    await settle();
    expect(state.fileConfirm, id).toBe(what);
    el('file-confirm-no').click();
    await settle();
    expect([state.fileConfirm, document.activeElement?.id], id).toEqual([null, id]);
  }
  // Change file asks only once the agent has corrected or checked something.
  await record.agentEdit('applicant.email', 'new@client.test', 'text');
  el('replace').click();
  await settle();
  expect(state.fileConfirm).toBe('replace');
  el('file-confirm-no').click();
  await settle();
  expect([state.fileConfirm, document.activeElement?.id]).toEqual([null, 'replace']);

  // New quote is off while answers go in: renderSteps says it, the header draws it.
  state.filling = true;
  coordinator.renderSteps();
  await settle();
  expect([state.newQuoteOff, el('new-quote').disabled]).toEqual([true, true]);
  state.filling = false;
  coordinator.renderSteps();
  await settle();
  expect([state.newQuoteOff, el('new-quote').disabled]).toEqual([false, false]);

  // The two tabs under the strip: drawn by steps-view.jsx (their labels and order:
  // test/panel/steps-view.test.jsx).
  const steps = el('steps');
  expect([
    steps.className,
    steps.getAttribute('role'),
    steps.getAttribute('aria-label'),
    steps.parentElement?.id,
    steps.nextElementSibling,
  ]).toEqual(['steps', 'tablist', 'Intake or this page', 'quote', null]);
  el('step-check').click();
  expect(state.view).toBe('check');
  el('step-fill').click();
  expect(state.view).toBe('page');
  // Once the page is filled, its tab reads the page again: the answers, and the questions left.
  const asked = /** @type {string[]} */ ([]);
  const kit = new Proxy(
    { version: 94, build: 'b2' },
    {
      get: (own, name) =>
        name in own
          ? Reflect.get(own, name)
          : typeof name === 'string'
            ? () => {
                asked.push(name);
                return null;
              }
            : undefined,
    },
  );
  quotePage(chrome, { frames: [{ id: 0, doc: 'd0', kit }], kit: () => ({}) });
  reported({
    page: 'AddVehicle',
    fields: 2,
    filled: 1,
    left: 1,
    list: [
      { type: 'answer', key: 'a', field: 'A', value: '1' },
      { type: 'need', key: 'n', field: 'N', x: { key: 'n', label: 'N' } },
    ],
  });
  await settle();
  el('step-check').click();
  await settle();
  expect([state.view, asked]).toEqual(['check', []]);
  el('step-fill').click();
  await settle();
  expect(state.view).toBe('page');
  expect(asked).toContain('readBack');
  expect(asked.filter((name) => name !== 'readBack').length, 'and the items left').toBeGreaterThan(
    0,
  );
});

// Live recording, 2026-10-24 (Progressive, Let me look before Continue on, one vehicle): on the vehicle
// list with the vehicle on it, the top frame held Continue for the agent's check, and a hidden frame
// that found none of the page's questions said the page wasn't drawn yet. The panel said "No questions
// found on this page", offered only Fill this page again, and filled the page once more; the agent had
// to turn the switch off. A frame with no question doesn't speak for a page the top frame has judged:
// Continue held, clicked or due.
test("a frame with no question doesn't override the top frame's Continue: held stays held, and no fill again", async () => {
  const { core, coordinator, fill } = await quotePanel({ url: quoteUrl('VehicleSummary') });
  const { state } = core;
  put(state, {
    switches: {
      ...state.switches,
      autoPages: false,
      autoFollowUps: true,
      checkBeforeContinue: true,
    },
  });
  state.autoPages.add('VehicleSummary');
  fakeClock();
  const opts = {
    page: 'VehicleSummary',
    auto: 'page',
    intake: state.intake,
    revision: state.intakeRevision,
  };
  const waiting = vi.getTimerCount();
  expect(
    coordinator.rememberFill([reportOf({ held: 'check' }), reportOf({ notDrawn: true })], opts),
    'held: not filled again',
  ).toBe(false);
  expect(vi.getTimerCount()).toBe(waiting);
  expect(
    coordinator.rememberFill([reportOf({ notDrawn: true })], opts),
    'the top frame itself still drawing: filled again, as before',
  ).toBe(true);
  expect(vi.getTimerCount()).toBeGreaterThan(waiting);
  vi.clearAllTimers();
  vi.useRealTimers();

  fill.renderReport([reportOf({ held: 'check' }), reportOf({ notDrawn: true })]);
  expect([state.reportFor?.empty, state.reportFor?.held, state.reportFor?.notice]).toEqual([
    true,
    'check',
    'Nothing to fill on this page.',
  ]);
  expect([state.dock.phase, state.dock.button, state.dock.label]).toEqual([
    'check',
    'look-right',
    'Looks right, continue',
  ]);
  fill.renderReport([reportOf({ advanced: 'Continue' }), reportOf({ notDrawn: true })]);
  expect([state.reportFor?.empty, state.reportFor?.advanced]).toEqual([true, 'Continue']);
  fill.renderReport([reportOf({ advanceDue: 'none' }), reportOf({ notDrawn: true })], {
    retrying: false,
  });
  expect(
    state.reportFor?.empty,
    'Continue due: the page is drawn, with no Continue to click yet',
  ).toBe(true);
});
