// Retain and restore the tab’s completed fill reports.
import { firstUnits, state } from './state.js';
import * as usage from '../../usage-log.js';
import { persistFailed } from './recovery.js';
import { store } from './storage.js';
import { planFor } from '../plan-for.js';
import { liveFrames, liveItems, refreshAnswers, renderReport } from '../fill.js';
import { answerItems, currentReportKey, reviewItems } from '../report-model.js';

// The reports of a quote tab's pages, kept for the browser session (`store`, storage.session: gone
// when the browser closes), so the panel opened again shows what it showed (W43-39, 2026-10-22:
// opened again three times on one quote, it came back empty each time). Each is kept as the fill
// results it was made from (`REPORT_PARTS` of each frame), the last REPORTS_KEPT per tab and intake
// within about REPORTS_BYTES (the store's 10 MB also holds the intake and its PDF), and made again from them when the panel opens on that tab, marked as from its fill's time
// (`restoredAt`). The answers of the one in front are read back from the page (refreshAnswers).
const REPORTS_PREFIX = 'reports:';
const REPORTS_KEPT = 30;
const REPORTS_BYTES = 512 * 1024;
const REPORT_PARTS = ['fields', 'filled', 'kept', 'failed', 'noData', 'leftRequired', 'unknown', 'checks', 'actions', 'blocked', 'skipped',
  'halted', 'reason', 'stepUnread', 'stepKey', 'notDrawn', 'advanced', 'advanceDue', 'unlisted', 'held', 'covered', 'coveredHelpers', 'renamed', 'pageChanged'];
const reportsRestored = new Set();
let reportsQueue = Promise.resolve();
function keepReport(tabId, saved) {
  const scope = usage.currentSession()?.intakeId;
  if (!scope || !Number.isInteger(tabId)) return;
  const frames = saved.frames.map((f) => Object.fromEntries(REPORT_PARTS.filter((k) => f[k] !== undefined).map((k) => [k, f[k]])));
  reportsQueue = reportsQueue.then(async () => {
    const was = await store.get(`${REPORTS_PREFIX}${tabId}`);
    const entries = [...(was?.scope === scope && Array.isArray(was.entries) ? was.entries : []).filter((e) => e.key !== saved.key), { ...saved, frames }].slice(-REPORTS_KEPT);
    // The oldest go first; the newest stays.
    let size = entries.reduce((n, e) => n + JSON.stringify(e).length, 0);
    while (entries.length > 1 && size > REPORTS_BYTES) size -= JSON.stringify(entries.shift()).length;
    await store.set(`${REPORTS_PREFIX}${tabId}`, { scope, entries });
  }).catch((err) => persistFailed("save this page's report", err));
}
// Forgets kept reports as dropReports forgets shown ones (`drop` gets each with its tabId): a new
// or cleared client, a closed tab, one page's.
function forgetKeptReports(drop) {
  reportsQueue = reportsQueue.then(async () => {
    for (const k of (await store.keys()).filter((key) => key.startsWith(REPORTS_PREFIX))) {
      const was = await store.get(k);
      const tabId = Number(k.slice(REPORTS_PREFIX.length));
      const entries = (Array.isArray(was?.entries) ? was.entries : []).filter((e) => !drop({ ...e, tabId }));
      await (entries.length ? store.set(k, { ...was, entries }) : store.remove(k));
    }
  }).catch((err) => persistFailed("forget the pages' reports", err));
}
async function restoreReports(tabId) {
  const scope = usage.currentSession()?.intakeId;
  const done = `${scope}|${tabId}`;
  if (!scope || !Number.isInteger(tabId) || reportsRestored.has(done)) return;
  const was = await store.get(`${REPORTS_PREFIX}${tabId}`).catch(() => null);
  const carrier = state.tab?.carrier;
  // Once, and only once the tab shows a rater for this intake: one opened elsewhere first gets its
  // reports when it comes to the rater.
  if (reportsRestored.has(done) || state.tab?.id !== tabId || !carrier || !state.intake || usage.currentSession()?.intakeId !== scope) return;
  reportsRestored.add(done);
  if (was?.scope !== scope || !Array.isArray(was.entries)) return;
  // What those fills gave, the newest last: a fill since the panel opened knows its own (state.filled).
  const given = new Map();
  for (const e of was.entries) {
    if (!String(e?.key ?? '').startsWith(`${tabId}|`)) continue;
    for (const f of Array.isArray(e.frames) ? e.frames : []) for (const x of Array.isArray(f?.filled) ? f.filled : []) if (x?.key) given.set(x.key, { path: x.path ?? null, shown: x.shown ?? null });
  }
  state.givenEarlier?.set(tabId, { scope, given });
  // A report a fill made since the panel opened is newer: kept. Each keeps its key, which holds
  // its step on a one-address application (GEICO, AmWINS): the tab's step may not be known yet.
  // Each is made again as the page is now (liveFrames): the page in front's read once for all its
  // items before it shows (a question gone since never shows again), another page's with nothing
  // said of its page until it is in front (checkItems).
  const front = currentReportKey();
  for (const e of was.entries) {
    if (!e?.key || !String(e.key).startsWith(`${tabId}|`) || state.reports.has(e.key) || !Array.isArray(e.frames)) continue;
    const active = { ...firstUnits(), ...(e.active ?? {}) };
    const plan = planFor(state.intake.record, carrier, active);
    const live = e.key === front ? await liveItems(tabId, carrier, [...reviewItems(e.frames), ...answerItems(e.frames)], plan) : null;
    // A fill, another tab or another intake since the page was read: not made again here.
    if (state.reports.has(e.key) || state.tab?.id !== tabId || usage.currentSession()?.intakeId !== scope) continue;
    renderReport(liveFrames(e.frames, live), { tabId, page: e.page, carrier, active, plan, stopped: !!e.stopped, leftOut: !!e.leftOut, keptKey: e.key, restoredAt: e.at ?? Date.now(), filledBefore: e.filledBefore });
  }
  refreshAnswers();
}

export { forgetKeptReports, keepReport, restoreReports };
