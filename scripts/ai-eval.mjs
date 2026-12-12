#!/usr/bin/env node
// Offline scoring and opt-in live evaluation for Luna Responses and OpenAI Decisions (`gpt-6-luna`):
// page reviews (cases.json), the claims-box review (notes-cases.json) and the driver-name check
// (names-cases.json).
//
// Offline scoring:
//   node scripts/ai-eval.mjs --score result.json
// Live evaluation (never run implicitly):
//   OPENAI_API_KEY=... node scripts/ai-eval.mjs --live
//   OPENAI_API_KEY=... node scripts/ai-eval.mjs --live --provider decisions
//   OPENAI_API_KEY=... node scripts/ai-eval.mjs --live --provider both --out result.json --responses responses.json
// Replay (offline, no key): today's code on the model answers a live run saved with --responses.
// A request today's code builds differently (a prompt, rule or code change) has no saved answer:
// that case is a service error, to run live again.
//   node scripts/ai-eval.mjs --replay responses.json
//   node scripts/ai-eval.mjs --replay responses.json --provider decisions|both

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { collectItems, pseudonymizeChoices } from '../src/ai/common.js';
import {
  DEFAULT_MODEL,
  suggest as suggestLuna,
  callModel,
  buildNotesReview,
  parseNotesReview,
  buildNameReview,
  parseNameReview,
  NAME_GUESSES,
  noteLines,
} from '../src/ai/luna.js';
import {
  DECISIONS_MODEL,
  callDecisions,
  suggestWithDecisions,
  buildDecisionsNotesRequest,
  parseDecisionsNotesResponse,
  buildDecisionsNameRequest,
  parseDecisionsNameResponse,
} from '../src/ai/decisions.js';
import { intakeNotes } from '../src/normalize.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_CASES_PATH = path.join(ROOT, 'test/ai-eval/cases.json');
export const DEFAULT_NOTES_PATH = path.join(ROOT, 'test/ai-eval/notes-cases.json');
export const DEFAULT_NAMES_PATH = path.join(ROOT, 'test/ai-eval/names-cases.json');
export const PROVIDERS = Object.freeze(['luna', 'decisions', 'both']);
export const CALIBRATION_THRESHOLDS = Object.freeze([0.7, 0.8, 0.9, 0.95]);
export const DECISIONS_INPUT_COST_PER_MILLION_USD = 0.1;
export const DECISIONS_OUTPUT_COST_PER_MILLION_USD = 0;

const clone = (value) => structuredClone(value);
const tidy = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
const isChoice = (value) => value === null || (typeof value === 'string' && value.trim() !== '');
const USAGE_METRICS = Object.freeze([
  'tokensIn',
  'tokensOut',
  'modelCalls',
  'reasoningTokens',
  'cachedTokens',
  'cacheWriteTokens',
]);

function safeMetric(value) {
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function fail(message) {
  throw new Error(message);
}

function readCaseFile(file, label, validate) {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.cases) || !parsed.cases.length) {
    fail(`${label} cases must be version 1 with at least one case.`);
  }
  const seen = new Set();
  for (const entry of parsed.cases) {
    if (!entry || typeof entry.id !== 'string' || !entry.id || seen.has(entry.id)) {
      fail(`${label} case IDs must be unique.`);
    }
    seen.add(entry.id);
    validate(entry);
  }
  return parsed.cases;
}

export function readCases(file = DEFAULT_CASES_PATH) {
  return readCaseFile(file, 'AI evaluation', (entry) => {
    if (
      !entry.context ||
      typeof entry.context !== 'object' ||
      !Array.isArray(entry.items) ||
      !Array.isArray(entry.expected)
    ) {
      fail(`AI evaluation case ${entry.id} is missing context, items or expected answers.`);
    }
    if (typeof entry.expertReviewed !== 'boolean')
      fail(`AI evaluation case ${entry.id} must set expertReviewed to a boolean.`);
    const itemKeys = new Set();
    for (const item of entry.items) {
      if (!item || typeof item.key !== 'string' || itemKeys.has(item.key))
        fail(`AI evaluation case ${entry.id} has invalid item keys.`);
      itemKeys.add(item.key);
      if (!['radio', 'select', 'checkbox'].includes(item.controlKind))
        fail(`AI evaluation case ${entry.id} has an unsupported control kind.`);
      if (!Array.isArray(item.options) || item.options.length === 0)
        fail(`AI evaluation case ${entry.id} has an item without options.`);
      if (!isChoice(item.current))
        fail(`AI evaluation case ${entry.id} has an invalid current choice.`);
    }
    for (const expected of entry.expected) {
      if (
        !expected ||
        !itemKeys.has(expected.key) ||
        !isChoice(expected.choice) ||
        !['none', 'intake', 'tni_rule'].includes(expected.basis)
      ) {
        fail(`AI evaluation case ${entry.id} has an invalid expected answer.`);
      }
      const expectedItem = entry.items.find((item) => item.key === expected.key);
      if (expected.choice !== null && !expectedItem.options.includes(expected.choice)) {
        fail(`AI evaluation case ${entry.id} expects an option that is not present on the item.`);
      }
      if (
        expected.intakePath != null &&
        (expected.basis !== 'intake' || typeof expected.intakePath !== 'string')
      ) {
        fail(`AI evaluation case ${entry.id} has an invalid intake path.`);
      }
    }
    const expectedKeys = entry.expected.map((expected) => expected.key);
    if (entry.expected.length !== itemKeys.size || new Set(expectedKeys).size !== itemKeys.size) {
      fail(`AI evaluation case ${entry.id} must provide one expected answer for every item.`);
    }
  });
}

function safeKey(value) {
  return String(value)
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

export function providerItems(entry) {
  return entry.items.map((item, index) => ({
    ...clone(item),
    id: `eval-${safeKey(entry.id)}-${safeKey(item.key) || index + 1}`,
    q: item.question ?? item.label,
    label: item.label ?? item.question,
    required: false,
    status: 'unknown',
    applyable: true,
  }));
}

export function providerContext(entry) {
  return clone(entry.context);
}

function lunaConfig(env = process.env) {
  const apiKey = env.OPENAI_API_KEY;
  if (!apiKey)
    fail(
      'Missing OPENAI_API_KEY; live evaluation is opt-in and requires that environment variable.',
    );
  return { apiKey, model: DEFAULT_MODEL };
}

function decisionsConfig(env = process.env) {
  const apiKey = env.OPENAI_API_KEY;
  if (!apiKey)
    fail(
      'Missing OPENAI_API_KEY; live Decisions evaluation is opt-in and requires that environment variable.',
    );
  return { apiKey, model: DECISIONS_MODEL };
}

function safeSuggestion(item, suggestion) {
  const choice = suggestion?.choice == null ? null : String(suggestion.choice);
  const intakePaths = [
    ...new Set(
      (suggestion?.evidenceSources ?? [])
        .filter((source) => source?.basis === 'intake' && typeof source.path === 'string')
        .map((source) => source.path),
    ),
  ];
  const probability = safeMetric(suggestion?.probability);
  const confidence = safeMetric(suggestion?.confidence);
  const margin = safeMetric(suggestion?.margin);
  const evidenceProbability = safeMetric(suggestion?.evidenceProbability);
  return {
    key: item.key,
    choice,
    basis:
      suggestion?.basis === 'intake' || suggestion?.basis === 'tni_rule'
        ? suggestion.basis
        : 'none',
    ...(suggestion?.intakePath ? { intakePath: String(suggestion.intakePath) } : {}),
    ...(intakePaths.length ? { intakePaths } : {}),
    ...(probability != null ? { probability } : {}),
    ...(confidence != null ? { confidence } : {}),
    ...(margin != null ? { margin } : {}),
    ...(evidenceProbability != null ? { evidenceProbability } : {}),
    ...(confidence != null && typeof suggestion?.autoOk === 'boolean'
      ? { autoOk: suggestion.autoOk }
      : {}),
  };
}

export function safeLiveResult(entries, providerCases, { provider = 'luna' } = {}) {
  return {
    version: 1,
    provider,
    cases: entries.map((entry, index) => {
      const run = providerCases[index] ?? {};
      const suggestions = Array.isArray(run.suggestions) ? run.suggestions : [];
      const byKey = new Map(suggestions.map((value) => [value?.key, value]));
      return {
        id: entry.id,
        status: run.failed ? 'error' : 'ok',
        suggestions: entry.items
          .filter((item) => byKey.has(item.key))
          .map((item) => safeSuggestion(item, byKey.get(item.key))),
        timingMs: Number.isFinite(run.timingMs) ? Math.max(0, Math.round(run.timingMs)) : null,
        usage: Object.fromEntries(
          USAGE_METRICS.map((metric) => [metric, run.failed ? null : safeMetric(run[metric])]),
        ),
      };
    }),
  };
}

async function runPageProvider(entries, { clock, provider, suggest }) {
  const runs = [];
  for (const entry of entries) {
    const started = clock.now();
    try {
      const collected = collectItems([{ unknown: providerItems(entry) }]);
      // As the panel does: choices naming the client go as placeholders and come back as the page's.
      const named = pseudonymizeChoices(collected.items, entry.context?.record);
      const blocked = [...collected.blocked, ...named.held].map((item) => ({
        ...item,
        choice: null,
        leave: true,
        basis: 'none',
        intakePath: null,
      }));
      const result = named.items.length
        ? await suggest(named.items, providerContext(entry))
        : { suggestions: [], tokensIn: 0, tokensOut: 0 };
      const suggestions = [
        ...blocked,
        ...(Array.isArray(result?.suggestions) ? result.suggestions.map(named.restore) : []),
      ];
      runs.push({
        suggestions,
        timingMs: clock.now() - started,
        ...Object.fromEntries(
          USAGE_METRICS.map((metric) => [metric, safeMetric(result?.[metric])]),
        ),
      });
    } catch {
      // Never expose provider errors because they may contain prompts, intake values or keys.
      runs.push({
        failed: true,
        suggestions: [],
        timingMs: clock.now() - started,
        tokensIn: null,
        tokensOut: null,
      });
    }
  }
  return safeLiveResult(entries, runs, { provider });
}

export async function runProvider(
  entries,
  { env = process.env, clock = performance, call = callModel, config = lunaConfig(env) } = {},
) {
  return runPageProvider(entries, {
    clock,
    provider: 'luna',
    suggest: (items, context) => suggestLuna(items, context, config, { call }),
  });
}

/**
 * @param {Array<{id: string, items: object[], context: object}>} entries
 * @param {{env?: NodeJS.ProcessEnv, clock?: Pick<typeof performance, 'now'>,
 *   call?: typeof callDecisions, config?: import('../src/ai/decisions/policy.js').DecisionsConfig,
 *   thresholds?: Partial<import('../src/ai/decisions/policy.js').DecisionsThresholds>}} [options]
 */
export async function runDecisionsProvider(
  entries,
  {
    env = process.env,
    clock = performance,
    call = callDecisions,
    config = decisionsConfig(env),
    thresholds,
  } = {},
) {
  return runPageProvider(entries, {
    clock,
    provider: 'decisions',
    suggest: (items, context) => suggestWithDecisions(items, context, config, { call, thresholds }),
  });
}

function choiceOf(answer) {
  return answer?.choice == null ? null : tidy(answer.choice);
}

function casesById(result) {
  return new Map((result?.cases ?? []).map((value) => [value?.id, value]));
}

function expectedMap(entry) {
  return new Map(entry.expected.map((value) => [value.key, value]));
}

function resultMap(resultCase) {
  return new Map(
    (Array.isArray(resultCase?.suggestions) ? resultCase.suggestions : []).map((value) => [
      value?.key,
      value,
    ]),
  );
}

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
    fail('Saved AI evaluation results must be version 1 with cases.');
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

// The claims-box review and the driver-name check (audit 2026-11-07, AI-06: they had no evaluation).
// Their flags and guesses only are kept and scored: no line text, explanation or prompt.
const NOTE_FLAGS = ['ntl', 'coverageChange', 'generalLiability'];
const NOTE_NUMBERS = ['businessYears', 'businessSince'];

function readSet(file, label, checkEntry) {
  return readCaseFile(file, label, (entry) => {
    if (typeof entry.expertReviewed !== 'boolean')
      fail(`${label} case ${entry.id} must set expertReviewed to a boolean.`);
    if (
      !entry.record ||
      typeof entry.record !== 'object' ||
      !Array.isArray(entry.expected) ||
      !entry.expected.length
    )
      fail(`${label} case ${entry.id} is missing its record or expected answers.`);
    checkEntry(entry);
  });
}

export function readNotesCases(file = DEFAULT_NOTES_PATH) {
  return readSet(file, 'Claims-box', (entry) => {
    const lines = noteLines(intakeNotes(entry.record));
    for (const x of entry.expected) {
      if (!lines.includes(x?.line))
        fail(`Claims-box case ${entry.id} expects a line the review would not send.`);
      if (!NOTE_FLAGS.every((k) => typeof x[k] === 'boolean'))
        fail(`Claims-box case ${entry.id} must give every flag as a boolean.`);
      if (NOTE_NUMBERS.some((k) => x[k] !== undefined && x[k] !== null && !Number.isInteger(x[k])))
        fail(`Claims-box case ${entry.id} has an invalid year.`);
    }
  });
}

export function readNamesCases(file = DEFAULT_NAMES_PATH) {
  return readSet(file, 'Driver-name', (entry) => {
    const sent = new Set(buildNameReview(entry.record)?.ids ?? []);
    for (const x of entry.expected) {
      if (!sent.has(`d${x?.driver}`))
        fail(`Driver-name case ${entry.id} expects a driver the check would not send.`);
      if (!NAME_GUESSES.includes(x.guess))
        fail(`Driver-name case ${entry.id} has an invalid guess.`);
    }
  });
}

async function runEach(entries, ask, clock) {
  const out = [];
  for (const entry of entries) {
    const started = clock.now();
    try {
      out.push({
        id: entry.id,
        status: 'ok',
        ...(await ask(entry)),
        timingMs: Math.max(0, Math.round(clock.now() - started)),
      });
    } catch {
      // Never expose provider errors: they may contain prompts or keys.
      out.push({
        id: entry.id,
        status: 'error',
        timingMs: Math.max(0, Math.round(clock.now() - started)),
      });
    }
  }
  return { cases: out };
}

/**
 * @typedef {{id: string, record: object}} ReviewCase
 * @typedef {{config?: import('../src/ai/decisions/policy.js').DecisionsConfig,
 *   clock?: Pick<typeof performance, 'now'>}} ReviewOptions
 * @typedef {ReviewOptions & {call?: typeof callModel}} LunaOptions
 * @typedef {ReviewOptions & {call?: typeof callDecisions}} DecisionsOptions
 */

function runReview(entries, { call, config, clock }, build, parse, summarize) {
  return runEach(
    entries,
    async (entry) => {
      const review = build(entry.record);
      if (!review) return summarize([]);
      const reply = await call({ apiKey: config.apiKey, proxy: config.proxy, body: review.body });
      return summarize(parse(reply, review));
    },
    clock,
  );
}

const noteFields = [...NOTE_FLAGS, ...NOTE_NUMBERS];
function noteResult(line, index) {
  const fields = Object.fromEntries(noteFields.map((key) => [key, line[key]]));
  return { index, ...fields };
}

/**
 * @param {ReviewCase[]} entries
 * @param {LunaOptions} [options]
 */
export function runNotes(entries, { call = callModel, config, clock = performance } = {}) {
  return runReview(
    entries,
    { call, config, clock },
    buildNotesReview,
    parseNotesReview,
    (results) => ({ lines: results.map(noteResult) }),
  );
}

/**
 * @param {ReviewCase[]} entries
 * @param {LunaOptions} [options]
 */
export function runNames(entries, { call = callModel, config, clock = performance } = {}) {
  return runReview(
    entries,
    { call, config, clock },
    buildNameReview,
    parseNameReview,
    (results) => ({ guesses: results.map((x) => ({ driver: x.index, guess: x.guess })) }),
  );
}

/**
 * @param {ReviewCase[]} entries
 * @param {DecisionsOptions & {thresholds?: Partial<import('../src/ai/decisions/policy.js').DecisionsThresholds>}} [options]
 */
export function runDecisionsNotes(
  entries,
  { call = callDecisions, config, clock = performance, thresholds } = {},
) {
  return runReview(
    entries,
    { call, config, clock },
    buildDecisionsNotesRequest,
    (reply, review) => parseDecisionsNotesResponse(reply, review, { thresholds }),
    (results) => ({
      lines: results.map((x, index) => ({
        ...noteResult(x, index),
        ...(typeof x.yearsStated === 'boolean' ? { yearsStated: x.yearsStated } : {}),
      })),
    }),
  );
}

/**
 * @param {ReviewCase[]} entries
 * @param {DecisionsOptions & {threshold?: number}} [options]
 */
export function runDecisionsNames(
  entries,
  { call = callDecisions, config, clock = performance, threshold } = {},
) {
  return runReview(
    entries,
    { call, config, clock },
    buildDecisionsNameRequest,
    (reply, review) => parseDecisionsNameResponse(reply, review, { threshold }),
    (results) => ({
      guesses: results.map((x) => ({
        driver: x.index,
        guess: x.guess,
        ...(safeMetric(x.probability) != null ? { probability: x.probability } : {}),
        ...(safeMetric(x.confidence) != null ? { confidence: x.confidence } : {}),
      })),
    }),
  );
}

function scoreReviews(result, entries, passes) {
  const byId = casesById(result);
  const cases = [];
  let serviceErrors = 0;
  for (const entry of entries) {
    const run = byId.get(entry.id);
    let status;
    if (run?.status === 'ok') {
      status = passes(entry, run) ? 'pass' : 'fail';
    } else {
      serviceErrors++;
      status = run ? 'service-error' : 'missing';
    }
    cases.push({ id: entry.id, status });
  }
  const expertReviewedCases = entries.filter((entry) => entry.expertReviewed === true).length;
  return { cases, summary: { serviceErrors, expertReviewedCases, calibration: 'not measured' } };
}

export function scoreNotes(result, entries) {
  const flags = Object.fromEntries(
    NOTE_FLAGS.map((k) => [
      k,
      { expectedTrue: 0, truePositives: 0, falsePositives: 0, falseNegatives: 0 },
    ]),
  );
  let lines = 0,
    correctLines = 0,
    numbers = 0,
    correctNumbers = 0;
  const { cases, summary } = scoreReviews(result, entries, (entry, run) => {
    const sent = noteLines(intakeNotes(entry.record));
    let pass = true;
    for (const x of entry.expected) {
      lines++;
      const index = sent.indexOf(x.line);
      const got = (run.lines ?? []).find((l) => l?.index === index);
      let right = !!got;
      for (const k of NOTE_FLAGS) {
        const f = flags[k],
          said = got?.[k] === true;
        if (x[k]) {
          f.expectedTrue++;
          if (said) f.truePositives++;
          else {
            f.falseNegatives++;
            right = false;
          }
        } else if (said) {
          f.falsePositives++;
          right = false;
        }
      }
      for (const k of NOTE_NUMBERS) {
        if (x[k] === undefined) continue;
        numbers++;
        if (got?.[k] === x[k]) correctNumbers++;
        else right = false;
      }
      if (right) correctLines++;
      else pass = false;
    }
    return pass;
  });
  return {
    cases,
    aggregate: {
      lines,
      correctLines,
      lineAccuracy: lines ? correctLines / lines : null,
      flags,
      numbers,
      correctNumbers,
      ...summary,
    },
  };
}

export function scoreNames(result, entries) {
  let names = 0,
    correct = 0,
    opposite = 0,
    unclearWhenClear = 0,
    guessedWhenUnclear = 0;
  const { cases, summary } = scoreReviews(result, entries, (entry, run) => {
    let pass = true;
    for (const x of entry.expected) {
      names++;
      const got = (run.guesses ?? []).find((g) => g?.driver === x.driver)?.guess ?? null;
      if (got === x.guess) {
        correct++;
        continue;
      }
      pass = false;
      // A female name guessed male (or the other way) is the costly mistake; the agent is asked either way.
      if (x.guess !== 'unclear' && got !== 'unclear' && got !== null) opposite++;
      else if (x.guess !== 'unclear' && got === 'unclear') unclearWhenClear++;
      else if (x.guess === 'unclear' && got !== null) guessedWhenUnclear++;
    }
    return pass;
  });
  return {
    cases,
    aggregate: {
      names,
      correct,
      accuracy: names ? correct / names : null,
      opposite,
      unclearWhenClear,
      guessedWhenUnclear,
      ...summary,
    },
  };
}

// Saved model answers, by the request they answered: a live run keeps them (--responses), and a
// replay gives today's code the answer to the same request, or nothing for one built differently.
// Only the response envelope is kept (OpenAI Decisions: model, answers, usage; Luna Responses:
// status, model, output, usage). The cases are synthetic.
export const requestKey = (body) => createHash('sha256').update(JSON.stringify(body)).digest('hex');

export function savingCall(call, store) {
  return async (args) => {
    const json = await call(args);
    store[requestKey(args.body)] =
      json && typeof json === 'object' && Array.isArray(json.answers)
        ? { model: json.model, answers: json.answers, ...(json.usage ? { usage: json.usage } : {}) }
        : { status: json?.status, model: json?.model, output: json?.output, usage: json?.usage };
    return json;
  };
}

export function replayCall(store) {
  return async ({ body }) => {
    const saved = store[requestKey(body)];
    if (!saved) throw new Error('not in the saved responses: run live again');
    return structuredClone(saved);
  };
}

function itemMatches(answer, prediction) {
  if (!prediction) return false;
  const expectedChoice = choiceOf(answer);
  const actualChoice = choiceOf(prediction);
  return expectedChoice === actualChoice && prediction.basis === answer.basis;
}

function providerLeaveRate(result, entries) {
  const byId = casesById(result);
  let present = 0;
  let left = 0;
  for (const entry of entries) {
    const resultCase = byId.get(entry.id);
    if (!resultCase || resultCase.status !== 'ok') continue;
    const actual = resultMap(resultCase);
    for (const [key] of expectedMap(entry)) {
      if (!actual.has(key)) continue;
      present++;
      if (actual.get(key)?.choice == null) left++;
    }
  }
  return present ? left / present : null;
}

function providerStats({ aggregate, notes, names }, leaveRate, estimatedCostUsd) {
  return {
    choiceAccuracy: aggregate.choiceAccuracy,
    abstentionCorrectness: aggregate.abstentionCorrectness,
    falsePositiveSuggestions: aggregate.falsePositiveSuggestions,
    leaveRate,
    serviceErrors: aggregate.serviceErrors,
    latencyMs: aggregate.timingMs,
    usage: aggregate.usage,
    estimatedCostUsd,
    ...(notes ? { notesLineAccuracy: notes.aggregate.lineAccuracy } : {}),
    ...(names ? { namesAccuracy: names.aggregate.accuracy } : {}),
  };
}

export function compareProviders(
  lunaScored,
  decisionsScored,
  lunaResult,
  decisionsResult,
  entries,
) {
  const lunaCases = casesById(lunaResult);
  const decCases = casesById(decisionsResult);
  let compared = 0;
  let choiceMatches = 0;
  let bothCorrect = 0;
  let lunaOnlyCorrect = 0;
  let decisionsOnlyCorrect = 0;
  let bothWrong = 0;

  for (const entry of entries) {
    const lunaCase = lunaCases.get(entry.id);
    const decCase = decCases.get(entry.id);
    if (!lunaCase || lunaCase.status !== 'ok' || !decCase || decCase.status !== 'ok') continue;
    const lunaActual = resultMap(lunaCase);
    const decActual = resultMap(decCase);
    for (const [key, answer] of expectedMap(entry)) {
      if (!lunaActual.has(key) || !decActual.has(key)) continue;
      compared++;
      const lunaPred = lunaActual.get(key);
      const decPred = decActual.get(key);
      const lunaChoice = choiceOf(lunaPred);
      const decChoice = choiceOf(decPred);
      if (lunaChoice === decChoice) choiceMatches++;
      const lunaOk = itemMatches(answer, lunaPred);
      const decOk = itemMatches(answer, decPred);
      if (lunaOk && decOk) bothCorrect++;
      else if (lunaOk) lunaOnlyCorrect++;
      else if (decOk) decisionsOnlyCorrect++;
      else bothWrong++;
    }
  }

  return {
    luna: providerStats(lunaScored, providerLeaveRate(lunaResult, entries), null),
    decisions: providerStats(
      decisionsScored,
      decisionsScored.aggregate.leaveRate ?? providerLeaveRate(decisionsResult, entries),
      decisionsScored.aggregate.costEstimate?.estimatedUsd ?? null,
    ),
    agreement: {
      compared,
      choiceMatches,
      choiceAgreementRate: compared ? choiceMatches / compared : null,
      bothCorrect,
      lunaOnlyCorrect,
      decisionsOnlyCorrect,
      bothWrong,
    },
  };
}

function fmtPct(value) {
  return value == null ? 'n/a' : `${(value * 100).toFixed(1)}%`;
}

function fmtNum(value) {
  return value == null ? 'n/a' : String(Math.round(value));
}

function fmtUsd(value) {
  return value == null ? 'n/a' : `$${value.toFixed(6)}`;
}

export function formatBakeoffTable(comparison) {
  const { luna, decisions, agreement } = comparison;
  const rows = [
    ['Choice accuracy', fmtPct(luna.choiceAccuracy), fmtPct(decisions.choiceAccuracy)],
    [
      'Abstention correctness',
      fmtPct(luna.abstentionCorrectness),
      fmtPct(decisions.abstentionCorrectness),
    ],
    [
      'False positives',
      String(luna.falsePositiveSuggestions),
      String(decisions.falsePositiveSuggestions),
    ],
    ['Leave rate', fmtPct(luna.leaveRate), fmtPct(decisions.leaveRate)],
    ['Service errors', String(luna.serviceErrors), String(decisions.serviceErrors)],
    ['Avg latency (ms)', fmtNum(luna.latencyMs?.average), fmtNum(decisions.latencyMs?.average)],
    ['Median latency (ms)', fmtNum(luna.latencyMs?.median), fmtNum(decisions.latencyMs?.median)],
    ['Input tokens', fmtNum(luna.usage?.tokensIn), fmtNum(decisions.usage?.tokensIn)],
    ['Output tokens', fmtNum(luna.usage?.tokensOut), fmtNum(decisions.usage?.tokensOut)],
    ['Model calls', fmtNum(luna.usage?.modelCalls), fmtNum(decisions.usage?.modelCalls)],
    ['Est. cost (USD)', fmtUsd(luna.estimatedCostUsd), fmtUsd(decisions.estimatedCostUsd)],
  ];
  if (luna.notesLineAccuracy !== undefined || decisions.notesLineAccuracy !== undefined) {
    rows.push([
      'Notes line accuracy',
      fmtPct(luna.notesLineAccuracy),
      fmtPct(decisions.notesLineAccuracy),
    ]);
  }
  if (luna.namesAccuracy !== undefined || decisions.namesAccuracy !== undefined) {
    rows.push([
      'Driver-name accuracy',
      fmtPct(luna.namesAccuracy),
      fmtPct(decisions.namesAccuracy),
    ]);
  }
  const widths = [
    Math.max(22, ...rows.map((r) => r[0].length)),
    Math.max(12, ...rows.map((r) => r[1].length)),
    Math.max(12, ...rows.map((r) => r[2].length)),
  ];
  const pad = (text, width) => String(text).padEnd(width);
  const line = (a, b, c) =>
    `| ${pad(a, widths[0])} | ${pad(b, widths[1])} | ${pad(c, widths[2])} |`;
  const sep = `|-${'-'.repeat(widths[0])}-|-${'-'.repeat(widths[1])}-|-${'-'.repeat(widths[2])}-|`;
  return [
    'Bakeoff comparison (Luna vs Decisions)',
    line('Metric', 'Luna', 'Decisions'),
    sep,
    ...rows.map(([m, l, d]) => line(m, l, d)),
    `Agreement: ${fmtPct(agreement.choiceAgreementRate)} (${agreement.choiceMatches}/${agreement.compared} items; both ok: ${agreement.bothCorrect}, luna only: ${agreement.lunaOnlyCorrect}, decisions only: ${agreement.decisionsOnlyCorrect}, both wrong: ${agreement.bothWrong})`,
  ].join('\n');
}

function valueAfter(args, flag) {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : null;
}

export function parseArgs(args) {
  const live = args.includes('--live');
  const scorePath = valueAfter(args, '--score');
  const replayPath = valueAfter(args, '--replay');
  const casesPath = valueAfter(args, '--cases') ?? DEFAULT_CASES_PATH;
  const notesPath = valueAfter(args, '--notes-cases') ?? DEFAULT_NOTES_PATH;
  const namesPath = valueAfter(args, '--names-cases') ?? DEFAULT_NAMES_PATH;
  const outPath = valueAfter(args, '--out');
  const responsesPath = valueAfter(args, '--responses');
  const hasProvider = args.includes('--provider');
  const provider = hasProvider ? valueAfter(args, '--provider') : 'luna';
  if (!PROVIDERS.includes(provider))
    fail(`Unsupported --provider "${provider ?? ''}"; choose luna, decisions, or both.`);
  if ([live, Boolean(scorePath), Boolean(replayPath)].filter(Boolean).length !== 1)
    fail(
      'Choose exactly one mode: --live, --replay <responses.json> or --score <saved-result.json>.',
    );
  if (scorePath && outPath) fail('--out is only valid with --live or --replay.');
  if (!live && responsesPath) fail('--responses is only valid with --live.');
  return {
    live,
    scorePath,
    replayPath,
    casesPath,
    notesPath,
    namesPath,
    outPath,
    responsesPath,
    provider,
  };
}

// All three sets' scores; the claims-box and driver-name ones only when the result has them (a saved
// result from before them has page reviews only), their cases read only then.
function scoreAll(result, options, pages) {
  return {
    ...scoreResult(result, pages),
    ...(result.notes ? { notes: scoreNotes(result.notes, readNotesCases(options.notesPath)) } : {}),
    ...(result.names ? { names: scoreNames(result.names, readNamesCases(options.namesPath)) } : {}),
  };
}

function scoreBakeoff(saved, options, pages) {
  const luna = scoreAll(saved.luna, options, pages);
  const decisions = scoreAll(saved.decisions, options, pages);
  const comparison = compareProviders(luna, decisions, saved.luna, saved.decisions, pages);
  return { version: 1, provider: 'both', luna, decisions, comparison };
}

async function runSingleProvider(provider, options, pages, store, { env = process.env } = {}) {
  const notesCases = readNotesCases(options.notesPath);
  const namesCases = readNamesCases(options.namesPath);
  const decisions = provider === 'decisions';
  const pageReview = decisions ? runDecisionsProvider : runProvider;
  const notesReview = decisions ? runDecisionsNotes : runNotes;
  const namesReview = decisions ? runDecisionsNames : runNames;
  const model = decisions ? DECISIONS_MODEL : DEFAULT_MODEL;
  const liveConfig = decisions ? decisionsConfig : lunaConfig;
  const liveCall = decisions ? callDecisions : callModel;
  const call = options.replayPath ? replayCall(store) : savingCall(liveCall, store);
  const config = options.replayPath ? { apiKey: 'replay', model } : liveConfig(env);
  // Each run receives a fresh clone of the same synthetic case data.
  return {
    ...(await pageReview(clone(pages), { call, config })),
    notes: await notesReview(clone(notesCases), { call, config }),
    names: await namesReview(clone(namesCases), { call, config }),
  };
}

async function evaluate(options, pages) {
  const store = options.replayPath ? JSON.parse(fs.readFileSync(options.replayPath, 'utf8')) : {};
  let result;
  if (options.provider === 'both') {
    // Validate OPENAI_API_KEY upfront in live mode before making any paid requests.
    if (options.live) {
      lunaConfig();
      decisionsConfig();
    }
    const luna = await runSingleProvider('luna', options, pages, store);
    const decisions = await runSingleProvider('decisions', options, pages, store);
    result = { version: 1, provider: 'both', luna, decisions };
  } else {
    result = await runSingleProvider(options.provider, options, pages, store);
  }
  if (options.outPath) fs.writeFileSync(options.outPath, JSON.stringify(result, null, 2));
  if (options.responsesPath)
    fs.writeFileSync(options.responsesPath, JSON.stringify(store, null, 2));
  return result;
}

export async function main(args = process.argv.slice(2)) {
  const options = parseArgs(args);
  const pages = readCases(options.casesPath);
  const result = options.scorePath
    ? JSON.parse(fs.readFileSync(options.scorePath, 'utf8'))
    : await evaluate(options, pages);
  const output =
    result?.provider === 'both'
      ? scoreBakeoff(result, options, pages)
      : scoreAll(result, options, pages);
  console.log(JSON.stringify(output, null, 2));
  if ('comparison' in output) console.error(formatBakeoffTable(output.comparison));
  return output;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    // Keep command output free of raw provider errors, prompts, intake text and API keys.
    console.error(
      JSON.stringify({ status: 'error', message: 'AI evaluation could not be completed.' }),
    );
    process.exitCode = 1;
  }
}
