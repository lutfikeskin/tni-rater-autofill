// The side panel: the current tab.
// One part of the panel; sidepanel.js wires the parts together.
import { carrierForUrl } from '../../src/carriers.js';
import { productOf } from '../../src/products.js';
import { inExtension, popped } from './env.js';
import { restoreAgentKeys, restoreDoneActions, restoreJournal, restoreReports, retireAiOrigins, state } from './core.js';
import { firstUnits } from './intake.js';
import { renderPickers } from './record.js';
import { ensureRecorder, flushPendingTextChanges, pageOf } from './usage.js';
import { issueSaid, renderSite, scheduleLayout, seedQuoteState } from './coordinator.js';
import { noteQuoteTab, noteTabUrl } from './quote-owner.js';
import { noteFollowed } from './dev-recording.js';

// ---------------------------------------------------------------------------------------------
// The current tab

// A tab finished loading or changed address. The followed tab, but also the active one: Progressive
// opens the quote in a new tab, which is still loading (no rater address yet) when it becomes
// active, so the panel kept following the old portal tab in the background.
function onTabUpdated(id, change, tab) {
  // Any tab's new address: whose quote it is (quote-owner.js), the quote's tab or not.
  if (change.url) noteQuoteTab(id, change.url);
  if ((id === state.tab?.id || tab?.active) && (change.url || change.status === 'complete')) refreshTab();
}

// The tab the panel looks at: as a side panel, the active tab of its own browser window; popped
// out, of the browser window the agent last used (the panel's own window has no quote tab).
// While the experimental tiled workspace orchestrates a specific tab (`state.workspaceTab`), the
// panel addresses that tab directly without stealing OS focus from the user.
async function tabInView() {
  if (typeof state !== 'undefined' && state?.tiledOn && Number.isInteger(state.workspaceTab)) {
    const pinned = await chrome.tabs.get(state.workspaceTab).catch(() => null);
    if (pinned) return pinned;
    state.workspaceTab = null;
  }
  if (!popped) return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  return win ? (await chrome.tabs.query({ active: true, windowId: win.id }))[0] : undefined;
}

// The panel has worked the tab it is on with this intake: a fill runs there, or one filled a page
// or clicked a button there. Its quote is under way.
function quoteUnderWay() {
  return (state.filling && state.fillingFor?.tabId === state.tab?.id) || state.autoPages.size > 0 || state.filled.size > 0 || state.doneActions.size > 0;
}

// Calls overlap (a tab switch, an address change and its load, a window's focus, each calls it):
// the latest wins. Each is numbered, and one that a later call overtook while it waited stops there,
// so a slow answer never puts the panel back on a tab no longer in front, nor runs the later steps
// twice (audit 2026-11-07, FLOW-14).
let tabRefreshes = 0;
async function refreshTab() {
  const call = ++tabRefreshes;
  // Whatever this call decides about the recorder replaces what an earlier one was waiting for.
  cancelLoadingPoll();
  const overtaken = () => call !== tabRefreshes;
  if (!inExtension) { state.tab = null; return renderSite(); }
  const tab = await tabInView();
  if (overtaken()) return;
  if (Number.isInteger(tab?.windowId)) state.browserWindow = tab.windowId;
  // The tab the agent asked to quote on (quoteHere): followed this once.
  const moveTo = state.quoteMove;
  state.quoteMove = null;
  // During a quote the agent may look at another site (email, the intake PDF): the panel stays
  // on the tab of the quote and keeps filling it in the background. So it does for another rater's
  // tab once the quote is under way (the agent opens GEICO to look something up while Progressive
  // fills): that tab is only looked at, nothing is filled there, and its "Quote <carrier> here"
  // moves the quote to it. A tab the quote tab opened is the quote moving on (Progressive's home
  // page opens the quote in a new tab), and is followed.
  const product = state.intake ? productOf(state.intake.record) : null;
  const activeIsRater = !!(tab?.url && carrierForUrl(tab.url, { product }));
  const hold = state.intake && state.tab?.carrier && tab?.id !== state.tab.id && (moveTo == null || tab?.id !== moveTo)
    && (!activeIsRater || (quoteUnderWay() && tab.openerTabId !== state.tab.id));
  if (hold) {
    const quote = await chrome.tabs.get(state.tab.id).catch(() => null);
    if (overtaken()) return;
    const carrier = quote?.url ? carrierForUrl(quote.url, { product }) : null;
    // A side panel holds the quote's tab only while it is in the panel's own window: one dragged
    // to another window is that window's side panel's to follow, and two copies working one tab
    // stop each other's fills (the maintainer, 2026-11-09, after a recording where the quote tab was
    // dragged out and back). Popped out, the panel watches every window, so it keeps holding.
    const sameWindow = popped || quote?.windowId == null || tab?.windowId == null || quote.windowId === tab.windowId;
    if (carrier && sameWindow) {
      state.tab = { id: quote.id, url: quote.url, carrier, background: true, windowId: quote.windowId };
      noteFollowed();
      showHeldNote(activeIsRater ? { id: tab.id, carrier: carrierForUrl(tab.url, { product }), windowId: tab.windowId } : null);
      renderSite();
      injectRecorder(quote.id, quote.status);
      scheduleLayout(pageOf(state.tab.url), 'arrived');
      return;
    }
  }
  showHeldNote(null);
  if (tab?.id !== state.tab?.id || pageOf(tab?.url) !== pageOf(state.tab?.url)) flushPendingTextChanges();
  if (tab?.id !== state.tab?.id) {
    // `active`: each quote tab is on its own vehicle and driver (Continue is remembered per vehicle).
    const keys = ['filled', 'labels', 'choices', 'autoPages', 'autoPaused', 'unreadRetried', 'triedAgain', 'agentKeys', 'agentPageEdits', 'doneActions', 'unitForms', 'unitShown', 'visitedPages', 'doneSteps', 'advanceRetried', 'assistPage', 'unitNamed', 'active'];
    if (state.tab?.id) state.tabSessions.set(state.tab.id, Object.fromEntries(keys.map((key) => [key, state[key]])));
    const previous = state.tabSessions.get(tab?.id);
    // A quote tab the panel has no record for starts on vehicle 1 and driver 1, never on the tab it
    // was on before (W43-37, 2026-10-22: Progressive's first driver form got the second driver's
    // details, the one last picked on GEICO). The panel's first tab after it opens keeps the
    // selection saved for that tab.
    const restored = !previous && state.activeTab === tab?.id;
    Object.assign(state, previous ?? {
      filled: new Map(), labels: new Map(), choices: new Map(), autoPages: new Set(), autoPaused: false, unreadRetried: false, triedAgain: null,
      agentKeys: new Map(), agentPageEdits: new Set(), doneActions: new Set(), unitForms: { vehicles: {}, drivers: {}, trailers: {} }, unitShown: null, visitedPages: new Set(), doneSteps: new Set(), advanceRetried: new Set(), assistPage: null,
      unitNamed: null, active: restored ? { ...(state.savedActive ?? state.active) } : firstUnits(),
    });
    if (state.intake) renderPickers();
    clearTimeout(state.autoTimer);
    state.autoDrawn = null;
    state.autoPending = false;
  }
  state.tab = tab ? { id: tab.id, url: tab.url, carrier: tab.url ? carrierForUrl(tab.url, { product }) : null, background: false, windowId: tab.windowId } : null;
  // A recording on another tab says the panel moved (REC-04), as it moves.
  noteFollowed();
  // Whose quote the tab is, as the panel finds it (one it saw go into a quote, or out of one).
  noteQuoteTab(state.tab?.id, state.tab?.url);
  await restoreAgentKeys(state.tab?.id);
  await restoreDoneActions(state.tab?.id);
  await restoreReports(state.tab?.id);
  // What the tab's fills have been through (FLOW-06): before anything fills there.
  await restoreJournal(state.tab?.id);
  if (state.tab?.carrier && !state.filling) await retireAiOrigins({ tabId: state.tab.id, tabUrl: state.tab.url, intake: state.intake, carrier: state.tab.carrier });
  // A later call draws the tab, injects the recorder and asks for the layout itself.
  if (overtaken()) return;
  renderSite();
  if (tab) injectRecorder(tab.id, tab.status);
  // A recorder already in the page (the panel was closed or reloaded, or another tab was in
  // front) doesn't announce the page again: ask for its layout, and its quote state, here.
  scheduleLayout(pageOf(state.tab?.url), 'arrived');
  if (state.tab?.carrier?.quoteState) seedQuoteState(state.tab.id, state.tab.carrier, pageOf(state.tab.url));
}

// The recorder goes into a tab that has loaded at once. Not while the top frame's document is still
// parsing: Chrome holds an injection until the documents load, so on a slow page it ran past the
// bound and was noted as a frame timeout (W51-02). A tab says 'loading' while any frame loads, though,
// and a page whose iframe never loads never says 'complete' (the case `framesReady` leaves frames out
// for). Chrome injects about 200 ms after the top frame's DOMContentLoaded whatever the iframes do,
// so while the tab says 'loading' the top frame's `document.readyState` is read every second (at
// once, never held), and the recorder goes in as soon as it is past 'loading'. The poll stops when
// the tab is no longer the followed one, no longer says 'loading' (its 'complete' update injects),
// is gone, or after LOADING_POLL_LIMIT reads; a fill injects its own.
const LOADING_POLL_MS = 1000;
const LOADING_POLL_LIMIT = 30;
const LOADING_READ_MS = 1500;
let loadingPoll = 0;
/** @type {ReturnType<typeof setTimeout> | null} */
let loadingTimer = null;

// Only one poll runs: a newer call (or this) ends the one before it, and a read of its that comes
// back late finds its number out of date and does nothing.
function cancelLoadingPoll() {
  loadingPoll += 1;
  if (loadingTimer != null) clearTimeout(loadingTimer);
  loadingTimer = null;
}

/** @param {number} tabId @param {string | undefined} status the tab's `status` */
function injectRecorder(tabId, status) {
  cancelLoadingPoll();
  if (status !== 'loading') { ensureRecorder(); return; }
  if (typeof setTimeout !== 'function' || !state.intake || !state.tab?.carrier) return;
  const poll = loadingPoll;
  const wait = (/** @type {number} */ tries) => {
    if (tries >= LOADING_POLL_LIMIT) return;
    loadingTimer = setTimeout(() => { loadingTimer = null; checkTopFrame(tabId, poll, tries + 1, wait); }, LOADING_POLL_MS);
  };
  wait(0);
}

// One look at a loading tab: still followed, still loading, and is its top frame's document past
// parsing? A read that doesn't answer, or is refused, counts as still loading: Chrome refuses one
// for a moment while a navigation commits (a frame removed, a page not yet its own), and a tab that
// never says 'complete' would get no recorder after it (LOADING_POLL_LIMIT bounds the retries). Only
// the tab itself gone (tabs.get refused) ends it.
/** @param {number} tabId @param {number} poll @param {number} tries @param {(tries: number) => void} wait */
async function checkTopFrame(tabId, poll, tries, wait) {
  const current = () => poll === loadingPoll && state.tab?.id === tabId;
  if (!current()) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || !current() || tab.status !== 'loading') return;
  // A navigation not yet committed (`pendingUrl`): the top frame still holds the page being left,
  // whose 'complete' says nothing of the next one. Asked again next time.
  if (tab.pendingUrl) { wait(tries); return; }
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const answer = await Promise.race([
    chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, injectImmediately: true, func: () => document.readyState }),
    new Promise((resolve) => { timer = setTimeout(() => resolve(null), LOADING_READ_MS); }),
  ]).catch(() => null).finally(() => clearTimeout(timer));
  if (!current()) return;
  const readyState = Array.isArray(answer) ? answer[0]?.result : 'loading';
  if (readyState === 'loading' || readyState == null) { wait(tries); return; }
  ensureRecorder();
}

// Another rater's tab in front while the panel keeps the quote tab (refreshTab): said above the
// page's answers, with the way to move the quote there and the way back. `other` is that tab
// ({ id, carrier, windowId }), or null when none is.
function showHeldNote(other) {
  state.lookingAt = other;
  if (!other) { state.cards = { ...state.cards, held: null }; return; }
  const quote = state.tab.carrier.name;
  const name = other.carrier?.name ?? 'another rater';
  const same = other.carrier?.id === state.tab.carrier.id;
  state.cards = { ...state.cards, held: issueSaid({ tone: 'info',
    title: same ? `Another ${name} tab is in front. The panel stays on this ${quote} quote.` : `${name} is in front. The panel stays on the ${quote} quote.`,
    text: `Its fills, follow-ups and Continue go on in the ${quote} tab. Nothing is filled on the tab in front.`,
    actions: [
      { label: same ? 'Quote on this tab' : `Quote ${name} here`, className: 'tinted', onClick: quoteHere },
      { label: `Back to ${quote}`, className: 'ghost', onClick: backToQuote },
    ] }) };
}

// "Quote <carrier> here": the quote moves to the rater tab in front, which the panel follows from
// now on. The quote tab keeps what it had (state.tabSessions); a fill running there finishes there.
function quoteHere() {
  if (!state.lookingAt) return;
  state.quoteMove = state.lookingAt.id;
  return refreshTab();
}

// A tab in front again, in its own window (focused when it isn't the one the agent is in). Only the
// browser's tab switch: the panel then follows it as any switch of the agent's (refreshTab), with
// the same holds on what fills by itself.
/** @param {number | undefined} id @param {number | undefined} [windowId] */
function focusTab(id, windowId) {
  if (!Number.isInteger(id)) return;
  chrome.tabs.update(id, { active: true }).catch(() => {});
  if (Number.isInteger(windowId) && windowId !== state.lookingAt?.windowId) chrome.windows.update(windowId, { focused: true }).catch(() => {});
}

// "Back to <carrier>": the quote tab in front again, in its own window.
function backToQuote() {
  focusTab(state.tab?.id, state.tab?.windowId);
}

// A row of the board of the client's raters: that tab in front, in its own window.
/** @param {number} id */
async function showTab(id) {
  const tab = await chrome.tabs.get(id).catch(() => null);
  if (!tab) return;
  if (state.tiledOn) {
    state.workspaceTab = id;
    state.quoteMove = id;
  }
  focusTab(id, tab.windowId);
  if (state.tiledOn) await refreshTab();
}

// Switches the panel to a claimed tab in the experimental tiled workspace without stealing OS focus.
/** @param {number} id */
async function focusWorkspaceTab(id) {
  if (!Number.isInteger(id)) return;
  state.workspaceTab = id;
  state.quoteMove = id;
  await refreshTab();
}

// A browser window gained focus: when the agent clicks into a normal Chrome window, clear any
// tiled-workspace pin so the panel follows that window; clicking the popup panel keeps it pinned.
/** @param {number} windowId */
async function onWindowFocusChanged(windowId) {
  if (state.tiledOn && Number.isInteger(windowId) && windowId !== chrome.windows?.WINDOW_ID_NONE) {
    const win = await chrome.windows.get(windowId).catch(() => null);
    if (win?.type === 'normal') state.workspaceTab = null;
  }
  return refreshTab();
}

// Where each tab the board may list is, for a panel opened with tabs already open (restoreQuoteOwners):
// Chrome tells only what changes from now on.
async function learnTabUrls() {
  if (!inExtension) return;
  const ids = new Set([...state.quoteOwners.keys(), ...state.portalTabs.keys(), ...state.quoteEntries]);
  for (const id of ids) {
    const tab = await chrome.tabs.get(id).catch(() => null);
    noteTabUrl(id, tab?.url || tab?.pendingUrl);
  }
}

export { focusWorkspaceTab, learnTabUrls, onTabUpdated, onWindowFocusChanged, quoteHere, refreshTab, showTab };
