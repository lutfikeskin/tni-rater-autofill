import {
  AssistError,
  LEAVE,
  neverReason,
  manualOnlyReason,
  isChoiceKind,
  otherRow,
  blankFieldStep,
} from '../common.js';
import { citedSaid, citedRuleFull, restsOnClientText } from '../luna/response.js';
import { DECISIONS_POLICY_VERSION, DEFAULT_THRESHOLDS } from './policy.js';
import { indexAnswers, readPredicate, readChoice } from './answers.js';
/** @import {DecisionsThresholds} from './policy.js' */
/** @import {buildDecisionsRequest} from './fields.js' */
const BASIS_KEYS = Object.freeze(['intake_fact', 'tni_standard', 'client_text_only', 'none']);
const BASIS_SET = new Set(BASIS_KEYS);
/**
 * @param {any} x
 * @param {string} decisionBasis
 * @param {number | null} conflictProb
 * @param {DecisionsThresholds} t
 */
function automaticChoiceAllowed(x, decisionBasis, conflictProb, t) {
  return (
    x.applyable === true &&
    isChoiceKind(x.controlKind) &&
    Array.isArray(x.options) &&
    x.options.includes(x.choice) &&
    !neverReason(x) &&
    !manualOnlyReason(x) &&
    Array.isArray(x.evidenceSources) &&
    x.evidenceSources.length > 0 &&
    decisionBasis !== 'client_text_only' &&
    !restsOnClientText(x.evidenceSources) &&
    String(x.choice).trim().toLowerCase() !==
      String(x.current ?? '')
        .trim()
        .toLowerCase() &&
    x.probability !== null &&
    x.probability >= t.autoPickProb &&
    x.confidence !== null &&
    x.confidence >= t.autoConfidence &&
    x.margin !== null &&
    x.margin >= t.autoMargin &&
    x.evidenceProbability !== null &&
    x.evidenceProbability >= t.autoSufficientProb &&
    conflictProb !== null &&
    conflictProb <= t.autoConflictMaxProb &&
    (x.basis === 'intake' || (x.basis === 'tni_rule' && x.ruleIds.length > 0))
  );
}

/** @param {string | null} leaveWhy @param {string} basis @param {string[]} ruleIds @param {string} decisionBasis */
function suggestionTip(leaveWhy, basis, ruleIds, decisionBasis) {
  if (leaveWhy === 'restricted') return 'This question is left to the agent.';
  if (leaveWhy === 'conflict')
    return 'Supplied facts or notes conflict for this question. Review it on the page.';
  if (leaveWhy === 'missing')
    return 'The supplied facts do not clearly establish an answer. Review it on the page.';
  if (leaveWhy === 'chose')
    return 'The AI assistant left this question for you to review on the page.';
  if (leaveWhy === 'noSource')
    return 'No applicable intake fact or TNI rule supports an answer. Review it on the page.';
  if (leaveWhy === 'lowConfidence')
    return 'The AI assistant did not have enough confidence to suggest an answer. Review it on the page.';
  if (decisionBasis === 'client_text_only')
    return 'Based only on text the client typed; confirm before applying.';
  if (basis === 'tni_rule' && ruleIds.length)
    return `Matched carrier rule (${ruleIds.join(', ')}).`;
  if (basis === 'intake') return 'Matched from the supplied intake facts.';
  return 'Review this suggestion on the page.';
}

/**
 * Parse an OpenAI Decisions API page review response into suggestion objects (fail-closed).
 * @param {any} json
 * @param {any[]} items
 * @param {ReturnType<typeof buildDecisionsRequest>} built
 * @param {{ thresholds?: Partial<DecisionsThresholds> }} [options]
 */
export function parseDecisionsResponse(json, items, built, { thresholds = {} } = {}) {
  const errMsg = 'The AI assistant returned an invalid decision. Nothing was applied.';
  const answers = indexAnswers(
    json,
    'The AI assistant returned an incomplete or invalid response. Nothing was applied.',
  );
  const t = { ...DEFAULT_THRESHOLDS, ...thresholds };

  return items.map((item) => {
    const field = built.fields[item.id];
    if (!field) throw new AssistError(errMsg);

    const pickAllowed = new Set([...Object.keys(field.options), LEAVE]);
    const pick = readChoice(answers, `${item.id}__pick`, pickAllowed, errMsg);
    const sufficient = readPredicate(answers, `${item.id}__sufficient`, errMsg);
    const conflict = readPredicate(answers, `${item.id}__conflict`, errMsg);
    const basisAns = readChoice(answers, `${item.id}__basis`, BASIS_SET, errMsg);

    /** @type {{ id: string, score: number }[]} */
    const pickedRules = [];
    for (const chunk of built.ruleChunks) {
      const allowed = new Set([...chunk.ids, 'none']);
      const r = readChoice(answers, `${item.id}${chunk.suffix}`, allowed, errMsg);
      if (r.choice !== 'none' && Object.hasOwn(built.ruleMap, r.choice)) {
        pickedRules.push({ id: r.choice, score: r.probability ?? r.confidence });
      }
    }
    pickedRules.sort((a, b) => b.score - a.score);
    const matchedRuleIds = [...new Set(pickedRules.map((r) => r.id))];

    const evidenceProbability = sufficient.probability;
    const conflictProbability = conflict.probability;

    const hasConflict = conflictProbability >= t.conflictMaxProb;
    const isSufficient = evidenceProbability >= t.sufficientProb;
    const decisionBasis = basisAns.choice;

    const mappedBasis =
      decisionBasis === 'tni_standard'
        ? 'tni_rule'
        : decisionBasis === 'intake_fact' || decisionBasis === 'client_text_only'
          ? 'intake'
          : 'none';

    const lowConfidence =
      (pick.probability !== null && pick.probability < t.pickProb) ||
      pick.confidence < t.confidence ||
      (pick.margin !== null && pick.margin < t.margin);

    const leaveWhy = neverReason(item)
      ? 'restricted'
      : hasConflict
        ? 'conflict'
        : !isSufficient
          ? 'missing'
          : pick.choice === LEAVE
            ? 'chose'
            : mappedBasis === 'none' || (mappedBasis === 'tni_rule' && !matchedRuleIds.length)
              ? 'noSource'
              : lowConfidence
                ? 'lowConfidence'
                : null;

    const leave = leaveWhy !== null;
    const choice = leave ? null : field.options[pick.choice];
    const ruleIds = leave ? [] : matchedRuleIds;

    /** @type {any[]} */
    const evidenceSources = [];
    if (!leave) {
      if (
        mappedBasis === 'intake' &&
        field.intakePath &&
        !field.intakeBlank &&
        field.intakeValue !== undefined &&
        !otherRow(field.intakePath, field, built.active)
      ) {
        evidenceSources.push({ basis: 'intake', path: field.intakePath, value: field.intakeValue });
      }
      for (const id of ruleIds) {
        evidenceSources.push(built.ruleMap[id]);
      }
    }

    const evidence = leave ? null : (evidenceSources[0] ?? null);
    const basis = leave ? 'none' : mappedBasis;
    const intakePath =
      !leave &&
      basis === 'intake' &&
      field.intakePath &&
      !field.intakeBlank &&
      !otherRow(field.intakePath, field, built.active)
        ? field.intakePath
        : null;
    const support = sufficient.value && !hasConflict;

    const suggestion = {
      ...item,
      choice,
      leave,
      basis,
      decisionBasis: leave ? 'none' : decisionBasis,
      intakePath,
      evidence,
      evidenceSources,
      cited: leave ? [] : evidenceSources.map(citedSaid),
      citedRules: leave ? [] : evidenceSources.map(citedRuleFull).filter(Boolean),
      ruleIds,
      model: json.model,
      provider: 'decisions',
      policy: DECISIONS_POLICY_VERSION,
      probability: pick.probability,
      confidence: pick.confidence,
      margin: pick.margin,
      evidenceProbability,
      support,
      verified: !leave && support,
      autoOk: false,
      checks: leave
        ? []
        : [
            'The choice is one of this field’s visible options.',
            'Sufficiency and conflict checks passed.',
          ],
      leaveWhy,
      nextStep: leave ? blankFieldStep(field) : null,
      tip: suggestionTip(leaveWhy, basis, ruleIds, decisionBasis),
    };

    if (!leave) {
      suggestion.autoOk = automaticChoiceAllowed(suggestion, decisionBasis, conflictProbability, t);
    }
    return suggestion;
  });
}
