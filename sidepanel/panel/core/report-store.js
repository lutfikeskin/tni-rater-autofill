// Retain completed reports and evict stale ones in session storage.
import * as usage from '../../usage-log.js';
import { persistFailed } from './recovery.js';
import { store } from './storage.js';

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

export { forgetKeptReports, keepReport, REPORTS_PREFIX, reportsQueue, reportsRestored };
