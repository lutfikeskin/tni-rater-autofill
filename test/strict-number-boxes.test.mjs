// The number boxes of the intake (years under own authority, year established, CDL year, vehicle
// year) read one whole number or one four-digit year, as the box means, never the first digits.
// Months, ranges, "N+", "since YYYY" and two numbers stay as written: the plan holds every answer
// that reads them, so the answer is the agent's, and a check names the text (none for the CDL
// year: its held step's note does). Text with no digit ("No", "N/A") reads as blank, as before.
// Synthetic intakes only: the sample intake with its number boxes changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readIntakeFields } from '../src/intake.js';
import { readIntake } from '../src/intake-forms.js';
import { checkHolds, normalizeIntake, parseEdit } from '../src/normalize.js';
// The readers by name, so this file loads (and its other tests fail on their answers) without them.
import * as parse from '../src/shared/parse.js';
import { buildPlan } from '../src/plan.js';
import { amwins } from '../src/carriers/amwins.js';
import { progressive } from '../src/carriers/progressive.js';

const fields = async (file) => readIntakeFields(pdfjs, new Uint8Array(fs.readFileSync(new URL(file, import.meta.url))));
const base = await fields('./fixtures/sample-intake.pdf');
const personal = await fields('./fixtures/personal-auto/intake-current.pdf');
const today = { today: new Date('2026-10-26') };
const intake = (over) => /** @type {any} */ (normalizeIntake({ ...base, year_established: 'N/A', claims_details: 'No', additional_notes: '', ...over }, today));
const plan = (record, carrier, active = {}) => /** @type {any[]} */ (buildPlan(record, carrier, active));
const amwinsStep = (record, selector) => plan(record, amwins).find((s) => s.selector === selector);
const authority = (record) => amwinsStep(record, '#howLongFederalOperatingAuthorityActive');
const inBusiness = (record) => amwinsStep(record, '#yrsInBusiness');
const established = (record) => amwinsStep(record, '#yearBusinessEstablished');
const cdlYear = (record) => plan(record, progressive, { drivers: 0 }).filter((s) => s.path === 'drivers[0].cdlYear' && !s.ignore);
const held = (step, text, as) => {
  assert.equal(step.value, null, `${text}: ${step.name} not filled`);
  assert.equal(step.resolution.status, 'agent', `${text}: ${step.name} is the agent's`);
  assert.equal(step.standard, false, `${text}: ${step.name} is no standard`);
  assert.ok(step.note.includes(`the intake says "${text}", which isn't ${as}`), step.note);
};

test('the strict readers', () => {
  const { toYear, toYears } = parse;
  for (const [v, n] of [['5', 5], ['5 years', 5], ['5 Years', 5], ['1 yr', 1], ['2 yrs', 2], ['1 year', 1], [' 12 ', 12], [7, 7], ['5 years.', 5], ['1 yr.', 1]]) assert.equal(toYears(v), n, String(v));
  for (const v of ['6 months', '18 mos', '3-5', '10+', '5+ years', 'since 2019', 'less than 1', '2 3', '1.5', 'about 5', '', 'N/A', null]) assert.equal(toYears(v), null, String(v));
  for (const [v, n] of [['2019', 2019], [' 2019 ', 2019], [2019, 2019], ['2019.', 2019]]) assert.equal(toYear(v), n, String(v));
  for (const v of ['since 2019', '2019/2020', '10 yrs', '19', '20199', '2019-2020', '2019.0', '', 'N/A', null]) assert.equal(toYear(v), null, String(v));
});

test('years under own authority: months, ranges, "N+" and "less than 1" are the agent\'s, not the first digits', () => {
  for (const text of ['6 months', '18 mos', 'since 2019', '3-5', '10+', '5+ years', '2 or 3', 'less than 1', '2019/2020']) {
    const { record, warnings } = intake({ years_experience: text });
    assert.equal(record.applicant.yearsExperience, text, `${text}: kept as written`);
    assert.ok(warnings.some((w) => w.code === 'years-experience.invalid' && w.level === 'check'), `${text}: a check names it`);
    for (const step of [authority(record), inBusiness(record)]) held(step, text, 'a whole number');
  }
});

test('years under own authority: a plain number, with or without a unit word, still reads', () => {
  for (const [text, band, years] of [['5', 'MORE THAN 3 YEARS', '5+'], ['5 years', 'MORE THAN 3 YEARS', '5+'], ['15 years.', 'MORE THAN 3 YEARS', '5+'], ['2 yrs', '2 TO 3 YEARS', '2'], ['1 year', '1 TO 2 YEARS', '1'], ['0', 'LESS THAN 1 YEAR', 'New Venture'], ['NEW', 'LESS THAN 1 YEAR', 'New Venture']]) {
    const { record, warnings } = intake({ years_experience: text });
    assert.ok(!warnings.some((w) => w.code === 'years-experience.invalid'), text);
    assert.equal(authority(record).value, band, text);
    assert.equal(authority(record).resolution.status, 'answered', text);
    assert.equal(inBusiness(record).value, years, text);
  }
});

test('year established: one four-digit year in range; anything else stays as written and is held', () => {
  const ok = intake({ year_established: '2019' });
  assert.equal(ok.record.applicant.yearEstablished, 2019);
  assert.equal(ok.record.applicant.yearsInBusiness, 7);
  assert.ok(!ok.warnings.some((w) => w.code === 'year-established.invalid'));
  assert.equal(established(ok.record).value, 2019);
  assert.equal(inBusiness(ok.record).value, '5+');
  for (const text of ['since 2019', '2019/2020', '7 years', '1850', '2031']) {
    const { record, warnings } = intake({ year_established: text, years_experience: '' });
    assert.equal(record.applicant.yearEstablished, text, `${text}: kept as written`);
    assert.equal(record.applicant.yearsInBusiness ?? null, null, text);
    assert.ok(warnings.some((w) => w.code === 'year-established.invalid'), `${text}: a check names it`);
    held(established(record), text, 'a valid year');
  }
});

test('year established the agent\'s: years in business is too, never the blank standard or the authority years', () => {
  for (const text of ['since 2019', '2019/2020', '1850']) {
    // No years under own authority: not New Venture, the standard for a blank box, and no "Blank" check.
    const blank = intake({ year_established: text, years_experience: '' });
    assert.ok(!blank.warnings.some((w) => w.code === 'years-in-business.default'), `${text}: the box isn't blank`);
    held(inBusiness(blank.record), text, 'a valid year');
    // With years under own authority: not those years either; the authority's own question still reads them.
    const withAuthority = intake({ year_established: text, years_experience: '3' });
    held(inBusiness(withAuthority.record), text, 'a valid year');
    assert.equal(authority(withAuthority.record).value, 'MORE THAN 3 YEARS', text);
  }
  // Blank, the standard stays: New Venture, established this year, with its check.
  const blank = intake({ year_established: '', years_experience: '' });
  assert.ok(blank.warnings.some((w) => w.code === 'years-in-business.default'));
  assert.equal(inBusiness(blank.record).value, 'New Venture');
  assert.equal(inBusiness(blank.record).standard, true);
});

test('CDL year: one four-digit year; "10 yrs" and the like are the agent\'s', () => {
  const ok = intake({ drv_cdl_1: 'Yes', drv_cdl_yr_1: '2015' });
  assert.equal(ok.record.drivers[0].cdlYear, 2015);
  const steps = cdlYear(ok.record);
  assert.ok(steps.length, 'Progressive has a CDL year step');
  for (const s of steps) { assert.equal(s.value, 2015); assert.equal(s.resolution.status, 'answered'); }
  for (const text of ['10 yrs', '10', '2015/2016', 'since 2015']) {
    const { record } = intake({ drv_cdl_1: 'Yes', drv_cdl_yr_1: text });
    assert.equal(record.drivers[0].cdlYear, text, `${text}: kept as written`);
    const steps = cdlYear(record);
    assert.ok(steps.length, text);
    for (const s of steps) held(s, text, 'a four-digit year');
  }
});

test('vehicle year: one four-digit year; "2019/2020" is not read as 2019', () => {
  assert.equal(intake({ veh_year_1: '2019' }).record.vehicles[0].year, 2019);
  const { record, warnings } = intake({ veh_year_1: '2019/2020' });
  assert.equal(record.vehicles[0].year, '2019/2020');
  assert.ok(warnings.some((w) => w.code === 'vehicle-year.invalid'));
  // A model year one ahead of the calendar year is still accepted.
  assert.equal(intake({ veh_year_1: '2027' }).record.vehicles[0].year, 2027);
});

test('personal auto: a vehicle year "2019/2020" is not read as 2019 (its "isn\'t a year" check)', () => {
  const at = (year) => /** @type {any} */ (readIntake({ ...personal, veh_year_1: year }, { today: new Date('2026-11-23') }));
  assert.equal(at('2019').record.vehicles[0].year, 2019);
  const { record, warnings } = at('2019/2020');
  assert.equal(record.vehicles[0].year, null);
  assert.ok(warnings.some((w) => w.code === 'vehicle-year.invalid' && w.path === 'vehicles[0].year' && w.msg.includes('"2019/2020" isn\'t a year')), JSON.stringify(warnings));
});

// The same first-digits reading in personal auto's year licensed: "2015/2016" was 2015 and "10 yrs"
// was 10, which GEICO PA's license-history answer and Progressive PA's years-licensed band read.
test('personal auto: a year licensed that isn\'t one four-digit year stays as written, the agent\'s', () => {
  const at = (yearLicensed) => /** @type {any} */ (readIntake({ ...personal, drv_year_licensed_1: yearLicensed }, { today: new Date('2026-11-23') }));
  assert.equal(at('2010').record.drivers[0].yearLicensed, 2010);
  assert.equal(at('2010.').record.drivers[0].yearLicensed, 2010);
  for (const text of ['2015/2016', '10 yrs', '10', 'since 2015']) {
    const { record, warnings } = at(text);
    assert.equal(record.drivers[0].yearLicensed, text, `${text}: kept as written`);
    assert.ok(warnings.some((w) => w.code === 'year-licensed.invalid' && w.path === 'drivers[0].yearLicensed' && w.msg.includes(`"${text}" isn't a year`)), text);
  }
  const none = at('N/A');
  assert.equal(none.record.drivers[0].yearLicensed, null);
  assert.ok(!none.warnings.some((w) => w.code === 'year-licensed.invalid'), 'no digit: blank, as before');
});

test('checkHolds follows the strict readers', () => {
  assert.equal(checkHolds('years-experience.invalid', '6 months', 2026), true);
  assert.equal(checkHolds('years-experience.invalid', '5 years', 2026), false);
  assert.equal(checkHolds('year-established.invalid', 'since 2019', 2026), true);
  assert.equal(checkHolds('year-established.invalid', '2019', 2026), false);
  assert.equal(checkHolds('vehicle-year.invalid', '2019/2020', 2026), true);
  assert.equal(checkHolds('vehicle-year.invalid', '2019', 2026), false);
});

test('text with no digit in a number box stays blank, as before ("No", "N/A")', () => {
  for (const text of ['No', 'NO CDL', 'N/A', 'none']) {
    const { record, warnings } = intake({ drv_cdl_1: 'No', drv_cdl_yr_1: text });
    assert.equal(record.drivers[0].cdlYear, null, text);
    assert.ok(!warnings.some((w) => w.code === 'cdl-year.without-cdl'), text);
    assert.equal(cdlYear(record).filter((s) => s.resolution?.status === 'agent').length, 0, text);
  }
  // A blank CDL box with "No" in the year box: no year, so the no-CDL standard still applies.
  const blankCdl = intake({ drv_cdl_1: '', drv_cdl_yr_1: 'No' });
  assert.equal(blankCdl.record.drivers[0].cdlYear, null);
  assert.ok(!blankCdl.warnings.some((w) => w.code === 'cdl.blank-with-year'));
  // "No authority" with no MC or DOT is still AmWINS' NO AUTHORITY.
  const noAuthority = intake({ years_experience: 'No authority', mc_number: '', dot_number: '' });
  assert.equal(noAuthority.record.applicant.yearsExperience, null);
  assert.equal(authority(noAuthority.record).value, 'NO AUTHORITY');
  assert.equal(intake({ year_established: 'N/A' }).record.applicant.yearEstablished, null);
});

test("an agent's panel edit reads the number boxes as strictly as the intake", () => {
  assert.equal(parseEdit('int', '6 months', 'applicant.yearsExperience'), '6 months');
  assert.equal(parseEdit('int', '5 years', 'applicant.yearsExperience'), 5);
  assert.equal(parseEdit('int', '2019/2020', 'applicant.yearEstablished'), '2019/2020');
  assert.equal(parseEdit('int', '2019', 'applicant.yearEstablished'), 2019);
  assert.equal(parseEdit('int', '10 yrs', 'drivers[0].cdlYear'), '10 yrs');
  assert.equal(parseEdit('int', '2012', 'drivers[0].cdlYear'), 2012);
  assert.equal(parseEdit('int', '2019/2020', 'vehicles[1].year'), '2019/2020');
  assert.equal(parseEdit('int', '2019/2020', 'trailers[0].year'), '2019/2020');
  assert.equal(parseEdit('int', '2021', 'vehicles[1].year'), 2021);
  assert.equal(parseEdit('int', '3 units'), 3);
  // Kept as typed, the edit is held like the intake's text.
  const edited = intake({ years_experience: '5' }).record;
  edited.applicant.yearsExperience = parseEdit('int', '6 months', 'applicant.yearsExperience');
  held(authority(edited), '6 months', 'a whole number');
});
