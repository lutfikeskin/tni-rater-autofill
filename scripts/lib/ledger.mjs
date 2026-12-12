// @ts-check
// The weekly review's ledger read back (step 2 of .claude/skills/weekly-review): each item line of
// the open `weekly-review` issue, the fix that closed it, which builds in the usage log contain that
// fix, and what the period's events from those builds say about it, with the weekly numbers set
// against the ledger's.
//
// A reporter only: it proposes verified / recurred / not exercised from counts; the reviewer
// decides and updates the ledger. scripts/ledger.mjs asks gh and git; nothing here writes anywhere.

import { receivedAt } from './daily.mjs';
import { buildName } from './ledger/builds.mjs';
import { holds, matches, scenarioOf } from './ledger/patterns.mjs';

export * from './ledger/parse.mjs';
export * from './ledger/builds.mjs';
export * from './ledger/trends.mjs';
export { markdown } from './ledger/report.mjs';
export {
  matches,
  parsePattern,
  parseSignature,
  scenarioOf,
  unknownField,
} from './ledger/patterns.mjs';

/** Events the period holds: received at or after `since` (as the signals report counts them). */
export const inPeriod = (events, since) =>
  since ? events.filter((e) => receivedAt(e) >= new Date(since).toISOString()) : events;

const buildHits = () => ({ yes: new Set(), no: new Set(), unknown: new Set() });

const sessionOf = (e) => e.session ?? e.install ?? e.id;

/**
 * What the period's events say about one pattern, counting quotes (sessions), not events.
 * `containsOf(e)`: 'yes' | 'no' | 'unknown' for the event's build. A "verified" that rests only on
 * test runs (the maintainer's own quotes) says so: it is not an agent's quote showing the fix held.
 */
// `history`: every event, also before the period, where a symptom's `when` may have run (a quote
// that loaded its intake before --since and showed the symptom after; the review of PR #293).
export function judgePattern(p, events, containsOf, testSessions = new Set(), history = events) {
  const hit = buildHits();
  const reached = new Set();
  const scenario = scenarioOf(p);
  // A symptom with `when` happens only in a quote where that scenario ran, on any build (W46-08:
  // W44-09's New Venture `when` the notes gave the years counted TNI's standard New Venture too).
  const ran =
    p.kind === 'symptom' && p.when
      ? new Set(history.filter((e) => matches(p.when, e)).map(sessionOf))
      : null;
  for (const e of events) {
    const c = containsOf(e);
    const s = sessionOf(e);
    if (matches(p, e) && (!ran || ran.has(s))) hit[c].add(s);
    if (c === 'yes' && scenario && matches(scenario, e)) reached.add(s);
  }
  // That scenario run before the period, on a build with the fix, in a quote the period saw on such a
  // build, reached it too (the review of PR #293). By the quote's own session only: an install's
  // events without one are many quotes.
  if (ran) {
    const period = new Set(
      events.filter((e) => e.session && containsOf(e) === 'yes').map((e) => e.session),
    );
    for (const e of history)
      if (e.session && period.has(e.session) && containsOf(e) === 'yes' && matches(scenario, e))
        reached.add(e.session);
  }
  const fixed = hit.yes;
  // A text condition (`~`) no event of its type met in the whole history, before the fix too: the
  // message it names may have been reworded, so a "verified" may only mean the words changed
  // (audit 2026-11-07, LEARN-09). A `code=` condition doesn't depend on the wording.
  // Its `when` scenario's text conditions too: a reworded scenario reads as never reached. Each text
  // condition on its own: two that met different events were each met (CodeRabbit on PR #402).
  const neverMet = (type, conds) =>
    conds.some(
      (c) => c.op === '~' && !history.some((e) => (type === '*' || e.type === type) && holds(c, e)),
    );
  const unmatchedText =
    neverMet(p.type, p.conds) || (!!p.when && neverMet(p.when.type, p.when.conds));
  const missing =
    p.kind === 'expect' && p.when ? [...reached].filter((s) => !fixed.has(s)).length : 0;
  const symptom = p.kind === 'symptom';
  let status = 'not exercised';
  if (missing || (symptom && fixed.size)) status = 'recurred';
  else if (fixed.size || (symptom && reached.size)) status = 'verified';
  const tests = countTests(fixed, testSessions);
  const reachedTests = countTests(reached, testSessions);
  const testOnly =
    fixed.size + reached.size > 0 && tests === fixed.size && reachedTests === reached.size;
  if (status === 'verified' && testOnly) status = 'verified (test runs only)';
  return {
    text: p.text,
    kind: p.kind,
    status,
    quotes: fixed.size,
    tests,
    reached: reached.size,
    reachedTests,
    testOnly,
    missing,
    older: hit.no.size,
    unplaced: hit.unknown.size,
    unmatchedText,
  };
}

function countTests(sessions, testSessions) {
  return [...sessions].filter((session) => testSessions.has(session)).length;
}

// How many quotes logged a free-text signature's named event, by whether their build has the fix:
// information for the reviewer, never a status.
function countNamed(cl, events, containsOf, testSessions) {
  const hit = buildHits();
  for (const e of events) if (matches(cl, e)) hit[containsOf(e)].add(sessionOf(e));
  return {
    text: cl.text,
    quotes: hit.yes.size,
    tests: countTests(hit.yes, testSessions),
    older: hit.no.size,
    unplaced: hit.unknown.size,
  };
}

/**
 * Patterns' statuses as one: any recurred; all verified (on test runs only if any is); some
 * verified (in part); else not exercised.
 */
export function combine(statuses) {
  if (!statuses.length) return null;
  if (statuses.includes('recurred')) return 'recurred';
  const verified = statuses.filter((s) => s.startsWith('verified'));
  if (verified.length === statuses.length)
    return verified.every((s) => s === 'verified') ? 'verified' : 'verified (test runs only)';
  if (verified.length) return 'verified in part';
  return 'not exercised';
}

/**
 * One item's proposed status and evidence.
 * @param item  parseItemLine's, with `fix` (fixOf, or null), `prDetails` from gh (`onMain`: true,
 *   false, or null when the merge commit isn't in this clone) and `lookupErrors` (gh failures)
 * @param events  the period's events
 * @param contains  (event) => 'yes' | 'no' | 'unknown' for this item's fix
 * @param history  every event, also before the period (judgePattern)
 */
export function judgeItem(item, events, contains, testSessions = new Set(), history = events) {
  const lookup = (item.lookupErrors ?? []).join('; ');
  const { id, title, type, severity } = item;
  const base = {
    id,
    title,
    type,
    severity,
    inComment: !!item.inComment,
    prs: item.prDetails ?? [],
    fix: item.fix ?? null,
    lookup,
  };
  const decision = (status, note) => ({ ...base, status, note });
  if (item.ticked) return decision('ticked', 'closed in the ledger');
  if (/\bdropped\b/i.test(item.decision)) return decision('dropped', item.decision);
  if (/\bdeferred\b|\bnot approved\b/i.test(item.decision))
    return decision('deferred', item.decision);
  if (!item.fix) {
    const { prs } = base;
    const open = prs.filter((p) => p.state === 'OPEN').map((p) => `#${p.number} open`);
    const unfetched = prs
      .filter((p) => p.state === 'MERGED' && p.onMain === null)
      .map((p) => `#${p.number}'s merge commit not in this clone: git fetch`);
    const offMain = prs
      .filter((p) => p.state === 'MERGED' && p.onMain === false)
      .map((p) => `#${p.number} merged into ${p.base}, not on main`);
    const why =
      [...open, ...unfetched, ...offMain].join(', ') ||
      (/\bDecide\b/i.test(item.type ?? '') && !/\banswer:/i.test(item.decision)
        ? 'question unanswered'
        : item.decision || 'no PR');
    // A failed lookup may have hidden the fixing PR: not "open" on that evidence.
    return decision(lookup ? 'check by hand' : 'still open', why);
  }
  const sig = item.signature;
  if (sig?.error) return decision('check by hand', `signature not read: ${sig.error}`);
  // The builds that logged the period and carry the fix.
  const fixedBuilds = new Set();
  const fixedSessions = new Set();
  for (const e of events) {
    if (contains(e) !== 'yes') continue;
    fixedBuilds.add(buildName(e));
    fixedSessions.add(sessionOf(e));
  }
  const fixedQuotes = fixedSessions.size;
  const builds = [...fixedBuilds];
  const result = (status, detail) => ({ ...base, status, ...detail, builds, fixedQuotes });
  if (!fixedBuilds.size) {
    const note = item.fix.release
      ? `no build with the fix (${item.fix.release} or later) logged this period`
      : 'merged, in no release yet: only a development copy with its commit carries it';
    return result('not exercised', { note });
  }
  if (!sig) return result('check by hand', { note: 'no signature' });
  if (!sig.structured) {
    const named = sig.named.map((cl) => countNamed(cl, events, contains, testSessions));
    const note = named.length
      ? 'free-text signature; its named events, for information'
      : 'free-text signature';
    return result('check by hand', { note, named });
  }
  const patterns = sig.patterns.map((p) =>
    judgePattern(p, events, contains, testSessions, history),
  );
  return result(combine(patterns.map((p) => p.status)), { patterns });
}
