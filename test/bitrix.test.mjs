import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DuckDBInstance } from '@duckdb/node-api';
import { bitrixClient, bitrixRows, emptyState, intakeFields, itemFieldName, pullBitrix } from '../scripts/lib/bitrix.mjs';
import { warehouseRows, writeWarehouse } from '../scripts/lib/warehouse.mjs';

const sha = (/** @type {string} */ s) => createHash('sha256').update(s).digest('hex');
const BASE = 'https://tni.example.bitrix24.com/rest/1/secret/';

test('itemFieldName and intakeFields find the deal fields that hold intakes', () => {
  assert.equal(itemFieldName('UF_CRM_1743591562344'), 'ufCrm_1743591562344');
  assert.equal(itemFieldName('UF_CRM_MY_INTAKE_FILE'), 'ufCrmMyIntakeFile');
  assert.deepEqual(intakeFields({
    UF_CRM_1: { type: 'file', formLabel: 'Intakes Submitted file' },
    UF_CRM_2: { type: 'file', listLabel: 'Signed AOR' },
    UF_CRM_3: { type: 'string', formLabel: 'Intake notes' },
  }), ['UF_CRM_1']);
});

/**
 * A Bitrix that answers the methods a pull sends, and records them.
 * @param {{deals: any[], history: any[], files: Record<string, string>}} data
 */
function fakeBitrix(data) {
  /** @type {string[]} */
  const sent = [];
  /** @type {typeof fetch} */
  const fetcher = async (input, init) => {
    const url = String(input);
    const json = (/** @type {any} */ body) => new Response(JSON.stringify(body), { status: 200 });
    if (url.includes('/file/')) {
      sent.push('download');
      const body = data.files[url.split('/file/')[1]];
      return body === undefined ? new Response('gone', { status: 404 }) : new Response(body);
    }
    const method = url.slice(BASE.length).replace(/\.json$/, '');
    sent.push(method);
    const params = JSON.parse(String(init?.body ?? '{}'));
    if (method === 'crm.deal.fields') {
      return json({
        result: {
          UF_CRM_1743591562344: { type: 'file', formLabel: 'Intakes Submitted file' },
          UF_CRM_9: { type: 'file', formLabel: 'Signed AOR' },
          UF_CRM_1670578847414: { type: 'enumeration', formLabel: 'New insurance company', items: [{ ID: '1594', VALUE: 'Progressive' }, { ID: '1596', VALUE: 'Amwins' }] },
          UF_CRM_1676991837071: { type: 'money', formLabel: 'Premium price' },
          UF_CRM_1775136078: { type: 'enumeration', formLabel: 'Policy Type', items: [{ ID: '3504', VALUE: 'First (New)' }, { ID: '3506', VALUE: 'Renewal' }] },
          UF_CRM_1787666520: { type: 'enumeration', formLabel: 'Rejection Reason', items: [{ ID: '3832', VALUE: 'Due to high price' }] },
          UF_CRM_1669971920826: { type: 'boolean', formLabel: 'AOR' },
          UF_CRM_1775136112: { type: 'crm', formLabel: 'Expired Policy' },
          UF_CRM_1666787756956: { type: 'date', formLabel: 'Expiration date' },
          UF_CRM_1666791619566: { type: 'date', formLabel: 'New exp. date' },
          UF_CRM_1666791591446: { type: 'string', formLabel: 'New policy #' },
        },
      });
    }
    if (method === 'crm.status.list') return json({ result: [{ STATUS_ID: 'WON', NAME: 'Sold policy', EXTRA: { SEMANTICS: 'success' } }, { STATUS_ID: '5', NAME: 'Waiting for customer decision', EXTRA: { SEMANTICS: 'process' } }] });
    if (method === 'crm.item.list') {
      // Two pages, as Bitrix sends 50 at a time.
      const page = params.start ? data.deals.slice(1) : data.deals.slice(0, 1);
      return json({ result: { items: page }, ...(params.start ? {} : { next: 1 }) });
    }
    if (method === 'crm.stagehistory.list') return json({ result: { items: data.history.filter((h) => params.filter.OWNER_ID.includes(h.OWNER_ID)) } });
    return json({ error: 'METHOD_NOT_FOUND' });
  };
  return { sent, fetcher };
}

test('pullBitrix keeps stages, history and intake hashes, never downloads a hashed file twice, and only reads', async () => {
  const deals = [
    {
      id: 11, stageId: 'WON', categoryId: 0, createdTime: '2026-11-01T10:00:00+03:00', updatedTime: '2026-11-06T10:00:00+03:00', closed: 'Y',
      opportunity: 14500, currencyId: 'USD', sourceId: 'WEB', typeId: 'SALE', assignedById: 42, contactId: 9001, isReturnCustomer: 'N',
      ufCrm_1670578847414: 1594, ufCrm_1676991837071: '14250.50|USD', ufCrm_1775136078: 3504, ufCrm_1669971920826: 0,
      ufCrm_1666787756956: '2025-11-01T00:00:00Z', ufCrm_1666791619566: '2027-11-06T00:00:00Z', ufCrm_1666791591446: 'POL-SECRET-999',
      title: 'Client Trucking LLC', ufCrm_1743591562344: { id: 501, urlMachine: '/file/501' },
    },
    {
      id: 12, stageId: '5', categoryId: 0, createdTime: '2026-11-02T10:00:00+03:00', updatedTime: '2026-11-02T10:00:00+03:00', closed: 'N',
      ufCrm_1787666520: 3832, ufCrm_1775136112: 'D_11', ufCrm_1743591562344: { id: 502, urlMachine: '/file/missing' },
    },
  ];
  const history = [{ ID: 1, OWNER_ID: 11, STAGE_ID: '5', CREATED_TIME: '2026-11-01T10:00:00+03:00' }, { ID: 2, OWNER_ID: 11, STAGE_ID: 'WON', CREATED_TIME: '2026-11-06T10:00:00+03:00' }];
  const bx = fakeBitrix({ deals, history, files: { 501: 'intake pdf' } });
  const state = emptyState();
  const r = await pullBitrix(bitrixClient(BASE, bx.fetcher), state, { now: new Date('2026-11-16T00:00:00Z') });
  assert.deepEqual(r, { deals: 2, files: 2, hashed: 1, failed: 1, moves: 2 });
  assert.deepEqual(state.intakeFields, ['UF_CRM_1743591562344']);
  assert.deepEqual(state.deals['11'].intakes, [{ fileId: 501, sha: sha('intake pdf') }]);
  assert.deepEqual(state.deals['12'].intakes, [{ fileId: 502, sha: null }], 'a file that failed is kept without a hash');
  assert.equal(state.deals['11'].closed, true);
  assert.equal(state.deals['11'].opportunity, 14500);
  assert.equal(state.deals['11'].boundCarrier, 'Progressive');
  assert.equal(state.deals['11'].boundPremium, 14250.5);
  assert.equal(state.deals['11'].policyType, 'First (New)');
  assert.equal(state.deals['11'].isAor, false);
  assert.equal(state.deals['11'].assignedById, 42);
  assert.equal(state.deals['11'].contactId, 9001);
  assert.equal(state.deals['11'].hasPolicyNumber, true);
  assert.equal(state.deals['11'].newExpDate, '2027-11-06T00:00:00.000Z');
  assert.equal(state.deals['12'].rejectionReason, 'Due to high price');
  assert.equal(state.deals['12'].expiredPolicyDealId, 11);
  assert.ok(!JSON.stringify(state).includes('Client Trucking'), 'no deal title or other client text is kept');
  assert.ok(!JSON.stringify(state).includes('POL-SECRET-999'), 'policy number string itself is never stored');
  assert.ok(bx.sent.every((m) => m === 'download' || /\.(fields|list|get)$/.test(m)), bx.sent.join());

  // The next pull: the hashed file isn't downloaded again; the failed one is tried again.
  const again = fakeBitrix({ deals, history, files: { 501: 'intake pdf', missing: 'late pdf' } });
  const r2 = await pullBitrix(bitrixClient(BASE, again.fetcher), state, { now: new Date('2026-11-17T00:00:00Z') });
  assert.equal(r2.hashed, 1);
  assert.equal(again.sent.filter((m) => m === 'download').length, 1);
  assert.deepEqual(state.deals['12'].intakes, [{ fileId: 502, sha: sha('late pdf') }]);

  // A deal not changed since, whose file still has no hash, is listed again by id.
  state.deals['12'].intakes = [{ fileId: 502, sha: null }];
  const quiet = fakeBitrix({ deals: [], history, files: { missing: 'late pdf' } });
  const listedById = deals.slice(1);
  const byId = /** @type {typeof fetch} */ (async (input, init) => {
    const params = JSON.parse(String(init?.body ?? '{}'));
    if (String(input).endsWith('crm.item.list.json') && params.filter['@id']) {
      assert.deepEqual(params.filter['@id'], [12]);
      return new Response(JSON.stringify({ result: { items: listedById } }));
    }
    return quiet.fetcher(input, init);
  });
  const r3 = await pullBitrix(bitrixClient(BASE, byId), state, { now: new Date('2026-11-18T00:00:00Z') });
  assert.equal(r3.hashed, 1);
  assert.deepEqual(state.deals['12'].intakes, [{ fileId: 502, sha: sha('late pdf') }]);
});

test('bitrixClient refuses a method that could change Bitrix, and its errors never carry the webhook', async () => {
  const bx = bitrixClient(BASE, async () => new Response(JSON.stringify({ error: 'INVALID_CREDENTIALS', error_description: 'bad' }), { status: 401 }));
  await assert.rejects(bx.call('crm.deal.update'), /not a read method/);
  await assert.rejects(bx.call('crm.deal.list'), (err) => err instanceof Error && !err.message.includes('secret') && /crm\.deal\.list: HTTP 401/.test(err.message));
});

test('the warehouse joins quotes to deals by intake PDF and says whether they sold after the quote', async () => {
  const pdf = (/** @type {string} */ name) => sha(`pdf ${name}`);
  const ev = (/** @type {string} */ session, /** @type {string} */ t, extra = {}) => [
    { id: `${session}-l`, type: 'intake_loaded', session, intakeId: pdf(session), t, agent: 'JC', install: 'i1', ...extra },
    { id: `${session}-p`, type: 'page_view', session, intakeId: pdf(session), t, carrier: 'progressive', page: 'Drivers' },
  ];
  const events = [
    ...ev('sold', '2026-11-04T15:00:00Z'), // deal 1: sold two days later
    ...ev('renewal', '2026-11-04T15:00:00Z'), // deal 2: sold last year, not since
    ...ev('old', '2026-08-01T15:00:00Z'), // deal 3: 60 days passed without a sale
    ...ev('young', '2026-11-10T15:00:00Z'), // deal 3 too: too young to say
    ...ev('rescued', '2026-11-04T15:00:00Z'), // deal 4: sold in 2025, auto-expired to 21, rescued back to WON after quote (NOT a new sale!)
    ...ev('phantom', '2026-11-04T15:00:00Z'), // deal 5: auto-spawned Renewal from rescued parent deal 4, marked WON (phantom double-count!)
    ...ev('nodeal', '2026-11-04T15:00:00Z'),
  ];
  const rows = warehouseRows(events, {});
  const state = {
    ...emptyState(), pulledAt: '2026-11-16T00:00:00Z', since: '2026-10-01T00:00:00Z',
    stages: [
      { id: 'WON', name: 'Sold policy', semantics: 'success', category: 0 },
      { id: '17', name: 'Not interested for now', semantics: 'process', category: 0 },
      { id: '21', name: 'Expired & Archived', semantics: 'process', category: 0 },
    ],
    deals: {
      1: { id: 1, category: 0, stage: 'WON', created: '2026-11-01T00:00:00Z', updated: '2026-11-06T00:00:00Z', closed: true, contactId: 77, opportunity: 13200, boundCarrier: 'Progressive', boundPremium: 13200, product: 'Commercial  Auto', policyType: 'First (New)', hasPolicyNumber: true, intakes: [{ fileId: 1, sha: pdf('sold') }] },
      2: { id: 2, category: 0, stage: 'WON', created: '2025-01-01T00:00:00Z', updated: '2026-11-05T00:00:00Z', closed: true, contactId: 77, product: 'Personal Auto', intakes: [{ fileId: 2, sha: pdf('renewal') }] },
      3: { id: 3, category: 0, stage: '17', created: '2026-07-01T00:00:00Z', updated: '2026-11-11T00:00:00Z', closed: false, product: 'Commercial  Auto', notInterestedReason: 'Lost due high price', intakes: [{ fileId: 3, sha: pdf('old') }, { fileId: 4, sha: pdf('young') }, { fileId: 5, sha: null }] },
      4: { id: 4, category: 0, stage: 'WON', created: '2025-05-01T00:00:00Z', updated: '2026-11-12T00:00:00Z', closed: true, boundCarrier: 'Amwins', product: 'Commercial  Auto', policyType: 'First (New)', intakes: [{ fileId: 6, sha: pdf('rescued') }] },
      5: { id: 5, category: 0, stage: 'WON', created: '2026-10-05T19:01:00Z', updated: '2026-11-12T10:05:00Z', closed: true, boundCarrier: 'Amwins', product: 'Commercial  Auto', policyType: 'Renewal', expiredPolicyDealId: 4, intakes: [{ fileId: 7, sha: pdf('phantom') }] },
    },
    history: {
      1: { id: 1, deal: 1, stage: 'WON', at: '2026-11-06T09:00:00Z' },
      2: { id: 2, deal: 2, stage: 'WON', at: '2025-11-20T09:00:00Z' },
      3: { id: 3, deal: 3, stage: '17', at: '2026-08-05T09:00:00Z' },
      4: { id: 4, deal: 4, stage: 'WON', at: '2025-05-10T09:00:00Z' },
      5: { id: 5, deal: 4, stage: '21', at: '2026-10-05T19:00:00Z' },
      6: { id: 6, deal: 4, stage: 'WON', at: '2026-11-12T10:00:00Z' },
      7: { id: 7, deal: 5, stage: 'WON', at: '2026-11-12T10:05:00Z' },
    },
  };
  const sales = bitrixRows(state, /** @type {any[]} */ (rows.quotes));
  assert.deepEqual(sales.quote_deals.map((/** @type {any} */ x) => `${x.session}:${x.deal_id}`).sort(), ['old:3', 'phantom:5', 'renewal:2', 'rescued:4', 'sold:1', 'young:3']);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bitrix-'));
  try {
    const file = path.join(dir, 'w.duckdb');
    await writeWarehouse(file, { ...rows, ...sales, build_info: [{ built_at: '2026-11-16T00:00:00Z', bitrix_pulled_at: state.pulledAt, bitrix_since: state.since }] });
    const instance = await DuckDBInstance.create(file, { access_mode: 'READ_ONLY' });
    const db = await instance.connect();
    const got = (await db.runAndReadAll('SELECT session, deal_id, client_before, had_expired_rescue, is_phantom_renewal, is_pa_ca_contact, days_to_sale, sold_within_60_days, bound_carrier, bound_premium, product_clean, not_interested_reason FROM v_quote_sales ORDER BY session')).getRowObjectsJS();
    const clean = (await db.runAndReadAll('SELECT deal_id, product_clean, ever_real_won, had_expired_rescue, is_phantom_renewal, is_pa_ca_contact, is_clean_new_ca_sale FROM v_deals_clean ORDER BY deal_id')).getRowObjectsJS();
    const ml = (await db.runAndReadAll('SELECT session, is_pure_net_new_ca, sold_after_quote FROM v_ml_features ORDER BY session')).getRowObjectsJS();
    db.closeSync();
    instance.closeSync();
    assert.deepEqual(got.map((r) => [r.session, r.deal_id, r.client_before, r.had_expired_rescue, r.is_phantom_renewal, r.is_pa_ca_contact, r.days_to_sale === null ? null : Number(r.days_to_sale), r.sold_within_60_days, r.bound_carrier, r.bound_premium, r.product_clean, r.not_interested_reason]), [
      ['old', 3, false, false, false, false, null, false, null, null, 'Commercial Auto', 'Lost due high price'],
      ['phantom', 5, false, false, true, false, null, null, 'Amwins', null, 'Commercial Auto', null],
      ['renewal', 2, true, false, false, true, null, null, null, null, 'Personal Auto', null],
      ['rescued', 4, true, true, false, false, null, null, 'Amwins', null, 'Commercial Auto', null],
      ['sold', 1, false, false, false, true, 2, true, 'Progressive', 13200, 'Commercial Auto', null],
      ['young', 3, false, false, false, false, null, null, null, null, 'Commercial Auto', 'Lost due high price'],
    ]);
    assert.deepEqual(clean.map((r) => [r.deal_id, r.product_clean, r.ever_real_won, r.had_expired_rescue, r.is_phantom_renewal, r.is_pa_ca_contact, r.is_clean_new_ca_sale]), [
      [1, 'Commercial Auto', true, false, false, true, true],
      [2, 'Personal Auto', true, false, false, true, false],
      [3, 'Commercial Auto', false, false, false, false, false],
      [4, 'Commercial Auto', true, true, false, false, true],
      [5, 'Commercial Auto', true, false, true, false, false],
    ]);
    assert.deepEqual(ml.map((r) => [r.session, r.is_pure_net_new_ca, r.sold_after_quote]), [
      ['nodeal', false, null],
      ['old', true, false],
      ['phantom', false, false],
      ['renewal', false, false],
      ['rescued', false, false],
      ['sold', true, true],
      ['young', true, false],
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
