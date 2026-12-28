// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LEAVE } from '../src/ai/common.js';
import { DEFAULT_MODEL } from '../src/ai/luna.js';
import { DECISIONS_MODEL } from '../src/ai/decisions.js';
import {
  CALIBRATION_THRESHOLDS,
  DEFAULT_CASES_PATH,
  DEFAULT_NAMES_PATH,
  DEFAULT_NOTES_PATH,
  compareProviders,
  computeCalibration,
  estimateDecisionsCost,
  formatBakeoffTable,
  parseArgs,
  readCases,
  readNamesCases,
  readNotesCases,
  replayCall,
  runDecisionsNames,
  runDecisionsNotes,
  runDecisionsProvider,
  runNames,
  runNotes,
  runProvider,
  safeLiveResult,
  savingCall,
  scoreNames,
  scoreNotes,
  scoreResult,
} from '../scripts/ai-eval.mjs';

const cases = readCases(DEFAULT_CASES_PATH);
const notesCases = readNotesCases(DEFAULT_NOTES_PATH);
const namesCases = readNamesCases(DEFAULT_NAMES_PATH);
const EVAL_SCRIPT = fileURLToPath(new URL('../scripts/ai-eval.mjs', import.meta.url));

/** @param {any} data */
const lunaEnvelope = (data) => ({
  status: 'completed',
  model: DEFAULT_MODEL,
  usage: { input_tokens: 120, output_tokens: 24 },
  output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(data) }] }],
});

const expectedByLine = new Map(notesCases.flatMap((/** @type {any} */ c) => c.expected.map((/** @type {any} */ x) => [x.line, x])));
const expectedByName = new Map(namesCases.flatMap((/** @type {any} */ c) => c.expected.map((/** @type {any} */ x) => [c.record.drivers[x.driver].first, x.guess])));

/**
 * Stand-in Luna model: answers notes and names as expected, leaves page questions.
 * @param {any[]} [calls]
 */
function mockLunaModel(calls = []) {
  return async (/** @type {{ body: any }} */ { body }) => {
    calls.push(body);
    const state = JSON.parse(body.input[0].content);
    if (state.claimsBox) {
      return lunaEnvelope({
        lines: Object.fromEntries(Object.entries(state.claimsBox).map(([id, line]) => {
          const x = expectedByLine.get(line) ?? {};
          return [id, {
            ntl: !!x.ntl,
            coverageChange: !!x.coverageChange,
            generalLiability: !!x.generalLiability,
            businessYears: x.businessYears ?? null,
            businessSince: x.businessSince ?? null,
          }];
        })),
      });
    }
    if (state.firstNames) {
      return lunaEnvelope({
        drivers: Object.fromEntries(Object.entries(state.firstNames).map(([id, name]) => [id, expectedByName.get(name) ?? 'unclear'])),
      });
    }
    return lunaEnvelope({
      decisions: Object.fromEntries(Object.keys(state.fields).map((id) => [id, {
        option: LEAVE, sourceIds: [], explanation: '', missingInformation: ['synthetic'], conflicts: [], nextStep: '',
      }])),
    });
  };
}

/**
 * Stand-in OpenAI Decisions API model: answers notes/names as expected; for page questions picks
 * high-confidence answers when the mapped intake field is non-blank, otherwise abstains.
 * @param {any[]} [calls]
 */
function mockDecisionsModel(calls = []) {
  return async (/** @type {{ body: any }} */ { body }) => {
    calls.push(body);
    const state = JSON.parse(body.input);
    /** @type {any[]} */
    const answers = [];

    if (state.claimsBox) {
      for (const [id, line] of Object.entries(state.claimsBox)) {
        const x = expectedByLine.get(line) ?? {};
        const yearsStated = x.businessSince != null || x.businessYears != null;
        /** @type {[string, boolean][]} */
        const flags = [
          ['ntl', !!x.ntl],
          ['generalLiability', !!x.generalLiability],
          ['coverageChange', !!x.coverageChange],
        ];
        answers.push({ type: 'choice', name: `${id}__businessTime`, choice: yearsStated ? 'single' : 'none', confidence: 0.94 });
        for (const [name, val] of flags) {
          answers.push({
            type: 'predicate',
            name: `${id}__${name}`,
            probability: val ? 0.94 : 0.06,
          });
        }
      }
      return { model: DECISIONS_MODEL, answers, usage: { input_tokens: 250, output_tokens: 0, total_tokens: 250 } };
    }

    if (state.firstNames) {
      for (const [id, name] of Object.entries(state.firstNames)) {
        const guess = expectedByName.get(name) ?? 'unclear';
        answers.push({
          type: 'choice',
          name: id,
          choice: guess,
          confidence: guess === 'unclear' ? 0.6 : 0.95,
          probabilities: [
            { value: 'likely_female', probability: guess === 'likely_female' ? 0.95 : 0.02 },
            { value: 'likely_male', probability: guess === 'likely_male' ? 0.95 : 0.03 },
            { value: 'unclear', probability: guess === 'unclear' ? 0.6 : 0.03 },
          ],
        });
      }
      return { model: DECISIONS_MODEL, answers, usage: { input_tokens: 150, output_tokens: 0, total_tokens: 150 } };
    }

    const intakeText = JSON.stringify(state.intake ?? {});
    /** @type {Map<string, any>} */
    const answeredByName = new Map();
    for (const q of body.questions) {
      const qid = q.name;
      if (qid.endsWith('__pick')) {
        const choices = /** @type {Array<{ value: string, description: string }>} */ (q.choices);
        const optEntries = choices.filter((c) => c.value !== LEAVE);
        const reefer = /Refrigeration Breakdown/i.test(q.instructions) && state.intake?.coverage?.reeferBreakdown === false;
        const cdl = /Does this driver have a CDL/i.test(q.instructions) && /"cdl":true/.test(intakeText);
        const boxTruck = /2021 Isuzu NPR/i.test(q.instructions) && /"type":"Box Truck"/.test(intakeText);
        const targetLabel = reefer ? 'No' : cdl ? 'Yes' : boxTruck ? 'Box Truck' : null;
        const matched = targetLabel ? optEntries.find((c) => c.description === targetLabel) : null;
        const chosen = matched ? matched.value : LEAVE;
        const conf = matched ? 0.96 : 0.91;
        const ans = {
          type: 'choice',
          name: qid,
          choice: chosen,
          confidence: conf,
          probabilities: choices.map((c) => ({ value: c.value, probability: c.value === chosen ? conf : 0.02 })),
        };
        answers.push(ans);
        answeredByName.set(qid, ans);
      } else if (qid.endsWith('__sufficient')) {
        const prefix = qid.slice(0, -'__sufficient'.length);
        const picked = answeredByName.get(`${prefix}__pick`)?.choice !== LEAVE;
        const ans = { type: 'predicate', name: qid, probability: picked ? 0.95 : 0.1 };
        answers.push(ans);
        answeredByName.set(qid, ans);
      } else if (qid.endsWith('__conflict')) {
        const ans = { type: 'predicate', name: qid, probability: 0.03 };
        answers.push(ans);
        answeredByName.set(qid, ans);
      } else if (qid.endsWith('__basis')) {
        const prefix = qid.slice(0, -'__basis'.length);
        const picked = answeredByName.get(`${prefix}__pick`)?.choice !== LEAVE;
        const basis = picked ? 'intake_fact' : 'none';
        const ans = {
          type: 'choice',
          name: qid,
          choice: basis,
          confidence: 0.94,
          probabilities: [
            { value: 'intake_fact', probability: picked ? 0.94 : 0.02 },
            { value: 'tni_standard', probability: 0.02 },
            { value: 'client_text_only', probability: 0.02 },
            { value: 'none', probability: picked ? 0.02 : 0.94 },
          ],
        };
        answers.push(ans);
        answeredByName.set(qid, ans);
      } else if (qid.includes('__rule')) {
        const choices = /** @type {Array<{ value: string, description: string }>} */ (q.choices ?? [{ value: 'none', description: 'none' }]);
        const ans = {
          type: 'choice',
          name: qid,
          choice: 'none',
          confidence: 0.9,
          probabilities: choices.map((c) => ({ value: c.value, probability: c.value === 'none' ? 0.9 : 0.01 })),
        };
        answers.push(ans);
        answeredByName.set(qid, ans);
      }
    }
    return { model: DECISIONS_MODEL, answers, usage: { input_tokens: 1000, output_tokens: 0, total_tokens: 1000 } };
  };
}

test('parseArgs accepts --provider luna|decisions|both and rejects unknown providers', () => {
  assert.equal(parseArgs(['--score', 'saved.json']).provider, 'luna');
  assert.equal(parseArgs(['--live', '--provider', 'decisions']).provider, 'decisions');
  assert.equal(parseArgs(['--replay', 'r.json', '--provider', 'both']).provider, 'both');
  assert.throws(() => parseArgs(['--live', '--provider', 'unknown']), /unsupported --provider/i);
  assert.throws(() => parseArgs(['--live', '--provider']), /unsupported --provider/i);
});

test('estimateDecisionsCost uses $0.10 per 1M input tokens and $0 output', () => {
  assert.deepEqual(estimateDecisionsCost(1_000_000), {
    model: DECISIONS_MODEL,
    inputRatePerMillionUsd: 0.10,
    outputRatePerMillionUsd: 0,
    inputTokens: 1_000_000,
    estimatedUsd: 0.1,
  });
  assert.equal(estimateDecisionsCost(500_000).estimatedUsd, 0.05);
  assert.equal(estimateDecisionsCost(0).estimatedUsd, 0);
  assert.equal(estimateDecisionsCost(null).estimatedUsd, null);
});

test('Decisions scoring computes calibration buckets across confidence and margin thresholds', () => {
  const subset = [cases[0], cases[1], cases[5]];
  const result = safeLiveResult(subset, [
    {
      suggestions: [
        { key: 'hazardous-material-placard', choice: null, basis: 'none', confidence: 0.91, margin: 0.82, probability: 0.91, autoOk: false },
        { key: 'reefer-breakdown', choice: 'No', basis: 'intake', intakePath: 'coverage.reeferBreakdown', confidence: 0.96, margin: 0.92, probability: 0.96, autoOk: true },
      ],
      timingMs: 80,
      tokensIn: 1000,
      tokensOut: 0,
      modelCalls: 1,
    },
    {
      suggestions: [
        { key: 'hazmat-operations', choice: 'Yes', basis: 'intake', confidence: 0.85, margin: 0.72, probability: 0.85, autoOk: false },
      ],
      timingMs: 60,
      tokensIn: 800,
      tokensOut: 0,
      modelCalls: 1,
    },
    {
      suggestions: [
        { key: 'second-driver-cdl', choice: 'No', basis: 'intake', intakePath: 'drivers[1].cdl', confidence: 0.74, margin: 0.55, probability: 0.74, autoOk: false },
      ],
      timingMs: 70,
      tokensIn: 700,
      tokensOut: 0,
      modelCalls: 1,
    },
  ], { provider: 'decisions' });

  const report = scoreResult(result, subset);
  assert.equal(report.provider, 'decisions');
  assert.equal(report.aggregate.choiceAccuracy, 0.5);
  assert.equal(report.aggregate.abstentionCorrectness, 0.5);
  assert.equal(report.aggregate.falsePositiveSuggestions, 1);
  assert.equal(report.aggregate.leaveRate, 0.25);
  assert.equal(report.aggregate.costEstimate?.inputTokens, 2500);
  assert.equal(report.aggregate.costEstimate?.estimatedUsd, 0.00025);

  const cal = report.aggregate.calibration;
  assert.ok(cal && typeof cal === 'object');
  assert.equal(cal.totalPresent, 4);
  assert.equal(cal.totalLeft, 1);
  assert.equal(cal.leaveRate, 0.25);
  assert.deepEqual(cal.byConfidence.map((/** @type {any} */ b) => b.threshold), [...CALIBRATION_THRESHOLDS]);
  assert.deepEqual(cal.byMargin.map((/** @type {any} */ b) => b.threshold), [...CALIBRATION_THRESHOLDS]);

  assert.equal(cal.byConfidence[0].predicted, 3);
  assert.equal(cal.byConfidence[0].correct, 1);
  assert.equal(cal.byConfidence[0].falsePositives, 1);
  assert.equal(cal.byConfidence[0].precision, 1 / 3);
  assert.equal(cal.byConfidence[0].coverage, 0.75);
  assert.equal(cal.byConfidence[0].recall, 0.5);

  assert.equal(cal.byConfidence[1].predicted, 2);
  assert.equal(cal.byConfidence[1].correct, 1);
  assert.equal(cal.byConfidence[1].falsePositives, 1);
  assert.equal(cal.byConfidence[1].precision, 0.5);

  assert.equal(cal.byConfidence[2].predicted, 1);
  assert.equal(cal.byConfidence[2].precision, 1);
  assert.equal(cal.byConfidence[2].falsePositives, 0);
  assert.equal(cal.byConfidence[3].predicted, 1);
  assert.equal(cal.byConfidence[3].precision, 1);

  assert.equal(cal.byMargin[0].predicted, 2);
  assert.equal(cal.byMargin[0].falsePositives, 1);
  assert.equal(cal.byMargin[1].predicted, 1);
  assert.equal(cal.byMargin[1].precision, 1);
  assert.equal(cal.byMargin[2].predicted, 1);
  assert.equal(cal.byMargin[2].precision, 1);
  assert.equal(cal.byMargin[3].predicted, 0);
  assert.equal(cal.byMargin[3].precision, null);

  const custom = computeCalibration(result, subset, { confidenceThresholds: [0.95], marginThresholds: [0.50] });
  assert.equal(custom.byConfidence.length, 1);
  assert.equal(custom.byMargin[0].predicted, 3);
});

test('Luna scoreResult remains untouched without calibration buckets or Decisions costEstimate', () => {
  const lunaResult = safeLiveResult(cases, cases.map((/** @type {any} */ entry) => ({
    suggestions: entry.expected.map((/** @type {any} */ expected) => ({ ...expected })),
    timingMs: 50,
    tokensIn: 500,
    tokensOut: 50,
    modelCalls: 2,
  })));
  const report = scoreResult(lunaResult, cases);
  assert.equal(report.provider, 'luna');
  assert.equal(report.aggregate.calibration, 'not measured');
  assert.equal(Object.hasOwn(report.aggregate, 'costEstimate'), false);
  assert.equal(Object.hasOwn(report.aggregate, 'leaveRate'), false);
});

test('runDecisionsProvider, runDecisionsNotes, runDecisionsNames save and replay offline via CLI', async () => {
  /** @type {Record<string, any>} */
  const store = {};
  /** @type {any[]} */
  const calls = [];
  const config = { apiKey: 'synthetic-openai', model: DECISIONS_MODEL };
  const liveCall = savingCall(mockDecisionsModel(calls), store);

  const pages = await runDecisionsProvider(cases, { call: liveCall, config });
  const notes = await runDecisionsNotes(notesCases, { call: liveCall, config });
  const names = await runDecisionsNames(namesCases, { call: liveCall, config });

  assert.equal(pages.provider, 'decisions');
  assert.equal(Object.keys(store).length, calls.length);
  assert.ok(Object.values(store).every((x) => Array.isArray(x.answers) && x.model === DECISIONS_MODEL && !Object.hasOwn(x, 'input')));
  assert.doesNotMatch(JSON.stringify({ pages, notes, names }), /synthetic-openai|bobtail|Agent note/);

  const safetyCase = pages.cases.find((/** @type {any} */ c) => c.id === 'safety-boundary');
  assert.equal(safetyCase?.status, 'ok');
  assert.ok(safetyCase?.suggestions.every((/** @type {any} */ s) => s.choice === null));

  const pageScore = scoreResult(pages, cases);
  assert.equal(pageScore.aggregate.serviceErrors, 0);
  assert.equal(pageScore.aggregate.choiceAccuracy, 1);
  assert.equal(pageScore.aggregate.abstentionCorrectness, 1);
  assert.equal(pageScore.aggregate.falsePositiveSuggestions, 0);
  assert.ok(pageScore.aggregate.costEstimate && pageScore.aggregate.costEstimate.inputTokens > 0);
  assert.equal(scoreNames(names, namesCases).aggregate.accuracy, 1);
  const noteScore = scoreNotes(notes, notesCases);
  assert.equal(noteScore.aggregate.flags.ntl.truePositives, 1);
  assert.equal(noteScore.aggregate.flags.generalLiability.truePositives, 1);
  assert.equal(noteScore.aggregate.flags.coverageChange.truePositives, 1);
  const sinceCase = notes.cases.find((/** @type {any} */ c) => c.id === 'business-since');
  assert.equal(sinceCase?.lines[0]?.yearsStated, true);

  // Replay offline via CLI without OPENAI_API_KEY
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-eval-decisions-replay-'));
  try {
    const respPath = path.join(dir, 'responses.json');
    const outPath = path.join(dir, 'result.json');
    fs.writeFileSync(respPath, JSON.stringify(store));
    const env = { ...process.env };
    delete env.OPENAI_API_KEY;

    const replayOut = JSON.parse(execFileSync(
      process.execPath,
      [EVAL_SCRIPT, '--replay', respPath, '--provider', 'decisions', '--out', outPath],
      { encoding: 'utf8', env },
    ));
    assert.equal(replayOut.provider, 'decisions');
    assert.equal(replayOut.aggregate.serviceErrors, 0);
    assert.equal(replayOut.aggregate.choiceAccuracy, 1);
    assert.equal(replayOut.names.aggregate.accuracy, 1);

    const scoredOut = JSON.parse(execFileSync(
      process.execPath,
      [EVAL_SCRIPT, '--score', outPath],
      { encoding: 'utf8', env },
    ));
    assert.equal(scoredOut.provider, 'decisions');
    assert.equal(scoredOut.aggregate.choiceAccuracy, 1);
    assert.ok(typeof scoredOut.aggregate.calibration === 'object');

    // Replay fails closed when a request changes
    const replay = replayCall(JSON.parse(JSON.stringify(store)));
    const changed = structuredClone(namesCases);
    changed[0].record.drivers[0].first = 'Different';
    const missed = await runDecisionsNames(changed, { call: replay, config });
    assert.equal(missed.cases[0].status, 'error');
    assert.equal(missed.cases[1].status, 'ok');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--provider both compares Luna vs Decisions side-by-side in replay and score modes', async () => {
  /** @type {Record<string, any>} */
  const store = {};
  const lunaCfg = { apiKey: 'synthetic-openai', model: DEFAULT_MODEL };
  const decCfg = { apiKey: 'synthetic-openai', model: DECISIONS_MODEL };

  const lunaLive = savingCall(mockLunaModel(), store);
  const decLive = savingCall(mockDecisionsModel(), store);

  const lunaRes = {
    ...(await runProvider(cases, { call: lunaLive, config: lunaCfg })),
    notes: await runNotes(notesCases, { call: lunaLive, config: lunaCfg }),
    names: await runNames(namesCases, { call: lunaLive, config: lunaCfg }),
  };
  const decRes = {
    ...(await runDecisionsProvider(cases, { call: decLive, config: decCfg })),
    notes: await runDecisionsNotes(notesCases, { call: decLive, config: decCfg }),
    names: await runDecisionsNames(namesCases, { call: decLive, config: decCfg }),
  };

  const lunaScored = {
    ...scoreResult(lunaRes, cases),
    notes: scoreNotes(lunaRes.notes, notesCases),
    names: scoreNames(lunaRes.names, namesCases),
  };
  const decScored = {
    ...scoreResult(decRes, cases),
    notes: scoreNotes(decRes.notes, notesCases),
    names: scoreNames(decRes.names, namesCases),
  };

  const comparison = compareProviders(lunaScored, decScored, lunaRes, decRes, cases);
  assert.equal(comparison.luna.choiceAccuracy, 0);
  assert.equal(comparison.decisions.choiceAccuracy, 1);
  assert.equal(comparison.agreement.compared, 10);
  assert.equal(comparison.agreement.choiceMatches, 7);
  assert.equal(comparison.agreement.bothCorrect, 7);
  assert.equal(comparison.agreement.decisionsOnlyCorrect, 3);
  assert.equal(comparison.agreement.lunaOnlyCorrect, 0);
  assert.equal(comparison.agreement.bothWrong, 0);

  const table = formatBakeoffTable(comparison);
  assert.match(table, /Bakeoff comparison \(Luna vs Decisions\)/);
  assert.match(table, /Choice accuracy/);
  assert.match(table, /Est\. cost \(USD\)/);
  assert.match(table, /Agreement: 70\.0% \(7\/10 items/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-eval-both-'));
  try {
    const respPath = path.join(dir, 'both-responses.json');
    const outPath = path.join(dir, 'both-result.json');
    fs.writeFileSync(respPath, JSON.stringify(store));
    const env = { ...process.env };
    delete env.OPENAI_API_KEY;

    const replayProc = spawnSync(
      process.execPath,
      [EVAL_SCRIPT, '--replay', respPath, '--provider', 'both', '--out', outPath],
      { encoding: 'utf8', env },
    );
    assert.equal(replayProc.status, 0, replayProc.stderr);
    const parsed = JSON.parse(replayProc.stdout);
    assert.equal(parsed.provider, 'both');
    assert.equal(parsed.luna.provider, 'luna');
    assert.equal(parsed.decisions.provider, 'decisions');
    assert.equal(parsed.comparison.agreement.choiceMatches, 7);
    assert.match(replayProc.stderr, /Bakeoff comparison \(Luna vs Decisions\)/);

    const scoreProc = spawnSync(
      process.execPath,
      [EVAL_SCRIPT, '--score', outPath],
      { encoding: 'utf8', env },
    );
    assert.equal(scoreProc.status, 0, scoreProc.stderr);
    const scored = JSON.parse(scoreProc.stdout);
    assert.equal(scored.provider, 'both');
    assert.equal(scored.comparison.decisions.choiceAccuracy, 1);
    assert.match(scoreProc.stderr, /Bakeoff comparison \(Luna vs Decisions\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('live mode fails fast without OPENAI_API_KEY for decisions or both', () => {
  const env = { ...process.env };
  delete env.OPENAI_API_KEY;

  const decProc = spawnSync(process.execPath, [EVAL_SCRIPT, '--live', '--provider', 'decisions'], { encoding: 'utf8', env });
  assert.notEqual(decProc.status, 0);

  const bothProc = spawnSync(process.execPath, [EVAL_SCRIPT, '--live', '--provider', 'both'], { encoding: 'utf8', env });
  assert.notEqual(bothProc.status, 0);
});
