// @ts-check
// Match both ends together so "3-6 years in business" never becomes a six-year match.
const DURATION = String.raw`\b(\d{1,2})(?:\s*(?:-|–|—|to)\s*(\d{1,2}))?\s*\+?\s*(?:years?|yrs?)\b`;
const PLAIN_DURATION = new RegExp(`^${DURATION}\\.?$`, 'i');
const BEFORE_BUSINESS = new RegExp(`${DURATION} (?:in business|in biz|of business)\\b`, 'gi');
const AFTER_BUSINESS = new RegExp(`\\b(?:in business|in biz|(?:business|company) (?:has been )?(?:operating|in operation|established)) (?:for )?${DURATION}`, 'gi');
const BUSINESS_START = /\b(?:(?:in business|in biz) since|(?:business|company) (?:established|started|opened|founded|(?:has been )?operating since)) (?:in )?((?:19|20)\d{2})\b/gi;
const ESTABLISHED = /^(?:established|est\.?|founded) (?:in )?((?:19|20)\d{2})(?: in [A-Z]{2})?\.?$/i;
const PLAIN_START = /^(?:started|opened|since) (?:in )?((?:19|20)\d{2})(?: in [A-Z]{2})?\.?$/i;

/**
 * Decisions and the panel must agree on whether a line gives one answer, a business
 * range for the agent, or something unclear that needs extraction.
 * @param {string | null | undefined} line
 * @param {number} currentYear
 * @returns {{ businessYears: number | null, businessSince: number | null } | 'range' | null}
 */
function readBusinessYears(line, currentYear) {
  const text = String(line ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return null;

  // In prose, "operating" needs a business subject. A driver can operate trucks.
  const plain = text.match(PLAIN_DURATION);
  const counts = plain ? [plain] : [...text.matchAll(BEFORE_BUSINESS), ...text.matchAll(AFTER_BUSINESS)];
  if (counts.some((m) => m[2] != null)) return 'range';

  const starts = [...text.matchAll(BUSINESS_START)].map((m) => Number(m[1]));
  // "Established" identifies a business date even after another clause. A bare
  // "started" later in the line could still be about the preceding driver.
  const clauses = text.split(/[,;]|\b(?:and|but)\b/i).map((s) => s.trim());
  const first = clauses[0].match(PLAIN_START);
  if (first) starts.push(Number(first[1]));
  for (const clause of clauses) {
    const start = clause.match(ESTABLISHED);
    if (start) starts.push(Number(start[1]));
  }

  const years = new Set(counts.map((m) => Number(m[1])));
  for (const start of starts) {
    if (start > currentYear) return null;
    years.add(currentYear - start);
  }
  if (years.size !== 1) return null;
  return counts.length
    ? { businessYears: Number(counts[0][1]), businessSince: null }
    : { businessYears: null, businessSince: starts[0] };
}

/** @param {string | null | undefined} line @param {number} [currentYear] */
export function parseBusinessYearsFromLine(line, currentYear = new Date().getFullYear()) {
  const parsed = readBusinessYears(line, currentYear);
  return parsed === 'range' ? null : parsed;
}

/** @param {any[]} results @param {number} [currentYear] */
export function needsYearsExtractionFallback(results, currentYear = new Date().getFullYear()) {
  return Array.isArray(results) && results.some((r) => (
    r?.yearsStated === true
    && r.businessYears == null
    && r.businessSince == null
    && readBusinessYears(r.line, currentYear) == null
  ));
}

/**
 * Resolve numeric operating years from a Decisions notes result or line using `parseBusinessYearsFromLine`.
 * @param {any} item
 * @param {number} currentYear
 * @returns {number | null}
 */
export function statedYearsFrom(item, currentYear) {
  if (!item) return null;
  if (typeof item.businessYears === 'number' && Number.isFinite(item.businessYears)) return item.businessYears;
  if (typeof item.businessSince === 'number' && Number.isFinite(item.businessSince)) return currentYear - item.businessSince;
  const parsed = parseBusinessYearsFromLine(item.line, currentYear);
  if (!parsed) return null;
  if (parsed.businessYears != null) return parsed.businessYears;
  if (parsed.businessSince != null) return currentYear - parsed.businessSince;
  return null;
}
