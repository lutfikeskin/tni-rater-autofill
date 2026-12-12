// @ts-check
// Panel initialization and the session hold that guards incomplete resets.
import { onPlanEdits, onPlanRuleError } from './plan-for.js';
import { panelStore } from './state-store.js';
import { state } from './core/state.js';
import { logCrash, persistFailed } from './core/recovery.js';
import { store, STORAGE_SAID } from './core/storage.js';

// A fill starting and ending, noted for the developer recording timeline, with what went in (`what`:
// state.fillingKind as it began), so the agent's pick from a row or an AI answer applied doesn't read
// as a fill there (audit 2026-11-07, FLOW-15). Its end says what it began as.
// Routed through panelStore subscription so state.filling updates remain reactive on the store.
let fillingPrevious = !!panelStore.getState().filling;
let fillingWhat = null;
panelStore.subscribe((stateNow) => {
  const on = !!stateNow.filling;
  if (on !== fillingPrevious) {
    if (on) fillingWhat = stateNow.fillingKind ?? 'fill';
    const rec = stateNow.recording ?? state.recording;
    if (rec && !rec.stopping) {
      const t = Date.now();
      if (on) rec.fills.push({ start: t, end: null, what: fillingWhat });
      else if (rec.fills.at(-1)) rec.fills.at(-1).end = t;
      // A fill's end also says which run it was (the usage log's fill_run and fill_field carry the
      // same `run`), how it was asked (`how`: 'agent' for Fill this page, 'page' as a page opened,
      // 'follow-up', 'looks-right', 'continue') and its page (REC-01): its start can't, as the run is
      // named after state.filling is set.
      const f = !on ? stateNow.fillingFor ?? state.fillingFor : null;
      const which = f?.run ? { run: f.run, how: f.how ?? null, page: f.page ?? null } : {};
      rec.store.add([{ kind: 'fill', t, frame: 0, on, what: fillingWhat, ...which }]);
    }
    fillingPrevious = on;
  }
});

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
/**
 * A filling switch: what Settings says (state.switches), else its box (the test harnesses' vm has
 * only boxes), else its default as Settings draws it: Replace answers off, every other one on.
 * @param {keyof import('../../types.js').PanelSwitches} name
 * @param {string} domId
 * @returns {boolean}
 */
function switchOn(name, domId) {
  if (typeof state.switches?.[name] === 'boolean') return state.switches[name];
  const box = /** @type {HTMLInputElement | null} */ ($(domId));
  if (typeof box?.checked === 'boolean') return box.checked;
  return name !== 'overwrite';
}

onPlanRuleError((error, at) => logCrash(error, 'plan', at));
// A plan for the intake on screen marks the answers that read the agent's corrections (planFor).
onPlanEdits((record) => (state.intake?.record === record ? [...(state.intake.agentEdited ?? []), ...(state.intake.agentDerived ?? [])] : []));
globalThis.addEventListener?.('error', (e) => logCrash(e.error ?? e.message));
globalThis.addEventListener?.('unhandledrejection', (e) => logCrash(e.reason));

// The intakes whose New quote may have removed some of the last quote's records and not all
// (newQuote): the quote on screen lost them, so no fill runs for that intake, after a Clear, another
// intake or the panel opening again too, until a New quote for it finishes (the maintainer,
// 2026-11-07). Kept in chrome.storage.session (`store`), one key per intake (`fillsHeld:<intake>`),
// so two panels holding different intakes never write over each other's hold, and in this panel's
// memory. New quote holds its intake before it removes anything and doesn't start if that can't be
// saved, so a hold is never only in memory; it lets go once the records are gone. A hold that can't
// be read holds its intake (fail closed) (CodeRabbit on PR #395).
const FILLS_HELD_PREFIX = 'fillsHeld:';
const FILLS_HELD_NOTE = 'The new quote didn’t start: this computer couldn’t let go of the last quote’s records. Nothing fills until it does: press New quote again.';
const heldIntakes = new Set();
const heldKey = (intakeId) => `${FILLS_HELD_PREFIX}${intakeId}`;
// Held, saved: true; false when it couldn't be saved (said, and logged).
async function holdFills(intakeId) {
  if (!intakeId) return true;
  heldIntakes.add(intakeId);
  try {
    await store.set(heldKey(intakeId), true);
    return true;
  } catch (err) {
    persistFailed('keep that this quote waits for New quote', err);
    return false;
  }
}
async function releaseFills(intakeId) {
  if (!intakeId) return;
  heldIntakes.delete(intakeId);
  try {
    await store.remove(heldKey(intakeId));
  } catch (err) {
    persistFailed('forget that this quote waited for New quote', err);
  }
}
async function fillsHeld(intakeId) {
  if (!intakeId) return false;
  if (heldIntakes.has(intakeId)) return true;
  try {
    return (await store.get(heldKey(intakeId))) === true;
  } catch (err) {
    logCrash(err);
    return true;
  }
}
// A Clear's or New quote's catch: a failure persistFailed already said goes no further; any other
// is thrown again (a crash, logged as one).
function storageSaid(err) {
  if (err?.name !== STORAGE_SAID) throw err;
}

export { $, storageSaid, FILLS_HELD_NOTE, fillsHeld, holdFills, releaseFills, switchOn };
export { forgetKeptReports, keepReport, restoreReports } from './core/completion.js';
export { framesReady, noteFrameTimeout, whenFrameLate } from './core/frames.js';
export { forgetJournals, keepJournal, restoreJournal } from './core/journal.js';
export { aiActionCurrent, aiCurrentAnswerPresent, retireAiOrigins, settleRejectedAi } from './core/origins.js';
export { aiCacheSignature, aiDecisionBlocks, aiRetiredSignatures, aiSafeText, aiSettledOnPage, discardAiSuggestions, persistAiPending, restoreAiPending } from './core/pending.js';
export { logCrash, migrateStoredData } from './core/recovery.js';
export { aiAnswerOrigin, aiItemFingerprint, aiLiveFieldHash, aiOriginRecord, aiQuestionHash, aiSnapshotFieldMatches, snapshotFingerprint, snapshotHashMatches, snapshotsEqual } from './core/snapshots.js';
export { traced, state } from './core/state.js';
export { aiFingerprint, clearAgentKeys, doneRestored, memory, persistAgentKeys, persistDoneActions, persistGuardedEdits, persistUnitForms, pruneAgentRecords, restoreAgentKeys, restoreDoneActions, store, testIntakes, clearKeptWork, forgetKeptWork, keptWorkCleared, keptWorkLocal } from './core/storage.js';
