// @ts-check
import { settle } from './adapter.js';
import { fieldKey, optionsOf, hasValue, invalidControl, shownControl, stopStepOn } from './dom.js';
import { kitTrace } from './trace.js';
import {
  assign,
  matchOption,
  apply,
  agreesWith,
  waitedOut,
  waitedOutUndrawn,
  WAIT_MS,
  AFTER_WAIT_QUIET_MS,
  RESET_QUIET_MS,
} from './apply.js';
import { choiceControl, eligibleAnswer } from './cursor-eligibility.js';
import { preserveAnswer } from './cursor-preserve.js';
import { readWritten, batchResult, settledResult } from './cursor-write.js';
import { controlSnapshot } from './cursor-snapshots.js';
import { recordAnswer } from './cursor-outcome.js';

/** @import { FillRun } from './cursor-run.js' */
/** @import { FillPage } from './cursor-page.js' */
/** @import { Judgments } from './cursor-judge.js' */
// The round's answers, in up to two passes: each pair on the page in order, answered, kept,
// held or left; what they did is in thisRound (changed, retry, waited, stepMoved, acted, …).
/**
 * @param {FillRun} run
 * @param {FillPage} page
 * @param {Judgments} round
 */
export async function answerPasses(run, page, round, options) {
  const { state, plan, skippedField, mayWait, stopSteps, serverBacked } = run;
  const { stepChanged } = page;
  const { controls, place, thisRound, allPairs } = round;
  const { batch, phase, needsOf, coverageName, holdDependent } = options;
  const pairs = assign(controls, plan).filter(
    ({ step, control }) => !state.handled.has(step.id) && !skippedField(control),
  );
  // Answers given one at a time go down the page, as the agent works it: what an answer draws
  // under its question comes before the questions further down. In rule order a fill went up and
  // down the page (GEICO mock, Business & Owner Info: the business name, 14th of 16, first, then
  // the owner's name at the top). A batch round keeps the rules' order: its answers land
  // together, and AmWINS' driver names and license number come before gender, marital status
  // and the license year, which sit between them on the page.
  if (!batch) pairs.sort((a, b) => place.get(a.control) - place.get(b.control));
  thisRound.changed = false;
  // A failed answer may still have redrawn the page (new questions): look again next round.
  thisRound.retry = false;
  // A step waited for the page this round (`waitFor`).
  thisRound.waited = false;
  // Another step on screen since the round began (the agent clicked Next): this round's
  // questions are that step's no longer, and nothing more is given or clicked for them.
  thisRound.stepMoved = false;
  // The round's cursor (`stopAt`): the first question, in page order, the fill still has to act on
  // (an answer to give, or one waiting for the page), where one answer at a time stops. Judged
  // only above it; `acted`, the round gave or tried an answer, or waits on one. A pair at or below
  // `bound` (the last answer's lag) is provisional: whatever it would be judged (needs you, kept,
  // a check) waits, untouched, and a choice that finds no option there is tried again in a later
  // round (the page may still redraw its options). The second pass judges what waited, from the
  // same read, once the page has settled after this round's own answer (the waits for the last
  // one's redraw), each only while its field is still in the page (an answer above took it away
  // otherwise), or when the round had nothing to act on. It gives and waits for nothing
  // (`judgeOnly`): an answer it finds still to give is the next round's.
  thisRound.stopAt = Infinity;
  // The first question still to give or wait for (the cursor's own; stopAt also ends where a
  // failure made the round read the page again).
  thisRound.pendingAt = Infinity;
  thisRound.acted = false;
  thisRound.bound = batch ? Infinity : thisRound.lagBound;
  thisRound.todo = pairs;
  thisRound.judgeOnly = false;
  for (let pass = 0; pass < 2; pass++) {
    const later = [];
    for (const pair of thisRound.todo) {
      const { control: c, reworded } = pair;
      if (stepChanged() || stopStepOn(stopSteps)) {
        delete state.report.premium;
        thisRound.stepMoved = true;
        break;
      }
      const at = place.get(c);
      const provisional = at >= thisRound.bound;
      // Not judged this pass: kept for the second.
      const notYet = () => {
        if (!provisional) return false;
        later.push(pair);
        return true;
      };
      // The cursor: an answer the fill still has to give here (or wait for).
      const cursor = () => {
        thisRound.acted = true;
        thisRound.stopAt = Math.min(thisRound.stopAt, at);
        thisRound.pendingAt = Math.min(thisRound.pendingAt, at);
      };

      const answer = eligibleAnswer(run, page, round, pair, notYet, batch);
      if (!answer) continue;
      const { step, item } = answer;
      // The question it waits for isn't drawn yet, or is on the page without an answer yet: the page
      // is still working. Once it is in, what it redraws comes a moment later: the page goes quiet
      // first, and the round reads it again.
      if (step.waitFor) state.waitShown = true;
      // Something to give or wait for in the second pass: the next round's.
      if (thisRound.judgeOnly && step.waitFor && !state.waitOver.has(step.id)) {
        thisRound.retry = true;
        continue;
      }
      if (step.waitFor && !state.waitOver.has(step.id)) {
        const pending = shownControl(controls, { field: step.waitFor });
        const anchor =
          (step.whenShown ? shownControl(controls, step.whenShown)?.el : null) ?? document.body;
        const undrawn = waitedOutUndrawn.get(anchor) ?? new Set();
        const working = pending
          ? !hasValue(pending) && !waitedOut.has(pending.el)
          : !undrawn.has(step.id);
        if (working) {
          // The page is still working on what is above: the cursor stays here (a batch goes on).
          if (mayWait(step.id)) {
            thisRound.retry = true;
            thisRound.waited = true;
            cursor();
            if (batch) continue;
            break;
          }
          if (pending) waitedOut.add(pending.el);
          else waitedOutUndrawn.set(anchor, undrawn.add(step.id));
          state.waitOver.add(step.id);
        } else if (state.waitingSince.has(step.id)) {
          cursor();
          state.waitOver.add(step.id);
          phase('waiting');
          await settle({ quietMs: AFTER_WAIT_QUIET_MS, maxMs: WAIT_MS, why: 'drawn' });
          thisRound.retry = true;
          thisRound.waited = true;
          break;
        }
      }

      const isChoice = choiceControl(c);
      if (preserveAnswer(run, options, step, c, item, isChoice, notYet)) continue;
      // A choice an earlier answer gave that the page has since reset (an earlier fill's, or this
      // fill's: changedSinceFilled) is given again only on a page quiet for a second, once a fill,
      // and the page is read again first (FL live run 5, 2026-10-21, W43-21: GEICO cleared the
      // business description when the agent answered the USDOT record, and the answer given again
      // a second later showed but GEICO's Next refused it). An earlier fill's key counts only for a
      // question asked once a quote: a vehicle's, driver's or trailer's form reuses its keys for the
      // next unit, where the answer is a first one. A page that doesn't go quiet gets it anyway, as
      // before.
      // `needs`: an answer the page offers only once another on its unit holds. While that one is
      // still to be given again (the page didn't keep it), this waits for it; once it didn't take,
      // this is held behind its unit's one item. A prerequisite that is the agent's (edited, or its
      // item marked done) without its answer leaves this as the page has it when the list doesn't
      // offer the answer: their call, with no item of its own.
      const prereqs = needsOf(step);
      if (prereqs.length && !agreesWith(step, c)) {
        const root = prereqs
          .map((p) => state.unitHeld.get(p.id) ?? state.unitHeld.get(state.heldFor.get(p.id)))
          .find(Boolean);
        if (root) {
          if (notYet()) continue;
          holdDependent(step, root);
          continue;
        }
        // Its prerequisite, above it, is still to be given again: the cursor stays here.
        if (
          prereqs.some(
            (p) =>
              !state.handled.has(p.id) &&
              state.refill.has(p.id) &&
              allPairs.some((x) => x.step.id === p.id && !skippedField(x.control)),
          )
        ) {
          thisRound.retry = true;
          if (thisRound.judgeOnly) continue;
          cursor();
          if (batch) continue;
          break;
        }
        const theirs = prereqs.find((p) =>
          allPairs.some(
            (x) => x.step.id === p.id && skippedField(x.control) && !agreesWith(x.step, x.control),
          ),
        );
        if (theirs && isChoice && !matchOption(optionsOf(c), step)) {
          if (notYet()) continue;
          state.handled.set(step.id, {
            status: 'needs',
            note: `Left as it is: it needs ${coverageName(theirs)} on this vehicle, which you have taken over.`,
          });
          continue;
        }
      }
      // An answer still to give, in the second pass: the next round's.
      if (thisRound.judgeOnly) {
        thisRound.retry = true;
        continue;
      }
      // An answer the page didn't keep (cleared, changed, or transiently marked invalid while a
      // postback settles) is given again once the page and its own requests have been quiet
      // (`keepWait`), each time, and read again first.
      if (
        state.keepWait.has(step.id) &&
        !state.keepSettled.has(step.id) &&
        (!agreesWith(step, c) || invalidControl(c))
      ) {
        cursor();
        state.keepSettled.add(step.id);
        phase('waiting');
        await settle({
          quietMs: RESET_QUIET_MS,
          maxMs: 15000,
          requests: () => !state.report.halted,
          why: 'keep',
        });
        thisRound.retry = true;
        break;
      }
      if (
        isChoice &&
        !state.resetWaited &&
        !state.keepWait.has(step.id) &&
        !agreesWith(step, c) &&
        (state.refill.has(step.id) || (!step.scope && state.filledKeys.has(fieldKey(c))))
      ) {
        cursor();
        state.resetWaited = true;
        phase('waiting');
        await settle({ quietMs: RESET_QUIET_MS, maxMs: 15000, why: 'reset' });
        thisRound.retry = true;
        break;
      }
      // Timing and side effects of this answer, for working out which questions could be
      // answered together: did it reach the server, did questions appear or disappear, did
      // other answers change.
      // Batch: a field an earlier answer this round redrew is answered next round.
      if (batch && c.el.isConnected === false) {
        thisRound.retry = true;
        continue;
      }

      thisRound.acted = true;
      const before = batch ? null : controlSnapshot(controls);
      const t0 = Date.now();
      const requests0 = state.ajaxCount;
      let result;
      // The field as read after the answer (a redraw's own), for how it holds the answer.
      let judged = c;
      // Any answer written to the page can invalidate an earlier rate snapshot.
      delete state.report.premium;
      try {
        result = await apply(step, c);
      } catch (e) {
        result = { ok: false, code: 'kit.exception', reason: String(e?.message ?? e) };
      }
      const tApplied = Date.now();
      if (result.ok && batch) {
        item.timing = {
          ms: Date.now() - t0,
          settleMs: 0,
          ajax: state.ajaxCount - requests0,
          revealed: 0,
          removed: 0,
          changed: 0,
          batch: true,
        };

        result = batchResult(run, page, step, c, result);
      } else if (result.ok) {
        // On a page that waits on its server the redraw lands as its request ends, at most 114 ms later
        // in two Progressive recordings (84 answers, 2026-11-04): 150 ms of quiet, as elsewhere, counted
        // from the page's last change and from its last request's end (`requests`), so a request that
        // ends without a change in the page is still waited after (review of PR 284).
        let settled = await settle(
          serverBacked
            ? { quietMs: 150, requests: () => !state.report.halted, why: 'answer' }
            : { quietMs: 150, maxMs: 3000, why: 'answer' },
        );

        let { currentControls, fresh } = readWritten(run, page, step);
        // When the page kept the answer (`agreesWith`) but marks it invalid (`invalidControl`),
        // wait once for a transient postback validation to clear (W49-14) without re-applying the
        // answer; if it stays invalid afterward, report `answer.invalid` once rather than retrying
        // 3x claiming `answer.not-kept` and emitting a duplicate `answer.invalid`.
        if (
          settled &&
          !state.report.halted &&
          fresh &&
          agreesWith(step, fresh) &&
          invalidControl(fresh)
        ) {
          settled = await settle({
            quietMs: RESET_QUIET_MS,
            maxMs: 15000,
            requests: () => !state.report.halted,
            why: 'keep',
          });

          ({ currentControls, fresh } = readWritten(run, page, step));
        }
        const after = controlSnapshot(currentControls);
        const mine = `${fieldKey(c)}|${c.label}`;
        item.timing = {
          ms: Date.now() - t0,
          settleMs: Date.now() - tApplied,
          ajax: state.ajaxCount - requests0,
          revealed: [...after.keys()].filter((k) => !before.has(k)).length,
          removed: [...before.keys()].filter((k) => !after.has(k)).length,
          changed: [...before.keys()].filter(
            (k) => k !== mine && after.has(k) && after.get(k) !== before.get(k),
          ).length,
        };
        if (fresh) {
          judged = fresh;
          // If the carrier swapped the control to an aliased field after filling (e.g. Progressive
          // YearCDLIssuedUI -> YearCDLIssued), follow the live control's key and label.
          const freshKey = fieldKey(fresh);
          if (freshKey !== item.key)
            Object.assign(item, { key: freshKey, label: fresh.label, q: fresh.q ?? null });
        }

        result = settledResult(run, step, fresh, currentControls, settled, result);
      }
      kitTrace('answer', {
        field: { key: item.key, label: c.label ?? '' },
        stepKind: step.kind ?? null,
        ok: !!result.ok,
        start: t0,
        applyMs: tApplied - t0,
        ...(item.timing ? { timing: item.timing } : {}),
        // Why it didn't take, as the fill report's fixed code (FailCode), never its English reason (REC-01).
        ...(result.ok ? {} : { code: result.code }),
      });

      const stopPass = recordAnswer(run, round, options, {
        result,
        step,
        item,
        c,
        judged,
        at,
        cursor,
        provisional,
        isChoice,
        reworded,
      });
      if (stopPass) break;
    }
    // Nothing left to act on in this round: what it left below the last answer is judged now,
    // from the same read (no round, read or wait of its own).
    if (
      pass === 0 &&
      (!thisRound.acted || thisRound.changed) &&
      !batch &&
      later.length &&
      !state.report.halted &&
      !thisRound.stepMoved
    ) {
      thisRound.todo = later.filter(
        (p) => place.get(p.control) < thisRound.stopAt && p.control.el?.isConnected !== false,
      );
      thisRound.bound = Infinity;
      thisRound.judgeOnly = true;
      continue;
    }
    break;
  }
}
