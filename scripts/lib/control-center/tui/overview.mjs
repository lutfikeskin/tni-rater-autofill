import { drawSparkline, split, text, truncate, wrap } from 'tui';
import { carrierName } from '../findings.mjs';
import { MIN_N } from '../analytics.mjs';
import { pct } from '../../../control-center/format.js';
import { C, inks, n0, ago, pad, card, bigNumber, splitBar } from './primitives.mjs';

/** @typedef {import('tui').Frame} Frame */
/** @typedef {import('tui').Rect} Rect */

/** @typedef {ReturnType<typeof import('tui').createChart>} Chart */
/**
 * @param {{now: () => number, motion: boolean,
 *   charts: {daily: Chart},
 *   spring: (key: string, target: number, frame: Frame) => number}} context
 */
export function createOverview({ now, motion, charts, spring }) {
  // ——— overview ———
  return function overview(
    /** @type {Frame} */ frame,
    /** @type {Rect} */ r,
    /** @type {any} */ s,
  ) {
    const k = inks(frame);
    const t = Object.fromEntries(
      (s.ops?.totals ?? []).map((/** @type {any} */ x) => [x.window, x]),
    );
    const [top, mid] = split(r, 'rows', [7, -1], 1);
    const cards = split(top, 'columns', [-1, -1, -1, -1], 1);
    const kpis = [
      {
        title: 'Quotes · 24h',
        value: t['24h']?.quotes,
        sub: `7d ${n0(t['7d']?.quotes)} · 30d ${n0(t['30d']?.quotes)}`,
        ink: k.brandBold,
      },
      {
        title: 'Answers filled · 7d',
        value: t['7d']?.answersFilled,
        sub: `${n0(t['7d']?.corrected)} changed by agents (${t['7d']?.answersFilled ? pct((100 * t['7d'].corrected) / t['7d'].answersFilled) : '–'})`,
        ink: k.goodBold,
      },
      {
        title: 'Events stored',
        value: s.live?.stored,
        sub: s.liveFacts
          ? `${n0(s.liveFacts.errors)} 5xx · last ${ago(s.liveFacts.lastStoredAt, now())}`
          : s.offline
            ? 'offline'
            : 'reading…',
        ink: k.strong,
      },
      {
        title: 'Quotes in warehouse',
        value: s.analytics?.results?.overview?.rows?.[0]?.quotes,
        sub: `${n0(s.analytics?.results?.overview?.rows?.[0]?.with_profile)} with a profile · tests out`,
        ink: k.ai,
      },
    ];
    kpis.forEach((c, i) => {
      const rect = cards[i];
      if (!rect) return;
      const inner = card(frame, rect, c.title);
      const shown =
        typeof c.value === 'number' ? (motion ? spring(`kpi${i}`, c.value, frame) : c.value) : null;
      bigNumber(
        frame,
        inner.x + 1,
        inner.y,
        shown === null ? '-' : Math.round(shown).toLocaleString('en-US'),
        c.ink,
        inner,
      );
      text(frame, inner.x + 1, inner.y + 3, truncate(c.sub, inner.columns - 2), k.muted, inner);
    });

    const [left, right] = split(mid, 'columns', [-3, -2], 1);
    const [chartR, findR] = split(left, 'rows', [11, -1], 1);
    const ci = card(frame, chartR, 'Quotes per day · 30 days (UTC, received)');
    const daily = (s.ops?.daily ?? []).map((/** @type {any} */ d) => d.quotes);
    if (daily.length && ci.rows > 2) {
      charts.daily.draw(
        frame,
        { ...ci, rows: ci.rows - 1 },
        {
          series: [{ values: daily, style: { fg: C.brand, bg: C.card } }],
          min: 0,
          format: (v) => String(Math.round(v)),
        },
      );
      const first = s.ops.daily[0]?.day ?? '';
      const last = s.ops.daily.at(-1)?.day ?? '';
      text(frame, ci.x, ci.y + ci.rows - 1, first, k.faint, ci);
      text(frame, ci.x + ci.columns - last.length, ci.y + ci.rows - 1, last, k.faint, ci);
    }

    const fi = card(
      frame,
      findR,
      `Findings · ${(s.findings ?? []).length}`,
      (s.findings ?? []).some((/** @type {any} */ f) => f.level === 'alert') ? 'bad' : '',
    );
    let y = fi.y;
    for (const f of s.findings ?? []) {
      const lines = wrap(f.text, Math.max(10, fi.columns - 4));
      if (y + lines.length > fi.y + fi.rows) break;
      const ink = f.level === 'alert' ? k.badBold : f.level === 'watch' ? k.warnBold : k.brandBold;
      text(
        frame,
        fi.x,
        y,
        f.level === 'alert' ? ' ! ' : f.level === 'watch' ? ' ◆ ' : ' i ',
        ink,
        fi,
      );
      lines.forEach((l, i) =>
        text(frame, fi.x + 3, y + i, l, f.level === 'info' ? k.muted : k.text, fi),
      );
      y += lines.length;
    }
    if (!(s.findings ?? []).length)
      text(frame, fi.x + 1, fi.y, 'Nothing to say: every check is within its limits.', k.muted, fi);

    const [funnelR, liveR] = split(right, 'rows', [-1, 9], 1);
    const fu = card(frame, funnelR, 'How quotes end, per carrier');
    const rows = s.analytics?.results?.funnel?.rows ?? [];
    let fy = fu.y;
    text(frame, fu.x + 1, fy, '█ done', k.good, fu);
    text(frame, fu.x + 9, fy, '█ declined', k.bad, fu);
    text(frame, fu.x + 21, fy, '█ stopped', k.faint, fu);
    fy += 2;
    for (const row of rows) {
      if (fy + 1 >= fu.y + fu.rows) break;
      text(frame, fu.x + 1, fy, pad(carrierName(row.carrier), 18), k.strong, fu);
      text(
        frame,
        fu.x + fu.columns - 22,
        fy,
        `${pad(n0(row.n), 5, true)}  done ${pad(pct(row.done_pct), 6, true)}`,
        row.n < MIN_N ? k.faint : k.muted,
        fu,
      );
      splitBar(
        frame,
        fu.x + 1,
        fy + 1,
        fu.columns - 2,
        [
          { value: row.done, style: k.good },
          { value: row.declined, style: k.bad },
          { value: row.stopped, style: k.faint },
        ],
        fu,
      );
      fy += 3;
    }

    const li = card(frame, liveR, 'Usage server · events accepted per poll');
    const accepted = (s.liveHistory ?? []).map((/** @type {any} */ p) => p.accepted ?? 0);
    if (s.liveFacts) {
      drawSparkline(
        frame,
        { x: li.x + 1, y: li.y, columns: li.columns - 2, rows: Math.max(1, li.rows - 2) },
        accepted,
        { style: { fg: C.teal, bg: C.card } },
      );
      text(
        frame,
        li.x + 1,
        li.y + li.rows - 1,
        truncate(
          `${accepted.length} polls · answered in ${n0(s.live.ms)} ms · disk ${n0(s.liveFacts.freeMB)} MB free · ${s.live.match === 'same' ? 'runs this checkout' : 'differs from this checkout'}`,
          li.columns - 2,
        ),
        k.muted,
        li,
      );
    } else
      text(
        frame,
        li.x + 1,
        li.y,
        s.offline ? 'Offline: the usage server is not read.' : (s.live?.detail ?? 'Reading…'),
        k.muted,
        li,
      );
  };
}
