// @ts-check
import { isLongHaul, parseRadius } from '../../normalize.js';
import { vinUnreadable } from '../../shared/parse.js';
import { parking } from './address.js';
import {
  noEquipValue,
  customization,
  customizationNote,
  valueSource,
  customizationValue,
  customizationValueNote,
  noTrailerValue,
  trailerCustomizationValue,
  trailerCustomizationNote,
  physicalDamageNote,
  physicalDamageSource,
} from './equipment.js';
import { VEHICLE_FORM, TRAILER_FORM, OWNER_CHECK, VEHICLES } from './activation.js';
import { OWNER_IDENTITY } from './account.js';
import { on, fact, quote } from './questions.js';
import { INTERCHANGE_TYPES } from './optional-coverages.js';

/** @import { CarrierRule } from '../../../types.js' */

// The chooser's answer for it: Vehicle or Trailer (null on the driver list, or with none to add).
const chosen = (r, a) => ({ vehicles: 'Vehicle', trailers: 'Trailer' })[a.adding?.list] ?? null;
// --- Vehicles and trailers ---------------------------------------------------------------------

export const vehicleOf = (r, a) => r.vehicles?.[a.vehicles ?? 0] ?? null;
const trailerOf = (r, a) => r.trailers?.[a.trailers ?? 0] ?? null;
// With a VIN the decode sets year, make and model (and disables make and model): they are checked
// against the intake, never typed (a decode that differs is flagged). Without one they are typed.
// A VIN the intake check flags (vin.invalid) is none here: never typed (plan.js), so "VIN at hand"
// is the agent's, and the year, make and model are typed for them (W48-02).
const vinOf = (r, a) => vehicleOf(r, a)?.vin ?? null;
const badVin = (r, a) => (vinOf(r, a) ? vinUnreadable(vinOf(r, a)) : null);
const hasVin = (r, a) => !!vinOf(r, a) && !badVin(r, a);
const vinAtHandNote = (r, a) =>
  hasVin(r, a)
    ? null
    : badVin(r, a)
      ? `The intake's VIN for this vehicle, "${vinOf(r, a)}", ${badVin(r, a)}: correct it in client details, or answer it yourself.`
      : 'The intake has no VIN for this vehicle: answer it yourself.';
// GEICO's VIN decode redraws the vehicle form, clearing the type, distance and personal use given
// before it (FL live run 2, 2026-10-21: the Cascadia's Tractor was cleared three times). With a VIN,
// the form's answers wait for the decoded year (pagekit waitFor).
const afterDecode = (r, a) => (hasVin(r, a) ? 'GiveYear' : null);

const typeNote = (unit, of) => (r, a) => {
  const type = of(r, a)?.type;
  return type
    ? `The ${unit} type is yours to pick: the intake says ${quote(type)}.`
    : `The intake has no type for this ${unit}: pick it yourself.`;
};
// TNI, 2026-10-21: a cargo van (the intake's "Van", or "Cargo Van") is GEICO's Delivery Van, not
// one of its four other vans, and a Semi Truck is GEICO's Tractor. Any other type but a box truck
// (below) stays the agent's pick.
const CARGO_VAN = /^(?:cargo\s+)?van$/i;
const SEMI_TRUCK = /^semi[\s-]*truck$/i;
// TNI, 2026-10-26, W44-32 (PA live run: the agent picked Box/Straight Truck): an intake "Box Truck"
// is GEICO's Box Truck where GEICO offers one, else its Box/Straight Truck (`choiceAliases`, in order).
const BOX_TRUCK = /^box\s+truck$/i;
const vehicleType = (r, a) => {
  const type = String(vehicleOf(r, a)?.type ?? '').trim();
  return CARGO_VAN.test(type)
    ? 'Delivery Van'
    : SEMI_TRUCK.test(type)
      ? 'Tractor'
      : BOX_TRUCK.test(type)
        ? 'Box Truck'
        : null;
};
const vehicleTypeAliases = (r, a) =>
  vehicleType(r, a) === 'Box Truck' ? ['Box/Straight Truck'] : [];
export const valueNote = (unit, of) => (r, a) => {
  const v = of(r, a)?.value;
  return v != null && typeof v !== 'number'
    ? `The intake's ${unit} value ${quote(v)} isn't a dollar amount: enter it yourself.`
    : null;
};
// GEICO's custom trailer make box allows at most 25 characters (W49-21): hold longer values with a
// note quoting the intake text instead of failing answer.too-long; never truncate.
const MAX_MAKE = 25;
const customMakeNote = (r, a) => {
  const raw = String(trailerOf(r, a)?.make ?? '');
  return raw.length > MAX_MAKE
    ? `The intake's trailer make ${quote(raw)} is longer than GEICO's ${MAX_MAKE} characters: enter it yourself.`
    : null;
};
// Farthest one-way distance: the intake's radius in miles, as GEICO's band; long haul ("Unlimited",
// OTR, 48 states) is 501 miles, "More than 500". The FL list starts at 101-200: a band the page
// doesn't offer fails to the agent, never the lowest one offered. An open radius ("500+", "over
// 300"; the reader keeps only its number) is a lower bound: from 500 up it is "More than 500", any
// other is the agent's. Miles the agent entered on the Intake step count as written.
const miles = (r) => r.operations.radiusMiles ?? (isLongHaul(r.operations.radius) ? 501 : null);
const OPEN_RADIUS = /\d\s*\+|\b(?:over|more than|greater than|at least|beyond|above)\s+\d/i;
const openRadius = (r) =>
  r.operations.radiusMiles != null &&
  OPEN_RADIUS.test(String(r.operations.radius ?? '')) &&
  parseRadius(r.operations.radius).miles === r.operations.radiusMiles;
const distanceBand = (r) => {
  const n = miles(r);
  if (n == null) return null;
  if (openRadius(r)) return n >= 500 ? 'More than 500' : null;
  return n <= 25
    ? '0-25'
    : n <= 50
      ? '26-50'
      : n <= 100
        ? '51-100'
        : n <= 200
          ? '101-200'
          : n <= 300
            ? '201-300'
            : n <= 500
              ? '301-500'
              : 'More than 500';
};
const distanceNote = (r) =>
  miles(r) == null && r.operations.radius
    ? `The intake's radius ${quote(r.operations.radius, 40)} isn't a number of miles: answer it yourself.`
    : distanceBand(r) == null && openRadius(r)
      ? `The intake's radius ${quote(r.operations.radius, 40)} gives only a lower bound: pick the band yourself.`
      : null;

// Personal use: the intake's one answer for the business. No is No for every vehicle; Yes only
// with one vehicle (with several, which one isn't on the intake).
const personalUse = (r) =>
  r.operations.personalUse === false
    ? false
    : r.operations.personalUse === true && (r.vehicles?.length ?? 0) === 1
      ? true
      : null;
const personalUseNote = (r) =>
  r.operations.personalUse === true && (r.vehicles?.length ?? 0) > 1
    ? `The intake says vehicles are used personally but not which of the ${r.vehicles.length}: answer it for this vehicle yourself.`
    : null;
// The trailer form's own type ("Which of the following best describes the customer's trailer?"): the
// intake's trailer type by the same names (the maintainer, 2026-11-09, after a GEICO recording where
// the AI assistant was asked for it and cited the interchange rule). Enclosed, Step Deck, Other or
// none stay the agent's pick.
// Only the map's own keys (review of #536: "constructor" would read an inherited value).
const trailerType = (r, a) => {
  const type = trailerOf(r, a)?.type;
  return typeof type === 'string' && Object.hasOwn(INTERCHANGE_TYPES, type)
    ? INTERCHANGE_TYPES[type]
    : null;
};

/** @type {CarrierRule[]} */
export const vehicleRules = [
  // --- Vehicles ------------------------------------------------------------------------------
  // The owner's identity again, with the Social Security number.
  ...on(VEHICLES, { whenShown: OWNER_CHECK }, OWNER_IDENTITY),
  ...on(VEHICLES, {}, [
    // The chooser behind Add Vehicle or Trailer: the unit the panel is adding (the intake's next
    // vehicle, then trailer, not on the quote: pickUnitToAdd), also when the agent clicked "+".
    // With none left, or the list not read yet, it is the agent's (a fact: never the AI assistant's).
    {
      concept: 'quote.unit-entry',
      field: 'GiveVehicleOrTrailer',
      ask: 'What would the customer like to add?',
      name: 'Vehicle or trailer to add (the next intake unit not on the quote)',
      kind: 'choice',
      source: (r, a) => (chosen(r, a) ? 'derived' : 'fact'),
      value: chosen,
      note: (r, a) =>
        chosen(r, a)
          ? null
          : 'Every intake vehicle and trailer looks to be on the quote already: pick Vehicle or Trailer for the unit you are adding yourself.',
    },
    // GEICO works it out from the values (disabled), on both forms.
    {
      concept: 'vehicle.value',
      field: 'GiveStatedAmount',
      name: 'Stated amount (GEICO works it out)',
      ignore: true,
    },
  ]),
  ...on(VEHICLES, { whenShown: VEHICLE_FORM }, [
    {
      concept: 'vehicle.vin',
      field: 'YesNoPreQuoteHaveFullVinActivity',
      ask: "Entering the customer's VIN can help speed things up. Do you have it handy?",
      path: 'vehicles[].vin',
      name: 'VIN at hand',
      kind: 'bool',
      source: 'derived',
      value: (r, a) => (hasVin(r, a) ? true : null),
      note: vinAtHandNote,
    },
    { concept: 'vehicle.vin', field: 'GiveVinPreQuote', path: 'vehicles[].vin', name: 'VIN' },
    {
      concept: 'vehicle.year',
      field: 'GiveYear',
      ask: 'Year',
      path: 'vehicles[].year',
      name: 'Vehicle year',
      kind: 'choice',
      verifyOnly: hasVin,
    },
    {
      concept: 'vehicle.make',
      field: 'GiveMake',
      path: 'vehicles[].make',
      name: 'Vehicle make',
      kind: 'choice',
      verifyOnly: hasVin,
    },
    {
      concept: 'vehicle.model',
      field: 'GiveModel',
      path: 'vehicles[].model',
      name: 'Vehicle model',
      kind: 'choice',
      verifyOnly: hasVin,
    },
    // 40 kinds of vehicle: "Van" alone is five of them.
    {
      concept: 'vehicle.type',
      field: 'GiveOtherVehicleType',
      waitFor: afterDecode,
      ask: "Which of the following best describes the customer's vehicle?",
      tni: 'geico.vehicle-type',
      name: "Vehicle type (Delivery Van for a cargo van, Tractor for a semi truck, Box Truck or else Box/Straight Truck for a box truck, else the agent's pick)",
      kind: 'choice',
      source: (r, a) => (vehicleType(r, a) ? 'standard' : null),
      value: vehicleType,
      choiceAliases: vehicleTypeAliases,
      note: (r, a) => (vehicleType(r, a) ? null : typeNote('vehicle', vehicleOf)(r, a)),
    },
    {
      concept: 'vehicle.equipment',
      field: 'GiveAnyVehicleCustomizationYesNo',
      waitFor: afterDecode,
      ask: 'Does the customer have any customizations?',
      path: 'operations.equipVehicle',
      tni: 'geico.customizations',
      name: 'Customizations (from the attached equipment value)',
      kind: 'bool',
      source: valueSource(noEquipValue),
      clientFact: true,
      value: customization,
      note: customizationNote,
    },
    {
      concept: 'vehicle.equipment',
      field: 'GiveTotalCustomizationValue',
      waitFor: afterDecode,
      ask: 'What is the total value of the customizations or modifications to the vehicle?',
      path: 'operations.equipVehicle',
      tni: 'geico.customizations',
      name: 'Customization value (the attached equipment value, else TNI: 0)',
      kind: 'money',
      source: valueSource(noEquipValue),
      value: customizationValue,
      note: customizationValueNote,
    },
    // Its value without the customizations: the intake's vehicle value (today's, never cost new).
    {
      concept: 'vehicle.value',
      field: 'GiveCostExcludingPermanentlyAttachedEquipment',
      waitFor: afterDecode,
      path: 'vehicles[].value',
      name: 'Vehicle value without customizations',
      kind: 'money',
      note: valueNote('vehicle', vehicleOf),
    },
    fact('vehicle.cost-new', 'GiveDetailedCostNew', 'Cost new', {
      note: "What the vehicle cost new isn't on the intake (its value there is today's): answer it yourself.",
    }),
    // Also sets GEICO's lowest liability limit: never worked out from the type or model. TNI
    // (2026-10-21): GEICO's own band, from the VIN, is kept.
    {
      concept: 'vehicle.gvw',
      field: 'GiveGrossVehicleWeight',
      ask: 'What is the Gross Vehicle Weight (GVW)?',
      name: 'Gross vehicle weight (as GEICO has it)',
      ignore: true,
      emptyNote:
        "GEICO left the gross vehicle weight empty, and it isn't on the intake: answer it from the registration.",
    },
    {
      concept: 'coverage.comp-coll',
      field: 'GiveCommercialVehicleCompCollision',
      waitFor: afterDecode,
      ask: 'Would the customer like to add comprehensive or collision coverage?',
      tni: 'geico.comp-coll',
      name: 'Comprehensive or collision wanted (TNI: Yes)',
      kind: 'bool',
      source: physicalDamageSource,
      value: () => true,
      note: physicalDamageNote('whether to add comprehensive or collision'),
    },
    ...parking('vehicle'),
    {
      concept: 'operations.radius',
      field: 'GiveFarthestOneWayDistance',
      waitFor: afterDecode,
      ask: 'What is the farthest one-way distance (in miles) this vehicle travels for work?',
      name: 'Farthest one-way distance (from the radius)',
      kind: 'choice',
      source: 'derived',
      value: distanceBand,
      note: distanceNote,
    },
    {
      concept: 'operations.personal-use',
      field: 'GiveCommercialVehicleForPersonalUse',
      waitFor: afterDecode,
      ask: 'Is this vehicle ever used for personal use?',
      path: 'operations.personalUse',
      name: 'Personal use',
      kind: 'bool',
      source: 'derived',
      value: personalUse,
      note: personalUseNote,
    },
    fact(
      'vehicle.registered-state',
      'GiveRegisteredStateYesNo',
      'Registered in the garaging state',
    ),
    // GEICO's pre-selected anti-theft answer is kept as it is (TNI, 2026-11-25, W49-11); when GEICO
    // leaves it empty, No, as Progressive's "If not selected automatically, no" (TNI, 2026-12-03,
    // W50-04, replacing W49-11's "empty: the agent's": 28 KY quotes held on it).
    {
      concept: 'vehicle.anti-theft',
      field: 'GiveAnyAntiTheftDeviceInstalledYesNo',
      ask: 'Are there any anti-theft devices installed on this vehicle?',
      tni: 'geico.anti-theft',
      name: 'Anti-theft devices installed (as GEICO has it, else TNI: No)',
      kind: 'bool',
      source: 'standard',
      value: () => false,
      keepPreset: true,
    },
    // The devices GEICO shows after its pre-selected Yes, with its own boxes ticked: kept as GEICO has
    // them (W50-04: GEICO's preset kept), as Progressive's anti-theft boxes from the VIN lookup.
    ...[
      ['AlarmSystem', 'Active Alarm'],
      ['PassiveSystem', 'Passive Alarm'],
      ['ActiveSystem', 'Active Fuel Cut-Off'],
      ['RecoverySystem', 'Passive Fuel Cut-Off'],
    ].map(
      /** @returns {CarrierRule} */ ([box, ask]) => ({
        concept: 'vehicle.anti-theft',
        field: `GiveAntiTheftDevicesMultiSelectorTypeActivity.${box}`,
        ask,
        name: `${ask} (as GEICO has it)`,
        ignore: true,
      }),
    ),
    // Shown for other uses (hidden on the captured quotes): a commercial quote doesn't make them Yes.
    fact('operations.delivery', 'GiveVehicleUsedForPackageDelivery', 'Used for package delivery'),
    fact('operations.delivery', 'GiveVehicleIsUsedForFoodDelivery', 'Used for food delivery'),
    fact('vehicle.use', 'GiveVehicleUsedForBusinessOperations', 'Used for business operations'),
    fact('vehicle.use', 'GiveVehicleUsedForPrimarySourceOfIncome', 'Primary source of income'),
    fact(
      'operations.special-hauls',
      'GiveVehicleTowingOrRepossessionYesNo',
      'Towing or repossession',
    ),
  ]),
  // The trailer form (NE): the active trailer's answers, never a vehicle's.
  ...on(VEHICLES, { whenShown: TRAILER_FORM }, [
    {
      concept: 'trailer.year',
      field: 'GiveYear',
      ask: 'Year',
      path: 'trailers[].year',
      name: 'Trailer year',
      kind: 'choice',
    },
    // The trailer form's make is a text box (the vehicle form's a list, GiveMake): the intake's (W48-05);
    // values over 25 characters are held with a note quoting the intake text (W49-21).
    {
      concept: 'trailer.make',
      field: 'GiveCustomMake',
      ask: 'Make',
      path: 'trailers[].make',
      name: 'Trailer make',
      note: customMakeNote,
    },
    // 19 kinds of trailer: a gooseneck hitch isn't a Gooseneck Trailer.
    {
      concept: 'trailer.type',
      field: 'GiveOtherVehicleType',
      q: 'GiveOtherVehicleType.trailer',
      ask: "Which of the following best describes the customer's trailer?",
      name: "Trailer type (Dry Van is Dry Freight Trailer, Flatbed Flatbed Trailer, Reefer Refrigerated Dry Freight Trailer, Lowboy Lowboy Trailer, Tanker Tank Trailer; else the agent's pick)",
      kind: 'choice',
      source: (r, a) => (trailerType(r, a) ? 'derived' : null),
      value: trailerType,
      note: (r, a) => (trailerType(r, a) ? null : typeNote('trailer', trailerOf)(r, a)),
    },
    {
      concept: 'coverage.comp-coll',
      field: 'GiveCommercialVehicleCompCollision',
      q: 'GiveCommercialVehicleCompCollision.trailer',
      ask: 'Would the customer like to add comprehensive or collision coverage?',
      tni: 'geico.comp-coll',
      name: 'Trailer comprehensive or collision wanted (TNI: Yes)',
      kind: 'bool',
      source: physicalDamageSource,
      value: () => true,
      note: physicalDamageNote('whether to add comprehensive or collision on this trailer'),
    },
    {
      concept: 'trailer.equipment',
      field: 'GiveTotalCustomizationValue',
      q: 'GiveTotalCustomizationValue.trailer',
      path: 'trailerInfo.equipTrailer',
      tni: 'geico.customizations',
      name: 'Trailer customization value (the trailer equipment value, else TNI: 0)',
      kind: 'money',
      source: valueSource(noTrailerValue),
      value: trailerCustomizationValue,
      note: trailerCustomizationNote,
    },
    {
      concept: 'trailer.value',
      field: 'GiveCostExcludingPermanentlyAttachedEquipment',
      path: 'trailers[].value',
      name: 'Trailer value without customizations',
      kind: 'money',
      note: valueNote('trailer', trailerOf),
    },
    ...parking('trailer'),
    {
      concept: 'operations.radius',
      field: 'GiveFarthestOneWayDistance',
      q: 'GiveFarthestOneWayDistance.trailer',
      name: 'Trailer farthest one-way distance (from the radius)',
      kind: 'choice',
      source: 'derived',
      value: distanceBand,
      note: distanceNote,
    },
    fact(
      'trailer.registered-state',
      'GiveRegisteredStateYesNo',
      'Trailer registered in the garaging state',
      { q: 'GiveRegisteredStateYesNo.trailer' },
    ),
  ]),
];
