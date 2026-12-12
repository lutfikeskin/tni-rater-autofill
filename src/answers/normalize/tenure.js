// @ts-check
import { priorPolicyExpired, priorPolicyNotAuto } from '../../util.js';
import { intakeNotes } from './liability.js';

// How long the client has been with their insurer, when a line of the intake's notes says so. TNI
// (2026-10-26, W44-29): "Prior Insurance is always assumed 1-3 years at least", so a longer time
// the intake gives isn't shortened, and a shorter one stays 1-3 years (W44-02). A line counts when
// it names insurance (insured, insurance, insurer, a policy, POP, proof of prior, or the current
// carrier by name) with a number of years ("6 years", "five yrs"; not a vehicle's age, the years
// in business or experience) or a start ("since 2019", "since March 2020", "started in December
// 2025"). The longest such time, in years to one decimal, its line, and the least it could mean
// (TNI, 2026-10-26: answer to PR question: the carriers pick the band a longer time falls in, so
// a year alone runs from its first day to its last, "over 10 years" has no end, "almost 5 years"
// is under 5); null when no line gives one. "About", "around" or "approximately" N is N (TNI,
// 2026-10-26: answer to PR question, round 2, R8, as "about N" is N for the intake's other
// figures), and "roughly N" too (TNI, 2026-10-26: answer to PR question, round 3, T5; until then
// half a year either side); "over N" (more than N) stays as before, with no end. Hedges read as their words (TNI, 2026-10-27: answer to PR question, round 5, V6): "~",
// "approx." / "approx" / "approximately", "abt", "est." / "estimated", "circa", "Nish" ("5ish"),
// "N or so" and "give or take" are "about N", so N; ">", "N plus" and "N+" are "over N" (until
// then "N+" was N or more, and ">5" was read as 5); "<" is "under N" (until then "<5" was read as
// 5). "Some" and "ca." are "about N" too, and "maybe N" and "up to N" give any time, so the line is
// the agent's (the maintainer, 2026-10-27: answer to PR question; until then all four were N), as
// do "perhaps N", "possibly N" and "N years maybe"; "N years or more" is "N+", over N (answer to
// PR follow-up, the same day; until then N). A word not named stays unread (the number alone). A range ("3-5 years", "3 to 5 years", "three to
// five years"; also "between 3 and 5 years", "3 or 4 years" and "1 year to 2 years", the
// maintainer, 2026-10-27: answer to PR question, until then each figure alone, the longest kept)
// runs from its first figure to its last, so a carrier answers it only when both ends give the
// same answer there (TNI, 2026-10-27: answer to PR question, round 5, V7; until then the last
// figure alone was read). The carriers place a time on a band edge (tenureBand).
const TENURE_NUMBER_WORDS = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
};
const MONTH_NAMES = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];
const INSURANCE_WORDS = /\b(?:insur\w*|polic(?:y|ies)|pop|proof of prior)\b/i;
const OTHER_YEARS =
  /\b(?:claims?|accidents?|violations?|tickets?|cdl|licen[cs]ed?|driv(?:e|es|ing|er|ers)|experience|business|established|trucks?|vehicles?|vans?|trailers?|record|laps\w*|uninsured|no insurance|not insured|without insurance|ago|expir\w*|renew\w*)\b/i;
const NUMBER_SAID = String.raw`\d{1,2}(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty`;
// [1] a symbol before the number (~ > <), [2] a word before it, [3] a range's first figure after
// "between" ("between 3 and 5 years"), [4] a range's first figure ("3-5", "3 to 5", "3 or 4", "1
// year to 2 years"), [5] the number, [6]-[9] a hedge after it ("+", "plus", "ish", "or so"), [10] a
// hedge after "years" ("or so", "give or take", "maybe", "or more").
const YEARS_SAID = new RegExp(
  String.raw`(?:([~><])\s*|\b(over|more than|at least|almost|nearly|close to|under|less than|about|around|approximately|approx\.?|abt\.?|est\.?|estimated|circa|ca\.|some|roughly|give or take|maybe|perhaps|possibly|up to)\s+)?(?:\bbetween\s+(${NUMBER_SAID})(?:\s*(?:years?|yrs?))?\s+and\s+|\b(${NUMBER_SAID})(?:\s*(?:years?|yrs?))?\s*(?:[-–—]|to\b|or\b)\s*)?\b(${NUMBER_SAID})(?:\s*(\+)|\s+(plus)\b|-?(ish)\b|\s+(or so)\b)?\s*(?:years?|yrs?)\b(?:,?\s+(or so|give or take|maybe|or more)\b)?(?![\s-]*(?:old|in business|of experience|experience|exp\b))`,
  'gi',
);
/** @param {string} s */
const yearsNumber = (s) => TENURE_NUMBER_WORDS[s.toLowerCase()] ?? Number(s);
const START_SAID =
  /\b(?:since|started|began|start(?:ing)?)\s+(?:(?:in|on)\s+)?(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(?:(\d{1,2})(?:st|nd|rd|th)?,?\s+)?|(\d{1,2})\/(?:(\d{1,2})\/)?)?((?:19|20)\d{2})\b/gi;
// The least and the most a number of years said with its qualifier ("over", "+", "almost", …) can
// mean. TNI, 2026-10-27 (answer to PR question, round 5, V6): a hedge reads as its word: ">", "+"
// and "plus" as "over", "<" as "under", the others named above as "about". The maintainer,
// 2026-10-27 (answer to PR follow-up): "N years or more" as "N+", so "over".
const OVER = new Set(['over', 'more than', '>', '+', 'plus', 'or more']);
const UNDER = new Set(['under', 'less than', '<']);
// The maintainer, 2026-10-27 (answers to PR question and follow-up): "maybe N", "up to N",
// "perhaps N", "possibly N" and "N years maybe" give any time, so no band fits and the line is the
// agent's.
const ANY_TIME = new Set(['maybe', 'up to', 'perhaps', 'possibly']);
/** @param {number} n @param {string | undefined} qualifier @returns {number[]} */
const saidSpan = (n, qualifier) => {
  const q = String(qualifier ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (q === 'at least') return [n, Infinity];
  if (OVER.has(q)) return [n + 0.1, Infinity];
  if (q === 'almost' || q === 'nearly' || q === 'close to') return [n - 1, n - 0.1];
  if (UNDER.has(q)) return [0, n - 0.1];
  // The maintainer, 2026-10-27 (answer to PR question): "maybe N" and "up to N" make the line the
  // agent's, whatever N: any time, so no band fits it (until then N). So do "perhaps N", "possibly
  // N" and "N years maybe" (answer to PR follow-up, the same day).
  if (ANY_TIME.has(q)) return [0, Infinity];
  // TNI, 2026-10-26 (answer to PR question, round 2, R8): "about 3 years" counts as 3, as do
  // "around" and "approximately". TNI, 2026-10-26 (answer to PR question, round 3, T5): "roughly
  // N" counts as N, like "about N" (until then half a year either side). TNI, 2026-10-27 (answer
  // to PR question, round 5, V6): so do "~", "approx.", "abt", "est.", "estimated", "circa",
  // "Nish", "N or so" and "give or take". The maintainer, 2026-10-27 (answer to PR question): and
  // "some" and "ca." ("some 5 years", "ca. 5 years": 5, as the number alone gave before).
  return [n, n];
};
// A match of YEARS_SAID as [least, most]: its qualifier is the symbol or word before the number,
// else the hedge after it. A range spans its first figure's least to its last figure's most, so a
// carrier's band answers it only when both ends fall in it (TNI, 2026-10-27: answer to PR
// question, round 5, V7), also one said "between 3 and 5 years", "3 or 4 years" or "1 year to 2
// years" (the maintainer, 2026-10-27: answer to PR question).
/** @param {RegExpMatchArray} m @returns {number[]} */
const yearsSpan = (m) => {
  const qualifier = m[1] ?? m[2] ?? m[6] ?? m[7] ?? m[8] ?? m[9] ?? m[10];
  const last = saidSpan(yearsNumber(m[5]), qualifier);
  const first = m[3] ?? m[4];
  return first == null ? last : [saidSpan(yearsNumber(first), qualifier)[0], last[1]];
};
const tenth = (n) => Math.round(n * 10) / 10;
/** @param {any} record @returns {{ years: number, least: number, line: string } | null} */
export const insurerTenure = (record) => {
  const carrier = String(record?.priorInsurance?.[0]?.carrier ?? '')
    .trim()
    .toLowerCase();
  const applied = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(record?.applicant?.applicationDate ?? '');
  const now = applied ? Date.UTC(+applied[3], +applied[1] - 1, +applied[2]) : Date.now();
  const YEAR = 365.25 * 24 * 3600 * 1000;
  /** @type {{ years: number, least: number, line: string } | null} */
  let longest = null;
  for (const text of String(intakeNotes(record) ?? '').split('\n')) {
    const line = text.trim();
    if (
      !INSURANCE_WORDS.test(line) &&
      !(carrier.length >= 3 && line.toLowerCase().includes(carrier))
    )
      continue;
    /** @type {number[][]} [least, most] */
    const spans = [...line.matchAll(YEARS_SAID)].map(yearsSpan);
    for (const m of line.matchAll(START_SAID)) {
      const month = m[1] ? MONTH_NAMES.indexOf(m[1].toLowerCase()) : m[3] ? Number(m[3]) - 1 : null;
      if (month != null && (month < 0 || month > 11)) continue;
      const year = Number(m[5]);
      const day = Number(m[2] ?? m[4]) || null;
      const first = Date.UTC(year, month ?? 0, day ?? 1);
      const last = day
        ? first
        : month != null
          ? Date.UTC(year, month + 1, 1)
          : Date.UTC(year + 1, 0, 1);
      spans.push([(now - last) / YEAR, (now - first) / YEAR]);
    }
    // A line that also names something else with years (claims, CDL or driving, the business, a
    // vehicle, a lapse, an expiration) may give that time, not the time with the insurer: any
    // time, so no band fits it and both carriers leave it to the agent, the line quoted (PR #194
    // review: "No insurance claims in 5 years" was GEICO's 5-10 Years).
    if (spans.length && OTHER_YEARS.test(line)) spans.splice(0, spans.length, [0, Infinity]);
    for (const [least, most] of spans) {
      if (!(most >= 0) || (longest && most <= longest.years)) continue;
      longest = { years: tenth(most), least: tenth(Math.max(least, 0)), line };
    }
  }
  return longest;
};
// The carrier's band for a time with the insurer read from the notes (insurerTenure), by its
// `band` (a number of years to its band's label; a time on the edge two bands share, as GEICO's
// 3-5 and 5-10 share 5, takes the upper one, TNI, 2026-10-26: answer to PR question, round 2, R5):
// the one band both the least and the most the time could mean fall in, else null (TNI,
// 2026-10-26: answer to PR question: a time the bands can't place stays the agent's).
/** @param {{ years: number, least: number }} tenure @param {(years: number) => string | null} band @returns {string | null} */
export const tenureBand = (tenure, band) => {
  const label = band(tenure.least);
  return label != null && label === band(tenure.years) ? label : null;
};

/** The time with the current insurer a line of the notes gives, beyond the 1-3 years standard. */
export function tenureChecks(record) {
  // A time with the current insurer beyond the 1-3 years standard (AmWINS' 1 TO 2 YEARS): the
  // carriers' how-long questions take its band, the line shown here, where it was read (TNI,
  // 2026-10-26: answer to PR question, W44-29). From 2 years: AmWINS' 1 TO 2 and 2 TO 3 YEARS share
  // 2, and a time on a band edge takes the upper band (TNI, 2026-10-26: answer to PR question, round 2, R5).
  // An expired policy: both carriers leave the question to the agent (TNI, 2026-10-26: answer to PR
  // question, round 3, T6), so the check says that instead of a band. So does a General Liability,
  // Cargo or Other policy (TNI, 2026-10-27: answer to PR question, round 5, V8).
  const tenure = insurerTenure(record);
  if (!tenure || tenure.years < 2) return [];
  const inNotes = String(record.notes?.text ?? '')
    .split('\n')
    .map((s) => s.trim())
    .includes(tenure.line);
  const then = priorPolicyExpired(record)
    ? 'The policy has expired, so time with the insurer is yours (TNI).'
    : priorPolicyNotAuto(record.priorInsurance?.[0])
      ? "The policy isn't auto, so time with the insurer is yours (TNI)."
      : 'Its band is filled, at least 1-3 years (TNI); between two bands, yours.';
  return [
    {
      code: 'prior.tenure',
      path: inNotes ? 'notes.text' : 'claims.text',
      level: 'check',
      msg: `Time with insurer: "${tenure.line.slice(0, 160)}". ${then}`,
    },
  ];
}
