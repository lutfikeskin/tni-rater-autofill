// Small SVG charts for the control center's page (scripts/control-center/app.js): strings of SVG
// drawn from numbers, colored by class (app.css) so they follow the panel's tokens. Every mark has
// a <title>, so hovering shows its exact number. No library, no script in the SVG.

/** Escapes text for HTML and SVG. @param {unknown} s */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
const fmt = (/** @type {number} */ n) => (Number.isFinite(n) ? n.toLocaleString('en-US') : '–');
const r1 = (/** @type {number} */ n) => Math.round(n * 10) / 10;

/**
 * Columns, one per value (oldest first), with an optional highlighted last column.
 * @param {{label: string, value: number}[]} points
 * @param {{height?: number, tone?: string, unit?: string}} [opts]
 */
export function columns(points, { height = 64, tone = 'brand', unit = '' } = {}) {
  const max = Math.max(1, ...points.map((p) => p.value));
  const w = 100 / Math.max(1, points.length);
  const bars = points.map((p, i) => {
    const h = (p.value / max) * (height - 2);
    return `<rect class="c-${tone}${i === points.length - 1 ? ' c-now' : ''}" x="${r1(i * w + w * 0.12)}" y="${r1(height - h)}" width="${r1(w * 0.76)}" height="${r1(Math.max(h, p.value ? 1 : 0))}" rx="0.6"><title>${esc(p.label)}: ${fmt(p.value)}${unit}</title></rect>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 100 ${height}" preserveAspectRatio="none" role="img" aria-label="${esc(points.length)} columns, highest ${fmt(max)}${unit}"><line class="c-axis" x1="0" x2="100" y1="${height - 0.5}" y2="${height - 0.5}"/>${bars}</svg>`;
}

/**
 * Stacked columns: each row's parts on top of each other.
 * @param {{label: string, parts: {name: string, value: number, tone: string}[]}[]} rows
 * @param {{height?: number}} [opts]
 */
export function stackedColumns(rows, { height = 120 } = {}) {
  const max = Math.max(1, ...rows.map((r) => r.parts.reduce((s, p) => s + p.value, 0)));
  const w = 100 / Math.max(1, rows.length);
  const bars = rows.map((r, i) => {
    let y = height;
    const total = r.parts.reduce((s, p) => s + p.value, 0);
    return r.parts.map((p) => {
      const h = (p.value / max) * (height - 4);
      y -= h;
      return h > 0 ? `<rect class="c-${p.tone}" x="${r1(i * w + w * 0.14)}" y="${r1(y)}" width="${r1(w * 0.72)}" height="${r1(h)}"><title>${esc(r.label)} · ${esc(p.name)}: ${fmt(p.value)} of ${fmt(total)}</title></rect>` : '';
    }).join('');
  }).join('');
  return `<svg class="chart" viewBox="0 0 100 ${height}" preserveAspectRatio="none" role="img" aria-label="Stacked columns" data-kind="stack"><line class="c-axis" x1="0" x2="100" y1="${height - 0.5}" y2="${height - 0.5}"/>${bars}</svg>`;
}

/**
 * A horizontal bar split into parts (shares of its own total), for a list row.
 * @param {{name: string, value: number, tone: string}[]} parts
 */
export function splitBar(parts) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  let x = 0;
  const rects = parts.map((p) => {
    const w = (p.value / total) * 100;
    const out = w > 0 ? `<rect class="c-${p.tone}" x="${r1(x)}" y="0" width="${r1(w)}" height="10"><title>${esc(p.name)}: ${fmt(p.value)} (${r1((p.value / total) * 100)}%)</title></rect>` : '';
    x += w;
    return out;
  }).join('');
  return `<svg class="bar" data-kind="split" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label="${esc(parts.map((p) => `${p.name} ${p.value}`).join(', '))}">${rects}</svg>`;
}

/**
 * A share of a track (0..1), for a meter or an inline rate.
 * @param {number|null} share
 * @param {{tone?: string, title?: string}} [opts]
 */
export function meter(share, { tone = 'brand', title = '' } = {}) {
  const s = Math.max(0, Math.min(1, share ?? 0));
  return `<svg class="bar meter" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label="${esc(title || `${r1(s * 100)}%`)}"><rect class="c-track" x="0" y="0" width="100" height="10" rx="2"/><rect class="c-${tone}" x="0" y="0" width="${r1(s * 100)}" height="10" rx="2"><title>${esc(title || `${r1(s * 100)}%`)}</title></rect></svg>`;
}

/**
 * The middle half of a spread (p25 to p75) with its median, on a shared scale.
 * @param {{p25: number, median: number, p75: number}} r
 * @param {number} max  the scale's end
 * @param {{unit?: (n: number) => string, tone?: string}} [opts]
 */
export function range(r, max, { unit = fmt, tone = 'brand' } = {}) {
  const x = (/** @type {number} */ v) => r1((Math.max(0, v) / (max || 1)) * 100);
  return `<svg class="bar range" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label="median ${esc(unit(r.median))}, middle half ${esc(unit(r.p25))} to ${esc(unit(r.p75))}">`
    + `<rect class="c-track" x="0" y="4" width="100" height="2"/>`
    + `<rect class="c-${tone}-soft" x="${x(r.p25)}" y="1" width="${r1(Math.max(0.6, x(r.p75) - x(r.p25)))}" height="8" rx="1.5"><title>Middle half: ${esc(unit(r.p25))} – ${esc(unit(r.p75))}</title></rect>`
    + `<rect class="c-${tone}" x="${r1(Math.max(0, x(r.median) - 0.6))}" y="0" width="1.2" height="10"><title>Median: ${esc(unit(r.median))}</title></rect></svg>`;
}

/**
 * A line of values over time (oldest first), the last point marked.
 * @param {(number|null)[]} values
 * @param {{height?: number, tone?: string, label?: string}} [opts]
 */
export function sparkline(values, { height = 28, tone = 'brand', label = '' } = {}) {
  const pts = values.map((v, i) => ({ v, i })).filter((p) => p.v !== null && Number.isFinite(p.v));
  if (pts.length < 2) return `<svg class="chart spark" viewBox="0 0 100 ${height}" role="img" aria-label="Not enough readings yet"><line class="c-axis" x1="0" x2="100" y1="${height - 1}" y2="${height - 1}"/></svg>`;
  const max = Math.max(1, ...pts.map((p) => /** @type {number} */ (p.v)));
  const x = (/** @type {number} */ i) => r1((i / Math.max(1, values.length - 1)) * 100);
  const y = (/** @type {number} */ v) => r1(height - 2 - (v / max) * (height - 4));
  const d = pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.i)} ${y(/** @type {number} */ (p.v))}`).join(' ');
  const last = pts.at(-1);
  return `<svg class="chart spark" viewBox="0 0 100 ${height}" preserveAspectRatio="none" role="img" aria-label="${esc(label)}">`
    + `<path class="c-area-${tone}" d="${d} L${x(last.i)} ${height} L${x(pts[0].i)} ${height} Z"/>`
    + `<path class="c-line-${tone}" d="${d}" vector-effect="non-scaling-stroke"/></svg>`;
}

/**
 * Weekday by hour counts as a grid of cells, darker for more.
 * @param {number[][]} matrix  7 rows (Mon..Sun) of 24
 */
export function heatmap(matrix) {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const max = Math.max(1, ...matrix.flat());
  const cw = 100 / 24, ch = 10;
  const cells = matrix.map((row, d) => row.map((v, h) => {
    const level = v ? Math.ceil((v / max) * 5) : 0;
    return `<rect class="h${level}" x="${r1(h * cw + 0.25)}" y="${d * ch + 0.5}" width="${r1(cw - 0.5)}" height="${ch - 1}" rx="0.8"><title>${days[d]} ${String(h).padStart(2, '0')}:00 – ${fmt(v)} quote${v === 1 ? '' : 's'}</title></rect>`;
  }).join('')).join('');
  return `<svg class="chart heat" viewBox="0 0 100 70" preserveAspectRatio="none" role="img" aria-label="Quotes started by weekday and hour, busiest ${fmt(max)}">${cells}</svg>`;
}
