// @ts-check
import { fieldKey, describe, hasValue, selectedText, stepIs } from './dom.js';
import { agreesWith, exceedsTarget, looseMatch, looseNote, unpicked } from './apply.js';
import { answerShown, sameShown } from './cursor-snapshots.js';
/** @import { FillRun } from './cursor-run.js' */

/** @param {FillRun} run */
export function preserveAnswer(
  { state, mayHoldLegacyEdit },
  { overwrite, takenBack, replaceChoices, givenBefore, givenForOtherUnit },
  step,
  c,
  item,
  isChoice,
  notYet,
) {
  // `replace: 'lower'`: only lowers a currently-selected choice whose numeric dollar limit
  // strictly exceeds the target limit (never raises, never turns "I decline" into coverage).
  const lowerOnly = step.replace === 'lower';
  if (lowerOnly && isChoice && !exceedsTarget(step, c)) {
    if (notYet()) return true;
    state.report.kept.push(item);
    state.handled.set(step.id, { status: null });
    return true;
  }
  // A pre-selected "Enter a different …" isn't an answer worth keeping for pick-not steps.
  const presetToReplace =
    step.kind === 'pick-not' &&
    new RegExp(step.value.not, 'i').test(selectedText(c) ?? '') &&
    !agreesWith(step, c);
  // `keepChoice`: a question the carrier never pre-selects, so a differing choice already
  // there is a person's: kept and flagged, not replaced.
  // An answer an earlier fill gave here that the page has since taken back (`takenBack`).
  const tookBack =
    isChoice &&
    !overwrite &&
    !!takenBack?.keys &&
    Object.hasOwn(takenBack.keys, fieldKey(c)) &&
    stepIs(takenBack.steps) &&
    !agreesWith(step, c) &&
    !state.refill.has(step.id) &&
    !state.report.filled.some((x) => x.stepId === step.id);
  const differs =
    isChoice &&
    replaceChoices &&
    !step.keepChoice &&
    !step.keepPreset &&
    !tookBack &&
    !agreesWith(step, c);
  const legacyHold = mayHoldLegacyEdit(c) && !state.refill.has(step.id);
  // An unticked box that should stay unticked already has its answer (live run 2026-10-09:
  // every unticked box was "filled" again on each pass).
  const answered = hasValue(c) || (c.kind === 'checkbox' && step.value === false && !c.el.checked);
  // An answer a fill on this tab gave here (`givenBefore`: this field, for this rule's path)
  // that the field now shows otherwise, and that this fill hasn't given: the extension didn't
  // write what is there, so it is the agent's (an edit the panel never heard: closed, on
  // another tab, a page no recorder was in) or the page's. Kept and flagged, never replaced
  // (LEARN-07, 2026-11-07), unless the agent asks to replace answers (`overwrite`). One the
  // page took back (`tookBack`) is kept as that, with its own note.
  const givenHere = answered && !overwrite ? givenBefore?.[fieldKey(c)] : null;
  const changedSince =
    !!givenHere &&
    givenHere.path != null &&
    givenHere.path === step.path &&
    givenHere.shown != null &&
    !sameShown(c, givenHere.shown, answerShown(c)) &&
    !agreesWith(step, c) &&
    !tookBack &&
    !state.refill.has(step.id) &&
    !state.report.filled.some((x) => x.stepId === step.id);
  // A street an earlier fill left without a suggestion is not answered while the box holds
  // what that fill left: it stays the agent's, never taken as the page's.
  if (step.checkNumber && unpicked.has(c.el) && unpicked.get(c.el) === c.el.value) {
    if (notYet()) return true;
    const reason = 'no address suggestion was picked for it: pick the address yourself';
    state.report.failed.push({ ...item, code: 'address.no-suggestion', reason, ...describe(c) });
    state.handled.set(step.id, { status: 'failed', note: `couldn't fill ${step.name}: ${reason}` });
    return true;
  }
  // Replace existing answers replaces a different value; one that already is the answer is
  // kept, so nothing fires on it (FL live run 4, 2026-10-21: every Fill on GEICO's Quote &
  // Coverages set 9–12 coverages again, once right after Recalculate). An address-suggest
  // box agrees with any address, so Replace still retypes it.
  const sameAnswer =
    overwrite && answered && step.kind !== 'address-suggest' && agreesWith(step, c);
  // `keepPreset`: a choice the carrier already made is kept as it is, also with Replace existing
  // answers; only an empty one is answered (Progressive's anti-theft device, the VIN lookup's
  // else None: TNI, 2026-10-26, W44-32). The agent's own choice is in the fill's skip anyway.
  // One the carrier made after the fill's answer (a late VIN lookup) is kept too; the fill's
  // own answer, or an emptied list, is given again as any other.
  const presetKept =
    !!step.keepPreset &&
    isChoice &&
    answered &&
    (!state.refill.has(step.id) || !agreesWith(step, c));
  // What a fill gave here for another vehicle, driver or trailer, still as it gave it, is
  // replaced with this unit's answer (W43-38, Progressive Add Driver, 2026-10-22: another
  // driver's name and date of birth were kept as differing and left to the agent).
  const otherUnits = answered && !agreesWith(step, c) && givenForOtherUnit(step, c);
  const shouldReplace = lowerOnly
    ? exceedsTarget(step, c)
    : step.replace === true && !agreesWith(step, c);
  if (
    legacyHold ||
    sameAnswer ||
    presetKept ||
    changedSince ||
    (!overwrite &&
      answered &&
      !presetToReplace &&
      !differs &&
      !otherUnits &&
      !state.refill.has(step.id) &&
      !shouldReplace)
  ) {
    if (notYet()) return true;
    state.report.kept.push(item);

    let note;
    let loose;
    if (legacyHold && !agreesWith(step, c)) {
      note = 'Left as it is: an edit saved by an older version may be on this question. Check it.';
    } else if (tookBack) {
      note = `The page changed this back after it was filled (${step.name}): left as it is. Check it.`;
    } else if (changedSince) {
      note = `This was changed after it was filled (${step.name}): left as it is. Check it.`;
    } else if (step.keepChoice && isChoice && !agreesWith(step, c)) {
      note = `The page already has another answer here (${step.name}): left as it is. Check it.`;
    } else {
      // Review mode confirms every retained standard, including a differing carrier choice;
      // another warning is confirmed on an answer the page already has. An answer the page
      // holds only by a fallback match (looseMatch) is checked too (the maintainer, 2026-11-07).
      loose = looseMatch(step, c);
      note = [
        step.warn && (step.reviewRequired || agreesWith(step, c)) ? step.warn : null,
        loose ? looseNote(step, loose, true) : null,
      ]
        .filter(Boolean)
        .join(' ');
    }
    if (note) {
      state.report.checks.push({
        ...item,
        note,
        ...describe(c),
        ...(loose ? { matched: loose.matched } : {}),
      });
      state.handled.set(step.id, { status: 'needs', note });
    } else state.handled.set(step.id, { status: null });

    return true;
  }
  return false;
}
