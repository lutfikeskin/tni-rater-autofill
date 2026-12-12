// @ts-check
import { streetLine, streetParts, zipValue } from '../../shared/address.js';
import {
  answerFields,
  dashedPhone,
  insuredDriver,
  recentlyMoved,
  stateFullName,
} from '../../products/personal-auto/answers.js';
import { ignoredOn, QUOTE_STEPS, nameRules } from './controls.js';

/** @import { CarrierRule } from '../../../types.js' */

const NI = 'NamedInsured_Embedded_Questions_List_';

/** @returns {CarrierRule[]} */
export function namedInsuredRules() {
  const leaveAlone = ignoredOn('Named Insured');
  return [
    leaveAlone('quote.agency', `#${NI}AgentCode`, 'PGR Agent Code (preserve prefilled)'),
    leaveAlone('quote.agency', `#${NI}QuoteOrigin`, 'Quote Origin (preserve prefilled)'),
    {
      concept: 'quote.navigation',
      steps: QUOTE_STEPS,
      selector: 'input[type="checkbox"][aria-labelledby="helpTextToggleLabel"]',
      name: 'Keyboard access toggle',
      kind: 'bool',
      ignore: true,
    },
    ...nameRules('owner.name', 'Named Insured', `#${NI}`, 'Named insured ', insuredDriver),
    {
      concept: 'owner.dob',
      steps: ['Named Insured'],
      selector: `#${NI}DateOfBirth`,
      name: 'Named insured date of birth',
      kind: 'date',
      source: 'derived',
      value: (r) => insuredDriver(r)?.dob ?? null,
    },
    {
      concept: 'driver.gender',
      steps: ['Named Insured'],
      selector: `#${NI}Gender`,
      name: 'Named insured gender',
      kind: 'choice',
      source: (r) => (/^(male|female)$/i.test(insuredDriver(r)?.gender ?? '') ? 'derived' : 'fact'),
      value: (r) =>
        /^(male|female)$/i.test(insuredDriver(r)?.gender ?? '') ? insuredDriver(r)?.gender : null,
      note: (r) =>
        /^(male|female)$/i.test(insuredDriver(r)?.gender ?? '')
          ? null
          : `Named insured gender "${insuredDriver(r)?.gender ?? 'blank'}" must be chosen by the agent.`,
    },
    {
      concept: 'business.contact',
      steps: ['Named Insured'],
      selector: `#${NI}PrimaryEmailAddress`,
      name: 'Customer email',
      path: 'applicant.email',
      optional: true,
    },
    {
      concept: 'business.contact',
      steps: ['Named Insured'],
      selector: '#NamedInsured_PhoneNumbers_List_0_Embedded_Questions_List_PhoneType',
      name: 'Phone type (standard: Cell)',
      kind: 'choice',
      source: 'standard',
      tni: 'progressive-pa.phone-type',
      value: (r) => (r?.applicant?.phone ? 'Cell' : null),
      ignore: (r) => !r?.applicant?.phone,
    },
    {
      concept: 'business.contact',
      steps: ['Named Insured'],
      selector: '#NamedInsured_PhoneNumbers_List_0_Embedded_Questions_List_PhoneNumber',
      name: 'Customer phone number',
      path: 'applicant.phone',
      kind: 'phone',
      source: 'derived',
      value: (r) => dashedPhone(r?.applicant?.phone),
    },
    {
      concept: 'business.address',
      steps: ['Named Insured'],
      selector: `#${NI}MailingAddress`,
      name: 'Mailing address line 1 (with suggestion)',
      path: 'garaging.street',
      kind: 'address-suggest',
      source: 'derived',
      value: (r) => streetLine(r),
      fallback: (r) => streetParts(r).street,
      checkNumber: true,
    },
    {
      concept: 'business.address',
      steps: ['Named Insured'],
      selector: `#${NI}ApartmentUnit`,
      name: 'Mailing address line 2',
      path: 'garaging.unit',
      optional: true,
      source: 'derived',
      value: (r) => streetParts(r).unit || null,
      ignore: (r) => !streetParts(r).unit,
    },
    {
      concept: 'business.address',
      steps: ['Named Insured'],
      selector: `#${NI}City`,
      name: 'Mailing city',
      path: 'garaging.city',
    },
    {
      concept: 'business.address',
      steps: ['Named Insured'],
      selector: `#${NI}State`,
      name: 'Mailing state',
      kind: 'choice',
      source: 'derived',
      value: (r) => stateFullName(r?.garaging?.state),
    },
    {
      concept: 'business.address',
      steps: ['Named Insured'],
      selector: `#${NI}ZipCode`,
      name: 'Mailing ZIP code',
      path: 'garaging.zip',
      source: 'derived',
      value: zipValue,
    },
    {
      concept: 'business.address',
      steps: ['Named Insured'],
      selector: `#${NI}MailingZipType`,
      name: 'P.O. Box or Military Address checkbox',
      kind: 'bool',
      ignore: true,
    },
    {
      concept: 'residence.moved',
      steps: ['Named Insured'],
      selector: `#${NI}RecentlyMoved`,
      name: 'Has the insured moved in the last 2 months?',
      kind: 'choice',
      tni: 'progressive-pa.recently-moved',
      ...answerFields(recentlyMoved),
    },
    {
      concept: 'quote.disclosure',
      steps: ['Named Insured'],
      selector: `#${NI}DisclosureProvided`,
      name: 'Disclosure read or provided (standard: Yes)',
      kind: 'choice',
      source: 'standard',
      tni: 'progressive-pa.disclosure',
      value: () => 'Yes',
    },
  ];
}
