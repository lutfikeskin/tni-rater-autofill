import { expect, test } from 'vitest';
import { boardRows } from '../../sidepanel/panel/rater-board.js';
import { pageOf } from '../../sidepanel/panel/usage.js';

// The board of the client's raters (2026-12-10, the product scout's idea 4): each rater of the
// intake's product with its tabs for this client, from what the panel already holds. Unknown is never
// said as 0 or not done; a tab is this client's only by the ownership rules (state.quoteOwners).

const PROG = (page) => `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${page}`;
const GEICO = 'https://commercial.geico.com/quote';
const AMWINS = 'https://myagency.amwinsadmittedplacement.com/commerciallines';

const base = (more = {}) => ({
  intakeId: 'A', product: 'commercial-auto', owners: new Map(), portals: new Map(), entries: new Set(), urls: new Map(), reports: [],
  tabSteps: new Map(), front: null, pageOf, aiWaiting: () => 0, finished: () => false, ...more,
});
const tabsOf = (board, carrier) => board.rows.find((r) => r.carrier === carrier).tabs;

test('one row per rater of the product, in its order; a rater with no tab for this client is to open', () => {
  const board = boardRows(base());
  expect(board.rows.map((r) => r.carrier)).toEqual(['progressive', 'geico', 'amwins']);
  expect(board.rows.every((r) => r.tabs.length === 0 && r.logo && r.portalUrl)).toBe(true);
  expect(board.toOpen).toEqual(['progressive', 'geico', 'amwins']);
  expect(boardRows(base({ product: 'personal-auto' })).rows.map((r) => r.carrier)).toEqual(['geico-pa', 'progressive-pa']);
});

test('only tabs whose quote is this intake\'s are listed: another client\'s, or one bound to no one, is not', () => {
  const board = boardRows(base({
    owners: new Map([[1, 'A'], [2, 'B']]),
    urls: new Map([[1, PROG('AddDriver')], [2, PROG('AddDriver')], [3, PROG('AddDriver')]]),
  }));
  expect(tabsOf(board, 'progressive').map((t) => t.tabId)).toEqual([1]);
  expect(board.toOpen).toEqual(['geico', 'amwins']);
});

test('the step: Progressive\'s from its page, GEICO\'s from the step the panel last saw, none when unknown', () => {
  const owners = new Map([[1, 'A'], [2, 'A'], [3, 'A']]);
  const urls = new Map([[1, PROG('AddDriver')], [2, GEICO], [3, PROG('SaveQuote')]]);
  let board = boardRows(base({ owners, urls }));
  expect(tabsOf(board, 'progressive').find((t) => t.tabId === 1).step).toEqual({ name: 'Drivers', index: 2, count: 7 });
  expect(tabsOf(board, 'geico')[0].step).toBeNull();
  expect(tabsOf(board, 'progressive').find((t) => t.tabId === 3).step).toBeNull();
  board = boardRows(base({ owners, urls, tabSteps: new Map([[2, 'Vehicles']]) }));
  expect(tabsOf(board, 'geico')[0].step).toEqual({ name: 'Vehicles', index: 2, count: 9 });
});

test('a tab the panel holds no fill of is unknown, never 0 or not done; one it has is as of its newest fill', () => {
  const owners = new Map([[1, 'A'], [2, 'A']]);
  const urls = new Map([[1, PROG('AddDriver')], [2, GEICO]]);
  const reports = [
    { tabId: 1, page: 'AddDriver', fields: 6, left: 2, at: 200 },
    { tabId: 1, page: 'AddDriver', fields: 6, left: 5, at: 150 },
    { tabId: 1, page: 'MostCommonVehicles', fields: 9, left: 4, at: 300 },
  ];
  const board = boardRows(base({ owners, urls, reports, front: 2, aiWaiting: (tabId) => (tabId === 1 ? 3 : 0) }));
  const [prog] = tabsOf(board, 'progressive');
  expect(prog).toMatchObject({ seen: true, left: 2, ai: 3, at: 200, front: false, done: false });
  const [geico] = tabsOf(board, 'geico');
  expect(geico).toMatchObject({ seen: false, left: 0, done: false, at: null, front: true });
});

test('Quote done is the panel\'s own quoteFinished for that tab, and never while AI picks wait', () => {
  const owners = new Map([[1, 'A']]);
  const urls = new Map([[1, PROG('PrintEmailFax')]]);
  const reports = [{ tabId: 1, page: 'PrintEmailFax', fields: 3, left: 0, at: 5 }];
  const asked = [];
  const finished = (carrier, report, page, step, tabId) => { asked.push([carrier.id, report.page, page, tabId]); return true; };
  expect(tabsOf(boardRows(base({ owners, urls, reports, finished })), 'progressive')[0].done).toBe(true);
  expect(asked).toEqual([['progressive', 'PrintEmailFax', 'PrintEmailFax', 1]]);
  expect(tabsOf(boardRows(base({ owners, urls, reports, finished, aiWaiting: () => 1 })), 'progressive')[0].done).toBe(false);
});

test('a tab a logo or Open all raters opened, or one on a rater\'s pages outside a quote, waits for the agent\'s start', () => {
  const board = boardRows(base({
    portals: new Map([[5, 'myagency.amwinsadmittedplacement.com/commerciallines']]),
    entries: new Set([6]),
    urls: new Map([[5, AMWINS], [6, 'https://www.foragentsonly.com/home/']]),
  }));
  expect(tabsOf(board, 'amwins')).toEqual([expect.objectContaining({ tabId: 5, waiting: true, seen: false })]);
  expect(tabsOf(board, 'progressive')).toEqual([expect.objectContaining({ tabId: 6, waiting: true })]);
  expect(board.toOpen).toEqual(['geico']);
});

test('a tab gone on to a page the panel holds no fill of says nothing of the page before', () => {
  const owners = new Map([[1, 'A'], [2, 'A']]);
  const urls = new Map([[1, PROG('AddDriver')], [2, GEICO]]);
  const reports = [{ tabId: 1, page: 'BusinessOwnerInfo', fields: 9, left: 0, at: 100 }, { tabId: 2, page: '/quote', step: 'Vehicles', fields: 4, left: 1, at: 100 }];
  const board = boardRows(base({ owners, urls, reports, tabSteps: new Map([[2, 'Drivers & Incidents']]) }));
  expect(tabsOf(board, 'progressive')[0]).toMatchObject({ seen: false, left: 0, done: false, step: { name: 'Drivers', index: 2, count: 7 } });
  expect(tabsOf(board, 'geico')[0]).toMatchObject({ seen: false, left: 0 });
  expect(tabsOf(boardRows(base({ owners, urls, reports, tabSteps: new Map([[2, 'Vehicles']]) })), 'geico')[0]).toMatchObject({ seen: true, left: 1 });
});

test('a rater whose quote for this client is open lists no waiting tab: the home page its start button left is not a quote to start', () => {
  // Progressive's Add products to quote opens the quote in a new tab; the home page it was clicked on
  // stays held (and its next quote still starts with this intake) but has nothing to start now.
  const board = boardRows(base({
    owners: new Map([[1, 'A']]),
    portals: new Map([[5, 'www.foragentsonly.com/home'], [7, 'myagency.amwinsadmittedplacement.com/commerciallines']]),
    entries: new Set([6]),
    urls: new Map([[1, PROG('AddVehicle')], [5, 'https://www.foragentsonly.com/home/'], [6, 'https://www.foragentsonly.com/home/'], [7, AMWINS]]),
  }));
  expect(tabsOf(board, 'progressive')).toEqual([expect.objectContaining({ tabId: 1, waiting: false })]);
  // Another rater with no quote open for this client still shows its waiting tab.
  expect(tabsOf(board, 'amwins')).toEqual([expect.objectContaining({ tabId: 7, waiting: true })]);
  // Another client's quote on the rater is not this client's: the waiting tab stays.
  const other = boardRows(base({
    owners: new Map([[1, 'B']]),
    entries: new Set([6]),
    urls: new Map([[1, PROG('AddVehicle')], [6, 'https://www.foragentsonly.com/home/']]),
  }));
  expect(tabsOf(other, 'progressive')).toEqual([expect.objectContaining({ tabId: 6, waiting: true })]);
});
