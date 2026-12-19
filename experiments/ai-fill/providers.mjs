import { collectItems, pseudonymizeChoices, intakePathOf } from '../../src/ai/common.js';
import { callModel, suggest } from '../../src/ai/luna.js';
import { callDecisions, suggestWithDecisions } from '../../src/ai/decisions.js';

// Prices per million tokens, Standard tier. Cache reads and writes are already in input_tokens.
export function estimate(provider, usage) {
  const { tokensIn, tokensOut, cachedTokens, cacheWriteTokens } = usage;
  const fresh = tokensIn - cachedTokens - cacheWriteTokens;
  if (![fresh, cachedTokens, cacheWriteTokens, tokensOut].every((n) => Number.isFinite(n) && n >= 0))
    return null;
  return (
    (fresh * 0.1 +
      cachedTokens * 0.01 +
      cacheWriteTokens * 0.125 +
      (provider === 'luna' ? tokensOut * 0.5 : 0)) /
    1_000_000
  );
}

// Project only the visible question. The test case ID, model field name, rule result,
// expected answer and evidence notes must never enter either provider's prompt.
export function prepare(page, baseline, mode) {
  const unknown = page.questions.map(({ label, kind, options, current, path }, index) => ({
    key: String(index),
    label,
    section: page.page,
    controlKind: kind,
    options,
    current,
    manualOnly: baseline[index].manualOnly,
    path: mode === 'mapped' ? intakePathOf(path ?? baseline[index].path) : null,
  }));
  const { items, blocked } = collectItems([{ unknown }]);
  const named = pseudonymizeChoices(items, page.record);
  const { carrier, record, active } = page;
  return {
    ...named,
    blocked: [...blocked, ...named.held],
    context: { carrier, page: page.page, record, active },
  };
}

function answer(item, options) {
  if (!item || item.leaveWhy === 'tooLarge' || (!item.leave && !options.includes(item.choice)))
    return { error: 'No valid result' };
  return {
    choice: item.leave ? null : item.choice,
    source: item.basis,
    ruleIds: item.ruleIds ?? [],
    confidence: item.confidence ?? null,
    paths: (item.evidenceSources ?? []).flatMap((x) => (x.path ? [x.path] : [])),
    reason: item.leaveWhy ?? null,
    verified: item.verified === true,
    review: !item.leave && !item.autoOk,
  };
}

export async function review(page, baseline, { provider, mode }, { apiKey, fetchImpl }) {
  const { context, items, blocked, restore } = prepare(page, baseline, mode);
  const decisions = provider === 'decisions';
  const run = decisions ? suggestWithDecisions : suggest;
  const send = decisions ? callDecisions : callModel;
  const responses = [];
  let status;
  const call = async (args) => {
    const json = await send({
      ...args,
      fetchImpl: async (url, init) => {
        status = undefined;
        const res = await fetchImpl(url, { ...init, redirect: 'error' });
        status = res.status;
        return res;
      },
    });
    responses.push(json.usage);
    return json;
  };

  const held = new Set(blocked.map((item) => item.key));
  let result, failure, spent;
  try {
    if (items.length) result = await run(items, context, { apiKey }, { call });
    spent = result;
  } catch (error) {
    // Never surface provider bodies, prompts, or exception messages.
    failure =
      status >= 400 ? 'HTTP ' + status : status ? 'Invalid or incomplete response' : 'Connection failed';
    if (status === 200) spent = error?.usage;
  }
  const found = new Map((result?.suggestions ?? []).map(restore).map((item) => [item.key, item]));
  const answers = page.questions.map(({ options }, index) => {
    const key = String(index);
    if (held.has(key)) return { choice: null, source: 'Local safeguard', reason: 'restricted' };
    return failure ? { error: failure } : answer(found.get(key), options);
  });
  const measured =
    responses.length > 0 &&
    responses.every(
      (u) => Number.isFinite(u?.input_tokens) && (decisions || Number.isFinite(u.output_tokens)),
    );
  const usage =
    spent && measured
      ? {
          tokensIn: spent.tokensIn,
          tokensOut: spent.tokensOut,
          cachedTokens: spent.cachedTokens,
          cacheWriteTokens: spent.cacheWriteTokens,
          modelCalls: spent.modelCalls,
        }
      : null;
  return {
    answers,
    usage,
    cost: items.length ? usage && estimate(provider, usage) : 0,
    promptHash: result?.promptHash ?? null,
  };
}
