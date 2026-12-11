// The drift canary of the daily review: what the other drift signals (a fill's pageChanged, new
// questions without a rule: daily.mjs) don't say, the inverse. A question a rule fills that agents'
// pages stopped showing (a dead rule), and a mapped choice question whose options changed, or whose
// fixed answer (a TNI standard, or a fixed carrier choice) no longer matches any option. From the
// page_layout events only (layouts.mjs shape of a field), counted as the other daily signals are:
// the store channel, test sessions left out (signals.mjs testSessionsOf), one visit being one
// quote session's look at one page (every layout it logged for it, joined).
//
// Conditional questions come and go, so a question's presence is judged against its own history:
// an alert needs it on nearly every earlier visit since it was first seen (`minRate`) and on none
// of the recent ones (`minRecent` or more). It only alerts: what to answer instead, or whether a
// standard changes, is the maintainer's call (AGENTS.md). Renamed observations (a fill's `renamed`)
// are another signal: a question whose rule knows it by its wording too (a rule's `ask` or `label`)
// still shows while a field reads the same, as the fill then finds it by its text or says it was
// renamed; one whose rule knows it by its data-model name or id only is gone once that is, as
// nothing else says its rule went idle.

import { CARRIERS } from '../../src/carriers.js';
import { hasPrivateOptions, scrubPatterns } from '../../src/redaction.js';
import { matchHow } from '../../src/kit/apply.js';
import { questionId, receivedAt } from './daily.mjs';
import { claimingRule } from './coverage.mjs';
import { isPageLayout } from './events.mjs';
import { layoutStep } from './layouts.mjs';
import { reportsOf } from './carrier-reports.mjs';

const DAY = 24 * 3600 * 1000;

// Proposed, for the maintainer to tune. On the store channel from 2026-11-19 to 12-10 these raised
// nothing on any day, nor did a step or two looser, while watching about 20 pages, 180 mapped
// questions and 55 fixed answers a day (3 recent visits instead of 5 watched about 4% more
// questions and 10% more answers): conservative, checked for quiet; loosened a step if more is
// wanted.
export const DRIFT = {
  // "Recent" is the last this many days; "before" is every visit earlier.
  recentDays: 3,
  // Visits to the page in the recent days, at least, before saying a question or option is gone or
  // new (its visits, for the options of a question).
  minRecent: 5,
  // Visits to the page before them, at least, and to a question since it first showed: a page seen a
  // handful of times has no history.
  minBefore: 15,
  // Distinct installs among the recent visits, at least (as a fill's pageChanged asks for 2), and
  // among the visits that show an option said to be new or gone: one agent's odd run, or a list of
  // one agent's clients, is not the carrier's page.
  minInstalls: 2,
  // A question counts as always there when it showed on at least this share of the earlier visits
  // since it first did.
  minRate: 0.9,
  // An option counts as always (or newly) there when it showed on at least this share of a period's
  // visits of its question.
  optionShare: 0.8,
  // Lists longer than this (states, makes, years, a quote's drivers) change by themselves.
  maxOptions: 30,
};

const tidy = (o) => String(o ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const KIND = { select: 'combo', radio: 'radio', checkbox: 'checkbox' };

// The answer a rule gives with no intake, as the fill's step for it (what the locator matches): a
// constant (`() => 'Not selected'`), or a TNI standard's value called without an intake. A standard
// that reads the intake (Yes for a spouse, else No; No unless the notes say otherwise) gives its
// answer for an intake that says nothing, and only that one is checked. Null for any other rule
// whose answer needs the intake, that isn't a choice, or whose answer follows the page's lists
// (`onlyIf`: GEICO's Medical Payments is Not Included where no limit is offered).
export function fixedAnswer(rule) {
  if (!rule || !['choice', 'bool'].includes(rule.kind) || rule.onlyIf != null) return null;
  let v = rule.value;
  if (typeof v === 'function') {
    if (v.length > 0 && rule.source !== 'standard') return null;
    try { v = v(); } catch { return null; }
  }
  if (rule.kind === 'bool' ? typeof v !== 'boolean' : typeof v !== 'string' || !v.trim()) return null;
  let aliases = [];
  try { aliases = typeof rule.choiceAliases === 'function' ? rule.choiceAliases() : rule.choiceAliases ?? []; } catch { aliases = []; }
  return {
    text: rule.kind === 'bool' ? (v ? 'Yes' : 'No') : v,
    step: { kind: rule.kind, value: v, choiceAliases: Array.isArray(aliases) ? aliases.filter((a) => typeof a === 'string') : [], matchStart: !!rule.matchStart, matchName: !!rule.matchName },
  };
}

// Whether a list's options hold the answer, as the fill picks one: the locator's own matchHow
// (src/kit/locator.js: its text or an alias, an amount, the one option beginning with or having its
// words), so "matches no option now" is what the fill would meet.
export function optionFits(answer, options) {
  return !!matchHow([...options].map((text) => ({ text, value: text, el: null })), answer.step);
}

// The visits: one per carrier, page (and step) and session, with the questions it showed and each
// question's options. `only`: a set of carrier ids, default all. Time is when the layout was logged.
// A visit's ids are its fields' (questionId: a name, an id, else the kind and text), its texts every
// field's kind and text.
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
    const visit = visits.get(`${pageKey}|${e.session}`) ?? { pageKey, carrier: e.carrier, page, t, install: null, state: null, ids: new Set(), texts: new Set(), opts: new Map(), byText: new Map() };
    visit.t = Math.min(visit.t, t);
    // The first of its layouts that names them (one logged before the intake names no state).
    visit.install ??= e.install ?? null;
    visit.state ??= e.context?.state ?? null;
    visits.set(`${pageKey}|${e.session}`, visit);
    const fields = (e.fields ?? []).filter((f) => !/^Rater Autofill:|^Su Mo Tu We/.test(f.label ?? '')).map((f) => ({
      ref: f.ref ?? undefined, id: f.id ?? undefined, dataId: f.dataId ?? undefined,
      kind: f.type === 'dctinputdatefield' ? 'date' : KIND[f.kind] ?? 'text', caption: f.label,
      // A list naming the quote's clients or the agency's staff (redaction.js) is never compared.
      opts: hasPrivateOptions({ ref: f.ref, id: f.id, name: f.name }) ? [] : (f.options ?? []).map(tidy).filter(Boolean), truncated: !!f.optionsTruncated,
    }));
    const qs = questions.get(pageKey) ?? new Map();
    questions.set(pageKey, qs);
    for (const f of fields) {
      const id = questionId(e.carrier, page, f);
      const text = questionId(e.carrier, page, { kind: f.kind, caption: f.caption });
      visit.ids.add(id);
      visit.texts.add(text);
      if (!qs.has(id)) {
        // What fills it now (as the coverage report decides: a rule's name, text or option), once per
        // question, and whether that rule knows its wording (`ask`, `label`).
        const claim = claimingRule(f, carrier, page, fields);
        const filled = claim.status === 'filled';
        qs.set(id, { id, text, carrier: e.carrier, page, ref: f.ref ?? null, caption: f.caption ?? '', kind: f.kind, mapped: filled, rule: claim.rule ?? null, worded: filled && !!(claim.def?.ask || claim.def?.label), answer: filled ? fixedAnswer(claim.def) : null });
      }
      const set = visit.opts.get(id) ?? new Set();
      for (const o of f.opts) set.add(o);
      if (f.truncated) set.truncated = true;
      visit.opts.set(id, set);
      if (!visit.byText.has(text)) visit.byText.set(text, set);
    }
  }
  return { visits: [...visits.values()], questions };
}

const newest = (visits) => visits.reduce((m, v) => Math.max(m, v.t), 0);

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
  const installs = (vs) => new Set(vs.map((v) => v.install).filter(Boolean)).size;
  for (const [pageKey, { before: allBefore, recent }] of pages) {
    if (recent.length < limits.minRecent || installs(recent) < limits.minInstalls) continue;
    // A question may show for one state only: judge the recent visits against the earlier ones of
    // the states they named, not a history of other states. Not narrowed when none named one.
    const states = new Set(recent.map((v) => v.state).filter(Boolean));
    const before = states.size ? allBefore.filter((v) => states.has(v.state)) : allBefore;
    if (before.length < limits.minBefore) continue;
    for (const q of questions.get(pageKey).values()) {
      if (!q.mapped) continue;
      // Shown: by its own name or id, or by its text in a field recorded without either (before
      // names were kept); by its text in any field when its rule knows its wording (header).
      const has = (v) => v.ids.has(q.id) || v.ids.has(q.text) || (q.worded && v.texts.has(q.text));
      const earlier = before.filter(has);
      const now = recent.filter(has);
      const where = { carrier: q.carrier, page: q.page, ref: q.ref, caption: q.caption, rule: q.rule };
      // (a) The question every earlier visit showed since it first did shows on none of the recent
      // ones: one the carrier added lately is judged on the visits since, not on a history before it.
      const first = earlier.reduce((m, v) => Math.min(m, v.t), Infinity);
      const since = before.filter((v) => v.t >= first);
      if (since.length >= limits.minBefore && earlier.length / since.length >= limits.minRate && now.length === 0) {
        out.push({ kind: 'drift-vanished', ...where, key: `v|${q.id}`, before: earlier.length, of: since.length, recent: recent.length, lastSeen: new Date(newest(earlier)).toISOString().slice(0, 10) });
        continue;
      }
      // (b) A mapped choice's options, or the fixed answer a rule gives, against what the page lists now.
      if (now.length < limits.minRecent || earlier.length < limits.minBefore) continue;
      const optsOf = (v) => v.opts.get(q.id) ?? v.opts.get(q.text) ?? v.byText.get(q.text) ?? new Set();
      const was = earlier.map(optsOf);
      const is = now.map(optsOf);
      const share = (ls, o) => ls.filter((s) => s.has(o)).length / ls.length;
      const hasOptions = (ls) => ls.filter((s) => s.size).length / ls.length >= limits.optionShare;
      if (!hasOptions(was) || !hasOptions(is) || [...was, ...is].some((s) => s.truncated)) continue;
      const wasAll = new Set(was.flatMap((s) => [...s]));
      const isAll = new Set(is.flatMap((s) => [...s]));
      // An option is the carrier's when several installs' visits show it, and it names no client (the
      // log's [client] mark, or an address or VIN redaction.js would take out): the comment is public.
      const carrierOption = (vs, o) => !/\[client\]/i.test(o) && scrubPatterns(o) === o && installs(vs.filter((v) => optsOf(v).has(o))) >= limits.minInstalls;
      const lost = [...wasAll].filter((o) => share(was, o) >= limits.optionShare && !isAll.has(o) && carrierOption(earlier, o));
      const gained = [...isAll].filter((o) => share(is, o) >= limits.optionShare && !wasAll.has(o) && carrierOption(now, o));
      const fits = (ls) => ls.filter((s) => optionFits(q.answer, s)).length / ls.length;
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
 * not for the run before, so an alert is said once, on the day it begins, as the other daily
 * signals are (new questions). That run's look is the same one on the events it had: those received
 * before `since` (the start of the review's window, as uncoveredQuestions in daily.mjs takes it), on
 * its newest layout; a layout uploaded late is new to this run. Without `since`, all that shows now.
 * @param {object[]} events  the whole log (history is the baseline), loadEvents shape
 * @param {{tests?: Set<string>, since?: string|null, asOf?: string|number|null, limits?: typeof DRIFT, only?: Set<string>|null}} [opts]
 *   tests: test sessions (testSessionsOf); asOf: default the newest page_layout of the log
 * @returns {Array<Record<string, any>>} each { kind: 'drift-vanished' | 'drift-options', carrier, page, ref, caption, rule, ... }
 */
export function driftAlerts(events, { tests = new Set(), since = null, asOf = null, limits = DRIFT, only = null } = {}) {
  const data = visitsOf(events, tests, only);
  const end = asOf != null ? (typeof asOf === 'number' ? asOf : Date.parse(asOf)) : newest(data.visits);
  const from = since ? Date.parse(since) : NaN;
  const known = Number.isFinite(from) ? visitsOf(events.filter((e) => Date.parse(receivedAt(e)) < from), tests, only) : null;
  const was = new Set(known ? evaluate(known, newest(known.visits), limits).map((a) => a.key) : []);
  return evaluate(data, end, limits).filter((a) => !was.has(a.key)).map(({ key, ...a }) => a);
}
