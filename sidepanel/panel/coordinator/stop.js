// Describe carrier stop conditions without disclosing a previous quote.
import { supportedClass } from '../../../src/plan.js';
import { issueSaid } from './issue.js';
import { state } from '../core/state.js';
import { pageOf } from '../usage/watch.js';
import { tabStep } from '../scope.js';
import { stopNoteFor, stopPageRefusal } from '../report-model.js';

// Review mode (plan.js supportedClass): the intake's business class isn't one this carrier's rules
// were written for, so every standard answer is filled as a check item (Continue waits on every
// page) and the agent is told why, above the page's answers.
function showReviewMode() {
  const carrier = state.tab?.carrier;
  const record = state.intake?.record;
  const on = !!carrier && !!record && !supportedClass(record, carrier);
  if (!on) { state.cards = { ...state.cards, review: null }; return; }
  const cls = String(record.operations?.businessClass ?? '').trim();
  // The classes the carrier's rules were written for, as its display says them (supportedClasses decides).
  const covers = carrier.display?.classesSaid ? 'cover ' + carrier.display.classesSaid : 'weren’t written for this business class';
  state.cards = { ...state.cards, review: issueSaid({ tone: 'warn', title: `Review mode: ${cls ? `"${cls}"` : 'no business class'} on the intake`,
    text: `${carrier.name}'s rules ${covers}. Confirm the marked answers: Continue waits on each page.` }) };
}

// Pages where the carrier has stopped the quote (Progressive's DeclinationNotice: the client
// already has a commercial auto policy with Progressive). Nothing is filled or clicked there,
// automatically or on request, and Luna isn't asked; the panel says why in red above the page's
// answers (outside the fill report, which Clear marks empties) and the page is the agent's. The
// carrier's reason is said of this client only once the tab is shown to be this intake's quote
// (stopPageIsOurs). Steps of a one-address application that are the agent's (GEICO's Final Quote
// Details, MVR & CLUE, Payment Information: `stopSteps`) are kept the same way, in a quiet card:
// their note is the step's, about no client, so it is said as it is. So are screens that are the
// agent's (`stopButtons`: GEICO's Add USDOT Number), and a screen that is the carrier's stop
// (`stopped`: GEICO's referral, W44-04) is said in red, as a stop page.
function showStopPage() {
  const carrier = state.tab?.carrier;
  const page = pageOf(state.tab?.url);
  const step = tabStep(carrier);
  const note = state.intake ? stopNoteFor(carrier, page, step) : null;
  const say = (card) => { state.cards = { ...state.cards, stop: card ? issueSaid(card) : null }; };
  // A step the fill still answers, with what the carrier says there (GEICO: stop at Quote & Coverages).
  const stepNote = !note && state.intake && step ? carrier?.stepNotes?.[step] ?? null : null;
  if (stepNote) { say({ tone: 'info', title: step, text: stepNote }); return; }
  if (!note) { say(null); return; }
  clearTimeout(state.autoTimer);
  state.autoDrawn = null;
  state.autoPending = false;
  state.pagePending = null;
  if (!carrier.stopPages?.[page]) {
    // A stop step's, or a stop screen's (`stopButtons`) on a step that is no stop.
    const screen = step && carrier.stopSteps?.[step] ? null : state.stopScreens?.get(state.tab?.id)?.name;
    // The carrier's own stop on a screen (`stopped`: GEICO's referral, W44-04): in red, as a stop
    // page's. A screen is noted only from this intake's layouts (noteStopScreen), so it is this client's.
    if (carrier.stopButtons?.[screen]?.stopped) {
      say({ role: 'alert', title: `${carrier.name} stopped this quote`, text: note, notes: ['Nothing on this page is filled or clicked.'] });
      return;
    }
    say({ tone: 'quiet', title: `${screen ?? step}: yours`, text: note, notes: [`Nothing on this ${screen ? 'screen' : 'step'} is filled or clicked.`] });
    return;
  }
  if (!stopPageRefusal(carrier.stopPages[page])) {
    say({ tone: 'quiet', title: `${page}: yours`, text: note, notes: ['Nothing on this page is filled or clicked.'] });
    return;
  }
  const ours = stopPageIsOurs();
  say({ role: 'alert', title: ours ? `${carrier.name} stopped this quote` : `${carrier.name} stop page`,
    text: ours ? note : 'This tab was on the stop page before this client was loaded; it may be another client\'s quote. Open this client\'s quote.',
    notes: ['Nothing on this page is filled or clicked.'] });
}

// A tab may still show the previous client's quote after an intake is loaded (or the panel
// started): the same evidence as for layouts (a new page since, or a fill with this intake).
function stopPageIsOurs() {
  return !state.layoutHold || state.layoutReadyTabs.has(state.tab?.id);
}

export { showStopPage, stopPageIsOurs, showReviewMode };
