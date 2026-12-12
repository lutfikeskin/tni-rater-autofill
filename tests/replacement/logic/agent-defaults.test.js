import { afterEach, expect, test, vi } from 'vitest';
import { progressive } from '../../../src/carriers/progressive.js';
import { makeChrome } from '../panel/chrome-fake.js';
import {
  closePanels as closeWindow,
  gate,
  openPanel,
  pdfFile,
} from '../panel/safety-08-helpers.js';
import { closePanels, filledFrame, intakeOf, quotePanel } from './panel-helpers.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await closePanels();
  await closeWindow();
});

test('loadFile holds defaults while loading and releases the loading hold when an awaited step after quoteStarting rejects', async () => {
  const chrome = makeChrome();
  chrome.api.storage.local.data.set('settings', { agent: 'JK' });
  const { core, usageLog, intake, pdfView } = await openPanel({ chrome });
  const defaults = await import('../../../sidepanel/panel/agent-defaults/store.js');
  const { overlayFor } = await import('../../../src/agent-defaults/index.js');
  const { state } = core;
  expect(state.defaultsOn).toBe(true);
  const acts = defaults.defaultsActs();
  await acts.create('Jordan K.');
  await acts.set('medPay', 2000);
  state.intake = intakeOf();
  usageLog.startSession('intake-before');
  defaults.refreshDefaults();
  await defaults.answerDefaults('mine');
  expect(defaults.defaultsHold()).toBe(false);

  const reached = gate();
  const blocked = gate();
  vi.spyOn(pdfView, 'keepPdf').mockImplementationOnce(async () => {
    reached.open(undefined);
    await blocked.promise;
  });
  const loading = intake.loadFile(pdfFile('sample-intake.pdf'));
  await reached.promise;
  expect(defaults.defaultsHold()).toBe(true);
  expect(overlayFor('geico')).toBeNull();
  expect(state.cards.defaults).toBeNull();
  blocked.fail(new Error('keepPdf failed'));
  await expect(loading).rejects.toThrow('keepPdf failed');
  expect(defaults.defaultsHold()).toBe(false);
  expect(state.cards.defaults).toBeNull();

  // The next file starts its session, then the session store refuses save().
  const session = chrome.api.storage.session;
  const save = session.set;
  session.set = async (items) => {
    if (Object.hasOwn(items, 'intake')) throw new Error('save failed');
    return save(items);
  };
  await expect(intake.loadFile(pdfFile('personal-auto/intake-current.pdf'))).rejects.toThrow(
    'save failed',
  );
  expect(defaults.defaultsHold()).toBe(true);
  expect(state.cards.defaults?.title).toBe("Fill this quote with Jordan K.'s defaults?");
  await defaults.answerDefaults('mine');
  expect(defaults.defaultsHold()).toBe(false);
});

test("report rows from a fill and from a follow-up both carry the agent's own default", async () => {
  const panel = await quotePanel({ carrier: progressive, switches: { autoFollowUps: true } });
  const { state, page, pass, finish, fill, coordinator } = panel;
  let round = 0;
  page.kit.fill = () => {
    round += 1;
    return filledFrame({
      filled: [
        {
          stepId: round,
          key: 'default-' + round,
          source: 'agent-default',
          label: 'Medical payments ' + round,
          shown: '$2,000',
        },
      ],
    });
  };
  const check = (/** @type {string} */ key) => {
    expect(state.filled.get(key)).toMatchObject({ own: true, standard: false });
    expect(state.reportFor.list).toContainEqual(
      expect.objectContaining({ key, kind: 'own', own: true }),
    );
  };
  await finish(fill.fillPage());
  await pass();
  check('default-1');
  coordinator.scheduleAutoFill('AddVehicle');
  await pass(700);
  await finish(pass(2000));
  expect(round).toBe(2);
  check('default-1');
  check('default-2');
});
