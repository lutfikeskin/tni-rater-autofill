// @ts-check
// The side panel: the client's raters at a glance (board-view.jsx). One row per rater of the intake's
// product (ratersFor), each with its tabs whose quote is this intake's (`state.quoteOwners`, by the
// ownership rules of quote-owner.js, never by the board's own guess) and the tabs a rater's logo or
// Open all raters opened, and those on a rater's pages outside a quote, that wait for the agent's own
// start (`state.portalTabs`, `state.quoteEntries`).
// It only reads what the panel already holds about each tab: the tab's address as Chrome last said it
// (`state.tabUrls`), its step (`state.tabSteps`), the newest fill report the panel made on the page it
// is on (`state.reports`), its AI picks waiting (pendingAi) and its clicks for Quote done (quoteFinished).
// Nothing is read from a page or injected into it, and nothing is announced: a tab not in front stays
// as quiet as it was (#384). What the panel hasn't seen of a tab since it opened is unknown (`seen`
// false), never 0 or not done.
// One part of the panel; coordinator.js renderBoard builds `state.board` with it.
import { carrierForUrl, quoteProgress, ratersFor } from '../../src/carriers.js';

/**
 * @typedef {{ tabId: number, front: boolean, waiting: boolean, seen: boolean, step: { name: string, index: number, count: number } | null,
 *   left: number, ai: number, done: boolean, at: number | null, paused?: boolean, stopName?: string | null }} BoardTab
 * @typedef {{ carrier: string, name: string, logo: string, portalUrl: string, tabs: BoardTab[] }} BoardRow
 * @typedef {{ rows: BoardRow[], toOpen: string[] }} Board
 */

/**
 * @param {object} p
 * @param {string | null} p.intakeId  the intake loaded
 * @param {string | null} p.product  its product (productOf)
 * @param {Map<number, string>} p.owners  tab id -> the intake its quote was started with
 * @param {Map<number, string>} p.portals  tabs a rater's logo or Open all raters opened, held
 * @param {Set<number>} p.entries  tabs on a rater's pages outside a quote, whose next quote starts with this intake
 * @param {Map<number, string>} p.urls  tab id -> its address as Chrome last said it
 * @param {Iterable<any>} p.reports  the fill reports the panel holds ({ tabId, page, step, left, at, … })
 * @param {Map<number, string>} p.tabSteps  a one-address application's step, by tab
 * @param {Record<number, any>} [p.fillingTabs]  tabs currently filling concurrently in the tiled workspace
 * @param {Map<number, any>} [p.tabSessions]  per-tab session maps (for paused state)
 * @param {boolean} [p.frontAutoPaused]  whether automatic filling is paused on the front tab
 * @param {(carrier: any, page: string | null, step: string | undefined, tabId: number) => string | null} [p.stopLabel]
 * @param {number | null | undefined} p.front  the tab the panel is on
 * @param {(url: string | undefined) => string | null} p.pageOf
 * @param {(tabId: number, page: string | null, url: string) => number} p.aiWaiting  AI picks waiting on that page
 * @param {(carrier: any, report: any, page: string | null, step: string | undefined, tabId: number) => boolean} p.finished  quoteFinished for that tab
 * @returns {Board}
 */
function boardRows({
  intakeId, product, owners, portals, entries, urls, reports, tabSteps, fillingTabs = {},
  tabSessions = new Map(), frontAutoPaused = false, stopLabel = null,
  front, pageOf, aiWaiting, finished,
}) {
  const raters = ratersFor(product);
  /** @type {Map<string, BoardRow>} */
  const rows = new Map(raters.map((r) => [r.id, { carrier: r.id, name: r.name, logo: r.display.logo, portalUrl: r.display.portalUrl, tabs: [] }]));
  const all = [...reports].filter((r) => Number.isInteger(r?.tabId));
  // The newest report of the page (and, on a one-address application, the step) the tab is on now: an
  // earlier page's says nothing of this one, which may not be filled yet.
  /** @param {number} tabId @param {string | null} page @param {string | undefined} step */
  const reportOn = (tabId, page, step) => all
    .filter((r) => r.tabId === tabId && r.page === page && (step == null || r.step == null || r.step === step))
    .reduce((best, r) => (!best || (r.at ?? 0) >= (best.at ?? 0) ? r : best), null);
  /** @param {number} tabId */
  const carrierOf = (tabId) => {
    const url = urls.get(tabId);
    return url ? carrierForUrl(url, { product }) : null;
  };
  /** @param {number} tabId */
  const pausedOf = (tabId) => (tabId === front ? !!frontAutoPaused : !!tabSessions.get(tabId)?.autoPaused);
  const listed = new Set();
  for (const [tabId, owner] of owners) {
    if (!intakeId || owner !== intakeId) continue;
    const url = urls.get(tabId);
    const carrier = carrierOf(tabId);
    const row = carrier && rows.get(carrier.id);
    if (!row || !url) continue;
    listed.add(tabId);
    const page = pageOf(url);
    const step = tabSteps.get(tabId);
    const report = reportOn(tabId, page, step);
    const ai = aiWaiting(tabId, page, url);
    const seen = !!report?.fields;
    const stopName = stopLabel ? stopLabel(carrier, page, step, tabId) : null;
    row.tabs.push({
      tabId, front: tabId === front, waiting: false, seen,
      step: quoteProgress(carrier, page, step),
      left: seen ? report.left ?? 0 : 0,
      ai,
      done: seen && ai === 0 && finished(carrier, report, page, report.step ?? step, tabId),
      at: seen ? report.at ?? null : null,
      paused: pausedOf(tabId),
      stopName,
    });
  }
  // Tabs currently filling via "Fill all" before their first fill completes and binds ownership.
  for (const rawId of Object.keys(fillingTabs ?? {})) {
    const tabId = Number(rawId);
    if (!Number.isInteger(tabId) || listed.has(tabId)) continue;
    const url = urls.get(tabId);
    const carrier = carrierOf(tabId);
    const row = carrier && rows.get(carrier.id);
    if (!row || !url) continue;
    listed.add(tabId);
    const page = pageOf(url);
    const step = tabSteps.get(tabId);
    const stopName = stopLabel ? stopLabel(carrier, page, step, tabId) : null;
    row.tabs.push({
      tabId, front: tabId === front, waiting: false, seen: false,
      step: quoteProgress(carrier, page, step), left: 0, ai: 0, done: false, at: null,
      paused: pausedOf(tabId), stopName,
    });
  }
  for (const tabId of new Set([...portals.keys(), ...entries])) {
    if (listed.has(tabId) || owners.get(tabId) === intakeId) continue;
    const carrier = carrierOf(tabId);
    const row = carrier && rows.get(carrier.id);
    if (row) row.tabs.push({ tabId, front: tabId === front, waiting: true, seen: false, step: null, left: 0, ai: 0, done: false, at: null });
  }
  const list = [...rows.values()];
  return { rows: list, toOpen: list.filter((r) => !r.tabs.length).map((r) => r.carrier) };
}

export { boardRows };
