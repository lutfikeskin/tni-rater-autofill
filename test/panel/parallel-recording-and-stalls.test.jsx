// @ts-check
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { state } from '../../sidepanel/panel/core.js';
import {
  clearAttemptCooldowns,
  getAttemptCooldowns,
  noteWorkspaceMessage,
  pickReadyWorkspaceTabs,
  recordWorkspaceAttempt,
  resetWorkspaceRuntime,
  setTabFilling,
  setTabWatching,
  setWorkspaceAutoRun,
} from '../../sidepanel/panel/tiled-workspace.js';
import {
  cancelAllParallelWatchers,
  handleParallelMessage,
  noteUnitArrivalForTab,
  stopAllWorkspace,
  stopTabWorkspace,
} from '../../sidepanel/panel/parallel-runner.js';
import { boardRows } from '../../sidepanel/panel/rater-board.js';
import { RaterBoard, livePhaseText } from '../../sidepanel/panel/board-view.jsx';
import { renderDock } from '../../sidepanel/panel/coordinator.js';
import {
  noteParallelFill,
  onTraceMessage,
  recordedTabRemoved,
} from '../../sidepanel/panel/dev-recording.js';
import { pageOf } from '../../sidepanel/panel/usage.js';
import { carrierForUrl } from '../../src/carriers.js';

const PROG = (/** @type {string} */ page) => `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${page}`;
const GEICO = 'https://sales.geico.com/quote';
const AMWINS = 'https://myagency.amwinsadmittedplacement.com/commerciallines';

function resetState() {
  cancelAllParallelWatchers();
  resetWorkspaceRuntime();
  state.tiledOn = true;
  state.workspaceAutoRun = true;
  state.intake = { intakeId: 'INT-1', record: { product: 'commercial-auto', vehicles: [{ vin: '1HGCM82633A004352' }], drivers: [{ first: 'Jane', last: 'Doe' }] } };
  state.tab = { id: 10, url: PROG('AddDriver'), carrier: carrierForUrl(PROG('AddDriver'), { product: 'commercial-auto' }) };
  state.quoteOwners = new Map([[10, 'INT-1'], [20, 'INT-1'], [30, 'INT-1']]);
  state.quoteClicks = new Map();
  state.quoteEntries = new Set();
  state.portalTabs = new Map();
  state.tabUrls = new Map([[10, PROG('AddDriver')], [20, GEICO], [30, AMWINS]]);
  state.tabSteps = new Map([[20, 'Vehicles'], [30, 'Drivers']]);
  state.tabSessions = new Map();
  state.stopScreens = new Map();
  state.reports = new Map();
  state.workspaceDirty = new Set();
  state.fillingTabs = {};
  state.filling = false;
  state.autoPaused = false;
  state.recording = null;
  state.switches = { autoFollowUps: true, autoPages: true, autoAdvance: true };
}

beforeEach(() => {
  resetState();
});

afterEach(() => {
  cancelAllParallelWatchers();
  vi.restoreAllMocks();
});

test('pickReadyWorkspaceTabs treats 0-field reports (empty/advanced/held) as seen instead of looping', () => {
  const res = pickReadyWorkspaceTabs({
    intakeId: 'INT-1',
    product: 'commercial-auto',
    owners: new Map([[20, 'INT-1'], [30, 'INT-1']]),
    portals: new Map(),
    urls: new Map([[20, GEICO], [30, AMWINS]]),
    reports: [
      { tabId: 20, page: '/quote', step: 'Vehicles', fields: 0, empty: true, left: 0, at: 100 },
      { tabId: 30, page: '/commerciallines', step: 'Drivers', fields: 0, advanced: true, left: 0, at: 100 },
    ],
    tabSteps: new Map([[20, 'Vehicles'], [30, 'Drivers']]),
    stopScreens: new Map(),
    tabSessions: new Map(),
    frontTabId: 10,
    frontSession: { autoPaused: false },
    dirtyTabs: new Set(),
    pageOf,
    aiWaiting: () => 0,
    finished: () => false,
    isStop: () => false,
    onQuoteUrl: () => true,
  });
  expect(res.ready).toEqual([]);
  // Tab 30 has advanced: true so it stays in-flight waiting for navigation, while neither tab loops.
  expect(res.activeInFlight).toBe(true);
});

test('noteWorkspaceMessage wakes GEICO on removed_fields during a unitLists step and clears cooldowns', () => {
  recordWorkspaceAttempt(20, '/quote', 'Vehicles');
  expect(getAttemptCooldowns().has('20|/quote|Vehicles')).toBe(true);

  const changed = noteWorkspaceMessage(
    { ra: 'usage', event: 'removed_fields', page: '/quote', step: 'Vehicles' },
    /** @type {any} */ ({ tab: { id: 20, url: GEICO } }),
  );
  expect(changed).toBe(true);
  expect(state.workspaceDirty.has(20)).toBe(true);
  expect(getAttemptCooldowns().has('20|/quote|Vehicles')).toBe(false);
});

test('clearAttemptCooldowns clears all cooldown entries for a tab without touching other tabs', () => {
  recordWorkspaceAttempt(20, '/quote', 'Vehicles');
  recordWorkspaceAttempt(20, '/quote', 'Drivers');
  recordWorkspaceAttempt(30, '/commerciallines', 'Drivers');

  clearAttemptCooldowns(20);
  expect(getAttemptCooldowns().has('20|/quote|Vehicles')).toBe(false);
  expect(getAttemptCooldowns().has('20|/quote|Drivers')).toBe(false);
  expect(getAttemptCooldowns().has('30|/commerciallines|Drivers')).toBe(true);
});

test('handleParallelMessage captures agent_click on unowned non-front tiled portal tab via noteQuoteClick', () => {
  const portalTab = 99;
  const portalUrl = 'https://www.foragentsonly.com/home/';
  state.quoteOwners.delete(portalTab);
  state.tabUrls.set(portalTab, portalUrl);

  handleParallelMessage(
    { ra: 'usage', event: 'agent_click', text: 'Start New Quote' },
    /** @type {any} */ ({ tab: { id: portalTab, url: portalUrl } }),
  );

  expect(state.quoteClicks.has(portalTab)).toBe(true);
});

test('handleParallelMessage protects non-front agent edits, settles report needs, responds ok, and wakes tab', () => {
  state.reports.set('30|/commerciallines|Drivers', {
    key: '30|/commerciallines|Drivers',
    tabId: 30,
    page: '/commerciallines',
    step: 'Drivers',
    fields: 3,
    left: 1,
    otherLeft: 1,
    at: 100,
    list: [
      { id: 'n1', type: 'need', key: 'driver_marital', label: 'Marital Status', settled: null, value: '' },
    ],
  });
  recordWorkspaceAttempt(30, '/commerciallines', 'Drivers');

  const sendResponse = vi.fn();
  handleParallelMessage(
    {
      ra: 'usage',
      event: 'field_changes',
      page: '/commerciallines',
      step: 'Drivers',
      changes: [{ agent: true, key: 'driver_marital', label: 'Marital Status', after: 'MARRIED' }],
    },
    /** @type {any} */ ({ tab: { id: 30, url: AMWINS } }),
    sendResponse,
  );

  expect(sendResponse).toHaveBeenCalledWith({ ok: true });
  const report = state.reports.get('30|/commerciallines|Drivers');
  expect(report.left).toBe(0);
  expect(report.list[0].settled).toBe('answered');
  expect(report.list[0].value).toBe('MARRIED');
  expect(state.workspaceDirty.has(30)).toBe(true);
  expect(getAttemptCooldowns().has('30|/commerciallines|Drivers')).toBe(false);

  const maps = state.tabSessions.get(30);
  expect([...maps.agentPageEdits].length).toBeGreaterThan(0);
  const savedKeys = [...maps.agentKeys.values()].flatMap((s) => [...s]);
  expect(savedKeys).toContain('driver_marital');
});

test('noteUnitArrivalForTab records Progressive driverEntered and vehicleReturned in per-tab doneActions', () => {
  const prog = carrierForUrl(PROG('Drivers'), { product: 'commercial-auto' });
  const maps = { active: { vehicles: 0, trailers: 0, drivers: 1 }, doneActions: new Set(), unitNamed: null };
  noteUnitArrivalForTab(prog, prog.driverPage, prog.driverList, maps, 20);
  expect(maps.doneActions.has('driverEntered:1')).toBe(true);

  if (prog.vehicleList && prog.vehiclePages?.length) {
    noteUnitArrivalForTab(prog, prog.vehiclePages[0], prog.vehicleList, maps, 20);
    expect(maps.doneActions.has('vehicleReturned:0')).toBe(true);
  }
});

test('multi-tab developer recording routes onTraceMessage and noteParallelFill to primary + extra tabs independently', () => {
  const primaryStore = { add: vi.fn(), beat: vi.fn(), finish: vi.fn().mockResolvedValue([]), clear: vi.fn().mockResolvedValue(undefined), meta: { id: "p1" }, count: 0 };
  const extraStore = { add: vi.fn(), beat: vi.fn(), finish: vi.fn().mockResolvedValue([]), clear: vi.fn().mockResolvedValue(undefined), meta: { id: "e2" }, count: 0 };
  const extraEntry = {
    tabId: 20,
    carrier: 'geico',
    started: new Date('2026-12-10T10:00:01Z'),
    recordingId: '2026-12-10_10-00-01_geico',
    store: extraStore,
    fills: [],
    notes: [],
    moments: [],
    captures: [],
    ai: [],
    usage: [],
    redactor: (x) => x,
    redact: (x) => x,
    usageFrom: 0,
    intakeId: 'INT-1',
    stopping: false,
    traceVersion: null,
    recorderVersion: null,
  };
  state.recording = {
    tabId: 10,
    carrier: 'progressive',
    started: new Date('2026-12-10T10:00:00Z'),
    recordingId: '2026-12-10_10-00-00_progressive',
    store: primaryStore,
    fills: [],
    notes: [],
    moments: [],
    captures: [],
    ai: [],
    usage: [],
    redactor: (x) => x,
    redact: (x) => x,
    usageFrom: 0,
    intakeId: 'INT-1',
    stopping: false,
    traceVersion: null,
    recorderVersion: null,
    extras: new Map([[20, extraEntry]]),
  };

  // Trace events from tab 10 go to primaryStore; from tab 20 go to extraStore; from tab 99 are dropped.
  const resp10 = vi.fn();
  const resp20 = vi.fn();
  const resp99 = vi.fn();
  onTraceMessage({ ra: 'trace', events: [{ kind: 'dom', t: 1000 }] }, /** @type {any} */ ({ tab: { id: 10 }, frameId: 0 }), resp10);
  onTraceMessage({ ra: 'trace', events: [{ kind: 'dom', t: 2000 }] }, /** @type {any} */ ({ tab: { id: 20 }, frameId: 0 }), resp20);
  onTraceMessage({ ra: 'trace', events: [{ kind: 'dom', t: 3000 }] }, /** @type {any} */ ({ tab: { id: 99 }, frameId: 0 }), resp99);

  expect(resp10).toHaveBeenCalledWith({ ok: true });
  expect(resp20).toHaveBeenCalledWith({ ok: true });
  expect(resp99).not.toHaveBeenCalled();
  expect(primaryStore.add).toHaveBeenCalledTimes(1);
  expect(extraStore.add).toHaveBeenCalledTimes(1);

  // noteParallelFill writes fill start/end markers only to the matching tab's entry.
  noteParallelFill(20, { on: true, what: 'fill' });
  noteParallelFill(20, { on: false, what: 'fill', run: 'run-20', how: 'page', page: '/quote' });
  expect(extraEntry.fills).toHaveLength(1);
  expect(extraEntry.fills[0].end).not.toBeNull();
  expect(state.recording.fills).toHaveLength(0);
  expect(extraStore.add).toHaveBeenCalledTimes(3);

  // Closing an extra tab removes only that extra entry while keeping primary recording alive.
  recordedTabRemoved(20);
  expect(state.recording).not.toBeNull();
  expect(state.recording.tabId).toBe(10);
  expect(state.recording.extras.has(20)).toBe(false);
});

afterEach(() => {
  cleanup();
  state.fillingTabs = {};
  state.watchingTabs = {};
  state.workspaceAutoRun = false;
  state.autoPaused = false;
  state.board = null;
  state.tiledOn = false;
});

test('P0/P1 UI: RaterBoard renders Stop all, live phase, watching status, Paused + Resume, Fill, and Stopped cleanly without live regions', () => {
  const stopAll = vi.fn();
  const stopTab = vi.fn();
  const fillTab = vi.fn();
  const { container, getByText, queryByText } = render(
    <RaterBoard act={{ stopAll, stopTab, fillTab }} />,
  );

  act(() => {
    state.tiledOn = true;
    state.workspaceAutoRun = true;
    state.fillingTabs = {
      10: { run: 'r10', carrier: 'geico', page: '/quote', started: 1, stopping: false, phase: { name: 'premium' }, filled: 3, judged: 5, seen: 8 },
    };
    state.watchingTabs = {
      20: { status: 'Waiting for next step\u2026' },
    };
    state.board = {
      rows: [
        { carrier: 'geico', name: 'GEICO', logo: 'assets/raters/geico.svg', portalUrl: 'https://geico.example', tabs: [{ tabId: 10, front: true, waiting: false, seen: false, step: null, left: 0, ai: 0, done: false, at: null }] },
        { carrier: 'amwins', name: 'AmWINS', logo: 'assets/raters/amwins.svg', portalUrl: 'https://amwins.example', tabs: [{ tabId: 20, front: false, waiting: false, seen: true, step: { name: 'Drivers', index: 1, count: 5 }, left: 0, ai: 0, done: false, at: 100 }] },
        { carrier: 'progressive', name: 'Progressive', logo: 'assets/raters/progressive.svg', portalUrl: 'https://prog.example', tabs: [
          { tabId: 30, front: false, waiting: false, seen: true, step: { name: 'Vehicles', index: 1, count: 7 }, left: 1, ai: 0, done: false, at: 100, paused: true },
          { tabId: 31, front: false, waiting: false, seen: false, step: null, left: 0, ai: 0, done: false, at: null, paused: false },
          { tabId: 32, front: false, waiting: false, seen: true, step: null, left: 0, ai: 0, done: false, at: 100, stopName: 'Referral' },
        ] },
      ],
      toOpen: [],
    };
  });

  // Live phase with judged/seen progress on filling row
  expect(livePhaseText(state.fillingTabs[10])).toBe('Waiting for the premium (5/8)');
  expect(getByText('Waiting for the premium (5/8)')).toBeTruthy();
  // Watching row status + Stop button
  expect(getByText('Waiting for next step\u2026')).toBeTruthy();
  const stopBtn20 = container.querySelector('[data-tab="20"] .board-stop');
  expect(stopBtn20).toBeTruthy();
  fireEvent.click(/** @type {Element} */ (stopBtn20));
  expect(stopTab).toHaveBeenCalledWith(20);

  // Stop all appears when active and invokes act.stopAll
  fireEvent.click(getByText('Stop all'));
  expect(stopAll).toHaveBeenCalledTimes(1);

  // Paused row shows Paused + Resume; unseen row shows Fill; stopped row shows Stopped: Referral with no Resume/Fill
  expect(getByText('Paused')).toBeTruthy();
  fireEvent.click(getByText('Resume'));
  expect(fillTab).toHaveBeenCalledWith(30);
  fireEvent.click(getByText('Fill'));
  expect(fillTab).toHaveBeenCalledWith(31);
  expect(getByText('Stopped: Referral')).toBeTruthy();
  expect(container.querySelector('[data-tab="32"] .board-resume')).toBeNull();

  // Quiet board invariant (#384): no live regions
  expect(container.querySelector('[aria-live]')).toBeNull();
  expect(container.querySelector('[role="status"], [role="alert"]')).toBeNull();

  // When nothing is filling or watching, Stop all disappears
  act(() => {
    state.fillingTabs = {};
    state.watchingTabs = {};
    state.filling = false;
  });
  expect(queryByText('Stop all')).toBeNull();
});

test('P0/P1 Controls: stopTabWorkspace pauses only that tab and clears its watcher; stopAllWorkspace pauses all active tabs and turns Auto-run off', async () => {
  state.intake = { intakeId: 'INT-1', record: { product: 'commercial-auto' }, warnings: [], done: [] };
  state.tab = { id: 10, url: 'https://commercial.geico.com/quote', carrier: null };
  state.tabSessions.set(20, { autoPaused: false, agentKeys: new Set(), agentPageEdits: new Set(), doneActions: new Set(), doneSteps: new Set(), advanceRetried: new Set(), autoPages: new Set(), visitedPages: new Set(), active: {}, unitForms: { vehicles: {}, drivers: {}, trailers: {} } });
  state.tabSessions.set(30, { autoPaused: false, agentKeys: new Set(), agentPageEdits: new Set(), doneActions: new Set(), doneSteps: new Set(), advanceRetried: new Set(), autoPages: new Set(), visitedPages: new Set(), active: {}, unitForms: { vehicles: {}, drivers: {}, trailers: {} } });
  setWorkspaceAutoRun(true);
  setTabWatching(20, { status: 'Waiting for next step\u2026' });
  setTabWatching(30, { status: 'Waiting for next step\u2026' });

  await stopTabWorkspace(20);
  expect(state.tabSessions.get(20).autoPaused).toBe(true);
  expect(state.tabSessions.get(30).autoPaused).toBe(false);
  expect(state.watchingTabs[20]).toBeUndefined();
  expect(state.watchingTabs[30]).toBeTruthy();
  expect(state.workspaceAutoRun).toBe(true);

  setTabFilling(30, { run: 'r30', carrier: 'amwins', page: '/commerciallines', started: 1, stopping: false });
  await stopAllWorkspace();
  expect(state.workspaceAutoRun).toBe(false);
  expect(state.tabSessions.get(30).autoPaused).toBe(true);
  expect(Object.keys(state.watchingTabs)).toHaveLength(0);
});

test('P0/P1 Model & Dock: boardRows exposes paused/stopName and renderDock syncs with front tab parallel fill', () => {
  const board = boardRows({
    intakeId: 'INT-1',
    product: 'commercial-auto',
    owners: new Map([[10, 'INT-1'], [20, 'INT-1']]),
    portals: new Map(),
    entries: new Set(),
    urls: new Map([[10, 'https://commercial.geico.com/quote'], [20, 'https://myagency.amwinsadmittedplacement.com/commerciallines']]),
    reports: [],
    tabSteps: new Map(),
    tabSessions: new Map([[20, { autoPaused: true }]]),
    frontAutoPaused: false,
    stopLabel: (_c, _p, _s, id) => (id === 10 ? 'USDOT' : null),
    front: 10,
    pageOf: (u) => (u ? new URL(u).pathname : null),
    aiWaiting: () => 0,
    finished: () => false,
  });
  const geicoTab = board.rows.find((r) => r.carrier === 'geico')?.tabs[0];
  const amwinsTab = board.rows.find((r) => r.carrier === 'amwins')?.tabs[0];
  expect(geicoTab?.stopName).toBe('USDOT');
  expect(geicoTab?.paused).toBe(false);
  expect(amwinsTab?.paused).toBe(true);
  expect(amwinsTab?.stopName).toBeNull();

  // When inExtension is false in jsdom, verify renderDock doesn't crash; and verify fillingTabs state shape.
  state.intake = { intakeId: 'INT-1', record: { product: 'commercial-auto' }, warnings: [], done: [] };
  state.tab = { id: 10, url: 'https://commercial.geico.com/quote', carrier: { id: 'geico', name: 'GEICO' } };
  state.filling = false;
  state.fillingFor = null;
  setTabFilling(10, { run: 'r10', carrier: 'geico', page: '/quote', started: 1, stopping: false, phase: { name: 'continue' }, filled: 4, judged: 4, seen: 6 });
  renderDock();
  expect(state.dock?.busy).toBe(true);
});
