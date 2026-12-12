// Replaces test/usage.test.mjs tests at lines 101, 130: the panel's fills and corrections run for
// real and read from the usage log, instead of the call sites' text in coordinator.js, fill.js,
// plan-for.js, core.js and record.js (the events by themselves: usage.test.js).
import { afterEach, expect, test } from 'vitest';
import { progressive } from '../../../src/carriers/progressive.js';
import { buildPlan } from '../../../src/plan.js';
import { eventsOf } from '../panel/harness.js';
import { closePanels, filledFrame, progressiveUrl, quotePanel, recordOf } from './panel-helpers.js';

afterEach(closePanels);

/** A plan's step as these tests read it. @typedef {{ id: string, path?: string | null, value?: unknown, concept?: string | null, tni?: string | null, edited?: boolean }} Step */

// Audit 2026-11-07, DATA-10. The panel gives fillEvents the plan the fill was given, at every fill it
// logs: the agent's, a follow-up that answered, and one that answered nothing.
test("a fill_field names its rule's concept and TNI entry from the plan it was given (part 2)", async () => {
  const panel = await quotePanel({ carrier: progressive, switches: { autoFollowUps: true } });
  const { state, page, logged, finish, pass, fill, coordinator } = panel;
  /** What the page's kit does with the plan's step that has a TNI entry. @type {(x: object) => Record<string, unknown>} */
  let frameOf = () => ({});
  /** The plans given, each with the step answered from it. @type {Step[]} */
  const steps = [];
  page.kit.fill = (/** @type {Step[]} */ plan) => {
    const step = /** @type {Step} */ (plan.find((s) => s.tni && s.concept));
    steps.push(step);
    return filledFrame(
      frameOf({
        stepId: step.id,
        key: `k${steps.length}`,
        label: 'Question',
        controlKind: 'select',
        shown: 'No',
        path: step.path,
      }),
    );
  };
  const said = () => eventsOf(logged, 'fill_field').map((e) => [e.key, e.result, e.concept, e.tni]);
  const of = (/** @type {number} */ i, /** @type {string} */ result) => [
    `k${i + 1}`,
    result,
    steps[i].concept,
    steps[i].tni,
  ];

  frameOf = (x) => ({ filled: [x] });
  await finish(fill.fillPage());
  await pass();
  expect(steps).toHaveLength(1);
  expect(steps[0].concept && steps[0].tni, 'the step answered has both').toBeTruthy();
  expect(said()).toEqual([of(0, 'filled')]);
  expect(eventsOf(logged, 'fill_run').map((e) => e.auto)).toEqual([false]);

  // The automatic follow-up's answers.
  coordinator.scheduleAutoFill('AddVehicle');
  await pass(700);
  await finish(pass(2000));
  expect(steps).toHaveLength(2);
  expect(eventsOf(logged, 'fill_run').map((e) => e.auto)).toEqual([false, true]);
  expect(said()).toEqual([of(0, 'filled'), of(1, 'filled')]);

  // One that put nothing in but says something of Continue: its failed answer names its rule too.
  frameOf = (x) => ({
    failed: [{ ...x, code: 'answer.not-kept', reason: 'the page did not keep the answer' }],
    unlisted: true,
  });
  coordinator.scheduleAutoFill('AddVehicle');
  await pass(700);
  await finish(pass(2000));
  expect(steps).toHaveLength(3);
  expect(eventsOf(logged, 'fill_run')).toHaveLength(3);
  expect(said()).toEqual([of(0, 'filled'), of(1, 'filled'), of(2, 'failed')]);
  expect(state.filling).toBe(false);
});

// Audit 2026-11-07, DATA-14.
test("a fill_field says when its answer read the agent's correction, and the panel tells the plan (part 2)", async () => {
  const record = recordOf({ claims: { hasClaims: false, text: 'Clean MVR', notes: null } });
  const panel = await quotePanel({
    carrier: progressive,
    record,
    url: progressiveUrl('AddDriver'),
  });
  const { state, page, logged, finish, pass, fill } = panel;
  const { planFor } = await import('../../../sidepanel/panel/plan-for.js');
  const { agentEdit } = panel.record;
  const edited = (/** @type {import('../../../types.js').ClientRecord} */ r) => [
    ...new Set(
      /** @type {Step[]} */ (planFor(r, progressive, {}))
        .filter((s) => s.edited)
        .map((s) => s.path),
    ),
  ];
  expect(edited(state.intake.record), 'nothing corrected').toEqual([]);

  // A correction in the panel marks the steps that read it, for this intake's record only.
  await finish(agentEdit('drivers[0].dob', '02/03/1985', 'date'));
  expect(state.intake.agentEdited).toEqual(['drivers[0].dob']);
  const reading = (/** @type {string[]} */ paths) => [
    ...new Set(
      /** @type {Step[]} */ (buildPlan(state.intake.record, progressive, {}, { edited: paths }))
        .filter((s) => s.edited)
        .map((s) => s.path),
    ),
  ];
  expect(edited(state.intake.record)).toContain('drivers[0].dob');
  expect(edited(state.intake.record)).toEqual(reading(['drivers[0].dob']));
  expect(
    edited(structuredClone(state.intake.record)),
    "another record is not this intake's",
  ).toEqual([]);

  // Filled: the answer that read the correction is logged as the agent's.
  page.kit.fill = (/** @type {Step[]} */ plan) =>
    filledFrame({
      filled: plan
        .filter(
          (s) =>
            s.value != null &&
            ['drivers[0].dob', 'drivers[0].licenseNumber'].includes(s.path ?? ''),
        )
        .map((s) => ({
          stepId: s.id,
          key: s.path,
          label: 'Question',
          controlKind: 'text',
          source: 'intake',
          path: s.path,
          shown: 'x',
          ...(s.edited ? { edited: true } : {}),
        })),
    });
  await finish(fill.fillPage());
  await pass();
  const fields = eventsOf(logged, 'fill_field').map((e) => [e.path, e.edited]);
  expect(fields).toContainEqual(['drivers[0].dob', true]);
  expect(fields).toContainEqual(['drivers[0].licenseNumber', undefined]);

  // CodeRabbit on #480: a value recomputed from the correction (claims box -> any claims) counts too.
  await finish(agentEdit('claims.text', 'Yes - 1 accident 2024', 'text'));
  expect(state.intake.record.claims.hasClaims).toBe(true);
  expect(state.intake.agentEdited).not.toContain('claims.hasClaims');
  expect(state.intake.agentDerived).toContain('claims.hasClaims');
  expect(edited(state.intake.record)).toContain('claims.hasClaims');
  expect(edited(state.intake.record)).toEqual(
    reading([...state.intake.agentEdited, ...state.intake.agentDerived]),
  );
});
