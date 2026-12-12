// @ts-check
import {
  carPartsMixedNote,
  glAnswer,
  GL_OIL_GAS,
  interchangeRequested,
  interchangeUnrequested,
  INTERCHANGE_TRAILERS,
} from '../../util.js';
import { cargo, cargoSource, commodity, cargoNote } from './cargo.js';
import { glLimitNote, glLimitWarn, glLimit, glLimitSource, glNote } from './general-liability.js';
import {
  interchangeLimit,
  interchangeLimitNote,
  interchangeLimitSource,
  nonOwnedPdAliases,
  interchangeConfirm,
  interchangeLimitWarn,
} from './interchange.js';

/** @import { CarrierRule } from '../../../types.js' */

/** @type {CarrierRule[]} */
export const optionalRules = [
  {
    concept: 'coverage.cargo',
    q: '2158',
    tni: 'progressive.cargo',
    source: 'standard',
    section: { id: 'cargo', part: 'section' },
    ask: 'Does the customer require cargo coverage for mobile/modular homes and buildings?',
    name: 'Cargo for mobile/modular homes (standard: No)',
    kind: 'bool',
    value: () => false,
  },
  {
    concept: 'coverage.cargo',
    q: '215A',
    tni: 'progressive.cargo',
    source: 'standard',
    section: { id: 'cargo', part: 'section' },
    ask: 'Does the customer require cargo coverage for business documents or non-negotiable securities?',
    name: 'Cargo for business documents (standard: No)',
    kind: 'bool',
    value: () => false,
  },
  // TNI: an unselected Reefer option on the intake means this coverage is not requested.
  {
    concept: 'coverage.reefer-breakdown',
    q: '215C',
    source: 'derived',
    section: { id: 'cargo', part: 'question' },
    ask: 'Does the customer require Refrigeration Breakdown coverage?',
    path: 'coverage.reeferBreakdown',
    kind: 'bool',
    value: (r) => r.coverage.reeferBreakdown === true,
    // Its Yes reads "Yes, match Motor Truck Cargo limits" (a yes/no answer takes Yes, No or its aliases only).
    choiceAliases: (r) =>
      r.coverage.reeferBreakdown === true ? ['Yes, match Motor Truck Cargo limits'] : [],
  },
  {
    concept: 'cargo.commodity',
    q: '216A',
    source: 'derived',
    section: { id: 'cargo', part: 'section' },
    field: 'MTCargoCommodityCategories.MTCargolistOfCommodityCategories',
    name: 'Cargo commodity category',
    kind: 'choice',
    value: (r) => commodity(r)?.category ?? null,
    note: carPartsMixedNote,
  },
  {
    concept: 'cargo.commodity',
    q: '216B',
    source: 'derived',
    section: { id: 'cargo', part: 'section' },
    field: 'MTCargoCommodityCategories.MTCargoListOfCommodities',
    name: 'Cargo commodity',
    kind: 'choice',
    value: (r) => commodity(r)?.commodity ?? null,
  },
  // The cargo row's limit (its data-model name), then the cargo section's, which reads the same:
  // with the row's taken, "Motor Trucking Cargo" is left with one field, the section's.
  {
    concept: 'coverage.cargo',
    q: '2150',
    source: cargoSource,
    section: { id: 'cargo', part: 'limit' },
    field: 'LineInput.MotorTruckingCargoLimit',
    ask: 'Motor Trucking Cargo',
    name: 'Motor truck cargo summary',
    kind: 'choice',
    value: cargo,
    note: cargoNote,
  },
  {
    concept: 'coverage.cargo',
    q: '216F',
    source: cargoSource,
    section: { id: 'cargo', part: 'limit' },
    ask: 'Motor Trucking Cargo',
    name: 'Motor truck cargo',
    kind: 'choice',
    value: cargo,
    note: cargoNote,
  },
  // General liability's section (AR live run, 2026-10-20: each question shows once the one
  // before is answered, the limit last). TNI's answers are every carrier's (util.js glAnswer,
  // general.gl): all income from trucking, no premises customers visit, no set-up or
  // installation, no oil and gas work (unless the intake mentions it), no other business. The
  // limit: the intake's, else TNI's default $1M/$2M, marked to confirm (progressive.gl). With no
  // GL on the intake (the agent added it) the section is the agent's. The
  // section's limit and the row's, once Done, share a data-model name: one rule finds either.
  .../** @type {[string, string, string, boolean, string][]} */ ([
    [
      '21EB',
      'GeneralLiabilityTruckIncome',
      'All income from for-hire trucking (standard: Yes)',
      true,
      'gl.trucking-income',
    ],
    [
      '21ED',
      'GeneralLiabilityTruckOtherPremises',
      'Warehouse or premises customers visit (standard: No)',
      false,
      'gl.premises',
    ],
    [
      '21EF',
      'GeneralLiabilityTruckSetup',
      'Set-up or installation (standard: No)',
      false,
      'gl.setup-installation',
    ],
    [
      '21F3',
      'GeneralLiabilityTruckOtherBusiness',
      'Other businesses than for-hire trucking (standard: No)',
      false,
      'gl.other-business',
    ],
  ]).map(
    /** @returns {CarrierRule} */ ([q, ref, name, answer, concept]) => ({
      concept,
      q,
      ...glAnswer(answer),
      section: { id: 'gl', part: 'section' },
      field: `GeneralLiabilityInput.${ref}`,
      name,
      kind: 'bool',
    }),
  ),
  {
    concept: 'gl.oil-gas',
    q: '21F1',
    ...GL_OIL_GAS,
    section: { id: 'gl', part: 'section' },
    field: 'GeneralLiabilityInput.GeneralLiabilityTruckOilAndGas',
    name: 'Oil and gas fields (standard: No unless the intake mentions them)',
    kind: 'bool',
  },
  {
    concept: 'coverage.gl',
    q: '21D1',
    tni: 'progressive.gl',
    source: glLimitSource,
    section: { id: 'gl', part: 'limit' },
    field: 'LineInput.GeneralLiabilityLimit',
    name: "General liability limit (the intake's; none: TNI's default $1M/$2M)",
    kind: 'choice',
    value: glLimit,
    note: glLimitNote,
    warn: glLimitWarn,
  },
  // Any other General Liability question on Rates stays the agent's (never the AI's), instead
  // of letting generic label matching make an assertion.
  {
    concept: 'coverage.gl',
    source: 'fact',
    name: 'General Liability (manual review)',
    label: '^general liability',
    note: glNote,
  },
  // Trailer interchange's section (FL live run, 2026-10-28: each question shows once the one
  // before is answered, the trailer type tiles after the number, the limit after a tile, Non-Owned
  // Trailer Physical Damage after the limit). TNI's rules (2026-10-28): see interchangeRequested.
  // Without the request every one is the agent's (a fact, never Luna's).
  {
    concept: 'interchange.agreement',
    q: '21BE',
    source: (r) => (interchangeRequested(r) ? 'derived' : 'fact'),
    section: { id: 'interchange', part: 'section' },
    field: 'TrailerInterchangeInput.InterchangeAgreement',
    ask: 'Does the customer have an interchange agreement requiring trailer interchange coverage?',
    name: "Interchange agreement requiring trailer interchange coverage (the intake's Yes)",
    kind: 'bool',
    value: () => true,
    note: interchangeUnrequested,
  },
  {
    concept: 'interchange.agreement-on-request',
    q: '21BF',
    tni: 'general.trailer-interchange',
    source: (r) => (interchangeRequested(r) ? 'standard' : 'fact'),
    section: { id: 'interchange', part: 'section' },
    field: 'TrailerInterchangeInput.FurnishAgreement',
    name: 'Furnish a copy of the interchange agreement on request (standard: Yes)',
    kind: 'bool',
    value: () => true,
    note: interchangeUnrequested,
  },
  {
    concept: 'interchange.trailer-count',
    q: '21C0',
    tni: 'general.trailer-interchange',
    source: (r) => (interchangeRequested(r) ? 'standard' : 'fact'),
    section: { id: 'interchange', part: 'section' },
    field: 'TrailerInterchangeInput.NoOfNonOwnedTrailers',
    ask: 'Number of Non-Owned Trailers',
    name: "Number of non-owned trailers (TNI's default 1, to confirm)",
    kind: 'choice',
    value: () => INTERCHANGE_TRAILERS,
    note: interchangeUnrequested,
    warn: interchangeConfirm,
  },
  {
    concept: 'interchange.limit',
    q: '21DD',
    tni: 'general.trailer-interchange',
    source: interchangeLimitSource,
    section: { id: 'interchange', part: 'limit' },
    field: 'TrailerInterchangeInput.Limit',
    ask: 'Trailer Interchange coverage limit',
    name: "Trailer interchange limit (the intake's, or the next one up, with a $1,000 deductible)",
    kind: 'choice',
    value: interchangeLimit,
    note: interchangeLimitNote,
    warn: interchangeLimitWarn,
  },
  {
    concept: 'interchange.non-owned-trailer-pd',
    q: '21E5',
    tni: 'progressive.trailer-interchange',
    source: (r) => (interchangeRequested(r) ? 'standard' : 'fact'),
    field: 'NonOwnedTrailerPhysicalDamageInput.Limit',
    ask: 'Non-Owned Trailer Physical Damage coverage limit',
    name: 'Non-owned trailer physical damage (standard: Matching Trailer Interchange Limits)',
    kind: 'choice',
    value: () => 'Matching Trailer Interchange Limits',
    choiceAliases: nonOwnedPdAliases,
    note: interchangeUnrequested,
  },
  // Non-Owned Trailer Physical Damage's own number of non-owned trailers (FL, 2026-10-28: shown
  // when that coverage was added by its own "+", a different data-model name): as interchange's.
  {
    concept: 'interchange.trailer-count',
    q: 'NP21EB',
    tni: 'general.trailer-interchange',
    source: (r) => (interchangeRequested(r) ? 'standard' : 'fact'),
    field: 'NonOwnedTrailerPhysicalDamageInput.NumberOfNonOwnedTrailers',
    name: "Number of non-owned trailers, non-owned trailer physical damage (TNI's default 1, to confirm)",
    kind: 'choice',
    value: () => INTERCHANGE_TRAILERS,
    note: interchangeUnrequested,
    warn: interchangeConfirm,
  },
];
