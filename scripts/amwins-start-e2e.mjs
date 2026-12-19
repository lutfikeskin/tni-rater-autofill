#!/usr/bin/env node
// @ts-nocheck -- harness script like extension-e2e.mjs; not type-checked yet
// W53-01 (2026-12-19): the agent clicks Open New Application on AmWINS' Commercial Lines while the
// start page's automatic fill is still running. The packaged extension (dist/tni-rater-autofill,
// npm run package) runs in Chromium with its back/forward cache ON, as Chrome has it: the page the
// agent left is then kept frozen, and the fill's executeScript call on it never returns. The run
// passes only when the application (/application/businessauto) fills by itself and no fill_error
// is logged, and, gone Back to the start page, the fill that was frozen there doesn't go on: it would
// open a second application. It needs no replay server: the mock pages are served from this repository.
//
//   npm run package && node scripts/amwins-start-e2e.mjs

import { chromium } from 'playwright';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { createServer } from '../server/index.mjs';

const ext = path.resolve(process.env.E2E_EXT_DIR || 'dist/tni-rater-autofill');
const HOST = 'e2e-mock.amwinsadmittedplacement.com';
const APP = '/application/businessauto/test/fixtures/amwins/application.html';
const usageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rater-usage-'));
const usageServer = createServer({ dataDir: usageDir });
await new Promise((resolve) => usageServer.listen(0, '127.0.0.1', resolve));
const usageUrl = `http://127.0.0.1:${usageServer.address().port}`;
// The repository's own files for the application mock.
const files = http.createServer((q, r) => {
  const file = path.join(process.cwd(), decodeURIComponent(new URL(q.url, 'http://x').pathname));
  if (!file.startsWith(process.cwd()) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { r.statusCode = 404; return r.end(); }
  r.setHeader('content-type', file.endsWith('.html') ? 'text/html' : file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'application/octet-stream');
  r.end(fs.readFileSync(file));
});
await new Promise((resolve) => files.listen(0, '127.0.0.1', resolve));
const filesUrl = `http://127.0.0.1:${files.address().port}`;

// A start page that stays busy for 4 s once the state is in (its DOM never goes quiet), so the fill is still running when the agent clicks.
const START = `<!doctype html><title>Commercial Lines (mock)</title><h1>Commercial Lines</h1>
<label for="rs">Select a risk state</label><select id="rs"><option value="">Select</option>${['Illinois', 'Texas', 'Florida'].map((s) => `<option>${s}</option>`).join('')}</select>
<button id="open" disabled onclick="location.href='${APP}'">Open New Application</button><div id="busy"></div>
<script>document.getElementById('open').addEventListener('click', () => sessionStorage.setItem('opened', Number(sessionStorage.getItem('opened') ?? 0) + 1));
addEventListener('pageshow', (e) => { if (e.persisted) { sessionStorage.setItem('restored', '1'); document.getElementById('open').disabled = false; } });
document.getElementById('rs').addEventListener('change', () => { const t = setInterval(() => { document.getElementById('busy').replaceChildren(document.createElement('i')); }, 40); setTimeout(() => clearInterval(t), 4000); });</script>`;

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'rater-ext-')), {
  channel: 'chromium', headless: true,
  // Playwright turns the back/forward cache off; Chrome has it on, and it is what holds the call.
  ignoreDefaultArgs: ['--disable-back-forward-cache'],
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--enable-features=BackForwardCache', '--disable-features=BackForwardCacheMemoryControls',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1', '--no-proxy-server'],
});
await ctx.route((url) => !['localhost', '127.0.0.1'].includes(url.hostname) && url.hostname !== HOST && /^https?:$/.test(url.protocol), (route) => route.abort());
await ctx.route((url) => url.hostname === HOST, async (route) => {
  const { pathname, search } = new URL(route.request().url());
  if (pathname === '/commerciallines') return route.fulfill({ contentType: 'text/html', body: START });
  const local = pathname.startsWith('/application/businessauto/') ? pathname.slice('/application/businessauto'.length) : pathname;
  route.fulfill({ response: await route.fetch({ url: `${filesUrl}${local}${search}` }) });
});
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = new URL(sw.url()).host;
await sw.evaluate(async ({ serverUrl }) => {
  const { settings = {} } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...settings, serverUrl, aiOn: false, lunaNames: false, checkBeforeContinue: false, autoPages: true, agent: 'E2E' } });
}, { serverUrl: usageUrl });
const mock = await ctx.newPage();
await mock.goto(`https://${HOST}/commerciallines`);
const panel = await ctx.newPage();
await panel.setViewportSize({ width: 400, height: 860 });
await panel.goto(`chrome-extension://${id}/sidepanel/sidepanel.html`);
await mock.bringToFront();
await panel.waitForFunction(() => /^AmWINS/.test(document.querySelector('#site')?.textContent ?? ''), null, { timeout: 10000 });
await panel.setInputFiles('#file', 'test/fixtures/sample-intake.pdf');
await panel.waitForFunction(async () => !!(await chrome.storage.session.get('intake')).intake, null, { timeout: 15000, polling: 100 });
await mock.bringToFront();
// The start page's own fill is under way once it has put the risk state in.
await mock.waitForFunction(() => document.querySelector('#rs')?.value, null, { timeout: 20000 }).catch(async (e) => { console.log(await panel.evaluate(() => document.body.innerText.slice(0, 1500))); throw e; });
console.log('start page filled its risk state:', await mock.inputValue('#rs'));
// The agent's own click, mid-fill.
await mock.evaluate(() => { const b = document.querySelector('#open'); b.disabled = false; b.click(); });
await mock.waitForURL(/businessauto/, { timeout: 10000 });
const t0 = Date.now();
let filled = null;
try {
  await mock.waitForFunction(() => document.querySelector('#name')?.value || document.querySelector('#mailingAddress')?.value, null, { timeout: 45000, polling: 250 });
  filled = Date.now() - t0;
} catch { /* reported below */ }
await panel.waitForTimeout(500);
if (filled == null) console.log('panel:', (await panel.evaluate(() => document.body.innerText)).replace(/\n+/g, ' | ').slice(0, 900), '\nmock url:', mock.url());
const events = fs.existsSync(path.join(usageDir, 'events'))
  ? fs.readdirSync(path.join(usageDir, 'events')).flatMap((f) => fs.readFileSync(path.join(usageDir, 'events', f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))) : [];
const errors = events.filter((e) => e.type === 'fill_error').map((e) => e.error);
// Back to the start page, with the panel closed so that no new fill starts there: the frozen page
// comes back as it was, its fill with it.
await panel.close();
await mock.goBack({ waitUntil: 'commit' });
await mock.waitForTimeout(8000);
const back = await mock.evaluate(() => ({ page: location.pathname, restored: sessionStorage.getItem('restored') === '1', opened: Number(sessionStorage.getItem('opened')) }));
const stayed = back.page === '/commerciallines' && back.restored && back.opened === 1;
await ctx.close(); usageServer.close(); files.close();
fs.rmSync(usageDir, { recursive: true, force: true });
const ok = filled != null && !errors.length && stayed;
console.log(ok ? `OK: the application filled by itself ${(filled / 1000).toFixed(1)} s after the agent's click; no fill_error logged; Back opened no second application.`
  : `FAILED: the application ${filled == null ? 'was not filled within 45 s of the agent\'s click' : 'filled'}; fill_error: ${JSON.stringify(errors)}; after Back: ${JSON.stringify(back)}`);
process.exit(ok ? 0 : 1);
