// @ts-check
// Turns the raw field map from the TNI "Commercial Insurance Quote Application" PDF into a clean
// client record, plus a list of things the agent should double-check before quoting.
//
// Rule of thumb: clean up formatting, never guess at meaning. Anything ambiguous stays as the
// client wrote it and gets a warning instead.

// The decisions are documented with the rules in answers/normalize.
// TNI 2026-10-09 and 2026-11-25 on prior coverage and proof are in policies.
// TNI 2026-10-20 on license exclusions and TNI 2026-10-27 on owner order are in drivers.
// The maintainer 2026-10-28 and TNI 2026-11-05 on owner exclusion are in drivers.
// Filing checks in policies follow the maintainer's 2026-10-26 guidance.
// See tenure for TNI 2026-10-26 on insurance bands and the maintainer 2026-10-27 on qualifiers.
// See edit for state edits (TNI 2026-11-03) and row-checks for names (TNI 2026-11-19).
// The maintainer 2026-11-07 on rechecks and 2026-11-08 on business start dates is in rederive and years.
// --- Readings normalizeIntake and rederive share -----------------------------------------------
// Each reads the record as it stands, the intake's or as the agent corrected it, so an answer
// derived from another one and the checks that come with it are the same at load and after an edit.

import { companyName } from './util.js';
import {
  clean,
  cleanMultiline,
  toDate,
  toMoney,
  toPhone,
  toYear,
  toYears,
  yesNo,
} from './shared/parse.js';
import { readGaraging } from './shared/address.js';
import {
  withDigit,
  KNOWN_FIELDS,
  UNKNOWN_INTAKE_ERROR,
  isCommercialAutoIntake,
} from './answers/normalize/fields.js';
import { nonTruckingAnswer } from './answers/normalize/liability.js';
import { yearsInBusinessReading } from './answers/normalize/years.js';
import { numberBoxSaysNo, noNumberNotes, OTHER_LIMIT } from './answers/normalize/edit.js';
import { readDrivers } from './answers/normalize/drivers.js';
import { readUnits } from './answers/normalize/units.js';
import { readPolicies } from './answers/normalize/policies.js';
/** @import { IntakeResult } from '../types.js' */
export {
  ROWS,
  MARITAL_FIELDS,
  KNOWN_FIELDS,
  UNKNOWN_INTAKE_ERROR,
  isCommercialAutoIntake,
} from './answers/normalize/fields.js';
export { isLongHaul, parseRadius } from './answers/normalize/radius.js';
export { parseLimitDeductible } from './answers/normalize/cargo.js';
export {
  NTL_WORDS,
  intakeNotes,
  nonTruckingAnswer,
  ntlMention,
  NTL_RATES,
  ntlCheckMessage,
  NTL_FORM_MESSAGE,
  ntlWithCargo,
  NTL_CARGO_MESSAGE,
  ntlUndecided,
  ntlWithPrimary,
  ntlNoDotFilings,
  NTL_PRIMARY_MESSAGE,
  ntlDotFilingsHold,
  ntlHeld,
  ntlHoldOr,
  ntlFilingsMessage,
} from './answers/normalize/liability.js';
export { insurerTenure, tenureBand } from './answers/normalize/tenure.js';
export { yearsInBusinessFromNotes } from './answers/normalize/years.js';
export { ownershipFromNotes } from './answers/normalize/ownership.js';
export { noNumberEdit, parseEdit, checkHolds } from './answers/normalize/edit.js';
export { cdlStandard, cdlAnswer } from './answers/normalize/drivers.js';
export { rederive } from './answers/normalize/rederive.js';

// "NEW" as the whole answer in the years-under-own-authority box: 0 years, a new authority (TNI,
// 2026-10-26: answer to PR question). AmWINS' "federal authority active" is then LESS THAN 1 YEAR.
// Also "New authority", "Brand new" and "New venture", as the whole answer, in any case, with a
// final period (TNI, 2026-10-26: answer to PR question, R15); "new trucks" or "New authority
// pending" is not 0.
const NEW_AUTHORITY = /^(?:(?:brand[\s-]+)?new|new[\s-]+(?:authority|venture))\.?$/i;

/**
 * @param {Record<string, string|boolean>} raw  field name -> value, from readIntakeFields()
 * @param {{ today?: Date }} [opts]
 * @returns {IntakeResult | { error: string }}
 */
export function normalizeIntake(raw, { today = new Date() } = {}) {
  if (!isCommercialAutoIntake(raw)) {
    return { error: UNKNOWN_INTAKE_ERROR };
  }

  const warnings = [];
  // `code` names the kind of problem without any client data, for the usage log.
  const check = (code, path, msg) => warnings.push({ code, path, level: 'check', msg });
  const info = (code, path, msg) => warnings.push({ code, path, level: 'info', msg });
  const txt = (k) => clean(raw[k]);
  const year = today.getFullYear();
  // "NO", "N.A.", "None." in the company-name box: no company (util.js companyName).
  const companyAsWritten = txt('company_name');

  // "No" in the FEIN, USDOT or MC box: the client has none, an explicit No, which a blank box is
  // not (FEIN: W44-15; USDOT and MC: TNI, 2026-10-26: answer to PR question). Not a malformed number.
  const saysNo = (k) => /^no\.?$/i.test(txt(k) ?? '');
  // The USDOT and MC boxes: "None" and "N/A" (any case, with or without a dot or slash: n/a, NA,
  // N.A.) are an explicit No too, exactly like "no" (TNI, 2026-10-26: answer to PR question, R14).
  // `txt` reads "N/A", "NA" and "None" as blank, so the box is read as written. A cut-off "N/" is
  // not one of them (W44-08, not decided): it stays a malformed number, as before.
  const saysNoNumber = (k) => numberBoxSaysNo(raw[k]);
  // Numbers that should be digits only: note when stray characters were dropped.
  const idNumber = (k, path, label, pattern) => {
    const s = txt(k);
    if (s == null || saysNoNumber(k)) return null;
    const digits = s.replace(/^(us\s*dot|dot|mc|mx)\b/i, '').replace(/\D/g, '');
    if (!pattern.test(digits)) {
      check('id.invalid', path, `"${s}" isn't a valid number.`);
      return s;
    }
    return digits;
  };

  // The form row (1-4) each driver, vehicle and trailer was read from: blank rows are skipped, so
  // drivers[1] can be the form's row 3 (the panel shows an answer where it is on the PDF).
  const rows = { drivers: [], vehicles: [], trailers: [] };
  // An answer read from another box than its own (years in business from the notes): its path and
  // the form fields it was read from, so the panel shows it there (intake-source.js sourcePlace).
  /** @type {Record<string, string[]>} */
  const readFrom = {};
  // Bare "Other" in auto_liab_limit names no dollar limit (W49-19, matching W45-06 on
  // priorInsurance[0].limit): treat as unset (null) with a check quoting the raw text.
  const rawAutoLiabLimit = txt('auto_liab_limit');
  const autoLiabLimitOther = rawAutoLiabLimit != null && OTHER_LIMIT.test(rawAutoLiabLimit);
  const record = {
    product: 'commercial-auto',
    applicant: {
      name: companyName(companyAsWritten),
      dot: idNumber('dot_number', 'applicant.dot', 'USDOT #', /^\d{1,8}$/),
      mc: idNumber('mc_number', 'applicant.mc', 'MC #', /^\d{1,8}$/),
      // The USDOT or MC box says No (or None, N/A: R14): true; null for a blank box or a number
      // (unanswered is not No).
      noDot: saysNoNumber('dot_number') || null,
      noMc: saysNoNumber('mc_number') || null,
      mcDotWithin60Days: yesNo(raw.mc_dot_60days),
      fein: null,
      yearEstablished: null,
      yearsInBusiness: null,
      phone: null,
      email: txt('email')?.toLowerCase() ?? null,
      owner1: txt('owner_name_1'),
      owner2: txt('owner_name_2'),
      ownerDrives: yesNo(raw.owner_drives),
      // "NEW" in years under own authority: 0 years, a new authority (TNI, 2026-10-26: answer to PR question);
      // also "New authority", "Brand new" and "New venture" (R15).
      // Anything else that isn't one whole number of years ("6 months", "3-5", "5+") stays as written
      // for the agent (years-experience.invalid, and the plan holds the answers that read it).
      yearsExperience: NEW_AUTHORITY.test(txt('years_experience') ?? '')
        ? 0
        : (toYears(raw.years_experience) ?? withDigit(txt('years_experience'))),
      applicationDate: toDate(raw.date_of_application),
    },
    garaging: null,
    operations: {
      businessClass: txt('biz_class'),
      whatHaul: txt('what_haul'),
      radius: txt('avg_radius'),
      radiusMiles: null,
      usesEld: yesNo(raw.use_eld),
      eldBrand: txt('eld_brand'),
      needSr22: yesNo(raw.need_sr22),
      filingsRequired: yesNo(raw.fed_state_filings),
      filingsWhich: txt('filings_which'),
      hazmat: yesNo(raw.haul_hazmat),
      hazPlacard: yesNo(raw.hazardous_placard),
      movingState: yesNo(raw.moving_state),
      // Not on older intakes (team driving before 2026-10-02, Canada before 2026-10-19):
      // unanswered (null), never No.
      teamDriving: yesNo(raw.team_driving_or_slip_seating),
      canadaLoads: yesNo(raw.loads_to_canada),
      personalUse: yesNo(raw.vehicle_personal_use),
      vehicleOwnership: txt('veh_ownership'),
      licensePlate: txt('license_plate')?.toUpperCase() ?? null,
      equipVehicle: toMoney(raw.equip_vehicle),
    },
    drivers: [],
    vehicles: [],
    trailers: [],
    trailerInfo: {
      ownership: txt('trl_ownership'),
      hitch: txt('trl_hitch_type'),
      interchange: yesNo(raw.trl_interchange),
      interchangeLimit: txt('trl_interchange_limit') ?? txt('interchange_limit'),
      equipTrailer: toMoney(raw.equip_trailer),
    },
    priorInsurance: [],
    coverage: {
      autoLiability: txt('auto_liability'),
      autoLiabLimit: autoLiabLimitOther ? null : rawAutoLiabLimit,
      cargo: yesNo(raw.cargo_cov),
      cargoLimit: null,
      cargoDeductible: null,
      // The cargo box as written (a dropdown that takes typed text), beside the two amounts read from it.
      cargoAsWritten: null,
      gl: yesNo(raw.gen_liability),
      glLimit: txt('gen_liab_limit'),
      reeferBreakdown: yesNo(raw.reefer_breakdown),
      // Non-Trucking picked for auto liability on the form (nonTruckingAnswer), else the agent's,
      // after reading the claims box and the notes.
      ntl: nonTruckingAnswer(raw.auto_liability) ? true : null,
      // The client already has general liability elsewhere (not a GL request: that's `gl`). Not on
      // the form either: the agent sets it, after Luna flags the claims box.
      hasGl: null,
    },
    claims: { text: cleanMultiline(raw.claims_details), hasClaims: null, notes: null },
    // The Additional Notes box (2026-10 form), as written; null on older intakes.
    notes: { text: cleanMultiline(raw.additional_notes) },
    crossSell: [
      raw.cross_personal_auto && 'Personal auto',
      raw.cross_life && 'Life',
      raw.cross_homeowners && 'Homeowners',
      raw.cross_renters && 'Renters',
      raw.cross_other && (txt('cross_other_text') ?? 'Other'),
    ].filter(Boolean),
    // The day the intake was loaded (MM/DD/YYYY), not on the form: a current policy's expiration is
    // compared with it as well as with the application date (util.js priorPolicyExpired).
    loadedOn: `${String(today.getMonth() + 1).padStart(2, '0')}/${String(today.getDate()).padStart(2, '0')}/${today.getFullYear()}`,
  };
  const a = record.applicant;

  // --- Business -------------------------------------------------------------------------------
  // "No" in the FEIN box: no FEIN, as "N/A" is (W44-15), not a malformed number.
  if (saysNo('fein')) info('fein.none', 'applicant.fein', `FEIN "${txt('fein')}": no FEIN.`);
  else if (txt('fein')) {
    const d = txt('fein').replace(/\D/g, '');
    if (d.length === 9) a.fein = `${d.slice(0, 2)}-${d.slice(2)}`;
    else {
      a.fein = txt('fein');
      check('fein.invalid', 'applicant.fein', `"${a.fein}" should be 9 digits.`);
    }
  }
  // One four-digit year, 1900 to this year; anything else ("since 2019", "2019/2020", 1850) stays as written.
  if (withDigit(txt('year_established'))) {
    const est = toYear(raw.year_established);
    if (est != null && est >= 1900 && est <= year) {
      a.yearEstablished = est;
      a.yearsInBusiness = year - est;
    } else {
      a.yearEstablished = txt('year_established');
      check(
        'year-established.invalid',
        'applicant.yearEstablished',
        `"${txt('year_established')}" isn't a valid year.`,
      );
    }
  }
  if (txt('phone_number')) {
    a.phone = toPhone(raw.phone_number);
    if (!a.phone) {
      a.phone = txt('phone_number');
      check('phone.invalid', 'applicant.phone', `"${a.phone}" isn't a 10-digit US number.`);
    }
  }
  if (a.email && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(a.email))
    check('email.invalid', 'applicant.email', `"${a.email}" looks malformed.`);
  if (!a.dot && !a.mc && a.mcDotWithin60Days === true) {
    info(
      'dot.pending',
      'applicant.dot',
      'No DOT/MC yet — client says they will have one within 60 days.',
    );
  }
  warnings.push(...noNumberNotes('dot', raw.dot_number), ...noNumberNotes('mc', raw.mc_number));
  if (NEW_AUTHORITY.test(txt('years_experience') ?? ''))
    info(
      'years-experience.new',
      'applicant.yearsExperience',
      `Years under own authority "${txt('years_experience')}": 0 years, a new authority.`,
    );
  else if (txt('years_experience') && !Number.isInteger(a.yearsExperience))
    check(
      'years-experience.invalid',
      'applicant.yearsExperience',
      `"${txt('years_experience')}" isn't a number.`,
    );
  // No year established on the form: the years in business the notes state (yearsInBusinessReading).
  const years = yearsInBusinessReading(a, record.claims.text, record.notes.text, year);
  Object.assign(a, years.values);
  Object.assign(readFrom, years.readFrom);
  warnings.push(...years.warnings);

  // --- Garaging address -----------------------------------------------------------------------
  const garaging = readGaraging(raw.garaging_address);
  record.garaging = garaging.garaging;
  for (const [code, path, msg] of garaging.checks) check(code, path, msg);

  const form = { record, raw, txt, rows, warnings, check, info, year };
  readDrivers(form, companyAsWritten);
  readUnits(form);
  readPolicies(form, readFrom, rawAutoLiabLimit, autoLiabLimitOther);

  const unknown = Object.keys(raw).filter(
    (k) => !KNOWN_FIELDS.has(k) && clean(raw[k]) != null && raw[k] !== false,
  );
  if (unknown.length)
    info('form.unknown-fields', '', `Fields not read yet: ${unknown.join(', ')}.`);

  const filled = Object.values(raw).filter(
    (v) => v === true || (typeof v === 'string' && clean(v) != null),
  ).length;
  return { record, warnings, stats: { fields: Object.keys(raw).length, filled }, rows, readFrom };
}
