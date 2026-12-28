// The control center's terminal screen (npm run cc:tui, docs/control-center.md), drawn with
// vercel-labs/tui from the same snapshot as the web page (scripts/lib/control-center/center.mjs).
// This module only draws and reads keys; scripts/control-center-tui.mjs runs it. Every number on
// it is the snapshot's: the motion (numbers counting up to their value, the live dot) never shows
// a value the data doesn't hold.

import { createChart, createSpring, drawBox, drawMeter, drawSparkline, matchesShortcut, paint, split, text, truncate, wrap } from 'tui';
import { carrierName } from './findings.mjs';
import { MIN_N } from './analytics.mjs';

/** @typedef {import('tui').Frame} Frame */
/** @typedef {import('tui').Rect} Rect */

// The panel's brand on a dark ground: TNI blue lifted for contrast, the panel's success, amber,
// signal red and AI purple.
/** @type {Record<string, `#${string}`>} */
const C = {
  bg: '#0b1118', card: '#101924', raised: '#16222f', line: '#22344a', lineHot: '#2f6fd6',
  text: '#e6edf3', strong: '#ffffff', muted: '#8b9bab', faint: '#5a6b7c',
  brand: '#4ea1ff', brandDeep: '#005aa9', good: '#3fb950', warn: '#e3b341', bad: '#f85149', ai: '#a371f7', teal: '#2dd4bf',
};
/** @type {`#${string}`[]} */
const HEAT = ['#141f2b', '#15324f', '#1b4a78', '#2465a6', '#2f82d4', '#4ea1ff'];
export const VIEWS = /** @type {const} */ (['overview', 'analytics', 'usage', 'server', 'actions']);
const TITLES = { overview: 'Overview', analytics: 'Analytics', usage: 'Usage', server: 'Server & repo', actions: 'Actions' };

/** Inks for a frame's styles, made once per styles table. */
const inkCache = new WeakMap();
function inks(/** @type {Frame} */ frame) {
  let k = inkCache.get(frame.styles);
  if (k) return k;
  const s = (/** @type {import('tui').StyleInput} */ x) => frame.styles.style(x);
  const on = (/** @type {`#${string}`} */ bg) => ({
    text: s({ fg: C.text, bg }), strong: s({ fg: C.strong, bg, bold: true }), muted: s({ fg: C.muted, bg }), faint: s({ fg: C.faint, bg }),
    brand: s({ fg: C.brand, bg }), brandBold: s({ fg: C.brand, bg, bold: true }), good: s({ fg: C.good, bg }), warn: s({ fg: C.warn, bg }), bad: s({ fg: C.bad, bg }),
    ai: s({ fg: C.ai, bg }), teal: s({ fg: C.teal, bg }), goodBold: s({ fg: C.good, bg, bold: true }), warnBold: s({ fg: C.warn, bg, bold: true }), badBold: s({ fg: C.bad, bg, bold: true }),
  });
  k = {
    ...on(C.card), bgFill: s({ bg: C.bg }), cardFill: s({ bg: C.card }), line: s({ fg: C.line, bg: C.card }), lineHot: s({ fg: C.lineHot, bg: C.card }),
    title: s({ fg: C.strong, bg: C.card, bold: true }), onBg: on(C.bg), raised: on(C.raised), raisedFill: s({ bg: C.raised }),
    tabOn: s({ fg: C.strong, bg: C.brandDeep, bold: true }), tabOff: s({ fg: C.muted, bg: C.bg }), key: s({ fg: C.brand, bg: C.bg, bold: true }),
    track: s({ fg: C.line, bg: C.card }), heat: HEAT.map((h) => s({ fg: C.muted, bg: h })), selected: s({ fg: C.strong, bg: C.raised, bold: true }), selMuted: s({ fg: C.muted, bg: C.raised }),
    badBg: s({ fg: C.strong, bg: '#5c1a1a', bold: true }), warnBg: s({ fg: '#1a1200', bg: C.warn, bold: true }),
  };
  inkCache.set(frame.styles, k);
  return k;
}

const n0 = (/** @type {unknown} */ n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n).toLocaleString('en-US') : '–');
const pct = (/** @type {unknown} */ n) => (typeof n === 'number' && Number.isFinite(n) ? `${Math.round(n * 10) / 10}%` : '–');
const money = (/** @type {unknown} */ n) => (typeof n === 'number' && Number.isFinite(n) ? `$${Math.round(n).toLocaleString('en-US')}` : '–');
function ago(/** @type {string|null|undefined} */ iso, now = Date.now()) {
  if (!iso) return '–';
  const s = (now - Date.parse(iso)) / 1000;
  if (!Number.isFinite(s)) return '–';
  if (s < 90) return 'just now';
  if (s < 5400) return `${Math.round(s / 60)}m ago`;
  if (s < 172800) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
const dur = (/** @type {number} */ s) => (s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m`);
const pad = (/** @type {string} */ s, /** @type {number} */ w, right = false) => { const t = truncate(s, w); return right ? t.padStart(w) : t.padEnd(w); };

/** A card: its rounded border, title and background; returns the room inside. */
function card(/** @type {Frame} */ frame, /** @type {Rect} */ r, /** @type {string} */ title, /** @type {string} */ tone = '') {
  const k = inks(frame);
  paint(frame, r, k.cardFill);
  const style = tone === 'bad' ? frame.styles.style({ fg: C.bad, bg: C.card }) : tone === 'warn' ? frame.styles.style({ fg: C.warn, bg: C.card }) : tone === 'hot' ? k.lineHot : k.line;
  return drawBox(frame.cells, r, { border: 'rounded', style, title: title ? ` ${title} ` : undefined, titleStyle: k.title });
}

// Digits three pixels across and five down, a row each in three bits; drawn two pixel rows to a
// cell with half blocks, so a number stands three rows tall.
/** @type {Record<string, number[]>} */
const GLYPHS = { 0: [7, 5, 5, 5, 7], 1: [2, 6, 2, 2, 7], 2: [7, 1, 7, 4, 7], 3: [7, 1, 7, 1, 7], 4: [5, 5, 7, 1, 1], 5: [7, 4, 7, 1, 7], 6: [7, 4, 7, 5, 7], 7: [7, 1, 1, 2, 2], 8: [7, 5, 7, 5, 7], 9: [7, 5, 7, 1, 7] };
/** Writes a big number; returns its width in cells. */
export function bigNumber(/** @type {Frame} */ frame, /** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ value, /** @type {number} */ style, /** @type {Rect} */ clip) {
  let cx = x;
  for (const ch of value) {
    const g = GLYPHS[ch];
    if (!g) {
      if (ch === ',' || ch === '.') text(frame, cx, y + 2, ch === ',' ? '▖' : '▗', style, clip);
      else text(frame, cx, y + 1, ch, style, clip);
      cx += ch === ',' || ch === '.' ? 1 : 2;
      continue;
    }
    for (let row = 0; row < 3; row++) {
      let line = '';
      for (let col = 0; col < 3; col++) {
        const top = ((g[row * 2] ?? 0) >> (2 - col)) & 1;
        const bottom = ((g[row * 2 + 1] ?? 0) >> (2 - col)) & 1;
        line += top && bottom ? '█' : top ? '▀' : bottom ? '▄' : ' ';
      }
      text(frame, cx, y + row, line, style, clip);
    }
    cx += 4;
  }
  return cx - x - 1;
}

/** A bar filled to `share` in eighths of a cell. */
function hbar(/** @type {Frame} */ frame, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ width, /** @type {number} */ share, /** @type {number} */ style, /** @type {Rect} */ clip) {
  if (width <= 0) return;
  const k = inks(frame);
  const eighths = Math.round(Math.max(0, Math.min(1, share)) * width * 8);
  const full = Math.floor(eighths / 8);
  const part = eighths % 8;
  text(frame, x, y, '─'.repeat(width), k.track, clip);
  if (full) text(frame, x, y, '█'.repeat(full), style, clip);
  if (part && full < width) text(frame, x + full, y, ' ▏▎▍▌▋▊▉'[part], style, clip);
}

/** A bar split into parts, each in its own ink, proportional to their total. */
function splitBar(/** @type {Frame} */ frame, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ width, /** @type {{value: number, style: number}[]} */ parts, /** @type {Rect} */ clip) {
  const total = parts.reduce((s, p) => s + (p.value || 0), 0);
  if (!total || width <= 0) return;
  let at = 0, acc = 0;
  for (const p of parts) {
    acc += p.value || 0;
    const end = Math.round((acc / total) * width);
    if (end > at) text(frame, x + at, y, '█'.repeat(end - at), p.style, clip);
    at = end;
  }
}

/** m:ss, or h:mm:ss from an hour. */
const clock = (/** @type {number} */ ms) => {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

/**
 * Where a run is, as the web page's bar says it: the step running (or the last one run), and a
 * sentence. The scripts print only when a step is done, so the bar fills a step at a time.
 */
function runProgress(/** @type {any} */ r) {
  const steps = Math.max(1, r.steps ?? 1);
  const at = Math.max(1, Math.min(steps, r.step ?? 1));
  const name = r.stepNames?.[at - 1] ?? r.label;
  const of = steps > 1 ? `step ${at} of ${steps}: ` : '';
  const text = r.status === 'ok' ? (steps > 1 ? `All ${steps} steps done` : 'Done')
    : r.status === 'running' ? (steps > 1 ? `Step ${at} of ${steps}: ${name}` : `${name}…`)
      : `${r.status === 'failed' ? 'Failed' : 'Stopped'} at ${of}${name}`;
  return { steps, at, text };
}

/**
 * The screen's own state: what is shown and picked. The snapshot comes from `get()`.
 * @param {{get: () => any, run?: (id: string, confirm?: string) => void, stop?: () => void, refresh?: () => void, quit?: () => void, now?: () => number, motion?: boolean}} io
 *   motion: numbers count up to their value (off: they show it at once, as tests read them)
 */
export function createScreen(io) {
  const now = io.now ?? Date.now;
  const motion = io.motion ?? true;
  const state = { view: /** @type {typeof VIEWS[number]} */ ('overview'), analytic: 0, action: 0, confirm: /** @type {{id: string, word: string, typed: string}|null} */ (null), message: '' };
  const springs = new Map();
  /** A number that counts up to its value when it first shows or changes. */
  const spring = (/** @type {string} */ key, /** @type {number} */ target, /** @type {Frame} */ frame) => {
    let s = springs.get(key);
    if (!s) { s = createSpring(0, { stiffness: 120, damping: 24 }); springs.set(key, s); }
    if (s.target !== target) s.to(target);
    const v = s.update(frame);
    // Close enough to read as the value: show the value itself, never a number a step short of it.
    return Math.abs(target - v) <= Math.max(0.5, Math.abs(target) * 0.002) ? target : v;
  };
  const charts = { daily: createChart(), weekly: createChart(), versions: createChart() };
  const analyticNames = () => Object.keys(io.get()?.analytics?.results ?? {}).filter((n) => n !== 'overview');

  // ——— the frame ———
  function header(/** @type {Frame} */ frame, /** @type {Rect} */ r, /** @type {any} */ s) {
    const k = inks(frame);
    paint(frame, r, k.bgFill);
    let x = r.x + 1;
    x = text(frame, x, r.y, '◆ TNI', k.onBg.brandBold) + 1;
    if (r.columns >= 112) x = text(frame, x, r.y, 'CONTROL CENTER', k.onBg.strong) + 3;
    VIEWS.forEach((v, i) => {
      const label = ` ${i + 1} ${TITLES[v]} `;
      x = text(frame, x, r.y, label, state.view === v ? k.tabOn : k.tabOff) + 1;
    });
    // Right: the live dot (it breathes once a second while the server answers), the server, the clock.
    const live = s?.live;
    const ok = live?.status === 'ok' && live.match !== 'different';
    const breathe = Math.floor(now() / 1000) % 2 === 0;
    const clock = new Intl.DateTimeFormat('en-US', { timeZone: s?.timeZone ?? 'UTC', hour: '2-digit', minute: '2-digit', hour12: false }).format(now());
    const status = s?.offline ? 'offline' : !live ? 'reading…' : ok ? `server up ${dur(s.liveFacts?.uptimeS ?? 0)}` : live.status === 'ok' ? 'server differs: redeploy' : `server ${live.status}`;
    const space = r.x + r.columns - x - 3;
    const zone = (s?.timeZone ?? '').split('/').pop()?.replaceAll('_', ' ');
    const right = [`${status}  ${clock} ${zone}`, `${status}  ${clock}`, status]
      .find((label) => label.length <= space) ?? (ok ? 'up' : live?.status === 'ok' ? 'differs' : 'check server');
    const rx = r.x + r.columns - right.length - 3;
    text(frame, rx, r.y, breathe || !ok ? '●' : '○', ok ? k.onBg.good : s?.offline ? k.onBg.muted : k.onBg.bad);
    text(frame, rx + 2, r.y, right, k.onBg.muted);
  }

  function footer(/** @type {Frame} */ frame, /** @type {Rect} */ r, /** @type {any} */ s) {
    const k = inks(frame);
    paint(frame, r, k.bgFill);
    if (state.confirm) {
      const msg = ` Type “${state.confirm.word}” and Enter to run it, Esc to cancel: ${state.confirm.typed}▏`;
      text(frame, r.x, r.y, pad(msg, r.columns), k.warnBg);
      return;
    }
    const keys = state.view === 'analytics' ? [['↑↓', 'pick'], ['1-5', 'views'], ['r', 'refresh'], ['q', 'quit']]
      : state.view === 'actions' ? [['↑↓', 'pick'], ['enter', 'run'], ['s', 'stop'], ['1-5', 'views'], ['q', 'quit']]
        : [['1-5', 'views'], ['tab', 'next'], ['r', 'refresh'], ['q', 'quit']];
    let x = r.x + 1;
    for (const [key, what] of keys) { x = text(frame, x, r.y, key, k.key) + 1; x = text(frame, x, r.y, what, k.onBg.muted) + 2; }
    const run = (s?.runs ?? []).find((/** @type {any} */ x) => x.status === 'running');
    const note = state.message || (run ? `running: ${run.label}${run.steps > 1 ? ` ${runProgress(run).at}/${run.steps}` : ''} · ${clock(now() - Date.parse(run.startedAt))}` : s?.ops?.log ? `log pulled ${ago(s.ops.log.pulledAt, now())} · warehouse built ${ago(s.analytics?.results?.overview?.rows?.[0]?.built_at, now())}` : '');
    text(frame, Math.max(x + 2, r.x + r.columns - note.length - 1), r.y, truncate(note, Math.max(0, r.columns - x - 3)), run ? k.onBg.warn : k.onBg.faint);
  }

  // ——— overview ———
  function overview(/** @type {Frame} */ frame, /** @type {Rect} */ r, /** @type {any} */ s) {
    const k = inks(frame);
    const t = Object.fromEntries((s.ops?.totals ?? []).map((/** @type {any} */ x) => [x.window, x]));
    const [top, mid] = split(r, 'rows', [7, -1], 1);
    const cards = split(top, 'columns', [-1, -1, -1, -1], 1);
    const kpis = [
      { title: 'Quotes · 24h', value: t['24h']?.quotes, sub: `7d ${n0(t['7d']?.quotes)} · 30d ${n0(t['30d']?.quotes)}`, ink: k.brandBold },
      { title: 'Answers filled · 7d', value: t['7d']?.answersFilled, sub: `${n0(t['7d']?.corrected)} changed by agents (${t['7d']?.answersFilled ? pct((100 * t['7d'].corrected) / t['7d'].answersFilled) : '–'})`, ink: k.goodBold },
      { title: 'Events stored', value: s.live?.stored, sub: s.liveFacts ? `${n0(s.liveFacts.errors)} 5xx · last ${ago(s.liveFacts.lastStoredAt, now())}` : s.offline ? 'offline' : 'reading…', ink: k.strong },
      { title: 'Quotes in warehouse', value: s.analytics?.results?.overview?.rows?.[0]?.quotes, sub: `${n0(s.analytics?.results?.overview?.rows?.[0]?.with_profile)} with a profile · tests out`, ink: k.ai },
    ];
    kpis.forEach((c, i) => {
      const rect = cards[i];
      if (!rect) return;
      const inner = card(frame, rect, c.title);
      const shown = typeof c.value === 'number' ? (motion ? spring(`kpi${i}`, c.value, frame) : c.value) : null;
      bigNumber(frame, inner.x + 1, inner.y, shown === null ? '-' : Math.round(shown).toLocaleString('en-US'), c.ink, inner);
      text(frame, inner.x + 1, inner.y + 3, truncate(c.sub, inner.columns - 2), k.muted, inner);
    });

    const [left, right] = split(mid, 'columns', [-3, -2], 1);
    const [chartR, findR] = split(left, 'rows', [11, -1], 1);
    const ci = card(frame, chartR, 'Quotes per day · 30 days (UTC, received)');
    const daily = (s.ops?.daily ?? []).map((/** @type {any} */ d) => d.quotes);
    if (daily.length && ci.rows > 2) {
      charts.daily.draw(frame, { ...ci, rows: ci.rows - 1 }, { series: [{ values: daily, style: { fg: C.brand, bg: C.card } }], min: 0, format: (v) => String(Math.round(v)) });
      const first = s.ops.daily[0]?.day ?? '';
      const last = s.ops.daily.at(-1)?.day ?? '';
      text(frame, ci.x, ci.y + ci.rows - 1, first, k.faint, ci);
      text(frame, ci.x + ci.columns - last.length, ci.y + ci.rows - 1, last, k.faint, ci);
    }

    const fi = card(frame, findR, `Findings · ${(s.findings ?? []).length}`, (s.findings ?? []).some((/** @type {any} */ f) => f.level === 'alert') ? 'bad' : '');
    let y = fi.y;
    for (const f of s.findings ?? []) {
      const lines = wrap(f.text, Math.max(10, fi.columns - 4));
      if (y + lines.length > fi.y + fi.rows) break;
      const ink = f.level === 'alert' ? k.badBold : f.level === 'watch' ? k.warnBold : k.brandBold;
      text(frame, fi.x, y, f.level === 'alert' ? ' ! ' : f.level === 'watch' ? ' ◆ ' : ' i ', ink, fi);
      lines.forEach((l, i) => text(frame, fi.x + 3, y + i, l, f.level === 'info' ? k.muted : k.text, fi));
      y += lines.length;
    }
    if (!(s.findings ?? []).length) text(frame, fi.x + 1, fi.y, 'Nothing to say: every check is within its limits.', k.muted, fi);

    const [funnelR, liveR] = split(right, 'rows', [-1, 9], 1);
    const fu = card(frame, funnelR, 'How quotes end, per carrier');
    const rows = s.analytics?.results?.funnel?.rows ?? [];
    let fy = fu.y;
    text(frame, fu.x + 1, fy, '█ done', k.good, fu); text(frame, fu.x + 9, fy, '█ declined', k.bad, fu); text(frame, fu.x + 21, fy, '█ stopped', k.faint, fu);
    fy += 2;
    for (const row of rows) {
      if (fy + 1 >= fu.y + fu.rows) break;
      text(frame, fu.x + 1, fy, pad(carrierName(row.carrier), 18), k.strong, fu);
      text(frame, fu.x + fu.columns - 22, fy, `${pad(n0(row.n), 5, true)}  done ${pad(pct(row.done_pct), 6, true)}`, row.n < MIN_N ? k.faint : k.muted, fu);
      splitBar(frame, fu.x + 1, fy + 1, fu.columns - 2, [{ value: row.done, style: k.good }, { value: row.declined, style: k.bad }, { value: row.stopped, style: k.faint }], fu);
      fy += 3;
    }

    const li = card(frame, liveR, 'Usage server · events accepted per poll');
    const accepted = (s.liveHistory ?? []).map((/** @type {any} */ p) => p.accepted ?? 0);
    if (s.liveFacts) {
      drawSparkline(frame, { x: li.x + 1, y: li.y, columns: li.columns - 2, rows: Math.max(1, li.rows - 2) }, accepted, { style: { fg: C.teal, bg: C.card } });
      text(frame, li.x + 1, li.y + li.rows - 1, truncate(`${accepted.length} polls · answered in ${n0(s.live.ms)} ms · disk ${n0(s.liveFacts.freeMB)} MB free · ${s.live.match === 'same' ? 'runs this checkout' : 'differs from this checkout'}`, li.columns - 2), k.muted, li);
    } else text(frame, li.x + 1, li.y, s.offline ? 'Offline: the usage server is not read.' : (s.live?.detail ?? 'Reading…'), k.muted, li);
  }

  // ——— analytics ———
  /** How each analytic draws as a table: [key, heading, width, kind]; kind: n, pct, money, carrier, text, bar:<key>. */
  const SPECS = /** @type {Record<string, [string, string, number, string][]>} */ ({
    funnel: [['carrier', 'Carrier', 16, 'carrier'], ['n', 'Worked', 7, 'n'], ['done_pct', 'Done', 7, 'pct'], ['declined_pct', 'Decl.', 7, 'pct'], ['done_pct', '', 0, 'bar:done_pct'], ['logins_mid_quote', 'Logins', 7, 'n']],
    weekly: [['week', 'Week', 11, 'text'], ['quotes', 'Quotes', 7, 'n'], ['done_somewhere', 'Done', 6, 'n'], ['declined_somewhere', 'Decl.', 6, 'n'], ['quotes', '', 0, 'bar:quotes'], ['agents', 'Agents', 7, 'n']],
    autofill: [['carrier', 'Carrier', 16, 'carrier'], ['n', 'Answers', 8, 'n'], ['autofill_pct', 'Autofill', 9, 'pct'], ['autofill_pct', '', 0, 'bar:autofill_pct'], ['corrected', 'Changed', 8, 'n'], ['corrected_pct', 'Chg %', 7, 'pct']],
    ruleSources: [['rule_source', 'Rule', 14, 'text'], ['n', 'Autofilled', 11, 'n'], ['corrected', 'Changed', 8, 'n'], ['corrected_pct', 'Chg %', 7, 'pct'], ['corrected_pct', '', 0, 'bar:corrected_pct'], ['quotes', 'Quotes', 7, 'n']],
    topCorrected: [['carrier', 'Carrier', 11, 'carrier'], ['label', 'Question', 0, 'text'], ['earlier_pct', 'Earlier', 7, 'pct'], ['now_pct', 'Now', 7, 'pct'], ['now_autofilled', 'Now n', 5, 'n'], ['status', 'Status', 12, 'status']],
    leftToAgent: [['carrier', 'Carrier', 11, 'carrier'], ['label', 'Question', 0, 'text'], ['earlier_left', 'Earlier', 7, 'n'], ['now_left', 'Now', 5, 'n'], ['now_autofilled', 'Auto', 5, 'n'], ['status', 'Status', 12, 'status']],
    premiums: [['carrier', 'Carrier', 14, 'carrier'], ['n', 'Quotes', 7, 'n'], ['p25', 'P25', 10, 'money'], ['median', 'Median', 10, 'money'], ['p75', 'P75', 10, 'money'], ['median_per_unit', 'Per unit', 10, 'money']],
    headToHead: [['n', 'Both priced', 12, 'n'], ['geico_lower', 'GEICO lower', 12, 'n'], ['progressive_lower', 'Prog. lower', 12, 'n'], ['median_gap_ratio', 'Gap ×', 7, 'text'], ['median_gap_dollars', 'Gap $', 9, 'money']],
    quoteTime: [['carrier', 'Carrier', 16, 'carrier'], ['n', 'Done', 6, 'n'], ['p25_min', 'P25 min', 8, 'text'], ['median_min', 'Median', 8, 'text'], ['p75_min', 'P75 min', 8, 'text'], ['median_min', '', 0, 'bar:median_min']],
    states: [['state', 'State', 8, 'text'], ['n', 'Quotes', 7, 'n'], ['done_pct', 'Done', 7, 'pct'], ['declined_pct', 'Decl.', 7, 'pct'], ['declined_pct', '', 0, 'bar:declined_pct']],
    classes: [['business_class', 'Class', 0, 'text'], ['n', 'Quotes', 7, 'n'], ['done_pct', 'Done', 7, 'pct'], ['declined_pct', 'Decl.', 7, 'pct'], ['median_best_premium', 'Best $', 9, 'money']],
    fleet: [['units', 'Units', 10, 'text'], ['n', 'Quotes', 7, 'n'], ['done_pct', 'Done', 7, 'pct'], ['declined_pct', 'Decl.', 7, 'pct'], ['median_best_premium', 'Best $', 10, 'money'], ['median_per_unit', 'Per unit', 10, 'money']],
    authority: [['authority', 'Authority', 18, 'text'], ['n', 'Quotes', 7, 'n'], ['done_pct', 'Done', 7, 'pct'], ['declined_pct', 'Decl.', 7, 'pct'], ['n_geico', 'GEICO', 6, 'n'], ['geico_declined_pct', 'G decl.', 8, 'pct']],
    agents: [['agent', 'Agent', 14, 'text'], ['n', 'Quotes', 7, 'n'], ['done_pct', 'Done', 7, 'pct'], ['corrected_pct', 'Chg %', 7, 'pct'], ['n_on_deal', 'Deal', 6, 'n'], ['sold_after_quote', 'Sold', 6, 'n'], ['done_pct', '', 0, 'bar:done_pct']],
    versions: [['version', 'Build', 9, 'text'], ['channel', 'Channel', 9, 'text'], ['n', 'Quotes', 7, 'n'], ['autofilled', 'Autofilled', 11, 'n'], ['corrected_pct', 'Chg %', 7, 'pct'], ['first_day', 'First', 11, 'text']],
    sales: [['quotes', 'Quotes', 7, 'n'], ['on_a_deal', 'On deal', 8, 'n'], ['sold_after_quote', 'Sold after', 11, 'n'], ['known_60d', 'Known', 7, 'n'], ['sold_60d_pct', '60d %', 7, 'pct'], ['median_days_to_sale', 'Days', 6, 'n']],
    salesByCarrier: [['carrier', 'Carrier', 14, 'carrier'], ['outcome', 'Outcome', 9, 'text'], ['n', 'Quotes', 7, 'n'], ['sold_pct', 'Sold %', 7, 'pct'], ['median_days_to_sale', 'Days', 6, 'n']],
    salesWeekly: [['week', 'Week', 11, 'text'], ['new_clients', 'New clients', 12, 'n'], ['sold', 'Sold', 6, 'n'], ['sold', '', 0, 'bar:sold'], ['existing_clients', 'Existing', 9, 'n']],
    bitrixSold: [['week', 'Week', 11, 'text'], ['sold', 'Sold', 6, 'n'], ['quoted_by_tool', 'Quoted by tool', 15, 'n'], ['quoted_by_tool', '', 0, 'bar:quoted_by_tool']],
    salesStages: [['stage_name', 'Stage', 0, 'text'], ['kind', 'Kind', 9, 'text'], ['deals', 'Deals', 7, 'n'], ['sold_after_quote', 'Sold after', 11, 'n']],
    salesAgents: [['agent', 'Agent', 14, 'text'], ['n', 'Deals', 7, 'n'], ['sold', 'Sold', 6, 'n'], ['known_60d', 'Known', 7, 'n'], ['sold_60d_pct', '60d %', 7, 'pct'], ['median_days_to_sale', 'Days', 6, 'n']],
    salesRecent: [['deal_id', 'Deal', 8, 'text'], ['sold_at', 'Sold', 11, 'text'], ['agents', 'Agents', 10, 'text'], ['carriers', 'Carriers', 0, 'text'], ['days_from_first_quote', 'Days', 6, 'n']],
    salesOpen: [['deal_id', 'Deal', 8, 'text'], ['stage_name', 'Stage', 0, 'text'], ['agents', 'Agents', 10, 'text'], ['days_since_quote', 'Days', 6, 'n'], ['best_premium', 'Best $', 10, 'money']],
  });
  const fmtCell = (/** @type {unknown} */ v, /** @type {string} */ kind) => (kind === 'n' ? n0(v) : kind === 'pct' ? pct(v) : kind === 'money' ? money(v) : kind === 'carrier' ? carrierName(/** @type {string} */ (v)) : v === null || v === undefined ? '–' : String(v));

  function table(/** @type {Frame} */ frame, /** @type {Rect} */ r, /** @type {any[]} */ rows, /** @type {[string, string, number, string][]} */ spec, nKey = 'n') {
    const k = inks(frame);
    const fixed = spec.reduce((s, [, , w]) => s + (w ? w + 1 : 0), 0);
    const flex = spec.filter(([, , w]) => !w).length;
    const flexW = flex ? Math.max(8, Math.floor((r.columns - fixed - 1) / flex)) : 0;
    const widths = spec.map(([, , w]) => w || flexW);
    let x = r.x;
    spec.forEach(([, h, , kind], i) => { text(frame, x, r.y, pad(h, widths[i], ['n', 'pct', 'money'].includes(kind)), k.faint, r); x += widths[i] + 1; });
    const maxes = Object.fromEntries(spec.filter(([, , , kind]) => kind.startsWith('bar:')).map(([, , , kind]) => { const key = kind.slice(4); return [key, Math.max(...rows.map((row) => Number(row[key]) || 0), 1)]; }));
    rows.slice(0, Math.max(0, r.rows - 1)).forEach((row, ri) => {
      const thin = typeof row[nKey] === 'number' && row[nKey] < MIN_N;
      let cx = r.x;
      spec.forEach(([key, , , kind], i) => {
        const w = widths[i];
        if (kind.startsWith('bar:')) {
          const bk = kind.slice(4);
          hbar(frame, cx, r.y + 1 + ri, w, (Number(row[bk]) || 0) / (bk.endsWith('pct') && maxes[bk] <= 100 && bk !== 'declined_pct' && bk !== 'corrected_pct' ? 100 : maxes[bk]), bk === 'declined_pct' ? k.bad : bk === 'corrected_pct' ? k.warn : k.brand, r);
        } else if (kind === 'status') {
          const s = String(row[key] ?? '');
          const ink = s === 'fixed' || s === 'improved' ? k.goodBold : s === 'worse' ? k.badBold : s === 'active' || s === 'partial' ? k.warn : s === '0 so far' ? k.brand : k.faint;
          text(frame, cx, r.y + 1 + ri, pad(s || '–', w), ink, r);
        } else {
          const right = ['n', 'pct', 'money'].includes(kind);
          const cellThin = key === 'earlier_pct' ? typeof row.earlier_autofilled === 'number' && row.earlier_autofilled < MIN_N : thin;
          text(frame, cx, r.y + 1 + ri, pad(fmtCell(row[key], kind), w, right), cellThin && kind === 'pct' ? k.faint : i === 0 ? k.strong : k.text, r);
        }
        cx += w + 1;
      });
    });
    if (!rows.length) text(frame, r.x, r.y + 1, 'No rows yet.', k.muted, r);
  }

  function analytics(/** @type {Frame} */ frame, /** @type {Rect} */ r, /** @type {any} */ s) {
    const k = inks(frame);
    if (!s.analytics?.ok) { const i = card(frame, r, 'No warehouse', 'warn'); text(frame, i.x + 1, i.y, s.analytics?.error ?? 'Reading…', k.text, i); return; }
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
      text(frame, li.x + 1, li.y + i, label, on ? k.selected : a.error ? k.bad : a.sales && !(a.rows?.length && (a.rows[0].on_a_deal ?? 1)) ? k.faint : k.text, li);
    });
    const name = names[state.analytic];
    const a = s.analytics.results[name];
    const di = card(frame, detailR, a.title, 'hot');
    const read = wrap(a.read, di.columns - 2);
    read.slice(0, 4).forEach((l, i) => text(frame, di.x + 1, di.y + i, l, k.muted, di));
    const body = { x: di.x + 1, y: di.y + Math.min(read.length, 4) + 1, columns: di.columns - 2, rows: di.rows - Math.min(read.length, 4) - 2 };
    if (a.error) { text(frame, body.x, body.y, `This query failed: ${a.error}`, k.bad, body); return; }
    let tableR = body;
    let tableRows = a.rows;
    // A chart above the table where the numbers are a series.
    if (name === 'weekly' && a.rows.length > 2 && body.rows > 14) {
      const [chartR, rest] = split(body, 'rows', [8, -1], 1);
      charts.weekly.draw(frame, chartR, { series: [
        { values: a.rows.map((/** @type {any} */ w) => w.quotes), style: { fg: C.brand, bg: C.card } },
        { values: a.rows.map((/** @type {any} */ w) => w.done_somewhere), style: { fg: C.good, bg: C.card } },
      ], min: 0, format: (v) => String(Math.round(v)) });
      tableR = rest;
      tableRows = [...a.rows].reverse();
    } else if (name === 'versions' && a.rows.filter((/** @type {any} */ v) => v.n >= MIN_N).length > 2 && body.rows > 14) {
      const [chartR, rest] = split(body, 'rows', [6, -1], 1);
      charts.versions.draw(frame, chartR, { series: [{ values: [...a.rows].filter((/** @type {any} */ v) => v.n >= MIN_N).reverse().map((/** @type {any} */ v) => v.corrected_pct), style: { fg: C.warn, bg: C.card } }], min: 0, format: (v) => `${Math.round(v * 10) / 10}%` });
      tableR = rest;
    } else if (name === 'headToHead' && a.rows[0]?.n) {
      const h = a.rows[0];
      text(frame, body.x, body.y, `GEICO lower ${h.geico_lower}`, k.brandBold, body);
      text(frame, body.x + body.columns - `Progressive lower ${h.progressive_lower}`.length, body.y, `Progressive lower ${h.progressive_lower}`, k.teal, body);
      splitBar(frame, body.x, body.y + 1, body.columns, [{ value: h.geico_lower, style: k.brand }, { value: h.tied, style: k.faint }, { value: h.progressive_lower, style: k.teal }], body);
      if (h.n < MIN_N) text(frame, body.x, body.y + 2, `Fewer than ${MIN_N} quotes: a hint, not a finding.`, k.faint, body);
      tableR = { ...body, y: body.y + 4, rows: body.rows - 4 };
    }
    const nKey = { topCorrected: 'now_autofilled', leftToAgent: 'quotes', weekly: 'quotes', sales: 'known_60d', salesStages: 'deals' }[name] ?? 'n';
    table(frame, tableR, tableRows, SPECS[name] ?? Object.keys(a.rows[0] ?? {}).slice(0, 6).map((key) => [key, key, 12, 'text']), nKey);
  }

  // ——— usage ———
  function usage(/** @type {Frame} */ frame, /** @type {Rect} */ r, /** @type {any} */ s) {
    const k = inks(frame);
    const ops = s.ops;
    if (!ops) { const i = card(frame, r, 'No usage log', 'warn'); text(frame, i.x + 1, i.y, 'Pull it: 5 Actions → Pull usage log.', k.text, i); return; }
    const [top, bottom] = split(r, 'rows', [12, -1], 1);
    const [heatR, totR] = split(top, 'columns', [58, -1], 1);
    const hi = card(frame, heatR, `When quotes start · ${ops.heat?.timeZone ?? ''} · 30 days`);
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const m = ops.heat?.byWeekdayHour ?? [];
    const max = Math.max(1, ...m.flat());
    m.forEach((row, d) => {
      if (d >= hi.rows - 1) return;
      text(frame, hi.x + 1, hi.y + d, days[d], k.muted, hi);
      row.forEach((/** @type {number} */ v, h) => {
        const level = v ? Math.ceil((v / max) * 5) : 0;
        text(frame, hi.x + 5 + h * 2, hi.y + d, '  ', k.heat[level], hi);
      });
    });
    text(frame, hi.x + 5, hi.y + 7, '00    03    06    09    12    15    18    21', k.faint, hi);
    const levels = HEAT.length;
    let lx = text(frame, hi.x + 1, hi.y + 8, `busiest hour ${max} quotes ·  less `, k.faint, hi);
    for (let i = 0; i < levels; i++) lx = text(frame, lx, hi.y + 8, '  ', k.heat[i], hi);
    text(frame, lx, hi.y + 8, ' more', k.faint, hi);

    const ti = card(frame, totR, 'Windows (test runs left out)');
    table(frame, ti, ops.totals.map((/** @type {any} */ t) => ({ ...t, n: 99 })), [['window', 'Window', 7, 'text'], ['quotes', 'Quotes', 7, 'n'], ['pagesFilled', 'Pages', 7, 'n'], ['answersFilled', 'Answers', 8, 'n'], ['corrected', 'Changed', 8, 'n'], ['unfamiliar', 'Unfam.', 7, 'n'], ['problems', 'Reports', 8, 'n'], ['testRuns', 'Tests', 6, 'n']]);
    text(frame, ti.x, ti.y + 5, truncate(`last agent event ${ago(ops.lastReceived, now())} · ${n0(ops.log?.events31d)} events in 31 days · ${ops.log?.days ?? 0} day files`, ti.columns), k.muted, ti);

    const [fillR, listR] = split(bottom, 'columns', [-1, -1], 1);
    const fi = card(frame, fillR, 'Fill results · 7 days · failed per 100 filled');
    const maxRate = Math.max(3, ...(ops.fills ?? []).map((/** @type {any} */ f) => f.failedPer100 ?? 0));
    (ops.fills ?? []).forEach((/** @type {any} */ f, i) => {
      const y = fi.y + i * 2;
      if (y + 1 >= fi.y + fi.rows) return;
      text(frame, fi.x + 1, y, pad(carrierName(f.carrier), 20), k.strong, fi);
      text(frame, fi.x + 22, y, `${pad(n0(f.filled), 6, true)} filled  ${pad(n0(f.failed), 4, true)} failed  ${pad(n0(f.unknown), 4, true)} unfamiliar  ${f.pageChanged ? `${f.pageChanged} page changed` : ''}`, k.muted, fi);
      hbar(frame, fi.x + 1, y + 1, fi.columns - 12, (f.failedPer100 ?? 0) / maxRate, (f.failedPer100 ?? 0) >= 3 ? k.bad : k.warn, fi);
      text(frame, fi.x + fi.columns - 10, y + 1, pad(`${f.failedPer100 ?? '–'}/100`, 9, true), (f.failedPer100 ?? 0) >= 3 ? k.badBold : k.text, fi);
    });

    const ai = card(frame, listR, 'Latest activity');
    (ops.activity ?? []).slice(0, ai.rows).forEach((/** @type {any} */ a, i) => {
      const tag = a.kind === 'error' ? k.badBold : a.kind === 'problem' ? k.warnBold : a.kind === 'quote' ? k.brandBold : k.faint;
      text(frame, ai.x + 1, ai.y + i, pad(a.kind, 7), tag, ai);
      text(frame, ai.x + 9, ai.y + i, truncate(`${a.what}  ${[a.agent, a.carrier ? carrierName(a.carrier) : null, a.page].filter(Boolean).join(' · ')}`, ai.columns - 20), k.text, ai);
      text(frame, ai.x + ai.columns - 9, ai.y + i, pad(ago(a.t, now()), 8, true), k.faint, ai);
    });
  }

  // ——— server ———
  function server(/** @type {Frame} */ frame, /** @type {Rect} */ r, /** @type {any} */ s) {
    const k = inks(frame);
    const lf = s.liveFacts;
    const [left, right] = split(r, 'columns', [-1, -1], 1);
    const [healthR, routesR] = split(left, 'rows', [14, -1], 1);
    const hi = card(frame, healthR, 'Usage server', s.live && s.live.status !== 'ok' ? 'bad' : '');
    if (lf) {
      const rows = [
        ['Status', s.live.status, s.live.status === 'ok' ? k.goodBold : k.badBold],
        ['Deployed', s.live.match === 'same' ? 'this checkout' : s.live.match === 'different' ? 'differs: redeploy' : 'unknown', s.live.match === 'same' ? k.good : k.warnBold],
        ['Up', `${dur(lf.uptimeS)} (since ${String(lf.startedAt).slice(0, 16).replace('T', ' ')} UTC)`, k.text],
        ['Requests', `${n0(lf.requests)} · ${n0(lf.errors)} 5xx · ${n0(lf.exceptions)} exceptions`, lf.errors ? k.badBold : k.text],
        ['Events', `${n0(lf.accepted)} accepted · ${n0(lf.duplicates)} dup · ${n0(lf.rejected)} refused`, k.text],
        ['Stored', `${n0(s.live.stored)} in all · last ${ago(lf.lastStoredAt, now())}`, k.text],
      ];
      rows.forEach(([a, b, ink], i) => { text(frame, hi.x + 1, hi.y + i, pad(String(a), 10), k.muted, hi); text(frame, hi.x + 12, hi.y + i, truncate(String(b), hi.columns - 13), /** @type {number} */ (ink), hi); });
      const meterAt = hi.y + rows.length + 1;
      text(frame, hi.x + 1, meterAt, pad('Disk', 10), k.muted, hi);
      drawMeter(frame, { x: hi.x + 12, y: meterAt, columns: Math.max(4, hi.columns - 34), rows: 1 }, lf.freeMB && lf.guardMB ? Math.min(1, lf.guardMB / lf.freeMB) : 0, { style: { fg: lf.freeMB < lf.guardMB * 2 ? C.bad : C.brand, bg: C.card }, track: { fg: C.line, bg: C.card } });
      text(frame, hi.x + hi.columns - 21, meterAt, pad(`${n0(lf.freeMB)} MB free`, 20, true), k.text, hi);
      if (lf.luna) {
        text(frame, hi.x + 1, meterAt + 1, pad('Luna', 10), k.muted, hi);
        drawMeter(frame, { x: hi.x + 12, y: meterAt + 1, columns: Math.max(4, hi.columns - 34), rows: 1 }, Math.max(lf.luna.requestShare ?? 0, lf.luna.tokenShare ?? 0), { style: { fg: C.ai, bg: C.card }, track: { fg: C.line, bg: C.card } });
        text(frame, hi.x + hi.columns - 21, meterAt + 1, pad(`${n0(lf.luna.requests)}/${n0(lf.luna.limit)} today`, 20, true), k.text, hi);
      }
      const hist = s.liveHistory ?? [];
      text(frame, hi.x + 1, meterAt + 3, pad('Answer ms', 10), k.muted, hi);
      drawSparkline(frame, { x: hi.x + 12, y: meterAt + 3, columns: hi.columns - 13, rows: 1 }, hist.map((/** @type {any} */ p) => p.ms ?? 0), { style: { fg: C.good, bg: C.card } });
    } else text(frame, hi.x + 1, hi.y, s.offline ? 'Offline.' : (s.live?.detail ?? 'Reading…'), k.muted, hi);

    const ri = card(frame, routesR, 'Requests by route');
    const routes = lf?.routes ?? [];
    const maxR = Math.max(1, ...routes.map((/** @type {any} */ x) => x.total));
    routes.slice(0, ri.rows).forEach((/** @type {any} */ x, i) => {
      text(frame, ri.x + 1, ri.y + i, pad(x.route, 18), k.text, ri);
      hbar(frame, ri.x + 20, ri.y + i, ri.columns - 44, x.total / maxR, k.brand, ri);
      text(frame, ri.x + ri.columns - 23, ri.y + i, `${pad(n0(x.total), 7, true)} ${pad(`${x.refused} 4xx`, 7, true)} ${pad(`${x.errors} 5xx`, 6, true)}`, x.errors ? k.bad : k.muted, ri);
    });

    const gh = s.github;
    const gi = card(frame, right, gh?.ok ? `GitHub · ${n0(gh.openIssues)} open issues` : 'GitHub');
    if (!gh?.ok) { text(frame, gi.x + 1, gi.y, s.offline ? 'Offline.' : (gh?.error ?? 'Reading…'), k.muted, gi); return; }
    let y = gi.y;
    const line = (/** @type {string} */ glyph, /** @type {number} */ ink, /** @type {string} */ main, /** @type {string} */ side) => {
      if (y >= gi.y + gi.rows) return;
      text(frame, gi.x + 1, y, glyph, ink, gi);
      text(frame, gi.x + 3, y, truncate(main, gi.columns - side.length - 5), k.text, gi);
      text(frame, gi.x + gi.columns - side.length - 1, y, side, k.faint, gi);
      y++;
    };
    text(frame, gi.x + 1, y++, 'Pull requests', k.strong, gi);
    for (const p of gh.prs) line(p.checks === 'passing' ? '✓' : p.checks === 'failing' ? '✗' : p.checks === 'running' ? '●' : '·', p.checks === 'passing' ? k.good : p.checks === 'failing' ? k.badBold : k.warn, `#${p.number} ${p.title}${p.draft ? ' (draft)' : ''}`, ago(p.updatedAt, now()));
    y++;
    if (y < gi.y + gi.rows) text(frame, gi.x + 1, y++, 'Review issues', k.strong, gi);
    for (const i of gh.reviewIssues) line(i.kind === 'daily' ? '◆' : '◇', i.kind === 'daily' ? k.warn : k.brand, `#${i.number} ${i.title}`, ago(i.updatedAt, now()));
    if (!gh.reviewIssues.length) line('✓', k.good, 'None open: every review has been read.', '');
    y++;
    if (y < gi.y + gi.rows) text(frame, gi.x + 1, y++, 'Workflow runs', k.strong, gi);
    for (const run of gh.runs) line(run.conclusion === 'success' ? '✓' : run.conclusion === 'failure' ? '✗' : '●', run.conclusion === 'success' ? k.good : run.conclusion === 'failure' ? k.badBold : k.warn, `${run.name} · ${run.branch}`, ago(run.createdAt, now()));
  }

  // ——— actions ———
  function actions(/** @type {Frame} */ frame, /** @type {Rect} */ r, /** @type {any} */ s) {
    const k = inks(frame);
    const list = ordered(s);
    state.action = Math.max(0, Math.min(state.action, list.length - 1));
    const [listR, outR] = split(r, 'columns', [52, -1], 1);
    const li = card(frame, listR, 'Commands · one at a time');
    let y = li.y;
    let lastReach = '';
    list.forEach((/** @type {any} */ a, i) => {
      if (a.reach !== lastReach) {
        if (lastReach) y++;
        lastReach = a.reach;
        text(frame, li.x + 1, y++, a.reach === 'reads' ? 'READS ONLY' : a.reach === 'local' ? 'WRITES THIS COMPUTER' : 'CHANGES SOMETHING OUTSIDE · asks a word', a.reach === 'remote' ? k.warnBold : k.faint, li);
      }
      if (y >= li.y + li.rows) return;
      const on = i === state.action;
      if (on) paint(frame, { x: li.x, y, columns: li.columns, rows: 1 }, k.raisedFill);
      text(frame, li.x, y, on ? '▌' : ' ', on ? k.raised.brandBold : k.faint, li);
      text(frame, li.x + 2, y, truncate(a.label, li.columns - 4), on ? k.selected : a.reach === 'remote' ? k.warn : k.text, li);
      y++;
    });
    const sel = list[state.action];
    if (sel && y + 2 < li.y + li.rows) {
      wrap(sel.does, li.columns - 2).slice(0, li.y + li.rows - y - 1).forEach((l, i) => text(frame, li.x + 1, y + 1 + i, l, k.muted, li));
    }
    const runs = s.runs ?? [];
    const run = runs[0];
    const oi = card(frame, outR, run ? `${run.label} · ${run.status}${run.code !== null && run.code !== undefined ? ` · exit ${run.code}` : ''}` : 'Output', run?.status === 'failed' ? 'bad' : run?.status === 'running' ? 'hot' : '');
    if (!run) { text(frame, oi.x + 1, oi.y, 'Nothing run yet. Pick a command and press Enter.', k.muted, oi); return; }
    progressBar(frame, oi.x + 1, oi.y, oi.columns - 2, run, oi);
    const out = { x: oi.x, y: oi.y + 3, columns: oi.columns, rows: Math.max(0, oi.rows - 3) };
    const lines = (run.tail ?? []).flatMap((/** @type {string} */ l) => wrap(l || ' ', out.columns - 2));
    lines.slice(-out.rows).forEach((/** @type {string} */ l, i) => text(frame, out.x + 1, out.y + i, l, l.startsWith('$ ') ? k.brandBold : /\b(error|failed|refus)/i.test(l) ? k.bad : k.text, out));
  }

  /**
   * A run's bar on one row, a segment a step (done ones full, the running one with a block that
   * slides along it, a failed one red), and on the next its sentence and time.
   */
  function progressBar(/** @type {Frame} */ frame, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ width, /** @type {any} */ run, /** @type {Rect} */ clip) {
    const k = inks(frame);
    const p = runProgress(run);
    const gap = p.steps > 1 ? 1 : 0;
    const segW = Math.max(1, Math.floor((width - gap * (p.steps - 1)) / p.steps));
    for (let i = 0; i < p.steps; i++) {
      const n = i + 1;
      const sx = x + i * (segW + gap);
      // The last segment takes what the division left, so the bar ends at the card's edge.
      const w = n === p.steps ? Math.max(1, x + width - sx) : segW;
      const state = run.status === 'ok' || n < p.at ? 'done' : n > p.at ? 'todo' : run.status === 'running' ? 'now' : run.status === 'failed' ? 'bad' : 'halt';
      if (state === 'done') text(frame, sx, y, '█'.repeat(w), k.brand, clip);
      else if (state === 'bad') text(frame, sx, y, '█'.repeat(w), k.bad, clip);
      else if (state === 'halt') text(frame, sx, y, '█'.repeat(w), k.faint, clip);
      else {
        text(frame, sx, y, '─'.repeat(w), k.track, clip);
        if (state === 'now') {
          // No share to show: a block slides across the step (still, as tests read it, without motion).
          const block = Math.max(1, Math.round(w / 4));
          const travel = w - block;
          const phase = motion ? (now() % 2000) / 2000 : 0;
          const at = Math.round((phase < 0.5 ? phase * 2 : 2 - phase * 2) * travel);
          text(frame, sx + at, y, '█'.repeat(block), k.brand, clip);
        }
      }
    }
    const end = run.endedAt ? Date.parse(run.endedAt) : now();
    const time = `${clock(end - Date.parse(run.startedAt))}${run.lastMs ? ` · last time ${clock(run.lastMs)}` : ''}`;
    text(frame, x, y + 1, truncate(p.text, Math.max(0, width - time.length - 2)), run.status === 'failed' ? k.bad : run.status === 'running' ? k.strong : k.muted, clip);
    text(frame, x + width - time.length, y + 1, time, k.muted, clip);
  }

  const DRAW = { overview, analytics, usage, server, actions };
  /** The commands grouped as the screen lists them: reads, then this computer, then outside. */
  const ordered = (/** @type {any} */ s) => [...(s?.actions ?? [])].sort((a, b) => ['reads', 'local', 'remote'].indexOf(a.reach) - ['reads', 'local', 'remote'].indexOf(b.reach));

  return {
    state,
    /** @param {Frame} frame */
    view(frame) {
      const k = inks(frame);
      paint(frame, frame.rect, k.bgFill);
      const s = io.get();
      const [head, , body, foot] = split(frame.rect, 'rows', [1, 1, -1, 1]);
      header(frame, head, s);
      if (!s) { text(frame, 2, body.y + 1, 'Reading the usage server, the pulled log and the warehouse…', k.onBg.muted); footer(frame, foot, s); return; }
      if (frame.rect.columns < 100 || frame.rect.rows < 30) text(frame, 2, body.y, `Make the terminal at least 100×30 (now ${frame.rect.columns}×${frame.rect.rows}).`, k.onBg.warn);
      DRAW[state.view](frame, { x: body.x + 1, y: body.y, columns: body.columns - 2, rows: body.rows }, s);
      footer(frame, foot, s);
    },
    /** @param {import('tui').Key} key */
    keys(key) {
      state.message = '';
      if (state.confirm) {
        const c = state.confirm;
        if (matchesShortcut(key, 'escape')) { state.confirm = null; state.message = 'Cancelled.'; return true; }
        if (matchesShortcut(key, 'enter')) {
          state.confirm = null;
          if (c.typed.trim() === c.word) io.run?.(c.id, c.word); else state.message = 'Not run: the word did not match.';
          return true;
        }
        if (matchesShortcut(key, 'backspace')) { c.typed = c.typed.slice(0, -1); return true; }
        if (key.text && key.text.length === 1) { c.typed += key.text; return true; }
        return true;
      }
      if (matchesShortcut(key, 'q') || matchesShortcut(key, 'ctrl+c')) { io.quit?.(); return true; }
      const n = Number(key.text);
      if (n >= 1 && n <= VIEWS.length) { state.view = VIEWS[n - 1]; return true; }
      if (matchesShortcut(key, 'tab') || matchesShortcut(key, 'right')) { state.view = VIEWS[(VIEWS.indexOf(state.view) + 1) % VIEWS.length]; return true; }
      if (matchesShortcut(key, 'shift+tab') || matchesShortcut(key, 'left')) { state.view = VIEWS[(VIEWS.indexOf(state.view) + VIEWS.length - 1) % VIEWS.length]; return true; }
      if (matchesShortcut(key, 'r')) { io.refresh?.(); state.message = 'Refreshing…'; return true; }
      const up = matchesShortcut(key, 'up') || matchesShortcut(key, 'k');
      const down = matchesShortcut(key, 'down') || matchesShortcut(key, 'j');
      if (state.view === 'analytics' && (up || down)) { state.analytic = Math.max(0, Math.min(analyticNames().length - 1, state.analytic + (down ? 1 : -1))); return true; }
      if (state.view === 'actions') {
        const list = ordered(io.get());
        if (up || down) { state.action = Math.max(0, Math.min(list.length - 1, state.action + (down ? 1 : -1))); return true; }
        if (matchesShortcut(key, 's')) { io.stop?.(); state.message = 'Stopping…'; return true; }
        if (matchesShortcut(key, 'enter')) {
          const a = list[state.action];
          if (!a) return true;
          if ((io.get()?.runs ?? []).some((/** @type {any} */ x) => x.status === 'running')) { state.message = 'One command at a time: wait or press s to stop it.'; return true; }
          if (a.confirm) state.confirm = { id: a.id, word: a.confirm, typed: '' };
          else io.run?.(a.id);
          return true;
        }
      }
      return false;
    },
  };
}
