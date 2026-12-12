// @ts-check
import { streetParts, unitParts, zip5, zipNote } from '../../shared/address.js';
import { quote } from './questions.js';

/** @import { CarrierRule } from '../../../types.js' */

// The intake's phone, in GEICO's phone boxes (owner and business, and the owner's mobile phone on
// Add Driver: W43-29, PA live run, 2026-10-21); a number that isn't a 10-digit US number stays the
// agent's (phoneNote, answers/contact.js).

// The business street: the intake's address typed whole (street, city, state and ZIP; the unit has
// boxes of its own), and GEICO's suggestion for it picked: one with the intake's house number and
// ZIP (pagekit address-suggest; FL live run 3, 2026-10-21: the street was the agent's while GEICO's
// list had never been seen open). No such suggestion: the street alone is left in the box, for the
// agent to pick from GEICO's list. A street GEICO already shows (from the USDOT record) is kept
// when it has the intake's house number, and flagged as differing when not (`checkNumber`).
export const streetNote = (r) =>
  r.garaging?.street ? null : 'The intake has no street: enter the business address yourself.';
// What GEICO's USDOT record must show to be the client's business (W43-24): the intake's house
// number, every word of its street's name (each word up to a unit, such as Apt or Suite, that isn't a
// direction or a street type: "Avenue of the Americas" is of, the and Americas, never "of" alone)
// and ZIP (shared streetMatchTokens in src/shared/address.js). None without all three.
export const RECORD_NOTE =
  "Check GEICO's USDOT record against the client's business, then answer it yourself.";

// The unit ("Apt 5", "Suite 200", "#12", "Lot 7", "Trlr 3", "Apt A"), as GEICO's Unit Number and Unit
// Type (parsed by shared streetParts / unitParts). A unit without a number, or without a word naming
// one of GEICO's kinds ("#12", "Hngr 3"), is the agent's for what it lacks; no unit on the intake
// leaves both boxes as they are.
const unitText = (r) => streetParts(r).unit;
export const noUnit = (r) => !unitText(r);
export const unitNumberNote = (r) =>
  unitText(r) && !unitParts(r).number
    ? `The intake's unit ${quote(unitText(r))} has no number for GEICO's Unit Number box: enter it yourself.`
    : null;
export const unitTypeNote = (r) => {
  const { word, type } = unitParts(r);
  if (!unitText(r) || type) return null;
  return word
    ? `The intake's unit ${quote(unitText(r))}: GEICO's Unit Type has no ${quote(word)}. Pick its kind yourself.`
    : `The intake's unit ${quote(unitText(r))} doesn't say which kind it is (apartment, suite, lot…): pick it yourself.`;
};
// Where the unit is parked: GEICO puts the business address there. Its street is left as GEICO
// has it (the box offers GEICO's own suggestions, never recorded open) and is the agent's only
// when empty; the ZIP and city are the intake's garaging ones, a different ZIP on the page kept
// and flagged.
/** @returns {CarrierRule[]} */
export const parking = (unit) => [
  {
    concept: `${unit}.garaging`,
    field: 'GiveStreet',
    q: `GiveStreet.${unit}`,
    ask: `Where does the customer usually park their ${unit} when not in use?`,
    name: `Where the ${unit} is parked: street (as GEICO has it)`,
    ignore: true,
    emptyNote: (r) =>
      `GEICO left where the ${unit} is parked empty: enter it yourself${r.garaging?.street ? ` (the intake's garaging street is ${quote(r.garaging.street)})` : ''}.`,
  },
  {
    concept: `${unit}.garaging`,
    field: 'GiveZip',
    ask: '5-Digit ZIP Code',
    path: 'garaging.zip',
    name: `Where the ${unit} is parked: ZIP`,
    source: 'derived',
    value: zip5,
    note: zipNote,
  },
  // A city GEICO doesn't list for the ZIP: GEICO's kept, with a check (W43-35, as on Business & Owner Info).
  {
    concept: `${unit}.garaging`,
    field: 'GiveCity',
    ask: 'City',
    path: 'garaging.city',
    name: `Where the ${unit} is parked: city`,
    kind: 'choice',
    keepUnlisted: true,
  },
  // W49-18: when City is OTHER and GEICO reveals "If other, please enter the city name", fill it from the intake.
  {
    concept: `${unit}.garaging`,
    field: 'GiveOtherCity',
    ask: 'If other, please enter the city name',
    path: 'garaging.city',
    name: `Where the ${unit} is parked: city (other)`,
  },
];
