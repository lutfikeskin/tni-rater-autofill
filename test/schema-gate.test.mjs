// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { schemaGate } from '../scripts/lib/central.mjs';
import { SCHEMA_VERSION } from '../src/usage-schema.js';

// Scout review 2026-12-11: "deploy the server before the extension" was a doc rule only. The release
// now waits for, then requires, a usage server on the tagged commit's log schema.

const script = fileURLToPath(new URL('../scripts/schema-gate.mjs', import.meta.url));

/** @param {(n: number) => { status: number, body: unknown }} answer the nth /v1/health */
async function withHealth(answer, fn) {
  let n = 0;
  const server = http.createServer((req, res) => {
    const { status, body } = answer(++n);
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  try { return await fn(`http://127.0.0.1:${addr.port}`, () => n); } finally { await new Promise((resolve) => server.close(() => resolve(undefined))); }
}

/** @param {string} base @param {string[]} args */
function runGate(base, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], { env: { ...process.env, RATER_SERVER: base, SCHEMA_GATE_EVERY_MS: '50', GITHUB_ACTIONS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

test('schemaGate: ok at or above the extension\'s schema, behind below it, unreadable without one', async () => {
  const at = (status, body) => /** @type {typeof fetch} */ (async () => new Response(JSON.stringify(body), { status }));
  assert.deepEqual(await schemaGate('http://x', 13, at(200, { ok: true, schema: 13 })), { status: 'ok', server: 13 });
  assert.deepEqual(await schemaGate('http://x', 13, at(200, { ok: true, schema: 14 })), { status: 'ok', server: 14 });
  assert.deepEqual(await schemaGate('http://x', 14, at(200, { ok: true, schema: 13 })), { status: 'behind', server: 13 });
  assert.equal((await schemaGate('http://x', 13, at(200, { ok: true }))).status, 'unreadable');
  assert.equal((await schemaGate('http://x', 13, at(503, {}))).status, 'unreadable');
  assert.equal((await schemaGate('http://x', 13, async () => { throw new Error('offline'); })).status, 'unreadable');
});

test('the gate passes against this repository\'s own server, and fails against an older one', async () => {
  const { createServer } = await import('../server/index.mjs');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rater-schema-gate-'));
  const server = createServer(/** @type {any} */ ({ dataDir }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  try {
    const r = /** @type {any} */ (await runGate(`http://127.0.0.1:${addr.port}`));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`on schema ${SCHEMA_VERSION}; this extension sends ${SCHEMA_VERSION}`));
  } finally {
    await new Promise((resolve) => server.close(() => resolve(undefined)));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  await withHealth(() => ({ status: 200, body: { ok: true, schema: SCHEMA_VERSION - 1 } }), async (base) => {
    const r = /** @type {any} */ (await runGate(base));
    assert.equal(r.status, 1);
    assert.match(r.stderr, new RegExp(`on schema ${SCHEMA_VERSION - 1}, older than this extension's ${SCHEMA_VERSION}.*Deploy the server first.*re-run all jobs, not only the failed ones`));
  });
});

test('with --wait, the gate asks again until a deploy brings the server up to the schema', async () => {
  await withHealth((n) => ({ status: 200, body: { ok: true, schema: n < 3 ? SCHEMA_VERSION - 1 : SCHEMA_VERSION } }), async (base, asked) => {
    const r = /** @type {any} */ (await runGate(base, ['--wait', '5']));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(asked(), 3);
    assert.match(r.stdout, /waiting for/);
  });
});

test('the release workflow attaches the zip only once the schema gate passed, reading only', () => {
  const workflow = fs.readFileSync(new URL('../.github/workflows/release-tag.yml', import.meta.url), 'utf8');
  const job = workflow.slice(workflow.indexOf('\n  schema:\n'), workflow.indexOf('\n  package:\n'));
  assert.match(job, /needs: tag\n {4}if: needs\.tag\.outputs\.tag != ''/);
  assert.match(job, /permissions:\n {6}contents: read\n/);
  assert.doesNotMatch(job, /secrets\.|GH_TOKEN|github\.token|RATER_/, 'no token: the public health only');
  assert.match(job, /ref: \$\{\{ needs\.tag\.outputs\.target \}\}/);
  assert.match(job, /run: node scripts\/schema-gate\.mjs --wait 1200\n/);
  assert.match(workflow, /attach:\n {4}needs: \[tag, package, schema\]/);
});
