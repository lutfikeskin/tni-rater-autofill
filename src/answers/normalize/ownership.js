// @ts-check
import { otherNotes } from '../../util.js';

// Words in the claims notes that answer the ownership question. Only the form's three answers
// are taken as the answer; the others count as mentions, so "on a lease, truck owned" is not
// read as owned.
const OWNERSHIP_WORDS = /\b(owned|leased?|leasing|financed?|financing|loan)\b/gi;
const OWNERSHIP_ANSWERS = { owned: 'Owned', leased: 'Leased', financed: 'Financed' };
const NEGATION = /\b(not|no|never|without|none)\b|n't\b/i;
const TRAILER_WORD = /\btrailers?\b/i;
const ownershipLines = (text) =>
  String(text ?? '')
    .split('\n')
    .filter((line) => new RegExp(OWNERSHIP_WORDS.source, 'i').test(line));

// The claims box's first line saying the client's record is clean ("CLEAN", "Clean record",
// "all clean"): no claims, an explicit No like "No" (TNI, 2026-10-26, W44-32). Only as the line's
// whole answer: "Clean-up company" or "clean except one ticket" don't answer it.
const CLAIMS_CLEAN = /^(?:all\s+)?clean(?:\s+(?:record|mvr|driving\s+record))?\.?$/i;

/**
 * The ownership answer written in the claims notes when the ownership box is blank ("Financed").
 * Only an unambiguous note is taken: exactly one ownership word, which is one of owned / leased
 * / financed, not negated in its sentence ("not leased" is not Leased) and with no trailer
 * mention anywhere ("Trailer.\nFinanced." can describe the trailer; mixed units stay ambiguous). Any
 * other mention is left to the agent with the lines quoted.
 * @returns {{ value: string|null, lines: string } | null}  null when the notes say nothing about ownership
 */
export function ownershipFromNotes(notes) {
  const text = String(notes ?? '');
  const mentions = [...text.matchAll(OWNERSHIP_WORDS)];
  if (!mentions.length) return null;
  const lines = ownershipLines(text).join(' / ');
  const unsettled = { value: null, lines };
  if (mentions.length !== 1) return unsettled;
  const [mention] = mentions;
  const value = OWNERSHIP_ANSWERS[mention[1].toLowerCase()];
  if (!value) return unsettled;
  // The sentence holding the word: from the previous full stop, semicolon or line break to the next.
  const start = Math.max(
    ...[...text.slice(0, mention.index).matchAll(/[.;!?\n]/g)].map((m) => m.index + 1),
    0,
  );
  const end = text.slice(mention.index).search(/[.;!?\n]/);
  const sentence = text.slice(start, end < 0 ? undefined : mention.index + end);
  // A trailer can be the subject of a separate ownership sentence or line. Keep trailer-only
  // and mixed-unit notes unresolved rather than assigning their ownership to the vehicle.
  if (NEGATION.test(sentence) || TRAILER_WORD.test(text)) return unsettled;
  return { value, lines };
}

/** The claims box's first line as the claims question's answer (Yes; No, None, No claim(s) or a
 * clean record: CLAIMS_CLEAN; else unset), and its other lines as notes. */
export function claimsAnswer(text) {
  if (!text) return { hasClaims: null, notes: null };
  const lines = text.split('\n');
  const hasClaims =
    /^(no|none|no claims?)\.?$/i.test(lines[0]) || CLAIMS_CLEAN.test(lines[0])
      ? false
      : /^yes\b/i.test(lines[0])
        ? true
        : null;
  const notes = (hasClaims == null ? lines : lines.slice(1)).filter(Boolean);
  return { hasClaims, notes: notes.length ? notes.join('\n') : null };
}

/** The ownership the claims box's other answers and the Additional Notes box give a blank ownership
 * box, when unambiguous (ownershipFromNotes), and the box it was read from; else the check quoting
 * the lines. Null when the notes say nothing about ownership. */
export function ownershipReading(record) {
  const own = ownershipFromNotes(otherNotes(record));
  if (!own) return null;
  const word = new RegExp(OWNERSHIP_WORDS.source, 'i');
  const fields = own.value
    ? [
        ['claims_details', record.claims?.notes],
        ['additional_notes', record.notes?.text],
      ]
        .filter(([, text]) => word.test(text ?? ''))
        .map(([field]) => field)
    : [];
  return {
    value: own.value,
    fields,
    warnings: own.value
      ? []
      : [
          {
            code: 'ownership.notes',
            path: 'operations.vehicleOwnership',
            level: 'check',
            msg: `Notes mention ownership ("${own.lines}"). Set it yourself.`,
          },
        ],
  };
}
// No ownership, and no other item about it: the check for a blank box.
export const ownershipMissing = (record, warnings) =>
  record.vehicles?.length &&
  !record.operations?.vehicleOwnership &&
  !warnings.some((w) => w.path === 'operations.vehicleOwnership')
    ? [
        {
          code: 'ownership.missing',
          path: 'operations.vehicleOwnership',
          level: 'check',
          msg: 'Not selected.',
        },
      ]
    : [];
