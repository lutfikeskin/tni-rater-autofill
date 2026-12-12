import { snap } from './snapshot.js';
import { money, pct } from './format.js';
import { esc } from './charts.js';

export const MIN_N = 10; // scripts/lib/control-center/analytics.mjs MIN_N: a rate on fewer is a hint
const CARRIERS = /** @type {Record<string, string>} */ ({
  geico: 'GEICO',
  progressive: 'Progressive',
  amwins: 'AmWINS',
  'geico-pa': 'GEICO PA',
  'progressive-pa': 'Progressive PA',
});
export const carrier = (/** @type {string} */ c) => CARRIERS[c] ?? c ?? '–';
export const n0 = (/** @type {unknown} */ n) =>
  typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('en-US') : '–';
/** A time in the control center's time zone: "Dec 8, 14:05". */
export function when(/** @type {string|null|undefined} */ iso, { year = false } = {}) {
  if (!iso) return '–';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '–';
  return d.toLocaleString('en-US', {
    timeZone: snap?.timeZone,
    month: 'short',
    day: 'numeric',
    ...(year ? { year: 'numeric' } : {}),
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
// ——— pieces ———

export const card = (
  /** @type {{title: string, body: string, span?: number, tone?: string, aside?: string, read?: string, sql?: string, flush?: boolean}} */ c,
) => `
  <section class="card span-${c.span ?? 6}${c.flush ? ' flush' : ''}"${c.tone ? ` data-tone="${c.tone}"` : ''}>
    <div class="card-head"><h2>${esc(c.title)}</h2>${c.aside ?? ''}</div>
    ${c.body}
    ${c.read || c.sql ? `<details class="how"><summary>How to read it${c.sql ? ' · SQL' : ''}</summary>${c.read ? `<p class="read">${esc(c.read)}</p>` : ''}${c.sql ? `<pre>${esc(c.sql.replace(/^ {4}/gm, ''))}</pre>` : ''}</details>` : ''}
  </section>`;

/** A table: columns [key, heading, kind] where kind is n (number), rate (a % greyed when thin), money, label, or a function. */
export function table(
  /** @type {any[]} */ rows,
  /** @type {[string, string, any?][]} */ cols,
  { nKey = 'n' } = {},
) {
  if (!rows?.length) return '<p class="empty">No rows yet.</p>';
  const head = cols
    .map(
      ([, h, k]) => `<th class="${['n', 'rate', 'money'].includes(k) ? 'n' : ''}">${esc(h)}</th>`,
    )
    .join('');
  const body = rows
    .map((r) => {
      const thin = typeof r[nKey] === 'number' && r[nKey] < MIN_N;
      return `<tr class="${thin ? 'thin' : ''}"${thin ? ` title="Fewer than ${MIN_N}: a hint, not a finding"` : ''}>${cols
        .map(([key, , kind]) => {
          const v = r[key];
          if (typeof kind === 'function') return kind(v, r);
          if (kind === 'n') return `<td class="n">${n0(v)}</td>`;
          if (kind === 'rate') return `<td class="n rate">${pct(v)}</td>`;
          if (kind === 'money') return `<td class="n">${money(v)}</td>`;
          if (kind === 'carrier') return `<td>${esc(carrier(v))}</td>`;
          return `<td class="label" title="${esc(v)}">${esc(v ?? '–')}</td>`;
        })
        .join('')}</tr>`;
    })
    .join('');
  return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}
export const barTd = (/** @type {string} */ svg) => `<td class="bar-cell">${svg}</td>`;
export const legend = (/** @type {[string, string][]} */ items) =>
  `<div class="legend">${items.map(([tone, name]) => `<span><i class="${tone}"></i>${esc(name)}</span>`).join('')}</div>`;
export const A = (/** @type {string} */ name) => snap?.analytics?.results?.[name];
export const rowsOf = (/** @type {string} */ name) => A(name)?.rows ?? [];
export function analyticCard(
  /** @type {string} */ name,
  /** @type {string} */ body,
  /** @type {number} */ span = 6,
  /** @type {string} */ aside = '',
) {
  const a = A(name);
  if (!a) return '';
  if (a.error)
    return card({
      title: a.title,
      span,
      tone: 'warn',
      body: `<p class="read">This query failed: ${esc(a.error)}</p>`,
      sql: undefined,
    });
  return card({
    title: a.title,
    span,
    body,
    aside,
    read: a.read,
    sql: snap.analytics.sqls?.[name],
  });
}

// ——— views ———
/** The largest value a chart is drawn to, shown beside it (the SVGs stretch, so text stays in HTML). */
export const scaleNote = (/** @type {number} */ max, /** @type {string} */ what) =>
  `<div class="chart-scale"><span>${n0(max)} ${esc(what)}</span></div>`;

export function noWarehouse() {
  return `<div class="grid">${card({ span: 12, title: 'No warehouse', tone: 'warn', body: `<p class="read">${esc(snap.analytics?.error ?? 'Not read yet.')}</p><p class="fine">Actions → Refresh everything pulls the log and Bitrix and builds it.</p>` })}</div>`;
}
