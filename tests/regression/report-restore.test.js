import { afterEach, expect, test, vi } from 'vitest';
import { gate } from '../replacement/panel/safety-04-helpers.js';
import { closePanels, flush, quotePanel } from '../replacement/panel/safety-09-helpers.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await closePanels();
});

test('a same-intake restart drains pending report deletion before restoring a rater tab', async () => {
  const { core, state, usageLog } = await quotePanel();
  const key = '7|Earlier';
  await core.store.set('reports:7', {
    scope: usageLog.currentSession()?.intakeId,
    entries: [{ key, page: 'Earlier', frames: [{ fields: 1, filled: [{ key: 'old' }] }] }],
  });
  // Hold the reset in storage while the tab returns to the rater.
  const pending = gate();
  const keys = core.store.keys;
  vi.spyOn(core.store, 'keys').mockImplementationOnce(async () => {
    await pending.promise;
    return keys();
  });
  core.forgetKeptReports(() => true);
  const restore = core.restoreReports(7);
  await flush();
  const restoredEarly = state.givenEarlier.has(7);
  pending.release();
  await restore;
  await flush();
  expect(restoredEarly).toBe(false);
  expect(state.reports.has(key)).toBe(false);
  expect(state.givenEarlier.has(7)).toBe(false);
  expect(await core.store.get('reports:7')).toBeUndefined();
});

test('a read started for an earlier quote cannot restore into a new quote for the same intake', async () => {
  const { core, state, usageLog } = await quotePanel();
  const scope = usageLog.currentSession()?.intakeId;
  const key = '7|Earlier';
  const started = gate();
  const pending = gate();
  vi.spyOn(core.store, 'get').mockImplementationOnce(async () => {
    started.release();
    await pending.promise;
    return { scope, entries: [{ key, page: 'Earlier', frames: [{ fields: 1 }] }] };
  });
  const restore = core.restoreReports(7);
  await started.promise;
  state.intake = { ...state.intake };
  usageLog.startSession(scope);
  pending.release();
  await restore;
  expect(state.givenEarlier.has(7)).toBe(false);
  expect(state.reports.has(key)).toBe(false);
});
