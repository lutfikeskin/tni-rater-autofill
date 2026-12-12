import path from 'node:path';
import { atStep, quiet } from './wait.mjs';
/** @import { QuoteWindow, AnswerControl } from './wait.mjs' */
/**
 * @param {import('playwright').Page} panel
 * @param {import('playwright').Page} mock
 */
export async function checkAnswers(panel, mock, DEFAULTS) {
  // Every step's answers must survive the site's background save and reload (it redraws all
  // steps from what was saved): read them once the last reload has landed.
  await quiet(mock, panel);
  const kept = await mock.evaluate(() => {
    const v = (sel) => {
      const el = /** @type {AnswerControl} */ (document.querySelector(sel));
      if (!el) return '(missing)';
      if (el.type === 'checkbox') return /** @type {HTMLInputElement} */ (el).checked;
      if (el.classList.contains('datepicker-input'))
        return /** @type {HTMLInputElement & {_pickerDate?: string}} */ (el)._pickerDate ?? '';
      if (el.tagName !== 'SELECT') return el.value;
      const selected = /** @type {HTMLSelectElement} */ (el).selectedOptions[0];
      return selected?.text.trim() ?? '';
    };
    const checked = (name) => {
      const input = document.querySelector(`input[name="${name}"]:checked`);
      return /** @type {HTMLInputElement} */ (input)?.value;
    };
    const driver = (index, field) =>
      v(`#driversPanel .app-rp-section[data-id="${index}"] [data-id="${field}"]`);
    return {
      additionalInterest: checked('hasAdditionalInterest'),
      valuedLossRuns: checked('valuedLossRuns'),
      claimFreeLossRuns: checked('canProvideClaimFreeLossRun'),
      currentCarrier: v('#howLongWithCurrentCarrier'),
      licenseYear: driver(0, 'licenseYear'),
      secondLicenseYear: driver(1, 'licenseYear'),
      secondGender: driver(1, 'gender'),
      maritalStatus: driver(0, 'martialStatus'),
      secondMaritalStatus: driver(1, 'martialStatus'),
      vehicleLeased: checked('vehicleLeased'),
      declaration: v('#accept'),
      entityType: v('#entityType'),
      yrsInBusiness: v('#yrsInBusiness'),
      mailingState: v('#mailingState'),
      natureOfBusiness: v('#natureOfBusiness'),
      ownerDob: v('#ownerDob'),
      driverFirst: v('#driversPanel [data-id="firstName"]'),
      driverDob: v('#driversPanel [data-id="dateOfBirth"]'),
      gender: v('#driversPanel [data-id="gender"]'),
      usage: v('#vehiclesPanel [data-id="usageType"]'),
      bodyType: v('#vehiclesPanel [data-id="bodyType"]'),
      medicalPayment: v('#medicalPayment'),
      symbol6: v('#autoSymbol6'),
      towing: v('#towingAndLaborReimbursement'),
      um: v('#uninsuredMotoristsLimit'),
      comp: v('#comprehensiveDeductible'),
      prior0: v('#priorCarrierCoveragePanel0 [data-id="carrierName"]'),
      prior1: v('#priorCarrierCoveragePanel1 [data-id="carrierName"]'),
      prior2: v('#priorCarrierCoveragePanel2 [data-id="carrierName"]'),
    };
  });
  // The sample intake: Illinois, vehicle 1 a Van (Cargo Van on AmWINS); drivers born 1988 and 1995,
  // so license years 2005 and 2012 and gender MALE (TNI standards, no gender set); the first driver
  // Single on the PDF, the second the agent's DIVORCED (AGENT_ANSWERS).
  const EXACT = {
    additionalInterest: '0',
    valuedLossRuns: '0',
    claimFreeLossRuns: '0',
    currentCarrier: '1 TO 2 YEARS',
    licenseYear: '2005',
    secondLicenseYear: '2012',
    gender: 'MALE',
    secondGender: 'MALE',
    maritalStatus: 'SINGLE',
    secondMaritalStatus: 'DIVORCED',
    vehicleLeased: '0',
    prior0: 'NO PRIOR',
    prior1: 'NO PRIOR',
    prior2: 'NO PRIOR',
    mailingState: 'Illinois',
    bodyType: 'Cargo Van',
    medicalPayment: '$5,000',
    towing: '$75',
    usage: 'FOR HIRE',
    natureOfBusiness: 'TRANSPORTATION',
  };
  const lost = Object.entries(kept)
    .filter(
      ([k, x]) =>
        k !== 'declaration' &&
        (x == null ||
          x === '' ||
          x === false ||
          x === '(missing)' ||
          x === 'State' ||
          (k in EXACT && x !== EXACT[k])),
    )
    .map(([k]) => k);
  console.log('Kept after the reloads:', JSON.stringify(kept));
  const seenMarks = DEFAULTS
    ? await mock.evaluate(() => /** @type {QuoteWindow} */ (window).__e2eMarks ?? {})
    : {};
  if (lost.length) console.log('LOST:', lost.join(', '));

  // The agent goes back a step: the panel must leave them there (no second Save & Continue).
  const { saves: savesBefore, prevs: prevsBefore } = await mock.evaluate(() => {
    const { saves, prevs } = /** @type {QuoteWindow} */ (window).__amwinsMock;
    return { saves, prevs: prevs ?? 0 };
  });
  await mock.evaluate(() =>
    /** @type {HTMLElement} */ (
      document.querySelector(
        '.form-tab:not([style*="none"]) [data-id="prevButton"], [data-id="prevButton"]:not([style*="none"])',
      )
    )?.click(),
  );
  await mock.waitForFunction(
    (n) => {
      const quote = /** @type {QuoteWindow} */ (window);
      return (quote.__amwinsMock.prevs ?? 0) > n;
    },
    prevsBefore,
    {
      timeout: 5000,
      polling: 50,
    },
  );
  // Nothing should happen now: watched for 4 s of quiet, long enough for a follow-up fill to start.
  await quiet(mock, panel, 4000);
  const stayed = await atStep(mock);
  console.log('After Prev:', JSON.stringify(stayed));
  const lastMock = await mock.evaluate(() =>
    JSON.stringify(/** @type {QuoteWindow} */ (window).__amwinsMock),
  );
  console.log('MOCK', lastMock);
  console.log('REPORT', (await panel.textContent('#report')).replace(/\s+/g, ' ').slice(0, 1500));
  if (process.argv[2])
    await panel.screenshot({ path: path.join(process.argv[2], 'panel.png'), fullPage: true });

  return { kept, seenMarks, lost, savesBefore, stayed, lastMock };
}
