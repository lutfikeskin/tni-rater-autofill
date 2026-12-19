import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './server.mjs';
import { pages } from './cases.mjs';
import { extensionOrigin, classifyApproved } from './extension/luna.mjs';
import { preview } from './extension/engine.mjs';
import { allowedTab, validateBatch } from './extension/policy.mjs';

const field = {
  kind: 'radio',
  label: 'Does the operator hold a commercial driving permit?',
  options: ['Yes', 'No'],
};
const batch = { carrier: 'progressive', page: 'AddDriver', fields: [field] };
const frame = (p, controls) => [{ carrier: p.carrier, page: p.page, step: p.page, controls }];
const reply = (q0) =>
  Response.json({
    model: 'gpt-6-luna',
    status: 'completed',
    output: [
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: JSON.stringify({ q0 }) }],
      },
    ],
  });

test('only the three quote workspaces are eligible for a tab read', () => {
  for (const address of [
    'https://quoting.foragentsonly.com/Express/Default.aspx?pageName=AddDriver',
    'https://sales.geico.com/quote',
    'https://myagency.amwinsadmittedplacement.com/application/businessauto',
  ])
    assert.ok(allowedTab(address));
  for (const address of [
    'https://sales.geico.com.evil.test/quote',
    'https://gateway2.geico.com/',
    'https://www.foragentsonly.com/home/',
    'http://sales.geico.com/quote',
    'https://sales.geico.com/quotestuff',
    null,
  ])
    assert.equal(allowedTab(address), false);
});

test('all 18 original commercial auto questions produce local answers from the selected intake', () => {
  for (const p of pages) {
    const controls = p.questions.map(({ id, kind, label, ref, options }) => ({
      name: id,
      kind,
      label,
      ref,
      options,
    }));
    const result = preview(p.record, p.active, frame(p, controls));
    assert.deepEqual(
      result.rows.map((r) => r.choice),
      p.questions.map((q) => q.expected),
    );
    assert.ok(result.rows.every((r) => !r.reviewed));
  }
});

test('an approved concept resolves only on its own carrier step, using the selected driver', () => {
  const p = pages[0],
    record = { ...p.record, drivers: [{ cdl: true }, { cdl: false }] };
  const fields = frame(p, [field]);
  const pick = (drivers, concepts) =>
    preview(record, { ...p.active, drivers }, fields, concepts).rows[0];
  assert.equal(pick(0, {}).eligible, true);
  assert.equal(pick(0, { 0: 'driver.cdl' }).choice, 'Yes');
  assert.equal(pick(1, { 0: 'driver.cdl' }).choice, 'No');
  assert.equal(pick(0, { 0: 'driver.cdl' }).review, true);
  assert.equal(pick(0, { 0: 'operations.team-driving' }).choice, null);
  assert.equal(pick(0, { 0: 'none' }).eligible, false);
  const amwins = pages.at(-1);
  assert.equal(
    preview(amwins.record, amwins.active, frame(amwins, [field]), { 0: 'operations.hazmat' }).rows[0]
      .choice,
    'Yes',
  );
});

test('stop steps, incomplete choices, conflicting IDs, duplicate rows and private terms stay local', () => {
  const p = pages[0];
  const row = (f, step = p.page) =>
    preview(
      { ...p.record, applicant: { name: 'Fictitious LLC' } },
      p.active,
      frame({ ...p, page: step }, [f]),
    ).rows[0];
  for (const f of [
    { ...field, ref: 'DriverInput.HasCDL', label: 'Does the driver lack a commercial license?' },
    { ...field, options: [] },
    { ...field, optionsTruncated: true },
    { ...field, label: 'Authorize payment?' },
    { ...field, label: 'Is Fictitious using a commercial van?' },
    { ...field, label: 'Order an MVR?' },
  ]) {
    assert.equal(row(f).eligible, false);
    assert.equal(row(f).choice, null);
  }
  assert.ok(
    preview(p.record, p.active, frame(p, [field, { ...field }])).rows.every(
      (r) => !r.eligible && !r.choice,
    ),
  );
  const g = pages[2];
  for (const page of [
    'Payment Information',
    'MVR & CLUE',
    'Unknown',
    'Business Class & USDOT / Vehicles',
  ]) {
    const result = preview(g.record, g.active, frame({ ...g, page }, [field]));
    assert.ok(result.stop);
    assert.equal(result.rows[0].eligible, false);
  }
});

test('the Luna relay accepts a bounded list of field descriptions only', async () => {
  assert.ok(validateBatch(batch));
  for (const extra of [
    { record: {} },
    { url: 'a' },
    { fields: Array(9).fill(field) },
    { fields: [{ ...field, value: 'No' }] },
    { fields: [{ ...field, label: 'Phone or address' }] },
    { fields: [{ ...field, options: ['person@example.com', 'No'] }] },
    { page: 'Unconfirmed step' },
    { carrier: 'geico', page: 'Final Quote Details' },
  ])
    assert.equal(validateBatch({ ...batch, ...extra }), false);
  await assert.rejects(classifyApproved(batch, 'mock', async () => reply('unknown')));
  let calls = 0;
  await assert.rejects(
    classifyApproved(batch, 'mock', async () => {
      calls++;
      return new Response('', { status: 503, headers: { 'retry-after': '0' } });
    }),
  );
  assert.equal(calls, 1);
});

test('only the separate preview extension can call this relay and the request is never saved', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'preview-privacy-'));
  let calls = 0;
  const app = createApp({
    directory: dir,
    apiKey: 'mock',
    fetchImpl: async (url, init) => {
      calls++;
      assert.equal(url, 'https://api.openai.com/v1/responses');
      assert.equal(init.redirect, 'error');
      const body = JSON.parse(init.body);
      assert.equal(body.store, false);
      const input = JSON.parse(body.input[0].content);
      assert.deepEqual(Object.keys(input).sort(), ['carrier', 'fields', 'menu', 'page']);
      assert.deepEqual(input.fields, { q0: field });
      assert.ok(input.menu['driver.cdl']);
      return reply('driver.cdl');
    },
  }).listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(async () => {
    app.close();
    await rm(dir, { recursive: true, force: true });
  });
  const address = app.address();
  assert.ok(address && typeof address === 'object');
  const origin = 'http://127.0.0.1:' + address.port;
  const send = (body, from = extensionOrigin, path = '/api/preview/luna') =>
    fetch(origin + path, {
      method: 'POST',
      headers: { origin: from, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  assert.equal((await send(batch, origin)).status, 404);
  assert.equal((await send(batch, 'chrome-extension://other')).status, 403);
  assert.equal((await send(batch, extensionOrigin, '/api/matching/run')).status, 403);
  assert.equal((await send({ ...batch, record: {} })).status, 400);
  assert.equal(calls, 0);
  assert.deepEqual(await (await send(batch)).json(), { concepts: ['driver.cdl'] });
  assert.equal(calls, 1);
  assert.deepEqual(await readdir(dir), []);
});

test('a known eligible field may be checked independently without inheriting its local answer', () => {
  const p = pages[0];
  const { kind, label, options, ref } = p.questions[0];
  const frames = frame(p, [{ kind, label, options, ref }]);
  const get = (concepts) => preview(p.record, p.active, frames, concepts).rows[0];
  const baseline = get({});
  assert.equal(baseline.eligible, true);
  assert.equal(baseline.choice, 'Yes');
  assert.equal(get({ 0: 'none' }).choice, null);
  assert.equal(get({ 0: 'driver.cdl' }).choice, 'Yes');
  assert.equal(get({ 0: 'driver.cdl' }).matchedBy, 'Concept');
  assert.equal(get({ 0: 'driver.dob' }).choice, null);
  assert.equal(baseline.reviewed, false);
  const numeric = pages[1],
    q = numeric.questions[0];
  assert.equal(preview(numeric.record, numeric.active, frame(numeric, [q])).rows[0].eligible, false);
});
