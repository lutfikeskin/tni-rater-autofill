// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AssistError } from '../src/ai/common.js';
import { DECISIONS_MODEL } from '../src/ai/decisions.js';
import {
  GUARDIAN_POLICY_VERSION,
  GUARDIAN_DEFAULT_THRESHOLD,
  MAX_GUARDIAN_FIELDS,
  COVERAGE_CHECKS,
  CONTRADICTION_CHECKS,
  RISK_RUBRIC,
  buildGuardianRequest,
  parseGuardianResponse,
  auditQuoteWithDecisions,
} from '../src/ai/guardian.js';
import {
  settingsFrom,
  auditQuote,
  suggestWithDecisions,
  reviewNotesWithDecisions,
  reviewDriverNamesWithDecisions,
} from '../src/ai/providers.js';

const sampleRecord = {
  applicant: { businessName: 'Acme Hauling LLC', owner1: 'Jane Doe', ownerDrives: true, yearsInBusiness: 4 },
  garaging: { street: '123 Main St', city: 'Austin', state: 'TX', zip: '78701' },
  operations: { hazPlacard: false, filings: true, whatHaul: 'General freight', vehicleOwnership: 'Owned' },
  coverage: { liability: '$1,000,000', cargo: '$100,000', cargoDeductible: '$1,000', ntl: false, gl: false },
  drivers: [{ first: 'Jane', last: 'Doe', licenseNumber: 'DL-SECRET-777' }],
  vehicles: [{ year: '2021', make: 'Freightliner', vin: '1FUJGLDR5CLBP8888' }],
  claims: { text: 'Jane Doe had no claims. Needs $100,000 cargo.' },
};

const sampleEntered = [
  { id: 'liab', key: 'q_liab', label: 'Auto Liability Limit', section: 'Coverages', answer: '$750,000 CSL', path: 'coverage.liability' },
  { id: 'haz', key: 'q_haz', label: 'Hazardous materials requiring placards?', section: 'Operations', answer: 'No', path: 'operations.hazPlacard' },
  // Private/never-list fields that must be stripped before leaving the computer:
  { id: 'vin1', key: 'q_vin', label: 'Vehicle VIN', section: 'Vehicles', answer: '1FUJGLDR5CLBP8888' },
  { id: 'mvr1', key: 'q_mvr', label: 'Order MVR report?', section: 'Reports', answer: 'Yes' },
  { id: 'bill1', key: 'q_bill', label: 'Billing plan', section: 'Billing', answer: 'Pay in full' },
];

/**
 * Build a clean Guardian Decisions response with optional overrides.
 * @param {ReturnType<typeof buildGuardianRequest>} built
 * @param {Record<string, any>} [overrides]
 */
function makeGuardianResponse(built, overrides = {}) {
  /** @type {Record<string, any>} */
  const answers = {};
  for (const [qid, q] of Object.entries(built.body.questions)) {
    if (q.type === 'noul') {
      answers[qid] = {
        type: 'noul',
        noul: false,
        probabilities: { true: 0.04, false: 0.96 },
        confidence: 0.96,
      };
    } else if (q.type === 'score') {
      answers[qid] = {
        type: 'score',
        score: 0,
        confidence: 0.95,
      };
    }
  }
  Object.assign(answers, overrides);
  return {
    answers,
    usageMetadata: { promptTokenCount: 620, candidatesTokenCount: 0, cachedContentTokenCount: 150 },
  };
}

test('src/ai/guardian.js never mentions Luna in string literals', () => {
  const src = readFileSync(new URL('../src/ai/guardian.js', import.meta.url), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');
  const literals = [...code.matchAll(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g)].map((m) => m[0]);
  const bad = literals.filter((s) => /\bLuna\b/i.test(s));
  assert.deepEqual(bad, []);
});

test('buildGuardianRequest builds one redacted shared input and parallel noul + score checks', () => {
  const built = buildGuardianRequest(sampleRecord, sampleEntered, { carrier: 'geico', page: 'Coverages', active: { drivers: 0, vehicles: 0 } });
  assert.equal(built.body.model, DECISIONS_MODEL);
  assert.equal(built.fields.length, 2);
  assert.equal(built.checkedCount, COVERAGE_CHECKS.length + CONTRADICTION_CHECKS.length + 2);

  // Identifiers, PII, and never-list fields are redacted or excluded
  assert.equal(built.body.input.includes('DL-SECRET-777'), false);
  assert.equal(built.body.input.includes('1FUJGLDR5CLBP8888'), false);
  assert.equal(built.body.input.includes('Jane Doe'), false);
  assert.equal(built.body.input.includes('Order MVR report'), false);
  assert.equal(built.body.input.includes('Billing plan'), false);

  const q = built.body.questions;
  for (const c of COVERAGE_CHECKS) assert.equal(q[c.id].type, 'noul');
  for (const c of CONTRADICTION_CHECKS) assert.equal(q[c.id].type, 'noul');
  assert.equal(q.field_liab__contradicts_intake.type, 'noul');
  assert.equal(q.field_haz__contradicts_intake.type, 'noul');
  assert.equal(q.quote_risk.type, 'score');
  assert.equal(q.quote_risk.criteria.length, RISK_RUBRIC.length);

  // Caps entered fields at MAX_GUARDIAN_FIELDS (40)
  const fifty = Array.from({ length: 50 }, (_, i) => ({ id: `k${i}`, label: `Coverage option ${i}`, answer: 'Yes' }));
  const capped = buildGuardianRequest(sampleRecord, fifty, { carrier: 'geico' });
  assert.equal(capped.fields.length, MAX_GUARDIAN_FIELDS);
});

test('parseGuardianResponse stays silent when clean and enforces threshold gating (default 0.75)', () => {
  const recordCopy = structuredClone(sampleRecord);
  const enteredCopy = structuredClone(sampleEntered);
  const built = buildGuardianRequest(sampleRecord, sampleEntered, { carrier: 'geico' });

  const cleanRes = parseGuardianResponse(makeGuardianResponse(built), built);
  assert.equal(cleanRes.clean, true);
  assert.deepEqual(cleanRes.findings, []);
  assert.equal(cleanRes.riskScore, 0);
  assert.equal(cleanRes.riskConfidence, 0.95);
  assert.equal(cleanRes.checked, built.checkedCount);
  assert.equal(cleanRes.policy, GUARDIAN_POLICY_VERSION);

  // Below default 0.75 threshold -> suppressed
  assert.equal(GUARDIAN_DEFAULT_THRESHOLD, 0.75);
  const subThreshold = parseGuardianResponse(makeGuardianResponse(built, {
    cov_auto_liability: { type: 'noul', noul: true, probabilities: { true: 0.72, false: 0.28 }, confidence: 0.72 },
  }), built);
  assert.equal(subThreshold.clean, true);
  assert.deepEqual(subThreshold.findings, []);

  // At/above 0.75 threshold -> surfaced as read-only advisory findings
  const flagged = parseGuardianResponse(makeGuardianResponse(built, {
    cov_auto_liability: { type: 'noul', noul: true, probabilities: { true: 0.91, false: 0.09 }, confidence: 0.91 },
    contradiction_filings: { type: 'noul', noul: true, probabilities: { true: 0.84, false: 0.16 }, confidence: 0.84 },
    field_liab__contradicts_intake: { type: 'noul', noul: true, probabilities: { true: 0.89, false: 0.11 }, confidence: 0.89 },
    quote_risk: { type: 'score', score: 3, confidence: 0.88 },
  }), built);
  assert.equal(flagged.clean, false);
  assert.equal(flagged.riskScore, 3);
  assert.equal(flagged.riskConfidence, 0.88);
  assert.deepEqual(flagged.findings.map((f) => f.code), [
    'guardian.cov.auto-liability',
    'guardian.contradiction.filings',
    'guardian.field.contradiction',
  ]);
  assert.equal(flagged.findings[2].fieldId, 'liab');
  assert.equal(flagged.findings[2].key, 'q_liab');

  // Strictly read-only: inputs never mutated
  assert.deepEqual(sampleRecord, recordCopy);
  assert.deepEqual(sampleEntered, enteredCopy);
});

test('parseGuardianResponse fails closed on missing or malformed answers', () => {
  const built = buildGuardianRequest(sampleRecord, sampleEntered, { carrier: 'geico' });
  assert.throws(() => parseGuardianResponse(null, built), AssistError);
  assert.throws(() => parseGuardianResponse({}, built), AssistError);

  const missingCheck = makeGuardianResponse(built);
  delete missingCheck.answers.cov_ntl;
  assert.throws(() => parseGuardianResponse(missingCheck, built), AssistError);

  assert.throws(() => parseGuardianResponse(makeGuardianResponse(built, {
    quote_risk: { type: 'score', score: 5, confidence: 0.9 },
  }), built), AssistError);

  assert.throws(() => parseGuardianResponse(makeGuardianResponse(built, {
    cov_cargo: { type: 'choice', choice: 'yes', confidence: 0.9 },
  }), built), AssistError);
});

test('auditQuoteWithDecisions runs single call, tracks usage/ms, and respects staleness', async () => {
  const res = await auditQuoteWithDecisions(
    sampleRecord,
    sampleEntered,
    { carrier: 'geico', page: 'Coverages' },
    { apiKey: 'test-gemini-key' },
    {
      call: async ({ body }) => {
        const built = buildGuardianRequest(sampleRecord, sampleEntered, { carrier: 'geico', page: 'Coverages' });
        assert.equal(body.model, DECISIONS_MODEL);
        return makeGuardianResponse(built, {
          cov_auto_liability: { type: 'noul', noul: true, probabilities: { true: 0.9, false: 0.1 }, confidence: 0.9 },
          quote_risk: { type: 'score', score: 2, confidence: 0.85 },
        });
      },
    },
  );
  assert.equal(res.clean, false);
  assert.equal(res.findings.length, 1);
  assert.equal(res.riskScore, 2);
  assert.equal(res.tokensIn, 620);
  assert.equal(res.tokensOut, 0);
  assert.equal(res.cachedTokens, 150);
  assert.equal(res.modelCalls, 1);
  assert.ok(typeof res.ms === 'number' && res.ms >= 0);

  let stale = false;
  await assert.rejects(
    () => auditQuoteWithDecisions(sampleRecord, sampleEntered, { carrier: 'geico' }, { apiKey: 'k' }, {
      isStale: () => stale,
      call: async () => {
        stale = true;
        return makeGuardianResponse(buildGuardianRequest(sampleRecord, sampleEntered, { carrier: 'geico' }));
      },
    }),
    (err) => err instanceof AssistError && /** @type {any} */ (err).usage?.modelCalls === 1,
  );
});

test('providers.js exposes decisionsProxy/decisionsReady and isolates OpenAI lunaKey from Decisions calls', async () => {
  const s = settingsFrom(
    { lunaKey: 'sk-openai-only', aiOn: true },
    { serverUrl: 'https://usage.example.com', serverToken: 'upload-secret' },
  );
  assert.equal(s.provider, 'luna');
  assert.equal(s.apiKey, 'sk-openai-only');
  assert.equal(s.proxy, null);
  assert.equal(s.ready, true);
  assert.equal(s.decisionsApiKey, '');
  assert.deepEqual(s.decisionsProxy, { url: 'https://usage.example.com/v1/decisions', token: 'upload-secret' });
  assert.equal(s.decisionsReady, true);

  // Passing settingsFrom() to auditQuote must NEVER leak lunaKey as Decisions apiKey
  /** @type {any[]} */
  const seenConfigs = [];
  await auditQuote(sampleRecord, sampleEntered, { carrier: 'geico' }, s, {
    call: async (args) => {
      seenConfigs.push({ apiKey: args.apiKey, proxy: args.proxy });
      return makeGuardianResponse(buildGuardianRequest(sampleRecord, sampleEntered, { carrier: 'geico' }));
    },
  });
  assert.equal(seenConfigs[0].apiKey, '');
  assert.deepEqual(seenConfigs[0].proxy, { url: 'https://usage.example.com/v1/decisions', token: 'upload-secret' });

  // Direct geminiKey takes precedence over decisionsProxy
  const direct = settingsFrom({ geminiKey: 'gemini-direct-key' }, { serverUrl: 'https://usage.example.com', serverToken: 'tok' });
  assert.equal(direct.decisionsApiKey, 'gemini-direct-key');
  assert.equal(direct.decisionsProxy, null);
  assert.equal(direct.decisionsReady, true);

  // Verify providers exports are wired functions
  assert.equal(typeof suggestWithDecisions, 'function');
  assert.equal(typeof reviewNotesWithDecisions, 'function');
  assert.equal(typeof reviewDriverNamesWithDecisions, 'function');
});
