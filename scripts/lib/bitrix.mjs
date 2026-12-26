// TNI's sales from Bitrix24, for the quoting history warehouse (docs/quoting-history-database.md,
// Sales). `npm run bitrix` (scripts/bitrix-pull.mjs) pulls the deals of one pipeline through a
// read-only use of an inbound webhook: each deal's stage, its stage history and a SHA-256 of every
// intake file attached to it. The warehouse joins a quote to its deal when the deal holds the very
// PDF the agent loaded: the hash is the quote's intake_id (src/usage.js). No name, phone, email,
// title, policy number or note is pulled or kept.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

/**
 * What a pull keeps (server-data/bitrix/deals.json).
 * @typedef {{
 *   id: number, category: number|null, stage: string|null, created: string|null, updated: string|null, closed: boolean|null,
 *   opportunity?: number|null, currency?: string|null, sourceId?: string|null, typeId?: string|null,
 *   assignedById?: number|null, contactId?: number|null, closeDate?: string|null, isReturnCustomer?: boolean|null,
 *   boundCarrier?: string|null, boundPremium?: number|null, product?: string|null, policyType?: string|null,
 *   policyCondition?: string|null, customerStatus?: string|null, renewalsCount?: number|null, leadSource?: string|null,
 *   rejectionReason?: string|null, notInterestedReason?: string|null, canceledReason?: string|null,
 *   project?: string|null, isAor?: boolean|null, historyPending?: boolean,
 *   expiredPolicyDealId?: number|null, expirationDate?: string|null, newExpDate?: string|null, hasPolicyNumber?: boolean|null,
 *   intakes: {fileId: number, sha: string|null}[]
 * }} BitrixDeal
 * @typedef {{id: number, deal: number, stage: string|null, at: string|null}} BitrixMove
 * @typedef {{id: string, name: string, semantics: string|null, category: number}} BitrixStage
 * @typedef {{pulledAt: string|null, since: string|null, category: number, intakeFields: string[], stages: BitrixStage[], deals: Record<string, BitrixDeal>, history: Record<string, BitrixMove>}} BitrixState
 */

export const WEBHOOK_FILE = path.join(os.homedir(), '.config', 'tni-rater', 'bitrix-webhook');
// Before the extension logged intake_profile; a first pull starts here unless told otherwise.
export const FIRST_SINCE = '2026-10-01T00:00:00Z';
// Only reading: a method that could change Bitrix is refused before it is sent.
const READ_ONLY = /\.(fields|list|get)$/;

/** The webhook's URL: RATER_BITRIX_WEBHOOK, else ~/.config/tni-rater/bitrix-webhook. It is a credential: never print it. */
export function webhookUrl() {
  const fromEnv = process.env.RATER_BITRIX_WEBHOOK?.trim();
  const url = fromEnv || (fs.existsSync(WEBHOOK_FILE) ? fs.readFileSync(WEBHOOK_FILE, 'utf8').trim() : '');
  return url ? url.replace(/\/?$/, '/') : null;
}

/**
 * A read-only Bitrix REST client on a webhook. Errors name the method, never the URL.
 * @param {string} base  the webhook URL, ending in /
 * @param {typeof fetch} [fetcher]
 */
export function bitrixClient(base, fetcher = fetch) {
  const origin = new URL(base).origin;
  /** @param {string} method @param {object} [params] @returns {Promise<any>} */
  async function call(method, params = {}) {
    if (!READ_ONLY.test(method)) throw new Error(`${method}: not a read method, refused`);
    for (let attempt = 0; attempt < 6; attempt++) {
      const res = await fetcher(`${base}${method}.json`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params) });
      const body = await res.json().catch(() => ({}));
      // Bitrix allows about two calls a second on a webhook.
      if (body.error === 'QUERY_LIMIT_EXCEEDED' || res.status === 503) { await new Promise((r) => setTimeout(r, 1000 * (attempt + 1))); continue; }
      if (!res.ok || body.error) throw new Error(`${method}: HTTP ${res.status} ${body.error ?? ''} ${body.error_description ?? ''}`.trim());
      return body;
    }
    throw new Error(`${method}: Bitrix kept answering that the call limit was reached`);
  }
  /** Every page of a list method. @param {string} method @param {object} [params] @returns {Promise<any[]>} */
  async function all(method, params = {}) {
    const out = [];
    let start = 0;
    for (;;) {
      const b = await call(method, { ...params, start });
      out.push(...(Array.isArray(b.result) ? b.result : b.result?.items ?? []));
      if (b.next === undefined) return out;
      start = b.next;
    }
  }
  /** Each page of a list method as it comes. @param {string} method @param {object} [params] @returns {AsyncGenerator<any[]>} */
  async function* pages(method, params = {}) {
    let start = 0;
    for (;;) {
      const b = await call(method, { ...params, start });
      yield Array.isArray(b.result) ? b.result : b.result?.items ?? [];
      if (b.next === undefined) return;
      start = b.next;
    }
  }
  /** A file's bytes from its machine URL (crm.item's urlMachine, which the webhook opens). @param {string} url */
  async function download(url) {
    const res = await fetcher(url.startsWith('http') ? url : origin + url);
    if (!res.ok) throw new Error(`file download: HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
  return { call, all, pages, download };
}

/**
 * The item API's name for a deal field: UF_CRM_1743591562344 -> ufCrm_1743591562344, UF_CRM_MY_FILE -> ufCrmMyFile.
 * @param {string} name
 */
export function itemFieldName(name) {
  const rest = name.replace(/^UF_CRM_/, '');
  if (/^\d/.test(rest)) return `ufCrm_${rest}`;
  return `ufCrm${rest.toLowerCase().replace(/(^|_)([a-z0-9])/g, (_, __, c) => c.toUpperCase())}`;
}

/**
 * The deal's file fields that hold intakes: a file field whose label says "intake".
 * @param {Record<string, {type?: string, formLabel?: string, listLabel?: string, title?: string}>} fields  crm.deal.fields
 */
export function intakeFields(fields) {
  return Object.entries(fields)
    .filter(([, f]) => f.type === 'file' && /intake/i.test(`${f.formLabel ?? ''} ${f.listLabel ?? ''} ${f.title ?? ''}`))
    .map(([name]) => name);
}

/** @returns {BitrixState} */
export const emptyState = (category = 0) => ({ pulledAt: null, since: null, category, intakeFields: [], stages: [], deals: {}, history: {} });

/** @param {string} file @returns {BitrixState|null} */
export function readBitrixState(file) {
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Written beside the old file and swapped in, so a failed pull leaves the last good one. @param {string} file @param {BitrixState} state */
export function writeBitrixState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(state));
  fs.renameSync(`${file}.tmp`, file);
}

const num = (/** @type {any} */ v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const text = (/** @type {any} */ v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const boolOf = (/** @type {any} */ v) => (typeof v === 'boolean' ? v : v === 'Y' || v === '1' || v === 1 ? true : v === 'N' || v === '0' || v === 0 ? false : null);
const moneyOf = (/** @type {any} */ v) => {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v !== 'string') return null;
  const raw = v.split('|')[0].trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

// Non-PII business/analytics custom fields on TNI's Bitrix deals (maintainer, 2026-12-25):
// strictly enumerations, money, numbers, dates, deal-id links, or presence booleans — never names,
// contacts, titles, policy number strings, or comments.
const EXTRA_FIELD_SPECS = /** @type {const} */ ([
  { key: 'boundCarrier', ids: ['UF_CRM_1670578847414', 'UF_CRM_1760694637'], kind: 'enum' },
  { key: 'boundPremium', ids: ['UF_CRM_1676991837071'], kind: 'money' },
  { key: 'product', ids: ['UF_CRM_1666965114359'], kind: 'enum' },
  { key: 'policyType', ids: ['UF_CRM_1775136078'], kind: 'enum' },
  { key: 'policyCondition', ids: ['UF_CRM_1780381372'], kind: 'enum' },
  { key: 'customerStatus', ids: ['UF_CRM_1782909942'], kind: 'enum' },
  { key: 'renewalsCount', ids: ['UF_CRM_1783942234'], kind: 'int' },
  { key: 'leadSource', ids: ['UF_CRM_1673616944'], kind: 'enum' },
  { key: 'rejectionReason', ids: ['UF_CRM_1787666520'], kind: 'enum' },
  { key: 'notInterestedReason', ids: ['UF_CRM_1670581291'], kind: 'enum' },
  { key: 'canceledReason', ids: ['UF_CRM_1783942300'], kind: 'enum' },
  { key: 'project', ids: ['UF_CRM_1767780336'], kind: 'enum' },
  { key: 'isAor', ids: ['UF_CRM_1669971920826'], kind: 'bool' },
  { key: 'expiredPolicyDealId', ids: ['UF_CRM_1775136112'], kind: 'crm_deal' },
  { key: 'expirationDate', ids: ['UF_CRM_1666787756956'], kind: 'date' },
  { key: 'newExpDate', ids: ['UF_CRM_1666791619566'], kind: 'date' },
]);
const POLICY_NUMBER_FIELDS = ['UF_CRM_1666791591446', 'UF_CRM_1666787742492'];

/**
 * Inspect `crm.deal.fields` and build safe parsers for whichever non-PII custom fields exist.
 * @param {Record<string, any>} fields
 */
export function resolveExtraFields(fields) {
  /** @type {{ key: string, kind: 'enum'|'money'|'int'|'bool'|'crm_deal'|'date', candidates: { apiName: string, enumMap: Map<string, string> | null }[] }[]} */
  const resolved = [];
  /** @type {string[]} */
  const selectNames = [];
  for (const spec of EXTRA_FIELD_SPECS) {
    /** @type {{ apiName: string, enumMap: Map<string, string> | null }[]} */
    const candidates = [];
    for (const id of spec.ids) {
      const f = fields?.[id];
      if (!f || typeof f !== 'object') continue;
      const t = String(f.type ?? '');
      const ok = (spec.kind === 'enum' && t === 'enumeration')
        || (spec.kind === 'money' && (t === 'money' || t === 'double' || t === 'integer'))
        || (spec.kind === 'int' && (t === 'double' || t === 'integer'))
        || (spec.kind === 'bool' && t === 'boolean')
        || (spec.kind === 'crm_deal' && (t === 'crm' || t === 'integer' || t === 'string'))
        || (spec.kind === 'date' && (t === 'date' || t === 'datetime'));
      if (!ok) continue;
      const enumMap = spec.kind === 'enum' && Array.isArray(f.items)
        ? new Map(f.items.map((/** @type {any} */ x) => [String(x.ID), String(x.VALUE ?? '').trim()]).filter(([, v]) => Boolean(v)))
        : null;
      const apiName = itemFieldName(id);
      candidates.push({ apiName, enumMap });
      selectNames.push(apiName);
    }
    if (candidates.length) resolved.push({ key: spec.key, kind: spec.kind, candidates });
  }
  return { resolved, selectNames };
}

/** @param {any} raw @param {'enum'|'money'|'int'|'bool'|'crm_deal'|'date'} kind @param {Map<string, string> | null} enumMap */
function parseExtraValue(raw, kind, enumMap) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (kind === 'enum') {
    const vals = (Array.isArray(raw) ? raw : [raw])
      .map((v) => enumMap?.get(String(v)) ?? null)
      .filter((v) => Boolean(v));
    return vals.length ? [...new Set(vals)].join(', ') : null;
  }
  if (kind === 'money') return moneyOf(raw);
  if (kind === 'int') {
    const n = num(raw);
    return n !== null ? Math.round(n) : null;
  }
  if (kind === 'crm_deal') {
    const first = Array.isArray(raw) ? raw[0] : raw;
    if (first === null || first === undefined) return null;
    const m = /^(?:D_)?(\d+)$/.exec(String(first).trim());
    return m ? Number(m[1]) : null;
  }
  if (kind === 'date') return iso(raw);
  return boolOf(raw);
}

/**
 * Pulls the deals of one pipeline changed since the last pull (less a day, for clocks), with their
 * stage history and intake hashes, into `state`. A file already hashed isn't downloaded again.
 * @param {ReturnType<typeof bitrixClient>} bx
 * @param {BitrixState} state
 * @param {{since?: string|null, now?: Date, skipHistory?: boolean, log?: (msg: string) => void}} [opts]
 * @returns {Promise<{deals: number, files: number, hashed: number, failed: number, moves: number}>}
 */
export async function pullBitrix(bx, state, { since = null, now = new Date(), skipHistory = false, log = () => {} } = {}) {
  const from = since ?? (state.pulledAt ? new Date(Date.parse(state.pulledAt) - 86400000).toISOString() : FIRST_SINCE);
  const fields = (await bx.call('crm.deal.fields')).result;
  const found = intakeFields(fields);
  if (!found.length) throw new Error('No deal file field whose label says "intake": nothing to match quotes with.');
  state.intakeFields = found;
  const prefix = state.category ? `DEAL_STAGE_${state.category}` : 'DEAL_STAGE';
  state.stages = (await bx.all('crm.status.list', { filter: { ENTITY_ID: prefix } })).map((s) => ({
    id: String(s.STATUS_ID), name: String(s.NAME ?? ''), semantics: text(s.EXTRA?.SEMANTICS ?? s.SEMANTICS), category: state.category,
  }));

  const extra = resolveExtraFields(fields);
  const select = [
    'id', 'stageId', 'categoryId', 'createdTime', 'updatedTime', 'closed',
    'opportunity', 'currencyId', 'sourceId', 'typeId', 'assignedById', 'contactId', 'closedate', 'isReturnCustomer',
    ...found.map(itemFieldName),
    ...extra.selectNames,
  ];
  /** @type {Map<number, string>} */
  const known = new Map();
  for (const d of Object.values(state.deals)) for (const f of d.intakes) if (f.sha) known.set(f.fileId, f.sha);
  // A file left without a hash by an earlier pull, on a deal not changed since: listed again by id.
  const retry = Object.values(state.deals).filter((d) => d.intakes.some((f) => !f.sha)).map((d) => d.id);
  let files = 0, hashed = 0, failed = 0;
  /** @type {Set<number>} */
  const ids = new Set();

  // A page's files are downloaded as soon as it is listed: urlMachine links don't last.
  /** @param {any[]} page */
  const take = async (page) => {
    /** @type {{deal: BitrixDeal, fileId: number, url: string}[]} */
    const jobs = [];
    for (const it of page) {
      /** @type {Record<string, any>} */
      const custom = {};
      for (const spec of extra.resolved) {
        let val = null;
        for (const c of spec.candidates) {
          val = parseExtraValue(it[c.apiName], spec.kind, c.enumMap);
          if (val !== null) break;
        }
        if (val !== null) custom[spec.key] = val;
      }
      const opp = num(it.opportunity);
      const assigned = num(it.assignedById);
      const contact = num(it.contactId);
      const previous = state.deals[String(it.id)];
      /** @type {BitrixDeal} */
      const deal = {
        id: Number(it.id), category: num(it.categoryId), stage: text(it.stageId),
        created: text(it.createdTime), updated: text(it.updatedTime), closed: boolOf(it.closed),
        ...(opp !== null && opp > 0 ? { opportunity: opp } : {}),
        ...(text(it.currencyId) ? { currency: text(it.currencyId) } : {}),
        ...(text(it.sourceId) ? { sourceId: text(it.sourceId) } : {}),
        ...(text(it.typeId) ? { typeId: text(it.typeId) } : {}),
        ...(assigned !== null ? { assignedById: Math.round(assigned) } : {}),
        ...(contact !== null && contact > 0 ? { contactId: Math.round(contact) } : {}),
        ...(text(it.closedate) ? { closeDate: text(it.closedate) } : {}),
        ...(boolOf(it.isReturnCustomer) !== null ? { isReturnCustomer: boolOf(it.isReturnCustomer) } : {}),
        ...custom,
        intakes: [],
      };
      if (skipHistory && (!previous || previous.historyPending || previous.updated !== deal.updated)) deal.historyPending = true;
      for (const name of found) {
        for (const f of [it[itemFieldName(name)]].flat()) {
          const fileId = num(f?.id);
          if (fileId === null || deal.intakes.some((x) => x.fileId === fileId)) continue;
          files++;
          const sha = known.get(fileId);
          if (sha) deal.intakes.push({ fileId, sha });
          else if (typeof f.urlMachine === 'string') jobs.push({ deal, fileId, url: f.urlMachine });
          else deal.intakes.push({ fileId, sha: null });
        }
      }
      ids.add(deal.id);
      state.deals[String(deal.id)] = deal;
    }
    let next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const j = jobs[next++];
        try {
          const bytes = await bx.download(j.url);
          j.deal.intakes.push({ fileId: j.fileId, sha: createHash('sha256').update(bytes).digest('hex') });
          hashed++;
        } catch {
          // Kept without a hash, and tried again on the next pull.
          j.deal.intakes.push({ fileId: j.fileId, sha: null });
          failed++;
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
  };

  for await (const page of bx.pages('crm.item.list', { entityTypeId: 2, filter: { '>=updatedTime': from, categoryId: state.category }, select, order: { id: 'ASC' } })) await take(page);
  const changed = ids.size;
  const again = retry.filter((id) => !ids.has(id));
  for (let i = 0; i < again.length; i += 50) {
    for await (const page of bx.pages('crm.item.list', { entityTypeId: 2, filter: { '@id': again.slice(i, i + 50) }, select })) await take(page);
  }
  log(`${changed} deals changed since ${from.slice(0, 10)}, ${again.length} listed again for a missing hash`);
  log(`${files} intake files: ${hashed} downloaded and hashed, ${failed} failed (tried again next time)`);

  // Bitrix evaluates the nonempty policy fields and returns only matching deal IDs.
  const policyFields = POLICY_NUMBER_FIELDS.filter((id) => fields[id]?.type === 'string');
  if (policyFields.length) {
    const hasNumber = { logic: 'OR', ...policyFields.map((id) => ({ [`!=${itemFieldName(id)}`]: '' })) };
    const listed = [...ids];
    for (let i = 0; i < listed.length; i += 50) {
      const batch = listed.slice(i, i + 50);
      const matches = await bx.all('crm.item.list', { entityTypeId: 2, filter: { '@id': batch, 0: hasNumber }, select: ['id'] });
      const present = new Set(matches.map((row) => Number(row.id)));
      for (const id of batch) state.deals[id].hasPolicyNumber = present.has(id);
    }
  }

  let moves = 0;
  if (!skipHistory) {
    // A metadata backfill can introduce deals older than the incremental window.
    for (const deal of Object.values(state.deals)) if (deal.historyPending) ids.add(deal.id);
    const historyIds = [...ids];
    for (let i = 0; i < historyIds.length; i += 50) {
      const rows = await bx.all('crm.stagehistory.list', { entityTypeId: 2, filter: { OWNER_ID: historyIds.slice(i, i + 50) }, select: ['ID', 'OWNER_ID', 'STAGE_ID', 'CREATED_TIME'] });
      for (const r of rows) {
        const id = num(r.ID), deal = num(r.OWNER_ID);
        if (id === null || deal === null) continue;
        state.history[String(id)] = { id, deal, stage: text(r.STAGE_ID), at: text(r.CREATED_TIME) };
        moves++;
      }
    }
    for (const id of historyIds) delete state.deals[id].historyPending;
    state.pulledAt = now.toISOString();
  }
  state.since = state.since && state.since < from ? state.since : from;
  return { deals: changed, files, hashed, failed, moves };
}

/**
 * The warehouse's sales rows from a pull: deals, their stage moves and intake hashes, and which
 * quote went with which deal (its intake PDF's hash on the deal).
 * @param {BitrixState|null} state
 * @param {{session: string, intake_id: string|null}[]} quotes  the warehouse's quotes rows
 */
export function bitrixRows(state, quotes) {
  const rows = { deals: /** @type {object[]} */ ([]), deal_stages: /** @type {object[]} */ ([]), deal_intakes: /** @type {object[]} */ ([]), quote_deals: /** @type {object[]} */ ([]) };
  if (!state) return rows;
  const stages = new Map(state.stages.map((s) => [s.id, s]));
  /** @type {Map<string, Set<number>>} */
  const bySha = new Map();
  for (const d of Object.values(state.deals)) {
    const s = d.stage ? stages.get(d.stage) : null;
    rows.deals.push({
      deal_id: d.id, category: d.category, stage: d.stage, stage_name: s?.name ?? null, stage_semantics: s?.semantics ?? null,
      created_at: iso(d.created), updated_at: iso(d.updated), closed: d.closed, history_pending: !!d.historyPending,
      opportunity: num(d.opportunity), currency: text(d.currency), source_id: text(d.sourceId), type_id: text(d.typeId),
      assigned_by_id: num(d.assignedById) !== null ? Math.round(/** @type {number} */ (num(d.assignedById))) : null,
      contact_id: num(d.contactId) !== null ? Math.round(/** @type {number} */ (num(d.contactId))) : null,
      close_date: iso(d.closeDate), is_return_customer: boolOf(d.isReturnCustomer),
      bound_carrier: text(d.boundCarrier), bound_premium: num(d.boundPremium),
      product: text(d.product), policy_type: text(d.policyType), policy_condition: text(d.policyCondition),
      customer_status: text(d.customerStatus),
      renewals_count: num(d.renewalsCount) !== null ? Math.round(/** @type {number} */ (num(d.renewalsCount))) : null,
      lead_source: text(d.leadSource), rejection_reason: text(d.rejectionReason),
      not_interested_reason: text(d.notInterestedReason), canceled_reason: text(d.canceledReason),
      project: text(d.project), is_aor: boolOf(d.isAor),
      expired_policy_deal_id: num(d.expiredPolicyDealId) !== null ? Math.round(/** @type {number} */ (num(d.expiredPolicyDealId))) : null,
      expiration_date: iso(d.expirationDate), new_exp_date: iso(d.newExpDate),
      has_policy_number: boolOf(d.hasPolicyNumber),
    });
    for (const f of d.intakes) {
      rows.deal_intakes.push({ deal_id: d.id, file_id: f.fileId, intake_id: f.sha });
      if (f.sha) bySha.set(f.sha, (bySha.get(f.sha) ?? new Set()).add(d.id));
    }
  }
  for (const m of Object.values(state.history)) {
    if (!state.deals[String(m.deal)]) continue;
    const s = m.stage ? stages.get(m.stage) : null;
    rows.deal_stages.push({ move_id: m.id, deal_id: m.deal, stage: m.stage, stage_name: s?.name ?? null, stage_semantics: s?.semantics ?? null, moved_at: iso(m.at) });
  }
  for (const q of quotes) {
    for (const deal of bySha.get(String(q.intake_id ?? '').toLowerCase()) ?? []) rows.quote_deals.push({ session: q.session, deal_id: deal, matched_by: 'intake_pdf' });
  }
  return rows;
}

const iso = (/** @type {any} */ v) => {
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
