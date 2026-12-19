// The control center's analytics (docs/control-center.md): named queries over the quoting history
// warehouse (server-data/warehouse.duckdb, built by npm run warehouse; docs/quoting-history-database.md),
// opened read-only and closed after each batch so a rebuild can swap the file. Every rate comes with
// the count it was taken over (`n`), so a screen can grey out a rate on too few quotes: the queries
// never hide a small group, they say how small it is. Test runs are out: every query starts from
// v_quotes (or a view built on it).
//
// Each query is one SELECT, run as written by the DuckDB command line too:
// `duckdb -readonly server-data/warehouse.duckdb` and paste it (the tests run every one).

import fs from 'node:fs';

/** Fewer than this many in a group: its rate is shown as a hint, not a finding (the screens grey it). */
export const MIN_N = 10;

/**
 * @typedef {object} Analytic
 * @property {string} title
 * @property {string} read  how to read it: what the unit is, what it can't say
 * @property {string} sql
 * @property {boolean} [sales]  needs the Bitrix tables (empty without npm run bitrix)
 */

/** @type {Record<string, Analytic>} */
export const ANALYTICS = {
  overview: {
    title: 'The warehouse',
    read: 'Quotes are panel sessions that reached a carrier page, test runs left out. Profiles exist from the release that sends intake_profile; older quotes only have the summary logged on load.',
    sql: `SELECT
      (SELECT count(*) FROM v_quotes) AS quotes,
      (SELECT count(DISTINCT intake_id) FROM v_quotes) AS intakes,
      (SELECT count(*) FROM v_quotes WHERE profile_source IS NOT NULL) AS with_profile,
      (SELECT count(*) FROM quotes WHERE is_test) AS test_runs,
      (SELECT count(*) FROM v_quote_premium) AS premiums,
      (SELECT count(*) FROM deals) AS deals,
      (SELECT min(started_at) FROM v_quotes) AS first_quote,
      (SELECT max(started_at) FROM v_quotes) AS last_quote,
      b.built_at, b.commit, b.dirty, b.events, b.last_event, b.bitrix_pulled_at
    FROM build_info b`,
  },
  funnel: {
    title: 'How quotes end, per carrier',
    read: 'One row per quote and carrier worked. Done: reached the final page or printed after its own fill. Declined: the carrier refused (Progressive declination, GEICO referral). Stopped: left anywhere else, which includes quotes the agent finished by hand.',
    sql: `SELECT qc.carrier,
      count(*) AS n,
      count(*) FILTER (WHERE qc.outcome = 'done') AS done,
      count(*) FILTER (WHERE qc.outcome = 'declined') AS declined,
      count(*) FILTER (WHERE qc.outcome = 'stopped') AS stopped,
      round(100.0 * count(*) FILTER (WHERE qc.outcome = 'done') / count(*), 1) AS done_pct,
      round(100.0 * count(*) FILTER (WHERE qc.outcome = 'declined') / count(*), 1) AS declined_pct,
      sum(qc.logins) AS logins_mid_quote
    FROM quote_carriers qc JOIN v_quotes q USING (session)
    GROUP BY 1 ORDER BY n DESC`,
  },
  weekly: {
    title: 'Quotes per week',
    read: 'Weeks start on Monday in the control center\'s time zone; a week without quotes shows as 0 (no events arrived from 2026-10-11 to 10-18). A quote worked on two carriers counts once in quotes and once per carrier in carrier_rows.',
    sql: `WITH w AS (
      SELECT date_trunc('week', q.started_at)::date AS week,
        count(DISTINCT q.session) AS quotes,
        count(*) AS carrier_rows,
        count(DISTINCT q.session) FILTER (WHERE qc.outcome = 'done') AS done_somewhere,
        count(DISTINCT q.session) FILTER (WHERE qc.outcome = 'declined') AS declined_somewhere,
        count(DISTINCT q.agent) AS agents
      FROM v_quotes q JOIN quote_carriers qc USING (session) GROUP BY 1),
    span AS (SELECT unnest(generate_series(min(week), max(week), INTERVAL 7 DAY))::date AS week FROM w)
    SELECT span.week::VARCHAR AS week, coalesce(w.quotes, 0) AS quotes, coalesce(w.carrier_rows, 0) AS carrier_rows,
      coalesce(w.done_somewhere, 0) AS done_somewhere, coalesce(w.declined_somewhere, 0) AS declined_somewhere, coalesce(w.agents, 0) AS agents
    FROM span LEFT JOIN w USING (week) ORDER BY span.week`,
  },
  autofill: {
    title: 'Who answered the questions, per carrier',
    read: 'Final answers per question and unit (finalAnswers). autofill_pct is of the answers someone gave (autofill, agent or the page left standing). corrected_pct is of the answers autofill gave: the agent changed it afterwards.',
    sql: `WITH a AS (
      SELECT a.carrier, a.answered_by, a.corrected, a.rule_source FROM answers a JOIN v_quotes q USING (session))
    SELECT carrier,
      count(*) AS n,
      count(*) FILTER (WHERE answered_by = 'autofill') AS autofill,
      count(*) FILTER (WHERE answered_by = 'agent') AS agent,
      count(*) FILTER (WHERE answered_by = 'page') AS page_default,
      count(*) FILTER (WHERE answered_by IS NULL) AS unseen,
      round(100.0 * count(*) FILTER (WHERE answered_by = 'autofill') / nullif(count(*) FILTER (WHERE answered_by IS NOT NULL), 0), 1) AS autofill_pct,
      count(*) FILTER (WHERE corrected) AS corrected,
      round(100.0 * count(*) FILTER (WHERE corrected) / nullif(count(*) FILTER (WHERE answered_by = 'autofill' OR corrected), 0), 2) AS corrected_pct
    FROM a GROUP BY 1 ORDER BY n DESC`,
  },
  ruleSources: {
    title: 'Corrections by where the answer came from',
    read: 'Of the answers autofill gave from each kind of rule, how many the agent changed. A TNI standard that agents keep changing is a standard to revisit; builds from before source was logged have none.',
    sql: `SELECT coalesce(a.rule_source, '(not logged)') AS rule_source,
      count(*) AS n,
      count(*) FILTER (WHERE a.corrected) AS corrected,
      round(100.0 * count(*) FILTER (WHERE a.corrected) / count(*), 2) AS corrected_pct,
      count(DISTINCT a.session) AS quotes
    FROM answers a JOIN v_quotes q USING (session)
    WHERE a.answered_by = 'autofill' OR a.corrected
    GROUP BY 1 ORDER BY n DESC`,
  },
  topCorrected: {
    title: 'Questions agents correct most',
    read: 'Per carrier question (the learner\'s key, which survives renumbering), the quotes where autofill answered it and the agent changed it — split between earlier rules and the carrier\'s current rules (carrier_rules, else rules, else latest version). Current rules: the carrier\'s newest rules fingerprint with at least 10 quotes (a stray quote on a newer build doesn\'t make them current). Fixed: changed on at least 3 of 10+ quotes earlier (15% or more), then 0% over at least 10 quotes on current rules; 0 so far: 0 on fewer than 10 (or low earlier rate); improved/worse: moved at least 15 points over 10+ quotes each; not seen now: autofill did not fill it on current rules. Up to 12 active and 8 resolved rows. Labels are redacted as logged.',
    sql: `WITH rev_rows AS (
      SELECT a.carrier, a.question, a.session, a.label, a.rule_source,
        a.answered_by, a.corrected, q.version, q.started_at,
        (a.carrier_rules IS NOT NULL OR a.rules IS NOT NULL) AS has_fp,
        coalesce(a.carrier_rules, a.rules, q.version) AS rev,
        CASE WHEN q.version IS NOT NULL
          THEN list_transform(string_split(q.version, '.'), x -> coalesce(try_cast(x AS INTEGER), 0))
        END AS semver
      FROM answers a JOIN v_quotes q USING (session)
    ),
    cur_rev AS (
      SELECT carrier, rev,
        arg_max(version, semver) AS current_version,
        count(DISTINCT session) AS carrier_quotes
      FROM rev_rows
      WHERE rev IS NOT NULL
      GROUP BY carrier, rev
      QUALIFY row_number() OVER (PARTITION BY carrier ORDER BY (count(DISTINCT session) >= 10) DESC, max(semver) DESC NULLS LAST, bool_or(has_fp) DESC, max(started_at) DESC, count(DISTINCT session) DESC) = 1
    ),
    agg AS (
      SELECT r.carrier, r.question,
        min(r.label) AS label,
        arg_max(r.rule_source, r.started_at) FILTER (WHERE r.rule_source IS NOT NULL) AS rule_source,
        any_value(c.current_version) AS current_version,
        any_value(c.carrier_quotes) AS carrier_quotes,
        (any_value(c.rev) IS NOT NULL) AS has_current,
        count(DISTINCT r.session) FILTER (WHERE r.corrected) AS corrected_quotes,
        count(DISTINCT r.session) FILTER (WHERE r.answered_by = 'autofill' OR r.corrected) AS autofilled_quotes,
        round(100.0 * count(DISTINCT r.session) FILTER (WHERE r.corrected)
          / nullif(count(DISTINCT r.session) FILTER (WHERE r.answered_by = 'autofill' OR r.corrected), 0), 1) AS corrected_pct,
        count(DISTINCT r.session) FILTER (WHERE r.corrected AND coalesce(r.rev = c.rev, false)) AS now_corrected,
        count(DISTINCT r.session) FILTER (WHERE (r.answered_by = 'autofill' OR r.corrected) AND coalesce(r.rev = c.rev, false)) AS now_autofilled,
        round(100.0 * count(DISTINCT r.session) FILTER (WHERE r.corrected AND coalesce(r.rev = c.rev, false))
          / nullif(count(DISTINCT r.session) FILTER (WHERE (r.answered_by = 'autofill' OR r.corrected) AND coalesce(r.rev = c.rev, false)), 0), 1) AS now_pct,
        count(DISTINCT r.session) FILTER (WHERE r.corrected AND NOT coalesce(r.rev = c.rev, false)) AS earlier_corrected,
        count(DISTINCT r.session) FILTER (WHERE (r.answered_by = 'autofill' OR r.corrected) AND NOT coalesce(r.rev = c.rev, false)) AS earlier_autofilled,
        round(100.0 * count(DISTINCT r.session) FILTER (WHERE r.corrected AND NOT coalesce(r.rev = c.rev, false))
          / nullif(count(DISTINCT r.session) FILTER (WHERE (r.answered_by = 'autofill' OR r.corrected) AND NOT coalesce(r.rev = c.rev, false)), 0), 1) AS earlier_pct
      FROM rev_rows r LEFT JOIN cur_rev c USING (carrier)
      GROUP BY r.carrier, r.question
      HAVING count(DISTINCT r.session) FILTER (WHERE r.corrected) >= 3
    ),
    classified AS (
      SELECT carrier, label, rule_source, current_version,
        corrected_quotes, autofilled_quotes, corrected_pct,
        earlier_corrected, earlier_autofilled, earlier_pct,
        now_corrected, now_autofilled, now_pct,
        CASE
          WHEN NOT has_current THEN NULL
          WHEN earlier_autofilled = 0 THEN 'active'
          WHEN earlier_corrected > 0 AND now_autofilled = 0 THEN CASE WHEN carrier_quotes >= 10 THEN 'not seen now' ELSE 'thin' END
          WHEN earlier_corrected >= 3 AND earlier_autofilled >= 10 AND now_corrected = 0 AND now_autofilled >= 10 AND earlier_pct >= 15 THEN 'fixed'
          WHEN earlier_corrected > 0 AND now_corrected = 0 THEN '0 so far'
          WHEN earlier_autofilled >= 10 AND now_autofilled >= 10 AND now_pct <= earlier_pct - 15 AND now_pct < 25 THEN 'improved'
          WHEN earlier_autofilled >= 10 AND now_autofilled >= 10 AND (now_pct >= earlier_pct + 15 OR (earlier_corrected = 0 AND now_pct >= 10)) THEN 'worse'
          ELSE 'active'
        END AS status
      FROM agg
    )
    SELECT * FROM classified
    QUALIFY row_number() OVER (
      PARTITION BY (status IN ('fixed', 'improved', '0 so far', 'not seen now', 'thin'))
      ORDER BY
        CASE
          WHEN status = 'worse' THEN 0
          WHEN status = 'active' THEN 1
          WHEN status = 'fixed' THEN 2
          WHEN status = 'improved' THEN 3
          WHEN status IN ('0 so far', 'not seen now') AND earlier_pct >= 15 THEN 4
          WHEN status = '0 so far' THEN 5
          WHEN status = 'not seen now' THEN 6
          ELSE 7
        END,
        CASE WHEN status IN ('fixed', 'improved', '0 so far', 'not seen now', 'thin') THEN corrected_quotes ELSE now_corrected END DESC,
        coalesce(now_pct, corrected_pct) DESC,
        corrected_quotes DESC
    ) <= CASE WHEN status IN ('fixed', 'improved', '0 so far', 'not seen now', 'thin') THEN 8 ELSE 12 END
    ORDER BY
      CASE
        WHEN status = 'worse' THEN 0
        WHEN status = 'active' THEN 1
        WHEN status = 'fixed' THEN 2
        WHEN status = 'improved' THEN 3
        WHEN status IN ('0 so far', 'not seen now') AND earlier_pct >= 15 THEN 4
        WHEN status = '0 so far' THEN 5
        WHEN status = 'not seen now' THEN 6
        ELSE 7
      END,
      now_corrected DESC, corrected_quotes DESC, corrected_pct DESC`,
  },
  leftToAgent: {
    title: 'Questions left to the agent',
    read: 'No rule knew the question, or a required one autofill could not answer — split between earlier rules and the carrier\'s current rules. Current rules: the carrier\'s newest rules fingerprint with at least 10 quotes. Fixed: no longer left on current rules and autofill answered it on at least 10 quotes; 0 so far: autofilled on fewer than 10 with none left; partial: both autofilled and left on current rules; not seen now: neither left nor autofilled on current rules. Up to 10 active and 8 resolved rows.',
    sql: `WITH rev_rows AS (
      SELECT a.carrier, a.question, a.session, a.label, a.page,
        a.answered_by, a.corrected, a.left_to_agent, q.version, q.started_at,
        (a.carrier_rules IS NOT NULL OR a.rules IS NOT NULL) AS has_fp,
        coalesce(a.carrier_rules, a.rules, q.version) AS rev,
        CASE WHEN q.version IS NOT NULL
          THEN list_transform(string_split(q.version, '.'), x -> coalesce(try_cast(x AS INTEGER), 0))
        END AS semver
      FROM answers a JOIN v_quotes q USING (session)
    ),
    cur_rev AS (
      SELECT carrier, rev,
        arg_max(version, semver) AS current_version,
        count(DISTINCT session) AS carrier_quotes
      FROM rev_rows
      WHERE rev IS NOT NULL
      GROUP BY carrier, rev
      QUALIFY row_number() OVER (PARTITION BY carrier ORDER BY (count(DISTINCT session) >= 10) DESC, max(semver) DESC NULLS LAST, bool_or(has_fp) DESC, max(started_at) DESC, count(DISTINCT session) DESC) = 1
    ),
    agg AS (
      SELECT r.carrier, r.question,
        min(r.label) AS label, min(r.page) AS page,
        any_value(c.current_version) AS current_version,
        any_value(c.carrier_quotes) AS carrier_quotes,
        (any_value(c.rev) IS NOT NULL) AS has_current,
        count(DISTINCT r.session) FILTER (WHERE r.left_to_agent) AS quotes,
        count(DISTINCT r.session) FILTER (WHERE r.left_to_agent AND r.answered_by = 'agent') AS agent_answered,
        count(DISTINCT r.session) FILTER (WHERE r.left_to_agent AND NOT coalesce(r.rev = c.rev, false)) AS earlier_left,
        count(DISTINCT r.session) FILTER (WHERE r.left_to_agent AND coalesce(r.rev = c.rev, false)) AS now_left,
        count(DISTINCT r.session) FILTER (WHERE (r.answered_by = 'autofill' OR r.corrected) AND coalesce(r.rev = c.rev, false)) AS now_autofilled
      FROM rev_rows r LEFT JOIN cur_rev c USING (carrier)
      GROUP BY r.carrier, r.question
      HAVING count(DISTINCT r.session) FILTER (WHERE r.left_to_agent) > 0
    ),
    classified AS (
      SELECT carrier, label, page, current_version,
        quotes, agent_answered, earlier_left, now_left, now_autofilled,
        CASE
          WHEN NOT has_current THEN NULL
          WHEN earlier_left = 0 AND now_autofilled > 0 THEN 'partial'
          WHEN earlier_left = 0 THEN 'active'
          WHEN now_left = 0 AND now_autofilled >= 10 AND earlier_left >= 3 THEN 'fixed'
          WHEN now_left = 0 AND now_autofilled > 0 THEN '0 so far'
          WHEN now_left = 0 THEN CASE WHEN carrier_quotes >= 10 THEN 'not seen now' ELSE 'thin' END
          WHEN now_autofilled > 0 THEN 'partial'
          ELSE 'active'
        END AS status
      FROM agg
    )
    SELECT * FROM classified
    QUALIFY row_number() OVER (
      PARTITION BY (status IN ('fixed', '0 so far', 'not seen now', 'thin'))
      ORDER BY
        CASE status WHEN 'active' THEN 0 WHEN 'partial' THEN 1 WHEN 'fixed' THEN 2 WHEN '0 so far' THEN 3 WHEN 'not seen now' THEN 4 ELSE 5 END,
        CASE WHEN status IN ('fixed', '0 so far', 'not seen now', 'thin') THEN quotes ELSE now_left END DESC,
        quotes DESC
    ) <= CASE WHEN status IN ('fixed', '0 so far', 'not seen now', 'thin') THEN 8 ELSE 10 END
    ORDER BY
      CASE status WHEN 'active' THEN 0 WHEN 'partial' THEN 1 WHEN 'fixed' THEN 2 WHEN '0 so far' THEN 3 WHEN 'not seen now' THEN 4 ELSE 5 END,
      now_left DESC, quotes DESC`,
  },
  premiums: {
    title: 'Quoted premiums, per carrier',
    read: 'The last premium each carrier page showed per quote, before underwriting: quoted, never bound. Annual only where the page says 12 months, so terms are not mixed; per_unit divides by the power units on the quote.',
    sql: `SELECT p.carrier,
      count(*) AS n,
      round(median(p.total)) AS median,
      round(quantile_cont(p.total, 0.25)) AS p25,
      round(quantile_cont(p.total, 0.75)) AS p75,
      count(*) FILTER (WHERE q.vehicles > 0) AS n_per_unit,
      round(median(p.total / q.vehicles) FILTER (WHERE q.vehicles > 0)) AS median_per_unit
    FROM v_quote_premium p JOIN v_quotes q USING (session)
    WHERE p.term_months = 12
    GROUP BY 1 ORDER BY n DESC`,
  },
  headToHead: {
    title: 'GEICO and Progressive on the same quote',
    read: 'Quotes priced by both commercial carriers, both annual. Which came back lower, and by how much (the other\'s premium over the lower one, median). Only quotes that reached both prices count, so it says nothing about quotes one carrier declined.',
    sql: `WITH g AS (SELECT session, total FROM v_quote_premium WHERE carrier = 'geico' AND term_months = 12),
         p AS (SELECT session, total FROM v_quote_premium WHERE carrier = 'progressive' AND term_months = 12)
    SELECT count(*) AS n,
      count(*) FILTER (WHERE g.total < p.total) AS geico_lower,
      count(*) FILTER (WHERE p.total < g.total) AS progressive_lower,
      count(*) FILTER (WHERE p.total = g.total) AS tied,
      round(100.0 * count(*) FILTER (WHERE g.total < p.total) / nullif(count(*), 0), 1) AS geico_lower_pct,
      round(median(greatest(g.total, p.total) / least(g.total, p.total)), 2) AS median_gap_ratio,
      round(median(abs(g.total - p.total))) AS median_gap_dollars
    FROM g JOIN p USING (session)`,
  },
  quoteTime: {
    title: 'Time on each carrier',
    read: 'From the quote\'s first to its last event on the carrier, in minutes, for quotes that ended done. It includes pauses (a call, lunch), so the median says more than the mean.',
    sql: `SELECT qc.carrier,
      count(*) AS n,
      round(median(date_diff('second', qc.first_at, qc.last_at)) / 60.0, 1) AS median_min,
      round(quantile_cont(date_diff('second', qc.first_at, qc.last_at), 0.25) / 60.0, 1) AS p25_min,
      round(quantile_cont(date_diff('second', qc.first_at, qc.last_at), 0.75) / 60.0, 1) AS p75_min
    FROM quote_carriers qc JOIN v_quotes q USING (session)
    WHERE qc.outcome = 'done'
    GROUP BY 1 ORDER BY n DESC`,
  },
  states: {
    title: 'Where clients are, and how their quotes go',
    read: 'Garaging state from the profile, else the summary on load. done_pct: quotes done on at least one carrier. declined_pct: declined by at least one.',
    sql: `WITH per AS (
      SELECT q.session, coalesce(q.state, '(none)') AS state,
        bool_or(qc.outcome = 'done') AS done, bool_or(qc.outcome = 'declined') AS declined
      FROM v_quotes q JOIN quote_carriers qc USING (session) GROUP BY 1, 2)
    SELECT state, count(*) AS n,
      round(100.0 * count(*) FILTER (WHERE done) / count(*), 1) AS done_pct,
      round(100.0 * count(*) FILTER (WHERE declined) / count(*), 1) AS declined_pct
    FROM per GROUP BY 1 ORDER BY n DESC LIMIT 12`,
  },
  classes: {
    title: 'Business classes',
    read: 'As written on the intake, trimmed and lower-cased. Median premium is the lowest annual premium a quote got from any carrier.',
    sql: `WITH low AS (SELECT session, min(total) AS best FROM v_quote_premium WHERE term_months = 12 GROUP BY 1),
         per AS (
      SELECT q.session, coalesce(lower(trim(q.business_class)), '(none)') AS business_class,
        bool_or(qc.outcome = 'done') AS done, bool_or(qc.outcome = 'declined') AS declined
      FROM v_quotes q JOIN quote_carriers qc USING (session) GROUP BY 1, 2)
    SELECT per.business_class, count(*) AS n,
      round(100.0 * count(*) FILTER (WHERE done) / count(*), 1) AS done_pct,
      round(100.0 * count(*) FILTER (WHERE declined) / count(*), 1) AS declined_pct,
      count(low.best) AS n_priced,
      round(median(low.best)) AS median_best_premium
    FROM per LEFT JOIN low USING (session)
    GROUP BY 1 ORDER BY n DESC LIMIT 12`,
  },
  fleet: {
    title: 'Fleet size',
    read: 'Power units on the quote (profile, else the summary on load). Per unit: the lowest annual premium over the units. Bigger fleets are where a percent saved is the most money.',
    sql: `WITH low AS (SELECT session, min(total) AS best FROM v_quote_premium WHERE term_months = 12 GROUP BY 1),
         per AS (
      SELECT q.session, q.vehicles,
        CASE WHEN q.vehicles IS NULL OR q.vehicles = 0 THEN '(unknown)' WHEN q.vehicles = 1 THEN '1' WHEN q.vehicles <= 3 THEN '2-3'
             WHEN q.vehicles <= 9 THEN '4-9' ELSE '10+' END AS units,
        bool_or(qc.outcome = 'done') AS done, bool_or(qc.outcome = 'declined') AS declined
      FROM v_quotes q JOIN quote_carriers qc USING (session) GROUP BY 1, 2)
    SELECT units, count(*) AS n,
      round(100.0 * count(*) FILTER (WHERE done) / count(*), 1) AS done_pct,
      round(100.0 * count(*) FILTER (WHERE declined) / count(*), 1) AS declined_pct,
      count(low.best) AS n_priced,
      round(median(low.best)) AS median_best_premium,
      round(median(low.best / per.vehicles) FILTER (WHERE per.vehicles > 0)) AS median_per_unit
    FROM per LEFT JOIN low USING (session)
    GROUP BY 1 ORDER BY min(coalesce(per.vehicles, 0))`,
  },
  authority: {
    title: 'New ventures and established carriers',
    read: 'From the profile only (quotes without one are left out): a USDOT number given, none and expected within 60 days (a new venture), or none and no answer. Carriers decline new ventures more; this is how much more on TNI\'s quotes.',
    sql: `WITH per AS (
      SELECT q.session,
        CASE WHEN q.dot = 'given' THEN 'USDOT given' WHEN q.dot_within_60_days THEN 'new venture' ELSE 'no USDOT, unknown' END AS authority,
        bool_or(qc.outcome = 'done') AS done, bool_or(qc.outcome = 'declined') AS declined,
        bool_or(qc.carrier = 'geico' AND qc.outcome = 'declined') AS geico_declined, bool_or(qc.carrier = 'geico') AS on_geico
      FROM v_quotes q JOIN quote_carriers qc USING (session)
      WHERE q.profile_source IS NOT NULL GROUP BY 1, 2)
    SELECT authority, count(*) AS n,
      round(100.0 * count(*) FILTER (WHERE done) / count(*), 1) AS done_pct,
      round(100.0 * count(*) FILTER (WHERE declined) / count(*), 1) AS declined_pct,
      count(*) FILTER (WHERE on_geico) AS n_geico,
      round(100.0 * count(*) FILTER (WHERE geico_declined) / nullif(count(*) FILTER (WHERE on_geico), 0), 1) AS geico_declined_pct
    FROM per GROUP BY 1 ORDER BY n DESC`,
  },
  agents: {
    title: 'Agents',
    read: 'Per agent initials (as typed in the panel; quotes without initials apart). corrected_pct: of the answers autofill gave on their quotes, the share they changed. Sales columns need a Bitrix pull.',
    sql: `WITH c AS (
      SELECT a.session, count(*) FILTER (WHERE a.answered_by = 'autofill' OR a.corrected) AS auto, count(*) FILTER (WHERE a.corrected) AS corrected
      FROM answers a GROUP BY 1),
    s AS (SELECT session, bool_or(sold_at IS NOT NULL) AS sold FROM v_quote_sales GROUP BY 1),
    o AS (SELECT session, bool_or(outcome = 'done') AS done FROM quote_carriers GROUP BY 1)
    SELECT coalesce(q.agent, '(no initials)') AS agent, count(*) AS n,
      round(100.0 * count(*) FILTER (WHERE o.done) / count(*), 1) AS done_pct,
      round(100.0 * sum(c.corrected) / nullif(sum(c.auto), 0), 2) AS corrected_pct,
      count(s.session) AS n_on_deal,
      count(*) FILTER (WHERE s.sold) AS sold_after_quote,
      max(q.started_at) AS last_quote
    FROM v_quotes q LEFT JOIN c USING (session) LEFT JOIN s USING (session) LEFT JOIN o USING (session)
    GROUP BY 1 ORDER BY n DESC`,
  },
  versions: {
    title: 'Builds',
    read: 'Per extension version the quote was started on, newest version first. Builds under 10 quotes are shown greyed as a hint and never make a finding. A rise in corrected_pct on a new build is a rule that got worse.',
    sql: `WITH c AS (
      SELECT a.session, count(*) FILTER (WHERE a.answered_by = 'autofill' OR a.corrected) AS auto, count(*) FILTER (WHERE a.corrected) AS corrected
      FROM answers a GROUP BY 1)
    SELECT q.version, any_value(q.channel) AS channel, count(*) AS n,
      sum(c.auto) AS autofilled, round(100.0 * sum(c.corrected) / nullif(sum(c.auto), 0), 2) AS corrected_pct,
      min(q.started_at)::date::VARCHAR AS first_day
    FROM v_quotes q LEFT JOIN c USING (session)
    WHERE q.version IS NOT NULL
    GROUP BY 1
    ORDER BY list_transform(string_split(q.version, '.'), x -> coalesce(try_cast(x AS INTEGER), 0)) DESC, first_day DESC, n DESC
    LIMIT 12`,
  },
  sales: {
    title: 'Did the quoted client buy?',
    read: 'Quotes matched to the Bitrix deal holding their intake PDF. client_before: the deal was sold before the quote (a renewal or re-quote). sold_60d_pct is over new-client quotes whose full 60 days have passed by the last pull (known_60d) — recent sales are excluded from that rate so winners do not skew it.',
    sales: true,
    sql: `WITH b AS (SELECT max(bitrix_pulled_at) AS pulled FROM build_info)
    SELECT
      (SELECT count(*) FROM v_quotes) AS quotes,
      count(DISTINCT s.session) AS on_a_deal,
      count(DISTINCT s.deal_id) AS deals,
      count(DISTINCT s.session) FILTER (WHERE s.client_before) AS client_before,
      count(DISTINCT s.session) FILTER (WHERE s.sold_at IS NOT NULL) AS sold_after_quote,
      count(DISTINCT s.session) FILTER (WHERE NOT s.client_before AND b.pulled >= s.started_at + INTERVAL 60 DAY) AS known_60d,
      count(DISTINCT s.session) FILTER (WHERE NOT s.client_before AND b.pulled >= s.started_at + INTERVAL 60 DAY AND s.sold_within_60_days) AS sold_60d,
      round(100.0 * count(DISTINCT s.session) FILTER (WHERE NOT s.client_before AND b.pulled >= s.started_at + INTERVAL 60 DAY AND s.sold_within_60_days)
        / nullif(count(DISTINCT s.session) FILTER (WHERE NOT s.client_before AND b.pulled >= s.started_at + INTERVAL 60 DAY), 0), 1) AS sold_60d_pct,
      median(s.days_to_sale) AS median_days_to_sale
    FROM v_quote_sales s CROSS JOIN b`,
  },
  salesByCarrier: {
    title: 'Sales by the carriers a quote reached',
    read: 'New clients only (client_before left out), by whether the quote was done on each carrier. Which carrier they bought from is not pulled from Bitrix, so this says which quotes sell, not which carrier sold.',
    sales: true,
    sql: `SELECT qc.carrier, qc.outcome,
      count(DISTINCT s.session) AS n,
      count(DISTINCT s.session) FILTER (WHERE s.sold_at IS NOT NULL) AS sold_after_quote,
      round(100.0 * count(DISTINCT s.session) FILTER (WHERE s.sold_at IS NOT NULL) / nullif(count(DISTINCT s.session), 0), 1) AS sold_pct,
      median(s.days_to_sale) AS median_days_to_sale
    FROM v_quote_sales s JOIN quote_carriers qc USING (session)
    WHERE NOT s.client_before
    GROUP BY 1, 2 ORDER BY 1, n DESC`,
  },
  // The Sales view's (docs/control-center.md): Bitrix deals the quotes' intake PDFs sit on. A client
  // is a deal (deal_id), never a quote; client_before (a renewal or re-quote) is kept apart.
  salesWeekly: {
    title: 'New clients quoted, and how many bought',
    read: 'Per week the quote started: distinct Bitrix deals quoted that were not clients before, and how many of them moved to a sold stage after the quote. A deal quoted in two weeks counts in both. Recent weeks are still open: a client often buys weeks after the quote, so their share only grows.',
    sales: true,
    sql: `SELECT date_trunc('week', started_at)::date::VARCHAR AS week,
      count(DISTINCT deal_id) FILTER (WHERE NOT client_before) AS new_clients,
      count(DISTINCT deal_id) FILTER (WHERE NOT client_before AND sold_at IS NOT NULL) AS sold,
      count(DISTINCT deal_id) FILTER (WHERE client_before) AS existing_clients
    FROM v_quote_sales
    GROUP BY 1 ORDER BY 1 DESC LIMIT 26`,
  },
  bitrixSold: {
    title: 'Every policy sold in Bitrix, and how many the tool quoted',
    read: 'Moves to a sold stage per week in the pipeline pulled, from the first quote on (and never before the pull\'s start, bitrix_since: older deals untouched since are not pulled). quoted_by_tool: the deal held an intake PDF a quote used before the sale. The rest were quoted by hand or from a PDF not on the deal.',
    sales: true,
    sql: `WITH b AS (SELECT max(bitrix_since) AS since FROM build_info),
    first_quote AS (SELECT qd.deal_id, min(q.started_at) AS at FROM quote_deals qd JOIN v_quotes q USING (session) GROUP BY 1),
    s AS (SELECT deal_id, moved_at FROM deal_stages WHERE stage_semantics = 'success')
    SELECT date_trunc('week', s.moved_at)::date::VARCHAR AS week,
      count(*) AS sold,
      count(*) FILTER (WHERE f.at <= s.moved_at) AS quoted_by_tool
    FROM s CROSS JOIN b LEFT JOIN first_quote f USING (deal_id)
    WHERE s.moved_at >= greatest(coalesce(b.since, TIMESTAMPTZ '1970-01-01'), (SELECT min(started_at) FROM v_quotes))
    GROUP BY 1 ORDER BY 1 DESC LIMIT 26`,
  },
  salesStages: {
    title: 'Where quoted new clients stand in Bitrix',
    read: 'Distinct deals quoted that were not clients before, by their Bitrix stage now. Not interested for now and Expired & Archived are open stages in Bitrix (process), not losses.',
    sales: true,
    sql: `SELECT stage_name, any_value(stage_semantics) AS kind, count(DISTINCT deal_id) AS deals,
      count(DISTINCT deal_id) FILTER (WHERE sold_at IS NOT NULL) AS sold_after_quote
    FROM v_quote_sales WHERE NOT client_before
    GROUP BY 1 ORDER BY deals DESC LIMIT 25`,
  },
  salesAgents: {
    title: 'Sales by agent',
    read: 'Per agent initials: distinct deals they quoted that were not clients before, how many bought after the quote, and the 60-day rate over the deals whose 60 days have passed by the last pull (known_60d). A deal two agents quoted counts for both.',
    sales: true,
    sql: `WITH b AS (SELECT max(bitrix_pulled_at) AS pulled FROM build_info)
    SELECT coalesce(s.agent, '(no initials)') AS agent,
      count(DISTINCT s.deal_id) AS n,
      count(DISTINCT s.deal_id) FILTER (WHERE s.sold_at IS NOT NULL) AS sold,
      count(DISTINCT s.deal_id) FILTER (WHERE b.pulled >= s.started_at + INTERVAL 60 DAY) AS known_60d,
      round(100.0 * count(DISTINCT s.deal_id) FILTER (WHERE b.pulled >= s.started_at + INTERVAL 60 DAY AND s.sold_within_60_days)
        / nullif(count(DISTINCT s.deal_id) FILTER (WHERE b.pulled >= s.started_at + INTERVAL 60 DAY), 0), 1) AS sold_60d_pct,
      median(s.days_to_sale) AS median_days_to_sale
    FROM v_quote_sales s CROSS JOIN b
    WHERE NOT s.client_before
    GROUP BY 1 ORDER BY n DESC LIMIT 30`,
  },
  salesRecent: {
    title: 'Latest sales after a quote',
    read: 'Deals that moved to a sold stage after a quote of their intake PDF, newest sale first. Open a row to see the quote\'s records (the last quote before the sale).',
    sales: true,
    sql: `WITH s AS (
      SELECT deal_id, min(sold_at) AS sold_at, any_value(stage_name) AS stage_name, bool_or(client_before) AS client_before,
        min(started_at) AS first_quote, count(DISTINCT session) AS quotes, string_agg(DISTINCT coalesce(agent, '–'), ', ') AS agents,
        arg_max(session, started_at) AS session
      FROM v_quote_sales WHERE sold_at IS NOT NULL GROUP BY 1)
    SELECT s.deal_id, s.sold_at, s.stage_name, s.client_before, s.quotes, s.agents, s.session,
      date_diff('day', s.first_quote, s.sold_at) AS days_from_first_quote,
      (SELECT string_agg(DISTINCT c.carrier, ', ') FROM quote_deals qd JOIN quote_carriers c USING (session) WHERE qd.deal_id = s.deal_id) AS carriers
    FROM s ORDER BY s.sold_at DESC LIMIT 30`,
  },
  salesOpen: {
    title: 'Quoted new clients still open',
    read: 'Deals quoted in the last 60 days that were not clients before, have not bought, and sit in an open Bitrix stage other than Not interested for now and Expired & Archived: the ones still worth a call. Newest quote first.',
    sales: true,
    sql: `WITH b AS (SELECT max(bitrix_pulled_at) AS pulled FROM build_info),
    s AS (
      SELECT deal_id, any_value(stage_name) AS stage_name, any_value(stage_semantics) AS kind, max(started_at) AS last_quote,
        count(DISTINCT session) AS quotes, string_agg(DISTINCT coalesce(agent, '–'), ', ') AS agents, arg_max(session, started_at) AS session
      FROM v_quote_sales WHERE NOT client_before AND sold_at IS NULL GROUP BY 1)
    SELECT s.deal_id, s.stage_name, s.last_quote, s.quotes, s.agents, s.session,
      date_diff('day', s.last_quote, b.pulled) AS days_since_quote,
      (SELECT min(p.total) FROM quote_deals qd JOIN v_quote_premium p USING (session) WHERE qd.deal_id = s.deal_id) AS best_premium
    FROM s CROSS JOIN b
    WHERE s.kind = 'process' AND s.stage_name NOT IN ('Not interested for now', 'Expired & Archived')
      AND s.last_quote >= b.pulled - INTERVAL 60 DAY
    ORDER BY s.last_quote DESC LIMIT 40`,
  },
};

/** DuckDB's values as JSON: big integers as numbers, times as ISO text. */
export function plain(/** @type {unknown} */ v) {
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') {
    // DuckDB's DATE, TIME and DECIMAL values print as their SQL text.
    const text = String(v);
    if (text !== '[object Object]') return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  }
  return v;
}

/**
 * Runs the analytics on a warehouse file, read-only. One that fails is reported, not thrown, so a
 * renamed column breaks its card only.
 * @param {string} file
 * @param {{timeZone?: string, names?: string[]}} [opts]  timeZone: weeks and days are cut in it
 * @returns {Promise<{file: string, ok: boolean, error?: string, timeZone: string, results: Record<string, {title: string, read: string, sales: boolean, rows?: any[], error?: string, ms: number}>}>}
 */
export async function runAnalytics(file, { timeZone = 'America/New_York', names = Object.keys(ANALYTICS) } = {}) {
  /** @type {Record<string, any>} */
  const results = {};
  if (!/^[A-Za-z_]+(?:\/[A-Za-z_+-]+)*$/.test(timeZone)) throw new Error(`Not a time zone name: ${timeZone}`);
  if (!fs.existsSync(file)) return { file, ok: false, error: 'No warehouse: run npm run pull, then npm run warehouse.', timeZone, results };
  const { DuckDBInstance } = await import('@duckdb/node-api');
  let instance;
  try {
    instance = await DuckDBInstance.create(file, { access_mode: 'READ_ONLY' });
  } catch (e) {
    return { file, ok: false, error: `The warehouse could not be opened: ${String(/** @type {any} */ (e)?.message ?? e).slice(0, 160)}`, timeZone, results };
  }
  const db = await instance.connect();
  try {
    await db.run(`SET TimeZone = '${timeZone}'`);
    for (const name of names) {
      const a = ANALYTICS[name];
      if (!a) continue;
      const started = performance.now();
      try {
        const reader = await db.runAndReadAll(a.sql);
        results[name] = { title: a.title, read: a.read, sales: !!a.sales, rows: reader.getRowObjectsJS().map((r) => /** @type {object} */ (plain(r))), ms: Math.round(performance.now() - started) };
      } catch (e) {
        results[name] = { title: a.title, read: a.read, sales: !!a.sales, error: String(/** @type {any} */ (e)?.message ?? e).split('\n')[0].slice(0, 200), ms: Math.round(performance.now() - started) };
      }
    }
  } finally {
    db.closeSync();
    instance.closeSync();
  }
  return { file, ok: true, timeZone, results };
}
