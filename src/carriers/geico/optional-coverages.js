// @ts-check
import {
  glRequested,
  glAnswer,
  GL_OIL_GAS,
  interchangeRequested,
  interchangeUnrequested,
  INTERCHANGE_TRAILERS,
  interchangeLimitPick,
  interchangeLimitNote,
  interchangeLimitRaised,
  interchangeLimitSource,
  interchangeTrailerType,
  interchangeTypeSaid,
} from '../../util.js';
import { fact, quote } from './questions.js';

/** @import { CarrierRule } from '../../../types.js' */

// Motor truck general liability: the intake's GL request (util.js glRequested: coverage.gl, never
// coverage.hasGl, GL the client already has), and its limit when GEICO lists it. TNI's $1M/$2M
// default for a request without a limit is recorded for Progressive only. Its four trucking
// questions are TNI's for every carrier (util.js glAnswer, GL_OIL_GAS: TNI, 2026-10-28).
const GL_LIMITS = { '$1M/$2M': '$1,000,000/$2,000,000 aggregate' };
const glLimit = (r) =>
  glRequested(r) ? (GL_LIMITS[String(r.coverage.glLimit ?? '').trim()] ?? null) : null;
const glLimitNote = (r) =>
  glLimit(r)
    ? null
    : !glRequested(r)
      ? "The intake doesn't ask for general liability: answer it yourself."
      : r.coverage.glLimit
        ? `The intake asks for a ${quote(r.coverage.glLimit, 20)} general liability limit, which GEICO doesn't list: choose it yourself.`
        : 'General liability is requested without a limit on the intake: choose it yourself.';

// Trailer interchange the intake asks for: TNI's answers on every carrier (util.js
// interchangeRequested; the maintainer, 2026-10-28, after an FL run where the agent opened and
// answered it by hand). The limits GEICO lists (FL, 2026-10-28: $15k, $20k, $30k, $40k, $60k, $70k,
// $80k, each with a $1,000 or a $2,000 deductible, as "$60k/$1000 deductible"; no $50k): the
// intake's, else the next one up, to confirm.
const INTERCHANGE_LIMITS = [15, 20, 30, 40, 60, 70, 80].map((k) => k * 1000);
const interchangePick = (r) => interchangeLimitPick(r, INTERCHANGE_LIMITS);
const interchangeLimit = (r) =>
  interchangePick(r) ? `$${interchangePick(r).amount / 1000}k/$1000 deductible` : null;
// GEICO's most common trailer type for the intake's trailer type (its list, FL 2026-10-28; Dry Van
// and Flatbed the maintainer's, the others by GEICO's name for the same trailer). Enclosed, Step
// Deck and Other are the agent's pick.
export const INTERCHANGE_TYPES = {
  'Dry Van': 'Dry Freight Trailer',
  Flatbed: 'Flatbed Trailer',
  Reefer: 'Refrigerated Dry Freight Trailer',
  Lowboy: 'Lowboy Trailer',
  Tanker: 'Tank Trailer',
};
const interchangeType = (r) =>
  interchangeRequested(r) ? interchangeTrailerType(r, INTERCHANGE_TYPES) : null;
const interchangeTypeNote = (r) =>
  interchangeUnrequested(r) ??
  (interchangeType(r)
    ? null
    : `Trailer interchange: ${interchangeTypeSaid(r, INTERCHANGE_TYPES, { carrier: 'GEICO', what: 'option' })}.`);
// Marked to confirm with the client (TNI, 2026-10-28), each on its own question: the number, the
// type, and a limit that isn't the intake's.
const interchangeCountWarn = (r) =>
  interchangeRequested(r)
    ? "Trailer interchange: TNI's default of 1 non-owned trailer. Confirm it with the client."
    : null;
const interchangeTypeWarn = (r) =>
  interchangeType(r)
    ? `Trailer interchange: ${interchangeTypeSaid(r, INTERCHANGE_TYPES, { carrier: 'GEICO', what: 'option' })}. Confirm it with the client.`
    : null;
// The two cards on Quote & Coverages (2026-10-28): each opens only by its chevron, as cargo's. GEICO
// names Non-Owned Trailer Physical Damage's card as trailer interchange's: its own question tells
// them apart (Chrome's :has).
export const INTERCHANGE_CARD =
  'li[id^="Id_TrailerInterchangeQuestionsComboActivityData_"]:has([id^="Id_GiveTrailerInterchangeEligibleRequireCoverageYesNo_"])';
export const GL_CARD = 'li[id^="Id_MotorTruckGeneralLiabilityEligibilityComboActivityData_"]';
const INTERCHANGE_LIMIT = 'geico.qTrailerInterchangeLimit';
const GL_LIMIT = 'geico.qGeneralLiabilityLimit';
// What Recalculate, View More Payment Plans and Print Quote Proposal wait for (TNI, 2026-10-28): each
// card the intake asks for opened, and its limit answered (the fill's, or the agent's).
export const sectionsOpened = (r) => [
  ...(interchangeRequested(r) ? ['openInterchange'] : []),
  ...(glRequested(r) ? ['openGl'] : []),
];
export const sectionLimits = (r) => [
  ...(interchangeRequested(r) ? [INTERCHANGE_LIMIT] : []),
  ...(glRequested(r) ? [GL_LIMIT] : []),
];

/** @type {CarrierRule[]} */
export const extraCoverages = [
  // Trailer interchange's card (FL live run, 2026-10-28), opened when the intake asks for it
  // (openInterchange): TNI's answers (util.js, general.trailer-interchange). Without the request
  // every one but the first is the agent's (a fact, never Luna's).
  {
    concept: 'interchange.wanted',
    field: 'GiveTrailerInterchangeEligibleRequireCoverageYesNo',
    ask: 'Does the customer need Trailer Interchange Coverage?',
    path: 'trailerInfo.interchange',
    name: 'Trailer interchange',
    kind: 'bool',
  },
  {
    concept: 'interchange.agreement',
    field: 'GiveTrailerInterchangeAgreementYesNo',
    ask: 'Does the customer have a trailer interchange agreement?',
    name: "Trailer interchange agreement (the intake's Yes)",
    kind: 'bool',
    source: (r) => (interchangeRequested(r) ? 'derived' : 'fact'),
    value: () => true,
    note: interchangeUnrequested,
  },
  {
    concept: 'interchange.agreement-on-request',
    field: 'GiveTrailerInterchangeAgreementProvideOnRequestYesNo',
    ask: 'Does the customer agree to provide the trailer interchange agreement upon request?',
    tni: 'general.trailer-interchange',
    name: 'Trailer interchange agreement provided on request (TNI: Yes)',
    kind: 'bool',
    source: (r) => (interchangeRequested(r) ? 'standard' : 'fact'),
    value: () => true,
    note: interchangeUnrequested,
  },
  {
    concept: 'interchange.trailer-count',
    field: 'GiveTrailerInterchangeNumberOfTrailers',
    ask: 'How many non-owned trailers will the customer haul?',
    tni: 'general.trailer-interchange',
    name: "Non-owned trailers hauled (TNI's default 1, to confirm)",
    kind: 'choice',
    source: (r) => (interchangeRequested(r) ? 'standard' : 'fact'),
    value: () => INTERCHANGE_TRAILERS,
    note: interchangeUnrequested,
    warn: interchangeCountWarn,
  },
  // From the intake's trailer type, never its hitch (TNI, 2026-10-28: the run's Gooseneck hitch
  // isn't the trailer).
  {
    concept: 'interchange.trailer-type',
    field: 'GiveTrailerInterchangeCommonTrailerType',
    ask: 'Select most common trailer type',
    name: "Most common trailer type (the intake's trailer type, to confirm)",
    kind: 'choice',
    source: (r) => (interchangeType(r) ? 'derived' : 'fact'),
    value: interchangeType,
    note: interchangeTypeNote,
    warn: interchangeTypeWarn,
  },
  {
    concept: 'interchange.limit',
    q: 'TrailerInterchangeLimit',
    ask: 'Trailer Interchange',
    control: 'select',
    tni: 'general.trailer-interchange',
    name: "Trailer interchange limit (the intake's, or the next one up, with a $1,000 deductible)",
    kind: 'choice',
    source: (r) => interchangeLimitSource(r, INTERCHANGE_LIMITS),
    value: interchangeLimit,
    note: (r) => interchangeLimitNote(r, INTERCHANGE_LIMITS, 'GEICO'),
    warn: (r) => interchangeLimitRaised(r, INTERCHANGE_LIMITS, 'GEICO'),
  },
  // Hired and non-owned autos: interchange or rented trailers don't make them Yes.
  fact('coverage.hired-auto', 'GiveHiredCoverageRequired', 'Hired auto coverage'),
  fact(
    'coverage.hired-auto',
    'GiveHiredAutoCostGreaterThanThreshold',
    "Hired auto cost over GEICO's threshold",
  ),
  fact('coverage.hired-auto', 'GiveHiredAutoCoverageNeeded', 'Hired auto coverage needed'),
  fact('operations.brokerage', 'GiveBrokeredAnyTrips', 'Brokered trips'),
  fact(
    'operations.brokerage',
    'GiveHasOperatedAsFreightBrokerOrForwarder',
    'Operated as a freight broker or forwarder',
  ),
  fact(
    'coverage.intermodal',
    'GiveIsIntermodalEndorsementRequired',
    'Intermodal (UIIA) endorsement',
  ),
  fact('coverage.non-owned-auto', 'GiveNonOwnedAutoLiability', 'Non-owned auto liability'),
  fact(
    'operations.non-owned-vehicles',
    'GiveNonOwnedVehicleUsedInBusiness',
    'Non-owned vehicles used in the business',
  ),
  fact(
    'interchange.non-owned-trailer-pd',
    'GiveNonOwnedTrailerPdEligibleRequireCoverageYesNo',
    'Non-owned trailer physical damage',
  ),
  {
    concept: 'coverage.gl',
    field: 'GiveMotorTruckGeneralLiabilityCoverageRequired',
    ask: 'Does the customer need Motor Truck General Liability?',
    path: 'coverage.gl',
    name: 'Motor truck general liability wanted',
    kind: 'bool',
  },
  // Its follow-ups: TNI's answers on every carrier (TNI, 2026-10-28; util.js glAnswer, general.gl),
  // opened when the intake asks for GL (openGl).
  {
    concept: 'gl.trucking-income',
    field: 'GiveIncomeOnlyFromTruckingOperation',
    ask: "Does all of the customer's income come from their for-hire trucking operations?",
    name: 'GL: all income from for-hire trucking (TNI: Yes)',
    kind: 'bool',
    ...glAnswer(true),
  },
  {
    concept: 'gl.premises',
    field: 'GiveOperateFromWarehouseOrOtherAccessiblePremises',
    ask: 'Does the customer operate a warehouse, facility, or other premises that their customers have access to?',
    name: 'GL: premises customers visit (TNI: No)',
    kind: 'bool',
    ...glAnswer(false),
  },
  {
    concept: 'gl.setup-installation',
    field: 'GiveInvolvedInAnySetupOrInstallation',
    ask: "Does the customer's business do any setup or installation?",
    name: 'GL: setup or installation (TNI: No)',
    kind: 'bool',
    ...glAnswer(false),
  },
  {
    concept: 'gl.oil-gas',
    field: 'GiveOperateOrInvolvedInAnyWayForOilGasProduction',
    name: 'GL: oil and gas production (TNI: No unless the intake mentions oil or gas work)',
    kind: 'bool',
    ...GL_OIL_GAS,
  },
  {
    concept: 'coverage.gl',
    q: 'GeneralLiabilityLimit',
    ask: 'Motor Truck General Liability',
    control: 'select',
    name: 'Motor truck general liability limit',
    kind: 'choice',
    source: 'derived',
    value: glLimit,
    note: glLimitNote,
  },
];
