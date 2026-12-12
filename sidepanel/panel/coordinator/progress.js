// Track active frames and stop unanswered fills.
import { inExtension } from '../env.js';
import { $ } from '../core/controls.js';
import { noteFrameTimeout } from '../core/frames.js';
import { state } from '../core/state.js';
import { worldFor } from '../fill/kit.js';
import { QUIET_MS } from '../live.js';
import { fillEnded, fillRunning } from '../fill-watch.js';

/**
 * @param {{
 *   renderSteps: () => void,
 * }} actions
 */
export function fillProgress({ renderSteps }) {
  // While a fill runs: the answers in so far, read from the page every half second (pagekit
  // progress), listed as they go in (the live list, live-view.jsx) and counted in step 2 and the dock. Each frame sends
  // only the rows after those the panel has from its list (`seen`, by the frame's list); a reading
  // still under way skips the next. One the page hasn't answered for UNANSWERED_MS (a message box
  // open on it holds its scripts, or a frame is stuck) is said in the dock and the list
  // (`unanswered`); nothing is done to the page, and the fill goes on once it answers. Returns what
  // stops the reading.
  // The items the fill has judged so far come with them (pagekit progress `items`: what is left for the
  // agent above the fill's cursor, one snapshot a round, sent only when the panel doesn't have that
  // round's), each frame's latest kept, and listed with the answers in the page's order (liveEntries).
  const UNANSWERED_MS = 5000;
  function watchFill(ctx) {
    if (!inExtension) return () => {};
    // Said to the service worker while it runs, so it is stopped if this panel goes away meanwhile
    // (fill-watch.js; audit 2026-11-07, UX-03).
    fillRunning(ctx.run, ctx.tabId, worldFor(ctx.carrier));
    const lists = new Map();
    // Each frame's latest items (pagekit `itemsAt`, the round's snapshot, and its list).
    const judged = new Map();
    let reading = null;
    const timer = setInterval(async () => {
      if (state.fillingFor?.run !== ctx.run) { clearInterval(timer); return; }
      // A quiet automatic fill that has gone on a while is said as a fill from now (fillShown).
      const quiet = state.fillingFor;
      if (quiet.auto && !quiet.shown && Date.now() - (quiet.started ?? 0) >= QUIET_MS) {
        state.fillingFor = { ...quiet, shown: true };
        renderSteps();
      }
      if (reading != null) {
        if (Date.now() - reading >= UNANSWERED_MS && !state.fillingFor.unanswered) {
          state.fillingFor = { ...state.fillingFor, unanswered: true };
          renderSteps();
        }
        return;
      }
      reading = Date.now();
      let frames;
      try {
        const seen = Object.fromEntries([...[...lists].map(([list, rows]) => [list, rows.length]), ...[...judged].map(([frame, x]) => [`items@${frame}`, x.at])]);
        // At once (`injectImmediately`): a frame still loading holds no call of Chrome's then (framesReady),
        // so the list goes on while one never loads, and only a page whose scripts are held is unanswered.
        frames = await chrome.scripting.executeScript({ target: { tabId: ctx.tabId, allFrames: true }, world: worldFor(ctx.carrier), injectImmediately: true,
          func: (s) => globalThis.__raterKit?.progress?.(s) ?? null, args: [seen] });
      } catch { return; /* the page is navigating */ } finally { reading = null; }
      const f = state.fillingFor;
      if (f?.run !== ctx.run) return;
      const answered = !!f.unanswered;
      // What the kit is doing between answers (pagekit `phase`: reading the page, waiting for it, a
      // helper's response, the premium, Continue): the top frame's while its fill runs (null while it
      // answers), else the first other frame's that says. Progressive's hidden frame, loaded with an
      // earlier page, reads it as every fill begins (the review of PR #170).
      const top = frames.find((x) => x.frameId === 0)?.result;
      const phase = top ? top.phase ?? null : frames.find((x) => x.result?.phase)?.result.phase ?? null;
      // Frames in the page's order (the top frame first), for listing their rows and items in turn.
      const order = frames.map((x) => x.result?.frame).filter(Boolean);
      for (const { result } of frames) {
        if (!result?.list) continue;
        // A list the frame has rewritten (an answer given again) comes whole (`since` 0), as a new one.
        const had = result.since ? lists.get(result.list) ?? [] : [];
        if (!result.since) for (const list of lists.keys()) if (list.startsWith(`${result.frame}:`)) lists.delete(list);
        lists.set(result.list, [...had.slice(0, result.since), ...result.rows.map((x) => ({ ...x, frame: result.frame }))]);
        if (Array.isArray(result.items)) judged.set(result.frame, { at: result.itemsAt, list: result.items.map((x) => ({ ...x, frame: result.frame })) });
      }
      // This step's answers only: another step's hidden fields filled again (otherStep) aren't its.
      const rows = [...lists.values()].flat().filter((x) => !x.otherStep);
      const itemsKey = [...judged].map(([frame, x]) => `${frame}@${x.at}`).join('|');
      const phaseKey = phase ? `${phase.name}|${phase.what ?? ''}` : '';
      // How far the fill has got (LIVE-08): the frames' questions judged and fields read, summed.
      const count = frames.reduce((n, x) => ({ judged: n.judged + (Number(x.result?.judged) || 0), seen: n.seen + (Number(x.result?.seen) || 0) }), { judged: 0, seen: 0 });
      const countKey = `${count.judged}/${count.seen}`;
      if (!answered && phaseKey === (f.phaseKey ?? '') && countKey === (f.countKey ?? '') && itemsKey === (f.itemsKey ?? '') && rows.length === f.filled && rows.every((x, i) => f.rows[i] === x)) return;
      // A new fillingFor, not a change in place: the live list (live-view.jsx) redraws on the assignment.
      state.fillingFor = { ...f, unanswered: false, filled: rows.length, rows, items: [...judged.values()].flatMap((x) => x.list), itemsKey,
        ...(order.length ? { frames: order } : {}), phase, phaseKey, count, countKey };
      renderSteps();
    }, 500);
    return () => { clearInterval(timer); fillEnded(ctx.run); };
  }

  // Step 2's Stop: halts the running fill in every frame of its tab (pagekit stop), as an agent edit
  // does. What is in stays; nothing more is filled or clicked, Continue included.
  async function stopFill() {
    const f = state.fillingFor;
    if (!f || f.stopping) return;
    state.fillingFor = { ...f, stopping: true };
    /** @type {*} */ ($('fill-stop')).disabled = true;
    renderSteps();
    f.onStop?.();
    // At once (`injectImmediately`), so Stop reaches every frame while one is still loading (framesReady).
    const send = (target) => chrome.scripting.executeScript({ target, world: worldFor(f.carrier), injectImmediately: true,
      func: (run) => globalThis.__raterKit?.stop?.(run) ?? false, args: [f.run] });
    try {
      // With the fill's run id: a fill that hasn't begun in a frame yet halts as it starts there.
      // Bounded so a stuck child frame never prevents Stop from unwinding the panel.
      if (typeof setTimeout === 'function') {
        let timer;
        const timed = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), 2000); });
        const res = await Promise.race([send({ tabId: f.tabId, allFrames: true }), timed]);
        clearTimeout(timer);
        if (res === 'timeout') noteFrameTimeout(f.tabId, 'stop');
        if (res === 'timeout') await Promise.race([send({ tabId: f.tabId, frameIds: [0] }), new Promise((r) => setTimeout(r, 1000))]).catch(() => {});
      } else {
        await send({ tabId: f.tabId, allFrames: true });
      }
    } catch { /* the page is navigating: the fill ends anyway */ }
  }

  return { watchFill, stopFill };
}
