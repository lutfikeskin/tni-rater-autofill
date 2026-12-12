// @ts-check
import {
  answerFields,
  derivedAnswer,
  standardAnswer,
  needsFact,
  notesOf,
} from '../../products/personal-auto/answers.js';
import { CURRENT_INS } from './steps.js';
import { geicoProviderChoice } from './providers.js';

/** @import { CarrierRule, ClientRecord } from '../../../types.js' */

const NO_INS_EXCEPTION_NOTES =
  /\b(deploy(?:ed|ment)|military|never\s+needed|haven'?t\s+needed|no\s+car|did\s+not\s+own\s+a\s+car)\b/i;

/**
 * Map intake `priorInsurance[0].insuredFor` to GEICO PA's 12 discrete tenure choices
 * (`Less than 1`, `1`..`10`, `11 or more`).
 * - Exact integer years, `< 1 year` / `< 12 months`, and `11+ years` map as `derived`.
 * - Closed year ranges (`1-3 years`, `3-5 years`, `1 to 3 years`) use the lower bound integer year
 *   (`standard`, `geico-pa.years-with-insurer`).
 * - Open-ended plus / over ranges (`5+ years`, `5+`, `over 5 years`, `more than 5 years`,
 *   `5 years or more`) use the first whole year above N (`N + 1`, capped at `11 or more`; `derived`
 *   when `N >= 11`, `standard` when `N < 11`).
 * - Month-to-year / month ranges starting under 12 months map to `Less than 1` (`derived` when
 *   upper bound < 12 months, `standard` when upper bound >= 12 months).
 * - Blank or unreadable strings stay with the agent (`fact`).
 * @param {string | null | undefined} raw
 * @returns {{ value: string | null, source: 'derived' | 'standard' | 'fact', note: string | null }}
 */
export function geicoPriorYearsChoice(raw) {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!s) return needsFact('Years with current auto insurer is blank on the intake.');
  const unmapped = () =>
    needsFact(`Years with current insurer "${raw}" couldn't be mapped — confirm on GEICO.`);
  const toYearsOption = (/** @type {number} */ yrs) => {
    if (yrs <= 0) return 'Less than 1';
    return yrs >= 11 ? '11 or more' : String(yrs);
  };

  if (
    /^(?:less\s+than\s+1|under\s+1|<\s*1)(?:\s*(?:years?|yrs?))?$|^0\s*(?:years?|yrs?)$/.test(s)
  ) {
    return derivedAnswer('Less than 1');
  }
  const ltMo = s.match(/^(?:less\s+than|under|<)\s*(\d+)\s*(?:months?|mos?)$/);
  if (ltMo) {
    const m = Number(ltMo[1]);
    if (m >= 1 && m <= 12) return derivedAnswer('Less than 1');
    return unmapped();
  }
  const mo = s.match(/^(\d+)\s*(?:months?|mos?)$/);
  if (mo) {
    const m = Number(mo[1]);
    if (m < 12) return derivedAnswer('Less than 1');
    if (m % 12 === 0) return derivedAnswer(toYearsOption(m / 12));
    return needsFact(`Years with current insurer "${raw}" isn't a whole year — confirm on GEICO.`);
  }
  const exactYr = s.match(/^(\d+)\s*(?:years?|yrs?)?$/);
  if (exactYr) {
    return derivedAnswer(toYearsOption(Number(exactYr[1])));
  }
  // The upper bound may be in years if the lower bound explicitly says months.
  const moRange = s.match(
    /^(\d+)\s*(months?|mos?)?\s*(?:[-–—]|to)\s*(\d+)\s*(months?|mos?|years?|yrs?)$/,
  );
  if (moRange) {
    const [, start, unit, end, endUnit] = moRange;
    const years = endUnit.startsWith('y');
    if (unit || !years) {
      const lo = Number(start);
      const hi = Number(end) * (years ? 12 : 1);
      if (lo > hi || lo >= 12) return unmapped();
      return hi < 12 ? derivedAnswer('Less than 1') : standardAnswer('Less than 1');
    }
  }
  const yrRange = s.match(/^(\d+)\s*(?:years?|yrs?)?\s*(?:[-–—]|to)\s*(\d+)\s*(?:years?|yrs?)$/);
  if (yrRange) {
    const lo = Number(yrRange[1]);
    const hi = Number(yrRange[2]);
    if (lo <= hi) {
      return standardAnswer(toYearsOption(lo));
    }
    return unmapped();
  }
  const openYr = s.match(
    /^(?:(\d+)\s*\+\s*(?:years?|yrs?)?|(?:(?:over|more\s+than)\s+|>\s*)(\d+)\s*(?:years?|yrs?)|(\d+)\s*(?:years?|yrs?)\s+or\s+more|(\d+)\s+or\s+more(?:\s*(?:years?|yrs?))?)$/,
  );
  if (openYr) {
    const n = Number(openYr[1] ?? openYr[2] ?? openYr[3] ?? openYr[4]);
    return { value: toYearsOption(n + 1), source: n >= 11 ? 'derived' : 'standard', note: null };
  }
  return unmapped();
}

const PRIOR_BI_CHOICES = /** @type {const} */ ([
  [/^\$?25k?\/\$?50k?$/i, '$25,000/$50,000'],
  [/^\$?50k?\/\$?100k?$/i, '$50,000/$100,000'],
  [/^\$?100k?\/\$?200k?$/i, '$100,000/$200,000'],
  [/^\$?100k?\/\$?300k?$/i, '$100,000/$300,000'],
  [/^\$?300k?\/\$?300k?$/i, '$300,000/$300,000'],
  [
    /^\$?(?:250k?\/\$?500k?|500k?\s*csl|750k?\s*csl|1,?000,?000\s*csl)$/i,
    '$250,000/$500,000 or higher',
  ],
]);

// Options excluded when picking the lowest Current BI limit for intake "State Minimum" /
// "State Minimum or less" if GEICO does not list a "State Minimum" option.
const PRIOR_BI_STATE_MIN_NOT =
  "^(?:please\\s+select|select|choose|(?:i(?:['’]?m|\\s+am)\\s+)?not\\s+sure|(?:i\\s+)?(?:don['’]?t|do\\s+not)\\s+know|none|unknown|other|i\\s+decline)$";

/**
 * Map intake `priorInsurance[0].limit` to GEICO PA's current BI limit dropdown.
 * - Exact split limits (`$25k/$50k`..`$300k/$300k`, `$250k/$500k`+, `$500k+ CSL`) map as `derived` (`kind: 'choice'`).
 * - `"State Minimum"` / `"State Minimum or less"` (`/^state\s*min/i`) uses `kind: 'pick-not'`
 *   (`source: 'standard'`, `tni: 'geico-pa.prior-bi-state-min'`): prefers `"State Minimum"` if
 *   offered, otherwise picks the lowest non-placeholder, non-unsure option (e.g. `$25,000/$50,000`).
 * - Blank or unmappable values (e.g. `"Other"`, ambiguous CSL) stay with the agent (`fact`).
 * - GEICO's prefilled selection is kept when present (rule omits `replace: true`).
 * @param {string | null | undefined} limit
 * @returns {{ kind: 'choice' | 'pick-not', value: string | { not: string, prefer: string } | null, source: 'derived' | 'standard' | 'fact', note: string | null }}
 */
export function geicoPriorBiChoice(limit) {
  const s = String(limit ?? '').trim();
  if (!s)
    return {
      kind: 'choice',
      ...needsFact('Current bodily injury limits are blank on the intake.'),
    };
  if (/^state\s*min/i.test(s)) {
    return {
      kind: 'pick-not',
      value: { not: PRIOR_BI_STATE_MIN_NOT, prefer: '^state\\s*min' },
      source: 'standard',
      note: null,
    };
  }
  const match = PRIOR_BI_CHOICES.find(([pattern]) => pattern.test(s));
  if (match) return { kind: 'choice', ...derivedAnswer(match[1]) };
  return {
    kind: 'choice',
    ...needsFact(
      `Current BI limit "${s}" doesn't map unambiguously to GEICO's split limits — confirm on screen.`,
    ),
  };
}

/**
 * Derive "Have you had insurance within the last 30 days?" when `currentlyInsured === false` and
 * the intake provides a valid prior expiration date (`MM/DD/YYYY`).
 * @param {string | null | undefined} exp
 * @param {Date} [today]
 * @returns {{ value: 'Yes' | 'No' | null, source: 'derived' | 'fact', note: string | null }}
 */
export function hadInsuranceLast30Days(exp, today = new Date()) {
  const s = String(exp ?? '').trim();
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m)
    return needsFact('Confirm whether the client had auto insurance within the last 30 days.');
  const mo = Number(m[1]),
    da = Number(m[2]),
    yr = Number(m[3]);
  const expUtc = new Date(Date.UTC(yr, mo - 1, da));
  if (
    expUtc.getUTCFullYear() !== yr ||
    expUtc.getUTCMonth() !== mo - 1 ||
    expUtc.getUTCDate() !== da
  ) {
    return needsFact(
      `Prior expiration "${s}" is not a valid calendar date — confirm last-30-days coverage.`,
    );
  }
  const nowUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const diffDays = Math.round((nowUtc - expUtc.getTime()) / 86_400_000);
  if (diffDays < 0)
    return needsFact(
      `Prior expiration "${s}" is in the future while currently insured is No — confirm last-30-days coverage.`,
    );
  return derivedAnswer(diffDays <= 30 ? 'Yes' : 'No');
}

/**
 * "When does your auto policy expire?" (`GivePolicyExpiration`, a text box on Current Insurance,
 * asked with a current policy): the intake's prior expiration as a full date, `MM/DD/YYYY` (the
 * intake reader writes a readable date so: shared/parse.js toDate). Anything else is the agent's,
 * with what the intake says: no date, a month alone ("03/2027": GEICO needs the day too, the agent's
 * report of 2026-12-01), a text that isn't a date, or a date already past (a current policy hasn't
 * expired). W50-05 (approved 2026-12-03).
 * @param {string | null | undefined} exp
 * @param {Date} [today]
 * @returns {{ value: string | null, source: 'intake' | 'fact', note: string | null }}
 */
export function policyExpiration(exp, today = new Date()) {
  const s = String(exp ?? '').trim();
  if (!s)
    return needsFact(
      'The intake has no expiration date for the current policy: enter it yourself (GEICO needs the full date).',
    );
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const at = m ? new Date(Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2]))) : null;
  if (!m || !at || at.getUTCMonth() !== Number(m[1]) - 1 || at.getUTCDate() !== Number(m[2])) {
    return needsFact(
      `The intake's expiration "${s.slice(0, 40)}" isn't a full date: enter the day, month and year the current policy expires yourself.`,
    );
  }
  if (at.getTime() < Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) {
    return needsFact(
      `The intake's expiration ${s} has already passed, though the client is currently insured: enter the current policy's expiration yourself.`,
    );
  }
  return { value: s, source: 'intake', note: null };
}

/** @returns {CarrierRule[]} */
export function currentInsuranceRules() {
  const prior = (/** @type {ClientRecord} */ r) => r?.priorInsurance?.[0] ?? null;
  const noInsFlag = (/** @type {ClientRecord} */ r) => NO_INS_EXCEPTION_NOTES.test(notesOf(r));
  return [
    {
      concept: 'prior.currently-insured',
      steps: [CURRENT_INS],
      field: 'GiveCurrentAutoInsuranceStatus',
      name: 'Do you currently have auto insurance?',
      kind: 'choice',
      source: (r) => {
        const cur = prior(r)?.currentlyInsured;
        if (cur === true) return 'derived';
        if (cur === false && !noInsFlag(r)) return 'derived';
        return 'fact';
      },
      value: (r) => {
        const cur = prior(r)?.currentlyInsured;
        if (cur === true) return 'Yes';
        if (cur === false && !noInsFlag(r)) return 'No';
        return null;
      },
      note: (r) => {
        const cur = prior(r)?.currentlyInsured;
        if (cur === true) return null;
        if (cur === false && !noInsFlag(r)) return null;
        if (cur === false)
          return 'Notes mention military deployment or not needing insurance — confirm Current Insurance status.';
        return 'Currently insured is blank on the intake.';
      },
    },
    {
      concept: 'prior.carrier',
      steps: [CURRENT_INS],
      field: 'GiveCurrentAutoInsuranceProvider',
      name: 'Current auto insurance provider',
      kind: 'choice',
      tni: 'geico-pa.prior-provider',
      ignore: (r) => prior(r)?.currentlyInsured === false,
      ...answerFields((r) => geicoProviderChoice(prior(r)?.carrier)),
    },
    {
      concept: 'prior.carrier',
      steps: [CURRENT_INS],
      field: 'GivePreviousAutoInsuranceProvider',
      name: 'Prior auto insurance provider',
      kind: 'choice',
      tni: 'geico-pa.prior-provider',
      ignore: (r) => prior(r)?.currentlyInsured === true,
      ...answerFields((r) => geicoProviderChoice(prior(r)?.carrier)),
    },
    {
      concept: 'prior.tenure',
      steps: [CURRENT_INS],
      field: 'GiveYearsWithCurrentAutoInsurer',
      name: 'Years with current auto provider',
      kind: 'choice',
      tni: 'geico-pa.years-with-insurer',
      ignore: (r) => prior(r)?.currentlyInsured === false,
      ...answerFields((r) => geicoPriorYearsChoice(prior(r)?.insuredFor)),
    },
    // Current BI limits: omit `replace: true` so GEICO's 3rd-party prefilled limit is preserved.
    {
      concept: 'prior.limit',
      steps: [CURRENT_INS],
      field: 'GiveCurrentBodilyInjuryLimits',
      name: 'Current bodily injury limits',
      tni: 'geico-pa.prior-bi-state-min',
      kind: (r) => geicoPriorBiChoice(prior(r)?.limit).kind,
      ignore: (r) => prior(r)?.currentlyInsured === false,
      ...answerFields((r) => geicoPriorBiChoice(prior(r)?.limit)),
    },
    {
      concept: 'prior.expiration',
      steps: [CURRENT_INS],
      field: 'GivePolicyExpiration',
      ask: 'When does your auto policy expire?',
      path: 'priorInsurance[0].expiration',
      name: "Current policy expiration (the intake's full date)",
      kind: 'date',
      ignore: (r) => prior(r)?.currentlyInsured === false,
      ...answerFields((r) => policyExpiration(prior(r)?.expiration)),
    },
    {
      concept: 'prior.lapse-30-days',
      steps: [CURRENT_INS],
      field: 'YesNoLastThirtyDays',
      name: 'Had insurance within the last 30 days?',
      kind: 'choice',
      ignore: (r) => prior(r)?.currentlyInsured === true,
      ...answerFields((r) => hadInsuranceLast30Days(prior(r)?.expiration)),
    },
  ];
}
