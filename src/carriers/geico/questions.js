// @ts-check
import { otherNotes } from '../../util.js';

/** @import { CarrierRule } from '../../../types.js' */

// A step's rules (the whole step, or one form of it with `form`).
/**
 * @param {string | string[]} steps
 * @param {CarrierRule} form
 * @param {CarrierRule[]} rules
 * @returns {CarrierRule[]}
 */
export const on = (steps, form, rules) =>
  rules.map((rule) => ({ steps: [].concat(steps), ...form, ...rule }));
// Facts the intake doesn't supply are the agent's (plan.js: `source: 'fact'` is never filled); with
// no note the panel says "<name> isn't on the intake: answer it yourself."
/**
 * @param {string} concept
 * @param {string} field
 * @param {string} name
 * @param {CarrierRule} [more]
 * @returns {CarrierRule}
 */
export const fact = (concept, field, name, more = {}) => ({
  concept,
  field,
  name,
  source: 'fact',
  ...more,
});
export const quote = (v, n = 60) => `"${String(v).trim().slice(0, n)}"`;
// A rule without a record path is named by its data-model name (its path geico.q<name>, which
// logs and reviews read), with a suffix where one name is two questions.
/** @param {CarrierRule[]} rules @returns {CarrierRule[]} */
export const named = (rules) =>
  rules.map(
    /** @returns {CarrierRule} */ (rule) =>
      rule.path || rule.q || !rule.field ? rule : { ...rule, q: rule.field },
  );

// The first line of the intake's notes (the claims box's other lines, the Additional Notes box)
// that matches. It explains why the agent must decide whether a TNI standard applies.
export const notesLine = (words) => (r) =>
  String(otherNotes(r) ?? '')
    .split('\n')
    .map((s) => s.trim())
    .find((s) => words.test(s))
    ?.slice(0, 80) ?? null;
// A yes/no question TNI answers No when the intake is silent (TNI, 2026-10-21, W43-34: "No unless the
// intake says otherwise"): the intake's own answer when it gives one; none, and something on the
// intake pointing the other way (`otherwise`: what it says, or null), is the agent's, with it quoted.
export const noUnless = (answer, otherwise) => ({
  value: (r) => (typeof answer(r) === 'boolean' ? answer(r) : otherwise(r) ? null : false),
  source: (r) => (typeof answer(r) === 'boolean' ? 'intake' : otherwise(r) ? 'fact' : 'standard'),
});
