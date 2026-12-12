// @ts-check
import { HAZ_HAUL } from '../../util.js';

// Values that Progressive asks the agent to attest to must come from an explicit intake field.
// Keep these helpers conservative: an absent value is a review item, not a reason to guess.
/** @param {unknown} value */
export const explicitBoolean = (value) => (typeof value === 'boolean' ? value : null);

// Hazardous material placard: the intake's answer. TNI (2026-10-19, after a live run): left blank,
// No (standard) unless the intake says they haul hazardous material, or what they haul names
// something that may be (fuel, propane, chemicals…; "non-hazardous" and "no hazmat" don't count);
// then it's the agent's, with a note saying why.
export const hazPlacardNote = (r) => {
  if (typeof r.operations.hazPlacard === 'boolean') return null;
  if (r.operations.hazmat === true)
    return "The intake says they haul hazardous material but doesn't answer the placard question: answer it yourself.";
  const what = String(r.operations.whatHaul ?? '');
  return HAZ_HAUL.test(what)
    ? `What they haul ("${what.slice(0, 60)}") may need a placard, but the intake doesn't answer the placard question: answer it yourself.`
    : null;
};
export const hazPlacard = (r) =>
  typeof r.operations.hazPlacard === 'boolean'
    ? r.operations.hazPlacard
    : hazPlacardNote(r)
      ? null
      : false;
export const hazPlacardSource = (r) =>
  typeof r.operations.hazPlacard === 'boolean'
    ? 'intake'
    : hazPlacardNote(r)
      ? 'derived'
      : 'standard';
