// @ts-check
// Decide whether a verified address can be applied or must be checked by the agent.
import { DIRECTIONAL, CORE_STREET_SUFFIX } from './address-words.js';
import { zip5, unitParts, streetParts } from './address-parts.js';
/** @import { GaragingAddress, IntakeWarning, StandardizedAddressResult } from '../../types.js' */

const formatAddressLine = (/** @type {Partial<GaragingAddress>} */ a) =>
  [a.street, a.unit, a.city, [a.state, a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');

const rawWords = (/** @type {string | null | undefined} */ s) =>
  String(s ?? '')
    .trim()
    .split(/[\s.,]+/)
    .map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter(Boolean);

const coreWords = (/** @type {string | null | undefined} */ text) =>
  rawWords(text).filter((k) => !DIRECTIONAL.has(k) && !CORE_STREET_SUFFIX.has(k));

const coreStreetWords = (/** @type {string | null | undefined} */ street) => {
  const m = String(street ?? '')
    .trim()
    .match(/^\d+[a-z]?\s+(.+)$/i);
  return coreWords(m?.[1]);
};

const houseNumberOf = (/** @type {string | null | undefined} */ street) =>
  String(street ?? '')
    .trim()
    .match(/^(\d+[a-z]?)\b/i)?.[1]
    ?.toLowerCase() ?? null;

const unitsMatch = (
  /** @type {string | null | undefined} */ a,
  /** @type {string | null | undefined} */ b,
) => {
  const pa = unitParts({ garaging: { unit: a } });
  const pb = unitParts({ garaging: { unit: b } });
  if (pa.number && pb.number) {
    if (pa.number.toLowerCase() !== pb.number.toLowerCase()) return false;
    return !pa.type || !pb.type || pa.type === pb.type;
  }
  const cleanUnit = (/** @type {string | null | undefined} */ u) =>
    String(u ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  return cleanUnit(a) === cleanUnit(b);
};

/**
 * Pure merge policy for Layer 2 address standardization (`AGENTS.md`: never silently invent or
 * overwrite a different street/house number/unit, and never silently fill missing city/ZIP).
 * Auto-applies only confirmed canonicalization; flags missing/unconfirmed units, undeliverable
 * verdicts, or changed street/house numbers/units as a check.
 * @param {Partial<GaragingAddress> | null | undefined} current
 * @param {StandardizedAddressResult | null | undefined} verified
 * @param {{ hasParseWarning?: boolean }} [options]
 * @returns {{ action: 'noop' } | { action: 'apply', garaging: GaragingAddress, changed: boolean, note: IntakeWarning } | { action: 'check', check: IntakeWarning }}
 */
export function mergeStandardizedAddress(current, verified, options) {
  const std = verified?.standardized;
  if (!verified || !std?.street || !std.city || !std.state || !std.zip) return { action: 'noop' };

  const hasParseWarning = !!options?.hasParseWarning;
  const formatted = formatAddressLine(std);
  /** @param {string} msg @param {string} [path] @returns {{ action: 'check', check: IntakeWarning }} */
  const asCheck = (msg, path = 'garaging.street') => ({
    action: 'check',
    check: { code: 'address.verify', path, level: 'check', msg },
  });

  if (verified.status === 'missing_unit') {
    return asCheck(
      `USPS says "${formatted}" is missing an apartment or unit number. Confirm with the client.`,
    );
  }
  if (verified.status === 'unconfirmed_unit') {
    return asCheck(
      `USPS could not confirm the apartment or unit on "${formatted}". Check the unit number.`,
    );
  }
  if (verified.status === 'undeliverable') {
    return asCheck(
      `USPS marked the garaging address undeliverable ("${formatted}"). Confirm the street, city and ZIP.`,
    );
  }
  if (verified.status !== 'confirmed') {
    return asCheck(
      `USPS could only partially verify the address ("${formatted}"). Confirm before quoting.`,
    );
  }

  const confirmAddress = () =>
    asCheck(`USPS suggests "${formatted}" instead of the intake address. Confirm before quoting.`);
  if (verified.changed?.houseNumber || verified.changed?.streetName) {
    return confirmAddress();
  }

  const cur = current ?? { street: null, unit: null, city: null, state: null, zip: null };
  const curZip = zip5({ garaging: cur }) ?? cur.zip ?? null;
  if (
    !String(cur.street ?? '').trim() ||
    !String(cur.city ?? '').trim() ||
    !String(curZip ?? '').trim()
  ) {
    return confirmAddress();
  }

  const curHouse = houseNumberOf(cur.street);
  const stdHouse = houseNumberOf(std.street);
  if (curHouse && stdHouse && curHouse !== stdHouse) {
    return confirmAddress();
  }

  const { street: curStreetPart, unit } = streetParts({ garaging: cur });
  const stdStreetPart = streetParts({ garaging: std }).street;
  const curWords = coreStreetWords(curStreetPart);
  const stdWords = coreStreetWords(stdStreetPart);
  const wordsMatch = (/** @type {string[]} */ a, /** @type {string[]} */ b) =>
    a.length === b.length && a.every((w, i) => w === b[i]);
  const coreEqual =
    curWords.length && stdWords.length
      ? wordsMatch(curWords, stdWords)
      : wordsMatch(rawWords(curStreetPart), rawWords(stdStreetPart));
  if (!coreEqual) {
    const combinedCur = [...curWords, ...coreWords(cur.city)];
    const combinedStd = [...stdWords, ...coreWords(std.city)];
    const splitRelocation =
      hasParseWarning &&
      curWords.length > 0 &&
      stdWords.length > 0 &&
      wordsMatch(combinedCur, combinedStd);
    if (!splitRelocation) {
      return confirmAddress();
    }
  }

  const preservedUnit = unit || null;
  if (preservedUnit && std.unit && !unitsMatch(preservedUnit, std.unit)) {
    return asCheck(
      `USPS suggests unit "${std.unit}" instead of "${preservedUnit}". Confirm before quoting.`,
      'garaging.unit',
    );
  }
  const nextZip = zip5({ garaging: std }) ?? std.zip ?? null;
  /** @type {GaragingAddress} */
  const next = {
    street: std.street,
    unit: std.unit ?? preservedUnit,
    city: std.city,
    state: std.state.toUpperCase(),
    zip: nextZip,
  };
  const normalized = (/** @type {string | null | undefined} */ value) =>
    String(value ?? '')
      .trim()
      .toLowerCase();
  const unchanged =
    normalized(cur.street) === normalized(next.street) &&
    normalized(cur.unit) === normalized(next.unit) &&
    normalized(cur.city) === normalized(next.city) &&
    normalized(cur.state) === normalized(next.state) &&
    normalized(curZip) === normalized(next.zip);

  if (unchanged && !hasParseWarning) return { action: 'noop' };
  return {
    action: 'apply',
    garaging: next,
    changed: !unchanged,
    note: {
      code: 'address.standardized',
      path: 'garaging.street',
      level: 'info',
      msg: 'Address standardized against USPS.',
    },
  };
}
