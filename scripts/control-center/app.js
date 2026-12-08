// The control center's page (scripts/control-center.mjs serves it): draws the snapshot the server
// keeps (scripts/lib/control-center/center.mjs) and runs its actions. Every value from the data is
// escaped (esc) before it reaches the page: labels and report texts come from agents' logs.

import { columns, esc, heatmap, meter, range, sparkline, splitBar, stackedColumns } from './charts.js';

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
const dur = (/** @type {number} */ s) => (s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m`);

async function api(/** @type {string} */ path, /** @type {RequestInit} */ init = {}) {
  const res = await fetch(path, { ...init, headers: { 'x-cc-token': token, 'content-type': 'application/json', ...(init.headers ?? {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}

// ——— pieces ———

const card = (/** @type {{title: string, body: string, span?: number, tone?: string, aside?: string, read?: string, sql?: string}} */ c) => `
  <section class="card span-${c.span ?? 6}"${c.tone ? ` data-tone="${c.tone}"` : ''}>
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
  return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}
const barTd = (/** @type {string} */ svg) => `<td class="bar-cell">${svg}</td>`;
const legend = (/** @type {[string, string][]} */ items) => `<div class="legend">${items.map(([tone, name]) => `<span><i class="${tone}"></i>${esc(name)}</span>`).join('')}</div>`;
const A = (/** @type {string} */ name) => snap?.analytics?.results?.[name];
const rowsOf = (/** @type {string} */ name) => A(name)?.rows ?? [];
function analyticCard(/** @type {string} */ name, /** @type {string} */ body, /** @type {number} */ span = 6, /** @type {string} */ aside = '') {
  const a = A(name);
  if (!a) return '';
  if (a.error) return card({ title: a.title, span, tone: 'warn', body: `<p class="read">This query failed: ${esc(a.error)}</p>`, sql: undefined });
  return card({ title: a.title, span, body, aside, read: a.read, sql: snap.analytics.sqls?.[name] });
}

// ——— views ———

function overview() {
  const ops = snap.ops;
  const t = Object.fromEntries((ops?.totals ?? []).map((/** @type {any} */ x) => [x.window, x]));
  const daily = ops?.daily ?? [];
  const week = t['7d'];
  const lf = snap.liveFacts;
  const hist = snap.liveHistory ?? [];
  const w = rowsOf('weekly');
  const lastWeeks = w.slice(-12);
  const f = snap.findings ?? [];
  const counts = { alert: f.filter((/** @type {any} */ x) => x.level === 'alert').length, watch: f.filter((/** @type {any} */ x) => x.level === 'watch').length };
  const overviewRow = rowsOf('overview')[0];
  return `<div class="grid">
    ${card({ span: 3, title: 'Quotes', aside: '<span class="fine">test runs left out</span>', body: `
      <div class="kpi"><div class="kpi-value">${n0(t['24h']?.quotes)}<small>24 h</small></div></div>
      <div class="kpi-row"><div class="kpi"><span class="eyebrow">7 days</span><span class="kpi-value">${n0(week?.quotes)}</span></div><div class="kpi"><span class="eyebrow">30 days</span><span class="kpi-value">${n0(t['30d']?.quotes)}</span></div></div>
      ${scaleNote(Math.max(0, ...daily.map((/** @type {any} */ d) => d.quotes ?? 0)), 'on the busiest day')}
      ${columns(daily.map((/** @type {any} */ d) => ({ label: d.day, value: d.quotes })), { unit: ' quotes' })}
      <div class="axis-labels"><span>${esc(daily[0]?.day ?? '')}</span><span>per day received, UTC</span><span>${esc(daily.at(-1)?.day ?? '')}</span></div>` })}
    ${card({ span: 3, title: 'Autofill this week', body: `
      <div class="kpi"><div class="kpi-value">${n0(week?.answersFilled)}<small>answers filled</small></div></div>
      <div class="kpi-row">
        <div class="kpi"><span class="eyebrow">Changed by agents</span><span class="kpi-value">${n0(week?.corrected)} <small>${week?.answersFilled ? pct((100 * week.corrected) / week.answersFilled) : ''}</small></span></div>
        <div class="kpi"><span class="eyebrow">Pages</span><span class="kpi-value">${n0(week?.pagesFilled)}</span></div>
      </div>
      <div class="kpi-row">
        <div class="kpi"><span class="eyebrow">Unfamiliar questions</span><span class="kpi-value">${n0(week?.unfamiliar)}</span></div>
        <div class="kpi"><span class="eyebrow">Problem reports</span><span class="kpi-value">${n0(week?.problems)}</span></div>
      </div>` })}
    ${card({ span: 3, title: 'Usage server', tone: snap.live && snap.live.status !== 'ok' ? 'bad' : snap.live?.match === 'different' ? 'warn' : undefined, body: lf ? `
      <div class="kpi"><div class="kpi-value">${n0(snap.live.stored)}<small>events stored</small></div></div>
      <div class="kpi-row">
        <div class="kpi"><span class="eyebrow">Up</span><span class="kpi-value">${esc(dur(lf.uptimeS))}</span></div>
        <div class="kpi"><span class="eyebrow">5xx</span><span class="kpi-value">${n0(lf.errors)}</span></div>
        <div class="kpi"><span class="eyebrow">Answered in</span><span class="kpi-value">${n0(snap.live.ms)}<small>ms</small></span></div>
      </div>
      ${sparkline(hist.map((/** @type {any} */ p) => p.accepted), { label: 'Events accepted between polls' })}
      <p class="fine">Events accepted per ${Math.round((snap.livePollMs ?? 15000) / 1000)} s poll since this page's server started · last stored ${esc(ago(lf.lastStoredAt))}</p>` : `<p class="read">${snap.offline ? 'Offline: the usage server is not read.' : esc(snap.live?.detail ?? 'Not read yet.')}</p>` })}
    ${card({ span: 3, title: 'Data on this computer', body: `
      <div class="list">
        <div class="list-row"><span>Usage log</span><b class="num">${n0(ops?.log?.days)} days</b><span class="sub">pulled ${esc(ago(ops?.log?.pulledAt))} · last day ${esc(ops?.log?.last ?? '–')}</span></div>
        <div class="list-row"><span>Warehouse</span><b class="num">${n0(overviewRow?.quotes)} quotes</b><span class="sub">built ${esc(ago(overviewRow?.built_at))}${overviewRow?.dirty ? ' · from uncommitted code' : ''} · ${n0(overviewRow?.with_profile)} with a profile</span></div>
        <div class="list-row"><span>Bitrix deals</span><b class="num">${n0(overviewRow?.deals)}</b><span class="sub">${overviewRow?.bitrix_pulled_at ? `pulled ${esc(ago(overviewRow.bitrix_pulled_at))}` : 'not pulled into this warehouse'}</span></div>
        <div class="list-row"><span>Test runs left out</span><b class="num">${n0(overviewRow?.test_runs)}</b><span class="sub">${esc(snap.config.testList ? 'by the test-run list' : 'no test-run list: the maintainer\'s tests count as agents\' work')}</span></div>
      </div>` })}
    ${card({ span: 7, title: 'Findings', aside: `<span class="counts"><span class="pill bad">${counts.alert} need action</span><span class="pill warn">${counts.watch} worth a look</span></span>`, body: f.length ? findingsBody(f) : '<p class="empty">Nothing to say: every check is within its limits.</p>',
      read: 'Each sentence is built from the numbers on this page, with the counts it rests on. A group under 10 quotes never makes a finding. Alerts follow the daily review\'s thresholds (scripts/lib/daily.mjs ALERTS).' })}
    ${card({ span: 5, title: 'Quotes per week', aside: legend([['good', 'done somewhere'], ['bad', 'declined'], ['muted', 'other']]), body: lastWeeks.length ? `
      ${scaleNote(Math.max(0, ...lastWeeks.map((/** @type {any} */ r) => r.quotes ?? 0)), 'quotes in the busiest week')}
      ${stackedColumns(lastWeeks.map((/** @type {any} */ r) => ({ label: `Week of ${r.week}`, parts: [
        { name: 'done on a carrier', value: r.done_somewhere, tone: 'good' },
        { name: 'declined on a carrier', value: r.declined_somewhere, tone: 'bad' },
        { name: 'neither', value: Math.max(0, r.quotes - r.done_somewhere - r.declined_somewhere), tone: 'muted' },
      ] })), { height: 120 }).replace('class="chart"', 'class="chart tall"')}
      <div class="axis-labels"><span>${esc(lastWeeks[0]?.week ?? '')}</span><span>last ${lastWeeks.length} weeks, ${esc(snap.timeZone)}</span><span>${esc(lastWeeks.at(-1)?.week ?? '')}</span></div>` : '<p class="empty">No warehouse yet.</p>',
      read: 'From the warehouse: a quote both done on one carrier and declined on another counts in both, so a column can top its quotes by a little. Hover a column for its numbers.' })}
    ${analyticCard('funnel', funnelBody(), 12)}
  </div>`;
}

/** The findings, grouped by level, most urgent first. */
function findingsBody(/** @type {any[]} */ f) {
  const groups = /** @type {[string, string, string][]} */ ([['alert', 'Needs action', '!'], ['watch', 'Worth a look', '◆'], ['info', 'For the record', 'i']]);
  return `<div class="findings">${groups.map(([level, heading, ico]) => {
    const items = f.filter((x) => x.level === level);
    return items.length ? `<div class="finding-group" data-level="${level}"><p class="finding-head">${heading}<span class="num">${items.length}</span></p>${items.map((x) => `
      <div class="finding" data-level="${level}"><span class="ico" aria-hidden="true">${ico}</span><span>${esc(x.text)}</span><span class="area">${esc(x.area)}</span></div>`).join('')}</div>` : '';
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

function analytics() {
  if (!snap.analytics?.ok) return `<div class="grid">${card({ span: 12, title: 'No warehouse', tone: 'warn', body: `<p class="read">${esc(snap.analytics?.error ?? 'Not read yet.')}</p><p class="fine">Actions → Refresh everything pulls the log and Bitrix and builds it.</p>` })}</div>`;
  const prem = rowsOf('premiums');
  const premMax = Math.max(1, ...prem.map((/** @type {any} */ r) => r.p75 ?? 0));
  const qt = rowsOf('quoteTime');
  const qtMax = Math.max(1, ...qt.map((/** @type {any} */ r) => r.p75_min ?? 0));
  const h = rowsOf('headToHead')[0];
  const sales = rowsOf('sales')[0];
  const ver = [...rowsOf('versions')].reverse();
  return `<div class="grid">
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
    ${analyticCard('topCorrected', table(rowsOf('topCorrected'), [['carrier', 'Carrier', 'carrier'], ['label', 'Question'], ['rule_source', 'Rule'], ['corrected_quotes', 'Changed on', 'n'], ['autofilled_quotes', 'Autofilled on', 'n'],
      ['corrected_pct', 'Share', 'rate'], ['corrected_pct', '', (/** @type {number} */ v) => barTd(meter(v / 100, { tone: v >= 25 ? 'bad' : 'warn', title: pct(v) }))]], { nKey: 'autofilled_quotes' }), 7)}
    ${analyticCard('leftToAgent', table(rowsOf('leftToAgent'), [['carrier', 'Carrier', 'carrier'], ['label', 'Question'], ['quotes', 'Quotes', 'n'], ['agent_answered', 'By agent', 'n']], { nKey: 'quotes' }), 5)}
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
    ${analyticCard('sales', sales && sales.on_a_deal ? `
      <div class="kpi-row">
        <div class="kpi"><span class="eyebrow">On a deal</span><span class="kpi-value">${n0(sales.on_a_deal)}<small>of ${n0(sales.quotes)}</small></span></div>
        <div class="kpi"><span class="eyebrow">Sold after quote</span><span class="kpi-value">${n0(sales.sold_after_quote)}<small>all matched</small></span></div>
        <div class="kpi"><span class="eyebrow">Sold in 60 days</span><span class="kpi-value">${pct(sales.sold_60d_pct)}<small>${n0(sales.sold_60d)} of ${n0(sales.known_60d)} mature</small></span></div>
        <div class="kpi"><span class="eyebrow">Median days to sale</span><span class="kpi-value">${n0(sales.median_days_to_sale)}</span></div>
        <div class="kpi"><span class="eyebrow">Already clients</span><span class="kpi-value">${n0(sales.client_before)}</span></div>
      </div>` : '<p class="empty">No Bitrix deals in this warehouse. Actions → Pull Bitrix deals, then Rebuild warehouse.</p>', 6)}
    ${analyticCard('salesByCarrier', rowsOf('salesByCarrier').length ? table(rowsOf('salesByCarrier'), [['carrier', 'Carrier', 'carrier'], ['outcome', 'Outcome'], ['n', 'Quotes', 'n'], ['sold_after_quote', 'Sold after', 'n'], ['sold_pct', 'Sold %', 'rate'], ['median_days_to_sale', 'Median days', 'n']]) : '<p class="empty">Needs the Bitrix tables.</p>', 6)}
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
      <button class="${reach === 'remote' ? 'danger-ghost' : reach === 'local' ? 'tinted' : 'ghost'}" data-run="${esc(a.id)}" data-confirm="${esc(a.confirm ?? '')}" data-label="${esc(a.label)}" data-does="${esc(a.does)}" ${running ? 'disabled' : ''}>${a.confirm ? 'Run…' : 'Run'}</button></div>`).join('')}</div>` })).join('')}
    ${card({ span: 8, title: shown ? `${shown.label} · ${shown.status}` : 'Output', aside: running ? '<button class="ghost" data-stop="1">Stop</button>' : '', tone: shown?.status === 'failed' ? 'bad' : shown?.status === 'ok' ? 'good' : undefined, body: shown ? `<pre class="console" id="console">${consoleHtml(shown.tail)}</pre><p class="fine">Started ${esc(ago(shown.startedAt))}${shown.endedAt ? ` · ended ${esc(ago(shown.endedAt))}` : ''}${shown.code !== null ? ` · exit ${shown.code}` : ''} · step ${shown.step} of ${shown.steps}</p>` : '<p class="empty">Nothing run yet. One action runs at a time.</p>' })}
    ${card({ span: 4, title: 'Runs', body: runs.length ? `<div class="runs">${runs.map((/** @type {any} */ r) => `<button class="run" data-show="${esc(r.id)}"><span class="tag ${r.status === 'ok' ? 'good' : r.status === 'failed' ? 'bad' : r.status === 'running' ? 'warn' : ''}">${esc(r.status)}</span><span>${esc(r.label)}</span><span class="fine">${esc(ago(r.startedAt))}</span></button>`).join('')}</div>` : '<p class="empty">No runs since this server started.</p>' })}
  </div>`;
}

const consoleHtml = (/** @type {string[]} */ lines) => (lines ?? []).map((l) => (l.startsWith('$ ') ? `<span class="cmd">${esc(l)}</span>` : /\b(error|failed|refus)/i.test(l) ? `<span class="err">${esc(l)}</span>` : esc(l))).join('\n');

// ——— frame ———

function head() {
  const live = snap.live;
  const lf = snap.liveFacts;
  const ops = snap.ops;
  const parts = [];
  if (snap.offline) parts.push('<span><span class="dotmark"></span>offline</span>');
  else if (live) parts.push(`<span><span class="dotmark ${live.status === 'ok' ? (live.match === 'different' ? 'warn' : 'good live') : 'bad'}"></span>server ${esc(live.status === 'ok' ? (live.match === 'different' ? 'differs from this checkout' : 'up') : live.status)}${lf ? ` · ${n0(lf.errors)} 5xx` : ''}</span>`);
  if (ops) parts.push(`<span class="sep">last agent event ${esc(ago(ops.lastReceived))}</span>`);
  if (ops?.log) parts.push(`<span class="sep">log pulled ${esc(ago(ops.log.pulledAt))}</span>`);
  const built = rowsOf('overview')[0]?.built_at;
  parts.push(`<span class="sep">warehouse ${built ? `built ${esc(ago(built))}` : 'missing'}</span>`);
  $('#ctx').innerHTML = parts.join('');
  $('#tz').textContent = snap.timeZone;
  const running = (snap.runs ?? []).find((/** @type {any} */ r) => r.status === 'running');
  $('#rule').classList.toggle('busy', !!running);
  const f = snap.findings ?? [];
  const alerts = f.filter((/** @type {any} */ x) => x.level === 'alert').length;
  const note = (/** @type {string} */ id, /** @type {string} */ text, /** @type {string} */ state = '') => { $(`#note-${id}`).textContent = text; $(`#tab-${id}`).dataset.state = state; };
  note('overview', alerts ? `${alerts} need action` : `${f.length} findings`, alerts ? 'bad' : f.length ? 'warn' : 'good');
  note('analytics', snap.analytics?.ok ? `${n0(rowsOf('overview')[0]?.quotes)} quotes` : 'no warehouse', snap.analytics?.ok ? '' : 'warn');
  const week = (ops?.totals ?? []).find((/** @type {any} */ x) => x.window === '7d');
  note('usage', ops ? `${n0(week?.quotes)} quotes this week` : 'no log', ops ? '' : 'warn');
  note('server', snap.offline ? 'offline' : live?.status === 'ok' ? (live.match === 'different' ? 'differs: redeploy' : `up ${dur(lf.uptimeS)}`) : live?.status ?? '…', live?.status === 'ok' && live.match !== 'different' ? 'good' : snap.offline ? '' : 'bad');
  note('actions', running ? `${running.label}…` : 'idle', running ? 'warn' : '');
}

const VIEWS = /** @type {Record<string, () => string>} */ ({ overview, analytics, usage, server, actions });
function render() {
  if (!snap) return;
  head();
  if (!VIEWS[view]) view = 'overview';
  for (const tab of document.querySelectorAll('.step')) tab.setAttribute('aria-selected', String(/** @type {HTMLElement} */ (tab).dataset.view === view));
  const scroll = window.scrollY;
  const open = [...document.querySelectorAll('details.how[open]')].map((d) => d.closest('.card')?.querySelector('h2')?.textContent);
  $('#view').innerHTML = VIEWS[view]();
  for (const d of document.querySelectorAll('details.how')) if (open.includes(d.closest('.card')?.querySelector('h2')?.textContent)) d.setAttribute('open', '');
  window.scrollTo(0, scroll);
  const con = document.getElementById('console');
  if (con) con.scrollTop = con.scrollHeight;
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
  const el = /** @type {HTMLElement|null} */ ((/** @type {HTMLElement} */ (ev.target)).closest('[data-view],[data-run],[data-stop],[data-show],#refresh'));
  if (!el) return;
  if (el.dataset.view) { view = el.dataset.view; history.replaceState(null, '', `#${view}`); render(); $('#view').focus({ preventScroll: true }); return; }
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
  dlg.showModal();
  input.focus();
  return new Promise((resolve) => {
    dlg.onclose = () => resolve(dlg.returnValue === 'go' && input.value.trim() === word ? word : null);
  });
}

document.addEventListener('keydown', (ev) => {
  if (ev.target instanceof HTMLInputElement || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const keys = /** @type {Record<string, string>} */ ({ 1: 'overview', 2: 'analytics', 3: 'usage', 4: 'server', 5: 'actions' });
  if (keys[ev.key]) { view = keys[ev.key]; history.replaceState(null, '', `#${view}`); render(); }
});

const stream = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
stream.addEventListener('update', soon);
stream.addEventListener('run', (ev) => {
  const e = JSON.parse(/** @type {MessageEvent} */ (ev).data);
  const run = snap?.runs?.find((/** @type {any} */ r) => r.id === e.id);
  if (!run || e.done) return soon();
  if (e.line !== null) {
    run.tail.push(e.line);
    if (run.tail.length > 400) run.tail.shift();
    const con = document.getElementById('console');
    if (con && view === 'actions' && (shownRun ?? snap.runs[0]?.id) === e.id) {
      con.innerHTML = consoleHtml(run.tail);
      con.scrollTop = con.scrollHeight;
    }
  }
});
setInterval(() => { if (snap) head(); }, 30_000);
load();
