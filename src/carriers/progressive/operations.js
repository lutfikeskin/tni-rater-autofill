// @ts-check
import {
  ownerDrives,
  ownerDrivesSource,
  ownerDrivesWarn,
  ownerDailyOps,
  ownerDailyOpsSource,
  owner,
  ownerDobNote,
} from '../../answers/owner.js';
import { isExpediter } from '../../answers/classes.js';
import { phoneDigits, phoneNote } from '../../answers/contact.js';
import { hazPlacardNote, hazPlacard, hazPlacardSource } from './attestations.js';
import {
  businessType,
  businessAliases,
  searchClass,
  SEARCH_WORD,
  searchBusinessType,
  searchBusinessSource,
  searchBusinessNote,
  SEARCH_UNOFFERED,
  popupBusinessType,
  popupBusinessSource,
  popupBusinessNote,
  popupBusinessUnoffered,
  BECA_POPUP_BOX,
  BECA_RESULTS,
  truckerType,
  businessStructure,
  businessStructureNote,
  businessStructureWarn,
} from './classification.js';

/** @import { CarrierRule } from '../../../types.js' */

/** @type {CarrierRule[]} */
export const operationsRules = [
  // Search-style business type (IN, OH, KY; TNI, 2026-10-28): the result list (BECAPopup q36)
  // gets General Freight Trucking, or For Hire Trucking when the list doesn't have it, for an
  // expediter or a general freight hauler. Options read "<name> <description>": one only
  // mentioning the name ("Auto Haulers … for hire trucking …") is never it (`matchStart`).
  // The popup's own box (q1D, found inside the popup, before the page's box takes the first
  // "Business Type") is left alone while the list shows (typing filters it away: IN, OH); with
  // no list yet (KY) it gets "Trucking", and businessTypePopupSearch presses the popup's Search:
  // for every class (TNI, 2026-11-05), since the list it shows is the one Luna picks from too.
  {
    concept: 'business.class',
    q: '1D',
    tni: 'progressive.business-type-search',
    source: 'standard',
    page: 'BECAPopup',
    selector: BECA_POPUP_BOX,
    unlessShown: BECA_RESULTS,
    name: 'Business type search box ("Trucking" until the list shows)',
    value: () => SEARCH_WORD,
  },
  {
    concept: 'business.class',
    q: '1D',
    page: 'BECAPopup',
    selector: BECA_POPUP_BOX,
    whenShown: BECA_RESULTS,
    name: 'Business type search box (left alone: the list shows)',
    ignore: true,
  },
  {
    concept: 'business.class',
    q: '24D',
    ask: 'Business Type',
    control: 'text',
    each: true,
    name: 'Business type box (filled by the search)',
    ignore: true,
  },
  {
    concept: 'business.class',
    q: '1D',
    ask: 'Business Type',
    control: 'text',
    each: true,
    name: 'Business type search box',
    ignore: true,
  },
  // Above the full list, OH and AZ show General Freight Trucking alone under COMMON TYPES (q33).
  // Left alone: the pick is the full list's (q36), whose agent edit protects that list only, so a
  // fill that also picked here could set General Freight Trucking beside the agent's other
  // business (CodeRabbit review of #288).
  {
    concept: 'business.class',
    q: '33',
    field: 'BECAInputNonShredded.BusinessLabelForGeneralFreight',
    name: 'Business type (common types: left alone; the full list gets the pick)',
    ignore: true,
  },
  // The other classes: their own business where the list names it, else Luna's suggestion
  // (classBusinessType, popupBusinessNote).
  {
    concept: 'business.class',
    q: '36',
    tni: 'progressive.business-type-search',
    source: popupBusinessSource,
    ask: 'Business Type Label',
    name: 'Business type (search list: General Freight Trucking, else For Hire Trucking)',
    kind: 'choice',
    value: popupBusinessType,
    choiceAliases: (r) => (searchClass(r) ? ['For Hire Trucking'] : []),
    matchStart: true,
    note: popupBusinessNote,
    unofferedNote: popupBusinessUnoffered,
  },
  // LA's New Customer business description (q93, a list of 1,200 business names; TNI,
  // 2026-10-28): "Trucking" is searched for, then the same pick among its results (General
  // Freight Trucking, else For Hire Trucking; never "Auto Hauler (For Hire Trucking)").
  {
    concept: 'business.class',
    q: '93',
    tni: 'progressive.business-type-search',
    source: searchBusinessSource,
    field: 'AccountInput.BusinessDescriptionSearch',
    ask: 'Business Description Search',
    name: 'Business description (search "Trucking": General Freight Trucking, else For Hire Trucking)',
    kind: 'choice',
    search: (r) => (searchClass(r) ? SEARCH_WORD : null),
    value: searchBusinessType,
    choiceAliases: () => ['For Hire Trucking'],
    matchStart: true,
    note: searchBusinessNote,
    unofferedNote: SEARCH_UNOFFERED,
  },
  {
    concept: 'business.class',
    q: '239',
    source: 'derived',
    ask: ['Business type list', 'Business Type'],
    control: 'select',
    name: 'Business type',
    kind: 'choice',
    value: businessType,
    choiceAliases: businessAliases,
    matchExact: true,
    unofferedNote: 'No unique business type matches the intake. Choose the business type yourself.',
    summaryAfter: (r) =>
      isExpediter(r) ? 'Type of Trucker' : "How is the customer's business structured?",
  },
  {
    concept: 'business.structure',
    q: '22D',
    source: 'derived',
    clientFact: true,
    field: 'AccountInput.BusinessStructure',
    ask: "How is the customer's business structured?",
    name: 'Business structure (from the company name)',
    kind: 'choice',
    value: businessStructure,
    note: businessStructureNote,
    warn: businessStructureWarn,
  },
  {
    concept: 'operations.for-hire',
    q: '267',
    source: 'derived',
    field: 'AccountInput.SpecificTruckHaulContractType',
    ask: 'Type of Trucker',
    name: 'Type of trucker',
    kind: 'choice',
    value: truckerType,
    ignore: (r) => !isExpediter(r),
  },
  {
    concept: 'owner.name',
    q: '295',
    source: 'derived',
    field: 'AccountInput.BusinessOwnerName',
    ask: "Business Owner's Name",
    name: 'Owner first name',
    value: (r) => owner(r).first,
  },
  {
    concept: 'owner.name',
    q: '296',
    source: 'derived',
    field: 'AccountInput.BusinessOwnerMiddleInitial',
    ask: 'MIMiddle initial',
    optional: true,
    name: 'Owner middle initial',
    value: (r) => owner(r).middle?.[0] ?? null,
    ignore: true,
  },
  {
    concept: 'owner.name',
    q: '297',
    source: 'derived',
    field: 'AccountInput.BusinessOwnerLastName',
    ask: 'Last Name',
    name: 'Owner last name',
    value: (r) => owner(r).last,
  },
  {
    concept: 'owner.name',
    q: '298',
    field: 'AccountInput.BusinessOwnerSuffix',
    ask: 'Suffix',
    optional: true,
    name: 'Owner suffix (optional)',
    ignore: true,
  },
  // The intake's answer; a blank box is TNI's standard Yes, and an owner whose driver row the
  // intake marks excluded is not a driver, No (TNI, 2026-10-26, W44-25: answers/owner.js ownerDrives).
  // The owner's row is the first (TNI, 2026-10-27: answer to PR question V4), so a later row with
  // the owner's name, marked or not, changes nothing: V4 replaces the 2026-10-26 answer that left
  // the owner's name on several rows, only some excluded, to the agent.
  {
    concept: 'owner.drives',
    tni: 'general.owner-drives',
    q: '29F',
    field: 'AccountInput.DriverInPolicyIndicator',
    label: 'is a driver on the policy$',
    name: 'Owner is a driver',
    kind: 'bool',
    path: 'applicant.ownerDrives',
    source: ownerDrivesSource,
    value: ownerDrives,
    warn: ownerDrivesWarn,
  },
  // Yes when the owner drives and isn't excluded; No otherwise (TNI, 2026-10-27).
  {
    concept: 'owner.daily-ops',
    tni: 'general.owner-daily-ops',
    q: '2D7',
    field: 'AccountInput.DailyOperations',
    ask: [
      'The president or CEO is involved in the daily operations of the business.',
      'Is the owner involved in the daily operations of the business?',
    ],
    name: 'Owner involved in daily operations (Yes when the owner drives)',
    kind: 'bool',
    source: ownerDailyOpsSource,
    value: ownerDailyOps,
    warn: ownerDrivesWarn,
  },
  {
    concept: 'owner.dob',
    tni: 'progressive.owner',
    q: '2BB',
    source: 'derived',
    field: 'AccountInput.BusinessOwnerDOB',
    ask: 'Date of Birth',
    name: 'Owner date of birth',
    kind: 'date',
    clientFact: true,
    value: (r) => owner(r).dob,
    note: ownerDobNote,
  },
  // The intake's phone, in Progressive's three boxes (answers/contact.js), as GEICO and AmWINS
  // get it. The first workflow left these boxes blank as optional; agents then typed the
  // intake's own number into them on 65 of the 88 quotes of 2026-11-03 to 2026-11-17 (the audit
  // of 2026-11-19). No phone on the intake: the agent's; one that isn't a 10-digit US number:
  // the agent's, with a note.
  {
    concept: 'business.contact',
    q: '2DB',
    source: 'derived',
    field: 'AccountInput.PhoneAreaCodeString',
    ask: 'Primary Phone Number',
    name: 'Phone area code',
    kind: 'text',
    value: (r) => phoneDigits(r)?.slice(0, 3) ?? null,
    note: phoneNote,
  },
  {
    concept: 'business.contact',
    q: '2DD',
    source: 'derived',
    field: 'AccountInput.PhoneThreeDigitsString',
    ask: 'Three digit prefix of phone',
    name: 'Phone prefix',
    kind: 'text',
    value: (r) => phoneDigits(r)?.slice(3, 6) ?? null,
    note: phoneNote,
  },
  {
    concept: 'business.contact',
    q: '2DF',
    source: 'derived',
    field: 'AccountInput.PhoneFourDigitsString',
    ask: 'Four digit suffix of phone',
    name: 'Phone line number',
    kind: 'text',
    value: (r) => phoneDigits(r)?.slice(6) ?? null,
    note: phoneNote,
  },
  // Asked since 2026-11-17, required. The intake's one phone box doesn't say which kind of
  // number it holds; TNI's standard is Yes (TNI, 2026-11-19: agents answered Yes on 8 of 8
  // quotes, audit of 2026-11-19).
  {
    concept: 'business.contact',
    q: '334',
    tni: 'progressive.mobile-phone',
    source: 'standard',
    field: 'MailingAddressInput.PrimaryPhoneNumberType',
    ask: 'Is this a mobile phone number?',
    name: 'Mobile phone number (standard: Yes)',
    kind: 'bool',
    value: () => true,
  },
  // The intake's answer; blank: TNI's standard No unless they haul hazmat (hazPlacard, 2026-10-19).
  {
    concept: 'operations.hazmat-placard',
    q: '2F6',
    tni: 'general.hazmat-placard',
    source: hazPlacardSource,
    field: 'BCBTUBusQuestions.B53AnyVehicleRequiresHazardousPlacard',
    ask: 'Do any listed vehicles or the load require a hazardous material placard?',
    path: 'operations.hazPlacard',
    name: 'Hazmat placard required (standard: No when the intake leaves it blank)',
    kind: 'bool',
    value: hazPlacard,
    note: hazPlacardNote,
  },
];
