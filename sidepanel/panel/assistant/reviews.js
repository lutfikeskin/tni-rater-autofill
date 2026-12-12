// Review claims and driver names against the intake that requested the review.
import { redactionTerms } from '../../../src/plan.js';
import { get } from '../../../src/shared/record-paths.js';
import { partsOf } from '../../../src/product-parts.js';
import { redactor } from '../../../src/usage.js';
import * as usage from '../../usage-log.js';
import { AssistError, stableJson } from '../../../src/ai/common.js';
import { claimsTruncated, firstNameOf } from '../../../src/ai/luna.js';
import { reviewNotes, reviewDriverNames, reviewNotesWithDecisions, reviewDriverNamesWithDecisions } from '../../../src/ai/providers.js';
import { state } from '../core/state.js';
import { save } from '../intake/save.js';
import { SUPERSEDED_NOTES_CODES, triageNotes, triageDriverNames } from '../guardian.js';
import { aiSettings } from '../usage/settings.js';
import { spentOf } from './events.js';

/**
 * @param {{
 *   render: typeof import('../record.js').render,
 *   intakeNotes: typeof import('../../../src/normalize.js').intakeNotes,
 *   agentEdit: typeof import('../record.js').agentEdit,
 *   renderSections: typeof import('../record.js').renderSections,
 *   toggleDone: typeof import('../record.js').toggleDone,
 * }} actions
 */
export function intakeReviews({ render, intakeNotes, agentEdit, renderSections, toggleDone }) {
  // Luna reads the claims box once per intake (reviewNotes in src/ai/luna.js): lines that may name
  // non-trucking liability, ask for a coverage change or say how long the business has run (when
  // that differs from the intake) become Intake check items, and the tab
  // count goes up (the panel doesn't switch steps under the agent). Flags only; the agent decides.
  // Logged as counts, never the text. A review that failed says so on the Intake step and is tried
  // again when the assistant settings change (`retry`), not on every panel reload. What it read
  // (the claims box and the form's coverages) must still be the intake's when Luna answers;
  // otherwise the answer is dropped and the box read again.
  // Luna's claims-box items for a text the agent has since edited become info notes, in place
  // (warnings are marked checked by position).

  // The long-claims-box item is the code's own: it stays while the box is still too long to read whole.
  function supersedeClaimsItems(intake) {
    const truncated = claimsTruncated(intakeNotes(intake.record));
    intake.warnings.forEach((w, i) => {
      if (SUPERSEDED_NOTES_CODES.includes(w.code) || (w.code === 'ai.claims-truncated' && !truncated)) {
        if (w.code === 'ai.ntl' && intake.record.claims) intake.record.claims.aiNtl = false;
        intake.warnings[i] = { code: 'ai.claims-superseded', path: w.path, level: 'info', msg: `Earlier AI assistant item, for a claims box or Additional Notes since edited: ${w.msg}` };
      }
    });
  }

  function claimsContext(record) {
    // NTL and GL (asked for or had) are not sent as form coverage (Luna's own questions): setting
    // them isn't a change.
    const { ntl, gl, hasGl, ...coverage } = record.coverage ?? {};
    // In key order (stableJson): otherwise every reopen took the saved intake for an edit, Luna's
    // claims-box items were retired, the box was sent again, and the intake saved over any change
    // made meanwhile.
    // The Additional Notes box only when the intake has it: an older saved intake keeps its context.
    return stableJson([record.claims?.text ?? null, coverage, ...(record.notes?.text ? [record.notes.text] : [])]);
  }

  async function reviewClaimsBox({ retry = false } = {}) {
    const intake = state.intake;
    // Only for a product whose intake Luna's review was written for (ProductParts.aiReviews).
    if (intake && !partsOf(intake.record).aiReviews) return;
    // A finished review stands while what it read is unchanged (older records didn't keep that).
    // Once the agent has edited it, Luna's items for the old text are retired right away, whether or
    // not a new review can run now (assistant off, no key, a failure).
    if (intake?.notesReview?.done && intake.notesReview.context != null && intake.notesReview.context !== claimsContext(intake.record)) {
      supersedeClaimsItems(intake);
      intake.notesReview = null;
      await save();
      render();
    }
    if (!intakeNotes(intake?.record) || intake.notesReview?.done || (intake.notesReview?.failed && !retry)) return;
    // One at a time: a settings change during a review runs once it ends (a corrected key).
    if (state.notesAsking === intake) { if (retry) state.notesRetry = intake; return; }
    // Taken before the first await: two triggers close together ask once.
    state.notesAsking = intake;
    let again = false;
    try {
      const cfg = await aiSettings();
      if (!cfg.on || (!cfg.ready && !cfg.decisionsReady) || state.intake !== intake) return;
      const started = Date.now();
      const read = claimsContext(intake.record);
      // Logged as the quote it began in (as a page review's), also when the intake is replaced
      // while Luna answers: the tokens were spent, though the answer is dropped.
      const origin = usage.currentSession();
      const logged = { type: 'ai_suggest', page: 'ClaimsBox', model: cfg.model, session: origin?.id ?? null, intakeId: origin?.intakeId ?? null };
      const failed = intake.warnings.findIndex((w) => w.code === 'ai.claims-review-failed');
      try {
        const result = await triageNotes(intake.record, cfg, {
          reviewNotesWithDecisions,
          reviewNotes,
          redact: redactor(redactionTerms(intake.record)),
        });
        if (!result) return;
        const usedModel = result.model ?? cfg.model;
        // A replaced intake gets nothing; its quote's log keeps the usage.
        const replaced = state.intake !== intake;
        const changed = !replaced && claimsContext(intake.record) !== read;
        usage.log({ ...logged, model: usedModel, ms: Date.now() - started, items: result.lines, suggested: result.flagged, leave: result.lines - result.flagged,
          tokensIn: result.tokensIn, tokensOut: result.tokensOut, modelCalls: result.modelCalls, reasoningTokens: result.reasoningTokens,
          cachedTokens: result.cachedTokens, cacheWriteTokens: result.cacheWriteTokens,
          ...(replaced ? { error: 'Answer discarded: the intake was replaced.' } : changed ? { error: 'Answer discarded: the claims box or coverages changed.' } : {}) });
        if (replaced) return;
        if (changed) { again = true; return; }
        // Warnings are marked checked by position: an earlier failure, or Luna's items from a claims
        // box the agent has since edited, are replaced in place, never removed.
        if (failed >= 0) intake.warnings[failed] = { code: 'ai.claims-reviewed', path: 'claims.text', level: 'info', msg: 'The AI assistant reviewed the claims box and Additional Notes after an earlier failure.' };
        supersedeClaimsItems(intake);
        // One long-claims-box item, kept from an earlier review.
        const kept = intake.warnings.some((w) => w.code === 'ai.claims-truncated');
        intake.warnings.push(...result.warnings.filter((w) => !(kept && w.code === 'ai.claims-truncated')));
        // Luna's NTL flag holds Progressive's Rates until the agent answers it, like an NTL mention.
        if (result.warnings.some((w) => w.code === 'ai.ntl') && intake.record.claims) intake.record.claims.aiNtl = true;
        intake.notesReview = { done: true, model: usedModel, flagged: result.warnings.length, context: read };
      } catch (e) {
        const msg = e instanceof AssistError ? e.message : 'The claims-box review failed.';
        usage.log({ ...logged, ms: Date.now() - started, ...spentOf(e), error: msg.slice(0, 200) });
        if (state.intake !== intake) return;
        if (failed < 0) intake.warnings.push({ code: 'ai.claims-review-failed', path: 'claims.text', level: 'check', msg: "The AI assistant couldn't review the claims box and Additional Notes. Read them for coverage requests, e.g. NTL or a different limit." });
        intake.notesReview = { failed: true, model: cfg.model };
      }
      await save();
      render();
    } finally {
      if (state.notesAsking === intake) state.notesAsking = null;
      const queued = state.notesRetry === intake;
      if (queued) state.notesRetry = null;
      if ((again || queued) && state.intake === intake) reviewClaimsBox({ retry: true });
    }
  }

  // Driver gender is filled MALE (TNI standard) unless drivers[i].gender is set. Once per intake,
  // with the assistant on, Luna is asked whether each such driver's first name is more often a
  // woman's (reviewDriverNames in src/ai/luna.js: only the first names are sent, nothing else).
  // likely_female becomes an Intake check item with Use Female / Keep Male (applyCheckChoice: the
  // agent's edit). A failure is an info note: the TNI standard stands. What it read (the drivers'
  // first names) must still be the intake's when Luna answers; an edit to a first name afterwards
  // retires its items (info notes, in place) and reads the names again. Logged as counts only.
  function driverNamesContext(record) {
    return JSON.stringify((record.drivers ?? []).map((d) => firstNameOf(d?.first)));
  }

  function supersedeGenderItems(intake) {
    intake.warnings.forEach((w, i) => {
      if (w.code === 'ai.driver-gender') intake.warnings[i] = { code: 'ai.driver-gender-superseded', path: w.path, level: 'info', msg: `Earlier AI assistant item, for a driver name since edited: ${w.msg}` };
    });
  }

  async function reviewDriverGender({ retry = false } = {}) {
    const intake = state.intake;
    if (intake && !partsOf(intake.record).aiReviews) return;
    if (intake?.namesReview?.done && intake.namesReview.context !== driverNamesContext(intake.record)) {
      supersedeGenderItems(intake);
      intake.namesReview = null;
      await save();
      render();
    }
    if (!intake?.record.drivers?.length || intake.namesReview?.done || (intake.namesReview?.failed && !retry)) return;
    if (state.namesAsking === intake) { if (retry) state.namesRetry = intake; return; }
    state.namesAsking = intake;
    let again = false;
    try {
      const cfg = await aiSettings();
      // Its own switch (Check driver names), not Suggest answers: TNI approved it apart (AI-15).
      if (!cfg.names || (!cfg.ready && !cfg.decisionsReady) || state.intake !== intake) return;
      const started = Date.now();
      const read = driverNamesContext(intake.record);
      const origin = usage.currentSession();
      const logged = { type: 'ai_suggest', page: 'DriverNames', model: cfg.model, session: origin?.id ?? null, intakeId: origin?.intakeId ?? null };
      const failed = intake.warnings.findIndex((w) => w.code === 'ai.driver-names-failed');
      try {
        const result = await triageDriverNames(intake.record, cfg, {
          reviewDriverNamesWithDecisions,
          reviewDriverNames,
        });
        if (!result) return;
        const usedModel = result.model ?? cfg.model;
        const replaced = state.intake !== intake;
        const changed = !replaced && driverNamesContext(intake.record) !== read;
        if (result.modelCalls) {
          usage.log({ ...logged, model: usedModel, ms: Date.now() - started, items: result.names, suggested: result.flagged, leave: result.names - result.flagged,
            tokensIn: result.tokensIn, tokensOut: result.tokensOut, modelCalls: result.modelCalls, reasoningTokens: result.reasoningTokens,
            cachedTokens: result.cachedTokens, cacheWriteTokens: result.cacheWriteTokens,
            ...(replaced ? { error: 'Answer discarded: the intake was replaced.' } : changed ? { error: 'Answer discarded: a driver name changed.' } : {}) });
        }
        if (replaced) return;
        if (changed) { again = true; return; }
        if (failed >= 0) intake.warnings[failed] = { code: 'ai.driver-names-reviewed', path: 'drivers', level: 'info', msg: 'The AI assistant checked the drivers\' first names after an earlier failure.' };
        // A driver whose gender the agent set meanwhile keeps it: no item for them.
        intake.warnings.push(...result.warnings.filter((w) => !get(intake.record, w.path)));
        intake.namesReview = { done: true, model: usedModel, flagged: result.flagged, context: read };
      } catch (e) {
        const msg = e instanceof AssistError ? e.message : 'The driver-name check failed.';
        usage.log({ ...logged, ms: Date.now() - started, ...spentOf(e), error: msg.slice(0, 200) });
        if (state.intake !== intake) return;
        if (failed < 0) intake.warnings.push({ code: 'ai.driver-names-failed', path: 'drivers', level: 'info', msg: "The AI assistant couldn't check the drivers' first names. Gender is filled Male (TNI standard) unless you set it under All client details." });
        intake.namesReview = { failed: true, model: cfg.model };
      }
      await save();
      render();
    } finally {
      if (state.namesAsking === intake) state.namesAsking = null;
      const queued = state.namesRetry === intake;
      if (queued) state.namesRetry = null;
      if ((again || queued) && state.intake === intake) reviewDriverGender({ retry: true });
    }
  }

  // Reviews of a loaded intake: the claims box and drivers' first names.
  function reviewIntake(opts) {
    reviewClaimsBox(opts);
    reviewDriverGender(opts);
  }

  // A check card's own buttons (Luna's GL and driver-gender items): set the field as the agent's
  // edit, then mark the item checked. Only these fields and values: the item is stored data.
  /** @type {[RegExp, (boolean | string)[]][]} */
  const CHOICE_FIELDS = [[/^coverage\.hasGl$/, [true]], [/^drivers\[\d+\]\.gender$/, ['FEMALE', 'MALE']]];
  async function applyCheckChoice(i, choice) {
    const w = state.intake?.warnings[i];
    if (!w || !w.choices?.some((c) => c.label === choice.label && c.path === choice.path && c.value === choice.value)) return;
    if (choice.path !== undefined) {
      const allowed = choice.path === w.path && CHOICE_FIELDS.some(([re, values]) => re.test(choice.path) && values.includes(choice.value));
      if (!allowed) return;
      if (get(state.intake.record, choice.path) !== choice.value) {
        // Changed before anything awaits, like an edit in All client details.
        const editing = agentEdit(choice.path, choice.value, typeof choice.value === 'boolean' ? 'bool' : 'text');
        renderSections();
        await editing;
      }
    }
    // Logged as the edit (intake_edit, no value) and the check (warning_checked).
    await toggleDone(i, true);
  }

  return { reviewClaimsBox, reviewDriverGender, reviewIntake, applyCheckChoice };
}
