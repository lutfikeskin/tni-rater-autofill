// @ts-check
import { streetLine, streetParts, unitParts, zip5, zipNote } from '../../shared/address.js';
import {
  answerFields,
  derivedAnswer,
  needsFact,
  driverFirstMiddle,
  insuredDriver,
  todayMmDdYyyy,
} from '../../products/personal-auto/answers.js';
import { POLICYHOLDER, PREFILL, GATEWAY_OFF, GATEWAY_PRODUCT } from './steps.js';

/** @import { CarrierRule, ClientRecord } from '../../../types.js' */

const MAX_UNIT_LENGTH = 6;

/**
 * GEICO PA's `GiveUnitNumber` (`Apt #`) enforces `maxlength="6"`. Strip prefixes like "Apt ",
 * "Unit ", "Suite " via shared `unitParts(r).number`; never silently truncate if the bare unit
 * number itself exceeds 6 characters (leave to the agent with a clear note).
 * @param {ClientRecord} r
 * @returns {{ value: string | null, source: 'derived' | 'fact', note: string | null }}
 */
function geicoPaUnitNumber(r) {
  const raw = streetParts(r).unit;
  if (!raw) return derivedAnswer(null);
  const { number } = unitParts(r);
  if (!number) {
    return needsFact(
      `The intake's unit "${raw.slice(0, 60)}" has no number for GEICO's Apt # box: enter it yourself.`,
    );
  }
  if (number.length > MAX_UNIT_LENGTH) {
    return needsFact(
      `The intake's unit number "${number.slice(0, 60)}" is longer than GEICO's ${MAX_UNIT_LENGTH}-character Apt # box: enter it yourself.`,
    );
  }
  return derivedAnswer(number);
}

/** @returns {CarrierRule[]} */
export function gatewayRules() {
  return [
    {
      concept: 'business.address',
      notPages: GATEWAY_OFF,
      selector: '#start-quote-zip',
      name: 'Start quote: ZIP (the garaging ZIP)',
      path: 'garaging.zip',
      source: (r) => (zip5(r) ? 'derived' : 'fact'),
      value: zip5,
      note: (r) => zipNote(r) ?? (zip5(r) ? null : 'Garaging ZIP is blank on the intake.'),
      replace: true,
    },
    {
      concept: 'quote.product',
      notPages: GATEWAY_OFF,
      selector: `${GATEWAY_PRODUCT}#auto, ${GATEWAY_PRODUCT}[value="auto"]`,
      name: 'Start quote: Auto (standard: checked)',
      q: 'gatewayAuto',
      tni: 'geico-pa.product',
      kind: 'bool',
      source: 'standard',
      value: () => true,
    },
    ...[
      ['input[name="header-search-type"]', 'Gateway: policy or quote search', false],
      ['#search-input-id', 'Gateway: search box', false],
      ['#dashboard-usdot', 'Gateway: commercial USDOT number (ignored on Personal Auto)', false],
      [
        '#start-quote-usdot',
        'Gateway: commercial USDOT number, Search Products (ignored on Personal Auto)',
        false,
      ],
      [GATEWAY_PRODUCT, 'Gateway: another product (never ticked)', true],
      ['[id^="alerts-pref"]', 'Gateway: alerts settings', false],
    ].map(
      /** @param {[string, string, boolean]} row @returns {CarrierRule} */ ([
        selector,
        name,
        every,
      ]) => ({
        concept:
          selector === GATEWAY_PRODUCT
            ? 'quote.product'
            : selector === '#dashboard-usdot' || selector === '#start-quote-usdot'
              ? 'business.usdot'
              : 'quote.navigation',
        notPages: GATEWAY_OFF,
        selector,
        name,
        q: 'gatewayDashboard',
        ignore: true,
        every,
      }),
    ),
  ];
}

/** @returns {CarrierRule[]} */
export function policyholderRules() {
  return [
    {
      concept: 'owner.name',
      steps: [POLICYHOLDER],
      field: 'GiveFirstName',
      name: 'Policyholder first name',
      source: 'derived',
      value: (r) => driverFirstMiddle(insuredDriver(r)).first,
    },
    {
      concept: 'owner.name',
      steps: [POLICYHOLDER],
      field: 'GiveLastName',
      name: 'Policyholder last name',
      source: 'derived',
      value: (r) => insuredDriver(r)?.last ?? null,
    },
    {
      concept: 'owner.dob',
      steps: [POLICYHOLDER],
      field: 'GiveDateOfBirth',
      name: 'Policyholder date of birth',
      kind: 'date',
      source: 'derived',
      value: (r) => insuredDriver(r)?.dob ?? null,
    },
    {
      concept: 'owner.emancipated-minor',
      steps: [POLICYHOLDER],
      field: 'GiveEmancipatedMinorYesNoRequest',
      name: 'Emancipated minor (agent decides if shown)',
      kind: 'choice',
      source: 'fact',
      note: 'Applicant is under 18: confirm emancipated minor status and court order.',
    },
    {
      concept: 'business.address',
      steps: [POLICYHOLDER],
      field: 'GiveStreet',
      name: 'Residential street address (with suggestion)',
      path: 'garaging.street',
      kind: 'address-suggest',
      source: 'derived',
      value: (r) => streetLine(r),
      fallback: (r) => streetParts(r).street,
      checkNumber: true,
    },
    {
      concept: 'business.address',
      steps: [POLICYHOLDER],
      field: 'GiveCity',
      name: 'City (populated by address lookup)',
      ignore: true,
    },
    {
      concept: 'business.address',
      steps: [POLICYHOLDER],
      field: 'GiveZip',
      name: '5-Digit ZIP Code',
      path: 'garaging.zip',
      source: (r) => (zip5(r) ? 'derived' : 'fact'),
      value: zip5,
      note: (r) => zipNote(r) ?? (zip5(r) ? null : 'Garaging ZIP is blank on the intake.'),
    },
    {
      concept: 'business.address',
      steps: [POLICYHOLDER],
      field: 'GiveUnitNumber',
      name: 'Apt #',
      path: 'garaging.unit',
      optional: true,
      ignore: (r) => !streetParts(r).unit,
      ...answerFields(geicoPaUnitNumber),
    },
    {
      concept: 'residence.ownership',
      steps: [POLICYHOLDER],
      field: 'GiveOwnOrRent',
      name: 'Do you own or rent your home?',
      kind: 'choice',
      source: (r) => (/^(own|rent)$/i.test(r?.residence?.ownership ?? '') ? 'derived' : 'fact'),
      value: (r) =>
        /^own$/i.test(r?.residence?.ownership ?? '')
          ? 'Own'
          : /^rent$/i.test(r?.residence?.ownership ?? '')
            ? 'Rent'
            : null,
      note: (r) =>
        /^(own|rent)$/i.test(r?.residence?.ownership ?? '')
          ? null
          : 'Own or rent home is blank on the intake.',
    },
    {
      concept: 'business.contact',
      steps: [POLICYHOLDER],
      field: 'GiveEmail',
      name: 'Email address',
      path: 'applicant.email',
      optional: true,
      ignore: (r) => !r?.applicant?.email,
    },
    {
      concept: 'business.contact',
      steps: [POLICYHOLDER],
      field: 'GivePhoneNumber',
      name: 'Mobile phone number',
      path: 'applicant.phone',
      kind: 'phone',
    },
    {
      concept: 'quote.effective-date',
      steps: [POLICYHOLDER],
      field: 'GiveEffectiveDate',
      name: 'Coverage start date (keep default; fill today if empty)',
      kind: 'date',
      source: 'standard',
      tni: 'geico-pa.effective-date',
      trustPage: true,
      value: () => todayMmDdYyyy(),
    },
    {
      concept: 'owner.ssn',
      steps: [POLICYHOLDER],
      field: 'GiveSocialSecurityNumber',
      name: 'Social Security number (never filled)',
      ignore: true,
    },
    {
      concept: 'quote.disclosure',
      steps: [POLICYHOLDER],
      field: 'GiveCreditAcknowledgement.Yes',
      name: 'Consumer-report / credit disclosure acknowledgement (standard: checked)',
      kind: 'bool',
      source: 'standard',
      tni: 'geico-pa.acknowledgements',
      value: () => true,
    },
    // Vehicle Prefill interstitial: always select "Quote a different vehicle" (TNI standard)
    // and ignore all prefilled vehicle cards so Next auto-advances cleanly.
    {
      concept: 'quote.unit-entry',
      steps: [PREFILL],
      selector: 'input[type="checkbox"][value="AddVehicle"]',
      q: 'vehiclePrefillAdd',
      name: 'Quote a different vehicle (standard: checked)',
      kind: 'bool',
      source: 'standard',
      tni: 'geico-pa.vehicle-prefill',
      value: () => true,
    },
    {
      concept: 'quote.unit-entry',
      steps: [PREFILL],
      selector: 'input[type="checkbox"]',
      name: 'Vehicle Prefill prefilled vehicle cards (never selected)',
      kind: 'bool',
      ignore: true,
      every: true,
    },
  ];
}
