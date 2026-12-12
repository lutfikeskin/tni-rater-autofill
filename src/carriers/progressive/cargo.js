// @ts-check
import { noCargoDeductible, CARGO_DEDUCTIBLE_NOTE, cargoCommodity } from '../../util.js';

export const cargo = (r) => {
  const c = r.coverage;
  if (c.cargo === false) return 'Not selected';
  // No deductible on the intake: the agent's (TNI, 2026-10-27; from 2026-10-01 it was $1,000).
  return c.cargoLimit && !noCargoDeductible(r) ? `$${c.cargoLimit}/$${c.cargoDeductible}` : null;
};
// The deductible is a client fact: without it the limit is the agent's alone, never Luna's.
export const cargoSource = (r) =>
  r.coverage.cargo !== false && noCargoDeductible(r) ? 'fact' : 'derived';

// What the intake calls the freight -> Progressive's commodity category and commodity: TNI's
// (cargoCommodity in util.js: car or auto parts, then general freight), else the agent's.
export const commodity = cargoCommodity;

export const cargoNote = (r) =>
  r.coverage.cargo === true && !r.coverage.cargoLimit
    ? 'Cargo was requested without a limit; an agent must choose it.'
    : r.coverage.cargo !== false && noCargoDeductible(r)
      ? CARGO_DEDUCTIBLE_NOTE
      : null;
