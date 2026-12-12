// @ts-check
import {
  clean,
  parseLicense,
  plainLicense,
  splitName,
  toDate,
  toYear,
} from '../../shared/parse.js';
import { STATES } from '../../states.js';
import { isValidLicenseNumber } from './answers.js';
import { DRIVER_ROWS } from './form.js';
/** @typedef {ReturnType<typeof import('./read-fields.js').formReader>} Reader */

const DATE_IN = /(\d{1,2}[/.-]\d{1,2}[/.-](?:\d{4}|\d{2}))/;

/**
 * One box holding a driver's name and date of birth, as the first version of the form asks:
 * "Jane Q Sample 01/02/1980", "Sample, Jane - 1/2/80". The date anywhere in it; the name is the
 * rest: "Last, First" with a comma, else the first word and the rest as the last name.
 * @param {string | null} box
 */
export function splitNameAndBirth(box) {
  const s = clean(box);
  if (s == null) return { first: null, last: null, dob: null, date: null };
  const m = s.match(DATE_IN);
  const date = m ? m[1] : null;
  const name = (m ? s.replace(m[1], ' ') : s)
    .replace(/\b(?:dob|d\.o\.b\.?|born)\b:?/gi, ' ')
    .replace(/[\s,;:-]+$/, '')
    .replace(/^[\s,;:-]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  let first = null;
  let last = null;
  if (name.includes(',')) {
    const [l, ...f] = name.split(',');
    last = l.trim() || null;
    first = f.join(' ').trim() || null;
  } else if (name) {
    const words = name.split(' ');
    first = words[0];
    last = words.slice(1).join(' ') || null;
  }
  return { first, last, dob: date ? toDate(date) : null, date };
}

/**
 * One box holding a license number and its state ("TN 123456789", "123456789 TN"): the state when
 * it is written before (parseLicense) or after the number, and the number without it. (The
 * commercial reader keeps a leading state in the number, as agents entered it there; personal
 * auto's form has a state box of its own.)
 * @param {string | null} box
 */
export function splitLicense(box) {
  const s = clean(box);
  if (s == null) return { state: null, number: null };
  if (!isValidLicenseNumber(s)) return { state: null, number: s };
  const lead = parseLicense(s);
  if (lead.state) return { state: lead.state, number: lead.number?.slice(2) ?? null };
  const m = s.match(/^(.*\d.*?)[\s,;:-]+([A-Za-z]{2})\.?$/);
  if (m && STATES[m[2].toUpperCase()])
    return { state: m[2].toUpperCase(), number: parseLicense(m[1]).number };
  return { state: null, number: lead.number };
}

/** @param {Reader} reader */
export function readDrivers(reader) {
  const { first, txt, box, pdfName, year, check, info, rows, readFrom } = reader;
  const drivers = [];
  for (const n of DRIVER_ROWS) {
    const at = (field) => txt(`drv_${field}_${n}`);
    const splitFromOne = first ? at('name_dob') : null;
    const boxes = first
      ? splitNameAndBirth(splitFromOne)
      : {
          first: at('first'),
          last: at('last'),
          date: at('dob'),
        };
    const licenseOne = first ? at('lic_state') : null;
    const license = first ? splitLicense(licenseOne) : { number: at('lic'), state: at('state') };
    let cleanedLicenseFrom = null;
    if (!first && license.number && isValidLicenseNumber(license.number)) {
      const cleaned = plainLicense(license.number);
      if (cleaned !== license.number.toUpperCase()) cleanedLicenseFrom = license.number;
      license.number = cleaned;
    }
    const relation = at('relation');
    const gender = at('gender');
    const occupation = at('occupation');
    const rowFields = [
      boxes.first,
      boxes.last,
      boxes.date,
      license.number,
      relation,
      gender,
      occupation,
    ];
    if (!rowFields.some(Boolean)) continue;
    const i = drivers.length;
    const p = (f) => `drivers[${i}].${f}`;
    const name = splitName(boxes.first, boxes.last);
    // General personal-auto rule (TNI, 2026-11-24): when a driver or owner has a second name in
    // the first-name box (e.g. first + middle/patronymic), keep the first word in First Name and
    // put the second name's first letter in Middle Initial. Single-letter first words ("A J") and
    // hyphenated single words ("Mary-Ann") stay untouched.
    if (!name.middle && name.first) {
      const words = String(name.first).trim().split(/\s+/);
      if (words.length >= 2 && (words[0].match(/\p{L}/gu) ?? []).length >= 2) {
        const secondLetter = words[1].match(/\p{L}/u)?.[0] ?? null;
        if (secondLetter) {
          name.first = words[0];
          name.middle = secondLetter.toUpperCase();
        }
      }
    }
    const who = [name.first, name.last].filter(Boolean).join(' ') || `Driver ${n}`;
    const licensed = at('year_licensed');
    const d = {
      first: name.first,
      middle: name.middle,
      last: name.last,
      suffix: name.suffix,
      dob: null,
      gender,
      maritalStatus: at('marital'),
      relation,
      licenseNumber: license.number,
      licenseState: license.state,
      // One four-digit year (toYear), as commercial auto reads the CDL year; other text with a digit
      // ("10 yrs", "2015/2016") stays as written, the agent's, with the check below.
      yearLicensed: toYear(licensed) ?? (/\d/.test(licensed ?? '') ? licensed : null),
      occupation,
      education: at('education'),
      // A ticked box is Yes; an unticked one is unanswered, not No.
      matureCourse: box(`drv_mature_course_${n}`) || null,
      goodStudent: box(`drv_good_student_${n}`) || null,
      distantStudent: box(`drv_distant_student_${n}`) || null,
    };
    if (!name.first || !name.last)
      check(
        'name.missing-part',
        p(name.first ? 'last' : 'first'),
        `${who}: no ${name.first ? 'last' : 'first'} name.`,
      );
    if (boxes.date) {
      d.dob = toDate(boxes.date);
      if (!d.dob) {
        d.dob = boxes.date;
        check('dob.invalid', p('dob'), `${who}: "${boxes.date}" isn't a valid date.`);
      } else {
        const age = year - Number(d.dob.slice(6));
        if (age < 15 || age > 100) check('dob.unusual-age', p('dob'), `${who}: age ~${age}. Typo?`);
      }
    } else check('dob.missing', p('dob'), `${who}: no date of birth.`);
    if (!d.licenseNumber)
      check('license.missing', p('licenseNumber'), `${who}: no driver's license number.`);
    if (cleanedLicenseFrom) {
      info(
        'license.cleaned',
        p('licenseNumber'),
        `${who}: license number written as "${cleanedLicenseFrom}", entered as ${d.licenseNumber} (letters and digits only).`,
      );
    }
    if (!d.licenseState)
      check('license-state.missing', p('licenseState'), `${who}: no license state.`);
    if (typeof d.yearLicensed === 'string')
      check(
        'year-licensed.invalid',
        p('yearLicensed'),
        `${who}: year licensed "${d.yearLicensed}" isn't a year.`,
      );
    else if (d.yearLicensed != null && (d.yearLicensed < 1930 || d.yearLicensed > year))
      check('year-licensed.invalid', p('yearLicensed'), `${who}: licensed in ${d.yearLicensed}?`);
    // The first version's one boxes: split here, so the agent confirms the split.
    if (splitFromOne) {
      check(
        'driver.name-dob-one-box',
        p('first'),
        `${who}: "${splitFromOne}" was one box, read as first name "${name.first ?? ''}", last name "${name.last ?? ''}", date of birth ${d.dob ?? 'none'}. Confirm.`,
      );
      for (const f of ['first', 'last', 'dob']) readFrom[p(f)] = [pdfName(`drv_name_dob_${n}`)];
    }
    if (licenseOne) {
      check(
        'driver.license-one-box',
        p('licenseNumber'),
        `${who}: "${licenseOne}" was one box, read as license ${d.licenseNumber ?? 'none'}, state ${d.licenseState ?? 'none'}. Confirm.`,
      );
      for (const f of ['licenseNumber', 'licenseState'])
        readFrom[p(f)] = [pdfName(`drv_lic_state_${n}`)];
    }
    drivers.push(d);
    rows.drivers.push(n);
  }
  if (!drivers.length) check('drivers.none', 'drivers', 'No drivers on the form.');
  // The named insured: the driver marked Insured.
  const insured = drivers.filter((d) => /^insured$/i.test(d.relation ?? ''));
  const insuredName = insured.length
    ? [insured[0].first, insured[0].last].filter(Boolean).join(' ') || null
    : null;
  if (insured.length !== 1 && drivers.length) {
    check(
      'insured.unclear',
      'drivers',
      insured.length
        ? `${insured.length} drivers are marked Insured: the first is taken as the named insured. Confirm.`
        : 'No driver is marked Insured: who is the named insured?',
    );
  }
  const spouses = drivers.filter((d) => /^spouse$/i.test(d.relation ?? ''));
  if (spouses.length > 1) {
    check(
      'spouse.duplicate',
      'drivers',
      `${spouses.length} drivers are marked Spouse. Confirm driver relationships.`,
    );
  }
  const primary = insured[0] ?? drivers[0] ?? null;
  if (spouses.length && primary && !/^married$/i.test(primary.maritalStatus ?? '')) {
    const primaryIdx = drivers.indexOf(primary);
    const status = primary.maritalStatus || 'blank';
    check(
      'spouse.not-married',
      `drivers[${primaryIdx}].maritalStatus`,
      `A driver is marked Spouse, but the named insured's marital status is "${status}". Confirm marital status and relationships.`,
    );
  }

  return { drivers, insuredName };
}

/** @param {Reader} reader @param {ReturnType<typeof readDrivers>['drivers']} drivers */
export function readDiscounts(reader, drivers) {
  const { txt, check, info, readFrom, pdfName } = reader;
  for (const [key, field, label] of [
    ['mature_driver_course', 'matureCourse', 'Mature driving course'],
    ['good_students', 'goodStudent', 'Good student'],
    ['distant_students', 'distantStudent', 'Distant student'],
  ]) {
    const said = txt(key);
    if (!said || /^(no|none)\.?$/i.test(said)) continue;
    const words = said
      .toLowerCase()
      .split(/[^a-z']+/)
      .filter(Boolean);
    const named = drivers
      .map((d, i) =>
        (d.first && words.includes(d.first.toLowerCase())) ||
        (d.last && words.includes(d.last.toLowerCase()))
          ? i
          : -1,
      )
      .filter((i) => i >= 0);
    if (named.length) {
      for (const i of named) {
        drivers[i][field] = true;
        readFrom[`drivers[${i}].${field}`] = [pdfName(key)];
      }
      info(
        `discount.${field}-by-name`,
        `drivers[${named[0]}].${field}`,
        `${label}: "${said}" read as ${named.map((i) => [drivers[i].first, drivers[i].last].filter(Boolean).join(' ')).join(', ')}. Confirm.`,
      );
    } else
      check(
        `discount.${field}-unmatched`,
        'drivers',
        `${label}: "${said}" names no driver on the form. Who is it?`,
      );
  }
}
