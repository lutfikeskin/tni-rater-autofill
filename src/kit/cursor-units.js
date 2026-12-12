// @ts-check
import { describe } from './dom.js';
import { agreesWith } from './apply.js';
/** @import { FillRun } from './cursor-run.js' */

/** @param {FillRun} run */
export function unitHolds({ state, plan, skippedField }) {
  // `needs`: one unit's steps are those naming the same unit (its intake list & index when carried,
  // else its year, make and model; a page with one vehicle has no hint, and every step there is its).
  const sameUnit = (a, b) =>
    (a.scope ?? null) === (b.scope ?? null) &&
    (a.unit && b.unit
      ? a.unit.list === b.unit.list && a.unit.index === b.unit.index
      : (a.vehicleHint ?? []).join(' ') === (b.vehicleHint ?? []).join(' '));
  const needsOf = (step) =>
    step.needs?.length
      ? plan.filter(
          (s) => s.id !== step.id && s.q != null && step.needs.includes(s.q) && sameUnit(s, step),
        )
      : [];
  // The answers on a step's unit still to give that need it: on the page, not the agent's, not
  // given or left yet, and not already showing their answer.
  const dependentsOf = (step, pairsNow) =>
    step.q == null
      ? []
      : pairsNow.filter(
          ({ step: s, control }) =>
            s.id !== step.id &&
            s.needs?.includes(step.q) &&
            sameUnit(s, step) &&
            s.value != null &&
            !s.note &&
            !s.ignore &&
            !state.handled.has(s.id) &&
            !skippedField(control) &&
            !agreesWith(s, control),
        );
  // A coverage's name without the rule's own words in brackets ("Rental reimbursement (TNI: …)").
  const coverageName = (s) => {
    const n = String(s.name ?? '')
      .replace(/\s*\(.*\)\s*$/, '')
      .trim();
    return n.charAt(0).toLowerCase() + n.slice(1);
  };
  const wordList = (xs) =>
    xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;
  const unitHeldNote = ({ step, deps, tries, code, reason }) => {
    const pre = coverageName(step);
    const why =
      code === 'answer.not-kept'
        ? `didn't stick on the page (tried ${tries} time${tries === 1 ? '' : 's'}, each once the page was quiet)`
        : `couldn't be set (${reason})`;
    return `${pre.charAt(0).toUpperCase()}${pre.slice(1)} ${why}. This vehicle's ${wordList([...new Set(deps.map(coverageName))])} depend${deps.length === 1 ? 's' : ''} on it, so the fill left ${deps.length === 1 ? 'it' : 'them'} too. Set its ${pre} yourself, then fill again.`;
  };
  const holdDependent = (s, root) => {
    state.heldFor.set(s.id, root.step.id);
    if (!root.deps.some((d) => d.id === s.id)) {
      root.deps.push(s);
      root.item.note = unitHeldNote(root);
      state.handled.set(root.step.id, { status: 'needs', note: root.item.note });
    }
    state.handled.set(s.id, {
      status: 'needs',
      note: `Waits for ${coverageName(root.step)} on this vehicle, which the page didn't keep: see that item.`,
    });
  };
  // A prerequisite that didn't take, with answers on its unit that need it still to give: one
  // needs-you item for the unit (which holds `whenClear` helpers: Recalculate and after), and its
  // dependents held behind it, none a failure of its own. False when nothing waits on it.
  const holdUnit = (step, c, item, reason, code, pairsNow) => {
    const deps = dependentsOf(step, pairsNow).map((p) => p.step);
    if (!deps.length) return false;
    const root = {
      item: { ...item, ...describe(c) },
      step,
      deps: [],
      tries: (state.retries.get(step.id) ?? 0) + 1,
      code,
      reason,
    };
    state.unitHeld.set(step.id, root);
    for (const d of deps) holdDependent(d, root);
    root.item.note = unitHeldNote(root);
    state.report.noData.push(root.item);
    state.handled.set(step.id, { status: 'needs', note: root.item.note });
    return true;
  };

  return { needsOf, holdDependent, holdUnit, coverageName };
}
