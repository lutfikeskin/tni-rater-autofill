// Record AI choices, costs and reasons for leaving a question unanswered.
import { redactionTerms } from '../../../src/plan.js';
import { redactor } from '../../../src/usage.js';
import { state } from '../core/state.js';
import { viewOf } from '../coordinator/views.js';

// The usage counters a failed Luna review carries (luna.js: error.usage), for its ai_suggest event:
// the calls made before it failed or was dropped were paid for. None for a call never answered.
function spentOf(e) {
  const u = e?.usage;
  if (!u || typeof u !== 'object') return {};
  const keys = ['modelCalls', 'tokensIn', 'tokensOut', 'reasoningTokens', 'cachedTokens', 'cacheWriteTokens'];
  return Object.fromEntries(keys.filter((k) => Number.isFinite(u[k]) && u[k] >= 0).map((k) => [k, u[k]]));
}

// Why Luna left questions, as counts (luna.js / decisions.js leaveWhy): it said information is
// missing, saw a conflict, chose to leave, cited nothing usable, its answer failed the evidence
// or confidence check (`unverified` / `lowConfidence`), or the question was too large to ask at all.
function leaveCounts(suggestions) {
  const field = {
    missing: 'leaveMissing',
    conflict: 'leaveConflict',
    chose: 'leaveChose',
    noSource: 'leaveNoSource',
    unverified: 'leaveUnverified',
    lowConfidence: 'leaveUnverified',
    tooLarge: 'leaveTooLarge',
  };
  const out = Object.fromEntries([...new Set(Object.values(field))].map((k) => [k, 0]));
  for (const x of suggestions) if (x.leave && field[x.leaveWhy]) out[field[x.leaveWhy]]++;
  return out;
}

// While a developer recording runs on this tab: each Luna call goes into it (kind `luna`), what it was
// asked and answered, every string through the recording's redactor (docs/developer-recording.md).
// Audit 2026-11-07, AI-08: a wrong suggestion couldn't be traced to the rules, the context or the model.
function lunaTrace(ctx) {
  const rec = state.recording;
  if (!rec || rec.stopping || rec.tabId !== ctx.tabId) return {};
  const redactAll = (v) => (typeof v === 'string' ? rec.redact(v) : Array.isArray(v) ? v.map(redactAll)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactAll(x)])) : v);
  return { trace: (x) => {
    if (state.recording !== rec || rec.stopping) return;
    rec.store.add([{ kind: 'luna', t: Date.now(), frame: 0, page: ctx.page, ...redactAll(x) }]);
  } };
}

function aiDecisionEvent(x, ctx, decision) {
  const redact = redactor(redactionTerms(state.intake.record));
  return {
    // Its view (tab, vehicle or driver), as the field changes after it have (CodeRabbit on PR #413).
    type: 'ai_decision', carrier: ctx.carrier.id, page: ctx.page, view: viewOf(ctx.tabId, ctx.page, ctx.carrier), q: x.q ?? null, label: redact(x.label), controlKind: x.controlKind,
    decision, choice: x.controlKind !== 'text' && x.choice ? redact(x.choice) : undefined,
    engine: x.engine === 'decisions' || x.engine === 'luna' ? x.engine : undefined, model: x.model, policy: x.policy, promptHash: x.promptHash ?? undefined, basis: x.basis, intakePath: x.intakePath, reason: x.error ? redact(x.error) : undefined,
    // Which TNI rules the pick cites, by id (audit 2026-11-07, AI-07).
    ruleIds: x.ruleIds?.length ? x.ruleIds.slice(0, 12) : undefined,
  };
}

// What a page review's groups saw and answered (luna.js safeCapture, decisions.js decisionsCapture),
// one ai_context each, as the quote the review began in (`logged`'s session and intake), with the
// engine, policy, model and prompt of the call that made it, every string through the intake's
// redactor as ai_decision's label and choice are. On a Luna group, `crossCheck` says for each pick
// the Decisions cross-check judged (decisions-assist.js) whether it agreed: a check that failed or
// wasn't set up judged none. A request too large for the server (90 KiB, under its
// MAX_CONTEXT_BYTES) goes without it (`truncated`), its answers kept.
function aiContextEvents(seen, ctx, record, logged, suggestions = []) {
  const maxBytes = 90 * 1024;
  const redact = redactor(redactionTerms(record));
  const redactAll = (v) => (typeof v === 'string' ? redact(v) : Array.isArray(v) ? v.map(redactAll)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactAll(x)])) : v);
  const bytes = (x) => new TextEncoder().encode(JSON.stringify(x)).length;
  // A verdict is a pick the check agreed with, or one it refused with its reason (crossModelNote).
  const verdicts = new Map((suggestions ?? []).filter((s) => s?.crossModelVerified === true || (s?.crossModelVerified === false && s.crossModelNote))
    .map((s) => [s.id, s.crossModelVerified === true]));
  return seen.map((x) => {
    const engine = x.engine === 'decisions' ? 'decisions' : 'luna';
    const judged = engine === 'luna' ? Object.keys(x.refs ?? {}).filter((id) => verdicts.has(id)) : [];
    const event = {
      type: 'ai_context', carrier: ctx.carrier.id, page: ctx.page, view: viewOf(ctx.tabId, ctx.page, ctx.carrier),
      session: logged.session, intakeId: logged.intakeId, engine, model: x.model ?? logged.model, policy: x.policy ?? logged.policy,
      promptHash: x.promptHash ?? logged.promptHash ?? undefined,
      request: redactAll(x.request), refs: x.refs, answer: redactAll(x.answer), check: redactAll(x.check), error: x.error ? redact(x.error) : null,
      ...(judged.length ? { crossCheck: Object.fromEntries(judged.map((id) => [id, verdicts.get(id)])) } : {}),
    };
    return bytes(event) > maxBytes ? { ...event, request: null, truncated: true } : event;
  });
}

// One per question Luna left (audit 2026-11-07, AI-07): which question, why, and the intake field it
// maps to, if any; the questions it keeps leaving are where a deterministic rule would pay off.
function aiLeaveEvents(list, ctx, redact) {
  return list.filter((x) => x.leave).map((x) => ({
    type: 'ai_leave', carrier: ctx.carrier.id, page: ctx.page, q: x.q ?? null, label: redact(x.label ?? ''), controlKind: x.controlKind,
    leaveWhy: x.leaveWhy ?? null, intakePath: x.rulePath ?? null,
  }));
}

export { spentOf, leaveCounts, lunaTrace, aiDecisionEvent, aiContextEvents, aiLeaveEvents };
