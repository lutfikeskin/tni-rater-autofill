// @ts-check
// Parse and match issue signatures against the server's event vocabulary.
import { COMMON, EVENT_FIELDS } from '../../../server/service/schema.mjs';

// A structured signature names what to count: `<expect|symptom> <event type|*> [field op value]…
// [when <event type|*> [field op value]…]`, op one of = != ~ > <. `field=*` is present, `field!=*`
// absent, `~` a case-insensitive substring or /regex/; a value with spaces goes in double quotes;
// fields may be dotted (platform.os). `expect`: the fix makes the event appear; `symptom`: the
// event shows the problem. Several patterns: each in its own backticks, or separated by `;`.
// Each condition names a field the collection server keeps for that event type (server/index.mjs:
// COMMON and EVENT_FIELDS, plus what it adds), else the pattern isn't read: a condition on a field
// the events never carry never matches, and a symptom would read as verified.
const KIND = /^(expect|symptom)\s/;
const COND = /^([A-Za-z_][\w.]*)(!=|=|~|>|<)(.*)$/;
// Where a symptom happens: its exact conditions on these fields make its default scenario.
const WHERE = new Set(['carrier', 'page', 'step', 'view', 'key', 'q', 'label']);
// A free-text signature's named events: event types in backticks (`client_error`, `fill_field.source`).
const EVENT_TOKEN = /^([a-z]+(?:_[a-z]+)+)(?:\.([A-Za-z][\w.]*))?$/;
const ADDED = ['receivedAt', 'dropped', 'droppedMore'];
const ANY_FIELD = new Set([...COMMON, ...ADDED, ...Object.values(EVENT_FIELDS).flat()]);
const fieldsOf = (type) =>
  type === '*' ? ANY_FIELD : new Set([...COMMON, ...ADDED, ...(EVENT_FIELDS[type] ?? [])]);

/** Why a condition on `path` can't hold for events of `type`, or null (a dotted path under a known field can). */
export function unknownField(type, path) {
  const top = String(path).split('.')[0];
  if (fieldsOf(type).has(top)) return null;
  return type === '*' ? `no event has a field ${top}` : `${type} has no field ${top}`;
}

function tokenize(src) {
  const out = [];
  let cur = '';
  let quoted = false;
  let any = false;
  for (const ch of src) {
    if (ch === '"') {
      quoted = !quoted;
      any = true;
      continue;
    }
    if (!quoted && /\s/.test(ch)) {
      if (cur || any) out.push(cur);
      cur = '';
      any = false;
      continue;
    }
    cur += ch;
  }
  if (quoted) throw new Error(`unclosed quote in "${src}"`);
  if (cur || any) out.push(cur);
  return out;
}

function condition(token, src) {
  const m = COND.exec(token);
  if (!m || m[3] === '')
    throw new Error(
      `"${token}" in "${src}" isn't field=value, field!=value, field~text, field>n or field<n`,
    );
  const [, path, op, value] = m;
  if ((op === '>' || op === '<') && !Number.isFinite(Number(value)))
    throw new Error(`"${token}" in "${src}" compares with a number`);
  const re = op === '~' ? /^\/(.+)\/([a-z]*)$/.exec(value) : null;
  return { path, op, value, re: re ? new RegExp(re[1], re[2].replace(/g/g, '') || 'i') : null };
}

function clause(tokens, src) {
  const [type, ...conds] = tokens;
  if (!type || !/^(\*|[a-z][a-z_]*)$/.test(type)) throw new Error(`no event type in "${src}"`);
  if (type !== '*' && !EVENT_FIELDS[type]) throw new Error(`no event type ${type}`);
  const parsed = conds.map((t) => condition(t, src));
  for (const c of parsed) {
    const why = unknownField(type, c.path);
    if (why) throw new Error(why);
  }
  return { type, conds: parsed };
}

/** One structured pattern: `symptom fill_field page=AddDriver result=failed label~license`. */
export function parsePattern(src) {
  const text = String(src).trim();
  const tokens = tokenize(text);
  const kind = tokens.shift();
  if (kind !== 'expect' && kind !== 'symptom')
    throw new Error(`a signature opens with expect or symptom: "${text}"`);
  const w = tokens.indexOf('when');
  return {
    kind,
    ...clause(w < 0 ? tokens : tokens.slice(0, w), text),
    when: w < 0 ? null : clause(tokens.slice(w + 1), text),
    text,
  };
}

/**
 * A ledger signature, structured or free text (both accepted). Free text isn't judged: whether it
 * describes the fix or the symptom is for a person to read. The event types it names in backticks
 * (`named`) are counted as information only.
 */
export function parseSignature(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const spans = [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim());
  let sources = spans.filter((s) => KIND.test(s));
  if (!sources.length && KIND.test(text))
    sources = text
      .replace(/`/g, '')
      .split(/\s*;\s*/)
      .filter(Boolean);
  if (sources.length) {
    try {
      return { text, structured: true, patterns: sources.map(parsePattern), error: null };
    } catch (err) {
      return { text, structured: true, patterns: [], error: err.message };
    }
  }
  const named = [];
  for (const s of spans) {
    const m = EVENT_TOKEN.exec(s);
    if (!m || !EVENT_FIELDS[m[1]] || (m[2] && unknownField(m[1], m[2]))) continue;
    named.push({
      type: m[1],
      conds: m[2] ? [{ path: m[2], op: '=', value: '*', re: null }] : [],
      text: s,
    });
  }
  return { text, structured: false, patterns: [], named, error: null };
}

const valueAt = (e, path) => path.split('.').reduce((v, k) => (v == null ? v : v[k]), e);
const present = (v) => v != null && v !== '' && !(Array.isArray(v) && !v.length);
const asText = (x) => (x !== null && typeof x === 'object' ? JSON.stringify(x) : String(x));
const isNumber = (x) =>
  x != null && x !== '' && typeof x !== 'object' && Number.isFinite(Number(x));

export function holds(c, e) {
  const v = valueAt(e, c.path);
  if (c.value === '*' && (c.op === '=' || c.op === '!=')) return present(v) === (c.op === '=');
  const vals = (Array.isArray(v) ? v : [v]).filter((x) => x != null);
  switch (c.op) {
    case '=':
      return vals.some((x) => asText(x) === c.value);
    case '!=':
      return !vals.some((x) => asText(x) === c.value);
    // A sticky (y) regex is tested from the start each time: the last test doesn't move it along
    // (CodeRabbit on PR #402).
    case '~':
      return vals.some((x) => {
        if (!c.re) return asText(x).toLowerCase().includes(c.value.toLowerCase());
        c.re.lastIndex = 0;
        return c.re.test(asText(x));
      });
    case '>':
      return vals.some((x) => isNumber(x) && Number(x) > Number(c.value));
    case '<':
      return vals.some((x) => isNumber(x) && Number(x) < Number(c.value));
    default:
      return false;
  }
}

/** Whether event `e` is one the clause describes. */
export const matches = (cl, e) =>
  (cl.type === '*' || e.type === cl.type) && cl.conds.every((c) => holds(c, e));

// Where a pattern's scenario is reached: its `when`; for a symptom without one, the same event
// type on the same carrier, page, step and question (its exact conditions on those fields); an
// expected event without `when` has none (not seeing it means not exercised).
export function scenarioOf(p) {
  if (p.when) return p.when;
  if (p.kind !== 'symptom') return null;
  return {
    type: p.type,
    conds: p.conds.filter((c) => WHERE.has(c.path) && c.op === '=' && c.value !== '*'),
  };
}
