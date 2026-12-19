import { scrubPatterns } from '../../src/redaction.js';

// Old uploads predate collection-time redaction. Scrub the report after grouping, so masked
// labels don't merge unrelated questions or turn different answers into one apparent standard.
/** @template T @param {T} value @returns {T} */
export function scrubReview(value) {
  if (typeof value === 'string') return /** @type {T} */ (scrubPatterns(value));
  if (Array.isArray(value)) return /** @type {T} */ (value.map(scrubReview));
  if (value && typeof value === 'object') {
    return /** @type {T} */ (Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, scrubReview(entry)]),
    ));
  }
  return value;
}
