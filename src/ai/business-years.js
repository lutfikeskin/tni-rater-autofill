// @ts-check
// Decisions and the panel must agree before suppressing a years-in-business warning.
export const YEARS_RANGE_RE = /\b\d{1,2}\s*(?:-|–|—|to)\s*\d{1,2}\s*(?:years?|yrs?)\b/i;

/**
 * Extract explicit business operating years or establishment year from a notes line via regex.
 * Returns `{ businessYears, businessSince }` when cleanly parsed, or `null` when free-text
 * extraction requires the generative model fallback.
 * @param {string | null | undefined} line
 * @param {number} [currentYear]
 * @returns {{ businessYears: number | null, businessSince: number | null } | null}
 */
export function parseBusinessYearsFromLine(line, currentYear = new Date().getFullYear()) {
  const text = String(line ?? '').replace(/\s+/g, ' ').trim();
  if (!text || YEARS_RANGE_RE.test(text)) return null;

  // A count in a longer note needs a business qualifier. Other counts can describe a driver or CDL.
  const counts = [
    ...text.matchAll(/\b(\d{1,2})\s*\+?\s*(?:years?|yrs?) (?:in business|operating|in operation|of business)\b/gi),
    ...text.matchAll(/\b(?:in business|operating|established) (?:for )?(\d{1,2})\s*\+?\s*(?:years?|yrs?)\b/gi),
    ...text.matchAll(/^(\d{1,2})\s*\+?\s*(?:years?|yrs?)\.?$/gi),
  ];

  // "Opened in 2020" can stand alone. In prose an office or another location may have opened.
  const starts = [
    ...text.matchAll(/\b(?:in business since|operating since|(?:business|company) (?:established|started|opened|founded)) (?:in )?((?:19|20)\d{2})\b/gi),
    ...text.matchAll(/^(?:established|est\.?|started|opened|founded|since) (?:in )?((?:19|20)\d{2})(?: in [A-Z]{2})?\.?$/gi),
  ];
  const years = new Set(counts.map((m) => Number(m[1])));
  for (const [, start] of starts) {
    if (Number(start) > currentYear) return null;
    years.add(currentYear - Number(start));
  }
  if (years.size !== 1) return null;
  return counts.length
    ? { businessYears: Number(counts[0][1]), businessSince: null }
    : { businessYears: null, businessSince: Number(starts[0][1]) };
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
