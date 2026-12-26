// @ts-check
// Usage log: what agents do with the extension, recorded so the mappings and rules can be
// improved from real quotes. Recorded without client data:
//  - the intake is identified by a SHA-256 fingerprint of the PDF, never by name or file name;
//  - warnings are logged by code, not by their text (which quotes client details);
//  - dropdown/radio choices are logged as option text (client names redacted); a combo box's
//    value only when it's one of the combo's known options, since the box also takes typed text;
//  - text typed into boxes is never logged. It is compared with the intake on this computer and
//    only the result is kept ("matches drivers[0].dob", "same as autofill except formatting").

import { toDate, toMoney } from './shared/parse.js';
import { noPriorInsurance } from './util.js';
import { isStandard, resolutionOf } from './resolution.js';
import { hasPrivateOptions, redactionPattern, sanitizeFieldLabel, scrubPatterns } from './redaction.js';
import { ID_LIKE, LIMIT, PROFILE_UNITS } from './usage-schema.js';
import { CARRIERS } from './carriers.js';
import { RENAME_SHAPE_MAX, isRenameShape } from './kit/rename-shape.js';

// Max dropdown options kept on a fill_field event (matches page_layout's CAPTURE_OPTIONS so
// 1,600-option controls such as GEICO GivePrimaryBusinessDescription stay well under MAX_EVENT_BYTES).
export const FILL_FIELD_OPTIONS = 250;


// A fill's waits by what they were for, summed over its frames (each frame's report's `waits`):
// at most WAIT_KINDS kinds, each { n, ms, limit, slack } in whole numbers; null when it had none.
const WAIT_KINDS = 12;
/**
 * @param {Partial<FillReport>[]} frames
 * @returns {FillRunWaits | null}
 */
export function waitSummary(frames) {
  /** @type {FillRunWaits} */
  const out = {};
  for (const f of frames) {
    for (const [why, w] of Object.entries(f?.waits ?? {})) {
      if (!/^[a-z-]{1,20}$/.test(why) || !w || !['n', 'ms', 'limit', 'slack'].every((k) => Number.isSafeInteger(w[k]) && w[k] >= 0)) continue;
      const t = out[why] ?? (Object.keys(out).length < WAIT_KINDS ? (out[why] = { n: 0, ms: 0, limit: 0, slack: 0 }) : null);
      if (!t) continue;
      t.n += w.n; t.ms += w.ms; t.limit += w.limit; t.slack += w.slack;
    }
  }
  return Object.keys(out).length ? out : null;
}

// The Continue a fill pressed had another separate button reading as Continue: the frame's counts
// and flags (pagekit advanceAmbiguity), rebuilt from numbers and one boolean so nothing else passes;
// null when no frame says so. The server keeps the same shape (server/index.mjs ambiguousContinue).
/**
 * @param {Partial<FillReport>[]} frames
 * @returns {AmbiguousContinue | null}
 */
export function ambiguousContinue(frames) {
  for (const f of frames) {
    const a = f?.ambiguousContinue;
    if (!a || !['n', 'dialog', 'form', 'pair'].every((k) => Number.isSafeInteger(a[k]) && a[k] >= 0 && a[k] <= 50) || a.n < 2 || typeof a.clickedDialog !== 'boolean') continue;
    return { n: a.n, dialog: a.dialog, form: a.form, pair: a.pair, clickedDialog: a.clickedDialog };
  }
  return null;
}

/** @import { AgentSettingsEvent, AmbiguousContinue, CheckDismissedEvent, ClientErrorEvent, ClientRecord, FieldChangeEvent, FillFieldEvent, FillItem, FillReport, FillRunWaits, IntakeProfileEvent, IntakeResult, IntakeSummary, PlanStep, TimelineEvent, UsageEvent } from '../types.js' */

export const LOG_KEY = 'usageLog';
export const MAX_EVENTS = 20000;

export async function sha256Hex(data) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// What kind of intake this was, without anything that identifies the client.
/**
 * @param {Uint8Array} pdfBytes
 * @param {Record<string, string | boolean>} raw  the PDF's form fields (readIntakeFields)
 * @param {IntakeResult} result  normalizeIntake's, for a TNI intake
 * @returns {Promise<IntakeSummary>}
 */
export async function intakeSummary(pdfBytes, raw, result) {
  const { record, warnings, stats } = result;
  return {
    intakeId: await sha256Hex(pdfBytes),
    // Changes when TNI edits the intake form's fields.
    formVersion: (await sha256Hex(Object.keys(raw).sort().join('|'))).slice(0, 16),
    answers: stats.filled,
    state: record.garaging?.state ?? null,
    businessClass: record.operations?.businessClass ?? null,
    vehicleTypes: [...new Set(record.vehicles.map((v) => v.type).filter(Boolean))],
    counts: { drivers: record.drivers.length, vehicles: record.vehicles.length, trailers: record.trailers.length },
    coverages: Object.entries(record.coverage).filter(([, v]) => v === true || v === 'Yes').map(([k]) => k),
    warnings: warnings.map((w) => ({ code: w.code, path: w.path, level: w.level })),
  };
}

// What the client's business looks like, without names, numbers or addresses (intake_profile, for
// TNI's analysis of its quoting): no name, contact, address, identification number, date of birth,
// VIN or plate. It is pseudonymous, not anonymous: state, fleet and years together can still point
// to one carrier. Where an identifier matters, a fact about it instead: whether a USDOT, MC or FEIN
// number was given (`given`: a valid one; `other`: something else written, such as "Pending"), a
// driver's age on `today`, the month a policy expires. A yes/no keeps null (unanswered, never No).
// Gender is the panel's (the intake doesn't ask it): null is not set, filled Male by TNI's
// standard. The intake's own words (what they haul, makes and models, the insurer) are redacted like
// a label, the intake's VINs however they are spaced, and anything that could identify the client
// becomes # (ID_LIKE: an @; a date with /, - or . between its parts; seven or more digits, even with
// spaces, dashes, dots, slashes or brackets between them, as in a phone, SSN, licence or policy
// number; five digits in a row; a word of eight or more letters and digits mixed, as in a VIN). A
// limit as written is kept as it is (LIMIT: $1M CSL, $1,000,000, 1000000, 25/50/25). ID_LIKE, LIMIT
// and PROFILE_UNITS are the event contract's (src/usage-schema.js), which the server shares; it
// keeps each value only in its shape (PROFILE in server/index.mjs).
export { ID_LIKE, LIMIT, PROFILE_UNITS };
// ID_LIKE's parts, to replace each with # (an @ takes its whole word).
const ID_PARTS = /\S*@\S*|\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}|\d(?:[\s()./-]{0,2}\d){6,}|\d{5,}|\b(?=[a-z]*\d)(?=\d*[a-z])[a-z\d]{8,}\b/gi;
const MAX_DOLLARS = 99_999_999;
const yesNo = (v) => (typeof v === 'boolean' ? v : null);
// USDOT and MC as normalizeIntake keeps a valid one (digits, not all zero); FEIN 12-3456789.
const idFact = (v, valid) => { const s = String(v ?? '').trim(); return !s ? 'blank' : valid.test(s) ? 'given' : 'other'; };
const DOT_OR_MC = /^(?=\d*[1-9])\d{1,8}$/;
const FEIN = /^\d{2}-?\d{7}$/;
const whole = (v, min, max) => (typeof v === 'number' && Number.isFinite(v) && Math.round(v) >= min && Math.round(v) <= max ? Math.round(v) : null);
const usState = (v) => { const s = String(v ?? '').trim().toUpperCase(); return /^[A-Z]{2}$/.test(s) ? s : null; };
// First 3 digits of a 5-digit (or ZIP+4) US ZIP code for regional rating territory (maintainer, 2026-12-25).
const usZip3 = (v) => { const m = /^\s*(\d{3})\d{2}(?:-\d{4})?\s*$/.exec(String(v ?? '')); return m ? m[1] : null; };
// A real calendar date only (toDate): "13/01/2026" is no date, so no month.
const MDY = /^(\d{2})\/(\d{2})\/(\d{4})$/;
function ageOn(dob, today) {
  const m = MDY.exec(toDate(dob) ?? '');
  if (!m) return null;
  const [month, day, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const birthdayPassed = today.getMonth() + 1 > month || (today.getMonth() + 1 === month && today.getDate() >= day);
  return whole(today.getFullYear() - year - (birthdayPassed ? 0 : 1), 0, 120);
}
const monthOf = (date) => { const m = MDY.exec(toDate(date) ?? ''); return m ? `${m[3]}-${m[1]}` : null; };
// The intake's own VINs written with spaces or dashes ("1FUJ GLDR 0CLB P8834"), which the redactor,
// matching them as written, would miss.
const looseVin = (vin) => new RegExp(String(vin).replace(/[\s-]/g, '').split('').join('[\\s-]*'), 'gi');

/**
 * @param {ClientRecord} record
 * @param {{ redact?: (s: string) => string, today?: Date }} [opts]
 * @returns {IntakeProfileEvent}
 */
export function intakeProfile(record, { redact = (s) => s, today = new Date() } = {}) {
  const r = record ?? {};
  const a = r.applicant ?? {};
  const o = r.operations ?? {};
  const t = r.trailerInfo ?? {};
  const c = r.coverage ?? {};
  const vins = [...(r.vehicles ?? []), ...(r.trailers ?? [])].map((u) => String(u?.vin ?? '').replace(/[\s-]/g, ''))
    .filter((v) => /^[a-z\d]{11,17}$/i.test(v)).map(looseVin);
  const words = (v, max) => {
    if (v == null || typeof v === 'object') return null;
    const s = redact(vins.reduce((acc, re) => acc.replace(re, '#'), String(v))).replace(ID_PARTS, '#').replace(/\s+/g, ' ').trim().slice(0, max).trim();
    return /[a-z\d]/i.test(s.replace(/#/g, '')) && !ID_LIKE.test(s) ? s : null;
  };
  // A limit as written ($1M CSL, 25/50/25), else words like any other text.
  const limit = (v, max) => {
    const s = v == null || typeof v === 'object' ? '' : redact(String(v)).replace(/\s+/g, ' ').trim();
    return s && s.length <= max && LIMIT.test(s) ? s : words(v, max);
  };
  const dollars = (v) => whole(v, 0, MAX_DOLLARS);
  const year = (v) => whole(v, 1900, 2100);
  const unit = (u) => ({ type: words(u.type, 40), year: year(u.year), make: words(u.make, 40), model: words(u.model, 40), value: dollars(u.value) });
  const list = (k) => (Array.isArray(r[k]) ? r[k].slice(0, PROFILE_UNITS) : []);
  return {
    type: 'intake_profile',
    business: {
      state: usState(r.garaging?.state), zip3: usZip3(r.garaging?.zip), businessClass: words(o.businessClass, 80), dot: idFact(a.dot, DOT_OR_MC), mc: idFact(a.mc, DOT_OR_MC), fein: idFact(a.fein, FEIN),
      dotWithin60Days: yesNo(a.mcDotWithin60Days), yearsInBusiness: whole(a.yearsInBusiness, 0, 200), yearsExperience: whole(a.yearsExperience, 0, 100),
      ownerDrives: yesNo(a.ownerDrives),
    },
    operations: {
      whatHaul: words(o.whatHaul, 120), radius: words(o.radius, 40), radiusMiles: whole(o.radiusMiles, 0, 10_000), vehicleOwnership: words(o.vehicleOwnership, 40),
      personalUse: yesNo(o.personalUse), usesEld: yesNo(o.usesEld), eldBrand: words(o.eldBrand, 60), needSr22: yesNo(o.needSr22),
      filingsRequired: yesNo(o.filingsRequired), filingsWhich: words(o.filingsWhich, 60), hazmat: yesNo(o.hazmat), hazPlacard: yesNo(o.hazPlacard),
      movingState: yesNo(o.movingState), teamDriving: yesNo(o.teamDriving), canadaLoads: yesNo(o.canadaLoads), equipVehicle: dollars(o.equipVehicle),
    },
    vehicles: list('vehicles').map(unit),
    trailers: list('trailers').map(unit),
    trailerInfo: {
      ownership: words(t.ownership, 40), hitch: words(t.hitch, 40), interchange: yesNo(t.interchange),
      interchangeLimit: dollars(toMoney(t.interchangeLimit)), equipTrailer: dollars(t.equipTrailer),
    },
    drivers: list('drivers').map((d) => ({
      age: ageOn(d.dob, today), licenseState: usState(d.licenseState), cdl: yesNo(d.cdl), cdlYear: year(d.cdlYear), excluded: yesNo(d.excluded),
      maritalStatus: words(d.maritalStatus, 30), gender: /^f(emale)?$/i.test(String(d.gender ?? '').trim()) ? 'FEMALE' : /^m(ale)?$/i.test(String(d.gender ?? '').trim()) ? 'MALE' : null,
    })),
    coverage: {
      autoLiability: words(c.autoLiability, 20), autoLiabLimit: limit(c.autoLiabLimit, 40), cargo: yesNo(c.cargo), cargoLimit: dollars(c.cargoLimit),
      cargoDeductible: dollars(c.cargoDeductible), gl: yesNo(c.gl), hasGl: yesNo(c.hasGl), glLimit: limit(c.glLimit, 40),
      reeferBreakdown: yesNo(c.reeferBreakdown), ntl: yesNo(c.ntl),
    },
    priorInsurance: list('priorInsurance').map((p) => ({
      type: words(p.type, 40), carrier: words(p.carrier, 60), limit: limit(p.limit, 40), expires: noPriorInsurance(p) ? 'none' : monthOf(p.expiration),
    })),
    hasClaims: yesNo(r.claims?.hasClaims),
  };
}

// ---------------------------------------------------------------------------------------------
// Comparing values without keeping them

const DATE = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function normalizeForMatch(v) {
  const s = String(v ?? '').trim();
  let m = s.match(DATE);
  if (m) return `d${m[3]}${m[1].padStart(2, '0')}${m[2].padStart(2, '0')}`;
  m = s.match(ISO_DATE);
  if (m) return `d${m[1]}${m[2]}${m[3]}`;
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

// "same", "format" (same once spaces/punctuation/case are ignored), "different" or "cleared".
export function compareText(expected, actual) {
  const a = String(expected ?? '').trim();
  const b = String(actual ?? '').trim();
  if (!b) return 'cleared';
  if (a === b) return 'same';
  return normalizeForMatch(a) === normalizeForMatch(b) ? 'format' : 'different';
}

function leaves(obj, prefix = '', out = []) {
  if (obj == null) return out;
  if (Array.isArray(obj)) obj.forEach((v, i) => leaves(v, `${prefix}[${i}]`, out));
  else if (typeof obj === 'object') for (const [k, v] of Object.entries(obj)) leaves(v, prefix ? `${prefix}.${k}` : k, out);
  else if (typeof obj === 'string' || typeof obj === 'number') out.push([prefix, obj]);
  return out;
}

// Which intake fields a typed value equals (after normalizing), e.g. ["drivers[0].dob"].
export function matchIntake(record, typed) {
  const want = normalizeForMatch(typed);
  if (want.length < 3) return [];
  const hits = [];
  for (const [path, value] of leaves(record)) {
    if (path.startsWith('claims.text') || path.startsWith('notes.text')) continue;
    const norm = normalizeForMatch(value);
    if (norm.length >= 3 && norm === want) hits.push(path);
    // Phone and ID numbers are often typed in parts.
    else if (/phone/.test(path) && /^\d{3,4}$/.test(want) && norm.includes(want)) hits.push(`${path}:part`);
  }
  return hits.slice(0, 5);
}


export function redactor(terms) {
  const valid = terms.filter((t) => t && t.length >= 3);
  const patterns = valid.map((term) => redactionPattern(term));
  return (s) => (s == null ? s : patterns.reduce((acc, re) => acc.replace(re, '[client]'), scrubPatterns(String(s))));
}

// ---------------------------------------------------------------------------------------------
// Events

// The computer's system and Chrome's major version, for problems seen on one platform only
// (agents run Windows; the extension is built on a Mac). From navigator.userAgentData where Chrome
// gives it, else the user agent string.
/** @param {Navigator & { userAgentData?: { brands?: { brand: string, version: string }[], platform?: string } }} [nav] */
export function platformOf(nav = globalThis.navigator) {
  const ua = String(nav?.userAgent ?? '');
  const data = nav?.userAgentData;
  const brand = data?.brands?.find((b) => /^(Google Chrome|Chromium)$/.test(b.brand))?.version ?? ua.match(/Chrome\/(\d+)/)?.[1];
  const raw = data?.platform || ua.match(/Windows|Mac OS X|CrOS|Android|Linux/)?.[0] || null;
  const os = { 'Mac OS X': 'macOS', CrOS: 'Chrome OS' }[raw] ?? raw;
  const chrome = Number.parseInt(brand ?? '', 10);
  return { os: os ? String(os).slice(0, 20) : null, chrome: Number.isFinite(chrome) ? chrome : null };
}

// The agent dismissed a "needs you" item (its ×: ignore this question and continue): which
// question, why it needed them (`mark`: needs, failed, check, …), keyed like fill events.
/**
 * @param {{ q?: string | null, key?: string | null, label?: string | null, name?: string, mark?: string | null }} x
 * @param {{ redact?: (s: string) => string, keySalt?: string }} [opts]
 * @returns {CheckDismissedEvent}
 */
export function checkDismissedEvent(x, { redact = (v) => v, keySalt } = {}) {
  return { type: 'check_dismissed', q: x.q ?? null, key: fieldKeyOf(x.key, redact, keySalt), label: redact(sanitizeFieldLabel(tidyLabel(x.label || x.name || ''), x.key)), mark: x.mark ?? null };
}

// The agent's settings, all of them each time (`values`), so the one in force at any moment is the
// last event before it: the filling switches as the panel shows them (defaults: follow-ups and
// Continue and filling on arrival on, replacing answers off), the AI assistant (on unless turned off, applying
// choices automatically, whether a key is set: never the key), and where usage goes (`central`,
// `other`: a test server, `off`). `reason`: intake (loaded), opened (the panel on a saved
// intake) or changed (`changed` names the setting). `defaults`: the agent's own defaults in force
// for the quote ({ id, value | 'ask', carrier? }; [] for TNI's), given once the agent answered.
/**
 * @param {{ serverUrl?: string, autoFollowUps?: boolean, autoAdvance?: boolean, autoPages?: boolean, aiOn?: boolean, lunaAuto?: boolean, lunaNames?: boolean, lunaKey?: string }} [saved]
 * @param {{ overwrite?: boolean, reason?: string, changed?: string, centralServer?: string, defaults?: { id: string, value: number | string, carrier?: string }[] }} [opts]
 * @returns {AgentSettingsEvent}
 */
export function agentSettingsEvent(saved = {}, { overwrite = false, reason, changed, centralServer, defaults } = {}) {
  const url = saved.serverUrl;
  return {
    type: 'agent_settings', reason, ...(changed ? { changed } : {}),
    values: {
      autoFollowUps: saved.autoFollowUps ?? true, autoAdvance: saved.autoAdvance ?? true, autoPages: saved.autoPages ?? true, overwrite: !!overwrite,
      aiOn: saved.aiOn !== false, aiAuto: saved.lunaAuto === true, aiNames: saved.lunaNames !== false, aiKey: !!saved.lunaKey,
      uploads: url === '' ? 'off' : url === undefined || url === centralServer ? 'central' : 'other',
    },
    // The agent's own defaults this quote fills with, once the agent
    // answered whose they are: [] for TNI's.
    ...(defaults ? { defaults } : {}),
  };
}

// An error nothing in the panel caught (an exception, a promise nobody awaited): what it said,
// redacted and bounded, and where in the extension's own files it came from (paths inside the
// extension only, never a page's).
const OWN_FRAME = /chrome-extension:\/\/[^/]+\/([\w./-]+:\d+:\d+)/;
/**
 * @param {any} err
 * @param {{ where?: string, redact?: (s: string) => string }} [opts]
 * @returns {ClientErrorEvent}
 */
export function clientErrorEvent(err, { where, redact = (x) => x } = {}) {
  const message = err?.message ?? (typeof err === 'string' ? err : String(err ?? 'unknown error'));
  const stack = String(err?.stack ?? '').split('\n').map((line) => line.match(OWN_FRAME)?.[1]).filter(Boolean).slice(0, 4);
  return { type: 'client_error', where, error: redact(String(message)).slice(0, 300), ...(stack.length ? { stack } : {}) };
}

// The control, not only its question: a question repeated per vehicle row (`<q>@<row>`, or nested
// `@<row>.<sub-row>`) or a field without a question id keeps its own key, the same one in fill and
// change events. A data-model name (`ref:<name>`, or `picker:<name>` for carrier date pickers) is
// the carrier's, never the client's, and is kept as it is: redacting a name word inside it turned
// HasContinuousCoverage into "HasContinuousCo[client]ge" and split the question (maintainer,
// 2026-10-13: log quality over redaction). Other keys are
// element ids and names, redacted like prose: a client term only as a whole word (owner_Ann), a
// number or multi-word term wherever it appears; a name word run into an id (driverAnn1) stays. A
// redacted key gets a digest under the quote's secret salt, so `owner_<one name>` and
// `owner_<another>` stay two controls and a guessed name can't be checked; without a salt it's
// left out rather than merged with others.
const DATA_MODEL_KEY = /^(?:ref|picker):[\w.]+(?:@\d+(?:\.\d+)*)?$/;
function fieldKeyOf(key, redact, salt) {
  if (!key) return null;
  const raw = String(key);
  if (DATA_MODEL_KEY.test(raw)) return raw;
  const shown = redact(raw);
  if (shown === raw) return raw;
  return salt ? `${shown}#${digest(`${salt}|${raw}`)}` : null;
}

// A fill's timeline (FillReport `timeline`, src/kit/trace.js) as logged: value free as the kit
// keeps it, its questions and button texts redacted like a fill_field's label and its field keys
// like a fill_field's key (audit 2026-11-07, ENG-07).
/**
 * @param {TimelineEvent[] | null | undefined} timeline
 * @param {(s: string) => string} redact
 * @param {string} [keySalt]
 * @returns {TimelineEvent[] | undefined}
 */
export function loggedTimeline(timeline, redact, keySalt) {
  if (!Array.isArray(timeline) || !timeline.length) return undefined;
  return timeline.slice(-40).map((e) => ({
    ...e,
    ...(e.key !== undefined ? { key: fieldKeyOf(e.key, redact, keySalt) } : {}),
    ...(e.label !== undefined ? { label: redact(sanitizeFieldLabel(tidyLabel(String(e.label)), e.key)).slice(0, 120) } : {}),
    ...(e.button !== undefined ? { button: redact(String(e.button)).slice(0, 60) } : {}),
  }));
}

// FNV-1a (32 bits): tells a quote's keys apart; the salt is what keeps it from identifying anyone.
function digest(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

// Values that look typed rather than picked from a list. If the recorder ever mistakes a typed
// box for a dropdown (date pickers look like dropdowns), these still never reach the log.
const LOOKS_TYPED = /\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2}|@|\d{5,}/;

const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
// A question's text as logged: without the page's markup (GEICO's analytics wrapper,
// <span data-qm-encrypt='true'>, reached field changes' labels), on one line, so a fill's and a
// change's label for one field read the same (audit 2026-11-07, LEARN-04). Absent stays absent.
/** @param {string | null | undefined} s */
export const tidyLabel = (s) => (s == null ? s : oneLine(String(s).replace(/<\/?[a-z][^>]*>/gi, '')));

// A combo box (ExtJS) holds whatever is in its box: a pick, or a search the agent typed. Its values
// are choices only when each one is empty or one of the options the fill engine saw for it.
function isComboPick(change, choices) {
  const options = choices?.get(change.key);
  return [change.before, change.after].every((v) => !oneLine(v) || !!options?.has(oneLine(v)));
}

/**
 * Turns one field change seen on the rater page into a log event.
 * @param {{key, q, label, kind, combo?, before, after, agent}} change  from the page recorder (raw
 *   values); combo: a combo box, whose value may be typed text
 * @param {{record, filled: Map, redact: Function, labels?: Map, choices?: Map, keySalt?: string, step?: string}} ctx
 *   filled: field key -> what autofill put there; labels: field key -> question text as the fill
 *   engine read it (more reliable than the recorder's guess); choices: field key -> Set of a combo's
 *   options as the fill engine saw them; keySalt: the session's (see fieldKeyOf); step: the
 *   step of a one-address application (AmWINS, GEICO) the recorder read, one of its names (see knownStep)
 * @returns {FieldChangeEvent}
 */
export function fieldChangeEvent(change, { record, filled, redact, labels, choices, keySalt, step }) {
  const ours = filled.get(change.key) ?? null;
  const typed = hasPrivateOptions(change.key)
    || (change.combo && !isComboPick(change, choices))
    || LOOKS_TYPED.test(redact(change.before ?? '')) || LOOKS_TYPED.test(redact(change.after ?? ''));
  const kind = change.kind !== 'text' && typed ? 'text' : change.kind;
  /** @type {FieldChangeEvent} */
  const base = {
    type: 'field_change',
    q: change.q ?? null,
    key: fieldKeyOf(change.key, redact, keySalt),
    label: redact(sanitizeFieldLabel(tidyLabel(labels?.get(change.key) ?? change.label), change.key)),
    kind,
    by: change.agent ? 'agent' : 'page',
    autofilled: ours ? ours.path : null,
    ...stepOf(step, redact),
  };
  if (kind === 'text') {
    const before = String(change.before ?? '');
    const after = String(change.after ?? '');
    return {
      ...base,
      change: !before ? 'entered' : !after ? 'cleared' : 'edited',
      vsAutofill: ours ? compareText(ours.shown, after) : undefined,
      matchesIntake: after ? matchIntake(record, after) : [],
    };
  }
  // A confirmed combo value is logged as the option's text.
  const [before, after] = change.combo ? [oneLine(change.before), oneLine(change.after)] : [change.before, change.after];
  return {
    ...base,
    from: redact(before) || null,
    to: redact(after) || null,
    vsAutofill: ours ? (ours.shown === after ? 'same' : 'different') : undefined,
  };
}

// The step of a one-address application (AmWINS: Insured Info, Vehicles, …; GEICO: Business Class &
// USDOT, Vehicles, …), whose steps share the page's address: pagekit's `stepKey` (AmWINS' visible
// headings, GEICO's progress bar) on fill events and page layouts, the recorder's reading of the
// same on field changes. Only a heading that is one of the carrier's own step names (`layoutSteps`)
// is sent, as that name: a heading can name the insured, and the tab may still show the previous
// client's quote, whose names the loaded intake's redaction doesn't know (Codex on PR #65). Absent on carriers whose pages have names of their own (audit 2026-10-08).
export const STEP_MAX = 120;
export function knownStep(carrier, headings) {
  const names = Array.isArray(carrier?.layoutSteps) ? carrier.layoutSteps : [];
  for (const part of String(headings ?? '').split(' / ')) {
    const hit = names.find((name) => name.toLowerCase() === oneLine(part).toLowerCase());
    if (hit) return hit;
  }
  return undefined;
}
// Bounded and redacted as well, though a known step name never needs it.
const stepOf = (step, redact) => (step ? { step: redact(String(step)).slice(0, STEP_MAX) } : {});

// The rule files whose code the `rules` fingerprint of a fill run covers (in this order), so a
// review can tell which mappings and defaults a quote was filled with when a version number spans
// several copies (audit 2026-10-08, finding 7). The panel's build works it out from them, without
// their comments or formatting (scripts/lib/rules-fingerprint.mjs); the extension never parses.
// Every module the plan, the record's normalization and the carriers import is here
// (test/usage.test.mjs checks the import graph), since each one changes the answers a fill puts on
// the page.
export const RULE_FILES = ['src/normalize.js', 'src/rules.js', 'src/plan.js', 'src/schema.js', 'src/util.js', 'src/standards.js', 'src/carriers.js', 'src/carriers/progressive.js', 'src/carriers/amwins.js', 'src/carriers/geico.js', 'src/resolution.js', 'src/answers/classes.js', 'src/answers/state.js', 'src/answers/vehicles.js', 'src/answers/insurance.js', 'src/answers/owner.js', 'src/answers/filings.js', 'src/answers/claims.js', 'src/answers/courses.js', 'src/answers/contact.js', 'src/quote-state.js', 'src/states.js', 'src/shared/parse.js', 'src/shared/address.js', 'src/shared/record-paths.js', 'src/carriers/geico-pa.js', 'src/carriers/progressive-pa.js', 'src/products/personal-auto/answers.js'];
// One carrier's own fingerprint (`carrierRules` on fill_run and fill_error; audit 2026-11-07,
// CARR-14): the shared rule files (RULE_FILES but the carriers' modules), that carrier's module,
// and its page adapter (`pageAdapter`) when it declares one, which decides the field keys and
// matching. A change to GEICO's rules leaves Progressive's and AmWINS' as they were, so a review
// can group quotes by the carrier's mapping in force; `rules` still covers every carrier.
export const RULE_CARRIERS = RULE_FILES.filter((f) => f.startsWith('src/carriers/')).map((f) => f.slice('src/carriers/'.length, -'.js'.length));
/** @param {string | { id: string, pageAdapter?: string }} carrier @returns {string[]} */
export const carrierRuleFiles = (carrier) => {
  /** @type {{ id: string, pageAdapter?: string }} */
  const config = typeof carrier === 'string' ? CARRIERS.find((c) => c.id === carrier) ?? { id: carrier } : carrier;
  return [
    ...RULE_FILES.filter((f) => !f.startsWith('src/carriers/')),
    `src/carriers/${config.id}.js`,
    ...(config.pageAdapter ? [config.pageAdapter] : []),
  ];
};

// A fill_field event's why fields, set only when true or given, from the item's resolution (one
// rebuilt from its fields for a report from before resolutions): `source` its method, `standard` a
// TNI standard, `manualOnly` the agent's alone; `review` the item's own (see fillEvents).
/** @param {FillItem} x @param {string} list @returns {Pick<FillFieldEvent, 'source' | 'standard' | 'manualOnly' | 'review' | 'edited'>} */
function fieldWhy(x, list) {
  const r = resolutionOf(x, list);
  return {
    ...(r.method ? { source: r.method } : {}), ...(isStandard(x, list) ? { standard: true } : {}),
    ...(r.status === 'agent' ? { manualOnly: true } : {}), ...(x.review ? { review: true } : {}),
    // From a value the agent set or corrected in the panel, not the parser's reading (plan.js `edited`).
    // A filled answer only: one the carrier changed or refused isn't the agent's (CodeRabbit on #480).
    ...(x.edited && list === 'filled' ? { edited: true } : {}),
  };
}

// Fill results, minus typed values (text boxes) and client names.
//   run: one fill invocation's id, shared by its fill_run and fill_field events (and a fill_error);
//   rules: the rule files' fingerprint (scripts/lib/rules-fingerprint.mjs); settings: the panel's
//   filling switches in force ({ autoAdvance, autoFollowUps, autoPages, overwrite }); step: a known
//   step name (knownStep); keptLogged: the kept answers already logged in this quote (the panel's,
//   per usage session).
// A kept answer (the page already held the rule's answer) is logged once per quote, tab and unit
// (`view`), page, step, question and what the field shows as the fill ends (reconcile's `now`), or again when it differs from the rule's: every fill run of a
// page re-logged each one, 59% of fill events for nothing new (audit 2026-11-07, LEARN-11). The run
// still counts them all (`kept`). Without `keptLogged`, every one is logged.
/**
 * @param {Partial<FillReport>[]} frames  the page kit's fill reports, one per frame (a stop page's: its blockers only)
 * @param {{ carrier: string, page: string, view: string, overwrite: boolean, auto?: boolean | string, ms: number, redact: (s: string) => string, keySalt?: string, run?: string, rules?: string, carrierRules?: string, settings?: object, step?: string, defaultsHash?: string, background?: boolean, retried?: boolean, keptLogged?: Set<string>, plan?: PlanStep[] | null }} ctx
 * @returns {UsageEvent[]}
 */
export function fillEvents(frames, { carrier, page, view, overwrite, auto = false, ms, redact, keySalt, run, rules, carrierRules, settings, step, defaultsHash, background = false, retried = false, keptLogged, plan = null }) {
  // What each answer's rule means, by its plan step (`plan`, the plan the fill was given): its
  // concept and TNI rulebook entry, the same on every quote, where a step's path may be its place in
  // the plan (a rule without a path or q). Rule names only, never a value.
  const meaning = new Map((plan ?? []).flatMap((s) => ('tni' in s ? [[s.id, { ...(s.concept ? { concept: s.concept } : {}), ...(s.tni ? { tni: s.tni } : {}) }]] : [])));
  // Typed for the report list it reads (the body takes any key).
  /** @type {<K extends keyof FillReport>(k: K) => NonNullable<FillReport[K]>} */
  const all = /** @param {any} k @returns {any} */ (k) => frames.flatMap((f) => f[k] ?? []);
  const isChoice = (x) => x.controlKind && x.controlKind !== 'text';
  const stepField = stepOf(step, redact);
  // The longest a frame's page was hidden during the fill (pagekit tracedFill).
  const hiddenMs = Math.max(0, ...frames.map((f) => (Number.isFinite(f.hiddenMs) ? f.hiddenMs : 0)));
  const timeline = loggedTimeline(frames.find((f) => f.timeline?.length)?.timeline, redact, keySalt);
  // The fill's waits by what they were for, summed over its frames (pagekit tracedFill's
  // `waits`; REC-09, audit 2026-11-07): counts and ms only.
  const waits = waitSummary(frames);
  const ambiguous = ambiguousContinue(frames);
  /** @type {UsageEvent[]} */
  const events = [{
    type: 'fill_run', carrier, page, view, overwrite, auto, ms,
    ...(run ? { run } : {}), ...(rules ? { rules } : {}), ...(carrierRules ? { carrierRules } : {}), ...(settings ? { settings } : {}), ...(defaultsHash ? { defaultsHash } : {}), ...stepField,
    // A fill of the quote tab while the agent was on another (`background`), and how long its page
    // was hidden meanwhile (`hiddenMs`): Chrome slows a hidden tab's timers, so the weekly review can
    // tell those fills from slow carriers (audit 2026-11-07, FLOW-12).
    ...(background ? { background: true } : {}), ...(hiddenMs ? { hiddenMs } : {}),
    // The second click of a Continue whose page stayed unchanged (the panel's watchNextStep, audit 2026-11-07,
    // FLOW-11): the weekly review counts them to judge whether the retry is still needed.
    ...(retried ? { retried: true } : {}),
    // The Continue pressed had another separate button reading as Continue (pagekit advanceAmbiguity;
    // log only, the press is unchanged): counts and flags, kept as numbers so no page text reaches it.
    ...(ambiguous ? { ambiguousContinue: ambiguous } : {}),
    ...(waits ? { waits } : {}),
    fields: frames.reduce((n, f) => n + (f.fields ?? 0), 0),
    rounds: Math.max(0, ...frames.map((f) => f.rounds ?? 0)),
    filled: all('filled').length, kept: all('kept').length, noData: all('noData').length,
    failed: all('failed').length, leftRequired: all('leftRequired').length,
    unknown: all('unknown').length,
    clicked: all('actions').filter((a) => !a.alreadyShown).map((a) => a.id),
    blockers: all('blockers').length,
    // Why the page wasn't continued: "differs: Zip code", "button: recalculate", … (no values); and
    // where nothing on the page held it (W43-40), "continue: none to click" or "continue: page
    // busy" (pagekit advanceDue), "continue: held for your check" (Let me look before Continue), or
    // "continue: page not listed" (a page or step the carrier's advance doesn't list, pagekit
    // `unlisted`: a new or renamed page for the weekly review).
    blockerList: [...all('blockers'), ...frames.flatMap((f) => [
      ...(f.advanceDue ? [`continue: ${f.advanceDue === 'busy' ? 'page busy' : 'none to click'}`] : []),
      ...(f.unlisted ? ['continue: page not listed'] : []),
      ...(f.held ? ['continue: held for your check'] : []),
    ])].slice(0, 12).map((b) => redact(String(b)).slice(0, 120)),
    advanced: frames.find((f) => f.advanced)?.advanced ?? null,
    // The carrier probably changed the page (pagekit fill): known fields reworded or renamed.
    pageChanged: frames.some((f) => f.pageChanged),
    reworded: all('reworded').length,
    // `now`: the new data-model name, kept as read, as a key's is (fieldKeyOf); or, when the page
    // adapter couldn't read it, the masked shape of the field's id or name (src/kit/rename-shape.js),
    // redacted like prose and short.
    renamed: all('renamed').slice(0, 12).map((x) => ({ name: redact(x.name), field: x.field ?? null, now: isRenameShape(x.now) ? redact(x.now).slice(0, RENAME_SHAPE_MAX) : x.now ?? null })),
    // A fill that halted or failed an answer: the waits, presses and answers before it (one frame's).
    ...(timeline ? { timeline } : {}),
  }];
  /** @type {(result: FillFieldEvent['result'], list?: string) => (x: FillItem) => FillFieldEvent} */
  const item = (result, list = result) => (x) => {
    const privateOptions = hasPrivateOptions(x.key);
    return {
      type: 'fill_field', carrier, page, view, ...(run ? { run } : {}), ...stepField, result, q: x.q ?? null, key: fieldKeyOf(x.key, redact, keySalt), label: redact(sanitizeFieldLabel(tidyLabel(x.label), x.key)), path: x.path ?? null, controlKind: x.controlKind ?? null,
      how: x.how ?? undefined,
      ...(x.stepId != null ? meaning.get(x.stepId) : undefined),
      // Why this answer, from its resolution (resolution.js): where it comes from (its method: intake,
      // derived, standard, fact, attestation), a TNI standard, the agent's only (never the AI's); and
      // a review-mode answer the agent confirms, which an item's resolution doesn't say outside the
      // check items (never logged), so it is the item's own `review`.
      ...fieldWhy(x, list),
      shown: result === 'filled' && isChoice(x) && !privateOptions ? redact(x.shown) : undefined,
      ...(x.code ? { code: x.code } : {}),
      reason: x.reason ? redact(x.reason) : undefined,
      options: privateOptions ? undefined : x.options?.slice(0, FILL_FIELD_OPTIONS).map(redact),
      // Per-answer timing and side effects (filled answers only): see scripts/review.mjs, Speed.
      ...(x.timing ? { timing: x.timing } : {}),
    };
  };
  events.push(...all('filled').map(item('filled')), ...all('failed').map(item('failed')), ...all('noData').map(item('noData')),
    ...all('kept').filter((x) => {
      if (!keptLogged || x.differs) return true;
      const once = JSON.stringify([carrier, view, page, step ?? null, x.key ?? x.q ?? null, x.label ?? null, x.now ?? x.current ?? x.shown ?? null]);
      if (keptLogged.has(once)) return false;
      keptLogged.add(once);
      return true;
    }).map(item('kept')), ...all('leftRequired').map(item('leftRequired')), ...all('unknown').map(item('unfamiliar', 'unknown')));
  // A helper the fill clicked that rates the answers (GEICO's Recalculate, W43-44), as a layout the
  // review scripts don't read as the page's (reason 'recalculate'): each choice it kept, what the
  // page showed at the click (`selected`) and after it ([ms after the click, value]), whether the
  // fill put it back; in `context` how it was pressed ('page': from the page's own world, 'late': there
  // without the browser's event, 'kit': a script's click), when the premium showed, and the page's
  // requests ([start, end] in ms after the click, and 1 for one on the page's steady beat).
  for (const t of frames.map((f) => f.recalcTrace).filter(Boolean)) {
    events.push({
      type: 'page_layout', carrier, page, view, ...stepField, reason: 'recalculate',
      context: { action: t.action ?? null, ms: t.ms ?? null, press: ['page', 'late', 'kit'].includes(t.press) ? t.press : null, premiumMs: t.premiumMs ?? null, requests: (t.requests ?? []).slice(0, 40) },
      fields: (t.answers ?? []).slice(0, 60).map((x) => {
        const privateOptions = hasPrivateOptions(x.key);
        return {
          label: redact(sanitizeFieldLabel(tidyLabel(x.label ?? ''), x.key)), key: fieldKeyOf(x.key, redact, keySalt), selected: privateOptions ? '' : redact(x.shown ?? ''), agents: !!x.agents,
          seen: privateOptions ? [] : (x.seen ?? []).slice(0, 10).map(([ms, value]) => [ms, redact(value ?? '')]), putBack: !!x.putBack,
        };
      }),
    });
  }
  return events;
}

// What a fill wrote on a page after an intake edit made it stale (W53-09), for the weekly review:
// the fill's own events, under types of their own (fill_stale_run, fill_stale_field), so no report
// that counts fills (fill_run, fill_field: signals, the ledger, the warehouse, the learner) counts
// it. Only what the fill put on the page and what it failed to put there: not the answers it found
// already in place, and no layout trace. The run is the one its fill_error names.
/**
 * @param {Partial<FillReport>[]} frames
 * @param {Parameters<typeof fillEvents>[1]} ctx  as for fillEvents (without `keptLogged`)
 * @returns {UsageEvent[]}
 */
export function staleFillEvents(frames, ctx) {
  const stale = [];
  for (const e of fillEvents(frames, { ...ctx, keptLogged: undefined })) {
    if (e.type === 'fill_run') stale.push({ ...e, type: 'fill_stale_run' });
    else if (e.type === 'fill_field' && (e.result === 'filled' || e.result === 'failed')) stale.push({ ...e, type: 'fill_stale_field' });
  }
  return stale;
}

/**
 * Value-free usage event for a whole-quote Semantic Guardian audit (`ai_audit`).
 * Keeps only counts, risk score/confidence, finding codes, token counters, and redacted error text.
 * @param {{ findings?: Array<{ code?: string }>, checked?: number, riskScore?: number | null, riskConfidence?: number | null, tokensIn?: number | null, tokensOut?: number | null, cachedTokens?: number | null, modelCalls?: number | null, ms?: number | null }} result
 * @param {{ carrier?: string | null, page?: string | null, view?: string | null, model?: string | null, ms?: number | null, error?: string | null, redact?: (s: string) => string }} [ctx]
 */
export function aiAuditEvent(result, { carrier = null, page = null, view = null, model = null, ms = null, error = null, redact = (s) => s } = {}) {
  const findings = Array.isArray(result?.findings) ? result.findings : [];
  const codes = [...new Set(findings.map((f) => (typeof f?.code === 'string' ? f.code.trim() : '')).filter((c) => /^[a-z0-9_.-]{1,60}$/i.test(c)))].slice(0, 40);
  const int = (/** @type {any} */ v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);
  const riskScore = typeof result?.riskScore === 'number' && Number.isSafeInteger(result.riskScore) && result.riskScore >= 0 && result.riskScore <= 4 ? result.riskScore : null;
  const riskConfidence = typeof result?.riskConfidence === 'number' && Number.isFinite(result.riskConfidence) && result.riskConfidence >= 0 && result.riskConfidence <= 1 ? result.riskConfidence : null;
  const elapsed = ms != null ? int(ms) : int(result?.ms);
  return {
    type: 'ai_audit',
    ...(carrier ? { carrier } : {}),
    ...(page ? { page } : {}),
    ...(view ? { view } : {}),
    model: typeof model === 'string' && model ? model.slice(0, 60) : null,
    ms: elapsed,
    checked: int(result?.checked),
    flagged: findings.length,
    riskScore,
    riskConfidence,
    codes,
    tokensIn: int(result?.tokensIn),
    tokensOut: int(result?.tokensOut),
    cachedTokens: int(result?.cachedTokens),
    modelCalls: int(result?.modelCalls),
    ...(error ? { error: redact(String(error)).slice(0, 200) } : {}),
  };
}
