// Reconcile rejected answers with the active document and retire obsolete decisions.
import { state } from './state.js';
import { pageOf } from '../usage/watch.js';
import { runKit, worldFor } from '../fill/kit.js';
import { editScope } from '../scope.js';
import { stopNoteFor } from '../report-model.js';
import { aiFingerprint, persistAgentKeys } from './storage.js';
import { aiRetiredSignatures, persistAiPending } from './pending.js';
import { aiLiveFieldHash, aiOriginRecord, aiQuestionHash, snapshotHashMatches, aiSnapshotFields } from './snapshots.js';

function aiActionCurrent(ctx, list) {
  return !!ctx.intake && state.intake === ctx.intake && state.tab?.id === ctx.tabId
    && state.tab?.url === ctx.tabUrl && pageOf(state.tab?.url) === ctx.page && !stopNoteFor(state.tab?.carrier, ctx.page, undefined, ctx.tabId)
    && list.every(x => [...state.aiCache.values()].includes(x));
}

// Durable decisions store display text separately from the exact live-value fingerprint.
function aiCurrentAnswerPresent(frames, x) {
  const entries = (Array.isArray(frames) ? frames : []).flatMap(frame => aiSnapshotFields(frame)
    .map(field => ({ frame, field })));
  const origin = aiOriginRecord(x.origin);
  if (x.originAmbiguous) return false;
  if (origin) {
    const matches = entries.filter(({ field }) => field.key === x.key
      && aiQuestionHash(field) === origin.questionHash);
    if (matches.length !== 1) return false;
    const [{ frame, field }] = matches;
    return frame.frameId === origin.frameId && frame.documentId === origin.documentId
      && aiLiveFieldHash(field) === origin.fieldHash;
  }
  // Older records have no frame identity. They can be confirmed only when their whole-page
  // snapshot is unchanged; a matching key or display string cannot prove the originating frame.
  const matches = entries.filter(({ field }) => field.key === x.key);
  return !!(x.snapshotHash && snapshotHashMatches(frames, x.snapshotHash))
    && matches.length === 1 && (!x.fieldHash || aiLiveFieldHash(matches[0].field) === x.fieldHash);
}

async function settleRejectedAi(page, changes, sender, tabId = state.tab?.id) {
  if (!Number.isInteger(sender?.frameId) || typeof sender.documentId !== 'string') return false;
  const tab = state.tab, intake = state.intake;
  const eligible = [...state.aiCache].filter(([sig, x]) => {
    const [cachedTab, cachedPage] = sig.split('\n');
    return cachedTab === String(tabId) && cachedPage === page && x.done === 'auto' && !x.approved && !x.manual && !x.confirmed
      && (!x.quoteHash || x.quoteHash === aiFingerprint(tab?.url));
  });
  let fresh = null;
  if (eligible.some(([, x]) => !x.origin && !x.originAmbiguous)) {
    try { fresh = await runKit(tabId, tab.carrier, () => (globalThis.__raterKit?.decisionSnapshot() ?? null)); } catch { /* page navigating */ }
  }
  if (state.tab?.id !== tabId || state.tab?.url !== tab?.url || state.intake !== intake) return false;
  let changed = false;
  for (const [sig, x] of eligible) {
    if (state.aiCache.get(sig) !== x || x.originAmbiguous) continue;
    let questionHash = x.origin?.questionHash;
    if (x.origin) {
      if (sender.frameId !== x.origin.frameId || sender.documentId !== x.origin.documentId) continue;
    } else {
      // An old record has no origin. A trusted edit must target the single live question with
      // this key, in the sender's current document; another frame's copy cannot settle it.
      const matches = (Array.isArray(fresh) ? fresh : []).flatMap(frame => aiSnapshotFields(frame)
        .filter(field => field.key === x.key).map(field => ({ frame, field })));
      if (matches.length !== 1 || matches[0].frame.frameId !== sender.frameId
        || matches[0].frame.documentId !== sender.documentId) continue;
      questionHash = aiQuestionHash(matches[0].field);
    }
    if (!changes.some(c => c?.key === x.key
      && aiQuestionHash({ key: c.key, label: c.label }) === questionHash)) continue;
    x.manual = true;
    changed = true;
  }
  if (changed) persistAiPending();
  return changed;
}

// Missing injection results alone can mean denied access. Retire a missing source document only
// when Chrome explicitly reports that it no longer exists; other failures keep the hold.
async function aiDocumentGone(tabId, documentId, carrier) {
  try {
    await chrome.scripting.executeScript({ target: { tabId, documentIds: [documentId] },
      world: worldFor(carrier), func: () => true });
    return false;
  } catch (e) {
    return /No (?:document|frame) with id .+ in tab with id/i.test(String(e?.message ?? e));
  }
}

async function retireAiOrigins(ctx, frames = null) {
  const current = () => state.tab?.id === ctx.tabId && state.tab?.url === ctx.tabUrl
    && state.intake === ctx.intake;
  if (!current()) return false;
  const quoteHash = aiFingerprint(ctx.tabUrl);
  const entries = [...state.aiCache].filter(([sig, x]) => sig.split('\n')[0] === String(ctx.tabId)
    && x.done === 'auto' && (x.quoteHash || aiOriginRecord(x.origin)));
  if (!entries.length) return false;
  if (frames == null && entries.some(([, x]) => x.origin && (!x.quoteHash || x.quoteHash === quoteHash))) {
    try { frames = await runKit(ctx.tabId, ctx.carrier, () => (globalThis.__raterKit?.decisionSnapshot() ?? null)); }
    catch { frames = null; }
  }
  if (!current()) return false;
  const known = Array.isArray(frames) ? frames.filter(f => Number.isInteger(f?.frameId)
    && typeof f.documentId === 'string') : [];
  const retiring = [];
  for (const [sig, x] of entries) {
    if (state.aiCache.get(sig) !== x) continue;
    let gone = !!x.quoteHash && x.quoteHash !== quoteHash;
    const origin = aiOriginRecord(x.origin);
    if (!gone && origin && known.length) {
      const replacement = known.find(f => f.frameId === origin.frameId);
      if (replacement) gone = replacement.documentId !== origin.documentId;
      else gone = await aiDocumentGone(ctx.tabId, origin.documentId, ctx.carrier);
    }
    if (!current()) return false;
    if (gone) retiring.push([sig, x]);
  }
  let changed = false;
  for (const [sig, x] of retiring) if (state.aiCache.get(sig) === x) {
    state.aiCache.delete(sig);
    aiRetiredSignatures.add(sig);
    // From the vehicle/driver the pick was made on, not whichever is active now.
    state.agentKeys.get(x.editScope ?? editScope(sig.split('\n')[1]))?.delete(x.key);
    changed = true;
  }
  if (changed) {
    await persistAiPending();
    await persistAgentKeys();
  }
  return changed;
}

export { aiActionCurrent, aiCurrentAnswerPresent, retireAiOrigins, settleRejectedAi };
