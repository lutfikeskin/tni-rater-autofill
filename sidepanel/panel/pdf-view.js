// Confirm file actions and manage the reset that protects a quote change.
/** @import { IntakeChanges } from './pdf/session.js' */
import { flushSync } from 'react-dom';
import * as usage from '../usage-log.js';
import { inExtension } from './env.js';
import { $, clearAgentKeys, FILLS_HELD_NOTE, holdFills, persistAiPending, releaseFills, state, store, clearKeptWork, forgetJournals } from './core.js';
import { loadFile as defaultLoadFile } from './intake.js';
import { logProfile, profileTimer } from './intake/profile.js';
import { render } from './record.js';
import { flushPendingTextChanges } from './usage.js';
import { cancelLayouts, holdLayouts, renderSite, stopFillFirst } from './coordinator.js';
import { dropReports } from './coordinator/reports.js';
import { resetViews } from './coordinator/views.js';
import { runKit } from './fill/kit.js';
import { stopRecording } from './dev-recording.js';
import { refreshDefaults } from './agent-defaults/store.js';
import { forgetPdf, intakePdfBytes } from './pdf/session.js';
import { clientNote } from './pdf/messages.js';

// The file tools ask before the agent's work would go: `what` 'replace', 'clear' or 'new-quote',
// under the client's name; `from`, the button that asked, gets focus back on Cancel.
function askFile(what, text, yes, from = what === 'replace' ? 'replace' : what === 'clear' ? 'clear-client' : 'new-quote') {
  state.fileConfirm = what;
  state.fileConfirmFrom = from;
  state.fileQuestion = { text, yes };
  flushSync(render);
  $('file-confirm-no').focus();
}

// A caller may override the reload, but a standalone panel always has the intake loader.
/** @typedef {(file: File, options: { reset: true }) => Promise<void>} ReloadIntake */
/** @type {ReloadIntake} */
let loadFile = defaultLoadFile;

/** @param {ReloadIntake} reload */
export function onQuoteReload(reload) {
  loadFile = typeof reload === 'function' ? reload : defaultLoadFile;
}

// New quote with this intake (the restart button by the client's name): the agent quotes the same
// client on another carrier, or again on this one, and this quote's work must not carry over to it
// (a report "from the fill at 10:12" on a page the new quote reaches in the same tab, a vehicle taken
// as already added, the page's marks), while the intake, their corrections and their checks stay
// (the maintainer, 2026-10-23). The kept PDF is loaded again as the same file: loadFile keeps the
// agent's work on the same intake and starts everything else over, after the page's marks and this
// intake's per-tab records (edits on the page, helpers clicked, unit forms) are let go: the panel's own
// first, then the stored ones, so nothing saving the panel's meanwhile (an edit on the page, a unit
// arrival) writes the old quote's back (the review of PR #170). No fill starts while it is under way
// (`resetting`: fillPage, autoFill).
/** @returns {Promise<void>} */
async function newQuote() {
  const intake = state.intake;
  if (!intake || state.resetting) return;
  if (state.filling) { clientNote('Wait for the answers going in to finish, then start the new quote.'); return; }
  const scope = usage.currentSession()?.intakeId;
  // Clear or a validated replacement can interrupt the PDF read and page cleanup.
  // Once records start going, those changes wait for this reset's writes.
  /** @type {IntakeChanges} */
  const changes = state;
  /** @type {() => void} */
  let interrupt;
  /** @type {() => void} */
  let finish;
  /** @type {Promise<void>} */
  const interrupted = new Promise((resolve) => { interrupt = resolve; });
  /** @type {Promise<void>} */
  const done = new Promise((resolve) => { finish = resolve; });
  changes.interruptNewQuote = () => { interrupt(); return done; };
  state.resetDepth = (state.resetDepth ?? 0) + 1;
  state.resetting = true;
  const current = () => state.resetDepth === 1 && state.intake === intake && usage.currentSession()?.intakeId === scope;
  try {
    flushPendingTextChanges();
    const bytes = await Promise.race([intakePdfBytes(), interrupted]);
    if (!current()) return;
    if (!bytes) { clientNote('The PDF isn’t kept here: load it again with Change file to start a new quote.'); return; }
    const file = new File([bytes], intake.fileName || 'intake.pdf', { type: 'application/pdf' });
    // Held first (holdFills): should the records go only in part, or the panel close meanwhile, this
    // intake fills nothing until a New quote for it finishes. Not saved: nothing is let go, and the
    // quote on screen keeps its records (CodeRabbit on PR #395).
    if (!(await holdFills(scope))) {
      clientNote('The new quote didn’t start: this computer couldn’t save that it was starting. Nothing was changed: try New quote again.');
      render();
      return;
    }
    if (current() && inExtension && state.tab?.carrier) {
      // Marks are best effort. A blocked frame must neither hold this intake
      // forever nor clear a later quote's marks when its script finally runs.
      const wait = 4000;
      const { id, carrier, url } = state.tab;
      const started = Date.now();
      const canClear = () => current() && state.tab?.id === id && state.tab.url === url && Date.now() < started + wait;
      const clear = runKit(id, carrier,
        (/** @type {number} */ before, /** @type {number} */ until) =>
          Date.now() < until ? globalThis.__raterKit?.clear?.(before) : 0,
        [started, started + wait], undefined, canClear).catch(() => {});
      const timer = typeof setTimeout === 'function' ? setTimeout(interrupt, wait) : null;
      try { await Promise.race([clear, interrupted]); }
      finally { if (timer != null) clearTimeout(timer); }
    }
    if (!current()) {
      // No records went. Preserve a pre-existing hold from a failed restart.
      if (!state.newQuoteFailed) await releaseFills(scope);
      return;
    }
    state.tabSessions.clear();
    state.staleFills = [];
    state.cards = { ...state.cards, stale: null };
    state.agentKeys = new Map();
    state.agentPageEdits = new Set();
    state.doneActions = new Set();
    state.unitForms = { vehicles: {}, drivers: {}, trailers: {} };
    try {
      await clearAgentKeys(scope);
    } catch (err) {
      // The records couldn't all be removed: no new quote is loaded, and the quote on screen has
      // lost the panel's records of it (edits on the page, helpers clicked, unit forms), some of the
      // stored ones too. No fill runs for this intake, by itself or asked, until a New quote for it
      // finishes, so none refills a changed answer or adds a vehicle again (CodeRabbit on PR #395):
      // held before anything went (holdFills above), so a Clear, another intake or the panel opening
      // again doesn't lift it.
      state.newQuoteFailed = true;
      clientNote(FILLS_HELD_NOTE);
      render();
      throw err;
    }
    await releaseFills(scope);
    if (!current()) return;
    intake.ntlAdded = false;
    await loadFile(file, { reset: true });
  } finally {
    delete changes.interruptNewQuote;
    state.resetDepth -= 1;
    state.resetting = state.resetDepth > 0;
    finish();
    if (!state.resetting) refreshDefaults();
  }
}

/** @returns {Promise<void>} */
async function clearClient() {
  const scope = usage.currentSession()?.intakeId;
  // Hold fills across every overlapping change until this client is gone.
  state.resetDepth = (state.resetDepth ?? 0) + 1;
  state.resetting = true;
  try {
    const interrupt = /** @type {IntakeChanges} */ (state).interruptNewQuote;
    if (interrupt) await interrupt();
    await stopFillFirst();
    flushPendingTextChanges();
    if (state.recording) await stopRecording('The client was cleared, so the recording stopped.');
    // Include any tick during stopRecording.
    flushPendingTextChanges();
    if (profileTimer) logProfile();
    usage.log({ type: 'intake_closed', reason: 'cleared' });
    cancelLayouts();
    holdLayouts();
    resetViews();
    state.intake = null;
    state.tabSessions?.clear?.();
    state.agentPageEdits = new Set();
    state.fileConfirm = null;
    state.view = 'check';
    state.filter = 'all';
    state.aiDocks = new Map();
    state.pastKey = null;
    state.detailsOpen = false;
    state.summary = null;
    dropReports();
    clientNote(null);
    flushPendingTextChanges();
    usage.restoreSession(null);
    await store.remove('intake');
    await store.remove('session');
    await forgetPdf();
    await persistAiPending();
    // The client is gone from the panel even when its records couldn't be removed: that failure is
    // said (persistFailed's card) and still fails the Clear.
    try {
      await clearAgentKeys(scope);
    } finally {
      // What its quote tabs' fills went through (FLOW-06), each tab's quote state aside.
      await forgetJournals();
      // Its corrections and checks kept on this computer (FLOW-17) go too. One the storage refused is
      // said, on the screen Clear leaves, and tried again before any kept work is read back.
      const cleared = await clearKeptWork();
      if (cleared !== 'cleared') {
        state.loadError = { title: 'Not cleared from this computer', text: cleared === 'unsure'
          ? "Clear couldn't delete this client's corrections and checks kept on this computer. Loaded again within a day, this PDF may bring them back."
          : "Clear couldn't delete this client's corrections and checks kept on this computer. They aren't brought back, and are deleted as the panel opens or the next PDF loads." };
        $('load-error').hidden = false;
      }
      // agent defaults: no client, no question.
      refreshDefaults();
      // Note: state.tab.carrier stays whatever the cleared intake's product resolved until the next
      // tab event (harmless with one product; call refreshTab() here once a second product shares a host).
      render();
      renderSite();
    }
  } finally {
    state.resetDepth -= 1;
    state.resetting = state.resetDepth > 0;
  }
}

export { askFile, clearClient, clientNote, newQuote };
export { workSaid } from './pdf/messages.js';
export { keepPdf, openPdfInTab, pdfAvailable, pdfPageSaid } from './pdf/session.js';

// Zoom steps, relative to the page fitting the panel's width. The whole PDF opens at PDF_OPEN_ZOOM,
// the page fitting the width, so the agent sees where everything is and zooms (the buttons or scroll
// wheel) or pans with left-click drag (pdfPan); an item marked on it opens at PDF_FOCUS_ZOOM, where the
// form's text is readable at the panel's width (it opened at 200% before, and at a side panel's
// width the agent had to scroll sideways to find anything: the maintainer, 2026-10-23).
export { PDF_FOCUS_ZOOM, PDF_ZOOMS, closeDetails, closePdf, drawPdf, openDetails, openPdf, pdfPage, pdfPan, pdfZoom } from './pdf/sheet.js';
export { noteStep } from './usage/steps.js';
