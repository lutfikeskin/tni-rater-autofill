import { readIntakeFields } from '../../../src/intake.js';
import { isCommercialAutoIntake, normalizeIntake } from '../../../src/normalize.js';
import { redactionTerms } from '../../../src/plan.js';
import { neverReason, rulesSent } from '../../../src/ai/common.js';
import { humanize, squash } from '../../../src/kit/text.js';
import { planPage } from '../rules.mjs';
import { pageFor } from './step.mjs';
import { amwinsSteps, conceptMenu, permittedQuestion } from './policy.mjs';

export async function parseIntake(pdfjs, file) {
  if (!file || !file.size || file.size > 32 * 1024 * 1024) throw Error('Invalid file');
  const fields = await readIntakeFields(pdfjs, new Uint8Array(await file.arrayBuffer()));
  if (!isCommercialAutoIntake(fields)) throw Error('Unsupported form');
  const result = normalizeIntake(fields);
  if ('error' in result) throw Error('Invalid intake');
  return result.record;
}

function hold(field, fields) {
  if (!field.label) return { reason: 'Unreadable question', readerError: true };
  const reason = neverReason({ label: field.label, controlKind: field.kind });
  if (reason && reason !== 'identifiers come only from the intake') return { reason };
  if (
    field.optionsTruncated ||
    (['radio', 'select'].includes(field.kind) &&
      (field.options.length < 2 || new Set(field.options).size !== field.options.length))
  )
    return { reason: 'Choices unavailable or incomplete. No dropdown was opened.', readerError: true };
  if (
    fields.some(
      (other) =>
        other !== field &&
        ((field.ref && field.ref === other.ref) ||
          (field.kind === other.kind && squash(field.label) === squash(other.label))),
    )
  )
    return { reason: 'Repeated question. Confirm the driver or vehicle.' };
  return null;
}

export function preview(record, active, frames, concepts = {}) {
  const carrier = frames[0]?.carrier;
  if (
    !['progressive', 'geico', 'amwins'].includes(carrier) ||
    !frames.every((f) => f?.carrier === carrier)
  )
    throw Error('Unsupported quote');
  const { page, stop } = pageFor({ carrier, frames, page: '', step: '' });
  const fields = frames.flatMap((frame) => frame.controls);
  if (fields.length > 500) throw Error('Too many controls');
  const privateWords = redactionTerms(record)
    .map(squash)
    .filter((s) => s.length >= 3);
  const rules = rulesSent(carrier);
  const menu = conceptMenu(carrier, page);
  const blocked = fields.map((f) =>
    stop ? { reason: stop, readerError: page === 'Unconfirmed step' } : hold(f, fields),
  );
  const questions = fields
    .map((f, index) => ({ ...f, index, hint: carrier === 'amwins' && f.name ? humanize(f.name) : '' }))
    .filter((f) => !blocked[f.index]);
  const results = questions.length
    ? planPage({
        carrier,
        page,
        active,
        record,
        questions,
        preview: true,
        concepts: questions.map((f) => concepts[f.index]),
        scoped: carrier === 'amwins' ? amwinsSteps[page] : [],
      })
    : [];
  const byIndex = new Map(questions.map((q, i) => [q.index, results[i]]));
  const rows = fields.map(({ kind, label, options, required }, i) => {
    const question = { kind, label, options };
    const duplicate =
      concepts[i] &&
      concepts[i] !== 'none' &&
      Object.values(concepts).filter((v) => v === concepts[i]).length > 1;
    const result = duplicate ? null : byIndex.get(i);
    const unknown = result?.error === 'Rule or field match unavailable';
    const safe =
      permittedQuestion(question) &&
      ![label, ...options].some((s) =>
        privateWords.some((w) => (' ' + squash(s) + ' ').includes(' ' + w + ' ')),
      );
    const readerError = !!blocked[i]?.readerError;
    const comparable = !!(
      safe &&
      !blocked[i] &&
      Object.keys(menu).length &&
      (unknown || (!result?.restricted && !result?.error && Object.hasOwn(menu, result?.concept)))
    );
    const eligible = comparable && !Object.hasOwn(concepts, i);
    const rule = rules.find((r) => r.id === result?.rule);
    const choice = result?.choice ?? null;
    let reason =
      blocked[i]?.reason ||
      (duplicate && 'Multiple questions matched the same concept. Confirm the field.') ||
      result?.reason ||
      result?.error ||
      '';
    if (unknown && Object.hasOwn(concepts, i))
      reason =
        concepts[i] === 'none'
          ? 'No equivalent question found.'
          : 'No unique applicable rule for this suggestion.';
    else if (unknown && !eligible) reason = 'Unmatched. Kept local for agent review.';
    return {
      question,
      required,
      choice,
      reason: reason || (choice == null ? 'No applicable answer' : ''),
      source: result?.source,
      review: result?.review,
      rule: rule?.text,
      path: result?.path,
      concept: result?.concept || concepts[i],
      eligible,
      noOption: result?.status === 'No matching option',
      readerError,
      shareable: safe && !blocked[i],
      reviewed: Object.hasOwn(concepts, i),
      matchedBy: result?.matchedBy,
    };
  });
  return { carrier, page, stop, rows, menu };
}
