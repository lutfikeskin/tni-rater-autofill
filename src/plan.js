// @ts-check
// Builds the list of "put this value in the field that looks like this" steps that gets sent into
// the rater page. Values are resolved here so the page script only has to match and type.

import { GENERIC_RULES } from './rules.js';
import { stepResolution } from './resolution.js';
import { fieldInfo } from './schema.js';
import { toDate, toMoney, toPhone, vinUnreadable } from './shared/parse.js';
import { get } from './shared/record-paths.js';
import { withIndex, clientValues } from './plan/values.js';
import { actionSteps } from './plan/actions.js';
import { readsOf } from './plan/evidence.js';
export { redactionTerms } from './plan/redaction.js';

// The wait for a clear page before Recalculate, More Payment Plans or Print
// Quote Proposal (TNI, 2026-10-21) is documented in plan/actions.js.

/** @import { ActiveUnits, CarrierConfig, CarrierRule, ClientRecord, FieldStep, ListCondition, PlanOptions, PlanStep, StepOverlay } from '../types.js' */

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
export function buildPlan(
  record,
  carrier,
  active = {},
  { overlay = null, edited = null, onRuleError = null } = {},
) {
  // A carrier's `rowSections`: repeating sections its own rules answer row by row, where a generic
  // label rule never answers (a row the intake doesn't describe stays the agent's).
  let generic = [];
  if (carrier?.useGenericRules === true) {
    generic = GENERIC_RULES;
    if (carrier.rowSections?.length) {
      generic = GENERIC_RULES.map((rule) => ({ ...rule, notWithin: carrier.rowSections }));
    }
  }
  const rules = [...(carrier?.rules ?? []), ...generic];
  return [
    ...fieldSteps(rules, record, carrier, active, overlay, edited, onRuleError),
    ...actionSteps(carrier, record, active),
  ];
}

// Rows of one question for several vehicles or trailers (Progressive's Rates shows every unit's
// coverages on one page): each step finds its own row by the unit's year, make and model.
const unitRows = (record) =>
  (record.vehicles?.length ?? 0) > 1 || (record.trailers?.length ?? 0) > 0;

// A form told by a question only it asks (`whenShown` / `unlessShown`, GEICO's vehicle, trailer
// and driver forms): its data-model name, a pattern its text must match, and the unit it is for
// ('vehicles', 'drivers', 'trailers'). A function gets the record and the active units.
function shownOn(cond, record, active) {
  const c = typeof cond === 'function' ? cond(record, active) : cond;
  return c?.field ? { field: c.field, label: c.label ?? null, unit: c.unit ?? null } : null;
}

/** @param {ListCondition[] | null | undefined} conditions */
function onlyIfOf(conditions) {
  return conditions?.length
    ? conditions.map((x) => ({ path: x.path ?? null, limit: !!x.limit, value: x.value ?? null }))
    : null;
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
  const year =
    Number.isInteger(v) &&
    (established ? v >= 1900 && v <= new Date().getFullYear() : v >= 1000 && v <= 9999);
  return year ? null : established ? 'a valid year' : 'a four-digit year';
};
// A derived answer, or a standard for a blank box, that reads one of the number boxes (AmWINS'
// authority age, years in business and year established) is held when the text there isn't a
// number: the same hold as an intake answer. Years in business that normalizeIntake didn't take
// from the year established box (null, with the box's text kept) reads that box: neither the years
// under own authority nor the blank standard stands in for it.
const HELD_READS = /^(applicant\.(yearsExperience|yearEstablished)|drivers\[\d+\]\.cdlYear)$/;
const heldBox = (record, read) =>
  read === 'applicant.yearsInBusiness' && get(record, read) == null
    ? 'applicant.yearEstablished'
    : read;
// A VIN, a text field, held the same way when it isn't one (W48-02: an 18-character VIN was typed
// into Progressive's 17-character box and refused): the intake's vin.invalid check, its reason
// quoted. Read as normalizeIntake reads it, so a valid VIN written with spaces or dashes fills.
const isVin = (path) => /^(vehicles|trailers)\[\d+\]\.vin$/.test(path ?? '');
// Bare "Other" in requested auto liability limit names no amount (W49-19, matching W45-06 on
// priorInsurance[0].limit): held as Needs you quoting the raw text instead of failing option.no-match.
const OTHER_LIMIT = /^other$/i;
const isOtherAutoLimit = (path, value) =>
  path === 'coverage.autoLiabLimit' && OTHER_LIMIT.test(String(value ?? '').trim());
/** @param {string | string[]} kind  the schema kind of the field (fieldInfo) @param {unknown} value @param {string | null} path  the record path it was read from @returns {string | null} what the value should be, when it is not that */
function unreadable(kind, value, path) {
  if (value === null || value === undefined || value === '') return null;
  if (isVin(path)) return vinUnreadable(value);
  if (isOtherAutoLimit(path, value)) return 'a liability limit';
  if (YEAR_BOX.test(path ?? '')) return yearUnreadable(path, value);
  return UNREADABLE[String(kind)]?.(value) ?? null;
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
    try {
      onRuleError?.(error, {
        carrier: carrier?.id ?? null,
        concept: rule.concept ?? null,
        q: rule.q ?? null,
        name: rule.name ?? rule.path ?? null,
      });
    } catch {
      /* telling never breaks the plan */
    }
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
    if (rule.repeat)
      return (record[rule.repeat] ?? []).map((_, index) => ({
        rule,
        active: { ...active, [rule.repeat]: index },
      }));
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
        ...record.vehicles.map((_, index) => ({
          rule,
          active: { ...active, vehicles: index },
          activeVehicle: index === (active.vehicles ?? 0),
          unit: 'vehicles',
        })),
        ...(rule.trailers
          ? (record.trailers ?? []).map((_, index) => ({
              rule,
              active: { ...active, trailers: index },
              activeVehicle: false,
              unit: 'trailers',
            }))
          : []),
      ];
    }
    if (scope === 'trailer') {
      return (record.trailers ?? []).map((_, index) => ({
        rule,
        active: { ...active, trailers: index },
        activeVehicle: index === (active.trailers ?? 0),
      }));
    }
    return { rule, active };
  }
  return expanded.map(
    /** @returns {FieldStep} */ (
      { rule, active, activeVehicle = null, unit = null, expansionFailed = false },
      id,
    ) => {
      // A flag, not the thrown value: a rule may throw null or 0.
      if (expansionFailed) return ruleErrorStep(rule, active, id);
      try {
        return stepOf(rule, active, activeVehicle, unit, id);
      } catch (thrown) {
        failed(rule, thrown);
        return ruleErrorStep(rule, active, id);
      }
    },
  );
  // The step of a rule that threw: built from the rule's fixed fields only (each function left out),
  // so the page kit still finds its question, with no answer, the agent's, and no overlay.
  function ruleErrorStep(rule, active, id) {
    const fixed = Object.fromEntries(
      Object.entries(rule).filter(([, v]) => typeof v !== 'function'),
    );
    let base;
    try {
      base = stepOf(fixed, active, null, null, id, false);
    } catch {
      base = stepOf({ path: rule.path, name: rule.name, q: rule.q }, active, null, null, id, false);
    }
    /** @type {Omit<FieldStep, 'resolution'>} */
    const step = {
      ...base,
      source: typeof rule.source === 'string' ? rule.source : null,
      standard: false,
      reviewRequired: false,
      manualOnly: true,
      value: null,
      from: null,
      warn: null,
      ignore: false,
      verifyOnly: false,
      note: "This answer's rule failed: answer it yourself.",
      ruleError: true,
    };
    return { ...step, resolution: stepResolution(step) };
  }
  function stepOf(rule, active, activeVehicle, unit, id, shape = true) {
    const read = clientValues(record, active, rule);
    const path = rule.path
      ? withIndex(rule.path, active)
      : `${carrier?.id ?? 'carrier'}.q${rule.q ?? id}`;
    const info = rule.path ? fieldInfo(rule.path) : { label: rule.name ?? path, kind: 'text' };
    const name = rule.name ?? info.label;
    const kind = read(rule.kind) ?? info.kind;
    // A rule with a path and no computed value reads the intake; the rest declare their source.
    // A rule's source may depend on the record (a TNI standard when the intake is silent, derived
    // when it answers).
    let source = read(rule.source) ?? (rule.path && rule.value === undefined ? 'intake' : null);
    // A fact or attestation the intake doesn't supply is the agent's: never filled, whatever the
    // rule's value says, with the rule's note or a plain one.
    const agents = AGENT_SOURCES.includes(source);
    const ruleNote = read(rule.note, null);
    const note = agents
      ? (ruleNote ?? `${name} isn't on the intake: answer it yourself.`)
      : ruleNote;
    let standard = source === 'standard';
    const ruleWarn = read(rule.warn, null);
    let value = note ? null : rule.value ? rule.value(record, active) : get(record, path);
    const ignore = !!read(rule.ignore);
    const verifyOnly = !!read(rule.verifyOnly);
    // An intake value its field can't hold (UNREADABLE above) is the agent's, never filled. A step
    // that only checks the page against it, or leaves the page's answer, is left as it is.
    // Derived date steps (owner DOB on Progressive/AmWINS/GEICO, PA driver DOB) read the intake's
    // dob too, so an unreadable date flagged `dob.invalid` is held here quoting the raw text
    // instead of typed to fail `answer.cleared` (W49-20). Bare "Other" on coverage.autoLiabLimit
    // is held the same way if set on the record (W49-19).
    const rulePath = rule.path ? path : null;
    const checkUnreadable =
      !note &&
      !ignore &&
      !verifyOnly &&
      ((source === 'intake' && !rule.value) ||
        ((source === 'intake' || source === 'derived') &&
          (kind === 'date' || isOtherAutoLimit(rulePath, value))));
    const unreadableKind = kind === 'date' ? 'date' : info.kind;
    let unreadableAs = checkUnreadable ? unreadable(unreadableKind, value, rulePath) : null;
    // The intake text a derived answer (or a standard) read from a number box that isn't a number
    // (HELD_READS): quoted, not the answer. Every path the rule read counts, a blank one too.
    let heldText = null;
    if (
      !unreadableAs &&
      (source === 'derived' || standard) &&
      rule.value &&
      !note &&
      !ignore &&
      !verifyOnly
    ) {
      for (const read of readsOf(rule.value, record, active, value, true)) {
        const box = heldBox(record, read);
        const v = get(record, box);
        const as =
          HELD_READS.test(box) && typeof v === 'string'
            ? unreadable(fieldInfo(box).kind, v, box)
            : null;
        if (as) {
          unreadableAs = as;
          heldText = v;
          break;
        }
      }
    }
    // A standard for a blank box isn't the answer when the box holds text: the answer would be derived from it.
    if (heldText != null && standard) {
      source = 'derived';
      standard = false;
    }
    const unreadableNote = !unreadableAs
      ? null
      : heldText != null
        ? `${name}: the intake says "${heldText}", which isn't ${unreadableAs}. Answer it yourself.`
        : isVin(rulePath)
          ? `${name}: the intake's VIN "${value}" ${unreadableAs}, so it isn't typed. Correct it in client details, or type the right VIN yourself.`
          : isOtherAutoLimit(rulePath, value)
            ? `${name}: the intake says "${value}", with no amount. Answer it yourself.`
            : `${name}: the intake says "${value}", which isn't ${unreadableAs}. Answer it yourself.`;
    if (unreadableAs) value = null;
    // A derived answer's evidence: the intake facts its rule read (the panel shows them on the PDF).
    const from =
      source === 'derived' && rule.value && value != null && value !== ''
        ? readsOf(rule.value, record, active, value)
        : null;
    // The agent's, never the AI's: a fact or attestation, or a client fact the intake didn't answer.
    const manualOnly =
      agents ||
      !!unreadableAs ||
      (!!rule.clientFact && (value === null || value === undefined || value === ''));
    const scope = read(rule.scope, null);
    const scopeIndex = read(rule.scopeIndex);
    // Per-vehicle questions repeat once per vehicle, labelled "2021 MERCEDES-BENZ SPRINTER" (a
    // trailer's "2019 Wilson"): the step's unit's year/make/model (and VIN when present on the
    // page) picks its row.
    const v =
      scope === 'vehicle' && unitRows(record)
        ? unit === 'trailers'
          ? record.trailers?.[active.trailers ?? 0]
          : record.vehicles[active.vehicles ?? 0]
        : scope === 'trailer'
          ? record.trailers?.[active.trailers ?? 0]
          : null;
    const vehicleHint = v
      ? [v.year, v.make, v.model]
          .filter(Boolean)
          .map((x) =>
            String(x)
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, ' ')
              .trim(),
          )
          .filter((x) => x.length >= 2)
      : null;
    const rawVehicleId = v?.vin
      ? String(v.vin)
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
      : '';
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
      allowMissingRef: !!rule.allowMissingRef,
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
      waitFor: read(rule.waitFor) ?? null,
      // one field each for steps of a question repeated in several groups.
      each: !!rule.each,
      // Never "needs you" when empty (middle initial, suffix, DBA).
      optional: !!rule.optional,
      // The registered business names a USDOT lookup offers (checked against the intake).
      registeredName: !!rule.registeredName,
      // A question of a coverage section the carrier declares (`sections`: Progressive's cargo, general
      // liability and trailer interchange): of its open section, or its limit (`part`).
      section: rule.section ? { id: rule.section.id, part: rule.section.part } : null,
      selector: rule.repeatSelector ? rule.repeatSelector(record, active) : (rule.selector ?? null),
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
        const raw = read(rule.replace);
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
      orMost: rule.orMost
        ? {
            count: rule.orMost.count,
            one: rule.orMost.one ?? null,
            after: rule.orMost.after,
            name: rule.orMost.name,
          }
        : null,
      // May fill its field while it isn't on screen (an earlier step's question added later).
      hidden: !!rule.hidden,
      // One question asked as several boxes (AmWINS' auto symbols 1 to 9): the panel lists it once,
      // with the boxes ticked.
      group: rule.group ?? null,
      // An ignored field the page fills itself (a lookup): flagged only if it stays empty.
      emptyNote: read(rule.emptyNote, null),
      // A default the agent should confirm: filled, but marked yellow with this note.
      warn: standard && reviewNote ? [reviewNote, ruleWarn].filter(Boolean).join(' ') : ruleWarn,
      summaryAfter: read(rule.summaryAfter, null),
      choiceAliases: read(rule.choiceAliases, []),
      // The option must read as the answer (or an alias) or begin with it; one only mentioning it
      // further on is never picked (Progressive's business type lists: "Auto Hauler (For Hire Trucking)").
      matchStart: !!rule.matchStart,
      matchExact: !!rule.matchExact,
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
      unit: v
        ? {
            list: scope === 'trailer' ? 'trailers' : 'vehicles',
            index: (scope === 'trailer' ? active.trailers : active.vehicles) ?? 0,
            name: [v.year, v.make, v.model].filter(Boolean).join(' '),
          }
        : null,
      businessNames: rule.businessNames ? rule.businessNames(record, active) : null,
      // Words the question's own text must show for the answer to be given (GEICO's USDOT record:
      // the intake's house number, street and ZIP, W43-24), and the note when it doesn't.
      labelHas: rule.labelHas ? rule.labelHas(record, active) : null,
      labelNote: rule.labelNote ?? null,
      // Answered only when one of these holds: a list, its own or another question's (`path`),
      // offers a limit or none (GEICO's Basic PIP reads Medical Payments'), with the first one's
      // `value` if it has one; otherwise the agent's, with the note.
      onlyIf: onlyIfOf(read(rule.onlyIf)),
      onlyNote: rule.onlyNote ?? null,
      // A list without the answer, which no helper shows later: the agent's at once, with this note.
      unofferedNote: read(rule.unofferedNote, null),
      // The rules (`q`) whose answer on the same unit the page needs before it offers this one
      // (GEICO's collision, rental and road service behind comprehensive): pagekit holds it meanwhile.
      needs: rule.needs?.length ? [...rule.needs] : null,
      // What an address box gets when the page offers no suggestion (e.g. just the street).
      fallback: read(rule.fallback, null),
      // An address the page already shows agrees only with the intake's house number (GEICO fills
      // the street from its USDOT record).
      checkNumber: !!rule.checkNumber,
      // Type-ahead lists: what to type (the value is what the chosen result must contain).
      search: read(rule.search, null),
      withOption: read(rule.withOption, null),
      value: value === undefined || value === '' ? null : value,
      from: from?.length ? from : null,
      // Its answer reads a record path the agent set or corrected in the panel (its own path, or one
      // a derived answer was worked out from): the agent's value, not the parser's, for the log.
      // A TNI standard (a fallback where the agent cleared the value, say) is never theirs (CodeRabbit on #480).
      ...(!standard && agentSet.size && [path, ...(from ?? [])].some((p) => agentSet.has(p))
        ? { edited: true }
        : {}),
      // Which row of a repeated question is this unit's: the one holding a control matching
      // `selector` that reads as the unit's `value` (AmWINS' vehicle rows by their VIN). The path
      // is resolved for the unit so the page kit can name it ("vehicle 2"); never its position.
      witness: rule.witness
        ? {
            selector: rule.witness.selector,
            path: withIndex(rule.witness.path, active),
            value: get(record, withIndex(rule.witness.path, active)) ?? null,
          }
        : null,
    };
    // A plugged-in overlay may change the step; its resolution then follows the step it returns.
    const shaped = overlay && shape ? overlay(step, rule, { record, carrier, active }) : step;
    // The answer, how it was decided, why, and what it needs, from the fields above (resolution.js).
    return { ...shaped, resolution: stepResolution(shaped) };
  }
}
