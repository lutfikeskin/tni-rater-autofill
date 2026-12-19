import { createHash } from 'node:crypto';
import { intakeValue, neverReason } from '../../../src/ai/common.js';
import { cdlAnswer, cdlStandard } from '../../../src/normalize.js';
import { ownerDrives, ownerDrivesSource, ownerDrivesWarn } from '../../../src/answers/owner.js';
import {
  hazPlacard,
  hazPlacardNote,
  hazPlacardSource,
} from '../../../src/carriers/progressive/attestations.js';
import { planPage } from '../rules.mjs';
import { templates, portable } from './corpus.mjs';

const norm = (s) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const scope = ({ carrier, page }) => templates.filter((t) => t.carrier === carrier && t.page === page);
const sameChoices = (a, b) =>
  a.kind === b.kind && JSON.stringify([...a.options].sort()) === JSON.stringify([...b.options].sort());

export function identity({ carrier, page, control }) {
  const { label, kind, options, ref, hint } = control;
  return createHash('sha256')
    .update(
      JSON.stringify([
        'commercial-auto-v1',
        carrier,
        page,
        ref,
        hint,
        norm(label),
        kind,
        [...options].sort(),
      ]),
    )
    .digest('hex');
}

function actual(row, profile, control) {
  if (row.carrier === 'demo') return { concept: null, choice: null, reason: 'No carrier adapter' };
  const [result] = planPage({
    carrier: row.carrier,
    page: row.page,
    record: profile.record,
    active: row.active,
    questions: [control],
  });
  if (result.error === 'Rule or field match unavailable')
    return { concept: null, choice: null, reason: 'Unmatched by locator' };
  return result;
}

export function baseline(row, profile) {
  return actual(row, profile, row.control);
}

export function gate(row) {
  const { control } = row;
  if (row.extractionError) return { stop: row.extractionError };
  const restricted = neverReason({ section: row.page, label: control.label, controlKind: control.kind });
  if (restricted) return { stop: restricted };
  // A reused ID alone cannot override a change in question meaning.
  const matches = scope(row).filter(
    (t) => norm(t.control.label) === norm(control.label) && t.control.kind === control.kind,
  );
  if (matches.length > 1) return { stop: 'Several equivalent labels' };
  if (matches.length === 1) return { exact: matches[0].concept };
  return {};
}

function portableAnswer(record, concept, path) {
  if (concept === 'driver.cdl') {
    const driver = record.drivers?.[0];
    return { value: cdlAnswer(driver), source: cdlStandard(driver) ? 'standard' : 'intake' };
  }
  if (concept === 'owner.drives') {
    const reason = ownerDrivesWarn(record);
    return { value: ownerDrives(record), source: ownerDrivesSource(record), reason, review: !!reason };
  }
  if (concept === 'operations.hazmat-placard')
    return { value: hazPlacard(record), source: hazPlacardSource(record), reason: hazPlacardNote(record) };
  return { value: intakeValue(record, path), source: 'intake' };
}

export function contextual(row, profile, concept, method) {
  const ask = (reason) => ({ choice: null, concept: null, proposed: concept, method, reason });
  if (!concept) return ask('No confident mapping');
  if (row.carrier === 'demo') {
    const path = portable[concept];
    if (!path) return ask('No portable intake field');
    const { value, source, review, reason } = portableAnswer(profile.record, concept, path);
    const option =
      typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value == null ? null : String(value);
    const choice = row.control.options.includes(option) ? option : null;
    return {
      concept,
      method,
      choice,
      path,
      source,
      review,
      reason: reason ?? (choice ? null : 'Blank or unavailable choice'),
    };
  }
  const options = scope(row).filter((t) => t.concept === concept && t.control.kind === row.control.kind);
  if (options.length !== 1) return ask('No unique rule on this carrier step');
  const [template] = options;
  const result = actual(row, profile, { ...template.control, options: row.control.options });
  if (result.error) return { ...ask('Rule unavailable'), error: result.error };
  if (result.concept !== concept) return ask('Resolved rule conflicts with mapping');
  if (!sameChoices(template.control, row.control) && result.choice != null) {
    const normal = actual(row, profile, template.control);
    // TNI trial decision, 2026-12-15. Only the planner's approved Progressive 300-to-500 band.
    const approvedBand =
      row.carrier === 'progressive' &&
      concept === 'operations.radius' &&
      normal.choice === '300 miles' &&
      !row.control.options.includes(normal.choice) &&
      result.optionMatch === 'band' &&
      result.choice === '500 miles';
    if (normal.choice !== result.choice && !approvedBand)
      return { ...result, choice: null, method, reason: 'Original choice unavailable' };
  }
  return { ...result, method, reason: result.choice == null ? result.status : null };
}

export function local(row, profile, library = {}) {
  const { stop, exact } = gate(row);
  if (stop) return { concept: null, choice: null, method: 'Guard', reason: stop };
  const saved = library[identity(row)];
  if (saved?.action === 'reject')
    return { concept: null, choice: null, method: 'Rejected', reason: 'Previously rejected' };
  if (saved?.action === 'approve') return contextual(row, profile, saved.concept, 'Approved');
  if (exact) return contextual(row, profile, exact, 'Exact label');
  return { concept: null, choice: null, method: 'Unresolved', reason: 'No exact label' };
}
