// Group DOM and shadow-root changes into bounded bursts of visible questions.
import { isPassword, round } from './measurements.js';

export function traceMutations({ read, push }) {
  let disposed = false;
  // What the page does on its own. A run of DOM changes ends BURST_QUIET_MS after the last one, as
  // one `burst` (stamped when it began): its end, how many records, and the questions it drew
  // (named as the recorder names them, at most MAX_DRAWN) or took away (counted). Open shadow roots
  // are watched too (GEICO's gds-* components draw their controls in them): each one on the page as
  // the trace starts, and each one a change brings, once (REC-19, 2026-11-07: a control redrawn in
  // its shadow root left no change, and a busy GEICO page read as quiet).
  const BURST_QUIET_MS = 100;
  const MAX_DRAWN = 12;
  const MAX_NODES = 500;
  const CONTROLS = 'input, select, textarea';
  let burst = null;
  let burstTimer = null;
  // In an element, or in a shadow root a change brought (11).
  const controlsIn = (node) => {
    if (node?.nodeType !== 1 && node?.nodeType !== 11) return [];
    let inside = [];
    try { inside = [...(node.querySelectorAll?.(CONTROLS) ?? [])]; } catch { /* not queryable */ }
    return node.matches?.(CONTROLS) ? [node, ...inside] : inside;
  };
  const asQuestion = (el) => !isPassword(el) && !/^(hidden|button|submit|reset|image)$/i.test(String(el.type ?? ''));
  // A box drawn with no size and no label on screen is the page's own bookkeeping, not a question
  // (Progressive's Current Page Errored and SSID values, named among every page's new questions in
  // the recordings of 2026-11-04).
  // The boxes left out as they were drawn (`shown`), so their removal isn't counted either.
  const unseen = new WeakSet();
  const shown = (el) => {
    let r = null;
    try { r = el.getBoundingClientRect?.() ?? null; } catch { /* not laid out */ }
    return !r || r.width > 0 || r.height > 0 || [...(el.labels ?? [])].some((l) => l.getClientRects?.().length);
  };
  function endBurst() {
    clearTimeout(burstTimer);
    burstTimer = null;
    const b = burst;
    burst = null;
    if (!b) return;
    // Counted before this burst's own draws change what was left out: a box left out as it was
    // drawn is left out as it goes too (it has no size to measure by then). Only what is off the page as the burst ends
    // counts (a control moved stays on it), and not one this burst made: added and taken away again,
    // it was never drawn in the trace.
    let removed = 0;
    for (const node of b.removed) {
      if (node.isConnected === true || b.created.has(node)) continue;
      removed += controlsIn(node).filter((el) => asQuestion(el) && !unseen.has(el)).length;
    }
    const drawn = [];
    let drawnCount = 0;
    const seen = new Set();
    for (const node of b.added) {
      if (node.isConnected === false) continue;
      for (const el of controlsIn(node)) {
        if (seen.has(el) || !asQuestion(el)) continue;
        if (!shown(el)) { unseen.add(el); continue; }
        // Drawn again where it shows: a question now, and its removal counted.
        unseen.delete(el);
        seen.add(el);
        drawnCount++;
        if (drawn.length >= MAX_DRAWN) continue;
        try { const f = read.describe(el); drawn.push({ key: f.key, kind: f.kind, label: f.label }); } catch { /* unreadable */ }
      }
    }
    push('burst', { end: b.end, records: b.records, ...(drawnCount ? { drawn, drawnCount } : {}), ...(removed ? { removed } : {}) }, { timeStamp: b.start });
  }
  let mutations = null;
  // A change now (`records` of them): the burst it is part of, begun or carried on.
  const changeNow = (records) => {
    const now = performance.now();
    burst ??= { start: now, records: 0, added: new Set(), removed: new Set(), created: new Set() };
    burst.end = round(performance.timeOrigin + now);
    burst.records += records;
    clearTimeout(burstTimer);
    burstTimer = setTimeout(endBurst, BURST_QUIET_MS);
  };
  // The open shadow roots in and under the page as the trace starts and each node a change adds
  // (theirs too), each observed once. Looked through in turns of at most SHADOW_SCAN elements, the
  // rest on the next tick, so a large page or redraw never stalls the page and none is left unlooked
  // (review of PR #377). A node added under one still waiting its turn waits on that one's look.
  // A root a change brought is part of that change: its controls, drawn before it was watched,
  // count as drawn (`drawn`). A component whose root came after it was looked at (one defined
  // later: its upgrade attaches the root, and no change says so) is looked at again each half
  // second while it has none, at most MAX_BARE of them (`bare`).
  const watchedRoots = new WeakSet();
  const SHADOW_SCAN = 5000;
  const MAX_BARE = 1000;
  const shadowWork = [];
  const waiting = new Set();
  const bare = new Set();
  let looking = null;
  let shadowTimer = null;
  const toLook = (node, drawn) => { shadowWork.push({ node, drawn }); waiting.add(node); };
  const waitsAbove = (node) => {
    for (let p = node.parentNode ?? node.host; p; p = p.parentNode ?? p.host) if (waiting.has(p)) return true;
    return false;
  };
  // The elements under a node one at a time (a tree walker, so a turn's look stops where its budget
  // does, never listing a large subtree first); a list of them where there is no walker.
  const SHOW_ELEMENT = (typeof NodeFilter === 'object' && NodeFilter?.SHOW_ELEMENT) || 1;
  const elementsIn = (node) => {
    try {
      const walker = document.createTreeWalker?.(node, SHOW_ELEMENT);
      if (typeof walker?.nextNode === 'function') return () => walker.nextNode();
    } catch { /* not walkable */ }
    let list = [];
    try { list = node.querySelectorAll?.('*') ?? []; } catch { /* not queryable */ }
    let i = 0;
    return () => (i < list.length ? list[i++] : null);
  };
  const rootOf = (el, drawn) => {
    const root = el?.shadowRoot;
    if (!root) {
      if (String(el?.localName ?? '').includes('-') && bare.size < MAX_BARE) bare.add(el);
      return;
    }
    bare.delete(el);
    if (watchedRoots.has(root)) return;
    watchedRoots.add(root);
    try { mutations.observe(root, { childList: true, subtree: true }); } catch { return; }
    if (drawn) {
      changeNow(0);
      if (burst.added.size < MAX_NODES) { burst.added.add(root); burst.created.add(root); }
    }
    toLook(root, drawn);
  };
  const lookForShadows = () => {
    shadowTimer = null;
    if (!mutations || disposed) return;
    let budget = SHADOW_SCAN;
    while (budget > 0) {
      if (!looking) {
        const next = shadowWork.shift();
        if (!next) break;
        waiting.delete(next.node);
        looking = { next: elementsIn(next.node), drawn: next.drawn };
        if (next.node.nodeType === 1) { rootOf(next.node, next.drawn); budget--; }
      }
      while (budget > 0) {
        const el = looking.next();
        if (!el) { looking = null; break; }
        rootOf(el, looking.drawn);
        budget--;
      }
    }
    if (looking || shadowWork.length) shadowTimer = setTimeout(lookForShadows, 0);
  };
  // The components seen with no root, again: one that has one now is a change that drew it.
  const lateRoots = () => {
    if (!mutations || disposed) return;
    for (const el of bare) {
      if (el.shadowRoot) rootOf(el, true);
      else if (el.isConnected === false) bare.delete(el);
    }
    if (shadowWork.length && !shadowTimer) lookForShadows();
  };
  if (typeof MutationObserver === 'function') {
    mutations = new MutationObserver((records) => {
      changeNow(records.length);
      for (const r of records) {
        // Added before this burst took it away: made in this burst, not moved (`created`).
        for (const n of r.addedNodes ?? []) if (burst.added.size < MAX_NODES) { burst.added.add(n); if (!burst.removed.has(n)) burst.created.add(n); }
        for (const n of r.removedNodes ?? []) if (burst.removed.size < MAX_NODES) burst.removed.add(n);
        // A component drawn in this change attaches its shadow root as it is put in the page.
        for (const n of r.addedNodes ?? []) if (n?.nodeType === 1 && !waiting.has(n) && !waitsAbove(n)) toLook(n, true);
      }
      if (!shadowTimer) lookForShadows();
    });
    try { mutations.observe(document.documentElement ?? document, { childList: true, subtree: true }); } catch { mutations = null; }
    if (mutations) { toLook(document, false); lookForShadows(); }
  }

  function stopMutations() {
    disposed = true;
    clearTimeout(burstTimer);
    clearTimeout(shadowTimer);
    mutations?.disconnect();
  }

  return { lateRoots, endBurst, stopMutations };
}
