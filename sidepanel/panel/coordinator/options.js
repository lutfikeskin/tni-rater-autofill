// Capture the fill's scope and resolve options for that exact quote.
import { fillAddress, fillAddressKey } from '../../../src/shared/fill-address.js';
import { advanceFor } from '../../../src/units.js';
import { knownStep } from '../../../src/usage.js';
import * as usage from '../../usage-log.js';
import { switchOn } from '../core/controls.js';
import { state } from '../core/state.js';
import { viewOf } from './views.js';
import { pageOf } from '../usage/watch.js';
import { pendingAi } from '../assistant/pending.js';
import { editScope, stepScope, tabStep, unitNameFor } from '../scope.js';
import { fillDefaultsHash } from '../agent-defaults/store.js';
import { tabMaps } from './sessions.js';
/** @import { CarrierConfig, FillOptions } from '../../../types.js' */

// ---------------------------------------------------------------------------------------------
// Automatic follow-up fills: once the agent has filled a page, questions that appear later
// (revealed by an answer, or in a panel that opens) are filled with the intake/standard answers.
// Fields that already have a value, or that the agent changed, are left alone.

// Automatic fills only run on the carrier's quote pages (never e.g. its quote-search page).
const onQuotePage = () => !!state.tab?.carrier && (!state.tab.carrier.autoFillUrl || state.tab.carrier.autoFillUrl.test(state.tab.url ?? ''));

// `active`: the vehicle, driver and trailer the fill's plan is for (fillContext), which the agent's
// picker may have left since. `unitsListed`: the unit list on screen holds every intake unit
// (pickUnitToAdd), so its Looks Good may be clicked (advanceFor). `fill`: the fill's own tab, its
// address and intake (fillContext): what the options say is that tab's, from its maps (tabMaps), never
// the tab in front, which may have changed while the fill was prepared (audit 2026-11-07, FLOW-08).
/** @type {(carrier: CarrierConfig, extra?: FillOptions, autoAdvance?: boolean, active?: object, unitsListed?: boolean, fill?: { tabId?: number, tabUrl?: string, intake?: any }) => FillOptions} */
const fillOptions = (carrier, extra = {}, autoAdvance = switchOn('autoAdvance', 'auto-advance'), active = state.active, unitsListed = false,
  fill = { tabId: state.tab?.id, tabUrl: state.tab?.url, intake: state.intake }) => fillOptionsFor(carrier, extra, autoAdvance, active, unitsListed, fill, tabMaps(fill.tabId), pageOf(fill.tabUrl));
/** @type {(carrier: CarrierConfig, extra: FillOptions, autoAdvance: boolean, active: object, unitsListed: boolean, fill: { tabId?: number, tabUrl?: string, intake?: any }, maps: any, page: string) => FillOptions} */
const fillOptionsFor = (carrier, extra, autoAdvance, active, unitsListed, fill, maps, page) => ({
  expectAddress: fillAddressKey(fill.tabUrl),
  replaceChoices: !!carrier.replaceChoices,
  // Where the page takes an answer back (GEICO's Quote & Coverages: keepTakenBack), the field keys
  // this tab's fills answered, so a later fill keeps what the page shows there now. Keys only. The
  // agent's Fill this page passes none (fillPage): it gives the answer again.
  takenBack: carrier.keepTakenBack?.length ? { steps: carrier.keepTakenBack, keys: Object.fromEntries([...Object.keys(givenEarlier(fill.tabId)), ...(maps.filled?.keys() ?? [])].map((key) => [key, true])) } : null,
  // The field keys this tab's fills answered: one the page has reset since is given again only on a
  // quiet page (W43-21). Keys only.
  filledBefore: [...(maps.filled?.keys() ?? [])],
  // Carriers whose pages never wait on a server per answer are filled a round at a time.
  batch: !!carrier.batch,
  // Steps of a one-address application already continued from (a step the agent goes back to
  // isn't continued again). Each entry is scoped by its own step, not the one the panel last heard
  // the tab was on: GEICO's Vehicles is continued per vehicle, its other steps once a quote, and
  // each of its steps per form and button (advance `byForm`: "Vehicles@next@<form>").
  doneSteps: [...(maps.doneSteps ?? [])].map((s) => [s, s.slice(s.indexOf('|', String(page).length + 1) + 1)])
    .filter(([s, raw]) => s === stepScope(page, carrier, active, carrier.layoutSteps ? knownStep(carrier, raw.split('@')[0]) : undefined) + raw).map(([, raw]) => raw),
  // Click the page's Continue when nothing is left for the agent (setting below), but never
  // while the agent hasn't approved the AI's selections on this page.
  // The fill's own tab's picks, of its quote: the address now when it is in front, else the one the fill was asked on.
  advance: autoAdvance && carrier.advance && !pendingAi(fill.tabId, page, fill.tabId === state.tab?.id ? state.tab?.url : fill.tabUrl).length ? advanceFor(carrier, unitsListed) : null,
  // "Check answers before Continue": Continue only for the page as the agent approved it (Looks
  // right passes its receipt as `confirmed`). Kept on this computer, not in the usage log.
  hold: switchOn('checkBeforeContinue', 'check-continue'),
  confirmed: null,
  // Add NTL done on this intake's quote survives a panel reload (its removal hold depends on it).
  doneActions: [...(maps.doneActions ?? []), ...(fill.intake?.ntlAdded ? ['addNtl'] : [])],
  visitedPages: [...(maps.visitedPages ?? [])],
  // The carrier's own stop (see showStopPage): the page kit refuses to fill or click there too.
  stopPages: Object.keys(carrier.stopPages ?? {}),
  // Steps that are the agent's (GEICO's MVR & CLUE, Payment Information), by name: the kit reads
  // the step on the page at the start and every round, as the panel's word on it can lag.
  stopSteps: Object.keys(carrier.stopSteps ?? {}),
  // Where the carrier quotes its premium (src/premium.js): the kit reads it there while current
  // (before leaving the page or as the fill ends), so the panel logs quote_premium without racing
  // navigation (#584, #585).
  premiumPages: carrier.premiumPages ?? [],
  // Which vehicle, driver and trailer the plan is for, how many the intake lists, and the forms
  // earlier fills on this tab answered for them (unitForms): a form that may be another unit's is
  // left for the agent (pagekit unitHeld). Element names and numbers only.
  units: {
    active: Object.fromEntries(['vehicles', 'drivers', 'trailers'].map((list) => [list, active?.[list] ?? 0])),
    count: Object.fromEntries(['vehicles', 'drivers', 'trailers'].map((list) => [list, fill.intake?.record?.[list]?.length ?? 0])),
    bound: Object.fromEntries(['vehicles', 'drivers', 'trailers'].map((list) => [list, { ...maps.unitForms?.[list] }])),
  },
  // A form that names its driver (carrier.unitNames: Progressive's "Questions about <name>") is
  // filled only for the driver the plan is for (W43-37).
  formUnit: unitNameFor(carrier, extra.expectPage ?? page, active, fill.intake?.record),
  // What this tab's fills gave, by field key, with the unit each was for: a field still showing
  // another unit's answer gets this unit's (W43-38), and one showing otherwise now is kept (pagekit
  // `changedSince`). Those given before the panel opened too (givenEarlier), from the tab's kept reports.
  givenBefore: { ...givenEarlier(fill.tabId), ...Object.fromEntries([...(maps.filled ?? [])].map(([key, x]) => [key, { path: x.path ?? null, shown: x.shown ?? null }])) },
  // A page that shows a few units' rows at a time (Progressive's Rates): the kit pages through them.
  pager: carrier.unitPager ?? null,
  // Never change what the agent changed on this page, whether the fill is manual or automatic.
  skip: [...(maps.agentKeys?.get(editScope(page)) ?? [])],
  // A developer recording runs on this tab: the kit says what it waits for and does (its `trace`,
  // docs/developer-recording.md). A fill is only ever on the tab in front.
  ...(state.recording && !state.recording.stopping && state.recording.tabId === fill.tabId ? { trace: true } : {}),
  // In MAIN world, clicking a target="_blank" download/proposal link after an async fill has no
  // user gesture and Chrome's popup blocker swallows it. Ask the kit to hand back the same-origin
  // URL so the panel opens it via chrome.tabs.create.
  ...(carrier.world === 'MAIN' && !!globalThis.chrome?.tabs?.create ? { openDownloadInPanel: true } : {}),
  ...extra,
});

// What the tab's fills gave before the panel opened (state.givenEarlier), for this intake only.
function givenEarlier(tabId) {
  const kept = state.givenEarlier?.get(tabId);
  return kept && kept.scope === usage.currentSession()?.intakeId ? Object.fromEntries(kept.given) : {};
}

// What a fill is about, taken before it waits on anything (audit 2026-10-08, finding 5): its own
// id (`run`, shared by its events), the tab, carrier and page it fills, the intake and revision it
// fills from, the view and edit scope for its tab, and the panel's switches. The intake may be
// replaced or corrected while the carrier works; the results then belong to this context, not to
// the panel's current state (staleFill), and its bookkeeping goes to this tab (rememberFill).
// `ids`: the quote (usage session) and intake the fill began in, which its events keep when they're
// logged after another intake was loaded. `settings.overwrite` is the overwrite the fill used
// (never for an automatic fill), not the checkbox. `asked`: the agent's own Fill this page (not an
// automatic fill, nor Looks right, which continues the page as approved).
/** @param {{ tabId: number, carrier: CarrierConfig, page: string, tabUrl: string, auto?: boolean | string, overwrite?: boolean, asked?: boolean }} options */
function fillContext({ tabId, carrier, page, tabUrl, auto = false, overwrite = false, asked = false }) {
  const session = usage.currentSession();
  return {
    run: crypto.randomUUID(), tabId, carrier, page, tabUrl, auto, overwrite, asked,
    // The quote tab filled while the agent is on another one (refreshTab's `background`).
    background: !!state.tab?.background && state.tab.id === tabId,
    intake: state.intake, revision: state.intakeRevision, ids: { session: session?.id ?? null, intakeId: session?.intakeId ?? null },
    view: viewOf(tabId, page, carrier), scope: editScope(page, carrier, tabStep(carrier, tabId)), active: { ...state.active },
    settings: { autoAdvance: switchOn('autoAdvance', 'auto-advance'), autoFollowUps: switchOn('autoFollowUps', 'auto-followups'), autoPages: switchOn('autoPages', 'auto-pages'), overwrite: !!overwrite },
    // agent defaults: the fingerprint of the agent's own defaults this fill runs with (none: TNI's).
    defaultsHash: fillDefaultsHash(),
  };
}

// Whether the fill's tab shows another page than the one it was asked for, as Chrome has the tab's
// address now (the panel's own word on it can lag a message). Unknown counts as not moved: the kit
// checks again as it starts.
async function pageMoved(ctx) {
  let url;
  try { ({ url } = await chrome.tabs.get(ctx.tabId)); } catch { return false; }
  const now = pageOf(url);
  return now != null && (now !== ctx.page || fillAddress(url) !== fillAddress(ctx.tabUrl));
}

export { onQuotePage, fillOptions, fillContext, pageMoved };
