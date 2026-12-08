// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROUTER_POLICY_VERSION,
  ROUTER_DEFAULT_THRESHOLD,
  UNSURE,
  PROGRESSIVE_CLASSES,
  GEICO_CLASSES,
  AMWINS_NAICS,
  FOR_HIRE_TYPES,
  CARGO_CATEGORIES,
  APPETITE_LEVELS,
  buildRouterRequest,
  parseRouterResponse,
  routeIntake,
} from '../src/ai/router.js';
import { routeIntake as providerRouteIntake } from '../src/ai/providers.js';
import { DECISIONS_MODEL } from '../src/ai/decisions.js';
import { AssistError } from '../src/ai/common.js';

const sampleRecord = {
  applicant: { name: 'Polar Cold Chain LLC', owner1: 'Elena Vance', yearsInBusiness: 6 },
  garaging: { street: '789 Pine Rd', city: 'Dallas', state: 'TX', zip: '75201' },
  operations: { businessClass: 'Reefer Trucking', whatHaul: 'Frozen produce', hazmat: false, radiusMiles: 500 },
  coverage: { ntl: false },
  drivers: [{ first: 'Elena', last: 'Vance', cdl: true }],
  vehicles: [{ type: 'Tractor', year: '2023', make: 'Kenworth' }],
  claims: { hasClaims: false, text: 'Zero losses for Elena Vance.' },
};

/** @param {Record<string, any>} [overrides] */
function makeRouterResponse(overrides = {}) {
  const mk = (name, choice, top2, confidence = 0.9) => ({
    type: 'choice',
    name,
    choice,
    probabilities: top2,
    confidence,
  });
  return {
    model: overrides.model ?? DECISIONS_MODEL,
    answers: [
      mk('progressiveClass', overrides.progClass ?? 'for_hire_reefer', [
        { value: 'for_hire_reefer', probability: 0.88 },
        { value: 'for_hire_general_freight', probability: 0.09 },
        { value: UNSURE, probability: 0.03 },
      ], 0.88),
      mk('geicoClass', 'for_hire_refrigerated', [
        { value: 'for_hire_refrigerated', probability: 0.91 },
        { value: 'for_hire_general_freight', probability: 0.07 },
      ], 0.91),
      mk('amwinsNaics', '484230', [
        { value: '484230', probability: 0.84 },
        { value: '484121', probability: 0.12 },
      ], 0.84),
      mk('forHireType', 'for_hire_interstate', [
        { value: 'for_hire_interstate', probability: 0.93 },
        { value: 'for_hire_intrastate', probability: 0.05 },
      ], 0.93),
      mk('cargoCategory', 'refrigerated_produce', [
        { value: 'refrigerated_produce', probability: 0.95 },
        { value: 'general_freight_dry', probability: 0.04 },
      ], 0.95),
      mk('progressiveAppetite', 'likely_referral', [
        { value: 'likely_referral', probability: 0.72 },
        { value: 'quote_likely', probability: 0.22 },
      ], 0.72),
      mk('geicoAppetite', 'quote_likely', [
        { value: 'quote_likely', probability: 0.85 },
        { value: 'likely_referral', probability: 0.12 },
      ], 0.85),
      mk('amwinsAppetite', 'quote_likely', [
        { value: 'quote_likely', probability: 0.65 },
        { value: 'likely_referral', probability: 0.3 },
      ], 0.65),
    ],
    usage: {
      input_tokens: 310,
      input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
      output_tokens: 20,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 330,
    },
  };
}

test('router constants are defined and non-empty', () => {
  assert.equal(ROUTER_POLICY_VERSION, 'openai-router-v1');
  assert.equal(ROUTER_DEFAULT_THRESHOLD, 0.6);
  assert.ok(Object.keys(PROGRESSIVE_CLASSES).includes(UNSURE));
  assert.ok(Object.keys(GEICO_CLASSES).includes(UNSURE));
  assert.ok(Object.keys(AMWINS_NAICS).includes(UNSURE));
  assert.ok(Object.keys(FOR_HIRE_TYPES).includes(UNSURE));
  assert.ok(Object.keys(CARGO_CATEGORIES).includes(UNSURE));
  assert.ok(Object.keys(APPETITE_LEVELS).includes('quote_likely'));
});

test('buildRouterRequest uses OpenAI Decisions choice array and redacts client PII', () => {
  const built = buildRouterRequest(sampleRecord);
  assert.equal(built.body.model, DECISIONS_MODEL);
  assert.equal('store' in built.body, false);
  assert.equal(built.body.questions.length, 8);
  assert.ok(built.body.questions.every((q) => q.type === 'choice' && Array.isArray(q.choices) && q.choices.length >= 2));
  assert.equal(built.body.input.includes('Elena Vance'), false, 'client name must be redacted');
});

test('parseRouterResponse returns top-2, margin, carrier ranking, and advisoryOnly: true', () => {
  const built = buildRouterRequest(sampleRecord);
  const parsed = parseRouterResponse(makeRouterResponse(), built);

  assert.equal(parsed.policy, ROUTER_POLICY_VERSION);
  assert.equal(parsed.advisoryOnly, true);
  assert.equal(parsed.progressiveClass.choice, 'for_hire_reefer');
  assert.deepEqual(parsed.progressiveClass.top2, [
    { value: 'for_hire_reefer', probability: 0.88 },
    { value: 'for_hire_general_freight', probability: 0.09 },
  ]);
  assert.ok(Math.abs((parsed.progressiveClass.margin ?? 0) - 0.79) < 1e-9);
  assert.deepEqual(parsed.recommendedCarriers, ['geico', 'amwins', 'progressive']);
});

test('parseRouterResponse fails closed on unexpected model or invalid choice', () => {
  const built = buildRouterRequest(sampleRecord);
  assert.throws(
    () => parseRouterResponse(makeRouterResponse({ model: 'gemini-decision-1' }), built),
    AssistError,
  );
  assert.throws(
    () => parseRouterResponse(makeRouterResponse({ progClass: 'not_a_real_class' }), built),
    AssistError,
  );
});

test('routeIntake runs end-to-end and fails closed on staleness', async () => {
  const res = await routeIntake(sampleRecord, { apiKey: 'sk-test' }, {
    call: async () => /** @type {any} */ (makeRouterResponse()),
  });
  assert.equal(res.advisoryOnly, true);
  assert.equal(res.tokensIn, 310);
  assert.equal(res.modelCalls, 1);

  await assert.rejects(
    () => providerRouteIntake(sampleRecord, { decisionsApiKey: 'sk-test' }, { isStale: () => true }),
    AssistError,
  );
});
