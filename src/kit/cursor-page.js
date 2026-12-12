// @ts-check
import { adapter, currentPage, pageBusy } from './adapter.js';
import {
  collectControls,
  fieldKey,
  optionsOf,
  describe,
  safeMatches,
  stepKey,
  stopStepOn,
  stepBars,
} from './dom.js';
import { agentPress } from './actions.js';
import { STOP_STEP_HALT } from './guard.js';
import { assign, businessNameKey, uniqueBusinessNames } from './apply.js';
import { premiumHere, readPremium } from '../premium.js';
/** @import { FillRun } from './cursor-run.js' */

/** @typedef {ReturnType<typeof watchPage>} FillPage */

/** @param {FillRun} run */
export function watchPage({ state, plan, halt, stopSteps, startPage, skippedField }, premiumPages) {
  // The step on screen as the fill begins, on a page with a step progress bar or an adapter `step`
  // hook whose document draws step navigation (null elsewhere: AmWINS' headings change with its
  // dialogs, and child frames or portal pages draw no step nav). Read once the page has settled.
  const hasSteps = () =>
    stepBars().length > 0 ||
    (typeof adapter().step === 'function' && adapter().step() !== undefined);
  const startStep = hasSteps() ? stepKey() : null;
  const stepChanged = () => startStep !== null && stepKey() !== startStep;
  // A stop step the fill found on screen after it started: it does nothing more, and reads nothing
  // there for its report.
  state.stoppedAt = '';

  // The agent can arrive on a stop step in the final wait as well as between rounds.
  function atStopStep() {
    state.stoppedAt = stopStepOn(stopSteps);
    if (!state.stoppedAt) return false;
    delete state.report.premium;
    state.report.stopStep = state.stoppedAt;
    if (!state.report.halted) halt(STOP_STEP_HALT);
    return true;
  }
  // A plan kept to steps on a page whose step bar can't be read (STEP_UNREAD_HALT): the same.
  const steppedPlan = plan.some((s) => s.steps?.length);
  state.unreadStep = false;
  // Set when answersKept finds the carrier changed an answer during Recalculate: the rate on
  // screen may not match the answers shown, so no premium is reported for this fill unless a later
  // Recalculate verifies cleanly.
  state.premiumRejected = false;
  // On a carrier's premium page (`premiumPages` from the carrier config; when omitted by a bare
  // kit caller, only where a helper checks or verifies the premium itself): read the current
  // premium once a rating helper verifies it cleanly, right before pressing a helper or Continue
  // out of the page, and as the fill ends while still here, so the panel logs quote_premium without
  // racing navigation (#584, #585). Never on a stop step, in a child frame, after an agent button
  // press or rejected recalculation, or while busy/stale.
  const onPremiumPage = () =>
    window === window.top &&
    !state.stoppedAt &&
    !state.unreadStep &&
    !stopStepOn(stopSteps) &&
    currentPage() === startPage &&
    !stepChanged() &&
    Array.isArray(premiumPages) &&
    premiumPages.length > 0 &&
    (premiumHere({ premiumPages }, startPage) ||
      premiumHere({ premiumPages }, null, startStep ?? stepKey()));
  const snapshotPremium = (force = false) => {
    if (
      state.premiumRejected ||
      state.agentPressed ||
      window !== window.top ||
      state.stoppedAt ||
      state.unreadStep ||
      stopStepOn(stopSteps) ||
      currentPage() !== startPage ||
      stepChanged()
    ) {
      delete state.report.premium;
      return;
    }
    if (!force && !onPremiumPage()) return;
    const p = pageBusy() ? null : readPremium(document.body.innerText ?? '');
    if (p) state.report.premium = p;
    else delete state.report.premium;
  };
  // A button the agent clicks during the fill (Next, "+", Looks Good) moves the page on their
  // click: this fill clicks no Continue and no helper after it (FL live run 4, 2026-10-21: the
  // agent's Next, then a fill's, while GEICO still worked on the first). If the click also causes
  // a structural/destructive page change (row removed / control count dropped / step changed), the
  // fill halts immediately so positional selectors do not overwrite shifted rows.
  state.agentPressed = false;
  state.agentPressTargets = null;
  state.haltedByButton = false;
  const agentStructuralChange = (liveControls) => {
    if (!state.agentPressed) return false;
    if (stepChanged() || currentPage() !== startPage) return true;
    if (!state.agentPressTargets?.size) return false;
    const liveKeys = new Set(liveControls.map(fieldKey));
    for (const key of state.agentPressTargets) if (!liveKeys.has(key)) return true;
    return false;
  };
  const notePress = (event) => {
    if (!event.isTrusted) return;
    const path = event.composedPath?.() ?? [event.target];
    if (
      path.some(
        (n) =>
          n?.nodeType === 1 && safeMatches(n, agentPress()) && !n.hasAttribute('aria-expanded'),
      )
    ) {
      state.agentPressed = true;
      state.agentPressTargets ??= new Set();
      for (const { step, control } of assign(collectControls(), plan)) {
        if (!step.ignore) state.agentPressTargets.add(fieldKey(control));
      }
    }
  };
  document.addEventListener('click', notePress, true);
  // Whether the registered names a USDOT lookup offers (Progressive's Business Name choice) are
  // on the page and none, or several, is the intake's: the identity is then the agent's.
  const IDENTITY_NOTE =
    'The DOT lookup business name differs from the intake. Verify the identity before accepting it.';
  const identityDiffers = (step, controls) => {
    if (!step.businessNames?.length) return false;
    const registered = assign(controls, plan).find((p) => p.step.registeredName)?.control;
    const names = uniqueBusinessNames(
      registered
        ? optionsOf(registered).filter((o) => o.text.trim() && !/^enter a different/i.test(o.text))
        : [],
    );
    const matches = names.filter((o) =>
      step.businessNames.some((name) => businessNameKey(o.text) === businessNameKey(name)),
    );
    return names.length > 0 && matches.length !== 1;
  };
  // A registered name shown only after this fill answered (Progressive shows it right after
  // "belongs to the business" Yes): that answer is the agent's to verify too, as if the name had
  // been there first. It stays on the page, and Continue waits. A field the agent edited since is
  // theirs already. Returns the items it moved, each with its field.
  const identityAfterAnswer = (pairs, controls) => {
    const moved = [];
    for (const { step, control } of pairs) {
      const previous = state.report.filled.find((x) => x.stepId === step.id);
      if (
        !previous ||
        step.registeredName ||
        skippedField(control) ||
        !identityDiffers(step, controls)
      )
        continue;
      state.report.filled = state.report.filled.filter((x) => x !== previous);
      state.report.checks = state.report.checks.filter((x) => x.stepId !== step.id);
      const item = { ...previous, note: IDENTITY_NOTE, reviewOnly: true, ...describe(control) };
      state.report.noData.push(item);
      state.handled.set(step.id, { status: 'needs', note: IDENTITY_NOTE });
      moved.push({ item, control });
    }
    return moved;
  };

  return {
    startStep,
    hasSteps,
    stepChanged,
    steppedPlan,
    atStopStep,
    snapshotPremium,
    premiumPages,
    agentStructuralChange,
    notePress,
    IDENTITY_NOTE,
    identityAfterAnswer,
    identityDiffers,
  };
}
