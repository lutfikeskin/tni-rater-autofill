// @ts-check
// Progressive commercial auto, ForAgentsOnly (clpolicy.foragentsonly.com).
//
// The quote flow is an ExtJS 6 + Duck Creek ("DCT") single-page app. A rule finds its question by
// what it is, on its page (onPage): the field's data-model name (`field`, Duck Creek's fieldref,
// "RiskInput.VIN"), else the question's text (`ask`, or the `label` regex). Never by the question
// id in the element id: Progressive renumbered every question on 2026-10-07 (Agent Code 18F became
// 1C6) and ids kept from before named other questions. `q` is the id the rule was written from,
// kept only as the rule's name (its path progressive.q<q>, which logs and reviews use).
// `field` names come from saved pages (layouts/fao-html, IA, 2026-10-02); the rest find their
// question by its text until a layout records its fieldref. Mapped from live MD for-hire
// expediter quotes (captures/progressive/). Questions that exist only in other states or for
// other products are skipped when absent. Unmapped questions require agent review; only
// the narrow, reviewed label rules below are used as fallbacks.
//
// Checked against a full saved IA quote (2026-10-02, layouts/fao-html and fao-pdf, kept local):
// every question shown on Business Owner Info, Most Common Vehicles, Add Vehicle, Vehicle and
// Driver Summary, Add Driver, More About Business, Coverages & Rates and Change Payment Plan has
// a rule here (53 of 53). The saved pages hold no combo option lists (Progressive loads them at
// runtime) and no hidden follow-up questions (it builds those on its server when revealed).
//
// Rules either read a record path, or compute a value with `value(record, active)` when
// Progressive words the answer differently from the intake form. `note` rules are questions the
// agent must answer themselves; they're marked, never filled.
//
// Every rule that computes an answer says where it comes from (`source`, plan.js): `intake`,
// `derived` from intake facts, a TNI `standard` (coverage and workflow choices, the agent's own on
// live quotes, marked "standard" in the panel and check items in review mode), or a `fact` /
// `attestation` the intake doesn't supply, which is never filled and left to the agent with a note.
// A `clientFact` rule (USDOT, loan / lease) is the agent's too, never the AI's, when the intake
// doesn't answer it.

// Decisions indexed here remain with their specific rules in progressive/.
// TNI 2026-10-01 fleet questions and TNI 2026-10-05 truck tractor options are in the business and unit rules.
// TNI 2026-10-07 driving courses and trailer coverages are in add-driver and unit-coverages.
// TNI 2026-10-10 other coverages and TNI 2026-10-19 vehicle ownership are in classification and ownership.
// TNI 2026-10-20 exclusions and TNI 2026-10-27 owner order are in add-driver.
// TNI and the maintainer 2026-10-23 rates workflow is in actions.
// TNI 2026-10-26 prior insurance decisions are in insurance. The maintainer 2026-10-26 NTL sequence is in actions.
// TNI and the maintainer 2026-10-28 interchange rules are in interchange.
// TNI 2026-11-03 and TNI 2026-11-06 telematics choices are in business.
// TNI 2026-11-04 lookup notes are in add-vehicle and TNI 2026-11-05 popup choices in classification.
// The maintainer 2026-11-07 prior-limit alias is in insurance.
// TNI 2026-11-13 ELD evidence is in active-devices and TNI 2026-11-19 phone handling in operations.
// TNI 2026-11-25 UMPD choices are in unit-coverages.

import { interchangeRequested } from '../util.js';
import { EXPEDITER, FREIGHT_HAULER } from '../answers/classes.js';
import { TRAILER_PAGES } from './progressive/ownership.js';
import { ntlOnly } from './progressive/readiness.js';
import { SAFE_LABEL_RULES, onPage } from './progressive/pages.js';
import { actions } from './progressive/actions.js';
import { applicantRules, contactRules } from './progressive/applicant.js';
import { operationsRules } from './progressive/operations.js';
import { businessRules } from './progressive/business.js';
import { vehicleRules } from './progressive/add-vehicle.js';
import { trailerRules } from './progressive/trailer.js';
import { driverRules } from './progressive/driver.js';
import { liabilityRules } from './progressive/liability.js';
import { physicalDamageRules, trailerCoverageRules } from './progressive/unit-coverages.js';
import { optionalRules } from './progressive/optional.js';
import { closingRules } from './progressive/closing.js';

/** @import { CarrierConfig } from '../../types.js' */

/** @type {CarrierConfig} */
export const progressive = {
  id: 'progressive',
  name: 'Progressive',
  product: 'commercial-auto',
  // The quote is started on the agent home page (quoteState below).
  display: {
    logo: 'assets/raters/progressive.svg',
    portalUrl: 'https://www.foragentsonly.com/home/',
    product: 'Commercial auto',
    classesSaid: 'expediters and general freight',
  },
  hosts: [/(^|\.)foragentsonly\.com$/, /(^|\.)progressive\.com$/],
  // ExtJS components are only reachable from the page's own JavaScript world.
  world: 'MAIN',
  // How its Duck Creek pages draw questions (ExtJS components), injected before the fill engine.
  pageAdapter: 'src/content/carriers/progressive.js',
  // Only the quote flow is filled automatically (not the home or quote-search pages).
  autoFillUrl: /\/Express\/Default\.aspx/i,
  // The home page starts a quote with this button (a new tab) and opens an existing one from the
  // quote search's list (also a new tab): only a quote the agent started binds to the intake loaded
  // (TNI, 2026-12-07; quote-owner.js). The start has no bounce through the home page of its own:
  // a started tab that goes back to it or to the sign-in waits for the agent's Fill.
  quoteStartClick: /^\s*add products to quote\s*$/i,
  // The quote's state is picked on the home page (never filled there): the panel warns when it
  // isn't the intake's garaging state (src/quote-state.js).
  quoteState: { pages: ['/home/'], key: 'QuoteStateList' },
  // Live Progressive questions are mapped explicitly below. Generic label fallbacks can
  // turn an unvalidated field (especially optional contact or GL fields) into an assertion.
  useGenericRules: false,
  // The coverage sections Rates adds and closes with "Done with this coverage" (rules tagged
  // `section`, Done helpers `verify: { closed }`): closed, none of the section's questions show and
  // its row keeps the limit; `words`, cargo's row text whose amounts show the intake's limit and
  // deductible; `anyLimit`, any limit counts when the intake gives none.
  sections: {
    cargo: { words: 'motor truck cargo[^\\n]*(?:\\n[^\\n]*){0,2}' },
    gl: { anyLimit: true },
    interchange: { anyLimit: true },
  },
  // The business classes these rules were written and checked for (live for-hire expediter and
  // general freight hauler quotes). Any other class fills in review mode (plan.js supportedClass).
  supportedClasses: [EXPEDITER, FREIGHT_HAULER],
  // Progressive pre-selects some answers (filings No, $750k CSL, manual payments, rental "Not
  // selected"). Those are replaced when ours differ; anything the agent changed is left alone.
  replaceChoices: true,
  actions,
  // The page listing the quote's vehicles: the side panel works on the next intake vehicle not
  // added yet there, so Add Vehicle repeats until all are in, then Continue.
  vehicleList: 'VehicleSummary',
  // Where the quote ends for the fill: Print, Email, Fax on Rates, clicked after the bill plan (its
  // `print` helper). The print page it opens is the agent's: they pick the documents' recipients and
  // press Print/Send themselves. Clicked by the fill or by the agent, Review page says Quote done on
  // Rates, the dock in these words (sidepanel quoteFinished, dockFor), and the quote-done chime sounds
  // (noteQuoteDone). Not on an NTL quote: Rates is the agent's there, and `print` isn't in its plan.
  finishedBy: 'print',
  finishedSaid: 'Print, Email, Fax was clicked',
  // The pages about one vehicle, repeated for each (their Continue is per vehicle).
  vehiclePages: ['MostCommonVehicles', 'AddVehicle'],
  // Rates draws three units' coverage columns at a time (FL live run, 2026-10-28: four vehicles and
  // a trailer, "1-3" and "4-5" with an arrow; the shown group's button is disabled, in a
  // disabled-action wrapper): the fill presses each other group to answer every vehicle's and
  // trailer's rows, then its first group again. A unit no row read as is named for the agent.
  unitPager: {
    pages: ['CoveragesRates'],
    text: '^\\d+\\s*[-–]\\s*\\d+$',
    current: '.disabled-action-1',
  },
  // Trailers are added from the same list; their pages are per trailer, and Add Trailer marks its
  // trailer entered once filled.
  trailerList: 'VehicleSummary',
  trailerPages: TRAILER_PAGES,
  trailerPage: 'AddTrailer',
  // Same for drivers: the AddDriver page marks its driver entered once filled.
  driverList: 'DriverSummary',
  driverPage: 'AddDriver',
  // A driver form Progressive already has a driver for (the first, from Business Owner Info) names
  // them: "Questions about <name>". It is filled only when it names the driver the panel has
  // selected, and the driver it names is the one marked entered (W43-37, FL, 2026-10-22: the first
  // form got the second driver's license state, CDL and number, and the first driver was added
  // again twice). A new driver's blank form names no one.
  unitNames: [{ page: 'AddDriver', list: 'drivers', text: '^questions about (.+)$' }],
  // The quote's steps in order, for the side panel's page strip ("Step 3 of 7"), each with its
  // pages: the 2026-10-01 walkthrough (docs/progressive-live-observations.md) and the carrier
  // notes above. Filings shows only when filings are asked for. A page in none of them (SaveQuote,
  // Quote, AdditionalDetails: where they fall wasn't recorded) gets no step number.
  quoteSteps: [
    // NoHit (the owner not verified) and DeclinationNotice (a stop) follow Business Owner Info.
    { name: 'Business', pages: ['BusinessOwnerInfo', 'BECAPopup', 'NoHit', 'DeclinationNotice'] },
    {
      name: 'Vehicles',
      pages: ['MostCommonVehicles', 'AddVehicle', 'VehicleSummary', ...TRAILER_PAGES],
    },
    { name: 'Drivers', pages: ['AddDriver', 'DriverSummary'] },
    { name: 'More about business', pages: ['MoreAboutBusiness'] },
    { name: 'Filings', pages: ['Filings'] },
    { name: 'Rates', pages: ['CoveragesRates', 'ChangePaymentPlan'] },
    { name: 'Print', pages: ['PrintEmailFax', 'PrintEmailFaxConfirm'] },
  ],
  // Where Progressive quotes its premium (src/premium.js premiumHere).
  premiumPages: ['CoveragesRates'],
  // Pages that need the agent whatever the intake says; the side panel says so at the top.
  agentPages: {
    // Chrome opens the PDF only for the agent's own click (see the actions above).
    PrintEmailFax:
      'Click Print/Send yourself to get the quote PDF: Chrome only opens it after your own click. The document and Print are already chosen.',
    // TNI (2026-10-07): an SSN only when the client gave one; the usual fix is the owner's name.
    NoHit:
      "Progressive couldn't verify the business owner. Adjust the owner's name: removing the middle name and keeping only the first and last name often fixes it. Check the date of birth and home address too (an SSN only if the client gave one), then Continue.",
    CoveragesRates: (r) =>
      r.coverage?.ntl === true && !ntlOnly(r)
        ? "Non-trucking liability (NTL) quote with cargo or general liability: the filler adds NTL, answers the permanent lease question Yes, picks the intake's limit for NTL and leaves Bodily Injury and Property Damage Liability Not selected. The rest of this page is yours: cargo, general liability, the bill plan, Recalculate and Print." +
          (interchangeRequested(r)
            ? ' The intake asks for trailer interchange too: add it with "+" in its row and fill this page again; the filler answers its questions, and its trailer type tile and Done are yours.'
            : '')
        : null,
  },
  // Agent pages whose note is a yellow warning box with this title, not a line of text (TNI,
  // 2026-10-26, W44-14: NoHit should get more attention).
  warnPages: { NoHit: 'Owner not verified' },
  // Pages where Progressive stops the quote or where payment begins. Nothing is filled or clicked
  // there (not even on Fill this page) and Luna isn't asked: the panel shows the note and the page
  // is the agent's.
  // DeclinationNotice follows Business Owner Info when the customer already has a Progressive
  // commercial auto policy (2026-10-05; text and buttons only).
  // Payment pages (MakePayment, EnterCardInfo, BillingRBS, BillingPaymentsSummary; W51-03) are
  // agent-owned (`stopped: false`), never carrier refusals, and never upload page layouts.
  stopPages: {
    DeclinationNotice:
      'Progressive says this client already has a commercial auto policy with Progressive. The quote stops here: nothing on this page is filled or clicked. Let the client know; what to do next is yours.',
    MakePayment: {
      note: 'Payment is yours: nothing on this page is filled or clicked.',
      stopped: false,
    },
    EnterCardInfo: {
      note: 'Payment is yours: nothing on this page is filled or clicked.',
      stopped: false,
    },
    BillingRBS: {
      note: 'Payment is yours: nothing on this page is filled or clicked.',
      stopped: false,
    },
    BillingPaymentsSummary: {
      note: 'Payment is yours: nothing on this page is filled or clicked.',
      stopped: false,
    },
  },
  // When a page has nothing left for the agent, its Continue ("Ok, start quote." on page 1) is
  // clicked, only on the pages listed in `pages` (the maintainer, 2026-11-07, audit ENG-01): the
  // quote's pages up to Rates and its bill plan, as the configs, fixtures and recordings know them.
  // A page Progressive adds or renames is answered and its Continue left to the agent.
  // Never on the finish/buy pages.
  // Never on NoHit either: the agent adjusts the owner's details there (agentPages), nor on the
  // Print page, whose next step is the agent's Print/Send. Nor while the business type popup is open
  // (BECAPopup): the page's Continue is behind it, and the popup's own is a helper's
  // (businessTypePopupContinue). `exceptPages` stays as a second fence: none of them is in `pages`.
  advance: {
    text: '^(continue|ok,? start quote\\.?)\\W*$',
    pages: [
      'BusinessOwnerInfo',
      'MostCommonVehicles',
      'AddVehicle',
      'VehicleSummary',
      ...TRAILER_PAGES,
      'AddDriver',
      'DriverSummary',
      'MoreAboutBusiness',
      'Filings',
      'CoveragesRates',
      'ChangePaymentPlan',
    ],
    exceptPages: [
      'AdditionalDetails',
      'SaveQuote',
      'Quote',
      'PrintEmailFax',
      'PrintEmailFaxConfirm',
      'NoHit',
      'BECAPopup',
    ],
  },
  rules: [
    ...SAFE_LABEL_RULES,
    // --- Named Insured and Business Overview (pageName=BusinessOwnerInfo) ---------------------
    ...onPage(['BusinessOwnerInfo', 'BECAPopup'], [...applicantRules, ...operationsRules]),
    ...contactRules,
    ...businessRules,
    ...vehicleRules,
    ...trailerRules,
    ...driverRules,
    // --- Coverages and rates (CoveragesRates) ----------------------------------------------------
    ...onPage('CoveragesRates', [...liabilityRules, ...physicalDamageRules, ...optionalRules]),
    ...trailerCoverageRules,
    ...closingRules,
  ],
};
