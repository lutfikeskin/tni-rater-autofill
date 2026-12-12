// @ts-check
/** @import { FailCode } from '../../types.js' */
import { squash } from './text.js';
import { currentPage, pageBusy, requestSentSince, watchingRequests, settle } from './adapter.js';
import {
  buttonText,
  collectControls,
  fieldKey,
  describe,
  hasValue,
  safeMatches,
  receipt,
} from './dom.js';
import { COVERED, findAdvanceButton, coveredBy, agentPress } from './actions.js';
import { mark } from './marks.js';
import { unitFormsNow } from './units.js';
import { assign, LOAD_MS, AGENT_PRESSED, CONTINUE_REFUSED } from './apply.js';
import { cleanAdvanceLabel } from '../restricted.js';
/** @import { FillRun } from './cursor-run.js' */
/** @import { FillPage } from './cursor-page.js' */

/**
 * @param {FillRun} run
 * @param {FillPage} page
 */
export function approvedButton(
  run,
  page,
  { placeOf, called, finalControls },
  reconcile,
  advance,
  doneSteps,
  hold,
  confirmed,
) {
  const { state, plan, changedSinceFilled, startPage } = run;
  const { snapshotPremium, premiumPages, stepChanged, identityAfterAnswer, IDENTITY_NOTE } = page;
  // The report as the page is after that wait, from one read (reconcile), halted or not.
  const now = collectControls();
  const nowPairs = assign(now, plan);
  reconcile(now, nowPairs);
  // Re-check the premium after the continue wait: if rates turned stale (or the page/step
  // moved) while hold, halted, or changedSinceFilled skips pressButton below, drop it.
  snapshotPremium(premiumPages == null && state.report.premium !== undefined);
  // An agent edit during that wait stopped the fill (the guard is still on): no Continue, and
  // the report says why. (Reproduced 2026-10-08: halted, and Continue clicked all the same.)
  if (state.report.halted) {
    if (!state.report.blockers.includes(state.report.reason))
      state.report.blockers.push(state.report.reason);

    return null;
  }
  // The carrier may have rewritten an answer during that wait (a late server response). An
  // answer whose field no longer shows it is the agent's to check (no retry here): it moves
  // to `failed`, is marked, and Continue waits.
  const changed = changedSinceFilled(nowPairs);
  if (changed.length) delete state.report.premium;
  for (const { previous, pair } of changed) {
    const item = {
      ...previous,
      code: /** @type {FailCode} */ ('answer.changed'),
      reason: 'The carrier changed this answer after it was filled; check it.',
      ...describe(pair.control),
    };
    const at =
      placeOf.get(`${item.key}|${item.label}`) ??
      placeOf.get(item.key) ??
      now.indexOf(pair.control);
    if (at >= 0) item.order = at;
    state.report.filled = state.report.filled.filter((x) => x !== previous);
    state.report.failed.push(item);
    mark(pair.control, 'failed', 'the carrier changed this answer after it was filled');
    state.report.blockers.push(`failed: ${called(item)}`);
  }
  // A registered name drawn during that wait, after the fill's last check, makes an answer
  // given before it the agent's to verify, as during the fill: marked, and Continue waits.
  const moved = identityAfterAnswer(nowPairs, now);
  for (const { item, control } of moved) {
    const at =
      placeOf.get(`${item.key}|${item.label}`) ?? placeOf.get(item.key) ?? now.indexOf(control);
    if (at >= 0) item.order = at;
    mark(control, 'needs', IDENTITY_NOTE);
    state.report.blockers.push(`needs you: ${called(item)}`);
  }
  // A question drawn during that wait without an answer (`quietMs`) holds Continue: the fill
  // never read it, so it is the agent's. (What the page drew during the fill's own wait at the
  // end of its rounds, the fill read and answered.)
  const readKeys = new Set(finalControls.map((c) => fieldKey(c)));
  const drawn = advance.quietMs
    ? now.filter((c) => !readKeys.has(fieldKey(c)) && !hasValue(c))
    : [];
  const found =
    !changed.length &&
    !moved.length &&
    !drawn.length &&
    !pageBusy() &&
    currentPage() === startPage &&
    !stepChanged()
      ? findAdvanceButton(advance.text, advance)
      : null;
  // Per form and button (`byForm`): one already continued from is the agent's now.
  const key =
    found && advance.byForm
      ? [
          state.report.stepKey,
          squash(cleanAdvanceLabel(buttonText(found))),
          unitFormsNow()?.[0]?.id ?? '',
        ]
          .filter(Boolean)
          .join('@')
      : state.report.stepKey;
  const button = found && !(advance.byForm && doneSteps.includes(key)) ? found : null;
  // Nothing held Continue, but none could be clicked: the page still busy after the wait
  // ('busy') or showing no Continue (`none`: not drawn yet, disabled, or a list's Looks Good
  // left out). The panel tries an automatic fill once more, and logs which (`advanceDue`,
  // W43-40: Progressive's Vehicle Summary, every vehicle added, not continued on 2026-10-22
  // with nothing said why; continued 3 of 3 times on earlier builds with the switch on).
  if (
    !found &&
    !changed.length &&
    !moved.length &&
    !drawn.length &&
    !state.report.halted &&
    !state.agentPressed
  )
    state.report.advanceDue = pageBusy() ? 'busy' : 'none';
  // The agent checks the answers first: Continue only for the page as they approved it.
  const approved = !hold || (confirmed != null && confirmed === receipt());
  if (button && !approved) state.report.held = confirmed == null ? 'check' : 'changed';
  // Pressed during the wait before Continue: held as above.
  if (button && approved && state.agentPressed) {
    state.report.agentPressed = true;
    state.report.blockers.push(AGENT_PRESSED);
  } else if (button && approved && coveredBy(button)) {
    // Something is open over Continue (a dialog, a message, a mask): a script's click would
    // go through it. Continue waits until the agent closes it.
    state.report.covered = true;
    state.report.blockers.push(COVERED);
  } else if (button && approved) {
    return { button, key };
  }
  return null;
}

/**
 * @param {FillRun} run
 * @param {FillPage} page
 */
export async function observeContinue(run, page, advance, pressedAt, text, noteSettled) {
  const { state, startPage } = run;
  const { stepChanged } = page;
  const re = new RegExp(advance.text, 'i');
  const repeat = (event) => {
    if (!event.isTrusted) return;
    const path = event.composedPath?.() ?? [event.target];
    if (
      !path.some(
        (n) =>
          n?.nodeType === 1 &&
          safeMatches(n, agentPress()) &&
          re.test(cleanAdvanceLabel(buttonText(n))),
      )
    )
      return;
    event.preventDefault();
    event.stopImmediatePropagation();
    state.report.repeatsHeld = (state.report.repeatsHeld ?? 0) + 1;
  };
  document.addEventListener('click', repeat, true);
  try {
    // A Stop meanwhile doesn't end this wait (`abort: null`): Continue's request is the page's
    // until it is done, and the click guard above holds until then.
    const done = await settle({ quietMs: 250, maxMs: LOAD_MS, why: 'continued', abort: null });
    // The next page or step drawn and quiet, as after a helper that opens one (`settledAt`).
    if (done && (currentPage() !== startPage || stepChanged())) noteSettled();
    // Quiet, still on this page, and nothing sent to the server: the page refused Continue in
    // the browser (Progressive's own check, a question it requires still blank, says so at its
    // top; recording of 2026-11-04, Snapshot Pro: no request). A Continue that goes through
    // always posts. Not reported as continued, so the panel doesn't press it again 6 s later and
    // then pause its automatic fills; the agent's answer there fills and continues as usual.
    else if (
      done &&
      currentPage() === startPage &&
      !stepChanged() &&
      watchingRequests() &&
      !requestSentSince(pressedAt)
    ) {
      delete state.report.advanced;
      delete state.report.advanceKey;
      state.report.continueRefused = text;
      state.report.blockers.push(CONTINUE_REFUSED);
    }
  } finally {
    document.removeEventListener('click', repeat, true);
  }
}
