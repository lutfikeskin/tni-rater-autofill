import { text } from 'tui';
import { carrierName } from '../findings.mjs';
import { MIN_N } from '../analytics.mjs';
import { money, pct } from '../../../control-center/format.js';
import { inks, n0, pad, hbar } from './primitives.mjs';

/** @typedef {import('tui').Frame} Frame */
/** @typedef {import('tui').Rect} Rect */

const fmtCell = (/** @type {unknown} */ v, /** @type {string} */ kind) =>
  kind === 'n'
    ? n0(v)
    : kind === 'pct'
      ? pct(v)
      : kind === 'money'
        ? money(v)
        : kind === 'carrier'
          ? carrierName(/** @type {string} */ (v))
          : v === null || v === undefined
            ? '–'
            : String(v);

export function table(
  /** @type {Frame} */ frame,
  /** @type {Rect} */ r,
  /** @type {any[]} */ rows,
  /** @type {[string, string, number, string][]} */ spec,
  nKey = 'n',
) {
  const k = inks(frame);
  const fixed = spec.reduce((s, [, , w]) => s + (w ? w + 1 : 0), 0);
  const flex = spec.filter(([, , w]) => !w).length;
  const flexW = flex ? Math.max(8, Math.floor((r.columns - fixed - 1) / flex)) : 0;
  const widths = spec.map(([, , w]) => w || flexW);
  let x = r.x;
  spec.forEach(([, h, , kind], i) => {
    text(frame, x, r.y, pad(h, widths[i], ['n', 'pct', 'money'].includes(kind)), k.faint, r);
    x += widths[i] + 1;
  });
  const maxes = Object.fromEntries(
    spec
      .filter(([, , , kind]) => kind.startsWith('bar:'))
      .map(([, , , kind]) => {
        const key = kind.slice(4);
        return [key, Math.max(...rows.map((row) => Number(row[key]) || 0), 1)];
      }),
  );
  rows.slice(0, Math.max(0, r.rows - 1)).forEach((row, ri) => {
    const thin = typeof row[nKey] === 'number' && row[nKey] < MIN_N;
    let cx = r.x;
    spec.forEach(([key, , , kind], i) => {
      const w = widths[i];
      if (kind.startsWith('bar:')) {
        const bk = kind.slice(4);
        hbar(
          frame,
          cx,
          r.y + 1 + ri,
          w,
          (Number(row[bk]) || 0) /
            (bk.endsWith('pct') &&
            maxes[bk] <= 100 &&
            bk !== 'declined_pct' &&
            bk !== 'corrected_pct'
              ? 100
              : maxes[bk]),
          bk === 'declined_pct' ? k.bad : bk === 'corrected_pct' ? k.warn : k.brand,
          r,
        );
      } else {
        const right = ['n', 'pct', 'money'].includes(kind);
        text(
          frame,
          cx,
          r.y + 1 + ri,
          pad(fmtCell(row[key], kind), w, right),
          thin && kind === 'pct' ? k.faint : i === 0 ? k.strong : k.text,
          r,
        );
      }
      cx += w + 1;
    });
  });
  if (!rows.length) text(frame, r.x, r.y + 1, 'No rows yet.', k.muted, r);
}
