// The control center's quote lookup (docs/control-center.md): every record the warehouse holds of one
// quote, found by its intake PDF's SHA-256 (the page hashes the file and sends only that), a Bitrix
// deal id, a usage session id, a fill run id, or a problem report's event id or the 8-character
// reference the panel showed the agent. For a quote it gives
// what was filled and by whom (finalAnswers on the session's own events: autofill's answer, the
// final one, the agent's changes), what the fill could not do, the problem reports, the carriers'
// outcomes and premiums, the deal and its stages, and the timeline `npm run session` prints.
//
// It reads the warehouse only (server-data/warehouse.duckdb, read-only, opened per request with
// bound parameters), so a quote newer than its build isn't there yet: the answer says when it was
// built. Typed text is never logged, so a text answer has no value here, only whether it matched
// the intake.

import fs from 'node:fs';
import { problemJoin, sessionTimeline } from '../session.mjs';
import { plain } from './analytics.mjs';

/** What a lookup can be given, and how it is read. */
const INTAKE = /^[0-9a-f]{64}$/i;
const DEAL = /^\d{1,12}$/;
const ID = /^[\w-]{1,80}$/;

/**
 * What a query names, or null when it is none of them.
 * @param {unknown} q
 * @returns {{kind: 'intake'|'deal'|'id', value: string} | null}
 */
export function queryKind(q) {
  const s = typeof q === 'string' ? q.trim() : '';
  if (INTAKE.test(s)) return { kind: 'intake', value: s.toLowerCase() };
  if (DEAL.test(s)) return { kind: 'deal', value: s };
  if (ID.test(s)) return { kind: 'id', value: s };
  return null;
}

/** A usage session id as the page may ask for it. */
export const isSessionId = (/** @type {unknown} */ s) => typeof s === 'string' && ID.test(s);

// One row per quote, with its carriers, last premiums and deals. `where` uses $1.
const QUOTES_SQL = (/** @type {string} */ where) => `SELECT q.session, q.intake_id, q.agent, q.started_at, q.last_at, q.version, q.channel, q.is_test,
    q.state, q.business_class, q.drivers, q.vehicles, q.trailers,
    (SELECT list(struct_pack(carrier := c.carrier, outcome := c.outcome, last_page := c.last_page, logins := c.logins) ORDER BY c.first_at) FROM quote_carriers c WHERE c.session = q.session) AS carriers,
    (SELECT list(struct_pack(carrier := p.carrier, total := p.total, term_months := p.term_months)) FROM (
      SELECT carrier, arg_max(total, quoted_at) AS total, arg_max(term_months, quoted_at) AS term_months FROM quote_premiums WHERE session = q.session GROUP BY 1) p) AS premiums,
    (SELECT list(struct_pack(deal_id := d.deal_id, stage_name := d.stage_name, stage_semantics := d.stage_semantics)) FROM quote_deals qd JOIN deals d USING (deal_id) WHERE qd.session = q.session) AS deals,
    (SELECT count(*) FROM answers a WHERE a.session = q.session AND a.corrected) AS corrected,
    (SELECT count(*) FROM events e WHERE e.session = q.session AND e.type = 'problem_report') AS problems
  FROM quotes q WHERE ${where} ORDER BY q.started_at DESC LIMIT 50`;

const BUILD_SQL = 'SELECT built_at, last_event, bitrix_pulled_at, bitrix_since FROM build_info LIMIT 1';

/**
 * Runs `fn` on a read-only connection to the warehouse, closed after.
 * @template T
 * @param {string} file
 * @param {(read: (sql: string, values?: any[]) => Promise<any[]>) => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function withWarehouse(file, fn) {
  if (!fs.existsSync(file)) throw Object.assign(new Error('No warehouse: run Refresh everything (Actions) first.'), { status: 404 });
  const { DuckDBInstance } = await import('@duckdb/node-api');
  const instance = await DuckDBInstance.create(file, { access_mode: 'READ_ONLY' });
  const db = await instance.connect();
  try {
    const read = async (/** @type {string} */ sql, /** @type {any[]} */ values = []) => (await db.runAndReadAll(sql, values)).getRowObjectsJS().map((r) => /** @type {any} */ (plain(r)));
    return await fn(read);
  } finally {
    db.closeSync();
    instance.closeSync();
  }
}

/**
 * The quotes a query names, and what to say when there are none.
 * status: found (quotes, test runs marked), loaded (the intake was loaded but never taken to a
 * carrier), on-deal (the PDF is on a Bitrix deal but no quote used it), unseen (not in this warehouse).
 * also: the problem report an 8-digit query names besides the deal it was read as.
 * @param {string} file  the warehouse
 * @param {unknown} q
 */
export async function lookup(file, q) {
  const kind = queryKind(q);
  if (!kind) throw Object.assign(new Error('Give an intake PDF, its SHA-256, a Bitrix deal id, or a session, fill run or problem report id.'), { status: 400 });
  return withWarehouse(file, async (read) => {
    const build = (await read(BUILD_SQL))[0] ?? null;
    /** @type {any[]} */
    let quotes = [];
    /** @type {any[]} */
    let deals = [];
    /** @type {any[]} */
    let loaded = [];
    /** @type {string|null} */
    let matched = null;
    if (kind.kind === 'intake') {
      quotes = await read(QUOTES_SQL('q.intake_id = $1'), [kind.value]);
      deals = await read(`SELECT DISTINCT d.deal_id, d.stage_name, d.stage_semantics, d.updated_at FROM deal_intakes di JOIN deals d USING (deal_id) WHERE di.intake_id = $1 ORDER BY d.updated_at DESC LIMIT 20`, [kind.value]);
      if (!quotes.length) loaded = await read(`SELECT session, min(t) AS loaded_at, any_value(agent) AS agent, any_value(version) AS version FROM events WHERE intake_id = $1 AND session IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 20`, [kind.value]);
      matched = 'intake';
    } else if (kind.kind === 'deal') {
      deals = await read(`SELECT deal_id, stage_name, stage_semantics, updated_at FROM deals WHERE deal_id = $1`, [Number(kind.value)]);
      quotes = await read(QUOTES_SQL('q.session IN (SELECT session FROM quote_deals WHERE deal_id = $1)'), [Number(kind.value)]);
      matched = 'deal';
    }
    if (kind.kind === 'id' || (kind.kind === 'deal' && !quotes.length && !deals.length)) {
      // A session id; else the session of a fill run or of an event (a problem report).
      quotes = await read(QUOTES_SQL('q.session = $1'), [kind.value]);
      matched = 'session';
      if (!quotes.length) {
        // The panel shows an agent a problem report's reference: its event id's first 8 characters, in capitals.
        const ref = /^[0-9a-f]{8}$/i.test(kind.value) ? kind.value.toLowerCase() : null;
        const owner = (await read(`SELECT session, type FROM events WHERE (id = $1 OR json_extract_string(body, '$.run') = $1) AND session IS NOT NULL LIMIT 1`, [kind.value]))[0]
          ?? (ref ? (await read(`SELECT session, type FROM events WHERE type = 'problem_report' AND starts_with(lower(id), $1) AND session IS NOT NULL ORDER BY t DESC LIMIT 1`, [ref]))[0] : undefined);
        if (owner) {
          quotes = await read(QUOTES_SQL('q.session = $1'), [owner.session]);
          matched = owner.type === 'problem_report' ? 'problem report' : owner.type === 'fill_run' || owner.type === 'fill_field' ? 'fill run' : 'event';
          if (!quotes.length) loaded = await read(`SELECT session, min(t) AS loaded_at, any_value(agent) AS agent, any_value(version) AS version FROM events WHERE session = $1 GROUP BY 1`, [owner.session]);
        } else {
          loaded = await read(`SELECT session, min(t) AS loaded_at, any_value(agent) AS agent, any_value(version) AS version FROM events WHERE session = $1 GROUP BY 1`, [kind.value]);
        }
      }
    }
    // An all-digit report reference reads as a deal id: when it also names a problem report, say so.
    /** @type {{matched: string, session: string} | null} */
    let also = null;
    if (kind.kind === 'deal' && matched === 'deal' && /^\d{8}$/.test(kind.value)) {
      const report = (await read(`SELECT session FROM events WHERE type = 'problem_report' AND starts_with(lower(id), $1) AND session IS NOT NULL ORDER BY t DESC LIMIT 1`, [kind.value]))[0];
      if (report) also = { matched: 'problem report', session: report.session };
    }
    const status = quotes.length ? 'found' : loaded.length ? 'loaded' : deals.length ? 'on-deal' : 'unseen';
    return { query: kind, matched, status, quotes, deals, loaded, also, build };
  });
}

/** fill_field results the record lists as what the fill could not do. */
const PROBLEM_RESULTS = new Set(['failed', 'leftRequired', 'unfamiliar']);

// These readers load the carrier and layout indexes. Load them alongside
// warehouse analytics when there are quotes to look up.
export function quoteReaders() {
  return Promise.all([import('../events.mjs'), import('../final-answers.mjs')]);
}

/**
 * Everything the warehouse holds of one quote (a usage session).
 * @param {string} file  the warehouse
 * @param {string} session
 */
export async function quoteRecord(file, session) {
  if (!isSessionId(session)) throw Object.assign(new Error('Not a session id.'), { status: 400 });
  return withWarehouse(file, async (read) => {
    const build = (await read(BUILD_SQL))[0] ?? null;
    const quote = (await read(QUOTES_SQL('q.session = $1'), [session]))[0] ?? null;
    const bodies = (await read('SELECT body FROM events WHERE session = $1 ORDER BY t', [session])).map((r) => (typeof r.body === 'string' ? JSON.parse(r.body) : r.body));
    if (!quote && !bodies.length) throw Object.assign(new Error('This warehouse has no quote with that id.'), { status: 404 });
    const [{ loadEvents }, { finalAnswers }] = await quoteReaders();
    const events = loadEvents([], bodies);
    const profile = (await read('SELECT profile, requested, vehicle_types, has_claims, profile_source FROM quotes WHERE session = $1', [session]))[0] ?? null;
    const prior = await read('SELECT n, type, insurer, policy_limit, expires FROM quote_prior_insurance WHERE session = $1 ORDER BY n', [session]);
    const sales = await read('SELECT deal_id, stage_name, client_before, sold_at, days_to_sale, sold_within_60_days FROM v_quote_sales WHERE session = $1', [session]);
    const stages = await read(`SELECT s.deal_id, s.stage_name, s.stage_semantics, s.moved_at FROM deal_stages s WHERE s.deal_id IN (SELECT deal_id FROM quote_deals WHERE session = $1) ORDER BY s.moved_at DESC LIMIT 40`, [session]);

    // What was filled and by whom, per question: the learner's own reading of the session.
    const answers = [...(finalAnswers(events).get(session)?.values() ?? [])].map((a) => {
      // Typed text is mostly not logged: a text answer then has no value, only the intake fields it matched.
      const text = a.kind === 'text';
      return {
        carrier: a.carrier, page: a.page ?? null, step: a.step ?? null, label: a.label ?? a.question, kind: a.kind ?? null,
        by: a.source ?? null, rule: a.ruleSource ?? null, filled: a.filledValue ?? null, value: a.value ?? null,
        text, matches: a.matches ?? null, corrected: !!a.corrected, correction: a.correction ?? null, leftToAgent: !!a.leftToAgent,
      };
    });
    const problems = events.filter((e) => e.type === 'fill_field' && PROBLEM_RESULTS.has(e.result))
      .map((e) => ({ t: e.t, carrier: e.carrier, page: e.page, step: e.step ?? null, result: e.result, label: e.label ?? e.key ?? null, reason: e.reason ?? null, run: e.run ?? null }));
    const errors = events.filter((e) => e.type === 'fill_error').map((e) => ({ t: e.t, carrier: e.carrier, page: e.page, error: e.error ?? null }));
    const reports = events.filter((e) => e.type === 'problem_report').map((e) => {
      const join = problemJoin(e, events);
      return { id: e.id, t: e.t, carrier: e.carrier, page: e.page, text: e.text ?? '', run: join.run ? { run: join.run.run ?? null, t: join.run.t, filled: join.run.filled ?? 0, failed: join.run.failed ?? 0, leftRequired: join.run.leftRequired ?? 0, unknown: join.run.unknown ?? 0, blockers: join.run.blockerList ?? [] } : null };
    });
    const timeline = sessionTimeline(session, events);
    return {
      session, quote, build, profile: profile ? { ...profile, profile: typeof profile.profile === 'string' ? JSON.parse(profile.profile) : profile.profile, prior } : null, sales, stages, answers, problems, errors, reports,
      timeline: timeline ? timeline.rows.slice(0, 1500) : [], timelineTotal: timeline?.rows.length ?? 0,
      command: `npm run session -- ${session}`,
    };
  });
}
