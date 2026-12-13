// Reconcile rejected answers with the active document and retire obsolete decisions.
import { state } from './state.js';
import { pageOf } from '../usage/watch.js';
import { runKit, worldFor } from '../fill/kit.js';
import { editScope } from '../scope.js';
import { stopNoteFor } from '../report-model.js';
import { aiFingerprint, persistAgentKeys } from './storage.js';
import { aiDecisionBlocks, aiRetiredSignatures, persistAiPending } from './pending.js';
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
  if (x.originAmbiguous || (x.origin && !origin) || frames?.leftOut) return false;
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

// Callers supply only edits the recorder attributed to the agent, or a successful
// guarded panel pick. A cleared field is still unanswered. A panel pick already read
// the exact document and its questions before dispatch, including legacy holds.
/**
 * @param {string} page
 * @param {{ key: string, label: string, after?: string, agent?: boolean }[]} changes
 * @param {{ frameId?: number, documentId?: string, tab?: { id?: number, url?: string } }} sender
 * @param {number} [tabId]
 * @param {{ frameId: number, documentId?: string, result?: unknown }[] & { leftOut?: boolean }} [snapshot]
 * @returns {Promise<boolean>}
 */
async function settleRejectedAi(page, changes, sender, tabId = state.tab?.id, snapshot = null) {
  if (!Number.isInteger(sender?.frameId) || sender.frameId < 0
    || typeof sender.documentId !== 'string' || !sender.documentId.trim()) return false;
  const url = state.tab?.url, intake = state.intake, revision = state.intakeRevision;
  if (state.tab?.id !== tabId || (sender.tab?.id != null && sender.tab.id !== tabId)
    || (sender.tab?.url != null && sender.tab.url !== url) || (url && pageOf(url) !== page)) return false;
  const eligible = [...state.aiCache].filter(([sig, x]) => {
    const [cachedTab, cachedPage] = sig.split('\n');
    return cachedTab === String(tabId) && cachedPage === page && aiDecisionBlocks(x)
      && !x.originAmbiguous && changes.some(c => c.key === x.key)
      && (!x.quoteHash || x.quoteHash === aiFingerprint(url));
  });
  let fresh = snapshot;
  if (!fresh && eligible.some(([, x]) => !x.origin)) {
    try { fresh = await runKit(tabId, state.tab.carrier, () => (globalThis.__raterKit?.decisionSnapshot() ?? null)); } catch { /* page navigating */ }
  }
  if (state.tab?.id !== tabId || state.tab?.url !== url || state.intake !== intake || state.intakeRevision !== revision) return false;
  let changed = false;
  for (const [sig, x] of eligible) {
    if (state.aiCache.get(sig) !== x || x.originAmbiguous || !aiDecisionBlocks(x)) continue;
    const edits = changes.filter(c => c.key === x.key);
    if (edits.length !== 1) continue;
    const [edit] = edits;
    if (typeof edit.label !== 'string' || !edit.label.trim() || edit.agent === false) continue;
    if (('after' in edit || 'agent' in edit) && (typeof edit.after !== 'string' || !edit.after.trim())) continue;
    const origin = aiOriginRecord(x.origin);
    if (x.origin) {
      if (!origin || sender.frameId !== origin.frameId || sender.documentId !== origin.documentId
        || aiQuestionHash(edit) !== origin.questionHash) continue;
    } else {
      // A partial read cannot establish that a legacy key is unique across frames.
      if (!Array.isArray(fresh) || fresh.leftOut) continue;
      const matches = fresh.flatMap(frame => aiSnapshotFields(frame)
        .filter(field => field.key === x.key).map(field => ({ frame, field })));
      if (matches.length !== 1 || matches[0].frame.frameId !== sender.frameId
        || matches[0].frame.documentId !== sender.documentId || matches[0].field.label !== edit.label
        || (x.label && x.label !== edit.label)
        || (!snapshot && edit.after !== undefined && matches[0].field.current !== edit.after)) continue;
    }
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
  // A previous attempt may have retired a decision in memory but failed to save
  // that retirement. Do not let the next fill bypass the pending write.
  if (!entries.length && !aiRetiredSignatures.size) return false;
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
  if (changed || aiRetiredSignatures.size) {
    // A fill cannot dispatch until the previous quote's holds are retired on disk.
    // A background tab refresh still logs a failed write and keeps it for the next fill.
    await persistAiPending({ strict: !!state.filling });
    await persistAgentKeys();
  }
  return changed;
}

export { aiActionCurrent, aiCurrentAnswerPresent, retireAiOrigins, settleRejectedAi };
