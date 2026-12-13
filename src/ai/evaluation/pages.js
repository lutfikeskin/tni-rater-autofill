// Prepare page questions and keep only the permitted answers and usage fields.
import { collectItems, pseudonymizeChoices } from '../common.js';
import { USAGE_METRICS, safeMetric } from './results.js';

function safeKey(value) {
  return String(value)
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

export function providerItems(entry) {
  return entry.items.map((item, index) => ({
    ...structuredClone(item),
    id: `eval-${safeKey(entry.id)}-${safeKey(item.key) || index + 1}`,
    q: item.question ?? item.label,
    label: item.label ?? item.question,
    required: false,
    status: 'unknown',
    applyable: true,
  }));
}

export function providerContext(entry) {
  return structuredClone(entry.context);
}

function safeSuggestion(item, suggestion) {
  const choice = suggestion?.choice == null ? null : String(suggestion.choice);
  const intakePaths = [
    ...new Set(
      (suggestion?.evidenceSources ?? [])
        .filter((source) => source?.basis === 'intake' && typeof source.path === 'string')
        .map((source) => source.path),
    ),
  ];
  const probability = safeMetric(suggestion?.probability);
  const confidence = safeMetric(suggestion?.confidence);
  const margin = safeMetric(suggestion?.margin);
  const evidenceProbability = safeMetric(suggestion?.evidenceProbability);
  return {
    key: item.key,
    choice,
    basis:
      suggestion?.basis === 'intake' || suggestion?.basis === 'tni_rule'
        ? suggestion.basis
        : 'none',
    ...(suggestion?.intakePath ? { intakePath: String(suggestion.intakePath) } : {}),
    ...(intakePaths.length ? { intakePaths } : {}),
    ...(probability != null ? { probability } : {}),
    ...(confidence != null ? { confidence } : {}),
    ...(margin != null ? { margin } : {}),
    ...(evidenceProbability != null ? { evidenceProbability } : {}),
    ...(confidence != null && typeof suggestion?.autoOk === 'boolean'
      ? { autoOk: suggestion.autoOk }
      : {}),
  };
}

export function safeLiveResult(entries, providerCases, { provider = 'luna' } = {}) {
  return {
    version: 1,
    provider,
    cases: entries.map((entry, index) => {
      const run = providerCases[index] ?? {};
      const suggestions = Array.isArray(run.suggestions) ? run.suggestions : [];
      const byKey = new Map(suggestions.map((value) => [value?.key, value]));
      return {
        id: entry.id,
        status: run.failed ? 'error' : 'ok',
        suggestions: entry.items
          .filter((item) => byKey.has(item.key))
          .map((item) => safeSuggestion(item, byKey.get(item.key))),
        timingMs: Number.isFinite(run.timingMs) ? Math.max(0, Math.round(run.timingMs)) : null,
        usage: Object.fromEntries(
          USAGE_METRICS.map((metric) => [metric, run.failed ? null : safeMetric(run[metric])]),
        ),
      };
    }),
  };
}

/** @type {Pick<typeof performance, 'now'>} */
const systemClock = performance;

export async function runPageProvider(entries, { clock = systemClock, provider = 'luna', suggest }) {
  const runs = [];
  for (const entry of entries) {
    const started = clock.now();
    try {
      const collected = collectItems([{ unknown: providerItems(entry) }]);
      // As the panel does: choices naming the client go as placeholders and come back as the page's.
      const named = pseudonymizeChoices(collected.items, entry.context?.record);
      const blocked = [...collected.blocked, ...named.held].map((item) => ({
        ...item,
        choice: null,
        leave: true,
        basis: 'none',
        intakePath: null,
      }));
      const result = named.items.length
        ? await suggest(named.items, providerContext(entry))
        : { suggestions: [], tokensIn: 0, tokensOut: 0 };
      const suggestions = [
        ...blocked,
        ...(Array.isArray(result?.suggestions) ? result.suggestions.map(named.restore) : []),
      ];
      runs.push({
        suggestions,
        timingMs: clock.now() - started,
        ...Object.fromEntries(
          USAGE_METRICS.map((metric) => [metric, safeMetric(result?.[metric])]),
        ),
      });
    } catch {
      // Never expose provider errors because they may contain prompts, intake values or keys.
      runs.push({
        failed: true,
        suggestions: [],
        timingMs: clock.now() - started,
        tokensIn: null,
        tokensOut: null,
      });
    }
  }
  return safeLiveResult(entries, runs, { provider });
}
