// @ts-check
// The side panel: usage recording (see src/usage.js for what is and isn't kept).
// One part of the panel; sidepanel.js wires the parts together.
import { redactionTerms } from '../../src/plan.js';
import { planFor } from './plan-for.js';
import { fieldChangeEvent, fillEvents, redactor, knownStep } from '../../src/usage.js';
import { quoteStatePick } from '../../src/quote-state.js';
import * as usage from '../usage-log.js';
import { inExtension } from './env.js';
import { framesReady, keepJournal, logCrash, noteFrameTimeout, persistAgentKeys, persistDoneActions, settleRejectedAi, state, switchOn } from './core.js';
import { releaseDiscardedForms } from './record.js';
import { noteChangedAfterDone, noteQuoteDone, noteQuoteState, onQuotePage, renderSteps, scheduleAutoFill, scheduleLayout, seedQuoteState, showStopPage, stopPageIsOurs, tabMaps, viewOf } from './coordinator.js';
import { answeredOnPage, fillPage, unitArrival } from './fill.js';
import { syncAiBanner } from './assistant.js';
import { noteQuoteClick, quoteOwnerIssue } from './quote-owner.js';
import { changeScopes, pageEditScopes, tabStep } from './scope.js';
import { currentReportKey, stopNoteFor } from './report-model.js';

// ---------------------------------------------------------------------------------------------
// Usage recording (see src/usage.js for what is and isn't kept)

// Free-text typing floods field_change (#587): coalesce consecutive free-text changes (plain text
// boxes and textareas: kind 'text', neither combo nor date) on the same field into one settled
// usage event carrying the first `before`, final `after`, and the last recorder tick's timestamp.
// Agent-edit bookkeeping (agentKeys, answeredOnPage, settleRejectedAi, auto-fill) still runs
// immediately on every recorder message; only the usage log write is deferred until the edit
// settles. 4 s (~2.7 recorder ticks at 1.5 s) bridges brief pauses while reading the intake PDF
// yet flushes promptly to storage. Any other usage event about to be logged flushes it first via
// usage.beforeLog (preserving order before page_layout, fill_run, page_view, agent_click,
// intake_closed, etc.), and page/step/unit/tab/intake/quote changes, fillPage start, recording
// stop, and panel handoff/hide/close flush explicitly. Automatic follow-up fills that log nothing
// do not split typing.
const TEXT_SETTLE_MS = 4000;

/**
 * @typedef {object} PendingTextChange
 * @property {number | null} tabId
 * @property {string | null} carrier
 * @property {string} page
 * @property {string} pageKey
 * @property {string | undefined} step
 * @property {string} view
 * @property {string | null} formsKey
 * @property {string | null} session
 * @property {string | null} intakeId
 * @property {string} t
 * @property {any} change
 * @property {any} ctx
 */
/** @type {PendingTextChange | null} */
let pendingText = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let pendingTextTimer = null;

/** @param {any} c */
function isCoalescedText(c) {
  return c?.kind === 'text' && !c.combo && !c.date;
}

/**
 * Canonical key for the unit forms on screen (GEICO's Vehicles / Drivers & Incidents), ignoring
 * `blank` so typing into a blank form keeps coalescing while switching to another unit's form on
 * the same step splits even when field keys repeat (e.g. ref:GiveFirstName).
 * @param {any} forms
 * @returns {string | null}
 */
function formsKeyOf(forms) {
  if (!Array.isArray(forms) || !forms.length) return null;
  const parts = forms.filter((f) => f && f.list && f.id).map((f) => `${f.list}:${f.id}`).sort();
  return parts.length ? parts.join('|') : null;
}

/** @param {PendingTextChange} a @param {PendingTextChange} b */
function samePendingText(a, b) {
  return a.tabId === b.tabId
    && a.carrier === b.carrier
    && a.pageKey === b.pageKey
    // A missing step on either side matches (AmWINS/GEICO ticks often alternate stepped and
    // step-less on the same box); real step moves flush through noteStep / step_shown.
    && (!a.step || !b.step || a.step === b.step)
    && a.view === b.view
    && (!a.formsKey || !b.formsKey || a.formsKey === b.formsKey)
    && a.session === b.session
    && a.intakeId === b.intakeId
    && a.change.key === b.change.key
    && !!a.change.agent === !!b.change.agent;
}

/**
 * Whether an incoming usage.log batch should flush a pending text edit first.
 * No-op automatic follow-up fills (auto === true with 0 filled, no clicks, no advance, no
 * page_layout) still log fill_run when a frame has unfamiliar questions, a check hold, advanceDue
 * or unlisted; flushing on those would split typing every ~600 ms. Everything else (page_layout,
 * manual/opening fills, automatic fills that filled/clicked/advanced, page_view, agent_click,
 * intake_closed, etc.) flushes first to preserve causal ordering.
 * @param {any[]} events
 */
function shouldFlushBefore(events) {
  if (!Array.isArray(events) || !events.length) return true;
  const run = events.find((e) => e?.type === 'fill_run');
  if (run && run.auto === true && !run.filled && !run.clicked?.length && !run.advanced
    && events.every((e) => e?.type === 'fill_run' || e?.type === 'fill_field')) {
    return false;
  }
  return true;
}

/**
 * Flushes any pending settled free-text field_change event to the usage log.
 * When `tabId` is given, only flushes if the pending edit belongs to that tab.
 * Returns the usage.log write promise (or a resolved promise if nothing was pending).
 * @param {number} [tabId]
 * @returns {Promise<void>}
 */
function flushPendingTextChanges(tabId) {
  if (tabId !== undefined && pendingText?.tabId !== tabId) return Promise.resolve();
  if (pendingTextTimer != null) {
    clearTimeout(pendingTextTimer);
    pendingTextTimer = null;
  }
  const pending = pendingText;
  pendingText = null;
  if (!pending) return Promise.resolve();
  if (String(pending.change.before ?? '') === String(pending.change.after ?? '')) return Promise.resolve();
  return usage.log({
    carrier: pending.carrier,
    page: pending.page,
    view: pending.view,
    t: pending.t,
    session: pending.session,
    intakeId: pending.intakeId,
    ...fieldChangeEvent(pending.change, pending.ctx),
  }) ?? Promise.resolve();
}

// Any other usage event about to be logged (except no-op automatic follow-ups) flushes a pending
// text edit first, so page_layout, fill_run, page_view, agent_click, intake_closed, etc. never
// land before the edit that preceded them.
function registerTextChangeFlush() {
  return usage.beforeLog?.((events) => {
    if (shouldFlushBefore(events)) flushPendingTextChanges();
  });
}
registerTextChangeFlush();

/**
 * Logs a batch of recorder field_changes: plain free-text edits coalesce into one event per settled
 * edit, while choice/checkbox/radio/select/combo/date changes log immediately as before.
 * @param {any[]} changes
 * @param {{ tabId: number | null, carrier: string | null, page: string, step: string | undefined, view: string, forms?: any, session: any, ctx: any }} info
 */
function logFieldChanges(changes, { tabId, carrier, page, step, view, forms, session, ctx }) {
  // Never coalesce text across an intake/session mismatch (loadFile before startSession, or a
  // panel reopened with mismatched stored intake/session); log immediately uncoalesced as main did.
  const sessionMismatch = !!(state.intake?.intakeId && session?.intakeId && state.intake.intakeId !== session.intakeId);
  const pageKey = samePage(page);
  const formsKey = formsKeyOf(forms);
  const now = new Date().toISOString();
  for (const c of changes) {
    if (isCoalescedText(c) && !sessionMismatch) {
      const filledEntry = ctx.filled?.get(c.key);
      const hasLabel = ctx.labels?.has(c.key);
      /** @type {PendingTextChange} */
      const next = {
        tabId,
        carrier,
        page,
        pageKey,
        step,
        view,
        formsKey,
        session: session?.id ?? null,
        intakeId: session?.intakeId ?? null,
        t: now,
        change: { ...c },
        ctx: {
          ...ctx,
          filled: filledEntry ? new Map([[c.key, filledEntry]]) : new Map(),
          labels: hasLabel ? new Map([[c.key, ctx.labels.get(c.key)]]) : new Map(),
        },
      };
      if (pendingText && samePendingText(pendingText, next)) {
        const keptStep = next.step ?? pendingText.step;
        pendingText.change = { ...c, before: pendingText.change.before };
        pendingText.step = keptStep;
        pendingText.formsKey = next.formsKey ?? pendingText.formsKey;
        pendingText.t = now;
        pendingText.ctx = { ...next.ctx, step: keptStep };
        if (pendingTextTimer != null) clearTimeout(pendingTextTimer);
        pendingTextTimer = setTimeout(() => flushPendingTextChanges(), TEXT_SETTLE_MS);
      } else {
        flushPendingTextChanges();
        pendingText = next;
        pendingTextTimer = setTimeout(() => flushPendingTextChanges(), TEXT_SETTLE_MS);
      }
    } else {
      flushPendingTextChanges();
      usage.log({ carrier, page, view, ...fieldChangeEvent(c, ctx) });
    }
  }
}

// Progressive re-renders a page as "<Page>-Reload"; it's the same page.
const samePage = (p) => (p ?? '').replace(/-Reload$/, '');
// Progressive names its pages in ?pageName=; other sites by path or #/route (ids normalised).
const pageOf = (url) => {
  try {
    const u = new URL(url);
    const route = (u.pathname + (u.hash.startsWith('#/') ? u.hash.slice(1).split('?')[0] : '')).replace(/\/(?:[0-9a-f]{8}-[0-9a-f-]{27,}|\d{3,})(?=\/|$)/gi, '/:id');
    return samePage(u.searchParams.get('pageName') || route);
  } catch { return null; }
};

// Watch the rater tab while an intake is loaded. Only carrier pages; never other sites. Practice
// pages get it too (follow-up fills need it) but nothing from them goes in the usage log.
// A recorder already in the page is reused, and may still be paused by a fill the panel never
// finished (closed mid-fill): it is told to resume, unless a fill or AI apply is under way here.
async function ensureRecorder() {
  if (!inExtension || !state.intake || !state.tab?.carrier) return;
  const tabId = state.tab.id;
  // The developer recording's trace goes in with the recorder, whose readers it uses, into the tab
  // being recorded only (again after each page load).
  const trace = state.recording && !state.recording.stopping && (state.recording.tabId === tabId || !!state.recording.extras?.has?.(tabId)) ? ['src/content/trace.js'] : [];
  // The carrier's page adapter goes into the recorder's world too, first: how its fields are keyed
  // (field-key.js) and its pages drawn (the recorder) are its own. The kit's world gets its own copy
  // (injectKit): on Progressive that is the page's world, which this one can't see.
  const adapter = state.tab.carrier.pageAdapter ? [state.tab.carrier.pageAdapter] : [];
  const files = [...adapter, 'src/content/field-key.js', 'src/content/recorder.js', ...trace];
  const inject = (target) => {
    const p = chrome.scripting.executeScript({ target, files });
    if (typeof setTimeout !== 'function') return p;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('recorder timeout')), 2500);
      Promise.resolve(p).then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
    });
  };
  // Every frame, less those whose document hasn't loaded and isn't waited for (framesReady).
  let ready = await framesReady(tabId);
  try {
    await inject(ready ? { tabId, frameIds: ready } : { tabId, allFrames: true });
  } catch (e) {
    // A frame named here went meanwhile, and Chrome refuses the whole call then (runKit): the frames
    // as they are now, once.
    if (ready && /No frame with id/i.test(String(e?.message))) {
      ready = await framesReady(tabId);
      try { await inject(ready ? { tabId, frameIds: ready } : { tabId, allFrames: true }); } catch { return; }
    } else if (e?.message === 'recorder timeout') {
      // Said in the usage log with the tab's next fill (noteFrameTimeout).
      noteFrameTimeout(tabId, 'recorder injection');
      try { await inject({ tabId, frameIds: [0] }); } catch { return; }
    } else {
      return; /* page not ready or not allowed; tried again on the next tab update */
    }
  }
  if (!state.filling) await tellRecorder('resume', tabId);
}

// Injects the recorder into a specific tab (used by concurrent tiled workspace runners without
// relying on `state.tab`). Leaves existing `ensureRecorder()` untouched.
async function ensureRecorderOn(tabId, carrier) {
  if (!inExtension || !state.intake || !Number.isInteger(tabId) || !carrier) return;
  const trace = state.recording && !state.recording.stopping && (state.recording.tabId === tabId || !!state.recording.extras?.has?.(tabId)) ? ['src/content/trace.js'] : [];
  const adapter = carrier.pageAdapter ? [carrier.pageAdapter] : [];
  const files = [...adapter, 'src/content/field-key.js', 'src/content/recorder.js', ...trace];
  const inject = (target) => {
    const p = chrome.scripting.executeScript({ target, files });
    if (typeof setTimeout !== 'function') return p;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('recorder timeout')), 2500);
      Promise.resolve(p).then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
    });
  };
  let ready = await framesReady(tabId);
  try {
    await inject(ready ? { tabId, frameIds: ready } : { tabId, allFrames: true });
  } catch (e) {
    if (ready && /No frame with id/i.test(String(e?.message))) {
      ready = await framesReady(tabId);
      try { await inject(ready ? { tabId, frameIds: ready } : { tabId, allFrames: true }); } catch { return; }
    } else if (e?.message === 'recorder timeout') {
      noteFrameTimeout(tabId, 'recorder injection');
      try { await inject({ tabId, frameIds: [0] }); } catch { return; }
    } else {
      return;
    }
  }
  if (!state.fillingTabs?.[tabId] && !(state.filling && state.fillingFor?.tabId === tabId)) await tellRecorder('resume', tabId);
}

function tellRecorder(cmd, tabId = state.tab?.id) {
  if (!Number.isInteger(tabId)) return Promise.resolve();
  const p = chrome.tabs.sendMessage(tabId, { ra: 'recorder', cmd }).catch(() => {});
  if (typeof setTimeout !== 'function') return p;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { noteFrameTimeout(tabId, `recorder ${cmd}`); resolve(undefined); }, 3000);
    p.finally(() => { clearTimeout(timer); resolve(undefined); });
  });
}

// `sendResponse`: field changes this panel took are answered ({ ok: true }); the recorder keeps the
// agent's edits no panel answered (closed, on another tab or window, no intake) and sends them again
// when a panel attaches or a fill begins (recorder.js `unheard`).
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
      // What the agent answered is no longer left for them in step 3 (an answer cleared still is),
      // and an answer the fill put in that they changed is theirs.
      answeredOnPage(page, byAgent.filter((c) => c.after !== ''));
      settleRejectedAi(page, byAgent, sender).then((released) => {
        if (released && state.tab?.id === sender.tab?.id && pageOf(state.tab?.url) === page) {
          syncAiBanner({ tabId: state.tab.id, page, carrier: state.tab.carrier });
          scheduleAutoFill(page);
        }
      }).catch(() => {});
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

export { TEXT_SETTLE_MS, ensureRecorder, ensureRecorderOn, flushPendingTextChanges, onRecorderMessage, pageOf, samePage, tellRecorder };
