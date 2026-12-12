// @ts-check
import { notesOf } from '../../products/personal-auto/answers.js';
import { GROUPS } from './steps.js';

/** @import { CarrierRule, ClientRecord } from '../../../types.js' */

const GROUP_ORG_NOTES =
  /\b(berkshire|boatus|boat\s*u\.?s\.?|alumni|chamber\s+of\s+commerce|naacp|seiu|fraternity|sorority|honor\s+society|navy\s+league|realtors?\s+assoc|teachers?\s+assoc|nurses?\s+assoc|firefighters?\s+assoc|peace\s+officers?)\b/i;

/** @returns {CarrierRule[]} */
export function groupsRules() {
  const hasGroupNote = (/** @type {ClientRecord} */ r) => GROUP_ORG_NOTES.test(notesOf(r));
  return [
    {
      concept: 'quote.groups-affiliations',
      steps: [GROUPS],
      field: 'GiveSponsoredMarketing',
      name: 'Groups or Organizations',
      kind: 'choice',
      tni: 'geico-pa.groups',
      source: (r) => (hasGroupNote(r) ? 'fact' : 'standard'),
      value: (r) => (hasGroupNote(r) ? null : 'Not a member of any of these organizations'),
      note: (r) =>
        hasGroupNote(r)
          ? 'Notes mention an organization or affiliation — confirm Groups or Organizations.'
          : null,
    },
  ];
}
