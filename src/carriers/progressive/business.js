// @ts-check
import { ntlDotFilingsHold, ntlHeld as held, ntlHoldOr as holdOr } from '../../normalize.js';
import {
  currentlyInsuredAnswer,
  currentlyInsuredSource,
  currentlyInsuredNote,
  continuousCoverageAnswer,
  continuousCoverageSource,
  continuousCoverageNote,
  priorBoxValue,
  priorBoxIgnored,
  priorBoxSource,
  priorBoxNote,
} from '../../answers/insurance.js';
import { priorLimitAliases } from './insurance.js';
import {
  TELEMATICS_DEVICES,
  DASHCAMS,
  ELD_VENDOR,
  DASHCAM_VENDOR,
  eldVendor,
  eldVendorNote,
  eldVendorUnoffered,
  usesEld,
  eldNote,
} from './active-devices.js';
import {
  filings,
  federalFiling,
  federalFilingNote,
  stateOnlyWarn,
  filingsNote,
  ntlNoFilings,
  filingsAsked,
  filingsSource,
} from './filings.js';
import { otherCoverage, OTHER_GROUP } from './classification.js';
import { onPage } from './pages.js';

/** @import { CarrierRule } from '../../../types.js' */

/** @type {CarrierRule[]} */
export const businessRules = [
  // --- More about the business (MoreAboutBusiness) -------------------------------------------
  ...onPage('MoreAboutBusiness', [
    // TNI's home-address standard (q2A5) here too (2026-10-28, after a KY live run): Primary
    // Business Address is always the first option Progressive offers (its own spelling of the
    // address, so never compared with the intake's street). The field claims the radio, which
    // keeps the generic street label rule off it. A first option of "Enter a different address"
    // isn't picked (no rule here fills its boxes): the agent's, with a note (TNI, 2026-10-28).
    {
      concept: 'business.address',
      q: '58',
      tni: 'progressive.home-address',
      source: 'standard',
      field: 'PrimaryBusinessAddressInputNonShredded.AddressOptions',
      ask: 'Primary Business Address',
      name: 'Primary business address (first option)',
      kind: 'first-option',
      value: () => 'first option',
      firstNot: '^enter a different',
      unofferedNote:
        'Progressive offers no business address to pick here: choose the Primary Business Address and enter it yourself, then click Verify Address.',
    },
    // The intake's email, as GEICO gets it. The first workflow left the box blank; agents then
    // typed an email into it on 49 quotes of 2026-11-03 to 2026-11-17, the intake's own on 44
    // (the audit of 2026-11-19).
    {
      concept: 'business.contact',
      q: '77',
      field: 'AccountInput.Email',
      ask: 'Customer Email Address',
      path: 'applicant.email',
      name: 'Customer email',
    },
    {
      concept: 'prior.currently-insured',
      tni: 'progressive.currently-insured',
      q: '81',
      source: currentlyInsuredSource,
      field: 'MoreBusinessInput.HasCurrentInsurancePolicy',
      ask: 'Is the customer currently insured?',
      name: 'Currently insured',
      kind: 'bool',
      value: currentlyInsuredAnswer,
      note: currentlyInsuredNote,
    },
    // TNI (2026-10-10; 2026-12-08 for NO POP): Yes when the intake shows the customer currently
    // insured ("more than a year is always Yes"), or for "NO POP" when a valid, unexpired
    // expiration date is on the intake; otherwise the agent's. Yes reveals the current BI limit
    // (95; live run 2026-10-10: left blank until the agent answered this).
    {
      concept: 'prior.continuous',
      q: '83',
      tni: 'progressive.continuous-coverage',
      source: continuousCoverageSource,
      field: 'MoreBusinessInput.HasContinuousCoverage',
      ask: 'Has the customer had continuous coverage?',
      name: 'Continuous coverage (Yes when currently insured)',
      kind: 'bool',
      value: continuousCoverageAnswer,
      note: continuousCoverageNote,
    },
    {
      concept: 'prior.limit',
      q: '95',
      field: 'MoreBusinessInput.CurrentLimitsBodilyInjuryCoverage',
      ask: 'Current Bodily Injury Liability Limit',
      path: 'priorInsurance[0].limit',
      kind: 'choice',
      clientFact: true,
      source: priorBoxSource,
      value: priorBoxValue('limit'),
      choiceAliases: priorLimitAliases,
      ignore: priorBoxIgnored,
      note: (r) => priorBoxNote(r, 'limit'),
    },
    {
      concept: 'prior.expiration',
      q: '9D',
      field: 'PriorInsurance.ExpirationDate',
      ask: 'Current Policy Expiration Date',
      path: 'priorInsurance[0].expiration',
      clientFact: true,
      source: priorBoxSource,
      value: priorBoxValue('expiration'),
      ignore: priorBoxIgnored,
      note: (r) => priorBoxNote(r, 'expiration'),
    },
    // Other business coverages: TNI's standard None (2026-10-10; the agent's from 2026-10-09),
    // unless the notes say the customer has general liability (hasGl): then all of them are the
    // agent's. A GL request alone keeps None (2026-10-19). The radio version (A2: General Liability / Business Owner's Policy /
    // None) and the checkbox version (IN, PA: two groups, each with its own "None of the above",
    // ticked, and the coverages themselves unticked).
    otherCoverage(
      {
        concept: 'prior.other-coverages',
        q: 'A2',
        field: 'MoreBusinessInput.OtherBusinessCoverages',
        ask: 'Does the customer have other coverages for the business?',
        name: 'Other business coverages (standard: None unless the notes say the client has general liability)',
        kind: 'choice',
      },
      'None',
      'answer the other business coverages yourself.',
    ),
    otherCoverage(
      {
        concept: 'prior.other-coverages',
        q: 'AA',
        field: 'MoreBusinessInputNonShredded.OtherBusinessCoveragesNoneInd',
        ask: 'None of the above',
        each: true,
        name: 'Other coverages: None of the above',
        group: OTHER_GROUP.AA,
        kind: 'bool',
      },
      true,
      'tick the other business coverages that apply yourself.',
    ),
    otherCoverage(
      {
        concept: 'prior.other-coverages',
        q: 'B2',
        field: 'MoreBusinessInputNonShredded.ProgressiveBundleNoneInd',
        ask: 'None of the above',
        each: true,
        name: 'Other coverages: None of the above',
        group: OTHER_GROUP.B2,
        kind: 'bool',
      },
      true,
      'tick the other business coverages that apply yourself.',
    ),
    ...[
      ['A7', 'Business Owners Policy'],
      ['A8', 'General Liability'],
      ['A9', "Workers' Compensation"],
      ['AF', 'Business Owners Policy'],
      ['B0', 'General Liability'],
    ].map(([q, ask]) =>
      otherCoverage(
        {
          concept: 'prior.other-coverages',
          q,
          ask,
          each: true,
          name: `Other coverage: ${ask}`,
          group: OTHER_GROUP[q],
          kind: 'bool',
        },
        false,
        `tick ${ask} yourself if they have it.`,
      ),
    ),
    // TNI, 2026-10-27: No / 0 on every carrier; named AI and waivers are added after the policy starts.
    {
      concept: 'coverage.additional-insured',
      q: 'B7',
      tni: 'general.additional-insured',
      source: 'standard',
      field: 'MoreBusinessInput.AdditionalInsuredCount',
      ask: 'Number of Named Additional Insureds',
      name: 'Named additional insured count (standard: 0)',
      value: () => 0,
    },
    {
      concept: 'coverage.waiver-of-subrogation',
      q: 'B8',
      tni: 'general.additional-insured',
      source: 'standard',
      field: 'MoreBusinessInput.WaiverOfSubrogationCount',
      ask: 'Number of Named Waiver of Subrogation Holders',
      name: 'Named waiver count (standard: 0)',
      value: () => 0,
    },
    {
      concept: 'coverage.additional-insured',
      q: 'BE',
      tni: 'general.additional-insured',
      source: 'standard',
      field: 'AccountInput.BlanketAIQuestion',
      ask: 'Is a Blanket Additional Insured endorsement needed by contract?',
      name: 'Blanket additional insured (standard: No)',
      kind: 'bool',
      value: () => false,
    },
    {
      concept: 'coverage.waiver-of-subrogation',
      q: 'C1',
      tni: 'general.additional-insured',
      source: 'standard',
      field: 'AccountInput.BlanketWOSQuestion',
      ask: 'Is a Blanket Waiver of Subrogation endorsement needed by contract?',
      name: 'Blanket waiver of subrogation (standard: No)',
      kind: 'bool',
      value: () => false,
    },
    {
      concept: 'filings.required',
      q: 'CA',
      tni: 'progressive.filings-required',
      source: held(filingsSource),
      field: 'MoreBusinessInput.HasOperatingAuthority',
      ask: 'Are state or federal filings required?',
      name: 'Filings required (standard: No when blank)',
      kind: 'bool',
      value: filingsAsked,
      note: holdOr(filingsNote),
    },
    {
      concept: 'operations.eld',
      q: 'D1',
      source: 'derived',
      field: 'PolicyInput.ELDHoursOfServiceRecords',
      ask: 'Is an Electronic Logging Device (ELD) required to record hours of service?',
      name: 'Electronic logging',
      kind: 'bool',
      value: usesEld,
      note: eldNote,
    },
    // Snapshot Pro / Smart Haul (TNI, 2026-11-03, W45-01; agents' quotes held Continue on these,
    // unknown to any rule). Enrolling is the client's choice: the agent's. The telematics question
    // is the intake's ELD answer; the same field asking about dashcams is the agent's (an ELD isn't
    // a dashcam). Each wording is its own rule, told by the question's text. The Smart Haul email
    // is the agent's own address, where Progressive says when the savings apply: never the client's.
    {
      concept: 'quote.snapshot-pro',
      q: '115',
      source: 'fact',
      field: 'TelematicsInput.EnrollInSnapshotProInd',
      ask: 'Does the customer want to save 15% by participating in Snapshot Pro?',
      name: "Snapshot Pro enrolment (the agent's)",
      kind: 'bool',
      note: 'Whether the client enrolls in Snapshot Pro is their choice: ask them and answer it yourself.',
    },
    {
      concept: 'operations.telematics',
      q: '117',
      source: 'derived',
      clientFact: true,
      field: 'TelematicsInput.MandatoryExistingDevices',
      whenShown: TELEMATICS_DEVICES,
      ask: 'Does the customer have telematics device(s) in their vehicle(s)?',
      name: 'Telematics devices (from the ELD box)',
      kind: 'bool',
      value: usesEld,
      note: (r) =>
        usesEld(r) == null
          ? 'The intake does not say whether the vehicles have an ELD: answer the telematics question yourself.'
          : null,
    },
    {
      concept: 'operations.dashcams',
      q: '13B',
      source: 'fact',
      field: 'TelematicsInput.MandatoryExistingDevices',
      whenShown: DASHCAMS,
      ask: 'Does the customer have dashcam(s) in their vehicle(s)?',
      name: "Dashcams (the agent's)",
      kind: 'bool',
      note: "Whether the vehicles have dashcams isn't on the intake (an ELD isn't a dashcam): answer it yourself.",
    },
    // The vendor Progressive asks for after a Yes above (TNI, 2026-11-13, W48-10; agents' quotes
    // on 0.9.31 and 0.9.40 held it as unknown and required): the intake's ELD brand when the list
    // names that vendor, else the agent's. Asked about a dashcam, the agent's: an ELD isn't a dashcam.
    {
      concept: 'operations.eld',
      q: '133',
      source: 'derived',
      clientFact: true,
      field: 'PolicyInput.ELDProvider',
      whenShown: ELD_VENDOR,
      ask: [
        "Please select the customer's telematics vendor.",
        "Please select the customer's Electronic Logging Device (ELD) provider from the following list:",
      ],
      name: "Telematics vendor (the intake's ELD brand)",
      kind: 'choice',
      value: eldVendor,
      matchName: true,
      note: eldVendorNote,
      unofferedNote: eldVendorUnoffered,
    },
    {
      concept: 'operations.dashcams',
      q: '13D',
      source: 'fact',
      field: 'PolicyInput.ELDProvider',
      whenShown: DASHCAM_VENDOR,
      ask: "Please select the customer's dashcam vendor.",
      name: "Dashcam vendor (the agent's)",
      kind: 'choice',
      note: "The dashcam vendor isn't on the intake (an ELD isn't a dashcam): choose it yourself.",
    },
    {
      concept: 'quote.agency',
      q: '135',
      source: 'fact',
      field: 'PolicyInput.SmartHaulEmail',
      ask: 'Email address provided:',
      name: "Smart Haul email (the agent's own)",
      kind: 'text',
      note: "Smart Haul asks for your own email address (Progressive tells you there when the savings apply), not the client's: type it yourself.",
    },
    // The commitments Progressive asks for when it offers no Snapshot Pro (TNI, 2026-11-06, W47-02;
    // agents' quotes of 2026-11-06 held them as unknown and required): agreeing to install dashcams,
    // or Progressive's own devices, within 30 days (one field, two wordings), and the unlabelled
    // consent box beside them. The client's commitments, so the agent's, as Snapshot Pro is.
    {
      concept: 'quote.telematics-commitment',
      q: '14A',
      source: 'fact',
      field: 'TelematicsInput.MandatoryAgreeToInstall',
      ask: [
        'Does the customer agree to purchase and install qualified dashcam(s) in all their vehicle(s) within 30 days?',
        'Does the customer agree to install devices, provided by Progressive at no charge, in all vehicle(s) within 30 days?',
      ],
      name: "Agrees to install dashcams or devices (the agent's)",
      kind: 'bool',
      note: "Whether the client agrees to install dashcams or Progressive's devices within 30 days is their commitment: ask them and answer it yourself.",
    },
    {
      concept: 'quote.telematics-commitment',
      q: '126',
      source: 'fact',
      field: 'PolicyInput.ELDConsentMandatoryTelematics',
      name: "Telematics consent box (the agent's)",
      kind: 'bool',
      note: "Progressive's unlabelled consent box beside the dashcam and device questions is the client's consent: tick it yourself only if they give it.",
    },
  ]),

  // --- Filings (pageName=Filings; only reached when filings are required) --------------------
  ...onPage('Filings', [
    // TNI's 2026-10-01 decision, kept as a standard: the quote covers all the customer's vehicles.
    {
      concept: 'quote.all-vehicles',
      q: 'F11',
      tni: 'progressive.filings-page',
      source: 'standard',
      field: 'FilingsInput.AllVehiclesUsedOwned',
      ask: "Will this quote include all the customer's commercially owned and operated vehicles?",
      name: 'All commercially owned vehicles on this quote (standard: Yes)',
      kind: 'bool',
      value: filings,
    },
    {
      concept: 'filings.which',
      tni: 'progressive.ntl-usdot-filings',
      source: held((r) =>
        ntlNoFilings(r) ? 'standard' : federalFilingNote(r) ? 'fact' : 'derived',
      ),
      field: 'FilingsInput.FederalOpAuthorityIndicator',
      label: '^federal( liability)?( filing)?$',
      name: 'Federal filing',
      kind: 'bool',
      value: federalFiling,
      note: holdOr(federalFilingNote),
      warn: (r) => (ntlDotFilingsHold(r) ? null : stateOnlyWarn(r)),
    },
    {
      concept: 'filings.which',
      field: 'FilingsInput.MCS90Indicator',
      label: '^mcs ?-?90$',
      name: 'MCS-90 (ticked by the page with Federal)',
      kind: 'bool',
      ignore: true,
    },
    {
      concept: 'filings.which',
      field: 'FilingsInput.StateIndicator',
      label: '^state( filing)?$',
      name: 'State filing',
      kind: 'bool',
      ignore: true,
    },
  ]),
];
