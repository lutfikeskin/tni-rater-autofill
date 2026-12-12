// @ts-check
import {
  owner,
  ownerDobNote as noOwnerDob,
  ownerDrives,
  ownerDrivesSaid,
  ownerDrivesSource,
  ownerDrivesWarn,
  ownerDailyOps,
  ownerDailyOpsSource,
  nonDrivingOwnerRow,
} from '../../answers/owner.js';
import { phoneNote } from '../../answers/contact.js';
import { streetLine, streetParts, unitParts, zip5, zipNote } from '../../shared/address.js';
import {
  companyName,
  companyStructure,
  companyStructureWarn,
  companyStructureNote,
} from '../../util.js';
import { streetNote, noUnit, unitNumberNote, unitTypeNote } from './address.js';
import { on, fact } from './questions.js';
import { BUSINESS_OWNER, VEHICLES } from './activation.js';

/** @import { CarrierRule } from '../../../types.js' */

// --- Business owner ----------------------------------------------------------------------------

// The owner's names come from owner() (their driver row when found, else the owner box), never
// from drivers[0]: the FL generic run put the first driver in the owner boxes. GEICO's name boxes
// take 20 characters; a lone middle initial in the owner box is left out of the first name.
export const MAX_NAME = 20;
const ownerFirst = (r) => owner(r).first?.replace(/\s+[A-Za-z]\.?$/, '') || null;
const ownerLast = (r) => owner(r).last || null;
export const nameNote = (name, what) =>
  !name
    ? `The intake has no ${what}: enter it yourself.`
    : name.length > MAX_NAME
      ? `The ${what} is longer than GEICO's ${MAX_NAME} characters: enter it yourself.`
      : null;
const ownerName = (r) =>
  [ownerFirst(r), ownerLast(r)].filter(Boolean).join(' ') || r.applicant.owner1 || null;
// The business name: the company's, else the owner's (a sole proprietor; a company box saying
// there is none, util.js companyName), as Progressive and AmWINS.
const businessName = (r) => companyName(r.applicant.name) || ownerName(r);
// The owner's own driver row, for their details (marital status; license state and CDL on the
// owner's form): the first row of the intake's driver list (TNI, 2026-10-27: answer to PR question
// V4, "The owner is always the first driver on the intake's driver list", Sr or Jr regardless:
// owner().driver, or, when the intake says the owner doesn't drive, answers/owner.js nonDrivingOwnerRow).
// TNI, 2026-10-26 (answer to PR question, T3): "GEICO's owner details (date of birth, marital status,
// license state, CDL) come from the matching driver row" (the date of birth through owner().dob).
// Each keeps the source its rule gives a driving owner's: the row's value, as derived; a blank CDL
// box is TNI's CDL standard No, as every driver's (V5, 2026-10-27: confirmed). null: the agent's.
// The owner doesn't drive by answers/owner.js ownerDrivesSaid: the box's No, unless the agent set the owner's
// row not excluded, which is the owner driving (the maintainer, 2026-10-28).
export const ownerDetails = (r) =>
  ownerDrivesSaid(r) === false ? nonDrivingOwnerRow(r) : owner(r).driver;
// An owner fact from their driver row: none with no driver rows (the agent's, never another
// driver's).
export const ownerRowNote = (what) => (r) =>
  ownerDetails(r)
    ? null
    : ownerDrivesSaid(r) === false
      ? `The intake says the owner doesn't drive and lists no drivers, so their ${what} isn't known: answer it yourself.`
      : `The intake lists no drivers, so the owner's ${what} isn't known: answer it yourself.`;
export const DATE = /^\d{2}\/\d{2}\/\d{4}$/;
// The owner's date of birth (owner().dob: the first driver row's, whatever its name: TNI,
// 2026-10-27, answer to PR question V4; before, the row the owner's name matched, never another
// driver's: TNI, 2026-10-20), as on Progressive and AmWINS, with their note when there is none. With
// no driver rows and a blank owner box, their note would quote the name as "".
const noOwnerName = (r) => !String(r.applicant.owner1 ?? '').trim();
const ownerDobNote = (r) =>
  !owner(r).dob && !owner(r).dobDriver && ownerDrivesSaid(r) !== false && noOwnerName(r)
    ? 'The intake has no owner name, so no driver row gives their date of birth: enter it yourself.'
    : noOwnerDob(r);

// Ownership type from the company name, by the rule Progressive's business structure and AmWINS'
// entity type share (util.js companyStructure, TNI 2026-10-20): the last word LLC, or Inc / Corp /
// Company; LLC inside the name with a warning; no company (none, or a box saying so) a sole
// proprietor, when the intake names the owner. Any other name (or none at all) is the agent's;
// Partnership and Trust are never guessed.
const OWNERSHIP = {
  llc: 'Limited Liability Company',
  corp: 'Corporation/Other',
  sole: 'Individual/Sole Proprietorship',
};
const ownershipType = (r) => {
  const { structure } = companyStructure(r.applicant.name);
  return structure === 'sole' && !String(r.applicant.owner1 ?? '').trim()
    ? null
    : (OWNERSHIP[structure] ?? null);
};
const ownershipNote = (r) =>
  ownershipType(r) != null
    ? null
    : companyName(r.applicant.name)
      ? companyStructureNote(r.applicant.name)
      : 'The intake has no company or owner name: answer it yourself.';
const ownershipWarn = (r) => companyStructureWarn(r.applicant.name);
// Shown on Business & Owner Info, and again with the owner's Social Security number (OWNER_CHECK).
/** @type {CarrierRule[]} */
export const OWNER_IDENTITY = [
  {
    concept: 'business.name',
    field: 'GiveBusinessName',
    ask: "What is the customer's business name?",
    path: 'applicant.name',
    name: 'Business name (company, else the owner)',
    source: 'derived',
    value: businessName,
  },
  {
    concept: 'owner.name',
    field: 'GiveFirstName',
    ask: 'Business Owner First Name',
    name: 'Owner first name',
    source: 'derived',
    value: ownerFirst,
    note: (r) =>
      ownerFirst(r)?.length > MAX_NAME ? nameNote(ownerFirst(r), "owner's first name") : null,
  },
  {
    concept: 'owner.name',
    field: 'GiveLastName',
    ask: 'Business Owner Last Name',
    name: 'Owner last name',
    source: 'derived',
    value: ownerLast,
    note: (r) =>
      ownerLast(r)?.length > MAX_NAME ? nameNote(ownerLast(r), "owner's last name") : null,
  },
  {
    concept: 'owner.dob',
    field: 'GiveDateOfBirth',
    ask: 'Date of Birth',
    name: 'Owner date of birth',
    kind: 'date',
    source: 'derived',
    clientFact: true,
    value: (r) => owner(r).dob,
    note: ownerDobNote,
  },
  {
    concept: 'business.address',
    field: 'GiveStreet',
    path: 'garaging.street',
    name: "Business street (GEICO's suggestion for the intake's address)",
    kind: 'address-suggest',
    source: 'derived',
    value: (r) => streetLine(r),
    fallback: (r) => streetParts(r).street,
    checkNumber: true,
    note: streetNote,
  },
  {
    concept: 'business.address',
    field: 'GiveUnitNumber',
    ask: 'Unit Number',
    path: 'garaging.unit',
    name: 'Business unit number',
    source: 'derived',
    value: (r) => unitParts(r).number,
    ignore: noUnit,
    note: unitNumberNote,
  },
  {
    concept: 'business.address',
    field: 'GiveUnitType',
    ask: 'Unit Type',
    path: 'garaging.unit',
    name: 'Business unit type',
    kind: 'choice',
    source: 'derived',
    value: (r) => unitParts(r).type,
    ignore: noUnit,
    note: unitTypeNote,
  },
  {
    concept: 'business.address',
    field: 'GiveZip',
    ask: '5-Digit ZIP Code',
    path: 'garaging.zip',
    name: 'Business ZIP',
    source: 'derived',
    value: zip5,
    note: zipNote,
  },
  // GEICO lists the cities it knows for the ZIP and picks one; a city it doesn't list leaves GEICO's,
  // with a check naming the intake's (`keepUnlisted`; TNI, 2026-10-21, W43-35: GA listed one city and
  // OTHER, and the agent kept GEICO's).
  {
    concept: 'business.address',
    field: 'GiveCity',
    ask: 'City',
    path: 'garaging.city',
    name: 'Business city',
    kind: 'choice',
    keepUnlisted: true,
  },
  // W49-18: when GEICO's City list falls back to OTHER and reveals "If other, please enter the city name", fill it from the intake.
  {
    concept: 'business.address',
    field: 'GiveOtherCity',
    ask: 'If other, please enter the city name',
    path: 'garaging.city',
    name: 'Business city (other)',
  },
];

/** @type {CarrierRule[]} */
export const ownerRules = [
  // --- Business & Owner Info -----------------------------------------------------------------
  ...on(BUSINESS_OWNER, {}, [
    ...OWNER_IDENTITY,
    // Prefilled by GEICO; never the application date or the prior policy's expiration.
    {
      concept: 'quote.effective-date',
      field: 'GiveEffectiveDate',
      name: 'Coverage start date (as GEICO has it)',
      ignore: true,
      emptyNote:
        "GEICO left the coverage start date empty, and it isn't on the intake: pick it yourself.",
    },
    {
      concept: 'owner.marital-status',
      field: 'GiveMaritalStatus',
      ask: 'Marital Status',
      name: 'Owner marital status',
      kind: 'choice',
      source: 'derived',
      clientFact: true,
      value: (r) => ownerDetails(r)?.maritalStatus ?? null,
      note: ownerRowNote('marital status'),
    },
    {
      concept: 'business.contact',
      field: 'GivePhoneNumber',
      ask: "Please confirm the owner's phone number",
      path: 'applicant.phone',
      name: "Owner phone (the intake's phone)",
      note: phoneNote,
    },
    {
      concept: 'business.contact',
      field: 'GiveBusinessPhoneNumber',
      ask: 'Please confirm the business phone number',
      path: 'applicant.phone',
      name: 'Business phone',
      note: phoneNote,
    },
    {
      concept: 'business.contact',
      field: 'GiveEmail',
      ask: "What's the customer's email address?",
      path: 'applicant.email',
      name: 'Customer email',
    },
    {
      concept: 'business.structure',
      field: 'GiveBusinessOwnershipType',
      ask: 'Business ownership type:',
      name: 'Business ownership type (from the company name)',
      kind: 'choice',
      source: 'derived',
      clientFact: true,
      value: ownershipType,
      note: ownershipNote,
      warn: ownershipWarn,
    },
    // The intake's answer; a blank box is TNI's standard Yes, and an owner whose driver row the
    // intake marks excluded is not a driver, No (TNI, 2026-10-26, W44-25: answers/owner.js ownerDrives).
    // The owner's row is the first (TNI, 2026-10-27: answer to PR question V4), so a later row with
    // the owner's name, marked or not, changes nothing: V4 replaces the 2026-10-26 answer that left
    // the owner's name on several rows, only some excluded, to the agent.
    {
      concept: 'owner.drives',
      tni: 'general.owner-drives',
      field: 'GiveOwnerActiveDriverStatusYesNo',
      ask: 'Is the owner a driver on the policy?',
      path: 'applicant.ownerDrives',
      name: 'Owner is a driver (TNI: Yes when the intake leaves it blank, unless excluded)',
      kind: 'bool',
      source: ownerDrivesSource,
      value: ownerDrives,
      warn: ownerDrivesWarn,
    },
    // Yes when the owner drives and isn't excluded; No otherwise (TNI, 2026-10-27).
    {
      concept: 'owner.daily-ops',
      tni: 'general.owner-daily-ops',
      field: 'GiveOwnerInvolvedInDailyOperationsYesNo',
      ask: 'Is the owner involved in the daily operations of the business?',
      name: 'Owner involved in daily operations (Yes when the owner drives)',
      kind: 'bool',
      source: ownerDailyOpsSource,
      value: ownerDailyOps,
      warn: ownerDrivesWarn,
    },
  ]),
  // Never filled, wherever GEICO asks it (and never logged: typed values never are).
  fact('owner.ssn', 'GiveSocialSecurityNumber', 'Owner Social Security number (never filled)', {
    steps: [BUSINESS_OWNER, VEHICLES],
    ask: 'Business Owner Social Security Number',
    note: "The owner's Social Security number is never filled: enter it yourself only if the client gave it.",
  }),
];
