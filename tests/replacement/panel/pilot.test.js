// Pilot: replacements for a few test/sidepanel-safety.test.mjs cases, through the panel's real
// modules (harness.js) instead of functions cut out of its source.
import { afterEach, expect, test, vi } from 'vitest';
import { progressive } from '../../../src/carriers/progressive.js';
import { makeChrome } from './chrome-fake.js';
import { eventsOf, loadPanel, put } from './harness.js';

afterEach(() => {
  vi.useRealTimers();
});

const quoteTab = (id, page = 'AddVehicle') => ({
  id,
  url: `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${page}`,
});

test("the fill hands the kit the named-form check and what this tab's fills gave", async () => {
  const { scope, coordinator, core, usageLog } = await loadPanel();
  const record = {
    drivers: [
      { first: 'Jordan', last: 'Sample-Smith' },
      { first: 'Casey', last: 'Example' },
      { first: null, last: null },
    ],
  };
  const spec = {
    unitNames: [{ page: 'AddDriver', list: 'drivers', text: '^questions about (.+)$' }],
  };
  expect(scope.unitNameFor(spec, 'AddDriver', { drivers: 1 }, record)).toEqual({
    list: 'drivers',
    text: '^questions about (.+)$',
    names: [['JORDAN', 'SAMPLE', 'SMITH'], ['CASEY', 'EXAMPLE'], []],
    active: 1,
    label: 'Casey Example',
  });
  expect(scope.unitNameFor(spec, 'BusinessOwnerInfo', { drivers: 1 }, record)).toBe(null);
  expect(scope.unitNameFor({}, 'AddDriver', { drivers: 1 }, record)).toBe(null);
  expect(scope.unitNameFor(spec, 'AddDriver', { drivers: 2 }, record)?.label).toBe(
    'the selected driver',
  );
  expect(progressive.unitNames?.[0].page).toBe(progressive.driverPage);
  expect(
    new RegExp(progressive.unitNames?.[0].text ?? '', 'i').test('Questions about Jordan Sample'),
  ).toBe(true);

  // The fill's options carry the check for the page the fill expects (or the tab's), for the unit
  // the plan is for, and what this tab's fills gave by key with the unit each was for.
  usageLog.startSession('intake-a');
  const { state } = core;
  state.tab = { ...quoteTab(5, 'DriverInfo'), carrier: progressive };
  state.filled = new Map([
    ['driver.dob', { path: 'drivers.1.dob', shown: '01/02/1990', value: 'x' }],
    ['bare', {}],
  ]);
  const intake = { record };
  const options = coordinator.fillOptions(
    progressive,
    { expectPage: progressive.driverPage },
    false,
    { drivers: 1, vehicles: 0, trailers: 0 },
    false,
    { tabId: 5, tabUrl: state.tab.url, intake },
  );
  expect(options.formUnit).toEqual(
    scope.unitNameFor(progressive, progressive.driverPage, { drivers: 1 }, record),
  );
  expect(options.formUnit?.label).toBe('Casey Example');
  expect(options.givenBefore).toEqual({
    'driver.dob': { path: 'drivers.1.dob', shown: '01/02/1990' },
    bare: { path: null, shown: null },
  });
  // Without expectPage: the tab's own page, where no form names a driver.
  expect(
    coordinator.fillOptions(progressive, {}, false, { drivers: 1 }, false, {
      tabId: 5,
      tabUrl: quoteTab(5, 'BusinessOwnerInfo').url,
      intake,
    }).formUnit,
  ).toBe(null);
});

test('what is left on the page follows the items settled and opened again', async () => {
  vi.useFakeTimers();
  const { coordinator, core } = await loadPanel();
  const need = () => ({ type: 'need', settled: /** @type {string | null} */ (null), gone: false });
  const items = [need(), need()];
  const entry = { key: 'k', fields: 2, left: 2, list: [...items, { type: 'answer', key: 'a' }] };
  core.state.reportFor = entry;
  const said = () => {
    vi.advanceTimersByTime(100);
    return document.getElementById('announce')?.textContent;
  };
  coordinator.recount();
  expect([entry.left, said()]).toEqual([2, '']);
  items.forEach((n) => {
    n.settled = 'marked';
  });
  coordinator.recount();
  expect([entry.left, entry.settled, said()]).toEqual([
    0,
    true,
    'Nothing is left for you on this page.',
  ]);
  items[0].settled = null;
  coordinator.recount();
  expect([entry.left, entry.settled, said()]).toEqual([1, false, '1 left for you on this page.']);
  // No fill report shown: nothing counted.
  const other = { key: 'x' };
  core.state.reportFor = other;
  coordinator.recount();
  expect(other).toEqual({ key: 'x' });
});

test('a fill error is said in words the agent can act on, with the redacted detail after', async () => {
  const { fillChecks, core } = await loadPanel();
  const ctx = { intake: { record: {} } };
  core.state.intake = ctx.intake;
  expect(fillChecks.fillErrorMessage(ctx, new Error('Cannot access contents of the page'))).toMatch(
    /^The browser blocked the extension on this page\. Reload/,
  );
  expect(fillChecks.fillErrorMessage(ctx, new Error('No tab with id: 7'))).toMatch(
    /^The tab was closed/,
  );
  expect(fillChecks.fillErrorMessage(ctx, new Error('Frame with ID 0 was removed'))).toMatch(
    /^The page changed or reloaded/,
  );
  // Anything else: the general words, then the error's own detail as fillErrorText gives it.
  const detail = fillChecks.fillErrorText(ctx, new Error('x'));
  expect(detail).toBe('x');
  expect(fillChecks.fillErrorMessage(ctx, new Error('x'))).toBe(
    `Filling failed. Check the page, then fill again. (${detail})`,
  );
});

test('done actions are kept per intake and tab, restored once after a reload', async () => {
  const chrome = makeChrome();
  const opened = async (tabId) => {
    const panel = await loadPanel({ chrome });
    panel.usageLog.restoreSession({ id: 's', intakeId: session.intakeId });
    panel.core.state.tab = { id: tabId, url: 'https://x.test/' };
    panel.core.state.doneActions = new Set();
    return panel;
  };
  const session = { intakeId: 'intake-a' };
  const before = await opened(7);
  before.core.state.doneActions = new Set(['lookupVin:0', 'trailerEntered:0']);
  await before.core.persistDoneActions();
  const after = await opened(7);
  await after.core.restoreDoneActions(7);
  expect([...after.core.state.doneActions].sort()).toEqual(['lookupVin:0', 'trailerEntered:0']);
  after.core.state.doneActions.delete('lookupVin:0');
  await after.core.restoreDoneActions(7);
  expect(after.core.state.doneActions.has('lookupVin:0')).toBe(false);
  session.intakeId = 'intake-b';
  const other = await opened(7);
  await other.core.restoreDoneActions(7);
  expect(other.core.state.doneActions.size).toBe(0);
  // Codex on PR #43: another tab's record is its own key; writing one never drops the other.
  session.intakeId = 'intake-a';
  const otherTab = await opened(8);
  otherTab.core.state.doneActions = new Set(['trailerEntered:0']);
  await otherTab.core.persistDoneActions();
  const back = await opened(7);
  await back.core.restoreDoneActions(7);
  expect([...back.core.state.doneActions].sort()).toEqual(['lookupVin:0', 'trailerEntered:0']);
});

test('a filling switch with no value reads as its default: Let me look first on, Replace answers off', async () => {
  const { core, coordinator } = await loadPanel();
  // Settings' boxes not drawn: the saved value, else the default.
  for (const id of [
    'check-continue',
    'overwrite',
    'autoPages',
    'autoFollowUps',
    'autoAdvance',
    'finishSound',
  ])
    document.getElementById(id)?.remove();
  put(core.state, { switches: {} });
  expect(core.switchOn('checkBeforeContinue', 'check-continue')).toBe(true);
  expect(core.switchOn('overwrite', 'overwrite')).toBe(false);
  for (const name of /** @type {const} */ ([
    'autoPages',
    'autoFollowUps',
    'autoAdvance',
    'finishSound',
  ]))
    expect(core.switchOn(name, name)).toBe(true);
  put(core.state, { switches: { checkBeforeContinue: false, overwrite: true } });
  expect(core.switchOn('checkBeforeContinue', 'check-continue')).toBe(false);
  expect(core.switchOn('overwrite', 'overwrite')).toBe(true);
  // A fill holds for Looks right as the switch says.
  core.state.tab = { ...quoteTab(3), carrier: progressive };
  const options = (/** @type {Record<string, unknown>} */ switches) => {
    put(core.state, { switches });
    return coordinator.fillOptions(progressive, {}, false, {}, false, {
      tabId: 3,
      tabUrl: core.state.tab.url,
      intake: null,
    });
  };
  expect(options({}).hold).toBe(true);
  expect(options({ checkBeforeContinue: false }).hold).toBe(false);
});

test('a panel crash is logged once per message, at most 20, never on a practice page', async () => {
  const { core, usageLog } = await loadPanel();
  /** @type {Record<string, unknown>[]} */
  const logged = [];
  usageLog.onLogged((events) => logged.push(...eventsOf(events, 'client_error')));
  const { state } = core;
  state.tab = { carrier: { id: 'progressive' }, url: 'https://x.test/q?pageName=AddVehicle' };
  state.intake = null;
  core.logCrash(new Error('boom'));
  core.logCrash(new Error('boom'));
  await vi.waitFor(() => expect(logged.length).toBe(1));
  expect(logged[0]).toMatchObject({
    type: 'client_error',
    where: 'panel',
    error: 'boom',
    carrier: 'progressive',
    page: 'AddVehicle',
  });
  for (let i = 0; i < 30; i++) core.logCrash(new Error(`e${i}`));
  await vi.waitFor(() => expect(logged.length).toBe(20));
  expect(logged.length).toBe(20);
});

test("a panel crash on a practice page logs nothing, logging one never throws, and the recorder's is its own", async () => {
  const { core, usageLog } = await loadPanel();
  /** @type {Record<string, unknown>[]} */
  const logged = [];
  usageLog.onLogged((events) => logged.push(...eventsOf(events, 'client_error')));
  const { state } = core;
  state.tab = {
    carrier: { id: 'progressive', practice: true },
    url: 'https://x.test/q?pageName=AddVehicle',
  };
  core.logCrash(new Error('practice'));
  state.tab.carrier.practice = false;
  // The page's recorder's exception (LEARN-10): logged where 'recorder', apart from the panel's own.
  core.logCrash(new Error('boom'));
  core.logCrash({ message: 'boom' }, 'recorder');
  await vi.waitFor(() => expect(logged.length).toBe(2));
  expect(logged.map((e) => [e.where, e.error])).toEqual([
    ['panel', 'boom'],
    ['recorder', 'boom'],
  ]);
  // Storage that throws: logging a crash still never throws.
  if (globalThis.chrome)
    globalThis.chrome.storage.local.set = () => {
      throw new Error('storage full');
    };
  expect(() => core.logCrash(new Error('again'))).not.toThrow();
});
