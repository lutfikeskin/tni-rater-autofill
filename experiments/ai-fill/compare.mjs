import { randomUUID } from 'node:crypto';
import { rulesSent, intakeValue, intakePathOf } from '../../src/ai/common.js';
import { DEFAULT_MODEL, POLICY_VERSION } from '../../src/ai/luna.js';
import { DECISIONS_MODEL, DECISIONS_POLICY_VERSION } from '../../src/ai/decisions.js';
import { pages } from './cases.mjs';
import { planPage } from './rules.mjs';
import { review } from './providers.mjs';
import { summarize } from './score.mjs';

export const carriers = ['progressive', 'geico', 'amwins'];
export const modes = ['both', 'mapped', 'blind'];

export function validSelection(value) {
  return (
    value &&
    Object.keys(value).length === 2 &&
    modes.includes(value.mode) &&
    Array.isArray(value.carriers) &&
    value.carriers.length > 0 &&
    new Set(value.carriers).size === value.carriers.length &&
    value.carriers.every((c) => carriers.includes(c))
  );
}

function engines(mode) {
  const result = [{ key: 'rules', provider: 'rules' }];
  for (const variant of mode === 'both' ? ['mapped', 'blind'] : [mode]) {
    for (const provider of ['decisions', 'luna']) {
      const first = provider === 'decisions';
      result.push({
        key: provider + '-' + variant,
        mode: variant,
        provider,
        model: first ? DECISIONS_MODEL : DEFAULT_MODEL,
        policy: first ? DECISIONS_POLICY_VERSION : POLICY_VERSION,
      });
    }
  }
  return result;
}

export function questions(selected) {
  return pages
    .filter((p) => selected.includes(p.carrier))
    .flatMap((p) => {
      const rules = rulesSent(p.carrier);
      return p.questions.map((q, i) => {
        const rule = rules.find((r) => r.id === q.rule);
        if (
          !rule ||
          q.expected === undefined ||
          (!q.extractionError && q.expected !== null && !q.options.includes(q.expected))
        )
          throw new Error('Invalid draft case ' + p.id);
        const facts = [q.path, ...(q.facts ?? [])]
          .filter(Boolean)
          .map((path) => ({ path, value: intakeValue(p.record, path) ?? null }));
        return {
          id: p.id + '-' + i,
          pageId: p.id,
          carrier: p.carrier,
          page: p.page,
          scenario: p.scenario,
          reader: p.reader,
          fixture: p.fixture,
          field: q.id,
          label: q.label,
          options: q.options,
          current: q.current ?? null,
          expected: q.expected,
          extractionError: q.extractionError ?? null,
          why: q.why,
          facts,
          rule: { id: rule.id, text: rule.text },
          results: {},
        };
      });
    });
}

export async function compare(selection, { apiKey, fetchImpl = globalThis.fetch, progress = null }) {
  if (!validSelection(selection) || !apiKey) throw new Error('Check the comparison settings');
  const run = {
    id: randomUUID(),
    startedAt: new Date().toISOString(),
    ...selection,
    draft: true,
    rows: questions(selection.carriers),
    engines: engines(selection.mode),
  };
  const selected = pages.filter((p) => selection.carriers.includes(p.carrier));
  const total = selected.length * run.engines.length;
  let done = 0;
  for (const engine of run.engines) engine.samples = [];

  run.extractionErrors = run.rows.filter((row) => row.extractionError).length;
  for (const [index, original] of selected.entries()) {
    const all = run.rows.filter((row) => row.pageId === original.id);
    const rows = all.filter((row) => !row.extractionError);
    if (!rows.length) {
      done += run.engines.length;
      progress?.({ done, total, carrier: original.carrier });
      continue;
    }
    const page = { ...original, questions: original.questions.filter((_, i) => !all[i].extractionError) };
    const started = performance.now();
    const baseline = planPage(page);
    const elapsed = performance.now() - started;
    function record(engine, answers, ms, cost, usage, promptHash) {
      const failed = answers.some((a) => !!a.error);
      engine.samples.push({ pageId: page.id, ms, cost, usage, promptHash, failed });
      rows.forEach((row, i) => {
        row.results[engine.key] = answers[i];
      });
      done++;
      progress?.({ done, total, carrier: page.carrier });
    }
    record(run.engines[0], baseline, elapsed, 0);
    rows.forEach((row, i) => {
      row.mapping = intakePathOf(page.questions[i].path ?? baseline[i].path);
    });

    // One call path per variant. Reverse the order on alternate pages to share first-request effects.
    const variants = run.engines.slice(1);
    if (index % 2) variants.reverse();
    for (const engine of variants) {
      const start = performance.now();
      const { answers, cost, usage, promptHash } = await review(page, baseline, engine, {
        apiKey,
        fetchImpl,
      });
      record(engine, answers, performance.now() - start, cost, usage, promptHash);
    }
  }
  for (const engine of run.engines)
    engine.summary = summarize(
      run.rows.filter((row) => !row.extractionError),
      engine.samples,
      engine.key,
    );
  run.finishedAt = new Date().toISOString();
  return run;
}
