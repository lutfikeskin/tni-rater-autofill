// The control center's page (scripts/control-center.mjs serves it): draws the snapshot the server
// keeps (scripts/lib/control-center/center.mjs), runs its actions, and looks up one quote's records
// (scripts/lib/control-center/lookup.mjs). Every value from the data is escaped (esc) before it
// reaches the page: labels and report texts come from agents' logs. An intake PDF dropped on the
// Lookup view is hashed here and only its SHA-256 is sent: the file never leaves the page.

import { esc, heatmap, meter, range, sparkline, splitBar, stackedColumns } from './charts.js';

const MIN_N = 10; // scripts/lib/control-center/analytics.mjs MIN_N: a rate on fewer is a hint
const token = document.querySelector('meta[name="cc-token"]')?.getAttribute('content') ?? '';
const $ = (/** @type {string} */ sel) => /** @type {HTMLElement} */ (document.querySelector(sel));
const CARRIERS = /** @type {Record<string, string>} */ ({ geico: 'GEICO', progressive: 'Progressive', amwins: 'AmWINS', 'geico-pa': 'GEICO PA', 'progressive-pa': 'Progressive PA' });
const carrier = (/** @type {string} */ c) => CARRIERS[c] ?? c ?? '–';

/** @type {any} */
let snap = null;
let view = location.hash.slice(1) || 'overview';
/** @type {string|null} */
let shownRun = null;

const n0 = (/** @type {unknown} */ n) => (typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('en-US') : '–');
const money = (/** @type {unknown} */ n) => (typeof n === 'number' && Number.isFinite(n) ? `$${Math.round(n).toLocaleString('en-US')}` : '–');
const pct = (/** @type {unknown} */ n) => (typeof n === 'number' && Number.isFinite(n) ? `${Math.round(n * 10) / 10}%` : '–');
function ago(/** @type {string|null|undefined} */ iso) {
  if (!iso) return '–';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!Number.isFinite(s)) return '–';
  if (s < 90) return 'just now';
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172800) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}
/** A time in the control center's time zone: "Dec 8, 14:05". */
function when(/** @type {string|null|undefined} */ iso, { year = false } = {}) {
  if (!iso) return '–';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '–';
  return d.toLocaleString('en-US', { timeZone: snap?.timeZone, month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), hour: '2-digit', minute: '2-digit', hour12: false });
}
const dur = (/** @type {number} */ s) => (s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m`);

async function api(/** @type {string} */ path, /** @type {RequestInit} */ init = {}) {
  const res = await fetch(path, { ...init, headers: { 'x-cc-token': token, 'content-type': 'application/json', ...(init.headers ?? {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}

// ——— pieces ———

const card = (/** @type {{title: string, body: string, key?: string, span?: number, tone?: string, aside?: string, read?: string, sql?: string, flush?: boolean}} */ c) => `
  <section${c.key ? ` id="report-${esc(c.key)}"` : ''} class="card span-${c.span ?? 6}${c.flush ? ' flush' : ''}"${c.tone ? ` data-tone="${c.tone}"` : ''}>
    <div class="card-head"><h2>${esc(c.title)}</h2>${c.aside ?? ''}</div>
    ${c.body}
    ${c.read || c.sql ? `<details class="how"><summary>How to read it${c.sql ? ' · SQL' : ''}</summary>${c.read ? `<p class="read">${esc(c.read)}</p>` : ''}${c.sql ? `<pre>${esc(c.sql.replace(/^ {4}/gm, ''))}</pre>` : ''}</details>` : ''}
  </section>`;

/** A table: columns [key, heading, kind] where kind is n (number), rate (a % greyed when thin), money, label, or a function. */
function table(/** @type {any[]} */ rows, /** @type {[string, string, any?][]} */ cols, { nKey = 'n' } = {}) {
  if (!rows?.length) return '<p class="empty">No rows yet.</p>';
  const head = cols.map(([, h, k]) => `<th class="${['n', 'rate', 'money'].includes(k) ? 'n' : ''}">${esc(h)}</th>`).join('');
  const body = rows.map((r) => {
    const thin = typeof r[nKey] === 'number' && r[nKey] < MIN_N;
    return `<tr class="${thin ? 'thin' : ''}"${thin ? ` title="Fewer than ${MIN_N}: a hint, not a finding"` : ''}>${cols.map(([key, , kind]) => {
      const v = r[key];
      if (typeof kind === 'function') return kind(v, r);
      if (kind === 'n') return `<td class="n">${n0(v)}</td>`;
      if (kind === 'rate') return `<td class="n rate">${pct(v)}</td>`;
      if (kind === 'money') return `<td class="n">${money(v)}</td>`;
      if (kind === 'carrier') return `<td>${esc(carrier(v))}</td>`;
      return `<td class="label" title="${esc(v)}">${esc(v ?? '–')}</td>`;
    }).join('')}</tr>`;
  }).join('');
  const small = rows.some((r) => typeof r[nKey] === 'number' && r[nKey] < MIN_N);
  return `<div class="table-wrap"><table>${small ? `<caption class="fine">Samples under ${MIN_N} are too small for reliable comparisons.</caption>` : ''}<thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}
const barTd = (/** @type {string} */ svg) => `<td class="bar-cell">${svg}</td>`;
const legend = (/** @type {[string, string][]} */ items) => `<div class="legend">${items.map(([tone, name]) => `<span><i class="${tone}"></i>${esc(name)}</span>`).join('')}</div>`;
const A = (/** @type {string} */ name) => snap?.analytics?.results?.[name];
const rowsOf = (/** @type {string} */ name) => A(name)?.rows ?? [];
function analyticCard(/** @type {string} */ name, /** @type {string} */ body, /** @type {number} */ span = 6, /** @type {string} */ aside = '') {
  const a = A(name);
  if (!a) return '';
  if (a.error) return card({ key: name, title: a.title, span, tone: 'warn', body: `<p class="read">This query failed: ${esc(a.error)}</p>`, sql: undefined });
  return card({ key: name, title: a.title, span, body, aside, read: a.read, sql: snap.analytics.sqls?.[name] });
}

// ——— views ———

function overview() {
  const ops = snap.ops;
  const t = Object.fromEntries((ops?.totals ?? []).map((/** @type {any} */ x) => [x.window, x]));
  const week = t['7d'];
  const w = rowsOf('weekly');
  const lastWeeks = w.slice(-12);
  const f = snap.findings ?? [];
  const counts = { alert: f.filter((/** @type {any} */ x) => x.level === 'alert').length, watch: f.filter((/** @type {any} */ x) => x.level === 'watch').length };
  const sl = rowsOf('sales')[0];
  const info = f.length - counts.alert - counts.watch;
  const title = counts.alert ? `${counts.alert} need action` : counts.watch ? `${counts.watch} worth a look` : 'Findings';
  const rest = [counts.alert && counts.watch ? `${counts.watch} worth a look` : '', (counts.alert || counts.watch) && info ? `${info} for the record` : ''].filter(Boolean).join(', ');
  const restLine = rest ? `and ${rest}` : '';
  return `<div class="grid">
    ${kpiCard('Quotes this week', n0(week?.quotes), `${n0(t['30d']?.quotes)} in 30 days · ${n0(week?.testRuns)} test runs left out`)}
    ${kpiCard('Bought after a quote', sl?.on_a_deal ? n0(sl.sold_after_quote) : '–', sl?.on_a_deal ? `of ${n0(sl.deals)} quoted clients${sl.median_days_to_sale !== null && sl.median_days_to_sale !== undefined ? ` · median ${n0(sl.median_days_to_sale)} day${sl.median_days_to_sale === 1 ? '' : 's'}` : ''}` : 'No Bitrix deals in the warehouse')}
    ${kpiCard('Answers agents changed', week?.answersFilled ? pct((100 * week.corrected) / week.answersFilled) : '–', `${n0(week?.corrected)} of ${n0(week?.answersFilled)} this week`)}
    ${kpiCard('Problem reports', n0(week?.problems), `this week · ${n0(t['30d']?.problems)} in 30 days`, week?.problems ? 'warn' : undefined)}
    ${card({ span: 7, flush: true, title, aside: `<span class="fine">${esc(restLine || 'Most urgent first')}</span>`, body: f.length ? findingsBody(f) : '<p class="empty">Nothing to say: every check is within its limits.</p>',
      read: 'Each sentence is built from the numbers on this page, with the counts it rests on. A group under 10 quotes never makes a finding. Alerts follow the daily review\'s thresholds (scripts/lib/daily.mjs ALERTS).' })}
    ${card({ span: 5, title: 'Quotes per week', body: lastWeeks.length ? `
      ${scaleNote(Math.max(0, ...lastWeeks.map((/** @type {any} */ r) => r.quotes ?? 0)), 'quotes in the busiest week')}
      ${stackedColumns(lastWeeks.map((/** @type {any} */ r) => ({ label: `Week of ${r.week}`, parts: [
        { name: 'done on a carrier', value: r.done_somewhere, tone: 'good' },
        { name: 'declined on a carrier', value: r.declined_somewhere, tone: 'bad' },
        { name: 'neither', value: Math.max(0, r.quotes - r.done_somewhere - r.declined_somewhere), tone: 'muted' },
      ] })), { height: 120 }).replace('class="chart"', 'class="chart tall"')}
      <div class="axis-labels"><span>${esc(lastWeeks[0]?.week ?? '')}</span><span>last ${lastWeeks.length} weeks</span><span>${esc(lastWeeks.at(-1)?.week ?? '')}</span></div>
      ${legend([['good', 'Done somewhere'], ['bad', 'Declined'], ['muted', 'Neither']])}` : '<p class="empty">No warehouse yet.</p>',
      read: 'From the warehouse: a quote both done on one carrier and declined on another counts in both, so a column can top its quotes by a little. Open Chart values for weekly counts.' })}
    ${analyticCard('funnel', funnelBody(), 12)}
  </div>`;
}

/** A number card: its label, the number, one line under it. */
const kpiCard = (/** @type {string} */ label, /** @type {string} */ value, /** @type {string} */ sub, /** @type {string|undefined} */ tone = undefined) => `
  <section class="card span-3 kpi"${tone ? ` data-tone="${tone}"` : ''}><span class="kpi-label">${esc(label)}</span><span class="kpi-value">${esc(value)}</span><span class="kpi-sub">${esc(sub)}</span></section>`;

/** Where a finding's area is looked into. */
const AREA_VIEW = /** @type {Record<string, string>} */ ({ usage: 'usage', data: 'actions', server: 'server', sales: 'sales' });

/** The findings, one line each, most urgent first, with the view to look into. */
function findingsBody(/** @type {any[]} */ f) {
  const order = /** @type {Record<string, number>} */ ({ alert: 0, watch: 1, info: 2 });
  const ico = /** @type {Record<string, string>} */ ({ alert: '!', watch: '!', info: 'i' });
  const sorted = [...f].sort((x, y) => (order[x.level] ?? 3) - (order[y.level] ?? 3));
  return `<div class="findings">${sorted.map((x) => {
    const to = AREA_VIEW[x.area] ?? 'analytics';
    const report = x.report ?? ({ rules: 'ruleSources', agents: 'agents', quotes: 'weekly', builds: 'versions', premiums: 'headToHead', sales: 'sales', data: 'warehouse' })[/** @type {string} */ (x.area)];
    const title = report && A(report)?.title;
    const label = report === 'warehouse' ? 'Review rebuild' : `See ${title ?? LABELS[to].toLowerCase()}`;
    return `<div class="finding" data-level="${esc(x.level)}"><span class="ico" aria-hidden="true">${ico[x.level] ?? 'i'}</span><span class="text">${esc(x.text)}</span><span class="area">${esc(String(x.area ?? '').replace(/^./, (c) => c.toUpperCase()))}</span><button class="tinted small" type="button" data-view="${to}" data-report="${esc(report)}">${esc(label)}</button></div>`;
  }).join('')}</div>`;
}

/** The largest value a chart is drawn to, shown beside it (the SVGs stretch, so text stays in HTML). */
const scaleNote = (/** @type {number} */ max, /** @type {string} */ what) => `<div class="chart-scale"><span>${n0(max)} ${esc(what)}</span></div>`;

function funnelBody() {
  const rows = rowsOf('funnel');
  return `${legend([['good', 'done'], ['bad', 'declined'], ['muted', 'stopped']])}
  ${table(rows, [['carrier', 'Carrier', 'carrier'],
    ['n', 'Outcomes', (/** @type {any} */ _v, /** @type {any} */ r) => barTd(splitBar([{ name: 'done', value: r.done, tone: 'good' }, { name: 'declined', value: r.declined, tone: 'bad' }, { name: 'stopped', value: r.stopped, tone: 'muted' }]))],
    ['n', 'Worked', 'n'], ['done_pct', 'Done', 'rate'], ['declined_pct', 'Declined', 'rate'],
    ['logins_mid_quote', 'Logins mid-quote', 'n']])}`;
}

const STATUS_TONE = /** @type {Record<string, string>} */ ({ fixed: 'good', improved: 'good', '0 so far': 'blue', worse: 'bad', active: 'warn', partial: 'warn' });
const statusTag = (/** @type {string|null|undefined} */ s, /** @type {string|null|undefined} */ ver = null) => (s
  ? `<span class="tag ${STATUS_TONE[s] ?? ''}"${ver ? ` title="Compared against current rules (${esc(ver)})"` : ''}>${esc(s)}</span>`
  : '<span class="fine">–</span>');
const ratePair = (/** @type {number|null|undefined} */ share, /** @type {number|null|undefined} */ num, /** @type {number|null|undefined} */ den, /** @type {string|null|undefined} */ ver = null) => {
  if (!den) return `<td class="n fine"${ver ? ` title="0 quotes on ${esc(ver)}"` : ''}>–</td>`;
  const thin = den < MIN_N;
  const title = `${n0(num)} of ${n0(den)} quotes${ver ? ` on ${ver}` : ''}${thin ? ` (fewer than ${MIN_N}: a hint)` : ''}`;
  return `<td class="n rate${thin ? ' thin' : ''}" title="${esc(title)}">${pct(share)} <span class="sub-n">${n0(num)}/${n0(den)}</span></td>`;
};
function ruleAside(/** @type {any[]} */ rows) {
  const counts = new Map();
  const versions = new Set();
  for (const r of rows) {
    if (r.status) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
    if (r.current_version) versions.add(r.current_version);
  }
  const parts = ['worse', 'active', 'partial', 'fixed', 'improved', '0 so far', 'not seen now']
    .filter((k) => counts.get(k))
    .map((k) => `${counts.get(k)} ${k}`);
  const ver = versions.size === 1 ? `current ${[...versions][0]}` : versions.size > 1 ? 'per-carrier current rules' : '';
  return parts.length || ver ? `<span class="fine">${esc([ver, parts.join(' · ')].filter(Boolean).join(' · '))}</span>` : '';
}

function topCorrectedBody() {
  const rows = rowsOf('topCorrected');
  return table(rows, [
    ['carrier', 'Carrier', 'carrier'],
    ['label', 'Question'],
    ['rule_source', 'Rule'],
    ['earlier_pct', 'Earlier', (/** @type {number} */ v, /** @type {any} */ r) => ratePair(v, r.earlier_corrected, r.earlier_autofilled)],
    ['now_pct', 'Now', (/** @type {number} */ v, /** @type {any} */ r) => ratePair(v, r.now_corrected, r.now_autofilled, r.current_version)],
    ['status', 'Status', (/** @type {string} */ v, /** @type {any} */ r) => `<td>${statusTag(v, r.current_version)}</td>`],
    ['now_pct', '', (/** @type {number} */ _v, /** @type {any} */ r) => {
      const shown = r.now_autofilled > 0 ? r.now_pct : r.corrected_pct;
      const tone = r.status === 'fixed' || r.status === 'improved' || r.status === '0 so far' ? 'good'
        : r.status === 'not seen now' || r.status === 'thin' ? 'muted'
          : r.status === 'worse' || (shown ?? 0) >= 25 ? 'bad' : 'warn';
      const title = r.now_autofilled > 0
        ? `Now: ${pct(r.now_pct)} (${n0(r.now_corrected)}/${n0(r.now_autofilled)})${r.earlier_autofilled ? ` · Earlier: ${pct(r.earlier_pct)} (${n0(r.earlier_corrected)}/${n0(r.earlier_autofilled)})` : ''}`
        : `All-time: ${pct(r.corrected_pct)} (${n0(r.corrected_quotes)}/${n0(r.autofilled_quotes)})`;
      return barTd(meter((shown ?? 0) / 100, { tone, title }));
    }],
  ], { nKey: '_' });
}

function leftToAgentBody() {
  const rows = rowsOf('leftToAgent');
  return table(rows, [
    ['carrier', 'Carrier', 'carrier'],
    ['label', 'Question'],
    ['page', 'Page'],
    ['earlier_left', 'Earlier left', 'n'],
    ['now_left', 'Now left', 'n'],
    ['now_autofilled', 'Now autofilled', 'n'],
    ['status', 'Status', (/** @type {string} */ v, /** @type {any} */ r) => `<td>${statusTag(v, r.current_version)}</td>`],
  ], { nKey: '_' });
}

function analytics() {
  if (!snap.analytics?.ok) return `<div class="grid">${card({ span: 12, title: 'No warehouse', tone: 'warn', body: `<p class="read">${esc(snap.analytics?.error ?? 'Not read yet.')}</p><p class="fine">Actions → Refresh everything pulls the log and Bitrix and builds it.</p>` })}</div>`;
  const prem = rowsOf('premiums');
  const premMax = Math.max(1, ...prem.map((/** @type {any} */ r) => r.p75 ?? 0));
  const qt = rowsOf('quoteTime');
  const qtMax = Math.max(1, ...qt.map((/** @type {any} */ r) => r.p75_min ?? 0));
  const h = rowsOf('headToHead')[0];
  const ver = [...rowsOf('versions')].filter((/** @type {any} */ r) => r.n >= MIN_N).reverse();
  return `<div class="grid">
    ${analyticCard('funnel', funnelBody(), 12)}
    ${analyticCard('weekly', `${scaleNote(Math.max(0, ...rowsOf('weekly').map((/** @type {any} */ r) => r.quotes ?? 0)), 'quotes in the busiest week')}${stackedColumns(rowsOf('weekly').map((/** @type {any} */ r) => ({ label: `Week of ${r.week}`, parts: [
      { name: 'done on a carrier', value: r.done_somewhere, tone: 'good' },
      { name: 'declined', value: r.declined_somewhere, tone: 'bad' },
      { name: 'neither', value: Math.max(0, r.quotes - r.done_somewhere - r.declined_somewhere), tone: 'muted' }] }))).replace('class="chart"', 'class="chart tall"')}
      ${legend([['good', 'done somewhere'], ['bad', 'declined'], ['muted', 'other']])}
      ${table(rowsOf('weekly').slice(-6).reverse(), [['week', 'Week'], ['quotes', 'Quotes', 'n'], ['carrier_rows', 'Carrier rows', 'n'], ['done_somewhere', 'Done', 'n'], ['declined_somewhere', 'Declined', 'n'], ['agents', 'Agents', 'n']], { nKey: 'quotes' })}`, 7)}
    ${analyticCard('headToHead', h ? `
      <div class="kpi-row"><div class="kpi"><span class="eyebrow">Quotes priced by both</span><span class="kpi-value">${n0(h.n)}</span></div>
      <div class="kpi"><span class="eyebrow">Median gap</span><span class="kpi-value">${h.median_gap_ratio ? pct((h.median_gap_ratio - 1) * 100) : '–'} <small>${money(h.median_gap_dollars)}</small></span></div></div>
      <div class="vs"><span>GEICO lower · ${n0(h.geico_lower)}</span>${splitBar([{ name: 'GEICO lower', value: h.geico_lower, tone: 'standard' }, { name: 'tied', value: h.tied, tone: 'faint' }, { name: 'Progressive lower', value: h.progressive_lower, tone: 'own' }])}<span>${n0(h.progressive_lower)} · Progressive lower</span></div>
      ${h.n < MIN_N ? `<p class="fine thin">Fewer than ${MIN_N} quotes: a hint, not a finding.</p>` : ''}` : '<p class="empty">No quote has both premiums.</p>', 5)}
    ${analyticCard('autofill', `${legend([['brand', 'autofill'], ['agent', 'agent'], ['muted', 'page default'], ['faint', 'not seen']])}
      ${table(rowsOf('autofill'), [['carrier', 'Carrier', 'carrier'], ['n', 'Answers', 'n'],
        ['n', '', (/** @type {any} */ _v, /** @type {any} */ r) => barTd(splitBar([{ name: 'autofill', value: r.autofill, tone: 'brand' }, { name: 'agent', value: r.agent, tone: 'agent' }, { name: 'page default', value: r.page_default, tone: 'muted' }, { name: 'not seen', value: r.unseen, tone: 'faint' }]))],
        ['autofill_pct', 'Autofill', 'rate'], ['corrected', 'Changed', 'n'], ['corrected_pct', 'Changed %', 'rate']])}`, 7)}
    ${analyticCard('ruleSources', table(rowsOf('ruleSources'), [['rule_source', 'Rule'], ['n', 'Autofilled', 'n'], ['corrected', 'Changed', 'n'], ['corrected_pct', 'Changed %', 'rate'],
      ['corrected_pct', '', (/** @type {number} */ v) => barTd(meter(v / Math.max(...rowsOf('ruleSources').map((/** @type {any} */ r) => r.corrected_pct || 0), 1), { tone: 'warn', title: pct(v) }))], ['quotes', 'Quotes', 'n']]), 5)}
    ${analyticCard('topCorrected', topCorrectedBody(), 12, ruleAside(rowsOf('topCorrected')))}
    ${analyticCard('leftToAgent', leftToAgentBody(), 12, ruleAside(rowsOf('leftToAgent')))}
    ${analyticCard('premiums', `${table(prem, [['carrier', 'Carrier', 'carrier'], ['n', 'Quotes', 'n'], ['median', 'Median', 'money'],
      ['median', `Middle half (to ${money(premMax)})`, (/** @type {any} */ _v, /** @type {any} */ r) => barTd(range(r, premMax, { unit: money }))], ['median_per_unit', 'Per unit', 'money']])}`, 6)}
    ${analyticCard('quoteTime', table(qt, [['carrier', 'Carrier', 'carrier'], ['n', 'Done', 'n'], ['median_min', 'Median min', 'n'],
      ['median_min', `Middle half (to ${qtMax} min)`, (/** @type {any} */ _v, /** @type {any} */ r) => barTd(range({ p25: r.p25_min, median: r.median_min, p75: r.p75_min }, qtMax, { unit: (x) => `${x} min`, tone: 'brand' }))]]), 6)}
    ${analyticCard('states', table(rowsOf('states'), [['state', 'State'], ['n', 'Quotes', 'n'], ['done_pct', 'Done', 'rate'], ['declined_pct', 'Declined', 'rate'],
      ['declined_pct', '', (/** @type {number} */ v) => barTd(meter(v / 100, { tone: v >= 15 ? 'bad' : 'warn', title: `${pct(v)} declined` }))]]), 4)}
    ${analyticCard('classes', table(rowsOf('classes'), [['business_class', 'Class'], ['n', 'Quotes', 'n'], ['done_pct', 'Done', 'rate'], ['declined_pct', 'Declined', 'rate'], ['median_best_premium', 'Best premium', 'money']]), 4)}
    ${analyticCard('fleet', table(rowsOf('fleet'), [['units', 'Units'], ['n', 'Quotes', 'n'], ['done_pct', 'Done', 'rate'], ['declined_pct', 'Declined', 'rate'], ['median_best_premium', 'Best premium', 'money'], ['median_per_unit', 'Per unit', 'money']]), 4)}
    ${analyticCard('authority', table(rowsOf('authority'), [['authority', 'Authority'], ['n', 'Quotes', 'n'], ['done_pct', 'Done', 'rate'], ['declined_pct', 'Declined', 'rate'], ['n_geico', 'On GEICO', 'n'], ['geico_declined_pct', 'GEICO declined', 'rate']]), 6)}
    ${analyticCard('versions', `${sparkline(ver.map((/** @type {any} */ r) => r.corrected_pct), { label: 'Share of autofilled answers changed, per build' })}
      ${table(rowsOf('versions'), [['version', 'Build'], ['channel', 'Channel'], ['n', 'Quotes', 'n'], ['autofilled', 'Autofilled', 'n'], ['corrected_pct', 'Changed %', 'rate'], ['first_day', 'First quote']])}`, 6)}
    ${analyticCard('agents', table(rowsOf('agents'), [['agent', 'Agent'], ['n', 'Quotes', 'n'], ['done_pct', 'Done', 'rate'], ['corrected_pct', 'Changed %', 'rate'], ['n_on_deal', 'On a deal', 'n'], ['sold_after_quote', 'Sold after', 'n'], ['last_quote', 'Last quote', (/** @type {string} */ v) => `<td>${esc(ago(v))}</td>`]]), 6)}
  </div>`;
}

function sales() {
  if (!snap.analytics?.ok) return `<div class="grid">${card({ span: 12, title: 'No warehouse', tone: 'warn', body: `<p class="read">${esc(snap.analytics?.error ?? 'Not read yet.')}</p><p class="fine">Actions → Refresh everything pulls the log and Bitrix and builds it.</p>` })}</div>`;
  const s = rowsOf('sales')[0];
  const ov = rowsOf('overview')[0];
  if (!s?.on_a_deal) return `<div class="grid">${card({ span: 12, title: 'No Bitrix deals in this warehouse', tone: 'warn', body: '<p class="read">Actions → Pull Bitrix deals, then Rebuild warehouse (or Refresh everything).</p>' })}</div>`;
  const weeks = [...rowsOf('salesWeekly')].reverse();
  const sold = [...rowsOf('bitrixSold')].reverse();
  const openRow = (/** @type {string} */ session) => `<td class="act"><button class="ghost small" data-lookup="${esc(session)}" title="This deal's last quote: what was filled, by whom, and its timeline">Records</button></td>`;
  return `<div class="grid">
    ${analyticCard('sales', `
      <div class="kpi-row">
        <div class="kpi"><span class="eyebrow">Quotes on a deal</span><span class="kpi-value">${n0(s.on_a_deal)}<small>of ${n0(s.quotes)} · ${n0(s.deals)} clients</small></span></div>
        <div class="kpi"><span class="eyebrow">Bought after the quote</span><span class="kpi-value">${n0(s.sold_after_quote)}<small>quotes</small></span></div>
        <div class="kpi"><span class="eyebrow">Bought within 60 days</span><span class="kpi-value">${pct(s.sold_60d_pct)}<small>${n0(s.sold_60d)} of ${n0(s.known_60d)} whose 60 days passed</small></span></div>
        <div class="kpi"><span class="eyebrow">Median days to sale</span><span class="kpi-value">${n0(s.median_days_to_sale)}</span></div>
        <div class="kpi"><span class="eyebrow">Already clients</span><span class="kpi-value">${n0(s.client_before)}<small>renewals, re-quotes</small></span></div>
      </div>
      <p class="fine">Bitrix pulled ${esc(ago(ov?.bitrix_pulled_at))}${ov?.bitrix_pulled_at ? ` (${esc(when(ov.bitrix_pulled_at))})` : ''}: a sale after that isn't here yet. Actions → Pull Bitrix deals, then Rebuild warehouse.</p>
      ${s.known_60d < MIN_N ? `<p class="fine thin">The 60-day rate rests on ${n0(s.known_60d)} clients: too few yet for a finding.</p>` : ''}`, 12)}
    ${analyticCard('salesWeekly', weeks.length ? `
      ${scaleNote(Math.max(0, ...weeks.map((/** @type {any} */ r) => r.new_clients ?? 0)), 'new clients in the busiest week')}
      ${stackedColumns(weeks.map((/** @type {any} */ r) => ({ label: `Week of ${r.week}`, parts: [
        { name: 'bought after the quote', value: r.sold, tone: 'good' },
        { name: 'not yet', value: Math.max(0, r.new_clients - r.sold), tone: 'muted' }] }))).replace('class="chart"', 'class="chart tall"')}
      <div class="axis-labels"><span>${esc(weeks[0]?.week ?? '')}</span><span>week the quote started, ${esc(snap.timeZone)}</span><span>${esc(weeks.at(-1)?.week ?? '')}</span></div>
      ${legend([['good', 'bought after the quote'], ['muted', 'not yet']])}
      ${table(rowsOf('salesWeekly').slice(0, 6), [['week', 'Week'], ['new_clients', 'New clients', 'n'], ['sold', 'Bought', 'n'],
        ['sold', 'Share', (/** @type {number} */ v, /** @type {any} */ r) => `<td class="n rate">${r.new_clients ? pct((100 * v) / r.new_clients) : '–'}</td>`], ['existing_clients', 'Existing clients', 'n']], { nKey: 'new_clients' })}` : '<p class="empty">No quoted deals yet.</p>', 7)}
    ${analyticCard('salesStages', table(rowsOf('salesStages'), [['stage_name', 'Stage now'],
      ['kind', 'Kind', (/** @type {string} */ v) => `<td><span class="tag ${v === 'success' ? 'good' : v === 'failure' || v === 'apology' ? 'bad' : ''}">${esc(v === 'success' ? 'sold' : v === 'failure' ? 'lost' : v === 'apology' ? 'canceled' : 'open')}</span></td>`],
      ['deals', 'Clients', 'n'], ['deals', '', (/** @type {number} */ v) => barTd(meter(v / Math.max(1, ...rowsOf('salesStages').map((/** @type {any} */ r) => r.deals)), { tone: 'brand', title: `${n0(v)} clients` }))]], { nKey: 'deals' }), 5)}
    ${analyticCard('bitrixSold', sold.length ? `
      ${scaleNote(Math.max(0, ...sold.map((/** @type {any} */ r) => r.sold ?? 0)), 'policies sold in the busiest week')}
      ${stackedColumns(sold.map((/** @type {any} */ r) => ({ label: `Week of ${r.week}`, parts: [
        { name: 'quoted with the tool first', value: r.quoted_by_tool, tone: 'brand' },
        { name: 'no quote of its PDF', value: Math.max(0, r.sold - r.quoted_by_tool), tone: 'muted' }] }))).replace('class="chart"', 'class="chart tall"')}
      <div class="axis-labels"><span>${esc(sold[0]?.week ?? '')}</span><span>week sold, ${esc(snap.timeZone)}</span><span>${esc(sold.at(-1)?.week ?? '')}</span></div>
      ${legend([['brand', 'quoted with the tool first'], ['muted', 'no quote of its PDF']])}` : '<p class="empty">No sales in the pulled weeks.</p>', 6)}
    ${analyticCard('salesAgents', table(rowsOf('salesAgents'), [['agent', 'Agent'], ['n', 'New clients', 'n'], ['sold', 'Bought', 'n'],
      ['sold', 'Share', (/** @type {number} */ v, /** @type {any} */ r) => `<td class="n rate">${r.n ? pct((100 * v) / r.n) : '–'}</td>`],
      ['sold_60d_pct', 'In 60 days', (/** @type {number} */ v, /** @type {any} */ r) => `<td class="n rate${r.known_60d < MIN_N ? ' thin' : ''}"${r.known_60d < MIN_N ? ` title="Over ${n0(r.known_60d)} clients: a hint, not a finding"` : ''}>${pct(v)}</td>`],
      ['known_60d', 'Of', 'n'], ['median_days_to_sale', 'Median days', 'n']]), 6)}
    ${analyticCard('salesRecent', table(rowsOf('salesRecent').slice(0, 12), [['deal_id', 'Deal', (/** @type {number} */ v) => `<td class="mono">${esc(v)}</td>`], ['sold_at', 'Sold', (/** @type {string} */ v) => `<td>${esc(when(v))}</td>`],
      ['agents', 'Agents'], ['carriers', 'Carriers', (/** @type {string} */ v) => `<td>${esc(String(v ?? '–').split(', ').map(carrier).join(', '))}</td>`],
      ['days_from_first_quote', 'Days', 'n'], ['client_before', 'Client', (/** @type {boolean|null} */ v) => `<td>${v == null ? 'Pending' : v ? '<span class="tag">renewal</span>' : '<span class="tag good">new</span>'}</td>`], ['session', '', openRow]], { nKey: '_' }), 6)}
    ${analyticCard('salesByCarrier', table(rowsOf('salesByCarrier'), [['carrier', 'Carrier', 'carrier'], ['outcome', 'Outcome'], ['n', 'Quotes', 'n'], ['sold_after_quote', 'Bought', 'n'], ['sold_pct', 'Share', 'rate'], ['median_days_to_sale', 'Median days', 'n']]), 6)}
    ${analyticCard('salesOpen', table(rowsOf('salesOpen'), [['deal_id', 'Deal', (/** @type {number} */ v) => `<td class="mono">${esc(v)}</td>`], ['stage_name', 'Stage'],
      ['last_quote', 'Last quote', (/** @type {string} */ v) => `<td>${esc(when(v))}</td>`], ['days_since_quote', 'Days', 'n'], ['agents', 'Agents'], ['quotes', 'Quotes', 'n'],
      ['best_premium', 'Best premium', 'money'], ['session', '', openRow]], { nKey: '_' }), 12)}
  </div>`;
}

// ——— the quote lookup ———
// Its state lives here, not in the snapshot: the view is drawn from it, and a live update doesn't
// redraw it (render skips the view), so a result being read stays put.

/** @type {{q: string, file: string|null, busy: string|null, error: string|null, result: any, record: any, session: string|null, filter: string}} */
const look = { q: '', file: null, busy: null, error: null, result: null, record: null, session: null, filter: 'all' };

async function sha256(/** @type {File} */ file) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function runLookup(/** @type {string} */ q, /** @type {string|null} */ file = null) {
  Object.assign(look, { q, file, busy: 'Searching the warehouse…', error: null, result: null, record: null, session: null, filter: 'all' });
  drawLookup();
  try {
    const result = await api(`/api/lookup?q=${encodeURIComponent(q)}`);
    if (look.q !== q) return;
    look.result = result;
    const first = look.result.quotes.find((/** @type {any} */ x) => x.session === q) ?? (look.result.quotes.length === 1 ? look.result.quotes[0] : null);
    look.busy = null;
    if (first) return openQuote(first.session);
  } catch (e) { look.error = /** @type {Error} */ (e).message; look.busy = null; }
  drawLookup();
  if (view === 'lookup') landOn($('#look-out h2'));
}

async function openQuote(/** @type {string} */ session) {
  Object.assign(look, { session, busy: 'Reading the quote\'s records…', record: null, error: null, filter: 'all' });
  drawLookup();
  /** @type {any} */
  let record = null;
  /** @type {string|null} */
  let error = null;
  try { record = await api(`/api/quote/${encodeURIComponent(session)}`); } catch (e) { error = /** @type {Error} */ (e).message; }
  // Another quote was opened while this one was read: the newer one wins.
  if (look.session !== session) return;
  Object.assign(look, { record, error, busy: null });
  drawLookup();
  if (view === 'lookup') landOn($('#record h2') ?? $('#record'));
}

function drawLookup() {
  if (view !== 'lookup') return;
  const box = document.getElementById('look-out');
  if (box) box.innerHTML = lookupOut(); else $('#view').innerHTML = lookupView();
  prepare($('#view'));
}

const short = (/** @type {string|null|undefined} */ id) => (id ? `${id.slice(0, 12)}…` : '–');
const outcomeTag = (/** @type {string} */ o) => `<span class="tag ${o === 'done' ? 'good' : o === 'declined' ? 'bad' : ''}">${esc(o ?? '–')}</span>`;
const carriersCell = (/** @type {any[]|null} */ cs) => (cs ?? []).map((c) => `<span class="chip">${esc(carrier(c.carrier))} ${outcomeTag(c.outcome)}</span>`).join(' ') || '–';
const dealsCell = (/** @type {any[]|null} */ ds) => (ds ?? []).map((d) => `<span class="chip mono">${esc(d.deal_id)} <span class="tag ${d.stage_semantics === 'success' ? 'good' : d.stage_semantics === 'failure' ? 'bad' : ''}">${esc(d.stage_name)}</span></span>`).join(' ') || '<span class="fine">no deal</span>';

function lookupView() {
  return `<div class="grid">
    ${card({ span: 12, title: 'Find a quote\'s records', body: `
      <form class="lookup" id="look-form" autocomplete="off">
        <div class="drop" id="drop">
          <input type="file" id="look-file" accept="application/pdf,.pdf" hidden>
          <span class="drop-title">Drop the intake PDF here</span>
          <button class="tinted" type="button" id="choose-pdf">Choose a PDF</button>
          <span class="fine">Only the SHA-256 hash is looked up. The file stays on this computer.</span>
        </div>
        <div class="lookup-or">
          <label class="fine" for="look-q">or paste an intake SHA-256, a Bitrix deal id, a session or fill run id, or a problem report's reference (8 characters, as the agent saw it)</label>
          <div class="lookup-row"><input id="look-q" class="mono" spellcheck="false" placeholder="Deal ID, session or report reference" value="${esc(look.file ? '' : look.q)}"><button class="tinted" type="submit">Look up</button></div>
        </div>
      </form>`,
      read: 'The warehouse joins a quote to its intake by the PDF\'s SHA-256, the same byte for byte: a PDF saved again (printed, re-exported) has another hash and won\'t match, so try the deal id. Quotes newer than the warehouse\'s build are not in it yet: Refresh everything (Actions) first.' })}
    <div class="span-12" id="look-out">${lookupOut()}</div>
  </div>`;
}

function lookupOut() {
  if (look.busy && !look.result) return `<p class="empty">${esc(look.busy)}</p>`;
  if (look.error && !look.result) return card({ span: 12, title: 'Could not look it up', tone: 'bad', body: `<p class="read">${esc(look.error)}</p>` });
  const r = look.result;
  if (!r) return '<p class="empty">Nothing looked up yet.</p>';
  const built = r.build ? `The warehouse was built ${esc(ago(r.build.built_at))} (${esc(when(r.build.built_at))}); its last event is ${esc(when(r.build.last_event))}.` : '';
  const what = look.file ? `<b>${esc(look.file)}</b> <span class="mono fine">${esc(short(look.q))}</span>` : `<span class="mono">${esc(look.q)}</span>`;
  let body;
  if (r.status === 'found') {
    body = `<p class="read">${r.quotes.length} quote${r.quotes.length === 1 ? '' : 's'} found by ${esc(r.matched)} for ${what}. ${built}</p>
      ${table(r.quotes, [['started_at', 'Started', (/** @type {string} */ v) => `<td>${esc(when(v, { year: true }))}</td>`], ['agent', 'Agent'], ['version', 'Build'],
        ['state', 'State'], ['carriers', 'Carriers', (/** @type {any[]} */ v) => `<td>${carriersCell(v)}</td>`], ['deals', 'Bitrix', (/** @type {any[]} */ v) => `<td>${dealsCell(v)}</td>`],
        ['corrected', 'Changed', 'n'], ['problems', 'Reports', 'n'],
        ['is_test', '', (/** @type {boolean} */ v) => `<td>${v ? '<span class="tag warn">test run</span>' : ''}</td>`],
        ['session', '', (/** @type {string} */ v) => `<td class="act"><button class="${v === look.session ? 'tinted' : 'ghost'} small" data-quote="${esc(v)}">${v === look.session ? 'Open' : 'Records'}</button></td>`]], { nKey: '_' })}`;
  } else if (r.status === 'loaded') {
    body = `<p class="read">${what} was loaded in the panel but never taken to a carrier's page, so it is no quote: nothing was filled. ${built}</p>
      ${table(r.loaded, [['loaded_at', 'Loaded', (/** @type {string} */ v) => `<td>${esc(when(v, { year: true }))}</td>`], ['agent', 'Agent'], ['version', 'Build'], ['session', 'Session', (/** @type {string} */ v) => `<td class="mono">${esc(v)}</td>`]], { nKey: '_' })}`;
  } else if (r.status === 'on-deal') {
    const chips = r.deals.map((/** @type {any} */ d) => `<span class="chip mono">${esc(d.deal_id)} ${esc(d.stage_name)}</span>`).join(' ');
    body = r.query.kind === 'deal'
      ? `<p class="read">Bitrix deal ${chips} has no quote in this warehouse: none of its intake files was quoted with the tool, or the quote used another copy of the PDF. ${built}</p>`
      : `<p class="read">No quote used ${what}, but it sits on ${r.deals.length === 1 ? 'a Bitrix deal' : `${r.deals.length} Bitrix deals`}: ${chips}. It was quoted by hand, or from another copy of the PDF. ${built}</p>`;
  } else {
    body = `<p class="read">This warehouse has nothing for ${what}. ${built}</p><p class="fine">A quote from after the build: Actions → Refresh everything, then look again. A PDF saved again has another hash: try its Bitrix deal id.</p>`;
  }
  const deals = r.status === 'found' && r.deals?.length ? `<p class="fine">On Bitrix: ${dealsCell(r.deals)}</p>` : '';
  const also = r.also ? `<p class="read">${what} is also the reference of a problem report, on another quote: <button class="tinted small" data-quote="${esc(r.also.session)}">Open the report's quote</button></p>` : '';
  return `<div class="grid">${card({ span: 12, title: r.status === 'found' ? 'Quotes' : 'No quote', tone: r.status === 'found' ? undefined : 'warn', body: also + body + deals })}
    ${look.session ? `<div class="span-12" id="record">${recordView()}</div>` : ''}</div>`;
}

const FILTERS = /** @type {[string, string][]} */ ([['all', 'All answers'], ['changed', 'Changed by the agent'], ['left', 'Left to the agent'], ['autofill', 'Autofill\'s'], ['agent', 'The agent\'s']]);

function recordView() {
  if (look.busy) return `<p class="empty">${esc(look.busy)}</p>`;
  if (look.error) return card({ span: 12, title: 'Could not read the quote', tone: 'bad', body: `<p class="read">${esc(look.error)}</p>` });
  const d = look.record;
  if (!d) return '';
  const q = d.quote ?? {};
  const p = d.profile?.profile ?? {};
  const counts = /** @type {Record<string, number>} */ ({ all: d.answers.length,
    agent: d.answers.filter((/** @type {any} */ a) => a.by === 'agent').length,
    autofill: d.answers.filter((/** @type {any} */ a) => a.by === 'autofill').length,
    changed: d.answers.filter((/** @type {any} */ a) => a.corrected).length, left: d.answers.filter((/** @type {any} */ a) => a.leftToAgent).length });
  const shown = d.answers.filter((/** @type {any} */ a) => look.filter === 'all' || (look.filter === 'changed' && a.corrected) || (look.filter === 'left' && a.leftToAgent)
    || (look.filter === 'autofill' && a.by === 'autofill') || (look.filter === 'agent' && a.by === 'agent'));
  const sale = d.sales?.[0];
  const yesNo = (/** @type {unknown} */ v) => (v === true ? 'yes' : v === false ? 'no' : '–');
  const valueTd = (/** @type {any} */ a, /** @type {'filled'|'value'} */ k) => `<td class="${k === 'value' && a.corrected ? 'changed' : ''}">${a.text && a[k] == null ? `<span class="fine">${k === 'value' && a.matches?.length ? `typed · matches ${esc(a.matches.join(', '))}` : 'typed text (not logged)'}</span>` : esc(a[k] ?? '–')}</td>`;
  return `<div class="grid">
    ${card({ span: 8, title: `Quote ${short(d.session)}`, aside: `<span class="fine mono" title="Prints the timeline in a terminal">${esc(d.command)}</span>`, tone: q.is_test ? 'warn' : undefined, body: `
      <div class="kpi-row">
        <div class="kpi"><span class="eyebrow">Started</span><span class="kpi-value small">${esc(when(q.started_at, { year: true }))}</span></div>
        <div class="kpi"><span class="eyebrow">Agent</span><span class="kpi-value small">${esc(q.agent ?? '–')}</span></div>
        <div class="kpi"><span class="eyebrow">Build</span><span class="kpi-value small">${esc(q.version ?? '–')} <small>${esc(q.channel ?? '')}</small></span></div>
        <div class="kpi"><span class="eyebrow">Answers changed</span><span class="kpi-value small">${n0(counts.changed)}<small>of ${n0(d.answers.length)}</small></span></div>
      </div>
      ${q.is_test ? '<p class="fine thin">A test run: left out of every number.</p>' : ''}
      <div class="list">
        ${(q.carriers ?? []).map((/** @type {any} */ c) => `<div class="list-row"><span>${esc(carrier(c.carrier))} ${outcomeTag(c.outcome)}</span><b class="num">${money((q.premiums ?? []).find((/** @type {any} */ x) => x.carrier === c.carrier)?.total)}</b><span class="sub">last page ${esc(c.last_page ?? '–')}${c.logins ? ` · ${n0(c.logins)} logins mid-quote` : ''}</span></div>`).join('') || '<p class="empty">No carrier worked.</p>'}
      </div>
      <p class="fine mono">session ${esc(d.session)} · intake ${esc(q.intake_id ?? '–')}</p>` })}
    ${card({ span: 4, title: 'Bitrix', body: sale ? `
      <div class="list">${d.sales.map((/** @type {any} */ s) => `<div class="list-row"><span class="mono">Deal ${esc(s.deal_id)}</span><b>${esc(s.stage_name)}</b><span class="sub">${s.client_before == null ? 'client history pending' : s.client_before ? 'already a client before this quote' : 'new client'}${s.sold_at ? ` · bought ${esc(when(s.sold_at))}, ${n0(s.days_to_sale)} days after the quote` : s.history_pending ? '' : ' · not bought after this quote'}</span></div>`).join('')}</div>
      ${d.stages.length ? `<h3>Stage history</h3><div class="list">${d.stages.map((/** @type {any} */ s) => `<div class="list-row"><span>${esc(s.stage_name)}</span><span class="fine">${esc(when(s.moved_at, { year: true }))}</span><span class="sub mono">deal ${esc(s.deal_id)}</span></div>`).join('')}</div>` : ''}` : '<p class="empty">Its intake PDF is on no Bitrix deal pulled.</p>' })}
    ${card({ span: 12, title: 'What the intake said', body: `<div class="facts">
      ${[['State', q.state], ['Class', q.business_class], ['Drivers', q.drivers], ['Vehicles', q.vehicles], ['Trailers', q.trailers], ['Vehicle types', (d.profile?.vehicle_types ?? []).join(', ')],
        ['Coverages asked', (d.profile?.requested ?? []).join(', ')], ['Claims', yesNo(d.profile?.has_claims)], ['Radius', p.operations?.radiusMiles != null ? `${p.operations.radiusMiles} mi` : null],
        ['Years in business', p.business?.yearsInBusiness], ['DOT · MC', p.business ? `${p.business.dot ?? '–'} · ${p.business.mc ?? '–'}` : null], ['Owner drives', yesNo(p.business?.ownerDrives)]]
        .map(([k, v]) => `<div><span class="eyebrow">${esc(k)}</span><span>${esc(v === null || v === undefined || v === '' ? '–' : v)}</span></div>`).join('')}
      </div>
      ${d.profile?.prior?.length ? `<h3>Prior insurance</h3>${table(d.profile.prior, [['type', 'Type'], ['insurer', 'Insurer'], ['policy_limit', 'Limit'], ['expires', 'Expires']], { nKey: '_' })}` : ''}
      ${d.profile?.profile_source ? '' : '<p class="fine">This quote predates the intake profile: only the summary logged on load.</p>'}` })}
    ${card({ span: 12, title: 'What was filled', aside: `<div class="seg" role="group" aria-label="Show">${FILTERS.map(([k, label]) => `<button class="${look.filter === k ? 'on' : ''}" data-filter="${k}" aria-pressed="${look.filter === k}">${esc(label)} · ${n0(counts[k])}</button>`).join('')}</div>`, body: shown.length ? `<div class="table-wrap"><table class="answers"><thead><tr><th>Carrier</th><th>Page</th><th>Question</th><th>Autofill put</th><th>Final answer</th><th>By</th><th>Rule</th><th>Note</th></tr></thead><tbody>
      ${shown.map((/** @type {any} */ a) => `<tr class="${a.corrected ? 'row-changed' : a.leftToAgent ? 'row-left' : ''}"><td>${esc(carrier(a.carrier))}</td><td class="label" title="${esc(a.page)}">${esc(a.step ?? a.page ?? '–')}</td><td class="label" title="${esc(a.label)}">${esc(a.label ?? '–')}</td>
        ${a.by === 'autofill' || a.corrected ? valueTd(a, 'filled') : '<td class="fine">–</td>'}${valueTd(a, 'value')}
        <td><span class="tag ${a.by === 'autofill' ? 'blue' : a.by === 'agent' ? 'warn' : ''}">${esc(a.by ?? 'not seen')}</span></td><td>${esc(a.rule ?? '–')}</td>
        <td>${a.corrected ? `<span class="tag bad">changed</span> ${esc(a.correction ?? '')}` : a.leftToAgent ? '<span class="tag warn">left to the agent</span>' : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="empty">No answers match.</p>',
      read: 'One row per question and unit, as the weekly review reads the quote (finalAnswers): what autofill put, the answer it ended with, and who gave it. Changed: the agent changed autofill\'s answer. Left to the agent: no rule knew the question, or a required one autofill couldn\'t answer. Typed text is never logged, so a text answer shows only whether it matched the intake.' })}
    ${card({ span: 6, title: 'What the fill could not do', tone: d.problems.length || d.errors.length ? 'warn' : undefined, body: d.problems.length || d.errors.length ? `<div class="list">
      ${d.errors.map((/** @type {any} */ e) => `<div class="list-row"><span><span class="tag bad">error</span> ${esc(e.error ?? '')}</span><span class="fine">${esc(when(e.t))}</span><span class="sub">${esc(carrier(e.carrier))} · ${esc(e.page ?? '')}</span></div>`).join('')}
      ${d.problems.slice(0, 120).map((/** @type {any} */ x) => `<div class="list-row"><span><span class="tag ${x.result === 'failed' ? 'bad' : 'warn'}">${esc(x.result)}</span> ${esc(x.label ?? '?')}</span><span class="fine">${esc(when(x.t))}</span><span class="sub">${esc(carrier(x.carrier))} · ${esc(x.step ?? x.page ?? '')}${x.reason ? ` · ${esc(x.reason)}` : ''}</span></div>`).join('')}
      </div>` : '<p class="empty">Every field the fill tried, it set.</p>' })}
    ${card({ span: 6, title: 'Problem reports', tone: d.reports.length ? 'bad' : undefined, body: d.reports.length ? `<div class="list">${d.reports.map((/** @type {any} */ r) => `
      <div class="list-row"><span>${esc(r.text || '(no text)')}</span><span class="fine">${esc(when(r.t))}</span><span class="sub">${esc(carrier(r.carrier))} · ${esc(r.page ?? '')}${r.run ? ` · its fill: ${n0(r.run.filled)} filled, ${n0(r.run.failed)} failed, ${n0(r.run.leftRequired)} left${r.run.blockers?.length ? `, held by ${esc(r.run.blockers.join('; '))}` : ''}` : ' · no fill on its page in the 5 minutes before'}</span></div>`).join('')}</div>` : '<p class="empty">The agent reported nothing on this quote.</p>' })}
    ${card({ span: 12, title: 'Timeline', aside: `<span class="fine">${n0(d.timelineTotal)} events${d.timelineTotal > d.timeline.length ? `, first ${n0(d.timeline.length)} shown` : ''}</span>`, body: `<details class="timeline"><summary>Show every page, fill, change and click in order</summary>
      <div class="table-wrap"><table><thead><tr><th>Time</th><th class="n">+s</th><th>Carrier</th><th>What</th></tr></thead><tbody>
      ${d.timeline.map((/** @type {any} */ t) => `<tr class="t-${esc(t.type)}"><td class="mono">${esc(when(t.t))}</td><td class="n">${esc(t.gapS.toFixed(1))}</td><td>${esc(carrier(t.carrier))}</td><td class="what">${esc(t.text)}</td></tr>`).join('')}
      </tbody></table></div></details>` })}
  </div>`;
}

function usage() {
  const ops = snap.ops;
  if (!ops) return `<div class="grid">${card({ span: 12, title: 'No usage log', tone: 'warn', body: '<p class="read">Pull it: Actions → Pull usage log.</p>' })}</div>`;
  const fills = ops.fills ?? [];
  const maxRate = Math.max(3, ...fills.map((/** @type {any} */ f) => f.failedPer100 ?? 0));
  return `<div class="grid">
    ${card({ span: 6, title: 'The three windows', body: table(ops.totals, [['window', 'Window'], ['quotes', 'Quotes', 'n'], ['pagesFilled', 'Pages', 'n'], ['answersFilled', 'Answers', 'n'], ['corrected', 'Changed', 'n'], ['byHand', 'By hand', 'n'], ['unfamiliar', 'Unfamiliar', 'n'], ['problems', 'Reports', 'n'], ['testRuns', 'Tests left out', 'n']], { nKey: '_' }),
      read: 'The live usage page\'s numbers (server/dashboard.mjs), on the pulled log: a period is when the server received the events; a page or answer filled again in the same quote counts once. Test runs are left out with the test-run list, its agent: lines included.' })}
    ${card({ span: 6, title: `When quotes start (${ops.heat?.timeZone ?? ''})`, body: `<div class="heat-wrap"><div class="heat-days">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<span>${d}</span>`).join('')}</div><div>${heatmap(ops.heat?.byWeekdayHour ?? [])}<div class="axis-labels"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div></div></div>
      <div class="heat-scale" aria-hidden="true"><span>fewer</span>${[0, 1, 2, 3, 4, 5].map((l) => `<i class="h${l}"></i>`).join('')}<span>more · busiest hour ${n0(Math.max(0, ...(ops.heat?.byWeekdayHour ?? []).flat()))} quotes</span></div>`,
      read: `Quotes started over the last ${ops.heat?.days ?? 30} days, by the agent's clock, in ${ops.heat?.timeZone ?? ''} (--tz changes it).` })}
    ${card({ span: 6, title: 'Fill results this week', body: table(fills, [['carrier', 'Carrier', 'carrier'], ['runs', 'Fills', 'n'], ['filled', 'Filled', 'n'], ['failed', 'Failed', 'n'], ['failedPer100', 'Per 100', 'n'],
      ['failedPer100', '', (/** @type {number} */ v) => barTd(meter((v ?? 0) / maxRate, { tone: (v ?? 0) >= 3 ? 'bad' : 'warn', title: `${v} per 100` }))], ['unknown', 'Unfamiliar', 'n'], ['pageChanged', 'Page changed', 'n']], { nKey: 'runs' }),
      read: 'fill_run events of the last 7 days, stop pages left out. The daily review alerts when a new build fails 3 or more fields per 100 more than the build before it.' })}
    ${card({ span: 6, title: `By agent (${esc(ops.window)})`, body: table(ops.agents, [['key', 'Agent'], ['quotes', 'Quotes', 'n'], ['answersFilled', 'Answers', 'n'], ['corrected', 'Changed', 'n'], ['byHand', 'By hand', 'n'], ['last', 'Last seen', (/** @type {string} */ v) => `<td>${esc(ago(v))}</td>`]], { nKey: '_' }),
      read: 'Events without initials are in no row here; the Analytics view counts their quotes as “(no initials)”.' })}
    ${card({ span: 6, title: `By build (${esc(ops.window)})`, body: table(ops.builds, [['key', 'Build'], ['quotes', 'Quotes', 'n'], ['answersFilled', 'Answers', 'n'], ['corrected', 'Changed', 'n'], ['last', 'Last seen', (/** @type {string} */ v) => `<td>${esc(ago(v))}</td>`]], { nKey: '_' }) })}
    ${card({ span: 6, title: 'Latest activity', body: `<div class="list">${(ops.activity ?? []).slice(0, 14).map((/** @type {any} */ a) => `
      <div class="list-row"><span><span class="tag ${a.kind === 'error' ? 'bad' : a.kind === 'problem' ? 'warn' : a.kind === 'quote' ? 'blue' : ''}">${esc(a.kind)}</span> ${esc(a.what)}</span><span class="fine">${esc(ago(a.t))}</span>
      <span class="sub">${esc([a.agent, carrier(a.carrier), a.page, a.detail].filter((x) => x && x !== '–').join(' · '))}</span></div>`).join('') || '<p class="empty">Nothing in this window.</p>'}</div>` })}
    ${card({ span: 6, title: 'Problem reports', body: `<div class="list">${(ops.problems ?? []).map((/** @type {any} */ p) => `
      <div class="list-row"><span>${esc(p.text || '(no text)')}</span><span class="fine">${esc(ago(p.t))}</span><span class="sub">${esc([p.agent, carrier(p.carrier), p.page, p.build].filter(Boolean).join(' · '))}${p.blockers?.length ? ` · held by ${esc(p.blockers.join(', '))}` : ''}</span></div>`).join('') || '<p class="empty">None this window.</p>'}</div>` })}
    ${card({ span: 6, title: 'Questions no rule knew', body: table(ops.unknown, [['carrier', 'Carrier', 'carrier'], ['page', 'Page'], ['label', 'Question'], ['quotes', 'Quotes', 'n'], ['last', 'Last', (/** @type {string} */ v) => `<td>${esc(ago(v))}</td>`]], { nKey: '_' }) })}
  </div>`;
}

function server() {
  const lf = snap.liveFacts;
  const live = snap.live;
  const gh = snap.github;
  if (snap.offline && !lf && !gh?.ok) {
    return `<div class="grid">${card({ span: 12, title: 'Offline', body: `
      <p class="read">Server health, capacity and GitHub activity are unavailable. Usage and analytics use the last local files.</p>
      <p class="fine">${snap.ops?.log?.pulledAt ? `Usage pulled ${esc(when(snap.ops.log.pulledAt))}` : 'No usage pull time available'} · ${rowsOf('overview')[0]?.built_at ? `Warehouse built ${esc(when(rowsOf('overview')[0].built_at))}` : 'No warehouse build time available'}</p>` })}</div>`;
  }
  const hist = snap.liveHistory ?? [];
  const luna = lf?.luna;
  return `<div class="grid">
    ${card({ span: 4, title: 'Health', tone: live && live.status !== 'ok' ? 'bad' : undefined, body: lf ? `
      <div class="list">
        <div class="list-row"><span><span class="dotmark ${live.status === 'ok' ? 'good live' : 'bad'}"></span>Status</span><b>${esc(live.status)}</b></div>
        <div class="list-row"><span>Deployed server</span><b>${live.match === 'same' ? '<span class="tag good">this checkout</span>' : live.match === 'different' ? '<span class="tag bad">different: redeploy</span>' : '<span class="tag">unknown</span>'}</b><span class="sub mono">${esc(live.server ?? '')}</span></div>
        <div class="list-row"><span>Up since</span><b>${esc(dur(lf.uptimeS))}</b><span class="sub">${esc(lf.startedAt)}</span></div>
        <div class="list-row"><span>Requests · 5xx · exceptions</span><b class="num">${n0(lf.requests)} · ${n0(lf.errors)} · ${n0(lf.exceptions)}</b></div>
        <div class="list-row"><span>Events accepted · duplicates · refused</span><b class="num">${n0(lf.accepted)} · ${n0(lf.duplicates)} · ${n0(lf.rejected)}</b><span class="sub">since the last restart; last stored ${esc(ago(lf.lastStoredAt))}</span></div>
      </div>` : `<p class="read">${esc(snap.offline ? 'Offline.' : live?.detail ?? 'Not read yet.')}</p>` })}
    ${card({ span: 4, title: 'Room and budget', body: lf ? `
      <div class="kpi"><span class="eyebrow">Disk free on the volume</span><span class="kpi-value">${n0(lf.freeMB)}<small>MB · uploads refused under ${n0(lf.guardMB)}</small></span></div>
      ${meter(lf.freeMB && lf.guardMB ? Math.min(1, lf.guardMB / lf.freeMB) : 0, { tone: lf.freeMB < lf.guardMB * 2 ? 'bad' : 'brand', title: 'The guard against what is free' })}
      <p class="fine">The bar is the guard's share of the free space: full means uploads stop.</p>
      ${luna ? `<div class="kpi"><span class="eyebrow">Luna today (${esc(luna.day ?? '')})</span><span class="kpi-value">${n0(luna.requests)}<small>of ${n0(luna.limit)} requests</small></span></div>
      ${meter(luna.requestShare, { tone: luna.requestShare >= 0.8 ? 'bad' : 'brand' })}
      <div class="kpi"><span class="eyebrow">Tokens</span><span class="kpi-value">${n0(luna.tokens)}<small>of ${n0(luna.budget)}</small></span></div>
      ${meter(luna.tokenShare, { tone: luna.tokenShare >= 0.8 ? 'bad' : 'brand' })}` : '<p class="fine">Luna is off on the server (no OpenAI key).</p>'}` : '<p class="empty">Not read.</p>' })}
    ${card({ span: 4, title: 'Polls', body: `
      <h3>Events accepted between polls</h3>${sparkline(hist.map((/** @type {any} */ p) => p.accepted), { label: 'Accepted per poll' })}
      <h3>Answer time (ms)</h3>${sparkline(hist.map((/** @type {any} */ p) => p.ms), { tone: 'good', label: 'Answer time per poll' })}
      <p class="fine">${hist.length} polls kept since this page's server started; every ${Math.round((snap.livePollMs ?? 15000) / 1000)} s.</p>` })}
    ${card({ span: 6, title: 'Requests by route', body: lf ? table(lf.routes, [['route', 'Route'], ['total', 'Requests', 'n'], ['refused', '4xx', 'n'], ['errors', '5xx', 'n']], { nKey: '_' }) + (lf.rejects.length ? `<h3>Refusal reasons</h3>${table(lf.rejects.map(([k, v]) => ({ k, v })), [['k', 'Reason'], ['v', 'Events', 'n']], { nKey: '_' })}` : '') : '<p class="empty">Not read.</p>' })}
    ${card({ span: 6, title: 'GitHub', aside: gh?.ok ? `<span class="fine">${n0(gh.openIssues)} open issues</span>` : '', body: gh?.ok ? `
      <h3>Pull requests</h3>
      <div class="list">${gh.prs.map((/** @type {any} */ p) => `<div class="list-row"><span>#${p.number} ${esc(p.title)}</span><span class="tag ${p.checks === 'passing' ? 'good' : p.checks === 'failing' ? 'bad' : p.checks === 'running' ? 'warn' : ''}">${esc(p.checks)}</span><span class="sub">${esc(p.branch)}${p.draft ? ' · draft' : ''}${p.review ? ` · ${esc(p.review.toLowerCase().replace(/_/g, ' '))}` : ''} · ${esc(ago(p.updatedAt))}</span></div>`).join('') || '<p class="empty">No open pull requests.</p>'}</div>
      <h3>Review issues</h3>
      <div class="list">${gh.reviewIssues.map((/** @type {any} */ i) => `<div class="list-row"><span>#${i.number} ${esc(i.title)}</span><span class="tag ${i.kind === 'daily' ? 'warn' : 'blue'}">${esc(i.kind)}</span><span class="sub">updated ${esc(ago(i.updatedAt))}</span></div>`).join('') || '<p class="empty">None open: every review has been read.</p>'}</div>
      <h3>Workflow runs</h3>
      <div class="list">${gh.runs.map((/** @type {any} */ r) => `<div class="list-row"><span>${esc(r.name)} · ${esc(r.branch)}</span><span class="tag ${r.conclusion === 'success' ? 'good' : r.conclusion === 'failure' ? 'bad' : r.status !== 'completed' ? 'warn' : ''}">${esc(r.conclusion ?? r.status)}</span><span class="sub">${esc(r.event)} · ${esc(ago(r.createdAt))}</span></div>`).join('')}</div>` : `<p class="read">${esc(snap.offline ? 'Offline.' : gh?.error ?? 'Not read yet.')}</p>` })}
  </div>`;
}

function actions() {
  const runs = snap.runs ?? [];
  const running = runs.find((/** @type {any} */ r) => r.status === 'running');
  const groups = /** @type {[string, string, string][]} */ ([['reads', 'Reads only', 'Change nothing.'], ['local', 'Writes this computer', 'server-data or reviews only.'], ['remote', 'Changes something outside', 'Asks you to type a word first.']]);
  const shown = runs.find((/** @type {any} */ r) => r.id === shownRun) ?? runs[0];
  return `<div class="grid">
    ${groups.map(([reach, title, note]) => card({ span: 4, title, aside: `<span class="fine">${esc(note)}</span>`, tone: reach === 'remote' ? 'warn' : undefined, body: `<div class="actions-list" data-reach="${reach}">${snap.actions.filter((/** @type {any} */ a) => a.reach === reach).map((/** @type {any} */ a) => `
      <div class="action"><span class="action-title">${esc(a.label)}</span><span class="action-does">${esc(a.does)}</span>
      <button class="${reach === 'remote' ? 'danger-ghost' : reach === 'local' ? 'tinted' : 'ghost'}" aria-label="Run ${esc(a.label)}. ${esc(a.does)}" data-run="${esc(a.id)}" data-confirm="${esc(a.confirm ?? '')}" data-label="${esc(a.label)}" data-does="${esc(a.does)}" ${running ? 'disabled' : ''}>${a.confirm ? 'Run…' : 'Run'}</button></div>`).join('')}</div>` })).join('')}
    ${card({ span: 8, title: shown ? `${shown.label} · ${shown.status}` : 'Output', aside: running ? '<button class="ghost" data-stop="1">Stop</button>' : '', tone: shown?.status === 'failed' ? 'bad' : shown?.status === 'ok' ? 'good' : undefined, body: shown ? `${progressHtml(shown)}<pre class="console" id="console" data-run-id="${esc(shown.id)}">${consoleHtml(shown.tail)}</pre><p class="fine">Started ${esc(ago(shown.startedAt))}${shown.endedAt ? ` · ended ${esc(ago(shown.endedAt))}` : ''}${shown.code !== null ? ` · exit ${shown.code}` : ''}</p>` : '<p class="empty">Nothing run yet. One action runs at a time.</p>' })}
    ${card({ span: 4, title: 'Runs', body: runs.length ? `<div class="runs">${runs.map((/** @type {any} */ r) => `<button class="run" data-show="${esc(r.id)}"><span class="tag ${r.status === 'ok' ? 'good' : r.status === 'failed' ? 'bad' : r.status === 'running' ? 'warn' : ''}">${esc(r.status)}</span><span>${esc(r.label)}</span><span class="fine">${esc(ago(r.startedAt))}</span></button>`).join('')}</div>` : '<p class="empty">No runs since this server started.</p>' })}
  </div>`;
}

/** m:ss, or h:mm:ss from an hour. */
const clock = (/** @type {number} */ ms) => {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
const elapsed = (/** @type {any} */ r) => (r.endedAt ? Date.parse(r.endedAt) : Date.now()) - Date.parse(r.startedAt);

/**
 * Where a run is: the step running (or the last one run), how many are done, and a sentence. The
 * scripts print only when a step is done, so the bar fills a step at a time and the running one
 * moves without a share.
 */
function runProgress(/** @type {any} */ r) {
  const steps = Math.max(1, r.steps ?? 1);
  const at = Math.max(1, Math.min(steps, r.step ?? 1));
  const name = r.stepNames?.[at - 1] ?? r.label;
  const of = steps > 1 ? `step ${at} of ${steps}: ` : '';
  const done = r.status === 'ok' ? steps : at - 1;
  const text = r.status === 'ok' ? (steps > 1 ? `All ${steps} steps done` : 'Done')
    : r.status === 'running' ? (steps > 1 ? `Step ${at} of ${steps}: ${name}` : `${name}…`)
      : `${r.status === 'failed' ? 'Failed' : 'Stopped'} at ${of}${name}`;
  return { steps, at, done, text };
}

/** The run's bar, a segment a step, with its sentence and time. */
function progressHtml(/** @type {any} */ r) {
  const p = runProgress(r);
  const seg = (/** @type {number} */ n) => (r.status === 'ok' || n < p.at ? 'done' : n > p.at ? '' : r.status === 'running' ? 'now' : r.status === 'failed' ? 'bad' : 'halt');
  return `<div class="progress" id="progress" data-id="${esc(r.id)}">
    <div class="segs" role="progressbar" aria-label="${esc(r.label)}" aria-valuemin="0" aria-valuemax="${p.steps}" aria-valuenow="${p.done}" aria-valuetext="${esc(p.text)}">${Array.from({ length: p.steps }, (_, i) => `<span class="seg ${seg(i + 1)}"></span>`).join('')}</div>
    <p class="progress-meta"><span>${esc(p.text)}</span><span class="fine"><span id="elapsed">${clock(elapsed(r))}</span>${r.lastMs ? ` · last time ${clock(r.lastMs)}` : ''}</span></p>
  </div>`;
}

const consoleHtml = (/** @type {string[]} */ lines) => (lines ?? []).map((l) => (l.startsWith('$ ') ? `<span class="cmd">${esc(l)}</span>` : /\b(error|failed|refus)/i.test(l) ? `<span class="err">${esc(l)}</span>` : esc(l))).join('\n');

// ——— frame ———

function head() {
  const live = snap.live;
  const lf = snap.liveFacts;
  const ops = snap.ops;
  const parts = [];
  if (snap.offline) parts.push('<span><span class="dotmark"></span>Offline: no usage server</span>');
  else if (live) parts.push(`<span><span class="dotmark ${live.status === 'ok' ? (live.match === 'different' ? 'warn' : 'good') : 'bad'}"></span>Usage server ${esc(live.status === 'ok' ? (live.match === 'different' ? 'differs from this checkout' : 'healthy') : live.status)}</span>`);
  if (ops) parts.push(`<span>Last agent event ${esc(ago(ops.lastReceived))}</span>`);
  if (ops?.log) parts.push(`<span>Log pulled ${esc(ago(ops.log.pulledAt))}</span>`);
  const ov = rowsOf('overview')[0];
  parts.push(`<span>${ov?.built_at ? `Warehouse built ${esc(ago(ov.built_at))}` : 'No warehouse'}</span>`);
  if (ov?.bitrix_pulled_at) parts.push(`<span>Bitrix pulled ${esc(ago(ov.bitrix_pulled_at))}</span>`);
  const context = parts.join('');
  if ($('#ctx').innerHTML !== context) $('#ctx').innerHTML = context;
  $('#tz').textContent = snap.timeZone;
  const running = (snap.runs ?? []).find((/** @type {any} */ r) => r.status === 'running');
  $('#rule').classList.toggle('busy', !!running);
  const f = snap.findings ?? [];
  const alerts = f.filter((/** @type {any} */ x) => x.level === 'alert').length;
  const note = (/** @type {string} */ id, /** @type {string} */ text, /** @type {string} */ state = '') => { $(`#note-${id}`).textContent = text; $(`#tab-${id}`).dataset.state = state; };
  note('overview', alerts ? `${alerts} need action` : `${f.length} findings`, alerts ? 'bad' : f.length ? 'warn' : 'good');
  const sl = rowsOf('sales')[0];
  note('sales', sl?.on_a_deal ? `${n0(sl.sold_after_quote)} bought after a quote` : 'no Bitrix', sl?.on_a_deal ? '' : 'warn');
  note('lookup', look.record ? `quote ${short(look.session)}` : 'by intake PDF');
  note('analytics', snap.analytics?.ok ? `${n0(rowsOf('overview')[0]?.quotes)} quotes` : 'no warehouse', snap.analytics?.ok ? '' : 'warn');
  const week = (ops?.totals ?? []).find((/** @type {any} */ x) => x.window === '7d');
  note('usage', ops ? `${n0(week?.quotes)} quotes this week` : 'no log', ops ? '' : 'warn');
  note('server', snap.offline ? 'offline' : live?.status === 'ok' ? (live.match === 'different' ? 'differs: redeploy' : `up ${dur(lf.uptimeS)}`) : live?.status ?? '…', live?.status === 'ok' && live.match !== 'different' ? 'good' : snap.offline ? '' : 'bad');
  note('actions', actionsNote(running), running ? 'warn' : '');
}

/** The sidebar's line for Actions: the running one, its step and time. */
const actionsNote = (/** @type {any} */ r) => (r ? `${r.label}${r.steps > 1 ? ` ${runProgress(r).at}/${r.steps}` : ''} · ${clock(elapsed(r))}` : 'idle');

const VIEWS = /** @type {Record<string, () => string>} */ ({ overview, sales, lookup: lookupView, analytics, usage, server, actions });
const LABELS = /** @type {Record<string, string>} */ ({ overview: 'Overview', sales: 'Sales', lookup: 'Quote lookup', analytics: 'Analytics', usage: 'Usage', server: 'Server & repo', actions: 'Actions' });
const KEYS = /** @type {Record<string, string>} */ ({ 1: 'overview', 2: 'sales', 3: 'lookup', 4: 'analytics', 5: 'usage', 6: 'server', 7: 'actions' });
const picker = /** @type {HTMLSelectElement} */ ($('#mobile-view'));
for (const [key, name] of Object.entries(KEYS)) picker.add(new Option(`${key} · ${LABELS[name]}`, name));
picker.addEventListener('change', () => navigate(picker.value));

function landOn(/** @type {HTMLElement|null} */ target) {
  if (!target) return;
  if (!target.matches('button')) target.tabIndex = -1;
  target.focus({ preventScroll: true });
  window.scrollBy(0, target.getBoundingClientRect().top - $('.cc-head').offsetHeight - 16);
}

function prepare(/** @type {ParentNode} */ root) {
  for (const card of root.querySelectorAll('.card')) {
    const heading = card.querySelector('h2');
    const title = heading?.textContent ?? card.querySelector('.kpi-label')?.textContent ?? '';
    heading?.setAttribute('tabindex', '-1');
    card.setAttribute('data-card', card.id || title);
    for (const wrap of card.querySelectorAll('.table-wrap')) {
      wrap.setAttribute('role', 'region');
      wrap.setAttribute('aria-label', title);
      wrap.setAttribute('tabindex', '0');
    }
  }
}

function following(/** @type {HTMLElement} */ el) {
  return el.scrollHeight - el.clientHeight - el.scrollTop <= 4;
}

// Keys stay in memory. The URL and browser history never contain a lookup, file name or client data.
function controlKey(/** @type {Element} */ el) {
  return [el.closest('.card')?.getAttribute('data-card'), el.id, el.getAttribute('data-filter'),
    el.getAttribute('data-run'), el.getAttribute('data-show'), el.getAttribute('data-quote'),
    el.getAttribute('data-lookup'), el.getAttribute('data-report'), el.closest('.finding')?.querySelector('.text')?.textContent,
    el.tagName === 'SUMMARY' ? el.textContent : el.className].join('|');
}
const controls = 'summary, button, input, .table-wrap, h2';
let lastFocus = '';
$('#view').addEventListener('focusin', (e) => { lastFocus = controlKey(/** @type {Element} */ (e.target)); });
function position() {
  return { y: window.scrollY, focus: lastFocus, filter: look.filter,
    open: [...document.querySelectorAll('#view details[open] summary')].map(controlKey) };
}
const positions = new Map();
let entry = 0;
let serial = 0;
let drawn = '';
history.scrollRestoration = 'manual';
history.replaceState({ entry }, '');
window.addEventListener('popstate', (event) => {
  positions.set(entry, position());
  entry = event.state?.entry ?? ++serial;
  view = location.hash.slice(1);
  render(true);
});

function navigate(/** @type {string} */ next, report = '') {
  if (next !== view) {
    positions.set(entry, position());
    entry = ++serial;
    view = next;
    history.pushState({ entry }, '', `#${view}`);
  } else positions.delete(entry);
  render(true);
  if (report === 'warehouse') landOn($('[data-run="warehouse"]'));
  else if (report) landOn($(`#report-${CSS.escape(report)} h2`));
}

function render(route = false) {
  if (!snap) return;
  head();
  if (!Object.hasOwn(VIEWS, view)) view = 'overview';
  for (const link of document.querySelectorAll('.step')) {
    if (link.getAttribute('data-view') === view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  picker.value = view;
  const fresh = route || view !== drawn;
  if (fresh) {
    $('#view-title').textContent = LABELS[view];
    document.title = `${LABELS[view]} · TNI Control Center`;
  } else if (view === 'lookup') return;
  const restore = fresh ? positions.get(entry) : position();
  if (restore && fresh && view === 'lookup') look.filter = restore.filter;
  const main = $('#view');
  const active = document.activeElement;
  const hadFocus = main.contains(active);
  const con = document.getElementById('console');
  const top = con && !following(con) ? con.scrollTop : null;
  const fragment = document.createElement('template');
  fragment.innerHTML = VIEWS[view]();
  prepare(fragment.content);
  for (const summary of fragment.content.querySelectorAll('details summary')) {
    if (restore?.open.includes(controlKey(summary))) summary.parentElement?.setAttribute('open', '');
  }
  const grid = main.firstElementChild;
  const next = fragment.content.firstElementChild;
  if (fresh || !grid || !next) main.replaceChildren(fragment.content);
  else {
    // Keep unchanged cards mounted through live updates, including open disclosures and selections.
    const previous = new Map([...grid.children].map((el) => [el.getAttribute('data-card'), el]));
    const cards = [...next.children];
    for (const [i, card] of cards.entries()) {
      const old = previous.get(card.getAttribute('data-card'));
      const item = old?.isEqualNode(card) ? old : card;
      if (grid.children[i] !== item) grid.insertBefore(item, grid.children[i] ?? null);
      if (old && old !== item) old.remove();
      if (old && item !== old) {
        const wraps = old.querySelectorAll('.table-wrap');
        item.querySelectorAll('.table-wrap').forEach((w, j) => { w.scrollLeft = wraps[j]?.scrollLeft ?? 0; });
      }
    }
    while (grid.children.length > cards.length) grid.lastElementChild?.remove();
  }
  drawn = view;
  if (fresh || (hadFocus && !active?.isConnected)) {
    lastFocus = '';
    const focus = [...main.querySelectorAll(controls)].find((el) => controlKey(el) === restore?.focus);
    (/** @type {HTMLElement|undefined} */ (focus) ?? $('#view-title')).focus({ preventScroll: true });
  }
  window.scrollTo(0, restore?.y ?? 0);
  const output = document.getElementById('console');
  if (output) output.scrollTop = output.dataset.runId === con?.dataset.runId && top !== null ? top : output.scrollHeight;
}

let pending = 0;
async function load() {
  clearTimeout(pending);
  try {
    snap = await api('/api/snapshot');
    render();
  } catch (e) {
    $('#ctx').textContent = `Could not read the control center: ${/** @type {Error} */ (e).message}`;
  }
}
const soon = () => { clearTimeout(pending); pending = window.setTimeout(load, 400); };

document.addEventListener('click', async (ev) => {
  const el = /** @type {HTMLElement|null} */ ((/** @type {HTMLElement} */ (ev.target)).closest('[data-view],[data-run],[data-stop],[data-show],[data-lookup],[data-quote],[data-filter],#choose-pdf,#refresh'));
  if (!el) return;
  if (el.dataset.view) {
    if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
    ev.preventDefault();
    navigate(el.dataset.view, el.dataset.report);
    return;
  }
  if (el.id === 'choose-pdf') { $('#look-file').click(); return; }
  if (el.dataset.lookup) { showLookup(); runLookup(el.dataset.lookup); return; }
  if (el.dataset.quote) { openQuote(el.dataset.quote); return; }
  if (el.dataset.filter) {
    look.filter = el.dataset.filter;
    drawLookup();
    $(`[data-filter="${CSS.escape(look.filter)}"]`)?.focus({ preventScroll: true });
    return;
  }
  if (el.id === 'refresh') { el.setAttribute('disabled', ''); try { await api('/api/refresh', { method: 'POST' }); await load(); } finally { el.removeAttribute('disabled'); } return; }
  if (el.dataset.show) { shownRun = el.dataset.show; const run = await api(`/api/runs/${encodeURIComponent(shownRun)}`); const i = snap.runs.findIndex((/** @type {any} */ r) => r.id === run.id); if (i >= 0) snap.runs[i].tail = run.lines; render(); return; }
  if (el.dataset.stop) { await api('/api/stop', { method: 'POST' }); return; }
  if (el.dataset.run) {
    const word = el.dataset.confirm;
    let confirm;
    if (word) {
      confirm = await ask(el.dataset.label ?? '', el.dataset.does ?? '', word);
      if (confirm === null) return;
    }
    try {
      const { id } = await api(`/api/actions/${encodeURIComponent(el.dataset.run)}`, { method: 'POST', body: JSON.stringify({ confirm }) });
      shownRun = id;
      await load();
    } catch (e) { alert(/** @type {Error} */ (e).message); }
  }
});

/** The typed confirmation for an action that changes something outside this computer. */
function ask(/** @type {string} */ label, /** @type {string} */ does, /** @type {string} */ word) {
  const dlg = /** @type {HTMLDialogElement} */ ($('#confirm'));
  const input = /** @type {HTMLInputElement} */ ($('#confirm-word'));
  const go = /** @type {HTMLButtonElement} */ ($('#confirm-go'));
  $('#confirm-title').textContent = label;
  $('#confirm-text').textContent = does;
  $('#confirm-need').textContent = word;
  input.value = '';
  go.disabled = true;
  input.oninput = () => { go.disabled = input.value.trim() !== word; };
  dlg.returnValue = '';
  dlg.showModal();
  input.focus();
  return new Promise((resolve) => {
    dlg.onclose = () => resolve(dlg.returnValue === 'go' && input.value.trim() === word ? word : null);
  });
}

document.addEventListener('keydown', (ev) => {
  if (ev.metaKey || ev.ctrlKey || ev.altKey || $('#confirm').hasAttribute('open')) return;
  if (ev.target instanceof Element && ev.target.closest('input, textarea, select, [contenteditable]')) return;
  if (Object.hasOwn(KEYS, ev.key)) navigate(KEYS[ev.key]);
});

// The lookup's form: a pasted id, or a PDF chosen or dropped (hashed here; only the hash is sent).
document.addEventListener('submit', (ev) => {
  const id = /** @type {HTMLElement} */ (ev.target).id;
  if (id !== 'look-form' && id !== 'find') return;
  ev.preventDefault();
  const input = /** @type {HTMLInputElement} */ ($(id === 'find' ? '#find-q' : '#look-q'));
  const q = input.value.trim();
  if (!q) return;
  if (id === 'find') { input.value = ''; showLookup(); }
  runLookup(q);
});
/** Switches to the Lookup view, from the header's finder or a Records button. */
function showLookup() {
  if (view !== 'lookup') navigate('lookup');
}
async function lookFile(/** @type {File|undefined} */ file) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { Object.assign(look, { error: `${file.name} is not a PDF.`, result: null, file: null }); drawLookup(); return; }
  runLookup(await sha256(file), file.name);
}
document.addEventListener('change', (ev) => {
  const input = /** @type {HTMLInputElement} */ (ev.target);
  if (input.id === 'look-file') { lookFile(input.files?.[0]); input.value = ''; }
});
// A file dragged anywhere on the page is caught, so a drop that misses doesn't open the PDF in the
// tab; only a drop on the Lookup view's zone or the header's finder is looked up.
for (const type of ['dragover', 'dragleave', 'drop']) {
  window.addEventListener(type, (ev) => {
    const dt = /** @type {DragEvent} */ (ev).dataTransfer;
    if (!dt || ![...dt.types].includes('Files')) return;
    ev.preventDefault();
    const drop = /** @type {HTMLElement|null} */ ((/** @type {HTMLElement} */ (ev.target)).closest?.('#drop, #find'));
    if (type === 'dragover') dt.dropEffect = drop ? 'copy' : 'none';
    for (const zone of document.querySelectorAll('#drop, #find')) zone.classList.toggle('over', type === 'dragover' && zone === drop);
    if (type === 'drop' && drop) { if (drop.id === 'find') showLookup(); lookFile(dt.files?.[0]); }
  });
}

const stream = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
stream.addEventListener('update', soon);
stream.addEventListener('run', (ev) => {
  const e = JSON.parse(/** @type {MessageEvent} */ (ev).data);
  const run = snap?.runs?.find((/** @type {any} */ r) => r.id === e.id);
  if (!run || e.done) return soon();
  // A server from before the progress bar sends no step: the bar then waits for the next load.
  if (typeof e.step === 'number' && e.step !== run.step) {
    run.step = e.step;
    const bar = document.getElementById('progress');
    if (bar && bar.dataset.id === run.id) bar.outerHTML = progressHtml(run);
    head();
  }
  if (e.line !== null) {
    run.tail.push(e.line);
    if (run.tail.length > 400) run.tail.shift();
    const con = document.getElementById('console');
    if (con && view === 'actions' && (shownRun ?? snap.runs[0]?.id) === e.id) {
      const follow = following(con);
      con.innerHTML = consoleHtml(run.tail);
      if (follow) con.scrollTop = con.scrollHeight;
    }
  }
});
setInterval(() => { if (snap) head(); }, 30_000);
// While an action runs: its time in the sidebar and under its bar, once a second.
setInterval(() => {
  const r = (snap?.runs ?? []).find((/** @type {any} */ x) => x.status === 'running');
  if (!r) return;
  const n = document.getElementById('note-actions');
  if (n) n.textContent = actionsNote(r);
  const bar = document.getElementById('progress');
  const t = document.getElementById('elapsed');
  if (t && bar?.dataset.id === r.id) t.textContent = clock(elapsed(r));
}, 1000);
load();
