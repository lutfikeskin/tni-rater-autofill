// @ts-check
// Score current rules and recorded agent answers against a reviewed answer key.
import { matchIntake, normalizeForMatch } from '../../../src/usage.js';
import { get } from '../../../src/shared/record-paths.js';
import { choiceVerdict } from '../benchmark.mjs';
import { isChoice } from '../final-answers.mjs';
import { answerKind, keyCells, keyEntry, unitPath } from './entries.mjs';
/** @import { ReviewRow } from '../benchmark.mjs' */
/** @import { readKey } from './entries.mjs' */

// What the key wants for this quote: { value, path? } an answer; { none } nobody's answer from the
// intake (`agent`, `na`, or `missing`: the intake path is blank); { unsure } can't say.
export function wanted(answer, record, unit) {
  const kind = answerKind(answer);
  if (kind === 'value') return { value: answer.value };
  if (kind === 'fromIntake') {
    const path = unitPath(answer.fromIntake, unit);
    const v = get(record, path);
    if (v == null || v === '') return { none: 'missing', path };
    return typeof v === 'object' ? { unsure: true, path } : { value: v, path };
  }
  return kind === 'agent' || kind === 'na' ? { none: kind } : { unsure: true };
}

// Picks by the page's options (any but one, the first, the one already selected): no value of
// their own. An address typed for the page's suggestion is the text typed.
export const PAGE_PICKS = ['pick-not', 'first-option', 'selected-option'];
export const yesNo = (v) => (v ? 'Yes' : 'No');
function sameText(step, value) {
  if (PAGE_PICKS.includes(step.kind) || (step.value && typeof step.value === 'object'))
    return 'unsure';
  const got = normalizeForMatch(step.kind === 'bool' ? yesNo(step.value) : step.value);
  return got === normalizeForMatch(typeof value === 'boolean' ? yesNo(value) : value)
    ? 'agree'
    : 'differ';
}

// Whether today's step gives what the key wants: agree, differ or unsure (a pick that depends on the
// page's options, as the benchmark judges them).
export function keyVerdict(step, want, choice) {
  if (want.path && step.path === want.path) return 'agree';
  const v = want.value;
  if (typeof v === 'number' && typeof step.value === 'number')
    return v === step.value ? 'agree' : 'differ';
  if (typeof v === 'boolean' && step.kind === 'bool')
    return !!step.value === v ? 'agree' : 'differ';
  if (!choice) return sameText(step, v);
  return choiceVerdict(step, typeof v === 'boolean' ? yesNo(v) : String(v));
}

const VERDICT = { agree: 'right', differ: 'wrong', unsure: 'unsure' };

// The agent's final answer against the key's, where the key has one: right, wrong, unsure or null
// (no answer to judge). Typed text is never logged: it is judged by the intake answers it equalled
// (`matches`) or the rule path of an autofill the agent kept.
export function agentVerdict(truth, want, choice, record) {
  if (!truth || !('value' in want)) return null;
  if (choice) {
    if (truth.value == null) return null;
    const as =
      typeof want.value === 'boolean'
        ? { kind: 'bool', value: want.value }
        : { kind: 'choice', value: String(want.value) };
    return VERDICT[choiceVerdict(as, truth.value)];
  }
  const paths = truth.path
    ? [truth.path]
    : (truth.matches ?? []).filter((m) => !m.endsWith(':part'));
  if (want.path && paths.includes(want.path)) return 'right';
  const w = normalizeForMatch(want.value);
  if (paths.some((p) => get(record, p) != null && normalizeForMatch(get(record, p)) === w))
    return 'right';
  // The key's answer is on the intake, so typing it would have matched it.
  return w.length >= 3 && matchIntake(record, String(want.value)).length ? 'wrong' : 'unsure';
}

/**
 * Today's rules on one cell against the key: `right` (the key's answer, or left to the agent where
 * the key says agent / not applicable / the intake is blank), `wrong`, `missed` (left to the agent
 * though the key has an answer), `invented` (filled where the key says nobody's answer from the
 * intake: must be 0), `unsure` (the pairing or the page's options can't tell), `unkeyed`.
 */
export function scoreCell(c, entry) {
  if (!entry) return { result: 'unkeyed', agent: null };
  const { step, record, unit, truth } = c.row.detail;
  const want = wanted(entry.answer, record, unit);
  const choice = isChoice(c.row.kind);
  const agent = agentVerdict((c.truthRow ?? c.row).detail.truth ?? truth, want, choice, record);
  const status = c.row.status;
  let result;
  if (status === 'unsure' || want.unsure) result = 'unsure';
  else if (want.none) result = status === 'value' ? 'invented' : 'right';
  else if (status !== 'value') result = 'missed';
  else result = VERDICT[keyVerdict(step, want, choice)];
  return {
    result,
    agent,
    want: want.none
      ? want.none
      : choice && 'value' in want
        ? String(typeof want.value === 'boolean' ? yesNo(want.value) : want.value)
        : null,
  };
}

export const RESULTS = ['right', 'wrong', 'missed', 'invented', 'unsure'];
const counts = () => ({
  cells: 0,
  right: 0,
  wrong: 0,
  missed: 0,
  invented: 0,
  unsure: 0,
  unkeyed: 0,
  agents: { right: 0, wrong: 0, unsure: 0 },
});

// The key's entries, and how many the reviewer confirmed as proposed.
export function keyEntries(key) {
  const all = [
    ...Object.values(key.questions),
    ...Object.values(key.quotes).flatMap((q) => Object.values(q)),
  ];
  return { entries: all.length, proposed: all.filter((e) => e.proposed).length };
}

/**
 * Scores today's rules on the key's quotes, test runs left out (as the sheet leaves them out: a
 * keyed intake run again as a test must not become its agent's answer).
 * @param {ReviewRow[]} rows  benchmark rows run with `detail`
 * @param {ReturnType<typeof readKey>} key
 * @param {{tests?: Set<string>|null}} opts  tests: the sessions that are test runs (testSessionsOf)
 * @returns {{scored: object[], total: object, decided: object, byCarrier: object, decidedByCarrier: object, quotes: number, entries: number, proposed: number}}
 *   total: every keyed answer; decided: only answers whose entry the reviewer changed or typed
 *   (not `proposed`), so a key confirmed as proposed can't score the rules right by itself
 */
export function scoreKey(rows, key, { tests = null } = {}) {
  const scored = keyCells(rows.filter((r) => !tests?.has(r.session)))
    .filter((c) => key.quotes[c.intake])
    .map((c) => {
      const entry = keyEntry(key, c);
      return { ...c, entry, decided: !!entry && !entry.proposed, ...scoreCell(c, entry) };
    });
  const total = counts();
  const decided = counts();
  const byCarrier = {};
  const decidedByCarrier = {};
  for (const s of scored) {
    const into = [total, (byCarrier[s.row.carrier] ??= counts())];
    if (s.decided) into.push(decided, (decidedByCarrier[s.row.carrier] ??= counts()));
    for (const t of into) {
      t.cells++;
      t[s.result]++;
      if (s.agent) t.agents[s.agent]++;
    }
  }
  return {
    scored,
    total,
    decided,
    byCarrier,
    decidedByCarrier,
    quotes: new Set(scored.map((s) => s.intake)).size,
    ...keyEntries(key),
  };
}

// The share of keyed answers today's rules get right.
export const rightPercent = (t) => {
  const keyed = t.cells - t.unkeyed - t.unsure;
  return keyed ? Math.round((t.right / keyed) * 100) : null;
};

// Cells whose key result changed between two saved runs (`key` on each row, --save with --key).
export function compareKey(before, after) {
  const prev = new Map(before.filter((r) => r.key).map((r) => [r.id, r]));
  return after
    .filter((r) => r.key && prev.has(r.id) && prev.get(r.id).key !== r.key)
    .map((r) => ({ ...r, wasKey: prev.get(r.id).key }));
}
