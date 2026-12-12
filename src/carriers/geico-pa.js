// @ts-check
// GEICO Personal Auto on sales.geico.com/quote.
//
// A React + GDS web-components single-page app whose 14 steps share /quote and document.title === "GEICO".
// Its page adapter (src/content/carriers/geico-pa.js) reads the active step from the left-drawer
// vertical stepper (plus the unlisted Vehicle Prefill interstitial), tracks in-flight /api/lookup/*
// and /api/conversation/* XHR/fetch requests in MAIN world, assigns 1-based entity `row` keys across
// .ssp-grid tables (Vehicle Information, Driver Information), stacked License History driver sections,
// and Quote Summary per-vehicle coverage blocks, and orders .ssp-grid controls column-first with
// within-column dependency priority (Primary Use before Annual Mileage; Marital Status early).
//
// Quote workflow (TNI, 2026-11-24 — Phase 3):
// - Automatic filling runs on gateway2.geico.com (ZIP + Auto product checkbox via fillOnDraw;
//   Search Products / Start Quote stay agent-clicked) and on sales.geico.com/quote.
// - Pre-quote steps auto-advance (`Next` / `Save and Continue`) when clear: Policyholder Information
//   -> Vehicle Prefill (auto-selects "Quote a different vehicle") -> Current Insurance -> Vehicle
//   Information -> Driver Information -> License History -> Select Drivers with Incidents ->
//   Groups or Organizations -> Quote Summary.
// - Quote Summary expands coverages once (Edit), lowers UMBI/UMPD to match BI/PD when higher,
//   adds ERS + Rental ($50/day, $1,500 max) on every full-coverage vehicle, re-rates via the
//   sticky-bar Recalculate with post-recalculate verification (`keepAnswers` + `reopen: '^edit$'`),
//   checks PrimaryHeader, and opens Print Quote Proposal (/PrintQuote PDF preview) to finish;
//   `newQuestionsOnlySteps` and `keepTakenBack` protect Quote Summary after the initial fill.
// - Finalize (Vehicle Details, Driver Details, Communication Options) and Payment (Payment Plan,
//   Payment Type) are agent-only stopSteps (nothing is filled or clicked there).

import {
  MAX_VEHICLES,
  MAX_DRIVERS,
  POLICYHOLDER,
  PREFILL,
  CURRENT_INS,
  VEHICLES,
  DRIVERS,
  LICENSE_HISTORY,
  INCIDENTS,
  GROUPS,
  QUOTE_SUMMARY,
  GATEWAY,
} from './geico-pa/steps.js';
import { gatewayRules, policyholderRules } from './geico-pa/applicant.js';
import { currentInsuranceRules } from './geico-pa/insurance.js';
import { vehicleColumnRules } from './geico-pa/vehicles.js';
import { driverColumnRules } from './geico-pa/drivers.js';
import { licenseHistoryDriverRules } from './geico-pa/licensing.js';
import { groupsRules } from './geico-pa/groups.js';
import { quoteSummaryRules } from './geico-pa/quote-summary.js';
import { geicoPaActions } from './geico-pa/actions.js';

/** @import { CarrierConfig } from '../../types.js' */
export { geicoProviderChoice } from './geico-pa/providers.js';
export {
  geicoPriorYearsChoice,
  geicoPriorBiChoice,
  hadInsuranceLast30Days,
  policyExpiration,
} from './geico-pa/insurance.js';
export {
  geicoOwnershipLength,
  geicoAnnualMileageBand,
  geicoAnnualMileageChoice,
} from './geico-pa/vehicles.js';
export { geicoEducationChoice, geicoEmploymentChoice } from './geico-pa/drivers.js';
export { substantialLicenseHistory, geicoAgeFirstLicensed } from './geico-pa/licensing.js';

const FILLED = /^https?:\/\/(?:sales\.geico\.com\/quote|gateway2\.geico\.com)(?:[?#/]|$)/i;

const STOP_NOTE =
  'This step is yours: nothing is filled or clicked. The quote stops at Quote Summary.';
const COMMERCIAL_STOP_NOTE =
  'This tab is a Commercial Auto quote, but a Personal Auto intake is loaded.';

/** @type {CarrierConfig} */
export const geicoPa = {
  id: 'geico-pa',
  name: 'GEICO Personal Auto',
  product: 'personal-auto',
  hosts: [/(^|\.)geico\.com$/],
  world: 'MAIN',
  pressInPage: true,
  pageAdapter: 'src/content/carriers/geico-pa.js',
  autoFillUrl: FILLED,
  fillOnDraw: GATEWAY,
  // The gateway starts a quote with this button and opens an existing one from its list of quotes:
  // only a quote the agent started binds to the intake loaded (TNI, 2026-12-07; quote-owner.js).
  quoteStartClick: /^\s*start quote\s*$/i,
  // Its start's own bounce through the gateway's `/` and back within seconds (quote-owner.js).
  quoteStartBounce: true,
  layoutUrl: /^https?:\/\/[^/]+\/quote(?:[/?#]|$)/i,
  layoutSteps: [
    POLICYHOLDER,
    PREFILL,
    CURRENT_INS,
    VEHICLES,
    DRIVERS,
    LICENSE_HISTORY,
    INCIDENTS,
    GROUPS,
    QUOTE_SUMMARY,
    'Vehicle Details',
    'Driver Details',
    'Communication Options',
    'Payment Plan',
    'Payment Type',
  ],
  quoteSteps: [
    { name: 'Policyholder', step: POLICYHOLDER },
    { name: 'Current Insurance', step: CURRENT_INS },
    { name: 'Vehicles', step: VEHICLES },
    { name: 'Drivers', step: DRIVERS },
    { name: 'License History', step: LICENSE_HISTORY },
    { name: 'Incidents', step: INCIDENTS },
    { name: 'Groups', step: GROUPS },
    { name: 'Quote Summary', step: QUOTE_SUMMARY },
  ],
  premiumPages: [QUOTE_SUMMARY],
  // Auto-advance across clear pre-quote steps (`Next` / `Save and Continue`), including Vehicle
  // Prefill once "Quote a different vehicle" is selected. Never on gateway2.geico.com, Quote
  // Summary (stops here with Print Quote Proposal), or any Finalize / Payment stopStep.
  advance: {
    text: '^(next|save and continue)$',
    steps: [
      POLICYHOLDER,
      PREFILL,
      CURRENT_INS,
      VEHICLES,
      DRIVERS,
      LICENSE_HISTORY,
      INCIDENTS,
      GROUPS,
    ],
  },
  newQuestionsOnlySteps: [QUOTE_SUMMARY],
  continueRetry: false,
  keepTakenBack: [QUOTE_SUMMARY],
  finishedBy: 'printProposal',
  finishedSaid: 'Print Quote Proposal was clicked',
  stopSteps: {
    'Vehicle Details': STOP_NOTE,
    'Driver Details': STOP_NOTE,
    'Communication Options': STOP_NOTE,
    'Payment Plan': STOP_NOTE,
    'Payment Type': STOP_NOTE,
    'Commercial Auto Quote': COMMERCIAL_STOP_NOTE,
  },
  display: {
    logo: 'assets/raters/geico.gif',
    portalUrl: 'https://gateway2.geico.com/',
    product: 'Personal auto',
    classesSaid: 'personal auto quotes',
  },
  rules: [
    ...gatewayRules(),
    ...policyholderRules(),
    ...currentInsuranceRules(),
    // D9 + commute-floor clamp (TNI standard, approved 2026-12-08): Replace GEICO's auto-estimated
    // mileage when the intake gives annual miles (adapter orders Primary Use before Annual Mileage),
    // clamping up to GEICO's lowest offered band via pick-not when Commute prunes lower bands; keep
    // GEICO's estimate untouched when blank on the intake.
    ...Array.from({ length: MAX_VEHICLES }, (_, i) => vehicleColumnRules(i)).flat(),
    ...Array.from({ length: MAX_DRIVERS }, (_, i) => driverColumnRules(i)).flat(),
    {
      concept: 'quote.all-drivers',
      steps: [DRIVERS],
      field: 'GiveAllDriversAcknowledgement.Yes',
      name: 'All drivers disclosure acknowledgement (standard: checked)',
      kind: 'bool',
      source: 'standard',
      tni: 'geico-pa.acknowledgements',
      value: () => true,
    },
    ...Array.from({ length: MAX_DRIVERS }, (_, i) => licenseHistoryDriverRules(i)).flat(),
    ...groupsRules(),
    ...quoteSummaryRules(),
  ],
  actions: geicoPaActions(),
  useGenericRules: false,
};
