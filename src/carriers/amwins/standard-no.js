// @ts-check

/** @import { CarrierRule } from '../../../types.js' */

// Every standard No keeps its own TNI decision and its exact label pattern.
/**
 * @param {string} concept
 * @param {string} tni
 * @param {string} question
 * @param {string} label
 * @returns {CarrierRule}
 */
export function standardNo(concept, tni, question, label) {
  return {
    concept,
    tni,
    name: `${question} (standard: No)`,
    label,
    kind: 'bool',
    source: 'standard',
    value: () => false,
  };
}
