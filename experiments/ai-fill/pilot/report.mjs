import {
  providers,
  primary,
  methods,
  issues,
  feedback,
  evaluated,
  judgment,
  judged,
  countStats,
  percentile,
  withRoutes,
  forReview,
  threshold,
} from './shared.mjs';

const actions = {
  mapping: 'Compare the concept and the intake field mapping.',
  meaning: 'Check synonyms, negations and the question’s scope.',
  rule: 'Check the rule against TNI standards and exceptions.',
  option: 'Review the visible choices and option matching.',
  ask: 'Check the safeguards for unsupported answers.',
  missed: 'Check whether the intake and TNI rules support an answer.',
  reader: 'Inspect the carrier reader, labels and visible options.',
  unit: 'Verify the active driver, trailer or vehicle.',
  intake: 'Check the parsed PDF and missing fields.',
  auth: 'Check local API credentials and access.',
  rate: 'Reduce request frequency and check provider limits.',
  invalid: 'Inspect schema validation and response completeness.',
  network: 'Check connectivity and interrupted requests.',
  low: 'Review rejected mappings against the unfiltered result.',
  unmatched: 'Check missing concepts and carrier aliases.',
  ambiguous: 'Check the step and eligible TNI rules.',
  conflict: 'Distinguish similar fields and verify entity scope.',
  noOption: 'Compare option wording with the rule’s expected choice.',
  changed: 'Check new wording against the saved field reference.',
  repeated: 'Verify repeated rows and driver or vehicle identity.',
  unreadable: 'Inspect hidden controls, shadow roots and option lists.',
  unconfirmed: 'Check the carrier step detector.',
  missing: 'Verify intake completeness and conditional rules.',
  budget: 'Split long quotes into smaller sessions.',
  server: 'Check the local AI Fill server.',
  noMenu: 'Check whether this step has TNI concept mappings.',
  selection: 'Check defaults, changed selections and intake context.',
  split: 'Review the competing mappings and deferrals.',
};
function priorities(rows) {
  const map = new Map();
  function note(row, level, key, cause) {
    const { carrier, page } = row;
    const id = [carrier, page, key, cause, level].join('/');
    if (!map.has(id))
      map.set(id, {
        carrier,
        page,
        key,
        cause,
        level,
        count: 0,
        action: actions[cause] ?? 'Check provider availability and request timing.',
      });
    map.get(id).count++;
  }
  for (const row of rows) {
    for (const k of [...primary, 'raw']) {
      const r = row.results[k],
        vote = judgment(row, k);
      if (r.via) continue;
      if (vote?.verdict === 'wrong') note(row, 1, k, vote.reason);
      else if (r.outcome === 'reader' || r.outcome === 'error') note(row, 2, k, r.issue);
      else if (!judged(row, k) && r.observed === 'different') note(row, 3, k, 'selection');
      else if (
        !judged(row, k) &&
        r.issue &&
        actions[r.issue] &&
        (r.outcome !== 'excluded' || k === 'luna')
      )
        note(row, 4, r.outcome === 'excluded' ? 'eligibility' : k, r.issue);
    }
    if (row.disagree && !primary.every((k) => judged(row, k))) note(row, 3, 'all', 'split');
  }
  return [...map.values()].sort((a, b) => a.level - b.level || b.count - a.count);
}
export function collect(runs) {
  return runs.flatMap((run, session) =>
    run.pages.flatMap((scan) =>
      scan.rows.map((row, index) => {
        const n = row.slot === null ? null : Math.floor(row.slot / 8);
        const group = run.groups.find((g) => g.number === n);
        return withRoutes({
          ...row,
          index,
          session,
          id: run.id,
          scenario: run.scenario,
          carrier: run.carrier,
          page: scan.page,
          number: scan.number,
          group: n,
          label: group?.labels[row.slot % 8] ?? '',
          samples: group?.samples,
        });
      }),
    ),
  );
}
export function metrics(values) {
  const known = values.filter(Boolean);
  const costs = known.filter((s) => s.cost != null);
  const times = known.map((s) => s.ms);
  return {
    count: values.length,
    missing: values.length - known.length,
    failed: known.filter((s) => s.error).length,
    median: percentile(times, 0.5),
    p95: percentile(times, 0.95),
    tokensIn: known.reduce((a, s) => a + (s.usage?.tokensIn ?? 0), 0),
    tokensOut: known.reduce((a, s) => a + (s.usage?.tokensOut ?? 0), 0),
    cost: costs.reduce((a, s) => a + s.cost, 0),
    unpriced: values.length - costs.length,
  };
}
// Reuse each original batch once, even if it was consulted for multiple insured units.
function simulate(rows, key) {
  const groups = new Map();
  for (const r of rows) {
    if (r.group === null || !r.samples) continue;
    const id = r.session + '-' + r.group;
    if (!groups.has(id)) groups.set(id, { samples: r.samples, needed: new Set() });
    const { needed } = groups.get(id);
    if (r.results[key].via === 'local') continue;
    needed.add('gemini');
    if (r.results[key].via === 'luna') needed.add('luna');
  }
  const calls = [],
    times = [];
  for (const { samples, needed } of groups.values()) {
    let ms = 0;
    for (const provider of needed) {
      calls.push(samples[provider]);
      ms += samples[provider].ms;
    }
    times.push(ms);
  }
  const stats = metrics(calls);
  return {
    ...stats,
    groups: times.length,
    median: percentile(times, 0.5),
    p95: percentile(times, 0.95),
  };
}
export function analyze(runs, scope = 'all') {
  const all = collect(runs);
  const rows =
    scope === 'all'
      ? all
      : all.filter((r) => r.slot !== null && (scope !== 'rated' || primary.every((k) => judged(r, k))));
  const pages = runs.flatMap((r) => r.pages);
  const groups = runs.flatMap((r) => r.groups);
  const samples = Object.fromEntries(
    providers.map((k) => [k, metrics(groups.map((g) => g.samples?.[k]))]),
  );
  const scores = Object.fromEntries(Object.keys(methods).map((k) => [k, countStats(rows, k)]));
  const diagnostics = {
    fields: all.length,
    sent: all.filter((r) => r.slot !== null).length,
    review: rows.filter(forReview).length,
    split: rows.filter((r) => r.disagree).length,
    selected: rows.filter((r) => r.observed === 'selected').length,
    changed: rows.filter((r) => r.observed === 'changed').length,
    initial: rows.filter((r) => r.observed === 'initial').length,
    partial: pages.filter((p) => p.partial).length,
    empty: pages.filter((p) => !p.rows.length).length,
    interruptions: runs.reduce((s, r) => s + r.readFailures, 0),
    groups: groups.length,
    local: metrics(pages.map((p) => ({ ms: p.localMs, cost: 0 }))),
    read: metrics(pages.map((p) => ({ ms: p.readMs, cost: 0 }))),
  };
  const problems = priorities(rows);
  const routing = {},
    simulation = {};
  for (const k of ['raw', 'route', 'hybrid']) {
    const via = {};
    for (const r of rows)
      if (evaluated(r.results[k])) {
        const source = r.results[k].via ?? 'gemini';
        via[source] = (via[source] ?? 0) + 1;
      }
    routing[k] = via;
    simulation[k] = simulate(all, k);
  }
  return { rows, scope, diagnostics, samples, scores, problems, routing, simulation };
}
export function report(runs, scope) {
  const { rows, ...summary } = analyze(runs, scope);
  return {
    version: 1,
    methods,
    threshold,
    issues,
    feedback,
    ...summary,
    sessions: runs.map(({ carrier, scenario, phase, models, groups, pages, readFailures }, session) => ({
      session,
      carrier,
      scenario,
      phase,
      models,
      readFailures,
      groups: groups.map(({ number, page, samples }) => ({ number, page, samples })),
      scans: pages.map(({ number, page, partial, readMs, localMs }) => ({
        number,
        page,
        partial,
        readMs,
        localMs,
      })),
    })),
    fields: rows.map(({ session, number, index, slot, kind, observed, disagree, results, votes }) => ({
      session,
      number,
      index,
      slot,
      kind,
      observed,
      disagree,
      results,
      votes,
    })),
  };
}
export const concern = (row, k, filter) => {
  const r = row.results[k],
    v = judgment(row, k);
  switch (filter) {
    case 'split':
      return row.disagree;
    case 'review':
      return r.observed === 'different' || row.disagree;
    case 'selected':
      return row.observed === 'selected' && r.observed === 'different';
    case 'changed':
      return row.observed === 'changed' && r.observed === 'different';
    case 'different':
      return r.observed === 'different';
    case 'proposed':
      return ['answer', 'confirm'].includes(r.outcome);
    case 'unrated':
      return evaluated(r) && !v;
    default:
      return !filter || r.outcome === filter || v?.verdict === filter;
  }
};
