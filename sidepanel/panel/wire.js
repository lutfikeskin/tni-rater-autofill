// Connect panel controls and browser events to the quote workflows.
import * as usage from '../usage-log.js';
import { canRecord } from '../../src/recording.js';
import { inExtension } from './env.js';
import { $, state, storageSaid, forgetJournals, whenFrameLate } from './core.js';
import { loadFile, markTestRun, usePdfWriter } from './intake.js';
import { closeSettings, jumpTo, openSettings, pickUnit, render, setAllAnswers, setChecksAll, setFilter, setView, showEmpty } from './record.js';
import { onTabUpdated, refreshTab, showTab } from './tab.js';
import { ensureRecorder, flushPendingTextChanges, onRecorderMessage, pageOf } from './usage.js';
import { dismissState, renderSteps, scrollBehavior, showPast, stopFill } from './coordinator.js';
import { dropReports } from './coordinator/reports.js';
import { inheritQuoteState } from './coordinator/state.js';
import { renderBoard } from './coordinator/board.js';
import { captureFromShortcut, capturePage, checkItems, clearMarks, fillPage, lookRight, noteLiveItems, refreshAnswers, resumeHeldFill, rowActs, showNextNeed, toggleRow } from './fill.js';
import { discardUnfinished, noteCaptured, noteRecording, onTraceMessage, recordedTabRemoved, recordedTabUpdated, recoverRecording, renderUnfinished, startRecording, stopRecording, toggleRecording } from './dev-recording.js';
import { aiActs } from './assistant.js';
import { settingsActs, wireUsage } from './usage-panel.js';
import { PDF_FOCUS_ZOOM, PDF_ZOOMS, askFile, clearClient, clientNote, closeDetails, closePdf, drawPdf, keepPdf, newQuote, noteStep, openDetails, openPdf, openPdfInTab, pdfPage, pdfPan, pdfZoom, workSaid } from './pdf-view.js';
import { dock, onPanelMessage, popOut } from './window.js';
import { mountDock, mountSteps } from './steps-view.jsx';
import { mountScreen } from './screen-view.jsx';
import { mountFeed } from './feed-view.jsx';
import { mountReview } from './review-view.jsx';
import { setJumpToPath } from './report-view.jsx';
import { mountCards } from './cards-view.jsx';
import { mountChecks, mountPickers } from './checks-view.jsx';
import { mountClient } from './client-view.jsx';
import { mountDetails } from './details-view.jsx';
import { mountPdf } from './pdf-sheet-view.jsx';
import { mountSummary } from './summary-view.jsx';
import { closeSummary, openSummary, saveSummary, summaryNow } from './quote-summary.js';
import { mountLoadError, mountNote } from './notes-view.jsx';
import { mountSiteTrack } from './site-view.jsx';
import { mountSiteRule } from './rule-view.jsx';
import { mountSetup } from './home-view.jsx';
import { mountRecordingLine, mountSettings } from './settings-view.jsx';
import { defaultsActs, setDefaultsShown } from './agent-defaults/store.js';
import { forgetQuoteTab, noteNewTab, openAllRaters, openPortal, whenQuoteTabsChange } from './quote-owner.js';
import { mountBoard } from './board-view.jsx';
import { panelStore } from './state-store.js';
import { ratersFor } from '../../src/carriers.js';
import { productOf } from '../../src/products.js';
import { fileReplacer } from './file-drop.js';
import { overlayKey } from './overlay-keys.js';
import { flushSync } from 'react-dom';

function wire() {
  usePdfWriter((bytes) => keepPdf(bytes));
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
      askFile('new-quote', 'Fills and marks are forgotten. The intake and your edits stay.', 'New quote');
    },
    clear: () => {
      askFile('clear', 'Your edits, checks and reports go.', 'Clear this client');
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
  // The client's raters: a row brings that tab to the front (as the agent's own tab switch); Open all
  // raters opens the agent site of each rater with no tab for this client yet, behind this one, held
  // as a logo's is (quote-owner.js openAllRaters): never a click, a sign-in or a quote started.
  mountBoard($('board-root'), {
    show: (tabId) => { if (inExtension) showTab(tabId); },
    openAll: () => {
      const toOpen = new Set(state.board?.toOpen ?? []);
      if (inExtension && toOpen.size) openAllRaters(ratersFor(productOf(state.intake?.record)).filter((r) => toOpen.has(r.id)));
    },
  });
  whenQuoteTabsChange(renderBoard);
  panelStore.subscribe((now, was) => { if (now.steps !== was.steps || now.dock !== was.dock || now.intake !== was.intake) renderBoard(); });
  mountPickers($('pickers'), { pick: (list, i) => pickUnit(list, i) });
  setJumpToPath((path) => jumpTo(path));
  const closeNeeds = (except = null) => {
    for (const row of state.reportFor?.list ?? []) {
      if (row.type === 'need' && row.open && row !== except) toggleRow(row, false);
    }
    setAllAnswers(false);
  };
  mountReview($('review-root'), {
    openRow: (rec) => {
      const openNeed = rec.type === 'need' && (!rec.settled || rec.pending);
      flushSync(() => {
        state.pastKey = null;
        setFilter('all');
        if (openNeed) closeNeeds(rec);
        else setAllAnswers(true);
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
    showReview: () => closeNeeds(),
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
    lookRight: (button) => {
      if (!state.tab?.carrier) return;
      button.disabled = true;
      lookRight(state.tab.id, pageOf(state.tab.url), state.tab.carrier, button);
    },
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
    // A frame left out of the panel's calls while its page hadn't come (framesReady) is here after all:
    // the recorder goes into it, so its questions are seen and filled as any that a page draws later.
    whenFrameLate((tabId) => { if (state.tab?.id === tabId) ensureRecorder(); });
    chrome.runtime.onMessage.addListener(noteLiveItems);
    chrome.runtime.onMessage.addListener(onPanelMessage);
    chrome.tabs.onActivated.addListener(refreshTab);
    chrome.tabs.onCreated.addListener((tab) => { if (state.layoutHold) state.layoutNewTabs.add(tab.id); inheritQuoteState(tab); noteNewTab(tab); });
    chrome.tabs.onUpdated.addListener(onTabUpdated);
    chrome.tabs.onRemoved.addListener((tabId) => { flushPendingTextChanges(tabId); state.tabSteps.delete(tabId); state.stopScreens.delete(tabId); state.tabSessions.delete(tabId); state.quoteStates.delete(tabId); forgetJournals(tabId); forgetQuoteTab(tabId); dropReports((entry) => entry.tabId === tabId); });
    chrome.windows.onFocusChanged.addListener(refreshTab);
    // A tab dragged into another window, or back: which tab this copy holds depends on its window.
    chrome.tabs.onAttached.addListener(refreshTab);
    chrome.tabs.onDetached.addListener(refreshTab);
    // Site access given or withdrawn: whether a tab with no address is a rater the panel can't read.
    chrome.permissions.onAdded.addListener(refreshTab);
    chrome.permissions.onRemoved.addListener(refreshTab);
  }
  window.addEventListener('pagehide', () => flushPendingTextChanges());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPendingTextChanges(); });
}

export { wire };
