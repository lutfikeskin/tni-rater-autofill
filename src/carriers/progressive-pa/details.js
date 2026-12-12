// @ts-check
import { sameCarrier } from '../../util.js';
import { EXTRA_RESIDENTS, notesOf } from '../../products/personal-auto/answers.js';
import { priorBiTier, priorTenureBand } from './prior.js';

/** @import { CarrierRule, ClientRecord } from '../../../types.js' */

const AD = 'AdditionalDetails_Embedded_Questions_List_';
const ADP = 'AdditionalDetails_ProductSpecificInformation_List_0_Embedded_Questions_List_';

/** @returns {CarrierRule[]} */
export function additionalDetailsRules() {
  const prior = (/** @type {ClientRecord} */ r) => r?.priorInsurance?.[0] ?? null;
  const isInsured = (/** @type {ClientRecord} */ r) => prior(r)?.currentlyInsured === true;
  const residenceValue = (/** @type {ClientRecord} */ r) => {
    const o = r?.residence?.ownership;
    if (!o) return null;
    if (/^own$/i.test(o)) return 'Own Home/Condo';
    if (/^rent$/i.test(o)) return 'Rent';
    return null;
  };
  const extraResidents = (/** @type {ClientRecord} */ r) => EXTRA_RESIDENTS.test(notesOf(r));
  // The intake has no claims section for Personal Auto: a note mentioning a claim, PIP or an injury
  // leaves the PIP claims count to the agent.
  const claimMention = (/** @type {ClientRecord} */ r) =>
    notesOf(r).match(/\b(claims?|pip|injur(?:y|ies|ed))\b/i)?.[0] ?? null;
  return [
    {
      concept: 'prior.currently-insured',
      steps: ['Additional Details'],
      selector: `#${ADP}InsuranceToday`,
      name: 'Currently insured (6 months, <=31 days lapse)',
      kind: 'choice',
      source: (r) => (prior(r)?.currentlyInsured != null ? 'derived' : 'fact'),
      value: (r) =>
        prior(r)?.currentlyInsured === true
          ? 'Yes, currently insured'
          : prior(r)?.currentlyInsured === false
            ? 'No'
            : null,
      note: (r) =>
        prior(r)?.currentlyInsured != null ? null : 'Currently insured is blank on the intake.',
    },
    {
      concept: 'prior.same-carrier',
      steps: ['Additional Details'],
      selector: `#${ADP}PriorCarrierIsProgressive`,
      name: 'Is Progressive the prior insurance company?',
      kind: 'choice',
      ignore: (r) => prior(r)?.currentlyInsured === false,
      source: (r) => (prior(r)?.carrier ? 'derived' : 'fact'),
      value: (r) =>
        prior(r)?.carrier ? (sameCarrier(prior(r)?.carrier, 'progressive') ? 'Yes' : 'No') : null,
      note: (r) =>
        prior(r)?.carrier ? null : 'Prior auto insurance carrier is blank on the intake.',
    },
    // Prior/current policy BI limits: intentionally omit `replace: true` so Progressive's prefilled
    // prior limit (from history/CLUE, often more accurate/higher than an uncertain intake guess) is kept.
    {
      concept: 'prior.limit',
      steps: ['Additional Details'],
      selector: `#${ADP}BodilyInjuryLimits`,
      name: 'Prior bodily injury limits',
      kind: 'choice',
      ignore: (r) => prior(r)?.currentlyInsured === false,
      source: (r) => (priorBiTier(prior(r)?.limit) ? 'derived' : 'fact'),
      value: (r) => priorBiTier(prior(r)?.limit)?.value ?? null,
      choiceAliases: (r) => priorBiTier(prior(r)?.limit)?.aliases ?? [],
      note: (r) =>
        priorBiTier(prior(r)?.limit)
          ? null
          : `Prior BI limits "${prior(r)?.limit ?? 'blank'}": pick the matching Progressive tier.`,
    },
    {
      concept: 'prior.tenure',
      steps: ['Additional Details'],
      selector: `#${ADP}RecentAutoInsuranceCompanyPeriod`,
      name: 'Years with most recent auto insurer',
      kind: 'choice',
      ignore: (r) => prior(r)?.currentlyInsured === false && !isInsured(r),
      source: (r) => (priorTenureBand(prior(r)?.insuredFor) ? 'derived' : 'fact'),
      value: (r) => priorTenureBand(prior(r)?.insuredFor),
      note: (r) =>
        priorTenureBand(prior(r)?.insuredFor)
          ? null
          : `Years with prior carrier "${prior(r)?.insuredFor ?? 'blank'}": confirm with the client.`,
    },
    {
      concept: 'quote.all-drivers',
      steps: ['Additional Details'],
      selector: `#${ADP}AllDriversAcknowledgement`,
      name: 'Included all required drivers (standard: Yes)',
      kind: 'choice',
      source: 'standard',
      tni: 'progressive-pa.all-drivers',
      value: () => 'Yes',
    },
    {
      concept: 'quote.paperless',
      steps: ['Additional Details'],
      selector: `#${AD}PaperlessPreference`,
      name: 'Paperless preference (standard: Yes)',
      kind: 'choice',
      source: 'standard',
      tni: 'progressive-pa.paperless',
      value: () => 'Yes',
    },
    {
      concept: 'residence.total-residents',
      steps: ['Additional Details'],
      selector: `#${AD}TotalResidents`,
      name: 'Total number of residents in home',
      kind: 'choice',
      tni: 'progressive-pa.total-residents',
      source: (r) => (!extraResidents(r) && (r?.drivers?.length ?? 0) > 0 ? 'standard' : 'fact'),
      value: (r) => {
        if (extraResidents(r) || !(r?.drivers?.length > 0)) return null;
        return r.drivers.length >= 9 ? '9+' : String(r.drivers.length);
      },
      note: (r) =>
        extraResidents(r)
          ? 'Notes mention additional household residents — confirm total residents.'
          : r?.drivers?.length
            ? null
            : 'No drivers listed to count total residents.',
    },
    {
      concept: 'residence.ownership',
      steps: ['Additional Details'],
      selector: `#${AD}PrimaryResidenceDisplay`,
      name: 'Primary residence',
      kind: 'choice',
      source: (r) => (residenceValue(r) ? 'derived' : 'fact'),
      value: (r) => residenceValue(r),
      note: (r) => (residenceValue(r) ? null : 'Own or rent home is blank on the intake.'),
    },
    // TNI standards (W52-05, TNI 2026-12-09): the renters limit, an excluded animal, compliance
    // without insurance and the PIP claims count. Why Progressive is starting a new policy when it is
    // the prior carrier stays the agent's.
    {
      concept: 'prior.renters-limit',
      steps: ['Additional Details'],
      selector: `#${AD}RentersLiabilityLimit`,
      name: 'Renters liability limit on the most recent policy (standard: No Prior or Lapse Greater than 30 Days)',
      kind: 'choice',
      source: 'standard',
      tni: 'progressive-pa.renters-limit',
      value: () => 'No Prior or Lapse Greater than 30 Days',
    },
    {
      concept: 'residence.excluded-animal',
      steps: ['Additional Details'],
      selector: `#${AD}ExcludedAnimal`,
      name: 'Excluded animal on the premises (standard: No)',
      kind: 'choice',
      source: 'standard',
      tni: 'progressive-pa.excluded-animal',
      value: () => 'No',
    },
    {
      concept: 'prior.compliant-without-insurance',
      steps: ['Additional Details'],
      selector: `#${ADP}CwiEligible`,
      name: 'Compliant without insurance (standard: No)',
      kind: 'choice',
      source: 'standard',
      tni: 'progressive-pa.compliant-without-insurance',
      value: () => 'No',
    },
    {
      concept: 'prior.losses',
      steps: ['Additional Details'],
      selector: `#${ADP}TotalPipClaimsCount`,
      name: 'PIP injury claims in the last 5 years (standard: 0 unless the notes mention a claim)',
      kind: 'choice',
      tni: 'progressive-pa.pip-claims',
      source: (r) => (claimMention(r) ? 'fact' : 'standard'),
      value: (r) => (claimMention(r) ? null : '0'),
      note: (r) =>
        claimMention(r)
          ? `Notes mention "${claimMention(r)}": enter the number of PIP injury claims in the last 5 years.`
          : null,
    },
    {
      concept: 'prior.new-policy-reason',
      steps: ['Additional Details'],
      selector: `#${ADP}SpinoffCode`,
      name: "Reason for a new Progressive policy (the agent's)",
      kind: 'choice',
      source: 'fact',
      tni: 'progressive-pa.new-policy-reason',
      value: () => null,
      note: () =>
        'Progressive is the prior carrier: pick why the customer is starting a new policy.',
    },
    // Multi-policy / other products checkboxes: leave specific product boxes untouched, and check
    // "No additional risks apply" (MultiPolInd) as TNI standard so Additional Details validates.
    ...[
      'Renters',
      'Motorcycle',
      'Boat',
      'MobileHome',
      'MotorHome',
      'TravelTrailer',
      'CommercialAuto',
    ].map(
      /** @returns {CarrierRule} */ (field) => ({
        concept: 'prior.other-coverages',
        steps: ['Additional Details'],
        selector: `#${AD}${field}`,
        name: `Other product checkbox (${field}: leave untouched)`,
        kind: 'bool',
        ignore: true,
      }),
    ),
    {
      concept: 'prior.other-coverages',
      steps: ['Additional Details'],
      selector: `#${AD}Snowmobile`,
      name: 'Other product checkbox (Snowmobile: standard No)',
      kind: 'bool',
      source: 'standard',
      tni: 'progressive-pa.no-additional-risks',
      value: () => false,
    },
    {
      concept: 'prior.other-coverages',
      steps: ['Additional Details'],
      selector: `#${AD}MultiPolInd`,
      name: 'No additional risks apply (standard: checked)',
      kind: 'bool',
      source: 'standard',
      tni: 'progressive-pa.no-additional-risks',
      value: () => true,
    },
  ];
}
