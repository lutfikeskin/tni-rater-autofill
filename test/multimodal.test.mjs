// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AssistError } from '../src/ai/common.js';
import { DECISIONS_MODEL } from '../src/ai/decisions.js';
import {
  MULTIMODAL_POLICY_VERSION,
  MULTIMODAL_MIME_TYPES,
  DOC_TYPES,
  SCREEN_STATES,
  UNSAFE_SCREEN_STATES,
  PRIOR_POLICY_TYPES,
  PRIOR_LIABILITY_LIMITS,
  buildPdfAuditRequest,
  parsePdfAuditResponse,
  auditPdfWithDecisions,
  buildVisualSafetyRequest,
  parseVisualSafetyResponse,
  checkScreenSafetyWithDecisions,
} from '../src/ai/multimodal.js';
import { auditPdf, checkScreenSafety, settingsFrom } from '../src/ai/providers.js';

const sampleRecord = {
  applicant: { businessName: 'Acme Hauling LLC', owner1: 'Jane Doe' },
  drivers: [{ first: 'Jane', last: 'Doe', licenseNumber: 'DL-SECRET-1' }],
  operations: { hazPlacard: false },
};

/** @param {Record<string, any>} [overrides] */
function makePdfResponse(overrides = {}) {
  /** @type {Record<string, any>} */
  const answers = {
    docType: { type: 'choice', choice: 'declarations_page', probabilities: { declarations_page: 0.92, other: 0.08 }, confidence: 0.92 },
    hasHandwrittenOrMarginNotes: { type: 'noul', noul: true, probabilities: { true: 0.88, false: 0.12 }, confidence: 0.88 },
    hasVisualDiscrepancy: { type: 'noul', noul: false, probabilities: { true: 0.05, false: 0.95 }, confidence: 0.95 },
    hasExcludedDriverAnnotation: { type: 'noul', noul: false, probabilities: { true: 0.04, false: 0.96 }, confidence: 0.96 },
    priorPolicyType: { type: 'choice', choice: 'commercial_auto', probabilities: { commercial_auto: 0.9, unknown: 0.1 }, confidence: 0.9 },
    priorLiabilityLimit: { type: 'choice', choice: '1m', probabilities: { '1m': 0.91, '750k': 0.09 }, confidence: 0.91 },
    hasCargo: { type: 'noul', noul: true, probabilities: { true: 0.89, false: 0.11 }, confidence: 0.89 },
    hasPhysicalDamage: { type: 'noul', noul: false, probabilities: { true: 0.1, false: 0.9 }, confidence: 0.9 },
    hasGl: { type: 'noul', noul: false, probabilities: { true: 0.05, false: 0.95 }, confidence: 0.95 },
    hasExcludedDrivers: { type: 'noul', noul: false, probabilities: { true: 0.03, false: 0.97 }, confidence: 0.97 },
    isActive: { type: 'noul', noul: true, probabilities: { true: 0.94, false: 0.06 }, confidence: 0.94 },
  };
  Object.assign(answers, overrides);
  return { answers, usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 0 } };
}

/** @param {Record<string, any>} [overrides] */
function makeSafetyResponse(overrides = {}) {
  /** @type {Record<string, any>} */
  const answers = {
    screenState: { type: 'choice', choice: 'normal_form', probabilities: { normal_form: 0.96, validation_error: 0.04 }, confidence: 0.96 },
    isUnsafeToAutoAdvance: { type: 'noul', noul: false, probabilities: { true: 0.03, false: 0.97 }, confidence: 0.97 },
    hasValidationBanner: { type: 'noul', noul: false, probabilities: { true: 0.02, false: 0.98 }, confidence: 0.98 },
  };
  Object.assign(answers, overrides);
  return { answers, usageMetadata: { promptTokenCount: 410, candidatesTokenCount: 0 } };
}

test('src/ai/multimodal.js never mentions Luna in string literals', () => {
  const src = readFileSync(new URL('../src/ai/multimodal.js', import.meta.url), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');
  const literals = [...code.matchAll(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g)].map((m) => m[0]);
  const bad = literals.filter((s) => /\bLuna\b/i.test(s));
  assert.deepEqual(bad, []);
});

test('PDF audit builds multimodal input, validates opt-in gate, and parses declarations checks', async () => {
  assert.ok(MULTIMODAL_MIME_TYPES.includes('application/pdf'));
  assert.ok(Object.hasOwn(DOC_TYPES, 'declarations_page'));
  assert.ok(Object.hasOwn(PRIOR_POLICY_TYPES, 'commercial_auto'));
  assert.ok(Object.hasOwn(PRIOR_LIABILITY_LIMITS, '1m'));

  // Disabled by default: 0 network calls
  let called = 0;
  const skipped = await auditPdfWithDecisions('JVBERi0xLjQ=', sampleRecord, { apiKey: 'k' }, {
    call: async () => { called++; return makePdfResponse(); },
  });
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.reason, 'multimodal_disabled');
  assert.equal(called, 0);

  // Build request redacts record summary and attaches inline_data
  const built = buildPdfAuditRequest('JVBERi0xLjQ=', sampleRecord);
  assert.equal(built.body.model, DECISIONS_MODEL);
  assert.equal(built.body.input.length, 2);
  assert.equal(built.body.input[0].text.includes('DL-SECRET-1'), false);
  assert.equal(built.body.input[0].text.includes('Jane Doe'), false);
  assert.deepEqual(built.body.input[1], { inline_data: { mime_type: 'application/pdf', data: 'JVBERi0xLjQ=' } });

  assert.throws(() => buildPdfAuditRequest('', sampleRecord), AssistError);

  const parsed = parsePdfAuditResponse(makePdfResponse(), built);
  assert.equal(parsed.policy, MULTIMODAL_POLICY_VERSION);
  assert.equal(parsed.docType, 'declarations_page');
  assert.equal(parsed.hasHandwrittenOrMarginNotes, true);
  assert.deepEqual(parsed.flags, ['pdf.handwritten-notes']);
  assert.equal(parsed.declarations.priorPolicyType, 'commercial_auto');
  assert.equal(parsed.declarations.priorLiabilityLimit, '1m');
  assert.equal(parsed.declarations.hasCargo, true);
  assert.equal(parsed.declarations.isActive, true);

  // Explicit opt-in via providers.auditPdf + settingsFrom({ multimodalEnabled: true })
  const cfg = settingsFrom({ geminiKey: 'gk', multimodalEnabled: true });
  assert.equal(cfg.multimodalEnabled, true);
  const live = await auditPdf('JVBERi0xLjQ=', sampleRecord, cfg, { call: async () => makePdfResponse() });
  assert.equal(live.skipped, false);
  assert.equal(live.modelCalls, 1);
  assert.equal(live.tokensIn, 500);
});

test('Visual Safety Brake enforces mime allowlist, opt-in gate, and fails closed on unsafe states or errors', async () => {
  assert.ok(Object.hasOwn(SCREEN_STATES, 'stop_payment_or_bind'));
  assert.ok(UNSAFE_SCREEN_STATES.has('stop_payment_or_bind'));
  assert.ok(!UNSAFE_SCREEN_STATES.has('normal_form'));

  assert.throws(() => buildVisualSafetyRequest('iVBORw0KGgo=', 'image/svg+xml'), AssistError);
  assert.throws(() => buildVisualSafetyRequest('', 'image/png'), AssistError);

  const built = buildVisualSafetyRequest('iVBORw0KGgo=', 'image/png', { carrier: 'geico', page: 'Coverages' });
  assert.deepEqual(built.body.input[1], { inline_data: { mime_type: 'image/png', data: 'iVBORw0KGgo=' } });

  // Safe normal form
  const safeRes = parseVisualSafetyResponse(makeSafetyResponse(), built);
  assert.equal(safeRes.safe, true);
  assert.equal(safeRes.halt, false);
  assert.equal(safeRes.reason, null);

  // Stop / payment / MVR / referral / validation banner -> fail-closed halt
  for (const state of ['stop_payment_or_bind', 'mvr_clue_order', 'underwriting_referral', 'carrier_decline', 'validation_error']) {
    const res = parseVisualSafetyResponse(makeSafetyResponse({
      screenState: { type: 'choice', choice: state, probabilities: { [state]: 0.9, normal_form: 0.1 }, confidence: 0.9 },
    }), built);
    assert.equal(res.safe, false, `Expected safe=false for ${state}`);
    assert.equal(res.halt, true, `Expected halt=true for ${state}`);
  }

  // Disabled opt-in: skipped, 0 calls
  let calls = 0;
  const off = await checkScreenSafetyWithDecisions('iVBORw0KGgo=', 'image/png', { carrier: 'geico' }, { apiKey: 'k' }, {
    call: async () => { calls++; return makeSafetyResponse(); },
  });
  assert.equal(off.skipped, true);
  assert.equal(off.halt, false);
  assert.equal(calls, 0);

  // Enabled opt-in + transport error -> fail-closed { safe: false, halt: true }
  const cfg = settingsFrom({ geminiKey: 'gk', multimodalEnabled: true });
  const failed = await checkScreenSafety('iVBORw0KGgo=', 'image/png', { carrier: 'geico' }, cfg, {
    call: async () => { throw new Error('network down'); },
  });
  assert.equal(failed.skipped, false);
  assert.equal(failed.safe, false);
  assert.equal(failed.halt, true);
  assert.equal(failed.reason, 'safety_check_failed');
});
