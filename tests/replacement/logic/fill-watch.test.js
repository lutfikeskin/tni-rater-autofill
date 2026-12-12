// Replaces test/fill-watch.test.mjs tests at lines 70: the panel's real fills heard on the port the
// worker gets, and the real worker (background.js) stopping the run, instead of the three files' text.
import { afterEach, expect, test } from 'vitest';
import { progressive } from '../../../src/carriers/progressive.js';
import { loadPanel } from '../panel/harness.js';
import {
  closePanels,
  filledFrame,
  flush,
  panelPort,
  quotePanel,
  startWorker,
} from './panel-helpers.js';

afterEach(closePanels);

test('the panel says each fill as watchFill begins it and that it ended as it stops; the worker listens (part 1)', async () => {
  const { chrome, page, finish, pass, fill, coordinator } = await quotePanel({
    carrier: progressive,
    switches: { autoFollowUps: true },
  });
  const ports = () => chrome.ports.filter((p) => p.name === 'fill-watch');
  const sent = () => ports().flatMap((p) => p.sent);
  /** What the worker had been told when the page was asked to fill, and the run the kit was given. @type {{ told: unknown[], run: unknown }[]} */
  const during = [];
  page.kit.fill = (/** @type {unknown} */ _plan, /** @type {{ run: string }} */ options) => {
    during.push({ told: sent(), run: options.run });
    return filledFrame({ filled: [{ key: 'k', label: 'Question', shown: 'No' }] });
  };
  expect(ports(), 'no fill, no port (no worker woken)').toEqual([]);

  await finish(fill.fillPage());
  await pass();
  expect(during).toHaveLength(1);
  const first = { tabId: 7, run: during[0].run, world: 'MAIN' };
  expect(progressive.world).toBe('MAIN');
  expect(first.run).toBeTruthy();
  expect(during[0].told, 'said before the page is asked').toEqual([first]);
  expect(sent(), 'ended: nothing is stopped if the panel goes now').toEqual([
    first,
    { tabId: null },
  ]);

  // An automatic follow-up is said the same, over the same port, with its own run.
  coordinator.scheduleAutoFill('AddVehicle');
  await pass(700);
  await finish(pass(2000));
  expect(during).toHaveLength(2);
  const second = { tabId: 7, run: during[1].run, world: 'MAIN' };
  expect(second.run).not.toBe(first.run);
  expect(during[1].told).toEqual([first, { tabId: null }, second]);
  expect(sent()).toEqual([first, { tabId: null }, second, { tabId: null }]);
  expect(ports()).toHaveLength(1);

  // A fill that fails has ended too.
  page.kit.fill = () => {
    throw new Error('the page broke');
  };
  await finish(fill.fillPage());
  await pass();
  expect(sent().at(-1)).toEqual({ tabId: null });
  expect(sent()).toHaveLength(6);

  // The end is what watchFill hands back, and it stops asking the page how the fill goes.
  const run = {
    run: 'run-9',
    tabId: 7,
    carrier: { ...progressive, world: undefined },
    page: 'AddVehicle',
  };
  const stop = coordinator.watchFill(run);
  expect(sent().at(-1), 'a carrier without a world of its own: the isolated one').toEqual({
    tabId: 7,
    run: 'run-9',
    world: 'ISOLATED',
  });
  stop();
  expect(sent().at(-1)).toEqual({ tabId: null });
  const asked = chrome.callsTo('scripting.executeScript').length;
  await pass(5000);
  expect(chrome.callsTo('scripting.executeScript')).toHaveLength(asked);
});

test('the panel says each fill as watchFill begins it and that it ended as it stops; the worker listens (part 2)', async () => {
  // The worker as Chrome starts it: a panel that goes while its fill runs has that run stopped.
  const { chrome, events } = await startWorker();
  const { port, say, close } = panelPort('fill-watch');
  events.onConnect.fire(port);
  say({ tabId: 7, run: 'run-1', world: 'MAIN' });
  close();
  await flush();
  const stops = chrome
    .callsTo('scripting.executeScript')
    .map(([call]) => /** @type {{ target: object, world: string, args: unknown[] }} */ (call));
  expect(stops.map(({ target, world, args }) => ({ target, world, args }))).toEqual([
    { target: { tabId: 7, allFrames: true }, world: 'MAIN', args: ['run-1'] },
  ]);
  // One that ended first is left alone.
  const ended = panelPort('fill-watch');
  events.onConnect.fire(ended.port);
  ended.say({ tabId: 7, run: 'run-2', world: 'MAIN' });
  ended.say({ tabId: null });
  ended.close();
  await flush();
  expect(chrome.callsTo('scripting.executeScript')).toHaveLength(1);
});

test('the panel says each fill as watchFill begins it and that it ended as it stops; the worker listens (part 3)', async () => {
  // Outside the extension (the panel's preview) nothing is watched and nothing is said.
  const { coordinator } = await loadPanel({ chrome: null });
  const stop = coordinator.watchFill({ run: 'run-1', tabId: 7, carrier: progressive });
  expect(stop).toBeTypeOf('function');
  expect(stop()).toBe(undefined);
});
