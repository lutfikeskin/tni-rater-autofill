// @ts-check
// The side panel: usage recording (see src/usage.js for what is and isn't kept).
// One part of the panel; sidepanel.js wires the parts together.
/** @import { PanelMessage, MessageSource } from '../../types.js' */
import { redactionTerms } from '../../src/plan.js';
import { planFor } from './plan-for.js';
import { fillEvents, redactor, knownStep } from '../../src/usage.js';
import { quoteStatePick } from '../../src/quote-state.js';
import * as usage from '../usage-log.js';
import { ensureRecorder, pageOf, samePage, tellRecorder } from './usage/watch.js';
import { TEXT_SETTLE_MS, flushPendingTextChanges, logFieldChanges, registerTextChangeFlush } from './usage/edits.js';
import { switchOn } from './core/controls.js';
import { keepJournal } from './core/journal.js';
import { settleRejectedAi } from './core/origins.js';
import { logCrash } from './core/recovery.js';
import { state } from './core/state.js';
import { persistAgentKeys, persistDoneActions } from './core/storage.js';
import { releaseDiscardedForms } from './record.js';
import { noteChangedAfterDone, tabMaps } from './coordinator/sessions.js';
import { noteQuoteDone } from './coordinator/sound.js';
import { noteQuoteState, renderSteps, scheduleAutoFill, scheduleLayout, seedQuoteState } from './coordinator.js';
import { onQuotePage } from './coordinator/options.js';
import { showStopPage, stopPageIsOurs } from './coordinator/stop.js';
import { viewOf } from './coordinator/views.js';
import { answeredOnPage, fillPage, unitArrival } from './fill.js';
import { pendingAi, syncAiBanner } from './assistant.js';
import { noteQuoteClick, quoteOwnerIssue } from './quote-owner.js';
import { changeScopes, pageEditScopes, tabStep } from './scope.js';
import { currentReportKey, stopNoteFor } from './report-model.js';

// ---------------------------------------------------------------------------------------------
// Usage recording (see src/usage.js for what is and isn't kept)

registerTextChangeFlush();

// `sendResponse`: field changes this panel took are answered ({ ok: true }); the recorder keeps the
// agent's edits no panel answered (closed, on another tab or window, no intake) and sends them again
// when a panel attaches or a fill begins (recorder.js `unheard`).
/** @param {PanelMessage} msg @param {MessageSource} sender @param {(response?: any) => void} [sendResponse] */
function onRecorderMessage(msg, sender, sendResponse) {
  if (msg?.ra !== 'usage' || !state.intake || sender.tab?.id !== state.tab?.id) return;
  const carrier = state.tab.carrier?.id ?? null;
  const log = (...events) => { if (!state.tab.carrier?.practice) usage.log(...events); };
  // Layouts are of the quote page, the tab's top frame; a child frame names its own address.
  const layoutPage = sender.frameId ? pageOf(state.tab.url) : samePage(msg.page);
  if (msg.event === 'page_view') {
    flushPendingTextChanges();
    if (msg.from) state.visitedPages.add(samePage(msg.from));
    // A new page since this intake was loaded, or the first page of a tab opened since (the quote
    // Progressive opens in a new tab): this tab's layouts may be taken again. A tab that was
    // already open and only now gets a recorder may still show the previous client's quote.
    if (msg.from ? samePage(msg.from) !== samePage(msg.page) : state.layoutNewTabs.has(sender.tab.id)) state.layoutReadyTabs.add(sender.tab.id);
    log({ type: 'page_view', carrier, page: msg.page, view: viewOf(sender.tab.id, samePage(msg.page)), from: msg.from, fields: msg.fields });
    // A new document: a stop screen (noteStopScreen) is read again from its arrival's layout.
    state.stopScreens?.delete(sender.tab.id);
    // Arriving at a carrier stop page (a new document, a reload, or a move from another page; not
    // its "-Reload" re-render): logged as a fill run that stopped, with the page name only, and
    // only once the tab is shown to be this intake's quote (not a listed or the last client's: its stop is theirs). A step that is the agent's (stopSteps)
    // is logged as the step arrives (noteStep), and its note shown here too.
    const stopPage = samePage(msg.page);
    if (stopNoteFor(state.tab.carrier, stopPage)) {
      if (state.tab.carrier.stopPages?.[stopPage] && (!msg.from || samePage(msg.from) !== stopPage) && stopPageIsOurs() && !quoteOwnerIssue(sender.tab.id)) {
        log(...fillEvents([{ fields: 0, blockers: [`stop: ${stopPage}`] }], { carrier, page: stopPage, view: viewOf(sender.tab.id, stopPage), overwrite: false, auto: 'stop', ms: 0, redact: (text) => text }));
      }
      showStopPage();
    }
    if (!sender.frameId && state.tab.carrier?.quoteState) seedQuoteState(sender.tab.id, state.tab.carrier, samePage(msg.page));
    // Even with no fields in the top frame: a form may be all in child frames, which don't report
    // arrivals themselves.
    scheduleLayout(layoutPage, 'arrived');
    // Buttons that run again on every new arrival at their page (Print / Send: after the agent goes
    // back and changes something, coming back to print means printing the new quote).
    if (msg.from && samePage(msg.from) !== samePage(msg.page)) {
      for (const a of state.tab.carrier?.actions ?? []) {
        if (!a.repeatOnReturn || ![].concat(a.page ?? []).includes(samePage(msg.page))) continue;
        for (const id of [...state.doneActions]) if (id === a.id || id.startsWith(`${a.id}:`)) state.doneActions.delete(id);
        persistDoneActions();
      }
      if (state.tab.carrier?.trailerPage || state.tab.carrier?.driverPage || state.tab.carrier?.vehicleList) unitArrival(state.tab.carrier, samePage(msg.from), samePage(msg.page));
    }
    // Setting "Fill each new page as soon as it opens": fill right away (the fill itself waits
    // for the page to settle first).
    // Coming back to a page filled earlier in this quote (Rates after the bill plan) refills it
    // with the follow-up setting, so its next buttons (Recalculate, Print) run. Pages with only
    // buttons for us (Add Vehicle) count too.
    const page = samePage(msg.page);
    const hasButtons = (state.tab.carrier?.actions ?? []).some((a) => [].concat(a.page ?? []).includes(page));
    const wanted = switchOn('autoPages', 'auto-pages') || (switchOn('autoFollowUps', 'auto-followups') && (state.autoPages.has(page) || (hasButtons && !msg.fields)));
    state.drawPending = null;
    if (wanted && (msg.fields > 0 || hasButtons) && onQuotePage()) {
      setTimeout(() => { if (pageOf(state.tab?.url) === samePage(msg.page)) fillPage({ auto: 'page' }); }, 100);
    } else if (switchOn('autoPages', 'auto-pages') && !msg.fields && onQuotePage()) {
      // Arrived before it drew a question (GEICO's first step: 6 of 8 quotes on 2026-10-26 waited
      // 3–127 s for the agent's Fill, W44-11): filled as on arriving, once they show (new_fields).
      state.drawPending = { tabId: sender.tab.id, page };
    }
    return;
  }
  if (msg.event === 'field_changes') {
    // The step the changes were made on, as the recorder read it with them: the panel's own word on
    // the tab's step can come a message late, and GEICO's Vehicles is scoped per vehicle.
    const step = knownStep(state.tab.carrier, msg.step);
    const session = usage.currentSession();
    const ctx = { record: state.intake.record, filled: state.filled, labels: state.labels, choices: state.choices, redact: redactor(redactionTerms(state.intake.record)), keySalt: session?.keySalt,
      step };
    const view = viewOf(sender.tab.id, samePage(msg.page));
    if (!state.tab.carrier?.practice) logFieldChanges(msg.changes, { tabId: sender.tab?.id ?? null, carrier, page: msg.page, step, view, forms: msg.forms, session, ctx });
    scheduleLayout(layoutPage, 'changed');
    // The quote's state, by whoever picked it: remembered for this tab, checked against the intake.
    for (const c of msg.changes) {
      const code = quoteStatePick(state.tab.carrier, samePage(msg.page), c);
      if (code !== undefined) noteQuoteState(sender.tab.id, carrier, code);
    }
    const byAgent = msg.changes.filter((c) => c.agent);
    if (byAgent.length) {
      const page = samePage(msg.page);
      if (noteChangedAfterDone(state.tab.carrier, page, step, sender.tab.id)) renderSteps();
      const editStep = step ?? tabStep(state.tab.carrier, sender.tab.id);
      const maps = tabMaps(sender.tab.id);
      maps.agentPageEdits ??= new Set();
      let newlyEdited = false;
      for (const scope of pageEditScopes(page, state.tab.carrier, editStep, msg.forms, { active: maps.active, bound: maps.unitForms, shown: maps.unitShown })) {
        if (!maps.agentPageEdits.has(scope)) {
          maps.agentPageEdits.add(scope);
          newlyEdited = true;
        }
      }
      if (newlyEdited) {
        keepJournal(sender.tab.id);
        if (typeof renderSteps === 'function') renderSteps();
      }
      // On GEICO, by the unit forms on screen as the recorder saw them (changeScopes).
      for (const scope of changeScopes(page, state.tab.carrier, step, msg.forms)) {
        const keys = state.agentKeys.get(scope) ?? new Set();
        byAgent.forEach((c) => keys.add(c.key));
        state.agentKeys.set(scope, keys);
      }
      persistAgentKeys();
      // An empty answer still belongs to the agent but resolves nothing. Ordinary rows
      // update immediately. Check the ledger even before a card has mounted. A legacy
      // decision can require a fresh snapshot before its row can be settled.
      const answers = byAgent.filter(c => c.agent === true && typeof c.after === 'string' && c.after.trim());
      const intake = state.intake, revision = state.intakeRevision, url = state.tab.url;
      const report = state.reportFor;
      const pending = state.aiCache?.size ? pendingAi(sender.tab.id, page) : [];
      const held = new Set(pending.map(x => x.key));
      answeredOnPage(page, answers.filter(c => !held.has(c.key)));
      const review = answers.filter(c => held.has(c.key) && c.before !== c.after
        && msg.changes.every(other => other === c || other.key !== c.key));
      if (review.length) settleRejectedAi(page, review, sender).then((released) => {
        if (!released || state.intake !== intake || state.intakeRevision !== revision
          || state.tab?.id !== sender.tab?.id || state.tab?.url !== url || pageOf(url) !== page) return;
        if (report === state.reportFor) {
          const confirmed = review.filter(c => pending.some(x => x.key === c.key && x.manual));
          answeredOnPage(page, confirmed);
        }
        const dock = state.aiDocks.get(`${sender.tab.id}|${page}`);
        if (dock?.refresh) dock.refresh();
        else renderSteps();
        syncAiBanner({ tabId: state.tab.id, page, carrier: state.tab.carrier });
        scheduleAutoFill(page);
      }).catch(err => logCrash(err));
      scheduleAutoFill(page);
    }
    sendResponse?.({ ok: true });
  }
  if (msg.event === 'new_fields') {
    const page = samePage(msg.page);
    // Questions drawn over a page already open (`fillOnDraw`, the addresses where it happens: GEICO's
    // Start New Quote window, over any gateway page) on a page no fill has answered anything on yet
    // (a gateway control drawn before the window is ignored): its first fill, as on arriving at a page.
    const firstFill = () => !state.autoPages.has(page) || !state.reports.get(currentReportKey())?.filled;
    // Or a page that arrived before it drew any (drawPending, W44-11).
    const drawnLate = state.drawPending?.tabId === sender.tab.id && state.drawPending.page === page;
    if ((state.tab.carrier?.fillOnDraw?.test(state.tab.url ?? '') || drawnLate) && switchOn('autoPages', 'auto-pages') && firstFill() && onQuotePage() && !stopNoteFor(state.tab.carrier, page)) {
      state.drawPending = null;
      setTimeout(() => { if (pageOf(state.tab?.url) === page) fillPage({ auto: 'page' }); }, 100);
    } else scheduleAutoFill(page, undefined, true);
    scheduleLayout(layoutPage, 'appeared');
  }
  if (msg.event === 'removed_fields') {
    scheduleLayout(layoutPage, 'removed');
    // A unit's form went away on a step with a unit list (GEICO's Next on a vehicle form, which
    // saves it and shows the list): the list draws no question, so no new_fields comes. With "Click
    // Continue when the page is done" on, a follow-up fill adds the next intake unit (FL live run 3,
    // 2026-10-21: nothing ran on the list until the agent clicked "+").
    const step = tabStep(state.tab.carrier);
    if (state.tab.carrier?.unitLists?.some((s) => s.steps.includes(step)) && switchOn('autoAdvance', 'auto-advance')) scheduleAutoFill(pageOf(state.tab.url));
  }
  // A unit list drawn, or its rows changed (the recorder's list_shown): GEICO draws the list 5–7 s
  // after the Next that saved a unit's form, after the follow-up above ran (FL live run 6,
  // 2026-10-21: nothing ran on the vehicle list until the agent clicked "+"). With "Fill the pages"
  // or "Click Continue when the page is done" on, as the "+" is clicked (pickUnitToAdd), a
  // follow-up fill adds the next intake unit.
  if (msg.event === 'list_shown') {
    const step = knownStep(state.tab.carrier, msg.step) ?? tabStep(state.tab.carrier);
    if (state.tab.carrier?.unitLists?.some((s) => s.steps.includes(step)) && (switchOn('autoAdvance', 'auto-advance') || switchOn('autoPages', 'auto-pages'))) scheduleAutoFill(pageOf(state.tab.url));
  }
  if (msg.event === 'step_shown') flushPendingTextChanges();
  // A button the agent clicked themselves (its text, redacted): a helper or a Continue by hand.
  // On a one-address application, the step it was on (a known step name only, as elsewhere).
  if (msg.event === 'agent_click') {
    flushPendingTextChanges();
    const page = samePage(msg.page);
    const step = state.tab.carrier?.layoutSteps ? knownStep(state.tab.carrier, msg.step) : undefined;
    log({ type: 'agent_click', carrier, page, view: viewOf(sender.tab.id, page), ...(step ? { step } : {}), text: redactor(redactionTerms(state.intake.record))(String(msg.text ?? '')).slice(0, 60) });
    agentHelperDone(state.tab.carrier, page, step, msg.text);
    // What starts a quote on a carrier's start page is the agent's own click (quote-owner.js).
    noteQuoteClick(sender.tab.id, String(msg.text ?? ''), sender.tab.url ?? (state.tab?.id === sender.tab.id ? state.tab.url : undefined));
    // Only the Yes to GEICO's discard question: "Discard Changes" only asks it, and "No, please don't
    // discard." keeps the form, which would otherwise be filled as the next unit picked.
    if (/^\s*yes\b.*\bdiscard\b/i.test(String(msg.text ?? '')) && Array.isArray(msg.forms)) releaseDiscardedForms(msg.forms);
  }
  // An error or validation message appeared (a refused Continue): the layout carries the messages.
  if (msg.event === 'new_messages') scheduleLayout(layoutPage, 'messages');
  // The recorder's own exception (recorder.js guarded): logged as the panel logs its own, redacted,
  // with the frames inside the extension's files only (audit 2026-11-07, LEARN-10).
  // It says it took it, so the recorder stops telling it again.
  if (msg.event === 'recorder_error') {
    logCrash({ message: String(msg.message ?? ''), stack: String(msg.stack ?? '') }, 'recorder');
    sendResponse?.({ logged: true });
  }
}

// A helper the agent clicked themselves is done, as one a fill clicked: a later fill doesn't click
// it again (live recording, 2026-10-23: the agent's View bill plan options, then the fill's on the
// way back, so the payment plan page came up twice). Matched as the kit matches a helper (its
// words, on its page or step), and only a quote-wide one: a vehicle's, driver's or trailer's has
// markers of its own, and an Add Vehicle by hand may be another unit's. Not one its words alone don't
// name (`near`, `token`, `within`, `opener`, `unique`: Progressive's cargo and general liability
// "+" read the same), nor one that recalculates (needsRecalculation): whether that is due again
// follows the rates on the page. Nor one whose same-page result the fill checks after its click
// (`verify` other than `{ page }`: cargo's and general liability's Done with this coverage): on a
// quote asking for only one of them, the agent's Done may be another coverage's, or one Progressive
// refused, and a fill's own counts only once the check passes. A page-opening helper (`verify.page`,
// such as View bill plan options or Print, Email, Fax) still counts when the agent clicks it by hand.
function agentHelperDone(carrier, page, step, text) {
  const words = String(text ?? '').trim();
  if (!carrier?.actions?.length || !state.intake?.record || !words || words.length > 80) return;
  let plan;
  try { plan = planFor(state.intake.record, carrier, state.active); } catch { return; }
  const done = plan.filter((s) => s.kind === 'action' && s.action === s.baseAction && !s.needsRecalculation && (!s.verify || !!s.verify.page) && s.text
    && !s.near && !s.token && !s.within && !s.opener && !s.unique
    && (!s.pages?.length || s.pages.includes(page)) && (!s.steps?.length || (!!step && s.steps.includes(step)))
    && new RegExp(s.text, 'i').test(words));
  // Two helpers reading the same (cargo's and general liability's Done with this coverage): the words
  // can't say which was clicked, so neither is done.
  if (done.length !== 1) return;
  const id = done[0].action;
  const doneBefore = state.doneActions.has(id) && !state.doneActions.has(`${id}:changed`);
  state.doneActions.add(id);
  // The quote's finishing action clicked again (Print Quote Proposal after the agent's Recalculate):
  // the proposal is the quote on the page again (noteChangedAfterDone).
  const lifted = state.doneActions.delete(`${id}:changed`);
  persistDoneActions();
  if (lifted) renderSteps();
  // The agent's own click of the finishing action (GEICO's Print Quote Proposal after their own
  // Recalculate): the quote is done, with its chime (noteQuoteDone). Not one done before and not
  // changed since: the same quote printed again.
  if (id === carrier.finishedBy && !doneBefore) noteQuoteDone();
}

export { TEXT_SETTLE_MS, ensureRecorder, flushPendingTextChanges, onRecorderMessage, pageOf, samePage, tellRecorder };
