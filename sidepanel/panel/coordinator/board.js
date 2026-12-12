// Build the carrier board and its page status label.
import { productOf } from '../../../src/products.js';
import * as usage from '../../usage-log.js';
import { state } from '../core/state.js';
import { pageOf } from '../usage/watch.js';
import { pendingAi } from '../assistant/pending.js';
import { boardRows } from '../rater-board.js';
import { quoteFinished } from '../report-model.js';

// The two tabs under the client's name, Intake and This page: what each says about the intake and
// the page in front, and which one's view is shown (state.steps, drawn by steps-view.jsx); then the
// page view (the answers going in, or the last fill's, with their filters: state.feed, drawn by
// feed-view.jsx) and the dock. This page shows the last fill of the page in front.
// The This page tab's tone and note, in step with the dock (review of #454): a stop screen first,
// even where an earlier fill of the same step left a report; a fill that stopped short (`halted`) is
// never done; and a page still waiting on the agent (AI picks to approve, buttons left to click,
// Looks right held) stays pending, never a done bar.
function pageTabSaid({ onRater, filling, fillingIn = 0, error, stopped, filled, report, finished, left, aiPending = 0 }) {
  if (!onRater) return { tone: '', note: 'Open a rater' };
  if (filling) return { tone: 'active', note: `Filling… ${fillingIn} in` };
  if (error) return { tone: 'bad', note: 'Didn’t finish' };
  if (stopped) return { tone: 'bad', note: 'Stopped' };
  if (!filled) return { tone: 'active', note: 'Ready to fill' };
  if (finished) return { tone: 'done', note: 'Quote done' };
  if (report.advanced) return report.halted ? { tone: 'warn', note: 'Continued · filling stopped' } : { tone: 'done', note: 'Continued' };
  if (left) return { tone: report.halted ? 'warn' : 'active', note: `${left} need${left === 1 ? 's' : ''} you` };
  if (report.halted) return { tone: 'warn', note: 'Filling stopped' };
  if (aiPending) return { tone: 'active', note: `${aiPending} AI pick${aiPending === 1 ? '' : 's'} to approve` };
  if (report.waiting || report.covered) return { tone: 'active', note: 'Buttons left to click' };
  if (report.held) return { tone: 'active', note: 'Check, then Looks right' };
  return { tone: 'done', note: `${report.filled} filled${report.auto ? ' automatically' : ''}` };
}

// The board of the client's raters (rater-board.js): each rater of the intake's product, its tabs for
// this client, and what the panel holds of each. Drawn again whenever the steps or the dock are
// (after every fill, recount, AI pick and tab switch: sidepanel.js) and when a tab's address or owner
// changes (quote-owner.js whenQuoteTabsChange). Read from the panel's own state
// only: nothing is asked of a page or said aloud.
function renderBoard() {
  if (!state.intake) { state.board = null; return; }
  const intakeId = state.intake.intakeId ?? usage.currentSession()?.intakeId ?? null;
  const doneOf = (tabId) => (tabId === state.tab?.id ? state.doneActions : state.tabSessions.get(tabId)?.doneActions ?? new Set());
  state.board = boardRows({
    intakeId,
    product: productOf(state.intake.record),
    owners: state.quoteOwners,
    portals: state.portalTabs,
    entries: state.quoteEntries,
    urls: state.tabUrls,
    reports: state.reports.values(),
    tabSteps: state.tabSteps,
    front: state.tab?.id,
    pageOf,
    aiWaiting: (tabId, page, url) => pendingAi(tabId, page, url).length,
    finished: (carrier, report, page, step, tabId) => quoteFinished(carrier, report, page, step, doneOf(tabId)),
  });
}

export { pageTabSaid, renderBoard };
