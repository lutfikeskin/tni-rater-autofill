// @ts-check
import { currentPage, perfNow, settle, pause } from './adapter.js';
import { deepQueryAll, stepKey, stepIs, stopStepOn, rated, signature } from './dom.js';
import {
  WAIT_MS,
  WAIT_ROUND_MS,
  AFTER_WAIT_QUIET_MS,
  LOAD_MS,
  LOAD_QUIET_MS,
  LOAD_HALT,
} from './apply.js';
import { readRound } from './cursor-round.js';
import { judgeRound } from './cursor-judge.js';
import { answerPasses } from './cursor-passes.js';

import { unitHolds } from './cursor-units.js';
import { reconcilePage } from './cursor-reconcile.js';
import { trackSections } from './cursor-sections.js';
import { verifyHelpers } from './cursor-verify.js';
import { helperActions } from './cursor-actions.js';
import { readFinalPage } from './cursor-final-read.js';
import { checkBlockers } from './cursor-blockers.js';
import { makePager, setFillUnits } from './units.js';

/** @import { FillOptions, FillReport, ActionStep, FillItem, WriteResult } from '../../types.js' */
/** @import { FillRun } from './cursor-run.js' */
/** @import { FillPage } from './cursor-page.js' */
/** @import { answerSnapshots } from './cursor-snapshots.js' */

/** @import { PageControl } from './dom.js' */

/**
 * The scheduler can request a page action, but the active cursor owns execution
 * and can refuse it if the fill was stopped or passed its deadline.
 * @typedef {ReturnType<typeof makePager>} Pager
 * @typedef {object} Cursor
 * @property {{timeUp: () => boolean}} thisFill
 * @property {(name: string | null, what?: string | null) => void} phase
 * @property {(round: number) => void} beginRound
 * @property {(turn: NonNullable<ReturnType<Pager['next']>>, pager: Pager) => boolean} turnPage
 * @property {(round: {helperClicked: boolean}) => void} announceHelper
 * @property {() => number} beginPremium
 * @property {() => void} noteSettled
 * @property {(button: Element) => boolean} reopen
 * @property {(action: ActionStep, pair: {control: PageControl & {el: HTMLElement & {value?: string}}}) => boolean} nudge
 * @property {(action: ActionStep, opener: Element) => boolean} openMenu
 * @property {(action: ActionStep, button: Element) => boolean} pressHelper
 * @property {(item: FillItem, result: WriteResult & {vanished?: boolean}, control: PageControl) => void} reportFailure
 * @property {(ready: ReturnType<typeof checkBlockers>, reconcile: ReturnType<typeof reconcilePage>['reconcile']) => Promise<FillReport>} finishFill
 */

/**
 * @param {FillRun} run
 * @param {FillPage} page
 * @param {ReturnType<typeof answerSnapshots>} snapshots
 * @param {FillOptions} options
 * @param {Cursor} cursor
 */
export async function runRounds(run, page, snapshots, options, cursor) {
  const { plan, state, actions, helpersHere, startPage, serverBacked, stopSteps, stalled } = run;
  const { stepChanged, atStopStep, snapshotPremium, premiumPages } = page;
  const { traceEnd, traceRead, givenForOtherUnit, unitNamedNow } = snapshots;
  const { batch, overwrite, maxRounds, loadResultMs, advance, doneSteps, units, formUnit, pager } =
    options;
  const {
    thisFill,
    phase,
    beginRound,
    turnPage,
    announceHelper,
    beginPremium,
    noteSettled,
    finishFill,
    reportFailure,
  } = cursor;
  // This fill's units (see unitFormsOf); a form it answers a unit on is that unit's for the rest
  // of the fill too.
  setFillUnits({
    active: { ...units?.active },
    count: { ...units?.count },
    bound: Object.fromEntries(
      Object.entries(units?.bound ?? {}).map(([list, forms]) => [list, { ...forms }]),
    ),
  });
  // The lists whose forms the plan gives an answer: only such a form is bound to the active unit.
  // GEICO's Add Driver while the panel's driver is the owner (whom GEICO already lists) is all
  // notes: bound to the owner, it would be held as the owner's once the agent picks its driver.
  const answeredLists = new Set(
    plan
      .filter((s) => s.whenShown?.unit && s.value != null && s.value !== '')
      .map((s) => s.whenShown.unit),
  );
  // A page that draws its units' rows a few at a time behind group buttons (`pager`, makePager).
  const unitGroups = makePager(plan, pager, startPage);

  const { liveOn, reconcile, retryRedrawn } = reconcilePage(run, unitGroups);
  const sections = trackSections(run, liveOn, thisFill);
  const { actionHere, firstOpen, streamItems, substitute } = sections;
  const { verifyAction, revealedNow, resultShown } = verifyHelpers(
    run,
    page,
    snapshots,
    sections.sectionClosedOn,
    cursor.reopen,
  );
  const clickNextAction = helperActions(run, sections, resultShown, cursor);

  const holds = unitHolds(run);
  const passOptions = { ...options, ...holds, phase, givenForOtherUnit, actionHere, reportFailure };

  const pagerHalt =
    'The page did not settle after showing another group of vehicles. Review before retrying.';
  function settlePager() {
    return settle(serverBacked ? { why: 'pager' } : { quietMs: 250, maxMs: 3000, why: 'pager' });
  }

  function movedAfterAction(helperClicked, waitedForServer) {
    const moved = currentPage() !== startPage;
    if (!moved && !stepChanged()) {
      // A helper that stayed on the page (openCargo, doneCargo) may have turned rates stale.
      if (helperClicked)
        snapshotPremium(premiumPages == null && state.report.premium !== undefined);
      return false;
    }
    if (state.agentPressed || stopStepOn(stopSteps) || state.premiumRejected || !helperClicked) {
      delete state.report.premium;
    }
    if (moved) {
      state.report.navigatedTo = currentPage();
      // Only the regular helper wait establishes that the next server page settled.
      if (waitedForServer && helperClicked) noteSettled();
    }
    return true;
  }

  function endTrace() {
    delete state.report.premium;
    traceEnd(state.pendingAction);
  }

  for (let round = 0; round < maxRounds; round++) {
    beginRound(round);
    const read = readRound(run, page, formUnit, unitNamedNow, thisFill, unitGroups);
    if (!read) break;
    const judgments = judgeRound(
      run,
      page,
      read,
      answeredLists,
      givenForOtherUnit,
      streamItems,
      batch,
      overwrite,
    );
    const { controls, allPairs, thisRound, place, judged } = judgments;
    if (state.report.halted) {
      judged(Math.min(thisRound.lagBound, firstOpen(allPairs, place)));
      break;
    }
    // Buttons that must come right after their field (Verify DOT, Lookup VIN) go first: the page
    // is judged down to the first question still to act on (the helper's own field is above it).
    if (helpersHere && clickNextAction(controls, true)) {
      judged(Math.min(thisRound.lagBound, firstOpen(allPairs, place)));
      // A lookup (Import Data) may wait on its server without changing the page for a while.
      phase('helper', state.pendingAction?.label ?? state.report.actions.at(-1)?.text ?? null);
      if (
        !(await settle(
          serverBacked ? { why: 'helper' } : { quietMs: 800, maxMs: 8000, why: 'helper' },
        ))
      ) {
        delete state.report.premium;
        stalled('The helper response did not settle. Review before retrying.');
        break;
      }
      if (!(await verifyAction())) break;
      if (movedAfterAction(true, false)) break;
      continue;
    }

    await answerPasses(run, page, judgments, passOptions);
    // The round's judgments of the page's questions themselves, down to its cursor (all of them
    // when it had nothing left to act on, or for a batch), and its items streamed to the panel.
    // Once this round's own answer settled, down to it (what an answer above took off the page since
    // the round read it is no question: judgeControls passes over it).
    const judgeTo =
      batch || !thisRound.acted
        ? Infinity
        : thisRound.changed
          ? thisRound.stopAt
          : Math.min(thisRound.stopAt, thisRound.lagBound);
    judged(judgeTo, judgeTo === thisRound.pendingAt);
    if (thisFill.timeUp()) break;
    // The next round's start ends the fill (or stops it on a step that is the agent's).
    if (thisRound.stepMoved) continue;
    // A choice never offered once the helper that shows every option has been clicked (`orMost`:
    // GEICO's pay plans after View More Payment Plans, W43-32): the option with the highest count
    // among its question's fields is its answer, given next round.
    if (!thisRound.changed && substitute()) continue;
    // Nothing left to type or pick: click the next button whose turn it is. Not on a page the agent
    // moved to while this round answered (its answer's field gone with the old page).
    if (currentPage() !== startPage) {
      state.report.navigatedTo = currentPage();
      break;
    }
    // Another group of units (`pager`), before any helper: Recalculate or the bill plan must not
    // go before every unit's rows were answered.
    const turn =
      !thisRound.changed &&
      !thisRound.retry &&
      !thisRound.waited &&
      unitGroups.on &&
      window === window.top &&
      !state.agentPressed
        ? unitGroups.next()
        : null;
    // Its time spent while the round chose: no other group is shown.
    if (turn) {
      if (!turnPage(turn, unitGroups)) break;
      state.progressed = true;
      if (!(await settlePager())) {
        stalled(pagerHalt);
        break;
      }
      // Its rows drawn: the pressed group shown (where the page says which is), 10 s at most.
      for (
        const until = Date.now() + 10000;
        !unitGroups.shows(turn.text) && Date.now() < until && !state.report.halted;

      )
        await pause(200);
      if (!(await settlePager())) {
        stalled(pagerHalt);
        break;
      }
      if (currentPage() !== startPage) {
        state.report.navigatedTo = currentPage();
        break;
      }
      continue;
    }
    thisRound.helperClicked = false;
    if (!thisRound.changed && helpersHere && !state.agentPressed) {
      state.loadDue = null;
      thisRound.changed = thisRound.helperClicked = clickNextAction(controls);
      // A helper that loads a view (GEICO's "+", Add Driver) is clicked on a page quiet for a
      // second (FL live run 4, 2026-10-21: Add Driver 2 s after the list showed, and GEICO's
      // spinner stayed until the agent reloaded), and one that waits for a quiet page for its own
      // time (`quietMs`: GEICO's Recalculate, W43-31), its own requests included (REQUESTS_MS at
      // most): once it is due, the page is waited for, and clicked next round if nothing changed
      // meanwhile (a page that changed is read again).
      if (state.loadDue) {
        const before = signature();
        const due = actions.find((x) => x.action === state.loadDue);
        phase('waiting');
        if (
          !(await settle({
            quietMs: due?.quietMs ?? LOAD_QUIET_MS,
            maxMs: LOAD_MS,
            requests: due?.quietMs ? () => !state.report.halted : null,
            why: 'before-load',
            since: true,
          }))
        ) {
          stalled(LOAD_HALT);
          break;
        }
        state.quiet =
          !state.agentPressed && signature() === before
            ? { action: state.loadDue, sig: before }
            : null;
        continue;
      }
    }
    state.progressed = thisRound.changed;
    if (!thisRound.changed && !thisRound.retry) {
      // A fill with a step that waits on the page takes one more look once the page has gone quiet:
      // an answer the page cleared after the last round read it (GEICO fills its type list again a
      // moment after the decoded year: FL live run 3, the Cascadia's Tractor) is given again
      // (changedSinceFilled).
      if (
        !state.lastLook &&
        state.waitShown &&
        state.report.filled.length &&
        window === window.top
      ) {
        state.lastLook = true;
        phase('waiting');
        await settle({ quietMs: AFTER_WAIT_QUIET_MS, maxMs: WAIT_MS, why: 'drawn', since: true });
        continue;
      }
      // GEICO draws some questions a moment after the answer that asks them, once that answer's
      // wait is over (team driving and the hazmat placard after "more about the business": FL live
      // run, 2026-10-23). Drawn during the wait before Continue, the fill never read them, the
      // recorder took them as the fill's when it resumed, and nobody answered them until the agent
      // did. Where Continue waits for a quiet page (`advance.quietMs`), a fill that gave answers waits
      // for it here, before it ends, and answers what was drawn, again after each later answer. (A
      // fill that gave none has drawn nothing: one the agent's answer drew, the recorder reports.)
      // Not after the agent's own Next: the step's move is theirs, and no Continue follows. The
      // wait counts as progress: a fill whose rounds run out on it, with what it drew unread, stops
      // at its round limit and doesn't continue.
      if (
        state.quietDue &&
        !state.agentPressed &&
        advance?.quietMs &&
        !serverBacked &&
        window === window.top &&
        currentPage() === startPage &&
        !stepChanged() &&
        (!advance.steps?.length || stepIs(advance.steps, stepKey()))
      ) {
        state.quietDue = false;
        state.progressed = true;
        phase('waiting');
        await settle({ quietMs: advance.quietMs, maxMs: 6000, why: 'quiet-end', since: true });
        state.quietSig = signature();
        continue;
      }
      // Nothing left to do: a choice that failed against options the page has redrawn since is
      // tried once more against the ones it shows now (retryRedrawn), in the next round.
      if (retryRedrawn(allPairs)) {
        state.progressed = true;
        continue;
      }
      break;
    }
    if (!thisRound.changed) {
      if (thisRound.waited) await pause(WAIT_ROUND_MS);
      continue;
    }
    // An answer given one at a time has already waited for the page (above); only a helper
    // click or a batch of answers still needs the wait. (Waiting twice cost Progressive about
    // 0.3 s per answer.)
    // A helper that draws a new view (`loads`: GEICO's add icons and the chooser's Next) is waited
    // for as long as a step's load, and so is one that rates the quote (GEICO's Recalculate, its
    // spinner up while it rates).
    const loads = thisRound.helperClicked && !!state.pendingAction?.loads;
    const rates = thisRound.helperClicked && state.pendingAction?.verify === 'premium';
    announceHelper(thisRound);
    if (
      (thisRound.helperClicked || batch) &&
      !(await settle(
        serverBacked
          ? { why: 'round' }
          : { quietMs: batch ? 150 : 250, maxMs: loads || rates ? LOAD_MS : 3000, why: 'round' },
      ))
    ) {
      endTrace();
      stalled(loads ? LOAD_HALT : 'The page did not settle after the helper.');
      break;
    }
    // Its view comes a moment after the page went quiet (GEICO's chooser after "+", with no
    // spinner: FL live run 4, 2026-10-21, "+" clicked three times in 1.4 s): waited for, once
    // the page is quiet again, before the click counts as lost. So is a page it opens (`{ page }`:
    // Progressive's business type Search, whose first request went out 0.3 s after the click, by
    // when the wait above had ended, and "Ok, start quote." followed while the popup loaded; AZ
    // live recording, 2026-11-05).
    const opens = state.pendingAction?.verify?.page ?? null;
    const appears = state.pendingAction?.verify?.appears ?? null;
    if (loads && (state.pendingAction?.verify === 'revealed' || opens || appears)) {
      const until = Date.now() + loadResultMs;
      let dirty = true;
      const mo = new MutationObserver(() => {
        dirty = true;
      });
      mo.observe(document.body, { subtree: true, childList: true });
      let waited = false;
      try {
        // Stopped meanwhile (the agent's Stop, or an edit): the wait ends there, and the fill with it
        // (CodeRabbit review of #290: otherwise it held the panel up to `loadResultMs`).
        for (let tick = 0; Date.now() < until && !state.report.halted; tick++) {
          if (
            (dirty || tick % 5 === 0) &&
            (opens
              ? currentPage() === opens
              : appears
                ? deepQueryAll(document, appears).length > (state.pendingAction.before ?? 0)
                : revealedNow(state.pendingAction))
          )
            break;
          dirty = false;
          waited = true;
          await pause(200);
        }
      } finally {
        mo.disconnect();
      }
      if (state.report.halted) {
        endTrace();
        break;
      }
      if (waited && !(await settle({ quietMs: 250, maxMs: LOAD_MS, why: 'load' }))) {
        delete state.report.premium;
        stalled(LOAD_HALT);
        break;
      }
    }
    // One that rates the quote on a page that isn't ExtJS (GEICO's Recalculate) shows nothing
    // busy at first: GEICO's loader shows only 3 s into a load. GEICO rated the fill's click 13 to
    // 19 s after it (2026-10-22). The wait above had ended by then, so the click was failed as
    // unrated, and GEICO's redraw with its own values was never checked. Its premium is waited for
    // as long as a step's load. Then the page and its own requests are waited for, quiet for the
    // helper's own time, before the answers are read (W43-41, FL, 2026-10-22). Read 250 ms after the
    // premium showed, four answers the agent saw right the whole time were marked as changed by
    // GEICO.
    if (rates && !serverBacked) {
      const until = beginPremium();
      while (
        Date.now() < until &&
        !rated(state.pendingAction) &&
        !state.report.halted &&
        currentPage() === startPage &&
        !stepChanged()
      ) {
        traceRead(state.pendingAction);
        await pause(500);
      }
      if (state.pendingAction?.trace && rated(state.pendingAction)) {
        state.pendingAction.trace.premiumMs = Math.round(perfNow() - state.pendingAction.trace.at);
        traceRead(state.pendingAction);
      }
      // Stopped, or the agent edited, while it rated: nothing more is done here.
      if (state.report.halted) {
        endTrace();
        break;
      }
      // A Stop during GEICO's redraw after the premium ends this wait too (the maintainer, 2026-11-07):
      // nothing more is put back or read for the answers.
      if (
        !(await settle({
          quietMs: state.pendingAction?.quietMs ?? 250,
          maxMs: LOAD_MS,
          requests: () => !state.report.halted,
          why: 'rated',
        }))
      ) {
        endTrace();
        stalled(LOAD_HALT);
        break;
      }
      if (state.report.halted) {
        endTrace();
        break;
      }
      traceRead(state.pendingAction);
    }
    if (!(await verifyAction())) break;
    if (movedAfterAction(thisRound.helperClicked, serverBacked)) break;
  }
  // The agent's step after the last round (Next clicked during its wait): stopped there too.
  if (!state.stoppedAt) atStopStep();

  const finalRead = readFinalPage(run, page, {
    unitGroups,
    holdUnit: holds.holdUnit,
    maxRounds,
    actionHere,
  });
  const ready = checkBlockers(run, page, sections, finalRead, reconcile, advance, doneSteps);
  return finishFill(ready, reconcile);
}
