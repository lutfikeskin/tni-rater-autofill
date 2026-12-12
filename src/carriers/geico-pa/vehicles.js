// @ts-check
import {
  answerFields,
  derivedAnswer,
  needsFact,
  commuteDaysValue,
  commuteMilesValue,
  parseAnnualMiles,
  parseVehicleUse,
  vehicleAt,
  vehicleChoice,
} from '../../products/personal-auto/answers.js';
import { VEHICLES } from './steps.js';
import { manualChoice } from './manual-choice.js';

/** @import { CarrierRule, ClientRecord } from '../../../types.js' */

/**
 * Map intake `vehicles[i].ownedFor` to GEICO PA's live Length of Ownership options
 * (`Not yet purchased`, `Less than 2 months`, `2 months to 2 years`, `2 to 10 years`, `10 or more years`).
 * Unambiguous intervals strictly inside one GEICO bucket map as `derived`; intake `"3+ years"` /
 * `"3+years"` maps unconditionally to `"2 to 10 years"` (`derived` when vehicle age < 10 years;
 * TNI standard `geico-pa.ownership-length` when >= 10 years old or year blank). Other straddling
 * buckets stay with the agent.
 * @param {{ownedFor?: unknown, year?: unknown} | null | undefined} v
 * @param {Date} [today]
 * @returns {{ value: string | null, source: 'derived' | 'standard' | 'fact', note: string | null }}
 */
export function geicoOwnershipLength(v, today = new Date()) {
  const s = String(v?.ownedFor ?? '').trim();
  if (!s) return needsFact('Length of vehicle ownership is blank on the intake.');
  if (/^not\s+yet\s+purchased$/i.test(s)) return derivedAnswer('Not yet purchased');
  if (/^(?:less\s+than|under|<)\s*[12]\s*months?$/i.test(s) || /^1\s*month$/i.test(s)) {
    return derivedAnswer('Less than 2 months');
  }
  if (
    /^(?:2\s*months?\s*(?:-|to)\s*2\s*years?|6\s*months?\s*(?:-|to)\s*[12]\s*years?|1(?:\s*years?)?\s*(?:-|to)\s*2\s*years?)$/i.test(
      s,
    )
  ) {
    return derivedAnswer('2 months to 2 years');
  }
  if (
    /^(?:[23]\s*(?:years?)?\s*(?:-|to)\s*(?:5|10)\s*years?|5\s*(?:years?)?\s*(?:-|to)\s*10\s*years?)$/i.test(
      s,
    )
  ) {
    return derivedAnswer('2 to 10 years');
  }
  if (/^10(?:\+|\s+or\s+more)\s*years?$/i.test(s)) {
    return derivedAnswer('10 or more years');
  }
  if (/^3\+\s*years?$/i.test(s)) {
    const under10 = Number.isFinite(v?.year) && today.getFullYear() - Number(v.year) < 10;
    return { value: '2 to 10 years', source: under10 ? 'derived' : 'standard', note: null };
  }
  const exactMo = s.match(/^(\d+)\s*(?:months?|mos?)$/i);
  if (exactMo) {
    const m = Number(exactMo[1]);
    if (m >= 0 && m < 2) return derivedAnswer('Less than 2 months');
    if (m >= 2 && m < 24) return derivedAnswer('2 months to 2 years');
    if (m > 24 && m < 120) return derivedAnswer('2 to 10 years');
    if (m >= 120) return derivedAnswer('10 or more years');
  }
  const exactYr = s.match(/^(\d+)\s*(?:years?|yrs?)$/i);
  if (exactYr) {
    const y = Number(exactYr[1]);
    if (y === 1) return derivedAnswer('2 months to 2 years');
    if (y >= 3 && y < 10) return derivedAnswer('2 to 10 years');
    if (y >= 10) return derivedAnswer('10 or more years');
  }
  return needsFact(
    `Length of ownership "${s}" straddles GEICO's purchase-date buckets — pick the right option.`,
  );
}

/**
 * Map intake vehicle primary use to GEICO PA's options (`Pleasure`, `Commute`, `Business`).
 * @param {string | null | undefined} use
 * @returns {'Pleasure' | 'Commute' | 'Business' | null}
 */
function geicoVehicleUse(use) {
  const kind = parseVehicleUse(use);
  if (kind === 'pleasure') return 'Pleasure';
  if (kind === 'commute') return 'Commute';
  if (kind === 'business') return 'Business';
  return null;
}

/**
 * Map intake annual mileage to GEICO PA's 1,000-mile bands (`1,000 - 1,999`..`29,000 - 29,999`, `30,000+`).
 * Blank intake mileage is ignored by the rule (keeps GEICO's auto-estimate, D9).
 * @param {number | string | null | undefined} raw
 * @returns {string | null}
 */
export function geicoAnnualMileageBand(raw) {
  const { miles, over50k } = parseAnnualMiles(raw);
  if (over50k) return '30,000+';
  if (miles == null || miles < 1000) return null;
  if (miles >= 30000) return '30,000+';
  const lo = Math.floor(miles / 1000) * 1000;
  return `${lo.toLocaleString('en-US')} - ${(lo + 999).toLocaleString('en-US')}`;
}

/**
 * Build the `GiveAnnualMileage` choice step: prefers the exact 1,000-mile band from the intake,
 * and when GEICO prunes lower bands below its dynamic commute floor (TNI standard, approved
 * 2026-12-08), `pick-not` falls back to GEICO's lowest offered mileage band.
 * @param {number | string | null | undefined} raw
 * @returns {{ kind: 'pick-not' | 'choice', value: { not: string, prefer: string } | null, source: 'derived' | 'fact' }}
 */
export function geicoAnnualMileageChoice(raw) {
  const band = geicoAnnualMileageBand(raw);
  if (!band) return { kind: 'choice', value: null, source: 'fact' };
  const escaped = band.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return {
    kind: 'pick-not',
    value: { not: '^(?:please\\s+select|select)$', prefer: `^${escaped}$` },
    source: 'derived',
  };
}

/** @param {number} i @returns {CarrierRule[]} */
export function vehicleColumnRules(i) {
  const row = i + 1;
  const missing = (/** @type {ClientRecord} */ r) => !vehicleAt(r, i);
  const hasVin = (/** @type {ClientRecord} */ r) => !!vehicleAt(r, i)?.vin;
  const missingOrDecoded = (/** @type {ClientRecord} */ r) => missing(r) || hasVin(r);
  const agentChoice = manualChoice(VEHICLES, row, `Vehicle ${row}`, missing);
  return [
    {
      concept: 'quote.unit-entry',
      steps: [VEHICLES],
      field: 'YesNoPreQuoteHaveFullVinActivity',
      row,
      name: `Vehicle ${row}: have VIN?`,
      kind: 'choice',
      ignore: missing,
      source: 'derived',
      value: (r) => (hasVin(r) ? 'Yes' : 'No'),
    },
    {
      concept: 'vehicle.vin',
      steps: [VEHICLES],
      field: 'GiveVinPreQuote',
      row,
      name: `Vehicle ${row}: VIN`,
      path: `vehicles[${i}].vin`,
      ignore: (r) => missing(r) || !hasVin(r),
    },
    vehicleChoice(i, VEHICLES, 'year', { field: 'GiveYear', row }),
    vehicleChoice(i, VEHICLES, 'make', { field: 'GiveMake', row }),
    vehicleChoice(i, VEHICLES, 'model', { field: 'GiveModel', row }),
    agentChoice(
      'vehicle.safety-features',
      'YesNoAntiLockBrakes',
      'anti-lock brakes',
      'confirm whether the vehicle has anti-lock brakes.',
      missingOrDecoded,
    ),
    agentChoice(
      'vehicle.type',
      'GiveBodyStyle',
      'body style',
      'select body style.',
      missingOrDecoded,
    ),
    agentChoice(
      'vehicle.safety-features',
      'GivePassiveRestraintDevice',
      'safety restraint device',
      'select safety restraint device.',
      missingOrDecoded,
    ),
    {
      concept: 'vehicle.loan-lease',
      steps: [VEHICLES],
      field: 'GiveVehicleOwnerShip',
      row,
      name: `Vehicle ${row}: ownership`,
      kind: 'choice',
      ignore: missing,
      source: (r) =>
        /^(owned|financed|leased)$/i.test(vehicleAt(r, i)?.ownership ?? '') ? 'derived' : 'fact',
      value: (r) => {
        const o = vehicleAt(r, i)?.ownership ?? '';
        if (/^owned$/i.test(o)) return 'Owned';
        if (/^financed$/i.test(o)) return 'Financed';
        if (/^leased$/i.test(o)) return 'Leased';
        return null;
      },
      note: (r) =>
        /^(owned|financed|leased)$/i.test(vehicleAt(r, i)?.ownership ?? '')
          ? null
          : `Vehicle ${row}: ownership is blank on the intake.`,
    },
    {
      concept: 'vehicle.ownership-length',
      steps: [VEHICLES],
      field: 'GiveLengthOfOwnership',
      row,
      name: `Vehicle ${row}: length of ownership`,
      kind: 'choice',
      tni: 'geico-pa.ownership-length',
      ignore: missing,
      ...answerFields((r) => geicoOwnershipLength(vehicleAt(r, i))),
    },
    {
      concept: 'vehicle.use',
      steps: [VEHICLES],
      field: 'GiveVehiclePrimaryUse',
      row,
      name: `Vehicle ${row}: primary use`,
      kind: 'choice',
      ignore: missing,
      source: (r) => (geicoVehicleUse(vehicleAt(r, i)?.use) ? 'derived' : 'fact'),
      value: (r) => geicoVehicleUse(vehicleAt(r, i)?.use),
      note: (r) =>
        geicoVehicleUse(vehicleAt(r, i)?.use)
          ? null
          : `Vehicle ${row} use "${vehicleAt(r, i)?.use ?? 'blank'}": pick the GEICO primary use.`,
    },
    {
      concept: 'vehicle.use',
      steps: [VEHICLES],
      field: 'GiveDaysPerWeekCommute',
      row,
      name: `Vehicle ${row}: commute days per week`,
      kind: 'choice',
      ignore: missing,
      source: (r) => (commuteDaysValue(vehicleAt(r, i)) ? 'derived' : 'fact'),
      value: (r) => commuteDaysValue(vehicleAt(r, i)),
      note: (r) =>
        commuteDaysValue(vehicleAt(r, i))
          ? null
          : `Vehicle ${row}: commute days per week is blank on the intake.`,
    },
    {
      concept: 'vehicle.use',
      steps: [VEHICLES],
      field: 'GiveMilesOneWay',
      row,
      name: `Vehicle ${row}: one-way commute miles`,
      ignore: missing,
      source: (r) => (commuteMilesValue(vehicleAt(r, i)) ? 'derived' : 'fact'),
      value: (r) => commuteMilesValue(vehicleAt(r, i)),
      note: (r) =>
        commuteMilesValue(vehicleAt(r, i))
          ? null
          : `Vehicle ${row}: one-way commute miles is blank on the intake.`,
    },
    agentChoice(
      'vehicle.business-use-type',
      'GiveTypeOfBusinessUse',
      'type of business use',
      'select the specific type of business use.',
    ),
    // D9 + commute-floor clamp (TNI standard, approved 2026-12-08): Replace GEICO's auto-estimated
    // mileage when the intake gives annual miles (adapter orders Primary Use before Annual Mileage),
    // clamping up to GEICO's lowest offered band via pick-not when Commute prunes lower bands; keep
    // GEICO's estimate untouched when blank on the intake.
    {
      concept: 'vehicle.annual-mileage',
      steps: [VEHICLES],
      field: 'GiveAnnualMileage',
      row,
      name: `Vehicle ${row}: estimated annual mileage`,
      replace: true,
      kind: (r) => geicoAnnualMileageChoice(vehicleAt(r, i)?.annualMiles).kind,
      ignore: (r) =>
        missing(r) || vehicleAt(r, i)?.annualMiles == null || vehicleAt(r, i)?.annualMiles === '',
      source: (r) => geicoAnnualMileageChoice(vehicleAt(r, i)?.annualMiles).source,
      value: (r) => geicoAnnualMileageChoice(vehicleAt(r, i)?.annualMiles).value,
      note: (r) =>
        geicoAnnualMileageBand(vehicleAt(r, i)?.annualMiles)
          ? null
          : `Vehicle ${row}: annual mileage "${vehicleAt(r, i)?.annualMiles}" couldn't be mapped to GEICO's 1,000-mile bands.`,
    },
  ];
}
