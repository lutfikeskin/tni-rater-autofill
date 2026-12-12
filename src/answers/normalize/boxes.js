// @ts-check
import { noPriorInsurance, noProofOfPrior } from '../../util.js';
import { toDate, toPhone } from '../../shared/parse.js';
import { cargoChecks } from './cargo.js';
import { nonTruckingAnswer, ntlNoDotFilings } from './liability.js';
import { numberBoxSaysNo, OTHER_LIMIT } from './edit.js';
import {
  priorQuotedChecks,
  priorPersonalAutoNotes,
  priorIncompleteChecks,
  priorExpiredChecks,
} from './prior.js';
import {
  unitWho,
  driverName,
  unitName,
  chk,
  birthChecks,
  nameChecks,
  cdlChecks,
  vinChecks,
  validUnitYear,
} from './row-checks.js';
/** @import { ClientRecord } from '../../../types.js' */

// A box's own checks, run again on the value the agent corrected it to (the maintainer,
// 2026-11-07, answer 2 on PR #367): a value now valid retires the check, one still invalid keeps it
// (in its new words). Each entry: the edited paths it is for (`match`, its groups passed on), the
// checks it owns (`codes`, on the paths `at` gives), and the checks for the record as corrected.
// Not for an answer derived from another one (ownership, years in business, the miles): an agent's
// value there keeps its checks as they are (answer 3), as for a later edit of its source. The
// garaging address's checks are about how the whole address was split, not one box's value, and
// stay the agent's to confirm. Some checks are shared with normalizeIntake. A test runs the same values
// through both and holds them to the same checks in the same words (test/normalize.test.mjs).

/** @typedef {{ match: RegExp, codes: string[], at?: (m: RegExpMatchArray) => string, run: (record: ClientRecord, m: RegExpMatchArray, ctx: { year: number, rows?: object }) => object[] }} BoxCheck */

// A pair such as first and last name owns checks on both boxes in the row.
/**
 * @typedef {{ first?: string | null, last?: string | null, dob?: string | null, licenseNumber?: string | null,
 *   licenseState?: string | null, cdl?: boolean | null, cdlYear?: number | string | null }} CheckedDriver
 * @typedef {(key: string) => string} RowPath
 */
/**
 * @param {RegExp} match
 * @param {string[]} codes
 * @param {(driver: CheckedDriver, name: string, path: RowPath, year: number) => object[]} validate
 * @param {boolean} [pair]
 * @returns {BoxCheck}
 */
function driverBox(match, codes, validate, pair = false) {
  return {
    match,
    codes,
    at: (m) => (pair ? `drivers[${m[1]}].` : m[0]),
    run(record, m, { year, rows }) {
      const { i, n, p } = unitWho('drivers', Number(m[1]), rows);
      const driver = record.drivers?.[i];
      if (!driver) return [];
      return validate(driver, driverName(driver, n), p, year);
    },
  };
}

/**
 * @typedef {{ year?: number | string | null, type?: string | null, vin?: string | null,
 *   value?: number | string | null }} CheckedUnit
 */
/**
 * @param {RegExp} match
 * @param {string[]} codes
 * @param {(unit: CheckedUnit, name: string, path: RowPath, year: number, label: string) => object[]} validate
 * @returns {BoxCheck}
 */
function unitBox(match, codes, validate) {
  return {
    match,
    codes,
    at: (m) => m[0],
    run(record, m, { year, rows }) {
      const { list, i, n, p } = unitWho(m[1], Number(m[2]), rows);
      const unit = record[list]?.[i];
      if (!unit) return [];
      const label = list === 'vehicles' ? 'Vehicle' : 'Trailer';
      return validate(unit, unitName(unit, label, n), p, year, label);
    },
  };
}

/** @type {BoxCheck[]} */
export const BOX_CHECKS = [
  {
    match: /^claims\.text$/,
    codes: ['claims.blank'],
    run: (r) =>
      r.claims?.text ? [] : [chk('claims.blank', 'claims.text', 'Claims question left blank.')],
  },
  {
    match: /^applicant\.fein$/,
    codes: ['fein.invalid', 'fein.none'],
    run: (r) => {
      const v = r.applicant?.fein;
      if (v == null || String(v).replace(/\D/g, '').length === 9) return [];
      if (/^no\.?$/i.test(String(v).trim()))
        return [
          {
            code: 'fein.none',
            path: 'applicant.fein',
            level: 'info',
            msg: `FEIN "${v}": no FEIN.`,
          },
        ];
      return [chk('fein.invalid', 'applicant.fein', `"${v}" should be 9 digits.`)];
    },
  },
  {
    match: /^applicant\.yearEstablished$/,
    codes: ['year-established.invalid'],
    run: (r, m, { year }) => {
      const v = r.applicant?.yearEstablished;
      return v == null || (Number.isInteger(v) && v >= 1900 && v <= year)
        ? []
        : [
            chk(
              'year-established.invalid',
              'applicant.yearEstablished',
              `"${v}" isn't a valid year.`,
            ),
          ];
    },
  },
  {
    match: /^applicant\.phone$/,
    codes: ['phone.invalid'],
    run: (r) => {
      const v = r.applicant?.phone;
      return v == null || toPhone(v)
        ? []
        : [chk('phone.invalid', 'applicant.phone', `"${v}" isn't a 10-digit US number.`)];
    },
  },
  {
    match: /^applicant\.email$/,
    codes: ['email.invalid'],
    run: (r) => {
      const v = r.applicant?.email;
      return v == null || /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(String(v))
        ? []
        : [chk('email.invalid', 'applicant.email', `"${v}" looks malformed.`)];
    },
  },
  // The USDOT or MC number: digits (after a USDOT, DOT, MC or MX before them), 1 to 8 of them.
  {
    match: /^applicant\.(dot|mc)$/,
    codes: ['id.invalid'],
    at: (m) => `applicant.${m[1]}`,
    run: (r, m) => {
      const v = r.applicant?.[m[1]];
      if (v == null || numberBoxSaysNo(v)) return [];
      const digits = String(v)
        .replace(/^(us\s*dot|dot|mc|mx)\b/i, '')
        .replace(/\D/g, '');
      return /^\d{1,8}$/.test(digits)
        ? []
        : [chk('id.invalid', `applicant.${m[1]}`, `"${v}" isn't a valid number.`)];
    },
  },
  // (The form's "NEW" read as 0 years is the intake's: its note is retired by the agent's years.)
  {
    match: /^applicant\.yearsExperience$/,
    codes: ['years-experience.invalid', 'years-experience.new'],
    run: (r) => {
      const v = r.applicant?.yearsExperience;
      return v == null || Number.isInteger(v)
        ? []
        : [chk('years-experience.invalid', 'applicant.yearsExperience', `"${v}" isn't a number.`)];
    },
  },
  driverBox(
    /^drivers\[(\d+)\]\.dob$/,
    ['dob.invalid', 'dob.missing', 'dob.unusual-age'],
    (d, who, p, year) => birthChecks(d.dob, toDate(d.dob), who, p('dob'), year),
  ),
  driverBox(/^drivers\[(\d+)\]\.licenseNumber$/, ['license.missing'], (d, who, p) => {
    if (d.licenseNumber != null) return [];
    return [chk('license.missing', p('licenseNumber'), `${who}: no driver's license number.`)];
  }),
  driverBox(/^drivers\[(\d+)\]\.licenseState$/, ['license-state.missing'], (d, who, p) => {
    if (d.licenseState) return [];
    return [chk('license-state.missing', p('licenseState'), `${who}: no license state.`)];
  }),
  driverBox(
    /^drivers\[(\d+)\]\.(first|last)$/,
    ['name.missing-part', 'name.multi-word-first'],
    nameChecks,
    true,
  ),
  driverBox(
    /^drivers\[(\d+)\]\.(cdl|cdlYear)$/,
    ['cdl-year.missing', 'cdl-year.without-cdl', 'cdl.blank-with-year'],
    cdlChecks,
    true,
  ),
  unitBox(/^(vehicles|trailers)\[(\d+)\]\.year$/, ['vehicle-year.invalid'], (u, what, p, year) => {
    if (u.year == null || validUnitYear(u.year, year)) return [];
    return [
      chk('vehicle-year.invalid', p('year'), `${what}: year "${u.year}" doesn't look right.`),
    ];
  }),
  unitBox(/^(vehicles|trailers)\[(\d+)\]\.value$/, ['vehicle-value.invalid'], (u, what, p) => {
    if (u.value == null || typeof u.value === 'number') return [];
    return [
      chk(
        'vehicle-value.invalid',
        p('value'),
        `${what}: value "${u.value}" isn't a dollar amount.`,
      ),
    ];
  }),
  unitBox(/^(vehicles|trailers)\[(\d+)\]\.vin$/, ['vin.invalid', 'vin.missing'], (u, what, p) =>
    vinChecks(u.vin, what, p('vin')),
  ),
  unitBox(
    /^(vehicles|trailers)\[(\d+)\]\.type$/,
    ['vehicle-type.missing'],
    (u, what, p, year, label) => {
      if (u.type) return [];
      return [
        chk(
          'vehicle-type.missing',
          p('type'),
          `${what}: ${label.toLowerCase()} type not selected.`,
        ),
      ];
    },
  ),
  {
    match: /^operations\.(usesEld|eldBrand)$/,
    codes: ['eld-brand.missing'],
    run: (r) =>
      r.operations?.usesEld && !r.operations.eldBrand
        ? [chk('eld-brand.missing', 'operations.eldBrand', 'Uses an ELD but brand not given.')]
        : [],
  },
  {
    match: /^operations\.(filingsRequired|filingsWhich)$/,
    codes: ['filings-which.missing'],
    run: (r) =>
      r.operations?.filingsRequired && !r.operations.filingsWhich && !ntlNoDotFilings(r)
        ? [
            chk(
              'filings-which.missing',
              'operations.filingsWhich',
              'Needs filings but did not say which.',
            ),
          ]
        : [],
  },
  {
    match: /^coverage\.(cargo|cargoLimit|cargoDeductible)$/,
    codes: ['cargo-limit.missing', 'cargo-limit.implausible', 'cargo-deductible.missing'],
    // The agent's own amounts: the box as written no longer says them, so it isn't quoted.
    run: (r) =>
      cargoChecks({ ...r.coverage, cargoAsWritten: null }).map(([code, path, msg]) =>
        chk(code, path, msg),
      ),
  },
  {
    match: /^coverage\.(autoLiability|autoLiabLimit)$/,
    codes: ['auto-limit.missing', 'auto-limit.other'],
    run: (r) => {
      const v = String(r.coverage?.autoLiabLimit ?? '').trim();
      if (OTHER_LIMIT.test(v))
        return [
          chk(
            'auto-limit.other',
            'coverage.autoLiabLimit',
            `Auto liability limit says "${v}", with no amount: enter the limit yourself.`,
          ),
        ];
      return (r.coverage?.autoLiability === 'Yes' ||
        nonTruckingAnswer(r.coverage?.autoLiability)) &&
        !v
        ? [
            chk(
              'auto-limit.missing',
              'coverage.autoLiabLimit',
              'Wants auto liability but no limit chosen.',
            ),
          ]
        : [];
    },
  },
  {
    match: /^coverage\.(gl|glLimit)$/,
    codes: ['gl-limit.missing'],
    run: (r) =>
      r.coverage?.gl && !r.coverage.glLimit
        ? [
            chk(
              'gl-limit.missing',
              'coverage.glLimit',
              'No GL limit. TNI default is $1M/$2M: confirm with the client.',
            ),
          ]
        : [],
  },
  // The current policy's expiration: a date, and whether it has expired (priorExpiredChecks).
  {
    match: /^priorInsurance\[0\]\.expiration$/,
    codes: ['prior-expiration.invalid', 'prior-expiration.expired'],
    run: (r) => {
      const prior = r.priorInsurance?.[0];
      if (!prior || prior.expiration == null) return [];
      if (!toDate(prior.expiration))
        return [
          chk(
            'prior-expiration.invalid',
            'priorInsurance[0].expiration',
            `Current policy expiration "${prior.expiration}" isn't a valid date.`,
          ),
        ];
      return noPriorInsurance(prior) ? [] : priorExpiredChecks(r, prior);
    },
  },
  // The current policy's boxes together (and the application date, which says whether it has
  // expired): the boxes left blank, and whether proof of prior insurance is still assumed (review
  // of PR #367, CodeRabbit). A policy no box of which is filled any more, or "no prior" / "NO POP", has none.
  {
    match: /^priorInsurance\[0\]\.(type|carrier|limit|expiration)$|^applicant\.applicationDate$/,
    codes: ['prior.incomplete'],
    at: () => 'priorInsurance[0]',
    run: (r) => {
      const prior = r.priorInsurance?.[0];
      if (
        !prior ||
        noPriorInsurance(prior) ||
        noProofOfPrior(prior) ||
        !(prior.type || prior.carrier || prior.limit || prior.expiration)
      )
        return [];
      return priorIncompleteChecks(r, prior);
    },
  },
  // With a carrier the panel quotes: a current commercial auto policy (quotedCarrierPolicy reads the
  // carrier, the type and whether it has expired).
  {
    match: /^priorInsurance\[0\]\.(type|carrier|limit|expiration)$|^applicant\.applicationDate$/,
    codes: ['prior.carrier-is-quoted'],
    run: (r) =>
      r.priorInsurance?.[0] &&
      !noPriorInsurance(r.priorInsurance[0]) &&
      !noProofOfPrior(r.priorInsurance[0])
        ? priorQuotedChecks(r.priorInsurance[0])
        : [],
  },
  {
    match: /^priorInsurance\[0\]\.type$/,
    codes: ['prior.personal-auto'],
    run: (r) =>
      r.priorInsurance?.[0] &&
      !noPriorInsurance(r.priorInsurance[0]) &&
      !noProofOfPrior(r.priorInsurance[0])
        ? priorPersonalAutoNotes(r.priorInsurance[0])
        : [],
  },
  // The application date: a current policy expired before it is expired too (priorExpiredChecks),
  // and the check names the date (review of PR #367, CodeRabbit).
  {
    match: /^applicant\.applicationDate$/,
    codes: ['prior-expiration.expired'],
    at: () => 'priorInsurance[0].expiration',
    run: (r) => {
      const prior = r.priorInsurance?.[0];
      return !prior || !toDate(prior.expiration) || noPriorInsurance(prior)
        ? []
        : priorExpiredChecks(r, prior);
    },
  },
];
