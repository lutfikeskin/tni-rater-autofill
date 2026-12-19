import { identity, outcomeOf } from '../live.mjs';
import { preview } from './engine.mjs';

export function libraryPreview(record, active, frames, report, library) {
  const { carrier, page, menu } = report;
  const entries = new Map(
    library.map((item) => [identity(item.carrier, item.page, item.question), item.concept]),
  );
  const concepts = {};
  report.rows.forEach((row, i) => {
    if (!row.eligible) return;
    const concept = entries.get(identity(carrier, page, row.question));
    if (typeof concept === 'string' && Object.hasOwn(menu, concept)) concepts[i] = concept;
  });
  if (!Object.keys(concepts).length) return {};
  const result = preview(record, active, frames, concepts);
  return Object.fromEntries(Object.keys(concepts).map((i) => [i, result.rows[i]]));
}

// Project into an allowlist at the panel boundary. Raw rule explanations can contain client data.
export function snapshotTest(report, scan, ratings, hidden, revision) {
  const { carrier, page, menu } = report;
  const rows = report.rows.map((row, i) => {
    const visible = row.shareable && !hidden.includes(i);
    function project(result, engine) {
      if (!result) return null;
      const vote = ratings[i]?.[engine];
      const correction = vote?.correction;
      return {
        outcome: outcomeOf(result),
        concept: visible && Object.hasOwn(menu, result.concept) ? result.concept : null,
        vote: vote
          ? {
              verdict: vote.verdict,
              reason: visible || vote.reason === 'reader' ? vote.reason : null,
              correction: visible ? correction : null,
            }
          : null,
      };
    }
    const { kind, label } = row.question;
    const options = row.question.options.map((value, n) =>
      hidden.includes(i + '.' + n) ? null : value,
    );
    return {
      question: visible ? { kind, label, options } : null,
      eligible: visible && !options.includes(null) && row.eligible,
      local: project(row, 'local'),
      luna: project(scan.luna[i], 'luna'),
    };
  });
  return { id: scan.id, revision, carrier, page, partial: scan.partial, rows };
}
