#!/usr/bin/env node
// @ts-nocheck -- not type-checked yet (audit 2026-11-07, QA-08): fix its errors and take this line out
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
import { unzipSync, strFromU8 } from 'fflate';
import { createServer } from '../server/index.mjs';
import { recordingReport } from './lib/recording.mjs';
const PRODUCTION_HOST = 'usage-server-production.up.railway.app';
const ext = path.resolve(process.env.E2E_EXT_DIR || 'dist/tni-rater-autofill');
const CHANNEL = process.env.E2E_CHANNEL || 'unpacked';
if (!['store', 'unpacked'].includes(CHANNEL)) throw new Error(`E2E_CHANNEL must be store or unpacked, not ${CHANNEL}`);
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rater-ext-'));
const usageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rater-usage-'));
const usageServer = createServer({ dataDir: usageDir });
await new Promise((resolve) => usageServer.listen(0, '127.0.0.1', resolve));
const usageUrl = `http://127.0.0.1:${usageServer.address().port}`;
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
const surface = (page) => (!page ? 'page' : page.url().includes('/sidepanel/') ? (page.url().includes('window=popup') ? 'POPUP' : 'PANEL') : 'MOCK');
const noteError = (where, text, url = '') => {
  console.log(`${where} ERROR`, text, url);
  if (!BENIGN.some((benign) => benign(text, url))) errors.push(`${where}: ${text}${url ? ` (${url})` : ''}`);
};
ctx.on('console', (m) => { if (m.type() === 'error') noteError(surface(m.page()), m.text(), m.location()?.url); });
ctx.on('weberror', (e) => noteError(surface(e.page()), e.error().message));
const watchWorker = (w) => w.on('console', (m) => { if (m.type() === 'error') noteError('WORKER', m.text(), m.location()?.url); });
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
await sw.evaluate(async ({ serverUrl, profile }) => {
  const { settings = {} } = await chrome.storage.local.get('settings');
  // The agent's initials (the panel asks for them before it loads a PDF), and with a defaults run their TNI defaults profile, as Settings would keep them.
  await chrome.storage.local.set({ settings: { ...settings, serverUrl, aiOn: false, lunaNames: false, checkBeforeContinue: false, autoPages: false, agent: 'E2E' }, ...(profile ? { agentDefaults: profile } : {}) });
}, { serverUrl: usageUrl, profile: DEFAULTS ? PROFILE : null });
console.log('usage server', usageUrl);
const mock = await ctx.newPage();
// The store build starts on AmWINS' Commercial Lines and opens the application once the intake is
// loaded, as an agent does: a real carrier's quote is the intake's only when entered from there
// (quote-owner.js); a practice page is all quote.
await mock.goto(MOCK_HOST ? `https://${MOCK_HOST}${PORTAL_PATH}` : MOCK_URL);
const panel = await ctx.newPage();
// The panel's document never scrolls: its middle (.view) and dock do. A fill's scrollIntoView once
// scrolled the document, and at AmWINS' declaration, the last step, the header and client strip
// stayed out of view (W44-10, 2026-10-26). At a side panel's size, the furthest it ever scrolled.
await panel.setViewportSize({ width: 400, height: 860 });
await panel.addInitScript(() => {
  window.__docScrolled = 0;
  const note = () => { window.__docScrolled = Math.max(window.__docScrolled, document.scrollingElement?.scrollTop ?? 0); };
  document.addEventListener('scroll', note, { capture: true, passive: true });
  setInterval(note, 100);
  // How often the panel puts the kit into the page (an executeScript of its files, pagekit.js), and
  // all its executeScript calls: printed per Save & Continue at the end (audit FLOW-10, LIVE-03).
  window.__scripts = { kit: 0, calls: 0 };
  const scripting = globalThis.chrome?.scripting;
  if (scripting?.executeScript) {
    const executeScript = scripting.executeScript.bind(scripting);
    scripting.executeScript = (options, ...rest) => {
      window.__scripts.calls++;
      if (options?.files?.some((f) => f.endsWith('pagekit.js'))) window.__scripts.kit++;
      return executeScript(options, ...rest);
    };
  }
});
await panel.goto(`chrome-extension://${id}/sidepanel/sidepanel.html`);
await mock.bringToFront();
// The panel follows the mock's tab, then reads the intake.
const onAmwins = (page) => page.waitForFunction(() => /^AmWINS/.test(document.querySelector('#site')?.textContent ?? ''), null, { timeout: 10000 });
await onAmwins(panel);
await panel.setInputFiles('#file', 'test/fixtures/sample-intake.pdf');
await panel.waitForFunction(async () => !!(await chrome.storage.session.get('intake')).intake, null, { timeout: 15000, polling: 100 });
await panel.locator('#details-row').waitFor({ state: 'visible', timeout: 10000 });
const badge = panel.locator('#client-card #client-name + .client-state');
if (!await badge.isVisible() || await badge.textContent() !== 'IL') throw new Error('Expected IL beside the client name on intake load.');
if (MOCK_HOST) {
  await mock.goto(MOCK_URL);
  await mock.bringToFront();
  await panel.waitForFunction(() => !/portal/i.test(document.querySelector('#dock-sub')?.textContent ?? ''), null, { timeout: 10000 });
}
console.log('site:', await panel.textContent('#site'));
// What the build's channel shows in Settings (drawn while it is closed): the developer recording card
// and the defaults' developer switch in the unpacked copy only, and Your defaults there (the switch
// on, as it starts) but not in the store build while RELEASED_TO_AGENTS is false; Advanced, for setup
// only, in the unpacked copy only (the maintainer, 2026-11-09).
const channelUi = await panel.evaluate(() => ({
  recording: !!document.querySelector('#devrec:not([hidden])'),
  defaults: !!document.querySelector('#tni-defaults'),
  defaultsSwitch: !!document.querySelector('#defaults-dev-row'),
  advanced: !!document.querySelector('#advanced:not([hidden])'),
}));
const wantUi = CHANNEL === 'store' ? { recording: false, defaults: false, defaultsSwitch: false, advanced: false } : { recording: true, defaults: true, defaultsSwitch: true, advanced: true };
const channelUiOk = Object.entries(wantUi).every(([k, v]) => channelUi[k] === v);
console.log(`Channel ${CHANNEL}:`, JSON.stringify(channelUi));
if (!channelUiOk) console.log(`CHANNEL: Settings does not show what the ${CHANNEL} build shows (want ${JSON.stringify(wantUi)}).`);
// Agents' own defaults: the quote asks whose defaults it fills with, and nothing fills until the
// agent answers in the panel.
let defaultsAsked = !DEFAULTS;
if (DEFAULTS) {
  await panel.bringToFront();
  if (await panel.locator('#page-view').isHidden().catch(() => true)) await panel.click('#step-fill').catch(() => {});
  const title = panel.locator('#defaults-note .issue-title');
  await title.waitFor({ state: 'visible', timeout: 10000 });
  const asked = await title.textContent();
  const held = await panel.locator('#dock').getAttribute('data-phase');
  const fillOff = await panel.locator('#fill').isDisabled().catch(() => null);
  console.log('Defaults asked:', JSON.stringify({ asked, held, fillOff }));
  if (process.argv[2]) await panel.screenshot({ path: path.join(process.argv[2], `defaults-asked.png`), animations: 'disabled' });
  // The first mark the fill puts on UM and the comprehensive deductible (the carrier's reload after
  // Save & Continue redraws the page without them, so they are watched, not read at the end).
  await mock.evaluate(() => {
    const seen = window.__e2eMarks = {};
    new MutationObserver((changes) => {
      for (const { target } of changes) {
        const mark = target.getAttribute?.('data-rater-autofill');
        if (mark && ['uninsuredMotoristsLimit', 'comprehensiveDeductible'].includes(target.id)) seen[target.id] ??= mark;
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-rater-autofill'] });
  });
  await panel.locator('#defaults-note button', { hasText: MINE ? 'Yes, mine' : 'Use TNI\'s' }).click();
  // Answered: the card goes, and the client strip's pill says whose defaults the quote takes.
  const chip = panel.locator('#defaults-chip');
  await chip.waitFor({ state: 'visible', timeout: 10000 });
  const now = await chip.getAttribute('aria-label');
  const cardGone = await panel.locator('#defaults-note').isHidden();
  console.log('Defaults answered:', JSON.stringify({ now, cardGone }));
  defaultsAsked = asked === 'Fill this quote with Test Agent\'s defaults?' && held === 'hold' && fillOff !== false && cardGone
    && (MINE ? now === `Test Agent's defaults: ${DEFAULTS === 'advanced' ? 3 : 2} in place of TNI's` : now === 'TNI\'s standards for this quote');
  if (!defaultsAsked) console.log('DEFAULTS: the quote did not ask and hold before filling, or the answer was not taken.');
}
// The sample intake answers every client fact AmWINS asks, and TNI's standards answer the rest,
// so nothing would be left to the agent. Clear the second driver's marital status (Married on the
// PDF) in All client details, as an agent correcting the intake would: that row's marital status
// is then a client fact the intake leaves blank (amwins.js `clientFact`), the agent's to answer.
const CLEARED = 'drivers[1].maritalStatus';
await panel.bringToFront();
if (await panel.locator('#check-view').isHidden()) await panel.click('#step-check');
// All client details opens in a drawer from the right (the row under the checks).
await panel.click('#details-row');
await panel.locator('#details-view').waitFor({ state: 'visible' });
if (process.argv[2]) {
  await panel.screenshot({ path: path.join(process.argv[2], 'client-details.png'), animations: 'disabled' });
  const size = panel.viewportSize();
  await panel.setViewportSize({ width: 380, height: 860 });
  await panel.screenshot({ path: path.join(process.argv[2], 'client-details-narrow.png'), animations: 'disabled' });
  await panel.setViewportSize(size);
}
// Reopening details redraws the client, so check the badge before each reopen.
const staleBadge = [];
for (const expected of ['TX', 'IL', null, 'IL']) {
  const field = panel.locator('#f-garaging_state');
  if (!await field.isVisible()) await panel.locator('details:has(#f-garaging_state) > summary').click();
  if (expected === 'IL') await panel.locator('[data-path="garaging.state"] .field-was button').click();
  else await field.selectOption(expected ?? '');
  await panel.waitForFunction(async code => {
    const { intake } = await chrome.storage.session.get('intake');
    return intake.record.garaging.state === code;
  }, expected, { timeout: 5000 });
  await panel.click('#details-close');
  await panel.locator('#details-view').waitFor({ state: 'hidden' });
  if (expected ? !await badge.isVisible() || await badge.textContent() !== expected : await badge.count()) {
    staleBadge.push(expected ?? 'clear');
  }
  await panel.click('#details-row');
}
if (staleBadge.length) throw new Error(`Stale state badge after saved edits: ${staleBadge.join(', ')}`);
const clearedBox = panel.locator(`#f-${CLEARED.replace(/[^\w]/g, '_')}`);
if (!await clearedBox.inputValue()) throw new Error(`The sample intake no longer answers ${CLEARED}.`);
// Client details draws a <select> for the intake's dropdowns (schema choice/state); a text box
// for the rest. Clearing must work for both: Delete empties a text box, the blank "—" option a select.
const tag = await clearedBox.evaluate((el) => el.tagName);
if (tag === 'SELECT') await clearedBox.selectOption('');
else {
  await clearedBox.click();
  await clearedBox.press('ControlOrMeta+A');
  await clearedBox.press('Delete');
}
await clearedBox.press('Tab'); // the panel saves a client-details edit on change
try {
  await panel.waitForFunction(async path => {
    const { intake } = await chrome.storage.session.get('intake');
    return intake?.agentEdited?.includes(path) && intake.record.drivers[1].maritalStatus == null;
  }, CLEARED, { timeout: 5000, polling: 100 });
} catch (error) {
  throw new Error(`The panel did not save the cleared ${CLEARED}.`, { cause: error });
}
// The sample intake's second VIN fails the check digit (its vin.invalid check), so the fill would
// hold it for the agent (W48-02). Correct it here, as that step's note says: a VIN the agent typed
// in client details fills and is looked up as usual.
const [VIN_PATH, VIN_FIXED] = ['vehicles[1].vin', '1FTBR3X88MKA12399'];
const vinBox = panel.locator(`#f-${VIN_PATH.replace(/[^\w]/g, '_')}`);
await vinBox.fill(VIN_FIXED);
await vinBox.press('Tab');
try {
  await panel.waitForFunction(async ([p, vin]) => {
    const { intake } = await chrome.storage.session.get('intake');
    return intake?.agentEdited?.includes(p) && intake.record.vehicles[1].vin === vin;
  }, [VIN_PATH, VIN_FIXED], { timeout: 5000, polling: 100 });
} catch (error) {
  throw new Error(`The panel did not save the corrected ${VIN_PATH}.`, { cause: error });
}
await panel.click('#details-close');
await panel.locator('#details-view').waitFor({ state: 'hidden' });
// Exercise the loaded header after edits, so Change file also asks before proceeding.
const summaryAction = panel.locator('#dock-summary:visible, #dock-alt[data-go="summary"]:visible');
if (await panel.locator('#quote-summary, #file-actions').count() || await summaryAction.count()) throw new Error('Unexpected header menu or early summary.');
for (const [width, id] of [[320, 'replace'], [340, 'new-quote'], [400, 'clear-client']]) {
  await panel.setViewportSize({ width, height: 860 });
  const fits = await panel.evaluate(() => {
    const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
    const icons = ['open-pdf', 'replace', 'new-quote', 'clear-client', 'pop-out', 'settings-btn'].map((id) => rect('#' + id));
    const bar = rect('.top-right');
    return bar.height === 40 && icons.every((b, i) =>
      b.height === 32 && b.width >= 26 && b.top === bar.top + 4 && b.right <= innerWidth
      && (!i || b.left >= icons[i - 1].right))
      && rect('#client-name').width >= 70 && rect('.client-state').right <= rect('.client-tools').left
      && bar.bottom <= rect('#site-rule').top && document.documentElement.scrollWidth <= innerWidth;
  });
  if (!fits) throw new Error(`File actions or state badge crowded at ${width}px`);
  if (process.argv[2]) await panel.screenshot({ path: path.join(process.argv[2], `file-actions-${width}.png`), animations: 'disabled' });
  await panel.click('#' + id);
  await panel.locator('#file-confirm-no:focus').waitFor({ timeout: 3000 });
  if (id === 'clear-client') {
    await panel.setViewportSize({ width: 320, height: 860 });
    const geometry = await panel.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const pop = document.querySelector('#file-confirm');
      const box = pop.getBoundingClientRect();
      const clear = document.querySelector('#clear-client').getBoundingClientRect();
      const arrow = box.left + parseFloat(pop.style.getPropertyValue('--arrow-x'));
      return { left: box.left, right: box.right, arrowError: Math.abs(arrow - clear.left - clear.width / 2) };
    });
    console.log('Clear at 400 → 320:', geometry);
    if (geometry.left < 8 || geometry.right > 312 || !Number.isFinite(geometry.arrowError) || geometry.arrowError > 1) noteError('PANEL', 'Clear confirmation clipped or misaligned after resize');
    if (process.argv[2]) await panel.screenshot({ path: path.join(process.argv[2], 'clear-resized.png'), animations: 'disabled' });
    await panel.setViewportSize({ width, height: 860 });
  }
  if (id === 'new-quote') await panel.click('#file-confirm-no');
  else await panel.keyboard.press('Escape');
  await panel.locator('#' + id + ':focus').waitFor({ timeout: 3000 });
}
console.log('Header icons and focus return: 320, 340, 400px');
if (!DEFAULTS) {
  await panel.click('#replace');
  await panel.locator('#file-confirm-no:focus').waitFor();
  const picker = panel.waitForEvent('filechooser');
  await panel.click('#file-confirm-yes');
  await (await picker).setFiles('test/fixtures/sample-intake.pdf');
  await panel.locator('#client-note').filter({ hasText: 'Same intake' }).waitFor();
  await panel.locator('#replace:enabled').waitFor();
  const afterReplace = await panel.evaluate(() => document.activeElement.id || document.activeElement.tagName);
  console.log('Change file focus after reload:', afterReplace);
  if (afterReplace !== 'replace') throw new Error('Expected Change file focus after reload, got ' + afterReplace);

  await panel.click('#new-quote');
  await panel.locator('#file-confirm-no:focus').waitFor();
  await panel.keyboard.press('Tab');
  await panel.locator('#file-confirm-yes:focus').waitFor();
  await panel.keyboard.press('Enter');
  await panel.locator('#client-note').filter({ hasText: 'New quote with the same intake' }).waitFor();
  await panel.locator('#new-quote:enabled').waitFor();
  const focused = await panel.evaluate(() => document.activeElement.id || document.activeElement.tagName);
  console.log('New quote focus after reload:', focused);
  if (focused !== 'new-quote') noteError('PANEL', 'Expected New quote focus after reload, got ' + focused);
}
console.log('fill btn:', await panel.textContent('#fill'), 'hint:', await panel.textContent('#dock-sub'));
// The developer recording, end to end in the unpacked copy (REC-18): Record before the first fill,
// a note from the footer's pill, the fill, then Stop from the pill; the zip it saves must hold the
// page's, the fill's and the panel's events and a moment's layout, and the report must read it. The
// mock is a practice page, whose fills log no usage events (logFill), so none are copied in here:
// that copy is the unit tests' (test/sidepanel-safety.test.mjs).
const RECORDS = CHANNEL === 'unpacked' && !DEFAULTS;
if (RECORDS) {
  await panel.evaluate(() => document.querySelector('#devrec-start').click());
  await panel.locator('#devrec-pill').waitFor({ state: 'visible', timeout: 10000 });
  await panel.click('#devrec-pill-noting');
  await panel.fill('#devrec-pill-note', 'before the first fill');
  await panel.press('#devrec-pill-note', 'Enter');
}
await panel.bringToFront();
await panel.click('#fill');
let recordingOk = !RECORDS;
if (RECORDS) {
  try {
    await panel.waitForFunction(() => { const dock = document.querySelector('#dock'); return dock.dataset.phase !== 'filling' && !!dock.dataset.report; }, null, { timeout: 30000, polling: 100 });
    const saved = panel.waitForEvent('download', { timeout: 15000 });
    await panel.click('#devrec-pill-stop');
    const zip = unzipSync(fs.readFileSync(await (await saved).path()));
    const named = (end) => Object.keys(zip).find((n) => n.endsWith(end));
    const manifest = JSON.parse(strFromU8(zip[named('/recording.json')]));
    const events = strFromU8(zip[named('/events.jsonl')]).split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const has = (kind, what) => events.some((e) => e.kind === kind && (!what || e.what === what));
    const counts = Object.fromEntries(['page', 'burst', 'request', 'fill', 'note', 'moment', 'usage'].map((k) => [k, events.filter((e) => e.kind === k).length])
      .concat(['run', 'answer', 'wait', 'press'].map((w) => [`kit ${w}`, events.filter((e) => e.kind === 'kit' && e.what === w).length])));
    const moment = events.find((e) => e.kind === 'moment' && e.layout);
    const layout = moment && zip[named(`/${moment.layout}`)] ? JSON.parse(strFromU8(zip[named(`/${moment.layout}`)])) : null;
    const report = recordingReport({ manifest, events });
    const fillEnd = events.find((e) => e.kind === 'fill' && e.on === false);
    console.log('Recording:', JSON.stringify({ id: manifest.id, ended: !!manifest.ended, events: events.length, counts, layout: layout?.kind ?? null, fillRun: !!fillEnd?.run }));
    recordingOk = !!manifest.ended && has('page') && has('burst') && has('kit', 'run') && has('kit', 'answer') && has('kit', 'wait') && !!fillEnd?.run
      && events.some((e) => e.kind === 'note' && e.text === 'before the first fill') && layout?.kind === 'page-capture'
      && /## Where the time went/.test(report) && /## Outcome of each fill/.test(report) && !events.some((e) => e.kind === 'gap');
    if (!recordingOk) console.log('RECORDING: the saved recording lacks the page\'s, the fill\'s or the panel\'s events, its moment\'s layout, or the report\'s sections (above).');
  } catch (error) {
    console.log('RECORDING:', error.message);
  }
}
// These are explicit synthetic agent answers for this workflow test, not facts inferred from
// the PDF. Never dismiss a review item or inject protected keys to make navigation succeed.
const AGENT_ANSWERS = [
  // The fact cleared above, answered on the second driver's row only. DIVORCED is neither the
  // PDF's answer (MARRIED) nor the first driver's (SINGLE), so a refill from the intake or from
  // the wrong row shows in EXACT below.
  ['Drivers', /^Driver 2 · marital status$/i, '#driversPanel .app-rp-section[data-id="1"] [data-id="martialStatus"]', 'DIVORCED'],
  // TNI standards the extension fills, checked by EXACT below: additional interest and vehicles
  // leased No (2026-10-09); driver gender MALE and license year birth year + 17 (2026-10-10); how
  // long with the current carrier 1 TO 2 YEARS, claim-free and valued loss runs No (2026-10-19).
  // A question left unresolved on any step fails the run.
];
const manualFailures = [], agentAnswered = new Set();
const answeredSteps = new Map();
let reachedDeclaration = false;
const atStep = () => mock.evaluate(() => ({ step: window.__amwinsMock.steps.at(-1), saves: window.__amwinsMock.saves }));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// The mock and the panel are quiet: every Save & Continue's background save has reloaded the steps,
// the mock's loading overlay is gone, no fill runs, and nothing of these changed for `quietMs`.
// `surface`: the panel's page (the popped-out window once it is the panel). In place of fixed waits.
const quiet = async (surface = panel, quietMs = 1000, timeoutMs = 30000) => {
  const look = async () => JSON.stringify([
    await mock.evaluate(() => {
      const m = window.__amwinsMock;
      const overlay = document.querySelector('#loadingDefault');
      return [m.saves, m.reloads ?? 0, m.steps.length, m.steps.at(-1), m.prevs ?? 0, !!overlay && getComputedStyle(overlay).display !== 'none'];
    }),
    await surface.evaluate(() => { const dock = document.querySelector('#dock'); return [dock.dataset.phase, dock.dataset.report]; }),
  ]);
  let last = null;
  let since = 0;
  for (const end = Date.now() + timeoutMs; Date.now() < end; await sleep(100)) {
    const now = await look();
    const [[saves, reloads, , , , loading], [phase]] = JSON.parse(now);
    if (now !== last) { last = now; since = Date.now(); continue; }
    if (saves === reloads && !loading && phase !== 'filling' && Date.now() - since >= quietMs) return;
  }
  throw new Error(`The mock and the panel did not settle in ${timeoutMs / 1000} s: ${last}`);
};
// Idle: no fill running on the tab (the dock's phase), and a fill's report in front (its time).
const idlePanel = () => panel.waitForFunction(() => {
  const dock = document.querySelector('#dock');
  return dock.dataset.phase !== 'filling' && !!dock.dataset.report;
}, null, { timeout: 20000, polling: 100 });
// The dock's way to fill the page again: its button, or its alternative while questions remain.
const fillAgain = () => panel.locator('#fill:not([hidden]):not(:disabled), #dock-alt[data-go="fill-again"]:not([hidden])').first();
const recorderContext = await sw.evaluate(async url => {
  const tab = (await chrome.tabs.query({})).find(tab => tab.url === url);
  const { session } = await chrome.storage.session.get('session');
  return { tabId: tab?.id, scope: session?.intakeId };
}, mock.url());
if (!Number.isInteger(recorderContext.tabId) || !recorderContext.scope) throw new Error('The mock tab or intake recorder scope is missing.');
const recordedKey = async selector => {
  const [{ result: key }] = await sw.evaluate(async ({ tabId, selector }) => chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] }, world: 'ISOLATED', args: [selector],
    func: selector => globalThis.__raterFieldKey?.(document.querySelector(selector)),
  }), { tabId: recorderContext.tabId, selector });
  if (!key) throw new Error(`The recorder field key is missing: ${selector}`);
  return key;
};
const acknowledgedEdit = async key => {
  try {
    await panel.waitForFunction(async ({ tabId, scope, key }) => {
      const { agentEditedKeys = [] } = await chrome.storage.local.get('agentEditedKeys');
      return agentEditedKeys.some(record => record.tabId === tabId && record.scope === scope && record.keys.includes(key));
    }, { ...recorderContext, key }, { timeout: 15000, polling: 100 });
  } catch (error) {
    throw new Error(`The recorder did not acknowledge the trusted agent edit: ${key}`, { cause: error });
  }
};
const resumeFromPanel = async () => {
  // The harness opens the side panel as a browser tab. Native clicks need that surface
  // in front on Windows, just as the agent would focus the real side panel to resume.
  await panel.bringToFront();
  await idlePanel();
  const oldReport = await panel.locator('#dock').getAttribute('data-report');
  const deadline = Date.now() + 15000;
  let lastTimeout;
  // Automatic follow-ups do not always replace the report. A click while one is running is
  // ignored. An accepted ordinary Fill starts a new report (the dock's data-report changes);
  // observing that also catches a fill that starts and finishes very quickly.
  const replaced = () => panel.locator('#dock').evaluate((dock, old) => dock.dataset.phase === 'filling' || dock.dataset.report !== old, oldReport);
  while (!await replaced()) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('The panel did not accept Fill after the recorder acknowledged the agent answers.', { cause: lastTimeout });
    try {
      await fillAgain().click({ timeout: Math.min(1000, remaining) });
      await panel.waitForFunction(old => { const dock = document.querySelector('#dock'); return dock.dataset.phase === 'filling' || dock.dataset.report !== old; }, oldReport, { timeout: Math.min(250, Math.max(1, deadline - Date.now())), polling: 50 });
    } catch (error) {
      if (error.name !== 'TimeoutError') throw error;
      lastTimeout = error;
    }
  }
  await idlePanel();
};
for (let round = 0; round < 20; round++) {
  await idlePanel();
  await quiet(); // the carrier's background save/reload and the next page's fill
  if (await panel.locator('#dock').getAttribute('data-phase') === 'filling') continue;
  const before = await atStep();
  const needs = await panel.locator('#report .row.need:not(.resolved) .row-label').allTextContents();
  const unresolved = needs.filter(label => label !== 'Declaration');
  console.log('Step:', before.step, 'saves:', before.saves, 'needs:', unresolved.join(', '));
  if (before.step === 'Underwriting' && needs.includes('Declaration')
    && await panel.locator('#report .row.need[data-finish="1"][data-field*="I declare" i]').count() === 1
    && await panel.locator('#dock-locate').isVisible()
    && !unresolved.length && AGENT_ANSWERS.every(([, , selector]) => agentAnswered.has(selector))) {
    reachedDeclaration = true;
    break;
  }
  if (!unresolved.length) continue; // next-page report may still be waiting behind the background save
  // A trusted edit or Save & Continue can land before the panel publishes its next report.
  // Wait only for recognized facts already answered in this or a completed step. Never
  // answer a control twice; the bounded loop and every hold/retention assertion stay active.
  const settlingReport = unresolved.every(label => {
    const matches = AGENT_ANSWERS.filter(([step, re]) =>
      (step === before.step || answeredSteps.get(step) < before.saves) && re.test(label));
    return matches.length > 0 && matches.every(([, , selector]) => agentAnswered.has(selector));
  });
  if (settlingReport) continue;
  const remaining = [...AGENT_ANSWERS];
  const answers = unresolved.map(label => {
    const index = remaining.findIndex(([step, re]) => step === before.step && re.test(label));
    return index < 0 ? null : remaining.splice(index, 1)[0];
  });
  if (!answers.length || answers.some(answer => !answer)) {
    manualFailures.push(`Unexpected unresolved questions on ${before.step}: ${unresolved.join(', ')}`);
    break;
  }
  // The agent has not answered yet: the blank facts must remain unresolved and Continue held, the
  // mock and the panel quiet for 1.5 s meanwhile.
  await quiet(panel, 1500);
  const held = await atStep();
  if (held.step !== before.step || held.saves !== before.saves) {
    manualFailures.push(`Continue ran before the agent answered ${before.step}`);
    break;
  }
  await mock.bringToFront();
  for (const [, , selector, value] of answers) {
    const key = await recordedKey(selector);
    const control = mock.locator(selector);
    const blank = await control.evaluate(el => el.type === 'radio'
      ? ![...document.querySelectorAll(`input[name="${el.name}"]`)].some(r => r.checked) : !el.value);
    if (!blank) manualFailures.push(`Manual fact was filled before the agent answered: ${selector}`);
    // Observe the real native event: selectOption() dispatches a synthetic change and cannot
    // establish the recorder's trusted agent-answer provenance, so use keyboard selection.
    await control.evaluate(el => {
      el.__harnessTrustedChange = false;
      el.addEventListener('change', event => { if (event.isTrusted) el.__harnessTrustedChange = true; });
    });
    if (await control.evaluate(el => el.type === 'radio')) await control.check();
    else if (await control.evaluate(el => el.tagName === 'SELECT')) {
      const prefix = await control.evaluate((el, want) => {
        const labels = [...el.options].map(option => option.text.trim());
        const label = [...el.options].find(option => option.value === want)?.text.trim();
        if (!label) return null;
        for (let n = 1; n <= label.length; n++) {
          const candidate = label.slice(0, n);
          if (labels.filter(text => text.toLowerCase().startsWith(candidate.toLowerCase())).length === 1) return candidate;
        }
        return null;
      }, value);
      if (!prefix) throw new Error(`Synthetic answer has no unique keyboard prefix: ${selector}`);
      await control.focus();
      await control.pressSequentially(prefix); // native select type-ahead works in headless macOS Chromium
      await control.press('Tab');
    } else {
      await control.click();
      await control.press('ControlOrMeta+A');
      await control.pressSequentially(value);
      await control.press('Tab');
    }
    if (!await control.evaluate((el, want) => el.__harnessTrustedChange && el.value === want, value)) manualFailures.push(`No trusted agent change: ${selector}`);
    await acknowledgedEdit(key);
    agentAnswered.add(selector);
  }
  answeredSteps.set(before.step, before.saves);
  // A trusted edit can schedule a follow-up fill; the explicit panel click is still the
  // ordinary resume action and must preserve every correction the recorder just observed.
  await resumeFromPanel();
  const afterResume = await atStep();
  const freshNeeds = await panel.locator('#report .row.need:not(.resolved) .row-label').allTextContents();
  if (afterResume.step === before.step && freshNeeds.some(label => answers.some(([, re]) => re.test(label)))) {
    manualFailures.push(`The fresh report still needs acknowledged agent answers on ${before.step}: ${freshNeeds.join(', ')}`);
    break;
  }
}
for (const [, , selector] of AGENT_ANSWERS) if (!agentAnswered.has(selector)) manualFailures.push(`Manual hold wasn't exercised: ${selector}`);
const scripts = await panel.evaluate(() => window.__scripts);
const savesSoFar = await mock.evaluate(() => window.__amwinsMock.saves);
console.log(`Kit put into the page: ${scripts.kit} times, ${scripts.calls} executeScript calls in all, over ${savesSoFar} Save & Continue (${(scripts.kit / Math.max(1, savesSoFar)).toFixed(1)} and ${(scripts.calls / Math.max(1, savesSoFar)).toFixed(1)} per Continue)`);
const docScrolled = await panel.evaluate(() => window.__docScrolled);
console.log('Panel document scrolled at most:', docScrolled);
if (docScrolled) console.log('SCROLLED: the panel\'s document scrolled, so its header and client strip went out of view.');
if (manualFailures.length) console.log('MANUAL:', manualFailures.join('; '));
// Every step's answers must survive the site's background save and reload (it redraws all
// steps from what was saved): read them once the last reload has landed.
await quiet();
const kept = await mock.evaluate(() => {
  const v = (sel) => { const el = document.querySelector(sel); if (!el) return '(missing)'; if (el.type === 'checkbox') return el.checked; if (el.classList.contains('datepicker-input')) return el._pickerDate ?? ''; return el.tagName === 'SELECT' ? el.selectedOptions[0]?.text.trim() ?? '' : el.value; };
  return {
    additionalInterest: document.querySelector('input[name="hasAdditionalInterest"]:checked')?.value,
    valuedLossRuns: document.querySelector('input[name="valuedLossRuns"]:checked')?.value,
    claimFreeLossRuns: document.querySelector('input[name="canProvideClaimFreeLossRun"]:checked')?.value,
    currentCarrier: v('#howLongWithCurrentCarrier'),
    licenseYear: v('#driversPanel .app-rp-section[data-id="0"] [data-id="licenseYear"]'),
    secondLicenseYear: v('#driversPanel .app-rp-section[data-id="1"] [data-id="licenseYear"]'),
    secondGender: v('#driversPanel .app-rp-section[data-id="1"] [data-id="gender"]'),
    maritalStatus: v('#driversPanel .app-rp-section[data-id="0"] [data-id="martialStatus"]'),
    secondMaritalStatus: v('#driversPanel .app-rp-section[data-id="1"] [data-id="martialStatus"]'),
    vehicleLeased: document.querySelector('input[name="vehicleLeased"]:checked')?.value,
    declaration: v('#accept'),
    entityType: v('#entityType'), yrsInBusiness: v('#yrsInBusiness'), mailingState: v('#mailingState'), natureOfBusiness: v('#natureOfBusiness'), ownerDob: v('#ownerDob'),
    driverFirst: v('#driversPanel [data-id="firstName"]'), driverDob: v('#driversPanel [data-id="dateOfBirth"]'), gender: v('#driversPanel [data-id="gender"]'),
    usage: v('#vehiclesPanel [data-id="usageType"]'), bodyType: v('#vehiclesPanel [data-id="bodyType"]'),
    medicalPayment: v('#medicalPayment'), symbol6: v('#autoSymbol6'), towing: v('#towingAndLaborReimbursement'),
    um: v('#uninsuredMotoristsLimit'), comp: v('#comprehensiveDeductible'),
    prior0: v('#priorCarrierCoveragePanel0 [data-id="carrierName"]'), prior1: v('#priorCarrierCoveragePanel1 [data-id="carrierName"]'), prior2: v('#priorCarrierCoveragePanel2 [data-id="carrierName"]'),
  };
});
// The sample intake: Illinois, vehicle 1 a Van (Cargo Van on AmWINS); drivers born 1988 and 1995,
// so license years 2005 and 2012 and gender MALE (TNI standards, no gender set); the first driver
// Single on the PDF, the second the agent's DIVORCED (AGENT_ANSWERS).
const EXACT = { additionalInterest: '0', valuedLossRuns: '0', claimFreeLossRuns: '0', currentCarrier: '1 TO 2 YEARS', licenseYear: '2005', secondLicenseYear: '2012', gender: 'MALE', secondGender: 'MALE', maritalStatus: 'SINGLE', secondMaritalStatus: 'DIVORCED', vehicleLeased: '0', prior0: 'NO PRIOR', prior1: 'NO PRIOR', prior2: 'NO PRIOR', mailingState: 'Illinois', bodyType: 'Cargo Van', medicalPayment: '$5,000', towing: '$75', usage: 'FOR HIRE', natureOfBusiness: 'TRANSPORTATION' };
const lost = Object.entries(kept).filter(([k, x]) => k !== 'declaration' && (x == null || x === '' || x === false || x === '(missing)' || x === 'State' || (k in EXACT && x !== EXACT[k]))).map(([k]) => k);
console.log('Kept after the reloads:', JSON.stringify(kept));
const seenMarks = DEFAULTS ? await mock.evaluate(() => window.__e2eMarks ?? {}) : {};
if (lost.length) console.log('LOST:', lost.join(', '));

// The quote summary at the finished declaration handoff, before going back (UX-05): every step filled, each answer with its source,
// read only; Save summary puts one HTML file in Downloads; the carrier's page doesn't change.
let summaryOk = false;
let at = 'open';
try {
  // The carrier page as it is: the mock's own record and every control's value.
  const pageNow = () => mock.evaluate(() => JSON.stringify([window.__amwinsMock,
    [...document.querySelectorAll('input, select, textarea')].map((el) => [el.id || el.name || '', el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value])]));
  const mockBefore = await pageNow();
  await panel.locator('#dock[data-phase="finished"]').waitFor({ timeout: 5000 });
  await summaryAction.waitFor({ timeout: 5000 });
  if (process.argv[2]) await panel.screenshot({ path: path.join(process.argv[2], 'finished-summary.png'), animations: 'disabled' });
  await summaryAction.click();
  at = 'shown';
  await panel.locator('#summary-view').waitFor({ state: 'visible', timeout: 5000 });
  const pages = await panel.locator('.summary-page > h4 .title').allTextContents();
  // Every step the quote went through on the mock, each a page of the summary (and of its file). The
  // mock names a step a little differently from AmWINS' heading the panel reads (Coverage, Coverages).
  const visited = [...new Set(await mock.evaluate(() => window.__amwinsMock.steps))];
  const rows = await panel.locator('.summary-row').count();
  const boxes = await panel.locator('#summary-view input, #summary-view select, #summary-view textarea').count();
  // A known answer with its source: Coverage's medical payment, TNI's standard $5,000.
  const medical = await panel.locator('.summary-row').evaluateAll((els) => els.map((el) => [el.querySelector('.summary-q')?.textContent, el.querySelector('.summary-a')?.textContent, el.querySelector('.summary-tag')?.textContent])
    .find(([q]) => /^medical payment$/i.test(q ?? '')) ?? null);
  const download = panel.waitForEvent('download', { timeout: 10000 });
  download.catch(() => {});
  at = 'save';
  await panel.click('#summary-save');
  at = 'download';
  const file = await download;
  const html = fs.readFileSync(await file.path(), 'utf8');
  const saved = await panel.locator('#summary-saved').textContent();
  await panel.click('#summary-back');
  await panel.locator('#summary-view').waitFor({ state: 'hidden', timeout: 5000 });
  if (!await summaryAction.evaluate((el) => el === document.activeElement)) throw new Error('Summary did not restore dock focus');
  const mockAfter = await pageNow();
  console.log('Quote summary:', JSON.stringify({ visited, pages, rows, boxes, medical, file: file.suggestedFilename(), bytes: html.length, saved, pageUnchanged: mockBefore === mockAfter }));
  summaryOk = visited.length >= 4 && visited.every((step) => pages.some((title) => title.startsWith(step))) && rows > 10 && boxes === 0 && /^quote-summary-.+\.html$/.test(file.suggestedFilename())
    && visited.every((step) => html.includes(`<h3>${step}`)) && html.startsWith('<!doctype html>') && !/<script/i.test(html) && html.includes('AmWINS') && /Saved quote-summary-/.test(saved ?? '') && mockBefore === mockAfter
    && medical?.[1] === '$5,000' && medical?.[2] === 'TNI standard' && /<td>medical payment<\/td><td>\$5,000<\/td><td>TNI standard<\/td>/i.test(html);
} catch (e) { console.log('QUOTE SUMMARY:', at, String(e.message).split(String.fromCharCode(10)).slice(0, 12).join(' | ')); }
if (!summaryOk) console.log('QUOTE SUMMARY: the summary did not list the steps read-only, save its HTML file, or left the carrier page changed.');

// Go back with the snapshot open. Escape must still land on a visible control when its
// dock opener disappears, and the panel must leave the agent there (no second Save & Continue).
await summaryAction.click({ timeout: 5000 });
await panel.locator('#summary-close:focus').waitFor({ timeout: 3000 });
const savesBefore = await mock.evaluate(() => window.__amwinsMock.saves);
const prevsBefore = await mock.evaluate(() => window.__amwinsMock.prevs ?? 0);
await mock.evaluate(() => document.querySelector('.form-tab:not([style*="none"]) [data-id="prevButton"], [data-id="prevButton"]:not([style*="none"])')?.click());
await mock.waitForFunction((n) => (window.__amwinsMock.prevs ?? 0) > n, prevsBefore, { timeout: 5000, polling: 50 });
// Nothing should happen now: watched for 4 s of quiet, long enough for a follow-up fill to start.
await quiet(panel, 4000);
if (await summaryAction.count()) throw new Error('Summary remained visible away from the finished step.');
await panel.keyboard.press('Escape');
await panel.locator('#summary-view').waitFor({ state: 'hidden', timeout: 3000 });
const returnedTo = await panel.evaluate(() => document.activeElement.id);
console.log('Summary focus after step change:', returnedTo);
if (returnedTo !== 'client-card') noteError('PANEL', 'Expected client details focus after Summary, got ' + returnedTo);
const stayed = await mock.evaluate(() => ({ step: window.__amwinsMock.steps.at(-1), saves: window.__amwinsMock.saves }));
console.log('After Prev:', JSON.stringify(stayed));
const lastMock = await mock.evaluate(() => JSON.stringify(window.__amwinsMock));
console.log('MOCK', lastMock);
console.log('REPORT', (await panel.textContent('#report')).replace(/\s+/g, ' ').slice(0, 1500));
if (process.argv[2]) await panel.screenshot({ path: path.join(process.argv[2], 'panel.png'), fullPage: true });
// An earlier step's answers from the page history: shown read-only (nothing to change there),
// then back to this step's.
const earlierPages = await panel.locator('#page-menu button').allTextContents();
console.log('Earlier pages:', earlierPages.join(', '));
let earlierOk = earlierPages[0] === 'Live' && earlierPages.includes('Insured Info');
if (earlierOk) {
  await panel.locator('#page-menu').getByRole('button', { name: 'Insured Info', exact: true }).first().click();
  const firstRow = panel.locator('#past .row').first();
  await firstRow.waitFor({ timeout: 5000 });
  await firstRow.locator('.row-head').click();
  if (process.argv[2]) {
    await panel.click('#key-btn');
    await panel.screenshot({ path: path.join(process.argv[2], 'earlier-page.png'), fullPage: true, animations: 'disabled' });
    // As wide as a side panel.
    const size = panel.viewportSize();
    await panel.setViewportSize({ width: 380, height: 860 });
    await panel.screenshot({ path: path.join(process.argv[2], 'earlier-page-narrow.png'), animations: 'disabled' });
    await panel.setViewportSize(size);
    await panel.click('#key-btn');
  }
  earlierOk = await panel.locator('#report').isHidden() && !await firstRow.locator('.change, .mark-done, .show-on-page').evaluateAll((els) => els.some((e) => e.offsetParent !== null));
  const live = panel.locator('#dock-live');
  earlierOk &&= await live.isVisible() && /Back to live Coverage/.test(await live.innerText());
  await live.click();
  earlierOk &&= await panel.locator('#past').isHidden() && await panel.locator('#report').isVisible();
}
if (!earlierOk) console.log('EARLIER PAGES: the page history did not show Insured Info read-only and come back to this step.');
// The events the panel uploaded (it sends right after the intake loads, then every minute).
await panel.evaluate(() => document.getElementById('upload-usage')?.click()).catch(() => {});
const eventsIn = () => {
  const dir = path.join(usageDir, 'events');
  return fs.existsSync(dir) ? fs.readdirSync(dir).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).type)) : [];
};
for (const end = Date.now() + 10000; Date.now() < end && !eventsIn().includes('intake_loaded'); await sleep(100));
// Pop out: the panel in a window of its own follows the quote's tab (the browser window the agent
// last used) and fills it, and the copy that was open gives way, so one copy fills at a time.
// Back to the side panel opens Chrome's side panel and closes the window; a window popped out
// again closes that side panel. Nothing is declared or submitted.
let poppedOk = false;
const panelPages = () => ctx.pages().filter((p) => p.url().includes('/sidepanel/sidepanel.html'));
// Chrome's side panel isn't a page Playwright shows: the extension's own count of them.
const sidePanels = () => sw.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).length);
const within = async (ms, check) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await check()) return true;
  return false;
};
try {
  await panel.bringToFront();
  const opened = ctx.waitForEvent('page', { timeout: 10000 });
  const gaveWay = panel.waitForEvent('close', { timeout: 10000 });
  // Either can fail while the other is awaited: the catch below reports it.
  opened.catch(() => {});
  gaveWay.catch(() => {});
  await panel.click('#pop-out');
  const popup = await opened;
  await popup.waitForURL(/sidepanel\.html\?window=popup$/, { timeout: 10000 });
  await gaveWay;
  await mock.bringToFront();
  await onAmwins(popup);
  // Native clicks need the panel's surface in front on Windows; the quote's window stays the last used.
  await popup.bringToFront();
  // The new copy makes the reports kept in session storage again (W43-39): the earlier steps are in
  // its page history before it fills anything.
  const restoredOk = await within(5000, async () => (await popup.locator('#page-menu button').allTextContents()).includes('Insured Info'));
  console.log('Restored pages:', (await popup.locator('#page-menu button').allTextContents()).join(', '));
  // Its dock shows the step's restored report (Continued, Fill this page again) a moment after the
  // page history lists it: a click before then finds the Fill this page it shows meanwhile, hidden as
  // the report comes.
  await popup.waitForFunction(() => !!document.getElementById('dock')?.dataset.report, null, { timeout: 5000 });
  const before = await popup.locator('#dock').getAttribute('data-report');
  await popup.locator('#fill:not([hidden]):not(:disabled), #dock-alt[data-go="fill-again"]:not([hidden])').first().click({ timeout: 10000 });
  await popup.waitForFunction((old) => {
    const dock = document.querySelector('#dock');
    return dock.dataset.phase !== 'filling' && !!dock.dataset.report && dock.dataset.report !== old;
  }, before, { timeout: 30000, polling: 100 });
  await quiet(popup);
  const after = await mock.evaluate(() => ({ step: window.__amwinsMock.steps.at(-1), submitted: window.__amwinsMock.submitted, declared: document.querySelector('#accept')?.checked }));
  const buttons = { dock: await popup.locator('#dock-back').isVisible(), popOut: await popup.locator('#pop-out').isVisible() };
  console.log('Popped out:', JSON.stringify({ panels: panelPages().length, ...after, ...buttons }), (await popup.textContent('#report')).replace(/\s+/g, ' ').slice(0, 300));
  if (process.argv[2]) {
    await popup.setViewportSize({ width: 420, height: 860 });
    await popup.screenshot({ path: path.join(process.argv[2], 'popped.png'), animations: 'disabled' });
  }
  poppedOk = restoredOk && panelPages().length === 1 && panelPages()[0] === popup && !after.submitted && !after.declared && buttons.dock && !buttons.popOut;
  const docked = popup.waitForEvent('close', { timeout: 10000 });
  docked.catch(() => {});
  await popup.click('#dock-back');
  await docked;
  const dockedOk = await within(5000, async () => await sidePanels() === 1);
  const reopened = ctx.waitForEvent('page', { timeout: 10000 });
  reopened.catch(() => {});
  await sw.evaluate(() => chrome.windows.create({ url: chrome.runtime.getURL('sidepanel/sidepanel.html?window=popup'), type: 'popup' }));
  await reopened;
  const gaveWayOk = await within(5000, async () => await sidePanels() === 0);
  const still = await mock.evaluate(() => ({ submitted: window.__amwinsMock.submitted, declared: document.querySelector('#accept')?.checked }));
  console.log('Back to the side panel:', JSON.stringify({ dockedOk, gaveWayOk, ...still }));
  poppedOk &&= dockedOk && gaveWayOk && !still.submitted && !still.declared;
} catch (error) {
  console.log('POP OUT:', error.message);
}
if (!poppedOk) console.log('POP OUT: the panel in its own window did not replace the open one, show the earlier steps’ reports, follow the quote tab and fill it, go back to the side panel, or give way to a new window, or something was declared or submitted.');
await ctx.close();
await new Promise((resolve) => usageServer.close(resolve));
const received = eventsIn();
const stored = fs.readdirSync(path.join(usageDir, 'events')).flatMap((f) => fs.readFileSync(path.join(usageDir, 'events', f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
const profileWhole = stored.some((e) => e.type === 'intake_profile' && !e.dropped);
fs.rmSync(usageDir, { recursive: true, force: true });
const toProduction = outside.filter((r) => r.includes(`//${PRODUCTION_HOST}/`));
console.log(`Usage: ${received.length} events to the local server (${[...new Set(received)].join(', ')}), ${outside.length} requests off this machine (${toProduction.length} to production)`);
if (outside.length) console.log('OFF THIS MACHINE:', outside.join('; '));
const usageOk = !outside.length && received.includes('intake_loaded') && profileWhole;
// Every event is stamped with the build's channel: the store build's are 'store'.
const channels = [...new Set(stored.map((e) => e.channel))];
const channelOk = channelUiOk && channels.length === 1 && channels[0] === CHANNEL;
if (!channelOk) console.log(`CHANNEL: events stamped ${JSON.stringify(channels)}, want only ${CHANNEL}.`);
// Agents' own defaults: what was filled and logged.
let defaultsOk = true;
if (DEFAULTS) {
  // The settings each quote logs (agent_settings is logged on practice pages too; a fill there never
  // is, so fill_run's defaultsHash and fill_field's source are the unit tests', not this run's).
  const marks = { um: seenMarks.uninsuredMotoristsLimit ?? null, comp: seenMarks.comprehensiveDeductible ?? null };
  const settingsLogged = stored.filter((e) => e.type === 'agent_settings' && Array.isArray(e.defaults)).sort((a, b) => Date.parse(a.t) - Date.parse(b.t)).map((e) => e.defaults);
  const mine = MINE;
  // The same defaults, whatever order the server keeps each one's keys in.
  const sameList = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => Object.keys(b[i]).length === Object.keys(x).length && Object.entries(b[i]).every(([k, v]) => x[k] === v));
  // The page marks the agent's own default teal (`own`), TNI's standard blue (`standard`).
  const logged = [{ id: 'umCsl', value: 300000 }, { id: 'compDeductible', value: 500 }];
  const want = DEFAULTS === 'advanced' ? { um: '$500K', comp: '$500', mark: 'own', logged: [...logged, { id: 'umCsl', value: 500000, carrier: 'amwins' }] }
    : mine ? { um: '$300K', comp: '$500', mark: 'own', logged } : { um: '$100K', comp: '$1,000', mark: 'standard', logged: [] };
  console.log('Defaults:', JSON.stringify({ um: kept.um, comp: kept.comp, umMark: marks.um, compMark: marks.comp, logged: settingsLogged.at(-1) ?? null }));
  defaultsOk = defaultsAsked && kept.um === want.um && kept.comp === want.comp && marks.um === want.mark && marks.comp === want.mark
    && sameList(settingsLogged.at(-1), want.logged);
  if (!defaultsOk) console.log(`DEFAULTS: ${mine ? 'the agent\'s amounts were not filled or logged as theirs' : 'TNI\'s amounts were not filled, or defaults were logged'}.`);
}
console.log(`Errors: ${errors.length}${errors.length ? ` (${errors.join('; ')})` : ''}`);
const result = JSON.parse(await Promise.resolve(lastMock));
const ok = channelOk && defaultsOk && recordingOk && usageOk && !errors.length && !docScrolled && earlierOk && summaryOk && poppedOk && reachedDeclaration && !manualFailures.length && !kept.declaration && !lost.length && result.steps.includes('Underwriting') && savesBefore === 4 && !result.submitted && stayed.step === 'Coverage' && stayed.saves === savesBefore;
console.log(ok ? `OK: ${DEFAULTS === 'advanced' ? 'the quote asked whose defaults it takes and held filling, AmWINS\' own UM $500K (Advanced, over the basic $300K) and the comprehensive $500 were filled marked as the agent\'s own and logged with the carrier, ' : DEFAULTS === 'mine' ? 'the quote asked whose defaults it takes and held filling, the agent\'s UM $300K and comprehensive $500 were filled marked as their own on the page and logged in agent_settings, ' : DEFAULTS === 'tni' ? 'the quote asked whose defaults it takes and held filling, Use TNI\'s filled TNI\'s amounts marked as standards and logged an empty list, ' : ''}${RECORDS ? 'a developer recording of the first fill saved its page, fill and panel events and a layout, and the report read it, ' : ''}manual facts held Continue, trusted agent answers survived reloads, going back stayed there, an earlier step showed read-only, the quote summary listed the steps read-only and saved its HTML file, the panel popped out alone with the earlier steps’ reports, filled and went back to the side panel, declaration and Submit stayed untouched, usage went only to the local server, nothing left this machine, and nothing logged an error.` : !channelOk ? `FAILED: the ${CHANNEL} build's channel (above).` : !defaultsOk ? 'FAILED: agents\' own defaults (above).' : !recordingOk ? 'FAILED: the developer recording (above).' : !usageOk ? 'FAILED: a request left this machine, or usage events did not reach the local server.' : errors.length ? 'FAILED: an error was logged (above).' : 'FAILED: the panel’s document scrolled, manual facts did not hold Continue, trusted answers were lost, declaration was ticked, Prev did not stay put, the earlier step was not shown read-only, the quote summary failed, or Pop out failed.');
process.exit(ok ? 0 : 1);
