import { afterEach, expect, test, vi } from 'vitest';
import { makeChrome } from '../replacement/panel/chrome-fake.js';
import { loadPanel, put } from '../replacement/panel/harness.js';
import { mountReportBox } from '../replacement/panel/safety-04-helpers.js';
import { fakePage } from '../replacement/panel/safety-09-helpers.js';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function popup() {
  const chrome = makeChrome();
  const { core: { state }, window: panel } = await loadPanel({ chrome, search: '?window=popup' });
  await mountReportBox();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const stop = vi.fn(() => true);
  fakePage(chrome, () => [{ frameId: 0, kit: { stop } }]);
  put(state, { browserWindow: 1 });
  const closed = () => chrome.callsTo('windows.remove').length;
  const publishRun = () => put(state, {
    fillingFor: { tabId: 4, run: 'late', carrier: { id: 'synthetic' }, stopping: false },
  });
  const finish = () => put(state, { filling: false, fillingFor: null });
  return { chrome, state, panel, stop, closed, publishRun, finish };
}

test('handoff stops a fill whose run ID appears during the wait', async () => {
  const t = await popup();
  t.state.filling = true;
  t.panel.onPanelMessage({ ra: 'panel', event: 'opened', id: 'newer', at: Date.now() + 1, popped: false });
  await vi.advanceTimersByTimeAsync(150);
  t.publishRun();
  await vi.advanceTimersByTimeAsync(300);
  expect(t.stop).toHaveBeenCalledExactlyOnceWith('late');
  expect(t.closed()).toBe(0);
  t.finish();
  await vi.advanceTimersByTimeAsync(100);
  expect(t.closed()).toBe(1);
});

test('Dock fallback stops and waits for a fill that started after the click', async () => {
  const t = await popup();
  t.panel.dock();
  await vi.advanceTimersByTimeAsync(4900);
  t.state.filling = true;
  t.publishRun();
  await vi.advanceTimersByTimeAsync(200);
  expect(t.closed()).toBe(0);
  expect(t.stop).toHaveBeenCalledExactlyOnceWith('late');
  expect(t.state.closing).toBe(true);
  t.finish();
  await vi.advanceTimersByTimeAsync(100);
  expect(t.closed()).toBe(1);
});

test('a run published while the handoff message is in flight is stopped before close', async () => {
  const t = await popup();
  t.chrome.answer.runtimeMessage = () => {
    t.state.filling = true;
    t.publishRun();
  };
  t.panel.onPanelMessage({ ra: 'panel', event: 'opened', id: 'newer', at: Date.now() + 1, popped: false });
  await vi.advanceTimersByTimeAsync(100);
  expect(t.stop).toHaveBeenCalledExactlyOnceWith('late');
  expect(t.closed()).toBe(0);
  t.finish();
  await vi.advanceTimersByTimeAsync(100);
  expect(t.closed()).toBe(1);
});
