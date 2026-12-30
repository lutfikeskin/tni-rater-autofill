// @ts-check
// Builds the list of "put this value in the field that looks like this" steps that gets sent into
// the rater page. Values are resolved here so the page script only has to match and type.

import { GENERIC_RULES } from './rules.js';
import { stepResolution } from './resolution.js';
import { fieldInfo } from './schema.js';
import { registrationDigits, toDate, toMoney, toPhone, vinUnreadable } from './shared/parse.js';
import { get, listOf } from './shared/record-paths.js';

/** @import { ActionStep, ActiveUnits, CarrierConfig, CarrierRule, ClientRecord, ClientValue, FieldStep, ListCondition, PlanOptions, PlanStep, StepOverlay } from '../types.js' */

// Where a rule's answer comes from (Contract 2, docs/intake-and-rules.md):
//   intake       a record path, no computed value (the default for a rule with `path` only)
//   derived      computed from intake facts, with the evidence in the rule
//   standard     a TNI coverage or workflow standard; the step is marked `standard`
//   fact         a client fact the intake doesn't supply: never filled, left to the agent with a note
//   attestation  something the agent must assert: never filled, left to the agent with a note
// Every rule with a `value` declares one (test/provenance.test.mjs). Fact and attestation steps are
// `manualOnly`: the AI assistant never suggests or picks them. So is a `clientFact` rule's step
// (marital status, vehicle ownership, …) whenever the intake leaves it without an answer.
export const SOURCES = ['intake', 'derived', 'standard', 'fact', 'attestation'];
export const AGENT_SOURCES = ['fact', 'attestation'];

// The business classes a carrier's rules were written and checked for (`supportedClasses`: regexes
// on the intake's business class; one marked `whatHaul` is also tried on what they haul, as the
// general-freight helpers do). Outside them the quote still fills, in review mode: every standard
// answer becomes a check item (Continue waits) and the panel says so. A missing class is
// unsupported. A carrier that declares no classes has no gate.
export function supportedClass(record, carrier) {
  const classes = carrier?.supportedClasses;
  if (!classes?.length) return true;
  const cls = String(record?.operations?.businessClass ?? '').trim();
  if (!cls) return false;
  const haul = String(record?.operations?.whatHaul ?? '').trim();
  return classes.some((c) => {
    const re = c instanceof RegExp ? c : c.re;
    return re.test(cls) || (!(c instanceof RegExp) && c.whatHaul && haul && re.test(haul));
  });
}

export function reviewWarn(record, carrier) {
  const cls = String(record?.operations?.businessClass ?? '').trim() || 'not given';
  return `Review mode: the business class "${cls}" isn't validated for ${carrier?.name ?? 'this carrier'}; confirm this standard answer.`;
}

/**
 * @param {ClientRecord} record   client record from normalizeIntake()
 * @param {CarrierConfig|null} carrier  entry from CARRIERS
 * @param {ActiveUnits} active  which driver/vehicle/trailer this page is about
 * @param {PlanOptions} [options]  overlay: a hook given each field step with its rule, before the
 *   step's resolution is decided; the step it returns is the plan's. None (the default) leaves every
 *   step as the rules give it. plan.js knows nothing of what plugs in (docs/agent-defaults-spec.md).
 *   onRuleError: told of each rule that threw (RuleError); its step is the agent's, the plan still built.
 *   edited: the record paths the agent set or corrected in the panel, and those recomputed from
 *   them (the intake's agentEdited and agentDerived).
 * @returns {PlanStep[]}
 */
export function buildPlan(record, carrier, active = {}, { overlay = null, edited = null, onRuleError = null } = {}) {
  // A carrier's `rowSections`: repeating sections its own rules answer row by row, where a generic
  // label rule never answers (a row the intake doesn't describe stays the agent's).
  const generic = carrier?.useGenericRules !== true ? [] : carrier?.rowSections?.length
    ? GENERIC_RULES.map((rule) => ({ ...rule, notWithin: carrier.rowSections })) : GENERIC_RULES;
  const rules = [...(carrier?.rules ?? []), ...generic];
  return [...fieldSteps(rules, record, carrier, active, overlay, edited, onRuleError), ...actionSteps(carrier, record, active)];
}

// A helper's `verify: { closed: id }`: the coverage section the carrier declares in `sections`, with
// how its row is read (`words`, `anyLimit`), for the kit, which knows no carrier's sections.
const closedVerify = (carrier, verify, id) => {
  if (!verify || typeof verify !== 'object' || !('closed' in verify)) return verify;
  const section = carrier?.sections?.[verify.closed];
  if (!section) throw new Error(`${carrier?.id ?? 'carrier'} action ${id}: verify closes "${verify.closed}", which its sections don't declare`);
  return { closed: verify.closed, words: section.words ?? null, anyLimit: !!section.anyLimit };
};

const withIndex = (path, active) => {
  const list = listOf(path);
  return list ? path.replace('[]', `[${active[list] ?? 0}]`) : path;
};

// Buttons to click (carrier.actions), resolved for this client. The page script clicks each at
// most once per quote, on its page, once its `after` fields have values.
/**
 * @param {CarrierConfig|null} carrier
 * @param {ClientRecord} record
 * @param {ActiveUnits} active
 * @returns {ActionStep[]}
 */
function actionSteps(carrier, record, active) {
  // Typed for what it gives each field (the body takes any value or function).
  /** @type {<T>(v: ClientValue<T>) => T} */
  const resolve = /** @param {any} v @returns {any} */ (v) => (typeof v === 'function' ? v(record, active) : v);
  return (carrier?.actions ?? [])
    .filter((a) => !a.when || a.when(record, active))
    .map(/** @returns {ActionStep} */ (a, i) => ({
      id: `action:${a.id}:${i}`,
      kind: 'action',
      // Vehicle helpers must be tracked per active vehicle so one VIN lookup cannot satisfy a
      // later vehicle. Other workflow actions remain quote-scoped and keep their stable names.
      action: a.scope === 'vehicle' ? `${a.id}:${active.vehicles ?? 0}` : a.scope === 'driver' ? `${a.id}:${active.drivers ?? 0}`
        : a.scope === 'trailer' ? `${a.id}:${active.trailers ?? 0}` : a.id,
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
      after: (resolve(a.after) ?? []).map((p) => withIndex(p, active)),
      afterAny: (resolve(a.afterAny) ?? []).map((p) => withIndex(p, active)),
      unless: (resolve(a.unless) ?? []).map((p) => withIndex(p, active)),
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
      unlessActions: (resolve(a.unlessActions) ?? []).map((id) => (/:driver$/.test(id) || (a.scope === 'driver' && !/:/.test(id))
        ? `${id.replace(/:driver$/, '')}:${active.drivers ?? 0}`
        : /:trailer$/.test(id) || (a.scope === 'trailer' && !/:/.test(id)) ? `${id.replace(/:trailer$/, '')}:${active.trailers ?? 0}`
          : a.scope === 'vehicle' || /:vehicle$/.test(id) ? `${id.replace(/:vehicle$/, '')}:${active.vehicles ?? 0}` : id)),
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
      shownBy: a.shownBy ? { all: (a.shownBy.all ?? []).map((p) => withIndex(p, active)), any: (a.shownBy.any ?? []).map((p) => withIndex(p, active)), answered: !!a.shownBy.answered } : null,
      scope: resolve(a.scope) ?? null,
      scopeIndex: resolve(a.scopeIndex),
      value: null,
    }))
    .filter((s) => s.text || s.token || s.missing);
}

// Rows of one question for several vehicles or trailers (Progressive's Rates shows every unit's
// coverages on one page): each step finds its own row by the unit's year, make and model.
const unitRows = (record) => (record.vehicles?.length ?? 0) > 1 || (record.trailers?.length ?? 0) > 0;

// A form told by a question only it asks (`whenShown` / `unlessShown`, GEICO's vehicle, trailer
// and driver forms): its data-model name, a pattern its text must match, and the unit it is for
// ('vehicles', 'drivers', 'trailers'). A function gets the record and the active units.
function shownOn(cond, record, active) {
  const c = typeof cond === 'function' ? cond(record, active) : cond;
  return c?.field ? { field: c.field, label: c.label ?? null, unit: c.unit ?? null } : null;
}

/** @param {ListCondition[] | null | undefined} conditions */
function onlyIfOf(conditions) {
  return conditions?.length ? conditions.map((x) => ({ path: x.path ?? null, limit: !!x.limit, value: x.value ?? null })) : null;
}

// A value read straight from the intake that its field's kind can't hold: the text as written,
// which normalizeIntake (or an agent's edit, parseEdit) keeps in the typed slot when it doesn't
// parse ("13/45/1980" for a date, "around 40k" for an amount, "20O1" for a year). Never
// typed onto the page as an answer: the step is the agent's, with the text quoted. The Intake
// step's check card names the same value (dob.invalid, vehicle-value.invalid, ...).
const UNREADABLE = {
  date: (v) => (toDate(v) ? null : 'a valid date'),
  int: (v) => (Number.isInteger(v) || /^\d+$/.test(String(v).trim()) ? null : 'a whole number'),
  money: (v) => (Number.isFinite(v) || toMoney(v) != null ? null : 'a dollar amount'),
  phone: (v) => (toPhone(v) ? null : 'a 10-digit US phone number'),
};
// The year boxes (year established, CDL year) hold one four-digit year as a number. Text there is
// what normalizeIntake (or parseEdit) didn't read as one, kept as written, also a digit string such
// as "10" or "1850" (outside 1900 to this year) that would pass as a whole number. A number from
// an agent's edit is held outside the year established's bounds, as its check is.
const YEAR_BOX = /^(applicant\.yearEstablished|drivers\[\d+\]\.cdlYear)$/;
const yearUnreadable = (path, v) => {
  const established = path === 'applicant.yearEstablished';
  const year = Number.isInteger(v) && (established ? v >= 1900 && v <= new Date().getFullYear() : v >= 1000 && v <= 9999);
  return year ? null : established ? 'a valid year' : 'a four-digit year';
};
// A derived answer, or a standard for a blank box, that reads one of the number boxes (AmWINS'
// authority age, years in business and year established) is held when the text there isn't a
// number: the same hold as an intake answer. Years in business that normalizeIntake didn't take
// from the year established box (null, with the box's text kept) reads that box: neither the years
// under own authority nor the blank standard stands in for it.
const HELD_READS = /^(applicant\.(yearsExperience|yearEstablished)|drivers\[\d+\]\.cdlYear)$/;
const heldBox = (record, read) => (read === 'applicant.yearsInBusiness' && get(record, read) == null ? 'applicant.yearEstablished' : read);
// (TNI, 2026-12-31, W53-18) An invalid registration is unknown. Hold its number and
// registration answers that actually read it, including AmWINS NONE. NTL's independent
// No and unrelated filings standards don't depend on a valid registration.
const registration = (path) => path === 'applicant.dot' ? 'USDOT' : path === 'applicant.mc' ? 'MC' : null;
// A VIN, a text field, held the same way when it isn't one (W48-02: an 18-character VIN was typed
// into Progressive's 17-character box and refused): the intake's vin.invalid check, its reason
// quoted. Read as normalizeIntake reads it, so a valid VIN written with spaces or dashes fills.
const isVin = (path) => /^(vehicles|trailers)\[\d+\]\.vin$/.test(path ?? '');
// Bare "Other" in requested auto liability limit names no amount (W49-19, matching W45-06 on
// priorInsurance[0].limit): held as Needs you quoting the raw text instead of failing option.no-match.
const OTHER_LIMIT = /^other$/i;
const isOtherAutoLimit = (path, value) => path === 'coverage.autoLiabLimit' && OTHER_LIMIT.test(String(value ?? '').trim());
/** @param {any} kind  the schema kind of the field (fieldInfo) @param {any} value @param {string | null} path  the record path it was read from @returns {string | null} what the value should be, when it is not that */
function unreadable(kind, value, path) {
  if (value === null || value === undefined || value === '') return null;
  if (registration(path)) return registrationDigits(value) ? null : `a valid ${registration(path)} number`;
  if (isVin(path)) return vinUnreadable(value);
  if (isOtherAutoLimit(path, value)) return 'a liability limit';
  if (YEAR_BOX.test(path ?? '')) return yearUnreadable(path, value);
  return UNREADABLE[kind]?.(value) ?? null;
}

/**
 * @param {CarrierRule[]} rules
 * @param {ClientRecord} record
 * @param {CarrierConfig|null} carrier
 * @param {ActiveUnits} active
 * @param {StepOverlay | null} overlay
 * @returns {FieldStep[]}
 */
function fieldSteps(rules, record, carrier, active, overlay, edited = null, onRuleError = null) {
  const agentSet = new Set(edited ?? []);
  const review = !supportedClass(record, carrier);
  const reviewNote = review ? reviewWarn(record, carrier) : null;
  // A rule that throws (a record shape it didn't expect, an agent's edit that left text in a number
  // field) never stops the plan, and never passes for an intake that is silent: its step is the
  // agent's, marked `ruleError`, and the error is told (onRuleError; the panel logs a client_error
  // naming the carrier, the concept and the question, never a value).
  const failed = (rule, error) => {
    try { onRuleError?.(error, { carrier: carrier?.id ?? null, concept: rule.concept ?? null, q: rule.q ?? null, name: rule.name ?? rule.path ?? null }); } catch { /* telling never breaks the plan */ }
  };
  const expanded = rules.flatMap((rule) => {
    try {
      return expand(rule);
    } catch (error) {
      failed(rule, error);
      return [{ rule, active, expansionFailed: true }];
    }
  });
  function expand(rule) {
    if (rule.repeat) return (record[rule.repeat] ?? []).map((_, index) => ({ rule, active: { ...active, [rule.repeat]: index } }));
    // A per-vehicle question with several vehicles (or a vehicle and a trailer): a step for each
    // vehicle, which finds its own row. On a page showing one vehicle at a time, only the active
    // vehicle's step answers. A per-trailer question: a step for each trailer, the same way. A
    // per-vehicle question asked of trailers too (`trailers`: GEICO's comprehensive, collision and
    // fire and theft rows list the trailer among the vehicles) has a step for each trailer after
    // the vehicles', which finds the trailer's row by its year and make, never by a count of rows
    // the trailer shifts.
    const scope = typeof rule.scope === 'function' ? rule.scope(record, active) : rule.scope;
    if (scope === 'vehicle' && unitRows(record)) {
      return [
        ...record.vehicles.map((_, index) => ({ rule, active: { ...active, vehicles: index }, activeVehicle: index === (active.vehicles ?? 0), unit: 'vehicles' })),
        ...(rule.trailers ? (record.trailers ?? []).map((_, index) => ({ rule, active: { ...active, trailers: index }, activeVehicle: false, unit: 'trailers' })) : []),
      ];
    }
    if (scope === 'trailer') {
      return (record.trailers ?? []).map((_, index) => ({ rule, active: { ...active, trailers: index }, activeVehicle: index === (active.trailers ?? 0) }));
    }
    return [{ rule, active }];
  }
  return expanded.map(/** @returns {FieldStep} */ ({ rule, active, activeVehicle = null, unit = null, expansionFailed = false }, id) => {
    // A flag, not the thrown value: a rule may throw null or 0.
    if (expansionFailed) return ruleErrorStep(rule, active, id);
    try {
      return stepOf(rule, active, activeVehicle, unit, id);
    } catch (thrown) {
      failed(rule, thrown);
      return ruleErrorStep(rule, active, id);
    }
  });
  // The step of a rule that threw: built from the rule's fixed fields only (each function left out),
  // so the page kit still finds its question, with no answer, the agent's, and no overlay.
  function ruleErrorStep(rule, active, id) {
    const fixed = Object.fromEntries(Object.entries(rule).filter(([, v]) => typeof v !== 'function'));
    let base;
    try { base = stepOf(fixed, active, null, null, id, false); } catch { base = stepOf({ path: rule.path, name: rule.name, q: rule.q }, active, null, null, id, false); }
    /** @type {Omit<FieldStep, 'resolution'>} */
    const step = { ...base, source: typeof rule.source === 'string' ? rule.source : null, standard: false, reviewRequired: false, manualOnly: true,
      value: null, from: null, warn: null, ignore: false, verifyOnly: false, note: "This answer's rule failed: answer it yourself.", ruleError: true };
    return { ...step, resolution: stepResolution(step) };
  }
  function stepOf(rule, active, activeVehicle, unit, id, shape = true) {
    const list = rule.path ? listOf(rule.path) : null;
    const path = rule.path
      ? (list ? rule.path.replace('[]', `[${active[list] ?? 0}]`) : rule.path)
      : `${carrier?.id ?? 'carrier'}.q${rule.q ?? id}`;
    const info = rule.path ? fieldInfo(rule.path) : { label: rule.name ?? path, kind: 'text' };
    const name = rule.name ?? info.label;
    const kind = (typeof rule.kind === 'function' ? rule.kind(record, active) : rule.kind) ?? info.kind;
    // A rule with a path and no computed value reads the intake; the rest declare their source.
    // A rule's source may depend on the record (a TNI standard when the intake is silent, derived
    // when it answers).
    let source = (typeof rule.source === 'function' ? rule.source(record, active) : rule.source) ?? (rule.path && rule.value === undefined ? 'intake' : null);
    // A fact or attestation the intake doesn't supply is the agent's: never filled, whatever the
    // rule's value says, with the rule's note or a plain one.
    const agents = AGENT_SOURCES.includes(source);
    const ruleNote = typeof rule.note === 'function' ? rule.note(record, active) : rule.note ?? null;
    const note = agents ? ruleNote ?? `${name} isn't on the intake: answer it yourself.` : ruleNote;
    let standard = source === 'standard';
    const ruleWarn = typeof rule.warn === 'function' ? rule.warn(record, active) : rule.warn ?? null;
    let value = note ? null : rule.value ? rule.value(record, active) : get(record, path);
    const ignore = typeof rule.ignore === 'function' ? !!rule.ignore(record, active) : !!rule.ignore;
    const verifyOnly = typeof rule.verifyOnly === 'function' ? !!rule.verifyOnly(record, active) : !!rule.verifyOnly;
    // An intake value its field can't hold (UNREADABLE above) is the agent's, never filled. A step
    // that only checks the page against it, or leaves the page's answer, is left as it is.
    // Derived date steps (owner DOB on Progressive/AmWINS/GEICO, PA driver DOB) read the intake's
    // dob too, so an unreadable date flagged `dob.invalid` is held here quoting the raw text
    // instead of typed to fail `answer.cleared` (W49-20). Bare "Other" on coverage.autoLiabLimit
    // is held the same way if set on the record (W49-19).
    const rulePath = rule.path ? path : null;
    const checkUnreadable = !note && !ignore && !verifyOnly && (
      (source === 'intake' && !rule.value)
      || ((source === 'intake' || source === 'derived') && (kind === 'date' || isOtherAutoLimit(rulePath, value)))
    );
    const unreadableKind = kind === 'date' ? 'date' : info.kind;
    let unreadableAs = checkUnreadable ? unreadable(unreadableKind, value, rulePath) : null;
    // The intake text a derived answer (or a standard) read from a number box that isn't a number
    // (HELD_READS): quoted, not the answer. Every path the rule read counts, a blank one too.
    let heldText = null;
    let unreadablePath = rulePath;
    if (!unreadableAs && (source === 'derived' || standard) && rule.value && !note && !ignore && !verifyOnly) {
      for (const read of readsOf(rule.value, record, active, value, true)) {
        const box = heldBox(record, read);
        const v = get(record, box);
        const registrationRead = (rule.concept === 'business.usdot' || rule.concept === 'business.mc') && registration(box);
        const as = (registrationRead || HELD_READS.test(box)) && typeof v === 'string' ? unreadable(fieldInfo(box).kind, v, box) : null;
        if (as) { unreadableAs = as; unreadablePath = box; heldText = v; break; }
      }
    }
    // A standard for a blank box isn't the answer when the box holds text: the answer would be derived from it.
    if (heldText != null && standard) { source = 'derived'; standard = false; }
    const unreadableNote = !unreadableAs ? null : registration(unreadablePath)
      ? `Correct the invalid ${registration(unreadablePath)} number in client details, then fill again.`
      : heldText != null
      ? `${name}: the intake says "${heldText}", which isn't ${unreadableAs}. Answer it yourself.`
      : isVin(rulePath)
      ? `${name}: the intake's VIN "${value}" ${unreadableAs}, so it isn't typed. Correct it in client details, or type the right VIN yourself.`
      : isOtherAutoLimit(rulePath, value)
        ? `${name}: the intake says "${value}", with no amount. Answer it yourself.`
        : `${name}: the intake says "${value}", which isn't ${unreadableAs}. Answer it yourself.`;
    if (unreadableAs) value = null;
    else if (registration(rulePath) && value) value = registrationDigits(value);
    // A derived answer's evidence: the intake facts its rule read (the panel shows them on the PDF).
    const from = source === 'derived' && rule.value && value != null && value !== '' ? readsOf(rule.value, record, active, value) : null;
    // The agent's, never the AI's: a fact or attestation, or a client fact the intake didn't answer.
    const manualOnly = agents || !!unreadableAs || (!!rule.clientFact && (value === null || value === undefined || value === ''));
    const scope = typeof rule.scope === 'function' ? rule.scope(record, active) : rule.scope ?? null;
    const scopeIndex = typeof rule.scopeIndex === 'function' ? rule.scopeIndex(record, active) : rule.scopeIndex;
    // Per-vehicle questions repeat once per vehicle, labelled "2021 MERCEDES-BENZ SPRINTER" (a
    // trailer's "2019 Wilson"): the step's unit's year/make/model (and VIN when present on the
    // page) picks its row.
    const v = scope === 'vehicle' && unitRows(record) ? (unit === 'trailers' ? record.trailers?.[active.trailers ?? 0] : record.vehicles[active.vehicles ?? 0])
      : scope === 'trailer' ? record.trailers?.[active.trailers ?? 0] : null;
    const vehicleHint = v ? [v.year, v.make, v.model].filter(Boolean).map((x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()).filter((x) => x.length >= 2) : null;
    const rawVehicleId = v?.vin ? String(v.vin).toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
    const vehicleId = rawVehicleId.length >= 11 ? rawVehicleId : null;
    /** @type {Omit<FieldStep, 'resolution'>} */
    const step = {
      id,
      path,
      name,
      kind,
      source,
      // A TNI standard, not an intake fact: the panel tags it, and in review mode (an unvalidated
      // business class) it is a check item.
      standard,
      // Review mode requires confirmation even when a retained carrier answer differs.
      reviewRequired: standard && !!reviewNote,
      // The agent's to answer: the report says so and the AI assistant leaves it (ai/common.js).
      manualOnly,
      // The carrier's question id when the rule was written: only the rule's name (its path), never
      // how its field is found (Progressive renumbers questions). These find it (pagekit assign):
      q: rule.q ?? null,
      // The TNI rulebook entry its answer follows (CarrierRule `tni`), for the report and the log.
      tni: rule.tni ?? null,
      // The rule's concept (CarrierRule `concept`: what the question means, the same on every
      // carrier and in every quote), for the usage log, where the step's id and its path for a rule
      // without a path or q are its place in the plan.
      concept: rule.concept ?? null,
      // the field's data-model name (Duck Creek fieldref), and any swap aliases,
      field: rule.field ?? null,
      fieldAliases: rule.fieldAliases?.length ? [...rule.fieldAliases] : null,
      // 1-based entity row/column key (adapter().row), when the same field or caption repeats across units,
      row: rule.row != null ? String(rule.row) : null,
      // else its question on the page: exact text(s), or `label` (re) on these pages,
      ask: rule.ask ? [].concat(rule.ask) : null,
      pages: rule.page ? [].concat(rule.page) : null,
      // on these steps of a one-address application (read from the page: GEICO's progress bar),
      steps: rule.steps ? [].concat(rule.steps) : null,
      // while a form's own question is on the page (or isn't), for the unit that form is for,
      whenShown: shownOn(rule.whenShown, record, active),
      unlessShown: shownOn(rule.unlessShown, record, active),
      // a select, radio, checkbox or text box, when a text is shared by two kinds of field,
      control: rule.control ?? null,
      // Its data-model name only on its own pages (`pageOnly`: a trailer's questions carry the
      // vehicle's names), and never on `notPages` (the vehicle's questions on the trailer pages).
      pageOnly: !!rule.pageOnly,
      notPages: rule.notPages ? [].concat(rule.notPages) : null,
      // the first one after this question when its text repeats on the page,
      askAfter: rule.askAfter ?? null,
      // Not answered while this question (a data-model name) is on the page unanswered: the page is
      // still working it out (GEICO's VIN decode, which redraws the vehicle form).
      waitFor: (typeof rule.waitFor === 'function' ? rule.waitFor(record, active) : rule.waitFor) ?? null,
      // one field each for steps of a question repeated in several groups.
      each: !!rule.each,
      // Never "needs you" when empty (middle initial, suffix, DBA).
      optional: !!rule.optional,
      // The registered business names a USDOT lookup offers (checked against the intake).
      registeredName: !!rule.registeredName,
      // A question of a coverage section the carrier declares (`sections`: Progressive's cargo, general
      // liability and trailer interchange): of its open section, or its limit (`part`).
      section: rule.section ? { id: rule.section.id, part: rule.section.part } : null,
      selector: rule.repeatSelector ? rule.repeatSelector(record, active) : rule.selector ?? null,
      re: rule.label ?? null,
      ex: rule.not ?? null,
      // A label rule that never answers a field inside these (the carrier's `rowSections`).
      notWithin: rule.notWithin ?? null,
      note: note ?? unreadableNote,
      ignore,
      // An ignored selector rule that takes every match it finds, not only its first.
      every: !!rule.every,
      // Checked against the intake, never typed (a VIN decode's year): may depend on the unit.
      verifyOnly,
      // Our answer replaces what the page put there (e.g. a lookup's body type); `'lower'` replaces
      // a choice only when the currently selected numeric dollar limit strictly exceeds the target
      // limit (GEICO PA UMBI/UMPD capping); may depend on the client.
      replace: (() => {
        const raw = typeof rule.replace === 'function' ? rule.replace(record, active) : rule.replace;
        return raw === 'lower' ? 'lower' : !!raw;
      })(),
      // What a lookup put there wins over the intake's wording (no "page differs" flag).
      trustPage: !!rule.trustPage,
      masked: !!rule.masked,
      // A differing choice already on the page is kept and flagged, never replaced (`replaceChoices`).
      keepChoice: !!rule.keepChoice,
      // A choice the carrier already made is kept as it is, without a check; only an empty one is
      // answered (Progressive's anti-theft device: W44-32).
      keepPreset: !!rule.keepPreset,
      // A list without the answer keeps the page's own choice, with a check (GEICO's cities for the ZIP).
      keepUnlisted: !!rule.keepUnlisted,
      // A first option that is no answer (`firstNot`: "Enter a different address") isn't picked.
      firstNot: rule.firstNot ?? null,
      // A choice whose option a helper shows (GEICO's 11 Payments, behind View More Payment Plans):
      // not offered yet, it waits instead of failing; never offered, it is the agent's.
      whenOffered: !!rule.whenOffered,
      // Never offered once a helper has shown every option (`after`: its id), the option with the
      // highest count instead (`count`: a pattern whose first group is the count; `one`: an option
      // that counts 1), named in the report as `name` (GEICO's pay plan: W43-32).
      orMost: rule.orMost ? { count: rule.orMost.count, one: rule.orMost.one ?? null, after: rule.orMost.after, name: rule.orMost.name } : null,
      // May fill its field while it isn't on screen (an earlier step's question added later).
      hidden: !!rule.hidden,
      // One question asked as several boxes (AmWINS' auto symbols 1 to 9): the panel lists it once,
      // with the boxes ticked.
      group: rule.group ?? null,
      // An ignored field the page fills itself (a lookup): flagged only if it stays empty.
      emptyNote: typeof rule.emptyNote === 'function' ? rule.emptyNote(record, active) : rule.emptyNote ?? null,
      // A default the agent should confirm: filled, but marked yellow with this note.
      warn: standard && reviewNote ? [reviewNote, ruleWarn].filter(Boolean).join(' ') : ruleWarn,
      summaryAfter: typeof rule.summaryAfter === 'function' ? rule.summaryAfter(record, active) : rule.summaryAfter ?? null,
      choiceAliases: typeof rule.choiceAliases === 'function' ? rule.choiceAliases(record, active) : rule.choiceAliases ?? [],
      // The option must read as the answer (or an alias) or begin with it; one only mentioning it
      // further on is never picked (Progressive's business type lists: "Auto Hauler (For Hire Trucking)").
      matchStart: !!rule.matchStart,
      // The option must name the same company as the answer, case, punctuation, spacing and a company
      // suffix aside; never a near one or a fallback (Progressive's ELD vendors, W48-10).
      matchName: !!rule.matchName,
      scope,
      scopeIndex,
      vehicleHint: vehicleHint?.length ? vehicleHint : null,
      vehicleId,
      activeVehicle,
      // The unit whose row the step takes, for a page that shows a few units' rows at a time
      // (carrier `unitPager`): each unit no row read as is named for the agent.
      unit: v ? { list: scope === 'trailer' ? 'trailers' : 'vehicles', index: (scope === 'trailer' ? active.trailers : active.vehicles) ?? 0, name: [v.year, v.make, v.model].filter(Boolean).join(' ') } : null,
      businessNames: rule.businessNames ? rule.businessNames(record, active) : null,
      // Words the question's own text must show for the answer to be given (GEICO's USDOT record:
      // the intake's house number, street and ZIP, W43-24), and the note when it doesn't.
      labelHas: rule.labelHas ? rule.labelHas(record, active) : null,
      labelNote: rule.labelNote ?? null,
      // Answered only when one of these holds: a list, its own or another question's (`path`),
      // offers a limit or none (GEICO's Basic PIP reads Medical Payments'), with the first one's
      // `value` if it has one; otherwise the agent's, with the note.
      onlyIf: onlyIfOf(typeof rule.onlyIf === 'function' ? rule.onlyIf(record, active) : rule.onlyIf),
      onlyNote: rule.onlyNote ?? null,
      // A list without the answer, which no helper shows later: the agent's at once, with this note.
      unofferedNote: typeof rule.unofferedNote === 'function' ? rule.unofferedNote(record, active) : rule.unofferedNote ?? null,
      // W53-11: a limit below every one the list offers takes the list's lowest, as TNI's standard.
      belowMinimum: !!(typeof rule.belowMinimum === 'function' ? rule.belowMinimum(record, active) : rule.belowMinimum),
      exactOnly: !!rule.exactOnly,
      // The rules (`q`) whose answer on the same unit the page needs before it offers this one
      // (GEICO's collision, rental and road service behind comprehensive): pagekit holds it meanwhile.
      needs: rule.needs?.length ? [...rule.needs] : null,
      // What an address box gets when the page offers no suggestion (e.g. just the street).
      fallback: typeof rule.fallback === 'function' ? rule.fallback(record, active) : rule.fallback ?? null,
      // An address the page already shows agrees only with the intake's house number (GEICO fills
      // the street from its USDOT record).
      checkNumber: !!rule.checkNumber,
      // Type-ahead lists: what to type (the value is what the chosen result must contain).
      search: typeof rule.search === 'function' ? rule.search(record, active) : rule.search ?? null,
      withOption: typeof rule.withOption === 'function' ? rule.withOption(record, active) : rule.withOption ?? null,
      value: value === undefined || value === '' ? null : value,
      from: from?.length ? from : null,
      // Its answer reads a record path the agent set or corrected in the panel (its own path, or one
      // a derived answer was worked out from): the agent's value, not the parser's, for the log.
      // A TNI standard (a fallback where the agent cleared the value, say) is never theirs (CodeRabbit on #480).
      ...(!standard && agentSet.size && [path, ...(from ?? [])].some((p) => agentSet.has(p)) ? { edited: true } : {}),
      // Which row of a repeated question is this unit's: the one holding a control matching
      // `selector` that reads as the unit's `value` (AmWINS' vehicle rows by their VIN). The path
      // is resolved for the unit so the page kit can name it ("vehicle 2"); never its position.
      witness: rule.witness ? { selector: rule.witness.selector, path: withIndex(rule.witness.path, active), value: get(record, withIndex(rule.witness.path, active)) ?? null } : null,
    };
    // A plugged-in overlay may change the step; its resolution then follows the step it returns.
    const shaped = overlay && shape ? overlay(step, rule, { record, carrier, active }) : step;
    // The answer, how it was decided, why, and what it needs, from the fields above (resolution.js).
    return { ...shaped, resolution: stepResolution(shaped) };
  }
}

// The record paths a rule's value function reads (`drivers[0].dob`, `applicant.dot`): it runs once
// more on a view of the record that notes every value looked up. For the evidence, and for the
// number boxes whose text holds an answer (HELD_READS, with `all`: every path it read); the answer
// is the one computed from the record itself, so a rule that throws here changes nothing. Blank
// answers it looked at (a unit number, the notes) are left out, unless they're all it read: an
// answer worked out from what the intake left blank points at those blanks. A list the rule
// searched (every driver, for the owner's row) keeps only the items whose answers are in `value`.
function readsOf(fn, record, active, value, all = false) {
  const read = new Map();
  const view = (obj, at) => new Proxy(obj, {
    get(target, key, receiver) {
      const v = Reflect.get(target, key, receiver);
      if (typeof key !== 'string' || typeof v === 'function') return v;
      // A list's own properties (length) aren't facts; its items are.
      const path = Array.isArray(target) ? (/^\d+$/.test(key) ? `${at}[${key}]` : null) : at ? `${at}.${key}` : key;
      if (path === null) return v;
      if (v && typeof v === 'object') return view(v, path);
      read.set(path, v);
      return v;
    },
  });
  try { fn(view(record, ''), active); } catch { /* evidence only */ }
  const filled = [...read].filter(([, v]) => v != null && v !== '');
  if (all || !filled.length) return [...read.keys()];
  // Words and digits only: "(555) 010-0100" is in "5550100100".
  const bare = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, '');
  const answer = typeof value === 'string' || typeof value === 'number' ? bare(value) : '';
  const echoed = ([, v]) => (typeof v === 'string' || typeof v === 'number') && bare(v).length >= 2 && answer.includes(bare(v));
  const itemOf = (path) => path.match(/^(.*?)\[\d+\]/)?.[0] ?? null;
  const listOf = (item) => item.replace(/\[\d+\]$/, '');
  const inAnswer = new Set(filled.filter(echoed).map(([p]) => itemOf(p)).filter(Boolean));
  const searched = new Set([...inAnswer].map(listOf));
  return filled.map(([p]) => p).filter((p) => {
    const item = itemOf(p);
    return !item || !searched.has(listOf(item)) || inAnswer.has(item);
  });
}

// Strings from the client record that must never leave the machine in a page capture: names,
// contact details, ID numbers, street address. (Not makes/models/states, which would blank out
// the rater's own dropdown options.)
export function redactionTerms(record) {
  const a = record.applicant ?? {};
  const g = record.garaging ?? {};
  const personNames = [a.owner1, a.owner2, ...(record.drivers ?? []).flatMap((d) => [d.first, d.middle, d.last])];
  const names = [a.name, ...personNames];
  const exact = [
    a.email, a.phone, a.phone?.replace(/\D/g, ''), a.fein, g.street, g.unit, g.city, g.zip,
    // Notes can repeat the bare digits of a malformed label or formatted panel edit.
    // Strip non-digits for redaction only, never to decide whether a number can fill.
    a.dot, a.mc, ...[a.dot, a.mc].map((v) => String(v ?? '').replace(/\D/g, '')),
    record.operations?.licensePlate,
    ...(record.drivers ?? []).flatMap((d) => [d.dob, d.licenseNumber]),
    ...[...(record.vehicles ?? []), ...(record.trailers ?? [])].map((u) => u.vin),
  ];
  const out = new Set();
  for (const n of names.filter(Boolean)) {
    out.add(String(n));
    // Also word by word, so "Jane Q Sample" catches "Jane" and "Sample" on their own.
    String(n).split(/\s+/).filter((w) => w.length >= 3 && !GENERIC_WORDS.has(w.toLowerCase())).forEach((w) => out.add(w));
  }
  // Defense in depth: catch truncated prefixes of long person surnames (e.g. column-truncated
  // 10-character surname fragments in carrier labels) without over-redacting company words.
  for (const n of personNames.filter(Boolean)) {
    for (const w of String(n).split(/\s+/)) {
      if (w.length < 9 || GENERIC_WORDS.has(w.toLowerCase())) continue;
      for (let len = 8; len < Math.min(w.length, 25); len++) {
        const prefix = w.slice(0, len);
        if (!GENERIC_WORDS.has(prefix.toLowerCase()) && !/^\d+$/.test(prefix)) out.add(prefix);
      }
    }
  }
  for (const v of exact) if (v != null && String(v).trim().length >= 3) out.add(String(v).trim());
  return [...out].sort((x, y) => y.length - x.length);
}

const GENERIC_WORDS = new Set(['llc', 'inc', 'corp', 'co', 'the', 'and', 'trucking', 'transport', 'transportation', 'logistics', 'freight', 'express', 'services', 'group', 'carriers', 'lines']);
