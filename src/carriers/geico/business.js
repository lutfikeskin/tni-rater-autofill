// @ts-check
import { HAZ_HAUL } from '../../util.js';
import { EXPEDITER, FREIGHT_HAULER, isExpediter, isFreightHauler } from '../../answers/classes.js';
import { ntlNoDotFilings, ntlHeld as held, ntlHoldOr as holdOr } from '../../normalize.js';
import { streetMatchTokens, zip5, zipNote } from '../../shared/address.js';
import { ntlNoFilings, filingType, filingTypeNote } from './filings.js';
import { RECORD_NOTE } from './address.js';
import { currentGeico, currentGeicoSource, currentGeicoNote } from './history.js';
import { on, fact, quote, notesLine, noUnless } from './questions.js';
import { BUSINESS_CLASS, MORE_BUSINESS } from './activation.js';

/** @import { CarrierRule } from '../../../types.js' */

// --- Business ----------------------------------------------------------------------------------

// "Does the customer have a USDOT Number registered to themselves or their business?" Yes with a
// number; No only when the intake says none is coming within 60 days and there is no MC number;
// "Not yet, but the customer has applied for one." when the intake's 60-day box is Yes (TNI,
// 2026-10-27: that Yes means they will apply / have applied — same idea as Progressive's "Not Yet";
// until then it was the agent's). "No" in the intake's USDOT box (`noDot`, also "None" or "N/A")
// is No too (TNI, 2026-10-26: answer to PR question), unless the 60-day answer says one is coming
// (R13). With an MC number too (TNI, 2026-10-26: answer to PR question, R12): the box's explicit No
// answers it, where an MC number with a blank USDOT box stays the agent's.
// On an NTL quote No, and the number is typed nowhere, the gateway included (TNI, 2026-10-26, W44-28:
// "US DOT is not added … if its NTL, in every case"); the intake's own No stays `derived`.
const DOT_NOT_YET = 'Not yet, but the customer has applied for one.';
const intakeDotNo = (r) =>
  !r.applicant.dot &&
  ((r.applicant.noDot === true && r.applicant.mcDotWithin60Days !== true) ||
    (!r.applicant.mc && r.applicant.mcDotWithin60Days === false));
const dotStatus = (r) =>
  ntlNoDotFilings(r)
    ? 'No'
    : r.applicant.dot
      ? 'Yes'
      : r.applicant.mcDotWithin60Days === true
        ? DOT_NOT_YET
        : intakeDotNo(r)
          ? 'No'
          : null;
const dotStatusSource = (r) => (ntlNoDotFilings(r) && !intakeDotNo(r) ? 'standard' : 'derived');
export const noDotOnQuote = (r) => !r.applicant.dot || ntlNoDotFilings(r);
const dotStatusNote = (r) =>
  dotStatus(r)
    ? null
    : r.applicant.mc
      ? 'The intake has an MC number but no USDOT number: answer it yourself.'
      : "The intake has no USDOT number and doesn't say whether one is coming: answer it yourself.";
export const dotNumberNote = (r) =>
  !noDotOnQuote(r) && !/^\d+$/.test(r.applicant.dot)
    ? "The intake's USDOT number isn't digits only: enter it yourself."
    : null;
const HAULED = (r) =>
  [
    r.operations.businessClass && `the business class is ${quote(r.operations.businessClass)}`,
    r.operations.whatHaul && `they haul ${quote(r.operations.whatHaul)}`,
  ]
    .filter(Boolean)
    .join(' and ');
const describeNote = (what) => (r) =>
  `${what} is yours to pick${HAULED(r) ? ` (on the intake ${HAULED(r)})` : ''}.`;
// An expediter or a general freight hauler (the business class, as Progressive reads it): the
// classes TNI's GEICO standards were set for (supportedClasses), and For Hire Trucking, then Other
// For-Hire Trucking, on Business Class & USDOT (TNI, 2026-10-21: "that's the equivalent of
// Expediter and General Freight Hauler").
// The patterns are answers/classes.js's.
export const FOR_HIRE_CLASSES = [EXPEDITER, FREIGHT_HAULER];
const forHire = (r) => isExpediter(r) || isFreightHauler(r);
const describeSource = (r) => (forHire(r) ? 'standard' : 'derived');
// TNI, 2026-11-03 (W45-04; an IN agent's quote ended on Expediters): where GEICO doesn't offer Other
// For-Hire Trucking, an expediter's more detailed description is Expediters, else General Freight
// (`choiceAliases`, in order), else the agent's. A freight hauler's has no fallback.
// The same expediter test as forHire's, so the fallback never reaches a class the rule doesn't answer.
const expediterDescriptions = (r) => (isExpediter(r) ? ['Expediters', 'General Freight'] : []);
// Team driving or slip seating: No unless the notes mention a team, slip seating or co-drivers.
const TEAM = /\bteams?\b|\bslip[\s-]*seat\w*|\bco-?drivers?\b/i;
const teamMention = notesLine(TEAM);
const teamNote = (r) =>
  typeof r.operations.teamDriving !== 'boolean' && teamMention(r)
    ? `The intake doesn't answer team driving or slip seating, and its notes say ${quote(teamMention(r), 80)}: answer it yourself.`
    : null;
// The placard: No unless the intake says they haul hazardous material, what they haul names
// something that may need one (Progressive's reading, HAZ_HAUL: fuel, propane, chemicals…), or the
// notes do.
const placardMention = (r) =>
  r.operations.hazmat === true
    ? 'hazmat'
    : HAZ_HAUL.test(String(r.operations.whatHaul ?? ''))
      ? 'haul'
      : notesLine(HAZ_HAUL)(r)
        ? 'notes'
        : null;
const placardNote = (r) =>
  typeof r.operations.hazPlacard === 'boolean'
    ? null
    : ({
        hazmat:
          "The intake says they haul hazardous material but doesn't answer the placard question: answer it yourself.",
        haul: `What they haul (${quote(r.operations.whatHaul)}) may need a placard, but the intake doesn't answer the placard question: answer it yourself.`,
        notes: `The intake doesn't answer the placard question, and its notes say ${quote(notesLine(HAZ_HAUL)(r), 80)}: answer it yourself.`,
      }[placardMention(r)] ?? null);

/** @type {CarrierRule[]} */
export const classificationRules = [
  // --- Business Class & USDOT ----------------------------------------------------------------
  ...on(BUSINESS_CLASS, {}, [
    // KY's "Does your business qualify for and receive tax exemption?": TNI's No (TNI, 2026-12-03,
    // W50-03; the intake doesn't ask it, and 29 KY quotes held on it).
    {
      concept: 'business.tax-exempt',
      field: 'KentuckyTaxExemptionYesNo',
      ask: 'Does your business qualify for and receive tax exemption?',
      tni: 'geico.tax-exempt',
      name: 'Business tax exempt (TNI: No)',
      kind: 'bool',
      source: 'standard',
      value: () => false,
    },
    {
      concept: 'business.address',
      field: 'GiveInitialZipCode',
      ask: '5-Digit ZIP Code',
      path: 'garaging.zip',
      name: 'ZIP code (the garaging ZIP)',
      source: 'derived',
      value: zip5,
      note: zipNote,
    },
    {
      concept: 'prior.same-carrier',
      tni: 'geico.current-geico-policy',
      field: 'GiveCurrentGeicoCommercialAutoPolicyYesNo',
      ask: "Does the customer's business have a current GEICO commercial auto policy?",
      name: 'Current GEICO commercial auto policy',
      kind: 'bool',
      source: currentGeicoSource,
      clientFact: true,
      value: currentGeico,
      note: currentGeicoNote,
    },
    {
      concept: 'business.usdot',
      field: 'GiveDepartmentOfTransportationNumber',
      ask: "What is the customer's USDOT number?",
      path: 'applicant.dot',
      ignore: noDotOnQuote,
      note: holdOr(dotNumberNote),
    },
    // The business description lists 1,599 kinds of business (too many for the AI assistant), the
    // more detailed one 26. An expediter or a general freight hauler is For Hire Trucking, then
    // Other For-Hire Trucking (TNI, 2026-10-21: forHire). Any other class is the agent's pick,
    // never matched by words ("Freight Hauler" isn't "Freight Forwarder").
    {
      concept: 'business.class',
      field: 'GivePrimaryBusinessDescription',
      ask: "Please choose what best describes the customer's business.",
      tni: 'geico.business-description',
      name: 'Business description (For Hire Trucking for an expediter or freight hauler)',
      kind: 'choice',
      source: describeSource,
      value: (r) => (forHire(r) ? 'For Hire Trucking' : null),
      note: (r) => (forHire(r) ? null : describeNote('What best describes the business')(r)),
    },
    {
      concept: 'business.class',
      field: 'GiveSecondaryBusinessDescription',
      ask: "Please give us a little more information about what the customer's business does.",
      tni: 'geico.business-description',
      name: 'More about the business (Other For-Hire Trucking for an expediter or freight hauler)',
      kind: 'choice',
      source: describeSource,
      value: (r) => (forHire(r) ? 'Other For-Hire Trucking' : null),
      choiceAliases: expediterDescriptions,
      note: (r) => (forHire(r) ? null : describeNote('The more detailed description')(r)),
    },
    // GEICO is the first carrier mapped to ask it. Intakes from before the question are null:
    // unanswered, which is TNI's No unless the notes mention a team (W43-34).
    {
      concept: 'operations.team-driving',
      field: 'TeamDrivingOrSlipSeatingYesNo',
      ask: "Do any of your customer's vehicles require team driving or slip seating to keep the vehicle continuously moving?",
      path: 'operations.teamDriving',
      tni: 'geico.team-driving',
      name: 'Team driving or slip seating (TNI: No unless the intake says otherwise)',
      kind: 'bool',
      ...noUnless((r) => r.operations.teamDriving, teamMention),
      note: teamNote,
    },
    // The intake's answer; blank is TNI's No unless the intake points to hazardous freight (W43-34).
    {
      concept: 'operations.hazmat-placard',
      field: 'GiveAnyVehicleNeedHazardousMaterialPlacardYesNo',
      ask: "Do any of the customer's vehicles or loads require a hazardous material placard?",
      path: 'operations.hazPlacard',
      tni: 'general.hazmat-placard',
      name: 'Hazardous material placard (TNI: No unless the intake says otherwise)',
      kind: 'bool',
      ...noUnless((r) => r.operations.hazPlacard, placardMention),
      note: placardNote,
    },
    // The intake's ELD answer (GA live run, 2026-10-21, W43-29: only the AI assistant answered it).
    {
      concept: 'operations.eld',
      field: 'GiveElectronicLoggingDevice',
      ask: 'Does the customer have an electronic logging device (ELD) in their vehicle(s)?',
      path: 'operations.usesEld',
      name: 'Electronic logging device (ELD)',
      kind: 'bool',
      note: (r) =>
        typeof r.operations.usesEld === 'boolean'
          ? null
          : "The intake doesn't say whether the vehicles have an ELD: answer it yourself.",
    },
    // Not shown on the captured quotes (what reveals it isn't known).
    {
      concept: 'filings.which',
      field: 'GiveFilingType',
      tni: 'geico.ntl-usdot-filings',
      name: 'State or federal filing',
      kind: 'choice',
      source: held((r) => (ntlNoFilings(r) ? 'standard' : 'derived')),
      clientFact: true,
      value: filingType,
      note: holdOr(filingTypeNote),
    },
    // Questions shown for other kinds of business (hidden on the captured quotes): not on the
    // intake, a general freight class doesn't make them No.
    fact(
      'operations.delivery',
      'GiveAnyVehicleTransportFoodYesNo',
      'Food delivery (UberEats, DoorDash)',
    ),
    fact('operations.delivery', 'GiveDeliverPackagesForAmazonYesNo', 'Amazon package delivery'),
    fact(
      'operations.delivery',
      'GiveApplicationsToProcessAmazonDeliveries',
      'Amazon delivery programs',
    ),
    fact(
      'operations.delivery',
      'GiveIsAmazonDeliveryServicePartnerOwnerYesNo',
      'Amazon Delivery Service Partner owner',
    ),
    fact(
      'operations.special-hauls',
      'GiveAnyVehicleHaulOilAndGasFieldsYesNo',
      'Hauls to or from oil and gas fields',
    ),
    fact('operations.special-hauls', 'GiveAnyVehicleHaulCoiledSteelYesNo', 'Hauls coiled steel'),
    fact(
      'operations.passengers',
      'AnyVehicleTransportClientsYesNo',
      'Transports clients for a fee',
    ),
    fact(
      'operations.passengers',
      'AnyVehicleTransportChilderForDayCareYesNo',
      'Transports children for a daycare',
    ),
    fact(
      'operations.passengers',
      'TransportSeasonalTemporaryWorkersYesNo',
      'Transports seasonal or temporary workers',
    ),
  ]),
  // Shown with a USDOT number (and hidden on Additional Business Info).
  ...on([BUSINESS_CLASS, MORE_BUSINESS], {}, [
    {
      concept: 'business.usdot',
      field: 'GiveDepartmentOfTransportationNumberStatus',
      tni: 'geico.ntl-usdot-filings',
      ask: 'Does the customer have a USDOT Number registered to themselves or their business?',
      name: 'Has a USDOT number',
      kind: 'choice',
      source: held(dotStatusSource),
      clientFact: true,
      value: dotStatus,
      note: holdOr(dotStatusNote),
    },
    // "USDOT Information: Is this the customer's business?", under GEICO's record of the number:
    // Yes when the record (the question's text) shows the intake's house number, street and ZIP;
    // otherwise the agent checks it against the client (TNI, FL live run 5, 2026-10-21, W43-24).
    {
      concept: 'business.usdot-record',
      field: 'GiveExtendUsDotVerifyBusinessAddress',
      name: "USDOT record is the client's business (Yes when it shows the intake's street and ZIP)",
      kind: 'bool',
      source: (r) => (streetMatchTokens(r) ? 'derived' : 'attestation'),
      value: (r) => (streetMatchTokens(r) ? true : null),
      labelHas: streetMatchTokens,
      labelNote: RECORD_NOTE,
      note: (r) => (streetMatchTokens(r) ? null : RECORD_NOTE),
    },
  ]),
];
