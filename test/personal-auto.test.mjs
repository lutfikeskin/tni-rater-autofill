// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readIntakeFields } from '../src/intake.js';
import { detectIntakeForm, readIntake } from '../src/intake-forms.js';
import { formVersion, FIELDS, OLD_FIELDS } from '../src/products/personal-auto/form.js';
import { splitLicense, splitNameAndBirth } from '../src/products/personal-auto/read.js';
import { parseNonEmployedCategory, isValidLicenseNumber, orderedDrivers } from '../src/products/personal-auto/answers.js';
import { fieldInfo, partsOf, rederive, sectionsOf } from '../src/product-parts.js';
import { SECTIONS as COMMERCIAL_SECTIONS } from '../src/schema.js';
import { carrierForUrl } from '../src/carriers.js';
import { redactionTerms } from '../src/plan.js';
import { intakeProfile, intakeSummary } from '../src/usage.js';

// Synthetic intakes only (made-up names, numbers and addresses): the form TNI shares, and its first
// version with the PDF editor's field names. The blank form is docs/intake-form-personal-auto/.
const read = async (file) => {
  const bytes = new Uint8Array(fs.readFileSync(new URL(file, import.meta.url)));
  return { bytes, raw: await readIntakeFields(pdfjs, bytes.slice()) };
};
const current = await read('./fixtures/personal-auto/intake-current.pdf');
const first = await read('./fixtures/personal-auto/intake-first.pdf');
const blank = await read('../docs/intake-form-personal-auto/personal-auto-intake-form.pdf');
const commercial = await read('./fixtures/sample-intake.pdf');
const today = new Date('2026-11-23');
const ok = (result) => {
  assert.ok(!('error' in result), JSON.stringify(result));
  return /** @type {import('../types.js').IntakeResult & { form?: string }} */ (result);
};

test('the blank form has every field the reader reads, and the commercial and personal-auto forms are told apart', () => {
  assert.deepEqual(Object.keys(blank.raw).sort(), [...FIELDS].sort());
  assert.equal(Object.keys(OLD_FIELDS).length, 102);
  assert.equal(formVersion(current.raw), 'current');
  assert.equal(formVersion(first.raw), 'first');
  assert.equal(formVersion(commercial.raw), null);
  assert.equal(detectIntakeForm(current.raw)?.id, 'tni-personal-auto');
  assert.equal(detectIntakeForm(first.raw)?.id, 'tni-personal-auto');
  assert.equal(detectIntakeForm(commercial.raw)?.id, 'tni-commercial-auto');
});

test('the current form reads into the personal-auto record, each answer from its own box', () => {
  const r = ok(readIntake(current.raw, { today }));
  assert.equal(r.form, 'tni-personal-auto');
  const { record } = r;
  assert.equal(record.product, 'personal-auto');
  assert.deepEqual(record.applicant, { name: 'Jordan Sample', phone: '(555) 010-0142', email: 'sample.client@example.com', applicationDate: '11/20/2026' });
  assert.deepEqual(record.garaging, { street: '100 Example St', unit: null, city: 'Knoxville', state: 'TN', zip: '37901' });
  assert.deepEqual(record.residence, { timeAtAddress: '3 years', priorAddress: null, ownership: 'Rent' });
  const [jordan, casey] = record.drivers;
  assert.deepEqual({ ...jordan }, { first: 'Jordan', middle: null, last: 'Sample', suffix: null, dob: '02/03/1985', gender: 'Female', maritalStatus: 'Married',
    relation: 'Insured', licenseNumber: 'S1234567', licenseState: 'TN', yearLicensed: 2003, occupation: 'Teacher', education: "Bachelor's Degree",
    matureCourse: true, goodStudent: null, distantStudent: null });
  // An unticked discount box is unanswered, not No.
  assert.equal(casey.goodStudent, true);
  assert.equal(casey.matureCourse, null);
  const [accord, corolla] = record.vehicles;
  assert.equal(accord.value, 18500);
  assert.equal(accord.annualMiles, 12000);
  assert.equal(accord.commuteMiles, 15);
  assert.equal(accord.commuteDays, 5);
  assert.equal(accord.damage, false);
  assert.equal(accord.fullCoverage, true);
  assert.deepEqual(accord.lienholder, { name: 'Example Credit Union', street: '1 Bank Way', city: 'Dallas', state: 'TX', zip: '75201' });
  // "50,000+" is no exact amount: kept as written.
  assert.equal(corolla.annualMiles, '50,000+');
  assert.equal(corolla.damage, true);
  assert.equal(corolla.fullCoverage, false);
  assert.deepEqual(record.trailers, []);
  assert.deepEqual(record.priorInsurance, [{ currentlyInsured: true, carrier: 'Example Mutual', limit: '$50k/$100k', insuredFor: '1-3 years', expiration: '12/31/2026' }]);
  assert.deepEqual(record.coverage, { liabilityLimit: '100/300/100', compDeductible: '$500', collDeductible: '$1,000' });
  assert.equal(record.notes.text, 'Rear bumper dent on the Corolla.');
  // The second VIN's check digit is wrong on purpose; nothing else needs the agent.
  assert.deepEqual(r.warnings.map((w) => w.code), ['vin.invalid']);
  assert.deepEqual(r.rows, { drivers: [1, 2], vehicles: [1, 2], trailers: [] });
  // Lienholder row 1 names vehicle 1: the panel shows each answer on its own box.
  assert.deepEqual(r.readFrom, Object.fromEntries(['name', 'street', 'city', 'state', 'zip'].map((f) => [`vehicles[0].lienholder.${f}`, [`lien_${f}_1`]])));
});

test("lienholder rows assign by picked vehicle, or unambiguously when blank; unclear cases are the agent's", () => {
  const at = (changes) => ok(readIntake({ ...current.raw, ...changes }, { today }));
  const codes = (r) => r.warnings.map((w) => `${w.level} ${w.code} ${w.path}`);
  // Two financed vehicles with both lienholder rows assigned by vehicle number.
  const both = at({
    veh_ownership_2: 'Leased',
    lien_vehicle_2: '2',
    lien_name_2: 'Second Bank',
    lien_street_2: '2 Main St',
    lien_city_2: 'Austin',
    lien_state_2: 'TX',
    lien_zip_2: '78701',
  });
  assert.equal(both.record.vehicles[0].lienholder.name, 'Example Credit Union');
  assert.equal(both.record.vehicles[1].lienholder.name, 'Second Bank');
  assert.ok(!codes(both).some((c) => c.includes('lienholder.')));
  // Picked vehicle not marked financed or leased: still assigned, with an info note.
  const owned = at({ veh_ownership_1: 'Owned' });
  assert.equal(owned.record.vehicles[0].lienholder.name, 'Example Credit Union');
  assert.ok(codes(owned).includes('info lienholder.not-financed vehicles[0].lienholder.name'));
  // Picked vehicle number not on the form: check quoting the lienholder.
  const missingVeh = at({ lien_vehicle_1: '4' });
  assert.equal(missingVeh.record.vehicles[0].lienholder.name, null);
  assert.ok(codes(missingVeh).includes('check lienholder.whose vehicles'));
  // No vehicle picked and two financed vehicles: the agent's, quoted; neither is said to have no lienholder.
  const two = at({ lien_vehicle_1: 'Select*', veh_ownership_2: 'Financed' });
  assert.deepEqual(two.record.vehicles.map((v) => v.lienholder.name), [null, null]);
  assert.ok(two.warnings.some((w) => w.code === 'lienholder.whose' && w.level === 'check' && w.msg.includes('Example Credit Union, 1 Bank Way, Dallas, TX, 75201')));
  assert.ok(!codes(two).some((c) => c.includes('lienholder.missing')));
  // No vehicle picked and only one financed vehicle: falls back to that vehicle.
  const fallback = at({ lien_vehicle_1: 'Select*', veh_ownership_1: 'Leased' });
  assert.equal(fallback.record.vehicles[0].lienholder.name, 'Example Credit Union');
  // A financed vehicle with no lienholder given.
  const none = at({ lien_vehicle_1: 'Select*', lien_name_1: '', lien_street_1: '', lien_city_1: '', lien_state_1: 'Select*', lien_zip_1: '' });
  assert.ok(codes(none).includes('check lienholder.missing vehicles[0].lienholder.name'));
  assert.deepEqual(none.record.vehicles[0].lienholder, { name: null, street: null, city: null, state: null, zip: null });
  // Two lienholder rows targeting the same vehicle (explicit or single-vehicle fallback) keep row 1 and raise lienholder.whose.
  const dupExplicit = at({
    lien_vehicle_1: '1',
    lien_vehicle_2: '1',
    lien_name_2: 'Second Bank',
    lien_street_2: '2 Main St',
    lien_city_2: 'Austin',
    lien_state_2: 'TX',
    lien_zip_2: '78701',
  });
  assert.equal(dupExplicit.record.vehicles[0].lienholder.name, 'Example Credit Union');
  assert.deepEqual(dupExplicit.readFrom['vehicles[0].lienholder.name'], ['lien_name_1']);
  assert.ok(dupExplicit.warnings.some((w) => w.code === 'lienholder.whose' && w.level === 'check' && w.msg.includes('Second Bank')));

  const dupFallback = at({
    lien_vehicle_1: 'Select*',
    lien_vehicle_2: 'Select*',
    lien_name_2: 'Second Bank',
    lien_street_2: '2 Main St',
    lien_city_2: 'Austin',
    lien_state_2: 'TX',
    lien_zip_2: '78701',
  });
  assert.equal(dupFallback.record.vehicles[0].lienholder.name, 'Example Credit Union');
  assert.deepEqual(dupFallback.readFrom['vehicles[0].lienholder.name'], ['lien_name_1']);
  assert.ok(dupFallback.warnings.some((w) => w.code === 'lienholder.whose' && w.level === 'check' && w.msg.includes('Second Bank')));
});

test('State Minimum or less is read as the client chose it, on both limit lists', () => {
  const r = ok(readIntake({ ...current.raw, prior_bi_limit: 'State Minimum or less', liability_limit: 'State Minimum or less' }, { today }));
  assert.equal(r.record.priorInsurance[0].limit, 'State Minimum or less');
  assert.equal(r.record.coverage.liabilityLimit, 'State Minimum or less');
  for (const path of ['priorInsurance[0].limit', 'coverage.liabilityLimit']) {
    const { options } = fieldInfo(path, r.record);
    assert.ok(options.includes('State Minimum or less') && !options.includes('State Minimum'), path);
  }
});

test('the first version\'s shared boxes are split, each split said for the agent to confirm, and answers asked once are only given to one vehicle', () => {
  const r = ok(readIntake(first.raw, { today }));
  const { record, warnings, readFrom } = r;
  const codes = warnings.map((w) => `${w.level} ${w.code} ${w.path}`);
  const [jordan, casey] = record.drivers;
  assert.deepEqual([jordan.first, jordan.last, jordan.dob, jordan.licenseNumber, jordan.licenseState], ['Jordan', 'Sample', '02/03/1985', 'S1234567', 'TN']);
  assert.deepEqual([casey.first, casey.last, casey.dob, casey.licenseNumber, casey.licenseState], ['Casey', 'Sample', '07/09/2007', 'S7654321', 'TN']);
  for (const i of [0, 1]) {
    assert.ok(codes.includes(`check driver.name-dob-one-box drivers[${i}].first`));
    assert.ok(codes.includes(`check driver.license-one-box drivers[${i}].licenseNumber`));
  }
  // Two vehicles, one commute: whose it is is the agent's.
  assert.equal(record.vehicles[0].commuteMiles, null);
  assert.ok(codes.includes('check vehicles.commute-miles-one-box vehicles'));
  // One financed vehicle: the lienholder is its own, split, and said so.
  assert.deepEqual(record.vehicles[0].lienholder, { name: 'Example Credit Union', street: '1 Bank Way', city: 'Dallas', state: 'TX', zip: '75201' });
  assert.equal(record.vehicles[1].lienholder.name, null);
  assert.ok(codes.includes('info vehicles.lienholder-name-one-box vehicles[0].lienholder.name'));
  // "No" damage is every vehicle's; a discount names its driver; "none" names no one.
  assert.deepEqual(record.vehicles.map((v) => v.damage), [false, false]);
  assert.deepEqual(record.drivers.map((d) => [d.goodStudent, d.matureCourse]), [[null, null], [true, null]]);
  // Comprehensive Yes with $500; collision No Coverage.
  assert.deepEqual(record.coverage, { liabilityLimit: null, compDeductible: '$500', collDeductible: 'No Coverage' });
  // The panel shows a split answer on its own box of the PDF: the first version's own field names.
  assert.deepEqual(readFrom['drivers[0].dob'], ['text_6xetx']);
  assert.deepEqual(readFrom['vehicles[0].lienholder.city'], ['text_77ijpl']);
});

test("the first version's damage box: No is every vehicle's No, N/A is no answer", () => {
  const damageOf = (said) => ok(readIntake({ ...first.raw, text_78imnp: said }, { today }));
  assert.deepEqual(damageOf('No').record.vehicles.map((v) => v.damage), [false, false]);
  assert.deepEqual(damageOf('None.').record.vehicles.map((v) => v.damage), [false, false]);
  for (const said of ['N/A', 'n/a.', 'NA']) {
    const r = damageOf(said);
    assert.deepEqual(r.record.vehicles.map((v) => v.damage), [null, null], said);
    assert.equal(r.readFrom['vehicles[0].damage'], undefined, said);
  }
  // Written but not plainly No (two vehicles): the agent's, quoted.
  assert.ok(damageOf('n/a.').warnings.some((w) => w.code === 'vehicles.vehicle-damage-one-box' && w.level === 'check'));
});

test('a name and date of birth in one box, and a license and its state', () => {
  assert.deepEqual(splitNameAndBirth('Jane Q Example DOB: 3/4/1990'), { first: 'Jane', last: 'Q Example', dob: '03/04/1990', date: '3/4/1990' });
  assert.deepEqual(splitNameAndBirth('Example, Jane'), { first: 'Jane', last: 'Example', dob: null, date: null });
  assert.deepEqual(splitNameAndBirth(''), { first: null, last: null, dob: null, date: null });
  assert.deepEqual(splitLicense('TN - S1234567'), { state: 'TN', number: 'S1234567' });
  assert.deepEqual(splitLicense('S1234567, tn'), { state: 'TN', number: 'S1234567' });
  assert.deepEqual(splitLicense('S1234567'), { state: null, number: 'S1234567' });

  // General rule: second name in first-name box moves its first letter to middle initial.
  const multi = ok(readIntake({ ...current.raw, drv_first_1: 'Jordan Michael', drv_first_2: 'Mary-Ann' }, { today }));
  assert.deepEqual([multi.record.drivers[0].first, multi.record.drivers[0].middle], ['Jordan', 'M']);
  assert.deepEqual([multi.record.drivers[1].first, multi.record.drivers[1].middle], ['Mary-Ann', null]);
});

test('the panel draws and edits a personal-auto record with its own sections, never commercial auto\'s', () => {
  const { record } = ok(readIntake(current.raw, { today }));
  assert.notEqual(sectionsOf(record), COMMERCIAL_SECTIONS);
  assert.equal(sectionsOf({ product: 'commercial-auto' }), COMMERCIAL_SECTIONS);
  assert.ok(sectionsOf(record).every((s) => !['operations', 'trailers', 'trailerInfo', 'claims'].includes(s.id)));
  // Every section's fields are paths of the record the reader makes.
  for (const s of sectionsOf(record)) assert.ok(s.id in record || s.list in record, s.id);
  assert.equal(fieldInfo('applicant.name', record).label, 'Named insured');
  assert.equal(fieldInfo('applicant.name', { product: 'commercial-auto' }).label, 'Company name');
  assert.equal(fieldInfo('vehicles[1].lienholder.state', record).kind, 'state');
  assert.equal(partsOf(record).unnamed, 'Unnamed client');
  // Luna's intake reviews are commercial auto's (NTL, GL, gender values): not run on a personal-auto intake.
  assert.equal(partsOf(record).aiReviews, false);
  assert.equal(partsOf({ product: 'commercial-auto' }).aiReviews, true);
  // An edit recomputes nothing, and adds none of commercial auto's answers to the record.
  const before = JSON.stringify(record);
  assert.deepEqual(rederive(record, 'notes.text', { intake: { warnings: [] } }), []);
  assert.equal(JSON.stringify(record), before);
});

test('a personal-auto intake picks the active personal-auto carriers (geico-pa and progressive-pa)', () => {
  assert.equal(carrierForUrl('https://sales.geico.com/quote', { product: 'personal-auto' })?.id, 'geico-pa');
  assert.equal(carrierForUrl('https://www.foragentsonly.com/home/', { product: 'personal-auto' })?.id, 'progressive-pa');
  assert.equal(carrierForUrl('https://quoting.foragentsonly.com/Quote/Index/', { product: 'personal-auto' })?.id, 'progressive-pa');
  assert.equal(carrierForUrl('https://sales.geico.com/quote', { product: 'commercial-auto' })?.id, 'geico');
  assert.equal(carrierForUrl('https://sales.geico.com/quote')?.id, 'geico', 'with no intake, the first carrier on the host, as before');
  const g = carrierForUrl('https://sales.geico.com/quote', { product: 'personal-auto' });
  assert.ok((g?.rules.length ?? 0) > 50, 'geico-pa has filling rules');
  assert.equal(g?.useGenericRules, false);
  assert.equal(g?.autoFillUrl?.test('https://sales.geico.com/quote'), true);
  assert.equal(g?.autoFillUrl?.test('https://gateway2.geico.com/'), true);
  assert.equal(g?.autoFillUrl?.test('https://gateway2.geico.com/search-results'), true);
  assert.equal(g?.autoFillUrl?.test('https://sales.geico.com/PrintQuote'), false);
  assert.equal(g?.autoFillUrl?.test('https://www.geico.com/'), false);
  assert.equal(g?.fillOnDraw?.test('https://gateway2.geico.com/search-results'), true);
  assert.equal(g?.fillOnDraw?.test('https://sales.geico.com/quote'), false);
  assert.ok(g?.display && g?.premiumPages?.length);
  const p = carrierForUrl('https://quoting.foragentsonly.com/Quote/Index/', { product: 'personal-auto' });
  assert.ok((p?.rules.length ?? 0) > 50, 'progressive-pa has filling rules');
  assert.equal(p?.useGenericRules, false);
  assert.equal(p?.autoFillUrl?.test('https://quoting.foragentsonly.com/Quote/Index/'), true);
  assert.equal(p?.autoFillUrl?.test('https://quoting.foragentsonly.com/Quote'), true);
  assert.equal(p?.autoFillUrl?.test('https://www.foragentsonly.com/home/'), false);
  assert.ok(p?.display && p?.premiumPages?.length);
});

test('the usage log reads a personal-auto intake without client details, as a commercial one', async () => {
  const r = ok(readIntake(current.raw, { today }));
  const terms = redactionTerms(r.record);
  for (const t of ['Jordan', 'Sample', 'Casey', 'S1234567', '1HGCM82633A004352', '100 Example St', 'Knoxville', '02/03/1985', 'sample.client@example.com']) {
    assert.ok(terms.includes(t), `redacted: ${t}`);
  }
  const PRIVATE = ['Jordan', 'Casey', 'Sample', 'S1234567', '1HGCM82633A004352', '100 Example', '010-0142', 'sample.client'];
  const summary = await intakeSummary(current.bytes, current.raw, r);
  const profile = intakeProfile(r.record, { today });
  for (const event of [summary, profile]) {
    const text = JSON.stringify(event);
    for (const p of PRIVATE) assert.ok(!text.includes(p), `no "${p}" in ${text}`);
  }
  assert.deepEqual(summary.counts, { drivers: 2, vehicles: 2, trailers: 0 });
  assert.equal(summary.businessClass, null);
});

test('parseNonEmployedCategory maps unambiguous homemaker and non-employed synonyms without catching employed jobs', () => {
  for (const s of ['Homemaker', 'home maker', 'Home-Maker', 'homemaking', 'Housewife', 'house wife', 'Househusband', 'Stay at home mom', 'stay-at-home dad', 'Household Manager']) {
    assert.equal(parseNonEmployedCategory(s), 'homemaker', s);
  }
  assert.equal(parseNonEmployedCategory('College student'), 'student');
  assert.equal(parseNonEmployedCategory('Retired nurse'), 'retired');
  assert.equal(parseNonEmployedCategory('Disabled'), 'disabled');
  assert.equal(parseNonEmployedCategory('Not currently employed'), 'unemployed');
  assert.equal(parseNonEmployedCategory('Home builder'), null);
  assert.equal(parseNonEmployedCategory('Teacher'), null);
});

test('2-box PA license numbers are cleaned via plainLicense while preserving non-DL/excluded placeholders', () => {
  const at = (changes) => ok(readIntake({ ...current.raw, ...changes }, { today }));
  // Formatted 2-box license numbers are cleaned to uppercase alphanumeric and emit license.cleaned info.
  const formatted = at({ drv_lic_1: 'k12-345-678', drv_lic_2: '123 456 789' });
  assert.equal(formatted.record.drivers[0].licenseNumber, 'K12345678');
  assert.equal(formatted.record.drivers[1].licenseNumber, '123456789');
  assert.ok(formatted.warnings.some((w) => w.level === 'info' && w.code === 'license.cleaned' && w.path === 'drivers[0].licenseNumber'));
  assert.ok(formatted.warnings.some((w) => w.level === 'info' && w.code === 'license.cleaned' && w.path === 'drivers[1].licenseNumber'));

  // Lowercase without punctuation uppercases silently without license.cleaned noise.
  const lower = at({ drv_lic_1: 's1234567' });
  assert.equal(lower.record.drivers[0].licenseNumber, 'S1234567');
  assert.ok(!lower.warnings.some((w) => w.code === 'license.cleaned'));

  // Excluded, unlicensed, State ID, permit, or digitless placeholders stay verbatim (never cleaned into a DL).
  for (const placeholder of ['Excluded', 'No license', 'Not licensed', 'State ID', 'State ID 123456', 'Permit #98765', 'S123-4567 (Excluded)', 'Will provide']) {
    const r = at({ drv_lic_2: placeholder });
    assert.equal(r.record.drivers[1].licenseNumber, placeholder, placeholder);
    assert.equal(isValidLicenseNumber(r.record.drivers[1].licenseNumber), false, placeholder);
    assert.ok(!r.warnings.some((w) => w.code === 'license.cleaned' && w.path === 'drivers[1].licenseNumber'), placeholder);
  }
  assert.equal(isValidLicenseNumber('K12345678'), true);
  assert.equal(isValidLicenseNumber(null), false);
});

test('intake raises checks for duplicate Spouse drivers or Spouse when Named Insured is not Married', () => {
  const at = (changes) => ok(readIntake({ ...current.raw, ...changes }, { today }));
  const codes = (r) => r.warnings.map((w) => `${w.level} ${w.code} ${w.path}`);

  // Single Spouse with Married Named Insured -> clean.
  const cleanSpouse = at({ drv_marital_1: 'Married', drv_relation_2: 'Spouse' });
  assert.ok(!cleanSpouse.warnings.some((w) => w.code.startsWith('spouse.')));

  // Duplicate Spouse drivers (>1) -> check spouse.duplicate.
  const dupSpouse = at({
    drv_marital_1: 'Married',
    drv_relation_2: 'Spouse',
    drv_first_3: 'Taylor',
    drv_last_3: 'Sample',
    drv_dob_3: '05/06/1986',
    drv_relation_3: 'Spouse',
    drv_lic_3: 'S3333333',
    drv_state_3: 'TN',
  });
  assert.ok(codes(dupSpouse).includes('check spouse.duplicate drivers'));
  assert.ok(!codes(dupSpouse).some((c) => c.includes('spouse.not-married')));

  // Spouse exists while Named Insured is Widowed (session e4599f95 pattern) -> both checks when >1 Spouse.
  const widowedWithSpouses = at({
    drv_marital_1: 'Widowed',
    drv_relation_2: 'Spouse',
    drv_first_3: 'Taylor',
    drv_last_3: 'Sample',
    drv_dob_3: '05/06/1986',
    drv_relation_3: 'Spouse',
    drv_lic_3: 'S3333333',
    drv_state_3: 'TN',
  });
  assert.ok(codes(widowedWithSpouses).includes('check spouse.duplicate drivers'));
  assert.ok(codes(widowedWithSpouses).includes('check spouse.not-married drivers[0].maritalStatus'));

  // Single Spouse while Named Insured is Single -> spouse.not-married only.
  const singleWithSpouse = at({ drv_marital_1: 'Single', drv_relation_2: 'Spouse' });
  assert.ok(codes(singleWithSpouse).includes('check spouse.not-married drivers[0].maritalStatus'));
  assert.ok(!codes(singleWithSpouse).some((c) => c.includes('spouse.duplicate')));
});

test('orderedDrivers places a single Spouse at index 1 when Named Insured is Married', () => {
  const insured = { first: 'Jordan', relation: 'Insured', maritalStatus: 'Married' };
  const child = { first: 'Casey', relation: 'Child', maritalStatus: 'Single' };
  const spouse = { first: 'Alex', relation: 'Spouse', maritalStatus: 'Married' };
  const other = { first: 'Pat', relation: 'Other', maritalStatus: 'Single' };

  // [Insured (Married), Child, Spouse, Other] -> Spouse sorted to index 1.
  assert.deepEqual(
    orderedDrivers({ drivers: [insured, child, spouse, other] }).map((d) => d.first),
    ['Jordan', 'Alex', 'Casey', 'Pat'],
  );
  // [Child, Insured (Married), Other, Spouse] -> Insured at 0, Spouse at 1.
  assert.deepEqual(
    orderedDrivers({ drivers: [child, insured, other, spouse] }).map((d) => d.first),
    ['Jordan', 'Alex', 'Casey', 'Pat'],
  );
  // Non-Married Named Insured -> intake order preserved after Insured.
  const widowed = { ...insured, maritalStatus: 'Widowed' };
  assert.deepEqual(
    orderedDrivers({ drivers: [widowed, child, spouse] }).map((d) => d.first),
    ['Jordan', 'Casey', 'Alex'],
  );
  // Duplicate Spouse drivers (>1) -> ambiguous, intake order preserved after Insured.
  const spouse2 = { first: 'Taylor', relation: 'Spouse', maritalStatus: 'Married' };
  assert.deepEqual(
    orderedDrivers({ drivers: [insured, child, spouse, spouse2] }).map((d) => d.first),
    ['Jordan', 'Casey', 'Alex', 'Taylor'],
  );
});
