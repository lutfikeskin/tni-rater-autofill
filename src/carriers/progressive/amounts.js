// @ts-check
import { STANDARDS, usd, usdK } from '../../standards.js';

/** @import { CarrierRule } from '../../../types.js' */

// TNI's standard coverages (src/standards.js), as Progressive's options write them. The rules'
// `std` (CarrierRule `std`) write any amount the same way; test/std-metadata.test.mjs holds them to
// the rules.
// A million and up as Progressive lists it: "$1 million CSL" (captured layouts), not "$1000k CSL".
export const umCsl = (/** @type {number} */ a) =>
  a >= 1_000_000 ? `$${a / 1_000_000} million CSL` : `${usdK(a)} CSL`;
const deductible = (/** @type {number} */ a) => `${usd(a)} Deductible`;
export const rental = (/** @type {{ perDay: number, max: number }} */ r) =>
  `${usd(r.perDay)} per day, ${usd(r.max)} max`;
export const medPay = (/** @type {number} */ a) => `${usd(a)} per person`;
const glass = (/** @type {number} */ a) => [`${deductible(a)} w/ $0 Glass Deductible`];
export const UM_CSL = umCsl(STANDARDS.umCsl);
const DEDUCTIBLE = deductible(STANDARDS.deductible);
export const RENTAL = rental(STANDARDS.rental);
export const MED_PAY = medPay(STANDARDS.medPay);

// Vehicle rows are indexed by the active vehicle. Trailer rows get their page
// and scope together with the rest of the trailer controls at the call site.
/** @type {Pick<CarrierRule, 'scope' | 'scopeIndex'>} */
export const vehicleRow = { scope: 'vehicle', scopeIndex: (r, a) => a.vehicles ?? 0 };

/**
 * @param {{ q: string, field: string }} control
 * @param {'compDeductible' | 'collDeductible'} id
 * @param {'vehicle' | 'trailer'} unit
 * @returns {CarrierRule}
 */
export function deductibleRule({ q, field }, id, unit) {
  const comprehensive = id === 'compDeductible';
  const trailer = unit === 'trailer';
  const coverage = comprehensive ? 'Comprehensive' : 'Collision';
  const title = trailer ? `Trailer ${coverage.toLowerCase()}` : coverage;
  const name = (/** @type {number} */ amount) => `${title} deductible (standard: ${usd(amount)})`;
  return {
    concept: 'coverage.comp-coll',
    q,
    tni: trailer ? 'progressive.trailer-row' : 'progressive.deductibles',
    source: 'standard',
    field,
    name: name(STANDARDS.deductible),
    kind: 'choice',
    value: () => DEDUCTIBLE,
    ...(comprehensive ? { choiceAliases: () => glass(STANDARDS.deductible) } : {}),
    ...(trailer ? {} : vehicleRow),
    std: { id, write: deductible, name, ...(comprehensive ? { aliases: glass } : {}) },
  };
}
