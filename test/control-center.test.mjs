// The control center (docs/control-center.md): its analytics against a warehouse built from
// synthetic events, its findings, the usage numbers' test-run handling, the action runner's
// guards, the web page's request checks, the usage server reading, and the terminal screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { loadEvents, readEvents } from '../scripts/lib/events.mjs';
import { eventRows, warehouseRows, writeWarehouse } from '../scripts/lib/warehouse.mjs';
import { ANALYTICS, MIN_N, runAnalytics } from '../scripts/lib/control-center/analytics.mjs';
import { findings } from '../scripts/lib/control-center/findings.mjs';
import { hourOf, opsSummary } from '../scripts/lib/control-center/ops.mjs';
import { ACTIONS, actionList, actionRunner } from '../scripts/lib/control-center/actions.mjs';
import { liveFacts, liveHistory, readLive } from '../scripts/lib/control-center/live.mjs';
import { checksOf } from '../scripts/lib/control-center/github.mjs';
import { centerOptions } from '../scripts/lib/control-center/center.mjs';
import { handler } from '../scripts/control-center.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
const hex = (/** @type {string} */ c) => c.repeat(32);

/**
 * Quotes on GEICO and Progressive with premiums, autofill answers and a correction, plus a test
 * quote (agent initials the test list names) that every number must leave out.
 */
function history() {
  /** @type {any[]} */
  const events = [];
  let t = Date.parse('2026-11-03T14:00:00Z');
  const e = (/** @type {string} */ session, /** @type {object} */ x, agent = 'AB') => events.push({ id: crypto.randomUUID(), t: new Date(t += 60_000).toISOString(), receivedAt: new Date(t + 500).toISOString(), session, v: '0.9.40', channel: 'store', agent, install: agent === 'ZZ' ? 'i-test' : 'i1', intakeId: hex(session.slice(-2)), ...x });
  const quote = (/** @type {string} */ session, /** @type {string} */ state, /** @type {[string, number][]} */ premiums, agent = 'AB') => {
    e(session, { type: 'intake_loaded', state, businessClass: 'Expediter', vehicleTypes: ['Cargo Van'], counts: { drivers: 1, vehicles: 2, trailers: 0 }, coverages: ['autoLiability'] }, agent);
    for (const [carrier, total] of premiums) {
      e(session, { type: 'page_view', carrier, page: carrier === 'geico' ? 'quote' : 'BusinessOwnerInfo', step: carrier === 'geico' ? 'Vehicles' : undefined }, agent);
      e(session, { type: 'fill_field', carrier, page: carrier === 'geico' ? 'quote' : 'BusinessOwnerInfo', q: '1A', key: 'ref:Radius', label: 'Radius', controlKind: 'select', result: 'filled', shown: '500 miles', source: 'standard', path: 'operations.radiusMiles' }, agent);
      e(session, { type: 'fill_run', carrier, page: carrier === 'geico' ? 'quote' : 'BusinessOwnerInfo', filled: 1, failed: 0, blockers: 0, blockerList: [] }, agent);
      e(session, { type: 'quote_premium', carrier, page: carrier === 'geico' ? 'quote' : 'CoveragesRates', step: carrier === 'geico' ? 'Quote & Coverages' : null, total, termMonths: 12, dueToday: null, payments: null, payment: null }, agent);
    }
  };
  quote('q-a1', 'TX', [['geico', 1000], ['progressive', 1200]]);
  quote('q-b2', 'TX', [['geico', 3000], ['progressive', 2000]]);
  quote('q-c3', 'FL', [['progressive', 5000]]);
  // The agent changed autofill's answer on the FL quote.
  e('q-c3', { type: 'field_change', carrier: 'progressive', page: 'BusinessOwnerInfo', q: '1A', key: 'ref:Radius', label: 'Radius', kind: 'select', by: 'agent', autofilled: true, vsAutofill: 'different', from: '500 miles', to: '300 miles' });
  // The maintainer's test quote: priced cheaper than anything, so a leak would show.
  quote('q-t9', 'OH', [['geico', 1], ['progressive', 2]], 'ZZ');
  return events;
}

async function buildWarehouse() {
  const dir = tmp();
  const events = history();
  fs.mkdirSync(path.join(dir, 'events'));
  fs.writeFileSync(path.join(dir, 'events', '2026-11-03.jsonl'), events.map((x) => JSON.stringify(x)).join('\n') + '\n');
  const stored = readEvents([dir]);
  const loaded = loadEvents([dir], stored);
  const rows = /** @type {any} */ (warehouseRows(loaded, { testIntakes: [], testAgents: ['ZZ'] }));
  const file = path.join(dir, 'warehouse.duckdb');
  await writeWarehouse(file, { events: eventRows(stored), ...rows, build_info: [{ built_at: new Date().toISOString(), commit: 'test', dirty: false, sources: [dir], events: stored.length, quotes: rows.quotes.length, test_quotes: rows.quotes.filter((q) => q.is_test).length, test_list: 'test', first_event: null, last_event: null, bitrix_pulled_at: null, bitrix_since: null }] });
  return { dir, file, rows, events };
}

test('every analytic runs on a warehouse, and its numbers match the rows the warehouse was built from', async () => {
  const { file, rows } = await buildWarehouse();
  const r = await runAnalytics(file, { timeZone: 'America/New_York' });
  assert.equal(r.ok, true);
  for (const name of Object.keys(ANALYTICS)) assert.equal(r.results[name].error, undefined, `${name}: ${r.results[name].error}`);
  const overview = r.results.overview.rows[0];
  assert.equal(overview.quotes, 3, 'the test quote is left out');
  assert.equal(overview.test_runs, 1);
  // The funnel per carrier is the warehouse's quote_carriers without test runs, counted in SQL.
  const tests = new Set(rows.quotes.filter((q) => q.is_test).map((q) => q.session));
  for (const f of r.results.funnel.rows) {
    const mine = rows.quote_carriers.filter((x) => x.carrier === f.carrier && !tests.has(x.session));
    assert.equal(f.n, mine.length, f.carrier);
    assert.equal(f.done, mine.filter((x) => x.outcome === 'done').length);
    assert.equal(f.done + f.declined + f.stopped, f.n);
  }
  // Head to head: GEICO lower on one (1000 vs 1200), Progressive on the other (2000 vs 3000).
  assert.deepEqual(r.results.headToHead.rows[0], { n: 2, geico_lower: 1, progressive_lower: 1, tied: 0, geico_lower_pct: 50, median_gap_ratio: 1.35, median_gap_dollars: 600 });
  // Premiums: Progressive's annual premiums 1200, 2000, 5000; per unit over 2 vehicles each.
  const prog = r.results.premiums.rows.find((/** @type {any} */ x) => x.carrier === 'progressive');
  assert.equal(prog.n, 3);
  assert.equal(prog.median, 2000);
  assert.equal(prog.median_per_unit, 1000);
  // One correction of a standard rule among the autofilled answers.
  const std = r.results.ruleSources.rows.find((/** @type {any} */ x) => x.rule_source === 'standard');
  assert.equal(std.corrected, 1);
  assert.equal(std.n, 5, 'five autofilled radius answers on the three quotes');
  // States: two TX quotes, one FL; the test quote's OH is absent.
  assert.deepEqual(r.results.states.rows.map((/** @type {any} */ x) => [x.state, x.n]).sort(), [['FL', 1], ['TX', 2]]);
  // No Bitrix pull: the sales numbers are empty, not zero sales.
  assert.equal(r.results.sales.rows[0].on_a_deal, 0);
  assert.equal(r.results.sales.rows[0].sold_60d_pct, null);
  // Weeks are cut in the time zone asked for, as text.
  assert.match(r.results.weekly.rows[0].week, /^\d{4}-\d{2}-\d{2}$/);
});

test('sales 60-day rate counts only quotes whose full 60 days have passed (no recent-winner bias)', async () => {
  const dir = tmp();
  const events = history(); // quotes on 2026-11-03: q-a1, q-b2, q-c3
  // Add an older quote (2026-09-01) that did not sell, and one that did, with Bitrix pulled 2026-11-15:
  // on 2026-11-15, only the 2026-09-01 quotes are 60 days mature; q-a1 (2026-11-03) sold in 2 days
  // must count in sold_after_quote but NOT inflate sold_60d_pct.
  const old = (/** @type {string} */ s, /** @type {string} */ h) => [
    { id: crypto.randomUUID(), t: '2026-09-01T14:00:00Z', receivedAt: '2026-09-01T14:00:01Z', session: s, v: '0.9.40', channel: 'store', agent: 'AB', install: 'i1', intakeId: hex(h), type: 'intake_loaded', state: 'TX', businessClass: 'Expediter', vehicleTypes: ['Cargo Van'], counts: { drivers: 1, vehicles: 1, trailers: 0 }, coverages: ['autoLiability'] },
    { id: crypto.randomUUID(), t: '2026-09-01T14:01:00Z', receivedAt: '2026-09-01T14:01:01Z', session: s, v: '0.9.40', channel: 'store', agent: 'AB', install: 'i1', intakeId: hex(h), type: 'page_view', carrier: 'geico', page: 'quote', step: 'Vehicles' },
  ];
  events.push(...old('q-old1', 'd4'), ...old('q-old2', 'e5'));
  fs.mkdirSync(path.join(dir, 'events'));
  fs.writeFileSync(path.join(dir, 'events', '2026-11-03.jsonl'), events.map((x) => JSON.stringify(x)).join('\n') + '\n');
  const stored = readEvents([dir]);
  const loaded = loadEvents([dir], stored);
  const rows = /** @type {any} */ (warehouseRows(loaded, { testIntakes: [], testAgents: ['ZZ'] }));
  const deals = [
    { deal_id: 1, category: 0, stage: 'WON', stage_name: 'Sold', stage_semantics: 'success', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-05T00:00:00Z', closed: true },
    { deal_id: 2, category: 0, stage: 'NEW', stage_name: 'Open', stage_semantics: 'process', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-05T00:00:00Z', closed: false },
    { deal_id: 3, category: 0, stage: 'WON', stage_name: 'Sold', stage_semantics: 'success', created_at: '2026-08-30T00:00:00Z', updated_at: '2026-09-10T00:00:00Z', closed: true },
    { deal_id: 4, category: 0, stage: 'LOSE', stage_name: 'Lost', stage_semantics: 'failure', created_at: '2026-08-30T00:00:00Z', updated_at: '2026-09-10T00:00:00Z', closed: true },
  ];
  const deal_stages = [
    { move_id: 1, deal_id: 1, stage: 'WON', stage_name: 'Sold', stage_semantics: 'success', moved_at: '2026-11-05T14:00:00Z' },
    { move_id: 2, deal_id: 3, stage: 'WON', stage_name: 'Sold', stage_semantics: 'success', moved_at: '2026-09-10T14:00:00Z' },
  ];
  const quote_deals = [
    { session: 'q-a1', deal_id: 1, matched_by: 'intake_pdf' },
    { session: 'q-b2', deal_id: 2, matched_by: 'intake_pdf' },
    { session: 'q-old1', deal_id: 3, matched_by: 'intake_pdf' },
    { session: 'q-old2', deal_id: 4, matched_by: 'intake_pdf' },
  ];
  const file = path.join(dir, 'warehouse.duckdb');
  await writeWarehouse(file, { events: eventRows(stored), ...rows, deals, deal_stages, deal_intakes: [], quote_deals, build_info: [{ built_at: '2026-11-15T00:00:00Z', commit: 'test', dirty: false, sources: [dir], events: stored.length, quotes: rows.quotes.length, test_quotes: 1, test_list: 'test', first_event: null, last_event: null, bitrix_pulled_at: '2026-11-15T00:00:00Z', bitrix_since: '2026-08-01T00:00:00Z' }] });
  const r = await runAnalytics(file, { names: ['sales'] });
  const s = r.results.sales.rows[0];
  assert.equal(s.on_a_deal, 4);
  assert.equal(s.sold_after_quote, 2, 'q-a1 (recent) and q-old1 (mature)');
  assert.equal(s.known_60d, 2, 'only q-old1 and q-old2 are 60 days past quote');
  assert.equal(s.sold_60d, 1, 'recent winner q-a1 excluded from mature 60d rate');
  assert.equal(s.sold_60d_pct, 50);
});

test('a missing warehouse is reported, not thrown; a bad time zone name is refused', async () => {
  const r = await runAnalytics(path.join(tmp(), 'none.duckdb'));
  assert.equal(r.ok, false);
  assert.match(r.error ?? '', /npm run warehouse/);
  await assert.rejects(runAnalytics(path.join(tmp(), 'none.duckdb'), { timeZone: "x'; DROP" }), /Not a time zone/);
});

test('findings rest on their counts and never on a group under MIN_N', () => {
  const analytics = { ok: true, results: {
    overview: { rows: [{ deals: 0, built_at: '2026-12-01T00:00:00Z' }] },
    topCorrected: { rows: [
      { carrier: 'amwins', label: 'medical payment', rule_source: 'standard', corrected_quotes: 50, autofilled_quotes: 94, corrected_pct: 53.2 },
      { carrier: 'geico', label: 'tiny', rule_source: 'derived', corrected_quotes: 5, autofilled_quotes: MIN_N - 1, corrected_pct: 55.6 },
    ] },
    headToHead: { rows: [{ n: 4, geico_lower: 3, progressive_lower: 1, tied: 0, median_gap_ratio: 1.2, median_gap_dollars: 100 }] },
    funnel: { rows: [{ carrier: 'geico', n: 346, done: 99, declined: 29, stopped: 218, done_pct: 28.6, declined_pct: 8.4 }] },
    agents: { rows: [{ agent: '(no initials)', n: 30 }, { agent: 'AA', n: 70 }] },
  } };
  const f = findings({ analytics, ops: { lastReceived: '2026-12-01T00:00:00Z', alerts: [], fills: [] }, now: Date.parse('2026-12-01T12:00:00Z') });
  const text = f.map((x) => x.text).join('\n');
  assert.match(text, /AmWINS “medical payment”: agents change autofill's answer on 53\.2% of quotes \(50 of 94\), a standard rule/);
  assert.doesNotMatch(text, /tiny/, 'under MIN_N autofilled quotes: no finding');
  assert.match(text, /Only 4 quotes have annual premiums from both/, 'too few to compare says so instead of a winner');
  assert.match(text, /GEICO declines 8\.4% of the quotes taken to it \(29 of 346\)/);
  assert.match(text, /30 of 100 quotes \(30%\) carry no agent initials/);
  assert.match(text, /No Bitrix deals/);
  // Alerts first.
  const quiet = findings({ ops: { lastReceived: '2026-11-28T00:00:00Z', alerts: [{ kind: 'lost', count: 60 }], fills: [] }, now: Date.parse('2026-12-01T12:00:00Z') });
  assert.equal(quiet[0].level, 'alert');
  assert.match(quiet.map((x) => x.text).join('\n'), /No agent event for 84 hours/);
});

test('the usage numbers leave out the maintainer\'s quotes by their agent: initials', () => {
  const events = history();
  const now = Date.parse('2026-11-04T00:00:00Z');
  const s = opsSummary(events, { now, testAgents: ['ZZ'], timeZone: 'America/New_York' });
  const day = s.totals.find((/** @type {any} */ t) => t.window === '24h');
  assert.equal(day.quotes, 3);
  assert.equal(day.testRuns, 1);
  assert.deepEqual(s.agents.map((/** @type {any} */ a) => a.key), ['AB'], 'the test agent has no row');
  const geico = s.fills.find((/** @type {any} */ f) => f.carrier === 'geico');
  assert.equal(geico.runs, 2, 'two agent quotes on GEICO; the test quote\'s run left out');
  // Every agent quote started on a Tuesday morning in New York.
  const total = s.heat.byWeekdayHour.flat().reduce((a, b) => a + b, 0);
  assert.equal(total, 3);
  assert.deepEqual(hourOf('2026-11-03T14:01:00Z', 'America/New_York'), { weekday: 1, hour: 9 });
});

test('the action runner runs only its own commands, one at a time, and asks a word for the outside', async () => {
  for (const [id, a] of Object.entries(ACTIONS)) {
    for (const argv of a.steps({ dataDir: '/data', tests: '/t.txt' })) {
      if (argv[0] === 'npm') continue;
      assert.equal(argv[0], process.execPath, id);
      assert.ok(fs.existsSync(argv[1]), `${id}: ${argv[1]} exists`);
    }
    assert.equal(a.reach === 'remote', !!a.confirm, `${id}: remote ones ask a word, others don't`);
  }
  assert.ok(actionList().every((a) => !('steps' in a)), 'the screens get no argv');

  /** @type {string[][]} */
  const spawned = [];
  /** @type {any[]} */
  const children = [];
  const spawnImpl = /** @type {any} */ ((/** @type {string} */ cmd, /** @type {string[]} */ args) => {
    spawned.push([cmd, ...args]);
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => child.emit('close', null, 'SIGTERM') });
    children.push(child);
    return child;
  });
  const runner = actionRunner({ dataDir: '/data', tests: null, spawnImpl });
  assert.throws(() => runner.start('rm -rf'), /No such action/);
  assert.throws(() => runner.start('deployServer'), /Type "deploy"/);
  assert.throws(() => runner.start('deployServer', { confirm: 'yes' }), /Type "deploy"/);
  const run = runner.start('refresh');
  assert.throws(() => runner.start('pull'), /still running/);
  children[0].stdout.emit('data', Buffer.from('226720 events\npartial'));
  children[0].emit('close', 0, null);
  assert.equal(run.step, 2, 'the next step started');
  children[1].emit('close', 1, null);
  assert.equal(run.status, 'failed');
  assert.equal(spawned.length, 2, 'a failed step stops the rest');
  assert.ok(run.lines.includes('226720 events') && run.lines.includes('partial'));
  assert.match(run.lines[0], /^\$ node scripts\/logs-pull\.mjs --out \/data$/);
  const deploy = runner.start('deployServer', { confirm: 'deploy' });
  assert.equal(deploy.status, 'running');

  // Stopping waits for the process: nothing else starts until it has exited.
  const deployChild = children.at(-1);
  deployChild.kill = () => {};
  assert.equal(runner.stop(), true);
  assert.equal(deploy.status, 'running', 'still running until the process exits');
  assert.ok(deploy.lines.some((l) => /may have partly completed/.test(l)), 'a remote step says it may have partly happened');
  assert.throws(() => runner.start('pull'), /still running/);
  deployChild.emit('close', 143, null);
  assert.equal(deploy.status, 'stopped');
  assert.ok(deploy.endedAt);
  assert.equal(runner.start('pull').status, 'running', 'the next action starts once it exited');
});

test('the web page answers this computer only, and runs nothing without its token', async () => {
  const runs = /** @type {any[]} */ ([]);
  const center = /** @type {any} */ ({
    snapshot: () => ({ ok: true }),
    on: () => () => {},
    refresh: async () => {},
    runner: { on: () => () => {}, runs: () => runs, stop: () => false, start: (/** @type {string} */ id, /** @type {any} */ o) => { if (id === 'deployServer' && o.confirm !== 'deploy') throw Object.assign(new Error('Type "deploy"'), { status: 428 }); runs.push(id); return { id: 'r1' }; } },
  });
  const token = 'a'.repeat(48);
  const handle = handler(center, { port: 8790, token });
  const call = async (/** @type {string} */ method, /** @type {string} */ url, /** @type {Record<string, string>} */ headers = {}, body = '') => {
    const req = Object.assign(new EventEmitter(), { method, url, headers: { host: '127.0.0.1:8790', ...headers }, [Symbol.asyncIterator]: async function* () { if (body) yield Buffer.from(body); } });
    let status = 0, out = '';
    const res = /** @type {any} */ ({ writeHead: (/** @type {number} */ s) => { status = s; }, end: (/** @type {any} */ b) => { out = String(b ?? ''); }, write: () => {} });
    await handle(/** @type {any} */ (req), res);
    return { status, body: out };
  };
  assert.equal((await call('GET', '/', { host: 'evil.example:8790' })).status, 421);
  const page = await call('GET', '/');
  assert.equal(page.status, 200);
  assert.ok(page.body.includes(token), 'the page carries its token');
  assert.equal((await call('GET', '/api/snapshot')).status, 401);
  assert.equal((await call('GET', '/api/snapshot', { 'x-cc-token': 'b'.repeat(48) })).status, 401);
  assert.equal((await call('GET', '/api/snapshot', { 'x-cc-token': token })).status, 200);
  assert.equal((await call('POST', '/api/actions/serverCheck', { 'x-cc-token': token, origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('POST', '/api/actions/deployServer', { 'x-cc-token': token }, '{}')).status, 428);
  assert.equal((await call('POST', '/api/actions/serverCheck', { 'x-cc-token': token, origin: 'http://127.0.0.1:8790' }, '{}')).status, 202);
  assert.deepEqual(runs, ['serverCheck']);
});

test('the usage server reading: no token, a refusal, a reading, and events per poll across a restart', async () => {
  assert.equal((await readLive({ token: '' })).status, 'no-token');
  const refused = await readLive({ token: 't', fetchImpl: /** @type {any} */ (async () => ({ ok: false, status: 401 })) });
  assert.equal(refused.status, 'refused');
  const metrics = (/** @type {string} */ startedAt, /** @type {number} */ accepted) => ({ startedAt, uptimeS: 60, requests: { '/v1/events': { 200: 9, 500: 1 } }, exceptions: 1, events: { accepted, duplicates: 0, rejected: 0, withDropped: 0, lastStoredAt: null }, rejects: {}, disk: { freeMB: 900, guardMB: 500 }, luna: { day: '2026-12-08', requests: 4, inputTokens: 600, outputTokens: 400, limit: 10, budget: 2000 } });
  const reading = (/** @type {any} */ m) => readLive({ token: 't', fetchImpl: /** @type {any} */ (async () => ({ ok: true, json: async () => ({ ok: true, server: 'abc', events: 5, metrics: m }) })) });
  const h = liveHistory();
  h.add(await reading(metrics('s1', 10)));
  h.add(await reading(metrics('s1', 25)));
  h.add(await reading(metrics('s2', 3)));
  assert.deepEqual(h.points().map((p) => p.accepted), [null, 15, null], 'a restart starts the counters again: no number across it');
  const f = liveFacts(await reading(metrics('s1', 10)));
  assert.equal(f?.errors, 1);
  assert.equal(f?.requests, 10);
  assert.equal(f?.luna?.tokens, 1000, 'input and output tokens, as the server weighs its budget');
  assert.equal(f?.luna?.tokenShare, 0.5);
  assert.equal(checksOf([{ conclusion: 'SUCCESS' }, { status: 'IN_PROGRESS' }]), 'running');
  assert.equal(checksOf([{ conclusion: 'SUCCESS' }, { conclusion: 'FAILURE' }]), 'failing');
});

test('options: a bad time zone or a flag without its value is refused', () => {
  assert.throws(() => centerOptions(['--tz', 'Mars/Olympus']), /not a time zone/);
  assert.throws(() => centerOptions(['--data']), /needs a value/);
  assert.equal(centerOptions(['--offline']).offline, true);
  assert.equal(centerOptions([]).dataDir, path.join(root, 'server-data'));
});

const node24 = Number(process.versions.node.split('.')[0]) >= 24;
test('the terminal screen draws the snapshot\'s numbers and runs an outside command only with its word', { skip: !node24 && 'tui needs Node 24' }, async () => {
  const { createTestApp } = await import('tui');
  const { createScreen } = await import('../scripts/lib/control-center/tui-view.mjs');
  const { file } = await buildWarehouse();
  const analytics = await runAnalytics(file);
  const snap = {
    timeZone: 'America/New_York', offline: true, live: null, liveFacts: null, liveHistory: [], github: null, errors: {}, runs: [],
    ops: { totals: [{ window: '24h', quotes: 43 }, { window: '7d', quotes: 197, answersFilled: 8325, corrected: 240 }, { window: '30d', quotes: 487 }], daily: [{ day: '2026-11-09', quotes: 3 }, { day: '2026-11-10', quotes: 9 }], fills: [], activity: [], heat: { timeZone: 'America/New_York', days: 30, byWeekdayHour: Array.from({ length: 7 }, () => Array(24).fill(0)) }, log: { pulledAt: null } },
    analytics, findings: [{ level: 'alert', area: 'usage', text: 'GEICO /quote reads as changed on 2 computers.' }],
    actions: actionList(),
  };
  /** @type {[string, string|undefined][]} */
  const ran = [];
  const screen = createScreen({ get: () => snap, motion: false, run: (id, confirm) => ran.push([id, confirm]) });
  const app = createTestApp({ view: screen.view, keys: (k) => screen.keys(k), columns: 140, rows: 40 });
  app.settle();
  const shown = () => app.screen().join('\n');
  assert.match(shown(), /CONTROL CENTER/);
  assert.match(shown(), /7d 197 · 30d 487/);
  assert.match(shown(), /GEICO \/quote reads as changed/);
  app.press('2');
  app.settle();
  assert.match(shown(), /How quotes end, per carrier/);
  for (let i = 0; i < 7; i++) app.press('down');
  app.settle();
  assert.match(shown(), /GEICO and Progressive on the same quote/);
  assert.match(shown(), /GEICO lower 1/);
  assert.match(shown(), /Fewer than 10 quotes/);
  app.press('5');
  // The last command listed is Deploy usage server (outside): Enter asks for its word.
  for (let i = 0; i < 20; i++) app.press('down');
  app.press('enter');
  app.settle();
  assert.match(shown(), /Type “deploy”/);
  app.type('nope');
  app.press('enter');
  assert.deepEqual(ran, [], 'a wrong word runs nothing');
  app.press('enter');
  app.type('deploy');
  app.press('enter');
  assert.deepEqual(ran, [['deployServer', 'deploy']]);
});
