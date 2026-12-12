// @ts-check
import { oneLine } from './text.js';
import { adapter, currentPage } from './adapter.js';
import { collectControls, describe, hasValue, selectedText } from './dom.js';
import { assign, looseMatch, looseNote } from './apply.js';
/** @import { FillRun } from './cursor-run.js' */
/** @import { Judgments } from './cursor-judge.js' */
function invalidate(state, id) {
  state.clicked.delete(id);
  state.report.actions = state.report.actions.filter((x) => x.id !== id);
  if (!state.report.invalidatedActions.includes(id)) state.report.invalidatedActions.push(id);
}

/**
 * @param {FillRun} run
 * @param {Judgments} round
 */
export function recordAnswer(
  run,
  round,
  { actionHere, holdUnit, reportFailure, batch },
  { result, step, item, c, judged, at, cursor, provisional, isChoice, reworded },
) {
  const { state, actions, serverBacked, immediateAfter, retryOnce, plan } = run;
  const { thisRound } = round;
  if (result.ok) {
    // The helpers an answer here makes due again (the adapter's `rearm`: on Progressive's
    // Rates, Recalculate and Print, and the Done of the coverage answered).
    for (const id of adapter().rearm(currentPage(), step)) {
      invalidate(state, id);
    }
    // A step-fenced recalculation is due again after any later answer on its step (the
    // premium showed "$ --.--" until it was clicked, and Next stayed hidden: GEICO mock run,
    // 2026-10-20). It still waits for ratesStale() and the required questions before it's
    // clicked. One clicked once a quote (`once`: GEICO's, W43-31) never is again.
    for (const a of actions.filter(
      (x) => x.needsRecalculation && !x.once && x.steps?.length && actionHere(x),
    )) {
      invalidate(state, a.action);
    }
    // An option picked in place of one never offered (`orMost`) is named in the report.
    const instead = state.substituted.get(step.id);
    // An option matched only by a fallback (it begins with the answer's words, or has them,
    // none reading exactly so) is written and checked by the agent (the maintainer, 2026-11-07).
    const loose = looseMatch(step, judged);
    // Its answer read a value the agent corrected in the panel (plan.js `edited`): only an answer
    // the fill wrote, never a carrier's choice it kept (CodeRabbit on #480).
    state.report.filled.push({
      ...item,
      ...(step.edited ? { edited: true } : {}),
      shown: result.shown,
      ...(instead ? { said: instead } : {}),
      ...(loose ? { matched: loose.matched } : {}),
    });
    state.quietDue = true;
    state.unoffered.delete(step.id);
    state.keepWait.delete(step.id);
    // A TNI standard is marked apart from intake answers, so the agent sees the assumptions; an
    // agent's own default in place of one (source agent-default) apart from both.
    state.handled.set(
      step.id,
      step.standard
        ? {
            status: 'standard',
            note: instead ?? `TNI standard answer, not from the intake: ${step.name}`,
          }
        : step.source === 'agent-default'
          ? {
              status: 'own',
              note: instead ?? `your own default, in place of TNI's standard: ${step.name}`,
            }
          : { status: 'filled', note: instead ?? `filled from intake: ${step.name}` },
    );
    const note = [step.warn, loose ? looseNote(step, loose) : null].filter(Boolean).join(' ');
    if (note) {
      state.report.checks.push({
        ...item,
        note,
        ...describe(c),
        ...(loose ? { matched: loose.matched } : {}),
      });
      state.handled.set(step.id, { status: 'needs', note });
    }
    thisRound.changed = true;
    // One at a time, the cursor is here, and on a page that isn't ExtJS the next round judges
    // nothing below this answer until it acts further down (lagBound).
    if (!batch) {
      cursor();
      if (!serverBacked) state.lastAnswered = { stepId: step.id, at };
    }
    // Batch: carry on with the next answer, except before a helper button that waits on
    // this one (Import Data after the VIN list): it's clicked first thing next round.
    if (!batch || immediateAfter.has(step.path)) return true;
  } else if (provisional && !step.whenOffered && result.code === 'option.no-match') {
    // Below the last answer, whose redraw may still be on its way (GEICO's UM, tried against
    // the split limits shown before the CSL limit redrew them: 2026-10-28): no item yet. The
    // cursor stays here, and the choice is tried again once the cursor is below it.
    cursor();
    thisRound.retry = true;
  } else if (step.unofferedNote && result.code === 'option.no-match') {
    // A list without the answer, which no helper shows later (GEICO's Basic PIP without
    // $2,500): the agent's alone at once, so a `whenClear` helper (Print) waits for it.
    state.report.noData.push({
      ...item,
      note: step.unofferedNote,
      manualOnly: true,
      ...describe(c),
    });
    state.handled.set(step.id, { status: 'needs', note: step.unofferedNote });
  } else if (step.whenOffered && result.code === 'option.no-match') {
    // Not offered yet: a helper may show it (GEICO's 11 Payments, behind View More Payment
    // Plans). Tried again each round; never offered by the fill's end, it is the agent's.
    state.unoffered.set(step.id, {
      item: { ...item, ...describe(c) },
      control: c,
      step,
      options: result.options ?? [],
    });
  } else if (result.code === 'answer.not-kept' && !state.report.halted && retryOnce(step.id)) {
    // Often a later redraw resets it (a coverage list reloading): a choice is tried again once
    // the page has settled (`keepWait`), a typed answer next round.
    state.refill.add(step.id);
    if (isChoice) state.keepWait.add(step.id);
    state.keepSettled.delete(step.id);
    thisRound.retry = true;
    // Still to give: the cursor stays here, and nothing below is answered or judged before it
    // (a batch goes on).
    cursor();
    if (!batch || serverBacked) return true;
  } else if (holdUnit(step, c, item, result.reason, result.code, assign(collectControls(), plan))) {
    // A prerequisite that didn't take, with answers on its unit waiting on it (`needs`): one
    // item for the unit, not a failure for each.
    thisRound.retry = true;
    if (serverBacked) {
      thisRound.stopAt = Math.min(thisRound.stopAt, at + 1);
      return true;
    }
  } else if (
    step.keepUnlisted &&
    result.code === 'option.no-match' &&
    hasValue(c) &&
    !/^other\b/i.test(oneLine(selectedText(c) ?? ''))
  ) {
    // A list without the answer that already holds the page's own (`keepUnlisted`: GEICO's
    // cities for the ZIP, TNI, 2026-10-21, W43-35: one city and OTHER in GA, "failed: City"
    // on two steps, and the agent kept GEICO's): kept, with a check naming the answer. Its
    // OTHER is no answer to keep (review of #141): that still fails. A list whose only answer
    // (but OTHER) is the one it holds has nothing to check: the ZIP has that one city, so it
    // is kept with no check and Continue isn't held (the maintainer, 2026-11-09: a GEICO
    // recording held every vehicle on "check: City" with ORLANDO, the only city, selected). A
    // question the carrier reworded keeps its check, with the wording warning (review of #537).
    const listed = describe(c).options.filter((o) => !/^other\b/i.test(o));
    state.report.kept.push(item);
    if (
      !reworded &&
      listed.length === 1 &&
      oneLine(listed[0]).toLowerCase() === oneLine(selectedText(c) ?? '').toLowerCase()
    )
      state.handled.set(step.id, { status: null });
    else {
      const note = [
        reworded ? step.warn : null,
        `The page's list has no "${step.value}" (${step.name}): its "${selectedText(c)}" is left as it is. Check it.`,
      ]
        .filter(Boolean)
        .join(' ');
      state.report.checks.push({ ...item, note, ...describe(c) });
      state.handled.set(step.id, { status: 'needs', note });
    }
  } else {
    reportFailure(item, result, c);
    state.handled.set(step.id, {
      status: 'failed',
      note: `couldn't fill ${step.name}: ${result.reason}`,
    });
    thisRound.retry = true;
    if (state.report.halted) {
      thisRound.stopAt = Math.min(thisRound.stopAt, at + 1);
      return true;
    }
    // On pages that redraw after every answer, a failed answer may have redrawn it too: the
    // controls read this round may be gone, so read the page again before the next one. Judged
    // down to it.
    if (serverBacked) {
      thisRound.stopAt = Math.min(thisRound.stopAt, at + 1);
      return true;
    }
  }

  return false;
}
