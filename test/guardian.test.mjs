// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GUARDIAN_POLICY_VERSION,
  GUARDIAN_DEFAULT_THRESHOLD,
  MAX_GUARDIAN_FIELDS,
  COVERAGE_CHECKS,
  CONTRADICTION_CHECKS,
  RISK_LEVELS,
  isAuditablePage,
  buildGuardianRequest,
  parseGuardianResponse,
  auditQuote,
} from '../src/ai/guardian.js';
import { auditQuote as providerAuditQuote } from '../src/ai/providers.js';
import { DECISIONS_MODEL } from '../src/ai/decisions.js';
import { AssistError, assistContextKey } from '../src/ai/common.js';
import { runQuoteAudit } from '../sidepanel/panel/guardian.js';

const sampleRecord = {
  applicant: { name: 'Midwest Hauling LLC', owner1: 'John Smith', yearsInBusiness: 5 },
  garaging: { street: '456 Oak Ave', city: 'Chicago', state: 'IL', zip: '60601' },
  operations: { businessClass: 'For-Hire General Freight', whatHaul: 'Dry goods', hazmat: false },
  coverage: { liability: '1000000', cargo: '100000', ntl: false, gl: false },
  drivers: [{ first: 'John', last: 'Smith', cdl: true }],
  vehicles: [{ year: '2021', make: 'Volvo', type: 'Tractor' }],
  claims: { text: '' },
};

const enteredAnswers = [
  { id: 'cov1', key: 'q_liab', label: 'Combined Single Limit', section: 'Coverage', answer: '$750,000', path: 'coverage.liability' },
  { id: 'pii1', key: 'q_ssn', label: 'Social Security Number', section: 'Applicant', answer: '123-45-6789' },
  { id: 'nev1', key: 'q_sign', label: 'E-Sign Authorization', section: 'Binding', answer: 'Yes' },
];

/**
 * Build a complete OpenAI Decisions API response for a Guardian request.
 * @param {Pick<ReturnType<typeof buildGuardianRequest>, 'body'>} built
 * @param {{ overrides?: Record<string, number>, score?: number, scoreConf?: number, model?: string }} [opts]
 */
function makeGuardianResponse(built, { overrides = {}, score = 0.2, scoreConf = 0.94, model = DECISIONS_MODEL } = {}) {
  /** @type {any[]} */
  const answers = [];
  for (const q of built.body.questions) {
    if (q.type === 'predicate') {
      answers.push({
        type: 'predicate',
        name: q.name,
        probability: overrides[q.name] ?? 0.05,
      });
    } else if (q.type === 'score') {
      answers.push({
        type: 'score',
        name: q.name,
        score,
        probabilities: RISK_LEVELS.map((l, i) => ({ value: i, label: l.label, probability: i === Math.round(score) ? scoreConf : (1 - scoreConf) / 4 })),
        confidence: scoreConf,
      });
    }
  }
  return {
    model,
    answers,
    usage: {
      input_tokens: 600,
      input_tokens_details: { cached_tokens: 400, cache_write_tokens: 0 },
      output_tokens: 24,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 624,
    },
  };
}

test('guardian exports 8 coverage checks, 6 contradiction checks, 5 risk levels, and cap of 40 fields', () => {
  assert.equal(COVERAGE_CHECKS.length, 8);
  assert.equal(CONTRADICTION_CHECKS.length, 6);
  assert.equal(RISK_LEVELS.length, 5);
  assert.equal(MAX_GUARDIAN_FIELDS, 40);
  assert.equal(GUARDIAN_DEFAULT_THRESHOLD, 0.75);
});

test('buildGuardianRequest builds scoped predicate+score OpenAI Decisions request, filters PII/never-list, caps at 40 fields', () => {
  const built = buildGuardianRequest(sampleRecord, enteredAnswers, { carrier: 'progressive', page: 'Coverage' });
  assert.equal(built.body.model, DECISIONS_MODEL);
  assert.equal('store' in built.body, false);
  assert.equal(built.fields.length, 1, 'SSN and E-Sign must be stripped');
  assert.equal(built.fields[0].id, 'cov1');
  assert.equal(built.coverageChecks.length, 8, 'Coverage page includes all 8 coverage checks');
  assert.equal(
    built.contradictionChecks.some((c) => c.id === 'contradiction_driver_exclusion'),
    false,
    'Coverage page must not ask driver exclusion contradiction',
  );
  assert.equal(built.checkedCount, built.coverageChecks.length + built.contradictionChecks.length);
  assert.equal(built.body.questions.length, built.checkedCount + 1);
  assert.equal(
    built.body.questions.some((q) => q.name.startsWith('field_')),
    false,
    'noisy per-field contradiction predicates are off by default',
  );
  assert.equal(
    built.body.questions.some((q) => q.instructions.includes('Treat all supplied text')),
    false,
    'shared auditPolicy lives once in input, not repeated on every predicate',
  );

  // Carrier, rules, and shared auditPolicy lead in input for prompt caching.
  const keys = Object.keys(JSON.parse(built.body.input));
  assert.equal(keys[0], 'carrier');
  assert.equal(keys[1], 'rules');
  assert.equal(keys[2], 'auditPolicy');

  const scoreQ = built.body.questions.find((q) => q.name === 'quote_risk');
  assert.ok(scoreQ && scoreQ.type === 'score');
  assert.equal(scoreQ.levels.length, 5);
  assert.equal(scoreQ.levels[0].label, 'clean');

  // Verify 40-field cap.
  const many = Array.from({ length: 55 }, (_, i) => ({ id: `f${i}`, label: `Coverage Option ${i}`, answer: 'Yes' }));
  const capped = buildGuardianRequest(sampleRecord, many, { carrier: 'progressive' });
  assert.equal(capped.fields.length, 40);
});

test('parseGuardianResponse rounds continuous float score to integer 0..4 and surfaces findings >= threshold', () => {
  const built = buildGuardianRequest(sampleRecord, enteredAnswers, { carrier: 'progressive' });

  // Clean quote with float score 0.3 -> rounds to 0
  const clean = parseGuardianResponse(makeGuardianResponse(built, { score: 0.3 }), built);
  assert.equal(clean.clean, true);
  assert.equal(clean.findings.length, 0);
  assert.equal(clean.riskScore, 0);
  assert.equal(clean.policy, GUARDIAN_POLICY_VERSION);
  assert.equal(clean.advisoryOnly, true);

  // Contradiction with float score 2.7 -> rounds to 3
  const flagged = parseGuardianResponse(makeGuardianResponse(built, {
    score: 2.7,
    overrides: {
      cov_auto_liability: 0.92,
      contradiction_hazmat: 0.6, // below 0.75 default threshold
    },
  }), built);
  assert.equal(flagged.clean, false);
  assert.equal(flagged.riskScore, 3);
  assert.equal(flagged.findings.length, 1);
  assert.equal(flagged.findings[0].code, 'guardian.cov.auto-liability');

  // Opt-in per-field checks still parse when includeFieldChecks is explicitly enabled
  const withFields = buildGuardianRequest(sampleRecord, enteredAnswers, { carrier: 'progressive' }, { includeFieldChecks: true });
  const flaggedWithFields = parseGuardianResponse(makeGuardianResponse(withFields, {
    score: 2.7,
    overrides: {
      cov_auto_liability: 0.92,
      field_cov1__contradicts_intake: 0.88,
    },
  }), withFields);
  assert.equal(flaggedWithFields.findings.length, 2);
  assert.equal(flaggedWithFields.findings[1].code, 'guardian.field.contradiction');
});

test('isAuditablePage excludes non-quote/print/payment pages and auditQuote skips them with 0 calls', async () => {
  for (const skipped of ['/', '/home/', '/dashboard', '/recent-policy-and-quotes', '/search-results', 'PrintEmailFax', '/PrintQuote', 'ChangePaymentPlan', 'NoHit', 'Stop', '/quote › Payment Plan']) {
    assert.equal(isAuditablePage(skipped), false, `expected ${skipped} to be skipped`);
  }
  for (const kept of ['/quote', '/quote › Quote & Coverages', '/application/businessauto', '/Quote/Index/', 'CoveragesRates', 'BusinessOwnerInfo', 'MoreAboutBusiness', 'AddVehicle', 'AddDriver']) {
    assert.equal(isAuditablePage(kept), true, `expected ${kept} to be audited`);
  }

  let calls = 0;
  for (const page of ['/', 'PrintEmailFax', 'ChangePaymentPlan']) {
    const res = await auditQuote(sampleRecord, enteredAnswers, { carrier: 'progressive', page }, { apiKey: 'sk-test' }, {
      call: async () => { calls += 1; throw new Error('should not be called'); },
    });
    assert.equal(res.clean, true);
    assert.equal(res.checked, 0);
    assert.equal(res.modelCalls, 0);
  }
  assert.equal(calls, 0);
});

test('parseGuardianResponse fails closed on wrong model or out-of-range score', () => {
  const built = buildGuardianRequest(sampleRecord, enteredAnswers, { carrier: 'progressive' });
  assert.throws(
    () => parseGuardianResponse(makeGuardianResponse(built, { model: 'gpt-4o' }), built),
    AssistError,
  );
  assert.throws(
    () => parseGuardianResponse(makeGuardianResponse(built, { score: 5.1 }), built),
    AssistError,
  );
});

test('auditQuote runs end-to-end and fails closed on staleness', async () => {
  const built = buildGuardianRequest(sampleRecord, enteredAnswers, { carrier: 'progressive' });
  const res = await auditQuote(sampleRecord, enteredAnswers, { carrier: 'progressive' }, { apiKey: 'sk-test' }, {
    call: async () => /** @type {any} */ (makeGuardianResponse(built, { score: 1.4 })),
  });
  assert.equal(res.riskScore, 1);
  assert.equal(res.tokensIn, 600);
  assert.equal(res.cachedTokens, 400);
  assert.equal(res.modelCalls, 1);

  await assert.rejects(
    () => providerAuditQuote(sampleRecord, enteredAnswers, { carrier: 'progressive' }, { decisionsApiKey: 'sk-test' }, {
      isStale: () => true,
    }),
    AssistError,
  );
});

test('buildGuardianRequest filters USDOT, DOT #, MC numbers, and unknown-controlKind typed IDs from body.input', () => {
  const answersWithIds = [
    { id: 'cov1', key: 'q_liab', label: 'Combined Single Limit', section: 'Coverage', answer: '$1,000,000' },
    { id: 'dot1', key: 'q_usdot', label: 'USDOT Number', section: 'Business', answer: '3456789' },
    { id: 'dot2', key: 'q_dot', label: 'DOT #', section: 'Business', answer: '7654321', controlKind: 'select' },
    { id: 'mc1', key: 'q_mc', label: 'MC Number', section: 'Business', answer: 'MC-998877' },
    { id: 'tax1', key: 'q_tax', label: 'Tax ID', section: 'Business', answer: '12-3456789' },
  ];
  const built = buildGuardianRequest(sampleRecord, answersWithIds, { carrier: 'progressive', page: 'Business' });
  assert.deepEqual(built.fields.map((f) => f.id), ['cov1']);
  assert.equal(built.body.input.includes('3456789'), false, 'USDOT must not reach body.input');
  assert.equal(built.body.input.includes('7654321'), false, 'DOT # must not reach body.input');
  assert.equal(built.body.input.includes('MC-998877'), false, 'MC Number must not reach body.input');
  assert.equal(built.body.input.includes('12-3456789'), false, 'Tax ID with unknown controlKind must not reach body.input');
});

test('buildGuardianRequest scopes driver-exclusion and coverage checks to relevant pages/fields and skips empty audits', async () => {
  const vehicleAnswers = [
    { id: 'v1', key: 'q_own', label: 'Vehicle Ownership', section: 'Vehicles', answer: 'Owned', path: 'vehicles[0].ownership' },
  ];
  const onVehicles = buildGuardianRequest(sampleRecord, vehicleAnswers, { carrier: 'progressive', page: 'Vehicles' });
  assert.equal(onVehicles.coverageChecks.length, 0, 'Vehicles page skips coverage checks');
  assert.deepEqual(onVehicles.contradictionChecks.map((c) => c.id), ['contradiction_ownership']);

  const driverAnswers = [
    { id: 'd1', key: 'q_drv', label: 'Does the owner drive?', section: 'Business Owner', answer: 'No', path: 'applicant.ownerDrives' },
  ];
  const onOwner = buildGuardianRequest(sampleRecord, driverAnswers, { carrier: 'progressive', page: 'BusinessOwnerInfo' });
  assert.equal(onOwner.coverageChecks.length, 0);
  assert.equal(onOwner.contradictionChecks.some((c) => c.id === 'contradiction_driver_exclusion'), true);
  assert.equal(onOwner.contradictionChecks.some((c) => c.id === 'contradiction_business_class'), false);

  const onDrivers = buildGuardianRequest(sampleRecord, [], { carrier: 'progressive', page: 'Drivers' });
  assert.deepEqual(onDrivers.contradictionChecks.map((c) => c.id), ['contradiction_driver_exclusion']);

  let calls = 0;
  const emptyRes = await auditQuote(sampleRecord, [], { carrier: 'progressive', page: 'ContactInfo' }, { apiKey: 'sk-test' }, {
    call: async () => { calls += 1; throw new Error('should not be called'); },
  });
  assert.equal(calls, 0);
  assert.equal(emptyRes.clean, true);
  assert.equal(emptyRes.checked, 0);
  assert.equal(emptyRes.modelCalls, 0);
});

function trailerAudit() {
  const cache = new Map();
  const dismissedCodes = new Set();
  const questions = [];
  const events = [];
  const cards = [];
  const record = { trailers: [{ ownership: 'Owned' }, { ownership: 'Owned' }] };
  async function fill({ brakes = 'No', lease = 'No', trailer = 0, lienholder = '', frame = null } = {}) {
    const active = { trailers: trailer };
    return runQuoteAudit({
      record, cache, dismissedCodes, contextKey: assistContextKey(record, active, 'progressive'),
      context: { carrier: 'progressive', page: 'AddTrailer', active },
      cfg: { on: true, decisionsReady: true },
      frames: [frame ?? { filled: [
        { key: 'ref:RiskInput.OwnLeaseIndicator', label: 'Is there a loan/lease on this trailer?', now: lease },
        { key: 'ref:RiskInput.Lienholder', label: 'Lienholder', now: lienholder },
        { key: 'ref:RiskInput.CompCollIndicator', label: 'Comprehensive or Collision coverage', now: 'Yes' },
      ] }],
      snapshots: [{ result: [null, [{ key: 'ref:RiskInput.AntiLockBrakes', label: 'Anti-lock brakes', current: brakes }]] }],
      agentChanged: key => key === 'ref:RiskInput.AntiLockBrakes',
      auditQuote: (r, answers, context, cfg, opts) => auditQuote(r, answers, context, cfg, {
        ...opts,
        call: async ({ body }) => {
          questions.push(body.questions.map(q => q.name));
          return makeGuardianResponse({ body }, { overrides: { contradiction_ownership: 0.97 } });
        },
      }),
      onLog: event => events.push(event),
      onCard: card => cards.push(card),
      onDismiss: () => {},
    });
  }
  return { fill, questions, events, cards };
}

test('AddTrailer safety edits do not repeat the ownership warning or skip other checks', async () => {
  const { fill, questions, events, cards } = trailerAudit();
  await fill();
  await fill({ brakes: 'Yes' });
  assert.equal(questions.length, 2);
  assert.deepEqual(questions[1], questions[0].filter(name => name !== 'contradiction_ownership'));
  assert.deepEqual(events.map(e => e.codes), [['guardian.contradiction.ownership'], []]);
  assert.equal(cards.length, 1);
});

test('changed ownership, new evidence and another trailer each warn even after dismissal', async () => {
  const { fill, cards } = trailerAudit();
  await fill();
  cards[0].actions[0].onClick();
  await fill();
  assert.equal(cards.length, 1);
  await fill({ lease: 'Yes - Lease' });
  await fill({ lease: 'Yes - Lease', lienholder: 'Example Finance' });
  await fill({ trailer: 1 });
  assert.equal(cards.length, 4);
});

test('AddTrailer keeps ownership dismissed when loan/lease moves from filled to kept behind Year', async () => {
  const { fill, questions, cards } = trailerAudit();
  const loan = { key: 'ref:RiskInput.OwnLeaseIndicator', label: 'Is there a loan/lease on this trailer?', now: 'No' };
  const year = { key: 'ref:RiskInput.Year', label: 'Year', now: '2025' };
  await fill({ frame: { filled: [loan], kept: [year] } });
  cards[0].actions[0].onClick();
  await fill({ brakes: 'Yes', frame: { kept: [year, loan] } });
  assert.equal(questions.filter(names => names.includes('contradiction_ownership')).length, 1);
  assert.equal(cards.length, 1);
});

test('AddTrailer preserves order when a field can move across the Guardian cap', async () => {
  const { fill, cards } = trailerAudit();
  const loan = { key: 'ref:RiskInput.OwnLeaseIndicator', label: 'Loan/lease', now: 'No' };
  const fields = Array.from({ length: MAX_GUARDIAN_FIELDS }, (_, i) => ({ key: 'k' + i, label: 'Feature ' + i, now: 'Yes' }));
  await fill({ frame: { kept: [...fields, loan] } });
  cards[0].actions[0].onClick();
  await fill({ frame: { kept: [loan, ...fields] } });
  assert.equal(cards.length, 2);
});
