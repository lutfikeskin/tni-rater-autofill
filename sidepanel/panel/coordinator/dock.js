// Describe the primary action, including a running fill or a held quote.
import { quoteProgress, ratersFor, ratersSaid } from '../../../src/carriers.js';
import { productOf } from '../../../src/products.js';
import { inExtension } from '../env.js';
import { switchOn } from '../core/controls.js';
import { state } from '../core/state.js';
import { pageOf } from '../usage/watch.js';
import { pendingAi } from '../assistant/pending.js';
import { hasAgentPageEdit, tabStep } from '../scope.js';
import { DOCK_PHASES, fillShown, phaseSaid } from '../live.js';
import { quoteFinished, stopNoteFor, stopPageRefusal } from '../report-model.js';
import { defaultsHold } from '../agent-defaults/store.js';
import { markTab } from '../tab-mark.js';
import { DOCK, FILLING } from '../messages.js';
import { quoteOwnerIssue } from '../quote-owner.js';
import { tabMaps } from './sessions.js';
import { onQuotePage } from './options.js';
import { showReport } from './reports.js';
import { noteTurn } from './sound.js';
import { continueSaid } from './continue.js';
import { stateIssue } from './state.js';

/**
 * @param {{
 *   checkShown: typeof import('../record.js').checkShown,
 * }} actions
 */
export function quoteDock({ checkShown }) {
  // The dock: the one next thing to do, always in the same place under the panel, and its button.
  // #dock[data-phase] names it, and data-report the fill it is about (the panel harness reads both).
  function dockFor() {
    // The words are DOCK's (messages.js); which are said, and with which button, is decided here.
    if (!state.intake) return { phase: 'start', ...DOCK.start };
    const { warnings, done } = state.intake;
    const open = warnings.filter((w, i) => checkShown(w) && !done.includes(i)).length;
    const checksSaid = state.view === 'check' && open ? DOCK.checksLeft(open) : null;
    const carrier = state.tab?.carrier;
    if (!inExtension) return { phase: 'off', ...DOCK.preview };
    // A fill running, here or on another tab, is said with its Stop (audit 2026-11-07, FLOW-05: a
    // quiet follow-up, or one on another quote tab, ran with no Stop under buttons that did nothing).
    const f = state.fillingFor;
    if (state.filling && fillShown(f)) return fillingSaid(f);
    if (!carrier) {
      return state.tab?.unreadable
        ? { phase: 'off', ...DOCK.unreadable }
        : { phase: 'off', ...DOCK.openRater, sub: checksSaid ?? ratersSaid(ratersFor(state.intake ? productOf(state.intake.record) : null)) };
    }
    const page = pageOf(state.tab.url);
    const step = tabStep(carrier);
    // The carrier stopped the quote here (a stop page, or a stop screen marked `stopped`: GEICO's
    // referral, W44-04), or the step or screen is the agent's: nothing to press.
    if (stopNoteFor(carrier, page, step)) {
      const screen = step && carrier.stopSteps?.[step] ? null : state.stopScreens?.get(state.tab.id)?.name;
      if (stopPageRefusal(carrier.stopPages?.[page]) || carrier.stopButtons?.[screen]?.stopped) return { phase: 'stopped', tone: 'bad', ...DOCK.stopped(carrier.name) };
      return { phase: 'yours', ...DOCK.yours(screen ?? step ?? page ?? null, !!screen) };
    }
    // The tab's quote is for another state than the intake's: no fill until the agent says which.
    const issue = stateIssue();
    if (issue) {
      return { phase: 'hold', tone: 'bad', ...DOCK.stateHold(issue.intake, issue.picked), button: 'fill', disabled: true, alt: 'fill-anyway' };
    }
    // agent defaults: no fill until the agent says whose defaults this quote takes (the card above
    // the page's answers). Elsewhere (the intake's checks) the card isn't drawn: the dock opens it.
    if (state.intake && defaultsHold()) {
      if (state.view !== 'page') return { phase: 'hold', tone: 'warn', ...DOCK.defaultsAsk, button: 'dock-defaults' };
      return { phase: 'hold', tone: 'warn', ...DOCK.defaultsHeld, button: 'fill', disabled: true };
    }
    // The tab's quote wasn't started with this intake (quote-owner.js): nothing fills by itself; the
    // agent's Fill this page fills it for this client (the card above).
    if (quoteOwnerIssue()) {
      return { phase: 'hold', tone: 'warn', ...DOCK.otherClient, button: 'fill' };
    }
    // The carrier's portal pages outside a quote are never filled (fillPage).
    if (!onQuotePage()) return { phase: 'portal', ...DOCK.portal };
    const report = showReport();
    // On a one-address application (AmWINS) every step shares the address: "again" only once this
    // step has a report.
    const filledBefore = carrier.layoutSteps ? !!report?.fields : state.autoPages.has(page);
    const fill = { button: 'fill', label: filledBefore || report?.fields ? DOCK.fillAgain : DOCK.fill };
    if (report?.error) return { phase: 'error', tone: 'bad', ...DOCK.error, ...fill };
    // The quote is done where TNI stops on this rater (quoteFinished): said, in place of "Moving on
    // is yours" or "Ready for Continue" on a page that is the end of the quote, with the quote's
    // summary to open (audit 2026-11-07, UX-05: summary-view.jsx).
    if (report && quoteFinished(carrier, report, page, step) && !pendingAi(state.tab.id, page).length) {
      const done = DOCK.finished(carrier.name);
      return { phase: 'finished', tone: 'good', ...done, title: carrier.finishedAt?.said ?? carrier.finishedSaid ?? done.title,
        sub: carrier.finishedAt?.sub ?? done.sub, button: 'dock-summary', alt: 'fill-again' };
    }
    // A page the fill had no question for and left nothing on (a unit list with every unit on it):
    // Continue is next (W43-40: the dock offered Fill this page again on finished vehicle lists).
    if (report?.empty) return continueSaid({ ...report, tabId: state.tab.id }, carrier);
    if (report?.fields) {
      if (report.stopped) return { phase: 'stopped-fill', tone: 'warn', ...DOCK.stoppedFill(report.filled), button: 'fill' };
      // AI picks waiting for approval hold Continue: approved (or confirmed) from here or their rows.
      const aiDock = state.aiDocks.get(`${state.tab.id}|${page}`);
      const ai = aiDock ? pendingAi(state.tab.id, page) : [];
      if (ai.length) {
        const waiting = ai.filter((x) => !x.rejected && !x.unconfirmed).length;
        const aiCanContinue = !!aiDock.canContinue && !hasAgentPageEdit(tabMaps(state.tab.id), page, carrier, step);
        const continues = aiCanContinue && (report.left ?? 0) <= ai.length;
        return { phase: 'ai', tone: 'ai', eyebrow: DOCK.ai.eyebrow(ai.length), title: DOCK.ai.title(waiting),
          sub: DOCK.ai.sub(waiting < ai.length, aiCanContinue), button: 'ai-approve', label: DOCK.ai.label(waiting, continues) };
      }
      const said = /** @type {*} */ (continueSaid(report, carrier));
      // A question open now with others after it: the dock moves on past it.
      if (said.button === 'dock-next' && (report.left ?? 0) > 1 && (state.reportFor?.list ?? []).some((r) => r.type === 'need' && r.open && !r.settled)) said.label = DOCK.skipNext;
      return said;
    }
    // Nothing filled on this page yet: what the fill will and won't do here.
    const hint = state.tab.background ? DOCK.hint.background
      // GEICO: the units it adds with that setting on (unitLists, pickUnitToAdd), and Next only up to
      // Additional Business Info (advance `steps`).
      : switchOn('autoAdvance', 'auto-advance') && carrier.advance && carrier.unitLists ? DOCK.hint.addsUnits
      // A page the carrier's advance doesn't list (audit ENG-01): its Continue is the agent's.
      : switchOn('autoAdvance', 'auto-advance') && carrier.advance?.pages?.length && !carrier.advance.pages.includes(page) ? DOCK.hint.notContinued
      : switchOn('autoAdvance', 'auto-advance') && carrier.advance ? DOCK.hint.continues
      : DOCK.hint.manual;
    const progress = quoteProgress(carrier, page, state.tabSteps.get(state.tab.id));
    return { phase: 'ready', ...DOCK.ready(progress?.name ?? null), sub: checksSaid ?? hint, ...fill };
  }

  // The share of the page's questions a fill has judged (0 to 1), for the dock's bar while it answers;
  // null while it reads the page, waits or continues, or before it has read any field: the bar then
  // moves without a measure (audit 2026-11-07, LIVE-08).
  function fillShare(f) {
    if (f.phase || !f.count?.seen) return null;
    return Math.max(0, Math.min(1, f.count.judged / f.count.seen));
  }

  // The dock while a fill runs (fillShown), with Stop. On another tab than the one in front (the agent
  // moved on while it ran): named, as that tab's ('elsewhere': the tab in front keeps its mark).
  function fillingSaid(f) {
    const stop = { button: 'fill-stop', label: f.stopping ? FILLING.stopping : FILLING.stop, disabled: !!f.stopping };
    const eyebrow = f.stopping ? FILLING.stoppingEyebrow : FILLING.eyebrow(f.filled ?? 0);
    if (f.tabId !== state.tab?.id) {
      const there = FILLING.elsewhere(f.carrier?.name);
      return { phase: 'elsewhere', tone: 'blue', progress: true, eyebrow, title: f.stopping ? FILLING.stoppingTitle : there.title, sub: there.sub, ...stop };
    }
    // The page hasn't answered for a while (watchFill): a message box open on it waits for the agent.
    if (f.unanswered) {
      return { phase: 'filling', tone: 'warn', progress: true, eyebrow, ...FILLING.unanswered, ...stop };
    }
    const last = f.rows?.at(-1);
    const share = fillShare(f);
    return { phase: 'filling', tone: 'blue', progress: share ?? true, ...(share != null ? { progressSaid: FILLING.about(f.count.judged, f.count.seen) } : {}), eyebrow,
      title: f.stopping ? FILLING.stoppingTitle : f.phase && DOCK_PHASES.has(f.phase.name) ? FILLING.phase(phaseSaid(f.phase)[0]) : last ? FILLING.justFilled(last.label) : FILLING.reading,
      sub: FILLING.sub, ...stop };
  }

  // What the dock says now (state.dock, drawn by steps-view.jsx): dockFor's word, hidden while Settings
  // is open unless it offers Stop (a fill running stays stoppable from Settings: audit 2026-11-07,
  // UX-02), with the fill it is about (`report`: none while one runs) and whether a fill runs, which
  // holds its Fill (`busy`), and `paused` (pausedSaid). The quote's tab in the tab strip and its toolbar
  // badge follow it (markTab).
  function renderDock() {
    const d = dockFor();
    state.dock = { ...d, hidden: state.settingsOpen && d.button !== 'fill-stop', report: state.reportFor?.at && d.phase !== 'filling' ? String(state.reportFor.at) : '', busy: !!state.filling, paused: pausedSaid(d) };
    markTab(d);
    noteTurn(d);
  }

  // Automatic filling paused on the tab in front (`autoPaused`: a Stop, an agent edit during a fill, a
  // fill that failed or halted, a Continue that didn't take): no page fills as it opens and no
  // follow-up runs there until the agent's own Fill, which lifts it (fillPage). Said under the dock's
  // word on every page of that tab, not only the one it paused on (audit 2026-11-07, FLOW-13: on the
  // next page the dock read as if nothing were different, and agents said "it stopped filling").
  // Only where one of those switches is on, and not while a fill runs or where nothing is filled.
  const PAUSE_QUIET = new Set(['start', 'off', 'portal', 'stopped', 'finished', 'filling', 'elsewhere']);
  function pausedSaid(d) {
    if (!state.intake || !state.tab?.carrier || !state.autoPaused || state.filling || PAUSE_QUIET.has(d.phase)) return '';
    if (!switchOn('autoPages', 'auto-pages') && !switchOn('autoFollowUps', 'auto-followups')) return '';
    return 'Automatic filling is paused on this tab. Your next Fill turns it back on.';
  }

  return renderDock;
}
