// @ts-check
// The weekly review's ledger read back (step 2 of .claude/skills/weekly-review): each item line of
// the open `weekly-review` issue, the fix that closed it, which builds in the usage log contain that
// fix, and what the period's events from those builds say about it, with the weekly numbers set
// against the ledger's.
//
// A reporter only: it proposes verified / recurred / not exercised from counts; the reviewer
// decides and updates the ledger. scripts/ledger.mjs asks gh and git; nothing here writes anywhere.

import { spawnSync } from 'node:child_process';
import { COMMON, EVENT_FIELDS } from '../../server/service/schema.mjs';
import { receivedAt } from './daily.mjs';

// ---------- the ledger's text ----------

// An item line: a list item opening with its ID and a middle dot, its checkbox ticked once closed.
// Headings ("### W42-13 · …"), table rows and a spot review's "- W42-01, -03: verified" aren't items.
const ITEM_LINE = /^\s*[-*]\s+(?:\[([ xX])\]\s+)?(W\d{2}-\d{2,})\s+·\s+(.*)$/;
const TYPE = /^(Fix|Decide|Capture|Watch|Drop)\b/i;
const PRS = /^PRs?\s+(#\d+(?:\s*(?:,|and|&|\+)\s*#\d+)*)/i;
const STATUS = /^(PR open\b|merged\b|released in\b)/i;

/**
 * One ledger line: `- [ ] W42-03 · S2 · Fix · <title> · <decision> · PR #77 · merged 64dd051 ·
 * signature: <signature>`. Severity and type may be missing (a dropped item); the signature is the
 * last field and may hold dots of its own.
 */
export function parseItemLine(line) {
  const m = ITEM_LINE.exec(String(line ?? '').replace(/\r$/, ''));
  if (!m) return null;
  const [, box, id, rest] = m;
  const at = rest.search(/\bsignature:/i);
  const head = (at < 0 ? rest : rest.slice(0, at)).replace(/[\s·]+$/, '');
  const parts = head
    .split(/\s+·\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  let i = 0;
  const severity = /^S[1-4]$/.test(parts[i] ?? '') ? parts[i++] : null;
  const type = TYPE.test(parts[i] ?? '') ? parts[i++] : null;
  const title = parts[i++] ?? '';
  const prs = [];
  const status = [];
  const decision = [];
  for (const p of parts.slice(i)) {
    const pr = PRS.exec(p);
    if (pr) for (const [, n] of pr[1].matchAll(/#(\d+)/g)) prs.push(Number(n));
    else if (STATUS.test(p)) status.push(p);
    else decision.push(p.replace(/\*\*/g, ''));
  }
  const all = status.join(' ');
  return {
    id,
    ticked: box === 'x' || box === 'X',
    severity,
    type,
    title,
    decision: decision.join(' · '),
    prs: [...new Set(prs)],
    merged: /\bmerged\s+([0-9a-f]{7,40})\b/i.exec(all)?.[1] ?? null,
    released: /\breleased in\s+v?(\d+\.\d+\.\d+)/i.exec(all)?.[1] ?? null,
    signature: at < 0 ? null : parseSignature(rest.slice(at + 'signature:'.length)),
  };
}

// The "Weekly numbers" table: its column name (W42) and each number's first value column.
function numbersTable(body) {
  const lines = String(body ?? '').split(/\r\n|\r|\n/);
  const start = lines.findIndex((l) => /^#{2,3}\s+Weekly numbers/i.test(l));
  if (start < 0) return null;
  const rows = [];
  for (const l of lines.slice(start + 1)) {
    if (/^#{1,3}\s/.test(l)) break;
    if (!/^\s*\|/.test(l)) {
      if (rows.length) break;
      continue;
    }
    const cells = l
      .trim()
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((c) => c.trim());
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    rows.push(cells);
  }
  if (!rows.length) return null;
  const [header, ...data] = rows;
  return {
    column: header[1] ?? 'Last period',
    values: Object.fromEntries(data.map((r) => [r[0], r[1] ?? ''])),
  };
}

/**
 * The ledger issue: title, period (from a title "Weekly review W42 (2026-10-06 – 2026-10-13)"),
 * weekly numbers and item lines. `comments`: item lines there (a spot review's) are kept apart; the
 * body is the ledger, comments are history.
 */
export function parseLedger(body, { title = '', comments = [] } = {}) {
  const text = String(body ?? '').replace(/\r\n?/g, '\n');
  const items = text.split('\n').map(parseItemLine).filter(Boolean);
  const inBody = new Set(items.map((x) => x.id));
  const fromComments = new Map();
  for (const c of comments) {
    for (const x of String(c ?? '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map(parseItemLine)
      .filter(Boolean))
      if (!inBody.has(x.id)) fromComments.set(x.id, { ...x, inComment: true });
  }
  const dates = /\((\d{4}-\d{2}-\d{2})\s*[–-]\s*(\d{4}-\d{2}-\d{2})\)/.exec(title);
  return {
    title,
    week: /\bW\d{2}\b/.exec(title)?.[0] ?? null,
    period: dates ? { from: dates[1], to: dates[2] } : null,
    numbers: numbersTable(text),
    items: [...items, ...fromComments.values()],
  };
}

// ---------- signatures ----------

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

function holds(c, e) {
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

// ---------- builds and fixes ----------

/** Compare versions numerically ("0.9.10" after "0.9.9"). */
export function compareVersions(a, b) {
  const parts = (v) =>
    String(v)
      .split('.')
      .map((x) => parseInt(x, 10) || 0);
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const difference = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

/**
 * A fix as builds can be checked against it: its commits (merge commits on main), the manifest
 * version at the newest of them, and the first manifest version after all of them on main (the
 * release that carries it; null while unreleased).
 * @param {string[]} commits
 * @param {{versionAt: (c: string) => string|null, releaseAfter: (c: string) => string|null}} git
 */
export function fixOf(commits, git) {
  if (!commits.length) return null;
  const versions = commits.map((c) => git.versionAt(c));
  const releases = commits.map((c) => git.releaseAfter(c));
  const max = (xs) =>
    xs.some((x) => !x) ? null : xs.reduce((a, b) => (compareVersions(a, b) >= 0 ? a : b));
  return { commits, version: max(versions), release: max(releases) };
}

/**
 * Does a build contain the fix? 'yes', 'no' or 'unknown'. A build with a commit (since 0.9.9;
 * `+dirty`: uncommitted changes on top) contains fix commit F when F is its ancestor; a commit this
 * clone doesn't have, or a build with only a version, is placed by version: at least the first
 * manifest version after F contains it, below F's own version doesn't, F's version itself can't tell
 * (a development copy before the release bump).
 * @param {{version?: string|null, commit?: string|null}} build
 * @param {{isAncestor: (a: string, b: string) => boolean|null}} git  null: a commit it doesn't know
 */
export function buildContains(build, fix, git) {
  if (!fix?.commits?.length) return 'no';
  const commit = build.commit ? String(build.commit).replace(/\+dirty$/, '') : null;
  if (commit) {
    const known = fix.commits.map((f) => git.isAncestor(f, commit));
    if (known.every((x) => x === true)) return 'yes';
    if (known.some((x) => x === false)) return 'no';
  }
  if (!build.version || build.version === '?') return 'unknown';
  if (fix.release && compareVersions(build.version, fix.release) >= 0) return 'yes';
  if (fix.version && compareVersions(build.version, fix.version) < 0) return 'no';
  return 'unknown';
}

export const buildKey = (e) => `${e.v ?? '?'}|${e.channel ?? '?'}|${e.commit ?? ''}`;
export const buildName = (e) =>
  `${e.v ?? '?'} ${e.channel ?? '?'}${e.commit ? ` ${String(e.commit).slice(0, 7)}${String(e.commit).endsWith('+dirty') ? '+dirty' : ''}` : ''}`;

// git's per-repository variables. git sets GIT_DIR for the hooks it runs (the pre-push hook runs the
// tests), and with one set, git acts on that repository whatever its `cwd`.
const GIT_REPO_VARS = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_PREFIX',
  'GIT_COMMON_DIR',
];

/** `env` without git's per-repository variables, so a git it runs finds its repository from `cwd`. */
export const gitEnv = (env = process.env) =>
  Object.fromEntries(Object.entries(env).filter(([k]) => !GIT_REPO_VARS.includes(k.toUpperCase())));

/**
 * git as the ledger needs it, in `cwd` (a clone of this repository), against `main` (a ref).
 * Each answer is cached; a commit the clone doesn't have answers null.
 */
export function gitReader(cwd, main = 'origin/main') {
  const run = (...a) =>
    spawnSync('git', a, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: gitEnv(),
    });
  const memo = (f) => {
    const m = new Map();
    return (...a) => {
      const k = a.join(' ');
      if (!m.has(k)) m.set(k, f(...a));
      return m.get(k);
    };
  };
  const resolve = memo((c) => {
    const r = run('rev-parse', '--verify', '--quiet', `${c}^{commit}`);
    return r.status === 0 ? r.stdout.trim() : null;
  });
  const isAncestor = memo((a, b) => {
    if (!resolve(a) || !resolve(b)) return null;
    const r = run('merge-base', '--is-ancestor', a, b);
    return r.status === 0 ? true : r.status === 1 ? false : null;
  });
  const versionAt = memo((c) => {
    const r = run('show', `${c}:manifest.json`);
    try {
      return r.status === 0 ? (JSON.parse(r.stdout).version ?? null) : null;
    } catch {
      return null;
    }
  });
  const releaseAfter = memo((c) => {
    const at = versionAt(c);
    if (!at) return null;
    const r = run(
      'log',
      '--reverse',
      '--ancestry-path',
      '--format=%H',
      `${c}..${main}`,
      '--',
      'manifest.json',
    );
    if (r.status !== 0) return null;
    for (const h of r.stdout.split(/\r?\n/).filter(Boolean)) {
      const v = versionAt(h);
      if (v && compareVersions(v, at) > 0) return v;
    }
    return null;
  });
  return { main, resolve, isAncestor, versionAt, releaseAfter, onMain: (c) => isAncestor(c, main) };
}

// ---------- judging the items ----------

const buildHits = () => ({ yes: new Set(), no: new Set(), unknown: new Set() });

const sessionOf = (e) => e.session ?? e.install ?? e.id;

/**
 * What the period's events say about one pattern, counting quotes (sessions), not events.
 * `containsOf(e)`: 'yes' | 'no' | 'unknown' for the event's build. A "verified" that rests only on
 * test runs (the maintainer's own quotes) says so: it is not an agent's quote showing the fix held.
 */
// `history`: every event, also before the period, where a symptom's `when` may have run (a quote
// that loaded its intake before --since and showed the symptom after; the review of PR #293).
export function judgePattern(p, events, containsOf, testSessions = new Set(), history = events) {
  const hit = buildHits();
  const reached = new Set();
  const scenario = scenarioOf(p);
  // A symptom with `when` happens only in a quote where that scenario ran, on any build (W46-08:
  // W44-09's New Venture `when` the notes gave the years counted TNI's standard New Venture too).
  const ran =
    p.kind === 'symptom' && p.when
      ? new Set(history.filter((e) => matches(p.when, e)).map(sessionOf))
      : null;
  for (const e of events) {
    const c = containsOf(e);
    const s = sessionOf(e);
    if (matches(p, e) && (!ran || ran.has(s))) hit[c].add(s);
    if (c === 'yes' && scenario && matches(scenario, e)) reached.add(s);
  }
  // That scenario run before the period, on a build with the fix, in a quote the period saw on such a
  // build, reached it too (the review of PR #293). By the quote's own session only: an install's
  // events without one are many quotes.
  if (ran) {
    const period = new Set(
      events.filter((e) => e.session && containsOf(e) === 'yes').map((e) => e.session),
    );
    for (const e of history)
      if (e.session && period.has(e.session) && containsOf(e) === 'yes' && matches(scenario, e))
        reached.add(e.session);
  }
  const fixed = hit.yes;
  // A text condition (`~`) no event of its type met in the whole history, before the fix too: the
  // message it names may have been reworded, so a "verified" may only mean the words changed
  // (audit 2026-11-07, LEARN-09). A `code=` condition doesn't depend on the wording.
  // Its `when` scenario's text conditions too: a reworded scenario reads as never reached. Each text
  // condition on its own: two that met different events were each met (CodeRabbit on PR #402).
  const neverMet = (type, conds) =>
    conds.some(
      (c) => c.op === '~' && !history.some((e) => (type === '*' || e.type === type) && holds(c, e)),
    );
  const unmatchedText =
    neverMet(p.type, p.conds) || (!!p.when && neverMet(p.when.type, p.when.conds));
  const missing =
    p.kind === 'expect' && p.when ? [...reached].filter((s) => !fixed.has(s)).length : 0;
  const symptom = p.kind === 'symptom';
  let status = 'not exercised';
  if (missing || (symptom && fixed.size)) status = 'recurred';
  else if (fixed.size || (symptom && reached.size)) status = 'verified';
  const tests = countTests(fixed, testSessions);
  const reachedTests = countTests(reached, testSessions);
  const testOnly =
    fixed.size + reached.size > 0 && tests === fixed.size && reachedTests === reached.size;
  if (status === 'verified' && testOnly) status = 'verified (test runs only)';
  return {
    text: p.text,
    kind: p.kind,
    status,
    quotes: fixed.size,
    tests,
    reached: reached.size,
    reachedTests,
    testOnly,
    missing,
    older: hit.no.size,
    unplaced: hit.unknown.size,
    unmatchedText,
  };
}

function countTests(sessions, testSessions) {
  return [...sessions].filter((session) => testSessions.has(session)).length;
}

// How many quotes logged a free-text signature's named event, by whether their build has the fix:
// information for the reviewer, never a status.
function countNamed(cl, events, containsOf, testSessions) {
  const hit = buildHits();
  for (const e of events) if (matches(cl, e)) hit[containsOf(e)].add(sessionOf(e));
  return {
    text: cl.text,
    quotes: hit.yes.size,
    tests: countTests(hit.yes, testSessions),
    older: hit.no.size,
    unplaced: hit.unknown.size,
  };
}

/**
 * Patterns' statuses as one: any recurred; all verified (on test runs only if any is); some
 * verified (in part); else not exercised.
 */
export function combine(statuses) {
  if (!statuses.length) return null;
  if (statuses.includes('recurred')) return 'recurred';
  const verified = statuses.filter((s) => s.startsWith('verified'));
  if (verified.length === statuses.length)
    return verified.every((s) => s === 'verified') ? 'verified' : 'verified (test runs only)';
  if (verified.length) return 'verified in part';
  return 'not exercised';
}

/**
 * One item's proposed status and evidence.
 * @param item  parseItemLine's, with `fix` (fixOf, or null), `prDetails` from gh (`onMain`: true,
 *   false, or null when the merge commit isn't in this clone) and `lookupErrors` (gh failures)
 * @param events  the period's events
 * @param contains  (event) => 'yes' | 'no' | 'unknown' for this item's fix
 * @param history  every event, also before the period (judgePattern)
 */
export function judgeItem(item, events, contains, testSessions = new Set(), history = events) {
  const lookup = (item.lookupErrors ?? []).join('; ');
  const { id, title, type, severity } = item;
  const base = {
    id,
    title,
    type,
    severity,
    inComment: !!item.inComment,
    prs: item.prDetails ?? [],
    fix: item.fix ?? null,
    lookup,
  };
  const decision = (status, note) => ({ ...base, status, note });
  if (item.ticked) return decision('ticked', 'closed in the ledger');
  if (/\bdropped\b/i.test(item.decision)) return decision('dropped', item.decision);
  if (/\bdeferred\b|\bnot approved\b/i.test(item.decision))
    return decision('deferred', item.decision);
  if (!item.fix) {
    const { prs } = base;
    const open = prs.filter((p) => p.state === 'OPEN').map((p) => `#${p.number} open`);
    const unfetched = prs
      .filter((p) => p.state === 'MERGED' && p.onMain === null)
      .map((p) => `#${p.number}'s merge commit not in this clone: git fetch`);
    const offMain = prs
      .filter((p) => p.state === 'MERGED' && p.onMain === false)
      .map((p) => `#${p.number} merged into ${p.base}, not on main`);
    const why =
      [...open, ...unfetched, ...offMain].join(', ') ||
      (/\bDecide\b/i.test(item.type ?? '') && !/\banswer:/i.test(item.decision)
        ? 'question unanswered'
        : item.decision || 'no PR');
    // A failed lookup may have hidden the fixing PR: not "open" on that evidence.
    return decision(lookup ? 'check by hand' : 'still open', why);
  }
  const sig = item.signature;
  if (sig?.error) return decision('check by hand', `signature not read: ${sig.error}`);
  // The builds that logged the period and carry the fix.
  const fixedBuilds = new Set();
  const fixedSessions = new Set();
  for (const e of events) {
    if (contains(e) !== 'yes') continue;
    fixedBuilds.add(buildName(e));
    fixedSessions.add(sessionOf(e));
  }
  const fixedQuotes = fixedSessions.size;
  const builds = [...fixedBuilds];
  const result = (status, detail) => ({ ...base, status, ...detail, builds, fixedQuotes });
  if (!fixedBuilds.size) {
    const note = item.fix.release
      ? `no build with the fix (${item.fix.release} or later) logged this period`
      : 'merged, in no release yet: only a development copy with its commit carries it';
    return result('not exercised', { note });
  }
  if (!sig) return result('check by hand', { note: 'no signature' });
  if (!sig.structured) {
    const named = sig.named.map((cl) => countNamed(cl, events, contains, testSessions));
    const note = named.length
      ? 'free-text signature; its named events, for information'
      : 'free-text signature';
    return result('check by hand', { note, named });
  }
  const patterns = sig.patterns.map((p) =>
    judgePattern(p, events, contains, testSessions, history),
  );
  return result(combine(patterns.map((p) => p.status)), { patterns });
}

// ---------- weekly numbers ----------

export const MIN_TREND_QUOTES = 10;
const LEFT = ['unfamiliar', 'leftRequired', 'noData', 'failed'];
// The numbers the brief tracks week over week, in the brief template's order; `better`: +1 higher
// is better, -1 lower is, 0 neither; `pick`: which number of the ledger's cell (parentheses aside).
// `redefined`: how a ledger's label says the number was counted under its new definition
// (`current`), what changed, and `at`, when it changed, only for a row whose label lagged the count
// (a ledger opened after `at` counted the new way under the old label); without `at` the label alone
// decides. A row redefined more than once lists each change, oldest first; a ledger number counted
// before any of them gets no trend (weeklyRows), and the report names each change it missed.
export const NUMBERS = [
  {
    label: 'Quotes (any carrier · per carrier)',
    match: /^Quotes \(/i,
    show: (k) => `${k.quotes} · ${k.carrierQuotes}`,
    n: (k) => k.quotes,
    better: 0,
  },
  // A printed Progressive quote is done since PR #108 (carrier-reports.mjs finalPage, finalClick; merged
  // 2026-10-20 08:08 UTC); until then the row read "reached the carrier's final page". GEICO's printed
  // quote (/PrintQuote) is done since W48-03 (2026-11-13); until then the row read "… or printed",
  // and the label changed with the count in one commit (no `at`).
  {
    label: "Quotes done (reached the carrier's final page or printed, GEICO's PrintQuote too)",
    match: /^Quotes done/i,
    show: (k) => (k.donePercent == null ? '—' : `${k.donePercent}%`),
    n: (k) => k.donePercent,
    better: 1,
    redefined: [
      {
        name: 'Quotes done',
        at: '2026-10-20T08:08:38Z',
        current: /\bprinted\b/i,
        change:
          'a printed Progressive quote (Print/Send or its PDF) counts as done since 2026-10-20',
      },
      {
        name: 'Quotes done',
        current: /\bGEICO\b/i,
        change:
          "GEICO's printed quote proposal (/PrintQuote) counts as done since 2026-11-13 (W48-03)",
      },
    ],
  },
  {
    label: 'Median minutes for a done quote',
    match: /^Median minutes/i,
    show: (k) => `${k.medianMinutesDone ?? '—'}`,
    n: (k) => k.medianMinutesDone,
    better: -1,
  },
  {
    label: 'Answers filled by the rules, per quote',
    match: /^Answers filled/i,
    show: (k) => `${k.filledPerQuote ?? '—'}`,
    n: (k) => k.filledPerQuote,
    better: 1,
  },
  // Each answer once per quote since W46-07 (PR #293); until then every change event counted. The label
  // changed with the count in one commit, so a ledger whose label doesn't say "once per" counted the
  // old way whenever it was opened (no `at`: a ledger from a build without #293 counts events).
  {
    label: 'Autofilled answers corrected, per 100 filled (each answer once per quote)',
    match: /^Autofilled answers/i,
    show: (k) => `${k.correctedPer100Filled ?? '—'} (${k.corrected})`,
    n: (k) => k.correctedPer100Filled,
    better: -1,
    redefined: {
      name: 'Autofilled answers corrected',
      current: /\bonce per\b/i,
      change:
        'each corrected answer counts once per quote since 2026-11-05 (W46-07); before, every change event counted',
    },
  },
  {
    label: `Left to the agent per quote (${LEFT.join(' / ')})`,
    match: /^Left to the agent/i,
    show: (k) => LEFT.map((r) => k.leftPerQuote?.[r] ?? 0).join(' / '),
    n: (k) => LEFT.reduce((a, r) => a + (k.leftPerQuote?.[r] ?? 0), 0),
    pick: /** @type {const} */ ('sum'),
    better: -1,
  },
  {
    label: 'Problem reports per 10 quotes',
    match: /^Problem reports/i,
    show: (k) =>
      `${k.problemReportsPer10Quotes ?? '—'}${k.problemReportsInTestRuns ? ` (plus ${k.problemReportsInTestRuns} in test runs)` : ''}`,
    n: (k) => k.problemReportsPer10Quotes,
    better: -1,
  },
  {
    label: 'AI requests · error rate',
    match: /^AI requests/i,
    show: (k) => `${k.aiRequests} · ${k.aiErrorPercent ?? '—'}%`,
    n: (k) => k.aiErrorPercent,
    pick: 1,
    better: -1,
  },
  {
    label: 'Restricted actions by the extension (must be 0)',
    match: /^Restricted actions/i,
    show: (k) => `${k.restrictedActions}`,
    n: (k) => k.restrictedActions,
    better: -1,
    zero: true,
  },
];

// The number a ledger cell gives: "46 · 7% (0.9.9: 24 requests, 1 error)" → 7 for pick 1.
/**
 * @param {string|number|null|undefined} cell
 * @param {number|'sum'} pick
 */
export function cellNumber(cell, pick = 0) {
  const nums = [
    ...String(cell ?? '')
      .replace(/\([^)]*\)/g, ' ')
      .matchAll(/-?\d+(?:\.\d+)?/g),
  ].map((m) => Number(m[0]));
  if (!nums.length) return null;
  if (pick === 'sum') return Math.round(nums.reduce((a, b) => a + b, 0) * 10) / 10;
  return nums[pick] ?? null;
}

/**
 * This period's weekly numbers (signals' `kpis`) beside the ledger's, with a trend only when both
 * periods have at least MIN_TREND_QUOTES quotes: below that a change is noise. A ledger number
 * counted before its definition changed (`redefined`: its label lacks the new wording, and, for a
 * row whose label lagged its count, the ledger issue, when `createdAt` is known, was opened before
 * the change) gets no trend either: the
 * two periods count it differently.
 * @param {{quotes: number}} kpis
 * @param {{column?: string, values: Record<string, string>}|null} previous
 * @param {{createdAt?: string|null}} opts  createdAt: when the ledger issue was opened (gh), if known
 */
export function weeklyRows(kpis, previous, { createdAt = null } = {}) {
  const prev = previous?.values ?? {};
  const labels = Object.keys(prev);
  const prevLabel = (row) => labels.find((label) => row.match.test(label));
  const prevQuotes = cellNumber(prev[prevLabel(NUMBERS[0])]);
  const enough =
    kpis.quotes >= MIN_TREND_QUOTES && prevQuotes != null && prevQuotes >= MIN_TREND_QUOTES;
  const counted =
    createdAt && !Number.isNaN(Date.parse(createdAt)) ? new Date(createdAt).toISOString() : null;
  const redefined = [];
  const rows = NUMBERS.map((row) => {
    const label = prevLabel(row);
    const before = label == null ? null : cellNumber(prev[label], row.pick ?? 0);
    const now = row.n(kpis);
    // The ledger's label names the definition it was counted under, unless the row's label lagged its
    // count (`at`) and the issue was opened after the change (its label copied from an older report).
    const missed =
      label == null
        ? []
        : []
            .concat(row.redefined ?? [])
            .filter((d) => !d.current.test(label) && !(d.at && counted && counted >= d.at));
    const old = missed.length > 0;
    if (old && before != null)
      redefined.push({ name: missed[0].name, change: missed.map((d) => d.change).join('; and ') });
    let trend = '—';
    if (row.zero && now > 0) trend = 'must be 0';
    else if (now == null || before == null) trend = '—';
    else if (!enough) trend = 'too few quotes';
    else if (old) trend = 'definition changed';
    else if (now === before) trend = 'same';
    else
      trend = `${now > before ? 'up' : 'down'}${row.better ? (now > before === row.better > 0 ? ' (better)' : ' (worse)') : ''}`;
    return {
      label: row.label,
      now: row.show(kpis),
      before: label == null ? '—' : prev[label],
      trend,
    };
  });
  return {
    column: previous?.column ?? 'Last period',
    quotes: kpis.quotes,
    prevQuotes,
    enough,
    rows,
    redefined,
  };
}

// ---------- the report ----------

/** Events the period holds: received at or after `since` (as the signals report counts them). */
export const inPeriod = (events, since) =>
  since ? events.filter((e) => receivedAt(e) >= new Date(since).toISOString()) : events;

const cell = (s) =>
  String(s ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
const n = (x, one, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;

function evidence(r) {
  const parts = [];
  const merged = r.prs.filter((p) => p.state === 'MERGED' && p.onMain);
  if (merged.length || r.fix) {
    const commits = merged.length
      ? merged.map((p) => `#${p.number} → ${String(p.mergeCommit).slice(0, 7)}`)
      : r.fix.commits.map((c) => c.slice(0, 7));
    const release = r.fix?.release ? `first in ${r.fix.release}` : 'unreleased';
    parts.push(`${commits.join(', ')}, ${release}`);
  }
  if (r.note) parts.push(r.note);
  if (r.lookup) parts.push(`lookup failed: ${r.lookup}`);
  if (r.builds?.length)
    parts.push(`fixed builds: ${r.builds.join(', ')} (${n(r.fixedQuotes, 'quote')})`);
  const other = (p) =>
    `${p.older ? `; ${p.older} on older builds` : ''}${p.unplaced ? `; ${p.unplaced} on builds that can't be placed` : ''}`;
  const testCount = (tests) => (tests ? `, ${tests} test` : '');
  for (const p of r.patterns ?? []) {
    const only = `${p.testOnly ? ' (test runs only)' : ''}${p.unmatchedText ? ' (its text never matched an event, on any build: reworded? match on `code=`)' : ''}`;
    let result;
    if (p.kind === 'symptom') {
      result = `${p.quotes} of ${n(p.reached, 'quote')} that reached it${testCount(p.reachedTests)}`;
    } else if (p.missing) {
      result = `missing on ${p.missing} of ${n(p.reached, 'quote')}`;
    } else {
      result = n(p.quotes, 'quote') + testCount(p.tests);
    }
    parts.push(`\`${p.text}\`: ${result}${only}${other(p)}`);
  }
  for (const x of r.named ?? []) {
    const result = n(x.quotes, 'quote') + testCount(x.tests);
    parts.push(`\`${x.text}\` on fixed builds: ${result}${other(x)}`);
  }
  return parts.join(' · ');
}

/**
 * The report as Markdown: the brief's "Last period's decisions" and "Weekly numbers".
 * `r.noTestList`: the warning readTestList gave when there was no test-run list (signals.mjs).
 */
export function markdown(r) {
  const L = [];
  L.push(
    `# Ledger check: ${r.ledger.title || 'weekly-review ledger'}${r.ledger.number ? ` (#${r.ledger.number})` : ''}`,
    '',
  );
  L.push(
    `Events received since ${r.since ? r.since.slice(0, 16).replace('T', ' ') : 'the start'} UTC: ${n(r.quotes, 'quote')}${r.testRunsLeftOut ? `, plus ${n(r.testRunsLeftOut, 'test run')} the weekly numbers leave out (the items' counts keep them, marked "test")` : ''}. Read only: the ledger isn't changed. IDs, builds and counts only, no client data.`,
    '',
  );
  if (r.noTestList) L.push(`**${r.noTestList}**`, '');
  L.push("## Last period's decisions", '');
  L.push('| ID | Title | Status (proposed) | Evidence |', '| --- | --- | --- | --- |');
  for (const x of r.items) {
    L.push(
      `| ${x.id}${x.inComment ? '*' : ''} | ${cell(x.title)} | ${x.status} | ${cell(evidence(x))} |`,
    );
  }
  L.push(
    '',
    "Proposed from counts of quotes, for the reviewer to confirm: **verified** (on a build with the fix, the expected event was there, or the scenario ran without the symptom), **recurred** (the symptom on a build with the fix, or the expected event missing where it should be), **not exercised** (no build with the fix reached it); **(test runs only)**: every quote it rests on is a test run, so no quote by an agent has shown it yet. A build contains a fix when its commit descends from the fix's merge commit, else when its version is at least the first release after it.",
  );
  if (r.items.some((x) => x.named))
    L.push(
      '',
      'A free-text signature is not judged: whether it describes the fix or the symptom is yours to read. The counts of the events it names in backticks are information only; write it as `expect …` or `symptom …` to have it judged.',
    );
  if (r.items.some((x) => x.inComment))
    L.push('', '`*`: the line is only in a comment. The issue body is the ledger: move it there.');
  const w = r.weekly;
  L.push('', '## Weekly numbers', '');
  L.push(
    `| Number | This period (${n(w.quotes, 'quote')}) | ${cell(w.column)}${w.prevQuotes != null ? ` (${n(w.prevQuotes, 'quote')})` : ''} | Trend |`,
    '| --- | --- | --- | --- |',
  );
  for (const row of w.rows)
    L.push(`| ${row.label} | ${cell(row.now)} | ${cell(row.before)} | ${row.trend} |`);
  L.push(
    '',
    w.enough
      ? "Trend: this period against the ledger's."
      : `No trend called: a period has fewer than ${MIN_TREND_QUOTES} quotes.`,
  );
  for (const x of w.redefined ?? [])
    L.push(
      '',
      `**${x.name}: two definitions.** ${cell(w.column)}'s number was counted before the change (${x.change}); this period's follows it, so no trend is called.`,
    );
  L.push(
    '',
    '## Builds this period',
    '',
    '| Build | Quotes | Merged fixes it contains |',
    '| --- | --- | --- |',
  );
  for (const b of r.builds) L.push(`| ${b.name} | ${b.quotes} | ${cell(b.fixes)} |`);
  if (r.notes?.length) L.push('', '## Notes', '', ...r.notes.map((x) => `- ${x}`));
  return `${L.join('\n')}\n`;
}
