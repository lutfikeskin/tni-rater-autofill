// @ts-check
import { toDate } from '../../shared/parse.js';
import { driverExcluded, ownerRowExcluded } from '../../answers/owner.js';
import { dataId, DRIVER } from './rows.js';

/** @import { CarrierRule } from '../../../types.js' */

// Driver gender and year first licensed (TNI 2026-10-10, reversing 2026-10-09): neither is on the
// intake. Gender is TNI's standard MALE unless the agent set the driver's gender (client details or
// an accepted AI suggestion); another value there is the agent's to pick on the page.
const driverOf = (r, a) => r.drivers?.[a.drivers ?? 0] ?? null;
const genderSet = (r, a) => {
  const g = String(driverOf(r, a)?.gender ?? '').trim();
  return !g ? null : /^m(ale)?$/i.test(g) ? 'MALE' : /^f(emale)?$/i.test(g) ? 'FEMALE' : g;
};
const gender = (r, a) => {
  const g = genderSet(r, a);
  return g == null ? 'MALE' : /^(MALE|FEMALE)$/.test(g) ? g : null;
};
const genderNote = (r, a) =>
  gender(r, a) == null
    ? `The driver's gender "${genderSet(r, a)}" in client details isn't MALE or FEMALE: pick it yourself.`
    : null;
// The year first licensed: birth year + 17 (TNI's formula; live run 2026-10-10: a year the agent
// typed was refused and the application went back from Vehicles to Drivers). No readable date of
// birth is the agent's.
const birthYear = (r, a) => {
  const d = toDate(driverOf(r, a)?.dob);
  return d ? Number(d.slice(6)) : null;
};
const licenseYear = (r, a) => (birthYear(r, a) == null ? null : String(birthYear(r, a) + 17));
const licenseYearNote = (r, a) =>
  birthYear(r, a) == null
    ? "The driver's date of birth is missing or unreadable, so the year first licensed (birth year + 17) can't be worked out: answer it yourself."
    : null;
// A driver the intake marks excluded ("Excluded" in their license-number box, normalize.js; or set
// in client details). AmWINS asks nothing about excluding a driver, so TNI (2026-10-20) writes
// "(Excluded)" after their license number. With no number to write it after, the box is the agent's.
// The owner's row when the intake says the owner doesn't drive counts too (TNI, 2026-10-26: answer
// to PR question, R1: answers/owner.js driverExcluded): the first row, whatever its name (TNI, 2026-10-27:
// answer to PR question V4); a later row with the owner's name only by its own mark. The owner's row
// marked over a blank box or a Yes stays an excluded driver here (V3: only GEICO leaves it out).
const excludedDriver = (r, a) => driverExcluded(r, driverOf(r, a));
const licenseNumber = (r, a) => {
  const number = driverOf(r, a)?.licenseNumber ?? null;
  return number && excludedDriver(r, a) ? `${number} (Excluded)` : number;
};
const licenseNumberNote = (r, a) =>
  excludedDriver(r, a) && !driverOf(r, a)?.licenseNumber
    ? `${ownerRowExcluded(r, driverOf(r, a)) ? "The intake says the owner doesn't drive, so this driver, the owner, is excluded (TNI)," : 'The intake marks this driver as excluded'} and gives no license number: type their license number yourself, then "(Excluded)" after it.`
    : null;

/** @type {CarrierRule[]} */
export const driverRules = [
  // --- Drivers ---------------------------------------------------------------------------------
  // Names and license number first: they retitle the driver panel; gender, marital status and
  // license year after them. Gender and marital status sit between them on the page: a batch
  // round keeps this order, while answers given one at a time go down the page.
  { concept: 'driver.name', selector: dataId('firstName', DRIVER), path: 'drivers[].first' },
  {
    concept: 'driver.name',
    selector: dataId('middleName', DRIVER),
    name: 'Middle name (only when the intake has one)',
    path: 'drivers[].middle',
    ignore: (r, a) => !r.drivers?.[a.drivers ?? 0]?.middle,
  },
  { concept: 'driver.name', selector: dataId('lastName', DRIVER), path: 'drivers[].last' },
  { concept: 'driver.dob', selector: dataId('dateOfBirth', DRIVER), path: 'drivers[].dob' },
  // An excluded driver's number ends in "(Excluded)" (TNI 2026-10-20, excludedDriver above).
  {
    concept: 'driver.license-number',
    selector: dataId('licenseNumber', DRIVER),
    path: 'drivers[].licenseNumber',
    source: (r, a) => (excludedDriver(r, a) ? 'derived' : 'intake'),
    value: licenseNumber,
    note: licenseNumberNote,
  },
  {
    concept: 'driver.license-state',
    selector: dataId('licenseState', DRIVER),
    path: 'drivers[].licenseState',
  },
  // Gender and the year first licensed aren't on the intake: TNI's standards (2026-10-10; the
  // agent's from 2026-10-09): MALE unless the agent set the driver's gender, and birth year + 17
  // (none without a readable date of birth). Marital status from the intake; none there is the
  // agent's (until 2026-10-09 MARRIED, flagged to confirm).
  {
    concept: 'driver.gender',
    selector: dataId('gender', DRIVER),
    tni: 'general.gender',
    name: 'Gender (standard: MALE unless set in client details)',
    kind: 'choice',
    // A value set but not MALE or FEMALE is the agent's to pick, never the AI's (a fact).
    source: (r, a) =>
      genderSet(r, a) == null ? 'standard' : gender(r, a) == null ? 'fact' : 'derived',
    value: gender,
    note: genderNote,
  },
  {
    concept: 'driver.marital-status',
    selector: dataId('martialStatus', DRIVER),
    name: 'Marital status',
    kind: 'choice',
    path: 'drivers[].maritalStatus',
    clientFact: true,
  },
  {
    concept: 'driver.year-licensed',
    selector: dataId('licenseYear', DRIVER),
    tni: 'general.year-licensed',
    name: 'Year licensed (standard: birth year + 17)',
    source: (r, a) => (birthYear(r, a) == null ? 'fact' : 'standard'),
    value: licenseYear,
    note: licenseYearNote,
  },
];
