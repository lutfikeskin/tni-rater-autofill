export function outcome(expected, result) {
  if (!result || result.error || result.choice === undefined) return 'error';
  if (expected === result.choice) return 'match';
  return result.choice === null ? 'missed' : 'wrong';
}

function median(times) {
  if (times.length === 0) return null;
  times.sort((a, b) => a - b);
  const mid = Math.floor(times.length / 2);
  return times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2;
}

export function summarize(rows, samples, key) {
  let match = 0,
    wrong = 0,
    missed = 0,
    errors = 0,
    unsafe = 0,
    asked = 0;
  for (const { expected, results } of rows) {
    const result = results[key];
    switch (outcome(expected, result)) {
      case 'match':
        match++;
        if (expected === null) asked++;
        break;
      case 'wrong':
        wrong++;
        if (expected === null) unsafe++;
        break;
      case 'missed':
        missed++;
        break;
      case 'error':
        errors++;
        break;
    }
  }
  const times = samples.filter((s) => !s.failed).map((s) => s.ms);
  return {
    match,
    asked,
    wrong,
    unsafe,
    missed,
    errors,
    scored: rows.length - errors,
    medianMs: median(times),
    pagesTimed: times.length,
    cost: samples.every((s) => Number.isFinite(s.cost)) ? samples.reduce((n, s) => n + s.cost, 0) : null,
  };
}
