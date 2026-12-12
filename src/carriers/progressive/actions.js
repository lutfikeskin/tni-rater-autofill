// @ts-check
import { glRequested } from '../../util.js';
import { ntlNoDotFilings, ntlUndecided, ntlDotFilingsHold } from '../../normalize.js';
import { trailerTile, trailerTileNote, vehicleTile, vehicleTileNote } from './tiles.js';
import { glAddNote } from './general-liability.js';
import { interchangeTile } from './interchange.js';
import { popupBusinessType, BECA_POPUP } from './classification.js';
import {
  notNtl,
  ntlOnly,
  ratesOurs,
  interchangeOurs,
  ntlInterchange,
  ratesAfterActions,
  ratesAfter,
  ratesAfterAny,
  NTL_LIMIT,
  INTERCHANGE_LIMIT,
  NON_OWNED_COUNT,
  PRINT_EMAIL_FAX,
  ADD_NTL,
  NTL_HOLD,
  CARGO_SECTION,
  COMMODITY_ROW,
  GL_SECTION,
} from './readiness.js';

/** @import { CarrierAction } from '../../../types.js' */

// Buttons the filler clicks, in order, each once per quote, only on its page and only once
// every `after` field has the intended value. `unless`: skip when any of these has a value.
// `text` is a regex on the button's text, `token` a string in its id/href/onclick.
// Never clicked, whatever a rule says: Continue, Next, Finish, Buy, Bind, Submit, Save.
/** @type {CarrierAction[]} */
export const actions = [
  // Done once the page shows the lookup's result (the registered names to pick, or the 60-day
  // question when the number is new): a click without one is tried again, then the agent's.
  // Already showing them for the number on the page (the agent verified it before Fill): done.
  // Never on an NTL quote, whose USDOT number isn't entered (TNI, 2026-10-26, W44-28), nor while the
  // USDOT number is the agent's: NTL with primary auto liability, or NTL not answered yet (TNI,
  // 2026-10-26: answers to PR questions).
  {
    id: 'verifyDot',
    page: 'BusinessOwnerInfo',
    text: '^verify( us)?( ?dot)?( number)?$',
    after: ['applicant.dot'],
    immediate: true,
    verify: 'revealed',
    shownBy: {
      any: ['progressive.q20F', 'progressive.q21E', 'progressive.q22F', 'progressive.q277'],
    },
    when: (r) => !ntlNoDotFilings(r) && !ntlDotFilingsHold(r),
  },
  // More about the business: Verify Address once Primary Business Address (q58) has Progressive's
  // offered address (TNI, 2026-10-28; the agent clicked it in both live runs). Never with "Enter a
  // different address" chosen (its boxes may be empty), and done once the page says the address
  // was verified (pressed at most once; a page verified before Fill isn't pressed).
  {
    id: 'verifyAddress',
    tni: 'progressive.home-address',
    page: 'MoreAboutBusiness',
    text: '^verify address$',
    after: ['progressive.q58'],
    afterValue: ['progressive.q58', '^(?!enter a different)'],
    immediate: true,
    label: 'Verify Address',
    unlessSelector:
      '[fieldref="PrimaryBusinessAddressOutputNonShredded.VerifyAddressSuccessMessage"]',
    verify: {
      appears: '[fieldref="PrimaryBusinessAddressOutputNonShredded.VerifyAddressSuccessMessage"]',
    },
  },
  // Vehicle summary: "Add a Vehicle" for a vehicle not entered yet (its VIN lookup not done).
  // The vehicles found by the USDOT lookup are listed there too; ours is added with Add Vehicle,
  // which sits in the "Add" menu.
  // The side panel moves the active vehicle to the next one not added yet (vehicleList below);
  // once all are added nothing is left on the page and its Continue is clicked.
  {
    id: 'addVehicle',
    page: 'VehicleSummary',
    text: '^add (a |another )?vehicle$|^add another$',
    opener: '^add$',
    unlessActions: ['lookupVin:vehicle'],
    loads: true,
    quietMs: 250,
    verify: { page: 'MostCommonVehicles' },
    label: 'Add Vehicle',
    scope: 'vehicle',
  },
  // Driver list: Add for each intake driver not entered yet (the side panel moves the active
  // driver, see driverList), then Continue.
  // A driver counts once the list comes back from its page; Add Driver opened and left holds
  // Continue with a note, like a trailer.
  {
    id: 'addDriver',
    page: 'DriverSummary',
    text: '^add (a |another )?driver$|^add another$',
    opener: '^add$',
    unlessActions: ['driverEntered'],
    loads: true,
    quietMs: 250,
    verify: { page: 'AddDriver' },
    scope: 'driver',
    label: 'Driver',
    doneWhen: (r, a) => [`driverEntered:${a.drivers ?? 0}`],
    unfinished:
      'Add Driver was opened, but this intake driver was never entered: add them (Add → Add Driver) before Continue.',
  },
  // Some states (IN, OH, KY, AZ) show the business type as a box with a Search next to it, which
  // opens the business type list (BECAPopup). That page is waited for (`loads`, verified by the
  // page it opens): the popup came 2.6 s after the click, its first request 0.3 s after it, and
  // the fill's wait had ended by then, so "Ok, start quote." was pressed while it loaded (AZ live
  // recording, 2026-11-05). Clicked once the page has been quiet 250 ms, its requests included.
  {
    id: 'businessTypeSearch',
    page: 'BusinessOwnerInfo',
    text: '^search$',
    near: 'business type',
    unless: ['progressive.q36'],
    loads: true,
    quietMs: 250,
    verify: { page: 'BECAPopup' },
  },
  // KY's popup opens with no result list (TNI, 2026-10-28): "Trucking" is typed into its own
  // Business Type box (q1D), then its own Search pressed, never the page's behind it. Done once the
  // list shows. IN and OH show the list at once: the box isn't typed, so this waits for the pick.
  // AZ draws the popup in a frame of its own (live recording, 2026-11-05): pressed there (`inFrame`).
  {
    id: 'businessTypePopupSearch',
    tni: 'progressive.business-type-search',
    page: 'BECAPopup',
    text: '^search$',
    within: BECA_POPUP,
    after: ['progressive.q1D'],
    unless: ['progressive.q36'],
    immediate: true,
    verify: 'revealed',
    label: 'Business type: Search',
    inFrame: true,
  },
  // The popup's own Continue, once the fill picked the business type and left nothing in the popup
  // for the agent: it closes the popup (no step's move: `moveOn` within it), and the page behind
  // takes its Continue on a fill of its own. AZ live recording, 2026-11-05: the agent pressed it in
  // the popup's frame, while the fill pressed the page's "Ok, start quote." behind the popup to no effect.
  // Only after a pick the fill makes itself: one Luna suggests is the agent's to approve, and to close.
  {
    id: 'businessTypePopupContinue',
    page: 'BECAPopup',
    text: '^continue$',
    within: BECA_POPUP,
    moveOn: true,
    after: ['progressive.q36'],
    whenClear: true,
    verify: 'gone',
    label: 'Business type: Continue',
    when: (r) => !!popupBusinessType(r),
    inFrame: true,
  },
  // Two tiles matching (two reefer tiles) means it's the agent's pick.
  // A page of tiles: picked even where the page shows no field (onBlankPage; the MD layout has none).
  // Verified by opening AddVehicle (`loads: true, verify: { page }`): a click Progressive drops
  // invalidates `doneActions` and leaves a Needs-you item so Fill this page retries it.
  {
    id: 'vehicleTile',
    page: 'MostCommonVehicles',
    text: vehicleTile,
    unique: true,
    onBlankPage: true,
    loads: true,
    quietMs: 250,
    verify: { page: 'AddVehicle' },
    label: 'Vehicle type',
    missing: vehicleTileNote,
    scope: 'vehicle',
  },
  // Done once the decoded vehicle shows (year, make, model, the safety boxes): same again.
  // Already decoded for the VIN on the page (the agent looked it up before Fill): done.
  {
    id: 'lookupVin',
    page: 'AddVehicle',
    text: '^look ?up( vin)?$',
    after: ['vehicles[].vin'],
    immediate: true,
    scope: 'vehicle',
    verify: 'revealed',
    shownBy: { all: ['vehicles[].year', 'vehicles[].make', 'vehicles[].model'], answered: true },
  },
  // Trailers, once every vehicle is in: Add Trailer (in the "Add" menu) for the next intake
  // trailer not entered yet (the side panel moves the active trailer, see trailerList), its tile,
  // then its Add Trailer page. When the button can't be found the agent is told, so Continue
  // never leaves an intake trailer out (TN 2026-10-07).
  {
    id: 'addTrailer',
    page: 'VehicleSummary',
    text: '^add (a |another )?trailer$',
    opener: '^add$',
    unlessActions: ['trailerEntered:trailer'],
    afterActions: (r) => (r.vehicles ?? []).map((_, i) => `lookupVin:${i}`),
    loads: true,
    quietMs: 250,
    verify: { page: 'MostCommonTrailers' },
    scope: 'trailer',
    label: 'Trailer',
    missing: "Add the intake's trailer yourself (Add → Add Trailer).",
    doneWhen: (r, a) => [`trailerEntered:${a.trailers ?? 0}`],
    unfinished:
      'Add Trailer was opened, but this intake trailer was never entered: add it (Add → Add Trailer) before Continue.',
    when: (r) => (r.trailers?.length ?? 0) > 0,
  },
  {
    id: 'trailerTile',
    page: 'MostCommonTrailers',
    text: trailerTile,
    unique: true,
    onBlankPage: true,
    loads: true,
    quietMs: 250,
    verify: { page: 'AddTrailer' },
    label: 'Trailer type',
    missing: trailerTileNote,
    scope: 'trailer',
    when: (r) => (r.trailers?.length ?? 0) > 0,
  },
  // Non-trucking liability, once it is Yes (the form's Non-Trucking or the agent's; a claims-box
  // mention alone never clicks it): the link under the liability coverage that opens the NTL
  // section. First in this list, so it comes before cargo. Done only when the link is gone
  // afterwards (a click lost in a redraw stays a blocker). The section's questions are filled (the
  // rules for LineInput.NTLLease and NTLLimit, seen live on 2026-10-26); the rest of Rates as below.
  {
    id: 'addNtl',
    page: 'CoveragesRates',
    text: ADD_NTL,
    verify: 'gone',
    immediate: true,
    when: (r) => r.coverage.ntl === true,
  },
  // NTL added on this quote, then set back to No: the filler doesn't remove it. Never clicked; a
  // "needs you" item on Rates, holding the later Rates helpers, until the page offers Add NTL
  // again (the agent removed it).
  // An NTL mention not answered yet, or an NTL quote with cargo or GL: never clicked, a "needs you"
  // item that keeps Continue for the agent (the rest of Rates waits for their answer, or is theirs).
  // An NTL quote with cargo or GL too: after NTL, Rates is the agent's (Mark done once it is).
  // `markable`: the agent marks it done once the rest of Rates is (no other reminder here is).
  {
    id: 'ntlRates',
    page: 'CoveragesRates',
    label: 'Non-trucking liability',
    markable: true,
    when: (r) => r.coverage.ntl === true && !ntlOnly(r),
    missing: (r) =>
      `NTL quote with cargo or general liability: the filler adds NTL with the intake's limit and the permanent lease Yes. Cargo, general liability${ntlInterchange(r)}, the bill plan, Recalculate and Print are yours. Continue yourself when it is done.`,
  },
  // The NTL section closes with its own Done with this coverage, once its limit is in (the
  // maintainer, 2026-10-26, live run: the agent clicked it). The only Done on an NTL-only quote.
  {
    id: 'doneNtl',
    page: 'CoveragesRates',
    waitRequired: true,
    text: '^done with this coverage$',
    afterActions: ['addNtl'],
    after: [NTL_LIMIT],
    verify: 'gone',
    label: 'Non-trucking liability: Done with this coverage',
    when: ntlOnly,
  },
  {
    id: 'ntlDecide',
    page: 'CoveragesRates',
    label: 'Non-trucking liability',
    when: ntlUndecided,
    missing: () =>
      "The claims box mentions NTL and Non-trucking liability isn't answered: set it to Yes or No on the Intake step, then fill this page again.",
  },
  {
    id: 'ntlStillAdded',
    page: 'CoveragesRates',
    afterActions: ['addNtl'],
    resolvedBy: ADD_NTL,
    label: 'Non-trucking liability',
    when: (r) => r.coverage.ntl !== true,
    missing: () =>
      'NTL was added on this quote, but Non-trucking liability is no longer Yes on the intake: remove it on this page yourself, or set it back to Yes.',
  },
  // The "+" in the Motor Truck Cargo row (every coverage has one).
  // With NTL the cargo helpers are the agent's too (the rest of Rates is, see agentPages).
  // Done without a click once the section is open (its questions or a commodity row on the page):
  // a "+" pressed there again is another one, such as the commodity list's own add.
  // Add a commodity, only while the open section has no commodity row: the intake needs one
  // commodity, so a row already there, filled or blank, is never joined by another (FL live run,
  // 2026-10-28: the fills stopped at general liability's "+", whose pattern didn't compile (PR
  // #213), so their clicks never reached the panel; the next fill pressed the commodity list's "+"
  // as cargo's and Add a commodity again, an empty row each time, and the agent removed them with
  // "x"). The page decides, whatever the panel remembers.
  // Each section-opening "+" on Rates (cargo, GL, trailer interchange) sends an /Express/Default.aspx
  // XHR (~1 s) without setting Ext.Ajax.isLoading() or showing a loading mask: `loads: true` with
  // `verify: 'revealed'` waits for the section's questions to draw (and clicks once) so the same fill
  // answers the section instead of ending at 250 ms with blockers waiting on Done (#585; live
  // recordings 20261119-1859-d8b2 for cargo and 20261104-1707-f7c2 for cargo, GL and interchange).
  {
    id: 'openCargo',
    page: 'CoveragesRates',
    heldBy: NTL_HOLD,
    text: '^\\+$',
    near: 'motor truck cargo',
    unless: ['progressive.q2150', 'progressive.q216F'],
    unlessSelector: `${CARGO_SECTION}, ${COMMODITY_ROW}`,
    loads: true,
    quietMs: 250,
    verify: 'revealed',
    label: 'Motor truck cargo',
    when: (r) => r.coverage.cargo === true && notNtl(r),
  },
  {
    id: 'addCargoCommodity',
    page: 'CoveragesRates',
    heldBy: NTL_HOLD,
    text: '^add( another)?( a)? commodity$',
    afterActions: ['openCargo'],
    unlessSelector: COMMODITY_ROW,
    loads: true,
    quietMs: 250,
    verify: { appears: COMMODITY_ROW },
    label: 'Add a commodity',
    when: (r) => r.coverage.cargo === true && notNtl(r),
  },
  // OK (2026-10-07): the commodity was chosen but Done didn't show until the agent chose it again
  // (the category's reload still under way): with no Done, the commodity is chosen again, once.
  {
    id: 'doneCargo',
    page: 'CoveragesRates',
    heldBy: NTL_HOLD,
    text: '^done with this coverage$',
    nudge: 'progressive.q216B',
    afterActions: ['addCargoCommodity'],
    after: ['progressive.q216A', 'progressive.q216B'],
    afterAny: ['progressive.q216F', 'progressive.q2150'],
    verify: { closed: 'cargo' },
    unlessActions: ['openGl'],
    when: (r) => r.coverage.cargo === true && notNtl(r),
  },
  // General liability on the intake (TNI, 2026-10-20): once cargo is done (one "Done with this
  // coverage" on the page at a time), the "+" in its row opens its section, whose questions and
  // limit fill (glQuestion, glLimit), then its Done closes it. Done waits for the limit and for
  // every required question in the section: one no rule knows stays the agent's. Done only once
  // the section's questions are gone and the row keeps the limit (`verify: { closed: 'gl' }`). Once GL is open,
  // cargo's Done (the same text) is never clicked again (doneCargo's unlessActions). Cargo closed
  // on the page, by the agent or an earlier fill, counts as doneCargo (the maintainer, 2026-10-28;
  // the kit's sectionClosedOn, for `verify: { closed: 'cargo' }` as for GL's).
  // Its text is a regular expression in a string: '^\\+$', as cargo's. Written '^\+$' it read
  // /^+$/, which doesn't compile: every fill on Rates with GL asked for stopped where it looked
  // for this "+" (FL live run, 2026-10-28: the agent added GL and closed cargo by hand).
  {
    id: 'openGl',
    page: 'CoveragesRates',
    heldBy: NTL_HOLD,
    text: '^\\+$',
    near: 'general liability',
    unless: ['progressive.q21D1'],
    unlessSelector: GL_SECTION,
    afterActions: (r) => (r.coverage.cargo ? ['doneCargo'] : []),
    loads: true,
    quietMs: 250,
    verify: 'revealed',
    label: 'General liability',
    missing: glAddNote,
    when: (r) => glRequested(r) && notNtl(r),
  },
  {
    id: 'doneGl',
    page: 'CoveragesRates',
    heldBy: NTL_HOLD,
    waitRequired: true,
    text: '^done with this coverage$',
    afterActions: ['openGl'],
    after: ['progressive.q21D1'],
    verify: { closed: 'gl' },
    when: (r) => glRequested(r) && notNtl(r),
  },
  // Trailer interchange on the intake (TNI, 2026-10-28): once cargo and GL are done, the "+" in its
  // row, its questions, the trailer type tile once the number of non-owned trailers is in (a limit
  // on screen means a tile was picked), then its Done once the limit and Non-Owned Trailer
  // Physical Damage are in: verified once its section's questions are gone and the row keeps the
  // limit (`verify: { closed: 'interchange' }`). No tile for the intake's trailers: the agent's pick, said on the
  // number of non-owned trailers (interchangeConfirm).
  {
    id: 'openInterchange',
    page: 'CoveragesRates',
    heldBy: NTL_HOLD,
    text: '^\\+$',
    near: 'trailer interchange',
    unless: [INTERCHANGE_LIMIT, 'progressive.q21BE'],
    afterActions: (r) =>
      r.coverage.ntl === true
        ? ['doneNtl']
        : [...(r.coverage.cargo ? ['doneCargo'] : []), ...(glRequested(r) ? ['doneGl'] : [])],
    loads: true,
    quietMs: 250,
    verify: 'revealed',
    label: 'Trailer interchange',
    missing:
      'The intake asks for trailer interchange: add it with "+" in the Trailer Interchange row, then fill this page again.',
    when: interchangeOurs,
  },
  {
    id: 'interchangeTile',
    page: 'CoveragesRates',
    heldBy: NTL_HOLD,
    text: interchangeTile,
    unique: true,
    afterActions: ['openInterchange'],
    afterAny: ['progressive.q21C0', NON_OWNED_COUNT],
    unless: [INTERCHANGE_LIMIT, 'progressive.q21E5'],
    loads: true,
    quietMs: 250,
    verify: 'revealed',
    label: 'Trailer interchange type',
    when: (r) => interchangeOurs(r) && !!interchangeTile(r),
  },
  {
    id: 'doneInterchange',
    page: 'CoveragesRates',
    heldBy: NTL_HOLD,
    waitRequired: true,
    text: '^done with this coverage$',
    afterActions: ['openInterchange'],
    after: [INTERCHANGE_LIMIT, 'progressive.q21E5'],
    verify: { closed: 'interchange' },
    when: interchangeOurs,
  },
  // Rates, as TNI agents work it (the maintainer, 2026-10-23): once cargo and GL are added,
  // Recalculate and wait for the new premium, open the bill plan options and pick automatic
  // payments there, come back (Continue), then Print, Email, Fax. On an NTL quote with cargo or GL
  // they do the rest of the rates page by hand (ntlRates). (The bill plan used to come first and Recalculate after it; with the rates out of
  // date Progressive lays something over View bill plan options, so each waited on the other and
  // the agent clicked both: two live TX recordings, 2026-10-23.)
  // None of the rates helpers run while the liability limit is unresolved (missing, rejected or
  // different from the intake); a limit the agent set themselves counts as resolved.
  // Recalculate only when the rates say they're out of date (needsRecalculation).
  {
    id: 'recalculate',
    page: 'CoveragesRates',
    heldBy: NTL_HOLD,
    waitRequired: true,
    text: '^recalculate$',
    afterActions: ratesAfterActions,
    after: ratesAfter,
    afterAny: ratesAfterAny,
    needsRecalculation: true,
    verify: 'premium',
    when: ratesOurs,
  },
  // The bill plan once the premium is current (needsPremium: Recalculate done, or not needed).
  {
    id: 'billPlan',
    page: 'CoveragesRates',
    heldBy: NTL_HOLD,
    waitRequired: true,
    needsPremium: true,
    text: '^(view )?bill(ing)?( plan)? options?$',
    afterActions: ratesAfterActions,
    after: ratesAfter,
    afterAny: ratesAfterAny,
    loads: true,
    quietMs: 250,
    verify: { page: 'ChangePaymentPlan' },
    label: 'View bill plan options',
    when: ratesOurs,
  },
  // Back from the bill plan, Recalculate again only if it's there (the rates out of date: the
  // maintainer, 2026-10-23), else straight to Print, Email, Fax. It follows the bill plan, which
  // waited for a resolved limit, and doesn't re-check it (as Print, below).
  {
    id: 'recalculateAgain',
    page: 'CoveragesRates',
    heldBy: NTL_HOLD,
    waitRequired: true,
    text: '^recalculate$',
    afterActions: ['billPlan'],
    afterPages: ['ChangePaymentPlan'],
    needsRecalculation: true,
    verify: 'premium',
    when: ratesOurs,
  },
  // Progressive shows Print, Email, Fax (in place of Recalculate) only once the rates are
  // current, so back from the bill plan the button itself is the signal. It doesn't re-check the
  // liability limit: back from the bill plan, the reloaded Rates page failed that check on a
  // limit that was fine (FL and NJ runs: Print, Email, Fax never ran).
  {
    id: 'print',
    page: 'CoveragesRates',
    heldBy: NTL_HOLD,
    waitRequired: true,
    text: PRINT_EMAIL_FAX,
    afterActions: ['billPlan'],
    afterPages: ['ChangePaymentPlan'],
    loads: true,
    quietMs: 250,
    verify: { page: 'PrintEmailFax' },
    label: 'Print, Email, Fax',
    when: ratesOurs,
  },
  // Print/Send is the agent's (TNI 2026-10-07): Progressive opens the quote PDF in a new window
  // from that click, and Chrome only lets a page open one right after the person's own click, so
  // ours went through without a PDF. The Print page is filled; the panel asks for the click.
];
