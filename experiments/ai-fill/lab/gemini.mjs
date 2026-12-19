import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { parseEnv } from 'node:util';
import { pathToFileURL } from 'node:url';
import { DEFAULT_THRESHOLDS } from '../../../src/ai/decisions.js';
import { corpus } from './corpus.mjs';
import { batches, buildClassifier } from './classifiers.mjs';
import { contextual, gate, identity, local } from './matching.mjs';
import { distribution, version } from './run.mjs';
import { evaluate, summary } from './scoring.mjs';

const model = 'gemini-decision-2';
const endpoint = 'https://generativelanguage.googleapis.com/v1beta/decisions';
const cutoff = DEFAULT_THRESHOLDS.confidence;
const routed = (r) => !r.extractionError && !gate(r).stop && !gate(r).exact;
const unique = [...new Map(corpus.filter(routed).map((row) => [identity(row), row])).values()];

// Translate the original Decisions classifier. Keep the question sequence, instructions,
// visible options, 29 concepts and explicit "none" identical across providers.
export function geminiRequest(rows) {
  const { body } = buildClassifier('decisions', rows);
  if (!('questions' in body)) throw Error('Expected a choice classifier');
  const questions = Object.fromEntries(
    body.questions.map(({ name, type, instructions, choices }) => [
      name,
      { type, instructions, criteria: Object.fromEntries(choices.map((c) => [c.value, c.description])) },
    ]),
  );
  return { model, input: body.input, questions };
}

const probability = (x) => Number.isFinite(x) && x >= 0 && x <= 1;
export function parseGemini(body, data) {
  const keys = Object.keys(body.questions);
  if (!data?.answers || Object.keys(data.answers).length !== keys.length) throw Error('Answer count');
  return keys.map((k) => {
    const a = data.answers[k],
      options = Object.keys(body.questions[k].criteria);
    if (
      a?.type !== 'choice' ||
      !options.includes(a.choice) ||
      !probability(a.confidence) ||
      !a.probabilities ||
      Object.keys(a.probabilities).length !== options.length ||
      !options.every((id) => probability(a.probabilities[id]))
    )
      throw Error('Invalid classification');
    const scores = options.map((id) => a.probabilities[id]);
    if (
      Math.abs(scores.reduce((s, x) => s + x, 0) - 1) > 0.02 ||
      a.probabilities[a.choice] !== Math.max(...scores)
    )
      throw Error('Invalid distribution');
    return { raw: a.choice, confidence: a.confidence, probabilities: a.probabilities };
  });
}

export function scoreGemini(predictions) {
  const rows = corpus.map((row) => {
    const { expected } = row.profiles[0] ?? {};
    const results = {};
    const key = identity(row);
    if (!row.extractionError) {
      const ai = routed(row);
      const answer = ai ? predictions[key] : null;
      for (const [name, threshold] of [
        ['gemini', cutoff],
        ['raw', 0],
      ]) {
        let result;
        if (!ai) result = local(row, row.profiles[0]);
        else if (!answer) result = { error: 'No usable API result' };
        else {
          const concept = answer.raw !== 'none' && answer.confidence >= threshold ? answer.raw : null;
          result = contextual(row, row.profiles[0], concept, name);
        }
        results[name] = { ...result, score: evaluate(row.target, expected, result, !!row.pending) };
      }
    }
    return {
      id: row.id,
      carrier: row.carrier,
      page: row.page,
      question: row.control.label,
      group: row.group,
      key,
      candidate: routed(row),
      target: row.target,
      expected,
      pending: !!row.pending,
      extractionError: row.extractionError,
      results,
    };
  });
  return { rows, summary: { gemini: summary(rows, 'gemini'), raw: summary(rows, 'raw') } };
}

// Node-only, fixed synthetic corpus. On failure keep successful batches and stop without retrying.
export async function runGemini(apiKey, send = globalThis.fetch) {
  const split = batches(unique);
  if (!apiKey || split.length > 6) throw Error('Missing key or unexpected workload');
  const startedAt = new Date().toISOString();
  const samples = [],
    predictions = {};
  for (const [batch, rows] of split.entries()) {
    const body = geminiRequest(rows);
    const start = performance.now();
    let status = null,
      error = null,
      usage = null;
    try {
      const response = await send(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
      });
      status = response.status;
      if (!response.ok) error = 'HTTP ' + status;
      else {
        const data = await response.json();
        const n = data.usage?.total_input_tokens;
        if (Number.isSafeInteger(n) && n >= 0)
          usage = { tokensIn: n, tokensOut: data.usage.total_output_tokens ?? 0 };
        const parsed = parseGemini(body, data);
        rows.forEach((row, i) => (predictions[identity(row)] = { ...parsed[i], batch }));
      }
    } catch (e) {
      error = status ? 'Invalid response' : e.name === 'TimeoutError' ? 'Timeout' : 'Connection failed';
    }
    samples.push({
      model,
      batch,
      count: rows.length,
      attempts: 1,
      status,
      error,
      failed: !!error,
      usage,
      cost: usage ? (usage.tokensIn * 0.1) / 1e6 : null,
      ms: performance.now() - start,
    });
    if (error) break;
  }
  return {
    id: randomUUID(),
    model,
    version,
    startedAt,
    finishedAt: new Date().toISOString(),
    cutoff,
    unique: unique.length,
    samples,
    stats: distribution({ samples }),
    predictions,
    ...scoreGemini(predictions),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || process.argv[2] !== '--live')
    throw Error('Use --live for up to six Gemini API calls');
  const apiKey =
    process.env.GEMINI_API_KEY ||
    parseEnv(await readFile(new URL('../../../.env', import.meta.url), 'utf8')).GEMINI_API_KEY;
  const folder = new URL('../.runs/gemini/', import.meta.url);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const run = await runGemini(apiKey?.trim());
  const file = new URL(run.id + '.json', folder);
  await writeFile(file, JSON.stringify(run, null, 2), { mode: 0o600, flag: 'wx' });
  console.log(
    JSON.stringify(
      {
        file: file.pathname,
        model,
        version,
        answered: Object.keys(run.predictions).length,
        stats: run.stats,
        samples: run.samples,
        summary: run.summary,
      },
      null,
      2,
    ),
  );
  if (run.samples.some((s) => s.failed)) process.exitCode = 1;
}
