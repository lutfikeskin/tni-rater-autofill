import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { aiScore, compareScores, markdown, requestStats, sameChoice, summarize, wilson } from '../scripts/lib/ai-score.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Synthetic quotes: each `e` call is one event a second after the last.
function log() {
  const events = [];
  let t = Date.parse('2026-11-10T12:00:00Z');
  const e = (session, x) => events.push({ id: crypto.randomUUID(), t: new Date(t += 1000).toISOString(), session, intakeId: `intake-${session}`, agent: 'AA', v: '0.9.44', ...x });
  return { events, e };
}
const prog = { carrier: 'progressive', page: 'MoreAboutBusiness' };

test('a pick put in is right unless the agent changes it afterwards; one kept off is scored by where the quote ended', () => {
  const { events, e } = log();
  // Put in and kept.
  e('a', { ...prog, type: 'ai_decision', q: '1A', label: 'Filings required?', controlKind: 'radio', decision: 'accepted', choice: 'No', basis: 'intake', policy: 'luna-evidence-v7', promptHash: 'abc' });
  // Put in automatically, approved, then changed by the agent.
  e('b', { ...prog, type: 'ai_decision', q: '1A', label: 'Filings required?', controlKind: 'radio', decision: 'auto', choice: 'Yes', basis: 'tni_rule' });
  e('b', { ...prog, type: 'ai_decision', q: '1A', label: 'Filings required?', controlKind: 'radio', decision: 'approved', choice: 'Yes', basis: 'tni_rule' });
  e('b', { ...prog, type: 'field_change', q: '1A', label: 'Filings required?', kind: 'radio', by: 'agent', from: 'Yes', to: 'No' });
  // A change before the decision says nothing about it.
  e('c', { ...prog, type: 'field_change', q: '1A', label: 'Filings required?', kind: 'radio', by: 'agent', from: '', to: 'Yes' });
  e('c', { ...prog, type: 'ai_decision', q: '1A', label: 'Filings required?', controlKind: 'radio', decision: 'accepted', choice: 'No', basis: 'intake' });
  // Kept off, then the agent picked the same option: Luna was right.
  e('d', { ...prog, type: 'ai_decision', q: '1A', label: 'Filings required?', controlKind: 'radio', decision: 'dismissed', choice: 'No', basis: 'intake' });
  e('d', { ...prog, type: 'field_change', q: '1A', label: 'Filings required?', kind: 'radio', by: 'agent', from: '', to: 'No' });
  // Kept off with nothing after it: unknown.
  e('f', { ...prog, type: 'ai_decision', q: '1A', label: 'Filings required?', controlKind: 'radio', decision: 'dismissed', choice: 'Yes', basis: 'judgement' });
  // A failed decision isn't a pick.
  e('g', { ...prog, type: 'ai_decision', q: '1A', label: 'Filings required?', controlKind: 'radio', decision: 'failed', choice: 'Yes' });

  const { records, summary } = aiScore(events);
  const by = Object.fromEntries(records.map((r) => [r.session, r]));
  assert.equal(by.a.outcome, 'right');
  assert.equal(by.b.outcome, 'wrong');
  assert.equal(by.b.final, 'No');
  assert.equal(by.b.auto, true);
  assert.equal(by.c.outcome, 'right');
  assert.equal(by.d.outcome, 'right');
  assert.equal(by.f.outcome, 'unknown');
  assert.equal(by.g, undefined);
  assert.deepEqual([summary.overall.right, summary.overall.wrong, summary.overall.unknown], [3, 1, 1]);
  assert.deepEqual(summary.decisions, { accepted: 2, approved: 1, dismissed: 2 });
  assert.equal(summary.wrongs[0].count, 1);
  assert.deepEqual(summary.wrongs[0].finals, ['No']);
});

test('leaves: answered by the agent, the page answer standing, or unknown; a decided question is no leave', () => {
  const { events, e } = log();
  e('a', { ...prog, type: 'ai_leave', q: '2B', label: 'Tax exempt?', controlKind: 'radio', leaveWhy: 'missing' });
  e('a', { ...prog, type: 'field_change', q: '2B', label: 'Tax exempt?', kind: 'radio', by: 'agent', from: '', to: 'No' });
  e('b', { ...prog, type: 'ai_leave', q: '2B', label: 'Tax exempt?', controlKind: 'radio', leaveWhy: 'unverified' });
  e('b', { ...prog, type: 'field_change', q: '2B', label: 'Tax exempt?', kind: 'radio', by: 'page', from: '', to: 'No' });
  e('c', { ...prog, type: 'ai_leave', q: '2B', label: 'Tax exempt?', controlKind: 'radio', leaveWhy: 'missing' });
  // Left in one review, answered in a later one: the decision counts.
  e('d', { ...prog, type: 'ai_leave', q: '2B', label: 'Tax exempt?', controlKind: 'radio', leaveWhy: 'missing' });
  e('d', { ...prog, type: 'ai_decision', q: '2B', label: 'Tax exempt?', controlKind: 'radio', decision: 'accepted', choice: 'No', basis: 'intake' });

  const { records, summary } = aiScore(events);
  const by = Object.fromEntries(records.map((r) => [r.session, r]));
  assert.equal(by.a.outcome, 'answered');
  assert.equal(by.b.outcome, 'page');
  assert.equal(by.c.outcome, 'unknown');
  assert.equal(by.d.kind, 'pick');
  assert.equal(summary.overall.reviewed, 4);
  assert.equal(summary.overall.coverage.rate, 1 / 4);
  const missing = summary.leaveWhy.find((w) => w.why === 'missing');
  assert.deepEqual([missing.count, missing.answered, missing.unknown], [2, 1, 1]);
});

test('a GEICO question the AI names by its text joins the changes keyed by its data-model name and step', () => {
  const { events, e } = log();
  const geico = { carrier: 'geico', page: '/quote' };
  e('a', { ...geico, type: 'fill_field', step: 'Additional Business Info', key: 'ref:TaxExempt', label: 'Does your business qualify for tax exemption?', result: 'unfamiliar', controlKind: 'radio' });
  e('a', { ...geico, type: 'ai_leave', label: 'Does your business qualify for tax exemption?', controlKind: 'radio', leaveWhy: 'missing' });
  e('a', { ...geico, type: 'field_change', step: 'Additional Business Info', key: 'ref:TaxExempt', label: 'Does your business qualify for tax exemption?', kind: 'radio', by: 'agent', from: '', to: 'No' });
  // Two questions reading the same: neither is chosen, and the outcome is unknown.
  e('b', { ...geico, type: 'fill_field', step: 'Drivers', key: 'ref:CourseA', label: 'Course taken?', result: 'unfamiliar', controlKind: 'radio' });
  e('b', { ...geico, type: 'fill_field', step: 'Drivers', key: 'ref:CourseB', label: 'Course taken?', result: 'unfamiliar', controlKind: 'radio' });
  e('b', { ...geico, type: 'ai_leave', label: 'Course taken?', controlKind: 'radio', leaveWhy: 'missing' });
  e('b', { ...geico, type: 'field_change', step: 'Drivers', key: 'ref:CourseA', label: 'Course taken?', kind: 'radio', by: 'agent', from: '', to: 'No' });

  const { records } = aiScore(events);
  const by = Object.fromEntries(records.map((r) => [r.session, r]));
  assert.equal(by.a.outcome, 'answered');
  assert.match(by.a.question, /ref:TaxExempt/);
  assert.equal(by.b.outcome, 'unknown');
});

test('left questions the quotes end the same way on are candidates; attestations and client facts are marked the agent\'s', () => {
  const { events, e } = log();
  for (const s of ['a', 'b', 'c']) {
    e(s, { ...prog, type: 'ai_leave', q: '3C', label: 'Is this a mobile phone number?', controlKind: 'radio', leaveWhy: 'missing' });
    e(s, { ...prog, type: 'field_change', q: '3C', label: 'Is this a mobile phone number?', kind: 'radio', by: s === 'c' ? 'page' : 'agent', from: '', to: 'Yes' });
    e(s, { ...prog, type: 'ai_leave', q: '4D', label: 'I certify the information is true', controlKind: 'checkbox', leaveWhy: 'missing' });
    e(s, { ...prog, type: 'field_change', q: '4D', label: 'I certify the information is true', kind: 'checkbox', by: 'agent', from: 'unchecked', to: 'checked' });
  }
  // Two quotes of one intake PDF count once.
  e('a2', { ...prog, intakeId: 'intake-a', type: 'ai_leave', q: '5E', label: 'Seasonal?', controlKind: 'radio', leaveWhy: 'missing' });
  e('a2', { ...prog, intakeId: 'intake-a', type: 'field_change', q: '5E', label: 'Seasonal?', kind: 'radio', by: 'agent', from: '', to: 'No' });
  for (const s of ['a', 'b']) {
    e(s, { ...prog, type: 'ai_leave', q: '5E', label: 'Seasonal?', controlKind: 'radio', leaveWhy: 'missing' });
    e(s, { ...prog, type: 'field_change', q: '5E', label: 'Seasonal?', kind: 'radio', by: 'agent', from: '', to: 'No' });
  }

  const { summary } = aiScore(events, { minIntakes: 3 });
  const phone = summary.candidates.find((c) => c.label.startsWith('Is this a mobile'));
  assert.deepEqual([phone.intakes, phone.answer, phone.share, phone.byAgent, phone.byPage, phone.agentsOwn], [3, 'Yes', 1, 2, 1, null]);
  assert.equal(summary.candidates.find((c) => c.label.startsWith('I certify')).agentsOwn, 'attestation');
  assert.equal(summary.candidates.find((c) => c.label === 'Seasonal?'), undefined);
});

test('test runs are left out, and since keeps only the questions reviewed from then on', () => {
  const { events, e } = log();
  e('test', { ...prog, type: 'ai_decision', q: '1A', label: 'Q', controlKind: 'radio', decision: 'accepted', choice: 'No', basis: 'intake' });
  e('old', { ...prog, type: 'ai_decision', q: '1A', label: 'Q', controlKind: 'radio', decision: 'accepted', choice: 'No', basis: 'intake' });
  const cut = new Date(Date.parse(events.at(-1).t) + 500).toISOString();
  e('new', { ...prog, type: 'ai_decision', q: '1A', label: 'Q', controlKind: 'radio', decision: 'accepted', choice: 'No', basis: 'intake' });
  assert.deepEqual(aiScore(events, { excludeSessions: new Set(['test']) }).records.map((r) => r.session), ['old', 'new']);
  assert.deepEqual(aiScore(events, { since: cut }).records.map((r) => r.session), ['new']);
});

test('the evidence curve orders tiers by accuracy and adds them up', () => {
  const pick = (basis, outcome) => ({ kind: 'pick', basis, outcome, session: basis + outcome + Math.random(), t: '2026-11-10', carrier: 'progressive', question: 'q', label: '', v: '1', decision: 'accepted' });
  const records = [
    pick('intake', 'right'), pick('intake', 'right'), pick('intake', 'wrong'),
    pick('tni_rule', 'right'), pick('tni_rule', 'right'),
    { kind: 'leave', leaveWhy: 'missing', outcome: 'unknown', session: 'x', t: '2026-11-10', carrier: 'progressive', question: 'q', label: '', v: '1' },
  ];
  const s = summarize(records);
  assert.deepEqual(s.curve.map((t) => t.basis), ['tni_rule', 'intake']);
  assert.equal(s.curve[0].cumulative.coverage.rate, 2 / 6);
  assert.equal(s.curve[1].cumulative.coverage.rate, 5 / 6);
  assert.equal(s.curve[1].cumulative.accuracy.rate, 4 / 5);
});

test('wilson intervals, choice comparison and request counts', () => {
  assert.deepEqual(wilson(0, 0), { rate: null, low: null, high: null });
  const w = wilson(35, 40);
  assert.equal(w.rate, 0.875);
  assert.ok(w.low > 0.73 && w.low < 0.75 && w.high > 0.94 && w.high < 0.95);
  assert.equal(sameChoice(' $100k  CSL', '$100K CSL'), true);
  assert.equal(sameChoice('checked', 'Yes', 'checkbox'), true);
  assert.equal(sameChoice('checked', 'Yes', 'radio'), false);
  const r = requestStats([
    { type: 'ai_suggest', page: 'MoreAboutBusiness', items: 4, suggested: 1, leave: 3 },
    { type: 'ai_suggest', page: 'MoreAboutBusiness', items: 2, error: 'The page or intake changed. Run Fill again for fresh suggestions.' },
    { type: 'ai_suggest', page: 'ClaimsBox', items: 3, suggested: 3 },
  ]);
  assert.deepEqual([r.reviews, r.failedCount, r.sent, r.suggested, r.left, r.sideReviews], [2, 1, 4, 1, 3, 1]);
  assert.equal(r.errors[0].count, 1);
});

test('the gate fails only when even the top of today\'s interval is below the saved accuracy less the drop', () => {
  const s = (right, wrong) => summarize([
    ...Array.from({ length: right }, (_, i) => ({ kind: 'pick', basis: 'intake', outcome: 'right', session: `r${i}`, t: '2026', carrier: 'p', question: 'q', label: '', v: '1', decision: 'accepted' })),
    ...Array.from({ length: wrong }, (_, i) => ({ kind: 'pick', basis: 'intake', outcome: 'wrong', session: `w${i}`, t: '2026', carrier: 'p', question: 'q', label: '', v: '1', decision: 'accepted' })),
  ]);
  const before = s(90, 10);
  assert.equal(compareScores(before, s(3, 1), { maxDrop: 5 }).worse, false, 'four picks are too few to tell');
  assert.equal(compareScores(before, s(50, 50), { maxDrop: 5 }).worse, true);
  assert.equal(compareScores(before, s(50, 50)).worse, null);
  const c = compareScores(before, s(50, 50));
  assert.equal(c.accuracy.delta.toFixed(2), '-0.40');
  assert.match(markdown(s(50, 50), { comparison: c }), /accuracy 90\.0% → 50\.0% \(-40\.0 pts\)/);
});

test('npm run ai:score writes the report, saves numbers without labels and gates against a saved run', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-score-'));
  const { events, e } = log();
  for (let i = 0; i < 30; i++) {
    e(`s${i}`, { ...prog, type: 'ai_decision', q: '1A', label: 'Secret label', controlKind: 'radio', decision: 'accepted', choice: 'No', basis: 'intake' });
    if (i < 15) e(`s${i}`, { ...prog, type: 'field_change', q: '1A', label: 'Secret label', kind: 'radio', by: 'agent', from: 'No', to: 'Yes' });
  }
  const good = events.map((x) => (x.type === 'field_change' ? { ...x, type: 'skip' } : x));
  fs.mkdirSync(path.join(dir, 'good'));
  fs.mkdirSync(path.join(dir, 'bad'));
  fs.writeFileSync(path.join(dir, 'good', 'events.jsonl'), good.map((x) => JSON.stringify(x)).join('\n'));
  fs.writeFileSync(path.join(dir, 'bad', 'events.jsonl'), events.map((x) => JSON.stringify(x)).join('\n'));
  const tests = path.join(dir, 'tests.txt');
  fs.writeFileSync(tests, '');
  const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts/ai-score.mjs'), ...args, '--tests', tests], { cwd: dir, encoding: 'utf8' });

  const saved = path.join(dir, 'before.json');
  const first = run(path.join(dir, 'good'), '--save', saved, '--out', path.join(dir, 'good.md'));
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /accuracy 100\.0% on 30 scored picks/);
  assert.doesNotMatch(fs.readFileSync(saved, 'utf8'), /Secret label/);
  assert.match(fs.readFileSync(path.join(dir, 'good.md'), 'utf8'), /# AI assistant scorecard/);

  const second = run(path.join(dir, 'bad'), '--against', saved, '--max-drop', '5', '--out', path.join(dir, 'bad.md'));
  assert.equal(second.status, 1);
  assert.match(second.stderr, /Accuracy fell more than 5 points/);
  assert.match(fs.readFileSync(path.join(dir, 'bad.md'), 'utf8'), /## Against the saved run/);

  assert.match(run(path.join(dir, 'good'), '--max-drop', '5').stderr, /--max-drop needs --against/);
});
