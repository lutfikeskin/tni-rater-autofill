// Rebuild a tab’s saved reports with the answers still live in its current document.
import { firstUnits, state } from './state.js';
import * as usage from '../../usage-log.js';
import { reportsQueue, reportsRestored, REPORTS_PREFIX } from './report-store.js';
import { store } from './storage.js';
import { planFor } from '../plan-for.js';
import { liveFrames, liveItems, refreshAnswers, renderReport } from '../fill.js';
import { answerItems, currentReportKey, reviewItems } from '../report-model.js';

/** @param {number} tabId @returns {Promise<void>} */
async function restoreReports(tabId) {
  const scope = usage.currentSession()?.intakeId;
  // New quote retains the fingerprint but replaces the intake object.
  const intake = state.intake;
  const current = () => state.intake === intake && usage.currentSession()?.intakeId === scope && state.tab?.id === tabId;
  const done = `${scope}|${tabId}`;
  if (!intake || !scope || !Number.isInteger(tabId) || reportsRestored.has(done)) return;
  // A same-intake reset may still be deleting the previous quote's reports.
  // A write queued during the read also invalidates that snapshot.
  let was;
  let pending;
  do {
    pending = reportsQueue;
    await pending;
    if (!current() || reportsRestored.has(done)) return;
    was = await store.get(`${REPORTS_PREFIX}${tabId}`).catch(() => null);
  } while (pending !== reportsQueue);
  const carrier = state.tab?.carrier;
  // Once, and only once the tab shows a rater for this intake: one opened elsewhere first gets its
  // reports when it comes to the rater.
  if (reportsRestored.has(done) || !carrier || !current()) return;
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
    if (!current()) return;
    if (state.reports.has(e.key)) continue;
    renderReport(liveFrames(e.frames, live), { tabId, page: e.page, carrier, active, plan, stopped: !!e.stopped, leftOut: !!e.leftOut, keptKey: e.key, restoredAt: e.at ?? Date.now(), filledBefore: e.filledBefore });
  }
  refreshAnswers();
}

export { restoreReports };
export { forgetKeptReports, keepReport } from './report-store.js';
