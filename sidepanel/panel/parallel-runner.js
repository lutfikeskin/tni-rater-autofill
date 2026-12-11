// @ts-check
// Concurrent multi-tab fill runner for the experimental tiled workspace: runs `pagekit.fill()` in
// parallel across claimed carrier tabs in separate Chrome windows, reusing the existing tab-scoped
// helpers (`tabMaps`, `runKit`, `rememberFill`, `renderReport`, `putReport`, `keepJournal`) while
// keeping every TNI safety rule intact (quote ownership, portal holds, stop pages/steps/screens,
// state mismatch, defaults hold, never Bind/Submit).
import { carrierForUrl } from '../../src/carriers.js';
import { productOf } from '../../src/products.js';
import { stateMismatch } from '../../src/quote-state.js';
import { unitListSpecs, unitMissing, unitToAdd } from '../../src/units.js';
import { knownStep } from '../../src/usage.js';
import * as usage from '../usage-log.js';
import { inExtension } from './env.js';
import { keepJournal, persistDoneActions, persistAgentKeys, retireAiOrigins, state, switchOn } from './core.js';
import { firstUnits } from './intake.js';
import { planFor } from './plan-for.js';
import { ensureRecorderOn, pageOf, samePage, tellRecorder } from './usage.js';
import { fillContext, fillOptions, fillProblem, fillTimeline, flushFrameTimeouts, logFill, logFillError, rememberFill, renderBoard, renderDock, renderSite, stopFill, tabMaps } from './coordinator.js';
import { assistAfterFill, continuedKey, noteMissingUnit, openFillDocument, renderReport, runKit } from './fill.js';
import { fillErrorMessage, staleFill } from './fill-checks.js';
import { changeScopes, fillSkip, fillSkipBy, hasAgentPageEdit, pageEditScopes, tabStep } from './scope.js';
import { quoteFinished, stopNoteFor } from './report-model.js';
import { leftOf } from './report-rows.js';
import { pendingAi } from './assistant.js';
import { defaultsHold } from './agent-defaults/store.js';
import { bindQuoteTab, noteQuoteClick, noteTabUrl, releasePortal } from './quote-owner.js';
import { attachRecordedTab, noteParallelFill } from './dev-recording.js';
import {
  clearAttemptCooldowns,
  fillAllCandidates,
  getAttemptCooldowns,
  getLastScheduledTabId,
  pickReadyWorkspaceTabs,
  recordWorkspaceAttempt,
  scheduleWorkspaceTick,
  setTabFilling,
  setTabWatching,
  setWorkspaceAutoRun,
  stopAllParallelTabs,
  stopParallelTab,
} from './tiled-workspace.js';

/** @import { CarrierConfig } from '../../types.js' */

/** @param {CarrierConfig} carrier @param {string} url */
const onQuoteUrl = (carrier, url) => !carrier.autoFillUrl || carrier.autoFillUrl.test(url);

/** Active per-tab post-Continue signature watchers (`tabId -> { cancelled: boolean }`). */
const stepWatchers = new Map();

/** Cancels any active post-Continue step watcher for `tabId`. @param {number} tabId */
function cancelParallelWatcher(tabId) {
  const token = stepWatchers.get(tabId);
  if (token) {
    token.cancelled = true;
    stepWatchers.delete(tabId);
  }
  setTabWatching(tabId, null);
}

/** Cancels all active post-Continue step watchers across every tab. */
function cancelAllParallelWatchers() {
  for (const [id, token] of stepWatchers.entries()) {
    token.cancelled = true;
    setTabWatching(id, null);
  }
  stepWatchers.clear();
  if (state.watchingTabs && Object.keys(state.watchingTabs).length) state.watchingTabs = {};
}

/**
 * Checks whether `tabId` has an undismissed quote-state mismatch against the active intake.
 * @param {number} tabId
 */
function tabStateMismatch(tabId) {
  const qs = state.quoteStates?.get(tabId);
  if (!qs || !state.intake) return false;
  if (!stateMismatch(qs.code, state.intake.record)) return false;
  const intakeId = state.intake.intakeId ?? usage.currentSession()?.intakeId ?? null;
  return !(qs.dismissed && intakeId && qs.dismissed === intakeId);
}

/**
 * Per-tab mirror of `unitArrival` (`fill.js`) for background tiled tabs so Progressive's
 * driver/trailer/vehicle list transitions record completion in `maps.doneActions`.
 * @param {CarrierConfig} carrier
 * @param {string} from
 * @param {string} page
 * @param {any} maps
 * @param {number} tabId
 */
function noteUnitArrivalForTab(carrier, from, page, maps, tabId) {
  let changed = false;
  for (const [unitPage, listPage, list, marker] of /** @type {const} */ ([
    [carrier?.driverPage, carrier?.driverList, 'drivers', 'driverEntered'],
    [carrier?.trailerPage, carrier?.trailerList, 'trailers', 'trailerEntered'],
  ])) {
    if (!unitPage || from !== unitPage || page !== listPage) continue;
    const named = maps.unitNamed?.list === list && maps.unitNamed.page === unitPage ? maps.unitNamed : null;
    const index = named ? named.index : (maps.active?.[list] ?? 0);
    if (index != null) {
      maps.doneActions.add(`${marker}:${index}`);
      changed = true;
    }
    if (named) maps.unitNamed = null;
  }
  if (carrier?.vehicleList && page === carrier.vehicleList && carrier.vehiclePages?.includes(from)) {
    maps.doneActions.add(`vehicleReturned:${maps.active?.vehicles ?? 0}`);
    changed = true;
  }
  if (changed) persistDoneActions(tabId, maps.doneActions);
}

/**
 * Parallel counterpart of `watchNextStep` (`fill.js`) for single-URL SPA raters (AmWINS, GEICO,
 * Progressive inline steps). Polls `kit.signature()` every 150ms on `tabId` until three agreeing
 * changed reads confirm the next step arrived, then launches `fillTabParallel`. Retries Continue
 * once after ~6s when `carrier.continueRetry !== false` and pauses with a clear notice if stuck.
 * @param {CarrierConfig} carrier
 * @param {string} page
 * @param {string} before
 * @param {string | null} doneKey
 * @param {string | null} run
 * @param {any} ctx
 */
async function watchNextStepParallel(carrier, page, before, doneKey, run, ctx) {
  const tabId = ctx.tabId;
  if (!Number.isInteger(tabId)) return;
  if (!switchOn('autoFollowUps', 'auto-followups') && !switchOn('autoPages', 'auto-pages')) return;
  cancelParallelWatcher(tabId);
  const token = { cancelled: false };
  stepWatchers.set(tabId, token);
  setTabWatching(tabId, { status: 'Waiting for next step\u2026' });

  let last = null;
  let same = 0;
  let unchanged = 0;
  const retries = carrier.continueRetry !== false;
  const patience = retries ? 40 : 120;
  const maxReads = retries ? 200 : 400;

  try {
    for (let i = 0; i < maxReads; i++) {
      await new Promise((r) => setTimeout(r, 150));
      if (token.cancelled || staleFill(ctx) || !state.intake || !state.tiledOn || !state.workspaceAutoRun || state.closing || state.resetting) return;
      const maps = tabMaps(tabId);
      if (maps.autoPaused) return;
      const knownUrl = state.tabUrls.get(tabId);
      if (knownUrl && pageOf(knownUrl) !== page) return;

      let now = null;
      try {
        const results = await runKit(tabId, carrier, () => {
          const kit = globalThis.__raterKit;
          return !kit || kit.busy() ? null : kit.signature();
        }, [], [0]);
        now = results.find((r) => r.frameId === 0)?.result ?? null;
      } catch { return; }

      if (token.cancelled || staleFill(ctx) || !state.intake || !state.tiledOn || !state.workspaceAutoRun) return;
      const afterUrl = state.tabUrls.get(tabId);
      if (afterUrl && pageOf(afterUrl) !== page) return;

      same = now === last ? same + 1 : 0;
      last = now;
      const busy = !!state.fillingTabs?.[tabId] || (!!state.filling && state.fillingFor?.tabId === tabId);
      if (now != null && now !== before && same >= 2) {
        clearAttemptCooldowns(tabId);
        if (busy) {
          state.workspaceDirty?.add(tabId);
          scheduleWorkspaceTick(200);
        } else {
          void fillTabParallel(tabId, { auto: 'page' });
        }
        return;
      }

      unchanged = now != null && now === before ? unchanged + 1 : 0;
      if (retries && unchanged >= patience && doneKey && !busy && !maps.advanceRetried.has(doneKey)) {
        maps.advanceRetried.add(doneKey);
        maps.doneSteps.delete(doneKey);
        keepJournal(tabId, { dropped: [`step:${doneKey}`] });
        clearAttemptCooldowns(tabId);
        setTabWatching(tabId, { status: 'Retrying Continue\u2026', retrying: true });
        void fillTabParallel(tabId, { auto: 'page', retried: doneKey });
        return;
      }
      if (unchanged >= patience && doneKey && !busy && (!retries || maps.advanceRetried.has(doneKey))) {
        maps.autoPaused = true;
        keepJournal(tabId);
        fillProblem({ tabId, page, carrier }, "Continue didn't take: click it yourself.");
        renderBoard();
        if (!carrier.practice) {
          usage.log({ type: 'fill_error', carrier: carrier.id, page, ...(run ? { run } : {}), auto: 'page', error: 'continue did not take' });
        }
        return;
      }
    }
  } finally {
    if (stepWatchers.get(tabId) === token) {
      stepWatchers.delete(tabId);
      setTabWatching(tabId, null);
    }
  }
}

/**
 * Selects the next unit to add/fill on a multi-unit carrier page for `tabId` using only `maps`
 * (never mutating another tab's `state.active`).
 * @param {CarrierConfig} carrier
 * @param {string | null} page
 * @param {any} ctx
 * @param {any} maps
 */
async function pickUnitForTab(carrier, page, ctx, maps) {
  ctx.adding = null;
  ctx.unitsListed = false;
  ctx.unitMissing = null;
  ctx.listGaps = null;
  const record = ctx.intake?.record ?? {};
  maps.active ??= firstUnits();

  if (carrier?.unitLists?.length) {
    const specs = unitListSpecs(carrier, record);
    let seen = null;
    try {
      const frames = await runKit(ctx.tabId, carrier, (s) => {
        const kit = globalThis.__raterKit;
        if (!kit?.unitList) return null;
        return { step: kit.step?.() ?? '', forms: kit.unitFormsNow?.() ?? null, lists: s.map((x) => kit.unitList(x.selector, x.items)) };
      }, [specs.map(({ selector, items }) => ({ selector, items }))]);
      seen = frames.map((f) => f?.result).find((x) => x && Array.isArray(x.lists)) ?? null;
    } catch { seen = null; }
    if (seen && !staleFill(ctx)) {
      const next = unitToAdd(carrier, record, knownStep(carrier, seen.step), seen, { unitForms: maps.unitForms, done: maps.doneActions });
      if (next) {
        ctx.unitsListed = !!next.complete;
        const read = next.read;
        ctx.listNote = !next.complete && read && read.rows >= read.units ? `list: ${read.rows} rows for ${read.units} units, ${read.shown} shown, ${read.saved} saved by a fill` : null;
        if (next.missing?.length || next.extra) {
          const spec = carrier.unitLists.find((s) => s.steps.includes(knownStep(carrier, seen.step)));
          ctx.listGaps = { missing: next.missing ?? [], extra: next.extra ?? 0, lists: spec?.lists ?? [] };
        }
        if (next.marks.some((id) => !maps.doneActions.has(id))) {
          next.marks.forEach((id) => maps.doneActions.add(id));
          persistDoneActions(ctx.tabId, maps.doneActions);
        }
        if (next.adding) {
          ctx.adding = { ...next.adding, click: !!(ctx.settings?.autoPages || ctx.settings?.autoAdvance || ctx.asked) };
          if (next.move && maps.active[next.adding.list] !== next.adding.index) maps.active[next.adding.list] = next.adding.index;
          try { ctx.unitMissing = unitMissing(next, planFor(record, carrier, { ...maps.active, adding: { ...next.adding, click: true } })); } catch { /* ignore */ }
        }
      }
    }
  }

  /** @type {[string | undefined, 'vehicles' | 'trailers' | 'drivers', (i: number) => boolean][]} */
  const lists = [
    [carrier?.vehicleList, 'vehicles', (i) => ['lookupVin', 'addVehicle'].some((a) => maps.doneActions.has(`${a}:${i}`))],
    [carrier?.trailerList, 'trailers', (i) => maps.doneActions.has(`trailerEntered:${i}`)],
    [carrier?.driverList, 'drivers', (i) => maps.doneActions.has(`driverEntered:${i}`)],
  ];
  for (const [listPage, list, done] of lists) {
    if (!listPage || page !== listPage) continue;
    const nextIdx = (record[list] ?? []).findIndex((/** @type {any} */ _, /** @type {number} */ i) => !done(i));
    if (nextIdx >= 0 && nextIdx !== maps.active[list]) maps.active[list] = nextIdx;
  }
}

/**
 * Runs one isolated, guarded fill on `tabId` concurrently with any other tabs in `state.fillingTabs`.
 * @param {number} tabId
 * @param {{ auto?: boolean | string, asked?: boolean, retried?: string | false }} [opts]
 */
async function fillTabParallel(tabId, { auto = 'page', asked = false, retried = false } = {}) {
  if (!inExtension || !state.tiledOn || !state.intake || state.closing || state.resetting || state.newQuoteFailed) return;
  if (!Number.isInteger(tabId)) return;
  if (state.fillingTabs?.[tabId] || (state.filling && state.fillingFor?.tabId === tabId)) return;
  if (defaultsHold() || tabStateMismatch(tabId)) return;

  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const url = tab?.url;
  if (!url) return;
  noteTabUrl(tabId, url);
  const product = productOf(state.intake.record);
  const carrier = carrierForUrl(url, { product });
  if (!carrier || !onQuoteUrl(carrier, url)) return;
  const page = pageOf(url);
  if (!page || state.stopScreens?.has(tabId) || stopNoteFor(carrier, page)) return;

  const intakeId = state.intake.intakeId ?? usage.currentSession()?.intakeId ?? null;
  if (!intakeId) return;
  const owner = state.quoteOwners.get(tabId) ?? null;
  const maps = tabMaps(tabId);
  if (auto) {
    if (owner !== intakeId) return;
    if (state.portalTabs.has(tabId)) return;
    if (maps.autoPaused) return;
  } else {
    if (owner && owner !== intakeId) return;
    if (maps.autoPaused) {
      maps.autoPaused = false;
      keepJournal(tabId, { dropped: ['autoPaused'] });
    }
    releasePortal(tabId);
  }

  // Re-check lock after the async chrome.tabs.get above.
  if (state.fillingTabs?.[tabId] || (state.filling && state.fillingFor?.tabId === tabId)) return;
  cancelParallelWatcher(tabId);

  const ctx = /** @type {any} */ (fillContext({ tabId, carrier, page, tabUrl: url, auto, overwrite: false, asked }));
  if (retried) ctx.retried = retried;
  ctx.active = { ...(maps.active ?? firstUnits()) };
  const started = Date.now();
  setTabFilling(tabId, { run: ctx.run, carrier: carrier.id, page, started, stopping: false });
  recordWorkspaceAttempt(tabId, page, state.tabSteps.get(tabId));
  renderBoard();
  if (state.tab?.id === tabId) renderDock();

  let assistFrames = null;
  let shouldRecheck = false;
  let fillNoted = false;
  /** @type {{ before: string, doneKey: string | null } | null} */
  let watchStep = null;
  let delayedWakeMs = 0;
  const stopProgress = watchParallelProgress(tabId, carrier, ctx.run);

  try {
    if (state.recording && !state.recording.stopping) await attachRecordedTab(tabId, carrier);
    noteParallelFill(tabId, { on: true, what: 'fill' });
    fillNoted = true;
    await ensureRecorderOn(tabId, carrier);
    await tellRecorder('pause', tabId);
    await retireAiOrigins({ tabId, tabUrl: url, intake: ctx.intake, carrier });
    if (staleFill(ctx)) return;
    if (state.fillingTabs?.[tabId]?.stopping) {
      maps.autoPaused = true;
      fillProblem(ctx, 'You stopped the fill. Nothing was filled or clicked.', 'notice');
      return;
    }

    await pickUnitForTab(carrier, page, ctx, maps);
    if (staleFill(ctx)) return;
    ctx.active = { ...(maps.active ?? firstUnits()) };

    const freshTab = await chrome.tabs.get(tabId).catch(() => null);
    if (!freshTab?.url || pageOf(freshTab.url) !== page) {
      clearAttemptCooldowns(tabId);
      state.workspaceDirty?.add(tabId);
      shouldRecheck = true;
      return;
    }

    ctx.settings.autoAdvance = switchOn('autoAdvance', 'auto-advance');
    if (ctx.adding) ctx.adding = { ...ctx.adding, click: !!(ctx.settings.autoPages || ctx.settings.autoAdvance || ctx.asked) };
    const plan = planFor(ctx.intake.record, carrier, ctx.adding ? { ...ctx.active, adding: ctx.adding } : ctx.active);
    const skip = fillSkip(maps.agentKeys, ctx.scope, page, carrier);
    const skipBy = fillSkipBy(maps.agentKeys, page, carrier, ctx.active);
    const editedOnPage = !!auto && hasAgentPageEdit(maps, page, carrier, tabStep(carrier, tabId), { active: ctx.active });
    const options = fillOptions(
      carrier,
      { overwrite: false, skip, ...(skipBy ? { skipBy } : {}), run: ctx.run, expectPage: page },
      ctx.settings.autoAdvance && !editedOnPage,
      ctx.active,
      ctx.unitsListed,
      ctx,
    );

    const results = await runKit(tabId, carrier, (p, o) => globalThis.__raterKit?.fill(p, o), [plan, options]);
    if (staleFill(ctx)) return;
    if (results.some((r) => r.result?.pageMoved) || results.some((r) => r.frameId === 0 && r.result == null)) {
      clearAttemptCooldowns(tabId);
      state.workspaceDirty?.add(tabId);
      shouldRecheck = true;
      return;
    }

    state.layoutReadyTabs.add(tabId);
    bindQuoteTab(tabId, ctx.intake.intakeId);
    noteMissingUnit(results, ctx);
    const frames = results.map((r) => r.result).filter(Boolean);
    if (frames.some((f) => f.fields > 0 || f.actions?.length)) maps.autoPages.add(page);
    const wasUnreadRetried = !!maps.unreadRetried;
    const retrying = rememberFill(frames, ctx);
    const stopped = !!state.fillingTabs?.[tabId]?.stopping && frames.some((f) => f.halted);
    renderReport(frames, { ...ctx, plan, retrying, leftOut: !!results.leftOut, stopped });
    const doneKey = continuedKey(frames, page, carrier, ctx.active);
    if (ctx.retried && doneKey !== ctx.retried) ctx.retried = false;
    logFill(ctx, frames, results, started, plan);

    // Post-fill bookkeeping & continuation (mirrors `afterFill` in fill.js for parallel tabs).
    openFillDocument(frames, { carrier, tabUrl: url });
    if (doneKey) maps.doneSteps.add(doneKey);

    const clicked = frames.some((f) => f.actions?.some((a) => !a.failed && !a.halted));
    const advanced = frames.find((f) => f.advanced && f.signatureBefore != null);
    const moved = frames.some((f) => f.navigatedTo || f.advanced || f.halted);
    const unreadRetry = !wasUnreadRetried && !!maps.unreadRetried && frames.some((f) => f.halted && f.stepUnread);

    if (advanced && !maps.autoPaused) {
      watchStep = { before: advanced.signatureBefore, doneKey };
    } else if ((retrying || unreadRetry) && !maps.autoPaused) {
      delayedWakeMs = 1500;
    } else if (clicked && !moved && !maps.autoPaused && switchOn('autoFollowUps', 'auto-followups')) {
      delayedWakeMs = 900;
    }

    if (!frames.some((f) => f.halted)) assistFrames = frames;
  } catch (e) {
    if (staleFill(ctx)) return;
    maps.autoPaused = true;
    fillProblem(ctx, fillErrorMessage(ctx, e));
    logFillError(ctx, e, await fillTimeline(ctx));
  } finally {
    stopProgress();
    if (fillNoted) noteParallelFill(tabId, { on: false, what: 'fill', run: ctx.run, how: auto ? String(auto) : 'agent', page });
    setTabFilling(tabId, null);
    await tellRecorder('resume', tabId);
    flushFrameTimeouts(tabId, ctx);
    keepJournal(tabId);
    renderBoard();
    if (state.tab?.id === tabId) renderSite();
    if (delayedWakeMs > 0 && state.tiledOn && state.workspaceAutoRun && !state.closing) {
      setTimeout(() => {
        if (staleFill(ctx) || !state.tiledOn || !state.workspaceAutoRun || state.closing || tabMaps(tabId).autoPaused) return;
        clearAttemptCooldowns(tabId);
        state.workspaceDirty?.add(tabId);
        scheduleWorkspaceTick(50);
      }, delayedWakeMs);
    } else if (state.tiledOn && state.workspaceAutoRun && !state.closing) {
      scheduleWorkspaceTick(shouldRecheck ? 500 : 250);
    }
  }

  if (watchStep && !staleFill(ctx)) {
    void watchNextStepParallel(carrier, page, watchStep.before, watchStep.doneKey, ctx.run, ctx);
  }
  if (assistFrames && state.tab?.id === tabId && !staleFill(ctx)) {
    assistAfterFill(assistFrames, { tabId, page, carrier }, false);
  }
}

/**
 * Handles recorder messages from non-front tiled tabs that `usage.js` (`onRecorderMessage`) skips
 * because `sender.tab.id !== state.tab.id`:
 * - `agent_click` (even before quote ownership): forwards to `noteQuoteClick` so starting a quote in
 *   a non-front tiled portal window claims ownership for this intake automatically.
 * - `page_view` (owned tabs): updates `visitedPages`, clears `repeatOnReturn` actions, and records
 *   Progressive unit-list arrivals (`noteUnitArrivalForTab`).
 * - `field_changes` (owned tabs): protects agent edits in `maps.agentKeys` & `maps.agentPageEdits`,
 *   settles answered review items in `state.reports` so `report.left` drops to 0, answers the
 *   recorder (`sendResponse({ ok: true })`), and wakes the runner.
 * @param {any} msg
 * @param {chrome.runtime.MessageSender} sender
 * @param {(response?: any) => void} [sendResponse]
 */
function handleParallelMessage(msg, sender, sendResponse) {
  if (!state.tiledOn || !state.intake || msg?.ra !== 'usage') return;
  const tabId = sender?.tab?.id;
  if (!Number.isInteger(tabId) || tabId === state.tab?.id) return;
  const url = state.tabUrls.get(tabId) ?? sender.tab?.url;
  const carrier = url ? carrierForUrl(url, { product: productOf(state.intake.record) }) : null;
  if (!carrier) return;

  if (msg.event === 'agent_click') {
    noteQuoteClick(tabId, String(msg.text ?? ''), url);
    return;
  }

  const intakeId = state.intake.intakeId ?? usage.currentSession()?.intakeId ?? null;
  if (!intakeId || state.quoteOwners.get(tabId) !== intakeId) return;

  if (msg.event === 'page_view') {
    const maps = tabMaps(tabId);
    const from = msg.from ? samePage(msg.from) : null;
    const page = msg.page ? samePage(msg.page) : pageOf(url);
    if (from && page && from !== page) {
      maps.visitedPages.add(from);
      let cleared = false;
      for (const a of /** @type {any[]} */ (carrier.actions ?? [])) {
        if (!a.repeatOnReturn || ![].concat(a.page ?? []).includes(page)) continue;
        for (const id of [...maps.doneActions]) {
          if (id === a.id || id.startsWith(`${a.id}:`)) {
            maps.doneActions.delete(id);
            cleared = true;
          }
        }
      }
      if (cleared) persistDoneActions(tabId, maps.doneActions);
      if (carrier.trailerPage || carrier.driverPage || carrier.vehicleList) {
        noteUnitArrivalForTab(carrier, from, page, maps, tabId);
      }
    }
    return;
  }

  if (msg.event === 'field_changes' && Array.isArray(msg.changes)) {
    const byAgent = msg.changes.filter((/** @type {any} */ c) => c?.agent);
    const page = msg.page ? samePage(msg.page) : pageOf(url);
    const step = (msg.step ? knownStep(carrier, msg.step) : null) ?? state.tabSteps.get(tabId);
    if (byAgent.length && page) {
      const maps = tabMaps(tabId);
      maps.agentPageEdits ??= new Set();
      for (const scope of pageEditScopes(page, carrier, step, msg.forms, { active: maps.active, bound: maps.unitForms, shown: maps.unitShown })) {
        maps.agentPageEdits.add(scope);
      }
      for (const scope of changeScopes(page, carrier, step, msg.forms, { active: maps.active, bound: maps.unitForms })) {
        const keys = maps.agentKeys.get(scope) ?? new Set();
        byAgent.forEach((/** @type {any} */ c) => { if (c.key) keys.add(c.key); });
        maps.agentKeys.set(scope, keys);
      }
      persistAgentKeys(tabId, maps.agentKeys);
      keepJournal(tabId);

      // Settle answered items on this tab's current report so the board/inbox & runner see progress.
      const answered = byAgent.filter((/** @type {any} */ c) => c.after !== '');
      if (answered.length) {
        let latest = null;
        for (const r of state.reports.values()) {
          if (r.tabId !== tabId || r.page !== page) continue;
          if (step && r.step && r.step !== step) continue;
          if (!latest || (r.at ?? 0) >= (latest.at ?? 0)) latest = r;
        }
        if (latest?.list?.length) {
          let settledAny = false;
          for (const item of latest.list) {
            if (item.type !== 'need' || item.settled === 'answered') continue;
            const change = answered.findLast((/** @type {any} */ c) => c.key === item.key);
            if (change) {
              item.settled = 'answered';
              if (change.after) item.value = change.after;
              settledAny = true;
            }
          }
          if (settledAny) {
            const counts = leftOf(latest.list);
            latest.left = counts.left;
            latest.otherLeft = counts.otherLeft;
          }
        }
      }

      clearAttemptCooldowns(tabId);
      if (switchOn('autoFollowUps', 'auto-followups')) {
        state.workspaceDirty?.add(tabId);
        scheduleWorkspaceTick(600);
      }
      renderBoard();
    }
    sendResponse?.({ ok: true });
  }
}

/**
 * Launches concurrent fills on every claimed tab currently ready to advance (without blocking one
 * carrier on another).
 */
async function runParallelWorkspaceTick() {
  if (!inExtension || !state.tiledOn || !state.workspaceAutoRun || !state.intake || state.closing || state.resetting || state.newQuoteFailed || state.settingsOpen || defaultsHold()) return;
  const intakeId = state.intake.intakeId ?? usage.currentSession()?.intakeId ?? null;
  const product = productOf(state.intake.record);
  const doneOf = (/** @type {number} */ tabId) => (tabId === state.tab?.id ? state.doneActions : state.tabSessions.get(tabId)?.doneActions ?? new Set());
  const { ready, activeInFlight } = pickReadyWorkspaceTabs({
    intakeId,
    product,
    owners: state.quoteOwners,
    portals: state.portalTabs,
    urls: state.tabUrls,
    reports: state.reports.values(),
    tabSteps: state.tabSteps,
    stopScreens: state.stopScreens,
    tabSessions: state.tabSessions,
    frontTabId: state.tab?.id,
    frontSession: { autoPaused: state.autoPaused },
    dirtyTabs: state.workspaceDirty,
    lastTabId: getLastScheduledTabId(),
    fillingTabs: state.fillingTabs,
    frontFillingTabId: state.filling ? state.fillingFor?.tabId ?? state.tab?.id ?? null : null,
    cooldowns: getAttemptCooldowns(),
    pageOf,
    aiWaiting: (tabId, page, url) => pendingAi(tabId, page, url).length,
    finished: (carrier, report, page, step, tabId) => quoteFinished(carrier, report, page, step, doneOf(tabId)),
    isStop: (carrier, page, tabId) => !!(state.stopScreens?.has(tabId) || stopNoteFor(carrier, page, undefined, tabId)),
    onQuoteUrl,
  });

  for (const item of ready) {
    state.workspaceDirty.delete(item.tabId);
    // Fire without awaiting: Chrome executes each tab's fill in its own renderer process simultaneously.
    void fillTabParallel(item.tabId, { auto: item.mode === 'follow-up' ? 'follow-up' : 'page' });
  }
  if (!ready.length && activeInFlight) scheduleWorkspaceTick(1500);
}

/**
 * "Fill all" button: finds every open Chrome tab currently on a carrier quote page for this client
 * (owned by this intake or unowned; never another client's quote, never portal home pages, never
 * stop pages) and launches concurrent fills on all of them at once.
 */
async function fillAllOpenQuotes() {
  if (!inExtension || !state.tiledOn || !state.intake || state.closing || state.resetting || state.newQuoteFailed || defaultsHold()) return;
  const intakeId = state.intake.intakeId ?? usage.currentSession()?.intakeId ?? null;
  const product = productOf(state.intake.record);
  const tabs = await chrome.tabs.query({}).catch(() => []);
  const targets = fillAllCandidates({
    tabs,
    intakeId,
    product,
    owners: state.quoteOwners,
    portals: state.portalTabs,
    stopScreens: state.stopScreens,
    fillingTabs: state.fillingTabs,
    frontFillingTabId: state.filling ? state.fillingFor?.tabId ?? state.tab?.id ?? null : null,
    pageOf,
    isStop: (carrier, page, tabId) => !!(state.stopScreens?.has(tabId) || stopNoteFor(carrier, page, undefined, tabId)),
    onQuoteUrl,
  });
  for (const t of targets) {
    noteTabUrl(t.tabId, t.url);
    state.workspaceDirty.delete(t.tabId);
    clearAttemptCooldowns(t.tabId);
    void fillTabParallel(t.tabId, { auto: false, asked: true });
  }
  renderBoard();
}

/**
 * Lightweight live-phase poller for one concurrently filling tab so the board row (and dock when in
 * front) shows what pagekit is doing (Reading the page, Waiting for the premium, Clicking Continue,
 * judged/seen progress) instead of a static "Filling…" label.
 * @param {number} tabId
 * @param {CarrierConfig} carrier
 * @param {string} run
 */
function watchParallelProgress(tabId, carrier, run) {
  if (!inExtension) return () => {};
  let busy = false;
  let lastKey = '';
  const timer = setInterval(async () => {
    const cur = state.fillingTabs?.[tabId];
    if (!cur || cur.run !== run || cur.stopping) { clearInterval(timer); return; }
    if (busy) return;
    busy = true;
    try {
      const frames = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        world: carrier?.world === 'MAIN' ? 'MAIN' : 'ISOLATED',
        injectImmediately: true,
        func: () => globalThis.__raterKit?.progress?.({}) ?? null,
      });
      const latest = state.fillingTabs?.[tabId];
      if (!latest || latest.run !== run || latest.stopping) return;
      const top = frames.find((x) => x.frameId === 0)?.result;
      const phase = top ? top.phase ?? null : frames.find((x) => x.result?.phase)?.result?.phase ?? null;
      const count = frames.reduce((n, x) => ({
        judged: n.judged + (Number(x.result?.judged) || 0),
        seen: n.seen + (Number(x.result?.seen) || 0),
        filled: n.filled + (Array.isArray(x.result?.rows) ? x.result.rows.filter((/** @type {any} */ r) => !r.otherStep).length : 0),
      }), { judged: 0, seen: 0, filled: 0 });
      const key = `${phase?.name ?? ''}|${phase?.what ?? ''}|${count.judged}|${count.seen}|${count.filled}`;
      if (key === lastKey) return;
      lastKey = key;
      setTabFilling(tabId, { ...latest, phase, filled: count.filled, judged: count.judged, seen: count.seen });
    } catch { /* navigating */ } finally {
      busy = false;
    }
  }, 600);
  return () => clearInterval(timer);
}

/**
 * Stops one tab's parallel fill or SPA step watcher and pauses automatic filling on that tab until
 * the agent explicitly resumes it (per-row Resume/Fill, Fill all, or dock Fill).
 * @param {number} tabId
 */
async function stopTabWorkspace(tabId) {
  cancelParallelWatcher(tabId);
  const maps = tabMaps(tabId);
  if (!maps.autoPaused) {
    maps.autoPaused = true;
    keepJournal(tabId);
  }
  const jobs = [];
  if (inExtension && state.fillingTabs?.[tabId]) jobs.push(stopParallelTab(tabId, runKit));
  if (inExtension && state.filling && state.fillingFor?.tabId === tabId) jobs.push(stopFill());
  renderBoard();
  renderDock();
  if (jobs.length) await Promise.allSettled(jobs);
  renderBoard();
  renderDock();
}

/**
 * Stops every running rater fill (parallel + front), cancels all SPA watchers, pauses each affected
 * tab, and turns Auto-run off.
 */
async function stopAllWorkspace() {
  setWorkspaceAutoRun(false);
  const ids = new Set([
    ...Object.keys(state.fillingTabs ?? {}).map(Number).filter(Number.isInteger),
    ...Object.keys(state.watchingTabs ?? {}).map(Number).filter(Number.isInteger),
  ]);
  cancelAllParallelWatchers();
  for (const id of ids) {
    const maps = tabMaps(id);
    if (!maps.autoPaused) {
      maps.autoPaused = true;
      keepJournal(id);
    }
  }
  const jobs = [];
  if (inExtension) jobs.push(stopAllParallelTabs(runKit));
  if (inExtension && state.filling && state.fillingFor && !state.fillingFor.stopping) jobs.push(stopFill());
  renderBoard();
  renderDock();
  if (jobs.length) await Promise.allSettled(jobs);
  renderBoard();
  renderDock();
}

/**
 * Manually fills or resumes a single rater tab from its board row.
 * @param {number} tabId
 */
async function fillSingleTabParallel(tabId) {
  if (!inExtension || !state.tiledOn || !state.intake || state.closing || state.resetting || state.newQuoteFailed || defaultsHold()) return;
  if (!Number.isInteger(tabId)) return;
  if (state.fillingTabs?.[tabId] || (state.filling && state.fillingFor?.tabId === tabId)) return;
  clearAttemptCooldowns(tabId);
  state.workspaceDirty?.delete(tabId);
  await fillTabParallel(tabId, { auto: false, asked: true });
}

export {
  cancelAllParallelWatchers,
  cancelParallelWatcher,
  fillAllOpenQuotes,
  fillSingleTabParallel,
  fillTabParallel,
  handleParallelMessage,
  noteUnitArrivalForTab,
  runParallelWorkspaceTick,
  stopAllWorkspace,
  stopTabWorkspace,
  watchNextStepParallel,
};
