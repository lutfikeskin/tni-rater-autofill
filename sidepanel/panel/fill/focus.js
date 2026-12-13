// Keep focus on a review item as it opens, closes or is settled.
import { aiDecisionBlocks } from '../core/pending.js';
import { state } from '../core/state.js';
import { settleRow } from '../report-rows.js';
import { flushSync } from 'react-dom';
import { rowNodes, drawRow, drawRowNow } from './rows.js';

/**
 * @param {{
 *   recount: typeof import('../coordinator.js').recount,
 *   showScreen: typeof import('../record.js').showScreen,
 *   renderDock: typeof import('../coordinator.js').renderDock,
 *   renderSteps: typeof import('../coordinator.js').renderSteps,
 *   scrollBehavior: typeof import('../coordinator.js').scrollBehavior,
 * }} actions
 */
export function rowFocus({ recount, showScreen, renderDock, renderSteps, scrollBehavior }) {
  // An item left for the agent that is settled now (settleRow): answered on the page ('answered'), put
  // in from its row ('picked', with what the page shows), or marked done ('marked', with `undo`).
  function settleNeed(rec, how, undo = null, value = null) {
    // A key alone cannot identify the document of a pending AI choice. Only a
    // verified correction or explicit review may take its controls off this row.
    if (rec.ai && aiDecisionBlocks(rec.ai)) return;
    const node = rowNodes.get(rec);
    const focused = !!node?.contains(document.activeElement);
    settleRow(rec, how, undo, value);
    drawRowNow(rec);
    // Keyboard focus stays on the item: on its Undo, or on its row.
    if (focused) (node.querySelector('.need-note button') ?? node.querySelector('.row-head') ?? node).focus();
    recount();
  }

  // Opens a row of the page's list in place (closing the one open before), or closes it.
  function toggleRow(rec, open = !rec.open) {
    if (open) {
      for (const other of state.reportFor?.list ?? []) {
        if (other === rec || !other.open) continue;
        other.open = false;
        drawRow(other);
      }
    }
    rec.open = open;
    drawRow(rec);
    renderDock();
  }

  // The dock's Show the next one: the next question still needing the agent after the one open now
  // (the first when none is), opened in the Needs tab and brought into view.
  function showNextNeed() {
    if (state.view !== 'page' || state.filter !== 'needs' || state.pastKey) {
      state.view = 'page';
      state.filter = 'needs';
      state.pastKey = null;
      showScreen();
      renderSteps();
    }
    const list = state.reportFor?.list ?? [];
    const open = list.filter((r) => r.type === 'need' && !r.settled && !r.gone);
    if (!open.length) return;
    const now = list.find((r) => r.open);
    const next = (now && open.find((n) => n !== now && list.indexOf(n) > list.indexOf(now))) || open.find((n) => n !== now) || open[0];
    flushSync(() => toggleRow(next, true));
    const node = rowNodes.get(next);
    node?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
    node?.querySelector('.row-head')?.focus({ preventScroll: true });
  }

  return { settleNeed, toggleRow, showNextNeed };
}
