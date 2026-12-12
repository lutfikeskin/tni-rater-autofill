// Track fills affected by later corrections and explain which answers changed.
import { issueSaid } from './issue.js';
import { state } from '../core/state.js';

// The agent corrected the intake after a page was filled with it (audit 2026-11-07, GAP-01): each
// answer a fill put in from the corrected path or one derived from it (`paths`: record.js agentEdit),
// on any tab the panel kept (tabMaps), is said in a card above the page's answers, with its carrier,
// step and field. Nothing fills by itself: the agent fills the page again (a text field the page
// holds is kept and flagged as differing, cursor.js keptDiffers) or changes it on the carrier page. A
// fill of that page that puts the answer in again lifts it (retireStaleFills); so does Got it, and a
// new intake (state.staleFills cleared with the tabs' maps).
function noteStaleFills(paths) {
  const changed = new Set(paths.filter(Boolean));
  if (!changed.size) return;
  const here = state.tab?.id;
  const tabs = [...[...state.tabSessions].filter(([id]) => id !== here), ...(Number.isInteger(here) ? [[here, state]] : [])];
  // By step too: one address can hold the same label on two steps (GEICO's /quote; review of PR #499).
  const staleKey = (s) => `${s.tabId}|${s.page}|${s.step}|${s.path}|${s.label}`;
  const said = new Map((state.staleFills ?? []).map((s) => [staleKey(s), s]));
  for (const [tabId, maps] of tabs) {
    for (const entry of maps.filled?.values?.() ?? []) {
      if (!changed.has(entry.path) || entry.page == null) continue;
      const s = { tabId, carrier: entry.carrier ?? null, page: entry.page, step: entry.step ?? null, path: entry.path, label: entry.label ?? entry.path };
      said.set(staleKey(s), s);
    }
  }
  state.staleFills = [...said.values()];
  showStaleNote();
}

// A fill of the page put these paths' answers in again: no longer from before the correction. Each
// as `path` or { path, step }: on a one-address application many steps share the page, so a fill on
// one step lifts that step's notices only (review of PR #499); a notice or fill without a step, by page.
function retireStaleFills(tabId, page, paths) {
  if (!state.staleFills?.length) return;
  const filled = paths.map((p) => (typeof p === 'string' ? { path: p, step: null } : p));
  const left = state.staleFills.filter((s) => !(s.tabId === tabId && s.page === page
    && filled.some((f) => f.path === s.path && (f.step == null || s.step == null || f.step === s.step))));
  if (left.length === state.staleFills.length) return;
  state.staleFills = left;
  showStaleNote();
}

function showStaleNote() {
  const list = state.staleFills ?? [];
  if (!list.length) { state.cards = { ...state.cards, stale: null }; return; }
  state.cards = { ...state.cards, stale: issueSaid({ tone: 'warn',
    title: list.length === 1 ? 'You corrected the intake after this answer was filled' : `You corrected the intake after ${list.length} answers were filled`,
    text: 'The page may still hold the answer from before your correction. Fill the page again and check what it flags, or change the answer on the carrier page.',
    compare: list.map((s) => [[s.carrier, s.step ?? s.page].filter(Boolean).join(' · '), s.label]),
    actions: [{ label: 'Got it', className: 'ghost', onClick: () => { state.staleFills = []; showStaleNote(); } }] }) };
}

export { noteStaleFills, retireStaleFills };
