// @ts-check
// Run automatic fills and stop an in-progress fill before the intake changes.
import { fillAddress } from '../../src/shared/fill-address.js';
import { planFor } from './plan-for.js';
import { quotedCarrierPolicy } from '../../src/util.js';
import { knownStep } from '../../src/usage.js';
import { isStandard } from '../../src/resolution.js';
import * as usage from '../usage-log.js';
import { switchOn } from './core/controls.js';
import { keepJournal } from './core/journal.js';
import { retireAiOrigins } from './core/origins.js';
import { state } from './core/state.js';
import { checkShown, clientRecord, renderDock, showScreen } from './record/client.js';
import { pageOf, tellRecorder } from './usage/watch.js';
import { manualFill } from './fill/dispatch.js';
import { intakeAssistance } from './assistant/requests.js';
import { guardedApproval } from './assistant/approval.js';
import { pageAssistance } from './assistant/page.js';
import { noteMissingUnit, pickListItem } from './fill/units.js';
import { runKit } from './fill/kit.js';
import { fillSkip, fillSkipBy, formScoped, hasAgentPageEdit, tabStep } from './scope.js';
import { fillCurrent, fillErrorMessage, staleFill, stepOfResults } from './fill-checks.js';
import { answerSources, groupRows, reportKey, stopNoteFor } from './report-model.js';
import { defaultsHold, isOwnDefault } from './agent-defaults/store.js';
import { announce } from './announce.js';
import { bindQuoteTab, portalHold, quoteOwnerIssue } from './quote-owner.js';
import { tabMaps } from './coordinator/sessions.js';
import { fillOptions, fillContext, pageMoved } from './coordinator/options.js';
import { filledReport, reportShown } from './coordinator/reports.js';
import { noteFillPremium } from './coordinator/premium.js';
import { showStopPage } from './coordinator/stop.js';
import { stateIssue } from './coordinator/state.js';
import { quoteSteps } from './coordinator/steps.js';
import { fillProgress } from './coordinator/progress.js';
import { fillEvidence } from './coordinator/evidence.js';
import { quoteSite } from './coordinator/site.js';
import { quoteLayouts } from './coordinator/layouts.js';
import { fillQueue } from './coordinator/queue.js';
import { fillResults } from './coordinator/results.js';

// The maintainer's Continue decisions are implemented in coordinator/continue.js.
// 2026-11-07 (the maintainer, ENG-01) applies to pages where the extension does not continue.
// 2026-10-23 (the maintainer) covers Continue after a manual update without replacing answers.
// The 2026-10-25 chime in coordinator/sound.js marks the TNI finish point chosen by the maintainer
// and keeps the maintainer's 2026-11-10 default for the turn cue.

// Which rules this copy fills with, on every fill_run: the rule files' fingerprint (rulesHash in
// scripts/lib/rules-fingerprint.mjs), stamped here by the panel's build from the files it bundles
// (scripts/lib/package.mjs rulesPlugin). Null where the panel runs unbuilt (the tests, the
// preview); then the run carries none.
const RULES_VERSION = null;
const rulesVersion = RULES_VERSION;
// Each carrier's own fingerprint, { carrier id: fingerprint } (src/usage.js carrierRuleFiles;
// audit 2026-11-07, CARR-14), stamped the same way; on fill_run and fill_error as `carrierRules`.
const CARRIER_RULES = null;
/** @param {string | undefined} id */
const carrierRulesOf = (id) => (/** @type {Record<string, string> | null} */ (CARRIER_RULES))?.[id ?? ''] ?? undefined;
// The same fingerprint, for a developer recording's manifest.
const rulesFingerprint = () => rulesVersion;

// Carrier notes in coordinator/site.js retain TNI's 2026-10-26 decisions on existing
// insurance, including W44-27, R9, T10 and the policy-type exception in question 18.

const { renderSteps, recount, fillProblem, showPast, showFinish, scrollBehavior } = quoteSteps({
  checkShown, renderDock, showScreen,
});
const { watchFill, stopFill } = fillProgress({ renderSteps });
const { logFill, logFillError, fillTimeline, noteStaleFill, notePageMoved } = fillEvidence({
  rulesVersion, carrierRulesOf, fillProblem,
});
const { renderSite, showOwnerNote, showStateNote, noteQuoteState, seedQuoteState, dismissState } = quoteSite({
  quotedCarrierPolicy, renderSteps,
  renderWarnings: () => client.renderWarnings(),
  resumeHeldFill: () => manual.resumeHeldFill(),
  openPdf: (target) => client.openPdf(target),
});
const { cancelLayouts, holdLayouts, recordLayout, scheduleLayout, intakeEdited } = quoteLayouts({
  showStateNote, renderSite,
});
const { scheduleAutoFill, runPendingPage } = fillQueue({ autoFill, fillPage: (options) => manual.fillPage(options) });
const rememberFill = fillResults({ scheduleAutoFill, noteQuoteState });

// Cross-controller calls happen only in response to an edit, a fill or a page event.
// Each callback closes over the same controllers regardless of the entry imported first.
const client = clientRecord({
  renderSite, renderSteps, scrollBehavior, intakeEdited, scheduleLayout,
  refreshAnswers: () => manual.refreshAnswers(),
  applyCheckChoice: (index, choice) => assistant.applyCheckChoice(index, choice),
  claimsTextEdited: (intake) => assistant.claimsTextEdited(intake),
  ntlAnswerEdited: (intake, path) => assistant.ntlAnswerEdited(intake, path),
  ntlCargoEdited: (intake) => assistant.ntlCargoEdited(intake),
  ntlPrimaryEdited: (intake) => assistant.ntlPrimaryEdited(intake),
  reviewClaimsBox: (options) => assistant.reviewClaimsBox(options),
  reviewDriverGender: (options) => assistant.reviewDriverGender(options),
});
const assistant = intakeAssistance(client);
const applyAi = guardedApproval({
  renderSteps,
  runPendingPage,
  scheduleAutoFill, scheduleLayout, resumeHeldFill: () => manual.resumeHeldFill(),
});
const runAssist = pageAssistance({
  applyAi, openSettings: client.openSettings, recount, renderSteps,
  fillPage: (options) => manual.fillPage(options),
});
const manual = manualFill({
  openPdf: client.openPdf, showScreen, runAssist, fillProblem, fillTimeline, logFill,
  logFillError, notePageMoved, noteStaleFill, recordLayout, recount, rememberFill,
  renderDock, renderSite, renderSteps, runPendingPage, scheduleAutoFill, scheduleLayout,
  scrollBehavior, showFinish, showOwnerNote, showStateNote, watchFill,
});
const { afterFill, appendRows, assistAfterFill, fillPage, renderReport, resumeHeldFill } = manual;

// Before the intake is replaced or cleared (Change file, a PDF dropped, Clear this client): a fill
// running on any tab is stopped as Stop does (stopFill: the answer going in finishes, nothing more
// is filled or clicked), and waited for, up to FILL_END_MS, as a panel giving way does (giveWay), so
// none of the earlier intake's answers go in after the agent moved on. Its results come back for the
// intake it filled from. A fill that only gets its tab's word (`fillingFor`) while this waits is
// stopped then. One still stuck after the wait is abandoned (`filling = false`) so Clear, Change
// file, and loading a new intake are never blocked behind a dead fill; its late results are still
// dropped as stale (staleFill). The caller holds `resetting`, so no fill starts meanwhile.
const FILL_END_MS = 4000;
async function stopFillFirst() {
  if (state.filling) state.clientNote = 'Stopping the fill\u2026';
  for (const end = Date.now() + FILL_END_MS; state.filling && Date.now() < end;) {
    if (state.fillingFor && !state.fillingFor.stopping) await stopFill();
    await new Promise((r) => setTimeout(r, 100));
  }
  if (state.filling) {
    // Said in the usage log as it happens, with its fill's run and the calls that gave up on a frame
    // of its tab (noteFrameTimeout): the fill let go of may never end, and one that does ends as any
    // stale fill.
    const f = state.fillingFor;
    const carrier = f?.carrier ?? state.tab?.carrier;
    const tabId = f?.tabId ?? state.tab?.id;
    const gaveUp = state.frameTimeouts?.get(tabId);
    if (gaveUp?.size) state.frameTimeouts.delete(tabId);
    if (carrier && !carrier.practice) {
      usage.log({ type: 'fill_error', carrier: carrier.id, page: f?.page ?? pageOf(state.tab?.url), ...(f?.run ? { run: f.run } : {}),
        error: `let go: ${state.fillingKind ?? 'fill'} still going ${FILL_END_MS} ms after ${f?.stopping ? 'Stop and ' : ''}an intake change${gaveUp?.size ? ` (frame timeout: ${[...gaveUp].join(', ')})` : ''}` });
    }
    // Let go of for its holder (`fillingLock`), which lets go of nothing when it ends.
    state.fillingLock = null;
    state.filling = false;
    state.fillingFor = null;
    if (typeof renderSteps === 'function') renderSteps();
  }
}

async function autoFill(page) {
  // New questions drawn (scheduleAutoFill), used by this fill only: never left for a later one,
  // which may follow an answer.
  const drawn = state.autoDrawn === page;
  state.autoDrawn = null;
  // The tab, its quote owner and the user's holds can change while the list is read.
  const blocked = () =>
    state.autoPaused || state.closing || state.resetting || state.newQuoteFailed || !state.intake ||
    !switchOn('autoFollowUps', 'auto-followups') || !state.tab?.carrier || pageOf(state.tab.url) !== page ||
    stopNoteFor(state.tab.carrier, page) || stateIssue() || defaultsHold() || quoteOwnerIssue() || portalHold();
  if (state.filling || blocked()) return;
  const { id: tabId, carrier } = state.tab;
  // A page or step without a report yet is new, not a follow-up: the agent moved to AmWINS' next
  // step themselves (same address, new questions). It's filled as a new page, with its report.
  if (!filledReport(reportKey(tabId, page, carrier))) { fillPage({ auto: 'page' }); return; }
  const stepBefore = state.tabSteps?.get(tabId);
  // A step the carrier redraws on every answer (GEICO's Quote & Coverages: newQuestionsOnlySteps)
  // is filled when it opens, on Fill this page, and when it draws new questions (the cargo
  // section's), never after an answer or a redraw.
  if (carrier.newQuestionsOnlySteps?.includes(stepBefore) && !drawn) return;
  // Before any waiting: the agent may pick another vehicle or tab, or load another intake, while
  // the carrier works (fillContext; the view is taken there).
  const ctx = fillContext({ tabId, carrier, page, tabUrl: state.tab.url, auto: true });
  const stillEligible = () =>
    fillCurrent(ctx) && !blocked() && state.tab.carrier.id === carrier.id &&
    fillAddress(state.tab.url) === fillAddress(ctx.tabUrl) && state.tabSteps?.get(tabId) === stepBefore;
  await pickListItem(carrier, page, ctx);
  if (!stillEligible()) return;
  // A fill the agent started while the list was read (Fill this page, Looks right) goes first;
  // this one follows it rather than running beside it.
  if (state.filling) { state.autoPending = true; if (drawn) state.autoDrawn = page; return; }
  state.fillingLock = ctx.run;
  state.fillingKind = 'fill';
  state.filling = true;
  state.autoPending = false;
  // The dock's buttons wait while it runs (`busy`), from now, not from its first answer.
  renderSteps();
  const started = Date.now();
  let assistFrames = null;
  let followUp = false;
  // The page moved on before the fill began (pageMoved): the page in front gets its fill after this.
  let moved = false;
  let unwatch = () => {};
  try {
    await tellRecorder('pause', tabId);
    await retireAiOrigins({ tabId, tabUrl: ctx.tabUrl, intake: ctx.intake, carrier });
    if (staleFill(ctx)) { noteStaleFill(ctx); return; }
    if (!stillEligible() || state.fillingLock !== ctx.run) return;
    // The list page may have picked the next vehicle or driver: the plan is for that one.
    ctx.active = { ...state.active };
    // A unit no fill has a report for yet (the one the list added, or the next one's form): its
    // report is shown, as a new step's is (FL live run 6, 2026-10-21: vehicles 2 and 3 were filled by
    // follow-ups while the panel still showed the answers of the vehicle before).
    const unseen = !state.reports.has(reportKey(tabId, page, carrier, ctx.active, stepBefore));
    const skip = fillSkip(tabMaps(tabId).agentKeys, ctx.scope, ctx.page, carrier);
    const skipBy = fillSkipBy(tabMaps(tabId).agentKeys, ctx.page, carrier, ctx.active);
    const editedOnPage = hasAgentPageEdit(tabMaps(tabId), ctx.page, carrier, tabStep(carrier, tabId), { active: ctx.active });
    // The tab moved on to another page meanwhile: that one gets its own fill (fillPage).
    if (await pageMoved(ctx)) { moved = true; notePageMoved(ctx); return; }
    // Continue's switch as now, nothing awaited before the kit gets it; the add clicks follow it.
    ctx.settings.autoAdvance = switchOn('autoAdvance', 'auto-advance');
    if (ctx.adding) ctx.adding = { ...ctx.adding, click: !!(ctx.settings.autoPages || ctx.settings.autoAdvance || ctx.asked) };
    const plan = planFor(ctx.intake.record, carrier, ctx.adding ? { ...ctx.active, adding: ctx.adding } : ctx.active);
    if (!stillEligible() || state.fillingLock !== ctx.run) return;
    const options = fillOptions(carrier, { overwrite: false, skip, ...(skipBy ? { skipBy } : {}), keepMarks: true, run: ctx.run, expectPage: ctx.page }, ctx.settings.autoAdvance && !editedOnPage, ctx.active, ctx.unitsListed, ctx);
    // Its answers listed as they go in, as a fill the agent asked for, from the first one in (`auto`:
    // a follow-up that answers nothing never replaces the report; W43-42, 2026-10-22: a 29-second
    // automatic fill showed nothing until it ended).
    state.fillingFor = { run: ctx.run, tabId, carrier, key: reportKey(tabId, page, carrier, ctx.active), filled: 0, rows: [], canDispatch: stillEligible, stopping: false, how: 'follow-up', page, auto: true, started: Date.now() };
    unwatch = watchFill(ctx);
    const results = await runKit(tabId, carrier, (p, o) => globalThis.__raterKit?.fill(p, o), [plan, options]);
    if (staleFill(ctx)) { noteStaleFill(ctx); return; }
    if (results.some((r) => r.result?.pageMoved) || results.some((r) => r.frameId === 0 && r.result == null)) { moved = true; notePageMoved(ctx); return; }
    // Filled with this intake: the tab's quote is this client's, so its layouts may be taken.
    // Only once the fill went through; a fill that failed proves nothing about the page.
    state.layoutReadyTabs.add(tabId);
    bindQuoteTab(tabId, ctx.intake.intakeId, ctx.tabUrl);
    noteMissingUnit(results, ctx);
    const frames = results.map((r) => r.result).filter(Boolean);
    const retrying = rememberFill(frames, ctx);
    followUp = afterFill(frames, ctx);
    const hasWarnings = frames.some((f) => f.unknown?.length);
    // Held for the agent's check (Check answers before Continue): Looks right is in its report. A
    // unit form held as maybe another vehicle's or driver's (pagekit unitHeld) is said there too:
    // a quiet follow-up would leave the agent looking at the last form's report.
    const held = frames.some((f) => f.held || f.unitHeld);
    // Continue or a helper not clicked for something open over it on the page (pagekit `covered`,
    // `coveredHelpers`): said in the report, which a quiet follow-up wouldn't show.
    const covered = frames.some((f) => f.covered || f.coveredHelpers?.length);
    // Stopped by the agent: said as a stop, not as an error (as fillPage does).
    const stopped = state.fillingFor?.run === ctx.run && !!state.fillingFor.stopping && frames.some((f) => f.halted);
    // A frame of the page left out of the fill (runKit `leftOut`): said in the report, as `covered`.
    const leftOut = !!results.leftOut;
    const current = fillCurrent(ctx);
    // The page showed another step than the panel knew (the recorder's step came late): a new
    // step, with a report of its own, as above.
    const step = carrier.layoutSteps ? stepOfResults(carrier, results) : null;
    const newStep = !!step && step !== stepBefore && !state.reports.has(reportKey(tabId, page, carrier, ctx.active, step));
    // The fill whose helper this follows up held Luna back for it.
    const rendered = current && (newStep || unseen || held || covered || leftOut || state.autoPaused || hasWarnings || state.assistPage === page);
    if (rendered) { renderReport(frames, { ...ctx, plan, retrying, stopped, leftOut }); assistFrames = frames; }
    if (current && (newStep || unseen || held || covered || leftOut)) showFinish({ auto: true });
    // This step's answers only: another step's hidden fields filled again (otherStep) aren't its.
    const added = frames.flatMap((f) => f.filled).filter((x) => !x.otherStep);
    const n = added.length + frames.reduce((k, f) => k + (f.actions?.length ?? 0), 0);
    if (n || hasWarnings || frames.some((f) => f.filled.length)) {
      logFill(ctx, frames, results, started, plan);
      if (n && current && !rendered && reportShown()) {
        // Listed with the page's answers, marked new, and counted in step 2.
        // With their sources and groups as the report has them (answerSources, groupRows).
        const rctx = { tabId, page, carrier };
        const { fromOf, groupOf, ticks, editedBy } = answerSources(plan);
        const answers = groupRows(added.map((x) => ({ label: x.label || x.name, value: x.shown ?? '', standard: isStandard(x, 'filled'), own: isOwnDefault(x, 'filled'), path: x.path, from: fromOf.get(x.stepId), edited: editedBy(x.path, fromOf.get(x.stepId)), group: groupOf.get(x.stepId), stepId: x.stepId, answer: true, key: x.key, field: x.label ?? null, q: x.q ?? null })), ticks);
        appendRows([...answers, ...frames.flatMap((f) => f.actions ?? []).map((a) => ({ label: 'Clicked', value: a.text || a.id, kind: 'clicked' }))], rctx);
        state.reportFor.filled = (state.reportFor.filled ?? 0) + answers.filter((row) => row.answer).length;
        renderSteps();
        announce(`Filled ${n} follow-up question${n === 1 ? '' : 's'} automatically.`);
      }
      if (current) recordLayout(page);
    // A follow-up that answered nothing is logged when it says something of Continue: held, none,
    // not listed, or pressed with another Continue on the page (`ambiguousContinue`, weekly review).
    } else if (ctx.listNote || frames.some((f) => f.advanceDue || f.held || f.unlisted || f.ambiguousContinue)) logFill(ctx, frames, results, started, plan);
    else noteFillPremium(ctx, frames, results);
  } catch (e) {
    if (e?.kitCancelled) return;
    if (staleFill(ctx)) { noteStaleFill(ctx); return; }
    tabMaps(tabId).autoPaused = true;
    // The message may quote the page, so it's redacted with the origin intake. A Stop the page
    // didn't answer is said as that (runKit).
    fillProblem(ctx, e?.stopUnanswered ? fillErrorMessage(ctx, e) : 'Automatic filling paused after an error. Check the page, then fill again.');
    // Its timeline read before `finally` resumes the recorder or starts the next fill, which empties
    // the kit's ring (traceReset); a second at most (CodeRabbit on #431).
    logFillError(ctx, e, await fillTimeline(ctx));
  } finally {
    unwatch();
    // Only while `filling` is still this fill's (as fillPage's `finally`: an intake change may have
    // let go of it, stopFillFirst).
    const held = () => state.fillingLock === ctx.run;
    if (held() || !state.filling) await tellRecorder('resume', tabId);
    // The calls that gave up on a frame of this tab (noteFrameTimeout), logged once with this fill's run.
    const gaveUp = state.frameTimeouts?.get(tabId);
    if (gaveUp?.size) { state.frameTimeouts.delete(tabId); logFillError(ctx, `frame timeout: ${[...gaveUp].join(', ')}`); }
    if (held()) { state.fillingLock = null; state.filling = false; }
    if (state.fillingFor?.run === ctx.run) state.fillingFor = null;
    keepJournal(tabId);
    renderSteps();
    // A follow-up asked for while this ran: this page's, or the tab's the agent moved to meanwhile (a
    // tab switch lets go of the last tab's, so one left is that tab's: audit 2026-11-07, FLOW-07).
    if (state.autoPending && !staleFill(ctx)) scheduleAutoFill(fillCurrent(ctx) ? page : pageOf(state.tab?.url));
    // The page in front, which this fill wasn't for: its stop card, or its own fill.
    if (moved && fillCurrent(ctx) && stopNoteFor(state.tab?.carrier, pageOf(state.tab?.url))) showStopPage();
    runPendingPage(ctx);
    // A page a hold kept back, whose hold lifted while this ran.
    resumeHeldFill();
  }
  if (!fillCurrent(ctx)) return;
  // The page moved on to a stop page while this ran: its card stays on top of this fill's report.
  if (stopNoteFor(state.tab?.carrier, pageOf(state.tab?.url))) showStopPage();
  runPendingPage(ctx);
  // A fill that halted on a step it couldn't read (GEICO's progress bar and title disagreeing:
  // pagekit reads nothing there) leaves the page to the agent: Luna isn't asked about it.
  const unread = formScoped(carrier) && !!assistFrames?.some((f) => f.halted && !knownStep(carrier, f.stepKey));
  if (assistFrames && !unread) assistAfterFill(assistFrames, { tabId, page, carrier }, followUp);
}

export { client, assistant, applyAi, runAssist, manual };
export { announce, cancelLayouts, dismissState, fillContext, fillOptions, fillProblem, fillTimeline, holdLayouts, intakeEdited, logFill, logFillError, notePageMoved, noteQuoteState, noteStaleFill, pageMoved, recordLayout, recount, rememberFill, renderDock, renderSite, renderSteps, rulesFingerprint, runPendingPage, scheduleAutoFill, scheduleLayout, scrollBehavior, seedQuoteState, showFinish, showOwnerNote, showPast, showStateNote, showStopPage, stateIssue, stopFill, stopFillFirst, tabMaps, watchFill };
export { dropReports, putReport, showReport } from './coordinator/reports.js';
export { inheritQuoteState } from './coordinator/state.js';
export { issueSaid } from './coordinator/issue.js';
export { noteChangedAfterDone } from './coordinator/sessions.js';
export { noteQuoteDone, unlockAudio } from './coordinator/sound.js';
export { noteStaleFills } from './coordinator/changes.js';
export { onQuotePage } from './coordinator/options.js';
export { renderBoard } from './coordinator/board.js';
export { resetViews, viewOf } from './coordinator/views.js';
export { stopPageIsOurs } from './coordinator/stop.js';
