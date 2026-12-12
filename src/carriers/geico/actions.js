// @ts-check
import { glRequested, interchangeRequested } from '../../util.js';
import {
  VEHICLE_LIST,
  DRIVER_LIST,
  CHOOSER_BUTTONS,
  VEHICLES,
  DRIVERS,
  COVERAGES,
} from './activation.js';
import { driversKnown, omittedDriver, noOtherDriver } from './drivers.js';
import { INTERCHANGE_CARD, GL_CARD, sectionsOpened, sectionLimits } from './optional-coverages.js';

/** @import { CarrierAction } from '../../../types.js' */

// --- Adding units --------------------------------------------------------------------------------

// The unit the panel is adding (`adding`, sidepanel pickUnitToAdd): the intake's next vehicle, then
// trailer, not on the quote yet on Vehicles, the next driver on Drivers & Incidents; its index is
// the picker's (a[list]). `click`: the panel's "Fill the pages" or "Click Continue when the page is
// done" is on (W43-20), and the fill clicks the helpers below for it; both off, it only answers the
// chooser.
const adds = (list) => (r, a) =>
  !!a.adding?.click && a.adding.list === list && a.adding.index === (a[list] ?? 0);
// The Motor Truck Cargo card on Quote & Coverages (W43-16).
const CARGO_CARD = 'li[id^="Id_MtcCoverageQuestionsComboActivityData_"]';
const UNIT = {
  vehicles: ['vehicle', 'Vehicle'],
  trailers: ['trailer', 'Trailer'],
  drivers: ['driver', 'Driver'],
};
// Each helper is per unit (its id ends in the unit's index), clicked once a quote: a unit is never
// added twice. The "+" counts once a question shows (the chooser, Add Driver's form), the chooser's
// Next once the unit's form does. A "+" clicked for a unit that got no form, and isn't on the list
// (the chooser cancelled), is the agent's: the list says so (`unfinished`).
/** @returns {CarrierAction} */
const addUnit = (list, listSelector, how) => ({
  id: `add${UNIT[list][1]}`,
  steps: [list === 'drivers' ? DRIVERS : VEHICLES],
  token: 'addIcon',
  within: `${listSelector} > li.add-state`,
  loads: true,
  verify: 'revealed',
  scope: UNIT[list][0],
  label: list === 'drivers' ? 'Add Driver' : 'Add Vehicle or Trailer',
  // A driver only while GEICO's drivers are known, and never the owner's row its quote leaves out
  // (omittedDriver: TNI, 2026-10-26 and 2026-10-27, answers to PR questions T1 and V3), whatever the
  // panel picked.
  when: (r, a) =>
    adds(list)(r, a) &&
    (list !== 'drivers' || (driversKnown(r) && a.adding.index !== omittedDriver(r))),
  doneWhen: (r, a) => [`${UNIT[list][0]}Entered:${a[list] ?? 0}`],
  unfinished: (r, a) =>
    `The "+" was clicked for ${UNIT[list][0]} ${(a[list] ?? 0) + 1} of the intake, but no form was filled for it and it isn't on the list: add it yourself (${how}), then fill.`,
});
// The chooser's Next, once its answer is in, whoever clicked "+" (W43-14, TNI 2026-10-21: after the
// agent's own "+", the fill answered the chooser and held its Next for a "+" of its own that never
// came). An answer the agent changed there is theirs, and stays (the fill skips their edits).
/** @returns {CarrierAction} */
const chooseUnit = (list) => ({
  id: `choose${UNIT[list][1]}`,
  steps: [VEHICLES],
  text: '^next$',
  within: CHOOSER_BUTTONS,
  moveOn: true,
  loads: true,
  verify: 'revealed',
  after: ['geico.qGiveVehicleOrTrailer'],
  scope: UNIT[list][0],
  when: adds(list),
});
// The units the fill adds itself, behind the panel's "Fill the pages" or "Click Continue when the
// page is done" (TNI, FL live run 5, 2026-10-21, W43-20; FL live run 2026-10-21: "click + and add the new vehicle", "click Next after choosing Vehicle or
// Trailer"): on the vehicle list the "+" for the next intake vehicle, then trailer, not on the
// quote, the chooser answered for it (GiveVehicleOrTrailer) and its Next; on the driver list the
// "+" for the next intake driver (never the owner GEICO lists). The unit's form is then filled
// for it (pagekit unit forms). No step is left by these: saving the unit and Looks Good are the
// `advance` below, and Discard is never clicked.
/** @type {CarrierAction[]} */
export const actions = [
  addUnit('vehicles', VEHICLE_LIST, '+, Vehicle, Next'),
  chooseUnit('vehicles'),
  addUnit('trailers', VEHICLE_LIST, '+, Trailer, Next'),
  chooseUnit('trailers'),
  addUnit('drivers', DRIVER_LIST, "the driver list's +"),
  // The owner the intake's only driver, who doesn't drive (omittedDriver): no driver is added, so
  // GEICO's quote would have none. TNI, 2026-10-27 (answer to PR question V1): a "needs you" item on
  // Drivers & Incidents, never clicked (no button), that holds Continue: the agent's.
  {
    id: 'noOtherDriver',
    steps: [DRIVERS],
    label: 'Drivers',
    when: noOtherDriver,
    missing: () =>
      'The intake has no driver besides the owner, who doesn\'t drive (the intake: "owner drives" No, or their driver row marked Excluded), so GEICO\'s quote leaves the owner out and the fill adds no driver. Which driver GEICO\'s quote lists is yours: add it, or answer "Is the owner a driver on the policy?" yourself on Business & Owner Info.',
  },

  // Quote & Coverages (TNI, FL live run 4, 2026-10-21). Motor Truck Cargo is a card under
  // "Optional 12 Mo. GEICO Commercial Policy Add-Ons", collapsed until its chevron is opened; its
  // questions show one at a time after each answer (W43-16). Opened when the intake asks for cargo,
  // clicked once (`loads: true` never double-toggles a slow card) and verified by `.expanded`.
  {
    id: 'openCargo',
    steps: [COVERAGES],
    token: 'editIcon',
    within: CARGO_CARD,
    label: 'Motor Truck Cargo',
    when: (r) => r.coverage?.cargo === true,
    unlessSelector: `${CARGO_CARD}.expanded`,
    loads: true,
    quietMs: 250,
    verify: { appears: `${CARGO_CARD}.expanded` },
  },
  // Trailer Interchange and Motor Truck General Liability, the same way, when the intake asks for
  // them (TNI, 2026-10-28: on an FL run the fill set the coverages, clicked Recalculate, View More
  // Payment Plans and Print Quote Proposal, and never opened either; the agent opened both by their
  // chevrons and answered them). Their questions are answered as they show, and Recalculate and
  // what follows it wait for them (sectionsOpened, sectionLimits). A card the page doesn't show
  // (GEICO not offering it) is said, and Recalculate is the agent's.
  {
    id: 'openInterchange',
    steps: [COVERAGES],
    token: 'editIcon',
    within: INTERCHANGE_CARD,
    label: 'Trailer Interchange',
    when: interchangeRequested,
    unlessSelector: INTERCHANGE_CARD.replace(/^li/, 'li.expanded'),
    loads: true,
    quietMs: 250,
    verify: { appears: INTERCHANGE_CARD.replace(/^li/, 'li.expanded') },
    missing:
      'The intake asks for trailer interchange, and this page shows no Trailer Interchange card to open: add it or leave it yourself; Recalculate is yours.',
  },
  {
    id: 'openGl',
    steps: [COVERAGES],
    token: 'editIcon',
    within: GL_CARD,
    label: 'Motor Truck General Liability',
    when: glRequested,
    unlessSelector: `${GL_CARD}.expanded`,
    loads: true,
    quietMs: 250,
    verify: { appears: `${GL_CARD}.expanded` },
    missing:
      'The intake asks for general liability, and this page shows no Motor Truck General Liability card to open: add it or leave it yourself; Recalculate is yours.',
  },
  // Then, once nothing on the step is left for the agent (`whenClear`): Recalculate while the rates
  // are out of date, once a quote (TNI, 2026-10-21, W43-31). After each Recalculate the fill clicked
  // at once, GEICO drew the coverages again with its own choices wherever one wasn't saved yet
  // (liability and UM back to $750,000, road service declined, cargo $5k), the fill's and the
  // agent's alike; after each the agent clicked, it kept what the page showed (FL live run 6,
  // 2026-10-21). The fill's click was a script's: its request lacked the button's own part (171
  // entries, the agent's 172) and was rated 13 to 19 s later with GEICO's liability, UM, road
  // service and cargo, the agent's in about 2 s with every answer kept (2026-10-22, W43-44). It is
  // pressed from the page's own world now (`pressInPage`). It waits for a page quiet for 2 s
  // (`quietMs`), with none of GEICO's own requests finishing for 2 s either (its request every 2.0 s
  // left out: pagekit isBeat, 2026-10-23). It waits for the
  // premium up to a minute (GEICO's loader shows only 3 s in), and after GEICO's redraw every
  // answer is checked (`keepAnswers`): one of the fill's that GEICO changed is put back once, the
  // agent's is left, and each is a red item; it is never clicked again (`once`), so the agent
  // recalculates after that. With the premium current, each once (W43-18): View More Payment Plans
  // for TNI's 11 Payments (picked by its rule, or the plan with the most payments offered: W43-32),
  // and Print Quote Proposal once a plan is picked. Next stays the agent's: it leads to MVR & CLUE,
  // whose reports cost the agency.
  // Print Quote Proposal is clicked by the kit (`kitClick`), not pressed from the page's world: it
  // opens the proposal in a new tab, which a kit's click opened in 1 to 4 s on all 11 runs before
  // the page's-world press (2026-10-21 and 22), and that press on none of 4 (2026-10-23: one left 12
  // minutes, the agent's click opened it at once). Why is not known.
  // NTL picked for Liability Coverage: GEICO asks whether the customer is under permanent lease and
  // puts Liability Coverage back until it is answered (the maintainer, 2026-10-26, live run: Yes).
  // Clicked first thing the next round; due again whenever it shows again.
  {
    id: 'ntlLease',
    tni: 'general.ntl',
    steps: [COVERAGES],
    text: '^yes,?\\s*under permanent lease$',
    immediate: true,
    verify: 'gone',
    label: 'Yes, under permanent lease (NTL)',
    when: (r) => r.coverage?.ntl === true,
  },
  // Rated only once GEICO draws the pay plans too (`ratedBy`): on 2026-10-26 (NTL, TX) the fill's
  // Recalculate left a total on the page with no coverage premiums and no pay plans, until the
  // agent's own Recalculate; the fill took it as rated and stopped without a word.
  {
    id: 'recalculate',
    steps: [COVERAGES],
    text: '^recalculate$',
    waitRequired: true,
    needsRecalculation: true,
    verify: 'premium',
    whenClear: true,
    quietMs: 2000,
    once: true,
    keepAnswers: true,
    ratedBy: '[id^="Id_GivePayPlanV2_"]',
    afterActions: sectionsOpened,
    after: sectionLimits,
  },
  {
    id: 'morePayPlans',
    steps: [COVERAGES],
    text: '^view more payment plans$',
    needsPremium: true,
    whenClear: true,
    loads: true,
    quietMs: 250,
    verify: {
      appears: 'gds-radio-button-group[id^="Id_GivePayPlanV2_"] gds-radio-button:not(.hide)',
    },
    label: 'View More Payment Plans',
    afterActions: sectionsOpened,
    after: sectionLimits,
  },
  {
    id: 'printProposal',
    steps: [COVERAGES],
    text: '^print quote proposal$',
    needsPremium: true,
    whenClear: true,
    afterActions: sectionsOpened,
    after: (r) => ['geico.qGivePayPlanV2', ...sectionLimits(r)],
    kitClick: true,
  },
];
