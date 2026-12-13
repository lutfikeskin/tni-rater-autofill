import { afterEach, expect, test, vi } from 'vitest';
import { amwins } from '../../src/carriers/amwins.js';
import { put } from '../replacement/panel/harness.js';
import {
  closePanels, fillsOn, gate, openPanel, setIntake, setTab, settle, tick,
} from '../replacement/panel/safety-07-helpers.js';

const url = 'https://myagency.amwinsadmittedplacement.com/application/businessauto/1';
const carrier = { id: 'amwins', name: 'AmWINS', practice: false, layoutSteps: amwins.layoutSteps };

afterEach(async () => {
  vi.restoreAllMocks();
  await closePanels();
});

async function prepared() {
  const panel = await openPanel();
  const { state } = panel.core;
  setIntake(panel, {});
  put(state, { view: 'page' });
  setTab(panel, { url, carrier });
  const page = panel.usage.pageOf(url);
  state.autoPages.add(page);
  const key = panel.reportModel.currentReportKey();
  state.reports.set(key, { key, tabId: 7, fields: 1, filled: 0 });
  return { panel, page, state };
}

test.each([
  'closing', 'autoPaused', 'resetting', 'newQuoteFailed', 'page', 'carrier', 'step', 'owner',
])('follow-up drops the plan if %s changes during selection', async (reason) => {
  const { panel, page, state } = await prepared();
  const list = gate();
  const selection = vi.spyOn(await import('../../sidepanel/panel/fill/units.js'), 'pickListItem')
    .mockImplementationOnce(async () => { await list.promise; });
  const { fills } = fillsOn(panel.chrome);
  panel.coordinator.scheduleAutoFill(page);
  await tick(650);
  expect(selection).toHaveBeenCalledOnce();
  expect(state.filling).toBe(false);
  switch (reason) {
    case 'page':
      put(state, { tab: { ...state.tab, url: 'https://carrier.test/other' } });
      break;
    case 'carrier': setTab(panel, { url, carrier: { ...carrier, id: 'other' } }); break;
    case 'step': state.tabSteps.set(7, 'Vehicles'); break;
    case 'owner': state.quoteOwners.set(7, 'another-intake'); break;
    default: put(state, { [reason]: true });
  }
  list.open();
  await settle(40);
  expect(fills).toHaveLength(0);
  expect(state.filling).toBe(false);
});

test('the follow-up end marker retains the run, page and trigger', async () => {
  const { panel, state, page } = await prepared();
  const events = [];
  const store = { add: (items) => events.push(...items) };
  put(state, { recording: { tabId: 7, store, fills: [] } });
  const { fills } = fillsOn(panel.chrome);
  panel.coordinator.scheduleAutoFill(page);
  await tick(650);
  await settle(40);
  expect(fills).toHaveLength(1);
  expect(events).toContainEqual(expect.objectContaining({
    kind: 'fill', on: false, run: fills[0].options.run, page, how: 'follow-up',
  }));
  expect(state.fillingFor).toBeNull();
});

test('a tab disappearing before a manual fill leaves nothing queued or running', async () => {
  const { panel, state } = await prepared();
  put(state, { tab: null });
  await panel.fill.fillPage();
  expect(state.pagePending).toBeFalsy();
  expect(state.filling).toBe(false);
});

test('Looks right releases its button when the receipt arrives during reset', async () => {
  const { panel, state, page } = await prepared();
  const button = document.createElement('button');
  button.disabled = true;
  const { fills } = fillsOn(panel.chrome, { kit: { receipt() {
    put(state, { resetting: true });
    return 'receipt';
  } } });
  await panel.fill.lookRight(7, page, carrier, button);
  expect(state.resetting).toBe(true);
  expect(fills).toHaveLength(0);
  expect(button.disabled).toBe(false);
});
