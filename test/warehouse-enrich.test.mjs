// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { DECISIONS_MODEL } from '../src/ai/decisions.js';
import {
  CARGO_SEGMENTS,
  PROBLEM_ROOT_CAUSES,
  RISK_TIER_RUBRIC,
  buildProblemEnrichRequest,
  buildQuoteEnrichRequest,
  enrichWarehouseBatch,
  parseProblemEnrichResponse,
  parseQuoteEnrichResponse,
} from '../scripts/lib/warehouse-enrich.mjs';

const sampleQuote = {
  session: 'q-1',
  state: 'TX',
  businessClass: 'Refrigerated Freight',
  whatHaul: 'Frozen produce and cold storage',
  yearsInBusiness: 1,
  radiusMiles: 500,
  hazmat: false,
  filingsRequired: true,
  hasClaims: false,
  priorInsurance: [{ type: 'Commercial Auto', carrier: 'Progressive', limit: '$1M CSL', expires: 'none' }],
  // Extra fields that must never be forwarded
  ownerName: 'Private Owner',
  vin: '1FUJGLDR0CLBP8834',
};

const sampleProblem = {
  id: 'p-1',
  kind: 'stuck',
  carrier: 'geico',
  page: '/quote',
  step: 'Vehicles',
  text: 'Dropdown for body type did not open after clicking twice.',
  blockerList: ['failed: Body type'],
};

test('buildQuoteEnrichRequest and buildProblemEnrichRequest strip non-analytical fields and build valid OpenAI Decisions bodies', () => {
  const qReq = buildQuoteEnrichRequest(sampleQuote);
  assert.equal(qReq.body.model, DECISIONS_MODEL);
  assert.doesNotMatch(qReq.body.input, /Private Owner|1FUJGLDR0CLBP8834/);
  assert.equal(qReq.body.questions.length, 2);
  assert.equal(qReq.body.questions[0].type, 'choice');
  assert.equal(qReq.body.questions[0].name, 'cargoSegment');
  assert.equal(qReq.body.questions[1].type, 'score');
  assert.equal(qReq.body.questions[1].name, 'riskTier');
  assert.equal(qReq.body.questions[1].levels?.length, RISK_TIER_RUBRIC.length);
  assert.ok(Object.keys(CARGO_SEGMENTS).length <= 255);

  const pReq = buildProblemEnrichRequest(sampleProblem);
  assert.equal(pReq.body.model, DECISIONS_MODEL);
  assert.equal(pReq.body.questions.length, 1);
  assert.equal(pReq.body.questions[0].type, 'choice');
  assert.equal(pReq.body.questions[0].name, 'problemRootCause');
  assert.deepEqual(
    pReq.body.questions[0].choices.map((c) => c.value),
    Object.keys(PROBLEM_ROOT_CAUSES),
  );
});

test('parseQuoteEnrichResponse and parseProblemEnrichResponse round float scores and fail closed on invalid answers', () => {
  const okQ = parseQuoteEnrichResponse({
    model: DECISIONS_MODEL,
    answers: [
      { type: 'choice', name: 'cargoSegment', choice: 'refrigerated', confidence: 0.94 },
      { type: 'score', name: 'riskTier', score: 2.38, confidence: 0.85 },
    ],
  });
  assert.deepEqual(okQ, { cargoSegment: 'refrigerated', cargoConfidence: 0.94, riskTier: 2, riskConfidence: 0.85 });

  assert.throws(() => parseQuoteEnrichResponse({
    answers: [
      { type: 'choice', name: 'cargoSegment', choice: 'made_up', confidence: 0.9 },
      { type: 'score', name: 'riskTier', score: 2, confidence: 0.8 },
    ],
  }), /malformed cargoSegment/);

  assert.throws(() => parseQuoteEnrichResponse({
    answers: [
      { type: 'choice', name: 'cargoSegment', choice: 'refrigerated', confidence: 0.9 },
      { type: 'score', name: 'riskTier', score: 9, confidence: 0.8 },
    ],
  }), /malformed riskTier/);

  const okP = parseProblemEnrichResponse({
    model: DECISIONS_MODEL,
    answers: [{ type: 'choice', name: 'problemRootCause', choice: 'dom_bug', confidence: 0.91 }],
  });
  assert.deepEqual(okP, { problemRootCause: 'dom_bug', confidence: 0.91 });
  assert.throws(() => parseProblemEnrichResponse({ answers: [] }), /malformed problemRootCause/);
});

test('enrichWarehouseBatch supports dryRun (zero API calls) and mocked batch execution with error isolation', async () => {
  let called = 0;
  const dry = await enrichWarehouseBatch(
    { quotes: [sampleQuote], problems: [sampleProblem] },
    {
      dryRun: true,
      call: async () => { called++; return { model: DECISIONS_MODEL, answers: [] }; },
    },
  );
  assert.equal(dry.dryRun, true);
  assert.equal(called, 0);
  assert.equal(dry.quoteRequests?.length, 1);
  assert.equal(dry.problemRequests?.length, 1);

  const live = await enrichWarehouseBatch(
    { quotes: [sampleQuote, { ...sampleQuote, session: 'q-bad' }], problems: [sampleProblem] },
    {
      apiKey: 'oa-test',
      call: async ({ apiKey, body }) => {
        assert.equal(apiKey, 'oa-test');
        if (body.questions.some((/** @type {any} */ q) => q.name === 'problemRootCause')) {
          return {
            model: DECISIONS_MODEL,
            answers: [{ type: 'choice', name: 'problemRootCause', choice: 'dom_bug', confidence: 0.92 }],
            usage: { input_tokens: 180, output_tokens: 0, total_tokens: 180 },
          };
        }
        if (called++ === 1) throw new Error('simulated upstream error');
        return {
          model: DECISIONS_MODEL,
          answers: [
            { type: 'choice', name: 'cargoSegment', choice: 'refrigerated', confidence: 0.95 },
            { type: 'score', name: 'riskTier', score: 1.7, confidence: 0.88 },
          ],
          usage: { input_tokens: 320, output_tokens: 0, total_tokens: 320 },
        };
      },
    },
  );
  assert.equal(live.dryRun, false);
  assert.equal(live.quotes.length, 1);
  assert.equal(live.quotes[0].cargoSegment, 'refrigerated');
  assert.equal(live.quotes[0].riskTier, 2);
  assert.equal(live.problems.length, 1);
  assert.equal(live.problems[0].problemRootCause, 'dom_bug');
  assert.equal(live.errors.length, 1);
  assert.equal(live.errors[0].id, 'q-bad');
  assert.equal(live.usage.modelCalls, 2);
  assert.equal(live.usage.tokensIn, 500);
  assert.equal(live.usage.tokensOut, 0);
});
