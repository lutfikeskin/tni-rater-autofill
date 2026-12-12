import { destination, failureMessage, networkFailure, postWithRetry } from '../provider-http.js';
import { AssistError } from '../common.js';
import { isLunaModel } from '../luna/request.js';
import { isObject } from './answers.js';
import { DECISIONS_API_URL, TIMEOUT_MS } from './policy.js';
/** @import { DecisionsRequestBody, DecisionsResponseJson, DecisionsProxy, DecisionsUsage, DecisionsConfig } from './policy.js' */
/** @type {Set<string>} */
const unavailableProxies = new Set();

/**
 * Whether a `/v1/decisions` proxy URL has already returned 501/404 (not configured) in this session.
 * @param {string | null | undefined} url
 */
export const isDecisionsProxyUnavailable = (url) => Boolean(url && unavailableProxies.has(url));

/** Clear remembered unavailable proxy URLs (for tests). */
export const resetDecisionsProxyState = () => {
  unavailableProxies.clear();
};

/**
 * Extract token usage counters from an OpenAI Decisions API response.
 * @param {DecisionsResponseJson} json
 * @returns {DecisionsUsage}
 */
export function extractDecisionsUsage(json) {
  /** @param {unknown} v */
  const count = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
  return {
    tokensIn: count(json?.usage?.input_tokens ?? json?.usage?.total_tokens),
    tokensOut: count(json?.usage?.output_tokens),
    cachedTokens: count(json?.usage?.input_tokens_details?.cached_tokens),
    cacheWriteTokens: count(json?.usage?.input_tokens_details?.cache_write_tokens),
    reasoningTokens: count(json?.usage?.output_tokens_details?.reasoning_tokens),
    modelCalls: 1,
  };
}

/** @param {DecisionsUsage} counters @param {DecisionsResponseJson} json */
export function addUsage(counters, json) {
  const u = extractDecisionsUsage(json);
  counters.modelCalls += u.modelCalls;
  counters.tokensIn += u.tokensIn;
  counters.tokensOut += u.tokensOut;
  counters.cachedTokens += u.cachedTokens;
  counters.cacheWriteTokens += u.cacheWriteTokens;
  counters.reasoningTokens += u.reasoningTokens;
}

/**
 * Call the OpenAI Decisions API directly (`Authorization: Bearer <OPENAI_API_KEY>`)
 * or via TNI's server proxy (`Authorization: Bearer <RATER_TOKEN>`).
 * Retries on 429/500/502/503 with bounded backoff. Fails closed on unexpected model.
 * Never echoes bodies or keys in errors.
 * @param {{ apiKey?: string, proxy?: DecisionsProxy | null, body: DecisionsRequestBody, fetchImpl?: typeof globalThis.fetch, timeoutMs?: number, sleep?: (ms: number) => Promise<void> }} params
 * @returns {Promise<DecisionsResponseJson>}
 */
export async function callDecisions({
  apiKey,
  proxy = null,
  body,
  fetchImpl = globalThis.fetch,
  timeoutMs = TIMEOUT_MS,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const { url, token } = destination(DECISIONS_API_URL, apiKey, proxy);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  const wire = JSON.stringify(body);

  try {
    const res = await postWithRetry({ url, token }, wire, abort.signal, fetchImpl, sleep);
    if (!res.ok) {
      if (!apiKey && (res.status === 501 || res.status === 404)) unavailableProxies.add(url);
      const message = failureMessage(res.status, Boolean(apiKey), 'decisions');
      throw Object.assign(new AssistError(message), { status: res.status });
    }
    const json = /** @type {DecisionsResponseJson} */ (await res.json());
    if (!isObject(json) || !isLunaModel(json.model)) {
      throw new AssistError(
        'The AI assistant returned an unexpected model response. Nothing was applied.',
      );
    }
    return json;
  } catch (error) {
    if (error instanceof AssistError) throw error;
    throw networkFailure(abort.signal);
  } finally {
    clearTimeout(timer);
  }
}

/** @returns {DecisionsUsage} */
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

// A single review accounts for the provider reply even if parsing fails or
// the page changed during the call. A transport failure has no reply to count.
/**
 * @template Result
 * @param {DecisionsConfig} config
 * @param {typeof callDecisions} call
 * @param {DecisionsRequestBody} body
 * @param {(json: DecisionsResponseJson) => Result} parse
 * @param {() => boolean} [isStale]
 */
export async function runReview(config, call, body, parse, isStale = () => false) {
  const spent = emptyUsage();
  function checkPage() {
    if (isStale()) {
      const error = new AssistError(
        'The page or intake changed. Run Fill again for fresh suggestions.',
      );
      throw Object.assign(error, { code: 'stale', usage: spent });
    }
  }
  checkPage();
  const json = await call({ apiKey: config?.apiKey, proxy: config?.proxy, body });
  addUsage(spent, json);
  checkPage();
  try {
    return { results: parse(json), spent };
  } catch (error) {
    if (error && typeof error === 'object') Object.assign(error, { usage: spent });
    throw error;
  }
}
