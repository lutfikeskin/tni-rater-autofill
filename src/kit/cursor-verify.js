// @ts-check
import { currentPage } from './adapter.js';
import { deepQueryAll, collectControls, hasValue, invalidControl, rated } from './dom.js';
import { closedSection, findButton } from './actions.js';
import { assign, agreesWith, ONCE_UNVERIFIED } from './apply.js';
import { controlSnapshot } from './cursor-snapshots.js';
import { checkRetention, recalculationFailure } from './cursor-retention.js';
/** @import { FillRun } from './cursor-run.js' */
/** @import { FillPage } from './cursor-page.js' */

/**
 * @param {FillRun} run
 * @param {FillPage} page
 */
export function verifyHelpers(run, page, { traceEnd, traceRead }, sectionClosedOn, reopen) {
  const { state, plan, retryOnce } = run;
  const { premiumPages, snapshotPremium, stepChanged } = page;
  const { answersKept, watchKept } = checkRetention(run, stepChanged, traceRead, reopen);
  function revealedNow(a) {
    const before = a.before ?? new Map();
    const controls = collectControls();
    return (
      [...controlSnapshot(controls)].some(([k, v]) => !before.has(k) || before.get(k) !== v) ||
      resultShown(a, assign(controls, plan))
    );
  }

  async function verifyAction() {
    const a = state.pendingAction;
    state.pendingAction = null;
    if (!a) return true;
    if (a.verify === 'download') {
      state.report.documentPending = true;
      return true;
    }
    let accepted = true;
    if (a.verify === 'premium') accepted = rated(a);
    // Clicked once a quote (`once`: GEICO's Recalculate, W43-31): never again, also when its
    // result didn't show; from here it is the agent's, and they're told.
    if (!accepted && a.once) {
      delete state.report.premium;
      state.report.failed.push(recalculationFailure(a, 'action.unverified', ONCE_UNVERIFIED));
      traceEnd(a);
      return false;
    }
    // The answers it may have redrawn (`keepAnswers`), read again once its result shows, and
    // watched until KEPT_WATCH_MS after the click when they held (skipped when `reopen` verified
    // freshly reopened server-persisted controls).
    let keptBroken = false;
    if (accepted && a.kept) {
      keptBroken = await answersKept(a);
      if (!keptBroken && !a.reopen) keptBroken = await watchKept(a);
    }
    if (accepted && a.verify === 'premium') {
      if (keptBroken || state.report.halted) {
        if (keptBroken) state.premiumRejected = true;
        delete state.report.premium;
      } else {
        state.premiumRejected = false;
        snapshotPremium(premiumPages == null);
      }
    }
    traceEnd(a);
    // A link that opens a section (Add Non-Trucking Liability) is gone once it took; still on
    // screen but disabled is not gone.
    if (a.verify === 'gone') accepted = !findButton(a, { disabledToo: true });
    // A coverage section's Done (`verify: { closed }`: Progressive's cargo, general liability, trailer
    // interchange): its questions are gone and the row keeps the limit (sectionClosedOn).
    if (closedSection(a)) accepted = sectionClosedOn(collectControls(), closedSection(a));
    // `revealed`: the click showed its result: a question appeared, or an answer changed, since
    // the snapshot taken as the button was clicked (a lookup's decoded values, the rows an
    // import redraws, the registered names a USDOT check offers). A redraw of the same
    // questions with the same answers is no result.
    // A redraw that shows the result again unchanged (it was there before the click) counts too.
    if (a.verify === 'revealed') accepted = revealedNow(a);
    // `{ appears }`: more of these on the page than before the click (any, when there were none).
    if (a.verify?.appears)
      accepted = deepQueryAll(document, a.verify.appears).length > (a.before ?? 0);
    // `{ page }`: the click opened that page (Progressive's business type Search, its popup).
    if (a.verify?.page) accepted = currentPage() === a.verify.page;
    if (!accepted) {
      state.clicked.delete(a.action);
      state.report.invalidatedActions.push(a.action);
      state.report.actions = state.report.actions.filter((x) => x.id !== a.action);
      state.report.blocked.push({ id: a.action, why: 'result not verified yet' });
      // A click whose result never showed is tried again, twice at most in one fill (the
      // button is due again, being unclicked); then it stays the agent's, and they're told.
      if (a.verify === 'revealed' || a.verify?.appears || a.verify?.page) {
        // A helper that loads a view is never clicked again: it was waited for (above).
        if (a.loads) {
          state.exhausted.add(a.action);
          state.report.noData.push({
            label: a.label ?? a.baseAction ?? a.action,
            path: a.path,
            name: a.name,
            key: null,
            q: null,
            controlKind: null,
            note: "Clicked once, but the page never showed what it opens: check the page, do it yourself if it isn't there, then fill again.",
          });
          return true;
        }
        if (retryOnce(`action:${a.action}`)) return true;
        // Left to the agent for the rest of this fill (not clicked again), and the page's other
        // questions still fill around it.
        state.exhausted.add(a.action);
        state.report.noData.push({
          label: a.label ?? a.baseAction ?? a.action,
          path: a.path,
          name: a.name,
          key: null,
          q: null,
          controlKind: null,
          note: 'Clicked three times, but the page never showed its result: do it yourself, then fill again.',
        });
        return true;
      }
    }
    return accepted;
  }

  // A helper's result already on the page (`shownBy`), for the unit's own value: the helper's
  // fields show the intake's value, and this fill didn't type them (an older result would then
  // be another value's). A click alone never counts.
  function resultShown(a, pairs) {
    const shown = a.shownBy;
    if (!shown || !a.after.length) return false;
    if (state.report.filled.some((x) => a.after.includes(x.path))) return false;
    const agrees = (p) =>
      pairs.some(
        ({ step, control }) =>
          step.path === p &&
          step.value != null &&
          !invalidControl(control) &&
          agreesWith(step, control),
      );
    const present = (p) =>
      pairs.some(
        ({ step, control }) =>
          step.path === p && !invalidControl(control) && (!shown.answered || hasValue(control)),
      );
    return (
      a.after.every(agrees) &&
      (shown.all.length ? shown.all.every(present) : shown.any.some(present))
    );
  }

  return { revealedNow, verifyAction, resultShown };
}
