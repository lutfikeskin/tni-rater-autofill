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
import { lookup, queryKind, quoteRecord } from '../scripts/lib/control-center/lookup.mjs';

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
      e(session, { type: 'fill_run', run: `run-${session}-${carrier}`, carrier, page: carrier === 'geico' ? 'quote' : 'BusinessOwnerInfo', filled: 1, failed: 0, blockers: 0, blockerList: [] }, agent);
      e(session, { type: 'quote_premium', carrier, page: carrier === 'geico' ? 'quote' : 'CoveragesRates', step: carrier === 'geico' ? 'Quote & Coverages' : null, total, termMonths: 12, dueToday: null, payments: null, payment: null }, agent);
    }
  };
  quote('q-a1', 'TX', [['geico', 1000], ['progressive', 1200]]);
  quote('q-b2', 'TX', [['geico', 3000], ['progressive', 2000]]);
  quote('q-c3', 'FL', [['progressive', 5000]]);
  // The agent changed autofill's answer on the FL quote.
  e('q-c3', { type: 'field_change', carrier: 'progressive', page: 'BusinessOwnerInfo', q: '1A', key: 'ref:Radius', label: 'Radius', kind: 'select', by: 'agent', autofilled: true, vsAutofill: 'different', from: '500 miles', to: '300 miles' });
  // A problem report on the second quote, naming its fill run.
  e('q-b2', { type: 'problem_report', id: 'c0ffee12-0000-4000-8000-0000000000b2', carrier: 'geico', page: 'quote', run: 'run-q-b2-geico', text: 'Radius looks wrong' });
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
  // The page offers each query for the duckdb command line too, whose 2.0 refuses the old `x -> …`
  // lambda that the bundled library still takes.
  for (const [name, a] of Object.entries(ANALYTICS)) assert.doesNotMatch(a.sql, /\w\s*->\s*\w/, `${name}: write a list comprehension, not an arrow lambda`);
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
  // Builds under MIN_N are shown (greyed in the UI), never hidden.
  assert.deepEqual(r.results.versions.rows.map((/** @type {any} */ x) => [x.version, x.n]), [['0.9.40', 3]]);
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
  // An intake loaded and never taken to a carrier: no quote.
  // A problem report whose reference is all digits, like a deal id (deal 20481937 below).
  events.push({ id: '20481937-0000-4000-8000-0000000000c3', t: '2026-11-04T13:00:00Z', receivedAt: '2026-11-04T13:00:01Z', session: 'q-c3', v: '0.9.40', channel: 'store', agent: 'AB', install: 'i1', intakeId: hex('c3'), type: 'problem_report', carrier: 'progressive', page: 'BusinessOwnerInfo', text: 'Radius' });
  events.push({ id: crypto.randomUUID(), t: '2026-11-04T14:00:00Z', receivedAt: '2026-11-04T14:00:01Z', session: 'q-noc', v: '0.9.40', channel: 'store', agent: 'AB', install: 'i1', intakeId: hex('f6'), type: 'intake_loaded', state: 'TX', businessClass: 'Expediter', vehicleTypes: [], counts: {}, coverages: [] });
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
  deals.push({ deal_id: 20481937, category: 0, stage: 'NEW', stage_name: 'Open', stage_semantics: 'process', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-05T00:00:00Z', closed: false });
  deals.push({ deal_id: 5, category: 0, stage: 'NEW', stage_name: 'Open', stage_semantics: 'process', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-05T00:00:00Z', closed: false });
  const deal_intakes = [{ deal_id: 1, file_id: 11, intake_id: hex('a1') }, { deal_id: 5, file_id: 51, intake_id: hex('a7') }];
  await writeWarehouse(file, { events: eventRows(stored), ...rows, deals, deal_stages, deal_intakes, quote_deals, build_info: [{ built_at: '2026-11-15T00:00:00Z', commit: 'test', dirty: false, sources: [dir], events: stored.length, quotes: rows.quotes.length, test_quotes: 1, test_list: 'test', first_event: null, last_event: null, bitrix_pulled_at: '2026-11-15T00:00:00Z', bitrix_since: '2026-08-01T00:00:00Z' }] });
  const r = await runAnalytics(file, { names: ['sales'] });
  const s = r.results.sales.rows[0];
  assert.equal(s.on_a_deal, 4);
  assert.equal(s.sold_after_quote, 2, 'q-a1 (recent) and q-old1 (mature)');
  assert.equal(s.known_60d, 2, 'only q-old1 and q-old2 are 60 days past quote');
  assert.equal(s.sold_60d, 1, 'recent winner q-a1 excluded from mature 60d rate');
  assert.equal(s.sold_60d_pct, 50);
  // The quote lookup by deal: its quotes; a deal no quote used; a PDF on a deal only; a PDF loaded, never quoted.
  const d1 = await lookup(file, '1');
  assert.deepEqual([d1.status, d1.matched, d1.quotes.map((/** @type {any} */ q) => q.session), d1.deals[0].stage_name], ['found', 'deal', ['q-a1'], 'Sold']);
  assert.deepEqual(d1.quotes[0].deals.map((/** @type {any} */ d) => d.deal_id), [1]);
  const d5 = await lookup(file, '5');
  assert.deepEqual([d5.status, d5.deals.map((/** @type {any} */ d) => d.deal_id)], ['on-deal', [5]]);
  const pdf = await lookup(file, hex('a7'));
  assert.deepEqual([pdf.status, pdf.deals.map((/** @type {any} */ d) => d.deal_id)], ['on-deal', [5]]);
  const byA1 = await lookup(file, hex('a1'));
  assert.deepEqual([byA1.status, byA1.deals.map((/** @type {any} */ d) => d.deal_id)], ['found', [1]], 'its quote, and the deal holding the PDF');
  const noc = await lookup(file, hex('f6'));
  assert.deepEqual([noc.status, noc.loaded.map((/** @type {any} */ l) => l.session)], ['loaded', ['q-noc']]);
  assert.equal((await lookup(file, '99')).status, 'unseen');
  assert.equal(d1.also, null, 'a short deal id is no report reference');
  // An 8-digit query that is both a deal id and a problem report's reference: the deal, and the report named beside it.
  const both = await lookup(file, '20481937');
  assert.deepEqual([both.matched, both.status, both.deals.map((/** @type {any} */ d) => d.deal_id), both.also], ['deal', 'on-deal', [20481937], { matched: 'problem report', session: 'q-c3' }]);
  const rec = await quoteRecord(file, 'q-a1');
  assert.deepEqual(rec.sales.map((/** @type {any} */ x) => [x.deal_id, x.client_before, !!x.sold_at]), [[1, false, true]]);
  assert.deepEqual(rec.stages.map((/** @type {any} */ x) => x.stage_name), ['Sold']);
  // The Sales view's queries on the same deals: a client is a deal, and a renewal is kept apart.
  const v = await runAnalytics(file, { names: ['salesWeekly', 'salesStages', 'salesRecent', 'salesOpen', 'salesAgents', 'bitrixSold'] });
  for (const [name, x] of Object.entries(v.results)) assert.equal(x.error, undefined, `${name}: ${x.error}`);
  assert.deepEqual(v.results.salesRecent.rows.map((/** @type {any} */ x) => [x.deal_id, x.session]), [[1, 'q-a1'], [3, 'q-old1']], 'newest sale first, with the quote to open');
  assert.deepEqual(v.results.salesOpen.rows.map((/** @type {any} */ x) => x.deal_id), [2], 'the open deal quoted within 60 days; the lost and sold ones are not');
  assert.equal(v.results.salesAgents.rows[0].n, 4);
  assert.equal(v.results.salesAgents.rows[0].sold, 2);
  assert.deepEqual(v.results.bitrixSold.rows.map((/** @type {any} */ x) => [x.sold, x.quoted_by_tool]), [[1, 1], [1, 1]]);
});

test('pending deal history stays unknown in the quote lookup and out of new-client sales rates', async (t) => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'pending.duckdb');
  const events = history().filter((e) => e.session === 'q-a1');
  await writeWarehouse(file, {
    ...warehouseRows(events), events: eventRows(events),
    deals: [{ deal_id: 7, history_pending: true }],
    quote_deals: [{ session: 'q-a1', deal_id: 7 }],
    build_info: [{ bitrix_pulled_at: '2027-02-01T00:00:00Z' }],
  });
  const [sale] = (await quoteRecord(file, 'q-a1')).sales;
  assert.deepEqual([sale.history_pending, sale.client_before, sale.sold_at], [true, null, null]);
  const sales = (await runAnalytics(file, { names: ['sales'] })).results.sales.rows[0];
  assert.deepEqual([sales.on_a_deal, sales.known_60d, sales.sold_60d_pct], [1, 0, null]);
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

test('topCorrected, leftToAgent and findings tell fixed rules from active or regressed ones', async () => {
  const dir = tmp();
  /** @type {any[]} */
  const events = [];
  let t = Date.parse('2026-11-01T14:00:00Z');
  const push = (/** @type {string} */ session, /** @type {string} */ v, /** @type {object} */ x) => {
    events.push({ id: crypto.randomUUID(), t: new Date(t += 1000).toISOString(), receivedAt: new Date(t + 500).toISOString(), session, v, channel: 'store', agent: 'AB', install: 'i1', intakeId: hex(session.slice(-2).padStart(2, '0')), ...x });
  };
  const addQuote = (/** @type {string} */ session, /** @type {string} */ v, /** @type {string} */ cr, /** @type {{taxCorr: boolean, medCorr: boolean, regCorr: boolean, mobileLeft: boolean, mobileAuto?: boolean, oldOnly?: boolean}} */ opts) => {
    const run = `run-${session}`;
    push(session, v, { type: 'intake_loaded', state: 'TX', businessClass: 'General freight', vehicleTypes: ['Semi Truck'], counts: { drivers: 1, vehicles: 1, trailers: 0 }, coverages: ['autoLiability'] });
    push(session, v, { type: 'page_view', carrier: 'geico', page: 'quote', step: 'Business' });
    push(session, v, { type: 'fill_field', carrier: 'geico', page: 'quote', step: 'Business', run, q: 'Q1', key: 'ref:TaxExemption', label: 'Tax Exemption', controlKind: 'select', result: 'filled', shown: 'Yes', source: 'standard' });
    if (opts.taxCorr) push(session, v, { type: 'field_change', carrier: 'geico', page: 'quote', step: 'Business', q: 'Q1', key: 'ref:TaxExemption', label: 'Tax Exemption', kind: 'select', by: 'agent', autofilled: true, vsAutofill: 'different', from: 'Yes', to: 'No' });
    push(session, v, { type: 'fill_field', carrier: 'geico', page: 'quote', step: 'Business', run, q: 'Q2', key: 'ref:MedPay', label: 'Medical Payments', controlKind: 'select', result: 'filled', shown: '$5,000', source: 'standard' });
    if (opts.medCorr) push(session, v, { type: 'field_change', carrier: 'geico', page: 'quote', step: 'Business', q: 'Q2', key: 'ref:MedPay', label: 'Medical Payments', kind: 'select', by: 'agent', autofilled: true, vsAutofill: 'different', from: '$5,000', to: 'Declined' });
    push(session, v, { type: 'fill_field', carrier: 'geico', page: 'quote', step: 'Business', run, q: 'Q3', key: 'ref:Radius', label: 'Radius', controlKind: 'select', result: 'filled', shown: '500', source: 'intake' });
    if (opts.regCorr) push(session, v, { type: 'field_change', carrier: 'geico', page: 'quote', step: 'Business', q: 'Q3', key: 'ref:Radius', label: 'Radius', kind: 'select', by: 'agent', autofilled: true, vsAutofill: 'different', from: '500', to: '300' });
    if (opts.oldOnly) {
      push(session, v, { type: 'fill_field', carrier: 'geico', page: 'quote', step: 'Business', run, q: 'Q4', key: 'ref:OldField', label: 'Retired Question', controlKind: 'select', result: 'filled', shown: 'Yes', source: 'standard' });
      push(session, v, { type: 'field_change', carrier: 'geico', page: 'quote', step: 'Business', q: 'Q4', key: 'ref:OldField', label: 'Retired Question', kind: 'select', by: 'agent', autofilled: true, vsAutofill: 'different', from: 'Yes', to: 'No' });
    }
    if (opts.mobileLeft) {
      push(session, v, { type: 'fill_field', carrier: 'geico', page: 'quote', step: 'Business', run, q: 'Q5', key: 'ref:MobilePhone', label: 'Is this a mobile phone?', controlKind: 'select', result: 'unfamiliar' });
    } else if (opts.mobileAuto) {
      push(session, v, { type: 'fill_field', carrier: 'geico', page: 'quote', step: 'Business', run, q: 'Q5', key: 'ref:MobilePhone', label: 'Is this a mobile phone?', controlKind: 'select', result: 'filled', shown: 'Yes', source: 'standard' });
    }
    // A manual edit without a fill_field (null carrier_rules): must not beat the real carrier_rules hash for cur_rev.
    push(session, v, { type: 'field_change', carrier: 'geico', page: 'quote', step: 'Business', q: 'Q9', key: 'ref:ManualNote', label: 'Manual Note', kind: 'select', by: 'agent', from: '', to: 'Ok' });
    push(session, v, { type: 'fill_run', carrier: 'geico', page: 'quote', step: 'Business', run, rules: cr, carrierRules: cr, filled: 3, failed: 0, blockers: 0, blockerList: [] });
  };

  // Earlier rules (0.9.9, hash aaaaaaaaaaaa): Tax Exemption 80% (8/10), MedPay 50% (5/10), Radius 0% (0/10), Retired 4/4, Mobile left on 10/10.
  for (let i = 0; i < 10; i++) {
    addQuote(`old-${i.toString(16).padStart(2, '0')}`, '0.9.9', 'aaaaaaaaaaaa', { taxCorr: i < 8, medCorr: i < 5, regCorr: false, mobileLeft: true, oldOnly: i < 4 });
  }
  // Current rules (0.9.10, hash bbbbbbbbbbbb): Tax Exemption 0% (0/10 -> fixed), MedPay 50% (5/10 -> active), Radius 30% (3/10 -> worse), Mobile autofilled 10/10 (fixed).
  for (let i = 0; i < 10; i++) {
    addQuote(`new-${i.toString(16).padStart(2, '0')}`, '0.9.10', 'bbbbbbbbbbbb', { taxCorr: false, medCorr: i < 5, regCorr: i < 3, mobileLeft: false, mobileAuto: true });
  }
  // A straggler quote on older version 0.9.9 arriving AFTER 0.9.10 must not flip current_version back to 0.9.9 (semver 0.9.10 > 0.9.9).
  addQuote('st-99', '0.9.9', 'aaaaaaaaaaaa', { taxCorr: true, medCorr: false, regCorr: false, mobileLeft: true });

  fs.mkdirSync(path.join(dir, 'events'));
  fs.writeFileSync(path.join(dir, 'events', '2026-11-01.jsonl'), events.map((x) => JSON.stringify(x)).join('\n') + '\n');
  const stored = readEvents([dir]);
  const loaded = loadEvents([dir], stored);
  const rows = /** @type {any} */ (warehouseRows(loaded, { testIntakes: [], testAgents: [] }));
  const file = path.join(dir, 'warehouse.duckdb');
  await writeWarehouse(file, { events: eventRows(stored), ...rows, build_info: [{ built_at: new Date().toISOString(), commit: 'test', dirty: false, sources: [dir], events: stored.length, quotes: rows.quotes.length, test_quotes: 0, test_list: 'test', first_event: null, last_event: null, bitrix_pulled_at: null, bitrix_since: null }] });

  const r = await runAnalytics(file, { names: ['topCorrected', 'leftToAgent'] });
  assert.equal(r.ok, true);
  assert.equal(r.results.topCorrected.error, undefined);
  assert.equal(r.results.leftToAgent.error, undefined);

  const byLabel = Object.fromEntries(r.results.topCorrected.rows.map((/** @type {any} */ x) => [x.label, x]));
  assert.equal(byLabel['Tax Exemption'].current_version, '0.9.10', 'semver 0.9.10 beats later straggler on 0.9.9');
  assert.deepEqual([byLabel['Tax Exemption'].earlier_corrected, byLabel['Tax Exemption'].earlier_autofilled, byLabel['Tax Exemption'].now_corrected, byLabel['Tax Exemption'].now_autofilled, byLabel['Tax Exemption'].now_pct, byLabel['Tax Exemption'].status], [9, 11, 0, 10, 0, 'fixed']);
  assert.equal(byLabel['Medical Payments'].status, 'active');
  assert.equal(byLabel['Medical Payments'].now_pct, 50);
  assert.equal(byLabel.Radius.status, 'worse');
  assert.equal(byLabel.Radius.now_pct, 30);
  assert.equal(byLabel['Retired Question'].status, 'not seen now');

  const mobile = r.results.leftToAgent.rows.find((/** @type {any} */ x) => x.label === 'Is this a mobile phone?');
  assert.deepEqual([mobile.earlier_left, mobile.now_left, mobile.now_autofilled, mobile.status], [11, 0, 10, 'fixed']);

  // Findings: Tax Exemption (fixed) must NOT trigger a watch alert, and must appear as info; Medical Payments & Radius trigger watch.
  const fsOut = findings({ analytics: r, ops: { lastReceived: new Date().toISOString(), alerts: [], fills: [] } });
  const watches = fsOut.filter((x) => x.level === 'watch' && x.area === 'rules').map((x) => x.text).join('\n');
  const infos = fsOut.filter((x) => x.level === 'info' && x.area === 'rules').map((x) => x.text).join('\n');
  assert.doesNotMatch(watches, /Tax Exemption/, 'a fixed rule no longer raises a watch finding');
  assert.doesNotMatch(watches, /Retired Question/, 'a rule not seen on current rules no longer raises a watch finding');
  assert.match(watches, /Medical Payments.*50% of quotes on 0\.9\.10 \(5 of 10\)/);
  assert.match(watches, /Radius.*30% of quotes on 0\.9\.10 \(3 of 10\), up from 0% earlier/);
  assert.match(infos, /Tax Exemption.*dropped from 81\.8% \(9 of 11\) to 0% on 0\.9\.10 \(0 of 10\)/);
  assert.match(infos, /Is this a mobile phone\?.*autofill now answers it on 0\.9\.10 \(10 quotes, 0 left; was left to the agent on 11 earlier\)/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('fixed needs evidence: a stray build, another carrier\'s rules or thin earlier numbers never make a rule fixed', async () => {
  const dir = tmp();
  /** @type {any[]} */
  const events = [];
  let t = Date.parse('2026-11-01T14:00:00Z');
  const push = (/** @type {string} */ session, /** @type {string} */ v, /** @type {object} */ x) => {
    events.push({ id: crypto.randomUUID(), t: new Date(t += 1000).toISOString(), receivedAt: new Date(t + 500).toISOString(), session, v, channel: 'store', agent: 'AB', install: 'i1', intakeId: hex(session.slice(-2).padStart(2, '0')), ...x });
  };
  // One GEICO quote: Active (Medical Payments), Fixed (Tax Exemption) and Thin (Radius, asked in 4 earlier quotes only).
  const addQuote = (/** @type {string} */ session, /** @type {string} */ v, /** @type {string} */ rules, /** @type {string} */ carrierRules, /** @type {{med: boolean, tax: boolean, radius?: boolean}} */ o) => {
    const run = `run-${session}`;
    push(session, v, { type: 'intake_loaded', state: 'TX', businessClass: 'General freight', vehicleTypes: ['Semi Truck'], counts: { drivers: 1, vehicles: 1, trailers: 0 }, coverages: ['autoLiability'] });
    push(session, v, { type: 'page_view', carrier: 'geico', page: 'quote', step: 'Business' });
    for (const [q, key, label, changed, present] of /** @type {[string, string, string, boolean, boolean][]} */ ([
      ['Q1', 'ref:MedPay', 'Medical Payments', o.med, true], ['Q2', 'ref:TaxExemption', 'Tax Exemption', o.tax, true], ['Q3', 'ref:Radius', 'Radius', !!o.radius, o.radius !== undefined]])) {
      if (!present) continue;
      push(session, v, { type: 'fill_field', carrier: 'geico', page: 'quote', step: 'Business', run, q, key, label, controlKind: 'select', result: 'filled', shown: 'Yes', source: 'standard' });
      if (changed) push(session, v, { type: 'field_change', carrier: 'geico', page: 'quote', step: 'Business', q, key, label, kind: 'select', by: 'agent', autofilled: true, vsAutofill: 'different', from: 'Yes', to: 'No' });
    }
    push(session, v, { type: 'fill_run', carrier: 'geico', page: 'quote', step: 'Business', run, rules, carrierRules, filled: 3, failed: 0, blockers: 0, blockerList: [] });
  };
  const id = (/** @type {string} */ p, /** @type {number} */ i) => `${p}-${i.toString(16).padStart(2, '0')}`;
  // Earlier rules (hash aaaaaaaaaaaa): Medical Payments 5/10, Tax Exemption 8/10, Radius 3/4.
  for (let i = 0; i < 10; i++) addQuote(id('old', i), '0.9.9', `r-old-${i}`, 'aaaaaaaaaaaa', { med: i < 5, tax: i < 8, ...(i < 4 ? { radius: i < 3 } : {}) });
  // Current GEICO rules (bbbbbbbbbbbb): Medical Payments still 5/10, Tax Exemption 0/10, Radius 0/10. The whole-file
  // fingerprint (rules) differs on every quote, as when another carrier's rules changed between them: GEICO's own doesn't.
  for (let i = 0; i < 10; i++) addQuote(id('new', i), '0.9.10', `r-new-${i}`, 'bbbbbbbbbbbb', { med: i < 5, tax: false, radius: false });
  // One stray quote on a newer build: not enough to make its rules "current".
  addQuote('stray-01', '0.9.11', 'r-stray', 'cccccccccccc', { med: false, tax: false });

  fs.mkdirSync(path.join(dir, 'events'));
  fs.writeFileSync(path.join(dir, 'events', '2026-11-01.jsonl'), events.map((x) => JSON.stringify(x)).join('\n') + '\n');
  const stored = readEvents([dir]);
  const rows = /** @type {any} */ (warehouseRows(loadEvents([dir], stored), { testIntakes: [], testAgents: [] }));
  const file = path.join(dir, 'warehouse.duckdb');
  await writeWarehouse(file, { events: eventRows(stored), ...rows, build_info: [{ built_at: new Date().toISOString(), commit: 'test', dirty: false, sources: [dir], events: stored.length, quotes: rows.quotes.length, test_quotes: 0, test_list: 'test', first_event: null, last_event: null, bitrix_pulled_at: null, bitrix_since: null }] });
  const r = await runAnalytics(file, { names: ['topCorrected'] });
  assert.equal(r.results.topCorrected.error, undefined);
  const by = Object.fromEntries(r.results.topCorrected.rows.map((/** @type {any} */ x) => [x.label, x]));
  assert.equal(by['Medical Payments'].current_version, '0.9.10', 'one quote on a newer build is not the current rules');
  assert.deepEqual([by['Medical Payments'].now_corrected, by['Medical Payments'].now_autofilled, by['Medical Payments'].status], [5, 10, 'active']);
  assert.equal(by['Tax Exemption'].status, 'fixed', 'rules.js differing per quote does not split GEICO\'s rules');
  assert.equal(by['Tax Exemption'].now_autofilled, 10);
  assert.equal(by.Radius.status, '0 so far', 'changed on 3 of 4 earlier quotes is too thin to call fixed');
  const out = findings({ analytics: r, ops: { lastReceived: new Date().toISOString(), alerts: [], fills: [] } });
  const watches = out.filter((x) => x.level === 'watch' && x.area === 'rules').map((x) => x.text).join('\n');
  assert.match(watches, /Medical Payments/);
  assert.doesNotMatch(watches, /Tax Exemption/);
  fs.rmSync(dir, { recursive: true, force: true });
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
  assert.deepEqual(run.stepNames, ['Pull usage log', 'Pull Bitrix deals', 'Rebuild warehouse'], 'each step is named for the bar');
  assert.equal(run.lastMs, null, 'no earlier run to time it by');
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
  const pullRun = runner.start('pull');
  assert.equal(pullRun.status, 'running', 'the next action starts once it exited');
  assert.equal(pullRun.lastMs, null, 'a failed or stopped run is no time to go by');
  children.at(-1).emit('close', 0, null);
  assert.equal(pullRun.status, 'ok');
  const again = runner.start('pull');
  assert.equal(again.lastMs, Date.parse(/** @type {string} */ (pullRun.endedAt)) - Date.parse(pullRun.startedAt), 'the last ok run of the same action');
  assert.deepEqual(again.stepNames, ['Pull usage log']);
  children.at(-1).emit('close', 0, null);
});

test('the page\'s event stream says which step a run is on, for its bar', async () => {
  /** @type {((e: any) => void)|null} */
  let onRun = null;
  const center = /** @type {any} */ ({ on: () => () => {}, runner: { on: (/** @type {any} */ fn) => { onRun = fn; return () => {}; } } });
  const token = 'a'.repeat(48);
  const handle = handler(center, { port: 8790, token });
  /** @type {string[]} */
  const wrote = [];
  const req = Object.assign(new EventEmitter(), { method: 'GET', url: `/api/events?token=${token}`, headers: { host: '127.0.0.1:8790' } });
  const res = /** @type {any} */ ({ writeHead: () => {}, write: (/** @type {string} */ m) => { wrote.push(m); }, end: () => {} });
  await handle(/** @type {any} */ (req), res);
  /** @type {any} */ (onRun)({ run: { id: 'r1', status: 'running', step: 2, steps: 3 }, line: '$ node scripts/bitrix-pull.mjs' });
  req.emit('close');
  const event = wrote.find((m) => m.startsWith('event: run'));
  assert.ok(event, 'a run event was sent');
  assert.deepEqual(JSON.parse(event.split('data: ')[1]), { id: 'r1', status: 'running', step: 2, steps: 3, line: '$ node scripts/bitrix-pull.mjs', done: false });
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
  // The quote lookup: behind the token, and a bad query is the center's 400, not a 500.
  center.lookup = async (/** @type {unknown} */ q) => { if (!queryKind(q)) throw Object.assign(new Error('Give an intake'), { status: 400 }); return { status: 'unseen', q }; };
  center.quote = async (/** @type {string} */ s) => { if (s !== 'q-a1') throw Object.assign(new Error('Not a session id.'), { status: 400 }); return { session: s }; };
  assert.equal((await call('GET', '/api/lookup?q=424242')).status, 401);
  assert.equal((await call('GET', '/api/lookup?q=424242', { 'x-cc-token': token })).status, 200);
  assert.equal((await call('GET', `/api/lookup?q=${encodeURIComponent("x' OR 1=1")}`, { 'x-cc-token': token })).status, 400);
  assert.equal((await call('GET', '/api/quote/q-a1', { 'x-cc-token': token })).status, 200);
  assert.equal((await call('GET', '/api/quote/..%2Fetc', { 'x-cc-token': token })).status, 400);
  center.quote = async () => { throw new Error('IO Error: database is locked\nmore'); };
  const broken = await call('GET', '/api/quote/q-a1', { 'x-cc-token': token });
  assert.equal(broken.status, 500);
  assert.match(JSON.parse(broken.body).error, /^The warehouse could not be read: IO Error: database is locked$/);
});

test('the quote lookup finds a quote by its intake hash, session, fill run or report, and reads what was filled', async () => {
  const { file } = await buildWarehouse();
  assert.deepEqual(queryKind(` ${'A1'.repeat(32)} `), { kind: 'intake', value: 'a1'.repeat(32) });
  assert.deepEqual(queryKind('424242'), { kind: 'deal', value: '424242' });
  assert.equal(queryKind('a b'), null);
  await assert.rejects(lookup(file, "'; DROP TABLE quotes; --"), /intake PDF/);

  const byIntake = await lookup(file, hex('c3'));
  assert.equal(byIntake.status, 'found');
  assert.deepEqual(byIntake.quotes.map((/** @type {any} */ q) => q.session), ['q-c3']);
  assert.equal(byIntake.quotes[0].corrected, 1, 'its one corrected answer');
  assert.deepEqual(byIntake.quotes[0].carriers.map((/** @type {any} */ c) => c.carrier), ['progressive']);
  assert.equal(byIntake.quotes[0].premiums[0].total, 5000);

  const test = await lookup(file, 'q-t9');
  assert.equal(test.quotes[0].is_test, true, 'a test run is found, and marked');
  assert.equal((await lookup(file, hex('ff'))).status, 'unseen');
  assert.equal((await lookup(file, 'no-such-session')).status, 'unseen');
  const byRun = await lookup(file, 'run-q-b2-geico');
  assert.deepEqual([byRun.matched, byRun.quotes[0]?.session], ['fill run', 'q-b2']);
  const byReport = await lookup(file, 'c0ffee12-0000-4000-8000-0000000000b2');
  assert.deepEqual([byReport.matched, byReport.quotes[0]?.session, byReport.quotes[0]?.problems], ['problem report', 'q-b2', 1]);
  const byRef = await lookup(file, 'C0FFEE12');
  assert.deepEqual([byRef.matched, byRef.quotes[0]?.session], ['problem report', 'q-b2'], 'the reference the panel showed the agent');
  assert.equal((await lookup(file, 'a1b2c3d4')).status, 'unseen');
  const b2 = await quoteRecord(file, 'q-b2');
  assert.deepEqual(b2.reports.map((/** @type {any} */ r) => [r.text, r.run?.run, r.run?.filled]), [['Radius looks wrong', 'run-q-b2-geico', 1]]);

  const rec = await quoteRecord(file, 'q-c3');
  const radius = rec.answers.find((/** @type {any} */ a) => a.label === 'Radius');
  assert.deepEqual([radius.filled, radius.value, radius.by, radius.rule, radius.corrected], ['500 miles', '300 miles', 'agent', 'standard', true]);
  assert.equal(rec.quote.state, 'FL');
  assert.ok(rec.timeline.some((/** @type {any} */ t) => t.type === 'field_change'));
  assert.equal(rec.command, 'npm run session -- q-c3');
  await assert.rejects(quoteRecord(file, 'nope'), /no quote/);
  await assert.rejects(quoteRecord(file, '../x'), /Not a session id/);
  await assert.rejects(lookup(path.join(tmp(), 'none.duckdb'), 'q-a1'), /No warehouse/);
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
  for (const columns of [100, 110, 120]) {
    for (const status of ['offline', 'ok', 'unavailable']) {
      const sample = { ...snap, offline: status === 'offline', live: { status, match: 'same' } };
      const small = createScreen({ get: () => sample, motion: false, run: () => {} });
      const frame = createTestApp({ view: small.view, keys: (k) => small.keys(k), columns, rows: 32 });
      frame.settle();
      assert.match(frame.screen()[0], /1 Overview +2 Analytics +3 Usage +4 Server & repo +5 Actions +[●○]/);
    }
  }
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

  // A running action: its bar says the step it is on, and its time; a failed one, where it stopped.
  const started = new Date(Date.now() - 83_000).toISOString();
  snap.runs = [{ id: 'r1', action: 'refresh', label: 'Refresh everything', reach: 'local', status: 'running', startedAt: started, endedAt: null, code: null, step: 2, steps: 3, stepNames: ['Pull usage log', 'Pull Bitrix deals', 'Rebuild warehouse'], lastMs: 95_000, tail: ['$ node scripts/bitrix-pull.mjs'] }];
  app.press('5'); // draws again: the screen redraws on a key or the center's change
  assert.match(shown(), /Step 2 of 3: Pull Bitrix deals/);
  assert.match(shown(), /1:2\d · last time 1:35/);
  assert.match(shown(), /running: Refresh everything 2\/3 · 1:2\d/);
  snap.runs[0] = { ...snap.runs[0], status: 'failed', code: 1, endedAt: new Date().toISOString() };
  app.press('5');
  assert.match(shown(), /Failed at step 2 of 3: Pull Bitrix deals/);
});
