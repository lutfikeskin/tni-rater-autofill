// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyAddress } from '../src/shared/address-verify.js';

test('verifyAddress degrades silently to null when unconfigured, non-200, invalid JSON, or timed out', async () => {
  let calls = 0;
  const countedFetch = /** @type {typeof globalThis.fetch} */ (async () => {
    calls++;
    return new Response('{}', { status: 200 });
  });

  // Missing config or short raw address never touches fetch
  assert.equal(await verifyAddress('100 Main St Fort Worth TX 76102', null, { serverUrl: '', serverToken: 't', fetchImpl: countedFetch }), null);
  assert.equal(await verifyAddress('100 Main St Fort Worth TX 76102', null, { serverUrl: 'https://srv.test', serverToken: '', fetchImpl: countedFetch }), null);
  assert.equal(await verifyAddress('123', null, { serverUrl: 'https://srv.test', serverToken: 't', fetchImpl: countedFetch }), null);
  assert.equal(calls, 0);

  // 204 No Content & non-200 statuses degrade silently without reading a JSON body
  let jsonCalled = false;
  assert.equal(await verifyAddress('100 Main St Fort Worth TX 76102', null, {
    serverUrl: 'https://srv.test/',
    serverToken: 'tok',
    fetchImpl: async () => /** @type {any} */ ({ status: 204, ok: true, json: async () => { jsonCalled = true; return {}; } }),
  }), null);
  assert.equal(jsonCalled, false);
  for (const status of [404, 424, 429, 501, 502, 504]) {
    const out = await verifyAddress('100 Main St Fort Worth TX 76102', null, {
      serverUrl: 'https://srv.test/',
      serverToken: 'tok',
      fetchImpl: async () => new Response('{"error":"no"}', { status }),
    });
    assert.equal(out, null, `HTTP ${status}`);
  }

  // Network error & timeout degrade silently
  assert.equal(await verifyAddress('100 Main St Fort Worth TX 76102', null, {
    serverUrl: 'https://srv.test',
    serverToken: 'tok',
    fetchImpl: async () => { throw new Error('ECONNREFUSED'); },
  }), null);
  assert.equal(await verifyAddress('100 Main St Fort Worth TX 76102', null, {
    serverUrl: 'https://srv.test',
    serverToken: 'tok',
    timeoutMs: 15,
    fetchImpl: (_u, init) => new Promise((_r, rej) => {
      init?.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }),
  }), null);

  // Malformed 200 body degrades silently
  assert.equal(await verifyAddress('100 Main St Fort Worth TX 76102', null, {
    serverUrl: 'https://srv.test',
    serverToken: 'tok',
    fetchImpl: async () => new Response(JSON.stringify({ nope: true }), { status: 200 }),
  }), null);

  // Valid 200 response passes auth header and returns result
  let seenAuth = '';
  let seenUrl = '';
  const result = await verifyAddress(
    '100 Main St Fort Worth TX 76102',
    { street: '100 Main St Fort', unit: null, city: 'Worth', state: 'TX', zip: '76102' },
    {
      serverUrl: 'https://srv.test/',
      serverToken: 'tok-123',
      fetchImpl: async (url, init) => {
        seenUrl = String(url);
        seenAuth = String(/** @type {Record<string, string>} */ (init?.headers)?.authorization ?? '');
        return new Response(JSON.stringify({
          status: 'confirmed',
          standardized: { street: '100 MAIN ST', unit: null, city: 'FORT WORTH', state: 'TX', zip: '76102' },
          changed: { houseNumber: false, streetName: false },
        }), { status: 200 });
      },
    },
  );
  assert.equal(seenUrl, 'https://srv.test/v1/address');
  assert.equal(seenAuth, 'Bearer tok-123');
  assert.equal(result?.standardized.city, 'FORT WORTH');
});
