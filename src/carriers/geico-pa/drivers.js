// @ts-check
import {
  EXCLUDED_WORD,
  answerFields,
  derivedAnswer,
  needsFact,
  discountAnswer,
  driverAt,
  driverFirstMiddle,
  driverLooksExcluded,
  notesOf,
  parseNonEmployedCategory,
} from '../../products/personal-auto/answers.js';
import { DRIVERS } from './steps.js';
import { manualChoice } from './manual-choice.js';

/** @import { CarrierRule, ClientRecord } from '../../../types.js' */

/** @param {ClientRecord} r @param {number} i */
const hasValidLicenseNumber = (r, i) => {
  const lic = String(driverAt(r, i)?.licenseNumber ?? '').trim();
  return !!lic && !EXCLUDED_WORD.test(lic);
};

const MILITARY_GOV_WORDS =
  /\b(military|army|navy|air\s*force|marines?|marine\s*corps|coast\s*guard|national\s*guard|reserves?|veteran|active\s*duty|federal\s*(?:gov(?:ernment)?|employee)|state\s*(?:gov(?:ernment)?|employee)|local\s*(?:gov(?:ernment)?|employee)|postal\s*service|usps|post\s*office)\b/i;

/**
 * GEICO PA never offers "Spouse" in `GiveRelationshipToInsured` (options are Child, Civil Union
 * Partner, Other, Parent; GEICO auto-spawns Column 2 as Spouse only when Driver 1 is Married).
 * Leave "Spouse" (or "Insured" / blank) with the agent so it never fails `option.no-match`.
 * @param {string | null | undefined} relation
 * @param {number} row
 * @returns {{ value: string | null, source: 'derived' | 'fact', note: string | null }}
 */
function geicoRelationshipChoice(relation, row) {
  const rel = String(relation ?? '').trim();
  if (/^spouse$/i.test(rel)) {
    return {
      value: null,
      source: 'fact',
      note: `Driver ${row}: intake lists "Spouse", which GEICO's relationship list doesn't offer — confirm Named Insured's marital status and driver relationships.`,
    };
  }
  if (rel && !/^insured$/i.test(rel)) {
    return derivedAnswer(rel);
  }
  return needsFact(`Driver ${row}: confirm relationship to insured.`);
}

/**
 * Map intake `drivers[i].education` to GEICO PA's 12 Education Level choices.
 * `Some College` and `Currently in College` have no 1-to-1 GEICO option and stay with the agent (D12).
 * @param {string | null | undefined} edu
 * @returns {{ value: string | null, source: 'derived' | 'fact', note: string | null }}
 */
export function geicoEducationChoice(edu) {
  const s = String(edu ?? '').trim();
  if (!s) return needsFact('Education level is blank on the intake.');
  if (/^no high school diploma/i.test(s)) return derivedAnswer('Less than High School');
  if (/^high school diploma/i.test(s)) return derivedAnswer('High School');
  if (/^associate'?s?\s+degree$/i.test(s)) return derivedAnswer('Associate');
  if (/^bachelor'?s?\s+degree$/i.test(s)) return derivedAnswer('Bachelors');
  if (/^master'?s?\s+degree$/i.test(s)) return derivedAnswer('Masters');
  if (/^ph\.?d\.?$/i.test(s)) return derivedAnswer('PhD');
  return needsFact(`Education "${s}" has no exact GEICO option — confirm Education Level.`);
}

/**
 * Map intake `drivers[i].occupation` to GEICO PA's Employment Status (D12).
 * Clear non-employed statuses map directly (except Disabled -> agent); specific non-military/gov
 * occupations select "A Private Company/Organization or Self Employed" while Industry/Occupation
 * stay with the agent.
 * @param {string | null | undefined} occ
 * @returns {{ value: string | null, source: 'derived' | 'fact', note: string | null }}
 */
export function geicoEmploymentChoice(occ) {
  const s = String(occ ?? '').trim();
  if (!s) return needsFact('Occupation is blank on the intake — confirm Employment Status.');
  const nonEmp = parseNonEmployedCategory(s);
  if (nonEmp === 'student') return derivedAnswer('I am a Full Time Student');
  if (nonEmp === 'homemaker') return derivedAnswer('I am Currently a Homemaker');
  if (nonEmp === 'unemployed') return derivedAnswer('Not Currently Employed');
  if (nonEmp === 'retired') {
    if (MILITARY_GOV_WORDS.test(s))
      return needsFact(
        `Occupation "${s}" mentions military/government — confirm Employment Status.`,
      );
    return derivedAnswer('Retired Private Company/Organization or Self Employed');
  }
  if (nonEmp === 'disabled')
    return needsFact(
      `Occupation is "${s}" (no Disabled option on GEICO) — confirm Employment Status.`,
    );
  if (MILITARY_GOV_WORDS.test(s))
    return needsFact(`Occupation "${s}" mentions military/government — confirm Employment Status.`);
  return derivedAnswer('A Private Company/Organization or Self Employed');
}

/** @param {number} i @returns {CarrierRule[]} */
export function driverColumnRules(i) {
  const row = i + 1;
  const missing = (/** @type {ClientRecord} */ r) => !driverAt(r, i);
  const milGovFlag = (/** @type {ClientRecord} */ r) =>
    MILITARY_GOV_WORDS.test(String(driverAt(r, i)?.occupation ?? '')) ||
    MILITARY_GOV_WORDS.test(notesOf(r));
  const agentChoice = manualChoice(DRIVERS, row, `Driver ${row}`, missing);
  /**
   * A discount answered Yes when the intake says so, and No by TNI's standard otherwise.
   * @param {string} concept @param {string} field @param {string} name
   * @param {(record: ClientRecord) => boolean | null | undefined} readBox
   * @returns {CarrierRule}
   */
  const discount = (concept, field, name, readBox) => ({
    concept,
    steps: [DRIVERS],
    field,
    row,
    name: `Driver ${row}: ${name}`,
    kind: 'choice',
    tni: 'geico-pa.driver-discounts',
    ignore: missing,
    ...discountAnswer(readBox),
  });
  return [
    {
      concept: 'driver.name',
      steps: [DRIVERS],
      field: 'GiveFirstName',
      row,
      name: `Driver ${row}: first name`,
      source: 'derived',
      value: (r) => driverFirstMiddle(driverAt(r, i)).first,
      ignore: missing,
    },
    {
      concept: 'driver.name',
      steps: [DRIVERS],
      field: 'GiveLastName',
      row,
      name: `Driver ${row}: last name`,
      source: 'derived',
      value: (r) => driverAt(r, i)?.last ?? null,
      ignore: missing,
    },
    {
      concept: 'driver.dob',
      steps: [DRIVERS],
      field: 'GiveDateOfBirth',
      row,
      name: `Driver ${row}: date of birth`,
      kind: 'date',
      source: 'derived',
      value: (r) => driverAt(r, i)?.dob ?? null,
      ignore: missing,
    },
    {
      concept: 'driver.gender',
      steps: [DRIVERS],
      field: 'GiveGender',
      row,
      name: `Driver ${row}: gender`,
      kind: 'choice',
      ignore: missing,
      source: (r) => (/^(male|female)$/i.test(driverAt(r, i)?.gender ?? '') ? 'derived' : 'fact'),
      value: (r) =>
        /^male$/i.test(driverAt(r, i)?.gender ?? '')
          ? 'Male'
          : /^female$/i.test(driverAt(r, i)?.gender ?? '')
            ? 'Female'
            : null,
      note: (r) =>
        /^(male|female)$/i.test(driverAt(r, i)?.gender ?? '')
          ? null
          : `Driver ${row}: confirm gender.`,
    },
    {
      concept: 'driver.marital-status',
      steps: [DRIVERS],
      field: 'GiveMaritalStatus',
      row,
      path: `drivers[${i}].maritalStatus`,
      name: `Driver ${row}: marital status`,
      kind: 'choice',
      ignore: missing,
      source: (r) => (driverAt(r, i)?.maritalStatus ? 'derived' : 'fact'),
      value: (r) => driverAt(r, i)?.maritalStatus ?? null,
      note: (r) =>
        driverAt(r, i)?.maritalStatus
          ? null
          : `Driver ${row}: marital status is blank on the intake.`,
    },
    ...(i > 0
      ? [
          /** @type {CarrierRule} */ ({
            concept: 'driver.relationship',
            steps: [DRIVERS],
            field: 'GiveRelationshipToInsured',
            row,
            name: `Driver ${row}: relationship to insured`,
            kind: 'choice',
            ignore: missing,
            ...answerFields((r) => geicoRelationshipChoice(driverAt(r, i)?.relation, row)),
          }),
        ]
      : []),
    {
      concept: 'driver.education',
      steps: [DRIVERS],
      field: 'GiveEducationLevel',
      row,
      name: `Driver ${row}: education level`,
      kind: 'choice',
      ignore: missing,
      ...answerFields((r) => geicoEducationChoice(driverAt(r, i)?.education)),
    },
    {
      concept: 'driver.military-gov',
      steps: [DRIVERS],
      field: 'GiveGovernmentMilitaryAffiliation',
      row,
      name: `Driver ${row}: government/military affiliations`,
      kind: 'choice',
      tni: 'geico-pa.military-gov',
      ignore: missing,
      source: (r) => (milGovFlag(r) ? 'fact' : 'standard'),
      value: (r) => (milGovFlag(r) ? null : 'Does Not Apply'),
      note: (r) =>
        milGovFlag(r)
          ? `Driver ${row}: occupation or notes mention military/government — confirm affiliation.`
          : null,
    },
    agentChoice(
      'driver.military-gov',
      'GiveMilitaryAffiliation',
      'military affiliation',
      'select military affiliation.',
    ),
    agentChoice(
      'driver.military-gov',
      'GiveMilitaryBranch',
      'military branch',
      'select military branch.',
    ),
    agentChoice(
      'driver.military-gov',
      'GiveMilitaryGrade',
      'military grade',
      'select military grade.',
    ),
    agentChoice(
      'driver.military-gov',
      'GiveActiveOrRetired',
      'active or retired',
      'confirm active or retired.',
    ),
    agentChoice(
      'driver.military-gov',
      'GiveGovernmentGrade',
      'government grade',
      'select government grade.',
    ),
    {
      concept: 'driver.employment',
      steps: [DRIVERS],
      field: 'GiveEmploymentStatus',
      row,
      name: `Driver ${row}: employment status`,
      kind: 'choice',
      ignore: missing,
      ...answerFields((r) => geicoEmploymentChoice(driverAt(r, i)?.occupation)),
    },
    agentChoice('driver.employment', 'GiveIndustry', 'industry', (r) => {
      const occ = driverAt(r, i)?.occupation;
      return occ
        ? `Driver ${row} occupation is "${occ}": pick the matching GEICO industry.`
        : `Driver ${row}: select industry.`;
    }),
    agentChoice('driver.employment', 'GiveOccupationByIndustry', 'occupation', (r) => {
      const occ = driverAt(r, i)?.occupation;
      return occ
        ? `Driver ${row} occupation is "${occ}": pick the matching GEICO occupation.`
        : `Driver ${row}: select occupation.`;
    }),
    agentChoice(
      'driver.employment',
      'YesNoEmployedLastTwelveMonths',
      'employed within last 12 months?',
      'confirm employment within the last 12 months.',
    ),
    agentChoice('driver.employment', 'GiveStudentType', 'student type', 'select student type.'),
    {
      concept: 'driver.license-status',
      steps: [DRIVERS],
      field: 'GiveDriversLicenseStatus',
      row,
      name: `Driver ${row}: license status`,
      kind: 'choice',
      tni: 'geico-pa.license-status',
      ignore: missing,
      source: (r) => (hasValidLicenseNumber(r, i) ? 'standard' : 'fact'),
      value: (r) => (hasValidLicenseNumber(r, i) ? 'Active' : null),
      note: (r) =>
        hasValidLicenseNumber(r, i)
          ? null
          : `Driver ${row}: no license number on intake — confirm license status.`,
    },
    ...(i > 0
      ? [
          /** @type {CarrierRule} */ ({
            concept: 'driver.excluded',
            steps: [DRIVERS],
            field: 'GiveDriverExclusionInsuredYesNo',
            row,
            name: `Driver ${row}: insure this person?`,
            kind: 'choice',
            tni: 'geico-pa.driver-insure',
            ignore: missing,
            source: (r) => (driverLooksExcluded(r, i) ? 'fact' : 'standard'),
            value: (r) => (driverLooksExcluded(r, i) ? null : 'Yes'),
            note: (r) =>
              driverLooksExcluded(r, i)
                ? `Driver ${row}: intake or notes mention excluded — confirm whether to insure.`
                : null,
          }),
          agentChoice(
            'driver.excluded',
            'GiveDriverStatus',
            'reason not insuring',
            'select reason for excluding this driver.',
          ),
        ]
      : []),
    discount(
      'driver.student-discount',
      'YesNoGoodStudentDiscount',
      'good student',
      (r) => driverAt(r, i)?.goodStudent,
    ),
    discount(
      'driver.student-discount',
      'GiveStudentAway',
      'student away from home',
      (r) => driverAt(r, i)?.distantStudent,
    ),
    discount(
      'driver.defensive-course',
      'YesNoDefensiveDriverCourse',
      'defensive driver course',
      (r) => driverAt(r, i)?.matureCourse,
    ),
  ];
}
