import { afterEach, expect, test, vi } from 'vitest';
import { fillAddressKey } from '../../src/shared/fill-address.js';
import { emptyReport } from '../../src/kit/cursor-run.js';
import { amwins } from '../../src/carriers/amwins.js';
import { progressive } from '../../src/carriers/progressive.js';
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

async function prepared(address = url) {
  const panel = await openPanel();
  const { state } = panel.core;
  setIntake(panel, {
    applicant: { name: 'Example Freight' }, garaging: {}, operations: {}, coverage: {},
    vehicles: [], trailers: [], drivers: [], priorInsurance: [],
  });
  put(state, { view: 'page' });
  setTab(panel, { url: address, carrier });
  const page = panel.usage.pageOf(address);
  state.autoPages.add(page);
  const key = panel.reportModel.currentReportKey();
  state.reports.set(key, { key, tabId: 7, fields: 1, filled: 0 });
  return { panel, page, state };
}

test.each([
  'closing', 'autoPaused', 'resetting', 'newQuoteFailed', 'page', 'carrier', 'step', 'owner', 'autoFollowUps',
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
    case 'autoFollowUps': state.switches = { ...state.switches, autoFollowUps: false }; break;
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
  expect(fills[0].options.expectAddress).toBe(fillAddressKey(url));
  expect(events).toContainEqual(expect.objectContaining({
    kind: 'fill', on: false, run: fills[0].options.run, page, how: 'follow-up',
  }));
  expect(state.fillingFor).toBeNull();
});

test.each([
  ['BusinessOwnerInfo-Reload', '111', 1],
  ['BusinessOwnerInfo-Reload', '222', 0],
  ['AddVehicle', '111', 0],
])('FAO first page at dispatch with page %s and quote %s', async (name, quote, expected) => {
  const base = 'https://clpolicy.foragentsonly.com/Express/Default.aspx';
  const address = base + '?pageName=BusinessOwnerInfo&quoteId=111&renderToken=100';
  const { panel } = await prepared(address);
  setTab(panel, { url: address, carrier: progressive });
  const { fills } = fillsOn(panel.chrome);
  const current = `${base}?renderToken=101&quoteId=${quote}&pageName=${name}#fields-2`;
  panel.chrome.openTab({ id: 7, url: current, active: true });
  await panel.fill.fillPage();
  expect(fills).toHaveLength(expected);
  if (expected) expect(fills[0].options).toMatchObject({
    expectPage: 'BusinessOwnerInfo', expectAddress: fillAddressKey(current),
  });
});

test.each([
  [url + '11?renderToken=new#contact-section', 1],
  [url + '22?renderToken=new#contact-section', 0],
])('AmWINS checks the application before dispatch to %s', async (current, expected) => {
  const start = url + '11';
  const { panel } = await prepared(start);
  setTab(panel, { url: start, carrier: amwins });
  const { fills } = fillsOn(panel.chrome);
  panel.chrome.openTab({ id: 7, url: current, active: true });
  await panel.fill.fillPage();
  expect(fills).toHaveLength(expected);
  if (expected) expect(fills[0].options.expectAddress).toBe(fillAddressKey(current));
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

test.each(['queued', 'selecting', 'chrome only'])('a changed quote id cancels the follow-up (%s)', async (when) => {
  const first = url + '11';
  const next = url + '22';
  const { panel, page, state } = await prepared(first);
  setTab(panel, { url: first, carrier: amwins });
  expect(panel.usage.pageOf(next)).toBe(page);
  const pending = gate();
  const read = vi.spyOn(await import('../../sidepanel/panel/fill/units.js'), 'pickListItem')
    .mockImplementationOnce(async () => { await pending.promise; });
  const { fills } = fillsOn(panel.chrome);
  panel.coordinator.scheduleAutoFill(page);
  if (when !== 'queued') {
    await tick(650);
    expect(read).toHaveBeenCalledOnce();
  }
  panel.chrome.openTab({ id: 7, url: next, active: true });
  if (when !== 'chrome only') state.tab = { ...state.tab, url: next };
  pending.open();
  await tick(650);
  await settle(40);
  expect(fills).toHaveLength(0);
  expect(state.filling).toBe(false);
});

test('changing the application id in one quote tab requires a new claim', async () => {
  const { state } = await prepared(url + '11');
  const { bindQuoteTab, noteQuoteTab, quoteOwnerIssue } = await import('../../sidepanel/panel/quote-owner.js');
  noteQuoteTab(7, url + '11');
  expect(quoteOwnerIssue()).toBeNull();
  state.tab = { ...state.tab, url: url + '22' };
  noteQuoteTab(7, state.tab.url);
  expect(quoteOwnerIssue()).toMatchObject({ owner: null });
  bindQuoteTab(7, state.intake.intakeId, url + '11');
  expect(quoteOwnerIssue()).toMatchObject({ owner: null });
  bindQuoteTab(7);
  expect(quoteOwnerIssue()).toBeNull();
});

test('handoff cancels a manual fill before the first stop poll', async () => {
  const { panel, state } = await prepared();
  const pending = gate();
  vi.spyOn(await import('../../sidepanel/panel/fill/units.js'), 'pickListItem')
    .mockImplementationOnce(async () => { await pending.promise; });
  const { fills } = fillsOn(panel.chrome);
  const work = panel.fill.fillPage();
  expect(state.filling).toBe(true);
  expect(state.fillingFor).toBeNull();
  panel.window.onPanelMessage({ ra: 'panel', event: 'opened', id: 'newer', at: Date.now() + 1, popped: true });
  expect(state.closing).toBe(true);
  pending.open();
  await settle(40);
  await tick(120);
  await work;
  expect(fills).toHaveLength(0);
  expect(state.filling).toBe(false);
  expect(state.fillingLock).toBeNull();
});

test('a helper cannot schedule a follow-up for a different quote in its delay', async () => {
  const { panel, page, state } = await prepared(url + '?quote=111');
  const { fills } = fillsOn(panel.chrome);
  expect(panel.fill.afterFill([{ ...emptyReport(), actions: [{ id: 'helper', text: 'Add cargo' }] }], { page, carrier })).toBe(true);
  const next = url + '?quote=222';
  state.tab = { ...state.tab, url: next };
  panel.chrome.openTab({ id: 7, url: next, active: true });
  await tick(1600);
  await settle(40);
  expect(fills).toHaveLength(0);
});
