import { afterEach, expect, test, vi } from 'vitest';
import { runKit } from '../../sidepanel/panel/fill/kit.js';
import { state } from '../../sidepanel/panel/core/state.js';
import { put } from '../replacement/panel/harness.js';

const never = new Promise(() => {});
const carrier = /** @type {import('../../types.js').CarrierConfig} */ ({ id: 'synthetic' });
const frame = (frameId, documentId, result) => ({ frameId, documentId, result });
const main = frame(0, 'original', 'version:build');
const read = () => true;
const fill = (plan, options) => ({ plan, options });
const execute = () => runKit(19, carrier, fill, [[], { run: 'pending' }]);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  put(state, { fillingFor: null, frameTimeouts: new Map() });
});

function install(script) {
  vi.useFakeTimers();
  vi.stubGlobal('chrome', { scripting: { executeScript: async (request) => {
    if (request.injectImmediately) return [frame(0, 'original', [false, false])];
    return script(request);
  } } });
}

function stop() {
  const active = state.fillingFor;
  put(state, { fillingFor: { ...active, stopping: true } });
  active.onStop();
}

test('a hung child-only injection keeps the ready top frame and marks partial coverage', async () => {
  install(() => [main]);
  await runKit(19, carrier, read);
  const targets = [];
  install(({ files, func, target }) => {
    if (files) return never;
    if (func !== read) return [main, frame(42, 'child', null)];
    targets.push(target);
    return [frame(0, 'original', true)];
  });
  const result = runKit(19, carrier, read);
  const check = expect(result).resolves.toMatchObject({ leftOut: true });
  await vi.advanceTimersByTimeAsync(4000);
  await check;
  expect(targets).toEqual([{ tabId: 19, frameIds: [0] }]);
  expect(state.frameTimeouts.get(19)).toContain('kit injection');
  const explicit = expect(runKit(19, carrier, read, [], [42])).rejects.toThrow('kit timeout');
  await vi.advanceTimersByTimeAsync(4000);
  await explicit;
});

test.each(['before', 'during', 'after'])('Stop %s reinjection protects a replaced document', async (when) => {
  let replaced = false;
  let injections = 0;
  let calls = 0;
  install(({ files, func }) => {
    if (files) {
      if (!replaced) return [main];
      injections++;
      if (when === 'during') stop();
      return [frame(0, 'new', true)];
    }
    if (func !== fill) return [main];
    calls++;
    if (replaced) {
      if (when === 'after') stop();
      return never;
    }
    replaced = true;
    if (when === 'before') stop();
    return [frame(0, 'new', null)];
  });
  put(state, { fillingFor: { run: 'pending', stopping: false } });
  const outcome = vi.fn();
  execute().then(() => outcome('completed'), (e) => outcome(e));
  await vi.advanceTimersByTimeAsync(2999);
  if (when === 'after') expect(outcome).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(calls).toBe(when === 'after' ? 2 : 1);
  expect(injections).toBe(when === 'before' ? 0 : 1);
  expect(outcome).toHaveBeenCalledWith(expect.objectContaining({ stopUnanswered: true }));
});

test('a follow-up cancelled during reinjection cannot retry on the new document', async () => {
  let enabled = true;
  let calls = 0;
  install(({ files, func }) => {
    if (files && calls) enabled = false;
    if (func !== fill) return [main];
    calls++;
    return [frame(0, 'new', null)];
  });
  put(state, { fillingFor: { run: 'pending', stopping: false, canDispatch: () => enabled } });
  await expect(execute()).rejects.toMatchObject({ kitCancelled: true });
  expect(calls).toBe(1);
});
