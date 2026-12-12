// Settings switches and the DOM controls behind them.
import { state } from './state.js';

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
/**
 * A filling switch: what Settings says (state.switches), else its box (the test harnesses' vm has
 * only boxes), else its default as Settings draws it: Replace answers off, every other one on.
 * @param {keyof import('../../../types.js').PanelSwitches} name
 * @param {string} domId
 * @returns {boolean}
 */
function switchOn(name, domId) {
  if (typeof state.switches?.[name] === 'boolean') return state.switches[name];
  const box = /** @type {HTMLInputElement | null} */ ($(domId));
  if (typeof box?.checked === 'boolean') return box.checked;
  return name !== 'overwrite';
}

export { $, switchOn };
