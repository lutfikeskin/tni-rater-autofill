// @ts-check
import { fieldKey, describe, hasValue, invalidControl } from './dom.js';
import { mark } from './marks.js';
import { renameShape } from './rename-shape.js';
import { getFillUnits } from './units.js';
import { heldFormNote, unitNoun, unmatchedRowNote, agreesWith } from './apply.js';
/** @import { FillRun } from './cursor-run.js' */
/** @import { FillPage } from './cursor-page.js' */
/**
 * One round of a fill: what its answering passes (`answerPasses`) and the steps after them change
 * and read. Each round creates its own (`thisRound`, never reassigned) and sets each field where
 * it was declared before; derived-once values and helpers of the round stay plain consts.
 * @typedef {object} RoundState
 * @property {number} lagBound
 * @property {any[]} invalidLeft
 * @property {number} judgedThrough
 * @property {boolean} changed did a pass answer anything?
 * @property {boolean} retry
 * @property {boolean} waited
 * @property {boolean} stepMoved
 * @property {number} stopAt
 * @property {number} pendingAt
 * @property {boolean} acted
 * @property {number} bound
 * @property {any[]} todo
 * @property {boolean} judgeOnly
 * @property {boolean} helperClicked
 */

/** @typedef {ReturnType<typeof judgeRound>} Judgments */

/**
 * @param {FillRun} run
 * @param {FillPage} page
 */
export function judgeRound(
  run,
  page,
  { controls, allPairs },
  answeredLists,
  givenForOtherUnit,
  streamItems,
  batch,
  overwrite,
) {
  const { state, skippedField, retryOnce, changedSinceFilled } = run;
  const { IDENTITY_NOTE, identityAfterAnswer } = page;
  /** @type {RoundState} */
  const thisRound = /** @type {any} */ ({});
  // Each question's place on the page (its place among the controls read, which are read in page
  // order through shadow roots): what the round's cursor and its judgments go by.
  const place = new Map(controls.map((c, i) => [c, i]));
  // The question the last round answered, here (`lastAnswered`): nothing below it is judged this
  // round until the fill acts further down (`lagBound`, past it), since GEICO draws what an answer
  // changes below it after the page went quiet (2026-10-28: Property Damage and UMPD taken off a
  // moment after the CSL limit). Not on ExtJS pages, whose wait covers the server's response, nor
  // for a batch, whose cursor is the end of what it fills.
  thisRound.lagBound = Infinity;
  if (state.lastAnswered) {
    const answeredNow = allPairs.find((p) => p.step.id === state.lastAnswered.stepId)?.control;
    thisRound.lagBound = (answeredNow ? place.get(answeredNow) : state.lastAnswered.at) + 1;
    state.lastAnswered = null;
  }
  // Review items are flagged in yellow and the rest of the page still fills. Only a stuck
  // page or an agent edit stops the fill.
  const mapped = new Set(allPairs.map((p) => p.control));
  // Rows of one repeated question share a key; their labels (the vehicle) tell them apart.
  const flag = (list, item) => {
    if (!list.some((x) => x.key === item.key && x.label === item.label)) list.push(item);
  };
  // The unit forms on screen (assign): one the plan answers for the active unit is that unit's,
  // for the panel (report.unitForm) and for the rest of this fill; one that may be another unit's
  // is held, as one check for the agent (judgeControls), named by its place in the intake's list.
  // Marked done in the panel (its first question is then the agent's), the form stays held,
  // without the check; with `skipBy` only an edit filed under that form counts, never one of the
  // active unit's.
  for (const u of allPairs.units) {
    if (u.held) state.report.unitHeld = { list: u.list, id: u.id };
    else if (answeredLists.has(u.list)) {
      state.report.unitForm = { list: u.list, id: u.id };
      const fu = getFillUnits();
      if (fu) (fu.bound[u.list] ??= {})[u.id] = u.active;
    }
  }
  const renamed = new Map(allPairs.renamed.map((r) => [r.control, r.step]));
  const unmatched = new Map(allPairs.unmatchedRows.map((r) => [r.control, r.step]));
  // An answer the page invalidated after another one changed (Progressive's liability limit after
  // a PIP change) is picked again, at most twice; then it's the agent's (judgeControls). Never one
  // the identity check left to the agent, nor a `keepChoice` answer this fill didn't give (a
  // person's): those stay as they are, flagged.
  thisRound.invalidLeft = [];
  for (const c of controls) {
    if (!mapped.has(c) || skippedField(c) || !hasValue(c) || !invalidControl(c)) continue;
    const own = allPairs.find((p) => p.control === c)?.step;
    // Already queued for refill by answerPasses (e.g. awaiting keepWait after a transient
    // post-DOB invalidation): let that retry run without double-burning retryOnce or adding
    // a duplicate answer.invalid failure.
    if (own && state.refill.has(own.id) && !state.handled.has(own.id)) continue;
    // Already reported invalid after the page kept the fill's answer: do not retry it again.
    if (
      own &&
      state.report.failed.some((x) => x.stepId === own.id && x.code === 'answer.invalid')
    ) {
      thisRound.invalidLeft.push(c);
      continue;
    }
    const ours =
      !!own &&
      state.handled.get(own.id)?.note !== IDENTITY_NOTE &&
      (!(own.keepChoice || own.keepPreset) ||
        state.refill.has(own.id) ||
        state.report.filled.some((x) => x.stepId === own.id));
    if (
      ours &&
      own.value != null &&
      !own.ignore &&
      !own.note &&
      !own.verifyOnly &&
      retryOnce(own.id)
    ) {
      state.report.failed = state.report.failed.filter((x) => x.key !== fieldKey(c));
      state.handled.delete(own.id);
      state.refill.add(own.id);
      continue;
    }
    thisRound.invalidLeft.push(c);
  }
  // A text box the page already has a different value in (e.g. from the USDOT lookup): kept and
  // shown, not replaced. Not what a fill gave for another unit (W43-38): that is replaced below.
  const keptDiffers = (step, control) =>
    !skippedField(control) &&
    hasValue(control) &&
    !step.verifyOnly &&
    !step.ignore &&
    !step.note &&
    !step.replace &&
    !step.trustPage &&
    step.value != null &&
    control.kind === 'text' &&
    !overwrite &&
    !agreesWith(step, control) &&
    !state.handled.has(step.id) &&
    !state.refill.has(step.id) &&
    !givenForOtherUnit(step, control);
  const keepDiffering = (step, control) => {
    flag(state.report.kept, {
      label: control.label,
      key: fieldKey(control),
      q: control.q,
      path: step.path,
      name: step.name,
      differs: true,
    });
    mark(control, 'needs', `page says something different from the intake (${step.name})`);
    state.handled.set(step.id, {
      status: 'needs',
      note: `page value differs from the intake: ${step.name}`,
    });
  };
  // A batch is judged whole, as before the loop (its cursor is the end of what it fills); one
  // answer at a time, each such box when the loop reaches it, at its place.
  if (batch)
    for (const { step, control } of allPairs)
      if (keptDiffers(step, control)) keepDiffering(step, control);
  // What the round judges of the page's questions themselves, above `upTo` (a place: the round's
  // cursor), each once a round: a held unit form's check, wording changes, rows no unit matched,
  // unfamiliar questions, answers the page marks invalid, and looked-up values that differ.
  // Below it nothing is said or marked yet (`provisionalLeft`).
  thisRound.judgedThrough = 0;
  const judgeControls = (upTo) => {
    const from = thisRound.judgedThrough;
    const to = Math.min(upTo, controls.length);
    if (to <= from) return;
    thisRound.judgedThrough = to;
    // Not one the page has taken away since the round read it (an answer's redraw).
    const here = (c) => {
      const at = place.get(c);
      return at !== undefined && at >= from && at < to && c.el?.isConnected !== false;
    };
    for (const u of allPairs.units) {
      if (u.held && here(u.marker) && !skippedField(u.marker))
        flag(state.report.checks, {
          label: u.marker.label,
          path: null,
          name: `${unitNoun(u.list)} ${Number(u.active) + 1}`,
          key: fieldKey(u.marker),
          q: null,
          controlKind: null,
          note: heldFormNote(u),
        });
    }
    // Known questions whose wording changed (answered, and flagged when answered), and fields that
    // read like a known question whose data-model name isn't on the page (left for the agent).
    for (const p of allPairs.filter((x) => x.reworded && here(x.control)))
      flag(state.report.reworded, {
        label: p.control.label,
        key: fieldKey(p.control),
        name: p.step.name,
        field: p.step.field,
      });
    for (const [c, step] of renamed)
      if (here(c))
        flag(state.report.renamed, {
          label: c.label,
          key: fieldKey(c),
          name: step.name,
          field: step.field,
          now: c.ref ?? renameShape(c.el ?? c.radios?.[0]),
        });
    // A per-unit question's row naming a unit no step's unit matched (none of the intake's
    // vehicles or trailers, or two alike): a known question left to the agent, named by its row.
    for (const [c, step] of unmatched) {
      if (!here(c) || skippedField(c)) continue;
      const note = unmatchedRowNote(step);
      flag(state.report.checks, {
        label: c.label,
        path: null,
        name: step.name,
        key: fieldKey(c),
        q: c.q ?? null,
        controlKind: c.kind,
        note,
        ...describe(c),
      });
      mark(c, 'needs', note);
    }
    for (const c of controls) {
      // A row a witness step chooses among is a known question (its unit is named instead), and
      // so is a held unit form's (the form is named instead), and a unit's row no unit matched.
      if (
        !here(c) ||
        mapped.has(c) ||
        skippedField(c) ||
        allPairs.witnessed.has(c) ||
        allPairs.held.has(c) ||
        unmatched.has(c)
      )
        continue;
      flag(state.report.unknown, {
        label: c.label,
        key: fieldKey(c),
        q: c.q,
        ref: c.ref ?? null,
        controlKind: c.kind,
        required: c.required,
        ...describe(c),
      });
      mark(
        c,
        'needs',
        renamed.has(c)
          ? `Looks like "${renamed.get(c).name}", but the carrier renamed this field: left for you.`
          : 'Unfamiliar question — left for you.',
      );
    }
    // Said once for its field, also when this round's answer to it failed too (its own item).
    for (const c of thisRound.invalidLeft) {
      if (!here(c)) continue;
      const reason = 'The page marks this answer invalid.';
      const key = fieldKey(c);
      if (
        !state.report.failed.some(
          (x) =>
            x.key === key &&
            x.label === c.label &&
            (x.code === 'answer.invalid' || x.reason === reason || !x.stepId),
        )
      )
        state.report.failed.push({
          label: c.label,
          key,
          q: c.q,
          controlKind: c.kind,
          code: 'answer.invalid',
          reason,
          ...describe(c),
        });
      mark(c, 'failed', 'the page marks this answer invalid');
    }
    for (const { step, control } of allPairs) {
      if (!here(control) || skippedField(control) || !hasValue(control)) continue;
      if (step.verifyOnly && !agreesWith(step, control)) {
        flag(state.report.failed, {
          label: control.label,
          key: fieldKey(control),
          q: control.q,
          code: 'lookup.differs',
          reason: 'The looked-up value differs from the intake. Check the VIN.',
        });
        mark(control, 'failed', 'lookup result differs from the intake');
      }
    }
  };
  for (const { previous, pair } of changedSinceFilled(allPairs)) {
    if (retryOnce(pair.step.id)) {
      state.report.filled = state.report.filled.filter((x) => x !== previous);
      state.handled.delete(pair.step.id);
      state.refill.add(pair.step.id);
      continue;
    }
    if (hasValue(pair.control)) {
      state.report.failed.push({
        ...previous,
        code: 'answer.changed',
        reason: 'A later server response changed this answer; check it.',
      });
      state.report.filled = state.report.filled.filter((x) => x !== previous);
      state.handled.set(pair.step.id, {
        status: 'failed',
        note: 'a later server response changed this answer',
      });
    }
  }
  identityAfterAnswer(allPairs, controls);
  // The round's judgments made, above `upTo`, and what it streams to the panel (progress): one
  // snapshot of the items in page order a round.
  // `atCursor`: the question at `upTo` is the cursor's own, still to give (it holds `whenClear`
  // helpers as one not judged yet), and said failed at the end of the fill if never given: only
  // those below it are left unjudged by the fill's end (`judgedTo`).
  const judged = (upTo, atCursor = false) => {
    judgeControls(upTo);
    state.provisionalLeft = upTo >= controls.length ? 0 : controls.length - upTo;
    state.judgedTo = state.provisionalLeft - (atCursor ? 1 : 0) > 0 ? upTo : Infinity;
    streamItems(controls);
  };

  return { thisRound, controls, allPairs, place, keptDiffers, keepDiffering, judged };
}
