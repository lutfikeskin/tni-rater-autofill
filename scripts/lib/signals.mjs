// What a period's usage events say that the review (scripts/review.mjs) doesn't show: which builds
// logged them, how far quotes got, what was left to the agent and why, what held Continue, fill
// errors, signs the carrier changed a page, fields the server dropped, the AI assistant by build,
// and each problem report with its build and what the fill was doing around it.
//
// A reporter only: counts and lists, no suggestions (learn.mjs owns those), but for the fieldAliases
// line Renames to review proposes for a renamed field (renamesToReview). For the weekly review
// (.claude/skills/weekly-review), where "which build" tells a problem already fixed from a live one.

import { quoteSessions } from './events.mjs';
import { receivedAt } from './daily.mjs';
import { REPO, testSessionsOf } from './signals/test-sessions.mjs';
import { buildActivity, reviewActivity } from './signals/activity.mjs';
import { progression } from './signals/funnel.mjs';
import { coverageGaps } from './signals/gaps.mjs';
import { reliability } from './signals/reliability.mjs';
import { weeklyNumbers } from './signals/numbers.mjs';
/** @import { ReportEvent, AnswerTotals } from './signals/keys.mjs' */

export { mask } from './signals/keys.mjs';
export {
  MIN_TEST_PREFIX,
  NO_TEST_LIST,
  readTestList,
  testSessionsOf,
  learnerTestRuns,
} from './signals/test-sessions.mjs';
export { TYPED_FROM_INTAKE_MIN_QUOTES, TYPED_FROM_INTAKE_MIN_SHARE } from './signals/gaps.mjs';
export { quoteOutcomes } from './signals/funnel.mjs';
export { renamesToReview } from './signals/renames.mjs';
export { RESTRICTED, isRestricted } from './signals/reliability.mjs';
export { markdown } from './signals/markdown.mjs';

/**
 * @param {ReportEvent[]} all  every event (loadEvents), for which sessions are quotes
 * @param {{since?: string|null, top?: number, testIntakes?: Iterable<string>, testAgents?: Iterable<string>, answerKey?: AnswerTotals|null, root?: string}} opts  since: ISO
 *   time the server received them from; testIntakes: intake fingerprints whose quotes are tests;
 *   testAgents: maintainer initials whose installs' quotes are tests (readTestList().agents);
 *   answerKey: today's rules scored against TNI's answer key (answer-key.mjs scoreKey: `total`,
 *   `decided`, `quotes`, `entries`, `proposed`), when one is configured
 */
export function signals(
  all,
  {
    since = null,
    top: n = 12,
    testIntakes = [],
    testAgents = [],
    answerKey = null,
    root = REPO,
  } = {},
) {
  // An unparsable `since` means no period, not an error.
  const from = since && !Number.isNaN(Date.parse(since)) ? new Date(since).toISOString() : null;
  const testSessions = testSessionsOf(all, testIntakes, { agents: testAgents });
  const periodAll = from ? all.filter((e) => receivedAt(e) >= from) : all;
  // Test runs are left out of everything below, and counted.
  const events = periodAll.filter((e) => !testSessions.has(e.session));
  const quotes = quoteSessions(all);
  const inPeriod = new Set(
    events.filter((e) => e.type === 'intake_loaded' && quotes.has(e.session)).map((e) => e.session),
  );

  const progress = progression(events, inPeriod);
  const gaps = coverageGaps(events, inPeriod, progress.reached, n);
  const health = reliability(events, periodAll, root, n);
  const kpis = weeklyNumbers(
    events,
    periodAll,
    { inPeriod, testSessions, quotes, answerKey },
    progress,
    health,
    gaps,
  );
  return {
    since: from,
    events: events.length,
    quotes: inPeriod.size,
    ...buildActivity(events, inPeriod),
    kpis,
    outcomes: progress.outcomes,
    funnel: progress.funnel,
    ...gaps,
    ...health,
    ...reviewActivity(all, events, periodAll, { from, inPeriod, testSessions, n }),
  };
}
