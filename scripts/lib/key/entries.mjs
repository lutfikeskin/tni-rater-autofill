// @ts-check
// Validate answer keys and match quote units to the questions they answer.
import { activeOf } from '../benchmark.mjs';
import { quotePage } from '../events.mjs';

/** @import { ReviewRow } from '../benchmark.mjs' */

export const KEY_KIND = 'tni-answer-key';
const KINDS = ['value', 'fromIntake', 'agent', 'na', 'perQuote'];
// A record path: `applicant.name`, `drivers[].dob`, `vehicles[0].vin`.
const PATH = /^[A-Za-z_]\w*(\[\d*\])?(\.[A-Za-z_]\w*(\[\d*\])?)*$/;

// Which kind of answer an entry holds, or null when it holds none (or two).
export function answerKind(answer) {
  if (!answer || typeof answer !== 'object') return null;
  const ks = Object.keys(answer).filter((k) => KINDS.includes(k));
  if (ks.length !== 1) return null;
  const [k] = ks;
  if (k === 'value')
    return ['string', 'number', 'boolean'].includes(typeof answer.value) &&
      String(answer.value).trim() !== ''
      ? k
      : null;
  if (k === 'fromIntake')
    return typeof answer.fromIntake === 'string' && PATH.test(answer.fromIntake) ? k : null;
  return answer[k] === true ? k : null;
}

// A question named only by its id (`q:2B0`, or a bare number: no data-model name or text) can't be
// keyed: the id may name another question next month.
export const byIdOnly = (question) => {
  const name = String(question).split('|').slice(2).join('|');
  return /^q:/.test(name) || /^\d+$/.test(name);
};

// The quote's own pages (events.mjs): shared with the learner, which suggests rules for them only.
export { quotePage };

export const keyable = (row) => !byIdOnly(row.question) && quotePage(row.carrier, row.page);

/** Checks a parsed key.json and returns it with its parts filled in; throws on a bad one. */
export function readKey(json) {
  if (json?.kind !== KEY_KIND)
    throw new Error(`not an answer key (kind: ${json?.kind ?? 'missing'})`);
  if (json.version !== 1) throw new Error(`answer key version ${json.version} isn't supported`);
  const bad = [];
  for (const [id, e] of Object.entries(json.questions ?? {})) {
    if (byIdOnly(id) || !answerKind(e?.answer)) bad.push(id);
    else if (e.states && (!Array.isArray(e.states) || e.states.some((s) => !/^[A-Z]{2}$/.test(s))))
      bad.push(`${id} (states)`);
    else if (e.proposed !== undefined && typeof e.proposed !== 'boolean')
      bad.push(`${id} (proposed)`);
  }
  for (const [intake, cells] of Object.entries(json.quotes ?? {})) {
    for (const [id, e] of Object.entries(cells ?? {})) {
      const kind = answerKind(e?.answer);
      if (
        !kind ||
        kind === 'perQuote' ||
        (e.proposed !== undefined && typeof e.proposed !== 'boolean')
      )
        bad.push(`${intake.slice(0, 8)} ${id}`);
    }
  }
  if (bad.length)
    throw new Error(
      `answer key: ${bad.length} entr${bad.length === 1 ? 'y has' : 'ies have'} no valid answer (${bad.slice(0, 3).join('; ')})`,
    );
  return { kind: KEY_KIND, version: 1, questions: json.questions ?? {}, quotes: json.quotes ?? {} };
}

// What the unit of an answer is: `v0@1` the first vehicle, `@2` the second Rates row.
export function unitName(unit) {
  const [who, row] = String(unit ?? '').split('@');
  const m = who.match(/^(v|d|tr)(\d+)$/);
  const name = m ? `${{ v: 'vehicle', d: 'driver', tr: 'trailer' }[m[1]]} ${Number(m[2]) + 1}` : '';
  return [name, row && row !== '1' ? `row ${row}` : ''].filter(Boolean).join(', ');
}

// A list path for one unit: `vehicles[]` is the unit's vehicle (the first when the answer names none,
// as the plan does).
export function unitPath(path, unit) {
  const active = activeOf(unit);
  return path.replace(/^(\w+)\[\]/, (_, list) => `${list}[${active[list] ?? 0}]`);
}
// `drivers[0].dob` -> `drivers[].dob`
export const listPath = (path) => String(path).replace(/^(\w+)\[\d+\]/, '$1[]');

/**
 * One answer per quote, question and unit: benchmark rows (with `detail`) grouped by intake, as the
 * key is decided. The intake's latest quote stands for its others (today's rules give its quotes the
 * same answer); the agent's answer is the latest one known. An AmWINS answer recorded without its
 * step joins the one step whose question reads the same.
 * @returns {{id: string, intake: string, question: string, cell: string, unit: string, row: ReviewRow, truthRow: ReviewRow|null}[]}
 */
export function keyCells(rows) {
  const steps = new Map();
  for (const r of rows) {
    const [carrier, page, ...text] = r.question.split('|');
    if (!page?.includes(' › ')) continue;
    const k = `${carrier}|${page.split(' › ')[0]}|${text.join('|')}`;
    (steps.get(k) ?? steps.set(k, new Set()).get(k)).add(r.question);
  }
  const out = new Map();
  for (const r of rows) {
    if (!r.detail || !keyable(r)) continue;
    const one = r.question.split('|')[1].includes(' › ') ? null : steps.get(r.question);
    const question = one?.size === 1 ? [...one][0] : r.question;
    const unit = r.detail.unit ?? '';
    const cell = unit ? `${question}#${unit}` : question;
    const id = `${r.intakeId}|${cell}`;
    const prev = out.get(id);
    out.set(id, {
      id,
      intake: r.intakeId,
      question,
      cell,
      unit,
      row: r,
      truthRow: r.group ? r : (prev?.truthRow ?? null),
    });
  }
  return [...out.values()];
}

// The key's entry for a cell: the quote's own, else the question's (in its states). null: not keyed,
// or a question that depends on the client without this quote's answer.
export function keyEntry(key, c) {
  const own = key.quotes[c.intake]?.[c.cell];
  if (own) return { ...own, level: 'quote' };
  const q = key.questions[c.question];
  if (!q || q.answer.perQuote) return null;
  if (q.states?.length && !q.states.includes(c.row.detail?.state)) return null;
  return { ...q, level: 'question' };
}
