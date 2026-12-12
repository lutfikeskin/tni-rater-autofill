// @ts-check
import { driverFirstMiddle } from '../../products/personal-auto/answers.js';

/** @import { CarrierRule, ClientRecord } from '../../../types.js' */

/**
 * Read-only controls and carrier defaults stay exactly as the page presents them.
 * @param {string} step
 */
export function ignoredOn(step) {
  /**
   * @param {string} concept
   * @param {string} selector
   * @param {string} name
   * @returns {CarrierRule}
   */
  return function leaveAlone(concept, selector, name) {
    return { concept, steps: [step], selector, name, ignore: true };
  };
}

export const MAX_VEHICLES = 4;
export const MAX_DRIVERS = 5;

export const QUOTE_STEPS = [
  'Named Insured',
  'Products',
  'Household Members',
  'Additional Details',
  'Coverages',
  'Portfolio',
];

/**
 * The named insured and each household driver have the same four name controls.
 * Only additional rows can be missing. A middle initial and suffix are optional on both.
 * @param {'owner.name' | 'driver.name'} concept
 * @param {string} step
 * @param {string} prefix
 * @param {string} label
 * @param {(r: ClientRecord) => ReturnType<typeof import('../../products/personal-auto/answers.js').driverAt>} read
 * @param {(r: ClientRecord) => boolean} [missing]
 * @returns {CarrierRule[]}
 */
export function nameRules(concept, step, prefix, label, read, missing) {
  /** @param {string} id @param {string} part */
  function field(id, part) {
    return {
      concept,
      steps: [step],
      selector: prefix + id,
      name: label + part,
      source: /** @type {const} */ ('derived'),
    };
  }
  const required = missing ? { ignore: missing } : {};
  const middle = (/** @type {ClientRecord} */ r) => driverFirstMiddle(read(r)).middle;
  const suffix = (/** @type {ClientRecord} */ r) => read(r)?.suffix ?? null;
  return [
    {
      ...field('FirstName', 'first name'),
      value: (r) => driverFirstMiddle(read(r)).first,
      ...required,
    },
    {
      ...field('MiddleInitial', 'middle initial'),
      optional: true,
      value: middle,
      ignore: (r) => !middle(r),
    },
    {
      ...field('LastName', 'last name'),
      value: (r) => read(r)?.last ?? null,
      ...required,
    },
    {
      ...field('Suffix', 'suffix'),
      kind: 'choice',
      optional: true,
      value: suffix,
      ignore: (r) => !suffix(r),
    },
  ];
}
