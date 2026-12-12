// @ts-check
import {
  SR22_NOTES,
  MILITARY_NOTES,
  discountAnswer,
  driverAt,
  driverLooksExcluded,
  isValidLicenseNumber,
  notesOf,
  parseNonEmployedCategory,
  stateFullName,
} from '../../products/personal-auto/answers.js';
import { ignoredOn, nameRules } from './controls.js';

/** @import { CarrierRule, ClientRecord } from '../../../types.js' */

const PROGRESSIVE_NON_EMPLOYED = {
  student: 'Full time student (not employed or part-time employed)',
  retired: 'Retired (not employed)',
  homemaker: 'Household Manager/Stay-at-home duties (full-time)',
  disabled: 'Disabled (not employed)',
  unemployed: 'Not currently employed',
};

/** Map intake yearLicensed to Progressive PA's 4 buckets (D12: blank stays agent's). @param {number | string | null | undefined} yr */
function yearsLicensedBand(yr) {
  if (typeof yr !== 'number' || !Number.isFinite(yr)) return null;
  const diff = new Date().getFullYear() - yr;
  if (diff >= 3) return '3 years or more';
  if (diff === 2) return 'At least 2 years, but less than 3 years';
  if (diff === 1) return 'At least 1 year, but less than 2 years';
  return 'Less than 1 year';
}

/** Map clear non-employed occupations (D15); specific occupations stay with the agent. @param {string | null | undefined} occ */
function nonEmployedStatus(occ) {
  const cat = parseNonEmployedCategory(occ);
  return cat ? PROGRESSIVE_NON_EMPLOYED[cat] : null;
}

/** @param {ClientRecord} r @param {number} i */
const hasValidLicenseNumber = (r, i) => isValidLicenseNumber(driverAt(r, i)?.licenseNumber);

/** @param {ClientRecord} r @param {number} i @param {string} label */
const licenseHoldNote = (r, i, label) => {
  const raw = String(driverAt(r, i)?.licenseNumber ?? '').trim();
  return raw
    ? `Driver ${i + 1}: license box says "${raw}" — confirm ${label}.`
    : `Driver ${i + 1}: no license number on intake — confirm ${label}.`;
};

/** @param {number} i @returns {CarrierRule[]} */
export function driverRowRules(i) {
  const leaveAlone = ignoredOn('Household Members');
  const p = `#People_Drivers_List_${i}_Embedded_Questions_List_`;
  const psi = `#People_Drivers_List_${i}_ProductSpecificInformation_List_0_Embedded_Questions_List_`;
  const missing = (/** @type {ClientRecord} */ r) => !driverAt(r, i);
  const sr22Flag = (/** @type {ClientRecord} */ r) => SR22_NOTES.test(notesOf(r));
  const militaryMention = (/** @type {ClientRecord} */ r) =>
    notesOf(r).match(MILITARY_NOTES)?.[0] ?? null;
  /**
   * Each editable discount is followed by its read-only counterpart.
   * @param {string} concept
   * @param {string} code
   * @param {string} label
   * @param {(record: ClientRecord) => boolean | null | undefined} readBox
   * @returns {CarrierRule[]}
   */
  function discount(concept, code, label, readBox) {
    const name = `Driver ${i + 1}: ${label}`;
    return [
      {
        concept,
        steps: ['Household Members'],
        selector: `select${psi}${code}`,
        name,
        kind: 'choice',
        tni: 'progressive-pa.driver-discounts',
        ignore: missing,
        ...discountAnswer(readBox),
      },
      leaveAlone(concept, `input${psi}${code}`, `${name} (read-only)`),
    ];
  }
  return [
    ...nameRules(
      'driver.name',
      'Household Members',
      p,
      `Driver ${i + 1}: `,
      (r) => driverAt(r, i),
      missing,
    ),
    {
      concept: 'driver.marital-status',
      steps: ['Household Members'],
      selector: `${p}MaritalStatus`,
      name: `Driver ${i + 1}: marital status`,
      kind: 'choice',
      source: (r) => (driverAt(r, i)?.maritalStatus ? 'derived' : 'fact'),
      value: (r) => driverAt(r, i)?.maritalStatus ?? null,
      note: (r) =>
        driverAt(r, i)?.maritalStatus
          ? null
          : `Driver ${i + 1}: marital status is blank on the intake.`,
      ignore: missing,
    },
    {
      concept: 'driver.relationship',
      steps: ['Household Members'],
      selector: `select${p}Relationship`,
      name: `Driver ${i + 1}: relationship`,
      kind: 'choice',
      source: (r) =>
        driverAt(r, i)?.relation && !/^insured$/i.test(driverAt(r, i)?.relation ?? '')
          ? 'derived'
          : 'fact',
      value: (r) =>
        driverAt(r, i)?.relation && !/^insured$/i.test(driverAt(r, i)?.relation ?? '')
          ? driverAt(r, i)?.relation
          : null,
      note: (r) =>
        driverAt(r, i)?.relation && !/^insured$/i.test(driverAt(r, i)?.relation ?? '')
          ? null
          : `Driver ${i + 1}: confirm relationship to named insured.`,
      ignore: (r) => missing(r) || i === 0,
    },
    leaveAlone(
      'driver.relationship',
      `input${p}Relationship`,
      `Driver ${i + 1}: relationship (read-only)`,
    ),
    {
      concept: 'driver.second-named-insured',
      steps: ['Household Members'],
      selector: `select${psi}SecondNamedInsured`,
      name: `Driver ${i + 1}: second named insured (Spouse: Yes, else No)`,
      kind: 'choice',
      source: 'standard',
      tni: 'progressive-pa.second-named-insured',
      ignore: (r) => missing(r) || i === 0,
      value: (r) => (/^spouse$/i.test(driverAt(r, i)?.relation ?? '') ? 'Yes' : 'No'),
    },
    leaveAlone(
      'driver.second-named-insured',
      `input${psi}SecondNamedInsured`,
      `Driver ${i + 1}: second named insured (read-only)`,
    ),
    {
      concept: 'driver.dob',
      steps: ['Household Members'],
      selector: `${p}DateOfBirth`,
      name: `Driver ${i + 1}: date of birth`,
      kind: 'date',
      source: 'derived',
      value: (r) => driverAt(r, i)?.dob ?? null,
      ignore: missing,
    },
    leaveAlone('owner.ssn', `${p}SocialSecurityNumber`, `Driver ${i + 1}: SSN (never filled)`),
    {
      concept: 'driver.gender',
      steps: ['Household Members'],
      selector: `${p}Gender`,
      name: `Driver ${i + 1}: gender`,
      kind: 'choice',
      ignore: missing,
      source: (r) => (/^(male|female)$/i.test(driverAt(r, i)?.gender ?? '') ? 'derived' : 'fact'),
      value: (r) =>
        /^(male|female)$/i.test(driverAt(r, i)?.gender ?? '') ? driverAt(r, i)?.gender : null,
      note: (r) =>
        /^(male|female)$/i.test(driverAt(r, i)?.gender ?? '')
          ? null
          : `Driver ${i + 1}: confirm gender.`,
    },
    {
      concept: 'driver.employment',
      steps: ['Household Members'],
      selector: `${p}EmploymentStatus`,
      name: `Driver ${i + 1}: employment`,
      kind: 'choice',
      ignore: missing,
      source: (r) => (nonEmployedStatus(driverAt(r, i)?.occupation) ? 'derived' : 'fact'),
      value: (r) => nonEmployedStatus(driverAt(r, i)?.occupation),
      note: (r) => {
        if (nonEmployedStatus(driverAt(r, i)?.occupation)) return null;
        const occ = driverAt(r, i)?.occupation;
        return occ
          ? `Driver ${i + 1} occupation is "${occ}": pick the matching Employment and Occupation.`
          : `Driver ${i + 1}: occupation is blank on the intake.`;
      },
    },
    {
      concept: 'driver.employment',
      steps: ['Household Members'],
      selector: `select${p}Occupation`,
      name: `Driver ${i + 1}: occupation`,
      kind: 'choice',
      source: 'fact',
      value: () => null,
      ignore: (r) => missing(r) || !!nonEmployedStatus(driverAt(r, i)?.occupation),
      note: (r) => {
        const occ = driverAt(r, i)?.occupation;
        return occ
          ? `Driver ${i + 1} occupation is "${occ}": pick the Progressive occupation.`
          : `Driver ${i + 1}: confirm occupation.`;
      },
    },
    leaveAlone(
      'driver.employment',
      `input${p}Occupation`,
      `Driver ${i + 1}: occupation (read-only)`,
    ),
    {
      concept: 'driver.excluded',
      steps: ['Household Members'],
      selector: `${psi}DriverIncluded`,
      name: `Driver ${i + 1}: auto driver status`,
      kind: 'choice',
      tni: 'progressive-pa.driver-status',
      ignore: missing,
      source: (r) => (driverLooksExcluded(r, i) ? 'fact' : 'standard'),
      value: (r) => (driverLooksExcluded(r, i) ? null : 'Rated'),
      note: (r) =>
        driverLooksExcluded(r, i)
          ? `Driver ${i + 1}: intake or notes mention excluded — confirm Rated vs Excluded.`
          : null,
    },
    {
      concept: 'driver.license-type',
      steps: ['Household Members'],
      selector: `${p}LicenseType`,
      name: `Driver ${i + 1}: license type`,
      kind: 'choice',
      tni: 'progressive-pa.license-type-status',
      ignore: missing,
      source: (r) => (hasValidLicenseNumber(r, i) ? 'standard' : 'fact'),
      value: (r) => (hasValidLicenseNumber(r, i) ? 'Personal Auto' : null),
      note: (r) => (hasValidLicenseNumber(r, i) ? null : licenseHoldNote(r, i, 'license type')),
    },
    {
      concept: 'driver.license-status',
      steps: ['Household Members'],
      selector: `${p}LicenseStatus`,
      name: `Driver ${i + 1}: license status`,
      kind: 'choice',
      tni: 'progressive-pa.license-type-status',
      ignore: missing,
      source: (r) => (hasValidLicenseNumber(r, i) ? 'standard' : 'fact'),
      value: (r) => (hasValidLicenseNumber(r, i) ? 'Valid' : null),
      note: (r) => (hasValidLicenseNumber(r, i) ? null : licenseHoldNote(r, i, 'license status')),
    },
    {
      concept: 'driver.license-state',
      steps: ['Household Members'],
      selector: `${p}LicenseState`,
      name: `Driver ${i + 1}: license state`,
      kind: 'choice',
      replace: true,
      source: 'derived',
      value: (r) => stateFullName(driverAt(r, i)?.licenseState),
      ignore: missing,
    },
    {
      concept: 'driver.license-number',
      steps: ['Household Members'],
      selector: `${p}LicenseNumber`,
      name: `Driver ${i + 1}: license number`,
      trustPage: true,
      masked: true,
      ignore: missing,
      source: (r) => (hasValidLicenseNumber(r, i) ? 'derived' : 'fact'),
      value: (r) => (hasValidLicenseNumber(r, i) ? (driverAt(r, i)?.licenseNumber ?? null) : null),
      note: (r) => (hasValidLicenseNumber(r, i) ? null : licenseHoldNote(r, i, 'license number')),
    },
    {
      concept: 'driver.sr22',
      steps: ['Household Members'],
      selector: `input[id^="People_Drivers_List_${i}_Embedded_Questions_List_StateFiling_"]`,
      name: `Driver ${i + 1}: state filing (SR-22 / FR-44)`,
      kind: 'bool',
      tni: 'progressive-pa.state-filing',
      ignore: missing,
      source: (r) => (sr22Flag(r) ? 'fact' : 'standard'),
      value: (r) => (sr22Flag(r) ? null : false),
      note: (r) =>
        sr22Flag(r)
          ? 'Notes mention SR-22 / FR-44 / state filing — confirm for this driver.'
          : null,
    },
    {
      concept: 'driver.military-gov',
      steps: ['Household Members'],
      selector: `input[id^="People_Drivers_List_${i}_Embedded_Questions_List_MilitaryStatus_"]`,
      name: `Driver ${i + 1}: active military duty`,
      kind: 'bool',
      tni: 'progressive-pa.military-status',
      ignore: missing,
      source: (r) => (militaryMention(r) ? 'fact' : 'standard'),
      value: (r) => (militaryMention(r) ? null : false),
      note: (r) =>
        militaryMention(r)
          ? `Notes mention military service ("${militaryMention(r)}") — confirm whether this driver is on active military duty.`
          : null,
    },
    {
      concept: 'driver.year-licensed',
      steps: ['Household Members'],
      selector: `${psi}DriverYearsLicensed`,
      name: `Driver ${i + 1}: years licensed`,
      kind: 'choice',
      ignore: missing,
      source: (r) => (yearsLicensedBand(driverAt(r, i)?.yearLicensed) ? 'derived' : 'fact'),
      value: (r) => yearsLicensedBand(driverAt(r, i)?.yearLicensed),
      note: (r) => {
        const yr = driverAt(r, i)?.yearLicensed;
        if (yearsLicensedBand(yr)) return null;
        // Text the intake reader couldn't take for a year ("10 yrs") is not blank.
        return typeof yr === 'string'
          ? `Driver ${i + 1}: year licensed on the intake is "${yr}", not a year — confirm years licensed.`
          : `Driver ${i + 1}: year licensed is blank on the intake — confirm years licensed.`;
      },
    },
    ...discount(
      'driver.defensive-course',
      'SeniorDriver',
      'mature driver course',
      (r) => driverAt(r, i)?.matureCourse,
    ),
    ...discount(
      'driver.student-discount',
      'StudentLocation',
      'distant student',
      (r) => driverAt(r, i)?.distantStudent,
    ),
    ...discount(
      'driver.student-discount',
      'GoodStudent',
      'good student',
      (r) => driverAt(r, i)?.goodStudent,
    ),
    leaveAlone(
      'driver.claims',
      `[id^="People_Drivers_List_${i}_Violations_List_"][id$="_Embedded_Questions_List_Code"]`,
      `Driver ${i + 1}: incident code (agent enters if applicable)`,
    ),
    leaveAlone(
      'driver.claims',
      `[id^="People_Drivers_List_${i}_Violations_List_"][id$="_Embedded_Questions_List_Date"]`,
      `Driver ${i + 1}: incident date (agent enters if applicable)`,
    ),
  ];
}
