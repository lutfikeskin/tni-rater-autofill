import { randomUUID, createHash } from 'node:crypto';
import { corpus, groups, conceptNames } from './corpus.mjs';
import { batches, batchSize, transport, classify, limit } from './classifiers.mjs';
import { baseline, identity, gate, local, contextual } from './matching.mjs';
import { evaluate, summary } from './scoring.mjs';
import { lookup } from './catalog.mjs';

export const carriers = ['progressive', 'geico', 'amwins', 'demo'];
const uniqueSubset = (items, allowed) =>
  Array.isArray(items) &&
  items.length > 0 &&
  items.length === new Set(items).size &&
  items.every((i) => allowed.includes(i));
export const validSettings = (s) =>
  !!s &&
  Object.keys(s).length === 3 &&
  uniqueSubset(s.carriers, carriers) &&
  uniqueSubset(s.groups, Object.keys(groups)) &&
  ['offline', 'live', 'replay'].includes(s.mode) &&
  subset(s).length > 0;
const subset = (s) => corpus.filter((r) => s.carriers.includes(r.carrier) && s.groups.includes(r.group));
const eligible = (row) => !row.extractionError && !gate(row).stop && !gate(row).exact;
export const version = createHash('sha256')
  .update(JSON.stringify([corpus, conceptNames]))
  .digest('hex')
  .slice(0, 12);

export function preview() {
  return {
    groups,
    carriers,
    version,
    limit,
    conceptNames,
    tests: corpus.map((row) => ({
      id: row.id,
      carrier: row.carrier,
      group: row.group,
      key: eligible(row) ? identity(row) : null,
      broken: !!row.extractionError,
    })),
    batchSize,
  };
}

export function distribution(engine) {
  const ordered = engine.samples
    .filter((s) => !s.failed)
    .map((s) => s.ms)
    .sort((a, b) => a - b);
  const n = ordered.length;
  return {
    calls: engine.samples.reduce((n, s) => n + (s.attempts || 0), 0),
    cost: engine.samples.some((s) => s.cost == null)
      ? null
      : engine.samples.reduce((n, s) => n + s.cost, 0),
    median: n ? (ordered[Math.floor(n / 2)] + ordered[Math.floor((n - 1) / 2)]) / 2 : null,
    totalMs: engine.samples.reduce((n, s) => n + s.ms, 0),
  };
}

export async function runLab(
  settings,
  { apiKey = null, fetchImpl = globalThis.fetch, progress = null, library = {} } = {},
) {
  if (!validSettings(settings)) throw new Error('Invalid selection');
  const live = settings.mode === 'live',
    replay = settings.mode === 'replay';
  if (live && !apiKey) throw new Error('No key');
  const startedAt = new Date().toISOString();
  const selected = subset(settings);
  const cold = selected.filter(eligible);
  const unique = [...new Map(cold.map((row) => [identity(row), row])).values()];
  const split = batches(unique);
  const providers = live ? ['decisions', 'luna'] : [];
  const total = providers.length * split.length;
  if (total > limit) throw new Error('Comparison exceeds request budget');
  const send = transport(fetchImpl);
  const engines = ['existing', 'exact', 'catalog', ...providers, ...(replay ? ['library'] : [])].map(
    (key) => ({ key, samples: [] }),
  );
  let done = 0;
  const suggestions = new Map();
  for (const [i, batch] of split.entries()) {
    for (const provider of i % 2 ? [...providers].reverse() : providers) {
      progress?.({ done, total, carrier: 'matching' });
      const { choices, sample } = await classify(provider, batch, { apiKey, send });
      engines.find((e) => e.key === provider).samples.push(sample);
      batch.forEach((r, j) => suggestions.set(provider + identity(r), { ...choices[j], batch: i }));
      progress?.({ done: ++done, total, carrier: 'matching' });
    }
  }
  const rows = selected.map((row) => {
    const { profiles, active, ...info } = row;
    const profile = profiles[replay ? 1 : 0];
    const pending = !!row.pending && !replay;
    const results = {};
    if (!row.extractionError)
      for (const engine of engines) {
        const start = performance.now();
        const key = engine.key;
        let result;
        if (key === 'existing') {
          result = { ...baseline(row, profile), method: 'Current planner' };
        } else if (key === 'library' || key === 'exact' || !eligible(row)) {
          result = local(row, profile, key === 'library' ? library : {});
        } else {
          const prediction =
            key === 'catalog' ? lookup(row.control.label) : suggestions.get(key + identity(row));
          const { concept, ...metadata } = prediction;
          result = prediction.error ? metadata : { ...contextual(row, profile, concept, key), ...metadata };
        }
        const ms = performance.now() - start;
        if (!providers.includes(key)) engine.samples.push({ ms, cost: 0, failed: !!result.error });
        results[key] = { ...result, ms, score: evaluate(row.target, profile.expected, result, pending) };
      }
    const { record, ...safe } = profile ?? {};
    return {
      ...info,
      ...safe,
      scenario: replay ? 'Second customer · ' + row.page : info.scenario,
      pending,
      results,
      key: identity(row),
      candidate: eligible(row),
      why:
        replay && row.target && row.carrier !== 'demo'
          ? 'Recompute from the second intake using the same rule and visible choices.'
          : row.why,
      firstExpected: profiles[0]?.expected,
    };
  });
  return {
    id: randomUUID(),
    version,
    startedAt,
    finishedAt: new Date().toISOString(),
    ...settings,
    rows,
    unique: unique.length,
    extractionErrors: rows.filter((r) => r.extractionError).length,
    engines: engines.map((e) => ({ ...e, stats: distribution(e), summary: summary(rows, e.key) })),
  };
}

// The scorer has a draft key. It cannot influence a prediction. A reviewed mapping may enter this
// test library only after a run, and only when the draft confirms that exact mapping.
export function reviewAction(run, { rowId, engine, action }, library) {
  if (run.version !== version) return null;
  const row = run.rows.find((r) => r.id === rowId);
  if (!row || row.extractionError || !row.candidate) return null;
  const key = row.key;
  if (action === 'remove') {
    if (!library[key]) return null;
    const updated = { ...library };
    delete updated[key];
    return updated;
  }
  if (!['approve', 'reject'].includes(action)) return null;
  const result = row.results[engine];
  if (
    action === 'approve' &&
    (!['catalog', 'luna', 'decisions'].includes(engine) ||
      !result?.score.correct ||
      result.score.risk ||
      result.score.error)
  )
    return null;
  const entry = {
    action,
    concept: action === 'approve' ? result.concept : null,
    updatedAt: new Date().toISOString(),
    runId: run.id,
    rowId: row.id,
    carrier: row.carrier,
    page: row.page,
    label: row.control.label,
  };
  return { ...library, [key]: entry };
}
