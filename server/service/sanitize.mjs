// Validate event identity, keep permitted fields and report what was dropped.
import { cleanAgentDefaults } from '../agent-defaults.mjs';
import {
  AI_LEAVE_WHY,
  PROBLEM_KINDS,
  COMMON_SAID,
  COMMON,
  COMMON_SHAPES,
  EVENT_FIELDS,
  FIELD_SOURCES,
  PROFILE,
  RUN_FIELDS,
  SCHEMA_VERSION,
  SUMMARY_SHAPE,
  ambiguousContinue,
  fillWaits,
  keepShape,
  orNull,
  sListOf,
  sText,
  sTextOrNull,
  validTimeline,
  whole,
} from './schema.mjs';

const MAX_EVENT_BYTES = 32 * 1024;
// A page's layout lists every question and its choices (up to 250 per question).
const MAX_LAYOUT_BYTES = 128 * 1024;
// A quote summary lists every answer of a quote (quote_summary): several carriers' pages.
const MAX_SUMMARY_BYTES = 512 * 1024;
// What one group of a page review saw and answered (ai_context), in the bytes it is stored as
// (UTF-8): the questions, the intake as Luna may see it and the page's other answers, without the
// rules' text. The panel leaves a larger request out (`truncated`; sidepanel/panel/assistant.js).
export const MAX_CONTEXT_BYTES = 96 * 1024;
// Names of dropped fields kept on an event: field-like names only, at most this many.
const DROPPED_NAME = /^[a-z][A-Za-z0-9]{0,39}$/;
const MAX_DROPPED = 20;

// Optional fields that fail their check are removed in this order. The names
// and the number of extra drops are part of the stored event format.
const matchesText = (pattern) => (v) => typeof v === 'string' && pattern.test(v);
const flag = (v) => typeof v === 'boolean';
const trueOnly = (v) => v === true;
const listed = (options) => (v) => typeof v === 'string' && options.includes(v);
const integer =
  (min, max = Number.MAX_SAFE_INTEGER) =>
  (v) =>
    Number.isSafeInteger(v) && v >= min && v <= max;
const positive = integer(1);
const confidence = listed(['high', 'medium', 'low']);
const score = (v) => v === null || (Number.isFinite(v) && v >= 0 && v <= 1);
const identifier = matchesText(/^[\w.:-]{1,80}$/);
const plain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const price = (v) => Number.isFinite(v) && v > 0 && v < 100_000_000;

function questionMap(valid) {
  return (values) =>
    plain(values) &&
    Object.keys(values).length <= 50 &&
    Object.entries(values).every(([id, value]) => /^f\d{1,3}$/.test(id) && valid(value));
}

function cleanDetails(out, drop) {
  /**
   * @param {string} key
   * @param {(value: unknown) => boolean} valid
   */
  function check(key, valid) {
    if (out[key] !== undefined && !valid(out[key])) drop(key);
  }

  // An order number, field key, tab and vehicle/driver/trailer (t1, t2:v0, t2:tr0).
  check('seq', positive);
  check('key', sTextOrNull(256));
  check('view', matchesText(/^t\d{1,3}(:(?:v|d|tr)\d{1,3})?$/));
  if (out.type === 'ai_decision') {
    // The original confidence enum also counts as evidence on historical events.
    for (const key of ['probability', 'support', 'evidenceProbability']) check(key, score);
    check('confidence', (v) => score(v) || confidence(v));
    check(
      'ruleIds',
      sListOf(12, (id) => sText(80)(id) && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(id)),
    );
  }
  if (out.type === 'ai_leave') check('leaveWhy', listed(AI_LEAVE_WHY));
  // Which model answered a page review, a group of it or a pick (none before schema 13: Luna).
  if (['ai_suggest', 'ai_context', 'ai_decision'].includes(out.type)) {
    check('engine', (v) => v === 'luna' || v === 'decisions');
  }
  if (out.type === 'ai_context') {
    // Never retain text in place of a request or answer. A call not made or read is null.
    for (const key of ['request', 'answer', 'check']) check(key, (v) => v === null || plain(v));
    const ref = (r) =>
      plain(r) &&
      Object.keys(r).every((k) => k === 'q' || k === 'key') &&
      (r.q == null || sText(80)(r.q)) &&
      (r.key == null || sText(256)(r.key));
    check('refs', questionMap(ref));
    check('error', sTextOrNull(200));
    check('truncated', trueOnly);
    check('crossCheck', questionMap(flag));
    check('promptHash', matchesText(/^[0-9a-f]{12}$/));
  }
  if (out.type === 'ai_audit') {
    check('model', sTextOrNull(60));
    for (const key of ['ms', 'checked', 'flagged', 'tokensIn', 'tokensOut', 'modelCalls']) {
      check(key, integer(0, 100_000_000));
    }
    check('riskScore', whole(0, 4));
    check('riskConfidence', score);
    check('codes', sListOf(40, matchesText(/^[a-z0-9_.-]{1,60}$/i)));
    check('error', sTextOrNull(200));
  }
  check('test', flag);
  check('timeline', validTimeline);
  if (out.type === 'agent_click') check('text', sText(60));
  if (out.type === 'problem_report') {
    // The panel's 1,000-character bound (audit 2026-11-07, SRV-04).
    check('text', sText(1000));
    check('blockerList', sListOf(12, sText(120)));
    check('since', integer(0));
    // What kind of problem, from the panel's list (audit 2026-11-07, LEARN-14).
    check('kind', listed(PROBLEM_KINDS));
  }
  check('source', listed(FIELD_SOURCES));
  if (out.type === 'fill_field') {
    for (const key of ['standard', 'manualOnly', 'review', 'edited']) check(key, flag);
    // Rule names and a FailCode (types.js), never free text.
    check('concept', identifier);
    check('tni', identifier);
    check('code', matchesText(/^[a-z]+\.[a-z-]{1,30}$/));
  }
  check('background', trueOnly);
  check('hiddenMs', integer(1, 86_400_000));
  check('waits', fillWaits);
  check('retried', trueOnly);
  check('ambiguousContinue', ambiguousContinue);
  if (out.type === 'check_dismissed') check('mark', orNull(/^[a-z-]{1,20}$/));
  check('install', matchesText(/^[0-9a-f-]{36}$/));
  const platform = (v) =>
    plain(v) &&
    Object.keys(v).every((k) => k === 'os' || k === 'chrome') &&
    sTextOrNull(20)(v.os) &&
    whole(1, 999)(v.chrome);
  check('platform', platform);
  if (out.type === 'usage_lost') check('count', positive);
  cleanAgentDefaults(out, drop);
  if (out.type === 'agent_settings') {
    const settings = (v) =>
      plain(v) &&
      Object.keys(v).length <= 12 &&
      Object.entries(v).every(
        ([k, x]) =>
          /^[a-zA-Z]{1,24}$/.test(k) &&
          (flag(x) || (k === 'uploads' && (x === 'central' || x === 'other' || x === 'off'))),
      );
    check('values', settings);
    check('reason', listed(['intake', 'opened', 'changed']));
    check('changed', matchesText(/^[a-zA-Z,]{1,60}$/));
  }
  check('messages', sListOf(40, sText(200)));
  if (out.type === 'client_error') {
    // A crash: where, a bounded message, and frames inside the extension's files only.
    check('where', listed(['panel', 'recorder', 'plan']));
    check('concept', identifier);
    check('q', identifier);
    check('error', sText(300));
    check(
      'stack',
      sListOf(4, (x) => sText(160)(x) && /^[\w./-]+:\d+:\d+$/.test(x)),
    );
  }
  if (out.type === 'quote_premium') {
    const amount = (x) => x === null || price(x);
    check('dueToday', amount);
    check('payment', amount);
    check('termMonths', whole(1, 36));
    check('payments', whole(1, 60));
  }
}

export function clean(e, agent) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return { error: 'event is not an object' };
  // The schema it was logged under (src/usage-schema.js; none before 2026-11-07): one newer than
  // this server's may carry fields it would drop, so it is refused in words the extension knows
  // (sidepanel/usage-log.js keeps such an event and sends it again after the deploy).
  if (e.schema !== undefined) {
    if (!(Number.isSafeInteger(e.schema) && e.schema >= 1))
      return { error: 'schema is not a valid schema version' };
    if (e.schema > SCHEMA_VERSION)
      return { error: `schema newer than server (${e.schema} > ${SCHEMA_VERSION})` };
  }
  // Own keys only: a type such as constructor or __proto__ is unknown, not Object.prototype's member.
  const keep =
    typeof e.type === 'string' && Object.hasOwn(EVENT_FIELDS, e.type) ? EVENT_FIELDS[e.type] : null;
  if (!keep) return { error: `unknown event type "${String(e.type).slice(0, 40)}"` };
  // The local test page (src/carriers.js `test`, localhost) is never a quote: refused, as before
  // a reviewer has to tell its fills from agents' (audit 2026-10-08: 453 such events).
  if (e.carrier === 'test') return { error: 'events from the local test page are not collected' };
  if (typeof e.id !== 'string' || !/^[\w-]{8,64}$/.test(e.id))
    return { error: 'event id missing or invalid' };
  if (typeof e.t !== 'string' || Number.isNaN(Date.parse(e.t)))
    return { error: 'event time missing or invalid' };
  if (!COMMON_SHAPES.t(e.t))
    return { error: 'event time is not an ISO time in UTC from 2025 to 30 days ahead' };
  for (const [k, said] of Object.entries(COMMON_SAID))
    if (e[k] !== undefined && !COMMON_SHAPES[k](e[k]))
      return { error: `${k} is not a valid ${said}` };
  if (
    JSON.stringify(e).length > (e.type === 'page_layout' ? MAX_LAYOUT_BYTES : MAX_EVENT_BYTES) &&
    e.type !== 'quote_summary' &&
    e.type !== 'ai_context'
  )
    return { error: 'event too large' };
  if (e.type === 'ai_context' && Buffer.byteLength(JSON.stringify(e), 'utf8') > MAX_CONTEXT_BYTES)
    return { error: 'event too large' };
  // A quote summary's limit is the bytes it is stored as (UTF-8): its text is the client's, in any script.
  if (
    e.type === 'quote_summary' &&
    Buffer.byteLength(JSON.stringify(e), 'utf8') > MAX_SUMMARY_BYTES
  )
    return { error: 'event too large' };
  if (e.type === 'quote_summary' && !SUMMARY_SHAPE(e.summary))
    return { error: 'quote_summary needs a summary in its shape' };
  const out = {};
  const allowed = new Set([...COMMON, ...keep]);
  for (const k of allowed) if (e[k] !== undefined) out[k] = e[k];
  // Older page_layout events used null when no step was recognized. Keep only that legacy
  // representation exempt; non-null steps still pass the ordinary shape check.
  for (const [k, valid] of Object.entries(RUN_FIELDS)) {
    if (k === 'step' && out.type === 'page_layout' && out.step === null) continue;
    if (out[k] !== undefined && keep.includes(k) && !valid(out[k]))
      return {
        error: `${k} is not a valid ${k === 'settings' ? 'settings object' : k === 'step' ? 'step name' : k === 'run' ? 'run id' : 'rules hash'}`,
      };
  }
  // A re-upload of stored events (npm run push-logs) keeps what an earlier server dropped.
  const before = Array.isArray(e.dropped)
    ? e.dropped.filter((k) => typeof k === 'string' && DROPPED_NAME.test(k))
    : [];
  const beforeMore = Number.isSafeInteger(e.droppedMore) && e.droppedMore > 0 ? e.droppedMore : 0;
  const dropped = Object.keys(e).filter(
    (k) => !allowed.has(k) && k !== 'dropped' && k !== 'droppedMore' && e[k] !== undefined,
  );
  const drop = (k) => {
    delete out[k];
    dropped.push(k);
  };
  // A premium without its total says nothing: refuse it so the loss is counted.
  if (out.type === 'quote_premium' && !price(out.total))
    return { error: 'quote_premium needs a total' };
  cleanDetails(out, drop);
  if (out.type === 'intake_profile') {
    for (const group of Object.keys(PROFILE)) {
      if (out[group] === undefined) continue;
      const kept = keepShape(out[group], PROFILE[group]);
      if (!kept) drop(group);
      else {
        out[group] = kept.value;
        if (kept.trimmed) dropped.push(group);
      }
    }
  }
  // Which copy and commit logged it (scripts/package.mjs): those values, nothing else in their place.
  if (out.channel !== undefined && !['store', 'unpacked', 'source'].includes(out.channel))
    drop('channel');
  if (
    out.commit !== undefined &&
    !(typeof out.commit === 'string' && /^[0-9a-f]{7,12}(\+dirty)?$/.test(out.commit))
  )
    drop('commit');
  // Their names only, never their values; anything that doesn't look like a field name is counted.
  if (dropped.length || before.length || beforeMore) {
    const valid = dropped.filter((k) => DROPPED_NAME.test(k));
    const names = [...new Set([...before, ...valid])];
    out.dropped = names.slice(0, MAX_DROPPED);
    const more = beforeMore + (dropped.length - valid.length) + (names.length - out.dropped.length);
    if (more) out.droppedMore = more;
  }
  // Layouts: never keep option lists or picks naming agency staff (agent of record, producer codes).
  if (out.type === 'page_layout' && Array.isArray(out.fields)) {
    out.fields = out.fields.map((f) =>
      /agent|producer/i.test(f?.label ?? '')
        ? { ...f, options: undefined, selected: undefined }
        : f,
    );
  }
  out.agent ??= agent ?? null;
  return { event: out };
}
