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
import { keepJournal, persistDoneActions, retireAiOrigins, state, switchOn } from './core.js';
import { firstUnits } from './intake.js';
import { planFor } from './plan-for.js';
import { ensureRecorderOn, pageOf, tellRecorder } from './usage.js';
import { fillContext, fillOptions, fillProblem, fillTimeline, flushFrameTimeouts, logFill, logFillError, rememberFill, renderBoard, renderSite, tabMaps } from './coordinator.js';
import { assistAfterFill, noteMissingUnit, renderReport, runKit } from './fill.js';
import { fillErrorMessage, staleFill } from './fill-checks.js';
import { fillSkip, fillSkipBy, hasAgentPageEdit, tabStep } from './scope.js';
import { quoteFinished, stopNoteFor } from './report-model.js';
import { pendingAi } from './assistant.js';
import { defaultsHold } from './agent-defaults/store.js';
import { bindQuoteTab, noteTabUrl, releasePortal } from './quote-owner.js';
import {
  fillAllCandidates,
  getAttemptCooldowns,
  getLastScheduledTabId,
  pickReadyWorkspaceTabs,
  recordWorkspaceAttempt,
  scheduleWorkspaceTick,
  setTabFilling,
} from './tiled-workspace.js';

/** @import { CarrierConfig } from '../../types.js' */

/** @param {CarrierConfig} carrier @param {string} url */
const onQuoteUrl = (carrier, url) => !carrier.autoFillUrl || carrier.autoFillUrl.test(url);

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
 * @param {{ auto?: boolean | string, asked?: boolean }} [opts]
 */
async function fillTabParallel(tabId, { auto = 'page', asked = false } = {}) {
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

  const ctx = fillContext({ tabId, carrier, page, tabUrl: url, auto, overwrite: false, asked });
  ctx.active = { ...(maps.active ?? firstUnits()) };
  const started = Date.now();
  setTabFilling(tabId, { run: ctx.run, carrier: carrier.id, page, started, stopping: false });
  recordWorkspaceAttempt(tabId, page, state.tabSteps.get(tabId));
  renderBoard();

  let assistFrames = null;
  let shouldRecheck = false;
  try {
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
      state.workspaceDirty?.add(tabId);
      shouldRecheck = true;
      return;
    }

    state.layoutReadyTabs.add(tabId);
    bindQuoteTab(tabId, ctx.intake.intakeId);
    noteMissingUnit(results, ctx);
    const frames = results.map((r) => r.result).filter(Boolean);
    if (frames.some((f) => f.fields > 0 || f.actions?.length)) maps.autoPages.add(page);
    const retrying = rememberFill(frames, ctx);
    const stopped = !!state.fillingTabs?.[tabId]?.stopping && frames.some((f) => f.halted);
    renderReport(frames, { ...ctx, plan, retrying, leftOut: !!results.leftOut, stopped });
    logFill(ctx, frames, results, started, plan);
    if (frames.some((f) => f.advanced) || retrying) shouldRecheck = true;
    if (!frames.some((f) => f.halted)) assistFrames = frames;
  } catch (e) {
    if (staleFill(ctx)) return;
    maps.autoPaused = true;
    fillProblem(ctx, fillErrorMessage(ctx, e));
    logFillError(ctx, e, await fillTimeline(ctx));
  } finally {
    setTabFilling(tabId, null);
    await tellRecorder('resume', tabId);
    flushFrameTimeouts(tabId, ctx);
    keepJournal(tabId);
    renderBoard();
    if (state.tab?.id === tabId) renderSite();
    if (state.tiledOn && state.workspaceAutoRun && !state.closing) {
      scheduleWorkspaceTick(shouldRecheck ? 500 : 250);
    }
  }
  if (assistFrames && state.tab?.id === tabId && !staleFill(ctx)) {
    assistAfterFill(assistFrames, { tabId, page, carrier }, false);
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
    isStop: (carrier, page, tabId) => !!(state.stopScreens?.has(tabId) || stopNoteFor(carrier, page)),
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
    isStop: (carrier, page, tabId) => !!(state.stopScreens?.has(tabId) || stopNoteFor(carrier, page)),
    onQuoteUrl,
  });
  for (const t of targets) {
    noteTabUrl(t.tabId, t.url);
    state.workspaceDirty.delete(t.tabId);
    void fillTabParallel(t.tabId, { auto: false, asked: true });
  }
  renderBoard();
}

export { fillAllOpenQuotes, fillTabParallel, runParallelWorkspaceTick };
