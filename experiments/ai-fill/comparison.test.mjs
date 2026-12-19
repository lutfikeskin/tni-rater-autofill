import test from 'node:test';
import assert from 'node:assert/strict';
import { pages } from './cases.mjs';
import { readQuestion, parseFixture } from './readers.mjs';
import { planPage } from './rules.mjs';
import { estimate, prepare, review } from './providers.mjs';
import { compare, carriers, questions, validSelection } from './compare.mjs';
import { summarize } from './score.mjs';
import { buildRequest } from '../../src/ai/luna.js';
import { buildDecisionsRequest } from '../../src/ai/decisions.js';

test('every synthetic question has a real TNI rule, a matched control and a draft key', () => {
  const rows = questions(carriers);
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
  assert.ok(rows.some((row) => row.expected === null));
  assert.ok(rows.some((row) => row.expected === 'No'));
  for (const page of pages) {
    const copy = structuredClone(page);
    const results = planPage(page);
    assert.deepEqual(page, copy);
    assert.deepEqual(
      results.map((x) => x.choice),
      page.questions.map((q) => q.expected),
      page.id,
    );
    assert.ok(results.every((x) => x.matchedBy && !x.error));
  }
});

test('changing the intake changes the real plan independently of draft labels', () => {
  const driver = structuredClone(pages.find((p) => p.id === 'driver'));
  driver.record.drivers[0].cdl = false;
  assert.equal(planPage(driver)[0].choice, 'No');
  driver.record.drivers[0] = { cdl: null, cdlYear: 2020 };
  assert.equal(planPage(driver)[0].choice, null);
  driver.questions[0].ref = 'MissingField';
  driver.questions[0].label = 'Unknown question';
  assert.ok(planPage(driver)[0].error);
});

test('inspect actual outbound prompts for correct mapping isolation in both clients', () => {
  for (const page of pages) {
    const plan = planPage(page);
    for (const mode of ['mapped', 'blind']) {
      const copy = structuredClone(page);
      for (const q of copy.questions)
        Object.assign(q, { expected: 'SECRET', why: 'SECRET', ref: 'SECRET' });
      const { items, context } = prepare(copy, plan, mode);
      const luna = buildRequest(items, context);
      const decisions = buildDecisionsRequest(items, context).body;
      assert.ok(!JSON.stringify([luna, decisions]).includes('SECRET'));
      const fields = JSON.parse(luna.input[0].content).fields;
      for (const { id, key } of items) {
        const path = page.questions[Number(key)].path;
        const wanted = mode === 'mapped' && !!path;
        assert.equal(fields[id].intakePath, wanted ? path : undefined);
        const prompt = decisions.questions.find((q) => q.name === id + '__pick').instructions;
        assert.equal(prompt.includes('Mapped intakePath:'), wanted);
        if (wanted) assert.ok(prompt.includes(path));
      }
    }
  }
});

test('errors cannot improve accuracy by turning into Ask agent, and missing usage is unknown', () => {
  const rows = [
    ['Yes', 'Yes'],
    [null, null],
    ['No', 'Yes'],
    [null, 'No'],
    ['Yes', null],
    [null, undefined],
  ].map(([expected, choice]) => ({ expected, results: { example: { choice } } }));
  assert.deepEqual(
    summarize(
      rows,
      [
        { ms: 4, cost: 0 },
        { ms: 6, cost: 0 },
        { ms: 32, cost: null, failed: true },
      ],
      'example',
    ),
    {
      match: 2,
      asked: 1,
      wrong: 2,
      unsafe: 1,
      missed: 1,
      errors: 1,
      scored: 5,
      medianMs: 5,
      pagesTimed: 2,
      cost: null,
    },
  );
  const usage = { tokensIn: 1000, tokensOut: 80, cachedTokens: 100, cacheWriteTokens: 200 };
  assert.equal(estimate('decisions', usage), 96 / 1e6);
  assert.equal(estimate('luna', usage), 136 / 1e6);
});

test('selection admits only the fixed synthetic corpus', () => {
  const valid = { mode: 'both', carriers };
  assert.ok(validSelection(valid));
  for (const option of [
    { mode: 'other' },
    { carriers: [] },
    { carriers: ['unlisted'] },
    { carriers: ['geico', 'geico'] },
    { record: {} },
    { url: 'https://example.org' },
  ])
    assert.ok(!validSelection({ ...valid, ...option }));
});

test('a failed request stays separate from an actual local safeguard, with no raw error data', async () => {
  const page = pages.find((p) => p.id === 'team');
  const result = await review(
    page,
    planPage(page),
    { mode: 'blind', provider: 'luna' },
    {
      apiKey: 'not-real',
      fetchImpl: async () => {
        throw new Error('SENSITIVE');
      },
    },
  );
  assert.equal(result.answers[0].reason, 'restricted');
  assert.ok(result.answers[1].error);
  assert.ok(!JSON.stringify(result).includes('SENSITIVE'));
  assert.equal(result.cost, null);
});

const usage = { input_tokens: 100, output_tokens: 10 };
function response(json) {
  return Response.json({ model: 'gpt-6-luna', usage, ...json });
}
function luna(decisions) {
  return response({
    status: 'completed',
    output: [
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: JSON.stringify({ decisions }) }],
      },
    ],
  });
}

test('both modes run the real clients including the second Luna evidence check', async () => {
  const sent = [];
  const run = await compare(
    { carriers: ['progressive'], mode: 'both' },
    {
      apiKey: 'offline-only',
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        sent.push(url);
        if (url.endsWith('/decisions')) {
          return response({
            answers: body.questions.map(({ type, name }) => {
              if (type === 'predicate')
                return { type, name, probability: name.endsWith('__conflict') ? 0 : 1 };
              const choice = name.endsWith('__pick')
                ? 'o0'
                : name.endsWith('__basis')
                  ? 'intake_fact'
                  : 'none';
              return { type, name, choice, confidence: 1 };
            }),
          });
        }
        const { proposed, fields, sources } = JSON.parse(body.input[0].content);
        const source = Object.keys(sources).find((id) => sources[id].basis === 'intake');
        return luna(
          Object.fromEntries(
            Object.keys(proposed ?? fields).map((id) => [
              id,
              proposed
                ? { supported: id !== 'f1', gap: 'Check the evidence' }
                : {
                    option: 'o0',
                    sourceIds: [source],
                    explanation: 'Synthetic choice',
                    conflicts: [],
                    missingInformation: [],
                    nextStep: '',
                  },
            ]),
          ),
        );
      },
    },
  );
  assert.equal(run.engines.length, 5);
  assert.ok(run.engines.every((e) => e.summary.errors === 0));
  assert.equal(sent.length, run.engines[0].samples.length * 6);
  assert.equal(run.rows[0].results['luna-mapped'].reason, 'unverified');
  assert.equal(run.rows[0].results['decisions-blind'].choice, 'Yes');
  assert.equal(run.engines[2].samples[0].usage.modelCalls, 2);
  assert.ok(!JSON.stringify(run).includes('offline-only'));
});

test('carrier readers distinguish real fields, options and missing markup', () => {
  assert.equal(pages.find((p) => p.id === 'vehicle').questions[0].kind, 'select');
  assert.equal(pages.find((p) => p.id === 'freight').questions[0].ref, 'TeamDrivingOrSlipSeatingYesNo');
  assert.equal(pages.find((p) => p.id === 'chemicals').questions[1].hint, 'hazard exposure');
  for (const carrier of carriers) {
    const fixture = parseFixture(carrier, carrier === 'progressive' ? '{"pages":{}}' : '<html></html>');
    assert.ok(readQuestion(carrier, fixture, 'Missing', { id: 'Unknown' }).extractionError);
  }
});

test('readers reject hidden, disabled or ambiguous groups before proposing answers', () => {
  const id = 'Question';
  const field = { ref: id, caption: 'A question?', kind: 'radio', opts: ['Yes', 'No'] };
  for (const fields of [[{ ...field, hidden: true }], [field, field], [{ ...field, opts: ['No', 'No'] }]]) {
    assert.ok(readQuestion('progressive', { pages: { Step: { fields } } }, 'Step', { id }).extractionError);
  }
  const doc = parseFixture(
    'amwins',
    `<div class="form-tab" data-title="Step" style="display:none">
    <div class="row"><label>A question?</label><table class="radio-control" app-id="Question">
    <tr><td><label><input type="radio" name="Question">Yes</label></td>
    <td><label><input type="radio" name="Question">No</label></td></tr></table></div></div>`,
  );
  assert.deepEqual(readQuestion('amwins', doc, 'Step', { id }).options, ['Yes', 'No']);
  doc.querySelector('td').hidden = true;
  assert.ok(readQuestion('amwins', doc, 'Step', { id }).extractionError);
  doc.querySelector('td').hidden = false;
  doc.querySelector('input').disabled = true;
  assert.ok(readQuestion('amwins', doc, 'Step', { id }).extractionError);
});

test('a metered invalid response is an error with a cost for both clients', async () => {
  const page = pages.find((p) => p.id === 'vehicle');
  for (const provider of ['luna', 'decisions']) {
    const result = await review(
      page,
      planPage(page),
      { mode: 'mapped', provider },
      {
        apiKey: 'offline-only',
        fetchImpl: async () => response({}),
      },
    );
    assert.ok(result.answers.every((answer) => answer.error && answer.choice === undefined));
    assert.equal(result.usage.modelCalls, 1);
    assert.ok(result.cost > 0);
  }
});

test('unreadable questions are not sent to AI and do not affect its accuracy', async () => {
  const page = pages.find((p) => p.id === 'driver');
  const q = page.questions[0];
  const requests = [];
  try {
    q.extractionError = 'Missing';
    const run = await compare(
      { carriers: ['progressive'], mode: 'mapped' },
      {
        apiKey: 'offline',
        fetchImpl: async (url, init) => {
          requests.push(init.body);
          return new Response(null, { status: 403 });
        },
      },
    );
    assert.equal(run.extractionErrors, 1);
    assert.equal(run.engines[0].summary.scored, 5);
    assert.deepEqual(run.rows[0].results, {});
    assert.ok(requests.length && requests.every((body) => !body.includes(q.label)));
  } finally {
    delete q.extractionError;
  }
});
