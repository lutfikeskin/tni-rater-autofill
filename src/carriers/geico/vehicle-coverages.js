// @ts-check
import { STANDARDS, usd } from '../../standards.js';
import {
  noEquipValue,
  valueSource,
  customizationValue,
  customizationValueNote,
  physicalDamageNote,
  physicalDamageSource,
} from './equipment.js';
import { vehicleOf, valueNote } from './vehicles.js';
import { quote, notesLine } from './questions.js';

/** @import { CarrierRule } from '../../../types.js' */

const deductible = (/** @type {number} */ a) => `${usd(a)} deductible`;
const DEDUCTIBLE = deductible(STANDARDS.deductible);
// A vehicle's rows on Quote & Coverages, one per vehicle, by the coverage their list's id ends in:
// comprehensive and collision are TNI's $1,000 deductibles, road service accepted on every vehicle
// (emergency, and heavy vehicle on a heavy truck: TNI, FL live run 4, 2026-10-21, W43-17), the rest
// the agent's.
const ROAD_SERVICE = 'I accept this coverage';
// Fire and theft and rental reimbursement on every vehicle (TNI, FL live run 5, 2026-10-21, W43-22):
// rental needs comprehensive and collision, so it follows them (physicalDamageSource).
const FIRE_THEFT = 'Not Included';
const rental = (/** @type {{ perDay: number, max: number }} */ r) =>
  `${usd(r.perDay)} Per Day, ${usd(r.max)} Max`;
const RENTAL = rental(STANDARDS.rental);
// Rental reimbursement with downtime: TNI's Not Included on every vehicle (W43-30, 2026-10-21: "always
// No"), unless a line of the intake's notes mentions downtime or rental: then the agent's, quoted.
const DOWNTIME = 'Not Included';
const downtimeMention = notesLine(/\bdown[\s-]*time\b|\brental\b/i);
const downtimeNote = (r) =>
  downtimeMention(r)
    ? `The intake's notes say ${quote(downtimeMention(r), 80)}: answer rental reimbursement with downtime yourself.`
    : null;
// Each row names its own concept (src/concepts.js).
// What a vehicle's row needs on that vehicle before GEICO offers its answers (`needs`): collision
// lists only Not Included until comprehensive (or fire and theft) is chosen, and rental and road
// service say "Comprehensive or fire & theft, and collision coverage are required before adding this
// coverage". TNI's fire and theft is Not Included, so comprehensive is the one the fill gives. A
// comprehensive the page didn't keep (GEICO live run, 2026-10-28: the Sprinter's, on a slow page) is
// then one needs-you item for the vehicle, not a failure for each row behind it.
/**
 * @param {string} concept
 * @param {string} q
 * @param {CarrierRule} rule
 * @returns {CarrierRule}
 */
function vehicleCoverage(concept, q, rule) {
  return { concept, q, selector: `[id$="_${q}"]`, scope: 'vehicle', ...rule };
}

/** @param {'COMP' | 'COLL'} q @param {string} name */
function damageCoverage(q, name) {
  const collision = q === 'COLL';
  return vehicleCoverage('coverage.comp-coll', q, {
    trailers: true,
    tni: 'geico.comp-coll',
    name,
    kind: 'choice',
    source: physicalDamageSource,
    value: () => DEDUCTIBLE,
    note: physicalDamageNote(name.toLowerCase()),
    std: { id: collision ? 'collDeductible' : 'compDeductible', write: deductible },
    ...(collision ? { needs: ['COMP'] } : {}),
  });
}

/** @param {string} q @param {string} name */
function roadService(q, name) {
  return vehicleCoverage('coverage.roadside', q, {
    tni: 'geico.road-service',
    name: `${name} (TNI: accepted)`,
    kind: 'choice',
    source: 'standard',
    value: () => ROAD_SERVICE,
    needs: ['COMP', 'COLL'],
  });
}

export const vehicleCoverages = [
  damageCoverage('COMP', 'Comprehensive'),
  damageCoverage('COLL', 'Collision'),
  vehicleCoverage('coverage.fire-theft', 'FT', {
    trailers: true,
    tni: 'geico.fire-theft',
    name: `Fire and theft (TNI: ${FIRE_THEFT})`,
    kind: 'choice',
    source: 'standard',
    value: () => FIRE_THEFT,
  }),
  vehicleCoverage('coverage.rental', 'Rental', {
    tni: 'geico.rental',
    name: `Rental reimbursement (TNI: ${RENTAL})`,
    kind: 'choice',
    source: physicalDamageSource,
    value: () => RENTAL,
    note: physicalDamageNote('rental reimbursement'),
    std: { id: 'rental', write: rental, name: (r) => `Rental reimbursement (TNI: ${rental(r)})` },
    needs: ['COMP', 'COLL'],
  }),
  vehicleCoverage('coverage.rental-downtime', 'RRWDT', {
    tni: 'geico.rental-downtime',
    name: `Rental reimbursement with downtime (TNI: ${DOWNTIME})`,
    kind: 'choice',
    source: (r) => (downtimeMention(r) ? 'fact' : 'standard'),
    value: (r) => (downtimeMention(r) ? null : DOWNTIME),
    note: downtimeNote,
    needs: ['COMP', 'COLL'],
  }),
  roadService('ERS', 'Emergency road service'),
  roadService('HVRS', 'Heavy vehicle road service'),
  vehicleCoverage('coverage.umpd', 'UMPD', {
    name: 'Uninsured motorist property damage (vehicle)',
    source: 'fact',
  }),
];

/** @type {CarrierRule[]} */
export const customizationRules = [
  // The same customization questions as on the vehicle form, per vehicle. Found by their text:
  // their rows don't name the vehicle, so with several vehicles they are the agent's.
  {
    concept: 'vehicle.equipment',
    q: 'CustomizationValue',
    ask: 'What is the total value of the customizations or modifications to the vehicle?',
    path: 'operations.equipVehicle',
    scope: 'vehicle',
    tni: 'geico.customizations',
    name: 'Customization value (the attached equipment value, else TNI: 0)',
    kind: 'money',
    source: valueSource(noEquipValue),
    value: customizationValue,
    note: customizationValueNote,
  },
  {
    concept: 'vehicle.value',
    ask: 'How much would this vehicle be worth without customizations or modifications?',
    path: 'vehicles[].value',
    scope: 'vehicle',
    name: 'Vehicle value without customizations',
    kind: 'money',
    note: valueNote('vehicle', vehicleOf),
  },
];
