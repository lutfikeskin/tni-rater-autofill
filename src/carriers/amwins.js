// @ts-check
// AmWINS Admitted Placement, Commercial Lines Business Auto
// (myagency.amwinsadmittedplacement.com/application/businessauto).
//
// A single-page application: one address for the whole application, with steps (Insured Info,
// Drivers, Vehicles, Coverages, underwriting questions) shown one at a time. Fields have stable
// element ids (#ownerDob, #mailingZip, #entityType …), so rules target them by selector; radio
// groups and unlabelled fields are matched by their name read as words ("is non profit").
// Mapped from the first recorded quote (2026-10-02): the answers below are the agent's own on
// that quote. The generic label rules still cover the rest (driver details and the like).
//
// Second quote (2026-10-02): the agent's notes became the rules below (years under own authority,
// class code search, description, NO PRIOR, gender, license year, VIN import, coverages, the
// underwriting questions all No except "other topics", and the disclosure text). The quote stops
// at the declaration: Save & Exit and Submit stay the agent's.
//
// Rule sources (plan.js `source`): `derived` reads the intake, `standard` is TNI's coverage or
// workflow choice (tagged in the panel; a check item in review mode), `fact` / `attestation` is
// never filled (2026-10-09: blank marital status is the agent's;
// 2026-10-19: 1 TO 2 YEARS with the current carrier, no claim-free and no valued loss runs; 2026-10-10: gender is MALE unless set in client details, year licensed birth year + 17; attached equipment follows the intake; additional interest and
// the underwriting questions are No, and a blank years in business is a new venture).
//
// Third quote (2026-10-02): the contact is the client (name and phone), the garage address boxes
// (no ids) are filled from the intake, each "Exclude …" box gets its own rule, "Default all
// answers to No" is clicked on the underwriting step, the second underwriting section is always
// No, Save & Continue is clicked when a step is done, and the quote starts on the Commercial
// Lines dashboard (Auto, risk state, Open New Application).
//
// Saved pages of every step (2026-10-02, layouts/amwins-html, not committed): repeating sections
// (garage, prior carrier years, drivers, vehicles) have no element ids but every field carries a
// stable data-id, so those rules target [data-id=…]. What the page's own script does, read from
// the saved application.cl.bauto.js:
// - "Contact name / Phone / Email" at the top are the AGENCY's (Agency Information); the client's
//   contact is the inspection contact (#inspectionContact*). Single contact Yes hides the
//   accounting and claims contacts.
// - One prior carrier panel per prior year: Years in Business 1-3 gives that many, 4 / 5+ / Lapse
//   three (#priorCarrierCoveragePanel0-2).
// - Import Data only opens a preview; the vehicles are added by its "Import Valid Records" button,
//   which redraws the vehicle rows (VIN, year, make, model, body type, GVW from the decoder) and
//   empties the VIN list. Typing a VIN into a row decodes it too (body type and GVW overwritten).
// - GVW is required unless the body type is a trailer.
// - Filing required Yes shows BMC-91, MCS-90, BMC-32, how long the authority has been active, how
//   long with the current carrier, and "can provide claim-free loss runs"; the DOT / MC boxes
//   show their number fields. How long with the current carrier (answered wherever it shows, a
//   DOT or MC number or not) and claim-free loss runs aren't on the intake: TNI's standards
//   (1 TO 2 YEARS, No).
// - Personal Injury Protection shows for FL HI KS KY MA MI MN NJ NY ND PA UT AR DE MD OR TX NH SD
//   VA WA WI DC. TNI: No, since Medical Payments ($5K) is always offered and preferred (again on
//   2026-10-26, W44-26: Medical Payments $5,000 wherever offered, PIP not selected).
// - The underwriting step ends with Submit (never clicked); the other steps with Save & Continue.

import { EXPEDITING_OR_GENERAL_FREIGHT } from '../answers/classes.js';
import { DRIVER, VEHICLE, VEHICLE_COVERAGES, perRow } from './amwins/rows.js';
import { applicantRules } from './amwins/applicant.js';
import { priorCarrierRules, insuranceRules } from './amwins/insurance.js';
import { filingRules } from './amwins/filings.js';
import { driverRules } from './amwins/drivers.js';
import { vehicleRules } from './amwins/vehicles.js';
import { coverageRules } from './amwins/coverages.js';
import { underwritingRules } from './amwins/underwriting.js';

/** @import { CarrierAction, CarrierConfig, CarrierRule } from '../../types.js' */

const STEPS = ['Insured Info', 'Drivers', 'Vehicles', 'Coverages', 'Underwriting'];
// The dashboard's address is spelled both ways.
const START_PAGES = ['/commerciallines', '/CommercialLines'];
/** @type {CarrierConfig} */
export const amwins = {
  id: 'amwins',
  name: 'AmWINS',
  product: 'commercial-auto',
  // The quote is started from Commercial Lines (its nav link on the application's pages).
  display: {
    logo: 'assets/raters/amwins.svg',
    portalUrl: 'https://myagency.amwinsadmittedplacement.com/commerciallines',
    product: 'Commercial auto',
    classesSaid: 'expediters and general freight',
  },
  hosts: [/(^|\.)amwinsadmittedplacement\.com$/],
  // What its pages draw that no other carrier does (its loading overlay, a tab per step),
  // injected before the fill engine.
  pageAdapter: 'src/content/carriers/amwins.js',
  // Where page layouts are taken as the agent works without a fill: the application only.
  layoutUrl: /\/application\/businessauto/i,
  // Where fills run (also "Fill this page"): the start page, where the risk state is picked and the
  // application opened, and the application. Never the portal's other pages (audit 2026-10-08).
  autoFillUrl: /\/(commerciallines|application\/businessauto)/i,
  // One address for every step: layouts, fill and field-change events name the step (the visible
  // step heading) only when it is one of these headings (src/usage.js knownStep).
  layoutSteps: STEPS,
  // The same steps, in the application's order, for the side panel's page strip: the step shown
  // is read from its heading (a fill's or the recorder's), not the address.
  quoteSteps: STEPS.map((name) => ({ name, step: name })),
  // The rules below answer these sections row by row; a generic label rule never does. A row the
  // intake doesn't describe stays the agent's: on 2026-10-08 a trailer added by hand as a second
  // vehicle got the first vehicle's body type from the generic "body type" rule.
  // The generic label rules (src/rules.js) fill AmWINS' single questions, never its row sections.
  useGenericRules: true,
  rowSections: [DRIVER, VEHICLE, VEHICLE_COVERAGES],
  // The risk state on the start page (filled from the intake): the panel warns when the one picked
  // isn't the intake's garaging state, e.g. an agent's change (src/quote-state.js).
  quoteState: { pages: START_PAGES, key: 'riskState' },
  // No answer waits on the server (timing of the first three quotes: 0 of 294 answers sent a
  // request): fill a round of answers at a time.
  batch: true,
  // The business classes these rules were written and checked for (expediters and general freight
  // haulers), as isFreight reads them: the class or what they haul names expediting or general
  // freight (a missing class is still review mode).
  supportedClasses: [{ re: EXPEDITING_OR_GENERAL_FREIGHT, whatHaul: true }],
  // Import Data right after the VIN list is filled, before the vehicle boxes, which it fills.
  actions: [
    ...[1, 2, 3].map(
      /** @returns {CarrierAction} */ (index) => ({
        id: `addDriver${index}`,
        text: '^add driver$',
        // The previous driver's row is in and filled (any of its intake answers on the page); not
        // just its license number, which a driver can be missing and would then block every later row.
        when: (r) => r.drivers.length > index,
        afterAny: ['first', 'last', 'dob', 'licenseNumber'].map(
          (f) => `drivers[${index - 1}].${f}`,
        ),
        unlessSelector: `#driversPanel > .app-rp-section[data-id="${index}"]`,
        verify: { appears: `#driversPanel > .app-rp-section[data-id="${index}"]` },
        label: `Add Driver ${index + 1}`,
      }),
    ),
    // Start: the Auto tile opens the risk state box; Open New Application once the state is in.
    {
      id: 'autoApplication',
      page: START_PAGES,
      text: '^auto$',
      unless: ['amwins.riskState'],
      unlessActions: ['openApplication'],
      verify: 'revealed',
      label: 'Auto application',
    },
    {
      id: 'openApplication',
      page: START_PAGES,
      text: '^open new application$',
      after: ['amwins.riskState'],
      loads: true,
      quietMs: 250,
      verify: { page: '/application/businessauto' },
      label: 'Open New Application',
    },
    {
      id: 'importVins',
      text: '^import data$',
      after: ['amwins.vinList'],
      immediate: true,
      verify: { appears: '#vehLookupSuccess.show' },
      label: 'Import Data',
    },
    // Import Data only shows a preview: this adds the vehicles (and redraws their rows).
    // Done only once the rows changed (the VIN and decoded values drawn into them, the list
    // emptied): a click the page didn't take is tried again, then left to the agent.
    {
      id: 'importVinRecords',
      text: '^import valid records$',
      afterActions: ['importVins'],
      immediate: true,
      verify: 'revealed',
    },
    // Underwriting: answers every General Information question No in one go (before the rules
    // below answer them one at a time; "other topics" is set back to Yes afterwards). Not while
    // an answer the agent gave is on the step: it reset a Yes of theirs (reproduced 2026-10-08),
    // and the rules answer the other questions anyway.
    {
      id: 'defaultNo',
      text: '^default all answers to\\W*no\\W*$',
      immediate: true,
      skipIfProtected: true,
    },
  ],
  // Each step ends with Save & Continue (saves the draft, opens the next step) once nothing is
  // left for the agent, only on the steps listed (the maintainer, 2026-11-07, audit ENG-01): a step
  // AmWINS adds or renames is answered and its Save & Continue left to the agent. Underwriting, the
  // declaration step, isn't one: it ends with Submit, and the declaration is the agent's.
  advance: {
    text: '^save\\s*(&|and)\\s*continue$',
    steps: ['Insured Info', 'Drivers', 'Vehicles', 'Coverages'],
  },
  // Where the quote ends (the maintainer, 2026-10-25: "on AmWINS that's when we count it done"): a
  // fill on Underwriting that leaves the agent nothing but the declaration. The panel then says Quote
  // done, the declaration and Submit are the agent's, and chimes once (sidepanel quoteFinished,
  // rememberFill). The declaration is never ticked and Submit never clicked.
  finishedAt: {
    id: 'declaration',
    steps: ['Underwriting'],
    left: ['Declaration'],
    said: 'Tick the declaration, then click Submit',
    sub: '',
  },
  // Every rule of a repeating section is repeated per row (perRow).
  rules: perRow([
    // --- Start (/commerciallines) --------------------------------------------------------------
    {
      concept: 'quote.state',
      name: 'Risk state',
      label: 'select a risk state',
      path: 'amwins.riskState',
      kind: 'state',
      source: 'derived',
      value: (r) => r.garaging?.state ?? null,
    },

    // TNI 2026-11-19: use the client's intake email for inspection contact.
    // TNI 2026-10-09: a blank business history uses the new venture standard.
    ...applicantRules,
    ...priorCarrierRules,
    // TNI 2026-11-07: federal boxes follow the requested filing type.
    // TNI 2026-10-27: distinguish state-only filings from unresolved federal requests.
    ...filingRules,
    // TNI 2026-10-19: standard tenure and loss runs. See insurance for exceptions.
    ...insuranceRules,
    // TNI 2026-10-10: gender and first license year.
    // TNI 2026-10-20: mark excluded drivers.
    ...driverRules,
    ...vehicleRules,
    // TNI 2026-10-26: Medical Payments in preference to PIP on this application.
    ...coverageRules,
    // The maintainer, 2026-10-26: NTL comes first in the disclosure.
    // The maintainer, 2026-11-07: Canada loads alone do not mean foreign operations.
    ...underwritingRules,
  ]),
};
