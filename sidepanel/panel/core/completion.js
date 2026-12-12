// Rebuild a tab’s saved reports with the answers still live in its current document.
import { firstUnits, state } from './state.js';
import * as usage from '../../usage-log.js';
import { reportsRestored, REPORTS_PREFIX } from './report-store.js';
import { store } from './storage.js';
import { planFor } from '../plan-for.js';
import { liveFrames, liveItems, refreshAnswers, renderReport } from '../fill.js';
import { answerItems, currentReportKey, reviewItems } from '../report-model.js';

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

export { restoreReports };
export { forgetKeptReports, keepReport } from './report-store.js';
