// The usage server as it is now, for the control center (docs/control-center.md): its admin
// /v1/health (requests, exceptions, events stored, refusals, disk, Luna's day) and whether it runs
// this repository's server. Read-only: one GET with the admin token, which is never logged or
// returned. Each poll is kept in a short history so the screens can draw how fast events arrive.

import { adminToken, serverUrl } from '../central.mjs';

/**
 * @typedef {object} HealthMetrics
 * @property {string} startedAt
 * @property {number} uptimeS
 * @property {Record<string, Record<string, number>>} requests  by route, then status
 * @property {number} exceptions
 * @property {{accepted: number, duplicates: number, rejected: number, withDropped: number, lastStoredAt: string|null}} events
 * @property {Record<string, number>} rejects
 * @property {{freeMB: number|null, guardMB: number}} disk
 * @property {{day?: string, requests?: number, inputTokens?: number, outputTokens?: number, estimated?: number, limit?: number, budget?: number}|null} luna
 *   the day's file as the server keeps it; its budget is weighed against input and output tokens together
 */

/**
 * @typedef {object} LiveReading
 * @property {string} at  when it was read
 * @property {'ok'|'no-token'|'unreachable'|'refused'} status
 * @property {string|null} detail  why it isn't ok (never the token)
 * @property {number|null} ms  how long the server took
 * @property {string|null} server  the deployed server's hash
 * @property {string|null} local  this checkout's (SERVER_HASH), null when it couldn't be read
 * @property {'same'|'different'|null} match
 * @property {number|null} stored  events the server holds (every day)
 * @property {HealthMetrics|null} metrics
 */

/** This checkout's server hash, read once: importing the server doesn't start it. */
let localHash;
async function localServerHash() {
  if (localHash === undefined) {
    try { localHash = (await import('../../../server/index.mjs')).SERVER_HASH; } catch { localHash = null; }
  }
  return localHash;
}

/**
 * One reading of /v1/health with the admin token.
 * @param {{base?: string, token?: string, fetchImpl?: typeof fetch, now?: () => number}} [opts]
 * @returns {Promise<LiveReading>}
 */
export async function readLive({ base = serverUrl(), token = adminToken(), fetchImpl = fetch, now = Date.now } = {}) {
  const at = new Date(now()).toISOString();
  const local = await localServerHash();
  const empty = { at, ms: null, server: null, local, match: null, stored: null, metrics: null };
  if (!token) return { ...empty, status: 'no-token', detail: 'No admin token: RATER_ADMIN_TOKEN or ~/.config/tni-rater/admin-token' };
  const started = now();
  let res;
  try {
    res = await fetchImpl(new URL('/v1/health', base), { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) });
  } catch (e) {
    return { ...empty, status: 'unreachable', detail: String(/** @type {any} */ (e)?.cause?.code ?? /** @type {any} */ (e)?.name ?? 'error').slice(0, 80) };
  }
  const ms = now() - started;
  if (!res.ok) return { ...empty, ms, status: 'refused', detail: `answered ${res.status}` };
  /** @type {any} */
  let body;
  try { body = await res.json(); } catch { return { ...empty, ms, status: 'refused', detail: 'not JSON' }; }
  const server = typeof body?.server === 'string' ? body.server : null;
  const metrics = body?.metrics && typeof body.metrics === 'object' ? body.metrics : null;
  return {
    at, status: metrics ? 'ok' : 'refused', detail: metrics ? null : 'no metrics: the admin token was not accepted',
    ms, server, local, match: server && local ? (server === local ? 'same' : 'different') : null,
    stored: Number.isFinite(body?.events) ? body.events : null, metrics,
  };
}

/**
 * The polls kept for the charts, oldest first: how many events the server accepted between each
 * poll and the one before (null across a restart, where its counters start again).
 * @param {number} [size]
 */
export function liveHistory(size = 120) {
  /** @type {{at: string, ms: number|null, accepted: number|null, rejected: number|null, status: string}[]} */
  const points = [];
  /** @type {LiveReading|null} */
  let last = null;
  return {
    /** @param {LiveReading} r */
    add(r) {
      const prev = last?.metrics;
      const cur = r.metrics;
      const sameRun = prev && cur && prev.startedAt === cur.startedAt;
      points.push({
        at: r.at, ms: r.ms, status: r.status,
        accepted: sameRun ? cur.events.accepted - prev.events.accepted : null,
        rejected: sameRun ? cur.events.rejected - prev.events.rejected : null,
      });
      if (points.length > size) points.shift();
      if (r.metrics) last = r;
      return r;
    },
    points: () => [...points],
    last: () => last,
  };
}

/**
 * The numbers a screen shows from a reading: requests and 5xx answers in all, Luna's share of its
 * day, the disk's room over its guard.
 * @param {LiveReading} r
 */
export function liveFacts(r) {
  const m = r.metrics;
  if (!m) return null;
  let requests = 0, errors = 0;
  for (const byStatus of Object.values(m.requests ?? {})) {
    for (const [status, n] of Object.entries(byStatus)) {
      requests += n;
      if (Number(status) >= 500) errors += n;
    }
  }
  const luna = m.luna;
  const tokens = luna ? (luna.inputTokens ?? 0) + (luna.outputTokens ?? 0) : 0;
  return {
    uptimeS: m.uptimeS, startedAt: m.startedAt, requests, errors, exceptions: m.exceptions,
    accepted: m.events.accepted, duplicates: m.events.duplicates, rejected: m.events.rejected, withDropped: m.events.withDropped,
    lastStoredAt: m.events.lastStoredAt,
    rejects: Object.entries(m.rejects ?? {}).sort((a, b) => b[1] - a[1]),
    freeMB: m.disk?.freeMB ?? null, guardMB: m.disk?.guardMB ?? null,
    luna: luna ? {
      day: luna.day ?? null, requests: luna.requests ?? 0, limit: luna.limit ?? null, tokens, budget: luna.budget ?? null, estimated: luna.estimated ?? 0,
      requestShare: luna.limit ? (luna.requests ?? 0) / luna.limit : null, tokenShare: luna.budget ? tokens / luna.budget : null,
    } : null,
    routes: Object.entries(m.requests ?? {}).map(([route, byStatus]) => ({
      route, total: Object.values(byStatus).reduce((a, b) => a + b, 0),
      errors: Object.entries(byStatus).filter(([s]) => Number(s) >= 500).reduce((a, [, n]) => a + n, 0),
      refused: Object.entries(byStatus).filter(([s]) => Number(s) >= 400 && Number(s) < 500).reduce((a, [, n]) => a + n, 0),
    })).sort((a, b) => b.total - a.total),
  };
}
