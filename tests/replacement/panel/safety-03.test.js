// Replaces test/sidepanel-safety.test.mjs lines 3067–4537: kept work and kept reports, the review list against the page, Luna's page and claims-box reviews, and the layout recorder.
import fs from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { geico } from '../../../src/carriers/geico.js';
import { progressive } from '../../../src/carriers/progressive.js';
import { makeChrome } from './chrome-fake.js';
import { eventsOf, loadPanel, put } from './harness.js';
import {
  bootPanel,
  intakePdf,
  onPage,
  closePanels,
  plain,
  quoteTab,
  settle,
} from './safety-03-helpers.js';

/**
 * A usage-log event, as far as these tests read it.
 * @typedef {{ type?: string, carrier?: string, page?: string, view?: string, q?: string | null, to?: string, reason?: string, error?: string | null, path?: string, warnings?: string[],
 *   session?: string | null, intakeId?: string | null, engine?: string, model?: string, policy?: string, promptHash?: string, items?: number, blocked?: number, tokensIn?: number, tokensOut?: number, reasoningTokens?: number, modelCalls?: number,
 *   leaveWhy?: string, intakePath?: string | null, request?: { fields: Record<string, { label: string }> } | null, refs?: Record<string, { q: string | null, key: string | null }>,
 *   answer?: { decisions: Record<string, { option: string }> } | null, truncated?: boolean, crossCheck?: Record<string, boolean>, fields?: { q?: string | null, ref?: string | null, options?: string[], required?: boolean, optionsTruncated?: boolean,
 *   selected?: string, pageHasValue?: boolean }[] }} LoggedEvent
 */

// No network: the usage log's uploads (and anything else the panel sends) find none.
beforeEach(() => {
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('Failed to fetch');
  });
});
afterEach(async () => {
  vi.useRealTimers();
  // The test's panels close before the next test's opens.
  await closePanels();
  vi.unstubAllGlobals();
});

// restoreKeptWork (on loading the same PDF after a browser restart) passes the intake to rederive as
// agentEdit does, so fixed checks retire to info instead of staying open, and derived warnings
// (prior.carrier-is-quoted) are raised again.
test('a correction brought back after a restart settles its intake checks and re-raises derived warnings as agentEdit does', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-30T12:00:00'));
  /** @param {import('./chrome-fake.js').FakeChrome} chrome */
  const opened = (chrome) => {
    chrome.openTab({ ...quoteTab(7, 'AddDriver'), active: true });
    return bootPanel({ chrome });
  };
  const live = await opened(makeChrome());
  const pdfjs = await import('../../../lib/pdf.min.mjs');
  const { readIntakeFields } = await import('../../../src/intake.js');
  const sampleRaw = await readIntakeFields(
    pdfjs,
    new Uint8Array(fs.readFileSync('test/fixtures/sample-intake.pdf')),
  );
  const pdf = () =>
    intakePdf({
      ...sampleRaw,
      garaging_address: '125 Maple Leaf Dr, Springfield, IL 62704',
      phone_number: '555-123',
      dot_number: 'pending',
      mc_number: '',
      mc_dot_60days: '',
      drv_first_1: 'Jordan',
      drv_dob_1: '13/45/1980',
      drv_dob_2: '07/09/1995',
      drv_cdl_yr_1: '',
      veh_vin_2: '1FTBR3X87MKA12345',
      veh_ownership: 'Owned',
      ins_type_1: 'Commercial Auto',
      ins_carrier_1: 'Travelers',
      ins_limit_1: '$1M CSL',
      ins_exp_1: '10/31/2026',
      claims_details: '',
    });
  await live.intake.loadFile(pdf());
  const initial =
    /** @type {{ warnings: { code: string, level: string, msg?: string }[], done: number[] }} */ (
      live.core.state.intake
    );
  // The fresh PDF opens with all four checks active.
  for (const code of ['id.invalid', 'phone.invalid', 'dob.invalid', 'claims.blank'])
    expect(initial.warnings.find((w) => w.code === code)?.level, code).toBe('check');
  expect(initial.warnings.find((w) => w.code === 'prior.carrier-is-quoted')).toBeUndefined();

  // The agent fixes all four in the panel and makes the prior carrier Progressive, then marks the
  // prior.carrier-is-quoted alert that raises done.
  for (const [path, value] of [
    ['applicant.dot', '1234567'],
    ['applicant.phone', '305-555-1234'],
    ['drivers[0].dob', '04/12/1980'],
    ['claims.text', 'No claims'],
    ['priorInsurance[0].carrier', 'Progressive'],
  ]) {
    await live.record.agentEdit(path, value, 'text');
  }
  const quotedIdx = initial.warnings.findIndex((w) => w.code === 'prior.carrier-is-quoted');
  expect(quotedIdx, 'the edit raises prior.carrier-is-quoted').toBeGreaterThanOrEqual(0);
  await live.record.toggleDone(quotedIdx, true);
  const liveView = live.record.firstView(initial);

  // The browser restarts: the session's storage is gone, this computer's (kept work) stays.
  await closePanels();
  const restarted = makeChrome();
  for (const [k, v] of live.chrome.api.storage.local.data)
    restarted.api.storage.local.data.set(k, v);
  const panel = await opened(restarted);
  await panel.intake.loadFile(pdf());
  const restored = /** @type {typeof initial} */ (panel.core.state.intake);
  for (const code of ['id.invalid', 'phone.invalid', 'dob.invalid', 'claims.blank']) {
    const w = restored.warnings.find((x) => x.code === code);
    expect(w?.level, `${code} is retired to info after restore`).toBe('info');
    expect(w?.msg ?? '', code).toMatch(/^No longer applies after your edit:/);
    expect(panel.record.checkShown(w, restored), `${code} does not show as an open check`).toBe(
      false,
    );
  }
  const restoredQuotedIdx = restored.warnings.findIndex(
    (w) => w.code === 'prior.carrier-is-quoted',
  );
  expect(
    restoredQuotedIdx,
    'derived prior.carrier-is-quoted is raised again on restore',
  ).toBeGreaterThanOrEqual(0);
  expect(restored.done, 'Looks right on it survives the restore').toContain(restoredQuotedIdx);
  expect(panel.record.firstView(restored)).toBe(liveView);
  expect(panel.record.firstView(restored)).toBe('page');
}, 30000);

// W43-39 (2026-10-22): opened again three times on one quote, the panel came back with no report.
// Each tab's reports are kept in storage.session (the panel's `store`) as the fill results they were
// made from, and made again from them on reopen.
/**
 * What the panel keeps in storage.session under a key, as far as these tests read it.
 * @typedef {{ key: string, page?: string, at?: number, stopped?: boolean, active?: Record<string, number>, frames?: object[] }} KeptReport
 * @typedef {{ scope?: string, entries?: KeptReport[], kept?: boolean, ntlAdded?: boolean }} Stored
 */
/** @param {import('./chrome-fake.js').FakeChrome} chrome @param {string} key */
const sessionValue = (chrome, key) =>
  /** @type {Stored} */ (chrome.api.storage.session.data.get(key));

test('each quote tab keeps its last reports for the intake, as the fill results they were made from (W43-39)', async () => {
  const { core, usageLog, chrome } = await loadPanel();
  usageLog.restoreSession({ id: 'quote-1', intakeId: 'intake-a' });
  const frame = {
    fields: 2,
    filled: [{ label: 'First name', shown: 'A' }],
    kept: [],
    stepKey: 'Drivers',
    layout: { fields: [] },
    progress: 3,
  };
  core.keepReport(7, {
    key: '7|AddDriver|d1',
    page: 'AddDriver',
    active: { drivers: 1 },
    at: 100,
    stopped: false,
    frames: [frame],
  });
  await settle();
  expect(sessionValue(chrome, 'reports:7'), 'only the parts a report is made from').toEqual({
    scope: 'intake-a',
    entries: [
      {
        key: '7|AddDriver|d1',
        page: 'AddDriver',
        active: { drivers: 1 },
        at: 100,
        stopped: false,
        frames: [
          {
            fields: 2,
            filled: [{ label: 'First name', shown: 'A' }],
            kept: [],
            stepKey: 'Drivers',
          },
        ],
      },
    ],
  });
  // A page filled again replaces its report, now the newest; the last 30 are kept.
  for (let i = 0; i < 31; i++)
    core.keepReport(7, {
      key: `7|Page${i}`,
      page: `Page${i}`,
      active: {},
      at: 200 + i,
      stopped: false,
      frames: [{ fields: 1 }],
    });
  core.keepReport(7, {
    key: '7|Page30',
    page: 'Page30',
    active: {},
    at: 300,
    stopped: true,
    frames: [{ fields: 1 }],
  });
  await settle();
  const entries = sessionValue(chrome, 'reports:7').entries;
  expect(entries.length).toBe(30);
  expect([
    entries[0].key,
    entries.at(-2).key,
    entries.at(-1).key,
    entries.at(-1).at,
    entries.at(-1).stopped,
  ]).toEqual(['7|Page1', '7|Page29', '7|Page30', 300, true]);
  // Another tab keeps its own; another intake's start over; no intake or no tab keeps nothing.
  core.keepReport(8, {
    key: '8|Drivers',
    page: 'Drivers',
    active: {},
    at: 400,
    stopped: false,
    frames: [{ fields: 1 }],
  });
  await settle();
  expect(sessionValue(chrome, 'reports:7').entries.length).toBe(30);
  expect(sessionValue(chrome, 'reports:8').entries.map((e) => e.key)).toEqual(['8|Drivers']);
  usageLog.restoreSession({ id: 'quote-2', intakeId: 'intake-b' });
  core.keepReport(7, {
    key: '7|Drivers',
    page: 'Drivers',
    active: {},
    at: 500,
    stopped: false,
    frames: [{ fields: 1 }],
  });
  await settle();
  expect([
    sessionValue(chrome, 'reports:7').scope,
    sessionValue(chrome, 'reports:7').entries.map((e) => e.key),
  ]).toEqual(['intake-b', ['7|Drivers']]);
  usageLog.restoreSession({ id: 'quote-3', intakeId: null });
  core.keepReport(7, {
    key: '7|Other',
    page: 'Other',
    active: {},
    at: 600,
    stopped: false,
    frames: [{ fields: 1 }],
  });
  usageLog.restoreSession({ id: 'quote-2', intakeId: 'intake-b' });
  core.keepReport(/** @type {number} */ (/** @type {unknown} */ (undefined)), {
    key: 'x',
    page: 'Other',
    active: {},
    at: 600,
    stopped: false,
    frames: [{ fields: 1 }],
  });
  await settle();
  expect([...chrome.api.storage.session.data.keys()].sort()).toEqual(['reports:7', 'reports:8']);
  expect(sessionValue(chrome, 'reports:7').entries.length).toBe(1);
  // Within about 512 KB a tab (the store also holds the intake and its PDF): the oldest go first.
  const big = (/** @type {number} */ i) => ({
    key: `7|Big${i}`,
    page: `Big${i}`,
    active: {},
    at: 700 + i,
    stopped: false,
    frames: [{ fields: 1, filled: [{ label: 'Note', shown: 'x'.repeat(200 * 1024) }] }],
  });
  for (let i = 0; i < 4; i++) core.keepReport(7, big(i));
  await settle();
  expect(sessionValue(chrome, 'reports:7').entries.map((e) => e.key)).toEqual(['7|Big2', '7|Big3']);
  core.keepReport(7, {
    ...big(4),
    frames: [{ fields: 1, filled: [{ label: 'Note', shown: 'x'.repeat(600 * 1024) }] }],
  });
  await settle();
  expect(
    sessionValue(chrome, 'reports:7').entries.map((e) => e.key),
    'the newest stays',
  ).toEqual(['7|Big4']);
});

// The client a reopened panel finds in the session (its intake and quote) with a Progressive tab:
// enough of a record for the plan, with two drivers and a vehicle (a report's plan says whose).
const KEPT_RECORD = {
  operations: {},
  applicant: {},
  garaging: {},
  coverage: {},
  claims: {},
  priorInsurance: [],
  trailers: [],
  vehicles: [{ year: 2016 }],
  drivers: [
    { first: 'Ann', last: 'Alpha' },
    { first: 'Bo', last: 'Beta' },
  ],
};
/**
 * The panel opened again on tab 7 at `url`, with these reports kept for it, the quote of `intakeId`
 * and the page's kit (onPage) answering as `kit` says.
 * @param {{ reports?: unknown, url?: string, intakeId?: string, kit?: import('./safety-03-helpers.js').FakeKit }} [options]
 */
async function reopenedWithReports({
  reports,
  url = quoteTab(7, 'Drivers').url,
  intakeId = 'intake-a',
  kit = {},
} = {}) {
  const chrome = makeChrome();
  const session = chrome.api.storage.session.data;
  session.set('intake', {
    record: KEPT_RECORD,
    fileName: 'intake.pdf',
    stats: { filled: 10 },
    warnings: [],
    done: [],
    intakeId: intakeId,
  });
  session.set('session', { id: 'quote-1', intakeId });
  if (reports) session.set('reports:7', reports);
  chrome.openTab({ id: 7, url, active: true });
  const page = onPage(chrome, kit);
  return { ...(await bootPanel({ chrome })), page };
}
/** The units a report's plan is for: the driver and vehicle its steps read. @param {{ plan?: { path?: string }[] } | undefined} entry */
const unitsOf = (entry) =>
  ['drivers', 'vehicles'].map(
    (list) =>
      /\[(\d+)\]/.exec(entry?.plan?.find((s) => s.path?.startsWith(`${list}[`))?.path ?? '')?.[1] ??
      null,
  );

test("the panel opened again makes the tab's kept reports again, as of their fill, then checks the one in front against the page (W43-39)", async () => {
  const kept = () => ({
    scope: 'intake-a',
    entries: [
      {
        key: '7|Drivers||',
        page: 'Drivers',
        active: { drivers: 0 },
        at: 100,
        stopped: false,
        frames: [{ fields: 1, filled: [{ label: 'Zip Code', key: 'ref:Zip', shown: '21000' }] }],
      },
      {
        key: '7|AddDriver|d1|',
        page: 'AddDriver',
        active: { drivers: 1 },
        at: 200,
        stopped: true,
        frames: [{ fields: 2 }],
      },
      { key: '7|Shown', page: 'Shown', at: 300, frames: [{ fields: 1 }] },
      { key: '8|Elsewhere', page: 'Elsewhere', at: 400, frames: [{ fields: 1 }] },
    ],
  });
  // What the page is asked, in order: the report in front's items read before it is made
  // (present), then its answers read back once it shows (refreshAnswers: readBack).
  /** @type {string[]} */
  const reads = [];
  const kit = {
    present: () => {
      reads.push('present');
      return [{ key: 'ref:Zip', label: 'Zip Code', shown: '21000', agrees: true }];
    },
    readBack: () => {
      reads.push('readBack');
      return [];
    },
  };
  // Opened off the rater: nothing made yet.
  const p = await reopenedWithReports({ reports: kept(), url: 'https://example.test/', kit });
  const { state } = p.core;
  expect(state.reports.size).toBe(0);
  // A tab no longer in front, or one not on a rater: nothing.
  put(state, { tab: { id: 9, url: quoteTab(9, 'Drivers').url, carrier: progressive } });
  await p.core.restoreReports(7);
  put(state, { tab: { id: 7, url: quoteTab(7, 'Drivers').url, carrier: null } });
  await p.core.restoreReports(7);
  expect([state.reports.size, reads]).toEqual([0, []]);
  // On the rater: each made again as of its fill, but not one made since the panel opened (newer),
  // nor another tab's; the one in front checked against the page after.
  const shown = { key: '7|Shown', tabId: 7 };
  state.reports.set('7|Shown', shown);
  put(state, { tab: { id: 7, url: quoteTab(7, 'Drivers').url, carrier: progressive } });
  await p.core.restoreReports(7);
  await settle();
  const said = () =>
    [...state.reports.values()].map((e) =>
      e === shown ? 'shown' : [e.key, e.page, e.at, e.stopped, e.restored, ...unitsOf(e), e.fields],
    );
  expect(
    said(),
    "a report made since the panel opened is newer, and another tab's is never this one's",
  ).toEqual([
    'shown',
    ['7|Drivers||', 'Drivers', 100, false, true, '0', '0', 1],
    ['7|AddDriver|d1|', 'AddDriver', 200, true, true, '1', '0', 2],
  ]);
  expect(reads).toEqual(['present', 'readBack']);
  const made = [...state.reports.values()];
  await p.core.restoreReports(7);
  await settle();
  expect(
    [[...state.reports.values()], reads.length],
    'made again once: a later visit keeps what the panel has',
  ).toEqual([made, 2]);
  // Another intake's, or none kept: nothing.
  const other = await reopenedWithReports({ reports: kept(), intakeId: 'intake-b', kit });
  const none = await reopenedWithReports({ kit });
  expect([other.core.state.reports.size, none.core.state.reports.size]).toEqual([0, 0]);
  // A tab first shown off the rater gets them once it shows the rater, by the panel's tab switch
  // (refreshTab, after the tab's other records): all three reports, then the check against the page.
  reads.length = 0;
  const later = await reopenedWithReports({ reports: kept(), url: 'https://example.test/', kit });
  expect(later.core.state.reports.size).toBe(0);
  const tab = { id: 7, url: quoteTab(7, 'Drivers').url, active: true, status: 'complete' };
  later.chrome.openTab(tab);
  later.chrome.events.tabs.onUpdated.fire(7, { url: tab.url }, tab);
  await settle();
  expect([...later.core.state.reports.keys()]).toEqual([
    '7|Drivers||',
    '7|AddDriver|d1|',
    '7|Shown',
  ]);
  expect(reads).toEqual(['present', 'readBack']);
});

// Audit 2026-11-07 (LEARN-07): the panel closed and opened again knew nothing of what the tab's fills
// had given, so a choice the agent changed meanwhile (no panel heard it) read as the page's own, and
// the next fill replaced it. What those fills gave comes back from the kept reports, for this intake.
test("the panel opened again knows what the tab's fills gave before, from its kept reports", async () => {
  const p = await reopenedWithReports({
    url: 'https://example.test/',
    reports: {
      scope: 'intake-a',
      entries: [
        {
          key: '7|Drivers',
          page: 'Drivers',
          active: {},
          at: 100,
          frames: [
            {
              fields: 1,
              filled: [{ key: 'ref:Radius', path: 'operations.radius', shown: '0-50 miles' }],
            },
          ],
        },
        {
          key: '7|Drivers2',
          page: 'Drivers',
          active: {},
          at: 200,
          frames: [
            {
              fields: 1,
              filled: [{ key: 'ref:Radius', path: 'operations.radius', shown: '51-200 miles' }],
            },
          ],
        },
        {
          key: '8|Elsewhere',
          page: 'Elsewhere',
          at: 300,
          frames: [{ fields: 1, filled: [{ key: 'ref:Other', path: 'x', shown: 'y' }] }],
        },
      ],
    },
  });
  const { state } = p.core;
  const tab = { id: 7, url: quoteTab(7, 'Drivers').url, carrier: progressive };
  put(state, { tab });
  await p.core.restoreReports(7);
  const kept = state.givenEarlier.get(7);
  expect(
    plain({ scope: kept.scope, given: [...kept.given] }),
    "the newest, this tab's only",
  ).toEqual({
    scope: 'intake-a',
    given: [['ref:Radius', { path: 'operations.radius', shown: '51-200 miles' }]],
  });
  // fillOptions passes them to the kit, under this intake only, below what this panel's fills gave.
  const intake = { record: KEPT_RECORD };
  state.filled = new Map();
  const given = () =>
    p.coordinator.fillOptions(progressive, {}, false, {}, false, {
      tabId: 7,
      tabUrl: tab.url,
      intake,
    }).givenBefore;
  expect(plain(given())).toEqual({
    'ref:Radius': { path: 'operations.radius', shown: '51-200 miles' },
  });
  state.filled = new Map([['ref:Radius', { path: 'operations.radius', shown: '0-50 miles' }]]);
  expect(plain(given()), "this panel's own fill wins").toEqual({
    'ref:Radius': { path: 'operations.radius', shown: '0-50 miles' },
  });
  state.filled = new Map();
  p.usageLog.restoreSession({ id: 'quote-2', intakeId: 'intake-b' });
  expect(plain(given())).toEqual({});
});

// GEICO live run, 2026-10-28: Quote & Coverages' report kept property damage and UMPD, which a CSL
// limit had taken off the page, as "Needs your answer… On the page now: $25,000", and they held
// Recalculate until the agent marked them done. A kept report is made again as the page is now: the
// page in front read once for all its items before it shows; a question gone isn't listed or counted,
// and what a row says the page shows is the page's now, never what the fill read.
const GEICO_URL = 'https://sales.geico.com/quote';
const GEICO_KEPT = () => [
  {
    fields: 6,
    filled: [
      {
        label: 'Bodily Injury or Combined Single Limit Liability',
        key: 'cov:bodily injury or combined single limit liability',
        shown: '$1,000,000 Combined Single Limit',
        stepId: 1,
      },
    ],
    kept: [],
    failed: [
      {
        label: 'Uninsured Motorist Bodily Injury (includes Underinsured)',
        key: 'cov:um',
        controlKind: 'select',
        reason: 'no option matches "$100,000/$300,000"',
        current: '$30,000/$60,000',
        options: ['$30,000/$60,000'],
        stepId: 3,
      },
    ],
    noData: [
      {
        label: 'Property Damage Liability (PD)',
        key: 'cov:pd',
        controlKind: 'select',
        current: '$25,000',
        options: ['$25,000', '$50,000'],
        stepId: 2,
      },
      {
        label: 'Uninsured Motorist Property Damage (UMPD)',
        key: 'cov:umpd',
        controlKind: 'select',
        current: '$25,000',
        options: ['$25,000'],
        stepId: 4,
      },
    ],
    leftRequired: [],
    unknown: [],
    checks: [],
    actions: [],
  },
];
const GEICO_LIVE = [
  {
    key: 'cov:bodily injury or combined single limit liability',
    label: 'Bodily Injury or Combined Single Limit Liability',
    controlKind: 'select',
    current: '$1,000,000 Combined Single Limit',
    shown: '$1,000,000 Combined Single Limit',
    agrees: true,
    options: [],
  },
  {
    key: 'cov:um',
    label: 'Uninsured Motorist Bodily Injury (includes Underinsured)',
    controlKind: 'select',
    current: '$300,000 Combined Single Limit',
    options: ['$100,000 Combined Single Limit', '$300,000 Combined Single Limit'],
  },
];
/** A report's rows as the agent reads them (report-view.jsx): label, what it says, its tag. @param {typeof import('../../../sidepanel/panel/report-rows.js')} reportRows @param {{ label?: string, source?: { tag?: unknown } | null }} rec */
const rowSaid = (reportRows, rec) => {
  const head = reportRows.rowHead(rec, rec.source?.tag ?? null);
  return { label: rec.label, value: head.value, tag: head.tag?.text ?? null };
};
/** The panel reopened off the rater, then its tab on GEICO's Quote & Coverages (kept reports not made yet). @param {unknown} reports @param {import('./safety-03-helpers.js').FakeKit} kit */
async function onGeicoCoverages(reports, kit) {
  const p = await reopenedWithReports({ reports, url: 'https://example.test/', kit });
  put(p.core.state, { tab: { id: 7, url: GEICO_URL, carrier: geico } });
  p.core.state.tabSteps.set(7, 'Quote & Coverages');
  return p;
}

test('a kept report is made again as the page is now: a question gone is not listed and holds nothing; "On the page now" is the page\'s (GEICO, 2026-10-28)', async () => {
  /** @type {unknown[]} */
  const reads = [];
  const p = await onGeicoCoverages(
    {
      scope: 'intake-a',
      entries: [
        {
          key: '7|/quote||Quote & Coverages',
          page: '/quote',
          active: {},
          at: 100,
          frames: GEICO_KEPT(),
        },
        {
          key: '7|/quote||Additional Business Info',
          page: '/quote',
          active: {},
          at: 50,
          frames: GEICO_KEPT(),
        },
      ],
    },
    {
      present: (/** @type {unknown} */ asked) => {
        reads.push(asked);
        return GEICO_LIVE;
      },
      readBack: () => [],
    },
  );
  const { state } = p.core;
  await p.core.restoreReports(7);
  // One read of the page, for every item of the report in front; none for the other step's.
  expect(plain(reads)).toEqual([
    [
      { key: 'cov:um', label: 'Uninsured Motorist Bodily Injury (includes Underinsured)' },
      { key: 'cov:pd', label: 'Property Damage Liability (PD)' },
      { key: 'cov:umpd', label: 'Uninsured Motorist Property Damage (UMPD)' },
      {
        key: 'cov:bodily injury or combined single limit liability',
        label: 'Bodily Injury or Combined Single Limit Liability',
        stepId: 1,
      },
    ],
  ]);
  // The frames each is made again from: property damage and UMPD gone, UM as the page has it now,
  // the answers that went in kept; another step's page isn't in front, so nothing is dropped and
  // nothing is said of what its page shows.
  const [front] = p.fill.liveFrames(GEICO_KEPT(), GEICO_LIVE);
  expect(plain(front.noData)).toEqual([]);
  expect(plain(front.failed.map((x) => [x.key, x.current, x.options]))).toEqual([
    [
      'cov:um',
      '$300,000 Combined Single Limit',
      ['$100,000 Combined Single Limit', '$300,000 Combined Single Limit'],
    ],
  ]);
  expect(front.filled.length).toBe(1);
  const [unread] = p.fill.liveFrames(GEICO_KEPT(), null);
  expect(plain(unread.noData.map((x) => [x.key, x.current]))).toEqual([
    ['cov:pd', null],
    ['cov:umpd', null],
  ]);

  // As the panel draws it: UM alone is left (Continue and the dock wait on it only), saying what the
  // page shows now.
  const shown = state.reports.get('7|/quote||Quote & Coverages');
  expect(state.reportFor).toBe(shown);
  const needs = shown.list.filter((r) => r.type === 'need');
  expect(needs.map((r) => rowSaid(p.reportRows, r).label)).toEqual([
    'Uninsured Motorist Bodily Injury (includes Underinsured)',
  ]);
  expect([shown.left, shown.otherLeft]).toEqual([1, 1]);
  // Its why, then what the page shows now (report-view.jsx).
  expect([needs[0].x.why, p.reportRows.nowSaid(needs[0].now)]).toEqual([
    'Couldn\'t fill: no option matches "$100,000/$300,000"',
    ' On the page now: $300,000 Combined Single Limit.',
  ]);
  // The other step's rows say nothing of their page until it is in front and read.
  const other = state.reports.get('7|/quote||Additional Business Info');
  const pd = other.list.find(
    (r) => rowSaid(p.reportRows, r).label === 'Property Damage Liability (PD)',
  );
  expect(p.reportRows.nowSaid(pd.now)).toBe('');
  expect(
    other.list.some(
      (r) => rowSaid(p.reportRows, r).label === 'Uninsured Motorist Property Damage (UMPD)',
    ),
  ).toBe(true);
});

// The answers listed hold to it too: one whose question a later answer took off the page has no row
// (GEICO: property damage filled, then the CSL limit removed it), and each row shows what the page
// shows; one the page changed since is the page's, not counted as the fill's.
test("an answer whose question is gone has no row; each answer row shows the page's value, a changed one as the page's", async () => {
  const frames = () => [
    {
      fields: 3,
      kept: [],
      failed: [],
      noData: [],
      leftRequired: [],
      unknown: [],
      checks: [],
      actions: [],
      filled: [
        { label: 'Property Damage Liability (PD)', key: 'cov:pd', shown: '$50,000', stepId: 1 },
        { label: 'Zip Code', key: 'ref:Zip', shown: '21000', stepId: 2 },
        {
          label: 'Medical Payments (MED)',
          key: 'cov:med',
          shown: '$5,000',
          stepId: 3,
          standard: true,
        },
      ],
    },
  ];
  // Read from the page (restore): PD gone, the ZIP in the page's format, MED changed by the page.
  const live = [
    { key: 'ref:Zip', label: 'Zip Code', shown: '21000-1234', agrees: true },
    { key: 'cov:med', label: 'Medical Payments (MED)', shown: 'Not Included', agrees: false },
  ];
  let reads = 0;
  const p = await onGeicoCoverages(
    {
      scope: 'intake-a',
      entries: [
        {
          key: '7|/quote||Quote & Coverages',
          page: '/quote',
          active: {},
          at: 100,
          frames: frames(),
        },
      ],
    },
    {
      present: () => {
        reads++;
        return live;
      },
      readBack: () => live.map((x) => ({ ...x, label: x.label })),
    },
  );
  await p.core.restoreReports(7);
  expect(reads, 'one read for every answer').toBe(1);
  const [fresh] = p.fill.liveFrames(frames(), live);
  expect(
    plain(fresh.filled.map((x) => [x.key, x.gone ?? false, x.now ?? null, x.changed ?? null])),
  ).toEqual([
    ['cov:pd', true, null, null],
    ['ref:Zip', false, '21000-1234', null],
    ['cov:med', false, 'Not Included', 'page'],
  ]);
  // As the panel draws it (the kit's reconciled report reads the same).
  const entry = p.core.state.reports.get('7|/quote||Quote & Coverages');
  expect(
    entry.list.map((r) => {
      const s = rowSaid(p.reportRows, r);
      return [s.label, s.value, s.tag];
    }),
    "no row for property damage; the page's values",
  ).toEqual([
    ['Zip Code', '21000-1234', null],
    ['Medical Payments (MED)', 'Not Included', 'Changed on the page'],
  ]);
  expect(entry.filled, "the page's change is not counted as the fill's answer").toBe(1);
  // Kept unread (another page in front): nothing dropped, nothing said of the page.
  const [unread] = p.fill.liveFrames(frames(), null);
  expect(plain(unread.filled.map((x) => [x.gone ?? false, x.now ?? null]))).toEqual([
    [false, null],
    [false, null],
    [false, null],
  ]);
});

// The report shown, checked against the page (checkItems: one message for all its items): a question
// gone from the page leaves the list and the count (back if the page draws it again), one the fill
// knew off screen stays, a settled one is left as it is, and each other one says what the page shows.
test('the review list follows the page: a gone question leaves it and holds nothing, in one read of the page', async () => {
  // The report's rows (needRecord): `now`, what each says the page shows (showLive).
  const row = (
    /** @type {string} */ key,
    /** @type {string} */ field,
    { offPage = false, settled = /** @type {string | null} */ (null) } = {},
  ) => ({
    type: 'need',
    x: { key, label: field, controlKind: 'select' },
    key,
    field,
    offPage,
    settled,
    finish: false,
    gone: false,
    pickable: false,
    options: /** @type {string[]} */ ([]),
    offered: null,
    now: /** @type {string | null} */ ('before'),
  });
  const rows = [
    row('cov:pd', 'Property Damage Liability (PD)'),
    row('cov:um', 'UM'),
    row('cov:gl', 'GL limit', { offPage: true }),
    row('cov:done', 'Marked', { settled: 'marked' }),
  ];
  /** @type {unknown} */
  let live = [
    { key: 'cov:um', label: 'UM', current: '$300,000 Combined Single Limit', options: [] },
  ];
  /** @type {{ key: string }[][]} */
  const asked = [];
  const chrome = makeChrome();
  onPage(chrome, {
    present: (/** @type {{ key: string }[]} */ items) => {
      asked.push(items);
      return live;
    },
  });
  const { core, fill } = await bootPanel({ chrome });
  const { state } = core;
  const entry = {
    key: '7|/quote',
    tabId: 7,
    page: '/quote',
    fields: 6,
    left: 3,
    otherLeft: 3,
    plan: [],
    list: rows,
    filter: 'all',
  };
  put(state, {
    tab: { id: 7, url: GEICO_URL, carrier: { id: 'geico' } },
    reportFor: entry,
    filling: false,
  });
  await fill.checkItems();
  expect(asked.length, 'one read for every item').toBe(1);
  expect(
    asked[0].map((x) => x.key),
    'a settled item is not asked about',
  ).toEqual(['cov:pd', 'cov:um', 'cov:gl']);
  expect(rows.map((r) => [r.key, r.gone])).toEqual([
    ['cov:pd', true],
    ['cov:um', false],
    ['cov:gl', false],
    ['cov:done', false],
  ]);
  expect(
    rows.map((r) => r.now),
    'what the page shows now, never what it showed before',
  ).toEqual([null, '$300,000 Combined Single Limit', null, 'before']);
  await vi.waitFor(() =>
    expect(document.getElementById('announce')?.textContent).toBe('2 left for you on this page.'),
  );
  expect([entry.left, entry.otherLeft], 'the gone question holds nothing').toEqual([2, 2]);
  // Drawn again: back in the list.
  live = [
    .../** @type {object[]} */ (live),
    { key: 'cov:pd', label: 'Property Damage Liability (PD)', current: '$50,000', options: [] },
  ];
  await fill.checkItems();
  expect([rows[0].gone, rows[0].now, entry.left]).toEqual([false, '$50,000', 3]);
  // A page that couldn't be read, another page in front, or a fill running: nothing is judged.
  live = null;
  await fill.checkItems();
  state.tab.url = 'https://sales.geico.com/other';
  live = [];
  await fill.checkItems();
  state.tab.url = GEICO_URL;
  state.filling = true;
  await fill.checkItems();
  state.filling = false;
  expect([rows.map((r) => r.gone), asked.length]).toEqual([[false, false, false, false], 3]);
});

test("kept reports go with the shown ones: a closed tab's, a cleared page's, all for a new or cleared client (W43-39)", async () => {
  const stored = () => ({
    intake: { kept: true },
    'reports:7': {
      scope: 'intake-a',
      entries: [
        { key: '7|A', page: 'A' },
        { key: '7|B', page: 'B' },
      ],
    },
    'reports:8': { scope: 'intake-a', entries: [{ key: '8|A', page: 'A' }] },
  });
  /** @param {import('./chrome-fake.js').FakeChrome} chrome */
  const seed = (chrome) => {
    for (const [k, v] of Object.entries(stored())) chrome.api.storage.session.data.set(k, v);
  };
  const { core, chrome } = await loadPanel();
  seed(chrome);
  core.forgetKeptReports((e) => e.tabId === 8);
  await settle();
  expect([...chrome.api.storage.session.data.keys()].sort()).toEqual(['intake', 'reports:7']);
  core.forgetKeptReports((e) => e.key === '7|A');
  await settle();
  expect(sessionValue(chrome, 'reports:7').entries.map((e) => e.key)).toEqual(['7|B']);
  core.forgetKeptReports(() => true);
  await settle();
  expect([...chrome.api.storage.session.data.keys()], 'the intake itself stays').toEqual([
    'intake',
  ]);
  expect(sessionValue(chrome, 'intake')).toEqual({ kept: true });

  // dropReports, the shown ones' (a closed tab's, as the panel hears it closed; a cleared client's all):
  // the kept ones go with them.
  const opened = makeChrome();
  const panel = await bootPanel({ chrome: opened });
  seed(opened);
  const keptKeys = () =>
    [...opened.api.storage.session.data.keys()].filter((k) => k.startsWith('reports:'));
  opened.events.tabs.onRemoved.fire(8);
  await settle();
  expect(keptKeys()).toEqual(['reports:7']);
  panel.coordinator.dropReports();
  await settle();
  expect(keptKeys()).toEqual([]);
  expect(sessionValue(opened, 'intake')).toEqual({ kept: true });
});

test("a fill's report is kept for the panel opened again; one made again from it keeps its key and time and moves no step (W43-39)", async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(1_000);
  const { core, fill, reportModel, chrome, usageLog } = await bootPanel();
  const { state } = core;
  usageLog.restoreSession({ id: 'quote-1', intakeId: 'intake-a' });
  const tab = { id: 7, url: quoteTab(7, 'AddDriver').url, carrier: progressive };
  put(state, { tab, active: { drivers: 1, vehicles: 0, trailers: 0 } });
  state.tabSteps.clear();
  const entries = async () => {
    await settle();
    return sessionValue(chrome, 'reports:7')?.entries ?? [];
  };
  const frame = {
    fields: 1,
    filled: [{ label: 'Zip Code', shown: '21000' }],
    kept: [],
    failed: [],
    noData: [],
    leftRequired: [],
    actions: [],
  };
  const key = reportModel.reportKey(7, 'AddDriver', progressive, state.active);
  expect(key).toBe('7|AddDriver|d1|');
  vi.setSystemTime(1_000);
  fill.renderReport([frame], { tabId: 7, page: 'AddDriver' });
  const [kept, ...others] = await entries();
  expect(others.length).toBe(0);
  expect([kept.key, kept.page, kept.active.drivers, kept.stopped, kept.at]).toEqual([
    key,
    'AddDriver',
    1,
    false,
    1_000,
  ]);
  expect(kept.frames).toEqual([frame]);
  expect(state.reportFor.restored).toBeFalsy();
  // Answers filled while Continue is tried again in a moment: kept too (again, as of then). The
  // silent one isn't.
  vi.setSystemTime(2_000);
  fill.renderReport([frame], { tabId: 7, page: 'AddDriver', retrying: true });
  expect((await entries()).map((e) => e.at)).toEqual([2_000]);
  vi.setSystemTime(3_000);
  fill.renderReport(
    [
      {
        fields: 0,
        filled: [],
        kept: [],
        failed: [],
        leftRequired: [],
        actions: [],
        noData: [],
        notDrawn: true,
      },
    ],
    { tabId: 7, page: 'AddDriver', retrying: true },
  );
  expect((await entries()).map((e) => e.at)).toEqual([2_000]);
  vi.setSystemTime(4_000);
  fill.renderReport([{ ...frame, stepKey: 'Drivers' }], {
    tabId: 7,
    page: 'AddDriver',
    keptKey: '7|AddDriver|d1|',
    restoredAt: 1234,
  });
  expect(
    (await entries()).map((e) => e.at),
    "one made again from what was kept isn't kept again",
  ).toEqual([2_000]);
  expect([state.reportFor.key, state.reportFor.at, state.reportFor.restored]).toEqual([
    '7|AddDriver|d1|',
    1234,
    true,
  ]);
  // An earlier step's report leaves the tab's step (one a fill just made sets it).
  put(state, { tab: { id: 7, url: GEICO_URL, carrier: geico } });
  fill.renderReport([{ ...frame, stepKey: 'Quote & Coverages' }], {
    tabId: 7,
    page: '/quote',
    keptKey: '7|/quote||Quote & Coverages',
    restoredAt: 1234,
  });
  expect(state.tabSteps.size).toBe(0);
  fill.renderReport([{ ...frame, stepKey: 'Quote & Coverages' }], { tabId: 7, page: '/quote' });
  expect(state.tabSteps.get(7)).toBe('Quote & Coverages');
  // A panel opened again doesn't keep the pause, so a stop made again doesn't say it.
  put(state, { tab });
  const halted = {
    fields: 0,
    filled: [],
    kept: [],
    failed: [],
    leftRequired: [],
    actions: [],
    noData: [],
    halted: true,
    reason: 'The page changed.',
  };
  fill.renderReport([halted], { tabId: 7, page: 'AddDriver' });
  expect(state.reportFor.error).toBe('Automatic filling and helpers paused. The page changed.');
  fill.renderReport([halted], { tabId: 7, page: 'AddDriver', keptKey: key, restoredAt: 1234 });
  expect(state.reportFor.error).toBe('The page changed.');
});

/** The agent's browser tab in front, as Chrome has it: the panel follows it (refreshTab). @param {import('./chrome-fake.js').FakeChrome} chrome @param {number} id */
const tabInFront = (chrome, id) => {
  for (const t of chrome.tabs.values()) t.active = t.id === id;
};

test('a Luna request waiting for a follow-up fill belongs to its tab', async () => {
  const chrome = makeChrome();
  chrome.openTab({ ...quoteTab(1, 'CoveragesRates'), active: true });
  chrome.openTab({ ...quoteTab(2, 'CoveragesRates'), active: false });
  const { core, tab } = await bootPanel({ chrome });
  const { state } = core;
  expect(state.tab.id).toBe(1);
  state.assistPage = 'CoveragesRates';
  tabInFront(chrome, 2);
  await tab.refreshTab();
  expect(
    [state.tab.id, state.assistPage],
    'another quote on the same page starts without it',
  ).toEqual([2, null]);
  tabInFront(chrome, 1);
  await tab.refreshTab();
  expect([state.tab.id, state.assistPage], 'back on the first quote it is still waiting').toEqual([
    1,
    'CoveragesRates',
  ]);
});

test('each quote tab keeps its own active vehicle and driver', async () => {
  const chrome = makeChrome();
  chrome.openTab({ ...quoteTab(1, 'AddVehicle'), active: true });
  chrome.openTab({ ...quoteTab(2, 'AddVehicle'), active: false });
  const { core, tab } = await bootPanel({ chrome });
  const { state } = core;
  state.active = { drivers: 0, vehicles: 2, trailers: 0 };
  tabInFront(chrome, 2);
  await tab.refreshTab();
  expect(state.active).toEqual({ drivers: 0, vehicles: 0, trailers: 0 });
  state.active.vehicles = 0;
  tabInFront(chrome, 1);
  await tab.refreshTab();
  expect(state.active.vehicles, 'the first quote is back on its own vehicle').toBe(2);
  tabInFront(chrome, 2);
  await tab.refreshTab();
  expect(state.active.vehicles).toBe(0);
});

// Codex on PR #21: on a page of tiles only, the vehicle-type note was hidden by "No form fields".
test('a page without form fields still shows what needs the agent', async () => {
  const { core, fill } = await bootPanel();
  const { state } = core;
  put(state, { tab: { id: 7, url: quoteTab(7, 'MostCommonVehicles').url, carrier: progressive } });
  fill.renderReport([
    {
      fields: 0,
      filled: [],
      kept: [],
      failed: [],
      leftRequired: [],
      actions: [],
      noData: [
        {
          label: 'Vehicle type',
          key: null,
          note: "Tanker isn't matched to a Progressive tile yet: pick the vehicle yourself.",
        },
      ],
    },
  ]);
  await vi.waitFor(() => {
    const text = document.getElementById('report')?.textContent ?? '';
    expect(text).toMatch(/Vehicle type/);
    expect(text).toMatch(/pick the vehicle yourself/);
  });
  expect(state.reportFor.notice).toBeUndefined();
  // A page that should have questions and has none yet (pagekit notDrawn), filled again: said empty.
  fill.renderReport([
    {
      fields: 0,
      filled: [],
      kept: [],
      failed: [],
      leftRequired: [],
      actions: [],
      noData: [],
      notDrawn: true,
    },
  ]);
  expect(state.reportFor.notice, 'an empty page is still said to be empty (in step 2)').toMatch(
    /No questions found on this page/,
  );
  expect(state.reportFor.empty).toBeUndefined();
  // One with no question for the fill (a unit list, every unit on it) is done (W43-40).
  fill.renderReport([
    { fields: 0, filled: [], kept: [], failed: [], leftRequired: [], actions: [], noData: [] },
  ]);
  expect(state.reportFor.notice).toBe('Nothing to fill on this page.');
  expect(state.reportFor.empty).toBe(true);
});

// The layout recorder, against a page whose kit says what it shows: `capture`'s controls (`page`:
// the page as the page itself names it), `busy` while it loads. Nothing is captured before the page has been quiet for the
// recorder's delay (`quiet` moves the clock past it); `events` are the usage log's layout and
// change events, in order.
/**
 * @param {() => unknown} controls
 * @param {{ busy?: () => unknown, capture?: () => Promise<unknown> | unknown, page?: string }} [options]
 */
async function layoutPanel(controls, { busy = () => false, capture, page = 'Vehicles' } = {}) {
  vi.useFakeTimers();
  const chrome = makeChrome();
  const kit = {
    busy,
    capture:
      capture ??
      (() => ({
        controls: controls(),
        buttons: ['Continue'],
        isTopFrame: true,
        page,
        step: '',
        messages: [],
      })),
  };
  const kitPage = onPage(chrome, kit);
  const panel = await loadPanel({ chrome });
  panel.usageLog.restoreSession({ id: 'quote-1', intakeId: 'intake-1' });
  /** @type {LoggedEvent[]} */
  const events = [];
  panel.usageLog.onLogged((list) =>
    events.push(
      .../** @type {LoggedEvent[]} */ (list).filter((e) =>
        ['page_layout', 'layout_error', 'field_change'].includes(e.type ?? ''),
      ),
    ),
  );
  const record = {
    garaging: { state: 'FL' },
    operations: { businessClass: 'Expediter' },
    vehicles: [{ type: 'Cargo Van' }],
    trailers: [],
    drivers: [{}],
    coverage: {},
    applicant: {},
    claims: {},
    priorInsurance: [],
  };
  put(panel.core.state, {
    intake: { record },
    tab: { id: 1, url: quoteTab(1, page).url, carrier: { id: 'progressive', layoutUrl: /./ } },
    active: { drivers: 0, vehicles: 0, trailers: 0 },
  });
  const { state } = panel.core;
  const quiet = async () => {
    await vi.advanceTimersByTimeAsync(1_200);
    await state.layoutChain;
  };
  return {
    ...panel,
    state,
    events,
    quiet,
    kitPage,
    kit,
    showPage: (/** @type {string} */ next) => {
      state.tab.url = quoteTab(1, next).url;
    },
  };
}

test('a page layout is logged again when only its choices or required questions change', async () => {
  /** @type {object[]} */
  let controls;
  const { coordinator, events } = await layoutPanel(() => controls);
  const distance = (/** @type {string[]} */ options, extra = {}) => ({
    q: '2B9D',
    kind: 'select',
    label: 'Farthest distance',
    required: false,
    options,
    ...extra,
  });
  controls = [distance(['50 miles', '200 miles'])];
  await coordinator.recordLayout('Vehicles');
  await coordinator.recordLayout('Vehicles');
  // The same first choices, but the list grew past what a capture keeps.
  controls = [distance(['50 miles', '200 miles'], { optionsTruncated: true })];
  await coordinator.recordLayout('Vehicles');
  controls = [distance(['50 miles', '200 miles', 'Unlimited'], { optionsTruncated: true })];
  await coordinator.recordLayout('Vehicles');
  controls = [
    distance(['50 miles', '200 miles', 'Unlimited'], { optionsTruncated: true, required: true }),
  ];
  await coordinator.recordLayout('Vehicles');
  // Codex on PR #43: the same number under another data-model name is a carrier rename.
  controls = [
    distance(['50 miles', '200 miles', 'Unlimited'], {
      optionsTruncated: true,
      required: true,
      ref: 'RiskInput.RadiusRenamed',
    }),
  ];
  await coordinator.recordLayout('Vehicles');
  expect(
    events.map((e) => e.type),
    'an unchanged layout once; a change of choices, cut, required or data-model name again',
  ).toEqual(Array(5).fill('page_layout'));
  expect(
    events
      .slice(0, 4)
      .map((e) => [
        e.fields[0].options.length,
        !!e.fields[0].required,
        !!e.fields[0].optionsTruncated,
      ]),
  ).toEqual([
    [2, false, false],
    [2, false, true],
    [3, false, true],
    [3, true, true],
  ]);
  expect(events[4].fields[0].ref).toBe('RiskInput.RadiusRenamed');
});

test('Yes, No, Yes on a question with a follow-up logs three layouts, with the picks and no staff names', async () => {
  /** @type {object[]} */
  let controls;
  const { coordinator, events } = await layoutPanel(() => controls, { page: 'Operations' });
  const hazmat = (/** @type {string} */ selected) => ({
    q: '2A1',
    kind: 'radio',
    label: 'Hauls hazmat?',
    options: ['Yes', 'No'],
    selected,
  });
  const placards = { q: '2A2', kind: 'text', label: 'Placards carried', pageHasValue: false };
  const producer = {
    q: '396',
    kind: 'select',
    label: 'Producer',
    options: [],
    selected: 'JANE DOE-1',
  };
  for (const [answer, followUp] of /** @type {const} */ ([
    ['Yes', true],
    ['No', false],
    ['Yes', true],
  ])) {
    controls = [hazmat(answer), ...(followUp ? [placards] : []), producer];
    await coordinator.recordLayout('Operations', 'changed');
  }
  expect(events.length).toBe(3);
  expect(events.map((e) => e.fields.map((/** @type {{ q: string }} */ f) => f.q))).toEqual([
    ['2A1', '2A2', '396'],
    ['2A1', '396'],
    ['2A1', '2A2', '396'],
  ]);
  expect(events.map((e) => e.fields[0].selected)).toEqual(['Yes', 'No', 'Yes']);
  expect(events.map((e) => [e.reason, e.fields.at(-1).selected])).toEqual(
    Array(3).fill(['changed', undefined]),
  );
  expect(events[0].fields[1].pageHasValue).toBe(false);
  // Picking another answer that changes nothing else logs nothing: the pick is in the change event.
  controls = [hazmat('No'), placards, producer];
  await coordinator.recordLayout('Operations', 'changed');
  expect(events.length).toBe(3);
});

test('layouts are taken as the page changes, without any fill, once the page is quiet', async () => {
  let controls = [
    { q: '2A1', kind: 'radio', label: 'Hauls hazmat?', options: ['Yes', 'No'], selected: 'Yes' },
  ];
  let loading = false;
  const { coordinator, events, quiet, state, kitPage, kit } = await layoutPanel(() => controls, {
    busy: () => loading,
  });
  // Changes close together make one capture with all their reasons.
  coordinator.scheduleLayout('Vehicles', 'changed');
  coordinator.scheduleLayout('Vehicles', 'appeared');
  await quiet();
  expect(events.length).toBe(1);
  expect(events[0].reason).toBe('appeared+changed');

  // Still loading: asked again, then captured once quiet.
  controls = [
    ...controls,
    { q: '2A2', kind: 'text', label: 'Placards carried', options: [], selected: '' },
  ];
  loading = true;
  coordinator.scheduleLayout('Vehicles', 'removed');
  await quiet();
  expect(events.length).toBe(1);
  loading = false;
  await quiet();
  expect(events.length).toBe(2);
  expect(events[1].reason).toBe('removed');

  // A fill under way (here or in another tab, and it may fail without a layout): the capture
  // waits for it instead of being dropped, and reads nothing meanwhile.
  controls = [controls[0]];
  state.filling = true;
  coordinator.scheduleLayout('Vehicles', 'changed');
  /** @type {string[]} */
  const read = [];
  for (const name of /** @type {const} */ (['busy', 'capture'])) {
    const asked = kit[name];
    kit[name] = () => {
      read.push(name);
      return asked();
    };
  }
  await quiet();
  expect(read, 'nothing read while the fill runs').toEqual([]);
  await quiet();
  expect(events.length).toBe(2);
  state.filling = false;
  await quiet();
  expect(
    events.map((e) => e.reason),
    'asked again later, once the fill ended',
  ).toEqual(['appeared+changed', 'removed', 'changed']);
  expect(read).toEqual(['busy', 'capture']);
  // A practice page: nothing scheduled.
  state.tab.carrier.practice = true;
  const asks = kitPage.calls.length;
  coordinator.scheduleLayout('Vehicles', 'changed');
  expect(state.layoutPending).toBe(null);
  await quiet();
  expect([events.length, kitPage.calls.length]).toEqual([3, asks]);
});

test('a layout that cannot be read is counted and logged once per page and error', async () => {
  const { coordinator, events, state } = await layoutPanel(
    () => {
      throw new Error('Frame with ID 0 was removed.');
    },
    { page: 'Rates' },
  );
  await coordinator.recordLayout('Rates', 'arrived');
  await coordinator.recordLayout('Rates', 'changed');
  expect(state.layoutErrors).toBe(2);
  expect(events.map((e) => [e.type, e.page, e.reason, e.error])).toEqual([
    ['layout_error', 'Rates', 'arrived', 'frame gone'],
  ]);
});

test('with no fill at all, Yes, No, Yes on the page logs each change and the three layouts in order', async () => {
  /** @type {object[]} */
  let controls;
  const { usage, events, quiet } = await layoutPanel(() => controls, { page: 'Operations' });
  const sender = { tab: { id: 1 }, frameId: 0 };
  const hazmat = (/** @type {string} */ selected) => ({
    q: '2A1',
    kind: 'radio',
    label: 'Hauls hazmat?',
    options: ['Yes', 'No'],
    selected,
  });
  const placards = { q: '2A2', kind: 'text', label: 'Placards carried', pageHasValue: false };
  for (const [from, to, event] of /** @type {const} */ ([
    ['', 'Yes', 'new_fields'],
    ['Yes', 'No', 'removed_fields'],
    ['No', 'Yes', 'new_fields'],
  ])) {
    controls = [hazmat(to), ...(event === 'new_fields' ? [placards] : [])];
    usage.onRecorderMessage(
      {
        ra: 'usage',
        event: 'field_changes',
        page: 'Operations',
        forms: null,
        changes: [
          {
            key: '2A1',
            q: '2A1',
            kind: 'radio',
            label: 'Hauls hazmat?',
            before: from,
            after: to,
            agent: false,
            combo: false,
          },
        ],
      },
      sender,
      () => {},
    );
    usage.onRecorderMessage(
      { ra: 'usage', event, page: 'Operations', keys: ['2A2'] },
      sender,
      () => {},
    );
    await quiet();
  }
  expect(
    events.map((e) =>
      e.type === 'page_layout'
        ? `layout:${e.fields.map((/** @type {{ q: string }} */ f) => f.q).join('+')}:${e.reason}`
        : `change:${e.to}`,
    ),
  ).toEqual([
    'change:Yes',
    'layout:2A1+2A2:appeared+changed',
    'change:No',
    'layout:2A1:changed+removed',
    'change:Yes',
    'layout:2A1+2A2:appeared+changed',
  ]);
});

test('layout work for one quote is dropped once another intake is loaded or the client cleared', async () => {
  const controls = [
    { q: '2A1', kind: 'radio', label: 'Hauls hazmat?', options: ['Yes', 'No'], selected: 'Yes' },
  ];
  const answer = () => ({
    controls,
    buttons: [],
    isTopFrame: true,
    page: 'Vehicles',
    step: '',
    messages: [],
  });
  let capture = /** @type {() => unknown} */ (answer);
  const { coordinator, events, quiet, state, usageLog } = await layoutPanel(() => controls, {
    capture: () => capture(),
  });
  const quote = (/** @type {string | null} */ id) =>
    usageLog.restoreSession(id ? { id, intakeId: `intake-${id}` } : null);
  // Waiting for the page to be quiet when the next intake loads: its wait is cancelled, and one
  // whose wait outlives the switch is dropped.
  coordinator.scheduleLayout('Vehicles', 'changed');
  coordinator.cancelLayouts();
  await quiet();
  coordinator.scheduleLayout('Vehicles', 'changed');
  quote('quote-2');
  await quiet();
  expect(events.length).toBe(0);
  // Already capturing when the client is cleared: what comes back isn't logged.
  capture = () => {
    quote(null);
    return answer();
  };
  await coordinator.recordLayout('Vehicles', 'fill');
  // Queued under the old quote, run after the switch: asked for while another capture reads.
  quote('quote-3');
  /** @type {() => void} */
  let release = () => {};
  const reading = new Promise((resolve) => {
    release = () => resolve(undefined);
  });
  capture = async () => {
    await reading;
    return answer();
  };
  const first = coordinator.recordLayout('Vehicles', 'fill');
  const queued = coordinator.recordLayout('Vehicles', 'fill');
  await vi.advanceTimersByTimeAsync(0);
  quote('quote-4');
  release();
  await Promise.all([first, queued]);
  expect(events.length).toBe(0);
  expect(state.layoutErrors).toBe(0);
  await quiet();
  expect(events.length).toBe(0);
});

test('a page that cannot be asked whether it is quiet is counted like an unreadable layout', async () => {
  let busy = /** @type {() => boolean} */ (
    () => {
      throw new Error('Cannot access contents of the page.');
    }
  );
  const { coordinator, events, quiet, state, showPage } = await layoutPanel(() => [], {
    busy: () => busy(),
  });
  coordinator.scheduleLayout('Vehicles', 'arrived');
  await quiet();
  expect(state.layoutErrors).toBe(1);
  expect(events.map((e) => [e.type, e.reason, e.error])).toEqual([
    ['layout_error', 'arrived', 'page not accessible'],
  ]);
  // The tab moved on meanwhile: nothing to report.
  busy = () => {
    showPage('Drivers');
    throw new Error('Frame was removed.');
  };
  coordinator.scheduleLayout('Vehicles', 'changed');
  await quiet();
  expect(state.layoutErrors).toBe(1);
  expect(events.length).toBe(1);
});

// Luna's side of the claims box and the page review: OpenAI's API, as the panel calls it with the
// agent's own key. The Decisions API isn't on (as today: 501), so the generative review answers;
// `answer(name, sent)` gives what Luna returns for the request named `name`, or a Response.
/** @typedef {{ label: string, options: Record<string, string> }} LunaField */
/** @typedef {{ claimsBox?: Record<string, string>, fields?: Record<string, LunaField>, sources?: Record<string, { basis?: string, path?: string, rule?: string }>, proposed?: Record<string, unknown>,
 *   pageAnswers?: unknown, intake?: unknown, body: Record<string, unknown> }} LunaRequest */
/**
 * @param {(name: string, sent: LunaRequest) => unknown} answer
 * @param {(questions: unknown) => unknown} [decisions] the Decisions API's answer (a Response: refused), when it is on
 */
function openAi(
  answer,
  decisions = () => Response.json({ error: { message: 'decisions not enabled' } }, { status: 501 }),
) {
  vi.stubGlobal(
    'fetch',
    async (/** @type {unknown} */ url, /** @type {{ body?: string }} */ init = {}) => {
      const { hostname, pathname } = new URL(String(url));
      if (hostname !== 'api.openai.com') throw new TypeError('Failed to fetch');
      if (pathname === '/v1/decisions') {
        const judged = await decisions(JSON.parse(init.body ?? '{}'));
        return judged instanceof Response
          ? judged
          : Response.json({ model: 'gpt-6-luna', answers: judged });
      }
      const body = JSON.parse(init.body ?? '{}');
      const out = await answer(body.text?.format?.name ?? '', {
        ...JSON.parse(body.input[0].content),
        body,
      });
      if (out instanceof Response) return out;
      return Response.json({
        status: 'completed',
        model: 'gpt-6-luna',
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: JSON.stringify(out) }],
          },
        ],
        usage: {
          input_tokens: 5,
          output_tokens: 1,
          input_tokens_details: { cached_tokens: 2 },
          output_tokens_details: { reasoning_tokens: 3 },
        },
      });
    },
  );
}

/**
 * @typedef {{ record: { applicant: Record<string, unknown>, operations: Record<string, unknown>, claims: { text: string | null, aiNtl?: boolean }, coverage: Record<string, unknown>,
 *   notes?: { text: string | null }, [k: string]: unknown }, warnings: { code: string, level: string, path?: string, msg: string }[], done: number[],
 *   notesReview?: { done?: boolean, failed?: boolean } | null, ntlAdded?: boolean, [k: string]: unknown }} ClaimsIntake
 */
/** A client's record whose claims box Luna reads, as the intake gives it. @param {string} text @param {Record<string, unknown>} [extra] @returns {ClaimsIntake} */
const claimsIntake = (text, extra = {}) => ({
  record: {
    applicant: { name: 'Acme Trucking' },
    operations: {},
    garaging: {},
    vehicles: [],
    trailers: [],
    drivers: [],
    priorInsurance: [],
    claims: { text },
    coverage: { cargo: true, ntl: null },
    ...extra,
  },
  fileName: 'intake.pdf',
  stats: { filled: 10 },
  warnings: [{ code: 'other', level: 'check', path: 'operations.other', msg: 'Other.' }],
  done: [],
});

/**
 * The panel with the AI assistant on and Luna answering the claims-box review: the first line asks
 * for non-trucking liability (`ntl: false`: none does). Each request waits (`answer` lets the oldest one go and the panel finish
 * with it); `reply` is what the next request gets ('fail': a refused key). `logs`: the reviews the
 * usage log was given.
 * @param {ClaimsIntake} [intake]
 */
async function claimsPanel(intake) {
  const chrome = makeChrome();
  chrome.api.storage.local.data.set('settings', { aiOn: true, lunaKey: 'synthetic-key' });
  const panel = await bootPanel({ chrome, ai: true });
  panel.usageLog.restoreSession({ id: 'quote-1', intakeId: 'intake-1' });
  /** @type {LoggedEvent[]} */
  const logs = [];
  panel.usageLog.onLogged((list) =>
    logs.push(
      .../** @type {LoggedEvent[]} */ (eventsOf(list, 'ai_suggest')).filter(
        (e) => e.page === 'ClaimsBox',
      ),
    ),
  );
  /** @type {{ lines: Record<string, string>, reply: string }[]} */
  const requests = [];
  /** @type {(() => void)[]} */
  const gates = [];
  const t = { reply: 'ok', ntl: true };
  openAi(async (name, sent) => {
    if (name !== 'claims_review') throw new Error(`unexpected request: ${name}`);
    const { reply } = t;
    requests.push({ lines: sent.claimsBox, reply });
    await new Promise((resolve) => {
      gates.push(() => resolve(undefined));
    });
    if (reply === 'fail') return new Response('{}', { status: 403 });
    return {
      lines: Object.fromEntries(
        Object.keys(sent.claimsBox).map((id, i) => [
          id,
          {
            ntl: t.ntl && i === 0,
            coverageChange: false,
            businessYears: null,
            businessSince: null,
            generalLiability: false,
          },
        ]),
      ),
    };
  });
  const { state } = panel.core;
  if (intake) put(state, { intake });
  const review = (/** @type {{ retry?: boolean }} */ options = {}) =>
    panel.assistant.reviewClaimsBox(options);
  const answer = async () => {
    await vi.waitFor(() => expect(gates.length).toBeGreaterThan(0));
    /** @type {() => void} */ (gates.shift())();
    await settle(20);
  };
  const codes = (/** @type {ClaimsIntake} */ of) => of.warnings.map((w) => [w.code, w.level]);
  /** Settings' Suggest answers switched off or on. @param {boolean} on */
  const assistant = async (on) => {
    await panel.usageLog.saveSettings({ aiOn: on });
  };
  return Object.assign(t, { ...panel, state, requests, logs, review, answer, codes, assistant });
}

test('Luna reads the claims box once per intake, visibly fails, and retries on a settings change', async () => {
  const intake = claimsIntake('Leased on with Acme Trucking, needs coverage off dispatch');
  const t = await claimsPanel(intake);
  const first = t.review();
  t.review();
  expect(t.state.notesAsking, 'taken before the settings were read').toBe(intake);
  await t.answer();
  await first;
  expect(t.requests.length, 'two triggers close together ask once').toBe(1);
  expect(
    JSON.stringify(t.requests[0].lines),
    'names are redacted before the request',
  ).not.toContain('Acme');
  expect(t.codes(intake)).toEqual([
    ['other', 'check'],
    ['ai.ntl', 'check'],
  ]);
  const event = t.logs[0];
  expect(Object.keys(event).sort(), 'counts only, never the text').toEqual([
    'cacheWriteTokens',
    'cachedTokens',
    'intakeId',
    'items',
    'leave',
    'model',
    'modelCalls',
    'ms',
    'page',
    'reasoningTokens',
    'session',
    'suggested',
    'tokensIn',
    'tokensOut',
    'type',
  ]);
  expect(JSON.stringify(event)).not.toMatch(/off dispatch|Acme/);
  await t.review({ retry: true });
  expect(t.requests.length, 'once per intake').toBe(1);

  // A failure is a Check intake item, not silence; a plain reload doesn't ask again.
  const failing = claimsIntake('Needs physical damage');
  failing.done = [0];
  put(t.state, { intake: failing });
  t.reply = 'fail';
  t.review();
  await t.answer();
  expect(t.codes(failing)).toEqual([
    ['other', 'check'],
    ['ai.claims-review-failed', 'check'],
  ]);
  expect(failing.warnings[1].msg).toMatch(/Read them for coverage requests/);
  expect(t.logs.at(-1)?.error).toBe('This OpenAI key cannot use the AI assistant.');
  await t.review();
  expect(t.requests.length, 'not retried on every panel reload').toBe(2);
  // A settings change tries again; the failure item is replaced in place (checked marks are by position).
  t.reply = 'ok';
  t.review({ retry: true });
  await t.answer();
  expect(t.codes(failing)).toEqual([
    ['other', 'check'],
    ['ai.claims-reviewed', 'info'],
    ['ai.ntl', 'check'],
  ]);
  expect(failing.done).toEqual([0]);
});

// Windows smoke on PR #72 (mock:luna, 2026-10-10): chrome.storage gives objects back with their
// keys sorted. The panel reopening on the same intake took that order for a coverage edit, retired
// Luna's items, sent the claims box again and saved the intake over a change made meanwhile.
test('reopening the panel on a reviewed intake neither re-reads the claims box nor retires its items', async () => {
  const intake = claimsIntake('Leased on, needs coverage off dispatch', {
    coverage: {
      autoLiability: 'Yes',
      autoLiabLimit: '$1M CSL',
      cargo: true,
      cargoLimit: 100000,
      gl: false,
      glLimit: null,
      ntl: null,
      hasGl: null,
    },
  });
  const t = await claimsPanel(intake);
  t.review();
  await t.answer();
  expect(t.requests.length).toBe(1);
  // What chrome.storage.session hands the reopened panel: the same values, keys in sorted order.
  const sortedKeys = (/** @type {unknown} */ v) =>
    Array.isArray(v)
      ? v.map(sortedKeys)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, sortedKeys(/** @type {Record<string, unknown>} */ (v)[k])]),
          )
        : v;
  const reopened = /** @type {ClaimsIntake} */ (sortedKeys(plain(intake)));
  expect(JSON.stringify(reopened.record.coverage), 'the round trip reorders the keys').not.toBe(
    JSON.stringify(intake.record.coverage),
  );
  put(t.state, { intake: reopened });
  await t.review();
  await settle(10);
  expect(t.requests.length, 'the box is not sent again').toBe(1);
  expect(reopened.notesReview, 'the review stands').toEqual(intake.notesReview);
  expect(t.codes(reopened), "Luna's item is not retired").toEqual([
    ['other', 'check'],
    ['ai.ntl', 'check'],
  ]);
  // Client has GL answers Luna's own question: no change to the box either.
  reopened.record.coverage.hasGl = true;
  await t.review();
  await settle(10);
  expect(t.requests.length, 'Client has GL is no coverage edit').toBe(1);
  // A real coverage edit still counts.
  reopened.record.coverage.cargoLimit = 50000;
  t.review();
  await vi.waitFor(() => expect(t.requests.length, 'an edited coverage is read again').toBe(2));
  expect(reopened.warnings[1].code).toBe('ai.claims-superseded');
  await t.answer();
});

// Codex on PR #22.
test('a settings change during a review runs it again, an edit during it discards the answer, a replaced intake gets nothing', async () => {
  // The key is corrected while the old-key request is still out: tried again once it fails.
  const intake = claimsIntake('Needs physical damage');
  const corrected = await claimsPanel(intake);
  corrected.reply = 'fail';
  corrected.review();
  await vi.waitFor(() => expect(corrected.requests.length).toBe(1));
  corrected.reply = 'ok';
  await corrected.review({ retry: true });
  expect(corrected.requests.length, 'one request at a time').toBe(1);
  await corrected.answer();
  expect(corrected.requests.length, 'the queued retry runs once the first ends').toBe(2);
  await corrected.answer();
  expect(intake.notesReview.done).toBe(true);
  expect(corrected.codes(intake).map(([code]) => code)).toEqual([
    'other',
    'ai.claims-reviewed',
    'ai.ntl',
  ]);

  // The agent edits the claims box while Luna reads the old text: that answer is dropped, the
  // new text is read. Setting NTL itself (not sent to Luna) doesn't count as a change.
  const edited = claimsIntake('Needs physical damage');
  const t = await claimsPanel(edited);
  t.review();
  await vi.waitFor(() => expect(t.requests.length).toBe(1));
  edited.record.coverage.ntl = true;
  edited.record.claims.text = 'Needs hired auto';
  await t.answer();
  expect(t.logs[0].error).toBe('Answer discarded: the claims box or coverages changed.');
  expect(edited.notesReview, 'not marked reviewed').toBeUndefined();
  expect(t.codes(edited), 'no warning from the old text').toEqual([['other', 'check']]);
  expect(t.requests.length, 'the new text is read').toBe(2);
  expect(Object.values(t.requests[1].lines)).toEqual(['Needs hired auto']);
  await t.answer();
  expect(edited.notesReview.done).toBe(true);
  const ntlOnly = claimsIntake('NTL please');
  const untouched = await claimsPanel(ntlOnly);
  untouched.review();
  await vi.waitFor(() => expect(untouched.requests.length).toBe(1));
  ntlOnly.record.coverage.ntl = true;
  await untouched.answer();
  expect(untouched.requests.length, 'setting NTL is not a change to what Luna read').toBe(1);
  expect(ntlOnly.notesReview.done).toBe(true);

  // A request for an intake that was replaced meanwhile: no result, and the usage is logged as the
  // quote the review began in, never the new one's (CodeRabbit on PR #391).
  for (const reply of /** @type {const} */ (['ok', 'fail'])) {
    const old = claimsIntake('NTL please');
    const replaced = await claimsPanel(old);
    replaced.reply = reply;
    replaced.review();
    await vi.waitFor(() => expect(replaced.requests.length).toBe(1));
    put(replaced.state, { intake: claimsIntake('') });
    replaced.usageLog.restoreSession({ id: 'quote-2', intakeId: 'intake-2' });
    await replaced.answer();
    expect(replaced.codes(old), reply).toEqual([['other', 'check']]);
    expect(old.notesReview, reply).toBeUndefined();
    expect(replaced.logs.length, reply).toBe(1);
    expect(
      [replaced.logs[0].session, replaced.logs[0].intakeId],
      `${reply}: the quote it began in`,
    ).toEqual(['quote-1', 'intake-1']);
    expect(replaced.logs[0].error, reply).toBe(
      reply === 'ok'
        ? 'Answer discarded: the intake was replaced.'
        : 'This OpenAI key cannot use the AI assistant.',
    );
    if (reply === 'ok')
      expect(
        [replaced.logs[0].tokensIn, replaced.logs[0].modelCalls],
        'the tokens it spent',
      ).toEqual([5, 1]);
  }
});

// Codex on PR #22: an edit after a finished review is read again; Luna's old items are replaced in place.
test('the claims box is reviewed again after the agent edits what Luna read', async () => {
  const intake = claimsIntake('Needs physical damage');
  const t = await claimsPanel(intake);
  t.review();
  await t.answer();
  expect(t.codes(intake).map(([code]) => code)).toEqual(['other', 'ai.ntl']);
  intake.done = [1];
  await t.review();
  expect(t.requests.length, 'unchanged: not read again').toBe(1);
  intake.record.coverage.ntl = true;
  await t.review({ retry: true });
  expect(t.requests.length, 'setting NTL is not a change to what Luna read').toBe(1);
  // Unanswered again, so Luna's NTL flag on the new text is an item.
  intake.record.coverage.ntl = null;
  intake.record.claims.text = 'Needs physical damage\nNeeds hired auto';
  t.review({ retry: true });
  await t.answer();
  expect(t.requests.length, 'the edited box is read again').toBe(2);
  expect(
    t.codes(intake),
    'the old item is replaced in place (checked marks are by position), the new one added',
  ).toEqual([
    ['other', 'check'],
    ['ai.claims-superseded', 'info'],
    ['ai.ntl', 'check'],
  ]);
  expect(intake.done).toEqual([1]);
});

// PR #95: the Additional Notes box is part of what Luna read. Editing it retires Luna's items and
// reads again; an intake without the box (saved before it existed) keeps its review context.
test("editing the Additional Notes box retires Luna's items and reads again", async () => {
  const intake = claimsIntake('No', { notes: { text: 'Needs physical damage' } });
  const t = await claimsPanel(intake);
  t.review();
  await t.answer();
  expect(t.codes(intake).map(([code]) => code)).toEqual(['other', 'ai.ntl']);
  intake.record.notes.text = 'Needs physical damage\nNeeds hired auto';
  t.review({ retry: true });
  await t.answer();
  expect(t.requests.length, 'the edited notes are read again').toBe(2);
  expect(t.codes(intake)).toEqual([
    ['other', 'check'],
    ['ai.claims-superseded', 'info'],
    ['ai.ntl', 'check'],
  ]);
  // Only notes text changes what was read: none, or a blank box, reads as before the box existed.
  const older = claimsIntake('Needs physical damage');
  put(t.state, { intake: older });
  t.review();
  await t.answer();
  expect(t.requests.length).toBe(3);
  older.record.notes = { text: null };
  await t.review({ retry: true });
  await settle(10);
  expect([t.requests.length, t.codes(older).map(([code]) => code)]).toEqual([
    3,
    ['other', 'ai.ntl'],
  ]);
  older.record.notes = { text: 'Financed' };
  t.review({ retry: true });
  await t.answer();
  expect(t.requests.length).toBe(4);
});

test('a panel edit of the claims box or the Additional Notes box asks Luna again; other edits do not', async () => {
  const intake = claimsIntake('No', { notes: { text: null } });
  const t = await claimsPanel(intake);
  const ntlItem = () => intake.warnings.find((w) => w.code === 'coverage.ntl')?.msg ?? null;
  // Its text is also checked against the notes at once (claimsTextEdited: the NTL item).
  await t.record.agentEdit('notes.text', 'Needs hired auto and NTL', 'textarea');
  expect(ntlItem()).toContain('"Needs hired auto and NTL"');
  await t.answer();
  expect(t.requests.map((r) => Object.values(r.lines))).toEqual([['Needs hired auto and NTL']]);
  await t.record.agentEdit('claims.text', 'Yes, 1 accident and bobtail wanted', 'textarea');
  expect(ntlItem()).toContain('"Yes, 1 accident and bobtail wanted"');
  await t.answer();
  expect(t.requests.length).toBe(2);
  expect(Object.values(t.requests[1].lines)).toContain('Yes, 1 accident and bobtail wanted');
  const was = intake.warnings.map((w) => w.msg);
  await t.record.agentEdit('applicant.name', 'X', 'text');
  await settle(10);
  expect([t.requests.length, intake.warnings.map((w) => w.msg)]).toEqual([2, was]);
});

// Audit 2026-11-07, DATA-04: a correction in the panel left what was derived from the corrected box
// as the intake had it. The edit recomputes it from the corrected record (the claims answer, the
// ownership its notes give), the checks follow in place, and the check list is said again.
test('a panel edit of the claims box recomputes what derives from it and says the checks again', async () => {
  const panel = await bootPanel();
  panel.usageLog.restoreSession({ id: 'quote-1', intakeId: 'intake-1' });
  /** @type {LoggedEvent[]} */
  const logged = [];
  panel.usageLog.onLogged((list) =>
    logged.push(.../** @type {LoggedEvent[]} */ (eventsOf(list, 'intake_edit'))),
  );
  const { state } = panel.core;
  const intake = {
    ...claimsIntake(''),
    record: {
      ...claimsIntake('').record,
      claims: { text: 'Clean MVR', hasClaims: false, notes: null },
      notes: { text: null },
      applicant: { name: 'Acme Trucking', yearEstablished: 2021, yearsInBusiness: 5 },
      operations: { vehicleOwnership: null },
      vehicles: [{ type: 'Box Truck' }],
      coverage: {},
    },
    warnings: [
      {
        code: 'ownership.missing',
        path: 'operations.vehicleOwnership',
        level: 'check',
        msg: 'Not selected.',
      },
    ],
    agentEdited: /** @type {string[]} */ ([]),
    readFrom: /** @type {Record<string, string[]>} */ ({}),
  };
  put(state, { intake });
  panel.record.render();
  expect(state.checks.cards.length, 'the ownership check is open').toBe(1);
  await panel.record.agentEdit('claims.text', 'Yes - 1 accident 2024\nFinanced', 'textarea');
  expect([
    intake.record.claims.hasClaims,
    intake.record.claims.notes,
    intake.record.operations.vehicleOwnership,
  ]).toEqual([true, 'Financed', 'Financed']);
  expect(intake.readFrom).toEqual({ 'operations.vehicleOwnership': ['claims_details'] });
  expect(intake.warnings.length, 'kept by position').toBe(1);
  expect(logged.map((e) => [e.path, e.warnings])).toEqual([['claims.text', []]]);
  // The recomputed rows stay shown in the client details, and the check list is said again with the
  // ownership check retired.
  const rows = () =>
    new Map(
      state.details.sections
        .flatMap((sec) => sec.rows)
        .filter((r) => r.path)
        .map((r) => [r.path, r]),
    );
  for (const path of ['claims.hasClaims', 'claims.notes', 'operations.vehicleOwnership'])
    expect(rows().get(path)?.empty, path).toBe(false);
  expect(intake.warnings[0].level).toBe('info');
  expect(state.checks.cards).toEqual([]);
  // An edit that changes no check says nothing again.
  const [checks, details] = [state.checks, state.details];
  await panel.record.agentEdit('applicant.name', 'X', 'text');
  expect([state.checks === checks, state.details === details]).toEqual([true, true]);
  expect(logged.map((e) => e.path)).toEqual(['claims.text', 'applicant.name']);
  // A recomputed value that empties keeps its row shown as the edit is made, under the agent's eyes
  // as they type (the drawer is said again without it later).
  const editing = panel.record.agentEdit('claims.text', 'Clean MVR', 'textarea');
  expect([intake.record.claims.notes ?? null, rows().get('claims.notes')?.empty]).toEqual([
    null,
    false,
  ]);
  await editing;
});

// Codex on PR #22: an edit retires Luna's old items even when no new review can run.
test('editing what Luna read retires its items at once, also with the assistant off', async () => {
  const intake = claimsIntake('Needs physical damage');
  const t = await claimsPanel(intake);
  t.review();
  await t.answer();
  expect(t.codes(intake).map(([code]) => code)).toEqual(['other', 'ai.ntl']);
  intake.record.claims.text = 'Financed';
  await t.assistant(false);
  await t.review({ retry: true });
  await settle(10);
  expect(t.codes(intake)).toEqual([
    ['other', 'check'],
    ['ai.claims-superseded', 'info'],
  ]);
  expect(t.requests.length, 'no request without the assistant').toBe(1);
  expect(intake.notesReview, 'read again once the assistant can').toBe(null);
});

// Codex on PR #22: the long-claims-box item is the code's own; a coverage edit doesn't retire it.
test("the long-claims-box item stays while the box is still too long, and isn't added twice", async () => {
  const long = Array.from({ length: 25 }, (_, i) => `Truck ${i} detail line`).join('\n');
  const intake = claimsIntake(long);
  const t = await claimsPanel(intake);
  t.ntl = false;
  t.review();
  await t.answer();
  expect(t.codes(intake)).toEqual([
    ['other', 'check'],
    ['ai.claims-truncated', 'check'],
  ]);
  await t.assistant(false);
  intake.record.coverage.cargo = false;
  await t.review({ retry: true });
  expect(t.codes(intake), 'kept with the assistant off').toEqual([
    ['other', 'check'],
    ['ai.claims-truncated', 'check'],
  ]);
  await t.assistant(true);
  t.review({ retry: true });
  await t.answer();
  expect(t.requests.length).toBe(2);
  expect(intake.warnings.filter((w) => w.code === 'ai.claims-truncated').length).toBe(1);
  intake.record.claims.text = 'short now';
  await t.assistant(false);
  await t.review({ retry: true });
  expect(
    intake.warnings.some((w) => w.code === 'ai.claims-truncated' && w.level === 'check'),
    'retired once the box is short enough',
  ).toBe(false);
});

// Codex on PR #22: the intake's own NTL item and the checked long-box / failed-review items follow
// claims-box edits; Luna's NTL flag holds Rates; a done Add NTL survives a panel reload.
test('claims-box edits keep the NTL, long-box and failed-review items current', async () => {
  const { ntlCheckMessage } = await import('../../../src/normalize.js');
  const panel = await bootPanel();
  const intake = /** @type {ClaimsIntake} */ ({
    ...claimsIntake('No\nNeeds NTL'),
    done: [0, 1, 2],
    warnings: [
      {
        code: 'coverage.ntl',
        path: 'coverage.ntl',
        level: 'check',
        msg: ntlCheckMessage('Needs NTL'),
      },
      {
        code: 'ai.claims-truncated',
        path: 'claims.text',
        level: 'check',
        msg: 'Read only the first lines.',
      },
      { code: 'ai.claims-review-failed', path: 'claims.text', level: 'check', msg: 'Failed.' },
    ],
  });
  put(panel.core.state, { intake });
  intake.record.claims.text = 'No\nNeeds bobtail off dispatch';
  panel.assistant.claimsTextEdited(intake);
  expect(intake.warnings[0].msg, 'the quoted line follows the edit').toContain(
    '"Needs bobtail off dispatch"',
  );
  expect(intake.done, 'all three are asked again for the new text').toEqual([]);
  intake.done = [0];
  intake.record.claims.text = 'No\nFinanced';
  panel.assistant.claimsTextEdited(intake);
  expect(
    [intake.warnings[0].level, intake.warnings.length],
    'retired in place when NTL is no longer mentioned',
  ).toEqual(['info', 3]);
  intake.record.claims.text = 'No\nNTL please';
  panel.assistant.claimsTextEdited(intake);
  expect(intake.warnings.length, 'the retired item is not reused as a fourth').toBe(3);
  const fresh = /** @type {ClaimsIntake} */ ({ ...claimsIntake('No\nNTL please'), warnings: [] });
  put(panel.core.state, { intake: fresh });
  panel.assistant.claimsTextEdited(fresh);
  expect(
    fresh.warnings.map((w) => [w.code, w.level]),
    'an NTL mention added after load is asked',
  ).toEqual([['coverage.ntl', 'check']]);
  await settle();
});

test("Luna's NTL flag holds Rates until superseded, and a done Add NTL survives a panel reload", async () => {
  const intake = claimsIntake('Needs bobtale coverage');
  const t = await claimsPanel(intake);
  t.review();
  await t.answer();
  expect(intake.record.claims.aiNtl, 'the plan sees the unresolved NTL flag').toBe(true);
  intake.record.claims.text = 'Financed';
  await t.assistant(false);
  await t.review({ retry: true });
  expect(intake.record.claims.aiNtl, 'cleared with its item').toBe(false);
  put(t.state, { tab: { ...quoteTab(1, 'CoveragesRates'), carrier: progressive } });
  const frames = /** @type {Parameters<typeof t.coordinator.rememberFill>[0]} */ (
    /** @type {unknown} */ ([
      { actions: [{ id: 'addNtl', text: 'Add NTL' }], protectedKeys: [], filled: [] },
    ])
  );
  t.coordinator.rememberFill(frames);
  expect(intake.ntlAdded).toBe(true);
  await settle();
  expect(
    sessionValue(t.chrome, 'intake').ntlAdded,
    'kept with the intake (session storage), not only in memory',
  ).toBe(true);
});

// Codex on PR #21: on Add Vehicle (one vehicle at a time, the same field keys for each) an agent
// correction on the first vehicle must not leave the next vehicle's box unfilled.
test('agent edits are protected per vehicle on vehicle pages and per page elsewhere', async () => {
  const { core, fill, scope } = await bootPanel();
  const { state } = core;
  const onPageNamed = (/** @type {string} */ page) =>
    put(state, { tab: { ...quoteTab(1, page), carrier: progressive } });
  onPageNamed('AddVehicle');
  put(state, { active: { vehicles: 0, drivers: 0, trailers: 0 }, agentKeys: new Map() });
  // Mark done on a question of the first vehicle's form (its row in the fill's report).
  fill.renderReport(
    [
      {
        fields: 1,
        filled: [],
        kept: [],
        failed: [],
        noData: [{ label: 'Year', key: '2091', note: 'Pick it.' }],
        leftRequired: [],
        actions: [],
      },
    ],
    { tabId: 1, page: 'AddVehicle' },
  );
  const rec = state.reportFor.list.find((r) => r.type === 'need');
  await fill.rowActs.markRow(rec, { tabId: 1, page: 'AddVehicle' });
  expect([...state.agentKeys.entries()].map(([k, v]) => [k, [...v]])).toEqual([
    ['AddVehicle|v0', ['2091']],
  ]);
  expect(scope.editScope('AddVehicle')).toBe('AddVehicle|v0');
  state.active = { ...state.active, vehicles: 1 };
  expect(
    state.agentKeys.get(scope.editScope('AddVehicle')),
    'the next vehicle starts unprotected',
  ).toBeUndefined();
  expect(scope.editScope('CoveragesRates'), 'other pages keep their page key').toBe(
    'CoveragesRates',
  );
  onPageNamed('AddDriver');
  expect(scope.editScope('AddDriver')).toBe('AddDriver|d0');
});

// Codex on PR #21: a retired AI pick's protected key is removed from the vehicle it was made on.
test('a retired AI pick is unprotected in its own vehicle scope, not the active one', async () => {
  const { core } = await loadPanel();
  const { state } = core;
  const tab = { ...quoteTab(1, 'AddVehicle'), carrier: progressive };
  const intake = {};
  const sig = core.aiCacheSignature({
    tabId: 1,
    page: 'AddVehicle',
    model: 'gpt-6-luna',
    contextHash: 'context',
    itemHash: 'item',
    quoteHash: 'quote-a',
  });
  // Picked on the first vehicle, for a quote the tab no longer shows (its fingerprint).
  const pick = { key: '2CA7', done: 'auto', quoteHash: 'quote-a', editScope: 'AddVehicle|v0' };
  put(state, {
    tab,
    intake,
    active: { vehicles: 1, drivers: 0, trailers: 0 },
    aiCache: new Map([[sig, pick]]),
    agentKeys: new Map([
      ['AddVehicle|v0', new Set(['2CA7'])],
      ['AddVehicle|v1', new Set(['2CA7'])],
    ]),
  });
  expect(core.aiFingerprint(tab.url)).not.toBe('quote-a');
  expect(
    await core.retireAiOrigins({ tabId: 1, tabUrl: tab.url, intake, carrier: progressive }),
  ).toBe(true);
  expect(state.aiCache.size).toBe(0);
  expect([...state.agentKeys.get('AddVehicle|v0')], 'removed where the pick was made').toEqual([]);
  expect(
    [...state.agentKeys.get('AddVehicle|v1')],
    "the active vehicle's own protection is untouched",
  ).toEqual(['2CA7']);
});

// A page review: the fill's report left questions with choices (`items`), and runAssist asks Luna
// about them. Each question's answer is `pick` (an option label, citing a TNI rule, which the
// evidence check then supports unless `unsupported`) or a leave (`missing`, `chose`, …).
/** @typedef {{ key: string, label: string, controlKind?: string, options?: string[], path?: string, [k: string]: unknown }} AskItem */
/** @type {AskItem} */
const FREIGHTLINER = {
  key: '1FF9',
  label: '2016 FREIGHTLINER CASCADIA 125',
  controlKind: 'radio',
  options: ['Yes', 'No'],
};
/** What Luna answers one question: a pick (`pick`: an option's text; `cite: false` without a source), or why it leaves it. */
/** @typedef {{ pick?: string, cite?: boolean, missing?: string, conflict?: string, bogus?: boolean }} LunaSays */
/**
 * The panel with a fill's report on Progressive's Coverages & Rates (tab 1) whose questions Luna is
 * asked about, on the quote of intake-1. `luna` answers each question of a request, or the whole
 * request (a Response); `check`: the evidence check of a pick; `decisions`: the Decisions API, off
 * (501) unless given. `proposals` and `checks` are the requests Luna got, `said` what the report says.
 * @param {(field: LunaField & { id: string }) => LunaSays | Response | Promise<LunaSays | Response>} luna
 * @param {{ record?: Record<string, unknown>, settings?: Record<string, unknown>, snapshot?: unknown, carrier?: Record<string, unknown>,
 *   check?: (pick: { label: string }) => unknown, decisions?: (questions: unknown) => unknown, kit?: import('./safety-03-helpers.js').FakeKit }} [options]
 */
async function pageReview(
  luna,
  {
    record = {},
    settings = {},
    snapshot = [],
    carrier = progressive,
    check = () => ({ supported: true, gap: '' }),
    decisions,
    kit = {},
  } = {},
) {
  const chrome = makeChrome();
  chrome.api.storage.local.data.set('settings', {
    aiOn: true,
    lunaKey: 'synthetic-key',
    ...settings,
  });
  const url = quoteTab(1, 'CoveragesRates').url;
  onPage(chrome, { decisionSnapshot: () => JSON.stringify([url, snapshot]), ...kit });
  const p = await bootPanel({ chrome, ai: true });
  p.usageLog.restoreSession({ id: 'quote-1', intakeId: 'intake-1' });
  /** @type {LoggedEvent[]} */
  const logged = [];
  p.usageLog.onLogged((list) =>
    logged.push(.../** @type {LoggedEvent[]} */ (list).filter((e) => /^ai_/.test(e.type ?? ''))),
  );
  /** @type {LunaRequest[]} */
  const proposals = [];
  /** @type {LunaRequest[]} */
  const checks = [];
  openAi(async (name, sent) => {
    if (sent.proposed) {
      checks.push(sent);
      return {
        decisions: Object.fromEntries(
          Object.entries(sent.proposed).map(([id, x]) => [
            id,
            check(/** @type {{ label: string }} */ (x)),
          ]),
        ),
      };
    }
    if (!sent.fields) throw new Error(`unexpected request: ${name}`);
    proposals.push(sent);
    const rule = Object.entries(sent.sources ?? {}).find(([, x]) => x.basis === 'tni_rule')?.[0];
    /** @type {Record<string, unknown>} */
    const decided = {};
    for (const [id, field] of Object.entries(sent.fields)) {
      const said = await luna({ id, ...field });
      if (said instanceof Response) return said;
      const option = said.bogus
        ? 'not an option'
        : (Object.keys(field.options).find((o) => field.options[o] === said.pick) ?? '__leave__');
      decided[id] = {
        option,
        sourceIds: said.pick != null && said.cite !== false && rule ? [rule] : [],
        explanation: 'Synthetic.',
        missingInformation: said.missing ? [said.missing] : [],
        conflicts: said.conflict ? [said.conflict] : [],
        nextStep: '',
      };
    }
    return { decisions: decided };
  }, decisions);
  const { state } = p.core;
  const intake = claimsIntake('', {
    claims: { text: null },
    coverage: {},
    vehicles: [],
    drivers: [],
    ...record,
  });
  put(state, {
    intake,
    tab: { id: 1, url, carrier },
    active: { drivers: 0, vehicles: 0, trailers: 0 },
  });
  const ctx = { tabId: 1, page: 'CoveragesRates', carrier };
  /** The fill's report on the page, with these questions left. @param {AskItem[]} items */
  const fill = (items = [FREIGHTLINER]) => {
    const frames = [
      {
        fields: 1,
        filled: [],
        kept: [],
        failed: [],
        noData: items,
        leftRequired: [],
        unknown: [],
        actions: [],
        checks: [],
      },
    ];
    p.fill.renderReport(frames, { tabId: 1, page: 'CoveragesRates' });
    return frames;
  };
  const ask = (/** @type {AskItem[]} */ items = [FREIGHTLINER]) =>
    p.assistant.runAssist(fill(items), ctx);
  const events = (/** @type {string} */ type) => logged.filter((e) => e.type === type);
  return {
    ...p,
    fillModule: p.fill,
    state,
    intake,
    ctx,
    logged,
    events,
    proposals,
    checks,
    fill,
    ask,
    said: () => document.getElementById('report')?.textContent ?? '',
  };
}

/** A request's answer held until the test lets it go (`open`), and whether Luna was asked (`asked`). */
function held(/** @type {LunaSays | (() => LunaSays | Response)} */ answer) {
  let open = () => {};
  const gate = new Promise((resolve) => {
    open = () => resolve(undefined);
  });
  const luna = async () => {
    await gate;
    return typeof answer === 'function' ? answer() : answer;
  };
  return { luna, open: () => open() };
}
const asked = (/** @type {{ proposals: unknown[] }} */ t, n = 1) =>
  vi.waitFor(() => expect(t.proposals.length).toBe(n));

// CodeRabbit on #391: an intake replaced while Luna answered moved the review's spent tokens to the
// next quote, as log() stamps the session current when it is called.
test("a page review's ai_suggest is logged as the quote it began in, also when the intake was replaced meanwhile", async () => {
  /** @type {Awaited<ReturnType<typeof pageReview>>} */
  let late;
  late = await pageReview(() => {
    late.usageLog.restoreSession({ id: 'quote-2', intakeId: 'intake-2' });
    return { missing: 'x' };
  });
  await late.ask();
  /** @type {Awaited<ReturnType<typeof pageReview>>} */
  let failed;
  failed = await pageReview(() => {
    failed.usageLog.restoreSession({ id: 'quote-2', intakeId: 'intake-2' });
    return { bogus: true };
  });
  await failed.ask();
  expect(failed.events('ai_suggest')[0].error).toBe(
    'The AI assistant returned an invalid decision. Nothing was applied.',
  );
  for (const t of [late, failed]) {
    const [event] = t.events('ai_suggest');
    expect([event.session, event.intakeId, event.tokensIn]).toEqual(['quote-1', 'intake-1', 5]);
  }
  // No quote loaded when it began: logged as none, not as one loaded meanwhile.
  /** @type {Awaited<ReturnType<typeof pageReview>>} */
  let none;
  none = await pageReview(() => {
    none.usageLog.restoreSession({ id: 'quote-2', intakeId: 'intake-2' });
    return { missing: 'x' };
  });
  none.usageLog.restoreSession(null);
  await none.ask();
  expect([none.events('ai_suggest')[0].session, none.events('ai_suggest')[0].intakeId]).toEqual([
    null,
    null,
  ]);
});

// 2026-10-05 FL run: Luna answered in 17 s, but the page had changed meanwhile; the panel kept
// "Asking Luna about 14 questions…" on screen for minutes.
test('an AI answer that arrives after the page changed replaces the waiting message and is still logged', async () => {
  // Changed once Luna had answered, while OpenAI Decisions cross-checked its pick.
  /** @type {Awaited<ReturnType<typeof pageReview>>} */
  let t;
  t = await pageReview(() => ({ pick: 'Yes' }), {
    decisions: () => {
      put(t.state, { tab: { ...t.state.tab, url: quoteTab(1, 'CoveragesRates-Reload').url } });
      return Response.json({}, { status: 501 });
    },
  });
  await t.ask();
  expect(t.said()).toContain(
    'AI assistant: it answered after the tab or page changed, so nothing was applied. Click Fill this page to ask again.',
  );
  expect(t.said()).not.toMatch(/Asking/);
  expect(t.said(), 'stale suggestions are never shown as current').not.toContain('suggests');
  expect(t.state.aiCache.size, 'nor cached').toBe(0);
  const [event, ...others] = t.events('ai_suggest');
  expect(others.length).toBe(0);
  expect(event.tokensIn, 'the spent tokens are logged').toBe(10);
  expect(event.error).toBe('Answer discarded: the tab or page changed.');
  // CodeRabbit on PR #413: a discarded answer left nothing to the agent, so no ai_leave is logged.
  expect(t.events('ai_leave')).toEqual([]);
  // The same answer while the page is unchanged is shown.
  const fresh = await pageReview(() => ({ pick: 'Yes' }));
  await fresh.ask();
  expect(fresh.said()).toContain('The AI assistant suggests Yes');
  expect(fresh.events('ai_suggest')[0].error).toBeUndefined();
});

// What runAssist says above the list (the holder, ai-view.jsx): no key yet, with Add the key; a
// failure; nothing at all for a page with nothing to ask and no pick waiting.
test('Luna without a key says so above the list, and a failed review says it failed', async () => {
  const keyless = await pageReview(
    () => {
      throw new Error('never asked');
    },
    { settings: { lunaKey: '', serverUrl: '' } },
  );
  await keyless.ask();
  expect(keyless.said()).toContain('The AI assistant needs an OpenAI API key. ');
  expect([keyless.proposals.length, keyless.logged.length]).toEqual([0, 0]);
  const add = [...document.querySelectorAll('#report button')].find((b) =>
    /Add the key/.test(b.textContent ?? ''),
  );
  expect(keyless.state.settingsOpen).toBeFalsy();
  /** @type {HTMLButtonElement} */ (add).click();
  await vi.waitFor(() =>
    expect([keyless.state.settingsOpen, document.activeElement?.id]).toEqual([
      true,
      'ai-openai-key',
    ]),
  );
  // A failure says so where the suggestions would be, once, and logs what it was.
  const failed = await pageReview(
    () => new Response('{}', { status: 429, headers: { 'retry-after': '10' } }),
  );
  await failed.ask();
  expect(
    failed.said().match(/The AI assistant is busy or rate-limited\. Try again shortly\./g)?.length,
  ).toBe(1);
  expect(failed.said()).not.toContain('suggests');
  expect(failed.events('ai_suggest')[0].error).toBe(
    'The AI assistant is busy or rate-limited. Try again shortly.',
  );
  expect(failed.events('ai_suggest')[0].tokensIn ?? 0, 'a call never answered spent nothing').toBe(
    0,
  );
  // Audit 2026-11-07, AI-10: what a failed review spent before it stopped is logged with its error,
  // only as the usage counters.
  const spent = await pageReview(() => ({ pick: 'Yes' }), {
    check: () => ({ supported: 'maybe', gap: '', junk: 'x' }),
  });
  await spent.ask();
  const event = spent.events('ai_suggest')[0];
  expect([
    event.modelCalls,
    event.tokensIn,
    event.tokensOut,
    event.reasoningTokens,
    event.error,
  ]).toEqual([
    2,
    10,
    2,
    6,
    'The AI assistant returned an invalid evidence check. Nothing was applied.',
  ]);
  expect(
    Object.keys(event)
      .filter((k) => /^tokens|Tokens$|^modelCalls$|junk/.test(k))
      .sort(),
  ).toEqual([
    'cacheWriteTokens',
    'cachedTokens',
    'modelCalls',
    'reasoningTokens',
    'tokensIn',
    'tokensOut',
  ]);
  // Nothing to ask and nothing waiting: nothing is said, and no request goes out.
  const none = await pageReview(() => {
    throw new Error('never asked');
  });
  const frames = none.fill([]);
  const before = none.said();
  await none.assistant.runAssist(frames, none.ctx);
  expect([none.said(), none.proposals.length]).toEqual([before, 0]);
  // Nothing to ask, but a pick waiting for approval: its card is drawn from that pick, so once it
  // is approved the card drawn again says it went in (CodeRabbit on #253).
  const waiting = await pageReview(() => {
    throw new Error('never asked');
  });
  const { core, state } = waiting;
  const quoteHash = core.aiFingerprint(state.tab.url);
  const sig = core.aiCacheSignature({
    tabId: 1,
    page: 'CoveragesRates',
    model: 'gpt-6-luna',
    contextHash: 'context',
    itemHash: 'item',
    quoteHash,
  });
  state.aiCache.set(sig, {
    key: 'k1',
    label: 'Q1',
    controlKind: 'radio',
    options: ['Yes', 'No'],
    choice: 'Yes',
    done: 'auto',
    quoteHash,
    checks: [],
    tip: '',
  });
  await waiting.assistant.runAssist(waiting.fill([]), waiting.ctx);
  await settle();
  expect(waiting.said()).toContain('Picked by the AI assistant: Yes');
  expect(waiting.proposals.length).toBe(0);
});

// Audit 2026-11-07, AI-13 (the maintainer, 2026-11-07: pseudonymize): a question whose choices name
// the client goes to Luna with placeholders and its pick comes back as the page's choice, never as an
// automatic one; one code can't map stays with the agent.
test("a question whose choices name a driver goes to Luna with placeholders and its pick comes back as the page's", async () => {
  const t = await pageReview(
    ({ label }) => (label === 'Principal operator' ? { pick: 'Driver 2 (intake drivers[1])' } : {}),
    {
      record: {
        drivers: [
          { first: 'Maria', last: 'Lopez' },
          { first: 'Juan', last: 'Lopez' },
        ],
      },
      settings: { lunaAuto: true },
    },
  );
  await t.ask([
    {
      key: 'operator',
      label: 'Principal operator',
      controlKind: 'select',
      options: ['Maria Lopez', 'Juan Lopez', 'Other'],
    },
    { key: 'haz', label: 'Hazmat', controlKind: 'radio', options: ['Yes', 'No'] },
    { key: 'part', label: 'Who signs', controlKind: 'select', options: ['Maria', 'Other'] },
  ]);
  expect(
    Object.values(t.proposals[0].fields ?? {}).map((f) => [f.label, Object.values(f.options)]),
    'no driver name is sent; a question code cannot map is not asked',
  ).toEqual([
    [
      'Principal operator',
      ['Driver 1 (intake drivers[0])', 'Driver 2 (intake drivers[1])', 'Other'],
    ],
    ['Hazmat', ['Yes', 'No']],
  ]);
  expect([t.events('ai_suggest')[0].blocked, t.events('ai_suggest')[0].items]).toEqual([1, 2]);
  const operator = [...t.state.aiCache.values()].find((x) => x.key === 'operator');
  expect([operator.choice, operator.options, operator.autoOk]).toEqual([
    'Juan Lopez',
    ['Maria Lopez', 'Juan Lopez', 'Other'],
    false,
  ]);
  await settle();
  expect(t.said()).toContain('The AI assistant suggests Juan Lopez');
  expect(
    [t.events('ai_decision'), operator.done ?? null],
    'never put in automatically: picking a person is an identity match',
  ).toEqual([[], null]);
});

// Audit 2026-11-07, AI-08: while a developer recording runs on the tab, each Luna call goes into it,
// redacted with the recording's redactor; on another tab, or once it stops, nothing does.
test('a developer recording on the tab keeps each Luna call, redacted, and nothing otherwise', async () => {
  const item = {
    key: 'years',
    label: 'Years with Zephyr Freight',
    controlKind: 'radio',
    options: ['Yes', 'No'],
  };
  /** @type {{ kind: string, frame: number, page: string, call: string, t: number, tokensIn: number, request: { fields: Record<string, { label: string }> } }[]} */
  const added = [];
  const recordingOn = (/** @type {number} */ tabId) => ({
    tabId,
    stopping: false,
    redact: (/** @type {string} */ s) => s.replace('Zephyr Freight', '[client]'),
    store: { add: (/** @type {typeof added} */ events) => added.push(...events) },
  });
  const recording = recordingOn(1);
  // Stopped while Luna checks its own pick: the check isn't added.
  const t = await pageReview(() => ({ pick: 'Yes' }), {
    check: () => {
      recording.stopping = true;
      return { supported: true, gap: '' };
    },
  });
  put(t.state, { recording });
  await t.ask([item]);
  expect(t.checks.length).toBe(1);
  expect(
    added.map((e) => [e.kind, e.frame, e.page, e.call, e.request.fields.f1.label, e.tokensIn]),
  ).toEqual([['luna', 0, 'CoveragesRates', 'propose', 'Years with [client]', 5]]);
  expect(Number.isFinite(added[0].t)).toBe(true);
  for (const other of [recordingOn(2), null]) {
    const u = await pageReview(() => ({ pick: 'Yes' }));
    put(u.state, { recording: other });
    await u.ask([item]);
    expect([u.checks.length, added.length], 'nothing kept without a recording on this tab').toEqual(
      [1, 1],
    );
  }
});

// 2026-10-27: Luna sees the page's other answers (as the agent does), and the log says why questions
// were left, as counts.
test('Luna gets the page’s other answers from the snapshot, and the log counts why questions were left', async () => {
  const { promptHash } = await import('../../../src/ai/luna.js');
  const question = (/** @type {number} */ i, label = `Q${i}`) => ({
    key: `k${i}`,
    label,
    controlKind: 'radio',
    options: ['Yes', 'No'],
  });
  const t = await pageReview(
    ({ label }) =>
      label === 'Q0' ? { missing: 'the date' } : label === 'Q3' ? {} : { pick: 'Yes' },
    {
      check: ({ label }) => ({ supported: !/unsupported/.test(label), gap: '' }),
      snapshot: [
        { key: 'liab', label: 'Liability limit', kind: 'select', current: '$1,000,000 CSL' },
        { key: 'typed', label: 'Years in business', kind: 'text', current: '7' },
        { key: FREIGHTLINER.key, label: FREIGHTLINER.label, kind: 'select', current: null },
      ],
    },
  );
  // One question no request can hold even alone: its choices are past what Luna is sent.
  const huge = {
    key: 'k4',
    label: 'Q4',
    controlKind: 'select',
    options: Array.from({ length: 200 }, (_, i) => `${i} ${'long choice '.repeat(80)}`),
  };
  await t.ask([
    FREIGHTLINER,
    question(0),
    question(1, 'Q1 unsupported'),
    question(2, 'Q2 unsupported'),
    question(3),
    huge,
    question(5),
  ]);
  expect(
    t.proposals[0].pageAnswers,
    'choice answers only, not the questions asked or typed values',
  ).toEqual([{ label: 'Liability limit', answer: '$1,000,000 CSL' }]);
  const event = /** @type {Record<string, unknown>} */ (t.events('ai_suggest')[0]);
  const counted = [
    'leave',
    'leaveMissing',
    'leaveConflict',
    'leaveChose',
    'leaveNoSource',
    'leaveUnverified',
    'leaveTooLarge',
  ];
  expect(Object.fromEntries(counted.map((k) => [k, event[k]]))).toEqual({
    leave: 5,
    leaveMissing: 1,
    leaveConflict: 0,
    leaveChose: 1,
    leaveNoSource: 0,
    leaveUnverified: 2,
    leaveTooLarge: 1,
  });
  // Audit 2026-11-07, AI-04: which prompt the review got.
  expect(event.promptHash).toBe(await promptHash('progressive'));
  expect(event.promptHash).toMatch(/^[0-9a-f]{12}$/);
});

test('a failed page review logs the prompt it got, and only as a hash', async () => {
  const { promptHash } = await import('../../../src/ai/luna.js');
  const t = await pageReview(() => ({ pick: 'Yes' }), {
    check: () => ({ supported: 'maybe', gap: '' }),
  });
  await t.ask();
  const [event] = t.events('ai_suggest');
  expect([event.promptHash, event.error]).toEqual([
    await promptHash('progressive'),
    'The AI assistant returned an invalid evidence check. Nothing was applied.',
  ]);
  expect(event.promptHash).toMatch(/^[0-9a-f]{12}$/);
});

// Audit 2026-11-07, AI-07: each question Luna left is logged on its own (ai_leave), so a review sees
// which ones it keeps leaving; a decision names the TNI rules it cites by id.
test('each question Luna left is logged with its code and why, and a decision lists its cited rules', async () => {
  const t = await pageReview(({ label }) =>
    label.startsWith('Years') ? { missing: 'when' } : label === 'Hazmat' ? { pick: 'No' } : {},
  );
  await t.ask([
    {
      key: 'k0',
      q: '7Z',
      label: 'Years with Acme Trucking',
      controlKind: 'radio',
      options: ['Yes', 'No'],
      path: 'priorInsurance.years',
    },
    { key: 'k1', q: null, label: 'Other', controlKind: 'select', options: ['A', 'B'] },
    { key: 'k2', q: '7Y', label: 'Hazmat', controlKind: 'radio', options: ['Yes', 'No'] },
  ]);
  expect(t.logged.map((e) => e.type).slice(0, 3)).toEqual(['ai_suggest', 'ai_leave', 'ai_leave']);
  const [first, second] = t.events('ai_leave');
  expect(first).toEqual({
    type: 'ai_leave',
    carrier: 'progressive',
    page: 'CoveragesRates',
    q: '7Z',
    label: 'Years with [client]',
    controlKind: 'radio',
    leaveWhy: 'missing',
    intakePath: 'priorInsurance.years',
  });
  expect([second.q, second.leaveWhy, second.intakePath]).toEqual([null, 'chose', null]);
  // Which model picked it: kept on the cached answers, whose policy is the provider's whichever answered.
  expect([...t.state.aiCache.values()].map((x) => x.engine)).toEqual(['luna', 'luna', 'luna']);
  const ctx = { tabId: 4, carrier: progressive, page: 'Quote' };
  const decided = (/** @type {Record<string, unknown>} */ x) =>
    /** @type {Record<string, unknown>} */ (
      t.assistant.aiDecisionEvent({ label: 'Hazmat', choice: 'No', ...x }, ctx, 'accepted')
    );
  expect(decided({ ruleIds: ['general.hazmat-blank'] }).ruleIds).toEqual(['general.hazmat-blank']);
  expect(decided({ ruleIds: [] }).ruleIds).toBeUndefined();
  expect(decided({}).view, 'its view, as its field changes have (CodeRabbit on PR #413)').toBe(
    t.coordinator.viewOf(4, 'Quote', progressive),
  );
  expect(decided({ engine: 'decisions' }).engine).toBe('decisions');
  expect(decided({ engine: 'other' }).engine).toBeUndefined();
});

// What each group of a page review saw and answered goes to the log (ai_context), redacted as the
// decisions are, as the quote the review began in, also when the review failed; a request too large
// for the server goes without it.
test('each group Luna reviewed is logged with what it saw and answered, redacted, also when the review fails', async () => {
  const { POLICY_VERSION } = await import('../../../src/ai/luna.js');
  const years = {
    key: 'ref:Years',
    q: '7Z',
    label: 'Years with Acme Trucking',
    controlKind: 'radio',
    options: ['Yes', 'No'],
  };
  const t = await pageReview(() => ({ missing: 'when' }));
  await t.ask([years]);
  expect(t.logged.map((e) => e.type)).toEqual(['ai_suggest', 'ai_leave', 'ai_context']);
  const [suggest, , context] = t.logged;
  expect([
    context.carrier,
    context.page,
    context.view,
    context.session,
    context.intakeId,
    context.model,
    context.policy,
    context.promptHash,
    context.error,
  ]).toEqual([
    'progressive',
    'CoveragesRates',
    t.coordinator.viewOf(1, 'CoveragesRates', progressive),
    'quote-1',
    'intake-1',
    'gpt-6-luna',
    POLICY_VERSION,
    suggest.promptHash,
    null,
  ]);
  expect(context.request.fields.f1.label).toBe('Years with [client]');
  expect(context.refs.f1).toEqual({ q: '7Z', key: 'ref:Years' });
  expect(context.answer.decisions.f1.option).toBe('__leave__');
  expect([context.truncated, context.engine, context.crossCheck]).toEqual([
    undefined,
    'luna',
    undefined,
  ]);
  expect(suggest.engine, 'the page review says which model answered').toBe('luna');

  // A Luna group carries the cross-check's verdicts on its picks (OpenAI Decisions), never a pick
  // demoted because the check failed to run.
  const verdict = (/** @type {string} */ id, /** @type {number} */ supported) =>
    [
      [`${id}__supported`, supported],
      [`${id}__conflicts_with_notes`, 0.02],
      [`${id}__is_unsupported_client_fact`, 0.02],
    ].map(([name, probability]) => ({ name, type: 'predicate', probability }));
  const two = [
    { key: 'k1', label: 'Team drivers?', controlKind: 'radio', options: ['Yes', 'No'] },
    { key: 'k2', label: 'Hazmat?', controlKind: 'radio', options: ['Yes', 'No'] },
  ];
  const judged = await pageReview(() => ({ pick: 'No' }), {
    decisions: () => [...verdict('f1', 0.95), ...verdict('f2', 0.2)],
  });
  await judged.ask(two);
  expect(judged.events('ai_context')[0].crossCheck).toEqual({ f1: true, f2: false });
  const unjudged = await pageReview(() => ({ pick: 'No' }), {
    decisions: () => Response.json({}, { status: 403 }),
  });
  await unjudged.ask(two);
  expect(unjudged.events('ai_suggest')[0].error).toBeUndefined();
  expect(unjudged.events('ai_context')[0].crossCheck).toBeUndefined();

  // A failed review logs what its groups saw, with its ai_suggest.
  const f = await pageReview(() => new Response('{}', { status: 504 }));
  await f.ask([years]);
  expect(f.logged.map((e) => e.type)).toEqual(['ai_suggest', 'ai_context']);
  const [failed] = f.events('ai_context');
  expect(failed.error).toMatch(/HTTP 504/);
  expect([failed.error, failed.promptHash, failed.answer]).toEqual([
    f.events('ai_suggest')[0].error,
    f.events('ai_suggest')[0].promptHash,
    null,
  ]);

  // Too large for the server (over 90 KiB in its bytes): its answers go without the request.
  const b = await pageReview(() => ({ pick: '1 yes' }));
  await b.ask([
    {
      key: 'big',
      label: 'Commodity',
      controlKind: 'select',
      options: ['1 yes', ...Array.from({ length: 35 }, (_, i) => `${i} ${'–'.repeat(1000)}`)],
    },
  ]);
  const [large] = b.events('ai_context');
  expect([large.request, large.truncated, large.answer.decisions.f1.option]).toEqual([
    null,
    true,
    'o0',
  ]);

  // A practice page logs nothing.
  const p = await pageReview(() => ({ missing: 'when' }), {
    carrier: { ...progressive, practice: true },
  });
  await p.ask([years]);
  expect(p.proposals.length).toBe(1);
  expect(p.logged).toEqual([]);
});

// 2026-10-09 to 10-26: 12 of 58 page reviews ended "The page or intake changed", most on GEICO's
// quote page: a fill of the same page redrew the report and asked Luna again while it answered,
// so its answer was thrown away and the same questions were asked (and paid for) twice.
test('a Luna answer that comes after a fill of the same page redrew it is kept, and the newer request shows it without asking again', async () => {
  const gate = held({ pick: 'Yes' });
  // What the page holds changes between the two requests, as a fill changes it.
  let onThePage = 'before the fill';
  /** @type {unknown[]} */
  const given = [];
  const t = await pageReview(gate.luna, {
    kit: {
      decisionSnapshot: () =>
        JSON.stringify([
          'CoveragesRates',
          [{ key: FREIGHTLINER.key, label: FREIGHTLINER.label, current: null }],
          onThePage,
        ]),
      answerEdits: () => [],
      answer: (/** @type {{ value: string }[]} */ list) => {
        given.push(...list.map((a) => a.value));
        return [{ key: FREIGHTLINER.key, label: FREIGHTLINER.label, ok: true, shown: 'Yes' }];
      },
    },
  });
  const first = t.ask();
  await asked(t);
  // The fill redraws the report and asks about the same page again.
  onThePage = 'after the fill';
  const second = t.ask();
  await settle(10);
  expect(
    t.proposals.length,
    'the same questions are not asked twice while the first request answers them',
  ).toBe(1);
  expect(t.said()).toContain('Asking the AI assistant about 1 question left for you');
  gate.open();
  await Promise.all([first, second]);
  expect(
    t.checks.length,
    'Luna is not stopped between its calls for a newer request of the same page',
  ).toBe(1);
  expect(t.proposals.length).toBe(1);
  expect(
    t.events('ai_suggest').map((e) => e.error),
    'the answer is used, not discarded',
  ).toEqual([undefined]);
  expect(t.state.aiCache.size, 'and cached').toBe(1);
  expect(
    t.said().match(/The AI assistant suggests Yes/g)?.length,
    'shown once, in the redrawn report',
  ).toBe(1);
  expect(t.said()).not.toContain('Asking');
  // Using it checks the newer request's own run and page snapshot (applyAi): it goes into the page.
  const use = [...document.querySelectorAll('#report button')].find(
    (b) => b.textContent === 'Use this answer',
  );
  if (!(use instanceof HTMLButtonElement)) throw new Error('no Use this answer on the card');
  use.click();
  await vi.waitFor(() => expect(given).toEqual(['Yes']));
});

test('a Luna answer that comes after the report was redrawn is cached, and the next Fill shows it without asking again', async () => {
  const gate = held({ pick: 'Yes' });
  const t = await pageReview(gate.luna);
  const first = t.ask();
  await asked(t);
  t.fill();
  gate.open();
  await first;
  expect(t.events('ai_suggest')[0].error).toBeUndefined();
  expect(t.state.aiCache.size).toBe(1);
  await settle();
  expect(t.said(), 'never shown in a report that is gone').not.toContain('suggests');
  await t.ask();
  expect(t.proposals.length, 'asked once').toBe(1);
  expect(t.said()).toContain('The AI assistant suggests Yes');
});

test('a Luna answer is still discarded when the driver/vehicle, page or assistant settings changed while it answered', async () => {
  const record = { vehicles: [{ year: 2016 }, { year: 2019 }] };
  /** @typedef {Awaited<ReturnType<typeof pageReview>>} Review */
  /** @type {[string, (t: Review) => void | Promise<void>, string][]} */
  const scenarios = [
    [
      'vehicle',
      (t) => {
        t.state.active = { ...t.state.active, vehicles: 1 };
      },
      'the intake, driver/vehicle or your defaults changed',
    ],
    // Audit 2026-11-07, AI-05: the agent's own defaults rewrite the rules Luna was given.
    [
      'defaults',
      async () => {
        const { setAgentDefaultsOn, setActiveDefaults } = await import(
          '../../../src/agent-defaults/index.js'
        );
        setAgentDefaultsOn(true);
        setActiveDefaults({ values: { umCsl: { value: 300_000 }, medPay: { value: 2_000 } } });
      },
      'the intake, driver/vehicle or your defaults changed',
    ],
    [
      'intake',
      (t) => {
        put(t.state, { intake: { ...t.intake, record: { ...t.intake.record } } });
      },
      'the tab or page changed',
    ],
    [
      'page',
      (t) => {
        put(t.state, { tab: { ...t.state.tab, url: quoteTab(1, 'ChangePaymentPlan').url } });
      },
      'the tab or page changed',
    ],
    [
      'settings',
      (t) => {
        t.state.aiSettingsRun = ++t.state.aiRun;
        t.state.aiAsking.clear();
      },
      'the assistant settings changed',
    ],
  ];
  for (const [scenario, change, why] of scenarios) {
    // While Luna answered: it stops between its calls (its pick isn't checked), and what it spent is logged.
    const gate = held({ pick: 'Yes' });
    const t = await pageReview(gate.luna, { record });
    const first = t.ask();
    await asked(t);
    await change(t);
    gate.open();
    await first;
    expect(t.checks.length, `${scenario}: Luna stops between its calls`).toBe(0);
    expect(
      t.events('ai_suggest').map((e) => [e.error, e.tokensIn]),
      scenario,
    ).toEqual([['The page or intake changed. Run Fill again for fresh suggestions.', 5]]);
    expect(
      [t.state.aiCache.size, t.state.aiAsking.size],
      `${scenario}: nothing cached, nothing left waiting`,
    ).toEqual([0, 0]);
    expect(t.said(), `${scenario}: nothing shown`).not.toMatch(/suggests|Asking/);
    if (scenario !== 'settings')
      expect(t.said(), scenario).toContain(
        `AI assistant: ${why} while it was answering, so nothing was applied.`,
      );
    // While OpenAI Decisions cross-checked its pick: discarded, with why.
    /** @type {Review} */
    let late;
    late = await pageReview(() => ({ pick: 'Yes' }), {
      record,
      decisions: async () => {
        await change(late);
        return Response.json({}, { status: 501 });
      },
    });
    await late.ask();
    expect(
      late.events('ai_suggest').map((e) => e.error),
      scenario,
    ).toEqual([`Answer discarded: ${why}.`]);
    expect(
      [late.state.aiCache.size, late.state.aiAsking.size, late.said().includes('suggests')],
      scenario,
    ).toEqual([0, 0, false]);
  }
});

// Audit 2026-11-07, AI-05: an intake edit Luna never sees (a phone number) neither discards the
// answer nor asks again.
test('an intake edit Luna never sees keeps its answer and its cache', async () => {
  const gate = held({ pick: 'Yes' });
  const t = await pageReview(gate.luna, {
    record: { applicant: { name: 'Acme Trucking', phone: '555-0100' }, vehicles: [{ year: 2016 }] },
  });
  const first = t.ask();
  await asked(t);
  t.intake.record.applicant.phone = '555-0199';
  gate.open();
  await first;
  expect(t.checks.length, 'not stopped between its calls').toBe(1);
  expect(t.events('ai_suggest')[0].error).toBeUndefined();
  expect(t.state.aiCache.size).toBe(1);
  await t.ask();
  expect(t.proposals.length, 'answered from the cache').toBe(1);
});

test('a newer request that waited for a Luna request that failed asks the questions itself', async () => {
  let fail = true;
  const gate = held(() => (fail ? new Response('{}', { status: 403 }) : { pick: 'Yes' }));
  const t = await pageReview(gate.luna);
  const first = t.ask();
  await asked(t);
  const second = t.ask();
  await settle(10);
  expect(t.proposals.length).toBe(1);
  gate.open();
  await first;
  fail = false;
  await second;
  expect(t.proposals.length).toBe(2);
  expect(t.said().match(/The AI assistant suggests Yes/g)?.length).toBe(1);
  expect(t.state.aiAsking.size).toBe(0);
});

test('Luna waits for the follow-up fill of a helper it clicked, and is not asked about a page the fill left', async () => {
  const t = await pageReview(() => ({ pick: 'Yes' }));
  const {
    state,
    fillModule: { assistAfterFill },
  } = t;
  const ctx = { tabId: 1, page: 'CoveragesRates', carrier: progressive };
  const frames = (extra = {}) => t.fill().map((f) => ({ ...f, ...extra }));
  assistAfterFill(frames({ actions: [{ id: 'openCargo', text: 'Cargo' }] }), ctx, true);
  await settle(10);
  expect([t.proposals.length, state.assistPage], 'held for the follow-up fill').toEqual([
    0,
    'CoveragesRates',
  ]);
  assistAfterFill(frames({ navigatedTo: 'ChangePaymentPlan' }), ctx, false);
  await settle(10);
  expect(
    [t.proposals.length, state.assistPage],
    'the bill plan opened: nothing to ask about this page',
  ).toEqual([0, null]);
  assistAfterFill(frames(), ctx, false);
  await asked(t);
  await settle(10);
  // Codex on PR #21: the agent switched to another quote tab while this fill ran.
  const other = { assistPage: null };
  put(state, { tab: { id: 2, url: quoteTab(2, 'CoveragesRates').url, carrier: progressive } });
  state.tabSessions.set(1, other);
  assistAfterFill(frames({ actions: [{ id: 'openCargo', text: 'Cargo' }] }), ctx, true);
  expect(
    [state.assistPage, other.assistPage],
    'the visible tab is untouched, its own tab waits',
  ).toEqual([null, 'CoveragesRates']);
  assistAfterFill(frames(), ctx, false);
  await settle(10);
  expect(t.proposals.length, 'Luna is not asked about a tab in the background').toBe(1);
});

test('the follow-up fill a Luna request waited for asks it, even with nothing unfamiliar left', async () => {
  /** @param {boolean} followUp whether this fill clicked a helper, whose questions another follow-up fills */
  const run = async (followUp) => {
    const frame = {
      fields: 2,
      filled: [],
      kept: [],
      failed: [],
      actions: followUp ? [{ id: 'openCargo', text: 'Add cargo' }] : [],
      unknown: [],
      noData: [{ ...FREIGHTLINER, key: 'k', label: 'Cargo limit' }],
      leftRequired: [],
      checks: [],
      halted: false,
    };
    const t = await pageReview(() => ({ pick: 'Yes' }), { kit: { fill: () => frame } });
    const { state } = t;
    t.fill();
    const before = state.reportFor;
    state.autoPages.add('CoveragesRates');
    state.assistPage = 'CoveragesRates';
    // An earlier fill of this intake ran on the tab: the quote there is its own.
    const { bindQuoteTab } = await import('../../../sidepanel/panel/quote-owner.js');
    bindQuoteTab(1, 'intake-1');
    vi.useFakeTimers();
    t.coordinator.scheduleAutoFill('CoveragesRates');
    await vi.advanceTimersByTimeAsync(600);
    vi.useRealTimers();
    await settle(20);
    return {
      rendered: state.reportFor !== before,
      asked: t.proposals.length,
      assistPage: state.assistPage,
    };
  };
  expect(await run(false)).toEqual({ rendered: true, asked: 1, assistPage: null });
  expect(await run(true), 'another follow-up is coming: still held').toEqual({
    rendered: true,
    asked: 0,
    assistPage: 'CoveragesRates',
  });
});
