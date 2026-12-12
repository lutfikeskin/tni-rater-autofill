// @ts-check
// The quoting history warehouse: TNI's quotes as tables for SQL, in a DuckDB file on the
// maintainer's computer (docs/quoting-history-database.md). Built from the usage log with the
// reviews' own definitions, so it counts what the weekly review counts: what a quote is
// (quoteSessions), a test run (testSessionsOf), how a quote ended on a carrier (quoteOutcomes) and
// each question's final answer (finalAnswers). The log stays the source of record: each run builds
// the whole file again from it (scripts/warehouse.mjs). warehouseRows is the step from events to
// rows; writeWarehouse writes them.

import { EVENT_FIELDS, PROFILE_UNITS } from '../../src/usage-schema.js';
import { quoteSessions } from './events.mjs';
import { quoteOutcomes, testSessionsOf } from './signals.mjs';
import { finalAnswers } from './learn.mjs';

// Scalar fields by intake profile group. Each row gives the SQL column, profile key,
// type and optional note. Vehicles, trailers, drivers and prior policies have their own tables.
// Keep the intake's labels (src/schema.js) and the stored keys (server/service/schema.mjs).
const PROFILE_FIELDS = {
  business: [
    [
      'dot',
      'dot',
      'VARCHAR',
      'USDOT number: given (a valid number), other (something else written, such as Pending) or blank; never the number',
    ],
    ['mc', 'mc', 'VARCHAR', 'MC number: given, other or blank'],
    ['fein', 'fein', 'VARCHAR', 'FEIN: given, other or blank'],
    ['dot_within_60_days', 'dotWithin60Days', 'BOOLEAN', 'No DOT/MC: will have one within 60 days'],
    ['years_in_business', 'yearsInBusiness', 'INTEGER'],
    ['years_experience', 'yearsExperience', 'INTEGER', 'Years under its own authority'],
    ['owner_drives', 'ownerDrives', 'BOOLEAN'],
  ],
  operations: [
    ['what_haul', 'whatHaul', 'VARCHAR', 'What they haul, as written after cleaning'],
    ['radius', 'radius', 'VARCHAR', 'As written: Unlimited, OTR, Local'],
    ['radius_miles', 'radiusMiles', 'INTEGER'],
    ['vehicle_ownership', 'vehicleOwnership', 'VARCHAR'],
    ['personal_use', 'personalUse', 'BOOLEAN', 'Vehicle for personal use'],
    ['uses_eld', 'usesEld', 'BOOLEAN'],
    ['eld_brand', 'eldBrand', 'VARCHAR'],
    ['needs_sr22', 'needSr22', 'BOOLEAN'],
    ['filings_required', 'filingsRequired', 'BOOLEAN', 'Needs federal or state filings'],
    ['filings_which', 'filingsWhich', 'VARCHAR'],
    ['hazmat', 'hazmat', 'BOOLEAN', 'Hazmat, tobacco or Rx'],
    ['haz_placard', 'hazPlacard', 'BOOLEAN'],
    ['moving_state', 'movingState', 'BOOLEAN', 'Moving states within 6 months'],
    ['team_driving', 'teamDriving', 'BOOLEAN', 'Team driving or slip seating'],
    ['canada_loads', 'canadaLoads', 'BOOLEAN'],
    [
      'equip_vehicle',
      'equipVehicle',
      'INTEGER',
      'Attached equipment value on the vehicles, dollars',
    ],
  ],
  trailerInfo: [
    ['trailer_ownership', 'ownership', 'VARCHAR'],
    ['trailer_hitch', 'hitch', 'VARCHAR'],
    ['trailer_interchange', 'interchange', 'BOOLEAN', 'Trailer interchange needed'],
    ['trailer_interchange_limit', 'interchangeLimit', 'INTEGER', 'Dollars'],
    [
      'equip_trailer',
      'equipTrailer',
      'INTEGER',
      'Attached equipment value on the trailers, dollars',
    ],
  ],
  coverage: [
    ['auto_liability', 'autoLiability', 'VARCHAR'],
    ['auto_liab_limit', 'autoLiabLimit', 'VARCHAR', 'As written: $1M CSL, 25/50/25, State Minimum'],
    ['cargo', 'cargo', 'BOOLEAN'],
    ['cargo_limit', 'cargoLimit', 'INTEGER', 'Dollars'],
    ['cargo_deductible', 'cargoDeductible', 'INTEGER', 'Dollars'],
    ['gl', 'gl', 'BOOLEAN', 'General liability requested'],
    ['has_gl', 'hasGl', 'BOOLEAN', 'Already has general liability'],
    ['gl_limit', 'glLimit', 'VARCHAR', 'As written'],
    ['reefer_breakdown', 'reeferBreakdown', 'BOOLEAN'],
    ['ntl', 'ntl', 'BOOLEAN', 'Non-trucking liability'],
  ],
};

// Both the SQL definition and the row reader use this order.
const PROFILE_COLUMNS = Object.entries(PROFILE_FIELDS).flatMap(([group, fields]) =>
  fields.map(([column, key, type, note = null]) => ({ column, group, key, type, note })),
);

// Keep short column declarations as pairs, including a third item only for documented columns.
const varchar = (name, ...note) => [name, 'VARCHAR', ...note];
const integer = (name, ...note) => [name, 'INTEGER', ...note];
const boolean = (name, ...note) => [name, 'BOOLEAN', ...note];
const timestamptz = (name, ...note) => [name, 'TIMESTAMPTZ', ...note];

const UNIT_COLUMNS = [
  varchar('type'),
  integer('year'),
  varchar('make'),
  varchar('model'),
  integer('value', 'Dollars'),
];

// Every table: its comment, columns ([name, type, comment]) and primary key. A yes/no column is
// null when the intake left it unanswered, never No.
export const TABLES = {
  events: {
    comment:
      'Every event the usage log holds, once per id, as stored: test runs, the local test page and blank pages too',
    columns: [
      varchar('id'),
      timestamptz('t', "Logged, by the agent's computer clock"),
      timestamptz('received_at', 'Stored by the usage server'),
      varchar('type'),
      varchar('session', 'One intake loaded in the panel'),
      varchar('intake_id', 'SHA-256 of the intake PDF'),
      varchar('carrier'),
      varchar('page'),
      varchar('agent', "The agent's initials"),
      varchar('install'),
      varchar('version'),
      ['body', 'JSON', 'The event as stored'],
    ],
    key: [],
  },
  quotes: {
    comment:
      "One row per quote: an intake loaded in a session that worked on a carrier's page. Profile columns come from the session's last intake_profile, null on quotes without one. v_quotes leaves out test runs",
    columns: [
      varchar('session'),
      varchar('intake_id', 'SHA-256 of the intake PDF: a client quoted twice from one PDF has one'),
      varchar('agent'),
      varchar('install'),
      timestamptz('started_at', 'The intake was loaded'),
      timestamptz('last_at', "The quote's last event"),
      varchar('version', "The extension's version"),
      varchar('channel'),
      boolean(
        'is_test',
        "Marked as a test, listed in the test-run list, one of the repository's fixture PDFs, or run on a computer that used initials the list names (agent:)",
      ),
      varchar(
        'profile_source',
        'event: an intake_profile was logged; null: only the summary logged on load',
      ),
      [
        'profile_dropped',
        'VARCHAR[]',
        'Fields the usage server left out of that profile event as out of shape',
      ],
      varchar('state', 'Garaging state: the profile, else the summary logged on load'),
      varchar('business_class', 'The profile, else the summary logged on load'),
      ...PROFILE_COLUMNS.map(({ column, type, note }) => [column, type, note]),
      boolean('has_claims', 'Any claims or violations in the last 36 months'),
      [
        'vehicle_types',
        'VARCHAR[]',
        'Distinct vehicle types: the profile, else the summary logged on load',
      ],
      integer('drivers'),
      integer('vehicles'),
      integer('trailers'),
      [
        'requested',
        'VARCHAR[]',
        'Coverages the intake answers Yes, as logged on load (intake_loaded.coverages)',
      ],
      ['profile', 'JSON', 'The whole profile as logged'],
    ],
    key: ['session'],
  },
  quote_vehicles: {
    comment: 'One row per vehicle or trailer on the intake profile (at most 50 of each per quote)',
    columns: [
      varchar('session'),
      varchar('kind', 'vehicle or trailer'),
      integer('n', 'Its order on the intake'),
      ...UNIT_COLUMNS,
    ],
    key: ['session', 'kind', 'n'],
  },
  quote_drivers: {
    comment: 'One row per driver on the intake profile',
    columns: [
      varchar('session'),
      integer('n'),
      integer('age', 'On the day the profile was built, from the date of birth (not kept)'),
      varchar('license_state'),
      boolean('cdl'),
      integer('cdl_year'),
      boolean('excluded', 'Marked excluded on the intake'),
      varchar('marital_status', "The intake's answer"),
      varchar(
        'gender',
        "MALE or FEMALE as the agent set it in the panel; null: not set, so the carriers got Male (TNI's standard)",
      ),
    ],
    key: ['session', 'n'],
  },
  quote_prior_insurance: {
    comment: 'One row per prior policy on the intake profile',
    columns: [
      varchar('session'),
      integer('n'),
      varchar('type'),
      varchar('insurer'),
      varchar('policy_limit', 'As written'),
      varchar('expires', 'YYYY-MM, or none (no prior insurance)'),
    ],
    key: ['session', 'n'],
  },
  quote_carriers: {
    comment:
      'One row per quote and carrier it was worked on (quoteOutcomes, as the weekly review counts)',
    columns: [
      varchar('session'),
      varchar('carrier'),
      timestamptz('first_at'),
      timestamptz('last_at'),
      varchar('last_page', 'Page, or "page › step" on one-address carriers (AmWINS, GEICO)'),
      varchar('outcome', 'done, declined or stopped (on last_page)'),
      boolean(
        'done',
        "Reached the carrier's final page, or printed, after this quote's own fill there",
      ),
      boolean(
        'declined',
        "The carrier's own stop, its refusal (Progressive's declination, GEICO's referral), not a step or screen left to the agent",
      ),
      integer('logins', "Times the carrier's login came up mid-quote"),
    ],
    key: ['session', 'carrier'],
  },
  // The premium each carrier page quoted (src/premium.js; removable with it): every one logged.
  quote_premiums: {
    comment:
      'One row per premium a carrier page quoted for a quote, each time it changed (quote_premium events); v_quote_premium keeps the last per quote and carrier',
    columns: [
      varchar('session'),
      varchar('carrier'),
      timestamptz('quoted_at', 'Read from the page'),
      varchar('page'),
      varchar('step'),
      ['total', 'DOUBLE', 'Total premium for the term, dollars'],
      integer('term_months', "12 for a year; null where the page doesn't say"),
      ['due_today', 'DOUBLE', 'Down payment of the pay plan picked, dollars'],
      integer('payments', 'Payments after today'),
      ['payment', 'DOUBLE', 'Each of those, dollars'],
    ],
    key: [],
  },
  answers: {
    comment:
      "One row per question and unit a quote answered on a carrier: its final answer (finalAnswers). Typed text isn't logged, so its value is null",
    columns: [
      varchar('session'),
      varchar('carrier'),
      varchar('question', "The learner's key: carrier|page|ref:<name>, or its text on its page"),
      varchar(
        'unit',
        "Which vehicle, driver or trailer, and row: '<unit>@<row>'; '@<row>' for the quote, or '' for a question without an id",
      ),
      varchar('page'),
      varchar('step'),
      varchar('label', 'The question as logged (redacted)'),
      varchar('control_kind'),
      varchar('value', 'The option picked'),
      varchar('answered_by', "autofill, agent, or page (the page's own answer left standing)"),
      varchar(
        'rule_source',
        "Where autofill's answer came from: intake, derived, standard (TNI's), fact, attestation",
      ),
      varchar('intake_path', 'The intake field the rule used'),
      boolean('corrected', 'The agent changed an autofilled answer'),
      boolean(
        'left_to_agent',
        'No rule knew the question, or a required one autofill could not answer',
      ),
      [
        'matches_intake',
        'VARCHAR[]',
        "Intake fields a typed value matched (the value itself isn't logged)",
      ],
    ],
    key: ['session', 'question', 'unit'],
  },
  // Sales from Bitrix (scripts/lib/bitrix.mjs, npm run bitrix): empty until a pull exists.
  deals: {
    comment:
      'One row per Bitrix deal of the pipeline pulled (npm run bitrix): its stage now. No name, contact or note is pulled',
    columns: [
      integer('deal_id'),
      integer('category', 'The pipeline: 0 is General'),
      varchar('stage', "Bitrix's stage id (WON, LOSE, 17, ...)"),
      varchar(
        'stage_name',
        'As named in Bitrix: Sold policy, Rejected, Not interested for now, ...',
      ),
      varchar(
        'stage_semantics',
        "Bitrix's kind of stage: success (sold), failure, apology (canceled policy) or process (still open)",
      ),
      timestamptz('created_at'),
      timestamptz('updated_at'),
      boolean('closed'),
    ],
    key: ['deal_id'],
  },
  deal_stages: {
    comment:
      "One row per time a deal moved to a stage (Bitrix's stage history). A deal is reused across policy years, so it can be sold more than once",
    columns: [
      integer('move_id'),
      integer('deal_id'),
      varchar('stage'),
      varchar('stage_name'),
      varchar('stage_semantics'),
      timestamptz('moved_at'),
    ],
    key: ['move_id'],
  },
  deal_intakes: {
    comment:
      "One row per intake file on a deal (its Intakes Submitted fields), with the file's SHA-256",
    columns: [
      integer('deal_id'),
      integer('file_id'),
      varchar(
        'intake_id',
        'SHA-256 of the file: a quote of the same PDF has it as quotes.intake_id; null when it could not be downloaded',
      ),
    ],
    key: ['deal_id', 'file_id'],
  },
  quote_deals: {
    comment:
      'One row per quote and Bitrix deal holding its intake PDF. A deal often has several quotes (re-quotes, carriers), and a PDF can sit on more than one deal',
    columns: [
      varchar('session'),
      integer('deal_id'),
      varchar('matched_by', 'intake_pdf: the same file, byte for byte'),
    ],
    key: ['session', 'deal_id'],
  },
  build_info: {
    comment: 'The run that built this file',
    columns: [
      timestamptz('built_at'),
      varchar('commit', 'The commit whose definitions built the tables'),
      boolean('dirty', 'That checkout had uncommitted changes'),
      ['sources', 'VARCHAR[]', 'The folders and files read'],
      integer('events', 'Events stored'),
      integer('quotes'),
      integer('test_quotes'),
      varchar('test_list', 'The test-run list read'),
      timestamptz('first_event'),
      timestamptz('last_event'),
      timestamptz(
        'bitrix_pulled_at',
        'When the Bitrix deals were pulled: a sale after it is not in this file. Null: no pull',
      ),
      timestamptz(
        'bitrix_since',
        'The earliest change the pulls asked for: older deals untouched since are missing',
      ),
    ],
    key: [],
  },
};

export const VIEWS = {
  v_quotes: {
    comment: 'The quotes, without test runs: start here',
    sql: 'SELECT * FROM quotes WHERE NOT is_test',
  },
  v_quote_premium: {
    comment: 'The last premium each carrier quoted for each quote, test runs left out',
    sql: 'SELECT p.* FROM quote_premiums p JOIN v_quotes q USING (session) QUALIFY row_number() OVER (PARTITION BY p.session, p.carrier ORDER BY p.quoted_at DESC) = 1',
  },
  // Whether the client bought after the quote: the first move to a sold stage on its deal, after the
  // quote started. A deal sold before the quote was already a client (a renewal or a re-quote).
  // sold_within_60_days stays null until 60 days have passed by the last Bitrix pull: unknown, not No.
  v_quote_sales: {
    comment:
      'One row per quote (test runs left out) and the Bitrix deal holding its intake PDF: whether and when it sold after the quote',
    sql: `WITH m AS (
      SELECT q.session, q.intake_id, q.agent, q.started_at, qd.deal_id, d.stage, d.stage_name, d.stage_semantics,
        coalesce(bool_or(s.stage_semantics = 'success' AND s.moved_at < q.started_at), false) AS client_before,
        min(s.moved_at) FILTER (WHERE s.stage_semantics = 'success' AND s.moved_at >= q.started_at) AS sold_at
      FROM v_quotes q JOIN quote_deals qd USING (session) JOIN deals d USING (deal_id) LEFT JOIN deal_stages s USING (deal_id)
      GROUP BY ALL)
    SELECT m.*, date_diff('day', m.started_at, m.sold_at) AS days_to_sale,
      CASE WHEN m.sold_at <= m.started_at + INTERVAL 60 DAY THEN true
           WHEN (SELECT max(bitrix_pulled_at) FROM build_info) >= m.started_at + INTERVAL 60 DAY THEN false END AS sold_within_60_days
    FROM m`,
  },
};

const sqlString = (s) => `'${String(s).replace(/'/g, "''")}'`;

// The statements that create the tables, views and their comments, in order.
export function schemaSql() {
  const out = [];
  for (const [name, { comment, columns, key }] of Object.entries(TABLES)) {
    const cols = columns.map(([c, type]) => `${c} ${type}`);
    if (key.length) cols.push(`PRIMARY KEY (${key.join(', ')})`);
    out.push(`CREATE TABLE ${name} (${cols.join(', ')})`);
    out.push(`COMMENT ON TABLE ${name} IS ${sqlString(comment)}`);
    for (const [c, , note] of columns)
      if (note) out.push(`COMMENT ON COLUMN ${name}.${c} IS ${sqlString(note)}`);
  }
  for (const [name, { comment, sql }] of Object.entries(VIEWS)) {
    out.push(`CREATE VIEW ${name} AS ${sql}`);
    out.push(`COMMENT ON VIEW ${name} IS ${sqlString(comment)}`);
  }
  return out;
}

// Values in their column's type, or null: a local export never checked by the server can't stop a build.
const iso = (v) => {
  const ms = typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
const int = (v) => (Number.isSafeInteger(v) && Math.abs(v) <= 2 ** 31 - 1 ? v : null);
const bool = (v) => (typeof v === 'boolean' ? v : null);
function str(v) {
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  return null;
}
const strs = (v) => (Array.isArray(v) ? v.map(str).filter((x) => x !== null) : []);
const cast = { VARCHAR: str, INTEGER: int, BOOLEAN: bool };
const group = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : null);
const list = (v) => (Array.isArray(v) ? v.map(group).filter(Boolean) : []);
// Use the same ordered set of profile fields as the logger.
const PROFILE_GROUPS = [...EVENT_FIELDS.intake_profile];

/** The events table: every stored event (readEvents), once per id. */
export function eventRows(stored) {
  return stored.map((e) => ({
    id: str(e.id),
    t: iso(e.t),
    received_at: iso(e.receivedAt),
    type: str(e.type),
    session: str(e.session),
    intake_id: str(e.intakeId),
    carrier: str(e.carrier),
    page: str(e.page),
    agent: str(e.agent),
    install: str(e.install),
    version: str(e.v),
    body: JSON.stringify(e),
  }));
}

/** @import { ReportEvent } from './signals/keys.mjs' */
/**
 * @typedef {object} PremiumFields
 * @property {number} [total]
 * @property {number} [termMonths]
 * @property {number} [dueToday]
 * @property {number} [payments]
 * @property {number} [payment]
 */

/**
 * The derived tables' rows, from the events the reviews read.
 * @param {(ReportEvent & PremiumFields)[]} events  loadEvents(): in time order, test page and blank pages left out
 * @param {{testIntakes?: Iterable<string>, testAgents?: Iterable<string>}} opts  the test-run list
 *   (readTestList().intakes) and the maintainer's initials (readTestList().agents)
 * @returns {{quotes: object[], quote_vehicles: object[], quote_drivers: object[], quote_prior_insurance: object[], quote_carriers: object[], quote_premiums: object[], answers: object[]}}
 */
export function warehouseRows(events, { testIntakes = [], testAgents = [] } = {}) {
  const quoted = quoteSessions(events);
  const tests = testSessionsOf(events, testIntakes, { agents: testAgents });
  const loaded = new Map();
  const profiles = new Map();
  const lastAt = new Map();
  for (const e of events) {
    if (!quoted.has(e.session)) continue;
    lastAt.set(e.session, e.t);
    if (e.type === 'intake_loaded' && !loaded.has(e.session)) loaded.set(e.session, e);
    // The last one: it holds the agent's corrections.
    if (e.type === 'intake_profile') profiles.set(e.session, e);
  }

  const rows = {
    quotes: [],
    quote_vehicles: [],
    quote_drivers: [],
    quote_prior_insurance: [],
    quote_carriers: [],
    quote_premiums: [],
    answers: [],
  };
  for (const [session, l] of loaded) {
    const p = profiles.get(session) ?? null;
    // A profile value when the profile has it (a group the server dropped doesn't), else `fallback`.
    const from = (g, k, fallback = null) =>
      group(p?.[g]) && Object.hasOwn(p[g], k) ? p[g][k] : fallback;
    // The profile's count, as corrected; the load's when the profile stopped at its 50 units.
    const units = (g) => {
      const counted = int(l.counts?.[g]);
      if (!Array.isArray(p?.[g])) return counted;
      return p[g].length >= PROFILE_UNITS && counted > p[g].length ? counted : p[g].length;
    };
    const vehicles = list(p?.vehicles);
    rows.quotes.push({
      session,
      intake_id: str(l.intakeId),
      agent: str(l.agent),
      install: str(l.install),
      started_at: iso(l.t),
      last_at: iso(lastAt.get(session)),
      version: str(l.v),
      channel: str(l.channel),
      is_test: tests.has(session),
      profile_source: p ? 'event' : null,
      profile_dropped: p ? strs(p.dropped) : null,
      state: str(from('business', 'state', l.state)),
      business_class: str(from('business', 'businessClass', l.businessClass)),
      ...Object.fromEntries(
        PROFILE_COLUMNS.map(({ column, group, key, type }) => [
          column,
          cast[type](from(group, key)),
        ]),
      ),
      vehicle_types: Array.isArray(p?.vehicles)
        ? [...new Set(strs(vehicles.map((v) => v.type)))]
        : strs(l.vehicleTypes),
      drivers: units('drivers'),
      vehicles: units('vehicles'),
      trailers: units('trailers'),
      requested: strs(l.coverages),
      has_claims: p ? bool(p.hasClaims) : null,
      profile: p
        ? Object.fromEntries(
            PROFILE_GROUPS.filter((g) => Object.hasOwn(p, g)).map((g) => [g, p[g]]),
          )
        : null,
    });
    for (const kind of ['vehicle', 'trailer']) {
      const items = kind === 'vehicle' ? vehicles : list(p?.trailers);
      items.forEach((u, i) =>
        rows.quote_vehicles.push({
          session,
          kind,
          n: i + 1,
          type: str(u.type),
          year: int(u.year),
          make: str(u.make),
          model: str(u.model),
          value: int(u.value),
        }),
      );
    }
    list(p?.drivers).forEach((d, i) =>
      rows.quote_drivers.push({
        session,
        n: i + 1,
        age: int(d.age),
        license_state: str(d.licenseState),
        cdl: bool(d.cdl),
        cdl_year: int(d.cdlYear),
        excluded: bool(d.excluded),
        marital_status: str(d.maritalStatus),
        gender: str(d.gender),
      }),
    );
    list(p?.priorInsurance).forEach((x, i) =>
      rows.quote_prior_insurance.push({
        session,
        n: i + 1,
        type: str(x.type),
        insurer: str(x.carrier),
        policy_limit: str(x.limit),
        expires: str(x.expires),
      }),
    );
  }

  for (const q of quoteOutcomes(events, quoted)) {
    rows.quote_carriers.push({
      session: q.session,
      carrier: q.carrier,
      first_at: iso(q.first),
      last_at: iso(q.last),
      last_page: q.lastPage,
      // As the weekly numbers read it: done first, then declined.
      outcome: q.done ? 'done' : q.declined ? 'declined' : 'stopped',
      done: q.done,
      declined: q.declined,
      logins: q.logins,
    });
  }

  // Premiums (src/premium.js), as logged.
  const amount = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  for (const e of events) {
    if (e.type !== 'quote_premium' || !quoted.has(e.session) || amount(e.total) === null) continue;
    rows.quote_premiums.push({
      session: e.session,
      carrier: str(e.carrier),
      quoted_at: iso(e.t),
      page: str(e.page),
      step: str(e.step),
      total: e.total,
      term_months: int(e.termMonths),
      due_today: amount(e.dueToday),
      payments: int(e.payments),
      payment: amount(e.payment),
    });
  }

  for (const [session, perSession] of finalAnswers(events)) {
    if (!quoted.has(session)) continue;
    for (const [k, a] of perSession) {
      rows.answers.push({
        session,
        carrier: a.carrier,
        question: a.question,
        unit: k.slice(a.question.length + 1),
        page: str(a.page),
        step: str(a.step),
        label: str(a.label),
        control_kind: str(a.kind),
        value: str(a.value),
        answered_by: str(a.source),
        rule_source: str(a.ruleSource),
        intake_path: str(a.mappedPath),
        corrected: !!a.corrected,
        left_to_agent: !!a.leftToAgent,
        matches_intake: Array.isArray(a.matches) ? strs(a.matches) : null,
      });
    }
  }
  return rows;
}

/**
 * Writes a new DuckDB file: the schema, then every table's rows. The file must not exist yet
 * (scripts/warehouse.mjs builds beside the old one and swaps them).
 * @param {string} file
 * @param {Record<string, object[]>} tables  rows by table name (TABLES), each row by column name
 */
export async function writeWarehouse(file, tables) {
  const { DuckDBInstance, DuckDBTypeId } = await import('@duckdb/node-api');
  const instance = await DuckDBInstance.create(file);
  const db = await instance.connect();
  try {
    for (const sql of schemaSql()) await db.run(sql);
    for (const [name, rows] of Object.entries(tables)) {
      const { columns } = TABLES[name];
      const appender = await db.createAppender(name);
      const types = columns.map((_, i) => appender.columnType(i));
      for (const row of rows) {
        columns.forEach(([c], i) => {
          const v = row[c];
          if (v === null || v === undefined) appender.appendNull();
          else if (types[i].typeId === DuckDBTypeId.BOOLEAN) appender.appendBoolean(v);
          else if (types[i].typeId === DuckDBTypeId.INTEGER) appender.appendInteger(v);
          else if (types[i].typeId === DuckDBTypeId.DOUBLE) appender.appendDouble(v);
          else if (types[i].typeId === DuckDBTypeId.LIST) appender.appendList(v, types[i]);
          // VARCHAR and JSON as text; TIMESTAMPTZ from its ISO text.
          else appender.appendVarchar(typeof v === 'string' ? v : JSON.stringify(v));
        });
        appender.endRow();
      }
      appender.closeSync();
    }
    await db.run('CHECKPOINT');
  } finally {
    db.closeSync();
    instance.closeSync();
  }
}
