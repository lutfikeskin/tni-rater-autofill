// @vitest-environment node
// Replaces test/provenance.test.mjs tests at lines 254: which intake fields each carrier's rules use
// is found by building its plan with one field changed at a time, instead of a search of the
// carrier's text for the field's last name.
import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { expect, test } from 'vitest';
import { RATERS } from '../../../src/carriers.js';
import { readIntake } from '../../../src/intake-forms.js';
import { readIntakeFields } from '../../../src/intake.js';
import { buildPlan } from '../../../src/plan.js';
import { SECTIONS as PA_SECTIONS } from '../../../src/products/personal-auto/sections.js';
import { SECTIONS } from '../../../src/schema.js';
import { set } from '../../../src/shared/record-paths.js';

/** @typedef {import('../../../types.js').ClientRecord} ClientRecord */
/** @typedef {import('../../../types.js').CarrierConfig} CarrierConfig */
/** A field of the record: its path, its name, its kind (text when it says none) and a choice's options. @typedef {[path: string, label: string, kind?: string, options?: string[]]} Field */

// --- Schema coverage ------------------------------------------------------------------------------
// A carrier uses an intake field when some answer (or helper) of its plan changes with it. The rest
// is listed, each with its reason, so a new intake field no rule reads (equipVehicle until
// 2026-10-09) can't go unnoticed.
// Not mapped on purpose, with the reason. Three entries of the test before it are gone, as an answer
// does follow them: GEICO's `claims.notes` ("no physical damage" in the claims box's notes leaves
// comprehensive and collision to the agent), and GEICO's `drivers[].middle` and AmWINS'
// `drivers[].suffix`, which have no box of their own but decide whether the first driver's row carries
// the owner's name (answers/owner.js owner).
/** @type {Record<string, Record<string, string>>} */
const NOT_MAPPED = {
  progressive: {
    'coverage.cargoAsWritten':
      'the cargo box as written, for the agent to compare: the carriers read the limit and deductible parsed from it (coverage.cargoLimit, coverage.cargoDeductible)',
    'applicant.fein':
      "Progressive asks the EIN on the finish flow, which is the agent's (AdditionalDetails is ignored)",
    'applicant.yearEstablished': 'Progressive does not ask when the business was established',
    'applicant.yearsInBusiness': 'Progressive does not ask the years in business',
    'applicant.owner2': 'Progressive asks for one business owner',
    'applicant.yearsExperience': 'Progressive does not ask the years under own authority',
    'operations.movingState': 'not asked by Progressive',
    'operations.teamDriving':
      'on the intake since 2026-10-02; no Progressive question for it has been mapped',
    'operations.canadaLoads':
      'on the intake since 2026-10; no Progressive question for it has been mapped',
    'operations.licensePlate': 'not asked by Progressive',
    'drivers[].maritalStatus': "Progressive's commercial driver page does not ask it",
    'drivers[].gender': "Progressive's commercial driver page does not ask it",
    'trailerInfo.hitch': 'not asked by Progressive',
  },
  amwins: {
    'coverage.cargoAsWritten':
      'the cargo box as written, for the agent to compare: the carriers read the limit and deductible parsed from it (coverage.cargoLimit, coverage.cargoDeductible)',
    'applicant.mcDotWithin60Days':
      'AmWINS asks for the numbers themselves (has DOT / has MC / no number)',
    'applicant.fein': 'not asked on the Business Auto application',
    'applicant.owner2': 'AmWINS asks for one owner',
    'operations.personalUse': "not asked; usage is For Hire (derived) or the agent's",
    'operations.vehicleOwnership':
      'TNI answers not owned, leased and additional interest No; a lienholder or lessor is added after the quote',
    'operations.usesEld': 'not asked on the Business Auto application',
    'operations.eldBrand': 'not asked on the Business Auto application',
    'operations.needSr22':
      'not asked on the Business Auto application; an SR-22 alone is a state filing, so federal filing required stays No (TNI, 2026-10-26)',
    'operations.movingState': 'not asked on the Business Auto application',
    'operations.teamDriving':
      'on the intake since 2026-10-02; no AmWINS question for it has been mapped',
    'operations.canadaLoads':
      "loads to Canada are not foreign operations on AmWINS: foreign operations stays TNI's No whatever the intake says (amwins.foreign-operations; the maintainer, 2026-11-07; tested below)",
    'operations.licensePlate': 'not asked on the Business Auto application',
    'drivers[].cdl': "AmWINS has no CDL question; the license year is TNI's birth year + 17",
    'drivers[].cdlYear': "AmWINS has no CDL question; the license year is TNI's birth year + 17",
    'trailerInfo.ownership': 'AmWINS has no trailer section (the trailer is a disclosure line)',
    'trailerInfo.hitch': 'AmWINS has no trailer section',
    'trailerInfo.interchange': 'AmWINS has no trailer section',
    'trailerInfo.interchangeLimit': 'AmWINS has no trailer section',
    'trailerInfo.equipTrailer': 'AmWINS has no trailer section',
    'coverage.gl': 'AmWINS Business Auto has no general liability section',
    'coverage.glLimit': 'AmWINS Business Auto has no general liability section',
    'coverage.reeferBreakdown': 'no reefer breakdown question on the Business Auto application',
    'coverage.hasGl': 'AmWINS Business Auto has no other-coverages question',
    'claims.hasClaims':
      'AmWINS "Any prior loss" is always No (TNI standard, 2026-11-25, W48-12; amwins.prior-loss; tested below)',
  },
  geico: {
    'coverage.cargoAsWritten':
      'the cargo box as written, for the agent to compare: the carriers read the limit and deductible parsed from it (coverage.cargoLimit, coverage.cargoDeductible)',
    'applicant.fein': "not asked before Final Quote Details, which is the agent's (stopSteps)",
    'applicant.yearEstablished':
      'GEICO asks how many years the business has been operating (applicant.yearsInBusiness)',
    'applicant.yearsExperience': 'not asked on the captured quotes',
    'operations.eldBrand': 'not asked on the captured quotes',
    'operations.movingState': 'not asked on the captured quotes',
    'operations.canadaLoads': 'not asked on the captured quotes',
    'operations.licensePlate': 'not asked on the captured quotes',
    'operations.vehicleOwnership':
      "the finance or leasing company is asked on Final Quote Details, the agent's; comprehensive and collision are TNI's standard whatever the ownership",
    'drivers[].licenseNumber':
      "not asked on the captured driver forms; the steps after Quote & Coverages are the agent's",
    'drivers[].cdlYear': 'GEICO asks only whether the driver has a CDL',
    'drivers[].gender': 'not asked on the captured driver forms',
    'trailerInfo.ownership': 'not asked on the captured trailer form',
    'trailerInfo.hitch':
      "not asked on the captured trailer form (a gooseneck hitch isn't a Gooseneck Trailer)",
    'claims.hasClaims': 'incidents on Drivers & Incidents are added by the agent (not mapped)',
  },
  'geico-pa': {
    'applicant.applicationDate':
      "Coverage start date keeps GEICO's prefilled default or fills today if empty (D7)",
    'residence.timeAtAddress': 'not asked on GEICO PA pre-quote steps',
    'residence.priorAddress': 'not asked on GEICO PA pre-quote steps',
    'drivers[].middle':
      'GEICO PA Policyholder Information and Driver Information have no middle initial field (D6)',
    'drivers[].suffix':
      'GEICO PA Policyholder Information and Driver Information have no suffix field',
    'vehicles[].damage': 'not asked on GEICO PA Vehicle Information',
    'vehicles[].lienholder.city':
      'lienholder details are after Quote Summary on Finalize stopSteps',
    'vehicles[].lienholder.state':
      'lienholder details are after Quote Summary on Finalize stopSteps',
  },
  'progressive-pa': {
    'applicant.applicationDate':
      "Policy effective date keeps Progressive's prefilled default or fills today if empty (D4)",
    'drivers[].education':
      'not asked on the captured Progressive PA Tennessee Household Members step',
    // Mapped on Products as CommuteDaysPerWk & OneWayCommuteMiles; lienholder modal stays agent-driven.
    'vehicles[].damage': 'not asked on the captured Progressive PA quoting steps',
    'priorInsurance[].expiration':
      'Additional Details asks prior tenure and whether currently insured, not the prior expiration date',
  },
};
// Found while this test was written (2026-12-12): no rule of these carriers reads them, and no reason was
// ever recorded. The test before it searched the carrier's text for `.name`, `.value`, `.street`, …, and
// took another field's as these (`residence.ownership` for a vehicle's ownership). For the maintainer
// to map, or to give a reason in NOT_MAPPED.
/** @type {Record<string, string[]>} */
const UNREAD_WITHOUT_REASON = {
  'geico-pa': [
    'applicant.name',
    'vehicles[].value',
    'vehicles[].lienholder.name',
    'vehicles[].lienholder.street',
    'vehicles[].lienholder.zip',
  ],
  'progressive-pa': [
    'applicant.name',
    'vehicles[].ownership',
    'vehicles[].value',
    'vehicles[].lienholder.name',
    'vehicles[].lienholder.street',
    'vehicles[].lienholder.city',
    'vehicles[].lienholder.state',
    'vehicles[].lienholder.zip',
  ],
};

// What each kind of field is changed to, one at a time; a choice, each of its options.
/** @type {Record<string, unknown[]>} */
const VALUES = {
  bool: [true, false, null],
  int: [1999, 3, 2025, 0, null],
  money: [5000, 250000, null],
  date: ['02/03/1950', '10/31/2099', '01/01/2001', null],
  state: ['TX', 'CA', 'NJ', 'TN', null],
  phone: ['(555) 010-0142', null],
  text: ['Synthetic words', '2 weeks', '3 years', '123456', 'Yes', 'No', null],
  textarea: [
    'Client wants NTL',
    'Defensive driving course taken. POP unavailable. No physical damage.',
    'Yes - 1 accident 2024',
    'SR-22, rideshare, military, excluded driver',
    null,
  ],
};
// Fields whose answers turn on particular words: the second owner is a driver by name (the second on
// the intake below), and a carrier asks whether the policy now is its own.
/** @type {Record<string, unknown[]>} */
const VALUES_OF = {
  'applicant.owner2': ['Sam Second'],
  'drivers[].suffix': ['JR', null],
  'priorInsurance[].carrier': ['Progressive', 'GEICO', 'Other Mutual', null],
};

/** The fixture intakes, read as the panel reads them. @param {string[]} files */
const readAll = (files) =>
  Promise.all(
    files.map(async (file) => {
      const result = readIntake(
        await readIntakeFields(pdfjs, new Uint8Array(fs.readFileSync(`test/fixtures/${file}`))),
        { today: new Date('2026-09-30') },
      );
      if ('error' in result) throw new Error(`${file}: ${result.error}`);
      return /** @type {ClientRecord} */ (result.record);
    }),
  );

/** A record with parts of its sections changed. @param {ClientRecord} record @param {Record<string, unknown>} changes */
function withParts(record, changes) {
  const r = structuredClone(record);
  for (const [path, value] of Object.entries(changes)) set(r, path, value);
  return r;
}
const TRAILER = {
  'trailers[0]': {
    type: 'Dry Van',
    year: 2015,
    make: 'GREAT DANE',
    model: null,
    vin: '1GRAA0621FB700000',
    value: 25000,
  },
  'trailerInfo.ownership': 'Owned',
  'trailerInfo.interchange': true,
  'trailerInfo.interchangeLimit': '$25,000',
};
const COVERAGES = {
  'coverage.gl': true,
  'coverage.cargo': true,
  'coverage.cargoLimit': 100000,
  'coverage.cargoDeductible': 1000,
};
// An intake silent where one answer stands in for another (the MC number for the USDOT, hazmat for the placard, …).
const SILENT = {
  'applicant.dot': null,
  'applicant.mc': null,
  'applicant.mcDotWithin60Days': null,
  'operations.hazmat': null,
  'operations.hazPlacard': null,
  'operations.needSr22': null,
  'operations.filingsRequired': null,
  'operations.filingsWhich': null,
  'claims.text': 'No',
  'claims.notes': null,
  'notes.text': null,
  'coverage.ntl': null,
};
const SAM = {
  first: 'Sam',
  middle: null,
  last: 'Second',
  dob: '01/02/1980',
  licenseNumber: 'X1234567',
  licenseState: 'TX',
  cdl: true,
  maritalStatus: 'Married',
};
// The owner's name written with the suffix their driver row may have, and "owner drives" answered by the
// agent (the intake's own No is only a check until then: answers/owner.js ownerNoPending).
const OWNER_JR = {
  'applicant.owner1': 'Sam Second JR',
  'applicant.ownerDrives': true,
  'applicant.ownerDrivesAnswered': true,
  'drivers[0]': { ...SAM, suffix: 'JR' },
};

/** The records each product's carriers are tried on. @returns {Promise<Record<string, ClientRecord[]>>} */
async function records() {
  const commercial = await readAll([
    'sample-intake-2026-10.pdf',
    'multi-vehicle-intake.pdf',
    'sample-intake.pdf',
  ]);
  const [plain] = commercial;
  return {
    'commercial-auto': [
      ...commercial,
      withParts(plain, {
        ...TRAILER,
        ...COVERAGES,
        'operations.filingsRequired': true,
        'operations.filingsWhich': 'Federal',
      }),
      withParts(plain, { ...SILENT, 'drivers[1]': SAM }),
      withParts(plain, OWNER_JR),
      withParts(plain, { 'coverage.ntl': true, 'coverage.autoLiability': null }),
    ],
    'personal-auto': await readAll([
      'personal-auto/intake-current.pdf',
      'personal-auto/intake-first.pdf',
    ]),
  };
}

/**
 * The answers and helpers of a plan, by the carrier's own rules: everything its steps say, but for
 * which record paths they looked at on the way (`from`: the evidence shown to the agent).
 * @param {ClientRecord} record @param {CarrierConfig} carrier
 */
const answers = (record, carrier) =>
  JSON.stringify(
    buildPlan(
      record,
      { ...carrier, useGenericRules: false },
      { drivers: 0, vehicles: 0, trailers: 0 },
    ).map((step) => ({ ...step, from: null })),
  );

/**
 * The fields a plan for this record looks at at all: one it never reads can't change it.
 * @param {ClientRecord} record @param {CarrierConfig} carrier
 */
function readBy(record, carrier) {
  /** @type {Set<string>} */
  const read = new Set();
  /** @template {object} T @param {T} value @param {string} at @returns {T} */
  const view = (value, at) =>
    new Proxy(value, {
      get(target, key, receiver) {
        const v = Reflect.get(target, key, receiver);
        if (typeof key !== 'string' || typeof v === 'function') return v;
        const path = Array.isArray(target) ? `${at}[${key}]` : at ? `${at}.${key}` : key;
        read.add(path);
        return v && typeof v === 'object' ? view(v, path) : v;
      },
    });
  answers(view(record, ''), carrier);
  return read;
}

/**
 * The fields some answer of the carrier follows.
 * @param {CarrierConfig} carrier @param {Field[]} fields @param {ClientRecord[]} on
 */
function usedBy(carrier, fields, on) {
  const plans = on.map((record) => ({
    record,
    before: answers(record, carrier),
    read: readBy(record, carrier),
  }));
  return new Set(
    fields
      .filter(([path, , kind = 'text', options]) => {
        const values = VALUES_OF[path] ?? (options ? [...options, null] : VALUES[kind]);
        // The first two of a list (a second driver's relation).
        const places = path.includes('[]')
          ? [path.replace('[]', '[0]'), path.replace('[]', '[1]')]
          : [path];
        return plans.some(({ record, before, read }) =>
          places.some(
            (at) =>
              read.has(at) &&
              values.some(
                (value) => answers(withParts(record, { [at]: value }), carrier) !== before,
              ),
          ),
        );
      })
      .map(([path]) => path),
  );
}

test('every intake field is consumed by each carrier, or its absence is explained here', async () => {
  const on = await records();
  for (const carrier of RATERS) {
    const product = carrier.product ?? 'commercial-auto';
    const fields = /** @type {Field[]} */ (
      (product === 'personal-auto' ? PA_SECTIONS : SECTIONS).flatMap((s) => s.fields)
    );
    const paths = fields.map(([path]) => path);
    const used = usedBy(carrier, fields, on[product]);
    const notMapped = {
      ...NOT_MAPPED[carrier.id],
      ...Object.fromEntries(
        (UNREAD_WITHOUT_REASON[carrier.id] ?? []).map((path) => [path, 'no reason recorded']),
      ),
    };
    expect(
      paths.filter((path) => used.has(path) && path in notMapped),
      `${carrier.id}: consumed; drop it from NOT_MAPPED`,
    ).toEqual([]);
    expect(
      paths.filter((path) => !used.has(path) && !(path in notMapped)),
      `${carrier.id}: no rule reads it and it isn't listed as not mapped`,
    ).toEqual([]);
    expect(
      Object.values(NOT_MAPPED[carrier.id] ?? {}).every((why) => why.length > 10),
      `${carrier.id}: each with its reason`,
    ).toBe(true);
    expect(
      Object.keys(notMapped).filter((path) => !paths.includes(path)),
      `${carrier.id}: no longer in the schema`,
    ).toEqual([]);
    // The 2026-10-08 audit's omission: the vehicle's attached equipment value (commercial auto).
    if (product === 'commercial-auto')
      expect(
        used.has('operations.equipVehicle'),
        `${carrier.id} reads operations.equipVehicle`,
      ).toBe(true);
  }
}, 60_000);
