// The side panel: what the agent sees beside a rater tab. Its parts are in sidepanel/panel/, one
// file each (state and storage in core.js, filling in fill.js, the assistant in assistant.js…);
// this file wires the page's controls to them and starts the panel (init).
// Not type-checked yet; what it passes the page kit and reads back is typed in types.js, at the repository's root.
import * as usage from './usage-log.js';
import { canRecord } from '../src/recording.js';
import { inExtension, popped } from './panel/env.js';
import { $, FILLS_HELD_NOTE, fillsHeld, migrateStoredData, restoreAiPending, state, storageSaid, store, forgetKeptWork, keptWorkCleared, forgetJournals, whenFrameLate } from './panel/core.js';
import { loadFile, logProfile, logSettings, markTestRun, save } from './panel/intake.js';
import { closeSettings, firstView, jumpTo, openSettings, pickUnit, render, setAllAnswers, setChecksAll, setFilter, setView, showEmpty } from './panel/record.js';
import { focusWorkspaceTab, learnTabUrls, onTabUpdated, onWindowFocusChanged, refreshTab, showTab } from './panel/tab.js';
import { ensureRecorder, flushPendingTextChanges, onRecorderMessage, pageOf } from './panel/usage.js';
import { autoFill, dismissState, dropReports, holdLayouts, inheritQuoteState, renderBoard, renderSteps, scrollBehavior, showPast, stateIssue, stopFill } from './panel/coordinator.js';
import { captureFromShortcut, capturePage, checkItems, clearMarks, fillPage, lookRight, noteLiveItems, refreshAnswers, resumeHeldFill, rowActs, showNextNeed, toggleRow } from './panel/fill.js';
import { discardUnfinished, noteCaptured, noteRecording, onTraceMessage, recordedTabRemoved, recordedTabUpdated, recoverRecording, renderUnfinished, startRecording, stopRecording, toggleRecording } from './panel/dev-recording.js';
import { aiActs, pendingAi, renderAiSettings, reviewIntake } from './panel/assistant.js';
import { renderUsage, settingsActs, uploadNow, wireUsage } from './panel/usage-panel.js';
import { PDF_FOCUS_ZOOM, PDF_ZOOMS, askFile, clearClient, clientNote, closeDetails, closePdf, drawPdf, newQuote, noteStep, openDetails, openPdf, openPdfInTab, pdfPage, pdfPan, pdfZoom, workSaid } from './panel/pdf-view.js';
import { announceCopy, dock, keepPlace, onPanelMessage, popOut, popOutAt, windowProblem } from './panel/window.js';
import { mountLive } from './panel/live-view.jsx';
import { mountDock, mountSteps } from './panel/steps-view.jsx';
import { mountScreen } from './panel/screen-view.jsx';
import { mountFeed } from './panel/feed-view.jsx';
import { mountReview } from './panel/review-view.jsx';
import { setJumpToPath } from './panel/report-view.jsx';
import { mountCards } from './panel/cards-view.jsx';
import { mountChecks, mountPickers } from './panel/checks-view.jsx';
import { mountClient } from './panel/client-view.jsx';
import { mountDetails } from './panel/details-view.jsx';
import { mountPdf } from './panel/pdf-sheet-view.jsx';
import { mountSummary } from './panel/summary-view.jsx';
import { closeSummary, openSummary, saveSummary, summaryNow } from './panel/quote-summary.js';
import { mountLoadError, mountNote } from './panel/notes-view.jsx';
import { mountSiteTrack } from './panel/site-view.jsx';
import { mountSiteRule } from './panel/rule-view.jsx';
import { mountSetup } from './panel/home-view.jsx';
import { mountRecordingLine, mountSettings } from './panel/settings-view.jsx';
import { answerDefaults, defaultsActs, defaultsHold, loadDefaults, onDefaultsAnswer, setDefaultsShown } from './panel/agent-defaults/store.js';
import { forgetQuoteTab, noteNewTab, openAllRaters, openPortal, portalHold, registerPortalTab, restoreQuoteOwners, whenQuoteTabsChange } from './panel/quote-owner.js';
import { quoteFinished, stopNoteFor } from './panel/report-model.js';
import { getAttemptCooldowns, getLastScheduledTabId, loadTiledSetting, noteWorkspaceMessage, noteWorkspaceTabUpdated, openTiledWorkspace, pickNextWorkspaceTab, recordWorkspaceAttempt, resetWorkspaceRuntime, scheduleWorkspaceTick, setTiledSetting, setWorkspaceAutoRun, setWorkspaceTickRunner } from './panel/tiled-workspace.js';
import { mountBoard } from './panel/board-view.jsx';
import { panelStore } from './panel/state-store.js';
import { ratersFor } from '../src/carriers.js';
import { productOf } from '../src/products.js';
import { fileReplacer } from './panel/file-drop.js';
import { showWhatsNew } from './panel/whats-new.js';
import { showUpdateReady } from './panel/update-ready.js';
import { overlayKey } from './panel/overlay-keys.js';
import { flushSync } from 'react-dom';

// ---------------------------------------------------------------------------------------------
// Wiring

function wire() {
  const drop = $('load');
  $('choose').addEventListener('click', (e) => { e.stopPropagation(); $('file').click(); });
  drop.addEventListener('click', () => $('file').click());
  $('settings-btn').addEventListener('click', () => { if (state.settingsOpen) closeSettings(); else openSettings(); });
  $('pop-out').addEventListener('click', popOut);
  $('dock-back').addEventListener('click', dock);
  // The header's strip of the quote's steps and 2px progress rule; the usage log that can't be
  // saved, a Pop out or Dock that didn't work, and a PDF that couldn't be read.
  mountSiteTrack($('site-track'));
  mountSiteRule($('site-rule'));
  mountNote($('notices'), 'usage');
  mountNote($('storage-note'), 'storage');
  mountNote($('whats-new'), 'whatsNew');
  mountNote($('update-ready'), 'updateReady');
  mountNote($('window-note'), 'window');
  mountLoadError($('load-error'));
  // Home's setup checklist: an item left to do opens Settings at its box.
  mountSetup($('setup-root'), { open: (focus) => openSettings(focus) });
  // Settings: Done, the switches and boxes (settingsActs), the AI's (aiActs), the test-run mark,
  // Capture page layout, and the developer recording's buttons, offered in unpacked builds only
  // (canRecord), never in the store's. Then the footer's Recording usage line.
  const recordable = inExtension && canRecord(usage.build().channel);
  // `note(text)`: the footer pill's own box; without text, Settings' Note box.
  const devrecActs = { start: () => startRecording(), note: (text) => noteRecording(text), stop: () => stopRecording(), recover: () => recoverRecording(), discard: () => discardUnfinished() };
  mountSettings($('settings'), {
    done: () => closeSettings(),
    ...settingsActs(),
    ...aiActs(),
    testRun: (on) => { state.testRun = on; markTestRun(on); },
    defaults: defaultsActs(), // agent defaults
    // agent defaults: the developer's switch (unpacked copies only; store.js ignores it in the store build).
    defaultsShown: async (on) => { await setDefaultsShown(on); renderSteps(); resumeHeldFill(); },
    // Experimental tiled multi-rater workspace (unpacked/dev builds only; ignored in store builds).
    tiledToggle: async (on) => { await setTiledSetting(on); renderBoard(); if (on) scheduleWorkspaceTick(); },
    capture: () => capturePage(),
    devrec: recordable ? devrecActs : null,
  });
  // The footer: Recording usage, and the developer recording's pill while one runs (REC-17).
  mountRecordingLine($('recording-root'), recordable ? devrecActs : null);
  mountSteps($('steps'), {
    check: () => setView('check'),
    fill: () => setView('page'),
    confirm: () => { setView('page'); refreshAnswers(); checkItems(); },
  });
  // The client's name opens or closes client details; the intake PDF; the file tools. Change file,
  // and a PDF dropped on the panel (below): straight to the file picker or loaded, unless the agent
  // has corrected or checked this intake (a different file starts over), and a PDF dropped while
  // answers go in is refused (file-drop.js). Clear, and New quote: always asked first.
  const replacing = fileReplacer({ state, load: (file) => loadFile(file), pick: () => $('file').click(), ask: (text, yes) => askFile('replace', text, yes),
    note: (text) => clientNote(text), work: workSaid });
  // The file popover's Cancel (its button, a click outside it, and Escape in overlayKey's list below).
  const cancelAskFile = () => { state.fileConfirm = null; replacing.answered(false); render(); $(state.fileConfirmFrom ?? 'replace')?.focus(); };
  mountClient($('client-root'), {
    details: () => (state.detailsOpen ? closeDetails() : openDetails()),
    pdf: () => openPdf(),
    summary: () => (state.summary ? closeSummary() : openSummary()),
    replace: () => replacing.replace(),
    newQuote: () => {
      if (state.filling) return;
      askFile('new-quote', 'Start another quote with this intake? This quote\u2019s fills, marks and clicks are forgotten; the intake, your corrections and checks stay. The carrier\u2019s site isn\u2019t changed.', 'New quote');
    },
    clear: () => {
      const name = state.intake?.record.applicant.name || state.intake?.record.applicant.owner1 || 'this client';
      askFile('clear', `Clear ${name}? Your corrections, checks and reports go. The carrier's site isn't changed.`, 'Clear this client');
    },
    cancel: cancelAskFile,
    yes: () => {
      const what = state.fileConfirm;
      state.fileConfirm = null;
      render();
      if (what === 'replace') replacing.answered(true);
      if (what === 'clear') clearClient().catch(storageSaid);
      if (what === 'new-quote') newQuote().catch(storageSaid);
    },
  });
  // Step 1's checks, its focus/list mode switch, and its All client details row.
  mountChecks($('check-view'), {
    openDetails: () => openDetails(),
    showAll: () => setChecksAll(true),
    showOne: () => setChecksAll(false),
  });
  // Client details: Close, the scrim, and the empty fields shown or hidden.
  mountDetails($('details-view'), { close: () => closeDetails(), showEmpty: () => showEmpty() });
  // The quote summary (read only): Back, Close and the scrim; Save summary.
  mountSummary($('summary-view'), { close: () => closeSummary(), save: () => saveSummary() });
  // The page's answers: their filters, an earlier page's answers on this tab (read-only) and back to
  // this page's, what the tags mean, and Clear the marks.
  // A rater's logo on the "open a rater" card opens its agent site in a new tab, where nothing fills
  // by itself (quote-owner.js openPortal).
  mountCards($('cards-root'), { portal: (url) => { if (inExtension) openPortal(url); } });
  // Round-robin runner for the experimental tiled multi-rater workspace: switches to the next
  // ready claimed tab via tabSessions without stealing OS focus, then reuses the single guarded
  // fillPage / autoFill path so every safety rule stays intact.
  const runWorkspaceTick = async () => {
    if (!inExtension || !state.tiledOn || !state.workspaceAutoRun || !state.intake || state.filling || state.closing || state.resetting || state.newQuoteFailed || state.settingsOpen || defaultsHold()) return;
    const intakeId = state.intake.intakeId ?? usage.currentSession()?.intakeId ?? null;
    const product = productOf(state.intake.record);
    const doneOf = (tabId) => (tabId === state.tab?.id ? state.doneActions : state.tabSessions.get(tabId)?.doneActions ?? new Set());
    const { next, activeInFlight } = pickNextWorkspaceTab({
      intakeId,
      product,
      owners: state.quoteOwners,
      portals: state.portalTabs,
      urls: state.tabUrls,
      reports: state.reports.values(),
      tabSteps: state.tabSteps,
      stopScreens: state.stopScreens,
      tabSessions: state.tabSessions,
      frontTabId: state.tab?.id,
      frontSession: { autoPaused: state.autoPaused },
      dirtyTabs: state.workspaceDirty,
      lastTabId: getLastScheduledTabId(),
      cooldowns: getAttemptCooldowns(),
      pageOf,
      aiWaiting: (tabId, page, url) => pendingAi(tabId, page, url).length,
      finished: (carrier, report, page, step, tabId) => quoteFinished(carrier, report, page, step, doneOf(tabId)),
      isStop: (carrier, page, tabId) => !!(state.stopScreens?.has(tabId) || stopNoteFor(carrier, page)),
      onQuoteUrl: (carrier, url) => !carrier.autoFillUrl || carrier.autoFillUrl.test(url),
    });
    if (!next) {
      if (activeInFlight) scheduleWorkspaceTick(1500);
      return;
    }
    state.workspaceDirty.delete(next.tabId);
    recordWorkspaceAttempt(next.tabId, next.page, state.tabSteps.get(next.tabId));
    if (state.tab?.id !== next.tabId) await focusWorkspaceTab(next.tabId);
    if (!state.tiledOn || !state.workspaceAutoRun || !state.intake || state.filling || state.closing || state.resetting || state.newQuoteFailed) return;
    if (state.tab?.id !== next.tabId || !state.tab?.carrier || stateIssue() || defaultsHold() || portalHold(next.tabId)) return;
    const livePage = pageOf(state.tab.url);
    if (next.mode === 'follow-up') await autoFill(livePage);
    else await fillPage({ auto: 'page' });
  };
  setWorkspaceTickRunner(runWorkspaceTick);

  // The client's raters: a row brings that tab to the front (as the agent's own tab switch); Open all
  // raters opens the agent site of each rater with no tab for this client yet, behind this one, held
  // as a logo's is (quote-owner.js openAllRaters): never a click, a sign-in or a quote started.
  // When the experimental tiled workspace is on, Open & tile arranges side-by-side visible windows
  // beside a popped-out panel and lets the agent answer questions across raters from the inbox.
  mountBoard($('board-root'), {
    show: (tabId) => { if (inExtension) showTab(tabId); },
    openAll: () => {
      if (!inExtension || !state.intake) return;
      const raters = ratersFor(productOf(state.intake.record));
      if (state.tiledOn) {
        openTiledWorkspace({ raters, board: state.board, registerPortalTab, popOutAt, onError: windowProblem });
        return;
      }
      const toOpen = new Set(state.board?.toOpen ?? []);
      if (toOpen.size) openAllRaters(raters.filter((r) => toOpen.has(r.id)));
    },
    toggleAutoRun: (on) => setWorkspaceAutoRun(on),
    answerInbox: async (item, choice, button) => {
      if (!inExtension || state.filling || !state.intake) return;
      if (state.tab?.id !== item.tabId) await focusWorkspaceTab(item.tabId);
      if (state.tab?.id !== item.tabId || !state.tab?.carrier || pageOf(state.tab.url) !== item.page) return;
      await rowActs.pickRow(item.rec, choice, { tabId: item.tabId, page: item.page, carrier: state.tab.carrier }, button);
      renderBoard();
    },
    markInbox: async (item) => {
      if (!inExtension || state.filling || !state.intake) return;
      if (state.tab?.id !== item.tabId) await focusWorkspaceTab(item.tabId);
      if (state.tab?.id !== item.tabId || !state.tab?.carrier || pageOf(state.tab.url) !== item.page) return;
      await rowActs.markRow(item.rec, { tabId: item.tabId, page: item.page });
      renderBoard();
      scheduleWorkspaceTick();
    },
    showInbox: async (item) => {
      if (!inExtension || !state.intake) return;
      await showTab(item.tabId);
      if (state.tab?.id === item.tabId && state.tab?.carrier) {
        rowActs.showRow(item.rec, { tabId: item.tabId, page: item.page, carrier: state.tab.carrier });
      }
    },
    lookRightInbox: async (item, button) => {
      if (!inExtension || state.filling || !state.intake) return;
      if (state.tab?.id !== item.tabId) await focusWorkspaceTab(item.tabId);
      if (state.tab?.id !== item.tabId || !state.tab?.carrier || pageOf(state.tab.url) !== item.page) return;
      if (button) button.disabled = true;
      await lookRight(item.tabId, item.page, state.tab.carrier, button);
      renderBoard();
    },
    approveInbox: async (item) => {
      if (!inExtension || state.filling || !state.intake) return;
      if (state.tab?.id !== item.tabId) await focusWorkspaceTab(item.tabId);
      if (state.tab?.id !== item.tabId || pageOf(state.tab.url) !== item.page) return;
      await state.aiDocks.get(`${item.tabId}|${item.page}`)?.go?.();
      renderBoard();
    },
  });
  whenQuoteTabsChange(() => { renderBoard(); scheduleWorkspaceTick(); });
  panelStore.subscribe((now, was) => {
    if (now.intake !== was.intake) resetWorkspaceRuntime();
    if (was.filling && !now.filling) scheduleWorkspaceTick();
    if (now.steps !== was.steps || now.dock !== was.dock || now.intake !== was.intake || now.rowsDrawn !== was.rowsDrawn || now.tiledOn !== was.tiledOn) renderBoard();
  });
  mountPickers($('pickers'), { pick: (list, i) => pickUnit(list, i) });
  setJumpToPath((path) => jumpTo(path));
  mountReview($('review-root'), {
    openRow: (rec) => {
      const openNeed = rec.type === 'need' && (!rec.settled || rec.pending);
      flushSync(() => {
        state.pastKey = null;
        setFilter('all');
        if (openNeed) {
          for (const r of state.reportFor?.list ?? []) {
            if (r !== rec && r.type === 'need' && r.open) toggleRow(r, false);
          }
          setAllAnswers(false);
        } else {
          setAllAnswers(true);
        }
        renderSteps();
        toggleRow(rec, true);
      });
      const openEl = $('report')?.querySelector('.rows > .row.open');
      if (!openEl) return;
      openEl.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
      (openEl.querySelector('.row-body button:not([hidden]):not(:disabled), .row-head') ?? openEl).focus?.({ preventScroll: true });
    },
    toggleWorth: (rec) => { toggleRow(rec); },
    rowActs,
    showAll: () => { setFilter('all'); setAllAnswers(true); },
    showReview: () => {
      for (const r of state.reportFor?.list ?? []) {
        if (r.type === 'need' && r.open) toggleRow(r, false);
      }
      setAllAnswers(false);
    },
  });
  mountFeed($('feed-root'), {
    setFilter: (filter) => setFilter(filter),
    showPast: (key) => showPast(key),
    toggleKey: () => { state.keyOpen = !state.keyOpen; renderSteps(); },
    clearMarks: () => clearMarks(),
  });
  // The intake PDF's sheet: Back, Close and the scrim; the full PDF in a tab; Zoom to it; the pages
  // and the zoom. Its page area (drawn by now) pans with left-click drag and zooms with scroll wheel.
  mountPdf($('pdf-view'), {
    close: () => closePdf(),
    tab: () => openPdfInTab(),
    focus: () => pdfZoom(Math.max(state.pdf?.zoom ?? 1, PDF_FOCUS_ZOOM), { focus: true }),
    page: (step) => pdfPage(step),
    zoomIn: () => pdfZoom(PDF_ZOOMS.find((z) => z > state.pdf?.zoom)),
    zoomOut: () => pdfZoom(PDF_ZOOMS.findLast((z) => z < state.pdf?.zoom)),
    fit: () => pdfZoom(1),
  });
  pdfPan($('pdf-scroll'));
  // The page is drawn for the panel's width: again when it changes (the panel resized).
  let width = 0;
  new ResizeObserver(([entry]) => {
    const w = Math.round(entry.contentRect.width);
    if (w !== width && state.pdf && width) drawPdf();
    width = w;
  }).observe($('pdf-scroll'));
  // Escape closes the PDF sheet, the quote summary, the client details drawer, the file popover
  // (while it shows: Settings hides it), then Settings; the
  // sheet or the drawer keeps keyboard focus while it's open (overlay-keys.js).
  document.addEventListener('keydown', (e) => overlayKey(e, [
    { el: $('pdf-view'), open: !!state.pdf, close: closePdf, modal: true },
    { el: $('summary-view'), open: !!state.summary, close: closeSummary, modal: true },
    { el: $('details-view'), open: !!state.detailsOpen, close: closeDetails, modal: true },
    { el: $('file-confirm'), open: !!state.fileConfirm && !$('file-confirm')?.closest('[hidden]'), close: cancelAskFile },
    { el: $('settings'), open: !!state.settingsOpen, close: closeSettings },
  ]));
  $('file').addEventListener('change', (e) => { if (e.target.files[0]) loadFile(e.target.files[0]); e.target.value = ''; });
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } });
  for (const t of [document.body]) {
    t.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    t.addEventListener('dragleave', (e) => { if (!e.relatedTarget) drop.classList.remove('over'); });
    t.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) replacing.replace(e.dataTransfer.files[0]); });
    t.addEventListener('dragover', () => { if (!state.intake) $('load-error').hidden = true; });
  }
  // The dock: its one button and its alternative. Mounted before #screen-root so Dock's focus-keep
  // runs before Screen's focus-on-screen-change.
  mountDock($('dock-root'), {
    fill: (go) => fillPage({ continuing: go === 'continue' }),
    stop: () => stopFill(),
    next: () => showNextNeed(),
    lookRight: (button) => { button.disabled = true; lookRight(state.tab?.id, pageOf(state.tab?.url), state.tab?.carrier, button); },
    approve: () => state.aiDocks.get(`${state.tab?.id}|${pageOf(state.tab?.url)}`)?.go(),
    // agent defaults: the quote's question, on the page's answers (the dock's hold off them).
    defaults: () => setView('page'),
    // The quote done: its summary (UX-05).
    summary: () => openSummary(),
    alt: (go) => {
      if (go === 'fill-anyway') dismissState();
      fillPage();
    },
  });
  mountScreen($('screen-root'), { scrollBehavior, summary: () => (state.intake ? summaryNow() : null) });
  // Alt+Shift+C (manifest "commands"): a capture without leaving the page, e.g. with a list open.
  // During a developer recording it is also a note naming the capture's file (REC-17); Alt+Shift+R
  // starts or stops one (unpacked builds only).
  if (inExtension) {
    chrome.commands?.onCommand.addListener((command) => {
      if (command === 'capture-page') captureFromShortcut().then((file) => { if (recordable && file) noteCaptured(file); });
      if (command === 'record-toggle' && recordable) toggleRecording();
    });
  }
  // Developer recording (its card in Settings, above): unpacked builds only.
  if (recordable) {
    chrome.runtime.onMessage.addListener(onTraceMessage);
    // The recorded tab, whatever tab the panel follows: its new documents get the trace, and its
    // closing saves the recording (REC-17).
    chrome.tabs.onUpdated.addListener(recordedTabUpdated);
    chrome.tabs.onRemoved.addListener(recordedTabRemoved);
    renderUnfinished();
  }
  wireUsage();
  if (inExtension) {
    // The step first: a field change or new question is scoped by the step it came with.
    chrome.runtime.onMessage.addListener(noteStep);
    chrome.runtime.onMessage.addListener(onRecorderMessage);
    chrome.runtime.onMessage.addListener((msg, sender) => noteWorkspaceMessage(msg, sender, renderBoard));
    // A frame left out of the panel's calls while its page hadn't come (framesReady) is here after all:
    // the recorder goes into it, so its questions are seen and filled as any that a page draws later.
    whenFrameLate((tabId) => { if (state.tab?.id === tabId) ensureRecorder(); });
    chrome.runtime.onMessage.addListener(noteLiveItems);
    chrome.runtime.onMessage.addListener(onPanelMessage);
    chrome.tabs.onActivated.addListener(refreshTab);
    chrome.tabs.onCreated.addListener((tab) => { if (state.layoutHold) state.layoutNewTabs.add(tab.id); inheritQuoteState(tab); noteNewTab(tab); });
    chrome.tabs.onUpdated.addListener(onTabUpdated);
    chrome.tabs.onUpdated.addListener((id, change) => noteWorkspaceTabUpdated(id, change));
    chrome.tabs.onRemoved.addListener((tabId) => { if (state.workspaceTab === tabId) state.workspaceTab = null; state.workspaceDirty?.delete(tabId); flushPendingTextChanges(tabId); state.tabSteps.delete(tabId); state.stopScreens.delete(tabId); state.tabSessions.delete(tabId); state.quoteStates.delete(tabId); forgetJournals(tabId); forgetQuoteTab(tabId); dropReports((entry) => entry.tabId === tabId); });
    chrome.windows.onFocusChanged.addListener(onWindowFocusChanged);
    // A tab dragged into another window, or back: which tab this copy holds depends on its window.
    chrome.tabs.onAttached.addListener(refreshTab);
    chrome.tabs.onDetached.addListener(refreshTab);
  }
  window.addEventListener('pagehide', () => flushPendingTextChanges());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPendingTextChanges(); });
}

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
  await loadTiledSetting();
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
