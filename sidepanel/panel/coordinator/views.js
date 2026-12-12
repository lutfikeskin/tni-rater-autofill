// Anonymous tab and unit identifiers in the quote log and problem reports.
import * as usage from '../../usage-log.js';
import { state } from '../core/state.js';
import { store } from '../core/storage.js';
import { stepScope, tabStep } from '../scope.js';

// A step counts as continued per page, and on a page about one vehicle or driver (Progressive's
// Add Vehicle, Add Driver) per active vehicle/driver: Add Vehicle looks the same for every
// vehicle, and the next vehicle's page is a new step, not the agent going back. Other pages stay
// quote-wide, so changing a picker never makes a page the agent left new again.
// Which tab and vehicle/driver an event was on, without naming either: the tab's order in this
// quote and, on a page about one vehicle or driver, its number (t1, t2:v0, t1:d1). Reviews use
// it to keep two quote tabs, or two vehicles, apart (scripts/lib/transitions.mjs).
function viewOf(tabId, page, carrier = state.tab?.carrier) {
  if (!Number.isInteger(tabId)) return undefined;
  if (!state.viewTabs.has(tabId)) {
    state.viewTabs.set(tabId, state.viewTabs.size + 1);
    saveViews();
  }
  const entity = stepScope(page, carrier, state.active, tabStep(carrier, tabId)).split('|')[1];
  return `t${state.viewTabs.get(tabId)}${entity ? `:${entity}` : ''}`;
}

// Kept with the quote's session (in session storage, like the intake), so a panel that's closed
// and opened again numbers the quote's tabs as before, and a new quote starts from t1.
function saveViews() {
  store.set('views', { session: usage.currentSession()?.id ?? null, tabs: [...state.viewTabs] })?.catch?.(() => {});
}
function resetViews() {
  state.viewTabs = new Map();
  saveViews();
}

// What a problem report is about: the tab's vehicle, driver or trailer (`view`), and the last fill
// on that tab and page within half an hour (its `run`, `step`, what held Continue, and how long ago
// in seconds), so the review joins the agent's words to what the fill did.
function problemContext(tab, page) {
  if (!tab?.id || !page || !state.intake) return {};
  const last = state.lastRuns?.get(`${tab.id}|${page}`);
  const fresh = last && Date.now() - last.at <= 30 * 60 * 1000;
  return {
    ...(tab.carrier ? { view: viewOf(tab.id, page, tab.carrier) } : {}),
    ...(fresh ? { run: last.run, ...(last.step ? { step: last.step } : {}), blockerList: last.blockers, since: Math.round((Date.now() - last.at) / 1000) } : {}),
  };
}

export { problemContext, resetViews, viewOf };
