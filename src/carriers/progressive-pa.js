// @ts-check
// Progressive Personal Auto on ForAgentsOnly (quoting.foragentsonly.com/Quote/Index/).
//
// An Angular single-page app whose steps share /Quote/Index/ (or /Quote before redirect). Its page
// adapter (src/content/carriers/progressive-pa.js) reads the active step from the top navigation
// bar, extracts clean question captions, and keys controls by stable data-model paths + 1-based
// row indices. Every repeating vehicle and driver row also carries deterministic 0-based element
// IDs (`ProductsAA_Vehicles_List_<n>_Embedded_Questions_List_<Field>`,
// `People_Drivers_List_<n>_...`, `CoveragesAA_Vehicles_List_<n>_...`), so per-unit rules target
// each row directly by exact selector.
//
// Quote workflow (TNI, 2026-11-24):
// - /home/ stays manual; automatic filling starts on quoting.foragentsonly.com/Quote(/Index).
// - Auto-advance moves across Named Insured -> Products -> Household Members -> Additional Details
//   -> Coverages -> Portfolio when a step has no blockers, clicking Progressive's forward button
//   (#btnNextId) and stopping at Portfolio (Email/Print finishes the quote).
// - Point of Sale and Final Sale are stopSteps (nothing is filled or clicked there).
// - Premium is read on Coverages and Portfolio.

import { MAX_DRIVERS } from './progressive-pa/controls.js';
import { namedInsuredRules } from './progressive-pa/insured.js';
import { productsRules } from './progressive-pa/vehicles.js';
import { driverRowRules } from './progressive-pa/drivers.js';
import { additionalDetailsRules } from './progressive-pa/details.js';
import { coveragesAndPortfolioRules } from './progressive-pa/coverages.js';
import { progressivePaActions } from './progressive-pa/actions.js';

/** @import { CarrierConfig } from '../../types.js' */

/** @type {CarrierConfig} */
export const progressivePa = {
  id: 'progressive-pa',
  name: 'Progressive Personal Auto',
  product: 'personal-auto',
  hosts: [/(^|\.)foragentsonly\.com$/, /(^|\.)progressive\.com$/],
  world: 'MAIN',
  pageAdapter: 'src/content/carriers/progressive-pa.js',
  // Automatic fills start on quoting.foragentsonly.com/Quote(/Index), never on /home/ (D0).
  autoFillUrl: /^https?:\/\/quoting\.foragentsonly\.com\/Quote(?:\/Index)?(?:\/|[?#]|$)/i,
  layoutUrl: /^https?:\/\/[^/]+\/Quote(?:\/Index)?(?:\/|[?#]|$)/i,
  layoutSteps: [
    'Named Insured',
    'Products',
    'Household Members',
    'Additional Details',
    'Coverages',
    'Portfolio',
    'Point of Sale',
    'Final Sale',
  ],
  quoteSteps: [
    { name: 'Named Insured', step: 'Named Insured' },
    { name: 'Products', step: 'Products' },
    { name: 'Household Members', step: 'Household Members' },
    { name: 'Additional Details', step: 'Additional Details' },
    { name: 'Coverages', step: 'Coverages' },
    { name: 'Portfolio', step: 'Portfolio' },
  ],
  premiumPages: ['Coverages', 'Portfolio'],
  // Auto-advance across the 5 quoting steps up to Portfolio once a step is clear. Never on
  // Portfolio (whose forward button leads to Point of Sale), Point of Sale, or Final Sale.
  // Progressive's forward button carries an accessibility-only "(submit and move to next step)"
  // suffix stripped by cleanAdvanceLabel() for non-sale steps; a.navigation-link tabs are excluded
  // by the adapter's stepLinks selector so only the forward button (#btnNextId) is clicked.
  advance: {
    text: '^(products|household members|additional details|coverages/bill plans|portfolio)$',
    steps: ['Named Insured', 'Products', 'Household Members', 'Additional Details', 'Coverages'],
  },
  // Server-backed Continue waits for NextWorkflowState and detects client-side refusal directly,
  // so never click the forward button a second time automatically if the step stays unchanged.
  continueRetry: false,
  finishedBy: 'emailPrint',
  finishedSaid: 'Email/Print was clicked',
  stopSteps: {
    'Point of Sale':
      'This step is yours: nothing is filled or clicked. The quote stops at Portfolio.',
    'Final Sale': 'This step is yours: nothing is filled or clicked. The quote stops at Portfolio.',
  },
  display: {
    logo: 'assets/raters/progressive.svg',
    portalUrl: 'https://www.foragentsonly.com/home/',
    product: 'Personal auto',
    classesSaid: 'personal auto quotes',
  },
  rules: [
    ...namedInsuredRules(),
    ...productsRules(),
    ...Array.from({ length: MAX_DRIVERS }, (_, i) => driverRowRules(i)).flat(),
    // TNI standards (W52-05, TNI 2026-12-09): the renters limit, an excluded animal, compliance
    // without insurance and the PIP claims count. Why Progressive is starting a new policy when it is
    // the prior carrier stays the agent's.
    ...additionalDetailsRules(),
    // TNI standard (2026-12-08): lower UMUIM/UMBI/UM/UIM to match requested BI only when
    // Progressive's current limit strictly exceeds requested BI (never raises, never turns None
    // into coverage). Placed ahead of BIPD so UM/UIM lowers before BIPD narrows it.
    ...coveragesAndPortfolioRules(),
  ],
  actions: progressivePaActions(),
  useGenericRules: false,
};
