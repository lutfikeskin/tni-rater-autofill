// @ts-check
import { zipValue } from '../../shared/address.js';
import {
  priorBoxValue,
  priorBoxIgnored,
  priorBoxSource,
  priorBoxNote,
} from '../../answers/insurance.js';
import { priorLimitAliases } from './insurance.js';
import { TRAILER_PAGES } from './ownership.js';
import { hazPlacardNote, hazPlacard, hazPlacardSource } from './attestations.js';

/** @import { CarrierRule } from '../../../types.js' */

// A small, reviewed label fallback for practice layouts and carrier redraws that omit a Duck
// Creek question id. Keep optional contact fields and unvalidated GL out of this list.
/** @type {CarrierRule[]} */
export const SAFE_LABEL_RULES = [
  {
    concept: 'driver.name',
    path: 'drivers[].first',
    label: '^(driver )?first name$',
    not: 'business|company|agent|producer',
  },
  {
    concept: 'driver.name',
    path: 'drivers[].last',
    label: '^(driver )?last name$',
    not: 'business|company|agent|producer',
  },
  { concept: 'driver.dob', path: 'drivers[].dob', label: 'birth|\\bdob\\b' },
  {
    concept: 'driver.license-state',
    path: 'drivers[].licenseState',
    label: '(driver.?s? )?(license|licence|dl) state|state of (the )?(license|licence|dl)',
  },
  {
    concept: 'driver.license-number',
    path: 'drivers[].licenseNumber',
    label: '(driver.?s? )?(license|licence|dl) (number|no|num|id)',
    not: 'state|year|date|status|type|class|cdl',
  },
  // VIN lookup owns these read-only values. Verify them against the intake when present, never
  // type over the server-decoded result.
  {
    concept: 'vehicle.year',
    path: 'vehicles[].year',
    label: '^(vehicle |model |truck )?year$',
    not: 'trailer',
    verifyOnly: true,
    notPages: TRAILER_PAGES,
  },
  {
    concept: 'vehicle.make',
    path: 'vehicles[].make',
    label: '^(vehicle |truck )?make$',
    not: 'trailer',
    verifyOnly: true,
    notPages: TRAILER_PAGES,
  },
  {
    concept: 'vehicle.model',
    path: 'vehicles[].model',
    label: '^(vehicle |truck )?model$',
    not: 'trailer|year',
    verifyOnly: true,
    notPages: TRAILER_PAGES,
  },
  {
    concept: 'vehicle.vin',
    path: 'vehicles[].vin',
    label: '\\bvin\\b|vehicle identification',
    not: 'trailer',
    notPages: TRAILER_PAGES,
  },
  {
    concept: 'vehicle.value',
    path: 'vehicles[].value',
    label: 'stated (value|amount)|(vehicle|truck|unit) value|actual cash value|cost new|^value$',
    not: 'trailer|cargo|equipment',
    notPages: TRAILER_PAGES,
  },
  {
    concept: 'business.address',
    path: 'garaging.street',
    control: 'text',
    label: '(street|garaging|mailing|physical|business)? ?address( line)?( 1)?$|^street',
    not: 'e ?mail|web|\\bip\\b|2|city|state|zip',
  },
  {
    concept: 'business.address',
    path: 'garaging.unit',
    label: 'address (line )?2|\\bapt\\b|apartment|suite|\\bunit (number|no)\\b|^unit$',
    ignore: (r) => !r.garaging?.unit,
  },
  { concept: 'business.address', path: 'garaging.city', label: '\\bcity\\b' },
  {
    concept: 'business.address',
    path: 'garaging.zip',
    label: '\\bzip|postal',
    source: 'derived',
    value: zipValue,
  },
  {
    concept: 'operations.radius',
    path: 'operations.radius',
    label: 'radius|miles from (garag|home)',
  },
  {
    concept: 'operations.hazmat-placard',
    path: 'operations.hazPlacard',
    label: 'placard',
    kind: 'bool',
    source: hazPlacardSource,
    tni: 'general.hazmat-placard',
    value: hazPlacard,
    note: hazPlacardNote,
  },
  { concept: 'operations.personal-use', path: 'operations.personalUse', label: 'personal use' },
  {
    concept: 'coverage.liability',
    path: 'coverage.autoLiabLimit',
    label:
      '(auto |bodily injury |combined single |csl )?liability limit|^bi limit|combined single limit',
    not: 'general|cargo',
  },
  {
    concept: 'prior.limit',
    path: 'priorInsurance[0].limit',
    label: '(prior|current|previous).*liability.*limit',
    clientFact: true,
    source: priorBoxSource,
    value: priorBoxValue('limit'),
    choiceAliases: priorLimitAliases,
    ignore: priorBoxIgnored,
    note: (r) => priorBoxNote(r, 'limit'),
  },
  {
    concept: 'prior.expiration',
    path: 'priorInsurance[0].expiration',
    label: '(prior|current|previous).*expir|policy expiration',
    clientFact: true,
    source: priorBoxSource,
    value: priorBoxValue('expiration'),
    ignore: priorBoxIgnored,
    note: (r) => priorBoxNote(r, 'expiration'),
  },
  {
    concept: 'coverage.fire-theft',
    tni: 'progressive.fire-theft',
    name: 'Fire / theft additional coverage (standard: Not selected)',
    label: 'fire\\s*/?\\s*theft',
    kind: 'choice',
    source: 'standard',
    value: () => 'Not selected',
  },
];

// A page's questions (its pageName): each question is looked for on its own page only, so "City" on
// Business Owner Info and on NoHit are two questions, and a page's label rules stay on it.
/** @param {string | string[]} page @param {CarrierRule[]} rules @returns {CarrierRule[]} */
export const onPage = (page, rules) => rules.map((rule) => ({ page, ...rule }));
