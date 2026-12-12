// @ts-check
import { toMoney, toYear } from '../../shared/parse.js';
import { ROWS } from './fields.js';
import { vinChecks, validUnitYear } from './row-checks.js';

export function readUnits({ record, txt, rows, warnings, check, info, year }) {
  const ops = record.operations;
  // --- Vehicles and trailers ------------------------------------------------------------------
  const units = (prefix, list, label) => {
    ROWS.forEach((n) => {
      const u = {
        type: txt(`${prefix}_type_${n}`),
        year: null,
        make: txt(`${prefix}_make_${n}`),
        model: txt(`${prefix}_model_${n}`),
        vin: txt(`${prefix}_vin_${n}`)?.replace(/[\s-]/g, '').toUpperCase() ?? null,
        value: null,
      };
      const rawYear = txt(`${prefix}_year_${n}`);
      const rawValue = txt(`${prefix}_value_${n}`);
      if (!rawYear && !u.make && !u.model && !u.vin && !rawValue) return;
      const idx = record[list].length;
      const p = (k) => `${list}[${idx}].${k}`;
      const what = [rawYear, u.make, u.model].filter(Boolean).join(' ') || `${label} ${n}`;
      if (rawYear) {
        u.year = toYear(rawYear);
        if (!validUnitYear(u.year, year)) {
          u.year = rawYear;
          check(
            'vehicle-year.invalid',
            p('year'),
            `${what}: year "${rawYear}" doesn't look right.`,
          );
        }
      }
      if (rawValue) {
        u.value = toMoney(rawValue);
        if (u.value == null) {
          u.value = rawValue;
          check(
            'vehicle-value.invalid',
            p('value'),
            `${what}: value "${rawValue}" isn't a dollar amount.`,
          );
        }
      }
      warnings.push(...vinChecks(u.vin || null, what, p('vin')));
      if (!u.type)
        check(
          'vehicle-type.missing',
          p('type'),
          `${what}: ${label.toLowerCase()} type not selected.`,
        );
      record[list].push(u);
      rows[list].push(n);
    });
  };
  units('veh', 'vehicles', 'Vehicle');
  units('trl', 'trailers', 'Trailer');
  if (!record.vehicles.length) check('vehicles.none', 'vehicles', 'No vehicles listed.');
  // A semi trailer needs something to pull it: a truck tractor (or a pickup for a hotshot flatbed).
  // An intake listing one with only vans or box trucks has likely mistyped a vehicle (TN 2026-10-08).
  const semiTrailer = record.trailers.find((t) =>
    /^(dry van|reefer|flatbed|tanker|lowboy|step deck)$/i.test(t.type ?? ''),
  );
  if (
    semiTrailer &&
    record.vehicles.length &&
    !record.vehicles.some((v) => /^(semi truck|pickup truck)$/i.test(v.type ?? ''))
  ) {
    check(
      'vehicle-type.no-tractor',
      'vehicles[0].type',
      `A ${semiTrailer.type} trailer, but no Semi or Pickup Truck to pull it (${record.vehicles.map((v) => v.type ?? 'none').join(', ')}).`,
    );
  }
  if (record.vehicles.length > 1 && ops.licensePlate)
    info(
      'plate.ambiguous',
      'operations.licensePlate',
      'One plate for several vehicles: it may belong to one.',
    );
}
