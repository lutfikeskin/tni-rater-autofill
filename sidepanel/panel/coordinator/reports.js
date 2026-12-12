// Store reports and restore the selected report for the current tab.
import { forgetKeptReports } from '../core/report-store.js';
import { $ } from '../core/controls.js';
import { state } from '../core/state.js';
import { currentReportKey } from '../report-model.js';

// Whether a fill has answered the page whose report this is: one made only to say a fill was dropped
// before it began (noteTabLeft's `unfilled`) hasn't, so the page's next fill is its opening one.
/** @param {string | null} key */
function filledReport(key) {
  const report = key ? state.reports.get(key) : null;
  return !!report && !report.unfilled;
}

// Puts the report of the page in front into the page view, keeping the one it replaces with its
// own nodes, so its buttons and the AI's cards work again when its page is back. Returns it.
function showReport() {
  const key = currentReportKey();
  const shown = state.reportFor;
  if ((shown?.key ?? null) === key) return shown;
  if (shown) {
    for (const row of $('report').querySelectorAll?.('.row[data-search-hide]') ?? []) row.removeAttribute('data-search-hide');
    shown.nodes = [...$('report').childNodes];
  }
  const next = key ? state.reports.get(key) ?? null : null;
  // Kept while another page was in front: said in the page view (renderSteps).
  if (next?.nodes) next.restored = true;
  $('report').replaceChildren(...(next?.nodes ?? []));
  state.reportFor = next;
  return next;
}
function reportShown() { return !!showReport(); }

// A fill's report for its page: shown when that page is in front, else kept until it is.
function putReport(entry, nodes) {
  showReport();
  // The report it replaces: its list and its head taken down (report-view.jsx, notes-view.jsx).
  const old = state.reports.get(entry.key);
  if (old && old !== entry) { old.unmountRows?.(); old.unmountHead?.(); }
  state.reports.set(entry.key, entry);
  if (entry.key === currentReportKey()) {
    $('report').replaceChildren(...nodes);
    state.reportFor = entry;
  } else {
    entry.nodes = nodes;
  }
}

// Forgets the reports `drop` picks (all: a new or cleared client; a closed tab's; one page's).
/** @param {(entry: any) => boolean} [drop] */
function dropReports(drop = (entry) => true) {
  for (const [key, entry] of state.reports) {
    if (!drop(entry)) continue;
    state.reports.delete(key);
    entry.unmountRows?.();
    entry.unmountHead?.();
  }
  forgetKeptReports(drop);
  if (state.reportFor && state.reports.get(state.reportFor.key) !== state.reportFor) {
    state.reportFor = null;
    $('report').replaceChildren();
  }
}

export { filledReport, showReport, reportShown, putReport, dropReports };
