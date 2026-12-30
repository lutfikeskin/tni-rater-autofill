// @ts-check
// Side panel OpenAI Decisions API integration: fast Decisions verification & page assist
// (`assistPageWithDecisions`). Fail-closed on safety gates; zero "Luna" strings.

/** @param {unknown} err @returns {boolean} */
function isProxyUnavailableError(err) {
  const status = /** @type {any} */ (err)?.status;
  return status === 501 || status === 404;
}

/**
 * Extract numeric usage counters from an error (`error.usage`) if present.
 * @param {unknown} err
 */
function errorUsageOf(err) {
  const u = err && typeof err === 'object' ? /** @type {any} */ (err).usage : null;
  return u && typeof u === 'object' ? u : null;
}

/**
 * Sum usage counters from `base` and `extra`, defaulting missing counters to `0`.
 * @param {any} base
 * @param {any} extra
 */
function sumUsage(base, extra) {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
  return {
    tokensIn: num(base?.tokensIn) + num(extra?.tokensIn),
    tokensOut: num(base?.tokensOut) + num(extra?.tokensOut),
    cachedTokens: num(base?.cachedTokens) + num(extra?.cachedTokens),
    reasoningTokens: num(base?.reasoningTokens) + num(extra?.reasoningTokens),
    cacheWriteTokens: num(base?.cacheWriteTokens) + num(extra?.cacheWriteTokens),
    modelCalls: num(base?.modelCalls) + num(extra?.modelCalls),
  };
}

/**
 * Demote `autoOk` on all suggestions when Decisions verification fails on a configured endpoint
 * (fail-closed: suggestions remain visible for manual agent review, never silently auto-applied).
 * @param {any[]} suggestions
 * @param {'invalidResult' | 'verificationFailed'} reason
 * @returns {any[]}
 */
function demoteAutoOk(suggestions, reason) {
  return (Array.isArray(suggestions) ? suggestions : []).map((s) => (
    s?.autoOk ? { ...s, autoOk: false, verified: false, crossModelVerified: false, crossModelReason: reason } : s
  ));
}

/**
 * Page assist with fast Decisions verification and Decisions fallback.
 * - When both `cfg.ready` and `cfg.decisionsReady`:
 *   - Default: runs `suggest` (primary generative assistant), then verifies any proposed
 *     `autoOk` picks via `verifyWithDecisions`. Any disagreement demotes `autoOk` to `false`.
 *     If Decisions proxy returns 501/404, preserves primary result unchanged; on transient
 *     errors, fails closed by demoting `autoOk` to `false`.
 *   - With `opts.preferDecisions === true`: tries `suggestWithDecisions` first, falling back to
 *     `suggest` on 501/404 or error.
 * - When only `cfg.decisionsReady`: runs `suggestWithDecisions` directly.
 * - When only `cfg.ready`: runs `suggest` directly.
 * @param {any[]} items
 * @param {any} context
 * @param {any} cfg
 * @param {{ suggest: Function, suggestWithDecisions: Function, verifyWithDecisions: Function }} deps
 * @param {{ isStale?: () => boolean, trace?: Function, preferDecisions?: boolean, capture?: Function }} [opts]
 *   capture: given to the Luna and Decisions page calls (luna.js safeCapture, decisions.js
 *   decisionsCapture): what each group saw and answered, for the ai_context log
 */
export async function assistPageWithDecisions(
  items,
  context,
  cfg,
  { suggest, suggestWithDecisions, verifyWithDecisions },
  opts = {},
) {
  const canPrimary = Boolean(cfg?.ready);
  const canDecisions = Boolean(cfg?.decisionsReady);
  if (!canPrimary && !canDecisions) return null;

  const callOpts = {
    ...(opts.isStale ? { isStale: opts.isStale } : {}),
    ...(opts.trace ? { trace: opts.trace } : {}),
    ...(opts.capture ? { capture: opts.capture } : {}),
  };

  if (opts.preferDecisions && canDecisions) {
    try {
      const dec = await suggestWithDecisions(items, context, cfg, callOpts);
      return { ...dec, engine: 'decisions' };
    } catch (error) {
      if (!canPrimary) throw error;
      const fallback = await suggest(items, context, cfg, callOpts);
      const u = errorUsageOf(error);
      return {
        ...fallback,
        ...(u ? sumUsage(fallback, u) : {}),
        engine: 'fallback',
      };
    }
  }

  if (!canPrimary && canDecisions) {
    const dec = await suggestWithDecisions(items, context, cfg, callOpts);
    return { ...dec, engine: 'decisions' };
  }

  const primary = await suggest(items, context, cfg, callOpts);
  const suggestions = Array.isArray(primary?.suggestions) ? primary.suggestions : [];
  const hasAuto = suggestions.some((s) => s && !s.leave && s.autoOk === true);

  if (!canDecisions || !hasAuto || opts.isStale?.()) {
    return primary;
  }

  try {
    const verified = await verifyWithDecisions(suggestions, context, cfg, {
      ...(opts.isStale ? { isStale: opts.isStale } : {}),
    });
    const hasVerifiedSuggestions = Array.isArray(verified?.suggestions);
    const verifiedSuggestions = hasVerifiedSuggestions
      ? verified.suggestions
      : demoteAutoOk(suggestions, 'invalidResult');
    const demoted = !hasVerifiedSuggestions
      || (Number.isFinite(verified?.demotedCount)
        ? verified.demotedCount > 0
        : verifiedSuggestions.some((s) => s?.crossModelVerified === false));
    return {
      ...primary,
      suggestions: verifiedSuggestions,
      tokensIn: (primary.tokensIn ?? 0) + (verified?.tokensIn ?? 0),
      tokensOut: (primary.tokensOut ?? 0) + (verified?.tokensOut ?? 0),
      cachedTokens: (primary.cachedTokens ?? 0) + (verified?.cachedTokens ?? 0),
      reasoningTokens: (primary.reasoningTokens ?? 0) + (verified?.reasoningTokens ?? 0),
      cacheWriteTokens: (primary.cacheWriteTokens ?? 0) + (verified?.cacheWriteTokens ?? 0),
      modelCalls: (primary.modelCalls ?? 0) + (verified?.modelCalls ?? 0),
      crossModelVerified: !demoted,
    };
  } catch (error) {
    const u = errorUsageOf(error);
    // Stale discard: preserve combined spent usage and rethrow so runAssist discards and logs tokens.
    if (error && typeof error === 'object' && /** @type {any} */ (error).code === 'stale') {
      const err = /** @type {any} */ (error);
      err.usage = sumUsage(primary, u);
      if (!err.promptHash && primary.promptHash) err.promptHash = primary.promptHash;
      throw error;
    }
    // Server has no Decisions key (501/404): keep primary result untouched.
    if (isProxyUnavailableError(error)) return primary;
    // Transient failure on a configured Decisions endpoint: fail closed on auto-select,
    // leaving suggestions visible for manual agent approval and preserving any spent tokens.
    return {
      ...primary,
      ...(u ? sumUsage(primary, u) : {}),
      suggestions: demoteAutoOk(suggestions, 'verificationFailed'),
      crossModelVerified: false,
    };
  }
}
