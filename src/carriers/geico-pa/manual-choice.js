// @ts-check

/** @import { CarrierRule, ClientRecord } from '../../../types.js' */

/**
 * A choice only the agent can make in a particular vehicle or driver column.
 * @param {string} step
 * @param {number} row
 * @param {string} unit
 * @param {(record: ClientRecord) => boolean} missing
 */
export function manualChoice(step, row, unit, missing) {
  /**
   * @param {string} concept
   * @param {string} field
   * @param {string} name
   * @param {string | ((record: ClientRecord) => string)} note
   * @param {(record: ClientRecord) => boolean} [ignore]
   * @returns {CarrierRule}
   */
  return function agentChoice(concept, field, name, note, ignore = missing) {
    return {
      concept,
      steps: [step],
      field,
      row,
      name: `${unit}: ${name}`,
      kind: 'choice',
      ignore,
      source: 'fact',
      note: typeof note === 'string' ? `${unit}: ${note}` : note,
    };
  };
}
