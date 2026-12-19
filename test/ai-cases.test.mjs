import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { aiCases, scoreCases, withRules } from '../scripts/lib/ai-cases.mjs';
import { rulebookFor } from '../src/ai/tni-rules.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Synthetic quotes: each `e` call is one event a second after the last.
function log() {
  const events = [];
  let t = Date.parse('2026-12-01T12:00:00Z');
  const e = (session, x) => events.push({ id: crypto.randomUUID(), t: new Date(t += 1000).toISOString(), session, intakeId: `intake-${session}`, agent: 'AA', v: '0.9.45', ...x });
  return { events, e };
}
const prog = { carrier: 'progressive', page: 'MoreAboutBusiness', view: 't1' };
const yesNo = { o0: 'Yes', o1: 'No' };
const field = (label, options = yesNo) => ({ label, section: 'Business', current: '', options });
const decide = (option, extra = {}) => ({ option, sourceIds: ['p1'], explanation: '', missingInformation: [], conflicts: [], nextStep: '', ...extra });
const context = (fields, refs, answer, check = null) => ({ ...prog, type: 'ai_context', model: 'gpt-6-luna', policy: 'luna-evidence-v7', promptHash: 'abcdef012345',
  request: { fields, sources: { p1: { basis: 'intake', path: 'business.filings', value: 'No' } } }, refs, answer, check, error: null });

test('each logged group becomes a case whose expected answers are what the quotes kept', () => {
  const { events, e } = log();
  // Luna's pick put in and kept; a question it left that the agent answered.
  e('a', context({ f1: field('Filings required?'), f2: field('Tax exempt?') }, { f1: { q: '1A', key: null }, f2: { q: '2B', key: null } },
    { decisions: { f1: decide('o1'), f2: decide('__leave__', { sourceIds: [] }) } }, { decisions: { f1: { supported: true, gap: '' } } }));
  e('a', { ...prog, type: 'ai_decision', q: '1A', label: 'Filings required?', controlKind: 'radio', decision: 'accepted', choice: 'No', basis: 'intake' });
  e('a', { ...prog, type: 'field_change', q: '2B', label: 'Tax exempt?', kind: 'radio', by: 'agent', from: '', to: 'No' });
  // The check refused a right proposal: the agent picked the same.
  e('b', context({ f1: field('Filings required?') }, { f1: { q: '1A', key: null } },
    { decisions: { f1: decide('o0') } }, { decisions: { f1: { supported: false, gap: 'not stated' } } }));
  e('b', { ...prog, type: 'field_change', q: '1A', label: 'Filings required?', kind: 'radio', by: 'agent', from: '', to: 'Yes' });
  // Supported, not decided on, and the agent ended on the other option: wrong.
  e('c', context({ f1: field('Filings required?') }, { f1: { q: '1A', key: null } },
    { decisions: { f1: decide('o1') } }, { decisions: { f1: { supported: true, gap: '' } } }));
  e('c', { ...prog, type: 'field_change', q: '1A', label: 'Filings required?', kind: 'radio', by: 'agent', from: 'No', to: 'Yes' });
  // A value none of the options read: kept, without an option. A change before the review says nothing.
  e('d', { ...prog, type: 'field_change', q: '3C', label: 'Years in business', kind: 'select', by: 'agent', from: '', to: '1' });
  e('d', context({ f1: field('Years in business', { o0: '0-1', o1: '2-5' }) }, { f1: { q: '3C', key: null } }, { decisions: { f1: decide('o1') } }));
  e('d', { ...prog, type: 'field_change', q: '3C', label: 'Years in business', kind: 'select', by: 'agent', from: '1', to: '6+' });
  // Logged without its request (too large), and a failed review.
  e('f', { ...context({}, {}, null), request: null, truncated: true });
  e('g', { ...context({ f1: field('Filings required?') }, { f1: { q: '1A', key: null } }, null), error: 'The AI assistant timed out.' });

  const { cases, truncated, summary } = aiCases(events);
  assert.equal(truncated, 1);
  const by = Object.fromEntries(cases.map((c) => [c.session, c]));
  assert.deepEqual(by.a.expected, { f1: { option: 'o1', value: 'No', by: 'kept' }, f2: { option: 'o1', value: 'No', by: 'agent' } });
  assert.equal(by.a.questions.f1, 'progressive|MoreAboutBusiness|text:filings required?');
  assert.deepEqual(by.b.expected.f1, { option: 'o0', value: 'Yes', by: 'agent' });
  assert.deepEqual(by.c.expected.f1, { option: 'o0', value: 'Yes', by: 'agent' });
  assert.deepEqual(by.d.expected.f1, { option: null, value: '6+', by: 'agent' });
  assert.deepEqual(by.g.expected, {});
  assert.match(by.a.id, /^[0-9a-f]{12}$/);
  assert.equal(by.a.promptHash, 'abcdef012345');

  assert.deepEqual([summary.groups, summary.failed, summary.fields, summary.expected, summary.offList], [5, 1, 5, 5, 1]);
  assert.deepEqual([summary.proposed.right, summary.proposed.wrong], [2, 1]);
  assert.deepEqual([summary.picked.right, summary.picked.wrong], [1, 1]);
  assert.equal(summary.refusedRight, 1);
  assert.deepEqual([summary.left, summary.leftAnswered], [1, 1]);
});

test('another model is scored on the same cases; test runs and earlier reviews are left out', () => {
  const { events, e } = log();
  e('a', context({ f1: field('Filings required?') }, { f1: { q: '1A', key: null } }, { decisions: { f1: decide('o0') } }));
  e('a', { ...prog, type: 'field_change', q: '1A', label: 'Filings required?', kind: 'radio', by: 'page', from: '', to: 'No' });
  e('t', context({ f1: field('Filings required?') }, { f1: { q: '1A', key: null } }, { decisions: { f1: decide('o1') } }));
  e('t', { ...prog, type: 'field_change', q: '1A', label: 'Filings required?', kind: 'radio', by: 'agent', from: '', to: 'No' });

  const { cases, summary } = aiCases(events, { excludeSessions: new Set(['t']) });
  assert.deepEqual(cases.map((c) => c.session), ['a']);
  assert.deepEqual(cases[0].expected.f1, { option: 'o1', value: 'No', by: 'page' });
  assert.deepEqual([summary.picked.right, summary.picked.wrong], [0, 1]);
  const other = scoreCases(cases, () => ({ decisions: { f1: { option: 'o1' } } }));
  assert.deepEqual([other.picked.right, other.picked.wrong], [1, 0]);
  assert.equal(aiCases(events, { since: '2027-01-01' }).cases.length, 0);
});

test('Luna and Decisions groups are scored apart, and the cross-check by whether its verdicts were right', () => {
  const { events, e } = log();
  const picked = (option) => ({ decisions: { f1: decide(option), f2: decide(option) } });
  const fields = { f1: field('Filings required?'), f2: field('Tax exempt?') };
  const refs = { f1: { q: '1A', key: null }, f2: { q: '2B', key: null } };
  // Luna picked No twice; the cross-check agreed with the first (right) and refused the second (wrong).
  e('a', { ...context(fields, refs, picked('o1')), engine: 'luna', crossCheck: { f1: true, f2: false } });
  e('a', { ...prog, type: 'field_change', q: '1A', label: 'Filings required?', kind: 'radio', by: 'agent', from: '', to: 'No' });
  e('a', { ...prog, type: 'field_change', q: '2B', label: 'Tax exempt?', kind: 'radio', by: 'agent', from: '', to: 'Yes' });
  // Decisions picked Yes on the same questions of another quote, its threshold holding back the second.
  e('b', { ...context(fields, refs, picked('o0'), { decisions: { f1: { supported: true, gap: '' }, f2: { supported: false, gap: 'lowConfidence' } } }), engine: 'decisions', policy: 'openai-decisions-v1',
    request: { fields, state: { carrier: 'progressive', rules: [], intake: {} } } });
  e('b', { ...prog, type: 'field_change', q: '1A', label: 'Filings required?', kind: 'radio', by: 'agent', from: '', to: 'Yes' });
  e('b', { ...prog, type: 'field_change', q: '2B', label: 'Tax exempt?', kind: 'radio', by: 'agent', from: '', to: 'Yes' });

  const { cases, summary } = aiCases(events);
  assert.deepEqual(cases.map((c) => c.engine), ['luna', 'decisions']);
  const { luna, decisions } = summary.engines;
  assert.deepEqual([luna.groups, luna.picked.right, luna.picked.wrong], [1, 1, 1]);
  assert.deepEqual([decisions.groups, decisions.picked.right, decisions.picked.wrong, decisions.refusedRight], [1, 1, 0, 1]);
  assert.deepEqual([summary.picked.right, summary.picked.wrong], [2, 1]);
  assert.deepEqual([summary.crossCheck.agreed.right, summary.crossCheck.agreed.wrong, summary.crossCheck.refused.right, summary.crossCheck.refused.wrong], [1, 0, 0, 1]);
});

test('withRules gives the rules a case names by id their text again, and lists those the rulebook lost', () => {
  const [rule] = rulebookFor('progressive');
  const request = { fields: {}, sources: { [rule.id]: { basis: 'tni_rule' }, gone: { basis: 'tni_rule' }, edited: { basis: 'tni_rule', rule: 'Agent default' }, p1: { basis: 'intake', path: 'x', value: 1 } } };
  const out = withRules({ request, carrier: 'progressive' });
  assert.equal(out.request.sources[rule.id].rule, rule.text);
  assert.equal(out.request.sources.edited.rule, 'Agent default');
  assert.deepEqual(out.request.sources.p1, request.sources.p1);
  assert.deepEqual(out.missing, ['gone']);
  assert.equal(request.sources[rule.id].rule, undefined);
  // A Decisions request's rules are a list.
  const state = { carrier: 'progressive', rules: [{ id: rule.id }, { id: 'gone' }, { id: 'kept', kind: 'agent', text: 'Agent default' }] };
  const dec = withRules({ request: { fields: {}, state }, carrier: 'progressive' });
  assert.deepEqual(dec.request.state.rules[0], { id: rule.id, kind: rule.kind, text: rule.text });
  assert.deepEqual(dec.request.state.rules.slice(1), state.rules.slice(1));
  assert.deepEqual(dec.missing, ['gone']);
  assert.equal(dec.request.sources, undefined);
});

test('npm run ai:cases writes the cases where git ignores them, and --json prints the scores alone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-cases-'));
  const { events, e } = log();
  e('a', context({ f1: field('Filings required?') }, { f1: { q: '1A', key: null } }, { decisions: { f1: decide('o1') } }));
  e('a', { ...prog, type: 'field_change', q: '1A', label: 'Filings required?', kind: 'radio', by: 'agent', from: '', to: 'No' });
  const logFile = path.join(dir, 'usage.jsonl');
  fs.writeFileSync(logFile, events.map((x) => JSON.stringify(x)).join('\n'));
  const tests = path.join(dir, 'tests.txt');
  fs.writeFileSync(tests, '');
  const out = path.join(dir, 'cases.json');
  const run = spawnSync(process.execPath, ['scripts/ai-cases.mjs', logFile, '--tests', tests, '--out', out], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(saved.kind, 'ai-live-cases');
  assert.equal(saved.cases.length, 1);
  assert.equal(saved.summary.picked.right, 1);
  const json = spawnSync(process.execPath, ['scripts/ai-cases.mjs', logFile, '--tests', tests, '--json'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(json.status, 0, json.stderr);
  const printed = JSON.parse(json.stdout);
  assert.equal(printed.cases, undefined);
  assert.equal(printed.summary.groups, 1);
  const ignored = spawnSync('git', ['check-ignore', '-q', 'layouts/ai-cases/cases-2026-12-01.json'], { cwd: ROOT });
  assert.equal(ignored.status, 0);
});
