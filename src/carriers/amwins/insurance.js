// @ts-check
import { insurerTenure, tenureBand } from '../../normalize.js';
import { priorPolicyExpired, priorPolicyNotAuto } from '../../util.js';
import { incidentRowNote } from '../../answers/claims.js';
import { dataId } from './rows.js';
import { standardNo } from './standard-no.js';

/** @import { CarrierRule } from '../../../types.js' */

// Loss History, shown by "Any prior loss?" Yes: [data-id, what it asks, kind], a step per row up to
// LOSS_ROWS (a row past them stays an unfamiliar question).
const LOSS_HISTORY = '#lossHistroyPanel';
const LOSS_ROWS = 6;
/** @type {[string, string, string][]} */
const LOSS_FIELDS = [
  ['dateOfOccurrence', 'date of occurrence', 'date'],
  ['coverageType', 'coverage type', 'choice'],
  ['description', 'type / description of claim', 'text'],
  ['dateOfClaim', 'date of claim', 'date'],
  ['amounthPaid', 'amount paid', 'text'],
  ['amountReserved', 'amount reserved', 'text'],
  ['subrogation', 'subrogation', 'bool'],
  ['claimOpen', 'claim open', 'bool'],
];
const LOSS_NOTE = incidentRowNote("each loss's details");
// A time with the insurer the intake's notes give beyond the 1 TO 2 YEARS standard (W44-29), and
// its band (TNI, 2026-10-26: answer to PR question): 3 years is 2 TO 3 (not MORE THAN 3); null when
// the time could be in two bands ("since 2023" in 2026), the agent's. Exactly 2 years, the edge
// 1 TO 2 and 2 TO 3 share, takes the upper band, 2 TO 3 YEARS (TNI, 2026-10-26: answer to PR
// question, round 2, R5: a time on a band edge takes the upper band; GEICO keeps exactly 3 at 1-3
// because the decision names 1-3, and 1 TO 2 and 2 TO 3 are both within it). 3 is no edge here:
// MORE THAN 3 doesn't include it. TNI, 2026-10-26 (answer to PR question, round 3, T4): exactly
// 2 years is 2 TO 3 YEARS, the upper band: confirmed.
// An expired policy with a time with the insurer in the notes (any time the notes give, shorter
// ones too): the agent's, as GEICO's years with the insurer is (TNI, 2026-10-26: answer to PR
// question, round 3, T6; until then the band, or 1 TO 2 YEARS). An expired policy isn't current
// (answer 7), so the notes' time may not be with a current carrier. With no time in the notes it
// stays 1 TO 2 YEARS (answer 11: asked whatever the prior insurance). TNI, 2026-10-27 (answer to
// PR question, round 5, V9): confirmed, any time, under 2 years too ("about 1 year": the agent's).
// A General Liability, Cargo or Other policy (not proof of prior, answer 8) with a time with the
// insurer in the notes, any time as for an expired one: the agent's too, as GEICO's years with
// the insurer is (TNI, 2026-10-27: answer to PR question, round 5, V8; until then the band, or
// 1 TO 2 YEARS). With no time in the notes it stays 1 TO 2 YEARS (answer 11); an auto or untyped
// policy with a time keeps its band. A range of years in the notes ("3-5 years") is answered only
// when both ends fall in one band (TNI, 2026-10-27: answer to PR question, round 5, V7).
const AMWINS_TENURE = (n) =>
  n < 2 ? '1 TO 2 YEARS' : n <= 3 ? '2 TO 3 YEARS' : 'MORE THAN 3 YEARS';
const longerTenure = (r) => {
  const t = insurerTenure(r);
  return t && t.years >= 2 ? t : null;
};
const expiredWithTenure = (r) => priorPolicyExpired(r, r.priorInsurance?.[0]) && !!insurerTenure(r);
const notAutoWithTenure = (r) => priorPolicyNotAuto(r.priorInsurance?.[0]) && !!insurerTenure(r);
const withCurrentCarrier = (r) => {
  if (expiredWithTenure(r) || notAutoWithTenure(r)) return null;
  const t = longerTenure(r);
  return t ? tenureBand(t, AMWINS_TENURE) : '1 TO 2 YEARS';
};
const withCurrentCarrierNote = (r) =>
  withCurrentCarrier(r)
    ? null
    : expiredWithTenure(r)
      ? `The intake's current policy has expired, and its notes give the time with the insurer ("${insurerTenure(r)?.line.slice(0, 80)}"): pick it yourself.`
      : notAutoWithTenure(r)
        ? `The intake's current insurance is ${String(r.priorInsurance[0].type).trim().slice(0, 30)}, not proof of prior insurance, and its notes give the time with the insurer ("${insurerTenure(r)?.line.slice(0, 80)}"): pick it yourself.`
        : `The intake's notes give the time with the current carrier ("${longerTenure(r)?.line.slice(0, 80)}"), and more than one of AmWINS' bands could fit it: pick it yourself.`;

/** @type {CarrierRule[]} */
export const insuranceRules = [
  // The client's insurance history the intake doesn't give. TNI's standards (2026-10-19, after a
  // live run; may change later): 1 TO 2 YEARS with the current carrier and no claim-free loss
  // runs. Valued loss runs: No too (TNI, 2026-10-19, a later AmWINS run: "valued loss runs are
  // always NO").
  // TNI (2026-10-26, W44-29: proof of prior insurance is "1-3 years at least"): 1 TO 2 YEARS
  // stays, and a longer time with the insurer than that the notes give isn't shortened: its band
  // (TNI, 2026-10-26: answer to PR question; the Intake step quotes the line, `prior.tenure`), or
  // the agent's, with the line quoted, when two bands could fit it. No prior insurance on the
  // intake doesn't change it (TNI, 2026-10-26: answer to PR question).
  // Answered wherever the page shows it: with "Is a Federal Filing Required?" Yes, also without a
  // DOT or MC number (TNI, 2026-10-26: answer to PR question, round 2, R7; until then only with a
  // DOT or MC number). Without a filing the page hides it, and hidden fields aren't filled.
  // An expired policy with a time in the notes: the agent's, as on GEICO (TNI, 2026-10-26: answer
  // to PR question, round 3, T6; withCurrentCarrier above).
  {
    concept: 'prior.tenure',
    selector: '#howLongWithCurrentCarrier',
    tni: 'amwins.current-carrier-tenure',
    name: 'How long with the current carrier (standard: 1 TO 2 YEARS)',
    kind: 'choice',
    source: (r) => (!withCurrentCarrier(r) ? 'fact' : longerTenure(r) ? 'derived' : 'standard'),
    value: withCurrentCarrier,
    note: withCurrentCarrierNote,
  },
  standardNo(
    'prior.loss-runs',
    'amwins.loss-runs',
    'Claim-free loss runs',
    '^can provide claim free loss run$',
  ),
  standardNo('prior.loss-runs', 'amwins.loss-runs', 'Valued loss runs', '^valued loss runs$'),
  // Any prior loss: always No on AmWINS, whatever the intake's claims box says (TNI standard,
  // 2026-11-25, W48-12). The Loss History rows below stay mapped as client facts (W48-04) in
  // case the agent switches it to Yes manually.
  standardNo('prior.losses', 'amwins.prior-loss', 'Any prior loss', '^any prior loss$'),
  // Its Loss History rows (#lossHistroyPanel, the page's spelling), one per loss: the client's
  // facts. The intake has only the claims box's text, never read into a date, a type or an amount
  // (W48-04: they were unfamiliar questions). A step per row, up to LOSS_ROWS; with No the panel
  // stays hidden. The boxes by their data-id; the Yes / No groups, which have none, by their name
  // read as words ("subrogation 0", the row last).
  ...LOSS_FIELDS.flatMap(([id, what, kind]) =>
    Array.from(
      { length: LOSS_ROWS },
      /** @returns {CarrierRule} */ () => ({
        concept: 'prior.losses',
        ...(kind === 'bool' ? { label: `^${what} \\d+$` } : { selector: dataId(id, LOSS_HISTORY) }),
        name: `Loss history: ${what} (the agent's)`,
        kind,
        source: 'fact',
        note: LOSS_NOTE,
      }),
    ),
  ),
];
/** @type {CarrierRule[]} */
export const priorCarrierRules = [
  // Prior insurance section only: every carrier dropdown is NO PRIOR (the proof of prior insurance goes in the disclosure).
  // TNI's standard, with prior insurance on the intake too (TNI, 2026-10-26, W44-32).
  // AmWINS rebuilds the year panels when Years in Business changes and on the reload after
  // Save & Continue, collapses them all when there is more than one, and a year can have more
  // than one coverage row. So: every carrier dropdown in a prior-carrier coverage panel (not the hidden
  // template), in page order, visible or collapsed, up to six (live IL run: years 1 and 2 were
  // never filled and the agent set one by hand).
  ...Array.from({ length: 6 }, (_, n) => ({
    concept: 'prior.carrier',
    selector: '#priorCarrierPanel .coveragePanel [data-id="carrierName"]',
    tni: 'amwins.prior-carrier',
    name: `Prior carrier ${n + 1} (standard: NO PRIOR)`,
    kind: 'choice',
    source: 'standard',
    value: () => 'NO PRIOR',
    hidden: true,
  })),
];
