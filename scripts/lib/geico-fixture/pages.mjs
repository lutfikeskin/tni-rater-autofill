// GEICO's visibility rules (961.*.css and main.*.css as saved) that decide what the fill engine sees
// (isVisible: client rects and visibility), plus select2's 1-px box that keeps the native select seen.
// Shown states come from inline style="display: block", which GEICO's script writes and mock.js too.
export const FIXTURE_CSS = `
/* Fixture stylesheet: GEICO's visibility rules only (961.css, main.css as saved 2026-10-20). */
.hide{display:none!important}
.hidden{display:none}
[hidden]{display:none}
ul.expandable-form>li .expandable-form-content-container{display:none}
.modal,.loader-container{display:none;position:fixed;inset:0;z-index:1100;background:#fff}
.select2-hidden-accessible{border:0!important;clip:rect(0 0 0 0)!important;clip-path:inset(50%)!important;height:1px!important;overflow:hidden!important;padding:0!important;position:absolute!important;width:1px!important;white-space:nowrap!important}
#consolidated-summary-component .vertical-tabs-panels .panel{visibility:hidden}
#consolidated-summary-component .vertical-tabs-panels .panel.active{visibility:visible}
.sales-expandable-radio-price-offer .hide-expandable-radio-content{display:none!important}
/* Icon-font glyphs (add, edit, view icons) have no box without GEICO's font: give them one. */
.geico-icon,.expandable-form-control{display:inline-block;min-width:16px;min-height:16px}
body{font:14px/1.4 system-ui,sans-serif;margin:0 16px}
`.trim();

// Views: id, saved page (or how it is made), step. The order is GEICO's flow.
export const VIEWS = [
  ['business-class', 'GEICO Business Class & USDOT.html', 'Business Class & USDOT'],
  ['business-owner', 'FL 004, 005', 'Business & Owner Info'],
  // Capture 007 was titled "GEICO Vehicles" over a fresh render of the owner fields and the SSN.
  ['owner-verification', 'FL 007', 'Vehicles'],
  ['vehicle-form', 'GEICO Vehicles.html', 'Vehicles'],
  ['vehicle-list', 'GEICO Vehicles2.html', 'Vehicles'],
  ['vehicle-or-trailer', 'GEICO Vehicles3.html', 'Vehicles'],
  ['trailer-form', 'GEICO Vehicles4Trailer.html', 'Vehicles'],
  ['owner-driver', 'GEICO Drivers & Incidents.html', 'Drivers & Incidents'],
  ['driver-list', 'GEICO Drivers & Incidents2.html', 'Drivers & Incidents'],
  ['add-driver', 'GEICO Drivers & Incidents3AddDriver.html', 'Drivers & Incidents'],
  ['business-info', 'GEICO Additional Business Info.html', 'Additional Business Info'],
  ['quote', 'GEICO Quote & Coverages.html', 'Quote & Coverages'],
  ['final-quote-details', 'placeholder', 'Final Quote Details'],
  ['mvr-and-clue', 'placeholder', 'MVR & CLUE'],
  ['payment-information', 'placeholder', 'Payment Information'],
];
// Saved pages read only for the parts an answer draws (fragments) and for the privacy harvest.
export const VARIANTS = {
  abiInsured: 'GEICO Additional Business InfoAlt.html', // current insurer Yes: years with insurer, BI limits
  quoteStale: 'GEICO Quote & CoveragesFull.html', // after a coverage change: "Please Recalculate", longer lists
  quoteCargo: 'GEICO Quote & CoveragesCargoFull.html', // Motor Truck Cargo Yes, its follow-ups and limit
  quoteGl: 'GEICO Quote & CoverageswithGL.html', // Motor Truck General Liability Yes and its limit
};
export const ALSO_HARVEST = [
  'GEICO Quote & CoveragesCargo.html',
  'GEICO Quote & CoveragesFilled.html',
  'GEICO Quote & CoveragesAfterRunAgain.html',
  'GEICO Gateway.html',
];
// The FL Quote & Coverages saved on 2026-10-28 (layouts/geico/, beside NE-no-dot/) with Trailer
// Interchange and Motor Truck General Liability opened and answered by the agent: read for the
// Trailer Interchange card alone, which the NE quote doesn't offer. Its answers are put back to GEICO's
// first state (need it No, the rest unanswered and hidden, the limit list not drawn: frag-ti-limit),
// and it goes after Non-Owned Trailer Physical Damage's card, whose id stem it shares, as on the FL page.
export const INTERCHANGE_SAVE = 'GEICO Quote & CoveragesTrailerandGL.html';
export const INTERCHANGE_STEMS = [
  'GiveTrailerInterchangeEligibleRequireCoverageYesNo',
  'GiveTrailerInterchangeAgreementYesNo',
  'GiveTrailerInterchangeAgreementProvideOnRequestYesNo',
  'GiveTrailerInterchangeNumberOfTrailers',
  'GiveTrailerInterchangeCommonTrailerType',
];
