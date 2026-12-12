// @ts-check
import { INTERRUPTED } from './adapter.js';
import { collectControls, invalidControl } from './dom.js';
import { BUTTON_HALT } from './guard.js';
import { assign, agreesWith, summaryAccepted } from './apply.js';
/** @import { FillRun } from './cursor-run.js' */
/** @import { FillPage } from './cursor-page.js' */

const interrupted = { ok: false, code: 'fill.interrupted', reason: INTERRUPTED };
const invalid = {
  ok: false,
  code: 'answer.invalid',
  reason: 'The page marks this answer invalid.',
};
const lost = {
  ok: false,
  code: 'answer.not-kept',
  reason: 'the page did not keep the answer; check it',
};

/**
 * @param {FillRun} run
 * @param {FillPage} page
 */
export function readWritten(run, page, step) {
  const { state, halt, plan } = run;
  const { agentStructuralChange } = page;
  let currentControls = collectControls();
  if (!state.report.halted && agentStructuralChange(currentControls)) halt(BUTTON_HALT);
  let fresh = assign(currentControls, plan).find((p) => p.step.id === step.id)?.control;

  return { currentControls, fresh };
}

/**
 * @param {FillRun} run
 * @param {FillPage} page
 */
export function batchResult(run, page, step, c, result) {
  const { state, halt } = run;
  const { agentStructuralChange } = page;
  if (!state.report.halted && agentStructuralChange(collectControls())) halt(BUTTON_HALT);

  if (state.report.halted) return interrupted;
  if (c.el.isConnected === false) return lost;
  if (invalidControl(c) && agreesWith(step, c)) return invalid;
  if (invalidControl(c) || !agreesWith(step, c)) return lost;
  return result;
}

/** @param {FillRun} run */
export function settledResult(run, step, fresh, currentControls, settled, result) {
  // An address box may collapse once a suggestion is picked; the ZIP/city rules check it.
  const accepted = fresh
    ? !invalidControl(fresh) && agreesWith(step, fresh)
    : step.kind === 'address-suggest' || summaryAccepted(step, currentControls);

  if (run.state.report.halted) return interrupted;
  if (!settled) {
    return {
      ok: false,
      code: 'page.unsettled',
      reason: 'the page did not settle after the answer',
    };
  }
  if (accepted) return result;
  if (!fresh) {
    // The page took the question away on this answer (a summary in its place): the item is
    // about the fill's answer, kept with no field (reconcile's `offPage: 'answer'`).

    return {
      ok: false,
      code: 'field.vanished',
      reason: 'the field disappeared after the answer; check the page',
      vanished: true,
    };
  }
  return agreesWith(step, fresh) && invalidControl(fresh) ? invalid : lost;
}
