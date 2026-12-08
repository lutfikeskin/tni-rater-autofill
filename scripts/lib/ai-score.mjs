// The AI assistant's scorecard: each question a page review answered or left, scored against what
// the quote finally kept, by exact match (never an LLM judge).
//
// A pick (ai_decision with a choice) is
//   right    put in (the agent's Use, an automatic pick, its approval) and not changed by the agent
//            afterwards, or not put in (No thanks, Reject) and the quote ended on the same option;
//   wrong    put in and changed by the agent to another option, or not put in and the quote ended
//            on another one;
//   unknown  not put in and nothing says what the quote ended on.
// A leave (ai_leave) is answered (the agent picked an option afterwards), page (the page's own
// answer stood) or unknown.
//
// The agent's final answer is a proxy for the right one (as in the replay benchmark): a wrong
// answer the agent left in place counts as right, and a client may have changed their mind. Rates
// come with a 95% Wilson interval, since the counts are small.
//
// Coverage is picks / (picks + leaves): the share of the questions Luna reviewed that it answered.
// The tier table orders the evidence each pick rested on (`basis`) from most to least accurate and
// adds them up: what coverage and accuracy would be if picks were allowed only down to that tier.
// That is the selective-prediction curve the assistant can be tuned on; Luna gives no calibrated
// confidence of its own.

import { agentsOwn, finalAnswers, questionOf } from './learn.mjs';
import { fieldIdentities } from './layouts.mjs';

/** Decisions that put Luna's choice on the page. */
export const PUT_IN = new Set(['accepted', 'auto', 'approved']);
/** Decisions that kept it off (or took it back off) the page. */
export const KEPT_OFF = new Set(['dismissed', 'rejected', 'rejected_confirmed']);

const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const CHECKED = new Set(['checked', 'yes', 'true', 'on']);
const UNCHECKED = new Set(['unchecked', 'no', 'false', 'off', '']);
/** One option compared with another, as the page shows them; a checkbox by its state. */
export function sameChoice(a, b, kind = null) {
  const x = tidy(a);
  const y = tidy(b);
  if (kind === 'checkbox') {
    if (CHECKED.has(x) && CHECKED.has(y)) return true;
    if (UNCHECKED.has(x) && UNCHECKED.has(y)) return true;
  }
  return x === y;
}

/**
 * A 95% Wilson score interval for k of n.
 * @param {number} k
 * @param {number} n
 * @returns {{rate: number|null, low: number|null, high: number|null}}
 */
export function wilson(k, n) {
  if (!n) return { rate: null, low: null, high: null };
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { rate: p, low: Math.max(0, c - h), high: Math.min(1, c + h) };
}

const viewOk = (a, b) => !a || !b || a === b;

/**
 * Where each quote's questions ended, for the AI's events: each question's changes by the agent or
 * the page (`lastAfter`: the last one after a time, in a view, by someone), the page's own answer
 * left standing (`pageFinal`), and an AI event's question as the fill and the agent's changes name it
 * (`resolve`). Shared with scripts/lib/ai-cases.mjs.
 * @param {any[]} events  usage events in time order, test runs left out
 */
export function outcomeIndex(events) {
  const at = (e) => Date.parse(e.t);
  const ids = fieldIdentities(events);
  const qOf = questionOf(events);
  const finals = finalAnswers(events, ids);

  // The changes to each question of each quote, by the agent or the page, in time order.
  const changes = new Map();
  // A question by its text on its page (without the step), for the AI's events: on GEICO and AmWINS
  // they carry no data-model name or step, which the fill's and the agent's events are keyed by.
  const byText = new Map();
  const textKey = (e) => `${e.session}|${e.carrier}|${String(e.page ?? '').split(' › ')[0]}|${tidy(e.label)}`;
  for (const e of events) {
    if ((e.type !== 'field_change' && e.type !== 'fill_field') || !e.session) continue;
    const question = qOf(e);
    if (e.label) byText.set(textKey(e), (byText.get(textKey(e)) ?? new Set()).add(question));
    if (e.type !== 'field_change') continue;
    const k = `${e.session}|${question}`;
    const list = changes.get(k) ?? [];
    list.push(e);
    changes.set(k, list);
  }
  // The AI event's question as the fill and the agent's changes name it: its own identity when they
  // use it, else the one question its text names on that page of that quote (two questions reading
  // the same can't tell which one: its own identity stays, and its outcome reads unknown).
  const resolve = (e) => {
    const own = qOf(e);
    if (!own || changes.has(`${e.session}|${own}`)) return own;
    const named = byText.get(textKey(e));
    return named?.size === 1 ? [...named][0] : own;
  };
  const lastAfter = (k, t, view, by = null) => {
    let found = null;
    for (const c of changes.get(k) ?? []) if (at(c) > t && viewOk(view, c.view) && (!by || c.by === by)) found = c;
    return found;
  };
  // What the quote ended on, when no change after the review says: the page's answer left standing
  // (finalAnswers), only when every unit of the question ended the same.
  const pageFinal = (session, question) => {
    const perSession = finals.get(session);
    if (!perSession) return null;
    const values = [...perSession.values()].filter((a) => a.question === question && a.value != null).map((a) => a.value);
    return values.length && values.every((v) => tidy(v) === tidy(values[0])) ? values[0] : null;
  };

  return { qOf, resolve, lastAfter, pageFinal, at };
}

/**
 * Score every question Luna's page reviews answered or left.
 * @param {any[]} all  usage events in time order (loadEvents)
 * @param {{since?: string|null, excludeSessions?: Set<string>|null, minIntakes?: number, threshold?: number}} opts
 *   since: only questions reviewed from then on (the quote's later events still count);
 *   excludeSessions: test runs (testSessionsOf); minIntakes, threshold: how many intake PDFs and
 *   what share of one answer make a left question a candidate for a rule
 */
export function aiScore(all, { since = null, excludeSessions = null, minIntakes = 3, threshold = 0.9 } = {}) {
  const events = excludeSessions?.size ? all.filter((e) => !excludeSessions.has(e.session)) : all;
  const { resolve, lastAfter, pageFinal, at } = outcomeIndex(events);
  const from = since ? Date.parse(since) : -Infinity;

  // One record per quote, question and view: its latest decision, else its latest leave.
  const decided = new Map();
  const left = new Map();
  for (const e of events) {
    if (!e.session || (e.type !== 'ai_decision' && e.type !== 'ai_leave')) continue;
    const question = resolve(e);
    if (!question) continue;
    const k = `${e.session}|${question}|${e.view ?? ''}`;
    if (e.type === 'ai_decision') {
      if (!PUT_IN.has(e.decision) && !KEPT_OFF.has(e.decision)) continue;
      if (e.choice == null) continue;
      const was = decided.get(k);
      decided.set(k, { e, question, putIn: PUT_IN.has(e.decision) || !!was?.putIn, auto: e.decision === 'auto' || !!was?.auto });
    } else left.set(k, { e, question });
  }
  const seenQuestion = new Set([...decided.values()].map((d) => `${d.e.session}|${d.question}`));

  const records = [];
  for (const { e, question, putIn, auto } of decided.values()) {
    if (at(e) < from) continue;
    const k = `${e.session}|${question}`;
    const base = recordBase(e, question);
    let outcome;
    let final = null;
    if (putIn && !KEPT_OFF.has(e.decision)) {
      // The agent's own change after Luna's answer went in; none: it stood.
      const c = lastAfter(k, at(e), e.view, 'agent');
      final = c ? c.to : e.choice;
      outcome = !c || sameChoice(c.to, e.choice, e.controlKind) ? 'right' : 'wrong';
    } else {
      const c = lastAfter(k, at(e), e.view);
      final = c ? c.to : pageFinal(e.session, question);
      outcome = final == null ? 'unknown' : sameChoice(final, e.choice, e.controlKind) ? 'right' : 'wrong';
    }
    records.push({ ...base, kind: 'pick', decision: e.decision, putIn, auto, choice: e.choice, basis: e.basis ?? 'none', final, outcome });
  }
  for (const { e, question } of left.values()) {
    if (at(e) < from) continue;
    const k = `${e.session}|${question}`;
    if (seenQuestion.has(k)) continue; // a later (or earlier) review answered it: the decision counts
    const c = lastAfter(k, at(e), e.view, 'agent');
    const page = c ? null : pageFinal(e.session, question);
    records.push({ ...recordBase(e, question), kind: 'leave', leaveWhy: e.leaveWhy ?? '?', final: c ? c.to : page, outcome: c ? 'answered' : page != null ? 'page' : 'unknown' });
  }
  records.sort((a, b) => a.t.localeCompare(b.t));
  const requests = requestStats(events.filter((e) => e.type === 'ai_suggest' && at(e) >= from));
  return { records, summary: { ...summarize(records, { minIntakes, threshold }), requests } };
}

// The intake reviews Luna makes beside page reviews (ai_suggest's page): not page questions.
export const SIDE_REVIEWS = new Set(['ClaimsBox', 'DriverNames']);

/**
 * Page reviews as their ai_suggest events count them: requests, failures, questions sent, suggested
 * and left. A suggestion the agent neither used nor declined logs no decision, so its option isn't
 * known and the per-question scorecard can't score it: `undecided` counts them (suggested in
 * requests that didn't fail, less the picks decided).
 * @param {any[]} asks  ai_suggest events
 */
export function requestStats(asks) {
  const pages = asks.filter((e) => !SIDE_REVIEWS.has(e.page));
  const ok = pages.filter((e) => !e.error);
  const sum = (list, k) => list.reduce((n, e) => n + (Number(e[k]) || 0), 0);
  const errors = new Map();
  for (const e of pages.filter((x) => x.error)) {
    const k = String(e.error).replace(/"[^"]*"/g, '"…"').replace(/\d+/g, '#').slice(0, 80);
    errors.set(k, (errors.get(k) ?? 0) + 1);
  }
  return {
    reviews: pages.length,
    failed: wilson(pages.length - ok.length, pages.length),
    failedCount: pages.length - ok.length,
    errors: [...errors].map(([error, count]) => ({ error, count })).sort((a, b) => b.count - a.count).slice(0, 8),
    sent: sum(ok, 'items'),
    suggested: sum(ok, 'suggested'),
    left: sum(ok, 'leave'),
    suggestedShare: wilson(sum(ok, 'suggested'), sum(ok, 'items')),
    sideReviews: asks.length - pages.length,
  };
}

function recordBase(e, question) {
  return {
    t: e.t, session: e.session, intakeId: e.intakeId ?? null, carrier: e.carrier ?? '?', page: e.page ?? '?',
    question, label: e.label ?? '', controlKind: e.controlKind ?? null, v: e.v ?? '?',
    policy: e.policy ?? null, promptHash: e.promptHash ?? null, view: e.view ?? null,
  };
}

function rates(list) {
  const picks = list.filter((r) => r.kind === 'pick');
  const leaves = list.filter((r) => r.kind === 'leave');
  const right = picks.filter((r) => r.outcome === 'right').length;
  const wrong = picks.filter((r) => r.outcome === 'wrong').length;
  return {
    reviewed: list.length,
    picks: picks.length,
    leaves: leaves.length,
    coverage: wilson(picks.length, list.length),
    right,
    wrong,
    unknown: picks.length - right - wrong,
    accuracy: wilson(right, right + wrong),
  };
}

const groupBy = (list, f) => {
  const out = new Map();
  for (const r of list) {
    const k = f(r);
    out.set(k, [...(out.get(k) ?? []), r]);
  }
  return out;
};

/**
 * The scorecard's numbers from its records.
 * @param {any[]} records  from aiScore
 * @param {{minIntakes?: number, threshold?: number}} opts
 */
export function summarize(records, { minIntakes = 3, threshold = 0.9 } = {}) {
  const picks = records.filter((r) => r.kind === 'pick');
  const leaves = records.filter((r) => r.kind === 'leave');
  const table = (f) => [...groupBy(records, f)].map(([key, list]) => ({ key, ...rates(list) })).sort((a, b) => b.reviewed - a.reviewed);

  // The selective-prediction curve: tiers from most to least accurate, added up.
  const tiers = [...groupBy(picks, (r) => r.basis)].map(([basis, list]) => ({ basis, ...rates(list) }))
    .sort((a, b) => (b.accuracy.rate ?? -1) - (a.accuracy.rate ?? -1) || b.picks - a.picks);
  let n = 0;
  let right = 0;
  let wrong = 0;
  const curve = tiers.map((t) => {
    n += t.picks;
    right += t.right;
    wrong += t.wrong;
    return { basis: t.basis, picks: t.picks, accuracy: t.accuracy, cumulative: { coverage: wilson(n, records.length), accuracy: wilson(right, right + wrong) } };
  });

  const decisions = Object.fromEntries([...groupBy(picks, (r) => r.decision)].map(([k, l]) => [k, l.length]));
  const leaveWhy = [...groupBy(leaves, (r) => r.leaveWhy)].map(([why, list]) => ({
    why, count: list.length,
    answered: list.filter((r) => r.outcome === 'answered').length,
    page: list.filter((r) => r.outcome === 'page').length,
    unknown: list.filter((r) => r.outcome === 'unknown').length,
  })).sort((a, b) => b.count - a.count);

  // Wrong picks by question, most first.
  const wrongs = [...groupBy(picks.filter((r) => r.outcome === 'wrong'), (r) => r.question)].map(([question, list]) => ({
    question, carrier: list[0].carrier, page: list[0].page, label: list[0].label, count: list.length,
    choices: [...new Set(list.map((r) => r.choice))], finals: [...new Set(list.map((r) => r.final))],
  })).sort((a, b) => b.count - a.count);

  // Questions Luna leaves that the quotes end on the same answer for, across intake PDFs: candidates
  // for an intake mapping, a TNI standard or a rule (a person decides; never for an attestation or
  // client fact, which stay the agent's).
  const candidates = [];
  for (const [question, list] of groupBy(leaves.filter((r) => r.final != null), (r) => r.question)) {
    const byIntake = new Map();
    for (const r of list) byIntake.set(r.intakeId ?? r.session, r.final);
    const counts = new Map();
    for (const v of byIntake.values()) counts.set(tidy(v), (counts.get(tidy(v)) ?? 0) + 1);
    const [top, count] = [...counts].sort((a, b) => b[1] - a[1])[0];
    const share = count / byIntake.size;
    if (byIntake.size < minIntakes || share < threshold) continue;
    const own = agentsOwn({ label: list[0].label, field: String(question).match(/ref:([^|]+)/)?.[1] ?? '' });
    candidates.push({
      question, carrier: list[0].carrier, page: list[0].page, label: list[0].label, intakes: byIntake.size,
      answer: list.find((r) => tidy(r.final) === top).final, share, why: [...new Set(list.map((r) => r.leaveWhy))], agentsOwn: own,
      // Who gave it: the agent's own pick, or the page's answer left standing (a default may be no decision).
      byAgent: list.filter((r) => r.outcome === 'answered').length, byPage: list.filter((r) => r.outcome === 'page').length,
    });
  }
  candidates.sort((a, b) => b.intakes - a.intakes);

  return {
    overall: rates(records),
    decisions,
    curve,
    byCarrier: table((r) => r.carrier),
    byCohort: table((r) => (r.policy || r.promptHash ? `${r.policy ?? '?'} · ${r.promptHash ?? '?'}` : 'before prompt hashes')),
    byBuild: table((r) => r.v),
    byControl: table((r) => r.controlKind ?? '?'),
    leaveWhy,
    wrongs,
    candidates,
    quotes: new Set(records.map((r) => r.session)).size,
    intakes: new Set(records.map((r) => r.intakeId).filter(Boolean)).size,
    first: records[0]?.t ?? null,
    last: records.at(-1)?.t ?? null,
  };
}

const pct = (x) => (x == null ? '–' : `${(x * 100).toFixed(1)}%`);
const ci = (w) => (w.rate == null ? '–' : `${pct(w.rate)} (${pct(w.low)}–${pct(w.high)})`);
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 90);

/**
 * Compare a run with a saved one (`--save`): coverage and accuracy, overall and per tier.
 * `worse`: with `maxDrop`, whether today's accuracy is below the saved one by more than that many
 * points even at the top of its 95% interval, a gate a handful of picks can't trip by chance.
 * @param {ReturnType<typeof summarize>} before
 * @param {ReturnType<typeof summarize>} after
 * @param {{maxDrop?: number|null}} opts
 */
export function compareScores(before, after, { maxDrop = null } = {}) {
  const delta = (a, b) => (a == null || b == null ? null : b - a);
  const tierOf = (s, basis) => s.curve.find((t) => t.basis === basis);
  const bases = [...new Set([...before.curve, ...after.curve].map((t) => t.basis))];
  return {
    worse: maxDrop == null ? null : after.overall.accuracy.high != null && before.overall.accuracy.rate != null
      && after.overall.accuracy.high * 100 < before.overall.accuracy.rate * 100 - maxDrop,
    scored: after.overall.right + after.overall.wrong,
    coverage: { before: before.overall.coverage.rate, after: after.overall.coverage.rate, delta: delta(before.overall.coverage.rate, after.overall.coverage.rate) },
    accuracy: { before: before.overall.accuracy.rate, after: after.overall.accuracy.rate, delta: delta(before.overall.accuracy.rate, after.overall.accuracy.rate) },
    tiers: bases.map((basis) => {
      const b = tierOf(before, basis);
      const a = tierOf(after, basis);
      return { basis, picksBefore: b?.picks ?? 0, picksAfter: a?.picks ?? 0, before: b?.accuracy.rate ?? null, after: a?.accuracy.rate ?? null, delta: delta(b?.accuracy.rate ?? null, a?.accuracy.rate ?? null) };
    }),
  };
}

/**
 * The scorecard as Markdown.
 * @param {ReturnType<typeof summarize>} s
 * @param {{noTestList?: boolean, since?: string|null, comparison?: ReturnType<typeof compareScores>|null}} opts
 */
export function markdown(s, { noTestList = false, since = null, comparison = null } = {}) {
  const o = s.overall;
  const out = [
    '# AI assistant scorecard',
    '',
    `Questions Luna's page reviews answered or left${since ? ` from ${since}` : ''}: ${s.first?.slice(0, 10) ?? '–'} to ${s.last?.slice(0, 10) ?? '–'}, ${s.quotes} quotes, ${s.intakes} intake PDFs. Scored against the answer each quote kept (the agent's final answer, a proxy for the right one), by exact match. Rates show a 95% interval.`,
    ...(noTestList ? ['', '> No test-run list: the maintainer\'s test quotes are counted (pass --tests, or run in the main checkout).'] : []),
    '',
    '## Headline',
    '',
    '| Reviewed | Picked | Left | Coverage | Right | Wrong | Unknown | Accuracy |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    `| ${o.reviewed} | ${o.picks} | ${o.leaves} | ${ci(o.coverage)} | ${o.right} | ${o.wrong} | ${o.unknown} | ${ci(o.accuracy)} |`,
    '',
    `Decisions on picks: ${Object.entries(s.decisions).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}.`,
    '',
  ];
  const r = s.requests;
  if (r) {
    out.push('## Page reviews', '',
      'As the requests count them. A suggestion the agent neither used nor declined logs no decision, so the headline can\'t score it. Its count is an estimate: the requests\' suggested count less the decided picks, which are counted once per question.', '',
      '| Reviews | Failed | Questions sent | Suggested | Share suggested | Left | Suggested, no decision (about) |', '| --- | --- | --- | --- | --- | --- | --- |',
      `| ${r.reviews} | ${r.failedCount} (${ci(r.failed)}) | ${r.sent} | ${r.suggested} | ${ci(r.suggestedShare)} | ${r.left} | ~${Math.max(0, r.suggested - (o.picks ?? 0))} |`, '',
      ...(r.errors.length ? ['| Failure | Times |', '| --- | --- |', ...r.errors.map((x) => `| ${cell(x.error)} | ${x.count} |`), ''] : []));
  }
  if (comparison) {
    const d = (x) => (x == null ? '–' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)} pts`);
    out.push('## Against the saved run', '',
      `Coverage ${pct(comparison.coverage.before)} → ${pct(comparison.coverage.after)} (${d(comparison.coverage.delta)}); accuracy ${pct(comparison.accuracy.before)} → ${pct(comparison.accuracy.after)} (${d(comparison.accuracy.delta)}).`, '',
      '| Evidence | Picks before | Picks now | Accuracy before | Accuracy now | Change |', '| --- | --- | --- | --- | --- | --- |',
      ...comparison.tiers.map((t) => `| ${t.basis} | ${t.picksBefore} | ${t.picksAfter} | ${pct(t.before)} | ${pct(t.after)} | ${d(t.delta)} |`), '');
  }
  out.push('## Coverage against accuracy, by evidence', '',
    'Each row adds the next tier of evidence: coverage and accuracy if picks were allowed only down to it.', '',
    '| Evidence | Picks | Its accuracy | Coverage so far | Accuracy so far |', '| --- | --- | --- | --- | --- |',
    ...s.curve.map((t) => `| ${t.basis} | ${t.picks} | ${ci(t.accuracy)} | ${ci(t.cumulative.coverage)} | ${ci(t.cumulative.accuracy)} |`), '');
  const rateTable = (title, rows) => [`## ${title}`, '', '| | Reviewed | Picked | Coverage | Right | Wrong | Accuracy |', '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map((r) => `| ${cell(r.key)} | ${r.reviewed} | ${r.picks} | ${pct(r.coverage.rate)} | ${r.right} | ${r.wrong} | ${ci(r.accuracy)} |`), ''];
  out.push(...rateTable('By carrier', s.byCarrier), ...rateTable('By policy and prompt', s.byCohort), ...rateTable('By build', s.byBuild), ...rateTable('By control', s.byControl));
  out.push('## Why questions were left', '', '| Why | Left | Agent answered | Page answer stood | Unknown |', '| --- | --- | --- | --- | --- |',
    ...s.leaveWhy.map((w) => `| ${w.why} | ${w.count} | ${w.answered} | ${w.page} | ${w.unknown} |`), '');
  out.push('## Wrong picks', '', ...(s.wrongs.length
    ? ['| Carrier · page | Question | Times | Luna picked | Quote ended on |', '| --- | --- | --- | --- | --- |',
      ...s.wrongs.map((w) => `| ${w.carrier} · ${w.page} | ${cell(w.label || w.question)} | ${w.count} | ${cell(w.choices.join(' / '))} | ${cell(w.finals.join(' / '))} |`)]
    : ['None.']), '');
  out.push('## Left questions the quotes answer the same way', '',
    'Candidates for an intake mapping, a TNI standard or a rule: a person decides ([corrections](../docs/corrections.md)). A question marked as an attestation or client fact stays the agent\'s.', '',
    ...(s.candidates.length
      ? ['| Carrier · page | Question | Intakes | Answer | Share | Agent / page | Left as | Note |', '| --- | --- | --- | --- | --- | --- | --- | --- |',
        ...s.candidates.map((c) => `| ${c.carrier} · ${c.page} | ${cell(c.label || c.question)} | ${c.intakes} | ${cell(c.answer)} | ${pct(c.share)} | ${c.byAgent} / ${c.byPage} | ${c.why.join(', ')} | ${c.agentsOwn ? `${c.agentsOwn}: the agent's` : ''} |`)]
      : ['None.']), '');
  return out.join('\n');
}
