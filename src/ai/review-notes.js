import { ntlMention, intakeNotes } from '../normalize.js';
export const MAX_NOTE_LINES = 20;

// Sentences of the claims box, without bare yes/no answers. Two letters count ("GL", "PD").
/** @param {string | null | undefined} text */
function noteFragments(text) {
  const lines = String(text ?? '')
    .split(/\n|(?<=[.;!?])\s+/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 2 && /\p{L}/u.test(l) && !/^(yes|no|none|n\/a)\.?$/i.test(l));
  return [...new Set(lines)];
}

// More of the claims box than one review reads.
export function claimsTruncated(text) {
  return noteFragments(text).length > MAX_NOTE_LINES;
}

export function noteLines(text) {
  return noteFragments(text).slice(0, MAX_NOTE_LINES);
}

export function noteInput(record, redact) {
  // The claims box and the Additional Notes box (2026-10 form) are read as one text.
  const notes = intakeNotes(record);
  const fragments = noteFragments(notes);
  const truncated = fragments.length > MAX_NOTE_LINES;
  const lines = [...new Set(fragments.slice(0, MAX_NOTE_LINES).map(redact))];
  if (!lines.length) return null;
  const ids = lines.map((_, i) => `l${i}`);
  // NTL and GL (asked for, or had: hasGl) are Luna's own questions (ntl, generalLiability), not
  // form coverage to compare with.
  const { ntl, gl, hasGl, ...formCoverage } = record.coverage ?? {};
  return { notes, ids, lines, ntl, formCoverage, truncated };
}

export function noteEvidence(record, { notes, ntl, truncated }, redact) {
  // The line the intake's own NTL item already quotes, and its sentences as the lines above read
  // them (a later line that happens to read like part of it is not it).
  const mention = ntlMention(notes);
  // The years the carrier rules use: the intake's years in business, else its years under own
  // authority; null is TNI's blank-intake standard (0 years, a new venture). A range in the notes the
  // reader left to the agent (TNI, 2026-10-27: answer to PR question V7) is neither: `yearsRange`;
  // nor is another statement of years in business it didn't take (round-6 answer 4): `yearsUnread`.
  const a = record.applicant ?? {};
  const yearsRange = a.yearsInBusiness == null && a.yearsInBusinessRange === true;
  const yearsUnread = a.yearsInBusiness == null && a.yearsInBusinessUnread === true;
  // Years under own authority the reader kept as written ("6 months", "3-5"): not a number of years
  // to compare, and not blank either; the plan leaves it to the agent (review of #664).
  const yearsText =
    a.yearsInBusiness == null && typeof a.yearsExperience === 'string' ? a.yearsExperience : null;
  const intakeYears =
    yearsRange || yearsUnread || yearsText != null
      ? null
      : (a.yearsInBusiness ?? a.yearsExperience ?? null);
  // Lines only the Additional Notes box has: their items point at that box, not the claims box.
  const inClaims = new Set(noteFragments(record.claims?.text).map(redact));
  const fromNotes = noteFragments(record.notes?.text)
    .map(redact)
    .filter((l) => !inClaims.has(l));
  return {
    fromNotes,
    quoted: mention ? redact(mention).replace(/\s+/g, ' ').trim() : null,
    quotedFragments: mention ? noteFragments(mention).map(redact) : [],
    truncated,
    // When the form or the agent has already said Yes, there is nothing left to ask.
    ntlSet: ntl === true,
    intakeYears,
    yearsRange,
    yearsUnread,
    yearsText,
  };
}

export function finishNoteWarnings(warnings, truncated) {
  // Lines that got an item (one line can get an NTL and a coverage item), for the usage counts.
  const flagged = new Set(warnings.map((w) => w.line)).size;
  for (const w of warnings) delete w.line;
  // Past the first lines nothing was read: the agent reads the rest.
  if (truncated)
    warnings.push({
      code: 'ai.claims-truncated',
      path: 'claims.text',
      level: 'check',
      msg: `The AI assistant read only the first ${MAX_NOTE_LINES} lines of the notes. Check the rest.`,
    });
  return flagged;
}
