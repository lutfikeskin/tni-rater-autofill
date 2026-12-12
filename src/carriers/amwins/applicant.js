// @ts-check
import { streetWithUnit, zipValue } from '../../shared/address.js';
import {
  companyName,
  companyStructure,
  companyStructureWarn,
  companyStructureNote,
} from '../../util.js';
import { owner, ownerDobNote } from '../../answers/owner.js';
import { dataId } from './rows.js';
import { standardNo } from './standard-no.js';
import { digits, isFreight, freightNote } from './business.js';

/** @import { CarrierRule } from '../../../types.js' */

const businessPhone = (r) => digits(r.applicant.phone);

// Entity type from the company name, as on Progressive (22D; util.js companyStructure): the last
// word decides LLC or a corporation, no company is a sole proprietor, LLC inside the name is filled
// with a warning, and a name with none of them is the agent's. Partnerships are never guessed.
const ENTITY_TYPES = { llc: 'LLC', corp: 'CORPORATION', sole: 'SOLE PROPRIETOR' };
const entityType = (r) => ENTITY_TYPES[companyStructure(r.applicant.name).structure] ?? null;
const entityTypeNote = (r) => companyStructureNote(r.applicant.name);
const entityTypeWarn = (r) => companyStructureWarn(r.applicant.name);

// Facts the intake doesn't supply are the agent's (plan.js: `source: 'fact'` is never filled).
// `clientFact` marks a client fact the intake may answer: when it doesn't, the agent's too (the AI
// assistant leaves it).
// Owner's full name from their driver row when it carries the owner box's name (progressive.js
// owner `named`: the owner box sometimes has only the first name); a lone middle initial is left out.
// A first row with another name is still the owner's row (TNI, 2026-10-27: answer to PR question V4)
// but gives no name: the owner box's.
const ownerFull = (r) => {
  const o = owner(r);
  const first = o.named?.first ? o.named.first.replace(/\s+[A-Za-z]\.?$/, '') : o.first;
  const name = [first, o.last].filter(Boolean).join(' ');
  return name || r.applicant.owner1 || null;
};

// Years in business: the intake's years in business, else its years under own authority; neither
// is TNI's standard 0, a new venture established this year (2026-10-09). The Intake step warns
// (years-in-business.default), and Luna points out a claims-box line saying how long it has run.
// Years the notes state, with none on the form, are the intake's years in business (normalize.js, W44-09),
// also over years under own authority (TNI, 2026-10-26: answer to PR question).
// A range in the notes whose ends differ ("2-3 years in business") is the agent's, neither New
// Venture nor the authority years (TNI, 2026-10-27: answer to PR question V7). So is any other
// statement of it the reader doesn't take ("a few years", "almost 3 years", figures that disagree):
// TNI, 2026-10-27: round-6 answer 4.
const businessYears = (r) => r.applicant.yearsInBusiness ?? r.applicant.yearsExperience ?? null;
const yearsRange = (r) =>
  r.applicant.yearsInBusiness == null && r.applicant.yearsInBusinessRange === true;
const yearsUnread = (r) =>
  r.applicant.yearsInBusiness == null && r.applicant.yearsInBusinessUnread === true;
const yearsInBusiness = (r) => {
  const n = businessYears(r) ?? 0;
  return n < 1 ? 'New Venture' : n >= 5 ? '5+' : String(n);
};
const yearsSource = (r) =>
  yearsRange(r) || yearsUnread(r) || businessYears(r) != null ? 'derived' : 'standard';
const yearsNote = (r) =>
  yearsRange(r)
    ? 'The notes give years in business as a range: answer it yourself.'
    : yearsUnread(r)
      ? 'The notes say how long the business has run, but not as one number of years: answer it yourself.'
      : null;
// Year established: the intake's, else this year (TNI's standard, as on the recorded quotes).
const yearEstablished = (r) => r.applicant.yearEstablished ?? new Date().getFullYear();
const establishedSource = (r) => (r.applicant.yearEstablished == null ? 'standard' : 'derived');
const classSearch = (r) => (isFreight(r) ? '484122' : null);
// AmWINS lists several results for 484122: the one TNI picks, in full.
const CLASS_484122 = '484122 - General freight trucking, long-distance, less-than-truckload (LTL)';
const classChoice = (r) => (isFreight(r) ? CLASS_484122 : null);
const operationsDescription = (r) =>
  isFreight(r) ? 'Trucking for Hire - Other for hire trucking' : null;
// What the boxes left as the page has them are about (src/concepts.js): the agency's, unless named here.
const LEFT_AS_IS = {
  '#effectiveDate': 'quote.effective-date',
  '#expirationDate': 'quote.effective-date',
  '#dba': 'business.dba',
  '#inspectionContactEmail': 'business.contact',
  '#inspectionContactMobilePhone': 'business.contact',
};

/** @type {CarrierRule[]} */
export const applicantRules = [
  // --- Insured Info --------------------------------------------------------------------------
  // The agency's own details, effective dates and the inspection contact's mobile phone are left
  // as the page has them.
  // Agency Information (#agnecyName, #contactName, #phone, #email are the agency's), website,
  // DBA and policy dates stay as the page has them.
  ...[
    '#agnecyName',
    '#contactName',
    '#phone',
    '#email',
    '#website',
    '#effectiveDate',
    '#expirationDate',
    '#dba',
    '#inspectionContactMobilePhone',
  ].map(
    /** @returns {CarrierRule} */ (selector) => ({
      concept: LEFT_AS_IS[selector] ?? 'quote.agency',
      selector,
      name: `Left as the page has it (${selector.slice(1)})`,
      ignore: true,
    }),
  ),
  // Contact Information: the client's name, office phone and email; single contact stays Yes.
  // The email is the intake's (TNI, 2026-11-19: agents typed the intake's on 10 of 35 quotes);
  // with none on the intake the box is the agent's.
  {
    concept: 'business.contact',
    selector: '#inspectionContactName',
    name: 'Contact name (the owner)',
    source: 'derived',
    value: ownerFull,
  },
  {
    concept: 'business.contact',
    selector: '#inspectionContactOfficePhone',
    name: 'Contact phone',
    source: 'derived',
    value: businessPhone,
  },
  {
    concept: 'business.contact',
    selector: '#inspectionContactEmail',
    name: 'Contact email',
    path: 'applicant.email',
  },
  {
    concept: 'business.name',
    selector: '#name',
    name: 'Named insured (company, else the owner)',
    source: 'derived',
    value: (r) => companyName(r.applicant.name) || ownerFull(r),
  },
  {
    concept: 'owner.name',
    selector: '#ownerName',
    name: 'Owner full name',
    source: 'derived',
    value: ownerFull,
  },
  {
    concept: 'owner.dob',
    selector: '#ownerDob',
    name: 'Owner date of birth',
    kind: 'date',
    source: 'derived',
    clientFact: true,
    value: (r) => owner(r).dob,
    note: ownerDobNote,
  },
  {
    concept: 'business.address',
    selector: '#mailingAddress',
    name: 'Mailing street',
    path: 'garaging.street',
    source: 'derived',
    value: streetWithUnit,
  },
  { concept: 'business.address', selector: '#mailingCity', path: 'garaging.city' },
  // The list has no blank entry: it starts on Alabama, which isn't an answer.
  { concept: 'business.address', selector: '#mailingState', path: 'garaging.state', replace: true },
  {
    concept: 'business.address',
    selector: '#mailingZip',
    path: 'garaging.zip',
    source: 'derived',
    value: zipValue,
  },
  {
    concept: 'business.contact',
    selector: '#businessPhone',
    name: 'Business phone',
    source: 'derived',
    value: businessPhone,
  },
  {
    concept: 'business.structure',
    selector: '#entityType',
    name: 'Entity type (from the company name)',
    kind: 'choice',
    source: 'derived',
    clientFact: true,
    value: entityType,
    note: entityTypeNote,
    warn: entityTypeWarn,
  },
  {
    concept: 'business.years',
    selector: '#yrsInBusiness',
    tni: 'amwins.years',
    name: 'Years in business (standard when blank: New Venture)',
    kind: 'choice',
    source: yearsSource,
    value: yearsInBusiness,
    note: yearsNote,
  },
  {
    concept: 'business.years',
    selector: '#yearBusinessEstablished',
    tni: 'amwins.years',
    name: 'Year established (standard when blank: this year)',
    kind: 'int',
    source: establishedSource,
    value: yearEstablished,
  },
  standardNo('business.nonprofit', 'amwins.retail-nonprofit', 'Non-profit', '^is non profit$'),
  {
    concept: 'business.contact',
    tni: 'amwins.contact',
    name: 'Single contact (standard: Yes)',
    label: '^is single contact$',
    kind: 'bool',
    source: 'standard',
    value: () => true,
  },
  {
    concept: 'business.address',
    tni: 'amwins.named-insured',
    name: 'Garage address same as mailing (standard)',
    label: '^same as mailing address',
    kind: 'bool',
    source: 'standard',
    value: () => true,
  },
  // The box doesn't copy the address over: the garage boxes are filled too.
  {
    concept: 'vehicle.garaging',
    selector: dataId('address', '#garagePanel'),
    name: 'Garage street',
    path: 'garaging.street',
    source: 'derived',
    value: streetWithUnit,
  },
  {
    concept: 'vehicle.garaging',
    selector: dataId('city', '#garagePanel'),
    name: 'Garage city',
    path: 'garaging.city',
  },
  {
    concept: 'vehicle.garaging',
    selector: dataId('state', '#garagePanel'),
    name: 'Garage state',
    kind: 'state',
    source: 'derived',
    value: (r) => r.garaging?.state ?? null,
  },
  {
    concept: 'vehicle.garaging',
    selector: dataId('zip', '#garagePanel'),
    name: 'Garage ZIP',
    path: 'garaging.zip',
    source: 'derived',
    value: zipValue,
  },
  {
    concept: 'business.class',
    selector: '#natureOfBusiness',
    name: 'Nature of business (TRANSPORTATION for expediters / general freight)',
    kind: 'choice',
    source: 'derived',
    value: (r) => (isFreight(r) ? 'TRANSPORTATION' : null),
    note: freightNote('The nature of business'),
  },
  {
    concept: 'business.retail-percent',
    selector: '#retailOrServiceOperationPert',
    tni: 'amwins.retail-nonprofit',
    name: 'Retail / service operations % (standard: 0)',
    source: 'standard',
    value: () => '0',
  },
  {
    concept: 'business.class',
    selector: '#classCodeAndDescription',
    name: 'Classification (484122 for expediters / general freight)',
    kind: 'search-select',
    source: 'derived',
    search: classSearch,
    value: classChoice,
    note: freightNote('The classification'),
  },
  {
    concept: 'business.operations-description',
    selector: '#operationDescription',
    name: 'Description of operations (for hire, for expediters / general freight)',
    source: 'derived',
    value: operationsDescription,
    note: freightNote('The description of operations'),
  },
  // Lienholders and lessors are added after the quote (TNI, 2026-10-09).
  standardNo(
    'coverage.additional-insured',
    'amwins.additional-interest',
    'Additional interest',
    '^has additional interest$',
  ),
  {
    concept: 'coverage.waiver-of-subrogation',
    selector: '#waiverType',
    tni: 'amwins.waiver-type',
    name: 'Waiver type (standard: NONE)',
    kind: 'choice',
    source: 'standard',
    value: () => 'NONE',
  },
  // Filing counts: skipped (TNI).
  ...['#stateFillings', '#stateCargoFillings', '#otherFillings'].map(
    /** @returns {CarrierRule} */ (selector) => ({
      concept: 'filings.which',
      selector,
      name: 'Filing count (skipped)',
      ignore: true,
    }),
  ),
];
