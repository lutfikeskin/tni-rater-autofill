// Describe the next safe step and the reason to pause or continue.
import { switchOn } from '../core/controls.js';
import { state } from '../core/state.js';
import { hasAgentPageEdit, tabStep } from '../scope.js';
import { CONTINUE } from '../messages.js';
import { tabMaps } from './sessions.js';

// The dock's word on a page the fill went through: whether Continue was clicked, is the panel's
// to click, or the agent's, and what is left before it. `settled`: what was left has been settled
// since the fill; the panel's Continue then waits for a fill again. `held`: the fill found the page
// done but held Continue for the agent's check ('check'), or the page changed after they clicked
// Looks right ('changed'). With "Let me look before Continue" on, Looks right takes the place of
// Fill again and continue.
function continueSaid({ advanced, filled = 0, left = 0, waiting = 0, covered = 0, page, step: reportStep = undefined, settled, held, unlisted, tabId }, carrier = state.tab?.carrier) {
  const holding = left || waiting;
  const advance = carrier?.advance;
  const tab = tabId ?? state.tab?.id;
  const step = tabStep(carrier, tab) ?? (carrier?.layoutSteps ? reportStep : undefined);
  // A step the carrier's Continue is never clicked on (GEICO's Quote & Coverages: advance `steps`).
  const offSteps = !!advance?.steps?.length && !advance.steps.includes(step);
  const exceptPage = !!advance?.exceptPages?.includes(page);
  // A page the carrier's advance doesn't list (`pages`, else the fill found a step it doesn't list,
  // `unlisted`), or an advance that lists none: no Continue is clicked there, and the agent is told
  // the page isn't one the extension continues on (the maintainer, 2026-11-07, audit ENG-01).
  const offList = !!advance && !offSteps && !exceptPage && switchOn('autoAdvance', 'auto-advance')
    && (!!unlisted || (!!advance.pages?.length && !advance.pages.includes(page)) || (!advance.pages?.length && !advance.steps?.length));
  // An edit directly on the rater page keeps automatic mode from advancing on this step/page:
  // Continue is the agent's, and the dock never claims the panel will continue for them.
  const editedOnPage = !!advance && !offSteps && !exceptPage && !offList && switchOn('autoAdvance', 'auto-advance')
    && hasAgentPageEdit(tabMaps(tab), page, carrier, step);
  const autoAdvance = !!advance && switchOn('autoAdvance', 'auto-advance') && !exceptPage && !offSteps && !offList && !editedOnPage;
  const check = autoAdvance && switchOn('checkBeforeContinue', 'check-continue');
  // The words are CONTINUE's (messages.js); which are said, and with which button, is decided here.
  const looks = { button: 'look-right', label: CONTINUE.looksRight };
  const again = { alt: 'fill-again', altLabel: CONTINUE.fillAgain };
  // Seen again once the agent went back to the page, or in a panel opened again (W43-39): it can be
  // filled again.
  if (advanced) return { phase: 'done', tone: 'good', ...CONTINUE.continued(advanced), ...again };
  if (holding) {
    const then = check ? CONTINUE.next.check
      : offSteps ? CONTINUE.next.offSteps
      : offList ? CONTINUE.next.offList
      : editedOnPage ? CONTINUE.next.editedOnPage
      : !autoAdvance ? (carrier?.advance && switchOn('autoAdvance', 'auto-advance') ? CONTINUE.next.continueHere : CONTINUE.next.manual)
      : switchOn('autoFollowUps', 'auto-followups') ? CONTINUE.next.followUps
      : CONTINUE.next.fillAgain;
    // Buttons waiting on others (Progressive's bill plan before Recalculate): the fill clicks them
    // in turn, and a question one waits on is a row of its own.
    // Something open on the page over the button: never clicked in turn until it is closed.
    if (!left && covered) return { phase: 'needs', tone: 'warn', eyebrow: CONTINUE.filled(filled), ...CONTINUE.covered, ...again };
    // Only buttons left: the main button is the fill that clicks them in turn (and the page's
    // Continue after them, where the panel may): nothing clicks them by itself (it read "The fill
    // clicks the rest in turn" with no button for it). With Let me look before Continue on, the fill
    // holds Continue for Looks right after them; a button it can't click isn't a row of the report.
    if (!left) {
      const continues = autoAdvance && !check;
      return { phase: 'waiting', tone: 'blue', eyebrow: CONTINUE.filled(filled), title: CONTINUE.buttonsLeft.title,
        sub: continues ? CONTINUE.buttonsLeft.sub : then,
        button: 'fill', label: continues ? CONTINUE.buttonsLeft.continue : CONTINUE.buttonsLeft.click, go: 'continue', ...again };
    }
    return { phase: 'needs', tone: 'warn', eyebrow: CONTINUE.needs.eyebrow(filled, left),
      title: CONTINUE.needs.title(left), sub: then, button: 'dock-next', label: CONTINUE.needs.label, ...again };
  }
  if (!editedOnPage && held === 'changed') return { phase: 'check', tone: 'warn', ...CONTINUE.changed, ...looks };
  if (!editedOnPage && (held || (check && settled))) return { phase: 'check', tone: 'good', ...CONTINUE.check, ...looks };
  if (offSteps) return { phase: 'yours', tone: 'good', ...CONTINUE.offSteps, ...again };
  if (offList) return { phase: 'yours', tone: 'good', ...CONTINUE.offList, ...again };
  if (!autoAdvance) {
    return { phase: 'ready-continue', tone: 'good', eyebrow: CONTINUE.ready.eyebrow, title: CONTINUE.ready.title, ...again,
      sub: editedOnPage ? CONTINUE.ready.editedOnPage : carrier?.advance && switchOn('autoAdvance', 'auto-advance') ? CONTINUE.ready.continueHere : CONTINUE.ready.manual };
  }
  // Nothing left and the page not moved on: the main button continues (a fill, which clicks the
  // page's Continue once nothing is left: W43-40). The same once the agent settled what was left,
  // on the page or here (`settled`): it read "Fill again and continue" then, for the same fill that
  // replaces nothing (the maintainer, 2026-10-23: "I update something manually and the button still
  // says Fill again").
  return { phase: 'ready-continue', tone: 'good', eyebrow: CONTINUE.ready.eyebrow, title: CONTINUE.ready.title, sub: CONTINUE.ready.sub, button: 'fill', label: CONTINUE.ready.label, go: 'continue', ...again };
}

export { continueSaid };
