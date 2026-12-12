// The panel's initial state and active recording flag.
import { storeState } from '../state-store.js';

// Vehicle 1, driver 1, trailer 1: where an intake, and a quote tab, starts.
function firstUnits() {
  return { drivers: 0, vehicles: 0, trailers: 0 };
}

// What the panel knows and shows, kept in the panel's store (state-store.js): read and assigned as
// a plain object here, and subscribed to by the React views.
const state = storeState({
  intake: null, // { record, warnings, stats, fileName, done: number[], intakeId }
  // The developer recording under way (startRecording): { store, tabId, carrier, redact, started, timer, stopping }.
  recording: null,
  active: firstUnits(),
  tab: null, // { id, url, carrier }
  checksCarrier: null, // the carrier the intake checks were last drawn for (renderSite)
  // The state each tab's quote was picked for on the carrier's page (tab id -> { carrier, code,
  // session, dismissed }): kept when the intake is cleared or replaced, as the tab's quote is.
  quoteStates: new Map(),
  // What autofill put in each field on the current tab (field key -> { path, shown }), so the
  // usage log can tell the agent's corrections apart from agreement.
  filled: new Map(),
  // What the fills of a quote tab gave before the panel opened (tab id -> { scope: the intake, given:
  // field key -> { path, shown } }), read from its kept reports (restoreReports): a later fill keeps an
  // answer that shows otherwise now as changed since (pagekit `changedSince`), which no recorder may
  // have seen while the panel was closed.
  givenEarlier: new Map(),
  // Question text per field key, from the fill engine (better than the recorder's guess).
  labels: new Map(),
  // Each combo's choices seen by the fill engine (field key -> Set), so the usage log keeps a
  // combo's value only when it's one of them, never text typed into the box.
  choices: new Map(),
  // Automatic follow-up fills: pages the agent has filled in this tab, and per page the fields
  // the agent changed themselves (never refilled automatically).
  autoPages: new Set(),
  // Steps already continued from, keyed by stepScope (AmWINS steps, Progressive's per-vehicle pages).
  doneSteps: new Set(),
  advanceRetried: new Set(), // the tab's steps whose lost Continue was clicked a second time (once each)
  assistPage: null, // a page whose Luna request waits for a helper's follow-up fill (per tab, like the above)
  notesAsking: null, // the intake whose claims box Luna is reading now
  notesRetry: null, // that intake again, when the settings changed meanwhile
  tabSessions: new Map(),
  // Answers a fill put in before the agent corrected the intake ({ tabId, carrier, page, step, path,
  // label }: coordinator.js noteStaleFills, GAP-01), said in the stale card until filled again.
  staleFills: [],
  // Another rater's tab in front while the panel stays on the quote tab ({ id, carrier, windowId },
  // tab.js refreshTab), and the tab the agent asked to move the quote to (quoteHere), until followed.
  lookingAt: null,
  quoteMove: null,
  agentKeys: new Map(),
  // Steps/pages where the agent edited directly on the rater page: automatic mode never clicks
  // Continue/Next there (the agent continues manually). Scoped per tab and step/page (pageEditScope).
  agentPageEdits: new Set(),
  agentKeysEpochs: new Map(), // Clear/pruning invalidate late writes for that intake only
  filling: false,
  // Whose `filling` is: the id of what took it (a fill's run, an AI apply's or a row pick's token),
  // null once let go. Only its holder lets go of it and resumes the recorder; an intake change lets
  // go of one that never answered Stop (stopFillFirst), and that one, ending later, leaves alone
  // whatever holds it since.
  fillingLock: null,
  // The panel's calls into a tab's frames that gave up on a frame that never answered
  // (noteFrameTimeout), by tab: what each was, until that tab's next fill logs them (fillPage,
  // autoFill) or an intake change that lets go of a fill does (stopFillFirst).
  frameTimeouts: new Map(),
  // What goes in while `filling` (the developer recording's span says it): 'fill' (Fill this page, an
  // automatic fill), 'pick' (the agent's pick from a row), 'ai' (an AI answer applied).
  fillingKind: null,
  autoTimer: null,
  // The page whose new questions the pending follow-up fill is for (scheduleAutoFill `drawn`).
  autoDrawn: null,
  autoPending: false,
  autoPaused: false,
  // An automatic fill that found a step it couldn't read (pagekit stepUnread) is tried once more;
  // per tab, until a fill reads a step again (rememberFill).
  unreadRetried: false,
  // The page and step a fill found still drawing, or done with no Continue to click yet, was
  // filled once more for (rememberFill): not again until a fill there finds neither.
  triedAgain: null,
  pagePending: null, // a page that opened while a fill ran ({ tabId, page }): filled when that fill ends, on whichever tab it ran (runPendingPage)
  // A page that arrived with no question drawn yet ({ tabId, page }): its first fill runs when they
  // show (new_fields), with "Fill each new page as soon as it opens" on (W44-11).
  drawPending: null,
  // Page layouts: the last one logged per quote and page (or vehicle/driver on its page), the
  // chain that logs them one at a time, the capture waiting for the page to be quiet, failures.
  lastLayouts: new Map(),
  // The last fill on each tab and page ("<tab>|<page>" -> { run, at, step, blockers }), so a
  // problem report names the fill it is about.
  lastRuns: new Map(),
  // The kept answers logged in this usage session ({ session, seen }: logFill, fillEvents'
  // keptLogged), so a page filled again doesn't log each again.
  keptLogged: null,
  layoutChain: Promise.resolve(),
  layoutTimer: null,
  layoutPending: null,
  intakeRevision: 0, // goes up with every correction to the intake, so a capture waiting is redone
  layoutGeneration: 0, // goes up with every page change asked to be captured (see captureLayout)
  // After an intake is loaded or cleared, a tab may still show the previous client's quote: its
  // layouts wait until that tab shows a new page or is filled with this intake (layoutReadyTabs).
  layoutHold: false,
  layoutReadyTabs: new Set(),
  layoutNewTabs: new Set(), // tabs opened since then (a new quote, as Progressive opens one)
  // The intake each quote tab's quote was started with (tab id -> intake id, quote-owner.js):
  // automatic fills wait on a quote page whose quote wasn't started with the intake loaded.
  quoteOwners: new Map(),
  quoteEntries: new Set(), // tabs whose next quote starts with the intake loaded when they reach it
  quoteClicks: new Map(), // tab id -> the agent's last button click there ({ text, at, start: it was the carrier's start button, intakeId: the intake loaded then }), the evidence a quote was started (quote-owner.js)
  quoteOpeners: new Map(), // tab id -> the tab that opened it, until its first address (quote-owner.js)
  quoteStarts: new Map(), // tab id -> the intake whose start-button click opened the tab, until it reaches a quote (quote-owner.js)
  quoteArrivals: new Map(), // tab id -> { intakeId, at }: a started tab's first binding on a quote, while its bounce through the start page and back is still the start's own (quote-owner.js)
  quoteTabs: new Set(), // tabs last seen on one of the carrier's quote pages (quote-owner.js)
  portalTabs: new Map(), // tabs a rater's logo or Open all raters opened -> the page it opened (quote-owner.js portalHold)
  tabUrls: new Map(), // tab id -> its address as Chrome last said it, for the board of the client's raters (tab.js noteTabUrl)
  // The board of the client's raters (rater-board.js, drawn by board-view.jsx): { rows, toOpen }, or
  // null with no intake; `boardOpen`: its rows shown, else its one-line summary.
  board: null,
  boardOpen: true,
  viewTabs: new Map(), // tab id -> its order in this quote, for events' `view` (viewOf)
  layoutLatest: null, // the capture asked for last (waiting or queued), which later changes feed
  layoutErrors: 0,
  layoutErrorsLogged: new Set(),
  // Carrier buttons already clicked in this quote (Verify DOT, Bill plan options, …).
  doneActions: new Set(),
  // The form each vehicle, driver and trailer was filled on, where every unit's form is drawn at
  // one address (GEICO; pagekit unitForm): list -> { the form's marker element name -> its index }.
  // Per tab like the above, and persisted with it (persistUnitForms).
  unitForms: { vehicles: {}, drivers: {}, trailers: {} },
  // The unit form the tab's latest fill ended on, held (pagekit unitHeld) or filled (unitForm):
  // { step, list, id, held }, or null. The agent's edits on a unit step are scoped by it
  // (editScope). Not persisted.
  unitShown: null,
  visitedPages: new Set(),
  // AI assistant: the latest request (older answers arriving late are dropped) and suggestions
  // per page and set of questions, so a refill doesn't ask again.
  aiRun: 0,
  aiCache: new Map(),
  // The request whose settings change discarded every earlier request's answer (aiActs), and the
  // questions being asked now (cache signature -> promise settled when the answer is in).
  aiSettingsRun: 0,
  aiAsking: new Map(),
  // Which screen shows: Settings over everything; otherwise the start screen, or the quote with its
  // three steps and the view they picked: step 1's checks ('check') or the page's answers ('page'),
  // all of them or a filter's ('all' | 'needs' | 'done'). The intake PDF opens in a sheet over it.
  settingsOpen: false,
  view: 'check',
  filter: 'all',
  // Settings, as settings-view.jsx draws it. The Filling switches (`switches`: set from the saved
  // settings by init, and by the agent; the panel reads each from its box by id); the AI's card
  // (renderAiSettings: `ai`, null until first said; `keyFormOpen` while the key's box is open: the key
  // is only ever in that box); the usage card (renderUsage: `usageCard`; `usageNote`, the line under
  // it; `usageAsk`, Clear log's question while it is asked); the version, what is left to set up and the initials' box marked (renderHealth: `health`);
  // the test-run mark (render: `testRun`, null with no intake); Capture page layout off (renderSite:
  // `captureOff`) and what it did (captureSaid: `captureStatus`); and the developer recording's card
  // (dev-recording.js: `devrec`, whether one runs, its line and the unfinished one to save). And the
  // footer's Recording usage (render, renderSite, renderUsage: `recordingLine`).
  switches: { autoPages: true, autoFollowUps: true, autoAdvance: true, checkBeforeContinue: true, overwrite: false, finishSound: true, turnSound: true },
  ai: null,
  keyFormOpen: false,
  usageCard: null,
  usageNote: '',
  usageAsk: null,
  health: null,
  testRun: null,
  captureOff: false,
  captureStatus: null,
  devrec: { on: false, status: null, unfinished: null },
  recordingLine: false,
  // Settings → Your defaults (agent defaults: sidepanel/panel/agent-defaults/): the stored profiles
  // ({ v, active, profiles }, null until read) and the agent's initials they need.
  agentDefaults: null,
  defaultsInitials: null,
  // What the three steps and the dock say now (renderSteps, renderDock), as steps-view.jsx draws
  // them: null until the panel first says it.
  steps: null,
  dock: null,
  // What the page's list of answers says around them (renderSteps), as feed-view.jsx draws it: null
  // until the panel first says it.
  feed: null,
  // The cards at the top of the page view, as cards-view.jsx draws them: `waiting` (no rater in
  // front: why), and the carrier, state, stop, review and fill cards (issueSaid), each null while
  // it says nothing.
  cards: {},
  // The panel's other notes, as notes-view.jsx draws them: `usage`, a usage log that can't be saved
  // (renderHealth, in #notices), `window`, a Pop out or Dock that didn't work (windowProblem, in
  // #window-note), `storage`, what the panel couldn't save or forget on this computer (persistFailed, in
  // #storage-note), `whatsNew`, what's new in this version (whats-new.js, in #whats-new), and
  // `updateReady`, a downloaded version to reload into (update-ready.js, in #update-ready), each a
  // card as issueSaid puts it or null; and why the PDF couldn't be read
  // (showLoadError: { title, text }, in #load-error), null until then. And the quote's steps in the
  // header's strip (renderSite: { name, at } each), as site-view.jsx draws them: none off a quote.
  notes: { usage: null, window: null, storage: null, whatsNew: null, updateReady: null },
  loadError: null,
  siteTrack: [],
  // Step 1's checks (renderWarnings: the title, the cards, the cleanup notes), as checks-view.jsx
  // draws them: null until an intake is checked. And the unit pickers above the page's answers
  // (renderPickers), none until a page is about one of several.
  checks: null,
  checksAll: false,
  allAnswers: false,
  allAnswersFor: null,
  pickers: [],
  // The file tools' question before the agent's work would go: 'replace' | 'clear' | 'new-quote',
  // the button that asked, for focus on Cancel, and what it says ({ text, yes }: askFile).
  fileConfirm: null,
  fileConfirmFrom: null,
  fileQuestion: null,
  // The client's header, as client-view.jsx draws it (render: the name, meta, the PDF button and the
  // file tools' question; null with no intake); the line under it about the file just loaded
  // (clientNote); and New quote off while answers go in (renderSteps).
  client: null,
  clientNote: null,
  newQuoteOff: false,
  // All client details, as details-view.jsx draws it (renderSections: the sections and their rows,
  // the empty fields' button): null until an intake is said.
  details: null,
  // An intake change under way (New quote, Change file, Clear: newQuote, loadFile, clearClient): no fill starts.
  resetting: false,
  // This intake's New quote couldn't remove the records (newQuote, fillsHeld): no fill starts until
  // a New quote for it finishes. Set by loadFile and on opening from the held intakes.
  newQuoteFailed: false,
  // How many intake changes hold `resetting` (loadFile, clearClient, newQuote), so overlapping ones lift it only once all are done.
  resetDepth: 0,
  // The quote-done chime's audio element (noteQuoteDone).
  audio: null,
  // Client details: whether fields the intake leaves blank are listed (showEmpty; the flagged ones
  // always are), and the sections the agent folded (by id).
  showEmpty: false,
  detailsClosed: new Set(),
  // Client details' filter box and its Your corrections switch (UX-07).
  detailsQuery: '',
  detailsEditedOnly: false,
  // Client details: how many times an edit saved a field otherwise than typed (path -> count; "No"
  // in the USDOT box is saved empty), so its box shows the record's value again (details-view.jsx).
  fieldRevs: new Map(),
  // The intake PDF: its bytes (also kept in session storage, keepPdf), the document pdf.js opened,
  // and the viewer's page, zoom and the item marked on it ({ path, label, kind, place }); null
  // while the viewer is closed.
  pdfBytes: null,
  pdfDoc: null,
  pdfDraw: 0,
  pdfTask: null,
  pdf: null,
  // What the PDF sheet says, as pdf-sheet-view.jsx draws it (openPdf, drawPdf): its title and
  // name, what shows ('loading' | 'page' | 'error') and the error, the hint for a marked item, the
  // marks on the page and the controls (pdfControls); null until the PDF first opens.
  pdfSheet: null,
  // Each fill's report (steps 2 and 3) per tab, page and step (reportKey): { key, tabId, page,
  // fields, filled, left, waiting, advanced, error, at, … }. One kept while another tab or step is
  // in front holds its nodes, and is shown again when that page is back (showReport); `reportFor`
  // is the one shown now.
  reports: new Map(),
  reportFor: null,
  // An earlier page's report on the tab in front, picked in the answers' page menu: its key, shown
  // read-only in place of the page's own (renderSteps); null for the page in front. `keyOpen`: what
  // the tags and the rater page's marks mean, open under the list's title.
  pastKey: null,
  pastNodes: null,
  keyOpen: false,
  // The fill running now (its tab, report key and answers in so far), for step 2's progress line.
  fillingFor: null,
  // The step a one-address application's tab is on (AmWINS), for the page strip (noteStep).
  tabSteps: new Map(),
  // The screen that is the agent's (carrier `stopButtons`: GEICO's "Add USDOT Number / Skip") a tab
  // shows, as `{ name, page }` (noteStopScreen).
  stopScreens: new Map(),
  // The AI picks waiting for approval, for the dock's Approve (renderAi), by tab and page
  // (`${tabId}|${page}`): { canContinue, go }.
  aiDocks: new Map(),
  // Where focus was when the intake PDF opened, for Back.
  pdfReturn: null,
  // All client details, in a drawer over the panel, and where focus was when it opened.
  detailsOpen: false,
  detailsReturn: null,
  // The quote summary over the panel (quote-summary.js openSummary), and where focus was when it opened.
  summary: null,
  summaryReturn: null,
  // The browser window of the tab in view, for Dock (popped out), and whether this copy of the
  // panel is giving way to a newer one (giveWay).
  browserWindow: null,
  closing: false,
});

// Whether the kit is asked to say what it does (an AI answer or a pick from a row, as a fill is;
// REC-14): a developer recording runs on this tab.
/** @param {number | null | undefined} tabId */
const traced = (tabId) => !!state.recording && !state.recording.stopping && state.recording.tabId === tabId;

export { firstUnits, state, traced };
