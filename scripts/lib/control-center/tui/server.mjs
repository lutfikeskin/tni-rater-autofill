import { drawMeter, drawSparkline, split, text, truncate } from 'tui';
import { dur } from '../../../control-center/format.js';
import { C, inks, n0, ago, pad, card, hbar } from './primitives.mjs';

/** @typedef {import('tui').Frame} Frame */
/** @typedef {import('tui').Rect} Rect */

/**
 * @param {{now: () => number}} context
 */
export function createServer({ now }) {
  // ——— server ———
  return function server(/** @type {Frame} */ frame, /** @type {Rect} */ r, /** @type {any} */ s) {
    const k = inks(frame);
    const lf = s.liveFacts;
    const [left, right] = split(r, 'columns', [-1, -1], 1);
    const [healthR, routesR] = split(left, 'rows', [14, -1], 1);
    const hi = card(frame, healthR, 'Usage server', s.live && s.live.status !== 'ok' ? 'bad' : '');
    if (lf) {
      const rows = [
        ['Status', s.live.status, s.live.status === 'ok' ? k.goodBold : k.badBold],
        [
          'Deployed',
          s.live.match === 'same'
            ? 'this checkout'
            : s.live.match === 'different'
              ? 'differs: redeploy'
              : 'unknown',
          s.live.match === 'same' ? k.good : k.warnBold,
        ],
        [
          'Up',
          `${dur(lf.uptimeS)} (since ${String(lf.startedAt).slice(0, 16).replace('T', ' ')} UTC)`,
          k.text,
        ],
        [
          'Requests',
          `${n0(lf.requests)} · ${n0(lf.errors)} 5xx · ${n0(lf.exceptions)} exceptions`,
          lf.errors ? k.badBold : k.text,
        ],
        [
          'Events',
          `${n0(lf.accepted)} accepted · ${n0(lf.duplicates)} dup · ${n0(lf.rejected)} refused`,
          k.text,
        ],
        ['Stored', `${n0(s.live.stored)} in all · last ${ago(lf.lastStoredAt, now())}`, k.text],
      ];
      rows.forEach(([a, b, ink], i) => {
        text(frame, hi.x + 1, hi.y + i, pad(String(a), 10), k.muted, hi);
        text(
          frame,
          hi.x + 12,
          hi.y + i,
          truncate(String(b), hi.columns - 13),
          /** @type {number} */ (ink),
          hi,
        );
      });
      const meterAt = hi.y + rows.length + 1;
      text(frame, hi.x + 1, meterAt, pad('Disk', 10), k.muted, hi);
      drawMeter(
        frame,
        { x: hi.x + 12, y: meterAt, columns: Math.max(4, hi.columns - 34), rows: 1 },
        lf.freeMB && lf.guardMB ? Math.min(1, lf.guardMB / lf.freeMB) : 0,
        {
          style: { fg: lf.freeMB < lf.guardMB * 2 ? C.bad : C.brand, bg: C.card },
          track: { fg: C.line, bg: C.card },
        },
      );
      text(
        frame,
        hi.x + hi.columns - 21,
        meterAt,
        pad(`${n0(lf.freeMB)} MB free`, 20, true),
        k.text,
        hi,
      );
      if (lf.luna) {
        text(frame, hi.x + 1, meterAt + 1, pad('Luna', 10), k.muted, hi);
        drawMeter(
          frame,
          { x: hi.x + 12, y: meterAt + 1, columns: Math.max(4, hi.columns - 34), rows: 1 },
          Math.max(lf.luna.requestShare ?? 0, lf.luna.tokenShare ?? 0),
          { style: { fg: C.ai, bg: C.card }, track: { fg: C.line, bg: C.card } },
        );
        text(
          frame,
          hi.x + hi.columns - 21,
          meterAt + 1,
          pad(`${n0(lf.luna.requests)}/${n0(lf.luna.limit)} today`, 20, true),
          k.text,
          hi,
        );
      }
      const hist = s.liveHistory ?? [];
      text(frame, hi.x + 1, meterAt + 3, pad('Answer ms', 10), k.muted, hi);
      drawSparkline(
        frame,
        { x: hi.x + 12, y: meterAt + 3, columns: hi.columns - 13, rows: 1 },
        hist.map((/** @type {any} */ p) => p.ms ?? 0),
        { style: { fg: C.good, bg: C.card } },
      );
    } else
      text(
        frame,
        hi.x + 1,
        hi.y,
        s.offline ? 'Offline.' : (s.live?.detail ?? 'Reading…'),
        k.muted,
        hi,
      );

    const ri = card(frame, routesR, 'Requests by route');
    const routes = lf?.routes ?? [];
    const maxR = Math.max(1, ...routes.map((/** @type {any} */ x) => x.total));
    routes.slice(0, ri.rows).forEach((/** @type {any} */ x, i) => {
      text(frame, ri.x + 1, ri.y + i, pad(x.route, 18), k.text, ri);
      hbar(frame, ri.x + 20, ri.y + i, ri.columns - 44, x.total / maxR, k.brand, ri);
      text(
        frame,
        ri.x + ri.columns - 23,
        ri.y + i,
        `${pad(n0(x.total), 7, true)} ${pad(`${x.refused} 4xx`, 7, true)} ${pad(`${x.errors} 5xx`, 6, true)}`,
        x.errors ? k.bad : k.muted,
        ri,
      );
    });

    const gh = s.github;
    const gi = card(frame, right, gh?.ok ? `GitHub · ${n0(gh.openIssues)} open issues` : 'GitHub');
    if (!gh?.ok) {
      text(frame, gi.x + 1, gi.y, s.offline ? 'Offline.' : (gh?.error ?? 'Reading…'), k.muted, gi);
      return;
    }
    let y = gi.y;
    const line = (
      /** @type {string} */ glyph,
      /** @type {number} */ ink,
      /** @type {string} */ main,
      /** @type {string} */ side,
    ) => {
      if (y >= gi.y + gi.rows) return;
      text(frame, gi.x + 1, y, glyph, ink, gi);
      text(frame, gi.x + 3, y, truncate(main, gi.columns - side.length - 5), k.text, gi);
      text(frame, gi.x + gi.columns - side.length - 1, y, side, k.faint, gi);
      y++;
    };
    text(frame, gi.x + 1, y++, 'Pull requests', k.strong, gi);
    for (const p of gh.prs)
      line(
        p.checks === 'passing'
          ? '✓'
          : p.checks === 'failing'
            ? '✗'
            : p.checks === 'running'
              ? '●'
              : '·',
        p.checks === 'passing' ? k.good : p.checks === 'failing' ? k.badBold : k.warn,
        `#${p.number} ${p.title}${p.draft ? ' (draft)' : ''}`,
        ago(p.updatedAt, now()),
      );
    y++;
    if (y < gi.y + gi.rows) text(frame, gi.x + 1, y++, 'Review issues', k.strong, gi);
    for (const i of gh.reviewIssues)
      line(
        i.kind === 'daily' ? '◆' : '◇',
        i.kind === 'daily' ? k.warn : k.brand,
        `#${i.number} ${i.title}`,
        ago(i.updatedAt, now()),
      );
    if (!gh.reviewIssues.length) line('✓', k.good, 'None open: every review has been read.', '');
    y++;
    if (y < gi.y + gi.rows) text(frame, gi.x + 1, y++, 'Workflow runs', k.strong, gi);
    for (const run of gh.runs)
      line(
        run.conclusion === 'success' ? '✓' : run.conclusion === 'failure' ? '✗' : '●',
        run.conclusion === 'success' ? k.good : run.conclusion === 'failure' ? k.badBold : k.warn,
        `${run.name} · ${run.branch}`,
        ago(run.createdAt, now()),
      );
  };
}
