import { afterEach, expect, test, vi } from 'vitest';
import { put } from '../replacement/panel/harness.js';
import { gate } from '../replacement/panel/safety-04-helpers.js';
import { closePanels, flush, quotePanel } from '../replacement/panel/safety-09-helpers.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await closePanels();
});

test('two Start requests own one recording, timeline and heartbeat', async () => {
  const { devRecording, state } = await quotePanel();
  const { RecordingStore } = await import('../../sidepanel/recording.js');
  const started = vi.spyOn(RecordingStore, 'start');
  await Promise.all([devRecording.startRecording(), devRecording.startRecording()]);
  expect(started).toHaveBeenCalledOnce();
  expect(state.recording?.tabId).toBe(7);
});

test('clearing the intake while stopping a previous trace leaves no new recording', async () => {
  const { devRecording, state, chrome } = await quotePanel();
  const pending = gate();
  chrome.answer.tabMessage = () => pending.promise;
  const opening = devRecording.startRecording();
  put(state, { intake: null });
  pending.release();
  await opening;
  expect(state.recording).toBeNull();
});

test.each(['tab', 'intake', 'closing'])('a change to %s during storage setup abandons the empty recording', async (change) => {
  const { devRecording, state } = await quotePanel();
  const { RecordingStore } = await import('../../sidepanel/recording.js');
  const pending = gate();
  const discard = vi.spyOn(RecordingStore.prototype, 'discard');
  const start = vi.spyOn(RecordingStore, 'start').mockImplementationOnce(async (manifest) => {
    await pending.promise;
    return new RecordingStore(manifest, null);
  });
  const opening = devRecording.startRecording();
  await flush();
  expect(start).toHaveBeenCalledOnce();
  if (change === 'tab') put(state, { tab: { ...state.tab, id: 11 } });
  if (change === 'intake') put(state, { intake: { ...state.intake } });
  if (change === 'closing') put(state, { closing: true });
  pending.release();
  await opening;
  expect(state.recording).toBeNull();
  expect(discard).toHaveBeenCalledOnce();
});
