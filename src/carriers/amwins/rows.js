// @ts-check

/** @import { CarrierRule } from '../../../types.js' */

// Fields in repeating sections, by the data-id the page gives them.
export const dataId = (id, within = '') => `${within ? `${within} ` : ''}[data-id="${id}"]`;
export const DRIVER = '#driversPanel';
export const VEHICLE = '#vehiclesPanel';
export const VEHICLE_COVERAGES = '#vehicleCoveragesPanel';
// AmWINS shows several repeater rows on one page. Give every row its own values;
// the active-driver picker is for carriers that show one driver page at a time.
/** @param {CarrierRule[]} rules @returns {CarrierRule[]} */
export const perRow = (rules) =>
  rules.map(
    /** @returns {CarrierRule} */ (rule) => {
      let selector = rule.selector;
      if (selector === '#marketValue') {
        selector = dataId('costNew', VEHICLE);
      } else if (rule.label === '^permanently attached equipment') {
        selector = dataId('permanentlyAttachedEquipment', VEHICLE) + ' input[type="radio"]';
      }

      const panel = [DRIVER, VEHICLE, VEHICLE_COVERAGES].find((id) => selector?.startsWith(id));
      if (!panel) return rule;
      const list = panel === DRIVER ? 'drivers' : 'vehicles';

      // A vehicle's row is the one showing its VIN (the witness), whatever its position: Import
      // Valid Records draws the rows in its own order, and a VIN it rejected has no row (that
      // vehicle's answers stay the agent's). Until the import lands the rows show no VIN, so
      // nothing is typed into a row before it. Drivers and the coverage rows have no VIN: theirs
      // are still the row at the unit's position.
      if (panel === VEHICLE) {
        return {
          ...rule,
          repeat: list,
          witness: { selector: '[data-id="vin"]', path: 'vehicles[].vin' },
          repeatSelector: (r) =>
            r[list].length > 1 ? selector.replace(panel, `${panel} .app-rp-section`) : selector,
        };
      }
      return {
        ...rule,
        repeat: list,
        repeatSelector: (r, a) =>
          r[list].length > 1
            ? selector.replace(panel, `${panel} > .app-rp-section[data-id="${a[list]}"]`)
            : rule.selector || selector,
      };
    },
  );
