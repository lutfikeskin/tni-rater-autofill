// @ts-check
import { adapter, currentPage, pageAt, setComponentPrefix, watchRequests } from './adapter.js';
import {
  fieldKey,
  hasValue,
  setHiddenOk,
  stepKey,
  stepIs,
  stopStepOn,
  addStopSteps,
} from './dom.js';
import { clear } from './marks.js';
import { setKnownUnitMarkers } from './units.js';
import { BUTTON_HALT, STOP_STEP_HALT } from './guard.js';
import { agreesWith, WAIT_MS } from './apply.js';
/** @import { FillReport, FillOptions, PlanStep } from '../../types.js' */

/**
 * One fill's run state: what its rounds, waits and helpers change and read again later. `fill`
 * creates it once (`state`, never reassigned) and sets each field where it was declared before;
 * the comments there say what each one is. Values derived once from the options, and the helper
 * functions, stay plain consts.
 * @typedef {object} RunState
 * @property {Set<string>} skipKeys the agent's edits that apply everywhere
 * @property {Set<string>} scopedKeys the agent's edits that apply where the kit is now
 * @property {Set<string>} clicked helper actions pressed
 * @property {Set<string>} openersTried
 * @property {Set<string>} nudged
 * @property {Map<string, number>} retries
 * @property {Set<string>} refill steps to answer again
 * @property {Set<string>} exhausted
 * @property {Map<string, any>} unoffered
 * @property {Map<string, any>} substituted
 * @property {Set<string>} keepWait
 * @property {Set<string>} keepSettled
 * @property {Map<string, any>} unitHeld
 * @property {Map<string, string>} heldFor a held step's id → the step it waits for
 * @property {Map<string, number>} waitingSince
 * @property {Set<string>} waitOver
 * @property {boolean} waitShown
 * @property {boolean} lastLook
 * @property {boolean} quietDue
 * @property {any} quietSig
 * @property {number} ajaxCount
 * @property {Set<string>} visited pages this run has been on
 * @property {Map<string, { status: string, note?: string | null }>} handled step id → its outcome
 * @property {FillReport} report what the fill returns
 * @property {string | null} topPage
 * @property {any} pendingAction the helper action pressed and not yet verified
 * @property {any} loadDue
 * @property {any} quiet
 * @property {boolean} progressed did the last round fill or click anything, or wait for what an answer draws?
 * @property {any[]} roundControls
 * @property {any} lastAnswered
 * @property {number} judgedTo
 * @property {number} provisionalLeft
 * @property {Set<string>} filledKeys
 * @property {boolean} resetWaited
 * @property {string} stoppedAt
 * @property {boolean} unreadStep
 * @property {boolean} premiumRejected
 * @property {boolean} agentPressed
 * @property {Set<string> | null} agentPressTargets
 * @property {boolean} haltedByButton
 */

/** @typedef {ReturnType<typeof prepareRun>} FillRun */

/**
 * @param {PlanStep[]} givenPlan
 * @param {FillOptions} options
 */
export function prepareRun(
  givenPlan,
  {
    skip,
    skipBy,
    doneActions,
    visitedPages,
    expectPage,
    keepMarks,
    stopSteps,
    stopPages,
    filledBefore,
  },
) {
  /** @type {RunState} */
  const state = /** @type {any} */ ({});
  // The agent's edits: `skipKeys` apply everywhere (`skip`, and those this fill protected itself),
  // `scopedKeys` are those of `skipBy` that apply where the kit is now, read again every round
  // (skipWhere).
  state.skipKeys = new Set(skip);
  state.scopedKeys = new Set();
  const skipped = (key) => state.skipKeys.has(key) || state.scopedKeys.has(key);
  // An agent edit protects its field. A plain name saved by an older build (field-key v2)
  // protects every row key made from it (name#<row>): it could have been any row's edit.
  const skippedKey = (key) => skipped(key) || skipped(globalThis.__raterFieldKey.rowKeyBase?.(key));
  // A field the agent edited, by its key, or by the question id an older build kept it under
  // (version 3) in a quote begun before this one: left alone rather than overwritten.
  const skippedField = (c) =>
    skippedKey(fieldKey(c)) || skipped(globalThis.__raterFieldKey.legacyKey?.(c.el, { q: c.q }));
  // Such a question id can't be tied to its question for certain: saved before a renumbering,
  // it now belongs to another question, and the corrected one has a new number. While one is
  // kept, no answer already on a Duck Creek field is replaced, so whichever field the agent
  // corrected keeps their answer (Codex on PR #43).
  const legacyEdits = skip.some((k) => /^[0-9A-F]+(?:@\d+)?$/.test(String(k)));
  const mayHoldLegacyEdit = (c) => legacyEdits && c.q != null && hasValue(c);
  // The edits (`skipBy`) that apply where the kit is now: `scopedKeys`, set anew each round and for
  // the final reads, so a form drawn partway through the fill has its own, never the previous
  // form's. GEICO asks one data-model name on several steps and forms (the owner's GiveLastName
  // and each driver's; a vehicle's GiveYear and a trailer's), so an edit protects its field only
  // on its own step, unit or form. On a unit step: the active unit's edits on a form that isn't
  // held, and every form's own; a held form gets only its own, so its check is gone only once the
  // agent dismissed or answered that form's. No form on screen (GEICO's owner check under Vehicles
  // asks Business & Owner Info's questions again, and little else): every step's edits, never a
  // unit's (the owner's own driver form asks Add Driver's license state, CDL and SR-22).
  const skipNames = skipBy
    ? [...Object.keys(skipBy.stepUnits ?? {}), ...Object.keys(skipBy.steps ?? {})]
    : [];
  const skipWhere = (units) => {
    state.scopedKeys.clear();
    const key = stepKey();
    const name = skipNames.find((n) => stepIs([n], key));
    if (!name) return;
    const add = (keys) => {
      for (const k of [].concat(keys ?? [])) state.scopedKeys.add(k);
    };
    const list = Object.hasOwn(skipBy.stepUnits ?? {}, name) ? skipBy.stepUnits[name] : null;
    if (!list) return add(skipBy.steps?.[name]);
    if (!units?.length) {
      for (const keys of Object.values(skipBy.steps ?? {})) add(keys);
      return;
    }
    for (const u of units) {
      if (!u.held) add(skipBy.units?.[u.list]);
      add(skipBy.forms?.[u.id]);
    }
  };
  /** @type {any[]} */ const actions = givenPlan.filter((s) => s.kind === 'action');
  // Helpers are clicked in the top frame, and those marked `inFrame` in any frame that shows them.
  const helpersHere = window === window.top || actions.some((a) => a.inFrame);
  /** @type {any[]} */ const plan = givenPlan.filter((s) => s.kind !== 'action');
  state.clicked = new Set(doneActions);
  state.openersTried = new Set();
  state.nudged = new Set();
  // Answers the page changed or cleared after we gave them (a lookup redrawing its boxes, a
  // panel re-rendering), or didn't keep the first time: given again, at most twice each.
  state.retries = new Map();
  state.refill = new Set();
  // Helpers whose result never showed after their tries this fill: the agent's, not clicked again.
  state.exhausted = new Set();
  // A lookup box its helper has already used (the VIN list Import Data empties) isn't given again.
  const immediateAfter = new Set(actions.filter((a) => a.immediate).flatMap((a) => a.after));
  setHiddenOk(plan.filter((s) => s.hidden && s.selector).map((s) => s.selector));
  const consumedPaths = () =>
    new Set(actions.filter((a) => state.clicked.has(a.action)).flatMap((a) => a.after));
  // Choices whose option isn't offered yet (`whenOffered`), by step id.
  state.unoffered = new Map();
  // Options picked in place of one never offered (`orMost`), by step id: what the report says.
  state.substituted = new Map();
  const retryOnce = (id) => {
    const n = state.retries.get(id) ?? 0;
    if (n >= 2) return false;
    state.retries.set(id, n + 1);
    return true;
  };
  // Answers the page didn't keep: each is given again only once the page, and its own requests,
  // have been quiet for RESET_QUIET_MS (GEICO live run, 2026-10-28: on a slow page the Sprinter's
  // comprehensive was reset while GEICO still answered the collision before it, and the tries at
  // once were reset too), by step id until given or left; `keepSettled`, those waited for since.
  // One still to give holds `whenClear` helpers (leftForAgent).
  state.keepWait = new Set();
  state.keepSettled = new Set();
  // `needs` (a choice the page offers only once another on its unit holds: GEICO's collision,
  // rental and road service behind comprehensive): a prerequisite the page didn't keep, by step id,
  // with its unit's one item (`unitHeld`), and the steps held behind one (`heldFor`, by step id).
  state.unitHeld = new Map();
  state.heldFor = new Map();
  // Steps waiting for the page (`waitFor`): since when, by step id.
  state.waitingSince = new Map();
  const mayWait = (id) => {
    if (!state.waitingSince.has(id)) state.waitingSince.set(id, Date.now());
    return Date.now() - state.waitingSince.get(id) < WAIT_MS;
  };
  // Steps done waiting this fill (what they waited for came in, or the wait ran out).
  state.waitOver = new Set();
  // A step that waits on the page (`waitFor`) was on it this fill, and the last look (see `waitFor`
  // above) once taken.
  state.waitShown = false;
  state.lastLook = false;
  // Where Continue waits for a quiet page (`advance.quietMs`: GEICO), a fill that gave answers waits
  // for it before it ends and answers what the page drew meanwhile (the end of a round): `quietDue`,
  // an answer was given since the last such wait; `quietSig`, the questions on screen once the page
  // was quiet then.
  state.quietDue = false;
  state.quietSig = null;
  // Server requests the page sends (as its adapter sees them), counted for the per-answer timing.
  state.ajaxCount = 0;
  const countAjax = () => {
    state.ajaxCount++;
  };
  adapter().onRequest(countAjax);
  state.visited = new Set(visitedPages);
  const startPage = currentPage();
  // The plan has questions for this page (a field rule for it, not only helpers): while it shows no
  // field it is still drawing, and its helpers wait for one (W44-03), except a tile pick
  // (`onBlankPage`: Most Common Vehicles, which may draw only its tiles).
  const expectsQuestions = plan.some((s) => s.kind !== 'action' && s.pages?.includes(startPage));
  state.handled = new Map(); // step id -> { status, note }
  /** @type {FillReport} */
  state.report = {
    frame: location.origin + location.pathname,
    fields: 0,
    filled: [],
    noData: [],
    kept: [],
    failed: [],
    leftRequired: [],
    actions: [],
    unknown: [],
    blocked: [],
    protectedKeys: [],
    invalidatedActions: [],
    checks: [],
    reworded: [],
    renamed: [],
    halted: false,
    rounds: 0,
    unitForm: null,
    unitHeld: null,
    stepUnread: false,
  };
  // The page the panel asked to fill (`expectPage`, as it reads the tab's address): the top frame
  // shows another one now (the agent or the carrier moved on while the panel prepared), so nothing
  // is filled, marked or clicked here (`pageMoved`, the page found). A frame inside the page reads
  // the top's address when it may (the same origin); one that can't (another origin's: a chat
  // window) goes on, as the panel checked just before.
  state.topPage = null;
  try {
    state.topPage = window === window.top ? startPage : pageAt(window.top.location);
  } catch {
    /* another origin */
  }
  if (expectPage != null && state.topPage != null && state.topPage !== expectPage) {
    adapter().offRequest(countAjax);
    state.report.pageMoved = state.topPage;
    return { early: state.report };
  }
  setComponentPrefix(adapter().components);
  // Every frame that answers watches its own requests (an answer's wait counts from the last one's end).
  watchRequests();
  if (!keepMarks) clear();
  stopSteps = [].concat(stopSteps ?? []);
  if (stopSteps.length) addStopSteps(stopSteps);
  // Its unit forms' markers, by which unitFormsNow tells the forms on screen between fills.
  const markers = [
    ...new Map(
      plan.filter((s) => s.whenShown?.unit).map((s) => [JSON.stringify(s.whenShown), s.whenShown]),
    ).values(),
  ];
  if (markers.length) setKnownUnitMarkers(markers);
  if (stopPages.includes(startPage)) {
    state.report.halted = true;
    state.report.reason =
      'The carrier stopped this quote on this page: nothing is filled or clicked here.';
    state.report.stepKey = stepKey();
    return { early: state.report };
  }
  // A step that is the agent's, as the fill starts (also at every round, below).
  const stopAt = stopStepOn(stopSteps);
  if (stopAt) {
    state.report.halted = true;
    state.report.reason = STOP_STEP_HALT;
    state.report.stopStep = stopAt;
    state.report.stepKey = stepKey();
    return { early: state.report };
  }
  const serverBacked = adapter().serverBacked();
  state.pendingAction = null;
  // A helper that loads a view, due but not clicked until the page has been quiet (`loadDue`), and
  // the page it was quiet on (`quiet`: its action and signature).
  state.loadDue = null;
  state.quiet = null;
  state.progressed = false; // did the last round fill or click anything, or wait for what an answer draws?
  // The questions the last round read (in document order): where the items are on the page
  // when a helper has opened the next page by the end of the fill.
  state.roundControls = [];
  // Judged at the cursor, top to bottom (docs/browser-filling.md, "Judged at the cursor"): the page
  // is answered top to bottom, and what is above decides what appears below (GEICO live run,
  // 2026-10-28: a CSL liability limit took Property Damage and UMPD off the page after a round had
  // made them needs-you items). Each round judges only the questions above its cursor, the first
  // one the fill still has to act on; those below it are provisional, with no item, mark or
  // blocker, until the cursor reaches them. `lastAnswered`: the question the last round answered
  // (where the page isn't ExtJS and fills one answer at a time: GEICO), whose redraw may land after
  // the page went quiet, so the next round judges nothing below it until it acts further down
  // (`lagBound`). `judgedTo`: how far down the last round judged (Infinity: all of it), and
  // `provisionalLeft`, how many questions it left below that, which hold `whenClear` helpers.
  state.lastAnswered = null;
  state.judgedTo = Infinity;
  state.provisionalLeft = 0;
  const halt = (reason) => {
    state.report.halted = true;
    state.report.reason = reason;
    if (reason === BUTTON_HALT) state.haltedByButton = true;
    delete state.report.openDocumentUrl;
  };
  // A wait that ended unsettled: the fill halts for it, unless it ended because the fill had stopped
  // already (Stop, or the agent's edit), whose reason stays.
  const stalled = (reason) => {
    if (!state.report.halted) halt(reason);
  };
  // Answers this fill gave that their field no longer shows (a later server response rewrote or
  // cleared them), each with its question as `pairs` read it. A field the agent edited, and a
  // lookup box its helper has used, don't count.
  // Field keys this tab's fills answered before (`filledBefore`), and whether this fill has waited
  // for a quiet page before giving one the page reset again.
  state.filledKeys = new Set(filledBefore);
  state.resetWaited = false;
  const changedSinceFilled = (pairs) => {
    const consumed = consumedPaths();
    return state.report.filled.flatMap((previous) => {
      const pair = pairs.find(({ step }) => step.id === previous.stepId);
      return !pair ||
        skippedField(pair.control) ||
        agreesWith(pair.step, pair.control) ||
        consumed.has(pair.step.path)
        ? []
        : [{ previous, pair }];
    });
  };

  return {
    state,
    plan,
    actions,
    startPage,
    serverBacked,
    countAjax,
    halt,
    stalled,
    helpersHere,
    expectsQuestions,
    immediateAfter,
    retryOnce,
    mayWait,
    consumedPaths,
    changedSinceFilled,
    skipBy,
    skipWhere,
    skippedKey,
    skippedField,
    mayHoldLegacyEdit,
    stopSteps,
  };
}
