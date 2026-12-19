// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan } from '../src/plan.js';
import { matchOption, exceedsTarget } from '../src/kit/apply.js';
import { progressivePa } from '../src/carriers/progressive-pa.js';
import { readPremium, premiumHere } from '../src/premium.js';

/** Synthetic personal-auto client record covering all steps. */
const baseRecord = () => ({
  product: 'personal-auto',
  applicant: { name: 'Jordan Sample', phone: '(555) 010-0142', email: 'sample.client@example.com', applicationDate: '11/20/2026' },
  garaging: { street: '100 Example St', unit: 'Apt 2B', city: 'Knoxville', state: 'TN', zip: '37901' },
  residence: { timeAtAddress: '3 years', priorAddress: null, ownership: 'Own' },
  drivers: [
    {
      first: 'Jordan', middle: 'A', last: 'Sample', suffix: null, dob: '02/03/1985', gender: 'Female',
      maritalStatus: 'Married', relation: 'Insured', licenseNumber: 'S1234567', licenseState: 'TN',
      yearLicensed: 2003, occupation: 'Teacher', education: "Bachelor's Degree",
      matureCourse: true, goodStudent: null, distantStudent: null,
    },
    {
      first: 'Alex', middle: null, last: 'Sample', suffix: 'Jr', dob: '04/05/1984', gender: 'Male',
      maritalStatus: 'Married', relation: 'Spouse', licenseNumber: 'S7654321', licenseState: 'TN',
      yearLicensed: 2002, occupation: 'Retired', education: "Bachelor's Degree",
      matureCourse: null, goodStudent: null, distantStudent: null,
    },
    {
      first: 'Casey', middle: null, last: 'Sample', suffix: null, dob: '07/09/2007', gender: 'Male',
      maritalStatus: 'Single', relation: 'Child', licenseNumber: 'S9999999', licenseState: 'TN',
      yearLicensed: 2025, occupation: 'Student', education: 'High school diploma or GED',
      matureCourse: null, goodStudent: true, distantStudent: null,
    },
  ],
  vehicles: [
    {
      year: 2019, make: 'Honda', model: 'Accord', vin: '1HGCM82633A004352',
      use: 'Commute to/from work or school', ownership: 'Financed', value: 18500,
      ownedFor: 'Less than 6 months', annualMiles: 12000, commuteMiles: 15, commuteDays: 5,
      damage: false, fullCoverage: true,
      lienholder: { name: 'Example Credit Union', street: '1 Bank Way', city: 'Dallas', state: 'TX', zip: '75201' },
    },
    {
      year: 2015, make: 'Toyota', model: 'Corolla', vin: '1HGCM82633A004353',
      use: 'Pleasure/Personal', ownership: 'Owned', value: null,
      ownedFor: '3+ years', annualMiles: '50,000+', commuteMiles: null, commuteDays: null,
      damage: true, fullCoverage: false,
      lienholder: { name: null, street: null, city: null, state: null, zip: null },
    },
  ],
  trailers: [],
  priorInsurance: [{ currentlyInsured: true, carrier: 'Example Mutual', limit: '$50k/$100k', insuredFor: '1-3 years', expiration: '12/31/2026' }],
  coverage: { liabilityLimit: '100/300/100', compDeductible: '$500', collDeductible: '$1,000' },
  notes: { text: null },
});

const bySel = (plan, sel) => plan.find((s) => s.selector === sel);
const byAction = (plan, id) => plan.find((s) => s.kind === 'action' && s.baseAction === id);

test('Named Insured maps insured driver, contact, address, and TNI standards (D1-D3)', () => {
  const plan = buildPlan(baseRecord(), progressivePa, {});
  assert.equal(bySel(plan, '#NamedInsured_Embedded_Questions_List_FirstName').value, 'Jordan');
  assert.equal(bySel(plan, '#NamedInsured_Embedded_Questions_List_MiddleInitial').value, 'A');
  assert.equal(bySel(plan, '#NamedInsured_Embedded_Questions_List_LastName').value, 'Sample');
  assert.equal(bySel(plan, '#NamedInsured_Embedded_Questions_List_DateOfBirth').value, '02/03/1985');
  assert.equal(bySel(plan, '#NamedInsured_Embedded_Questions_List_Gender').value, 'Female');
  assert.equal(bySel(plan, '#NamedInsured_PhoneNumbers_List_0_Embedded_Questions_List_PhoneType').value, 'Cell');
  assert.equal(bySel(plan, '#NamedInsured_PhoneNumbers_List_0_Embedded_Questions_List_PhoneType').source, 'standard');
  assert.equal(bySel(plan, '#NamedInsured_PhoneNumbers_List_0_Embedded_Questions_List_PhoneNumber').value, '555-010-0142');
  const addr = bySel(plan, '#NamedInsured_Embedded_Questions_List_MailingAddress');
  assert.equal(addr.kind, 'address-suggest');
  assert.equal(addr.value, '100 Example St, Knoxville, TN 37901');
  assert.equal(addr.fallback, '100 Example St');
  assert.equal(bySel(plan, 'input[type="checkbox"][aria-labelledby="helpTextToggleLabel"]').ignore, true);
  assert.equal(bySel(plan, '#NamedInsured_Embedded_Questions_List_State').value, 'Tennessee');
  assert.equal(bySel(plan, '#NamedInsured_Embedded_Questions_List_RecentlyMoved').value, 'No');
  assert.equal(bySel(plan, '#NamedInsured_Embedded_Questions_List_RecentlyMoved').source, 'derived');
  assert.equal(bySel(plan, '#NamedInsured_Embedded_Questions_List_DisclosureProvided').value, 'Yes');
  assert.equal(bySel(plan, '#NamedInsured_Embedded_Questions_List_DisclosureProvided').source, 'standard');

  // D2: blank timeAtAddress & priorAddress -> TNI standard No; priorAddress set -> derived Yes; <2 months -> derived Yes; bare >=2 -> derived No.
  const blankMove = baseRecord();
  blankMove.residence.timeAtAddress = null;
  const bm = bySel(buildPlan(blankMove, progressivePa, {}), '#NamedInsured_Embedded_Questions_List_RecentlyMoved');
  assert.deepEqual([bm.value, bm.source], ['No', 'standard']);

  const bareNum = baseRecord();
  bareNum.residence.timeAtAddress = '5';
  const bn = bySel(buildPlan(bareNum, progressivePa, {}), '#NamedInsured_Embedded_Questions_List_RecentlyMoved');
  assert.deepEqual([bn.value, bn.source], ['No', 'derived']);

  const moved = baseRecord();
  moved.residence.priorAddress = '55 Old Rd, Nashville, TN 37201';
  const mv = bySel(buildPlan(moved, progressivePa, {}), '#NamedInsured_Embedded_Questions_List_RecentlyMoved');
  assert.deepEqual([mv.value, mv.source], ['Yes', 'derived']);

  const shortStay = baseRecord();
  shortStay.residence.timeAtAddress = '1 month';
  const ss = bySel(buildPlan(shortStay, progressivePa, {}), '#NamedInsured_Embedded_Questions_List_RecentlyMoved');
  assert.deepEqual([ss.value, ss.source], ['Yes', 'derived']);

  // Comparators & compound durations: "< 2 months" -> Yes, "0 years 6 months" -> No,
  // "0 years 1 month" -> Yes, "> 2 months" -> No, ambiguous upper/lower bounds -> null (fact).
  for (const [timeAtAddress, expectedVal, expectedSrc] of [
    ['< 2 months', 'Yes', 'derived'],
    ['under 1 month', 'Yes', 'derived'],
    ['0 years 1 month', 'Yes', 'derived'],
    ['0 years 6 months', 'No', 'derived'],
    ['> 2 months', 'No', 'derived'],
    ['<= 2 months', null, 'fact'],
    ['less than 1 year', null, 'fact'],
    ['under 6 months', null, 'fact'],
    ['over 1 month', null, 'fact'],
  ]) {
    const rec = baseRecord();
    rec.residence.timeAtAddress = timeAtAddress;
    const step = bySel(buildPlan(rec, progressivePa, {}), '#NamedInsured_Embedded_Questions_List_RecentlyMoved');
    assert.deepEqual([step.value, step.source], [expectedVal, expectedSrc], `timeAtAddress="${timeAtAddress}"`);
  }

  // Second name in first-name box splits to First Name + Middle Initial on both Named Insured and Household Members.
  const twoWord = baseRecord();
  twoWord.drivers[0].first = 'Jordan Michael';
  twoWord.drivers[0].middle = null;
  twoWord.drivers[1].first = 'Alex Patronymic';
  twoWord.drivers[1].middle = null;
  const tp = buildPlan(twoWord, progressivePa, {});
  assert.equal(bySel(tp, '#NamedInsured_Embedded_Questions_List_FirstName').value, 'Jordan');
  assert.equal(bySel(tp, '#NamedInsured_Embedded_Questions_List_MiddleInitial').value, 'M');
  assert.equal(bySel(tp, '#People_Drivers_List_0_Embedded_Questions_List_FirstName').value, 'Jordan');
  assert.equal(bySel(tp, '#People_Drivers_List_0_Embedded_Questions_List_MiddleInitial').value, 'M');
  assert.equal(bySel(tp, '#People_Drivers_List_1_Embedded_Questions_List_FirstName').value, 'Alex');
  assert.equal(bySel(tp, '#People_Drivers_List_1_Embedded_Questions_List_MiddleInitial').value, 'P');
});

test('Products maps effective date, named operator, VIN, ownership buckets, mileage, rideshare/delivery, and actions (D4-D8)', () => {
  const plan = buildPlan(baseRecord(), progressivePa, {});
  const eff = bySel(plan, '#ProductsAA_Embedded_Questions_List_PolicyEffectiveDate');
  assert.match(String(eff.value), /^\d{2}\/\d{2}\/\d{4}$/);
  assert.equal(eff.trustPage, true);
  assert.equal(bySel(plan, 'input[id^="ProductsAA_Embedded_Questions_List_NamedOperatorIndicator_"]').value, false);
  assert.equal(bySel(plan, '#ProductsAA_Vehicles_List_0_Embedded_Questions_List_TypeCode').value, '1981 & Newer - Autos, Pickups, Vans, and Utility Vehicles');
  assert.equal(bySel(plan, '#ProductsAA_Vehicles_List_0_Embedded_Questions_List_Vin').value, '1HGCM82633A004352');
  // D7 overlapping buckets
  const own0 = bySel(plan, '#ProductsAA_Vehicles_List_0_Embedded_Questions_List_LengthOfOwnership');
  assert.deepEqual([own0.value, own0.source], ['At least 1 month but less than 6 months', 'standard']);
  const own1 = bySel(plan, '#ProductsAA_Vehicles_List_1_Embedded_Questions_List_LengthOfOwnership');
  assert.deepEqual([own1.value, own1.source], ['At least 3 years but less than 5 years', 'standard']);
  // Vehicle use, commute follow-ups, & annual mileage (including TNI standard 8,000 - 9,999 when blank).
  assert.equal(bySel(plan, '#ProductsAA_Vehicles_List_0_Embedded_Questions_List_VehicleUse').value, 'Commute');
  assert.equal(bySel(plan, '#ProductsAA_Vehicles_List_0_Embedded_Questions_List_CommuteDaysPerWk').value, '5');
  assert.equal(bySel(plan, '#ProductsAA_Vehicles_List_0_Embedded_Questions_List_OneWayCommuteMiles').value, '15');
  assert.equal(bySel(plan, '#ProductsAA_Vehicles_List_1_Embedded_Questions_List_VehicleUse').value, 'Pleasure/Personal');
  assert.equal(bySel(plan, '#ProductsAA_Vehicles_List_0_Embedded_Questions_List_AnnualMileageForRate').value, '12,000 - 13,999');
  assert.equal(bySel(plan, '#ProductsAA_Vehicles_List_1_Embedded_Questions_List_AnnualMileageForRate').value, '30,000 - 99,999');
  const blankMiles = baseRecord();
  blankMiles.vehicles[0].annualMiles = null;
  const bmStep = bySel(buildPlan(blankMiles, progressivePa, {}), '#ProductsAA_Vehicles_List_0_Embedded_Questions_List_AnnualMileageForRate');
  assert.deepEqual([bmStep.value, bmStep.source, bmStep.standard], ['8,000 - 9,999', 'standard', true]);
  // Lienholder & Additional Interest modals recognized and left for agent (every: true).
  assert.equal(bySel(plan, '[id^="VehicleLienholdersViewModel_Lienholders_List_"]').every, true);
  assert.equal(bySel(plan, '[id^="AdditionalInterestViewModel_AdditionalInterests_List_"]').every, true);
  // D8 Rideshare / delivery: standard No when clean; held for agent when notes mention Uber/DoorDash.
  assert.equal(bySel(plan, '#ProductsAA_Vehicles_List_0_Embedded_Questions_List_VehicleTransportNetworkCompanyIndicator').value, 'No');
  assert.equal(bySel(plan, '#ProductsAA_Vehicles_List_0_Embedded_Questions_List_VehicleUseDelivery').value, 'No');

  const uber = baseRecord();
  uber.notes.text = 'Client drives Uber on weekends';
  const up = buildPlan(uber, progressivePa, {});
  const tnc = bySel(up, '#ProductsAA_Vehicles_List_0_Embedded_Questions_List_VehicleTransportNetworkCompanyIndicator');
  assert.deepEqual([tnc.value, tnc.source, tnc.manualOnly], [null, 'fact', true]);

  // Actions: addVehicle2 + immediate verifyVin1 + immediate verifyVin2 (no addVehicle3 for 2 vehicles).
  assert.ok(byAction(plan, 'addVehicle2'));
  assert.equal(byAction(plan, 'addVehicle3'), undefined);
  assert.equal(byAction(plan, 'verifyVin1').token, 'vinSearchButton_0');
  assert.equal(byAction(plan, 'verifyVin1').immediate, true);
  assert.equal(byAction(plan, 'verifyVin2').token, 'vinSearchButton_1');
  assert.equal(byAction(plan, 'verifyVin2').immediate, true);
  assert.equal(progressivePa.world, 'MAIN');
});

test('Household Members maps drivers, spouse second named insured, non-employed status, discounts, SR-22, and blank yearLicensed (D9-D15)', () => {
  const plan = buildPlan(baseRecord(), progressivePa, {});
  // Driver 0 (Insured): Teacher -> employment left for agent; matureCourse checked -> Yes.
  assert.equal(bySel(plan, '#People_Drivers_List_0_Embedded_Questions_List_EmploymentStatus').value, null);
  assert.equal(bySel(plan, '#People_Drivers_List_0_Embedded_Questions_List_EmploymentStatus').source, 'fact');
  assert.equal(bySel(plan, '#People_Drivers_List_0_ProductSpecificInformation_List_0_Embedded_Questions_List_DriverIncluded').value, 'Rated');
  assert.equal(bySel(plan, '#People_Drivers_List_0_Embedded_Questions_List_LicenseType').value, 'Personal Auto');
  assert.equal(bySel(plan, '#People_Drivers_List_0_Embedded_Questions_List_LicenseStatus').value, 'Valid');
  assert.equal(bySel(plan, '#People_Drivers_List_0_Embedded_Questions_List_LicenseNumber').trustPage, true);
  assert.equal(bySel(plan, '#People_Drivers_List_0_Embedded_Questions_List_LicenseNumber').masked, true);
  assert.equal(bySel(plan, 'input[id^="People_Drivers_List_0_Embedded_Questions_List_StateFiling_"]').value, false);
  assert.equal(bySel(plan, 'select#People_Drivers_List_0_ProductSpecificInformation_List_0_Embedded_Questions_List_SeniorDriver').value, 'Yes');
  // Driver 1 (Spouse): SecondNamedInsured -> Yes; Retired -> mapped non-employed status.
  assert.equal(bySel(plan, 'select#People_Drivers_List_1_ProductSpecificInformation_List_0_Embedded_Questions_List_SecondNamedInsured').value, 'Yes');
  assert.equal(bySel(plan, '#People_Drivers_List_1_Embedded_Questions_List_EmploymentStatus').value, 'Retired (not employed)');
  // Driver 2 (Child): SecondNamedInsured -> No; Student -> mapped; GoodStudent Yes, DistantStudent No (standard).
  assert.equal(bySel(plan, 'select#People_Drivers_List_2_ProductSpecificInformation_List_0_Embedded_Questions_List_SecondNamedInsured').value, 'No');
  assert.equal(bySel(plan, '#People_Drivers_List_2_Embedded_Questions_List_EmploymentStatus').value, 'Full time student (not employed or part-time employed)');
  assert.equal(bySel(plan, 'select#People_Drivers_List_2_ProductSpecificInformation_List_0_Embedded_Questions_List_GoodStudent').value, 'Yes');
  assert.equal(bySel(plan, 'select#People_Drivers_List_2_ProductSpecificInformation_List_0_Embedded_Questions_List_StudentLocation').value, 'No');
  assert.equal(bySel(plan, 'select#People_Drivers_List_2_ProductSpecificInformation_List_0_Embedded_Questions_List_StudentLocation').source, 'standard');
  // Actions: addDriver2 and addDriver3 for 3 drivers.
  assert.ok(byAction(plan, 'addDriver2'));
  assert.ok(byAction(plan, 'addDriver3'));
  assert.equal(byAction(plan, 'addDriver4'), undefined);

  // D11, D12, D13 edge cases: blank licenseNumber, blank yearLicensed, SR-22 in notes.
  const edge = baseRecord();
  edge.drivers[0].licenseNumber = null;
  edge.drivers[0].yearLicensed = null;
  edge.notes.text = 'Needs SR-22 filing';
  const ep = buildPlan(edge, progressivePa, {});
  assert.deepEqual([bySel(ep, '#People_Drivers_List_0_Embedded_Questions_List_LicenseType').value, bySel(ep, '#People_Drivers_List_0_Embedded_Questions_List_LicenseType').source], [null, 'fact']);
  assert.deepEqual([bySel(ep, '#People_Drivers_List_0_ProductSpecificInformation_List_0_Embedded_Questions_List_DriverYearsLicensed').value, bySel(ep, '#People_Drivers_List_0_ProductSpecificInformation_List_0_Embedded_Questions_List_DriverYearsLicensed').source], [null, 'fact']);
  assert.deepEqual([bySel(ep, 'input[id^="People_Drivers_List_0_Embedded_Questions_List_StateFiling_"]').value, bySel(ep, 'input[id^="People_Drivers_List_0_Embedded_Questions_List_StateFiling_"]').source], [null, 'fact']);

  // Review of #664: year licensed written as text ("10 yrs") is not blank; the note quotes it.
  const yl = '#People_Drivers_List_0_ProductSpecificInformation_List_0_Embedded_Questions_List_DriverYearsLicensed';
  assert.match(bySel(ep, yl).note, /^Driver 1: year licensed is blank on the intake/);
  const textYear = baseRecord();
  // The intake reader keeps text it couldn't take for a year (personal-auto/read.js).
  /** @type {any} */ (textYear.drivers[0]).yearLicensed = '10 yrs';
  const tp = bySel(buildPlan(textYear, progressivePa, {}), yl);
  assert.deepEqual([tp.value, tp.source], [null, 'fact']);
  assert.equal(tp.note, 'Driver 1: year licensed on the intake is "10 yrs", not a year — confirm years licensed.');

  // driverLooksExcluded scopes to the named driver when notes name one, and holds all drivers when unnamed.
  const namedExcl = baseRecord();
  namedExcl.notes.text = 'Exclude Casey from policy';
  const nep = buildPlan(namedExcl, progressivePa, {});
  assert.equal(bySel(nep, '#People_Drivers_List_0_ProductSpecificInformation_List_0_Embedded_Questions_List_DriverIncluded').value, 'Rated');
  assert.equal(bySel(nep, '#People_Drivers_List_1_ProductSpecificInformation_List_0_Embedded_Questions_List_DriverIncluded').value, 'Rated');
  assert.deepEqual([
    bySel(nep, '#People_Drivers_List_2_ProductSpecificInformation_List_0_Embedded_Questions_List_DriverIncluded').value,
    bySel(nep, '#People_Drivers_List_2_ProductSpecificInformation_List_0_Embedded_Questions_List_DriverIncluded').source,
  ], [null, 'fact']);

  const unnamedExcl = baseRecord();
  unnamedExcl.notes.text = 'Needs an excluded driver';
  const uep = buildPlan(unnamedExcl, progressivePa, {});
  for (const idx of [0, 1, 2]) {
    assert.equal(bySel(uep, `#People_Drivers_List_${idx}_ProductSpecificInformation_List_0_Embedded_Questions_List_DriverIncluded`).value, null);
  }
});

test('Additional Details and Coverages map prior insurance, standards, fullCoverage per vehicle, State Minimum, and premium (D16-D24)', () => {
  const plan = buildPlan(baseRecord(), progressivePa, {});
  assert.equal(bySel(plan, '#AdditionalDetails_ProductSpecificInformation_List_0_Embedded_Questions_List_InsuranceToday').value, 'Yes, currently insured');
  assert.equal(bySel(plan, '#AdditionalDetails_ProductSpecificInformation_List_0_Embedded_Questions_List_PriorCarrierIsProgressive').value, 'No');
  const priorBi = bySel(plan, '#AdditionalDetails_ProductSpecificInformation_List_0_Embedded_Questions_List_BodilyInjuryLimits');
  assert.equal(priorBi.value, 'Greater than State Minimum, Less than 100/300 or 100 CSL');
  assert.equal(priorBi.replace, false, 'prior/current BI limit keeps Progressive prefilled option');
  assert.equal(bySel(plan, '#AdditionalDetails_ProductSpecificInformation_List_0_Embedded_Questions_List_RecentAutoInsuranceCompanyPeriod').value, 'At least 1 year but less than 3 years');

  // priorTenureBand buckets month counts accurately across 12+, 36+, and 60+ months.
  for (const [insuredFor, expected] of [
    ['6 months', 'Less than 1 year'],
    ['11 months', 'Less than 1 year'],
    ['12 months', 'At least 1 year but less than 3 years'],
    ['18 months', 'At least 1 year but less than 3 years'],
    ['24 months', 'At least 1 year but less than 3 years'],
    ['36 months', 'At least 3 years but less than 5 years'],
    ['60 months', '5 years or more'],
  ]) {
    const rec = baseRecord();
    rec.priorInsurance[0].insuredFor = insuredFor;
    assert.equal(
      bySel(buildPlan(rec, progressivePa, {}), '#AdditionalDetails_ProductSpecificInformation_List_0_Embedded_Questions_List_RecentAutoInsuranceCompanyPeriod').value,
      expected,
      `insuredFor="${insuredFor}"`,
    );
  }
  assert.equal(bySel(plan, '#AdditionalDetails_ProductSpecificInformation_List_0_Embedded_Questions_List_AllDriversAcknowledgement').value, 'Yes');
  assert.equal(bySel(plan, '#AdditionalDetails_Embedded_Questions_List_PaperlessPreference').value, 'Yes');
  assert.equal(bySel(plan, '#AdditionalDetails_Embedded_Questions_List_TotalResidents').value, '3');
  assert.equal(bySel(plan, '#AdditionalDetails_Embedded_Questions_List_PrimaryResidenceDisplay').value, 'Own Home/Condo');
  assert.equal(bySel(plan, '#AdditionalDetails_Embedded_Questions_List_MultiPolInd').value, true);
  assert.equal(bySel(plan, '#AdditionalDetails_Embedded_Questions_List_MultiPolInd').source, 'standard');

  // Coverages: BIPD replaces Progressive's default with client's requested limit;
  // Vehicle 0 fullCoverage=true ($500/$1,000), Vehicle 1 fullCoverage=false (None/None).
  const bipd = bySel(plan, 'select#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_BIPD');
  assert.equal(bipd.value, '100/300/100');
  assert.equal(bipd.replace, true);
  assert.equal(bySel(plan, 'select#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_COMP').value, '$500');
  assert.equal(bySel(plan, 'select#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_COLL').value, '$1,000');
  assert.equal(bySel(plan, 'select#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_PVP').value, 'None');
  assert.equal(bySel(plan, 'select#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_PVP').source, 'standard');
  assert.equal(bySel(plan, 'input#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_PVP').ignore, true);
  assert.equal(bySel(plan, 'select#CoveragesAA_Vehicles_List_1_Embedded_Questions_List_COMP').value, 'None');
  assert.equal(bySel(plan, 'select#CoveragesAA_Vehicles_List_1_Embedded_Questions_List_COLL').value, 'None');
  assert.equal(bySel(plan, '#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_SnapshotEnrollmentType').value, 'Do Not Participate');
  assert.equal(bySel(plan, 'input[id^="CoveragesAA_PolicyCoverage_Embedded_Questions_List_AccidentForgiveness_"]').value, false);
  assert.equal(bySel(plan, 'input[id^="CoveragesAA_PolicyCoverage_Embedded_Questions_List_DeductibleSavingsBank_"]').value, false);
  assert.equal(bySel(plan, 'input[type="radio"][name="billplanGroup"]').value, 'Pay With EFT');
  assert.equal(bySel(plan, 'input[type="radio"][name="billplanGroup"]').source, 'standard');
  assert.ok(byAction(plan, 'recalculate'));
  assert.equal(byAction(plan, 'recalculate').missing, null);
  assert.ok(byAction(plan, 'emailPrint'));
  // Auto-advance covers steps 1-5 only, never Portfolio/Point of Sale/Final Sale; finishedBy ends on Email/Print.
  assert.deepEqual(progressivePa.advance?.steps, ['Named Insured', 'Products', 'Household Members', 'Additional Details', 'Coverages']);
  assert.equal(progressivePa.continueRetry, false);
  assert.equal(progressivePa.finishedBy, 'emailPrint');
  // UMPD/MEDPAY/RENT/ROADSD/PAYOFF, read-only UM/COLL/PVP, and all Portfolio checkboxes are ignored cleanly.
  assert.equal(bySel(plan, '#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_UMPD').ignore, true);
  assert.equal(bySel(plan, '#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_MEDPAY').ignore, true);
  assert.equal(bySel(plan, 'input#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_UMBI').ignore, true);
  assert.equal(bySel(plan, 'input#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_COLL').ignore, true);
  assert.equal(bySel(plan, '[id^="Portfolio_"]').every, true);

  // State Minimum or less uses pick-not to select the lowest non-None BI/PD limit.
  const minRec = baseRecord();
  minRec.coverage.liabilityLimit = 'State Minimum or less';
  const minPlan = buildPlan(minRec, progressivePa, {});
  const bipdMin = minPlan.find((s) => 'selector' in s && s.selector === 'select#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_BIPD' && !s.ignore);
  assert.ok(bipdMin && 'selector' in bipdMin);
  assert.equal(bipdMin.kind, 'pick-not');
  assert.deepEqual(bipdMin.value, { not: '^(?:select|none)$' });

  // Prior carrier = Progressive -> Yes.
  const progPrior = baseRecord();
  progPrior.priorInsurance[0].carrier = 'Progressive Casualty';
  assert.equal(bySel(buildPlan(progPrior, progressivePa, {}), '#AdditionalDetails_ProductSpecificInformation_List_0_Embedded_Questions_List_PriorCarrierIsProgressive').value, 'Yes');

  // Premium reading on Coverages & Portfolio (D24).
  assert.equal(premiumHere(progressivePa, '/Quote/Index/', 'Coverages'), true);
  assert.equal(premiumHere(progressivePa, '/Quote/Index/', 'Portfolio'), true);
  assert.equal(premiumHere(progressivePa, '/Quote/Index/', 'Products'), false);
  assert.equal(readPremium('Total Auto Premium:$2,618.00')?.total, 2618);
  assert.equal(readPremium('Total Premium$2,618.00')?.total, 2618);
});

test('Progressive PA prior BI limits pick the tier on every option list the page showed (events through 2026-12-04)', () => {
  const ABOVE = 'Greater than State Minimum, Less than 100/300 or 100 CSL';
  const MID = 'Greater than or Equal to 100/300 or 100 CSL, Less than 250/500 or 300 CSL';
  const MID_NO_CSL = 'Greater than or Equal to 100/300, Less than 250/500 or 300 CSL';
  const TOP = 'Greater than or Equal to 250/500 or 300 CSL';
  const SM = 'State Minimum Limits';
  const B_LOW = 'Less than or Equal to 25/50 or 60 CSL';
  const B_HIGH = 'Greater than 25/50 or 60 CSL, Less than 100/300 or 100 CSL';
  const T50 = 'Greater than or Equal to 50/100, Less than 100/300 or 100 CSL';
  const IA_LOW = 'Greater than State Minimum, Less than 50/100';
  // Option texts only, as the page listed them (a placeholder first, as on the page).
  const LISTS = {
    'TX/TN': [SM, ABOVE, MID, TOP],
    KY: [B_LOW, B_HIGH, MID, TOP],
    'IL/NC': [SM, MID_NO_CSL, TOP],
    IA: [SM, IA_LOW, T50, MID, TOP],
    MD: [SM, T50, MID, TOP],
  };
  const toOptions = (texts) => ['Please Select', ...texts].map((text, i) => ({ text, value: `v${i}`, el: /** @type {any} */ (null) }));

  const sel = '#AdditionalDetails_ProductSpecificInformation_List_0_Embedded_Questions_List_BodilyInjuryLimits';
  const stepFor = (limit) => {
    const rec = baseRecord();
    rec.priorInsurance[0].limit = limit;
    return /** @type {any} */ (buildPlan(rec, progressivePa, {}).find((s) => 'selector' in s && s.selector === sel));
  };
  /** @param {string | null} tx @param {string | null} ky @param {string | null} ilnc @param {string | null} ia @param {string | null} md */
  const want = (tx, ky, ilnc, ia, md) => ({ 'TX/TN': tx, KY: ky, 'IL/NC': ilnc, IA: ia, MD: md });
  const SMALL = want(ABOVE, B_LOW, null, IA_LOW, null);
  const MIDDLE = want(ABOVE, B_HIGH, null, IA_LOW, null);
  const FIFTY = want(ABOVE, B_HIGH, null, T50, T50);
  const MIDS = want(MID, MID, MID_NO_CSL, MID, MID);
  const TOPS = want(TOP, TOP, TOP, TOP, TOP);

  // TNI, 2026-12-07: only "State Minimum" is the State Minimum tier, and where the page has none
  // (KY) the page's lowest option; any numbered limit (30/60 and 50/100 alike) is above it. null:
  // the page has no option for that range, so the agent chooses (no near option is taken).
  /** @type {[string, Record<string, string | null>][]} */
  const cases = [
    ['State Minimum', want(SM, B_LOW, SM, SM, SM)],
    ['state minimum limits', want(SM, B_LOW, SM, SM, SM)],
    ['25/50', SMALL],
    ['25/50/25', SMALL],
    ['$25,000/$50,000/$25,000', SMALL],
    ['15/30', SMALL],
    ['30/60', MIDDLE],
    ['49/99', MIDDLE],
    ['50/100', FIFTY],
    ['50/100/50', FIFTY],
    ['99/299', FIFTY],
    ['100/250', FIFTY],
    ['100/300', MIDS],
    ['100/300/100', MIDS],
    ['$100K/$300K', MIDS],
    ['249/500', MIDS],
    ['250/500', TOPS],
    ['300/500', TOPS],
    ['$500K/$1M', TOPS],
    ['60 CSL', SMALL],
    ['60k CSL', SMALL],
    // Over 60 and under 100 CSL is no 50/100 split: IA and MD leave it to the agent.
    ['61 CSL', want(ABOVE, B_HIGH, null, null, null)],
    ['99 CSL', want(ABOVE, B_HIGH, null, null, null)],
    ['100 CSL', MIDS],
    ['100k CSL', MIDS],
    ['299 CSL', MIDS],
    ['300 CSL', TOPS],
    ['1000 CSL', TOPS],
    ['1,000,000 CSL', TOPS],
    ['$1M CSL', TOPS],
    ['$1M', TOPS],
    ['1M', TOPS],
  ];
  for (const [limit, wanted] of cases) {
    const step = stepFor(limit);
    assert.equal(step.source, 'derived', limit);
    for (const [state, texts] of Object.entries(LISTS)) {
      assert.equal(matchOption(toOptions(texts), step)?.text ?? null, wanted[state], `${state} list for "${limit}"`);
    }
  }
});

test('Progressive PA prior BI limits that do not parse are left to the agent with a note, never a guessed tier', () => {
  const sel = '#AdditionalDetails_ProductSpecificInformation_List_0_Embedded_Questions_List_BodilyInjuryLimits';
  for (const limit of ['garbage', 'full coverage', '25-50', '50/25', '1/2/3/4', '100/300 CSL', '$/50', 'Minimum']) {
    const rec = baseRecord();
    rec.priorInsurance[0].limit = limit;
    const step = /** @type {any} */ (buildPlan(rec, progressivePa, {}).find((x) => 'selector' in x && x.selector === sel));
    assert.equal(step.source, 'fact', limit);
    assert.equal(step.value ?? null, null, limit);
    assert.match(step.note ?? '', /Prior BI limits/, limit);
  }
});

test('Household Members: active military duty is No (TNI standard) unless the notes mention military service', () => {
  const sel = (i) => `input[id^="People_Drivers_List_${i}_Embedded_Questions_List_MilitaryStatus_"]`;
  const pick = (notes, i) => {
    const rec = baseRecord();
    rec.notes.text = notes;
    return /** @type {any} */ (bySel(buildPlan(rec, progressivePa, {}), sel(i)));
  };
  for (const i of [0, 1]) {
    const std = pick(null, i);
    assert.deepEqual([std.value, std.source, std.concept, std.tni], [false, 'standard', 'driver.military-gov', 'progressive-pa.military-status']);
    assert.equal(std.note ?? null, null);
  }
  for (const notes of ['Insured is in the Army reserve', 'Spouse is on active duty', 'Husband is deployed overseas', 'National Guard member']) {
    const step = pick(notes, 0);
    assert.deepEqual([step.value, step.source], [null, 'fact'], notes);
    assert.match(step.note, /military service \(".+"\)/, notes);
  }
  assert.match(pick('Insured is in the Army reserve', 0).note, /"Army"/);
  // Not military: an SR-22 note, an occupation, and words that only contain a branch's name.
  for (const notes of ['Needs SR-22 filing', 'Armyworm damage on the lawn', 'Drove through Normandy once']) {
    const step = pick(notes, 0);
    assert.deepEqual([step.value, step.source], [false, 'standard'], notes);
  }
  const rec = baseRecord();
  rec.drivers[0].occupation = 'Army officer';
  assert.equal(/** @type {any} */ (bySel(buildPlan(rec, progressivePa, {}), sel(0))).value, false, 'notes only, not occupation');
});

test('every clickable Progressive PA helper declares verify, including verifyVin1-4', () => {
  const clickable = progressivePa.actions.filter((a) => a.text || a.token);
  const unverified = clickable.filter((a) => !a.verify).map((a) => a.id);
  assert.deepEqual(unverified, [], 'all clickable Progressive PA helpers declare verify');
  for (const idx of [0, 1, 2, 3]) {
    const a = progressivePa.actions.find((x) => x.id === `verifyVin${idx + 1}`);
    assert.deepEqual(a.verify, { appears: `.vin-input.verified #ProductsAA_Vehicles_List_${idx}_Embedded_Questions_List_Vin` });
  }
});

test('Household Members: LicenseState replaces garaging-state default; unlicensed/excluded drivers hold LicenseType/Status/Number', () => {
  const rec = baseRecord();
  rec.drivers[1].licenseState = 'WI';
  const plan = buildPlan(rec, progressivePa, {});
  const licState1 = bySel(plan, '#People_Drivers_List_1_Embedded_Questions_List_LicenseState');
  assert.equal(licState1.value, 'Wisconsin');
  assert.equal(licState1.replace, true);

  // Unlicensed / excluded / non-DL placeholders leave LicenseType, LicenseStatus, and LicenseNumber for the agent.
  for (const rawLic of [null, 'Excluded', 'No license', 'State ID', 'State ID 12345', 'Permit #555', 'Will provide']) {
    const r = baseRecord();
    r.drivers[1].licenseNumber = rawLic;
    const p = buildPlan(r, progressivePa, {});
    for (const suffix of ['LicenseType', 'LicenseStatus', 'LicenseNumber']) {
      const step = bySel(p, `#People_Drivers_List_1_Embedded_Questions_List_${suffix}`);
      assert.equal(step.value, null, `${rawLic} -> ${suffix} value`);
      assert.equal(step.source, 'fact', `${rawLic} -> ${suffix} source`);
      assert.ok(step.note, `${rawLic} -> ${suffix} note`);
    }
  }
});

// W53-11 (TNI, 2026-12-19): the BI/PD limit of a split intake limit takes the state's lowest limit when it is
// below every offered one (the engine's `belowMinimum`, tested in pagekit.test.mjs); UM/UIM is not extended.
test('Progressive PA BI/PD limit: only a split limit asks for the state\'s minimum when below every offered one (W53-11)', () => {
  const bipd = (limit) => {
    const rec = baseRecord();
    rec.coverage.liabilityLimit = limit;
    /** @type {any[]} */
    const steps = buildPlan(rec, progressivePa, {});
    return steps.find((s) => s.selector === 'select#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_BIPD' && !s.ignore);
  };
  const split = bipd('25/50/25');
  assert.deepEqual([split.belowMinimum, split.value, split.source, split.tni], [true, '25/50/25', 'derived', 'general-pa.liability-below-minimum']);
  for (const limit of ['300 CSL', 'State Minimum or less', 'None', 'Other', null]) assert.equal(bipd(limit).belowMinimum, false, String(limit));
  const rec = baseRecord();
  rec.coverage.liabilityLimit = '25/50/25';
  /** @type {any[]} */
  const steps = buildPlan(rec, progressivePa, {});
  const um = steps.filter((s) => /_(UMUIM|UMBI|UM|UIM|UMPD|MEDPAY)$/.test(s.selector ?? '') || /UMUIMPD/.test(s.selector ?? ''));
  assert.ok(um.length && um.every((s) => !s.belowMinimum), 'UM/UIM and the rest keep today\'s behavior');
});

// W52-07 (TNI, 2026-12-19) and W53-10: Email/Print's menu takes the insurance quote with all bill plans;
// its mailing address, which has one option (Agency default), is the page's own and never a required question.
test('Progressive PA print menu: the insurance quote with all bill plans is TNI\'s standard; the mailing address is left as the page has it', () => {
  /** @type {any[]} */
  const plan = buildPlan(baseRecord(), progressivePa, {});
  const menu = plan.find((s) => s.field === 'PrintAA.PrintMenuSelect');
  assert.deepEqual([menu.value, menu.source, menu.standard, menu.tni, menu.kind, menu.steps], ['Insurance quote (with all bill plans)', 'standard', true, 'progressive-pa.print', 'choice', null]);
  assert.match(menu.unofferedNote, /pick the documents yourself/);
  const mail = plan.find((s) => s.field === 'PrintAA.AlternateAddress');
  assert.deepEqual([mail.ignore, mail.value], [true, null]);
  // Only the two print-menu questions: nothing here clicks Print, Send or Email.
  assert.deepEqual(plan.filter((s) => /^PrintAA\./.test(s.field ?? '')).map((s) => s.field).sort(), ['PrintAA.AlternateAddress', 'PrintAA.PrintMenuSelect']);
  assert.ok(plan.filter((s) => s.kind === 'action').every((s) => !/print|send|email/i.test(s.text ?? '') || s.baseAction === 'emailPrint'), 'no new print, send or email click');
});

test('Coverages: UMUIM/UMBI/UM/UIM use replace: lower capped to requested BI (and pick-not for State Minimum), never raising or turning None into coverage', () => {
  const rec = baseRecord();
  rec.coverage.liabilityLimit = '25/50/25';
  const plan = buildPlan(rec, progressivePa, {});

  /** Build a minimal mock select control for exceedsTarget/matchOption verification. */
  const mockSelect = (options, selected) => {
    const opts = options.map((text, idx) => ({ tagName: 'OPTION', text, value: `v${idx}`, hidden: false, disabled: false, selected: text === selected }));
    const chosen = opts.filter((o) => o.selected);
    return /** @type {any} */ ({
      kind: 'select',
      el: { tagName: 'SELECT', multiple: false, options: opts, selectedOptions: chosen, selectedIndex: opts.findIndex((o) => o.selected) },
    });
  };

  for (const code of ['UMUIM', 'UMBI', 'UM', 'UIM']) {
    const step = bySel(plan, `select#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_${code}`);
    assert.ok(step, `rule exists for ${code}`);
    assert.equal(step.replace, 'lower', `${code} replace: lower`);
    assert.equal(step.source, 'derived', `${code} source: derived`);
    assert.equal(step.value, '25/50', `${code} short BI value`);
    assert.deepEqual(step.choiceAliases, ['$25,000/$50,000'], `${code} dollar alias`);
    assert.equal(bySel(plan, `input#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_${code}`).ignore, true, `${code} display ignored`);

    // Progressive default 100/300 > 25/50 -> exceedsTarget is true (should lower).
    const opts = ['Select', 'None', '25/50', '50/100', '100/300'];
    assert.equal(exceedsTarget(step, mockSelect(opts, '100/300')), true, `${code} lowers 100/300 -> 25/50`);
    // Equal (25/50) -> kept.
    assert.equal(exceedsTarget(step, mockSelect(opts, '25/50')), false, `${code} keeps equal 25/50`);
    // Declined (None) -> kept (never turns None into coverage).
    assert.equal(exceedsTarget(step, mockSelect(opts, 'None')), false, `${code} keeps None`);
  }

  // Higher requested BI (100/300/100) never raises a lower Progressive default (25/50 or 50/100).
  const highRec = baseRecord();
  highRec.coverage.liabilityLimit = '100/300/100';
  const highPlan = buildPlan(highRec, progressivePa, {});
  const highUmuim = bySel(highPlan, 'select#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_UMUIM');
  assert.equal(highUmuim.value, '100/300');
  assert.equal(exceedsTarget(highUmuim, mockSelect(['Select', 'None', '25/50', '50/100', '100/300'], '50/100')), false);

  // State Minimum uses pick-not with replace: lower (lowers 100/300 to lowest non-None, keeps None).
  const minRec = baseRecord();
  minRec.coverage.liabilityLimit = 'State Minimum or less';
  const minPlan = buildPlan(minRec, progressivePa, {});
  const minUmuim = bySel(minPlan, 'select#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_UMUIM');
  assert.equal(minUmuim.kind, 'pick-not');
  assert.equal(minUmuim.replace, 'lower');
  assert.equal(exceedsTarget(minUmuim, mockSelect(['Select', 'None', '25/50', '100/300'], '100/300')), true);
  assert.equal(exceedsTarget(minUmuim, mockSelect(['Select', 'None', '25/50', '100/300'], '25/50')), false);
  assert.equal(exceedsTarget(minUmuim, mockSelect(['Select', 'None', '25/50', '100/300'], 'None')), false);

  // CSL or blank liabilityLimit ignores UM/UIM cap (leaves Progressive default untouched).
  for (const lim of ['300 CSL', null]) {
    const r = baseRecord();
    r.coverage.liabilityLimit = lim;
    const p = buildPlan(r, progressivePa, {});
    assert.equal(bySel(p, 'select#CoveragesAA_Vehicles_List_0_Embedded_Questions_List_UMUIM').ignore, true, `lim=${lim}`);
  }
});

// W52-05 (TNI, 2026-12-09): Additional Details questions agents were left with on 0.9.45 (renters
// limit 7 quotes, excluded animal 3, PIP claims 4, Snowmobile 4, compliant without insurance 1, the
// new-policy reason 3).
test('Additional Details: renters limit, excluded animal, compliance, PIP claims and Snowmobile are TNI standards; the new-policy reason is the agent\'s', () => {
  const AD = '#AdditionalDetails_Embedded_Questions_List_';
  const ADP = '#AdditionalDetails_ProductSpecificInformation_List_0_Embedded_Questions_List_';
  const plan = (notes = null) => {
    const rec = baseRecord();
    rec.notes.text = notes;
    return buildPlan(rec, progressivePa, {});
  };
  const pick = (steps, sel) => /** @type {any} */ (bySel(steps, sel));
  const steps = plan();
  for (const [sel, value, tni] of [
    [`${AD}RentersLiabilityLimit`, 'No Prior or Lapse Greater than 30 Days', 'progressive-pa.renters-limit'],
    [`${AD}ExcludedAnimal`, 'No', 'progressive-pa.excluded-animal'],
    [`${ADP}CwiEligible`, 'No', 'progressive-pa.compliant-without-insurance'],
    [`${ADP}TotalPipClaimsCount`, '0', 'progressive-pa.pip-claims'],
    [`${AD}Snowmobile`, false, 'progressive-pa.no-additional-risks'],
  ]) {
    const step = pick(steps, sel);
    assert.deepEqual([step?.value, step?.source, step?.tni], [value, 'standard', tni], String(sel));
  }
  // The other product boxes stay untouched; "No additional risks apply" stays checked.
  assert.deepEqual([pick(steps, `${AD}Boat`)?.ignore, pick(steps, `${AD}Boat`)?.value], [true, null]);
  assert.equal(pick(steps, `${AD}MultiPolInd`)?.value, true);
  // The new-policy reason: known, the agent's, with a note.
  const reason = pick(steps, `${ADP}SpinoffCode`);
  assert.deepEqual([reason?.value ?? null, reason?.source], [null, 'fact']);
  assert.match(reason.note, /pick why the customer is starting a new policy/);
  // A note mentioning a claim, PIP or an injury leaves the PIP claims count to the agent.
  for (const notes of ['One PIP claim in 2023', 'Prior injury claim settled', 'Spouse was injured last year']) {
    const step = pick(plan(notes), `${ADP}TotalPipClaimsCount`);
    assert.deepEqual([step.value ?? null, step.source], [null, 'fact'], notes);
    assert.match(step.note, /PIP injury claims/, notes);
  }
  // Not a claim: words that only contain one.
  assert.equal(pick(plan('Pipeline worker, reclaimed truck'), `${ADP}TotalPipClaimsCount`).value, '0');
});
