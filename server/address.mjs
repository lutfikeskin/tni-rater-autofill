// @ts-check
// Server-side US address standardization for POST /v1/address (Google Address Validation API).
// Zero external dependencies; keeps raw client addresses out of logs and off disk.

/** @import { GaragingAddress, StandardizedAddressResult } from '../types.js' */

export const ADDRESS_MAX_CHARS = 300;
export const ADDRESS_TIMEOUT_MS = 3000;
export const ADDRESS_DAILY_LIMIT = 2000;
export const ADDRESS_CACHE_MAX = 1000;
export const ADDRESS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const GOOGLE_ADDRESS_URL = 'https://addressvalidation.googleapis.com/v1:validateAddress';

const UNIT_SPLIT = /^(.*?)[,\s]+((?:apt|apartment|unit|ste|suite|lot|bldg|building|rm|room|trlr)\.?\s*#?\s*[\w-]+|#\s*[\w-]+)$/i;
const clean = (/** @type {unknown} */ v) => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s || null;
};

/**
 * RATER_ADDRESS_DAILY_LIMIT: unset or blank is ADDRESS_DAILY_LIMIT; a whole number from 0 is the
 * limit (0 disables immediately). Any invalid value is treated as 0 (fail closed).
 * @param {unknown} raw
 * @returns {number}
 */
export function addressDailyLimitFrom(raw) {
  if (raw == null || String(raw).trim() === '') return ADDRESS_DAILY_LIMIT;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
}

/**
 * Validate `POST /v1/address` request payload without echoing raw address text.
 * @param {unknown} body
 * @returns {string | null}
 */
export function addressRequestError(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'body must be an object';
  const raw = /** @type {Record<string, unknown>} */ (body).raw;
  if (typeof raw !== 'string') return 'raw must be a string';
  const trimmed = raw.trim();
  if (trimmed.length < 5) return 'raw address is too short';
  if (raw.length > ADDRESS_MAX_CHARS) return `raw address exceeds ${ADDRESS_MAX_CHARS} characters`;
  const parsed = /** @type {Record<string, unknown>} */ (body).parsed;
  if (parsed !== undefined && parsed !== null && (typeof parsed !== 'object' || Array.isArray(parsed))) {
    return 'parsed must be an object';
  }
  return null;
}

/**
 * Parse Google Address Validation API JSON into the provider-agnostic `StandardizedAddressResult`.
 * @param {any} json
 * @returns {StandardizedAddressResult | null}
 */
export function parseGoogleValidationResponse(json) {
  const result = json?.result;
  if (!result || typeof result !== 'object') return null;
  const verdict = result.verdict ?? {};
  const components = Array.isArray(result.address?.addressComponents) ? result.address.addressComponents : [];
  const usps = result.uspsData ?? {};
  const std = usps.standardizedAddress ?? {};
  const postal = result.address?.postalAddress ?? {};

  const firstLine = clean(std.firstAddressLine) ?? clean(postal.addressLines?.[0]);
  const secondLine = clean(std.secondAddressLine) ?? clean(postal.addressLines?.[1]);
  const subpremise = clean(components.find((/** @type {any} */ c) => c?.componentType === 'subpremise')?.componentName?.text);

  let street = firstLine;
  let unit = secondLine;
  if (!unit && street) {
    const m = street.match(UNIT_SPLIT);
    if (m) {
      street = clean(m[1]);
      unit = clean(m[2]);
    }
  }
  if (!unit && subpremise) unit = subpremise;

  const city = clean(std.city) ?? clean(postal.locality);
  const state = clean(std.state) ?? clean(postal.administrativeArea);
  const rawZip = clean(std.zipCode) ?? clean(postal.postalCode);
  const zipMatch = rawZip?.match(/^(\d{5})(?:-?(\d{4}))?$/) ?? null;
  const zip = zipMatch ? zipMatch[1] : rawZip;
  const zip4 = clean(std.zipCodeExtension) ?? (zipMatch?.[2] || null);

  const comp = (/** @type {string} */ type) => components.find((/** @type {any} */ c) => c?.componentType === type) ?? null;
  const changedComponent = (/** @type {any} */ c, checkSpell = false) => !!c && (
    !!c.replaced || !!c.inferred || (checkSpell && !!c.spellCorrected)
    || (typeof c.confirmationLevel === 'string' && c.confirmationLevel !== 'CONFIRMED')
  );
  const changed = {
    houseNumber: changedComponent(comp('street_number')),
    streetName: changedComponent(comp('route'), true),
  };

  const dpv = clean(usps.dpvConfirmation);
  /** @type {StandardizedAddressResult['status']} */
  let status;
  if (dpv === 'N' || verdict.validationGranularity === 'OTHER') status = 'undeliverable';
  else if (dpv === 'D') status = 'missing_unit';
  else if (dpv === 'S') status = 'unconfirmed_unit';
  else if (dpv === 'Y' && !verdict.hasUnconfirmedComponents && !verdict.hasInferredComponents) status = 'confirmed';
  else if (dpv === 'Y' && verdict.addressComplete === true && !verdict.hasUnconfirmedComponents) status = 'confirmed';
  else status = 'partial';

  /** @type {GaragingAddress & { zip4?: string | null }} */
  const standardized = { street, unit, city, state, zip, ...(zip4 ? { zip4 } : {}) };
  return { status, standardized, changed };
}

/**
 * Create the `POST /v1/address` handler with in-memory LRU/TTL cache and UTC daily request cap.
 * @param {object} options
 * @param {string} options.apiKey
 * @param {number} [options.dailyLimit]
 * @param {typeof globalThis.fetch} [options.fetchImpl]
 * @param {() => number} [options.clock]
 * @param {number} [options.timeoutMs]
 * @param {string} [options.apiUrl]
 */
export function createAddressHandler({
  apiKey,
  dailyLimit = ADDRESS_DAILY_LIMIT,
  fetchImpl = globalThis.fetch,
  clock = Date.now,
  timeoutMs = ADDRESS_TIMEOUT_MS,
  apiUrl = GOOGLE_ADDRESS_URL,
}) {
  /** @type {Map<string, { value: StandardizedAddressResult, at: number }>} */
  const cache = new Map();
  let day = { date: '', requests: 0 };
  const utcDay = () => new Date(clock()).toISOString().slice(0, 10);
  const todayCount = () => {
    const d = utcDay();
    if (day.date !== d) day = { date: d, requests: 0 };
    return day;
  };
  const cacheKey = (/** @type {string} */ raw) => raw.trim().toLowerCase().replace(/\s+/g, ' ');

  const readCache = (/** @type {string} */ key) => {
    const hit = cache.get(key);
    if (!hit) return null;
    if (clock() - hit.at > ADDRESS_CACHE_TTL_MS) {
      cache.delete(key);
      return null;
    }
    cache.delete(key);
    cache.set(key, hit);
    return hit.value;
  };

  const writeCache = (/** @type {string} */ key, /** @type {StandardizedAddressResult} */ value) => {
    cache.delete(key);
    cache.set(key, { value, at: clock() });
    if (cache.size > ADDRESS_CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  };

  /**
   * @param {unknown} body
   * @param {(status: number, body: object, log?: object) => void} done
   * @param {import('node:http').ServerResponse} res
   */
  return async function handleAddress(body, done, res) {
    const problem = addressRequestError(body);
    if (problem) return done(400, { error: problem });
    const raw = String(/** @type {{ raw: string }} */ (body).raw).trim();
    const key = cacheKey(raw);
    const cached = readCache(key);
    if (cached) return done(200, cached, { address: 'cache', result: cached.status });

    const currentDay = todayCount();
    if (currentDay.requests >= dailyLimit) {
      res.setHeader('retry-after', '3600');
      return done(429, { error: 'daily address validation limit reached' }, { address: 'limit', requests: currentDay.requests, limit: dailyLimit });
    }
    currentDay.requests++;

    const signal = AbortSignal.timeout(timeoutMs);
    const timedOut = () => done(504, { error: 'Address validation did not answer' }, { address: 'timeout', error: signal.reason?.name ?? 'TimeoutError' });
    let upstream;
    try {
      const target = `${apiUrl}?key=${encodeURIComponent(apiKey)}`;
      upstream = await fetchImpl(target, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ address: { regionCode: 'US', addressLines: [raw] }, enableUspsCass: true }),
        signal,
      });
    } catch (e) {
      if (signal.aborted || /** @type {any} */ (e)?.name === 'AbortError' || /** @type {any} */ (e)?.name === 'TimeoutError') return timedOut();
      return done(502, { error: 'Address validation could not be reached' }, { address: 'network', error: /** @type {any} */ (e)?.name ?? 'error' });
    }

    if (!upstream.ok) {
      let code = '';
      try {
        const errJson = await upstream.json();
        const statusText = errJson?.error?.status;
        if (typeof statusText === 'string' && /^[A-Z0-9_]{1,40}$/.test(statusText)) code = statusText;
      } catch {
        if (signal.aborted) return timedOut();
      }
      const status = [400, 401, 403, 404, 429].includes(upstream.status) ? 424 : 502;
      return done(status, { error: `Address validation returned HTTP ${upstream.status}` }, { address: 'upstream', upstream: upstream.status, ...(code ? { code } : {}) });
    }

    let json;
    try {
      json = await upstream.json();
    } catch {
      return signal.aborted ? timedOut() : done(502, { error: 'Address validation sent an unreadable answer' }, { address: 'unreadable' });
    }

    const parsed = parseGoogleValidationResponse(json);
    if (!parsed) return done(502, { error: 'Address validation sent an unreadable answer' }, { address: 'unreadable' });
    writeCache(key, parsed);
    return done(200, parsed, { address: 'ok', result: parsed.status });
  };
}
