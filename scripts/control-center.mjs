#!/usr/bin/env node
// The control center's web page on this computer (docs/control-center.md): the usage server, what
// agents did, the warehouse's analytics, Bitrix sales, one quote's records, and the maintenance
// commands, at http://127.0.0.1:8790.
// It listens on 127.0.0.1 only and holds client data from the warehouse (initials, states,
// labels): keep it on this computer. The terminal screen is npm run cc:tui.
//
//   npm run cc                                  # server-data, reviews/test-intakes.txt, port 8790
//   node scripts/control-center.mjs [--data server-data] [--tests reviews/test-intakes.txt]
//       [--tz America/New_York] [--port 8790] [--offline]
//
// --offline reads only what is on disk (no usage server, no GitHub). From a git worktree pass the
// main checkout's --data and --tests.
//
// Requests are refused unless they name this computer (Host 127.0.0.1 or localhost, so another
// site can't reach it by a DNS trick), and a command runs only with the token this run put in its
// page (sent as a header another site can't read or set).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { centerOptions, createCenter } from './lib/control-center/center.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'scripts', 'control-center');
const FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.css', ['app.css', 'text/css; charset=utf-8']],
]);
const MODULES = [
  'actions.js',
  'analytics.js',
  'app.js',
  'charts.js',
  'display.js',
  'format.js',
  'header.js',
  'lookup.js',
  'navigation.js',
  'overview.js',
  'quote.js',
  'sales.js',
  'server.js',
  'snapshot.js',
  'usage.js',
];
for (const file of MODULES) {
  FILES.set('/' + file, [file, 'text/javascript; charset=utf-8']);
}

// Keep the original CSS endpoint and cascade. The local page always serves
// fresh files, so edits to a view don't require a server restart.
const STYLES = [
  'app.css',
  'styles/shell.css',
  'styles/indicators.css',
  'styles/charts.css',
  'styles/actions.css',
  'styles/lookup.css',
];

// Rolldown already builds the extension. Serve the browser modules in one
// request, and keep native module loading for a checkout without dev packages.
const canBundle = fs.existsSync(path.join(ROOT, 'node_modules', 'rolldown'));
/** @type {{sources: string[], code: string} | undefined} */
let app;
async function appScript() {
  const sources = MODULES.map(readAsset);
  if (app && sources.every((text, i) => text === app.sources[i])) return app.code;
  const { build } = await import('rolldown');
  const { output } = await build({
    cwd: WEB,
    input: path.join(WEB, 'app.js'),
    write: false,
    treeshake: false,
    transform: { target: 'esnext' },
    output: { format: 'es', minify: false },
  });
  if (output.length !== 1 || output[0].type !== 'chunk') {
    throw new Error('The control center must build into one script.');
  }
  app = { sources, code: output[0].code };
  return app.code;
}

function readAsset(/** @type {string} */ file) {
  const paths = file === 'app.css' ? STYLES : [file];
  return paths.map((name) => fs.readFileSync(path.join(WEB, name), 'utf8')).join('\n');
}

const LOGO = path.join(ROOT, 'sidepanel', 'logo.png');
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * The control center's HTTP handler (exported for the tests).
 * @param {ReturnType<typeof createCenter>} center
 * @param {{port: number, token: string}} opts
 */
export function handler(center, { port, token }) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const sameToken = (/** @type {unknown} */ t) => typeof t === 'string' && t.length === token.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(token));
  /** @type {Set<http.ServerResponse>} */
  const streams = new Set();
  const send = (/** @type {string} */ event, /** @type {unknown} */ data) => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of streams) res.write(msg);
  };
  center.on((part) => send('update', { part }));
  center.runner.on(({ run, line, done }) => send('run', { id: run.id, status: run.status, step: run.step, steps: run.steps, line: line ?? null, done: !!done }));

  return async (/** @type {http.IncomingMessage} */ req, /** @type {http.ServerResponse} */ res) => {
    const json = (/** @type {number} */ status, /** @type {unknown} */ body) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify(body));
    };
    if (!hosts.has(String(req.headers.host ?? ''))) return json(421, { error: 'This page answers on 127.0.0.1 only.' });
    const origin = req.headers.origin;
    if (origin && !hosts.has(origin.replace(/^https?:\/\//, ''))) return json(403, { error: 'Cross-site request refused.' });
    const url = new URL(req.url ?? '/', `http://${req.headers.host}`);

    const asset = FILES.get(url.pathname);
    if (req.method === 'GET' && asset) {
      const [file, type] = asset;
      let body = file === 'app.js' && canBundle ? await appScript() : readAsset(file);
      if (file === 'index.html') body = body.replace('__CC_TOKEN__', token);
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
      return res.end(body);
    }
    if (req.method === 'GET' && url.pathname === '/logo.png' && fs.existsSync(LOGO)) {
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=3600' });
      return res.end(fs.readFileSync(LOGO));
    }
    if (!url.pathname.startsWith('/api/')) return json(404, { error: 'Not found' });
    // Every API call carries the page's token: in a header, or for the event stream (EventSource
    // sends no headers) in the query.
    const given = req.headers['x-cc-token'] ?? (url.pathname === '/api/events' ? url.searchParams.get('token') : null);
    if (!sameToken(given)) return json(401, { error: 'No or wrong token: reload the page.' });

    if (req.method === 'GET' && url.pathname === '/api/snapshot') return json(200, center.snapshot());
    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(': hello\n\n');
      streams.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
      req.on('close', () => { clearInterval(ping); streams.delete(res); });
      return;
    }
    const runMatch = url.pathname.match(/^\/api\/runs\/([\w-]+)$/);
    if (req.method === 'GET' && runMatch) {
      const run = center.runner.runs().find((r) => r.id === runMatch[1]);
      return run ? json(200, run) : json(404, { error: 'No such run' });
    }
    // The quote lookup: an intake PDF's SHA-256 (the page hashes the file; the file never comes
    // here), a deal id, or a session, fill run or problem report id; then one quote's records.
    if (req.method === 'GET' && (url.pathname === '/api/lookup' || url.pathname.startsWith('/api/quote/'))) {
      try {
        if (url.pathname === '/api/lookup') return json(200, await center.lookup(url.searchParams.get('q')));
        return json(200, await center.quote(decodeURIComponent(url.pathname.slice('/api/quote/'.length))));
      } catch (e) {
        const status = /** @type {any} */ (e).status;
        return json(status ?? 500, { error: status ? /** @type {any} */ (e).message : `The warehouse could not be read: ${String(/** @type {any} */ (e)?.message ?? e).split('\n')[0].slice(0, 200)}` });
      }
    }
    if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
    let body = /** @type {any} */ ({});
    try {
      const chunks = [];
      let size = 0;
      for await (const c of req) { size += c.length; if (size > 4096) return json(413, { error: 'Too large' }); chunks.push(c); }
      body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    } catch { return json(400, { error: 'Not JSON' }); }
    const actionMatch = url.pathname.match(/^\/api\/actions\/(\w+)$/);
    if (actionMatch) {
      try {
        const run = center.runner.start(actionMatch[1], { confirm: typeof body.confirm === 'string' ? body.confirm : undefined });
        return json(202, { id: run.id });
      } catch (e) {
        return json(/** @type {any} */ (e).status ?? 500, { error: /** @type {any} */ (e).message });
      }
    }
    if (url.pathname === '/api/stop') return json(200, { stopped: center.runner.stop() });
    if (url.pathname === '/api/refresh') { await center.refresh(); return json(200, { ok: true }); }
    return json(404, { error: 'Not found' });
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let opts;
  try { opts = centerOptions(process.argv.slice(2)); } catch (e) { console.error(/** @type {any} */ (e).message); process.exit(1); }
  const center = createCenter(opts);
  const token = crypto.randomBytes(24).toString('hex');
  const server = http.createServer(handler(center, { port: opts.port, token }));
  server.on('error', (e) => { console.error(`Control center could not listen on 127.0.0.1:${opts.port}: ${e.message}`); process.exit(1); });
  console.log('Reading the usage server, the pulled log and the warehouse…');
  await Promise.all([center.start(), canBundle && appScript()]);
  server.listen(opts.port, '127.0.0.1', () => {
    const s = center.snapshot();
    console.log(`Control center: http://127.0.0.1:${opts.port}/  (Ctrl+C stops it)`);
    console.log(`  data ${opts.dataDir} · test list ${s.config.testList ?? 'none'} · time zone ${opts.timeZone}${opts.offline ? ' · offline' : ''}`);
    if (s.config.testListWarning) console.log(`  ${s.config.testListWarning}`);
  });
  const quit = () => { center.stop(); server.close(); process.exit(0); };
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
}
