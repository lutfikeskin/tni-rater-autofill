// @ts-check
import { STANDARDS, STANDARD_IDS, usd, usdK } from '../../standards.js';
import { dataId, VEHICLE_COVERAGES } from './rows.js';
import { standardNo } from './standard-no.js';

/** @import { CarrierRule } from '../../../types.js' */

// The amount on the page and the one in a changed standard use the same formatting.
/**
 * @param {'medPay' | 'compDeductible' | 'collDeductible'} id
 * @param {string} concept
 * @param {string} selector
 * @param {string} tni
 * @param {string} title
 * @returns {CarrierRule}
 */
function dollarChoice(id, concept, selector, tni, title) {
  const amount = STANDARD_IDS[id]();
  const name = (/** @type {number} */ a) => `${title} (standard: ${usd(a)})`;
  return {
    concept,
    selector,
    tni,
    name: name(amount),
    kind: 'choice',
    source: 'standard',
    value: () => usd(amount),
    std: { id, write: usd, name },
  };
}

// A UM limit as AmWINS lists it: $100K, and from a million $1M or $1.5M (captured layouts), never $1000K.
const umK = (/** @type {number} */ a) => (a >= 1_000_000 ? `$${a / 1_000_000}M` : usdK(a, 'K'));
// Vehicle Coverages: one row per vehicle (#vehicleCoveragesPanel, the same 0-based data-id as
// its vehicle's row), each with an "Exclude …" box per coverage. The boxes are found by their
// data-id; the label is the fallback, and the page misspells it (Exlude Towing & Labor, Exlucde
// Transportation Expense/ Rental Reimbursement). TNI: nothing is excluded. The intake has no
// per-vehicle (or per-coverage) answer for these six, so there is no client "not requested" to
// turn into an exclusion. "Exclude Waiver of Collision" only shows with waiver Yes (ours is No).
const EXCLUSIONS = [
  ['medicalPaymentExclude', 'Medical Payments', 'medical'],
  ['uninsuredMotoristsExclude', 'Uninsured Motorists', 'uninsured'],
  ['comprehensiveDeductibleExclude', 'Comprehensive', 'comprehensive'],
  ['collisionDeductibleExclude', 'Collision', 'collision'],
  ['towingAndLaborReimbursementExclude', 'Towing & Labor', 'towing'],
  ['transportationExpenseReimbursementExclude', 'Rental Reimbursement', 'transportation|rental'],
];

/** @type {CarrierRule[]} */
export const coverageRules = [
  // --- Coverages -------------------------------------------------------------------------------
  {
    concept: 'coverage.liability',
    name: 'CSL liability limit',
    label: '^csl liability limit$',
    path: 'coverage.autoLiabLimit',
  },
  // Uninsured motorists Yes at $100K, rental $40 a day ($1,200) and towing $75: TNI's (recorded
  // 2026-10-26, W44-32: "limits are fine"). Each `std` writes another amount the same way
  // (CarrierRule `std`; test/std-metadata.test.mjs holds it to the rule).
  {
    concept: 'coverage.um',
    tni: 'amwins.um',
    name: 'Uninsured motorists (standard: Yes)',
    label: '^uninsured motorists$',
    kind: 'bool',
    source: 'standard',
    value: () => true,
  },
  {
    concept: 'coverage.rental',
    tni: 'amwins.rental',
    name: `Rental reimbursement (standard: ${usd(STANDARDS.rental.perDay)}/day, ${usd(STANDARDS.rental.max)})`,
    label: 'transportation expense|rental reimbursement',
    kind: 'choice',
    source: 'standard',
    value: () => `${usd(STANDARDS.rental.perDay)} day / ${usd(STANDARDS.rental.max)} total`,
    std: {
      id: 'rental',
      write: (r) => `${usd(r.perDay)} day / ${usd(r.max)} total`,
      name: (r) => `Rental reimbursement (standard: ${usd(r.perDay)}/day, ${usd(r.max)})`,
    },
  },
  {
    concept: 'coverage.um',
    selector: '#uninsuredMotoristsLimit',
    tni: 'amwins.um',
    name: `UM limit (standard: ${usdK(STANDARDS.umCsl, 'K')})`,
    kind: 'choice',
    source: 'standard',
    value: () => usdK(STANDARDS.umCsl, 'K'),
    std: { id: 'umCsl', write: (a) => umK(a), name: (a) => `UM limit (standard: ${umK(a)})` },
  },
  dollarChoice(
    'medPay',
    'coverage.medpay',
    '#medicalPayment',
    'amwins.medpay-pip',
    'Medical payments',
  ),
  dollarChoice(
    'compDeductible',
    'coverage.comp-coll',
    '#comprehensiveDeductible',
    'amwins.comp-coll',
    'Comprehensive deductible',
  ),
  dollarChoice(
    'collDeductible',
    'coverage.comp-coll',
    '#collisionDeductible',
    'amwins.comp-coll',
    'Collision deductible',
  ),
  standardNo(
    'coverage.waiver-of-collision',
    'amwins.waiver-collision',
    'Waiver of collision',
    '^has waiver of collision$',
  ),
  {
    concept: 'coverage.roadside',
    selector: '#towingAndLaborReimbursement',
    tni: 'amwins.towing',
    name: 'Towing and labor (standard: $75)',
    kind: 'choice',
    source: 'standard',
    value: () => '$75',
  },
  // PIP: No whenever Medical Payments is offered, which on AmWINS is always (the Coverages step
  // has #medicalPayment, $5,000 above; TNI, 2026-10-26, W44-26). The page pre-selects Yes, so ours
  // replaces it. The limit box only shows with Yes. The same in every state, no-fault states (FL,
  // NY, MI) too: AmWINS, as the broker, picks the right coverage on its side when it prepares the
  // quote (TNI, 2026-10-26: answer to PR question).
  {
    concept: 'coverage.pip',
    tni: 'amwins.medpay-pip',
    name: 'Personal Injury Protection (standard: No, Medical Payments is offered)',
    label: '^personal injury protection$',
    kind: 'bool',
    source: 'standard',
    value: () => false,
    replace: true,
  },
  {
    concept: 'coverage.pip',
    selector: '#personalInjuryProtectionLimit',
    name: 'Personal Injury Protection limit (only with PIP Yes)',
    ignore: true,
  },
  // Liability auto symbol: 6 only.
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(
    /** @returns {CarrierRule} */ (n) => ({
      concept: 'coverage.auto-symbol',
      selector: `#autoSymbol${n}`,
      tni: 'amwins.auto-symbol',
      name: `Auto symbol ${n}${n === 6 ? ' (standard: 6)' : ' (standard: unticked)'}`,
      group: 'Liability coverage auto symbol',
      kind: 'bool',
      source: 'standard',
      value: () => n === 6,
    }),
  ),
  // Nothing is excluded, on every vehicle's row: one rule per box, repeated per vehicle by perRow.
  ...EXCLUSIONS.map(
    /** @returns {CarrierRule} */ ([id, title, topic]) => ({
      concept: 'coverage.exclusions',
      selector: dataId(id, VEHICLE_COVERAGES),
      tni: 'amwins.no-exclusions',
      name: `Exclude ${title} (standard: No, not excluded)`,
      label: `^ex\\w*de\\b.*(${topic})`,
      not: 'waiver',
      kind: 'bool',
      source: 'standard',
      value: () => false,
    }),
  ),
];
