import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runGemini, parseGemini, geminiRequest } from './lab/gemini.mjs';
import { buildClassifier } from './lab/classifiers.mjs';
import { corpus } from './lab/corpus.mjs';

function mockAnswer({ criteria }, choice = 'driver.cdl', confidence = 0.9) {
  const scores = Object.keys(criteria).map((k) => [
    k,
    k === choice ? confidence : (1 - confidence) / (Object.keys(criteria).length - 1),
  ]);
  return { type: 'choice', choice, confidence, probabilities: Object.fromEntries(scores) };
}

test('Gemini sends the same classification inputs without profiles, answers or routing metadata', async () => {
  const original = buildClassifier('decisions', corpus.slice(0, 2)).body;
  const request = geminiRequest(corpus.slice(0, 2));
  assert.equal(request.input, original.input);
  assert.ok('questions' in original);
  assert.deepEqual(
    request.questions.f0.criteria,
    Object.fromEntries(original.questions[0].choices.map((c) => [c.value, c.description])),
  );
  let calls = 0;
  const run = await runGemini('test-secret', async (url, init) => {
    calls++;
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/decisions');
    assert.equal(init.redirect, 'error');
    const body = JSON.parse(init.body);
    assert.equal(body.model, 'gemini-decision-2');
    assert.doesNotMatch(init.body, /test-secret|"target"|"expected"|"record"|"profiles"|"ref"|"hint"/);
    const { fields } = JSON.parse(body.input);
    assert.equal(Object.keys(fields).length, 8);
    for (const [k, v] of Object.entries(fields)) {
      assert.deepEqual(Object.keys(v).sort(), ['carrier', 'choices', 'kind', 'page', 'question']);
      assert.equal(Object.keys(body.questions[k].criteria).length, 30);
      assert.ok(body.questions[k].instructions.endsWith('Classify ' + k + ' only.'));
    }
    return Response.json({
      usage: { total_input_tokens: 1000, total_output_tokens: 0 },
      answers: Object.fromEntries(
        Object.entries(body.questions).map(([k, v]) => [k, mockAnswer(v, 'driver.cdl', 0.7)]),
      ),
    });
  });
  assert.equal(calls, 6);
  assert.ok(Math.abs(run.stats.cost - 0.0006) < 1e-9);
  assert.equal(run.summary.gemini.answerTotal, 120);
  assert.equal(run.summary.gemini.correct, 57);
  assert.ok(run.summary.raw.correct > 57);
  assert.equal(Object.keys(run.predictions).length, 48);
  assert.doesNotMatch(JSON.stringify(run), /test-secret/);
});

test('incomplete, out-of-set or invalid probabilities fail closed, and HTTP errors never retry', async () => {
  const body = geminiRequest(corpus.slice(0, 1));
  const valid = mockAnswer(body.questions.f0);
  for (const broken of [
    null,
    { ...valid, choice: 'unknown' },
    { ...valid, confidence: 1.1 },
    { ...valid, probabilities: {} },
  ])
    assert.throws(() => parseGemini(body, { answers: { f0: broken } }));
  const run = await runGemini('test-secret', async () => new Response('test-secret', { status: 429 }));
  assert.equal(run.stats.calls, 1);
  assert.equal(run.stats.cost, null);
  assert.equal(run.samples[0].error, 'HTTP 429');
  assert.equal(run.summary.gemini.error, 60);
  assert.doesNotMatch(JSON.stringify(run), /test-secret/);
});
