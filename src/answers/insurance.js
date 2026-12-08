// @ts-check
// TNI's decisions about the client's current insurance, for any carrier: the answer, its source
// (plan.js), and the agent's note when the intake doesn't settle it. A carrier asks them in its own
// words (Progressive: src/carriers/progressive.js).

import { noProofOfPrior, priorPolicyExpired, priorPolicyNotAuto, priorInsuranceAssumed } from '../util.js';

// "Is the customer currently insured?" Yes for a policy on the intake with a limit and an
// expiration not passed (derived), and, TNI's assumption, whenever any box of an auto or untyped
// policy is filled (TNI, 2026-10-26, W44-29: proof of prior insurance, 1-3 years; the Intake step
// names the blank boxes). Nothing filled, explicit no prior insurance ("None", "No insurance",
// "No prior": W48-08) or an expired policy: No, as before.
// "NO POP" (no proof of prior) does not rule out personal or commercial auto insurance: the
// "currently insured?" question is unknown and left to the agent (`fact`, TNI, 2026-11-25, W49-04).
// If the agent answers Yes on the carrier page, follow-ups proceed as if POP exists: limit and
// expiration fill from the intake when present, and continuous coverage / tenure is answered from
// the expiration date (valid & unexpired -> Yes; missing or expired -> left to the agent; TNI, 2026-12-08).
// A General Liability, Cargo or Other policy is not auto insurance (TNI, 2026-10-26: not proof of
// prior insurance), whatever its limit and date: alone it leaves the question the agent's, as on
// GEICO (until 2026-11-03 its limit and date made it Yes, and its limit the current auto BI limit).
const PRIOR_DATE = /^\d{2}\/\d{2}\/\d{4}$/;
const datedPolicy = (r, p) => !noProofOfPrior(p) && !priorPolicyNotAuto(p) && p.limit && p.expiration && !priorPolicyExpired(r, p);
export const currentlyInsured = (r) => !!r.priorInsurance?.some((p) => datedPolicy(r, p)) || priorInsuranceAssumed(r);
// Valid, unexpired prior expiration date (used for NO POP follow-up continuous coverage / tenure).
export const priorExpirationCurrent = (r) => {
  const p = r.priorInsurance?.[0];
  return !!p && PRIOR_DATE.test(p.expiration ?? '') && !priorPolicyExpired(r, p);
};
// The intake's only current insurance is a non-auto policy: the question is the agent's.
export const onlyNotAuto = (r) => !currentlyInsured(r) && priorPolicyNotAuto(r.priorInsurance?.[0]);
// The intake's current insurance says "NO POP" (no proof of prior): unknown, left to the agent (TNI, 2026-11-25, W49-04).
export const onlyNoPop = (r) => !currentlyInsured(r) && noProofOfPrior(r.priorInsurance?.[0]);
const priorUnknown = (r) => onlyNotAuto(r) || onlyNoPop(r);
export const currentlyInsuredAnswer = (r) => (priorUnknown(r) ? null : currentlyInsured(r));
export const currentlyInsuredSource = (r) => (priorUnknown(r) ? 'fact'
  : currentlyInsured(r) && !r.priorInsurance?.some((p) => datedPolicy(r, p) && PRIOR_DATE.test(p.expiration ?? '')) ? 'standard' : 'derived');
// The non-auto policy's type or the "NO POP" wording as the intake names it, for the agent's notes.
export const notAutoType = (r) => String(r.priorInsurance[0].type).trim().slice(0, 30);
export const noPopText = (r) => String(r.priorInsurance[0].carrier).trim().slice(0, 30);
export const currentlyInsuredNote = (r) => (onlyNotAuto(r)
  ? `The intake's current insurance is ${notAutoType(r)}, not an auto policy: answer whether the customer is currently insured yourself.`
  : onlyNoPop(r)
    ? `The intake's current insurance says "${noPopText(r)}" (no proof of prior): answer whether the customer is currently insured yourself.` : null);
// Continuous coverage ("more than 1 year"): Yes when currently insured (standard), or for "NO POP"
// when the intake has a valid, unexpired expiration date. That second Yes is TNI's standard
// (2026-12-08): the date alone counts, though it doesn't prove a year of coverage. Otherwise the agent's.
export const continuousCoverageAnswer = (r) => (currentlyInsured(r) || (onlyNoPop(r) && priorExpirationCurrent(r)) ? true : null);
export const continuousCoverageSource = (r) => (currentlyInsured(r) ? 'standard'
  : onlyNoPop(r) && priorExpirationCurrent(r) ? 'standard' : 'attestation');
export const continuousCoverageNote = (r) => (continuousCoverageAnswer(r) ? null
  : onlyNotAuto(r) ? `The intake's current insurance is ${notAutoType(r)}, not an auto policy, so whether the customer has had continuous coverage is yours to answer.`
    : priorPolicyExpired(r) ? `The intake's current policy expired ${r.priorInsurance[0].expiration}, so whether the customer has had continuous coverage is yours to answer.`
      : onlyNoPop(r) ? `The intake's current insurance says "${noPopText(r)}" (no proof of prior) with no expiration date, so whether the customer has had continuous coverage is yours to answer.`
        : 'The intake shows no current insurance, so whether the customer has had continuous coverage is yours to answer.');
// The current policy's limit and expiration date, asked once currently insured: a blank box (or a
// remark in the date box) is the agent's, named, never typed. With only a non-auto policy on the
// intake its limit and date aren't an auto policy's, so both are the agent's. With "NO POP", if
// the agent answers Yes to currently insured, follow-up boxes fill from the intake as if POP exists
// (TNI, 2026-12-08).
// The intake's current limit, unless it is the form's "Other" (a limit it doesn't list): that names
// no amount, so the limit is the agent's (W45-06: the fill looked for a Progressive option "Other").
const OTHER_LIMIT = /^other$/i;
export const priorLimit = (r) => {
  const limit = String(r.priorInsurance?.[0]?.limit ?? '').trim();
  return limit && !OTHER_LIMIT.test(limit) ? limit : null;
};
// A "NO POP" entry whose date has passed: its limit and date aren't a current policy's, so both are the agent's.
const noPopExpired = (r) => onlyNoPop(r) && priorPolicyExpired(r, r.priorInsurance?.[0]);
// `key` is the intake's box: 'limit' or 'expiration'.
export const priorBoxValue = (key) => (r) => (onlyNotAuto(r) || noPopExpired(r) ? null : key === 'limit' ? priorLimit(r) : r.priorInsurance?.[0]?.expiration ?? null);
export const priorBoxIgnored = (r) => !currentlyInsured(r) && !priorUnknown(r);
// A non-auto policy's limit and date aren't an auto policy's: the box is the agent's (a fact), not the intake's.
export const priorBoxSource = (r) => (onlyNotAuto(r) || noPopExpired(r) ? 'fact' : 'intake');
export const priorBoxNote = (r, key) => (onlyNotAuto(r) ? `The intake's current insurance is ${notAutoType(r)}, not an auto policy: if the customer has auto insurance, enter its ${key === 'limit' ? 'limit' : 'expiration date'} yourself.`
  : noPopExpired(r) ? `The intake's current insurance says "${noPopText(r)}" and expired ${r.priorInsurance[0].expiration}: if the customer has auto insurance now, enter its ${key === 'limit' ? 'limit' : 'expiration date'} yourself.`
  : !currentlyInsured(r) && !onlyNoPop(r) ? null
    : key === 'limit' && OTHER_LIMIT.test(String(r.priorInsurance?.[0]?.limit ?? '').trim()) ? 'The intake\'s current insurance limit is "Other", with no amount: answer it yourself.'
      : key === 'limit' && !r.priorInsurance?.[0]?.limit ? 'The intake\'s current insurance has no limit: answer it yourself.'
        : key === 'expiration' && !PRIOR_DATE.test(r.priorInsurance?.[0]?.expiration ?? '') ? 'The intake\'s current insurance has no expiration date: enter it yourself.' : null);
