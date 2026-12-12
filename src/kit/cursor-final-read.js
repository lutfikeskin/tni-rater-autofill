// @ts-check
import { adapter, currentPage, premiumReady } from './adapter.js';
import { collectControls, fieldKey, describe, hasValue, getControlReads, keyIndex } from './dom.js';
import { mark } from './marks.js';
import {
  assign,
  heldFormNote,
  unitName,
  unmatchedRowNote,
  witnessName,
  agreesWith,
  NOTHING_LEFT,
} from './apply.js';
/** @import { FillRun } from './cursor-run.js' */
/** @import { FillPage } from './cursor-page.js' */

/**
 * @param {FillRun} run
 * @param {FillPage} page
 */
export function readFinalPage(run, page, { unitGroups, holdUnit, maxRounds, actionHere }) {
  const { state, startPage, plan, skipBy, skipWhere, skippedKey, skippedField, halt, actions } =
    run;
  const { stepChanged, identityAfterAnswer } = page;
  // A helper that opened the next page (the vehicle tile opens Add Vehicle) leaves its questions
  // to that page's own fill: none of them is reported or marked as this page's. So does the
  // agent's Next to another step of a one-address application, and a stop step or a step that
  // can't be read is not read at all.
  const stillHere =
    !state.report.navigatedTo &&
    currentPage() === startPage &&
    !stepChanged() &&
    !state.stoppedAt &&
    !state.unreadStep;
  // Answers still waiting for another try when the fill ended are left for the agent, and so is
  // a field the page should have filled itself (emptyNote) but didn't.
  // The page's questions are read once here for the end of the fill: these checks, the marks, the
  // report's labels and order, and its reconciliation with the page (reconcile).
  const endReads = getControlReads();
  const finalControls = stillHere
    ? (adapter().order?.(collectControls()) ?? collectControls())
    : [];
  const finalPairs = stillHere ? assign(finalControls, plan) : null;
  // A unit form drawn after the last round read the page has its own edits, never the last one's.
  if (skipBy && finalPairs) skipWhere(finalPairs.units);
  identityAfterAnswer(finalPairs ?? [], finalControls);
  // A unit whose row the page's rows don't show (its VIN on none of them, or on two): its
  // answers stay the agent's, once per unit, naming it and not its VIN.
  for (const step of finalPairs?.unwitnessed ?? []) {
    const unit = unitName(step.witness.path);
    if (state.report.noData.some((x) => x.unit === unit)) continue;
    const why =
      step.witness.value == null
        ? `the intake has no ${witnessName(step.witness)} for ${unit}`
        : `the row for ${unit} (its ${witnessName(step.witness)}) wasn't found`;
    state.report.noData.push({
      label: unit.replace(/^\w/, (ch) => ch.toUpperCase()),
      path: step.witness.path,
      name: unit,
      unit,
      key: null,
      q: null,
      controlKind: null,
      note: `${why}; check the rows and answer its questions yourself.`,
    });
  }
  // A unit whose row no group of the page showed (`pager`): none of its questions was answered,
  // and it is the agent's, named, never taken for done.
  if (stillHere) state.report.noData.push(...unitGroups.missing());
  // A row showing a VIN no intake vehicle has: an unintended vehicle may be on the quote. Left
  // as it is (never removed or answered); Continue waits for the agent. Named by its place only.
  for (const { witness, position, key } of finalPairs?.extraRows ?? []) {
    if (skippedKey(key)) continue;
    const kind = String(witness.path ?? '').match(/^(\w+?)s?\[/)?.[1] ?? 'unit';
    const label = `${kind.replace(/^\w/, (ch) => ch.toUpperCase())} row ${position || '?'} on the page`;
    if (state.report.checks.some((x) => x.label === label)) continue;
    state.report.checks.push({
      label,
      path: null,
      name: label,
      key,
      q: null,
      controlKind: null,
      note: `Its ${witnessName(witness)} matches no ${kind} on the intake. Remove it, or dismiss this check to confirm it belongs on this quote, before continuing.`,
    });
  }
  for (const { step, control } of finalPairs ?? []) {
    if (step.emptyNote && !hasValue(control) && !skippedField(control)) {
      state.report.noData.push({
        stepId: step.id,
        label: control.label,
        path: step.path,
        name: step.name,
        key: fieldKey(control),
        q: control.q ?? null,
        controlKind: control.kind,
        note: step.emptyNote,
        ...describe(control),
      });
      state.handled.set(step.id, { status: 'needs', note: step.emptyNote });
      continue;
    }
    const inRefill = state.refill.has(step.id) && !state.haltedByButton;
    const inWaiting = state.waitingSince.has(step.id) && !state.report.halted;
    if (
      (!inRefill && !inWaiting) ||
      state.handled.has(step.id) ||
      skippedField(control) ||
      agreesWith(step, control)
    )
      continue;
    // One that waited for the page to the end (the fill stopped first) is as unanswered as one the page reset.
    const reason = inRefill
      ? 'the page did not keep the answer; check it'
      : 'the page was still working on this question; check it';
    const base = {
      stepId: step.id,
      label: control.label,
      path: step.path,
      name: step.name,
      key: fieldKey(control),
      q: control.q ?? null,
      controlKind: control.kind,
    };
    // With answers on its unit waiting on it (`needs`): one item for the unit, as in a round.
    if (inRefill && holdUnit(step, control, base, reason, 'answer.not-kept', finalPairs)) continue;
    state.report.failed.push({
      ...base,
      code: inRefill ? 'answer.not-kept' : 'page.unsettled',
      reason,
      ...describe(control),
    });
    state.handled.set(step.id, {
      status: 'failed',
      note: `couldn't fill ${step.name}: ${reason.replace(/; check it$/, '')}`,
    });
  }
  // Out of rounds with questions still below the cursor, never judged (it waited on the page to the
  // end): the same, as nothing said of them may be taken for nothing left.
  if (
    (state.progressed || state.judgedTo !== Infinity) &&
    state.report.rounds === maxRounds &&
    !state.report.halted
  )
    halt('Filling reached its round limit. Check the page before retrying.');
  // The page may have redrawn while filling, so mark the final fields: those just read, the page
  // unchanged since (only the report changed). Read again only when the fill left its page.
  const controls =
    state.stoppedAt || state.unreadStep ? [] : stillHere ? finalControls : collectControls();
  const pairs = assign(controls, plan);
  if (skipBy && stillHere) skipWhere(pairs.units);
  for (const { step, control } of stillHere ? pairs : []) {
    const h = state.handled.get(step.id);
    if (h?.status) mark(control, h.status, h.note);
  }
  // A held unit form is marked on its first question, where its check says why.
  for (const u of stillHere ? pairs.units : [])
    if (u.held && !skippedField(u.marker)) mark(u.marker, 'needs', heldFormNote(u));
  // So is a unit's row no unit matched (its check names the row).
  for (const { control, step } of stillHere ? pairs.unmatchedRows : [])
    if (!skippedField(control)) mark(control, 'needs', unmatchedRowNote(step));
  // An unfamiliar question that went away during the fill (hidden by an answer, such as the
  // equipment amount once "no equipment" is ticked) isn't one the agent has to answer.
  if (stillHere) {
    const onPageNow = keyIndex(controls);
    state.report.unknown = state.report.unknown.filter(
      (x) => onPageNow.has(x.key) || unitGroups.readElsewhere(x.key),
    );
    // Likewise a field that looked renamed (Codex on PR #43): it no longer holds Continue.
    state.report.renamed = state.report.renamed.filter((x) => onPageNow.has(x.key));
  }
  // Question text for every field on the page, keyed like the usage recorder's changes.
  state.report.labels = controls.map((c) => [fieldKey(c), c.label]);
  // Each widget list's loaded choices (an ExtJS combo's; never agency staff lists), so the usage
  // log can tell a pick from text typed into the box.
  state.report.choices = controls
    .filter(
      (c) => c.widget && c.kind === 'select' && c.options && !/agent|producer/i.test(c.label ?? ''),
    )
    .map((c) => [fieldKey(c), [...new Set(c.options.map((o) => o.text).filter(Boolean))]]);
  state.report.skipped = controls
    .filter((c) => skippedField(c))
    .map((c) => ({ label: c.label, key: fieldKey(c) }));
  const matched = new Set(pairs.map((p) => p.control));
  const unmatchedFinal = new Set((stillHere ? pairs.unmatchedRows : []).map((r) => r.control));
  for (const c of stillHere ? controls : []) {
    if (
      !matched.has(c) &&
      state.report.unknown.some((x) => x.key === fieldKey(c)) &&
      !skippedField(c)
    )
      mark(c, 'needs', 'Unfamiliar question — left for you.');
    if (
      !matched.has(c) &&
      c.required &&
      !hasValue(c) &&
      !skippedField(c) &&
      !pairs.held.has(c) &&
      !unmatchedFinal.has(c)
    ) {
      state.report.leftRequired.push({
        label: c.label,
        key: fieldKey(c),
        q: c.q != null ? String(c.q) : null,
        controlKind: c.kind,
        ...describe(c),
      });
      mark(c, 'needs', 'required, and not on the intake form');
    }
  }
  // A choice never offered (`whenOffered`), unless another rule for the same question answered it
  // (GEICO's two pay plan groups, one of which lists 11 Payments), or a helper that may show it is
  // still waiting (View More Payment Plans, for the agent's answers, or for a Recalculate: GEICO hides
  // the link while the premium is out of date): the agent's, or the offered plan with the most (`orMost`).
  const offerPending =
    state.report.blocked.some(
      (x) => !state.clicked.has(x.id) && x.waits?.some((w) => w.say === NOTHING_LEFT),
    ) ||
    (state.unoffered.size > 0 &&
      actions.some((a) => a.needsPremium && !state.clicked.has(a.action) && actionHere(a)) &&
      !premiumReady());
  for (const { item, control, step } of state.unoffered.values()) {
    if (
      state.handled.has(step.id) ||
      offerPending ||
      state.report.filled.some((x) => x.path === step.path) ||
      state.report.kept.some((x) => x.path === step.path)
    )
      continue;
    const note = `The page doesn't offer "${step.value}" here: pick it yourself.`;
    state.report.noData.push({ ...item, note });
    state.handled.set(step.id, { status: 'needs', note });
    mark(control, 'needs', note);
  }

  return { stillHere, pairs, controls, endReads, finalControls };
}
