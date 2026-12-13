import { responseData } from './response.js';
import { AssistError } from '../common.js';
import { API_URL, OLD_SERVER_CHARS } from './request.js';
import {
  destination,
  failureMessage,
  networkFailure,
  postWithRetry,
  rejectedContext,
  unreachable,
} from '../provider-http.js';
// The usage server gives OpenAI LUNA_TIMEOUT_MS (45 s, server/index.mjs) and answers 504 after it:
// the panel waits longer, so that 504 reaches it (and is said as too long) instead of the panel giving
// up while the server's call can still finish and be paid for (audit 2026-11-07, AI-09).
export const TIMEOUT_MS = 55000;
// TNI's server refused a request as larger than it takes: one from before 2026-11-07, whose bound is
// OLD_SERVER_CHARS (its 400 "request too large", or 413 over twice that, when it may also cut the
// connection first). Nothing was sent to OpenAI or counted against the day's limit.
export class OldServerLimit extends AssistError {}

// The agent's own key goes straight to OpenAI; without one, TNI's server (`proxy`: its /v1/luna and
// upload token) adds TNI's key and passes the same request on (server/index.mjs).
/**
 * @param {{
 *   apiKey?: string,
 *   proxy?: { url: string, token?: string } | null,
 *   body: ReturnType<typeof import('./request.js').request>,
 *   fetchImpl?: typeof globalThis.fetch,
 *   timeoutMs?: number,
 *   sleep?: (ms: number) => Promise<void>
 * }} params
 */
export async function callModel({
  apiKey,
  proxy = null,
  body,
  fetchImpl = globalThis.fetch,
  timeoutMs = TIMEOUT_MS,
  sleep,
}) {
  const via = destination(API_URL, apiKey, proxy);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  let overOldBody = false;
  try {
    const wire = JSON.stringify(body);
    const overOldServer = !apiKey && wire.length > OLD_SERVER_CHARS;
    // Only over the old server's body limit (twice its bound, in bytes) can it cut the connection.
    overOldBody = overOldServer && new TextEncoder().encode(wire).length > 2 * OLD_SERVER_CHARS;
    const res = await postWithRetry(via, wire, abort.signal, fetchImpl, sleep);
    // The server's own refusal of the size (its error text, never OpenAI's: that comes back as a status).
    if (
      overOldServer &&
      (res.status === 413 ||
        (res.status === 400 &&
          (await Promise.resolve()
            .then(() => res.json())
            .then(
              (x) => x?.error === 'request too large',
              () => false,
            ))))
    ) {
      throw new OldServerLimit(rejectedContext);
    }
    if (!res.ok) throw new AssistError(failureMessage(res.status, Boolean(apiKey), 'responses'));
    return await res.json();
  } catch (error) {
    if (error instanceof AssistError) throw error;
    if (overOldBody && !abort.signal.aborted) throw new OldServerLimit(unreachable);
    throw networkFailure(abort.signal);
  } finally {
    clearTimeout(timer);
  }
}

// One model call as Luna got it and answered, for the developer recording (`trace`, while one runs;
// docs/developer-recording.md): which call, the request's state (the intake already redacted as sent;
// the questions and their options as the page shows them), the answer it gave, its usage and time.
// Never logged or uploaded: it stays in the recording's zip.
export function traced(call, trace) {
  return async (args) => {
    const started = Date.now();
    let json = null,
      error = null;
    try {
      json = await call(args);
      return json;
    } catch (e) {
      error = e;
      throw e;
    } finally {
      let state = null,
        answer = null;
      try {
        state = JSON.parse(args.body.input[0].content);
      } catch {
        /* not this contract's request */
      }
      try {
        answer = json ? responseData(json) : null;
      } catch {
        /* refused below as it is */
      }
      const count = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
      try {
        trace({
          call: state?.proposed ? 'verify' : 'propose',
          ms: Date.now() - started,
          request: state,
          answer,
          model: typeof json?.model === 'string' ? json.model : null,
          outcome: typeof json?.status === 'string' ? json.status : null,
          tokensIn: count(json?.usage?.input_tokens),
          tokensOut: count(json?.usage?.output_tokens),
          error: error ? String(error.message ?? error).slice(0, 200) : null,
        });
      } catch {
        /* the recording never stops a review */
      }
    }
  };
}

// One call's usage added to `counters` (the same fields as suggest's result).
export function addUsage(counters, json) {
  const count = (value) => (Number.isFinite(value) && value >= 0 ? value : 0);
  counters.modelCalls++;
  counters.tokensIn += count(json?.usage?.input_tokens);
  counters.tokensOut += count(json?.usage?.output_tokens);
  counters.reasoningTokens += count(json?.usage?.output_tokens_details?.reasoning_tokens);
  counters.cachedTokens += count(json?.usage?.input_tokens_details?.cached_tokens);
  counters.cacheWriteTokens += count(json?.usage?.input_tokens_details?.cache_write_tokens);
}

export function emptyUsage() {
  return {
    tokensIn: 0,
    tokensOut: 0,
    modelCalls: 0,
    reasoningTokens: 0,
    cachedTokens: 0,
    cacheWriteTokens: 0,
  };
}

// Name and note checks charge usage as soon as the provider returns, even
// when the reply cannot be decoded. A failed call has no reply to count.
/**
 * @template Result
 * @param {typeof callModel} call
 * @param {(json: unknown)=>Result} parse
 */
export async function reviewOnce(config, call, body, parse) {
  const json = await call({ apiKey: config.apiKey, proxy: config.proxy, body });
  const spent = emptyUsage();
  addUsage(spent, json);
  try {
    return { result: parse(json), spent };
  } catch (error) {
    error.usage = spent;
    throw error;
  }
}
