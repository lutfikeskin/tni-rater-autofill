import { mask, pageOf, pageKey, questionOf, tally, where, top } from './keys.mjs';
/** @import { ReportEvent } from './keys.mjs' */

// Minimum support for "Typed from the intake, unanswered by a fill": at least 3 quotes and at least
// 20% of the quotes that reached the page (or step) in the period, so one-off edits stay out while
// recurring ignored or unmapped intake boxes surface.
export const TYPED_FROM_INTAKE_MIN_QUOTES = 3;
export const TYPED_FROM_INTAKE_MIN_SHARE = 0.2;
export const TYPED_FROM_INTAKE_MAX_ROWS = 15;
const FILL_ANSWERED = new Set(['filled', 'kept']);
const fillAnswered = (e) => e.type === 'fill_field' && FILL_ANSWERED.has(e.result);
const CHOICE_KINDS = new Set(['select', 'radio', 'checkbox', 'combo']);
const isTypedKind = (kind) => !!kind && !CHOICE_KINDS.has(kind);
const normalizeIntakePath = (p) =>
  String(p)
    .replace(/:part$/, '')
    .replace(/\[\d+\]/g, '[]');
const agentId = (e) => {
  const initials = String(e.agent ?? '')
    .trim()
    .toUpperCase();
  if (initials) return `agent:${initials}`;
  return e.install ? `install:${e.install}` : null;
};

/** @param {ReportEvent[]} events @param {Set<string>} inPeriod */
export function coverageGaps(events, inPeriod, reached, n) {
  // Left to the agent: each question once per quote, page and unit (fills repeat on a page).
  const left = new Map();
  const leftQuestions = new Map();
  const failed = new Map();
  const failedCodes = new Map();
  for (const e of events) {
    if (e.type !== 'fill_field' || FILL_ANSWERED.has(e.result)) continue;
    const once = `${e.session}|${e.page}|${e.view ?? ''}|${e.key ?? e.q ?? ''}|${e.label ?? ''}`;
    const r = left.get(e.result) ?? new Set();
    if (r.has(once)) continue;
    r.add(once);
    left.set(e.result, r);
    const q = leftQuestions.get(e.result) ?? new Map();
    tally(q, `${where(e)}: "${mask(e.label)}"`);
    leftQuestions.set(e.result, q);
    // By its code (types.js FailCode), so a reworded message stays one row; a build before codes by
    // its masked text.
    if (e.result === 'failed') {
      tally(failed, `${where(e)}: "${mask(e.label)}" · ${e.code ?? mask(e.reason)}`);
      tally(failedCodes, e.code ?? `no code: ${mask(e.reason)}`);
    }
  }

  // Typed from the intake on questions no fill answered: catches ignored or unmapped boxes where
  // agents keep typing a value the intake already holds. Each quote counts once per question and
  // once per matched intake path (paths only, never values).
  const filledQuestions = new Set();
  for (const e of events) {
    if (!fillAnswered(e) || !e.carrier || !e.page) continue;
    const q = questionOf(e);
    if (q) filledQuestions.add(`${e.session}|${pageKey(e)}|${q}`);
  }
  const typedMap = new Map();
  for (const e of events) {
    if (e.type !== 'field_change' || e.by !== 'agent' || e.autofilled || !isTypedKind(e.kind))
      continue;
    if (!Array.isArray(e.matchesIntake) || !e.matchesIntake.length) continue;
    if (!inPeriod.has(e.session) || !e.carrier || !e.page) continue;
    const q = questionOf(e);
    if (!q) continue;
    const pk = pageKey(e);
    if (filledQuestions.has(`${e.session}|${pk}|${q}`)) continue;
    const k = `${pk}|${q}`;
    let row = typedMap.get(k);
    if (!row) {
      row = {
        carrier: e.carrier,
        page: pageOf(e),
        pageKey: pk,
        question: q,
        label: e.label ? mask(e.label) : q,
        quotes: new Set(),
        agents: new Set(),
        paths: new Map(),
      };
      typedMap.set(k, row);
    } else if (row.label === row.question && e.label) {
      row.label = mask(e.label);
    }
    row.quotes.add(e.session);
    const ag = agentId(e);
    if (ag) row.agents.add(ag);
    for (const raw of e.matchesIntake) {
      const p = normalizeIntakePath(raw);
      (row.paths.get(p) ?? row.paths.set(p, new Set()).get(p)).add(e.session);
    }
  }
  const typedFromIntake = [...typedMap.values()]
    .map((r) => {
      const count = r.quotes.size;
      const reachedQuotes = reached.get(r.pageKey)?.size ?? 0;
      const share = reachedQuotes ? count / reachedQuotes : 0;
      return {
        carrier: r.carrier,
        page: r.page,
        question: r.question,
        label: r.label,
        quotes: count,
        reached: reachedQuotes,
        percent: reachedQuotes ? Math.round(share * 100) : 0,
        paths: [...r.paths.entries()]
          .map(([p, s]) => [p, s.size])
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
        agents: r.agents.size,
        _share: share,
      };
    })
    .filter(
      (r) => r.quotes >= TYPED_FROM_INTAKE_MIN_QUOTES && r._share >= TYPED_FROM_INTAKE_MIN_SHARE,
    )
    .sort(
      (a, b) =>
        b.quotes - a.quotes ||
        b._share - a._share ||
        a.carrier.localeCompare(b.carrier) ||
        a.page.localeCompare(b.page) ||
        a.label.localeCompare(b.label),
    )
    .map(({ _share, ...r }) => r);

  return {
    left: Object.fromEntries(
      [...left].map(([result, s]) => [
        result,
        { answers: s.size, top: top(leftQuestions.get(result), n) },
      ]),
    ),
    typedFromIntake,
    failed: top(failed, n),
    failedCodes: top(failedCodes, n),
  };
}
