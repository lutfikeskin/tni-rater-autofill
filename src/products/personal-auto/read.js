// @ts-check
// Reads the TNI Personal Auto Insurance Quote Application into the personal-auto client record,
// with what the agent should check. As the commercial-auto reader does: clean up formatting, never
// guess at meaning; an answer that can't be read as the form means it stays as written, with a check.
// Values are read with the shared parsers only (src/shared/); nothing here is commercial auto's.
//
// The record shares its paths with the other product where an answer means the same thing
// (applicant, garaging, drivers, vehicles, priorInsurance, coverage, notes), so the engine, the
// panel and the log read them alike; personal auto's own answers have their own paths (residence,
// a driver's relation, occupation and discounts, a vehicle's use, mileage and lienholder).

import { readGaraging } from '../../shared/address.js';
import { clean, cleanMultiline, toDate, toPhone, yesNo } from '../../shared/parse.js';
import { OLD_FIELDS, fieldsOf } from './form.js';
import { formReader } from './read-fields.js';
import { readDrivers, readDiscounts } from './read-drivers.js';
import { readVehicles } from './read-vehicles.js';
export { splitLicense, splitNameAndBirth } from './read-drivers.js';
/** @import { IntakeResult } from '../../../types.js' */

export const UNKNOWN_FORM_ERROR =
  "This PDF doesn't look like the TNI Personal Auto Insurance Quote Application. Make sure you selected the fillable intake PDF.";

const EMAIL = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;
/**
 * @param {Record<string, string | boolean>} raw  the PDF's field map (readIntakeFields)
 * @param {{ today?: Date }} [opts]
 * @returns {IntakeResult | { error: string }}
 */
export function readPersonalAuto(raw, { today = new Date() } = {}) {
  const { version, fields } = fieldsOf(raw);
  if (!version) return { error: UNKNOWN_FORM_ERROR };
  const first = version === 'first';
  const reader = formReader(fields, first, today);
  const { txt, check, rows, warnings, readFrom } = reader;

  // --- The applicant: who the policy is for, and how to reach them --------------------------------
  const phoneAsWritten = txt('phone_number');
  const phone = toPhone(phoneAsWritten);
  const applicant = {
    name: null,
    phone: phone ?? phoneAsWritten,
    email: txt('email')?.toLowerCase() ?? null,
    applicationDate: toDate(fields.date_of_application),
  };
  if (phoneAsWritten && !phone)
    check('phone.invalid', 'applicant.phone', `"${phoneAsWritten}" isn't a 10-digit US number.`);
  if (applicant.email && !EMAIL.test(applicant.email))
    check('email.invalid', 'applicant.email', `"${applicant.email}" looks malformed.`);

  const garaging = readGaraging(fields.garaging_address);
  for (const [code, path, msg] of garaging.checks) check(code, path, msg);

  // Personal-auto middle initial policy (TNI, 2026-11-24) lives in read-drivers.js.
  const { drivers, insuredName } = readDrivers(reader);
  applicant.name = insuredName;
  const vehicles = readVehicles(reader);
  // --- Residence -----------------------------------------------------------------------------------
  const residence = {
    timeAtAddress: txt('time_at_address'),
    priorAddress: txt('prior_address'),
    ownership: txt('home_own_rent'),
  };

  // --- Current insurance ---------------------------------------------------------------------------
  const policy = {
    currentlyInsured: yesNo(fields.currently_insured),
    carrier: txt('prior_carrier'),
    limit: txt('prior_bi_limit'),
    insuredFor: txt('prior_insured_for'),
    expiration: null,
  };
  const exp = txt('prior_expiration');
  if (exp) {
    const date = toDate(exp);
    policy.expiration = date ?? exp;
    if (!date)
      check(
        'prior-expiration.invalid',
        'priorInsurance[0].expiration',
        `Current policy's expiration "${exp}" isn't a date.`,
      );
  }
  const priorInsurance = Object.values(policy).some((v) => v != null) ? [policy] : [];

  // --- Requested coverage --------------------------------------------------------------------------
  const coverage = {
    liabilityLimit: txt('liability_limit'),
    compDeductible: txt('comp_deductible'),
    collDeductible: txt('coll_deductible'),
  };
  if (first) {
    // The first version asks Yes / No Coverage beside the deductible: no coverage is the "No Coverage" deductible.
    for (const [key, path, label] of [
      ['comp_coverage', 'compDeductible', 'Comprehensive'],
      ['coll_coverage', 'collDeductible', 'Collision'],
    ]) {
      const wanted = txt(key);
      if (/^no coverage$/i.test(wanted ?? '') && coverage[path] == null)
        coverage[path] = 'No Coverage';
      else if (/^yes$/i.test(wanted ?? '') && /^no coverage$/i.test(coverage[path] ?? ''))
        check(
          'coverage.conflict',
          `coverage.${path}`,
          `${label}: Yes, with the deductible "No Coverage". Which is it?`,
        );
      else if (/^yes$/i.test(wanted ?? '') && coverage[path] == null)
        check(
          'coverage.deductible-missing',
          `coverage.${path}`,
          `${label}: Yes, with no deductible chosen.`,
        );
    }
  }

  // --- Discounts: the first version asks which drivers, in words ------------------------------------
  if (first) readDiscounts(reader, drivers);

  const record = {
    product: 'personal-auto',
    applicant,
    garaging: garaging.garaging,
    residence,
    drivers,
    vehicles,
    // Personal auto quotes no trailers: the list is empty, not unanswered.
    trailers: [],
    priorInsurance,
    coverage,
    notes: {
      text: cleanMultiline(
        typeof fields.additional_notes === 'string' ? fields.additional_notes : null,
      ),
    },
  };
  const known = Object.keys(raw).filter((k) => (first ? k in OLD_FIELDS : true));
  const filled = known.filter((k) =>
    typeof raw[k] === 'boolean' ? raw[k] : clean(raw[k]) != null,
  ).length;
  return { record, warnings, stats: { fields: known.length, filled }, rows, readFrom };
}
