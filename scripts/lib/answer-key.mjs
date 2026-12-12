// @ts-check
// TNI's answer key: the right answer to each question a set of recorded quotes met, as a reviewer at
// TNI decided it, and today's rules scored against it.
//
// The benchmark (benchmark.mjs) compares today's rules with the agents' final answers, which are a
// proxy for the right ones. The key replaces the proxy for the quotes it covers: `npm run
// key:sheet` writes a local review page from the benchmark's pairing of questions and rules, the
// reviewer decides each answer there and saves key.json, and `npm run benchmark -- --key` scores
// today's rules (and, apart, the agents' answers) against it.
//
// A key entry's answer is one of:
//   { value }            this answer: a TNI standard or another fixed answer
//   { fromIntake: path } the intake's answer at that record path (`drivers[].dob`: the unit's
//                        driver); a blank intake answer is missing information, so the agent's
//   { agent: true }      the agent's: a client fact the intake doesn't give, or an attestation
//   { na: true }         not applicable: nobody should answer it
//   { perQuote: true }   (question entries only) it depends on the client: see each quote's entry
// with `by` (the reviewer) and `date`. A question entry may name the `states` it holds for.
// `proposed: true` marks an entry the reviewer confirmed as the sheet proposed it, without changing
// or typing it. A proposal is today's rule answer (or the agent's), so such entries agree with the
// rules by construction: scores are given for all entries and for the decided ones (the rest) apart.
//
// Question entries are keyed by question identity as the learner and benchmark group answers
// (`<carrier>|<page>|ref:<name>`, else the question's text on its page; AmWINS by page, step and
// text), never by a question id, which Progressive renumbers. A quote's entries are keyed by the
// intake's fingerprint, then the identity and unit (`…#v0@1`: vehicle 0, row 1) and win over the
// question's. Only quotes of the intakes listed under `quotes` are scored: the key holds for the
// quotes it was decided on. key.json, the review page and the PDFs hold client answers: they stay in
// ignored `layouts/`.

import fs from 'node:fs';
import { SECTIONS } from '../../src/schema.js';
import { get } from '../../src/shared/record-paths.js';
import { tally } from './signals/keys.mjs';
import { shown } from './benchmark.mjs';
import { AGENT_DEFAULT_SOURCE } from './agent-defaults.mjs';
import { isChoice } from './final-answers.mjs';
import { byIdOnly, keyCells, listPath, quotePage, unitName } from './key/entries.mjs';
import { agentVerdict, PAGE_PICKS, yesNo } from './key/score.mjs';
/** @import { ReviewRow } from './benchmark.mjs' */

export * from './key/entries.mjs';
export {
  agentVerdict,
  compareKey,
  keyEntries,
  keyVerdict,
  RESULTS,
  rightPercent,
  scoreCell,
  scoreKey,
  wanted,
} from './key/score.mjs';
export { keyByQuestion } from './review-questions.mjs';

// ---- The review sheet ----

// Coverage pages (Progressive's CoveragesRates, the AmWINS and GEICO coverage steps): what the
// client asked for decides these, quote by quote.
const COVERAGE_PAGE = /CoveragesRates|› (?:Quote & )?Coverages\b/;

// How a value reads on the sheet.
function show(step, kind) {
  if (!step || step.value == null) return null;
  if (step.value && typeof step.value === 'object')
    return step.value.not ? `any but "${step.value.not}"` : JSON.stringify(step.value);
  return isChoice(kind)
    ? shown(step, kind)
    : step.kind === 'bool'
      ? yesNo(step.value)
      : String(step.value);
}
// Whether the key can hold today's answer as a value: not a pick that depends on the page's options.
const holdable = (step) =>
  step?.value != null && typeof step.value !== 'object' && !PAGE_PICKS.includes(step.kind);
// A value as the key holds it: a yes/no as the page shows it (Yes, checked), else the rule's own
// (a number stays one).
const raw = (step, kind) => (step.kind === 'bool' ? shown(step, kind) : step.value);
const STATUS = {
  none: 'no rule',
  agent: 'left to the agent',
  ignored: 'left alone',
  blank: 'nothing from this intake',
  unsure: "can't pair",
};

function agentText(truth, kind) {
  if (!truth) return null;
  const who = {
    kept: 'kept autofill',
    corrected: 'corrected autofill',
    agent: 'agent',
    page: 'page default',
  }[truth.group];
  if (isChoice(kind)) return truth.value == null ? null : `${truth.value} (${who})`;
  if (truth.path) return `${who}: ${truth.path}`;
  if (truth.matches?.length) return `${who} typed = intake ${truth.matches.join(', ')}`;
  return `${who} typed text not on the intake`;
}

const readable = (v) =>
  v == null || v === '' ? '(blank)' : typeof v === 'object' ? JSON.stringify(v) : String(v);
// The intake answers behind a cell: the rule's path, the facts a derived rule read, the fields the
// agent's typed text equalled.
function intakeValues(c) {
  const { step, record } = c.row.detail;
  const paths = new Set();
  if (step?.source === 'intake' && step.path && !/^\w+\.q/.test(step.path)) paths.add(step.path);
  for (const p of step?.from ?? []) paths.add(p);
  const t = (c.truthRow ?? c.row).detail.truth;
  for (const p of t?.matches ?? []) paths.add(p.replace(/:part$/, ''));
  if (t?.path && get(record, t.path) !== undefined) paths.add(t.path);
  return [...paths].slice(0, 6).map((p) => [p, readable(get(record, p))]);
}

// A derived rule's answer for a quote, as the key keeps it: its value, or the agent's when the rule
// leaves it (a missing fact gives a note, never a guess). null: one the key can't hold (a pick by the
// page's options).
function frozen(c) {
  const { step } = c.row.detail;
  if (['agent', 'blank'].includes(c.row.status)) return { agent: true };
  if (c.row.status !== 'value' || c.row.source !== 'derived' || !holdable(step)) return null;
  return { value: raw(step, c.row.kind) };
}

const ranked = (map) => [...map].sort((a, b) => b[1] - a[1]).map(([text, n]) => ({ text, n }));

/**
 * The review page's model: one row per question (standards, mappings, questions left to the agent)
 * and one per quote where that client decides (coverage choices, answers the agent changed, today's
 * rules and the agent disagreeing, a quote today's rules answer differently from the question's
 * proposal). Each row carries a proposal; nothing in it is decided until the reviewer confirms it.
 * @param {ReviewRow[]} rows  benchmark rows with `detail`, of the quotes to key
 * @param {{key?: object|null}} opts  an existing key to resume
 */
export function sheetModel(rows, { key = null } = {}) {
  const cells = keyCells(rows);
  const byQuestion = new Map();
  const intakes = new Map();
  for (const c of cells) {
    const d = c.row.detail;
    const list = byQuestion.get(c.question) ?? [];
    list.push(c);
    byQuestion.set(c.question, list);
    if (!intakes.has(c.intake)) {
      intakes.set(c.intake, {
        id: c.intake,
        short: c.intake.slice(0, 8),
        state: d.state,
        businessClass: d.businessClass,
        carriers: new Set(),
        sessions: new Set(),
      });
    }
    const i = intakes.get(c.intake);
    i.carriers.add(c.row.carrier);
    i.sessions.add(c.row.session);
  }
  const questions = [];
  const cellRows = [];
  for (const [id, list] of byQuestion) {
    const first = list[0].row;
    const kind = first.kind;
    const valued = list.filter((c) => c.row.status === 'value');
    const standards = valued.filter((c) => c.row.source === 'standard');
    const mappings = valued.filter((c) => c.row.source === 'intake');
    // An agent's default may have replaced the standard in some quotes.
    let group = 'agent';
    if (standards.length || valued.some((c) => c.row.source === AGENT_DEFAULT_SOURCE)) {
      group = 'standard';
    } else if (mappings.length) {
      group = 'mapping';
    } else if (valued.some((c) => c.row.source === 'derived')) {
      const page = first.step ? `${first.page} › ${first.step}` : first.page;
      group = COVERAGE_PAGE.test(page) || COVERAGE_PAGE.test(id) ? 'coverage' : 'derived';
    }
    // The proposal for the question, and which quotes it covers as today's rules answer them.
    let proposal;
    // A standard the agents answered otherwise: what the reviewer chooses between.
    let choose = null;
    let covers;
    if (group === 'standard') {
      const answers = new Map();
      for (const c of standards)
        if (holdable(c.row.detail.step))
          tally(answers, JSON.stringify(raw(c.row.detail.step, kind)));
      const value = answers.size ? JSON.parse(ranked(answers)[0].text) : null;
      // A pick the key can't hold as a value (any option but one, the first option, the page's
      // suggestion): the option the agents' quotes ended on, else none (the reviewer types it).
      // agent defaults: a quote an agent's own default filled says what that agent wanted, never TNI's
      // answer, so it proposes nothing for the question. A question no quote filled with TNI's standard
      // (a standard's only because defaults filled it) proposes none: there, a quote left to the agent
      // is one client's choice, not TNI's.
      const tni = standards.length ? list.filter((c) => c.row.source !== AGENT_DEFAULT_SOURCE) : [];
      let proposed = value;
      if (value == null && isChoice(kind)) {
        const picked = new Map();
        for (const c of tni) {
          const v = (c.truthRow ?? c.row).detail.truth?.value;
          if (v != null && v !== '') tally(picked, v);
        }
        proposed = ranked(picked)[0]?.text ?? null;
      }
      const states = new Set(standards.map((c) => c.row.detail.state));
      // Restricted to those states only when a quote elsewhere gets another answer today.
      const elsewhere = tni.some(
        (c) => c.row.status !== 'unsure' && !states.has(c.row.detail.state),
      );
      // An agent who corrected it, or answered it themselves, otherwise: no answer is preselected;
      // the reviewer chooses between today's rule and the agents' answers.
      const others = new Map();
      for (const c of tni) {
        const tr = c.truthRow ?? c.row;
        if (proposed == null || !['corrected', 'agent'].includes(tr.group)) continue;
        if (
          agentVerdict(tr.detail.truth, { value: proposed }, isChoice(kind), tr.detail.record) ===
          'wrong'
        )
          tally(others, isChoice(kind) ? String(tr.detail.truth.value) : 'other typed text');
      }
      if (others.size) choose = { rules: proposed, agents: ranked(others) };
      proposal = {
        answer: proposed == null || others.size ? null : { value: proposed },
        ...(elsewhere ? { states: [...states].filter(Boolean).sort() } : {}),
      };
      covers = (c) =>
        c.row.status === 'value' &&
        c.row.source === 'standard' &&
        (value == null
          ? !holdable(c.row.detail.step)
          : JSON.stringify(raw(c.row.detail.step, kind)) === JSON.stringify(value));
    } else if (group === 'mapping') {
      const paths = new Map();
      for (const c of mappings) tally(paths, listPath(c.row.detail.step.path));
      const path = ranked(paths)[0].text;
      proposal = { answer: { fromIntake: path } };
      covers = (c) =>
        (c.row.status === 'value' &&
          c.row.source === 'intake' &&
          listPath(c.row.detail.step.path) === path) ||
        (c.row.status === 'blank' && c.row.source === 'intake');
    } else if (group === 'derived') {
      // The rule's answer for each quote, as listed on the row: confirmed, each becomes that quote's.
      proposal = { answer: { perQuote: true }, listed: true };
      covers = (c) => !!frozen(c);
    } else if (group === 'coverage') {
      proposal = { answer: { perQuote: true } };
      covers = () => false;
    } else {
      proposal = { answer: { agent: true } };
      covers = (c) => c.row.status !== 'value';
    }
    const today = new Map();
    const agents = new Map();
    const ids = [];
    for (const c of list) {
      const { detail: d, source, status } = c.row;
      const { detail: truthDetail, group: truthGroup } = c.truthRow ?? c.row;
      const t = truthDetail.truth;
      const text = status === 'value' ? show(d.step, kind) : (STATUS[status] ?? status);
      const agent = agentText(t, kind);
      tally(today, status === 'value' ? `${text} (${source})` : text);
      if (agent) tally(agents, agent);
      const attention = [];
      if (truthGroup === 'corrected') attention.push('the agent corrected the autofill');
      if (c.row.result === 'differ' || c.truthRow?.result === 'differ')
        attention.push("today's rules and the agent's answer differ");
      // A quote whose answer today's rules can't be paired with takes the question's answer.
      // agent defaults: an answer the agent's own default gave is theirs for that quote, not TNI's rule.
      if (source === AGENT_DEFAULT_SOURCE)
        attention.push("filled with the agent's own default, not TNI's");
      else if (status !== 'unsure' && !covers(c)) {
        const current = status === 'value' ? `${text}, ${source}` : text;
        attention.push(
          group === 'coverage'
            ? 'coverage choice'
            : `today's rules answer this quote differently (${current})`,
        );
      }
      // The quote's own proposal: today's answer, the agent's choice where they changed it, else the agent's.
      let answer;
      const agentChoice =
        isChoice(kind) && t?.value != null && ['corrected', 'agent'].includes(truthGroup)
          ? t.value
          : null;
      if (
        agentChoice != null &&
        attention.length &&
        !(group === 'coverage' && truthGroup === 'agent' && status === 'value')
      )
        answer = { value: agentChoice };
      else if (status === 'value' && source === 'intake' && d.step.path)
        answer = { fromIntake: listPath(d.step.path) };
      else if (status === 'value' && holdable(d.step)) answer = { value: raw(d.step, kind) };
      // A pick by the page's options: the option the quote ended on.
      else if (status === 'value' && isChoice(kind) && t?.value != null && t.value !== '')
        answer = { value: t.value };
      else if (!isChoice(kind) && t?.matches?.length)
        answer = { fromIntake: listPath(t.matches[0].replace(/:part$/, '')) };
      else answer = { agent: true };
      const cellRow = {
        id: c.id,
        intake: c.intake,
        question: id,
        cell: c.cell,
        unit: unitName(c.unit),
        state: d.state,
        today: { text, source },
        agent,
        values: intakeValues(c),
        attention,
        proposal: { answer },
        // What this quote's entry is when the question is confirmed as its rule's answers, as listed.
        ...(group === 'derived' ? { frozen: frozen(c) } : {}),
      };
      ids.push(c.id);
      cellRows.push(cellRow);
    }
    questions.push({
      id,
      carrier: first.carrier,
      page: first.page,
      step: first.step ?? null,
      label: first.label,
      kind,
      options: first.detail.options ?? null,
      rule:
        [...new Set(list.map((c) => c.row.rule).filter(Boolean))].slice(0, 3).join(' / ') || null,
      group,
      proposal,
      ...(choose ? { choose } : {}),
      today: ranked(today),
      agents: ranked(agents),
      cells: ids,
      quotes: new Set(list.map((c) => c.intake)).size,
    });
  }
  const order = { standard: 0, mapping: 1, derived: 2, coverage: 3, agent: 4 };
  questions.sort(
    (a, b) =>
      order[a.group] - order[b.group] ||
      a.carrier.localeCompare(b.carrier) ||
      a.page.localeCompare(b.page) ||
      String(a.label).localeCompare(String(b.label)),
  );
  return {
    kind: 'tni-answer-key-sheet',
    intakes: [...intakes.values()].map((i) => ({
      ...i,
      carriers: [...i.carriers].sort(),
      sessions: i.sessions.size,
    })),
    questions,
    cells: cellRows,
    paths: SECTIONS.flatMap((s) => s.fields.map(([path, label]) => [path, label])),
    key,
    left: {
      byId: rows.filter((r) => r.detail && byIdOnly(r.question)).length,
      offQuote: rows.filter((r) => r.detail && !quotePage(r.carrier, r.page)).length,
    },
  };
}

// Deliver the static assets inline so key reviewers can open one file offline.
// Insert the model last. A label containing an asset marker must remain plain data.
const read = (file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8');

function offlineSheet() {
  return read('./answer-key-sheet.html')
    .replace('/*THEME*/', () => read('./sheet/theme.css'))
    .replace('/*DRAFT*/', () => read('./sheet/draft.js'))
    .replace('/*EDITOR*/', () => read('./sheet/editor.js'))
    .replace('/*TABLE*/', () => read('./sheet/table.js'));
}

// Cache only the static shell. Every export gets its own escaped review data.
let template;
export function sheetHtml(model) {
  template ??= offlineSheet();
  const json = JSON.stringify(model).replace(/</g, '\\u003c');
  return template.replace('/*MODEL*/null', () => json);
}
