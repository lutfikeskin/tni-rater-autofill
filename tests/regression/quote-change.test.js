import { afterEach, expect, test, vi } from 'vitest';
import { sha256Hex } from '../../src/usage.js';
import { gate } from '../replacement/panel/safety-04-helpers.js';
import { browserBoundaries, pdfFile, runClock } from '../replacement/panel/safety-08-helpers.js';
import { closePanels, flush, quotePanel } from '../replacement/panel/safety-09-helpers.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await closePanels();
});

/** @param {boolean} [held] */
async function clearingMarks(held = false) {
  const marks = gate();
  const clear = vi.fn(() => marks.promise);
  const t = await quotePanel({ kit: { clear } });
  await browserBoundaries();
  const file = pdfFile('personal-auto/intake-current.pdf');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const scope = await sha256Hex(bytes);
  t.usageLog.startSession(scope);
  Object.assign(t.state.intake, { intakeId: scope, fileName: file.name, ntlAdded: true });
  await t.pdfView.keepPdf(bytes);
  t.state.doneActions.add('addVehicle:0');
  if (held) {
    await t.core.holdFills(scope);
    t.state.newQuoteFailed = true;
  }
  const restarting = t.pdfView.newQuote();
  await flush();
  expect(clear).toHaveBeenCalledOnce();
  expect(t.state.resetting).toBe(true);
  return { ...t, scope, marks, restarting };
}

test('Clear during New quote cannot resurrect the previous client', async () => {
  const t = await clearingMarks();
  await t.pdfView.clearClient();
  t.marks.release();
  await t.restarting;
  expect(t.state.intake).toBeNull();
  expect(t.state.pdfBytes).toBeNull();
  expect(t.usageLog.currentSession()).toBeNull();
  expect(await t.core.fillsHeld(t.scope)).toBe(false);
  expect(t.state.resetting).toBe(false);
});

test('Change file during New quote retains the replacement and its work', async () => {
  const t = await clearingMarks();
  await t.intake.loadFile(pdfFile('personal-auto/intake-first.pdf'));
  const replacement = t.state.intake;
  const session = t.usageLog.currentSession();
  expect(session?.intakeId).not.toBe(t.scope);
  t.state.doneActions.add('addVehicle:1');
  replacement.ntlAdded = true;
  t.marks.release();
  await t.restarting;
  expect(t.state.intake).toBe(replacement);
  expect(t.usageLog.currentSession()).toBe(session);
  expect(t.state.doneActions.has('addVehicle:1')).toBe(true);
  expect(replacement.ntlAdded).toBe(true);
  expect(t.state.resetting).toBe(false);
});

test('a carrier that never clears its marks cannot hold the reset indefinitely', async () => {
  const t = await clearingMarks();
  const previous = t.state.intake;
  await runClock(t.restarting, 6000);
  expect(t.state.intake).not.toBe(previous);
  expect(t.state.intake.intakeId).toBe(t.scope);
  expect(t.state.doneActions.size).toBe(0);
  expect(t.state.resetting).toBe(false);
  expect(await t.core.fillsHeld(t.scope)).toBe(false);
});

test('a cancelled retry leaves an earlier failed reset held for that intake', async () => {
  const t = await clearingMarks(true);
  await t.pdfView.clearClient();
  t.marks.release();
  await t.restarting;
  expect(await t.core.fillsHeld(t.scope)).toBe(true);
  expect(t.state.resetDepth).toBe(0);
});

test('Clear can supersede a pending PDF read and its late bytes stay forgotten', async () => {
  const t = await quotePanel();
  const read = gate();
  t.state.intake.pdfKept = true;
  vi.spyOn(t.core.store, 'get').mockImplementationOnce(async () => {
    await read.promise;
    return btoa('synthetic');
  });
  const restarting = t.pdfView.newQuote();
  const clearing = t.pdfView.clearClient();
  await flush();
  const cleared = t.state.intake === null;
  read.release();
  await Promise.all([restarting, clearing]);
  expect(cleared).toBe(true);
  expect(t.state.pdfBytes).toBeNull();
  expect(t.state.resetDepth).toBe(0);
});

test('Clear waits for an already committed reload to finish its session writes', async () => {
  const t = await clearingMarks();
  const writing = gate();
  const allowWrite = gate();
  const { store } = t.core;
  const set = store.set;
  vi.spyOn(store, 'set').mockImplementation(async (key, value) => {
    if (key === 'intake') {
      writing.release();
      await allowWrite.promise;
    }
    return set(key, value);
  });
  t.marks.release();
  await writing.promise;
  const clearing = t.pdfView.clearClient();
  await flush();
  const stillLoaded = !!t.state.intake;
  allowWrite.release();
  await Promise.all([t.restarting, clearing]);
  expect(stillLoaded).toBe(true);
  expect(t.state.intake).toBeNull();
  expect(t.state.resetDepth).toBe(0);
  expect(await store.get('intake')).toBeUndefined();
  expect(await store.get('session')).toBeUndefined();
  expect(await store.get('intakePdf')).toBeUndefined();
});

test('delayed mark cleanup cannot clear the new intake', async () => {
  const clearing = gate();
  const clear = vi.fn(() => 1);
  const t = await quotePanel({ kit: { clear } });
  await browserBoundaries();
  const file = pdfFile('personal-auto/intake-current.pdf');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const scope = await sha256Hex(bytes);
  t.usageLog.startSession(scope);
  Object.assign(t.state.intake, { intakeId: scope, fileName: file.name, ntlAdded: true });
  await t.pdfView.keepPdf(bytes);
  const original = t.chrome.answer.executeScript;
  let waiting = false;
  t.chrome.answer.executeScript = async request => {
    if (!waiting && 'injectImmediately' in request && request.injectImmediately) { waiting = true; await clearing.promise; }
    return original(request);
  };
  const restart = t.pdfView.newQuote();
  await flush();
  expect(waiting).toBe(true);
  await t.intake.loadFile(pdfFile('personal-auto/intake-first.pdf'));
  const name = t.state.intake.fileName;
  expect(t.state.resetting).toBe(false);
  expect(name).not.toBe(file.name);
  clearing.release();
  await restart;
  await flush(50);
  expect(clear).not.toHaveBeenCalled();
});
