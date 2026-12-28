// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DECISIONS_MODEL,
  DECISIONS_API_URL,
  DECISIONS_POLICY_VERSION,
  MAX_QUESTIONS,
  MAX_CHOICE_OPTIONS,
  MAX_REQUEST_CHARS,
  DEFAULT_THRESHOLDS,
  NOTE_TRAP_DETECTORS,
  isDecisionsProxyUnavailable,
  resetDecisionsProxyState,
  callDecisions,
  decisionsPromptHash,
  buildDecisionsRequest,
  parseDecisionsResponse,
  suggestWithDecisions,
  buildDecisionsVerifyRequest,
  parseDecisionsVerifyResponse,
  verifyWithDecisions,
  buildDecisionsNotesRequest,
  parseDecisionsNotesResponse,
  decisionsNotesWarnings,
  reviewNotesWithDecisions,
  buildDecisionsNameRequest,
  parseDecisionsNameResponse,
  reviewDriverNamesWithDecisions,
  RequestTooLarge,
} from '../src/ai/decisions.js';
import {
  settingsFrom,
  suggestWithDecisions as providerSuggestWithDecisions,
  verifyWithDecisions as providerVerifyWithDecisions,
  reviewNotesWithDecisions as providerReviewNotesWithDecisions,
  reviewDriverNamesWithDecisions as providerReviewDriverNamesWithDecisions,
} from '../src/ai/providers.js';
import { AssistError, LEAVE } from '../src/ai/common.js';

const sampleRecord = {
  applicant: { name: 'Alpha Freight LLC', owner1: 'Jane Doe', yearsInBusiness: 4 },
  garaging: { street: '123 Main St', city: 'Springfield', state: 'IL', zip: '62704' },
  operations: { businessClass: 'For-Hire General Freight', whatHaul: 'Dry van palletized goods', hazmat: false, radiusMiles: 300 },
  coverage: { liability: '1000000', cargo: '100000', ntl: false, gl: false },
  drivers: [{ first: 'Jane', last: 'Doe', cdl: true, gender: '' }],
  vehicles: [{ year: '2022', make: 'Freightliner', type: 'Tractor' }],
  claims: { text: '' },
  notes: { text: '' },
};

const sampleItem = {
  id: 'f1',
  key: 'q_hazmat',
  label: 'Does the business haul hazardous materials?',
  section: 'Operations',
  controlKind: 'radio',
  options: ['Yes', 'No'],
  applyable: true,
  rulePath: 'operations.hazmat',
  current: null,
};

/**
 * Helper to build a valid OpenAI Decisions API response for a page review batch.
 * @param {string} id
 * @param {Record<string, any>} [overrides]
 */
function makePageResponse(id = 'f1', overrides = {}) {
  const answers = [
    {
      type: 'choice',
      name: `${id}__pick`,
      choice: overrides.pick ?? 'o1',
      probabilities: overrides.pickProbs ?? [
        { value: 'o1', probability: 0.96 },
        { value: 'o0', probability: 0.03 },
        { value: LEAVE, probability: 0.01 },
      ],
      confidence: overrides.pickConf ?? 0.96,
    },
    {
      type: 'predicate',
      name: `${id}__sufficient`,
      probability: overrides.sufficientProb ?? 0.95,
    },
    {
      type: 'predicate',
      name: `${id}__conflict`,
      probability: overrides.conflictProb ?? 0.05,
    },
    {
      type: 'choice',
      name: `${id}__basis`,
      choice: overrides.basis ?? 'intake_fact',
      probabilities: [
        { value: 'intake_fact', probability: 0.94 },
        { value: 'tni_standard', probability: 0.03 },
        { value: 'client_text_only', probability: 0.02 },
        { value: 'none', probability: 0.01 },
      ],
      confidence: 0.94,
    },
    {
      type: 'choice',
      name: `${id}__rule`,
      choice: overrides.rule ?? 'none',
      probabilities: [
        { value: overrides.rule ?? 'none', probability: 0.92 },
      ],
      confidence: 0.92,
    },
  ];
  return {
    model: overrides.model ?? DECISIONS_MODEL,
    answers,
    usage: {
      input_tokens: 420,
      input_tokens_details: { cached_tokens: 300, cache_write_tokens: 20 },
      output_tokens: 18,
      output_tokens_details: { reasoning_tokens: 4 },
      total_tokens: 438,
    },
  };
}

test('constants match OpenAI Decisions API live-verified contract', () => {
  assert.equal(DECISIONS_MODEL, 'gpt-6-luna');
  assert.equal(DECISIONS_API_URL, 'https://api.openai.com/v1/decisions');
  assert.equal(DECISIONS_POLICY_VERSION, 'openai-decisions-v1');
  assert.equal(MAX_QUESTIONS, 400);
  assert.equal(MAX_CHOICE_OPTIONS, 255);
  assert.equal(DEFAULT_THRESHOLDS.pickProb, 0.85);
  assert.equal(DEFAULT_THRESHOLDS.confidence, 0.85);
  assert.equal(DEFAULT_THRESHOLDS.sufficientProb, 0.85);
  assert.equal(DEFAULT_THRESHOLDS.noteYearsStatedProb, 0.75);
  assert.equal(DEFAULT_THRESHOLDS.nameProb, 0.85);
  assert.equal(NOTE_TRAP_DETECTORS.length, 6);
});

test('buildDecisionsRequest emits OpenAI Decisions wire shape without store and with carrier+rules first', () => {
  const built = buildDecisionsRequest([sampleItem], {
    carrier: 'progressive',
    page: 'Operations',
    record: sampleRecord,
    active: { drivers: 0, vehicles: 0 },
  });

  assert.equal(built.body.model, 'gpt-6-luna');
  assert.equal('store' in built.body, false, 'OpenAI /v1/decisions rejects store field');
  assert.ok(Array.isArray(built.body.questions), 'questions must be an array');
  assert.ok(built.body.questions.length >= 4 && built.body.questions.length <= MAX_QUESTIONS);

  // Carrier and rules must be first keys in input for automatic prompt caching.
  const keys = Object.keys(JSON.parse(built.body.input));
  assert.equal(keys[0], 'carrier');
  assert.equal(keys[1], 'rules');

  // Verify question types and shapes.
  const pickQ = built.body.questions.find((q) => q.name === 'f1__pick');
  assert.ok(pickQ && pickQ.type === 'choice');
  assert.ok(Array.isArray(pickQ.choices));
  assert.deepEqual(pickQ.choices.map((c) => c.value), ['o0', 'o1', LEAVE]);

  const suffQ = built.body.questions.find((q) => q.name === 'f1__sufficient');
  assert.ok(suffQ && suffQ.type === 'predicate');
  assert.equal('criteria' in suffQ, false);

  const confQ = built.body.questions.find((q) => q.name === 'f1__conflict');
  assert.ok(confQ && confQ.type === 'predicate');

  const basisQ = built.body.questions.find((q) => q.name === 'f1__basis');
  assert.ok(basisQ && basisQ.type === 'choice');
  assert.deepEqual(basisQ.choices.map((c) => c.value), ['intake_fact', 'tni_standard', 'client_text_only', 'none']);
});

test('buildDecisionsRequest rejects restricted fields and batches > 12', () => {
  assert.throws(
    () => buildDecisionsRequest([], { carrier: 'progressive', record: sampleRecord }),
    AssistError,
  );
  const restricted = { ...sampleItem, label: 'Order MVR report now?' };
  assert.throws(
    () => buildDecisionsRequest([restricted], { carrier: 'progressive', record: sampleRecord }),
    AssistError,
  );
  const tooMany = Array.from({ length: 13 }, (_, i) => ({ ...sampleItem, id: `f${i + 1}` }));
  assert.throws(
    () => buildDecisionsRequest(tooMany, { carrier: 'progressive', record: sampleRecord }),
    AssistError,
  );
});

test('parseDecisionsResponse accepts gpt-6-luna and dated snapshots, fails closed on other models', () => {
  const built = buildDecisionsRequest([sampleItem], {
    carrier: 'progressive',
    page: 'Operations',
    record: sampleRecord,
  });

  const ok = parseDecisionsResponse(makePageResponse('f1'), [sampleItem], built);
  assert.equal(ok.length, 1);
  assert.equal(ok[0].choice, 'No');
  assert.equal(ok[0].leave, false);
  assert.equal(ok[0].autoOk, true);
  assert.equal(ok[0].policy, DECISIONS_POLICY_VERSION);
  assert.equal(ok[0].model, 'gpt-6-luna');

  const dated = parseDecisionsResponse(makePageResponse('f1', { model: 'gpt-6-luna-2026-10-01' }), [sampleItem], built);
  assert.equal(dated[0].choice, 'No');
  assert.equal(dated[0].model, 'gpt-6-luna-2026-10-01');

  assert.throws(
    () => parseDecisionsResponse(makePageResponse('f1', { model: 'gpt-4o' }), [sampleItem], built),
    AssistError,
  );
  assert.throws(
    () => parseDecisionsResponse(makePageResponse('f1', { model: '' }), [sampleItem], built),
    AssistError,
  );
});

test('parseDecisionsResponse enforces sufficiency, conflict, margin, and client_text_only safety gates', () => {
  const built = buildDecisionsRequest([sampleItem], {
    carrier: 'progressive',
    page: 'Operations',
    record: sampleRecord,
  });

  // High conflict -> leave
  const conflicted = parseDecisionsResponse(makePageResponse('f1', { conflictProb: 0.45 }), [sampleItem], built);
  assert.equal(conflicted[0].leave, true);
  assert.equal(conflicted[0].leaveWhy, 'conflict');
  assert.equal(conflicted[0].autoOk, false);

  // Insufficient evidence -> leave
  const insuff = parseDecisionsResponse(makePageResponse('f1', { sufficientProb: 0.7 }), [sampleItem], built);
  assert.equal(insuff[0].leave, true);
  assert.equal(insuff[0].leaveWhy, 'missing');

  // Low margin -> leave
  const narrow = parseDecisionsResponse(makePageResponse('f1', {
    pickProbs: [
      { value: 'o1', probability: 0.52 },
      { value: 'o0', probability: 0.46 },
      { value: LEAVE, probability: 0.02 },
    ],
    pickConf: 0.88,
  }), [sampleItem], built);
  assert.equal(narrow[0].leave, true);
  assert.equal(narrow[0].leaveWhy, 'lowConfidence');

  // client_text_only -> never autoOk
  const clientText = parseDecisionsResponse(makePageResponse('f1', { basis: 'client_text_only' }), [sampleItem], built);
  assert.equal(clientText[0].leave, false);
  assert.equal(clientText[0].autoOk, false);
  assert.equal(clientText[0].decisionBasis, 'client_text_only');
});

test('callDecisions sends Bearer auth, rejects unexpected model, tracks 501/404 unavailable proxy', async () => {
  resetDecisionsProxyState();
  let seenUrl = '';
  /** @type {Record<string, string>} */
  let seenHeaders = {};
  const fakeBody = { model: DECISIONS_MODEL, input: '{}', questions: [] };

  const json = await callDecisions({
    apiKey: 'sk-test-key',
    body: fakeBody,
    fetchImpl: /** @type {any} */ (async (url, init) => {
      seenUrl = String(url);
      seenHeaders = /** @type {Record<string, string>} */ (init.headers);
      return {
        ok: true,
        status: 200,
        json: async () => ({ model: 'gpt-6-luna-2026-11-01', answers: [], usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 } }),
      };
    }),
  });
  assert.equal(seenUrl, DECISIONS_API_URL);
  assert.equal(seenHeaders.authorization, 'Bearer sk-test-key');
  assert.equal(json.model, 'gpt-6-luna-2026-11-01');

  // Unexpected model fails closed
  await assert.rejects(
    () => callDecisions({
      apiKey: 'sk-test-key',
      body: fakeBody,
      fetchImpl: /** @type {any} */ (async () => ({
        ok: true,
        status: 200,
        json: async () => ({ model: 'gpt-5-mini', answers: [] }),
      })),
    }),
    AssistError,
  );

  // Proxy 501 marks proxy unavailable and attaches err.status
  const proxyUrl = 'https://usage.tni.example/v1/decisions';
  assert.equal(isDecisionsProxyUnavailable(proxyUrl), false);
  await assert.rejects(
    () => callDecisions({
      proxy: { url: proxyUrl, token: 'rater-tok' },
      body: fakeBody,
      fetchImpl: /** @type {any} */ (async () => ({ ok: false, status: 501 })),
    }),
    (err) => err instanceof AssistError && /** @type {any} */ (err).status === 501,
  );
  assert.equal(isDecisionsProxyUnavailable(proxyUrl), true);
  resetDecisionsProxyState();
  assert.equal(isDecisionsProxyUnavailable(proxyUrl), false);
});

test('suggestWithDecisions aggregates usage including cached/cache_write/reasoning tokens and promptHash', async () => {
  const hash = await decisionsPromptHash('progressive');
  assert.match(hash, /^[0-9a-f]{12}$/);

  const res = await suggestWithDecisions([sampleItem], {
    carrier: 'progressive',
    page: 'Operations',
    record: sampleRecord,
  }, { apiKey: 'sk-test' }, {
    call: async () => /** @type {any} */ (makePageResponse('f1')),
  });

  assert.equal(res.suggestions.length, 1);
  assert.equal(res.promptHash, hash);
  assert.equal(res.tokensIn, 420);
  assert.equal(res.tokensOut, 18);
  assert.equal(res.cachedTokens, 300);
  assert.equal(res.cacheWriteTokens, 20);
  assert.equal(res.reasoningTokens, 4);
  assert.equal(res.modelCalls, 1);
});

test('with a capture, each Decisions group says what it saw and picked, in Luna’s shape, and a failing capture stops nothing', async () => {
  const context = { carrier: 'progressive', page: 'Operations', record: sampleRecord };
  const hash = await decisionsPromptHash('progressive');
  /** @type {any[]} */
  const seen = [];
  const second = { ...sampleItem, id: 'f2', key: 'q_team', label: 'Does the business run team drivers?' };
  const both = { ...makePageResponse('f1'), answers: [...makePageResponse('f1').answers, ...makePageResponse('f2', { pickConf: 0.4, pickProbs: [{ value: 'o0', probability: 0.4 }, { value: 'o1', probability: 0.35 }] , pick: 'o0' }).answers] };
  const res = await suggestWithDecisions([sampleItem, second], context, { apiKey: 'sk-test' }, { call: async () => /** @type {any} */ (both), capture: (x) => seen.push(x) });
  assert.equal(res.suggestions.length, 2);
  assert.equal(seen.length, 1);
  const [group] = seen;
  assert.deepEqual([group.engine, group.policy, group.model, group.promptHash, group.error], ['decisions', DECISIONS_POLICY_VERSION, DECISIONS_MODEL, hash, null]);
  assert.deepEqual(group.refs, { f1: { q: null, key: 'q_hazmat' }, f2: { q: null, key: 'q_team' } });
  assert.deepEqual(group.request.fields.f1.options, { o0: 'Yes', o1: 'No' });
  assert.equal(group.request.fields.f2.label, 'Does the business run team drivers?');
  // The rulebook's own rules by id only; the intake as the call sent it.
  assert.ok(group.request.state.rules.length > 0);
  assert.ok(group.request.state.rules.every((/** @type {any} */ r) => Object.keys(r).join() === 'id'));
  assert.equal(group.request.state.intake.operations.hazmat, false);
  assert.equal(group.answer.decisions.f1.option, 'o1');
  assert.equal(group.answer.decisions.f1.sufficient, 0.95);
  assert.equal(group.answer.decisions.f2.option, 'o0');
  // Its own thresholds let the confident pick through and not the doubtful one.
  assert.deepEqual(group.check.decisions, { f1: { supported: true, gap: '' }, f2: { supported: false, gap: 'lowConfidence' } });

  // A failed call is logged with its error; a capture that throws changes nothing.
  seen.length = 0;
  await assert.rejects(() => suggestWithDecisions([sampleItem], context, { apiKey: 'sk-test' }, { call: async () => { throw new AssistError('The AI assistant took too long. Nothing was applied.'); }, capture: (x) => seen.push(x) }));
  assert.deepEqual([seen.length, seen[0].answer, seen[0].check, seen[0].error], [1, null, null, 'The AI assistant took too long. Nothing was applied.']);
  const kept = await suggestWithDecisions([sampleItem], context, { apiKey: 'sk-test' }, { call: async () => /** @type {any} */ (makePageResponse('f1')), capture: () => { throw new Error('log broke'); } });
  assert.equal(kept.suggestions[0].choice, 'No');
});

test('verifyWithDecisions passes clean picks and demotes conflicted/unsupported picks', async () => {
  const suggestions = [{ ...sampleItem, choice: 'No', leave: false, autoOk: true, verified: true }];
  const built = buildDecisionsVerifyRequest(suggestions, { carrier: 'progressive', record: sampleRecord });
  assert.ok(built);
  assert.equal(built.body.questions.length, 3);
  assert.equal(Object.keys(JSON.parse(built.body.input))[0], 'carrier');
  assert.equal(Object.keys(JSON.parse(built.body.input))[1], 'rules');

  const okRes = await verifyWithDecisions(suggestions, { carrier: 'progressive', record: sampleRecord }, { apiKey: 'sk-test' }, {
    call: async () => /** @type {any} */ ({
      model: DECISIONS_MODEL,
      answers: [
        { type: 'predicate', name: 'f1__supported', probability: 0.95 },
        { type: 'predicate', name: 'f1__conflicts_with_notes', probability: 0.05 },
        { type: 'predicate', name: 'f1__is_unsupported_client_fact', probability: 0.03 },
      ],
      usage: { input_tokens: 100, output_tokens: 5, total_tokens: 105 },
    }),
  });
  assert.equal(okRes.verifiedCount, 1);
  assert.equal(okRes.demotedCount, 0);
  assert.equal(okRes.suggestions[0].autoOk, true);

  const conflictRes = parseDecisionsVerifyResponse({
    model: DECISIONS_MODEL,
    answers: [
      { type: 'predicate', name: 'f1__supported', probability: 0.9 },
      { type: 'predicate', name: 'f1__conflicts_with_notes', probability: 0.8 },
      { type: 'predicate', name: 'f1__is_unsupported_client_fact', probability: 0.05 },
    ],
  }, suggestions, built);
  assert.equal(conflictRes[0].autoOk, false);
  assert.equal(conflictRes[0].verified, false);
  assert.equal(conflictRes[0].crossModelVerified, false);
});

test('notes triage builds one request, detects traps and core flags, and emits warnings', async () => {
  const rec = {
    ...sampleRecord,
    applicant: { ...sampleRecord.applicant, yearsInBusiness: null },
    claims: { text: 'Need bobtail coverage and exclude driver Bob Smith.' },
  };
  const built = buildDecisionsNotesRequest(rec);
  assert.ok(built);
  assert.equal(built.body.questions.length, 4 + NOTE_TRAP_DETECTORS.length);
  const time = built.body.questions.filter((q) => q.type === 'choice');
  assert.equal(time.length, 1);
  assert.equal(time[0].name, 'l0__businessTime');
  assert.deepEqual(time[0].choices.map(option => option.value), ['none', 'single', 'range', 'multiple', 'unclear']);
  assert.ok(built.body.input.includes('Need bobtail coverage and exclude driver Bob Smith.'));
  assert.equal(
    built.body.questions.some((q) => q.instructions.includes('Need bobtail coverage')),
    false,
    'note lines must live once in input.claimsBox, not repeated across every predicate instruction',
  );

  const answers = [
    { type: 'predicate', name: 'l0__ntl', probability: 0.93 },
    { type: 'predicate', name: 'l0__generalLiability', probability: 0.02 },
    { type: 'predicate', name: 'l0__coverageChange', probability: 0.05 },
    { type: 'choice', name: 'l0__businessTime', choice: 'none', confidence: 0.99 },
    { type: 'predicate', name: 'l0__driverExclusion', probability: 0.91 },
    { type: 'predicate', name: 'l0__ownerNotDriving', probability: 0.02 },
    { type: 'predicate', name: 'l0__trailerInterchange', probability: 0.01 },
    { type: 'predicate', name: 'l0__filingsMentioned', probability: 0.01 },
    { type: 'predicate', name: 'l0__priorLapse', probability: 0.02 },
    { type: 'predicate', name: 'l0__ownershipSplit', probability: 0.01 },
  ];

  const parsed = parseDecisionsNotesResponse({ model: DECISIONS_MODEL, answers }, built);
  assert.equal(parsed[0].ntl, true);
  assert.equal(parsed[0].driverExclusion, true);
  assert.equal(parsed[0].generalLiability, false);
  assert.equal(parsed[0].yearsStated, false);
  const malformed = answers.map(a => a.type === 'choice' ? { ...a, choice: '6' } : a);
  assert.throws(() => parseDecisionsNotesResponse({ model: DECISIONS_MODEL, answers: malformed }, built), AssistError);

  const warnings = decisionsNotesWarnings(parsed, built);
  assert.ok(warnings.some((w) => w.code === 'ai.driver-exclusion'));

  const endToEnd = await reviewNotesWithDecisions(rec, { apiKey: 'sk-test' }, {
    call: async () => /** @type {any} */ ({
      model: DECISIONS_MODEL,
      answers,
      usage: { input_tokens: 90, output_tokens: 10, total_tokens: 100 },
    }),
  });
  assert.equal(endToEnd.lines, 1);
  assert.ok(endToEnd.warnings.some((w) => w.code === 'ai.driver-exclusion'));
});

test('only a confident, complete match quiets a business-time check, without sending the intake age or writing it', async () => {
  const record = { applicant: { yearsInBusiness: 4 }, claims: { text: 'Acme in business for 4 years' } };
  const original = structuredClone(record);
  /** @type {[string, number, number, number][]} */
  const cases = [
    ['single', 0.99, 0.99, 0], ['single', 0.4, 0.99, 1], ['single', 0.99, 0.4, 1],
    ['unclear', 0.99, 0.99, 1], ['multiple', 0.99, 0.99, 1], ['range', 0.99, 0.99, 1],
  ];
  for (const [choice, confidence, probability, expected] of cases) {
    const result = await reviewNotesWithDecisions(record, {}, {
      redact: line => line.replace('Acme', '[client]'),
      call: async ({ body }) => {
        assert.doesNotMatch(JSON.stringify(body), /Acme|yearsInBusiness|intakeYears/);
        return { model: DECISIONS_MODEL, answers: body.questions.map(({ type, name }) => {
          if (type === 'choice') return { type, name, choice, confidence, probabilities: [{ value: choice, probability }] };
          assert.equal(type, 'predicate');
          return { type, name, probability: 0.01 };
        }) };
      },
    });
    assert.equal(result.flagged, expected);
    assert.equal(result.warnings.length, expected);
    assert.doesNotMatch(JSON.stringify(result), /Acme/);
    assert.deepEqual(record, original);
  }
});

test('driver first-name review sends only first names and enforces nameProb threshold', async () => {
  const rec = {
    drivers: [
      { first: 'Maria', last: 'Lopez', gender: '' },
      { first: 'Alex', last: 'Kim', gender: '' },
    ],
  };
  const built = buildDecisionsNameRequest(rec);
  assert.ok(built);
  assert.equal(built.body.input.includes('Lopez'), false, 'surname must never be sent');
  assert.equal(built.body.questions.length, 2);

  const parsed = parseDecisionsNameResponse({
    model: DECISIONS_MODEL,
    answers: [
      {
        type: 'choice',
        name: 'd0',
        choice: 'likely_female',
        probabilities: [
          { value: 'likely_female', probability: 0.97 },
          { value: 'likely_male', probability: 0.01 },
          { value: 'unclear', probability: 0.02 },
        ],
        confidence: 0.97,
      },
      {
        type: 'choice',
        name: 'd1',
        choice: 'likely_male',
        probabilities: [
          { value: 'likely_male', probability: 0.6 },
          { value: 'likely_female', probability: 0.3 },
          { value: 'unclear', probability: 0.1 },
        ],
        confidence: 0.6,
      },
    ],
  }, built);

  assert.equal(parsed[0].guess, 'likely_female');
  assert.equal(parsed[1].guess, 'unclear', 'below 0.85 threshold demotes to unclear');

  const endToEnd = await reviewDriverNamesWithDecisions(rec, { apiKey: 'sk-test' }, {
    call: async () => /** @type {any} */ ({
      model: DECISIONS_MODEL,
      answers: [
        { type: 'choice', name: 'd0', choice: 'likely_female', probabilities: [{ value: 'likely_female', probability: 0.96 }], confidence: 0.96 },
        { type: 'choice', name: 'd1', choice: 'unclear', probabilities: [{ value: 'unclear', probability: 0.9 }], confidence: 0.9 },
      ],
      usage: { input_tokens: 50, output_tokens: 4, total_tokens: 54 },
    }),
  });
  assert.equal(endToEnd.names, 2);
  assert.equal(endToEnd.flagged, 1);
});

test('providers.settingsFrom uses single OpenAI key and keeps enumerable Luna shape unchanged', async () => {
  resetDecisionsProxyState();
  const server = { serverUrl: 'https://usage.tni.example', serverToken: 'tok-1' };

  const withKey = settingsFrom({ lunaKey: 'sk-single' }, server);
  assert.deepEqual(Object.keys(withKey), ['provider', 'on', 'auto', 'names', 'apiKey', 'proxy', 'ready', 'model']);
  assert.equal(withKey.decisionsApiKey, 'sk-single');
  assert.equal(withKey.decisionsProxy, null);
  assert.equal(withKey.decisionsReady, true);
  assert.equal(withKey.decisionsModel, 'gpt-6-luna');

  const withProxy = settingsFrom({}, server);
  assert.deepEqual(Object.keys(withProxy), ['provider', 'on', 'auto', 'names', 'apiKey', 'proxy', 'ready', 'model']);
  assert.equal(withProxy.decisionsApiKey, '');
  assert.deepEqual(withProxy.decisionsProxy, { url: 'https://usage.tni.example/v1/decisions', token: 'tok-1' });
  assert.equal(withProxy.decisionsReady, true);

  // Verify provider wrappers forward cleanly
  assert.equal(typeof providerSuggestWithDecisions, 'function');
  assert.equal(typeof providerVerifyWithDecisions, 'function');
  assert.equal(typeof providerReviewNotesWithDecisions, 'function');
  assert.equal(typeof providerReviewDriverNamesWithDecisions, 'function');
  assert.ok(RequestTooLarge.prototype instanceof AssistError);
});

test('unit row intakePath (drivers[0].cdl, vehicles[1].type) populates evidenceSources, cited, and autoOk', () => {
  const rec = {
    ...sampleRecord,
    vehicles: [
      { year: '2022', make: 'Freightliner', type: 'Tractor' },
      { year: '2023', make: 'Kenworth', type: 'Box Truck', vin: '1XKAD49X0PJ123456' },
    ],
  };
  const driverItem = {
    id: 'f1',
    key: 'q_cdl',
    label: 'Does driver hold a commercial driver license?',
    section: 'Drivers',
    controlKind: 'radio',
    options: ['Yes', 'No'],
    applyable: true,
    rulePath: 'drivers[0].cdl',
    current: null,
  };
  const vehicleItem = {
    id: 'f2',
    key: 'q_veh_type',
    label: '2023 Kenworth body style',
    section: 'Vehicles',
    controlKind: 'select',
    options: ['Tractor', 'Box Truck'],
    applyable: true,
    rulePath: 'vehicles[1].type',
    current: null,
  };
  const built = buildDecisionsRequest([driverItem, vehicleItem], {
    carrier: 'progressive',
    page: 'Drivers & Vehicles',
    record: rec,
    active: { drivers: 0, vehicles: 0 },
  });

  assert.equal(built.fields.f1.intakeValue, true);
  assert.equal(built.fields.f2.intakeValue, 'Box Truck');
  assert.equal(built.body.input.includes('1XKAD49X0PJ123456'), false, 'VIN must stay stripped from scopedIntake');

  const resp1 = makePageResponse('f1', {
    pick: 'o0',
    pickProbs: [
      { value: 'o0', probability: 0.96 },
      { value: 'o1', probability: 0.03 },
      { value: LEAVE, probability: 0.01 },
    ],
  });
  const resp2 = makePageResponse('f2', {
    pick: 'o1',
    pickProbs: [
      { value: 'o1', probability: 0.95 },
      { value: 'o0', probability: 0.04 },
      { value: LEAVE, probability: 0.01 },
    ],
  });
  const parsed = parseDecisionsResponse(
    { model: DECISIONS_MODEL, answers: [...resp1.answers, ...resp2.answers] },
    [driverItem, vehicleItem],
    built,
  );

  assert.equal(parsed[0].choice, 'Yes');
  assert.deepEqual(parsed[0].evidenceSources, [{ basis: 'intake', path: 'drivers[0].cdl', value: true }]);
  assert.ok(parsed[0].cited.length === 1);
  assert.equal(parsed[0].autoOk, true);

  assert.equal(parsed[1].choice, 'Box Truck');
  assert.deepEqual(parsed[1].evidenceSources, [{ basis: 'intake', path: 'vehicles[1].type', value: 'Box Truck' }]);
  assert.ok(parsed[1].cited.length === 1);
  assert.equal(parsed[1].autoOk, true);
});

test('12-item Progressive batch stays under 240_000 chars and suggestWithDecisions splits oversized batches', async () => {
  const twelveItems = Array.from({ length: 12 }, (_, i) => ({
    ...sampleItem,
    id: `f${i + 1}`,
    key: `q_item_${i + 1}`,
    label: `Operations question ${i + 1}?`,
  }));
  const built = buildDecisionsRequest(twelveItems, {
    carrier: 'progressive',
    page: 'Operations',
    record: sampleRecord,
    active: { drivers: 0, vehicles: 0 },
  });
  const wireLen = JSON.stringify(built.body).length;
  assert.ok(wireLen <= MAX_REQUEST_CHARS, `expected ${wireLen} <= ${MAX_REQUEST_CHARS}`);
  assert.ok(wireLen < 240_000, `expected ${wireLen} < 240_000 (server DECISIONS_MAX_CHARS)`);

  // Adaptive splitting: create 4 items with very long options so all 4 exceed MAX_REQUEST_CHARS together,
  // but smaller batches succeed.
  const longOpts = Array.from({ length: 200 }, (_, i) => `Option ${i} ${'x'.repeat(300)}`);
  const heavyItems = Array.from({ length: 4 }, (_, i) => ({
    ...sampleItem,
    id: `h${i + 1}`,
    key: `q_heavy_${i + 1}`,
    options: longOpts,
  }));
  assert.throws(
    () => buildDecisionsRequest(heavyItems, { carrier: 'progressive', page: 'Operations', record: sampleRecord }),
    RequestTooLarge,
  );
  /** @type {number[]} */
  const batchSizes = [];
  const res = await suggestWithDecisions(heavyItems, {
    carrier: 'progressive',
    page: 'Operations',
    record: sampleRecord,
  }, { apiKey: 'sk-test' }, {
    call: async ({ body }) => {
      const ids = [...new Set(body.questions.map((q) => q.name.split('__')[0]))];
      batchSizes.push(ids.length);
      return /** @type {any} */ ({
        model: DECISIONS_MODEL,
        answers: ids.flatMap((id) => makePageResponse(id).answers),
        usage: { input_tokens: 100, output_tokens: 10, total_tokens: 110 },
      });
    },
  });
  assert.equal(res.suggestions.length, 4);
  assert.ok(batchSizes.length > 1, 'oversized batch should be adaptively split');
  assert.equal(batchSizes.reduce((a, b) => a + b, 0), 4);
});

test('verifyWithDecisions sets err.code === "stale" and err.usage before and after call', async () => {
  const suggestions = [{ ...sampleItem, choice: 'No', leave: false, autoOk: true, verified: true }];

  // Stale before call
  await assert.rejects(
    () => verifyWithDecisions(suggestions, { carrier: 'progressive', record: sampleRecord }, { apiKey: 'sk-test' }, {
      isStale: () => true,
      call: async () => { throw new Error('should not call'); },
    }),
    (err) => err instanceof AssistError
      && /** @type {any} */ (err).code === 'stale'
      && /** @type {any} */ (err).usage?.modelCalls === 0,
  );

  // Stale after call
  let calls = 0;
  await assert.rejects(
    () => verifyWithDecisions(suggestions, { carrier: 'progressive', record: sampleRecord }, { apiKey: 'sk-test' }, {
      isStale: () => calls > 0,
      call: async () => {
        calls++;
        return /** @type {any} */ ({
          model: DECISIONS_MODEL,
          answers: [
            { type: 'predicate', name: 'f1__supported', probability: 0.95 },
            { type: 'predicate', name: 'f1__conflicts_with_notes', probability: 0.05 },
            { type: 'predicate', name: 'f1__is_unsupported_client_fact', probability: 0.02 },
          ],
          usage: { input_tokens: 150, output_tokens: 6, total_tokens: 156 },
        });
      },
    }),
    (err) => err instanceof AssistError
      && /** @type {any} */ (err).code === 'stale'
      && /** @type {any} */ (err).usage?.tokensIn === 150
      && /** @type {any} */ (err).usage?.modelCalls === 1,
  );
});

test('decisionsNotesWarnings suppresses false-positive ai.years-in-business when stated years equal intakeYears', () => {
  const base = {
    ntl: false,
    generalLiability: false,
    coverageChange: false,
    yearsStated: true,
    businessTime: 'single',
    driverExclusion: false,
    ownerNotDriving: false,
    trailerInterchange: false,
    filingsMentioned: false,
    priorLapse: false,
    ownershipSplit: false,
    businessYears: null,
    businessSince: null,
    probabilities: { ntl: 0, generalLiability: 0, coverageChange: 0, businessTime: 0.95 },
    confidences: { ntl: 1, generalLiability: 1, coverageChange: 1, businessTime: 0.95 },
  };

  // Explicit businessYears === intakeYears -> no warning
  const matchExplicit = decisionsNotesWarnings([{ ...base, line: 'Operating for 4 years.', businessYears: 4 }], { intakeYears: 4, year: 2026 });
  assert.equal(matchExplicit.some((w) => w.code === 'ai.years-in-business'), false);

  // Parsed from line text === intakeYears -> no warning
  const matchParsed = decisionsNotesWarnings([{ ...base, line: 'In business for 4 years.' }], { intakeYears: 4, year: 2026 });
  assert.equal(matchParsed.some((w) => w.code === 'ai.years-in-business'), false);

  // Parsed start year === intakeYears -> no warning
  const matchSince = decisionsNotesWarnings([{ ...base, line: 'Business established in 2022.' }], { intakeYears: 4, year: 2026 });
  assert.equal(matchSince.some((w) => w.code === 'ai.years-in-business'), false);

  // Different years -> emits warning
  const mismatch = decisionsNotesWarnings([{ ...base, line: 'In business for 7 years.' }], { intakeYears: 4, year: 2026 });
  assert.equal(mismatch.some((w) => w.code === 'ai.years-in-business'), true);

  // Review of #664: years under own authority kept as text -> its own wording, never "the intake gives".
  const textIntake = decisionsNotesWarnings([{ ...base, line: 'In business for 4 years.' }], { intakeYears: null, yearsText: '6 months', year: 2026 });
  const textItem = textIntake.find((w) => w.code === 'ai.years-in-business');
  assert.match(textItem.msg, /years under own authority read "6 months", not one number, so it is left to you/);
  assert.doesNotMatch(textItem.msg, /New Venture|the intake gives|blank/);

  // Blank intakeYears -> emits warning
  const blankIntake = decisionsNotesWarnings([{ ...base, line: 'In business for 4 years.' }], { intakeYears: null, year: 2026 });
  assert.equal(blankIntake.some((w) => w.code === 'ai.years-in-business'), true);
});
