#!/usr/bin/env node
// The real extension (dist/tni-rater-autofill, rebuilt by npm run package) in Chromium, its side
// panel opened as a page, on the AmWINS mock (test/fixtures/amwins, served by npm run replay on
// port 8792): loads the sample intake, clears one client fact in All client details (the sample
// answers every AmWINS client fact) and corrects its second vehicle's VIN there (W48-02), verifies the missing fact holds Save & Continue, supplies
// explicit synthetic agent answers using trusted browser controls, then resumes from the panel.
// Checks retained answers after reloads, stops at the declaration and never submits, and that the
// panel's document never scrolled its header out of view on the way (W44-10).
// Usage events go to a throwaway local usage server (server/index.mjs on a temporary folder), set
// as the panel's Server before it opens. The run fails if any request leaves the machine (a host
// other than localhost: the production usage server, an AI provider, a CDN; the browser is started
// resolving no other name, OFFLINE, for what Playwright can't see), if the intake_loaded
// event, or the intake_profile event whole (nothing in it out of the server's shapes), doesn't reach
// the local server, or on any console error or uncaught exception in the panel,
// the mock tab or the extension's service worker that isn't on BENIGN. It waits on what the mock
// and the panel do (quiet), never a fixed time, except where it watches that nothing happens.
//
//   npm run package && npm run replay   # (in another terminal)
//   npm run e2e:extension -- [screenshot folder]
//
// Agents' own defaults: with E2E_DEFAULTS=mine (or tni) the agent has
// initials and a TNI defaults profile (UM $300K, comprehensive deductible $500) before the panel
// opens. The run then checks the quote asks whose defaults it fills with and holds filling until
// answered, answers Yes, mine (or Use TNI's) in the panel, and that AmWINS gets the agent's amounts
// (or TNI's $100K and $1,000), marked as the agent's own on the page (or as TNI's standards), with
// agent_settings.defaults logged (or an empty list). A fill on the mock (a practice page) logs no
// fill events, so fill_run's defaultsHash is the unit tests'. Without it nothing about defaults
// changes from the run above.
//
// The store ZIP agents install (audit 2026-11-07, QA-01): E2E_EXT_DIR names the folder to load (the
// ZIP extracted, which has no key, so another extension ID, read from its service worker as here) and
// E2E_CHANNEL=store says it is the store build. The run then also checks what only the store build
// does: no Your defaults section or its developer switch while RELEASED_TO_AGENTS is false, no
// developer recording card, no Advanced section in Settings, and every usage event stamped channel 'store'. Without them it loads
// dist/tni-rater-autofill, the unpacked copy, and checks the same of channel 'unpacked': the
// recording card, the defaults switch and Advanced shown. The store build opens the mock under AmWINS' own
// host (MOCK_HOST, audit 2026-11-07, QA-11): the browser serves that address from the replay
// server, so nothing leaves the machine, and the store build fills it as AmWINS by its real host
// pattern: the run needs no localhost permission or practice mapping. It starts on AmWINS' Commercial
// Lines (PORTAL_PATH), so the quote is the loaded intake's, and its fill events are logged as a
// real quote's.

import { chromium } from 'playwright';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { createServer } from '../server/index.mjs';
import { setupPanel } from './lib/extension-e2e/setup.mjs';
import { startFill } from './lib/extension-e2e/record.mjs';
import { fillQuote } from './lib/extension-e2e/fill.mjs';
import { checkAnswers } from './lib/extension-e2e/answers.mjs';
import { checkReports } from './lib/extension-e2e/reports.mjs';
import { checkUsage, waitForUpload } from './lib/extension-e2e/usage.mjs';
import { checkPopup } from './lib/extension-e2e/popup.mjs';
const PRODUCTION_HOST = 'usage-server-production.up.railway.app';
const ext = path.resolve(process.env.E2E_EXT_DIR || 'dist/tni-rater-autofill');
const CHANNEL = process.env.E2E_CHANNEL || 'unpacked';
if (!['store', 'unpacked'].includes(CHANNEL))
  throw new Error(`E2E_CHANNEL must be store or unpacked, not ${CHANNEL}`);
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rater-ext-'));
const usageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rater-usage-'));
const usageServer = createServer({ dataDir: usageDir });
await new Promise((resolve) => usageServer.listen(0, '127.0.0.1', () => resolve(undefined)));
const address = /** @type {import('node:net').AddressInfo} */ (usageServer.address());
const usageUrl = `http://127.0.0.1:${address.port}`;
// The browser itself resolves no name but this machine's, so a request Playwright's routes never see
// can't leave either. Chrome's own side panel (Back to the side panel, below) is no page of
// Playwright's: the store build's sent what the run had queued to TNI's server, 36 events as a new
// install on every run (2026-11-09 to 2026-11-18). A routed address is answered before any lookup.
// And no proxy: one on this machine would do the lookup itself, past the rule.
const OFFLINE = ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1', '--no-proxy-server'];
const ctx = await chromium.launchPersistentContext(userDir, { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, ...OFFLINE] });
// Only this machine: a request to any other host is refused and fails the run (the production
// usage server named apart). The extension's own pages, data: and blob: URLs aren't requests out.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
// The store build's mock address: under AmWINS' host, answered by the replay server (below).
const MOCK_HOST = CHANNEL === 'store' ? 'e2e-mock.amwinsadmittedplacement.com' : null;
// The store build sends its usage to TNI's server whatever its Server box says (usage-log.js
// serverConfig `locked`; SRV-16): there, TNI's host is answered by the local usage server instead,
// so its events still reach it and nothing leaves the machine.
const USAGE_HOST = CHANNEL === 'store' ? PRODUCTION_HOST : null;
const leavesMachine = (url) => /^(https?|wss?):$/.test(url.protocol) && !LOCAL_HOSTS.has(url.hostname) && url.hostname !== MOCK_HOST && url.hostname !== USAGE_HOST;
// What the mock page's own HTML loads (the captured page's Bootstrap from a CDN, its Intercom frame
// not saved with it): refused or missing, so the run never needs the network, and no request or
// error of the extension's.
const MOCK_PATH = '/test/fixtures/amwins/application.html';
// Under AmWINS' host the mock sits below the application's own path (amwins.js autoFillUrl), so the
// panel takes it for a quote page, not the portal; the route takes the prefix off again.
const MOCK_PREFIX = '/application/businessauto';
const PORTAL_PATH = '/commerciallines';
const MOCK_URL = MOCK_HOST ? `https://${MOCK_HOST}${MOCK_PREFIX}${MOCK_PATH}` : `http://localhost:8792${MOCK_PATH}`;
// Agents' own defaults (above): '' (none), 'mine' or 'tni'.
const DEFAULTS = process.env.E2E_DEFAULTS ?? '';
if (DEFAULTS && !['mine', 'tni', 'advanced'].includes(DEFAULTS)) throw new Error(`E2E_DEFAULTS must be mine, tni or advanced, not ${DEFAULTS}`);
// The store build has no Your defaults while RELEASED_TO_AGENTS is false: nothing to ask there.
if (DEFAULTS && CHANNEL === 'store') throw new Error('E2E_DEFAULTS needs the unpacked copy: the store build hides agents\' defaults');
// With E2E_DEFAULTS=advanced the profile also keeps AmWINS' own UM, $500K (Settings → Your defaults →
// Per carrier), over the basic $300K.
const VALUES = { umCsl: { value: 300_000 }, compDeductible: { value: 500 } };
const PROFILE = { v: 1, active: 'e2e-profile', activeFor: 'E2E', profiles: { 'e2e-profile': { name: 'Test Agent', values: VALUES, ...(DEFAULTS === 'advanced' ? { carriers: { amwins: { umCsl: { value: 500_000 } } } } : {}) } } };
const MINE = DEFAULTS === 'mine' || DEFAULTS === 'advanced';
const MOCK_HTML = fs.readFileSync('test/fixtures/amwins/application.html', 'utf8');
const MOCK_ASSETS = new Set([...MOCK_HTML.matchAll(/<(?:link|script|iframe|img)\b[^>]*\b(?:href|src)="([^"]+)"/g)].map((m) => new URL(m[1], MOCK_URL).href));
const outside = [];
ctx.on('request', (r) => { if (leavesMachine(new URL(r.url())) && !MOCK_ASSETS.has(r.url())) outside.push(`${r.method()} ${r.url()}`); });
await ctx.route(leavesMachine, (route) => route.abort());
// The store build's mock host, answered from the replay server at the same path.
if (MOCK_HOST) {
  await ctx.route((url) => url.hostname === MOCK_HOST, async (route) => {
    const { pathname, search } = new URL(route.request().url());
    // AmWINS' Commercial Lines, where an agent opens the application: a page of the carrier's
    // outside a quote, so the quote opened from it is the loaded intake's (quote-owner.js).
    if (pathname === PORTAL_PATH) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Commercial Lines (mock)</title><p>Commercial Lines</p>' });
    const local = pathname.startsWith(`${MOCK_PREFIX}/`) ? pathname.slice(MOCK_PREFIX.length) : pathname;
    route.fulfill({ response: await route.fetch({ url: `http://localhost:8792${local}${search}` }) });
  });
}
if (USAGE_HOST) {
  await ctx.route((url) => url.hostname === USAGE_HOST, async (route) => {
    const { pathname, search } = new URL(route.request().url());
    route.fulfill({ response: await route.fetch({ url: `${usageUrl}${pathname}${search}` }) });
  });
}
// Errors anywhere fail the run, as they are logged: the panel's (as a page, popped out), the mock
// tab's and the service worker's console errors, and uncaught exceptions in a page. BENIGN: errors
// the run causes on purpose or the browser logs for a reason outside the extension, each with why.
const failedLoad = (text) => /^Failed to load resource\b/.test(text);
const BENIGN = [
  // What the mock page's HTML loads, refused or missing (MOCK_ASSETS).
  (text, url) => failedLoad(text) && MOCK_ASSETS.has(url),
];
const errors = [];
function surface(page) {
  if (!page) return 'page';
  if (!page.url().includes('/sidepanel/')) return 'MOCK';
  return page.url().includes('window=popup') ? 'POPUP' : 'PANEL';
}
const noteError = (where, text, url = '') => {
  console.log(`${where} ERROR`, text, url);
  if (!BENIGN.some((benign) => benign(text, url)))
    errors.push(`${where}: ${text}${url ? ` (${url})` : ''}`);
};
ctx.on('console', (m) => {
  if (m.type() === 'error') noteError(surface(m.page()), m.text(), m.location()?.url);
});
ctx.on('weberror', (e) => noteError(surface(e.page()), e.error().message));
const watchWorker = (w) =>
  w.on('console', (m) => {
    if (m.type() === 'error') noteError('WORKER', m.text(), m.location()?.url);
  });
ctx.serviceWorkers().forEach(watchWorker);
ctx.on('serviceworker', watchWorker);
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = new URL(sw.url()).host;
console.log('ext id', id);
// The agent's Server setting, set before the panel first loads (and uploads). Luna, on by default (Suggest answers and its driver-name check, each its own switch),
// is turned off: this run checks filling, and the local server has no OpenAI key (npm run mock:luna
// checks Luna). Let me look before Continue and Fill each page as soon as it opens, on by default,
// are off: the run presses Fill this page itself and waits for the panel's own Continue.
await sw.evaluate(
  async ({ serverUrl, profile }) => {
    /** @type {{settings?: Record<string, unknown>}} */
    const { settings = {} } = await chrome.storage.local.get('settings');
    // With a defaults run, the agent's initials and TNI defaults profile, as Settings would keep them.
    await chrome.storage.local.set({
      settings: {
        ...settings,
        serverUrl,
        aiOn: false,
        lunaNames: false,
        checkBeforeContinue: false,
        autoPages: false,
        ...(profile ? { agent: 'E2E' } : {}),
      },
      ...(profile ? { agentDefaults: profile } : {}),
    });
  },
  { serverUrl: usageUrl, profile: DEFAULTS ? PROFILE : null },
);
console.log('usage server', usageUrl);

// setupPanel checks that Advanced stays unpacked-only (the maintainer, 2026-11-09).
const { mock, panel, onAmwins, channelUiOk, defaultsAsked } = await setupPanel({
  ctx,
  id,
  CHANNEL,
  DEFAULTS,
  MINE,
  MOCK_HOST,
  MOCK_URL,
  PORTAL_PATH,
});
const RECORDS = CHANNEL === 'unpacked' && !DEFAULTS;
const recordingOk = await startFill(panel, RECORDS);
const { reachedDeclaration, manualFailures, docScrolled } = await fillQuote(panel, mock, sw);
const { kept, seenMarks, lost, savesBefore, stayed, lastMock } = await checkAnswers(
  panel,
  mock,
  DEFAULTS,
);
const { earlierOk, summaryOk } = await checkReports(panel, mock);
await waitForUpload(panel, usageDir);
const poppedOk = await checkPopup(ctx, panel, mock, sw, onAmwins);
await ctx.close();
await new Promise((resolve) => usageServer.close(resolve));
const { usageOk, channelOk, defaultsOk } = checkUsage({
  usageDir,
  channelUiOk,
  CHANNEL,
  DEFAULTS,
  MINE,
  defaultsAsked,
  outside,
  PRODUCTION_HOST,
  kept,
  seenMarks,
});
console.log(`Errors: ${errors.length}${errors.length ? ` (${errors.join('; ')})` : ''}`);
const result = JSON.parse(lastMock);
const ok =
  channelOk &&
  defaultsOk &&
  recordingOk &&
  usageOk &&
  !errors.length &&
  !docScrolled &&
  earlierOk &&
  summaryOk &&
  poppedOk &&
  reachedDeclaration &&
  !manualFailures.length &&
  !kept.declaration &&
  !lost.length &&
  result.steps.includes('Underwriting') &&
  savesBefore === 4 &&
  !result.submitted &&
  stayed.step === 'Coverage' &&
  stayed.saves === savesBefore;
function outcome() {
  if (!channelOk) return `FAILED: the ${CHANNEL} build's channel (above).`;
  if (!defaultsOk) return "FAILED: agents' own defaults (above).";
  if (!recordingOk) return 'FAILED: the developer recording (above).';
  if (!usageOk)
    return 'FAILED: a request left this machine, or usage events did not reach the local server.';
  if (errors.length) return 'FAILED: an error was logged (above).';
  if (!ok)
    return 'FAILED: the panel’s document scrolled, manual facts did not hold Continue, trusted answers were lost, declaration was ticked, Prev did not stay put, the earlier step was not shown read-only, the quote summary failed, or Pop out failed.';

  const intro = 'the quote asked whose defaults it takes and held filling, ';
  let defaults = '';
  if (DEFAULTS === 'advanced')
    defaults =
      intro +
      "AmWINS' own UM $500K (Advanced, over the basic $300K) and the comprehensive $500 were filled marked as the agent's own and logged with the carrier, ";
  if (DEFAULTS === 'mine')
    defaults =
      intro +
      "the agent's UM $300K and comprehensive $500 were filled marked as their own on the page and logged in agent_settings, ";
  if (DEFAULTS === 'tni')
    defaults =
      intro + "Use TNI's filled TNI's amounts marked as standards and logged an empty list, ";
  return `OK: ${defaults}${RECORDS ? 'a developer recording of the first fill saved its page, fill and panel events and a layout, and the report read it, ' : ''}manual facts held Continue, trusted agent answers survived reloads, going back stayed there, an earlier step showed read-only, the quote summary listed the steps read-only and saved its HTML file, the panel popped out alone with the earlier steps’ reports, filled and went back to the side panel, declaration and Submit stayed untouched, usage went only to the local server, nothing left this machine, and nothing logged an error.`;
}
console.log(outcome());
process.exit(ok ? 0 : 1);
