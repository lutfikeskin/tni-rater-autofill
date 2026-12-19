// @ts-check
import {
  adapter,
  currentPage,
  isRetired,
  pageAt,
  pageBusy,
  perfNow,
  settle,
  stopWaitsWhen,
  noteOwnAction,
} from './adapter.js';
import { buttonText, describe, setNativeValue, setHiddenOk, stepKey, signature } from './dom.js';
import { advanceAmbiguity, pressButton, downloadLinkUrl } from './actions.js';
import { setFillUnits } from './units.js';
import { guardEdits, EDIT_HALT, STOP_HALT } from './guard.js';
import { kitTrace } from './trace.js';
import { LOAD_MS, LOAD_RESULT_MS, FILL_BUDGET_MS, BUDGET_HALT } from './apply.js';
import { itemResolution, LIST_STATUS } from '../resolution.js';
import { cleanAdvanceLabel } from '../restricted.js';
import { fillAddressKey } from '../shared/fill-address.js';
import { emptyReport, prepareRun } from './cursor-run.js';
import { tracedFill } from './fill-trace.js';
import { watchPage } from './cursor-page.js';
import { answerSnapshots } from './cursor-snapshots.js';
import { runRounds } from './cursor-rounds.js';
import { approvedButton, observeContinue } from './cursor-advance.js';

/** @import { Cursor } from './cursor-rounds.js' */
/** @import { FillOptions, FillReport, PlanStep, RaterKit } from '../../types.js' */

// Decisions governing the fill, documented beside the corresponding branches:
// TNI 2026-10-26 conditional limits and preset selection in cursor-eligibility and cursor-preserve.
// TNI 2026-11-25 retained client facts in cursor-eligibility.
// TNI 2026-10-21 and maintainer 2026-11-09 city choices in cursor-outcome.
// The maintainer 2026-11-07 review of fallback matches covers both preserved and new answers.
// The maintainer 2026-10-28 rule for closed sections is in cursor-actions.
// The maintainer 2026-11-04 rule against repeat Continue presses is in cursor-advance.

export const getRunning = () => running;

let running = null;
// The running fill stopped (Stop, or the agent's edit): every wait of the kit's ends at its next
// wake (adapter.js settle and pause), the driver's too, and nothing more is written or clicked.
// Its time in all spent (`budgetMs`) stops it there too, read at every answer and wait, so a page
// that blocks past the deadline gets no answer more before the timer runs (CodeRabbit on #398).
stopWaitsWhen(() => !!running && (running.report.halted || running.timeUp()));
// Fills the agent stopped before they began here (`run`: the panel's id for the fill; Stop can
// come while the panel still prepares, before fill() starts): such a fill halts as it starts.
const stoppedRuns = new Set();
// How long a fill that begins waits for one it stopped in its frame to end (fill).
const TAKEOVER_MS = 15000;
// The trace and wait tally belong to the fill through its final microtask, even when
// it returned before it had a running cursor. No other fill may start them meanwhile.
let filling = false;
/** @type {(() => boolean) | null} */
let retiring = null;

/** A Continue already pressed keeps its guard through the request, even across multiple builds.
 * @returns {boolean}
 */
export function isFilling() {
  if (retiring && !retiring()) retiring = null;
  return filling || !!retiring;
}

/** @param {(RaterKit & { dispose?: () => void, isFilling?: () => boolean }) | undefined} previous */
export function replaceKit(previous) {
  if (!previous) return;
  if (typeof previous.dispose === 'function') previous.dispose();
  else previous.stop?.();
  const pending = previous.isFilling ?? (() => !!previous.progress?.());
  if (pending()) retiring = pending;
}

// The page a fill left settled as it ended, on a page that waits on its server (Progressive): a
// helper (Add Vehicle, Cargo Van, View bill plan options) opened the next page and the fill's wait
// held until that page and its requests were done. The next fill, a moment later, finds the same page,
// its questions and nothing busy, so it waits for a short quiet only (`START_SETTLED_QUIET_MS`).
// Two Progressive recordings, 2026-11-04: on all such starts the page did nothing in the 400 ms.
let settledAt = null;
const SETTLED_FRESH_MS = 1500;

// The top frame's page as it is now: null where it can't be read (another origin's frame).
const topPageNow = () => {
  try {
    return pageAt(window.top.location);
  } catch {
    return null;
  }
};
const START_SETTLED_QUIET_MS = 100;
// This frame's kit and the filled lists it has sent rows of (progress).
const FRAME = Math.random().toString(36).slice(2);
const listIds = new WeakMap();
let lastListId = 0;
// `seen`: how many rows the panel has, by list (`list`: this frame's id and the filled list's
// own, which a rewrite of the list, an answer given again, changes). Only the rows after those
// are sent (`since`); a list the panel hasn't seen, whole.
export function progress(seen = null) {
  if (!running) return null;
  const all = running.report.filled;
  if (!listIds.has(all)) listIds.set(all, ++lastListId);
  const list = `${FRAME}:${listIds.get(all)}`;
  const had = Number(seen?.[list]) || 0;
  const since = had > 0 && had <= all.length ? had : 0;
  // Each row with its place on the page as the last round read it (`order`), so the panel lists the
  // answers and the items in the page's order.
  const placeOf = running.places ?? (() => null);
  // `source` too, so the live list tags an answer the agent's own default gave ("Your default"), as
  // the report does (audit 2026-11-07, LIVE-01).
  const rows = all
    .slice(since)
    .map((x) => ({
      key: x.key ?? null,
      label: x.label || x.name || '',
      shown: x.shown ?? '',
      standard: !!x.standard,
      source: x.source ?? null,
      stepId: x.stepId ?? null,
      path: x.path ?? null,
      otherStep: !!x.otherStep,
      order: placeOf(x),
    }));
  // The items judged so far (the fill's streamItems: one snapshot a round), only when the panel
  // doesn't have this round's (`seen['items@<frame>']`).
  const items = running.items ?? null;
  const fresh = !!items && Number(seen?.[`items@${FRAME}`]) !== items.at;
  // How far it has got on the page (audit 2026-11-07, LIVE-08): the questions judged and the fields
  // read so far. Answers can draw more, so the panel says it as "about".
  return {
    frame: FRAME,
    list,
    filled: all.length,
    since,
    rows,
    phase: running.phase ?? null, itemsAt: items?.at ?? 0,
    ...(fresh ? { items: items.list } : {}),
    judged: running.handled?.size ?? 0,
    seen: running.report.fields ?? 0,
  };
}
export function stop(run = null) {
  if (run != null && (!running || running.run !== run)) stoppedRuns.add(run);
  if (!running) return false;
  running.halt(STOP_HALT);
  return true;
}
// One run stopped, as Stop does, and no other (audit 2026-11-07, UX-03): the service worker's, for
// a fill whose panel went away (src/fill-watch.js). A fill another panel began since is left alone;
// one with that id that hasn't begun here yet halts as it starts.
export function stopRun(run) {
  if (run == null) return false;
  if (!running || running.run !== run) {
    stoppedRuns.add(run);
    return false;
  }
  return stop();
}

function noteSettled() {
  settledAt = { at: Date.now(), page: currentPage(), sig: signature() };
}

// Each report item's resolution, as the fill returns: the answer, how it was decided, why, and
// what it needs, from its list and its own fields (src/resolution.js itemResolution). The panel
// and the AI read it.
export function resolveItems(report, plan) {
  const values = new Map(plan.filter((s) => s.kind !== 'action').map((s) => [s.id, s.value]));
  for (const list of [...Object.keys(LIST_STATUS), 'checks']) {
    for (const x of report[list] ?? [])
      x.resolution = itemResolution(x, list, values.get(x.stepId));
  }
}

// ---------------------------------------------------------------------------------------------
// Public API

// Fills in rounds: each round re-reads the page, handles every step that now has a field, and
// on pages that talk to their server after each answer (ExtJS/Duck Creek) stops after one
// answer and waits. New questions that appear because of an answer get picked up next round.
// `skip`: field keys to leave alone (ones the agent changed; used by automatic follow-up fills).
// `doneActions`: button actions already clicked earlier in this quote.
// `replaceChoices`: a dropdown/radio/checkbox answer the page pre-selected (not the agent) is
// replaced when it differs from ours; agent changes are protected by `skip`.
// `visitedPages`: pages already seen in this quote (for actions that wait on a page).
// `advance`: { text, pages, exceptPages, steps, notWithin, byForm, quietMs } — when the page ends with nothing for
// the agent to look at (no unfamiliar required fields, nothing missing, nothing failed), click its
// Continue button. `pages`: only on these pages (Progressive's). `steps`: on a one-address
// application, only on these steps (GEICO's, up to Additional Business Info; AmWINS' before
// Underwriting). A carrier's advance always has one or the other (src/units.js advanceFor: without
// either, no Continue). `notWithin`: no button inside this. `byForm`: a step that shows
// several forms and lists in turn (GEICO's Vehicles: each unit's form, then the list) is continued
// per form and button, not once a step: `report.advanceKey` is the step, the button's words and the
// unit form on screen ("Vehicles@next@Id_YesNoPreQuoteHaveFullVinActivity_63452"), which
// `doneSteps` then holds. `quietMs`: on a page that isn't ExtJS, the page is quiet this long
// before Continue: a fill that gave answers waits for that before it ends (on `steps`) and answers
// what the page drew meanwhile, and a question drawn after that without an answer holds Continue.
// `batch`: for pages whose answers never wait on a server (AmWINS): every answer the round can
// see is given in one pass and checked on the spot, with one wait for the page per round
// instead of one per answer. What an answer reveals or redraws is picked up next round, and
// anything the page changes later is given again (see `refill`).
// `doneSteps`: steps of a one-address application (stepKey) already continued from: a step the
// agent goes back to is theirs, never continued again.
// `stopPages`: pages where the carrier has stopped the quote: nothing is filled or clicked there.
// `stopSteps`: steps of a one-address application that are the agent's (GEICO's MVR & CLUE), by
// name: the same, read from the page as the fill starts and again every round (the agent's Next
// changes the step without a new address).
// `units`: { active, count, bound } per list (vehicles, drivers, trailers): the unit the plan is
// for, how many the intake lists, and the unit forms earlier fills answered each unit on (form id
// -> index). A form that may be another unit's is held (report.unitHeld); one the plan gives an
// answer for is report.unitForm, for the panel to bind to the active unit.
// `skipBy` (form-scoped carriers: GEICO): the agent's edits by where they were made, { steps:
// { step: keys }, units: { list: keys } (the active units'), forms: { form id: keys }, stepUnits:
// { step: list } }. Each round skips, besides `skip`, those of the step and forms on screen
// (skipWhere).
// A plan kept to steps on a page whose step bar can't be read (stepKey '') does nothing there and
// reads nothing for its report (STEP_UNREAD_HALT, report.stepUnread).
// `takenBack` ({ steps, keys }: GEICO's Quote & Coverages): on those steps, a choice whose field
// key an earlier fill on this tab answered (keys) and that the page now shows otherwise was taken
// back by the page (GEICO puts its own coverage back when the agent backs out of a requote): kept
// and flagged, never given again, unless the agent asks to replace answers (`overwrite`).
// `hold` (the panel's "Check answers before Continue"): Continue is clicked only when `confirmed`
// is the page's `receipt()` as the agent approved it (Looks right) and still is; otherwise the
// report says `held`: 'check' (not approved yet) or 'changed' (the page changed since).
// A step with `waitFor` (a data-model name: GEICO's decoded year on a vehicle with a VIN) isn't
// answered while that question isn't drawn yet or is on the page without an answer: the page is
// still working it out, and its answer redraws the form (FL live run 2, 2026-10-21: the VIN decode
// cleared the vehicle type, distance and personal use the fill had just given; FL live run 3: GEICO
// draws the year only when its decode comes back, after them). It waits at most WAIT_MS, a round
// every WAIT_ROUND_MS, then is answered as before; a question waited out so is not waited for
// again. One that came in while the step waited is followed by AFTER_WAIT_QUIET_MS without a change
// on the page, then read again. A fill such a step was on the page for takes one more look at the
// end, once the page has gone quiet: an answer it gave that the page has cleared since is given
// again.
// A fill on a page with a step progress bar ends when the step on screen changes (stepKey): the
// rest of its plan is that step's, and the new step gets a fill of its own.
/**
 * @param {PlanStep[]} plan
 * @param {FillOptions} [options]
 * @returns {Promise<FillReport>}
 */
export async function fill(plan, options = {}) {
  // Opening an AmWINS application can put the dashboard in the back/forward cache.
  // Reply to executeScript before Chrome freezes its timers. The halted cursor keeps
  // its lock until it unwinds on Back, and no queued fill may start then either.
  let cached = false;
  return new Promise((resolve, reject) => {
    /** @param {PageTransitionEvent} event */
    const leaving = (event) => {
      if (!event.persisted) return;
      cached = true;
      stop();
      const report = emptyReport();
      report.halted = true;
      if (window === window.top) report.pageMoved = topPageNow();
      resolve(report);
    };
    window.addEventListener?.('pagehide', leaving);
    fillDocument(plan, options, () => cached)
      .finally(() => window.removeEventListener?.('pagehide', leaving))
      .then(resolve, reject);
  });
}

/**
 * @param {PlanStep[]} plan
 * @param {FillOptions} options
 * @param {() => boolean} cached
 * @returns {Promise<FillReport>}
 */
async function fillDocument(plan, options, cached) {
  // A panel that went away may have left a fill running. Stop it and wait until it
  // has released everything, including the trace. Recheck after each wake because
  // another waiting fill may have begun first (audit 2026-11-07, UX-03, #478).
  for (const end = Date.now() + TAKEOVER_MS; ; ) {
    if (cached() || isRetired()) {
      const report = emptyReport();
      report.halted = true;
      report.reason = STOP_HALT;
      return report;
    }
    if (!isFilling()) break;
    if (running && !running.report.halted) stop();
    if (Date.now() >= end)
      throw new Error('An earlier fill on this page is still ending. Fill again in a moment.');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  filling = true;
  try {
    return await tracedFill(plan, options, () => fillFrame(plan, options));
  } finally {
    filling = false;
  }
}

/**
 * @param {PlanStep[]} givenPlan
 * @param {FillOptions} frameOptions
 * @returns {Promise<FillReport>}
 */
async function fillFrame(givenPlan, frameOptions) {
  const {
    overwrite = false,
    maxRounds = 60,
    skip = [],
    keepMarks = false,
    doneActions = [],
    replaceChoices = false,
    visitedPages = [],
    advance = null,
    batch = false,
    doneSteps = [],
    stopPages = [],
    stopSteps = [],
    premiumPages = null,
    units = null,
    skipBy = null,
    takenBack = null,
    hold = false,
    confirmed = null,
    run = null,
    loadResultMs = LOAD_RESULT_MS,
    budgetMs = FILL_BUDGET_MS,
    deadline = null,
    filledBefore = [],
    expectPage = null,
    expectAddress = null,
    formUnit = null,
    givenBefore = {},
    pager = null,
    restarted = false,
    openDownloadInPanel = false,
  } = frameOptions;
  // The last helper's settled page, taken as this fill begins: one that returns early (another page,
  // a stop page or step) uses it up too, so a later fill can't take it for its own (review of #284).
  const left = settledAt;
  settledAt = null;

  // The route used for reports can represent more than one quote.
  let checkedUrl;
  const addressChanged = () => {
    if (!expectAddress) return false;
    let url;
    try { url = window.top.location.href; }
    catch { return false; } // Cross-origin frames rely on the panel's tab check.
    if (url === checkedUrl) return false;
    if (fillAddressKey(url) !== expectAddress) return true;
    checkedUrl = url;
    return false;
  };
  if (addressChanged()) return { ...emptyReport(), pageMoved: topPageNow() };
  const fillRun = prepareRun(givenPlan, {
    skip,
    skipBy,
    doneActions,
    visitedPages,
    expectPage,
    keepMarks,
    stopSteps,
    stopPages,
    filledBefore,
  });
  if (fillRun.early) return fillRun.early;
  const { state, plan, startPage, serverBacked, countAjax, halt, stalled } = fillRun;
  const source = adapter();
  // `phase`: what the fill is doing between answers, for the panel's live list and dock (progress):
  // null while it answers, else { name, what }: 'reading' the page as it begins, 'waiting' for the
  // page after an answer, a 'helper' it clicked (`what`: the button), the 'premium' it rates, or
  // 'continue'. Said so a fill waiting on GEICO's Recalculate doesn't read as stuck (2026-10-23).
  // Set below with the fill's deadline: whether its time is spent, halting it if so.
  const thisFill = {
    report: state.report,
    handled: state.handled,
    halt,
    run,
    phase: null,
    timeUp: () => false,
  };
  const phase = (name, what = null) => {
    thisFill.phase = name ? { name, what } : null;
  };
  // Its time in all (`budgetMs`): once it is spent, the fill stops as on Stop, its waits with it, and
  // the report says why (`outOfTime`). A fill begun again in its frame (below) keeps this one's end
  // (`deadline`), not a new budget.
  const ends = deadline ?? Date.now() + budgetMs;
  const outOfTime = () => {
    if (state.report.halted) return;
    halt(
      budgetMs === FILL_BUDGET_MS
        ? BUDGET_HALT
        : BUDGET_HALT.replace('5 minutes', `${Math.round(budgetMs / 1000)} s`),
    );
    state.report.outOfTime = true;
    // The budget can expire during the final button check, after blockers were collected.
    const blockers = (state.report.blockers ??= []);
    if (!blockers.includes(state.report.reason)) blockers.push(state.report.reason);
  };
  thisFill.timeUp = () => {
    if (Date.now() >= ends) outOfTime();
    // Normal page transitions are handled by the scheduler. An ID change on
    // the same route must also stop writes between two answers in one batch.
    if (!state.report.halted && addressChanged() && topPageNow() === state.topPage) {
      state.report.pageMoved = state.topPage;
      halt('The quote changed during the fill.');
    }
    return state.report.halted;
  };
  const budget = setTimeout(outOfTime, Math.max(0, ends - Date.now()));
  /** @type {(() => void) | undefined} */
  let releaseEditGuard;
  /** @type {EventListener | undefined} */
  let notePress;
  /** @type {Array<() => void>} */
  const releasePresses = [];
  running = thisFill;
  try {
    setHiddenOk(plan.filter((s) => s.hidden && s.selector).map((s) => s.selector));
    source.onRequest(countAjax);
    // Stopped by the agent before it began (the panel was still preparing): nothing is done.
    if (run != null && stoppedRuns.delete(run)) halt(STOP_HALT);
    // A real user edit during a fill must survive even while the recorder is paused: its field is
    // protected (also from this fill's later rounds) and the fill stops. The guard is on from before
    // the fill's first wait for the page, as the recorder is paused already then: an edit in that
    // wait (seconds, on a page waiting on its server) was neither the recorder's nor the guard's, and
    // the fill put its own choice over it (LEARN-07, 2026-11-07). It stays on until the fill returns,
    // so an edit during the wait before Continue stops that too.
    releaseEditGuard = guardEdits((key) => {
      state.skipKeys.add(key);
      if (!state.report.protectedKeys.includes(key)) state.report.protectedKeys.push(key);
      halt(EDIT_HALT);
    });
    phase('reading');
    // The page's own calls (pageBusy: Progressive's Ext.Ajax.isLoading) can throw in the fresh-page
    // check as in the wait: either way the fill lets go as it throws (CodeRabbit on #478).
    let settled;
    try {
      const sig = signature();
      // Blank/tile-only pages (no fields: MostCommonVehicles, MostCommonTrailers) and hidden tabs
      // (where Chrome suspends rAF and throttles timers) take the full 400 ms start settle rather
      // than reusing the previous page's quiet window, so post-render tile wiring finishes first.
      const visible = typeof document.visibilityState !== 'string' || document.visibilityState !== 'hidden';
      const fresh = !!left && serverBacked && visible && Date.now() - left.at < SETTLED_FRESH_MS && !pageBusy() && currentPage() === left.page && !!left.sig && sig === left.sig;
      settled = await settle({ quietMs: fresh ? START_SETTLED_QUIET_MS : 400, maxMs: 15000, why: 'start', since: !!sig && visible });
    } catch (e) { releaseEditGuard(); clearTimeout(budget); if (running === thisFill) running = null; throw e; }
    phase(null);
    // Stopped while the page settled: nothing was done.
    if (!settled || state.report.halted) {
      if (!settled) stalled('The page is still waiting on its server. Review and retry.');
      state.report.stepKey = stepKey();
      return state.report;
    }
    if (addressChanged()) {
      state.report.pageMoved = topPageNow();
      return state.report;
    }
    // A frame that turned into the top's page while the fill waited to begin: Arizona's business
    // type popup draws in a frame of its own, which showed Business Owner Info as the fill began there
    // and the popup a moment later (AZ live recording, 2026-11-05: that frame's fill found its page
    // gone and did nothing, and no fill came after it). The fill begins again on the page it shows
    // now, once.
    const restart =
      !restarted &&
      window !== window.top &&
      currentPage() !== startPage &&
      currentPage() === topPageNow();
    if (!restart) return await runPage();
  } finally {
    setHiddenOk([]);
    setFillUnits(null);
    if (running === thisFill) {
      running = null;
      clearTimeout(budget);
      releaseEditGuard?.();
    }
    if (notePress) document.removeEventListener('click', notePress, true);
    for (const release of releasePresses) release();
    source.offRequest(countAjax);
  }
  // Release the old frame's selectors and request callback before starting its replacement.
  return fillFrame(givenPlan, { ...frameOptions, restarted: true, deadline: ends });

  /** @returns {Promise<FillReport>} */
  async function runPage() {
    const page = watchPage(fillRun, premiumPages);
    notePress = page.notePress;
    const { snapshotPremium } = page;
    const snapshots = answerSnapshots(fillRun, formUnit, givenBefore);
    const { beforeClick } = snapshots;
    const options = {
      batch,
      overwrite,
      givenBefore,
      takenBack,
      replaceChoices,
      advance,
      doneSteps,
      maxRounds,
      loadResultMs,
      units,
      formUnit,
      pager,
    };

    function recordPress(a, button) {
      state.quiet = null;
      state.clicked.add(a.action);
      state.report.actions.push({
        id: a.action,
        text: buttonText(button).slice(0, 60) || (a.label ?? ''),
      });
      state.pendingAction = beforeClick(a);
      const trace = state.pendingAction.trace;
      snapshotPremium(premiumPages == null && !!a.needsPremium);
      return trace;
    }

    function noteAmbiguity() {
      // Log only, counts and flags: another separate button reads as Continue too. The press stays
      // `found`'s (the same page, nothing awaited since); read before `pressedAt`, never holding it.
      try {
        const ambiguous = advanceAmbiguity(advance.text, advance);
        if (ambiguous) state.report.ambiguousContinue = ambiguous;
      } catch {
        /* log only */
      }
    }

    // The scheduler decides when to act. Keep every page mutation here with the
    // active fill's deadline and progress reporting.
    /** @type {Cursor} */
    const cursor = {
      thisFill,
      phase,
      noteSettled,

      beginRound(round) {
        state.report.rounds = round + 1;
        phase(null);
      },

      turnPage(turn, unitGroups) {
        if (thisFill.timeUp()) return false;
        state.report.paged = unitGroups.paged;
        phase('helper', turn.text);
        pressButton(turn.el);
        return true;
      },

      announceHelper(thisRound) {
        if (thisRound.helperClicked) phase('helper', state.pendingAction?.label ?? state.report.actions.at(-1)?.text ?? null);
      },

      beginPremium() {
        phase('premium');
        const until = Date.now() + LOAD_MS;
        return until;
      },

      reportFailure(item, result, c) {
        state.report.failed.push({
          ...item,
          code: result.code ?? 'kit.uncoded',
          reason: result.reason,
          ...describe(c),
          ...(result.vanished ? { vanished: true } : {}),
        });
      },

      reopen(reopenBtn) {
        if (thisFill.timeUp()) return false;
        pressButton(reopenBtn);
        return true;
      },

      nudge(a, pair) {
        // Its time spent meanwhile: nothing more is written.
        if (thisFill.timeUp()) return false;
        state.nudged.add(a.action);
        delete state.report.premium;
        // A widget is picked again its own way (the page adapter's reselect), a field set again.
        const { widget } = pair.control;
        if (widget) adapter().reselect(widget, pair.control.el);
        else setNativeValue(pair.control.el, pair.control.el.value);
        return true;
      },

      openMenu(a, opener) {
        // Its time spent meanwhile: nothing more is clicked.
        if (thisFill.timeUp()) return false;
        state.openersTried.add(a.action);
        state.report.actions.push({ id: `${a.action}:menu`, text: buttonText(opener).slice(0, 60) });
        pressButton(opener);
        return true;
      },

      pressHelper(a, button) {
        // In MAIN world, clicking a target="_blank" link after an async fill lacks a user gesture so
        // Chrome's popup blocker swallows it (GEICO PA Print Quote Proposal). When `openDownloadInPanel`
        // is set, hand back the same-origin link URL instead of clicking in-page.
        const docUrl =
          openDownloadInPanel && a.verify === 'download' ? downloadLinkUrl(button) : null;
        // Its time spent meanwhile: nothing more is clicked.
        if (thisFill.timeUp()) return false;
        const trace = recordPress(a, button);
        if (docUrl) {
          noteOwnAction();
          state.report.openDocumentUrl = docUrl;
          kitTrace('press', { button: { text: buttonText(button).slice(0, 60) }, how: 'kit' });
        } else {
          const late = trace ? () => { trace.press = 'late'; } : null;
          const how = pressButton(button, { late, kit: a.kitClick });
          // The bridge emits the late event only on its fallback path. A normal
          // press leaves the once-listener attached until the cursor releases it.
          if (late && how === 'page')
            releasePresses.push(() => button.removeEventListener('rater-pressed-late', late));
          if (trace) trace.press = how;
        }
        return true;
      },

      // The end of a fill, once its rounds are over: what the page shows now is read once more, the
      // report is put together (items, blockers, what moved), and Continue is pressed when it may be.
      async finishFill(ready, reconcile) {
        if (ready) {
          // The last answer may still be redrawing part of the page (a new payment method reloads the
          // plan list): a Continue clicked meanwhile is lost. Let it finish first. `quietMs`: a page that
          // draws a question a moment after an answer (GEICO's USDOT record check) is waited for too,
          // unless the fill's own wait at the end of its rounds left it as it is now. Held for the agent's
          // check with nothing approved yet (`hold`), Continue isn't clicked: the wait is the page's, not
          // Continue's (the panel's dock read "Clicking Continue…" there: the review of PR #170).
          // On a page that waits on its server, the last answer's wait left nothing for this one in all
          // 17 of two recordings (Progressive, 2026-11-04): 250 ms is enough to see a late redraw.
          phase(hold && confirmed == null ? 'waiting' : 'continue');
          if (serverBacked) await settle({ quietMs: 250, maxMs: 6000, why: 'continue' });
          else if (advance.quietMs && state.quietSig !== signature())
            await settle({ quietMs: advance.quietMs, maxMs: 6000, why: 'continue', since: true });

          const candidate = approvedButton(
            fillRun,
            page,
            ready,
            reconcile,
            advance,
            doneSteps,
            hold,
            confirmed,
          );
          if (candidate && !thisFill.timeUp()) {
            const { button, key } = candidate;
            const text = cleanAdvanceLabel(buttonText(button)).slice(0, 40);
            noteAmbiguity();
            // On one-address applications (AmWINS) the side panel waits for the questions to change.
            state.report.signatureBefore = signature();
            // Stamped before the click so any request started by pressButton() has startTime >= pressedAt
            // regardless of click-handler duration, while pre-click requests stay < pressedAt (#590).
            const pressedAt = perfNow();
            snapshotPremium(premiumPages == null && state.report.premium !== undefined);
            pressButton(button);
            // Recorded once the press went out (on GEICO the page's world clicks a moment later, within
            // a second at most), never before it.
            state.report.advanced = text;
            if (advance.byForm) state.report.advanceKey = key;
            // On a page that waits on its server, Continue's request takes a second or more and the
            // button stays on screen meanwhile. A second Continue sent during it broke the quote
            // (Progressive, recording of 2026-11-04: the agent clicked it 0.7 s after the fill did;
            // Filings drew, then Progressive's error page). The fill lasts until the page is done
            // with it, so no follow-up fill starts on the page being left, and an agent's click on a
            // Continue meanwhile is not passed to the page (the maintainer, 2026-11-04).
            if (serverBacked && window === window.top) {
              await observeContinue(fillRun, page, advance, pressedAt, text, noteSettled);
            }
          }
        }
        resolveItems(state.report, plan);
        return state.report;
      },
    };
    return runRounds(fillRun, page, snapshots, options, cursor);
  }
}
