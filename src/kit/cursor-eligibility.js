// @ts-check
import { squash } from './text.js';
import { fieldKey, describe, hasValue, otherStep, legendWords } from './dom.js';
import { holdingCondition } from './apply.js';
/** @import { FillRun } from './cursor-run.js' */
/** @import { FillPage } from './cursor-page.js' */
/** @import { Judgments } from './cursor-judge.js' */
export function choiceControl(c) {
  return c.kind === 'radio' || c.kind === 'select' || c.kind === 'checkbox';
}
/**
 * @param {FillRun} run
 * @param {FillPage} page
 * @param {Judgments} round
 */
export function eligibleAnswer(run, page, round, pair, notYet, batch) {
  const { state, consumedPaths } = run;
  const { IDENTITY_NOTE, identityDiffers } = page;
  const { keptDiffers, keepDiffering, controls, allPairs } = round;
  const { step: planned, control: c, how, reworded } = pair;
  if (!batch && keptDiffers(planned, c)) {
    if (notYet()) return null;
    keepDiffering(planned, c);
    return null;
  }
  // A known field whose question reads differently now: answered, and the agent checks it.
  const step = reworded
    ? {
        ...planned,
        warn: [
          planned.warn,
          `The carrier's wording of this question changed (it read "${[].concat(planned.ask ?? [])[0] ?? planned.re}"): check the answer.`,
        ]
          .filter(Boolean)
          .join(' '),
      }
    : planned;
  const item = /** @type {any} */ ({
    stepId: step.id,
    label: c.label,
    path: step.path,
    name: step.name,
    key: fieldKey(c),
    q: c.q ?? null,
    controlKind: c.kind,
    how,
    standard: !!step.standard,
    manualOnly: !!step.manualOnly,
    // Where its answer comes from (plan.js `source`) and whether review mode asks the agent to
    // confirm it, for the usage log (a TNI standard or an intake fact; a check item or not).
    source: step.source ?? null,
    review: !!step.reviewRequired,
    // A field another step of a one-address application holds (AmWINS keeps every step's
    // section in the page, hidden): filled again here, but not this step's question.
    ...(step.hidden && otherStep(c.el) ? { otherStep: true } : {}),
  });
  // A question left as the page has it whose wording changed: what the page has may not fit
  // any more, so the agent checks it (Continue waits).
  const leftAlone = step.verifyOnly || step.ignore;
  if (leftAlone && reworded) {
    if (notYet()) return null;
    const note = `The carrier's wording of this question changed (it read "${[].concat(planned.ask ?? [])[0] ?? planned.re}"): check what the page has.`;
    if (step.verifyOnly) state.report.kept.push(item);
    state.report.checks.push({ ...item, note, ...describe(c) });
    state.handled.set(step.id, { status: 'needs', note });
    return null;
  }
  if (step.verifyOnly) {
    if (notYet()) return null;
    state.report.kept.push(item);
    state.handled.set(step.id, { status: null });
    return null;
  }
  if (step.ignore || (!hasValue(c) && consumedPaths().has(step.path))) {
    if (notYet()) return null;
    state.handled.set(step.id, { status: null });
    return null;
  }
  if (identityDiffers(step, controls)) {
    if (notYet()) return null;
    state.report.noData.push({ ...item, note: IDENTITY_NOTE, reviewOnly: true, ...describe(c) });
    state.handled.set(step.id, { status: 'needs', note: IDENTITY_NOTE });
    return null;
  }
  // Answered only when the question's own text shows each of these intake words (`labelHas`:
  // GEICO's USDOT record, Yes when it shows the intake's street and ZIP: W43-24); otherwise
  // the agent's, with `labelNote`. The legend is read with its lines apart (W43-46).
  if (step.labelHas?.length && step.value != null && !step.note) {
    const text = ` ${squash(`${c.label ?? ''} ${c.text ?? ''} ${legendWords(c.radios)}`)} `;
    if (!step.labelHas.every((w) => squash(w) && text.includes(` ${squash(w)} `))) {
      if (notYet()) return null;
      state.report.noData.push({ ...item, note: step.labelNote, ...describe(c) });
      state.handled.set(step.id, { status: 'needs', note: step.labelNote });
      return null;
    }
  }
  // `onlyIf`: answered only when one of its conditions holds: a list, its own or another
  // question's (`path`; off the page it offers none), offers a limit (a choice with an amount)
  // or none, the first one holding giving its `value` (assign; GEICO's Medical Payments $5,000,
  // Not Included where it offers no limit: TNI, 2026-10-26, W44-26). Otherwise the agent's
  // alone, with `onlyNote`: a limit TNI doesn't name is never the AI's.
  if (step.onlyIf && step.value != null && !step.note) {
    if (!holdingCondition(step, c, allPairs)) {
      if (notYet()) return null;
      state.report.noData.push({ ...item, note: step.onlyNote, manualOnly: true, ...describe(c) });
      state.handled.set(step.id, { status: 'needs', note: step.onlyNote });
      return null;
    }
  }
  if (step.note || step.value == null) {
    if (notYet()) return null;
    const isChoice = choiceControl(c);
    // `keepPreset` on a client fact (TNI, 2026-11-25, W49-11): a choice the carrier already
    // made is kept as it is; only an empty one is left to the agent as `noData`.
    if (step.keepPreset && isChoice && hasValue(c)) {
      state.report.kept.push(item);
      if (reworded && step.warn) {
        state.report.checks.push({ ...item, note: step.warn, ...describe(c) });
        state.handled.set(step.id, { status: 'needs', note: step.warn });
      } else state.handled.set(step.id, { status: null });
      return null;
    }
    if (step.optional) {
      state.handled.set(step.id, { status: null });
      return null;
    }
    state.report.noData.push({ ...item, note: step.note, ...describe(c) });
    state.handled.set(step.id, {
      status: 'needs',
      note: step.note ?? `intake form has no answer for ${step.name}`,
    });
    return null;
  }

  return { step, item };
}
