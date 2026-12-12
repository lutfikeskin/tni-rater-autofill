// @ts-check
import { zipValue } from '../../shared/address.js';
import { trailerFinancingNote } from '../../answers/vehicles.js';
import {
  noIntakeZip,
  vehicleZipNote,
  trailerLoanLease,
  trailerValueNote,
  TRAILER_MAKE_UNOFFERED,
  trailerEquipment,
  trailerEquipmentSource,
  radiusMiles,
} from './ownership.js';
import { onPage } from './pages.js';

/** @import { CarrierRule } from '../../../types.js' */

/** @type {CarrierRule[]} */
export const trailerRules = [
  // --- Add trailer (AddTrailer) ------------------------------------------------------------
  // The active trailer's answers (TNI 2026-10-07): the intake's VIN, year, make and value, the
  // vehicle's distance, loan/lease from the trailer ownership, comprehensive/collision Yes and
  // no equipment (or the intake's equipment value). No VIN lookup here. Found on this page only
  // (the names are the vehicle's).
  ...onPage('AddTrailer', [
    {
      concept: 'trailer.vin',
      q: '2A29',
      field: 'RiskInput.VIN',
      ask: 'VIN',
      path: 'trailers[].vin',
    },
    {
      concept: 'trailer.year',
      q: '2A2A',
      field: 'RiskInput.Year',
      ask: 'Year',
      path: 'trailers[].year',
      kind: 'choice',
    },
    // A make Progressive doesn't list is the agent's (W48-05): a spelling of a listed maker is
    // theirs to pick, else Not Listed, never chosen here. Not Listed shows "Enter Trailer Make",
    // which takes the intake's make, this trailer's.
    {
      concept: 'trailer.make',
      q: '2A2B',
      field: 'RiskInput.MakeCode',
      ask: 'Make',
      path: 'trailers[].make',
      kind: 'choice',
      unofferedNote: TRAILER_MAKE_UNOFFERED,
    },
    {
      concept: 'trailer.make',
      q: '2A2C',
      field: 'RiskInput.OtherMake',
      ask: 'Enter Trailer Make',
      path: 'trailers[].make',
      name: 'Trailer make, typed (shown after Make: Not Listed)',
    },
    {
      concept: 'trailer.garaging',
      q: '2A61',
      field: 'RiskInput.PrimaryZIP',
      ask: 'Zip code where the vehicle is located',
      path: 'garaging.zip',
      name: 'Trailer ZIP',
      source: 'derived',
      value: zipValue,
      ignore: noIntakeZip,
      emptyNote: vehicleZipNote,
    },
    {
      concept: 'operations.radius',
      q: '2A65',
      source: 'derived',
      field: 'RiskInput.Radius',
      ask: 'Farthest one-way distance this trailer travels for work',
      name: 'Trailer farthest one-way distance (as the vehicle)',
      kind: 'int',
      value: radiusMiles,
    },
    {
      concept: 'trailer.loan-lease',
      q: '2AD0',
      source: 'derived',
      clientFact: true,
      field: 'RiskInput.OwnLeaseIndicator',
      ask: 'Is there a loan/lease on this trailer?',
      name: 'Trailer loan / lease (from the trailer ownership)',
      kind: 'choice',
      value: trailerLoanLease,
      note: trailerFinancingNote,
    },
    {
      concept: 'coverage.comp-coll',
      q: '2AEE',
      tni: 'progressive.trailers',
      source: 'standard',
      field: 'RiskInput.CompCollIndicator',
      ask: 'Does the customer need Comprehensive or Collision coverage to protect this trailer in an accident or loss?',
      name: 'Trailer comprehensive / collision (standard: Yes)',
      kind: 'bool',
      value: () => true,
    },
    {
      concept: 'trailer.equipment',
      q: '2AFF',
      tni: 'progressive.trailers',
      source: trailerEquipmentSource,
      field: 'RiskInput.PAValueIndicator',
      ask: 'Trailer has no equipment',
      name: 'Trailer has no equipment (standard when the intake gives no value)',
      kind: 'bool',
      value: (r) => trailerEquipment(r) == null,
    },
    {
      concept: 'trailer.equipment',
      q: '2AFC',
      source: 'derived',
      field: 'RiskInput.PAValue',
      ask: 'What is the value of the permanently attached equipment?',
      name: 'Trailer equipment value (from the intake)',
      kind: 'money',
      value: trailerEquipment,
      ignore: (r) => trailerEquipment(r) == null,
    },
    {
      concept: 'trailer.value',
      q: '2B04',
      field: 'RiskInput.NonPAValue',
      ask: 'If this trailer was sold today, how much would it be worth (excluding any permanently attached equipment)?',
      path: 'trailers[].value',
      name: 'Trailer value if sold today',
      note: trailerValueNote,
    },
  ]).map(/** @returns {CarrierRule} */ (rule) => ({ ...rule, pageOnly: true })),
];
