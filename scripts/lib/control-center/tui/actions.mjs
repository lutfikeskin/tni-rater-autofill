import { paint, split, text, truncate, wrap } from 'tui';
import { clock, runProgress } from '../../../control-center/format.js';
import { inks, card } from './primitives.mjs';

/** @typedef {import('tui').Frame} Frame */
/** @typedef {import('tui').Rect} Rect */

/** The commands grouped as the screen lists them: reads, then this computer, then outside. */
export const ordered = (/** @type {any} */ s) =>
  [...(s?.actions ?? [])].sort(
    (a, b) =>
      ['reads', 'local', 'remote'].indexOf(a.reach) - ['reads', 'local', 'remote'].indexOf(b.reach),
  );

/**
 * @param {{state: {action: number}, motion: boolean, now: () => number}} context
 */
export function createActions({ state, motion, now }) {
  // ——— actions ———
  return function actions(/** @type {Frame} */ frame, /** @type {Rect} */ r, /** @type {any} */ s) {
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
        text(
          frame,
          li.x + 1,
          y++,
          a.reach === 'reads'
            ? 'READS ONLY'
            : a.reach === 'local'
              ? 'WRITES THIS COMPUTER'
              : 'CHANGES SOMETHING OUTSIDE · asks a word',
          a.reach === 'remote' ? k.warnBold : k.faint,
          li,
        );
      }
      if (y >= li.y + li.rows) return;
      const on = i === state.action;
      if (on) paint(frame, { x: li.x, y, columns: li.columns, rows: 1 }, k.raisedFill);
      text(frame, li.x, y, on ? '▌' : ' ', on ? k.raised.brandBold : k.faint, li);
      text(
        frame,
        li.x + 2,
        y,
        truncate(a.label, li.columns - 4),
        on ? k.selected : a.reach === 'remote' ? k.warn : k.text,
        li,
      );
      y++;
    });
    const sel = list[state.action];
    if (sel && y + 2 < li.y + li.rows) {
      wrap(sel.does, li.columns - 2)
        .slice(0, li.y + li.rows - y - 1)
        .forEach((l, i) => text(frame, li.x + 1, y + 1 + i, l, k.muted, li));
    }
    const runs = s.runs ?? [];
    const run = runs[0];
    const oi = card(
      frame,
      outR,
      run
        ? `${run.label} · ${run.status}${run.code !== null && run.code !== undefined ? ` · exit ${run.code}` : ''}`
        : 'Output',
      run?.status === 'failed' ? 'bad' : run?.status === 'running' ? 'hot' : '',
    );
    if (!run) {
      text(frame, oi.x + 1, oi.y, 'Nothing run yet. Pick a command and press Enter.', k.muted, oi);
      return;
    }
    progressBar(frame, oi.x + 1, oi.y, oi.columns - 2, run, oi);
    const out = { x: oi.x, y: oi.y + 3, columns: oi.columns, rows: Math.max(0, oi.rows - 3) };
    const lines = (run.tail ?? []).flatMap((/** @type {string} */ l) =>
      wrap(l || ' ', out.columns - 2),
    );
    lines
      .slice(-out.rows)
      .forEach((/** @type {string} */ l, i) =>
        text(
          frame,
          out.x + 1,
          out.y + i,
          l,
          l.startsWith('$ ') ? k.brandBold : /\b(error|failed|refus)/i.test(l) ? k.bad : k.text,
          out,
        ),
      );
  };

  /**
   * A run's bar on one row, a segment a step (done ones full, the running one with a block that
   * slides along it, a failed one red), and on the next its sentence and time.
   */
  function progressBar(
    /** @type {Frame} */ frame,
    /** @type {number} */ x,
    /** @type {number} */ y,
    /** @type {number} */ width,
    /** @type {any} */ run,
    /** @type {Rect} */ clip,
  ) {
    const k = inks(frame);
    const p = runProgress(run);
    const gap = p.steps > 1 ? 1 : 0;
    const segW = Math.max(1, Math.floor((width - gap * (p.steps - 1)) / p.steps));
    for (let i = 0; i < p.steps; i++) {
      const n = i + 1;
      const sx = x + i * (segW + gap);
      // The last segment takes what the division left, so the bar ends at the card's edge.
      const w = n === p.steps ? Math.max(1, x + width - sx) : segW;
      const state = p.segment(n, 'todo');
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
    text(
      frame,
      x,
      y + 1,
      truncate(p.text, Math.max(0, width - time.length - 2)),
      run.status === 'failed' ? k.bad : run.status === 'running' ? k.strong : k.muted,
      clip,
    );
    text(frame, x + width - time.length, y + 1, time, k.muted, clip);
  }
}
