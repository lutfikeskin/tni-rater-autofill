import { paint, split, text, truncate, wrap } from 'tui';
import { MIN_N } from '../analytics.mjs';
import { C, inks, card, splitBar } from './primitives.mjs';
import { table } from './table.mjs';

/** @typedef {import('tui').Frame} Frame */
/** @typedef {import('tui').Rect} Rect */

// ——— analytics ———
/** How each analytic draws as a table: [key, heading, width, kind]; kind: n, pct, money, carrier, text, bar:<key>. */
const SPECS = /** @type {Record<string, [string, string, number, string][]>} */ ({
  funnel: [
    ['carrier', 'Carrier', 16, 'carrier'],
    ['n', 'Worked', 7, 'n'],
    ['done_pct', 'Done', 7, 'pct'],
    ['declined_pct', 'Decl.', 7, 'pct'],
    ['done_pct', '', 0, 'bar:done_pct'],
    ['logins_mid_quote', 'Logins', 7, 'n'],
  ],
  weekly: [
    ['week', 'Week', 11, 'text'],
    ['quotes', 'Quotes', 7, 'n'],
    ['done_somewhere', 'Done', 6, 'n'],
    ['declined_somewhere', 'Decl.', 6, 'n'],
    ['quotes', '', 0, 'bar:quotes'],
    ['agents', 'Agents', 7, 'n'],
  ],
  autofill: [
    ['carrier', 'Carrier', 16, 'carrier'],
    ['n', 'Answers', 8, 'n'],
    ['autofill_pct', 'Autofill', 9, 'pct'],
    ['autofill_pct', '', 0, 'bar:autofill_pct'],
    ['corrected', 'Changed', 8, 'n'],
    ['corrected_pct', 'Chg %', 7, 'pct'],
  ],
  ruleSources: [
    ['rule_source', 'Rule', 14, 'text'],
    ['n', 'Autofilled', 11, 'n'],
    ['corrected', 'Changed', 8, 'n'],
    ['corrected_pct', 'Chg %', 7, 'pct'],
    ['corrected_pct', '', 0, 'bar:corrected_pct'],
    ['quotes', 'Quotes', 7, 'n'],
  ],
  topCorrected: [
    ['carrier', 'Carrier', 12, 'carrier'],
    ['label', 'Question', 0, 'text'],
    ['rule_source', 'Rule', 9, 'text'],
    ['corrected_quotes', 'Chg', 5, 'n'],
    ['autofilled_quotes', 'of', 5, 'n'],
    ['corrected_pct', 'Share', 7, 'pct'],
  ],
  leftToAgent: [
    ['carrier', 'Carrier', 12, 'carrier'],
    ['label', 'Question', 0, 'text'],
    ['quotes', 'Quotes', 7, 'n'],
    ['agent_answered', 'Agent', 6, 'n'],
  ],
  premiums: [
    ['carrier', 'Carrier', 14, 'carrier'],
    ['n', 'Quotes', 7, 'n'],
    ['p25', 'P25', 10, 'money'],
    ['median', 'Median', 10, 'money'],
    ['p75', 'P75', 10, 'money'],
    ['median_per_unit', 'Per unit', 10, 'money'],
  ],
  headToHead: [
    ['n', 'Both priced', 12, 'n'],
    ['geico_lower', 'GEICO lower', 12, 'n'],
    ['progressive_lower', 'Prog. lower', 12, 'n'],
    ['median_gap_ratio', 'Gap ×', 7, 'text'],
    ['median_gap_dollars', 'Gap $', 9, 'money'],
  ],
  quoteTime: [
    ['carrier', 'Carrier', 16, 'carrier'],
    ['n', 'Done', 6, 'n'],
    ['p25_min', 'P25 min', 8, 'text'],
    ['median_min', 'Median', 8, 'text'],
    ['p75_min', 'P75 min', 8, 'text'],
    ['median_min', '', 0, 'bar:median_min'],
  ],
  states: [
    ['state', 'State', 8, 'text'],
    ['n', 'Quotes', 7, 'n'],
    ['done_pct', 'Done', 7, 'pct'],
    ['declined_pct', 'Decl.', 7, 'pct'],
    ['declined_pct', '', 0, 'bar:declined_pct'],
  ],
  classes: [
    ['business_class', 'Class', 0, 'text'],
    ['n', 'Quotes', 7, 'n'],
    ['done_pct', 'Done', 7, 'pct'],
    ['declined_pct', 'Decl.', 7, 'pct'],
    ['median_best_premium', 'Best $', 9, 'money'],
  ],
  fleet: [
    ['units', 'Units', 10, 'text'],
    ['n', 'Quotes', 7, 'n'],
    ['done_pct', 'Done', 7, 'pct'],
    ['declined_pct', 'Decl.', 7, 'pct'],
    ['median_best_premium', 'Best $', 10, 'money'],
    ['median_per_unit', 'Per unit', 10, 'money'],
  ],
  authority: [
    ['authority', 'Authority', 18, 'text'],
    ['n', 'Quotes', 7, 'n'],
    ['done_pct', 'Done', 7, 'pct'],
    ['declined_pct', 'Decl.', 7, 'pct'],
    ['n_geico', 'GEICO', 6, 'n'],
    ['geico_declined_pct', 'G decl.', 8, 'pct'],
  ],
  agents: [
    ['agent', 'Agent', 14, 'text'],
    ['n', 'Quotes', 7, 'n'],
    ['done_pct', 'Done', 7, 'pct'],
    ['corrected_pct', 'Chg %', 7, 'pct'],
    ['n_on_deal', 'Deal', 6, 'n'],
    ['sold_after_quote', 'Sold', 6, 'n'],
    ['done_pct', '', 0, 'bar:done_pct'],
  ],
  versions: [
    ['version', 'Build', 9, 'text'],
    ['channel', 'Channel', 9, 'text'],
    ['n', 'Quotes', 7, 'n'],
    ['autofilled', 'Autofilled', 11, 'n'],
    ['corrected_pct', 'Chg %', 7, 'pct'],
    ['first_day', 'First', 11, 'text'],
  ],
  sales: [
    ['quotes', 'Quotes', 7, 'n'],
    ['on_a_deal', 'On deal', 8, 'n'],
    ['sold_after_quote', 'Sold after', 11, 'n'],
    ['known_60d', 'Known', 7, 'n'],
    ['sold_60d_pct', '60d %', 7, 'pct'],
    ['median_days_to_sale', 'Days', 6, 'n'],
  ],
  salesByCarrier: [
    ['carrier', 'Carrier', 14, 'carrier'],
    ['outcome', 'Outcome', 9, 'text'],
    ['n', 'Quotes', 7, 'n'],
    ['sold_pct', 'Sold %', 7, 'pct'],
    ['median_days_to_sale', 'Days', 6, 'n'],
  ],
  salesWeekly: [
    ['week', 'Week', 11, 'text'],
    ['new_clients', 'New clients', 12, 'n'],
    ['sold', 'Sold', 6, 'n'],
    ['sold', '', 0, 'bar:sold'],
    ['existing_clients', 'Existing', 9, 'n'],
  ],
  bitrixSold: [
    ['week', 'Week', 11, 'text'],
    ['sold', 'Sold', 6, 'n'],
    ['quoted_by_tool', 'Quoted by tool', 15, 'n'],
    ['quoted_by_tool', '', 0, 'bar:quoted_by_tool'],
  ],
  salesStages: [
    ['stage_name', 'Stage', 0, 'text'],
    ['kind', 'Kind', 9, 'text'],
    ['deals', 'Deals', 7, 'n'],
    ['sold_after_quote', 'Sold after', 11, 'n'],
  ],
  salesAgents: [
    ['agent', 'Agent', 14, 'text'],
    ['n', 'Deals', 7, 'n'],
    ['sold', 'Sold', 6, 'n'],
    ['known_60d', 'Known', 7, 'n'],
    ['sold_60d_pct', '60d %', 7, 'pct'],
    ['median_days_to_sale', 'Days', 6, 'n'],
  ],
  salesRecent: [
    ['deal_id', 'Deal', 8, 'text'],
    ['sold_at', 'Sold', 11, 'text'],
    ['agents', 'Agents', 10, 'text'],
    ['carriers', 'Carriers', 0, 'text'],
    ['days_from_first_quote', 'Days', 6, 'n'],
  ],
  salesOpen: [
    ['deal_id', 'Deal', 8, 'text'],
    ['stage_name', 'Stage', 0, 'text'],
    ['agents', 'Agents', 10, 'text'],
    ['days_since_quote', 'Days', 6, 'n'],
    ['best_premium', 'Best $', 10, 'money'],
  ],
});

/** @typedef {ReturnType<typeof import('tui').createChart>} Chart */
/**
 * @param {{state: {analytic: number},
 *   charts: {weekly: Chart, versions: Chart},
 *   analyticNames: () => string[]}} context
 */
export function createAnalytics({ state, charts, analyticNames }) {
  return function analytics(
    /** @type {Frame} */ frame,
    /** @type {Rect} */ r,
    /** @type {any} */ s,
  ) {
    const k = inks(frame);
    if (!s.analytics?.ok) {
      const i = card(frame, r, 'No warehouse', 'warn');
      text(frame, i.x + 1, i.y, s.analytics?.error ?? 'Reading…', k.text, i);
      return;
    }
    const names = analyticNames();
    state.analytic = Math.max(0, Math.min(state.analytic, names.length - 1));
    const [listR, detailR] = split(r, 'columns', [30, -1], 1);
    const li = card(frame, listR, 'Questions');
    names.forEach((name, i) => {
      if (i >= li.rows) return;
      const a = s.analytics.results[name];
      const on = i === state.analytic;
      const label = truncate(a.title, li.columns - 2);
      if (on) paint(frame, { x: li.x, y: li.y + i, columns: li.columns, rows: 1 }, k.raisedFill);
      text(frame, li.x, li.y + i, on ? '▌' : ' ', on ? k.raised.brandBold : k.faint, li);
      text(
        frame,
        li.x + 1,
        li.y + i,
        label,
        on
          ? k.selected
          : a.error
            ? k.bad
            : a.sales && !(a.rows?.length && (a.rows[0].on_a_deal ?? 1))
              ? k.faint
              : k.text,
        li,
      );
    });
    const name = names[state.analytic];
    const a = s.analytics.results[name];
    const di = card(frame, detailR, a.title, 'hot');
    const read = wrap(a.read, di.columns - 2);
    read.slice(0, 4).forEach((l, i) => text(frame, di.x + 1, di.y + i, l, k.muted, di));
    const body = {
      x: di.x + 1,
      y: di.y + Math.min(read.length, 4) + 1,
      columns: di.columns - 2,
      rows: di.rows - Math.min(read.length, 4) - 2,
    };
    if (a.error) {
      text(frame, body.x, body.y, `This query failed: ${a.error}`, k.bad, body);
      return;
    }
    let tableR = body;
    let tableRows = a.rows;
    // A chart above the table where the numbers are a series.
    if (name === 'weekly' && a.rows.length > 2 && body.rows > 14) {
      const [chartR, rest] = split(body, 'rows', [8, -1], 1);
      charts.weekly.draw(frame, chartR, {
        series: [
          {
            values: a.rows.map((/** @type {any} */ w) => w.quotes),
            style: { fg: C.brand, bg: C.card },
          },
          {
            values: a.rows.map((/** @type {any} */ w) => w.done_somewhere),
            style: { fg: C.good, bg: C.card },
          },
        ],
        min: 0,
        format: (v) => String(Math.round(v)),
      });
      tableR = rest;
      tableRows = [...a.rows].reverse();
    } else if (name === 'versions' && a.rows.length > 2 && body.rows > 14) {
      const [chartR, rest] = split(body, 'rows', [6, -1], 1);
      charts.versions.draw(frame, chartR, {
        series: [
          {
            values: [...a.rows].reverse().map((/** @type {any} */ v) => v.corrected_pct),
            style: { fg: C.warn, bg: C.card },
          },
        ],
        min: 0,
        format: (v) => `${Math.round(v * 10) / 10}%`,
      });
      tableR = rest;
    } else if (name === 'headToHead' && a.rows[0]?.n) {
      const h = a.rows[0];
      text(frame, body.x, body.y, `GEICO lower ${h.geico_lower}`, k.brandBold, body);
      text(
        frame,
        body.x + body.columns - `Progressive lower ${h.progressive_lower}`.length,
        body.y,
        `Progressive lower ${h.progressive_lower}`,
        k.teal,
        body,
      );
      splitBar(
        frame,
        body.x,
        body.y + 1,
        body.columns,
        [
          { value: h.geico_lower, style: k.brand },
          { value: h.tied, style: k.faint },
          { value: h.progressive_lower, style: k.teal },
        ],
        body,
      );
      if (h.n < MIN_N)
        text(
          frame,
          body.x,
          body.y + 2,
          `Fewer than ${MIN_N} quotes: a hint, not a finding.`,
          k.faint,
          body,
        );
      tableR = { ...body, y: body.y + 4, rows: body.rows - 4 };
    }
    const nKey =
      {
        topCorrected: 'autofilled_quotes',
        leftToAgent: 'quotes',
        weekly: 'quotes',
        sales: 'known_60d',
        salesStages: 'deals',
      }[name] ?? 'n';
    table(
      frame,
      tableR,
      tableRows,
      SPECS[name] ??
        Object.keys(a.rows[0] ?? {})
          .slice(0, 6)
          .map((key) => [key, key, 12, 'text']),
      nKey,
    );
  };
}
