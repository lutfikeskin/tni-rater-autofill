// @ts-check
import { yearsInBusinessFromNotes } from '../normalize.js';

/**
 * Expand shorthand on a line flagged by Decisions. The warning and any fallback
 * still use the original note.
 * @param {string} text
 */
function businessNote(text) {
  if (/^(?:between )?\d+(?:\.\d+)?(?:\s*(?:[-–—]|to|and|or)\s*\d+(?:\.\d+)?)?\s*\+?\s*(?:years?|yrs?)\.?$/i.test(text)) {
    return 'In business for ' + text;
  }
  return text
    // A standalone "Opened in 2020" is meaningful. A new office opening isn't a business start.
    .replace(/\b(?:opened|started)\b(?= (?:in )?\d{4}\b)/gi, (verb, offset) =>
      offset === 0 || /\b(?:business|biz|company) (?:was )?$/i.test(text.slice(0, offset)) ? verb : '')
    .replace(/^since (?=(?:in )?\d{4}(?:[,;]| (?:and|but) |\.?$))/i, 'in business since ')
    // Give the reader separate clauses without splitting "between 3 and 6 years".
    .replace(/(?:,| (?:and|but) )(?=(?:the )?(?:company|business|drivers?|established|founded)\b)/gi, ', ')
    .replace(/\b(?:business|company) (?:has been )?(?:operating|in operation|established(?= for ))\b/gi, 'in business')
    .replace(/\b(years?|yrs?) of business\b/gi, '$1 in business');
}

/**
 * The intake reader owns dates, quantities, rounding, ranges and conflicting facts.
 * A range or disagreement is for the agent. Only an unread line needs extraction.
 * @param {string | null | undefined} line
 * @param {number} currentYear
 * @returns {{ businessYears: number | null, businessSince: number | null } | 'review' | null}
 */
function readBusinessYears(line, currentYear) {
  const text = String(line ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const reading = yearsInBusinessFromNotes([['claims_details', businessNote(text)]], currentYear);
  if (reading?.range || reading?.kind === 'disagree' || reading?.kind === 'mixed') return 'review';
  if (reading?.years == null) return null;
  return reading.established != null
    ? { businessYears: null, businessSince: reading.established }
    : { businessYears: reading.years, businessSince: null };
}

/** @param {string | null | undefined} line @param {number} [currentYear] */
export function parseBusinessYearsFromLine(line, currentYear = new Date().getFullYear()) {
  const parsed = readBusinessYears(line, currentYear);
  return parsed === 'review' ? null : parsed;
}

/** @param {any[]} results @param {number} [currentYear] */
export function needsYearsExtractionFallback(results, currentYear = new Date().getFullYear()) {
  if (!Array.isArray(results)) return false;
  let needsExtraction = false;
  for (const r of results) {
    if (r?.yearsStated !== true || r.businessYears != null || r.businessSince != null) continue;
    const reading = readBusinessYears(r.line, currentYear);
    // The fallback replaces the whole review. It cannot settle a range or conflict on another line.
    if (reading === 'review') return false;
    if (reading == null) needsExtraction = true;
  }
  return needsExtraction;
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
