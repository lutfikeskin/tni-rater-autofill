// @ts-check

// Words that name a non-trucking liability (NTL) customer in the claims box, and the line the
// intake's review item quotes (the first that has them).
export const NTL_WORDS = /\b(ntl|non[\s-]*tr[ua]ck(ing)?|bob[\s-]*tail(ing)?)\b/i;
// The intake's free text: the claims box and, on the form since 2026-10, the Additional Notes box.
// Clients answer other questions and ask for coverage in either, so notes are read from both.
export const intakeNotes = (record) =>
  [record?.claims?.text, record?.notes?.text].filter(Boolean).join('\n') || null;

// The form's auto liability answer Non-Trucking (Select / Yes / No / Non-Trucking): the client asks
// for non-trucking liability (the maintainer, 2026-10-26). Also as written on older forms.
export const nonTruckingAnswer = (v) => /^\s*non[\s-]*trucking\s*$/i.test(String(v ?? ''));

export const ntlMention = (text) =>
  String(text ?? '')
    .split('\n')
    .find((line) => NTL_WORDS.test(line))
    ?.trim() || null;
export const NTL_RATES =
  'On Progressive, with cargo or general liability too, the rest of Rates is yours.';
export const ntlCheckMessage = (line) =>
  `Notes mention non-trucking liability (NTL): "${line}". If the client wants it, set it to Yes. ${NTL_RATES}`;
// The intake's info item when the form's auto liability is Non-Trucking (coverage.ntl-form).
export const NTL_FORM_MESSAGE = `Auto liability is Non-Trucking, so Non-trucking liability is set to Yes. ${NTL_RATES}`;
// NTL and cargo both asked for (the maintainer, 2026-10-26): an NTL client is leased on to a motor
// carrier, which covers the cargo, so the agent confirms it with the client. Every carrier.
export const ntlWithCargo = (record) =>
  record?.coverage?.ntl === true && record?.coverage?.cargo === true;
export const NTL_CARGO_MESSAGE =
  'NTL and cargo both asked for. The motor carrier usually covers cargo: confirm with the client, or set Cargo to No.';
// NTL mentioned in the claims box or the notes (or flagged by Luna, claims.aiNtl) and not answered
// yet, Yes or No: a mention is not a request, the agent decides on the Intake step. Every carrier.
export const ntlUndecided = (record) =>
  record?.coverage?.ntl == null &&
  (!!ntlMention(intakeNotes(record)) || record?.claims?.aiNtl === true);
// NTL and primary auto liability (auto liability Yes) both asked for.
export const ntlWithPrimary = (record) =>
  record?.coverage?.ntl === true &&
  /^\s*yes\s*$/i.test(String(record?.coverage?.autoLiability ?? ''));
// An NTL quote, as TNI's USDOT and filings answers read it (TNI, 2026-10-26, W44-28: "US DOT is not
// added and filings not added if its NTL, in every case"): NTL asked for, with or without cargo or
// general liability, and without primary auto liability (below). Every carrier.
export const ntlNoDotFilings = (record) =>
  record?.coverage?.ntl === true && !ntlWithPrimary(record);
// (TNI, 2026-10-26: answer to PR question) NTL with primary auto liability too is an intake check
// naming the conflict (`coverage.ntl-primary`), and on every carrier its USDOT and filings questions
// are the agent's: no answer, with the note below.
export const NTL_PRIMARY_MESSAGE =
  'Both non-trucking liability (NTL) and primary auto liability asked for. Confirm which one; until then USDOT and filings questions are yours.';
// (TNI, 2026-10-26: answers to PR questions) Why the carriers' USDOT and filings questions are left
// to the agent, or null: NTL with primary auto liability (the agent's), or NTL mentioned and not
// answered yet (they wait for the answer; once it is Yes or No, the next fill answers them).
export const ntlDotFilingsHold = (record) =>
  ntlWithPrimary(record)
    ? 'Non-trucking liability (NTL) and primary auto liability are both asked for, and TNI adds no USDOT number and no filings on an NTL quote alone: answer this yourself.'
    : ntlUndecided(record)
      ? 'The claims box or notes mention non-trucking liability (NTL), not answered yet: set it to Yes or No on the Intake step first, then fill this page again (TNI adds no USDOT number and no filings on an NTL quote).'
      : null;
// A carrier's USDOT or filings rule while `ntlDotFilingsHold` holds it: its source is `fact` (the
// agent's, nothing filled) and its note says why; otherwise the rule's own source and note. Shared by
// every carrier, so the hold reads the same everywhere (audit 2026-11-07, CARR-02).
export const ntlHeld = (source) => (r, a) =>
  ntlDotFilingsHold(r) ? 'fact' : typeof source === 'function' ? source(r, a) : source;
export const ntlHoldOr = (note) => (r, a) =>
  ntlDotFilingsHold(r) ?? (typeof note === 'function' ? note(r, a) : (note ?? null));
// The intake's info item when an NTL intake asks for filings or gives a USDOT number (coverage.ntl-filings).
export const ntlFilingsMessage = (record) =>
  `NTL quote: TNI adds no USDOT and no filings. ${
    record?.operations?.filingsRequired === true
      ? `Filings are answered No${record?.applicant?.dot ? ' and the USDOT number is left out' : ''}.`
      : 'The USDOT number is left out, and "has a USDOT number" is answered No.'
  }`;
