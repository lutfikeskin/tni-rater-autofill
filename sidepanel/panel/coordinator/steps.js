// Keep the steps, selected report and action dock in sync.
import { issueSaid } from './issue.js';
import { inExtension, popped } from '../env.js';
import { $ } from '../core/controls.js';
import { state } from '../core/state.js';
import { renderPickers } from '../record/units.js';
import { pageOf } from '../usage/watch.js';
import { pendingAi } from '../assistant/pending.js';
import { fillShown } from '../live.js';
import { earlierReports, quoteFinished, reportKey, reportTitle, stopNoteFor } from '../report-model.js';
import { leftOf, listCounts } from '../report-rows.js';
import { announce } from '../announce.js';
import { showReport, putReport } from './reports.js';
import { pageTabSaid } from './board.js';

/**
 * @param {{
 *   checkShown: typeof import('../record.js').checkShown,
 *   renderDock: () => void,
 *   showScreen: typeof import('../record.js').showScreen,
 * }} actions
 */
export function quoteSteps({ checkShown, renderDock, showScreen }) {
  // Scrolling into view: at once for an agent who asked the system for less motion.
  function scrollBehavior() {
    return matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  }

  // After a fill: the page's answers come into view (steps 2 and 3). An automatic fill doesn't pull
  // the agent out of step 1 while they're working in it.
  function showFinish({ auto = false } = {}) {
    if (auto && state.view === 'check' && $('check-view').contains(document.activeElement)) return;
    state.view = 'page';
    showScreen();
    renderSteps();
    $('page-view').scrollIntoView({ block: 'start', behavior: scrollBehavior() });
  }

  // Shows an earlier page's answers (its report key), read-only, in place of this page's; null goes
  // back to this page's. Nothing on either page changes.
  function showPast(key) {
    state.pastKey = key && state.reports.get(key)?.tabId === state.tab?.id ? key : null;
    renderSteps();
    if (state.pastKey) announce(`Showing the answers of ${reportTitle(state.reports.get(state.pastKey))}, as filled.`);
  }

  // A fill that couldn't finish ('error'), or found nothing to do ('notice'), said above its page's
  // answers (a report is made for a page that has none), where Fill this page retries it. `ctx`: the
  // fill's tab, page, carrier and unit.
  function fillProblem(ctx, text, kind = 'error') {
    const key = reportKey(ctx.tabId, ctx.page, ctx.carrier, ctx.active ?? state.active);
    if (!key) return;
    showReport();
    const entry = state.reports.get(key);
    if (entry) Object.assign(entry, { error: null, notice: null, [kind]: text });
    else putReport({ key, tabId: ctx.tabId, page: ctx.page, at: Date.now(), [kind]: text }, []);
    renderSteps();
  }

  // What's left for the agent on the report shown: its items not settled since (answered on the
  // page or here, marked done, an AI answer the agent accepted). The steps, the filters and the dock
  // follow.
  function recount() {
    const entry = state.reportFor;
    if (!entry?.fields) return;
    // A question gone from the page since (checkItems) isn't left: it holds nothing.
    const { left, otherLeft } = leftOf(entry.list);
    entry.otherLeft = otherLeft;
    if (left === entry.left) return;
    // Settled since the fill: the panel's Continue is a click away now, never on its own.
    entry.settled = !left && entry.left > 0;
    entry.left = left;
    renderSteps();
    announce(left ? `${left} left for you on this page.` : 'Nothing is left for you on this page.');
  }

  function renderSteps() {
    // Pop out or Dock: never while a fill runs.
    $('pop-out').hidden = !inExtension || popped;
    $('dock-back').hidden = !popped;
    $('pop-out').disabled = $('dock-back').disabled = !!state.filling;
    if (!state.intake) { renderDock(); return; }
    // New quote with this intake: not while answers go in (the fill's report would be dropped under it).
    // (client-view.jsx: `state.filling` itself is no store value a view can subscribe to.)
    state.newQuoteOff = !!state.filling;
    // The unit pickers follow the page or step in front (unitListsHere).
    renderPickers();
    const { warnings, done } = state.intake;
    const open = warnings.filter((w, i) => checkShown(w) && !done.includes(i)).length;
    const carrier = state.tab?.carrier;
    const page = pageOf(state.tab?.url);
    const onRater = inExtension && !!carrier;
    const stopped = !!stopNoteFor(carrier, page);
    const report = showReport();
    // The fill running on this tab: its answers in so far, in place of the report.
    // A quick quiet automatic fill (no rows yet) leaves the report in place, as the live list and the
    // dock do (fillShown).
    const filling = state.filling && fillShown(state.fillingFor) && state.fillingFor.tabId === state.tab?.id;
    const filled = !filling && !!report?.fields;
    // Why the last fill didn't finish, or what it found instead of questions (a portal page).
    const error = filling ? null : report?.error ?? null;
    const notice = filling || error ? null : report?.notice ?? null;
    const left = filled ? report.left ?? 0 : 0;
    const steps = {};
    const step = (id, { tone = '', note, open: count = undefined, current, review = false }) => { steps[id] = { tone, note, ...(count !== undefined ? { open: count } : {}), current: !!current, review: !!review }; };
    // The Intake tab.
    step('check', { tone: open ? 'warn' : 'done', note: open ? `${open} to check` : 'All checked', open, current: state.view === 'check' });
    // The page tab: the page in front's fill, then what's left on it for the agent, and Continue;
    // "Quote done" where the quote ends (quoteFinished). Once filled, opening it reads the page again
    // (`review`: the panel's confirm).
    const finished = filled && quoteFinished(carrier, report, page) && !pendingAi(state.tab.id, page).length;
    step('fill', {
      ...pageTabSaid({ onRater, filling, fillingIn: state.fillingFor?.filled ?? 0, error, stopped, filled, report, finished, left,
        aiPending: filled ? pendingAi(state.tab.id, page).length : 0 }),
      current: state.view === 'page',
      review: filled,
    });
    state.steps = steps;
    // The page view: a rater to open, what's wrong about the last fill (state.cards, drawn by
    // cards-view.jsx), the answers.
    state.cards = {
      ...state.cards,
      waiting: onRater ? null : !inExtension ? 'Filling works only in the Chrome extension.'
        : state.tab?.unreadable ? 'The extension can’t read this page. Allow it on this site (toolbar icon or site access), then reload.'
          : 'Open the client’s quote on one of these raters.',
      fill: error ? issueSaid({ title: 'Filling didn’t finish', text: error, role: 'alert' }) : notice ? issueSaid({ tone: 'quiet', title: notice }) : null,
    };
    // Pages filled earlier on this tab (the page menu), and the one picked, shown read-only in place
    // of this page's: never while a fill runs on the tab.
    const earlier = onRater && !filling ? earlierReports() : [];
    const past = earlier.find((e) => e.key === state.pastKey) ?? null;
    if (!past) state.pastKey = null;
    if (!past) $('past').replaceChildren();
    else if (state.pastNodes !== past.nodes) $('past').replaceChildren(...past.nodes);
    state.pastNodes = past?.nodes ?? null;
    const at = (entry) => new Date(entry.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const counts = listCounts(filled ? report.list : []);
    const openNeedVisible = filled && state.filter === 'needs' && report.list.some((r) => r.type === 'need' && r.open && !r.gone);
    const emptyShown = !past && !filling && !openNeedVisible && !(filled && (counts[state.filter] ?? 0) > 0);
    // What the tags and the rater page's marks mean: behind the i in the title.
    const keyHere = !filling && (filled || !!past);
    // A report kept while another page was in front may be out of date.
    const age = filled && !past && report.restored && report.at ? at(report) : null;
    // The list around the answers (state.feed, drawn by feed-view.jsx).
    state.feed = {
      shown: onRater && (filling || filled || !!earlier.length),
      title: filling ? 'Filling now' : filled && !past ? (reportTitle(report) || 'Answers on this page') : earlier.length ? 'Answers' : 'Answers on this page',
      filledCount: filled && !past ? (report.filled ?? 0) : 0,
      pages: earlier.map((e) => ({ key: e.key, title: reportTitle(e) })),
      pastKey: past?.key ?? null,
      pastWhen: past ? `${reportTitle(past)} · filled ${at(past)} · view only` : '',
      report: filled && !past,
      filter: state.filter,
      counts: filled && counts.all && !past ? counts : null,
      empty: !emptyShown ? null : !filled ? 'This page isn’t filled yet.' : state.filter === 'needs' ? 'Nothing needs you on this page.' : state.filter === 'worth' ? 'Nothing flagged as worth a look on this page.' : 'Nothing here.',
      keyOpen: keyHere ? !!state.keyOpen : null,
      unmark: filled && !past,
      age: age ? `From the fill at ${age}. Fill again if the page changed.` : null,
    };
    renderDock();
  }

  return { renderSteps, recount, fillProblem, showPast, showFinish, scrollBehavior };
}
