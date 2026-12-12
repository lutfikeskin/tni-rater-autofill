// @vitest-environment node
import { readFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { expect, test } from 'vitest';
import { RATERS } from '../../../src/carriers.js';
import { readIntake } from '../../../src/intake-forms.js';
import { readIntakeFields } from '../../../src/intake.js';
import { buildPlan } from '../../../src/plan.js';
import { set } from '../../../src/shared/record-paths.js';

async function fixture(file) {
  const bytes = new Uint8Array(readFileSync(`test/fixtures/${file}`));
  const result = readIntake(await readIntakeFields(pdfjs, bytes), {
    today: new Date('2026-09-30'),
  });
  if ('error' in result) throw new Error(result.error);
  return /** @type {import('../../../types.js').ClientRecord} */ (result.record);
}

function plan(record, id) {
  const carrier = RATERS.find((c) => c.id === id);
  if (!carrier) throw new Error(`missing carrier ${id}`);
  return buildPlan(record, carrier, { drivers: 0, vehicles: 0, trailers: 0 });
}

const equipment = [
  { id: 'progressive', name: /^Vehicle has no equipment/, values: [true, true, false] },
  { id: 'amwins', name: /^Permanently attached equipment/, values: [false, false, null] },
  { id: 'geico', name: /^Customization value /, values: [0, 0, 5000] },
];

for (const { id, name, values } of equipment) {
  test(`${id} distinguishes missing, zero and positive equipment evidence`, async () => {
    const record = await fixture('sample-intake-2026-10.pdf');
    record.vehicles = record.vehicles.slice(0, 1);
    for (const [i, amount] of [null, 0, 5000].entries()) {
      set(record, 'operations.equipVehicle', amount);
      const field = plan(record, id).find((s) => name.test(s.name));
      if (!field || field.kind === 'action') throw new Error(`missing equipment answer for ${id}`);
      expect(field).toMatchObject({
        value: values[i],
        source: amount === null ? 'standard' : 'derived',
        standard: amount === null,
        ignore: false,
      });
      if (id === 'amwins' && amount === 5000) {
        expect(field).toMatchObject({ note: expect.stringMatching(/5,?000/) });
      }
    }
  });
}

const discounts = [
  { path: 'goodStudent', name: 'good student' },
  { path: 'distantStudent', name: 'student away from home', progressive: 'distant student' },
  { path: 'matureCourse', name: 'defensive driver course', progressive: 'mature driver course' },
];

for (const id of ['geico-pa', 'progressive-pa']) {
  test(`${id} ties each discount to the right intake box and driver`, async () => {
    const record = await fixture('personal-auto/intake-current.pdf');
    for (const { path } of discounts) {
      set(record, `drivers[0].${path}`, null);
      set(record, `drivers[1].${path}`, true);
    }
    for (const field of discounts) {
      for (const value of [true, false, null]) {
        set(record, `drivers[0].${field.path}`, value);
        const steps = plan(record, id);
        for (const box of discounts) {
          const label = id === 'progressive-pa' ? (box.progressive ?? box.name) : box.name;
          for (const driver of [1, 2]) {
            const yes = driver === 2 || (field === box && value === true);
            const match = steps.find((s) => s.name === `Driver ${driver}: ${label}`);
            expect(match).toMatchObject({
              value: yes ? 'Yes' : 'No',
              source: yes ? 'derived' : 'standard',
              standard: !yes,
              ignore: false,
            });
          }
        }
      }
    }
  });
}
