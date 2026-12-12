import { split, text, truncate } from 'tui';
import { carrierName } from '../findings.mjs';
import { HEAT, inks, n0, ago, pad, card, hbar } from './primitives.mjs';
import { table } from './table.mjs';

/** @typedef {import('tui').Frame} Frame */
/** @typedef {import('tui').Rect} Rect */

/**
 * @param {{now: () => number}} context
 */
export function createUsage({ now }) {
  // ——— usage ———
  return function usage(/** @type {Frame} */ frame, /** @type {Rect} */ r, /** @type {any} */ s) {
    const k = inks(frame);
    const ops = s.ops;
    if (!ops) {
      const i = card(frame, r, 'No usage log', 'warn');
      text(frame, i.x + 1, i.y, 'Pull it: 5 Actions → Pull usage log.', k.text, i);
      return;
    }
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
    table(
      frame,
      ti,
      ops.totals.map((/** @type {any} */ t) => ({ ...t, n: 99 })),
      [
        ['window', 'Window', 7, 'text'],
        ['quotes', 'Quotes', 7, 'n'],
        ['pagesFilled', 'Pages', 7, 'n'],
        ['answersFilled', 'Answers', 8, 'n'],
        ['corrected', 'Changed', 8, 'n'],
        ['unfamiliar', 'Unfam.', 7, 'n'],
        ['problems', 'Reports', 8, 'n'],
        ['testRuns', 'Tests', 6, 'n'],
      ],
    );
    text(
      frame,
      ti.x,
      ti.y + 5,
      truncate(
        `last agent event ${ago(ops.lastReceived, now())} · ${n0(ops.log?.events31d)} events in 31 days · ${ops.log?.days ?? 0} day files`,
        ti.columns,
      ),
      k.muted,
      ti,
    );

    const [fillR, listR] = split(bottom, 'columns', [-1, -1], 1);
    const fi = card(frame, fillR, 'Fill results · 7 days · failed per 100 filled');
    const maxRate = Math.max(
      3,
      ...(ops.fills ?? []).map((/** @type {any} */ f) => f.failedPer100 ?? 0),
    );
    (ops.fills ?? []).forEach((/** @type {any} */ f, i) => {
      const y = fi.y + i * 2;
      if (y + 1 >= fi.y + fi.rows) return;
      text(frame, fi.x + 1, y, pad(carrierName(f.carrier), 20), k.strong, fi);
      text(
        frame,
        fi.x + 22,
        y,
        `${pad(n0(f.filled), 6, true)} filled  ${pad(n0(f.failed), 4, true)} failed  ${pad(n0(f.unknown), 4, true)} unfamiliar  ${f.pageChanged ? `${f.pageChanged} page changed` : ''}`,
        k.muted,
        fi,
      );
      hbar(
        frame,
        fi.x + 1,
        y + 1,
        fi.columns - 12,
        (f.failedPer100 ?? 0) / maxRate,
        (f.failedPer100 ?? 0) >= 3 ? k.bad : k.warn,
        fi,
      );
      text(
        frame,
        fi.x + fi.columns - 10,
        y + 1,
        pad(`${f.failedPer100 ?? '–'}/100`, 9, true),
        (f.failedPer100 ?? 0) >= 3 ? k.badBold : k.text,
        fi,
      );
    });

    const ai = card(frame, listR, 'Latest activity');
    (ops.activity ?? []).slice(0, ai.rows).forEach((/** @type {any} */ a, i) => {
      const tag =
        a.kind === 'error'
          ? k.badBold
          : a.kind === 'problem'
            ? k.warnBold
            : a.kind === 'quote'
              ? k.brandBold
              : k.faint;
      text(frame, ai.x + 1, ai.y + i, pad(a.kind, 7), tag, ai);
      text(
        frame,
        ai.x + 9,
        ai.y + i,
        truncate(
          `${a.what}  ${[a.agent, a.carrier ? carrierName(a.carrier) : null, a.page].filter(Boolean).join(' · ')}`,
          ai.columns - 20,
        ),
        k.text,
        ai,
      );
      text(frame, ai.x + ai.columns - 9, ai.y + i, pad(ago(a.t, now()), 8, true), k.faint, ai);
    });
  };
}
