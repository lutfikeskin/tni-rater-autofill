// @ts-nocheck -- not type-checked yet (audit 2026-11-07, QA-08): fix its errors and take this line out
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DuckDBInstance } from '@duckdb/node-api';
import { loadEvents, readEvents } from '../scripts/lib/events.mjs';
import { TABLES, VIEWS, eventRows, warehouseRows, writeWarehouse } from '../scripts/lib/warehouse.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'warehouse-'));

function profile(over = {}) {
  return {
    business: { state: 'TX', zip3: '752', businessClass: 'General freight', dot: 'blank', mc: 'blank', fein: 'given', dotWithin60Days: true, yearsInBusiness: 0, yearsExperience: 0, ownerDrives: true },
    operations: { whatHaul: 'Dry goods', radiusMiles: 500, vehicleOwnership: 'Owned', personalUse: false, usesEld: true, eldBrand: 'Motive', needSr22: null, filingsRequired: true, filingsWhich: 'MCS-90', hazmat: false, hazPlacard: null, movingState: false, teamDriving: false, canadaLoads: null, equipVehicle: 0 },
    vehicles: [{ type: 'Semi Truck', year: 2019, make: 'Freightliner', model: 'Cascadia', value: 85000 }, { type: 'Pickup Truck', year: 2021, make: 'Ford', model: 'F-350', value: 40000 }],
    trailers: [{ type: 'Dry Van', year: 2018, make: 'Utility', model: null, value: 30000 }],
    trailerInfo: { ownership: 'Owned', hitch: 'Fifth wheel', interchange: false, interchangeLimit: null, equipTrailer: null },
    drivers: [{ age: 41, licenseState: 'TX', cdl: true, cdlYear: 2010, excluded: false, maritalStatus: 'Married', gender: null }],
    coverage: { autoLiability: 'Yes', autoLiabLimit: '$1M CSL', cargo: true, cargoLimit: 100000, cargoDeductible: 1000, gl: false, hasGl: null, glLimit: null, reeferBreakdown: null, ntl: null },
    priorInsurance: [{ type: 'Auto liability', carrier: 'Acme Mutual', limit: '$750,000', expires: '2026-12' }],
    hasClaims: false,
    ...over,
  };
}

// Three quotes and a PDF never taken to a carrier: a client's Progressive quote with two profiles
// (the agent corrected the intake), a quote marked as a test on GEICO, a listed test intake, and
// events of the local test page.
// Each session's intake fingerprint (SHA-256 hex of its PDF in real logs).
const INTAKE = { client: 'c1'.repeat(32), marked: 'a2'.repeat(32), listed: 'b3'.repeat(32), pdfonly: 'd4'.repeat(32), testpage: 'e5'.repeat(32) };
const LISTED = 'b3b3b3b3';

function history() {
  const events = [];
  let t = Date.parse('2026-11-02T14:00:00Z');
  const e = (session, x) => events.push({ id: crypto.randomUUID(), t: new Date(t += 1000).toISOString(), receivedAt: new Date(t + 500).toISOString(), session, v: '0.9.21', channel: 'store', agent: 'AB', install: 'i1', intakeId: INTAKE[session], ...x });
  e('client', { type: 'intake_loaded', state: 'TX', businessClass: 'General freight', vehicleTypes: ['Semi Truck', 'Pickup Truck'], counts: { drivers: 1, vehicles: 2, trailers: 1 }, coverages: ['autoLiability', 'cargo'] });
  e('client', { type: 'intake_profile', ...profile() });
  e('client', { type: 'page_view', carrier: 'progressive', page: 'BusinessOwnerInfo' });
  e('client', { type: 'fill_field', carrier: 'progressive', page: 'BusinessOwnerInfo', run: 'r-client-1', q: '1A', key: 'ref:Policy.PriorCarrier', label: 'Prior carrier?', controlKind: 'select', result: 'filled', shown: 'No', source: 'standard', path: 'priorInsurance' });
  e('client', { type: 'fill_field', carrier: 'progressive', page: 'BusinessOwnerInfo', run: 'r-client-1', q: '1B', key: 'ref:Policy.Radius', label: 'Radius', controlKind: 'select', result: 'filled', shown: '500 miles', source: 'intake', path: 'operations.radiusMiles' });
  e('client', { type: 'fill_field', carrier: 'progressive', page: 'BusinessOwnerInfo', run: 'r-client-1', q: '1C', key: 'ref:Policy.Agent', label: 'Agent Code', result: 'unfamiliar' });
  e('client', { type: 'field_change', carrier: 'progressive', page: 'BusinessOwnerInfo', q: '1A', key: 'ref:Policy.PriorCarrier', label: 'Prior carrier?', kind: 'select', by: 'agent', autofilled: true, vsAutofill: 'different', from: 'No', to: 'Yes' });
  e('client', { type: 'fill_run', carrier: 'progressive', page: 'BusinessOwnerInfo', run: 'r-client-1', rules: '111111111111', carrierRules: '222222222222', blockers: 0, blockerList: [] });
  // The agent fixed the USDOT number in the panel: the last profile is the quote's.
  e('client', { type: 'intake_profile', ...profile({ business: { ...profile().business, dot: 'given', dotWithin60Days: false }, coverage: undefined, dropped: ['coverage'] }) });
  e('client', { type: 'page_view', carrier: 'progressive', page: 'Quote', from: 'BusinessOwnerInfo' });
  e('client', { type: 'fill_run', carrier: 'progressive', page: 'Quote', blockers: 0, blockerList: [] });
  // Rated, then rated again after a coverage change: the last is the quote's.
  e('client', { type: 'quote_premium', carrier: 'progressive', page: 'CoveragesRates', step: null, total: 12000, termMonths: 12, dueToday: null, payments: null, payment: null });
  e('client', { type: 'quote_premium', carrier: 'progressive', page: 'CoveragesRates', step: null, total: 12815, termMonths: 12, dueToday: null, payments: null, payment: null });

  e('marked', { type: 'intake_loaded', test: true, state: 'FL', businessClass: 'Towing', vehicleTypes: ['Tow Truck'], counts: { drivers: 2, vehicles: 1, trailers: 0 }, coverages: [] });
  e('marked', { type: 'page_view', carrier: 'geico', page: 'quote', step: 'Vehicles' });
  e('marked', { type: 'quote_premium', carrier: 'geico', page: 'quote', step: 'Quote & Coverages', total: 101287, termMonths: 12, dueToday: 16908.71, payments: 10, payment: 8437.83 });
  e('listed', { type: 'intake_loaded', state: 'GA', vehicleTypes: [], counts: { drivers: 1, vehicles: 1, trailers: 0 }, coverages: [] });
  e('listed', { type: 'page_view', carrier: 'amwins', page: 'application', step: 'Coverages' });
  // Loaded, never taken to a carrier: no quote.
  e('pdfonly', { type: 'intake_loaded', state: 'NC', vehicleTypes: [], counts: { drivers: 0, vehicles: 0, trailers: 0 }, coverages: [] });
  // The local test page: stored, but no agent's work.
  e('testpage', { type: 'intake_loaded', state: 'MD' });
  e('testpage', { type: 'page_view', carrier: 'test', page: 'index' });
  return events;
}

const query = async (file, sql) => {
  const instance = await DuckDBInstance.create(file, { access_mode: 'READ_ONLY' });
  const db = await instance.connect();
  try { return (await db.runAndReadAll(sql)).getRowObjectsJS(); } finally { db.closeSync(); instance.closeSync(); }
};

test('warehouseRows counts quotes as the reviews do, with the last profile and the final answers', () => {
  const rows = warehouseRows(history(), { testIntakes: [LISTED] });
  const quotes = Object.fromEntries(rows.quotes.map((q) => [q.session, q]));
  // The PDF never taken to a carrier and the local test page aren't quotes.
  assert.deepEqual(Object.keys(quotes).sort(), ['client', 'listed', 'marked']);
  assert.deepEqual(Object.fromEntries(rows.quotes.map((q) => [q.session, q.is_test])), { client: false, marked: true, listed: true });
  const own = warehouseRows(history().map((x) => (x.session === 'client' ? { ...x, agent: 'AD' } : x)), { testIntakes: [LISTED], testAgents: ['AD'] });
  assert.equal(own.quotes.find((q) => q.session === 'client').is_test, true, 'a quote by the maintainer\'s initials is a test run');

  const c = quotes.client;
  assert.equal(c.profile_source, 'event');
  assert.equal(c.dot, 'given', 'the last profile, after the agent fixed the USDOT number');
  assert.equal(c.dot_within_60_days, false);
  assert.equal(c.fein, 'given');
  assert.equal(c.radius_miles, 500);
  assert.equal(c.state, 'TX');
  assert.equal(c.zip3, '752');
  assert.deepEqual(c.profile_dropped, ['coverage']);
  // The server dropped the coverage group: no limits, not "no coverage".
  assert.equal(c.auto_liab_limit, null);
  assert.equal(c.cargo, null);
  assert.deepEqual(c.requested, ['autoLiability', 'cargo']);
  assert.deepEqual(c.vehicle_types, ['Semi Truck', 'Pickup Truck']);
  assert.deepEqual([c.drivers, c.vehicles, c.trailers], [1, 2, 1]);
  assert.equal(c.has_claims, false);
  assert.ok(!('dropped' in c.profile) && !('id' in c.profile), 'the profile column holds the profile only');

  // A quote without a profile keeps the summary logged on load, and nulls for the rest.
  const m = quotes.marked;
  assert.equal(m.profile_source, null);
  assert.equal(m.state, 'FL');
  assert.equal(m.business_class, 'Towing');
  assert.equal(m.dot, null);
  assert.equal(m.hazmat, null);
  assert.deepEqual(m.vehicle_types, ['Tow Truck']);
  assert.deepEqual([m.drivers, m.vehicles, m.trailers], [2, 1, 0]);

  assert.deepEqual(rows.quote_vehicles.map((v) => [v.kind, v.n, v.type, v.year]), [['vehicle', 1, 'Semi Truck', 2019], ['vehicle', 2, 'Pickup Truck', 2021], ['trailer', 1, 'Dry Van', 2018]]);
  assert.deepEqual(rows.quote_drivers, [{ session: 'client', n: 1, age: 41, license_state: 'TX', cdl: true, cdl_year: 2010, excluded: false, marital_status: 'Married', gender: null }]);
  assert.deepEqual(rows.quote_prior_insurance, [{ session: 'client', n: 1, type: 'Auto liability', insurer: 'Acme Mutual', policy_limit: '$750,000', expires: '2026-12', has_coverage: true }]);

  const carriers = Object.fromEntries(rows.quote_carriers.map((q) => [q.session, q]));
  assert.equal(carriers.client.outcome, 'done');
  assert.equal(carriers.client.last_page, 'Quote');
  assert.equal(carriers.marked.outcome, 'stopped');
  assert.equal(carriers.marked.last_page, 'quote › Vehicles');

  const answers = Object.fromEntries(rows.answers.map((a) => [a.label, a]));
  assert.equal(answers['Prior carrier?'].question, 'progressive|BusinessOwnerInfo|ref:Policy.PriorCarrier');
  // No vehicle, driver or trailer (`view`), first row.
  assert.equal(answers['Prior carrier?'].unit, '@1');
  assert.deepEqual(
    ['value', 'answered_by', 'rule_source', 'corrected', 'intake_path'].map((k) => answers['Prior carrier?'][k]),
    ['Yes', 'agent', 'standard', true, 'priorInsurance'],
    "the agent's answer, and the TNI standard it replaced",
  );
  assert.deepEqual(['value', 'answered_by', 'rule_source', 'corrected', 'rules', 'carrier_rules'].map((k) => answers.Radius[k]), ['500 miles', 'autofill', 'intake', false, '111111111111', '222222222222']);
  assert.deepEqual(['value', 'answered_by', 'left_to_agent', 'rules', 'carrier_rules'].map((k) => answers['Agent Code'][k]), [null, null, true, '111111111111', '222222222222']);
});

test('an answer carries the rules of the run that filled it, both fingerprints from the same run', () => {
  const e = (/** @type {object} */ x) => ({ id: crypto.randomUUID(), t: '2026-11-03T14:00:00.000Z', receivedAt: '2026-11-03T14:00:01.000Z', session: 'sess-rules', v: '0.9.40', channel: 'store', agent: 'AB', install: 'i1', intakeId: '1'.repeat(32), ...x });
  const field = { type: 'fill_field', carrier: 'progressive', page: 'BusinessOwnerInfo', q: '1B', key: 'ref:Policy.Radius', label: 'Radius' };
  const events = [
    e({ type: 'intake_loaded', state: 'TX', businessClass: 'General freight', vehicleTypes: ['Semi Truck'], counts: { drivers: 1, vehicles: 1, trailers: 0 }, coverages: ['autoLiability'] }),
    e({ ...field, run: 'r1', controlKind: 'select', result: 'filled', shown: '500 miles', source: 'intake' }),
    e({ type: 'fill_run', carrier: 'progressive', page: 'BusinessOwnerInfo', run: 'r1', rules: '111111111111', carrierRules: '222222222222', blockers: 0, blockerList: [] }),
    // A later run on newer rules only kept what the first run filled: the answer is still the first run's.
    e({ ...field, run: 'r2', controlKind: 'select', result: 'kept' }),
    e({ type: 'fill_run', carrier: 'progressive', page: 'BusinessOwnerInfo', run: 'r2', rules: '333333333333', carrierRules: '444444444444', blockers: 0, blockerList: [] }),
  ];
  const a = /** @type {any} */ (warehouseRows(events, { testIntakes: [], testAgents: [] })).answers.find((/** @type {any} */ x) => x.label === 'Radius');
  assert.deepEqual([a.rules, a.carrier_rules], ['111111111111', '222222222222']);
});

test('a malformed value from an unchecked export becomes null instead of stopping the build', () => {
  const events = history();
  const p = events.find((e) => e.type === 'intake_profile');
  Object.assign(p, { business: { ...p.business, yearsInBusiness: '12', state: 7 }, drivers: [{ age: 1e12, gender: 'MALE' }, 'not a driver'], vehicles: 'none' });
  // The later profile wins; make it the malformed one.
  events.filter((e) => e.type === 'intake_profile')[1].business = p.business;
  const rows = warehouseRows(events);
  const c = rows.quotes.find((q) => q.session === 'client');
  assert.equal(c.years_in_business, null);
  assert.equal(c.state, '7', 'a number as text, never a crash');
  const first = warehouseRows([...events.slice(0, 2), ...events.slice(2).filter((e) => e.type !== 'intake_profile')]);
  const d = first.quote_drivers.filter((x) => x.session === 'client');
  assert.deepEqual(d.map((x) => [x.age, x.gender]), [[null, 'MALE']]);
  assert.equal(first.quote_vehicles.filter((v) => v.session === 'client' && v.kind === 'vehicle').length, 0);
});

test('writeWarehouse builds a DuckDB file whose tables, views and comments follow TABLES', async () => {
  const dir = tmp();
  const file = path.join(dir, 'w.duckdb');
  const events = history();
  const rows = warehouseRows(events, { testIntakes: [LISTED] });
  await writeWarehouse(file, { events: eventRows(events), ...rows, build_info: [{ built_at: '2026-11-03T00:00:00Z', commit: 'abc', dirty: false, sources: ['x'], events: events.length, quotes: 3, test_quotes: 2, test_list: 'list.txt', first_event: null, last_event: null }] });

  const columns = await query(file, 'SELECT table_name, column_name, data_type FROM duckdb_columns() ORDER BY table_name, column_index');
  for (const [name, { columns: want }] of Object.entries(TABLES)) {
    assert.deepEqual(columns.filter((c) => c.table_name === name).map((c) => c.column_name), want.map(([c]) => c), name);
  }
  const comments = await query(file, "SELECT count(*) AS n FROM duckdb_columns() WHERE comment IS NOT NULL AND table_name = 'quote_drivers' AND column_name = 'gender'");
  assert.equal(comments[0].n, 1n);
  const views = await query(file, 'SELECT view_name FROM duckdb_views() WHERE NOT internal');
  assert.deepEqual(views.map((v) => v.view_name).sort(), Object.keys(VIEWS).sort());

  // Every stored event, the local test page's too; only the client's quote in v_quotes.
  assert.equal((await query(file, 'SELECT count(*) AS n FROM events'))[0].n, BigInt(events.length));
  assert.deepEqual((await query(file, 'SELECT session, state, dot, requested, vehicle_types FROM v_quotes')), [{ session: 'client', state: 'TX', dot: 'given', requested: ['autoLiability', 'cargo'], vehicle_types: ['Semi Truck', 'Pickup Truck'] }]);
  const [loaded] = await query(file, "SELECT body->>'state' AS state, typeof(t) AS t FROM events WHERE session = 'client' AND type = 'intake_loaded'");
  assert.deepEqual(loaded, { state: 'TX', t: 'TIMESTAMP WITH TIME ZONE' });
  const [answer] = await query(file, "SELECT answered_by, rule_source, corrected FROM answers WHERE label = 'Prior carrier?'");
  assert.deepEqual(answer, { answered_by: 'agent', rule_source: 'standard', corrected: true });
  // Every premium logged; the last per quote and carrier in v_quote_premium, test runs left out.
  assert.equal((await query(file, 'SELECT count(*) AS n FROM quote_premiums'))[0].n, 3n);
  assert.deepEqual(await query(file, 'SELECT session, carrier, total, term_months FROM v_quote_premium'), [{ session: 'client', carrier: 'progressive', total: 12815, term_months: 12 }]);
  const [profileJson] = await query(file, "SELECT profile->>'$.business.dot' AS dot FROM quotes WHERE session = 'client'");
  assert.equal(profileJson.dot, 'given');
  const [ml] = await query(file, "SELECT session, state, zip3, radius_band, total_fleet_value, min_driver_age, has_cdl_driver, has_prior_insurance, carriers_priced, best_commercial_premium FROM v_ml_features");
  assert.deepEqual([ml.session, ml.state, ml.zip3, ml.radius_band, Number(ml.total_fleet_value), Number(ml.min_driver_age), ml.has_cdl_driver, ml.has_prior_insurance, Number(ml.carriers_priced), ml.best_commercial_premium],
    ['client', 'TX', '752', 'regional', 155000, 41, true, true, 1, 12815]);
  fs.rmSync(dir, { recursive: true, force: true });
});

async function features(t, cases, columns, sales = {}) {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'features.duckdb');
  const events = Object.entries(cases).flatMap(([session, { counts, premiums = [], ...profile }]) => [
    { type: 'intake_loaded', counts },
    { type: 'intake_profile', ...profile },
    { type: 'page_view', carrier: 'progressive', page: 'Drivers' },
    ...premiums.map(([carrier, total, termMonths]) => ({ type: 'quote_premium', carrier, total, termMonths })),
  ].map((e) => ({ ...e, session, id: crypto.randomUUID(), t: '2026-11-01T00:00:00Z' })));
  await writeWarehouse(file, { ...warehouseRows(events), build_info: [{ bitrix_pulled_at: '2026-11-10T00:00:00Z' }], ...sales });
  return query(file, `SELECT session, ${columns} FROM v_ml_features ORDER BY session`);
}

test('a shared PDF keeps its quote but cannot combine a CA loss with a PA sale', async (t) => {
  const rows = await features(t, { shared: {} },
    'deal_id, product_clean, bound_carrier, bound_premium, sold_after_quote, sold_within_60_days, is_pure_net_new_ca', {
      deals: [
        { deal_id: 1, product: 'Commercial Auto', is_aor: false, stage: 'LOSE' },
        { deal_id: 2, product: 'Personal Auto', is_aor: false, stage: 'WON', bound_carrier: 'GEICO', bound_premium: 6000 },
      ],
      quote_deals: [1, 2].map((deal_id) => ({ session: 'shared', deal_id, matched_by: 'intake_pdf' })),
      deal_stages: [{ move_id: 1, deal_id: 2, stage: 'WON', stage_semantics: 'success', moved_at: '2026-11-03T00:00:00Z' }],
    });
  assert.deepEqual(rows, [{ session: 'shared', deal_id: null, product_clean: null, bound_carrier: null,
    bound_premium: null, sold_after_quote: null, sold_within_60_days: null, is_pure_net_new_ca: false }]);
});

test('a backfilled deal without stage history cannot supply a negative outcome even for a mature quote', async (t) => {
  const rows = await features(t, { pending: {} }, 'sold_after_quote, sold_within_60_days, is_pure_net_new_ca', {
    deals: [{ deal_id: 1, product: 'Commercial Auto', is_aor: false, history_pending: true }],
    quote_deals: [{ session: 'pending', deal_id: 1 }],
    build_info: [{ bitrix_pulled_at: '2027-02-01T00:00:00Z' }],
  });
  assert.deepEqual(rows, [{ session: 'pending', sold_after_quote: null, sold_within_60_days: null, is_pure_net_new_ca: false }]);
});

test('history ending before the quote cannot establish new-client status or a loss', async (t) => {
  for (const pulled of [null, '2026-10-31T23:59:59Z']) {
    const rows = await features(t, { recent: {} }, 'client_before, sold_after_quote, is_pure_net_new_ca', {
      deals: [{ deal_id: 1, product: 'Commercial Auto', is_aor: false, history_pending: false }],
      quote_deals: [{ session: 'recent', deal_id: 1 }],
      build_info: [{ bitrix_pulled_at: pulled }],
    });
    assert.deepEqual(rows, [{ session: 'recent', client_before: null, sold_after_quote: null, is_pure_net_new_ca: false }]);
  }
});

test('pending history preserves earlier wins and leaves client status unknown until a negative is supported', async (t) => {
  const sessions = ['complete', 'empty', 'later', 'prior'];
  const rows = await features(t, Object.fromEntries(sessions.map((s) => [s, {}])),
    'client_before, sold_after_quote, is_pure_net_new_ca', {
      deals: sessions.map((session, deal_id) => ({ deal_id, product: 'Commercial Auto', is_aor: false, history_pending: session !== 'complete' })),
      quote_deals: sessions.map((session, deal_id) => ({ session, deal_id })),
      deal_stages: [
        { move_id: 1, deal_id: 2, stage: 'WON', stage_semantics: 'success', moved_at: '2026-11-03T00:00:00Z' },
        { move_id: 2, deal_id: 3, stage: 'WON', stage_semantics: 'success', moved_at: '2026-10-03T00:00:00Z' },
      ],
    });
  assert.deepEqual(rows.map((r) => [r.session, r.client_before, r.sold_after_quote, r.is_pure_net_new_ca]), [
    ['complete', false, false, true], ['empty', null, null, false], ['later', null, true, false], ['prior', true, null, false],
  ]);
});

test('Sold AOR by id or label overrides a missing or false flag, and unknown flags stay unknown', async (t) => {
  const stages = {
    byId: { stage: 'EXECUTING', is_aor: false }, byName: { stage_name: 'Sold AOR', is_aor: false },
    byStage: { stage: 'EXECUTING', stage_name: 'Sold AOR' },
    flagged: { is_aor: true }, normal: { is_aor: false }, unknown: {},
  };
  const rows = await features(t, stages, 'is_aor, is_pure_net_new_ca', {
    deals: Object.values(stages).map((stage, deal_id) => ({ deal_id, product: 'Commercial Auto', ...stage })),
    quote_deals: Object.keys(stages).map((session, deal_id) => ({ session, deal_id })),
  });
  assert.deepEqual(rows.map((r) => [r.session, r.is_aor, r.is_pure_net_new_ca]), [
    ['byId', false, false], ['byName', false, false], ['byStage', null, false],
    ['flagged', true, false], ['normal', false, true], ['unknown', null, false],
  ]);
});

test('prior coverage distinguishes NO POP, no answer, explicit none and a dated policy', async (t) => {
  const rows = await features(t, {
    dated: { priorInsurance: [{ expires: null }, { expires: '2026-12' }] },
    missing: {}, noPop: { priorInsurance: [{ carrier: 'NO POP', expires: null }] },
    none: { priorInsurance: [{ expires: 'none' }] },
  }, 'has_prior_insurance, earliest_prior_expiry');
  assert.deepEqual(rows.map((r) => [r.session, r.has_prior_insurance, r.earliest_prior_expiry]), [
    ['dated', true, '2026-12'], ['missing', null, null], ['noPop', null, null], ['none', false, null],
  ]);
});

test('NO POP needs the rest of the same policy to count toward prior coverage and earliest expiry', async (t) => {
  const complete = { type: 'Commercial Auto', carrier: 'NO POP', limit: '$1M CSL', expires: '2026-12' };
  const partial = { carrier: 'No P.O.P.', expires: '2026-11' };
  const rows = await features(t, {
    complete: { priorInsurance: [complete] },
    dateOnly: { priorInsurance: [{ carrier: 'NO POP', expires: '2026-12' }] },
    missingLimit: { priorInsurance: [{ ...complete, limit: null }] },
    mixed: { priorInsurance: [partial, { carrier: 'Other insurer', expires: '2027-01' }] },
    nonAuto: { priorInsurance: [{ ...complete, type: 'Cargo' }] },
    personal: { priorInsurance: [{ ...complete, type: 'Personal Auto', carrier: 'No proof of prior' }] },
  }, 'has_prior_insurance, earliest_prior_expiry');
  assert.deepEqual(rows.map((r) => [r.session, r.has_prior_insurance, r.earliest_prior_expiry]), [
    ['complete', true, '2026-12'], ['dateOnly', null, null], ['missingLimit', null, null],
    ['mixed', true, '2027-01'], ['nonAuto', null, null], ['personal', true, '2026-12'],
  ]);
});

test('radius bands follow the intake parser for text, unresolved ranges and corrected miles', async (t) => {
  const cases = {
    anywhere: { radius: 'Anywhere' }, area: { radius: '48 contiguous states' }, distance: { radius: 'Long distance' },
    road: { radius: 'Over the road' }, range: { radius: 'OTR 100–500 miles' }, unit: { radius: 'OTR 250 km' },
    corrected: { radius: 'OTR', radiusMiles: 350 }, numeric: { radius: 'Anywhere within 80 miles' },
  };
  const rows = await features(t, Object.fromEntries(Object.entries(cases).map(([k, operations]) => [k, { operations }])), 'radius_band');
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.session, r.radius_band])), {
    anywhere: 'long_haul', area: 'long_haul', distance: 'long_haul', road: 'long_haul',
    range: null, unit: null, corrected: 'regional', numeric: 'local',
  });
});

test('long-haul words and geography apply only without mileage', async (t) => {
  const rows = await features(t, {
    area: { operations: { radius: '48 states' } }, miles: { operations: { radius: 'OTR up to 100 miles', radiusMiles: 100 } },
    other: { operations: { radius: '48 hours' } }, otr: { operations: { radius: 'OTR' } },
    unlimited: { operations: { radius: 'Unlimited' } },
  }, 'radius_band');
  assert.deepEqual(rows.map((r) => [r.session, r.radius_band]), [
    ['area', 'long_haul'], ['miles', 'local'], ['other', null], ['otr', 'long_haul'], ['unlimited', 'long_haul'],
  ]);
});

test('fleet and driver counts use the load for capped or dropped lists and otherwise honor corrections', async (t) => {
  const capped = Array.from({ length: 50 }, () => ({}));
  const counts = { vehicles: 65, drivers: 64, trailers: 63 };
  const rows = await features(t, {
    cap: { counts, vehicles: capped, trailers: capped, drivers: capped },
    dropped: { counts, dropped: ['vehicles', 'drivers'], trailers: [{}] },
    edited: { counts, vehicles: [], drivers: [{}], trailers: [] },
  }, 'vehicle_count, driver_count, trailer_count');
  assert.deepEqual(rows.map((r) => [r.session, r.vehicle_count, r.driver_count, r.trailer_count]), [
    ['cap', 65, 64, 63], ['dropped', 65, 64, 1], ['edited', 0, 1, 0],
  ]);
});

test('commercial premiums are comparable only for the same known term', async (t) => {
  const rows = await features(t, {
    mixed: { premiums: [['progressive', 6000, 6], ['geico', 10000, 12]] },
    same: { premiums: [['progressive', 6000, 6], ['geico', 5800, 6], ['geico-pa', 500, 1]] },
    unknown: { premiums: [['progressive', 500, null], ['geico', 10000, 12]] },
  }, 'progressive_premium, progressive_term_months, geico_premium, geico_term_months, best_commercial_premium, best_commercial_term_months');
  assert.deepEqual(rows.map((r) => [r.session, r.progressive_premium, r.progressive_term_months, r.geico_premium, r.geico_term_months,
    r.best_commercial_premium, r.best_commercial_term_months]), [
    ['mixed', 6000, 6, 10000, 12, null, null], ['same', 6000, 6, 5800, 6, 5800, 6], ['unknown', 500, null, 10000, 12, null, null],
  ]);
});

// The ```sql blocks in a section of docs/quoting-history-database.md.
const docSql = (heading) => {
  const doc = fs.readFileSync(path.join(root, 'docs', 'quoting-history-database.md'), 'utf8');
  const section = doc.split(/^## /m).find((s) => s.startsWith(`${heading}\n`));
  assert.ok(section, `no "## ${heading}" section`);
  return [...section.matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1]);
};

test('the documented historical sales query keeps a genuine sale and excludes its rescue and phantom renewal', async (t) => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'history.duckdb');
  await writeWarehouse(file, {
    deals: [
      { deal_id: 1, stage: '21', is_aor: false },
      { deal_id: 2, stage: 'WON', is_aor: false, policy_type: 'Renewal', expired_policy_deal_id: 1 },
      { deal_id: 3, stage: 'WON', is_aor: false },
      { deal_id: 4, stage: 'EXECUTING', is_aor: false },
    ],
    deal_stages: [[1, 'WON'], [1, '21'], [1, 'WON'], [2, 'WON'], [3, '21'], [3, 'WON'], [4, 'WON']].map(([deal_id, stage], i) => ({
      move_id: i + 1, deal_id, stage, stage_semantics: stage === 'WON' ? 'success' : 'process', moved_at: `2026-10-0${i + 1}T00:00:00Z`,
    })),
  });
  const sql = docSql('Sales').find((s) => /FROM v_deals_clean/i.test(s));
  assert.ok(sql, 'the Sales guide gives an executable historical wins query');
  const wins = await query(file, sql);
  assert.deepEqual(wins.map((r) => r.deal_id), [1]);
});

test("every query in the document's Example SQL runs on the warehouse, and the coverage map's proposed tables fit it", async () => {
  const dir = tmp();
  const file = path.join(dir, 'w.duckdb');
  const events = history();
  await writeWarehouse(file, { events: eventRows(events), ...warehouseRows(events, { testIntakes: [LISTED] }), build_info: [] });
  const examples = docSql('Example SQL');
  assert.ok(examples.length >= 10, `${examples.length} examples`);
  for (const sql of examples) {
    await assert.doesNotReject(query(file, sql), sql);
  }
  // The Sales section's queries run too, on empty sales tables.
  const sales = docSql('Sales');
  assert.equal(sales.length, 3);
  for (const sql of sales) await assert.doesNotReject(query(file, sql), sql);
  // Test runs are left out.
  const months = await query(file, examples[0]);
  assert.deepEqual(months.map((r) => [r.state, Number(r.quotes)]), [['TX', 1]]);

  // The coverage map isn't built: its proposed table and views must still fit the tables they read.
  const proposed = docSql('Design');
  assert.equal(proposed.length, 1);
  const instance = await DuckDBInstance.create(file);
  const db = await instance.connect();
  try {
    await db.run(proposed[0]);
    assert.equal((await db.runAndReadAll('SELECT count(*) FROM unmapped_coverage_questions')).getRows().length, 1);
  } finally { db.closeSync(); instance.closeSync(); }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('npm run warehouse builds the file from a log folder and replaces it on the next run', () => {
  const dir = tmp();
  const data = path.join(dir, 'server-data');
  fs.mkdirSync(path.join(data, 'events'), { recursive: true });
  const events = history();
  fs.writeFileSync(path.join(data, 'events', '2026-11-02.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const list = path.join(dir, 'test-intakes.txt');
  fs.writeFileSync(list, `# test runs\n${LISTED}\n`);
  const out = path.join(data, 'warehouse.duckdb');
  const run = () => spawnSync(process.execPath, [path.join(root, 'scripts', 'warehouse.mjs'), data, '--tests', list, '--out', out], { cwd: dir, encoding: 'utf8' });

  let r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`${events.length} events, 3 quotes \\(2 test runs, left out of v_quotes\\)`));
  assert.ok(fs.existsSync(out));
  assert.ok(!fs.existsSync(`${out}.building`));
  // Its own file isn't read back as usage data.
  r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`${events.length} events, 3 quotes`));

  r = spawnSync(process.execPath, [path.join(root, 'scripts', 'warehouse.mjs'), data, '--tests', path.join(dir, 'missing.txt'), '--out', out], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no such file/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('readEvents keeps every stored event once; loadEvents reads the same events as before', () => {
  const dir = tmp();
  const events = history();
  fs.writeFileSync(path.join(dir, 'a.jsonl'), [...events, events[0]].map((e) => JSON.stringify(e)).join('\n'));
  fs.writeFileSync(path.join(dir, 'b.jsonl'), JSON.stringify({ id: 'r1', t: '2026-11-02T15:00:00Z', session: 'client', carrier: 'progressive', type: 'page_view', page: 'Quote-Reload' }) + '\n'
    + JSON.stringify({ id: 'b1', t: '2026-11-02T15:00:01Z', session: 'client', carrier: 'progressive', type: 'page_view', page: 'blank' }));
  const stored = readEvents([dir]);
  assert.equal(stored.length, events.length + 2);
  assert.equal(stored.find((e) => e.id === 'r1').page, 'Quote-Reload', 'as stored');
  const loaded = loadEvents([dir], stored);
  assert.deepEqual(loaded, loadEvents([dir]));
  assert.equal(loaded.find((e) => e.id === 'r1').page, 'Quote');
  assert.ok(!loaded.some((e) => e.id === 'b1' || e.carrier === 'test'));
  fs.rmSync(dir, { recursive: true, force: true });
});
