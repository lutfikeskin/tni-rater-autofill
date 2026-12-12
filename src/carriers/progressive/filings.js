// @ts-check
import { ntlNoDotFilings } from '../../normalize.js';
import { filingsIntent } from '../../answers/filings.js';
import { explicitBoolean } from './attestations.js';
import { notNtl } from './readiness.js';

// Filings: Yes when the intake says so. On the Filings page the standard answer is "all vehicles on
// this quote" = Yes; ticking Federal makes Progressive tick MCS-90 itself, so MCS-90 is left as the
// page sets it.
export const filings = (r) => explicitBoolean(r.operations.filingsRequired);
// The Filings page's Federal (a federal liability filing: MCS-90 comes with it) from the intake's
// "which filings", read as every carrier reads them (filingsIntent, src/answers/filings.js; TNI,
// 2026-11-07, the maintainer, audit CARR-01): ticked for a federal liability filing, unticked for
// state filings only. A cargo-only request ("Federal BMC-34"), a box that doesn't say which, or one
// naming only an SR-22 or FR-44 leaves it to the agent (`fact`), with a note. The page shows only
// after filings required Yes, so a blank or No keeps `filings`.
const federalIntent = (r) =>
  filings(r) === true && !ntlNoDotFilings(r) ? filingsIntent(r.operations.filingsWhich) : null;
export const federalFiling = (r) =>
  ntlNoDotFilings(r)
    ? false
    : federalIntent(r)
      ? (federalIntent(r)?.liability ?? null)
      : filings(r);
const filingsQuoted = (r) =>
  `"${String(r.operations.filingsWhich ?? '')
    .trim()
    .slice(0, 40)}"`;
export const federalFilingNote = (r) => {
  const intent = federalIntent(r);
  if (!intent || intent.liability != null) return null;
  if (intent.open === 'cargo-conflict')
    return `The intake's filings (${filingsQuoted(r)}) both ask for a cargo filing and rule one out, so whether "federal" means a liability filing is yours to answer.`;
  if (intent.open === 'cargo')
    return `The intake's filings (${filingsQuoted(r)}) name a cargo filing, which isn't a liability filing: whether the Federal filing (with MCS-90) is needed is yours to answer.`;
  if (intent.open === 'sr-fr-only')
    return `The intake names only ${filingsQuoted(r)}, which isn't a federal filing: answer it yourself.`;
  return String(r.operations.filingsWhich ?? '').trim()
    ? `The intake's filings (${filingsQuoted(r)}) don't say state or federal: answer it yourself.`
    : 'The intake says filings are required but not which: answer it yourself.';
};
// State filings only: Federal is unticked, and the State box is left as the page has it (TNI's
// Filings page standard), so the agent is told to tick it.
export const stateOnlyWarn = (r) =>
  federalIntent(r)?.liability === false && federalIntent(r)?.state
    ? `The intake's filings (${filingsQuoted(r)}) name only a state filing: Federal is left unticked, and Progressive's State box is yours to tick.`
    : null;
// A blank "filings required" with filings named, or an SR-22 needed (a state filing), is the agent's.
const filingsHint = (r) =>
  r.operations.filingsRequired != null
    ? null
    : r.operations.filingsWhich
      ? `names filings ("${String(r.operations.filingsWhich).slice(0, 40)}")`
      : r.operations.needSr22 === true
        ? 'says an SR-22 is needed'
        : null;
export const filingsNote = (r) =>
  ntlNoDotFilings(r)
    ? null
    : r.operations.filingsRequired === true && !r.applicant.dot
      ? 'Filings are requested but the intake has no USDOT number; Progressive may not allow filings without one.'
      : filingsHint(r)
        ? `The intake leaves "filings required" blank but ${filingsHint(r)}: answer it yourself.`
        : null;
// "Are state or federal filings required?" TNI (2026-10-19, after a live run): left blank on an
// intake with no USDOT or MC number, No (standard), also when the intake says one is coming
// within 60 days (TNI, 2026-10-19; the USDOT question then says "Not Yet"). With either number, No
// too, as on every carrier (TNI, 2026-10-26: answer to PR question, replacing the 2026-10-19 rule
// that left it to the agent), except on a quote that is or may be NTL (W44-28's). Filings named or an
// SR-22 needed leave a blank to the agent. (The Filings page's answers keep `filings`: that page
// shows only after a Yes. `filingsBlankNoNumber` keeps the 2026-10-19 rule's name.)
const filingsBlankNoNumber = (r) =>
  r.operations.filingsRequired == null &&
  (notNtl(r) || (!r.applicant.dot && !r.applicant.mc)) &&
  !filingsHint(r);
// An NTL quote (TNI, 2026-10-26, W44-28: "US DOT is not added and filings not added if its NTL, in
// every case"): No, whatever the intake asks; the intake's own No stays the intake's (`derived`).
// The Federal filing on the Filings page (reached only after a Yes) is No there too.
export const ntlNoFilings = (r) => ntlNoDotFilings(r) && r.operations.filingsRequired !== false;
export const filingsAsked = (r) =>
  ntlNoDotFilings(r) || filingsBlankNoNumber(r) ? false : filings(r);
// (TNI, 2026-10-26: answers to PR questions) NTL with primary auto liability too, or NTL mentioned
// and not answered yet: the USDOT and filings questions (`1ED`, `1F3`, `CA`, the Federal filing)
// are the agent's, with a note saying why (`ntlDotFilingsHold`), and Verify USDOT isn't clicked.
// Business Owner Info comes before Rates, so the USDOT number waits for the NTL answer there too.
// `held` / `holdOr`: src/normalize.js ntlHeld / ntlHoldOr, shared by the carriers.
export const filingsSource = (r) =>
  ntlNoFilings(r) || filingsBlankNoNumber(r) ? 'standard' : 'derived';
