// @ts-check
// Contracts of the commercial intake's checks (src/normalize.js and the parsers it shares in src/shared/)
// that tasks keep breaking without noticing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readIntakeFields } from '../src/intake.js';
import { normalizeIntake, rederive } from '../src/normalize.js';

const SOURCE = ['../src/normalize.js', ...fs.readdirSync(new URL('../src/shared/', import.meta.url)).filter((f) => f.endsWith('.js')).map((f) => `../src/shared/${f}`)]
  .map((f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');

// Every check's code goes into the usage log (src/usage.js), and the weekly signals and the learner
// count each code over time. A renamed code splits that history: change a check's level or message,
// not its code. A new check adds its code here; a check taken out drops it here on purpose.
const CODES = [
  'address.city-state-joined', 'address.missing', 'address.no-city', 'address.no-commas', 'address.no-zip',
  'address.standardized', 'address.unparsed', 'address.verify', 'auto-limit.missing', 'auto-limit.other', 'cargo-deductible.missing', 'cargo-limit.implausible',
  'cargo-limit.missing', 'cdl-year.missing', 'cdl-year.without-cdl', 'cdl.blank-with-year', 'claims.blank',
  'company.none', 'coverage.ntl', 'coverage.ntl-cargo', 'coverage.ntl-filings', 'coverage.ntl-form',
  'coverage.ntl-primary', 'dob.invalid', 'dob.missing', 'dob.unusual-age', 'dot.none', 'dot.pending',
  'drivers.none', 'drivers.owner-excluded', 'drivers.owner-name-differs', 'drivers.owner-not-listed',
  'eld-brand.missing', 'email.invalid', 'fein.invalid', 'fein.none', 'filings-which.missing',
  'filings.no-number', 'form.unknown-fields', 'gl-limit.missing', 'hazmat.yes', 'id.invalid',
  'license-state.missing', 'license.cleaned', 'license.excluded', 'license.missing',
  'license.state-mismatch', 'mc.none', 'name.middle-initial', 'name.missing-part', 'name.multi-word-first',
  'name.suffix', 'ownership.missing', 'ownership.notes', 'phone.invalid', 'plate.ambiguous',
  'prior-expiration.expired', 'prior-expiration.invalid', 'prior.carrier-is-quoted', 'prior.incomplete', 'prior.no-pop',
  'prior.none', 'prior.personal-auto', 'prior.tenure', 'radius.missing', 'radius.not-miles', 'radius.range',
  'radius.unit', 'vehicle-type.missing', 'vehicle-type.no-tractor', 'vehicle-value.invalid',
  'vehicle-year.invalid', 'vehicles.none', 'vin.invalid', 'vin.missing', 'year-established.invalid',
  'years-experience.invalid', 'years-experience.new', 'years-in-business.default', 'years-in-business.notes',
];
const emitted = () => {
  const set = new Set();
  for (const m of SOURCE.matchAll(/\b(?:check|info|chk|warn|add)\(\s*'([a-z0-9][a-z0-9.-]*\.[a-z0-9.-]+)'/g)) set.add(m[1]);
  for (const m of SOURCE.matchAll(/\bcode:\s*'([a-z0-9][a-z0-9.-]*\.[a-z0-9.-]+)'/g)) set.add(m[1]);
  for (const m of SOURCE.matchAll(/codes:\s*\[([^\]]*)\]/g)) for (const c of m[1].matchAll(/'([^']+)'/g)) set.add(c[1]);
  return [...set].sort();
};
test('the intake\'s check codes are the logged ones: none renamed or dropped by accident', () => {
  const now = emitted();
  assert.deepEqual(CODES.filter((c) => !now.includes(c)), [], 'a logged check code is gone: keep the code (change its level or message), or drop it here on purpose');
  assert.deepEqual(now.filter((c) => !CODES.includes(c)), [], 'a new check code: add it to CODES');
});

// An agent's edit re-runs the edited box's checks (rederive); they must say what loading that value
// would have said, at the same level, or a check disappears or changes after an edit.
const today = { today: new Date('2026-09-30') };
const raw = await readIntakeFields(pdfjs, new Uint8Array(fs.readFileSync(new URL('./fixtures/sample-intake.pdf', import.meta.url))));
/** @param {{ warnings: { code: string, path?: string, level: string }[] }} r */
const nameChecks = (r) => r.warnings.filter((w) => w.path?.startsWith('drivers[0].') && /^name\./.test(w.code)
  && !String(/** @type {any} */ (w).msg).startsWith('No longer applies')).map((w) => `${w.code}:${w.level}`).sort();
test('a driver\'s name edited in the panel gets the checks loading it would give', () => {
  for (const [first, last] of [['JORDAN', 'EXAMPLO'], ['JUAN CARLOS', 'EXAMPLO'], ['Mary Ann', 'Sample'], ['JUAN CARLOS ANDRES', 'EXAMPLO'],
    ['JORDAN EXAMPLO', 'EXAMPLO'], ['Jordan Garcia', 'Garcia-Lopez'], ['', 'EXAMPLO'], ['JORDAN', '']]) {
    const loaded = /** @type {any} */ (normalizeIntake({ ...raw, drv_first_1: first, drv_last_1: last }, today));
    const edited = /** @type {any} */ (normalizeIntake({ ...raw, drv_first_1: 'SAM', drv_last_1: 'PLAIN' }, today));
    Object.assign(edited.record.drivers[0], { first: first || null, last: last || null });
    rederive(edited.record, 'drivers[0].first', { ...today, intake: edited });
    rederive(edited.record, 'drivers[0].last', { ...today, intake: edited });
    assert.deepEqual(nameChecks(edited), nameChecks(loaded), `"${first}" "${last}"`);
  }
});
