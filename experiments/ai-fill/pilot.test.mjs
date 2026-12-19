import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { compareBatch } from './pilot/providers.mjs';
import { createPilot } from './pilot/store.mjs';
import { simulated } from './pilot/doubles.mjs';
import { report, analyze } from './pilot/report.mjs';
import { pages } from './cases.mjs';
import { measurement, monitor } from './extension/monitor.mjs';
import { primary } from './pilot/shared.mjs';

const field = {
  kind: 'radio',
  label: 'Does this driver have a Commercial Driver’s License (CDL)?',
  options: ['Yes', 'No'],
};
const batch = { carrier: 'progressive', page: 'AddDriver', fields: [field] };
const keys = { openai: 'test', google: 'test' };
test('three parallel API clients get the exact same fields and menu, with a single attempt per provider', async () => {
  const calls = [];
  const result = await compareBatch(batch, keys, async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    if (url.endsWith('/responses')) return new Response('', { status: 429 });
    return simulated(url, init);
  });
  assert.equal(calls.length, 3);
  assert.equal(result.luna.sample.error, 'rate');
  assert.equal(result.luna.sample.cost, null);
  assert.equal(result.decisions.answers[0].concept, 'driver.cdl');
  assert.equal(result.gemini.answers[0].confidence, 0.76);
  assert.ok(result.gemini.sample.cost > 0);
  const parsed = calls.map(({ url, body }) => {
    const input = JSON.parse(url.endsWith('/responses') ? body.input[0].content : body.input);
    assert.deepEqual(input.fields, { q0: field });
    assert.equal(input.page, batch.page);
    assert.equal(input.carrier, batch.carrier);
    return Object.keys(
      input.menu ??
        body.questions.q0?.criteria ??
        Object.fromEntries(body.questions[0].choices.map((c) => [c.value, c.description])),
    )
      .filter((k) => k !== 'none')
      .sort();
  });
  assert.deepEqual(parsed[0], parsed[1]);
  assert.deepEqual(parsed[0], parsed[2]);
});

async function service(t) {
  const directory = await mkdtemp(join(tmpdir(), 'pilot-check-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let calls = 0;
  const storage = createPilot(
    directory,
    (p, v) => writeFile(p, JSON.stringify(v)),
    keys,
    (u, init) => {
      calls++;
      return simulated(u, init);
    },
  );
  const start = { op: 'start', carrier: 'progressive', scenario: 1, consent: true };
  assert.equal((await storage.handle({ ...start, consent: false })).status, 400);
  assert.equal((await storage.handle({ ...start, scenario: 'NAME' })).status, 400);
  const { id } = (await storage.handle(start)).body;
  const request = (b) => storage.handle({ ...b, id });
  const compare = { op: 'compare', number: 0, page: batch.page, fields: batch.fields };
  return { request, storage, id, compare, count: () => calls, directory };
}
test('session rejects extra data, duplicate groups, over-budget calls and queries after stop', async (t) => {
  const { request, compare, count } = await service(t);
  for (const bad of [
    { record: {} },
    { page: 'Unknown' },
    { fields: [{ ...field, value: 'Yes' }] },
    { fields: [{ ...field, label: 'Email address' }] },
  ])
    assert.equal((await request({ ...compare, ...bad })).status, 400);
  assert.equal((await request({ ...compare, fields: [field, field] })).status, 409);
  assert.equal(count(), 0);
  const pair = await Promise.all([request(compare), request(compare)]);
  assert.deepEqual(
    pair.map((r) => r.status),
    [200, 400],
  );
  assert.equal((await request({ ...compare, number: 1 })).status, 409);
  for (let number = 1; number < 30; number++) {
    const res = await request({
      ...compare,
      number,
      fields: [{ ...field, label: field.label + ' ' + number }],
    });
    assert.equal(res.status, 200);
  }
  assert.equal(count(), 90);
  assert.equal((await request({ ...compare, number: 30 })).status, 429);
  assert.equal((await request({ op: 'end' })).status, 200);
  assert.equal((await request(compare)).status, 409);
  assert.equal(count(), 90);
});
test('local observations and disagreement never establish accuracy. Ratings survive updates and replays. Export discards identifiers and labels', async (t) => {
  const { id, request, compare, storage, directory } = await service(t);
  await request(compare);
  const answer = {
    choice: 'PRIVATE',
    concept: 'driver.cdl',
    confidence: null,
    outcome: 'answer',
    issue: null,
    observed: 'different',
  };
  const results = Object.fromEntries([...primary, 'raw'].map((k) => [k, answer]));
  results.gemini = { ...answer, outcome: 'ask', issue: 'low', observed: 'unknown' };
  const scan = measurement({
    number: 0,
    page: 'AddDriver',
    partial: true,
    localMs: 4,
    readMs: 10,
    rows: [
      { kind: 'radio', last: 'CLIENT', job: { slot: 0 }, observed: 'changed', disagree: true, results },
    ],
  });
  assert.equal((await request({ op: 'scan', scan: { ...scan, pdf: 'abc' } })).status, 400);
  assert.equal((await request({ op: 'scan', scan })).status, 200);
  let data = analyze((await storage.dashboard()).runs);
  assert.equal(data.scores.local.accuracy, null);
  assert.equal(data.scores.local.different, 1);
  assert.equal(data.diagnostics.review, 1);
  assert.equal(data.rows[0].results.route.via, 'luna');
  assert.equal(data.rows[0].results.hybrid.via, 'local');
  const base = { id, number: 0, index: 0, engine: 'luna' };
  assert.equal(
    (await storage.vote({ ...base, vote: { verdict: 'wrong', reason: 'PRIVATE' } })).status,
    400,
  );
  for (const engine of primary) {
    const vote =
      engine === 'luna' ? { verdict: 'wrong', reason: 'option' } : { verdict: 'correct', reason: null };
    assert.equal((await storage.vote({ ...base, engine, vote })).status, 200);
  }
  assert.equal((await request({ op: 'scan', scan })).status, 200);
  const { runs } = await storage.dashboard();
  data = analyze(runs, 'rated');
  assert.equal(data.simulation.route.count, 2);
  assert.equal(data.simulation.hybrid.count, 0);
  assert.equal(data.simulation.raw.cost, data.samples.gemini.cost);
  assert.equal(data.scores.route.accuracy, 0);
  assert.equal(data.scores.hybrid.accuracy, 100);
  assert.equal(data.scores.raw.accuracy, null);
  assert.equal(data.problems[0].cause, 'option');
  const saved = await readFile(join(directory, 'pilot', id + '.json'), 'utf8');
  assert.doesNotMatch(saved, /CLIENT|PRIVATE/);
  const json = JSON.stringify(report(runs, 'rated'));
  for (const term of [id, field.label, 'CLIENT', 'PRIVATE', runs[0].startedAt])
    assert.ok(!json.includes(term));
  assert.equal((await storage.vote({ ...base, vote: null })).status, 200);
  assert.equal(analyze((await storage.dashboard()).runs, 'rated').rows.length, 0);
});

test('delayed providers stay with the original step, repeated scans and unit switches reuse mappings, and pause stops captures', async (t) => {
  const { request, id, count, storage } = await service(t);
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  let activeStep = 0,
    state,
    captures = 0;
  async function waitFor(predicate) {
    const deadline = Date.now() + 4000;
    while (!predicate()) {
      assert.ok(Date.now() < deadline, 'monitor timeout');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  const m = monitor({
    id,
    tabId: 42,
    origin: 'https://mock.invalid',
    record: pages[0].record,
    active: pages[0].active,
    carrier: 'progressive',
    interval: 8,
    onChange: (next) => {
      state = next;
    },
    capture: async (tab, origin) => {
      captures++;
      assert.equal(tab, 42);
      assert.equal(origin, 'https://mock.invalid');
      const { carrier, page, questions } = pages[activeStep];
      return {
        tabId: tab,
        documents: ['doc'],
        frames: [{ carrier, page, step: page, controls: questions, frames: 0 }],
        partial: false,
      };
    },
    request: async (body) => {
      if (body.op === 'compare' && body.number === 0) await promise;
      const response = await request(body);
      assert.equal(response.status, 200);
      return response.body;
    },
  });
  t.after(async () => {
    resolve();
    await m.finish();
  });
  m.start();
  await waitFor(() => state.pages.length === 1);
  activeStep = 1;
  await waitFor(() => state.pages.length === 2);
  assert.equal(count(), 0);
  resolve();
  await waitFor(() => !state.pending);
  const initial = state.pages[0].rows[0];
  assert.equal(initial.results.luna.choice, 'Yes');
  assert.equal(initial.results.gemini.issue, 'low');
  assert.equal(initial.results.gemini.choice, null);
  assert.equal(initial.results.raw.choice, 'Yes');
  assert.equal(initial.results.decisions.choice, 'Yes');
  assert.equal(count(), 6);
  m.toggle();
  const n = captures;
  activeStep = 0;
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(n, captures);
  m.toggle();
  await waitFor(() => state.step === 'AddDriver');
  assert.equal(state.pages.length, 2);
  m.toggle();
  m.units({ ...pages[0].active, drivers: 1 });
  m.toggle();
  await waitFor(() => state.pages.length === 3);
  assert.equal(count(), 6);
  await m.finish();
  assert.equal(state.ended, true);
  assert.equal((await storage.dashboard()).runs[0].phase, 'ended');
});
