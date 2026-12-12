// Exercise the private applyAi operation through the same automatic and agent-accepted
// paths as the panel. A transport failure happens only after the answer reaches the page.
import { afterEach, expect, test } from 'vitest';
import { progressive } from '../../../src/carriers/progressive.js';
import { answeredBefore, choiceKit } from './ai-helpers.js';
import { closePanels, flush, quotePanel, TransportError } from './panel-helpers.js';

afterEach(closePanels);

/** @param {'end' | 'snapshot'} failure */
async function dispatch(failure, auto = true) {
  const { now, kit } = choiceKit();
  let interrupted = false;
  function interrupt() {
    interrupted = true;
    throw new TransportError('frame disappeared after dispatch');
  }
  const panel = await quotePanel({
    carrier: progressive,
    kit: {
      ...kit,
      answerEdits(/** @type {string} */ operation) {
        if (!interrupted && failure === 'end' && operation === 'end' && now.current) interrupt();
        return [];
      },
      decisionSnapshot() {
        if (!interrupted && failure === 'snapshot' && now.current) interrupt();
        return kit.decisionSnapshot();
      },
    },
  });
  const { assist, pick, frames } = await answeredBefore(panel, {}, { auto });
  const { state, core, logged } = panel;
  const card = () =>
    state.reportFor.list.find((/** @type {{type:string}} */ row) => row.type === 'need').aiCard;
  await assist();
  if (!auto) {
    expect(card().kind).toBe('suggest');
    await panel.finish(card().use());
  }
  expect(now.current).toBe('No');
  expect(interrupted).toBe(true);
  expect(state.filling).toBe(false);
  expect(pick.done).toBe('auto');
  expect(pick.error).toBe(
    'the answer was sent but could not be confirmed; review the page before continuing',
  );
  expect(Boolean(pick.rejected)).toBe(false);
  expect(pick.unconfirmed).toBe(true);
  expect(core.aiDecisionBlocks(pick)).toBe(true);
  function checkCard() {
    expect(card()).toMatchObject({ kind: 'unconfirmed', choice: 'No' });
    expect(card().text).toMatch(/could not be confirmed/);
    expect(card().confirm).toBeTypeOf('function');
    expect(card().reject).toBeTypeOf('function');
  }
  checkCard();
  const decisions = () =>
    logged.filter((event) => event.type === 'ai_decision').map((event) => event.decision);
  return { panel, now, pick, frames, card, checkCard, assist, decisions };
}

const scenarios = /** @type {const} */ ([
  ['end', true],
  ['snapshot', true],
  ['snapshot', false],
]);

for (const [failure, auto] of scenarios) {
  test(`applyAi keeps Continue blocked through reload after ${failure} fails (auto=${auto})`, async () => {
    const { panel, now, frames, card, checkCard, assist } = await dispatch(failure, auto);
    const { state, core, chrome } = panel;
    const stored = chrome.api.storage.local.data.get('aiPendingDecisions');
    expect(stored).toHaveLength(1);
    expect(stored).toEqual([
      expect.objectContaining({ done: 'auto', unconfirmed: true, rejected: false }),
    ]);
    expect(stored).not.toHaveProperty('0.record');
    state.aiCache.clear();
    await core.restoreAiPending();
    const [restored] = state.aiCache.values();
    expect(restored).toMatchObject({
      done: 'auto',
      unconfirmed: true,
      rejected: false,
      restored: true,
    });
    expect(restored.error).toMatch(/could not be confirmed/);
    expect(core.aiDecisionBlocks(restored)).toBe(true);
    panel.fill.renderReport(frames, {
      tabId: 7,
      page: 'AddVehicle',
      carrier: progressive,
      plan: [],
    });
    await assist();
    checkCard();
    now.current = '';
    await card().confirm();
    expect(core.aiDecisionBlocks(restored)).toBe(true);
    expect(card().kind).toBe('unconfirmed');
    expect(card().text).toMatch(/changed|review/i);
    now.current = 'No';
    await card().confirm();
    expect(restored).toMatchObject({ confirmed: true, unconfirmed: false, error: null });
    expect(core.aiDecisionBlocks(restored)).toBe(false);
    expect(card().kind).toBe('done');
  });
}

test('Reject on an unconfirmed post-dispatch card marks the field needs and keeps Continue blocked', async () => {
  const { card, pick, panel } = await dispatch('end');
  await card().reject();
  expect(pick).toMatchObject({ rejected: true, unconfirmed: false });
  expect(panel.core.aiDecisionBlocks(pick)).toBe(true);
  const marks = panel.asked.filter((call) => call.name === 'markKey' && call.args[2] === 'needs');
  expect(marks).toHaveLength(1);
  expect(card().kind).toBe('rejected');
  expect(card().confirm).toBeTypeOf('function');
});

test('Confirm on an unconfirmed pick logs approved; on a rejected one, rejected_confirmed', async () => {
  const confirmed = await dispatch('snapshot');
  await confirmed.card().confirm();
  await flush();
  expect(confirmed.pick.confirmed).toBe(true);
  expect(confirmed.decisions()).toEqual(['auto', 'approved']);
  await closePanels();
  const rejected = await dispatch('end');
  await rejected.card().reject();
  await rejected.card().confirm();
  await flush();
  expect(rejected.decisions()).toEqual(['rejected', 'rejected_confirmed']);
});
