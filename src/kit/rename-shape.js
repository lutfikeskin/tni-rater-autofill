// The shape of a control's raw id or name, for a renamed field whose new name the page adapter
// couldn't read (`ref` null: GEICO's 2026-11-12 rename left `now` null in every run, so the log never
// showed what the new name looked like). Digit runs are masked (Id_GiveFirstName_Applicant_84175 is
// "id:Id_GiveFirstName_Applicant_#"), so no id number or uuid digits reach the log, and it is logged
// in a renamed entry's `now`, which a parsed data-model name also fills. The prefix ("id:" or
// "name:") is what tells the two apart: a data-model name never holds a colon, so isRenameShape is
// exact. Used by the fill (cursor.js), the log (usage.js) and the reviews (scripts/lib/signals.mjs).

export const RENAME_SHAPE_MAX = 80;
const PREFIX = /^(id|name):/;

/**
 * Only the structure of a name is kept: a run of letters and digits that has a digit and is long (a
 * VIN, an id, a uuid part) or looks like hex is masked whole, and the digits left become #. A name
 * with an @ or a space is not structural (an email, a person's wording), so it gives no shape.
 * Letters are kept, so the usage log's redactor still removes intake terms from what is left.
 * @param {{ id?: string, name?: string } | null | undefined} el @returns {string | null}
 */
export function renameShape(el) {
  for (const kind of /** @type {const} */ (['id', 'name'])) {
    const raw = typeof el?.[kind] === 'string' ? el[kind].trim() : '';
    if (!raw || /[@\s]/.test(raw)) continue;
    const masked = raw
      .replace(/[A-Za-z0-9]+/g, (t) => (/\d/.test(t) && (t.length >= 8 || (t.length >= 4 && /^[0-9a-f]+$/i.test(t))) ? '#' : t))
      .replace(/\d+/g, '#');
    return `${kind}:${masked}`.slice(0, RENAME_SHAPE_MAX);
  }
  return null;
}

/** @param {unknown} now @returns {boolean} whether a renamed entry's `now` is a masked shape, not a parsed name */
export const isRenameShape = (now) => typeof now === 'string' && PREFIX.test(now);
