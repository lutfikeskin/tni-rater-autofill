// @ts-check
// Side panel Semantic Guardian & Decisions-first intake triage helpers.
// Strictly read-only advisory: never mutates carrier controls, never blocks Continue,
// stays silent when clean or when Decisions is unconfigured, and fails closed on errors.
import { DECISIONS_MODEL } from '../../src/ai/decisions.js';
import { isAuditablePage } from '../../src/ai/guardian.js';
import { redactionTerms } from '../../src/plan.js';
import { redactor } from '../../src/usage.js';

export const MAX_COLLECTED_ANSWERS = 60;

const TRAP_WARNING_CODES = new Set([
  'ai.driver-exclusion',
  'ai.owner-not-driving',
  'ai.trailer-interchange',
  'ai.filings-mentioned',
  'ai.prior-lapse',
  'ai.ownership-split',
]);

export const SUPERSEDED_NOTES_CODES = Object.freeze([
  'ai.ntl',
  'ai.coverage-change',
  'ai.years-in-business',
  'ai.gl',
  ...TRAP_WARNING_CODES,
]);

/**
 * @typedef {{ id: string, key: string | null, label: string, section: string | null, value: string, path: string | null, controlKind: string | null, source: 'filled' | 'kept' | 'agent' }} EnteredAnswer
 * @typedef {{ code: string, category: 'coverage' | 'contradiction' | 'field' | string, severity: 'high' | 'medium' | string, label?: string, fieldId?: string, key?: string, path?: string, answer?: string, probability?: number, confidence?: number, msg: string }} GuardianFinding
 * @typedef {{ findings: GuardianFinding[], riskScore: number | null, riskConfidence: number | null, clean: boolean, checked: number, tokensIn?: number, tokensOut?: number, cachedTokens?: number, reasoningTokens?: number, cacheWriteTokens?: number, modelCalls?: number, ms?: number }} GuardianResult
 * @typedef {{ tone: string, title: string, text: string | null, notes: string[], sections: { heading: string | null, items: string[] }[], compare: [string, string][], actions: { label: string, className: string, onClick: () => void }[], role?: string }} GuardianCardData
 */

/** @param {unknown} v @returns {string} */
function cleanText(v) {
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Parse a frame's serialized `decisionSnapshot()` payload into field objects.
 * @param {any} frame
 * @returns {any[]}
 */
function snapshotFieldsOf(frame) {
  try {
    const parsed = typeof frame?.result === 'string' ? JSON.parse(frame.result) : frame?.result;
    return Array.isArray(parsed?.[1]) ? parsed[1].filter((f) => f && typeof f === 'object') : [];
  } catch {
    return [];
  }
}

/**
 * The answers the quote check judges: what the fill put in or kept (fill report frames), and
 * what the agent changed on the page (`agentChanged`, read from the page's decision snapshot).
 * An answer the page already held and nobody touched (its proposed dates, a default checkbox)
 * isn't sent: the intake can't speak to it, so the model could only guess a mismatch.
 * Pure and read-only: never mutates inputs.
 * @param {any[]} [frames]
 * @param {any[]} [snapshots]
 * @param {{ max?: number, agentChanged?: (key: string | null) => boolean }} [options]
 * @returns {EnteredAnswer[]}
 */
export function collectEnteredAnswers(frames = [], snapshots = [], { max = MAX_COLLECTED_ANSWERS, agentChanged = () => false } = {}) {
  /** @type {Map<string, EnteredAnswer>} */
  const byId = new Map();
  let seq = 0;

  /** @param {Omit<EnteredAnswer, 'id'>} entry @param {boolean} [enrichOnly] adds nothing new */
  const put = (entry, enrichOnly = false) => {
    const label = cleanText(entry.label);
    const value = cleanText(entry.value);
    if (!label || !value) return;
    const dedupeKey = entry.key ? `k:${entry.key}` : `l:${label.toLowerCase()}`;
    const existing = byId.get(dedupeKey);
    if (existing) {
      // Prefer explicit fill/kept answers over the page's reading, keeping path/section/controlKind when known.
      if (existing.source === 'agent' && entry.source !== 'agent') {
        byId.set(dedupeKey, {
          ...existing,
          ...entry,
          label,
          value,
          section: entry.section || existing.section,
          path: entry.path || existing.path,
          controlKind: entry.controlKind || existing.controlKind || null,
        });
      } else if (!existing.controlKind && entry.controlKind) {
        byId.set(dedupeKey, {
          ...existing,
          controlKind: entry.controlKind,
        });
      }
      return;
    }
    if (enrichOnly || byId.size >= max) return;
    byId.set(dedupeKey, {
      id: `f${seq++}`,
      key: entry.key || null,
      label,
      section: entry.section ? cleanText(entry.section) : null,
      value,
      path: entry.path || null,
      controlKind: entry.controlKind || null,
      source: entry.source,
    });
  };

  for (const frame of Array.isArray(frames) ? frames : []) {
    if (!frame || typeof frame !== 'object') continue;
    for (const item of Array.isArray(frame.filled) ? frame.filled : []) {
      if (!item || item.otherStep || item.gone) continue;
      put({
        key: item.key ?? null,
        label: item.label || item.name || '',
        section: item.section ?? null,
        value: item.now ?? item.shown ?? item.value ?? '',
        path: item.path ?? null,
        controlKind: item.controlKind ?? item.kind ?? null,
        source: 'filled',
      });
    }
    for (const item of Array.isArray(frame.kept) ? frame.kept : []) {
      if (!item || item.otherStep || item.gone) continue;
      put({
        key: item.key ?? null,
        label: item.label || item.name || '',
        section: item.section ?? null,
        value: item.now ?? item.shown ?? item.value ?? '',
        path: item.path ?? null,
        controlKind: item.controlKind ?? item.kind ?? null,
        source: 'kept',
      });
    }
  }

  for (const snap of Array.isArray(snapshots) ? snapshots : []) {
    for (const field of snapshotFieldsOf(snap)) {
      const value = cleanText(field.current);
      if (!value) continue;
      put({
        key: field.key ?? null,
        label: field.label || '',
        section: field.section ?? null,
        value,
        path: field.rulePath ?? field.path ?? null,
        controlKind: field.kind ?? field.controlKind ?? null,
        source: 'agent',
      }, !agentChanged(field.key ?? null));
    }
  }

  return [...byId.values()];
}

const CATEGORY_HEADING = {
  coverage: 'Coverage checks',
  contradiction: 'Underwriting checks',
  field: 'Field checks',
};

/**
 * Stable per-quote key for a Guardian finding, used to remember the ones the agent dismissed.
 * Coverage and contradiction findings key by their specific code; field findings include key/label
 * so dismissing one field check does not silence a different field on another page.
 * @param {GuardianFinding} f
 * @returns {string}
 */
export function guardianFindingKey(f) {
  const code = cleanText(f?.code);
  if (f?.category === 'field') {
    const sub = cleanText(f?.key) || cleanText(f?.label).toLowerCase();
    return sub ? `${code}:${sub}` : code;
  }
  return code;
}

/**
 * Map a Semantic Guardian audit result into an IssueCard-compatible advisory card,
 * or `null` when the audit is clean (or the agent dismissed every finding for this quote).
 * A finding the agent saw but did not dismiss shows again on later pages: an unresolved one stays visible.
 * @param {GuardianResult | null | undefined} result
 * @param {{ onDismiss?: () => void, dismissedCodes?: Set<string> | null }} [options]
 * @returns {GuardianCardData | null}
 */
export function guardianCardFromResult(result, { onDismiss, dismissedCodes = null } = {}) {
  if (!result || result.clean || !Array.isArray(result.findings) || result.findings.length === 0) {
    return null;
  }

  const findings = result.findings.filter((f) => {
    if (!f || typeof f !== 'object' || !cleanText(f.msg)) return false;
    const key = guardianFindingKey(f);
    return !key || !dismissedCodes?.has(key);
  });
  if (!findings.length) return null;

  /** @type {Map<string, string[]>} */
  const grouped = new Map();
  for (const f of findings) {
    const heading = CATEGORY_HEADING[f.category] ?? 'Quote checks';
    const label = cleanText(f.label);
    const msg = cleanText(f.msg);
    const line = label && !msg.toLowerCase().startsWith(label.toLowerCase()) ? `${label}: ${msg}` : msg;
    const list = grouped.get(heading) ?? [];
    list.push(line);
    grouped.set(heading, list);
  }

  const sections = [...grouped.entries()].map(([heading, items]) => ({ heading, items }));
  const count = findings.length;
  const title = count === 1
    ? '1 potential mismatch to check'
    : `${count} potential mismatches to check`;

  return {
    tone: 'warn',
    title,
    text: 'The AI assistant spotted possible differences between the intake and this quote. Advisory check only — does not block continuing.',
    notes: ['Nothing on the carrier page was changed.'],
    sections,
    compare: [],
    actions: typeof onDismiss === 'function'
      ? [{ label: 'Dismiss', className: 'ghost', onClick: onDismiss }]
      : [],
    role: undefined,
  };
}

/**
 * Quiet, non-blocking advisory card shown when the quote check fails at runtime (non-501).
 * Omits `role="status"` (not a live region on a mounted element).
 * @param {{ onDismiss?: () => void }} [options]
 * @returns {GuardianCardData}
 */
export function guardianUnavailableCard({ onDismiss } = {}) {
  return {
    tone: 'info',
    title: 'Quote check unavailable (advisory only)',
    text: 'The AI assistant could not run the quote check. Continuing is not blocked.',
    notes: [],
    sections: [],
    compare: [],
    actions: typeof onDismiss === 'function'
      ? [{ label: 'Dismiss', className: 'ghost', onClick: onDismiss }]
      : [],
    role: undefined,
  };
}

const YEARS_RANGE_RE = /\b\d{1,2}\s*(?:-|–|—|to)\s*\d{1,2}\s*(?:years?|yrs?)\b/i;

/**
 * Extract explicit business operating years or establishment year from a notes line via regex.
 * Returns `{ businessYears, businessSince }` when cleanly parsed, or `null` when free-text
 * extraction requires the generative model fallback.
 * @param {string | null | undefined} line
 * @param {number} [currentYear]
 * @returns {{ businessYears: number | null, businessSince: number | null } | null}
 */
export function parseBusinessYearsFromLine(line, currentYear = new Date().getFullYear()) {
  const text = cleanText(line);
  if (!text || YEARS_RANGE_RE.test(text)) return null;

  const sinceMatch = text.match(/\b(?:established|est\.?|started|opened|founded|operating\s+since|in\s+business\s+since|since)\s+(?:in\s+)?((?:19|20)\d{2})\b/i);
  if (sinceMatch) {
    const year = Number(sinceMatch[1]);
    if (year >= 1900 && year <= currentYear) {
      return { businessYears: null, businessSince: year };
    }
  }

  const yearsBefore = text.match(/\b(\d{1,2})\s*(?:\+?\s*)?(?:years?|yrs?)\s+(?:in\s+business|operating|in\s+operation|of\s+business)\b/i);
  if (yearsBefore) {
    const yrs = Number(yearsBefore[1]);
    if (yrs >= 0 && yrs <= 99) return { businessYears: yrs, businessSince: null };
  }

  const yearsAfter = text.match(/\b(?:in\s+business|operating|established)\s+(?:for\s+)?(\d{1,2})\s*(?:\+?\s*)?(?:years?|yrs?)\b/i);
  if (yearsAfter) {
    const yrs = Number(yearsAfter[1]);
    if (yrs >= 0 && yrs <= 99) return { businessYears: yrs, businessSince: null };
  }

  // Fallback for a single unambiguous "<N> years/yrs" count (matches decisions.js statedYearsFrom).
  const plainYears = [...text.matchAll(/\b(\d{1,2})\s*(?:\+?\s*)?(?:years?|yrs?)\b/gi)]
    .map((m) => Number(m[1]))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 99);
  const uniqueYears = [...new Set(plainYears)];
  if (uniqueYears.length === 1) {
    return { businessYears: uniqueYears[0], businessSince: null };
  }

  return null;
}

/**
 * Check whether a Decisions notes result flagged `yearsStated` on a line whose exact
 * `businessYears`/`businessSince` could not be parsed by regex (excluding ranges like "3-5 years",
 * which have no single number to extract).
 * @param {any[]} results
 * @param {number} [currentYear]
 * @returns {boolean}
 */
export function needsYearsExtractionFallback(results, currentYear = new Date().getFullYear()) {
  if (!Array.isArray(results)) return false;
  return results.some((r) => (
    r?.yearsStated === true
    && r.businessYears == null
    && r.businessSince == null
    && !YEARS_RANGE_RE.test(cleanText(r.line))
    && !parseBusinessYearsFromLine(r.line, currentYear)
  ));
}

/**
 * Merge Decisions-only note trap warnings onto a fallback generative review's warnings
 * without duplicating codes.
 * @param {any[]} primaryWarnings
 * @param {any[]} decisionsWarnings
 * @returns {any[]}
 */
function mergeTrapWarnings(primaryWarnings, decisionsWarnings) {
  const seen = new Set(primaryWarnings.map((w) => w?.code));
  const extra = (Array.isArray(decisionsWarnings) ? decisionsWarnings : [])
    .filter((w) => w && TRAP_WARNING_CODES.has(w.code) && !seen.has(w.code));
  return [...primaryWarnings, ...extra];
}

/**
 * Resolve numeric operating years from a Decisions notes result or line using `parseBusinessYearsFromLine`.
 * @param {any} item
 * @param {number} currentYear
 * @returns {number | null}
 */
function resolvedBusinessYears(item, currentYear) {
  if (!item) return null;
  if (typeof item.businessYears === 'number' && Number.isFinite(item.businessYears)) return item.businessYears;
  if (typeof item.businessSince === 'number' && Number.isFinite(item.businessSince)) return currentYear - item.businessSince;
  const parsed = parseBusinessYearsFromLine(item.line, currentYear);
  if (!parsed) return null;
  if (parsed.businessYears != null) return parsed.businessYears;
  if (parsed.businessSince != null) return currentYear - parsed.businessSince;
  return null;
}

/**
 * Filter out false-positive `ai.years-in-business` warnings whose parsed operating years match the intake.
 * @param {any} dec
 * @param {any} record
 * @param {number} currentYear
 */
function filterMatchingYearsWarnings(dec, record, currentYear) {
  const rawIntake = record?.applicant?.yearsInBusiness ?? record?.applicant?.yearsExperience ?? null;
  const intakeYears = typeof rawIntake === 'number' && Number.isFinite(rawIntake)
    ? rawIntake
    : (typeof rawIntake === 'string' && /^\d+$/.test(rawIntake.trim()) ? Number(rawIntake.trim()) : null);
  if (intakeYears == null || !Array.isArray(dec?.warnings) || !dec.warnings.length) return dec;
  const results = Array.isArray(dec?.results) ? dec.results : [];
  const filtered = dec.warnings.filter((w) => {
    if (w?.code !== 'ai.years-in-business') return true;
    const matchedResult = (w.line ? results.find((r) => r?.line === w.line) : null)
      ?? results.find((r) => r?.yearsStated === true);
    const parsed = resolvedBusinessYears(
      matchedResult ?? (w.line ? { line: w.line } : null),
      currentYear,
    );
    return parsed == null || parsed !== intakeYears;
  });
  if (filtered.length === dec.warnings.length) return dec;
  return {
    ...dec,
    warnings: filtered,
    flagged: typeof dec.flagged === 'number'
      ? Math.max(0, dec.flagged - (dec.warnings.length - filtered.length))
      : filtered.length,
  };
}

/**
 * Add usage counters from an error (`error.usage`) onto a fallback result so spent tokens are not lost.
 * @param {any} result
 * @param {unknown} error
 */
function addErrorUsage(result, error) {
  const u = error && typeof error === 'object' ? /** @type {any} */ (error).usage : null;
  if (!u || typeof u !== 'object') return result;
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
  const out = { ...result };
  for (const k of ['tokensIn', 'tokensOut', 'modelCalls', 'cachedTokens', 'reasoningTokens', 'cacheWriteTokens']) {
    if (u[k] != null || result?.[k] != null) {
      out[k] = num(result?.[k]) + num(u[k]);
    }
  }
  return out;
}

/**
 * Run Decisions-first intake notes triage, falling back cleanly to the generative assistant
 * when Decisions is unavailable, errors out, or flags `yearsStated` without a regex-parseable number.
 * @param {any} record
 * @param {any} cfg
 * @param {{ reviewNotesWithDecisions: Function, reviewNotes: Function, redact?: (s: string) => string, today?: Date }} deps
 */
export async function triageNotes(record, cfg, { reviewNotesWithDecisions, reviewNotes, redact, today = new Date() }) {
  const opts = { ...(redact ? { redact } : {}), today };
  const currentYear = today.getFullYear();
  if (cfg?.decisionsReady) {
    try {
      const dec = await reviewNotesWithDecisions(record, cfg, opts);
      if (needsYearsExtractionFallback(dec?.results, currentYear) && cfg?.ready) {
        try {
          const gen = await reviewNotes(record, cfg, opts);
          return {
            ...gen,
            warnings: mergeTrapWarnings(gen.warnings ?? [], dec.warnings ?? []),
            tokensIn: (dec.tokensIn ?? 0) + (gen.tokensIn ?? 0),
            tokensOut: (dec.tokensOut ?? 0) + (gen.tokensOut ?? 0),
            modelCalls: (dec.modelCalls ?? 0) + (gen.modelCalls ?? 0),
            cachedTokens: (dec.cachedTokens ?? 0) + (gen.cachedTokens ?? 0),
            reasoningTokens: (dec.reasoningTokens ?? 0) + (gen.reasoningTokens ?? 0),
            cacheWriteTokens: (dec.cacheWriteTokens ?? 0) + (gen.cacheWriteTokens ?? 0),
            model: cfg.model,
            engine: 'fallback',
          };
        } catch (genError) {
          // If generative fallback fails, keep the valid Decisions review and any spent tokens.
          const cleaned = filterMatchingYearsWarnings(dec, record, currentYear);
          return { ...addErrorUsage(cleaned, genError), model: DECISIONS_MODEL, engine: 'decisions' };
        }
      }
      const cleaned = filterMatchingYearsWarnings(dec, record, currentYear);
      return { ...cleaned, model: DECISIONS_MODEL, engine: 'decisions' };
    } catch (error) {
      if (!cfg?.ready) throw error;
      const gen = await reviewNotes(record, cfg, opts);
      return { ...addErrorUsage(gen, error), model: cfg.model, engine: 'fallback' };
    }
  }
  if (!cfg?.ready) return null;
  const gen = await reviewNotes(record, cfg, opts);
  return { ...gen, model: cfg.model, engine: 'default' };
}

/**
 * Run Decisions-first driver first-name check, falling back cleanly to the generative assistant
 * when Decisions is unavailable or errors out.
 * @param {any} record
 * @param {any} cfg
 * @param {{ reviewDriverNamesWithDecisions: Function, reviewDriverNames: Function }} deps
 */
export async function triageDriverNames(record, cfg, { reviewDriverNamesWithDecisions, reviewDriverNames }) {
  if (cfg?.decisionsReady) {
    try {
      const dec = await reviewDriverNamesWithDecisions(record, cfg);
      return { ...dec, model: DECISIONS_MODEL, engine: 'decisions' };
    } catch (error) {
      if (!cfg?.ready) throw error;
      const gen = await reviewDriverNames(record, cfg);
      return { ...addErrorUsage(gen, error), model: cfg.model, engine: 'fallback' };
    }
  }
  if (!cfg?.ready) return null;
  const gen = await reviewDriverNames(record, cfg);
  return { ...gen, model: cfg.model, engine: 'default' };
}

/**
 * Build a stable deduplication key for a Semantic Guardian audit on one page + answer set.
 * @param {{ carrier?: string | null, page?: string | null, contextKey?: string | null, enteredAnswers: EnteredAnswer[] }} params
 * @returns {string}
 */
export function guardianAuditKey({ carrier = null, page = null, contextKey = null, enteredAnswers }) {
  const rows = enteredAnswers.map(({ key, label, section, value, path }) => [key ?? '', label, section ?? '', value, path ?? '']);
  return JSON.stringify([carrier ?? '', page ?? '', contextKey ?? '', rows]);
}

/**
 * Run the Whole-Quote Semantic Guardian audit quietly after a page fill.
 * Silent when clean or unconfigured; fail-closed and non-blocking on errors.
 * Deduplicates repeat runs when `cache` / `inFlight` are provided.
 * Never mutates carrier controls.
 * @param {{
 *   record: any,
 *   frames?: any[],
 *   snapshots?: any[],
 *   context: { carrier?: string | null, page?: string | null, active?: Record<string, any> },
 *   cfg: any,
 *   auditQuote: Function,
 *   isStale?: () => boolean,
 *   onCard?: (card: GuardianCardData | null) => void,
 *   onDismiss?: (keys?: string[]) => void,
 *   onLog?: (event: Record<string, any>) => void,
 *   dismissedCodes?: Set<string> | null,
 *   origin?: { id?: string | null, intakeId?: string | null } | null,
 *   practice?: boolean,
 *   agentChanged?: (key: string | null) => boolean,
 *   contextKey?: string | null,
 *   cache?: Map<string, GuardianResult> | null,
 *   inFlight?: Set<string> | null,
 * }} params
 */
export async function runQuoteAudit({
  record,
  frames = [],
  snapshots = [],
  context,
  cfg,
  auditQuote,
  isStale,
  onCard,
  onDismiss,
  onLog,
  dismissedCodes = null,
  origin = null,
  practice = false,
  agentChanged,
  contextKey = null,
  cache = null,
  inFlight = null,
}) {
  if (!cfg?.on || !cfg?.decisionsReady || !record) return null;
  if (!isAuditablePage(context?.page)) return null;
  const enteredAnswers = collectEnteredAnswers(frames, snapshots, { agentChanged });
  if (!enteredAnswers.length) return null;

  const auditKey = cache || inFlight
    ? guardianAuditKey({ carrier: context?.carrier, page: context?.page, contextKey, enteredAnswers })
    : null;
  if (auditKey && inFlight?.has(auditKey)) return null;

  const renderFindingsCard = (/** @type {GuardianResult} */ result) => {
    const findings = Array.isArray(result?.findings) ? result.findings : [];
    const visibleFindings = findings.filter((f) => {
      if (!f || typeof f !== 'object' || !cleanText(f.msg)) return false;
      const key = guardianFindingKey(f);
      return !key || !dismissedCodes?.has(key);
    });
    const visibleKeys = visibleFindings.map((f) => guardianFindingKey(f)).filter(Boolean);
    const visibleCodes = [...new Set(visibleFindings.map((f) => String(f.code ?? '').trim()).filter(Boolean))].slice(0, 40);
    const dismissHandler = typeof onDismiss === 'function'
      ? () => {
        if (dismissedCodes) for (const k of visibleKeys) dismissedCodes.add(k);
        if (!practice && typeof onLog === 'function' && visibleCodes.length) {
          onLog({
            type: 'ai_audit_dismissed',
            carrier: context?.carrier ?? null,
            page: context?.page ?? null,
            session: origin?.id ?? null,
            intakeId: origin?.intakeId ?? null,
            codes: visibleCodes,
            riskScore: result?.riskScore ?? null,
          });
        }
        onDismiss(visibleKeys);
      }
      : undefined;
    const card = guardianCardFromResult(result, { onDismiss: dismissHandler, dismissedCodes });
    if (card && typeof onCard === 'function') onCard(card);
    return card;
  };

  if (auditKey && cache?.has(auditKey)) {
    const cached = /** @type {GuardianResult} */ (cache.get(auditKey));
    const card = renderFindingsCard(cached);
    return { result: cached, card, cached: true };
  }

  const started = Date.now();
  const baseEvent = {
    type: 'ai_audit',
    carrier: context?.carrier ?? null,
    page: context?.page ?? null,
    model: DECISIONS_MODEL,
    session: origin?.id ?? null,
    intakeId: origin?.intakeId ?? null,
  };

  if (auditKey && inFlight) inFlight.add(auditKey);
  try {
    /** @type {GuardianResult} */
    const result = await auditQuote(record, enteredAnswers, context, cfg, { isStale });
    const stale = Boolean(isStale?.());
    const findings = Array.isArray(result?.findings) ? result.findings : [];
    const ms = Number.isFinite(result?.ms) ? result.ms : Date.now() - started;
    const modelCalls = result?.modelCalls ?? 0;

    if (!practice && typeof onLog === 'function' && (modelCalls > 0 || stale)) {
      onLog({
        ...baseEvent,
        ms,
        checked: Number.isFinite(result?.checked) ? result.checked : enteredAnswers.length,
        flagged: findings.length,
        riskScore: result?.riskScore ?? null,
        riskConfidence: result?.riskConfidence ?? null,
        codes: findings.map((f) => String(f.code ?? '')).filter(Boolean).slice(0, 40),
        tokensIn: result?.tokensIn ?? 0,
        tokensOut: result?.tokensOut ?? 0,
        cachedTokens: result?.cachedTokens ?? 0,
        modelCalls,
        ...(stale ? { error: 'Audit discarded: the page or intake changed.' } : {}),
      });
    }

    if (stale) return null;
    if (auditKey && cache) cache.set(auditKey, result);
    const card = renderFindingsCard(result);
    return { result, card };
  } catch (error) {
    const err = /** @type {any} */ (error);
    const rawMsg = cleanText((err?.message ?? error) || 'Quote audit failed.');
    const isUnconfigured = err?.status === 501 || err?.status === 404 || /\b501\b/.test(rawMsg);
    const usage = err?.usage && typeof err.usage === 'object' ? err.usage : null;
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
    let safeMsg = '';
    try {
      safeMsg = redactor(redactionTerms(record))(rawMsg).slice(0, 200);
    } catch {
      safeMsg = '';
    }
    if (!practice && typeof onLog === 'function') {
      onLog({
        ...baseEvent,
        ms: Date.now() - started,
        checked: enteredAnswers.length,
        flagged: 0,
        riskScore: null,
        riskConfidence: null,
        codes: [],
        tokensIn: num(usage?.tokensIn),
        tokensOut: num(usage?.tokensOut),
        cachedTokens: num(usage?.cachedTokens),
        modelCalls: num(usage?.modelCalls),
        error: safeMsg,
      });
    }
    // Fail-closed and non-blocking: stay silent when the server has no Decisions key (501/404);
    // on transient runtime failures, surface a quiet non-blocking advisory note instead of claiming clean.
    if (isUnconfigured || isStale?.()) {
      return { clean: false, unavailable: true, findings: [], card: null, error: safeMsg };
    }
    const card = guardianUnavailableCard({ onDismiss });
    if (typeof onCard === 'function') onCard(card);
    return { clean: false, unavailable: true, findings: [], card, error: safeMsg };
  } finally {
    if (auditKey && inFlight) inFlight.delete(auditKey);
  }
}
