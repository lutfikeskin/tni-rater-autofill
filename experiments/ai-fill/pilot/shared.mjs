import { DEFAULT_THRESHOLDS } from '../../../src/ai/decisions/policy.js';

export const providers = ['luna', 'decisions', 'gemini'];
export const primary = ['local', ...providers];
export const methods = {
  local: 'Existing engine',
  luna: 'Luna',
  decisions: 'OpenAI Decisions',
  gemini: 'Gemini Decision 2',
  raw: 'Gemini · no cutoff',
  route: 'Gemini → Luna',
  hybrid: 'Existing → Gemini → Luna',
};
export const threshold = DEFAULT_THRESHOLDS.confidence;
export const maxBatches = 30;
export const outcomes = {
  answer: 'Proposed',
  confirm: 'Confirm',
  ask: 'Ask agent',
  reader: 'Reader error',
  error: 'API error',
  waiting: 'Pending',
  excluded: 'Not sent',
};
export const issues = {
  unreadable: 'Unclear label or options',
  protected: 'Local safeguards',
  noMenu: 'No concepts on this step',
  unconfirmed: 'Step not recognized',
  repeated: 'Repeated field',
  missing: 'No applicable answer',
  unmatched: 'No matching concept',
  ambiguous: 'No unique TNI rule',
  changed: 'Wording changed',
  noOption: 'No matching option',
  low: 'Below confidence cutoff',
  manual: 'Agent review required',
  conflict: 'Conflicting mappings',
  auth: 'API access',
  network: 'Connection failure',
  http: 'Provider error',
  rate: 'Rate limit',
  timeout: 'Timeout',
  invalid: 'Invalid response',
  budget: 'Request cap reached',
  pending: 'Waiting for comparison',
  declined: 'Not approved',
  cancelled: 'Comparison stopped',
  server: 'Local server unavailable',
};
export const feedback = {
  mapping: 'Wrong intake field',
  meaning: 'Misunderstood the question',
  rule: 'TNI rule applied incorrectly',
  option: 'Wrong option',
  ask: 'Should ask the agent',
  missed: 'Unnecessary deferral',
  reader: 'Question or choices read incorrectly',
  unit: 'Wrong driver or vehicle',
  intake: 'Missing or incorrect intake data',
};
export const votes = { correct: 'Correct', wrong: 'Wrong', unsure: 'Unsure' };
export const knownCarriers = ['progressive', 'geico', 'amwins'];
export const choices = ['same', 'different', 'unknown'];
export const isAnswer = (r) => ['answer', 'confirm'].includes(r?.outcome);
export const evaluated = (r) => isAnswer(r) || r?.outcome === 'ask';
export const judgment = (row, key) => row.votes?.[row.results[key]?.via ?? key];
export const judged = (row, key) => ['correct', 'wrong'].includes(judgment(row, key)?.verdict);

export function routes(local, gemini) {
  const route =
    gemini && (gemini.issue === 'low' || gemini.outcome === 'error' || gemini.outcome === 'ask')
      ? 'luna'
      : 'gemini';
  return { route, hybrid: local.outcome === 'answer' ? 'local' : route };
}
export function percentile(values, fraction) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * fraction,
    lo = Math.floor(pos);
  return Math.round(sorted[lo] + (sorted[Math.ceil(pos)] - sorted[lo]) * (pos - lo));
}
export function countStats(rows, key) {
  const s = {
    total: 0,
    proposed: 0,
    ask: 0,
    reader: 0,
    error: 0,
    waiting: 0,
    excluded: 0,
    correct: 0,
    wrong: 0,
    unsure: 0,
    unrated: 0,
    same: 0,
    different: 0,
    selectedSame: 0,
    selectedDifferent: 0,
  };
  for (const row of rows) {
    const result = row.results[key];
    if (!result) continue;
    if (!evaluated(result)) {
      s[result.outcome]++;
      continue;
    }
    s.total++;
    if (isAnswer(result)) s.proposed++;
    else s.ask++;
    if (result.observed !== 'unknown') {
      s[result.observed]++;
      if (row.observed === 'selected')
        s[result.observed === 'same' ? 'selectedSame' : 'selectedDifferent']++;
    }
    s[judgment(row, key)?.verdict ?? 'unrated']++;
  }
  const n = s.correct + s.wrong;
  return { ...s, judged: n, accuracy: n ? Math.round((1000 * s.correct) / n) / 10 : null };
}

export function withRoutes(row) {
  const results = { ...row.results };
  if (
    results.gemini.issue !== 'low' &&
    ['outcome', 'issue', 'concept', 'observed', 'confidence'].every(
      (k) => results.raw[k] === results.gemini[k],
    )
  )
    results.raw = { ...results.raw, via: 'gemini' };
  for (const [key, via] of Object.entries(routes(results.local, results.gemini)))
    results[key] = { ...results[via], via };
  return { ...row, results };
}
export const scenarioName = (n) => 'Scenario ' + String(n).padStart(2, '0');
export const forReview = (row) =>
  row.disagree || Object.values(row.results).some((r) => r.observed === 'different');
export const canRate = (row, k) => evaluated(row.results[k]) && !row.results[k].via;
