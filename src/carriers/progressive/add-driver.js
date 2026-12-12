// @ts-check
import { driverExcluded } from '../../answers/owner.js';
import { otherNotes } from '../../util.js';
import { incidentRowNote } from '../../answers/claims.js';

// A driver the intake marks excluded ("Excluded" in their license-number box, normalize.js; or set
// in client details). TNI (2026-10-20): the exclude question is Yes for them. The owner's row when
// the intake says the owner doesn't drive counts too (TNI, 2026-10-26: answer to PR question, R1:
// answers/owner.js driverExcluded). The owner's row is the first, whatever its name (TNI, 2026-10-27: answer
// to PR question V4); a later row with the owner's name is excluded only by its own mark. It stays
// an excluded driver here, also marked over a blank box or a Yes (V3: only GEICO leaves it out).
export const excludedDriver = (r, a) => driverExcluded(r, r.drivers?.[a.drivers ?? 0]);

// TNI (2026-10-07): the defensive driver discount is No unless the intake's description box says
// the driver took a course (or the Additional Notes box does); then it's the agent's
// (answers/courses.js defensiveMention). KY's wording asks about an Armed Forces course (W44-32): a
// course the notes mention that isn't said to be military doesn't change its No (TNI, 2026-10-26:
// answer to PR question); one that is stays the agent's (militaryCourse).
export const ARMED_FORCES_COURSE = {
  field: 'DriverInput.DefensiveDriverDiscount',
  label: 'armed forces',
};
// A driver's accidents, claims or violations: the claims box's Yes or No. TNI (2026-10-19, after a
// live run): when it gives neither, No (standard) unless the intake's notes (the claims box's
// other lines, the Additional Notes box) mention one; then it's the agent's. A sentence that only
// denies them ("No claims or violations in the last 5 years", "Clean record", "N/A") is no mention,
// and neither are claim-free, loss runs or a loss payee. An SR-22 (filed after a DUI, driving
// uninsured or too many points) counts as a mention too.
const CLAIM_WORDS =
  '(?:prior\\s+)?(?:accidents?|claims?|violations?|tickets?|citations?|losses|incidents?)';
const CLAIM_WORD =
  /\b(?:accidents?|claims?(?![- ]?free)|violations?|tickets?|citations?|infractions?|speeding|reckless|careless|dui|dwi|owi|crash(?:es)?|wrecks?|collisions?|rear[- ]?ended|fender[- ]?benders?|hit[- ]and[- ]run|hit\s+(?:a|an|another|by|someone)|convictions?|convicted|suspen\w*|revoked|revocation|sr[- ]?22|\d+\s*(?:pts?|points?)|points?\s+on|at[- ]fault|totall?ed|incidents?|loss(?:es)?(?!\s*(?:runs?|payees?|payable)))\b/i;
const CLAIM_DENIAL = new RegExp(
  `^(?:(?:no|none|zero|0|never had(?: any)?)(?:\\s+${CLAIM_WORDS}(?:\\s*(?:,|/|&|or|and|nor)\\s*${CLAIM_WORDS})*)?(?:\\s+(?:in|for|within|during)\\s+(?:the\\s+)?(?:last|past)\\s+\\d+\\s+(?:years?|yrs?))?|n/?a|clean(?:\\s+(?:record|mvr|driving record))?)$`,
  'i',
);
const claimMention = (r) =>
  String(otherNotes(r) ?? '')
    .split(/[\n.;]+/)
    .map((s) => s.trim())
    .find((s) => CLAIM_WORD.test(s) && !CLAIM_DENIAL.test(s))
    ?.slice(0, 80) ?? null;
const claimSignal = (r) => {
  const m = claimMention(r);
  return m
    ? `the intake's notes mention one ("${m}")`
    : r.operations?.needSr22 === true
      ? 'the intake says an SR-22 is needed'
      : null;
};
export const hasClaims = (r) =>
  typeof r.claims?.hasClaims === 'boolean' ? r.claims.hasClaims : claimSignal(r) ? null : false;
export const hasClaimsSource = (r) =>
  typeof r.claims?.hasClaims === 'boolean' ? 'intake' : claimSignal(r) ? 'derived' : 'standard';
export const hasClaimsNote = (r) =>
  typeof r.claims?.hasClaims !== 'boolean' && claimSignal(r)
    ? `The claims box doesn't start with Yes or No, and ${claimSignal(r)}: answer it yourself.`
    : null;

// The incident rows Yes opens on Add Driver: [q, field, question, what it asks], a step per row up
// to INCIDENT_ROWS (a row past them stays an unfamiliar question).
export const INCIDENT_ROWS = 6;
export const INCIDENT_FIELDS = [
  ['29C3', 'AccidentsViolationsInput.DateOfIncidentDup', 'Date of Incident', 'date'],
  ['29C5', 'AccidentsViolationsInput.DateOfIncident', 'Date of Incident', 'date'],
  ['29C7', 'AccidentsViolationsInput.IncidentInput', 'Incident', 'type'],
];
export const INCIDENT_NOTE = incidentRowNote("each incident's date and type");
