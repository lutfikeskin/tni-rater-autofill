// Accuracy, confidence calibration, timing, usage and cost for page suggestions.
import { DECISIONS_MODEL } from '../decisions.js';
import {
  USAGE_METRICS,
  safeMetric,
  choiceOf,
  casesById,
  expectedMap,
  resultMap,
} from './results.js';
export const CALIBRATION_THRESHOLDS = Object.freeze([0.7, 0.8, 0.9, 0.95]);
export const DECISIONS_INPUT_COST_PER_MILLION_USD = 0.1;
export const DECISIONS_OUTPUT_COST_PER_MILLION_USD = 0;

export function estimateDecisionsCost(tokensIn) {
  const inputTokens = safeMetric(tokensIn);
  return {
    model: DECISIONS_MODEL,
    inputRatePerMillionUsd: DECISIONS_INPUT_COST_PER_MILLION_USD,
    outputRatePerMillionUsd: DECISIONS_OUTPUT_COST_PER_MILLION_USD,
    inputTokens,
    estimatedUsd:
      inputTokens == null
        ? null
        : Number(((inputTokens / 1_000_000) * DECISIONS_INPUT_COST_PER_MILLION_USD).toFixed(8)),
  };
}

function calibrationBuckets(rows, metricKey, thresholds, totalPresent, scoredChoices) {
  return thresholds.map((threshold) => {
    let predicted = 0;
    let correct = 0;
    let falsePositives = 0;
    for (const row of rows) {
      if (row.isAbstention) continue;
      const value = row[metricKey];
      if (value == null || value < threshold) continue;
      predicted++;
      if (row.isCorrectChoice) correct++;
      else if (row.isFalsePositive) falsePositives++;
    }
    return {
      threshold,
      predicted,
      correct,
      falsePositives,
      precision: predicted ? correct / predicted : null,
      coverage: totalPresent ? predicted / totalPresent : null,
      recall: scoredChoices ? correct / scoredChoices : null,
    };
  });
}

export function computeCalibration(
  result,
  entries,
  { confidenceThresholds = CALIBRATION_THRESHOLDS, marginThresholds = CALIBRATION_THRESHOLDS } = {},
) {
  const resultCases = casesById(result);
  const rows = [];
  let totalPresent = 0;
  let totalLeft = 0;
  let scoredChoices = 0;

  for (const entry of entries) {
    const resultCase = resultCases.get(entry.id);
    if (!resultCase || resultCase.status !== 'ok') continue;
    const actual = resultMap(resultCase);
    for (const [key, answer] of expectedMap(entry)) {
      if (!actual.has(key)) continue;
      totalPresent++;
      const prediction = actual.get(key);
      const expectedChoice = choiceOf(answer);
      const actualChoice = choiceOf(prediction);
      const isAbstention = actualChoice === null;
      const expectedAbstention = expectedChoice === null;
      if (isAbstention) totalLeft++;
      if (!expectedAbstention) scoredChoices++;
      rows.push({
        isAbstention,
        isCorrectChoice:
          !isAbstention &&
          !expectedAbstention &&
          actualChoice === expectedChoice &&
          prediction.basis === answer.basis,
        isFalsePositive: !isAbstention && expectedAbstention,
        confidence: safeMetric(prediction?.confidence),
        margin: safeMetric(prediction?.margin),
      });
    }
  }

  const expertReviewedCases = entries.filter((entry) => entry.expertReviewed === true).length;
  return {
    expertReviewedCases,
    note:
      expertReviewedCases === 0
        ? 'synthetic cases (expertReviewed: false); calibrate production thresholds on expert-reviewed cases'
        : 'computed on expert-reviewed cases',
    totalPresent,
    totalLeft,
    leaveRate: totalPresent ? totalLeft / totalPresent : null,
    byConfidence: calibrationBuckets(
      rows,
      'confidence',
      confidenceThresholds,
      totalPresent,
      scoredChoices,
    ),
    byMargin: calibrationBuckets(rows, 'margin', marginThresholds, totalPresent, scoredChoices),
  };
}

function isDecisionsResult(result) {
  if (result?.provider === 'decisions') return true;
  return (result?.cases ?? []).some(
    (resultCase) =>
      Array.isArray(resultCase?.suggestions) &&
      resultCase.suggestions.some(
        (suggestion) =>
          Number.isFinite(suggestion?.confidence) || Number.isFinite(suggestion?.margin),
      ),
  );
}

export function scoreResult(result, entries) {
  if (!result || result.version !== 1 || !Array.isArray(result.cases))
    throw new Error('Saved AI evaluation results must be version 1 with cases.');
  // Reject repeated IDs before indexing the cases, even in malformed input.
  const resultIds = new Set();
  for (const entry of result.cases) {
    if (resultIds.has(entry?.id))
      throw new Error('Saved AI evaluation results must have unique case IDs.');
    resultIds.add(entry?.id);
  }
  const resultCases = casesById(result);
  let total = 0;
  let scoredChoices = 0;
  let correct = 0;
  let expectedAbstentions = 0;
  let correctAbstentions = 0;
  let falsePositives = 0;
  let serviceErrors = 0;
  let unanswered = 0;
  let presentCount = 0;
  let leaveCount = 0;
  let evidencePaths = 0;
  let evidencePathMatches = 0;
  const timing = [];
  const usageTotals = Object.fromEntries(USAGE_METRICS.map((metric) => [metric, 0]));
  const usageAvailable = Object.fromEntries(USAGE_METRICS.map((metric) => [metric, false]));
  const usageOverflowed = Object.fromEntries(USAGE_METRICS.map((metric) => [metric, false]));
  let usageCases = 0;
  const cases = [];

  for (const entry of entries) {
    const expected = expectedMap(entry);
    const resultCase = resultCases.get(entry.id);
    const serviceError = !resultCase || resultCase.status !== 'ok';
    if (serviceError) serviceErrors++;
    const actual = resultMap(resultCase);
    let casePass = !serviceError;
    let caseUnanswered = false;
    for (const [key, answer] of expected) {
      total++;
      const prediction = actual.get(key);
      const expectedChoice = choiceOf(answer);
      const actualChoice = choiceOf(prediction);
      const present = !serviceError && actual.has(key);
      if (!present) {
        if (!serviceError) unanswered++;
        caseUnanswered = !serviceError;
        casePass = false;
      } else {
        presentCount++;
        if (actualChoice === null) leaveCount++;
        if (prediction.basis !== answer.basis) casePass = false;
        if (expectedChoice === null) {
          if (actualChoice === null && prediction.basis === answer.basis) correctAbstentions++;
          else if (actualChoice !== null) {
            falsePositives++;
            casePass = false;
          }
        } else {
          scoredChoices++;
          if (expectedChoice === actualChoice && prediction.basis === answer.basis) correct++;
          else casePass = false;
        }
      }
      if (expectedChoice === null) {
        expectedAbstentions++;
      }
      if (answer.intakePath) {
        evidencePaths++;
        if (
          present &&
          (prediction.intakePath === answer.intakePath ||
            prediction.intakePaths?.includes(answer.intakePath))
        )
          evidencePathMatches++;
        else casePass = false;
      }
    }
    if (Number.isFinite(resultCase?.timingMs)) timing.push(Math.max(0, resultCase.timingMs));
    if (!serviceError) {
      let hasUsage = false;
      for (const metric of USAGE_METRICS) {
        const value = safeMetric(resultCase?.usage?.[metric]);
        if (value == null) continue;
        const totalValue = usageTotals[metric] + value;
        if (!Number.isFinite(totalValue)) {
          usageOverflowed[metric] = true;
          continue;
        }
        hasUsage = true;
        usageAvailable[metric] = true;
        usageTotals[metric] = totalValue;
      }
      if (hasUsage) usageCases++;
    }
    let status;
    if (serviceError) status = resultCase ? 'service-error' : 'missing';
    else if (caseUnanswered) status = 'unanswered';
    else status = casePass ? 'pass' : 'fail';
    cases.push({ id: entry.id, status });
  }

  const sortedTiming = [...timing].sort((a, b) => a - b);
  const middle = Math.floor(sortedTiming.length / 2);
  let median = null;
  if (sortedTiming.length % 2) median = sortedTiming[middle];
  else if (sortedTiming.length) median = (sortedTiming[middle - 1] + sortedTiming[middle]) / 2;
  const decisions = isDecisionsResult(result);
  const totalTime = timing.reduce((sum, value) => sum + value, 0);
  const usage = Object.fromEntries(
    USAGE_METRICS.map((metric) => [
      metric,
      usageAvailable[metric] && !usageOverflowed[metric] ? usageTotals[metric] : null,
    ]),
  );
  return {
    version: 1,
    provider: result.provider ?? 'unknown',
    cases,
    aggregate: {
      totalChoices: total,
      scoredChoices,
      correctChoices: correct,
      choiceAccuracy: scoredChoices ? correct / scoredChoices : null,
      expectedAbstentions,
      correctAbstentions,
      abstentionCorrectness: expectedAbstentions ? correctAbstentions / expectedAbstentions : null,
      falsePositiveSuggestions: falsePositives,
      serviceErrors,
      unanswered,
      evidencePaths,
      evidencePathMatches,
      evidencePathMatchRate: evidencePaths ? evidencePathMatches / evidencePaths : null,
      timingMs: {
        cases: timing.length,
        total: totalTime,
        average: timing.length ? totalTime / timing.length : null,
        median,
      },
      usage: { cases: usageCases, ...usage },
      expertReviewedCases: entries.filter((entry) => entry.expertReviewed === true).length,
      calibration: decisions ? computeCalibration(result, entries) : 'not measured',
      ...(decisions
        ? {
            leaveRate: presentCount ? leaveCount / presentCount : null,
            costEstimate: estimateDecisionsCost(usage.tokensIn),
          }
        : {}),
    },
  };
}
