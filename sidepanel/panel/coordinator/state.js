// Read and inherit the selected quote state and check it against the intake.
import { stateMismatch } from '../../../src/quote-state.js';
import * as usage from '../../usage-log.js';
import { inExtension } from '../env.js';
import { keepJournal } from '../core/journal.js';
import { state } from '../core/state.js';

// The quote-state control's pick on the page's top frame, by its field key: the option's text, ''
// for no state, null when it isn't there (or the page can't be read).
async function readQuoteState(tabId, carrier) {
  const key = carrier?.quoteState?.key;
  if (!inExtension || !key) return null;
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, args: [key], func: (k) => {
      const el = [...document.querySelectorAll('select')].find((x) => globalThis.__raterFieldKey?.(x) === k);
      const o = el?.selectedOptions?.[0];
      return el ? (o && o.value !== '' ? o.text : '') : null;
    } });
    return res?.result ?? null;
  } catch { return null; }
}

// Progressive opens the quote in a new tab from its home page: that tab's quote is the one picked
// there. Not while no intake is loaded: the tab isn't watched then, so its pick may be stale.
function inheritQuoteState(tab) {
  if (!state.intake) return;
  const pick = state.quoteStates.get(tab?.openerTabId);
  if (pick && Number.isInteger(tab.id) && !state.quoteStates.has(tab.id)) { state.quoteStates.set(tab.id, { ...pick }); keepJournal(tab.id); }
}

// The tab's quote is for another state than the intake's garaging state (src/quote-state.js), until
// the pick matches, the intake does, or the agent says the pick is right (for this intake). Also
// when the pick came before this intake was loaded: the tab's quote doesn't change with the
// intake. A tab that moves to another carrier forgets its pick. Returns { picked, intake } (state
// names) with the pick, or null.
function stateIssue() {
  const tabId = state.tab?.id;
  let pick = state.quoteStates.get(tabId);
  if (pick && state.tab?.carrier && pick.carrier !== state.tab.carrier.id) { state.quoteStates.delete(tabId); pick = null; keepJournal(tabId, { dropped: ['quoteState'] }); }
  const intakeId = usage.currentSession()?.intakeId ?? null;
  const off = !pick || !state.intake || pick.carrier !== state.tab?.carrier?.id || pick.dismissed === `${intakeId}|${pick.code}`;
  const differs = off ? null : stateMismatch(pick.code, state.intake.record);
  return differs ? { ...differs, pick, intakeId } : null;
}

export { readQuoteState, inheritQuoteState, stateIssue };
