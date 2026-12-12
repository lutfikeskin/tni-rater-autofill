import { AssistError } from '../common.js';
import { isLunaModel } from '../luna.js';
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
  if (!apiKey && !proxy?.url) {
    throw new AssistError(
      'The AI assistant needs an OpenAI API key. Add it in Settings, under AI assistant.',
    );
  }

  const url = apiKey ? DECISIONS_API_URL : proxy.url;
  const token = apiKey || proxy.token;
  const headers = {
    'content-type': 'application/json',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  const wire = JSON.stringify(body);

  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers,
        body: wire,
        signal: abort.signal,
      });

      if ([429, 500, 502, 503].includes(res.status) && attempt < 2) {
        const header = res.headers?.get('retry-after');
        const seconds = header == null ? NaN : Number(header);
        const delay = Number.isFinite(seconds) ? seconds * 1000 : 500 * 2 ** attempt;
        if (delay > 5000)
          throw new AssistError('The AI assistant is busy or rate-limited. Try again shortly.');
        await sleep(Math.max(250, delay));
        if (abort.signal.aborted) throw new Error('timeout');
        continue;
      }

      if (!res.ok && !apiKey) {
        if (res.status === 501 || res.status === 404) unavailableProxies.add(url);
        const notSetUp =
          "The AI assistant isn't set up on TNI's server yet. Tell TNI, or add your own API key in Settings, under AI assistant.";
        /** @type {Record<number, string>} */
        const proxyErrors = {
          400: 'The AI assistant could not review this page context. Answer it manually.',
          401: "TNI's server refused this copy of the extension. Tell TNI.",
          404: notSetUp,
          424: "The AI assistant isn't working on TNI's server right now. Tell TNI.",
          429: 'The AI assistant is rate-limited. Try again shortly.',
          501: notSetUp,
          504: 'The AI assistant took too long. Nothing was applied.',
        };
        const err = new AssistError(
          proxyErrors[res.status] ??
            `The AI assistant returned HTTP ${res.status}. Try again shortly.`,
        );
        /** @type {any} */ (err).status = res.status;
        throw err;
      }

      if (!res.ok) {
        /** @type {Record<number, string>} */
        const directErrors = {
          400: 'The AI assistant could not review this page context. Answer it manually.',
          401: 'The OpenAI API key was refused. Check it in Settings, under AI assistant.',
          403: 'This OpenAI API key cannot use the AI assistant.',
          404: "The AI assistant's model is unavailable for this API project.",
          429: 'The AI assistant is rate-limited. Try again shortly.',
        };
        const err = new AssistError(
          directErrors[res.status] ??
            `The AI assistant returned HTTP ${res.status}. Try again shortly.`,
        );
        /** @type {any} */ (err).status = res.status;
        throw err;
      }

      const json = /** @type {DecisionsResponseJson} */ (await res.json());
      if (!isObject(json) || !isLunaModel(json.model)) {
        throw new AssistError(
          'The AI assistant returned an unexpected model response. Nothing was applied.',
        );
      }
      return json;
    }
    throw new AssistError('The AI assistant is busy or rate-limited. Try again shortly.');
  } catch (error) {
    if (error instanceof AssistError) throw error;
    throw new AssistError(
      abort.signal.aborted
        ? 'The AI assistant took too long. Nothing was applied.'
        : 'Cannot reach the AI assistant or read its response. Nothing was applied.',
    );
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
