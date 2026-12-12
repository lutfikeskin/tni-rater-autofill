// @vitest-environment node
// Replaces test/usage.test.mjs tests at lines 101, 130: what the events and the plan say by
// themselves; the panel giving them the plan and the agent's edits is in usage-panel.test.js.
import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { expect, test } from 'vitest';
import { amwins } from '../../../src/carriers/amwins.js';
import { progressive } from '../../../src/carriers/progressive.js';
import { readIntakeFields } from '../../../src/intake.js';
import { normalizeIntake } from '../../../src/normalize.js';
import { buildPlan, redactionTerms } from '../../../src/plan.js';
import { fillEvents, redactor } from '../../../src/usage.js';

/** A plan's step as these tests read it. @typedef {{ id: string, path?: string | null, name?: string | null, concept?: string | null, tni?: string | null, standard?: boolean, edited?: boolean }} Step */
/** A logged event as these tests read it. @typedef {Record<string, unknown>} Logged */

const raw = await readIntakeFields(
  pdfjs,
  new Uint8Array(fs.readFileSync('test/fixtures/sample-intake.pdf')),
);
const result = normalizeIntake(raw, { today: new Date('2026-09-30') });
if ('error' in result) throw new Error(result.error);
const { record } = result;
const redact = redactor(redactionTerms(record));

/** @param {Parameters<typeof buildPlan>} args */
const planOf = (...args) => /** @type {Step[]} */ (buildPlan(...args));
/** The events of a fill whose one frame answered these. @param {object} frame @param {object} ctx */
const eventsFor = (frame, ctx) =>
  /** @type {Logged[]} */ (
    fillEvents(
      /** @type {Parameters<typeof fillEvents>[0]} */ ([frame]),
      /** @type {Parameters<typeof fillEvents>[1]} */ ({
        view: 't1',
        overwrite: false,
        ms: 1,
        redact,
        ...ctx,
      }),
    )
  );
/** @template T @param {T | undefined} x @returns {T} */
const found = (x) => {
  expect(x).toBeDefined();
  return /** @type {T} */ (x);
};

// Audit 2026-11-07, DATA-10: a step without a path or q has a path that is its place in the plan
// (amwins.q73 with one driver, amwins.q80 with two). Its fill_field says what the answer means, its
// rule's concept and TNI entry, which are the same in every quote.
test("a fill_field names its rule's concept and TNI entry from the plan it was given (part 1)", () => {
  const two = {
    ...record,
    drivers: [...record.drivers, { ...record.drivers[0], first: 'Second' }],
  };
  const gender = (/** @type {Step[]} */ plan) =>
    found(plan.find((s) => s.concept === 'driver.gender' || /gender/i.test(s.name ?? '')));
  const plan = planOf(record, amwins, {});
  const one = gender(plan);
  const other = gender(planOf(two, amwins, {}));
  expect(one.concept, 'AmWINS has a gender question with a concept').toBeTruthy();
  expect(one.concept).toBe(other.concept);
  const tnied = found(plan.find((s) => s.tni && s.concept));
  const frame = {
    filled: [
      {
        stepId: one.id,
        key: 'k1',
        label: 'Gender',
        controlKind: 'select',
        shown: 'MALE',
        path: one.path,
      },
      {
        stepId: tnied.id,
        key: 'k2',
        label: 'X',
        controlKind: 'select',
        shown: 'No',
        path: tnied.path,
      },
      { key: 'k3', label: 'No step' },
    ],
  };
  const [, a, b, c] = eventsFor(frame, { carrier: 'amwins', page: '/app', plan });
  expect(a.concept).toBe(one.concept);
  expect([b.concept, b.tni]).toEqual([tnied.concept, tnied.tni]);
  expect([c.concept, c.tni]).toEqual([undefined, undefined]);
  const [, without] = eventsFor(frame, { carrier: 'amwins', page: '/app' });
  expect(without.concept, 'no plan, no concept').toBe(undefined);
});

// Audit 2026-11-07, DATA-14: an answer from a value the agent corrected in the panel is logged as
// such, so the parser's accuracy isn't counted with the agent's corrections.
test("a fill_field says when its answer read the agent's correction, and the panel tells the plan (part 1)", () => {
  const where = { carrier: 'progressive', page: 'AddDriver' };
  const dob = (/** @type {number} */ i, extra = {}) => ({
    key: `k${i + 1}`,
    label: 'Date of birth',
    controlKind: 'text',
    source: 'intake',
    path: `drivers[${i}].dob`,
    ...extra,
  });
  const [, edited, plain] = eventsFor({ filled: [dob(0, { edited: true }), dob(1)] }, where);
  expect([edited.source, edited.edited]).toEqual(['intake', true]);
  expect(plain.edited).toBe(undefined);
  // CodeRabbit on #480: a failed answer isn't the agent's, even when its step read their correction.
  const [, failedEv] = eventsFor(
    { failed: [dob(0, { edited: true, code: 'answer.not-kept', reason: 'x' })] },
    where,
  );
  expect([failedEv.result, failedEv.edited]).toEqual(['failed', undefined]);
  const steps = planOf(record, progressive, {}, { edited: ['drivers[0].dob'] }).filter(
    (s) => s.path === 'drivers[0].dob',
  );
  expect(steps.length).toBeGreaterThan(0);
  expect(steps.every((s) => s.edited === true)).toBe(true);
  expect(
    planOf(record, progressive, {}).every((s) => !('edited' in s)),
    'no edits, no mark',
  ).toBe(true);
  // CodeRabbit on #480: a TNI standard never counts as the agent's edit.
  const cleared = structuredClone(record);
  cleared.claims = { ...(cleared.claims ?? {}), hasClaims: null };
  const fallback = planOf(cleared, progressive, {}, { edited: ['claims.hasClaims'] }).filter(
    (s) => s.standard && s.path === 'claims.hasClaims',
  );
  expect(fallback.length).toBeGreaterThan(0);
  expect(
    fallback.every((s) => !s.edited),
    'a standard is never marked edited',
  ).toBe(true);
});
