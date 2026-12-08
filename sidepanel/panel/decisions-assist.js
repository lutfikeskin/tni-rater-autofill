// @ts-check
// Side panel Phase 3 Decisions integration:
// 1. Cross-model page verification & Decisions page assist (`assistPageWithDecisions`)
// 2. Intake Class & Carrier Appetite Router advisory card (`routerCardFromResult`, `runIntakeRouter`)
// 3. Opt-in Visual Safety Brake (`runVisualSafetyBrake`)
// Strictly read-only advisory where applicable; fail-closed on safety gates; zero "Luna" strings.

/** @param {unknown} v @returns {string} */
function cleanText(v) {
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}

/** @param {unknown} err @returns {boolean} */
function isProxyUnavailableError(err) {
  const status = /** @type {any} */ (err)?.status;
  if (status === 501 || status === 404) return true;
  const msg = cleanText(/** @type {any} */ (err)?.message ?? err);
  return /\b(501|404)\b/.test(msg);
}

/**
 * Demote `autoOk` on all suggestions when cross-model verification fails on a configured endpoint
 * (fail-closed: suggestions remain visible for manual agent review, never silently auto-applied).
 * @param {any[]} suggestions
 * @returns {any[]}
 */
function demoteAutoOk(suggestions) {
  return (Array.isArray(suggestions) ? suggestions : []).map((s) => (
    s?.autoOk ? { ...s, autoOk: false, verified: false, crossModelVerified: false } : s
  ));
}

/**
 * Page assist with independent cross-model verification and Decisions fallback.
 * - When both `cfg.ready` and `cfg.decisionsReady`:
 *   - Default: runs `suggest` (primary generative assistant), then independently verifies any
 *     proposed `autoOk` picks via `verifyWithDecisions` (~200ms). Any model-family disagreement
 *     demotes `autoOk` to `false`. If Decisions proxy returns 501/404, preserves primary result
 *     unchanged; on transient errors, fails closed by demoting `autoOk` to `false`.
 *   - With `opts.preferDecisions === true`: tries `suggestWithDecisions` first, falling back to
 *     `suggest` on 501/404 or error.
 * - When only `cfg.decisionsReady`: runs `suggestWithDecisions` directly.
 * - When only `cfg.ready`: runs `suggest` directly (100% identical to pre-Phase-3 behavior).
 * @param {any[]} items
 * @param {any} context
 * @param {any} cfg
 * @param {{ suggest: Function, suggestWithDecisions: Function, verifyWithDecisions: Function }} deps
 * @param {{ isStale?: () => boolean, trace?: Function, preferDecisions?: boolean }} [opts]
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
  };

  if (opts.preferDecisions && canDecisions) {
    try {
      const dec = await suggestWithDecisions(items, context, cfg, callOpts);
      return { ...dec, engine: 'decisions' };
    } catch (error) {
      if (!canPrimary) throw error;
      const fallback = await suggest(items, context, cfg, callOpts);
      return { ...fallback, engine: 'fallback' };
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
    const verifiedSuggestions = Array.isArray(verified?.suggestions) ? verified.suggestions : suggestions;
    const demoted = Number.isFinite(verified?.demotedCount)
      ? verified.demotedCount > 0
      : verifiedSuggestions.some((s) => s?.crossModelVerified === false);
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
    // Stale discard: preserve combined spent usage and rethrow so runAssist discards and logs tokens.
    if (error && typeof error === 'object' && /** @type {any} */ (error).code === 'stale') {
      const err = /** @type {any} */ (error);
      const u = err.usage && typeof err.usage === 'object' ? err.usage : {};
      err.usage = {
        tokensIn: (primary.tokensIn ?? 0) + (u.tokensIn ?? 0),
        tokensOut: (primary.tokensOut ?? 0) + (u.tokensOut ?? 0),
        cachedTokens: (primary.cachedTokens ?? 0) + (u.cachedTokens ?? 0),
        reasoningTokens: (primary.reasoningTokens ?? 0) + (u.reasoningTokens ?? 0),
        cacheWriteTokens: (primary.cacheWriteTokens ?? 0) + (u.cacheWriteTokens ?? 0),
        modelCalls: (primary.modelCalls ?? 0) + (u.modelCalls ?? 0),
      };
      if (!err.promptHash && primary.promptHash) err.promptHash = primary.promptHash;
      throw error;
    }
    // Server has no Decisions key (501/404): keep primary result untouched.
    if (isProxyUnavailableError(error)) return primary;
    // Transient failure on a configured Decisions endpoint: fail closed on auto-select,
    // leaving suggestions visible for manual agent approval.
    return {
      ...primary,
      suggestions: demoteAutoOk(suggestions),
      crossModelVerified: false,
    };
  }
}

const CARRIER_NAMES = {
  progressive: 'Progressive',
  geico: 'GEICO',
  amwins: 'AmWINS',
};

const APPETITE_LABELS = {
  quote_likely: 'quote likely',
  likely_referral: 'likely referral',
  likely_decline: 'likely decline',
  unknown: 'unknown',
};

/** @param {string | null | undefined} value */
function isUsableChoice(value) {
  const t = cleanText(value);
  return Boolean(t) && t !== '__unsure__' && t.toLowerCase() !== 'unknown';
}

/** @param {any} candidate @returns {string} */
function candidateLabel(candidate) {
  if (typeof candidate === 'string') return cleanText(candidate);
  if (candidate && typeof candidate === 'object') {
    const raw = candidate.value ?? candidate.choice ?? candidate.label ?? '';
    return typeof raw === 'string' ? cleanText(raw) : '';
  }
  return '';
}

/** @param {any} cls @param {string} prefix @returns {string | null} */
function formatClassLine(cls, prefix) {
  if (!cls || typeof cls !== 'object') return null;
  const top2 = Array.isArray(cls.top2)
    ? cls.top2
      .map((c) => ({ name: candidateLabel(c), probability: c && typeof c === 'object' ? c.probability : undefined }))
      .filter((c) => isUsableChoice(c.name))
    : [];
  const primary = isUsableChoice(cls.choice) ? cleanText(cls.choice) : (top2[0]?.name ?? '');
  if (!primary) return null;

  const pct = (p) => (typeof p === 'number' && Number.isFinite(p) ? ` (${Math.round(p * 100)}%)` : '');
  const firstProb = top2[0]?.probability ?? cls.probability;
  let line = `${prefix}: ${primary}${pct(firstProb)}`;
  if (top2.length >= 2) {
    const secondName = top2[1].name;
    if (secondName && secondName !== primary) {
      line += ` · Runner-up: ${secondName}${pct(top2[1].probability)}`;
    }
  }
  return line;
}

/**
 * Map a `routeIntake` result into a quiet, read-only IssueCard-compatible advisory card,
 * or `null` when nothing actionable is returned. Omits `role="status"` per `docs/panel-ui.md`.
 * @param {any} result
 * @param {{ onDismiss?: () => void }} [options]
 */
export function routerCardFromResult(result, { onDismiss } = {}) {
  if (!result || typeof result !== 'object') return null;

  /** @type {{ heading: string, items: string[] }[]} */
  const sections = [];

  const recommended = Array.isArray(result.recommendedCarriers) ? result.recommendedCarriers : [];
  if (recommended.length) {
    const appetite = result.appetite ?? {};
    const items = recommended.map((id, idx) => {
      const key = String(id).toLowerCase();
      const name = CARRIER_NAMES[key] ?? cleanText(id);
      const rawLevel = appetite[key]?.choice ?? appetite[key] ?? null;
      const level = rawLevel && APPETITE_LABELS[rawLevel] ? ` (${APPETITE_LABELS[rawLevel]})` : '';
      return `${idx + 1}. ${name}${level}`;
    });
    if (items.length) sections.push({ heading: 'Recommended carrier order', items });
  }

  const classLines = [
    formatClassLine(result.progressiveClass, 'Progressive'),
    formatClassLine(result.geicoClass, 'GEICO'),
    formatClassLine(result.amwinsNaics, 'AmWINS NAICS'),
  ].filter(Boolean);
  if (classLines.length) {
    sections.push({ heading: 'Suggested business classes', items: /** @type {string[]} */ (classLines) });
  }

  const opsLines = [
    formatClassLine(result.forHireType, 'For-hire type'),
    formatClassLine(result.cargoCategory, 'Cargo category'),
  ].filter(Boolean);
  if (opsLines.length) {
    sections.push({ heading: 'Operations & cargo', items: /** @type {string[]} */ (opsLines) });
  }

  if (!sections.length) return null;

  return {
    tone: 'info',
    title: 'Carrier appetite & class suggestions (advisory)',
    text: 'The AI assistant reviewed this intake for carrier appetite and business class options. Advisory only — carrier rules still apply.',
    notes: ['Nothing in client details was changed.'],
    sections,
    compare: [],
    actions: typeof onDismiss === 'function'
      ? [{ label: 'Dismiss', className: 'ghost', onClick: onDismiss }]
      : [],
    role: undefined,
  };
}

/**
 * Run the Intake Class & Carrier Appetite Router quietly once per intake.
 * Silent when unconfigured, off, stale, or on 501/error; never mutates the intake.
 * @param {{
 *   record: any,
 *   cfg: any,
 *   routeIntake: Function,
 *   isStale?: () => boolean,
 *   onCard?: (card: any) => void,
 *   onDismiss?: () => void,
 * }} params
 */
export async function runIntakeRouter({ record, cfg, routeIntake, isStale, onCard, onDismiss }) {
  if (!cfg?.on || !cfg?.decisionsReady || !record) return null;
  try {
    const result = await routeIntake(record, cfg, { isStale });
    if (isStale?.()) return null;
    const card = routerCardFromResult(result, { onDismiss });
    if (card && typeof onCard === 'function') onCard(card);
    return { result, card };
  } catch {
    // Fail-closed and silent: router is strictly advisory and never blocks quoting.
    return null;
  }
}

/**
 * Parse a `data:<mime>;base64,<payload>` URL or `{ imageBase64, mimeType }` object.
 * @param {any} captured
 * @returns {{ imageBase64: string, mimeType: string } | null}
 */
function normalizeCapturedImage(captured) {
  if (!captured) return null;
  if (typeof captured === 'string') {
    const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(captured.trim());
    if (!m) return null;
    return { mimeType: m[1].toLowerCase(), imageBase64: m[2] };
  }
  if (typeof captured === 'object' && typeof captured.imageBase64 === 'string' && captured.imageBase64.trim()) {
    return {
      imageBase64: captured.imageBase64.trim(),
      mimeType: cleanText(captured.mimeType || 'image/png').toLowerCase(),
    };
  }
  return null;
}

/**
 * Opt-in Visual Safety Brake before risky auto-advance.
 * - Disabled by default (`cfg.multimodalEnabled !== true`): returns `{ skipped: true, safe: true, halt: false }`
 *   with zero screenshot capture and zero API calls.
 * - When explicitly opted in (`cfg.multimodalEnabled === true` and `cfg.decisionsReady`):
 *   captures a tab screenshot and runs `checkScreenSafety`. Fail-closed: any capture error,
 *   API error, or unsafe screen state returns `{ skipped: false, safe: false, halt: true }`.
 * @param {{
 *   captureScreenshot: () => Promise<any>,
 *   context: any,
 *   cfg: any,
 *   checkScreenSafety: Function,
 *   isStale?: () => boolean,
 * }} params
 */
export async function runVisualSafetyBrake({
  captureScreenshot,
  context,
  cfg,
  checkScreenSafety,
  isStale,
}) {
  if (cfg?.multimodalEnabled !== true || !cfg?.decisionsReady) {
    return { skipped: true, safe: true, halt: false, screenState: null, reason: 'multimodal_disabled' };
  }

  let image = null;
  try {
    image = normalizeCapturedImage(await captureScreenshot());
  } catch {
    return { skipped: false, safe: false, halt: true, screenState: null, reason: 'screenshot_unavailable' };
  }
  if (!image) {
    return { skipped: false, safe: false, halt: true, screenState: null, reason: 'screenshot_unavailable' };
  }

  try {
    const res = await checkScreenSafety(image.imageBase64, image.mimeType, context, cfg, {
      multimodalEnabled: true,
      isStale,
    });
    if (res?.safe === true && res?.halt === false) {
      return {
        skipped: false,
        safe: true,
        halt: false,
        screenState: res.screenState ?? 'normal_form',
        reason: null,
      };
    }
    return {
      skipped: false,
      safe: false,
      halt: true,
      screenState: res?.screenState ?? null,
      reason: res?.reason ?? 'unsafe_screen_state',
    };
  } catch {
    return { skipped: false, safe: false, halt: true, screenState: null, reason: 'safety_check_failed' };
  }
}
