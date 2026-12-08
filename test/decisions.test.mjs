// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { collectItems, AssistError, LEAVE } from '../src/ai/common.js';
import {
  DECISIONS_MODEL,
  DECISIONS_API_URL,
  DECISIONS_POLICY_VERSION,
  DEFAULT_THRESHOLDS,
  MAX_CHOICE_OPTIONS,
  MAX_NOTE_LINES,
  MAX_NAMES,
  NOTE_TRAP_DETECTORS,
  callDecisions,
  isDecisionsProxyUnavailable,
  resetDecisionsProxyState,
  buildDecisionsRequest,
  parseDecisionsResponse,
  suggestWithDecisions,
  buildDecisionsNotesRequest,
  parseDecisionsNotesResponse,
  decisionsNotesWarnings,
  reviewNotesWithDecisions,
  buildDecisionsNameRequest,
  parseDecisionsNameResponse,
  reviewDriverNamesWithDecisions,
  buildDecisionsVerifyRequest,
  parseDecisionsVerifyResponse,
  verifyWithDecisions,
  decisionsPromptHash,
} from '../src/ai/decisions.js';
import { settingsFrom, verifyWithDecisions as verifyViaProvider } from '../src/ai/providers.js';

const baseContext = {
  carrier: 'geico',
  page: 'operations',
  active: { drivers: 0, vehicles: 0 },
  record: {
    applicant: { businessName: 'Acme Hauling LLC', owner1: 'Jane Doe' },
    operations: { hazPlacard: false, whatHaul: 'General freight' },
    drivers: [
      { first: 'Jane', last: 'Doe', licenseNumber: 'SECRET-LIC-123' },
      { first: 'Inactive', last: 'Person', licenseNumber: 'INACTIVE-999' },
    ],
    vehicles: [{ year: '2020', make: 'Freightliner', vin: '1FUJGLDR5CLBP9999' }],
  },
};

const baseItems = collectItems([{
  unknown: [{
    key: 'haz',
    label: 'Hazardous materials requiring placards?',
    controlKind: 'select',
    options: ['Yes', 'No'],
    current: '',
    path: 'operations.hazPlacard',
  }],
}]).items;

/**
 * Build a well-formed Decisions API response for a single-item or multi-item request.
 * @param {ReturnType<typeof buildDecisionsRequest>} built
 * @param {Record<string, any>} [overrides]
 */
function makePageResponse(built, overrides = {}) {
  /** @type {Record<string, any>} */
  const answers = {};
  for (const [id, field] of Object.entries(built.fields)) {
    const firstOpt = Object.keys(field.options)[1] ?? Object.keys(field.options)[0];
    answers[`${id}__pick`] = {
      type: 'choice',
      choice: firstOpt,
      probabilities: { o0: 0.04, o1: 0.94, [LEAVE]: 0.02 },
      confidence: 0.92,
    };
    answers[`${id}__sufficient`] = {
      type: 'noul',
      noul: true,
      probabilities: { true: 0.95, false: 0.05 },
      confidence: 0.95,
    };
    answers[`${id}__conflict`] = {
      type: 'noul',
      noul: false,
      probabilities: { true: 0.03, false: 0.97 },
      confidence: 0.97,
    };
    answers[`${id}__basis`] = {
      type: 'choice',
      choice: 'intake_fact',
      probabilities: { intake_fact: 0.92, tni_standard: 0.04, client_text_only: 0.02, none: 0.02 },
      confidence: 0.92,
    };
    for (const chunk of built.ruleChunks) {
      answers[`${id}${chunk.suffix}`] = {
        type: 'choice',
        choice: 'none',
        probabilities: { none: 0.9 },
        confidence: 0.9,
      };
    }
  }
  Object.assign(answers, overrides);
  return {
    answers,
    usageMetadata: { promptTokenCount: 420, candidatesTokenCount: 0, totalTokenCount: 420, cachedContentTokenCount: 100 },
  };
}

test('src/ai/decisions.js never mentions Luna in string literals', () => {
  const src = readFileSync(new URL('../src/ai/decisions.js', import.meta.url), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');
  const literals = [...code.matchAll(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g)].map((m) => m[0]);
  const bad = literals.filter((s) => /\bLuna\b/i.test(s) && !s.includes('./luna.js'));
  assert.deepEqual(bad, []);
});

test('buildDecisionsRequest creates one redacted shared input and parallel question bundle', () => {
  const ctx = { ...baseContext, pageAnswers: [{ label: 'State', answer: 'TX' }] };
  const built = buildDecisionsRequest(baseItems, ctx);
  assert.equal(built.body.model, DECISIONS_MODEL);
  assert.equal(typeof built.body.input, 'string');
  assert.equal(built.body.input.includes('SECRET-LIC-123'), false);
  assert.equal(built.body.input.includes('INACTIVE-999'), false);
  assert.equal(built.body.input.includes('1FUJGLDR5CLBP9999'), false);
  assert.equal(built.body.input.includes('Jane Doe'), false);

  const parsedInput = JSON.parse(built.body.input);
  assert.equal(parsedInput.carrier, 'geico');
  assert.equal(parsedInput.product, 'commercial-auto');
  assert.deepEqual(parsedInput.pageAnswers, [{ label: 'State', answer: 'TX' }]);
  assert.ok(Array.isArray(parsedInput.rules) && parsedInput.rules.length > 0);

  const q = built.body.questions;
  assert.equal(q.f1__pick.type, 'choice');
  assert.deepEqual(Object.keys(q.f1__pick.criteria), ['o0', 'o1', LEAVE]);
  assert.equal(q.f1__sufficient.type, 'noul');
  assert.equal(q.f1__conflict.type, 'noul');
  assert.equal(q.f1__basis.type, 'choice');
  assert.deepEqual(Object.keys(q.f1__basis.criteria), ['intake_fact', 'tni_standard', 'client_text_only', 'none']);
  assert.equal(q.f1__rule.type, 'choice');
  assert.ok(Object.keys(q.f1__rule.criteria).length <= MAX_CHOICE_OPTIONS);
  assert.ok(Object.hasOwn(q.f1__rule.criteria, 'none'));
});

test('buildDecisionsRequest enforces 255-option cap, batch size, control kind, and never-list', () => {
  assert.throws(() => buildDecisionsRequest([], baseContext), AssistError);
  const thirteen = Array.from({ length: 13 }, (_, i) => ({ ...baseItems[0], id: `f${i + 1}`, key: `k${i + 1}` }));
  assert.throws(() => buildDecisionsRequest(thirteen, baseContext), AssistError);

  const exactMax = [{ ...baseItems[0], options: Array.from({ length: 254 }, (_, i) => `Opt ${i}`) }];
  const built = buildDecisionsRequest(exactMax, baseContext);
  assert.equal(Object.keys(built.body.questions.f1__pick.criteria).length, 255);

  const tooMany = [{ ...baseItems[0], options: Array.from({ length: 255 }, (_, i) => `Opt ${i}`) }];
  assert.throws(() => buildDecisionsRequest(tooMany, baseContext), AssistError);

  assert.throws(() => buildDecisionsRequest([{ ...baseItems[0], controlKind: 'text' }], baseContext), AssistError);
  assert.throws(() => buildDecisionsRequest([{ ...baseItems[0], label: 'Order MVR report?' }], baseContext), AssistError);
  assert.throws(() => buildDecisionsRequest([{ ...baseItems[0], label: 'Driver exclusions?' }], baseContext), AssistError);
  assert.throws(() => buildDecisionsRequest([{ ...baseItems[0], section: 'Billing', label: 'Pay in full?' }], baseContext), AssistError);
  assert.throws(() => buildDecisionsRequest([{ ...baseItems[0], label: 'Non-trucking liability?' }], baseContext), AssistError);
});

test('parseDecisionsResponse populates probabilities, margin, evidence, and autoOk for high-confidence intake fact', () => {
  const built = buildDecisionsRequest(baseItems, baseContext);
  const [s] = parseDecisionsResponse(makePageResponse(built), baseItems, built);
  assert.equal(s.leave, false);
  assert.equal(s.leaveWhy, null);
  assert.equal(s.choice, 'No');
  assert.equal(s.basis, 'intake');
  assert.equal(s.decisionBasis, 'intake_fact');
  assert.equal(s.intakePath, 'operations.hazPlacard');
  assert.equal(s.provider, 'decisions');
  assert.equal(s.model, DECISIONS_MODEL);
  assert.equal(s.policy, DECISIONS_POLICY_VERSION);
  assert.equal(s.probability, 0.94);
  assert.equal(s.confidence, 0.92);
  assert.ok(Math.abs(s.margin - 0.9) < 1e-9);
  assert.equal(s.evidenceProbability, 0.95);
  assert.equal(s.support, true);
  assert.equal(s.autoOk, true);
  assert.ok(s.cited.length === 1);
});

test('parseDecisionsResponse cites TNI rule for tni_standard and fails closed when no rule is cited', () => {
  const built = buildDecisionsRequest(baseItems, baseContext);
  const firstRuleId = built.ruleChunks[0].ids[0];
  const respWithRule = makePageResponse(built, {
    f1__basis: { type: 'choice', choice: 'tni_standard', probabilities: { tni_standard: 0.95, intake_fact: 0.03, client_text_only: 0.01, none: 0.01 }, confidence: 0.95 },
    f1__rule: { type: 'choice', choice: firstRuleId, probabilities: { [firstRuleId]: 0.93, none: 0.07 }, confidence: 0.93 },
  });
  const [ok] = parseDecisionsResponse(respWithRule, baseItems, built);
  assert.equal(ok.leave, false);
  assert.equal(ok.basis, 'tni_rule');
  assert.deepEqual(ok.ruleIds, [firstRuleId]);
  assert.ok(ok.cited.some((c) => c.startsWith('TNI rule:')));
  assert.equal(ok.autoOk, true);

  const respNoRule = makePageResponse(built, {
    f1__basis: { type: 'choice', choice: 'tni_standard', probabilities: { tni_standard: 0.95, none: 0.05 }, confidence: 0.95 },
    f1__rule: { type: 'choice', choice: 'none', probabilities: { none: 0.95 }, confidence: 0.95 },
  });
  const [noRule] = parseDecisionsResponse(respNoRule, baseItems, built);
  assert.equal(noRule.leave, true);
  assert.equal(noRule.leaveWhy, 'noSource');
  assert.equal(noRule.autoOk, false);
});

test('client_text_only basis and client-text intake sources hold back autoOk', () => {
  const built = buildDecisionsRequest(baseItems, baseContext);
  const resp = makePageResponse(built, {
    f1__basis: { type: 'choice', choice: 'client_text_only', probabilities: { client_text_only: 0.9, intake_fact: 0.05, tni_standard: 0.03, none: 0.02 }, confidence: 0.9 },
  });
  const [s] = parseDecisionsResponse(resp, baseItems, built);
  assert.equal(s.leave, false);
  assert.equal(s.choice, 'No');
  assert.equal(s.basis, 'intake');
  assert.equal(s.decisionBasis, 'client_text_only');
  assert.equal(s.autoOk, false);

  // Even if model says intake_fact, a mapped short-text intake field (operations.whatHaul) is held back by restsOnClientText.
  const haulItems = collectItems([{
    unknown: [{ key: 'cargo', label: 'Primary cargo type?', controlKind: 'select', options: ['General Freight', 'Auto'], current: '', path: 'operations.whatHaul' }],
  }]).items;
  const builtHaul = buildDecisionsRequest(haulItems, baseContext);
  const [haulSuggestion] = parseDecisionsResponse(makePageResponse(builtHaul), haulItems, builtHaul);
  assert.equal(haulSuggestion.leave, false);
  assert.equal(haulSuggestion.autoOk, false);
});

test('manualOnly, reviewOnly, neverReason, and unchanged current value block autoOk', () => {
  const built = buildDecisionsRequest(baseItems, baseContext);
  const resp = makePageResponse(built);

  for (const overrides of [
    { manualOnly: true },
    { reviewOnly: true },
    { applyable: false },
    { fieldType: 'numeric' },
    { fieldType: 'date' },
    { label: 'Annual mileage' },
    { current: ' no ' },
  ]) {
    const [s] = parseDecisionsResponse(resp, [{ ...baseItems[0], ...overrides }], built);
    assert.equal(s.autoOk, false, `Expected autoOk=false for ${JSON.stringify(overrides)}`);
  }

  const [restricted] = parseDecisionsResponse(resp, [{ ...baseItems[0], label: 'Driver exclusions?' }], built);
  assert.equal(restricted.leave, true);
  assert.equal(restricted.leaveWhy, 'restricted');
  assert.equal(restricted.autoOk, false);
});

test('intake picks with empty evidenceSources (unmapped or blank intakePath) stay suggestions with autoOk=false', () => {
  const unmappedItems = collectItems([{
    unknown: [{ key: 'unmapped', label: 'Operate in interstate commerce?', controlKind: 'select', options: ['Yes', 'No'], current: '' }],
  }]).items;
  const builtUnmapped = buildDecisionsRequest(unmappedItems, baseContext);
  const [unmapped] = parseDecisionsResponse(makePageResponse(builtUnmapped), unmappedItems, builtUnmapped);
  assert.equal(unmapped.leave, false);
  assert.equal(unmapped.basis, 'intake');
  assert.deepEqual(unmapped.evidenceSources, []);
  assert.equal(unmapped.autoOk, false);

  const blankItems = collectItems([{
    unknown: [{ key: 'sr22', label: 'Needs SR-22 filing?', controlKind: 'select', options: ['Yes', 'No'], current: '', path: 'operations.needSr22' }],
  }]).items;
  const builtBlank = buildDecisionsRequest(blankItems, baseContext);
  const [blank] = parseDecisionsResponse(makePageResponse(builtBlank), blankItems, builtBlank);
  assert.equal(blank.leave, false);
  assert.equal(blank.basis, 'intake');
  assert.deepEqual(blank.evidenceSources, []);
  assert.equal(blank.autoOk, false);
});

test('conflict, insufficient evidence, __leave__, and low confidence/margin gate suggestions fail-closed', () => {
  const built = buildDecisionsRequest(baseItems, baseContext);

  const [conflictBool] = parseDecisionsResponse(makePageResponse(built, {
    f1__conflict: { type: 'noul', noul: true, probabilities: { true: 0.8, false: 0.2 }, confidence: 0.8 },
  }), baseItems, built);
  assert.equal(conflictBool.leave, true);
  assert.equal(conflictBool.leaveWhy, 'conflict');
  assert.equal(conflictBool.support, false);
  assert.equal(conflictBool.autoOk, false);

  const [conflictProb] = parseDecisionsResponse(makePageResponse(built, {
    f1__conflict: { type: 'noul', noul: false, probabilities: { true: 0.45, false: 0.55 }, confidence: 0.55 },
  }), baseItems, built);
  assert.equal(conflictProb.leave, true);
  assert.equal(conflictProb.leaveWhy, 'conflict');

  const [insuff] = parseDecisionsResponse(makePageResponse(built, {
    f1__sufficient: { type: 'noul', noul: false, probabilities: { true: 0.2, false: 0.8 }, confidence: 0.8 },
  }), baseItems, built);
  assert.equal(insuff.leave, true);
  assert.equal(insuff.leaveWhy, 'missing');
  assert.equal(insuff.support, false);

  const [choseLeave] = parseDecisionsResponse(makePageResponse(built, {
    f1__pick: { type: 'choice', choice: LEAVE, probabilities: { o0: 0.05, o1: 0.05, [LEAVE]: 0.9 }, confidence: 0.9 },
  }), baseItems, built);
  assert.equal(choseLeave.leave, true);
  assert.equal(choseLeave.leaveWhy, 'chose');

  const [smallMargin] = parseDecisionsResponse(makePageResponse(built, {
    f1__pick: { type: 'choice', choice: 'o1', probabilities: { o0: 0.45, o1: 0.52, [LEAVE]: 0.03 }, confidence: 0.7 },
  }), baseItems, built);
  assert.equal(smallMargin.leave, true);
  assert.equal(smallMargin.leaveWhy, 'lowConfidence');
  assert.equal(smallMargin.autoOk, false);
});

test('parseDecisionsResponse fails closed on missing or malformed answers', () => {
  const built = buildDecisionsRequest(baseItems, baseContext);
  assert.throws(() => parseDecisionsResponse(null, baseItems, built), AssistError);
  assert.throws(() => parseDecisionsResponse({}, baseItems, built), AssistError);

  const missingKey = makePageResponse(built);
  delete missingKey.answers.f1__conflict;
  assert.throws(() => parseDecisionsResponse(missingKey, baseItems, built), AssistError);

  assert.throws(() => parseDecisionsResponse(makePageResponse(built, {
    f1__pick: { type: 'choice', choice: 'o99', probabilities: { o99: 0.9 }, confidence: 0.9 },
  }), baseItems, built), AssistError);

  assert.throws(() => parseDecisionsResponse(makePageResponse(built, {
    f1__pick: { type: 'choice', choice: 'o1', probabilities: { o1: 1.5 }, confidence: 0.9 },
  }), baseItems, built), AssistError);

  assert.throws(() => parseDecisionsResponse(makePageResponse(built, {
    f1__sufficient: { type: 'choice', choice: 'true', confidence: 0.9 },
  }), baseItems, built), AssistError);
});

test('suggestWithDecisions batches >12 items, aggregates usage, traces calls, and checks staleness', async () => {
  const fourteen = Array.from({ length: 14 }, (_, i) => ({ ...baseItems[0], id: `f${i + 1}`, key: `haz${i + 1}` }));
  /** @type {any[]} */
  const traces = [];
  let calls = 0;

  const res = await suggestWithDecisions(fourteen, baseContext, { apiKey: 'test-key' }, {
    trace: (entry) => traces.push(entry),
    call: async ({ body }) => {
      calls++;
      const ids = Object.keys(body.questions).filter((k) => k.endsWith('__pick')).map((k) => k.slice(0, -6));
      const batchItems = fourteen.filter((x) => ids.includes(x.id));
      const built = buildDecisionsRequest(batchItems, baseContext);
      return makePageResponse(built);
    },
  });

  assert.equal(calls, 2);
  assert.equal(res.suggestions.length, 14);
  assert.equal(res.modelCalls, 2);
  assert.equal(res.tokensIn, 840);
  assert.equal(res.tokensOut, 0);
  assert.equal(res.cachedTokens, 200);
  assert.equal(res.promptHash, await decisionsPromptHash('geico'));
  assert.equal(traces.length, 2);

  let stale = false;
  await assert.rejects(
    () => suggestWithDecisions(baseItems, baseContext, { apiKey: 'test-key' }, {
      isStale: () => stale,
      call: async () => {
        stale = true;
        return makePageResponse(buildDecisionsRequest(baseItems, baseContext));
      },
    }),
    (err) => err instanceof AssistError && /** @type {any} */ (err).usage?.modelCalls === 1 && typeof /** @type {any} */ (err).promptHash === 'string',
  );
});

test('notes review builds parallel noul detectors, parses flags, and emits compatible warnings', async () => {
  const record = {
    applicant: { yearsInBusiness: null },
    coverage: { liability: '$1,000,000', ntl: false, gl: false, hasGl: false },
    claims: { text: 'Need bobtail coverage.\nClient has general liability.\nAdd physical damage.\nIn business for 4 years.' },
  };
  const review = buildDecisionsNotesRequest(record);
  assert.ok(review);
  assert.equal(review.lines.length, 4);
  const input = JSON.parse(review.body.input);
  assert.equal(input.formCoverage.ntl, undefined);
  assert.equal(input.formCoverage.gl, undefined);
  assert.equal(input.formCoverage.hasGl, undefined);
  assert.equal(Object.keys(review.body.questions).length, 4 * (4 + NOTE_TRAP_DETECTORS.length));

  const mockJson = {
    answers: {
      l0__ntl: { type: 'noul', noul: true, probabilities: { true: 0.95, false: 0.05 }, confidence: 0.95 },
      l0__generalLiability: { type: 'noul', noul: false, probabilities: { true: 0.02, false: 0.98 }, confidence: 0.98 },
      l0__coverageChange: { type: 'noul', noul: false, probabilities: { true: 0.04, false: 0.96 }, confidence: 0.96 },
      l0__yearsStated: { type: 'noul', noul: false, probabilities: { true: 0.01, false: 0.99 }, confidence: 0.99 },
      l1__ntl: { type: 'noul', noul: false, probabilities: { true: 0.02, false: 0.98 }, confidence: 0.98 },
      l1__generalLiability: { type: 'noul', noul: true, probabilities: { true: 0.94, false: 0.06 }, confidence: 0.94 },
      l1__coverageChange: { type: 'noul', noul: false, probabilities: { true: 0.05, false: 0.95 }, confidence: 0.95 },
      l1__yearsStated: { type: 'noul', noul: false, probabilities: { true: 0.01, false: 0.99 }, confidence: 0.99 },
      l2__ntl: { type: 'noul', noul: false, probabilities: { true: 0.01, false: 0.99 }, confidence: 0.99 },
      l2__generalLiability: { type: 'noul', noul: false, probabilities: { true: 0.02, false: 0.98 }, confidence: 0.98 },
      l2__coverageChange: { type: 'noul', noul: true, probabilities: { true: 0.91, false: 0.09 }, confidence: 0.91 },
      l2__yearsStated: { type: 'noul', noul: false, probabilities: { true: 0.02, false: 0.98 }, confidence: 0.98 },
      l3__ntl: { type: 'noul', noul: false, probabilities: { true: 0.01, false: 0.99 }, confidence: 0.99 },
      l3__generalLiability: { type: 'noul', noul: false, probabilities: { true: 0.01, false: 0.99 }, confidence: 0.99 },
      l3__coverageChange: { type: 'noul', noul: false, probabilities: { true: 0.02, false: 0.98 }, confidence: 0.98 },
      l3__yearsStated: { type: 'noul', noul: true, probabilities: { true: 0.93, false: 0.07 }, confidence: 0.93 },
    },
    usageMetadata: { promptTokenCount: 250, candidatesTokenCount: 0 },
  };

  const parsed = parseDecisionsNotesResponse(mockJson, review);
  assert.equal(parsed[0].ntl, true);
  assert.equal(parsed[1].generalLiability, true);
  assert.equal(parsed[2].coverageChange, true);
  assert.equal(parsed[3].yearsStated, true);
  assert.equal(parsed[3].businessYears, null);
  assert.equal(parsed[3].businessSince, null);

  const out = await reviewNotesWithDecisions(record, { apiKey: 'k' }, { call: async () => mockJson });
  const codes = out.warnings.map((w) => w.code);
  assert.ok(codes.includes('ai.gl'));
  assert.ok(codes.includes('ai.coverage-change'));
  assert.ok(codes.includes('ai.years-in-business'));
  assert.equal(out.modelCalls, 1);
  assert.equal(out.tokensIn, 250);

  // Truncation cap at MAX_NOTE_LINES (20)
  const manyLines = Array.from({ length: MAX_NOTE_LINES + 5 }, (_, i) => `Coverage note number ${i + 1}`).join('\n');
  const bigReview = buildDecisionsNotesRequest({ claims: { text: manyLines }, coverage: {} });
  assert.ok(bigReview);
  assert.equal(bigReview.lines.length, MAX_NOTE_LINES);
  assert.equal(bigReview.truncated, true);

  // Fail-closed on missing noul answer
  assert.throws(() => parseDecisionsNotesResponse({ answers: {} }, review), AssistError);
});

test('notes review detects all 6 note-trap flags and emits decisionsNotesWarnings', () => {
  const record = {
    coverage: { liability: '$1,000,000' },
    claims: {
      text: [
        'Exclude driver Bob from policy.',
        'Owner does not drive, dispatches only.',
        'Needs UIIA trailer interchange.',
        'Needs MCS-90 filing.',
        'Prior policy cancelled last month.',
        'Truck is leased to ABC Carrier.',
      ].join('\n'),
    },
  };
  const review = buildDecisionsNotesRequest(record);
  assert.ok(review);
  assert.equal(review.lines.length, 6);

  /** @type {Record<string, any>} */
  const answers = {};
  const trapKeys = NOTE_TRAP_DETECTORS.map((t) => t.key);
  for (let i = 0; i < 6; i++) {
    for (const k of ['ntl', 'generalLiability', 'coverageChange', 'yearsStated', ...trapKeys]) {
      const hit = k === trapKeys[i];
      answers[`l${i}__${k}`] = {
        type: 'noul',
        noul: hit,
        probabilities: { true: hit ? 0.91 : 0.05, false: hit ? 0.09 : 0.95 },
        confidence: hit ? 0.91 : 0.95,
      };
    }
  }

  const parsed = parseDecisionsNotesResponse({ answers }, review);
  assert.equal(parsed[0].driverExclusion, true);
  assert.equal(parsed[1].ownerNotDriving, true);
  assert.equal(parsed[2].trailerInterchange, true);
  assert.equal(parsed[3].filingsMentioned, true);
  assert.equal(parsed[4].priorLapse, true);
  assert.equal(parsed[5].ownershipSplit, true);

  const warnings = decisionsNotesWarnings(parsed, review);
  const codes = warnings.map((w) => w.code);
  for (const trap of NOTE_TRAP_DETECTORS) {
    assert.ok(codes.includes(trap.code), `Expected warning code ${trap.code}`);
  }
});

test('driver-name review sends first names only, applies threshold, and emits nameWarnings', async () => {
  const record = {
    applicant: { businessName: 'Secret Biz' },
    drivers: [
      { first: 'Maria', last: 'Garcia', dob: '01/01/1985' },
      { first: 'Jordan', last: 'Smith' },
      { first: 'Alex', last: 'Lee', gender: 'MALE' }, // skipped: gender already set
      { first: 'Smith, Jane', last: 'Smith' }, // skipped: may hold surname
    ],
  };
  const review = buildDecisionsNameRequest(record);
  assert.ok(review);
  assert.deepEqual(review.ids, ['d0', 'd1']);
  assert.equal(review.body.input.includes('Garcia'), false);
  assert.equal(review.body.input.includes('Secret Biz'), false);
  assert.equal(review.body.input.includes('01/01/1985'), false);

  const mockJson = {
    answers: {
      d0: { type: 'choice', choice: 'likely_female', probabilities: { likely_female: 0.92, likely_male: 0.03, unclear: 0.05 }, confidence: 0.92 },
      d1: { type: 'choice', choice: 'likely_female', probabilities: { likely_female: 0.62, likely_male: 0.28, unclear: 0.1 }, confidence: 0.62 },
    },
    usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 0 },
  };

  // Default threshold 0.85: d0 passes (0.92), d1 downgraded to unclear (0.62 < 0.85).
  assert.equal(DEFAULT_THRESHOLDS.nameProb, 0.85);
  const parsed = parseDecisionsNameResponse(mockJson, review);
  assert.equal(parsed[0].guess, 'likely_female');
  assert.equal(parsed[1].guess, 'unclear');
  assert.equal(parsed[1].rawChoice, 'likely_female');

  const out = await reviewDriverNamesWithDecisions(record, { apiKey: 'k' }, { call: async () => mockJson });
  assert.equal(out.warnings.length, 1);
  assert.equal(out.warnings[0].code, 'ai.driver-gender');
  assert.equal(out.warnings[0].path, 'drivers[0].gender');

  // Lower threshold allows d1 too.
  const lowThresh = parseDecisionsNameResponse(mockJson, review, { threshold: 0.5 });
  assert.equal(lowThresh[1].guess, 'likely_female');

  // Caps at MAX_NAMES (20)
  const manyDrivers = Array.from({ length: MAX_NAMES + 5 }, (_, i) => ({ first: `Name${String.fromCharCode(65 + (i % 26))}`, last: 'Driver' }));
  const capReview = buildDecisionsNameRequest({ drivers: manyDrivers });
  assert.ok(capReview);
  assert.equal(capReview.ids.length, MAX_NAMES);

  // Fail-closed on malformed answer
  assert.throws(() => parseDecisionsNameResponse({ answers: { d0: { type: 'choice', choice: 'female', confidence: 0.9 } } }, review), AssistError);
});

test('callDecisions supports direct x-goog-api-key, proxy Bearer, retries on 429/5xx, and safe errors', async () => {
  const sampleBody = { model: DECISIONS_MODEL, input: '{}', questions: {} };

  await assert.rejects(() => callDecisions({ body: sampleBody }), AssistError);

  // Direct API key uses x-goog-api-key header and DECISIONS_API_URL
  /** @type {any[]} */
  const seen = [];
  const okRes = await callDecisions({
    apiKey: 'secret-gemini-key',
    body: sampleBody,
    fetchImpl: /** @type {any} */ (async (url, init) => {
      seen.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ answers: {} }) };
    }),
  });
  assert.deepEqual(okRes, { answers: {} });
  assert.equal(seen[0].url, DECISIONS_API_URL);
  assert.equal(seen[0].init.headers['x-goog-api-key'], 'secret-gemini-key');
  assert.equal(seen[0].init.headers.authorization, undefined);

  // Proxy uses proxy.url and Bearer token
  const proxySeen = [];
  await callDecisions({
    proxy: { url: 'https://proxy.example/v1/decisions', token: 'upload-tok' },
    body: sampleBody,
    fetchImpl: /** @type {any} */ (async (url, init) => {
      proxySeen.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ answers: {} }) };
    }),
  });
  assert.equal(proxySeen[0].url, 'https://proxy.example/v1/decisions');
  assert.equal(proxySeen[0].init.headers.authorization, 'Bearer upload-tok');
  assert.equal(proxySeen[0].init.headers['x-goog-api-key'], undefined);

  // Retries on 429 and 503 then succeeds
  let attempts = 0;
  /** @type {number[]} */
  const sleeps = [];
  await callDecisions({
    apiKey: 'secret-gemini-key',
    body: sampleBody,
    sleep: async (ms) => { sleeps.push(ms); },
    fetchImpl: /** @type {any} */ (async () => {
      attempts++;
      if (attempts === 1) return { ok: false, status: 429, headers: new Headers({ 'retry-after': '1' }) };
      if (attempts === 2) return { ok: false, status: 503, headers: new Headers() };
      return { ok: true, status: 200, json: async () => ({ answers: {} }) };
    }),
  });
  assert.equal(attempts, 3);
  assert.deepEqual(sleeps, [1000, 1000]);

  // Never echoes error bodies or keys
  await assert.rejects(
    () => callDecisions({
      apiKey: 'secret-gemini-key',
      body: sampleBody,
      fetchImpl: /** @type {any} */ (async () => ({
        ok: false,
        status: 401,
        text: async () => 'echo secret-gemini-key',
      })),
    }),
    (err) => err instanceof AssistError && !err.message.includes('secret-gemini-key') && !/\bLuna\b/i.test(err.message),
  );

  // Timeout aborts cleanly
  await assert.rejects(
    () => callDecisions({
      apiKey: 'secret-gemini-key',
      body: sampleBody,
      timeoutMs: 15,
      fetchImpl: /** @type {any} */ ((_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      })),
    }),
    (err) => err instanceof AssistError && /too long/i.test(err.message),
  );
});

test('proxy 501 sets err.status and disables decisionsReady for that proxy URL for the session', async () => {
  resetDecisionsProxyState();
  const sampleBody = { model: DECISIONS_MODEL, input: '{}', questions: {} };
  const server = { serverUrl: 'https://unconfigured.example', serverToken: 'tok' };
  const otherServer = { serverUrl: 'https://configured.example', serverToken: 'tok' };
  const proxyUrl = 'https://unconfigured.example/v1/decisions';

  try {
    assert.equal(settingsFrom({}, server).decisionsReady, true);
    assert.equal(isDecisionsProxyUnavailable(proxyUrl), false);

    await assert.rejects(
      () => callDecisions({
        proxy: { url: proxyUrl, token: 'tok' },
        body: sampleBody,
        fetchImpl: /** @type {any} */ (async () => ({ ok: false, status: 501 })),
      }),
      (err) => err instanceof AssistError && /** @type {any} */ (err).status === 501,
    );

    assert.equal(isDecisionsProxyUnavailable(proxyUrl), true);
    assert.equal(settingsFrom({}, server).decisionsReady, false);
    assert.equal(settingsFrom({}, server).decisionsProxy, null);
    // Direct geminiKey still works even if the proxy returned 501
    assert.equal(settingsFrom({ geminiKey: 'direct-key' }, server).decisionsReady, true);
    // A different server URL is unaffected
    assert.equal(settingsFrom({}, otherServer).decisionsReady, true);
  } finally {
    resetDecisionsProxyState();
  }
  assert.equal(settingsFrom({}, server).decisionsReady, true);
});

test('verifyWithDecisions runs independent cross-model noul gates and demotes autoOk on failure', async () => {
  const proposed = [
    { ...baseItems[0], id: 'f1', choice: 'No', leave: false, verified: true, autoOk: true, basis: 'intake' },
    { ...baseItems[0], id: 'f2', key: 'haz2', choice: 'Yes', leave: false, verified: true, autoOk: true, basis: 'intake' },
    { ...baseItems[0], id: 'f3', key: 'haz3', choice: null, leave: true, verified: false, autoOk: false, basis: 'none' },
  ];
  const built = buildDecisionsVerifyRequest(proposed, baseContext);
  assert.ok(built);
  assert.equal(built.targets.length, 2);
  assert.equal(built.body.questions.f1__supported.type, 'noul');
  assert.equal(built.body.questions.f1__conflicts_with_notes.type, 'noul');
  assert.equal(built.body.questions.f1__is_unsupported_client_fact.type, 'noul');

  const mockJson = {
    answers: {
      f1__supported: { type: 'noul', noul: true, probabilities: { true: 0.94, false: 0.06 }, confidence: 0.94 },
      f1__conflicts_with_notes: { type: 'noul', noul: false, probabilities: { true: 0.02, false: 0.98 }, confidence: 0.98 },
      f1__is_unsupported_client_fact: { type: 'noul', noul: false, probabilities: { true: 0.03, false: 0.97 }, confidence: 0.97 },
      f2__supported: { type: 'noul', noul: true, probabilities: { true: 0.85, false: 0.15 }, confidence: 0.85 },
      f2__conflicts_with_notes: { type: 'noul', noul: true, probabilities: { true: 0.82, false: 0.18 }, confidence: 0.82 },
      f2__is_unsupported_client_fact: { type: 'noul', noul: false, probabilities: { true: 0.05, false: 0.95 }, confidence: 0.95 },
    },
    usageMetadata: { promptTokenCount: 280, candidatesTokenCount: 0 },
  };

  const parsed = parseDecisionsVerifyResponse(mockJson, proposed, built);
  assert.equal(parsed[0].autoOk, true);
  assert.equal(parsed[0].crossModelVerified, true);
  assert.equal(parsed[1].autoOk, false);
  assert.equal(parsed[1].verified, false);
  assert.equal(parsed[1].crossModelVerified, false);
  assert.match(parsed[1].crossModelNote, /conflict/i);
  assert.equal(parsed[2].leave, true);

  const res = await verifyWithDecisions(proposed, baseContext, { apiKey: 'k' }, { call: async () => mockJson });
  assert.equal(res.verifiedCount, 1);
  assert.equal(res.demotedCount, 1);
  assert.equal(res.modelCalls, 1);
  assert.equal(res.tokensIn, 280);

  // Provider wrapper isolates lunaKey
  const via = await verifyViaProvider(proposed, baseContext, settingsFrom({ geminiKey: 'gk' }), { call: async () => mockJson });
  assert.equal(via.verifiedCount, 1);

  // Fail-closed on malformed verification response
  assert.throws(() => parseDecisionsVerifyResponse({ answers: {} }, proposed, built), AssistError);
});
