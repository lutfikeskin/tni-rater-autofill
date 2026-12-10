import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { carrierForUrl } from '../../src/carriers.js';
import { state, store } from '../../sidepanel/panel/core.js';
import { fillPage } from '../../sidepanel/panel/fill.js';
import { scheduleAutoFill, showOwnerNote } from '../../sidepanel/panel/coordinator.js';
import { bindQuoteTab, forgetQuoteTab, noteNewTab, noteQuoteClick, noteQuoteTab, openAllRaters, openPortal, portalHold, quoteOwnerIssue, restoreQuoteOwners, settleQuoteEntries } from '../../sidepanel/panel/quote-owner.js';
import { ratersFor } from '../../src/carriers.js';

// Audit 2026-11-07 FLOW-03: the agent loads client B while client A's Progressive quote is still open
// in a tab (to email or print it). Every automatic fill (a page as it opens, a follow-up, a held
// fill's resume) must leave A's quote alone; the agent's own Fill this page stays theirs to choose.
// Only a quote the loaded intake started is filled by itself.

const QUOTE = (page) => `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${page}`;
const HOME = 'https://www.foragentsonly.com/home/';
const intake = (intakeId) => ({ intakeId, record: { drivers: [], vehicles: [], trailers: [] }, warnings: [], done: [], agentEdited: [] });
const onTab = (id, url) => { state.tab = { id, url, carrier: carrierForUrl(url), background: false, windowId: 1 }; };
const START = 'Add Products to Quote';
// A quote the intake loaded now starts on the tab: the agent's Add Products to Quote on Progressive's
// home page, and the tab goes into the quote (a tab opened for it is `openFromHome` below).
const startQuote = (id) => { noteQuoteTab(id, HOME); noteQuoteClick(id, START, HOME); noteQuoteTab(id, QUOTE('BusinessOwnerInfo')); };

// Nothing fills by itself on the tab in front: the opening fill and a follow-up don't start.
async function heldThere(page) {
  const opening = fillPage({ auto: 'page' });
  expect(state.filling).toBe(false);
  await opening;
  expect(state.filling).toBe(false);
  state.autoPages.add(page);
  scheduleAutoFill(page);
  expect(state.autoTimer).toBeNull();
  // And the hold stays: neither attempt made the tab this intake's.
  expect(quoteOwnerIssue()).not.toBeNull();
}

beforeEach(() => {
  // What renderSteps writes on outside React.
  document.body.innerHTML = '<button id="pop-out"></button><button id="dock-back"></button><div id="report"></div><div id="past"></div>';
  state.quoteOwners.clear();
  state.quoteEntries.clear();
  state.quoteClicks.clear();
  state.quoteOpeners.clear();
  state.quoteStarts.clear();
  state.quoteArrivals.clear();
  state.quoteTabs.clear();
  state.cards = {};
  state.filling = false;
  state.autoPaused = false;
  state.autoTimer = null;
  state.autoPages = new Set();
  state.reports = new Map();
  state.switches = { ...state.switches, autoPages: true, autoFollowUps: true };
});
afterEach(() => {
  clearTimeout(state.autoTimer);
  state.intake = null;
  state.tab = null;
});

test('the next client\'s answers never fill the last client\'s open quote by themselves', async () => {
  // Client A: the agent starts A's quote on tab 1.
  state.intake = intake('A');
  startQuote(1);
  expect(state.quoteOwners.get(1)).toBe('A');

  // Client B loaded; the agent goes back to A's tab, which moves to its next page.
  state.intake = intake('B');
  noteQuoteTab(1, QUOTE('AddVehicle'));
  onTab(1, QUOTE('AddVehicle'));
  expect(quoteOwnerIssue(1)).toEqual({ owner: 'A', intakeId: 'B' });
  await heldThere('AddVehicle');
  expect(state.cards.owner.title).toBe('Is this Progressive quote this client’s?');
  expect(state.cards.owner.text).toMatch(/^This tab’s quote was started with another intake\. It may be another client’s quote\. Nothing fills here by itself/);
  expect(state.cards.owner.actions.map((a) => a.label)).toEqual(['It’s this client’s quote']);

  // B's own quote, started on tab 2, fills as before.
  startQuote(2);
  expect(quoteOwnerIssue(2)).toBeNull();
  onTab(2, QUOTE('BusinessOwnerInfo'));
  showOwnerNote();
  expect(state.cards.owner).toBeNull();
});

// Claude's review on #356: A's quote tab no fill with A ever went through on (started in the
// background, or every fill stopped), first seen once B is loaded, was taken as B's.
test('a quote first seen mid-quote, never started with this intake, waits for the agent', async () => {
  state.intake = intake('A');
  state.intake = intake('B');
  // The agent switches to that tab: the panel finds it on a quote page (refreshTab).
  onTab(5, QUOTE('AddDriver'));
  noteQuoteTab(5, QUOTE('AddDriver'));
  expect(state.quoteOwners.has(5)).toBe(false);
  expect(quoteOwnerIssue(5)).toEqual({ owner: null, intakeId: 'B' });
  await heldThere('AddDriver');
  expect(state.cards.owner.text).toMatch(/^This tab’s quote was open before this intake was loaded\./);
  // Its next page is still no one's.
  noteQuoteTab(5, QUOTE('AddVehicle'));
  expect(quoteOwnerIssue(5)).toEqual({ owner: null, intakeId: 'B' });
  // A quote started before any intake was loaded (the tab went into it with none) is no one's too.
  state.intake = null;
  startQuote(6);
  state.intake = intake('B');
  expect(quoteOwnerIssue(6)).toEqual({ owner: null, intakeId: 'B' });
});

test('the agent says the quote is this client\'s, or fills it themselves: it is this intake\'s from then on', () => {
  state.intake = intake('B');
  onTab(1, QUOTE('AddVehicle'));
  showOwnerNote();
  expect(state.cards.owner).not.toBeNull();
  // "It's this client's quote" (a corrected PDF of the same client is another intake).
  state.cards.owner.actions[0].onClick();
  expect(quoteOwnerIssue(1)).toBeNull();
  expect(state.cards.owner).toBeNull();
  // The agent's own Fill this page binds the tab the same way once it goes through (fillPage, autoFill).
  bindQuoteTab(3, 'A');
  bindQuoteTab(3, 'B');
  expect(state.quoteOwners.get(3)).toBe('B');
});

test('a carrier\'s pages outside a quote are no one\'s and wait for the next quote; off the raters a tab keeps its quote', () => {
  state.intake = intake('A');
  startQuote(1);
  state.intake = intake('B');
  // The agent looks at their email in A's tab, then comes back to A's quote: still A's.
  noteQuoteTab(1, 'https://mail.example.test/inbox');
  noteQuoteTab(1, QUOTE('AddVehicle'));
  expect(quoteOwnerIssue(1)).toEqual({ owner: 'A', intakeId: 'B' });
  // Progressive's home page: nothing to hold there, and the next quote from it starts with B.
  noteQuoteTab(1, HOME);
  onTab(1, HOME);
  expect(state.quoteOwners.has(1)).toBe(false);
  expect(quoteOwnerIssue(1)).toBeNull();
  // Going into the quote from there with no start button clicked is no one's; Add Products to Quote starts B's.
  noteQuoteTab(1, QUOTE('BusinessOwnerInfo'));
  expect(state.quoteOwners.has(1)).toBe(false);
  noteQuoteTab(1, HOME);
  noteQuoteClick(1, START, HOME);
  noteQuoteTab(1, QUOTE('BusinessOwnerInfo'));
  expect(state.quoteOwners.get(1)).toBe('B');
  // A closed tab is forgotten.
  forgetQuoteTab(1);
  expect(state.quoteOwners.size).toBe(0);
});

test('a new tab: from the home page or blank it starts its quote with the intake, from a quote tab it shares that quote, restored on a quote it is no one\'s', () => {
  state.intake = intake('A');
  startQuote(1);
  noteQuoteTab(2, HOME);
  state.intake = intake('B');
  // Progressive's home page opens the quote in a new tab, after the agent's Add Products to Quote.
  noteQuoteClick(2, START, HOME);
  noteNewTab({ id: 3, openerTabId: 2, pendingUrl: QUOTE('BusinessOwnerInfo') });
  noteQuoteTab(3, QUOTE('BusinessOwnerInfo'));
  expect(state.quoteOwners.get(3)).toBe('B');
  // A tab A's quote opens (its proposal) is A's quote's.
  noteNewTab({ id: 4, openerTabId: 1, pendingUrl: QUOTE('Print') });
  expect(state.quoteOwners.get(4)).toBe('A');
  // A new blank tab the agent opens and goes into a quote in by itself: no start button was clicked.
  noteNewTab({ id: 7, url: 'chrome://newtab/' });
  noteQuoteTab(7, QUOTE('BusinessOwnerInfo'));
  expect(state.quoteOwners.has(7)).toBe(false);
  // A closed tab restored on a quote page.
  noteNewTab({ id: 8, pendingUrl: QUOTE('AddVehicle') });
  noteQuoteTab(8, QUOTE('AddVehicle'));
  expect(quoteOwnerIssue(8)).toEqual({ owner: null, intakeId: 'B' });
});

test('loading an intake: a tab that went into a quote while the panel was closed did so before it', async () => {
  noteQuoteTab(1, HOME);
  noteQuoteTab(2, HOME);
  noteQuoteTab(3, HOME);
  const now = { 1: QUOTE('AddVehicle'), 2: HOME };
  await settleQuoteEntries(async (id) => now[id]);
  expect([...state.quoteEntries]).toEqual([2]);
  state.intake = intake('B');
  noteQuoteTab(1, QUOTE('AddDriver'));
  expect(quoteOwnerIssue(1)).toEqual({ owner: null, intakeId: 'B' });
});

test('a panel opened again keeps whose quote each tab is (storage.session)', async () => {
  state.intake = intake('A');
  bindQuoteTab(7);
  noteQuoteTab(9, HOME);
  state.quoteOwners.clear();
  state.quoteEntries.clear();
  await restoreQuoteOwners();
  expect(state.quoteOwners.get(7)).toBe('A');
  expect([...state.quoteEntries]).toEqual([9]);
  expect(await store.get('quoteOwners')).toEqual({ owners: { 7: 'A' }, entries: [9], portals: {} });
});

// Review of #468 (CodeRabbit): a rater's logo opens its agent home page, and AmWINS' is Commercial
// Lines, where a fill picks the risk state and clicks Open new application. A logo is a page the
// agent asked to see: nothing fills there by itself until the agent opens the application, or fills.
test('a tab a rater\'s logo opened fills nothing by itself until the agent opens a quote there, or fills it', async () => {
  const LINES = 'https://myagency.amwinsadmittedplacement.com/commerciallines';
  const APPLICATION = 'https://myagency.amwinsadmittedplacement.com/application/businessauto/123/insured';
  const created = [];
  const chromeBefore = globalThis.chrome;
  // Only what openPortal reads of the new tab: its id.
  /** @type {any} */
  const tabs = { ...chromeBefore?.tabs, create: async ({ url }) => { created.push(url); return { id: 9, url }; } };
  globalThis.chrome = { ...chromeBefore, tabs };
  try {
    state.intake = intake('B');
    await openPortal(LINES);
    expect(created).toEqual([LINES]);
    noteNewTab({ id: 9, url: '' });
    onTab(9, LINES);
    expect(portalHold()).toBe(true);
    // A sign-in on the way there keeps it held.
    onTab(9, 'https://login.amwinsadmittedplacement.com/signin');
    expect(portalHold()).toBe(true);
    onTab(9, LINES);
    const opening = fillPage({ auto: 'page' });
    expect(state.filling).toBe(false);
    await opening;
    state.autoPages.add('/commerciallines');
    scheduleAutoFill('/commerciallines');
    expect(state.autoTimer).toBeNull();
    // The agent opened the application themselves: their quote, filled by itself from then on.
    noteQuoteTab(9, APPLICATION);
    onTab(9, APPLICATION);
    expect(portalHold()).toBe(false);
    expect(state.portalTabs.has(9)).toBe(false);
    // A tab closed forgets it.
    await openPortal(LINES);
    forgetQuoteTab(9);
    expect(state.portalTabs.has(9)).toBe(false);
  } finally {
    globalThis.chrome = chromeBefore;
    state.portalTabs.clear();
  }
});

test('progressive-pa layoutUrl treats /home/ as outside the quote and /Quote/Index/ as a quote page', () => {
  const PA_QUOTE = 'https://www.foragentsonly.com/Quote/Index/';
  state.intake = { ...intake('PA-1'), record: { product: 'personal-auto', drivers: [], vehicles: [], trailers: [] } };
  // Home page, login redirects, and non-root paths are outside the quote.
  for (const nonQuote of [HOME, 'https://www.foragentsonly.com/login?ReturnUrl=/Quote/Index/', 'https://www.foragentsonly.com/Something/Quote/Index/']) {
    noteQuoteTab(10, nonQuote);
    state.tab = { id: 10, url: nonQuote, carrier: carrierForUrl(nonQuote, { product: 'personal-auto' }), background: false, windowId: 1 };
    expect(state.quoteEntries.has(10)).toBe(true);
    expect(state.quoteOwners.has(10)).toBe(false);
    expect(quoteOwnerIssue(10)).toBeNull();
  }
  // Moving from /home/ into /Quote/Index/ starts the quote with this intake.
  noteQuoteTab(10, PA_QUOTE);
  state.tab = { id: 10, url: PA_QUOTE, carrier: carrierForUrl(PA_QUOTE, { product: 'personal-auto' }), background: false, windowId: 1 };
  expect(state.quoteOwners.get(10)).toBe('PA-1');
  expect(quoteOwnerIssue(10)).toBeNull();
  // An unstarted tab already on /Quote/Index/ is flagged as an unowned quote page.
  state.tab = { id: 11, url: PA_QUOTE, carrier: carrierForUrl(PA_QUOTE, { product: 'personal-auto' }), background: false, windowId: 1 };
  expect(quoteOwnerIssue(11)).toEqual({ owner: null, intakeId: 'PA-1' });
});

// GEICO's gateway (2026-12-07, usage events 2026-09-30 to 12-04): the Start Quote button and a row of
// the gateway's list of quotes each open a new tab that goes /dashboard, /quote, / (the gateway's
// own page: a bounce), /quote (294 of 312 Start Quote opens, 14 of 14 list opens; the bounce lasts
// 1 to 11 s with no click). The agent's click is what tells them apart. A listed quote may be the
// last client's: arrival fills wrote limits, UM/UIM, COMP, COLL, Rental and ERS into it.
const GATEWAY = 'https://gateway2.geico.com/';
const GEICO_DASHBOARD = 'https://sales.geico.com/dashboard';
const GEICO_QUOTE = 'https://sales.geico.com/quote';
const GEICO_ROOT = 'https://sales.geico.com/';
const ROW = 'C00L00Q000000 (Commercial) SAMPLE NAME- SAMPLE.NAME@E';
// What the panel sees of the agent's click on the gateway tab, the new tab and its way into the quote
// (the pages the new tab shows, in order: the events' sequence by default).
const openFromGateway = (opener, id, clicked, pages = [GEICO_DASHBOARD, GEICO_QUOTE, GEICO_ROOT, GEICO_QUOTE]) => {
  noteQuoteTab(opener, GATEWAY);
  noteQuoteClick(opener, clicked, GATEWAY);
  noteNewTab({ id, openerTabId: opener, pendingUrl: pages[0] });
  for (const url of pages) noteQuoteTab(id, url);
};

test('GEICO: Start Quote binds the new tab to the loaded intake through the whole dashboard, quote, root, quote sequence, so the quote fills as it opens', () => {
  state.intake = intake('A');
  openFromGateway(1, 2, 'Start Quote');
  expect(state.quoteOwners.get(2)).toBe('A');
  onTab(2, GEICO_QUOTE);
  expect(quoteOwnerIssue(2)).toBeNull();
  showOwnerNote();
  expect(state.cards.owner).toBeNull();
  // The short sequence (a quote with no bounce) binds too.
  openFromGateway(1, 3, 'Start Quote', [GEICO_DASHBOARD, GEICO_QUOTE]);
  expect(state.quoteOwners.get(3)).toBe('A');
});

// Session 5bc42152: the agent opened a quote from the list; the opening fill wrote 6 answers into it.
test('GEICO: a quote opened from the list is bound to no intake and nothing fills there by itself', async () => {
  state.intake = intake('A');
  openFromGateway(1, 2, ROW);
  expect(state.quoteOwners.has(2)).toBe(false);
  onTab(2, GEICO_QUOTE);
  expect(quoteOwnerIssue(2)).toEqual({ owner: null, intakeId: 'A' });
  await heldThere('/quote');
  // The agent's own Fill this page (or the claim) is still theirs to choose.
  state.cards.owner.actions[0].onClick();
  expect(state.quoteOwners.get(2)).toBe('A');
});

// Session bd009d6b: the agent replaced the intake, then opened the previous client's quote from the list.
test('GEICO: the previous client\'s quote opened from the list after the intake was replaced stays held', async () => {
  state.intake = intake('A');
  openFromGateway(5, 6, 'Start Quote');
  expect(state.quoteOwners.get(6)).toBe('A');
  state.intake = intake('B');
  openFromGateway(5, 7, ROW);
  onTab(7, GEICO_QUOTE);
  expect(state.quoteOwners.get(6)).toBe('A');
  expect(quoteOwnerIssue(7)).toEqual({ owner: null, intakeId: 'B' });
  await heldThere('/quote');
});

// 8cc245d8: a fill on the gateway tab (its opening fill) bound it to the intake before Start Quote
// was clicked, and 329 of 335 Start Quote clicks had one. Such a fill binds nothing now (above); a
// bound gateway tab is still one a panel restores from an earlier version's storage. The new tab must still bind, and a listed
// quote opened from such a gateway tab must not inherit the gateway tab's binding.
test('GEICO: a gateway tab a fill went through on opens Start Quote tabs that bind and list tabs that do not', () => {
  state.intake = intake('A');
  noteQuoteTab(5, GATEWAY);
  bindQuoteTab(5, 'A');
  noteQuoteClick(5, 'Start Quote', GATEWAY);
  noteNewTab({ id: 6, openerTabId: 5, pendingUrl: GEICO_DASHBOARD });
  for (const url of [GEICO_DASHBOARD, GEICO_QUOTE, GEICO_ROOT, GEICO_QUOTE]) noteQuoteTab(6, url);
  expect(state.quoteOwners.get(6)).toBe('A');
  // A listed quote, whatever the new tab shows first (a quote address with no dashboard before it too).
  noteQuoteClick(5, ROW, GATEWAY);
  noteNewTab({ id: 7, openerTabId: 5, pendingUrl: GEICO_QUOTE });
  noteQuoteTab(7, GEICO_QUOTE);
  expect(state.quoteOwners.has(7)).toBe(false);
  noteQuoteClick(5, ROW, GATEWAY);
  noteNewTab({ id: 8, openerTabId: 5, pendingUrl: GEICO_DASHBOARD });
  for (const url of [GEICO_DASHBOARD, GEICO_QUOTE, GEICO_ROOT, GEICO_QUOTE]) noteQuoteTab(8, url);
  expect(state.quoteOwners.has(8)).toBe(false);
});

// Review of #628 (2026-12-07): the gateway's own fill (fillOnDraw, an agent's Fill there) went through
// on a start page, and bound the gateway tab. A listed quote it then opened in place kept that owner,
// and a Start Quote tab whose first address was the quote was left unbound.
test('GEICO: a fill on the gateway in front binds nothing; a listed quote opened in place stays no one\'s, Start Quote in place binds with its bounce', () => {
  state.intake = intake('A');
  onTab(1, GATEWAY);
  noteQuoteTab(1, GATEWAY);
  bindQuoteTab(1, 'A');
  expect(state.quoteOwners.has(1)).toBe(false);
  expect(state.quoteEntries.has(1)).toBe(true);
  noteQuoteClick(1, ROW, GATEWAY);
  noteQuoteTab(1, GEICO_QUOTE);
  expect(state.quoteOwners.has(1)).toBe(false);
  // Start Quote in place on another gateway tab a fill went through on: bound, and its own bounce kept.
  onTab(2, GATEWAY);
  noteQuoteTab(2, GATEWAY);
  bindQuoteTab(2, 'A');
  noteQuoteClick(2, 'Start Quote', GATEWAY);
  noteQuoteTab(2, GEICO_QUOTE);
  expect(state.quoteOwners.get(2)).toBe('A');
  noteQuoteTab(2, GEICO_ROOT);
  noteQuoteTab(2, GEICO_QUOTE);
  expect(state.quoteOwners.get(2)).toBe('A');
});

test('GEICO: a Start Quote tab whose first address is the quote binds after a fill on the gateway; a start left unbound keeps nothing', () => {
  state.intake = intake('A');
  onTab(1, GATEWAY);
  noteQuoteTab(1, GATEWAY);
  bindQuoteTab(1, 'A');
  noteQuoteClick(1, 'Start Quote', GATEWAY);
  noteNewTab({ id: 2, openerTabId: 1, pendingUrl: GEICO_QUOTE });
  noteQuoteTab(2, GEICO_QUOTE);
  expect(state.quoteOwners.get(2)).toBe('A');
  expect(state.quoteStarts.has(2)).toBe(false);
  // A gateway tab still bound (as a panel restored it from an earlier version): its Start Quote tab
  // that goes straight to the quote is held, and the start's evidence isn't kept for a later arrival.
  state.tab = null;
  noteQuoteTab(5, GATEWAY);
  bindQuoteTab(5, 'A');
  noteQuoteClick(5, 'Start Quote', GATEWAY);
  noteNewTab({ id: 6, openerTabId: 5, pendingUrl: GEICO_QUOTE });
  noteQuoteTab(6, GEICO_QUOTE);
  expect(state.quoteStarts.has(6)).toBe(false);
  noteQuoteTab(6, 'https://sales.geico.com/dashboard');
  noteQuoteTab(6, GEICO_QUOTE);
  expect(state.quoteOwners.has(6)).toBe(false);
});

// 088a27ca, 8cc245d8, 4e42f573: the new tab reached /quote 70 to 272 s after the click.
test('GEICO: a Start Quote tab that takes minutes to reach the quote still binds; the click opened it', () => {
  state.intake = intake('A');
  vi.useFakeTimers();
  try {
    noteQuoteTab(1, GATEWAY);
    noteQuoteClick(1, 'Start Quote', GATEWAY);
    noteNewTab({ id: 2, openerTabId: 1, pendingUrl: GEICO_DASHBOARD });
    noteQuoteTab(2, GEICO_DASHBOARD);
    vi.advanceTimersByTime(272_000);
    noteQuoteTab(2, GEICO_QUOTE);
    expect(state.quoteOwners.get(2)).toBe('A');
  } finally { vi.useRealTimers(); }
});

test('GEICO: one click starts one quote, whichever tab of that opener reaches the quote first', () => {
  state.intake = intake('A');
  noteQuoteTab(1, GATEWAY);
  // A listed quote, then Start Quote a few seconds later, on the same gateway tab; the listed one is first in.
  noteQuoteClick(1, ROW, GATEWAY);
  noteNewTab({ id: 2, openerTabId: 1, pendingUrl: GEICO_DASHBOARD });
  noteQuoteTab(2, GEICO_DASHBOARD);
  noteQuoteClick(1, 'Start Quote', GATEWAY);
  noteNewTab({ id: 3, openerTabId: 1, pendingUrl: GEICO_DASHBOARD });
  noteQuoteTab(3, GEICO_DASHBOARD);
  noteQuoteTab(2, GEICO_QUOTE);
  noteQuoteTab(3, GEICO_QUOTE);
  expect(state.quoteOwners.has(2)).toBe(false);
  expect(state.quoteOwners.get(3)).toBe('A');
  // Used up: another tab the same click didn't open gets none.
  noteNewTab({ id: 4, openerTabId: 1, pendingUrl: GEICO_DASHBOARD });
  noteQuoteTab(4, GEICO_DASHBOARD);
  noteQuoteTab(4, GEICO_QUOTE);
  expect(state.quoteOwners.has(4)).toBe(false);
});

test('GEICO: the list\'s quote number link, a click a while before the tab opened, or another intake loaded since is no evidence', () => {
  state.intake = intake('A');
  openFromGateway(1, 2, 'C00L00Q000000');
  expect(state.quoteOwners.has(2)).toBe(false);
  vi.useFakeTimers();
  try {
    noteQuoteClick(1, 'Start Quote', GATEWAY);
    vi.advanceTimersByTime(21_000);
    noteNewTab({ id: 3, openerTabId: 1, pendingUrl: GEICO_DASHBOARD });
    noteQuoteTab(3, GEICO_QUOTE);
    expect(state.quoteOwners.has(3)).toBe(false);
  } finally { vi.useRealTimers(); }
  // Start Quote with A loaded, then B loaded before the new tab got to its quote: A's quote.
  noteQuoteClick(1, 'Start Quote', GATEWAY);
  noteNewTab({ id: 4, openerTabId: 1, pendingUrl: GEICO_DASHBOARD });
  state.intake = intake('B');
  noteQuoteTab(4, GEICO_DASHBOARD);
  noteQuoteTab(4, GEICO_QUOTE);
  expect(state.quoteOwners.has(4)).toBe(false);
});

test('GEICO: a quote tab reached with no click, or by a new blank tab, is no one\'s; the same tab started in place binds', () => {
  state.intake = intake('A');
  noteNewTab({ id: 1, url: 'chrome://newtab/' });
  noteQuoteTab(1, GEICO_QUOTE);
  expect(state.quoteOwners.has(1)).toBe(false);
  // The gateway tab itself going into the quote after the agent's Start Quote.
  noteQuoteTab(2, GATEWAY);
  noteQuoteClick(2, 'Start Quote', GATEWAY);
  noteQuoteTab(2, GEICO_QUOTE);
  expect(state.quoteOwners.get(2)).toBe('A');
});

// TNI, 2026-12-07: a bound tab that falls back to the gateway's `/` (or a sign-in after the session
// expired) and later reaches /quote again waits for the agent's Fill or the claim. The one bounce
// that binds is the start's own arrival (311 of 325 Start Quote tabs that reached a quote: out
// 0 to 6 s, back within 11 s, 17.5 s at most after the first /quote, no click).
test('GEICO: a started tab that falls back to the gateway and reaches the quote again later waits for the agent', () => {
  vi.useFakeTimers();
  try {
    state.intake = intake('A');
    openFromGateway(1, 2, 'Start Quote', [GEICO_DASHBOARD, GEICO_QUOTE]);
    expect(state.quoteOwners.get(2)).toBe('A');
    // The session expires minutes later: the sign-in page, then the gateway, then the quote again.
    vi.advanceTimersByTime(180_000);
    noteQuoteTab(2, 'https://sales.geico.com/sessionexpired');
    noteQuoteTab(2, GEICO_ROOT);
    noteQuoteTab(2, GEICO_QUOTE);
    expect(state.quoteOwners.has(2)).toBe(false);
    expect(quoteOwnerIssue(2)).toEqual({ owner: null, intakeId: 'A' });
    // The agent's own Fill (the claim) makes it theirs again.
    bindQuoteTab(2);
    expect(quoteOwnerIssue(2)).toBeNull();
  } finally { vi.useRealTimers(); }
});

test('GEICO: the start\'s own bounce (quote, gateway, quote within seconds, no click) stays this intake\'s; a slow one, one with a click, or another intake loaded does not', () => {
  vi.useFakeTimers();
  try {
    state.intake = intake('A');
    // 2 s out, back 5 s later: the events' bounce.
    noteQuoteTab(1, GATEWAY);
    noteQuoteClick(1, 'Start Quote', GATEWAY);
    noteNewTab({ id: 2, openerTabId: 1, pendingUrl: GEICO_DASHBOARD });
    noteQuoteTab(2, GEICO_DASHBOARD);
    noteQuoteTab(2, GEICO_QUOTE);
    vi.advanceTimersByTime(2_000);
    noteQuoteTab(2, GEICO_ROOT);
    vi.advanceTimersByTime(5_000);
    noteQuoteTab(2, GEICO_QUOTE);
    expect(state.quoteOwners.get(2)).toBe('A');
    // Used up: a second fall back is not the arrival's.
    noteQuoteTab(2, GEICO_ROOT);
    noteQuoteTab(2, GEICO_QUOTE);
    expect(state.quoteOwners.has(2)).toBe(false);
    // Out for 40 s after the first quote.
    noteQuoteClick(1, 'Start Quote', GATEWAY);
    noteNewTab({ id: 3, openerTabId: 1, pendingUrl: GEICO_DASHBOARD });
    noteQuoteTab(3, GEICO_QUOTE);
    expect(state.quoteOwners.get(3)).toBe('A');
    vi.advanceTimersByTime(40_000);
    noteQuoteTab(3, GEICO_ROOT);
    noteQuoteTab(3, GEICO_QUOTE);
    expect(state.quoteOwners.has(3)).toBe(false);
    // An agent's click on the tab while it is out: it may have opened another quote in place.
    noteQuoteClick(1, 'Start Quote', GATEWAY);
    noteNewTab({ id: 4, openerTabId: 1, pendingUrl: GEICO_DASHBOARD });
    noteQuoteTab(4, GEICO_QUOTE);
    noteQuoteTab(4, GEICO_ROOT);
    noteQuoteClick(4, ROW, GEICO_ROOT);
    noteQuoteTab(4, GEICO_QUOTE);
    expect(state.quoteOwners.has(4)).toBe(false);
    // Another intake loaded between the quote and its return.
    noteQuoteClick(1, 'Start Quote', GATEWAY);
    noteNewTab({ id: 5, openerTabId: 1, pendingUrl: GEICO_DASHBOARD });
    noteQuoteTab(5, GEICO_QUOTE);
    noteQuoteTab(5, GEICO_ROOT);
    state.intake = intake('B');
    noteQuoteTab(5, GEICO_QUOTE);
    expect(state.quoteOwners.has(5)).toBe(false);
  } finally { vi.useRealTimers(); }
});

// Review of #628: the started tab was held "until it reaches a quote", so a listed quote the agent
// opened in that same tab (before the first quote, or on the gateway after the quote) carried the binding.
test('GEICO: an agent click on a started tab that opens another quote in place ends what the start showed', () => {
  state.intake = intake('A');
  noteQuoteTab(1, GATEWAY);
  noteQuoteClick(1, 'Start Quote', GATEWAY);
  noteNewTab({ id: 2, openerTabId: 1, pendingUrl: GEICO_DASHBOARD });
  noteQuoteTab(2, GEICO_DASHBOARD);
  expect(state.quoteStarts.get(2)).toBe('A');
  // On its way (still on the dashboard), the agent clicks a row of the list there; it opens in place.
  noteQuoteClick(2, ROW, GEICO_DASHBOARD);
  expect(state.quoteStarts.has(2)).toBe(false);
  noteQuoteTab(2, GEICO_QUOTE);
  expect(state.quoteOwners.has(2)).toBe(false);
});

test('GEICO: after a panel reload the started tab, its bounce and a bound gateway tab\'s list opens are no one\'s', async () => {
  state.intake = intake('A');
  noteQuoteTab(5, GATEWAY);
  bindQuoteTab(5, 'A');
  noteQuoteClick(5, 'Start Quote', GATEWAY);
  noteNewTab({ id: 6, openerTabId: 5, pendingUrl: GEICO_DASHBOARD });
  noteQuoteTab(6, GEICO_DASHBOARD);
  noteQuoteTab(6, GEICO_QUOTE);
  expect(state.quoteOwners.get(6)).toBe('A');
  // A new panel: only what storage.session kept (owners and entries) comes back.
  for (const m of [state.quoteClicks, state.quoteOpeners, state.quoteStarts, state.quoteArrivals, state.quoteOwners]) m.clear();
  state.quoteTabs.clear();
  state.quoteEntries.clear();
  await restoreQuoteOwners();
  expect(state.quoteOwners.get(5)).toBe('A');
  // The bounce of an arrival the old panel saw: not proven any more.
  noteQuoteTab(6, GEICO_ROOT);
  noteQuoteTab(6, GEICO_QUOTE);
  expect(quoteOwnerIssue(6)).toEqual({ owner: null, intakeId: 'A' });
  // The gateway tab came back bound, but nothing says it is on a quote: a listed quote opened from it
  // is no one's (and the card has the agent decide).
  noteQuoteClick(5, ROW, GATEWAY);
  noteNewTab({ id: 7, openerTabId: 5, pendingUrl: GEICO_DASHBOARD });
  noteQuoteTab(7, GEICO_DASHBOARD);
  noteQuoteTab(7, GEICO_QUOTE);
  expect(state.quoteOwners.has(7)).toBe(false);
  // A new Start Quote click works as before.
  noteQuoteClick(5, 'Start Quote', GATEWAY);
  noteNewTab({ id: 8, openerTabId: 5, pendingUrl: GEICO_DASHBOARD });
  noteQuoteTab(8, GEICO_DASHBOARD);
  noteQuoteTab(8, GEICO_QUOTE);
  expect(state.quoteOwners.get(8)).toBe('A');
});

test('a carrier with no start button binds a new tab by reaching its quote from the start page (AmWINS)', () => {
  const LINES = 'https://myagency.amwinsadmittedplacement.com/commerciallines';
  const APPLICATION = 'https://myagency.amwinsadmittedplacement.com/application/businessauto/123/insured';
  state.intake = intake('A');
  noteQuoteTab(1, LINES);
  noteQuoteClick(1, 'New Application', LINES);
  noteNewTab({ id: 2, openerTabId: 1, pendingUrl: APPLICATION });
  noteQuoteTab(2, APPLICATION);
  expect(state.quoteOwners.get(2)).toBe('A');
});

// Progressive's home page (2026-12-07, usage events 2026-09-30 to 12-04): Add Products to Quote opens
// the quote in a new tab 3 to 26 s later (272 starts), and a row of the quote search's results opens
// an existing quote in a new tab 2 to 10 s after the click. The quote opened from the list may be the
// last client's: its arrival fill answered into it.
const SEARCH = 'https://www.foragentsonly.com/newbusiness/quotesearch/Results';
const SEARCH_ROW = 'SAMPLE, CLIENT';
const openFromHome = (opener, id, clicked, pages = [QUOTE('BusinessOwnerInfo')]) => {
  noteQuoteTab(opener, HOME);
  noteQuoteClick(opener, clicked, HOME);
  noteNewTab({ id, openerTabId: opener, pendingUrl: pages[0] });
  for (const url of pages) noteQuoteTab(id, url);
};

test('Progressive: Add Products to Quote binds the new tab to the loaded intake, so the quote fills as it opens', () => {
  state.intake = intake('A');
  openFromHome(1, 2, START);
  expect(state.quoteOwners.get(2)).toBe('A');
  onTab(2, QUOTE('BusinessOwnerInfo'));
  expect(quoteOwnerIssue(2)).toBeNull();
  // The agent's own click has the words as the page shows them.
  openFromHome(1, 3, ' add products to quote ');
  expect(state.quoteOwners.get(3)).toBe('A');
});

test('Progressive: a quote opened from the quote search\'s list is bound to no intake and nothing fills there by itself', async () => {
  state.intake = intake('A');
  // The agent opened the search from a home tab; the search's own tab is an entry of the home's.
  noteQuoteTab(1, HOME);
  noteQuoteTab(4, SEARCH);
  noteQuoteClick(4, SEARCH_ROW, SEARCH);
  noteNewTab({ id: 5, openerTabId: 4, pendingUrl: QUOTE('BusinessOwnerInfo') });
  noteQuoteTab(5, QUOTE('BusinessOwnerInfo'));
  expect(state.quoteOwners.has(5)).toBe(false);
  onTab(5, QUOTE('BusinessOwnerInfo'));
  expect(quoteOwnerIssue(5)).toEqual({ owner: null, intakeId: 'A' });
  await heldThere('BusinessOwnerInfo');
  // The agent's own Fill this page (or the claim) is still theirs to choose.
  state.cards.owner.actions[0].onClick();
  expect(state.quoteOwners.get(5)).toBe('A');
  // The same from the home page's own tab (a click that is not the start button).
  openFromHome(1, 6, 'View recent quotes');
  expect(state.quoteOwners.has(6)).toBe(false);
});

// A search tab a fill went through on, or one an earlier start left bound, must not hand its binding on.
test('Progressive: a list quote opened from a tab that was bound earlier is no one\'s, and the next Add Products to Quote binds', () => {
  state.intake = intake('A');
  noteQuoteTab(1, HOME);
  bindQuoteTab(1, 'A');
  openFromHome(1, 2, SEARCH_ROW);
  expect(state.quoteOwners.has(2)).toBe(false);
  openFromHome(1, 3, START);
  expect(state.quoteOwners.get(3)).toBe('A');
});

// The log has no start that went out to the home page or the sign-in and back within a minute of its
// quote (5 of 272 reached a non-quote page, 95 to 276 s later), so Progressive declares no bounce.
test('Progressive: a started tab that goes back to the home page or the sign-in and into the quote again waits for the agent, however soon', () => {
  vi.useFakeTimers();
  try {
    state.intake = intake('A');
    openFromHome(1, 2, START);
    expect(state.quoteOwners.get(2)).toBe('A');
    vi.advanceTimersByTime(3_000);
    noteQuoteTab(2, HOME);
    vi.advanceTimersByTime(4_000);
    noteQuoteTab(2, QUOTE('BusinessOwnerInfo'));
    expect(state.quoteOwners.has(2)).toBe(false);
    expect(quoteOwnerIssue(2)).toEqual({ owner: null, intakeId: 'A' });
    bindQuoteTab(2);
    expect(quoteOwnerIssue(2)).toBeNull();
    // The sign-in, 2 minutes later.
    vi.advanceTimersByTime(120_000);
    noteQuoteTab(2, 'https://www.foragentsonly.com/Login/');
    noteQuoteTab(2, QUOTE('BusinessOwnerInfo'));
    expect(state.quoteOwners.has(2)).toBe(false);
  } finally { vi.useRealTimers(); }
});

test('Progressive: one Add Products to Quote starts one quote, a slow tab or another intake loaded since is no evidence, an in-place start binds', () => {
  state.intake = intake('A');
  openFromHome(1, 2, START);
  // Used up: another tab the same click didn't open gets none.
  noteNewTab({ id: 3, openerTabId: 1, pendingUrl: QUOTE('BusinessOwnerInfo') });
  noteQuoteTab(3, QUOTE('BusinessOwnerInfo'));
  expect(state.quoteOwners.has(3)).toBe(false);
  // A click a while (21 s) before the tab's first address.
  vi.useFakeTimers();
  try {
    noteQuoteClick(1, START, HOME);
    vi.advanceTimersByTime(21_000);
    noteNewTab({ id: 4, openerTabId: 1, pendingUrl: QUOTE('BusinessOwnerInfo') });
    noteQuoteTab(4, QUOTE('BusinessOwnerInfo'));
    expect(state.quoteOwners.has(4)).toBe(false);
  } finally { vi.useRealTimers(); }
  // B loaded between the click and the tab's quote.
  noteQuoteClick(1, START, HOME);
  noteNewTab({ id: 5, openerTabId: 1, pendingUrl: QUOTE('BusinessOwnerInfo') });
  state.intake = intake('B');
  noteQuoteTab(5, QUOTE('BusinessOwnerInfo'));
  expect(state.quoteOwners.has(5)).toBe(false);
  // The same tab started in place (4 of 299 starts opened no tab).
  noteQuoteTab(6, HOME);
  noteQuoteClick(6, START, HOME);
  noteQuoteTab(6, QUOTE('BusinessOwnerInfo'));
  expect(state.quoteOwners.get(6)).toBe('B');
});

test('GEICO: the click\'s message may reach the panel after the new tab was created, before its first address', () => {
  state.intake = intake('A');
  noteQuoteTab(1, GATEWAY);
  noteNewTab({ id: 2, openerTabId: 1 });
  noteQuoteClick(1, 'Start Quote', GATEWAY);
  for (const url of [GEICO_DASHBOARD, GEICO_QUOTE, GEICO_ROOT, GEICO_QUOTE]) noteQuoteTab(2, url);
  expect(state.quoteOwners.get(2)).toBe('A');
});

// Open all raters (2026-12-10): each rater of the intake's product with no tab yet opens its agent home
// page behind the tab in front, held as a logo's tab is: nothing fills there by itself, and nothing is
// clicked, signed in or started. The holds outlive a panel opened again (the maintainer, 2026-12-10).
test('Open all raters opens each agent home page behind, held, and the holds outlive a panel opened again', async () => {
  const created = [];
  const scripted = [];
  const chromeBefore = globalThis.chrome;
  let next = 20;
  /** @type {any} */
  const tabs = { ...chromeBefore?.tabs, create: async (props) => { created.push(props); return { id: next++, url: props.url }; } };
  /** @type {any} */
  const scripting = new Proxy({}, { get: (_, k) => (...args) => { scripted.push([k, args]); return Promise.resolve([]); } });
  globalThis.chrome = { ...chromeBefore, tabs, scripting };
  try {
    state.intake = intake('C');
    const raters = ratersFor('commercial-auto');
    await openAllRaters(raters);
    expect(created).toEqual(raters.map((r) => ({ url: r.display.portalUrl, active: false })));
    expect(scripted).toEqual([]);
    for (const [i, r] of raters.entries()) {
      noteNewTab({ id: 20 + i, url: '', pendingUrl: r.display.portalUrl });
      onTab(20 + i, r.display.portalUrl);
      expect(portalHold()).toBe(true);
      const opening = fillPage({ auto: 'page' });
      expect(state.filling).toBe(false);
      await opening;
    }
    // None of them is this client's quote: binding stays the agent's start.
    expect([...state.quoteOwners.keys()]).toEqual([]);
    // A panel opened again: the holds come back from storage.session.
    const held = [...state.portalTabs];
    state.portalTabs.clear();
    await restoreQuoteOwners();
    expect([...state.portalTabs]).toEqual(held);
    onTab(20, raters[0].display.portalUrl);
    expect(portalHold()).toBe(true);
    // A tab closed forgets its hold in storage too.
    forgetQuoteTab(20);
    expect(Object.keys((await store.get('quoteOwners')).portals)).not.toContain('20');
  } finally {
    globalThis.chrome = chromeBefore;
    state.portalTabs.clear();
    state.tabUrls.clear();
  }
});
