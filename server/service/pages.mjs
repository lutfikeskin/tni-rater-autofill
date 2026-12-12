// Authenticate dashboard reads and serve the usage and sales pages.
import crypto from 'node:crypto';
import {
  MIN_DASHBOARD_TOKEN,
  WINDOWS,
  eventReader,
  renderDashboard,
  summarize,
} from '../dashboard.mjs';
import { readSales, renderSales, summarizeSales } from '../sales.mjs';

// The maintainer's pages (/dashboard, /dashboard/sales): never cached, indexed or framed, and no script.
const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'content-security-policy':
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

export function createDashboardPages({
  eventsDir,
  dataDir,
  dashboardToken,
  dashboardCacheMs,
  clock,
  testIntakes,
}) {
  // The dashboard's password (HTTP Basic, so a browser asks for it; any user name), or the token
  // as a Bearer for scripts. Too short a token keeps the page off rather than easy to guess.
  const dashboardOn = dashboardToken.length >= MIN_DASHBOARD_TOKEN;
  const dashboardAuthorized = (req) => {
    if (!dashboardOn) return false;
    const header = String(req.headers.authorization ?? '');
    const basic = header.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i);
    const given = basic
      ? Buffer.from(basic[1], 'base64')
          .toString('utf8')
          .replace(/^[^:]*:/, '')
      : header.replace(/^Bearer\s+/i, '');
    const a = crypto.createHash('sha256').update(given).digest();
    const b = crypto.createHash('sha256').update(dashboardToken).digest();
    return crypto.timingSafeEqual(a, b);
  };
  const readRecent = eventReader(eventsDir);
  const dashboardPages = new Map();

  return function dashboard(req, res, url, { done, logged }) {
    if (!dashboardOn) return done(404, { error: 'not found' });
    if (req.method !== 'GET') return done(405, { error: 'use GET' });
    if (!dashboardAuthorized(req)) {
      res.setHeader('www-authenticate', 'Basic realm="Rater usage", charset="UTF-8"');
      return done(401, { error: 'dashboard password required' });
    }
    // Which quoted clients bought (server/sales.mjs): the last push, drawn on each request.
    if (url.pathname === '/dashboard/sales') {
      let html;
      try {
        const push = readSales(dataDir);
        html = renderSales(push ? summarizeSales(push) : null, { now: clock() });
      } catch (e) {
        return done(
          500,
          { error: 'could not build the sales page' },
          { error: e?.name ?? 'error' },
        );
      }
      res.writeHead(200, { ...PAGE_HEADERS });
      res.end(html);
      logged(200);
      return;
    }
    const window = url.searchParams.get('window') ?? '7d';
    if (!Object.hasOwn(WINDOWS, window))
      return done(400, { error: `window must be ${Object.keys(WINDOWS).join(', ')}` });
    const includeTests = url.searchParams.get('tests') === '1';
    const now = clock();
    const key = `${window}|${includeTests}`;
    let page = dashboardPages.get(key);
    if (!page || now - page.at >= dashboardCacheMs) {
      // A page that can't be built is a 500, never an exception that stops the server.
      try {
        page = {
          at: now,
          html: renderDashboard(
            summarize(readRecent(Math.max(...Object.values(WINDOWS)) + 1, now), {
              now,
              window,
              includeTests,
              testIntakes,
            }),
          ),
        };
      } catch (e) {
        return done(500, { error: 'could not build the dashboard' }, { error: e?.name ?? 'error' });
      }
      dashboardPages.set(key, page);
    }
    res.writeHead(200, { ...PAGE_HEADERS });
    res.end(page.html);
    logged(200, { window, tests: includeTests, cached: page.at !== now });
  };
}
