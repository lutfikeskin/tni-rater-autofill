// Live report totals, time windows and breakdowns. Inputs are the stored events.
import { carrierEvents, isCarrierEvent, markedTests, quoteSessions } from './sessions.mjs';
import { aiSummary } from './ai-summary.mjs';
import { DAY } from './reader.mjs';

export const WINDOWS = { '24h': 1, '7d': 7, '30d': 30 };
const RECENT_ROWS = 40;
const LIST_ROWS = 30;

const receivedAt = (e) => e.receivedAt ?? e.t ?? '';

// Test runs (signals.mjs testSessionsOf): an intake loaded as one or listed by fingerprint (full or
// leading hex), then the agent's latest mark in the panel.
export function testSessions(events, testIntakes = []) {
  const listed = testIntakes.map((x) => String(x).trim().toLowerCase()).filter(Boolean);
  return markedTests(events, listed, null);
}

// RATER_TEST_INTAKES: fingerprints separated by commas, spaces or new lines, each at least 8 hex
// characters (as reviews/test-intakes.txt); anything else is ignored, so a typo hides no quote.
export const testIntakesFrom = (raw) =>
  String(raw ?? '')
    .split(/[\s,]+/)
    .map((x) => x.trim().toLowerCase())
    .filter((x) => /^[0-9a-f]{8,64}$/.test(x));

// The events the review would read (loadEvents): no local test page, no blank pages, "-Reload"
// pages merged, in time order.
export function prepare(events) {
  const all = events
    .map((e) => ({ ...e, page: e.page ? String(e.page).replace(/-Reload$/, '') : e.page }))
    .filter((e) => e.page !== 'blank');
  return carrierEvents(all);
}

const pageOf = (e) => `${e.page ?? '?'}${e.step ? ` › ${e.step}` : ''}`;
const buildOf = (e) => `${e.v ?? '?'} ${e.channel ?? '?'}`;
// One answer of one quote (signals.mjs filledOnce), and one page of one quote.
const answerKey = (e) =>
  `${e.session}|${e.page}|${e.view ?? ''}|${e.key ?? e.q ?? ''}|${e.label ?? ''}`;
const pageKey = (e) => `${e.session}|${e.carrier}|${pageOf(e)}|${e.view ?? ''}`;
const agentChange = (e) => e.type === 'field_change' && e.by === 'agent';

const unfamiliarKey = (e) => `${e.carrier}|${e.page}|${e.label ?? ''}`;

function distinct(events, matches, key) {
  const keys = new Set();
  for (const event of events) {
    if (matches(event)) keys.add(key(event));
  }
  return keys.size;
}

// The fixed numbers of a set of events (one period, test runs already in or out).
function counts(live, quoteCount) {
  const auto = live.filter((e) => agentChange(e) && e.autofilled);
  return {
    quotes: quoteCount,
    pagesFilled: distinct(live, (e) => e.type === 'fill_run' && e.filled > 0, pageKey),
    answersFilled: distinct(
      live,
      (e) => e.type === 'fill_field' && e.result === 'filled',
      answerKey,
    ),
    // Another value or cleared, each answer once per quote as signals.mjs `corrected` (W46-07);
    // reformatted apart; and answers the agent gave where autofill gave none.
    corrected: distinct(
      auto,
      (e) => e.vsAutofill === 'different' || e.vsAutofill === 'cleared',
      answerKey,
    ),
    reformatted: distinct(auto, (e) => e.vsAutofill === 'format', answerKey),
    byHand: live.filter((e) => agentChange(e) && !e.autofilled).length,
    problems: live.filter((e) => e.type === 'problem_report').length,
    unfamiliar: distinct(
      live,
      (e) => e.type === 'fill_field' && e.result === 'unfamiliar',
      unfamiliarKey,
    ),
  };
}

// The same numbers per agent, carrier or build: rows sorted by quotes, then events.
function breakdown(live, started, keyOf) {
  const groups = new Map();
  for (const e of live) {
    // As text: an agent or carrier stored before the server checked their shapes (COMMON_SHAPES in
    // index.mjs) may be any JSON (the upload token is public).
    const raw = keyOf(e);
    if (raw == null) continue;
    const k = String(raw);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }
  // A quote started in the period counts under a key when one of its events there has that key
  // (its carrier's events for a carrier, as an intake has none; its own for an agent or build).
  return [...groups]
    .map(([key, list]) => ({
      key,
      ...counts(
        list,
        distinct(
          list,
          (e) => started.has(e.session),
          (e) => e.session,
        ),
      ),
      last: list.reduce((m, e) => (receivedAt(e) > m ? receivedAt(e) : m), ''),
    }))
    .sort(
      (a, b) =>
        b.quotes - a.quotes || b.answersFilled - a.answersFilled || a.key.localeCompare(b.key),
    );
}

/**
 * What the page shows.
 * @param {object[]} stored  the stored events (any order), at least the last 30 days received
 * @param {{now?: number, window?: string, includeTests?: boolean, testIntakes?: string[]}} opts
 *   window: one of WINDOWS for the breakdowns and lists (the totals show every window)
 */
export function summarize(
  stored,
  { now = Date.now(), window = '7d', includeTests = false, testIntakes = [] } = {},
) {
  const all = prepare(stored);
  const quotes = quoteSessions(all);
  const tests = testSessions(all, testIntakes);
  function period(days) {
    const since = new Date(now - days * DAY).toISOString();
    return all.filter((e) => receivedAt(e) >= since);
  }
  const starts = (list) =>
    new Set(
      list.filter((e) => e.type === 'intake_loaded' && quotes.has(e.session)).map((e) => e.session),
    );
  const keep = (list) => (includeTests ? list : list.filter((e) => !tests.has(e.session)));
  const leftOut = (list) => starts(list.filter((e) => tests.has(e.session))).size;

  const totals = Object.entries(WINDOWS).map(([name, days]) => {
    const inPeriod = period(days);
    const visible = keep(inPeriod);
    return { window: name, ...counts(visible, starts(visible).size), testRuns: leftOut(inPeriod) };
  });
  const live = keep(period(WINDOWS[window] ?? WINDOWS['7d']));
  const started = starts(live);
  const newest = (list) =>
    [...list].sort(
      (a, b) =>
        receivedAt(b).localeCompare(receivedAt(a)) || String(b.t).localeCompare(String(a.t)),
    );
  const test = (e) => tests.has(e.session);

  const activity = newest(
    live.filter((e) =>
      ['intake_loaded', 'fill_run', 'fill_error', 'problem_report'].includes(e.type),
    ),
  )
    .slice(0, RECENT_ROWS)
    .map((e) => ({
      t: e.t,
      agent: e.agent ?? null,
      build: buildOf(e),
      test: test(e),
      carrier: e.carrier ?? null,
      page: e.page ? pageOf(e) : null,
      ...(e.type === 'fill_run'
        ? {
            fill: {
              auto: !!e.auto,
              filled: e.filled ?? 0,
              failed: e.failed ?? 0,
              leftRequired: e.leftRequired ?? 0,
              unknown: e.unknown ?? 0,
              advanced: !!e.advanced,
              pageChanged: !!e.pageChanged,
            },
          }
        : {}),
      kind:
        e.type === 'intake_loaded'
          ? quotes.has(e.session)
            ? 'quote'
            : 'intake'
          : e.type === 'fill_run'
            ? 'fill'
            : e.type === 'fill_error'
              ? 'error'
              : 'problem',
      what:
        e.type === 'intake_loaded'
          ? quotes.has(e.session)
            ? 'Quote started'
            : 'Intake loaded (no carrier page yet)'
          : e.type === 'fill_run'
            ? `${e.auto ? 'Auto fill' : 'Fill'}: ${e.filled ?? 0} filled` +
              `${e.failed ? `, ${e.failed} failed` : ''}${e.leftRequired ? `, ${e.leftRequired} required left` : ''}${e.unknown ? `, ${e.unknown} unfamiliar` : ''}` +
              `${e.advanced ? ', continued' : ''}${e.pageChanged ? ' · page changed?' : ''}`
            : e.type === 'fill_error'
              ? `Fill error: ${String(e.error ?? '').slice(0, 120)}`
              : 'Problem report',
      detail:
        e.type === 'intake_loaded'
          ? [
              e.state,
              e.businessClass,
              e.counts
                ? `${e.counts.vehicles ?? 0} vehicles, ${e.counts.drivers ?? 0} drivers`
                : null,
            ]
              .filter(Boolean)
              .join(' · ')
          : '',
    }));

  const problems = newest(live.filter((e) => e.type === 'problem_report'))
    .slice(0, LIST_ROWS)
    .map((e) => ({
      t: e.t,
      agent: e.agent ?? null,
      build: `${buildOf(e)}${e.commit ? ` ${e.commit}` : ''}`,
      test: test(e),
      carrier: e.carrier ?? null,
      page: e.page ? pageOf(e) : null,
      text: String(e.text ?? '').trim(),
      blockers: Array.isArray(e.blockerList) ? e.blockerList : [],
    }));

  // Questions no rule knew (fill_field `unfamiliar`), once per carrier, page and label, newest first.
  const unknown = new Map();
  for (const e of live) {
    if (e.type !== 'fill_field' || e.result !== 'unfamiliar') continue;
    const k = unfamiliarKey(e);
    const u = unknown.get(k) ?? {
      carrier: e.carrier ?? null,
      page: e.page ? pageOf(e) : null,
      label: e.label ?? '',
      controlKind: e.controlKind ?? null,
      seen: 0,
      quotes: new Set(),
      last: '',
    };
    u.seen++;
    if (e.session) u.quotes.add(e.session);
    if (receivedAt(e) > u.last) u.last = receivedAt(e);
    unknown.set(k, u);
  }
  // Quotes started per UTC day received, the last 30 days (oldest first), for the chart.
  const daily = Array.from({ length: WINDOWS['30d'] }, (_, i) => ({
    day: new Date(now - (WINDOWS['30d'] - 1 - i) * DAY).toISOString().slice(0, 10),
    quotes: 0,
  }));
  const dayIndex = new Map(daily.map((d, i) => [d.day, i]));
  for (const e of keep(period(WINDOWS['30d']))) {
    if (
      e.type === 'intake_loaded' &&
      quotes.has(e.session) &&
      dayIndex.has(receivedAt(e).slice(0, 10))
    )
      daily[dayIndex.get(receivedAt(e).slice(0, 10))].quotes++;
  }
  return {
    now: new Date(now).toISOString(),
    window,
    includeTests,
    totals,
    daily,
    agents: breakdown(live, started, (e) => e.agent ?? null),
    carriers: breakdown(live, started, (e) => (isCarrierEvent(e) ? e.carrier : null)),
    builds: breakdown(live, started, (e) => (e.v || e.channel ? buildOf(e) : null)),
    activity,
    problems,
    unknown: [...unknown.values()]
      .sort((a, b) => b.last.localeCompare(a.last))
      .slice(0, LIST_ROWS)
      .map((u) => ({ ...u, quotes: u.quotes.size })),
    ai: aiSummary(live),
  };
}
