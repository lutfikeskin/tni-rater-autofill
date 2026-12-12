// @ts-check
import { cdlStandard, cdlAnswer } from '../../normalize.js';
import { defensiveMention, militaryCourse } from '../../answers/courses.js';
import {
  excludedDriver,
  ARMED_FORCES_COURSE,
  hasClaims,
  hasClaimsSource,
  hasClaimsNote,
  INCIDENT_ROWS,
  INCIDENT_FIELDS,
  INCIDENT_NOTE,
} from './add-driver.js';
import { onPage } from './pages.js';

/** @import { CarrierRule } from '../../../types.js' */

/** @type {CarrierRule[]} */
export const driverRules = [
  // --- Add driver (AddDriver) ------------------------------------------------------------------
  ...onPage('AddDriver', [
    {
      concept: 'driver.name',
      q: '2898',
      field: 'DriverInput.FirstName',
      ask: 'Name',
      path: 'drivers[].first',
    },
    {
      concept: 'driver.name',
      q: '2899',
      source: 'derived',
      field: 'DriverInput.DriverMiddleInitial',
      ask: 'MIMiddle initial',
      optional: true,
      name: 'Driver middle initial',
      value: (r, a) => r.drivers[a.drivers ?? 0]?.middle?.[0] ?? null,
      ignore: true,
    },
    {
      concept: 'driver.name',
      q: '289A',
      field: 'DriverInput.LastName',
      ask: 'Driver Last Name',
      path: 'drivers[].last',
    },
    {
      concept: 'driver.dob',
      q: '28A7',
      field: 'DriverInput.DateOfBirth',
      ask: 'Date of Birth',
      path: 'drivers[].dob',
    },
    {
      concept: 'driver.license-state',
      q: '28AC',
      field: 'DriverInput.LicenseStateDup',
      ask: "Driver's License State",
      path: 'drivers[].licenseState',
    },
    // A blank CDL box on the intake is No (the maintainer, 2026-10-26: TNI's standard; cdlAnswer).
    {
      concept: 'driver.cdl',
      q: '28E6',
      tni: 'general.cdl-blank',
      field: 'DriverInput.HasCDL',
      ask: "Does this driver have a Commercial Driver's License (CDL)?",
      path: 'drivers[].cdl',
      name: 'Has a CDL (TNI: No when the intake leaves it blank)',
      kind: 'bool',
      source: (r, a) => (cdlStandard(r.drivers?.[a.drivers ?? 0]) ? 'standard' : 'intake'),
      value: (r, a) => cdlAnswer(r.drivers?.[a.drivers ?? 0]),
    },
    {
      concept: 'driver.license-number',
      q: '28B9',
      field: 'DriverInput.DriverLicenseNumber',
      ask: 'Driver’s License Number',
      path: 'drivers[].licenseNumber',
    },
    // FL (2026-10-07): with a CDL, the year it was issued, from the intake; "Year is unknown" is
    // the agent's when the intake has no year. Filling YearCDLIssuedUI causes Progressive to swap
    // it for DriverInput.YearCDLIssued (W49-05): alias both on one rule so verification follows it.
    {
      concept: 'driver.cdl-year',
      q: '295E',
      field: 'DriverInputNonShredded.YearCDLIssuedUI',
      fieldAliases: ['DriverInput.YearCDLIssued'],
      ask: [
        'Year CDL Issued',
        "What year was the Commercial Driver's License (CDL) originally issued?",
      ],
      path: 'drivers[].cdlYear',
    },
    {
      concept: 'driver.cdl-year',
      q: '2960',
      field: 'DriverInput.CDLYearUnknow',
      ask: 'Year is unknown',
      name: "CDL year unknown (the agent's)",
      ignore: true,
    },
    // OK (2026-10-07): a defensive driving course discount. TNI's standard: No; a course the
    // intake's description box mentions is the agent's. (299D: the id when it was first seen,
    // after the renumbering.) KY asks it about an Armed Forces course: the same No (TNI, 2026-10-26,
    // W44-32: "Military Stuff NO"; the agent confirmed the fill's No, held as reworded), also with a
    // course in the notes not said to be military (TNI, 2026-10-26: answer to PR question). Each
    // wording is its own rule, told by the question's text (ARMED_FORCES_COURSE).
    {
      concept: 'driver.defensive-course',
      q: '299D',
      tni: 'progressive.defensive-driver',
      source: 'standard',
      field: 'DriverInput.DefensiveDriverDiscount',
      unlessShown: ARMED_FORCES_COURSE,
      ask: 'Defensive Driver Discount',
      name: 'Defensive driver discount (standard: No)',
      kind: 'bool',
      value: (r) => (defensiveMention(r) ? null : false),
      note: (r) =>
        defensiveMention(r)
          ? `The intake's notes mention a defensive driving course ("${defensiveMention(r)}"): answer the discount yourself.`
          : null,
    },
    {
      concept: 'driver.defensive-course',
      q: '299D',
      tni: 'progressive.defensive-driver',
      source: 'standard',
      field: 'DriverInput.DefensiveDriverDiscount',
      whenShown: ARMED_FORCES_COURSE,
      ask: 'Has this driver completed an approved United States Armed Forces defensive driving course within the last 3 years?',
      name: 'Armed Forces defensive driving course (standard: No)',
      kind: 'bool',
      value: (r) => (militaryCourse(r) ? null : false),
      note: (r) =>
        militaryCourse(r)
          ? `The intake's notes mention a military defensive driving course ("${militaryCourse(r)}"): answer it yourself.`
          : null,
    },
    // No: the driver is listed on the intake to be covered. Yes for a driver the intake marks
    // excluded ("Excluded" in the license-number box; TNI 2026-10-20, excludedDriver), and for the
    // owner's row when the intake says the owner doesn't drive (TNI, 2026-10-26: answer to PR
    // question, R1): the first row (TNI, 2026-10-27: answer to PR question V4).
    {
      concept: 'driver.excluded',
      q: '28C1',
      source: 'derived',
      field: 'DriverInput.DriverExcludedInd',
      ask: 'Exclude this driver from the policy?',
      name: 'Exclude driver (No unless the intake marks them excluded)',
      kind: 'bool',
      value: excludedDriver,
    },
    // The claims box's Yes or No; neither: TNI's standard No unless the notes mention one (hasClaims, 2026-10-19).
    {
      concept: 'driver.claims',
      q: '28F5',
      tni: 'progressive.claims',
      source: hasClaimsSource,
      field: 'DriverInput.AnyAccidentsViolationsPastExpYears',
      label: '^has this driver had any accidents claims or violations in the past',
      path: 'claims.hasClaims',
      name: 'Accidents / claims / violations (standard: No unless the intake says otherwise)',
      kind: 'bool',
      value: hasClaims,
      note: hasClaimsNote,
    },
    // What its Yes opens, one row per incident: the date (DateOfIncidentDup while the row is new,
    // DateOfIncident once Progressive has taken a date) and the incident type. The client's facts:
    // the intake has only the claims box's text, never read into a date or a type (W48-04: they
    // were unfamiliar questions). A step per row, up to INCIDENT_ROWS; with No the rows aren't drawn.
    ...INCIDENT_FIELDS.flatMap(([q, field, ask, what]) =>
      Array.from(
        { length: INCIDENT_ROWS },
        /** @returns {CarrierRule} */ () => ({
          concept: 'driver.claims',
          q,
          source: 'fact',
          field,
          ask,
          each: true,
          name: `Incident ${what} (the agent's)`,
          note: INCIDENT_NOTE,
        }),
      ),
    ),
  ]),
];
