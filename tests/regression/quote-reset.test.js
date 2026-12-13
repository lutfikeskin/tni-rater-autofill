import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import { sha256Hex } from '../../src/usage.js';
import { put } from '../replacement/panel/harness.js';
import { browserBoundaries, pdfFile } from '../replacement/panel/safety-08-helpers.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('standalone New quote reloads the retained PDF and preserves agent work', async () => {
  vi.resetModules();
  await browserBoundaries();
  document.body.innerHTML = new DOMParser().parseFromString(
    readFileSync('sidepanel/sidepanel.html', 'utf8'), 'text/html',
  ).body.innerHTML;
  // The React-rendered controls needed by the panel's render and settings refresh.
  document.body.insertAdjacentHTML('beforeend',
    '<div id="past"></div><div id="report"></div><input id="agent"><input id="server-url"><input id="server-token">',
  );
  // No panel entry point or intake import to register a loader.
  const { newQuote } = await import('../../sidepanel/panel/pdf-view.js');
  const { state } = await import('../../sidepanel/panel/core/state.js');
  const usage = await import('../../sidepanel/usage-log.js');
  const file = pdfFile('personal-auto/intake-current.pdf');
  const pdfBytes = new Uint8Array(await file.arrayBuffer());
  const intakeId = await sha256Hex(pdfBytes);
  const session = usage.startSession(intakeId);
  put(state, {
    intake: { intakeId, fileName: file.name, done: [0], ntlAdded: true },
    pdfBytes,
    doneActions: new Set(['addVehicle:0']),
  });
  const before = state.intake;
  await newQuote();
  expect(state.intake).not.toBe(before);
  expect(state.intake).toMatchObject({ intakeId, fileName: file.name, done: [0], ntlAdded: false });
  expect(usage.currentSession()?.id).not.toBe(session.id);
  expect(state.doneActions.size).toBe(0);
  expect(state.resetting).toBe(false);
});

test('onQuoteReload overrides the default loader with the retained file and reset options', async () => {
  vi.resetModules();
  const { newQuote, onQuoteReload } = await import('../../sidepanel/panel/pdf-view.js');
  const { state } = await import('../../sidepanel/panel/core/state.js');
  const usage = await import('../../sidepanel/usage-log.js');
  usage.startSession('synthetic');
  const bytes = new Uint8Array([1, 2, 3]);
  put(state, {
    intake: { intakeId: 'synthetic', fileName: 'synthetic.pdf' },
    pdfBytes: bytes,
  });
  const reload = vi.fn(async (/** @type {File} */ file, /** @type {{ reset: true }} */ options) => {
    expect(state.resetting).toBe(true);
    expect(file.name).toBe('synthetic.pdf');
    expect(file.type).toBe('application/pdf');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
    expect(options).toEqual({ reset: true });
  });
  onQuoteReload(reload);
  await newQuote();
  expect(reload).toHaveBeenCalledOnce();
  expect(state.resetting).toBe(false);
});
