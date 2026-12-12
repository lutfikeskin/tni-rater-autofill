// @ts-check
import { interchangeRequested } from '../../util.js';
import { ntlUndecided } from '../../normalize.js';

// Rates as TNI agents work it (cargo and GL added, bill plan, back, Recalculate, Print). With NTL
// the whole page is the agent's, Recalculate and Print too, until the
// NTL section has been seen on a live quote (an earlier bill plan visit must not let them run
// while its new questions are open).
// An NTL mention in the claims box the agent hasn't answered yet (Yes or No) is not a No: Rates
// waits for it like for NTL itself.
// Luna's NTL flag for a line the words don't catch ("bobtale", "N.T.L.") counts too (claims.aiNtl):
// `ntlUndecided` in normalize.js, which holds the USDOT and filings questions too.
export const notNtl = (r) => r.coverage.ntl !== true && !ntlUndecided(r);
// An NTL quote asking for neither cargo nor general liability: the fill does Rates as on any quote
// (the maintainer, 2026-10-26, live run: NTL, then Done with this coverage, Recalculate, the bill
// plan, Print, Email, Fax, as on a quote without NTL). With cargo or GL too (a check on the
// intake: an NTL client's motor carrier usually covers the cargo), Rates after NTL is the agent's.
export const ntlOnly = (r) =>
  r.coverage.ntl === true && r.coverage.cargo !== true && r.coverage?.gl !== true;
export const ratesOurs = (r) => notNtl(r) || ntlOnly(r);
// Trailer interchange the intake asks for is added on an NTL quote too (TNI, 2026-10-28: a customer
// can add it to an NTL quote): on NTL alone after NTL's Done, before Rates; with cargo or GL too it
// is the agent's, with the rest of Rates (ntlRates says so).
export const interchangeOurs = (r) => interchangeRequested(r) && ratesOurs(r);
export const ntlInterchange = (r) => (interchangeRequested(r) ? ', trailer interchange' : '');
// What the rates helpers wait for: cargo, GL and trailer interchange closed, or on an NTL quote its Done; the liability
// limit resolved, or on an NTL quote its NTL limit (Bodily Injury stays Not selected there).
export const ratesAfterActions = (r) =>
  r.coverage.ntl === true
    ? ['doneNtl', ...(interchangeOurs(r) ? ['doneInterchange'] : [])]
    : [
        ...(r.coverage.cargo ? ['doneCargo'] : []),
        ...(r.coverage?.gl === true ? ['doneGl'] : []),
        ...(interchangeRequested(r) ? ['doneInterchange'] : []),
      ];
export const ratesAfter = (r) =>
  r.coverage.ntl === true ? [NTL_LIMIT] : ['coverage.autoLiabLimit'];
export const ratesAfterAny = (r) =>
  r.coverage.ntl === true
    ? [NTL_LIMIT]
    : ['coverage.autoLiabLimit', 'progressive.q2150', 'progressive.q216F'];
export const NTL_LIMIT = 'progressive.q1DF2';
// Trailer interchange's limit: in its section (21DD) and in its row once Done (21B8), one data-model name.
export const INTERCHANGE_LIMIT = 'progressive.q21DD';
// Non-Owned Trailer Physical Damage's own number of non-owned trailers (its section added alone).
export const NON_OWNED_COUNT = 'progressive.qNP21EB';

export const PRINT_EMAIL_FAX = '^print(,? ?[/,]? ?e-?mail)?(,? ?[/,]? ?(and |or )?fax)?$';
// The link under the liability coverage that opens the Non-Trucking Liability section.
export const ADD_NTL = '^add non-?trucking liability( instead)?\\??$';
// Later Rates helpers wait while an NTL added on this quote is still there after the agent set it
// back to No (until the page offers Add NTL again).
export const NTL_HOLD = ['ntlStillAdded'];
// The open Motor Truck Cargo section, by its fields' data-model names (fieldref): its questions,
// and a commodity row (its category or commodity list, filled or blank). Neither is on the page
// while the section is closed (saved Rates pages, 2026-10).
export const CARGO_SECTION = '[fieldref^="MotorTruckingCargoInput."]';
export const COMMODITY_ROW =
  '[fieldref="MTCargoCommodityCategories.MTCargolistOfCommodityCategories"], [fieldref="MTCargoCommodityCategories.MTCargoListOfCommodities"]';
export const GL_SECTION = '[fieldref^="GeneralLiabilityInput."]';
