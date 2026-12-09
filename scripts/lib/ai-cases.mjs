// Live eval cases from what the AI saw: each page-review group the panel logged (ai_context: the
// request a model got, its answer and the check that let picks through), with the option each
// question's quote ended on as the expected answer. A group is Luna's or OpenAI Decisions' (`engine`),
// both logged in one shape (each question's pick as a request option), so they are scored alike and
// side by side; a Luna group also says which picks the Decisions cross-check agreed with. A case can
// be sent again to another model, prompt or policy and scored on the same questions; scoring the
// logged answers here gives the baseline, including the suggestions no decision event scores
// (scripts/lib/ai-score.mjs counts them as undecided).
//
// The expected option follows the scorecard's rules (ai-score.mjs): Luna's choice put in and not
// changed by the agent afterwards stands; else the last change to the question after the review, by
// the agent or the page; else the page's own answer left standing. It is the agent's final answer,
// a proxy for the right one, and none when nothing says what the quote ended on. A value that is
// none of the question's visible options (the page changed them, or a text the agent typed) keeps
// its value and no option.
//
// The logged request names TNI's rulebook rules by id only when they are the rulebook's own text
// (src/ai/luna.js safeCapture, src/ai/decisions.js decisionsCapture); withRules puts that text back
// from the rulebook at hand.

import { createHash } from 'node:crypto';
import { rulebookFor } from '../../src/ai/tni-rules.js';
import { KEPT_OFF, PUT_IN, outcomeIndex, sameChoice, wilson } from './ai-score.mjs';

const LEAVE = '__leave__';

/**
 * Build the cases.
 * @param {any[]} all  usage events in time order (loadEvents)
 * @param {{since?: string|null, excludeSessions?: Set<string>|null}} opts
 *   since: only reviews from then on; excludeSessions: test runs (testSessionsOf)
 */
export function aiCases(all, { since = null, excludeSessions = null } = {}) {
  const events = excludeSessions?.size ? all.filter((e) => !excludeSessions.has(e.session)) : all;
  const { resolve, lastAfter, pageFinal, at } = outcomeIndex(events);
  const from = since ? Date.parse(since) : -Infinity;

  // The decisions on each question in each view, in time order, to find the one after a review.
  const decisions = new Map();
  for (const e of events) {
    if (e.type !== 'ai_decision' || !e.session || !(PUT_IN.has(e.decision) || KEPT_OFF.has(e.decision))) continue;
    const question = resolve(e);
    if (!question) continue;
    const k = `${e.session}|${question}|${e.view ?? ''}`;
    decisions.set(k, [...(decisions.get(k) ?? []), e]);
  }

  const cases = [];
  let truncated = 0;
  for (const e of events) {
    if (e.type !== 'ai_context' || !e.session || at(e) < from) continue;
    if (!e.request?.fields) { truncated++; continue; }
    const questions = {};
    const expected = {};
    for (const [id, field] of Object.entries(e.request.fields)) {
      const ref = e.refs?.[id] ?? {};
      // The question as an ai_decision about it would name it (same page, view, code and text).
      const question = resolve({ ...e, type: 'ai_decision', q: ref.q ?? null, key: ref.key ?? undefined, label: field?.label ?? '' });
      if (!question) continue;
      questions[id] = question;
      const k = `${e.session}|${question}`;
      // A decision on it from this review on (an automatic pick logs within the review itself).
      const mine = (decisions.get(`${k}|${e.view ?? ''}`) ?? []).filter((d) => at(d) >= at(e) - 60_000);
      const putIn = mine.find((d) => PUT_IN.has(d.decision));
      let value = null;
      let by = null;
      if (putIn) {
        const c = lastAfter(k, at(putIn), e.view, 'agent');
        [value, by] = c ? [c.to, 'agent'] : [putIn.choice, 'kept'];
      } else {
        const c = lastAfter(k, at(e), e.view);
        if (c) [value, by] = [c.to, c.by === 'agent' ? 'agent' : 'page'];
        else {
          value = pageFinal(e.session, question);
          by = value == null ? null : 'page';
        }
      }
      if (value == null) continue;
      const option = Object.entries(field?.options ?? {}).find(([, label]) => sameChoice(label, value))?.[0] ?? null;
      expected[id] = { option, value, by };
    }
    cases.push({
      id: createHash('sha256').update(`${e.session}|${e.t}|${Object.keys(e.request.fields).join(',')}`).digest('hex').slice(0, 12),
      t: e.t, session: e.session, intakeId: e.intakeId ?? null, carrier: e.carrier, page: e.page ?? null, view: e.view ?? null,
      v: e.v ?? null, engine: e.engine === 'decisions' ? 'decisions' : 'luna', model: e.model ?? null, policy: e.policy ?? null, promptHash: e.promptHash ?? null,
      request: e.request, refs: e.refs ?? {}, answer: e.answer ?? null, check: e.check ?? null, crossCheck: e.crossCheck ?? null, error: e.error ?? null,
      questions, expected,
    });
  }
  const score = (list) => scoreCases(list, (c) => c.answer, (c) => c.check);
  return {
    cases, truncated,
    summary: {
      ...score(cases),
      engines: Object.fromEntries(ENGINES.map((engine) => [engine, score(cases.filter((c) => c.engine === engine))])),
      crossCheck: crossCheckScore(cases),
    },
  };
}

/** The engines a page review's group may be from (ai_context `engine`). */
export const ENGINES = ['luna', 'decisions'];

/**
 * The Decisions cross-check of Luna's picks against the quotes' answers: of the picks it agreed
 * with and those it refused, how many were right (Luna's option the expected one). A refusal that
 * was right cost a good automatic pick; an agreement that was wrong let a bad one through.
 * @param {any[]} cases
 */
export function crossCheckScore(cases) {
  const agreed = { right: 0, wrong: 0 };
  const refused = { right: 0, wrong: 0 };
  for (const c of cases) {
    if (c.engine !== 'luna' || !c.crossCheck) continue;
    for (const [id, ok] of Object.entries(c.crossCheck)) {
      const want = c.expected[id]?.option;
      const option = c.answer?.decisions?.[id]?.option;
      if (want == null || !option || option === LEAVE) continue;
      (ok ? agreed : refused)[option === want ? 'right' : 'wrong']++;
    }
  }
  return {
    agreed: { ...agreed, accuracy: wilson(agreed.right, agreed.right + agreed.wrong) },
    refused: { ...refused, accuracy: wilson(refused.right, refused.right + refused.wrong) },
  };
}

/**
 * Score answers against the cases' expected options: Luna's logged ones by default, or another
 * model's for the same requests. `answerOf(case)` and `checkOf(case)` return the {decisions} a
 * proposing and a checking call gave (or null).
 *
 * proposed: each option proposed against the expected one; picked: those the check supported (or
 * all proposed when there was no check), what would have reached the agent; refusedRight: proposals
 * the check refused that were right; leftAnswered: questions left that the quote answered with one
 * of their options.
 * @param {any[]} cases
 * @param {(c: any) => any} answerOf
 * @param {(c: any) => any} [checkOf]
 */
export function scoreCases(cases, answerOf, checkOf = () => null) {
  const n = { groups: cases.length, failed: 0, fields: 0, expected: 0, offList: 0 };
  const proposed = { right: 0, wrong: 0 };
  const picked = { right: 0, wrong: 0 };
  let refusedRight = 0;
  let leftAnswered = 0;
  let left = 0;
  for (const c of cases) {
    const answer = answerOf(c);
    const check = checkOf(c);
    if (!answer?.decisions) { n.failed++; continue; }
    for (const id of Object.keys(c.request.fields)) {
      n.fields++;
      const want = c.expected[id];
      if (want) n.expected++;
      if (want && want.option == null) n.offList++;
      const option = answer.decisions[id]?.option;
      if (!option || option === LEAVE) {
        left++;
        if (want?.option != null) leftAnswered++;
        continue;
      }
      if (want?.option == null) continue;
      const right = option === want.option;
      proposed[right ? 'right' : 'wrong']++;
      const supported = check?.decisions?.[id]?.supported;
      if (supported === false) { if (right) refusedRight++; continue; }
      picked[right ? 'right' : 'wrong']++;
    }
  }
  return {
    ...n,
    left,
    leftAnswered,
    refusedRight,
    proposed: { ...proposed, accuracy: wilson(proposed.right, proposed.right + proposed.wrong) },
    picked: { ...picked, accuracy: wilson(picked.right, picked.right + picked.wrong) },
  };
}

/**
 * A case's request as Luna got it: the rulebook rules it names by id given their text again, from
 * the rulebook at hand. `missing` lists the ids today's rulebook no longer has.
 * @param {{request: any, carrier: string}} c
 */
export function withRules({ request, carrier }) {
  const rules = new Map(rulebookFor(carrier).map((rule) => [rule.id, rule]));
  const missing = [];
  // Luna's: sources by id, a rule's text as `rule`.
  const sources = {};
  for (const [id, source] of Object.entries(request.sources ?? {})) {
    if (source?.basis === 'tni_rule' && source.rule == null) {
      if (rules.has(id)) sources[id] = { ...source, rule: rules.get(id).text };
      else { sources[id] = source; missing.push(id); }
    } else sources[id] = source;
  }
  // Decisions': the input's rules as a list, each with its id, kind and text.
  const state = request.state && Array.isArray(request.state.rules) ? {
    ...request.state,
    rules: request.state.rules.map((r) => {
      if (r?.text != null) return r;
      if (!rules.has(r?.id)) { missing.push(r?.id); return r; }
      const { id, kind, text } = rules.get(r.id);
      return { id, kind, text };
    }),
  } : request.state;
  return { request: { ...request, ...(request.sources ? { sources } : {}), ...(state ? { state } : {}) }, missing };
}
