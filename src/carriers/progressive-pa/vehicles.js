// @ts-check
import { zipValue } from '../../shared/address.js';
import {
  RIDESHARE_OR_DELIVERY,
  answerFields,
  derivedAnswer,
  standardAnswer,
  needsFact,
  commuteDaysValue,
  commuteMilesValue,
  notesOf,
  parseAnnualMiles,
  parseVehicleUse,
  todayMmDdYyyy,
  vehicleAt,
  vehicleChoice,
} from '../../products/personal-auto/answers.js';
import { ignoredOn, MAX_VEHICLES } from './controls.js';

/** @import { CarrierRule, ClientRecord } from '../../../types.js' */

const PROGRESSIVE_VEHICLE_USE = {
  pleasure: 'Pleasure/Personal',
  commute: 'Commute',
  business: 'Business',
};

/** Map intake vehicle ownership duration to Progressive PA's 6 options (D7). @param {string | null | undefined} ownedFor */
function ownershipBucket(ownedFor) {
  const s = String(ownedFor ?? '').trim();
  if (!s) return needsFact('Length of vehicle ownership is blank on the intake.');
  if (/^less than 6 months$/i.test(s))
    return standardAnswer('At least 1 month but less than 6 months');
  if (/^6 months\s*-\s*1 year$/i.test(s))
    return derivedAnswer('At least 6 months but less than 1 year');
  if (/^1 year\s*-\s*3 years$/i.test(s))
    return derivedAnswer('At least 1 year but less than 3 years');
  if (/^3\+?\s*years$/i.test(s)) return standardAnswer('At least 3 years but less than 5 years');
  return needsFact(`Length of ownership "${s}" didn't match Progressive's options.`);
}

/** Map intake vehicle use to Progressive PA's options. @param {string | null | undefined} use */
function vehicleUseValue(use) {
  const kind = parseVehicleUse(use);
  return kind ? PROGRESSIVE_VEHICLE_USE[kind] : null;
}

/** Map intake annual miles to Progressive PA's 14 mileage bands. @param {number | string | null | undefined} miles */
function annualMileageBand(miles) {
  const { miles: n, over50k } = parseAnnualMiles(miles);
  if (over50k) return '30,000 - 99,999';
  if (n == null) return null;
  if (n <= 3999) return '0 - 3,999';
  if (n <= 5999) return '4,000 - 5,999';
  if (n <= 7999) return '6,000 - 7,999';
  if (n <= 9999) return '8,000 - 9,999';
  if (n <= 11999) return '10,000 - 11,999';
  if (n <= 13999) return '12,000 - 13,999';
  if (n <= 15999) return '14,000 - 15,999';
  if (n <= 17999) return '16,000 - 17,999';
  if (n <= 19999) return '18,000 - 19,999';
  if (n <= 21999) return '20,000 - 21,999';
  if (n <= 23999) return '22,000 - 23,999';
  if (n <= 26999) return '24,000 - 26,999';
  if (n <= 29999) return '27,000 - 29,999';
  return '30,000 - 99,999';
}

const PA = 'ProductsAA_Embedded_Questions_List_';

/** @param {number} i @returns {CarrierRule[]} */
function productVehicleRules(i) {
  const leaveAlone = ignoredOn('Products');
  const p = `#ProductsAA_Vehicles_List_${i}_Embedded_Questions_List_`;
  const missing = (/** @type {ClientRecord} */ r) => !vehicleAt(r, i);
  const rideshareFlag = (/** @type {ClientRecord} */ r) => RIDESHARE_OR_DELIVERY.test(notesOf(r));
  return [
    {
      concept: 'vehicle.type',
      steps: ['Products'],
      selector: `${p}TypeCode`,
      name: `Vehicle ${i + 1}: vehicle type`,
      kind: 'choice',
      source: 'standard',
      tni: 'progressive-pa.vehicle-type',
      ignore: missing,
      value: (r) => {
        const v = vehicleAt(r, i);
        if (!v) return null;
        return v.year != null && v.year < 1981
          ? 'Pre 1981 - Autos, Pickups, Vans, and Utility Vehicles'
          : '1981 & Newer - Autos, Pickups, Vans, and Utility Vehicles';
      },
    },
    {
      concept: 'vehicle.vin',
      steps: ['Products'],
      selector: `${p}Vin`,
      name: `Vehicle ${i + 1}: VIN`,
      path: `vehicles[${i}].vin`,
      ignore: (r) => !vehicleAt(r, i)?.vin,
    },
    vehicleChoice(i, 'Products', 'year', { selector: `select${p}Year` }),
    vehicleChoice(i, 'Products', 'make', { selector: `select${p}Make` }),
    vehicleChoice(i, 'Products', 'model', { selector: `select${p}Model` }),
    leaveAlone(
      'vehicle.type',
      `select${p}BodyStyle`,
      `Vehicle ${i + 1}: body style (from VIN decode)`,
    ),
    leaveAlone('vehicle.year', `input${p}Year`, `Vehicle ${i + 1}: decoded year`),
    leaveAlone('vehicle.make', `input${p}Make`, `Vehicle ${i + 1}: decoded make`),
    leaveAlone('vehicle.model', `input${p}Model`, `Vehicle ${i + 1}: decoded model`),
    leaveAlone('vehicle.type', `input${p}BodyStyle`, `Vehicle ${i + 1}: decoded body style`),
    {
      concept: 'vehicle.garaging',
      steps: ['Products'],
      selector: `${p}GaragingZip`,
      name: `Vehicle ${i + 1}: garaging ZIP`,
      path: 'garaging.zip',
      source: 'derived',
      value: zipValue,
      ignore: missing,
    },
    {
      concept: 'vehicle.ownership-length',
      steps: ['Products'],
      selector: `${p}LengthOfOwnership`,
      name: `Vehicle ${i + 1}: length of ownership`,
      kind: 'choice',
      tni: 'progressive-pa.ownership-length',
      ignore: missing,
      ...answerFields((r) => ownershipBucket(vehicleAt(r, i)?.ownedFor)),
    },
    {
      concept: 'vehicle.use',
      steps: ['Products'],
      selector: `${p}VehicleUse`,
      name: `Vehicle ${i + 1}: primary use`,
      kind: 'choice',
      ignore: missing,
      source: (r) => (vehicleUseValue(vehicleAt(r, i)?.use) ? 'derived' : 'fact'),
      value: (r) => vehicleUseValue(vehicleAt(r, i)?.use),
      note: (r) =>
        vehicleUseValue(vehicleAt(r, i)?.use)
          ? null
          : `Vehicle ${i + 1} use "${vehicleAt(r, i)?.use ?? 'blank'}": pick the Progressive vehicle use.`,
    },
    {
      concept: 'vehicle.use',
      steps: ['Products'],
      selector: `${p}CommuteDaysPerWk`,
      name: `Vehicle ${i + 1}: days commuting per week`,
      kind: 'choice',
      path: `vehicles[${i}].commuteDays`,
      ignore: missing,
      source: (r) => (commuteDaysValue(vehicleAt(r, i)) ? 'derived' : 'fact'),
      value: (r) => commuteDaysValue(vehicleAt(r, i)),
      note: (r) =>
        commuteDaysValue(vehicleAt(r, i))
          ? null
          : `Vehicle ${i + 1}: days commuting per week is blank on the intake.`,
    },
    {
      concept: 'vehicle.use',
      steps: ['Products'],
      selector: `${p}OneWayCommuteMiles`,
      name: `Vehicle ${i + 1}: miles driven one-way`,
      path: `vehicles[${i}].commuteMiles`,
      ignore: missing,
      source: (r) => (commuteMilesValue(vehicleAt(r, i)) ? 'derived' : 'fact'),
      value: (r) => commuteMilesValue(vehicleAt(r, i)),
      note: (r) =>
        commuteMilesValue(vehicleAt(r, i))
          ? null
          : `Vehicle ${i + 1}: one-way commute miles is blank on the intake.`,
    },
    {
      concept: 'vehicle.rideshare',
      steps: ['Products'],
      selector: `${p}VehicleTransportNetworkCompanyIndicator`,
      name: `Vehicle ${i + 1}: rideshare / TNC`,
      kind: 'choice',
      tni: 'progressive-pa.rideshare-delivery',
      ignore: missing,
      source: (r) => (rideshareFlag(r) ? 'fact' : 'standard'),
      value: (r) => (rideshareFlag(r) ? null : 'No'),
      note: (r) =>
        rideshareFlag(r)
          ? 'Notes mention rideshare/delivery — confirm Rideshare/TNC for this vehicle.'
          : null,
    },
    {
      concept: 'operations.delivery',
      steps: ['Products'],
      selector: `${p}VehicleUseDelivery`,
      name: `Vehicle ${i + 1}: delivery`,
      kind: 'choice',
      tni: 'progressive-pa.rideshare-delivery',
      ignore: missing,
      source: (r) => (rideshareFlag(r) ? 'fact' : 'standard'),
      value: (r) => (rideshareFlag(r) ? null : 'No'),
      note: (r) =>
        rideshareFlag(r)
          ? 'Notes mention rideshare/delivery — confirm Delivery use for this vehicle.'
          : null,
    },
    {
      concept: 'vehicle.annual-mileage',
      steps: ['Products'],
      selector: `${p}AnnualMileageForRate`,
      name: `Vehicle ${i + 1}: annual miles`,
      kind: 'choice',
      tni: 'progressive-pa.annual-mileage',
      ignore: missing,
      source: (r) => {
        const raw = vehicleAt(r, i)?.annualMiles;
        if (raw == null || raw === '') return 'standard';
        return annualMileageBand(raw) ? 'derived' : 'fact';
      },
      value: (r) => {
        const raw = vehicleAt(r, i)?.annualMiles;
        if (raw == null || raw === '') return '8,000 - 9,999';
        return annualMileageBand(raw);
      },
      note: (r) => {
        const raw = vehicleAt(r, i)?.annualMiles;
        if (raw == null || raw === '' || annualMileageBand(raw)) return null;
        return `Vehicle ${i + 1}: annual mileage "${raw}" couldn't be mapped to Progressive's bands.`;
      },
    },
  ];
}

/** @returns {CarrierRule[]} */
export function productsRules() {
  return [
    {
      concept: 'quote.effective-date',
      steps: ['Products'],
      selector: `#${PA}PolicyEffectiveDate`,
      name: 'Policy effective date (keep default; fill today if empty)',
      kind: 'date',
      source: 'standard',
      tni: 'progressive-pa.effective-date',
      trustPage: true,
      value: () => todayMmDdYyyy(),
    },
    {
      concept: 'quote.effective-date',
      steps: ['Products'],
      selector: 'question[property="PolicyEffectiveDate"] input[name="pickerInput"]',
      name: 'Policy effective date picker mirror',
      ignore: true,
    },
    {
      concept: 'quote.named-non-owner',
      steps: ['Products'],
      selector: `input[id^="${PA}NamedOperatorIndicator_"]`,
      name: 'Named operator / non-owner indicator (standard: No when vehicles listed)',
      kind: 'bool',
      source: (r) => (r?.vehicles?.length ? 'standard' : 'fact'),
      tni: 'progressive-pa.named-operator',
      value: (r) => (r?.vehicles?.length ? false : null),
      note: (r) =>
        r?.vehicles?.length ? null : 'No vehicles on intake: confirm Named Operator indicator.',
    },
    ...Array.from({ length: MAX_VEHICLES }, (_, i) => productVehicleRules(i)).flat(),
    // Lienholder & Additional Interest modals on Products: recognize & leave for the agent when opened.
    {
      concept: 'vehicle.loan-lease',
      steps: ['Products'],
      selector: '[id^="VehicleLienholdersViewModel_Lienholders_List_"]',
      name: 'Lienholder modal fields (agent decides)',
      ignore: true,
      every: true,
    },
    {
      concept: 'coverage.additional-insured',
      steps: ['Products'],
      selector: '[id^="AdditionalInterestViewModel_AdditionalInterests_List_"]',
      name: 'Additional Interest modal fields (agent decides)',
      ignore: true,
      every: true,
    },
  ];
}
