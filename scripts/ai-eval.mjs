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
import {
  DEFAULT_MODEL,
  suggest as suggestLuna,
  callModel,
  buildNameReview,
  NAME_GUESSES,
  noteLines,
} from '../src/ai/luna.js';
import { DECISIONS_MODEL, callDecisions, suggestWithDecisions } from '../src/ai/decisions.js';
import { intakeNotes } from '../src/normalize.js';
import { runPageProvider } from '../src/ai/evaluation/pages.js';
import { scoreResult } from '../src/ai/evaluation/scoring.js';
import { compareProviders, formatBakeoffTable } from '../src/ai/evaluation/compare.js';
import {
  NOTE_FLAGS,
  NOTE_NUMBERS,
  runNotes,
  runNames,
  runDecisionsNotes,
  runDecisionsNames,
  scoreNotes,
  scoreNames,
} from '../src/ai/evaluation/reviews.js';

export { providerItems, providerContext, safeLiveResult } from '../src/ai/evaluation/pages.js';
export {
  CALIBRATION_THRESHOLDS,
  DECISIONS_INPUT_COST_PER_MILLION_USD,
  DECISIONS_OUTPUT_COST_PER_MILLION_USD,
  estimateDecisionsCost,
  computeCalibration,
} from '../src/ai/evaluation/scoring.js';
export {
  scoreResult,
  compareProviders,
  formatBakeoffTable,
  runNotes,
  runNames,
  runDecisionsNotes,
  runDecisionsNames,
  scoreNotes,
  scoreNames,
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_CASES_PATH = path.join(ROOT, 'test/ai-eval/cases.json');
export const DEFAULT_NOTES_PATH = path.join(ROOT, 'test/ai-eval/notes-cases.json');
export const DEFAULT_NAMES_PATH = path.join(ROOT, 'test/ai-eval/names-cases.json');
export const PROVIDERS = Object.freeze(['luna', 'decisions', 'both']);
const isChoice = (value) => value === null || (typeof value === 'string' && value.trim() !== '');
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

/** @param {string[]} args @param {string} flag @returns {string | null} */
function valueAfter(args, flag) {
  const index = args.indexOf(flag);
  if (index < 0) return null;
  const value = args[index + 1];
  if (!value?.trim() || value.startsWith('--')) fail(`${flag} requires a file path.`);
  return value;
}

/** @param {string[]} args */
export function parseArgs(args) {
  const live = args.includes('--live');
  const scorePath = valueAfter(args, '--score');
  const replayPath = valueAfter(args, '--replay');
  const casesPath = valueAfter(args, '--cases') ?? DEFAULT_CASES_PATH;
  const notesPath = valueAfter(args, '--notes-cases') ?? DEFAULT_NOTES_PATH;
  const namesPath = valueAfter(args, '--names-cases') ?? DEFAULT_NAMES_PATH;
  const outPath = valueAfter(args, '--out');
  const responsesPath = valueAfter(args, '--responses');
  const providerIndex = args.indexOf('--provider');
  const provider = providerIndex < 0 ? 'luna' : args[providerIndex + 1];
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
    ...(await pageReview(structuredClone(pages), { call, config })),
    notes: await notesReview(structuredClone(notesCases), { call, config }),
    names: await namesReview(structuredClone(namesCases), { call, config }),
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
