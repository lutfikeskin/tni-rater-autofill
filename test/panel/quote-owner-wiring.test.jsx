import fs from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { carrierForUrl } from '../../src/carriers.js';
import { state } from '../../sidepanel/panel/core.js';
import { onRecorderMessage } from '../../sidepanel/panel/usage.js';
import { noteStep } from '../../sidepanel/panel/pdf-view.js';
import { bindQuoteTab, noteNewTab, noteQuoteTab, quoteOwnerIssue } from '../../sidepanel/panel/quote-owner.js';

// The wiring between the recorder's messages and quote-owner.js, with the real handlers (usage.js
// onRecorderMessage, pdf-view.js noteStep): the agent's click reaches noteQuoteClick, and the stops
// a tab shows are logged as this intake's fill runs only on a tab that is this intake's.

const logged = [];
vi.mock('../../sidepanel/usage-log.js', async (original) => ({ ...(await original()), log: (...events) => { logged.push(...events); return Promise.resolve(); } }));

const GATEWAY = 'https://gateway2.geico.com/';
const GEICO_DASHBOARD = 'https://sales.geico.com/dashboard';
const GEICO_QUOTE = 'https://sales.geico.com/quote';
const ROW = 'C00L00Q000000 (Commercial) SAMPLE NAME- SAMPLE.NAME@E';
const PROGRESSIVE_STOP = 'https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=DeclinationNotice';
const intake = (intakeId) => ({ intakeId, record: { drivers: [], vehicles: [], trailers: [] }, warnings: [], done: [], agentEdited: [] });
const onTab = (id, url) => { state.tab = { id, url, carrier: carrierForUrl(url), background: false, windowId: 1 }; };
const click = (tabId, url, text) => { onTab(tabId, url); onRecorderMessage({ ra: 'usage', event: 'agent_click', page: new URL(url).pathname, text }, { tab: { id: tabId, url }, frameId: 0 }); };
const stops = () => logged.filter((e) => e.type === 'fill_run' && e.auto === 'stop');

beforeEach(() => {
  // What renderSite and renderSteps write on outside React.
  document.body.innerHTML = new DOMParser().parseFromString(fs.readFileSync('sidepanel/sidepanel.html', 'utf8'), 'text/html').body.innerHTML
    + '<button id="pop-out"></button><button id="dock-back"></button><div id="report"></div><div id="past"></div>';
  logged.length = 0;
  for (const m of [state.quoteOwners, state.quoteClicks, state.quoteOpeners, state.quoteStarts, state.quoteArrivals]) m.clear();
  state.quoteEntries.clear();
  state.quoteTabs.clear();
  state.stopScreens?.clear?.();
  state.intake = intake('A');
});
afterEach(() => { state.intake = null; state.tab = null; });

test('the recorder\'s agent_click on the gateway tab is what binds a Start Quote tab and leaves a listed quote\'s tab alone', () => {
  noteQuoteTab(1, GATEWAY);
  click(1, GATEWAY, 'Start Quote');
  expect(state.quoteClicks.get(1)).toMatchObject({ text: 'Start Quote', start: true, intakeId: 'A' });
  noteNewTab({ id: 2, openerTabId: 1, pendingUrl: GEICO_DASHBOARD });
  noteQuoteTab(2, GEICO_DASHBOARD);
  noteQuoteTab(2, GEICO_QUOTE);
  expect(state.quoteOwners.get(2)).toBe('A');
  // A listed quote's row: the same message, not the start button.
  click(1, GATEWAY, ROW);
  expect(state.quoteClicks.get(1)).toMatchObject({ start: false });
  noteNewTab({ id: 3, openerTabId: 1, pendingUrl: GEICO_DASHBOARD });
  noteQuoteTab(3, GEICO_DASHBOARD);
  noteQuoteTab(3, GEICO_QUOTE);
  expect(state.quoteOwners.has(3)).toBe(false);
  // The agent's click on a tab ends the start's arrival there (an agent_click log was written too).
  expect(logged.filter((e) => e.type === 'agent_click').map((e) => e.text)).toEqual(['Start Quote', expect.stringContaining('Commercial')]);
});

// Session 0d1e3c78: a listed quote's tab got automatic fill runs and premiums logged as the intake's.
// A stop is logged as a fill run that stopped, only once the tab is shown to be this intake's quote.
test('a stop page, a stop step: logged as this intake\'s fill run only on a tab that is its quote', () => {
  // Stop page (Progressive's DeclinationNotice) on a tab first seen on it: no one's.
  onTab(4, PROGRESSIVE_STOP);
  noteQuoteTab(4, PROGRESSIVE_STOP);
  expect(quoteOwnerIssue(4)).not.toBeNull();
  onRecorderMessage({ ra: 'usage', event: 'page_view', page: 'DeclinationNotice', from: 'BusinessOwnerInfo', fields: 0 }, { tab: { id: 4, url: PROGRESSIVE_STOP }, frameId: 0 });
  expect(stops()).toEqual([]);
  // The same page on this intake's quote.
  bindQuoteTab(4);
  onRecorderMessage({ ra: 'usage', event: 'page_view', page: 'DeclinationNotice', from: 'BusinessOwnerInfo', fields: 0 }, { tab: { id: 4, url: PROGRESSIVE_STOP }, frameId: 0 });
  expect(stops().map((e) => e.blockers ?? e.page)).not.toEqual([]);

  // A stop step (GEICO's MVR & CLUE) on a listed quote's tab: nothing logged; on its own quote, logged.
  logged.length = 0;
  state.tabSteps?.clear?.();
  noteQuoteTab(7, GEICO_QUOTE);
  onTab(7, GEICO_QUOTE);
  expect(quoteOwnerIssue(7)).not.toBeNull();
  noteStep({ ra: 'usage', event: 'step_shown', page: '/quote', step: 'MVR & CLUE' }, { tab: { id: 7 }, frameId: 0 });
  expect(stops()).toEqual([]);
  state.tabSteps.delete(7);
  bindQuoteTab(7);
  noteStep({ ra: 'usage', event: 'step_shown', page: '/quote', step: 'MVR & CLUE' }, { tab: { id: 7 }, frameId: 0 });
  expect(stops()).toHaveLength(1);
});
