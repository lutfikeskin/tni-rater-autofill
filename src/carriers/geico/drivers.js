// @ts-check
import {
  owner,
  ownerIsDriver,
  ownerDrives,
  ownerDrivesSource,
  ownerDrivesWarn,
  driverExcluded,
  ownerExcluded,
  ownerRow,
} from '../../answers/owner.js';
import { militaryCourse } from '../../answers/courses.js';
import { phoneNote } from '../../answers/contact.js';
import { cdlStandard, cdlAnswer } from '../../normalize.js';
import { which } from './filings.js';
import { ADD_DRIVER_FORM, OWNER_DRIVER_FORM, DRIVERS } from './activation.js';
import { MAX_NAME, nameNote, ownerDetails, ownerRowNote } from './account.js';
import { on, quote, notesLine } from './questions.js';

/** @import { CarrierRule, ClientRecord } from '../../../types.js' */

// --- Drivers -----------------------------------------------------------------------------------

const driverOf = (r, a) => r.drivers?.[a.drivers ?? 0] ?? null;
// The intake driver GEICO lists itself: the owner who drives (answers/owner.js ownerDrives: a blank box is
// TNI's Yes, W44-25), their driver row the first on the intake (owner().driver; TNI, 2026-10-27:
// answer to PR question V4) (GEICO adds them on Business & Owner Info). -1 for none.
export const listedDriver = (r) =>
  r?.applicant && ownerDrives(r) === true && owner(r).driver
    ? r.drivers.indexOf(owner(r).driver)
    : -1;
// Add Driver by itself only when GEICO's own driver rows are known: the owner doesn't drive (the
// intake's No, or their row marked excluded), or drives and is one of the intake's drivers. A blank
// "owner drives" box counts as Yes here too (TNI, 2026-10-26, W44-25; W44-01: an OH quote printed
// with one of the intake's two drivers, the box blank). The owner's row is the first, whatever its
// name (TNI, 2026-10-27: answer to PR question V4), so with any driver row GEICO's are known: GEICO
// lists the first and the fill adds the others, or, the owner not driving, the fill adds every row
// but the owner's (omittedDriver, below). This replaces the owner's row by name, which left adding
// the drivers to the agent for an owner no row's name matched, for the owner's name on several rows
// with only some excluded (the 2026-10-26 answer), and, with the intake's No, for a Sr and a Jr
// neither exactly the owner's full name (T2). No driver rows: nothing to add.
export const driversKnown = (r) => ownerDrives(r) === false || listedDriver(r) >= 0;
// The intake driver GEICO's quote leaves out: the owner's row (the first: TNI, 2026-10-27, answer to
// PR question V4) when the owner doesn't drive and the row is excluded (answers/owner.js ownerExcluded):
// - the intake's No (TNI, 2026-10-26: answer to PR question, T1: GEICO "does not add the owner's row
//   at all; only the other intake drivers are added"), unless the agent set the row's Excluded driver
//   to No, which makes the owner a driver GEICO lists (answers/owner.js ownerDrivesSaid). Before, R1 had it
//   added with the other drivers and the excluded-driver warning, but GEICO asks nothing about
//   excluding a driver, so it was on the quote as one;
// - the row marked "Excluded" with the box blank or Yes (TNI, 2026-10-27: answer to PR question V3:
//   "GEICO leaves that row out too, as T1", since an excluded owner doesn't drive, R1). Before, it was
//   added with the warning (the 2026-10-20 rule, which still holds for any other excluded driver:
//   excludedWarn).
// The fill never clicks "+" for it (addUnit), nor fills an Add Driver form for it (ownerOmittedNote);
// the panel never picks it for a form (sidepanel pickUnitForm) and GEICO's driver list is complete
// without it (src/units.js unitToAdd). With no other driver, a "needs you" item holds Continue
// (noOtherDriver, V1). -1 for none.
/** @param {ClientRecord} r @returns {number} */
export const omittedDriver = (r) =>
  r?.applicant && ownerExcluded(r) ? r.drivers.indexOf(ownerRow(r)) : -1;
// The owner GEICO's quote leaves out is the intake's only driver: no driver is added. TNI, 2026-10-27
// (answer to PR question V1): the agent's, with a "needs you" item that holds Continue (the action
// noOtherDriver).
export const noOtherDriver = (r) => omittedDriver(r) >= 0 && r.drivers.length === 1;
// What the driver list says of an intake driver it doesn't have that no helper adds (the panel,
// src/units.js unitMissing; W44-01, OH 2026-10-26: "owner drives" blank, the quote printed with the
// owner alone and the panel silent). With a blank box TNI's Yes (W44-25) and the owner's row the first
// (V4), GEICO's own driver rows are known whenever the intake has a driver (driversKnown), so the
// extension adds the driver once the panel has them picked (the picker stays where it was until a form
// is read on this page). The owner's row GEICO's quote leaves out (omittedDriver) is never named: it is
// no unit of the list (src/units.js unitToAdd).
export const driverMissing = (r, list, i) => {
  const d = r.drivers?.[i];
  const who = [d?.first, d?.last].filter(Boolean).join(' ') || `Driver ${i + 1}`;
  return `${who} (driver ${i + 1} of the intake) isn't on GEICO's driver list: pick them in the panel and Fill again, or add them with "+" yourself.`;
};
// An Add Driver form while the panel's driver is the owner, whom GEICO already lists as a driver
// (Business & Owner Info: the owner drives): filling it would add the owner twice. The panel's
// picker starts on the first driver, the owner.
const ownerListedNote = (r, a) =>
  ownerDrives(r) && !!owner(r).driver && owner(r).driver === driverOf(r, a)
    ? "The panel's driver is the owner, whom GEICO already lists: pick the driver this form is for in the panel, then Fill again."
    : null;
// The same while the panel's driver is the owner's row GEICO's quote leaves out (omittedDriver: T1, V3).
const ownerOmittedNote = (r, a) =>
  !!driverOf(r, a) && (a.drivers ?? 0) === omittedDriver(r)
    ? "The panel's driver is the owner, who doesn't drive (the intake), and GEICO's quote leaves them out (TNI): pick the driver this form is for in the panel, then Fill again."
    : null;
const driverNote = (more) => (r, a) =>
  ownerListedNote(r, a) ?? ownerOmittedNote(r, a) ?? (more ? more(r, a) : null);
// "What is their relationship to the business?": Owner for a driver who is one of the intake's
// owners; any other driver is TNI's standard Employee (2026-10-21). The owner's row is the first
// (TNI, 2026-10-27: answer to PR question V4); a later row is an employee, even with the owner's name
// (a Jr). A row the owner box's second name matches (owner2, a co-owner) is still Owner, by name.
export const isOwner = (r, d) => !!d && (d === ownerRow(r) || ownerIsDriver(r.applicant.owner2, d));
const relationship = (r, a) =>
  !driverOf(r, a) ? null : isOwner(r, driverOf(r, a)) ? 'Owner' : 'Employee';
const relationshipSource = (r, a) =>
  driverOf(r, a) && !isOwner(r, driverOf(r, a)) ? 'standard' : 'derived';
const relationshipNote = (r, a) =>
  relationship(r, a) ? null : 'The intake has no driver for this form: answer it yourself.';
// SR-22: the intake's one answer for the business. No is No for every driver; Yes only when GEICO
// lists one driver: on the owner's form, the owner matched to the intake's only driver; on Add
// Driver, the intake's only driver when the owner doesn't drive (since V4 that row is the owner's,
// left out, unless the agent set its Excluded driver to No). Otherwise (several drivers, or the
// owner listed besides the intake's driver) which one needs it isn't on the intake. Blank is TNI's
// No for every driver (W43-34, 2026-10-21), unless the intake's filings or notes name an SR-22, an
// FR-44 or financial responsibility: then the agent's, quoted.
const onlyDriver = (r) => ((r.drivers?.length ?? 0) === 1 ? r.drivers[0] : null);
const SR22 = /\bsr[\s-]?22\b|\bfr[\s-]?44\b|\bfinancial\s+responsibility\b/i;
const sr22Mention = (r) =>
  SR22.test(which(r)) ? which(r).trim().slice(0, 80) : notesLine(SR22)(r);
const sr22 = (yes) => (r) =>
  r.operations.needSr22 === false
    ? false
    : r.operations.needSr22 === true
      ? yes(r)
        ? true
        : null
      : sr22Mention(r)
        ? null
        : false;
const sr22Source = (r) =>
  typeof r.operations.needSr22 === 'boolean' ? 'derived' : sr22Mention(r) ? 'fact' : 'standard';
const sr22Owner = sr22((r) => !!onlyDriver(r) && owner(r).driver === onlyDriver(r));
const sr22Driver = sr22((r) => !!onlyDriver(r) && ownerDrives(r) === false);
const sr22Note = (value) => (r) =>
  r.operations.needSr22 == null
    ? sr22Mention(r)
      ? `The intake doesn't answer the SR-22 question but mentions ${quote(sr22Mention(r), 80)}: answer it for this driver yourself.`
      : null
    : r.operations.needSr22 !== true || value(r) != null
      ? null
      : (r.drivers?.length ?? 0) > 1
        ? `The intake says an SR-22 is needed but not for which of the ${r.drivers.length} drivers: answer it for this driver yourself.`
        : "The intake says an SR-22 is needed but not for which of the drivers GEICO lists (the owner and the intake's driver): answer it for this driver yourself.";
// A driver to be excluded (answers/owner.js driverExcluded): GEICO asks nothing about it, so the form is
// filled with a warning (TNI, 2026-10-20). The owner's row the quote leaves out (the intake's No, or
// the owner's row marked Excluded: omittedDriver, T1 and V3; before, R1 and the 2026-10-20 rule
// warned it here) isn't added at all: its form carries ownerOmittedNote instead.
const excludedWarn = (r, a) => {
  const d = driverOf(r, a);
  if (!d || (a.drivers ?? 0) === omittedDriver(r)) return null;
  return driverExcluded(r, d)
    ? 'The intake marks this driver to be excluded, and GEICO asks nothing about it here: handle the exclusion yourself.'
    : null;
};

// KY's "Has [client] / this driver completed a defensive driving course provided by the United
// States Armed Forces in the last 5 years?" (Drivers & Incidents, the owner's form and Add Driver):
// TNI's No, as Progressive's KY wording (TNI, 2026-10-26, W44-32: "Military Stuff NO"; extended to
// GEICO 2026-12-03, W50-02); a military course the intake's notes mention is the agent's.
// GEICO asks a voluntary defensive driver course under the same field (KY too): TNI hasn't answered
// that one, so only the Armed Forces wording is answered (`labelHas`); the other is the agent's.
const armedForcesCourse = (r) => (militaryCourse(r) ? null : false);
const ARMED_FORCES = () => ['Armed Forces'];
const NOT_ARMED_FORCES =
  "GEICO asks here about a defensive driving course that isn't an Armed Forces one: answer it yourself.";
const armedForcesNote = (r) =>
  militaryCourse(r)
    ? `The intake's notes mention a military defensive driving course (${quote(militaryCourse(r), 80)}): answer it yourself.`
    : null;

/** @type {CarrierRule[]} */
export const driverRules = [
  // --- Drivers & Incidents -------------------------------------------------------------------
  // The driver GEICO adds for an owner who drives (named after the owner): the owner's answers,
  // from their driver row, never the panel's active driver.
  ...on(DRIVERS, { unlessShown: OWNER_DRIVER_FORM }, [
    {
      concept: 'driver.license-state',
      field: 'GiveDriverLicenseState',
      q: 'GiveDriverLicenseState.owner',
      name: "Owner's license state",
      kind: 'state',
      source: 'derived',
      value: (r) => ownerDetails(r)?.licenseState ?? null,
      note: ownerRowNote('license state'),
    },
    {
      concept: 'driver.sr22',
      field: 'GiveCertificateOfFinancialResponsibilityDriverYesNo',
      ask: 'We just need a little more info about this driver. Do they need a Certificate of Financial Responsibility or SR-22?',
      path: 'operations.needSr22',
      tni: 'geico.sr22',
      name: 'SR-22 (the owner; TNI: No unless the intake says otherwise)',
      kind: 'bool',
      source: sr22Source,
      value: sr22Owner,
      note: sr22Note(sr22Owner),
    },
    // A blank CDL box on the intake is No (the maintainer, 2026-10-26: TNI's standard; cdlAnswer).
    {
      concept: 'driver.cdl',
      field: 'CommercialDriverLicense',
      q: 'CommercialDriverLicense.owner',
      ask: 'Does this driver have a CDL?',
      tni: 'general.cdl-blank',
      name: 'Owner has a CDL (TNI: No when the intake leaves it blank)',
      kind: 'bool',
      source: (r) => (cdlStandard(ownerDetails(r)) ? 'standard' : 'derived'),
      value: (r) => cdlAnswer(ownerDetails(r)),
      note: ownerRowNote('CDL answer'),
    },
    // W49-16: GEICO also asks "Is the owner a driver on the policy?" on the owner's row of
    // Drivers & Incidents (where GiveDriverRelationshipToBusiness is absent), preserving W46-02.
    {
      concept: 'owner.drives',
      tni: 'general.owner-drives',
      field: 'GiveOwnerActiveDriverStatusYesNo',
      q: 'GiveOwnerActiveDriverStatusYesNo.owner',
      ask: 'Is the owner a driver on the policy?',
      path: 'applicant.ownerDrives',
      name: "Owner is a driver (owner's form; TNI: Yes when the intake leaves it blank, unless excluded)",
      kind: 'bool',
      source: ownerDrivesSource,
      value: ownerDrives,
      warn: ownerDrivesWarn,
    },
    {
      concept: 'driver.defensive-course',
      field: 'YesNoDefensiveDriverCourse',
      q: 'YesNoDefensiveDriverCourse.owner',
      tni: 'geico.armed-forces-course',
      name: "Armed Forces defensive driving course (owner's form; TNI: No unless the notes say military)",
      kind: 'bool',
      source: 'standard',
      value: armedForcesCourse,
      note: armedForcesNote,
      labelHas: ARMED_FORCES,
      labelNote: NOT_ARMED_FORCES,
    },
  ]),
  // Add Driver: the panel's active driver.
  ...on(DRIVERS, { whenShown: ADD_DRIVER_FORM }, [
    {
      concept: 'driver.name',
      field: 'GiveFirstName',
      ask: 'First Name',
      path: 'drivers[].first',
      name: 'Driver first name',
      note: driverNote((r, a) =>
        driverOf(r, a)?.first?.length > MAX_NAME
          ? nameNote(driverOf(r, a).first, "driver's first name")
          : null,
      ),
      warn: excludedWarn,
    },
    {
      concept: 'driver.name',
      field: 'GiveLastName',
      ask: 'Last Name',
      path: 'drivers[].last',
      name: 'Driver last name',
      note: driverNote((r, a) =>
        driverOf(r, a)?.last?.length > MAX_NAME
          ? nameNote(driverOf(r, a).last, "driver's last name")
          : null,
      ),
    },
    // GEICO is the first carrier mapped with a suffix box.
    {
      concept: 'driver.name',
      field: 'GiveDriverSuffix',
      ask: 'Suffix',
      path: 'drivers[].suffix',
      name: 'Driver suffix',
      kind: 'choice',
      optional: true,
      note: driverNote(),
    },
    {
      concept: 'driver.dob',
      field: 'GiveDateOfBirth',
      ask: 'Date of Birth',
      path: 'drivers[].dob',
      name: 'Driver date of birth',
      kind: 'date',
      note: driverNote(),
    },
    {
      concept: 'driver.license-state',
      field: 'GiveDriverLicenseState',
      ask: "Driver's License State",
      path: 'drivers[].licenseState',
      name: 'Driver license state',
      kind: 'state',
      note: driverNote(),
    },
    {
      concept: 'driver.relationship',
      field: 'GiveDriverRelationshipToBusiness',
      ask: 'What is their relationship to the business?',
      tni: 'geico.relationship',
      name: "Driver's relationship to the business (Owner, else Employee)",
      kind: 'choice',
      source: relationshipSource,
      clientFact: true,
      value: relationship,
      note: driverNote(relationshipNote),
    },
    {
      concept: 'driver.cdl',
      field: 'CommercialDriverLicense',
      ask: 'Does this driver have a CDL?',
      path: 'drivers[].cdl',
      tni: 'general.cdl-blank',
      name: 'Driver has a CDL (TNI: No when the intake leaves it blank)',
      kind: 'bool',
      source: (r, a) => (cdlStandard(driverOf(r, a)) ? 'standard' : 'intake'),
      value: (r, a) => cdlAnswer(driverOf(r, a)),
      note: driverNote(),
    },
    // Hidden on the captured Add Driver form.
    {
      concept: 'driver.sr22',
      field: 'GiveCertificateOfFinancialResponsibilityDriverYesNo',
      path: 'operations.needSr22',
      tni: 'geico.sr22',
      name: 'SR-22 (this driver; TNI: No unless the intake says otherwise)',
      kind: 'bool',
      source: sr22Source,
      value: sr22Driver,
      note: driverNote(sr22Note(sr22Driver)),
    },
    // Asked again on Add Driver for a driver who is the business's owner, with the owner's mobile
    // phone (PA live run, 2026-10-21, W43-29: both unfamiliar, the first answered by the AI
    // assistant from the intake): the owner-drives answer of Business & Owner Info (a blank box
    // TNI's Yes, W44-25) and the intake's phone. Open (W43-26): on that run GEICO redrew this
    // question as Yes after Save and Continue; the answer here is the same one the agent approved
    // there.
    {
      concept: 'owner.drives',
      tni: 'general.owner-drives',
      field: 'GiveOwnerActiveDriverStatusYesNo',
      q: 'GiveOwnerActiveDriverStatusYesNo.driver',
      ask: 'Is the owner a driver on the policy?',
      path: 'applicant.ownerDrives',
      name: 'Owner is a driver (Add Driver; TNI: Yes when the intake leaves it blank, unless excluded)',
      kind: 'bool',
      source: ownerDrivesSource,
      value: ownerDrives,
      warn: ownerDrivesWarn,
      note: driverNote(),
    },
    {
      concept: 'business.contact',
      field: 'GiveMobilePhoneNumber',
      ask: "Owner's Mobile Phone Number",
      path: 'applicant.phone',
      name: "Owner's mobile phone (the intake's phone)",
      note: driverNote(phoneNote),
    },
    {
      concept: 'driver.defensive-course',
      field: 'YesNoDefensiveDriverCourse',
      q: 'YesNoDefensiveDriverCourse.driver',
      ask: 'Has this driver completed a defensive driving course provided by the United States Armed Forces in the last 5 years?',
      tni: 'geico.armed-forces-course',
      name: 'Armed Forces defensive driving course (Add Driver; TNI: No unless the notes say military)',
      kind: 'bool',
      source: 'standard',
      value: armedForcesCourse,
      note: armedForcesNote,
      labelHas: ARMED_FORCES,
      labelNote: NOT_ARMED_FORCES,
    },
  ]),
];
