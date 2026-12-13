// @ts-check
import { withIndex, clientValues } from './values.js';
/** @import { ActionStep, ActiveUnits, CarrierAction, CarrierConfig, ClientRecord, ClientValue } from '../../types.js' */

/** @typedef {Omit<CarrierAction, 'scope'> & { scope?: ClientValue<ActionStep['scope']> }} ActionRule */

// A helper's `verify: { closed: id }`: the coverage section the carrier declares in `sections`, with
// how its row is read (`words`, `anyLimit`), for the kit, which knows no carrier's sections.
const closedVerify = (carrier, verify, id) => {
  if (!verify || typeof verify !== 'object' || !('closed' in verify)) return verify;
  const section = carrier?.sections?.[verify.closed];
  if (!section)
    throw new Error(
      `${carrier?.id ?? 'carrier'} action ${id}: verify closes "${verify.closed}", which its sections don't declare`,
    );
  return { closed: verify.closed, words: section.words ?? null, anyLimit: !!section.anyLimit };
};

/**
 * @param {string} id
 * @param {string | null} scope
 * @param {ActiveUnits} active
 * @returns {string}
 */
function actionKey(id, scope, active) {
  if (scope === 'driver') return `${id}:${active.drivers ?? 0}`;
  if (scope === 'trailer') return `${id}:${active.trailers ?? 0}`;
  if (scope === 'vehicle') return `${id}:${active.vehicles ?? 0}`;
  return id;
}

// A dependency may name its own scope. Otherwise driver and trailer actions
// inherit scope only for bare names. Vehicle actions also scope qualified names.
/**
 * @param {string} id
 * @param {string | null} scope
 * @param {ActiveUnits} active
 * @returns {string}
 */
function unlessKey(id, scope, active) {
  const suffix = /:(driver|trailer|vehicle)$/.exec(id);
  if (suffix) return actionKey(id.slice(0, suffix.index), suffix[1], active);
  if (scope !== 'vehicle' && /:/.test(id)) return id;
  return actionKey(id, scope, active);
}

// Buttons to click (carrier.actions), resolved for this client. The page script clicks each at
// most once per quote, on its page, once its `after` fields have values.
/**
 * @param {(Omit<CarrierConfig, 'actions'> & { actions?: ActionRule[] }) | null} carrier
 * @param {ClientRecord} record
 * @param {ActiveUnits} active
 * @returns {ActionStep[]}
 */
export function actionSteps(carrier, record, active) {
  const resolve = clientValues(record, active);
  /** @param {string[]} [items] @returns {string[]} */
  const paths = (items) => (items ?? []).map((path) => withIndex(path, active));
  return (carrier?.actions ?? [])
    .filter((a) => !a.when || a.when(record, active))
    .map(/** @returns {ActionStep} */ (a, i) => {
      const scope = resolve(a.scope) ?? null;
      return {
        id: `action:${a.id}:${i}`,
        kind: 'action',
        // Vehicle helpers must be tracked per active vehicle so one VIN lookup cannot satisfy a
        // later vehicle. Other workflow actions remain quote-scoped and keep their stable names.
        action: actionKey(a.id, scope, active),
        baseAction: a.id,
        path: `action.${a.id}`,
        name: `Click ${a.id}`,
        pages: [].concat(a.page ?? []),
        // The carrier's steps it is clicked on, on a one-address application whose step is read from
        // the page (GEICO's progress bar): never on another step, whose button may read the same.
        steps: a.steps ? [].concat(a.steps) : null,
        text: resolve(a.text) ?? null,
        token: a.token ?? null,
        near: a.near ?? null,
        // `within`: only a button inside this container (GEICO's add icon of one list); `moveOn`
        // with it: a Next there that opens a form, no step's move (GEICO's chooser), which pagekit
        // checks against NEVER_ADVANCE instead of NEVER_CLICK. `loads`: its click draws a new view,
        // waited for as a step's load.
        within: a.within ?? null,
        moveOn: !!(a.moveOn && a.within),
        loads: !!a.loads,
        unique: !!a.unique,
        // A helper the agent must otherwise do by hand: what the panel says when it can't be clicked.
        label: a.label ?? null,
        missing: resolve(a.missing) ?? null,
        // Its reminder can be marked done by the agent (carrier `markable`: Progressive's ntlRates).
        markable: !!a.markable,
        // `heldBy`: helpers (by id) whose open "needs you" item holds this one; `resolvedBy`: the
        // button whose return on the page settles that item (the Add NTL link, NTL removed).
        heldBy: resolve(a.heldBy) ?? [],
        resolvedBy: a.resolvedBy ?? null,
        // `settledByPages`: pages whose visit settles that item too (none uses it since Progressive's
        // General Liability became automatic, 2026-10-20).
        settledByPages: resolve(a.settledByPages) ?? [],
        opener: a.opener ?? null,
        nudge: a.nudge ?? null,
        immediate: !!a.immediate,
        // Clicked in whichever frame of the page shows it, not only the top one (Progressive's
        // business type popup, which Arizona draws in a frame of its own).
        inFrame: !!a.inFrame,
        // A helper that answers many questions at once: not clicked while an answer the agent gave
        // is on the page (it would reset it).
        skipIfProtected: !!a.skipIfProtected,
        after: paths(resolve(a.after)),
        afterAny: paths(resolve(a.afterAny)),
        unless: paths(resolve(a.unless)),
        unlessSelector: resolve(a.unlessSelector) ?? null,
        // Clicked, but what it adds isn't in until one of these is done (a trailer entered): until
        // then the page says `unfinished` (Continue waits).
        doneWhen: resolve(a.doneWhen) ?? [],
        // Waits while a required question on the page is empty (the carrier would refuse the click).
        waitRequired: !!a.waitRequired,
        // Waits until the fill has left nothing on the page for the agent (GEICO's Recalculate, View
        // More Payment Plans and Print Quote Proposal: TNI, 2026-10-21).
        whenClear: !!a.whenClear,
        // How long the page is quiet before the click (GEICO's Recalculate: W43-31).
        quietMs: resolve(a.quietMs) ?? null,
        // Clicked once a quote, never due again after a later answer (GEICO's Recalculate: W43-31).
        once: !!a.once,
        // The answers on the page are read as it is clicked and checked once its result shows: one
        // the fill gave that changed is given back once, and every change is the agent's (W43-31).
        keepAnswers: !!a.keepAnswers,
        // Button text pattern clicked during `keepAnswers` verification when recalculation collapses
        // editable controls back to read-only cards (GEICO PA's Edit on Quote Summary).
        reopen: resolve(a.reopen) ?? null,
        // Clicked by the kit itself where the carrier's buttons are pressed from the page's own world
        // (`pressInPage`): GEICO's Print Quote Proposal opened nothing pressed from there (2026-10-23).
        kitClick: !!a.kitClick,
        // Clicked on its page even while the page shows no field (a page of tiles, where the pick is
        // all there is): any other helper on a page the plan has questions for waits for them (W44-03).
        onBlankPage: !!a.onBlankPage,
        unfinished: resolve(a.unfinished) ?? null,
        unlessActions: (resolve(a.unlessActions) ?? []).map((id) => unlessKey(id, scope, active)),
        afterActions: resolve(a.afterActions) ?? [],
        afterPages: resolve(a.afterPages) ?? [],
        afterValue: resolve(a.afterValue) ?? null,
        needsPremium: !!resolve(a.needsPremium),
        needsRecalculation: !!resolve(a.needsRecalculation),
        // `{ closed }`: the section the carrier's `sections` declares, with how its row is read.
        verify: closedVerify(carrier, resolve(a.verify) ?? null, a.id),
        // With `verify: 'premium'`: rated only once this selector is drawn too (GEICO's pay plans).
        ratedBy: resolve(a.ratedBy) ?? null,
        // `shownBy`: the questions that show the helper's result (`all` of them, or `any`; with
        // `answered`, each with an answer). Shown already for the unit's own value: done, unclicked.
        shownBy: a.shownBy
          ? { all: paths(a.shownBy.all), any: paths(a.shownBy.any), answered: !!a.shownBy.answered }
          : null,
        scope,
        scopeIndex: resolve(a.scopeIndex),
        value: null,
      };
    })
    .filter((s) => s.text || s.token || s.missing);
}
