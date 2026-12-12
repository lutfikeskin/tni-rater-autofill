// Head-to-head scores and plain-text report for identical evaluation cases.
import { choiceOf, casesById, expectedMap, resultMap } from './results.js';

function itemMatches(answer, prediction) {
  if (!prediction) return false;
  const expectedChoice = choiceOf(answer);
  const actualChoice = choiceOf(prediction);
  return expectedChoice === actualChoice && prediction.basis === answer.basis;
}

function providerLeaveRate(result, entries) {
  const byId = casesById(result);
  let present = 0;
  let left = 0;
  for (const entry of entries) {
    const resultCase = byId.get(entry.id);
    if (!resultCase || resultCase.status !== 'ok') continue;
    const actual = resultMap(resultCase);
    for (const [key] of expectedMap(entry)) {
      if (!actual.has(key)) continue;
      present++;
      if (actual.get(key)?.choice == null) left++;
    }
  }
  return present ? left / present : null;
}

function providerStats({ aggregate, notes, names }, leaveRate, estimatedCostUsd) {
  return {
    choiceAccuracy: aggregate.choiceAccuracy,
    abstentionCorrectness: aggregate.abstentionCorrectness,
    falsePositiveSuggestions: aggregate.falsePositiveSuggestions,
    leaveRate,
    serviceErrors: aggregate.serviceErrors,
    latencyMs: aggregate.timingMs,
    usage: aggregate.usage,
    estimatedCostUsd,
    ...(notes ? { notesLineAccuracy: notes.aggregate.lineAccuracy } : {}),
    ...(names ? { namesAccuracy: names.aggregate.accuracy } : {}),
  };
}

export function compareProviders(
  lunaScored,
  decisionsScored,
  lunaResult,
  decisionsResult,
  entries,
) {
  const lunaCases = casesById(lunaResult);
  const decCases = casesById(decisionsResult);
  let compared = 0;
  let choiceMatches = 0;
  let bothCorrect = 0;
  let lunaOnlyCorrect = 0;
  let decisionsOnlyCorrect = 0;
  let bothWrong = 0;

  for (const entry of entries) {
    const lunaCase = lunaCases.get(entry.id);
    const decCase = decCases.get(entry.id);
    if (!lunaCase || lunaCase.status !== 'ok' || !decCase || decCase.status !== 'ok') continue;
    const lunaActual = resultMap(lunaCase);
    const decActual = resultMap(decCase);
    for (const [key, answer] of expectedMap(entry)) {
      if (!lunaActual.has(key) || !decActual.has(key)) continue;
      compared++;
      const lunaPred = lunaActual.get(key);
      const decPred = decActual.get(key);
      const lunaChoice = choiceOf(lunaPred);
      const decChoice = choiceOf(decPred);
      if (lunaChoice === decChoice) choiceMatches++;
      const lunaOk = itemMatches(answer, lunaPred);
      const decOk = itemMatches(answer, decPred);
      if (lunaOk && decOk) bothCorrect++;
      else if (lunaOk) lunaOnlyCorrect++;
      else if (decOk) decisionsOnlyCorrect++;
      else bothWrong++;
    }
  }

  return {
    luna: providerStats(lunaScored, providerLeaveRate(lunaResult, entries), null),
    decisions: providerStats(
      decisionsScored,
      decisionsScored.aggregate.leaveRate ?? providerLeaveRate(decisionsResult, entries),
      decisionsScored.aggregate.costEstimate?.estimatedUsd ?? null,
    ),
    agreement: {
      compared,
      choiceMatches,
      choiceAgreementRate: compared ? choiceMatches / compared : null,
      bothCorrect,
      lunaOnlyCorrect,
      decisionsOnlyCorrect,
      bothWrong,
    },
  };
}

function fmtPct(value) {
  return value == null ? 'n/a' : `${(value * 100).toFixed(1)}%`;
}

function fmtNum(value) {
  return value == null ? 'n/a' : String(Math.round(value));
}

function fmtUsd(value) {
  return value == null ? 'n/a' : `$${value.toFixed(6)}`;
}

export function formatBakeoffTable(comparison) {
  const { luna, decisions, agreement } = comparison;
  const rows = [
    ['Choice accuracy', fmtPct(luna.choiceAccuracy), fmtPct(decisions.choiceAccuracy)],
    [
      'Abstention correctness',
      fmtPct(luna.abstentionCorrectness),
      fmtPct(decisions.abstentionCorrectness),
    ],
    [
      'False positives',
      String(luna.falsePositiveSuggestions),
      String(decisions.falsePositiveSuggestions),
    ],
    ['Leave rate', fmtPct(luna.leaveRate), fmtPct(decisions.leaveRate)],
    ['Service errors', String(luna.serviceErrors), String(decisions.serviceErrors)],
    ['Avg latency (ms)', fmtNum(luna.latencyMs?.average), fmtNum(decisions.latencyMs?.average)],
    ['Median latency (ms)', fmtNum(luna.latencyMs?.median), fmtNum(decisions.latencyMs?.median)],
    ['Input tokens', fmtNum(luna.usage?.tokensIn), fmtNum(decisions.usage?.tokensIn)],
    ['Output tokens', fmtNum(luna.usage?.tokensOut), fmtNum(decisions.usage?.tokensOut)],
    ['Model calls', fmtNum(luna.usage?.modelCalls), fmtNum(decisions.usage?.modelCalls)],
    ['Est. cost (USD)', fmtUsd(luna.estimatedCostUsd), fmtUsd(decisions.estimatedCostUsd)],
  ];
  if (luna.notesLineAccuracy !== undefined || decisions.notesLineAccuracy !== undefined) {
    rows.push([
      'Notes line accuracy',
      fmtPct(luna.notesLineAccuracy),
      fmtPct(decisions.notesLineAccuracy),
    ]);
  }
  if (luna.namesAccuracy !== undefined || decisions.namesAccuracy !== undefined) {
    rows.push([
      'Driver-name accuracy',
      fmtPct(luna.namesAccuracy),
      fmtPct(decisions.namesAccuracy),
    ]);
  }
  const widths = [
    Math.max(22, ...rows.map((r) => r[0].length)),
    Math.max(12, ...rows.map((r) => r[1].length)),
    Math.max(12, ...rows.map((r) => r[2].length)),
  ];
  const pad = (text, width) => String(text).padEnd(width);
  const line = (a, b, c) =>
    `| ${pad(a, widths[0])} | ${pad(b, widths[1])} | ${pad(c, widths[2])} |`;
  const sep = `|-${'-'.repeat(widths[0])}-|-${'-'.repeat(widths[1])}-|-${'-'.repeat(widths[2])}-|`;
  return [
    'Bakeoff comparison (Luna vs Decisions)',
    line('Metric', 'Luna', 'Decisions'),
    sep,
    ...rows.map(([m, l, d]) => line(m, l, d)),
    `Agreement: ${fmtPct(agreement.choiceAgreementRate)} (${agreement.choiceMatches}/${agreement.compared} items; both ok: ${agreement.bothCorrect}, luna only: ${agreement.lunaOnlyCorrect}, decisions only: ${agreement.decisionsOnlyCorrect}, both wrong: ${agreement.bothWrong})`,
  ].join('\n');
}
