// Execute a page-kit operation in the carrier's world and recover missing frames.
/** @import { CarrierConfig, KitFrameResult } from '../../../types.js' */
import { state } from '../core/state.js';
import { framesReady, noteFrameTimeout } from '../core/frames.js';

// Carriers whose widgets live in the page's own JavaScript (ExtJS) need the MAIN world.
/** @param {CarrierConfig | null} carrier @returns {'MAIN' | 'ISOLATED'} */
const worldFor = (carrier) => (carrier?.world === 'MAIN' ? 'MAIN' : 'ISOLATED');

/**
 * Puts the kit into the frames named.
 * @param {number} tabId @param {CarrierConfig} carrier @param {number[]} frameIds
 * @returns {Promise<chrome.scripting.InjectionResult<unknown>[]>} the engine's own injection, by frame
 */
async function injectKit(tabId, carrier, frameIds) {
  const target = { tabId, frameIds };
  // The buttons the kit presses, clicked from the page's own world (`pressInPage`: GEICO, W43-44).
  if (carrier?.pressInPage) await chrome.scripting.executeScript({ target, world: 'MAIN', files: ['src/content/page-press.js'] });
  // The carrier's page adapter (its own widgets: src/content/carriers/) goes in before the engine,
  // which the package builds from src/kit/ into src/content/pagekit.js (scripts/lib/kit.mjs).
  const adapter = carrier?.pageAdapter ? [carrier.pageAdapter] : [];
  return chrome.scripting.executeScript({ target, world: worldFor(carrier), files: ['src/content/field-key.js', ...adapter, 'src/content/pagekit.js'] });
}

// The kit a frame holds (`version:build`), or null where it has none (a new document). It runs in
// the page on its own, so it uses nothing from here.
const kitIn = () => (globalThis.__raterKit ? `${globalThis.__raterKit?.version}:${globalThis.__raterKit?.build}` : null);
// This extension's kit as a frame reports it once put in (kitIn), learned from the panel's first
// injection: a frame holding another (an earlier build's, left by an extension reload or update)
// gets this one.
const kitBuild = { now: /** @type {string | null} */ (null) };

/**
 * Runs `func` in the tab's frames (or those named), the kit put in first only where a frame lacks
 * this build of it (audit 2026-11-07, FLOW-10, LIVE-03: the 211 KB kit went into every frame before
 * every call, every 150 ms while a Continue's next step drew). A frame whose document was replaced
 * between that check and the call (its result null, the kit not in it) gets the kit, and the call
 * once more there.
 * The call is typed by its arguments: `func` is the function injected, its parameters are the
 * `args` passed (the kit method it calls, `globalThis.__raterKit?.name(...)`, checks them against
 * RaterKit in types.js), and each frame's `result` is what it returns, or null where it had no kit.
 * @template {unknown[]} A
 * @template R
 * @param {number} tabId
 * @param {CarrierConfig} carrier
 * @param {(...args: A) => R} func  run in each frame, once the kit is in it
 * @param {[...A]} [args]
 * @param {number[]} [frameIds]
 * @returns {Promise<KitFrameResult<R>[] & { leftOut?: boolean }>}
 */
// The kit is injected by one executeScript and called by a second, so a tab that navigated between
// the two has none: every call of the panel's is optional (`globalThis.__raterKit?.name(...)`), and a
// frame without the kit answers null rather than throwing on the carrier's page (audit 2026-11-07,
// QA-03; sidepanel-safety holds every call to it). A fill whose top frame had no kit is a page that
// moved on (fillPage, autoFill).
async function runKit(tabId, carrier, func, args = /** @type {[...A]} */ (/** @type {unknown} */ ([])), frameIds) {
  const world = worldFor(carrier);
  const timed = (p, ms) => (typeof setTimeout !== 'function' ? p : new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('kit timeout')), ms);
    Promise.resolve(p).then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  }));
  // Every frame, less those whose document hasn't loaded and isn't waited for (framesReady).
  let loaded = frameIds ? null : await framesReady(tabId);
  let target = { tabId, ...(frameIds ? { frameIds } : loaded ? { frameIds: loaded } : { allFrames: true }) };
  // Chrome refuses a call that names a frame its tab no longer has ("No frame with id"), before it
  // runs anywhere, where one made in every frame just has one frame less. The frames named here
  // (framesReady) are read again then, once.
  const frameGone = (e) => !!loaded && /No frame with id/i.test(String(e?.message));
  const reread = async () => { loaded = await framesReady(tabId); target = { tabId, ...(loaded ? { frameIds: loaded } : { allFrames: true }) }; };
  let held;
  try {
    held = await timed(chrome.scripting.executeScript({ target, world, func: kitIn }), 4000).catch(async (e) => {
      if (!frameGone(e)) throw e;
      await reread();
      return timed(chrome.scripting.executeScript({ target, world, func: kitIn }), 4000);
    });
  } catch (e) {
    // A frame that stopped answering since it was read (framesReady) would hold the call for good:
    // the top frame alone then, so the quote page still fills instead of staying on "Reading the page".
    if (frameIds || e?.message !== 'kit timeout') throw e;
    // Said in the usage log with the tab's next fill (noteFrameTimeout), as the injection's below.
    noteFrameTimeout(tabId, 'kit check');
    target = { tabId, frameIds: [0] };
    held = await timed(chrome.scripting.executeScript({ target, world, func: kitIn }), 4000);
  }
  const missing = held.filter((r) => kitBuild.now == null || r.result !== kitBuild.now).map((r) => r.frameId);
  // The documents known to hold this kit, by the id Chrome gives each.
  const ready = new Set(held.filter((r) => !missing.includes(r.frameId)).map((r) => r.documentId));
  if (missing.length) {
    let injected;
    try {
      injected = await timed(injectKit(tabId, carrier, missing), 4000);
    } catch (e) {
      if (frameIds || e?.message !== 'kit timeout' || !missing.includes(0)) throw e;
      noteFrameTimeout(tabId, 'kit injection');
      target = { tabId, frameIds: [0] };
      injected = await timed(injectKit(tabId, carrier, [0]), 4000);
    }
    for (const r of injected) ready.add(r.documentId);
    const checkFrames = 'frameIds' in target ? target.frameIds : missing;
    if (kitBuild.now == null) kitBuild.now = (await timed(chrome.scripting.executeScript({ target: { tabId, frameIds: checkFrames }, world, func: kitIn }), 4000)).find((r) => r.result)?.result ?? null;
  }
  const exec = chrome.scripting.executeScript({ target, world, func, args }).catch(async (e) => {
    if (!frameGone(e)) throw e;
    await reread();
    return chrome.scripting.executeScript({ target, world, func, args });
  });
  // Only a call carrying the active fill's run ID gets the Stop deadline.
  const options = /** @type {{run?: unknown}} */ (args?.[1]);
  const runId = options?.run;
  const active = runId && typeof state !== 'undefined' && state.fillingFor?.run === runId ? state.fillingFor : null;
  let results;
  if (active && typeof setTimeout === 'function') {
    const STOP_ABORT = Symbol('stop-abort');
    let graceTimer;
    const stopRace = new Promise((resolve) => {
      const arm = () => { if (!graceTimer) graceTimer = setTimeout(() => resolve(STOP_ABORT), 3000); };
      if (active.stopping) arm();
      else {
        const prev = active.onStop;
        active.onStop = () => { prev?.(); arm(); };
      }
    });
    const out = await Promise.race([exec, stopRace]);
    clearTimeout(graceTimer);
    if (out === STOP_ABORT) {
      // The call is left to end by itself. What the page's fill put in never reaches the panel, so
      // no report is made up in its place: the fill ends as one that failed, said and logged as a
      // Stop the page didn't answer (fillErrorMessage), with none of a finished fill's bookkeeping.
      exec.catch(() => {});
      throw Object.assign(new Error('stop unanswered: the fill’s call did not return within 3 s of Stop'), { stopUnanswered: true });
    }
    results = out;
  } else {
    results = await exec;
  }
  // A frame of the page this call left out (framesReady, or the top frame alone after a timeout):
  // said on what it returns (`leftOut`), so a fill's report tells the agent that part of the page
  // wasn't read or filled.
  const leftOut = !frameIds && 'frameIds' in target;
  const said = (list) => (leftOut ? Object.assign(list, { leftOut: true }) : list);
  const again = results.filter((r) => r.documentId && !ready.has(r.documentId) && r.result == null).map((r) => r.frameId);
  if (!again.length) return said(results);
  await timed(injectKit(tabId, carrier, again), 4000);
  const retried = await chrome.scripting.executeScript({ target: { tabId, frameIds: again }, world, func, args });
  return said(results.map((r) => retried.find((x) => x.frameId === r.frameId) ?? r));
}

export { runKit, worldFor };
