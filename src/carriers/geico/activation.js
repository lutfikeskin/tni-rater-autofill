// @ts-check

/** @import { ShownCondition } from '../../../types.js' */

export const STEPS = [
  'Business Class & USDOT',
  'Business & Owner Info',
  'Vehicles',
  'Drivers & Incidents',
  'Additional Business Info',
  'Quote & Coverages',
  'Final Quote Details',
  'MVR & CLUE',
  'Payment Information',
];
export const [BUSINESS_CLASS, BUSINESS_OWNER, VEHICLES, DRIVERS, MORE_BUSINESS, COVERAGES] = STEPS;

// The quote itself, never the agents' dashboard (sales.geico.com/dashboard).
export const QUOTE = /^https:\/\/sales\.geico\.com\/quote(?:[?#/]|$)/i;
// Filled: the quote, and the gateway's pages, where a quote starts with its ZIP in the Start New
// Quote window (drawn over any gateway page: FL live run, 2026-10-21, over Recent Policies and Quotes).
export const FILLED = /^https:\/\/(?:sales\.geico\.com\/quote|gateway2\.geico\.com)(?:[?#/]|$)/i;
export const GATEWAY = /^https:\/\/gateway2\.geico\.com(?:[?#/]|$)/i;
// The quote's own page, where the gateway's rules never apply.
export const GATEWAY_OFF = ['/quote'];
// The Search Products window's product boxes (Auto, Commercial Auto/Trucking, Motorcycle, Umbrella).
export const PRODUCT = 'input[name="lob-selection"]';
export const STOP_AT_QUOTE = 'TNI stops at Quote & Coverages: go back and print the proposal.';

// The forms of one step, by a question only that form asks.
// - The vehicle form's first question, on all four FL vehicle forms and the NE one (absent on the
//   trailer form): its id's render number is also the form's identity.
/** @type {ShownCondition} */
export const VEHICLE_FORM = { field: 'YesNoPreQuoteHaveFullVinActivity', unit: 'vehicles' };
// - The trailer form's type list ("Which of the following best describes the customer's trailer?",
//   NE); the vehicle form's reads "…vehicle?". On 2026-10 NE the truck's year went into it.
/** @type {ShownCondition} */
export const TRAILER_FORM = {
  field: 'GiveOtherVehicleType',
  label: '\\btrailer\\b',
  unit: 'trailers',
};
// - Add Driver's relationship question; the form GEICO adds for an owner who drives doesn't ask it.
/** @type {ShownCondition} */
export const ADD_DRIVER_FORM = { field: 'GiveDriverRelationshipToBusiness', unit: 'drivers' };
/** @type {ShownCondition} */
export const OWNER_DRIVER_FORM = { field: 'GiveDriverRelationshipToBusiness' };
// - The owner's identity again, with their Social Security number (FL capture 007, after Business
//   & Owner Info's Next, under the title of Vehicles).
/** @type {ShownCondition} */
export const OWNER_CHECK = { field: 'GiveSocialSecurityNumber' };

// The lists of the units on the quote (NE Vehicles2, Drivers & Incidents2): one row per unit, a
// vehicle's or trailer's with its VIN in its headline, a driver's with their name, and last the add
// row, whose "+" (an icon, data-testid addIcon) opens the chooser or Add Driver. The incidents' list
// below the drivers has an add row of its own: each "+" is found within its own list's add row.
export const VEHICLE_LIST = '#summaryPage-AddCommercialVehicle';
export const DRIVER_LIST = '#summaryPage-AddDriver';
// The chooser's buttons (NE Vehicles3): Next, which opens the form for the unit picked, and Cancel.
export const CHOOSER_BUTTONS = '[id^="Id_VehicleOrTrailerCollectAdaptiveActionSet_Container_"]';
