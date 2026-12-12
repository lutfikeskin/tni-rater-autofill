// @ts-check
import {
  answerFields,
  parseSplitLiability,
  resolveVehicleDeductible,
  vehicleAt,
} from '../../products/personal-auto/answers.js';
import { ignoredOn, MAX_VEHICLES } from './controls.js';

/** @import { CarrierRule, ClientRecord } from '../../../types.js' */

/**
 * Convert a parsed split BI limit (`'$25,000/$50,000'`) to Progressive PA's short-thousands form
 * (`'25/50'`), or null when it isn't a clean thousands split.
 * @param {string | null | undefined} bi
 * @returns {string | null}
 */
function shortSplitBi(bi) {
  const m = String(bi ?? '').match(/^\$([\d,]+)\/\$([\d,]+)$/);
  if (!m) return null;
  const a = Number(m[1].replace(/,/g, ''));
  const b = Number(m[2].replace(/,/g, ''));
  if (
    !Number.isFinite(a) ||
    !Number.isFinite(b) ||
    a <= 0 ||
    b <= 0 ||
    a % 1000 !== 0 ||
    b % 1000 !== 0
  )
    return null;
  return `${a / 1000}/${b / 1000}`;
}

const UM_BI_CONTROLS = /** @type {const} */ ([
  ['UMUIM', 'UM/UIM BI'],
  ['UMBI', 'UMBI'],
  ['UM', 'UM'],
  ['UIM', 'UIM'],
]);

/** @param {ClientRecord} r @param {number} i @param {'compDeductible' | 'collDeductible'} field */
function vehicleDeductible(r, i, field) {
  const d = resolveVehicleDeductible(r, i, field);
  return { value: d.raw, source: d.source, note: d.note, ignore: d.kind === 'ignore' };
}

const PC = 'CoveragesAA_PolicyCoverage_Embedded_Questions_List_';

/** @param {number} i @returns {CarrierRule[]} */
function coverageVehicleRules(i) {
  const leaveAlone = ignoredOn('Coverages');
  const p = `#CoveragesAA_Vehicles_List_${i}_Embedded_Questions_List_`;
  const missing = (/** @type {ClientRecord} */ r) => !vehicleAt(r, i);
  /**
   * @param {string} code
   * @param {string} coverage
   * @param {'compDeductible' | 'collDeductible'} field
   * @returns {CarrierRule}
   */
  const deductible = (code, coverage, field) => ({
    concept: 'coverage.comp-coll',
    steps: ['Coverages'],
    selector: `select${p}${code}`,
    name: `Vehicle ${i + 1}: ${coverage} deductible`,
    kind: 'choice',
    replace: true,
    ignore: (r) => vehicleDeductible(r, i, field).ignore,
    ...answerFields((r) => vehicleDeductible(r, i, field)),
  });
  return [
    leaveAlone('coverage.liability', `${p}veh_liab`, `Vehicle ${i + 1}: liability display`),
    // TNI standard (2026-12-08): lower UMUIM/UMBI/UM/UIM to match requested BI only when
    // Progressive's current limit strictly exceeds requested BI (never raises, never turns None
    // into coverage). Placed ahead of BIPD so UM/UIM lowers before BIPD narrows it.
    ...UM_BI_CONTROLS.flatMap(
      ([code, label]) =>
        /** @type {CarrierRule[]} */ ([
          {
            concept: 'coverage.um',
            steps: ['Coverages'],
            selector: `select${p}${code}`,
            name: `Vehicle ${i + 1}: ${label} (lower to match BI when higher)`,
            replace: 'lower',
            kind: (r) =>
              parseSplitLiability(r?.coverage?.liabilityLimit).kind === 'state-min'
                ? 'pick-not'
                : 'choice',
            ignore: (r) => {
              if (missing(r)) return true;
              const k = parseSplitLiability(r?.coverage?.liabilityLimit).kind;
              return k !== 'split' && k !== 'state-min';
            },
            source: 'derived',
            value: (r) => {
              const parsed = parseSplitLiability(r?.coverage?.liabilityLimit);
              if (parsed.kind === 'split') return shortSplitBi(parsed.bi) ?? parsed.bi;
              if (parsed.kind === 'state-min')
                return { not: '^(?:please select|select|i decline|none)$' };
              return null;
            },
            choiceAliases: (r) => {
              const parsed = parseSplitLiability(r?.coverage?.liabilityLimit);
              if (parsed.kind !== 'split' || !parsed.bi) return [];
              return shortSplitBi(parsed.bi) ? [parsed.bi] : [];
            },
          },
          leaveAlone('coverage.um', `input${p}${code}`, `Vehicle ${i + 1}: ${label} display`),
        ]),
    ),
    {
      concept: 'coverage.liability',
      steps: ['Coverages'],
      selector: `select${p}BIPD`,
      name: `Vehicle ${i + 1}: BI/PD liability limit`,
      kind: (r) =>
        /^state minimum/i.test(r?.coverage?.liabilityLimit ?? '') ? 'pick-not' : 'choice',
      replace: true,
      ignore: missing,
      source: (r) => (r?.coverage?.liabilityLimit ? 'derived' : 'fact'),
      value: (r) => {
        const lim = String(r?.coverage?.liabilityLimit ?? '').trim();
        if (!lim) return null;
        if (/^state minimum/i.test(lim)) return { not: '^(?:select|none)$' };
        return lim;
      },
      note: (r) =>
        r?.coverage?.liabilityLimit ? null : 'Requested liability limit is blank on the intake.',
    },
    leaveAlone('coverage.liability', `input${p}BIPD`, `Vehicle ${i + 1}: BI/PD display`),
    // D20 & D21: Leave Progressive's defaults untouched for UMPD, MEDPAY, RENT, ROADSD, Custom Parts, PAYOFF.
    leaveAlone('coverage.umpd', `${p}UMPD`, `Vehicle ${i + 1}: UMPD (keep Progressive default)`),
    leaveAlone(
      'coverage.medpay',
      `${p}MEDPAY`,
      `Vehicle ${i + 1}: Medical Payment (keep Progressive default)`,
    ),
    deductible('COMP', 'Comprehensive', 'compDeductible'),
    deductible('COLL', 'Collision', 'collDeductible'),
    leaveAlone(
      'coverage.comp-coll',
      `input${p}COLL`,
      `Vehicle ${i + 1}: Collision deductible (read-only)`,
    ),
    leaveAlone(
      'coverage.rental',
      `${p}RENT`,
      `Vehicle ${i + 1}: Rental (keep Progressive default)`,
    ),
    leaveAlone(
      'coverage.roadside',
      `${p}ROADSD`,
      `Vehicle ${i + 1}: Roadside (keep Progressive default)`,
    ),
    {
      concept: 'coverage.vehicle-protection',
      steps: ['Coverages'],
      selector: `select${p}PVP`,
      name: `Vehicle ${i + 1}: Progressive Vehicle Protection (standard: None)`,
      kind: 'choice',
      source: 'standard',
      tni: 'progressive-pa.pvp',
      replace: true,
      ignore: missing,
      value: () => 'None',
    },
    leaveAlone(
      'coverage.vehicle-protection',
      `input${p}PVP`,
      `Vehicle ${i + 1}: Progressive Vehicle Protection (read-only)`,
    ),
    leaveAlone(
      'vehicle.equipment',
      `${p}veh_aoe_valu`,
      `Vehicle ${i + 1}: Custom Parts & Equipment (keep default)`,
    ),
    leaveAlone('coverage.loan-payoff', `${p}PAYOFF`, `Vehicle ${i + 1}: Payoff (keep default)`),
    {
      concept: 'quote.snapshot',
      steps: ['Coverages'],
      selector: `${p}SnapshotEnrollmentType`,
      name: `Vehicle ${i + 1}: Snapshot enrollment (standard: Do Not Participate)`,
      kind: 'choice',
      source: 'standard',
      tni: 'progressive-pa.snapshot',
      replace: true,
      ignore: missing,
      value: () => 'Do Not Participate',
    },
  ];
}

/** @returns {CarrierRule[]} */
export function coveragesAndPortfolioRules() {
  return [
    ...Array.from({ length: MAX_VEHICLES }, (_, i) => coverageVehicleRules(i)).flat(),
    {
      concept: 'coverage.policy-addons',
      steps: ['Coverages'],
      selector: `input[id^="${PC}AccidentForgiveness_"]`,
      name: 'Accident Forgiveness (standard: No)',
      kind: 'bool',
      source: 'standard',
      tni: 'progressive-pa.policy-addons',
      replace: true,
      value: () => false,
    },
    {
      concept: 'coverage.policy-addons',
      steps: ['Coverages'],
      selector: `input[id^="${PC}DeductibleSavingsBank_"]`,
      name: 'Deductible Savings Bank (standard: No)',
      kind: 'bool',
      source: 'standard',
      tni: 'progressive-pa.policy-addons',
      replace: true,
      value: () => false,
    },
    {
      concept: 'quote.payment',
      steps: ['Coverages'],
      selector: 'input[type="radio"][name="billplanGroup"]',
      name: 'Bill plan selection (standard: Pay With EFT)',
      kind: 'choice',
      source: 'standard',
      tni: 'progressive-pa.bill-plan',
      replace: true,
      value: () => 'Pay With EFT',
      choiceAliases: ['Pay With EFT From Checking', 'Pay With EFTFrom Checking'],
    },
    {
      concept: 'quote.print',
      steps: ['Portfolio'],
      selector: '[id^="Portfolio_"]',
      name: 'Portfolio print/selection checkboxes (agent decides)',
      kind: 'bool',
      ignore: true,
      every: true,
    },
  ];
}
