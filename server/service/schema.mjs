// agent defaults: everything about them is in that module (removal steps at its top).
import {
  AGENT_DEFAULT_FIELDS,
  AGENT_DEFAULT_RUN_FIELDS,
  AGENT_DEFAULT_SOURCE,
} from '../agent-defaults.mjs';
import {
  COMMON,
  EVENT_FIELDS as SHARED_FIELDS,
  ID_LIKE,
  LIMIT,
  PROFILE_UNITS,
  SCHEMA_VERSION,
} from '../../src/usage-schema.js';

// The event contract (event types, the fields each keeps, the schema's version) is shared with the
// extension: src/usage-schema.js, which the image copies. A copy here, so agent defaults can add
// their fields (agent_settings, fill_run and fill_error) without changing the shared lists.
export { COMMON, SCHEMA_VERSION };
/** @type {Record<string, string[]>} */
export const EVENT_FIELDS = Object.fromEntries(
  Object.entries(SHARED_FIELDS).map(([type, fields]) => [type, [...fields]]),
);
// Why Luna or Decisions left a question (src/ai/luna.js and src/ai/decisions.js leaveWhy).
export const AI_LEAVE_WHY = [
  'restricted',
  'missing',
  'conflict',
  'chose',
  'noSource',
  'unverified',
  'tooLarge',
  'lowConfidence',
];
for (const [type, fields] of Object.entries(AGENT_DEFAULT_FIELDS))
  EVENT_FIELDS[type].push(...fields);

// A quote summary's shape (quote_summary, src/usage-schema.js): its own keys only, text and lists
// bounded, so nothing else rides in it. One out of its shape is refused whole, not trimmed: a
// summary with rows taken out would say the quote held less than it did.
export const sText = (max) => (v) => typeof v === 'string' && v.length <= max;
export const sTextOrNull = (max) => (v) => v === null || sText(max)(v);
const sCount = (v) => Number.isSafeInteger(v) && v >= 0 && v <= 100_000;
export const sListOf = (max, item) => (v) => Array.isArray(v) && v.length <= max && v.every(item);
const sShaped = (fields) => (v) =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).every((k) => Object.hasOwn(fields, k)) &&
  Object.entries(fields).every(([k, ok]) => (v[k] === undefined && ok.optional) || ok(v[k]));
const sOptional = (ok) => Object.assign((v) => ok(v), { optional: true });
const SUMMARY_ROW = sShaped({
  label: sText(300),
  value: sText(500),
  source: sText(20),
  sourceSaid: sText(80),
  note: sTextOrNull(500),
  carrier: sOptional(sText(80)),
  page: sOptional(sText(200)),
});
export const SUMMARY_SHAPE = sShaped({
  client: sShaped({ name: sText(200), fileName: sTextOrNull(200), state: sTextOrNull(40) }),
  at: sText(40),
  version: sText(20),
  carriers: sListOf(
    20,
    sShaped({
      id: sText(20),
      name: sText(80),
      practice: (v) => typeof v === 'boolean',
      pages: sListOf(
        200,
        sShaped({
          title: sText(200),
          at: sText(40),
          said: sTextOrNull(500),
          counts: sListOf(20, sShaped({ source: sText(20), sourceSaid: sText(80), n: sCount })),
          rows: sListOf(500, SUMMARY_ROW),
        }),
      ),
    }),
  ),
  overrides: sListOf(
    2000,
    sShaped({
      kind: sText(20),
      carrier: sTextOrNull(80),
      page: sTextOrNull(200),
      label: sText(300),
      value: sText(500),
      said: sText(200),
    }),
  ),
  ai: sListOf(2000, SUMMARY_ROW),
  marked: sListOf(2000, SUMMARY_ROW),
  open: sCount,
  answers: sCount,
});
// A problem report's kinds, as the panel's list offers them (usage-panel.js PROBLEM_KINDS; LEARN-14).
export const PROBLEM_KINDS = ['wrong-answer', 'stuck', 'missing-question', 'slow', 'other'];

// The run-identity fields (audit 2026-10-08, finding 7; Contract 1): their exact shapes, since a
// review joins events by them. An event with one of these present but malformed is refused, not
// trimmed: a wrong run id or rules hash would join the wrong events.
const SETTINGS_KEYS = ['autoAdvance', 'autoFollowUps', 'autoPages', 'overwrite'];
// A fill's waits by what they were for (FillRunWaits in types.js, src/usage.js waitSummary; audit
// 2026-11-07, REC-09): at most 12 kinds, each named in lowercase words, with whole, non-negative
// counts and ms, its limits within its count and its slack within its ms. Anything else is dropped
// and named.
const WAIT_COUNTS = ['n', 'ms', 'limit', 'slack'];
export const fillWaits = (v) =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).length > 0 &&
  Object.keys(v).length <= 12 &&
  Object.entries(v).every(
    ([why, w]) =>
      /^[a-z-]{1,20}$/.test(why) &&
      !!w &&
      typeof w === 'object' &&
      !Array.isArray(w) &&
      Object.keys(w).length === WAIT_COUNTS.length &&
      WAIT_COUNTS.every((k) => Number.isSafeInteger(w[k]) && w[k] >= 0 && w[k] <= 86_400_000) &&
      w.n > 0 &&
      w.limit <= w.n &&
      w.slack <= w.ms,
  );

// A fill's ambiguous Continue (AmbiguousContinue in types.js; src/usage.js ambiguousContinue): counts and one flag.
export const ambiguousContinue = (v) =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).length === 5 &&
  ['n', 'dialog', 'form', 'pair'].every(
    (k) => Number.isSafeInteger(v[k]) && v[k] >= 0 && v[k] <= 50,
  ) &&
  v.n >= 2 &&
  typeof v.clickedDialog === 'boolean';

export const RUN_FIELDS = {
  run: (v) => typeof v === 'string' && /^[\w-]{8,64}$/.test(v),
  rules: (v) => typeof v === 'string' && /^[0-9a-f]{6,16}$/.test(v),
  // One carrier's own fingerprint (src/usage.js carrierRuleFiles; audit 2026-11-07, CARR-14).
  carrierRules: (v) => typeof v === 'string' && /^[0-9a-f]{6,16}$/.test(v),
  settings: (v) =>
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.keys(v).length === SETTINGS_KEYS.length &&
    SETTINGS_KEYS.every((k) => typeof v[k] === 'boolean'),
  step: (v) => typeof v === 'string' && v.length <= 120,
  // agent defaults: the fingerprint of the defaults a fill ran with.
  ...AGENT_DEFAULT_RUN_FIELDS,
};

// A fill's timeline (TimelineEvent in types.js; src/kit/trace.js): the kit's waits, presses and
// answers, value free, its texts redacted by the panel (audit 2026-11-07, ENG-07).
const TIMELINE_TEXT = {
  what: 20,
  why: 40,
  ended: 20,
  button: 60,
  how: 10,
  key: 256,
  label: 120,
  kind: 30,
};
const TIMELINE_NUMBER = ['at', 'ms'];
const TIMELINE_FLAG = ['ok', 'on'];
const TIMELINE_WHAT = ['wait', 'press', 'answer', 'run'];
export function validTimeline(v) {
  return (
    Array.isArray(v) &&
    v.length <= 40 &&
    v.every(
      (e) =>
        !!e &&
        typeof e === 'object' &&
        !Array.isArray(e) &&
        TIMELINE_WHAT.includes(e.what) &&
        Number.isFinite(e.at) &&
        Object.entries(e).every(([k, x]) =>
          Object.hasOwn(TIMELINE_TEXT, k)
            ? x === null || (typeof x === 'string' && x.length <= TIMELINE_TEXT[k])
            : TIMELINE_NUMBER.includes(k)
              ? Number.isFinite(x)
              : TIMELINE_FLAG.includes(k)
                ? typeof x === 'boolean'
                : k === 'held' &&
                  Array.isArray(x) &&
                  x.length <= 4 &&
                  x.every((h) => typeof h === 'string' && h.length <= 20),
        ),
    )
  );
}

// The common fields' shapes (audit 2026-11-07, SRV-07), as the extension stamps them (log() in
// sidepanel/usage-log.js, the panel's pageOf): reviews group, join and order events by them, so an
// event with one out of its shape is refused, like a malformed run id, never stored with it or
// trimmed. null (no intake loaded, no carrier tab) is allowed for all but t. t: an ISO time in UTC,
// from 2025 to 30 days ahead of the server's clock (queued and re-uploaded events are older; a
// computer's clock may run a little ahead). agent: initials as typed (letters, digits, space, . '
// -; at most 12, the request's own limit). session: a UUID (startSession). intakeId: the intake
// PDF's SHA-256 (intakeSummary). carrier: a carrier id's shape (lowercase, at most 20), so a new
// carrier needs no server change. page: a page name or path (letters, digits and _ . : / ~ % + ( ) , -
// and space; at most 200). v: the extension's version number, or `dev` outside Chrome.
const EARLIEST_T = Date.parse('2025-01-01T00:00:00Z');
const T_AHEAD_MS = 30 * 24 * 60 * 60 * 1000;
export const orNull = (test) => (v) => v === null || (typeof v === 'string' && test.test(v));
export const COMMON_SHAPES = {
  // Date.parse rolls an impossible date or time over (2025-02-30 is March 2, 24:00 the next day):
  // the time it reads must write back as the same date and time.
  t: (v, now = Date.now()) =>
    typeof v === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(v) &&
    Date.parse(v) >= EARLIEST_T &&
    Date.parse(v) <= now + T_AHEAD_MS &&
    new Date(Date.parse(v)).toISOString().slice(0, 19) === v.slice(0, 19),
  agent: orNull(/^[\p{L}\p{N} .'-]{1,12}$/u),
  session: orNull(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
  intakeId: orNull(/^[0-9a-f]{64}$/),
  carrier: orNull(/^[a-z][a-z0-9-]{0,19}$/),
  page: orNull(/^[\w .:/~%+(),-]{0,200}$/),
  v: orNull(/^(\d{1,4}(\.\d{1,6}){0,3}|dev)$/),
};
export const COMMON_SAID = {
  agent: 'agent initials',
  session: 'session id',
  intakeId: 'intake fingerprint',
  carrier: 'carrier id',
  page: 'page name',
  v: 'version',
};

// Where a filled answer came from: the rules' sources (SOURCES in src/plan.js), and, for agent
// defaults, a TNI standard the agent replaced with their own default.
export const FIELD_SOURCES = [
  'intake',
  'derived',
  'standard',
  'fact',
  'attestation',
  AGENT_DEFAULT_SOURCE,
];

// The business profile (intake_profile): no name, number, address, date of birth or VIN, and every
// value in its exact shape. A yes/no is true, false or null (unanswered, never No); a dollar amount
// is whole; USDOT, MC and FEIN are `given` (a valid number), `other` (something else written:
// "Pending", "Applied for") or `blank`. Text is bounded and never holds what could identify the
// client (ID_LIKE: an @; a date with /, - or . between its parts; seven or more digits, even with
// spaces, dashes, dots, slashes or brackets between them, as in a phone, SSN, licence or policy
// number; five digits in a row; a word of eight or more letters and digits mixed, as in a VIN). A
// limit may also be a limit as written (LIMIT: $1M CSL, $1,000,000, 1000000, $1M/$2M, 25/50/25,
// State Minimum), which can hold such digits. Both tests are the shared contract's
// (src/usage-schema.js), which src/usage.js applies before sending.
// A value that isn't in its shape is left out and its group named in `dropped`; a group that isn't
// the right kind of object or list is dropped whole.
export { ID_LIKE, LIMIT, PROFILE_UNITS };
const yesNo = (v) => v === null || typeof v === 'boolean';
export const whole = (min, max) => (v) =>
  v === null || (Number.isSafeInteger(v) && v >= min && v <= max);
const text = (max) => (v) =>
  v === null || (typeof v === 'string' && v.length > 0 && v.length <= max && !ID_LIKE.test(v));
const limit = (max) => (v) =>
  v === null ||
  (typeof v === 'string' && v.length > 0 && v.length <= max && (LIMIT.test(v) || !ID_LIKE.test(v)));
const oneOf =
  (...values) =>
  (v) =>
    v === null || values.includes(v);
const usState = (v) => v === null || (typeof v === 'string' && /^[A-Z]{2}$/.test(v));
const dollars = whole(0, 99_999_999);
const year = whole(1900, 2100);
const given = oneOf('given', 'other', 'blank');
const UNIT = { type: text(40), year, make: text(40), model: text(40), value: dollars };
export const PROFILE = {
  business: {
    state: usState,
    businessClass: text(80),
    dot: given,
    mc: given,
    fein: given,
    dotWithin60Days: yesNo,
    yearsInBusiness: whole(0, 200),
    yearsExperience: whole(0, 100),
    ownerDrives: yesNo,
  },
  operations: {
    whatHaul: text(120),
    radius: text(40),
    radiusMiles: whole(0, 10_000),
    vehicleOwnership: text(40),
    personalUse: yesNo,
    usesEld: yesNo,
    eldBrand: text(60),
    needSr22: yesNo,
    filingsRequired: yesNo,
    filingsWhich: text(60),
    hazmat: yesNo,
    hazPlacard: yesNo,
    movingState: yesNo,
    teamDriving: yesNo,
    canadaLoads: yesNo,
    equipVehicle: dollars,
  },
  vehicles: [UNIT],
  trailers: [UNIT],
  trailerInfo: {
    ownership: text(40),
    hitch: text(40),
    interchange: yesNo,
    interchangeLimit: dollars,
    equipTrailer: dollars,
  },
  drivers: [
    {
      age: whole(0, 120),
      licenseState: usState,
      cdl: yesNo,
      cdlYear: year,
      excluded: yesNo,
      maritalStatus: text(30),
      gender: oneOf('MALE', 'FEMALE'),
    },
  ],
  coverage: {
    autoLiability: text(20),
    autoLiabLimit: limit(40),
    cargo: yesNo,
    cargoLimit: dollars,
    cargoDeductible: dollars,
    gl: yesNo,
    hasGl: yesNo,
    glLimit: limit(40),
    reeferBreakdown: yesNo,
    ntl: yesNo,
  },
  priorInsurance: [
    {
      type: text(40),
      carrier: text(60),
      limit: limit(40),
      expires: (v) =>
        v === null || v === 'none' || (typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)),
    },
  ],
  hasClaims: yesNo,
};

// A profile value kept in its shape: { value, trimmed } (trimmed: something inside wasn't in its
// shape and was left out), or null when it isn't the right kind of object or list at all.
export function keepShape(v, spec) {
  if (typeof spec === 'function') return spec(v) ? { value: v, trimmed: false } : null;
  if (Array.isArray(spec)) {
    if (!Array.isArray(v) || v.length > PROFILE_UNITS) return null;
    const items = v.map((x) => keepShape(x, spec[0]));
    return items.includes(null)
      ? null
      : { value: items.map((x) => x.value), trimmed: items.some((x) => x.trimmed) };
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const value = {};
  for (const [k, x] of Object.entries(v)) if (Object.hasOwn(spec, k) && spec[k](x)) value[k] = x;
  return { value, trimmed: Object.keys(value).length !== Object.keys(v).length };
}
