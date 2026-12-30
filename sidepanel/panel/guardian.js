// @ts-check
// Side panel Semantic Guardian & Decisions-first intake triage helpers.
// Strictly read-only advisory: never mutates carrier controls, never blocks Continue,
// stays silent when clean or when Decisions is unconfigured, and fails closed on errors.
import { DECISIONS_MODEL, NOTE_TRAP_DETECTORS } from '../../src/ai/decisions.js';
import { isAuditablePage, MAX_GUARDIAN_FIELDS } from '../../src/ai/guardian.js';
import { redactionTerms } from '../../src/plan.js';
import { redactor } from '../../src/usage.js';

export const MAX_COLLECTED_ANSWERS = 60;

export const SUPERSEDED_NOTES_CODES = Object.freeze([
  'ai.ntl',
  'ai.coverage-change',
  'ai.years-in-business',
  'ai.gl',
  ...NOTE_TRAP_DETECTORS.map(trap => trap.code),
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

/** @param {string | null} key @param {string} label */
function answerIdentity(key, label) {
  return key ? `k:${key}` : `l:${label.toLowerCase()}`;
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
    const dedupeKey = answerIdentity(entry.key, label);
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
 * only when Decisions is unavailable or fails.
 * @param {any} record
 * @param {any} cfg
 * @param {{ reviewNotesWithDecisions: Function, reviewNotes: Function, redact?: (s: string) => string, today?: Date }} deps
 */
export async function triageNotes(record, cfg, { reviewNotesWithDecisions, reviewNotes, redact, today = new Date() }) {
  const opts = { ...(redact ? { redact } : {}), today };
  if (cfg?.decisionsReady) {
    try {
      const dec = await reviewNotesWithDecisions(record, cfg, opts);
      return { ...dec, model: DECISIONS_MODEL, engine: 'decisions' };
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
 * @typedef {{
 *   isStale?: () => boolean,
 *   renderFindingsCard: (result: GuardianResult) => GuardianCardData | null,
 *   onCard?: (card: GuardianCardData | null) => void,
 *   onDismiss?: (keys?: string[]) => void,
 * }} GuardianRecipient
 */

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
 *   inFlight?: Map<string, GuardianRecipient[]> | null,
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

  // Only these Progressive safety answers are independent of trailer ownership.
  // Keep every other field and the intake/active-row context. Above the provider cap,
  // adding a safety field could displace evidence, so compare the entire answer set.
  const ownershipKey = context?.carrier === 'progressive' && context.page === 'AddTrailer' && contextKey
    ? 'guardian.contradiction.ownership:' + guardianAuditKey({
      carrier: context.carrier, page: context.page, contextKey,
      enteredAnswers: enteredAnswers.length > MAX_GUARDIAN_FIELDS ? enteredAnswers
        : enteredAnswers
          .filter(f => !/^ref:RiskInput\.(AntiLockBrakes|AntiTheftDevice|Airbag)(@\d+)?$/.test(f.key ?? ''))
          // A refill can move a field from filled to kept, changing collection order.
          .sort((a, b) => {
            const left = answerIdentity(a.key, a.label);
            const right = answerIdentity(b.key, b.label);
            return left < right ? -1 : left > right ? 1 : 0;
          }),
    })
    : null;
  const findingKey = (/** @type {GuardianFinding} */ f) =>
    ownershipKey && f.code === 'guardian.contradiction.ownership' ? ownershipKey : guardianFindingKey(f);

  const renderFindingsCard = (/** @type {GuardianResult} */ result) => {
    const findings = Array.isArray(result?.findings) ? result.findings : [];
    const visibleFindings = findings.filter((f) => {
      if (!f || typeof f !== 'object' || !cleanText(f.msg)) return false;
      const key = findingKey(f);
      return !key || !dismissedCodes?.has(key);
    });
    const visibleKeys = visibleFindings.map(guardianFindingKey).filter(Boolean);
    const visibleCodes = [...new Set(visibleFindings.map((f) => String(f.code ?? '').trim()).filter(Boolean))].slice(0, 40);
    const dismissHandler = typeof onDismiss === 'function'
      ? () => {
        if (dismissedCodes) for (const f of visibleFindings) dismissedCodes.add(findingKey(f));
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
    const card = guardianCardFromResult({ ...result, findings: visibleFindings }, { onDismiss: dismissHandler });
    if (card && typeof onCard === 'function') onCard(card);
    return card;
  };

  if (auditKey && cache?.has(auditKey)) {
    const cached = /** @type {GuardianResult} */ (cache.get(auditKey));
    const card = renderFindingsCard(cached);
    return { result: cached, card, cached: true };
  }

  // Share the provider call, but each report has its own tab, URL and lifetime.
  const recipient = { isStale, renderFindingsCard, onCard, onDismiss };
  const pending = auditKey && inFlight?.get(auditKey);
  if (pending) {
    pending.push(recipient);
    return null;
  }
  const recipients = [recipient];
  const current = () => recipients.findLast((r) => !r.isStale?.());

  const started = Date.now();
  const baseEvent = {
    type: 'ai_audit',
    carrier: context?.carrier ?? null,
    page: context?.page ?? null,
    model: DECISIONS_MODEL,
    session: origin?.id ?? null,
    intakeId: origin?.intakeId ?? null,
  };

  if (auditKey && inFlight) inFlight.set(auditKey, recipients);
  try {
    /** @type {GuardianResult} */
    const result = await auditQuote(record, enteredAnswers, context, cfg, {
      isStale: () => !current(),
      ownershipAlreadyFlagged: !!ownershipKey && !!cache?.has(ownershipKey),
    });
    const target = current();
    const stale = !target;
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
    if (ownershipKey && findings.some(f => f.code === 'guardian.contradiction.ownership')) {
      cache?.set(ownershipKey, result);
    }
    const card = target.renderFindingsCard(result);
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
    const target = current();
    if (isUnconfigured || !target) {
      return { clean: false, unavailable: true, findings: [], card: null, error: safeMsg };
    }
    const card = guardianUnavailableCard({ onDismiss: target.onDismiss });
    target.onCard?.(card);
    return { clean: false, unavailable: true, findings: [], card, error: safeMsg };
  } finally {
    if (auditKey && inFlight) inFlight.delete(auditKey);
  }
}
