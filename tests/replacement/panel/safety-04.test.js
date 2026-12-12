// Replaces test/sidepanel-safety.test.mjs lines 4538–6002: layout captures, stop pages, the panel's windows and copies, the quote state, through the real modules.
import { flushSync } from 'react-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { amwins } from '../../../src/carriers/amwins.js';
import { geico } from '../../../src/carriers/geico.js';
import { progressive } from '../../../src/carriers/progressive.js';
import { makeChrome } from './chrome-fake.js';
import {
  assistPanel,
  closePanels,
  commandsOf,
  fakePage,
  fixtureIntake,
  flush,
  gate,
  layoutPanel,
  layoutRecord,
  message,
  mountReportBox,
  openPanel,
  panelOf,
  pdfFile,
  progressiveUrl,
  settleReal,
} from './safety-04-helpers.js';
import { panelStylesheet, put } from './harness.js';

afterEach(() => {
  vi.useRealTimers();
  closePanels();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const hazmat = () => ({
  q: '2A1',
  kind: 'radio',
  label: 'Hauls hazmat?',
  options: ['Yes', 'No'],
  selected: 'Yes',
});
const placards = () => ({ q: '2A2', kind: 'text', label: 'Placards carried' });
/** @param {Record<string, unknown>[]} events */
const fieldsOf = (events, i = 0) =>
  /** @type {{ q?: string, label?: string, selected?: string }[]} */ (events[i].fields);
/** The tab in front, moved to another address or id. @param {{ core: { state: import('../../../types.js').PanelState } }} t @param {Record<string, unknown>} patch */
const moveTab = (t, patch) => put(t.core.state, { tab: { ...t.core.state.tab, ...patch } });

test('a layout keeps a pick only when it is one of the captured choices', async () => {
  const t = await layoutPanel(() => [
    { q: '2B1', kind: 'select', label: 'Make', options: ['FORD', 'ISUZU'], selected: 'FORD' },
    // An editable dropdown with text typed into it: not a choice from its list.
    {
      q: '2B2',
      kind: 'select',
      label: 'Model',
      options: ['NPR', 'NQR'],
      selected: 'Transit 250 typed',
    },
    { q: '2B3', kind: 'checkbox', label: 'Same as mailing', options: [], selected: 'checked' },
  ]);
  await t.coordinator.recordLayout('Vehicles', 'changed');
  expect(fieldsOf(t.layouts()).map((f) => f.selected)).toEqual(['FORD', undefined, 'checked']);
});

test('a queued capture is dropped when the tab, page or active vehicle changed before or while it reads', async () => {
  const t = await layoutPanel(() => [hazmat()]);
  // Asked on Vehicles; the agent is on Drivers by the time the queue gets to it.
  const busy = gate();
  put(t.core.state, { layoutChain: busy.promise });
  const queued = t.coordinator.recordLayout('Vehicles', 'changed');
  moveTab(t, { url: progressiveUrl('Drivers') });
  busy.release();
  await queued;
  expect(t.page.reads).toEqual([]);
  // Reading Vehicles when the panel switches to the second vehicle, or another tab.
  moveTab(t, { url: progressiveUrl('Vehicles') });
  t.page.onCapture = () => put(t.core.state, { active: { vehicles: 1 } });
  await t.coordinator.recordLayout('Vehicles', 'changed');
  put(t.core.state, { active: {} });
  t.page.onCapture = () => moveTab(t, { id: 2 });
  await t.coordinator.recordLayout('Vehicles', 'changed');
  expect(t.page.reads).toEqual(['capture', 'capture']);
  expect(t.logged).toEqual([]);
  // Nothing changed while it reads: logged under the page it was asked for.
  moveTab(t, { id: 1 });
  await t.coordinator.recordLayout('Vehicles', 'changed');
  expect(t.layouts().map((e) => [e.page, e.reason])).toEqual([['Vehicles', 'changed']]);
});

test('reasons belong to the capture they were given to', async () => {
  const t = await layoutPanel(() => [hazmat()]);
  // A capture for Vehicles is asking whether the page is quiet when the agent opens Drivers.
  t.coordinator.scheduleLayout('Vehicles', 'changed');
  t.page.onBusy = () => {
    moveTab(t, { url: progressiveUrl('Drivers') });
    t.coordinator.scheduleLayout('Drivers', 'arrived');
  };
  await t.fire();
  await t.fire();
  expect(t.logged.map((e) => [e.page, e.reason])).toEqual([['Drivers', 'arrived']]);
  expect(t.core.state.layoutPending).toBe(null);
});

test('a change in a child frame schedules the layout of the quote page around it', async () => {
  const t = await layoutPanel(() => [hazmat()]);
  t.usage.onRecorderMessage(
    { ra: 'usage', event: 'new_fields', page: '/widgets/address-frame', keys: ['x'] },
    { tab: { id: 1 }, frameId: 3 },
  );
  await t.fire();
  expect(t.logged.map((e) => [e.type, e.page, e.reason])).toEqual([
    ['page_layout', 'Vehicles', 'appeared'],
  ]);
});

test('layout errors are logged by kind, never with their message', async () => {
  const t = await layoutPanel(() => []);
  const kinds = [
    'Frame with ID 0 was removed.',
    'No tab with id: 12.',
    'Cannot access contents of url "https://example.test/quote?id=55501".',
    'globalThis.__raterKit is undefined',
    'Unexpected value 1FTBR3X87MKA12345',
  ].map((m) => t.fillChecks.layoutErrorKind(new Error(m)));
  expect(kinds).toEqual([
    'frame gone',
    'tab gone',
    'page not accessible',
    'kit missing',
    'other Error',
  ]);
  expect(t.fillChecks.layoutErrorKind(new TypeError('x'))).toBe('other TypeError');
  expect(t.fillChecks.layoutErrorKind('a string with a VIN 1FTBR3X87MKA12345')).toBe('other');
});

// The layout's signature is a SHA-256 of its shape (src/usage.js sha256Hex, Web Crypto): the change
// lands while the platform's digest runs, after the page was read and before the layout is logged.
test('a capture whose quote, page or vehicle changes while its layout is being compared is dropped', async () => {
  const t = await layoutPanel(() => [hazmat()]);
  const real = globalThis.crypto;
  /** @type {(() => void) | null} */
  let during = null;
  vi.stubGlobal('crypto', {
    randomUUID: () => real.randomUUID(),
    getRandomValues: (/** @type {Uint8Array<ArrayBuffer>} */ a) => real.getRandomValues(a),
    subtle: {
      digest: async (/** @type {string} */ algorithm, /** @type {BufferSource} */ data) => {
        during?.();
        return real.subtle.digest(algorithm, data);
      },
    },
  });
  during = () => put(t.core.state, { active: { vehicles: 1 } });
  await t.coordinator.recordLayout('Vehicles', 'changed');
  put(t.core.state, { active: {} });
  during = () => t.usageLog.restoreSession({ id: 'quote-2', intakeId: 'intake-1' });
  await t.coordinator.recordLayout('Vehicles', 'changed');
  expect(t.page.reads).toEqual(['capture', 'capture']);
  expect(t.logged).toEqual([]);
  // Nothing changed meanwhile: logged.
  during = null;
  await t.coordinator.recordLayout('Vehicles', 'changed');
  expect(t.layouts().length).toBe(1);
});

test('a page still busy after the retries is counted, not silently dropped', async () => {
  const t = await layoutPanel(() => []);
  t.page.busy = true;
  t.coordinator.scheduleLayout('Vehicles', 'changed');
  for (let i = 0; i < 6; i++) await t.fire();
  expect(t.core.state.layoutErrors).toBe(0);
  await t.fire();
  expect(t.core.state.layoutErrors).toBe(1);
  expect(t.logged.map((e) => [e.type, e.reason, e.error])).toEqual([
    ['layout_error', 'changed', 'page busy'],
  ]);
  expect(t.core.state.layoutPending).toBe(null);
});

test('an arrival is captured even when the top frame has no fields of its own', async () => {
  const t = await layoutPanel(() => [hazmat()]);
  // The form is in child frames: the top frame reports the arrival with no fields.
  t.usage.onRecorderMessage(
    { ra: 'usage', event: 'page_view', page: 'Vehicles', from: 'Drivers', fields: 0 },
    { tab: { id: 1 } },
  );
  await t.fire();
  expect(t.layouts().map((e) => [e.page, e.reason])).toEqual([['Vehicles', 'arrived']]);
});

test('picking another vehicle replaces a capture waiting for the previous one', async () => {
  /** @type {object[]} */
  const controls = [hazmat()];
  const t = await layoutPanel(() => controls);
  t.coordinator.scheduleLayout('Vehicles', 'arrived');
  put(t.core.state, { active: { vehicles: 1 } });
  t.coordinator.scheduleLayout('Vehicles', 'picked');
  await t.fire();
  expect(t.layouts().map((e) => e.reason)).toEqual(['picked']);
  // The vehicle/driver picker asks for the layout, in place of the one waiting for the vehicle before.
  t.coordinator.scheduleLayout('Vehicles', 'arrived');
  controls.push(placards());
  await t.record.pickUnit('vehicles', 2);
  await t.fire();
  expect(t.core.state.active.vehicles).toBe(2);
  expect(t.layouts().map((e) => [e.reason, e.view])).toEqual([
    ['picked', 't1'],
    ['picked', 't1'],
  ]);
  expect(t.page.reads.filter((r) => r === 'capture').length).toBe(2);
});

test("layouts are taken by themselves only on the carrier's named quote pages", async () => {
  const t = await layoutPanel(() => []);
  const scheduled = () => {
    const asked = t.core.state.layoutPending !== null;
    t.coordinator.cancelLayouts();
    return asked;
  };
  // A carrier with no quote-page address: its portal, account and search pages are never
  // captured on their own; fills still record theirs.
  moveTab(t, { carrier: { id: 'portal-only' } });
  t.coordinator.scheduleLayout('Vehicles', 'arrived');
  expect(scheduled()).toBe(false);
  moveTab(t, {
    carrier: { id: 'progressive', autoFillUrl: /\/Express\/Default\.aspx/ },
    url: 'https://portal.example/Home/Search',
  });
  t.coordinator.scheduleLayout('Vehicles', 'arrived');
  expect(scheduled()).toBe(false);
  moveTab(t, { url: 'https://portal.example/Express/Default.aspx?pageName=Vehicles' });
  t.coordinator.scheduleLayout('Vehicles', 'arrived');
  expect(scheduled()).toBe(true);
  // GEICO: the quote at sales.geico.com/quote, never the agent gateway or the dashboard (portal
  // pages, whose text the intake's redaction may not cover).
  moveTab(t, { carrier: geico });
  for (const [url, quote] of /** @type {const} */ ([
    ['https://sales.geico.com/quote', true],
    ['https://sales.geico.com/quote?step=2', true],
    ['https://sales.geico.com/quotes', false],
    ['https://sales.geico.com/dashboard', false],
    ['https://gateway2.geico.com/', false],
    ['https://gateway2.geico.com/quote', false],
  ])) {
    moveTab(t, { url });
    t.coordinator.scheduleLayout('/quote', 'arrived');
    expect(scheduled(), url).toBe(quote);
  }
});

test('two quote tabs keep their own last layout', async () => {
  const t = await layoutPanel(() => [hazmat()]);
  await t.coordinator.recordLayout('Vehicles', 'arrived');
  moveTab(t, { id: 2 });
  await t.coordinator.recordLayout('Vehicles', 'arrived');
  expect(t.layouts().length).toBe(2);
});

// The old harness called the stale timer's function by hand; the panel clears that timer, so the
// old request never runs: the page is asked once whether it is quiet and read once.
test('an intake correction redoes a waiting capture and drops one already reading the page', async () => {
  /** @type {object[]} */
  const controls = [hazmat()];
  const t = await layoutPanel(() => controls);
  t.coordinator.scheduleLayout('Vehicles', 'arrived');
  t.coordinator.intakeEdited();
  await t.fire();
  expect(t.page.reads).toEqual(['busy', 'capture']);
  expect(t.layouts().map((e) => e.reason)).toEqual(['arrived']);
  // A correction while the page is being read: that capture is dropped.
  t.page.onCapture = () => t.coordinator.intakeEdited();
  controls.push(placards());
  await t.coordinator.recordLayout('Vehicles', 'changed');
  expect(t.page.reads.at(-1)).toBe('capture');
  expect(t.layouts().length).toBe(1);
});

test('after an intake is loaded, a tab gives layouts only once it shows a new page or is filled', async () => {
  const t = await layoutPanel(() => [hazmat()]);
  const sender = { tab: { id: 1 } };
  // The previous client's quote is still in the tab when the next PDF is loaded.
  t.coordinator.holdLayouts();
  t.usage.onRecorderMessage(
    { ra: 'usage', event: 'new_fields', page: 'Vehicles', keys: ['x'] },
    sender,
  );
  t.coordinator.scheduleLayout('Vehicles', 'arrived');
  expect(t.core.state.layoutPending).toBe(null);
  // A reload of the same page isn't a new page either.
  t.usage.onRecorderMessage(
    { ra: 'usage', event: 'page_view', page: 'Vehicles', from: 'Vehicles', fields: 3 },
    sender,
  );
  expect(t.core.state.layoutPending).toBe(null);
  // The agent opens another page of the quote (or fills it with this intake): layouts again.
  moveTab(t, { url: progressiveUrl('Drivers') });
  t.usage.onRecorderMessage(
    { ra: 'usage', event: 'page_view', page: 'Drivers', from: 'Vehicles', fields: 3 },
    sender,
  );
  await t.fire();
  expect(t.layouts().map((e) => [e.page, e.reason])).toEqual([['Drivers', 'arrived']]);
});

test('a queued capture is dropped for a later change on its page, which gets its reasons', async () => {
  /** @type {object[]} */
  const controls = [hazmat()];
  const t = await layoutPanel(() => controls);
  // Another capture is still running, so this one waits in the queue.
  const running = gate();
  put(t.core.state, { layoutChain: running.promise });
  t.coordinator.scheduleLayout('Vehicles', 'changed');
  await t.tick();
  expect(t.core.state.layoutPending).toBe(null);
  // Another answer changes before it starts.
  controls.push(placards());
  t.coordinator.scheduleLayout('Vehicles', 'appeared');
  running.release();
  await t.settle();
  expect(t.logged.length).toBe(0);
  await t.fire();
  expect(t.layouts().map((e) => [e.reason, fieldsOf(t.layouts()).length])).toEqual([
    ['appeared+changed', 2],
  ]);
});

test('layout errors are logged once per quote tab, not once for all tabs', async () => {
  const t = await layoutPanel(() => {
    throw new Error('Frame with ID 0 was removed.');
  });
  await t.coordinator.recordLayout('Vehicles', 'arrived');
  moveTab(t, { id: 2 });
  await t.coordinator.recordLayout('Vehicles', 'arrived');
  expect(t.logged.map((e) => e.type)).toEqual(['layout_error', 'layout_error']);
});

test('a capture is logged only when the page read is the page it was asked for', async () => {
  const t = await layoutPanel(() => [hazmat()]);
  // The panel still has the old address while the tab has already moved on to Drivers.
  t.page.domPage = 'Drivers';
  await t.coordinator.recordLayout('Vehicles', 'arrived');
  expect(t.logged).toEqual([]);
  t.page.domPage = undefined;
  await t.coordinator.recordLayout('Vehicles', 'arrived');
  expect(t.logged.length).toBe(1);
});

test('a change while a capture is asking whether the page is quiet starts a new wait with both reasons', async () => {
  /** @type {object[]} */
  const controls = [hazmat()];
  const t = await layoutPanel(() => controls);
  t.coordinator.scheduleLayout('Vehicles', 'changed');
  // The page changes again while the first capture is asking.
  t.page.onBusy = () => {
    controls.push(placards());
    t.coordinator.scheduleLayout('Vehicles', 'appeared');
  };
  await t.fire();
  expect(t.logged).toEqual([]);
  await t.fire();
  expect(t.layouts().map((e) => [e.reason, fieldsOf(t.layouts()).length])).toEqual([
    ['appeared+changed', 2],
  ]);
});

test('of two queued captures for one page, the later logs with both reasons', async () => {
  /** @type {object[]} */
  const controls = [hazmat()];
  const t = await layoutPanel(() => controls);
  const running = gate();
  put(t.core.state, { layoutChain: running.promise });
  t.coordinator.scheduleLayout('Vehicles', 'changed');
  await t.tick();
  controls.push(placards());
  t.coordinator.scheduleLayout('Vehicles', 'appeared');
  await t.tick();
  expect(t.core.state.layoutPending).toBe(null);
  running.release();
  await t.settle();
  expect(t.layouts().map((e) => e.reason)).toEqual(['appeared+changed']);
});

test('after an intake is loaded, only a tab opened since may give its first page without a new page or fill', async () => {
  const t = await layoutPanel(() => [hazmat()]);
  t.coordinator.holdLayouts();
  // A tab that was already open gets a recorder for the first time: it may show the old quote.
  t.usage.onRecorderMessage(
    { ra: 'usage', event: 'page_view', page: 'Vehicles', from: null, fields: 3 },
    { tab: { id: 1 } },
  );
  expect(t.core.state.layoutPending).toBe(null);
  // The quote Progressive opens in a new tab.
  t.core.state.layoutNewTabs.add(2);
  moveTab(t, { id: 2 });
  t.usage.onRecorderMessage(
    { ra: 'usage', event: 'page_view', page: 'Vehicles', from: null, fields: 3 },
    { tab: { id: 2 } },
  );
  await t.fire();
  expect(t.layouts().map((e) => e.reason)).toEqual(['arrived']);
});

test('a queued page-change capture waits again when a fill starts before it reads the page', async () => {
  const t = await layoutPanel(() => [hazmat()]);
  const running = gate();
  put(t.core.state, { layoutChain: running.promise });
  t.coordinator.scheduleLayout('Vehicles', 'changed');
  await t.tick();
  // The agent clicks Fill this page before the queue gets to it.
  put(t.core.state, { filling: true });
  running.release();
  await t.settle();
  expect(t.logged).toEqual([]);
  expect(t.page.reads).toEqual(['busy']);
  expect(t.core.state.layoutPending).toBeTruthy();
  put(t.core.state, { filling: false });
  await t.fire();
  expect(t.layouts().map((e) => e.reason)).toEqual(['changed']);
});

test('a capture overtaken by a later change does not report its failure, and hands its reasons on', async () => {
  let fail = true;
  const t = await layoutPanel(() => {
    if (!fail) return [hazmat()];
    fail = false;
    throw new Error('Frame with ID 0 was removed.');
  });
  t.coordinator.scheduleLayout('Vehicles', 'changed');
  // The page redraws for a second answer while the first capture reads it.
  t.page.onCapture = () => t.coordinator.scheduleLayout('Vehicles', 'appeared');
  await t.fire();
  expect(t.core.state.layoutErrors).toBe(0);
  await t.fire();
  expect(t.logged.map((e) => [e.type, e.reason])).toEqual([['page_layout', 'appeared+changed']]);
});

test('a page whose last question goes away logs its empty layout, so the question coming back does too', async () => {
  let controls = [hazmat()];
  const t = await layoutPanel(() => controls);
  await t.coordinator.recordLayout('Vehicles', 'arrived');
  const shown = controls;
  controls = [];
  await t.coordinator.recordLayout('Vehicles', 'removed');
  controls = shown;
  await t.coordinator.recordLayout('Vehicles', 'appeared');
  expect(t.layouts().map((e, i) => [e.reason, fieldsOf(t.layouts(), i).length])).toEqual([
    ['arrived', 1],
    ['removed', 0],
    ['appeared', 1],
  ]);
});

test('an empty page is logged only when questions went away, never from a fill or an arrival', async () => {
  /** @type {object[]} */
  let controls = [];
  const t = await layoutPanel(() => controls);
  // A fill that ran before the page drew its questions, or an arrival on a page still loading.
  await t.coordinator.recordLayout('Vehicles', 'fill');
  await t.coordinator.recordLayout('Vehicles', 'arrived');
  expect(t.logged).toEqual([]);
  controls = [hazmat()];
  await t.coordinator.recordLayout('Vehicles', 'arrived');
  controls = [];
  await t.coordinator.recordLayout('Vehicles', 'changed+removed');
  expect(t.layouts().map((e, i) => [e.reason, fieldsOf(t.layouts(), i).length])).toEqual([
    ['arrived', 1],
    ['changed+removed', 0],
  ]);
});

test('a one-address application names the step of each layout, and steps are compared apart', async () => {
  /** @type {object[]} */
  let controls = [{ label: 'VIN', kind: 'text' }];
  const t = await layoutPanel(() => controls);
  moveTab(t, { carrier: { id: 'amwins', layoutUrl: /./, layoutSteps: amwins.layoutSteps } });
  t.page.domStep = 'Vehicles';
  await t.coordinator.recordLayout('Vehicles', 'arrived');
  // The visible headings, as one of the carrier's step names (knownStep).
  t.page.domStep = 'Draft Application Saved! / coverages';
  controls = [{ label: 'Exclude Collision Coverage', kind: 'radio', options: ['Yes', 'No'] }];
  await t.coordinator.recordLayout('Vehicles', 'changed');
  // Back on the Vehicles step, unchanged: already logged for that step.
  t.page.domStep = 'Vehicles';
  controls = [{ label: 'VIN', kind: 'text' }];
  await t.coordinator.recordLayout('Vehicles', 'changed');
  expect(t.layouts().map((e, i) => [e.step, fieldsOf(t.layouts(), i)[0].label])).toEqual([
    ['Vehicles', 'VIN'],
    ['Coverages', 'Exclude Collision Coverage'],
  ]);
  // A heading that is none of the step names (it can name the insured, maybe the previous
  // client's): the layout carries no step.
  t.page.domStep = 'Old Client Trucking LLC';
  controls = [{ label: 'Business name', kind: 'text' }];
  await t.coordinator.recordLayout('Vehicles', 'changed');
  const last = () => /** @type {Record<string, unknown>} */ (t.layouts().at(-1));
  expect(fieldsOf([last()])[0].label).toBe('Business name');
  expect(last().step).toBe(undefined);
  expect(JSON.stringify(last()).includes('Old Client')).toBe(false);
  // Other carriers' layouts carry no step (their pages have their own names).
  moveTab(t, { carrier: { id: 'progressive', layoutUrl: /./ } });
  controls = [{ q: '2A1', kind: 'radio', label: 'Hauls hazmat?', options: ['Yes', 'No'] }];
  await t.coordinator.recordLayout('Vehicles', 'arrived');
  expect(t.layouts().length).toBe(4);
  expect('step' in last() && last().step !== undefined).toBe(false);
});

test("events name their view: the tab's order in the quote and the vehicle or driver, never ids", async () => {
  const t = await layoutPanel(() => [hazmat()]);
  const carrier = /** @type {import('../../../types.js').CarrierConfig} */ (
    /** @type {unknown} */ ({
      id: 'progressive',
      layoutUrl: /./,
      vehiclePages: ['AddVehicle'],
      driverPage: 'AddDriver',
    })
  );
  put(t.core.state, { tab: { id: 917, url: progressiveUrl('Vehicles'), carrier } });
  t.core.state.quoteOwners.set(917, 'intake-1');
  expect(t.coordinator.viewOf(917, 'Vehicles', carrier)).toBe('t1');
  expect(t.coordinator.viewOf(402, 'Vehicles', carrier)).toBe('t2');
  put(t.core.state, { active: { vehicles: 1, drivers: 0 } });
  expect(t.coordinator.viewOf(917, 'AddVehicle', carrier)).toBe('t1:v1');
  expect(t.coordinator.viewOf(402, 'AddDriver', carrier)).toBe('t2:d0');
  await t.coordinator.recordLayout('Vehicles', 'arrived');
  expect(t.logged.at(-1)?.view).toBe('t1');
  // Field changes and arrivals from the recorder carry it too.
  t.usage.onRecorderMessage(
    message({
      ra: 'usage',
      event: 'field_changes',
      page: 'AddVehicle',
      changes: [{ key: 'x', before: '', after: 'Yes' }],
    }),
    { tab: { id: 917 } },
  );
  t.usage.onRecorderMessage(
    { ra: 'usage', event: 'page_view', page: 'AddDriver', from: 'AddVehicle', fields: 3 },
    { tab: { id: 917 } },
  );
  expect(t.logged.slice(-2).map((e) => [e.type, e.view])).toEqual([
    ['field_change', 't1:v1'],
    ['page_view', 't1:d0'],
  ]);
  // Kept with the quote's session for a panel opened again; a new quote numbers its tabs again.
  expect(t.chrome.api.storage.session.data.get('views')).toEqual({
    session: 'quote-1',
    tabs: [
      [917, 1],
      [402, 2],
    ],
  });
  t.coordinator.holdLayouts();
  expect(t.coordinator.viewOf(402, 'Vehicles', carrier)).toBe('t2');
  t.coordinator.resetViews();
  expect(t.coordinator.viewOf(402, 'Vehicles', carrier)).toBe('t1');
});

// ---------------------------------------------------------------------------------------------
// The panel in its own window, Dock, and its copies.

/** What the panel's notes say of a Pop out or Dock that didn't work. @param {{ core: { state: import('../../../types.js').PanelState } }} t */
const windowSaid = (t) =>
  /** @type {{ title?: string } | null} */ (t.core.state.notes?.window ?? null)?.title ?? null;

test('the panel follows the active tab of its own browser window, or popped out, of the window the agent last used', async () => {
  const chrome = makeChrome();
  chrome.windows.set(7, { id: 7, type: 'normal', focused: true });
  chrome.windows.set(8, { id: 8, type: 'popup', focused: false });
  chrome.openTab({ id: 11, windowId: 1, active: true, url: 'https://mail.example/' });
  chrome.openTab({ id: 17, windowId: 7, active: true, url: 'https://mail.example/other' });
  const side = await panelOf({ chrome });
  await side.tab.refreshTab();
  expect(side.core.state.tab?.id).toBe(11);
  expect(chrome.callsTo('tabs.query').at(-1)).toEqual([{ active: true, currentWindow: true }]);
  chrome.setFocusedWindow(7);
  chrome.setCurrentWindow(8);
  const popped = await panelOf({ chrome, search: '?window=popup' });
  await mountReportBox();
  await popped.tab.refreshTab();
  expect(popped.core.state.tab?.id).toBe(17);
  expect(chrome.callsTo('tabs.query').at(-1)).toEqual([{ active: true, windowId: 7 }]);
  // Never the panel's own window: only a normal one is asked for.
  expect(chrome.callsTo('windows.getLastFocused').at(-1)).toEqual([{ windowTypes: ['normal'] }]);
  // No browser window open: no tab.
  chrome.setFocusedWindow(99);
  await popped.tab.refreshTab();
  expect(popped.core.state.tab).toBe(null);
  // A quote filled in the background: the quote tab, in its own window, while the agent reads mail.
  chrome.setFocusedWindow(7);
  chrome.openTab({ id: 20, windowId: 7, active: false, url: progressiveUrl('AddVehicle') });
  put(popped.core.state, {
    intake: { record: layoutRecord(), warnings: [], done: [] },
    tab: { id: 20, url: progressiveUrl('AddVehicle'), carrier: progressive },
  });
  await popped.tab.refreshTab();
  expect(popped.core.state.tab).toMatchObject({ id: 20, background: true, windowId: 7 });
});

test('Pop out opens the panel in a window of its own where the agent last left it, never while a fill runs', async () => {
  const chrome = makeChrome();
  /** @type {Record<string, unknown>[]} */
  const created = [];
  let fail = 0;
  const create = chrome.api.windows.create;
  chrome.api.windows.create = async (props) => {
    created.push({ ...props });
    if (fail-- > 0) throw new Error('off every screen');
    return create(props);
  };
  const t = await panelOf({ chrome });
  const popup = {
    url: 'chrome-extension://test-extension-id/sidepanel/sidepanel.html?window=popup',
    type: 'popup',
    focused: true,
  };
  await t.window.popOut();
  expect(created.pop()).toEqual({ ...popup, width: 420, height: 860 });
  let saved = { left: 1930, top: 40, width: 380, height: 700 };
  await chrome.api.storage.local.set({ panelWindow: saved });
  await t.window.popOut();
  expect(created.pop()).toEqual({ ...popup, ...saved });
  saved = { left: 1930, top: 40, width: 100, height: 90 };
  await chrome.api.storage.local.set({ panelWindow: saved });
  await t.window.popOut();
  expect(created.pop()).toEqual({ ...popup, left: 1930, top: 40, width: 420, height: 860 });
  // A place no screen shows: Chrome places it.
  fail = 1;
  await t.window.popOut();
  expect(created.splice(0)).toEqual([
    { ...popup, left: 1930, top: 40, width: 420, height: 860 },
    { ...popup, width: 420, height: 860 },
  ]);
  expect(windowSaid(t)).toBe(null);
  fail = 2;
  await t.window.popOut();
  expect(created.splice(0).length).toBe(2);
  expect(windowSaid(t)).toBe('The panel couldn’t open in its own window.');
  expect(document.getElementById('window-note')?.hidden).toBe(false);
  // Not while a fill runs: said, not a silent no.
  put(t.core.state, { filling: true });
  await t.window.popOut();
  expect(created.length).toBe(0);
  expect(windowSaid(t)).toBe('Wait for the answers going in to finish, then try again.');
  // Already popped out: nothing.
  const popped = await panelOf({ chrome, search: '?window=popup' });
  await popped.window.popOut();
  expect(created.length).toBe(0);
  // Outside the extension (no chrome.*): nothing is asked of Chrome, so nothing fails either.
  const preview = await panelOf({ chrome: null });
  await expect(preview.window.popOut()).resolves.toBe(undefined);
  // The page's buttons: Pop out only in the side panel, Dock only popped out, neither while a fill runs.
  const side = await panelOf({ chrome });
  side.coordinator.renderSteps();
  const button = (/** @type {string} */ id) =>
    /** @type {HTMLButtonElement} */ (document.getElementById(id));
  expect([
    button('pop-out').hidden,
    button('dock-back').hidden,
    button('pop-out').disabled,
  ]).toEqual([false, true, false]);
  put(side.core.state, { filling: true });
  side.coordinator.renderSteps();
  expect([button('pop-out').disabled, button('dock-back').disabled]).toEqual([true, true]);
  const again = await panelOf({ chrome, search: '?window=popup' });
  again.coordinator.renderSteps();
  expect([button('pop-out').hidden, button('dock-back').hidden]).toEqual([true, false]);
});

test('Pop out opens the panel in a window of its own where the agent last left it, never while a fill runs (part 2)', async () => {
  // Wired: Pop out's button pops out; popped out, the window's place is kept for the next time.
  const chrome = makeChrome();
  await openPanel({ chrome });
  /** @type {HTMLButtonElement} */ (document.getElementById('pop-out')).click();
  await vi.waitFor(() => expect(chrome.callsTo('windows.create').length).toBe(1));
  await openPanel({ chrome, search: '?window=popup' });
  chrome.events.windows.onBoundsChanged.fire({
    id: 1,
    state: 'normal',
    left: 5,
    top: 6,
    width: 400,
    height: 700,
  });
  await settleReal();
  expect(chrome.api.storage.local.data.get('panelWindow')).toEqual({
    left: 5,
    top: 6,
    width: 400,
    height: 700,
  });
});

test("Dock opens Chrome's side panel in the quote's window within the click, then the panel's window closes", async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const chrome = makeChrome();
  const t = await panelOf({ chrome, search: '?window=popup' });
  put(t.core.state, { tab: { id: 4, windowId: 2 }, browserWindow: 3 });
  const opened = () => chrome.callsTo('sidePanel.open').map(([o]) => o);
  const closed = () => chrome.callsTo('windows.remove').length;
  /** The panel's window is there again, as it was before a Dock closed it. */
  const reopen = () => {
    chrome.windows.set(1, { id: 1, type: 'popup', focused: true });
    chrome.calls.length = 0;
  };
  // Opened before anything is awaited: within the click's gesture.
  t.window.dock();
  expect(chrome.callsTo('sidePanel.open').map(([o]) => o)).toEqual([{ windowId: 2 }]);
  await vi.advanceTimersByTimeAsync(5000);
  await flush();
  expect(closed()).toBe(1);
  reopen();
  // No tab in view: the browser window last used.
  put(t.core.state, { tab: null });
  t.window.dock();
  expect(opened()).toEqual([{ windowId: 3 }]);
  await vi.advanceTimersByTimeAsync(5000);
  await flush();
  expect(closed()).toBe(1);
  // The side panel did not open: the window stays, and the agent is told.
  const open = chrome.api.sidePanel.open;
  chrome.api.sidePanel.open = async (o) => {
    await open(o);
    throw new Error('no gesture');
  };
  reopen();
  t.window.dock();
  await vi.advanceTimersByTimeAsync(5000);
  await flush();
  expect(closed()).toBe(0);
  expect(windowSaid(t)).toMatch(/extension’s icon in the toolbar/);
  chrome.api.sidePanel.open = open;
  chrome.calls.length = 0;
  // Not while a fill runs, as a side panel, or with no browser window: said why.
  put(t.core.state, { filling: true });
  t.window.dock();
  expect(windowSaid(t)).toBe('Wait for the answers going in to finish, then try again.');
  put(t.core.state, { filling: false, browserWindow: null });
  t.window.dock();
  expect(windowSaid(t)).toBe('Click into the quote’s Chrome window, then try again.');
  const side = await panelOf({ chrome });
  put(side.core.state, { tab: { id: 4, windowId: 2 } });
  side.window.dock();
  expect(opened()).toEqual([]);
  // The side panel took over meanwhile (giving way closes this window): not closed twice.
  put(t.core.state, { browserWindow: 3, closing: true });
  t.window.dock();
  await vi.advanceTimersByTimeAsync(5000);
  await flush();
  expect([opened().length, closed()]).toEqual([1, 0]);
});

test("Dock opens Chrome's side panel in the quote's window within the click, then the panel's window closes (part 2)", async () => {
  // Wired: Dock's button docks.
  const chrome = makeChrome();
  const t = await openPanel({ chrome, search: '?window=popup' });
  put(t.core.state, { browserWindow: 1 });
  /** @type {HTMLButtonElement} */ (document.getElementById('dock-back')).click();
  expect(chrome.callsTo('sidePanel.open').map(([o]) => o)).toEqual([{ windowId: 1 }]);
});

test("popped out, only a normal window's place and size are kept", async () => {
  const chrome = makeChrome();
  chrome.windows.set(7, { id: 7, type: 'popup', focused: true });
  chrome.setCurrentWindow(7);
  /** @type {unknown[]} */
  const kept = [];
  chrome.api.storage.onChanged.addListener((changes) => {
    const panelWindow = /** @type {Record<string, { newValue?: unknown }>} */ (changes).panelWindow;
    if (panelWindow) kept.push(panelWindow.newValue);
  });
  const t = await panelOf({ chrome, search: '?window=popup' });
  await t.window.keepPlace();
  const bounds = { left: 10, top: 20, width: 400, height: 800 };
  chrome.events.windows.onBoundsChanged.fire({ id: 7, state: 'normal', ...bounds });
  for (const state of ['maximized', 'minimized', 'fullscreen'])
    chrome.events.windows.onBoundsChanged.fire({
      id: 7,
      state,
      left: 0,
      top: 0,
      width: 1920,
      height: 1040,
    });
  chrome.events.windows.onBoundsChanged.fire({ id: 8, state: 'normal', ...bounds, width: 999 });
  await flush();
  expect(kept).toEqual([bounds]);
});

// React PR (notes and cards, 2026-11-01): what windowProblem, showLoadError and renderHealth say is
// data the panel's notes draw (notes-view.jsx), reached here through Pop out, loading a file and the
// usage card.
test("a Pop out or Dock that didn't work, a PDF that couldn't be read and a usage log that can't be saved are said as notes", async () => {
  const chrome = makeChrome();
  let failCreate = true;
  const create = chrome.api.windows.create;
  chrome.api.windows.create = async (props) => {
    if (failCreate) throw new Error('no window');
    return create(props);
  };
  const t = await openPanel({ chrome });
  const note = (/** @type {string} */ id) =>
    /** @type {HTMLElement} */ (document.getElementById(id));
  await t.window.popOut();
  expect(JSON.parse(JSON.stringify(t.core.state.notes.window))).toEqual({
    tone: 'warn',
    title: 'The panel couldn’t open in its own window.',
    text: null,
    notes: [],
    compare: [],
    actions: [],
    role: 'alert',
  });
  expect(note('window-note').hidden).toBe(false);
  // The next try clears it.
  failCreate = false;
  await t.window.popOut();
  expect([t.core.state.notes.window, note('window-note').hidden]).toEqual([null, true]);
  // A file that isn't a PDF, and a PDF that can't be read, by its name.
  await t.intake.loadFile(new File(['hello'], 'notes.txt', { type: 'text/plain' }));
  expect([JSON.parse(JSON.stringify(t.core.state.loadError)), note('load-error').hidden]).toEqual([
    { title: "Couldn't read that file", text: 'That is not a PDF.' },
    false,
  ]);
  await t.intake.loadFile(
    new File(['%PDF-1.4 not really'], 'scan.pdf', { type: 'application/pdf' }),
  );
  expect(t.core.state.loadError?.title).toBe("Couldn't read scan.pdf");
  expect(t.core.state.loadError?.text).toMatch(/^Couldn't read that PDF \(/);
  // The usage log's notice: assigned anew (the view redraws on an assignment), the window's note kept.
  failCreate = true;
  await t.window.popOut();
  const set = chrome.api.storage.local.set;
  chrome.api.storage.local.set = async (items) => {
    if ('usageLog' in items || 'usageSeq' in items) throw new Error('QUOTA_BYTES quota exceeded');
    return set(items);
  };
  await t.usageLog.log({ type: 'test_event' });
  const before = t.core.state.notes;
  await t.usagePanel.renderUsage();
  await vi.waitFor(() => expect(t.core.state.notes.usage).not.toBe(null));
  expect(t.core.state.notes).not.toBe(before);
  expect(t.core.state.notes.usage).toMatchObject({
    tone: 'warn',
    role: 'alert',
    title: "Usage log can't be saved on this computer",
    text: 'Nothing is recorded now (QUOTA_BYTES quota exceeded). Export the log (Settings, Advanced) and tell TNI.',
  });
  expect(t.core.state.notes.window?.title).toBe('The panel couldn’t open in its own window.');
});

test('with the panel in its own window only the newest copy stays, and one filling stops before it closes', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(100);
  const chrome = makeChrome();
  const t = await layoutPanel(() => [], { chrome });
  await mountReportBox();
  t.usageLog.restoreSession({ id: 'quote-1', intakeId: 'i1' });
  let read = 0;
  /** The messages sent to the panel's other copies since the last look. */
  const sent = () => {
    const all = chrome.callsTo('runtime.sendMessage');
    const fresh = all.slice(read);
    read = all.length;
    return fresh.map(
      ([m]) => /** @type {Record<string, unknown>} */ (JSON.parse(JSON.stringify(m))),
    );
  };
  const closes = () =>
    chrome.callsTo('sidePanel.close').length + chrome.callsTo('windows.remove').length;
  put(t.core.state, {
    tabSteps: new Map([[4, 'Vehicles']]),
    stopScreens: new Map([[4, { name: 'USDOT', page: '/q' }]]),
    quoteStates: new Map(),
    layoutReadyTabs: new Set([4]),
  });
  t.window.announceCopy();
  const [mine] = sent();
  expect(mine).toEqual({
    ra: 'panel',
    event: 'opened',
    id: expect.any(String),
    at: 100,
    popped: false,
  });
  const id = /** @type {string} */ (mine.id);
  // Side panels of two browser windows each stay, as before.
  t.window.onPanelMessage(
    message({ ra: 'panel', event: 'opened', id: 'c', at: 200, popped: false }),
  );
  // Its own message, and others, are not about copies.
  t.window.onPanelMessage(message({ ra: 'panel', event: 'opened', id, at: 100, popped: true }));
  t.window.onPanelMessage(
    message({ ra: 'usage', event: 'opened', id: 'c', at: 200, popped: true }),
  );
  await flush();
  expect([sent().length, closes(), t.core.state.closing]).toEqual([0, 0, false]);
  // An older copy hears from this one again, and this one stays.
  t.window.onPanelMessage(message({ ra: 'panel', event: 'opened', id: 'a', at: 50, popped: true }));
  await flush();
  expect([sent().length, closes()]).toEqual([1, 0]);
  // A newer copy in its own window: the fill stops, then this copy closes, once.
  put(t.core.state, {
    fillingFor: { run: 'run-1', tabId: 1, carrier: t.core.state.tab?.carrier, stopping: false },
  });
  t.window.onPanelMessage(
    message({ ra: 'panel', event: 'opened', id: 'c', at: 200, popped: true }),
  );
  t.window.onPanelMessage(
    message({ ra: 'panel', event: 'opened', id: 'd', at: 300, popped: true }),
  );
  await vi.advanceTimersByTimeAsync(3000);
  await flush();
  expect(t.page.stops).toEqual(['run-1']);
  expect(chrome.callsTo('sidePanel.close')).toEqual([[{ windowId: 1 }]]);
  // Before it closes, it hands over what only its memory holds about the tabs.
  const handoff = sent().find((m) => m.event === 'handoff');
  expect(handoff).toEqual({
    ra: 'panel',
    event: 'handoff',
    id,
    to: 'c',
    intakeId: 'i1',
    tabSteps: [[4, 'Vehicles']],
    stopScreens: [[4, { name: 'USDOT', page: '/q' }]],
    quoteStates: [],
    layoutReadyTabs: [4],
  });
  // The copy taking over keeps what it learned itself, and takes the rest for its own intake only.
  put(t.core.state, {
    tabSteps: new Map([[4, 'Drivers']]),
    stopScreens: new Map(),
    layoutReadyTabs: new Set(),
  });
  // Drawn again only when something was taken over: each draw says the page view anew (state.feed).
  const drawn = t.core.state.feed;
  t.window.onPanelMessage(message({ ...handoff, id: 'c', to: 'x' }));
  t.window.onPanelMessage(message({ ...handoff, id: 'c', to: id, intakeId: 'another' }));
  expect(t.core.state.stopScreens.size).toBe(0);
  expect(t.core.state.feed).toBe(drawn);
  t.window.onPanelMessage(message({ ...handoff, id: 'c', to: id }));
  expect(t.core.state.feed).not.toBe(drawn);
  expect([
    [...t.core.state.tabSteps],
    [...t.core.state.stopScreens.keys()],
    [...t.core.state.layoutReadyTabs],
  ]).toEqual([[[4, 'Drivers']], [4], [4]]);
  // Popped out: a side panel opened since (the toolbar icon, Dock) takes over; the same moment, by id.
  const popped = await panelOf({ chrome, search: '?window=popup' });
  put(popped.core.state, { intake: { record: layoutRecord(), warnings: [], done: [] } });
  popped.window.announceCopy();
  const me = sent().at(-1);
  popped.window.onPanelMessage(
    message({ ra: 'panel', event: 'opened', id: '', at: me?.at, popped: false }),
  );
  await vi.advanceTimersByTimeAsync(1000);
  await flush();
  expect(chrome.callsTo('windows.remove')).toEqual([]);
  popped.window.onPanelMessage(
    message({ ra: 'panel', event: 'opened', id: '~', at: me?.at, popped: false }),
  );
  await vi.advanceTimersByTimeAsync(1000);
  await flush();
  expect(chrome.callsTo('windows.remove')).toEqual([[1]]);
  // An answer still going in (a pick from a row) finishes first, then the copy closes.
  const filling = await panelOf({ chrome, search: '?window=popup' });
  chrome.windows.set(1, { id: 1, type: 'popup', focused: true });
  put(filling.core.state, { filling: true });
  filling.window.onPanelMessage(
    message({ ra: 'panel', event: 'opened', id: 'e', at: Date.now() + 1, popped: false }),
  );
  await vi.advanceTimersByTimeAsync(5000);
  await flush();
  expect(chrome.callsTo('windows.remove').length).toBe(1);
  put(filling.core.state, { filling: false });
  await vi.advanceTimersByTimeAsync(100);
  await flush();
  expect(chrome.callsTo('windows.remove').length).toBe(2);
});

// The four ways an answer goes in each wait while the copy closes (state.closing): checked through
// what each would ask of the page first.
test('with the panel in its own window only the newest copy stays, and one filling stops before it closes (part 2)', async () => {
  const pauses = (/** @type {import('./chrome-fake.js').FakeChrome} */ chrome) =>
    chrome
      .callsTo('tabs.sendMessage')
      .filter(([, m]) => /** @type {{ cmd?: string }} */ (m).cmd === 'pause').length;
  for (const closing of [true, false]) {
    const t = await layoutPanel(() => []);
    await mountReportBox();
    put(t.core.state, {
      switches: {
        autoPages: false,
        autoFollowUps: true,
        autoAdvance: false,
        checkBeforeContinue: false,
      },
    });
    // The page filled before, so what follows on it is a follow-up (autoFill), not its opening fill.
    await t.fill.fillPage();
    await t.settle();
    t.page.fills.length = 0;
    put(t.core.state, { closing });
    // fillPage, the agent's Fill this page.
    await t.fill.fillPage();
    await t.settle();
    expect(t.page.fills.length, `fillPage, closing ${closing}`).toBe(closing ? 0 : 1);
    // autoFill, a follow-up.
    t.core.state.autoPages.add('Vehicles');
    t.coordinator.scheduleAutoFill('Vehicles');
    await vi.advanceTimersByTimeAsync(1000);
    await t.settle();
    expect(t.page.fills.length, `autoFill, closing ${closing}`).toBe(closing ? 0 : 2);
    // agentAnswer, a pick from a row.
    const before = pauses(t.chrome);
    const rec = {
      type: 'need',
      x: { key: 'k1', controlKind: 'radio', options: ['Yes', 'No'], label: 'Hauls hazmat?' },
    };
    void t.fill.rowActs.pickRow(rec, 'Yes', {
      tabId: 1,
      page: 'Vehicles',
      carrier: t.core.state.tab?.carrier,
    });
    await flush();
    expect(pauses(t.chrome) - before, `agentAnswer, closing ${closing}`).toBe(closing ? 0 : 1);
  }
});

test("a copy that gives way closes its own window, its tab, or Chrome's side panel", async () => {
  const chrome = makeChrome();
  chrome.windows.set(5, { id: 5, type: 'popup', focused: true });
  chrome.setCurrentWindow(5);
  const close = vi.spyOn(window, 'close').mockImplementation(() => {});
  /** The copy hears from a newer one and gives way: what it closed. @param {string} search */
  const giveWay = async (search) => {
    const copy = await panelOf({ chrome, search });
    chrome.calls.length = 0;
    close.mockClear();
    copy.window.onPanelMessage(
      message({ ra: 'panel', event: 'opened', id: '~', at: Date.now() + 1000, popped: true }),
    );
    await settleReal();
    return [
      ...chrome.callsTo('windows.remove').map(([id]) => ['window', id]),
      ...chrome.callsTo('tabs.remove').map(([id]) => ['tab', id]),
      ...chrome
        .callsTo('sidePanel.close')
        .map(([o]) => ['side panel', /** @type {{ windowId: number }} */ (o).windowId]),
      ...close.mock.calls.map(() => ['page']),
    ];
  };
  expect(await giveWay('?window=popup')).toEqual([['window', 5]]);
  chrome.windows.set(5, { id: 5, type: 'normal', focused: true });
  // A harness opened it as a page.
  chrome.setCurrentTab({ id: 8 });
  expect(await giveWay('')).toEqual([['tab', 8]]);
  chrome.setCurrentTab(undefined);
  expect(await giveWay('')).toEqual([['side panel', 5]]);
  const sidePanel = chrome.api.sidePanel;
  chrome.api.sidePanel = {
    ...sidePanel,
    close: async () => {
      throw new Error('no side panel open');
    },
  };
  expect(await giveWay('')).toEqual([['page']]);
  // Before Chrome 141 the side panel closes itself.
  chrome.api.sidePanel = /** @type {typeof sidePanel} */ (
    /** @type {unknown} */ ({ open: sidePanel.open })
  );
  expect(await giveWay('')).toEqual([['page']]);
});

test("popped out, the capture shortcut captures from the panel's only copy, wherever focus is", async () => {
  const chrome = makeChrome();
  chrome.windows.set(2, { id: 2, type: 'normal', focused: true });
  chrome.setFocusedWindow(2);
  const popped = await panelOf({ chrome, search: '?window=popup' });
  put(popped.core.state, { captureStatus: null });
  await popped.fill.captureFromShortcut();
  expect(popped.core.state.captureStatus).toBe('Open a carrier page to capture its layout.');
  // A side panel in another window than the focused one leaves it to that one.
  const side = await panelOf({ chrome });
  put(side.core.state, { captureStatus: null });
  await side.fill.captureFromShortcut();
  expect(side.core.state.captureStatus).toBe(null);
  // The focused window's own side panel captures.
  chrome.setFocusedWindow(1);
  await side.fill.captureFromShortcut();
  expect(side.core.state.captureStatus).toBe('Open a carrier page to capture its layout.');
});

test('attaching to a tab asks for its layout, since a recorder already there does not announce the page', async () => {
  const chrome = makeChrome();
  chrome.openTab({ id: 5, windowId: 1, active: true, url: progressiveUrl('AddVehicle') });
  const t = await panelOf({ chrome });
  await mountReportBox();
  t.usageLog.restoreSession({ id: 'quote-1', intakeId: 'intake-1' });
  put(t.core.state, { intake: { record: layoutRecord(), warnings: [], done: [] } });
  // After switching to the quote tab.
  await t.tab.refreshTab();
  expect(t.core.state.tab?.id).toBe(5);
  expect([
    t.core.state.layoutPending?.page,
    [...(t.core.state.layoutPending?.reasons ?? [])],
  ]).toEqual(['AddVehicle', ['arrived']]);
  // Following the quote tab in the background while the agent reads mail (the quote under way).
  t.coordinator.cancelLayouts();
  t.core.state.doneActions.add('lookupVin:0');
  chrome.tabs.get(5).active = false;
  chrome.openTab({ id: 6, windowId: 1, active: true, url: 'https://mail.example/' });
  await t.tab.refreshTab();
  expect(t.core.state.tab).toMatchObject({ id: 5, background: true });
  expect([
    t.core.state.layoutPending?.page,
    [...(t.core.state.layoutPending?.reasons ?? [])],
  ]).toEqual(['AddVehicle', ['arrived']]);
});

// ---------------------------------------------------------------------------------------------
// The panel opened as the extension opens it: its page script (sidepanel.js) wires and starts it.

/** Puts a saved intake (and its usage session) where an earlier panel left it. @param {import('./chrome-fake.js').FakeChrome} chrome @param {object} intake */
const savedIntake = (chrome, intake) =>
  chrome.api.storage.session.set({ intake, session: { id: 'quote-1', intakeId: 'intake-1' } });

test('an intake restored when the panel opens holds layouts like a newly loaded one', async () => {
  const chrome = makeChrome();
  await savedIntake(chrome, await fixtureIntake());
  // The tab was open while the panel was closed: it may show another client's quote.
  chrome.openTab({ id: 5, windowId: 1, active: true, url: progressiveUrl('AddVehicle') });
  const t = await openPanel({ chrome });
  expect(t.core.state.intake).not.toBe(null);
  expect(t.core.state.tab?.id).toBe(5);
  expect([t.core.state.layoutHold, [...t.core.state.layoutReadyTabs]]).toEqual([true, []]);
  t.coordinator.scheduleLayout('AddVehicle', 'arrived');
  expect(t.core.state.layoutPending).toBe(null);
  // Once the tab moves on to another page of its quote, its layouts are taken again.
  t.usage.onRecorderMessage(
    message({
      ra: 'usage',
      event: 'page_view',
      page: 'AddVehicle',
      from: 'VehicleSummary',
      fields: 3,
    }),
    { tab: { id: 5 } },
  );
  expect(t.core.state.layoutPending).not.toBe(null);
  t.coordinator.cancelLayouts();
});

test('an intake opens on its checks while one is open, else on the page, loaded or restored', async () => {
  const { record } = await panelOf();
  const intake = (/** @type {object[]} */ warnings, /** @type {number[]} */ done) =>
    /** @type {Parameters<typeof record.firstView>[0]} */ (
      /** @type {unknown} */ ({ warnings, done })
    );
  const warnings = [{ level: 'info' }, { level: 'check' }];
  expect(record.firstView(intake(warnings, []))).toBe('check');
  expect(record.firstView(intake(warnings, [1]))).toBe('page');
  expect(record.firstView(intake([{ level: 'info' }], []))).toBe('page');
  // Loaded: the fixture's intake has an open check.
  const chrome = makeChrome();
  const t = await openPanel({ chrome });
  await t.intake.loadFile(pdfFile('sample-intake.pdf'));
  const loaded = /** @type {NonNullable<typeof t.core.state.intake>} */ (t.core.state.intake);
  expect(loaded.warnings.some((w) => w.level === 'check')).toBe(true);
  expect(t.core.state.view).toBe('check');
  // The panel reopened on a saved intake: its checks again only while one is open.
  const fixture = await fixtureIntake();
  for (const [done, view] of /** @type {const} */ ([
    [[], 'check'],
    [fixture.warnings.map((_, i) => i), 'page'],
  ])) {
    const reopened = makeChrome();
    await savedIntake(reopened, { ...fixture, done });
    const again = await openPanel({ chrome: reopened });
    expect(again.core.state.view).toBe(view);
  }
});

test('after an intake is loaded, only a tab opened since may give its first page without a new page or fill (part 2)', async () => {
  // Wired: a tab opened while layouts wait is one of them; it takes the quote's state of the tab that
  // opened it, and is told to the quote owners.
  const chrome = makeChrome();
  await savedIntake(chrome, await fixtureIntake());
  const t = await openPanel({ chrome });
  t.core.state.quoteStates.set(5, { code: 'UT', session: 'quote-1' });
  chrome.events.tabs.onCreated.fire({ id: 9, openerTabId: 5, url: 'https://mail.example/' });
  expect([...t.core.state.layoutNewTabs]).toEqual([9]);
  expect(t.core.state.quoteStates.get(9)).toEqual({ code: 'UT', session: 'quote-1' });
  expect(t.core.state.quoteEntries.has(9)).toBe(true);
  // Without a hold, a new tab isn't noted.
  put(t.core.state, { layoutHold: false });
  chrome.events.tabs.onCreated.fire({ id: 10, url: 'https://mail.example/' });
  expect([...t.core.state.layoutNewTabs]).toEqual([9]);
});

test('with the panel in its own window only the newest copy stays, and one filling stops before it closes (part 3)', async () => {
  // Wired: the panel listens to its copies, and says it opened once it listens and its intake is known.
  const chrome = makeChrome();
  await savedIntake(chrome, await fixtureIntake());
  /** @type {{ listening: boolean, intakeId: string | null | undefined, popped: boolean | undefined }[]} */
  const said = [];
  await openPanel({
    chrome,
    loaded: (panel) => {
      chrome.answer.runtimeMessage = (m) => {
        const { event, popped } = /** @type {{ event?: string, popped?: boolean }} */ (m);
        if (event === 'opened')
          said.push({
            listening: chrome.events.runtime.onMessage.listeners.length > 0,
            intakeId: panel.usageLog.currentSession()?.intakeId,
            popped,
          });
        return undefined;
      };
    },
  });
  expect(said).toEqual([{ listening: true, intakeId: 'intake-1', popped: false }]);
  const closing = chrome.callsTo('sidePanel.close').length;
  chrome.events.runtime.onMessage.fire(
    { ra: 'panel', event: 'opened', id: '~', at: Date.now() + 1000, popped: true },
    {},
    () => {},
  );
  await settleReal(30);
  expect(chrome.callsTo('sidePanel.close').length).toBe(closing + 1);
});

test('client details open in a drawer that takes focus and gives it back', async () => {
  const chrome = makeChrome();
  await savedIntake(chrome, await fixtureIntake());
  const t = await openPanel({ chrome });
  const el = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const opener = el('details-row');
  opener.focus();
  expect(document.activeElement).toBe(opener);
  t.pdfView.openDetails();
  await settleReal();
  expect(t.core.state.detailsOpen).toBe(true);
  expect(document.activeElement).toBe(el('details-close'));
  t.pdfView.closeDetails();
  expect(t.core.state.detailsOpen).toBe(false);
  expect(document.activeElement).toBe(opener);
  // Show in client details opens it at the field.
  t.record.jumpTo('garaging.state');
  expect(t.core.state.detailsOpen).toBe(true);
  await settleReal();
  // Tab stays inside it (modal): from outside, it goes to its first stop.
  opener.focus();
  const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  document.dispatchEvent(tab);
  expect(tab.defaultPrevented).toBe(true);
  expect(el('details-view').contains(document.activeElement)).toBe(true);
  // Escape closes it.
  document.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
  );
  expect(t.core.state.detailsOpen).toBe(false);
});

// ---------------------------------------------------------------------------------------------
// Fills: automatic and asked for, on the fake page's kit.

/** The recorder's pause and resume messages to the quote tab, as the kit's page hears them. @param {import('./chrome-fake.js').FakeChrome} chrome @param {(cmd: string) => void} heard */
const recorderCommands = (chrome, heard) => {
  chrome.answer.tabMessage = (_tab, m) => {
    const { ra, cmd } = /** @type {{ ra?: string, cmd?: string }} */ (m);
    if (ra === 'recorder' && cmd) heard(cmd);
    return undefined;
  };
};
/** The kit answers a fill that went through. */
const filledReport = () => ({ fields: 1, filled: [], actions: [], unknown: [] });

// W44-11 (2026-10-26): GEICO's first step arrived before it drew its questions (6 of 8 quotes; the
// arrival read 0 fields), so "Fill each new page as soon as it opens" filled nothing until the agent
// clicked Fill (3–127 s). Such an arrival is filled when its questions show (new_fields), once; an
// arrival with fields is filled at once, as before, and with the setting off nothing is.
test('an arrival before its questions drew is filled when they show, once, with "Fill each new page" on', async () => {
  const t = await layoutPanel(() => []);
  await mountReportBox();
  moveTab(t, { url: 'https://sales.geico.com/quote', carrier: geico });
  t.core.state.quoteOwners.set(1, 'intake-1');
  const switches = {
    autoPages: true,
    autoFollowUps: false,
    autoAdvance: false,
    checkBeforeContinue: false,
  };
  put(t.core.state, { switches });
  /** How each fill the kit did was asked for (its page's opening fill: 'page'). @type {unknown[]} */
  const fills = [];
  const watch = () => {
    t.page.onFill = () => {
      fills.push(t.core.state.fillingFor?.how);
      watch();
    };
  };
  watch();
  const sender = { tab: { id: 1 } };
  const settle = async () => {
    await vi.advanceTimersByTimeAsync(200);
    await t.settle();
  };
  const arrive = async (/** @type {string} */ page, fields = 0) => {
    t.usage.onRecorderMessage(
      message({ ra: 'usage', event: 'page_view', page, from: '/', fields }),
      sender,
    );
    await settle();
  };
  const drawn = async (page = '/quote') => {
    t.usage.onRecorderMessage(
      message({ ra: 'usage', event: 'new_fields', page, keys: ['x'] }),
      sender,
    );
    await settle();
  };
  await arrive('/quote');
  expect(fills).toEqual([]);
  await drawn();
  expect(fills).toEqual(['page']);
  await drawn();
  expect(fills.length).toBe(1);
  // Another page in between: that wait is over.
  await arrive('/quote');
  moveTab(t, { url: 'https://sales.geico.com/elsewhere' });
  await arrive('/elsewhere');
  moveTab(t, { url: 'https://sales.geico.com/quote' });
  await drawn();
  expect(fills.length).toBe(1);
  // An arrival with its questions: filled at once, nothing waits.
  await arrive('/quote', 7);
  expect(fills.length).toBe(2);
  await drawn();
  expect(fills.length).toBe(2);
  // With the setting off: neither.
  put(t.core.state, { switches: { ...switches, autoPages: false } });
  await arrive('/quote');
  await drawn();
  expect(fills.length).toBe(2);
});

// The old test read fillPage's source for where it readies its tab; here each way a fill ends.
test('after an intake is loaded, a tab gives layouts only once it shows a new page or is filled (part 2)', async () => {
  const t = await layoutPanel(() => []);
  await mountReportBox();
  const ready = async () => {
    t.coordinator.holdLayouts();
    put(t.core.state, { filling: false, autoPaused: false });
    await t.fill.fillPage();
    await t.settle();
    expect(t.page.fills.length).toBeGreaterThan(0);
    t.page.fills.length = 0;
    return t.core.state.layoutReadyTabs.has(1);
  };
  expect(await ready()).toBe(true);
  // The intake replaced or corrected while it filled: it proves nothing for the new one.
  t.page.onFill = () => put(t.core.state, { intakeRevision: t.core.state.intakeRevision + 1 });
  expect(await ready()).toBe(false);
  // The page had moved on: nothing was filled.
  t.page.report = { ...filledReport(), pageMoved: true };
  expect(await ready()).toBe(false);
  t.page.report = () => null;
  expect(await ready()).toBe(false);
  t.page.report = undefined;
  expect(await ready()).toBe(true);
});

test('an automatic fill readies its tab for layouts only when it went through', async () => {
  const t = await layoutPanel(() => []);
  await mountReportBox();
  moveTab(t, { url: progressiveUrl('Rates') });
  put(t.core.state, {
    switches: {
      autoPages: false,
      autoFollowUps: true,
      autoAdvance: false,
      checkBeforeContinue: false,
    },
  });
  /** @type {Record<string, unknown>[]} */
  const errors = [];
  t.usageLog.onLogged((events) =>
    errors.push(
      ...events
        .map((e) => /** @type {Record<string, unknown>} */ (e))
        .filter((e) => e.type === 'fill_error'),
    ),
  );
  // The page filled once, so what follows is a follow-up (autoFill), never its opening fill.
  await t.fill.fillPage();
  await t.settle();
  t.core.state.autoPages.add('Rates');
  const run = async () => {
    t.coordinator.holdLayouts();
    put(t.core.state, { autoPaused: false });
    t.page.fills.length = 0;
    t.coordinator.scheduleAutoFill('Rates');
    await vi.advanceTimersByTimeAsync(2000);
    await t.settle();
    expect(t.page.fills.length).toBe(1);
    return t.core.state.layoutReadyTabs.has(1);
  };
  t.page.report = () => {
    throw new Error('Frame with ID 0 was removed.');
  };
  expect(await run()).toBe(false);
  // A failed fill proves nothing about the page; it is a follow-up's failure (auto).
  expect(errors.map((e) => e.auto)).toEqual([true]);
  t.page.report = filledReport;
  expect(await run()).toBe(true);
});

// CodeRabbit on #431: the timeline of a fill whose call rejected was read after `finally` had
// resumed the recorder and could start the next fill, whose traceReset empties the kit's ring. It is
// read, and the error logged with it, before the recorder resumes.
test('a rejected fill logs its timeline before the recorder resumes or another fill starts', async () => {
  const timeline = [{ what: 'wait', at: 0, why: 'answer', ms: 15000, ended: 'limit' }];
  for (const auto of [false, true]) {
    const t = await layoutPanel(() => []);
    await mountReportBox();
    put(t.core.state, {
      switches: {
        autoPages: false,
        autoFollowUps: true,
        autoAdvance: false,
        checkBeforeContinue: false,
      },
    });
    if (auto) {
      // The page filled once, so the next is a follow-up.
      await t.fill.fillPage();
      await t.settle();
      t.core.state.autoPages.add('Vehicles');
    }
    /** @type {string[]} */
    const order = [];
    /** @type {Record<string, unknown>[]} */
    const errors = [];
    recorderCommands(t.chrome, (cmd) => order.push(cmd));
    t.usageLog.onLogged((events) => {
      for (const e of /** @type {Record<string, unknown>[]} */ (events)) {
        if (['fill_error', 'fill_run'].includes(String(e.type))) order.push(String(e.type));
        if (e.type === 'fill_error') errors.push(e);
      }
    });
    t.page.report = () => {
      throw new Error('Frame was removed');
    };
    t.page.timeline = timeline;
    if (auto) {
      t.coordinator.scheduleAutoFill('Vehicles');
      await vi.advanceTimersByTimeAsync(1000);
    } else void t.fill.fillPage();
    await t.settle();
    await t.settle();
    expect(order, auto ? 'a follow-up' : 'a fill the agent asked for').toEqual([
      'pause',
      'fill_error',
      'resume',
    ]);
    expect(errors[0].timeline).toEqual(timeline);
    expect(errors[0].auto).toBe(auto);
  }
});

// 2026-10-05: Progressive showed DeclinationNotice after Business Owner Info (the client already
// has a commercial auto policy with Progressive). The quote stops there: nothing filled, nothing
// clicked, Luna not asked, and the agent is told why.
const STOP_SAID =
  'Progressive says this client already has a commercial auto policy with Progressive.';
/** A quote tab on a page, with the filling switches on, and what the page was asked for. @param {string} page @param {Record<string, unknown>} [carrier] */
async function stopPanel(
  page,
  carrier = {
    id: 'progressive',
    name: 'Progressive',
    layoutUrl: /./,
    stopPages: { DeclinationNotice: STOP_SAID },
  },
) {
  const t = await layoutPanel(() => []);
  await mountReportBox();
  const record = { ...layoutRecord(), applicant: { name: 'Synthetic Client LLC' } };
  put(t.core.state, {
    intake: { record, warnings: [], done: [] },
    tab: { id: 1, url: progressiveUrl(page), carrier },
    autoPages: new Set(['DeclinationNotice', 'BusinessOwnerInfo', page]),
    switches: {
      autoPages: true,
      autoFollowUps: true,
      autoAdvance: true,
      checkBeforeContinue: false,
    },
  });
  /** The recorder announces a page (a new document has no `from`). @param {string} to @param {string | null} [from] */
  const arrive = (to, from = null) => {
    moveTab(t, { url: progressiveUrl(to) });
    t.usage.onRecorderMessage(
      message({ ra: 'usage', event: 'page_view', page: to, from, fields: 0 }),
      { tab: { id: 1 }, frameId: 0 },
    );
  };
  const stops = () => t.logged.filter((e) => e.type === 'fill_run');
  /** The stop card above the answers (showStopPage), or null. */
  const note = () => t.core.state.cards?.stop ?? null;
  /** Whether a follow-up fill is scheduled (scheduleAutoFill's timer). */
  const scheduled = () => {
    const timer = t.core.state.autoTimer;
    clearTimeout(timer ?? undefined);
    put(t.core.state, { autoTimer: null });
    return timer !== null;
  };
  return { ...t, arrive, stops, note, scheduled };
}

test('on a carrier stop page nothing is filled, clicked or scheduled, manual or automatic, and Luna is not asked', async () => {
  const t = await stopPanel('DeclinationNotice');
  put(t.core.state, { autoTimer: null });
  await t.fill.fillPage({ auto: 'page' });
  await t.fill.fillPage();
  await t.settle();
  t.coordinator.scheduleAutoFill('DeclinationNotice');
  expect(t.scheduled()).toBe(false);
  expect(t.page.fills).toEqual([]);
  expect(t.core.state.filling).toBe(false);
  expect(t.core.state.pagePending ?? null).toBe(null);
  // A follow-up scheduled before the page became the stop: not filled either.
  const carrier = /** @type {{ stopPages: Record<string, string> }} */ (t.core.state.tab?.carrier);
  const { DeclinationNotice, ...none } = carrier.stopPages;
  carrier.stopPages = none;
  t.coordinator.scheduleAutoFill('DeclinationNotice');
  carrier.stopPages = { DeclinationNotice };
  await vi.advanceTimersByTimeAsync(1000);
  await t.settle();
  expect(t.page.fills).toEqual([]);
  // A fill already running when the page opens doesn't queue the stop page for afterwards.
  put(t.core.state, { filling: true });
  await t.fill.fillPage({ auto: 'page' });
  expect(t.core.state.pagePending ?? null).toBe(null);
  put(t.core.state, { filling: false });
  // Luna's suggestions (asking or applying) are never current on the stop page.
  const ctx = {
    intake: t.core.state.intake,
    tabId: 1,
    tabUrl: t.core.state.tab?.url,
    page: 'DeclinationNotice',
  };
  expect(t.core.aiActionCurrent(ctx, [])).toBe(false);
  // The panel says why, prominently, outside the fill report (Clear marks empties that).
  const text = JSON.stringify(t.note());
  expect(t.note()).not.toBe(null);
  expect(text).toMatch(/Progressive stopped this quote/);
  expect(text).toMatch(/already has a commercial auto policy with Progressive/);
  expect(text).toMatch(/"role":"alert"/);
  document.getElementById('report')?.replaceChildren();
  expect(JSON.stringify(t.note())).toMatch(/already has a commercial auto policy/);
  // The same carrier's other pages: filled, followed up, queued while a fill runs, and Luna's asked.
  moveTab(t, { url: progressiveUrl('BusinessOwnerInfo') });
  await t.fill.fillPage();
  await t.settle();
  expect(t.page.fills.length).toBe(1);
  t.coordinator.scheduleAutoFill('BusinessOwnerInfo');
  expect(t.scheduled()).toBe(true);
  put(t.core.state, { filling: true });
  await t.fill.fillPage({ auto: 'page' });
  expect(t.core.state.pagePending).toEqual({ tabId: 1, page: 'BusinessOwnerInfo' });
  put(t.core.state, { filling: false });
  expect(
    t.core.aiActionCurrent(
      { ...ctx, tabUrl: t.core.state.tab?.url, page: 'BusinessOwnerInfo' },
      [],
    ),
  ).toBe(true);
});

test('each arrival at a stop page, reloads included, is logged as a fill_run blocker without client data', async () => {
  const t = await stopPanel('BusinessOwnerInfo');
  t.arrive('DeclinationNotice', 'BusinessOwnerInfo');
  // Progressive's "-Reload" re-render is the same arrival; a reloaded document is a new one.
  t.arrive('DeclinationNotice-Reload', 'DeclinationNotice');
  t.arrive('DeclinationNotice');
  const stops = t.stops();
  expect(stops.length).toBe(2);
  // Every counter the usage summary adds up is there (zero), so its totals stay numbers.
  for (const k of ['filled', 'failed', 'noData', 'kept', 'leftRequired', 'unknown', 'ms', 'fields'])
    expect(stops[0][k], k).toBe(0);
  expect([
    stops[0].blockers,
    stops[0].blockerList,
    stops[0].auto,
    stops[0].page,
    stops[0].advanced,
    stops[0].view,
  ]).toEqual([1, ['stop: DeclinationNotice'], 'stop', 'DeclinationNotice', null, 't1']);
  expect(JSON.stringify(t.logged)).not.toMatch(/Synthetic Client/);
  // The agent goes back: the note goes.
  t.arrive('BusinessOwnerInfo', 'DeclinationNotice');
  t.coordinator.showStopPage();
  expect(t.note()).toBe(null);
  // Practice pages are never logged.
  const practice = await stopPanel('BusinessOwnerInfo', {
    id: 'progressive',
    name: 'Progressive',
    practice: true,
    layoutUrl: /./,
    stopPages: { DeclinationNotice: STOP_SAID },
  });
  practice.arrive('DeclinationNotice', 'BusinessOwnerInfo');
  expect(practice.stops()).toEqual([]);
});

test('a stop page the tab showed before this client was loaded is not said of this client or logged', async () => {
  const t = await stopPanel('DeclinationNotice');
  t.coordinator.holdLayouts();
  t.arrive('DeclinationNotice');
  expect(t.stops()).toEqual([]);
  const text = JSON.stringify(t.note());
  expect(text).not.toMatch(/already has a commercial auto policy/);
  expect(text).toMatch(/may be another client's quote/);
  expect(text).toMatch(/Nothing on this page is filled or clicked/);
  // Moving on to it from another page of the quote is the evidence.
  t.arrive('BusinessOwnerInfo', 'DeclinationNotice');
  t.arrive('DeclinationNotice', 'BusinessOwnerInfo');
  expect(t.stops().length).toBe(1);
  expect(JSON.stringify(t.note())).toMatch(/already has a commercial auto policy with Progressive/);
});

test('Progressive payment stopPages refuse fills, show a quiet yours card, and never capture page_layout (W51-03)', async () => {
  for (const page of /** @type {const} */ ([
    'MakePayment',
    'EnterCardInfo',
    'BillingRBS',
    'BillingPaymentsSummary',
  ])) {
    const t = await stopPanel(
      page,
      /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (progressive)),
    );
    put(t.core.state, { autoTimer: null });
    await t.fill.fillPage({ auto: 'page' });
    await t.fill.fillPage();
    await t.settle();
    t.coordinator.scheduleAutoFill(page);
    expect(t.scheduled(), `${page}: no follow-up fill scheduled`).toBe(false);
    expect(t.page.fills, `${page}: kit never runs`).toEqual([]);
    expect(
      t.core.aiActionCurrent(
        { intake: t.core.state.intake, tabId: 1, tabUrl: t.core.state.tab?.url, page },
        [],
      ),
      `${page}: Luna not asked`,
    ).toBe(false);
    t.coordinator.showStopPage();
    const text = JSON.stringify(t.note());
    expect(text, `${page}: quiet card, not red refusal`).toMatch(/"tone":"quiet"/);
    expect(text, `${page}: shows payment stop note`).toMatch(/Payment is yours/);
    expect(text, `${page}: never claims carrier refused`).not.toMatch(/stopped this quote/);
    // Dock shows phase 'yours', unlike DeclinationNotice which shows 'stopped'.
    t.coordinator.renderDock();
    expect(t.core.state.dock?.phase, `${page}: dock phase is yours`).toBe('yours');
    // The layout recorder skips stop pages before reading the page.
    await t.coordinator.recordLayout(page, 'arrived');
    expect(t.page.reads, `${page}: never read`).toEqual([]);
    expect(t.layouts(), `${page}: zero page_layout events logged`).toEqual([]);
  }
  const stopped = await stopPanel('DeclinationNotice');
  stopped.coordinator.showStopPage();
  stopped.coordinator.renderDock();
  expect(stopped.core.state.dock?.phase).toBe('stopped');
});

test('pages that are not stop pages are still filled and followed up', async () => {
  const t = await stopPanel('BusinessOwnerInfo');
  put(t.core.state, { autoTimer: null });
  t.coordinator.scheduleAutoFill('BusinessOwnerInfo');
  expect(t.scheduled()).toBe(true);
  const ctx = {
    intake: t.core.state.intake,
    tabId: 1,
    tabUrl: t.core.state.tab?.url,
    page: 'BusinessOwnerInfo',
  };
  expect(t.core.aiActionCurrent(ctx, [])).toBe(true);
  t.coordinator.showStopPage();
  expect(t.note()).toBe(null);
  expect(t.stops()).toEqual([]);
});

// Audit 2026-11-07 (FLOW-08): the options were read from the tab in front, which may have changed
// while the fill was prepared: tab A could be filled with tab B's done actions, done steps and AI holds.
test("the fill options are the fill's own tab's, whichever tab is in front", async () => {
  const { coordinator, core, usageLog } = await panelOf();
  usageLog.restoreSession({ id: 'quote-1', intakeId: 'intake-a' });
  const carrier = /** @type {import('../../../types.js').CarrierConfig} */ (
    /** @type {unknown} */ ({
      id: 'amwins',
      advance: { text: '^continue$', steps: ['Drivers'] },
      keepTakenBack: ['Coverage'],
    })
  );
  const intakeA = { record: { vehicles: [{}, {}], drivers: [{}], trailers: [] } };
  const tabA = {
    filled: new Map([['ref:A', { path: 'a', shown: '1' }]]),
    doneActions: new Set(['addVehicle:0']),
    doneSteps: new Set(),
    visitedPages: new Set(['/quote-A']),
    unitForms: { vehicles: { 0: 'form-a' }, drivers: {}, trailers: {} },
    agentKeys: new Map([['/quote-A', new Set(['ref:A-agent'])]]),
  };
  // Tab B in front: its own maps on `state`, tab A's kept aside.
  put(core.state, {
    tab: { id: 8, url: 'https://carrier.test/quote-B', carrier },
    intake: { record: { vehicles: [], drivers: [], trailers: [] } },
    recording: null,
    switches: {
      autoPages: false,
      autoFollowUps: false,
      autoAdvance: false,
      checkBeforeContinue: false,
    },
    filled: new Map([['ref:B', {}]]),
    doneActions: new Set(['addVehicle:1']),
    doneSteps: new Set(),
    visitedPages: new Set(['/quote-B']),
    unitForms: { vehicles: { 0: 'form-b' }, drivers: {}, trailers: {} },
    agentKeys: new Map([['/quote-B', new Set(['ref:B-agent'])]]),
    tabSessions: new Map([[7, tabA]]),
    // What each tab's fills gave before the panel opened (givenEarlier).
    givenEarlier: new Map([
      [7, { scope: 'intake-a', given: [['ref:A-early', { path: 'e', shown: '2' }]] }],
      [8, { scope: 'intake-a', given: [['ref:B-early', {}]] }],
    ]),
  });
  const tabAFill = { tabId: 7, tabUrl: 'https://carrier.test/quote-A', intake: intakeA };
  const pick = { done: 'auto' };
  // An AI pick still waiting on tab B's page holds nothing of tab A's.
  put(core.state, { aiCache: new Map([['8\n/quote-B\nm\np\nc\ni\nq', pick]]) });
  const options = coordinator.fillOptions(carrier, {}, true, { vehicles: 1 }, false, tabAFill);
  expect([
    options.filledBefore,
    options.doneActions,
    options.visitedPages,
    options.skip,
    options.units?.bound.vehicles,
    options.units?.count.vehicles,
    Object.keys(options.takenBack?.keys ?? {}),
  ]).toEqual([
    ['ref:A'],
    ['addVehicle:0'],
    ['/quote-A'],
    ['ref:A-agent'],
    { 0: 'form-a' },
    2,
    ['ref:A-early', 'ref:A'],
  ]);
  // Tab A's answers, those given before the panel opened too.
  expect(Object.keys(options.givenBefore ?? {})).toEqual(['ref:A-early', 'ref:A']);
  expect(options.advance).toEqual({ text: '^continue$', steps: ['Drivers'] });
  // Tab A's own pick waiting: its Continue waits too.
  put(core.state, { aiCache: new Map([['7\n/quote-A\nm\np\nc\ni\nq', pick]]) });
  expect(coordinator.fillOptions(carrier, {}, true, { vehicles: 1 }, false, tabAFill).advance).toBe(
    null,
  );
  // Without the fill's tab, the tab in front's, as before.
  expect(coordinator.fillOptions(carrier, {}, true, {}, false).doneActions).toEqual([
    'addVehicle:1',
  ]);
});

test("the fill options hand the carrier's stop pages to the page kit", async () => {
  const { coordinator, core } = await panelOf();
  put(core.state, {
    switches: {
      autoPages: false,
      autoFollowUps: false,
      autoAdvance: false,
      checkBeforeContinue: false,
    },
  });
  const fill = { tabId: 1, tabUrl: progressiveUrl('Rates'), intake: null };
  expect(Object.keys(progressive.stopPages ?? {}).length).toBeGreaterThan(0);
  expect(coordinator.fillOptions(progressive, {}, false, {}, false, fill).stopPages).toEqual(
    Object.keys(progressive.stopPages ?? {}),
  );
  expect(
    coordinator.fillOptions(
      /** @type {typeof progressive} */ (/** @type {unknown} */ ({ id: 'x' })),
      {},
      false,
      {},
      false,
      fill,
    ).stopPages,
  ).toEqual([]);
});

test('a row key is settled by its own edit, or by the plain name an older build saved for any row', async () => {
  const { scope, core } = await panelOf();
  put(core.state, { tab: { carrier: { id: 'amwins' } }, active: {} });
  const edited = (/** @type {string[]} */ keys, /** @type {string} */ key) => {
    put(core.state, { agentKeys: new Map([['/application/businessauto', new Set(keys)]]) });
    return scope.agentEdited('/application/businessauto', key);
  };
  expect(edited(['medicalPaymentExclude#2'], 'medicalPaymentExclude#2')).toBe(true);
  // One vehicle's edit leaves the others.
  expect(edited(['medicalPaymentExclude#2'], 'medicalPaymentExclude#3')).toBe(false);
  // A legacy shared-name edit covers every row.
  expect(edited(['medicalPaymentExclude'], 'medicalPaymentExclude#3')).toBe(true);
  // Progressive rows are unchanged.
  expect(edited(['2C1A'], '2C1A@2')).toBe(false);
});

// Audit 2026-11-07, FLOW-12: a fill of the quote tab while the agent is on another tab (refreshTab's
// `background`) says so on its fill_run, taken with its context as it begins.
test('a fill of the quote tab while the agent is on another tab is logged as in the background', async () => {
  const { coordinator, core, usageLog } = await panelOf();
  /** @type {Record<string, unknown>[]} */
  const runs = [];
  usageLog.onLogged((events) =>
    runs.push(
      ...events
        .map((e) => /** @type {Record<string, unknown>} */ (e))
        .filter((e) => e.type === 'fill_run'),
    ),
  );
  usageLog.restoreSession({ id: 's', intakeId: 'i' });
  const carrier = /** @type {import('../../../types.js').CarrierConfig} */ (
    /** @type {unknown} */ ({ id: 'geico' })
  );
  put(core.state, {
    tab: { id: 7, url: 'https://sales.geico.com/quote', carrier, background: true },
    intake: { record: layoutRecord() },
    active: { vehicles: 0, drivers: 0, trailers: 0 },
  });
  const fill = (/** @type {number} */ tabId) =>
    coordinator.logFill(
      coordinator.fillContext({
        tabId,
        carrier,
        page: 'Vehicles',
        tabUrl: 'https://sales.geico.com/quote',
      }),
      /** @type {import('../../../types.js').FillReport[]} */ (
        /** @type {unknown} */ ([{ fields: 1, hiddenMs: 800 }])
      ),
      [],
      Date.now(),
    );
  fill(7);
  // Another tab's fill (one the agent left running there): not this tab's background.
  fill(8);
  put(core.state, { tab: { ...core.state.tab, background: false } });
  fill(7);
  expect(runs.map((e) => [e.background ?? false, e.hiddenMs])).toEqual([
    [true, 800],
    [false, 800],
    [false, 800],
  ]);
});

test("fills take their view before waiting, stop pages log theirs, and a reopened panel keeps the quote's views", async () => {
  const t = await layoutPanel(() => []);
  await mountReportBox();
  const carrier = {
    id: 'progressive',
    layoutUrl: /./,
    vehiclePages: ['AddVehicle'],
    driverPage: 'AddDriver',
    stopPages: { DeclinationNotice: STOP_SAID },
  };
  put(t.core.state, {
    tab: { id: 1, url: progressiveUrl('AddVehicle'), carrier },
    active: { vehicles: 0, drivers: 0, trailers: 0 },
    switches: {
      autoPages: false,
      autoFollowUps: true,
      autoAdvance: false,
      checkBeforeContinue: false,
    },
  });
  const runs = () => t.logged.filter((e) => e.type === 'fill_run');
  t.page.report = () => ({
    ...filledReport(),
    filled: [{ key: 'k', path: 'vehicles.0.year', shown: '2020', label: 'Year' }],
  });
  // The agent picks the second vehicle as soon as the fill begins: its run is still the first's.
  const filling = t.fill.fillPage();
  put(t.core.state, { active: { vehicles: 1, drivers: 0, trailers: 0 } });
  await filling;
  await t.settle();
  expect(runs().map((e) => e.view)).toEqual(['t1:v0']);
  // A follow-up's too: the agent picks the first vehicle again right as it begins (the timer after
  // its own, run before anything it waits for).
  t.core.state.autoPages.add('AddVehicle');
  t.core.state.reports.set(
    String(t.reportModel.currentReportKey()),
    /** @type {never} */ ({ ...t.core.state.reportFor }),
  );
  put(t.core.state, { autoPaused: false });
  t.coordinator.scheduleAutoFill('AddVehicle');
  setTimeout(() => put(t.core.state, { active: { vehicles: 0, drivers: 0, trailers: 0 } }), 600);
  vi.advanceTimersByTime(600);
  await t.settle();
  expect(runs().map((e) => [e.auto, e.view])).toEqual([
    [false, 't1:v0'],
    [true, 't1:v1'],
  ]);
  // A stop page logs its view: the page's, for the tab it showed on.
  put(t.core.state, { tab: { id: 2, url: progressiveUrl('DeclinationNotice'), carrier } });
  t.usage.onRecorderMessage(
    message({ ra: 'usage', event: 'page_view', page: 'DeclinationNotice', from: null, fields: 0 }),
    { tab: { id: 2 }, frameId: 0 },
  );
  expect([runs().at(-1)?.auto, runs().at(-1)?.view]).toEqual(['stop', 't2']);
});

test("fills take their view before waiting, stop pages log theirs, and a reopened panel keeps the quote's views (part 2)", async () => {
  const fixture = await fixtureIntake();
  for (const [session, tabs] of /** @type {const} */ ([
    [
      'quote-1',
      [
        [917, 1],
        [402, 2],
      ],
    ],
    ['quote-2', []],
  ])) {
    const chrome = makeChrome();
    await savedIntake(chrome, fixture);
    await chrome.api.storage.session.set({
      views: {
        session: 'quote-1',
        tabs: [
          [917, 1],
          [402, 2],
        ],
      },
    });
    await chrome.api.storage.session.set({ session: { id: session, intakeId: 'intake-1' } });
    const t = await openPanel({ chrome });
    // The quote's own views come back; another quote's don't.
    expect([...t.core.state.viewTabs]).toEqual(tabs);
  }
});

// ---------------------------------------------------------------------------------------------
// What the page view says: the unit pickers, the page menu, the list's title, filters and cards.

/** The panel with its report box and dock drawn, an intake and a tab. @param {Record<string, unknown>} patch */
async function viewPanel(patch) {
  const t = await panelOf();
  await mountReportBox();
  put(t.core.state, {
    intake: { record: layoutRecord(), warnings: [], done: [] },
    switches: {
      autoPages: false,
      autoFollowUps: false,
      autoAdvance: false,
      checkBeforeContinue: false,
    },
    ...patch,
  });
  return t;
}

// TNI, 2026-10-21: the first driver's name showed on Progressive's business page, as if the page
// were about them, and AmWINS (every driver and vehicle on one page) showed only the first. The
// pickers show only where a page or step is about one unit, or adds the next one.
test('the unit pickers show only on pages and steps about one driver, vehicle or trailer', async () => {
  const unit = (/** @type {number} */ n) =>
    Array.from({ length: n }, (_, i) => ({
      first: `D${i}`,
      year: '2020',
      make: `M${i}`,
      type: 'Dry Van',
    }));
  const t = await viewPanel({});
  const record = (n = 2) => ({
    ...layoutRecord(),
    drivers: unit(n),
    vehicles: unit(n),
    trailers: unit(n),
  });
  /** The lists picked from on a page (state.pickers, drawn by checks-view.jsx). */
  const here = (
    /** @type {unknown} */ carrier,
    /** @type {string} */ url,
    /** @type {string} */ step = '',
    n = 2,
  ) => {
    put(t.core.state, {
      intake: { record: record(n), warnings: [], done: [] },
      tab: { id: 1, url, carrier },
      tabSteps: new Map([[1, step]]),
      pickers: null,
    });
    t.record.renderPickers();
    return /** @type {{ list: string }[]} */ (t.core.state.pickers ?? []).map((p) => p.list).sort();
  };
  const [, , vehicles, drivers] = /** @type {string[]} */ (geico.layoutSteps);
  const quote = 'https://sales.geico.com/quote';
  expect(here(progressive, progressiveUrl('BusinessOwnerInfo'))).toEqual([]);
  expect(here(progressive, progressiveUrl('AddDriver'))).toEqual(['drivers']);
  // The list where the next driver is added.
  expect(here(progressive, progressiveUrl('DriverSummary'))).toEqual(['drivers']);
  expect(here(progressive, progressiveUrl('AddVehicle'))).toEqual(['vehicles']);
  expect(here(progressive, progressiveUrl('VehicleSummary'))).toEqual(['trailers', 'vehicles']);
  expect(here(progressive, progressiveUrl('AddTrailer'))).toEqual(['trailers']);
  for (const step of amwins.layoutSteps ?? [])
    expect(
      here(amwins, 'https://myagency.amwinsadmittedplacement.com/application', step),
      `AmWINS ${step}: every unit on one page`,
    ).toEqual([]);
  expect(here(geico, quote, drivers)).toEqual(['drivers']);
  expect(here(geico, quote, vehicles)).toEqual(['trailers', 'vehicles']);
  expect(here(geico, quote, geico.layoutSteps?.[1])).toEqual([]);
  // Not a rater.
  expect(here(null, progressiveUrl('AddDriver'))).toEqual([]);
  // One driver: nothing to pick.
  expect(here(progressive, progressiveUrl('AddDriver'), '', 1)).toEqual([]);
  // They follow the page in front, drawn with the page view (renderSteps).
  put(t.core.state, {
    intake: { record: record(), warnings: [], done: [] },
    tab: { id: 1, url: progressiveUrl('AddVehicle'), carrier: progressive },
    tabSteps: new Map(),
    pickers: null,
  });
  t.coordinator.renderSteps();
  expect(
    /** @type {{ list: string, names: string[], active: number }[]} */ (
      t.core.state.pickers ?? []
    ).map((p) => [p.list, p.names]),
  ).toEqual([['vehicles', ['1. 2020 M0 ', '2. 2020 M1 '].map((n) => n.trim())]]);
});

// TNI, 2026-10-21: an earlier page's answers (the business page, once on Vehicles) could only be
// checked on the rater. The answers' page menu lists the tab's other filled pages by name, in the
// order filled, and shows one read-only.
test('the page menu lists the other pages filled on this tab, by name, and shows one read-only', async () => {
  const carrier = { id: 'progressive', vehiclePages: ['AddVehicle'], driverPage: 'AddDriver' };
  const t = await viewPanel({
    tab: { id: 1, url: progressiveUrl('AddVehicle'), carrier },
    active: { vehicles: 0, drivers: 0, trailers: 0 },
  });
  const entry = (/** @type {string} */ key, /** @type {Record<string, unknown>} */ extra = {}) => ({
    key,
    tabId: Number(key.split('|')[0]),
    fields: 3,
    nodes: [],
    list: [],
    at: Date.now(),
    ...extra,
  });
  const here = String(t.reportModel.currentReportKey());
  expect(here).toBe('1|AddVehicle|v0|');
  const reports = new Map(
    [
      '1|BusinessOwnerInfo||',
      '1|AddDriver|d1|',
      here,
      '2|BusinessOwnerInfo||',
      '7|/application||Insured Info',
    ].map((key) => [key, entry(key)]),
  );
  reports.set('1|PortalHome||', entry('1|PortalHome||', { fields: 0 }));
  put(t.core.state, { reports, pastKey: null });
  const { reportTitle, earlierReports } = t.reportModel;
  // In the order filled; never the page in front, another tab's, or a page with no answers.
  expect(earlierReports().map((e) => reportTitle(e))).toEqual([
    'Business Owner Info',
    'Add Driver · Driver 2',
  ]);
  // A one-address application: its step.
  expect(
    reportTitle(
      /** @type {Parameters<typeof reportTitle>[0]} */ (
        reports.get('7|/application||Insured Info')
      ),
    ),
  ).toBe('Insured Info');
  // Another tab's page is not shown here.
  t.coordinator.showPast('2|BusinessOwnerInfo||');
  expect(t.core.state.pastKey).toBe(null);
  t.coordinator.showPast('1|AddDriver|d1|');
  expect(t.core.state.pastKey).toBe('1|AddDriver|d1|');
  expect(t.core.state.feed?.pages.map((p) => p.title)).toEqual([
    'Business Owner Info',
    'Add Driver · Driver 2',
  ]);
  t.coordinator.showPast(null);
  expect(t.core.state.pastKey).toBe(null);
  // Never while a fill runs.
  put(t.core.state, { filling: true, fillingFor: { tabId: 1, filled: 0, rows: [{}] } });
  t.coordinator.renderSteps();
  expect(t.core.state.feed?.pages).toEqual([]);
  put(t.core.state, { filling: false, fillingFor: null });
  // A step button goes back to the page in front.
  t.coordinator.showPast('1|AddDriver|d1|');
  t.record.setView('page');
  expect(t.core.state.pastKey).toBe(null);
  // Read-only: what changes an answer works only on the page in front, so it isn't offered there.
  const css = panelStylesheet();
  const start = css.indexOf('.past .change');
  expect(start).toBeGreaterThan(-1);
  const rule = css.slice(start, css.indexOf('}', start) + 1);
  for (const cls of [
    'change',
    'mark-done',
    'show-on-page',
    'opts',
    'opt-select',
    'change-slot',
    'ai-slot',
    'ai-holder',
    'ai-orphan',
  ])
    expect(rule, cls).toContain(`.past .${cls}`);
  expect(rule).toMatch(/\{ display: none; \}$/);
});

// React PR 6 (2026-11-01): what the page's list says around its answers (state.feed, drawn by
// feed-view.jsx), as renderSteps says it: the title, the page menu and the earlier page shown in
// place of this one, the filters and their counts, what an empty list says, the key, Clear the marks
// and a kept report's age. React PR 7: the cards above it (state.cards).
test("the page's list says what it shows: this page's report, an earlier one read-only, or the fill going in", async () => {
  const carrier = { id: 'progressive', driverPage: 'AddDriver' };
  const t = await viewPanel({
    tab: { id: 1, url: progressiveUrl('Quote'), carrier },
    view: 'page',
    filter: 'needs',
  });
  const { state } = t.core;
  const key = String(t.reportModel.currentReportKey());
  const row = document.createElement('div');
  row.textContent = 'row';
  /** @type {Record<string, unknown>} */
  const report = {
    key,
    tabId: 1,
    fields: 4,
    filled: 3,
    at: Date.UTC(2026, 10, 1, 15, 5),
    list: [
      { type: 'answer', kind: 'intake' },
      { type: 'answer', kind: 'standard' },
      { type: 'need' },
      { type: 'need', settled: 'marked' },
    ],
  };
  const earlier = {
    key: '1|AddDriver|d1|',
    tabId: 1,
    fields: 2,
    at: Date.UTC(2026, 10, 1, 14, 50),
    nodes: [row],
    list: [],
  };
  const past = () => document.getElementById('past')?.textContent;
  const render = () => t.coordinator.renderSteps();
  const at = (/** @type {unknown} */ ms) =>
    new Date(Number(ms)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const feed = () => JSON.parse(JSON.stringify(state.feed));
  put(state, { reports: new Map([[key, report]]), keyOpen: false, pastKey: null });
  render();
  expect(feed()).toEqual({
    shown: true,
    title: 'Quote',
    filledCount: 3,
    pages: [],
    pastKey: null,
    pastWhen: '',
    report: true,
    filter: 'needs',
    counts: { all: 4, needs: 1, worth: 2, done: 3 },
    empty: null,
    keyOpen: false,
    unmark: true,
    age: null,
  });
  // The Needs and Worth a look filters with nothing left: the list says so. The key opened.
  put(state, { filter: 'needs', keyOpen: true });
  report.list = [{ type: 'answer', kind: 'intake' }];
  render();
  expect([state.feed?.filter, state.feed?.empty, state.feed?.keyOpen]).toEqual([
    'needs',
    'Nothing needs you on this page.',
    true,
  ]);
  put(state, { filter: 'worth' });
  render();
  expect([state.feed?.filter, state.feed?.empty]).toEqual([
    'worth',
    'Nothing flagged as worth a look on this page.',
  ]);
  // Kept while another page was in front: its age. Another page filled earlier: the menu, titled.
  put(state, { filter: 'all', keyOpen: false });
  report.restored = true;
  state.reports.set(earlier.key, /** @type {never} */ (earlier));
  render();
  expect([state.feed?.title, feed().pages, state.feed?.age]).toEqual([
    'Quote',
    [{ key: '1|AddDriver|d1|', title: 'Add Driver · Driver 2' }],
    `From the fill at ${at(report.at)}. Fill again if the page changed.`,
  ]);
  // That page picked: shown read-only in place of this one, with no filters, Clear page marks or age.
  put(state, { pastKey: earlier.key });
  render();
  expect([
    state.feed?.title,
    state.feed?.pastKey,
    state.feed?.pastWhen,
    state.feed?.report,
    state.feed?.counts,
    state.feed?.unmark,
    state.feed?.age,
    state.feed?.empty,
    state.feed?.keyOpen,
  ]).toEqual([
    'Answers',
    '1|AddDriver|d1|',
    `Add Driver · Driver 2 · filled ${at(earlier.at)} · view only`,
    false,
    null,
    false,
    null,
    null,
    false,
  ]);
  expect(past()).toBe('row');
  // A fill going in on the tab: its answers in place of all that, no menu, no key.
  put(state, { filling: true, fillingFor: { tabId: 1, filled: 2, rows: [{}] } });
  render();
  expect([
    state.feed?.shown,
    state.feed?.title,
    state.feed?.pages.length,
    state.feed?.pastKey,
    state.feed?.empty,
    state.feed?.keyOpen,
  ]).toEqual([true, 'Filling now', 0, null, null, null]);
  expect(past()).toBe('');
  // Not filled yet, nothing earlier: hidden; off a rater: hidden.
  put(state, { filling: false, fillingFor: null, reports: new Map(), reportFor: null });
  render();
  expect([state.feed?.shown, state.feed?.empty, state.feed?.report, state.feed?.unmark]).toEqual([
    false,
    'This page isn’t filled yet.',
    false,
    false,
  ]);
  // A fill that didn't finish, or found no questions: its card above the answers.
  const shown = (/** @type {Record<string, unknown>} */ r) => {
    put(state, { reports: new Map([[key, { key, tabId: 1, ...r }]]), reportFor: null });
    render();
  };
  shown({ ...report, error: 'The page stopped answering.' });
  const card = () => /** @type {Record<string, unknown> | null} */ (state.cards.fill);
  expect([state.cards.waiting, card()?.title, card()?.text, card()?.role, card()?.tone]).toEqual([
    null,
    'Filling didn’t finish',
    'The page stopped answering.',
    'alert',
    '',
  ]);
  shown({ fields: 0, notice: 'No questions found on this page.' });
  expect([card()?.title, card()?.tone, card()?.role]).toEqual([
    'No questions found on this page.',
    'quiet',
    'status',
  ]);
  put(state, { reports: new Map(), reportFor: null });
  render();
  expect(state.cards.fill).toBe(null);
  put(state, { tab: { ...state.tab, carrier: null } });
  render();
  expect(state.feed?.shown).toBe(false);
  // Off a rater: which to open, or why the page can't be read.
  expect(state.cards.waiting).toBe('Open the client’s quote on one of these raters.');
  // A tab with no address is unreadable only while a rater site's access is withheld (tab.js
  // refreshTab); otherwise it is the agent's email or agency system, not a rater.
  put(state, { tab: { ...state.tab, url: '' } });
  render();
  expect(state.cards.waiting).toBe('Open the client’s quote on one of these raters.');
  put(state, { tab: { ...state.tab, unreadable: true } });
  render();
  expect(state.cards.waiting).toBe(
    'The extension can’t read this page. Allow it on this site (toolbar icon or site access), then reload.',
  );
});

test("the page's list says what it shows: this page's report, an earlier one read-only, or the fill going in (part 2)", async () => {
  // Wired: the list's filters, page menu and way back, key and Clear the marks do what they say.
  const chrome = makeChrome();
  await savedIntake(chrome, await fixtureIntake());
  const t = await openPanel({ chrome });
  const { state } = t.core;
  const { FEED } = t.messages;
  put(state, {
    tab: {
      id: 1,
      url: progressiveUrl('Quote'),
      carrier: { id: 'progressive', driverPage: 'AddDriver' },
    },
    view: 'page',
    filter: 'all',
    keyOpen: false,
    pastKey: null,
  });
  const key = String(t.reportModel.currentReportKey());
  /** A page's fill report, as the panel keeps it. @param {string} at @param {{ type: string, kind?: string }[]} list */
  const entry = (at, list) => ({
    key: at,
    tabId: 1,
    fields: 2,
    filled: 2,
    at: Date.now(),
    nodes: [],
    list,
  });
  const report = entry(key, [{ type: 'need' }, { type: 'answer', kind: 'intake' }]);
  const earlier = entry('1|AddDriver|d1|', []);
  put(state, {
    reports: new Map([
      [key, report],
      [earlier.key, earlier],
    ]),
    reportFor: null,
  });
  flushSync(() => t.coordinator.renderSteps());
  await settleReal();
  const labelled = (/** @type {string} */ label) =>
    document.querySelector(`#feed-root [aria-label="${label}"]`);
  const keyButton = /** @type {HTMLButtonElement} */ (labelled(FEED.keyLabel));
  flushSync(() => keyButton.click());
  expect([state.keyOpen, state.feed?.keyOpen]).toEqual([true, true]);
  const filters = /** @type {HTMLButtonElement[]} */ ([
    ...(labelled(FEED.filtersLabel)?.querySelectorAll('button') ?? []),
  ]);
  expect(filters.length).toBeGreaterThan(1);
  for (const button of filters) flushSync(() => button.click());
  expect(['needs', 'worth', 'all']).toContain(state.filter);
  const last = state.filter;
  flushSync(() => filters[0].click());
  expect(state.filter).not.toBe(last);
  const menu = /** @type {HTMLSelectElement} */ (labelled(FEED.pageMenuLabel));
  const pick = (/** @type {string} */ value) =>
    flushSync(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      set?.call(menu, value);
      menu.dispatchEvent(new Event('change', { bubbles: true }));
    });
  pick(earlier.key);
  expect(state.pastKey).toBe(earlier.key);
  pick('');
  expect(state.pastKey).toBe(null);
  // Clear the marks asks the page to take them off.
  const asked = chrome.callsTo('scripting.executeScript').length;
  flushSync(() => /** @type {HTMLButtonElement} */ (document.getElementById('unmark')).click());
  await settleReal();
  expect(chrome.callsTo('scripting.executeScript').length).toBeGreaterThan(asked);
});

// ---------------------------------------------------------------------------------------------
// A manual capture, and the quote's state against the intake's.

/** The browser's downloads, which jsdom lacks: the files a blob: link saved, by name, and their blobs. */
function downloading() {
  /** @type {string[]} */
  const names = [];
  /** @type {Blob[]} */
  const files = [];
  const saving = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
  Object.assign(URL, {
    createObjectURL: (/** @type {Blob} */ blob) => {
      files.push(blob);
      return 'blob:x';
    },
    revokeObjectURL: () => {},
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function saved() {
    expect(this.href).toBe('blob:x');
    names.push(this.download);
  });
  return {
    names,
    files,
    restore: () => {
      click.mockRestore();
      Object.assign(URL, saving);
    },
  };
}

test('a manual capture is numbered in its scenario, keeps a redacted note and scenario, and is only downloaded', async () => {
  const t = await layoutPanel(() => []);
  await mountReportBox();
  const { state } = t.core;
  const record = {
    ...layoutRecord(),
    applicant: { name: 'Jordan Avery' },
    drivers: [{ first: 'Jordan', last: 'Avery' }],
  };
  put(state, {
    intake: { record, warnings: [], done: [] },
    tab: {
      id: 1,
      url: progressiveUrl('Operations'),
      carrier: { id: 'progressive', layoutUrl: /./ },
    },
  });
  const report = /** @type {HTMLElement} */ (document.getElementById('report'));
  report.textContent = 'the fill report';
  const box = (/** @type {string} */ id, /** @type {string} */ value) => {
    const el = document.createElement('input');
    Object.assign(el, { id, value });
    document.body.append(el);
    return el;
  };
  box('capture-scenario', ' Jordan Avery van ');
  const note = box('capture-note', 'set hazmat for Jordan Avery to Yes');
  const { names: downloads, files, restore } = downloading();
  // The page as it names itself, a child frame with no questions but a message, and an empty one.
  let domPage = 'Operations';
  /** @type {(() => void) | null} */
  let reading = null;
  const top = {
    capture: () => {
      reading?.();
      reading = null;
      return {
        isTopFrame: true,
        page: domPage,
        step: 'Business Owner Info',
        controls: [{ q: '2A1' }],
        openLists: [],
      };
    },
  };
  const child = (/** @type {string[]} */ messages) => ({
    capture: () => ({ isTopFrame: false, controls: [], messages, openLists: [] }),
  });
  fakePage(t.chrome, () => [
    { frameId: 0, kit: top },
    { frameId: 1, kit: child(['Enter a valid ZIP']) },
    { frameId: 2, kit: child([]) },
  ]);
  try {
    await t.fill.capturePage();
    await t.fill.capturePage();
    expect(downloads).toEqual([
      'capture-progressive-client-van-quot-001-Operations.json',
      'capture-progressive-client-van-quot-002-Operations.json',
    ]);
    const read = (/** @type {Blob} */ blob) =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(JSON.parse(String(reader.result)));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
      });
    const [first, second] = /** @type {Record<string, unknown>[]} */ (
      await Promise.all(files.map(read))
    );
    expect([
      first.kind,
      first.version,
      first.scenario,
      first.quote,
      first.n,
      first.note,
      first.view,
    ]).toEqual([
      'page-capture',
      2,
      '[client] van',
      'quote-1',
      1,
      'set hazmat for [client] to Yes',
      't1',
    ]);
    // A note belongs to the capture it was written for.
    expect(second.note).toBe(null);
    // Progressive pages name themselves; their headings are no step.
    expect(first.step).toBe(null);
    // The frame with a message is kept, the empty one not.
    expect(/** @type {unknown[]} */ (first.frames).length).toBe(2);
    // Counted per quote and scenario, kept across browser restarts.
    expect(t.chrome.api.storage.local.data.get('captureCounts')).toEqual({
      'quote-1|[client] van': 2,
    });
    // A note typed for the next step while this capture runs is kept.
    reading = () => {
      note.value = 'next: hazmat No';
    };
    await t.fill.capturePage();
    expect([note.value, downloads.length]).toEqual(['next: hazmat No', 3]);
    // The page moved on while it was read: nothing saved.
    domPage = 'Drivers';
    await t.fill.capturePage();
    expect(downloads.length).toBe(3);
    // No intake loaded: nothing to redact client details with, so no capture.
    domPage = 'Operations';
    put(state, { intake: null });
    await t.fill.capturePage();
    expect(downloads.length).toBe(3);
    // A capture never writes over the fill report.
    expect(report.textContent).toBe('the fill report');
  } finally {
    restore();
  }
});

test('a manual capture is numbered in its scenario, keeps a redacted note and scenario, and is only downloaded (part 2)', async () => {
  // Wired: the capture shortcut captures (here, with no carrier page in front, it says so), from the
  // focused window's panel only; another shortcut doesn't.
  const chrome = makeChrome();
  const t = await openPanel({ chrome });
  const pressed = async (/** @type {string} */ command) => {
    put(t.core.state, { captureStatus: null });
    commandsOf(chrome).onCommand.fire(command);
    await settleReal();
    return t.core.state.captureStatus;
  };
  expect(await pressed('capture-page')).toBe('Open a carrier page to capture its layout.');
  expect(await pressed('something-else')).toBe(null);
  chrome.windows.set(2, { id: 2, type: 'normal', focused: true });
  chrome.setFocusedWindow(2);
  expect(await pressed('capture-page')).toBe(null);
  // During a developer recording, the capture's file is a note in it.
  chrome.setFocusedWindow(1);
  put(t.core.state, {
    intake: await fixtureIntake(),
    tab: {
      id: 1,
      url: progressiveUrl('Operations'),
      carrier: { id: 'progressive', layoutUrl: /./ },
    },
  });
  fakePage(chrome, () => [
    {
      frameId: 0,
      kit: {
        capture: () => ({
          isTopFrame: true,
          page: 'Operations',
          step: '',
          controls: [{ q: '2A1' }],
          openLists: [],
        }),
      },
    },
  ]);
  /** @type {{ kind?: string, capture?: string }[]} */
  const noted = [];
  put(t.core.state, {
    recording: {
      stopping: false,
      tabId: 99,
      store: {
        add: (/** @type {typeof noted} */ entries) => {
          noted.push(...entries);
        },
      },
    },
  });
  const { names, restore } = downloading();
  try {
    commandsOf(chrome).onCommand.fire('capture-page');
    await vi.waitFor(() => expect(names.length).toBe(1));
    await settleReal();
    expect(noted.filter((e) => e.capture).map((e) => [e.kind, e.capture])).toEqual([
      ['note', names[0]],
    ]);
  } finally {
    restore();
    put(t.core.state, { recording: null });
  }
});

test('a manual capture is numbered in its scenario, keeps a redacted note and scenario, and is only downloaded (part 3)', async () => {
  // Wired: the recording shortcut asks for a recording (an unpacked build may record): with no
  // carrier page in front, it says why none starts.
  const chrome = makeChrome();
  const t = await openPanel({ chrome });
  expect(t.core.state.devrec?.status ?? null).toBe(null);
  commandsOf(chrome).onCommand.fire('record-toggle');
  await settleReal();
  expect(t.core.state.devrec?.status).toBe('Open a carrier page to record.');
  expect(t.core.state.recording).toBe(null);
});

// 2026-10-08 live run: a Florida intake, Utah picked on Progressive's home page; the intake was
// then cleared and loaded again, and nothing said the quote was for another state until Progressive
// refused the Florida ZIP on Add Vehicle. The panel warns as soon as they disagree.
const HOME = 'https://www.foragentsonly.com/home/';
const AMWINS = 'https://myagency.amwinsadmittedplacement.com/commerciallines';
async function statePanel() {
  const t = await layoutPanel(() => []);
  await mountReportBox();
  const { state } = t.core;
  const intake = (/** @type {string | null} */ st) => ({
    record: {
      ...layoutRecord(),
      applicant: { name: 'Synthetic Client LLC' },
      garaging: { state: st },
    },
    warnings: [],
    done: [],
  });
  const session = (/** @type {string} */ id, /** @type {string} */ intakeId) =>
    t.usageLog.restoreSession({ id, intakeId });
  session('s1', 'fl-intake');
  put(state, { intake: intake('FL'), tab: { id: 7, url: HOME, carrier: progressive } });
  const kitAnswers = t.chrome.answer.executeScript;
  /** The page answers whatever the panel reads of it with its quote-state control's choice. @param {unknown} shown a value, or a promise of one */
  const shows = (shown) => {
    t.chrome.answer.executeScript = async () => [
      { frameId: 0, documentId: 'doc-0', result: await shown },
    ];
  };
  shows(null);
  const pick = (/** @type {string} */ after, key = 'QuoteStateList', page = '/home/') =>
    t.usage.onRecorderMessage(
      message({
        ra: 'usage',
        event: 'field_changes',
        page,
        changes: [{ key, after, agent: true }],
      }),
      { tab: { id: 7 }, frameId: 0 },
    );
  const arrive = async (/** @type {string} */ page, /** @type {string | null} */ from = null) => {
    t.usage.onRecorderMessage(message({ ra: 'usage', event: 'page_view', page, from, fields: 6 }), {
      tab: { id: 7 },
      frameId: 0,
    });
    await flush();
  };
  /** The quote-state card above the answers (showStateNote), or null. */
  const note = () =>
    /** @type {{ actions: { label: string, onClick: () => void }[] } | null} */ (
      state.cards?.state ?? null
    );
  const button = () => note()?.actions.find((a) => / is right$/.test(a.label));
  const code = (/** @type {number} */ tabId) =>
    /** @type {{ code?: string } | undefined} */ (state.quoteStates.get(tabId))?.code;
  return {
    ...t,
    state,
    intake,
    session,
    shows,
    kitAnswers,
    pick,
    arrive,
    note,
    button,
    code,
    text: () => JSON.stringify(note()),
  };
}

// Audit 2026-11-07 (LEARN-07): the recorder keeps the agent's edits no panel took and sends them
// again; the panel says which it took. Only its own tab's, with an intake loaded.
test('the panel answers the field changes it took, and only those', async () => {
  const t = await statePanel();
  /** @type {unknown[]} */
  const answers = [];
  const change = (/** @type {number} */ tabId) =>
    t.usage.onRecorderMessage(
      message({
        ra: 'usage',
        event: 'field_changes',
        page: '/quote',
        changes: [{ key: 'ref:Radius', before: '', after: '3', agent: true }],
      }),
      { tab: { id: tabId }, frameId: 0 },
      (reply) => answers.push([tabId, reply]),
    );
  change(7);
  expect(answers).toEqual([[7, { ok: true }]]);
  expect([...t.state.agentKeys.values()].map((keys) => [...keys])).toEqual([['ref:Radius']]);
  // Another tab's (the panel follows tab 7): not taken, not answered; the recorder keeps it.
  change(8);
  // No intake loaded: the same.
  put(t.state, { intake: null });
  change(7);
  expect(answers.length).toBe(1);
});

test("the panel warns when the quote state picked on the carrier page is not the intake's, across a reload", async () => {
  const t = await statePanel();
  t.pick('Utah');
  expect(t.note()).not.toBe(null);
  expect(t.text()).toMatch(/This Progressive quote is for Utah\. The intake says Florida\./);
  expect(t.text()).toMatch(/Start the quote in Florida, or check the intake\./);
  expect(t.button()?.label).toBe('Utah is right');
  expect(t.text()).toMatch(/"role":"alert"/);
  expect(t.text()).not.toMatch(/Synthetic Client/);
  // Cleared, then the same intake loaded again: the tab's quote is still Utah's.
  put(t.state, { intake: null });
  t.coordinator.showStateNote();
  expect(t.note()).toBe(null);
  put(t.state, { intake: t.intake('FL') });
  t.session('s2', 'fl-intake');
  t.coordinator.showStateNote();
  expect(t.note()).not.toBe(null);
  expect(t.text()).toMatch(/started in Utah before this intake was loaded/);
  // "Utah is right": hidden for this intake, also when loaded again; another intake hears it.
  t.button()?.onClick();
  expect(t.note()).toBe(null);
  t.session('s3', 'fl-intake');
  t.coordinator.showStateNote();
  expect(t.note()).toBe(null);
  t.session('s4', 'other-fl-intake');
  t.coordinator.showStateNote();
  expect(t.note()).not.toBe(null);
  // The intake's state picked: no note; back to the placeholder: forgotten.
  t.pick('Florida');
  expect(t.note()).toBe(null);
  expect(t.code(7)).toBe('FL');
  t.pick('');
  expect(t.state.quoteStates.has(7)).toBe(false);
  // An intake without a state (an address it couldn't split): nothing to compare.
  t.pick('Utah');
  put(t.state, { intake: t.intake(null) });
  t.coordinator.showStateNote();
  expect(t.note()).toBe(null);
  // AmWINS' risk state, changed by the agent; a tab that moves to another carrier forgets.
  put(t.state, { intake: t.intake('FL'), tab: { id: 7, url: AMWINS, carrier: amwins } });
  t.coordinator.showStateNote();
  expect(t.state.quoteStates.has(7)).toBe(false);
  t.pick('Florida', 'riskState', '/commerciallines');
  expect(t.note()).toBe(null);
  t.pick('Virginia', 'riskState', '/commerciallines');
  expect(t.text()).toMatch(/This AmWINS quote is for Virginia. The intake says Florida./);
  // Every change is still logged.
  t.usage.flushPendingTextChanges();
  expect(t.logged.filter((e) => e.type === 'field_change').length).toBe(6);
});

// Codex on PR #60, and the run's own tabs: Progressive opened the quote in a new tab (t2 → t3).
test('the quote state comes from the page as it is, the fill, the tab the quote opened from; intake edits recheck it', async () => {
  const t = await statePanel();
  // Already Utah when the recorder sees the home page (restored, defaulted, picked before it attached).
  t.shows('Utah');
  await t.arrive('/home/');
  expect(t.code(7)).toBe('UT');
  expect(t.note()).not.toBe(null);
  // Another page of the same tab isn't read; the home page with no state forgets it.
  t.shows('Florida');
  await t.arrive('BusinessOwnerInfo', '/home/');
  expect(t.code(7)).toBe('UT');
  // Read again unchanged: still the pick made before (its "before this intake" wording, its dismissal).
  t.session('s2', 'fl-intake');
  t.shows('Utah');
  await t.arrive('/home/');
  expect(t.text()).toMatch(/before this intake was loaded/);
  // The quote opens in a new tab from the home page: it inherits the pick.
  t.coordinator.inheritQuoteState({ id: 8, openerTabId: 7 });
  t.coordinator.inheritQuoteState({ id: 9, openerTabId: 99 });
  put(t.state, { tab: { id: 8, url: progressiveUrl('BusinessOwnerInfo'), carrier: progressive } });
  t.coordinator.showStateNote();
  expect(t.note()).not.toBe(null);
  // A tab opened from elsewhere inherits nothing.
  expect(t.state.quoteStates.has(9)).toBe(false);
  // Codex on PR #60 (ed1e23e): with no intake the home page isn't watched, so its pick may be stale.
  const loaded = t.state.intake;
  put(t.state, { intake: null });
  t.coordinator.inheritQuoteState({ id: 20, openerTabId: 7 });
  expect(t.state.quoteStates.has(20)).toBe(false);
  put(t.state, { intake: loaded });
  // The intake's garaging state edited to Utah: the note goes at once; back to Florida: it comes back.
  const garaging = (/** @type {string} */ st) =>
    put(/** @type {{ record: { garaging: object } }} */ (t.state.intake).record.garaging, {
      state: st,
    });
  garaging('UT');
  t.coordinator.intakeEdited();
  expect(t.note()).toBe(null);
  garaging('FL');
  t.coordinator.intakeEdited();
  expect(t.note()).not.toBe(null);
  // The home page with no state: a new quote.
  t.shows('');
  put(t.state, { tab: { id: 7, url: HOME, carrier: progressive } });
  await t.arrive('/home/');
  expect(t.state.quoteStates.has(7)).toBe(false);
  // AmWINS: the risk state the fill picked (the recorder is paused while filling).
  put(t.state, { tab: { id: 10, url: AMWINS, carrier: amwins } });
  t.shows(null);
  const gave = (
    /** @type {string} */ key,
    /** @type {string} */ path,
    /** @type {string} */ shown,
  ) =>
    /** @type {import('../../../types.js').FillReport[]} */ (
      /** @type {unknown} */ ([{ filled: [{ key, path, shown }] }])
    );
  t.coordinator.rememberFill(gave('riskState', 'amwins.riskState', 'Virginia'));
  expect(t.code(10)).toBe('VA');
  expect(t.text()).toMatch(/This AmWINS quote is for Virginia. The intake says Florida./);
  // The mailing state is an address, not the quote.
  t.coordinator.rememberFill(gave('mailingState', 'garaging.state', 'Utah'));
  expect(t.code(10)).toBe('VA');
  // A pick made while the page is being read is newer than what the read returns.
  put(t.state, { tab: { id: 7, url: HOME, carrier: progressive } });
  const reading = gate();
  t.shows(reading.promise);
  await t.arrive('/home/');
  t.pick('Florida');
  reading.release('Utah');
  await flush();
  expect(t.code(7)).toBe('FL');
  // Codex on PR #60 (ef5d7d1): the panel reopened on the home page, its recorder still there and
  // silent: the tab's page is read when the panel finds the tab.
  t.state.quoteStates.clear();
  t.shows('Utah');
  t.chrome.openTab({ id: 7, windowId: 1, active: true, url: HOME });
  await t.tab.refreshTab();
  await flush();
  expect(t.code(7)).toBe('UT');
  t.state.quoteStates.clear();
  t.coordinator.seedQuoteState(7, progressive, '/home/');
  await flush();
  expect(t.code(7)).toBe('UT');
  // No intake: the tab isn't watched.
  put(t.state, { intake: null });
  t.coordinator.seedQuoteState(8, progressive, '/home/');
  await flush();
  expect(t.state.quoteStates.has(8)).toBe(false);
});

test('the quote state comes from the page as it is, the fill, the tab the quote opened from; intake edits recheck it (part 2)', async () => {
  // A fill's risk state goes to the fill's tab, also when the agent is on another tab by then: as
  // rememberFill is told, then through both fills (the agent's, and a follow-up).
  const t = await statePanel();
  const elsewhere = { id: 11, url: AMWINS, carrier: amwins };
  const filled = [{ key: 'riskState', path: 'amwins.riskState', shown: 'Ohio' }];
  put(t.state, { tab: elsewhere });
  t.coordinator.rememberFill(
    /** @type {import('../../../types.js').FillReport[]} */ (/** @type {unknown} */ ([{ filled }])),
    { tabId: 12, carrier: amwins },
  );
  expect([t.code(12), t.state.quoteStates.has(11)]).toEqual(['OH', false]);
  for (const auto of [false, true]) {
    const f = await statePanel();
    const carrier = { id: 'amwins', name: 'AmWINS', layoutUrl: /./, quoteState: amwins.quoteState };
    f.chrome.answer.executeScript = f.kitAnswers;
    f.state.quoteOwners.set(12, 'fl-intake');
    put(f.state, {
      tab: { id: 12, url: AMWINS, carrier },
      switches: {
        autoPages: false,
        autoFollowUps: true,
        autoAdvance: false,
        checkBeforeContinue: false,
      },
    });
    if (auto) {
      // The page filled once, so the next is a follow-up.
      await f.fill.fillPage();
      await f.settle();
      f.state.autoPages.add('/commerciallines');
    }
    f.page.report = () => ({ ...filledReport(), filled });
    f.page.onFill = () => put(f.state, { tab: elsewhere });
    if (auto) {
      f.coordinator.scheduleAutoFill('/commerciallines');
      await vi.advanceTimersByTimeAsync(1000);
    } else await f.fill.fillPage();
    await f.settle();
    expect(f.page.fills.length, `auto ${auto}`).toBe(auto ? 2 : 1);
    expect([f.code(12), f.state.quoteStates.has(11)], `auto ${auto}`).toEqual(['OH', false]);
  }
});

// ---------------------------------------------------------------------------------------------
// The AI's answers going in (applyAi, through runAssist with the answers Luna gave before).

test("after Luna's picks go in (with the recorder paused), the page's layout is asked for", async () => {
  const t = await assistPanel();
  /** Each word to the recorder, with whether the layout had been asked for by then. @type {[string, boolean][]} */
  const heard = [];
  recorderCommands(t.chrome, (cmd) => heard.push([cmd, t.core.state.layoutPending !== null]));
  await t.assist();
  expect(t.given.length).toBe(1);
  expect(t.pick.done).toBe('auto');
  expect(heard.slice(0, 2)).toEqual([
    ['pause', false],
    ['resume', false],
  ]);
  expect([t.core.state.filling, t.core.state.fillingLock]).toEqual([false, null]);
  expect([
    t.core.state.layoutPending?.page,
    [...(t.core.state.layoutPending?.reasons ?? [])],
  ]).toEqual(['AddVehicle', ['changed']]);
  // Nothing put in (the question no longer fits the answer): no layout asked for.
  const none = await assistPanel();
  put(none.pick, { autoOk: false });
  await none.assist();
  expect([none.given.length, none.core.state.layoutPending]).toEqual([0, null]);
});

test("Luna's picks ask for a layout only while their tab is still the one followed", async () => {
  // The agent moves to another tab as the answer goes in.
  const t = await assistPanel({ answered: (panel) => moveTab(panel, { id: 2 }) });
  await t.assist();
  expect(t.given.length).toBe(1);
  expect(t.core.state.layoutPending).toBe(null);
});

test('with the panel in its own window only the newest copy stays, and one filling stops before it closes (part 4)', async () => {
  // applyAi: none of the AI's answers goes in while the copy closes (they do otherwise).
  for (const closing of [true, false]) {
    const t = await assistPanel();
    put(t.core.state, { closing });
    await t.assist();
    expect(t.given.length, `closing ${closing}`).toBe(closing ? 0 : 1);
  }
});
