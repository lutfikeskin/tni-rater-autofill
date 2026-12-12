// @ts-check
/**
 * Normalizes text to lower-case alphanumeric words joined by a single space.
 * @param {unknown} s
 * @returns {string}
 */
export const squash = (s) => String(s ?? '').toLowerCase().replace(/['’*]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Converts camelCase and delimited identifiers into humanized squashed words.
 * @param {unknown} s
 * @returns {string}
 */
export const humanize = (s) => squash(String(s ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.[\]$:]+/g, ' '));

/**
 * Normalizes any whitespace runs into a single space and trims.
 * @param {unknown} s
 * @returns {string}
 */
export const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
