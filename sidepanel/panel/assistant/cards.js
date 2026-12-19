// Render suggestion cards and handle review, rejection and approval.
import * as usage from '../../usage-log.js';
import { assistContextKey } from '../../../src/ai/common.js';
import { switchOn } from '../core/controls.js';
import { aiActionCurrent, aiCurrentAnswerPresent } from '../core/origins.js';
import { persistAiPending } from '../core/pending.js';
import { snapshotHashMatches, snapshotsEqual } from '../core/snapshots.js';
import { state } from '../core/state.js';
import { aiFingerprint } from '../core/storage.js';
import { announce } from '../announce.js';
import { runKit } from '../fill/kit.js';
import { needId, setHead } from '../report-rows.js';
import { editScope, hasAgentPageEdit, tabStep } from '../scope.js';
import { aiDecisionEvent } from './events.js';
import { pendingAi, syncAiBanner } from './pending.js';

/**
 * @param {{
 *   applyAi: ReturnType<typeof import('./approval.js').guardedApproval>,
 *   tabMaps: typeof import('../coordinator.js').tabMaps,
 *   fillPage: typeof import('../fill.js').fillPage,
 *   drawRow: typeof import('../fill.js').drawRow,
 *   recount: typeof import('../coordinator.js').recount,
 *   renderSteps: typeof import('../coordinator.js').renderSteps,
 * }} actions
 */
export function suggestionCards({ applyAi, tabMaps, fillPage, drawRow, recount, renderSteps }) {
  // Each suggestion goes on its question's row (AI suggests …, Use this answer / No thanks; its pick
  // marked among the row's own choices), and each pick the AI put in itself says so there, purple,
  // with Approve and Reject; the dock approves them all. Above the list: Use all, and any suggestion
  // whose question has no row. Said as data (ai-view.jsx draws it): a row's card on its record
  // (`aiCard`, drawn with the row), the rest to the report's holder (`holder.say`).
  function renderAi(holder, suggestions, ctx) {
    let report = state.reportFor;
    const dockKey = `${ctx.tabId}|${ctx.page}`;
    const here = () => report === state.reportFor && aiActionCurrent(ctx, []);
    const rerender = () => {
      if (!here()) return;
      if (holder.isConnected) renderAi(holder, [...new Set([...suggestions, ...pending])], ctx);
      else renderSteps();
    };
    // Puts the AI's answers in; null when it can't start (a fill is running), else what it does, which
    // the button that asked shows as going in until it ends (PutButton).
    const act = (list, decision) => {
      if (state.filling) { announce('Wait for the fill to finish, then try again.'); return null; }
      if (!here() || !aiActionCurrent(ctx, list)) return null;
      return applyAi(list, ctx, decision).then(() => rerender());
    };
    const sure = suggestions.filter((x) => x.autoOk && !x.done && !x.manual && !x.dismissed);
    // Every pick on this page still waiting for approval, also from before an intake or
    // driver/vehicle change (those are labelled), so each one can always be approved or rejected.
    const pending = pendingAi(ctx.tabId, ctx.page);
    const awaiting = pending.filter((x) => !x.rejected && !x.unconfirmed);
    const confirmable = pending.filter((x) => x.rejected || x.unconfirmed);
    const rejectedPending = pending.filter((x) => x.rejected);
    const current = assistContextKey(state.intake?.record, state.active, ctx.carrier?.id);
    const currentHash = aiFingerprint(current);
    const canContinueNow = () => switchOn('autoAdvance', 'auto-advance') && !!ctx.carrier.advance
      && !hasAgentPageEdit(tabMaps(ctx.tabId), ctx.page, ctx.carrier, tabStep(ctx.carrier, ctx.tabId));
    // Card and dock buttons share one review. Recheck its ownership after every
    // asynchronous read: a correction, redraw, or newer fill invalidates old buttons.
    let reviewing = false;
    /**
     * @param {typeof pending} list
     * @param {'approved' | 'rejected' | 'confirm'} decision
     */
    const decide = async (list, decision) => {
      const revision = state.intakeRevision;
      const active = () => revision === state.intakeRevision && !state.filling && !state.closing && !state.resetting && !state.newQuoteFailed
        && here() && state.aiDocks.get(dockKey)?.refresh === rerender && aiActionCurrent(ctx, list);
      const available = () => {
        const waiting = pendingAi(ctx.tabId, ctx.page);
        return active() && list.every(x => waiting.includes(x) && (decision === 'confirm'
          ? x.rejected || x.unconfirmed : !x.rejected && (decision === 'rejected' || !x.unconfirmed)));
      };
      if (reviewing || !list.length || !available()) return;
      reviewing = true;
      try {
        let now = null;
        if (decision !== 'rejected') {
          try {
            now = await runKit(ctx.tabId, ctx.carrier, () => (globalThis.__raterKit?.decisionSnapshot() ?? null));
          } catch { /* an unavailable page cannot prove the answer */ }
          if (!available()) return;
        }
        for (const x of list) {
          const present = now && aiCurrentAnswerPresent(now, x);
          if (decision === 'approved') {
            if (!now) {
              x.confirmError = 'The page is unavailable. Return to it and try again.';
              continue;
            }
            // Approval still requires the whole page to match. A moved choice
            // remains held for explicit review, even when its value looks familiar.
            if (!present || !(x.snapshotHash ? snapshotHashMatches(now, x.snapshotHash)
              : snapshotsEqual(now, x.snapshots ?? ctx.snapshots))) {
              x.rejected = true;
              x.confirmError = null;
              x.error = 'the page changed after this choice; run Fill again and review it';
              state.agentKeys.get(x.editScope ?? editScope(ctx.page))?.delete(x.key);
              continue;
            }
            x.approved = true;
            x.confirmError = null;
            x.error = null;
          } else if (decision === 'confirm') {
            if (!present) {
              x.confirmError = 'The page answer changed; review it.';
              continue;
            }
            x.confirmed = true;
            x.unconfirmed = false;
            x.error = null;
            x.confirmError = null;
          } else {
            x.rejected = true;
            x.confirmError = null;
            x.unconfirmed = false;
          }
          // Confirming an unconfirmed pick is approval. A rejected answer stays
          // rejected even when the agent explicitly confirms its current value.
          const event = decision === 'confirm' ? (x.rejected ? 'rejected_confirmed' : 'approved') : decision;
          if (!ctx.carrier.practice) usage.log(aiDecisionEvent(x, ctx, event));
        }
        await persistAiPending();
        if (!active()) return;
        if (decision === 'rejected') {
          for (const x of list) {
            if (!active() || x.manual) return;
            try {
              await runKit(ctx.tabId, ctx.carrier, (k, l, n) => globalThis.__raterKit?.markKey(k, l, 'needs', n),
                [x.key, x.label, 'AI choice rejected: set this answer yourself']);
            } catch { /* page navigating */ }
          }
        }
        if (!active()) return;
        await syncAiBanner(ctx);
        if (!active()) return;
        rerender();
        if (decision !== 'rejected' && canContinueNow() && !pendingAi(ctx.tabId, ctx.page).length
          && list.every(x => x.approved || x.confirmed)) fillPage();
      } finally {
        reviewing = false;
      }
    };
    // What the suggestion rests on, as the agent reads it (luna.js citedSaid): each cited intake field's
    // label and value, or the TNI rule's text.
    const why = (x) => (x.cited?.length ? `Based on ${x.cited.join(' · ')}` : null);
    // A cited rule shortened there, whole, for the agent to open and check its exceptions (citedRuleFull).
    const rules = (x) => (x.citedRules?.length ? { rules: [...x.citedRules] } : {});
    const answer = (x) => (x.controlKind === 'text' ? `typing “${x.choice}”` : `“${x.choice}”`);
    // Said of a pick waiting for approval that came from before a change, or a retired assistant.
    const notes = (x) => [x.retired ? 'From a retired assistant: review the page answer.' : null,
      (x.contextKey ? x.contextKey !== current : x.contextHash !== currentHash) ? 'Picked before the intake, unit or your defaults changed.' : null].filter(Boolean);
    // What goes on a row (its card, AiCard in ai-view.jsx): the suggestion and its buttons, or what
    // happened to it; null for none.
    const box = (x) => {
      // The agent's own answer is protected: no fill or AI answer replaces it (agentKeys).
      if (x.manual) return { kind: 'mine' };
      if (x.rejected && x.confirmed) return { kind: 'done', text: 'You confirmed the answer on the page.' };
      if (x.rejected) {
        return { kind: 'rejected', text: x.confirmError ?? (x.retired ? 'From a retired assistant: review the page answer.' : 'AI answer rejected: answer it on the page.'),
          confirm: rejectedPending.includes(x) ? () => decide([x], 'confirm') : null };
      }
      if (x.unconfirmed && x.done === 'auto' && !x.approved && !x.confirmed) {
        return { kind: 'unconfirmed', choice: x.choice,
          text: x.confirmError ?? x.error ?? 'the answer was sent but could not be confirmed; review the page before continuing',
          notes: notes(x),
          confirm: () => decide([x], 'confirm'), reject: () => decide([x], 'rejected') };
      }
      if (x.error) return { kind: 'error', text: `The page didn't take the AI answer (${x.error}). Answer it on the page.` };
      if (x.done === 'auto' && !x.approved && !x.confirmed) {
        return { kind: 'picked', choice: x.choice, tip: x.confirmError || x.tip || null, notes: notes(x),
          approve: () => decide([x], 'approved'), reject: () => decide([x], 'rejected') };
      }
      if (x.done) return { kind: 'done', text: `Put in ${answer(x)} (purple on the page).` };
      if (x.dismissed) return null;
      if (x.leave || !x.applyable) {
        // Its recommendation (luna.js nextStep): what to confirm or check, never an answer.
        return { kind: 'tip', says: x.leave ? 'The AI assistant leaves this one to you.' : 'Tip from the AI assistant', tip: x.tip || null, next: x.leave && x.nextStep ? x.nextStep : null };
      }
      return { kind: 'suggest', choice: x.controlKind === 'text' ? `typing “${x.choice}”` : x.choice, tip: x.tip || null, why: why(x), ...rules(x),
        use: () => act([x], 'accepted'),
        noThanks: () => {
          if (!here() || state.filling || x.done || x.dismissed || !aiActionCurrent(ctx, [x])) return;
          x.dismissed = true;
          if (!ctx.carrier.practice) usage.log(aiDecisionEvent(x, ctx, 'dismissed'));
          rerender();
        } };
    };
    // The rows of the report shown (report-rows.js): the AI's word goes on its question's.
    const rows = (state.reportFor?.list ?? []).filter((r) => r.type === 'need');
    const orphans = [];
    for (const x of new Set([...suggestions, ...pending])) {
      const item = rows.find((r) => needId(r) === `${x.key}|${x.label}`);
      const card = box(x);
      if (!item) {
        if (card && !x.manual) orphans.push({ id: orphans.length, label: x.label, card });
        continue;
      }
      // A different card being reviewed must not bring back an offer the
      // agent has already answered on this row.
      if (['answered', 'picked'].includes(item.settled) && !pending.includes(x)) continue;
      item.ai = x;
      item.aiCard = card;
      // The AI's choice among the row's own (marked there): picking it there is accepting it (applyAi).
      const offered = !x.done && !x.manual && !x.dismissed && !x.leave && x.applyable && x.controlKind !== 'text' ? x.choice : null;
      item.aiAccept = offered ? () => act([x], 'accepted') : null;
      item.aiPick = offered;
      // The row says only what the agent settled (answered on the page or here, marked done), else
      // the AI's word: an answer the agent accepted or approved settles it; one waiting for approval
      // (or rejected, or not taken by the page) is still theirs.
      if (!['answered', 'marked', 'picked'].includes(item.settled)) {
        item.note = null;
        const settled = !!x.manual || !!x.confirmed
          || (!!x.done && !x.rejected && !x.error && (x.done !== 'auto' || !!x.approved));
        const waiting = !settled && x.done === 'auto' && !x.rejected && (!x.error || !!x.unconfirmed);
        item.settled = settled ? 'ai' : null;
        item.pending = waiting;
        if (settled) {
          setHead(item, { icon: '✓', value: x.manual ? 'Your answer on the page' : x.choice, tag: x.manual ? { kind: 'you', text: 'You' }
            : { kind: 'ai', text: x.done === 'auto' ? (x.confirmed ? 'AI · confirmed' : 'AI · approved') : 'AI · you chose', title: 'AI assistant suggestion, chosen by you' } });
        } else if (waiting) setHead(item, { icon: '?', value: x.choice, tag: { kind: 'ai', text: x.unconfirmed ? 'AI · confirm' : 'AI picked · approve', title: x.unconfirmed ? 'Sent by the AI assistant but not confirmed: confirm or reject it' : 'Picked by the AI assistant: approve or reject it' } });
        else item.head = null;
      }
      drawRow(item);
    }
    holder.say({ useAll: sure.length > 1 ? { label: `Use all ${sure.length} AI answers`, put: () => act(sure, 'accepted') } : null, orphans });
    // The dock's Approve (dockFor): every pick waiting on this page, or the rejected ones confirmed.
    if (pending.length) state.aiDocks.set(dockKey, {
      canContinue: canContinueNow(),
      refresh: rerender,
      go: () => awaiting.length ? decide(awaiting, 'approved') : decide(confirmable, 'confirm'),
    });
    else state.aiDocks.delete(dockKey);
    recount();
    renderSteps();
    // The dock can mount the current report for the first time during renderSteps.
    report ??= state.reportFor;
  }

  return renderAi;
}
