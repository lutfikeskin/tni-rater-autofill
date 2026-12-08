// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server/index.mjs';
import { addressDailyLimitFrom, addressRequestError, parseGoogleValidationResponse } from '../server/address.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rater-address-srv-'));

/** @param {Record<string, any>} [over] */
const googleFixture = (over = {}) => ({
  result: {
    verdict: { validationGranularity: 'PREMISE', addressComplete: true, hasUnconfirmedComponents: false, hasInferredComponents: false, ...over.verdict },
    address: {
      addressComponents: over.addressComponents ?? [
        { componentType: 'street_number', componentName: { text: '100' }, confirmationLevel: 'CONFIRMED' },
        { componentType: 'route', componentName: { text: 'Main St' }, confirmationLevel: 'CONFIRMED' },
      ],
      postalAddress: { addressLines: ['100 MAIN ST'], locality: 'FORT WORTH', administrativeArea: 'TX', postalCode: '76102-1234' },
    },
    uspsData: {
      standardizedAddress: {
        firstAddressLine: '100 MAIN ST',
        city: 'FORT WORTH',
        state: 'TX',
        zipCode: '76102',
        zipCodeExtension: '1234',
        ...over.standardizedAddress,
      },
      dpvConfirmation: over.dpvConfirmation ?? 'Y',
    },
  },
});

/**
 * @param {object} opts
 * @param {(ctx: { base: string, post: (body: any, headers?: Record<string, string>) => Promise<Response> }) => Promise<void>} fn
 */
async function withServer(opts, fn) {
  const server = createServer(/** @type {any} */ (opts));
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
  const addr = /** @type {import('node:net').AddressInfo} */ (server.address());
  const base = `http://127.0.0.1:${addr.port}`;
  const post = (/** @type {any} */ body, /** @type {Record<string, string>} */ headers = {}) =>
    fetch(`${base}/v1/address`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  try {
    await fn({ base, post });
  } finally {
    await new Promise((r) => server.close(() => r(undefined)));
  }
}

test('addressRequestError and addressDailyLimitFrom validate inputs safely', () => {
  assert.equal(addressDailyLimitFrom(undefined), 2000);
  assert.equal(addressDailyLimitFrom(''), 2000);
  assert.equal(addressDailyLimitFrom('0'), 0);
  assert.equal(addressDailyLimitFrom('500'), 500);
  assert.equal(addressDailyLimitFrom('-1'), 0);
  assert.equal(addressDailyLimitFrom('abc'), 0);

  assert.equal(addressRequestError(null), 'body must be an object');
  assert.equal(addressRequestError({ raw: '123' }), 'raw address is too short');
  assert.equal(addressRequestError({ raw: 'x'.repeat(301) }), 'raw address exceeds 300 characters');
  assert.equal(addressRequestError({ raw: '100 Main St Fort Worth TX 76102', parsed: [] }), 'parsed must be an object');
  assert.equal(addressRequestError({ raw: '100 Main St Fort Worth TX 76102' }), null);
});

test('parseGoogleValidationResponse maps DPV statuses, units, and changed components', () => {
  assert.equal(parseGoogleValidationResponse({}), null);

  const ok = parseGoogleValidationResponse(googleFixture());
  assert.deepEqual(ok, {
    status: 'confirmed',
    standardized: { street: '100 MAIN ST', unit: null, city: 'FORT WORTH', state: 'TX', zip: '76102', zip4: '1234' },
    changed: { houseNumber: false, streetName: false },
  });

  const withUnit = parseGoogleValidationResponse(googleFixture({
    standardizedAddress: { firstAddressLine: '100 MAIN ST APT 204' },
  }));
  assert.equal(withUnit?.standardized.street, '100 MAIN ST');
  assert.equal(withUnit?.standardized.unit, 'APT 204');

  assert.equal(parseGoogleValidationResponse(googleFixture({ dpvConfirmation: 'D' }))?.status, 'missing_unit');
  assert.equal(parseGoogleValidationResponse(googleFixture({ dpvConfirmation: 'S' }))?.status, 'unconfirmed_unit');
  assert.equal(parseGoogleValidationResponse(googleFixture({ dpvConfirmation: 'N' }))?.status, 'undeliverable');

  assert.equal(parseGoogleValidationResponse(googleFixture({
    verdict: { hasInferredComponents: true },
  }))?.status, 'partial');

  const changedRoute = parseGoogleValidationResponse(googleFixture({
    addressComponents: [
      { componentType: 'street_number', componentName: { text: '100' }, confirmationLevel: 'CONFIRMED', replaced: true },
      { componentType: 'route', componentName: { text: 'Main St' }, confirmationLevel: 'CONFIRMED', spellCorrected: true },
    ],
  }));
  assert.deepEqual(changedRoute?.changed, { houseNumber: true, streetName: true });
});

test('POST /v1/address enforces auth, caches responses, enforces daily limit, and logs zero address PII', async (t) => {
  const logs = /** @type {string[]} */ ([]);
  t.mock.method(console, 'log', (/** @type {any} */ s) => logs.push(String(s)));
  t.mock.method(console, 'error', (/** @type {any} */ s) => logs.push(String(s)));

  let fetchCalls = 0;
  const mockFetch = /** @type {typeof globalThis.fetch} */ (async () => {
    fetchCalls++;
    return new Response(JSON.stringify(googleFixture()), { status: 200, headers: { 'content-type': 'application/json' } });
  });

  await withServer({ dataDir: tmp(), token: 'tok', googleAddressKey: 'secret-key', addressDailyLimit: 2, fetchImpl: mockFetch }, async ({ post }) => {
    // 401 without token
    assert.equal((await post({ raw: '100 Main St Fort Worth TX 76102' })).status, 401);
    // 400 on short body
    assert.equal((await post({ raw: '12' }, { authorization: 'Bearer tok' })).status, 400);

    // First call hits upstream
    const r1 = await post({ raw: '100 Main St Fort Worth TX 76102' }, { authorization: 'Bearer tok' });
    assert.equal(r1.status, 200);
    assert.equal((await r1.json()).standardized.city, 'FORT WORTH');
    assert.equal(fetchCalls, 1);

    // Whitespace/case variant hits LRU cache (no second upstream call)
    const r2 = await post({ raw: ' 100   main st  fort worth tx 76102 ' }, { authorization: 'Bearer tok' });
    assert.equal(r2.status, 200);
    assert.equal(fetchCalls, 1);

    // Second unique address succeeds, third hits daily cap (429)
    assert.equal((await post({ raw: '200 Elm St Dallas TX 75201' }, { authorization: 'Bearer tok' })).status, 200);
    assert.equal(fetchCalls, 2);
    const limited = await post({ raw: '300 Oak Ave Austin TX 78701' }, { authorization: 'Bearer tok' });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '3600');
  });

  // Zero raw client address PII or API key leaked to logs
  const joinedLogs = logs.join('\n');
  assert.ok(joinedLogs.includes('"/v1/address"'));
  assert.ok(!/Main St|Elm St|Oak Ave|Fort Worth|Dallas|Austin|76102|75201|78701|secret-key/i.test(joinedLogs));
});

test('POST /v1/address handles unconfigured 204, dailyLimit 0 kill switch, upstream 424, and timeout 504', async () => {
  await withServer({ dataDir: tmp(), token: 'tok', googleAddressKey: '' }, async ({ post }) => {
    const res = await post({ raw: '100 Main St Fort Worth TX 76102' }, { authorization: 'Bearer tok' });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(await res.text(), '');
  });

  await withServer({ dataDir: tmp(), token: 'tok', googleAddressKey: 'k', addressDailyLimit: 0 }, async ({ post }) => {
    assert.equal((await post({ raw: '100 Main St Fort Worth TX 76102' }, { authorization: 'Bearer tok' })).status, 429);
  });

  await withServer({
    dataDir: tmp(),
    token: 'tok',
    googleAddressKey: 'k',
    fetchImpl: async () => new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED' } }), { status: 403 }),
  }, async ({ post }) => {
    assert.equal((await post({ raw: '100 Main St Fort Worth TX 76102' }, { authorization: 'Bearer tok' })).status, 424);
  });

  await withServer({
    dataDir: tmp(),
    token: 'tok',
    googleAddressKey: 'k',
    addressTimeoutMs: 25,
    fetchImpl: (_url, init) => new Promise((_res, reject) => {
      init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'TimeoutError' })));
    }),
  }, async ({ post }) => {
    assert.equal((await post({ raw: '100 Main St Fort Worth TX 76102' }, { authorization: 'Bearer tok' })).status, 504);
  });
});
