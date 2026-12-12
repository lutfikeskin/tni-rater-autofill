import { snap } from './snapshot.js';
import { n0, card, table, barTd, legend, rowsOf, analyticCard, scaleNote } from './display.js';
import { LABELS, pct } from './format.js';
import { esc, splitBar, stackedColumns } from './charts.js';

export function overview() {
  const ops = snap.ops;
  const t = Object.fromEntries((ops?.totals ?? []).map((/** @type {any} */ x) => [x.window, x]));
  const week = t['7d'];
  const w = rowsOf('weekly');
  const lastWeeks = w.slice(-12);
  const f = snap.findings ?? [];
  const counts = {
    alert: f.filter((/** @type {any} */ x) => x.level === 'alert').length,
    watch: f.filter((/** @type {any} */ x) => x.level === 'watch').length,
  };
  const sl = rowsOf('sales')[0];
  const info = f.length - counts.alert - counts.watch;
  const title = counts.alert
    ? `${counts.alert} need action`
    : counts.watch
      ? `${counts.watch} worth a look`
      : 'Findings';
  const rest = [
    counts.alert && counts.watch ? `${counts.watch} worth a look` : '',
    (counts.alert || counts.watch) && info ? `${info} for the record` : '',
  ]
    .filter(Boolean)
    .join(', ');
  const restLine = rest ? `and ${rest}` : '';
  return `<div class="grid">
    ${kpiCard('Quotes this week', n0(week?.quotes), `${n0(t['30d']?.quotes)} in 30 days · ${n0(week?.testRuns)} test runs left out`)}
    ${kpiCard('Bought after a quote', sl?.on_a_deal ? n0(sl.sold_after_quote) : '–', sl?.on_a_deal ? `of ${n0(sl.deals)} quoted clients${sl.median_days_to_sale !== null && sl.median_days_to_sale !== undefined ? ` · median ${n0(sl.median_days_to_sale)} day${sl.median_days_to_sale === 1 ? '' : 's'}` : ''}` : 'No Bitrix deals in the warehouse')}
    ${kpiCard('Answers agents changed', week?.answersFilled ? pct((100 * week.corrected) / week.answersFilled) : '–', `${n0(week?.corrected)} of ${n0(week?.answersFilled)} this week`)}
    ${kpiCard('Problem reports', n0(week?.problems), `this week · ${n0(t['30d']?.problems)} in 30 days`, week?.problems ? 'warn' : undefined)}
    ${card({
      span: 7,
      flush: true,
      title,
      aside: `<span class="fine">${esc(restLine || 'Most urgent first')}</span>`,
      body: f.length
        ? findingsBody(f)
        : '<p class="empty">Nothing to say: every check is within its limits.</p>',
      read: "Each sentence is built from the numbers on this page, with the counts it rests on. A group under 10 quotes never makes a finding. Alerts follow the daily review's thresholds (scripts/lib/daily.mjs ALERTS).",
    })}
    ${card({
      span: 5,
      title: 'Quotes per week',
      body: lastWeeks.length
        ? `
      ${scaleNote(Math.max(0, ...lastWeeks.map((/** @type {any} */ r) => r.quotes ?? 0)), 'quotes in the busiest week')}
      ${stackedColumns(
        lastWeeks.map((/** @type {any} */ r) => ({
          label: `Week of ${r.week}`,
          parts: [
            { name: 'done on a carrier', value: r.done_somewhere, tone: 'good' },
            { name: 'declined on a carrier', value: r.declined_somewhere, tone: 'bad' },
            {
              name: 'neither',
              value: Math.max(0, r.quotes - r.done_somewhere - r.declined_somewhere),
              tone: 'muted',
            },
          ],
        })),
        { height: 120 },
      ).replace('class="chart"', 'class="chart tall"')}
      <div class="axis-labels"><span>${esc(lastWeeks[0]?.week ?? '')}</span><span>last ${lastWeeks.length} weeks</span><span>${esc(lastWeeks.at(-1)?.week ?? '')}</span></div>
      ${legend([
        ['good', 'Done somewhere'],
        ['bad', 'Declined'],
        ['muted', 'Neither'],
      ])}`
        : '<p class="empty">No warehouse yet.</p>',
      read: 'From the warehouse: a quote both done on one carrier and declined on another counts in both, so a column can top its quotes by a little. Hover a column for its numbers.',
    })}
    ${analyticCard('funnel', funnelBody(), 12)}
  </div>`;
}

/** A number card: its label, the number, one line under it. */
const kpiCard = (
  /** @type {string} */ label,
  /** @type {string} */ value,
  /** @type {string} */ sub,
  /** @type {string|undefined} */ tone = undefined,
) => `
  <section class="card span-3 kpi"${tone ? ` data-tone="${tone}"` : ''}><span class="kpi-label">${esc(label)}</span><span class="kpi-value">${esc(value)}</span><span class="kpi-sub">${esc(sub)}</span></section>`;

/** Where a finding's area is looked into. */
const AREA_VIEW = /** @type {Record<string, string>} */ ({
  usage: 'usage',
  builds: 'usage',
  server: 'server',
  sales: 'sales',
});

/** The findings, one line each, most urgent first, with the view to look into. */
function findingsBody(/** @type {any[]} */ f) {
  const order = /** @type {Record<string, number>} */ ({ alert: 0, watch: 1, info: 2 });
  const ico = /** @type {Record<string, string>} */ ({ alert: '!', watch: '!', info: 'i' });
  const sorted = [...f].sort((x, y) => (order[x.level] ?? 3) - (order[y.level] ?? 3));
  return `<div class="findings">${sorted
    .map((x) => {
      const to = AREA_VIEW[x.area] ?? 'analytics';
      return `<div class="finding" data-level="${esc(x.level)}"><span class="ico" aria-hidden="true">${ico[x.level] ?? 'i'}</span><span class="text">${esc(x.text)}</span><span class="area">${esc(String(x.area ?? '').replace(/^./, (c) => c.toUpperCase()))}</span><button class="tinted small" type="button" data-view="${to}">See ${esc(LABELS[to].toLowerCase())}</button></div>`;
    })
    .join('')}</div>`;
}

function funnelBody() {
  const rows = rowsOf('funnel');
  return `${legend([
    ['good', 'done'],
    ['bad', 'declined'],
    ['muted', 'stopped'],
  ])}
  ${table(rows, [
    ['carrier', 'Carrier', 'carrier'],
    [
      'n',
      'Outcomes',
      (/** @type {any} */ _v, /** @type {any} */ r) =>
        barTd(
          splitBar([
            { name: 'done', value: r.done, tone: 'good' },
            { name: 'declined', value: r.declined, tone: 'bad' },
            { name: 'stopped', value: r.stopped, tone: 'muted' },
          ]),
        ),
    ],
    ['n', 'Worked', 'n'],
    ['done_pct', 'Done', 'rate'],
    ['declined_pct', 'Declined', 'rate'],
    ['logins_mid_quote', 'Logins mid-quote', 'n'],
  ])}`;
}
