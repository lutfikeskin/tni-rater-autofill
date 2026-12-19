// Learns from usage events what each carrier question's answer should be.
//
// For every quote (session) and question it works out the final answer and who gave it:
// autofill, the agent, or the page itself. Across quotes it then proposes:
//   standard   an unmapped question agents answer the same way nearly every time: a question for
//              the maintainer (is it TNI's standard?), never a ready rule
//   byState    an unmapped question whose answer is consistent within each state
//   mapping    an unmapped text box whose typed value matches the same intake field every time
//   review     a mapped question whose autofill answer agents change often, under the current rules
//   pageAnswer a question left to the agent where they let the page's own answer stand
//   pageSets   an unmapped question the page itself answers (its own cascade), the same nearly every time
//   agent      an unmapped question agents answer the same way that is an attestation or a client
//              fact: the agent's (or the intake's), never a TNI standard
// Apart from them, `undecided`: the questions left to the agent repeatedly that none of these
// answers, which scripts/rule-proposals.mjs asks Luna to draft a proposal for, offline.
// Suggestions are for a person to review; nothing is changed automatically. A habit is no TNI
// standard until the maintainer decides it is and records it (AGENTS.md), so a possible standard
// comes with its evidence and the decision to make, never with a rule line to paste.

import { quotePage, sessionContexts } from './events.mjs';
import { fieldIdentities, layoutStep } from './layouts.mjs';
import { fieldStatus } from './coverage.mjs';
import { isOwnDefault } from './agent-defaults.mjs';
import { scrubReview } from './review-privacy.mjs';

import { isChoice, textOf, finalAnswers } from './final-answers.mjs';
import { tally } from './signals/keys.mjs';
export { questionOf, finalAnswers } from './final-answers.mjs';

// Labels the recorder gives a page's own controls (AmWINS: the file button, a pager, a row's
// Delete): no question, so no candidate (compared lower-cased, after textOf).
// Trailing dots, ellipses or a colon don't make one a question ("Browse …", audit 2026-11-07 LEARN-04).
const UI_CHROME = /^(browse|delete coverage|\d+ of \d+|select files?)[\s.…:]*$/;
// A label that is only the redaction's tokens (GEICO's coverage rows read as their vehicle, which
// the log redacts to "[client]") names no question.
const blind = (label) => !/[a-z0-9]/.test(textOf(label).replace(/\[client\]/g, ''));
// Answers that are never TNI's to standardise (AGENTS.md: a standard is a TNI rulebook entry;
// attestations are the agent's): a question that reads as an attestation or consent, or as a fact
// about the client (its filings, its identifying numbers). Read from its text and its data-model name.
// First-person or consent wording only: "Declarations page" or "Prior authorization" asks no
// attestation (Claude review on PR #372).
const ATTESTATION =
  /\b(i agree|agrees? to|i certify|certif(ies|ication)|attest|consent|i acknowledge|acknowledge that|i declare|declare that|e-?sign|sign (here|below)|i understand|i confirm|i authori[sz]e|i warrant)/;
const CLIENT_FACT =
  /\b(filings?|mcs-?90|bmc-?\d*|federal liability|usdot|dot number|mc number|fein|social security|ssn|date of birth|vin)\b/;
export const agentsOwn = (o) => {
  const text = `${textOf(o.label)} ${String(o.field ?? '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[._]/g, ' ')
    .toLowerCase()}`;
  return ATTESTATION.test(text) ? 'attestation' : CLIENT_FACT.test(text) ? 'fact' : null;
};

const share = (counts, n) =>
  [...counts].sort((x, y) => y[1] - x[1]).map(([v, c]) => ({ value: v, count: c, share: c / n }));

function matchedPaths({ matches }) {
  if (!matches.length) return ['(no intake match)'];
  return matches.map((path) => path.replace(/:part$/, ''));
}

function rankAnswers(list) {
  const counts = new Map();
  for (const o of list) tally(counts, o.value);
  return share(counts, list.length);
}

// The rules agents fill with now: the fingerprint of the newest fill run that names one (null: no
// fill in the log names one, from before fingerprints). By time, not by the text of `t` (another
// offset or precision would sort wrong; CodeRabbit on PR #373); a fill without a readable time
// can't be the newest.
export function newestRules(events) {
  let newest = null;
  let at = -Infinity;
  for (const e of events) {
    const t = Date.parse(e.t);
    if (e.type === 'fill_run' && e.rules && t >= at) {
      newest = e;
      at = t;
    }
  }
  return newest?.rules ?? null;
}

/**
 * @param {Array<import("./signals/keys.mjs").ReportEvent & {intakeId?: string}>} all   from loadEvents()
 * @param {{carriers?: Array<Pick<import('../../types.js').CarrierConfig, 'id' | 'rules' | 'useGenericRules'>>, minIntakes?: number, threshold?: number, rules?: string | null, excludeSessions?: Set<string> | null}} [opts]
 *   minIntakes: how many different intake PDFs a suggestion needs (quotes of one PDF, such as a
 *   sample retried many times, count once); rules: the rule files' fingerprint a rule review counts
 *   answers of (default: the newest the agents' fills name, newestRules, test runs left out;
 *   null: every fill's); excludeSessions: the test runs (testSessionsOf in signals.mjs), left out
 *   as every other report leaves them out: a fixture or synthetic intake's answers were chosen on
 *   purpose and are no agents' habit
 */
export function learn(
  all,
  { carriers = [], minIntakes = 5, threshold = 0.9, rules: rulesOpt, excludeSessions = null } = {},
) {
  const events = excludeSessions?.size ? all.filter((e) => !excludeSessions.has(e.session)) : all;
  const testRunsLeftOut =
    events === all
      ? 0
      : new Set(
          all.filter((e) => e.session && excludeSessions.has(e.session)).map((e) => e.session),
        ).size;
  // The current rules from the agents' fills, after test runs are left out: a maintainer's test
  // build is never "current".
  const rules = rulesOpt === undefined ? newestRules(events) : rulesOpt;
  const contexts = sessionContexts(events);
  const ids = fieldIdentities(events);
  const answers = finalAnswers(events, ids);
  const byId = new Map(carriers.map((c) => [c.id, c]));
  // A question is mapped when a current rule claims it, as the fill engine and the coverage report
  // pair them (fieldStatus: by data-model name, else its text on its page). With an id, 'unsure'
  // counts too, so an existing rule's question isn't suggested again. Without one (AmWINS, GEICO)
  // it doesn't: the event names no element id, so every selector rule of the page reads 'unsure'
  // and no question would ever be new; the fill's own results (`ruled`) say when a rule matched.
  const claimed = (o) => {
    const carrier = byId.get(o.carrier);
    if (!carrier) return false;
    const f = {
      ref: o.ref ?? o.layout?.ref ?? undefined,
      caption: o.layout?.caption ?? o.label,
      kind: o.layout?.kind ?? o.kind,
    };
    const { status } = fieldStatus(f, carrier, o.page);
    return status !== 'none' && (!!o.q || status !== 'unsure');
  };

  // question -> observations across quotes (one per quote and unit: a quote's vehicles each count)
  const byQuestion = new Map();
  for (const [session, perSession] of answers) {
    const state = contexts.get(session)?.state ?? '?';
    for (const a of perSession.values()) {
      const list = byQuestion.get(a.question) ?? [];
      list.push({ ...a, session, state });
      byQuestion.set(a.question, list);
    }
  }

  const suggestions = {
    standard: [],
    byState: [],
    mapping: [],
    review: [],
    pageAnswer: [],
    pageSets: [],
    agent: [],
  };
  // Support counts intake PDFs (by fingerprint; a quote without one counts as its own). Every
  // event carries its quote's fingerprint, so a log without the intake_loaded event (a capped
  // export, a slice of days) still knows it.
  const fingerprints = new Map();
  for (const e of events)
    if (e.session && e.intakeId && !fingerprints.has(e.session))
      fingerprints.set(e.session, e.intakeId);
  const intakeOf = (session) =>
    fingerprints.get(session) ?? contexts.get(session)?.intakeId ?? session;
  const quotesOf = (list) => new Set(list.map((o) => o.session)).size;
  const intakesOf = (list) => new Set(list.map((o) => intakeOf(o.session))).size;
  // A suggestion reports the support it qualified on, not every observation of its question.
  const support = (list) => ({ intakes: intakesOf(list), quotes: quotesOf(list) });
  const observedSteps = new Map();
  // Questions left to the agent in at least minIntakes intake PDFs that no suggestion above answers
  // (no standard, per-state answer, mapping, page answer, page cascade or agent's line): the
  // offline rule proposals' candidates (scripts/rule-proposals.mjs), never a rule themselves.
  const undecided = [];

  for (const [key, obs] of byQuestion) {
    const [carrier] = key.split('|');
    // The question's wording as the page draws it (a layout's caption) over an event's, which can
    // be the recorder's guess at the text before the field.
    const caption = obs.find((o) => o.layout?.caption)?.layout.caption;
    const first = {
      ...(obs.find((o) => o.label) ?? obs[0]),
      ...(caption ? { label: caption } : {}),
    };
    // Rule examples can truncate this text mid-identifier.
    first.label = scrubReview(first.label);
    const named = obs.find((o) => o.ref ?? o.layout?.ref);
    const field = named ? (named.ref ?? named.layout.ref) : null;
    // A question without an id (AmWINS) is known by its text alone: one with none, or one that is
    // the page's own chrome (a file button, a pager, a row's Delete), is no question to suggest a
    // rule for (the 2026-10-06 review listed "Browse" and "1 of 1").
    // A label that is only redacted text names none either, unless its key does (a coverage row).
    if (
      !first.q &&
      !field &&
      !first.coverage &&
      (blind(first.label) || UI_CHROME.test(textOf(first.label)))
    )
      continue;
    // A question off the quote (a login, the carrier's portal: GEICO's gateway search, Progressive's
    // home page) gets no suggestion, as the answer key keys none (quotePage).
    if (!quotePage(carrier, first.page)) continue;
    const selector = `${carrier}|${target({ ...first, field })}`;
    const steps = observedSteps.get(selector) ?? new Set();
    for (const o of obs) steps.add(o.step ?? '(no step)');
    observedSteps.set(selector, steps);
    const isMapped = obs.some((o) => o.autofilled || o.ruled) || claimed({ ...first, ref: field });
    const base = {
      carrier,
      q: first.q,
      field,
      page: first.page,
      ...(first.step ? { step: first.step } : {}),
      ...(first.coverage ? { coverage: first.coverage } : {}),
      label: first.label ?? '',
    };

    if (isMapped) {
      // An answer filled with the agent's own default (agent defaults) says nothing about TNI's rule:
      // its correction is the agent overriding themselves (the weekly signals count those apart).
      // Only answers today's rules filled (`rules`): a correction of a rule since changed says
      // nothing about the rule now, and would keep a fixed rule on the list for good. Earlier
      // builds' answers are shown beside it, before and after the change, apart from answers whose
      // rules aren't known (a build from before fingerprints, or a fill on another page whose run
      // the log doesn't hold; CodeRabbit on PR #373).
      const all = obs.filter((o) => o.autofilled && !isOwnDefault(o.ruleSource));
      const filled = rules ? all.filter((o) => o.rules === rules) : all;
      const corrected = filled.filter((o) => o.corrected);
      if (intakesOf(filled) >= minIntakes && corrected.length / filled.length >= 0.2) {
        const changes = new Map();
        for (const o of corrected) tally(changes, o.correction);
        const counts = (list) => ({
          filled: list.length,
          corrected: list.filter((o) => o.corrected).length,
        });
        const others = rules ? all.filter((o) => o.rules !== rules) : [];
        suggestions.review.push({
          ...base,
          ...support(filled),
          filled: filled.length,
          corrected: corrected.length,
          rate: corrected.length / filled.length,
          changes: share(changes, corrected.length),
          otherRules: counts(others.filter((o) => o.rules)),
          unknownRules: counts(others.filter((o) => !o.rules)),
        });
      }
      continue;
    }

    // Answers someone gave (autofill or the agent): not one the page set itself (a cascade, pageSets
    // below) or held when the agent left it (pageLeft, pageAnswer below), which say nothing about
    // how agents answer.
    const given = (o) =>
      o.value !== undefined && o.value !== null && o.value !== '' && isChoice(o.kind ?? 'select');
    const choices = obs.filter((o) => !o.pageLeft && o.source !== 'page' && given(o));
    const left = obs.filter((o) => o.leftToAgent);

    function summary(list, [winner, ...others] = rankAnswers(list)) {
      return {
        ...base,
        ...support(list),
        answers: list.length,
        answer: winner.value,
        share: winner.share,
        others,
      };
    }

    if (intakesOf(choices) >= minIntakes) {
      const result = summary(choices);
      // An attestation or a client fact is never a standard, nor a per-state one: the agent's, or
      // the intake's to map. Its line keeps it with the agent.
      const own = agentsOwn({ ...first, field });
      if (own) {
        suggestions.agent.push({ ...result, why: own, rule: agentRule({ ...first, field }, own) });
        continue;
      }
      if (result.share >= threshold) {
        suggestions.standard.push({ ...result, kind: first.kind, decide: decision(result.answer) });
        continue;
      }
      // Consistent within each state?
      const states = new Map();
      for (const o of choices) {
        const m = states.get(o.state) ?? new Map();
        tally(m, o.value);
        states.set(o.state, m);
      }
      const perState = [...states].map(([state, m]) => {
        const n = [...m.values()].reduce((x, y) => x + y, 0);
        return { state, n, ...share(m, n)[0] };
      });
      if (perState.length > 1 && perState.every((s) => s.share >= threshold && s.n >= 2)) {
        suggestions.byState.push({
          ...base,
          ...support(choices),
          answers: choices.length,
          perState: perState.map(({ state, value, n }) => ({ state, value, n })),
        });
        continue;
      }
    } else {
      // A question the extension left to the agent, whose page answer they let stand in nearly
      // every quote and never changed to another: a candidate to leave as the page has it. A
      // default the agents kept, not proof it fits every client.
      const leftAsIs = obs.filter((o) => o.pageLeft);
      if (left.length && intakesOf(leftAsIs) >= minIntakes) {
        const ranked = rankAnswers(leftAsIs);
        const result = summary(leftAsIs, ranked);
        if (
          result.share >= threshold &&
          choices.every((o) => o.source !== 'agent' || o.value === result.answer)
        ) {
          suggestions.pageAnswer.push({
            ...result,
            // Kept with the agent (a note), never left as the page has it: these are often the
            // client's decisions (a coverage limit, a payment plan), where a default proves nothing.
            rule: `{ ${target({ ...first, field })}, name: ${quote(`${String(first.label ?? '').slice(0, 70)} (agent's; page default ${result.answer})`)}, note: ${quote(`The page's answer "${result.answer}" was left in ${ranked[0].count} of ${leftAsIs.length} answers (${result.quotes} quotes, ${result.intakes} intake PDFs); confirm it for this client.`)} },`,
          });
          continue;
        }
      }

      // What the page set on its own (a cascade from another answer), nearly always the same, where
      // agents gave too few answers to judge: reported, never a rule (the page answers it already).
      const pageSet = obs.filter((o) => o.source === 'page' && !o.pageLeft && given(o));
      if (intakesOf(pageSet) >= minIntakes) {
        const result = summary(pageSet);
        if (result.share >= threshold) {
          suggestions.pageSets.push(result);
          continue;
        }
      }

      const typed = obs.filter((o) => o.matches);
      if (intakesOf(typed) >= minIntakes) {
        const counts = new Map();
        for (const observation of typed) {
          for (const path of matchedPaths(observation)) tally(counts, path);
        }
        const ranked = share(counts, typed.length);
        if (ranked[0].value !== '(no intake match)' && ranked[0].share >= 0.8) {
          const path = ranked[0].value.replace(/\[\d+\]/, '[]');
          suggestions.mapping.push({
            ...base,
            ...support(typed),
            answers: typed.length,
            path,
            share: ranked[0].share,
            rule: `{ ${target({ ...first, field })}, path: '${path}' },`,
          });
          continue;
        }
      }
    }
    if (intakesOf(left) >= minIntakes) {
      undecided.push(undecidedOf({ base, first, field, left, choices, obs }, support, ids));
    }
  }
  // A question known only by its text (AmWINS) gets a rule by its label, which no step constrains:
  // two observed steps' questions reading the same would get one selector, even when only one has
  // enough support for a suggestion. Such suggestions get no ready rule, only a note naming the steps.
  const pasted = [...suggestions.mapping, ...suggestions.pageAnswer, ...suggestions.agent].filter(
    (s) => s.rule,
  );
  for (const s of pasted) {
    // A coverage row (cov:COMP) is found by its element id, never by its label (its vehicle).
    if (s.coverage) {
      s.rule = null;
      s.manualRule = `a coverage row (cov:${s.coverage}) whose label is its vehicle: write the rule by hand by its id (as GEICO's [id$="_<coverage>"] rules)`;
      continue;
    }
    const steps = [...(observedSteps.get(`${s.carrier}|${target(s)}`) ?? [])];
    if (steps.length < 2) continue;
    s.rule = null;
    s.manualRule = `the same label on steps ${steps.join(', ')}: a label rule would match each step; write the rule by hand so it finds this step's question only`;
  }
  for (const list of [...Object.values(suggestions), undecided])
    list.sort((a, b) => b.intakes - a.intakes || b.quotes - a.quotes);
  return {
    quotes: answers.size,
    intakes: new Set([...answers.keys()].map(intakeOf)).size,
    questions: byQuestion.size,
    rules,
    testRunsLeftOut,
    suggestions: scrubReview(suggestions),
    undecided: scrubReview(undecided),
  };
}

// A question left to the agent with no suggestion: what a rule proposal is drafted from and scored
// against. Its options as the page's layouts drew them, the agents' final picks, and for a text box
// the intake fields the typed answers matched (field_change matchesIntake: the paths, never the
// values). `left`: how many answers (a quote's units each count) it was left to the agent in.
function undecidedOf({ base, first, field, left, choices, obs }, support, ids) {
  // Each answer counts a value once, and shares are of the answers: a typed answer can match two
  // intake fields.
  const perAnswerShares = (perAnswer) => {
    const counts = new Map();
    perAnswer.forEach((values) => new Set(values).forEach((v) => tally(counts, v)));
    return share(counts, perAnswer.length);
  };
  const typed = obs.filter((o) => o.matches && o.source === 'agent');
  // A question without an id (AmWINS, GEICO) has no layout of its own: its page's captured layout
  // gives its options by its caption, when that caption names one question there (byCaption; within
  // its step, byStepCaption, when the answer names one), so a choice no agent picked can still be
  // proposed (CodeRabbit on #419).
  // An answer that names its step looks in that step only: another step's options sharing the
  // caption are not its question's.
  const layoutOf = (o) =>
    o.layout ??
    (o.step
      ? ids.byStepCaption.get(`${o.carrier}|${o.page} › ${layoutStep(o)}|${textOf(o.label)}`)
      : ids.byCaption.get(`${o.carrier}|${o.page}|${textOf(o.label)}`)) ??
    null;
  const options = [...new Set(obs.flatMap((o) => layoutOf(o)?.opts ?? []).map(String))];
  const kind = first.kind ?? obs.find((o) => o.kind)?.kind ?? null;
  return {
    ...base,
    ...support(left),
    field,
    kind,
    options,
    left: left.length,
    answers: choices.length,
    agentAnswers: perAnswerShares(choices.map((o) => [String(o.value)])),
    typed: typed.length,
    typedMatches: perAnswerShares(
      typed.map((o) => matchedPaths(o).map((path) => path.replace(/\[\d+\]/, '[]'))),
    ),
  };
}

const quote = (s) =>
  `'${String(s ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")}'`;

// How a suggested rule finds its question, as the fill engine does: a question with an id by its
// data-model name on its page (field, pageOnly) with its wording as the check, else by its text on
// its page (ask), never by the id. Other questions (AmWINS) by their label, as before.
function target(o) {
  if (o.field)
    return `field: ${quote(o.field)}, page: ${quote(o.page)}, pageOnly: true, ask: ${quote(o.label)}`;
  if (o.q) return `page: ${quote(o.page)}, ask: ${quote(o.label)}`;
  return `label: '${squash(o.label)}'`;
}

// The maintainer's decision on a possible standard (maintainer, 2026-11-07: every suggested TNI
// standard is decide-only). Only a recorded TNI standard may answer what the intake doesn't
// (AGENTS.md), so the report asks; the rule is written once the answer is TNI's.
export const decision = (answer) =>
  `Is "${answer}" TNI's standard here? If so, record it in TNI's rulebook (a standard entry in src/ai/rulebook/, saying who decided and when) and write its rule with that entry (tni) and a concept; if it depends on the client, map it from the intake or keep it with the agent.`;

// An attestation or a client fact agents answer the same way: kept with the agent (a note, never
// filled: plan.js fills no `attestation` or `fact`), or mapped from the intake by hand.
function agentRule(o, why) {
  const label = String(o.label ?? '').slice(0, 70);
  return why === 'attestation'
    ? `{ ${target(o)}, concept: '<choose a concept>', name: ${quote(`${label} (the agent's: attestation)`)}, source: 'attestation', note: 'Yours to confirm with the client; never ticked for you.' },`
    : `{ ${target(o)}, concept: '<choose a concept>', name: ${quote(`${label} (client fact: map it from the intake, else the agent's)`)}, source: 'fact', note: 'A fact about the client: answer it from the intake.' },`;
}

const squash = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/['’*]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
