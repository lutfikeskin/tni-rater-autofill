// The control center's terminal screen (npm run cc:tui, docs/control-center.md), drawn with
// vercel-labs/tui from the same snapshot as the web page (scripts/lib/control-center/center.mjs).
// This module only draws and reads keys; scripts/control-center-tui.mjs runs it. Every number on
// it is the snapshot's: the motion (numbers counting up to their value, the live dot) never shows
// a value the data doesn't hold.

import { createChart, createSpring, matchesShortcut, paint, split, text, truncate } from 'tui';
import { LABELS, clock, dur, runProgress } from '../../control-center/format.js';
import { inks, ago, pad } from './tui/primitives.mjs';
import { createOverview } from './tui/overview.mjs';
import { createAnalytics } from './tui/analytics.mjs';
import { createUsage } from './tui/usage.mjs';
import { createServer } from './tui/server.mjs';
import { createActions, ordered } from './tui/actions.mjs';
export { bigNumber } from './tui/primitives.mjs';

/** @typedef {import('tui').Frame} Frame */
/** @typedef {import('tui').Rect} Rect */

export const VIEWS = /** @type {const} */ (['overview', 'analytics', 'usage', 'server', 'actions']);
/**
 * The screen's own state: what is shown and picked. The snapshot comes from `get()`.
 * @param {{get: () => any, run?: (id: string, confirm?: string) => void, stop?: () => void, refresh?: () => void, quit?: () => void, now?: () => number, motion?: boolean}} io
 *   motion: numbers count up to their value (off: they show it at once, as tests read them)
 */
export function createScreen(io) {
  const now = io.now ?? Date.now;
  const motion = io.motion ?? true;
  const state = {
    view: /** @type {typeof VIEWS[number]} */ ('overview'),
    analytic: 0,
    action: 0,
    confirm: /** @type {{id: string, word: string, typed: string}|null} */ (null),
    message: '',
  };
  const springs = new Map();
  /** A number that counts up to its value when it first shows or changes. */
  const spring = (
    /** @type {string} */ key,
    /** @type {number} */ target,
    /** @type {Frame} */ frame,
  ) => {
    let s = springs.get(key);
    if (!s) {
      s = createSpring(0, { stiffness: 120, damping: 24 });
      springs.set(key, s);
    }
    if (s.target !== target) s.to(target);
    const v = s.update(frame);
    // Close enough to read as the value: show the value itself, never a number a step short of it.
    return Math.abs(target - v) <= Math.max(0.5, Math.abs(target) * 0.002) ? target : v;
  };
  const charts = { daily: createChart(), weekly: createChart(), versions: createChart() };
  const analyticNames = () =>
    Object.keys(io.get()?.analytics?.results ?? {}).filter((n) => n !== 'overview');

  // ——— the frame ———
  function header(/** @type {Frame} */ frame, /** @type {Rect} */ r, /** @type {any} */ s) {
    const k = inks(frame);
    paint(frame, r, k.bgFill);
    let x = r.x + 1;
    x = text(frame, x, r.y, '◆ TNI', k.onBg.brandBold) + 1;
    x = text(frame, x, r.y, 'CONTROL CENTER', k.onBg.strong) + 3;
    VIEWS.forEach((v, i) => {
      const label = ` ${i + 1} ${LABELS[v]} `;
      x = text(frame, x, r.y, label, state.view === v ? k.tabOn : k.tabOff) + 1;
    });
    // Right: the live dot (it breathes once a second while the server answers), the server, the clock.
    const live = s?.live;
    const ok = live?.status === 'ok' && live.match !== 'different';
    const breathe = Math.floor(now() / 1000) % 2 === 0;
    const clock = new Intl.DateTimeFormat('en-US', {
      timeZone: s?.timeZone ?? 'UTC',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(now());
    const status = s?.offline
      ? 'offline'
      : !live
        ? 'reading…'
        : ok
          ? `server up ${dur(s.liveFacts?.uptimeS ?? 0)}`
          : live.status === 'ok'
            ? 'server differs: redeploy'
            : `server ${live.status}`;
    const right = `${status}  ${clock} ${(s?.timeZone ?? '').split('/').pop()?.replace('_', ' ')}`;
    const rx = r.x + r.columns - right.length - 3;
    text(
      frame,
      rx,
      r.y,
      breathe || !ok ? '●' : '○',
      ok ? k.onBg.good : s?.offline ? k.onBg.muted : k.onBg.bad,
    );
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
    const keys =
      state.view === 'analytics'
        ? [
            ['↑↓', 'pick'],
            ['1-5', 'views'],
            ['r', 'refresh'],
            ['q', 'quit'],
          ]
        : state.view === 'actions'
          ? [
              ['↑↓', 'pick'],
              ['enter', 'run'],
              ['s', 'stop'],
              ['1-5', 'views'],
              ['q', 'quit'],
            ]
          : [
              ['1-5', 'views'],
              ['tab', 'next'],
              ['r', 'refresh'],
              ['q', 'quit'],
            ];
    let x = r.x + 1;
    for (const [key, what] of keys) {
      x = text(frame, x, r.y, key, k.key) + 1;
      x = text(frame, x, r.y, what, k.onBg.muted) + 2;
    }
    const run = (s?.runs ?? []).find((/** @type {any} */ x) => x.status === 'running');
    const note =
      state.message ||
      (run
        ? `running: ${run.label}${run.steps > 1 ? ` ${runProgress(run).at}/${run.steps}` : ''} · ${clock(now() - Date.parse(run.startedAt))}`
        : s?.ops?.log
          ? `log pulled ${ago(s.ops.log.pulledAt, now())} · warehouse built ${ago(s.analytics?.results?.overview?.rows?.[0]?.built_at, now())}`
          : '');
    text(
      frame,
      Math.max(x + 2, r.x + r.columns - note.length - 1),
      r.y,
      truncate(note, Math.max(0, r.columns - x - 3)),
      run ? k.onBg.warn : k.onBg.faint,
    );
  }

  const DRAW = {
    overview: createOverview({ now, motion, charts, spring }),
    analytics: createAnalytics({ state, charts, analyticNames }),
    usage: createUsage({ now }),
    server: createServer({ now }),
    actions: createActions({ state, motion, now }),
  };

  return {
    state,
    /** @param {Frame} frame */
    view(frame) {
      const k = inks(frame);
      paint(frame, frame.rect, k.bgFill);
      const s = io.get();
      const [head, , body, foot] = split(frame.rect, 'rows', [1, 1, -1, 1]);
      header(frame, head, s);
      if (!s) {
        text(
          frame,
          2,
          body.y + 1,
          'Reading the usage server, the pulled log and the warehouse…',
          k.onBg.muted,
        );
        footer(frame, foot, s);
        return;
      }
      if (frame.rect.columns < 100 || frame.rect.rows < 30)
        text(
          frame,
          2,
          body.y,
          `Make the terminal at least 100×30 (now ${frame.rect.columns}×${frame.rect.rows}).`,
          k.onBg.warn,
        );
      DRAW[state.view](
        frame,
        { x: body.x + 1, y: body.y, columns: body.columns - 2, rows: body.rows },
        s,
      );
      footer(frame, foot, s);
    },
    /** @param {import('tui').Key} key */
    keys(key) {
      state.message = '';
      if (state.confirm) {
        const c = state.confirm;
        if (matchesShortcut(key, 'escape')) {
          state.confirm = null;
          state.message = 'Cancelled.';
          return true;
        }
        if (matchesShortcut(key, 'enter')) {
          state.confirm = null;
          if (c.typed.trim() === c.word) io.run?.(c.id, c.word);
          else state.message = 'Not run: the word did not match.';
          return true;
        }
        if (matchesShortcut(key, 'backspace')) {
          c.typed = c.typed.slice(0, -1);
          return true;
        }
        if (key.text && key.text.length === 1) {
          c.typed += key.text;
          return true;
        }
        return true;
      }
      if (matchesShortcut(key, 'q') || matchesShortcut(key, 'ctrl+c')) {
        io.quit?.();
        return true;
      }
      const n = Number(key.text);
      if (n >= 1 && n <= VIEWS.length) {
        state.view = VIEWS[n - 1];
        return true;
      }
      if (matchesShortcut(key, 'tab') || matchesShortcut(key, 'right')) {
        state.view = VIEWS[(VIEWS.indexOf(state.view) + 1) % VIEWS.length];
        return true;
      }
      if (matchesShortcut(key, 'shift+tab') || matchesShortcut(key, 'left')) {
        state.view = VIEWS[(VIEWS.indexOf(state.view) + VIEWS.length - 1) % VIEWS.length];
        return true;
      }
      if (matchesShortcut(key, 'r')) {
        io.refresh?.();
        state.message = 'Refreshing…';
        return true;
      }
      const up = matchesShortcut(key, 'up') || matchesShortcut(key, 'k');
      const down = matchesShortcut(key, 'down') || matchesShortcut(key, 'j');
      if (state.view === 'analytics' && (up || down)) {
        state.analytic = Math.max(
          0,
          Math.min(analyticNames().length - 1, state.analytic + (down ? 1 : -1)),
        );
        return true;
      }
      if (state.view === 'actions') {
        const list = ordered(io.get());
        if (up || down) {
          state.action = Math.max(0, Math.min(list.length - 1, state.action + (down ? 1 : -1)));
          return true;
        }
        if (matchesShortcut(key, 's')) {
          io.stop?.();
          state.message = 'Stopping…';
          return true;
        }
        if (matchesShortcut(key, 'enter')) {
          const a = list[state.action];
          if (!a) return true;
          if ((io.get()?.runs ?? []).some((/** @type {any} */ x) => x.status === 'running')) {
            state.message = 'One command at a time: wait or press s to stop it.';
            return true;
          }
          if (a.confirm) state.confirm = { id: a.id, word: a.confirm, typed: '' };
          else io.run?.(a.id);
          return true;
        }
      }
      return false;
    },
  };
}
