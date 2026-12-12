// @ts-check
import { adapter, currentPage } from './adapter.js';
import { collectControls, stepKey } from './dom.js';
import { BUTTON_HALT, STEP_UNREAD_HALT } from './guard.js';
import { assign } from './apply.js';
/** @import { FillRun } from './cursor-run.js' */
/** @import { FillPage } from './cursor-page.js' */

/**
 * @param {FillRun} run
 * @param {FillPage} page
 */
export function readRound(run, page, formUnit, unitNamedNow, thisFill, unitGroups) {
  const { state, halt, startPage, plan, skipBy, skipWhere, skippedField } = run;
  const { atStopStep, stepChanged, steppedPlan, hasSteps, agentStructuralChange } = page;
  // The agent's Next changes the step without a new address: on a step that is the agent's the
  // fill does nothing more, and another step is left to a fill of its own.
  if (atStopStep()) return null;
  if (stepChanged()) {
    if (state.agentPressed && !state.report.halted) halt(BUTTON_HALT);
    delete state.report.premium;
    return null;
  }
  // The page moved on under the fill (the agent's Continue: Progressive draws the next page at
  // the same document): this fill's page is gone, and the next page gets a fill of its own. The
  // fill had read Rates as its next round and clicked Print, Email, Fax as the agent did (live
  // recording, 2026-10-23).
  if (currentPage() !== startPage) {
    if (state.agentPressed && !state.report.halted) halt(BUTTON_HALT);
    delete state.report.premium;
    state.report.navigatedTo = currentPage();
    return null;
  }
  // The step can't be read, and the fill began there (a step it began on that turns unreadable
  // is the agent's Next mid-redraw: the step changed, above). Nothing is done or read here.
  if (steppedPlan && hasSteps() && stepKey() === '') {
    delete state.report.premium;
    state.unreadStep = true;
    // Only this halt: the panel tries an automatic fill once more rather than pausing them all.
    if (!state.report.halted) {
      halt(STEP_UNREAD_HALT);
      state.report.stepUnread = true;
    }
    return null;
  }
  // A form that names its unit for another one than the plan's: nothing is filled (W43-37).
  if (formUnit) {
    const named = unitNamedNow();
    if (named) state.report.unitNamed = { list: formUnit.list, index: named.index };
    if (named && named.index !== formUnit.active) {
      halt(
        `This form is for ${named.name || 'someone else'}, not ${formUnit.label}: nothing was filled. ${
          named.index == null
            ? 'The intake has no driver by that name: fill the form yourself.'
            : `Pick ${named.name} in the panel, then fill again.`
        }`,
      );
      state.report.unitMismatch = true;
      return null;
    }
  }
  const controls = adapter().order?.(collectControls()) ?? collectControls();
  if (!state.report.halted && agentStructuralChange(controls)) {
    delete state.report.premium;
    halt(BUTTON_HALT);
    return null;
  }
  state.roundControls = controls;
  state.report.fields = Math.max(state.report.fields, controls.length);
  if (thisFill.timeUp()) return null;
  const allPairs = assign(controls, plan);
  // The agent's edits made where the kit is now, before anything asks whether a field is theirs.
  if (skipBy) skipWhere(allPairs.units);
  unitGroups.noteRound(controls, allPairs, skippedField);

  return { controls, allPairs };
}
