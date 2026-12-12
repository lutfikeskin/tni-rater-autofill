// @ts-check
import { otherNotes, HAZ_HAUL } from '../../util.js';
import { standardNo } from './standard-no.js';
import { disclosure, disclosureWarn } from './disclosure.js';

/** @import { CarrierRule } from '../../../types.js' */

// Underwriting questions TNI answers No (both sections), by the field names AmWINS uses.
// The second section's vehicle, MVR and conviction questions, and hazard exposure, have their own
// rules below.
// Keep both spellings and the page's question order. These keys are label patterns.
const UNDERWRITING_NO = {
  'subsidiary to other': 'underwriting.subsidiary',
  subsidiary: 'underwriting.subsidiary',
  'safety info': 'underwriting.safety-program',
  'other insurance': 'underwriting.other-insurance',
  'coverage denial': 'underwriting.coverage-denial',
  'past criminal activity': 'underwriting.criminal-activity',
  'criminal activity in past ?5 ?years': 'underwriting.criminal-activity',
  'code vo\\w*ation': 'underwriting.code-violation',
  'finacial default': 'underwriting.financial-default',
  'financial default': 'underwriting.financial-default',
  'finacial judgement': 'underwriting.financial-judgement',
  'financial judgement': 'underwriting.financial-judgement',
  trust: 'underwriting.trust',
  'other venture': 'underwriting.other-venture',
  'own drones': 'underwriting.drones',
  'hire other to operate drones': 'underwriting.drones',
  'use their auto': 'underwriting.use-their-auto',
  'vehicle maintenance program': 'underwriting.maintenance-program',
  'vehicle used by family': 'underwriting.family-use',
  'recruiting method': 'underwriting.driver-recruiting',
  'covered by wc': 'underwriting.workers-comp',
};
// Transporting hazardous material (TNI, 2026-10-26, W44-32), the maintainer: "Hazmat is always no,
// if its not specifically selected" (GEICO's W43-34 rule): the intake's Yes or No; blank is No (standard),
// unless the intake points to hazardous freight: its placard answer is Yes, or what they haul or a
// line of its notes names something that may be hazardous (Progressive's HAZ_HAUL: fuel, propane,
// chemicals…; "non-hazardous" and "no hazmat" don't count). Then it's the agent's, with the reason.
const hazNotesLine = (r) =>
  String(otherNotes(r) ?? '')
    .split('\n')
    .map((s) => s.trim())
    .find((s) => HAZ_HAUL.test(s))
    ?.slice(0, 80) ?? null;
const hazmatNote = (r) => {
  if (typeof r.operations.hazmat === 'boolean') return null;
  if (r.operations.hazPlacard === true)
    return "The intake says a hazardous material placard is required but doesn't say whether they haul hazardous material: answer it yourself.";
  const what = String(r.operations.whatHaul ?? '').trim();
  if (HAZ_HAUL.test(what))
    return `What they haul ("${what.slice(0, 60)}") may be hazardous material, but the intake doesn't answer the hazmat question: answer it yourself.`;
  const line = hazNotesLine(r);
  return line
    ? `The intake doesn't answer the hazmat question, and its notes say "${line}": answer it yourself.`
    : null;
};
const hazmat = (r) =>
  typeof r.operations.hazmat === 'boolean' ? r.operations.hazmat : hazmatNote(r) ? null : false;
const hazmatSource = (r) =>
  typeof r.operations.hazmat === 'boolean' ? 'intake' : hazmatNote(r) ? 'fact' : 'standard';
// General Information "hazard exposure" (storing, treating, discharging, applying, disposing or
// transporting hazardous material; TNI, 2026-10-26: answer to PR question, #188): Yes, the intake's
// answer, when the intake's hazmat answer is Yes. Otherwise TNI's standard No (2026-10-09), also when
// the box is blank and what they haul, the notes or the placard point to hazardous freight: that
// hand-off to the agent is the transporting question's alone. "Default all answers to No" answers it
// No first, so the Yes replaces that No; the standard No replaces nothing, as before.
const hazardExposure = (r) => r.operations.hazmat === true;

/** @type {CarrierRule[]} */
export const underwritingRules = [
  // --- Underwriting questions --------------------------------------------------------------------
  // TNI answers this section No (2026-10-09), also when the intake reports claims or leased
  // vehicles; hazardous material is the intake's answer, and blank is No unless the intake points
  // to hazardous freight (hazmat above; TNI, 2026-10-26, W44-32); hazard exposure is Yes when the
  // intake's hazmat is Yes (hazardExposure above; TNI, 2026-10-26: answer to PR question).
  ...[
    ['operations.non-owned-vehicles', 'Vehicles not owned', '^any vehicle not owned$'],
    ['underwriting.leased-to-others', 'Vehicles leased to others', '^vehicle leased$'],
    ['underwriting.mvr-verification', 'MVR verification', '^mvr verification$'],
    [
      'underwriting.unscheduled-vehicles',
      'Owned unscheduled vehicles',
      '^owned unscheduled vehicle$',
    ],
    [
      'underwriting.convictions',
      'Convictions / moving violations',
      '^convictions moving violations$',
    ],
  ].map(([concept, question, label]) =>
    standardNo(concept, 'amwins.underwriting-second', question, label),
  ),
  {
    concept: 'operations.hazmat',
    tni: 'amwins.hazmat',
    name: 'Hazardous material (standard: No unless the intake says otherwise)',
    label: '^transporting hazardous material$',
    kind: 'bool',
    path: 'operations.hazmat',
    source: hazmatSource,
    value: hazmat,
    note: hazmatNote,
  },
  // Hazard exposure: Yes when the intake's hazmat is Yes, otherwise No (hazardExposure above;
  // TNI, 2026-10-26: answer to PR question).
  {
    concept: 'underwriting.hazard-exposure',
    tni: 'amwins.hazard-exposure',
    name: "Underwriting: hazard exposure (standard: No; Yes when the intake's hazmat is Yes)",
    label: '^hazard exposure$',
    kind: 'bool',
    source: (r) => (hazardExposure(r) ? 'intake' : 'standard'),
    value: hazardExposure,
    replace: hazardExposure,
  },
  ...Object.entries(UNDERWRITING_NO).map(([pattern, concept]) =>
    standardNo(
      concept,
      'amwins.underwriting-general',
      `Underwriting: ${pattern.replace(/[?\\]/g, '')}`,
      `^${pattern}$`,
    ),
  ),
  // Foreign operations: No, also when the intake says the client takes loads to Canada
  // (operations.canadaLoads): hauling loads to Canada isn't foreign operations on AmWINS (TNI,
  // 2026-11-07, the maintainer; amwins.foreign-operations), so the rule reads nothing from the record.
  standardNo(
    'underwriting.foreign-operations',
    'amwins.foreign-operations',
    'Underwriting: foreign operations',
    '^foreign operations$',
  ),
  // Yes again after "Default all answers to No".
  {
    concept: 'underwriting.other-disclosures',
    tni: 'amwins.disclose',
    name: 'Other topics to disclose (standard: Yes)',
    label: '^other topic$',
    kind: 'bool',
    source: 'standard',
    value: () => true,
    replace: true,
  },
  {
    concept: 'underwriting.other-disclosures',
    name: 'Disclosure details (from the intake)',
    label: '^disclosure details$',
    source: 'derived',
    value: disclosure,
    warn: disclosureWarn,
  },
  // The declaration is the agent's to make.
  {
    concept: 'quote.declaration',
    selector: '#accept',
    name: 'Declaration',
    kind: 'bool',
    source: 'attestation',
    note: 'The declaration is yours. Then submit.',
  },
];
