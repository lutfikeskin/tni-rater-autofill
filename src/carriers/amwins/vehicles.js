// @ts-check
import { vinUnreadable } from '../../shared/parse.js';
import { vehicleValueNote } from '../../answers/vehicles.js';
import { dataId, VEHICLE } from './rows.js';
import { isFreight, freightNote, radius } from './business.js';

/** @import { CarrierRule } from '../../../types.js' */

// Permanently attached equipment: any value on the intake is the agent's (AmWINS asks Yes / No and
// details); none given is No, TNI's standard (as Progressive's "no equipment"), and an explicit $0
// on the intake is No derived from it.
const equipment = (r) => (r.operations?.equipVehicle > 0 ? null : false);
const equipmentSource = (r) => (r.operations?.equipVehicle == null ? 'standard' : 'derived');
const equipmentNote = (r) =>
  r.operations?.equipVehicle > 0
    ? `The intake gives $${r.operations.equipVehicle.toLocaleString('en-US')} of attached equipment: answer it (and its details) yourself.`
    : null;
export const number = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
// The units whose intake VIN the intake check flags (vin.invalid), named as the agent knows them
// ("vehicle 2 (2019 FORD Transit)") with the VIN as written: never typed (W48-02).
export const badVins = (units, label) =>
  (units ?? []).flatMap((u, i) => {
    const problem = u?.vin ? vinUnreadable(u.vin) : null;
    const what = [number(u?.year), u?.make, u?.model].filter(Boolean).join(' ');
    return problem ? [`${label} ${i + 1}${what ? ` (${what})` : ''}: "${u.vin}" ${problem}`] : [];
  });
// The VIN list Import Data looks up: each intake VIN that looks right, one per line. A VIN the intake
// check flags is left out, and named: the agent's (W48-02).
const vinList = (r) =>
  (r.vehicles ?? [])
    .map((v) => v.vin)
    .filter((vin) => vin && !vinUnreadable(vin))
    .join('\n') || null;
const badVehicleVinNote = (r) => {
  const bad = badVins(r.vehicles, 'vehicle');
  return bad.length
    ? `The intake's VIN isn't a valid VIN, so it isn't looked up (${bad.join('; ')}): correct it in client details, or add that vehicle yourself.`
    : null;
};

// Body type as on the intake: a Van is a Cargo Van.
const bodyType = (r, a) => {
  const t = r.vehicles?.[a.vehicles ?? 0]?.type ?? null;
  return t && /^van$/i.test(t.trim()) ? 'Cargo Van' : t;
};

/** @type {CarrierRule[]} */
export const vehicleRules = [
  // --- Vehicles --------------------------------------------------------------------------------
  {
    concept: 'quote.attachments',
    name: 'File upload (not used)',
    label: '^select files?',
    ignore: true,
  },
  // After Submit, "Thank you for the submission!" offers to copy it to another product (BOP/Package,
  // GL only, Property, Workers' Comp): not a quote question, left as the page has it (W46-09: it
  // was counted as unfamiliar in 11 quotes, 2026-11-03 – 11-05).
  {
    concept: 'quote.product',
    selector: '#product-copy',
    name: 'Product to copy the submission to (after Submit; left as the page has it)',
    ignore: true,
  },
  {
    concept: 'vehicle.vin',
    selector: '#vehLookupVin',
    path: 'amwins.vinList',
    name: 'VINs to look up (one per line)',
    source: 'derived',
    value: vinList,
    clientFact: true,
    // No VIN left to look up: the list is the agent's; some left: the rest are listed, with the warning.
    note: (r) => (vinList(r) ? null : badVehicleVinNote(r)),
    warn: (r) => (vinList(r) ? badVehicleVinNote(r) : null),
  },
  {
    concept: 'vehicle.garaging',
    selector: dataId('locationNumber', VEHICLE),
    tni: 'amwins.vehicle-location',
    name: 'Vehicle location (standard: the first, the insured)',
    kind: 'first-option',
    source: 'standard',
    value: () => 'first option',
  },
  // VIN, year, make, model come from Import Data (its wording wins). Each row below is found by
  // its VIN (the witness set by perRow in rows.js), so a vehicle the import didn't add has
  // no row and stays the agent's: nothing is typed into a blank row.
  ...['vin', 'year', 'make', 'model'].map(
    /** @returns {CarrierRule} */ (field) => ({
      concept: `vehicle.${field}`,
      selector: dataId(field, VEHICLE),
      path: `vehicles[].${field}`,
      trustPage: true,
    }),
  ),
  {
    concept: 'vehicle.type',
    selector: dataId('bodyType', VEHICLE),
    name: 'Body type (as on the intake)',
    source: 'derived',
    value: bodyType,
    replace: true,
  },
  // From the VIN decoder; required, so flagged only when it stays empty.
  {
    concept: 'vehicle.gvw',
    selector: dataId('grossVehicleWeight', VEHICLE),
    name: 'GVW (from Import Data)',
    ignore: true,
    emptyNote:
      'GVW comes from Import Data / the VIN; it stayed empty, so enter it from the registration.',
  },
  {
    concept: 'vehicle.value',
    selector: '#marketValue',
    path: 'vehicles[].value',
    name: 'Vehicle value',
    note: vehicleValueNote,
  },
  {
    concept: 'operations.for-hire',
    selector: dataId('usageType', VEHICLE),
    name: 'Usage type (For hire, for expediters / general freight)',
    kind: 'choice',
    source: 'derived',
    value: (r) => (isFreight(r) ? 'FOR HIRE' : null),
    note: freightNote('The usage type'),
  },
  {
    concept: 'operations.radius',
    selector: dataId('radius', VEHICLE),
    name: 'Radius',
    kind: 'int',
    source: 'derived',
    value: radius,
  },
  {
    concept: 'vehicle.equipment',
    tni: 'amwins.equipment',
    name: 'Permanently attached equipment (standard: No unless the intake gives a value)',
    label: '^permanently attached equipment',
    kind: 'bool',
    source: equipmentSource,
    clientFact: true,
    value: equipment,
    note: equipmentNote,
  },
];
