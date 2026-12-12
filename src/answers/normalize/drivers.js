// @ts-check
import { companyName } from '../../util.js';
import { ownerRow, ownerRowNameDiffers } from '../owner.js';
import {
  clean,
  parseLicense,
  plainLicense,
  splitName,
  toDate,
  toYear,
  yesNo,
} from '../../shared/parse.js';
import { ROWS, MARITAL_FIELDS, withDigit } from './fields.js';
import { driverName, birthChecks, nameChecks, cdlChecks } from './row-checks.js';

// "Does this driver have a CDL?": the intake's answer; a blank box is No (TNI's standard, the
// maintainer, 2026-10-26), unless a CDL year is filled in: then the agent's (`cdl.blank-with-year`).
// No driver: nothing.
export const cdlStandard = (driver) =>
  !!driver && typeof driver.cdl !== 'boolean' && driver.cdlYear == null;
export const cdlAnswer = (driver) =>
  cdlStandard(driver) ? false : typeof driver?.cdl === 'boolean' ? driver.cdl : null;

// "Excluded" written in a driver's license-number box, as the whole box or after the number
// ("EXCLUDED", "12345678 EXCLUDED", "D1234567 excl."): the client wants that driver excluded (TNI,
// 2026-10-20, after a PA run where the box's "Excluded" was cleaned into a license number, typed
// and refused). Only these forms count, at the end of the box: Exc, Excl, Exclude and Excluded,
// with or without a period, or in parentheses ("EXCEPT", "EXCLUSION" or the word before the
// number don't).
const EXCLUDED_WORD = /(?:^|[^A-Za-z0-9]+)exc(?:l(?:uded?)?)?\.?\)?$/i;

/**
 * A license-number box with the "Excluded" at its end taken off. What is written before the word
 * is the license number when it has a digit; anything else ("DRIVER EXCLUDED") is no number.
 * @returns {{ license: string|null, excluded: boolean }}
 */
function licenseBox(box) {
  const m = box?.match(EXCLUDED_WORD);
  if (!m) return { license: box ?? null, excluded: false };
  const before = clean(box.slice(0, m.index));
  return { license: /\d/.test(before ?? '') ? before : null, excluded: true };
}

export function readDrivers(
  { record, raw, txt, rows, warnings, check, info, year },
  companyAsWritten,
) {
  const a = record.applicant;
  // --- Drivers --------------------------------------------------------------------------------
  ROWS.forEach((n, i) => {
    const boxes = { first: txt(`drv_first_${n}`), last: txt(`drv_last_${n}`) };
    const name = splitName(boxes.first, boxes.last);
    const d = {
      first: name.first,
      middle: name.middle,
      last: name.last,
      suffix: name.suffix,
      dob: null,
      licenseNumber: null,
      licenseState: txt(`drv_state_${n}`),
      cdl: yesNo(raw[`drv_cdl_${n}`]),
      cdlYear: toYear(raw[`drv_cdl_yr_${n}`]) ?? withDigit(txt(`drv_cdl_yr_${n}`)),
      maritalStatus: txt(MARITAL_FIELDS[i]),
      // Not on the intake (schema NOT_ON_INTAKE): the agent's to set.
      gender: null,
      // True when the license-number box says "Excluded" (licenseBox); the intake asks nothing else
      // about it, so it is otherwise unanswered, not No.
      excluded: null,
    };
    const rawDob = txt(`drv_dob_${n}`);
    const licBox = txt(`drv_lic_${n}`);
    if (!d.first && !d.last && !rawDob && !licBox) return;
    const idx = record.drivers.length;
    const p = (k) => `drivers[${idx}].${k}`;
    const who = driverName(d, n);
    // The license number is the box without an "Excluded" at its end, which marks the driver.
    const { license: rawLic, excluded } = licenseBox(licBox);
    if (excluded) d.excluded = true;

    const dob = rawDob ? toDate(rawDob) : null;
    d.dob = dob ?? (rawDob || null);
    warnings.push(...birthChecks(rawDob || null, dob, who, p('dob'), year));

    if (rawLic) {
      const lic = parseLicense(rawLic);
      d.licenseNumber = lic.number;
      if (lic.state && !d.licenseState) d.licenseState = lic.state;
      if (lic.state && d.licenseState && lic.state !== d.licenseState) {
        check(
          'license.state-mismatch',
          p('licenseState'),
          `${who}: license says ${lic.state}, state box says ${d.licenseState}.`,
        );
      }
    } else check('license.missing', p('licenseNumber'), `${who}: no driver's license number.`);
    if (!d.licenseState)
      check('license-state.missing', p('licenseState'), `${who}: no license state.`);
    if (rawLic && plainLicense(rawLic) !== rawLic.toUpperCase()) {
      info(
        'license.cleaned',
        p('licenseNumber'),
        `${who}: license number written as "${rawLic}", entered as ${d.licenseNumber} (letters and digits only).`,
      );
    }
    if (excluded) {
      // What the carriers do with it stays in their plans (TNI 2026-10-20): Progressive's exclude
      // question is Yes; AmWINS has none, and the license number gets "(Excluded)" after it; GEICO
      // asks nothing about it (the driver is filled, with a warning), and leaves the owner's row out
      // (T1, V3). The item stays short (the maintainer, 2026-10-28: no carrier-by-carrier
      // walkthrough), but says the one thing the fill can't do: GEICO has no exclusion question, so
      // another driver is the agent's to exclude there (the owner's row GEICO leaves out). And the
      // signed-form reminder (PR #216 review).
      const geico = record.drivers.length
        ? 'On GEICO, exclude them yourself.'
        : 'GEICO leaves them out, as the owner.';
      check(
        'license.excluded',
        p('excluded'),
        `${who}: marked excluded ("${licBox}"). ${geico} Needs the insured's signed form.`,
      );
    }

    if (name.suffix) {
      const box = name.suffixIn === 'first' ? 'first-name' : 'last-name';
      info(
        'name.suffix',
        p('suffix'),
        `${who}: ${box} box "${boxes[name.suffixIn]}" read as ${name.suffixIn === 'first' ? 'first' : 'last'} name ${d[name.suffixIn]}, suffix ${d.suffix}. Only GEICO takes the suffix.`,
      );
    }
    if (name.middle)
      info(
        'name.middle-initial',
        p('middle'),
        `${who}: "${boxes.first}" read as ${d.first}, middle initial ${d.middle}.`,
      );
    warnings.push(...nameChecks(d, who, p), ...cdlChecks(d, who, p));
    record.drivers.push(d);
    rows.drivers.push(n);
  });
  if (companyAsWritten && !companyName(companyAsWritten))
    info('company.none', 'applicant.name', `Company name "${companyAsWritten}": sole proprietor.`);
  if (!record.drivers.length) check('drivers.none', 'drivers', 'No drivers listed.');
  // A blank "owner drives" box is TNI's Yes on the carriers (2026-10-26, W44-25: answers/owner.js
  // ownerDrives; the record keeps it blank): an owner missing from the driver list is then listed as a
  // driver whose details aren't on the intake, as with the intake's Yes. Since the owner is always the
  // first driver (TNI, 2026-10-27: answer to PR question V4), only with no driver rows (as before).
  if (a.ownerDrives !== false && a.owner1 && !record.drivers.length) {
    check(
      'drivers.owner-not-listed',
      'drivers',
      a.ownerDrives
        ? `Owner drives, but "${a.owner1}" isn't in the driver list.`
        : `Owner drives is blank (TNI standard Yes), but "${a.owner1}" isn't a driver. Add their details, or set Owner drives to No.`,
    );
  }
  // TNI, 2026-10-27 (answer to PR question V4): "The owner is always the first driver on the intake's
  // driver list". A first row whose name isn't the owner box's (answers/owner.js ownerRowNameDiffers) is still
  // the owner, and this check says it was taken as the owner (in place of T2's `drivers.owner-unclear`).
  // It names no one: the row is its path.
  if (ownerRowNameDiffers(record)) {
    check(
      'drivers.owner-name-differs',
      'drivers[0]',
      'The first driver is taken as the owner, though the names differ (TNI). If not, fix the driver list.',
    );
  }
  // TNI, 2026-10-26 (answer to PR question, R1): "owner drives" says only whether the owner drives;
  // the intake's No makes the owner's driver row an excluded driver on every carrier, as an "Excluded"
  // mark does (answers/owner.js driverExcluded). The owner's row is the first (TNI, 2026-10-27: answer to PR
  // question V4; before, T2's row by the owner's exact full name, with `drivers.owner-unclear` when
  // none was). GEICO's quote leaves the owner's row out (T1), as it does when that row is marked
  // "Excluded" over a blank box or a Yes (V3). The record keeps the rows as read (`excluded` stays
  // null), so this item tells the agent; a row marked excluded already has its own (license.excluded).
  // The maintainer, 2026-10-28: the item asks "Does the owner drive?" on the Owner drives box itself
  // (`applicant.ownerDrives`), so the agent's answer sets it: Yes, the owner drives and isn't excluded;
  // No, the owner is excluded, the same on every carrier. Before, it was on the owner's row's Excluded
  // driver with a carrier-by-carrier walkthrough: agents read it as "does the owner drive?", answered
  // No (not excluded) and left the box No, and no row gave the owner's details (2026-10-28 runs; such a
  // record is now read as the owner driving: answers/owner.js ownerDrivesSaid).
  // TNI, 2026-11-05 (W46-02): the intake's No alone no longer excludes the owner. Agents reversed it on
  // the carrier's page in 6 of 7 quotes. The item is red (`alert`), and the owner stays a driver until
  // the agent answers: Owner drives set here (Yes or No), or Looks right, which confirms the No and
  // quotes the owner as excluded (answers/owner.js ownerNoPending; the panel marks the answer on the record).
  const own = ownerRow(record);
  if (own && own.excluded !== true && a.ownerDrives === false) {
    const who = [own.first, own.last].filter(Boolean).join(' ') || `Driver ${rows.drivers[0]}`;
    warnings.push({
      code: 'drivers.owner-excluded',
      path: 'applicant.ownerDrives',
      level: 'check',
      alert: true,
      msg: `Does the owner drive? The intake says No. Until you answer, the owner (${who}, the first driver) is quoted as a driver. Set Owner drives to Yes, or click Looks right to quote them as excluded.`,
    });
  }
}
