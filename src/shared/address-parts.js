// @ts-check
// Carrier-ready ZIP, unit and street values from an intake record.
import { MATCH_SKIP_WORDS } from './address-words.js';
/** @import { ClientRecord, GaragingAddress } from '../../types.js' */

/**
 * @typedef {ClientRecord | { garaging?: Partial<GaragingAddress> } | null | undefined} AddressRecord
 */

const zipText = (/** @type {AddressRecord} */ r) => String(r?.garaging?.zip ?? '').trim();
const fiveDigits = (/** @type {string} */ zip) => zip.match(/^(\d{5})(?:-?\d{4})?$/)?.[1] ?? null;

/**
 * 5-digit US ZIP from `garaging.zip` (cuts ZIP+4 `12345-6789` to `12345`, null otherwise).
 * @param {AddressRecord} r
 * @returns {string | null}
 */
export function zip5(r) {
  return fiveDigits(zipText(r));
}

/**
 * ZIP value for 5-digit carrier inputs: normalized 5-digit ZIP when parseable, else trimmed raw
 * ZIP (so carrier/plan validation can flag malformed ZIPs rather than treating them as blank).
 * @param {AddressRecord} r
 * @returns {string | null}
 */
export function zipValue(r) {
  const raw = zipText(r);
  return fiveDigits(raw) ?? (raw || null);
}

/**
 * Agent note when the intake has a ZIP that isn't a 5-digit US ZIP (or ZIP+4).
 * @param {AddressRecord} r
 * @returns {string | null}
 */
export function zipNote(r) {
  const raw = zipText(r);
  return raw && !fiveDigits(raw)
    ? `The intake's ZIP "${raw.slice(0, 60)}" isn't a 5-digit ZIP: enter it yourself.`
    : null;
}

const UNIT_TYPES = /** @type {Record<string, string>} */ ({
  apt: 'Apartment',
  apartment: 'Apartment',
  unit: 'Unit',
  ste: 'Suite',
  suite: 'Suite',
  lot: 'Lot',
  bldg: 'Building',
  building: 'Building',
  rm: 'Room',
  room: 'Room',
  trlr: 'Trailer',
});
const UNIT_NUMBER = String.raw`(?:[\w-]*\d[\w-]*|[a-z])`;
const UNIT_TEXT = new RegExp(
  String.raw`^(?:([a-z]+)(?:\.?\s*#\s*|\.\s*|\s+|(?=\d))|#\s*)?(${UNIT_NUMBER})$`,
  'i',
);
// A street still ending in its unit, when the intake's address split didn't take it off ("1 Main St
// Apt A", W43-36): the unit goes to the carrier's unit box, and the street is typed without it, so
// address autocomplete still matches. Only these kinds, after a house number and a street: a street
// named like a unit ("1 Unit Rd", "100 Avenue A") stays whole. The intake's own unit wins.
const STREET_UNIT = new RegExp(
  String.raw`^(\d\S*\s+.*?\S)[,\s]+((?:apt|apartment|unit|ste|suite)\.?\s*#?\s*${UNIT_NUMBER}|#\s*${UNIT_NUMBER})$`,
  'i',
);

/**
 * Splits a trailing unit off `garaging.street` when `garaging.unit` is blank.
 * @param {AddressRecord} r
 * @returns {{ street: string | null, unit: string }}
 */
export function streetParts(r) {
  const street = String(r?.garaging?.street ?? '').trim();
  const unit = String(r?.garaging?.unit ?? '').trim();
  const m = !unit && street.match(STREET_UNIT);
  return m ? { street: m[1], unit: m[2] } : { street: street || null, unit };
}

/**
 * Parses a unit string ("Apt 204", "Unit 12", "Suite 100", "#12", "Apt A") into its prefix word,
 * canonical type ("Apartment", "Unit", "Suite", ...), and bare unit number ("204", "12", "100", "A").
 * @param {AddressRecord} r
 * @returns {{ word: string | null, type: string | null, number: string | null }}
 */
export function unitParts(r) {
  const m = streetParts(r).unit.match(UNIT_TEXT);
  if (!m) return { word: null, type: null, number: null };
  const word = m[1] ?? null;
  const type = word ? (UNIT_TYPES[word.toLowerCase()] ?? null) : null;
  return { word, type, number: m[2] };
}

/**
 * Street with unit combined ("100 Example St Apt 204") for carriers with a single street box.
 * @param {AddressRecord} r
 * @returns {string | null}
 */
export function streetWithUnit(r) {
  const { street, unit } = streetParts(r);
  return [street, unit].filter(Boolean).join(' ') || null;
}

/**
 * One-line address formatted for carrier autocomplete (`street, city, ST ZIP`).
 * Set `includeUnit: true` when the carrier's autocomplete expects the unit on line 1.
 * @param {AddressRecord} r
 * @param {{ includeUnit?: boolean }} [options]
 * @returns {string | null}
 */
export function streetLine(r, options) {
  const g = r?.garaging ?? {};
  const first = options?.includeUnit ? streetWithUnit(r) : streetParts(r).street;
  return first
    ? [first, g.city, [g.state, zip5(r) ?? g.zip].filter(Boolean).join(' ')]
        .filter(Boolean)
        .join(', ')
    : null;
}

/**
 * Tokens `[houseNumber, ...coreStreetWords, zip5]` for matching a carrier's USDOT/prefill record
 * against the intake address (strips directional/street-type suffixes and trailing units).
 * @param {AddressRecord} r
 * @returns {string[] | null}
 */
export function streetMatchTokens(r) {
  const street = String(r?.garaging?.street ?? '')
    .trim()
    .split(/\s*(?:#|\b(?:apt|apartment|suite|ste|unit)\b)/i)[0]
    .trim();
  const m = street.match(/^(\d+[a-z]?)\s+(.+)$/i);
  const name = (m?.[2] ?? '').split(/[\s.,]+/).filter((w) => {
    const k = w.toLowerCase();
    return k && !MATCH_SKIP_WORDS.has(k);
  });
  const zip = zip5(r);
  return m && name.length && zip ? [m[1], ...name, zip] : null;
}
