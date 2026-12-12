// @ts-check
import { orderedDrivers, vehicleAt } from '../../products/personal-auto/answers.js';
import { MAX_VEHICLES, MAX_DRIVERS } from './controls.js';

/** @import { CarrierAction } from '../../../types.js' */

/** @returns {CarrierAction[]} */
export function progressivePaActions() {
  return [
    // Add extra vehicle rows on Products sequentially when the intake has more than 1 vehicle.
    ...Array.from({ length: MAX_VEHICLES - 1 }, (_, k) => {
      const idx = k + 1;
      /** @type {CarrierAction} */
      return {
        id: `addVehicle${idx + 1}`,
        steps: ['Products'],
        text: '^add a new vehicle$',
        immediate: true,
        afterActions: idx > 1 ? [`addVehicle${idx}`] : [],
        when: (r) => (r?.vehicles?.length ?? 0) > idx,
        unlessSelector: `#ProductsAA_Vehicles_List_${idx}_Embedded_Questions_List_Vin`,
        label: `Add vehicle ${idx + 1}`,
        missing: `Click "ADD A NEW VEHICLE" so vehicle ${idx + 1} can be filled.`,
        verify: { appears: `#ProductsAA_Vehicles_List_${idx}_Embedded_Questions_List_Vin` },
      };
    }),
    // Verify each entered VIN on Products right after typing it so Progressive decodes Year/Make/Model/Body Style (D6).
    ...Array.from(
      { length: MAX_VEHICLES },
      (_, idx) =>
        /** @type {CarrierAction} */ ({
          id: `verifyVin${idx + 1}`,
          steps: ['Products'],
          token: `vinSearchButton_${idx}`,
          immediate: true,
          after: [`vehicles[${idx}].vin`],
          when: (r) => !!vehicleAt(r, idx)?.vin,
          unlessSelector: `.vin-input.verified #ProductsAA_Vehicles_List_${idx}_Embedded_Questions_List_Vin`,
          verify: {
            appears: `.vin-input.verified #ProductsAA_Vehicles_List_${idx}_Embedded_Questions_List_Vin`,
          },
          label: `Verify VIN for vehicle ${idx + 1}`,
          missing: `Click the VIN verify icon on vehicle ${idx + 1} to decode Year/Make/Model.`,
        }),
    ),
    // Add extra household member rows on Household Members sequentially when the intake has more than 1 driver.
    ...Array.from({ length: MAX_DRIVERS - 1 }, (_, k) => {
      const idx = k + 1;
      /** @type {CarrierAction} */
      return {
        id: `addDriver${idx + 1}`,
        steps: ['Household Members'],
        text: '^add more people$',
        immediate: true,
        afterActions: idx > 1 ? [`addDriver${idx}`] : [],
        when: (r) => orderedDrivers(r).length > idx,
        unlessSelector: `#People_Drivers_List_${idx}_Embedded_Questions_List_FirstName`,
        label: `Add household member ${idx + 1}`,
        missing: `Click "ADD MORE PEOPLE" so driver ${idx + 1} can be filled.`,
        verify: { appears: `#People_Drivers_List_${idx}_Embedded_Questions_List_FirstName` },
      };
    }),
    // Coverages: click Recalculate whenever edits make it appear so the updated rate & bill plans load.
    // Omit `missing`: when rates are already current, Progressive hides Recalculate, so its absence is normal.
    {
      id: 'recalculate',
      steps: ['Coverages'],
      text: '^recalculate$',
      whenClear: true,
      verify: 'gone',
      label: 'Recalculate',
    },
    // Portfolio: open the quote PDF via Email/Print once the step is clear (never binds or submits).
    {
      id: 'emailPrint',
      steps: ['Portfolio'],
      text: '^email/print$',
      whenClear: true,
      once: true,
      verify: 'download',
      label: 'Email/Print',
    },
  ];
}
