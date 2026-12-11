// Characterization of sidepanel/usage-log.js (55% line coverage at baseline), in its Chrome form:
// a stand-in chrome.storage (local and managed) and manifest, so the stored log, the policy, the
// server choice, logging, export, upload and clearing run as in the extension. Ids and times are
// replaced with placeholders; everything else is compared with the recording.
import test from 'node:test';
import { goldens } from './golden.mjs';

const golden = goldens('usage-log');

/** @type {Record<string, any>} */
const store = {};
let managed = {};
let managedThrows = false;
globalThis.chrome = /** @type {any} */ ({
  storage: {
    local: {
      get: async (k) => (k in store ? { [k]: structuredClone(store[k]) } : {}),
      set: async (o) => { for (const [k, v] of Object.entries(o)) store[k] = structuredClone(v); },
    },
    managed: { get: async () => { if (managedThrows) throw new Error('no managed area'); return managed; } },
  },
  runtime: { getManifest: () => ({ version: '9.9.9' }) },
});
// A fresh copy of the module (its own query), loaded after the stand-in chrome is in place.
const usage = await import(new URL('../../sidepanel/usage-log.js?characterization=chrome', import.meta.url).href);

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g;
const DAY = /\d{4}-\d{2}-\d{2}/g;
/** @param {unknown} v */
const stable = (v) => JSON.parse(JSON.stringify(v ?? null).replace(UUID, '<uuid>').replace(TIME, '<time>').replace(DAY, '<day>'));
const reset = () => { for (const k of Object.keys(store)) delete store[k]; managed = {}; managedThrows = false; };

test('build, sessions and constants', () => {
  golden.check('build', usage.build());
  golden.check('constants', { MANAGED_KEYS: usage.MANAGED_KEYS, DEFAULT_SERVER: usage.DEFAULT_SERVER, DEFAULT_TOKEN: usage.DEFAULT_TOKEN, UPLOAD_TIMEOUT_MS: usage.UPLOAD_TIMEOUT_MS });
  golden.check('session-start', stable(usage.startSession('intake-1')));
  usage.restoreSession({ id: 'old', intakeId: 'i0' });
  golden.check('session-restored', stable(usage.currentSession()));
  usage.restoreSession(null);
  golden.check('session-cleared', usage.currentSession());
  golden.check('last-save-initial', usage.lastSave());
  golden.check('last-upload-initial', usage.lastUpload());
});

test('settings, policy, initials and server choice', async () => {
  reset();
  const results = {};
  results.empty = await usage.settings();
  await usage.saveSettings({ agent: 'ab', aiOn: true });
  await usage.saveSettings({ serverUrl: 'http://own.test', serverToken: 'own-token' });
  results.saved = await usage.settings();
  managed = { serverUrl: 'https://policy.test', serverToken: 'policy-token', aiOn: false, lunaAuto: 'yes', agent: 'xy', extra: 1 };
  results.managed = await usage.managedSettings();
  managed = { serverUrl: 'not a url', serverToken: 'x'.repeat(201), agent: 'toolonginitials' };
  results.managedInvalid = await usage.managedSettings();
  managedThrows = true;
  results.managedThrows = await usage.managedSettings();
  managedThrows = false;
  managed = { serverUrl: 'https://policy.test', serverToken: 'policy-token', aiOn: false, agent: 'xy' };
  results.policySource = await usage.settingsWithPolicy('source');
  results.policyStore = await usage.settingsWithPolicy('store');
  results.initials = await usage.agentInitials();
  await usage.saveSettings({ agent: '' });
  results.initialsCleared = await usage.agentInitials();
  results.serverOwn = await usage.serverConfig('source');
  results.serverStore = await usage.serverConfig('store');
  await usage.saveSettings({ serverUrl: undefined, serverToken: undefined });
  results.serverPolicy = await usage.serverConfig('source');
  managed = { serverToken: 'policy-token' };
  results.serverDefaultWithPolicyToken = await usage.serverConfig('source');
  managed = {};
  results.serverDefault = await usage.serverConfig('source');
  await usage.saveSettings({ serverUrl: '' });
  results.serverBlank = await usage.serverConfig('source');
  await usage.saveSettings({ serverUrl: 'http://own.test', serverToken: '' });
  managed = { serverUrl: 'http://own.test', serverToken: 'policy-token' };
  results.serverOwnMatchesPolicy = await usage.serverConfig('source');
  golden.check('settings', results);
});

test('logging: stamps, hooks, taps, numbering, counts and clearing', async () => {
  reset();
  await usage.saveSettings({ agent: 'QA' });
  usage.startSession('intake-2');
  const tapped = [];
  const hooked = [];
  const stopTap = usage.onLogged((events, at) => tapped.push({ events, at }));
  const stopBad = usage.onLogged(() => { throw new Error('tap fails'); });
  const stopHook = usage.beforeLog((events) => { hooked.push(events.map((e) => e.type)); if (events[0]?.type === 'page_view') usage.log({ type: 'nested_from_hook' }); });
  const stopBadHook = usage.beforeLog(() => { throw new Error('hook fails'); });
  await usage.log({ type: 'page_view', page: 'A' }, { type: 'fill_run', session: 'own-session', intakeId: 'own-intake' });
  await usage.log({ type: 'agent_click' });
  stopTap(); stopBad(); stopHook(); stopBadHook();
  await usage.log({ type: 'after_unhook' });
  golden.check('log-stored', stable(store));
  golden.check('log-tapped', stable(tapped));
  golden.check('log-hooked', hooked);
  golden.check('counts', [await usage.counts(), await usage.count(), await usage.logMark()]);
  const mark = await usage.logMark();
  golden.check('clear-mismatch', await usage.clearLog({ expected: { n: mark.n + 1, seq: mark.seq } }));
  golden.check('clear-seq-mismatch', await usage.clearLog({ expected: { n: mark.n, seq: mark.seq - 1 } }));
  golden.check('clear-match', await usage.clearLog({ expected: mark }));
  golden.check('after-clear', [await usage.counts(), stable(store.usageSeq)]);
  await usage.log({ type: 'x' });
  golden.check('clear-unconditional', [await usage.clearLog(), await usage.counts()]);
  golden.check('last-save', usage.lastSave());
});

test('logging past the cap counts what was dropped', async () => {
  reset();
  usage.restoreSession(null);
  store.usageLog = Array.from({ length: 20000 }, (_, i) => (i === 0 ? { id: `old${i}`, type: 'usage_lost', count: 5 } : { id: `old${i}`, type: 'page_view' }));
  await usage.log({ type: 'new_one' }, { type: 'new_two' });
  const list = store.usageLog;
  golden.check('cap', stable({ length: list.length, first: list[0], last: list.at(-1), beforeLast: list.at(-2) }));
});

test('a failed save is reported', async () => {
  reset();
  const set = chrome.storage.local.set;
  chrome.storage.local.set = async () => { throw new Error('QUOTA_BYTES quota exceeded'); };
  const errorLog = console.error;
  console.error = () => {};
  await usage.log({ type: 'lost' });
  console.error = errorLog;
  chrome.storage.local.set = set;
  golden.check('save-error', stable(usage.lastSave()));
  await usage.log({ type: 'saved' });
  golden.check('save-ok-again', usage.lastSave());
});

test('export', async () => {
  reset();
  await usage.saveSettings({ agent: 'EX' });
  await usage.log({ type: 'a' });
  store.usageRejected = [{ id: 'r1', type: 'refused', rejectedBecause: 'x' }];
  const clicks = [];
  const blobs = [];
  globalThis.document = /** @type {any} */ ({ createElement: () => ({ click() { clicks.push({ href: typeof this.href, download: this.download }); } }) });
  const createObjectURL = URL.createObjectURL;
  URL.createObjectURL = (blob) => { blobs.push(blob); return 'blob:x'; };
  const setTimer = globalThis.setTimeout;
  globalThis.setTimeout = /** @type {any} */ ((fn, ms) => setTimer(fn, ms).unref());
  const exported = await usage.exportLog();
  globalThis.setTimeout = setTimer;
  URL.createObjectURL = createObjectURL;
  delete globalThis.document;
  const text = await blobs[0].text();
  golden.check('export', stable({ exported, clicks, data: JSON.parse(text), type: blobs[0].type, settings: store.settings }));
});

/**
 * A stand-in server: `reply(body, url)` returns { status, json } or throws.
 * @param {(body: any, url: string) => { status: number, json?: any } | Promise<never>} reply
 */
function server(reply, requests) {
  globalThis.fetch = /** @type {any} */ (async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    requests.push({ url: String(url), method: init?.method ?? 'GET', auth: init?.headers?.authorization ?? null, events: body?.events?.map((e) => e.type) ?? null, agent: body?.agent, version: body?.version });
    const r = await reply(body, String(url));
    return { ok: r.status >= 200 && r.status < 300, status: r.status, statusText: `status ${r.status}`, json: async () => { if (r.json === undefined) throw new Error('no json'); return r.json; } };
  });
}
const accept = (body) => ({ status: 200, json: { accepted: body.events.length, duplicates: 0, rejected: [] } });

test('upload: off, health checks, batches, refusals, retries, receipts and fates', async () => {
  const outcomes = {};
  const run = async (name, setup, reply, opts) => {
    reset();
    const requests = [];
    await setup();
    server(reply, requests);
    await usage.upload(opts);
    outcomes[name] = stable({ status: usage.lastUpload(), requests, log: (store.usageLog ?? []).map((e) => e.type), rejected: (store.usageRejected ?? []).map((e) => [e.type, e.rejectedBecause]) });
  };
  await run('off', () => usage.saveSettings({ serverUrl: '' }), accept);
  await run('health-ok', () => usage.saveSettings({ serverUrl: 'http://s.test', serverToken: 'tok' }), () => ({ status: 200, json: {} }));
  await run('health-error', () => usage.saveSettings({ serverUrl: 'http://s.test' }), () => ({ status: 503 }));
  await run('health-unreachable', () => usage.saveSettings({ serverUrl: 'http://s.test' }), () => { throw new TypeError('fetch failed'); });
  await run('health-timeout', () => usage.saveSettings({ serverUrl: 'http://s.test' }), () => new Promise(() => {}), { timeoutMs: 20 });
  const fill = async (n, extra = {}) => { await usage.saveSettings({ serverUrl: 'http://s.test', agent: 'UP' }); for (let i = 0; i < n; i++) await usage.log({ type: `e${i}`, ...extra }); };
  await run('sent', () => fill(3), accept);
  await run('refused-some', () => fill(3), (body) => ({ status: 200, json: { accepted: 1, duplicates: 1, rejected: [{ index: 2, error: 'unknown field' }] } }));
  await run('bad-receipt', () => fill(2), () => ({ status: 200, json: { accepted: 5, duplicates: 0, rejected: [] } }));
  await run('server-error', () => fill(2), () => ({ status: 500, json: { error: 'boom' } }));
  await run('server-error-no-json', () => fill(2), () => ({ status: 502 }));
  await run('unreachable', () => fill(2), () => { throw new TypeError('fetch failed'); });
  await run('timeout', () => fill(2), () => new Promise(() => {}), { timeoutMs: 20 });
  let calls413 = 0;
  await run('too-large-split', () => fill(4), (body) => (++calls413 <= 1 ? { status: 413 } : accept(body)));
  await run('one-too-large', () => fill(2), (body) => (body.events[0].type === 'e0' ? { status: 413 } : accept(body)));
  await run('retry-parked', async () => {
    await fill(1);
    store.usageRejected = [
      { id: 'p1', type: 'ai_suggest', rejectedBecause: 'unknown event type "ai_suggest"' },
      { id: 'p2', type: 'newer', rejectedBecause: 'schema newer than server (9 > 8)' },
      { id: 'p3', type: 'bad', rejectedBecause: 'invalid' },
    ];
  }, accept);
  await run('ids-for-old-events', async () => { await fill(0); store.usageLog = [{ type: 'old_no_id' }]; }, accept);
  await run('big-batch', () => fill(0).then(() => { store.usageLog = Array.from({ length: 501 }, (_, i) => ({ id: `b${i}`, type: 'bulk' })); }), accept);
  golden.check('upload', outcomes);

  reset();
  await usage.saveSettings({ serverUrl: 'http://s.test' });
  await usage.log({ type: 'keep' }, { type: 'refuse' }, { type: 'send' });
  const ids = store.usageLog.map((e) => e.id);
  server((body) => ({ status: 200, json: { accepted: 1, duplicates: 0, rejected: [{ index: 1, error: 'no' }] } }), []);
  const [keep] = ids;
  store.usageLog = store.usageLog.filter((e) => e.id !== keep);
  await usage.upload();
  store.usageLog = [{ id: keep, type: 'keep' }];
  golden.check('fates', [await usage.eventFate(keep), await usage.eventFate(ids[1]), await usage.eventFate(ids[2]), await usage.eventFate('nope')]);
});
