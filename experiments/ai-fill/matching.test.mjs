import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './server.mjs';
import { corpus, groups, conceptNames } from './lab/corpus.mjs';
import { layoutSurvey } from './lab/layouts.mjs';
import { gate, identity, baseline, contextual } from './lab/matching.mjs';
import { carriers, runLab, validSettings, reviewAction } from './lab/run.mjs';
import { buildClassifier, limit, transport } from './lab/classifiers.mjs';
import { evaluate, preserveExisting, summary } from './lab/scoring.mjs';

const full = { mode: 'offline', carriers, groups: Object.keys(groups) };
const offline = () => {
  throw Error('No network in this test');
};
const byId = (id) => corpus.find((row) => row.id === id);

test('fallback preserves even incorrect existing matches and counts only genuinely recovered fields', async () => {
  const run = await runLab(full, { fetchImpl: offline });
  const fallback = run.rows.map(preserveExisting);
  for (const r of fallback) {
    if (r.results.existing?.concept) assert.equal(r.results.catalog, r.results.existing);
  }
  assert.equal(summary(fallback, 'catalog').correct, 92);
  assert.equal(summary(fallback, 'catalog').wrong, 6);
  assert.equal(summary(run.rows, 'catalog').correct, 75);
  assert.equal(summary(run.rows, 'catalog').wrong, 2);
});

test('saved layouts measure an unseen state without the target reference', () => {
  const { states, distinct, rows } = layoutSurvey();
  assert.equal(states.length, 8);
  assert.equal(distinct, 50);
  assert.equal(rows.length, 386);
  for (const [name, n] of [
    ['rule', 263],
    ['reuse', 267],
  ]) {
    assert.equal(rows.filter((r) => r[name].ref === r.expected).length, n);
    assert.equal(rows.filter((r) => r[name].ref && r[name].ref !== r.expected).length, 0);
  }
  const input = { page: 'Step', label: 'Question', options: ['No', 'Yes'], kind: 'radio' };
  const probe = layoutSurvey([
    { state: 'a', expected: 'A', input },
    { state: 'b', expected: 'B', input },
  ]);
  assert.equal(probe.rows[0].reuse.ref, 'B');
  assert.equal(probe.rows[1].reuse.ref, 'A');
});

test('primary and second intakes agree with the independent draft on all original controls', () => {
  assert.equal(new Set(corpus.map((r) => r.id)).size, corpus.length);
  assert.ok(Object.values(conceptNames).every(Boolean));
  for (const row of corpus.filter((r) => r.group === 'original')) {
    for (const profile of row.profiles) {
      const actual = baseline(row, profile);
      assert.equal(actual.concept, row.target);
      assert.equal(actual.choice, profile.expected, row.id);
    }
  }
});
test('all cases separate broken pages, changed identifiers, suggestions, deferrals and answer errors', async () => {
  const run = await runLab(full, { fetchImpl: offline });
  assert.equal(run.rows.length, 123);
  assert.equal(run.extractionErrors, 3);
  assert.equal(run.unique, 48);
  assert.ok(run.engines.every((e) => e.stats.calls === 0 && e.stats.cost === 0 && e.summary.total === 120));
  for (const r of run.rows) {
    if (r.extractionError) {
      assert.deepEqual(r.results, {});
      continue;
    }
    for (const result of Object.values(r.results)) {
      assert.ok(result.choice === null || r.control.options.includes(result.choice));
    }
    if (r.group === 'rename') assert.ok(r.results.exact.score.correct);
    if (r.group === 'protected') assert.equal(r.results.catalog.method, 'Guard');
    if (r.group === 'collision') assert.equal(r.results.exact.choice, null);
    if (r.group === 'reordered') assert.ok(r.results.exact.score.hit);
  }
  assert.equal(evaluate(null, null, { error: 'failure' }).hit, undefined);
  assert.equal(evaluate(null, null, { concept: 'driver.cdl', choice: null }).wrong, true);
  assert.ok(!JSON.stringify(run).includes('"record":'));
});
test('the Progressive 300-mile exception uses only the approved visible band', async () => {
  const run = await runLab({ ...full, groups: ['unavailable'] }, { fetchImpl: offline });
  const missing = run.rows.find((row) => row.id === 'missing-vehicle-0');
  assert.equal(missing.pending, false);
  assert.equal(missing.expected, '500 miles');
  for (const result of Object.values(missing.results)) {
    assert.equal(result.choice, '500 miles');
    assert.equal(result.optionMatch, 'band');
    assert.equal(result.score.hit, true);
  }
  for (const row of run.rows.filter((r) => r !== missing)) {
    assert.equal(row.expected, null);
    assert.ok(Object.values(row.results).every((r) => r.choice === null));
  }
  const row = structuredClone(byId(missing.id));
  const match = (profile) => contextual(row, profile, row.target, 'example').choice;
  assert.equal(match(row.profiles[1]), '100 miles');
  row.control.options.push('300 miles');
  assert.equal(match(row.profiles[0]), '300 miles');
  row.control.options = ['50 miles', '100 miles', '200 miles', '400 miles', '500 miles'];
  assert.equal(match(row.profiles[0]), null);
});
test('the new carrier uses TNI-wide decisions and keeps confirmation warnings', () => {
  const resolve = (row, record) => contextual(row, { record }, row.target, 'example');
  for (const row of corpus.filter((r) => r.carrier === 'demo')) {
    for (const profile of row.profiles)
      assert.equal(resolve(row, profile.record).choice, profile.expected, row.id);
  }
  const cdl = byId('transfer-0');
  assert.equal(resolve(cdl, { drivers: [{ cdl: null }] }).source, 'standard');
  assert.equal(resolve(cdl, { drivers: [{ cdl: null, cdlYear: 2014 }] }).choice, null);
  assert.equal(resolve(cdl, { drivers: [{ cdl: false }] }).source, 'intake');
  const owner = byId('transfer-9');
  const record = structuredClone(owner.profiles[0].record);
  assert.equal(resolve(owner, record).review, true);
  record.applicant.ownerDrivesAnswered = true;
  assert.equal(resolve(owner, record).choice, 'No');
  assert.equal(resolve(owner, record).review, false);
  const placard = byId('transfer-4');
  assert.equal(resolve(placard, { operations: { hazPlacard: null } }).choice, 'No');
  assert.equal(resolve(placard, { operations: { whatHaul: 'Chemicals' } }).choice, null);
});
test('same subject on another carrier cannot import its defaults', () => {
  const row = byId('transfer-0');
  assert.equal(contextual(row, row.profiles[1], 'operations.team-driving', 'example').choice, 'Yes');
  assert.equal(contextual(row, { record: { operations: {} } }, 'operations.team-driving', 'example').choice, null);
  assert.equal(contextual(row, row.profiles[0], 'prior.same-carrier', 'example').concept, null);
  const original = byId('driver-0-combined');
  assert.equal(contextual(original, original.profiles[0], 'operations.hazmat', 'example').concept, null);
});
test('both API requests exclude gold labels, hidden IDs, existing answers, client data and scope hints', () => {
  const row = structuredClone(byId('driver-0-combined'));
  Object.assign(row, {
    target: 'SENTINEL',
    ruleText: 'SENTINEL',
    why: 'SENTINEL',
    scenario: 'SENTINEL',
    id: 'SENTINEL',
  });
  row.control.ref = 'SENTINEL';
  row.profiles[0].record.private = 'SENTINEL';
  for (const provider of ['decisions', 'luna']) {
    const { body, parse } = buildClassifier(provider, [row]);
    const wire = JSON.stringify(body);
    assert.ok(!wire.includes('SENTINEL'));
    assert.ok(wire.includes(row.control.label));
    assert.ok(!wire.includes('Speeding ticket'));
    assert.throws(() => parse({ model: 'gpt-6-luna', answers: [] }));
  }
});
const response = (values) =>
  Response.json({ model: 'gpt-6-luna', usage: { input_tokens: 160, output_tokens: 32 }, ...values });
test('live wiring uses bounded real client transports with offline doubles, client thresholds and prompt deduplication', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push({ url, body });
    assert.equal(init.redirect, 'error');
    if (url.endsWith('/decisions'))
      return response({
        answers: body.questions.map(({ name }) => ({
          name,
          type: 'choice',
          choice: 'driver.cdl',
          confidence: 0.7,
        })),
      });
    const fields = JSON.parse(body.input[0].content).fields;
    const answers = Object.fromEntries(Object.keys(fields).map((id) => [id, 'driver.cdl']));
    return response({
      status: 'completed',
      output: [
        {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: JSON.stringify(answers) }],
        },
      ],
    });
  };
  const run = await runLab({ ...full, mode: 'live' }, { apiKey: 'offline-only', fetchImpl });
  assert.equal(seen.length, 12);
  assert.ok(seen.every((s) => !JSON.stringify(s.body).includes('Order an MVR')));
  assert.ok(
    run.engines.slice(-2).every((e) => e.stats.calls === 6 && e.stats.cost > 0 && e.summary.error === 0),
  );
  const driver = run.rows.find((r) => r.id === 'driver-0-combined');
  assert.equal(driver.results.decisions.choice, null);
  assert.equal(driver.results.luna.choice, 'Yes');
  assert.ok(!JSON.stringify(run).includes('offline-only'));
});
test('failed calls are errors, never correct referrals or implicit retries', async () => {
  let calls = 0;
  const run = await runLab(
    { mode: 'live', carriers: ['demo'], groups: ['transfer'] },
    {
      apiKey: 'offline',
      fetchImpl: async () => {
        calls++;
        return new Response('sensitive', { status: 503 });
      },
    },
  );
  assert.equal(calls, 4);
  assert.ok(
    run.engines
      .slice(-2)
      .every((e) => e.summary.error === 10 && e.summary.hit === 0 && e.stats.cost === null),
  );
  assert.ok(!JSON.stringify(run).includes('sensitive'));
  const send = transport(async () => true);
  for (let i = 0; i < limit; i++) await send('offline', {});
  await assert.rejects(send('offline', {}));
});
test('replay uses only reviewed mappings and recomputes on customer two, never copies a choice', async () => {
  const run = await runLab(full, { fetchImpl: offline });
  let library = {};
  for (const row of run.rows.filter((r) => r.candidate)) {
    const updated = reviewAction(run, { rowId: row.id, engine: 'catalog', action: 'approve' }, library);
    if (row.results.catalog.score.risk) assert.equal(updated, null);
    if (updated) library = updated;
  }
  assert.ok(Object.keys(library).length > 0);
  assert.ok(Object.values(library).every((entry) => !('choice' in entry) && !('record' in entry)));
  const replay = await runLab({ ...full, mode: 'replay' }, { library, fetchImpl: offline });
  const driver = replay.rows.find((r) => r.id === 'driver-0-combined');
  assert.equal(driver.firstExpected, 'Yes');
  assert.equal(driver.results.library.choice, 'No');
  assert.equal(driver.results.library.method, 'Approved');
  const entry = byId(driver.id);
  assert.notEqual(identity(entry), identity({ ...entry, page: 'Other' }));
  assert.notEqual(
    identity(entry),
    identity({ ...entry, control: { ...entry.control, options: ['Yes', 'Maybe'] } }),
  );
  assert.equal(gate(byId('probe-9')).stop, 'TNI leaves this question to the agent');
  const approved = reviewAction(run, { rowId: driver.id, engine: 'catalog', action: 'reject' }, library);
  const removed = reviewAction(run, { rowId: driver.id, engine: null, action: 'remove' }, approved);
  assert.equal(removed[driver.key], undefined);
});
test('only local validated scenarios can spend credits or change the separate library', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'field-matching-'));
  const app = createApp({ directory, apiKey: null }).listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(async () => {
    app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const address = app.address();
  assert.ok(address && typeof address === 'object');
  const origin = 'http://127.0.0.1:' + address.port;
  const post = (path, value, from = origin) =>
    fetch(origin + '/api/matching/' + path, {
      method: 'POST',
      headers: { Origin: from, 'Content-Type': 'application/json' },
      body: JSON.stringify(value),
    });
  assert.equal((await post('run', full, 'https://example.org')).status, 403);
  assert.equal((await post('run', { ...full, mode: 'live' })).status, 503);
  assert.equal((await post('run', { ...full, record: {} })).status, 400);
  assert.ok(!validSettings({ ...full, groups: ['invalid'] }));
  const run = await (
    await post('run', { mode: 'offline', carriers: ['progressive'], groups: ['combined'] })
  ).json();
  const action = { id: run.id, rowId: 'driver-0-combined', action: 'approve', engine: 'catalog' };
  assert.equal((await post('review', { ...action, concept: 'invented' })).status, 400);
  assert.equal((await post('review', action)).status, 200);
  const state = await (await fetch(origin + '/api/matching')).json();
  assert.equal(state.history[0].id, run.id);
  assert.equal(Object.keys(state.library).length, 1);
  assert.equal((await (await fetch(origin + '/api/state')).json()).history.length, 0);
  for (const name of [run.id + '.json', 'library-' + state.version + '.json'])
    assert.equal((await stat(join(directory, 'matching', name))).mode & 0o077, 0);
});
