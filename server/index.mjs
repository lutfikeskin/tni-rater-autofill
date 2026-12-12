#!/usr/bin/env node
// Usage-log collection server for the rater autofill extension.
//
//   node server/index.mjs                  # http://127.0.0.1:8787, data in ./server-data
//   PORT=8787 HOST=0.0.0.0 DATA_DIR=/srv/rater RATER_TOKEN=secret node server/index.mjs
//
// POST /v1/events   { agent, version, events: [...] }  -> { accepted, duplicates }
// GET  /v1/health                                       -> { ok, server } (+ events with the admin token)
// GET  /v1/days      (admin token)                      -> { days: [{ day, bytes }] }
// GET  /v1/export?since=YYYY-MM-DD[&until=YYYY-MM-DD] (admin token) -> the days' JSONL, in order,
//      streamed (gzipped on Accept-Encoding: gzip), its uncompressed size in x-export-bytes
// POST /v1/luna     (upload token) a Luna request (src/ai/luna.js)  -> OpenAI's response
// POST /v1/decisions (upload token) a Decisions request (src/ai/decisions.js) -> OpenAI Decisions response
// GET  /dashboard   (dashboard token, HTTP Basic) the maintainer's live usage page (server/dashboard.mjs)
// GET  /dashboard/sales (dashboard token) which quoted clients bought: the last push (server/sales.mjs)
// PUT  /v1/sales    (admin token) { builtAt, pulledAt, since, rows } from npm run push-sales -> { rows }
//
// Events are appended to DATA_DIR/events/YYYY-MM-DD.jsonl (by day received), one JSON object
// per line; the review scripts (scripts/*.mjs) read that folder directly. Each event carries an
// id, so an extension retrying an upload never creates duplicates.
//
// The extension never sends client data (see src/usage.js); as a second line of defence the
// server only accepts known event types and drops fields it doesn't expect. What it drops is
// named on the stored event (`dropped`), so a review can tell a field the extension never sent
// from one an older server threw away. Which types and fields it keeps is the event contract it
// shares with the extension (src/usage-schema.js); an event logged under a newer schema than the
// server's is refused, kept by the extension and sent again after the deploy. /v1/health names
// this file's version (`server`, a hash of it and the files it imports) and the schema's
// (`schema`), so the daily review sees when the deployed server isn't the one in the repository.
//
// Listens on 127.0.0.1 unless HOST says otherwise. Without RATER_TOKEN every upload is accepted,
// which is fine on this computer only: bound to any other address the server refuses to start
// (audit 2026-10-08: an unset variable made the deployment an open write endpoint). When exposed
// beyond this computer, set RATER_TOKEN and put it behind HTTPS (Railway does: see
// docs/hosting.md). RATER_TOKEN is the upload token the extension ships with; reading the logs
// back needs RATER_ADMIN_TOKEN, which only TNI (and the daily review job) has. Without
// RATER_ADMIN_TOKEN the export is switched off. PORT=0 takes a free port (the startup line names it).
//
// /v1/luna lets agents use Luna without an OpenAI key of their own: OPENAI_API_KEY stays in the
// server's variables and is added here. Only a request shaped like the panel's (lunaRequestError)
// goes on, at most RATER_LUNA_DAILY_LIMIT requests and RATER_LUNA_DAILY_TOKENS tokens a day (UTC),
// counted in DATA_DIR/luna/YYYY-MM-DD.json so a restart doesn't start the day again; neither the
// request nor OpenAI's answer is stored or logged, only how many requests and tokens. Without
// OPENAI_API_KEY it answers 501 and the panel says Luna isn't set up.
//
// /dashboard is for the maintainer only: RATER_DASHBOARD_TOKEN (at least 16 characters) is its
// password, with any user name; unset or shorter, the page is off (404). RATER_TEST_INTAKES
// (optional, intake fingerprints) names test runs the panel didn't mark, as reviews/test-intakes.txt.
//
// /v1/events takes at most UPLOAD_LIMITS from one address (429 with retry-after), by the socket's
// address or RATER_CLIENT_IP_HEADER's (x-real-ip on Railway), and none while DATA_DIR has less than
// RATER_MIN_FREE_MB free (default 500; 507, logged when it starts and ends).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { MIN_DASHBOARD_TOKEN, testIntakesFrom } from './dashboard.mjs';
import { MAX_SALES_BYTES, salesPushFrom, storeSales } from './sales.mjs';
import {
  ADDRESS_MAX_CHARS,
  ADDRESS_TIMEOUT_MS,
  addressDailyLimitFrom,
  createAddressHandler,
} from './address.mjs';
import { createProviders } from './service/provider.mjs';
import {
  LUNA_MAX_CHARS,
  LUNA_TIMEOUT_MS,
  LUNA_DAILY_LIMIT,
  LUNA_DAILY_TOKENS,
  lunaDailyLimitFrom,
  lunaDailyTokensFrom,
  DECISIONS_URL,
  DECISIONS_MAX_CHARS,
  DECISIONS_TIMEOUT_MS,
  DECISIONS_DAILY_LIMIT,
  DECISIONS_DAILY_TOKENS,
  decisionsDailyLimitFrom,
  decisionsDailyTokensFrom,
} from './service/requests.mjs';
export * from './service/requests.mjs';
// The event contract, shared with the extension (the image copies src/usage-schema.js).
import { SCHEMA_VERSION } from '../src/usage-schema.js';
import { createResponder, framesOf, logLine } from './service/respond.mjs';
export { logLine } from './service/respond.mjs';
import { createDashboardPages } from './service/pages.mjs';
import { exportDays } from './service/export.mjs';
import { openEventStore } from './service/store.mjs';
import {
  MB,
  MIN_FREE_MB,
  UPLOAD_LIMITS,
  createCapacity,
  freeSpaceOf,
  minFreeBytesFrom,
} from './service/capacity.mjs';
export { UPLOAD_LIMITS, MIN_FREE_MB, minFreeBytesFrom } from './service/capacity.mjs';
export { MAX_CONTEXT_BYTES } from './service/sanitize.mjs';
export {
  COMMON,
  COMMON_SHAPES,
  EVENT_FIELDS,
  FIELD_SOURCES,
  ID_LIKE,
  LIMIT,
  PROFILE,
  PROFILE_UNITS,
  RUN_FIELDS,
  SCHEMA_VERSION,
  SUMMARY_SHAPE,
  ambiguousContinue,
  fillWaits,
  validTimeline,
} from './service/schema.mjs';

const MAX_BODY = 4 * 1024 * 1024;
// How long one dashboard page serves every request for its period: building it reads and sums 31
// days of events on the process that takes uploads, and each open tab reloads it every minute.
const DASHBOARD_CACHE_MS = 30_000;
// Which version of the server is running (every file the image copies, in server/Dockerfile's
// order, the shared event contract included; test/server.test.mjs holds the two in step): the
// daily review compares it with the repository's.
export const SERVER_HASH = crypto
  .createHash('sha256')
  .update(fs.readFileSync(fileURLToPath(import.meta.url)))
  .update(fs.readFileSync(new URL('./dashboard.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./sales.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./agent-defaults.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./address.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./privacy.html', import.meta.url)))
  .update(fs.readFileSync(new URL('./service/provider.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./service/requests.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./service/schema.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./service/sanitize.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./service/capacity.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./service/store.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./service/respond.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./service/export.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./service/pages.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./service/sessions.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./service/ai-summary.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./service/stats.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./service/reader.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('../src/usage-schema.js', import.meta.url)))
  .digest('hex')
  .slice(0, 12);
// RATER_EXTENSION_IDS: the extension ids (32 letters a-p, comma-separated) whose pages may call the
// server from a browser: the store item's and the unpacked copy's (DEV_EXTENSION_ID). Unset or
// blank: any extension, as before (audit 2026-11-07, SRV-16). Anything not an id is left out, and a
// list with no id in it allows none (said at startup): a mistyped list never opens the server to
// every extension (review of #514). TNI's own extension doesn't need the preflight: its host
// permission for the server lets its requests through without one.
export function extensionIdsFrom(raw) {
  if (raw == null || String(raw).trim() === '') return null;
  return String(raw)
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[a-p]{32}$/.test(s));
}
// Addresses only this computer can reach: the one place an upload needs no token.
const LOOPBACK = /^(127(\.\d{1,3}){3}|localhost|::1|\[::1\]|::ffff:127(\.\d{1,3}){3})$/i;
// Why the server must not start with this host and token: null when it may. Fail closed: a
// deployment that lost its RATER_TOKEN variable stops, rather than taking anyone's events.
export function startupError({ host, token }) {
  if (token || LOOPBACK.test(String(host))) return null;
  return `RATER_TOKEN is not set and HOST=${host} is not loopback: refusing to start an open upload endpoint. Set RATER_TOKEN (docs/hosting.md), or bind HOST to 127.0.0.1 for local use.`;
}

/**
 * @param {{
 *   dataDir?: string,
 *   token?: string,
 *   adminToken?: string,
 *   openaiKey?: string,
 *   openaiUrl?: string,
 *   lunaDailyLimit?: number,
 *   lunaDailyTokens?: number,
 *   lunaTimeoutMs?: number,
 *   decisionsUrl?: string,
 *   decisionsDailyLimit?: number,
 *   decisionsDailyTokens?: number,
 *   decisionsTimeoutMs?: number,
 *   googleAddressKey?: string,
 *   googleAddressUrl?: string,
 *   addressDailyLimit?: number,
 *   addressTimeoutMs?: number,
 *   fetchImpl?: typeof globalThis.fetch,
 *   dashboardToken?: string,
 *   testIntakes?: string[],
 *   dashboardCacheMs?: number,
 *   clock?: () => number,
 *   uploadLimits?: typeof UPLOAD_LIMITS,
 *   clientIpHeader?: string,
 *   minFreeBytes?: number,
 *   freeSpace?: () => number,
 *   extensionIds?: string[] | null,
 * }} [opts]
 */
export function createServer({
  dataDir,
  token = '',
  adminToken = '',
  openaiKey = '',
  openaiUrl = 'https://api.openai.com/v1/responses',
  lunaDailyLimit = LUNA_DAILY_LIMIT,
  lunaDailyTokens = LUNA_DAILY_TOKENS,
  lunaTimeoutMs = LUNA_TIMEOUT_MS,
  decisionsUrl = DECISIONS_URL,
  decisionsDailyLimit = DECISIONS_DAILY_LIMIT,
  decisionsDailyTokens = DECISIONS_DAILY_TOKENS,
  decisionsTimeoutMs = DECISIONS_TIMEOUT_MS,
  googleAddressKey = '',
  googleAddressUrl,
  addressDailyLimit = addressDailyLimitFrom(undefined),
  addressTimeoutMs = ADDRESS_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  dashboardToken = '',
  testIntakes = [],
  dashboardCacheMs = DASHBOARD_CACHE_MS,
  clock = Date.now,
  uploadLimits = UPLOAD_LIMITS,
  clientIpHeader = '',
  minFreeBytes = MIN_FREE_MB * MB,
  freeSpace = freeSpaceOf(dataDir),
  extensionIds = null,
} = {}) {
  const eventsDir = path.join(dataDir, 'events');
  fs.mkdirSync(eventsDir, { recursive: true });
  const { requestLimit, byteLimit, clientIp, tooFull } = createCapacity({
    uploadLimits,
    clock,
    clientIpHeader,
    minFreeBytes,
    freeSpace,
    dataDir,
    logLine,
  });
  const events = openEventStore(eventsDir);

  const matches = (req, secret) => {
    const given = Buffer.from(String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, ''));
    const want = Buffer.from(secret);
    return given.length === want.length && crypto.timingSafeEqual(given, want);
  };
  // No token configured: every upload is taken. The CLI allows that on loopback only (startupError);
  // a caller of createServer (tests, the e2e harness) binds 127.0.0.1 itself.
  const authorized = (req) => !token || matches(req, token);
  const isAdmin = (req) => !!adminToken && matches(req, adminToken);
  const dashboard = createDashboardPages({
    eventsDir,
    dataDir,
    dashboardToken,
    dashboardCacheMs,
    clock,
    testIntakes,
  });
  const providers = createProviders({
    dataDir,
    openaiKey,
    fetchImpl,
    logLine,
    openaiUrl,
    lunaTimeoutMs,
    lunaDailyLimit,
    lunaDailyTokens,
    decisionsUrl,
    decisionsTimeoutMs,
    decisionsDailyLimit,
    decisionsDailyTokens,
  });
  const handleAddress = createAddressHandler({
    apiKey: googleAddressKey,
    dailyLimit: addressDailyLimit,
    fetchImpl,
    clock,
    timeoutMs: addressTimeoutMs,
    ...(googleAddressUrl ? { apiUrl: googleAddressUrl } : {}),
  });

  // What the server has done since it started, for TNI (admin /v1/health; audit 2026-11-07, SRV-11):
  // requests by route and status, exceptions, events stored, already stored and refused (by the
  // server's own reason, numbers and names left out), stored with a field dropped, and when the
  // last was stored. Counts only, in memory: a restart starts them again (the day's Luna counts are
  // on the volume). Luna's and the disk's are read when asked.
  const { begin, guarded, health, metrics, countReject } = createResponder({
    extensionIds,
    freeSpace,
    minFreeBytes,
    providers,
    modelsEnabled: !!openaiKey,
  });
  return http.createServer((req, res) => guarded(req, res, respond)(req, res));

  function respond(req, res) {
    const reply = begin(req, res);
    const { cors, done, logged, readBody } = reply;
    // A request target that isn't a URL (GET http://[::1/) is the client's mistake, before any check.
    let url;
    try {
      url = new URL(req.url, 'http://x');
    } catch {
      return done(400, { error: 'bad request target' });
    }

    if (req.method === 'OPTIONS') {
      if (!cors['access-control-allow-origin']) return done(403, { error: 'not allowed' });
      res.writeHead(204, cors);
      res.end();
      logged(204);
      return;
    }
    // Public privacy policy page (linked from the Chrome Web Store listing).
    if (req.method === 'GET' && url.pathname === '/privacy') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'public, max-age=3600',
      });
      res.end(fs.readFileSync(new URL('./privacy.html', import.meta.url)));
      logged(200);
      return;
    }
    // What the daily server check reads (scripts/lib/central.mjs: `server`) and the panel's "is it
    // there" probe need, for anyone; how many events are stored, for TNI only.
    if (req.method === 'GET' && url.pathname === '/v1/health') {
      return done(200, {
        ok: true,
        server: SERVER_HASH,
        schema: SCHEMA_VERSION,
        ...(isAdmin(req) ? { events: events.size(), metrics: health() } : {}),
      });
    }
    // The maintainer's usage page: 404 when it is off, so the server says nothing of it.
    if (url.pathname === '/dashboard' || url.pathname === '/dashboard/sales') {
      return dashboard(req, res, url, reply);
    }
    // The warehouse's sales rows (npm run push-sales), for the admin only: kept whole or not at all.
    if (url.pathname === '/v1/sales') {
      if (req.method !== 'PUT') return done(405, { error: 'use PUT' });
      if (!isAdmin(req)) return done(401, { error: 'admin token required' });
      if (!/^application\/json\b/.test(req.headers['content-type'] ?? ''))
        return done(415, { error: 'send application/json' });
      return readBody(MAX_SALES_BYTES, (body) => {
        const { push, error } = salesPushFrom(body, new Date(clock()).toISOString());
        if (error) return done(400, { error });
        try {
          storeSales(dataDir, push);
        } catch (e) {
          return done(
            500,
            { error: 'could not store sales' },
            { error: e?.name ?? 'error', code: typeof e?.code === 'string' ? e.code : undefined },
          );
        }
        done(200, { rows: push.rows.length }, { rows: push.rows.length });
      });
    }
    if (req.method === 'GET' && (url.pathname === '/v1/days' || url.pathname === '/v1/export')) {
      if (!isAdmin(req)) return done(401, { error: 'admin token required' });
      return exportDays(eventsDir, req, res, url, reply);
    }
    if (
      url.pathname !== '/v1/events' &&
      url.pathname !== '/v1/luna' &&
      url.pathname !== '/v1/decisions' &&
      url.pathname !== '/v1/address'
    )
      return done(404, { error: 'not found' });
    if (req.method !== 'POST') return done(405, { error: 'use POST' });
    if (!authorized(req)) return done(401, { error: 'missing or wrong token' });
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? ''))
      return done(415, { error: 'send application/json' });
    const luna = url.pathname === '/v1/luna';
    const decisions = url.pathname === '/v1/decisions';
    const address = url.pathname === '/v1/address';
    const proxy = luna || decisions || address;
    if (luna && !openaiKey) return done(501, { error: 'Luna is not set up on this server' });
    if (decisions && !openaiKey)
      return done(501, { error: 'Decisions API is not set up on this server' });
    if (address && !googleAddressKey) {
      res.writeHead(204, { 'cache-control': 'no-store', ...cors });
      res.end();
      logged(204);
      return;
    }
    // In bytes: UTF-8 takes up to 3 per character of the check's count (JSON's length).
    const maxBody = luna
      ? LUNA_MAX_CHARS * 3
      : decisions
        ? DECISIONS_MAX_CHARS * 3
        : address
          ? ADDRESS_MAX_CHARS * 6
          : MAX_BODY;
    // Uploads: at most so many requests and bytes from one address, and none while the disk is too
    // full. The extension keeps refused events queued (any answer but 200 and a receipt).
    const ip = clientIp(req);
    const tooMany = (wait, what) => {
      res.setHeader('retry-after', String(wait));
      return done(
        429,
        { error: `too many uploads from this address (${what}); try again in ${wait} s` },
        { limit: what, ip, wait },
      );
    };
    if (!luna && !address) {
      const wait = requestLimit(ip, 1);
      if (wait) return tooMany(wait, 'requests');
      if (!decisions && tooFull()) {
        res.setHeader('retry-after', '3600');
        return done(
          507,
          { error: 'the server is out of space for uploads; the events stay queued' },
          { disk: 'low' },
        );
      }
    }

    function allowBytes(size) {
      const wait = byteLimit(ip, size);
      if (!wait) return true;
      tooMany(wait, 'bytes');
      return false;
    }

    readBody(
      maxBody,
      (body) => {
        if (luna) return providers.luna.ask(body, done, res);
        if (decisions) return providers.decisions.ask(body, done, res);
        if (address) return handleAddress(body, done, res);
        return events.receive(body, done, metrics.events, countReject);
      },
      proxy ? null : allowBytes,
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = process.env.PORT === '0' ? 0 : Number(process.env.PORT) || 8787;
  const host = process.env.HOST || '127.0.0.1';
  const token = process.env.RATER_TOKEN || '';
  const problem = startupError({ host, token });
  if (problem) {
    logLine({ msg: problem }, 'error');
    process.exit(1);
  }
  const dataDir = path.resolve(process.env.DATA_DIR || 'server-data');
  const lunaDailyLimit = lunaDailyLimitFrom(process.env.RATER_LUNA_DAILY_LIMIT);
  const lunaDailyTokens = lunaDailyTokensFrom(process.env.RATER_LUNA_DAILY_TOKENS);
  const decisionsDailyLimit = decisionsDailyLimitFrom(process.env.RATER_DECISIONS_DAILY_LIMIT);
  const decisionsDailyTokens = decisionsDailyTokensFrom(process.env.RATER_DECISIONS_DAILY_TOKENS);
  const dashboardToken = process.env.RATER_DASHBOARD_TOKEN || '';
  if (dashboardToken && dashboardToken.length < MIN_DASHBOARD_TOKEN)
    logLine(
      {
        msg: `RATER_DASHBOARD_TOKEN is shorter than ${MIN_DASHBOARD_TOKEN} characters: the dashboard stays off.`,
      },
      'error',
    );
  const extensionIds = extensionIdsFrom(process.env.RATER_EXTENSION_IDS);
  if (extensionIds && !extensionIds.length)
    logLine(
      {
        msg: 'RATER_EXTENSION_IDS has no extension id (32 letters a-p): no extension gets the browser preflight.',
      },
      'error',
    );
  const googleAddressKey = process.env.GOOGLE_ADDRESS_KEY || '';
  const addressDailyLimit = addressDailyLimitFrom(process.env.RATER_ADDRESS_DAILY_LIMIT);
  const server = createServer({
    dataDir,
    token,
    adminToken: process.env.RATER_ADMIN_TOKEN || '',
    openaiKey: process.env.OPENAI_API_KEY || '',
    lunaDailyLimit,
    lunaDailyTokens,
    decisionsDailyLimit,
    decisionsDailyTokens,
    googleAddressKey,
    addressDailyLimit,
    dashboardToken,
    testIntakes: testIntakesFrom(process.env.RATER_TEST_INTAKES),
    clientIpHeader: process.env.RATER_CLIENT_IP_HEADER || '',
    minFreeBytes: minFreeBytesFrom(process.env.RATER_MIN_FREE_MB),
    extensionIds,
  });
  server.listen(port, host, () => {
    const addr = server.address();
    const boundPort = typeof addr === 'object' && addr ? addr.port : port;
    logLine({
      msg: `rater usage server on http://${host}:${boundPort}  data: ${dataDir}${token ? '  (token required)' : '  (no token: loopback only)'}${process.env.RATER_ADMIN_TOKEN ? '  (export on)' : ''}${process.env.OPENAI_API_KEY ? `  (Luna on, ${lunaDailyLimit} requests and ${lunaDailyTokens} tokens a day)  (Decisions on, ${decisionsDailyLimit} requests and ${decisionsDailyTokens} tokens a day)` : ''}${googleAddressKey ? `  (Address on, ${addressDailyLimit} requests a day)` : ''}${dashboardToken.length >= MIN_DASHBOARD_TOKEN ? '  (dashboard on: /dashboard)' : ''}`,
      port: boundPort,
    });
  });
  for (const sig of ['SIGINT', 'SIGTERM'])
    process.on(sig, () => server.close(() => process.exit(0)));
  // Anything outside a request's guard still stops the server, visibly: a timestamped log line and a
  // non-zero exit, so the platform restarts it.
  for (const kind of ['uncaughtException', 'unhandledRejection']) {
    process.on(kind, (e) => {
      logLine({ msg: kind, error: e?.name ?? 'error', stack: framesOf(e, 5) }, 'error');
      process.exit(1);
    });
  }
}
