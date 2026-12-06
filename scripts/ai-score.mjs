#!/usr/bin/env node
// The AI assistant's scorecard: every question Luna's page reviews answered or left, scored by exact
// match against the answer the quote kept. Coverage against accuracy by evidence tier, by carrier,
// policy and prompt, build and control; why questions were left; wrong picks; and left questions the
// quotes answer the same way. See scripts/lib/ai-score.mjs.
//
//   npm run ai:score                         # server-data, every period
//   node scripts/ai-score.mjs server-data [more logs...] [--since 2026-11-01] [--tests reviews/test-intakes.txt]
//                            [--save before.json] [--against before.json] [--max-drop 5] [--json] [--out file.md]
//
// --save keeps the numbers (no labels or values) to compare with later: save before a prompt, policy
// or model change and run again after it with --against. --max-drop <points> exits 1 when accuracy
// fell by more than that many percentage points against the saved run.
//
// Writes reviews/ai-score-<date>.md (git-ignored: the labels are agents' quotes' questions).

import fs from 'node:fs';
import path from 'node:path';
import { loadEvents } from './lib/events.mjs';
import { readTestList, testSessionsOf } from './lib/signals.mjs';
import { aiScore, compareScores, markdown } from './lib/ai-score.mjs';

const args = process.argv.slice(2);
/** @param {string} msg @returns {never} */
const fail = (msg) => { console.error(msg); process.exit(1); };
/** @param {string} name */
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return null;
  if (args[i + 1] === undefined || args[i + 1].startsWith('--')) fail(`--${name} needs a value.`);
  return args[i + 1];
};
const valued = new Set(['--since', '--out', '--tests', '--save', '--against', '--max-drop']);
const inputs = args.filter((a, i) => !a.startsWith('--') && !valued.has(args[i - 1]));
if (!inputs.length) inputs.push('server-data');
for (const p of inputs) if (!fs.existsSync(p)) fail(`No usage data at ${p}. Run npm run pull first, or pass exported logs.`);
const since = opt('since');
if (since && Number.isNaN(Date.parse(since))) fail(`--since ${since} is not a date.`);
const maxDropArg = opt('max-drop');
const maxDrop = maxDropArg == null ? null : Number(maxDropArg);
if (maxDrop != null && !(maxDrop >= 0)) fail(`--max-drop ${maxDropArg} is not a number of points.`);
const againstFile = opt('against');
if (maxDrop != null && !againstFile) fail('--max-drop needs --against <saved run>.');

let testList;
try { testList = readTestList({ tests: opt('tests') }); } catch (err) { fail(err.message); }
if (testList.warning) console.error(`Warning: ${testList.warning}`);
const events = loadEvents(inputs);
let tests;
try { tests = testSessionsOf(events, testList.intakes, { agents: testList.agents }); } catch (err) { fail(`${testList.file ?? 'tests'}: ${err.message}`); }

const { summary } = aiScore(events, { since, excludeSessions: tests });

let comparison = null;
if (againstFile) {
  if (!fs.existsSync(againstFile)) fail(`--against ${againstFile}: no such file.`);
  let before;
  try { before = JSON.parse(fs.readFileSync(againstFile, 'utf8')); } catch (err) { fail(`${againstFile}: ${err.message}`); }
  if (before?.kind !== 'ai-score' || !before.summary?.overall) fail(`${againstFile} is not a saved scorecard (--save).`);
  comparison = compareScores(before.summary, summary, { maxDrop });
}

const saveFile = opt('save');
if (saveFile) {
  // Numbers only: no question labels, picks or answers.
  const { wrongs, candidates, ...numbers } = summary;
  fs.mkdirSync(path.dirname(path.resolve(saveFile)), { recursive: true });
  fs.writeFileSync(saveFile, JSON.stringify({ kind: 'ai-score', savedAt: new Date().toISOString(), since, summary: { ...numbers, wrongs: [], candidates: [] } }, null, 1));
}

if (args.includes('--json')) {
  console.log(JSON.stringify({ summary, comparison }, null, 1));
} else {
  const out = opt('out') ?? path.join('reviews', `ai-score-${new Date().toISOString().slice(0, 10)}.md`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, markdown(summary, { noTestList: !!testList.warning, since, comparison }));
  const o = summary.overall;
  const pct = (x) => (x == null ? '–' : `${(x * 100).toFixed(1)}%`);
  console.log(`${out}  (${o.reviewed} questions reviewed, coverage ${pct(o.coverage.rate)}, accuracy ${pct(o.accuracy.rate)} on ${o.right + o.wrong} scored picks)`);
}

if (comparison && maxDrop != null) {
  if (comparison.worse) {
    fail(`Accuracy fell more than ${maxDrop} points against ${againstFile}: even the top of today's 95% interval is below the saved accuracy less ${maxDrop}.`);
  }
  if (comparison.accuracy.delta != null && comparison.accuracy.delta * 100 < -maxDrop) {
    console.error(`Accuracy is ${(-comparison.accuracy.delta * 100).toFixed(1)} points lower on ${comparison.scored} scored picks: too few to tell from chance.`);
  }
}
