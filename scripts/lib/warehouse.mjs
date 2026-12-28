// @ts-nocheck -- not type-checked yet (audit 2026-11-07, QA-08): fix its errors and take this line out
// The quoting history warehouse: TNI's quotes as tables for SQL, in a DuckDB file on the
// maintainer's computer (docs/quoting-history-database.md). Built from the usage log with the
// reviews' own definitions, so it counts what the weekly review counts: what a quote is
// (quoteSessions), a test run (testSessionsOf), how a quote ended on a carrier (quoteOutcomes) and
// each question's final answer (finalAnswers). The log stays the source of record: each run builds
// the whole file again from it (scripts/warehouse.mjs). warehouseRows is the step from events to
// rows; writeWarehouse writes them.

import { quoteSessions } from './events.mjs';
import { quoteOutcomes, testSessionsOf } from './signals.mjs';
import { finalAnswers } from './learn.mjs';
import { parseRadius } from '../../src/normalize.js';
import { hasAutoTypeAndLimit, noProofOfPrior } from '../../src/util.js';

// The intake profile's single values as quote columns: [column, group, key, type, comment]. Its lists
// (vehicles, trailers, drivers, prior insurance) are tables of their own. The groups and keys are
// PROFILE in server/index.mjs; the comments the intake's labels (src/schema.js).
const PROFILE_COLUMNS = [
  ['zip3', 'business', 'zip3', 'VARCHAR', 'First 3 digits of garaging ZIP (rating territory; never full ZIP)'],
  ['dot', 'business', 'dot', 'VARCHAR', 'USDOT number: given (a valid number), other (something else written, such as Pending) or blank; never the number'],
  ['mc', 'business', 'mc', 'VARCHAR', 'MC number: given, other or blank'],
  ['fein', 'business', 'fein', 'VARCHAR', 'FEIN: given, other or blank'],
  ['dot_within_60_days', 'business', 'dotWithin60Days', 'BOOLEAN', 'No DOT/MC: will have one within 60 days'],
  ['years_in_business', 'business', 'yearsInBusiness', 'INTEGER', null],
  ['years_experience', 'business', 'yearsExperience', 'INTEGER', 'Years under its own authority'],
  ['owner_drives', 'business', 'ownerDrives', 'BOOLEAN', null],
  ['what_haul', 'operations', 'whatHaul', 'VARCHAR', 'What they haul, as written after cleaning'],
  ['radius', 'operations', 'radius', 'VARCHAR', 'As written: Unlimited, OTR, Local'],
  ['radius_miles', 'operations', 'radiusMiles', 'INTEGER', null],
  ['vehicle_ownership', 'operations', 'vehicleOwnership', 'VARCHAR', null],
  ['personal_use', 'operations', 'personalUse', 'BOOLEAN', 'Vehicle for personal use'],
  ['uses_eld', 'operations', 'usesEld', 'BOOLEAN', null],
  ['eld_brand', 'operations', 'eldBrand', 'VARCHAR', null],
  ['needs_sr22', 'operations', 'needSr22', 'BOOLEAN', null],
  ['filings_required', 'operations', 'filingsRequired', 'BOOLEAN', 'Needs federal or state filings'],
  ['filings_which', 'operations', 'filingsWhich', 'VARCHAR', null],
  ['hazmat', 'operations', 'hazmat', 'BOOLEAN', 'Hazmat, tobacco or Rx'],
  ['haz_placard', 'operations', 'hazPlacard', 'BOOLEAN', null],
  ['moving_state', 'operations', 'movingState', 'BOOLEAN', 'Moving states within 6 months'],
  ['team_driving', 'operations', 'teamDriving', 'BOOLEAN', 'Team driving or slip seating'],
  ['canada_loads', 'operations', 'canadaLoads', 'BOOLEAN', null],
  ['equip_vehicle', 'operations', 'equipVehicle', 'INTEGER', 'Attached equipment value on the vehicles, dollars'],
  ['trailer_ownership', 'trailerInfo', 'ownership', 'VARCHAR', null],
  ['trailer_hitch', 'trailerInfo', 'hitch', 'VARCHAR', null],
  ['trailer_interchange', 'trailerInfo', 'interchange', 'BOOLEAN', 'Trailer interchange needed'],
  ['trailer_interchange_limit', 'trailerInfo', 'interchangeLimit', 'INTEGER', 'Dollars'],
  ['equip_trailer', 'trailerInfo', 'equipTrailer', 'INTEGER', 'Attached equipment value on the trailers, dollars'],
  ['auto_liability', 'coverage', 'autoLiability', 'VARCHAR', null],
  ['auto_liab_limit', 'coverage', 'autoLiabLimit', 'VARCHAR', 'As written: $1M CSL, 25/50/25, State Minimum'],
  ['cargo', 'coverage', 'cargo', 'BOOLEAN', null],
  ['cargo_limit', 'coverage', 'cargoLimit', 'INTEGER', 'Dollars'],
  ['cargo_deductible', 'coverage', 'cargoDeductible', 'INTEGER', 'Dollars'],
  ['gl', 'coverage', 'gl', 'BOOLEAN', 'General liability requested'],
  ['has_gl', 'coverage', 'hasGl', 'BOOLEAN', 'Already has general liability'],
  ['gl_limit', 'coverage', 'glLimit', 'VARCHAR', 'As written'],
  ['reefer_breakdown', 'coverage', 'reeferBreakdown', 'BOOLEAN', null],
  ['ntl', 'coverage', 'ntl', 'BOOLEAN', 'Non-trucking liability'],
];
const UNIT_COLUMNS = [['type', 'VARCHAR'], ['year', 'INTEGER'], ['make', 'VARCHAR'], ['model', 'VARCHAR'], ['value', 'INTEGER', 'Dollars']];

// Every table: its comment, columns ([name, type, comment]) and primary key. A yes/no column is
// null when the intake left it unanswered, never No.
export const TABLES = {
  events: {
    comment: 'Every event the usage log holds, once per id, as stored: test runs, the local test page and blank pages too',
    columns: [
      ['id', 'VARCHAR'], ['t', 'TIMESTAMPTZ', "Logged, by the agent's computer clock"], ['received_at', 'TIMESTAMPTZ', 'Stored by the usage server'],
      ['type', 'VARCHAR'], ['session', 'VARCHAR', 'One intake loaded in the panel'], ['intake_id', 'VARCHAR', 'SHA-256 of the intake PDF'],
      ['carrier', 'VARCHAR'], ['page', 'VARCHAR'], ['agent', 'VARCHAR', "The agent's initials"], ['install', 'VARCHAR'], ['version', 'VARCHAR'],
      ['body', 'JSON', 'The event as stored'],
    ],
    key: [],
  },
  quotes: {
    comment: "One row per quote: an intake loaded in a session that worked on a carrier's page. Profile columns come from the session's last intake_profile, null on quotes without one. v_quotes leaves out test runs",
    columns: [
      ['session', 'VARCHAR'], ['intake_id', 'VARCHAR', 'SHA-256 of the intake PDF: a client quoted twice from one PDF has one'],
      ['agent', 'VARCHAR'], ['install', 'VARCHAR'], ['started_at', 'TIMESTAMPTZ', 'The intake was loaded'], ['last_at', 'TIMESTAMPTZ', "The quote's last event"],
      ['version', 'VARCHAR', "The extension's version"], ['channel', 'VARCHAR'], ['is_test', 'BOOLEAN', "Marked as a test, listed in the test-run list, one of the repository's fixture PDFs, or run on a computer that used initials the list names (agent:)"],
      ['profile_source', 'VARCHAR', 'event: an intake_profile was logged; null: only the summary logged on load'],
      ['profile_dropped', 'VARCHAR[]', 'Fields the usage server left out of that profile event as out of shape'],
      ['state', 'VARCHAR', 'Garaging state: the profile, else the summary logged on load'],
      ['business_class', 'VARCHAR', 'The profile, else the summary logged on load'],
      ...PROFILE_COLUMNS.map(([c, , , type, comment]) => [c, type, comment]),
      ['radius_band', 'VARCHAR', 'Local up to 100 miles, regional through 500, long_haul beyond that or explicit long-haul wording'],
      ['has_claims', 'BOOLEAN', 'Any claims or violations in the last 36 months'],
      ['vehicle_types', 'VARCHAR[]', 'Distinct vehicle types: the profile, else the summary logged on load'],
      ['drivers', 'INTEGER'], ['vehicles', 'INTEGER'], ['trailers', 'INTEGER'],
      ['requested', 'VARCHAR[]', 'Coverages the intake answers Yes, as logged on load (intake_loaded.coverages)'],
      ['profile', 'JSON', 'The whole profile as logged'],
    ],
    key: ['session'],
  },
  quote_vehicles: {
    comment: 'One row per vehicle or trailer on the intake profile (at most 50 of each per quote)',
    columns: [['session', 'VARCHAR'], ['kind', 'VARCHAR', 'vehicle or trailer'], ['n', 'INTEGER', 'Its order on the intake'], ...UNIT_COLUMNS],
    key: ['session', 'kind', 'n'],
  },
  quote_drivers: {
    comment: 'One row per driver on the intake profile',
    columns: [
      ['session', 'VARCHAR'], ['n', 'INTEGER'], ['age', 'INTEGER', 'On the day the profile was built, from the date of birth (not kept)'],
      ['license_state', 'VARCHAR'], ['cdl', 'BOOLEAN'], ['cdl_year', 'INTEGER'], ['excluded', 'BOOLEAN', 'Marked excluded on the intake'],
      ['marital_status', 'VARCHAR', "The intake's answer"],
      ['gender', 'VARCHAR', "MALE or FEMALE as the agent set it in the panel; null: not set, so the carriers got Male (TNI's standard)"],
    ],
    key: ['session', 'n'],
  },
  quote_prior_insurance: {
    comment: 'One row per prior policy on the intake profile',
    columns: [
      ['session', 'VARCHAR'], ['n', 'INTEGER'], ['type', 'VARCHAR'], ['insurer', 'VARCHAR'], ['policy_limit', 'VARCHAR', 'As written'],
      ['expires', 'VARCHAR', 'YYYY-MM, or none (no prior insurance)'],
      ['has_coverage', 'BOOLEAN', 'Dated prior policy, false for explicit none, null if unknown'],
    ],
    key: ['session', 'n'],
  },
  quote_carriers: {
    comment: 'One row per quote and carrier it was worked on (quoteOutcomes, as the weekly review counts)',
    columns: [
      ['session', 'VARCHAR'], ['carrier', 'VARCHAR'], ['first_at', 'TIMESTAMPTZ'], ['last_at', 'TIMESTAMPTZ'],
      ['last_page', 'VARCHAR', 'Page, or "page › step" on one-address carriers (AmWINS, GEICO)'],
      ['outcome', 'VARCHAR', 'done, declined or stopped (on last_page)'],
      ['done', 'BOOLEAN', "Reached the carrier's final page, or printed, after this quote's own fill there"],
      ['declined', 'BOOLEAN', "The carrier's own stop, its refusal (Progressive's declination, GEICO's referral), not a step or screen left to the agent"],
      ['logins', 'INTEGER', "Times the carrier's login came up mid-quote"],
    ],
    key: ['session', 'carrier'],
  },
  // The premium each carrier page quoted (src/premium.js; removable with it): every one logged.
  quote_premiums: {
    comment: 'One row per premium a carrier page quoted for a quote, each time it changed (quote_premium events); v_quote_premium keeps the last per quote and carrier',
    columns: [
      ['session', 'VARCHAR'], ['carrier', 'VARCHAR'], ['quoted_at', 'TIMESTAMPTZ', 'Read from the page'], ['page', 'VARCHAR'], ['step', 'VARCHAR'],
      ['total', 'DOUBLE', 'Total premium for the term, dollars'], ['term_months', 'INTEGER', "12 for a year; null where the page doesn't say"],
      ['due_today', 'DOUBLE', 'Down payment of the pay plan picked, dollars'], ['payments', 'INTEGER', 'Payments after today'], ['payment', 'DOUBLE', 'Each of those, dollars'],
    ],
    key: [],
  },
  answers: {
    comment: "One row per question and unit a quote answered on a carrier: its final answer (finalAnswers). Typed text isn't logged, so its value is null",
    columns: [
      ['session', 'VARCHAR'], ['carrier', 'VARCHAR'],
      ['question', 'VARCHAR', "The learner's key: carrier|page|ref:<name>, or its text on its page"],
      ['unit', 'VARCHAR', "Which vehicle, driver or trailer, and row: '<unit>@<row>'; '@<row>' for the quote, or '' for a question without an id"],
      ['page', 'VARCHAR'], ['step', 'VARCHAR'], ['label', 'VARCHAR', 'The question as logged (redacted)'], ['control_kind', 'VARCHAR'],
      ['value', 'VARCHAR', 'The option picked'],
      ['answered_by', 'VARCHAR', "autofill, agent, or page (the page's own answer left standing)"],
      ['rule_source', 'VARCHAR', "Where autofill's answer came from: intake, derived, standard (TNI's), fact, attestation"],
      ['intake_path', 'VARCHAR', 'The intake field the rule used'],
      ['corrected', 'BOOLEAN', 'The agent changed an autofilled answer'],
      ['left_to_agent', 'BOOLEAN', 'No rule knew the question, or a required one autofill could not answer'],
      ['rules', 'VARCHAR', "The fill run's rule files fingerprint (fill_run.rules); null on older builds or answers never touched by a fill"],
      ['carrier_rules', 'VARCHAR', "This carrier's own rule fingerprint (fill_run.carrierRules): changes only when this carrier's or shared rules change"],
      ['matches_intake', 'VARCHAR[]', "Intake fields a typed value matched (the value itself isn't logged)"],
    ],
    key: ['session', 'question', 'unit'],
  },
  // Sales from Bitrix (scripts/lib/bitrix.mjs, npm run bitrix): empty until a pull exists.
  deals: {
    comment: "One row per Bitrix deal in the pipeline, including numeric contact and assignee IDs. No names, contact details, titles or free-text comments",
    columns: [
      ['deal_id', 'INTEGER'], ['category', 'INTEGER', 'The pipeline: 0 is General'], ['stage', 'VARCHAR', "Bitrix's stage id (WON, LOSE, 17, ...)"],
      ['stage_name', 'VARCHAR', 'As named in Bitrix: Sold policy, Rejected, Not interested for now, ...'],
      ['stage_semantics', 'VARCHAR', "Bitrix's kind of stage: success (sold), failure, apology (canceled policy) or process (still open)"],
      ['created_at', 'TIMESTAMPTZ'], ['updated_at', 'TIMESTAMPTZ'], ['closed', 'BOOLEAN'],
      ['history_pending', 'BOOLEAN', 'Metadata backfilled without the corresponding stage history'],
      ['opportunity', 'DOUBLE', 'Bitrix deal total / expected amount, dollars'],
      ['currency', 'VARCHAR', 'Bitrix currency code'],
      ['source_id', 'VARCHAR', 'Bitrix standard lead source code'],
      ['type_id', 'VARCHAR', 'Bitrix deal type code'],
      ['assigned_by_id', 'INTEGER', 'Numeric Bitrix responsible user id (never a name)'],
      ['contact_id', 'INTEGER', 'Numeric Bitrix contact id (never a name/phone/email); links multi-product deals of one client'],
      ['close_date', 'TIMESTAMPTZ', 'Bitrix deal close date'],
      ['is_return_customer', 'BOOLEAN', 'Bitrix repeat customer flag'],
      ['bound_carrier', 'VARCHAR', 'Bound / new insurance company enum label (never free text)'],
      ['bound_premium', 'DOUBLE', 'Bound policy premium amount from Bitrix, dollars'],
      ['product', 'VARCHAR', 'Insurance product enum label'],
      ['policy_type', 'VARCHAR', 'First (New) or Renewal'],
      ['policy_condition', 'VARCHAR', 'Active, Expired, or Cancelled'],
      ['customer_status', 'VARCHAR', 'Customer status enum label'],
      ['renewals_count', 'INTEGER', 'Number of renewals recorded on the deal'],
      ['lead_source', 'VARCHAR', 'Custom lead source enum label'],
      ['rejection_reason', 'VARCHAR', 'Rejection reason enum label'],
      ['not_interested_reason', 'VARCHAR', 'Not interested for now reason enum label'],
      ['canceled_reason', 'VARCHAR', 'Canceled policy reason enum label'],
      ['project', 'VARCHAR', 'Project enum label'],
      ['is_aor', 'BOOLEAN', 'Agent of Record deal flag (maintainer, 2026-12-25: AOR clients are not quoted by TNI)'],
      ['expired_policy_deal_id', 'INTEGER', 'Parent deal_id from UF_CRM_1775136112 (Expired Policy) on auto-generated Renewal deals'],
      ['expiration_date', 'TIMESTAMPTZ', 'Legacy Expiration date (UF_CRM_1666787756956); often stale on active WON deals'],
      ['new_exp_date', 'TIMESTAMPTZ', 'New policy expiration date (UF_CRM_1666791619566)'],
      ['has_policy_number', 'BOOLEAN', 'True when Bitrix holds a policy number (string itself is never pulled or stored)'],
    ],
    key: ['deal_id'],
  },
  deal_stages: {
    comment: "One row per time a deal moved to a stage (Bitrix's stage history). A deal is reused across policy years, so it can be sold more than once",
    columns: [
      ['move_id', 'INTEGER'], ['deal_id', 'INTEGER'], ['stage', 'VARCHAR'], ['stage_name', 'VARCHAR'], ['stage_semantics', 'VARCHAR'], ['moved_at', 'TIMESTAMPTZ'],
    ],
    key: ['move_id'],
  },
  deal_intakes: {
    comment: "One row per intake file on a deal (its Intakes Submitted fields), with the file's SHA-256",
    columns: [['deal_id', 'INTEGER'], ['file_id', 'INTEGER'], ['intake_id', 'VARCHAR', 'SHA-256 of the file: a quote of the same PDF has it as quotes.intake_id; null when it could not be downloaded']],
    key: ['deal_id', 'file_id'],
  },
  quote_deals: {
    comment: "One row per quote and Bitrix deal holding its intake PDF. A deal often has several quotes (re-quotes, carriers), and a PDF can sit on more than one deal",
    columns: [['session', 'VARCHAR'], ['deal_id', 'INTEGER'], ['matched_by', 'VARCHAR', 'intake_pdf: the same file, byte for byte']],
    key: ['session', 'deal_id'],
  },
  build_info: {
    comment: 'The run that built this file',
    columns: [
      ['built_at', 'TIMESTAMPTZ'], ['commit', 'VARCHAR', 'The commit whose definitions built the tables'], ['dirty', 'BOOLEAN', 'That checkout had uncommitted changes'],
      ['sources', 'VARCHAR[]', 'The folders and files read'], ['events', 'INTEGER', 'Events stored'], ['quotes', 'INTEGER'], ['test_quotes', 'INTEGER'],
      ['test_list', 'VARCHAR', 'The test-run list read'], ['first_event', 'TIMESTAMPTZ'], ['last_event', 'TIMESTAMPTZ'],
      ['bitrix_pulled_at', 'TIMESTAMPTZ', 'Last Bitrix pull including stage history. Null until the first such pull'],
      ['bitrix_since', 'TIMESTAMPTZ', 'The earliest change the pulls asked for: older deals untouched since are missing'],
    ],
    key: [],
  },
};

export const VIEWS = {
  v_quotes: { comment: 'The quotes, without test runs: start here', sql: 'SELECT * FROM quotes WHERE NOT is_test' },
  v_quote_premium: { comment: 'The last premium each carrier quoted for each quote, test runs left out', sql: 'SELECT p.* FROM quote_premiums p JOIN v_quotes q USING (session) QUALIFY row_number() OVER (PARTITION BY p.session, p.carrier ORDER BY p.quoted_at DESC) = 1' },
  // Bitrix Detox Layer (maintainer, 2026-12-25: Bitrix is managed externally by IT, so the warehouse
  // cleans its structural quirks in SQL): normalizes product names, excludes Expired(21) -> WON
  // manual date-fix rescues from real wins, flags phantom Renewal deals auto-spawned by rescued
  // parent deals, flags the 2026-07-21 bulk WON migration spike, and marks multi-product PA+CA contacts.
  v_deals_clean: {
    comment: 'Detoxed Bitrix deals: normalized product_clean, ever_real_won (excluding Expired->WON rescues), is_phantom_renewal, is_bulk_won_migration, is_pa_ca_contact, bitrix_era, and is_clean_new_ca_sale',
    sql: `WITH stage_seq AS (
      SELECT deal_id, stage, stage_name, stage_semantics, moved_at,
        lag(stage) OVER (PARTITION BY deal_id ORDER BY moved_at, move_id) AS prev_stage,
        lag(stage_name) OVER (PARTITION BY deal_id ORDER BY moved_at, move_id) AS prev_stage_name
      FROM deal_stages),
    stages AS (
      SELECT deal_id, stage_semantics, moved_at,
        (coalesce(stage_semantics, '') = 'success' AND (coalesce(prev_stage, '') = '21' OR lower(coalesce(prev_stage_name, '')) LIKE 'expired%')) AS is_expired_rescue
      FROM stage_seq),
    win_agg AS (
      SELECT deal_id,
        coalesce(bool_or(is_expired_rescue), false) AS had_expired_rescue,
        coalesce(bool_or(stage_semantics = 'success' AND NOT is_expired_rescue), false) AS ever_real_won,
        min(moved_at) FILTER (WHERE stage_semantics = 'success' AND NOT is_expired_rescue) AS first_real_won_at,
        max(moved_at) FILTER (WHERE stage_semantics = 'success' AND NOT is_expired_rescue) AS last_real_won_at
      FROM stages
      GROUP BY 1),
    norm AS (
      SELECT d.*,
        (d.is_aor IS FALSE AND coalesce(d.stage, '') <> 'EXECUTING' AND coalesce(d.stage_name, '') <> 'Sold AOR') AS confirmed_non_aor,
        CASE WHEN d.product IS NULL THEN NULL
             WHEN lower(regexp_replace(trim(d.product), '\\s+', ' ', 'g')) = 'commercial auto' THEN 'Commercial Auto'
             WHEN lower(regexp_replace(trim(d.product), '\\s+', ' ', 'g')) = 'bobtail insurance' THEN 'Bobtail'
             ELSE regexp_replace(trim(d.product), '\\s+', ' ', 'g') END AS product_clean
      FROM deals d),
    pa_ca_contacts AS (
      SELECT contact_id
      FROM norm
      WHERE contact_id IS NOT NULL AND product_clean IN ('Commercial Auto', 'Personal Auto')
      GROUP BY 1
      HAVING count(DISTINCT product_clean) = 2)
    SELECT n.*,
      coalesce(w.had_expired_rescue, false) AS had_expired_rescue,
      coalesce(w.ever_real_won, false) AS ever_real_won,
      w.first_real_won_at,
      w.last_real_won_at,
      (coalesce(n.policy_type, '') = 'Renewal' AND coalesce(pw.had_expired_rescue, false)) AS is_phantom_renewal,
      coalesce(w.first_real_won_at::DATE = DATE '2026-07-21', false) AS is_bulk_won_migration,
      (pc.contact_id IS NOT NULL) AS is_pa_ca_contact,
      (coalesce(n.has_policy_number, false) AND NOT coalesce(w.ever_real_won, false) AND n.confirmed_non_aor AND NOT coalesce(n.history_pending, false)) AS is_unlogged_bound,
      CASE WHEN n.created_at IS NULL THEN NULL
           WHEN n.created_at < TIMESTAMPTZ '2026-06-01 00:00:00Z' THEN 'pre_jun_2026'
           WHEN n.created_at < TIMESTAMPTZ '2026-07-21 00:00:00Z' THEN 'jun_renewal_pilot'
           WHEN n.created_at < TIMESTAMPTZ '2026-10-05 00:00:00Z' THEN 'jul_oct04_pre_expired'
           WHEN n.created_at < TIMESTAMPTZ '2026-10-19 00:00:00Z' THEN 'oct05_oct18_expired_storm'
           ELSE 'post_oct19_steady' END AS bitrix_era,
      (coalesce(w.ever_real_won, false)
        AND coalesce(n.product_clean = 'Commercial Auto', false)
        AND coalesce(n.policy_type, 'First (New)') != 'Renewal'
        AND n.confirmed_non_aor
        AND NOT (coalesce(n.policy_type, '') = 'Renewal' AND coalesce(pw.had_expired_rescue, false))
        AND NOT coalesce(w.first_real_won_at::DATE = DATE '2026-07-21', false)) AS is_clean_new_ca_sale
    FROM norm n
    LEFT JOIN win_agg w ON w.deal_id = n.deal_id
    LEFT JOIN win_agg pw ON pw.deal_id = n.expired_policy_deal_id
    LEFT JOIN pa_ca_contacts pc ON pc.contact_id = n.contact_id`,
  },
  // Whether the client bought after the quote: the first move to a sold stage on its deal, after the
  // quote started. A deal sold before the quote was already a client (a renewal or a re-quote).
  // Sold AOR (stage EXECUTING, semantics: process) is intentionally excluded from sold_at
  // (maintainer, 2026-12-25: AOR clients are not quoted by TNI).
  // Moves directly from stage 21 (Expired & Archived) back to WON are manual expiration-date fixes
  // after the 2026-10-05 Expired automation launch, not new sales (maintainer, 2026-12-25): they are
  // excluded from sold_at and flagged via had_expired_rescue, as are phantom auto-renewals spawned
  // from rescued parent deals (is_phantom_renewal).
  // sold_within_60_days stays null until 60 days have passed by the last Bitrix pull: unknown, not No.
  v_quote_sales: {
    comment: 'One row per quote (test runs left out) and the Bitrix deal holding its intake PDF: whether and when it sold after the quote, with detoxed non-PII deal outcome fields',
    sql: `WITH stage_seq AS (
      SELECT deal_id, stage, stage_name, stage_semantics, moved_at,
        lag(stage) OVER (PARTITION BY deal_id ORDER BY moved_at, move_id) AS prev_stage,
        lag(stage_name) OVER (PARTITION BY deal_id ORDER BY moved_at, move_id) AS prev_stage_name
      FROM deal_stages),
    stages AS (
      SELECT deal_id, stage_semantics, moved_at,
        (coalesce(stage_semantics, '') = 'success' AND (coalesce(prev_stage, '') = '21' OR lower(coalesce(prev_stage_name, '')) LIKE 'expired%')) AS is_expired_rescue
      FROM stage_seq),
    m AS (
      SELECT q.session, q.intake_id, q.agent, q.started_at, qd.deal_id, d.stage, d.stage_name, d.stage_semantics,
        d.opportunity, d.bound_carrier, d.bound_premium, d.product, d.product_clean, d.policy_type, d.lead_source,
        d.rejection_reason, d.not_interested_reason, d.canceled_reason, d.is_aor, d.confirmed_non_aor,
        (coalesce(d.history_pending, false) OR coalesce((SELECT max(bitrix_pulled_at) FROM build_info) < q.started_at, true)) AS history_pending,
        d.had_expired_rescue, d.is_phantom_renewal, d.is_pa_ca_contact, d.bitrix_era,
        d.first_real_won_at AS first_win,
        min(s.moved_at) FILTER (WHERE NOT d.is_phantom_renewal AND s.stage_semantics = 'success' AND NOT s.is_expired_rescue AND s.moved_at >= q.started_at) AS sold_at
      FROM v_quotes q JOIN quote_deals qd USING (session) JOIN v_deals_clean d USING (deal_id) LEFT JOIN stages s USING (deal_id)
      GROUP BY ALL)
    SELECT m.* EXCLUDE (first_win),
      CASE WHEN m.first_win < m.started_at THEN true WHEN NOT m.history_pending THEN false END AS client_before,
      date_diff('day', m.started_at, m.sold_at) AS days_to_sale,
      CASE WHEN m.sold_at <= m.started_at + INTERVAL 60 DAY THEN true
           WHEN NOT m.history_pending AND (SELECT max(bitrix_pulled_at) FROM build_info) >= m.started_at + INTERVAL 60 DAY THEN false END AS sold_within_60_days
    FROM m`,
  },
  v_ml_features: {
    comment: 'Quote-level analytical and ML feature table (test runs left out): normalized radius/tenure, fleet and driver aggregates, prior coverage, quoted premiums, and detoxed Bitrix outcome labels (filter WHERE is_pure_net_new_ca for clean commercial-auto analysis)',
    sql: `WITH veh AS (
      SELECT session,
        sum(value) AS total_fleet_value,
        max(value) AS max_vehicle_value,
        round(avg(extract(year FROM q.started_at) - v.year), 1) AS avg_vehicle_age
      FROM quote_vehicles v JOIN v_quotes q USING (session)
      GROUP BY 1),
    drv AS (
      SELECT session,
        min(age) AS min_driver_age,
        bool_or(age < 25) AS has_under_25_driver,
        bool_or(cdl = true) AS has_cdl_driver,
        bool_or(excluded = true) AS has_excluded_driver
      FROM quote_drivers
      GROUP BY 1),
    pri AS (
      SELECT session,
        bool_or(has_coverage) AS has_prior_insurance,
        min(expires) FILTER (WHERE has_coverage) AS earliest_prior_expiry
      FROM quote_prior_insurance
      GROUP BY 1),
    car AS (
      SELECT session,
        bool_or(carrier IN ('progressive', 'geico', 'amwins')) AS quoted_ca,
        bool_or(carrier IN ('progressive-pa', 'geico-pa')) AS quoted_pa
      FROM quote_carriers
      GROUP BY 1),
    prem AS (
      SELECT session,
        count(DISTINCT carrier) AS carriers_priced,
        min(total) FILTER (WHERE carrier = 'progressive') AS progressive_premium,
        min(term_months) FILTER (WHERE carrier = 'progressive') AS progressive_term_months,
        min(total) FILTER (WHERE carrier = 'geico') AS geico_premium,
        min(term_months) FILTER (WHERE carrier = 'geico') AS geico_term_months
      FROM v_quote_premium
      GROUP BY 1),
    comparable AS (
      SELECT session, min(total) AS best_commercial_premium, min(term_months) AS best_commercial_term_months
      FROM v_quote_premium
      WHERE carrier IN ('progressive', 'geico')
      GROUP BY 1
      HAVING min(coalesce(term_months, 0)) > 0 AND min(term_months) = max(term_months)),
    sales AS (
      -- A shared PDF identifies no single deal. Keep its individual matches in v_quote_sales.
      SELECT *, CASE WHEN sold_at IS NOT NULL THEN true WHEN NOT history_pending THEN false END AS sold_after_quote
      FROM v_quote_sales
      QUALIFY count(*) OVER (PARTITION BY session) = 1)
    SELECT q.session, q.intake_id, q.started_at, q.agent, q.profile_source,
      q.state, q.zip3, q.business_class, q.dot, q.dot_within_60_days,
      coalesce(q.years_in_business, q.years_experience) AS effective_tenure_years,
      q.radius_band,
      q.auto_liab_limit, q.cargo, q.cargo_limit, q.cargo_deductible, q.gl, q.ntl, q.hazmat, q.filings_required, q.has_claims,
      q.vehicles AS vehicle_count, q.trailers AS trailer_count,
      veh.total_fleet_value, veh.max_vehicle_value, veh.avg_vehicle_age,
      q.drivers AS driver_count,
      drv.min_driver_age, drv.has_under_25_driver, drv.has_cdl_driver, drv.has_excluded_driver,
      pri.has_prior_insurance, pri.earliest_prior_expiry,
      coalesce(car.quoted_ca, false) AS quoted_ca,
      coalesce(car.quoted_pa, false) AS quoted_pa,
      coalesce(prem.carriers_priced, 0) AS carriers_priced,
      comparable.best_commercial_premium, comparable.best_commercial_term_months,
      prem.progressive_premium, prem.progressive_term_months, prem.geico_premium, prem.geico_term_months,
      sales.deal_id, sales.sold_after_quote, sales.client_before,
      sales.had_expired_rescue, sales.is_phantom_renewal, sales.is_pa_ca_contact, sales.is_aor,
      (coalesce(sales.product_clean = 'Commercial Auto', false)
        AND coalesce(car.quoted_ca, false)
        AND NOT coalesce(car.quoted_pa, false)
        AND sales.client_before IS FALSE
        AND sales.confirmed_non_aor AND NOT sales.history_pending
        AND coalesce(sales.policy_type, 'First (New)') != 'Renewal'
        AND NOT coalesce(sales.is_phantom_renewal, false)) AS is_pure_net_new_ca,
      sales.sold_within_60_days,
      sales.days_to_sale, sales.bound_carrier, sales.bound_premium, sales.opportunity,
      sales.product, sales.product_clean, sales.policy_type, sales.lead_source, sales.rejection_reason, sales.not_interested_reason
    FROM v_quotes q
    LEFT JOIN veh USING (session)
    LEFT JOIN drv USING (session)
    LEFT JOIN pri USING (session)
    LEFT JOIN car USING (session)
    LEFT JOIN prem USING (session)
    LEFT JOIN comparable USING (session)
    LEFT JOIN sales USING (session)`,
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
    for (const [c, , note] of columns) if (note) out.push(`COMMENT ON COLUMN ${name}.${c} IS ${sqlString(note)}`);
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
const str = (v) => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : null);
const strs = (v) => (Array.isArray(v) ? v.map(str).filter((x) => x !== null) : []);
const cast = { VARCHAR: str, INTEGER: int, BOOLEAN: bool };
const group = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : null);
const list = (v) => (Array.isArray(v) ? v.map(group).filter(Boolean) : []);
const PROFILE_UNITS = 50; // the most units a profile list holds (PROFILE_UNITS in server/index.mjs)
const PROFILE_GROUPS = ['business', 'operations', 'vehicles', 'trailers', 'trailerInfo', 'drivers', 'coverage', 'priorInsurance', 'hasClaims'];

function radiusBand(operations) {
  const parsed = parseRadius(str(operations?.radius));
  const miles = int(operations?.radiusMiles) ?? parsed.miles;
  if (miles === null) return parsed.kind === 'long-haul' ? 'long_haul' : null;
  return miles <= 100 ? 'local' : miles <= 500 ? 'regional' : 'long_haul';
}

// Historical coverage uses the logged month. Only the intake has the full date
// needed to decide whether the policy is still current on a carrier page.
function priorCoverage(policy) {
  if (policy.expires === 'none') return false;
  if (typeof policy.expires !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(policy.expires)) return null;
  if (noProofOfPrior(policy) && !hasAutoTypeAndLimit(policy)) return null;
  return true;
}

/** The events table: every stored event (readEvents), once per id. */
export function eventRows(stored) {
  return stored.map((e) => ({
    id: str(e.id), t: iso(e.t), received_at: iso(e.receivedAt), type: str(e.type), session: str(e.session), intake_id: str(e.intakeId),
    carrier: str(e.carrier), page: str(e.page), agent: str(e.agent), install: str(e.install), version: str(e.v), body: JSON.stringify(e),
  }));
}

/**
 * The derived tables' rows, from the events the reviews read.
 * @param {object[]} events  loadEvents(): in time order, test page and blank pages left out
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

  const rows = { quotes: [], quote_vehicles: [], quote_drivers: [], quote_prior_insurance: [], quote_carriers: [], quote_premiums: [], answers: [] };
  for (const [session, l] of loaded) {
    const p = profiles.get(session) ?? null;
    // A profile value when the profile has it (a group the server dropped doesn't), else `fallback`.
    const from = (g, k, fallback = null) => (group(p?.[g]) && Object.hasOwn(p[g], k) ? p[g][k] : fallback);
    // The profile's count, as corrected; the load's when the profile stopped at its 50 units.
    const units = (g, k) => {
      const counted = int(l.counts?.[k]);
      if (!Array.isArray(p?.[g])) return counted;
      return p[g].length >= PROFILE_UNITS && counted > p[g].length ? counted : p[g].length;
    };
    const vehicles = list(p?.vehicles);
    rows.quotes.push({
      session, intake_id: str(l.intakeId), agent: str(l.agent), install: str(l.install), started_at: iso(l.t), last_at: iso(lastAt.get(session)),
      version: str(l.v), channel: str(l.channel), is_test: tests.has(session),
      profile_source: p ? 'event' : null, profile_dropped: p ? strs(p.dropped) : null,
      state: str(from('business', 'state', l.state)), business_class: str(from('business', 'businessClass', l.businessClass)),
      ...Object.fromEntries(PROFILE_COLUMNS.map(([c, g, k, type]) => [c, cast[type](from(g, k))])),
      radius_band: radiusBand(p?.operations),
      vehicle_types: Array.isArray(p?.vehicles) ? [...new Set(strs(vehicles.map((v) => v.type)))] : strs(l.vehicleTypes),
      drivers: units('drivers', 'drivers'), vehicles: units('vehicles', 'vehicles'), trailers: units('trailers', 'trailers'),
      requested: strs(l.coverages),
      has_claims: p ? bool(p.hasClaims) : null,
      profile: p ? Object.fromEntries(PROFILE_GROUPS.filter((g) => Object.hasOwn(p, g)).map((g) => [g, p[g]])) : null,
    });
    for (const kind of ['vehicle', 'trailer']) {
      list(p?.[`${kind}s`]).forEach((u, i) => rows.quote_vehicles.push({ session, kind, n: i + 1, type: str(u.type), year: int(u.year), make: str(u.make), model: str(u.model), value: int(u.value) }));
    }
    list(p?.drivers).forEach((d, i) => rows.quote_drivers.push({
      session, n: i + 1, age: int(d.age), license_state: str(d.licenseState), cdl: bool(d.cdl), cdl_year: int(d.cdlYear),
      excluded: bool(d.excluded), marital_status: str(d.maritalStatus), gender: str(d.gender),
    }));
    list(p?.priorInsurance).forEach((x, i) => rows.quote_prior_insurance.push({
      session, n: i + 1, type: str(x.type), insurer: str(x.carrier), policy_limit: str(x.limit), expires: str(x.expires),
      has_coverage: priorCoverage(x),
    }));
  }

  for (const q of quoteOutcomes(events, quoted)) {
    rows.quote_carriers.push({
      session: q.session, carrier: q.carrier, first_at: iso(q.first), last_at: iso(q.last), last_page: q.lastPage,
      // As the weekly numbers read it: done first, then declined.
      outcome: q.done ? 'done' : q.declined ? 'declined' : 'stopped', done: q.done, declined: q.declined, logins: q.logins,
    });
  }

  // Premiums (src/premium.js), as logged.
  const amount = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  for (const e of events) {
    if (e.type !== 'quote_premium' || !quoted.has(e.session) || amount(e.total) === null) continue;
    rows.quote_premiums.push({ session: e.session, carrier: str(e.carrier), quoted_at: iso(e.t), page: str(e.page), step: str(e.step),
      total: e.total, term_months: int(e.termMonths), due_today: amount(e.dueToday), payments: int(e.payments), payment: amount(e.payment) });
  }

  for (const [session, perSession] of finalAnswers(events)) {
    if (!quoted.has(session)) continue;
    for (const [k, a] of perSession) {
      rows.answers.push({
        session, carrier: a.carrier, question: a.question, unit: k.slice(a.question.length + 1), page: str(a.page), step: str(a.step),
        label: str(a.label), control_kind: str(a.kind), value: str(a.value), answered_by: str(a.source), rule_source: str(a.ruleSource),
        intake_path: str(a.mappedPath), corrected: !!a.corrected, left_to_agent: !!a.leftToAgent,
        rules: str(a.fillRules), carrier_rules: str(a.carrierRules), matches_intake: Array.isArray(a.matches) ? strs(a.matches) : null,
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
