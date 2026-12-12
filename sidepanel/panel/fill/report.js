// Build the report for the completed fill and append follow-up rows.
import { knownStep } from '../../../src/usage.js';
import { isStandard } from '../../../src/resolution.js';
import { keepReport } from '../core/report-store.js';
import { $ } from '../core/controls.js';
import { state } from '../core/state.js';
import { pageOf } from '../usage/watch.js';
import { announce } from '../announce.js';
import { putReport } from '../coordinator/reports.js';
import { issueSaid } from '../coordinator/issue.js';
import { tabMaps } from '../coordinator/sessions.js';
import { answerSources, currentReportKey, finishLeftOk, groupRows, itemsLeft, reportKey } from '../report-model.js';
import { defaultFilter, needRecord } from '../report-rows.js';
import { mountRows } from '../report-view.jsx';
import { mountReportHead } from '../notes-view.jsx';
import { isOwnDefault } from '../agent-defaults/store.js';
import { REPORT } from '../messages.js';
import { drawList, answerOf } from './rows.js';

/**
 * @param {{
 *   renderSteps: typeof import('../coordinator.js').renderSteps,
 *   refreshAnswers: ReturnType<typeof import('./live.js').liveReview>['refreshAnswers'],
 *   rowActs: ReturnType<typeof import('./actions.js').rowActions>,
 * }} actions
 */
export function fillReport({ renderSteps, refreshAnswers, rowActs }) {
  // After a fill: the page's answers in one list, in the order of their fields on the page. Each
  // answer that went in says what and where it came from (the intake, worked out from it, a TNI
  // standard, the agent, the page) and opens to its source, Change answer and See in intake; each
  // item left for the agent says why, and offers its choices where the panel may put the agent's
  // pick in (agentPickable), or Show on page and Mark done. The report is the fill's own tab and
  // page's (`ctx`; the tab in front when none is given), kept for it while another one is in front.
  function renderReport(frames, ctx = {}) {
    const all = (k) => frames.flatMap((f) => f[k] ?? []);
    const fields = frames.reduce((n, f) => n + (f.fields ?? 0), 0);
    const tabId = ctx.tabId ?? state.tab?.id;
    const page = ctx.page ?? pageOf(state.tab?.url);
    const carrier = ctx.carrier ?? state.tab?.carrier;
    const maps = tabMaps(tabId);
    // The one-address application's step this fill was on, for the page strip and the report's key.
    const step = knownStep(carrier, frames.find((f) => f.stepKey)?.stepKey);
    // A report made again on reopen (restoreReports) is an earlier step's: the tab's step stays.
    if (step && !ctx.restoredAt) state.tabSteps.set(tabId, step);
    const key = ctx.keptKey ?? reportKey(tabId, page, carrier, ctx.active ?? state.active);
    // Kept for the panel opened again (keepReport); one made again from what was kept isn't, nor
    // one that says nothing while its page is filled again.
    const keep = () => { if (!ctx.restoredAt) keepReport(tabId, { key, page, active: { ...(ctx.active ?? state.active) }, at: Date.now(), stopped: !!ctx.stopped, ...(ctx.leftOut ? { leftOut: true } : {}),
      // What earlier passes on this page filled, for the report shown again (restoreReports).
      filledBefore: Object.fromEntries(frames.flatMap((fr) => fr.kept ?? []).filter((x) => maps.filled?.get?.(x.key)).map((x) => [x.key, maps.filled.get(x.key)])), frames }); };
    // A page of tiles only (Most Common Vehicles) has no fields but may still need the agent.
    if (!fields && !all('actions').length && !all('noData').length) {
      // A step the kit couldn't read pauses nothing (rememberFill): its reason alone.
      const halted = frames.find((f) => f.halted && !f.stepUnread) ?? frames.find((f) => f.halted);
      // Still drawing, or Continue not there yet: filled again in a moment (rememberFill), nothing
      // said until then (W43-40, W43-42).
      if (!halted && ctx.retrying) { renderSteps(); return; }
      keep();
      // A page with no question for the fill (a unit list, every unit on it) is done: its dock offers
      // Continue (`empty`, W43-40). One that should have some (notDrawn) still has none, unless a frame
      // reached Continue (held, clicked, or due): a frame that found none of the page's questions
      // (Progressive's hidden frame) doesn't speak for a page the top frame has judged (live recording,
      // 2026-10-24: the vehicle list, every vehicle on it, read "No questions found" with only Fill this
      // page again, where Looks right was due).
      const judged = frames.some((f) => f.held || f.advanced || f.advanceDue);
      putReport({ key, tabId, page, at: ctx.restoredAt ?? Date.now(), ...(ctx.restoredAt ? { restored: true } : {}), ...(halted
        // A panel opened again doesn't keep the pause: a report made again doesn't say it.
        ? (ctx.stopped
          ? { notice: `${REPORT.youStopped.title}. ${REPORT.youStopped.text}` }
          : { error: `${halted.stepUnread || ctx.restoredAt ? '' : REPORT.paused}${halted.reason ?? REPORT.reviewFirst}` })
        // A frame left out (runKit `leftOut`) may hold the page's questions: not said as done.
        : ctx.leftOut ? { notice: `${REPORT.leftOut.title}. ${REPORT.leftOut.text}` }
        : frames.some((f) => f.notDrawn) && !judged ? { notice: REPORT.noQuestions }
          : { notice: REPORT.nothingToFill, empty: true, advanced: frames.find((f) => f.advanced)?.advanced ?? null, unlisted: frames.some((f) => f.unlisted),
            held: frames.some((f) => f.advanced) ? null : frames.find((f) => f.held)?.held ?? null }) }, []);
      renderSteps();
      return;
    }
    keep();
    // Each answer with its frame's place among the page's frames, as each item (itemsLeft).
    const framed = (k) => frames.flatMap((f, frame) => (f[k] ?? []).map((x) => ({ ...x, frame })));
    // An answer whose field the page no longer has (`gone`: pagekit reconcile, liveFrames) has no row:
    // the list shows only what is on the page.
    const filled = framed('filled').filter((x) => !x.otherStep && !x.gone);
    const kept = framed('kept').filter((x) => !x.otherStep && !x.gone);
    const items = itemsLeft(frames);
    const onPage = (x) => Number.isInteger(x.order);
    const needs = [...items.filter(onPage).sort((a, b) => a.frame - b.frame || a.order - b.order), ...items.filter((x) => !onPage(x))];
    const waiting = all('blocked');
    const advanced = frames.find((f) => f.advanced)?.advanced;
    // Buttons not clicked for something open over them on the page (pagekit `coveredHelpers`, a
    // helper's words; `covered`, Continue).
    const covered = [...new Set(frames.flatMap((f) => [...(f.coveredHelpers ?? []), ...(f.covered ? ['Continue'] : [])]))];
    // A page note may depend on the intake (Progressive's Rates for an NTL quote).
    const pageNote = carrier?.agentPages?.[page];
    const agentPage = typeof pageNote === 'function' ? pageNote(state.intake?.record ?? {}) : pageNote;
    // Answers an earlier pass on this page filled (a follow-up pass, after the VIN lookup or a
    // redraw, finds them already there): still ours, shown as filled.
    const before = ctx.filledBefore ? new Map(Object.entries(ctx.filledBefore)) : maps.filled;
    const earlier = kept.filter((x) => !x.differs && before?.get?.(x.key));
    const { fromOf, groupOf, ticks, editedBy } = answerSources(ctx.plan);
    const doneRows = groupRows([
      // `key`/`field`: the field and its label on the page, for checking the answer is still there
      // (checkAnswers) and changing it (changeAnswer); `kind`: what it is when it's no answer of ours.
      // Its value is what the page shows (`now`), not what the fill put in; one the page or the agent
      // changed since (`changed`) is theirs, not counted as the fill's ('changed', 'yours').
      ...filled.map((x) => ({ label: x.label || x.name, value: x.now ?? x.shown ?? '', standard: isStandard(x, 'filled'), own: isOwnDefault(x, 'filled'), path: x.path, from: fromOf.get(x.stepId), edited: editedBy(x.path, fromOf.get(x.stepId)), group: groupOf.get(x.stepId), stepId: x.stepId,
        answer: !x.changed, ...(x.changed ? { kind: x.changed === 'you' ? 'yours' : 'changed' } : {}), key: x.key, field: x.label ?? null, q: x.q ?? null, offPage: x.offPage ?? null, frame: x.frame, order: x.order })),
      ...earlier.map((x) => {
        const was = before.get(x.key);
        return { label: x.label || x.name, value: x.now || was.shown || 'filled', standard: isStandard(x, 'kept') || !!was.standard, own: isOwnDefault(x, 'kept') || !!was.own, path: was.path, from: fromOf.get(x.stepId), edited: editedBy(was.path, fromOf.get(x.stepId)), group: groupOf.get(x.stepId), stepId: x.stepId, answer: true, key: was.shown ? x.key : null, field: x.label ?? null, q: x.q ?? null, offPage: x.offPage ?? null, frame: x.frame, order: x.order };
      }),
      ...all('actions').map((x) => ({ label: 'Clicked', value: x.text || x.id, kind: 'clicked' })),
      ...kept.filter((x) => !x.differs && !earlier.includes(x)).map((x) => ({ label: x.label || x.name, value: 'left as the page had it', standard: isStandard(x, 'kept'), group: groupOf.get(x.stepId), stepId: x.stepId, kind: 'page', frame: x.frame, order: x.order })),
      ...all('skipped').map((x) => ({ label: x.label, value: 'yours, not filled', kind: 'yours' })),
    ], ticks);
    const count = doneRows.filter((row) => row.answer).length;
    // The carrier probably changed this page (pagekit: a known field renamed, or most questions
    // unfamiliar). The rest still filled; Continue waits for the agent.
    const renamedNames = all('renamed').map((x) => '"' + x.name + '"').join(', ');
    const pageChanged = frames.some((f) => f.pageChanged) ? REPORT.pageChanged(carrier?.name, all('unknown').length, renamedNames) : null;
    // Held for the agent's check (Let me look before Continue): the top frame's word.
    const held = advanced ? null : frames.find((f) => f.held)?.held ?? null;
    const stopped = !!ctx.stopped;
    // `halted`: the fill stopped short ("Filling stopped" above the list, or the agent's Stop).
    const entry = { key, tabId, page, step: step ?? null, carrier, plan: ctx.plan ?? [], fields, filled: count, left: needs.length, otherLeft: needs.filter((x) => !finishLeftOk(carrier, x)).length, waiting: waiting.length, covered: covered.length, advanced: advanced ?? null, held, unlisted: frames.some((f) => f.unlisted), at: ctx.restoredAt ?? Date.now(), auto: !!ctx.auto, stopped,
      halted: frames.some((f) => !!f.halted),
      ...(ctx.restoredAt ? { restored: true } : {}),
      list: /** @type {any[]} */ ([]) };
    // The answers and the items in one list, by their place on the page: an item without a field on
    // the page (a helper, a unit without its row) after them, then answers without one (a click).
    const listed = [...doneRows.map((row) => ({ row, at: row })), ...needs.map((x) => ({ x, at: x }))];
    const ordered = [...listed.filter((e) => onPage(e.at)).sort((a, b) => a.at.frame - b.at.frame || a.at.order - b.at.order),
      ...listed.filter((e) => !onPage(e.at) && e.x), ...listed.filter((e) => !onPage(e.at) && e.row)];
    const first = ordered.find((e) => e.x);
    const rctx = { tabId, page, carrier };
    // Each row as data (report-rows.js), the first item open: what is left, the filters and the dock
    // read them; the panel changes them and drawRow draws them.
    entry.list = ordered.map((e) => (e.x ? needRecord(e.x, carrier, page, e === first) : answerOf(e.row)));
    const halted = frames.find((f) => f.halted);
    // What the report says above its list, in this order (drawn by notes-view.jsx: headHost).
    const head = [
      // An agent page's note: a yellow box on a page that needs more attention (`warnPages`:
      // Progressive's NoHit, W44-14), a line of text on the others.
      agentPage ? (carrier?.warnPages?.[page] ? { card: issueSaid({ tone: 'warn', title: carrier.warnPages[page], text: agentPage }) }
        : { line: 'agent-page', text: agentPage }) : null,
      // An answer picked in place of one the page doesn't offer (pagekit `orMost`: GEICO's pay plan
      // with no 11 Payments, W43-32): named here; nothing is left for the agent by it.
      ...filled.filter((x) => x.said).map((x) => ({ line: 'said', text: x.said })),
      // Not clicked through what is open over them (Continue, a helper), which the agent closes.
      !advanced && covered.length
        ? { card: issueSaid({ tone: 'warn', ...REPORT.covered(covered) }) } : null,
      halted ? { card: stopped
        ? issueSaid({ tone: 'quiet', ...REPORT.youStopped })
        : issueSaid({ ...REPORT.fillStopped(halted.reason), role: 'alert' }) } : null,
      pageChanged ? { card: issueSaid({ ...pageChanged, role: 'alert' }) } : null,
      // A frame of the page that never loaded was left out (runKit `leftOut`): its questions weren't read.
      ctx.leftOut ? { card: issueSaid({ tone: 'warn', ...REPORT.leftOut }) } : null,
      advanced ? { done: REPORT.continued(count, advanced) } : null,
    ].filter(Boolean);
    const nodes = [
      head.length ? headHost(entry, head) : null,
      // The AI's messages, and what it suggests without a row, go here, above the list (runAssist):
      // the AI's own place, which no React view draws.
      reportNode('needs-head', true),
      // Buttons waiting on others (Progressive's bill plan before Recalculate) aren't listed: the fill
      // clicks them in turn, and a question one waits on is a row. The fill log keeps them (blockerList).
      entry.list.length ? rowsHost(entry, rctx) : null,
    ].filter((node) => node != null && /** @type {*} */ (node) !== false);
    if (key === currentReportKey()) state.filter = defaultFilter(entry.list);
    putReport(entry, nodes);
    renderSteps();
    if (state.reportFor !== entry || ctx.restoredAt) return;
    announce(REPORT.announce(count, needs.length, held));
    if (held) refreshAnswers();
  }

  // The report's list of answers and items (renderReport), drawn by React from the report's records
  // (report-view.jsx), its buttons doing what rowActs says, on the report's own tab and page (`ctx`).
  function rowsHost(entry, ctx) {
    entry.ctx = ctx;
    const host = reportNode('rows');
    entry.unmountRows = mountRows(host, entry, ctx, rowActs);
    return host;
  }

  // What the report says above its list (renderReport's `head`), drawn by React (notes-view.jsx) into
  // a node of its own, which the panel keeps and moves with the report's others (showReport): drawn
  // once, as a report is made, and shown again as it was.
  function headHost(entry, items) {
    const host = reportNode('report-head');
    entry.unmountHead = mountReportHead(host, items);
    return host;
  }

  // One of a report's nodes, empty: for React to draw into, or the AI's place (`needs-head`).
  function reportNode(className, hidden = false) {
    return Object.assign(document.createElement('div'), { className, hidden });
  }

  // Follow-up answers on the report shown (autoFill), at the end of its list, marked new: a list
  // begun for them where the report had none.
  function appendRows(rows, ctx) {
    const entry = state.reportFor;
    const recs = rows.map((row) => answerOf({ ...row, fresh: true }));
    entry.list = [...(entry.list ?? []), ...recs];
    if (entry.unmountRows) drawList(entry);
    else $('report').append(rowsHost(entry, ctx));
    return recs;
  }

  return { renderReport, appendRows };
}
