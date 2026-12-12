// Request, check and present suggestions for one fill.
import { redactionTerms } from '../../../src/plan.js';
import { redactor } from '../../../src/usage.js';
import * as usage from '../../usage-log.js';
import { collectItems, pseudonymizeChoices, AssistError, assistContextKey, pageAnswers } from '../../../src/ai/common.js';
import { PROVIDERS, suggest, suggestWithDecisions, verifyWithDecisions } from '../../../src/ai/providers.js';
import { $ } from '../core/controls.js';
import { aiActionCurrent } from '../core/origins.js';
import { aiCacheSignature, aiSettledOnPage } from '../core/pending.js';
import { aiItemFingerprint } from '../core/snapshots.js';
import { state } from '../core/state.js';
import { aiFingerprint } from '../core/storage.js';
import { tabMaps } from '../coordinator/sessions.js';
import { drawRow } from '../fill/rows.js';
import { runKit } from '../fill/kit.js';
import { aiHolder } from '../ai-view.jsx';
import { assistPageWithDecisions } from '../decisions-assist.js';
import { aiSettings } from '../usage/settings.js';
import { agentEdited } from '../scope.js';
import { spentOf, leaveCounts, lunaTrace, aiContextEvents, aiLeaveEvents } from './events.js';
import { pendingAi, syncAiBanner } from './pending.js';
import { runGuardian } from './guardian.js';
import { suggestionCards } from './cards.js';

/**
 * @param {{
 *   applyAi: ReturnType<typeof import('./approval.js').guardedApproval>,
 *   openSettings: typeof import('../record.js').openSettings,
 *   recount: typeof import('../coordinator.js').recount,
 *   renderSteps: typeof import('../coordinator.js').renderSteps,
 *   fillPage: typeof import('../fill.js').fillPage,
 * }} actions
 */
export function pageAssistance({ applyAi, openSettings, recount, renderSteps, fillPage }) {
  const renderAi = suggestionCards({
    applyAi, tabMaps, fillPage, drawRow, recount, renderSteps,
  });

  // ctx: { tabId, page, carrier } of the fill these frames came from.
  async function runAssist(frames, ctx) {
    // The quote the review is for: its ai_suggest is logged as that quote's, also when the intake was
    // replaced while Luna answered (usage-log.js log keeps an event's own session and intakeId).
    const origin = usage.currentSession();
    const record = state.intake?.record;
    const active = { ...state.active };
    // What Luna's answers rest on (assistContextKey): the intake as Luna sees it, the driver/vehicle,
    // and the carrier's rules with the agent's own defaults. Compared again before any answer is used.
    ctx = { ...ctx, intake: state.intake, tabUrl: state.tab?.url, contextKey: assistContextKey(record, active, ctx.carrier?.id) };
    const cfg = await aiSettings();
    if (!cfg.on || !record || !aiActionCurrent(ctx, []) || ctx.contextKey !== assistContextKey(state.intake?.record, state.active, ctx.carrier?.id)) return;
    if (cfg.decisionsReady) runGuardian(frames, ctx, cfg, origin).catch(() => {});
    const provider = PROVIDERS[cfg.provider];
    // Questions the agent (or an applied AI answer) already settled on this page are not asked again.
    const collected = collectItems(frames);
    // A question whose choices name the client goes to Luna with placeholders, and its pick comes back
    // as the page's own choice; one whose choices code can't tell apart stays with the agent
    // (pseudonymizeChoices, common.js).
    const named = pseudonymizeChoices(collected.items, record);
    const items = collected.items.filter(x => !named.held.includes(x) && !agentEdited(ctx.page, x.key) && !aiSettledOnPage(ctx.tabId, ctx.page, x));
    const blocked = [...collected.blocked, ...named.held];
    // Messages, the approval card and suggestions without a list item go above "Needs you", in the
    // report's holder (aiHolder in ai-view.jsx), which draws what it is told (`say`).
    const head = $('report').querySelector('.needs-head');
    const placed = () => {
      const made = aiHolder();
      if (head) head.before(made.node); else $('report').append(made.node);
      return made;
    };
    if (!items.length) {
      // Nothing new to ask, but AI picks still waiting for approval keep their card.
      // They are what it draws (and draws again once decided), so an approved one says it went in.
      const pending = pendingAi(ctx.tabId, ctx.page);
      if (pending.length) renderAi(placed(), pending, ctx);
      return;
    }
    const holder = placed();
    if (!cfg.ready && !cfg.decisionsReady) {
      holder.say({ needsKey: { text: `The AI assistant needs an ${provider.keyLabel}. `, add: () => openSettings('ai-openai-key') } });
      return;
    }
    const run = ++state.aiRun;
    ctx.run = run;
    try {
      ctx.snapshots = await runKit(ctx.tabId, ctx.carrier, () => (globalThis.__raterKit?.decisionSnapshot() ?? null));
    } catch { return; }
    // Why this request's answer can't be used at all: its settings, tab, page, intake or
    // driver/vehicle are no longer the panel's. Null while they are.
    const discardWhy = () => (run < state.aiSettingsRun ? 'the assistant settings changed'
      : !aiActionCurrent(ctx, []) ? 'the tab or page changed'
      : ctx.contextKey !== assistContextKey(state.intake?.record, state.active, ctx.carrier?.id) ? 'the intake, driver/vehicle or your defaults changed' : null);
    // Why this request (or its answer) no longer fits what the panel shows; null while it does. A
    // newer request or a redrawn report alone doesn't make the answer wrong: it is cached, and the
    // newer request waits for it (2026-10-09 to 10-26: 12 of 58 page reviews were thrown away, most
    // on GEICO's quote page while a fill of the same page redrew it).
    const staleWhy = () => discardWhy() ?? (run !== state.aiRun ? 'a newer request'
      : !holder.isConnected ? 'the panel was redrawn' : null);
    const stale = () => !!staleWhy();
    // A dropped answer never leaves "Asking…" on screen (2026-10-05 FL run: Luna answered in 17 s,
    // the panel kept waiting for minutes).
    // Also in a report kept while another tab or step is in front: it says so when that one is back.
    const dropped = (what, next = 'Click Fill this page to ask again.') => {
      if (run !== state.aiRun) { holder.remove(); return; }
      holder.say({ bad: `AI assistant: ${what}. ${next}` });
    };
    // Reuse an answer for the same question (as the page shows it now) in the same intake and
    // driver/vehicle, model and policy. Not keyed on the rest of the page: every automatic
    // follow-up fill changes that, which asked the assistant again each time. Putting an answer in still
    // checks the page snapshot (applyAi), and approving checks it again.
    const contextHash = aiFingerprint(ctx.contextKey);
    const sigOf = x => aiCacheSignature({ tabId: ctx.tabId, page: ctx.page, model: cfg.model, policy: provider.policy, contextHash, itemHash: aiItemFingerprint(x), quoteHash: aiFingerprint(ctx.tabUrl) });
    const asking = (n) => holder.say({ wait: `Asking the AI assistant about ${n} question${n === 1 ? '' : 's'} left for you…` });
    // Questions an earlier request is still asking (same signature: this page as it shows them now)
    // are waited for, not asked again: its answer is cached when it comes.
    const earlier = [...new Set(items.map((x) => state.aiAsking.get(sigOf(x))).filter(Boolean))];
    if (earlier.length) {
      asking(items.filter((x) => !state.aiCache.has(sigOf(x))).length);
      await Promise.all(earlier);
      if (stale()) { dropped(`${staleWhy()} while it was answering, so nothing was applied`); return; }
    }
    const missing = items.filter((x) => !state.aiCache.has(sigOf(x)));
    if (missing.length) {
      asking(missing.length);
      const started = Date.now();
      // The page's other choice questions and their answers go along as context (redacted, bounded,
      // never typed values): what the agent sees beside the questions left to them.
      const context = { record, carrier: ctx.carrier.id, page: ctx.page, active, pageAnswers: pageAnswers(ctx.snapshots, missing, record) };
      // Which model answers (decisions-assist.js): Luna when it is set up (OpenAI Decisions may then
      // cross-check its picks), else Decisions alone.
      const logged = { type: 'ai_suggest', carrier: ctx.carrier.id, page: ctx.page, model: cfg.model, items: missing.length, blocked: blocked.length,
        engine: cfg.ready || !cfg.decisionsReady ? 'luna' : 'decisions', session: origin?.id ?? null, intakeId: origin?.intakeId ?? null };
      /** @type {(value?: any) => void} */
      let answered = () => {};
      const sigs = missing.map(sigOf);
      const pending = new Promise((resolve) => { answered = resolve; });
      sigs.forEach((sig) => state.aiAsking.set(sig, pending));
      // What each group of the review saw and answered (ai_context), logged with its ai_suggest.
      const seen = [];
      const contexts = (prompt, suggestions) => (ctx.carrier.practice ? [] : aiContextEvents(seen, ctx, record, { ...logged, policy: provider.policy, promptHash: prompt }, suggestions));
      try {
        // Stopped between model calls only for an answer that would be discarded.
        const result = await assistPageWithDecisions(
          missing.map(named.toSend),
          context,
          cfg,
          { suggest, suggestWithDecisions, verifyWithDecisions },
          { isStale: () => !!discardWhy(), ...lunaTrace(ctx), capture: (x) => seen.push(x) },
        );
        const fresh = result.suggestions.map(named.restore);
        // An answer that came too late is still logged (its tokens were spent), with the reason.
        const why = discardWhy();
        if (!ctx.carrier.practice) usage.log({ ...logged, ...(result.engine === 'decisions' ? { engine: 'decisions' } : {}), ms: Date.now() - started, suggested: fresh.filter(x => !x.leave).length,
          leave: fresh.filter(x => x.leave).length, autoOk: fresh.filter(x => x.autoOk).length, ...leaveCounts(fresh),
          tokensIn: result.tokensIn, tokensOut: result.tokensOut, modelCalls: result.modelCalls,
          reasoningTokens: result.reasoningTokens, cachedTokens: result.cachedTokens, cacheWriteTokens: result.cacheWriteTokens,
          ...(result.promptHash ? { promptHash: result.promptHash } : {}), ...(why ? { error: `Answer discarded: ${why}.` } : {}) },
          // A discarded answer left nothing to the agent: no ai_leave (CodeRabbit on PR #413).
          ...(why ? [] : aiLeaveEvents(fresh, ctx, redactor(redactionTerms(record)))), ...contexts(result.promptHash, result.suggestions));
        if (why) { dropped(`it answered after ${why}, so nothing was applied`); return; }
        // Its policy is the provider's (restored picks are retired by it, core.js); which model
        // answered stays on the pick as `engine`, for its ai_decision.
        fresh.forEach(x => state.aiCache.set(sigOf(x), {
          ...x, engine: x.provider === 'decisions' ? 'decisions' : 'luna', policy: provider.policy, contextKey: ctx.contextKey, contextHash, itemHash: aiItemFingerprint(x), quoteHash: aiFingerprint(ctx.tabUrl),
        }));
      } catch (e) {
        const msg = e instanceof AssistError ? e.message : 'The AI assistant could not review this page. Nothing was applied.';
        // Which prompt failed (luna.js suggest: error.promptHash), only as its 12 hex characters, and what
        // a failed or dropped review spent before it stopped (error.usage).
        const prompt = /^[0-9a-f]{12}$/.test(e?.promptHash ?? '') ? { promptHash: e.promptHash } : {};
        if (!ctx.carrier.practice) usage.log({ ...logged, ms: Date.now() - started, ...prompt, ...spentOf(e), error: redactor(redactionTerms(record))(msg).slice(0, 200) }, ...contexts(prompt.promptHash));
        if (!stale()) holder.say({ bad: /AI assistant/.test(msg) ? msg : `AI assistant: ${msg}` });
        else dropped(`${staleWhy()} while it was answering, so nothing was applied`);
        return;
      } finally {
        sigs.forEach((sig) => { if (state.aiAsking.get(sig) === pending) state.aiAsking.delete(sig); });
        answered();
      }
    }
    const suggestions = items.map((x) => state.aiCache.get(sigOf(x))).filter(Boolean);
    if (stale()) { dropped(`${staleWhy()} before its answers were shown, so nothing was applied`); return; }
    let applied = false;
    if (cfg.auto) {
      const picks = suggestions.filter((x) => x.autoOk && !x.done && !x.dismissed);
      // Anything sent to the page counts, also an answer that couldn't be confirmed.
      if (picks.length) { await applyAi(picks, ctx, 'auto'); applied = picks.some((x) => x.done); }
    }
    if (!stale()) renderAi(holder, suggestions, ctx);
    else if (applied) dropped(`${staleWhy()} after its selections were put in`, 'Click Fill this page to review them before continuing.');
    else dropped(`${staleWhy()} before its answers were shown, so nothing was applied`);
    syncAiBanner(ctx);
  }

  return runAssist;
}
