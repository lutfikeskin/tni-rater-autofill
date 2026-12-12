// @ts-check
import { ntlHoldOr as holdOr } from '../../normalize.js';
import { zip5, zipNote } from '../../shared/address.js';
import { GATEWAY_OFF, PRODUCT } from './activation.js';
import { noDotOnQuote, dotNumberNote } from './business.js';

/** @import { CarrierRule } from '../../../types.js' */

/** @type {CarrierRule[]} */
export const gatewayRules = [
  // --- The gateway (gateway2.geico.com) --------------------------------------------------------
  // The quote starts with the ZIP in the Start New Quote window, over any gateway page (and the
  // USDOT check beside it on the dashboard); the gateway's own controls (search, coverage boxes,
  // alerts) are never answered. Never on the quote, whose own ZIP is GiveInitialZipCode.
  // A ZIP GEICO carried over from the last quote is replaced with the intake's (`replace`; TNI,
  // 2026-10-21, W43-28: 4 of 5 quotes opened with another ZIP, kept and flagged, and the agent
  // typed it); one the agent typed or marked done is theirs (the fill's skip), never replaced.
  {
    concept: 'business.address',
    notPages: GATEWAY_OFF,
    selector: '#start-quote-zip',
    name: 'Start quote: ZIP (the garaging ZIP)',
    path: 'garaging.zip',
    source: 'derived',
    value: zip5,
    note: zipNote,
    replace: true,
  },
  {
    concept: 'business.usdot',
    notPages: GATEWAY_OFF,
    selector: '#dashboard-usdot',
    name: 'Start quote: USDOT number',
    path: 'applicant.dot',
    ignore: noDotOnQuote,
    note: holdOr(dotNumberNote),
  },
  // The Search Products window (TNI, FL live run 3, 2026-10-21: "after Search Products you should
  // select commercial auto"): Commercial Auto/Trucking ticked, and no other product; its own USDOT
  // box takes the intake's number.
  {
    concept: 'quote.product',
    notPages: GATEWAY_OFF,
    selector: `${PRODUCT}#commercial, ${PRODUCT}[value="commercial"]`,
    name: 'Start quote: Commercial Auto/Trucking (TNI: ticked)',
    q: 'gatewayCommercial',
    tni: 'geico.product',
    kind: 'bool',
    source: 'standard',
    value: () => true,
  },
  {
    concept: 'business.usdot',
    notPages: GATEWAY_OFF,
    selector: '#start-quote-usdot',
    name: 'Start quote: USDOT number (Search Products)',
    path: 'applicant.dot',
    ignore: noDotOnQuote,
    note: holdOr(dotNumberNote),
  },
  // The gateway's own controls are never answered: the header search, the other products, the
  // alerts settings. One rule each, as a selector rule answers its first match only (the header
  // search took the one that named the products too, and they were left unfamiliar). The product
  // boxes Commercial Auto's rule didn't take, however many the window draws (`every`; FL live run
  // 5, 2026-10-21, W43-25: one more than the saved window's four was listed as unfamiliar).
  .../** @type {[string, string, boolean?][]} */ ([
    ['input[name="header-search-type"]', 'Gateway: policy or quote search'],
    ['#search-input-id', 'Gateway: search box'],
    [PRODUCT, 'Gateway: another product (never ticked)', true],
    ['[id^="alerts-pref"]', 'Gateway: alerts settings'],
  ]).map(
    /** @returns {CarrierRule} */ ([selector, name, every = false]) => ({
      concept: selector === PRODUCT ? 'quote.product' : 'quote.navigation',
      notPages: GATEWAY_OFF,
      selector,
      name,
      q: 'gatewayDashboard',
      ignore: true,
      every,
    }),
  ),
];
