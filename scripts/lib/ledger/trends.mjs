// @ts-check
// Compare weekly counters, taking changes in their definitions into account.

export const MIN_TREND_QUOTES = 10;
const LEFT = ['unfamiliar', 'leftRequired', 'noData', 'failed'];
// The numbers the brief tracks week over week, in the brief template's order; `better`: +1 higher
// is better, -1 lower is, 0 neither; `pick`: which number of the ledger's cell (parentheses aside).
// `redefined`: how a ledger's label says the number was counted under its new definition
// (`current`), what changed, and `at`, when it changed, only for a row whose label lagged the count
// (a ledger opened after `at` counted the new way under the old label); without `at` the label alone
// decides. A row redefined more than once lists each change, oldest first; a ledger number counted
// before any of them gets no trend (weeklyRows), and the report names each change it missed.
export const NUMBERS = [
  {
    label: 'Quotes (any carrier · per carrier)',
    match: /^Quotes \(/i,
    show: (k) => `${k.quotes} · ${k.carrierQuotes}`,
    n: (k) => k.quotes,
    better: 0,
  },
  // A printed Progressive quote is done since PR #108 (carrier-reports.mjs finalPage, finalClick; merged
  // 2026-10-20 08:08 UTC); until then the row read "reached the carrier's final page". GEICO's printed
  // quote (/PrintQuote) is done since W48-03 (2026-11-13); until then the row read "… or printed",
  // and the label changed with the count in one commit (no `at`).
  {
    label: "Quotes done (reached the carrier's final page or printed, GEICO's PrintQuote too)",
    match: /^Quotes done/i,
    show: (k) => (k.donePercent == null ? '—' : `${k.donePercent}%`),
    n: (k) => k.donePercent,
    better: 1,
    redefined: [
      {
        name: 'Quotes done',
        at: '2026-10-20T08:08:38Z',
        current: /\bprinted\b/i,
        change:
          'a printed Progressive quote (Print/Send or its PDF) counts as done since 2026-10-20',
      },
      {
        name: 'Quotes done',
        current: /\bGEICO\b/i,
        change:
          "GEICO's printed quote proposal (/PrintQuote) counts as done since 2026-11-13 (W48-03)",
      },
    ],
  },
  {
    label: 'Median minutes for a done quote',
    match: /^Median minutes/i,
    show: (k) => `${k.medianMinutesDone ?? '—'}`,
    n: (k) => k.medianMinutesDone,
    better: -1,
  },
  {
    label: 'Answers filled by the rules, per quote',
    match: /^Answers filled/i,
    show: (k) => `${k.filledPerQuote ?? '—'}`,
    n: (k) => k.filledPerQuote,
    better: 1,
  },
  // Each answer once per quote since W46-07 (PR #293); until then every change event counted. The label
  // changed with the count in one commit, so a ledger whose label doesn't say "once per" counted the
  // old way whenever it was opened (no `at`: a ledger from a build without #293 counts events).
  {
    label: 'Autofilled answers corrected, per 100 filled (each answer once per quote)',
    match: /^Autofilled answers/i,
    show: (k) => `${k.correctedPer100Filled ?? '—'} (${k.corrected})`,
    n: (k) => k.correctedPer100Filled,
    better: -1,
    redefined: {
      name: 'Autofilled answers corrected',
      current: /\bonce per\b/i,
      change:
        'each corrected answer counts once per quote since 2026-11-05 (W46-07); before, every change event counted',
    },
  },
  {
    label: `Left to the agent per quote (${LEFT.join(' / ')})`,
    match: /^Left to the agent/i,
    show: (k) => LEFT.map((r) => k.leftPerQuote?.[r] ?? 0).join(' / '),
    n: (k) => LEFT.reduce((a, r) => a + (k.leftPerQuote?.[r] ?? 0), 0),
    pick: /** @type {const} */ ('sum'),
    better: -1,
  },
  {
    label: 'Problem reports per 10 quotes',
    match: /^Problem reports/i,
    show: (k) =>
      `${k.problemReportsPer10Quotes ?? '—'}${k.problemReportsInTestRuns ? ` (plus ${k.problemReportsInTestRuns} in test runs)` : ''}`,
    n: (k) => k.problemReportsPer10Quotes,
    better: -1,
  },
  {
    label: 'AI requests · error rate',
    match: /^AI requests/i,
    show: (k) => `${k.aiRequests} · ${k.aiErrorPercent ?? '—'}%`,
    n: (k) => k.aiErrorPercent,
    pick: 1,
    better: -1,
  },
  {
    label: 'Restricted actions by the extension (must be 0)',
    match: /^Restricted actions/i,
    show: (k) => `${k.restrictedActions}`,
    n: (k) => k.restrictedActions,
    better: -1,
    zero: true,
  },
];

// The number a ledger cell gives: "46 · 7% (0.9.9: 24 requests, 1 error)" → 7 for pick 1.
/**
 * @param {string|number|null|undefined} cell
 * @param {number|'sum'} pick
 */
export function cellNumber(cell, pick = 0) {
  const nums = [
    ...String(cell ?? '')
      .replace(/\([^)]*\)/g, ' ')
      .matchAll(/-?\d+(?:\.\d+)?/g),
  ].map((m) => Number(m[0]));
  if (!nums.length) return null;
  if (pick === 'sum') return Math.round(nums.reduce((a, b) => a + b, 0) * 10) / 10;
  return nums[pick] ?? null;
}

/**
 * This period's weekly numbers (signals' `kpis`) beside the ledger's, with a trend only when both
 * periods have at least MIN_TREND_QUOTES quotes: below that a change is noise. A ledger number
 * counted before its definition changed (`redefined`: its label lacks the new wording, and, for a
 * row whose label lagged its count, the ledger issue, when `createdAt` is known, was opened before
 * the change) gets no trend either: the
 * two periods count it differently.
 * @param {{quotes: number}} kpis
 * @param {{column?: string, values: Record<string, string>}|null} previous
 * @param {{createdAt?: string|null}} opts  createdAt: when the ledger issue was opened (gh), if known
 */
export function weeklyRows(kpis, previous, { createdAt = null } = {}) {
  const prev = previous?.values ?? {};
  const labels = Object.keys(prev);
  const prevLabel = (row) => labels.find((label) => row.match.test(label));
  const prevQuotes = cellNumber(prev[prevLabel(NUMBERS[0])]);
  const enough =
    kpis.quotes >= MIN_TREND_QUOTES && prevQuotes != null && prevQuotes >= MIN_TREND_QUOTES;
  const counted =
    createdAt && !Number.isNaN(Date.parse(createdAt)) ? new Date(createdAt).toISOString() : null;
  const redefined = [];
  const rows = NUMBERS.map((row) => {
    const label = prevLabel(row);
    const before = label == null ? null : cellNumber(prev[label], row.pick ?? 0);
    const now = row.n(kpis);
    // The ledger's label names the definition it was counted under, unless the row's label lagged its
    // count (`at`) and the issue was opened after the change (its label copied from an older report).
    const missed =
      label == null
        ? []
        : []
            .concat(row.redefined ?? [])
            .filter((d) => !d.current.test(label) && !(d.at && counted && counted >= d.at));
    const old = missed.length > 0;
    if (old && before != null)
      redefined.push({ name: missed[0].name, change: missed.map((d) => d.change).join('; and ') });
    let trend = '—';
    if (row.zero && now > 0) trend = 'must be 0';
    else if (now == null || before == null) trend = '—';
    else if (!enough) trend = 'too few quotes';
    else if (old) trend = 'definition changed';
    else if (now === before) trend = 'same';
    else
      trend = `${now > before ? 'up' : 'down'}${row.better ? (now > before === row.better > 0 ? ' (better)' : ' (worse)') : ''}`;
    return {
      label: row.label,
      now: row.show(kpis),
      before: label == null ? '—' : prev[label],
      trend,
    };
  });
  return {
    column: previous?.column ?? 'Last period',
    quotes: kpis.quotes,
    prevQuotes,
    enough,
    rows,
    redefined,
  };
}
