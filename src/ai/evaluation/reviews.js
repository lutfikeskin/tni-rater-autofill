import {
  callModel,
  buildNotesReview,
  parseNotesReview,
  buildNameReview,
  parseNameReview,
  noteLines,
} from '../luna.js';
import {
  callDecisions,
  buildDecisionsNotesRequest,
  parseDecisionsNotesResponse,
  buildDecisionsNameRequest,
  parseDecisionsNameResponse,
} from '../decisions.js';
import { intakeNotes } from '../../normalize.js';
import { safeMetric, casesById } from './results.js';

// The claims-box review and the driver-name check (audit 2026-11-07, AI-06: they had no evaluation).
// Their flags and guesses only are kept and scored: no line text, explanation or prompt.
export const NOTE_FLAGS = ['ntl', 'coverageChange', 'generalLiability'];
export const NOTE_NUMBERS = ['businessYears', 'businessSince'];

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
 * @typedef {{config?: import('../decisions/policy.js').DecisionsConfig,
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
 * @param {DecisionsOptions & {thresholds?: Partial<import('../decisions/policy.js').DecisionsThresholds>}} [options]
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
