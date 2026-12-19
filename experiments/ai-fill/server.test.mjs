import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createApp } from './server.mjs';
import { compare } from './compare.mjs';

test('loopback server limits paid work, persists a local result and never serves files by path', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ai-fill-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let release, signalStart;
  const started = new Promise((resolve) => {
    signalStart = resolve;
  });
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let count = 0;
  const run = async (selection, options) => {
    count++;
    signalStart();
    await gate;
    return compare(selection, { ...options, fetchImpl: async () => new Response(null, { status: 401 }) });
  };
  const app = createApp({ directory, run, apiKey: 'SECRET' }).listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => app.close());
  const address = app.address();
  assert.ok(address && typeof address === 'object');
  const origin = 'http://127.0.0.1:' + address.port;
  const get = (path) => fetch(origin + path);
  const selection = { mode: 'blind', carriers: ['geico'] };
  const post = (data = selection, from = origin) =>
    fetch(origin + '/api/run', {
      method: 'POST',
      body: JSON.stringify(data),
      headers: { 'Content-Type': 'application/json', Origin: from },
    });
  assert.equal((await get('/.env')).status, 404);
  assert.equal((await get('/api/run')).status, 404);
  assert.equal((await post(selection, 'https://example.test')).status, 403);
  assert.equal((await post({ ...selection, record: { name: 'Test' } })).status, 400);
  assert.equal(count, 0);
  const response = post();
  await started;
  assert.equal((await post()).status, 409);
  release();
  const result = await (await response).json();
  assert.equal(count, 1);
  assert.equal(result.engines.length, 3);
  assert.ok(!JSON.stringify(result).includes('SECRET'));
  assert.equal(result.rows[0].results['luna-blind'].error, 'HTTP 401');
  assert.deepEqual(await readdir(directory), [result.id + '.json']);
  assert.equal((await stat(join(directory, result.id + '.json'))).mode & 0o077, 0);
  const state = await (await get('/api/state')).json();
  assert.equal(state.history[0].id, result.id);
  assert.deepEqual(await (await get('/api/history/' + result.id)).json(), result);
  assert.equal((await get('/.runs/' + result.id + '.json')).status, 404);
});
