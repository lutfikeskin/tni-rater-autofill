// The drift canary of the daily review: what the other drift signals (a fill's pageChanged, new
// questions without a rule: daily.mjs) don't say, the inverse. A question a rule fills that agents'
// pages stopped showing (a dead rule), and a mapped choice question whose options changed, or whose
// fixed answer (a TNI standard, or a fixed carrier choice) no longer matches any option. From the
// page_layout events only (layouts.mjs shape of a field), counted as the other daily signals are:
// the store channel, test sessions left out (signals.mjs testSessionsOf), one visit being one
// quote session's look at one page (every layout it logged for it, joined).
//
// Conditional questions come and go, so a question's presence is judged against its own history:
// an alert needs it on nearly every earlier visit (`minRate`) and on none of the recent ones
// (`minRecent` or more). It only alerts: what to answer instead, or whether a standard changes, is
// the maintainer's call (AGENTS.md). Renamed observations (a fill's `renamed`) are another signal.

import { CARRIERS } from '../../src/carriers.js';
import { questionId } from './daily.mjs';
import { claimingRule } from './coverage.mjs';
import { isPageLayout } from './events.mjs';
import { layoutStep } from './layouts.mjs';
import { reportsOf } from './carrier-reports.mjs';

const DAY = 24 * 3600 * 1000;

// Proposed, for the maintainer to tune. On three weeks of the store channel (to 2026-12-10) these
// raised nothing: they are conservative, checked for quiet, and loosened a step if more is wanted.
export const DRIFT = {
  // "Recent" is the last this many days; "before" is every visit earlier.
  recentDays: 3,
  // Visits to the page in the recent days, at least, before saying a question or option is gone or
  // new (its visits, for the options of a question).
  minRecent: 5,
  // Visits to the page before them, at least: a page seen a handful of times has no history.
  minBefore: 15,
  // Distinct installs among the recent visits, at least (as a fill's pageChanged asks for 2): one
  // agent's odd run is not the carrier's page.
  minInstalls: 2,
  // A question counts as always there when it showed on at least this share of the earlier visits.
  minRate: 0.9,
  // An option counts as always (or newly) there when it showed on at least this share of a period's
  // visits of its question.
  optionShare: 0.8,
  // Lists longer than this (states, makes, years, a quote's drivers) change by themselves.
  maxOptions: 30,
};

const squash = (s) => String(s ?? '').toLowerCase().replace(/['’*]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const tidy = (o) => String(o ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const KIND = { select: 'combo', radio: 'radio', checkbox: 'checkbox' };

// The answer a rule always gives, with what it also reads as: null for a rule whose answer comes
// from the intake (its value needs the intake) or that isn't a choice.
export function fixedAnswer(rule) {
  if (!rule || !['choice', 'bool'].includes(rule.kind)) return null;
  let v = rule.value;
  if (typeof v === 'function') {
    if (v.length > 0 && rule.source !== 'standard') return null;
    try { v = v(); } catch { return null; }
  }
  if (rule.kind === 'bool') return typeof v === 'boolean' ? { text: v ? 'Yes' : 'No', reads: v ? ['yes', 'y', 'true'] : ['no', 'n', 'false'], bool: true } : null;
  if (typeof v !== 'string' || !squash(v)) return null;
  let aliases = [];
  try { aliases = typeof rule.choiceAliases === 'function' ? rule.choiceAliases() : rule.choiceAliases ?? []; } catch { aliases = []; }
  return { text: v, reads: [v, ...(Array.isArray(aliases) ? aliases : [])].map(squash).filter(Boolean), bool: false };
}

// Whether an option reads as the answer: as the locator does, its text is the answer, or (for a
// choice, not a yes/no) begins with its words or has them in a row.
export function optionFits(answer, option) {
  const o = squash(option);
  if (!o) return false;
  return answer.reads.some((c) => o === c || (!answer.bool && (o.startsWith(`${c} `) || ` ${o} `.includes(` ${c} `))));
}

// The visits: one per carrier, page (and step) and session, with the questions it showed and each
// question's options. `only`: a set of carrier ids, default all. Time is when the layout was logged.
function visitsOf(events, tests, only) {
  const byId = new Map(CARRIERS.map((c) => [c.id, c]));
  const visits = new Map();
  const questions = new Map();
  for (const e of events) {
    if (!isPageLayout(e) || e.channel !== 'store' || !e.carrier || !e.page || !e.session || tests.has(e.session)) continue;
    const carrier = byId.get(e.carrier);
    if (!carrier || carrier.id === 'test' || (only && !only.has(carrier.id))) continue;
    if (reportsOf(e.carrier)?.portalPage?.(e.page) || !(e.fields ?? []).length) continue;
    const t = Date.parse(e.t);
    if (Number.isNaN(t)) continue;
    const page = e.step ? `${e.page} › ${layoutStep(e)}` : e.page;
    const pageKey = `${e.carrier}|${page}`;
    const visit = visits.get(`${pageKey}|${e.session}`) ?? { pageKey, carrier: e.carrier, page, t, install: e.install ?? null, state: e.context?.state ?? null, ids: new Set(), opts: new Map() };
    visit.t = Math.min(visit.t, t);
    visits.set(`${pageKey}|${e.session}`, visit);
    const fields = (e.fields ?? []).filter((f) => !/^Rater Autofill:|^Su Mo Tu We/.test(f.label ?? '')).map((f) => ({
      ref: f.ref ?? undefined, id: f.id ?? undefined, dataId: f.dataId ?? undefined,
      kind: f.type === 'dctinputdatefield' ? 'date' : KIND[f.kind] ?? 'text', caption: f.label, opts: (f.options ?? []).map(tidy).filter(Boolean), truncated: !!f.optionsTruncated,
    }));
    const qs = questions.get(pageKey) ?? new Map();
    questions.set(pageKey, qs);
    for (const f of fields) {
      const id = questionId(e.carrier, page, f);
      const text = questionId(e.carrier, page, { kind: f.kind, caption: f.caption });
      visit.ids.add(id).add(text);
      if (!qs.has(id)) {
        // What fills it now (as the coverage report decides: a rule's name, text or option), once per question.
        const claim = claimingRule(f, carrier, page, fields);
        qs.set(id, { id, text, carrier: e.carrier, page, ref: f.ref ?? null, caption: f.caption ?? '', kind: f.kind, mapped: claim.status === 'filled', rule: claim.rule ?? null, answer: claim.status === 'filled' ? fixedAnswer(claim.def) : null });
      }
      const set = visit.opts.get(id) ?? new Set();
      for (const o of f.opts) set.add(o);
      if (f.truncated) set.truncated = true;
      visit.opts.set(id, set);
      if (text !== id) visit.opts.set(text, set);
    }
  }
  return { visits: [...visits.values()], questions };
}

// What is drifting at `cutoff` (ms): the recent visits (`recentDays` before it) against the earlier ones.
function evaluate({ visits, questions }, cutoff, limits) {
  const out = [];
  const recentFrom = cutoff - limits.recentDays * DAY;
  const pages = new Map();
  for (const v of visits) {
    if (v.t > cutoff) continue;
    const p = pages.get(v.pageKey) ?? { before: [], recent: [] };
    (v.t < recentFrom ? p.before : p.recent).push(v);
    pages.set(v.pageKey, p);
  }
  for (const [pageKey, { before: allBefore, recent }] of pages) {
    if (recent.length < limits.minRecent || new Set(recent.map((v) => v.install)).size < limits.minInstalls) continue;
    // A question may show for one state only: judge the recent visits against the earlier ones of
    // the same states, not a history of other states. (Visits that logged no state are not narrowed.)
    const states = new Set(recent.map((v) => v.state));
    const before = states.has(null) ? allBefore : allBefore.filter((v) => states.has(v.state));
    if (before.length < limits.minBefore) continue;
    for (const q of questions.get(pageKey).values()) {
      if (!q.mapped) continue;
      const has = (v) => v.ids.has(q.id) || v.ids.has(q.text);
      const earlier = before.filter(has);
      const now = recent.filter(has);
      const where = { carrier: q.carrier, page: q.page, ref: q.ref, caption: q.caption, rule: q.rule };
      // (a) The question every earlier visit showed shows on none of the recent ones.
      if (earlier.length / before.length >= limits.minRate && now.length === 0) {
        out.push({ kind: 'drift-vanished', ...where, key: `v|${q.id}`, before: earlier.length, of: before.length, recent: recent.length, lastSeen: new Date(Math.max(...earlier.map((v) => v.t))).toISOString().slice(0, 10) });
        continue;
      }
      // (b) A mapped choice's options, or the fixed answer a rule gives, against what the page lists now.
      if (now.length < limits.minRecent || earlier.length < limits.minBefore) continue;
      const lists = (vs) => vs.map((v) => v.opts.get(q.id) ?? v.opts.get(q.text) ?? new Set());
      const was = lists(earlier);
      const is = lists(now);
      const share = (ls, o) => ls.filter((s) => s.has(o)).length / ls.length;
      const hasOptions = (ls) => ls.filter((s) => s.size).length / ls.length >= limits.optionShare;
      if (!hasOptions(was) || !hasOptions(is) || [...was, ...is].some((s) => s.truncated)) continue;
      const wasAll = new Set(was.flatMap((s) => [...s]));
      const isAll = new Set(is.flatMap((s) => [...s]));
      const lost = [...wasAll].filter((o) => share(was, o) >= limits.optionShare && !isAll.has(o));
      const gained = [...isAll].filter((o) => share(is, o) >= limits.optionShare && !wasAll.has(o));
      const fits = (ls) => ls.filter((s) => [...s].some((o) => optionFits(q.answer, o))).length / ls.length;
      const valueGone = !!q.answer && fits(was) >= limits.optionShare && fits(is) === 0;
      if (wasAll.size > limits.maxOptions && !valueGone) continue;
      if (!lost.length && !gained.length && !valueGone) continue;
      out.push({ kind: 'drift-options', ...where, key: `o|${q.id}`, gained: gained.slice(0, 6), lost: lost.slice(0, 6), valueGone: valueGone ? q.answer.text : null, recent: now.length });
    }
  }
  return out;
}

/**
 * The drift alerts in the usage log: what shows now (the last `recentDays` before `asOf`) and did
 * not at `since` (the start of the review's window), so an alert is said once, on the day it
 * begins, as the other daily signals are (new questions). Without `since`, all that shows now.
 * @param {object[]} events  the whole log (history is the baseline), loadEvents shape
 * @param {{tests?: Set<string>, since?: string|null, asOf?: string|number|null, limits?: typeof DRIFT, only?: Set<string>|null}} [opts]
 *   tests: test sessions (testSessionsOf); asOf: default the newest page_layout of the log
 * @returns {Array<Record<string, any>>} each { kind: 'drift-vanished' | 'drift-options', carrier, page, ref, caption, rule, ... }
 */
export function driftAlerts(events, { tests = new Set(), since = null, asOf = null, limits = DRIFT, only = null } = {}) {
  const data = visitsOf(events, tests, only);
  const end = asOf != null ? (typeof asOf === 'number' ? asOf : Date.parse(asOf)) : Math.max(0, ...data.visits.map((v) => v.t));
  const was = since && Number.isFinite(Date.parse(since)) ? new Set(evaluate(data, Date.parse(since), limits).map((a) => a.key)) : new Set();
  return evaluate(data, end, limits).filter((a) => !was.has(a.key)).map(({ key, ...a }) => a);
}
