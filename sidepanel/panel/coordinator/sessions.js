// Route bookkeeping to the quote tab, including tabs that lost focus.
import { firstUnits, state } from '../core/state.js';
import { persistDoneActions } from '../core/storage.js';
import { finishingAction } from '../report-model.js';

// The maps of the tab a fill was about: the panel's own while that tab is in front, else the
// session kept for it (refreshTab), made when there is none, so the bookkeeping of a fill whose
// results come back after the agent moved to another tab never lands on that other tab (audit
// 2026-10-08, finding 5).
function tabMaps(tabId) {
  if (!Number.isInteger(tabId) || state.tab?.id === tabId) return state;
  let saved = state.tabSessions.get(tabId);
  if (!saved) {
    saved = { filled: new Map(), labels: new Map(), choices: new Map(), autoPages: new Set(), autoPaused: false, unreadRetried: false, triedAgain: null,
      agentKeys: new Map(), agentPageEdits: new Set(), doneActions: new Set(), unitForms: { vehicles: {}, drivers: {}, trailers: {} }, unitShown: null, visitedPages: new Set(), doneSteps: new Set(), advanceRetried: new Set(), assistPage: null, unitNamed: null, active: firstUnits() };
    state.tabSessions.set(tabId, saved);
  }
  return saved;
}

// The page changed on the finishing step after the action was clicked (a limit on GEICO's Quote &
// Coverages after Print Quote Proposal; its Recalculate is clicked once a quote, so no fill re-rates or
// re-prints): the printed proposal is no longer the quote on the page, so it isn't "Quote done" (the
// review of PR #170). By the agent on the page (the recorder's field_changes), from the panel (their
// pick, an AI pick: the recorder is paused then), or by a fill that put an answer in or kept the
// agent's edit made during it without clicking the action (rememberFill). Marked with the tab's done
// actions (`<id>:changed`, kept with them); the action clicked again, by a fill or by the agent
// (agentHelperDone), lifts it. True when newly marked.
function noteChangedAfterDone(carrier, page, step, tabId = state.tab?.id) {
  const id = finishingAction(carrier, page, step);
  if (!id) return false;
  const { doneActions } = tabMaps(tabId);
  if (!doneActions?.has(id) || doneActions.has(`${id}:changed`)) return false;
  doneActions.add(`${id}:changed`);
  persistDoneActions(tabId, doneActions);
  return true;
}

export { tabMaps, noteChangedAfterDone };
