// Handle row buttons including Mark done, Undo and Show on page.
import { redactionTerms } from '../../../src/plan.js';
import { checkDismissedEvent, redactor } from '../../../src/usage.js';
import * as usage from '../../usage-log.js';
import { aiSnapshotFieldMatches } from '../core/snapshots.js';
import { state } from '../core/state.js';
import { persistAgentKeys, persistDoneActions } from '../core/storage.js';
import { runKit } from './kit.js';
import { pageOf } from '../usage/watch.js';
import { announce } from '../announce.js';
import { viewOf } from '../coordinator/views.js';
import { editScope } from '../scope.js';
import { agentPickable, choicesOf } from '../report-model.js';
import { reopenRow } from '../report-rows.js';
import { rowNodes, drawRow, drawRowNow } from './rows.js';

/**
 * @param {{
 *   recount: typeof import('../coordinator.js').recount,
 *   checkItems: ReturnType<typeof import('./live.js').liveReview>['checkItems'],
 *   settleNeed: ReturnType<typeof import('./focus.js').rowFocus>['settleNeed'],
 *   openPdf: typeof import('../record.js').openPdf,
 *   toggleRow: ReturnType<typeof import('./focus.js').rowFocus>['toggleRow'],
 *   agentAnswer: ReturnType<typeof import('./answer.js').manualChoice>,
 * }} actions
 */
export function rowActions({ recount, checkItems, settleNeed, openPdf, toggleRow, agentAnswer }) {
  // "Mark done" on an item left for the agent: they answered it, or it stays as the page has it.
  // Its field then joins the agent's on this page, as an edit there does: no fill changes it and
  // Continue no longer waits on it. Nothing is filled or clicked now (Continue stays its own click),
  // and it can be undone until the agent edits the field. `rec`: its row (needRecord).
  async function markDone(rec, key, tabId, page, x = null) {
    if (!key || state.filling || state.tab?.id !== tabId || pageOf(state.tab?.url) !== page) return;
    // Which question the agent marked done, and why it needed them: the review sees what was
    // waved through, not only what was filled.
    if (x && state.intake && !state.tab?.carrier?.practice) {
      usage.log({ ...checkDismissedEvent(x, { redact: redactor(redactionTerms(state.intake.record)), keySalt: usage.currentSession()?.keySalt }),
        carrier: state.tab.carrier?.id ?? null, page, view: viewOf(tabId, page, state.tab.carrier) });
    }
    const scope = editScope(page);
    const keys = state.agentKeys.get(scope) ?? new Set();
    const had = keys.has(key);
    keys.add(key);
    state.agentKeys.set(scope, keys);
    await persistAgentKeys();
    // Already the agent's (an edit on the page): nothing to undo. The undo takes it back from where
    // it was marked: the step, unit or form may be another by then (Next, a pick, a fill).
    settleNeed(rec, 'marked', had ? null : () => undoMarkDone(rec, key, tabId, page, scope));
  }

  // "Mark done" on a helper's reminder (no field: Progressive's Rates on an NTL quote with cargo, after
  // NTL): the helper joins the tab's done actions, as one the fill clicked, so no fill reports it again
  // and what waits on it goes on. Logged as a Mark done is. It can be undone, as Mark done can.
  async function markActionDone(rec, id, tabId, page, x = null) {
    if (!id || state.filling || state.tab?.id !== tabId || pageOf(state.tab?.url) !== page) return;
    if (x && state.intake && !state.tab?.carrier?.practice) {
      usage.log({ ...checkDismissedEvent(x, { redact: redactor(redactionTerms(state.intake.record)), keySalt: usage.currentSession()?.keySalt }),
        carrier: state.tab.carrier?.id ?? null, page, view: viewOf(tabId, page, state.tab.carrier) });
    }
    const had = state.doneActions.has(id);
    state.doneActions.add(id);
    await persistDoneActions(tabId);
    settleNeed(rec, 'marked', had ? null : async () => {
      if (state.filling || state.tab?.id !== tabId || rec.settled !== 'marked') return;
      state.doneActions.delete(id);
      await persistDoneActions(tabId);
      reopenRow(rec);
      drawRow(rec);
      recount();
    });
  }

  async function undoMarkDone(rec, key, tabId, page, scope = editScope(page)) {
    if (state.filling || state.tab?.id !== tabId || pageOf(state.tab?.url) !== page || rec.settled !== 'marked') return;
    state.agentKeys.get(scope)?.delete(key);
    await persistAgentKeys();
    // Open again: its row says what it waits on, and the note is empty.
    reopenRow(rec);
    drawRowNow(rec);
    rowNodes.get(rec)?.querySelector('.mark-done')?.focus();
    recount();
  }

  // "Show on page" on an item left for the agent: the carrier page scrolls to its field and the
  // field's mark flashes (pagekit reveal), in whichever frame has it. Nothing is filled, clicked or
  // focused there. Only on the item's own tab and page, as for Mark done. A field the page doesn't
  // show now (in a closed section, or gone) is said on the item for a few seconds.
  async function showOnPage(rec, x, tabId, page, carrier) {
    if (!x.key || state.tab?.id !== tabId || pageOf(state.tab?.url) !== page) return;
    let found = false;
    try {
      const frames = await runKit(tabId, carrier, (key, label) => (globalThis.__raterKit ? globalThis.__raterKit?.reveal?.(key, label) === true : null), [x.key, x.label ?? null]);
      found = frames.some((f) => f.result === true);
    } catch { /* the page is navigating */ }
    clearTimeout(whereTimers.get(rec));
    rec.where = found ? null : 'Not on the page now (it may be in a closed section).';
    drawRow(rec);
    if (found) return;
    announce(rec.where);
    whereTimers.set(rec, setTimeout(() => { rec.where = null; drawRow(rec); }, 6000));
    // Gone from the page, not in a closed section the fill knew of: it leaves the list (checkItems).
    checkItems();
  }
  // The timer that clears what Show on page said of a row.
  const whereTimers = new WeakMap();

  // What a row's buttons do (report-view.jsx). Mark done: an item's field, or a helper's reminder by
  // its helper's id (`action`: one the carrier marks markable, Progressive's Rates on an NTL quote with
  // cargo); an item with neither has no Mark done. A pick on the AI's own choice accepts its
  // suggestion (applyAi); Change answer's pick goes in as the agent's.
  function markRow(rec, { tabId, page }) {
    const { x } = rec;
    if (x.key) return markDone(rec, x.key, tabId, page, x);
    if (x.action) return markActionDone(rec, x.action, tabId, page, x);
  }
  function showRow(rec, { tabId, page, carrier }) { return showOnPage(rec, rec.x, tabId, page, carrier); }
  function pickRow(rec, choice, ctx, button = null) {
    if (rec.type === 'answer') return rec.change ? agentAnswer(rec, rec.change.x, choice, ctx, button) : undefined;
    return rec.aiAccept && choice === rec.aiPick ? rec.aiAccept(button) : agentAnswer(rec, rec.x, choice, ctx, button);
  }
  function seeRow(rec) { return openPdf({ path: rec.path, from: rec.from, label: rec.label, kind: 'filled' }); }
  const rowActs = {
    toggleRow: (rec) => toggleRow(rec), markRow, showRow, pickRow, changeRow: (rec, ctx) => changeAnswer(rec, ctx), seeRow,
    node: (rec, el) => { if (el) rowNodes.set(rec, el); else rowNodes.delete(rec); },
  };

  // Change answer on a row that went in: the choices the page offers now, put in for the agent from
  // the row (agentAnswer); a typed answer, or one the panel may not answer, is shown on the page for
  // the agent to change there (showOnPage), where their answer then stays theirs.
  async function changeAnswer(rec, { tabId, page, carrier }) {
    if (state.filling || state.tab?.id !== tabId || pageOf(state.tab?.url) !== page) return;
    if (rec.change) { rec.change = null; drawRow(rec); return; }
    let frames = null;
    try { frames = await runKit(tabId, carrier, () => (globalThis.__raterKit?.decisionSnapshot() ?? null)); } catch { /* the page is navigating */ }
    if (state.tab?.id !== tabId || pageOf(state.tab?.url) !== page) return;
    const matches = aiSnapshotFieldMatches(frames, { key: rec.key, label: rec.field });
    const field = matches.length === 1 ? matches[0].field : null;
    const x = field ? { key: field.key, label: field.label, section: field.section, controlKind: field.kind, q: rec.q ?? null, current: field.current,
      options: choicesOf(field.kind, field.options) } : null;
    if (!x || !agentPickable(x, carrier, page)) {
      rec.note = { text: 'Change it on the rater page. Your answer there stays: no fill puts this one back.', bad: false, undo: null };
      drawRow(rec);
      showOnPage(rec, { key: rec.key, label: rec.field }, tabId, page, carrier);
      return;
    }
    rec.change = { x, options: x.options, current: x.current };
    drawRowNow(rec);
    rowNodes.get(rec)?.querySelector('.change-slot')?.querySelector('button, select')?.focus();
  }

  return rowActs;
}
