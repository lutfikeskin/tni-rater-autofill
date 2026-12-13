// @ts-check
// Carrier page adapter (__raterAdapter), page identity, lifecycle, AJAX/request monitoring, and settling.

import { oneLine, sleep } from './text.js';
import { RATES_STALE } from '../rates.js';
import { readPremium } from '../premium.js';
import { kitTrace, isTracing } from './trace.js';

/** @import { PageAdapter, PageAdapterKit, PageAdapterShared } from '../../types.js' */

/**
 * A page without an adapter is plain HTML: every hook has its default here.
 * @type {PageAdapter & PageAdapterShared}
 */
export const NO_ADAPTER = {
  widget: () => null,
  radioGroup: () => null,
  groupKey: () => null,
  choices: () => null,
  label: () => null,
  optionText: () => '',
  question: () => null,
  row: () => null,
  rowIds: () => null,
  required: () => false,
  value: (widget, el) => /** @type {any} */ (el)?.value ?? null,
  shown: () => null,
  holds: () => false,
  invalid: () => false,
  groupOf: () => null,
  setText: () => {},
  changed: () => {},
  apply: async () => ({ ok: false, code: 'widget.unsupported', reason: 'no page adapter for this widget' }),
  reselect: () => {},
  highlight: () => null,
  typeName: () => null,
  busy: () => false,
  selectors: {},
  changeAttributes: [],
  page: () => null,
  rearm: () => [],
  serverBacked: () => false,
  onRequest: () => {},
  offRequest: () => {},
  listOwner: () => null,
  order: (controls) => controls,
  components: null,
  settleMaxMs: () => null,
};

let adapterSource = null;
/** @type {PageAdapter & PageAdapterShared} */
let adapterNow = NO_ADAPTER;

/** @type {PageAdapterKit} */
let adapterHooks = {
  oneLine,
  sleep: (ms) => pause(ms),
  halted: () => waitsStopped(),
  interrupted: () => ({ ok: false, code: 'fill.interrupted', reason: INTERRUPTED }),
  matchOption: () => null,
  noMatch: () => ({ ok: false, code: 'option.no-match', reason: 'no match' }),
  textFor: () => '',
  hasOptions: () => false,
  labelFor: () => null,
};

/**
 * Updates the helper hooks passed to the adapter's create() function.
 * @param {Partial<PageAdapterKit>} hooks
 */
export function setAdapterHooks(hooks) {
  Object.assign(adapterHooks, hooks);
  adapterSource = null; // force re-creation with new hooks
}

/**
 * Returns the active carrier page adapter, re-created if globalThis.__raterAdapter has changed.
 * @returns {PageAdapter & PageAdapterShared}
 */
export function adapter() {
  const source = globalThis.__raterAdapter ?? null;
  if (source !== adapterSource) {
    adapterSource = source;
    adapterNow = {
      ...NO_ADAPTER,
      ...(source?.shared ?? {}),
      ...(source?.create?.(adapterHooks) ?? {}),
    };
  }
  return adapterNow;
}

/**
 * A selector list with the carrier's own selectors for one role added.
 * @param {string} base
 * @param {string} role
 * @returns {string}
 */
export const withAdapter = (base, role) => [base, ...(adapter().selectors?.[role] ?? [])].filter(Boolean).join(', ');

/**
 * The nearest of the carrier's own elements for one role around el, or null.
 * @param {Element | null} el
 * @param {string} role
 * @returns {Element | null}
 */
export const closestOwn = (el, role) => {
  const own = adapter().selectors?.[role] ?? [];
  return own.length ? el?.closest?.(own.join(', ')) ?? null : null;
};

/**
 * The field's name in the carrier's data model, as its adapter names it.
 * @param {Element} el
 * @returns {string | null}
 */
export const fieldRef = (el) => globalThis.__raterFieldKey?.ref?.(el) ?? null;

/**
 * GEICO's data-model name of a field: Id_GiveYear_81515 is GiveYear, whatever its render number.
 * @param {Element} el
 * @returns {string | null}
 */
export const dataName = (el) => globalThis.__raterFieldKey?.dataName?.(el) ?? null;

/**
 * The page is waiting on its server or re-drawing after an answer.
 * @returns {boolean}
 */
export function pageBusy() {
  const a = adapter();
  if (a.busy()) return true;
  // A loading mask or message on screen, or one of the carrier's own.
  return [...document.querySelectorAll(withAdapter('[class*="loading-mask"], [class*="LoadingMessage"]', 'busy'))]
    .some((m) => /** @type {HTMLElement} */ (m).getClientRects().length && getComputedStyle(m).visibility !== 'hidden');
}

const UNDEFINED_MS = 3000;
const undefinedSince = new WeakMap();
let componentPrefix = null;

export const setComponentPrefix = (prefix) => { componentPrefix = prefix; };

/**
 * Checks whether custom carrier web-components are still undefined.
 * @param {boolean} [onlyLook] Look without starting a component's 3 s (a recording's look).
 * @returns {boolean}
 */
export function partsUndefined(onlyLook = false) {
  if (!componentPrefix) return false;
  let parts;
  try {
    parts = [...document.querySelectorAll(':not(:defined)')].filter((el) => el.localName.startsWith(componentPrefix));
  } catch {
    return false;
  }
  const now = Date.now();
  let waiting = false;
  for (const el of parts) {
    if (!undefinedSince.has(el)) {
      if (onlyLook) { waiting = true; continue; }
      undefinedSince.set(el, now);
    }
    if (now - undefinedSince.get(el) < UNDEFINED_MS) waiting = true;
  }
  return waiting;
}

/** @type {PerformanceObserver | false | null} */
let requestWatch = null;
/** @type {Array<{ start: number, end: number, poll: boolean }>} */
export const recentRequests = [];
/** Whether this frame sees its requests (watchRequests started and the browser has PerformanceObserver). */
export const watchingRequests = () => !!requestWatch;
const lastRequestEnd = () => recentRequests.reduce((m, r) => (r.poll ? m : Math.max(m, r.end)), -Infinity);

const POLL_SLACK_MS = 40;
/** @type {Map<string, { starts: number[], period: number | null }>} */
const beats = new Map();
/** @type {WeakSet<PerformanceEntry>} */
const seenEntries = new WeakSet();

/**
 * Determines whether requests at an address represent a periodic background poll heartbeat.
 * Note: callers key `address` without its query string and this check has no upper bound on
 * `start - prev`, so a future `serverBacked` page that polls the same pathname Continue posts to
 * while staying on `startPage` would need this revisited (safe on Progressive today: no heartbeat
 * on `/Express/Default.aspx`, and an accepted Continue changes `pageName`).
 * @param {string} address
 * @param {number} start
 * @returns {boolean}
 */
export function isBeat(address, start) {
  const b = beats.get(address) ?? { starts: [], period: null };
  beats.set(address, b);
  const prev = b.starts.at(-1);
  b.starts = [...b.starts, start].slice(-4);
  if (b.period != null) return prev != null && start - prev >= b.period * 0.75;
  const gaps = b.starts.slice(1).map((s, i) => s - b.starts[i]);
  if (gaps.length < 3 || gaps[0] < 1500 || gaps.some((g) => Math.abs(g - gaps[0]) > POLL_SLACK_MS)) return false;
  b.period = (gaps[0] + gaps[1] + gaps[2]) / 3;
  return true;
}

export const perfNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** @param {PerformanceEntry} e */
function isOwnRequest(e) {
  const res = /** @type {PerformanceResourceTiming} */ (e);
  return (res.initiatorType === 'fetch' || res.initiatorType === 'xmlhttprequest')
    && String(res.name).startsWith(`${location.origin}/`);
}

/**
 * Read-only beat check for undelivered entries in the synchronous resource-buffer fallback (does
 * not mutate `beats`): only called for entries not yet in `seenEntries`, matching an undelivered
 * beat on a known polling address while still letting a non-beat request between beats count.
 * @param {string} address
 * @param {number} start
 * @returns {boolean}
 */
function isKnownBeat(address, start) {
  const b = beats.get(address);
  if (b?.period == null) return false;
  let prev = null;
  for (let i = b.starts.length - 1; i >= 0; i--) {
    if (b.starts[i] < start) { prev = b.starts[i]; break; }
  }
  return prev != null && start - prev >= b.period * 0.75;
}

/**
 * Records same-origin fetch/XHR entries into `recentRequests`, classifying periodic heartbeats.
 * Shared by the PerformanceObserver callback and synchronous `takeRecords()` draining.
 * @param {PerformanceEntryList | PerformanceEntry[]} entries
 */
function recordRequests(entries) {
  for (const e of entries) {
    if (!isOwnRequest(e) || seenEntries.has(e)) continue;
    seenEntries.add(e);
    const res = /** @type {PerformanceResourceTiming} */ (e);
    const start = res.startTime ?? res.responseEnd;
    recentRequests.push({ start, end: res.responseEnd, poll: isBeat(String(res.name).split(/[?#]/)[0], start) });
    if (recentRequests.length > 200) recentRequests.shift();
  }
}

/**
 * Whether this frame completed a non-poll same-origin fetch or XHR started at or after `since`
 * (`performance.now()` ms): drains `PerformanceObserver.takeRecords()` first (works even after a
 * long-lived document fills Chromium's 250-entry resource buffer), then falls back to
 * `performance.getEntriesByType('resource')` only for entries not already classified by
 * `recordRequests()` (`seenEntries`).
 * @param {number} since
 * @returns {boolean}
 */
export function requestSentSince(since) {
  if (requestWatch && typeof requestWatch.takeRecords === 'function') {
    try { recordRequests(requestWatch.takeRecords()); } catch { /* ignore */ }
  }
  if (recentRequests.some((r) => !r.poll && r.start >= since)) return true;
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') return false;
  try {
    return performance.getEntriesByType('resource').some((e) => {
      if (seenEntries.has(e) || !isOwnRequest(e)) return false;
      const res = /** @type {PerformanceResourceTiming} */ (e);
      const start = res.startTime ?? res.responseEnd;
      return start >= since && !isKnownBeat(String(res.name).split(/[?#]/)[0], start);
    });
  } catch {
    return false;
  }
}

/**
 * Starts observing this frame's network requests.
 */
export function watchRequests() {
  if (retired || requestWatch !== null) return;
  try {
    requestWatch = new PerformanceObserver((list) => recordRequests(list.getEntries()));
    requestWatch.observe({ type: 'resource', buffered: true });
  } catch {
    requestWatch = false;
  }
}

const REQUESTS_MS = 30000;

// The running fill stopped (the agent's Stop, or their edit): every kit wait ends at its next wake,
// 60 ms at most, and nothing more is written or clicked. cursor.js says which fill runs
// (stopWaitsWhen); with none running, nothing stops a wait.
let stopWaits = () => false;
/** @param {() => boolean} stopped */
export function stopWaitsWhen(stopped) { stopWaits = stopped; }
export const waitsStopped = () => retired || !!stopWaits();
// What an answer the fill stopped during comes back with.
export const INTERRUPTED = 'the agent interrupted filling';
const WAKE_MS = 60;

/**
 * A sleep that ends early once the running fill stops (waitsStopped): for the kit's polling loops,
 * which check the stop before they write anything.
 * @param {number} ms
 * @returns {Promise<void>}
 */
export async function pause(ms) {
  for (const end = Date.now() + ms; Date.now() < end && !waitsStopped();) await sleep(Math.max(1, Math.min(WAKE_MS, end - Date.now())));
}

// The waits of the fill under way, by what they were for (audit 2026-11-07, REC-09): for each
// `why`, how many (`n`), their ms (`ms`), how many ran to their limit (`limit`) and their slack
// (`slack`: the ms after the last change, busy page, undefined component or request each saw; none
// for a wait at its limit or stopped). Counts and ms only, nothing of the page. null: no fill is
// tallying (tallyWaits, pagekit's tracedFill).
/** @type {Record<string, { n: number, ms: number, limit: number, slack: number }> | null} */
let waitTally = null;
const WAIT_KINDS = 12;

/** Starts the fill's tally of its waits. */
export function tallyWaits() {
  waitTally = {};
}

/**
 * Ends the fill's tally: its waits by what they were for, or null when there were none.
 * @returns {Record<string, { n: number, ms: number, limit: number, slack: number }> | null}
 */
export function waitsTallied() {
  const t = waitTally;
  waitTally = null;
  return t && Object.keys(t).length ? t : null;
}

// The page's quiet across waits (speed review, 2026-11-09): a wait's observer goes on watching
// after it ends, until the next wait takes over from it, so a wait asked with `since` counts its
// quiet from the page's last change, the kit's own last write or press (noteOwnAction), or the end
// of the page's last request, whichever was latest, not from its own start. A wait right after one
// that ended quiet then doesn't pay its whole window again for a page that has done nothing since.
// The windows themselves are unchanged. Without a watch over this document's body (the first wait,
// or a body the page replaced), it counts from its start, as every wait did before.
/** @type {{ mo: MutationObserver, body: HTMLElement, at: () => number } | null} */
let watching = null;
let retired = false;
export const isRetired = () => retired;

/** Release this build's frame-wide observers. Active waits release their own in finally. */
export function retireAdapter() {
  retired = true;
  watching?.mo.disconnect();
  watching = null;
  if (requestWatch) requestWatch.disconnect();
  requestWatch = null;
}

let ownActionAt = 0;
/** The kit wrote an answer or pressed a button: a wait asked with `since` counts from now at the earliest. */
export function noteOwnAction() {
  ownActionAt = Date.now();
}
function quietFrom(now) {
  const prior = watching;
  if (!prior || prior.body !== document.body) return now;
  if (prior.mo.takeRecords?.().length) return now;
  const requestEnd = Number.isFinite(lastRequestEnd()) ? now - (perfNow() - lastRequestEnd()) : 0;
  return Math.min(now, Math.max(prior.at(), ownActionAt, requestEnd));
}

/**
 * Wait until the page stops changing: not busy, every component it draws defined, and no new
 * nodes for quietMs. A stopped fill (`abort`, waitsStopped unless given) ends the wait at its next
 * wake, unsettled; `abort: null` only where the wait holds a request the page is still answering.
 * `since`: its quiet counts from the page's last change seen before it began (quietFrom), for a
 * wait with nothing pressed or written since the wait before it but what noteOwnAction stamps.
 * @param {{ quietMs?: number, maxMs?: number, requests?: (() => boolean) | null, why?: string | null, abort?: (() => boolean) | null, since?: boolean }} [options]
 * @returns {Promise<boolean>}
 */
export async function settle({ quietMs = 250, maxMs = 15000, requests = null, why = null, abort = waitsStopped, since = false } = {}) {
  if (retired && abort) return false;
  const floor = adapter().settleMaxMs?.(why);
  if (typeof floor === 'number' && Number.isFinite(floor) && floor > maxMs) maxMs = floor;
  const start = Date.now();
  let last = since ? quietFrom(start) : start;
  watching?.mo.disconnect();
  watching = null;
  const mo = new MutationObserver(() => { last = Date.now(); });
  const body = document.body;
  mo.observe(body, { subtree: true, childList: true, attributes: true, attributeFilter: ['checked', ...adapter().changeAttributes] });
  // While a recording runs, the wait says what it saw itself (REC-02, 2026-11-07): the trace sees
  // only the page's child lists, not the attributes this one watches (a radio's `checked`, GEICO's
  // `active-index`) nor a busy page or an undefined component. `lastChange`: its last change seen;
  // `lastHeld`: the last moment it saw the page busy or a component undefined, or the end of the
  // last request it waited after; each its start when it saw none. The look starts no component's
  // 3 s, so a recorded fill waits as long as one not recorded.
  let lastHeld = start;
  // The last wake the wait was quiet for long enough but still held (busy, a component undefined,
  // a request): its tally's slack starts there, with no look beyond the wait's own.
  let heldAt = start;
  const told = (ended, more = {}) => {
    const ms = Date.now() - start;
    // Always, for the fill's timeline (ENG-07); what held it as it went, only for a recording.
    kitTrace('wait', { why, quietMs, maxMs, requests: !!requests, start, ms, ended, ...(isTracing() ? { lastChange: Math.max(last, start), lastHeld } : {}), ...more });
    if (waitTally) {
      const kind = typeof why === 'string' && /^[a-z-]{1,20}$/.test(why) ? why : 'other';
      const t = waitTally[kind] ?? (Object.keys(waitTally).length < WAIT_KINDS ? (waitTally[kind] = { n: 0, ms: 0, limit: 0, slack: 0 }) : null);
      if (t) {
        t.n++;
        t.ms += Math.round(ms);
        if (ended === 'limit') t.limit++;
        if (ended === 'quiet') t.slack += Math.max(0, Math.round(start + ms - Math.max(last, start, heldAt, lastHeld)));
      }
    }
  };
  const requested = () => !!requestWatch && !!requests?.() && Date.now() - start < REQUESTS_MS && perfNow() - lastRequestEnd() < quietMs;
  const held = (now) => {
    if (pageBusy() || partsUndefined(true)) lastHeld = now;
    else if (requested()) lastHeld = Math.max(lastHeld, now - (perfNow() - lastRequestEnd()));
  };
  try {
    for (let now = Date.now(); now - start < maxMs; now = Date.now()) {
      if (abort?.()) { told('stopped'); return false; }
      if (mo.takeRecords?.().length) last = now;
      if (isTracing()) held(now);
      const quietFor = now - last;
      if (quietFor >= quietMs) {
        if (!pageBusy() && !partsUndefined() && !requested()) { told('quiet'); return true; }
        heldAt = now;
      }
      await sleep(Math.max(1, Math.min(quietFor < quietMs ? quietMs - quietFor : WAKE_MS, abort ? WAKE_MS : Infinity, maxMs - (now - start))));
    }
    if (abort?.()) { told('stopped'); return false; }
    const settled = !pageBusy() && Date.now() - last >= quietMs;
    if (isTracing()) held(Date.now());
    told('limit', { settled, held: { busy: pageBusy(), changing: Date.now() - last < quietMs, requests: requested() } });
    return settled;
  } finally {
    // Still watching, for the next wait (quietFrom); a wait begun meanwhile took over and stopped it.
    if (!retired && watching === null) watching = { mo, body, at: () => last };
    else mo.disconnect();
  }
}

/**
 * Normalizes a URL location to a canonical page path or adapter name.
 * @param {Location | URL} loc
 * @returns {string}
 */
export const pageAt = (loc) => (adapter().page(/** @type {Location} */ (loc)) || (loc.pathname + ((loc.hash ?? '').startsWith('#/') ? loc.hash.slice(1).split('?')[0] : '')).replace(/\/(?:[0-9a-f]{8}-[0-9a-f-]{27,}|\d{3,})(?=\/|$)/gi, '/:id')).replace(/-Reload$/, '');

/**
 * Returns the current canonical page name.
 * @returns {string}
 */
export const currentPage = () => pageAt(location);

/**
 * The page says its rates are out of date.
 * @returns {boolean}
 */
export function ratesStale() {
  return RATES_STALE.test(document.body.innerText ?? '');
}

/**
 * Checks whether the page displays a ready, current premium.
 * @returns {boolean}
 */
export function premiumReady() {
  return !pageBusy() && readPremium(document.body.innerText ?? '') !== null;
}

