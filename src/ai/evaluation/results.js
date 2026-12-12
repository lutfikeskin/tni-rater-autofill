// Normalized choices, case indexes and bounded metrics shared by evaluation reports.
const tidy = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
export const USAGE_METRICS = Object.freeze([
  'tokensIn',
  'tokensOut',
  'modelCalls',
  'reasoningTokens',
  'cachedTokens',
  'cacheWriteTokens',
]);

export function safeMetric(value) {
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function choiceOf(answer) {
  return answer?.choice == null ? null : tidy(answer.choice);
}

export function casesById(result) {
  return new Map((result?.cases ?? []).map((value) => [value?.id, value]));
}

export function expectedMap(entry) {
  return new Map(entry.expected.map((value) => [value.key, value]));
}

export function resultMap(resultCase) {
  return new Map(
    (Array.isArray(resultCase?.suggestions) ? resultCase.suggestions : []).map((value) => [
      value?.key,
      value,
    ]),
  );
}
