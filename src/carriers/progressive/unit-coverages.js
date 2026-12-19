// @ts-check
import { STANDARDS, usd } from '../../standards.js';
import { rental, medPay, RENTAL, MED_PAY, vehicleRow, deductibleRule } from './amounts.js';
import { trailerValueNote, trailerEquipment, trailerEquipmentSource } from './ownership.js';
import { onPage } from './pages.js';

/** @import { CarrierRule } from '../../../types.js' */

/** @type {CarrierRule[]} */
export const physicalDamageRules = [
  // SC (2026-10-07) lists comprehensive with a $0 glass deductible ("$1,000 Deductible w/ $0
  // Glass Deductible"): the same deductible.
  // TNI's standard deductibles (the intake has no deductible field).
  deductibleRule(
    { q: '1FCD', field: 'ComprehensiveInput.Deductible' },
    'compDeductible',
    'vehicle',
  ),
  deductibleRule({ q: '1FD2', field: 'CollisionInput.Deductible' }, 'collDeductible', 'vehicle'),
  {
    concept: 'coverage.rental',
    q: '1FF2',
    tni: 'progressive.rental',
    source: 'standard',
    field: 'RentalInput.Limit',
    name: `Rental reimbursement (standard: ${usd(STANDARDS.rental.perDay)}/day, ${usd(STANDARDS.rental.max)} max)`,
    kind: 'choice',
    value: () => RENTAL,
    ...vehicleRow,
    std: {
      id: 'rental',
      write: rental,
      name: (r) => `Rental reimbursement (standard: ${usd(r.perDay)}/day, ${usd(r.max)} max)`,
    },
  },
  // Offered for a truck tractor next to Rental reimbursement (FL, 2026-10-05). TNI: Not selected.
  {
    concept: 'coverage.rental-downtime',
    q: '1FF9',
    tni: 'progressive.rental-downtime',
    source: 'standard',
    field: 'RentalWithDTInput.Limit',
    name: 'Rental with downtime (TNI: Not selected)',
    kind: 'choice',
    value: () => 'Not selected',
    ...vehicleRow,
  },
  {
    concept: 'coverage.roadside',
    q: '2000',
    tni: 'progressive.roadside',
    source: 'standard',
    field: 'RoadsideInput.Limit',
    name: 'Roadside / towing (first selected option)',
    kind: 'selected-option',
    value: () => 'Selected',
    ...vehicleRow,
  },
  {
    concept: 'coverage.fire-theft',
    q: '200F',
    tni: 'progressive.fire-theft',
    source: 'standard',
    field: 'FireAndTheftInput.Deductible',
    name: 'Additional fire / theft coverage (standard: Not selected)',
    kind: 'choice',
    value: () => 'Not selected',
    ...vehicleRow,
  },
  // One per vehicle (UT 2026-10-07: two vehicles, two rows, no caption on either).
  {
    concept: 'coverage.umpd',
    q: '1FDD',
    tni: 'progressive.umpd',
    source: 'standard',
    field: 'UMPDInput.Limit',
    ask: 'UMPDInput.Limit',
    name: 'UMPD limit (standard: Not selected)',
    kind: 'choice',
    value: () => 'Not selected',
    scope: 'vehicle',
  },
  // Policy-level UMPD Added On / Reduced Limit (GA; TNI, 2026-11-25, W49-17): Not selected when
  // offered, else leave to the agent with a note rather than inventing a deductible.
  {
    concept: 'coverage.umpd',
    tni: 'progressive.umpd',
    source: 'standard',
    field: 'LineInput.UMPDAddedOnReducedLimit',
    // TX also captions this property damage field "Uninsured Motorist Bodily Injury".
    fieldAliases: ['LineInput.UMPDLimit'],
    ask: 'Uninsured Motorist Property Damage',
    name: 'UMPD limit (standard: Not selected when offered)',
    kind: 'choice',
    value: () => 'Not selected',
    scope: 'policy',
    unofferedNote:
      'Progressive does not offer "Not selected" for Uninsured Motorist Property Damage here: choose the deductible yourself.',
  },
  // Per-vehicle medical payments ("$… per person"; the column is labelled with the vehicle):
  // $5,000 wherever Progressive offers it (TNI, 2026-10-26, W44-26).
  {
    concept: 'coverage.medpay',
    q: '1FE4',
    tni: 'progressive.medpay',
    source: 'standard',
    field: 'MedicalPaymentInput.Limit',
    name: `Medical payments per person (standard: ${usd(STANDARDS.medPay)})`,
    kind: 'choice',
    value: () => MED_PAY,
    ...vehicleRow,
    std: {
      id: 'medPay',
      write: medPay,
      name: (a) => `Medical payments per person (standard: ${usd(a)})`,
    },
  },
];

/** @type {CarrierRule[]} */
export const trailerCoverageRules = [
  // Trailer rows on Rates ("2019 Wilson", TNI 2026-10-07): comprehensive and collision $1,000,
  // rental and fire / theft not selected, no equipment and the trailer's value as on Add Trailer.
  // They carry the vehicle rows' data-model names: each row is found by its trailer's year, make
  // and model, on this page only.
  ...onPage('CoveragesRates', [
    deductibleRule(
      { q: 'TR1FCD', field: 'ComprehensiveInput.Deductible' },
      'compDeductible',
      'trailer',
    ),
    deductibleRule(
      { q: 'TR1FD2', field: 'CollisionInput.Deductible' },
      'collDeductible',
      'trailer',
    ),
    {
      concept: 'coverage.rental',
      q: 'TR1FF2',
      tni: 'progressive.trailer-row',
      source: 'standard',
      field: 'RentalInput.Limit',
      name: 'Trailer rental reimbursement (standard: Not selected)',
      kind: 'choice',
      value: () => 'Not selected',
    },
    {
      concept: 'coverage.fire-theft',
      q: 'TR200F',
      tni: 'progressive.trailer-row',
      source: 'standard',
      field: 'FireAndTheftInput.Deductible',
      name: 'Trailer fire / theft (standard: Not selected)',
      kind: 'choice',
      value: () => 'Not selected',
    },
    {
      concept: 'trailer.equipment',
      q: 'TR2CE0',
      source: 'derived',
      field: 'RiskInput.PAValue',
      ask: 'What is the value of the permanently attached equipment?',
      name: 'Trailer equipment value (from the intake)',
      kind: 'money',
      value: trailerEquipment,
      ignore: (r) => trailerEquipment(r) == null,
    },
    {
      concept: 'trailer.equipment',
      q: 'TR2CE3',
      tni: 'progressive.trailer-row',
      source: trailerEquipmentSource,
      field: 'RiskInput.PAValueIndicator',
      ask: 'Trailer has no equipment',
      name: 'Trailer has no equipment (standard when the intake gives no value)',
      kind: 'bool',
      value: (r) => trailerEquipment(r) == null,
    },
    {
      concept: 'trailer.value',
      q: 'TR2CE8',
      field: 'RiskInput.NonPAValue',
      ask: 'If this trailer was sold today, how much would it be worth (excluding any permanently attached equipment)?',
      path: 'trailers[].value',
      name: 'Trailer value if sold today',
      note: trailerValueNote,
    },
  ]).map(/** @returns {CarrierRule} */ (rule) => ({ ...rule, scope: 'trailer', pageOnly: true })),
];
