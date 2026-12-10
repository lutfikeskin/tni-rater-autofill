// @ts-check
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { storeState } from '../../sidepanel/panel/state-store.js';
import { RaterBoard } from '../../sidepanel/panel/board-view.jsx';
import { Settings } from '../../sidepanel/panel/settings-view.jsx';
import { pageOf } from '../../sidepanel/panel/usage.js';
import {
  TILED_RELEASED_TO_AGENTS,
  collectInboxItems,
  pickNextWorkspaceTab,
  tileBounds,
  tiledAvailableFor,
  tiledEnabledFor,
} from '../../sidepanel/panel/tiled-workspace.js';

const PROG = (/** @type {string} */ page) => `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${page}`;
const GEICO = 'https://commercial.geico.com/quote';
const AMWINS = 'https://myagency.amwinsadmittedplacement.com/commerciallines';

let state;
beforeEach(() => {
  state = storeState({
    board: null,
    boardOpen: true,
    boardInboxOpen: true,
    settingsOpen: false,
    tiledAvailable: false,
    tiledOn: false,
    workspaceAutoRun: false,
    workspaceInbox: { items: [], count: 0 },
    filling: false,
    switches: {},
    usageCard: { locked: false },
  });
});
afterEach(cleanup);

test('experimental tiled workspace is gated off in store builds and defaults off elsewhere', () => {
  expect(TILED_RELEASED_TO_AGENTS).toBe(false);
  expect(tiledAvailableFor('store')).toBe(false);
  expect(tiledEnabledFor('store', true)).toBe(false);
  expect(tiledAvailableFor('unpacked')).toBe(true);
  expect(tiledEnabledFor('unpacked', false)).toBe(false);
  expect(tiledEnabledFor('unpacked', undefined)).toBe(false);
  expect(tiledEnabledFor('unpacked', true)).toBe(true);
});

test('tileBounds splits a wide monitor cleanly beside a left panel strip and respects multi-monitor offsets', () => {
  const wide = tileBounds({ availLeft: 0, availTop: 25, availWidth: 1920, availHeight: 1055 }, 3);
  expect(wide.panel).toEqual({ left: 0, top: 25, width: 420, height: 1055 });
  expect(wide.tiles).toEqual([
    { left: 420, top: 25, width: 500, height: 1055 },
    { left: 920, top: 25, width: 500, height: 1055 },
    { left: 1420, top: 25, width: 500, height: 1055 },
  ]);

  const secondary = tileBounds({ availLeft: -1440, availTop: 0, availWidth: 1440, availHeight: 900 }, 2);
  expect(secondary.panel).toEqual({ left: -1440, top: 0, width: 420, height: 900 });
  expect(secondary.tiles[0].left).toBe(-1020);
  expect(secondary.tiles[1].left + secondary.tiles[1].width).toBe(0);
});

test('tileBounds cascades inside the monitor on narrow screens without squashing or overflowing', () => {
  const narrow = tileBounds({ availLeft: 0, availTop: 0, availWidth: 1024, availHeight: 768 }, 3, { panelWidth: 360, minTileWidth: 360 });
  expect(narrow.panel.width).toBeLessThanOrEqual(360);
  for (const tile of narrow.tiles) {
    expect(tile.width).toBe(360);
    expect(tile.left).toBeGreaterThanOrEqual(narrow.panel.width);
    expect(tile.left + tile.width).toBeLessThanOrEqual(1024);
  }
  expect(narrow.tiles[0].left).toBeLessThan(narrow.tiles[1].left);
  expect(narrow.tiles[1].left).toBeLessThan(narrow.tiles[2].left);
});

test('pickNextWorkspaceTab rotates round-robin across ready claimed tabs and honors all holds', () => {
  const owners = new Map([[1, 'A'], [2, 'A'], [3, 'A'], [4, 'B'], [5, 'A'], [6, 'A'], [7, 'A']]);
  const portals = new Map([[5, 'myagency.amwinsadmittedplacement.com/commerciallines']]);
  const urls = new Map([
    [1, PROG('AddDriver')],
    [2, GEICO],
    [3, AMWINS],
    [4, PROG('AddDriver')],
    [5, AMWINS],
    [6, PROG('AddVehicle')],
    [7, PROG('Rates')],
  ]);
  const tabSessions = new Map([[6, { autoPaused: true }]]);
  const reports = [
    { tabId: 1, page: 'AddDriver', fields: 5, left: 0, advanced: true, at: 100 },
    { tabId: 7, page: 'Rates', fields: 4, left: 1, at: 100 },
  ];
  const base = {
    intakeId: 'A',
    product: 'commercial-auto',
    owners,
    portals,
    urls,
    reports,
    tabSteps: new Map(),
    stopScreens: new Map(),
    tabSessions,
    frontTabId: 1,
    frontSession: { autoPaused: false },
    dirtyTabs: new Set(),
    lastTabId: 1,
    now: 5000,
    pageOf,
    aiWaiting: () => 0,
    finished: () => false,
    isStop: () => false,
    onQuoteUrl: () => true,
  };

  // Tab 1 is already filled cleanly (advanced), tabs 4/5/6/7 are excluded -> picks tab 2 first after lastTabId=1.
  expect(pickNextWorkspaceTab(base)).toEqual({ next: { tabId: 2, mode: 'page', page: '/quote' }, activeInFlight: true });

  // After tab 2 runs, picks tab 3 next.
  expect(pickNextWorkspaceTab({ ...base, lastTabId: 2 })).toEqual({ next: { tabId: 3, mode: 'page', page: '/commerciallines' }, activeInFlight: true });

  // A dirty already-filled tab is picked for follow-up.
  expect(pickNextWorkspaceTab({
    ...base,
    owners: new Map([[1, 'A']]),
    dirtyTabs: new Set([1]),
    lastTabId: null,
  })).toEqual({ next: { tabId: 1, mode: 'follow-up', page: 'AddDriver' }, activeInFlight: true });

  // Cooldown prevents looping on an unchanged unseen tab, while flagging activeInFlight.
  expect(pickNextWorkspaceTab({
    ...base,
    owners: new Map([[2, 'A']]),
    cooldowns: new Map([['2|/quote|', 4500]]),
    now: 5000,
    cooldownMs: 2500,
    lastTabId: null,
  })).toEqual({ next: null, activeInFlight: true });

  // Stop screen / stop page / finished tabs are skipped.
  expect(pickNextWorkspaceTab({
    ...base,
    owners: new Map([[2, 'A']]),
    stopScreens: new Map([[2, { name: 'USDOT' }]]),
    lastTabId: null,
  })).toEqual({ next: null, activeInFlight: false });
});

test('collectInboxItems gathers current-page needs, Looks right holds, and AI approvals across claimed tabs', () => {
  const board = {
    rows: [
      {
        carrier: 'amwins',
        name: 'AmWINS',
        logo: 'assets/raters/amwins.svg',
        portalUrl: AMWINS,
        tabs: [{ tabId: 10, front: false, waiting: false, seen: true, step: { name: 'Drivers', index: 1, count: 5 }, left: 1, ai: 0, done: false, at: 100 }],
      },
      {
        carrier: 'geico',
        name: 'GEICO',
        logo: 'assets/raters/geico.svg',
        portalUrl: GEICO,
        tabs: [{ tabId: 20, front: true, waiting: false, seen: true, step: { name: 'Vehicles', index: 2, count: 9 }, left: 0, ai: 0, done: false, at: 200 }],
      },
      {
        carrier: 'progressive',
        name: 'Progressive',
        logo: 'assets/raters/progressive.svg',
        portalUrl: PROG('AddDriver'),
        tabs: [{ tabId: 30, front: false, waiting: false, seen: true, step: { name: 'Drivers', index: 2, count: 7 }, left: 0, ai: 2, done: false, at: 300 }],
      },
    ],
    toOpen: [],
  };
  const reports = [
    // Stale earlier step report on AmWINS: must be ignored!
    {
      key: '10|/commerciallines|Insured Info',
      tabId: 10,
      page: '/commerciallines',
      step: 'Insured Info',
      fields: 5,
      left: 1,
      at: 50,
      list: [{ id: 'stale', type: 'need', label: 'Stale Question', pickable: true, options: ['Yes'], x: { key: 'k0' } }],
    },
    // Current AmWINS Drivers report: one pickable need and one already-settled need.
    {
      key: '10|/commerciallines|Drivers',
      tabId: 10,
      page: '/commerciallines',
      step: 'Drivers',
      fields: 5,
      left: 1,
      at: 100,
      list: [
        { id: 'n1', type: 'need', label: 'Marital Status', pickable: true, options: ['SINGLE', 'MARRIED', 'DIVORCED'], x: { key: 'ms', why: 'Not on the intake' } },
        { id: 'n2', type: 'need', label: 'Done one', settled: 'picked', pickable: true, options: ['Yes'], x: { key: 'k2' } },
      ],
    },
    // Current GEICO Vehicles report: held for Looks right.
    {
      key: '20|/quote|Vehicles',
      tabId: 20,
      page: '/quote',
      step: 'Vehicles',
      fields: 8,
      left: 0,
      held: 'Save & Continue',
      advanced: false,
      at: 200,
      list: [],
    },
    // Current Progressive Drivers report: waiting on AI approval.
    {
      key: '30|AddDriver',
      tabId: 30,
      page: 'AddDriver',
      fields: 6,
      left: 0,
      at: 300,
      list: [],
    },
  ];

  const inbox = collectInboxItems({
    board,
    reports,
    urls: new Map([[10, AMWINS], [20, GEICO], [30, PROG('AddDriver')]]),
    tabSteps: new Map([[10, 'Drivers'], [20, 'Vehicles']]),
    product: 'commercial-auto',
    pageOf,
    aiDocks: new Map([['30|AddDriver', { canContinue: true, go: () => {} }]]),
    aiWaiting: (tabId) => (tabId === 30 ? 2 : 0),
    isStop: () => false,
  });

  expect(inbox.count).toBe(3);
  expect(inbox.items.map((x) => [x.carrier, x.kind, x.label ?? null])).toEqual([
    ['amwins', 'need', 'Marital Status'],
    ['geico', 'look-right', null],
    ['progressive', 'ai-approve', null],
  ]);
  expect(inbox.items[0].options).toEqual(['SINGLE', 'MARRIED', 'DIVORCED']);
  expect(inbox.items[2].aiCount).toBe(2);
  expect(inbox.items[2].canContinue).toBe(true);
});

test('RaterBoard renders tiled controls and unified inbox when tiledOn is active, without live regions', () => {
  const answerInbox = vi.fn();
  const showInbox = vi.fn();
  const markInbox = vi.fn();
  const lookRightInbox = vi.fn();
  const approveInbox = vi.fn();
  const toggleAutoRun = vi.fn();
  const openAll = vi.fn();

  const { container, getByText } = render(
    <RaterBoard act={{ answerInbox, showInbox, markInbox, lookRightInbox, approveInbox, toggleAutoRun, openAll }} />,
  );

  act(() => {
    state.tiledOn = true;
    state.workspaceAutoRun = true;
    state.board = {
      rows: [
        { carrier: 'amwins', name: 'AmWINS', logo: 'assets/raters/amwins.svg', portalUrl: AMWINS, tabs: [{ tabId: 10, front: false, waiting: false, seen: true, step: { name: 'Drivers', index: 1, count: 5 }, left: 1, ai: 0, done: false, at: 100 }] },
      ],
      toOpen: [],
    };
    state.workspaceInbox = {
      count: 4,
      items: [
        { id: 'i1', kind: 'need', carrier: 'amwins', carrierName: 'AmWINS', logo: 'assets/raters/amwins.svg', tabId: 10, page: '/commerciallines', stepLabel: 'Drivers 2/5', front: false, label: 'Marital Status', why: 'Not on the intake', pickable: true, options: ['SINGLE', 'DIVORCED'], showable: true, markable: true },
        { id: 'i2', kind: 'need', carrier: 'geico', carrierName: 'GEICO', logo: 'assets/raters/geico.svg', tabId: 20, page: '/quote', stepLabel: 'Vehicles 3/9', front: false, label: 'VIN', why: 'Verify on page', pickable: false, options: [], showable: true, markable: true },
        { id: 'i3', kind: 'look-right', carrier: 'geico', carrierName: 'GEICO', logo: 'assets/raters/geico.svg', tabId: 20, page: '/quote', stepLabel: 'Vehicles 3/9', front: false },
        { id: 'i4', kind: 'ai-approve', carrier: 'progressive', carrierName: 'Progressive', logo: 'assets/raters/progressive.svg', tabId: 30, page: 'AddDriver', stepLabel: 'Drivers 3/7', front: false, aiCount: 2, canContinue: true },
      ],
    };
  });

  // Button says "Tile windows" when all raters are already open, and stays enabled.
  const tileBtn = /** @type {HTMLButtonElement} */ (getByText('Tile windows'));
  expect(tileBtn.disabled).toBe(false);
  fireEvent.click(tileBtn);
  expect(openAll).toHaveBeenCalledTimes(1);

  fireEvent.click(getByText('Auto-run on'));
  expect(toggleAutoRun).toHaveBeenCalledWith(false);

  fireEvent.click(getByText('DIVORCED'));
  expect(answerInbox).toHaveBeenCalledWith(expect.objectContaining({ id: 'i1' }), 'DIVORCED', expect.any(HTMLButtonElement));

  fireEvent.click(getByText('Show on page'));
  expect(showInbox).toHaveBeenCalledWith(expect.objectContaining({ id: 'i2' }));

  fireEvent.click(getByText('Mark done'));
  expect(markInbox).toHaveBeenCalledWith(expect.objectContaining({ id: 'i2' }));

  fireEvent.click(getByText('Looks right, continue'));
  expect(lookRightInbox).toHaveBeenCalledWith(expect.objectContaining({ id: 'i3' }), expect.any(HTMLButtonElement));

  fireEvent.click(getByText('Approve 2 AI picks & continue'));
  expect(approveInbox).toHaveBeenCalledWith(expect.objectContaining({ id: 'i4' }), expect.any(HTMLButtonElement));

  // Quiet board invariant (#384): no live regions or alert roles.
  expect(container.querySelector('[aria-live]')).toBeNull();
  expect(container.querySelector('[role="status"], [role="alert"]')).toBeNull();
});

test('Settings shows the experimental tiled workspace switch only when tiledAvailable is true', () => {
  const tiledToggle = vi.fn();
  const baseAct = {
    done: vi.fn(), switch: vi.fn(), agent: vi.fn(), serverUrl: vi.fn(), serverToken: vi.fn(),
    upload: vi.fn(), exportLog: vi.fn(), clearLog: vi.fn(), clearLogYes: vi.fn(), clearLogNo: vi.fn(),
    capture: vi.fn(), testRun: vi.fn(), aiOn: vi.fn(), aiAuto: vi.fn(), aiNames: vi.fn(),
    keyEdit: vi.fn(), keySave: vi.fn(), keyKey: vi.fn(), tiledToggle,
  };
  const { container } = render(<Settings act={baseAct} />);
  expect(container.querySelector('#tiled-workspace-on')).toBeNull();

  act(() => { state.tiledAvailable = true; state.tiledOn = false; });
  const box = /** @type {HTMLInputElement} */ (container.querySelector('#tiled-workspace-on'));
  expect(box).not.toBeNull();
  expect(box.checked).toBe(false);
  fireEvent.click(box);
  expect(tiledToggle).toHaveBeenCalledWith(true);
});
