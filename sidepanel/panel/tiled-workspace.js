// @ts-check
// Experimental multi-rater workspace (tiled Chrome windows + round-robin runner + unified inbox):
// gated behind a developer/unpacked setting (off by default; hidden in agents' store builds until
// TILED_RELEASED_TO_AGENTS is turned on). Keeps every TNI safety rule intact: opened portal windows
// stay held by quote-owner.js (no sign-in or quote start by itself), fills reuse the single guarded
// fill lock via tabSessions so no two fills race, and answers from the unified inbox go through the
// same guarded agentAnswer / lookRight / AI-approve paths.
import { carrierForUrl } from '../../src/carriers.js';
import { productOf } from '../../src/products.js';
import { knownStep } from '../../src/usage.js';
import * as usage from '../usage-log.js';
import { inExtension, popped } from './env.js';
import { state } from './core.js';

/** @import { Board, BoardRow } from './rater-board.js' */

/** Never exposed in agents' Chrome Web Store builds until TNI approves the feature. */
const TILED_RELEASED_TO_AGENTS = false;
const TILED_STORAGE_KEY = 'experimentalTiledWorkspace';

/** @typedef {{ left: number, top: number, width: number, height: number }} WindowRect */
/** @typedef {{ panel: WindowRect, tiles: WindowRect[] }} TileLayout */
/** @typedef {{ tabId: number, mode: 'page' | 'follow-up', page: string | null }} WorkspaceNext */
/** @typedef {{ run: string, carrier: string, page: string | null, started: number, stopping: boolean, phase?: { name: string, what?: string } | null, filled?: number, judged?: number, seen?: number }} TabFillEntry */
/** @typedef {{ status: string, retrying?: boolean }} TabWatchEntry */
/**
 * @typedef {{
 *   id: string, kind: 'need' | 'look-right' | 'ai-approve',
 *   carrier: string, carrierName: string, logo: string,
 *   tabId: number, page: string | null, stepLabel: string | null, front: boolean,
 *   label?: string, why?: string, rec?: any, pickable?: boolean, options?: string[],
 *   pressed?: string | null, aiPick?: string | null, pending?: boolean,
 *   note?: { text: string, bad?: boolean } | null, markable?: boolean, showable?: boolean,
 *   canContinue?: boolean, aiCount?: number
 * }} InboxItem
 * @typedef {{ items: InboxItem[], count: number }} WorkspaceInbox
 */

const memory = { enabled: false };
const tiledStore = inExtension && globalThis.chrome?.storage?.local
  ? {
      get: async () => (await chrome.storage.local.get(TILED_STORAGE_KEY))[TILED_STORAGE_KEY],
      set: (/** @type {boolean} */ v) => chrome.storage.local.set({ [TILED_STORAGE_KEY]: v }),
    }
  : { get: async () => memory.enabled, set: async (/** @type {boolean} */ v) => { memory.enabled = v; } };

/**
 * Whether this build may turn on the experimental tiled workspace.
 * @param {string} channel
 */
const tiledAvailableFor = (channel) => (channel === 'store' ? TILED_RELEASED_TO_AGENTS : true);

/**
 * Whether the experimental tiled workspace is active for this build and stored setting.
 * @param {string} channel
 * @param {unknown} stored
 */
const tiledEnabledFor = (channel, stored) => tiledAvailableFor(channel) && stored === true;

/**
 * Computes side-by-side window bounds: a left strip for the popped-out panel, and the remaining
 * monitor width divided evenly across `count` rater windows. When the monitor is narrower than
 * `count * minTileWidth`, tiles cascade cleanly inside the remaining width without overflowing.
 * @param {{ availLeft?: number, availTop?: number, availWidth?: number, availHeight?: number }} screen
 * @param {number} count
 * @param {{ panelWidth?: number, minTileWidth?: number }} [opts]
 * @returns {TileLayout}
 */
function tileBounds(screen, count, { panelWidth = 420, minTileWidth = 360 } = {}) {
  const left0 = Math.round(Number.isFinite(screen?.availLeft) ? /** @type {number} */ (screen.availLeft) : 0);
  const top0 = Math.round(Number.isFinite(screen?.availTop) ? /** @type {number} */ (screen.availTop) : 0);
  const totalW = Math.max(640, Math.round(Number.isFinite(screen?.availWidth) ? /** @type {number} */ (screen.availWidth) : 1440));
  const totalH = Math.max(480, Math.round(Number.isFinite(screen?.availHeight) ? /** @type {number} */ (screen.availHeight) : 900));
  const panelW = Math.min(Math.max(320, Math.round(panelWidth)), Math.max(320, Math.floor(totalW * 0.34)));
  const panel = { left: left0, top: top0, width: panelW, height: totalH };
  const n = Math.max(0, Math.floor(count));
  if (!n) return { panel, tiles: [] };
  const areaLeft = left0 + panelW;
  const areaW = Math.max(minTileWidth, totalW - panelW);
  const evenW = Math.floor(areaW / n);
  /** @type {WindowRect[]} */
  const tiles = [];
  if (evenW >= minTileWidth || n === 1) {
    for (let i = 0; i < n; i++) {
      const x = areaLeft + Math.floor((i * areaW) / n);
      const nextX = areaLeft + Math.floor(((i + 1) * areaW) / n);
      tiles.push({ left: x, top: top0, width: Math.max(minTileWidth, nextX - x), height: totalH });
    }
  } else {
    const tileW = Math.min(areaW, minTileWidth);
    const slack = Math.max(0, areaW - tileW);
    for (let i = 0; i < n; i++) {
      const offset = n > 1 ? Math.floor((i * slack) / (n - 1)) : 0;
      tiles.push({ left: areaLeft + offset, top: top0, width: tileW, height: totalH });
    }
  }
  return { panel, tiles };
}

/**
 * Newest report for a tab's current `(page, step)`, matching rater-board.js.
 * @param {any[]} all
 * @param {number} tabId
 * @param {string | null} page
 * @param {string | undefined} step
 */
function reportOn(all, tabId, page, step) {
  return all
    .filter((r) => r.tabId === tabId && r.page === page && (step == null || r.step == null || r.step === step))
    .reduce((best, r) => (!best || (r.at ?? 0) >= (best.at ?? 0) ? r : best), null);
}

/**
 * Finds all claimed rater tabs that can safely advance concurrently right now, skipping any tab
 * already filling or held by a stop page, portal hold, pause, or unresolved agent item.
 * @param {object} p
 * @param {string | null} p.intakeId
 * @param {string | null} p.product
 * @param {Map<number, string>} p.owners
 * @param {Map<number, string>} p.portals
 * @param {Map<number, string>} p.urls
 * @param {Iterable<any>} p.reports
 * @param {Map<number, string>} p.tabSteps
 * @param {Map<number, any>} p.stopScreens
 * @param {Map<number, any>} p.tabSessions
 * @param {number | null | undefined} p.frontTabId
 * @param {{ autoPaused?: boolean } | null | undefined} p.frontSession
 * @param {Set<number>} p.dirtyTabs
 * @param {number | null | undefined} [p.lastTabId]
 * @param {Record<number, TabFillEntry>} [p.fillingTabs]
 * @param {number | null | undefined} [p.frontFillingTabId]
 * @param {Map<string, number>} [p.cooldowns]
 * @param {number} [p.now]
 * @param {number} [p.cooldownMs]
 * @param {(url: string | undefined) => string | null} p.pageOf
 * @param {(tabId: number, page: string | null, url: string) => number} p.aiWaiting
 * @param {(carrier: any, report: any, page: string | null, step: string | undefined, tabId: number) => boolean} p.finished
 * @param {(carrier: any, page: string | null, tabId: number) => boolean} p.isStop
 * @param {(carrier: any, url: string) => boolean} p.onQuoteUrl
 * @returns {{ ready: WorkspaceNext[], activeInFlight: boolean }}
 */
function pickReadyWorkspaceTabs({
  intakeId, product, owners, portals, urls, reports, tabSteps, stopScreens, tabSessions,
  frontTabId, frontSession, dirtyTabs, lastTabId = null, fillingTabs = {}, frontFillingTabId = null,
  cooldowns = new Map(), now = Date.now(), cooldownMs = 2500,
  pageOf, aiWaiting, finished, isStop, onQuoteUrl,
}) {
  if (!intakeId || !product) return { ready: [], activeInFlight: false };
  const all = [...reports].filter((r) => Number.isInteger(r?.tabId));
  const owned = [...owners.entries()]
    .filter(([, owner]) => owner === intakeId)
    .map(([tabId]) => tabId)
    .sort((a, b) => a - b);
  if (!owned.length) return { ready: [], activeInFlight: false };

  const pivot = Number.isInteger(lastTabId) ? owned.indexOf(/** @type {number} */ (lastTabId)) : -1;
  const ordered = pivot >= 0 ? [...owned.slice(pivot + 1), ...owned.slice(0, pivot + 1)] : owned;

  /** @type {WorkspaceNext[]} */
  const ready = [];
  let activeInFlight = false;
  for (const tabId of ordered) {
    if (fillingTabs[tabId] || frontFillingTabId === tabId) { activeInFlight = true; continue; }
    if (portals.has(tabId)) continue;
    const url = urls.get(tabId);
    if (!url) continue;
    const carrier = carrierForUrl(url, { product });
    if (!carrier || !onQuoteUrl(carrier, url)) continue;
    const session = tabId === frontTabId ? frontSession : tabSessions.get(tabId);
    if (session?.autoPaused) continue;
    const page = pageOf(url);
    const step = tabSteps.get(tabId);
    if (stopScreens.has(tabId) || isStop(carrier, page, tabId)) continue;
    const report = reportOn(all, tabId, page, step);
    const ai = aiWaiting(tabId, page, url);
    const seen = !!(report && !report.unfilled && (report.fields || report.empty || report.error || report.held || report.halted || report.advanced));
    if (seen && ai === 0 && finished(carrier, report, page, report.step ?? step, tabId)) continue;
    if (seen && (report.left > 0 || ai > 0 || report.held || report.waiting || report.covered || report.halted || report.error)) continue;

    const dirty = dirtyTabs.has(tabId);
    const cdKey = `${tabId}|${page ?? ''}|${step ?? ''}`;
    const lastAt = cooldowns.get(cdKey) ?? 0;
    const cooling = !dirty && (now - lastAt) < cooldownMs;

    if (!seen) {
      activeInFlight = true;
      if (!cooling) ready.push({ tabId, mode: 'page', page });
      continue;
    }
    if (dirty) {
      activeInFlight = true;
      ready.push({ tabId, mode: 'follow-up', page });
      continue;
    }
    if (report.advanced) activeInFlight = true;
  }
  return { ready, activeInFlight };
}

/**
 * Picks the single next ready claimed tab in round-robin order (compatibility wrapper over
 * `pickReadyWorkspaceTabs`).
 * @param {Parameters<typeof pickReadyWorkspaceTabs>[0]} opts
 * @returns {{ next: WorkspaceNext | null, activeInFlight: boolean }}
 */
function pickNextWorkspaceTab(opts) {
  const { ready, activeInFlight } = pickReadyWorkspaceTabs(opts);
  return { next: ready[0] ?? null, activeInFlight };
}

/**
 * Finds every open Chrome tab on a rater quote page that "Fill all" may start concurrently for this
 * client: tabs owned by this intake or unowned (never another client's quote, never held portal
 * start pages, never pages outside a quote, never stop pages, never already filling).
 * @param {object} p
 * @param {readonly { id?: number, url?: string }[]} p.tabs
 * @param {string | null} p.intakeId
 * @param {string | null} p.product
 * @param {Map<number, string>} p.owners
 * @param {Map<number, string>} [p.portals]
 * @param {Map<number, any>} p.stopScreens
 * @param {Record<number, TabFillEntry>} [p.fillingTabs]
 * @param {number | null | undefined} [p.frontFillingTabId]
 * @param {(url: string | undefined) => string | null} p.pageOf
 * @param {(carrier: any, page: string | null, tabId: number) => boolean} p.isStop
 * @param {(carrier: any, url: string) => boolean} p.onQuoteUrl
 * @returns {{ tabId: number, carrier: any, url: string, page: string | null }[]}
 */
function fillAllCandidates({
  tabs, intakeId, product, owners, portals = new Map(), stopScreens, fillingTabs = {}, frontFillingTabId = null,
  pageOf, isStop, onQuoteUrl,
}) {
  if (!intakeId || !product) return [];
  /** @type {{ tabId: number, carrier: any, url: string, page: string | null }[]} */
  const out = [];
  for (const t of tabs) {
    const tabId = t?.id;
    const url = t?.url;
    if (!Number.isInteger(tabId) || !url) continue;
    const id = /** @type {number} */ (tabId);
    if (fillingTabs[id] || frontFillingTabId === id) continue;
    if (portals.has(id)) continue;
    const owner = owners.get(id);
    if (owner && owner !== intakeId) continue;
    const carrier = carrierForUrl(url, { product });
    if (!carrier || !onQuoteUrl(carrier, url)) continue;
    const page = pageOf(url);
    if (stopScreens.has(id) || isStop(carrier, page, id)) continue;
    out.push({ tabId: id, carrier, url, page });
  }
  return out;
}

/**
 * Collects every unsettled question, "Looks right, continue" hold, and pending AI approval across
 * all claimed tabs on their current page/step for the unified panel inbox.
 * @param {object} p
 * @param {Board | null} p.board
 * @param {Iterable<any>} p.reports
 * @param {Map<number, string>} p.urls
 * @param {Map<number, string>} p.tabSteps
 * @param {string | null} p.product
 * @param {(url: string | undefined) => string | null} p.pageOf
 * @param {Map<string, { canContinue?: boolean, go?: () => void }>} p.aiDocks
 * @param {(tabId: number, page: string | null, url: string) => number} p.aiWaiting
 * @param {(carrier: any, page: string | null, tabId: number) => boolean} p.isStop
 * @returns {WorkspaceInbox}
 */
function collectInboxItems({ board, reports, urls, tabSteps, product, pageOf, aiDocks, aiWaiting, isStop }) {
  if (!board?.rows?.length || !product) return { items: [], count: 0 };
  const all = [...reports].filter((r) => Number.isInteger(r?.tabId));
  /** @type {InboxItem[]} */
  const items = [];
  for (const row of board.rows) {
    for (const tab of row.tabs) {
      if (tab.waiting || tab.done) continue;
      const url = urls.get(tab.tabId);
      if (!url) continue;
      const carrier = carrierForUrl(url, { product });
      if (!carrier) continue;
      const page = pageOf(url);
      if (isStop(carrier, page, tab.tabId)) continue;
      const step = tabSteps.get(tab.tabId);
      const report = reportOn(all, tab.tabId, page, step);
      const stepLabel = tab.step ? `${tab.step.name} ${tab.step.index + 1}/${tab.step.count}` : (step ?? null);

      const list = Array.isArray(report?.list) ? report.list : [];
      for (const rec of list) {
        if (rec.type !== 'need' || rec.gone) continue;
        const settled = ['answered', 'picked', 'marked'].includes(rec.settled);
        if (settled && !rec.pending) continue;
        items.push({
          id: `${tab.tabId}|${report.key}|${rec.id}`,
          kind: 'need',
          carrier: row.carrier,
          carrierName: row.name,
          logo: row.logo,
          tabId: tab.tabId,
          page,
          stepLabel,
          front: tab.front,
          rec,
          label: rec.label || rec.x?.label || 'Question',
          why: rec.x?.why ?? '',
          pickable: !!rec.pickable,
          options: rec.pickable ? [...(rec.options ?? [])] : [],
          pressed: rec.pressed ?? null,
          aiPick: rec.aiPick ?? null,
          pending: !!rec.pending,
          note: rec.note ?? null,
          markable: !!(rec.x?.key || rec.x?.action),
          showable: !!rec.x?.key,
        });
      }

      const aiCount = aiWaiting(tab.tabId, page, url);
      const aiDock = page ? aiDocks.get(`${tab.tabId}|${page}`) : null;
      if (aiCount > 0 && aiDock && (!report || (report.left ?? 0) === 0)) {
        items.push({
          id: `${tab.tabId}|${page ?? ''}|ai-approve`,
          kind: 'ai-approve',
          carrier: row.carrier,
          carrierName: row.name,
          logo: row.logo,
          tabId: tab.tabId,
          page,
          stepLabel,
          front: tab.front,
          canContinue: !!aiDock.canContinue,
          aiCount,
        });
      } else if (report?.held && !report.advanced && (report.left ?? 0) === 0 && aiCount === 0) {
        items.push({
          id: `${tab.tabId}|${page ?? ''}|look-right`,
          kind: 'look-right',
          carrier: row.carrier,
          carrierName: row.name,
          logo: row.logo,
          tabId: tab.tabId,
          page,
          stepLabel,
          front: tab.front,
        });
      }
    }
  }
  return { items, count: items.length };
}

// ---------------------------------------------------------------------------------------------
// Runtime wiring (settings, tiled window creation, background step tracking, round-robin timer)

let lastScheduledTabId = /** @type {number | null} */ (null);
/** @type {Map<string, number>} */
const attemptCooldowns = new Map();
/** @type {ReturnType<typeof setTimeout> | null} */
let tickTimer = null;
/** @type {(() => void) | null} */
let tickRunner = null;

/** @param {() => void} fn */
function setWorkspaceTickRunner(fn) { tickRunner = fn; }

function cancelWorkspaceTick() {
  if (tickTimer != null) clearTimeout(tickTimer);
  tickTimer = null;
}

/** @param {number} [delayMs] */
function scheduleWorkspaceTick(delayMs = 250) {
  if (!inExtension || !state.tiledOn || !state.workspaceAutoRun || !state.intake || !tickRunner) return;
  cancelWorkspaceTick();
  tickTimer = setTimeout(() => {
    tickTimer = null;
    tickRunner?.();
  }, delayMs);
}

/**
 * Immutably updates `state.fillingTabs` on the panel store so React views redraw immediately.
 * @param {number} tabId
 * @param {TabFillEntry | null} entry
 */
function setTabFilling(tabId, entry) {
  const prev = state.fillingTabs ?? {};
  if (entry) {
    state.fillingTabs = { ...prev, [tabId]: entry };
  } else if (tabId in prev) {
    const next = { ...prev };
    delete next[tabId];
    state.fillingTabs = next;
  }
}

/**
 * Immutably updates `state.watchingTabs` on the panel store so React views redraw immediately.
 * @param {number} tabId
 * @param {TabWatchEntry | null} entry
 */
function setTabWatching(tabId, entry) {
  const prev = state.watchingTabs ?? {};
  if (entry) {
    state.watchingTabs = { ...prev, [tabId]: entry };
  } else if (tabId in prev) {
    const next = { ...prev };
    delete next[tabId];
    state.watchingTabs = next;
  }
}

/**
 * Stops one concurrently filling tab via `pagekit.stop(run)`.
 * @param {number} tabId
 * @param {(tabId: number, carrier: any, fn: (id: string) => any, args?: any[]) => Promise<any>} runKit
 */
async function stopParallelTab(tabId, runKit) {
  const current = state.fillingTabs?.[tabId];
  if (!current || current.stopping) return;
  setTabFilling(tabId, { ...current, stopping: true });
  const url = state.tabUrls.get(tabId);
  const carrier = url && state.intake ? carrierForUrl(url, { product: productOf(state.intake.record) }) : null;
  if (carrier) await runKit(tabId, carrier, (id) => globalThis.__raterKit?.stop?.(id), [current.run]).catch(() => {});
}

/**
 * Stops every concurrently filling tab (e.g. on Clear or intake change).
 * @param {(tabId: number, carrier: any, fn: (id: string) => any, args?: any[]) => Promise<any>} runKit
 */
async function stopAllParallelTabs(runKit) {
  const ids = Object.keys(state.fillingTabs ?? {}).map(Number).filter(Number.isInteger);
  await Promise.allSettled(ids.map((id) => stopParallelTab(id, runKit)));
}

/**
 * Clears all attempt cooldown entries for one tab so newly arrived pages/steps/helpers run without waiting.
 * @param {number} tabId
 */
function clearAttemptCooldowns(tabId) {
  const prefix = `${tabId}|`;
  for (const k of [...attemptCooldowns.keys()]) if (k.startsWith(prefix)) attemptCooldowns.delete(k);
}

function resetWorkspaceRuntime() {
  cancelWorkspaceTick();
  lastScheduledTabId = null;
  attemptCooldowns.clear();
  state.workspaceTab = null;
  state.watchingTabs = {};
  state.workspaceDirty?.clear();
}

/** Loads the experimental tiled workspace setting for this build channel. */
async function loadTiledSetting() {
  const channel = usage.build().channel;
  const available = tiledAvailableFor(channel);
  const stored = available ? await tiledStore.get().catch(() => false) : false;
  const on = tiledEnabledFor(channel, stored);
  state.tiledAvailable = available;
  state.tiledOn = on;
  state.workspaceAutoRun = on;
  return on;
}

/**
 * Toggles the experimental tiled workspace setting (unpacked/dev builds only).
 * @param {boolean} on
 */
async function setTiledSetting(on) {
  const channel = usage.build().channel;
  if (!tiledAvailableFor(channel)) return false;
  const next = !!on;
  await tiledStore.set(next).catch(() => {});
  state.tiledOn = next;
  state.workspaceAutoRun = next;
  if (!next) resetWorkspaceRuntime();
  return next;
}

/** @param {boolean} on */
function setWorkspaceAutoRun(on) {
  state.workspaceAutoRun = !!on;
  if (!state.workspaceAutoRun) cancelWorkspaceTick();
  else scheduleWorkspaceTick(100);
}

/** @param {number} tabId @param {string | null} page @param {string | undefined} step */
function recordWorkspaceAttempt(tabId, page, step) {
  lastScheduledTabId = tabId;
  attemptCooldowns.set(`${tabId}|${page ?? ''}|${step ?? ''}`, Date.now());
}

const getLastScheduledTabId = () => lastScheduledTabId;
const getAttemptCooldowns = () => attemptCooldowns;

/**
 * Opens missing raters in side-by-side Chrome windows (still held by `registerPortalTab`, never
 * clicking or signing in) and tiles any existing rater tabs beside a left-docked popup panel.
 * @param {object} p
 * @param {readonly { id: string, display?: { portalUrl?: string } }[]} p.raters
 * @param {Board | null} p.board
 * @param {(tabId: number, url: string) => void} p.registerPortalTab
 * @param {(rect: WindowRect) => Promise<void>} p.popOutAt
 * @param {(msg: string) => void} [p.onError]
 */
async function openTiledWorkspace({ raters, board, registerPortalTab, popOutAt, onError }) {
  if (!inExtension || !raters.length) return;
  const scr = typeof window !== 'undefined' && window.screen
    ? {
        availLeft: /** @type {any} */ (window.screen).availLeft ?? 0,
        availTop: /** @type {any} */ (window.screen).availTop ?? 0,
        availWidth: window.screen.availWidth,
        availHeight: window.screen.availHeight,
      }
    : { availLeft: 0, availTop: 0, availWidth: 1440, availHeight: 900 };
  const layout = tileBounds(scr, raters.length);
  const rowsByCarrier = new Map((board?.rows ?? []).map((/** @type {BoardRow} */ r) => [r.carrier, r]));
  /** @type {Set<number>} */
  const usedWindows = new Set();
  /** @type {number | null} */
  let focusWinId = null;

  for (const [i, rater] of raters.entries()) {
    const tile = layout.tiles[i];
    const row = rowsByCarrier.get(rater.id);
    const existing = row?.tabs?.[0];
    if (existing) {
      const tab = await chrome.tabs.get(existing.tabId).catch(() => null);
      if (tab && Number.isInteger(tab.windowId)) {
        const win = await chrome.windows.get(tab.windowId, { populate: true }).catch(() => null);
        const alone = win && (win.tabs?.length ?? 0) <= 1 && !usedWindows.has(win.id);
        if (alone) {
          usedWindows.add(win.id);
          if (!existing.waiting && focusWinId == null) focusWinId = win.id;
          await chrome.windows.update(win.id, { state: 'normal', ...tile }).catch(() => {});
        } else {
          const moved = await chrome.windows.create({ tabId: tab.id, type: 'normal', focused: false, ...tile }).catch(() => null);
          if (moved?.id != null) {
            usedWindows.add(moved.id);
            if (!existing.waiting && focusWinId == null) focusWinId = moved.id;
          }
        }
      }
      continue;
    }
    const url = rater.display?.portalUrl;
    if (!url) continue;
    const created = await chrome.windows.create({ url, type: 'normal', focused: false, ...tile }).catch(() => null);
    const tab = created?.tabs?.[0];
    if (created?.id != null) usedWindows.add(created.id);
    if (Number.isInteger(tab?.id)) registerPortalTab(/** @type {number} */ (tab.id), url);
  }

  if (focusWinId != null) await chrome.windows.update(focusWinId, { focused: true }).catch(() => {});
  if (popped) {
    const mine = await chrome.windows.getCurrent().catch(() => null);
    if (mine?.id != null) await chrome.windows.update(mine.id, { state: 'normal', ...layout.panel }).catch(() => {});
  } else if (!state.filling) {
    try {
      await popOutAt(layout.panel);
    } catch {
      onError?.('The panel couldn’t open in its own window.');
    }
  }
}

/**
 * Observes recorder messages from other claimed tabs (while tiled workspace is on) so step
 * transitions and newly drawn questions update the board and wake the round-robin runner.
 * @param {any} msg
 * @param {chrome.runtime.MessageSender} sender
 * @param {() => void} onBoardChanged
 */
function noteWorkspaceMessage(msg, sender, onBoardChanged = () => {}) {
  if (!state.tiledOn || !state.intake || msg?.ra !== 'usage') return false;
  const tabId = sender?.tab?.id;
  if (!Number.isInteger(tabId)) return false;
  const intakeId = state.intake.intakeId ?? usage.currentSession()?.intakeId ?? null;
  if (!intakeId || state.quoteOwners.get(tabId) !== intakeId) return false;
  const url = state.tabUrls.get(tabId) ?? sender.tab?.url;
  const carrier = url ? carrierForUrl(url, { product: productOf(state.intake.record) }) : null;
  let changed = false;
  if (carrier && msg.step && tabId !== state.tab?.id) {
    const step = knownStep(carrier, msg.step);
    if (step && state.tabSteps.get(tabId) !== step) {
      state.tabSteps.set(tabId, step);
      state.stopScreens?.delete(tabId);
      clearAttemptCooldowns(tabId);
      changed = true;
    }
  }
  const unitListStep = msg.event === 'removed_fields' && !!carrier?.unitLists?.some((s) => {
    const cur = (msg.step ? knownStep(carrier, msg.step) : null) ?? state.tabSteps.get(tabId);
    return !!cur && s.steps.includes(cur);
  });
  if (['page_view', 'step_shown', 'new_fields', 'list_shown'].includes(msg.event) || unitListStep) {
    if (msg.event === 'page_view' && tabId !== state.tab?.id) state.stopScreens?.delete(tabId);
    if (tabId !== state.tab?.id || state.fillingTabs?.[tabId]) {
      clearAttemptCooldowns(tabId);
      state.workspaceDirty?.add(tabId);
      changed = true;
      scheduleWorkspaceTick();
    }
  }
  if (changed) onBoardChanged();
  return changed;
}

/**
 * Notes a claimed tab's Chrome tab update so the round-robin runner wakes once its navigation settles.
 * @param {number} tabId
 * @param {{ url?: string, status?: string }} change
 */
function noteWorkspaceTabUpdated(tabId, change) {
  if (!state.tiledOn || !state.intake) return false;
  if (!change.url && change.status !== 'complete') return false;
  const intakeId = state.intake.intakeId ?? usage.currentSession()?.intakeId ?? null;
  if (!intakeId || state.quoteOwners.get(tabId) !== intakeId) return false;
  clearAttemptCooldowns(tabId);
  state.workspaceDirty?.add(tabId);
  scheduleWorkspaceTick();
  return true;
}

export {
  TILED_RELEASED_TO_AGENTS,
  TILED_STORAGE_KEY,
  cancelWorkspaceTick,
  clearAttemptCooldowns,
  collectInboxItems,
  fillAllCandidates,
  getAttemptCooldowns,
  getLastScheduledTabId,
  loadTiledSetting,
  noteWorkspaceMessage,
  noteWorkspaceTabUpdated,
  openTiledWorkspace,
  pickNextWorkspaceTab,
  pickReadyWorkspaceTabs,
  recordWorkspaceAttempt,
  resetWorkspaceRuntime,
  scheduleWorkspaceTick,
  setTabFilling,
  setTabWatching,
  setTiledSetting,
  setWorkspaceAutoRun,
  setWorkspaceTickRunner,
  stopAllParallelTabs,
  stopParallelTab,
  tileBounds,
  tiledAvailableFor,
  tiledEnabledFor,
};
