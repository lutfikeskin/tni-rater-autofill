import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './server.mjs';
import { extensionOrigin } from './extension/luna.mjs';
import { preview } from './extension/engine.mjs';
import { libraryPreview, snapshotTest } from './extension/feedback.mjs';
import { validTest } from './live-store.mjs';
import { pages } from './cases.mjs';
import { candidate, summarize, validVote } from './live.mjs';

const verdict = (verdict, reason = null, correction = null) => ({ verdict, reason, correction });

test('accuracy counts judged decisions including appropriate deferrals, never skipped, unsure or reader failures', () => {
  const stats = summarize([
    { outcome: 'answer', vote: verdict('correct') },
    { outcome: 'ask', vote: verdict('correct') },
    { outcome: 'confirm', vote: verdict('wrong', 'ask', 'agent') },
    { outcome: 'ask', vote: verdict('wrong', 'reader') },
    { outcome: 'reader', vote: null },
    { outcome: 'answer', vote: verdict('unsure') },
    { outcome: 'answer', vote: null },
    null,
  ]);
  assert.deepEqual(stats, {
    total: 7,
    correct: 2,
    wrong: 1,
    reader: 2,
    unsure: 1,
    pending: 1,
    proposed: 4,
    ask: 1,
    judged: 3,
    accuracy: 66.7,
  });
  assert.equal(summarize([null, { outcome: 'ask' }]).accuracy, null);
});

test('a correction may only reference a known concept on this step or the agent', () => {
  const menu = { 'driver.cdl': 'CDL license' };
  for (const good of [
    null,
    verdict('correct'),
    verdict('unsure'),
    verdict('wrong', 'meaning', 'driver.cdl'),
    verdict('wrong', 'ask', 'agent'),
  ])
    assert.ok(validVote(good, menu));
  for (const bad of [
    undefined,
    verdict('wrong'),
    verdict('wrong', 'reader', 'driver.cdl'),
    verdict('wrong', 'mapping', 'name here'),
    verdict('wrong', 'ask', 'driver.cdl'),
    verdict('wrong', 'mapping', '__proto__'),
    verdict('unsure', 'meaning'),
    { ...verdict('correct'), value: 'No' },
  ])
    assert.equal(validVote(bad, menu), false);
});

const p = pages[0];
const field = {
  label: 'Does the operator hold a commercial driving permit?',
  kind: 'radio',
  options: ['Yes', 'No'],
};
const frames = [{ carrier: p.carrier, page: p.page, step: p.page, controls: [field] }];
const record = { ...p.record, drivers: [{ cdl: true, first: 'Sampleperson' }, { cdl: false }] };
const report = preview(record, p.active, frames);
const suggestion = preview(record, p.active, frames, { 0: 'driver.cdl' }).rows[0];
const scan = { id: crypto.randomUUID(), partial: false, luna: { 0: suggestion } };
const reviews = { 0: { local: verdict('wrong', 'missed', 'driver.cdl'), luna: verdict('correct') } };
const snapshot = (revision = 1) => snapshotTest(report, scan, reviews, [], revision);

test('feedback serialization strips answers, local notes, private labels, identifiers and individually hidden choices', () => {
  const privateLabel = 'Is Sampleperson an operator?';
  const r = preview(record, p.active, [
    {
      ...frames[0],
      controls: [
        { ...field, label: privateLabel },
        { ...field, options: [] },
        { ...field, label: 'First name', kind: 'text', options: [] },
      ],
    },
  ]);
  assert.ok(r.rows.every((row) => !row.shareable));
  assert.ok(r.rows[1].readerError);
  const privateScan = { ...scan, luna: {}, tabId: 777, fileName: 'Sampleperson.pdf', frames };
  const hidden = snapshotTest(r, privateScan, reviews, [], 1);
  assert.ok(validTest(hidden));
  assert.ok(hidden.rows.every((row) => row.question === null));
  assert.deepEqual(hidden.rows[0].local.vote, verdict('wrong'));
  assert.equal(hidden.rows[1].local.outcome, 'reader');
  const json = JSON.stringify(hidden);
  assert.doesNotMatch(json, /Sampleperson|First name|\.pdf|777|driver.cdl|Yes|No|missed/);
  const partial = snapshotTest(report, scan, reviews, ['0.1'], 1);
  assert.ok(validTest(partial));
  assert.deepEqual(partial.rows[0].question.options, ['Yes', null]);
  assert.equal(partial.rows[0].eligible, false);
  const result = snapshot().rows[0];
  assert.deepEqual(Object.keys(result.luna).sort(), ['concept', 'outcome', 'vote']);
  assert.equal(result.luna.outcome, 'confirm');
  assert.equal(result.local.outcome, 'ask');
  assert.ok(validTest(snapshot()));
  for (const patch of [
    { url: 'https://example.test' },
    { record },
    { page: 'Sampleperson' },
    { rows: [{ ...result, question: { ...field, value: 'Yes' } }] },
    { rows: [{ ...result, question: { ...field, label: 'Email address' } }] },
    { rows: [{ ...result, question: { ...field, options: ['test@example.test', null] } }] },
    { rows: [{ ...result, local: { ...result.local, choice: 'No' } }] },
    { rows: [{ ...result, local: { ...result.local, concept: 'vehicle.vin' } }] },
    {
      rows: [
        { ...result, local: { ...result.local, vote: { ...result.local.vote, notes: 'personal' } } },
      ],
    },
    { rows: [{ ...partial.rows[0], eligible: true }] },
    { rows: [{ ...result, question: null, eligible: false }] },
    {
      rows: [
        { ...hidden.rows[0], local: { ...hidden.rows[0].local, vote: verdict('wrong', 'mapping') } },
      ],
    },
  ])
    assert.equal(validTest({ ...snapshot(), ...patch }), false);
});

test('only verified mappings or explicit concept corrections can be queued, never client-specific deferrals', () => {
  const result = snapshot().rows[0].luna;
  assert.equal(candidate(result), 'driver.cdl');
  assert.equal(candidate(snapshot().rows[0].local), 'driver.cdl');
  for (const vote of [
    null,
    verdict('unsure'),
    verdict('wrong', 'ask', 'agent'),
    verdict('wrong', 'rule', 'driver.cdl'),
    verdict('wrong', 'reader'),
  ])
    assert.equal(candidate({ ...result, vote }), null);
  assert.equal(candidate({ ...result, outcome: 'ask' }), null);
});

test('local test API restricts origins, saves privately, handles retries, approval conflicts, undo and fresh intakes', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'tni-feedback-'));
  let external = 0;
  const app = createApp({
    directory,
    apiKey: null,
    fetchImpl: async () => {
      external++;
      throw Error('Unexpected');
    },
  }).listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(async () => {
    app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const addr = app.address();
  assert.ok(addr && typeof addr === 'object');
  const origin = 'http://127.0.0.1:' + addr.port;
  const send = (path, body, from = extensionOrigin) =>
    fetch(origin + '/api/' + path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { origin: from, 'content-type': 'application/json' },
    });
  const save = (body) => send('preview/test', body);
  const load = async () => (await fetch(origin + '/api/live')).json();
  const library = async () => (await send('preview/library', {})).json();
  const decide = ({ key, token }, status = 'approved') =>
    send('live/decision', { key, token, status }, origin);
  const current = async () => (await load()).items[0];
  assert.deepEqual(await load(), { tests: [], items: [] });
  assert.equal((await send('preview/test', snapshot(), origin)).status, 404);
  assert.equal((await send('preview/test', snapshot(), 'chrome-extension://other')).status, 403);
  assert.equal((await send('live/decision', {})).status, 403);
  assert.equal((await send('preview/library', { record })).status, 400);
  assert.equal((await save({ ...snapshot(), record })).status, 400);
  assert.equal((await save(snapshot(2))).status, 409);
  const test1 = snapshotTest(report, { ...scan, luna: {} }, {}, [], 1);
  assert.equal((await save(test1)).status, 200);
  assert.deepEqual((await load()).items, []);
  assert.equal((await save(snapshot(2))).status, 200);
  assert.equal((await save(snapshot(2))).status, 200);
  assert.equal((await save(test1)).status, 409);
  assert.equal((await save(snapshotTest(report, { ...scan, luna: {} }, {}, [], 3))).status, 409);
  const state = await load();
  assert.equal(state.tests.length, 1);
  assert.equal(state.items.length, 1);
  const item = state.items[0];
  assert.equal(item.status, 'pending');
  assert.deepEqual(await library(), []);
  assert.equal((await decide(item, 'dismissed')).status, 200);
  assert.equal((await decide(item)).status, 409);
  assert.deepEqual(await library(), []);
  assert.equal((await decide(await current(), 'pending')).status, 200);
  assert.equal((await decide(await current())).status, 200);
  const mappings = await library();
  assert.deepEqual(mappings, [
    { carrier: p.carrier, page: p.page, question: field, concept: 'driver.cdl' },
  ]);
  const replay = (drivers, lib) => libraryPreview(record, { ...p.active, drivers }, frames, report, lib);
  assert.equal(replay(0, mappings)[0].choice, 'Yes');
  assert.equal(replay(1, mappings)[0].choice, 'No');
  for (const patch of [
    { carrier: 'amwins' },
    { page: 'AddVehicle' },
    { question: { ...field, label: 'Other?' } },
    { question: { ...field, kind: 'select' } },
    { question: { ...field, options: ['No', 'Yes'] } },
    { concept: 'invalid' },
  ])
    assert.deepEqual(replay(0, [{ ...mappings[0], ...patch }]), {});

  const changed = snapshot(3);
  changed.rows[0].local.vote = verdict('wrong', 'meaning', 'driver.claims');
  assert.equal((await save(changed)).status, 200);
  assert.equal((await current()).status, 'conflict');
  assert.equal((await decide(await current())).status, 409);
  assert.deepEqual(await library(), []);
  assert.equal((await save(snapshot(4))).status, 200);
  assert.equal((await current()).status, 'pending');
  assert.equal((await decide(await current())).status, 200);
  assert.equal((await decide(await current(), 'pending')).status, 200);
  assert.deepEqual(await library(), []);
  assert.equal((await decide(await current())).status, 200);
  assert.equal((await save(snapshotTest(report, scan, {}, [], 5))).status, 200);
  assert.deepEqual((await load()).items, []);
  assert.equal((await save(snapshot(6))).status, 200);
  assert.deepEqual(await library(), []);
  const copy = { ...snapshot(), id: crypto.randomUUID() };
  const another = { ...snapshot(), id: crypto.randomUUID() };
  assert.deepEqual(
    (await Promise.all([save(copy), save(another)])).map((r) => r.status),
    [200, 200],
  );
  assert.equal((await load()).tests.length, 3);
  const folder = join(directory, 'live'),
    file = join(folder, 'tests.json');
  assert.equal((await stat(folder)).mode & 0o077, 0);
  assert.equal((await stat(file)).mode & 0o077, 0);
  assert.doesNotMatch(await readFile(file, 'utf8'), /Sampleperson|\.pdf|\.com|choice":|path":|\.cdl":/);
  assert.equal(external, 0);
});

test('empty or ambiguous scans are recordable with no fabricated answer or raw step text', () => {
  const empty = preview(record, p.active, [{ ...frames[0], controls: [] }]);
  const saved = snapshotTest(empty, { ...scan, luna: {} }, {}, [], 1);
  assert.ok(validTest(saved));
  assert.equal(saved.rows.length, 0);
  const unknown = preview(record, p.active, [{ ...frames[0], page: 'PRIVATE' }]);
  const held = snapshotTest(unknown, { ...scan, luna: {} }, {}, [], 1);
  assert.ok(validTest(held));
  assert.equal(held.rows[0].local.outcome, 'reader');
  assert.equal(held.rows[0].question, null);
  assert.doesNotMatch(JSON.stringify(held), /PRIVATE/);
});
