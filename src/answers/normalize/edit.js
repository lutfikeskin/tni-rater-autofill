// @ts-check
import { stateCode } from '../../quote-state.js';
import { set } from '../../shared/record-paths.js';
import {
  clean,
  toDate,
  toInt,
  toMoney,
  toPhone,
  toYear,
  toYears,
  vinProblem,
} from '../../shared/parse.js';

// "No" in the USDOT or MC box, and "None" or "N/A" (any case, with or without a dot or slash: n/a,
// NA, N.A.), read as written: the client has none (TNI, 2026-10-26: answer to PR question, R14).
const NO_NUMBER = /^(?:no|none|n\s*[./]?\s*a)\.?$/i;
const numberBoxAsWritten = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
export const numberBoxSaysNo = (v) => NO_NUMBER.test(numberBoxAsWritten(v));
/** The info note for a USDOT (`dot`) or MC (`mc`) box saying the client has none. */
export function noNumberNotes(which, box) {
  if (!numberBoxSaysNo(box)) return [];
  const [path, label, name] =
    which === 'dot' ? ['applicant.dot', 'USDOT #', 'USDOT'] : ['applicant.mc', 'MC #', 'MC'];
  return [
    {
      code: `${which}.none`,
      path,
      level: 'info',
      msg: `${label} "${numberBoxAsWritten(box)}": the client has no ${name} number.`,
    },
  ];
}

// "No", "None" or "N/A" the agent typed into the USDOT or MC box (any case, with or without a dot
// or slash, as on the form: R14) is no number, saved as the intake's own No is (the maintainer,
// 2026-11-07, answer 1 on PR #367): the box empty and `noDot` (`noMc`) true, with the intake's note
// saying so, so the carriers' has-a-USDOT-number questions answer No instead of reading "No" as a
// number. Before, the box kept "No", and Progressive answered that the customer has a USDOT number.
// True when the edit was one. A number typed later clears the No and retires the note (rederive's
// USDOT and MC derivation); an emptied box keeps them.
export function noNumberEdit(intake, path) {
  const box = {
    'applicant.dot': ['noDot', 'dot.none', 'USDOT'],
    'applicant.mc': ['noMc', 'mc.none', 'MC'],
  }[path];
  const typed = intake.record.applicant?.[path.slice('applicant.'.length)];
  if (!box || typeof typed !== 'string' || !numberBoxSaysNo(typed)) return false;
  const [flag, code, name] = box;
  set(intake.record, path, null);
  intake.record.applicant[flag] = true;
  // The note in its place, said again (one retired by an earlier number), else added.
  const note = {
    code,
    path,
    level: 'info',
    msg: `${name} # "${typed.trim()}": the client has no ${name} number.`,
  };
  const i = intake.warnings.findIndex((w) => w.code === code);
  if (i < 0) intake.warnings.push(note);
  else intake.warnings[i] = note;
  return true;
}

// Parses a value typed into the review panel, according to the field's kind. A state is saved as
// its code ("Florida" → "FL"; TNI, 2026-11-03: the carriers' state rules read only the code); text
// that isn't a state stays, upper-cased, like an unreadable date or amount.
const YEAR_EDITS =
  /^(applicant\.yearEstablished|drivers\[\d+\]\.cdlYear|(vehicles|trailers)\[\d+\]\.year)$/;
export function parseEdit(kind, text, path = '') {
  const s = String(text ?? '').trim();
  if (s === '') return null;
  switch (kind) {
    case 'bool':
      return s === 'true' ? true : s === 'false' ? false : null;
    // The number boxes the intake reads strictly read an agent's edit as strictly (toYears, toYear):
    // other text ("6 months", "2019/2020") stays as typed, for the plan to hold. ("NEW" is read as
    // 0 only in the intake's box.)
    case 'int':
      return (
        (path === 'applicant.yearsExperience'
          ? toYears(s)
          : YEAR_EDITS.test(path)
            ? toYear(s)
            : toInt(s)) ?? s
      );
    case 'money':
      return toMoney(s) ?? s;
    case 'date':
      return toDate(s) ?? s;
    case 'state':
      return stateCode(s) ?? s.toUpperCase();
    case 'phone':
      return toPhone(s) ?? s;
    default:
      return s;
  }
}

// Whether an intake check about one field's own value still holds for the value the agent put
// there (audit 2026-11-07, DATA-05): a date of birth that is a date now, a VIN typed in. The same
// tests as normalizeIntake's. undefined for a check its field's value alone doesn't settle (an
// unusual age, a name that differs, a note; the garaging address's checks, about how the whole
// address was split, not one box), and for an invalid value the agent emptied: those stay as the
// agent left them. `year`: this year.
export const OTHER_LIMIT = /^other$/i;
const MISSING_CHECKS = new Set([
  'dob.missing',
  'license.missing',
  'license-state.missing',
  'vin.missing',
  'vehicle-type.missing',
  'cdl-year.missing',
  'eld-brand.missing',
  'filings-which.missing',
  'auto-limit.missing',
  'gl-limit.missing',
]);
export function checkHolds(code, value, year) {
  // Blank as normalizeIntake reads it: a placeholder (N/A, none, unknown) is no value (clean).
  const s = clean(typeof value === 'string' ? value : value == null ? null : String(value));
  const blank = s == null;
  if (MISSING_CHECKS.has(code)) return blank;
  if (blank) return undefined;
  switch (code) {
    case 'auto-limit.other':
      return OTHER_LIMIT.test(s);
    case 'dob.invalid':
      return !toDate(s);
    case 'vehicle-year.invalid': {
      const n = toYear(s);
      return n == null || n < 1950 || n > year + 1;
    }
    case 'vehicle-value.invalid':
      return toMoney(s) == null;
    case 'vin.invalid':
      return !!vinProblem(s);
    case 'fein.invalid':
      return s.replace(/\D/g, '').length !== 9;
    case 'year-established.invalid': {
      const n = toYear(s);
      return n == null || n < 1900 || n > year;
    }
    case 'phone.invalid':
      return !toPhone(s);
    case 'email.invalid':
      return !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(s);
    case 'years-experience.invalid':
      return toYears(s) == null;
    default:
      return undefined;
  }
}
