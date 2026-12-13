import { AssistError } from './common.js';

const busy = 'The AI assistant is busy or rate-limited. Try again shortly.';
const timeout = 'The AI assistant took too long. Nothing was applied.';
export const unreachable =
  'Cannot reach the AI assistant or read its response. Nothing was applied.';
export const rejectedContext =
  'The AI assistant could not review this page context. Answer it manually.';

/** @param {string} url @param {string} apiKey @param {{url:string, token?:string} | null} proxy */
export function destination(url, apiKey, proxy) {
  if (apiKey) return { url, token: apiKey };
  if (proxy?.url) return proxy;
  throw new AssistError(
    'The AI assistant needs an OpenAI API key. Add it in Settings, under AI assistant.',
  );
}

/**
 * Cancel the built-in timer on abort. An injected sleep may not support cancellation,
 * so stop waiting for it and handle its eventual resolution or rejection.
 * @param {number} ms
 * @param {AbortSignal} signal
 * @param {(ms: number) => Promise<void>} [sleep]
 * @returns {Promise<void>}
 */
async function waitForRetry(ms, signal, sleep) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  /** @type {() => void} */
  let onAbort;
  try {
    await new Promise((resolve, reject) => {
      onAbort = () => reject(networkFailure(signal));
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
      if (sleep) sleep(ms).then(resolve, reject);
      else timer = setTimeout(resolve, ms);
    });
  } finally {
    signal.removeEventListener('abort', onAbort);
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * A provider call shares a single deadline across the initial request and both retries.
 * @param {{url:string,token?:string}} via
 * @param {string} wire
 * @param {AbortSignal} signal
 * @param {typeof fetch} fetchImpl
 * @param {(ms: number) => Promise<void>} [sleep]
 */
export async function postWithRetry(via, wire, signal, fetchImpl, sleep) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal.aborted) throw networkFailure(signal);
    const res = await fetchImpl(via.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(via.token ? { authorization: `Bearer ${via.token}` } : {}),
      },
      body: wire,
      signal,
    });
    if (attempt === 2 || ![429, 500, 502, 503].includes(res.status)) return res;
    const header = res.headers?.get('retry-after');
    const seconds = header?.trim() ? Number(header) : NaN;
    const delay = Number.isFinite(seconds) ? seconds * 1000 : 500 * 2 ** attempt;
    if (delay > 5000) throw new AssistError(busy);
    await waitForRetry(Math.max(250, delay), signal, sleep);
  }
  throw new AssistError(busy);
}

// Never display an error body. It can echo the intake, a key or a proxy token.
// Both APIs use the same statuses but some messages differ in the released UI.
/** @param {number} status @param {boolean} direct @param {'decisions'|'responses'} api */
export function failureMessage(status, direct, api) {
  const decisions = api === 'decisions';
  const fallback = `The AI assistant returned HTTP ${status}. Try again shortly.`;
  if (status === 400) return rejectedContext;
  if (status === 429) return 'The AI assistant is rate-limited. Try again shortly.';
  if (direct) {
    if (status === 401)
      return 'The OpenAI API key was refused. Check it in Settings, under AI assistant.';
    if (status === 403)
      return decisions
        ? 'This OpenAI API key cannot use the AI assistant.'
        : 'This OpenAI key cannot use the AI assistant.';
    if (status === 404)
      return decisions
        ? "The AI assistant's model is unavailable for this API project."
        : "The AI assistant's model is unavailable for this OpenAI project.";
    return fallback;
  }
  if (status === 401) return "TNI's server refused this copy of the extension. Tell TNI.";
  if (status === 424) return "The AI assistant isn't working on TNI's server right now. Tell TNI.";
  if (status === 504) return timeout;
  if (status === 404 || status === 501) {
    return decisions
      ? "The AI assistant isn't set up on TNI's server yet. Tell TNI, or add your own API key in Settings, under AI assistant."
      : "The AI assistant isn't set up on TNI's server yet. Tell TNI, or add your own OpenAI key in Settings, under AI assistant.";
  }
  return fallback;
}

/** @param {AbortSignal} signal */
export function networkFailure(signal) {
  return new AssistError(signal.aborted ? timeout : unreachable);
}
