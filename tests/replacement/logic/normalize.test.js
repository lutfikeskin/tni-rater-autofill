// @vitest-environment node
// Replaces test/normalize.test.mjs tests at lines 2399: each carrier's held rules are run and held to
// the shared wrapper's own answers, instead of a search of the carriers' text for a local copy.
import { expect, test } from 'vitest';
import { vehicleValueNote } from '../../../src/answers/vehicles.js';
import { amwins } from '../../../src/carriers/amwins.js';
import { geico } from '../../../src/carriers/geico.js';
import { progressive } from '../../../src/carriers/progressive.js';
import { ntlDotFilingsHold, ntlHeld, ntlHoldOr } from '../../../src/normalize.js';

/** @typedef {import('../../../types.js').ClientRecord} ClientRecord */

/** A record with only what these rules read. @param {Record<string, unknown>} coverage @param {Record<string, unknown>} [extra] @returns {ClientRecord} */
const recordWith = (coverage, extra = {}) =>
  /** @type {ClientRecord} */ (
    /** @type {unknown} */ ({
      applicant: { name: 'Synthetic Expediter LLC', dot: '1234567', mc: null },
      garaging: { state: 'TX' },
      operations: {
        businessClass: 'Expediter',
        whatHaul: 'General freight',
        radius: 'Unlimited',
        filingsRequired: true,
        filingsWhich: 'Federal Liability Filing',
      },
      drivers: [{}],
      vehicles: [{ value: 45000 }],
      trailers: [],
      trailerInfo: {},
      priorInsurance: [],
      coverage,
      claims: {},
      notes: {},
      ...extra,
    })
  );

// Both asked for, and NTL mentioned but not answered yet: the two reasons the questions are the agent's.
const BOTH = recordWith({ ntl: true, autoLiability: 'Yes' });
const UNDECIDED = recordWith(
  { ntl: null, autoLiability: 'Yes' },
  { claims: { text: 'Client wants NTL' } },
);
const FREE = recordWith({ ntl: false, autoLiability: 'Yes' });

/** A rule's part (its source or note) for a record. @param {unknown} part @param {ClientRecord} record */
const said = (part, record) => (typeof part === 'function' ? part(record, {}) : part) ?? null;
/** How a carrier's rule is named in these lists. @param {{ q?: string, field?: string, selector?: string, label?: string }} r */
const named = (r) => r.q ?? r.field ?? r.selector ?? r.label;

// The rules TNI's NTL hold covers on each carrier: its USDOT number, whether it has one, and filings.
const HELD = {
  progressive: ['1ED', '1F3', 'CA', 'FilingsInput.FederalOpAuthorityIndicator'],
  amwins: [
    '^filling required$',
    '#hasDotNumber',
    '#noNumber',
    '#dotNumber',
    '^federal bmc91$',
    '^federal liability mcs90$',
    '^federal cargo bmc32$',
  ],
  geico: [
    '#dashboard-usdot',
    '#start-quote-usdot',
    'GiveDepartmentOfTransportationNumber',
    'GiveFilingType',
    'GiveDepartmentOfTransportationNumberStatus',
    'GiveHasFilingsYesNo',
    'AddFilings.FederalLiability',
    'AddFilings.StateFiling',
  ],
};
// Of those, the intake's own USDOT number: no source of its own (it is the intake's), the note alone says the hold.
const NOTE_ONLY = [
  '1F3',
  '#dashboard-usdot',
  '#start-quote-usdot',
  'GiveDepartmentOfTransportationNumber',
];

// Audit 2026-11-07, CARR-02: the NTL hold wraps each carrier's USDOT and filings rules the same way,
// from one definition, so a fourth carrier can't copy a drifted one.
test("the NTL hold is one shared wrapper: held, the rule is the agent's with the hold's note; otherwise its own", () => {
  const held = /** @type {ClientRecord} */ (
    /** @type {unknown} */ ({ coverage: { ntl: true, autoLiability: 'Yes' } })
  );
  const free = /** @type {ClientRecord} */ (
    /** @type {unknown} */ ({ coverage: { ntl: false, autoLiability: 'Yes' } })
  );
  const source = (/** @type {ClientRecord} */ r, /** @type {{ vehicles?: number }} */ a) =>
    a?.vehicles === 1 ? 'derived' : 'standard';
  expect(ntlHeld(source)(held, {})).toBe('fact');
  expect(ntlHeld(source)(free, {})).toBe('standard');
  expect(ntlHeld(source)(free, { vehicles: 1 }), 'the unit reaches the rule').toBe('derived');
  expect(ntlHeld('derived')(free, {})).toBe('derived');
  expect(ntlHoldOr(() => 'own note')(held, {})).toMatch(/primary auto liability/);
  expect(ntlHoldOr(() => 'own note')(free, {})).toBe('own note');
  expect(ntlHoldOr()(free, {})).toBe(null);

  // Every carrier's held rules say exactly what the shared wrapper says, for both reasons, and
  // nothing of it on a quote the hold leaves alone.
  expect(ntlDotFilingsHold(BOTH)).not.toBe(ntlDotFilingsHold(UNDECIDED));
  expect(ntlDotFilingsHold(FREE)).toBe(null);
  for (const carrier of [progressive, geico, amwins]) {
    for (const [why, record] of /** @type {const} */ ([
      ['both asked for', BOTH],
      ['mentioned only', UNDECIDED],
    ])) {
      const hold = ntlHoldOr()(record, {});
      const rules = carrier.rules.filter((r) => said(r.note, record) === hold);
      expect(rules.map(named).sort(), `${carrier.id}, ${why}`).toEqual(
        [...HELD[/** @type {keyof typeof HELD} */ (carrier.id)]].sort(),
      );
      for (const rule of rules) {
        const own = said(rule.source, FREE);
        expect(said(rule.source, record), `${carrier.id} ${named(rule)}, ${why}`).toBe(
          NOTE_ONLY.includes(String(named(rule))) ? null : ntlHeld(own)(record, {}),
        );
        expect(
          [own === 'fact', said(rule.note, FREE)],
          `${carrier.id} ${named(rule)}, not held`,
        ).toEqual([false, null]);
      }
      // A drifted copy would hold some rule by another text or condition: no other rule turns the agent's here.
      const turned = carrier.rules.filter(
        (r) =>
          /^(business\.usdot|filings)/.test(r.concept ?? '') &&
          said(r.source, record) === 'fact' &&
          said(r.source, FREE) !== 'fact',
      );
      expect(
        turned.every((r) => rules.includes(r)),
        `${carrier.id}, ${why}`,
      ).toBe(true);
    }
  }

  // The vehicle value's note is one shared answer too, on every carrier that says one.
  for (const carrier of [progressive, geico, amwins]) {
    const rules = carrier.rules.filter((r) => r.concept === 'vehicle.value' && r.note);
    if (carrier !== geico)
      expect(
        rules.length,
        `${carrier.id} says why a vehicle's value is the agent's`,
      ).toBeGreaterThan(0);
    for (const value of ['N/A', 'about 40k', 45000, null]) {
      const record = recordWith({}, { vehicles: [{ value: 1000 }, { value }] });
      for (const rule of rules) {
        const note =
          typeof rule.note === 'function'
            ? rule.note(record, { vehicles: 1 })
            : (rule.note ?? null);
        expect(note ?? null, `${carrier.id}: ${value}`).toBe(
          vehicleValueNote(record, { vehicles: 1 }),
        );
      }
    }
  }
});
