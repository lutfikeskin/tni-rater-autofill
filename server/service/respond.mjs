// One request lifecycle for all routes: CORS, JSON, completion and error reporting.
import { MB } from './capacity.mjs';

// The log: one JSON object a line (audit 2026-11-07, SRV-11), so Railway's log search can filter by
// field (`@level:error`, `@route:/v1/luna`, `@status:507`): when (`t`), `level` (info, or error on
// console.error), and what happened as fields, with `msg` for a sentence. Names, counts and ids
// only: never a token, an event's or a Luna request's content, OpenAI's answer, or a request's
// path beyond the routes this server has.
// Where an error was thrown: its first `n` stack frames. A stack starts with the error's header
// (`Name: message`), and the message can run over several lines, quote event text or a path, and
// hold a line that reads like a frame. So the header is cut off whole first, and a stack that
// doesn't start with it (a changed `stack`, a thrown non-Error) gives no frames at all.
export const framesOf = (e, n) => {
  if (typeof e?.stack !== 'string') return '';
  let head;
  try {
    head = Error.prototype.toString.call(e);
  } catch {
    return '';
  }
  if (!e.stack.startsWith(head)) return '';
  return e.stack
    .slice(head.length)
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('at '))
    .slice(0, n)
    .join(' | ');
};

export function logLine(fields, level = 'info') {
  const line = JSON.stringify({ t: new Date().toISOString(), level, ...fields });
  if (level === 'error') console.error(line);
  else console.log(line);
}
// A route for the log and the counters: one of this server's, or `other`, never what was asked.
const ROUTES = new Set([
  '/v1/events',
  '/v1/luna',
  '/v1/decisions',
  '/v1/address',
  '/v1/health',
  '/v1/days',
  '/v1/export',
  '/v1/sales',
  '/dashboard',
  '/dashboard/sales',
  '/privacy',
]);
// A refusal's reason as a counter's name: what the server said, without the event's own text (an
// unknown type's name, quotes inside it included: from the first quote to the last) or numbers,
// so a client can't make up names of its own.
const reasonKey = (error) =>
  String(error)
    .replace(/"[\s\S]*"/, '"…"')
    .replace(/\d+/g, 'N')
    .slice(0, 80);
const MAX_REASONS = 50;

export function createResponder({
  extensionIds,
  freeSpace,
  minFreeBytes,
  providers,
  modelsEnabled,
}) {
  // Browsers may ask permission (CORS preflight) before an extension posts JSON. Only browser
  // extensions get it, and with `extensionIds` (RATER_EXTENSION_IDS) only those Chrome extensions;
  // web pages still can't send or read anything. Access from a page to a server on a private
  // network is allowed only when the browser asks for it (a server on this computer), so a public
  // server never says it (audit 2026-11-07, SRV-16).
  const corsHeaders = (req) => {
    const origin = String(req.headers.origin ?? '');
    const m = origin.match(/^(chrome|moz)-extension:\/\/([a-z0-9-]+)$/i);
    if (!m) return {};
    if (
      extensionIds &&
      !(m[1].toLowerCase() === 'chrome' && extensionIds.includes(m[2].toLowerCase()))
    )
      return {};
    const privateNetwork =
      String(req.headers['access-control-request-private-network'] ?? '').toLowerCase() === 'true';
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
    res.writeHead(status, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      ...headers,
    });
    res.end(JSON.stringify(body));
  };

  const metrics = {
    startedAt: new Date().toISOString(),
    requests: {},
    exceptions: 0,
    events: { accepted: 0, duplicates: 0, rejected: 0, withDropped: 0, lastStoredAt: null },
    rejects: {},
  };
  const routeOf = (req) => {
    try {
      const p = new URL(req.url, 'http://x').pathname;
      return ROUTES.has(p) ? p : 'other';
    } catch {
      return 'other';
    }
  };
  const countRequest = (route, status) => {
    const byStatus = (metrics.requests[route] ??= {});
    byStatus[status] = (byStatus[status] ?? 0) + 1;
  };
  const countReject = (error) => {
    const k = reasonKey(error);
    const key =
      Object.hasOwn(metrics.rejects, k) || Object.keys(metrics.rejects).length < MAX_REASONS
        ? k
        : 'other';
    metrics.rejects[key] = (metrics.rejects[key] ?? 0) + 1;
  };
  const health = () => {
    let freeMB = null;
    try {
      freeMB = Math.round(freeSpace() / MB);
    } catch {
      /* unreadable: null */
    }
    const luna = modelsEnabled ? providers.luna.health() : null;
    const decisions = modelsEnabled ? providers.decisions.health() : null;
    return {
      ...metrics,
      uptimeS: Math.round((Date.now() - Date.parse(metrics.startedAt)) / 1000),
      disk: { freeMB, guardMB: Math.round(minFreeBytes / MB) },
      luna,
      decisions,
    };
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
    const line = {
      msg: 'request failed',
      method: req.method,
      route,
      error: e?.name ?? 'error',
      ...(where ? { where } : {}),
    };
    if (res.headersSent) {
      logLine(line, 'error');
      res.destroy();
      return;
    }
    send(res, 500, { error: 'server error' }, corsHeaders(req));
    countRequest(route, 500);
    const started = arrived.get(res);
    logLine(
      { ...line, status: 500, ...(started === undefined ? {} : { ms: Date.now() - started }) },
      'error',
    );
  };
  // When each request arrived, for its 500's `ms`.
  const arrived = new WeakMap();
  // A request callback (sync or async) with that guard.
  const guarded =
    (req, res, fn) =>
    (...args) => {
      try {
        const out = fn(...args);
        if (out && typeof out.catch === 'function') out.catch((e) => failed(req, res, e));
      } catch (e) {
        failed(req, res, e);
      }
    };

  function begin(req, res) {
    const started = Date.now();
    arrived.set(res, started);
    const cors = corsHeaders(req);
    const route = routeOf(req);
    // Every answer is logged and counted once, with what it was about (`fields`).
    const logged = (status, fields = {}) => {
      countRequest(route, status);
      logLine(
        { method: req.method, route, status, ms: Date.now() - started, ...fields },
        status >= 500 ? 'error' : 'info',
      );
    };
    const done = (status, body, fields = {}) => {
      send(res, status, body, cors);
      logged(status, fields);
    };
    // The byte bucket applies to event uploads only, before JSON parsing.
    function readBody(limit, handle, allow = null) {
      let size = 0;
      const chunks = [];
      req.on(
        'data',
        guarded(req, res, (chunk) => {
          size += chunk.length;
          if (size > limit) {
            done(413, { error: 'request too large' });
            req.destroy();
            return;
          }
          chunks.push(chunk);
        }),
      );
      req.on(
        'end',
        guarded(req, res, () => {
          if (res.writableEnded || (allow && !allow(size))) return;
          let body;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            return done(400, { error: 'body is not valid JSON' });
          }
          return handle(body);
        }),
      );
    }

    return { started, route, cors, done, logged, readBody };
  }

  return { begin, guarded, health, metrics, countReject };
}
