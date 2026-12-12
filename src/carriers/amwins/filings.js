// @ts-check
import {
  ntlNoDotFilings,
  ntlDotFilingsHold,
  ntlHeld as held,
  ntlHoldOr as holdOr,
} from '../../normalize.js';
import { otherNotes } from '../../util.js';
import { filingsIntent } from '../../answers/filings.js';
import { digits } from './business.js';

/** @import { CarrierRule } from '../../../types.js' */

// An NTL quote gets no filings and no DOT number (TNI, 2026-10-26, W44-28: "US DOT is not added and
// filings not added if its NTL, in every case"): Filing required No, the DOT box unticked and its
// number never typed, NONE ticked when there is no MC number either; the intake's own No and an MC
// number stay the intake's. The federal filings (shown after a Yes) are then never ticked. NONE is
// accepted also when the client has a USDOT number (TNI, 2026-10-26: answer to PR question).
function filings(r) {
  if (ntlNoDotFilings(r)) return false;
  const required = r.operations.filingsRequired;
  return typeof required === 'boolean' ? required : null;
}
const filingsSource = (r) =>
  ntlNoDotFilings(r) && r.operations.filingsRequired !== false ? 'standard' : 'derived';
const dot = (r) => (ntlNoDotFilings(r) ? null : r.applicant.dot);
const dotSource = (r) => (ntlNoDotFilings(r) && r.applicant.dot ? 'standard' : 'derived');
// (TNI, 2026-10-26: answers to PR questions) NTL with primary auto liability too, or NTL mentioned
// and not answered yet (AmWINS has no NTL question: the claims box, the notes or Luna's flag):
// Filing required, the DOT box, its number, NONE (without an MC number) and the federal filings
// are the agent's, with a note saying why (`ntlDotFilingsHold`). An MC number stays the intake's.
// `held` / `holdOr`: src/normalize.js ntlHeld / ntlHoldOr, shared by the carriers.
// "How long has the insured's current federal operating authority been active?", from the
// intake's years under its own authority ("NEW" there is 0: LESS THAN 1 YEAR; TNI, 2026-10-26:
// answer to PR question).
const authorityAge = (r) => {
  const n = r.applicant.yearsExperience;
  if (n == null) return !r.applicant.mc && !r.applicant.dot ? 'NO AUTHORITY' : null;
  return n < 1
    ? 'LESS THAN 1 YEAR'
    : n < 2
      ? '1 TO 2 YEARS'
      : n < 3
        ? '2 TO 3 YEARS'
        : 'MORE THAN 3 YEARS';
};
// Federal filings from the intake's "which filings", read as every carrier reads them (filingsIntent,
// src/answers/filings.js; TNI, 2026-11-07, the maintainer): a federal liability filing ticks BMC-91
// and MCS-90 (MCS-90 comes with it), a cargo filing BMC-32. A cargo-only request ("Federal BMC-34",
// "Federal cargo filing") ticks only BMC-32 and leaves whether a liability filing is needed to the
// agent; a box that doesn't say which, or names only an SR-22 or FR-44, leaves them to the agent.
// Each one left is the agent's (`fact`) with a note. Only with Filing required Yes: the page shows
// the boxes then.
const filingsIntentOf = (r) => (filings(r) ? filingsIntent(r.operations.filingsWhich) : null);
const federalLiability = (r) => filingsIntentOf(r)?.liability ?? null;
const federalCargo = (r) => filingsIntentOf(r)?.cargo ?? null;
const filingsQuoted = (r) =>
  `"${String(r.operations.filingsWhich ?? '')
    .trim()
    .slice(0, 40)}"`;
/** @param {'liability' | 'cargo'} which */
const federalFilingNote = (which) => (r) => {
  const intent = filingsIntentOf(r);
  if (!intent || intent[which] != null) return null;
  if (intent.open === 'cargo-conflict')
    return `The intake's filings (${filingsQuoted(r)}) both ask for a cargo filing and rule one out: answer it yourself.`;
  if (intent.open === 'cargo')
    return `The intake's filings (${filingsQuoted(r)}) name a cargo filing, which isn't a liability filing: whether BMC-91 and MCS-90 are needed is yours to answer.`;
  if (intent.open === 'sr-fr-only')
    return `The intake names only ${filingsQuoted(r)}, which isn't a federal filing: answer it yourself.`;
  return String(r.operations.filingsWhich ?? '').trim()
    ? `The intake's filings (${filingsQuoted(r)}) don't say which federal filing: answer it yourself.`
    : 'The intake says a federal filing is required but not which: answer it yourself.';
};
const liabilityNote = federalFilingNote('liability');
const cargoNote = federalFilingNote('cargo');
// "Is a Federal Filing Required?" (the intake's own Yes or No: `filings`) left blank on the intake:
// TNI's No when the intake doesn't ask for filings (TNI, 2026-10-26, W44-32: "Your recommendations
// good", the "No unless the intake says otherwise" of W43-34). Filings named in its which-filings
// box or a line of its notes naming a filing leave it to the agent, quoted. An SR-22 alone (the
// intake's SR-22 box) doesn't: it is a state filing, and the question asks about a federal one (TNI,
// 2026-10-26: answer to PR question). A Non-Trucking quote is W44-28's, never this standard.
// Nor does a which-filings box or a notes line naming only an SR-22 or FR-44, state filings, with
// words that only describe them ("state", "filing": "Owner needs an SR-22 filing", "Filings: SR22 /
// FR-44") (TNI, 2026-10-26: answer to PR question, R16). One naming anything federal (MCS-90, BMC-91,
// BMC-34, BMC-32, "federal" or "fed", ICC, MC, interstate, FMCSA, BOC-3, UCR, authority) or another filing
// (a Form E or H, "other filings") beside it still leaves a blank to the agent.
// These are state filings too, so No with the box blank, the same `standard` (TNI, 2026-10-26: answer
// to PR question, T9): beside an SR-22 or FR-44, a Form E or H ("SR-22 and Form E": `FORM_EH`),
// the client's MC number on the same line ("SR-22, MC 123456"; an MC filing, "MC 123456 filing", stays
// federal) and a bare "filings" joined by "and", "&", "+", "plus", a comma or a slash ("SR-22 and
// filings", "SR-22 for the owner and filings"; "other filings" stays another); and a state filing or
// intrastate alone, with no SR-22 or FR-44 named ("State filing", "Intrastate"). Anything federal
// beside them still leaves a blank to the agent.
// And these, the cases T9 left to the agent, are state filings too: No with the box blank, the same
// `standard` (TNI, 2026-10-27: answer to PR question V12): a Form E or H with no SR-22 or FR-44 named
// ("Form E", "Needs a Form H filing", "State filing and Form E": `FORM_EH`); a lone "State" in the
// which-filings box (`LONE_STATE`; "State" in any other phrase, "State and federal filings" or "United
// States DOT", isn't); a state filing or intrastate beside the client's MC number ("State filing, MC
// 123456": `MC_NUMBER`); a bare or "additional" "filings" before or after the SR-22 or FR-44 ("Filings
// and SR-22": `FILINGS_AND_SR_FR`; "SR-22 and additional filings"). Anything federal beside them
// (MCS-90, BMC-91, "federal", interstate, an MC filing, the list above) and "other filings" still leave
// a blank to the agent. FR-44 counts as SR-22 throughout (TNI, 2026-10-27: answer to PR question V13).
const FILING_WORDS =
  /\bfilings?\b|\bbmc[\s-]?\d+|\bmcs[\s-]?90\b|\bform\s+[eh]\b|\bsr[\s-]?22\b|\bfr[\s-]?44\b/i;
const SR_FR = /\bsr[\s-]?22\b|\bfr[\s-]?44\b/i;
const SR_FR_NAMED =
  /(?:\bfilings?\s*(?:needed|required)?\s*:\s*)?(?:\bstate\s+)?\b(?:sr[\s-]?22|fr[\s-]?44)\b(?:\s+(?:state\s+)?filings?\b)?|\bstate\s+filings?\b/gi;
const FORM_EH = /\bforms?[\s-]*[eh](?:\s*(?:,|\/|&|\band\b|\bor\b)\s*[eh])?\b(?:\s+filings?\b)?/gi;
const MC_NUMBER = /\bmc\s*(?:#|no\.?|number)?\s*[:-]?\s*\d{3,8}\b(?!\s*filings?\b)/gi;
const SR_FR_AND_FILINGS = /(?:\band\b|&|\+|\bplus\b|,|\/)\s*(?:additional\s+)?filings?\b/gi;
// "filings" before the SR-22 or FR-44, at the start of the line, after punctuation or after a verb:
// "Filings and SR-22", "Needs filings & FR44"; not "Other filings and SR-22" or "MC filings and SR-22".
const FILINGS_AND_SR_FR =
  /(?:^\s*|[,;:.(]\s*|\b(?:needs?|wants?|requires?|with|also)\s+)(?:additional\s+)?filings?\s*(?:\band\b|&|\+|\bplus\b|,|\/)\s*(?=(?:an?\s+)?(?:state\s+)?(?:sr[\s-]?22|fr[\s-]?44)\b)/gi;
const STATE_ONLY = /\bstate\s+filings?\b|\bintra[\s-]?state\b/i;
const LONE_STATE = /^\s*state\s*\.?\s*$/i;
const INTRASTATE_NAMED = /\bintra[\s-]?state(?:\s+filings?)?\b/gi;
const FEDERAL =
  /\bfed(?:eral)?\b|\bicc\b|\bmc\b|\binterstate\b|\bfmcsa\b|\bboc[\s-]?3\b|\bucr\b|\bauthority\b/i;
const onlyStateFilings = (text) => {
  if (LONE_STATE.test(text)) return true;
  const srFr = SR_FR.test(text);
  const state = STATE_ONLY.test(text);
  if (!srFr && !state && !/\bforms?[\s-]*[eh]\b/i.test(text)) return false;
  let t = srFr ? text.replace(FILINGS_AND_SR_FR, ' ').replace(SR_FR_AND_FILINGS, ' ') : text;
  if (srFr || state) t = t.replace(MC_NUMBER, ' ');
  t = t.replace(FORM_EH, ' ');
  return (
    !FEDERAL.test(t) &&
    !FILING_WORDS.test(t.replace(SR_FR_NAMED, ' ').replace(INTRASTATE_NAMED, ' '))
  );
};
const filingLine = (r) =>
  String(otherNotes(r) ?? '')
    .split('\n')
    .map((s) => s.trim())
    .find((s) => FILING_WORDS.test(s) && !onlyStateFilings(s))
    ?.slice(0, 80) ?? null;
const filingsAsked = (r) =>
  r.operations.filingsWhich && !onlyStateFilings(String(r.operations.filingsWhich))
    ? `names filings ("${String(r.operations.filingsWhich).slice(0, 40)}")`
    : filingLine(r)
      ? `its notes say "${filingLine(r)}"`
      : null;
const filingsBlankNo = (r) => filings(r) == null && r.coverage?.ntl !== true && !filingsAsked(r);
const filingRequired = (r) => (filingsBlankNo(r) ? false : filings(r));
// An NTL quote keeps its own No and source (filingsSource, W44-28) (integration of #192 and #196).
const filingRequiredSource = (r) => (filingsBlankNo(r) ? 'standard' : filingsSource(r));
const filingRequiredNote = (r) =>
  filings(r) == null && filingsAsked(r)
    ? `The intake leaves "filings required" blank but ${filingsAsked(r)}: answer it yourself.`
    : null;

/** @type {CarrierRule[]} */
export const filingRules = [
  {
    concept: 'filings.required',
    tni: 'amwins.federal-filing',
    name: 'Filings required (TNI: No when the intake is silent)',
    label: '^filling required$',
    kind: 'bool',
    source: held(filingRequiredSource),
    value: filingRequired,
    note: holdOr(filingRequiredNote),
  },
  // "Does the insured have a DOT or MC number?": the NONE, DOT and MC boxes.
  {
    concept: 'business.usdot',
    selector: '#hasDotNumber',
    tni: 'amwins.ntl',
    name: 'Has a DOT number',
    kind: 'bool',
    source: held(dotSource),
    value: (r) => !!dot(r),
    note: holdOr(),
  },
  {
    concept: 'business.mc',
    selector: '#hasMcNumber',
    name: 'Has an MC number',
    kind: 'bool',
    source: 'derived',
    value: (r) => !!r.applicant.mc,
  },
  {
    concept: 'business.usdot',
    selector: '#noNumber',
    tni: 'amwins.ntl',
    name: 'No DOT / MC number',
    kind: 'bool',
    source: (r) => (r.applicant.mc ? 'derived' : held(dotSource)(r)),
    value: (r) => !dot(r) && !r.applicant.mc,
    note: (r) => (r.applicant.mc ? null : ntlDotFilingsHold(r)),
  },
  {
    concept: 'business.usdot',
    selector: '#dotNumber',
    name: 'DOT number',
    source: held('derived'),
    value: (r) => digits(dot(r)),
    note: holdOr(),
  },
  {
    concept: 'business.mc',
    selector: '#mcNumber',
    name: 'MC number',
    source: 'derived',
    value: (r) => digits(r.applicant.mc),
  },
  // Shown with Filing required Yes.
  {
    concept: 'filings.authority-age',
    selector: '#howLongFederalOperatingAuthorityActive',
    name: 'Federal authority active for (years under own authority)',
    kind: 'choice',
    source: 'derived',
    value: authorityAge,
  },
  {
    concept: 'filings.which',
    name: 'Federal BMC-91',
    label: '^federal bmc91$',
    kind: 'bool',
    source: held((r) => (liabilityNote(r) ? 'fact' : 'derived')),
    value: federalLiability,
    note: holdOr(liabilityNote),
  },
  {
    concept: 'filings.which',
    name: 'Federal liability MCS-90',
    label: '^federal liability mcs90$',
    kind: 'bool',
    source: held((r) => (liabilityNote(r) ? 'fact' : 'derived')),
    value: federalLiability,
    note: holdOr(liabilityNote),
  },
  {
    concept: 'filings.which',
    name: 'Federal cargo BMC-32',
    label: '^federal cargo bmc32$',
    kind: 'bool',
    source: held((r) => (cargoNote(r) ? 'fact' : 'derived')),
    value: federalCargo,
    note: holdOr(cargoNote),
  },
];
