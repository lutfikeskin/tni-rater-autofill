// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AssistError } from '../src/ai/common.js';
import { DECISIONS_MODEL } from '../src/ai/decisions.js';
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
  routeIntakeWithDecisions,
} from '../src/ai/router.js';
import { routeIntake, settingsFrom } from '../src/ai/providers.js';

const sampleRecord = {
  applicant: { businessName: 'Acme Expediting LLC', owner1: 'Jane Doe', yearsInBusiness: 3 },
  garaging: { street: '456 Oak Ave', city: 'Dallas', state: 'TX', zip: '75201' },
  operations: { businessClass: 'Expediter', whatHaul: 'Palletized electronics', radiusMiles: 500, hazmat: false, filings: true },
  coverage: { ntl: false },
  claims: { hasClaims: false, text: 'Jane Doe has clean record.' },
  drivers: [{ first: 'Jane', last: 'Doe', cdl: true, licenseNumber: 'LIC-SECRET-1' }],
  vehicles: [{ type: 'Box Truck', vin: '1FUJGLDR5CLBP0001' }],
};

/** @param {Record<string, any>} [overrides] */
function makeRouterResponse(overrides = {}) {
  /** @type {Record<string, any>} */
  const answers = {
    progressiveClass: {
      type: 'choice',
      choice: 'for_hire_expediter',
      probabilities: { for_hire_expediter: 0.86, for_hire_general_freight: 0.11, [UNSURE]: 0.03 },
      confidence: 0.88,
    },
    geicoClass: {
      type: 'choice',
      choice: 'for_hire_expediter_hotshot',
      probabilities: { for_hire_expediter_hotshot: 0.82, for_hire_general_freight: 0.14, [UNSURE]: 0.04 },
      confidence: 0.85,
    },
    amwinsNaics: {
      type: 'choice',
      choice: '484121',
      probabilities: { '484121': 0.78, '484110': 0.18, [UNSURE]: 0.04 },
      confidence: 0.8,
    },
    forHireType: {
      type: 'choice',
      choice: 'for_hire_interstate',
      probabilities: { for_hire_interstate: 0.91, for_hire_intrastate: 0.07, [UNSURE]: 0.02 },
      confidence: 0.92,
    },
    cargoCategory: {
      type: 'choice',
      choice: 'expedited_parcels',
      probabilities: { expedited_parcels: 0.76, general_freight_dry: 0.2, [UNSURE]: 0.04 },
      confidence: 0.79,
    },
    progressiveAppetite: {
      type: 'choice',
      choice: 'quote_likely',
      probabilities: { quote_likely: 0.88, likely_referral: 0.09, likely_decline: 0.01, unknown: 0.02 },
      confidence: 0.88,
    },
    geicoAppetite: {
      type: 'choice',
      choice: 'quote_likely',
      probabilities: { quote_likely: 0.93, likely_referral: 0.05, likely_decline: 0.01, unknown: 0.01 },
      confidence: 0.93,
    },
    amwinsAppetite: {
      type: 'choice',
      choice: 'likely_referral',
      probabilities: { quote_likely: 0.2, likely_referral: 0.72, likely_decline: 0.05, unknown: 0.03 },
      confidence: 0.72,
    },
  };
  Object.assign(answers, overrides);
  return {
    answers,
    usageMetadata: { promptTokenCount: 310, candidatesTokenCount: 0, cachedContentTokenCount: 80 },
  };
}

test('src/ai/router.js never mentions Luna in string literals', () => {
  const src = readFileSync(new URL('../src/ai/router.js', import.meta.url), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');
  const literals = [...code.matchAll(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g)].map((m) => m[0]);
  const bad = literals.filter((s) => /\bLuna\b/i.test(s));
  assert.deepEqual(bad, []);
});

test('buildRouterRequest creates one redacted intake input and bounded <=255 choice questions', () => {
  const built = buildRouterRequest(sampleRecord);
  assert.equal(built.body.model, DECISIONS_MODEL);
  assert.equal(built.body.input.includes('Jane Doe'), false);
  assert.equal(built.body.input.includes('LIC-SECRET-1'), false);
  assert.equal(built.body.input.includes('1FUJGLDR5CLBP0001'), false);
  assert.equal(built.body.input.includes('456 Oak Ave'), false);

  const input = JSON.parse(built.body.input);
  assert.equal(input.state, 'TX');
  assert.equal(input.yearsInBusiness, 3);
  assert.deepEqual(input.vehicleTypes, ['Box Truck']);
  assert.equal(input.cdl, true);

  for (const map of [PROGRESSIVE_CLASSES, GEICO_CLASSES, AMWINS_NAICS, FOR_HIRE_TYPES, CARGO_CATEGORIES, APPETITE_LEVELS]) {
    assert.ok(Object.keys(map).length >= 2 && Object.keys(map).length <= 255);
  }
  assert.ok(Object.hasOwn(PROGRESSIVE_CLASSES, UNSURE));
  assert.equal(Object.keys(built.body.questions).length, 8);
});

test('parseRouterResponse returns top-2 candidates, margin, recommended carrier order, and advisoryOnly', () => {
  const copy = structuredClone(sampleRecord);
  const built = buildRouterRequest(sampleRecord);
  const parsed = parseRouterResponse(makeRouterResponse(), built);

  assert.equal(parsed.policy, ROUTER_POLICY_VERSION);
  assert.equal(parsed.advisoryOnly, true);
  assert.equal(ROUTER_DEFAULT_THRESHOLD, 0.6);
  assert.equal(parsed.progressiveClass.choice, 'for_hire_expediter');
  assert.equal(parsed.progressiveClass.top2.length, 2);
  assert.equal(parsed.progressiveClass.top2[0].value, 'for_hire_expediter');
  assert.equal(parsed.progressiveClass.top2[1].value, 'for_hire_general_freight');
  assert.ok(Math.abs((parsed.progressiveClass.margin ?? 0) - 0.75) < 1e-9);
  assert.equal(parsed.progressiveClass.uncertain, false);

  // Carrier order: geico (quote_likely 0.93) > progressive (quote_likely 0.88) > amwins (likely_referral)
  assert.deepEqual(parsed.recommendedCarriers, ['geico', 'progressive', 'amwins']);

  // Uncertain when __unsure__ or below threshold
  const lowConf = parseRouterResponse(makeRouterResponse({
    cargoCategory: { type: 'choice', choice: UNSURE, probabilities: { [UNSURE]: 0.9, general_freight_dry: 0.1 }, confidence: 0.9 },
  }), built);
  assert.equal(lowConf.cargoCategory.uncertain, true);

  // Never mutates intake
  assert.deepEqual(sampleRecord, copy);
});

test('parseRouterResponse fails closed on missing or invalid answers', () => {
  const built = buildRouterRequest(sampleRecord);
  assert.throws(() => parseRouterResponse(null, built), AssistError);
  const missing = makeRouterResponse();
  delete missing.answers.amwinsNaics;
  assert.throws(() => parseRouterResponse(missing, built), AssistError);
  assert.throws(() => parseRouterResponse(makeRouterResponse({
    progressiveClass: { type: 'choice', choice: 'not_a_real_class', confidence: 0.9 },
  }), built), AssistError);
});

test('routeIntakeWithDecisions and providers.routeIntake track usage and isolate OpenAI lunaKey', async () => {
  const s = settingsFrom({ lunaKey: 'sk-openai-only' }, { serverUrl: 'https://usage.example', serverToken: 'tok' });
  /** @type {any[]} */
  const seen = [];
  const res = await routeIntake(sampleRecord, s, {
    call: async (args) => {
      seen.push({ apiKey: args.apiKey, proxy: args.proxy });
      return makeRouterResponse();
    },
  });
  assert.equal(seen[0].apiKey, '');
  assert.deepEqual(seen[0].proxy, { url: 'https://usage.example/v1/decisions', token: 'tok' });
  assert.equal(res.modelCalls, 1);
  assert.equal(res.tokensIn, 310);
  assert.equal(res.cachedTokens, 80);
  assert.deepEqual(res.recommendedCarriers, ['geico', 'progressive', 'amwins']);

  await assert.rejects(
    () => routeIntakeWithDecisions(sampleRecord, { apiKey: 'k' }, { isStale: () => true, call: async () => makeRouterResponse() }),
    AssistError,
  );
});
