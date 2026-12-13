// @ts-check
// OpenAI Decisions API client (gpt-6-luna, POST /v1/decisions) for bounded semantic choices,
// fast verification, claims-box flags, and driver-name checks.
// Zero text generation: every answer is a typed predicate, choice, or score with probabilities.
// Code owns exact mappings, calculations, safety gates, and agent approval.
import { AssistError, RequestTooLarge, LEAVE, BATCH_SIZE } from './common.js';
import { rulebookFor } from './tni-rules.js';
import { DECISIONS_MODEL, DECISIONS_POLICY_VERSION } from './decisions/policy.js';
import { callDecisions, addUsage, emptyUsage } from './decisions/transport.js';
import { decisionsPromptHash, buildDecisionsRequest } from './decisions/fields.js';
import { parseDecisionsResponse } from './decisions/response.js';
/** @import {DecisionsThresholds, DecisionsConfig} from './decisions/policy.js' */

export {
  RequestTooLarge,
  callDecisions,
  decisionsPromptHash,
  buildDecisionsRequest,
  parseDecisionsResponse,
};
export { MAX_NOTE_LINES } from './review-notes.js';
export { MAX_NAMES } from './review-names.js';
export * from './decisions/policy.js';
export * from './decisions/answers.js';
export {
  extractDecisionsUsage,
  isDecisionsProxyUnavailable,
  resetDecisionsProxyState,
} from './decisions/transport.js';
export * from './decisions/notes.js';
export * from './decisions/names.js';
export * from './decisions/verify.js';
// What one group of a Decisions page review saw and answered, for the usage log (ai_context,
// assistant.js), in the shape luna.js safeCapture gives Luna's so both are scored alike
// (scripts/lib/ai-cases.mjs): `request`, the questions with their options and the input the call
// sent (`state`: the intake as scoped, the page's answers, its rules as ids where the rulebook states
// them as sent); `answer`, each question's pick as a request option (or __leave__) with the
// probabilities, basis and rules it gave; `check`, for each question it picked, whether the
// thresholds let the pick through (parseDecisionsResponse: `supported`, its leaveWhy as `gap`).
// Never stops or changes the review.
/**
 * @param {(entry: any) => void} capture
 * @param {string | null | undefined} carrier
 * @param {string} promptHash  decisionsPromptHash's
 */
function decisionsCapture(capture, carrier, promptHash) {
  const base = new Map(rulebookFor(carrier ?? '').map((rule) => [rule.id, rule.text]));
  /** @param {{ batch: any[], built: any, json: any, parsed: any[] | null, error: any }} group */
  return ({ batch, built, json, parsed, error }) => {
    try {
      const state = JSON.parse(built.body.input);
      state.rules = (state.rules ?? []).map((/** @type {any} */ r) =>
        base.get(r.id) === r.text ? { id: r.id } : r,
      );
      const fields = Object.fromEntries(
        batch.map((x) => {
          const f = built.fields[x.id];
          return [
            x.id,
            {
              label: x.label,
              section: x.section ?? null,
              current: x.current ?? null,
              options: f.options,
              intakePath: f.intakePath,
              intakeBlank: f.intakeBlank,
              entity: f.entity,
            },
          ];
        }),
      );
      /** @type {any} */
      let answer = null;
      if (json && Array.isArray(json.answers)) {
        const got = new Map(
          json.answers
            .filter((/** @type {any} */ a) => a && typeof a.name === 'string')
            .map((/** @type {any} */ a) => [a.name, a]),
        );
        const p = (/** @type {any} */ a) =>
          typeof a?.probability === 'number' ? a.probability : null;
        answer = {
          decisions: Object.fromEntries(
            batch.map((x, i) => {
              const pick = got.get(`${x.id}__pick`);
              const rules = built.ruleChunks
                .map((/** @type {any} */ c) => got.get(`${x.id}${c.suffix}`)?.choice)
                .filter((/** @type {any} */ r) => r && r !== 'none');
              return [
                x.id,
                {
                  option: typeof pick?.choice === 'string' ? pick.choice : null,
                  // The parser keeps validated picks in batch order, including withheld ones.
                  probability: parsed?.[i]?.probability ?? null,
                  confidence: typeof pick?.confidence === 'number' ? pick.confidence : null,
                  sufficient: p(got.get(`${x.id}__sufficient`)),
                  conflict: p(got.get(`${x.id}__conflict`)),
                  basis: got.get(`${x.id}__basis`)?.choice ?? null,
                  ruleIds: rules,
                },
              ];
            }),
          ),
        };
      }
      const check =
        parsed && answer
          ? {
              decisions: Object.fromEntries(
                parsed
                  .filter(
                    (x) =>
                      answer.decisions[x.id]?.option && answer.decisions[x.id].option !== LEAVE,
                  )
                  .map((x) => [x.id, { supported: !x.leave, gap: x.leaveWhy ?? '' }]),
              ),
            }
          : null;
      capture({
        engine: 'decisions',
        policy: DECISIONS_POLICY_VERSION,
        model: json?.model ?? built.model ?? null,
        promptHash,
        request: { fields, state },
        refs: Object.fromEntries(batch.map((x) => [x.id, { q: x.q ?? null, key: x.key ?? null }])),
        answer,
        check,
        error: error ? String(error.message ?? error).slice(0, 200) : null,
      });
    } catch {
      /* the log never stops a review */
    }
  };
}

/**
 * End-to-end page review using the OpenAI Decisions API (1 call per batch of up to 12 items).
 * @param {any[]} items
 * @param {any} context
 * @param {DecisionsConfig} config
 * @param {{ call?: typeof callDecisions, isStale?: () => boolean, trace?: ((entry: any) => void) | null, thresholds?: Partial<DecisionsThresholds>, model?: string, capture?: ((entry: any) => void) | null }} [options]
 *   capture: given what each group saw and answered, for the ai_context log (decisionsCapture)
 */
export async function suggestWithDecisions(
  items,
  context,
  config,
  {
    call = callDecisions,
    isStale = () => false,
    trace = null,
    thresholds = {},
    model = DECISIONS_MODEL,
    capture = null,
  } = {},
) {
  const prompt = await decisionsPromptHash(context?.carrier);
  const logGroup = capture ? decisionsCapture(capture, context?.carrier, prompt) : null;
  const counters = emptyUsage();
  const fresh = () => {
    if (isStale())
      throw new AssistError('The page or intake changed. Run Fill again for fresh suggestions.');
  };

  try {
    /** @type {any[]} */
    const suggestions = [];
    /** @type {any[][]} */
    const queue = [];
    for (let i = 0; i < items.length; i += BATCH_SIZE) {
      queue.push(items.slice(i, i + BATCH_SIZE));
    }
    while (queue.length) {
      const batch = /** @type {any[]} */ (queue.shift());
      let built;
      try {
        built = buildDecisionsRequest(batch, context, { model });
      } catch (e) {
        if (e instanceof RequestTooLarge && batch.length > 1) {
          const mid = Math.ceil(batch.length / 2);
          queue.unshift(batch.slice(0, mid), batch.slice(mid));
          continue;
        }
        throw e;
      }
      fresh();
      const started = Date.now();
      let json = null;
      let callError = null;
      let parsed = null;
      let failed = null;
      // The group as logged (ai_context), whether it answered or failed.
      try {
        try {
          json = await call({ apiKey: config?.apiKey, proxy: config?.proxy, body: built.body });
        } catch (e) {
          callError = e;
          throw e;
        } finally {
          if (trace) {
            try {
              trace({
                call: 'decisions',
                ms: Date.now() - started,
                model: json?.model ?? model,
                tokensIn: json?.usage?.input_tokens ?? null,
                tokensOut: json?.usage?.output_tokens ?? null,
                cachedTokens: json?.usage?.input_tokens_details?.cached_tokens ?? null,
                error: callError
                  ? String(/** @type {any} */ (callError).message ?? callError).slice(0, 200)
                  : null,
              });
            } catch {
              /* recording never stops a review */
            }
          }
        }
        addUsage(counters, json);
        fresh();
        parsed = parseDecisionsResponse(json, batch, built, { thresholds });
      } catch (e) {
        failed = e;
        throw e;
      } finally {
        logGroup?.({ batch, built, json, parsed, error: failed });
      }
      for (const s of parsed) suggestions.push({ ...s, promptHash: prompt });
    }
    return { suggestions, promptHash: prompt, ...counters };
  } catch (error) {
    if (error && typeof error === 'object') {
      const err = /** @type {any} */ (error);
      err.promptHash = prompt;
      err.usage = { ...counters };
    }
    throw error;
  }
}
