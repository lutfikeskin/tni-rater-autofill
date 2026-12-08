// What agents did lately, for the control center (docs/control-center.md): the live usage page's
// numbers (server/dashboard.mjs `summarize`, the review's definitions) over the pulled log in
// server-data/events, the daily review's alerts (scripts/lib/daily.mjs), the fill results per
// carrier and when quotes start. Test runs are left out as the review leaves them out
// (testSessionsOf with the test-run list, its `agent:` lines included), which the server's page
// can't do: it has no `agent:` lines.

import fs from 'node:fs';
import path from 'node:path';
import { eventReader, prepare, quoteSessions, summarize } from '../../../server/dashboard.mjs';
import { testSessionsOf } from '../signals.mjs';
import { alerts } from '../daily.mjs';

const DAY = 24 * 60 * 60 * 1000;
const receivedAt = (/** @type {any} */ e) => e.receivedAt ?? e.t ?? '';

/**
 * The hour and weekday of a time in a time zone.
 * @param {string} iso
 * @param {string} timeZone
 */
export function hourOf(iso, timeZone) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(d);
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.find((p) => p.type === 'weekday')?.value ?? '');
  const hour = Number(parts.find((p) => p.type === 'hour')?.value);
  return weekday < 0 || !Number.isFinite(hour) ? null : { weekday, hour };
}

/**
 * The control center's usage numbers from stored events.
 * @param {any[]} stored  the stored events of at least the last 31 days, any order
 * @param {{now?: number, window?: string, testIntakes?: string[], testAgents?: string[], timeZone?: string}} [opts]
 */
export function opsSummary(stored, { now = Date.now(), window = '7d', testIntakes = [], testAgents = [], timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone } = {}) {
  const all = prepare(stored);
  const tests = testSessionsOf(all, testIntakes, { agents: testAgents });
  const quotes = quoteSessions(all);
  // The page's numbers on the agents' events only; its own test count is then 0, so the test
  // quotes left out are counted here, per window, the same way.
  const agents = stored.filter((e) => !tests.has(e.session));
  const s = summarize(agents, { now, window, includeTests: true });
  const since = (/** @type {number} */ days) => new Date(now - days * DAY).toISOString();
  for (const t of s.totals) {
    const days = { '24h': 1, '7d': 7, '30d': 30 }[t.window];
    t.testRuns = new Set(all.filter((e) => e.type === 'intake_loaded' && tests.has(e.session) && quotes.has(e.session) && receivedAt(e) >= since(days)).map((e) => e.session)).size;
  }

  const agentEvents = all.filter((e) => !tests.has(e.session));
  const week = agentEvents.filter((e) => receivedAt(e) >= since(7));

  // Fill results per carrier over 7 days: fields filled and failed in fills (not stop pages).
  /** @type {Map<string, {carrier: string, runs: number, filled: number, failed: number, leftRequired: number, unknown: number, pageChanged: number}>} */
  const fills = new Map();
  for (const e of week) {
    if (e.type !== 'fill_run' || e.auto === 'stop' || !e.carrier) continue;
    const f = fills.get(e.carrier) ?? { carrier: e.carrier, runs: 0, filled: 0, failed: 0, leftRequired: 0, unknown: 0, pageChanged: 0 };
    f.runs++;
    f.filled += Number(e.filled) || 0;
    f.failed += Number(e.failed) || 0;
    f.leftRequired += Number(e.leftRequired) || 0;
    f.unknown += Number(e.unknown) || 0;
    if (e.pageChanged === true) f.pageChanged++;
    fills.set(e.carrier, f);
  }

  // When quotes start: weekday by hour over 30 days, in `timeZone`, by the agent's clock (t).
  const heat = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const e of agentEvents) {
    if (e.type !== 'intake_loaded' || !quotes.has(e.session) || receivedAt(e) < since(30)) continue;
    const h = hourOf(e.t, timeZone);
    if (h) heat[h.weekday][h.hour]++;
  }

  const lastReceived = agentEvents.reduce((m, e) => (receivedAt(e) > m ? receivedAt(e) : m), '');
  return {
    ...s,
    testRunsLeftOut: tests.size,
    fills: [...fills.values()].map((f) => ({ ...f, failedPer100: f.filled ? Math.round((f.failed / f.filled) * 1000) / 10 : null })).sort((a, b) => b.filled - a.filled),
    heat: { timeZone, days: 30, byWeekdayHour: heat },
    alerts: alerts(week),
    lastReceived: lastReceived || null,
  };
}

/**
 * Reads the pulled log once and again only for day files that grew (eventReader), then summarizes.
 * @param {string} dataDir  server-data
 */
export function opsReader(dataDir) {
  const eventsDir = path.join(dataDir, 'events');
  const read = fs.existsSync(eventsDir) ? eventReader(eventsDir) : null;
  /**
   * @param {{now?: number, window?: string, testIntakes?: string[], testAgents?: string[], timeZone?: string}} [opts]
   */
  return (opts = {}) => {
    if (!read) return null;
    const now = opts.now ?? Date.now();
    const stored = read(31, now);
    const files = fs.readdirSync(eventsDir).filter((n) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(n)).sort();
    const pulledAt = files.length ? fs.statSync(path.join(eventsDir, files.at(-1))).mtime.toISOString() : null;
    return { ...opsSummary(stored, { ...opts, now }), log: { days: files.length, first: files[0]?.slice(0, 10) ?? null, last: files.at(-1)?.slice(0, 10) ?? null, pulledAt, events31d: stored.length } };
  };
}
