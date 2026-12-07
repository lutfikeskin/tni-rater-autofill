#!/usr/bin/env node
// Live eval cases from the page reviews Luna logged (ai_context): what each group of questions got,
// what Luna answered and checked, and the option the quote ended on. Scores Luna's logged answers
// against them, the baseline another model or prompt is compared with on the same requests. See
// scripts/lib/ai-cases.mjs.
//
//   npm run ai:cases                         # server-data, every period
//   node scripts/ai-cases.mjs server-data [more logs...] [--since 2026-12-01] [--tests reviews/test-intakes.txt]
//                            [--out layouts/ai-cases/cases.json] [--json]
//
// Writes layouts/ai-cases/cases-<date>.json (git-ignored: the requests carry agents' quotes' intake
// facts, redacted as the panel logs them).

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadEvents } from './lib/events.mjs';
import { readTestList, testSessionsOf } from './lib/signals.mjs';
import { aiCases } from './lib/ai-cases.mjs';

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
const valued = new Set(['--since', '--out', '--tests']);
const inputs = args.filter((a, i) => !a.startsWith('--') && !valued.has(args[i - 1]));
if (!inputs.length) inputs.push('server-data');
for (const p of inputs) if (!fs.existsSync(p)) fail(`No usage data at ${p}. Run npm run pull first, or pass exported logs.`);
const since = opt('since');
if (since && Number.isNaN(Date.parse(since))) fail(`--since ${since} is not a date.`);

let testList;
try { testList = readTestList({ tests: opt('tests') }); } catch (err) { fail(err.message); }
if (testList.warning) console.error(`Warning: ${testList.warning}`);
const events = loadEvents(inputs);
let tests;
try { tests = testSessionsOf(events, testList.intakes, { agents: testList.agents }); } catch (err) { fail(`${testList.file ?? 'tests'}: ${err.message}`); }

const { cases, truncated, summary } = aiCases(events, { since, excludeSessions: tests });

let commit = null;
try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* not a checkout */ }

if (args.includes('--json')) {
  console.log(JSON.stringify({ truncated, summary }, null, 1));
} else {
  const out = opt('out') ?? path.join('layouts', 'ai-cases', `cases-${new Date().toISOString().slice(0, 10)}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ kind: 'ai-live-cases', version: 1, builtAt: new Date().toISOString(), commit, since, truncated, summary, cases }));
  const pct = (x) => (x == null ? '–' : `${(x * 100).toFixed(1)}%`);
  const p = summary.picked;
  console.log(`${out}  (${cases.length} groups, ${summary.fields} questions, ${summary.expected} with the quote's answer; `
    + `Luna's picks ${pct(p.accuracy.rate)} right on ${p.right + p.wrong}, ${summary.leftAnswered} left that the quote answered`
    + `${truncated ? `; ${truncated} groups logged without their request` : ''})`);
}
