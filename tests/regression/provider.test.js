// @vitest-environment node
import { getEventListeners } from 'node:events';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DECISIONS_TIMEOUT_MS } from '../../server/service/requests.mjs';
import { AssistError, LEAVE } from '../../src/ai/common.js';
import {
  callDecisions,
  DECISIONS_MODEL,
  suggestWithDecisions,
  TIMEOUT_MS,
} from '../../src/ai/decisions.js';
import { buildRequest, callModel, OLD_SERVER_CHARS, OldServerLimit } from '../../src/ai/luna.js';
import { postWithRetry, unreachable } from '../../src/ai/provider-http.js';
/** @import { ChoiceAnswer, DecisionsRequestBody, DecisionsResponseJson } from '../../src/ai/decisions/policy.js' */

const field = { id: 'f1', label: 'Test choice', options: ['A', 'B'], controlKind: 'radio' };
const lunaProxy = { url: 'https://proxy.invalid/v1/luna' };
const lunaContext = { carrier: 'progressive', record: {} };
const proxy = { url: 'https://proxy.invalid/v1/decisions' };
/** @type {DecisionsRequestBody} */
const body = {
  model: DECISIONS_MODEL,
  input: '{}',
  questions: [{ type: 'predicate', name: 'flag', instructions: 'Is the test flag set?' }],
};

describe('provider deadline', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test('Decisions receives a proxy 504 after the server deadline, including transit time', async () => {
    const result = callDecisions({
      proxy,
      body,
      fetchImpl: async (_url, init) => {
        await new Promise((resolve) => setTimeout(resolve, DECISIONS_TIMEOUT_MS + 500));
        init.signal.throwIfAborted();
        return new Response('synthetic detail', { status: 504 });
      },
    }).catch((error) => error);
    await vi.advanceTimersByTimeAsync(DECISIONS_TIMEOUT_MS + 500);
    expect(await result).toMatchObject({
      status: 504,
      message: 'The AI assistant took too long. Nothing was applied.',
    });
    expect(TIMEOUT_MS).toBeGreaterThanOrEqual(DECISIONS_TIMEOUT_MS + 5000);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('the call deadline interrupts a five-second retry and clears its timer', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(null, { status: 429, headers: { 'retry-after': '5' } }),
    );
    const failed = vi.fn();
    const request = callDecisions({ proxy, body, fetchImpl, timeoutMs: 50 }).catch(failed);
    await vi.advanceTimersByTimeAsync(49);
    expect(failed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(failed).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'The AI assistant took too long. Nothing was applied.' }),
    );
    await request;
    expect(vi.getTimerCount()).toBe(0);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('Luna cancels its retry timer on timeout even above the old proxy size limit', async () => {
    const wide = { ...field, label: '€'.repeat(OLD_SERVER_CHARS) };
    const large = buildRequest([wide], lunaContext);
    const bytes = new TextEncoder().encode(JSON.stringify(large)).length;
    expect(bytes).toBeGreaterThan(2 * OLD_SERVER_CHARS);
    const fetchImpl = vi.fn(
      async () => new Response(null, { status: 503, headers: { 'retry-after': '5' } }),
    );
    const failed = vi.fn();
    const request = callModel({
      proxy: lunaProxy,
      body: large,
      fetchImpl,
      timeoutMs: 50,
    }).catch(failed);
    await vi.advanceTimersByTimeAsync(50);
    expect(failed).toHaveBeenCalledOnce();
    const [failure] = failed.mock.calls[0];
    expect(failure).toBeInstanceOf(AssistError);
    expect(failure).not.toBeInstanceOf(OldServerLimit);
    expect(failure.message).toBe('The AI assistant took too long. Nothing was applied.');
    expect(vi.getTimerCount()).toBe(0);
    await request;
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  test('Luna preserves injected sleep and backs off for blank Retry-After headers', async () => {
    const fetchImpl = vi
      .fn(async () => Response.json({ status: 'completed' }))
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'retry-after': '' } }))
      .mockResolvedValueOnce(new Response(null, { status: 502, headers: { 'retry-after': ' ' } }));
    const sleep = vi.fn(async () => {});
    const request = callModel({
      proxy: lunaProxy,
      body: buildRequest([field], lunaContext),
      fetchImpl,
      sleep,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(sleep.mock.calls).toEqual([[500], [1000]]);
    expect((await request).status).toBe('completed');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('an injected sleep cannot hold a retry past abort', async () => {
    const abort = new AbortController();
    const fetchImpl = vi.fn(async () => new Response(null, { status: 503 }));
    const sleep = vi.fn(async (/** @type {number} */ ms) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      throw new Error('late sleep rejection');
    });
    const failed = vi.fn();
    const request = postWithRetry(proxy, '{}', abort.signal, fetchImpl, sleep).catch(failed);
    await vi.advanceTimersByTimeAsync(0);
    expect(sleep).toHaveBeenCalledOnce();
    abort.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(failed).toHaveBeenCalledOnce();
    expect(getEventListeners(abort.signal, 'abort')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(500);
    await request;
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test.each(['Luna', 'Decisions'])(
    '%s clears its deadline and masks serialization errors before dispatch',
    async (provider) => {
      const fetchImpl = vi.fn();
      const broken = {
        toJSON() {
          throw new TypeError('synthetic detail');
        },
      };
      const request =
        provider === 'Luna'
          ? callModel({
              proxy: lunaProxy,
              body: { ...buildRequest([field], lunaContext), ...broken },
              fetchImpl,
            })
          : callDecisions({ proxy, body: { ...body, ...broken }, fetchImpl });
      const failure = await request.catch((error) => error);
      expect(vi.getTimerCount()).toBe(0);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(failure).toBeInstanceOf(AssistError);
      expect(failure).not.toBeInstanceOf(OldServerLimit);
      expect(failure.message).toBe(unreachable);
    },
  );
});

test('blank Retry-After uses increasing backoff while an explicit zero keeps the floor', async () => {
  for (const header of ['', '  ', '0']) {
    const { signal } = new AbortController();
    const fetchImpl = vi.fn(
      async () => new Response(null, { status: 503, headers: { 'retry-after': header } }),
    );
    const sleep = vi.fn(async () => {});
    const response = await postWithRetry(proxy, '{}', signal, fetchImpl, sleep);
    expect(response.status).toBe(503);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);
    expect(sleep.mock.calls).toEqual(header === '0' ? [[250], [250]] : [[500], [1000]]);
  }
});

/**
 * @param {ChoiceAnswer['probabilities']} probabilities
 * @param {string} [id]
 * @param {string} [choice]
 * @returns {DecisionsResponseJson}
 */
function answer(probabilities, id = 'f1', choice = 'o1') {
  return {
    model: DECISIONS_MODEL,
    answers: [
      { type: 'predicate', name: `${id}__sufficient`, probability: 0.98 },
      { type: 'choice', name: `${id}__pick`, choice, confidence: 0.91, probabilities },
      { type: 'choice', name: `${id}__basis`, choice: 'intake_fact', confidence: 0.92 },
      { type: 'predicate', name: `${id}__conflict`, probability: 0.03 },
      { type: 'choice', name: `${id}__rule`, choice: 'none', confidence: 0.94 },
    ],
  };
}

test.each([
  { value: 0.95, leave: false },
  { value: 0.2, leave: true },
  { value: 0, leave: true },
  { value: null, leave: false },
])('capture keeps pick probability ($value) separate from confidence', async ({ value, leave }) => {
  const capture = vi.fn();
  const probabilities = value === null
    ? undefined
    : [
        { value: 'o0', probability: 1 - value },
        { value: 'o1', probability: value },
        { value: LEAVE, probability: 0 },
      ];
  const { suggestions } = await suggestWithDecisions(
    [field],
    { carrier: 'progressive' },
    {},
    { call: async () => answer(probabilities), capture },
  );
  expect(suggestions[0]).toMatchObject({ probability: value, leave });
  expect(capture.mock.calls[0][0].answer.decisions.f1).toEqual({
    option: 'o1',
    probability: value,
    confidence: 0.91,
    sufficient: 0.98,
    conflict: 0.03,
    basis: 'intake_fact',
    ruleIds: [],
  });
});

test('out-of-order answers keep leave and unmatched probabilities on their own fields', async () => {
  const capture = vi.fn();
  const json = answer([{ value: 'o0', probability: 1 }]);
  const skipped = answer([{ value: LEAVE, probability: 0.87 }], 'f2', LEAVE);
  json.answers.unshift(...skipped.answers);
  await suggestWithDecisions(
    [field, { ...field, id: 'f2' }],
    { carrier: 'progressive' },
    {},
    { call: async () => json, capture },
  );
  expect(capture.mock.calls[0][0].answer.decisions).toMatchObject({
    f1: { option: 'o1', probability: null },
    f2: { option: LEAVE, probability: 0.87 },
  });
});

test('an invalid choice probability still fails validation and is not recorded', async () => {
  const capture = vi.fn();
  const call = async () => answer([{ value: 'o1', probability: 2 }]);
  await expect(
    suggestWithDecisions([field], { carrier: 'progressive' }, {}, { call, capture }),
  ).rejects.toThrow(AssistError);
  expect(capture.mock.calls[0][0].answer.decisions.f1.probability).toBeNull();
});
