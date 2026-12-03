// @ts-check
// A driver's defensive driving course, for any carrier: what the intake's notes say about one.
// The intake has no box for it, so a line of the notes (the claims box's other lines, the
// Additional Notes box: otherNotes) is the only source.

import { otherNotes } from '../util.js';

/** @import { ClientRecord } from '../../types.js' */

// Every phrase of the notes that mentions a defensive driving course, whole.
/** @param {ClientRecord} r */
const mentions = (r) => [...String(otherNotes(r) ?? '').matchAll(/[^\n.]*defensive[^\n.]*/gi)].map((m) => m[0].trim());
const MILITARY = /\b(military|armed forces|army|navy|naval|air force|marines?|coast guard|national guard)\b/i;

/**
 * The first phrase of the notes that mentions a defensive driving course, quoted (at most 80
 * characters), or null. TNI (2026-10-07): a course the notes mention makes the discount question
 * the agent's.
 * @param {ClientRecord} r
 */
export const defensiveMention = (r) => mentions(r)[0]?.slice(0, 80) ?? null;

/**
 * The first of those phrases that says the course was military (quoted as above), else null; every
 * phrase is read, so a military course mentioned after another is still seen. The Armed Forces
 * wording of the question (Progressive's and GEICO's, in KY) is TNI's No unless it is military (TNI,
 * 2026-10-26, W44-32: "Military Stuff NO"; a course not said to be military doesn't change it).
 * @param {ClientRecord} r
 */
export const militaryCourse = (r) => mentions(r).find((m) => MILITARY.test(m))?.slice(0, 80) ?? null;
