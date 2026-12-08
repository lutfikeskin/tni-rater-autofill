// @ts-check
// Thin Layer 2 client adapter: calls the collection server's optional POST /v1/address route
// and degrades silently to null (Layer 1) when offline, unconfigured, or timed out.

/** @import { GaragingAddress, StandardizedAddressResult } from '../../types.js' */

export const VERIFY_TIMEOUT_MS = 2500;

/**
 * Ask the server to standardize a US garaging address. Never throws; returns null on any error,
 * timeout, or unconfigured/disabled server response (204, 404, 424, 429, 501, 5xx).
 * @param {string | null | undefined} raw
 * @param {Partial<GaragingAddress> | null | undefined} parsed
 * @param {{ serverUrl?: string, serverToken?: string, fetchImpl?: typeof globalThis.fetch, timeoutMs?: number }} [options]
 * @returns {Promise<StandardizedAddressResult | null>}
 */
export async function verifyAddress(raw, parsed, options) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  const serverUrl = typeof options?.serverUrl === 'string' ? options.serverUrl.trim().replace(/\/$/, '') : '';
  const serverToken = typeof options?.serverToken === 'string' ? options.serverToken.trim() : '';
  if (!text || text.length < 5 || !serverUrl || !serverToken) return null;

  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options?.timeoutMs ?? VERIFY_TIMEOUT_MS;
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${serverUrl}/v1/address`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${serverToken}`,
      },
      body: JSON.stringify({ raw: text, ...(parsed ? { parsed } : {}) }),
      signal: control.signal,
    });
    if (res.status === 204 || !res.ok) return null;
    const json = await res.json();
    if (!json || typeof json.status !== 'string' || !json.standardized || typeof json.standardized !== 'object') return null;
    return /** @type {StandardizedAddressResult} */ (json);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
