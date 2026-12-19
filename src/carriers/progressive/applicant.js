// @ts-check
import { companyName } from '../../util.js';
import { owner, ownerDobNote } from '../../answers/owner.js';
import { ntlHeld as held, ntlHoldOr as holdOr } from '../../normalize.js';
import { streetLine, streetParts, zipValue } from '../../shared/address.js';
import {
  insuredWithProgressive,
  insuredWithProgressiveSource,
  insuredWithProgressiveNote,
} from './insurance.js';
import {
  registered,
  businessNames,
  hasUsdot,
  hasUsdotSource,
  dotOnQuote,
  hasUsdotNote,
} from './classification.js';
import { onPage } from './pages.js';

/** @import { CarrierRule } from '../../../types.js' */

/** @type {CarrierRule[]} */
export const applicantRules = [
  {
    concept: 'quote.agency',
    q: '18F',
    field: 'AgencyInfo.AgencyCodeAgent',
    ask: 'Agent Code',
    name: 'Agent code (preserve prefilled value)',
    ignore: true,
  },
  {
    concept: 'quote.effective-date',
    q: '194',
    field: 'PolicyInput.EffectiveDate',
    ask: 'When should this Progressive Commercial Auto policy start?',
    name: 'Policy start date (preserve prefilled value)',
    ignore: true,
  },
  {
    concept: 'prior.same-carrier',
    tni: 'progressive.insured-with-progressive',
    q: '198',
    source: insuredWithProgressiveSource,
    field: 'AccountInput.PGRInsuredIndicator',
    ask: 'Is the customer currently insured with Progressive Commercial Auto?',
    name: 'Currently insured with Progressive Commercial Auto',
    kind: 'bool',
    value: insuredWithProgressive,
    note: insuredWithProgressiveNote,
  },
  {
    concept: 'quote.agency',
    q: '1CC',
    field: 'Warehouse.QuoteVendorCode',
    ask: 'Quote Vendor Code',
    optional: true,
    name: 'Quote vendor code (optional)',
    ignore: true,
  },
  {
    concept: 'business.usdot',
    q: '1ED',
    tni: 'progressive.ntl-usdot-filings',
    source: held(hasUsdotSource),
    clientFact: true,
    field: 'USDOTInput.Question',
    ask: 'Does the customer have a USDOT Number?',
    name: 'Has a USDOT number',
    kind: 'choice',
    value: hasUsdot,
    note: holdOr(hasUsdotNote),
  },
  {
    concept: 'business.usdot',
    q: '1F3',
    field: 'USDOTInput.NumberCollection',
    ask: "USDOT Number associated with the customer's business:",
    path: 'applicant.dot',
    ignore: (r) => !dotOnQuote(r),
    note: holdOr(),
  },
  // Shown when Verify USDOT finds no record for the number (a brand-new USDOT). TNI's standard
  // Yes (2026-10-19, after a live run): a number the lookup doesn't know yet is a new one.
  {
    concept: 'business.usdot-new',
    q: '21E',
    tni: 'progressive.usdot-60-days',
    source: 'standard',
    field: 'USDOTInput.SixtyDayQuestion',
    ask: 'Did the customer obtain their USDOT Number within the last 60 days?',
    name: 'USDOT obtained within the last 60 days (standard: Yes)',
    kind: 'bool',
    ignore: (r) => !r.applicant.dot,
    value: () => true,
  },
  // Asked only after Verify USDOT finds the intake's number. TNI's standard Yes (2026-10-20, after
  // a live run: "This should be always yes, because this question appears only after we insert
  // the DOT number and verify it"; it was the agent's from 2026-10-09). The identity check stays
  // (pagekit businessNames): a registered name that differs from the intake leaves this question
  // and the Business Name choice to the agent, also when it shows only after the Yes. With no
  // business or owner name on the intake there is nothing to check: the agent's to attest.
  // Progressive never pre-selects it, so an answer already there is a person's (`keepChoice`).
  {
    concept: 'business.usdot-record',
    q: '20F',
    tni: 'progressive.usdot-belongs',
    source: (r) => (businessNames(r).length ? 'standard' : 'attestation'),
    ask: "Does this USDOT Number belong to the customer's business?",
    name: 'USDOT number belongs to the business (standard: Yes)',
    kind: 'bool',
    ignore: (r) => !r.applicant.dot,
    businessNames,
    keepChoice: true,
    value: () => true,
    note: (r) =>
      businessNames(r).length
        ? null
        : 'The intake has no business or owner name to check the USDOT record against: answer it yourself.',
  },
  {
    concept: 'business.usdot-record',
    q: '22F',
    ask: 'Business Name',
    registeredName: true,
    name: 'Business name (USDOT record)',
    ...registered(),
    businessNames,
  },
  {
    concept: 'business.usdot-record',
    q: '277',
    ask: 'Business Address',
    name: 'Primary business address (USDOT record)',
    ...registered(),
    businessNames,
  },
  // Always the first choice offered. When that's "Enter a different address", the address box
  // below gets the whole address and Progressive's first suggestion.
  {
    concept: 'owner.home-address',
    q: '2A5',
    tni: 'progressive.home-address',
    source: 'standard',
    field: 'BusinessOwnerHomeAddressInputNonShredded.AddressOptionsForPrimaryBsnsAdrs',
    fieldAliases: ['BusinessOwnerHomeAddressInputNonShredded.AddressOptions'],
    control: 'radio',
    allowMissingRef: true,
    ask: 'Home Address',
    name: 'Owner home address (first option)',
    kind: 'first-option',
    value: () => 'first option',
  },
  // Typed in whenever Progressive shows the box: without a USDOT number, and also with a brand-new
  // one the lookup can't find yet (then there's no registered name to pick).
  {
    concept: 'business.name',
    q: '230',
    source: 'derived',
    field: 'AccountInput.BusinessName',
    ask: 'Business Name',
    path: 'applicant.name',
    name: 'Business / sole proprietor name',
    value: (r) =>
      companyName(r.applicant.name) ||
      [owner(r).first, owner(r).last].filter(Boolean).join(' ') ||
      r.applicant.owner1,
  },
  {
    concept: 'business.dba',
    q: '233',
    field: 'AccountInput.DBA',
    ask: 'DBA Name',
    optional: true,
    name: 'DBA name (always left empty)',
    ignore: true,
  },
  // USDOT-prefill quotes replace AccountInput.DBA with a radio choice and text box (W49-15):
  // the commercial intake has no DBA field, so never invent or auto-pick one; keep both as
  // known client facts so neither triggers renamed/pageChanged or leftRequired.
  {
    concept: 'business.dba',
    source: 'fact',
    field: 'AccountInputNonShredded.DBAPrefillOptions',
    ask: 'DBA Name',
    kind: 'choice',
    name: 'DBA name (USDOT prefill)',
    note: "Progressive found a DBA name from the USDOT lookup, and the intake doesn't list a DBA: choose it or enter one yourself.",
  },
  {
    concept: 'business.dba',
    source: 'fact',
    field: 'AccountInputNonShredded.DBADup',
    kind: 'text',
    name: 'DBA name (USDOT entry)',
    note: "The intake doesn't list a DBA name: enter it yourself if the business uses one.",
  },
  // Owner home address box, shown when there's no registered address to pick ("2AA" after
  // "Enter a different address", "2A9" when there's no choice at all): the whole address,
  // then Progressive's first suggestion, which fills ZIP and city. The ZIP/city rules then
  // check what it filled against the intake.
  {
    concept: 'owner.home-address',
    q: '2AA',
    source: 'derived',
    label: '^business owner home address input',
    name: 'Owner home address (with suggestion)',
    kind: 'address-suggest',
    value: (r) => streetLine(r, { includeUnit: true }),
  },
  {
    concept: 'owner.home-address',
    q: '2A9',
    source: 'derived',
    ask: 'Home Address',
    name: 'Owner home address (with suggestion)',
    kind: 'address-suggest',
    value: (r) => streetLine(r, { includeUnit: true }),
  },
  {
    concept: 'owner.home-address',
    q: '2AE',
    ask: 'ZIP Code',
    askAfter: 'Home Address',
    path: 'garaging.zip',
    name: 'Owner home ZIP',
    source: 'derived',
    value: zipValue,
  },
  {
    concept: 'owner.home-address',
    q: '2B0',
    ask: 'City',
    askAfter: 'Home Address',
    path: 'garaging.city',
    name: 'Owner home city',
  },
  // Business address boxes, when there's no registered address to pick.
  // Business street with Google's address suggestions, like the home address box: the whole
  // address, then the first suggestion, which fills ZIP and city (checked by their rules).
  {
    concept: 'business.address',
    q: '27E',
    source: 'derived',
    field: 'PrimaryBusinessAddressOutputNonShredded.StreetAddressDup',
    ask: 'Street Address',
    name: 'Business address (with suggestion)',
    kind: 'address-suggest',
    value: (r) => streetLine(r, { includeUnit: true }),
    fallback: (r) => streetParts(r).street,
  },
  {
    concept: 'business.address',
    q: '284',
    field: 'PrimaryBusinessAddressInput.ZipCode',
    ask: 'Zip Code',
    askAfter: 'Street Address',
    path: 'garaging.zip',
    name: 'Business ZIP',
    source: 'derived',
    value: zipValue,
  },
  {
    concept: 'business.address',
    q: '286',
    field: 'PrimaryBusinessAddressInput.City',
    ask: 'City',
    askAfter: 'Street Address',
    path: 'garaging.city',
    name: 'Business city',
  },
];

/** @type {CarrierRule[]} */
export const contactRules = [
  // --- Owner not found by Progressive's lookup (NoHit) ----------------------------------------
  ...onPage('NoHit', [
    // The owner's details again, for a second search. The SSN is never filled.
    // The first name is its first word only, split on spaces ("Mary-Ann" stays whole): TNI's
    // decision (TNI, 2026-10-26, W44-30), after NoHit intakes whose owner first-name box held
    // several words; Progressive's own advice here is to drop the middle name. Only on NoHit:
    // Business Owner Info and the driver forms keep the whole first name. The page arrives with
    // the whole first name from Business Owner Info already in the box, so the first word
    // replaces it (`replace`); an agent's edit on this box stays protected as on any other.
    {
      concept: 'owner.name',
      q: '1B7F',
      source: 'derived',
      replace: true,
      field: 'NoHitCredit.FirstName',
      ask: "Business Owner's Name",
      name: 'Owner first name (NoHit: its first word)',
      value: (r) => owner(r).first?.trim().split(/\s+/)[0] || null,
    },
    {
      concept: 'owner.name',
      q: '1B80',
      field: 'NoHitCredit.MiddleInitial',
      ask: 'MIMiddle initial',
      optional: true,
      name: 'Owner middle initial (NoHit, optional)',
      ignore: true,
    },
    {
      concept: 'owner.name',
      q: '1B81',
      source: 'derived',
      field: 'NoHitCredit.LastName',
      ask: 'Last Name',
      name: 'Owner last name (NoHit)',
      value: (r) => owner(r).last,
    },
    {
      concept: 'owner.name',
      q: '1B82',
      field: 'NoHitCredit.Suffix',
      ask: 'Suffix',
      optional: true,
      name: 'Owner suffix (NoHit, optional)',
      ignore: true,
    },
    // The street line only: Progressive keeps the suite/unit (Business Owner Info's line 2) apart,
    // and the street plus unit read as a different address on every quote with a unit.
    {
      concept: 'owner.home-address',
      q: '1B84',
      source: 'derived',
      field: 'CurrentAddress.Address1',
      ask: 'Home Address',
      name: 'Owner home address (NoHit)',
      value: (r) => streetParts(r).street,
    },
    {
      concept: 'owner.home-address',
      q: '1B85',
      field: 'CurrentAddress.City',
      ask: 'City',
      path: 'garaging.city',
      name: 'Owner home city (NoHit)',
    },
    {
      concept: 'owner.home-address',
      q: '1B89',
      field: 'CurrentAddress.ZipCode',
      ask: 'Zip Code',
      path: 'garaging.zip',
      name: 'Owner home ZIP (NoHit)',
      source: 'derived',
      value: zipValue,
    },
    {
      concept: 'owner.dob',
      q: '1B8B',
      source: 'derived',
      field: 'NoHitCredit.DOB',
      ask: 'Date of Birth',
      name: 'Owner date of birth (NoHit)',
      kind: 'date',
      clientFact: true,
      value: (r) => owner(r).dob,
      note: ownerDobNote,
    },
    {
      concept: 'owner.ssn',
      q: '1B8D',
      field: 'NoHitCredit.SSN',
      ask: 'Social Security Number',
      name: 'Social Security Number (never filled; the agent enters one only if the client gave it)',
      ignore: true,
    },
  ]),
];
