import { afterEach, expect, test, vi } from 'vitest';
import { KEPT_WORK_MS, KEPT_WORK_PREFIX } from '../../../src/kept-work.js';
import { makeChrome } from '../panel/chrome-fake.js';
import { gate } from '../panel/safety-08-helpers.js';
import { closePanels, flush, openPanel, startWorker } from './panel-helpers.js';

afterEach(closePanels);

test('Chrome starting deletes what is past its day, panel open or not', async () => {
  const { chrome, events } = await startWorker();
  const local = chrome.api.storage.local;
  const expired = KEPT_WORK_PREFIX + 'old';
  const fresh = KEPT_WORK_PREFIX + 'current';
  const now = Date.now();
  await local.set({ [expired]: { at: now - KEPT_WORK_MS }, [fresh]: { at: now }, other: 1 });
  events.onStartup.fire();
  await flush();
  expect(await local.get([expired, fresh, 'other'])).toEqual({ [fresh]: { at: now }, other: 1 });
});

test('the policy, its upload token among it, is kept from content scripts like local storage', async () => {
  const chrome = makeChrome();
  const local = vi.fn();
  const managed = vi.fn();
  Object.assign(chrome.api.storage.local, { setAccessLevel: local });
  Object.assign(chrome.api.storage.managed, { setAccessLevel: managed });
  await startWorker(chrome);
  for (const restrict of [local, managed]) {
    expect(restrict).toHaveBeenCalledExactlyOnceWith({ accessLevel: 'TRUSTED_CONTEXTS' });
  }
});

test('the panel migrates the stored data first, one copy at a time, and logs a failure without its message', async () => {
  const chrome = makeChrome();
  const { local, session } = chrome.api.storage;
  const stale = { aiKey: 'obsolete-a', jevKey: 'obsolete-b' };
  await local.set({ settings: stale });
  const writes = vi.spyOn(local, 'set');
  const reads = vi.spyOn(session, 'get');
  const logged = [];
  const { opened, core, assistant } = await openPanel({
    chrome,
    loaded(panel) {
      panel.usageLog.onLogged((events) => logged.push(...events));
    },
  });
  await opened();
  expect(writes.mock.calls[0][0]).toEqual({ settings: {}, storageVersion: 1 });
  expect(writes.mock.invocationCallOrder[0]).toBeLessThan(reads.mock.invocationCallOrder[0]);

  // Two panels arriving together. Keep the first migration's write outstanding until
  // we can verify that the second one hasn't read the version yet.
  const started = gate();
  const finish = gate();
  const requests = vi.spyOn(navigator.locks, 'request');
  await local.set({ storageVersion: 0, settings: stale });
  const readLocal = vi.spyOn(local, 'get');
  writes.mockImplementationOnce(async () => {
    started.open(undefined);
    await finish.promise;
    throw new TypeError('obsolete-a and obsolete-b');
  });
  const first = core.migrateStoredData();
  await started.promise;
  const second = core.migrateStoredData();
  await flush();
  expect(requests.mock.calls.map(([key]) => key)).toEqual([
    'rater-storage-version',
    'rater-storage-version',
  ]);
  const versionReads = () => readLocal.mock.calls.filter(([key]) => key === 'storageVersion');
  expect(versionReads()).toHaveLength(1);
  const settings = await assistant.aiSettings();
  expect(JSON.stringify(settings)).not.toMatch(/obsolete-|aiKey|jevKey/);
  finish.open(undefined);
  await Promise.all([first, second]);
  await flush();
  expect(versionReads()).toHaveLength(2);
  expect(local.data.get('settings')).toEqual({});
  const faults = logged.filter((event) => event.type === 'client_error');
  expect(faults).toHaveLength(1);
  expect(faults[0].error).toContain('stored data not migrated to version 1: TypeError');
  expect(JSON.stringify(faults)).not.toMatch(/obsolete-|aiKey|jevKey/);
});
