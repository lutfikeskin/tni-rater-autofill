import { callDecisions, DECISIONS_MODEL, readChoice, indexAnswers } from '../../../src/ai/decisions.js';
import { classifyApproved, mappingInstructions } from '../extension/luna.mjs';
import { conceptMenu, validateBatch } from '../extension/policy.mjs';
import { parseGemini } from '../lab/gemini.mjs';
import { estimate } from '../providers.mjs';
import { providers } from './shared.mjs';

const googleURL = 'https://generativelanguage.googleapis.com/v1beta/decisions';
export const models = { luna: 'gpt-6-luna', decisions: DECISIONS_MODEL, gemini: 'gemini-decision-2' };

function tokens(provider, usage) {
  if (!usage) return null;
  const google = provider === 'gemini';
  const details = usage.input_tokens_details;
  const result = {
    tokensIn: google
      ? usage.total_input_tokens
      : (usage.input_tokens ?? (provider === 'decisions' ? usage.total_tokens : undefined)),
    tokensOut: google
      ? (usage.total_output_tokens ?? 0)
      : (usage.output_tokens ?? (provider === 'luna' ? null : 0)),
    cachedTokens: details?.cached_tokens ?? 0,
    cacheWriteTokens: details?.cache_write_tokens ?? 0,
  };
  return Object.values(result).every((x) => Number.isSafeInteger(x) && x >= 0) ? result : null;
}

async function classify(provider, batch, keys, fetchImpl) {
  const start = performance.now();
  const timeout = AbortSignal.timeout(18000);
  let sent = false,
    status = null,
    usage = null,
    error = null,
    answers = null;
  const send = async (url, init) => {
    if (sent) throw Error('No retries');
    sent = true;
    const response = await fetchImpl(url, { ...init, redirect: 'error', signal: timeout });
    status = response.status;
    if (!response.ok) throw Error('Provider failure');
    return response;
  };
  const { carrier, page, fields } = batch;
  const menu = conceptMenu(carrier, page);
  const names = fields.map((_, i) => 'q' + i);
  const input = JSON.stringify({
    carrier,
    page,
    fields: Object.fromEntries(names.map((k, i) => [k, fields[i]])),
  });
  const criteria = { ...menu, none: 'No unique equivalent concept. Leave for the agent.' };
  const instruction = (k) => mappingInstructions + ' Classify ' + k + ' only.';
  try {
    if (provider === 'luna') {
      const result = await classifyApproved(batch, keys.openai, send, (u) => {
        usage = tokens(provider, u);
      });
      answers = result.concepts.map((concept) => ({ concept, confidence: null }));
    } else if (provider === 'decisions') {
      const choices = Object.entries(criteria).map(([value, description]) => ({ value, description }));
      const questions = names.map((name) => ({
        name,
        type: /** @type {const} */ ('choice'),
        instructions: instruction(name),
        choices,
      }));
      const data = await callDecisions({
        apiKey: keys.openai,
        body: { model: models.decisions, input, questions },
        fetchImpl: send,
      });
      usage = tokens(provider, data.usage);
      const byName = indexAnswers(data, 'Invalid response');
      if (byName.size !== names.length) throw Error('Wrong count');
      answers = names.map((name) => {
        const { choice, confidence } = readChoice(
          byName,
          name,
          new Set(Object.keys(criteria)),
          'Unknown concept',
        );
        return { concept: choice, confidence };
      });
    } else {
      const body = {
        model: models.gemini,
        input,
        questions: Object.fromEntries(
          names.map((name) => [name, { type: 'choice', instructions: instruction(name), criteria }]),
        ),
      };
      const response = await send(googleURL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': keys.google },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      usage = tokens(provider, data.usage);
      answers = parseGemini(body, data).map((a) => ({ concept: a.raw, confidence: a.confidence }));
    }
  } catch {
    error = timeout.aborted
      ? 'timeout'
      : status === 429
        ? 'rate'
        : status === 401 || status === 403
          ? 'auth'
          : status >= 400
            ? 'http'
            : status
              ? 'invalid'
              : 'network';
  }
  const sample = {
    model: models[provider],
    ms: Math.round(performance.now() - start),
    status,
    error,
    usage,
    cost: usage ? estimate(provider, usage) : null,
  };
  return { sample, answers };
}

export async function compareBatch(batch, keys, fetchImpl) {
  if (!validateBatch(batch) || !Object.keys(conceptMenu(batch.carrier, batch.page)).length)
    throw Error('Invalid batch');
  return Object.fromEntries(
    await Promise.all(providers.map(async (p) => [p, await classify(p, batch, keys, fetchImpl)])),
  );
}
