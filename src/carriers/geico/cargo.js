// @ts-check
import {
  noCargoDeductible,
  CARGO_DEDUCTIBLE_NOTE,
  haulsGeneralFreight,
  haulsCarParts,
  carPartsMixed,
  carPartsMixedNote,
  CARS,
} from '../../util.js';
import { quote, notesLine } from './questions.js';

/** @import { CarrierRule } from '../../../types.js' */

// Refrigeration breakdown: the intake's Yes or No. Left blank, TNI's standard (2026-10-21): Yes when
// the intake lists a reefer (a refrigerated vehicle or trailer), else No. An intake No with a reefer
// listed is the agent's.
const REEFER = /\breefer\b|\brefrigerat/i;
const hasReefer = (r) =>
  [...(r.vehicles ?? []), ...(r.trailers ?? [])].some((u) => REEFER.test(String(u?.type ?? '')));
const reeferBreakdown = (r) =>
  typeof r.coverage?.reeferBreakdown !== 'boolean'
    ? hasReefer(r)
    : r.coverage.reeferBreakdown || !hasReefer(r)
      ? r.coverage.reeferBreakdown
      : null;
const reeferSource = (r) =>
  typeof r.coverage?.reeferBreakdown !== 'boolean'
    ? 'standard'
    : reeferBreakdown(r) == null
      ? 'fact'
      : 'intake';
const reeferNote = (r) =>
  reeferSource(r) === 'fact'
    ? 'The intake says no reefer breakdown but lists a reefer: answer it yourself.'
    : null;

// Motor truck cargo: the intake's limit and deductible as GEICO's pair ("$100k/$1000 deductible",
// matched by its amounts). No deductible on the intake is the agent's alone, never Luna's, as on
// every carrier (noCargoDeductible). A pair GEICO doesn't list ($100K/$5K) finds no option and stays the agent's.
const cargoChoice = (r) =>
  r.coverage?.cargo === true && r.coverage.cargoLimit && r.coverage.cargoDeductible
    ? `$${r.coverage.cargoLimit}/$${r.coverage.cargoDeductible}`
    : null;
const cargoLimitSource = (r) =>
  r.coverage?.cargo === true && noCargoDeductible(r) ? 'fact' : 'derived';
const cargoLimitNote = (r) =>
  cargoChoice(r)
    ? null
    : r.coverage?.cargo === true && noCargoDeductible(r)
      ? CARGO_DEDUCTIBLE_NOTE
      : r.coverage?.cargo === true
        ? 'Cargo is requested without both a limit and a deductible on the intake: choose them yourself.'
        : "The intake doesn't ask for cargo coverage: answer it yourself.";
const cargoNote = (r) =>
  typeof r.coverage?.cargo !== 'boolean' && r.coverage?.cargoLimit
    ? "The intake gives a cargo limit but doesn't tick cargo coverage: answer it yourself."
    : null;
const isMover = (r) =>
  /^household\s+goods\s+mover$/i.test(String(r.operations.businessClass ?? '').trim());
// Household goods or cotton ginned within 72 hours: Yes for a household goods mover; otherwise TNI's
// No (W43-30, 2026-10-21: "default No unless business type, commodities or notes mention household
// moving"), unless the business class, what they haul or a line of the notes mentions household
// goods, household moving (a home, residential or office move, a moving company) or cotton: then the
// agent's, quoted. Freight that "keeps moving", or a "prime mover", isn't household moving.
const HOUSEHOLD =
  /\bhousehold\b|\b(?:home|house|residential|apartment|office|furniture)\s+(?:mov(?:e|es|ers?|ing)|relocations?)\b|\bmoving\s+(?:company|companies|services?|business)\b|\bcotton\b|\bginn(?:ed|ing)\b/i;
const householdMention = (r) =>
  HOUSEHOLD.test(freightWords(r)) ? freightWords(r) : notesLine(HOUSEHOLD)(r);
const household = (r) => (isMover(r) ? true : householdMention(r) ? null : false);
const householdSource = (r) => (isMover(r) ? 'derived' : householdMention(r) ? 'fact' : 'standard');
const householdNote = (r) =>
  !isMover(r) && householdMention(r)
    ? `The intake mentions household goods, household moving or cotton (${quote(householdMention(r), 80)}): answer it yourself.`
    : null;

// Motor truck cargo (TNI, FL live run 5, 2026-10-21, W43-23). What the intake says about the freight:
// its business class and what they haul.
const freightWords = (r) =>
  [r.operations.businessClass, r.operations.whatHaul].filter(Boolean).join(' / ');
// Mobile homes, business documents or securities, and live animals: TNI's No, unless the intake names
// them (whole words: "pigments" names no pigs), when they are the agent's.
const MOBILE_HOMES =
  /\b(?:mobile\s*homes?|modular\s*(?:homes?|buildings?)|business\s*documents?|securities)\b/i;
const LIVE_ANIMALS = /\b(?:live\s*animals?|livestock|cattle|horses?|hogs?|pigs?|sheep|goats?)\b/i;
const cargoNo = (words, what) => ({
  source: (r) => (words.test(freightWords(r)) ? 'fact' : 'standard'),
  value: (r) => (words.test(freightWords(r)) ? null : false),
  note: (r) =>
    words.test(freightWords(r))
      ? `The intake mentions ${what} (${quote(freightWords(r), 80)}): answer it yourself.`
      : null,
});
// The commodities, GEICO's option texts joined by "; " (a list taking several): a reefer (one
// listed, or the freight refrigerated) hauls pharmaceuticals, food and beverages, dairy and frozen
// seafood; an auto hauler automobiles; car or auto parts auto accessories (not tires); general
// freight (General Freight Hauler, Consumer Goods, General Freight, Dry Freight, General) other
// consumer goods, as on Progressive (cargoCommodity in util.js). The first match only, so freight
// naming car parts and general freight is auto accessories, as on Progressive; car parts named with
// tires or cars themselves are the agent's (carPartsMixed). No match: null.
const COMMODITIES = [
  {
    test: (r) => hasReefer(r) || /reefer|refrigerat/i.test(freightWords(r)),
    picks: [
      'Consumer Goods - Pharmaceuticals (Over The Counter)',
      'Food & Beverage - Other Food & Beverages',
      'Refrigerated Goods - Dairy',
      'Refrigerated Goods - Frozen Seafood',
    ],
  },
  // Car parts with tires or cars themselves: the agent's, on every carrier (TNI, 2026-10-28).
  { test: carPartsMixed, picks: [] },
  // Cars themselves, never their parts or accessories (CARS in util.js).
  { test: (r) => CARS.test(freightWords(r)), picks: ['Aircraft/Auto/Boats - Automobiles'] },
  // Car or auto parts: TNI's auto accessories (TNI, 2026-10-28, on every carrier; before, general
  // freight when named with it, else the agent's).
  { test: haulsCarParts, picks: ['Aircraft/Auto/Boats - Auto Accessories (Not Tires)'] },
  // What they haul wins over the class, as on Progressive and AmWINS (haulsGeneralFreight).
  {
    test: (r) =>
      haulsGeneralFreight(r) ||
      /freight\s*haul|consumer\s*goods|dry\s*freight|^\s*general\s*$/i.test(hauled(r)),
    picks: ['Consumer Goods - Other Consumer Goods'],
  },
];
// What they haul, or, left blank, the business class.
const hauled = (r) =>
  String(r.operations.whatHaul ?? '').trim() || String(r.operations.businessClass ?? '');
const commodities = (r) => COMMODITIES.find((c) => c.test(r))?.picks.join('; ') || null;

/** @type {CarrierRule[]} */
export const cargoRules = [
  // Motor truck cargo. The stems name other things than they ask: "…BusinessDocument…" is
  // household goods or ginned cotton, "…MobileHomes…" also business documents and securities.
  {
    concept: 'coverage.cargo',
    field: 'GiveMtcEligibleRequireCoverageYesNo',
    ask: 'Does the customer require Motor Truck Cargo Coverage?',
    path: 'coverage.cargo',
    name: 'Motor truck cargo wanted',
    kind: 'bool',
    note: cargoNote,
  },
  // TNI's No unless the intake's class or haul names them (W43-23).
  {
    concept: 'coverage.cargo',
    field: 'GiveMtcRequireCoverageForMobileHomesYesNo',
    ask: 'Does the customer require coverage for mobile or modular homes or buildings, business documents, or non-negotiable securities?',
    tni: 'geico.cargo-questions',
    name: 'Cargo: mobile homes, business documents or securities (TNI: No unless the intake names them)',
    kind: 'bool',
    ...cargoNo(MOBILE_HOMES, 'mobile or modular homes, business documents or securities'),
  },
  // A household goods mover hauls household goods: Yes. Otherwise TNI's No (W43-30), unless the
  // intake's class, haul or notes mention household goods, household moving or cotton: then the agent's.
  {
    concept: 'coverage.cargo',
    field: 'GiveMtcRequireCoverageForBusinessDocumentYesNo',
    ask: 'Will the customer be hauling household goods or cotton that was ginned within 72 hours?',
    tni: 'geico.household-goods',
    name: 'Cargo: household goods or freshly ginned cotton (Yes for a household goods mover; TNI: No unless the intake mentions them)',
    kind: 'bool',
    source: householdSource,
    value: household,
    note: householdNote,
  },
  {
    concept: 'coverage.cargo',
    field: 'GiveMtcDoesTransportLiveAnimalsYesNo',
    tni: 'geico.cargo-questions',
    name: 'Cargo: live animals (TNI: No unless the intake names them)',
    kind: 'bool',
    ...cargoNo(LIVE_ANIMALS, 'live animals'),
  },
  {
    concept: 'coverage.reefer-breakdown',
    field: 'GiveMtcRequireCoverageForRefrigerationBreakdownYesNo',
    ask: 'Does the customer require refrigeration breakdown coverage?',
    path: 'coverage.reeferBreakdown',
    tni: 'geico.reefer-breakdown',
    name: 'Refrigeration breakdown (Yes with a reefer)',
    kind: 'bool',
    source: reeferSource,
    value: reeferBreakdown,
    note: reeferNote,
  },
  // Up to four, from what they haul (TNI, as on Progressive: W43-23); with no match, the AI may
  // suggest one for the agent's approval (not a client fact: no manualOnly).
  {
    concept: 'cargo.commodity',
    field: 'GiveMtcHaulingCommoditiesCollect',
    ask: 'Select up to four commodities the customer hauls the most',
    name: 'Cargo commodities',
    kind: 'choice',
    source: 'derived',
    value: commodities,
    note: (r) =>
      commodities(r)
        ? null
        : (carPartsMixedNote(r) ??
          `Pick up to four commodities yourself${r.operations.whatHaul ? `: the intake says they haul ${quote(r.operations.whatHaul)}` : ''}.`),
  },
  {
    concept: 'coverage.cargo',
    q: 'CargoLimit',
    ask: 'Motor Truck Cargo',
    control: 'select',
    name: 'Motor truck cargo limit and deductible',
    kind: 'choice',
    source: cargoLimitSource,
    value: cargoChoice,
    note: cargoLimitNote,
  },
];
