// @ts-check
// Group benchmark results by question for the key and agent comparisons.
import { isChoice } from './final-answers.mjs';
import { tally } from './signals/keys.mjs';

function heading(question, { carrier, page, step, label, rule }) {
  return { question, carrier, page, step, label, rule };
}

// Rank by distinct intakes first, then answers (benchmark) or cells (answer key).
function rankedQuestions(groups, count) {
  const questions = [];
  for (const q of groups.values()) {
    const pairs = [...q.pairs];
    if (pairs.length > 1) pairs.sort((a, b) => b[1] - a[1]);
    questions.push({ ...q, intakes: q.intakes.size, pairs });
  }
  return questions.sort((a, b) => b.intakes - a.intakes || count(b) - count(a));
}

// What today's rules do with a question when they give it no value.
const NOW = {
  none: 'no rule',
  agent: "agent's",
  ignored: 'left alone',
  blank: 'no answer from the intake',
  unsure: '?',
};

const KEY_NOW = { ...NOW, blank: 'blank' };

// One line per question for a kind of change: how many answers and intakes, and the picks.
export function byQuestion(rows) {
  const out = new Map();
  for (const r of rows) {
    let q = out.get(r.question);
    if (!q) {
      q = heading(r.question, r);
      q.answers = 0;
      q.intakes = new Set();
      q.pairs = new Map();
      q.edited = 0;
      out.set(r.question, q);
    }
    q.answers++;
    q.intakes.add(r.intakeId);
    if (r.intakeEdited) q.edited++;
    if (r.answer != null || r.today != null || r.status !== 'value') {
      const now = r.today ?? NOW[r.status] ?? '?';
      const pair = r.answer != null ? `${now} → agent ${r.answer}` : now;
      tally(q.pairs, pair);
    }
  }
  return rankedQuestions(out, (q) => q.answers);
}

// One line per question for a result: how many quotes, the key's answers and today's (choices only;
// typed text is never shown).
export function keyByQuestion(scored, result) {
  const out = new Map();
  for (const s of scored.filter((x) => x.result === result)) {
    let q = out.get(s.question);
    if (!q) {
      q = heading(s.question, s.row);
      q.source = s.row.source;
      q.cells = 0;
      q.decided = 0;
      q.intakes = new Set();
      q.pairs = new Map();
      out.set(s.question, q);
    }
    q.cells++;
    if (s.decided) q.decided++;
    q.intakes.add(s.intake);
    const today =
      s.row.today ?? KEY_NOW[s.row.status] ?? (s.row.kind && isChoice(s.row.kind) ? '?' : 'text');
    const pair = `key ${s.want ?? 'text'} · today ${today}`;
    tally(q.pairs, pair);
  }
  return rankedQuestions(out, (q) => q.cells);
}
