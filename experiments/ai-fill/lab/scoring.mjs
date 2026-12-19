export function evaluate(target, expected, result, pending = false) {
  if (result.error) return { error: true };
  const wrong = !!result.concept && result.concept !== target;
  return {
    mapped: !!result.concept,
    correct: !!target && result.concept === target,
    wrong,
    declined: !!target && !result.concept,
    held: !target && !result.concept,
    hit: !pending && result.choice === expected,
    miss: !pending && expected !== null && result.choice === null,
    unsafe: !pending && expected === null && result.choice != null,
    incorrect: !pending && result.choice != null && expected !== null && result.choice !== expected,
    risk: wrong || (!pending && result.choice != null && result.choice !== expected),
  };
}

// Compare fallback-only routing on a saved run. Never consult the key to choose a method.
export function preserveExisting(row) {
  const current = row.results.existing;
  if (!current?.concept && !current?.error) return row;
  const results = Object.fromEntries(Object.keys(row.results).map((k) => [k, current]));
  return { ...row, results };
}

export function summary(rows, key) {
  const items = rows.filter((r) => !r.extractionError && r.results[key]);
  const counts = {
    total: items.length,
    answerTotal: 0,
    eligible: 0,
    asked: 0,
    correct: 0,
    mapped: 0,
    wrong: 0,
    declined: 0,
    held: 0,
    hit: 0,
    miss: 0,
    incorrect: 0,
    unsafe: 0,
    error: 0,
    risk: 0,
  };
  for (const r of items) {
    if (r.target) counts.eligible++;
    if (!r.pending) counts.answerTotal++;
    if (!r.pending && r.expected === null) counts.asked++;
    for (const [name, flag] of Object.entries(r.results[key].score)) if (flag) counts[name]++;
  }
  return counts;
}
