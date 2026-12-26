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
import zlib from 'node:zlib';
import { Readable, pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { MIN_DASHBOARD_TOKEN, WINDOWS, eventReader, renderDashboard, summarize, testIntakesFrom } from './dashboard.mjs';
import { MAX_SALES_BYTES, readSales, renderSales, salesPushFrom, storeSales, summarizeSales } from './sales.mjs';
// agent defaults: everything about them is in that module (removal steps at its top).
import { AGENT_DEFAULT_FIELDS, AGENT_DEFAULT_RUN_FIELDS, AGENT_DEFAULT_SOURCE, cleanAgentDefaults } from './agent-defaults.mjs';
import { ADDRESS_MAX_CHARS, ADDRESS_TIMEOUT_MS, addressDailyLimitFrom, createAddressHandler } from './address.mjs';
// The event contract, shared with the extension (the image copies src/usage-schema.js).
import { COMMON, EVENT_FIELDS as SHARED_FIELDS, ID_LIKE, LIMIT, PROFILE_UNITS, SCHEMA_VERSION } from '../src/usage-schema.js';

const MAX_BODY = 4 * 1024 * 1024;
const MAX_EVENTS_PER_REQUEST = 2000;
const MAX_EVENT_BYTES = 32 * 1024;
// A page's layout lists every question and its choices (up to 250 per question).
const MAX_LAYOUT_BYTES = 128 * 1024;
// A quote summary lists every answer of a quote (quote_summary): several carriers' pages.
const MAX_SUMMARY_BYTES = 512 * 1024;
// What one group of a page review saw and answered (ai_context), in the bytes it is stored as
// (UTF-8): the questions, the intake as Luna may see it and the page's other answers, without the
// rules' text. The panel leaves a larger request out (`truncated`; sidepanel/panel/assistant.js).
export const MAX_CONTEXT_BYTES = 96 * 1024;
// How long one dashboard page serves every request for its period: building it reads and sums 31
// days of events on the process that takes uploads, and each open tab reloads it every minute.
const DASHBOARD_CACHE_MS = 30_000;
// Which version of the server is running (every file the image copies, in server/Dockerfile's
// order, the shared event contract included; test/server.test.mjs holds the two in step): the
// daily review compares it with the repository's.
export const SERVER_HASH = crypto.createHash('sha256').update(fs.readFileSync(fileURLToPath(import.meta.url)))
  .update(fs.readFileSync(new URL('./dashboard.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./sales.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./agent-defaults.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./address.mjs', import.meta.url)))
  .update(fs.readFileSync(new URL('./privacy.html', import.meta.url)))
  .update(fs.readFileSync(new URL('../src/usage-schema.js', import.meta.url))).digest('hex').slice(0, 12);
// The log: one JSON object a line (audit 2026-11-07, SRV-11), so Railway's log search can filter by
// field (`@level:error`, `@route:/v1/luna`, `@status:507`): when (`t`), `level` (info, or error on
// console.error), and what happened as fields, with `msg` for a sentence. Names, counts and ids
// only: never a token, an event's or a Luna request's content, OpenAI's answer, or a request's
// path beyond the routes this server has.
// Where an error was thrown: its first `n` stack frames. A stack starts with the error's header
// (`Name: message`), and the message can run over several lines, quote event text or a path, and
// hold a line that reads like a frame. So the header is cut off whole first, and a stack that
// doesn't start with it (a changed `stack`, a thrown non-Error) gives no frames at all.
const framesOf = (e, n) => {
  if (typeof e?.stack !== 'string') return '';
  let head;
  try { head = Error.prototype.toString.call(e); } catch { return ''; }
  if (!e.stack.startsWith(head)) return '';
  return e.stack.slice(head.length).split('\n').map((s) => s.trim()).filter((s) => s.startsWith('at ')).slice(0, n).join(' | ');
};

export function logLine(fields, level = 'info') {
  const line = JSON.stringify({ t: new Date().toISOString(), level, ...fields });
  if (level === 'error') console.error(line);
  else console.log(line);
}
// A route for the log and the counters: one of this server's, or `other`, never what was asked.
const ROUTES = new Set(['/v1/events', '/v1/luna', '/v1/decisions', '/v1/address', '/v1/health', '/v1/days', '/v1/export', '/v1/sales', '/dashboard', '/dashboard/sales', '/privacy']);
// A refusal's reason as a counter's name: what the server said, without the event's own text (an
// unknown type's name, quotes inside it included: from the first quote to the last) or numbers,
// so a client can't make up names of its own.
const reasonKey = (error) => String(error).replace(/"[\s\S]*"/, '"…"').replace(/\d+/g, 'N').slice(0, 80);
const MAX_REASONS = 50;
// The maintainer's pages (/dashboard, /dashboard/sales): never cached, indexed or framed, and no script.
const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex',
  'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

// Uploads from one address (audit 2026-11-07, SRV-13: the upload token ships in the extension, so
// anyone could fill the volume). Two token buckets per address, in memory: requests and bytes. An
// agent's panel posts at most once a minute plus a few prompt uploads (an intake loaded, a problem
// report), each of at most 500 events and a million characters (sidepanel/usage-log.js), and a
// backlog drains in back-to-back requests. The pilot's log (2026-10 to 11-06) peaked at 9 requests
// and 4.8 MB in a minute, 111 requests in an hour and 8.3 MB in a day, all agents together; an
// office's agents may share one address. Refused with 429 and retry-after; the extension keeps
// the events queued and tries again the next minute.
const MB = 1024 * 1024;
export const UPLOAD_LIMITS = {
  requests: { size: 120, perMinute: 60 },
  bytes: { size: 100 * MB, perMinute: (25 * MB) / 60 },
};
// At most this many addresses remembered; the longest idle is forgotten first (a full bucket again).
const LIMIT_ADDRESSES = 10_000;
// Uploads stop (507) while DATA_DIR has less free space than this, so the server, the stored log and
// the volume's other files survive a flood; RATER_MIN_FREE_MB sets it, 0 switches the guard off.
export const MIN_FREE_MB = 500;
// RATER_MIN_FREE_MB: unset or blank is MIN_FREE_MB; a number of megabytes from 0 is the threshold.
// Anything else keeps the default, so a mistyped value never switches the guard off.
export function minFreeBytesFrom(raw) {
  if (raw == null || String(raw).trim() === '') return MIN_FREE_MB * MB;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n * MB : MIN_FREE_MB * MB;
}
// RATER_EXTENSION_IDS: the extension ids (32 letters a-p, comma-separated) whose pages may call the
// server from a browser: the store item's and the unpacked copy's (DEV_EXTENSION_ID). Unset or
// blank: any extension, as before (audit 2026-11-07, SRV-16). Anything not an id is left out, and a
// list with no id in it allows none (said at startup): a mistyped list never opens the server to
// every extension (review of #514). TNI's own extension doesn't need the preflight: its host
// permission for the server lets its requests through without one.
export function extensionIdsFrom(raw) {
  if (raw == null || String(raw).trim() === '') return null;
  return String(raw).split(',').map((s) => s.trim().toLowerCase()).filter((s) => /^[a-p]{32}$/.test(s));
}
// Names of dropped fields kept on an event: field-like names only, at most this many.
const DROPPED_NAME = /^[a-z][A-Za-z0-9]{0,39}$/;
const MAX_DROPPED = 20;

// What /v1/luna passes on: the fixed model and the bounds src/ai/luna.js keeps (request()), so the
// server's key can't be used for another model, tools, stored responses or a larger request. The
// instructions, the message and the schema are the caller's: whoever has the upload token (it ships
// in the extension) can ask questions of their own, within the daily limit, and use up that day's
// limit for every agent. Kept here: the deployed server has no src/.
export const LUNA_MODEL = 'gpt-6-luna';
const LUNA_FIELDS = new Set(['model', 'store', 'reasoning', 'max_output_tokens', 'instructions', 'input', 'text']);
// Above the panel's own bound (MAX_REQUEST_CHARS in src/ai/luna.js, 120,000), so whatever it sends
// passes; 48,000 until 2026-11-07 (audit AI-01). Raise it here, and deploy, before the panel's.
export const LUNA_MAX_CHARS = 160_000;
const LUNA_MAX_OUTPUT = 4096;
// Shorter than the panel's own wait (TIMEOUT_MS, 55 s, src/ai/luna.js), so the panel gets this
// server's 504 instead of giving up first while the call goes on (audit 2026-11-07, AI-09).
export const LUNA_TIMEOUT_MS = 45_000;
export const LUNA_DAILY_LIMIT = 5000;

// RATER_LUNA_DAILY_LIMIT: unset or blank is LUNA_DAILY_LIMIT; a whole number is the limit, 0
// refusing every request (429). Anything else is 0 too, so a mistyped limit spends nothing.
export function lunaDailyLimitFrom(raw, fallback = LUNA_DAILY_LIMIT) {
  if (raw == null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
}
// What a day of Luna may cost, in tokens (OpenAI's usage: input plus output, reasoning included)
// (audit 2026-11-07, SRV-12: the request count alone was blind to cost). The pilot's busiest day was
// 84 requests of about 3,100 input and 350 output tokens, about 290,000; this is over 30 times that.
// RATER_LUNA_DAILY_TOKENS reads like RATER_LUNA_DAILY_LIMIT: blank is this, 0 or a mistyped value
// refuses every request. A request that starts under the budget may end over it.
export const LUNA_DAILY_TOKENS = 10_000_000;
export const lunaDailyTokensFrom = (raw) => lunaDailyLimitFrom(raw, LUNA_DAILY_TOKENS);
// The tokens a request's framing may add beyond its own bytes (roles, message separators), for an
// answer counted at its most.
const LUNA_FRAME_TOKENS = 64;

// Why this body may not go to OpenAI: null when it may.
export function lunaRequestError(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'body is not an object';
  const extra = Object.keys(b).find((k) => !LUNA_FIELDS.has(k));
  if (extra) return `${extra} is not allowed`;
  if (b.model !== LUNA_MODEL) return `model must be ${LUNA_MODEL}`;
  if (b.store !== false) return 'store must be false';
  if (!(b.reasoning && Object.keys(b.reasoning).length === 1 && b.reasoning.effort === 'low')) return 'reasoning must be { effort: low }';
  if (!(Number.isSafeInteger(b.max_output_tokens) && b.max_output_tokens > 0 && b.max_output_tokens <= LUNA_MAX_OUTPUT)) return `max_output_tokens must be 1..${LUNA_MAX_OUTPUT}`;
  if (typeof b.instructions !== 'string') return 'instructions must be text';
  if (!(Array.isArray(b.input) && b.input.length === 1 && b.input[0]?.role === 'user' && typeof b.input[0].content === 'string'
    && Object.keys(b.input[0]).length === 2)) return 'input must be one user message';
  if (b.text?.format?.type !== 'json_schema' || b.text.format.strict !== true) return 'text.format must be a strict json_schema';
  if (JSON.stringify(b).length > LUNA_MAX_CHARS) return 'request too large';
  return null;
}

// What /v1/decisions passes on: the fixed OpenAI Decisions model and bounded question contract
// (src/ai/decisions.js, src/ai/guardian.js), so the server's OPENAI_API_KEY
// cannot be used for arbitrary models, unknown parameters (such as `store`), or unbounded payloads.
// Kept here: the deployed server has no src/.
export const DECISIONS_MODEL = 'gpt-6-luna';
export const DECISIONS_URL = 'https://api.openai.com/v1/decisions';
const DECISIONS_FIELDS = new Set(['model', 'input', 'questions']);
const DECISIONS_QUESTION_TYPES = new Set(['predicate', 'choice', 'score']);
const DECISIONS_PREDICATE_FIELDS = new Set(['type', 'name', 'instructions']);
const DECISIONS_CHOICE_FIELDS = new Set(['type', 'name', 'instructions', 'choices']);
const DECISIONS_SCORE_FIELDS = new Set(['type', 'name', 'instructions', 'levels']);
export const DECISIONS_MAX_CHARS = 240_000;
export const DECISIONS_MAX_QUESTIONS = 400;
export const DECISIONS_MAX_OPTIONS = 255;
export const DECISIONS_MAX_SCORE_LEVELS = 10;
export const DECISIONS_TIMEOUT_MS = 35_000;
export const DECISIONS_DAILY_LIMIT = 10_000;
export const DECISIONS_DAILY_TOKENS = 50_000_000;
export const decisionsDailyLimitFrom = (raw) => lunaDailyLimitFrom(raw, DECISIONS_DAILY_LIMIT);
export const decisionsDailyTokensFrom = (raw) => lunaDailyLimitFrom(raw, DECISIONS_DAILY_TOKENS);

// Why this body may not go to OpenAI Decisions: null when it may.
export function decisionsRequestError(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'body is not an object';
  const extra = Object.keys(b).find((k) => !DECISIONS_FIELDS.has(k));
  if (extra) return `${extra} is not allowed`;
  if (b.model !== DECISIONS_MODEL) return `model must be ${DECISIONS_MODEL}`;
  if (typeof b.input !== 'string' || !b.input.length) return 'input must be non-empty text';
  if (!Array.isArray(b.questions) || b.questions.length < 1 || b.questions.length > DECISIONS_MAX_QUESTIONS) {
    return `questions must be an array of 1..${DECISIONS_MAX_QUESTIONS} items`;
  }
  for (const q of b.questions) {
    if (!q || typeof q !== 'object' || Array.isArray(q)) return 'question must be an object';
    if (!DECISIONS_QUESTION_TYPES.has(q.type)) return 'question type must be predicate, choice, or score';
    const allowed = q.type === 'predicate' ? DECISIONS_PREDICATE_FIELDS : q.type === 'choice' ? DECISIONS_CHOICE_FIELDS : DECISIONS_SCORE_FIELDS;
    const qExtra = Object.keys(q).find((k) => !allowed.has(k));
    if (qExtra) return `question field ${qExtra} is not allowed`;
    if (typeof q.name !== 'string' || !q.name.length || q.name.length > 120) return 'question name is invalid';
    if (typeof q.instructions !== 'string' || !q.instructions.length) return 'question instructions must be non-empty text';
    if (q.type === 'choice') {
      if (!Array.isArray(q.choices) || q.choices.length < 2 || q.choices.length > DECISIONS_MAX_OPTIONS) {
        return `choice choices must have 2..${DECISIONS_MAX_OPTIONS} options`;
      }
      for (const c of q.choices) {
        if (!c || typeof c !== 'object' || Array.isArray(c)) return 'choice option must be an object';
        const cKeys = Object.keys(c);
        if (cKeys.length !== 2 || !Object.hasOwn(c, 'value') || !Object.hasOwn(c, 'description')
          || typeof c.value !== 'string' || !c.value.length || typeof c.description !== 'string') {
          return 'choice option must have value and description text';
        }
      }
    } else if (q.type === 'score') {
      if (!Array.isArray(q.levels) || q.levels.length < 2 || q.levels.length > DECISIONS_MAX_SCORE_LEVELS) {
        return `score levels must have 2..${DECISIONS_MAX_SCORE_LEVELS} items`;
      }
      for (const lv of q.levels) {
        if (!lv || typeof lv !== 'object' || Array.isArray(lv)) return 'score level must be an object';
        const lvKeys = Object.keys(lv);
        if (lvKeys.length !== 2 || !Object.hasOwn(lv, 'label') || !Object.hasOwn(lv, 'description')
          || typeof lv.label !== 'string' || !lv.label.length || typeof lv.description !== 'string') {
          return 'score level must have label and description text';
        }
      }
    }
  }
  if (JSON.stringify(b).length > DECISIONS_MAX_CHARS) return 'request too large';
  return null;
}

// Addresses only this computer can reach: the one place an upload needs no token.
const LOOPBACK = /^(127(\.\d{1,3}){3}|localhost|::1|\[::1\]|::ffff:127(\.\d{1,3}){3})$/i;
// Why the server must not start with this host and token: null when it may. Fail closed: a
// deployment that lost its RATER_TOKEN variable stops, rather than taking anyone's events.
export function startupError({ host, token }) {
  if (token || LOOPBACK.test(String(host))) return null;
  return `RATER_TOKEN is not set and HOST=${host} is not loopback: refusing to start an open upload endpoint. Set RATER_TOKEN (docs/hosting.md), or bind HOST to 127.0.0.1 for local use.`;
}

// The event contract (event types, the fields each keeps, the schema's version) is shared with the
// extension: src/usage-schema.js, which the image copies. A copy here, so agent defaults can add
// their fields (agent_settings, fill_run and fill_error) without changing the shared lists.
export { COMMON, SCHEMA_VERSION };
/** @type {Record<string, string[]>} */
export const EVENT_FIELDS = Object.fromEntries(Object.entries(SHARED_FIELDS).map(([type, fields]) => [type, [...fields]]));
// Why Luna or Decisions left a question (src/ai/luna.js and src/ai/decisions.js leaveWhy).
const AI_LEAVE_WHY = ['restricted', 'missing', 'conflict', 'chose', 'noSource', 'unverified', 'tooLarge', 'lowConfidence'];
for (const [type, fields] of Object.entries(AGENT_DEFAULT_FIELDS)) EVENT_FIELDS[type].push(...fields);

// A quote summary's shape (quote_summary, src/usage-schema.js): its own keys only, text and lists
// bounded, so nothing else rides in it. One out of its shape is refused whole, not trimmed: a
// summary with rows taken out would say the quote held less than it did.
const sText = (max) => (v) => typeof v === 'string' && v.length <= max;
const sTextOrNull = (max) => (v) => v === null || sText(max)(v);
const sCount = (v) => Number.isSafeInteger(v) && v >= 0 && v <= 100_000;
const sListOf = (max, item) => (v) => Array.isArray(v) && v.length <= max && v.every(item);
const sShaped = (fields) => (v) => !!v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).every((k) => Object.hasOwn(fields, k)) && Object.entries(fields).every(([k, ok]) => (v[k] === undefined && ok.optional) || ok(v[k]));
const sOptional = (ok) => Object.assign((v) => ok(v), { optional: true });
const SUMMARY_ROW = sShaped({ label: sText(300), value: sText(500), source: sText(20), sourceSaid: sText(80), note: sTextOrNull(500), carrier: sOptional(sText(80)), page: sOptional(sText(200)) });
export const SUMMARY_SHAPE = sShaped({
  client: sShaped({ name: sText(200), fileName: sTextOrNull(200), state: sTextOrNull(40) }),
  at: sText(40),
  version: sText(20),
  carriers: sListOf(20, sShaped({ id: sText(20), name: sText(80), practice: (v) => typeof v === 'boolean',
    pages: sListOf(200, sShaped({ title: sText(200), at: sText(40), said: sTextOrNull(500),
      counts: sListOf(20, sShaped({ source: sText(20), sourceSaid: sText(80), n: sCount })), rows: sListOf(500, SUMMARY_ROW) })) })),
  overrides: sListOf(2000, sShaped({ kind: sText(20), carrier: sTextOrNull(80), page: sTextOrNull(200), label: sText(300), value: sText(500), said: sText(200) })),
  ai: sListOf(2000, SUMMARY_ROW),
  marked: sListOf(2000, SUMMARY_ROW),
  open: sCount,
  answers: sCount,
});
// A problem report's kinds, as the panel's list offers them (usage-panel.js PROBLEM_KINDS; LEARN-14).
const PROBLEM_KINDS = ['wrong-answer', 'stuck', 'missing-question', 'slow', 'other'];

// The run-identity fields (audit 2026-10-08, finding 7; Contract 1): their exact shapes, since a
// review joins events by them. An event with one of these present but malformed is refused, not
// trimmed: a wrong run id or rules hash would join the wrong events.
const SETTINGS_KEYS = ['autoAdvance', 'autoFollowUps', 'autoPages', 'overwrite'];
// A fill's waits by what they were for (FillRunWaits in types.js, src/usage.js waitSummary; audit
// 2026-11-07, REC-09): at most 12 kinds, each named in lowercase words, with whole, non-negative
// counts and ms, its limits within its count and its slack within its ms. Anything else is dropped
// and named.
const WAIT_COUNTS = ['n', 'ms', 'limit', 'slack'];
export const fillWaits = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0 && Object.keys(v).length <= 12
  && Object.entries(v).every(([why, w]) => /^[a-z-]{1,20}$/.test(why) && !!w && typeof w === 'object' && !Array.isArray(w)
    && Object.keys(w).length === WAIT_COUNTS.length && WAIT_COUNTS.every((k) => Number.isSafeInteger(w[k]) && w[k] >= 0 && w[k] <= 86_400_000)
    && w.n > 0 && w.limit <= w.n && w.slack <= w.ms);

// A fill's ambiguous Continue (AmbiguousContinue in types.js; src/usage.js ambiguousContinue): counts and one flag.
export const ambiguousContinue = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === 5 && ['n', 'dialog', 'form', 'pair'].every((k) => Number.isSafeInteger(v[k]) && v[k] >= 0 && v[k] <= 50)
  && v.n >= 2 && typeof v.clickedDialog === 'boolean';

export const RUN_FIELDS = {
  run: (v) => typeof v === 'string' && /^[\w-]{8,64}$/.test(v),
  rules: (v) => typeof v === 'string' && /^[0-9a-f]{6,16}$/.test(v),
  // One carrier's own fingerprint (src/usage.js carrierRuleFiles; audit 2026-11-07, CARR-14).
  carrierRules: (v) => typeof v === 'string' && /^[0-9a-f]{6,16}$/.test(v),
  settings: (v) => !!v && typeof v === 'object' && !Array.isArray(v)
    && Object.keys(v).length === SETTINGS_KEYS.length && SETTINGS_KEYS.every((k) => typeof v[k] === 'boolean'),
  step: (v) => typeof v === 'string' && v.length <= 120,
  // agent defaults: the fingerprint of the defaults a fill ran with.
  ...AGENT_DEFAULT_RUN_FIELDS,
};

// A fill's timeline (TimelineEvent in types.js; src/kit/trace.js): the kit's waits, presses and
// answers, value free, its texts redacted by the panel (audit 2026-11-07, ENG-07).
const TIMELINE_TEXT = { what: 20, why: 40, ended: 20, button: 60, how: 10, key: 256, label: 120, kind: 30 };
const TIMELINE_NUMBER = ['at', 'ms'];
const TIMELINE_FLAG = ['ok', 'on'];
const TIMELINE_WHAT = ['wait', 'press', 'answer', 'run'];
export function validTimeline(v) {
  return Array.isArray(v) && v.length <= 40 && v.every((e) => !!e && typeof e === 'object' && !Array.isArray(e)
    && TIMELINE_WHAT.includes(e.what) && Number.isFinite(e.at) && Object.entries(e).every(([k, x]) => (Object.hasOwn(TIMELINE_TEXT, k) ? x === null || (typeof x === 'string' && x.length <= TIMELINE_TEXT[k])
      : TIMELINE_NUMBER.includes(k) ? Number.isFinite(x)
        : TIMELINE_FLAG.includes(k) ? typeof x === 'boolean'
          : k === 'held' && Array.isArray(x) && x.length <= 4 && x.every((h) => typeof h === 'string' && h.length <= 20))));
}

// The common fields' shapes (audit 2026-11-07, SRV-07), as the extension stamps them (log() in
// sidepanel/usage-log.js, the panel's pageOf): reviews group, join and order events by them, so an
// event with one out of its shape is refused, like a malformed run id, never stored with it or
// trimmed. null (no intake loaded, no carrier tab) is allowed for all but t. t: an ISO time in UTC,
// from 2025 to 30 days ahead of the server's clock (queued and re-uploaded events are older; a
// computer's clock may run a little ahead). agent: initials as typed (letters, digits, space, . '
// -; at most 12, the request's own limit). session: a UUID (startSession). intakeId: the intake
// PDF's SHA-256 (intakeSummary). carrier: a carrier id's shape (lowercase, at most 20), so a new
// carrier needs no server change. page: a page name or path (letters, digits and _ . : / ~ % + ( ) , -
// and space; at most 200). v: the extension's version number, or `dev` outside Chrome.
const EARLIEST_T = Date.parse('2025-01-01T00:00:00Z');
const T_AHEAD_MS = 30 * 24 * 60 * 60 * 1000;
const orNull = (test) => (v) => v === null || (typeof v === 'string' && test.test(v));
export const COMMON_SHAPES = {
  // Date.parse rolls an impossible date or time over (2025-02-30 is March 2, 24:00 the next day):
  // the time it reads must write back as the same date and time.
  t: (v, now = Date.now()) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(v)
    && Date.parse(v) >= EARLIEST_T && Date.parse(v) <= now + T_AHEAD_MS && new Date(Date.parse(v)).toISOString().slice(0, 19) === v.slice(0, 19),
  agent: orNull(/^[\p{L}\p{N} .'-]{1,12}$/u),
  session: orNull(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
  intakeId: orNull(/^[0-9a-f]{64}$/),
  carrier: orNull(/^[a-z][a-z0-9-]{0,19}$/),
  page: orNull(/^[\w .:/~%+(),-]{0,200}$/),
  v: orNull(/^(\d{1,4}(\.\d{1,6}){0,3}|dev)$/),
};
const COMMON_SAID = { agent: 'agent initials', session: 'session id', intakeId: 'intake fingerprint', carrier: 'carrier id', page: 'page name', v: 'version' };

// Where a filled answer came from: the rules' sources (SOURCES in src/plan.js), and, for agent
// defaults, a TNI standard the agent replaced with their own default.
export const FIELD_SOURCES = ['intake', 'derived', 'standard', 'fact', 'attestation', AGENT_DEFAULT_SOURCE];

// The business profile (intake_profile): no name, number, address, date of birth or VIN, and every
// value in its exact shape. A yes/no is true, false or null (unanswered, never No); a dollar amount
// is whole; USDOT, MC and FEIN are `given` (a valid number), `other` (something else written:
// "Pending", "Applied for") or `blank`. Text is bounded and never holds what could identify the
// client (ID_LIKE: an @; a date with /, - or . between its parts; seven or more digits, even with
// spaces, dashes, dots, slashes or brackets between them, as in a phone, SSN, licence or policy
// number; five digits in a row; a word of eight or more letters and digits mixed, as in a VIN). A
// limit may also be a limit as written (LIMIT: $1M CSL, $1,000,000, 1000000, $1M/$2M, 25/50/25,
// State Minimum), which can hold such digits. Both tests are the shared contract's
// (src/usage-schema.js), which src/usage.js applies before sending.
// A value that isn't in its shape is left out and its group named in `dropped`; a group that isn't
// the right kind of object or list is dropped whole.
export { ID_LIKE, LIMIT, PROFILE_UNITS };
const yesNo = (v) => v === null || typeof v === 'boolean';
const whole = (min, max) => (v) => v === null || (Number.isSafeInteger(v) && v >= min && v <= max);
const text = (max) => (v) => v === null || (typeof v === 'string' && v.length > 0 && v.length <= max && !ID_LIKE.test(v));
const limit = (max) => (v) => v === null || (typeof v === 'string' && v.length > 0 && v.length <= max && (LIMIT.test(v) || !ID_LIKE.test(v)));
const oneOf = (...values) => (v) => v === null || values.includes(v);
const usState = (v) => v === null || (typeof v === 'string' && /^[A-Z]{2}$/.test(v));
const usZip3 = (v) => v === null || (typeof v === 'string' && /^\d{3}$/.test(v));
const dollars = whole(0, 99_999_999);
const year = whole(1900, 2100);
const given = oneOf('given', 'other', 'blank');
const UNIT = { type: text(40), year, make: text(40), model: text(40), value: dollars };
export const PROFILE = {
  business: {
    state: usState, zip3: usZip3, businessClass: text(80), dot: given, mc: given, fein: given, dotWithin60Days: yesNo,
    yearsInBusiness: whole(0, 200), yearsExperience: whole(0, 100), ownerDrives: yesNo,
  },
  operations: {
    whatHaul: text(120), radius: text(40), radiusMiles: whole(0, 10_000), vehicleOwnership: text(40), personalUse: yesNo, usesEld: yesNo,
    eldBrand: text(60), needSr22: yesNo, filingsRequired: yesNo, filingsWhich: text(60), hazmat: yesNo, hazPlacard: yesNo,
    movingState: yesNo, teamDriving: yesNo, canadaLoads: yesNo, equipVehicle: dollars,
  },
  vehicles: [UNIT],
  trailers: [UNIT],
  trailerInfo: { ownership: text(40), hitch: text(40), interchange: yesNo, interchangeLimit: dollars, equipTrailer: dollars },
  drivers: [{
    age: whole(0, 120), licenseState: usState, cdl: yesNo, cdlYear: year, excluded: yesNo, maritalStatus: text(30),
    gender: oneOf('MALE', 'FEMALE'),
  }],
  coverage: {
    autoLiability: text(20), autoLiabLimit: limit(40), cargo: yesNo, cargoLimit: dollars, cargoDeductible: dollars,
    gl: yesNo, hasGl: yesNo, glLimit: limit(40), reeferBreakdown: yesNo, ntl: yesNo,
  },
  priorInsurance: [{ type: text(40), carrier: text(60), limit: limit(40), expires: (v) => v === null || v === 'none' || (typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)) }],
  hasClaims: yesNo,
};

// A profile value kept in its shape: { value, trimmed } (trimmed: something inside wasn't in its
// shape and was left out), or null when it isn't the right kind of object or list at all.
function keepShape(v, spec) {
  if (typeof spec === 'function') return spec(v) ? { value: v, trimmed: false } : null;
  if (Array.isArray(spec)) {
    if (!Array.isArray(v) || v.length > PROFILE_UNITS) return null;
    const items = v.map((x) => keepShape(x, spec[0]));
    return items.includes(null) ? null : { value: items.map((x) => x.value), trimmed: items.some((x) => x.trimmed) };
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const value = {};
  for (const [k, x] of Object.entries(v)) if (Object.hasOwn(spec, k) && spec[k](x)) value[k] = x;
  return { value, trimmed: Object.keys(value).length !== Object.keys(v).length };
}

// One token bucket per key: `size` at most, refilled at `perMinute`. take(key, n) spends n and
// answers 0, or, when the bucket holds less than n, spends nothing and answers the seconds to wait.
function rateLimiter({ size, perMinute }, clock) {
  const perMs = perMinute / 60_000;
  const buckets = new Map();
  return (key, n) => {
    const now = clock();
    const b = buckets.get(key) ?? { tokens: size, at: now };
    b.tokens = Math.min(size, b.tokens + Math.max(0, now - b.at) * perMs);
    b.at = now;
    // Most recently used last, so the first is the longest idle.
    buckets.delete(key);
    buckets.set(key, b);
    if (buckets.size > LIMIT_ADDRESSES) buckets.delete(buckets.keys().next().value);
    if (b.tokens >= n) { b.tokens -= n; return 0; }
    return Math.max(1, Math.ceil((n - b.tokens) / perMs / 1000));
  };
}

// Free bytes on the file system holding `dir`.
const freeSpaceOf = (dir) => () => {
  const s = fs.statfsSync(dir);
  return s.bavail * s.bsize;
};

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
export function createServer({ dataDir, token = '', adminToken = '', openaiKey = '', openaiUrl = 'https://api.openai.com/v1/responses',
  lunaDailyLimit = LUNA_DAILY_LIMIT, lunaDailyTokens = LUNA_DAILY_TOKENS, lunaTimeoutMs = LUNA_TIMEOUT_MS,
  decisionsUrl = DECISIONS_URL, decisionsDailyLimit = DECISIONS_DAILY_LIMIT, decisionsDailyTokens = DECISIONS_DAILY_TOKENS, decisionsTimeoutMs = DECISIONS_TIMEOUT_MS,
  googleAddressKey = '', googleAddressUrl, addressDailyLimit = addressDailyLimitFrom(undefined), addressTimeoutMs = ADDRESS_TIMEOUT_MS,
  fetchImpl = globalThis.fetch, dashboardToken = '', testIntakes = [], dashboardCacheMs = DASHBOARD_CACHE_MS, clock = Date.now,
  uploadLimits = UPLOAD_LIMITS, clientIpHeader = '', minFreeBytes = MIN_FREE_MB * MB, freeSpace = freeSpaceOf(dataDir), extensionIds = null } = {}) {
  const eventsDir = path.join(dataDir, 'events');
  fs.mkdirSync(eventsDir, { recursive: true });
  const requestLimit = rateLimiter(uploadLimits.requests, clock);
  const byteLimit = rateLimiter(uploadLimits.bytes, clock);
  // Who is uploading: behind a proxy that names the client (Railway's edge sets X-Real-IP, so the
  // image sets RATER_CLIENT_IP_HEADER=x-real-ip), that header's last value; otherwise the socket's.
  const ipHeader = clientIpHeader.toLowerCase();
  const clientIp = (req) => (ipHeader && String(req.headers[ipHeader] ?? '').split(',').at(-1)?.trim()) || req.socket.remoteAddress || '-';
  // Whether DATA_DIR is too full to take uploads: logged when it starts and when it ends. A free-space
  // reading that fails never stops uploads (the guard is a safeguard, the append still reports).
  let diskLow = false;
  let unreadableSaid = false;
  const tooFull = () => {
    if (!minFreeBytes) return false;
    let free;
    try { free = freeSpace(); } catch (e) {
      if (!unreadableSaid) logLine({ msg: `free space on ${dataDir} unreadable: uploads go on without the disk guard`, disk: 'unreadable', error: e?.name ?? 'error' }, 'error');
      unreadableSaid = true;
      return false;
    }
    const low = free < minFreeBytes;
    if (low !== diskLow) {
      const said = `free space on ${dataDir} is ${Math.round(free / MB)} MB, the guard ${Math.round(minFreeBytes / MB)} MB (RATER_MIN_FREE_MB)`;
      const sizes = { freeMB: Math.round(free / MB), guardMB: Math.round(minFreeBytes / MB) };
      if (low) logLine({ msg: `DISK LOW: ${said}: refusing uploads (507) until space is freed`, disk: 'low', ...sizes }, 'error');
      else logLine({ msg: `disk ok again: ${said}: taking uploads`, disk: 'ok', ...sizes });
      diskLow = low;
    }
    return low;
  };

  // Ids already stored, so retried uploads are ignored. Fine at pilot scale (a few million ids).
  // What it reads is flushed first: a line written before a failed flush is read as stored, and its
  // retry then answered 200 as a duplicate, so it must be on the disk (the review of #425). The
  // folder too, for a day file the failed upload created (on Linux; Windows opens no folder).
  const seen = new Set();
  for (const f of fs.readdirSync(eventsDir).filter((n) => n.endsWith('.jsonl'))) {
    const file = path.join(eventsDir, f);
    const fd = fs.openSync(file, 'r+'); // writable: Windows flushes no read-only handle
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line) continue;
      try { seen.add(JSON.parse(line).id); } catch { /* skip a torn last line */ }
    }
  }
  if (process.platform !== 'win32') {
    const dir = fs.openSync(eventsDir, 'r');
    try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
  }

  const matches = (req, secret) => {
    const given = Buffer.from(String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, ''));
    const want = Buffer.from(secret);
    return given.length === want.length && crypto.timingSafeEqual(given, want);
  };
  // No token configured: every upload is taken. The CLI allows that on loopback only (startupError);
  // a caller of createServer (tests, the e2e harness) binds 127.0.0.1 itself.
  const authorized = (req) => !token || matches(req, token);
  const isAdmin = (req) => !!adminToken && matches(req, adminToken);
  // The dashboard's password (HTTP Basic, so a browser asks for it; any user name), or the token
  // as a Bearer for scripts. Too short a token keeps the page off rather than easy to guess.
  const dashboardOn = dashboardToken.length >= MIN_DASHBOARD_TOKEN;
  const dashboardAuthorized = (req) => {
    if (!dashboardOn) return false;
    const header = String(req.headers.authorization ?? '');
    const basic = header.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i);
    const given = basic ? Buffer.from(basic[1], 'base64').toString('utf8').replace(/^[^:]*:/, '') : header.replace(/^Bearer\s+/i, '');
    const a = crypto.createHash('sha256').update(given).digest();
    const b = crypto.createHash('sha256').update(dashboardToken).digest();
    return crypto.timingSafeEqual(a, b);
  };
  const readRecent = eventReader(eventsDir);
  const dashboardPages = new Map();
  const dayFiles = () => fs.readdirSync(eventsDir).filter((n) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(n)).sort();

  function clean(e, agent) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) return { error: 'event is not an object' };
    // The schema it was logged under (src/usage-schema.js; none before 2026-11-07): one newer than
    // this server's may carry fields it would drop, so it is refused in words the extension knows
    // (sidepanel/usage-log.js keeps such an event and sends it again after the deploy).
    if (e.schema !== undefined) {
      if (!(Number.isSafeInteger(e.schema) && e.schema >= 1)) return { error: 'schema is not a valid schema version' };
      if (e.schema > SCHEMA_VERSION) return { error: `schema newer than server (${e.schema} > ${SCHEMA_VERSION})` };
    }
    // Own keys only: a type such as constructor or __proto__ is unknown, not Object.prototype's member.
    const keep = typeof e.type === 'string' && Object.hasOwn(EVENT_FIELDS, e.type) ? EVENT_FIELDS[e.type] : null;
    if (!keep) return { error: `unknown event type "${String(e.type).slice(0, 40)}"` };
    // The local test page (src/carriers.js `test`, localhost) is never a quote: refused, as before
    // a reviewer has to tell its fills from agents' (audit 2026-10-08: 453 such events).
    if (e.carrier === 'test') return { error: 'events from the local test page are not collected' };
    if (typeof e.id !== 'string' || !/^[\w-]{8,64}$/.test(e.id)) return { error: 'event id missing or invalid' };
    if (typeof e.t !== 'string' || Number.isNaN(Date.parse(e.t))) return { error: 'event time missing or invalid' };
    if (!COMMON_SHAPES.t(e.t)) return { error: 'event time is not an ISO time in UTC from 2025 to 30 days ahead' };
    for (const [k, said] of Object.entries(COMMON_SAID)) if (e[k] !== undefined && !COMMON_SHAPES[k](e[k])) return { error: `${k} is not a valid ${said}` };
    if (JSON.stringify(e).length > (e.type === 'page_layout' ? MAX_LAYOUT_BYTES : MAX_EVENT_BYTES) && e.type !== 'quote_summary' && e.type !== 'ai_context') return { error: 'event too large' };
    if (e.type === 'ai_context' && Buffer.byteLength(JSON.stringify(e), 'utf8') > MAX_CONTEXT_BYTES) return { error: 'event too large' };
    // A quote summary's limit is the bytes it is stored as (UTF-8): its text is the client's, in any script.
    if (e.type === 'quote_summary' && Buffer.byteLength(JSON.stringify(e), 'utf8') > MAX_SUMMARY_BYTES) return { error: 'event too large' };
    if (e.type === 'quote_summary' && !SUMMARY_SHAPE(e.summary)) return { error: 'quote_summary needs a summary in its shape' };
    const out = {};
    const allowed = new Set([...COMMON, ...keep]);
    for (const k of allowed) if (e[k] !== undefined) out[k] = e[k];
    // Older page_layout events used null when no step was recognized. Keep only that legacy
    // representation exempt; non-null steps still pass the ordinary shape check.
    for (const [k, valid] of Object.entries(RUN_FIELDS)) {
      if (k === 'step' && out.type === 'page_layout' && out.step === null) continue;
      if (out[k] !== undefined && keep.includes(k) && !valid(out[k])) return { error: `${k} is not a valid ${k === 'settings' ? 'settings object' : k === 'step' ? 'step name' : k === 'run' ? 'run id' : 'rules hash'}` };
    }
    // A re-upload of stored events (npm run push-logs) keeps what an earlier server dropped.
    const before = Array.isArray(e.dropped) ? e.dropped.filter((k) => typeof k === 'string' && DROPPED_NAME.test(k)) : [];
    const beforeMore = Number.isSafeInteger(e.droppedMore) && e.droppedMore > 0 ? e.droppedMore : 0;
    const dropped = Object.keys(e).filter((k) => !allowed.has(k) && k !== 'dropped' && k !== 'droppedMore' && e[k] !== undefined);
    const drop = (k) => { delete out[k]; dropped.push(k); };
    // An order number and a field key (an element id or name), nothing else in those places.
    if (out.seq !== undefined && !(Number.isSafeInteger(out.seq) && out.seq > 0)) drop('seq');
    if (out.key != null && !(typeof out.key === 'string' && out.key.length <= 256)) drop('key');
    // Which tab and vehicle/driver/trailer (t1, t2:v0, t2:tr0): an order number and an index, nothing else.
    if (out.view !== undefined && !(typeof out.view === 'string' && /^t\d{1,3}(:(?:v|d|tr)\d{1,3})?$/.test(out.view))) drop('view');
    // Historical AI evidence is a score, null (unavailable), or the original confidence enum.
    // It never becomes a place to retain arbitrary text from an older/malformed client.
    if (out.type === 'ai_decision') for (const k of ['probability', 'support', 'evidenceProbability', 'confidence']) {
      if (out[k] !== undefined && !(out[k] === null || (typeof out[k] === 'number' && Number.isFinite(out[k]) && out[k] >= 0 && out[k] <= 1)
        || (k === 'confidence' && ['high', 'medium', 'low'].includes(out[k])))) drop(k);
    }
    if (out.type === 'ai_decision' && out.ruleIds !== undefined && !(Array.isArray(out.ruleIds) && out.ruleIds.length <= 12
      && out.ruleIds.every((id) => typeof id === 'string' && id.length <= 80 && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(id)))) drop('ruleIds');
    if (out.type === 'ai_leave' && out.leaveWhy !== undefined && !AI_LEAVE_WHY.includes(out.leaveWhy)) drop('leaveWhy');
    // Which model answered a page review, a group of it or a pick (none before schema 13: Luna).
    if ((out.type === 'ai_suggest' || out.type === 'ai_context' || out.type === 'ai_decision') && out.engine !== undefined && out.engine !== 'luna' && out.engine !== 'decisions') drop('engine');
    if (out.type === 'ai_context') {
      // What the model saw and answered: objects (or null for a call not made or not read), never text in
      // their place; each question's code and key by its id in the request (f1, f2, …).
      const plain = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
      for (const k of ['request', 'answer', 'check']) if (out[k] !== undefined && !(out[k] === null || plain(out[k]))) drop(k);
      const ref = (r) => plain(r) && Object.keys(r).every((k) => k === 'q' || k === 'key')
        && (r.q == null || (typeof r.q === 'string' && r.q.length <= 80)) && (r.key == null || (typeof r.key === 'string' && r.key.length <= 256));
      if (out.refs !== undefined && !(plain(out.refs) && Object.keys(out.refs).length <= 50 && Object.entries(out.refs).every(([id, r]) => /^f\d{1,3}$/.test(id) && ref(r)))) drop('refs');
      if (out.error !== undefined && !(out.error === null || (typeof out.error === 'string' && out.error.length <= 200))) drop('error');
      if (out.truncated !== undefined && out.truncated !== true) drop('truncated');
      if (out.crossCheck !== undefined && !(plain(out.crossCheck) && Object.keys(out.crossCheck).length <= 50
        && Object.entries(out.crossCheck).every(([id, v]) => /^f\d{1,3}$/.test(id) && typeof v === 'boolean'))) drop('crossCheck');
      if (out.promptHash !== undefined && !(typeof out.promptHash === 'string' && /^[0-9a-f]{12}$/.test(out.promptHash))) drop('promptHash');
    }
    if (out.type === 'ai_audit') {
      if (out.model !== undefined && !(out.model === null || (typeof out.model === 'string' && out.model.length <= 60))) drop('model');
      for (const k of ['ms', 'checked', 'flagged', 'tokensIn', 'tokensOut', 'cachedTokens', 'modelCalls']) {
        if (out[k] !== undefined && !(Number.isSafeInteger(out[k]) && out[k] >= 0 && out[k] <= 100_000_000)) drop(k);
      }
      if (out.riskScore !== undefined && !(out.riskScore === null || (Number.isSafeInteger(out.riskScore) && out.riskScore >= 0 && out.riskScore <= 4))) drop('riskScore');
      if (out.riskConfidence !== undefined && !(out.riskConfidence === null || (typeof out.riskConfidence === 'number' && Number.isFinite(out.riskConfidence) && out.riskConfidence >= 0 && out.riskConfidence <= 1))) drop('riskConfidence');
      if (out.codes !== undefined && !(Array.isArray(out.codes) && out.codes.length <= 40 && out.codes.every((c) => typeof c === 'string' && /^[a-z0-9_.-]{1,60}$/i.test(c)))) drop('codes');
      if (out.error !== undefined && !(out.error === null || (typeof out.error === 'string' && out.error.length <= 200))) drop('error');
    }
    if (out.type === 'ai_audit_dismissed') {
      if (out.codes !== undefined && !(Array.isArray(out.codes) && out.codes.length <= 40 && out.codes.every((c) => typeof c === 'string' && /^[a-z0-9_.-]{1,60}$/i.test(c)))) drop('codes');
      if (out.riskScore !== undefined && !(out.riskScore === null || (Number.isSafeInteger(out.riskScore) && out.riskScore >= 0 && out.riskScore <= 4))) drop('riskScore');
    }
    if (out.test !== undefined && typeof out.test !== 'boolean') drop('test');
    // A fill's timeline (fill_run, fill_error): at most 40 value-free events of the kit's (TimelineEvent).
    if (out.timeline !== undefined && !validTimeline(out.timeline)) drop('timeline');
    if (out.type === 'agent_click' && out.text !== undefined && !(typeof out.text === 'string' && out.text.length <= 60)) drop('text');
    // A problem report's words, at most the panel's 1,000 characters (audit 2026-11-07, SRV-04).
    if (out.type === 'problem_report' && out.text !== undefined && !(typeof out.text === 'string' && out.text.length <= 1000)) drop('text');
    if (out.type === 'problem_report') {
      if (out.blockerList !== undefined && !(Array.isArray(out.blockerList) && out.blockerList.length <= 12 && out.blockerList.every((b) => typeof b === 'string' && b.length <= 120))) drop('blockerList');
      if (out.since !== undefined && !(Number.isSafeInteger(out.since) && out.since >= 0)) drop('since');
      // What kind of problem, from the panel's list (audit 2026-11-07, LEARN-14).
      if (out.kind !== undefined && !PROBLEM_KINDS.includes(out.kind)) drop('kind');
    }
    if (out.source !== undefined && !FIELD_SOURCES.includes(out.source)) drop('source');
    const fillField = out.type === 'fill_field' || out.type === 'fill_stale_field';
    for (const k of ['standard', 'manualOnly', 'review', 'edited']) if (out[k] !== undefined && fillField && typeof out[k] !== 'boolean') drop(k);
    // What the answer's rule means (its concept, its TNI rulebook entry): rule names, never text.
    for (const k of ['concept', 'tni']) if (fillField && out[k] !== undefined && !(typeof out[k] === 'string' && out[k].length <= 80 && /^[\w.:-]+$/.test(out[k]))) drop(k);
    // Why a fill's answer failed, as a code (types.js FailCode): words and dots, never text.
    if (fillField && out.code !== undefined && !(typeof out.code === 'string' && /^[a-z]+\.[a-z-]{1,30}$/.test(out.code))) drop('code');
    if (out.background !== undefined && out.background !== true) drop('background');
    if (out.hiddenMs !== undefined && !(Number.isSafeInteger(out.hiddenMs) && out.hiddenMs > 0 && out.hiddenMs <= 86_400_000)) drop('hiddenMs');
    if (out.waits !== undefined && !fillWaits(out.waits)) drop('waits');
    if (out.retried !== undefined && out.retried !== true) drop('retried');
    if (out.ambiguousContinue !== undefined && !ambiguousContinue(out.ambiguousContinue)) drop('ambiguousContinue');
    if (out.type === 'check_dismissed' && out.mark !== undefined && !(out.mark === null || (typeof out.mark === 'string' && /^[a-z-]{1,20}$/.test(out.mark)))) drop('mark');
    if (out.install !== undefined && !(typeof out.install === 'string' && /^[0-9a-f-]{36}$/.test(out.install))) drop('install');
    if (out.platform !== undefined && !(out.platform && typeof out.platform === 'object' && !Array.isArray(out.platform) && Object.keys(out.platform).every((k) => ['os', 'chrome'].includes(k))
      && (out.platform.os === null || (typeof out.platform.os === 'string' && out.platform.os.length <= 20))
      && (out.platform.chrome === null || (Number.isSafeInteger(out.platform.chrome) && out.platform.chrome > 0 && out.platform.chrome < 1000)))) drop('platform');
    if (out.type === 'usage_lost' && out.count !== undefined && !(Number.isSafeInteger(out.count) && out.count > 0)) drop('count');
    // agent defaults: a list of defaults out of its shape goes whole.
    cleanAgentDefaults(out, drop);
    if (out.type === 'agent_settings') {
      const v = out.values;
      const ok = !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length <= 12
        && Object.entries(v).every(([k, x]) => /^[a-zA-Z]{1,24}$/.test(k) && (typeof x === 'boolean' || (k === 'uploads' && ['central', 'other', 'off'].includes(x))));
      if (v !== undefined && !ok) drop('values');
      if (out.reason !== undefined && !['intake', 'opened', 'changed'].includes(out.reason)) drop('reason');
      if (out.changed !== undefined && !(typeof out.changed === 'string' && /^[a-zA-Z,]{1,60}$/.test(out.changed))) drop('changed');
    }
    // A page's messages: at most 40 lines of at most 200 characters.
    if (out.messages !== undefined && !(Array.isArray(out.messages) && out.messages.length <= 40 && out.messages.every((m) => typeof m === 'string' && m.length <= 200))) drop('messages');
    // A crash: where, a bounded message, and frames inside the extension's files only.
    if (out.type === 'client_error') {
      if (out.where !== undefined && !['panel', 'recorder', 'plan'].includes(out.where)) drop('where');
      for (const k of ['concept', 'q']) if (out[k] !== undefined && !(typeof out[k] === 'string' && out[k].length <= 80 && /^[\w.:-]+$/.test(out[k]))) drop(k);
      if (out.error !== undefined && !(typeof out.error === 'string' && out.error.length <= 300)) drop('error');
      if (out.stack !== undefined && !(Array.isArray(out.stack) && out.stack.length <= 4 && out.stack.every((x) => typeof x === 'string' && x.length <= 160 && /^[\w./-]+:\d+:\d+$/.test(x)))) drop('stack');
    }
    if (out.type === 'quote_premium') {
      // A premium without its total says nothing: refused, so the loss is counted.
      if (!(typeof out.total === 'number' && Number.isFinite(out.total) && out.total > 0 && out.total < 100_000_000)) return { error: 'quote_premium needs a total' };
      const amount = (x) => x === null || (typeof x === 'number' && Number.isFinite(x) && x > 0 && x < 100_000_000);
      const count = (max) => (x) => x === null || (Number.isSafeInteger(x) && x > 0 && x <= max);
      /** @type {[string, (x: any) => boolean][]} */
      const checks = [['total', amount], ['dueToday', amount], ['payment', amount], ['termMonths', count(36)], ['payments', count(60)]];
      for (const [k, ok] of checks) if (out[k] !== undefined && !ok(out[k])) drop(k);
    }
    if (out.type === 'intake_profile') {
      for (const group of Object.keys(PROFILE)) {
        if (out[group] === undefined) continue;
        const kept = keepShape(out[group], PROFILE[group]);
        if (!kept) drop(group);
        else { out[group] = kept.value; if (kept.trimmed) dropped.push(group); }
      }
    }
    // Which copy and commit logged it (scripts/package.mjs): those values, nothing else in their place.
    if (out.channel !== undefined && !['store', 'unpacked', 'source'].includes(out.channel)) drop('channel');
    if (out.commit !== undefined && !(typeof out.commit === 'string' && /^[0-9a-f]{7,12}(\+dirty)?$/.test(out.commit))) drop('commit');
    // Their names only, never their values; anything that doesn't look like a field name is counted.
    if (dropped.length || before.length || beforeMore) {
      const valid = dropped.filter((k) => DROPPED_NAME.test(k));
      const names = [...new Set([...before, ...valid])];
      out.dropped = names.slice(0, MAX_DROPPED);
      const more = beforeMore + (dropped.length - valid.length) + (names.length - out.dropped.length);
      if (more) out.droppedMore = more;
    }
    // Layouts: never keep option lists or picks naming agency staff (agent of record, producer codes).
    if (out.type === 'page_layout' && Array.isArray(out.fields)) {
      out.fields = out.fields.map((f) => (/agent|producer/i.test(f?.label ?? '') ? { ...f, options: undefined, selected: undefined } : f));
    }
    out.agent ??= agent ?? null;
    return { event: out };
  }

  function store(events) {
    const receivedAt = new Date().toISOString();
    const file = path.join(eventsDir, `${receivedAt.slice(0, 10)}.jsonl`);
    const lines = events.map((e) => JSON.stringify({ ...e, receivedAt })).join('\n');
    if (!lines) return receivedAt;
    // On the disk before the 200 (audit 2026-11-07, SRV-05): the extension deletes its copy on that
    // answer, so a crash between the write and the disk would lose the events for good. A day's
    // first upload creates its file, whose name is in the folder: the folder is flushed too, or the
    // file could be gone after a crash (on Linux, where the server runs; Windows opens no folder).
    // On every upload, not only the one that created the file: one whose folder flush failed was a
    // 500, and its retry finds the file there already (the review of #425).
    const fd = fs.openSync(file, 'a');
    try {
      fs.appendFileSync(fd, `${lines}\n`);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    if (process.platform !== 'win32') {
      const dir = fs.openSync(eventsDir, 'r');
      try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
    }
    return receivedAt;
  }

  // Browsers may ask permission (CORS preflight) before an extension posts JSON. Only browser
  // extensions get it, and with `extensionIds` (RATER_EXTENSION_IDS) only those Chrome extensions;
  // web pages still can't send or read anything. Access from a page to a server on a private
  // network is allowed only when the browser asks for it (a server on this computer), so a public
  // server never says it (audit 2026-11-07, SRV-16).
  const corsHeaders = (req) => {
    const origin = String(req.headers.origin ?? '');
    const m = origin.match(/^(chrome|moz)-extension:\/\/([a-z0-9-]+)$/i);
    if (!m) return {};
    if (extensionIds && !(m[1].toLowerCase() === 'chrome' && extensionIds.includes(m[2].toLowerCase()))) return {};
    const privateNetwork = String(req.headers['access-control-request-private-network'] ?? '').toLowerCase() === 'true';
    return {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'POST, GET',
      'access-control-allow-headers': 'content-type, authorization',
      ...(privateNetwork ? { 'access-control-allow-private-network': 'true' } : {}),
      'access-control-max-age': '600',
      vary: 'origin',
    };
  };

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
    res.end(JSON.stringify(body));
  };

  // Luna today (UTC day): requests and tokens, so a leaked upload token can't spend more than the
  // limit and the budget. Kept on the volume (DATA_DIR/luna/<day>.json, counts only), so a restart
  // or redeploy goes on from the day's count (audit 2026-11-07, SRV-12). Written whole to a
  // temporary file and renamed, so a crash never leaves half a file; one that can't be read or
  // written is logged, and the count goes on in memory.
  const lunaDir = path.join(dataDir, 'luna');
  const lunaFile = (day) => path.join(lunaDir, `${day}.json`);
  const LUNA_COUNTS = ['requests', 'inputTokens', 'outputTokens', 'estimated'];
  const lunaDay = { day: '', requests: 0, inputTokens: 0, outputTokens: 0, estimated: 0 };
  const lunaToday = () => {
    const day = new Date().toISOString().slice(0, 10);
    if (lunaDay.day === day) return lunaDay;
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(lunaFile(day), 'utf8')); } catch (e) {
      if (e?.code !== 'ENOENT') logLine({ msg: `Luna usage for ${day} unreadable (${e?.name ?? 'error'}): counting from 0`, luna: 'usage unreadable', day, error: e?.name ?? 'error' }, 'error');
    }
    Object.assign(lunaDay, { day }, ...LUNA_COUNTS.map((k) => ({ [k]: Number.isSafeInteger(saved?.[k]) && saved[k] >= 0 ? saved[k] : 0 })));
    return lunaDay;
  };
  const saveLuna = () => {
    try {
      fs.mkdirSync(lunaDir, { recursive: true });
      const tmp = `${lunaFile(lunaDay.day)}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(['day', ...LUNA_COUNTS].map((k) => [k, lunaDay[k]]))));
      fs.renameSync(tmp, lunaFile(lunaDay.day));
    } catch (e) {
      logLine({ msg: 'Luna usage not saved: the count goes on in memory', luna: 'usage not saved', error: e?.name ?? 'error' }, 'error');
    }
  };
  const lunaTokens = () => lunaDay.inputTokens + lunaDay.outputTokens;
  const lunaSaid = () => ({ requests: lunaDay.requests, limit: lunaDailyLimit, tokens: lunaTokens(), budget: lunaDailyTokens });
  // A whole number of tokens OpenAI says it used, or null.
  const tokenCount = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null);
  async function askLuna(body, done, res) {
    const problem = lunaRequestError(body);
    if (problem) return done(400, { error: problem });
    const day = lunaToday();
    if (day.requests >= lunaDailyLimit || lunaTokens() >= lunaDailyTokens) {
      res.setHeader('retry-after', '3600');
      return day.requests >= lunaDailyLimit
        ? done(429, { error: 'daily Luna limit reached' }, { luna: 'limit', ...lunaSaid() })
        : done(429, { error: 'daily Luna token budget reached' }, { luna: 'budget', ...lunaSaid() });
    }
    // Counted before the call: a request OpenAI refuses or doesn't answer still counts.
    day.requests++;
    saveLuna();
    let upstream;
    // One wait for the whole answer, its body included: headers in time and a body still coming
    // when it ends is a 504 too (CodeRabbit on #416), not an unreadable answer or OpenAI's status.
    const signal = AbortSignal.timeout(lunaTimeoutMs);
    const gaveUp = () => done(504, { error: 'OpenAI did not answer' }, { luna: 'no answer', error: signal.reason?.name ?? 'error' });
    try {
      upstream = await fetchImpl(openaiUrl, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${openaiKey}` },
        body: JSON.stringify(body), signal });
    } catch (e) {
      return done(504, { error: 'OpenAI did not answer' }, { luna: 'no answer', error: e?.name ?? 'error' });
    }
    // OpenAI's error bodies can echo the request: only the status goes back, and only its error code
    // (an identifier such as insufficient_quota) is read, for the mapping and the log. The server's
    // own key refused (401/403/404) or out of credit or over its budget (429 insufficient_quota) is
    // 424, so the panel tells the agent to tell TNI, not to check a key they don't have or retry.
    if (!upstream.ok) {
      let code = '';
      try { const e = (await upstream.json())?.error?.code; if (typeof e === 'string' && /^[a-z0-9_]{1,40}$/.test(e)) code = e; } catch {
        if (signal.aborted) return gaveUp();
        /* no JSON */
      }
      const status = [401, 403, 404].includes(upstream.status) || code === 'insufficient_quota' ? 424 : upstream.status;
      const retry = upstream.headers.get('retry-after');
      if (retry && status !== 424) res.setHeader('retry-after', retry);
      return done(status, { error: `OpenAI returned HTTP ${upstream.status}` }, { luna: 'upstream', upstream: upstream.status, ...(code ? { code } : {}) });
    }
    let json;
    try { json = await upstream.json(); } catch { return signal.aborted ? gaveUp() : done(502, { error: 'OpenAI sent an unreadable answer' }, { luna: 'unreadable' }); }
    // What it cost: OpenAI's usage counts (never the answer). An answer without them is counted at
    // the most it could have cost: a token is at least one byte of the request as sent (a token per
    // 4 characters undercounted other scripts and punctuation: CodeRabbit on #375), plus the
    // message framing, and the output bound.
    const used = { input: tokenCount(json?.usage?.input_tokens), output: tokenCount(json?.usage?.output_tokens) };
    const estimated = used.input === null || used.output === null;
    if (estimated) Object.assign(used, { input: Buffer.byteLength(JSON.stringify(body)) + LUNA_FRAME_TOKENS, output: body.max_output_tokens });
    // The day may have turned during the call: the tokens go on the day it is now.
    const now = lunaToday();
    now.inputTokens += used.input;
    now.outputTokens += used.output;
    if (estimated) now.estimated++;
    saveLuna();
    done(200, json, { luna: 'answered', ...lunaSaid(), in: used.input, out: used.output, ...(estimated ? { estimated: true } : {}) });
  }

  // OpenAI Decisions today (UTC day): requests and input tokens persisted in DATA_DIR/decisions/<day>.json.
  // Mirrors /v1/luna: counts only, never stores or logs request or response bodies.
  const decisionsDir = path.join(dataDir, 'decisions');
  const decisionsFile = (day) => path.join(decisionsDir, `${day}.json`);
  const DECISIONS_COUNTS = ['requests', 'inputTokens', 'estimated'];
  const decisionsDay = { day: '', requests: 0, inputTokens: 0, estimated: 0 };
  const decisionsToday = () => {
    const day = new Date().toISOString().slice(0, 10);
    if (decisionsDay.day === day) return decisionsDay;
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(decisionsFile(day), 'utf8')); } catch (e) {
      if (e?.code !== 'ENOENT') logLine({ msg: `Decisions usage for ${day} unreadable (${e?.name ?? 'error'}): counting from 0`, decisions: 'usage unreadable', day, error: e?.name ?? 'error' }, 'error');
    }
    Object.assign(decisionsDay, { day }, ...DECISIONS_COUNTS.map((k) => ({ [k]: Number.isSafeInteger(saved?.[k]) && saved[k] >= 0 ? saved[k] : 0 })));
    return decisionsDay;
  };
  const saveDecisions = () => {
    try {
      fs.mkdirSync(decisionsDir, { recursive: true });
      const tmp = `${decisionsFile(decisionsDay.day)}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(['day', ...DECISIONS_COUNTS].map((k) => [k, decisionsDay[k]]))));
      fs.renameSync(tmp, decisionsFile(decisionsDay.day));
    } catch (e) {
      logLine({ msg: 'Decisions usage not saved: the count goes on in memory', decisions: 'usage not saved', error: e?.name ?? 'error' }, 'error');
    }
  };
  const decisionsSaid = () => ({ requests: decisionsDay.requests, limit: decisionsDailyLimit, tokens: decisionsDay.inputTokens, budget: decisionsDailyTokens });
  async function askDecisions(body, done, res) {
    const problem = decisionsRequestError(body);
    if (problem) return done(400, { error: problem });
    const day = decisionsToday();
    if (day.requests >= decisionsDailyLimit || day.inputTokens >= decisionsDailyTokens) {
      res.setHeader('retry-after', '3600');
      return day.requests >= decisionsDailyLimit
        ? done(429, { error: 'daily Decisions limit reached' }, { decisions: 'limit', ...decisionsSaid() })
        : done(429, { error: 'daily Decisions token budget reached' }, { decisions: 'budget', ...decisionsSaid() });
    }
    day.requests++;
    saveDecisions();
    let upstream;
    const signal = AbortSignal.timeout(decisionsTimeoutMs);
    const gaveUp = () => done(504, { error: 'OpenAI Decisions did not answer' }, { decisions: 'no answer', error: signal.reason?.name ?? 'error' });
    try {
      upstream = await fetchImpl(decisionsUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${openaiKey}` },
        body: JSON.stringify(body),
        signal,
      });
    } catch (e) {
      return done(504, { error: 'OpenAI Decisions did not answer' }, { decisions: 'no answer', error: e?.name ?? 'error' });
    }
    if (!upstream.ok) {
      let code = '';
      try {
        const e = (await upstream.json())?.error?.code;
        if (typeof e === 'string' && /^[a-z0-9_]{1,40}$/i.test(e)) code = e;
      } catch {
        if (signal.aborted) return gaveUp();
      }
      const status = [401, 403, 404].includes(upstream.status) || code === 'insufficient_quota' ? 424 : upstream.status;
      const retry = upstream.headers.get('retry-after');
      if (retry && status !== 424) res.setHeader('retry-after', retry);
      return done(status, { error: `OpenAI Decisions returned HTTP ${upstream.status}` }, { decisions: 'upstream', upstream: upstream.status, ...(code ? { code } : {}) });
    }
    let json;
    try { json = await upstream.json(); } catch { return signal.aborted ? gaveUp() : done(502, { error: 'OpenAI Decisions sent an unreadable answer' }, { decisions: 'unreadable' }); }
    const measured = tokenCount(json?.usage?.input_tokens) ?? tokenCount(json?.usage?.total_tokens);
    const estimated = measured === null;
    const inputTokens = estimated ? Buffer.byteLength(JSON.stringify(body)) + LUNA_FRAME_TOKENS : measured;
    const now = decisionsToday();
    now.inputTokens += inputTokens;
    if (estimated) now.estimated++;
    saveDecisions();
    done(200, json, { decisions: 'answered', ...decisionsSaid(), in: inputTokens, ...(estimated ? { estimated: true } : {}) });
  }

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
  const metrics = {
    startedAt: new Date().toISOString(), requests: {}, exceptions: 0,
    events: { accepted: 0, duplicates: 0, rejected: 0, withDropped: 0, lastStoredAt: null },
    rejects: {},
  };
  const routeOf = (req) => { try { const p = new URL(req.url, 'http://x').pathname; return ROUTES.has(p) ? p : 'other'; } catch { return 'other'; } };
  const countRequest = (route, status) => {
    const byStatus = (metrics.requests[route] ??= {});
    byStatus[status] = (byStatus[status] ?? 0) + 1;
  };
  const countReject = (error) => {
    const k = reasonKey(error);
    const key = Object.hasOwn(metrics.rejects, k) || Object.keys(metrics.rejects).length < MAX_REASONS ? k : 'other';
    metrics.rejects[key] = (metrics.rejects[key] ?? 0) + 1;
  };
  const health = () => {
    let freeMB = null;
    try { freeMB = Math.round(freeSpace() / MB); } catch { /* unreadable: null */ }
    const luna = openaiKey ? { ...lunaToday(), limit: lunaDailyLimit, budget: lunaDailyTokens } : null;
    const decisions = openaiKey ? { ...decisionsToday(), limit: decisionsDailyLimit, budget: decisionsDailyTokens } : null;
    return { ...metrics, uptimeS: Math.round((Date.now() - Date.parse(metrics.startedAt)) / 1000), disk: { freeMB, guardMB: Math.round(minFreeBytes / MB) }, luna, decisions };
  };

  // One request's exception is that request's 500, never the end of the server (audit 2026-11-07,
  // SRV-01: a single request used to stop it for every agent). The log gets the error's name and
  // where it was thrown, not its message.
  // A 500 it answers is counted and logged with its status and time like any answer; one that came
  // after the answer had begun (an export streaming out) only closes the connection.
  const failed = (req, res, e) => {
    const where = framesOf(e, 2);
    const route = routeOf(req);
    metrics.exceptions++;
    const line = { msg: 'request failed', method: req.method, route, error: e?.name ?? 'error', ...(where ? { where } : {}) };
    if (res.headersSent) {
      logLine(line, 'error');
      res.destroy();
      return;
    }
    send(res, 500, { error: 'server error' }, corsHeaders(req));
    countRequest(route, 500);
    const started = arrived.get(res);
    logLine({ ...line, status: 500, ...(started === undefined ? {} : { ms: Date.now() - started }) }, 'error');
  };
  // When each request arrived, for its 500's `ms`.
  const arrived = new WeakMap();
  // A request callback (sync or async) with that guard.
  const guarded = (req, res, fn) => (...args) => {
    try {
      const out = fn(...args);
      if (out && typeof out.catch === 'function') out.catch((e) => failed(req, res, e));
    } catch (e) { failed(req, res, e); }
  };

  return http.createServer((req, res) => guarded(req, res, respond)(req, res));

  function respond(req, res) {
    const started = Date.now();
    arrived.set(res, started);
    const cors = corsHeaders(req);
    const route = routeOf(req);
    // Every answer is logged and counted once, with what it was about (`fields`).
    const logged = (status, fields = {}) => {
      countRequest(route, status);
      logLine({ method: req.method, route, status, ms: Date.now() - started, ...fields }, status >= 500 ? 'error' : 'info');
    };
    const done = (status, body, fields = {}) => {
      send(res, status, body, cors);
      logged(status, fields);
    };
    // A request target that isn't a URL (GET http://[::1/) is the client's mistake, before any check.
    let url;
    try { url = new URL(req.url, 'http://x'); } catch { return done(400, { error: 'bad request target' }); }

    if (req.method === 'OPTIONS') {
      if (!cors['access-control-allow-origin']) return done(403, { error: 'not allowed' });
      res.writeHead(204, cors);
      res.end();
      logged(204);
      return;
    }
    // Public privacy policy page (linked from the Chrome Web Store listing).
    if (req.method === 'GET' && url.pathname === '/privacy') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=3600' });
      res.end(fs.readFileSync(new URL('./privacy.html', import.meta.url)));
      logged(200);
      return;
    }
    // What the daily server check reads (scripts/lib/central.mjs: `server`) and the panel's "is it
    // there" probe need, for anyone; how many events are stored, for TNI only.
    if (req.method === 'GET' && url.pathname === '/v1/health') {
      return done(200, { ok: true, server: SERVER_HASH, schema: SCHEMA_VERSION, ...(isAdmin(req) ? { events: seen.size, metrics: health() } : {}) });
    }
    // The maintainer's usage page: 404 when it is off, so the server says nothing of it.
    if (url.pathname === '/dashboard') {
      if (!dashboardOn) return done(404, { error: 'not found' });
      if (req.method !== 'GET') return done(405, { error: 'use GET' });
      if (!dashboardAuthorized(req)) {
        res.setHeader('www-authenticate', 'Basic realm="Rater usage", charset="UTF-8"');
        return done(401, { error: 'dashboard password required' });
      }
      const window = url.searchParams.get('window') ?? '7d';
      if (!Object.hasOwn(WINDOWS, window)) return done(400, { error: `window must be ${Object.keys(WINDOWS).join(', ')}` });
      const includeTests = url.searchParams.get('tests') === '1';
      const now = clock();
      const paused = url.searchParams.get('pause') === '1';
      const key = `${window}|${includeTests}|${paused}`;
      let page = dashboardPages.get(key);
      if (!page || now - page.at >= dashboardCacheMs) {
        // A page that can't be built is a 500, never an exception that stops the server.
        try {
          page = { at: now, html: renderDashboard(summarize(readRecent(Math.max(...Object.values(WINDOWS)) + 1, now), { now, window, includeTests, testIntakes }), { refreshSeconds: paused ? 0 : 60 }) };
        } catch (e) {
          return done(500, { error: 'could not build the dashboard' }, { error: e?.name ?? 'error' });
        }
        dashboardPages.set(key, page);
      }
      res.writeHead(200, { ...PAGE_HEADERS });
      res.end(page.html);
      logged(200, { window, tests: includeTests, cached: page.at !== now });
      return;
    }
    // Which quoted clients bought (server/sales.mjs): the last push, drawn on each request.
    if (url.pathname === '/dashboard/sales') {
      if (!dashboardOn) return done(404, { error: 'not found' });
      if (req.method !== 'GET') return done(405, { error: 'use GET' });
      if (!dashboardAuthorized(req)) {
        res.setHeader('www-authenticate', 'Basic realm="Rater usage", charset="UTF-8"');
        return done(401, { error: 'dashboard password required' });
      }
      let html;
      try {
        const push = readSales(dataDir);
        const window = url.searchParams.get('window');
        html = renderSales(push ? summarizeSales(push) : null, {
          now: clock(), returnWindow: window && Object.hasOwn(WINDOWS, window) ? window : undefined,
          includeTests: url.searchParams.get('tests') === '1', paused: url.searchParams.get('pause') === '1',
        });
      } catch (e) {
        return done(500, { error: 'could not build the sales page' }, { error: e?.name ?? 'error' });
      }
      res.writeHead(200, { ...PAGE_HEADERS });
      res.end(html);
      logged(200);
      return;
    }
    // The warehouse's sales rows (npm run push-sales), for the admin only: kept whole or not at all.
    if (url.pathname === '/v1/sales') {
      if (req.method !== 'PUT') return done(405, { error: 'use PUT' });
      if (!isAdmin(req)) return done(401, { error: 'admin token required' });
      if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) return done(415, { error: 'send application/json' });
      let size = 0;
      const chunks = [];
      req.on('data', guarded(req, res, (c) => {
        size += c.length;
        if (size > MAX_SALES_BYTES) { done(413, { error: 'request too large' }); req.destroy(); return; }
        chunks.push(c);
      }));
      req.on('end', guarded(req, res, () => {
        if (res.writableEnded) return;
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return done(400, { error: 'body is not valid JSON' }); }
        const { push, error } = salesPushFrom(body, new Date(clock()).toISOString());
        if (error) return done(400, { error });
        try { storeSales(dataDir, push); } catch (e) {
          return done(500, { error: 'could not store sales' }, { error: e?.name ?? 'error', code: typeof e?.code === 'string' ? e.code : undefined });
        }
        done(200, { rows: push.rows.length }, { rows: push.rows.length });
      }));
      return;
    }
    if (req.method === 'GET' && (url.pathname === '/v1/days' || url.pathname === '/v1/export')) {
      if (!isAdmin(req)) return done(401, { error: 'admin token required' });
      if (url.pathname === '/v1/days') {
        return done(200, { days: dayFiles().map((f) => ({ day: f.slice(0, 10), bytes: fs.statSync(path.join(eventsDir, f)).size })) });
      }
      const since = url.searchParams.get('since') ?? '0000-00-00';
      const until = url.searchParams.get('until') ?? '9999-99-99';
      if (![since, until].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))) return done(400, { error: 'since/until must be YYYY-MM-DD' });
      // Streamed one day file after another, never the whole history in memory (it reached 236 MB by
      // 2026-12, and a client reading it as one string fails near 512 MB: scout review 2026-12-11),
      // and gzipped for a client that accepts it. Each day is sent as it was when the export began
      // (today's file grows meanwhile), and x-export-bytes says how much that is, so a client can
      // tell an export cut off at a line's end from a whole one.
      const days = dayFiles().filter((f) => f.slice(0, 10) >= since && f.slice(0, 10) <= until)
        .map((f) => ({ file: path.join(eventsDir, f), bytes: fs.statSync(path.join(eventsDir, f)).size }));
      const bytes = days.reduce((n, d) => n + d.bytes, 0);
      const gzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
      res.writeHead(200, {
        'content-type': 'application/x-ndjson', 'cache-control': 'no-store', 'x-export-bytes': String(bytes), 'x-export-days': String(days.length),
        ...(gzip ? { 'content-encoding': 'gzip', vary: 'accept-encoding' } : { 'content-length': String(bytes) }),
      });
      const body = Readable.from((async function* exportDays() {
        for (const d of days) if (d.bytes > 0) yield* fs.createReadStream(d.file, { start: 0, end: d.bytes - 1 });
      })());
      /** @param {NodeJS.ErrnoException | null} err */
      const sent = (err) => {
        if (err) logLine({ method: req.method, route, status: 200, ms: Date.now() - started, since, until, error: err.code ?? err.name ?? 'error' }, 'error');
        else logged(200, { since, until, days: days.length, bytes, gzip });
      };
      if (gzip) pipeline(body, zlib.createGzip(), res, sent);
      else pipeline(body, res, sent);
      return;
    }
    if (url.pathname !== '/v1/events' && url.pathname !== '/v1/luna' && url.pathname !== '/v1/decisions' && url.pathname !== '/v1/address') return done(404, { error: 'not found' });
    if (req.method !== 'POST') return done(405, { error: 'use POST' });
    if (!authorized(req)) return done(401, { error: 'missing or wrong token' });
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) return done(415, { error: 'send application/json' });
    const luna = url.pathname === '/v1/luna';
    const decisions = url.pathname === '/v1/decisions';
    const address = url.pathname === '/v1/address';
    const proxy = luna || decisions || address;
    if (luna && !openaiKey) return done(501, { error: 'Luna is not set up on this server' });
    if (decisions && !openaiKey) return done(501, { error: 'Decisions API is not set up on this server' });
    if (address && !googleAddressKey) {
      res.writeHead(204, { 'cache-control': 'no-store', ...cors });
      res.end();
      logged(204);
      return;
    }
    // In bytes: UTF-8 takes up to 3 per character of the check's count (JSON's length).
    const maxBody = luna ? LUNA_MAX_CHARS * 3 : decisions ? DECISIONS_MAX_CHARS * 3 : address ? ADDRESS_MAX_CHARS * 6 : MAX_BODY;
    // Uploads: at most so many requests and bytes from one address, and none while the disk is too
    // full. The extension keeps refused events queued (any answer but 200 and a receipt).
    const ip = clientIp(req);
    const tooMany = (wait, what) => {
      res.setHeader('retry-after', String(wait));
      return done(429, { error: `too many uploads from this address (${what}); try again in ${wait} s` }, { limit: what, ip, wait });
    };
    if (!luna && !address) {
      const wait = requestLimit(ip, 1);
      if (wait) return tooMany(wait, 'requests');
      if (!decisions && tooFull()) {
        res.setHeader('retry-after', '3600');
        return done(507, { error: 'the server is out of space for uploads; the events stay queued' }, { disk: 'low' });
      }
    }

    let size = 0;
    const chunks = [];
    req.on('data', guarded(req, res, (c) => {
      size += c.length;
      if (size > maxBody) { done(413, { error: 'request too large' }); req.destroy(); return; }
      chunks.push(c);
    }));
    req.on('end', guarded(req, res, () => {
      if (res.writableEnded) return;
      if (!proxy) {
        const wait = byteLimit(ip, size);
        if (wait) return tooMany(wait, 'bytes');
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return done(400, { error: 'body is not valid JSON' }); }
      if (luna) return askLuna(body, done, res);
      if (decisions) return askDecisions(body, done, res);
      if (address) return handleAddress(body, done, res);
      if (!Array.isArray(body?.events)) return done(400, { error: 'body.events must be an array' });
      if (body.events.length > MAX_EVENTS_PER_REQUEST) return done(413, { error: `at most ${MAX_EVENTS_PER_REQUEST} events per request` });
      // The request's agent, for events that don't name theirs: in the shape of an event's, or none.
      const agent = typeof body.agent === 'string' && COMMON_SHAPES.agent(body.agent) ? body.agent : null;
      const accepted = [];
      const rejected = [];
      let duplicates = 0;
      for (const [i, raw] of body.events.entries()) {
        const { event, error } = clean(raw, agent);
        if (error) { rejected.push({ index: i, error }); continue; }
        if (seen.has(event.id)) { duplicates++; continue; }
        seen.add(event.id);
        accepted.push(event);
      }
      let storedAt;
      try {
        storedAt = store(accepted);
      } catch (e) {
        for (const ev of accepted) seen.delete(ev.id);
        return done(500, { error: 'could not store events' }, { error: e?.name ?? 'error', code: typeof e?.code === 'string' ? e.code : undefined });
      }
      const counted = metrics.events;
      counted.accepted += accepted.length;
      counted.duplicates += duplicates;
      counted.rejected += rejected.length;
      counted.withDropped += accepted.filter((e) => e.dropped).length;
      if (accepted.length) counted.lastStoredAt = storedAt;
      for (const r of rejected) countReject(r.error);
      done(200, { accepted: accepted.length, duplicates, rejected }, { agent, accepted: accepted.length, duplicates, rejected: rejected.length });
    }));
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
  if (dashboardToken && dashboardToken.length < MIN_DASHBOARD_TOKEN) logLine({ msg: `RATER_DASHBOARD_TOKEN is shorter than ${MIN_DASHBOARD_TOKEN} characters: the dashboard stays off.` }, 'error');
  const extensionIds = extensionIdsFrom(process.env.RATER_EXTENSION_IDS);
  if (extensionIds && !extensionIds.length) logLine({ msg: 'RATER_EXTENSION_IDS has no extension id (32 letters a-p): no extension gets the browser preflight.' }, 'error');
  const googleAddressKey = process.env.GOOGLE_ADDRESS_KEY || '';
  const addressDailyLimit = addressDailyLimitFrom(process.env.RATER_ADDRESS_DAILY_LIMIT);
  const server = createServer({ dataDir, token, adminToken: process.env.RATER_ADMIN_TOKEN || '', openaiKey: process.env.OPENAI_API_KEY || '', lunaDailyLimit, lunaDailyTokens,
    decisionsDailyLimit, decisionsDailyTokens,
    googleAddressKey, addressDailyLimit,
    dashboardToken, testIntakes: testIntakesFrom(process.env.RATER_TEST_INTAKES),
    clientIpHeader: process.env.RATER_CLIENT_IP_HEADER || '', minFreeBytes: minFreeBytesFrom(process.env.RATER_MIN_FREE_MB),
    extensionIds });
  server.listen(port, host, () => {
    const addr = server.address();
    const boundPort = typeof addr === 'object' && addr ? addr.port : port;
    logLine({ msg: `rater usage server on http://${host}:${boundPort}  data: ${dataDir}${token ? '  (token required)' : '  (no token: loopback only)'}${process.env.RATER_ADMIN_TOKEN ? '  (export on)' : ''}${process.env.OPENAI_API_KEY ? `  (Luna on, ${lunaDailyLimit} requests and ${lunaDailyTokens} tokens a day)  (Decisions on, ${decisionsDailyLimit} requests and ${decisionsDailyTokens} tokens a day)` : ''}${googleAddressKey ? `  (Address on, ${addressDailyLimit} requests a day)` : ''}${dashboardToken.length >= MIN_DASHBOARD_TOKEN ? '  (dashboard on: /dashboard)' : ''}`, port: boundPort });
  });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
  // Anything outside a request's guard still stops the server, visibly: a timestamped log line and a
  // non-zero exit, so the platform restarts it.
  for (const kind of ['uncaughtException', 'unhandledRejection']) {
    process.on(kind, (e) => {
      logLine({ msg: kind, error: e?.name ?? 'error', stack: framesOf(e, 5) }, 'error');
      process.exit(1);
    });
  }
}
