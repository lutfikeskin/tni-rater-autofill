// @ts-check
import {
  answerFields,
  derivedAnswer,
  needsFact,
  parseSplitLiability,
  resolveVehicleDeductible,
  stripGlassDeductible,
  vehicleAt,
} from '../../products/personal-auto/answers.js';
import { MAX_VEHICLES, QUOTE_SUMMARY } from './steps.js';

/** @import { CarrierRule, ClientRecord } from '../../../types.js' */

const GEICO_DEDUCTIBLES = new Set(['$50', '$100', '$250', '$500', '$1,000', '$2,500']);

/**
 * True when vehicle `i` is an explicit full-coverage vehicle on the intake (`fullCoverage === true`
 * with active Comprehensive and Collision deductibles).
 * @param {ClientRecord} r
 * @param {number} i
 * @returns {boolean}
 */
function isFullCoverageVehicle(r, i) {
  const v = vehicleAt(r, i);
  if (!v || v.fullCoverage !== true) return false;
  return (
    resolveVehicleDeductible(r, i, 'compDeductible').kind === 'amount' &&
    resolveVehicleDeductible(r, i, 'collDeductible').kind === 'amount'
  );
}

/**
 * Format a vehicle's Comprehensive or Collision deductible into GEICO PA's exact dropdown option
 * (`I decline` or `$X deductible`, stripping ` w/$50 Glass` for `$100/$250/$500/$1,000`, D15).
 * Unoffered deductibles (`$750`, `$2,000`, `$2,000 w/$50 Glass`) stay with the agent.
 * @param {ClientRecord} r
 * @param {number} i
 * @param {'compDeductible' | 'collDeductible'} field
 */
function geicoVehicleDeductible(r, i, field) {
  const res = resolveVehicleDeductible(r, i, field);
  if (res.kind === 'ignore') return { ...derivedAnswer(null), ignore: true };
  if (res.kind === 'none') return { ...derivedAnswer('I decline'), ignore: false };
  if (res.kind === 'missing') return { ...needsFact(res.note), ignore: false };
  const base = stripGlassDeductible(res.raw);
  if (base && GEICO_DEDUCTIBLES.has(base)) {
    return { ...derivedAnswer(`${base} deductible`), ignore: false };
  }
  const label = field === 'compDeductible' ? 'Comprehensive' : 'Collision';
  return {
    ...needsFact(
      `Vehicle ${i + 1}: ${label} deductible "${res.raw}" isn't offered on GEICO — pick a deductible.`,
    ),
    ignore: false,
  };
}

/** @param {number} i @returns {CarrierRule[]} */
function quoteSummaryVehicleRules(i) {
  const row = i + 1;
  /**
   * @param {'Comprehensive' | 'Collision'} coverage
   * @param {'compDeductible' | 'collDeductible'} field
   * @returns {CarrierRule}
   */
  const deductible = (coverage, field) => ({
    concept: 'coverage.comp-coll',
    steps: [QUOTE_SUMMARY],
    label: `^${coverage}\\b`,
    row,
    control: 'select',
    name: `Vehicle ${row}: ${coverage} deductible`,
    kind: 'choice',
    replace: true,
    ignore: (r) => geicoVehicleDeductible(r, i, field).ignore,
    ...answerFields((r) => geicoVehicleDeductible(r, i, field)),
  });
  return [
    deductible('Comprehensive', 'compDeductible'),
    deductible('Collision', 'collDeductible'),
    {
      concept: 'coverage.roadside',
      steps: [QUOTE_SUMMARY],
      label: '^Emergency Road Service\\b',
      row,
      control: 'select',
      name: `Vehicle ${row}: Emergency Road Service (standard: I accept on full-coverage vehicles)`,
      kind: 'choice',
      replace: true,
      ignore: (r) => !isFullCoverageVehicle(r, i),
      source: 'standard',
      tni: 'geico-pa.full-coverage-ers',
      value: (r) => (isFullCoverageVehicle(r, i) ? 'I accept this coverage' : null),
      choiceAliases: ['I accept'],
    },
    {
      concept: 'coverage.rental',
      steps: [QUOTE_SUMMARY],
      label: '^Rental Reimbursement\\b',
      row,
      control: 'select',
      name: `Vehicle ${row}: Rental Reimbursement (standard: $50/day, $1,500 max on full-coverage vehicles)`,
      kind: 'choice',
      replace: true,
      ignore: (r) => !isFullCoverageVehicle(r, i),
      source: 'standard',
      tni: 'geico-pa.full-coverage-rental',
      value: (r) => (isFullCoverageVehicle(r, i) ? '$50/day, $1,500 max per claim' : null),
    },
  ];
}

/** @returns {CarrierRule[]} */
export function quoteSummaryRules() {
  const liability = (/** @type {ClientRecord} */ r) =>
    parseSplitLiability(r?.coverage?.liabilityLimit);
  const offered = (/** @type {ClientRecord} */ r) => {
    const { kind } = liability(r);
    return kind === 'split' || kind === 'state-min';
  };
  const limitKind = (/** @type {ClientRecord} */ r) =>
    liability(r).kind === 'state-min' ? 'pick-not' : 'choice';
  /** @param {'bi' | 'pd'} part */
  const limit = (part) => (/** @type {ClientRecord} */ r) => {
    const parsed = liability(r);
    if (parsed.kind === 'split') return parsed[part];
    if (parsed.kind === 'state-min') return { not: '^(?:please select|select|i decline|none)$' };
    return null;
  };
  /**
   * @param {'bi' | 'pd'} part
   * @param {string} coverage
   * @param {string} name
   * @returns {CarrierRule}
   */
  const liabilityRule = (part, coverage, name) => ({
    concept: 'coverage.liability',
    steps: [QUOTE_SUMMARY],
    label: `^${coverage}\\b`,
    control: 'select',
    name,
    replace: true,
    kind: limitKind,
    source: (r) => (offered(r) ? 'derived' : 'fact'),
    value: limit(part),
    note: (r) => {
      const raw = r?.coverage?.liabilityLimit;
      if (offered(r)) return null;
      return raw
        ? `Liability limit "${raw}" isn't a split limit offered by GEICO PA — select ${coverage}.`
        : 'Requested liability limit is blank on the intake.';
    },
  });
  /**
   * @param {string} concept
   * @param {'bi' | 'pd'} part
   * @param {string} coverage
   * @param {string} name
   * @returns {CarrierRule}
   */
  const uninsuredRule = (concept, part, coverage, name) => ({
    concept,
    steps: [QUOTE_SUMMARY],
    label: `^${coverage}\\b`,
    control: 'select',
    name,
    replace: 'lower',
    kind: limitKind,
    ignore: (r) => !offered(r),
    source: 'derived',
    value: limit(part),
  });
  return [
    {
      concept: 'quote.disclosure',
      steps: [QUOTE_SUMMARY],
      field: 'PrimaryHeader',
      name: 'Customer advised acknowledgement (standard: checked)',
      kind: 'bool',
      source: 'standard',
      tni: 'geico-pa.acknowledgements',
      value: () => true,
    },
    liabilityRule('bi', 'Bodily Injury Liability', 'Bodily Injury Liability (BI)'),
    liabilityRule('pd', 'Property Damage Liability', 'Property Damage Liability (PD)'),
    {
      concept: 'coverage.medpay',
      steps: [QUOTE_SUMMARY],
      label: '^Medical Payments\\b',
      control: 'select',
      name: 'Medical Payments (keep GEICO default)',
      ignore: true,
    },
    // A1: Lower UMBI/UMPD to match BI/PD only when GEICO's current limit strictly exceeds the
    // requested BI/PD (replace: 'lower' never raises UMBI/UMPD and never turns "I decline" into coverage).
    uninsuredRule(
      'coverage.um',
      'bi',
      'Uninsured Motorist Bodily Injury',
      'Uninsured Motorist Bodily Injury (lower to match BI when higher)',
    ),
    uninsuredRule(
      'coverage.umpd',
      'pd',
      'Uninsured Motorist Property Damage',
      'Uninsured Motorist Property Damage (lower to match PD when higher)',
    ),
    {
      concept: 'coverage.policy-addons',
      steps: [QUOTE_SUMMARY],
      label: '^Purchased Claim Forgiveness\\b',
      control: 'select',
      name: 'Purchased Claim Forgiveness (standard: I decline)',
      kind: 'choice',
      source: 'standard',
      tni: 'geico-pa.claim-forgiveness',
      replace: true,
      value: () => 'I decline',
    },
    ...Array.from({ length: MAX_VEHICLES }, (_, i) => quoteSummaryVehicleRules(i)).flat(),
  ];
}
