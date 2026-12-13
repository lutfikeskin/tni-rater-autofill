// Find pending decisions and restore their marks and banner on the page.
import { assistContextKey } from '../../../src/ai/common.js';
import { aiDecisionBlocks } from '../core/pending.js';
import { state } from '../core/state.js';
import { aiFingerprint } from '../core/storage.js';
import { runKit } from '../fill/kit.js';
import { pageOf } from '../usage/watch.js';

/** @param {{ tabId: number, page: string, tabUrl?: string }} ctx */
function onAssistantPage(ctx) {
  return state.tab?.id === ctx.tabId && pageOf(state.tab.url) === ctx.page
    && (ctx.tabUrl === undefined || ctx.tabUrl === state.tab.url);
}

// AI selections on this tab's page that the agent hasn't approved or rejected yet. While there
// are any, the page's Continue is never clicked automatically. Picks made before the agent
// changed the intake or the driver/vehicle are included: they're still on the page, unapproved,
// so they keep blocking until the agent approves or rejects them (the card always offers both).
// `url`: the tab's address, whose quote a pick must be of (the tab in front's unless given).
function pendingAi(tabId, page, url = state.tab?.url) {
  const out = [];
  for (const [sig, x] of state.aiCache) {
    const [t, p] = sig.split('\n');
    if (t === String(tabId) && p === page && aiDecisionBlocks(x)
      && (!x.quoteHash || x.quoteHash === aiFingerprint(url))) out.push(x);
  }
  return out;
}

// A new fill clears the page's marks: put the purple back on the AI's answers on this page.
async function remarkAi(ctx) {
  if (!onAssistantPage(ctx)) return;
  const answered = [];
  const contextHash = aiFingerprint(assistContextKey(state.intake?.record, state.active, ctx.carrier?.id));
  for (const [sig, x] of state.aiCache) {
    const [t, p] = sig.split('\n');
    if (t === String(ctx.tabId) && p === ctx.page && x.done && !x.rejected && !x.manual
      && (!x.quoteHash || x.quoteHash === aiFingerprint(state.tab.url))
      && (x.contextKey === assistContextKey(state.intake?.record, state.active, ctx.carrier?.id) || x.contextHash === contextHash)) answered.push(x);
  }
  if (!answered.length) return;
  try {
    await runKit(ctx.tabId, ctx.carrier, (list) => list.forEach(([k, l, n]) => globalThis.__raterKit?.markKey(k, l, 'ai', n)),
      [answered.map((x) => [x.key, x.label, aiDecisionBlocks(x) ? 'selected by the AI assistant: approve it in the side panel' : 'AI answer'])]);
  } catch { /* page navigating */ }
  await syncAiBanner(ctx);
}

// The note at the bottom of the rater page listing the selections waiting for approval. A page that
// loaded again after the kit went in has none yet (the Luna mock, CI 2026-10-31): nothing is marked
// there, as on this page's marks and the rejected pick's, and the page throws nothing.
async function syncAiBanner(ctx) {
  if (!onAssistantPage(ctx)) return;
  const lines = pendingAi(ctx.tabId, ctx.page).map((x) => `${x.label}: ${x.choice}`);
  try { await runKit(ctx.tabId, ctx.carrier, (l) => globalThis.__raterKit?.aiBanner(l), [lines]); } catch { /* page navigating */ }
}

export { pendingAi, remarkAi, syncAiBanner };
