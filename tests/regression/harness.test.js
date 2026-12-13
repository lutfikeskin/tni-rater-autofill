// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, expect, test, vi } from 'vitest';
import { checkPopup } from '../../scripts/lib/extension-e2e/popup.mjs';

/** @import { BrowserContext, Page, Worker } from 'playwright' */

vi.mock(import('../../scripts/lib/extension-e2e/wait.mjs'), async (original) => ({
  ...(await original()),
  quiet: async () => {},
}));

afterEach(() => vi.restoreAllMocks());

test.each(['dock', 'reopen', 'success'])('popup requires the entire round trip (%s)', async (stage) => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const done = async () => {};
  const panel = { bringToFront: done, click: done, waitForEvent: done };
  const popup = {
    ...panel,
    url: () => 'chrome-extension://test/sidepanel/sidepanel.html?window=popup',
    waitForURL: done,
    waitForFunction: done,
    textContent: async () => 'report',
    setViewportSize: done,
    screenshot: done,
    locator: (/** @type {string} */ selector) => ({
      allTextContents: async () => ['Insured Info'],
      getAttribute: async () => 'before',
      first: () => ({ click: done }),
      isVisible: async () => selector === '#dock-back',
    }),
    async click() {
      if (stage === 'dock') throw new Error('dock failed');
    },
  };
  const ctx = { pages: () => [popup], waitForEvent: async () => popup };
  const quote = { bringToFront: done, evaluate: async () => ({ submitted: false, declared: false }) };
  const sw = {
    evaluate: vi.fn()
      .mockResolvedValueOnce(1)
      .mockImplementationOnce(async () => {
        if (stage === 'reopen') throw new Error('reopen failed');
      })
      .mockResolvedValueOnce(0),
  };
  const result = await checkPopup(
    /** @type {BrowserContext} */ (/** @type {unknown} */ (ctx)),
    /** @type {Page} */ (/** @type {unknown} */ (panel)),
    /** @type {Page} */ (/** @type {unknown} */ (quote)),
    /** @type {Worker} */ (/** @type {unknown} */ (sw)),
    done,
  );
  if (stage !== 'success') expect(log).toHaveBeenCalledWith('POP OUT:', stage + ' failed');
  expect(result).toBe(stage === 'success');
});

test.each(['stop', 'download'])('recording handles a rejection from %s first', (first) => {
  // A failed click leaves the download timer running. A timeout can also precede a slow click.
  // Keep a real unhandled rejection isolated from the Vitest worker.
  const script = `
    import { startFill } from './scripts/lib/extension-e2e/record.mjs';
    const done = async () => {};
    const tick = () => new Promise((resolve) => setImmediate(resolve));
    const slowClick = process.argv[1] === 'download';
    const ok = await startFill({
      evaluate: done, locator: () => ({ waitFor: done }), fill: done, press: done,
      bringToFront: done, waitForFunction: done,
      async waitForEvent(event) {
        if (!slowClick) await tick();
        throw Error(event + ' failed');
      },
      async click(selector) {
        if (selector !== '#devrec-pill-stop') return;
        if (slowClick) await tick();
        else throw Error('stop failed');
      },
    }, true);
    if (ok) process.exitCode = 2;
  `;
  const run = spawnSync(
    process.execPath,
    ['--unhandled-rejections=strict', '--input-type=module', '-e', script, first],
    { encoding: 'utf8' },
  );
  expect(run.status, run.stderr).toBe(0);
  expect(run.stdout).toContain('RECORDING: ' + first + ' failed');
});

test('the preview supports both permission listeners and manifest access checks', async () => {
  const origins = ['https://*.example.test/*'];
  const manifest = { host_permissions: origins, permissions: ['storage'] };
  const request = vi.fn();
  const frame = {
    window: { parent: { __tniPreview: { manifest } }, fetch: request },
    Request,
    URL,
    location: new URL('http://localhost/'),
    chrome: /** @type {typeof chrome | undefined} */ (undefined),
  };
  const shim = new URL('../../preview/panel-shim.js', import.meta.url);
  runInNewContext(readFileSync(shim, 'utf8'), frame);
  const { permissions } = frame.chrome;
  const refreshTab = vi.fn();
  for (const change of [permissions.onAdded, permissions.onRemoved]) {
    change.addListener(refreshTab);
    expect(change.hasListener(refreshTab)).toBe(true);
    change.removeListener(refreshTab);
    expect(change.hasListener(refreshTab)).toBe(false);
  }
  await expect(permissions.contains({ origins })).resolves.toBe(true);
  const wider = [...origins, 'https://other.test/*'];
  await expect(permissions.contains({ origins: wider })).resolves.toBe(false);
  await expect(permissions.contains({ permissions: ['storage'] })).resolves.toBe(true);
  await expect(permissions.contains({ permissions: ['tabs'] })).resolves.toBe(false);
  await expect(frame.window.fetch('https://other.test/')).rejects.toThrow(/off this computer/);
  expect(request).not.toHaveBeenCalled();
});
