// Replaces test/panel/state-store.test.jsx tests at lines 41: the real core hears `filling` through
// the store, and each of the panel's ways to put something in says what it is, run for real.
import { afterEach, expect, test } from 'vitest';
import { progressive } from '../../../src/carriers/progressive.js';
import { put } from '../panel/harness.js';
import { CHOICE, answeredBefore, choiceKit } from './ai-helpers.js';
import { closePanels, filledFrame, quotePanel } from './panel-helpers.js';

afterEach(closePanels);

/** A developer recording under way on the quote's tab, keeping what it is told. */
function recordingOn(/** @type {object} */ state) {
  const added = /** @type {Record<string, unknown>[]} */ ([]);
  const rec = {
    tabId: 7,
    fills: /** @type {{ start: number, end: number | null, what: string }[]} */ ([]),
    redact: (/** @type {string} */ x) => x,
    store: {
      add: (/** @type {Record<string, unknown>[]} */ events) => {
        added.push(...events);
      },
    },
  };
  put(state, { recording: rec });
  return { rec, added, fills: () => added.filter((e) => e.kind === 'fill') };
}

// Review of PR #282: a fill starting and ending reaches the developer recording (its fills and its
// store), now that core.js hears `state.filling` through the store, not through a setter on `state`.
test('a fill starting and ending is noted in the recording (part 1)', async () => {
  const { state } = await quotePanel({ carrier: progressive });
  const { rec, added } = recordingOn(state);
  state.filling = true;
  state.filling = true;
  state.filling = false;
  expect(rec.fills).toHaveLength(1);
  expect(rec.fills[0].end).toBeGreaterThanOrEqual(rec.fills[0].start);
  expect(added.map((e) => [e.kind, e.on])).toEqual([
    ['fill', true],
    ['fill', false],
  ]);
  // What went in (audit 2026-11-07, FLOW-15): the agent's pick from a row and an AI answer say so,
  // the end as its start, whatever the kind is set to meanwhile; none said is a fill.
  const kinds = /** @type {const} */ (['pick', 'ai', null]);
  for (const kind of kinds) {
    state.fillingKind = kind;
    state.filling = true;
    state.fillingKind = 'fill';
    state.filling = false;
  }
  expect(added.slice(2).map((e) => [e.on, e.what])).toEqual([
    [true, 'pick'],
    [false, 'pick'],
    [true, 'ai'],
    [false, 'ai'],
    [true, 'fill'],
    [false, 'fill'],
  ]);
  expect(rec.fills.slice(1).map((f) => f.what)).toEqual(['pick', 'ai', 'fill']);
});

// Each of the panel's ways to put something in says what before it sets `filling`: the kind left by
// the one before never names the next.
test('a fill starting and ending is noted in the recording (part 2)', async () => {
  const panel = await quotePanel({ carrier: progressive, switches: { autoFollowUps: true } });
  const { state, page, pass, finish, fill, coordinator } = panel;
  const { now, kit } = choiceKit();
  Object.assign(page.kit, kit, {
    fill: () => filledFrame({ filled: [{ ...CHOICE, shown: 'No', stepId: 1 }] }),
  });
  const { fills, rec } = recordingOn(state);
  const whats = () => fills().map((e) => [e.on, e.what]);

  // Fill this page.
  state.fillingKind = 'pick';
  await finish(fill.fillPage());
  await pass();
  expect(whats()).toEqual([
    [true, 'fill'],
    [false, 'fill'],
  ]);

  // An automatic follow-up.
  state.fillingKind = 'pick';
  coordinator.scheduleAutoFill('AddVehicle');
  await pass(700);
  await finish(pass(2000));
  expect(whats().slice(2)).toEqual([
    [true, 'fill'],
    [false, 'fill'],
  ]);

  // An AI answer put in.
  now.current = '';
  const { assist, pick } = await answeredBefore(panel);
  state.fillingKind = 'fill';
  await assist();
  expect(pick.done).toBe('auto');
  expect(whats().slice(4)).toEqual([
    [true, 'ai'],
    [false, 'ai'],
  ]);

  // The agent's pick from a row of the report.
  const row = state.reportFor.list.find((/** @type {{ type: string }} */ r) => r.type === 'need');
  now.current = '';
  state.fillingKind = 'fill';
  await finish(
    fill.rowActs.pickRow(row, 'Yes', { tabId: 7, page: 'AddVehicle', carrier: progressive }),
  );
  expect(now.current).toBe('Yes');
  expect(whats().slice(6)).toEqual([
    [true, 'pick'],
    [false, 'pick'],
  ]);
  expect(rec.fills.map((f) => f.what)).toEqual(['fill', 'fill', 'ai', 'pick']);
  expect(state.filling).toBe(false);
});
