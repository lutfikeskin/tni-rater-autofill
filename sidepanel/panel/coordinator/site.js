// Explain ownership, state differences and carrier holds on the active quote.
import { sourcePlace } from '../../../src/intake-source.js';
import { issueSaid } from './issue.js';
import { quoteProgress } from '../../../src/carriers.js';
import { stateCode } from '../../../src/quote-state.js';
import * as usage from '../../usage-log.js';
import { inExtension } from '../env.js';
import { $ } from '../core/controls.js';
import { keepJournal } from '../core/journal.js';
import { state } from '../core/state.js';
import { pageOf } from '../usage/watch.js';
import { pdfAvailable, pdfPageSaid } from '../pdf/session.js';
import { bindQuoteTab, quoteOwnerIssue } from '../quote-owner.js';
import { reportShown } from './reports.js';
import { showStopPage, showReviewMode } from './stop.js';
import { readQuoteState, stateIssue } from './state.js';

/**
 * @param {{
 *   quotedCarrierPolicy: typeof import('../../../src/util.js').quotedCarrierPolicy,
 *   renderWarnings: typeof import('../record.js').renderWarnings,
 *   openPdf: typeof import('../record.js').openPdf,
 *   renderSteps: () => void,
 *   resumeHeldFill: typeof import('../fill.js').resumeHeldFill,
 * }} actions
 */
export function quoteSite({ quotedCarrierPolicy, renderWarnings, openPdf, renderSteps, resumeHeldFill }) {
  function renderSite() {
    const site = $('site');
    const logo = /** @type {HTMLImageElement} */ ($('site-logo'));
    const caption = $('site-caption');
    const carrier = state.tab?.carrier;
    // A rater site the agent withheld access to (tab.js refreshTab): another site with no address is
    // just not a rater.
    const noAccess = inExtension && !!state.tab?.unreadable;
    // Retain the carrier text as an image-error fallback and for the panel harness.
    site.textContent = !inExtension ? 'Preview only' : carrier ? carrier.name : noAccess ? 'No access to this page' : 'Not a rater page';
    // On a rater page, its logo, page and place in the quote; elsewhere the panel's own name (the
    // dock says what to open).
    $('carrier-line').hidden = !carrier;
    $('brand').hidden = !!carrier;
    // Where the tab is in the quote: its step, "Stage 3 of 7" and a bar (carriers.js quoteProgress).
    const page = pageOf(state.tab?.url);
    const progress = carrier ? quoteProgress(carrier, page, state.tabSteps.get(state.tab.id)) : null;
    $('site-step').hidden = !progress;
    $('site-step').textContent = progress ? `${progress.name} page` : '';
    $('site-count').hidden = !progress;
    $('site-count').textContent = progress ? `Stage ${progress.index + 1} of ${progress.count}` : '';
    const filledHere = reportShown() && !!state.reportFor.fields;
    $('site-track').hidden = !progress;
    // Its marks, drawn by site-view.jsx.
    state.siteTrack = progress ? (carrier.quoteSteps ?? []).map((step, i) => ({
      name: step.name, at: i < progress.index ? 'done' : i === progress.index ? `here${filledHere ? ' filled' : ''}` : null,
    })) : [];
    caption.textContent = [
      carrier ? (carrier.practice ? 'Practice page' : progress ? null : carrier.display?.product ?? null) : null,
      carrier && state.tab?.background ? 'In background' : null,
    ].filter(Boolean).join(' · ');
    caption.hidden = !caption.textContent;
    // The carrier's logo (its `display`, carriers.js); the name, without one.
    const src = carrier?.display?.logo || null;
    const title = state.tab?.background ? 'Working on the quote tab. Go back to it to see the marks.' : '';
    caption.title = title;
    logo.alt = carrier?.name || '';
    logo.title = title;
    if (logo.getAttribute('src') !== src) {
      // Use a fresh image when the carrier changes so an old load event cannot hide the fallback.
      const nextLogo = /** @type {HTMLImageElement} */ (logo.cloneNode(false));
      nextLogo.removeAttribute('src');
      nextLogo.alt = carrier?.name || '';
      nextLogo.hidden = true;
      site.hidden = false;
      nextLogo.onload = () => {
        if (!nextLogo.isConnected) return;
        nextLogo.hidden = false;
        site.hidden = true;
      };
      nextLogo.onerror = () => {
        if (!nextLogo.isConnected) return;
        nextLogo.hidden = true;
        site.hidden = false;
      };
      logo.replaceWith(nextLogo);
      if (src) nextLogo.src = src;
    } else if (!src) {
      logo.hidden = true;
      site.hidden = false;
    }
    // Practice pages aren't recorded: don't say they are.
    state.recordingLine = !!state.intake && !carrier?.practice;
    site.title = title;
    site.classList.toggle('on', !!carrier);
    // Settings' Capture page layout (settings-view.jsx; "Let me look first" is off with Continue when
    // the page is done there too).
    state.captureOff = !(inExtension && carrier);
    showCarrierNote();
    // Another carrier's site shows or hides the current-carrier check (checkShown); only then, so a
    // page change doesn't redraw a check the agent is typing in.
    const checksFor = carrier?.id ?? null;
    if (state.intake && state.checksCarrier !== checksFor) { state.checksCarrier = checksFor; renderWarnings(); }
    showStopPage();
    showStateNote();
    showOwnerNote();
    showReviewMode();
    renderSteps();
  }

  // The intake's current insurance is with the carrier the tab is on (util.js sameCarrier: GEICO or
  // Progressive, misspelled or with a suffix; never AmWINS, a wholesaler): said in red at the top of
  // the page's cards from the tab's arrival on any of that carrier's pages, before any fill, while it
  // stays there (TNI, 2026-10-26, W44-27: the carrier may decline or route the quote). It is about the
  // intake, not the tab's quote, so it needs no evidence the tab holds this client's quote. No stop:
  // filling, follow-ups, helpers, Continue and the AI go on as elsewhere, the carrier's own question is
  // answered from the intake (the agent's for a policy of no type: TNI, 2026-10-26, R9; Progressive's
  // No when that one has expired: T10), and
  // Progressive's DeclinationNotice stays its stop page. Not logged: a
  // fill run that stopped would count a page nothing stopped. Only for a commercial auto policy, or one
  // of no type (util.js quotedCarrierPolicy; TNI, 2026-10-26: answer to PR question 18: not a personal
  // auto or GL-only policy). The intake check screen says it too, on this carrier's site only
  // (prior.carrier-is-quoted, checkShown).
  function showCarrierNote() {
    const carrier = state.tab?.carrier;
    const p = state.intake?.record?.priorInsurance?.[0];
    const on = !!carrier && quotedCarrierPolicy(p, carrier.id);
    if (!on) { state.cards = { ...state.cards, carrier: null }; return; }
    const policy = [p.carrier, p.type, p.expiration ? `expires ${p.expiration}` : null].filter(Boolean).join(' · ');
    state.cards = { ...state.cards, carrier: issueSaid({ role: 'alert', title: `The client's current insurance is with ${carrier.name}`,
      text: `${carrier.name} may decline or route this quote. Check with the client before going on.`,
      compare: [['Intake’s current insurance', policy]], notes: ['Filling goes on as usual.'] }) };
  }

  // The tab's quote is for another state than the intake's garaging state (src/quote-state.js): said
  // above the page's answers, and filling waits, until the pick matches, the intake does, or the
  // agent says the pick is right (for this intake). Also when the pick came before this intake was loaded: the tab's quote
  // doesn't change with the intake. A tab that moves to another carrier forgets its pick.
  // A tab's quote state: a new pick replaces it (the same pick keeps when it was made and whether the
  // agent said it's right); no state forgets it.
  function noteQuoteState(tabId, carrier, code) {
    const was = state.quoteStates.get(tabId);
    const same = was && was.carrier === carrier && was.code === code;
    if (code) state.quoteStates.set(tabId, same ? was : { carrier, code, session: usage.currentSession()?.id ?? null, dismissed: null });
    else state.quoteStates.delete(tabId);
    keepJournal(tabId, code ? {} : { dropped: ['quoteState'] });
    showStateNote();
  }

  // The quote-state page's pick as it is (a state the page restored or defaulted, or picked before
  // the recorder attached): a change would never report it. Read when the recorder announces the
  // page, and when the panel finds the tab on it (a recorder already in the page, after the panel
  // was closed or reloaded, doesn't announce it again). A pick noted while the page is read (a
  // change, a fill) is newer: the read doesn't replace it.
  function seedQuoteState(tabId, carrier, page) {
    if (!state.intake || !carrier?.quoteState?.pages.includes(page)) return;
    const known = state.quoteStates.get(tabId);
    readQuoteState(tabId, carrier).then((shown) => { if (shown != null && state.quoteStates.get(tabId) === known) noteQuoteState(tabId, carrier.id, stateCode(shown)); });
  }

  // The tab's quote state against the intake's garaging state (stateIssue): said in red above the
  // page's answers, with the pick and the intake's address side by side, "<state> is right" and
  // where the address is on the intake. Filling waits meanwhile (dockFor, fillPage, autoFill).
  function showStateNote() {
    const issue = stateIssue();
    if (!issue) { state.cards = { ...state.cards, state: null }; return; }
    const { picked, intake, pick } = issue;
    const name = state.tab.carrier.name;
    const before = pick.session !== (usage.currentSession()?.id ?? null);
    const g = state.intake.record.garaging ?? {};
    const address = [g.street, g.city, [g.state, g.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    const place = sourcePlace('garaging.state', state.intake);
    const pdf = place && pdfAvailable();
    state.cards = { ...state.cards, state: issueSaid({ role: 'alert', title: `This ${name} quote is for ${picked}. The intake says ${intake}.`,
      text: `${before ? `Quote started in ${picked} before this intake was loaded. ` : ''}Start the quote in ${intake}, or check the intake.`,
      compare: [['Rater', picked], [`Intake${place ? pdfPageSaid(place.page, ' page ') : ''}`, address || intake]],
      actions: [
        // The page's opening fill it held goes on (resumeHeldFill); the dock's Fill anyway fills it as the agent's.
        { label: `${picked} is right`, className: 'tinted', onClick: () => { dismissState(); resumeHeldFill(); } },
        pdf ? { label: `See intake${pdfPageSaid(place.page, ' · p')}`, className: 'ghost intake-action', onClick: () => openPdf({ path: 'garaging.state', label: 'Garaging state', kind: 'check' }) } : null,
      ] }) };
  }

  // "<state> is right" or the dock's Fill anyway: the tab's quote state stands for this intake, and
  // filling goes on.
  function dismissState() {
    const issue = stateIssue();
    if (!issue) return;
    issue.pick.dismissed = `${issue.intakeId}|${issue.pick.code}`;
    keepJournal(state.tab.id);
    showStateNote();
    renderSteps();
  }

  // The tab's quote wasn't started with the intake loaded (quote-owner.js): maybe the last client's
  // quote, left open to email or print it, or one open before this intake. Said above the page's answers; pages that open,
  // follow-ups and Continue don't fill there (fillPage, scheduleAutoFill, autoFill) until the agent
  // fills the page themselves or says the quote is this client's.
  function showOwnerNote() {
    const issue = state.intake ? quoteOwnerIssue() : null;
    if (!issue) { state.cards = { ...state.cards, owner: null }; return; }
    const name = state.tab.carrier?.name ?? 'rater';
    const began = issue.owner ? 'Started with another intake.' : 'Open before this intake was loaded.';
    state.cards = { ...state.cards, owner: issueSaid({ tone: 'warn', title: `Is this ${name} quote this client’s?`,
      text: `${began} Nothing fills here until you confirm.`,
      actions: [{ label: 'It’s this client’s quote', className: 'tinted', onClick: claimQuote }] }) };
  }

  // "It's this client's quote": the tab's quote is this intake's from now on, and fills as one.
  function claimQuote() {
    if (!state.intake || !quoteOwnerIssue()) return;
    bindQuoteTab(state.tab.id);
    showOwnerNote();
    renderSteps();
  }

  return { renderSite, showOwnerNote, showStateNote, noteQuoteState, seedQuoteState, dismissState };
}
