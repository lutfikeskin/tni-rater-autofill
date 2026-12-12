// @ts-check
import { quote, notesLine } from './questions.js';

/** @import { CarrierRule } from '../../../types.js' */

// Customizations (GEICO's tooltip: parts and equipment attached to the vehicle) are the intake's
// attached equipment value, one answer for all the vehicles. $0 is No for every vehicle; a value is
// Yes, and the amount itself, only with one vehicle (or trailer): with several, which one carries it
// isn't on the intake. None (blank, or one the intake reader couldn't read) is TNI's standard No
// (2026-10-21, as Progressive's and AmWINS' no-equipment standards).
// None on the intake, when a line of its notes mentions customizations or attached equipment, is
// the agent's, the line quoted, for the Yes/No and the value alike (W43-30). Ordinary freight
// wording ("hauls construction equipment") isn't one.
const severalVehicles = (r) => (r.vehicles?.length ?? 0) > 1;
export const noEquipValue = (r) => r.operations?.equipVehicle == null;
const CUSTOMIZED =
  /\bcustomi[sz]\w*|\bcustom[\s-]+(?:built|made|parts?|equipment|work|body|bed)\b|\bmodifications?\s+(?:to|on)\s+(?:the\s+|its\s+|their\s+)?(?:truck|vehicle|van|trailer|unit)s?\b|\bmodified\s+(?:truck|vehicle|van|trailer|body|bed)s?\b|\baftermarket\b|\bupfit\w*|\b(?:attached|installed|mounted|added)\s+equipment\b|\bequipment\s+(?:attached|installed|mounted|added)\b|\bpermanently\s+attached\b/i;
const customizedNote = notesLine(CUSTOMIZED);
export const customization = (r) =>
  r.operations?.equipVehicle === 0
    ? false
    : noEquipValue(r)
      ? customizedNote(r)
        ? null
        : false
      : r.operations?.equipVehicle > 0 && !severalVehicles(r)
        ? true
        : null;
export const customizationNote = (r) =>
  r.operations?.equipVehicle > 0 && severalVehicles(r)
    ? `The intake gives one attached equipment value ($${r.operations.equipVehicle.toLocaleString('en-US')}) for ${r.vehicles.length} vehicles: answer whether this vehicle has customizations yourself.`
    : noEquipValue(r) && customizedNote(r)
      ? `The intake has no attached equipment value, and its notes say ${quote(customizedNote(r), 80)}: answer whether this vehicle has customizations yourself.`
      : null;
// The customization value, wherever GEICO asks it (the vehicle and trailer forms, each vehicle on
// Quote & Coverages): the intake's equipment value. None on the intake is TNI's 0 (W43-30, TNI,
// 2026-10-21: "always 0 unless something different is mentioned in the notes"), unless a notes line
// mentions customizations (above).
export const valueSource = (none) => (r) =>
  !none(r) ? 'derived' : customizedNote(r) ? 'fact' : 'standard';

/** @param {'vehicles' | 'trailers'} list */
function equipmentAmount(r, amount, list) {
  if (amount === 0) return 0;
  if (amount == null) return customizedNote(r) ? null : 0;
  return amount > 0 && r[list]?.length === 1 ? amount : null;
}

function equipmentNote(r, amount, count, unit, equipment) {
  if (amount > 0 && count > 1) {
    const value = amount.toLocaleString('en-US');
    return `The intake gives one ${equipment} equipment value ($${value}) for ${count} ${unit}s: enter this ${unit}'s yourself.`;
  }
  if (amount != null) return null;
  const note = customizedNote(r);
  return note
    ? `The intake has no ${equipment} equipment value, and its notes say ${quote(note, 80)}: enter it yourself.`
    : null;
}

export const customizationValue = (r) => equipmentAmount(r, r.operations?.equipVehicle, 'vehicles');
export const customizationValueNote = (r) =>
  equipmentNote(r, r.operations?.equipVehicle, r.vehicles?.length, 'vehicle', 'attached');
export const noTrailerValue = (r) => r.trailerInfo?.equipTrailer == null;
export const trailerCustomizationValue = (r) =>
  equipmentAmount(r, r.trailerInfo?.equipTrailer, 'trailers');
export const trailerCustomizationNote = (r) =>
  equipmentNote(r, r.trailerInfo?.equipTrailer, r.trailers?.length, 'trailer', 'trailer');

// Comprehensive and collision: TNI's standard (2026-10-21) is to add them, each with a $1,000
// deductible, on every vehicle and trailer, unless the intake's notes say the client doesn't want
// physical damage ("no comp/coll", "no physical damage", "liability only"): then they are the
// agent's, with the line quoted.
const NO_PHYSICAL_DAMAGE =
  /\bno\s+(?:comp(?:rehensive)?|coll(?:ision)?|phys(?:ical)?\s*dam(?:age)?|pd)\b|\bliability\s+only\b|\bwithout\s+(?:comp(?:rehensive)?|coll(?:ision)?|phys(?:ical)?\s*dam(?:age)?)\b|\b(?:doesn'?t|does not|don'?t|do not)\s+(?:want|need)\s+(?:comp(?:rehensive)?|coll(?:ision)?|phys(?:ical)?\s*dam(?:age)?)\b/i;
const noPhysicalDamage = notesLine(NO_PHYSICAL_DAMAGE);
export const physicalDamageNote = (what) => (r) =>
  noPhysicalDamage(r)
    ? `The intake's notes say ${quote(noPhysicalDamage(r), 80)}: answer ${what} yourself.`
    : null;
export const physicalDamageSource = (r) => (noPhysicalDamage(r) ? 'fact' : 'standard');
// TNI's standard coverages (src/standards.js), as GEICO's options write them. The rules' `std`
// (CarrierRule `std`) write any amount the same way; test/std-metadata.test.mjs holds them to the rules.
