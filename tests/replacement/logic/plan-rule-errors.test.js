// Replaces test/plan-rule-errors.test.mjs tests at lines 86: a rule that throws in the panel's own
// plan (planFor, and a fill) and the event the usage log gets, instead of the two files' text.
import { afterEach, expect, test } from 'vitest';
import { amwins } from '../../../src/carriers/amwins.js';
import { geico } from '../../../src/carriers/geico.js';
import { progressive } from '../../../src/carriers/progressive.js';
import { eventsOf } from '../panel/harness.js';
import { closePanels, filledFrame, quotePanel } from './panel-helpers.js';

afterEach(closePanels);

/** The carrier with one rule's value throwing, and that rule. @param {import('../../../types.js').CarrierConfig} carrier */
function broken(carrier) {
  const at = carrier.rules.findIndex(
    (r) => typeof r.value === 'function' && !r.repeat && !r.scope && r.concept,
  );
  const rule = carrier.rules[at];
  const boom = () => {
    throw new Error('a record shape the rule did not expect');
  };
  return {
    rule,
    carrier: {
      ...carrier,
      rules: carrier.rules.map((r, i) => (i === at ? { ...r, value: boom } : r)),
    },
  };
}

test('the panel logs a rule error as a client_error naming the rule (part 1)', async () => {
  for (const plain of [progressive, amwins, geico]) {
    const { rule, carrier } = broken(plain);
    const { state, logged, pass } = await quotePanel({ carrier });
    const { planFor } = await import('../../../sidepanel/panel/plan-for.js');
    const steps = planFor(state.intake.record, carrier, {}).filter(
      (s) => 'ruleError' in s && s.ruleError,
    );
    expect(steps, carrier.id).toHaveLength(1);
    await pass();
    const errors = eventsOf(logged, 'client_error');
    expect(errors, carrier.id).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      type: 'client_error',
      where: 'plan',
      error: 'a record shape the rule did not expect',
      carrier: carrier.id,
      concept: rule.concept,
    });
    expect(errors[0].q ?? null, `${carrier.id}: its question`).toBe(rule.q ?? null);
    // The next plan tells it again: it is logged once.
    planFor(state.intake.record, carrier, {});
    await pass();
    expect(eventsOf(logged, 'client_error')).toHaveLength(1);
  }
});

test('the panel logs a rule error as a client_error naming the rule (part 2)', async () => {
  const { rule, carrier } = broken(progressive);
  const panel = await quotePanel({ carrier });
  /** @type {{ ruleError?: boolean, manualOnly?: boolean }[]} */
  let given = [];
  panel.page.kit.fill = (/** @type {typeof given} */ plan) => {
    given = plan;
    return filledFrame({});
  };
  await panel.finish(panel.fill.fillPage());
  expect(given.filter((s) => s.ruleError).map((s) => s.manualOnly)).toEqual([true]);
  expect(
    eventsOf(panel.logged, 'client_error').map((e) => [e.where, e.carrier, e.concept, e.page]),
  ).toEqual([['plan', 'progressive', rule.concept, 'AddVehicle']]);
});
