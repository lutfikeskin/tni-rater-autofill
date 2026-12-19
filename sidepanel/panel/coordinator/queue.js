// Schedule follow-up fills and resume a page that opened during another fill.
import { fillAddress } from '../../../src/shared/fill-address.js';
import { switchOn } from '../core/controls.js';
import { state } from '../core/state.js';
import { pageOf } from '../usage/watch.js';
import { fillCurrent, staleFill } from '../fill-checks.js';
import { reportKey, stopNoteFor } from '../report-model.js';
import { defaultsHold } from '../agent-defaults/store.js';
import { portalHold, quoteOwnerIssue } from '../quote-owner.js';
import { onQuotePage } from './options.js';
import { filledReport } from './reports.js';
import { stateIssue } from './state.js';

/**
 * @param {{
 *   fillPage: typeof import('../fill.js').fillPage,
 *   autoFill: (page: string) => Promise<void>,
 * }} actions
 */
export function fillQueue({ fillPage, autoFill }) {
  // `drawn`: the page drew new questions (the recorder's new_fields), which a step that takes
  // follow-ups only for those (`newQuestionsOnlySteps`) waits for.
  function scheduleAutoFill(page, ctx = { tabId: state.tab?.id, intake: state.intake, revision: state.intakeRevision }, drawn = false) {
    if (state.autoPaused || !switchOn('autoFollowUps', 'auto-followups') || !state.autoPages.has(page) || !onQuotePage() || stopNoteFor(state.tab?.carrier, page, undefined, ctx.tabId) || quoteOwnerIssue(ctx.tabId) || portalHold(ctx.tabId)) return;
    // Held by the quote's state or the defaults question, a follow-up waits for nothing. A step with no
    // report yet (AmWINS' next step at the same address, which autoFill fills as a new page) is a page's
    // opening fill: fillPage keeps it for resumeHeldFill, to run once the hold lifts.
    if (stateIssue() || defaultsHold()) {
      if (ctx.tabId === state.tab?.id && pageOf(state.tab?.url) === page && !filledReport(reportKey(ctx.tabId, page, state.tab.carrier))) fillPage({ auto: 'page' });
      return;
    }
    if (drawn) state.autoDrawn = page;
    if (state.filling) { state.autoPending = true; return; }
    clearTimeout(state.autoTimer);
    const address = fillAddress(state.tab?.url);
    state.autoTimer = setTimeout(() => {
      if (fillCurrent(ctx) && address === fillAddress(state.tab?.url)) autoFill(page);
    }, 600);
  }

  // A page that opened while a fill ran (`pagePending`, { tabId, page }: fillPage, watchNextStep), filled
  // once that fill ends, whichever tab it ran on: the tab and page must be the ones in front then, and
  // the intake the one the fill began with (audit 2026-11-07, FLOW-07: a page that opened on the tab the
  // agent moved to was dropped when the fill on the other tab ended). Called from every end of a fill;
  // the first takes it.
  function runPendingPage(ctx) {
    const pending = state.pagePending;
    state.pagePending = null;
    const address = fillAddress(state.tab?.url);
    const here = () => !staleFill(ctx) && !!pending && pending.tabId === state.tab?.id
      && pending.page === pageOf(state.tab?.url) && fillAddress(state.tab?.url) === address;
    if (here()) setTimeout(() => { if (here()) fillPage({ auto: 'page' }); }, 300);
  }

  return { scheduleAutoFill, runPendingPage };
}
