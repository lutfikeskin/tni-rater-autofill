// Apply a completed fill to the session of the tab that requested it.
import { fillAddress } from '../../../src/shared/fill-address.js';
import { knownStep } from '../../../src/usage.js';
import { stateCode } from '../../../src/quote-state.js';
import { isStandard } from '../../../src/resolution.js';
import { switchOn } from '../core/controls.js';
import { state } from '../core/state.js';
import { persistAgentKeys, persistDoneActions, persistUnitForms } from '../core/storage.js';
import { save } from '../intake/save.js';
import { pageOf } from '../usage/watch.js';
import { pendingAi } from '../assistant/pending.js';
import { editScope, formScoped, pageEditScope, tabStep, unitScope } from '../scope.js';
import { fillCurrent } from '../fill-checks.js';
import { finishLeftOk, itemsLeft, quoteFinished } from '../report-model.js';
import { isOwnDefault } from '../agent-defaults/store.js';
import { tabMaps, noteChangedAfterDone } from './sessions.js';
import { noteQuoteDone } from './sound.js';
import { retireStaleFills } from './changes.js';
/** @import { CarrierConfig, FillReport } from '../../../types.js' */

/**
 * @param {{
 *   scheduleAutoFill: ReturnType<typeof import('./queue.js').fillQueue>['scheduleAutoFill'],
 *   noteQuoteState: ReturnType<typeof import('./site.js').quoteSite>['noteQuoteState'],
 * }} actions
 */
export function fillResults({ scheduleAutoFill, noteQuoteState }) {
  // Bookkeeping of a fill's results, for the tab, carrier and page the fill was about (fillContext;
  // `scope`: the page's edit scope as the fill saw it, `editScope`, except where one address holds
  // every step and form (formScoped); `active`: the vehicle, driver and trailer its plan was for;
  // `auto`: an automatic fill's), never the tab in front now.
  /**
   * @param {FillReport[]} frames
   * @param {{ tabId?: number, tabUrl?: string, carrier?: CarrierConfig, page?: string, scope?: string, active?: object, intake?: any, revision?: number, auto?: boolean | string }} [options]
   */
  function rememberFill(frames, { tabId = state.tab?.id, carrier = state.tab?.carrier, page = pageOf(state.tab?.url), scope = editScope(page, carrier), active = state.active,
    intake = state.intake, revision = state.intakeRevision, auto = false, tabUrl = state.tab?.url } = {}) {
    const retryHere = () => fillCurrent({ tabId, intake, revision }) && pageOf(state.tab?.url) === page
      && fillAddress(state.tab?.url) === fillAddress(tabUrl);
    const maps = tabMaps(tabId);
    if (state.intake && !state.intake.ntlAdded && frames.some((f) => (f.actions ?? []).some((a) => a.id === 'addNtl'))) {
      state.intake.ntlAdded = true;
      save();
    }
    // The intake unit the form named (pagekit unitNamed), for the mark once its list comes back.
    const named = frames.find((f) => f.unitNamed)?.unitNamed;
    maps.unitNamed = named ? { ...named, page } : null;
    const unitOk = (u) => ['vehicles', 'drivers', 'trailers'].includes(u?.list) && typeof u.id === 'string' && u.id;
    // Where one address holds every step and unit form (formScoped: GEICO): the form the page shows
    // now, held (pagekit unitHeld, the one the agent has to look at) or else filled (unitForm), with
    // the step it is on. The agent's edits there are scoped by it (editScope). A unit step that shows
    // none (its form closed, or the owner check) is noted with no form; any other step leaves it as
    // it was, and so does a fill that read nothing (the page never settled, Stop): the form may still
    // be there.
    const scoped = formScoped(carrier);
    const step = scoped ? knownStep(carrier, frames.find((f) => f.stepKey)?.stepKey) : undefined;
    if (scoped) {
      const held = frames.findLast((f) => unitOk(f.unitHeld));
      const frame = held ?? frames.findLast((f) => unitOk(f.unitForm));
      if (frame) {
        const { list, id } = held ? frame.unitHeld : frame.unitForm;
        maps.unitShown = { step: knownStep(carrier, frame.stepKey), list, id, held: !!held };
      } else if (step && (carrier.vehicleSteps?.includes(step) || carrier.driverSteps?.includes(step)) && frames.some((f) => f.fields > 0)) maps.unitShown = { step, list: null, id: null, held: false };
    }
    // The agent's edits during the fill. Where every step and form shares the address, under the
    // step the fill read and the form it ended on (just noted), not the scope it began with: the
    // agent may have moved on meanwhile. A step the kit couldn't read: the page's, left alone by
    // every fill.
    const editedIn = scoped ? editScope(page, carrier, step ?? null, { active, shown: maps.unitShown }) : scope;
    const keys = maps.agentKeys.get(editedIn) ?? new Set();
    for (const key of frames.flatMap((f) => f.protectedKeys ?? [])) keys.add(key);
    maps.agentKeys.set(editedIn, keys);
    persistAgentKeys(tabId, maps.agentKeys);
    // Any trusted rater-page edit caught during the fill (protectedKeys) suppresses automatic
    // Continue on this step/page only, so the agent continues manually.
    const editedFrames = frames.filter((f) => f.protectedKeys?.length);
    if (editedFrames.length) {
      maps.agentPageEdits ??= new Set();
      const fallbackStep = tabStep(carrier, tabId);
      if (!carrier?.layoutSteps && scope) maps.agentPageEdits.add(scope);
      for (const f of editedFrames) {
        const frameStep = carrier?.layoutSteps ? knownStep(carrier, f.stepKey) : undefined;
        const editAt = pageEditScope(page, carrier, frameStep ?? fallbackStep, { active, shown: maps.unitShown });
        if (editAt) maps.agentPageEdits.add(editAt);
        if (scoped && unitOk(f.unitForm)) {
          maps.agentPageEdits.add(`${page}|f:${f.unitForm.id}`);
          maps.agentPageEdits.add(unitScope(page, f.unitForm.list, active?.[f.unitForm.list] ?? 0));
        }
        if (scoped && unitOk(f.unitHeld)) maps.agentPageEdits.add(`${page}|f:${f.unitHeld.id}`);
      }
    }
    // A step the kit couldn't read (pagekit stepUnread: GEICO's progress bar and title disagree for a
    // moment right after Next) pauses nothing: an automatic fill there is tried once more shortly,
    // and not again until a fill reads a step. A fill the agent asked for isn't retried.
    if (frames.some((f) => f.halted && !f.stepUnread)) {
      maps.autoPaused = true;
      if (maps === state) {
        state.autoPending = false;
        clearTimeout(state.autoTimer);
        state.autoDrawn = null;
      }
    }
    if (frames.some((f) => f.fields > 0 && knownStep(carrier, f.stepKey))) maps.unreadRetried = false;
    else if (auto && !maps.unreadRetried && frames.some((f) => f.halted && f.stepUnread)) {
      maps.unreadRetried = true;
      setTimeout(() => {
        if (retryHere() && state.unreadRetried) scheduleAutoFill(page);
      }, 1500);
    }
    // A page the fill found still drawing (pagekit notDrawn: no question yet where the plan has
    // some, W43-42: Progressive's Business Owner Info, 0 fields, "No questions found", then a
    // 29-second fill), or done with no Continue to click yet (advanceDue, W43-40: a list page still
    // loading as the fill ended), is filled once more in a moment, once per page and step. Its
    // report says nothing until then (`retrying`, renderReport). Not a page the top frame has judged:
    // Continue held for the agent's check, with a frame that found none of the page's questions
    // (Progressive's hidden frame; live recording, 2026-10-24: a fill again after every held fill).
    const where = `${page}|${knownStep(carrier, frames.find((f) => f.stepKey)?.stepKey) ?? ''}`;
    const due = !frames.some((f) => f.halted || f.advanced || f.held) && frames.some((f) => f.notDrawn || f.advanceDue);
    let retrying = false;
    if (due && maps.triedAgain !== where && switchOn('autoFollowUps', 'auto-followups') && !maps.autoPaused) {
      maps.triedAgain = where;
      retrying = true;
      setTimeout(() => {
        if (retryHere()) scheduleAutoFill(page);
      }, 1500);
    } else if (!due) maps.triedAgain = null;
    const finish = carrier?.finishedBy;
    const finishStep = knownStep(carrier, frames.find((f) => f.stepKey)?.stepKey);
    const finishedBefore = !!finish && maps.doneActions.has(finish) && !maps.doneActions.has(`${finish}:changed`);
    for (const id of frames.flatMap((f) => f.invalidatedActions ?? [])) maps.doneActions.delete(id);
    for (const a of frames.flatMap((f) => f.actions ?? [])) { maps.doneActions.add(a.id); maps.doneActions.delete(`${a.id}:changed`); }
    const finishClicks = finish ? frames.flatMap((f) => f.actions ?? []).filter((a) => a.id === finish) : [];
    // The quote's finishing action clicked by this fill (GEICO's Print Quote Proposal, Progressive's
    // Print, Email, Fax), not done before, or changed or re-armed since (`:changed`, or this fill's own
    // answer on the step: pagekit invalidatedActions, Progressive's Rates), and the fill's report the
    // quote done as This page says it (quoteFinished: nothing left for the agent, not stopped short,
    // no AI pick pending): the chime (noteQuoteDone). The tab's done actions say it, so New quote, Clear
    // and a panel opened again follow (the review of PR #171).
    if (finishClicks.some((a) => !a.alreadyShown) && (!finishedBefore || frames.some((f) => f.invalidatedActions?.includes(finish)))) {
      const report = { fields: frames.reduce((n, f) => n + (f.fields ?? 0), 0), left: itemsLeft(frames).length,
        waiting: frames.reduce((n, f) => n + (f.blocked?.length ?? 0), 0), halted: frames.some((f) => !!f.halted) };
      if (quoteFinished(carrier, report, page, finishStep, maps.doneActions) && !pendingAi(tabId, page).length) noteQuoteDone();
    }
    // A rater whose quote ends at a step (`finishedAt`, AmWINS's declaration): the first fill there that
    // leaves the agent nothing but its own items (the declaration, then Submit) is the quote done, kept
    // with the tab's done actions (so once a quote: New quote and Clear empty them), with the chime.
    const at = carrier?.finishedAt;
    if (at && !maps.doneActions.has(at.id)) {
      const left = itemsLeft(frames);
      const report = { fields: frames.reduce((n, f) => n + (f.fields ?? 0), 0), left: left.length, otherLeft: left.filter((x) => !finishLeftOk(carrier, x)).length,
        waiting: frames.reduce((n, f) => n + (f.blocked?.length ?? 0), 0), halted: frames.some((f) => !!f.halted) };
      if (quoteFinished(carrier, report, page, finishStep, maps.doneActions) && !pendingAi(tabId, page).length) {
        maps.doneActions.add(at.id);
        noteQuoteDone();
      }
    }
    // An answer this fill put in on the quote's finishing step, or an edit of the agent's it kept, after
    // the finishing action was clicked, and that action not clicked again: the printed proposal is no
    // longer the quote on the page (noteChangedAfterDone; GEICO's Recalculate and Print are clicked once).
    if (finish && !finishClicks.length && frames.some((f) => (f.filled ?? []).some((x) => !x.otherStep) || f.protectedKeys?.length)) {
      noteChangedAfterDone(carrier, page, finishStep, tabId);
    }
    persistDoneActions(tabId, maps.doneActions);
    // The unit form this fill answered (pagekit unitForm: its marker's element name, new with every
    // form GEICO draws) is now that vehicle's, driver's or trailer's: a follow-up fill never types
    // this unit's answers into the next unit's form, drawn at the same address (survey 2026-10-20).
    // The agent's edits filed under the form itself (made while it was held, changeScopes) become the
    // unit's too: GEICO draws a new form, a new marker, when the agent opens a saved vehicle again.
    const forms = frames.map((f) => f.unitForm).filter(unitOk);
    if (forms.length) {
      maps.unitForms ??= { vehicles: {}, drivers: {}, trailers: {} };
      let copied = false;
      for (const { list, id } of forms) {
        const index = active?.[list] ?? 0;
        (maps.unitForms[list] ??= {})[id] = index;
        const own = scoped ? maps.agentKeys.get(`${page}|f:${id}`) : null;
        if (scoped && maps.agentPageEdits?.has(`${page}|f:${id}`)) maps.agentPageEdits.add(unitScope(page, list, index));
        if (!own?.size) continue;
        const unit = unitScope(page, list, index);
        const keys = maps.agentKeys.get(unit) ?? new Set();
        for (const key of own) keys.add(key);
        maps.agentKeys.set(unit, keys);
        copied = true;
      }
      persistUnitForms(tabId, maps.unitForms);
      if (copied) persistAgentKeys(tabId, maps.agentKeys);
    }
    // With where it was filled (`page`, `step`, `label`, `carrier`: the carrier's name), so an intake
    // correction made after it is traced to it (noteStaleFills).
    for (const f of frames) for (const x of f.filled ?? []) maps.filled.set(x.key, { path: x.path, shown: x.shown, standard: isStandard(x, 'filled'), own: isOwnDefault(x, 'filled'),
      page: page ?? null, step: knownStep(carrier, f.stepKey) ?? null, label: x.label || x.name || null, carrier: carrier?.name ?? null });
    retireStaleFills(tabId, page, frames.flatMap((f) => (f.filled ?? []).map((x) => ({ path: x.path, step: knownStep(carrier, f.stepKey) ?? null }))));
    // The quote's state this fill picked (AmWINS' risk state): the recorder is paused while filling.
    const quoteKey = carrier?.quoteState?.key;
    const pickedState = quoteKey && frames.flatMap((f) => f.filled).find((x) => x.key === quoteKey);
    if (pickedState) noteQuoteState(tabId, carrier.id, stateCode(pickedState.shown));
    for (const [key, label] of frames.flatMap((f) => f.labels ?? [])) if (label) maps.labels.set(key, label);
    // Kept from every fill: a searched combo's list differs from one fill to the next.
    for (const [key, options] of frames.flatMap((f) => f.choices ?? [])) {
      const seen = maps.choices.get(key) ?? new Set();
      for (const o of options) seen.add(o);
      maps.choices.set(key, seen);
    }
    return retrying;
  }

  return rememberFill;
}
