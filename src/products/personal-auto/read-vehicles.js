// @ts-check
import { parseAddress } from '../../shared/address.js';
import { toInt, toMoney, toYear, vinProblem, yesNo } from '../../shared/parse.js';
import { LIENHOLDER_ROWS, VEHICLE_ROWS } from './form.js';

// Damage needs an exact No. The coverage list also offers No followed by text.
function vehicleAnswer(value, negative) {
  if (/^yes\b/i.test(value ?? '')) return true;
  if (negative.test(value ?? '')) return false;
  return null;
}

/** @param {ReturnType<typeof import('./read-fields.js').formReader>} reader */
export function readVehicles(reader) {
  const { first, txt, pdfName, year, check, info, rows, readFrom } = reader;
  const vehicles = [];
  /** @type {string[]} */
  const named = [];
  for (const n of VEHICLE_ROWS) {
    const at = (f) => txt(`veh_${f}_${n}`);
    if (!['year', 'make', 'model', 'vin', 'value'].some((f) => at(f))) continue;
    const i = vehicles.length;
    const p = (f) => `vehicles[${i}].${f}`;
    const what = [at('year'), at('make'), at('model')].filter(Boolean).join(' ') || `Vehicle ${n}`;
    const vin = at('vin')?.replace(/[\s-]/g, '').toUpperCase() ?? null;
    const amount = (field) => {
      const raw = at(field);
      return toMoney(raw) ?? raw;
    };
    const commute = at('commute_miles');
    const miles = toInt(commute);
    const v = {
      // One four-digit year, as commercial auto reads it (toYear): "2019/2020" isn't 2019, it is
      // the agent's with the check below.
      year: toYear(at('year')),
      make: at('make'),
      model: at('model'),
      vin,
      use: at('use'),
      ownership: at('ownership'),
      value: amount('value'),
      ownedFor: at('owned_for'),
      // An amount from the list ("12,000"), or as written ("50,000+": the agent's).
      annualMiles: amount('annual_miles'),
      commuteMiles: miles != null && /^\d+$/.test(commute ?? '') ? miles : commute,
      commuteDays: toInt(at('commute_days')),
      damage: vehicleAnswer(at('damage'), /^no$/i),
      fullCoverage: vehicleAnswer(at('full_coverage'), /^no\b/i),
      lienholder: { name: null, street: null, city: null, state: null, zip: null },
    };
    if (v.year == null && at('year'))
      check('vehicle-year.invalid', p('year'), `${what}: "${at('year')}" isn't a year.`);
    else if (v.year != null && (v.year < 1950 || v.year > year + 1))
      check('vehicle-year.invalid', p('year'), `${what}: model year ${v.year}?`);
    if (vin) {
      const problem = vinProblem(vin);
      if (problem) check('vin.invalid', p('vin'), `${what}: VIN ${vin} ${problem}.`);
    } else check('vin.missing', p('vin'), `${what}: no VIN.`);
    if (typeof v.value === 'string')
      check('vehicle-value.invalid', p('value'), `${what}: value "${v.value}" isn't an amount.`);
    vehicles.push(v);
    named.push(what);
    rows.vehicles.push(n);
  }
  if (!vehicles.length) check('vehicles.none', 'vehicles', 'No vehicles on the form.');
  const indices = vehicles.map((_, i) => i);
  const financed = indices.filter((i) => /^(financed|leased)$/i.test(vehicles[i].ownership ?? ''));
  // The lienholder is asked once, for the financed or leased vehicle: with one such vehicle it is
  // that vehicle's; with none, the only vehicle's, said so; otherwise the agent's, quoted.
  const lienholderFor = financed.length ? financed : indices;

  // The first version asks once for every vehicle: the commute, the lienholder and any damage. With
  // one vehicle (or one financed or leased, for the lienholder) the answer is that vehicle's, said
  // so; with more, the agent's, quoted.
  if (first) {
    const once = (key, label, set, candidates = indices) => {
      const said = txt(key);
      if (!said) return;
      if (candidates.length === 1) {
        const i = candidates[0];
        const paths = set(vehicles[i], said);
        for (const path of paths) readFrom[`vehicles[${i}].${path}`] = [pdfName(key)];
        info(
          `vehicles.${key.replace(/_/g, '-')}-one-box`,
          `vehicles[${i}].${paths[0]}`,
          `${label} "${said}" was asked once for every vehicle: read as vehicle ${i + 1}'s.`,
        );
      } else
        check(
          `vehicles.${key.replace(/_/g, '-')}-one-box`,
          'vehicles',
          `${label} "${said}" was asked once for every vehicle: whose is it?`,
        );
    };
    once('commute_miles', 'Commute miles', (v, s) => {
      v.commuteMiles = toInt(s) ?? s;
      return ['commuteMiles'];
    });
    once('commute_days', 'Commute days a week', (v, s) => {
      v.commuteDays = toInt(s);
      return ['commuteDays'];
    });
    once(
      'lienholder_name',
      'Lienholder',
      (v, s) => {
        v.lienholder.name = s;
        return ['lienholder.name'];
      },
      lienholderFor,
    );
    once(
      'lienholder_address',
      'Lienholder address',
      (v, s) => {
        // Split as the garaging address is; what doesn't split stays whole in the street.
        const a = parseAddress(s);
        if (!a?.state || !a.city) {
          v.lienholder.street = s;
          return ['lienholder.street'];
        }
        Object.assign(v.lienholder, {
          street: [a.street, a.unit].filter(Boolean).join(' '),
          city: a.city,
          state: a.state,
          zip: a.zip,
        });
        return ['lienholder.street', 'lienholder.city', 'lienholder.state', 'lienholder.zip'];
      },
      lienholderFor,
    );
    const damage = txt('vehicle_damage');
    // No or None is the client's No for every vehicle; N/A is not (clean already reads N/A and a bare
    // None as blank: unanswered), and anything else is that vehicle's, or the agent's.
    if (damage && /^(no|none)\.?$/i.test(damage))
      vehicles.forEach((v, i) => {
        v.damage = false;
        readFrom[`vehicles[${i}].damage`] = [pdfName('vehicle_damage')];
      });
    else
      once('vehicle_damage', 'Damage', (v, s) => {
        v.damage = yesNo(s);
        return ['damage'];
      });
  } else {
    // Two lienholder rows, each naming its vehicle (1..4). Without a vehicle chosen, assign when
    // unambiguous (the only financed/leased vehicle, or the only vehicle on the form); otherwise
    // raise a check quoting the lienholder. Never silently overwrite an already-assigned vehicle.
    let unassignedLienholder = false;
    const assignedLienholders = new Set();
    for (const n of LIENHOLDER_ROWS) {
      const lien = {
        name: txt(`lien_name_${n}`),
        street: txt(`lien_street_${n}`),
        city: txt(`lien_city_${n}`),
        state: txt(`lien_state_${n}`),
        zip: txt(`lien_zip_${n}`),
      };
      const said = Object.values(lien).filter(Boolean).join(', ');
      if (!said) continue;
      const pickedRow = toInt(txt(`lien_vehicle_${n}`));
      if (pickedRow == null && !lienholderFor.length) continue;
      if (pickedRow == null && lienholderFor.length > 1) {
        unassignedLienholder = true;
        const reason = financed.length
          ? `${financed.length} vehicles are financed or leased`
          : 'no vehicle is marked financed or leased';
        check(
          'lienholder.whose',
          'vehicles',
          `Lienholder "${said}": ${reason} and no vehicle was picked. Whose is it?`,
        );
        continue;
      }
      const i = pickedRow == null ? lienholderFor[0] : rows.vehicles.indexOf(pickedRow);
      if (i < 0) {
        unassignedLienholder = true;
        check(
          'lienholder.whose',
          'vehicles',
          `Lienholder "${said}" names vehicle ${pickedRow}, which isn't on the form. Whose is it?`,
        );
        continue;
      }
      const path = `vehicles[${i}].lienholder`;
      const target = vehicles[i].lienholder;
      if (assignedLienholders.has(i)) {
        unassignedLienholder = true;
        const existing = target.name || Object.values(target).filter(Boolean).join(', ');
        check(
          'lienholder.whose',
          `${path}.name`,
          `A second lienholder ("${said}") also points to ${named[i]} (already "${existing}"). Confirm which vehicle each lienholder belongs to.`,
        );
        continue;
      }
      assignedLienholders.add(i);
      Object.assign(target, lien);
      for (const f of Object.keys(lien)) readFrom[`${path}.${f}`] = [`lien_${f}_${n}`];
      if (!financed.includes(i)) {
        const note =
          pickedRow == null
            ? `Lienholder "${said}" with no vehicle marked financed or leased: read as ${named[i]}'s.`
            : `Lienholder "${said}" assigned to ${named[i]}, which isn't marked financed or leased.`;
        info('lienholder.not-financed', `${path}.name`, note);
      }
    }
    // A financed or leased vehicle with no lienholder, unless an unassigned lienholder is waiting on the agent.
    if (!unassignedLienholder) {
      for (const i of financed) {
        if (!vehicles[i].lienholder.name)
          check(
            'lienholder.missing',
            `vehicles[${i}].lienholder.name`,
            `${named[i]} is ${vehicles[i].ownership.toLowerCase()}: no lienholder.`,
          );
      }
    }
  }

  return vehicles;
}
