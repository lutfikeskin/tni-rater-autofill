// Apply approved choices with the page snapshot and guarded edit checks.
import { logCrash } from '../core/recovery.js';
import * as usage from '../../usage-log.js';
import { assistContextKey } from '../../../src/ai/common.js';
import { keepJournal } from '../core/journal.js';
import { aiActionCurrent } from '../core/origins.js';
import { aiRetiredSignatures, aiSafeText, persistAiPending } from '../core/pending.js';
import { aiAnswerOrigin, aiLiveFieldHash, aiOriginRecord, aiQuestionHash, aiSnapshotFieldMatches, snapshotFingerprint, snapshotsEqual } from '../core/snapshots.js';
import { traced, state } from '../core/state.js';
import { aiFingerprint, persistGuardedEdits } from '../core/storage.js';
import { pageOf, tellRecorder } from '../usage/watch.js';
import { noteChangedAfterDone, tabMaps } from '../coordinator/sessions.js';
import { runKit } from '../fill/kit.js';
import { agentEdited, editScope, pageEditScope, tabStep } from '../scope.js';
import { aiDecisionEvent } from './events.js';

/**
 * @param {{
 *   renderSteps?: typeof import('../coordinator.js').renderSteps,
 *   runPendingPage?: typeof import('../coordinator.js').runPendingPage,
 *   scheduleAutoFill: typeof import('../coordinator.js').scheduleAutoFill,
 *   scheduleLayout: typeof import('../coordinator.js').scheduleLayout,
 *   resumeHeldFill: typeof import('../fill.js').resumeHeldFill
 * }} actions
 */
export function guardedApproval({ renderSteps, runPendingPage, scheduleAutoFill, scheduleLayout, resumeHeldFill }) {
  // Puts AI answers into the page through the fill engine, which checks the page kept each one.
  // decision: 'accepted' (the agent clicked Accept) or 'auto' (the auto-select setting).
  async function applyAi(list, ctx, decision) {
    if (state.filling || state.closing || state.resetting || state.newQuoteFailed) return false;
    if (state.tab?.id !== ctx.tabId || pageOf(state.tab?.url) !== ctx.page) return false;
    if (ctx.contextKey !== assistContextKey(state.intake?.record, state.active, ctx.carrier?.id)) return false;
    if (ctx.run !== undefined && ctx.run !== state.aiRun) return false;
    list = list.filter(x => !x.done && !x.dismissed && !x.manual && !x.leave
      && ['radio', 'select', 'checkbox'].includes(x.controlKind)
      && !agentEdited(ctx.page, x.key) && (decision !== 'auto' || x.autoOk));
    if (!list.length || !aiActionCurrent(ctx, list)) return false;
    const revision = state.intakeRevision;
    const guardToken = crypto.randomUUID();
    const held = () => state.fillingLock === guardToken;
    const isCurrent = () => held() && !state.closing && !state.resetting && !state.newQuoteFailed
      && revision === state.intakeRevision && aiActionCurrent(ctx, list)
      && ctx.contextKey === assistContextKey(state.intake?.record, state.active, ctx.carrier?.id)
      && (ctx.run === undefined || ctx.run === state.aiRun);
    const entries = [...state.aiCache].filter(([, x]) => list.includes(x));
    const editOrigin = { scope: usage.currentSession()?.intakeId, tabId: ctx.tabId,
      page: editScope(ctx.page, ctx.carrier), keys: state.agentKeys, epoch: state.agentKeysEpochs?.get(usage.currentSession()?.intakeId) ?? 0 };
    let dispatched = false, prepared = false, guarding = false;
    state.fillingKind = 'ai';
    state.filling = true;
    state.fillingLock = guardToken;
    try {
      await tellRecorder('pause', ctx.tabId);
      if (!isCurrent()) return false;
      // Watch every frame before the snapshot and pending-hold writes. An idle frame stays
      // guarded while another waits on its server, until the full apply finishes.
      guarding = true;
      await runKit(ctx.tabId, ctx.carrier, (t) => globalThis.__raterKit?.answerEdits('begin', t), [guardToken]);
      if (!isCurrent()) return false;
      const current = await runKit(ctx.tabId, ctx.carrier, () => (globalThis.__raterKit?.decisionSnapshot() ?? null));
      if (!isCurrent()) return false;
      if (current.leftOut || !snapshotsEqual(current, ctx.snapshots)) {
        for (const x of list) x.error = 'the page changed; click Fill this page for fresh suggestions';
        return false;
      }
      list = list.filter(x => {
        if (aiSnapshotFieldMatches(current, x).length === 1) return true;
        x.error = 'the question is ambiguous across page frames; answer it on the page';
        return false;
      });
      if (!list.length) return false;
      const answers = list.map((x) => ({
        key: x.key, label: x.label, value: x.choice,
        expected: { kind: x.controlKind, section: x.section, options: x.options, current: x.current },
        note: `${decision === 'auto' ? 'selected by the AI assistant' : 'AI suggestion you accepted'}: ${x.tip}`.slice(0, 240),
      }));
      // Persist a conservative hold before dispatch. The carrier can change a field before answer()
      // returns, so replacing the intake or clearing a cache must never erase that operation.
      prepared = true;
      for (const x of list) {
        const [{ frame }] = aiSnapshotFieldMatches(current, x);
        x.pendingScope = usage.currentSession()?.intakeId ?? `pending:${aiFingerprint(ctx.contextKey)}`;
        x.pendingLabel = aiSafeText(x.label);
        x.pendingChoice = aiSafeText(x.choice);
        x.quoteHash = aiFingerprint(ctx.tabUrl);
        x.origin = aiAnswerOrigin(current, x, { ...frame, shown: x.choice });
        x.originAmbiguous = !x.origin;
        x.fieldHash = x.origin?.fieldHash ?? null;
        x.snapshots = current;
        x.snapshotHash = snapshotFingerprint(current);
        x.done = 'auto';
      }
      try {
        await persistAiPending({ strict: true });
      } catch {
        for (const x of list) x.error = 'could not save the review hold, so no answer was sent';
        return false;
      }
      if (!isCurrent()) return false;
      // One answer at a time lets an edit in any frame stop every answer still to come,
      // including later answers in the active frame.
      const results = [];
      const readEdits = async (command = 'read') => {
        const frames = await runKit(ctx.tabId, ctx.carrier, (c, t) => globalThis.__raterKit?.answerEdits(c, t), [command, guardToken]);
        for (const frame of frames) for (const item of frame.result ?? []) {
          if (item?.protected) results.push({ ...item, frameId: frame.frameId, documentId: frame.documentId });
        }
        if (current.some(origin => !frames.some(frame => frame.frameId === origin.frameId
          && frame.documentId === origin.documentId && Array.isArray(frame.result)))) {
          return 'the page or frame changed while applying the answers; request fresh suggestions';
        }
        return results.some(r => r.protected)
          ? 'an agent edit interrupted applying the answers; review the page, then request fresh suggestions' : null;
      };
      const startedFrames = new Set();
      for (let i = 0; i < answers.length; i++) {
        const a = answers[i];
        const interruption = await readEdits();
        if (interruption || !isCurrent() || list[i].manual || agentEdited(ctx.page, a.key)) {
          results.push({ key: a.key, label: a.label, ok: false, reason: interruption
            ?? 'the intake or page context changed; request fresh suggestions' });
          continue;
        }
        const { frameId, documentId } = aiSnapshotFieldMatches(current, list[i])[0].frame;
        const expected = startedFrames.has(frameId) ? null : ctx.snapshots.map(r => r.result);
        startedFrames.add(frameId);
        dispatched = true;
        // The carrier's stop steps go along: after a reload no fill has told this document about them.
        const answerFrames = await runKit(ctx.tabId, ctx.carrier, (a, snapshots, t, o) => globalThis.__raterKit?.answer(a, snapshots, t, o),
          [[a], expected, guardToken, { stopSteps: Object.keys(ctx.carrier.stopSteps ?? {}), ...(traced(ctx.tabId) ? { trace: true } : {}) }], [frameId]);
        // A missing or conflicting reply does not establish that the carrier left the
        // field alone. Keep the pre-dispatch hold just as for a lost response.
        const received = answerFrames.flatMap(f => (f.result ?? [])
          .map(r => ({ ...r, frameId: f.frameId, documentId: f.documentId })));
        const replies = received.filter(r => r.frameId === frameId && r.key === a.key && r.label === a.label);
        const [reply] = replies;
        // The kit explicitly refuses a guard token from a replaced document.
        const refused = reply?.ok === false && reply.code === 'page.changed';
        if (replies.length !== 1 || typeof reply.ok !== 'boolean'
          || (reply.documentId !== documentId && !refused)) throw new Error('Unconfirmed answer');
        results.push(...received.filter(item => item === reply || item.protected));
      }
      await readEdits('end');
      guarding = false;
      const sameContext = isCurrent();
      const keys = sameContext ? state.agentKeys.get(editOrigin.page) ?? new Set() : null;
      // The agent's own edits while the answers went in (also on a control the carrier redrew, which
      // the recorder cannot match on resume): a later fill keeps them, as after a fill.
      const protectedKeys = results.filter(r => r.protected).map(r => r.key);
      for (const x of list) {
        const mine = results.filter((r) => r.key === x.key && r.label === x.label);
        const ok = !protectedKeys.includes(x.key) && mine.find((r) => r.ok);
        const problem = mine.find((r) => !r.ok && r.code !== 'field.missing') ?? mine[0];
        if (ok) {
          x.origin = aiOriginRecord({ frameId: ok.frameId, documentId: ok.documentId,
            questionHash: aiQuestionHash(x), fieldHash: aiLiveFieldHash({ ...x, current: ok.shown }) });
          x.originAmbiguous = !x.origin;
          x.fieldHash = x.origin?.fieldHash ?? null;
          x.done = sameContext ? decision : 'auto';
          x.error = null;
          if (sameContext) {
            keys.add(x.key);
            x.editScope = editScope(ctx.page);
            state.filled.set(x.key, { path: null, shown: ok.shown });
          }
        } else {
          x.done = null;
          x.error = problem?.reason ?? 'the question is no longer on this page';
        }
        if (sameContext && !ctx.carrier.practice) usage.log(aiDecisionEvent(x, ctx, ok ? decision : 'failed'));
      }
      if (sameContext) state.agentKeys.set(editOrigin.page, keys);
      // On the quote's finishing step after its action was clicked: the printed proposal is no longer
      // the quote on the page (noteChangedAfterDone), approved or not; so is an edit of the agent's meanwhile.
      if (list.some((x) => x.done) || protectedKeys.length) noteChangedAfterDone(ctx.carrier, ctx.page, tabStep(ctx.carrier, ctx.tabId), ctx.tabId);
      if (protectedKeys.length) {
        const maps = tabMaps(ctx.tabId);
        maps.agentPageEdits ??= new Set();
        const editAt = pageEditScope(ctx.page, ctx.carrier, tabStep(ctx.carrier, ctx.tabId), { active: maps.active, shown: maps.unitShown });
        if (editAt) maps.agentPageEdits.add(editAt);
        keepJournal(ctx.tabId);
      }
      await persistGuardedEdits(editOrigin, protectedKeys);
      // Read the original carrier tab even if the panel has since switched to another intake/tab.
      const after = await runKit(ctx.tabId, ctx.carrier, () => (globalThis.__raterKit?.decisionSnapshot() ?? null));
      for (const x of list) if (x.done) {
        x.snapshots = after;
        x.snapshotHash = snapshotFingerprint(after);
      }
      if (sameContext && isCurrent()) ctx.snapshots = after;
      return true;
    } catch (e) {
      // A transport failure after dispatch does not prove that no carrier field changed: keep any
      // possibly-written item blocked as an unconfirmed review hold (never silently unblocked).
      for (const x of list) {
        if (dispatched) {
          if (!x.done) continue;
          x.done = 'auto';
          x.unconfirmed = true;
          x.error = 'the answer was sent but could not be confirmed; review the page before continuing';
        } else {
          x.error = `couldn't reach the page (${String(e?.message ?? e).slice(0, 80)})`;
        }
      }
      return false;
    } finally {
      if (guarding) {
        try {
          const frames = await runKit(ctx.tabId, ctx.carrier, (t) => globalThis.__raterKit?.answerEdits('end', t), [guardToken]);
          // Even a failed answer transport must preserve edits the still-live guards caught.
          const edited = frames.flatMap(frame => frame.result ?? []).filter(item => item?.protected);
          await persistGuardedEdits(editOrigin, edited.map(item => item.key));
          if (edited.length) {
            const maps = tabMaps(ctx.tabId);
            maps.agentPageEdits ??= new Set();
            const editAt = pageEditScope(ctx.page, ctx.carrier, tabStep(ctx.carrier, ctx.tabId), { active: maps.active, shown: maps.unitShown });
            if (editAt) maps.agentPageEdits.add(editAt);
            keepJournal(ctx.tabId);
          }
        } catch { /* a removed or navigating frame no longer has live listeners */ }
      }
      if (prepared && !dispatched) for (const x of list) x.done = null;
      if (dispatched) for (const [sig, x] of entries) if (list.includes(x) && x.done === 'auto') {
        if (!aiActionCurrent(ctx, list)) {
          x.rejected = true;
          x.label = x.pendingLabel;
          x.choice = x.pendingChoice;
          x.contextKey = null;
          x.autoOk = false;
          x.tip = ''; x.checks = [];
        }
        state.aiCache.set(sig, x);
        aiRetiredSignatures.delete(sig);
      }
      // Only while `filling` is still this apply's (as a fill's `finally`: an intake change may have
      // let go of it, stopFillFirst).
      try {
        if (held() || !state.filling) await tellRecorder('resume', ctx.tabId);
      } catch (error) {
        // A lost recorder must not strand the dock or a queued page.
        logCrash(error);
      }
      const owner = held();
      const follow = state.autoPending && isCurrent();
      if (held()) { state.fillingLock = null; state.filling = false; }
      // A page a hold kept back, whose hold lifted while the picks went in.
      resumeHeldFill();
      if (owner) {
        if (typeof renderSteps === 'function') renderSteps();
        if (state.pagePending && !state.filling) runPendingPage?.({ intake: ctx.intake, revision });
        if (follow) scheduleAutoFill(ctx.page);
        // The recorder was paused, so ask for the questions the picks revealed or hid.
        if (dispatched && state.tab?.id === ctx.tabId) scheduleLayout(ctx.page, 'changed');
      }
      if (prepared) await persistAiPending();
    }
  }

  return applyAi;
}
