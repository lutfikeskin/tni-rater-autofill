import { answerOnce } from '../../../server/service/sessions.mjs';
import { isOwnDefault } from '../agent-defaults.mjs';
import { median, questionOf } from './keys.mjs';
/** @import { ReportEvent, AnswerTotals } from './keys.mjs' */

const keyCounts = (t) =>
  Object.fromEntries(
    ['cells', 'right', 'wrong', 'missed', 'invented', 'unsure', 'unkeyed'].map((x) => [x, t[x]]),
  );

/**
 * @param {ReportEvent[]} events
 * @param {ReportEvent[]} periodAll
 * @param {{inPeriod: Set<string>, testSessions: Set<string>, quotes: Set<string>, answerKey: AnswerTotals|null}} context
 */
export function weeklyNumbers(
  events,
  periodAll,
  { inPeriod, testSessions, quotes, answerKey },
  { outcomes, perQuote },
  { restricted },
  { left },
) {
  // The fixed weekly numbers (the brief tracks them week over week): per quote, so a quote filled
  // twenty times counts once.
  // Each autofilled answer the agent changed counts once per quote, as the filled ones do (W46-07:
  // counting every change event, one answer changed three times was three).
  const agentChanges = events.filter(
    (e) => e.type === 'field_change' && e.by === 'agent' && e.autofilled,
  );
  const correctedOnce = new Set(
    agentChanges
      .filter((e) => e.vsAutofill === 'different' || e.vsAutofill === 'cleared')
      .map(answerOnce),
  );
  const corrected = correctedOnce.size;
  // agent defaults: of those, answers the fill gave from the agent's own default (its last fill of the
  // answer said so): the agent overriding themselves, not a TNI rule to review.
  const filledSource = new Map(
    events
      .filter((e) => e.type === 'fill_field' && e.result === 'filled')
      .map((e) => [answerOnce(e), e.source]),
  );
  const correctedOwnDefault = [...correctedOnce].filter((k) =>
    isOwnDefault(filledSource.get(k)),
  ).length;
  const reformatted = new Set(agentChanges.filter((e) => e.vsAutofill === 'format').map(answerOnce))
    .size;
  const asks = events.filter((e) => e.type === 'ai_suggest');
  const per = (x, q) => (q ? Math.round((x / q) * 10) / 10 : null);
  const percent = (x, q) => (q ? Math.round((x / q) * 100) : null);
  // Luna's answers and what became of them (audit 2026-11-07, AI-07): counts and ids only.
  const answered = asks.filter((a) => !a.error);
  const asked = answered.reduce((n, a) => n + (Number(a.items) || 0), 0);
  const suggested = answered.reduce((n, a) => n + (Number(a.suggested) || 0), 0);
  const aiDecisions = events.filter((e) => e.type === 'ai_decision');
  const decided = aiDecisions.filter((e) =>
    ['accepted', 'approved', 'dismissed', 'rejected'].includes(e.decision),
  );
  // An answer Luna put in (the agent's Use, or an automatic pick) that the agent changed afterwards
  // on the same quote, page, view (tab, and vehicle or driver) and question: a signal for review,
  // not a count of wrong answers, since a wrong answer the agent left in place isn't counted and a
  // client may have changed their mind. Each answer once. A decision from a build that logged no
  // view (before 2026-11-07) matches a change in any view of its page (CodeRabbit on PR #413).
  // A question without a code (AmWINS, GEICO) by its label, masked as the report masks it: both
  // events log it redacted the same way, and neither logs the control's key (CodeRabbit on PR #413).
  const aiOnce = (e, view = e.view ?? '') => `${e.session}|${e.page}|${view}|${questionOf(e)}`;
  const putIn = new Map();
  for (const e of aiDecisions.filter(
    (x) => (x.decision === 'accepted' || x.decision === 'auto') && questionOf(x),
  )) {
    const k = aiOnce(e, e.view ?? '*');
    if (!putIn.has(k)) putIn.set(k, e.t);
  }
  const changedAfter = new Set();
  for (const e of events) {
    if (e.type !== 'field_change' || e.by !== 'agent' || !questionOf(e)) continue;
    const k = [aiOnce(e), aiOnce(e, '*')].find((x) => putIn.has(x));
    if (k && e.t > putIn.get(k)) changedAfter.add(k);
  }
  const allDone = Object.values(outcomes).reduce((a, o) => a + o.done, 0);
  const carrierQuotes = Object.values(outcomes).reduce((a, o) => a + o.quotes, 0);
  return {
    quotes: inPeriod.size,
    carrierQuotes,
    testRunsLeftOut: new Set(
      periodAll
        .filter(
          (e) => e.type === 'intake_loaded' && testSessions.has(e.session) && quotes.has(e.session),
        )
        .map((e) => e.session),
    ).size,
    filledPerQuote: per(filledSource.size, inPeriod.size),
    correctedPer100Filled: filledSource.size
      ? Math.round((corrected / filledSource.size) * 1000) / 10
      : null,
    corrected,
    correctedOwnDefault,
    reformatted,
    leftPerQuote: Object.fromEntries(
      Object.entries(left).map(([r, group]) => [r, per(group.answers, inPeriod.size)]),
    ),
    donePercent: carrierQuotes ? Math.round((allDone / carrierQuotes) * 100) : null,
    medianMinutesDone: median(
      perQuote.filter((q) => q.done).map((q) => (q.last - q.first) / 60000),
    ),
    problemReportsPer10Quotes: per(
      events.filter((e) => e.type === 'problem_report').length * 10,
      inPeriod.size,
    ),
    problemReportsInTestRuns: periodAll.filter(
      (e) => e.type === 'problem_report' && testSessions.has(e.session),
    ).length,
    aiRequests: asks.length,
    aiErrorPercent: asks.length
      ? Math.round((asks.filter((a) => a.error).length / asks.length) * 100)
      : null,
    aiSuggestedPercent: percent(suggested, asked),
    aiAcceptedPercent: percent(
      decided.filter((e) => e.decision === 'accepted' || e.decision === 'approved').length,
      decided.length,
    ),
    aiPutIn: putIn.size,
    aiChangedLater: changedAfter.size,
    restrictedActions: restricted.reduce((x, [, c]) => x + c, 0),
    // Not the period's: today's rules on the keyed quotes, whenever they were recorded.
    // All keyed answers, and those the reviewer decided (not confirmed as proposed) apart.
    answerKey: answerKey
      ? {
          quotes: answerKey.quotes,
          entries: answerKey.entries,
          proposed: answerKey.proposed,
          all: keyCounts(answerKey.total),
          decided: keyCounts(answerKey.decided),
        }
      : null,
  };
}
