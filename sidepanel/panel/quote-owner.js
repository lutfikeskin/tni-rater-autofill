// @ts-check
// The side panel: which intake each quote tab's quote was started with (`state.quoteOwners`: tab id
// -> intake id), kept for the browser session in storage.session (`quoteOwners`). On one of the
// carrier's quote pages, a tab whose quote wasn't started with the intake loaded may be another
// client's (the last client's quote, left open to email or print it, or a quote open before this
// intake was loaded): nothing fills there by itself, never the next client's answers into it
// (automatic fills: fillPage's `auto`, autoFill, scheduleAutoFill). The agent's own Fill this page,
// or "It's this client's quote" on the card (coordinator.js showOwnerNote), makes the tab this
// intake's from then on.
//
// A quote is bound to an intake only by what shows it was started with that intake:
// - a fill with the intake that went through on the tab (bindQuoteTab), or the agent's claim;
// - the tab entering a quote from the carrier's own pages outside one (Progressive's home, GEICO's
//   gateway, AmWINS' Commercial Lines), or opened from such a tab or as a new tab, while the intake
//   is loaded (`state.quoteEntries`: tabs whose next quote starts with the intake loaded when they
//   reach it; noteQuoteTab, noteNewTab). A tab opened from a quote tab shares its quote's owner.
// Where the carrier's start page also opens an existing quote from its list (GEICO's gateway: the
// Start Quote button, and a row of its list of quotes, each in a new tab that goes to /quote;
// Progressive's home: Add Products to Quote, and a row of the quote search's results), the
// start page's own words decide (`quoteStartClick`): a new tab is started with the intake loaded
// only when the agent's last click on the tab that opened it, a moment before, was that button
// (noteQuoteClick, noteNewTab, claimStart: `quoteStarts`, which that one click is used up by). The tab then
// binds when it reaches a quote, however long that takes, while that intake is still the one loaded,
// and any click of the agent's on the tab before then (a listed quote opened in place) ends that.
// A quote opened from the list, or by any other way, is no one's (TNI, 2026-12-07: a listed quote
// may be the last client's, and arrival fills wrote limits and coverages into it). A tab that was
// bound and goes out to the start page does not bind again on coming back to /quote (a session
// that expired, an agent's own navigation): it waits for the agent's Fill or the claim. The one
// exception is the start's own arrival: the quote opens, GEICO bounces the tab off to its `/` and
// back within seconds (311 of the 325 Start Quote tabs that reached a quote, 2 to 17 s after it,
// no click between), which binds again only in `ARRIVAL_BOUNCE_MS` of the tab first binding, with
// no click of the agent's on the tab since and the same intake loaded (`quoteArrivals`), and only
// where the carrier declares it (`quoteStartBounce`: Progressive's start has no bounce). Unsure is
// not bound; all of this is in memory only, so a panel reloaded in between leaves the tab no one's.
// A tab first seen on a quote page with neither (open before the panel saw it, or before the intake
// was loaded) is no one's, and waits for the agent. Off the raters a tab keeps what it had: the agent
// may come back to the same quote. A carrier's quote page is one its layouts are taken on
// (`layoutUrl`, else `autoFillUrl`; a practice page is all quote).
// One part of the panel; sidepanel.js wires the parts together.
import { carrierForUrl } from '../../src/carriers.js';
import { productOf } from '../../src/products.js';
import * as usage from '../usage-log.js';
import { state } from './core/state.js';
import { pageOf } from './usage/watch.js';
import { store } from './core/storage.js';

const KEY = 'quoteOwners';

// The intake loaded now: its id as loadFile gave it (set with the intake itself, before the quote's
// usage session), else the session's (an intake saved before the id was kept with it).
/** @returns {string | null} */
function currentIntake() {
  if (!state.intake) return null;
  return state.intake.intakeId ?? usage.currentSession()?.intakeId ?? null;
}

// Who is told when the tabs' owners, entries or holds change (the board of the client's raters,
// renderBoard): Maps changed in place tell no view.
let onChange = () => {};
/** @param {() => void} f */
function whenQuoteTabsChange(f) { onChange = f; }

function persist() {
  const saved = { owners: Object.fromEntries(state.quoteOwners), entries: [...state.quoteEntries], portals: Object.fromEntries(state.portalTabs) };
  Promise.resolve(store.set(KEY, saved)).catch(() => {});
  onChange();
}

// What an earlier panel kept (a panel opened again or popped out): read before the panel follows any
// tab. What the panel learned meanwhile stays.
async function restoreQuoteOwners() {
  const saved = await Promise.resolve(store.get(KEY)).catch(() => null);
  for (const [tabId, intakeId] of Object.entries(saved?.owners ?? {})) {
    const id = Number(tabId);
    if (Number.isInteger(id) && typeof intakeId === 'string' && !state.quoteOwners.has(id) && !state.quoteEntries.has(id)) state.quoteOwners.set(id, intakeId);
  }
  for (const id of saved?.entries ?? []) {
    if (Number.isInteger(id) && !state.quoteOwners.has(id)) state.quoteEntries.add(id);
  }
  // The tabs a rater's logo or Open all raters opened stay held for the browser session (the maintainer,
  // 2026-12-10: a panel reloaded or popped out forgot the hold, and AmWINS' Commercial Lines is where
  // a fill opens an application). portalHold lets one go as before, once it reaches another page.
  for (const [tabId, place] of Object.entries(saved?.portals ?? {})) {
    const id = Number(tabId);
    if (Number.isInteger(id) && typeof place === 'string' && !state.portalTabs.has(id)) state.portalTabs.set(id, place);
  }
}

// Whether the address is one of a carrier's quote pages (null: not a rater's).
/** @param {string | undefined} url @returns {boolean | null} */
function quotePage(url) {
  const product = state.intake ? productOf(state.intake.record) : null;
  const carrier = url ? carrierForUrl(url, { product }) : null;
  if (!carrier) return null;
  const pages = carrier.layoutUrl ?? carrier.autoFillUrl;
  return !pages || pages.test(url);
}

// How long after the agent's click on the start button a tab it opened may be created (GEICO's new
// tab showed its first page 1 s after the click, 8 s at most; usage events, 2026-10 to 12), and how
// long a click on the tab itself may wait for the tab to go into the quote.
const NEW_TAB_WITHIN_MS = 20_000;
const IN_PLACE_WITHIN_MS = 300_000;
// How long after a started tab first binds on a quote its bounce through the start page and back is
// still the start's own arrival: the bounces took 2 to 17.5 s (usage events, 2026-10 to 12; max
// 11 s out of the quote and back), so this is about twice the longest seen.
const ARRIVAL_BOUNCE_MS = 30_000;

// A button the agent clicked on a tab (the recorder's agent_click; text as the page shows it, `url`
// the tab's address, which says whose start button it is). Not knowing is not the start button.
/** @param {number | undefined} tabId @param {string} text @param {string | undefined} [url] */
function noteQuoteClick(tabId, text, url) {
  if (!Number.isInteger(tabId)) return;
  const product = state.intake ? productOf(state.intake.record) : null;
  const start = (url ? carrierForUrl(url, { product }) : null)?.quoteStartClick;
  const clicked = String(text ?? '');
  state.quoteClicks.set(tabId, { text: clicked, at: Date.now(), start: !!start && start.test(clicked), intakeId: currentIntake() });
  // The agent's own click on the tab ends what the start's click showed of it: it may open another
  // quote in place (a listed quote's row or number), before the tab reaches a quote or in the
  // bounce after its first. A start click that goes into the quote in place is read from `quoteClicks`.
  state.quoteStarts.delete(tabId);
  state.quoteArrivals.delete(tabId);
}

// Whether the quote this tab just reached was started with the intake loaded. Where the carrier
// names no start button, reaching the quote from its start page is evidence enough. Where it does,
// the tab was opened by the agent's click on it with this intake loaded (`quoteStarts`), or the
// agent's last click on the tab itself was that button (used up here: one click starts one quote),
// or it is the bounce of the start's own arrival (`quoteArrivals`, used up too). Another intake
// loaded since: not this one's.
/** @param {number} tabId @param {string} url the quote page reached @param {string} intakeId */
function quoteStarted(tabId, url, intakeId) {
  const product = state.intake ? productOf(state.intake.record) : null;
  const carrier = carrierForUrl(url, { product });
  if (!carrier?.quoteStartClick) return true;
  const opened = state.quoteStarts.get(tabId);
  const arrival = state.quoteArrivals.get(tabId);
  state.quoteStarts.delete(tabId);
  state.quoteArrivals.delete(tabId);
  const click = state.quoteClicks.get(tabId);
  const inPlace = !!click?.start && click.intakeId === intakeId && Date.now() - click.at <= IN_PLACE_WITHIN_MS;
  if (inPlace) state.quoteClicks.delete(tabId);
  const bounced = arrival?.intakeId === intakeId && Date.now() - arrival.at <= ARRIVAL_BOUNCE_MS;
  if (opened !== intakeId && !inPlace && !bounced) return false;
  if (!bounced && carrier.quoteStartBounce) state.quoteArrivals.set(tabId, { intakeId, at: Date.now() });
  return true;
}

// A new tab's first address came: the agent's last click on the tab that opened it, at most 20 s
// ago, was the carrier's start button, so the tab starts a quote with the intake loaded at that
// click (used up: one click, one tab; the intake is kept with the tab until it reaches a quote).
/** @param {number} tabId */
function claimStart(tabId) {
  const opener = state.quoteOpeners.get(tabId);
  if (opener === undefined) return;
  state.quoteOpeners.delete(tabId);
  const click = state.quoteClicks.get(opener);
  if (!click?.start || Date.now() - click.at > NEW_TAB_WITHIN_MS) return;
  state.quoteClicks.delete(opener);
  if (click.intakeId) state.quoteStarts.set(tabId, click.intakeId);
}

// Where a tab is, for the board of the client's raters (`state.tabUrls`): kept for every tab, as one
// may become this client's later; the board drawn again when it lists the tab.
/** @param {number | undefined} tabId @param {string | undefined} url */
function noteTabUrl(tabId, url) {
  if (!Number.isInteger(tabId) || !url || state.tabUrls.get(tabId) === url) return;
  state.tabUrls.set(tabId, url);
  if (state.quoteOwners.has(tabId) || state.portalTabs.has(tabId) || state.quoteEntries.has(tabId)) onChange();
}

// A direct switch between application IDs never visits the carrier portal.
// The page name used for reports folds these IDs into the same route.
/** @param {string | undefined} previous @param {string | undefined} url */
function changedApplication(previous, url) {
  if (!previous || !url || previous === url) return false;
  const page = pageOf(url);
  if (!page?.includes('/:id') || pageOf(previous) !== page) return false;
  const route = (address) => {
    const u = new URL(address);
    return u.origin + u.pathname + (u.hash.startsWith('#/') ? u.hash.split('?')[0] : '');
  };
  return route(previous) !== route(url);
}

// A tab's address, as Chrome says it (tabs.onUpdated) or as the panel finds the tab (refreshTab).
/** @param {number | undefined} tabId @param {string | undefined} url */
function noteQuoteTab(tabId, url) {
  if (!Number.isInteger(tabId) || !url) return;
  const previous = state.tabUrls.get(tabId);
  noteTabUrl(tabId, url);
  claimStart(tabId);
  const quote = quotePage(url);
  if (quote == null) return;
  if (!quote) {
    // On the carrier's pages outside a quote: the next quote here starts with the intake then loaded.
    state.quoteTabs.delete(tabId);
    if (state.quoteEntries.has(tabId) && !state.quoteOwners.has(tabId)) return;
    state.quoteOwners.delete(tabId);
    state.quoteEntries.add(tabId);
    persist();
    return;
  }
  if (state.quoteOwners.has(tabId) && changedApplication(previous, url)) {
    state.quoteOwners.delete(tabId);
    state.quoteArrivals.delete(tabId);
    persist();
  }
  state.quoteTabs.add(tabId);
  // Not entering a quote: what a start click showed of the tab is no one's evidence any more, and is
  // never kept for a later arrival.
  if (!state.quoteEntries.has(tabId)) { state.quoteStarts.delete(tabId); return; }
  // Into a quote from there: it was started with the intake loaded now (none: no one's).
  state.quoteEntries.delete(tabId);
  const intakeId = currentIntake();
  if (intakeId && quoteStarted(tabId, url, intakeId)) state.quoteOwners.set(tabId, intakeId);
  persist();
}

// A tab opened while the panel is open (tabs.onCreated). One a quote tab opened shares its quote's
// owner (a print or proposal page of the same quote); one opened from the carrier's pages outside a
// quote (Progressive's home opens the quote in a new tab), or a new tab on no quote page yet, starts
// its quote with the intake loaded when it gets there. A tab opened on a quote page by itself (a
// closed tab restored) is no one's.
/** @param {{ id?: number, openerTabId?: number, url?: string, pendingUrl?: string } | undefined} tab */
function noteNewTab(tab) {
  const id = tab?.id;
  noteTabUrl(id, tab?.pendingUrl || tab?.url);
  if (!Number.isInteger(id) || state.quoteOwners.has(id) || state.quoteEntries.has(id)) return;
  const opener = tab.openerTabId;
  // Whether the agent's click on the start button opened it is told when its first address comes
  // (claimStart), which may be after the click's message reaches the panel.
  if (opener !== undefined) state.quoteOpeners.set(id, opener);
  // Only a tab seen on a quote page passes its quote's owner on: a start page's tab is no quote's,
  // whatever a fill there bound it to, and a tab the panel has not seen since it was opened (a panel
  // reloaded: the owners come back from storage, where it was) is not known to be on one.
  const owner = opener === undefined || !state.quoteTabs.has(opener) ? undefined : state.quoteOwners.get(opener);
  if (owner) state.quoteOwners.set(id, owner);
  else if (opener !== undefined && state.quoteEntries.has(opener)) state.quoteEntries.add(id);
  else if (!quotePage(tab.pendingUrl || tab.url)) state.quoteEntries.add(id);
  else return;
  persist();
}

// Another intake is about to be loaded: a tab still waiting to enter a quote that is on a quote page
// already (it moved while the panel was closed) entered it before this intake: no one's.
/** @param {(id: number) => Promise<string | undefined>} urlOf  the tab's address now */
async function settleQuoteEntries(urlOf) {
  let changed = false;
  for (const id of [...state.quoteEntries]) {
    const url = await urlOf(id).catch(() => undefined);
    if (url === undefined || quotePage(url)) { state.quoteEntries.delete(id); changed = true; }
  }
  if (changed) persist();
}

// A fill with this intake went through on the tab (the agent's, or an automatic one on a tab that is
// already this intake's), or the agent said the tab's quote is this client's. A fill on a start page
// outside a quote (GEICO's gateway, which fills as it draws) binds nothing: the tab stays waiting for
// the next quote, and what it opens or goes into is judged when it gets there.
/** @param {number} tabId @param {string | null} [intakeId] @param {string} [fillUrl] */
function bindQuoteTab(tabId, intakeId = currentIntake(), fillUrl) {
  if (!Number.isInteger(tabId) || !intakeId || state.quoteOwners.get(tabId) === intakeId) return;
  if (tabId === state.tab?.id && quotePage(state.tab?.url) === false) return;
  if (changedApplication(fillUrl, state.tabUrls.get(tabId))) return;
  state.quoteOwners.set(tabId, intakeId);
  state.quoteEntries.delete(tabId);
  persist();
}

/** @param {number} tabId */
function forgetQuoteTab(tabId) {
  state.quoteClicks.delete(tabId);
  state.quoteOpeners.delete(tabId);
  state.quoteStarts.delete(tabId);
  state.quoteArrivals.delete(tabId);
  state.quoteTabs.delete(tabId);
  state.tabUrls.delete(tabId);
  const held = state.portalTabs.delete(tabId);
  const owned = state.quoteOwners.delete(tabId);
  const entering = state.quoteEntries.delete(tabId);
  if (owned || entering || held) persist();
}

// The tab's quote wasn't started with the intake loaded: { owner (null: no one's), intakeId }, or
// null. Only on a carrier's quote page (the tab in front's address; another tab's is taken as one).
/** @param {number | undefined} [tabId] @returns {{ owner: string | null, intakeId: string } | null} */
function quoteOwnerIssue(tabId = state.tab?.id) {
  const intakeId = currentIntake();
  if (!Number.isInteger(tabId) || !intakeId) return null;
  if (tabId === state.tab?.id && !quotePage(state.tab?.url)) return null;
  const owner = state.quoteOwners.get(tabId) ?? null;
  return owner === intakeId ? null : { owner, intakeId };
}

// A rater's logo on the "open a rater" card opens its agent home page in a new tab (the carrier's
// `display.portalUrl`): a page the agent asked to see, not a fill. AmWINS' is Commercial Lines, where
// a fill picks the risk state and opens a new application, so nothing fills on that tab by itself
// (automatic fills: fillPage's `auto`, autoFill, scheduleAutoFill) until it reaches a quote page
// other than the one opened (the agent opened the application themselves), or the agent fills it
// (fillPage, not automatic). A sign-in on the way there keeps it held. Kept for the browser session
// (persist). `active`: the tab comes to the front (a logo), or opens behind (Open all raters).
/** @param {string} url */
const placeOf = (url) => {
  try { const u = new URL(url); return `${u.host}${u.pathname}`.toLowerCase().replace(/\/$/, ''); } catch { return null; }
};
/** @param {string} url */
async function openPortal(url, { active = true } = {}) {
  if (!url) return;
  const tab = await chrome.tabs.create({ url, active });
  const place = placeOf(url);
  if (Number.isInteger(tab?.id) && place) { state.portalTabs.set(tab.id, place); persist(); }
}

// Open all raters: each rater of the intake's product with no tab for this client yet (the board's
// `toOpen`) gets its agent home page in a tab behind this one, held as a logo's is. Only the pages
// the agent would open themselves: no click, no sign-in, no quote started. A tab binds to the
// client only by the ownership rules above, once the agent starts its quote. One at a time, so the
// tabs keep the raters' order.
/** @param {readonly { display?: { portalUrl?: string } }[]} raters */
async function openAllRaters(raters) {
  for (const r of raters) if (r.display?.portalUrl) await openPortal(r.display.portalUrl, { active: false });
}
// Whether automatic fills wait on the tab (the tab in front's address; another tab's stays held).
/** @param {number | undefined} [tabId] */
function portalHold(tabId = state.tab?.id) {
  const opened = state.portalTabs.get(tabId);
  if (opened === undefined) return false;
  const url = tabId === state.tab?.id ? state.tab?.url : null;
  if (url && quotePage(url) && placeOf(url) !== opened) { state.portalTabs.delete(tabId); persist(); return false; }
  return true;
}
// The agent's own fill on the tab: it is theirs to fill from then on.
/** @param {number | undefined} tabId */
function releasePortal(tabId) { if (state.portalTabs.delete(tabId)) persist(); }

export { bindQuoteTab, forgetQuoteTab, noteNewTab, noteQuoteClick, noteQuoteTab, noteTabUrl, openAllRaters, openPortal, portalHold, quoteOwnerIssue, releasePortal, restoreQuoteOwners, settleQuoteEntries, whenQuoteTabsChange };
