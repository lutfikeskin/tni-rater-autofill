// @ts-check
// Splits a one-line US address, as an intake box holds it ("123 Main St, Knoxville, TN 37901").
// Shared by every product (src/shared/parse.js says what that means).

import { STATES } from '../states.js';
import { clean } from './parse.js';

// Street types that also start place names ("Glen Allen", "Bend", "Point Pleasant"): one only ends the
// street when no stronger type follows it.
const PLACE_SUFFIX = new Set([
  'ridge',
  'rdg',
  'point',
  'pt',
  'crossing',
  'bend',
  'pass',
  'path',
  'walk',
  'crescent',
  'cres',
  'hollow',
  'holw',
  'landing',
  'lndg',
  'trace',
  'trce',
  'hill',
  'hills',
  'glen',
  'park',
]);
// Parsing accepts additional road types. A street match drops only the
// common suffixes below, so a word such as "Pike" can still identify it.
const COMMON_SUFFIXES = [
  'st',
  'street',
  'ave',
  'avenue',
  'rd',
  'road',
  'blvd',
  'boulevard',
  'dr',
  'drive',
  'ln',
  'lane',
  'way',
  'ct',
  'court',
  'hwy',
  'highway',
  'pkwy',
  'parkway',
  'pl',
  'place',
  'ter',
  'terrace',
  'cir',
  'circle',
];
const CORE_STREET_SUFFIX = new Set([
  ...COMMON_SUFFIXES,
  'av',
  'ci',
  'trl',
  'trail',
  'loop',
  'sq',
  'pike',
  'tpke',
  'cv',
  'cove',
  'xing',
  'plz',
  'aly',
  'row',
  'run',
  'ext',
  'route',
  'rte',
  'rt',
]);
const STREET_SUFFIX = new Set([...CORE_STREET_SUFFIX, ...PLACE_SUFFIX]);
const DIRECTIONAL = new Set([
  'n',
  's',
  'e',
  'w',
  'ne',
  'nw',
  'se',
  'sw',
  'north',
  'south',
  'east',
  'west',
]);
const MATCH_SKIP_WORDS = new Set([...DIRECTIONAL, ...COMMON_SUFFIXES]);
const UNIT_WORD = /^(apt|apartment|unit|ste|suite|lot|bldg|building|rm|room|trlr|#)\.?$/i;
// The states written out ("North Carolina"), longest first, as one alternation, built on first use.
let stateNames = null;
const statesWrittenOut = () => {
  if (!stateNames) {
    const names = Object.entries(STATES).map(([code, name]) => [name.toLowerCase(), code]);
    stateNames = {
      names,
      re: names
        .map(([name]) => name)
        .sort((a, b) => b.length - a.length)
        .map((name) => name.replace(/\s+/g, '\\s+'))
        .join('|'),
    };
  }
  return stateNames;
};
const ZIP = String.raw`(\d{5})(?:-?(\d{4}))?(?![0-9])`;
const zipOf = (five, four) => (four ? `${five}-${four}` : five);

// Where the state and ZIP sit at the end of an address, tried in turn (W45-03): `rest` is what comes
// before them, `sure` false for the shapes the agent should confirm, `junk` true when letters after
// the ZIP were dropped (a county). A city run together with its state ("HENRICOVA 23228") is
// `joined`: nothing is taken from it (TNI, 2026-11-03: the agent's to fix).
function stateAndZip(body) {
  const code = (c) => (STATES[c.toUpperCase()] ? c.toUpperCase() : null);
  // "… KY 41011", "… KY, 41011", "… KY41011", and letters after the ZIP.
  let m = body.match(
    new RegExp(String.raw`^(.*?)[,\s]+([A-Za-z]{2})\.?[,\s]*${ZIP}(\s*[A-Za-z].*)?$`),
  );
  if (m && code(m[2]))
    return { rest: m[1], state: code(m[2]), zip: zipOf(m[3], m[4]), sure: true, junk: !!m[5] };
  // "… 41011 KY": the ZIP first.
  m = body.match(new RegExp(String.raw`^(.*?)[,\s]+${ZIP}[,\s]+([A-Za-z]{2})\.?$`));
  if (m && code(m[4]))
    return { rest: m[1], state: code(m[4]), zip: zipOf(m[2], m[3]), sure: false, junk: false };
  // "… Kentucky 41011", "… North Carolina", with or without the ZIP.
  const { names, re } = statesWrittenOut();
  m = body.match(
    new RegExp(String.raw`^(.*?)[,\s]+(${re})\.?(?:[,\s]*${ZIP}(\s*[A-Za-z].*)?)?$`, 'i'),
  );
  if (m && m[1]) {
    const name = m[2].toLowerCase().replace(/\s+/g, ' ');
    return {
      rest: m[1],
      state: names.find(([n]) => n === name)[1],
      zip: m[3] ? zipOf(m[3], m[4]) : null,
      sure: false,
      junk: !!m[5],
    };
  }
  // "… Covington, KY": no ZIP. NE is a street's direction more often than Nebraska ("12 Elm St NE",
  // "12 Elm St, NE"); only a comma-separated street, city and NE ("…, Omaha, NE") is the state.
  m = body.match(/^(.*?)([,\s]+)([A-Za-z]{2})\.?$/);
  const nebraska = (m2) => {
    // "12 Elm St, Apt 4, NE": a unit isn't a city.
    const parts = m2[1]
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p && !UNIT_WORD.test(p.split(/\s+/)[0]) && !p.startsWith('#'));
    // "4500, Oak Ridge Rd, NE": a house number written apart is still the street, not a city.
    if (/^\d+[A-Za-z]?$/.test(parts[0] ?? '')) parts.shift();
    return m2[2].includes(',') && parts.length > 1;
  };
  if (m && code(m[3]) && (m[3].toUpperCase() !== 'NE' || nebraska(m)))
    return { rest: m[1], state: code(m[3]), zip: null, sure: false, junk: false };
  // "… HENRICOVA 23228": no state of its own, but the word before the ZIP ends in a state's code.
  m = body.match(new RegExp(String.raw`^.*?[,\s]+[A-Za-z]{3,}([A-Za-z]{2})\.?[,\s]*${ZIP}`));
  if (m && code(m[1])) return { joined: true };
  return null;
}

// Splits a one-line US address. `confident` is false when there were no commas and where the
// street ends is a guess (a place word, or a city that holds a street type, a direction or a
// digit; TNI, 2026-11-19), when trailing ZIP junk was dropped, or when the state was written out,
// came after the ZIP or had no ZIP (W45-03). A directional glued to
// the city ("SWCARTERSVILLE") stays in the city for the agent to confirm: without a list of cities
// it can't be told from NEWARK or SEATTLE (TNI, 2026-10-27). A city run together with its state
// ("HENRICOVA") is `joined`, and nothing is split: the agent's (TNI, 2026-11-03).
export function parseAddress(raw) {
  const s = clean(raw);
  if (s == null) return null;
  const out = { street: s, unit: null, city: null, state: null, zip: null, confident: false };
  // What follows the ZIP: a comma or period ("…, MN 55447,"), the country ("…, MN 55447, USA"), or
  // leftover text the form glued on (a county: "… 30120-5877BARTOW"; TNI, 2026-10-27).
  const body = s.replace(
    /[\s,.;]+(?:(?:USA|U\.S\.A\.?|US|U\.S\.?|United States(?: of America)?)[\s,.;]*)?$/i,
    '',
  );
  const end = stateAndZip(body);
  if (!end) return out;
  if (end.joined) return { ...out, joined: true };
  out.state = end.state;
  out.zip = end.zip;
  const repaired = end.junk || !end.sure;
  const rest = end.rest.replace(/,\s*$/, '');
  let streetPart = rest;
  if (rest.includes(',')) {
    const parts = rest
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    // "4500, Oak Ridge Rd, …": a house number written apart from its street.
    if (parts.length > 2 && /^\d+[A-Za-z]?$/.test(parts[0]))
      parts.splice(0, 2, `${parts[0]} ${parts[1]}`);
    out.city = parts.pop() ?? null;
    streetPart = parts.join(', ');
    out.confident = parts.length > 0;
  } else {
    const t = rest.split(/\s+/);
    const word = (i) =>
      String(t[i] ?? '')
        .toLowerCase()
        .replace(/\.$/, '');
    const suffix = (i) => STREET_SUFFIX.has(word(i));
    const place = (i) => PLACE_SUFFIX.has(word(i));
    const saint = (i) => /^ste?\.?$/i.test(t[i] ?? '');
    let cut = -1;
    let byPlace = false;
    for (let i = 1; i < t.length - 1; i++) {
      if (UNIT_WORD.test(t[i])) {
        cut = i + 1;
        byPlace = false;
        break;
      }
      if (/^#\w+/.test(t[i])) {
        cut = i;
        byPlace = false;
        break;
      }
      // The street's type, unless another follows it ("Court St", "Oak Ridge Rd"); "Main St St
      // Louis" ends at the first St, and "Main St Glen Allen" at St, as a place word can't outrank it.
      const outranked = suffix(i + 1) && (place(i) || !place(i + 1)) && !(saint(i) && saint(i + 1));
      if (cut < 0 && suffix(i) && !outranked) {
        let end = i;
        // A numbered route or county road: "Hwy 60", "County Rd 12".
        if (/^\d+[A-Za-z]?$/.test(t[end + 1] ?? '')) end++;
        cut = DIRECTIONAL.has(t[end + 1]?.toLowerCase()) ? end + 1 : end;
        // A word direction after the street type may start the city ("St North Little Rock").
        byPlace = place(i) || (cut > end && t[cut].length > 2);
      }
    }
    if (cut >= 0 && cut < t.length - 1) {
      streetPart = t.slice(0, cut + 1).join(' ');
      const city = t.slice(cut + 1);
      out.city = city.join(' ');
      // As sure as a split with commas (TNI, 2026-11-19, audit of that day: the agent confirmed
      // 136 guessed splits and changed 5 cities): the street ends at a street type (or a unit),
      // not a place word ("Oak Ridge Henrico"), and the city is up to three words with no street
      // type, place word, direction or digit in it. "Main St Glen Allen" or "Elm St Bend" could
      // end the street at either word, and "SWCARTERSVILLE" may hold a direction glued on: those
      // stay the agent's to confirm. A city starting with St or Ste ("St Louis") is a saint.
      const sure =
        city.length <= 3 &&
        !/^(ne|nw|se|sw)/i.test(city[0]) &&
        city.every(
          (w, k) =>
            !/\d/.test(w) &&
            !DIRECTIONAL.has(word(cut + 1 + k)) &&
            (!suffix(cut + 1 + k) || (k === 0 && city.length > 1 && saint(cut + 1))),
        );
      out.confident = !byPlace && sure;
    }
  }
  const u = streetPart.match(
    /^(.*?)[,\s]+((?:apt|apartment|unit|ste|suite|lot|bldg|building|rm|room|trlr)\.?\s*#?\s*[\w-]+|#\s*[\w-]+)$/i,
  );
  if (u) {
    out.street = u[1];
    out.unit = u[2];
  } else out.street = streetPart;
  // "12 Main St, Apt 5 Orlando, FL": the unit written after the comma, in front of the city.
  // Its number needs a digit, so a city like "Ste Genevieve" stays whole.
  const lead =
    !out.unit &&
    out.city?.match(
      /^((?:apt|apartment|unit|ste|suite|lot|bldg|building|rm|room|trlr)\.?\s*#?\s*[\w-]*\d[\w-]*|#\s*[\w-]+)\s+(\S.*)$/i,
    );
  if (lead) {
    out.unit = lead[1];
    out.city = lead[2];
  }
  // "Ci" isn't a street suffix; clients mean "Cir" (and USDOT records say CIR).
  out.street = out.street.replace(/\bCi\.?$/i, 'Cir');
  if (repaired) out.confident = false;
  return out;
}

/**
 * The garaging address box, split, with what the agent should check about the split: the same for
 * every product's intake. `checks`: [code, record path, message] (the intake's check items).
 * @param {unknown} box  the box as the form holds it
 * @returns {{ garaging: GaragingAddress, checks: [string, string, string][] }}
 */
export function readGaraging(box) {
  /** @type {[string, string, string][]} */
  const checks = [];
  const check = (code, path, msg) => checks.push([code, path, msg]);
  const said = clean(box);
  const addr = parseAddress(box);
  if (!addr) {
    check('address.missing', 'garaging.street', 'No garaging address on the form.');
    return { garaging: { street: null, unit: null, city: null, state: null, zip: null }, checks };
  }
  const { confident, joined, ...parts } = addr;
  // A city run together with its state ("HENRICOVA 23228"): nothing split, the agent's (TNI, 2026-11-03).
  if (joined)
    check(
      'address.city-state-joined',
      'garaging.city',
      `The city and state look run together in "${said}". Fill in street, city, state and ZIP.`,
    );
  else if (!addr.state)
    check(
      'address.unparsed',
      'garaging.street',
      `Couldn't split "${said}". Fill in street, city, state and ZIP.`,
    );
  else {
    const asSplit = `street "${[addr.street, addr.unit].filter(Boolean).join(' ')}", city "${addr.city}", state ${addr.state}`;
    if (!addr.city)
      check('address.no-city', 'garaging.city', `Couldn't find the city in "${said}".`);
    if (!addr.zip)
      check(
        'address.no-zip',
        'garaging.zip',
        `No ZIP in "${said}"${addr.city ? `, split as ${asSplit}` : ''}. Fill in the ZIP${addr.city ? ' and confirm the rest' : ''}.`,
      );
    else if (addr.city && !confident) {
      check(
        'address.no-commas',
        'garaging.city',
        String(said).includes(',')
          ? `Split "${said}" as ${asSplit}. Confirm.`
          : `Split an address with no commas: street "${[addr.street, addr.unit].filter(Boolean).join(' ')}", city "${addr.city}". Confirm.`,
      );
    }
  }
  return { garaging: parts, checks };
}

/** @import { ClientRecord, GaragingAddress, IntakeWarning, StandardizedAddressResult } from '../../types.js' */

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
