// Dispatch a manual fill and keep held pages bound to their intake.
import { planFor } from '../plan-for.js';
import { switchOn } from '../core/controls.js';
import { keepJournal } from '../core/journal.js';
import { retireAiOrigins } from '../core/origins.js';
import { state } from '../core/state.js';
import { runKit } from './kit.js';
import { flushPendingTextChanges } from '../usage/edits.js';
import { ensureRecorder, pageOf, tellRecorder } from '../usage/watch.js';
import { dropReports } from '../coordinator/reports.js';
import { fillContext, fillOptions, onQuotePage, pageMoved } from '../coordinator/options.js';
import { tabMaps } from '../coordinator/sessions.js';
import { showStopPage } from '../coordinator/stop.js';
import { stateIssue } from '../coordinator/state.js';
import { fillAddress } from '../../../src/shared/fill-address.js';
import { remarkAi } from '../assistant/pending.js';
import { fillSkip, fillSkipBy, hasAgentPageEdit, tabStep } from '../scope.js';
import { fillCurrent, fillErrorMessage, fillErrorText, staleFill } from '../fill-checks.js';
import { currentReportKey, reportKey, stopNoteFor } from '../report-model.js';
import { defaultsHold } from '../agent-defaults/store.js';
import { bindQuoteTab, portalHold, quoteOwnerIssue, releasePortal } from '../quote-owner.js';
import { pickListItem, noteMissingUnit } from './units.js';
import { continuedKey } from './documents.js';
import { followUps } from './follow.js';
import { rowFocus } from './focus.js';
import { liveReview } from './live.js';
import { manualChoice } from './answer.js';
import { rowActions } from './actions.js';
import { fillReport } from './report.js';

/**
 * @param {{
 *   openPdf: typeof import('../record.js').openPdf,
 *   showScreen: typeof import('../record.js').showScreen,
 *   fillProblem: typeof import('../coordinator.js').fillProblem,
 *   fillTimeline: typeof import('../coordinator.js').fillTimeline,
 *   logFill: typeof import('../coordinator.js').logFill,
 *   logFillError: typeof import('../coordinator.js').logFillError,
 *   notePageMoved: typeof import('../coordinator.js').notePageMoved,
 *   noteStaleFill: typeof import('../coordinator.js').noteStaleFill,
 *   recordLayout: typeof import('../coordinator.js').recordLayout,
 *   recount: typeof import('../coordinator.js').recount,
 *   rememberFill: typeof import('../coordinator.js').rememberFill,
 *   renderDock: typeof import('../coordinator.js').renderDock,
 *   renderSite: typeof import('../coordinator.js').renderSite,
 *   renderSteps: typeof import('../coordinator.js').renderSteps,
 *   runPendingPage: typeof import('../coordinator.js').runPendingPage,
 *   scheduleAutoFill: typeof import('../coordinator.js').scheduleAutoFill,
 *   scheduleLayout: typeof import('../coordinator.js').scheduleLayout,
 *   scrollBehavior: typeof import('../coordinator.js').scrollBehavior,
 *   showFinish: typeof import('../coordinator.js').showFinish,
 *   showOwnerNote: typeof import('../coordinator.js').showOwnerNote,
 *   showStateNote: typeof import('../coordinator.js').showStateNote,
 *   watchFill: typeof import('../coordinator.js').watchFill,
 *   runAssist: typeof import('../assistant.js').runAssist,
 * }} actions
 */
export function manualFill({ openPdf, showScreen, fillProblem, fillTimeline, logFill, logFillError, notePageMoved, noteStaleFill, recordLayout, recount, rememberFill, renderDock, renderSite, renderSteps, runPendingPage, scheduleAutoFill, scheduleLayout, scrollBehavior, showFinish, showOwnerNote, showStateNote, watchFill, runAssist }) {
  const { afterFill, assistAfterFill } = followUps({
    scheduleAutoFill,
    runAssist,
    fillProblem,
    fillPage,
  });
  const { settleNeed, toggleRow, showNextNeed } = rowFocus({
    recount,
    showScreen,
    renderDock,
    renderSteps,
    scrollBehavior,
  });
  const { checkItems, liveItems, liveFrames, noteLiveItems, answeredOnPage, lookRight, refreshAnswers } = liveReview({
    recount,
    toggleRow,
    settleNeed,
    fillPage,
  });
  const agentAnswer = manualChoice({
    renderSteps,
    runPendingPage,
    scheduleAutoFill,
    scheduleLayout,
    resumeHeldFill,
    settleNeed,
  });
  const rowActs = rowActions({
    recount,
    checkItems,
    settleNeed,
    openPdf,
    toggleRow,
    agentAnswer,
  });
  const { renderReport, appendRows } = fillReport({
    renderSteps,
    refreshAnswers,
    rowActs,
  });

  // The page whose opening fill a hold kept back (fillPage): the quote's defaults question (agent
  // defaults) or the tab's quote state (stateIssue), with the intake it was held for. Only that page
  // fills once the holds lift: never another page that happens to be in front, such as the last
  // client's quote left open when a new intake loads.
  /** @type {{ key: string, intake: any } | null} */
  let heldFill = null;

  // A hold lifted: the defaults question answered or the feature hidden, "<state> is right" (audit
  // 2026-11-07, FLOW-16: it lifted the hold and filled nothing), or what was going in when one lifted
  // (a fill, a pick from a row, an AI answer) has ended. The page whose own fill waited is filled as on
  // opening, once no hold is left, while it is still in front for the same intake, "Fill pages when they
  // open" is on and nothing has filled it since. A page filled before keeps its answers until the agent
  // fills it again.
  function resumeHeldFill() {
    const held = heldFill;
    if (!held || !state.intake || defaultsHold() || stateIssue() || state.filling || !state.tab?.carrier || !switchOn('autoPages', 'auto-pages') || !onQuotePage()) return;
    heldFill = null;
    if (held.intake !== state.intake || held.key !== currentReportKey() || state.reports.has(held.key)) return;
    fillPage({ auto: 'page' });
  }

  // A fill dropped because the panel moved to another tab before the kit was asked: its page's report
  // says so, rather than keeping what it said before, as if this fill had run there (CodeRabbit on
  // #410). An automatic one too: going back to the tab doesn't start it again (the recorder there
  // announces no page), so the agent fills it. An earlier fill's error on that report stays, since it
  // already says to fill again and a notice would hide it. A report made only for the notice is
  // `unfilled`: the page is still one no fill has answered, so the next fill there is its opening fill,
  // with its report, never a follow-up (`filledReport`; CodeRabbit on #410).
  /** @param {any} ctx */
  function noteTabLeft(ctx) {
    const key = reportKey(ctx.tabId, ctx.page, ctx.carrier, ctx.active ?? state.active);
    const before = state.reports.get(key);
    if (before?.error) return;
    fillProblem(ctx, ctx.auto
      ? 'You moved to another tab before this page’s automatic fill began. Nothing was filled or clicked; fill this page.'
      : 'You moved to another tab before the fill began. Nothing was filled or clicked; fill this page again.', 'notice');
    const made = state.reports.get(key);
    if (!before && made) made.unfilled = true;
  }

  // `auto`: 'page' when started because a new page opened (setting "Fill each new page").
  // `confirmed`: the page's receipt the agent approved with Looks right (lookRight).
  // `retried`: the second click of a Continue whose page stayed unchanged (watchNextStep): the step it is
  // for (its doneSteps key), logged as a retry only when this fill continued that step.
  /** @param {{ auto?: boolean | string, confirmed?: any, continuing?: boolean, retried?: string | false }} [options] */
  async function fillPage({ auto = false, confirmed = null, continuing = false, retried = false } = {}) {
    if (!state.tab) return;
    // The carrier stopped the quote on this page: nothing is filled or clicked, even on request.
    if (state.intake && stopNoteFor(state.tab?.carrier, pageOf(state.tab.url))) { showStopPage(); return; }
    // The tab's quote is for another state than the intake's: nothing is filled until the agent says
    // the state is right (or Fill anyway), on request or automatically (stateIssue).
    // A page's opening fill held so is kept for resumeHeldFill, as one the defaults question holds.
    if (state.intake && stateIssue()) {
      if (auto === 'page') heldFill = { key: currentReportKey(), intake: state.intake };
      showStateNote(); renderSteps(); return;
    }
    // agent defaults: nothing fills until the agent says whose defaults this quote takes (the card above).
    if (state.intake && defaultsHold()) {
      // A page's opening fill: kept for resumeHeldFill, to run once the agent answers.
      if (auto === 'page') heldFill = { key: currentReportKey(), intake: state.intake };
      renderSteps();
      return;
    }
    // The tab's quote wasn't started with this intake (quote-owner.js): maybe the last client's quote,
    // left open. Nothing fills there by itself; the agent's own Fill this page fills it for this client.
    if (auto && state.intake && quoteOwnerIssue()) { showOwnerNote(); renderSteps(); return; }
    // A tab a rater's logo opened (quote-owner.js openPortal): nothing fills there by itself.
    if (auto && portalHold()) { renderSteps(); return; }
    // A new page that opens while the previous one is still finishing its fill is filled right
    // after it (it used to be skipped: "it stopped here").
    // Kept with its tab: the fill running may be on another one (audit 2026-11-07, FLOW-07).
    if (state.filling && auto === 'page') { state.pagePending = { tabId: state.tab?.id, page: pageOf(state.tab?.url) }; return; }
    if (state.filling || state.closing || state.resetting || state.newQuoteFailed || !state.intake || !state.tab?.carrier || (auto && state.autoPaused)) return;
    // Back on a step that takes follow-ups only for new questions (newQuestionsOnlySteps) after its
    // fill: only the agent, or new questions, fill it again.
    if (auto && state.tab.carrier.newQuestionsOnlySteps?.includes(tabStep(state.tab.carrier)) && state.reports.get(currentReportKey())?.fields) return;
    // The carrier's portal pages outside a quote (Progressive's home / quote search) are never
    // filled, and the AI isn't asked about them.
    if (!onQuotePage()) {
      if (!auto) fillProblem({ tabId: state.tab.id, page: pageOf(state.tab.url), carrier: state.tab.carrier }, 'This is the portal. Open a quote, then fill.', 'notice');
      return;
    }
    if (!auto && state.autoPaused) { state.autoPaused = false; keepJournal(state.tab.id, { dropped: ['autoPaused'] }); }
    // The agent's own fill on a tab a rater's logo opened: theirs to fill from then on (quote-owner.js).
    if (!auto) releasePortal(state.tab.id);
    // Flush pending free-text edits before pickListItem may switch state.active or the fill exits early.
    flushPendingTextChanges();
    state.fillingKind = 'fill';
    state.filling = true;
    clearTimeout(state.autoTimer);
    state.autoDrawn = null;
    const { id: tabId, carrier } = state.tab;
    const page = pageOf(state.tab.url);
    // Looks right never replaces anything: the page is continued as the agent approved it. Nor does
    // the dock's Continue (W43-40).
    const overwrite = auto || confirmed || continuing ? false : switchOn('overwrite', 'overwrite');
    // Before any waiting: the agent may pick another vehicle or tab, or load another intake, while
    // the carrier works (fillContext; the view is taken there).
    const ctx = fillContext({ tabId, carrier, page, tabUrl: state.tab.url, auto, overwrite, asked: !auto && !confirmed });
    if (retried) ctx.retried = retried;
    // `filling` is this fill's from here (nothing awaited since it was taken): only it lets go of it.
    state.fillingLock = ctx.run;
    let plan;
    // Preparing the fill (the list's pick saved, the plan for it) can fail too (a storage write
    // refused): filling then ends here, rather than staying on with the dock's Fill disabled until the
    // panel is reloaded (audit 2026-11-07, FLOW-04).
    try {
      await pickListItem(carrier, page, ctx);
      // The agent moved to another tab while the list was read: that tab's page waiting is filled now.
      // A fill the tab switch dropped says so on its page (noteTabLeft), as one dropped later does.
      if (state.closing || staleFill(ctx) || state.tab?.id !== tabId) {
        if (state.fillingLock === ctx.run) { state.fillingLock = null; state.filling = false; }
        renderSite();
        if (!state.closing && !staleFill(ctx)) noteTabLeft(ctx);
        runPendingPage(ctx);
        resumeHeldFill();
        return;
      }
      // The list page may have picked the next vehicle or driver: the plan is for that one.
      ctx.active = { ...state.active };
      // And the unit it adds, if any (pickUnitToAdd): the chooser's answer and the add helpers.
      plan = planFor(ctx.intake.record, carrier, ctx.adding ? { ...ctx.active, adding: ctx.adding } : ctx.active);
    } catch (e) {
      if (state.fillingLock === ctx.run) { state.fillingLock = null; state.filling = false; }
      renderSite();
      if (staleFill(ctx)) { noteStaleFill(ctx); runPendingPage(ctx); resumeHeldFill(); return; }
      // The list page may have moved the tab to another unit before the failure (pickUnitForm): the
      // problem is said under the one its tab has selected now.
      ctx.active = { ...tabMaps(tabId).active };
      tabMaps(tabId).autoPaused = true;
      logFillError(ctx, e);
      const detail = fillErrorText(ctx, e);
      fillProblem(ctx, `Filling couldn’t start: fill again, or reload the panel if it happens again.${detail ? ` (${detail})` : ''}`);
      runPendingPage(ctx);
      resumeHeldFill();
      return;
    }
    // The page view lists the answers as they go in and the dock has Stop; the new report replaces
    // the last one when it comes (kept until then, in case this fill stops before it gets anywhere).
    const canDispatch = () => !state.closing && !state.resetting && fillCurrent(ctx)
      && fillAddress(state.tab.url) === fillAddress(ctx.tabUrl);
    state.fillingFor = { run: ctx.run, tabId, carrier, canDispatch, key: reportKey(tabId, page, carrier, ctx.active), filled: 0, rows: [], stopping: false,
      // How it was asked and its page, for the developer recording's fill marker (core.js, REC-01).
      how: auto ? String(auto) : confirmed ? 'looks-right' : continuing ? 'continue' : 'agent', page };
    const unwatch = watchFill(ctx);
    renderSteps();
    const started = Date.now();
    let assistFrames = null;
    let followUp = false;
    // Our own fills aren't the agent's changes: pause the recorder while filling.
    try {
      await ensureRecorder();
      await tellRecorder('pause', tabId);
      await retireAiOrigins({ tabId, tabUrl: ctx.tabUrl, intake: ctx.intake, carrier });
      if (staleFill(ctx)) { noteStaleFill(ctx); return; }
      if (!fillCurrent(ctx)) { noteTabLeft(ctx); return; }
      // The agent's edits on this page as the fill's tab holds them (retiring AI picks may just
      // have released some), never the tab in front.
      // Stopped while the panel prepared: the kit isn't asked to fill at all.
      if (state.fillingFor?.run === ctx.run && state.fillingFor.stopping) {
        tabMaps(tabId).autoPaused = true;
        fillProblem(ctx, 'You stopped the fill. Nothing was filled or clicked.', 'notice');
        return;
      }
      // The tab moved on to another page while the panel prepared: that one isn't filled with this
      // page's plan (the kit checks again as it starts: `expectPage`).
      if (await pageMoved(ctx)) { notePageMoved(ctx); return; }
      // Continue's switch as now, nothing awaited before the kit gets it; the add clicks follow it.
      ctx.settings.autoAdvance = switchOn('autoAdvance', 'auto-advance');
      if (ctx.adding) {
        ctx.adding = { ...ctx.adding, click: !!(ctx.settings.autoPages || ctx.settings.autoAdvance || ctx.asked) };
        plan = planFor(ctx.intake.record, carrier, { ...ctx.active, adding: ctx.adding });
      }
      const skipBy = fillSkipBy(tabMaps(tabId).agentKeys, ctx.page, carrier, ctx.active);
      // An answer the page took back (keepTakenBack: GEICO's Quote & Coverages) is kept and flagged
      // by the agent's Fill this page too, as by an automatic fill (fillOptions' `takenBack`): what
      // the extension didn't write may be the agent's (the maintainer, 2026-11-07, in place of giving
      // it again, 2026-10-21). Replace existing answers still gives it again.
      // The intake changed or was corrected during that wait (`pageMoved`), or the panel moved to
      // another tab: nothing is filled, and each is said as what it is.
      if (staleFill(ctx)) { noteStaleFill(ctx); return; }
      if (!fillCurrent(ctx)) { noteTabLeft(ctx); return; }
      if (state.closing || state.resetting) return;
      if (!canDispatch()) { notePageMoved(ctx); return; }
      const editedOnPage = !!auto && hasAgentPageEdit(tabMaps(tabId), ctx.page, carrier, tabStep(carrier, tabId), { active: ctx.active });
      const options = fillOptions(carrier, { overwrite, skip: fillSkip(tabMaps(tabId).agentKeys, ctx.scope, ctx.page, carrier), ...(skipBy ? { skipBy } : {}), ...(confirmed ? { confirmed } : {}), run: ctx.run, expectPage: ctx.page }, ctx.settings.autoAdvance && !editedOnPage, ctx.active, ctx.unitsListed, ctx);
      const results = await runKit(tabId, carrier, (p, o) => globalThis.__raterKit?.fill(p, o), [plan, options]);
      // The intake changed meanwhile: the page holds the earlier one's answers (fillContext).
      if (staleFill(ctx)) { noteStaleFill(ctx); return; }
      if (results.some((r) => r.result?.pageMoved) || results.some((r) => r.frameId === 0 && r.result == null)) { notePageMoved(ctx, results); return; }
      // Filled with this intake (and the fill went through): this tab's layouts may be taken.
      state.layoutReadyTabs.add(tabId);
      // And its quote is this intake's (the agent's Fill this page on another intake's quote too).
      bindQuoteTab(tabId, ctx.intake.intakeId, ctx.tabUrl);
      noteMissingUnit(results, ctx);
      const frames = results.map((r) => r.result).filter(Boolean);
      const retrying = rememberFill(frames, ctx);
      tabMaps(tabId).autoPages.add(page);
      followUp = afterFill(frames, ctx);
      // AmWINS' next step at the same address: its own first Continue isn't the retry.
      if (ctx.retried && continuedKey(frames, page, carrier, ctx.active) !== ctx.retried) ctx.retried = false;
      logFill(ctx, frames, results, started, plan);
      // The report is its own tab's: kept for it when the agent has moved to another tab meanwhile.
      // Stopped by the agent before the kit was done (a frame halted): said so, and the dock offers to
      // fill the rest.
      renderReport(frames, { ...ctx, plan, retrying, leftOut: !!results.leftOut, stopped: state.fillingFor?.run === ctx.run && !!state.fillingFor.stopping && frames.some((f) => f.halted) });
      if (!fillCurrent(ctx)) return;
      recordLayout(page);
      assistFrames = frames;
    } catch (e) {
      if (e?.kitCancelled) return;
      if (staleFill(ctx)) { noteStaleFill(ctx); return; }
      tabMaps(tabId).autoPaused = true;
      // The message may quote the page, so it's redacted with the origin intake.
      fillProblem(ctx, fillErrorMessage(ctx, e));
      // Its timeline read before `finally` resumes the recorder or starts the next fill, which empties
      // the kit's ring (traceReset); a second at most (CodeRabbit on #431).
      logFillError(ctx, e, await fillTimeline(ctx));
    } finally {
      unwatch();
      // Only while `filling` is still this fill's. One an intake change let go of (stopFillFirst: it
      // never answered Stop) ends beside whatever holds it since: it neither lets go of that one's
      // lock nor resumes the recorder under it (ensureRecorder resumes one left paused).
      const held = () => state.fillingLock === ctx.run;
      if (held() || !state.filling) await tellRecorder('resume', tabId);
      // The calls that gave up on a frame of this tab (noteFrameTimeout), logged once with this fill's run.
      const gaveUp = state.frameTimeouts?.get(tabId);
      if (gaveUp?.size) { state.frameTimeouts.delete(tabId); logFillError(ctx, `frame timeout: ${[...gaveUp].join(', ')}`); }
      if (held()) { state.fillingLock = null; state.filling = false; }
      if (state.fillingFor?.run === ctx.run) state.fillingFor = null;
      // Steps continued, pages filled, a pause: kept for the panel opened again (FLOW-06).
      keepJournal(tabId);
      renderSite();
      // The page in front, which this fill wasn't for, gets its own fill: one this tab moved on to, or
      // one that opened on the tab the agent moved to meanwhile, however this fill ended.
      runPendingPage(ctx);
      // A page a hold kept back, whose hold lifted while this ran.
      resumeHeldFill();
    }
    if (!fillCurrent(ctx)) return;
    // The agent's next step is the page's answers: in view (showFinish).
    // An automatic fill too: the agent sees what it filled and what's left, as after their own.
    showFinish({ auto: !!auto });
    runPendingPage(ctx);
    await remarkAi({ tabId, page, carrier });
    if (!fillCurrent(ctx)) return;
    if (assistFrames && !assistFrames.some((f) => f.halted)) assistAfterFill(assistFrames, { tabId, page, carrier }, followUp);
  }

  async function clearMarks() {
    if (!state.tab?.carrier) return;
    await runKit(state.tab.id, state.tab.carrier, () => globalThis.__raterKit?.clear());
    const key = currentReportKey();
    dropReports((entry) => entry.key === key);
    renderSite();
  }

  return { afterFill, answeredOnPage, appendRows, assistAfterFill, checkItems, clearMarks, fillPage, liveFrames, liveItems, lookRight, noteLiveItems, refreshAnswers, renderReport, resumeHeldFill, rowActs, showNextNeed, toggleRow };
}
