// Schedule layout capture and reject results from a superseded quote.
import { redactionTerms } from '../../../src/plan.js';
import { planFor } from '../plan-for.js';
import { stopScreen } from '../../../src/carriers.js';
import { fillEvents, sha256Hex, knownStep } from '../../../src/usage.js';
import { notePremium, premiumHere } from '../../../src/premium.js';
import * as usage from '../../usage-log.js';
import { state } from '../core/state.js';
import { viewOf } from './views.js';
import { pageOf } from '../usage/watch.js';
import { runKit } from '../fill/kit.js';
import { editScope } from '../scope.js';
import { layoutErrorKind, sameLayoutScope, superseded } from '../fill-checks.js';
import { quoteOwnerIssue } from '../quote-owner.js';
import { premiumsSeen } from './premium.js';

/**
 * @param {{
 *   showStateNote: () => void,
 *   renderSite: () => void,
 *   afterFill: typeof import('../fill.js').afterFill,
 * }} actions
 */
export function quoteLayouts({ showStateNote, renderSite, afterFill }) {
  // Each page's question layout (ids, question text, options, which choice is picked; no typed
  // text) goes into the usage log whenever it differs from the last one logged for that page, so
  // layouts for every state and product collect themselves as agents quote, and a follow-up
  // question's appearing and going away are both seen. scripts/build-layouts.mjs turns them into
  // test pages. `reason`: fill, or what changed on the page (see scheduleLayout). One at a time, in
  // order, so a page's layouts are logged in the order they were seen.
  function recordLayout(page, reason = 'fill', job = layoutJob(page)) {
    const run = state.layoutChain.then(() => captureLayout(job, reason)).finally(() => { job.done = !job.waitsForFill; });
    state.layoutChain = run.catch(() => {});
    return run;
  }

  // A capture is asked for one quote, tab, page and active vehicle/driver. It's dropped when any of
  // them has changed by the time the page is read or its answer comes back, so a page is never
  // logged under another page's name, another client's quote, context or redaction.
  // Corrected intake facts count too: the page may still show the old ones, and the context and
  // redaction would come from the new.
  function layoutJob(page, session = usage.currentSession()?.id) {
    return { session, tabId: state.tab?.id, carrier: state.tab?.carrier, page, active: JSON.stringify(state.active), revision: state.intakeRevision };
  }

  function jobCurrent(job) {
    return !!job.session && !!state.intake && usage.currentSession()?.id === job.session
      && state.tab?.id === job.tabId && state.tab?.carrier?.id === job.carrier?.id
      && pageOf(state.tab.url) === job.page && JSON.stringify(state.active) === job.active
      && state.intakeRevision === job.revision;
  }

  // The agent corrected the intake: a capture already reading the page is dropped (jobCurrent), and
  // one still waiting is asked again for the corrected intake.
  function intakeEdited() {
    state.intakeRevision++;
    showStateNote();
    const pending = state.layoutPending;
    if (!pending) return;
    cancelLayouts();
    for (const reason of pending.reasons) scheduleLayout(pending.page, reason);
  }

  // `reason`: given for a fill's capture; one asked for by page changes says its reasons when it's
  // logged, since later changes may have handed it theirs.
  async function captureLayout(job, reason) {
    const why = () => reason ?? [...job.reasons].sort().join('+');
    job.waitsForFill = false;
    if (!jobCurrent(job) || job.carrier.practice || superseded(job) || job.carrier.stopPages?.[job.page]) return;
    // A fill started while this page change's capture was queued: reading now could catch the page
    // half filled. It waits for the fill again, as it did before it was queued.
    const fillStarted = () => job.generation !== undefined && state.filling;
    if (fillStarted()) return waitForFill(job);
    const { tabId, carrier, page } = job;
    try {
      const results = await runKit(tabId, carrier, (p, r) => globalThis.__raterKit?.capture(p, r),
        [planFor(state.intake.record, carrier, state.active), redactionTerms(state.intake.record)]);
      if (!jobCurrent(job) || superseded(job)) return;
      if (fillStarted()) return waitForFill(job);
      // The page actually read, as the page itself names it: the tab's address in the panel can
      // lag behind a navigation, and the next page must never be logged under this one's name.
      const top = results.map((r) => r.result).find((f) => f?.isTopFrame);
      if (top?.page !== page) return;
      // On a one-address application, which step (Insured Info, Vehicles, …): otherwise every step
      // would look like one page whose questions come and go. Only as one of the carrier's step
      // names (knownStep), like fill and field-change events: a heading can name the insured, and
      // the tab may still show the previous client's quote. Any other heading: no step.
      const step = carrier.layoutSteps ? knownStep(carrier, top.step) : undefined;
      // A stop step (GEICO's Payment Information, MVR & CLUE) is the agent's alone: no layout of it,
      // whose labels and messages may repeat payment or report details. By its title too, since the
      // kit reads no step when the progress bar and the title disagree.
      const stopTitle = Object.keys(carrier.stopSteps ?? {}).some((n) => String(top.title ?? '').toLowerCase().includes(n.toLowerCase()));
      if ((step && carrier.stopSteps?.[step]) || stopTitle) return;
      const buttons = [...new Set(results.map((r) => r.result).filter(Boolean).flatMap((f) => f.buttons ?? []))];
      noteStopScreen(job, step, buttons);
      // The premium the page quotes, logged when it changed (src/premium.js; not awaited).
      // Not on a quote that isn't shown to be this intake's (quote-owner.js): its premium is another client's.
      if (premiumHere(carrier, page, step) && !quoteOwnerIssue(tabId)) notePremium({ key: `${job.session}|${tabId}|${carrier.id}`, step: step ?? null, seen: premiumsSeen,
        read: async () => (await chrome.scripting.executeScript({ target: { tabId }, func: () => document.body?.innerText ?? '' }))[0]?.result,
        log: (e) => { if (!jobCurrent(job)) return false; usage.log({ carrier: carrier.id, page, view: viewOf(tabId, page, carrier), ...e }); return true; } });
      // What the page said about the answers (validation, errors, help), as pagekit's capture reads
      // and redacts it: the carrier's own wording of a refusal, which no other event carries.
      const messages = [...new Set(results.map((r) => r.result).filter(Boolean).flatMap((f) => f.messages ?? []))].slice(0, 40);
      const fields = results.map((r) => r.result).filter(Boolean).flatMap((f) => f.controls).map((c) => {
        // Agency staff lists (agent of record, agent/producer codes) aren't page structure.
        const staff = /agent|producer/i.test(c.label ?? '');
        return {
          q: c.q ?? null, ref: c.ref ?? null, row: /^\d{1,3}_\d{1,3}$/.test(c.row ?? '') ? c.row : null, kind: c.kind, type: c.type, label: c.label, required: c.required, section: c.section,
          // Element ids (stable ones only) and data-ids: how id-based rules (AmWINS) find the field.
          id: c.id && !/\d{5,}|ext-|-inputEl$/.test(c.id) ? c.id : null, dataId: c.dataId ?? null, name: c.name ?? null,
          options: c.options?.length && !staff ? c.options : undefined,
          optionsTruncated: c.optionsTruncated, mapped: c.wouldFill ?? null,
          // The choice picked now and whether a box has something in it: which answers were on the
          // page when follow-up questions appeared. Only a pick that is one of the captured choices
          // (or a checkbox's state): an editable dropdown's text may be typed or half-searched.
          selected: !staff && c.selected && (c.kind === 'checkbox' || (c.options ?? []).includes(c.selected)) ? c.selected : undefined,
          pageHasValue: c.pageHasValue,
        };
      });
      // Compared with the last layout logged for this page in this quote. Only the structure
      // counts: the questions, their choices and which are required. Answers are in the change
      // events; counting them would log a layout per answer. Yes, No, then Yes again on a
      // question that shows a follow-up logs three layouts. A field renamed under the same number
      // (its data-model name) is a change too: that's the evidence of a carrier rename.
      const shape = fields.map((f) => [f.q ?? f.label, f.ref, f.label, !!f.required, f.options ?? [], !!f.optionsTruncated]);
      // Messages too: the same questions with a new error on them is a page worth recording.
      const signature = await sha256Hex(JSON.stringify(messages.length ? [shape, messages] : shape));
      if (!jobCurrent(job) || superseded(job)) return;
      // Per quote tab too: each tab keeps its own quote state (refreshTab).
      const scope = `${job.session}|${tabId}|${carrier.id}|${editScope(page, carrier, step)}|${step ?? ''}`;
      // An empty page counts only when questions went away (an answer hid the last one) or a message
      // appeared: a fill or an arrival that finds nothing is a page still loading, or one without questions.
      if (!fields.length && !why().split('+').some((r) => r === 'removed' || (r === 'messages' && messages.length))) return;
      if (state.lastLayouts.get(scope) === signature) return;
      state.lastLayouts.set(scope, signature);
      const r = state.intake.record;
      const context = {
        state: r.garaging?.state ?? null,
        businessClass: r.operations?.businessClass ?? null,
        vehicleTypes: [...new Set(r.vehicles.map((v) => v.type).filter(Boolean))],
        trailers: r.trailers.length > 0,
        drivers: r.drivers.length,
        vehicles: r.vehicles.length,
        coverages: Object.entries(r.coverage).filter(([, v]) => v === true || v === 'Yes').map(([k]) => k),
      };
      usage.log({ type: 'page_layout', carrier: carrier.id, page, view: viewOf(tabId, page, carrier), step, reason: why(), context, fields, buttons, ...(messages.length ? { messages } : {}) });
    } catch (e) {
      // A capture overtaken by a later change (a redraw can make its read fail) hands its reasons
      // on instead of reporting a failure for a page that is being captured anyway.
      if (jobCurrent(job) && !superseded(job)) layoutFailed(job, why(), layoutErrorKind(e));
    }
  }

  // A screen that is the agent's (carrier `stopButtons`: GEICO's "Add USDOT Number / Skip", W43-27),
  // or the carrier's stop (`stopped`: GEICO's referral, W44-04), known by a button only it shows, as a
  // layout reads the page: said above the page's answers while the tab shows it (showStopPage: a quiet
  // card, or red for a `stopped` one), its arrival logged as a fill run that stopped, as a stop step's is,
  // and nothing filled, clicked or asked of the AI there (stopNoteFor). A layout read without it, a
  // move to a step or a new document (noteStep, the page_view arrival) ends it; a question or list
  // GEICO draws while the screen is up doesn't (review of #141).
  function noteStopScreen({ tabId, carrier, page }, step, buttons) {
    const name = stopScreen(carrier, buttons);
    const was = state.stopScreens.get(tabId);
    if (name === (was?.name ?? null) && (!name || was.page === page)) return;
    if (name) state.stopScreens.set(tabId, { name, page }); else state.stopScreens.delete(tabId);
    // Not logged as this intake's on a quote that isn't shown to be (quote-owner.js): the stop is another client's.
    if (name && !quoteOwnerIssue(tabId)) usage.log(...fillEvents([{ fields: 0, blockers: [`stop: ${name}`] }], { carrier: carrier.id, page, view: viewOf(tabId, page, carrier), overwrite: false, auto: 'stop', ms: 0, redact: (text) => text, step }));
    if (tabId === state.tab?.id) renderSite();
  }

  function waitForFill(job) {
    job.waitsForFill = true;
    state.layoutPending = job;
    clearTimeout(state.layoutTimer);
    state.layoutTimer = setTimeout(() => layoutWhenQuiet(job), LAYOUT_DELAY_MS);
  }

  // A layout that couldn't be read: counted for the panel, and logged once per quote, page and kind
  // of failure, so it shows up in the review instead of just missing.
  function layoutFailed({ tabId, carrier, page }, reason, error) {
    state.layoutErrors++;
    // Per quote tab, as layouts are: each tab is its own quote.
    const once = `${usage.currentSession()?.id}|${tabId}|${page}|${error}`;
    if (state.layoutErrorsLogged.has(once)) return;
    state.layoutErrorsLogged.add(once);
    usage.log({ type: 'layout_error', carrier: carrier.id, page, view: viewOf(tabId, page, carrier), reason, error });
  }

  // Layouts as the page changes, whether or not anything is filled: on arrival, when questions
  // appear or go away, after an answer changes (which can change another question's choices or
  // make it required without adding a question), and when the agent picks another vehicle or
  // driver. Waits for the page to be quiet after the last change: each change starts a new wait,
  // taking over the reasons of the one before on the same page (whose run, if under way, then stops
  // itself); a change elsewhere just replaces it. A fill logs its own layout when it ends.
  const LAYOUT_DELAY_MS = 1200;
  function scheduleLayout(page, reason) {
    // Only on the carrier's quote pages, named for it: never a portal, account or search page,
    // whose text the intake's redaction may not cover.
    const quotePages = state.tab?.carrier?.layoutUrl ?? state.tab?.carrier?.autoFillUrl;
    if (!state.intake || !state.tab?.carrier || state.tab.carrier.practice || !quotePages?.test(state.tab.url ?? '')) return;
    if (state.layoutHold && !state.layoutReadyTabs.has(state.tab.id)) return;
    const job = { ...layoutJob(page), generation: ++state.layoutGeneration, reasons: new Set([reason]) };
    const before = state.layoutPending;
    if (before && sameLayoutScope(before, job)) before.reasons.forEach((r) => job.reasons.add(r));
    state.layoutPending = state.layoutLatest = job;
    clearTimeout(state.layoutTimer);
    state.layoutTimer = setTimeout(() => layoutWhenQuiet(job), LAYOUT_DELAY_MS);
  }

  // Another intake loaded or the client cleared: a capture still waiting is for the old quote.
  function cancelLayouts() {
    clearTimeout(state.layoutTimer);
    state.layoutPending = null;
  }

  // ...and the tabs still show whatever they showed: maybe the previous client's quote, whose
  // text the new intake's redaction doesn't cover. No layouts from them until they move on.
  function holdLayouts() {
    state.layoutHold = true;
    state.layoutReadyTabs = new Set();
    state.layoutNewTabs = new Set();
    // What was kept for the previous quote's layouts is no use any more.
    state.lastLayouts = new Map();
    // Nor is the previous client's last fill: a problem report must not name it.
    state.lastRuns = new Map();
    state.layoutErrorsLogged = new Set();
    // Nor a stop screen read for the previous client (its note names their USDOT number).
    state.stopScreens = new Map();
  }

  async function layoutWhenQuiet(job, tries = 0) {
    // Not replaced by a later change and still its quote, tab, page and vehicle/driver. Work that
    // isn't live only drops itself. While a fill runs (here or in another tab, and it may fail
    // without logging a layout), the capture waits for it rather than counting on it.
    const live = () => state.layoutPending === job && jobCurrent(job);
    const drop = () => { job.done = true; if (state.layoutPending === job) state.layoutPending = null; };
    const reason = () => [...job.reasons].sort().join('+');
    const afterFill = () => { state.layoutTimer = setTimeout(() => layoutWhenQuiet(job, tries), LAYOUT_DELAY_MS); };
    if (!live()) return drop();
    if (state.filling) return afterFill();
    let busy;
    try {
      busy = (await runKit(job.tabId, job.carrier, () => globalThis.__raterKit?.busy())).some((r) => r.result);
    } catch (e) {
      // Couldn't ask the page: the same as a layout that couldn't be read, unless it moved on.
      if (live()) layoutFailed(job, reason(), layoutErrorKind(e));
      return drop();
    }
    if (!live()) return drop();
    if (state.filling) return afterFill();
    if (busy) {
      // Still loading (an answer's server round trip): look again shortly, a few times at most.
      // A page still busy after that (about eight seconds in all) is counted like one that couldn't
      // be read: nothing else may ask for its layout again.
      if (tries < 6) state.layoutTimer = setTimeout(() => layoutWhenQuiet(job, tries + 1), LAYOUT_DELAY_MS);
      else {
        layoutFailed(job, reason(), 'page busy');
        drop();
      }
      return;
    }
    state.layoutPending = null;
    // No reason given (null, not a fill's): the job says its own when it's logged.
    await recordLayout(job.page, null, job);
  }

  return { cancelLayouts, holdLayouts, recordLayout, scheduleLayout, intakeEdited };
}
