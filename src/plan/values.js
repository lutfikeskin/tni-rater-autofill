// @ts-check
import { listOf } from '../shared/record-paths.js';
/** @import { ActiveUnits, CarrierRule, ClientRecord, ClientValue } from '../../types.js' */

export const withIndex = (path, active) => {
  const list = listOf(path);
  return list ? path.replace('[]', `[${active[list] ?? 0}]`) : path;
};

// Default only a missing literal. A computed value can deliberately return
// null or undefined. Field methods keep their rule as receiver. Action
// functions have always been called without a receiver.
/**
 * @param {ClientRecord} record
 * @param {ActiveUnits} active
 * @param {CarrierRule} [rule]
 */
export function clientValues(record, active, rule) {
  /**
   * @template T
   * @param {ClientValue<T>} value
   * @param {T} [fallback]
   * @returns {T}
   */
  return function read(value, fallback) {
    if (typeof value === 'function') return value.call(rule, record, active);
    if (fallback === undefined) return value;
    return value ?? fallback;
  };
}
