// The number boxes of the intake (years under own authority, year established, CDL year, vehicle
// year) read one whole number or one four-digit year, as the box means. Months, ranges, "N+",
// "since YYYY" and two numbers stay as written: the plan holds every answer that reads it (and a
// check names the text, except for the CDL year), so the answer is the agent's, never the first digits.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readIntakeFields } from '../src/intake.js';
import { checkHolds, normalizeIntake, parseEdit } from '../src/normalize.js';
import { toYear, toYears } from '../src/shared/parse.js';
import { buildPlan } from '../src/plan.js';
import { amwins } from '../src/carriers/amwins.js';
import { progressive } from '../src/carriers/progressive.js';

const fixture = new Uint8Array(fs.readFileSync(new URL('./fixtures/sample-intake.pdf', import.meta.url)));
const base = await readIntakeFields(pdfjs, fixture);
const today = { today: new Date('2026-10-26') };
const intake = (over) => /** @type {any} */ (normalizeIntake({ ...base, year_established: 'N/A', claims_details: 'No', additional_notes: '', ...over }, today));
const plan = (record, carrier, active = {}) => /** @type {any[]} */ (buildPlan(record, carrier, active));
const authority = (record) => plan(record, amwins).find((s) => s.selector === '#howLongFederalOperatingAuthorityActive');
const inBusiness = (record) => plan(record, amwins).find((s) => s.selector === '#yrsInBusiness');
const cdlYear = (record) => plan(record, progressive, { drivers: 0 }).filter((s) => s.path === 'drivers[0].cdlYear' && !s.ignore);

test('the strict readers', () => {
  for (const [v, n] of [['5', 5], ['5 years', 5], ['5 Years', 5], ['1 yr', 1], ['2 yrs', 2], ['1 year', 1], [' 12 ', 12], [7, 7]]) assert.equal(toYears(v), n, String(v));
  for (const v of ['6 months', '18 mos', '3-5', '10+', '5+ years', 'since 2019', '2 3', '1.5', 'about 5', '', 'N/A', null]) assert.equal(toYears(v), null, String(v));
  for (const [v, n] of [['2019', 2019], [' 2019 ', 2019], [2019, 2019]]) assert.equal(toYear(v), n, String(v));
  for (const v of ['since 2019', '2019/2020', '10 yrs', '19', '20199', '2019-2020', '', 'N/A', null]) assert.equal(toYear(v), null, String(v));
});

test('years under own authority: months, ranges and "N+" are the agent\'s, not the first digits', () => {
  for (const text of ['6 months', '18 mos', 'since 2019', '3-5', '10+', '5+ years', '2 or 3']) {
    const { record, warnings } = intake({ years_experience: text });
    assert.equal(record.applicant.yearsExperience, text, `${text}: kept as written`);
    assert.ok(warnings.some((w) => w.code === 'years-experience.invalid' && w.level === 'check'), `${text}: a check names it`);
    for (const step of [authority(record), inBusiness(record)]) {
      assert.equal(step.value, null, `${text}: ${step.name} not filled`);
      assert.equal(step.resolution.status, 'agent', `${text}: ${step.name} is the agent's`);
      assert.ok(step.note.includes(`the intake says "${text}", which isn't a whole number`), step.note);
    }
  }
});

test('years under own authority: a plain number, with or without a unit word, still reads', () => {
  for (const [text, band, years] of [['5', 'MORE THAN 3 YEARS', '5+'], ['5 years', 'MORE THAN 3 YEARS', '5+'], ['2 yrs', '2 TO 3 YEARS', '2'], ['1 year', '1 TO 2 YEARS', '1'], ['0', 'LESS THAN 1 YEAR', 'New Venture'], ['NEW', 'LESS THAN 1 YEAR', 'New Venture']]) {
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
  assert.equal(inBusiness(ok.record).value, '5+');
  for (const text of ['since 2019', '2019/2020', '7 years', '1850', '2031']) {
    const { record, warnings } = intake({ year_established: text, years_experience: '' });
    assert.equal(record.applicant.yearEstablished, text, `${text}: kept as written`);
    assert.equal(record.applicant.yearsInBusiness ?? null, null, text);
    assert.ok(warnings.some((w) => w.code === 'year-established.invalid'), `${text}: a check names it`);
    const steps = plan(record, amwins).filter((s) => s.path === 'applicant.yearEstablished');
    assert.ok(steps.length, 'AmWINS has a year established step');
    for (const step of steps) {
      assert.equal(step.value, null, `${text}: not filled`);
      assert.equal(step.resolution.status, 'agent', text);
    }
  }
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
    for (const s of cdlYear(record)) {
      assert.equal(s.value, null, `${text}: not filled`);
      assert.equal(s.resolution.status, 'agent', text);
      assert.ok(s.note.includes(`the intake says "${text}", which isn't a four-digit year`), s.note);
    }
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
  assert.equal(intake({ years_experience: 'No authority' }).record.applicant.yearsExperience, null);
  assert.equal(intake({ year_established: 'N/A' }).record.applicant.yearEstablished, null);
});

test('a trailing period after a plain number still reads', () => {
  assert.equal(toYears('5 years.'), 5);
  assert.equal(toYears('1 yr.'), 1);
  assert.equal(intake({ years_experience: '15 years.' }).record.applicant.yearsExperience, 15);
});

test("an agent's panel edit reads the number boxes as strictly as the intake", () => {
  assert.equal(parseEdit('int', '6 months', 'applicant.yearsExperience'), '6 months');
  assert.equal(parseEdit('int', '5 years', 'applicant.yearsExperience'), 5);
  assert.equal(parseEdit('int', '2019/2020', 'applicant.yearEstablished'), '2019/2020');
  assert.equal(parseEdit('int', '2019', 'applicant.yearEstablished'), 2019);
  assert.equal(parseEdit('int', '10 yrs', 'drivers[0].cdlYear'), '10 yrs');
  assert.equal(parseEdit('int', '2012', 'drivers[0].cdlYear'), 2012);
  assert.equal(parseEdit('int', '3 units'), 3);
});
