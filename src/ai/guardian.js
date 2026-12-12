// @ts-check
// Whole-Quote Semantic Guardian on OpenAI Decisions API (gpt-6-luna, POST /v1/decisions).
// Runs parallel read-only coverage reconciliation, cross-page underwriting contradiction,
// per-field contradiction, and quote risk rubric checks in a single forward pass.
// Strictly advisory: never mutates carrier controls, never invents facts, fails closed.
import { AssistError } from './common.js';
import { DECISIONS_MODEL } from './decisions/policy.js';
import { callDecisions, extractDecisionsUsage } from './decisions/transport.js';
import { indexAnswers, readPredicate, isObject, prob } from './decisions/answers.js';
import { COVERAGE_CHECKS, CONTRADICTION_CHECKS, RISK_LEVELS } from './guardian/checks.js';
import { buildGuardianRequest } from './guardian/request.js';
export { COVERAGE_CHECKS, CONTRADICTION_CHECKS, RISK_LEVELS, buildGuardianRequest };
export { MAX_GUARDIAN_FIELDS } from './guardian/request.js';
/** @typedef {import('./guardian/checks.js').GuardianField} GuardianField */
/** @import {GuardianCheck} from './guardian/checks.js' */
export const GUARDIAN_POLICY_VERSION = 'openai-guardian-v1';
export const GUARDIAN_DEFAULT_THRESHOLD = 0.75;
/**
 * @typedef {{ code: string, category: 'coverage' | 'contradiction' | 'field', severity: 'high' | 'medium', label: string, fieldId?: string, key?: string, path?: string | null, answer?: string | null, probability: number, confidence: number, msg: string }} GuardianFinding
 * @typedef {{ default?: number, coverage?: number, contradiction?: number, field?: number }} GuardianThresholds
 * @typedef {{ apiKey?: string, proxy?: { url: string, token?: string } | null, decisionsApiKey?: string, decisionsProxy?: { url: string, token?: string } | null }} GuardianConfig
 */

const errMsg = 'The AI assistant returned an invalid quote audit response.';
const staleMessage = 'The page or intake changed. Run Fill again for a fresh quote check.';
/**
 * Validate the `quote_risk` score answer (fail-closed) and round continuous float 0..4 to integer.
 * @param {Map<string, unknown>} answers
 */
function readRiskScore(answers) {
  const maxScore = RISK_LEVELS.length - 1;
  const a = answers.get('quote_risk');
  if (
    !isObject(a) ||
    a.type !== 'score' ||
    typeof a.score !== 'number' ||
    !Number.isFinite(a.score) ||
    a.score < 0 ||
    a.score > maxScore
  ) {
    throw new AssistError(errMsg);
  }
  const confidence = prob(a.confidence);
  if (confidence === null) throw new AssistError(errMsg);
  if (a.probabilities !== undefined) {
    if (!Array.isArray(a.probabilities)) throw new AssistError(errMsg);
    for (const item of a.probabilities) {
      if (
        !isObject(item) ||
        typeof item.value !== 'number' ||
        typeof item.label !== 'string' ||
        prob(item.probability) === null
      ) {
        throw new AssistError(errMsg);
      }
    }
  }
  return { score: Math.round(a.score), rawScore: a.score, confidence };
}

/**
 * Parse a Semantic Guardian OpenAI Decisions API response (fail-closed, read-only advisory).
 * Only findings at or above the calibrated threshold (default 0.75) are surfaced.
 * @param {unknown} json
 * @param {ReturnType<typeof buildGuardianRequest>} built
 * @param {{ thresholds?: GuardianThresholds }} [options]
 */
export function parseGuardianResponse(json, built, { thresholds = {} } = {}) {
  const answers = indexAnswers(
    json,
    'The AI assistant returned an incomplete or invalid quote audit response.',
  );
  const baseThresh = thresholds.default ?? GUARDIAN_DEFAULT_THRESHOLD;
  const covThresh = thresholds.coverage ?? baseThresh;
  const contraThresh = thresholds.contradiction ?? baseThresh;
  const fieldThresh = thresholds.field ?? baseThresh;

  const risk = readRiskScore(answers);
  /** @type {GuardianFinding[]} */
  const findings = [];

  const coverageChecks = built.coverageChecks ?? COVERAGE_CHECKS;
  const contradictionChecks = built.contradictionChecks ?? CONTRADICTION_CHECKS;

  /**
   * @param {ReadonlyArray<GuardianCheck>} checks
   * @param {'coverage' | 'contradiction'} category
   * @param {number} threshold
   */
  function addFindings(checks, category, threshold) {
    for (const check of checks) {
      const ans = readPredicate(answers, check.id, errMsg);
      if (ans.probability >= threshold) {
        findings.push({
          code: check.code,
          category,
          severity: check.severity,
          label: check.label,
          probability: ans.probability,
          confidence: ans.confidence,
          msg: check.msg,
        });
      }
    }
  }
  addFindings(coverageChecks, 'coverage', covThresh);
  addFindings(contradictionChecks, 'contradiction', contraThresh);

  for (const field of built.fields) {
    const ans = readPredicate(answers, `field_${field.id}__contradicts_intake`, errMsg);
    if (ans.probability >= fieldThresh) {
      findings.push({
        code: 'guardian.field.contradiction',
        category: 'field',
        severity: 'medium',
        label: field.label,
        fieldId: field.id,
        key: field.key,
        path: field.path,
        answer: field.answer,
        probability: ans.probability,
        confidence: ans.confidence,
        msg: `"${field.label}" is set to "${field.answer}", which may contradict the intake or notes. Verify on the page.`,
      });
    }
  }

  return {
    findings,
    riskScore: risk.score,
    riskConfidence: risk.confidence,
    clean: findings.length === 0,
    checked: built.checkedCount,
    policy: GUARDIAN_POLICY_VERSION,
    advisoryOnly: true,
  };
}

/**
 * Run a Whole-Quote Semantic Guardian audit on OpenAI Decisions API.
 * Strictly read-only advisory; fails closed on invalid responses or staleness.
 * @param {{ product?: string } & Record<string, unknown>} record
 * @param {unknown} enteredAnswers
 * @param {import('./guardian/request.js').GuardianContext} [context]
 * @param {GuardianConfig} [config]
 * @param {{ call?: typeof callDecisions, isStale?: () => boolean, thresholds?: GuardianThresholds, model?: string }} [options]
 */
export async function auditQuote(
  record,
  enteredAnswers,
  context = {},
  config = {},
  { call = callDecisions, isStale = () => false, thresholds = {}, model = DECISIONS_MODEL } = {},
) {
  const started = Date.now();
  const built = buildGuardianRequest(record, enteredAnswers, context, { model });
  if (isStale()) throw new AssistError(staleMessage);
  if (built.checkedCount === 0) {
    return {
      findings: [],
      riskScore: 0,
      riskConfidence: 1,
      clean: true,
      checked: 0,
      policy: GUARDIAN_POLICY_VERSION,
      advisoryOnly: true,
      tokensIn: 0,
      tokensOut: 0,
      cachedTokens: 0,
      reasoningTokens: 0,
      cacheWriteTokens: 0,
      modelCalls: 0,
      ms: Math.max(0, Date.now() - started),
    };
  }

  const hasDecisionsFields = Boolean(
    config && ('decisionsApiKey' in config || 'decisionsProxy' in config),
  );
  const apiKey = hasDecisionsFields ? config?.decisionsApiKey || '' : config?.apiKey || '';
  const proxy = hasDecisionsFields ? (config?.decisionsProxy ?? null) : (config?.proxy ?? null);
  const json = await call({ apiKey, proxy, body: built.body });
  const spent = extractDecisionsUsage(json);

  if (isStale()) {
    throw Object.assign(new AssistError(staleMessage), { usage: spent });
  }

  let parsed;
  try {
    parsed = parseGuardianResponse(json, built, { thresholds });
  } catch (error) {
    if (error && typeof error === 'object') Object.assign(error, { usage: spent });
    throw error;
  }

  return {
    ...parsed,
    ...spent,
    ms: Math.max(0, Date.now() - started),
  };
}
