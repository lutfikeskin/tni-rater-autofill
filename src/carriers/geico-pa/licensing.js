// @ts-check
import { STATES } from '../../states.js';
import {
  answerFields,
  derivedAnswer,
  standardAnswer,
  needsFact,
  driverAt,
} from '../../products/personal-auto/answers.js';
import { LICENSE_HISTORY } from './steps.js';

/** @import { CarrierRule, ClientRecord } from '../../../types.js' */

/**
 * Both license questions use the same evidence but ask for different confirmations.
 * @param {{ licenseState?: unknown, dob?: unknown, yearLicensed?: unknown } | null | undefined} driver
 * @param {string} question
 */
function licenseEvidence(driver, question) {
  if (!driver) return `Confirm ${question}`;
  const state = String(driver.licenseState ?? '')
    .trim()
    .toUpperCase();
  if (!state || !Object.hasOwn(STATES, state)) {
    return `License state is blank or non-US — confirm ${question}`;
  }
  const birth = String(driver.dob ?? '')
    .trim()
    .match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  // Year licensed written as text the intake reader couldn't take for a year ("10 yrs"): not blank.
  const licensed = driver.yearLicensed;
  if (typeof licensed === 'string') {
    return `Year licensed on the intake is "${licensed}", not a year — confirm ${question}`;
  }
  if (!birth || typeof licensed !== 'number' || !Number.isFinite(licensed)) {
    return `Date of birth or year licensed is blank — confirm ${question}`;
  }
  return {
    dobMonth: Number(birth[1]),
    dobDay: Number(birth[2]),
    dobYear: Number(birth[3]),
    licensed,
  };
}

/**
 * @param {{ dobMonth: number, dobDay: number, dobYear: number }} birth
 * @param {Date} today
 */
function driverAge({ dobMonth, dobDay, dobYear }, today) {
  const age = today.getFullYear() - dobYear;
  const month = today.getMonth() + 1;
  if (month < dobMonth || (month === dobMonth && today.getDate() < dobDay)) return age - 1;
  return age;
}

/**
 * Determine whether driver `i` was unambiguously licensed in the U.S. before turning `age - 3`
 * (GEICO PA's dynamic 3-year substantial-license-history threshold on License History, D13).
 * Requires valid `dob`, valid `yearLicensed`, and a valid 2-letter US `licenseState`.
 * Boundary year (`yearLicensed === turnYear`) stays with the agent.
 * @param {{licenseState?: unknown, dob?: unknown, yearLicensed?: unknown} | null | undefined} d
 * @param {Date} [today]
 * @returns {{ value: 'Yes' | 'No' | null, source: 'derived' | 'fact', note: string | null }}
 */
export function substantialLicenseHistory(d, today = new Date()) {
  const evidence = licenseEvidence(d, 'U.S. license history.');
  if (typeof evidence === 'string') return needsFact(evidence);
  const { dobYear, licensed: yr } = evidence;
  const age = driverAge(evidence, today);
  // GEICO asks "licensed in the U.S. before turning X?" where X = age - 3 (checking >= 3 yrs licensed).
  const thresholdAge = age - 3;
  if (thresholdAge <= 0) return needsFact('Confirm U.S. license history.');
  const turnYear = dobYear + thresholdAge;
  if (yr < turnYear) return derivedAnswer('Yes');
  if (yr > turnYear) return derivedAnswer('No');
  return needsFact(
    `Year licensed (${yr}) falls in the boundary year for age ${thresholdAge} — confirm U.S. license history.`,
  );
}

/**
 * Calculate GEICO PA's "How old was this driver when they got their driver's license in the U.S.?"
 * (TNI standard, A3): `yearLicensed - birthYear`, subtracting 1 only when `yearLicensed` is the
 * current year and the driver's birthday has not yet occurred (so GEICO's Month/Year dropdown is
 * never empty or above their current age). Requires valid US `licenseState`, valid `dob`, valid
 * `yearLicensed`, and `14 <= age <= currentAge`; otherwise stays with the agent (`source: 'fact'`).
 * @param {{licenseState?: unknown, dob?: unknown, yearLicensed?: unknown} | null | undefined} d
 * @param {Date} [today]
 * @returns {{ value: string | null, source: 'standard' | 'fact', note: string | null }}
 */
export function geicoAgeFirstLicensed(d, today = new Date()) {
  const evidence = licenseEvidence(d, 'age first licensed in the U.S.');
  if (typeof evidence === 'string') return needsFact(evidence);
  const { dobMonth, dobDay, dobYear, licensed } = evidence;
  if (dobMonth < 1 || dobMonth > 12 || dobDay < 1 || dobDay > 31 || dobYear < 1900) {
    return needsFact('Date of birth is invalid — confirm age first licensed in the U.S.');
  }
  const currentAge = driverAge(evidence, today);
  const age = licensed === today.getFullYear() ? currentAge : licensed - dobYear;
  if (!Number.isInteger(age) || age < 14 || age > currentAge) {
    return needsFact(`Calculated age first licensed (${age}) is out of range — confirm on GEICO.`);
  }
  return standardAnswer(String(age));
}

/** @param {number} i @returns {CarrierRule[]} */
export function licenseHistoryDriverRules(i) {
  const row = i + 1;
  const missing = (/** @type {ClientRecord} */ r) => !driverAt(r, i);
  return [
    {
      concept: 'driver.license-history',
      steps: [LICENSE_HISTORY],
      field: 'SubstantialLicenseHistoryYesNo',
      row,
      name: `Driver ${row}: substantial U.S. license history`,
      kind: 'choice',
      ignore: missing,
      ...answerFields((r) => substantialLicenseHistory(driverAt(r, i))),
    },
    {
      concept: 'driver.license-history',
      steps: [LICENSE_HISTORY],
      field: 'GiveAgeFirstLicensed',
      row,
      name: `Driver ${row}: age first licensed in the U.S.`,
      ignore: missing,
      tni: 'geico-pa.license-age',
      ...answerFields((r) => geicoAgeFirstLicensed(driverAt(r, i))),
    },
    {
      concept: 'driver.license-history',
      steps: [LICENSE_HISTORY],
      field: 'MonthYearAgeFirstLicensed',
      row,
      name: `Driver ${row}: month/year first licensed in the U.S. (standard: earliest option)`,
      kind: 'pick-not',
      ignore: missing,
      source: 'standard',
      tni: 'geico-pa.license-month',
      value: () => ({ not: '^(?:please select|select)$' }),
    },
  ];
}
