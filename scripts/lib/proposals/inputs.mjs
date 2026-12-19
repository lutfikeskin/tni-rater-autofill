import { SECTIONS } from '../../../src/schema.js';
import { scrubReview } from '../review-privacy.mjs';

/** @typedef {{ value: string, count: number, share: number }} Share */
/**
 * A candidate, an entry of learn().undecided: the question, how often it was left to the agent, the
 * agents' final answers and the intake fields their typed answers matched.
 * @typedef {{ carrier: string, page: string, step?: string, q?: string | null, field?: string | null, label: string,
 *   kind?: string | null, options?: string[], left: number, quotes: number, intakes: number, answers?: number,
 *   agentAnswers?: Share[], typed?: number, typedMatches?: Share[] }} Candidate
 */
/** @typedef {{ path: string, label: string, kind: string, options?: string[] }} IntakeField */

export const KINDS = Object.freeze(['intake-path', 'standard-candidate', 'agents']);
// What an enum field holds when it doesn't apply (no path, no answer): strict schemas want every key.
export const NONE = '__none__';

// The intake schema as Luna reads it: each field's path, label, kind and, for a choice, its options.
/** @returns {IntakeField[]} */
export function intakeFields() {
  return SECTIONS.flatMap((s) =>
    s.fields.map(([path, label, kind = 'text', options]) => ({
      path: String(path),
      label: String(label),
      kind: String(kind),
      ...(Array.isArray(options) ? { options } : {}),
    })),
  );
}

/** @param {Candidate} c */
export function observedAnswers(c) {
  const values = [...(c.options ?? []), ...(c.agentAnswers ?? []).map((a) => a.value)];
  // A masked choice is evidence only. It must never become an allowed answer.
  return [...new Set(values.map((v) => scrubReview(String(v))).filter((value) =>
    value !== '' && value !== NONE && !value.includes('[client]'),
  ))];
}

// The two providers receive the same redacted evidence. Only Luna needs
// the full field schema. Decisions lists its allowed paths in the choices.
/**
 * @param {Candidate} candidate
 * @param {{id:string,kind:string,text:string}[]} rules
 * @param {IntakeField[]} [fields]
 */
export function evidence(candidate, rules, fields) {
  const c = scrubReview(candidate);
  return {
    question: {
      carrier: c.carrier,
      page: c.page,
      ...(c.step ? { step: c.step } : {}),
      label: c.label,
      kind: c.kind ?? null,
      options: c.options ?? [],
    },
    leftToAgent: { answers: c.left, quotes: c.quotes, intakePdfs: c.intakes },
    agentsFinalAnswers: (c.agentAnswers ?? []).map(({ value, count }) => ({ value, count })),
    typedAnswers: c.typed ?? 0,
    typedAnswersMatchedIntakeFields: (c.typedMatches ?? []).map(({ value, count }) => ({
      intakePath: value,
      count,
    })),
    ...(fields === undefined ? {} : { intakeFields: fields }),
    agencyRules: rules.map(({ id, kind, text }) => ({ id, kind, text })),
  };
}
