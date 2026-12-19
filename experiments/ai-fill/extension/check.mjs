// Run after building. Use a temporary browser, local markup and a fake Luna reply.
// The test copy grants mock origins in place of the toolbar gesture required by activeTab.
import { once } from 'node:events';
import { createApp, assets } from '../server.mjs';
import { JSDOM } from 'jsdom';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { extensionOrigin } from './luna.mjs';

import { checkPilot } from './check-pilot.mjs';
import { simulated } from '../pilot/doubles.mjs';
const traffic = [];
const root = fileURLToPath(new URL('.', import.meta.url));
const sandbox = await mkdtemp(join(tmpdir(), 'luna-preview-check-'));
const ext = join(sandbox, 'extension');
const pdf = join(root, '../../../test/fixtures/sample-intake.pdf');
const fixture = async (path) =>
  new JSDOM(await readFile(join(root, '../../../test/fixtures/', path), 'utf8')).window.document;
const geico = await fixture('geico/quote.html');
// GEICO populates the current step's light DOM after load.
geico.querySelector('gds-progress-bar').append(geico.querySelector('template[data-step]').dataset.step);
const radio = geico
  .querySelector('template[data-step]')
  .content.querySelector('gds-radio-button-group[id*="TeamDrivingOrSlipSeating"]');
const amwins = await fixture('amwins/application.html');
const underwriting = amwins.querySelector('.form-tab[data-title="Underwriting"]');
underwriting.removeAttribute('style');
const sources = [
  [
    'https://quoting.foragentsonly.com/Express/Default.aspx?pageName=AddDriver',
    '<fieldset><legend>Does this driver have a Commercial Driver\'s License (CDL)?</legend><label><input fieldref="DriverInput.HasCDL" type="radio" name="has" checked>Yes</label><label><input fieldref="DriverInput.HasCDL" type="radio" name="has">No</label></fieldset>',
  ],
  [
    'https://sales.geico.com/quote',
    '<title>Business Class &amp; USDOT</title>' +
      geico.querySelector('gds-progress-bar').outerHTML +
      radio.outerHTML,
  ],
  ['https://myagency.amwinsadmittedplacement.com/application/businessauto', underwriting.outerHTML],
];
const extra =
  '<label>Is the operator licensed for commercial driving?<select name="NewLabel"><option>Yes</option><option>No</option></select></label><input type="hidden" value="PRIVATE"><input aria-label="First name" value="PRIVATE"><label>Authorize payment<input type="checkbox"></label>';
await cp(join(root, '../dist/luna-preview'), ext, { recursive: true });
const manifest = JSON.parse(await readFile(join(ext, 'manifest.json'), 'utf8'));
assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'sidePanel']);
assert.deepEqual(manifest.host_permissions, ['http://127.0.0.1/*']);
assert.equal(manifest.content_scripts, undefined);
manifest.host_permissions.push(...sources.map(([url]) => new URL(url).origin + '/*'));
await writeFile(join(ext, 'manifest.json'), JSON.stringify(manifest));
const app = createApp({
  files: await assets(),
  apiKey: 'mock',
  googleKey: 'mock',
  fetchImpl: async (url, init) => {
    traffic.push(JSON.parse(init.body));
    return simulated(url, init);
  },
  directory: join(sandbox, 'history'),
}).listen(0, '127.0.0.1');
await once(app, 'listening');
const address = app.address();
assert.ok(address && typeof address === 'object');
const origin = 'http://127.0.0.1:' + address.port;
const context = await chromium.launchPersistentContext(join(sandbox, 'profile'), {
  channel: 'chromium',
  headless: true,
  args: [
    '--disable-extensions-except=' + ext,
    '--load-extension=' + ext,
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--no-proxy-server',
    '--disable-background-networking',
  ],
});
try {
  const saves = [],
    calls = [],
    unexpected = [],
    errors = [];
  await context.route('**/*', async (route) => {
    const request = route.request(),
      url = request.url();
    const entry = sources.find(([u]) => u === url);
    if (entry)
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' + entry[1] + extra });
    if (url === 'http://127.0.0.1:8796/api/preview/luna') {
      calls.push({ body: request.postDataJSON(), origin: request.headers().origin });
      return route.fulfill({ json: { concepts: ['driver.cdl'] } });
    }
    if (url.startsWith(origin + '/')) return route.continue();
    if (/^http:\/\/127\.0\.0\.1:8796\/api\/preview\/(test|library|pilot)$/.test(url)) {
      if (url.endsWith('/test')) saves.push(request.postDataJSON());
      else if (url.endsWith('/library')) assert.deepEqual(request.postDataJSON(), {});
      const response = await fetch(origin + new URL(url).pathname, {
        method: 'POST',
        headers: { origin: request.headers().origin, 'content-type': 'application/json' },
        body: request.postData(),
      });
      const payload = await response.json();
      // Simulate a lost acknowledgement after the server has committed an edit.
      if (url.endsWith('/test') && saves.length === 3 && response.ok)
        return route.fulfill({ json: { saved: false } });
      return route.fulfill({ status: response.status, json: payload });
    }
    if (url.startsWith(extensionOrigin + '/')) return route.continue();
    unexpected.push(new URL(url).origin);
    return route.abort();
  });
  const dash = await context.newPage();
  dash.setDefaultTimeout(4500);
  dash.on('pageerror', (e) => errors.push(e.message));
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  page.on('pageerror', (err) => errors.push(err.message.slice(0, 100)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 100));
  });
  const carrier = context.pages()[0];
  const click = async (name) => page.getByRole('button', { name, exact: true }).click();
  const save = async (file, target = page) => {
    if (process.env.PREVIEW_SHOTS)
      await target.screenshot({ path: join(process.env.PREVIEW_SHOTS, file + '.png') });
  };
  const check = () => page.locator('input[type=checkbox]:enabled').first().check();
  try {
    await dash.setViewportSize({ width: 1380, height: 940 });
    await dash.goto(origin + '/#manual');
    await dash.getByText('Save your first test from Luna Preview').waitFor();
    await save('live-empty', dash);
    await page.setViewportSize({ width: 396, height: 895 });
    await page.goto(extensionOrigin + '/index.html');
    await page.getByText('Choose intake PDF').waitFor();
    await save('preview-empty');
    await page.locator('input[type=file]').setInputFiles(pdf);
    await page.getByText('Read current page', { exact: true }).waitFor();
    for (const [index, [url]] of sources.entries()) {
      await carrier.bringToFront();
      await carrier.goto(url);
      await carrier.evaluate(() => {
        globalThis.events = [];
        for (const type of ['input', 'change', 'click', 'focus', 'submit', 'reset', 'keydown'])
          document.addEventListener(type, () => globalThis.events.push(type), true);
        new MutationObserver(() => globalThis.events.push('mutation')).observe(document, {
          subtree: true,
          attributes: true,
          childList: true,
          characterData: true,
        });
      });
      const state = () =>
        carrier.evaluate(() => [
          document.documentElement.outerHTML,
          ...[...document.querySelectorAll('input,select')].map((x) =>
            'checked' in x && 'value' in x ? [x.value, x.checked] : null,
          ),
        ]);
      const before = await state();
      await click('Read current page');
      await page.locator('article').first().waitFor();
      const count = await page.locator('article').count();
      if (index === 2) assert.ok(count > 25);
      else assert.equal(count, 4);
      assert.ok(!(await page.locator('body').innerText()).includes('PRIVATE'));
      assert.equal(await page.locator('.check input').last().isDisabled(), true);
      const first =
        index === 2
          ? page.locator('article').filter({ hasText: 'operations.hazmat' }).first()
          : page.locator('article').first();
      console.log(
        index,
        count,
        await first.locator('h3').textContent(),
        await first.locator('.answer').textContent(),
      );
      assert.ok(
        (await first.locator('summary').textContent()).includes(
          ['driver.cdl', 'operations.team-driving', 'operations.hazmat'][index],
        ),
      );
      if (index === 2) await save('preview-underwriting');
      if (index === 0) {
        const local = first.locator('.local');
        const answer = await local.locator('.answer').textContent();
        await local.getByRole('button', { name: 'Correct', exact: true }).click();
        await click('Review & save test');
        await page
          .getByText(/Hidden field/)
          .first()
          .waitFor();
        const second = page.locator('.reviewList article').nth(1);
        await second.locator('summary').click();
        await second.getByRole('button', { name: 'Hide', exact: true }).last().click();
        await second.getByText('select · Yes / [hidden]', { exact: true }).waitFor();
        await page.getByText('Hide question', { exact: true }).nth(1).click();
        assert.equal(saves.length, 0);
        await save('live-summary');
        await click('Save test on this Mac');
        const saved = () => page.getByText(/Autosave on/).waitFor();
        await saved();
        assert.equal(saves.length, 1);
        assert.equal(saves[0].rows[0].local.vote.verdict, 'correct');
        assert.ok(saves[0].rows.slice(1).every((r) => r.question === null));
        assert.doesNotMatch(
          JSON.stringify(saves),
          /PRIVATE|First name|operator licensed|sample-intake|https:|DriverInput|\.pdf/,
        );
        await check();
        await save('preview-results');
        await click('Review selection · 1 / 8');
        await save('preview-confirm');
        assert.equal(calls.length, 0);
        await click('Approve and send to Luna · 1 / 8');
        await page.getByText(/Reviewed 1 with Luna/).waitFor();
        assert.deepEqual(calls, [
          {
            origin: extensionOrigin,
            body: {
              carrier: 'progressive',
              page: 'AddDriver',
              fields: [
                {
                  kind: 'radio',
                  label: "Does this driver have a Commercial Driver's License (CDL)?",
                  options: ['Yes', 'No'],
                },
              ],
            },
          },
        ]);
        await saved();
        assert.equal(await local.locator('.answer').textContent(), answer);
        const luna = first.locator('.luna');
        await luna.getByRole('button', { name: 'Wrong', exact: true }).click();
        await luna.locator('select').first().selectOption('option');
        await luna.locator('select').last().selectOption('agent');
        await luna.getByText('Apply feedback').click();
        await page.getByRole('alert').waitFor();
        await click('Retry local save');
        await saved();
        assert.deepEqual(saves[2], saves[3]);
        assert.equal(saves.at(-1).rows[0].luna.vote.reason, 'option');
        assert.equal(saves.at(-1).rows[0].local.vote.verdict, 'correct');
        await first.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await save('live-ratings');
        await luna.getByRole('button', { name: 'Unsure', exact: true }).click();
        await saved();
        await luna.getByRole('button', { name: 'Correct', exact: true }).click();
        await saved();
        assert.equal(saves.at(-1).rows[0].luna.vote.verdict, 'correct');
        const dclick = async (name) => dash.getByRole('button', { name, exact: true }).click();
        await dclick('Refresh');
        await dash.getByText('Both judged · 1').waitFor();
        await save('live-dashboard', dash);
        await dclick('Both judged · 1');
        assert.equal(await dash.locator('.fieldList tbody tr').count(), 1);
        await dclick('Progressive · Luna · Correct · 1');
        assert.equal(await dash.getByLabel('Both engines').inputValue(), 'luna');
        await dclick('Approval queue · 1');
        await save('live-queue', dash);
        await dclick('Approve reuse');
        await dash.getByText('Approved · 1').waitFor();
        await dash.reload();
        await dash.getByText('Approved · 1').waitFor();
        await click('Read page again');
        await first.locator('.learned').waitFor();
        assert.equal(await first.locator('.learned .answer').textContent(), answer);
        assert.equal(calls.length, 1);
        await dclick('Approved · 1');
        await dclick('Revoke approval');
        await dash.getByText('Approval queue · 1').waitFor();
        await click('Read page again');
        await page.getByText('Review & save test', { exact: true }).waitFor();
        assert.equal(await page.locator('.learned').count(), 0);
        await page.locator('input[type=checkbox]:enabled').first().waitFor();
        await check();
        await click('Review selection · 1 / 8');
        assert.deepEqual(before, await state());
        assert.deepEqual(await carrier.evaluate(() => globalThis.events), []);
        await carrier.evaluate(() =>
          document.querySelector('select').setAttribute('aria-label', 'Different question'),
        );
        await click('Approve and send to Luna · 1 / 8');
        await page.getByText(/Nothing sent/).waitFor();
        assert.equal(calls.length, 1);
      } else {
        await first
          .locator('.local')
          .getByRole('button', { name: index === 1 ? 'Correct' : 'Unsure', exact: true })
          .click();
        await click('Review & save test');
        await click('Save test on this Mac');
        await page.getByText(/Autosave on/).waitFor();
        assert.equal(saves.at(-1).carrier, index === 1 ? 'geico' : 'amwins');
        assert.deepEqual(before, await state());
        assert.deepEqual(await carrier.evaluate(() => globalThis.events), []);
      }
    }
    await dash.reload();
    await dash.getByText(/3 saved snapshots/).waitFor();
    assert.equal(await dash.locator('.fieldList tbody tr').count(), 42);
    await dash.getByLabel('All carriers').selectOption('progressive');
    await save('live-three-carriers', dash);
    await dash.setViewportSize({ width: 390, height: 780 });
    assert.ok(await dash.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.setViewportSize({ width: 320, height: 780 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await click('Clear intake');
    assert.equal(await page.locator('article').count(), 0);
    assert.equal(calls.length, 1);
    await checkPilot({ page, carrier, dash, save, sources, pdf, origin, traffic });
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
    console.log(
      'PASS · 3 intercepted layouts, local PDF, masked review, separate votes, dashboard drilldown, reuse and revocation, stale scan refused, one approved mock, no form changes or external traffic.',
    );
  } catch (e) {
    console.error(
      'Errors',
      errors,
      'Network',
      unexpected,
      'Status',
      await page.locator('[role=status]').allTextContents(),
    );
    throw e;
  }
} finally {
  app.close();
  await context.close();
  await rm(sandbox, { recursive: true, force: true });
}
