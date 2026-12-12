// @ts-check
import {
  ntlNoDotFilings,
  ntlHeld as held,
  ntlHoldOr as holdOr,
  insurerTenure,
  tenureBand,
} from '../../normalize.js';
import {
  noPriorInsurance,
  noProofOfPrior,
  priorPolicyExpired,
  sameCarrier,
  priorPolicyCurrent,
  untypedCarrierPolicy,
  priorInsuranceAssumed,
} from '../../util.js';
import { ntlNoFilings, filingBoxes, hasFilings, filingsNote } from './filings.js';
import { DATE } from './account.js';
import { isOwner } from './drivers.js';
import { on, fact, quote } from './questions.js';
import { MORE_BUSINESS } from './activation.js';

/** @import { CarrierRule } from '../../../types.js' */

// "Does the customer's business have a current GEICO commercial auto policy?" from the intake's
// current-insurance row. No for no prior insurance, a personal auto policy, or a commercial auto
// policy with another carrier; Yes for a current GEICO commercial auto policy. A blank section, an
// expired GEICO policy, or another kind of policy (GL, cargo) or one of no type is the agent's:
// Progressive's reading of a blank section as No is Progressive's. GEICO misspelled or with a
// suffix ("GICO", "Gieco", "Geico Commercial") is GEICO (sameCarrier; TNI, 2026-10-26, W44-06):
// it used to be read as another carrier, No. An undated GEICO commercial auto policy (no expiration
// date, or a remark in the date box) is Yes too, TNI's answer, a standard (TNI, 2026-10-26: answer
// to PR question 9, by W44-29's proof of prior: priorPolicyCurrent); it used to be the agent's.
// A GEICO policy whose type is left blank stays the agent's, now a `fact` with a note that the type
// isn't on the intake (TNI, 2026-10-26: answer to PR question R9: untypedCarrierPolicy).
const prior = (r) => r.priorInsurance?.[0] ?? null;
const commercialAuto = (p) => /commercial\s+auto/i.test(p?.type ?? '');
export const currentGeico = (r) => {
  const p = prior(r);
  if (!p) return null;
  // "NO POP" (no proof of prior) does not rule out personal or commercial auto insurance (TNI, 2026-11-25, W49-04).
  if (noProofOfPrior(p)) return null;
  if (noPriorInsurance(p) || /personal\s+auto/i.test(p.type ?? '')) return false;
  if (!p.carrier) return null;
  if (!sameCarrier(p.carrier, 'geico')) return commercialAuto(p) ? false : null;
  return commercialAuto(p) && priorPolicyCurrent(r, p) ? true : null;
};
const untypedGeico = (r) => untypedCarrierPolicy(prior(r), 'geico');
// Derived from a dated policy; TNI's standard when the Yes is the answer to question 9 (undated); a
// fact, the agent's, for a GEICO policy of no type (R9) or "NO POP" (W49-04).
export const currentGeicoSource = (r) =>
  untypedGeico(r) || noProofOfPrior(prior(r))
    ? 'fact'
    : currentGeico(r) === true && !DATE.test(prior(r)?.expiration ?? '')
      ? 'standard'
      : 'derived';
export const currentGeicoNote = (r) =>
  untypedGeico(r)
    ? "The intake's current policy is with GEICO, but its policy type isn't on the intake: answer it yourself."
    : noProofOfPrior(prior(r))
      ? `The intake's current insurance says ${quote(prior(r).carrier, 30)} (no proof of prior): answer whether there is a current GEICO commercial auto policy yourself.`
      : currentGeico(r) != null
        ? null
        : !prior(r)
          ? "The intake's current insurance section is blank: answer it yourself."
          : "The intake's current insurance doesn't show whether there is a current GEICO commercial auto policy: answer it yourself.";
// --- Additional business info ------------------------------------------------------------------

// "How many years has this business been operating?" from the intake's years in business (this
// year minus the year established). None is the agent's: AmWINS' New Venture standard is AmWINS'.
const startBucket = (n) =>
  !Number.isInteger(n) || n < 0
    ? null
    : n < 1
      ? 'Less than 1'
      : n === 1
        ? '1'
        : n === 2
          ? '2'
          : n <= 6
            ? '3-6'
            : '7+';

// "Does the customer currently have personal or commercial auto insurance?" Yes for a current auto
// policy on the intake (commercial or personal, with an expiration date not passed; derived), No for
// no prior insurance. Yes too, TNI's assumption, when any other box of an auto or untyped policy is
// filled: an undated policy, a remark in the date box, a carrier or limit alone (TNI, 2026-10-26,
// W44-29, W44-12: proof of prior insurance; the Intake step names the blank boxes). A blank
// section, an expired policy, or a GL / cargo / other row is the agent's; "deployed" is never
// derived.
const AUTO = /^(commercial|personal)\s+auto$/i;
const datedAuto = (r) => {
  const p = prior(r);
  return (
    !!p &&
    !noProofOfPrior(p) &&
    AUTO.test(String(p.type ?? '').trim()) &&
    DATE.test(p.expiration ?? '') &&
    !priorPolicyExpired(r, p)
  );
};
const noPopWithExp = (r) => {
  const p = prior(r);
  return noProofOfPrior(p) && DATE.test(p.expiration ?? '') && !priorPolicyExpired(r, p);
};
const currentAuto = (r) => {
  const p = prior(r);
  if (!p) return null;
  // "NO POP" (no proof of prior) does not rule out personal or commercial auto insurance (TNI, 2026-11-25, W49-04).
  if (noProofOfPrior(p)) return null;
  if (noPriorInsurance(p)) return 'No';
  return datedAuto(r) || priorInsuranceAssumed(r) ? 'Yes' : null;
};
const currentAutoSource = (r) =>
  noProofOfPrior(prior(r))
    ? 'fact'
    : currentAuto(r) === 'Yes' && !datedAuto(r)
      ? 'standard'
      : 'derived';
// "How many employees does the customer's business have…?" TNI (2026-10-21): the intake's drivers
// other than the owner(s), as GEICO's band. No drivers on the intake is the agent's.
const employees = (r) => {
  if (!r.drivers?.length) return null;
  const n = r.drivers.filter((d) => !isOwner(r, d)).length;
  return n === 0
    ? 'None'
    : n === 1
      ? '1'
      : n <= 3
        ? '2-3'
        : n <= 5
          ? '4-5'
          : n <= 10
            ? '6-10'
            : n <= 20
              ? '11-20'
              : '21+';
};
// "How long has the customer been with their current auto insurance company?" TNI (2026-10-21;
// 2026-10-26, W44-29, W44-02: "1-3 years at least"): 1-3 Years whenever the customer currently has
// auto insurance (above), also when the notes say the policy started within the year. A longer
// time the notes give (insurerTenure) isn't shortened: its band (TNI, 2026-10-26: answer to PR
// question; the Intake step quotes the line, `prior.tenure`). A time on a band edge takes the upper
// band: exactly 5 years is 5-10, exactly 10 or "10+" is 10+ (TNI, 2026-10-26: answer to PR
// question, round 2, R5; until then the agent's). Exactly 3 stays 1-3, the decision's "1-3 at
// least". A time two bands could fit ("since 2021" in 2026: 4.7 to 5.7 years) stays the agent's,
// with the line quoted. Hedges read as their words, ">5" and "5 plus" as over 5, "~5" and "5ish"
// as 5, "<5" as under 5 (TNI, 2026-10-27: answer to PR question, round 5, V6); a range ("3-5
// years") is a band only when both ends fall in it, "6-8 years" 5-10 Years (TNI, 2026-10-27:
// answer to PR question, round 5, V7).
const GEICO_TENURE = (n) =>
  n <= 3 ? '1-3 Years' : n < 5 ? '3-5 Years' : n < 10 ? '5-10 Years' : '10+ Years';
const longerTenure = (r) => {
  const t = insurerTenure(r);
  return t && t.years > 3 ? t : null;
};
const yearsWithInsurer = (r) => {
  if (currentAuto(r) !== 'Yes' && !noPopWithExp(r)) return null;
  const t = longerTenure(r);
  return t ? tenureBand(t, GEICO_TENURE) : '1-3 Years';
};
// "NO POP" with an unexpired date is TNI's standard 1-3 Years (2026-12-08), as a current auto policy is.
const yearsSource = (r) =>
  !yearsWithInsurer(r) ? 'fact' : longerTenure(r) ? 'derived' : 'standard';
const anyPriorBox = (p) =>
  !!p &&
  ['type', 'carrier', 'limit', 'expiration'].some(
    (k) => p[k] != null && String(p[k]).trim() !== '',
  );
const currentAutoNote = (r) =>
  currentAuto(r) != null
    ? null
    : noProofOfPrior(prior(r))
      ? `The intake's current insurance says ${quote(prior(r).carrier, 30)} (no proof of prior): answer whether the customer has personal or commercial auto insurance yourself.`
      : !anyPriorBox(prior(r))
        ? "The intake's current insurance section is blank: answer it yourself."
        : priorPolicyExpired(r, prior(r))
          ? "The intake's current policy has expired: answer it yourself."
          : `The intake's current insurance is ${prior(r).type ? quote(prior(r).type, 30) : 'another kind of policy'}, not an auto policy: answer it yourself.`;
const yearsNote = (r) =>
  yearsWithInsurer(r)
    ? null
    : currentAuto(r) === 'Yes' || noPopWithExp(r)
      ? `The intake's notes give the time with the current insurer (${quote(longerTenure(r)?.line, 80)}), and more than one of GEICO's bands could fit it: pick it yourself.`
      : noProofOfPrior(prior(r)) && priorPolicyExpired(r, prior(r))
        ? "The intake's current policy has expired: answer it yourself."
        : noProofOfPrior(prior(r))
          ? `The intake's current insurance says ${quote(prior(r).carrier, 30)} (no proof of prior) with no expiration date: answer how long they have been with their insurer yourself.`
          : (currentAutoNote(r) ?? 'The intake shows no current auto policy: answer it yourself.');
// The current bodily injury limits, from the intake's limit, when there is a current auto policy
// or "NO POP" (if the agent answers Yes to currently insured, proceed as if POP exists; TNI, 2026-12-08):
// each intake option to GEICO's, exactly. $500K/$1M and Other have no GEICO match; none is "closest".
const BI_LIMITS = {
  'State Minimum': 'State Minimum',
  '$25K/$50K': '$25,000/$50,000 or $50,000 CSL',
  '$50K/$100K': '$50,000/$100,000',
  '$100K/$300K': '$100,000/$300,000',
  '$100K CSL': '$100,000/$100,000 or $100,000 CSL',
  '$300K CSL': '$300,000/$300,000 or $300,000 CSL',
  '$250K/$500K': '$250,000/$500,000',
  '$750K CSL': '$750,000/$750,000 or $750,000 CSL',
  '$1M CSL': '$1,000,000/$1,000,000 or $1,000,000 CSL',
};
// An expired "NO POP" entry's limit isn't a current one: the agent's.
const noPopCurrent = (r) => noProofOfPrior(prior(r)) && !priorPolicyExpired(r, prior(r));
const currentBi = (r) =>
  currentAuto(r) === 'Yes' || noPopCurrent(r)
    ? (BI_LIMITS[String(prior(r)?.limit ?? '').trim()] ?? null)
    : null;
const currentBiNote = (r) =>
  currentBi(r) != null
    ? null
    : noProofOfPrior(prior(r)) && !noPopCurrent(r)
      ? `The intake's current insurance says ${quote(prior(r).carrier, 30)} and has expired: if the customer has auto insurance now, answer its limits yourself.`
      : (currentAuto(r) === 'Yes' || noPopCurrent(r)) && prior(r)?.limit
        ? `The intake's current limit ${quote(prior(r).limit, 30)} has no exact match in GEICO's list: pick it yourself.`
        : currentAuto(r) === 'Yes' || noPopCurrent(r)
          ? "The intake's current insurance has no limit: answer it yourself."
          : 'The intake has no current auto policy limit GEICO lists: answer it yourself.';
// "What kind of liability insurance does the customer currently have to cover their business?" GL
// for a current general liability policy on the intake. You marking that the client has GL
// (coverage.hasGl) doesn't say GL or a business owner's policy: the agent's. Otherwise TNI's
// standard None (2026-10-21, as Progressive's other business coverages): a GL request
// (coverage.gl) is not GL they have.
const currentGl = (r) => {
  const p = prior(r);
  return (
    !!p &&
    /general\s+liability/i.test(p.type ?? '') &&
    !noPriorInsurance(p) &&
    DATE.test(p.expiration ?? '') &&
    !priorPolicyExpired(r, p)
  );
};
const otherLiability = (r) =>
  currentGl(r) ? 'General Liability Policy (GL)' : r.coverage?.hasGl === true ? null : 'None';
const otherLiabilitySource = (r) =>
  currentGl(r) ? 'derived' : r.coverage?.hasGl === true ? 'fact' : 'standard';
const otherLiabilityNote = (r) =>
  r.coverage?.hasGl === true && !currentGl(r)
    ? "You marked that the client has general liability: pick GL or a business owner's policy yourself."
    : null;

/** @type {CarrierRule[]} */
export const historyRules = [
  // --- Additional Business Info --------------------------------------------------------------
  ...on(MORE_BUSINESS, {}, [
    // A range in the notes whose ends differ (TNI, 2026-10-27: answer to PR question V7).
    {
      concept: 'business.years',
      field: 'GiveBusinessStartDate',
      ask: 'How many years has this business been operating?',
      path: 'applicant.yearsInBusiness',
      name: 'Years in business',
      kind: 'choice',
      source: 'derived',
      value: (r) => startBucket(r.applicant.yearsInBusiness),
      note: (r) =>
        startBucket(r.applicant.yearsInBusiness) != null
          ? null
          : r.applicant.yearsInBusinessRange === true
            ? 'The notes give years in business as a range: answer it yourself.'
            : 'The intake has no years in business (or year established): answer it yourself.',
    },
    {
      concept: 'business.employees',
      field: 'GiveNumberOfEmployees',
      ask: "How many employees does the customer's business have, including part-time employees?",
      tni: 'geico.employees',
      name: 'Number of employees (the drivers besides the owner)',
      kind: 'choice',
      source: (r) => (employees(r) ? 'standard' : 'fact'),
      value: employees,
      note: (r) =>
        employees(r)
          ? null
          : 'The intake lists no drivers: answer how many employees the business has yourself.',
    },
    {
      concept: 'prior.currently-insured',
      tni: 'geico.current-auto',
      field: 'GiveCurrentAutoInsuranceStatus',
      ask: 'Does the customer currently have personal or commercial auto insurance?',
      name: 'Currently has auto insurance',
      kind: 'choice',
      source: currentAutoSource,
      clientFact: true,
      value: currentAuto,
      note: currentAutoNote,
    },
    fact('prior.deployed', 'GiveInsurancePriorToBeingDeployed', 'Insured before being deployed'),
    {
      concept: 'prior.tenure',
      field: 'GiveYearsWithCurrentAutoInsurer',
      ask: 'How long has the customer been with their current auto insurance company?',
      tni: 'geico.years-with-insurer',
      name: 'Years with the current auto insurer (1-3 with a current policy)',
      kind: 'choice',
      source: yearsSource,
      value: yearsWithInsurer,
      note: yearsNote,
    },
    {
      concept: 'prior.limit',
      field: 'GiveCurrentBodilyInjuryLimits',
      ask: 'What bodily injury limits does the customer currently have on their vehicle insurance?',
      path: 'priorInsurance[0].limit',
      name: 'Current bodily injury limits',
      kind: 'choice',
      source: 'derived',
      value: currentBi,
      note: currentBiNote,
    },
    {
      concept: 'prior.other-coverages',
      field: 'GiveOtherLiabilityInsurance',
      ask: 'What kind of liability insurance does the customer currently have to cover their business?',
      tni: 'geico.other-liability',
      name: 'Liability insurance the business has (None unless the notes say)',
      kind: 'choice',
      source: otherLiabilitySource,
      clientFact: true,
      value: otherLiability,
      note: otherLiabilityNote,
    },
    // TNI (2026-10-21): No for every intake.
    // TNI, 2026-10-27: No at quote; any needed AI/waiver is added after the policy starts. GEICO
    // reworded the named-AI question (dropped "or a designated insured"); both wordings match.
    {
      concept: 'coverage.additional-insured',
      field: 'GiveInsuredOrWaiverYesNo',
      tni: 'general.additional-insured',
      ask: [
        'Does the customer need to add a named additional insured? Or do they need a named waiver of subrogation?',
        'Does the customer need to add a named additional insured or a designated insured? Or do they need a named waiver of subrogation?',
      ],
      name: 'Named additional insured or waiver of subrogation (TNI: No)',
      kind: 'bool',
      source: 'standard',
      value: () => false,
    },
    {
      concept: 'coverage.additional-insured',
      field: 'GiveHasContractForBlanketAiEndorsement',
      ask: 'Does the customer have a contract that requires a blanket additional insured endorsement?',
      tni: 'general.additional-insured',
      name: 'Blanket additional insured by contract (TNI: No)',
      kind: 'bool',
      source: 'standard',
      value: () => false,
    },
    {
      concept: 'coverage.waiver-of-subrogation',
      field: 'GiveHasContractForBlanketWosEndorsement',
      tni: 'general.additional-insured',
      name: 'Blanket waiver of subrogation by contract (TNI: No)',
      kind: 'bool',
      source: 'standard',
      value: () => false,
    },
    {
      concept: 'filings.required',
      field: 'GiveHasFilingsYesNo',
      ask: 'Is the customer required to provide proof of insurance/filings to a state or federal agency?',
      path: 'operations.filingsRequired',
      tni: 'geico.filings',
      name: 'Filings required (TNI: No unless the intake says otherwise)',
      kind: 'bool',
      value: (r) => (ntlNoDotFilings(r) ? false : hasFilings.value(r)),
      source: held((r) => (ntlNoFilings(r) ? 'standard' : hasFilings.source(r))),
      note: holdOr(filingsNote),
    },
    // Shown after Yes (FL): only a box the intake names is ticked.
    {
      concept: 'filings.which',
      field: 'AddFilings.FederalLiability',
      ask: 'Federal Liability (includes MCS-90)',
      path: 'operations.filingsWhich',
      name: 'Federal liability filing',
      kind: 'bool',
      source: held('derived'),
      value: (r) => filingBoxes(r).federal,
      ignore: (r) => !filingBoxes(r).federal,
      note: holdOr(),
    },
    {
      concept: 'filings.which',
      field: 'AddFilings.MCS90',
      ask: 'MCS-90',
      name: 'MCS-90 filing (as the page has it)',
      ignore: true,
    },
    {
      concept: 'filings.which',
      field: 'AddFilings.StateFiling',
      ask: 'State',
      path: 'operations.filingsWhich',
      name: 'State filing',
      kind: 'bool',
      source: held('derived'),
      value: (r) => filingBoxes(r).state,
      ignore: (r) => !filingBoxes(r).state,
      note: holdOr(),
    },
  ]),
];
