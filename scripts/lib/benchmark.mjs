// @ts-check
// Replay benchmark: today's rules against the answers agents left in recorded quotes.
//
// For each recorded quote whose intake PDF is on this computer (matched by its fingerprint), the
// intake is read again with today's normalization (as of the day it was loaded), and every
// question the quote answered is given to the rule that claims it today, as the fill engine and
// the coverage report pair them (claimingRule: data-model name, then its text on its page; a field
// recorded before names falls back to the rule path that filled it). That rule's answer is
// compared with the quote's final answer (finalAnswers: autofill the agent kept, the agent's
// correction, the agent's own answer, or the page's answer the agent left).
//
// The agent's final answer is a proxy for the right one, not proof: a correction can be a
// legitimate exception for that client. Choice matching covers pagekit's exact, yes/no, state and
// dollar-amount tiers; a pick that depends on the page's options (a band, a prefix, "any but")
// is `unsure`, and one that depends on whether its own list offers a limit (`onlyIf`) is read from
// the options the quote's layouts recorded. Typed text is never logged, so a text answer is
// compared through the intake paths the agent's text matched (matchesIntake) or the rule path that
// filled it.
//
// A quote filled with an agent's own defaults (agent defaults: its agent_settings logged them) is
// replayed with those defaults, so their answers compare as the fill gave them (source agent-default),
// never as a rule that now differs.

import { normalizeIntake } from '../../src/normalize.js';
import { buildPlan } from '../../src/plan.js';
import { GENERIC_RULES } from '../../src/rules.js';
import { fieldInfo } from '../../src/schema.js';
import { matchIntake, normalizeForMatch } from '../../src/usage.js';
import { STATES } from '../../src/util.js';
import { get } from '../../src/shared/record-paths.js';
import { isPageLayout, quoteSessions, sessionContexts } from './events.mjs';
import { claimingRule } from './coverage.mjs';
import { finalAnswers, isChoice } from './final-answers.mjs';
import { replayer } from './agent-defaults.mjs';

/** @import { ClientRecord, FieldStep } from '../../types.js' */
/**
 * The benchmark keeps detail in memory and excludes it from saved results.
 * @typedef {{group: string, value?: string, matches?: string[], path?: string}} FinalAnswer
 * @typedef {object} ReviewDetail
 * @property {FieldStep|null} step
 * @property {FinalAnswer|null} truth
 * @property {ClientRecord|undefined} record
 * @property {string} unit
 * @property {string|null} state
 * @property {string|null} businessClass
 * @property {string[]|null} options
 * @property {string|null} mappedPath
 *
 * @typedef {object} ReviewRow
 * @property {string} id
 * @property {string|null} answer
 * @property {string|null} filled
 * @property {string|null} today
 * @property {string|null} pairedBy
 * @property {string|null} [reason]
 * @property {boolean} intakeEdited
 * @property {boolean} [withDefaults]
 * @property {string} session
 * @property {string} carrier
 * @property {string} question
 * @property {string} page
 * @property {string} [step]
 * @property {string} label
 * @property {string|null} kind
 * @property {string|null} group
 * @property {string} status
 * @property {string|null} source
 * @property {string|null} rule
 * @property {string} result
 * @property {string} intakeId
 * @property {ReviewDetail} [detail]
 */

// pagekit's normalisation for option text.
const squash = (s) => String(s ?? '').toLowerCase().replace(/['’*]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// pagekit's moneyTokens: "$1M CSL" -> [1000000], "$100k with a $1,000 Deductible" -> [100000, 1000].
function moneyTokens(s) {
  const out = [];
  for (const m of String(s).matchAll(/\$?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|m|mm|million|thousand)?\b/gi)) {
    let n = parseFloat(m[1].replace(/,/g, ''));
    const unit = (m[2] ?? '').toLowerCase();
    if (unit === 'k' || unit === 'thousand') n *= 1e3;
    else if (unit) n *= 1e6;
    out.push(Math.round(n));
  }
  return out;
}

// Whether today's step would pick the option the quote ended on. `options`: the question's options in
// the quote's layout, when it recorded them.
export function choiceVerdict(step, answer, options = null) {
  if (['pick-not', 'first-option', 'selected-option', 'address-suggest'].includes(step.kind)) return 'unsure';
  const got = squash(answer);
  // An answer that depends on what lists offer (`onlyIf`: GEICO's Medical Payments $5,000, Not
  // Included where it offers no limit, W44-26), as the page kit reads them: from the question's own
  // options when the layout has them (a limit is an option with an amount). None holding is the
  // agent's; a condition on another question's list, or options not recorded, can't be told here.
  if (step.onlyIf?.length) {
    if (options?.length && step.onlyIf.every((x) => !x.path)) {
      const limit = options.some((t) => moneyTokens(t).length > 0);
      const holds = step.onlyIf.find((x) => x.limit === limit);
      if (!holds) return 'unsure';
      step = { ...step, value: holds.value ?? step.value };
    } else if (step.onlyIf.some((x) => x.value != null && squash(x.value) === got)) return 'unsure';
  }
  if (step.kind === 'bool') {
    const yes = !!step.value;
    if (answer === 'checked' || answer === 'unchecked') return (answer === 'checked') === yes ? 'agree' : 'differ';
    if (/^(yes|y|true)$/.test(got)) return yes ? 'agree' : 'differ';
    if (/^(no|n|false)$/.test(got)) return yes ? 'differ' : 'agree';
    return 'unsure';
  }
  const cands = step.kind === 'state'
    ? [squash(step.value), squash(STATES[String(step.value).toUpperCase()])].filter(Boolean)
    : [step.value, ...(step.choiceAliases ?? [])].map(squash);
  if (cands.includes(got)) return 'agree';
  // A number matched to a band ("201-500", "More than 500 miles") depends on the page's options.
  if (step.kind === 'int') return 'unsure';
  const want = typeof step.value === 'number' ? [step.value] : moneyTokens(step.value);
  const have = moneyTokens(answer);
  if (want.length && have.length) return want.length === have.length && want.every((n, i) => n === have[i]) ? 'agree' : 'differ';
  // pagekit also takes the one option that starts with or contains the answer.
  if (cands.some((c) => (c.length >= 2 && got.startsWith(c)) || (c.length >= 3 && got.includes(c)))) return 'unsure';
  return 'differ';
}

// Whether today's step would type what the quote ended with. `answer`: { path } when the agent
// kept an autofill of that rule path, { matches } when the agent typed it (the intake paths it
// equalled; none: a value that isn't on the intake, or a cleared box).
export function textVerdict(step, answer, record) {
  if (['pick-not', 'first-option', 'selected-option', 'address-suggest'].includes(step.kind)) return 'unsure';
  const want = normalizeForMatch(step.kind === 'bool' ? (step.value ? 'Yes' : 'No') : step.value);
  if (answer.path) {
    const before = get(record, answer.path);
    // A generated path (`progressive.q230`) holds no value to read: the rule's output may have changed.
    if (answer.path === step.path) return before == null ? 'unsure' : 'agree';
    return before == null ? 'unsure' : normalizeForMatch(before) === want ? 'agree' : 'differ';
  }
  for (const m of answer.matches) {
    const part = m.endsWith(':part');
    const v = get(record, m.replace(/:part$/, ''));
    if (v == null) continue;
    if (part ? normalizeForMatch(v).includes(want) && want.length >= 3 : normalizeForMatch(v) === want) return 'agree';
  }
  // Today's value equals no intake field either (derived: an owner's first name, digits of a
  // phone): the agent's text, which matched none, may be the same.
  return matchIntake(record, String(step.value)).length ? 'differ' : 'unsure';
}

// What the quote ended on, and who gave it: `kept` (autofill the agent left), `corrected` (the
// agent changed our answer), `agent` (answered by the agent, not autofilled), `page` (the page's
// answer: one it gave, or a default the agent left). null: not known.
function truthOf(a, choice) {
  const group = a.corrected ? 'corrected' : a.autofilled && a.source === 'autofill' ? 'kept' : a.source === 'agent' ? 'agent' : a.source === 'page' ? 'page' : null;
  if (!group) return null;
  if (choice) return a.value == null || a.value === '' ? null : { group, value: a.value };
  if (group === 'kept') return a.mappedPath ? { group, path: a.mappedPath } : null;
  return a.matches ? { group, matches: a.matches } : null;
}

// The vehicle, driver or trailer a page is about, from the answer's unit (`<view unit>@<row>`).
export function activeOf(unit) {
  const m = String(unit).split('@')[0].match(/^(v|d|tr)(\d+)$/);
  return m ? { [{ v: 'vehicles', d: 'drivers', tr: 'trailers' }[m[1]]]: Number(m[2]) } : {};
}

// A rule's kind of step, as buildPlan gives it.
const kindOf = (rule) => rule.kind ?? (rule.path ? fieldInfo(rule.path).kind : 'text');

// A rule by the path its step had when it filled (a field recorded before names, which no rule
// claims by text today): `drivers[0].dob` is `drivers[].dob`, `progressive.q2B9` its q.
function ruleByPath(carrier, path, unique = false) {
  if (!path) return null;
  const want = path.replace(/\[\d+\]/g, '[]');
  const rules = [...(carrier.rules ?? []), ...(carrier.useGenericRules !== true ? [] : GENERIC_RULES)];
  const found = rules.filter((r) => (r.path ?? (r.q ? `${carrier.id}.q${r.q}` : null)) === want);
  // Rules that repeat a path (the owner's and the business's city) can't be told apart by it.
  return unique && found.length > 1 ? null : found[0] ?? null;
}

// A question without an id (AmWINS) is found by its element id or data-id, which its events don't
// carry: from the quote's own layouts of that page and step (any step when the event names none), by
// the question's text, when every field reading it there has the same ids.
function elementIds(events) {
  const seen = new Map();
  for (const e of events) {
    if (!isPageLayout(e) || !e.session) continue;
    for (const f of e.fields ?? []) {
      if (f.q || (!f.id && !f.dataId) || !squash(f.label)) continue;
      // Also under any step: an answer whose event names no step.
      for (const step of [e.step ?? '', '*']) {
        const k = `${e.session}|${e.page}|${step}|${squash(f.label)}`;
        const ids = seen.get(k) ?? new Map();
        ids.set(`${f.id}|${f.dataId}`, { id: f.id ?? null, dataId: f.dataId ?? null });
        seen.set(k, ids);
      }
    }
  }
  return (session, a) => {
    const ids = seen.get(`${session}|${a.page}|${a.step ?? '*'}|${squash(a.label)}`);
    return ids?.size === 1 ? [...ids.values()][0] : null;
  };
}

// The options a question showed in a quote's layouts, by its text on its page (GEICO's coverage
// lists have no data-model name and a new id each render), for a choice that depends on them
// (`onlyIf`); null when none were recorded.
function layoutOptions(events) {
  const seen = new Map();
  for (const e of events) {
    if (!isPageLayout(e) || !e.session) continue;
    for (const f of e.fields ?? []) {
      if (!f.options?.length || !squash(f.label)) continue;
      const k = `${e.session}|${e.page}|${squash(f.label)}`;
      seen.set(k, [...new Set([...(seen.get(k) ?? []), ...f.options.map((o) => (typeof o === 'string' ? o : o?.text ?? ''))])]);
    }
  }
  return (session, a) => seen.get(`${session}|${a.page}|${squash(a.label)}`) ?? null;
}

// Today's answer for one recorded question: { status, step?, rule?, pairedBy? }. status: `none`
// (no rule claims it; the agent's), `unsure` (only a selector might claim it, or which unit's row
// can't be told), `agent` (a rule leaves it to the agent), `ignored`, `blank` (no answer from this
// intake), or `value`.
function today(a, unit, record, carrier, element, overlay = null) {
  const f = { ref: a.ref ?? a.layout?.ref ?? undefined, caption: a.layout?.caption ?? a.label, kind: a.layout?.kind ?? a.kind, opts: a.layout?.opts, ...(element ?? {}) };
  let claim = claimingRule(f, carrier, a.page);
  // A checkbox takes only a yes/no rule (pagekit `fits`): the fill engine goes on to the next rule.
  const skipped = new Set();
  while (f.kind === 'checkbox' && claim.def && kindOf(claim.def) !== 'bool' && skipped.size < 20) {
    skipped.add(claim.def);
    const rules = [...(carrier.rules ?? []), ...(carrier.useGenericRules !== true ? [] : GENERIC_RULES)].filter((r) => !skipped.has(r));
    claim = claimingRule(f, { ...carrier, rules, useGenericRules: false }, a.page);
    claim.generic = !!claim.def && GENERIC_RULES.includes(claim.def);
  }
  let rule = claim.def;
  let pairedBy = 'page';
  // A question without an id (AmWINS) is paired by its text alone, which can't say whether a
  // selector rule would have found it first (a recording without element ids, before 0.8.1) or
  // whether it sits in a row section, where label rules never answer (rowSections). Then only the
  // rule that filled it in that quote pairs it.
  // A rule whose text repeats on the page (askAfter) claims only the first field after its anchor,
  // which needs the page's fields in order: not known here, so only the rule that filled it pairs.
  const repeated = !!claim.def?.askAfter;
  const unclear = repeated || !a.q && (claim.passedUnsure || (claim.status === 'unsure' && !claim.unnamed) || (claim.generic && carrier.rowSections?.length));
  if (unclear) {
    rule = ruleByPath(carrier, a.mappedPath, repeated);
    if (!rule) return { status: 'unsure', reason: repeated ? 'repeated text' : element ? 'row section' : 'no element ids' };
    pairedBy = 'path';
  } else if (claim.status === 'unsure' && !claim.unnamed) {
    return { status: 'unsure', rule: claim.rule, reason: 'selector' };
  } else if (claim.status === 'none') {
    // A named field no rule claims any more stays the agent's; only a field recorded before names
    // is found again by the rule path that filled it.
    if (f.ref) return { status: 'none' };
    rule = ruleByPath(carrier, a.mappedPath);
    pairedBy = 'path';
    if (!rule) return { status: 'none' };
  } else if (claim.generic && !f.ref) {
    // A field recorded without its data-model name, which a generic label rule claims by text: the
    // carrier's own rule that filled it in that quote finds it by name on the live page.
    const own = ruleByPath(carrier, a.mappedPath);
    if (own && (carrier.rules ?? []).includes(own)) { rule = own; pairedBy = 'path'; }
  }
  const name = rule.name ?? rule.path ?? rule.q ?? rule.label;
  const active = activeOf(unit);
  const steps = buildPlan(record, { ...carrier, rules: [rule], useGenericRules: false, actions: [] }, active, { overlay }).filter(
    /** @returns {s is FieldStep} */ (s) => s.kind !== 'action',
  );
  if (!steps.length) return { status: 'blank', rule: name, pairedBy };
  // Several units' steps (Rates rows, a driver list): the page's own unit, else one answer for all.
  // An answer that names no vehicle, driver or trailer (recorded before views) can't pick a row.
  const own = Object.keys(active).length ? steps.filter((s) => s.activeVehicle === true) : [];
  const pick = own.length === 1 ? own : steps;
  const same = new Set(pick.map((s) => JSON.stringify([s.value, s.note, s.ignore]))).size === 1;
  if (!same) return { status: 'unsure', rule: name, pairedBy, reason: 'which unit' };
  const step = pick[0];
  // Where today's answer comes from (intake, derived, standard, fact, attestation; plan.js), or the
  // agent's own default (agent-default) the quote logged.
  const source = step.source ?? null;
  if (step.ignore) return { status: 'ignored', rule: name, pairedBy, source, step };
  if (step.note && step.value == null) return { status: 'agent', rule: name, pairedBy, source, step };
  if (step.value == null) return { status: 'blank', rule: name, pairedBy, source, step };
  return { status: 'value', step, rule: name, pairedBy, source };
}

// What a step's value reads as in the report (choices only: typed text is never shown).
export const shown = (step, kind) => (step.kind === 'bool' ? (kind === 'checkbox' ? (step.value ? 'checked' : 'unchecked') : step.value ? 'Yes' : 'No')
  : typeof step.value === 'object' ? null : String(step.value));

/**
 * @param {{session?: string, type?: string}[]} events  from loadEvents()
 * @param {{carriers: {id: string}[], raws: Map<string, Record<string, string>>, detail?: boolean}} opts  raws: intake
 *   fingerprint -> the PDF's fields (readIntakeFields); detail: give each row a non-enumerable
 *   `detail` (today's step, the quote's answer, the intake record) for the answer key
 * @returns {{rows: ReviewRow[], quotes: number, replayed: number, missing: string[], edited: number}}
 *   one row per recorded answer: result `agree`, `differ`, `unsure`, `blank` (no answer today),
 *   `left` (the agent's today: no rule, or one that leaves it), or `unknown` (the quote's answer
 *   isn't known)
 */
export function benchmark(events, { carriers, raws, detail = false }) {
  const contexts = sessionContexts(events);
  const quotes = quoteSessions(events);
  const answers = finalAnswers(events);
  const byId = new Map(carriers.map((c) => [c.id, c]));
  // The agent corrected the intake in the panel: the PDF read again doesn't hold those corrections.
  const editedSessions = new Set(events.filter((e) => e.type === 'intake_edit' && e.session).map((e) => e.session));
  const elementOf = elementIds(events);
  const optionsOf = layoutOptions(events);
  // agent defaults: the overlay each quote's logged defaults replay with.
  const overlayOf = replayer(events);
  const rows = [];
  const missing = new Set();
  let replayed = 0;
  for (const [session, perSession] of answers) {
    const ctx = contexts.get(session);
    if (!quotes.has(session) || !ctx) continue;
    const raw = raws.get(ctx.intakeId);
    if (!raw) { missing.add(ctx.intakeId); continue; }
    replayed++;
    const intake = normalizeIntake(raw, { today: new Date(ctx.t) });
    const record = 'record' in intake ? intake.record : undefined;
    for (const [key, a] of perSession) {
      const carrier = byId.get(a.carrier);
      if (!carrier) continue;
      const unit = a.q ? key.slice(key.lastIndexOf('#') + 1) : '';
      const kind = a.layout?.kind === 'combo' ? 'combo' : a.kind ?? a.layout?.kind;
      const choice = isChoice(kind);
      const truth = truthOf(a, choice);
      const overlay = overlayOf(session, carrier.id);
      const now = today(a, unit, record, carrier, a.q ? null : elementOf(session, a), overlay);
      let result;
      let reason = now.reason ?? null;
      if (!truth) result = 'unknown';
      else if (now.status === 'value') {
        result = choice ? choiceVerdict(now.step, truth.value, a.layout?.opts ?? optionsOf(session, a)) : textVerdict(now.step, truth, record);
        if (result === 'unsure') reason = choice ? 'depends on the page\'s options' : 'derived or suggested text';
      } else result = { none: 'left', agent: 'left', ignored: 'left', blank: 'blank', unsure: 'unsure' }[now.status];
      const row = {
        id: `${session}|${key}`,
        session,
        intakeId: ctx.intakeId,
        carrier: a.carrier,
        question: a.question,
        page: a.page,
        ...(a.step ? { step: a.step } : {}),
        label: a.layout?.caption ?? a.label ?? '',
        kind: kind ?? null,
        group: truth?.group ?? null,
        // Choices only: the option the quote ended on, the one we filled, and today's.
        answer: choice ? truth?.value ?? null : null,
        filled: choice && a.autofilled ? a.filledValue ?? null : null,
        today: choice && now.step ? shown(now.step, kind) : null,
        status: now.status,
        rule: now.rule ?? null,
        source: now.source ?? null,
        pairedBy: now.pairedBy ?? null,
        result,
        ...(result === 'unsure' ? { reason } : {}),
        intakeEdited: editedSessions.has(session),
        // Replayed with the agent's own defaults the quote logged (agent defaults).
        ...(overlay ? { withDefaults: true } : {}),
      };
      // In memory only, for TNI's answer key (answer-key.mjs): today's step, the quote's answer and
      // the intake read again. Not enumerable, so --save never writes the intake's values.
      if (detail) Object.defineProperty(row, 'detail', { value: { step: now.step ?? null, truth, record, unit, state: ctx.state ?? null, businessClass: ctx.businessClass ?? null, options: a.layout?.opts ?? null, mappedPath: a.mappedPath ?? null } });
      rows.push(row);
    }
  }
  return { rows, quotes: [...answers.keys()].filter((s) => quotes.has(s)).length, replayed, missing: [...missing], edited: [...editedSessions].filter((s) => rows.some((r) => r.session === s)).length };
}

// Counts by who gave the quote's answer and how today's rules answer it.
export function summarize(rows) {
  const out = {};
  for (const r of rows) {
    if (!r.group) continue;
    const g = (out[r.group] ??= { total: 0, agree: 0, differ: 0, unsure: 0, blank: 0, left: 0 });
    g.total++;
    g[r.result]++;
  }
  return out;
}

export { byQuestion } from './review-questions.mjs';

// Kinds of change between two runs, the ones to check first first.
export const CHANGES = [
  ['differs', 'now differs from the agent'],
  ['handed', 'handed to the agent'],
  ['agrees', 'now agrees'],
  ['withdrawn', 'a differing answer withdrawn'],
  ['other', 'other'],
];

// What a change of result means: a new answer unlike the agent's (`differs`), an answer that
// agreed now left to the agent (`handed`: more work, not a wrong answer), a new agreement, a
// differing answer no longer given (`withdrawn`), or a change to or from unsure.
export function changeKind(was, now) {
  if (now === 'differ') return 'differs';
  if (now === 'agree') return 'agrees';
  if (was === 'agree' && (now === 'left' || now === 'blank')) return 'handed';
  if (was === 'differ' && (now === 'left' || now === 'blank')) return 'withdrawn';
  return 'other';
}

// Answers whose result changed between two saved runs (the same quotes, before and after a rule change).
export function compareRuns(before, after) {
  const prev = new Map(before.map((r) => [r.id, r]));
  const changed = [];
  for (const r of after) {
    const p = prev.get(r.id);
    if (p && p.result !== r.result) changed.push({ ...r, was: p.result, wasToday: p.today, change: changeKind(p.result, r.result) });
  }
  return changed;
}
