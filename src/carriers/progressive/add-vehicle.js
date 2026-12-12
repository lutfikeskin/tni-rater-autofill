// @ts-check
import { zipValue } from '../../shared/address.js';
import { vehicleValueNote, vehicleFinancingNote } from '../../answers/vehicles.js';
import { vehicleRow } from './amounts.js';
import {
  noIntakeZip,
  vehicleZipNote,
  ownedUnderYearSource,
  ownedUnderYearNote,
  loanLease,
  offTrailerPages,
  radiusMiles,
  vehicleEquipment,
  equipmentOver,
  equipment,
  equipmentSource,
  equipmentNote,
} from './ownership.js';
import { vehicleTypeNote } from './tiles.js';
import { forHire, forHireNote } from './classification.js';
import { onPage } from './pages.js';

/** @import { CarrierRule } from '../../../types.js' */

/** @type {CarrierRule[]} */
export const vehicleRules = [
  // --- Add vehicle (AddVehicle) ----------------------------------------------------------------
  ...onPage(
    ['AddVehicle', 'MostCommonVehicles'],
    [
      {
        concept: 'quote.unit-entry',
        q: '2B00',
        ask: 'Add Vehicle By',
        name: 'Vehicle entry method (agent chooses VIN)',
        ignore: true,
      },
      // GVW: the VIN lookup's choice, kept as it is; when the lookup left it empty, the list's first
      // option (TNI, 2026-11-04, FL live recording: a 2023 International box truck's lookup left it
      // empty and no step named it, so the panel never showed it; the maintainer: "the first option,
      // never empty"). Found by its wording: the live page's question id is 2C41, older captures' 2BB4,
      // and older captures have no data-model name.
      {
        concept: 'vehicle.gvw',
        q: '2BB4',
        tni: 'progressive.gvw',
        source: 'standard',
        ask: 'What is the gross vehicle weight?',
        name: "Gross vehicle weight (the VIN lookup's, else TNI: the first option)",
        kind: 'first-option',
        value: () => 'first option',
        keepPreset: true,
      },
      // Annual mileage, on its own (not tied to GVW): the VIN lookup sometimes selects it and sometimes
      // doesn't. Its choice is kept as it is; when nothing is selected, the list's first option (TNI,
      // 2026-11-04: "if empty, the first; if filled, leave it"). Each vehicle's list starts elsewhere.
      {
        concept: 'vehicle.annual-mileage',
        q: '2BCB',
        tni: 'progressive.annual-mileage',
        source: 'standard',
        field: 'RiskInput.AnnualMileage',
        ask: 'Annual Mileage',
        name: "Annual mileage (the VIN lookup's, else TNI: the first option)",
        kind: 'first-option',
        value: () => 'first option',
        keepPreset: true,
      },
      // Safety equipment (FL): the VIN lookup answers these; Progressive's answers are kept, and only
      // a box the lookup leaves empty goes to the agent.
      ...[
        ['2BA1', 'Anti-lock brakes', 'Anti-Lock Brakes?', 'RiskInput.AntiLockBrakes'],
        ['2BAE', 'Driver-side airbag', 'Driver-Side Airbag?', 'RiskInput.Airbag'],
      ].map(
        /** @returns {CarrierRule} */ ([q, name, ask, field]) => ({
          concept: 'vehicle.safety-features',
          q,
          field,
          ask,
          name: `${name} (from VIN lookup)`,
          ignore: true,
          emptyNote: `${name}: comes from the VIN lookup, which left it empty. Answer it yourself.`,
        }),
      ),
      // The anti-theft device: Progressive's own choice (the VIN lookup's) when it made one, and None
      // when it didn't (TNI, 2026-10-26, W44-32: "If not selected automatically, no"; KY live run, where
      // the list was unfamiliar and the agent picked None). FL's list (None, Standard, Recovery) and
      // KY's (None, Anti-Theft Device 1 to 3, with no caption of its own) have their own names.
      ...[
        ['2BAC', 'RiskInput.AntiTheftDevice', 'Anti-Theft Device Discount'],
        ['2CFA', 'RiskInputNonShredded.AntiTheftDeviceAgentOptions', null],
      ].map(
        /** @returns {CarrierRule} */ ([q, field, ask]) => ({
          concept: 'vehicle.anti-theft',
          q,
          field,
          ...(ask ? { ask } : {}),
          source: 'standard',
          tni: 'progressive.anti-theft',
          name: "Anti-theft device (Progressive's, else TNI: None)",
          kind: 'choice',
          value: () => 'None',
          keepPreset: true,
        }),
      ),
      // Asked only when the VIN lookup decodes a vehicle other than the tile picked from the intake's
      // type (TN 2026-10-08: an intake "Van" whose VIN was a truck tractor). The agent's pick, with
      // the mismatch named.
      {
        concept: 'vehicle.type',
        field: 'RiskInput.VehicleTypeToDisplay',
        ask: 'Vehicle Type',
        name: 'Vehicle type (asked when the VIN lookup disagrees with the tile)',
        ignore: true,
        scope: 'vehicle',
        emptyNote: vehicleTypeNote,
      },
      {
        concept: 'vehicle.vin',
        q: '2B20',
        field: 'RiskInput.VIN',
        ask: 'Vehicle Identification Number (VIN)',
        path: 'vehicles[].vin',
      },
      // No ZIP on the intake: whatever ZIP Progressive put here is left, not asked (TNI, 2026-10-20:
      // "We verified the address through the DOT, so we dont need to see this question every
      // time"); a field still empty after the fill is the agent's, and an intake ZIP still fills.
      {
        concept: 'vehicle.garaging',
        q: '2B92',
        field: 'RiskInput.PrimaryZIP',
        ask: 'Zip code where the vehicle is located',
        path: 'garaging.zip',
        source: 'derived',
        value: zipValue,
        ignore: noIntakeZip,
        emptyNote: vehicleZipNote,
      },
      // "Unlimited" / long haul becomes 501 miles, which picks "More than 500 miles".
      {
        concept: 'operations.radius',
        q: '2B9D',
        source: 'derived',
        field: 'RiskInput.Radius',
        ask: 'Farthest one-way distance this vehicle typically travels (90% or more of the time)',
        name: 'Farthest one-way distance',
        kind: 'int',
        value: radiusMiles,
      },
      {
        concept: 'operations.personal-use',
        q: '2C05',
        source: 'derived',
        field: 'BCBTUVehQuestions.V01Use',
        ask: 'Is this vehicle used for business, personal or both?',
        name: 'Business / personal use',
        kind: 'choice',
        value: (r) =>
          r.operations.personalUse === false
            ? 'Business Only'
            : r.operations.personalUse
              ? 'Business & Personal'
              : null,
      },
      {
        concept: 'operations.for-hire',
        q: '2C1A',
        source: 'derived',
        field: 'BCBTUVehQuestions.V03GoodsHaulIndicator',
        ask: 'Is this vehicle used to haul goods on a For-Hire basis?',
        name: 'Hauls for hire (expediters and freight haulers)',
        kind: 'bool',
        value: forHire,
        note: forHireNote,
      },
      // Loan / lease: from the intake's vehicle ownership (also read from the claims-box notes);
      // none given is the agent's.
      {
        concept: 'vehicle.loan-lease',
        q: '2CA7',
        source: 'derived',
        clientFact: true,
        field: 'RiskInput.OwnLeaseIndicator',
        ask: 'Is there a loan/lease on this vehicle?',
        name: 'Loan / lease (from the vehicle ownership)',
        kind: 'choice',
        value: loanLease,
        note: vehicleFinancingNote,
      },
      // NJ: who the vehicle is registered to. Not on the intake: the agent's (2026-10-09).
      {
        concept: 'vehicle.registrant',
        q: '2C97',
        source: 'fact',
        ask: 'Vehicle Registrant?',
        name: 'Vehicle registrant',
        kind: 'choice',
        note: "Who the vehicle is registered to isn't on the intake: answer it yourself.",
      },
      // NJ safety equipment boxes: the VIN lookup ticks what the vehicle has; left as Progressive set them.
      ...[
        ['2C2C', 'Anti-Lock Brakes'],
        ['2C2D', 'Traction Control'],
        ['2C2E', 'Five MPH Bumpers'],
        ['2C45', 'Anti-Theft Device 1'],
        ['2C46', 'Anti-Theft Device 2'],
        ['2C47', 'Anti-Theft Device 3'],
        ['2C48', 'Anti-Theft Device 4'],
      ].map(
        /** @returns {CarrierRule} */ ([q, ask]) => ({
          concept: /^Anti-Theft/.test(ask) ? 'vehicle.anti-theft' : 'vehicle.safety-features',
          q,
          ask,
          name: `${ask} (from VIN lookup)`,
          ignore: true,
        }),
      ),
      {
        concept: 'coverage.comp-coll',
        q: '2CCC',
        tni: 'progressive.comp-coll',
        source: 'standard',
        field: 'RiskInput.CompCollIndicator',
        ask: 'Does the customer need Comprehensive or Collision coverage to protect this vehicle in an accident or loss?',
        name: 'Comprehensive / collision (standard: Yes)',
        kind: 'bool',
        value: () => true,
      },
      // Found by its text: its data-model name is the trailer's too (kept to the trailer pages).
      // Shown once the band says more than $2,000: the intake's equipment value.
      {
        concept: 'vehicle.equipment',
        q: '2CE0',
        source: 'derived',
        ask: 'What is the value of the permanently attached equipment?',
        name: 'Attached equipment amount (from the intake, over $2,000)',
        kind: 'money',
        value: vehicleEquipment,
        ignore: (r) => !equipmentOver(r),
        scope: 'vehicle',
      },
      // SC (2026-10-19): whether the insured has had the vehicle less than a year. Not on the intake;
      // TNI's standard No (after a live run, where the agent answered it).
      {
        concept: 'vehicle.ownership-length',
        q: '2C06',
        tni: 'progressive.vehicle-under-year',
        source: ownedUnderYearSource,
        field: 'RiskInput.VehicleOwnershipLessThanAYear',
        ask: 'Has the insured or their hired driver had the vehicle less than one (1) year?',
        name: 'Had the vehicle less than one year (standard: No)',
        kind: 'bool',
        value: () => false,
        note: ownedUnderYearNote,
      },
      // SC (2026-10-07): how long the insured has had the vehicle. Not on the intake: the agent's (TNI).
      {
        concept: 'vehicle.ownership-length',
        q: '2C09',
        source: 'fact',
        field: 'RiskInput.LengthOfVehicleOwnershipQuestion',
        ask: 'How long has the insured or their hired driver had the vehicle?',
        name: "How long the insured has had the vehicle (the agent's)",
        note: () =>
          "How long the insured has had this vehicle isn't on the intake: answer it yourself.",
      },
      // Asked here for the vehicle being added, and on Rates (FL, NC, OH) once per vehicle, where each
      // row gets its own vehicle's answer: the same fields, one rule each (scope: 'vehicle').
      {
        concept: 'vehicle.equipment',
        q: '2CCE',
        tni: 'progressive.equipment',
        source: 'standard',
        field: 'RiskInput.PAValueOptions',
        ask: 'What is the total value of all permanently attached equipment (including aftermarket parts, mounted equipment, and modifications)?',
        name: 'Attached equipment value (standard: $0 to $2,000 unless the intake gives more)',
        kind: 'choice',
        value: equipment,
        note: equipmentNote,
        ...vehicleRow,
      },
      {
        concept: 'vehicle.equipment',
        q: '2CE3',
        tni: 'progressive.equipment',
        source: equipmentSource,
        field: 'RiskInput.PAValueIndicator',
        ask: 'Vehicle has no equipment',
        name: 'Vehicle has no equipment (standard when the intake gives none; up to $2,000 on the intake)',
        kind: 'bool',
        value: (r) => !equipmentOver(r),
        scope: 'vehicle',
      },
      {
        concept: 'vehicle.value',
        q: '2CE8',
        field: 'RiskInput.NonPAValue',
        ask: 'If this vehicle was sold today, how much would it be worth (excluding any permanently attached equipment)?',
        path: 'vehicles[].value',
        name: 'Vehicle value if sold today',
        note: vehicleValueNote,
        scope: 'vehicle',
      },
    ],
  ).map(offTrailerPages),
];
