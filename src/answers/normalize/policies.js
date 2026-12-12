// @ts-check
import { noPriorInsurance, noProofOfPrior } from '../../util.js';
import { toDate } from '../../shared/parse.js';
import { radiusReading } from './radius.js';
import { parseLimitDeductible, cargoChecks } from './cargo.js';
import {
  intakeNotes,
  nonTruckingAnswer,
  ntlMention,
  ntlCheckMessage,
  NTL_FORM_MESSAGE,
  ntlWithCargo,
  NTL_CARGO_MESSAGE,
  ntlWithPrimary,
  ntlNoDotFilings,
  NTL_PRIMARY_MESSAGE,
  ntlFilingsMessage,
} from './liability.js';
import { tenureChecks } from './tenure.js';
import { claimsAnswer, ownershipReading, ownershipMissing } from './ownership.js';
import {
  priorQuotedChecks,
  priorPersonalAutoNotes,
  priorIncompleteChecks,
  priorExpiredChecks,
} from './prior.js';

export function readPolicies(
  { record, raw, txt, warnings, check, info },
  readFrom,
  rawAutoLiabLimit,
  autoLiabLimitOther,
) {
  const ops = record.operations;
  // --- Operations -----------------------------------------------------------------------------
  // "Unlimited", long haul, OTR, 48 states: no mileage; the carrier rules pick their widest band.
  const radius = radiusReading(ops.radius);
  ops.radiusMiles = radius.miles;
  warnings.push(...radius.warnings);
  if (ops.usesEld && !ops.eldBrand)
    check('eld-brand.missing', 'operations.eldBrand', 'Uses an ELD but brand not given.');
  // (TNI, 2026-10-26: answer to PR question) Neither check on an NTL quote, which gets no filings:
  // the `coverage.ntl-filings` info item below says why the carriers answer No instead.
  const ntlQuote = ntlNoDotFilings(record);
  if (ops.filingsRequired && !ops.filingsWhich && !ntlQuote)
    check(
      'filings-which.missing',
      'operations.filingsWhich',
      'Needs filings but did not say which.',
    );
  // Filings are made under a USDOT or MC number (the maintainer, 2026-10-26: a wrong intake).
  if (ops.filingsRequired === true && !record.applicant.dot && !record.applicant.mc && !ntlQuote) {
    check(
      'filings.no-number',
      'applicant.dot',
      `Needs filings but has no USDOT or MC${record.applicant.mcDotWithin60Days === true ? ' (one due within 60 days)' : ''}. Check with the client.`,
    );
  }
  if (ops.hazmat)
    check(
      'hazmat.yes',
      'operations.hazmat',
      'Hazmat, tobacco or prescription drugs: confirm which.',
    );

  // --- Current insurance ----------------------------------------------------------------------
  const prior = {
    type: txt('ins_type_1'),
    carrier: txt('ins_carrier_1'),
    limit: txt('ins_limit_1'),
    expiration: toDate(raw.ins_exp_1),
  };
  if (txt('ins_exp_1') && !prior.expiration) {
    prior.expiration = txt('ins_exp_1');
    check(
      'prior-expiration.invalid',
      'priorInsurance[0].expiration',
      `Current policy expiration "${prior.expiration}" isn't a valid date.`,
    );
  }
  // "No", "None", "No prior", "No insurance", "N/A" as the carrier without an expiration date is
  // no prior insurance (TNI, 2026-10-09; W48-08). "NO POP" (no proof of prior) without an
  // expiration date does not rule out personal or commercial auto insurance, so it is unknown and
  // left to the agent (TNI, 2026-11-25, W49-04). Both stay on the record as written so the panel's
  // Current insurance shows them; carriers disclose nothing from either.
  // As written: "None" and "N/A" read as blank otherwise, and a blank carrier is no answer.
  const carrierAsWritten = String(raw.ins_carrier_1 ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const noPrior = noPriorInsurance({ carrier: carrierAsWritten, expiration: prior.expiration });
  const noPop = noProofOfPrior({ carrier: carrierAsWritten, expiration: prior.expiration });
  if (noPrior) {
    record.priorInsurance.push({ ...prior, carrier: carrierAsWritten });
    info(
      'prior.none',
      'priorInsurance',
      `Current insurance says "${carrierAsWritten}": treated as not currently insured.`,
    );
  } else if (noPop) {
    record.priorInsurance.push({ ...prior, carrier: carrierAsWritten });
    info(
      'prior.no-pop',
      'priorInsurance',
      `Current insurance says "${carrierAsWritten}" (no proof of prior): doesn't say whether the client has personal or commercial auto insurance, so current-insurance questions are left to you.`,
    );
    warnings.push(...priorExpiredChecks(record, prior));
  } else if (prior.type || prior.carrier || prior.limit || prior.expiration) {
    record.priorInsurance.push(prior);
    // The current commercial auto policy is with a carrier the panel quotes (TNI, 2026-10-26: answer
    // to PR question 9: said on the intake check screen, so the agent doesn't fill that carrier's
    // pages for nothing; question 18: commercial auto only, util.js quotedCarrierPolicy). Named,
    // since an intake isn't tied to one carrier; in red (`alert`), and a warning only (question 19):
    // filling goes on. The panel shows it only on that carrier's site (checkShown; TNI, 2026-10-27),
    // and the carrier's pages say it again (W44-27).
    warnings.push(...priorQuotedChecks(prior));
    warnings.push(...priorPersonalAutoNotes(prior));
    warnings.push(...priorIncompleteChecks(record, prior));
    warnings.push(...priorExpiredChecks(record, prior));
  }

  // --- Coverage -------------------------------------------------------------------------------
  const cargo = parseLimitDeductible(raw.cargo_limit_ded);
  record.coverage.cargoLimit = cargo.limit;
  record.coverage.cargoDeductible = cargo.deductible;
  record.coverage.cargoAsWritten = txt('cargo_limit_ded');
  for (const [code, path, msg] of cargoChecks(record.coverage)) check(code, path, msg);
  // Non-Trucking asks for a limit too: the carrier's NTL limit (the review of PR #176).
  // Bare "Other" names no amount (W49-19): unset above, flagged here quoting the raw text.
  if (autoLiabLimitOther)
    check(
      'auto-limit.other',
      'coverage.autoLiabLimit',
      `Auto liability limit says "${rawAutoLiabLimit}", with no amount: enter the limit yourself.`,
    );
  else if (
    (record.coverage.autoLiability === 'Yes' || nonTruckingAnswer(record.coverage.autoLiability)) &&
    !record.coverage.autoLiabLimit
  )
    check(
      'auto-limit.missing',
      'coverage.autoLiabLimit',
      'Wants auto liability but no limit chosen.',
    );
  if (record.coverage.gl && !record.coverage.glLimit)
    check(
      'gl-limit.missing',
      'coverage.glLimit',
      'No GL limit. TNI default is $1M/$2M: confirm with the client.',
    );

  // --- Claims box -----------------------------------------------------------------------------
  // Clients use this box for answers to other questions too. A leading yes/no answers the claims
  // question ("CLEAN" is a No: CLAIMS_CLEAN); everything else is kept as notes (no warning) for
  // the agent and the AI assistant.
  Object.assign(record.claims, claimsAnswer(record.claims.text));
  if (!record.claims.text) check('claims.blank', 'claims.text', 'Claims question left blank.');
  // The claims box's other answers and the Additional Notes box are read alike: a blank ownership
  // answer that turns up there is read from them (ownershipReading). The box itself always wins.
  const ownership = ops.vehicleOwnership ? null : ownershipReading(record);
  if (ownership?.value) {
    ops.vehicleOwnership = ownership.value;
    readFrom['operations.vehicleOwnership'] = ownership.fields;
  }
  if (ownership) warnings.push(...ownership.warnings);
  // A time with the current insurer beyond the 1-3 years standard (AmWINS' 1 TO 2 YEARS): the
  // carriers' how-long questions take its band, the line shown here, where it was read (TNI,
  // 2026-10-26: answer to PR question, W44-29). From 2 years: AmWINS' 1 TO 2 and 2 TO 3 YEARS share
  // 2, and a time on a band edge takes the upper band (TNI, 2026-10-26: answer to PR question, round 2, R5).
  // An expired policy: both carriers leave the question to the agent (TNI, 2026-10-26: answer to PR
  // question, round 3, T6), so the check says that instead of a band. So does a General Liability,
  // Cargo or Other policy (TNI, 2026-10-27: answer to PR question, round 5, V8).
  warnings.push(...tenureChecks(record));
  // Non-trucking liability (NTL) is named only in the notes: "NTL", "non-trucking" (also written
  // "non tracking"), "bobtail". A mention is not a request ("no bobtail", "asked about NTL"): the
  // agent decides, and nothing is added until they set it to Yes.
  // Decided by the form's Non-Trucking answer: said, and no question about the notes.
  const ntlLine = ntlMention(intakeNotes(record));
  if (record.coverage.ntl === true) info('coverage.ntl-form', 'coverage.ntl', NTL_FORM_MESSAGE);
  else if (ntlLine) check('coverage.ntl', 'coverage.ntl', ntlCheckMessage(ntlLine));
  if (ntlWithCargo(record)) check('coverage.ntl-cargo', 'coverage.cargo', NTL_CARGO_MESSAGE);
  // NTL and primary auto liability both asked for (TNI, 2026-10-26: answer to PR question). Today's
  // form can't ask for both (Non-Trucking is its auto liability answer): the agent's NTL Yes with
  // auto liability Yes can, and the panel adds the check then (sidepanel ntlPrimaryEdited).
  if (ntlWithPrimary(record))
    check('coverage.ntl-primary', 'coverage.autoLiability', NTL_PRIMARY_MESSAGE);
  // An NTL quote gets no USDOT number and no filings (W44-28): said where the intake asks otherwise.
  if (ntlNoDotFilings(record) && (ops.filingsRequired === true || record.applicant.dot)) {
    info(
      'coverage.ntl-filings',
      ops.filingsRequired === true ? 'operations.filingsRequired' : 'applicant.dot',
      ntlFilingsMessage(record),
    );
  }
  warnings.push(...ownershipMissing(record, warnings));
}
