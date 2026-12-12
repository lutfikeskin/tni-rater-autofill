// @ts-check
// GEICO commercial auto (sales.geico.com/quote), opened from the agents' gateway
// (gateway2.geico.com), where only the Start New Quote window (ZIP) and the USDOT check are filled.
//
// A single-page application on one address. Its steps (Business Class & USDOT … Payment
// Information) are told apart by the progress bar at the top: the one part between 0 and 100,
// which document.title names too (pagekit stepKey; no step is read when the two disagree). Every
// rule names the step(s) it answers on (`steps`): GiveFirstName is the business owner on Business
// & Owner Info and a driver on Drivers & Incidents, GiveZip the business ZIP on one step and where
// a vehicle is parked on another.
//
// A question is found by its data-model name (`field`): GEICO draws it as Id_<Name>_<render
// number> and renumbers it on every redraw (field-key.js dataName), so no rule holds the number.
// `ask` is GEICO's question text as the page kit reads it, a check on the name (other words: still
// answered, and flagged). It is given only where it was read from the saved NE pages with the kit's
// shadow-DOM label reading, or from the FL captures for text boxes and lists (layouts/geico,
// 2026-10, kept local): those captures show radios by a humanized id, never their question. The
// coverage lists on Quote & Coverages have no name and a new id on every render and Recalculate: a
// policy-level one is found by its caption, a vehicle's row by the coverage its id ends in.
//
// The Vehicles and Drivers & Incidents steps show one form at a time, each for one unit: a vehicle,
// a trailer, an added driver, or the driver GEICO adds for an owner who drives. Which form is up is
// told by a question only that form asks (`whenShown` / `unlessShown`): the vehicle form's first
// question (is the VIN at hand?), the trailer form's type list ("…the customer's trailer?"), Add
// Driver's relationship question. A form's unit is the panel's active vehicle, trailer or driver,
// and `unit` makes that question the form's identity: a form filled for one unit is never filled
// again with another's (the kit holds it until the agent picks its unit in the panel).
//
// Mapped from the saved NE pages and the FL captures (2026-10-20). A question the intake answers is
// filled from it (`intake`, or `derived` by an exact transform below, each with a case close by
// where it must not apply). TNI's own answers for GEICO (`standard`, after the first FL live run,
// 2026-10-21; docs/intake-and-rules.md) fill what the intake doesn't. Every other question is the
// agent's: a `fact` or `attestation` with a short note, since GEICO's humanized radio labels slip
// past the AI assistant's own guards and an unmapped one would be offered to it; or a choice the
// agent makes from a long list with the intake's words quoted (business description, vehicle and
// trailer type), which the AI assistant may suggest for the agent's approval.
//
// On Quote & Coverages the fill opens Motor Truck Cargo when the intake asks for it; once nothing
// there is left for the agent and the page is quiet it clicks Recalculate, once a quote, checks
// every answer after GEICO's redraw, and with the premium current picks 11 Payments (or the plan
// with the most payments offered) under View More Payment Plans and prints the quote proposal (TNI,
// FL live runs 4 and 6, 2026-10-21; W43-31, W43-32). The quote stops at Quote & Coverages: Final Quote Details leads to MVR & CLUE,
// which orders paid reports (stopSteps: nothing is filled or clicked there). With "Fill the pages" or
// "Click Continue when the page is done" on, or on the agent's Fill this page, the fill adds each
// intake vehicle, trailer and driver not on the quote yet (TNI, 2026-10-21): the list's "+", the
// chooser's Vehicle or Trailer and its Next (`actions`, unitLists). With "Click Continue when the
// page is done" on, once nothing is left for the agent it clicks Next (Save and Continue on Add
// Driver) on each step up to Additional Business Info, and Looks Good on a unit list once every
// intake unit is on it (`advance`, TNI, FL live run 3, 2026-10-21); off, the agent clicks them.

import { ntlNoDotFilings, ntlDotFilingsHold } from '../normalize.js';
import { protectionRules } from './geico/protection.js';
import { cargoRules } from './geico/cargo.js';
import { vehicleCoverages, customizationRules } from './geico/vehicle-coverages.js';
import { actions } from './geico/actions.js';
import { gatewayRules } from './geico/gateway.js';
import {
  STEPS,
  QUOTE,
  FILLED,
  GATEWAY,
  STOP_AT_QUOTE,
  VEHICLE_LIST,
  DRIVER_LIST,
  CHOOSER_BUTTONS,
  BUSINESS_CLASS,
  BUSINESS_OWNER,
  VEHICLES,
  DRIVERS,
  MORE_BUSINESS,
  COVERAGES,
} from './geico/activation.js';
import { ownerRules } from './geico/account.js';
import { listedDriver, omittedDriver, driverMissing, driverRules } from './geico/drivers.js';
import { FOR_HIRE_CLASSES, classificationRules } from './geico/business.js';
import { historyRules } from './geico/history.js';
import { vehicleRules } from './geico/vehicles.js';
import { on, quote, named } from './geico/questions.js';
import { extraCoverages } from './geico/optional-coverages.js';

/** @import { CarrierConfig } from '../../types.js' */

/** @type {CarrierConfig} */
export const geico = {
  id: 'geico',
  name: 'GEICO',
  product: 'commercial-auto',
  // The quote is started from the agent gateway.
  display: {
    logo: 'assets/raters/geico.gif',
    portalUrl: 'https://gateway2.geico.com/',
    product: 'Commercial auto',
    classesSaid: 'expediters and general freight',
  },
  hosts: [/(^|\.)geico\.com$/],
  // The buttons the fill presses are clicked from the page's own world (src/content/page-press.js),
  // inside an event the browser dispatches: GEICO's submit buttons send their own part of the request
  // only then, as with a mouse click. A script's click sent Recalculate without it, rated with
  // GEICO's own liability, UM, road service and cargo (W43-44).
  pressInPage: true,
  // What its pages draw that no other carrier does (gds-* components, the step bar, its spinners),
  // injected before the fill engine.
  pageAdapter: 'src/content/carriers/geico.js',
  // Fills on the quote and on the gateway, where the quote starts with the ZIP (TNI, 2026-10-21);
  // nothing else of the gateway. Page layouts as the agent works: the quote only.
  autoFillUrl: FILLED,
  layoutUrl: QUOTE,
  // The Start New Quote window opens over a gateway page already drawn: its first fill runs when
  // its questions show (the recorder's new_fields), as on arriving at a page. The gateway only.
  fillOnDraw: GATEWAY,
  // The gateway starts a quote with this button and opens an existing one from its list of quotes:
  // only a quote the agent started binds to the intake loaded (TNI, 2026-12-07; quote-owner.js).
  quoteStartClick: /^\s*start quote\s*$/i,
  // Its start's own bounce through the gateway's `/` and back within seconds (quote-owner.js).
  quoteStartBounce: true,
  // One address for every step: the step is read from the progress bar (pagekit stepKey) and named
  // in layouts, fill and field-change events only when it is one of these (src/usage.js knownStep).
  layoutSteps: STEPS,
  quoteSteps: STEPS.map((name) => ({ name, step: name })),
  // Where GEICO quotes its premium (src/premium.js premiumHere).
  premiumPages: [COVERAGES],
  // The generic label rules misfired on GEICO's pages (FL: the first driver in the owner's boxes,
  // the intake's phone in the mobile-homes cargo question).
  useGenericRules: false,
  // TNI's GEICO standards were set on a for-hire freight quote (FL, 2026-10-21): an expediter or a
  // freight hauler, as Progressive's. Any other class fills them in review mode (plan.js).
  supportedClasses: FOR_HIRE_CLASSES,
  // GEICO pre-selects answers everywhere (No on cargo, hired autos, non-owned and general
  // liability, Yes on the registered state, a value in every coverage list): ours replace them, as
  // on Progressive; anything the agent changed is left alone.
  replaceChoices: true,
  // Steps with one vehicle's (or trailer's) form, and one driver's: the agent's own edits there are
  // kept per unit (the panel's active vehicle or driver).
  vehicleSteps: [VEHICLES],
  driverSteps: [DRIVERS],
  // The intake driver GEICO lists itself (the owner who drives, added on Business & Owner Info): an
  // Add Driver form is never theirs, nor is Add Driver clicked for them (sidepanel pickUnitForm,
  // pickUnitToAdd). -1 for none.
  listedDriver,
  // The intake driver GEICO's quote leaves out (the owner's row, the first, when the intake says the
  // owner doesn't drive or marks that row Excluded: TNI, 2026-10-26 and 2026-10-27, answers to PR
  // questions T1, V3 and V4): never added, an Add Driver form never
  // theirs, and not a row of the driver list (sidepanel pickUnitForm, pickUnitToAdd). -1 for none.
  omittedDriver,
  // The lists of the units on the quote, by step (sidepanel pickUnitToAdd): which intake units each
  // shows (a VIN, a driver's name), how many it lists, and so the next unit to add.
  unitLists: [
    { steps: [VEHICLES], selector: VEHICLE_LIST, lists: ['vehicles', 'trailers'] },
    // An intake driver the list doesn't have, while the extension adds none (the panel's driver another
    // one): said in red with what to do (W44-01).
    { steps: [DRIVERS], selector: DRIVER_LIST, lists: ['drivers'], missing: driverMissing },
  ],
  actions,
  // Continue, with "Click Continue when the page is done" on, once nothing is left for the agent
  // (TNI, FL live run 3, 2026-10-21: "with Click Continue when its done on, GEICO's should click
  // Next"): Next on each step up to Additional Business Info and on a unit's form, Save and Continue
  // on Add Driver. Never on Quote & Coverages, whose Next leads to MVR & CLUE (paid reports), nor on
  // a stop step (`steps`), nor the chooser's Next (`notWithin`: the add helpers' own, after their
  // "+"; on a chooser the agent opened, Next is theirs). Looks Good leaves a unit list: only once the
  // panel has read the list and every intake unit is on it (`listed`, sidepanel pickUnitToAdd:
  // `unitsListed`). Continued per form and button (`byForm`): Vehicles is left by a Next on each
  // unit's form and then by Looks Good. GEICO draws some questions a moment after an answer (the
  // USDOT record's address check after the USDOT number; team driving and the hazmat placard after
  // "more about the business"): a fill that gave answers waits for a quiet page before it ends and
  // answers what was drawn, and a question drawn after that holds Continue (`quietMs`).
  advance: {
    text: '^(next|save and continue)$',
    listed: '^looks good$',
    steps: [BUSINESS_CLASS, BUSINESS_OWNER, VEHICLES, DRIVERS, MORE_BUSINESS],
    notWithin: CHOOSER_BUTTONS,
    byForm: true,
    quietMs: 800,
  },
  // Screens without a step of their own (the kit reads none there), by a button only they show:
  // nothing filled or clicked there, and the panel says so above the page's answers, in a quiet card
  // for a screen that is the agent's, in red as a stop page's for one that is GEICO's stop (`stopped`).
  // The first that matches names the screen.
  stopButtons: {
    // GEICO's "Add USDOT Number / Skip" (TNI, 2026-10-21, W43-27: SC and PA, after Business & Owner
    // Info on quotes without a USDOT number; the panel said nothing, and the agent asked for "a red
    // warning and blocker"). Add or Skip is the agent's. On an NTL quote TNI adds no USDOT number (TNI,
    // 2026-10-26, W44-28): said, and the screen is still the agent's (nothing clicked). With primary
    // auto liability too, or NTL not answered yet, the note says why the USDOT number is theirs (TNI,
    // 2026-10-26: answers to PR questions).
    'USDOT Number': {
      button: '^add usdot number$',
      note: (r) =>
        ntlNoDotFilings(r)
          ? 'GEICO asks for a USDOT number. This is a non-trucking liability (NTL) quote, and TNI adds no USDOT number on an NTL quote: Skip is yours.'
          : ntlDotFilingsHold(r)
            ? `GEICO asks for a USDOT number. ${ntlDotFilingsHold(r)} Add USDOT Number or Skip is yours.`
            : r?.applicant?.dot
              ? `GEICO asks for a USDOT number; the intake's is ${quote(r.applicant.dot)}. Add USDOT Number or Skip is yours.`
              : 'GEICO asks for a USDOT number, and the intake has none. Add USDOT Number or Skip is yours.',
    },
    // GEICO's referral (TNI, 2026-10-26, W44-04: IL, after Additional Business Info): a page with no
    // questions, only Menu, GEICO's phone number and "Return to GEICO Gateway", and the panel said
    // nothing. GEICO won't quote the business online: GEICO's stop, in red.
    'GEICO referral': {
      button: '^return to geico gateway$',
      stopped: true,
      note: "GEICO won't quote this online: call the number on the page. The quote is yours.",
    },
  },
  // Steps that are the agent's: nothing is filled or clicked there (not even on Fill this page), and
  // the AI assistant isn't asked.
  // The quote stops at Quote & Coverages (TNI, 2026-10-21): going on leads to MVR & CLUE, whose
  // reports cost the agency and are run only once the client shows interest in the offer.
  stopSteps: {
    'Final Quote Details': `This step is yours: nothing is filled or clicked. ${STOP_AT_QUOTE}`,
    'MVR & CLUE': `This step orders driving and claims reports, which cost the agency: yours. Nothing is filled or clicked. ${STOP_AT_QUOTE}`,
    'Payment Information': 'This step is yours: nothing is filled or clicked.',
  },
  // The quote ends at Quote & Coverages with the proposal printed (TNI, 2026-10-21): the panel says
  // "Quote done" once Print Quote Proposal was clicked there and nothing is left for the agent.
  finishedBy: 'printProposal',
  // What the panel says on a step the fill still answers.
  stepNotes: {
    [COVERAGES]:
      'Answer what is left, then Fill this page. With nothing left, the fill clicks Recalculate once; an answer GEICO changes is marked red, and Recalculate is yours from then on. Then it picks the most payments and clicks Print Quote Proposal. Stop here: MVR & CLUE reports cost the agency, so run them only once the client is interested.',
  },
  // GEICO requotes when a coverage changes, and puts back its own choices when the agent backs out
  // (FL live run, 2026-10-21: every follow-up fill set the liability limit again, and GEICO redrew the
  // quote each time, losing the agent's choices). On Quote & Coverages: no follow-up fill (only the
  // step's first fill and Fill this page), the pay plan and Print only once nothing is left for the
  // agent (`whenClear`, W43-18), and an answer the fill gave that the page shows otherwise since is
  // kept and flagged by every fill, the agent's Fill this page too (pagekit `takenBack`; the
  // maintainer, 2026-11-07: it may be the agent's, LEARN-07; until then Fill this page gave it again,
  // 2026-10-21), and given again only with Replace existing answers.
  // Its follow-up fills run only for questions it draws (FL live run 2, 2026-10-21: each cargo
  // question waited for the agent's Fill, and GEICO's own No to cargo stood until then), never after
  // an answer or a redraw.
  newQuestionsOnlySteps: [COVERAGES],
  // A Continue that hasn't moved the step is never clicked again (the panel's watchNextStep): GEICO
  // may still be working on it, with or without its spinner (FL live run 4, 2026-10-21, W43-13).
  continueRetry: false,
  keepTakenBack: [COVERAGES],
  // Each named by its data-model name where it has no record path (named).
  rules: named([
    ...gatewayRules,
    // TNI 2026-11-03: fallback descriptions when Other is unavailable.
    // TNI 2026-11-07: federal filing types use the shared intake interpretation.
    // TNI 2026-12-03: Kentucky tax exemption answer.
    ...classificationRules,
    // TNI 2026-10-20: the old owner DOB match changed to the first row on 2026-10-27.
    // The maintainer, 2026-10-28: distinguish driving and excluded owner rows.
    ...ownerRules,
    // The maintainer, 2026-11-09: trailer type comes from its type on the intake.
    // TNI 2026-11-25: keep an anti-theft preset. TNI's empty answer is separate.
    ...vehicleRules,
    // TNI 2026-10-26: the Armed Forces wording has its own course rule.
    // TNI 2026-10-27: hold Continue for a sole omitted owner.
    ...driverRules,
    // TNI 2026-12-08: NO POP has distinct tenure and current limit rules.
    ...historyRules,
    // --- Quote & Coverages ---------------------------------------------------------------------
    ...on(COVERAGES, {}, [
      // The maintainer, 2026-10-26: liability on an NTL quote.
      // TNI 2026-11-06: split-only UM lists. TNI's Texas exception stays separate.
      // TNI 2026-11-13: ask the agent if neither UM option is available.
      // The maintainer, 2026-12-07: state-specific PIP presets.
      ...protectionRules,
      // A vehicle's coverage rows: its year, make and model name them (scope 'vehicle'), and each
      // step takes the row naming its unit, never the row at its position. Comprehensive, collision
      // and fire and theft list the trailers among the vehicles (`trailers`: a 4-vehicle FL quote
      // with a 2016 Great Dane, 2026-10-28, shifted the fifth row out of reach); rental and road
      // service only the motor vehicles. TNI's comprehensive and collision are $1,000 deductibles
      // (physicalDamageSource); the rest are the agent's.
      // TNI 2026-10-21: include the vehicle road service decisions.
      ...vehicleCoverages,
      ...customizationRules,
      ...cargoRules,
      // TNI 2026-10-28: interchange uses trailer type, never hitch type.
      ...extraCoverages,
    ]),
  ]),
};
