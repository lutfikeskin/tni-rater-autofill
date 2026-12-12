import { drawBox, paint, text, truncate } from 'tui';
import { ago as relativeTime } from '../../../control-center/format.js';

/** @typedef {import('tui').Frame} Frame */
/** @typedef {import('tui').Rect} Rect */

// The panel's brand on a dark ground: TNI blue lifted for contrast, the panel's success, amber,
// signal red and AI purple.
/** @type {Record<string, `#${string}`>} */
export const C = {
  bg: '#0b1118',
  card: '#101924',
  raised: '#16222f',
  line: '#22344a',
  lineHot: '#2f6fd6',
  text: '#e6edf3',
  strong: '#ffffff',
  muted: '#8b9bab',
  faint: '#5a6b7c',
  brand: '#4ea1ff',
  brandDeep: '#005aa9',
  good: '#3fb950',
  warn: '#e3b341',
  bad: '#f85149',
  ai: '#a371f7',
  teal: '#2dd4bf',
};
/** @type {`#${string}`[]} */
export const HEAT = ['#141f2b', '#15324f', '#1b4a78', '#2465a6', '#2f82d4', '#4ea1ff'];

/** Inks for a frame's styles, made once per styles table. */
const inkCache = new WeakMap();
export function inks(/** @type {Frame} */ frame) {
  let k = inkCache.get(frame.styles);
  if (k) return k;
  const s = (/** @type {import('tui').StyleInput} */ x) => frame.styles.style(x);
  const on = (/** @type {`#${string}`} */ bg) => ({
    text: s({ fg: C.text, bg }),
    strong: s({ fg: C.strong, bg, bold: true }),
    muted: s({ fg: C.muted, bg }),
    faint: s({ fg: C.faint, bg }),
    brand: s({ fg: C.brand, bg }),
    brandBold: s({ fg: C.brand, bg, bold: true }),
    good: s({ fg: C.good, bg }),
    warn: s({ fg: C.warn, bg }),
    bad: s({ fg: C.bad, bg }),
    ai: s({ fg: C.ai, bg }),
    teal: s({ fg: C.teal, bg }),
    goodBold: s({ fg: C.good, bg, bold: true }),
    warnBold: s({ fg: C.warn, bg, bold: true }),
    badBold: s({ fg: C.bad, bg, bold: true }),
  });
  k = {
    ...on(C.card),
    bgFill: s({ bg: C.bg }),
    cardFill: s({ bg: C.card }),
    line: s({ fg: C.line, bg: C.card }),
    lineHot: s({ fg: C.lineHot, bg: C.card }),
    title: s({ fg: C.strong, bg: C.card, bold: true }),
    onBg: on(C.bg),
    raised: on(C.raised),
    raisedFill: s({ bg: C.raised }),
    tabOn: s({ fg: C.strong, bg: C.brandDeep, bold: true }),
    tabOff: s({ fg: C.muted, bg: C.bg }),
    key: s({ fg: C.brand, bg: C.bg, bold: true }),
    track: s({ fg: C.line, bg: C.card }),
    heat: HEAT.map((h) => s({ fg: C.muted, bg: h })),
    selected: s({ fg: C.strong, bg: C.raised, bold: true }),
    selMuted: s({ fg: C.muted, bg: C.raised }),
    badBg: s({ fg: C.strong, bg: '#5c1a1a', bold: true }),
    warnBg: s({ fg: '#1a1200', bg: C.warn, bold: true }),
  };
  inkCache.set(frame.styles, k);
  return k;
}

export const n0 = (/** @type {unknown} */ n) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.round(n).toLocaleString('en-US') : '–';
export const ago = (/** @type {string|null|undefined} */ iso, now = Date.now()) =>
  relativeTime(iso, now, true);
export const pad = (/** @type {string} */ s, /** @type {number} */ w, right = false) => {
  const t = truncate(s, w);
  return right ? t.padStart(w) : t.padEnd(w);
};

/** A card: its rounded border, title and background; returns the room inside. */
export function card(
  /** @type {Frame} */ frame,
  /** @type {Rect} */ r,
  /** @type {string} */ title,
  /** @type {string} */ tone = '',
) {
  const k = inks(frame);
  paint(frame, r, k.cardFill);
  const style =
    tone === 'bad'
      ? frame.styles.style({ fg: C.bad, bg: C.card })
      : tone === 'warn'
        ? frame.styles.style({ fg: C.warn, bg: C.card })
        : tone === 'hot'
          ? k.lineHot
          : k.line;
  return drawBox(frame.cells, r, {
    border: 'rounded',
    style,
    title: title ? ` ${title} ` : undefined,
    titleStyle: k.title,
  });
}

// Digits three pixels across and five down, a row each in three bits; drawn two pixel rows to a
// cell with half blocks, so a number stands three rows tall.
/** @type {Record<string, number[]>} */
const GLYPHS = {
  0: [7, 5, 5, 5, 7],
  1: [2, 6, 2, 2, 7],
  2: [7, 1, 7, 4, 7],
  3: [7, 1, 7, 1, 7],
  4: [5, 5, 7, 1, 1],
  5: [7, 4, 7, 1, 7],
  6: [7, 4, 7, 5, 7],
  7: [7, 1, 1, 2, 2],
  8: [7, 5, 7, 5, 7],
  9: [7, 5, 7, 1, 7],
};
/** Writes a big number; returns its width in cells. */
export function bigNumber(
  /** @type {Frame} */ frame,
  /** @type {number} */ x,
  /** @type {number} */ y,
  /** @type {string} */ value,
  /** @type {number} */ style,
  /** @type {Rect} */ clip,
) {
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
export function hbar(
  /** @type {Frame} */ frame,
  /** @type {number} */ x,
  /** @type {number} */ y,
  /** @type {number} */ width,
  /** @type {number} */ share,
  /** @type {number} */ style,
  /** @type {Rect} */ clip,
) {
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
export function splitBar(
  /** @type {Frame} */ frame,
  /** @type {number} */ x,
  /** @type {number} */ y,
  /** @type {number} */ width,
  /** @type {{value: number, style: number}[]} */ parts,
  /** @type {Rect} */ clip,
) {
  const total = parts.reduce((s, p) => s + (p.value || 0), 0);
  if (!total || width <= 0) return;
  let at = 0,
    acc = 0;
  for (const p of parts) {
    acc += p.value || 0;
    const end = Math.round((acc / total) * width);
    if (end > at) text(frame, x + at, y, '█'.repeat(end - at), p.style, clip);
    at = end;
  }
}
