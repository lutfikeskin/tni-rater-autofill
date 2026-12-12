// Apply recorder step transitions before the message's answers are scoped.
/** @import { PanelMessage, MessageSource } from '../../../types.js' */
import { fillEvents, knownStep } from '../../../src/usage.js';
import * as usage from '../../usage-log.js';
import { state } from '../core/state.js';
import { flushPendingTextChanges } from '../usage.js';
import { pageOf, samePage } from './watch.js';
import { renderSite, stopPageIsOurs } from '../coordinator.js';
import { viewOf } from '../coordinator/views.js';
import { refreshAnswers } from '../fill.js';
import { quoteOwnerIssue } from '../quote-owner.js';

// The step a one-address application's tab is on (AmWINS), as the recorder reads it on arrival,
// with new questions, with each batch of changes and whenever the headings change (step_shown): for
// the page strip and the report shown (renderSite), so the agent's own Continue to the next step,
// or a click on another step's tab, is followed. A fill's own step is noted by renderReport.
// Registered before onRecorderMessage, which then scopes the same message by this step.
// Arriving at a step that is the agent's (stopSteps: GEICO's MVR & CLUE, Payment Information; a
// move from another step, or a new document on it) is logged as a fill run that stopped, as a stop
// page is, with the step's name only, once the tab is shown to be this intake's quote.
/** @param {PanelMessage} msg @param {MessageSource} sender */
function noteStep(msg, sender) {
  if (msg?.ra !== 'usage' || !['field_changes', 'new_fields', 'page_view', 'step_shown', 'list_shown'].includes(msg.event) || !state.intake || sender.tab?.id !== state.tab?.id) return;
  const carrier = state.tab.carrier;
  const step = knownStep(carrier, msg.step);
  if (!step) return;
  const moved = state.tabSteps.get(sender.tab.id) !== step;
  if (moved) {
    flushPendingTextChanges();
    state.tabSteps.set(sender.tab.id, step);
  }
  if (carrier?.stopSteps?.[step] && (moved || (msg.event === 'page_view' && !msg.from)) && !carrier.practice && stopPageIsOurs() && !quoteOwnerIssue(sender.tab.id)) {
    const page = samePage(msg.page) || pageOf(state.tab.url);
    usage.log(...fillEvents([{ fields: 0, blockers: [`stop: ${step}`] }], { carrier: carrier.id, page, view: viewOf(sender.tab.id, page), overwrite: false, auto: 'stop', ms: 0, redact: (text) => text, step }));
  }
  // A stop screen (noteStopScreen) ends with a move to a step or a new document: a question or list
  // drawn while it shows doesn't end it (a layout read without its button does).
  const screenOver = !!state.stopScreens?.has(sender.tab.id) && (moved || msg.event === 'page_view');
  if (screenOver) state.stopScreens.delete(sender.tab.id);
  if (moved || screenOver) renderSite();
  // A report shown again for this step is read back from the page (read only).
  if (moved && state.reportFor?.restored) refreshAnswers();
}

export { noteStep };
