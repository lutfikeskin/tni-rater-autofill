import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extensionOrigin } from './luna.mjs';
export async function checkPilot({ page, carrier, dash, save, sources, pdf, origin, traffic }) {
  await page.setViewportSize({ width: 670, height: 870 });
  await dash.setViewportSize({ width: 1430, height: 970 });
  await dash.goto(origin + '/#live');
  await dash.getByText('Compare a quote as you work').waitFor();
  await save('pilot-empty', dash);
  const click = async (name) => page.getByRole('button', { name, exact: true }).click();
  for (const [i, [url]] of sources.entries()) {
    await carrier.goto(url);
    await carrier.evaluate(() => {
      globalThis.events = [];
      for (const t of ['input', 'change', 'click', 'focus', 'submit', 'reset', 'keydown'])
        document.addEventListener(t, () => globalThis.events.push(t), true);
      new MutationObserver(() => globalThis.events.push('mutation')).observe(document, {
        subtree: true,
        attributes: true,
        childList: true,
        characterData: true,
      });
    });
    const tabId = await page.evaluate(
      async (u) => (await chrome.tabs.query({})).find((t) => t.url === u).id,
      url,
    );
    const before = traffic.length;
    if (!i) {
      const browser = page.context();
      const worker = browser.serviceWorkers().find((w) => w.url().startsWith(extensionOrigin));
      assert.ok(worker);
      const created = browser.waitForEvent('page');
      const open = () => worker.evaluate((id) => globalThis.openPilot({ id }), tabId);
      await open();
      const window = await created;
      await window.waitForURL(extensionOrigin + '/index.html?pilot=' + tabId);
      const size = browser.pages().length;
      await open();
      assert.equal(browser.pages().length, size);
      await window.close();
    }
    await page.goto(extensionOrigin + '/index.html?pilot=' + tabId);
    await page.getByText(/Keys configured/).waitFor();
    await page.getByLabel('Scenario').selectOption('2');
    await page.locator('input[type=file]').setInputFiles(pdf);
    await page.getByText(/Intake ready/).waitFor();
    assert.equal(traffic.length, before);
    if (!i) await save('pilot-ready');
    await click('Start paid comparison');
    await carrier.bringToFront();
    await page
      .locator('.pilotResult')
      .filter({ hasText: 'Gemini Decision 2' })
      .filter({ hasText: /Below confidence cutoff/ })
      .first()
      .waitFor({ timeout: 10000 });
    assert.deepEqual(await carrier.evaluate(() => globalThis.events), []);
    assert.ok(traffic.length >= before + 3);
    if (!i) {
      await page.getByText('Current step').waitFor();
      await carrier.locator('input[type=radio]').last().check();
      await page
        .getByText(/Selection changed/)
        .first()
        .waitFor();
      await click('Pause');
      await save('pilot-observing');
      const first = page.locator('article').first();
      const local = first.locator('.pilotResult').first();
      await local.getByRole('button', { name: 'Correct', exact: true }).click();
      await local.getByText('Undo').waitFor();
      await first.locator('.pilotResult').nth(1).getByText('Wrong', { exact: true }).click();
      await first.getByLabel('Reason for error').selectOption('mapping');
      await first.getByText('Wrong intake field').waitFor();
      assert.equal(traffic.length, before + 3);
      await carrier.evaluate(() => {
        history.pushState({}, '', '?pageName=AddVehicle');
        document.body.innerHTML =
          '<label>Does this vehicle operate locally?<select><option>Yes</option><option>No</option></select></label>';
      });
      await click('Resume');
      await page.getByText(/Observing · AddVehicle/).waitFor({ timeout: 9000 });
      await page
        .getByText(/Below confidence cutoff/)
        .first()
        .waitFor();
      assert.equal(traffic.length, before + 6);
    }
    await click('Finish session');
    await page.getByText(/Session saved/).waitFor({ timeout: 6500 });
    if (i !== 0) assert.deepEqual(await carrier.evaluate(() => globalThis.events), []);
    console.log('Pilot', i, 'API doubles', traffic.length - before);
  }
  const { runs } = await (await fetch(origin + '/api/pilot')).json();
  assert.equal(runs.length, 3);
  assert.ok(runs.every((r) => r.scenario === 2 && r.phase === 'ended' && r.groups.length > 0));
  assert.ok(runs.every((r) => r.groups.every((g) => Object.values(g.samples).every((s) => !s.error))));
  const p = runs.find((r) => r.carrier === 'progressive');
  assert.equal(p.pages.length, 2);
  assert.equal(p.pages[0].rows[0].observed, 'selected');
  assert.equal(p.pages[0].rows[0].votes.luna.reason, 'mapping');
  assert.equal(p.pages[0].rows[0].votes.local.verdict, 'correct');
  assert.doesNotMatch(
    JSON.stringify([runs, traffic]),
    /PRIVATE|quoting\.foragentsonly|sample-intake|First name/,
  );
  await dash.reload();
  await dash.getByRole('table', { name: 'Engine results' }).waitFor();
  await save('pilot-dashboard', dash);
  await dash.getByLabel('Carrier', { exact: true }).selectOption('progressive');
  await dash.getByRole('button', { name: 'Luna · Wrong · 1', exact: true }).click();
  await dash.locator('.questionBook summary').first().click();
  await dash.locator('.detailGrid').first().getByText('Wrong intake field').waitFor();
  await dash.locator('.detailGrid>div').nth(2).getByText('Unsure', { exact: true }).click();
  await dash.getByRole('button', { name: 'OpenAI Decisions · Unsure · 1', exact: true }).waitFor();
  await save('pilot-review', dash);
  const downloading = dash.waitForEvent('download');
  await dash.getByRole('button', { name: 'Download anonymous JSON' }).click();
  const output = await readFile(await (await downloading).path(), 'utf8');
  assert.doesNotMatch(
    output,
    /PRIVATE|Commercial Driver|sample-intake|quoting\.foragentsonly|startedAt|labels/,
  );
  assert.equal(JSON.parse(output).sessions.length, 1);
  assert.equal(JSON.parse(output).scores.decisions.unsure, 1);
  await dash.setViewportSize({ width: 390, height: 840 });
  assert.ok(await dash.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log(
    'PASS · pinned tab, automatic step change, three carrier sessions, mock providers, choice changes, pause/resume, ratings, anonymized download.',
  );
}
