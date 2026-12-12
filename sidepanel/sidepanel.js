// Start the side panel, restore the session and report rendering errors.
import * as usage from './usage-log.js';
import { inExtension, popped } from './panel/env.js';
import { $, FILLS_HELD_NOTE, fillsHeld, logCrash, migrateStoredData, restoreAiPending, state, store, forgetKeptWork, keptWorkCleared } from './panel/core.js';
import { logProfile, logSettings, save } from './panel/intake.js';
import { firstView, render } from './panel/record.js';
import { learnTabUrls, refreshTab } from './panel/tab.js';
import { holdLayouts, renderSteps } from './panel/coordinator.js';
import { resumeHeldFill } from './panel/fill.js';
import { renderAiSettings, reviewIntake } from './panel/assistant.js';
import { renderUsage, uploadNow } from './panel/usage-panel.js';
import { announceCopy, keepPlace } from './panel/window.js';
import { mountLive } from './panel/live-view.jsx';
import { onViewCrash } from './panel/panel-root.jsx';
import { answerDefaults, loadDefaults, onDefaultsAnswer } from './panel/agent-defaults/store.js';
import { restoreQuoteOwners } from './panel/quote-owner.js';
import { showWhatsNew } from './panel/whats-new.js';
import { showUpdateReady } from './panel/update-ready.js';
import { flushSync } from 'react-dom';
import { wire } from './panel/wire.js';

// A part of the panel that throws while drawing shows its own card (panel-root.jsx); the crash is
// logged like any other the panel didn't catch, named by the part.
onViewCrash((error, part) => {
  const err = error instanceof Error ? error : new Error(String(error));
  const named = new Error(`view ${part}: ${err.message}`);
  if (err.stack) named.stack = err.stack;
  logCrash(named);
});

async function init() {
  // Stored data in this build's shape before anything reads it (migrateStoredData).
  await migrateStoredData();
  wire();
  // Whose quote each tab is, as an earlier panel kept it (quote-owner.js), before the intake is
  // read (nothing binds a tab without one) and any tab is followed.
  await restoreQuoteOwners();
  mountLive($('live-root'), $('view'));
  if (inExtension && popped) keepPlace();
  // An intake saved by an earlier panel: while the panel was closed the tabs may have moved to
  // another client's quote, so their layouts wait as after loading one (holdLayouts).
  holdLayouts();
  state.intake = (await store.get('intake')) ?? null;
  if (state.intake) state.view = firstView(state.intake);
  await restoreHold();
  state.active = (await store.get('active')) ?? state.active;
  // The selection saved for that tab, kept should the panel reach another tab first.
  state.savedActive = state.active;
  state.activeTab = (await store.get('activeTab')) ?? null;
  usage.restoreSession((await store.get('session')) ?? null);
  const views = await store.get('views');
  if (views?.session && views.session === usage.currentSession()?.id) state.viewTabs = new Map(views.tabs);
  // With the panel in its own window, the newest copy is the one that stays (onPanelMessage); said
  // once its intake is known, for the copy giving way to hand over to (takeOver).
  announceCopy();
  await restoreAiPending();
  // Corrections and checks kept past their day (src/kept-work.js, FLOW-17) go as the panel opens,
  // and a Clear that failed is tried again.
  forgetKeptWork();
  keptWorkCleared();
  const saved = await usage.settings();
  // The Filling switches as saved, in their boxes before anything reads them (settings-view.jsx).
  flushSync(() => {
    state.switches = { ...state.switches, autoFollowUps: saved.autoFollowUps ?? true, autoPages: saved.autoPages ?? true, autoAdvance: saved.autoAdvance ?? true,
      checkBeforeContinue: saved.checkBeforeContinue ?? true, finishSound: saved.finishSound ?? true, turnSound: saved.turnSound ?? true };
  });
  // agent defaults: the stored profiles and this quote's answer, before the settings are logged; the
  // agent's answer is logged and the page's dock and cards follow it.
  await loadDefaults();
  onDefaultsAnswer(async (choice) => { await answerDefaults(choice); logSettings('changed', 'defaults'); renderSteps(); resumeHeldFill(); });
  // The panel opened on a saved intake: the settings in force for the rest of its quote.
  if (state.intake && usage.currentSession()) logSettings('opened');
  // A correction's profile the panel closed before logging (or an intake loaded by an earlier version).
  if (logProfile()) save();
  uploadNow();
  render();
  renderUsage();
  renderAiSettings();
  reviewIntake();
  showWhatsNew();
  showUpdateReady();
  await refreshTab();
  // Where the tabs the board of the client's raters may list are now (a panel opened again with them open).
  await learnTabUrls().catch(() => {});
}

// The panel opened again: an intake whose New quote failed still holds its fills (fillsHeld, also
// when the list can't be read), said again.
async function restoreHold() {
  state.newQuoteFailed = await fillsHeld(state.intake?.intakeId);
  if (state.newQuoteFailed) state.clientNote = FILLS_HELD_NOTE;
}

init();
