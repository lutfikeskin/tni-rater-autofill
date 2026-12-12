// Replaces test/update-ready.test.mjs tests at lines 62: the real worker's listeners fired, and the
// panel opened on what it kept, instead of background.js' and sidepanel.js' text.
import { afterEach, expect, test } from 'vitest';
import { makeChrome } from '../panel/chrome-fake.js';
import { closePanels, control, flush, intakeOf, openPanel, startWorker } from './panel-helpers.js';

afterEach(closePanels);

test('the worker keeps a downloaded version and drops it once one is installed (part 1)', async () => {
  const { chrome, events } = await startWorker();
  const { data } = chrome.api.storage.local;
  expect(data.has('updateReady')).toBe(false);
  events.onUpdateAvailable.fire({ version: '99.0.1' });
  await flush();
  expect(data.get('updateReady')).toBe('99.0.1');
  events.onUpdateAvailable.fire({ version: '99.0.2' });
  await flush();
  expect(data.get('updateReady'), 'the last one downloaded').toBe('99.0.2');
  events.onInstalled.fire({ reason: 'update', previousVersion: '0.9.49' });
  await flush();
  expect(data.has('updateReady'), 'installed').toBe(false);
});

test('the worker keeps a downloaded version and drops it once one is installed (part 2)', async () => {
  const said = () => (control('update-ready').textContent ?? '').replace(/\s+/g, ' ');
  // The panel opened with a version waiting says so, in its own place, with Reload now.
  const chrome = makeChrome();
  chrome.api.storage.local.data.set('updateReady', '99.0.1');
  const { opened } = await openPanel({ chrome });
  await opened();
  expect(said()).toContain('Update ready: v99.0.1');
  expect(
    [...control('update-ready').querySelectorAll('button')].map((b) => b.textContent),
  ).toContain('Reload now');
  // One that becomes ready while it is open, and one installed meanwhile.
  await chrome.api.storage.local.set({ updateReady: '99.0.2' });
  await flush();
  expect(said()).toContain('Update ready: v99.0.2');
  await chrome.api.storage.local.remove('updateReady');
  await flush();
  expect(said()).not.toContain('Update ready');
  // Reload now reloads the extension.
  await chrome.api.storage.local.set({ updateReady: '99.0.3' });
  await flush();
  const reload = [...control('update-ready').querySelectorAll('button')].find(
    (b) => b.textContent === 'Reload now',
  );
  expect(chrome.callsTo('runtime.reload')).toHaveLength(0);
  reload?.click();
  expect(chrome.callsTo('runtime.reload')).toHaveLength(1);
});

test('Reload now reloads into the new version, except while a fill runs or the AI assistant answers', async () => {
  const { chrome, state, opened } = await openPanel();
  await opened();
  const { reloadNow } = await import('../../../sidepanel/panel/update-ready.js');
  const version = '99.0.1';
  state.filling = true;
  expect(reloadNow(version)).toBe(false);
  expect(state.notes.updateReady.text).toMatch(/A fill is running/);
  state.filling = false;
  for (const pending of ['aiAsking', 'notesAsking', 'namesAsking']) {
    const work = pending === 'aiAsking' ? new Map([['sig', Promise.resolve()]]) : {};
    Object.assign(state, { [pending]: work });
    expect(reloadNow(version), pending).toBe(false);
    expect(state.notes.updateReady.text).toMatch(/AI assistant is still answering/);
    Object.assign(state, { [pending]: pending === 'aiAsking' ? new Map() : null });
  }
  expect(chrome.callsTo('runtime.reload')).toHaveLength(0);
  expect(reloadNow(version)).toBe(true);
  expect(chrome.callsTo('runtime.reload')).toHaveLength(1);
});

test('the card says what a reload costs when a client is loaded', async () => {
  const { state, opened } = await openPanel();
  await opened();
  const { updateCard } = await import('../../../sidepanel/panel/update-ready.js');
  expect(updateCard('99.0.1').text).toMatch(/^Reload now to use it/);
  state.intake = intakeOf();
  expect(updateCard('99.0.1').text).toContain(
    'clears this client from it. Drop the same PDF again after: your corrections and checks come back',
  );
  expect(updateCard('99.0.1', 'held').text).toBe('held');
});

test('the card shows only a version newer than the one running', async () => {
  const chrome = makeChrome();
  const manifest = chrome.api.runtime.getManifest();
  chrome.api.runtime.getManifest = () => ({ ...manifest, version: '0.9.33' });
  const { state, opened } = await openPanel({ chrome });
  await opened();
  for (const old of ['0.9.33', '0.9.2', undefined, 7]) {
    await chrome.api.storage.local.set({ updateReady: '0.9.34' });
    expect(state.notes.updateReady.title).toContain('0.9.34');
    await chrome.api.storage.local.set({ updateReady: old });
    expect(state.notes.updateReady, String(old)).toBeNull();
  }
});

test('a new install starts from its own version; an update with none said yet from the version it updated from', async () => {
  const chrome = makeChrome();
  const manifest = chrome.api.runtime.getManifest();
  chrome.api.runtime.getManifest = () => ({ ...manifest, version: '0.9.40' });
  const { events } = await startWorker(chrome);
  const { data } = chrome.api.storage.local;
  /** @param {{ reason: string, previousVersion?: string }} details @param {string} [seen] */
  async function installed(details, seen) {
    data.delete('whatsNewSeen');
    if (seen) data.set('whatsNewSeen', seen);
    events.onInstalled.fire(details);
    await flush();
    return data.get('whatsNewSeen');
  }
  expect(await installed({ reason: 'install' })).toBe('0.9.40');
  expect(await installed({ reason: 'update', previousVersion: '0.9.31' })).toBe('0.9.31');
  expect(await installed({ reason: 'update', previousVersion: '0.9.38' }, '0.9.35')).toBe('0.9.35');
  expect(await installed({ reason: 'chrome_update' })).toBeUndefined();
});
