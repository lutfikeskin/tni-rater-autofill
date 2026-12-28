#!/usr/bin/env node
// @ts-nocheck -- not type-checked yet (audit 2026-11-07, QA-08): fix its errors and take this line out
// AmWINS end to end, without the live site: the saved Business Auto application
// (test/fixtures/amwins/application.html, client details removed) with the site's behaviour
// played by test/fixtures/amwins/mock.js, filled step by step by the real fill engine and AmWINS
// rules the way the side panel does it (fill, Save & Continue when nothing is left, fill the next
// step). Then every answer is checked against what TNI expects.
//
//   npm run mock:amwins               # exits 1 when an answer is wrong or a step stops
//   npm run mock:amwins -- --headed   # watch it
//   npm run mock:amwins -- --reversed # Import Valid Records draws the rows in the other order:
//                                     # each vehicle's answers must still land on its own row

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { buildPlan } from '../src/plan.js';
import { amwins } from '../src/carriers/amwins.js';
import { assertReportResolutions } from '../test/resolution-check.mjs';
import { kitCode } from './lib/kit.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const headed = process.argv.includes('--headed');
// AmWINS' page adapter goes in before the engine, as the side panel injects it (`pageAdapter`).
// The engine is built from src/kit/ (scripts/lib/kit.mjs), as the package does it.
const PAGEKIT = [...['field-key.js', 'carriers/amwins.js'].map(file => fs.readFileSync(path.join(root, 'src/content', file), 'utf8')), await kitCode()].join('\n');

// A synthetic client like the recorded quotes: an expediter with box trucks, no company name, and
// (as on those intakes) no marital status, so the agent answers it here (AGENT_ANSWERS).
// Three vehicles, as on the 2026-10-05 quote: the Coverages step asks its "Exclude …" boxes once
// per vehicle, and every vehicle's row must be answered.
const record = {
  // Loaded on the recorded quote's day, so the prior policy (expiring 12/01/2026) stays current
  // whatever today's date is: an expired one adds "EXPIRED" to the remarks (priorPolicyExpired).
  loadedOn: '10/05/2026',
  applicant: { name: null, dot: '1234567', mc: 'MC-765432', owner1: 'SAMPLE', phone: '(402) 555-0100', email: 'client@example.test', yearsInBusiness: null, yearsExperience: 7, yearEstablished: null },
  garaging: { street: '1 Test Way', unit: null, city: 'Omaha', state: 'NE', zip: '68102' },
  operations: { businessClass: 'Expediter', whatHaul: 'General freight hauler', radius: 'Unlimited', radiusMiles: null, hazmat: false, filingsRequired: true, filingsWhich: 'Federal Liability Filing', vehicleOwnership: 'Owned' },
  drivers: [{ first: 'SAMPLE A', middle: null, last: 'DRIVER', dob: '01/02/1968', licenseNumber: 'H1234567', licenseState: 'NE', maritalStatus: null }],
  vehicles: ['54DC4W1B0KS800000', '54DC4W1B2KS800001', '54DC4W1B4KS800002']
    .map((vin) => ({ type: 'Box Truck', year: 2019, make: 'ISUZU', model: 'NPR', vin, value: 45000 })),
  // AmWINS has no trailer section: the trailer is a line of the disclosure text (2026-10-08).
  trailers: [{ type: 'Dry Van', year: 2015, make: 'GREAT DANE', model: null, vin: '1GRAA0627FB700000', value: 25000 }],
  priorInsurance: [{ type: 'Commercial Auto', carrier: 'PROGRESSIVE', limit: '$1M CSL', expiration: '12/01/2026' }],
  coverage: { autoLiabLimit: '$1M', cargo: true, cargoLimit: 100000, cargoDeductible: 1000 },
  claims: { hasClaims: false },
};

// What each answer must be when the run ends. [selector, expected] — a radio group by its name.
const EXPECT = [
  ['#name', 'SAMPLE DRIVER'], ['#ownerName', 'SAMPLE DRIVER'], ['#ownerDob', '01/02/1968'],
  ['#mailingAddress', '1 Test Way'], ['#mailingCity', 'Omaha'], ['#mailingState', 'Nebraska'], ['#mailingZip', '68102'], ['#businessPhone', '4025550100'],
  ['#entityType', 'SOLE PROPRIETOR'], ['#yrsInBusiness', '5+'], ['#yearBusinessEstablished', String(new Date().getFullYear())],
  ['radio:isNonProfit', 'No'], ['#inspectionContactName', 'SAMPLE DRIVER'], ['#inspectionContactOfficePhone', '4025550100'],
  ['#inspectionContactEmail', 'client@example.test'], ['radio:isSingleContact', 'Yes'], ['#sameAsMailingAddress0_0_', true],
  ['#garagePanel [data-id="address"]', '1 Test Way'], ['#garagePanel [data-id="city"]', 'Omaha'], ['#garagePanel [data-id="state"]', 'Nebraska'], ['#garagePanel [data-id="zip"]', '68102'],
  ['#natureOfBusiness', 'TRANSPORTATION'], ['#classCodeAndDescription', '484122 - General freight trucking, long-distance, less-than-truckload (LTL)'], ['#operationDescription', 'Trucking for Hire - Other for hire trucking'],
  ['#retailOrServiceOperationPert', '0'],
  ...[0, 1, 2].map((n) => [`#priorCarrierCoveragePanel${n} [data-id="carrierName"]`, 'NO PRIOR']),
  ['radio:valuedLossRuns', 'No'], ['radio:anyPriorLoss', 'No'], ['radio:hasAdditionalInterest', 'No'], ['#waiverType', 'NONE'],
  ['radio:fillingRequired', 'Yes'], ['#hasDotNumber', true], ['#hasMcNumber', true], ['#noNumber', false], ['#dotNumber', '1234567'], ['#mcNumber', '765432'],
  ['#howLongFederalOperatingAuthorityActive', 'MORE THAN 3 YEARS'], ['#howLongWithCurrentCarrier', '1 TO 2 YEARS'], ['radio:canProvideClaimFreeLossRun', 'No'], ['radio:federalBmc91', 'Yes'], ['radio:federalLiabilityMcs90', 'Yes'], ['radio:federalCargoBmc32', 'No'],
  ['#driversPanel [data-id="firstName"]', 'SAMPLE A'], ['#driversPanel [data-id="lastName"]', 'DRIVER'], ['#driversPanel [data-id="dateOfBirth"]', '01/02/1968'],
  ['#driversPanel [data-id="gender"]', 'MALE'], ['#driversPanel [data-id="martialStatus"]', 'MARRIED'], ['#driversPanel [data-id="licenseYear"]', '1985'],
  ['#driversPanel [data-id="licenseNumber"]', 'H1234567'], ['#driversPanel [data-id="licenseState"]', 'Nebraska'],
  ['#vehLookupVin', ''], ['#vehiclesPanel [data-id="vin"]', '54DC4W1B0KS800000'], ['#vehiclesPanel [data-id="bodyType"]', 'Box Truck'],
  ['#vehiclesPanel [data-id="grossVehicleWeight"]', '14500'], ['#marketValue', /45,?000/], ['#vehiclesPanel [data-id="usageType"]', 'FOR HIRE'],
  ['#vehiclesPanel [data-id="radius"]', '201 + MILES'], ['radio:permanentlyAttachedEquipment_0_', 'No'],
  ['#cslLiabilityLimit', '$1M'], ['#medicalPayment', '$5,000'], ['radio:uninsuredMotorists', 'Yes'], ['#uninsuredMotoristsLimit', '$100K'],
  ['#comprehensiveDeductible', '$1,000'], ['#collisionDeductible', '$1,000'], ['radio:hasWaiverOfCollision', 'No'], ['#towingAndLaborReimbursement', '$75'],
  ['#transportationExpenseReimbursement', '$40 day / $1,200 total'],
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`#autoSymbol${n}`, n === 6]),
  // Every vehicle's row (data-id 0-2), ticked or not, and nothing left for the agent there.
  ...[0, 1, 2].flatMap((row) => ['medicalPayment', 'uninsuredMotorists', 'comprehensiveDeductible', 'collisionDeductible', 'towingAndLaborReimbursement', 'transportationExpenseReimbursement']
    .map((c) => [`#vehicleCoveragesPanel > .app-rp-section[data-id="${row}"] [data-id="${c}Exclude"]`, false])),
  ...['subsidiaryToOther', 'subsidiary', 'safetyInfo', 'hazardExposure', 'otherInsurance', 'coverageDenial', 'pastCriminalActivity', 'criminalActivityInPast5Years',
    'codeVoilation', 'finacialDefault', 'finacialJudgement', 'trust', 'foreignOperations', 'otherVenture', 'ownDrones', 'hireOtherToOperateDrones',
    'anyVehicleNotOwned', 'useTheirAuto', 'vehicleMaintenanceProgram', 'vehicleLeased', 'transportingHazardousMaterial', 'vehicleUsedByFamily',
    'mvrVerification', 'recruitingMethod', 'coveredByWC', 'ownedUnscheduledVehicle', 'convictionsMovingViolations'].map((n) => [`radio:${n}`, 'No']),
  ['radio:otherTopic', 'Yes'],
  ['#remarks', 'Motor Truck Cargo $100K with $1K Ded - Consumer Goods / Other Consumer Goods\nMore than 500 miles radius of operation\nTrailer - 2015 GREAT DANE Dry Van - VIN 1GRAA0627FB700000 - $25K\nPOP Commercial - Progressive - $1M CSL - Exp Date 12/01/2026'],
  ['#accept', false],
];
// Left for the agent on purpose (facts the intake doesn't give, plan.js `source: 'fact'`, since
// 2026-10-09): the runner answers them as the agent would, then fills again (the side panel never
// touches a field the agent changed). [label regex, selector, value]; a radio group by its name,
// value '1' Yes / '0' No. The declaration ends the run.
const AGENT_ANSWERS = [
  [/year business established/i, '#yearBusinessEstablished', String(new Date().getFullYear())],
  [/how long with current carrier/i, '#howLongWithCurrentCarrier', '1 TO 2 YEARS'],
  [/claim free loss run/i, 'radio:canProvideClaimFreeLossRun', '0'],
  [/valued loss runs/i, 'radio:valuedLossRuns', '0'],
  // Gender (MALE) and license year (birth year + 17: 1985) are TNI standards since 2026-10-10:
  // filled by the extension, not answered here (EXPECT checks them).
  [/mar[it]+al status/i, '#driversPanel [data-id="martialStatus"]', 'MARRIED'],
  [/^vehicle leased$|leased to others/i, 'radio:vehicleLeased', '0'],
];
const DECLARATION = /i declare/i;

// --reversed: the mock draws the imported rows last VIN first (?import=reversed), and each
// vehicle gets its own type and value, so an answer put on the row at the vehicle's position
// would show. The rows' answers are then expected per row (data-id 2 holds the first vehicle).
const reversed = process.argv.includes('--reversed');
if (reversed) {
  [['Box Truck', 45000], ['Cargo Van', 30000], ['Pickup Truck', 52000]].forEach(([type, value], i) => Object.assign(record.vehicles[i], { type, value }));
}
const ROW_ANSWERS = ['#vehiclesPanel [data-id="vin"]', '#vehiclesPanel [data-id="bodyType"]', '#marketValue'];
const expected = !reversed ? EXPECT : [
  ...EXPECT.filter(([sel]) => !ROW_ANSWERS.includes(sel)),
  ...record.vehicles.flatMap((v, i) => {
    const row = `#vehiclesPanel > .app-rp-section[data-id="${record.vehicles.length - 1 - i}"]`;
    return [[`${row} [data-id="vin"]`, v.vin], [`${row} [data-id="bodyType"]`, v.type], [`${row} [data-id="costNew"]`, new RegExp(String(v.value).replace(/(\d)(\d{3})$/, '$1,?$2'))]];
  }),
];

const browser = await chromium.launch({ headless: !headed });
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message)));
const fixtureUrl = pathToFileURL(path.join(root, 'test/fixtures/amwins/application.html'));
if (reversed) fixtureUrl.searchParams.set('import', 'reversed');
await page.goto(fixtureUrl.href);
await page.evaluate(PAGEKIT);

const plan = buildPlan(record, amwins, {});
const done = new Set();
const skip = new Set();
const lines = [];
// Questions the rules didn't recognise ("Unfamiliar question — left for you"). An unticked box
// already reads as its expected answer, so this is what shows a row the rules missed.
const unfamiliar = [];
let stoppedAt = null;
let reachedDeclaration = false;
let totalMs = 0;
for (let i = 0; i < 12; i++) {
  const step = await page.evaluate(() => document.querySelector('.form-tab:not([style*="none"])')?.getAttribute('data-title'));
  const t0 = Date.now();
  const report = await page.evaluate(([p, o]) => globalThis.__raterKit.fill(p, o), [plan, { advance: amwins.advance, layoutSteps: amwins.layoutSteps, batch: !process.argv.includes('--no-batch') && !!amwins.batch, doneActions: [...done], skip: [...skip], optional: amwins.optional ?? [], maxRounds: 120 }]);
  // Each item's resolution agrees with its list and fields (test/resolution-check.mjs).
  assertReportResolutions(report, plan, `AmWINS ${step}`);
  for (const a of report.actions ?? []) done.add(a.id);
  unfamiliar.push(...(report.unknown ?? []).map((x) => `${step}: ${x.label}`));
  const list = (k) => (report[k] ?? []).map((x) => x.label + (x.reason ? ` (${x.reason})` : ''));
  const ms = Date.now() - t0;
  totalMs += ms;
  lines.push(`## ${step} (${(ms / 1000).toFixed(1)} s, ${report.rounds} rounds)`, `filled ${report.filled.length}: ${list('filled').join(' · ')}`);
  for (const k of ['failed', 'noData', 'unknown', 'leftRequired']) if (report[k]?.length) lines.push(`${k}: ${list(k).join(' · ')}`);
  if (report.actions?.length) lines.push(`clicked: ${report.actions.map((a) => a.text).join(' · ')}`);
  lines.push(report.advanced ? `→ ${report.advanced}` : `stopped: ${report.blockers.join(' · ') || 'nothing left'}`, '');
  if (!report.advanced) {
    const all = [...report.noData, ...report.unknown, ...report.failed, ...report.leftRequired];
    if (all.some((x) => DECLARATION.test(x.label)) && all.every((x) => DECLARATION.test(x.label))) { reachedDeclaration = true; break; }
    // The agent's answers on the declaration's step (vehicles leased to others) come first.
    const left = all.filter((x) => !DECLARATION.test(x.label));
    const answers = left.map((x) => [x, AGENT_ANSWERS.find(([re]) => re.test(x.label))]);
    if (!left.length || answers.some(([, a]) => !a)) { stoppedAt = step; break; }
    for (const [x, [, sel, value]] of answers) {
      await page.evaluate(([sel, value]) => {
        const el = sel.startsWith('radio:') ? document.querySelector(`input[type=radio][name="${sel.slice(6)}"][value="${value}"]`) : document.querySelector(sel);
        if (el.type === 'radio') el.checked = true; else el.value = value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, [sel, value]);
      skip.add(x.key);
      lines.push(`(agent answered "${x.label}")`);
    }
    continue;
  }
  // Like the side panel: wait for the background save and reload, and for the next step.
  await page.waitForFunction((before) => !globalThis.__raterKit.busy() && document.querySelector('.form-tab:not([style*="none"])')?.getAttribute('data-title') !== before, step, { timeout: 15000 });
  await page.waitForTimeout(300);
}

const actual = await page.evaluate((expect) => expect.map(([sel]) => {
  if (sel.startsWith('radio:')) {
    const checked = [...document.querySelectorAll(`input[type=radio][name="${sel.slice(6)}"]`)].find((r) => r.checked);
    return checked ? (checked.value === '1' ? 'Yes' : checked.value === '0' ? 'No' : checked.value) : '';
  }
  const el = document.querySelector(sel);
  if (!el) return '(not on the page)';
  if (el.type === 'checkbox') return el.checked;
  // A date counts once the date picker took it (that's what the site saves).
  if (el.classList.contains('datepicker-input')) return el._pickerDate ?? '(not taken by the date picker)';
  if (el.tagName === 'SELECT') return el.selectedOptions[0]?.text.trim() ?? '';
  return el.value;
}), expected);
const wrong = expected.map(([sel, want], i) => ({ sel, want, got: actual[i] }))
  .filter(({ want, got }) => (want instanceof RegExp ? !want.test(String(got)) : got !== want));
const mock = await page.evaluate(() => window.__amwinsMock);
await browser.close();

lines.push(`Filling time: ${(totalMs / 1000).toFixed(1)} s`);
lines.push(`Steps seen: ${mock.steps.join(' → ')} · Save & Continue ×${mock.saves} · Import Data ×${mock.lookups}, Import Valid Records ×${mock.imports} · Default all No ×${mock.defaults} · Submit ${mock.submitted ? 'CLICKED' : 'never clicked'}`);
if (errors.length) lines.push(`Page errors: ${errors.join(' | ')}`);
lines.push('', wrong.length ? `${wrong.length} wrong answer(s):` : `All ${expected.length} answers as expected${reversed ? ' (rows imported in reverse order)' : ''}.`);
for (const w of wrong) lines.push(`  ${w.sel}: expected ${JSON.stringify(String(w.want))}, got ${JSON.stringify(w.got)}`);
if (unfamiliar.length) lines.push(`${unfamiliar.length} question(s) left unfamiliar:`, ...unfamiliar.map((u) => `  ${u}`));
if (stoppedAt) lines.push(`Stopped on ${stoppedAt} with something left that isn't the agent's.`);
else if (reachedDeclaration) lines.push('Reached the declaration: everything before it was filled; the declaration and Submit are the agent\'s.');
console.log(lines.join('\n'));
process.exit(wrong.length || unfamiliar.length || stoppedAt || !reachedDeclaration || mock.submitted || errors.length ? 1 : 0);
