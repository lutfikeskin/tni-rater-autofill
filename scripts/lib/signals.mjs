// What a period's usage events say that the review (scripts/review.mjs) doesn't show: which builds
// logged them, how far quotes got, what was left to the agent and why, what held Continue, fill
// errors, signs the carrier changed a page, fields the server dropped, the AI assistant by build,
// and each problem report with its build and what the fill was doing around it.
//
// A reporter only: counts and lists, no suggestions (learn.mjs owns those), but for the fieldAliases
// line Renames to review proposes for a renamed field (renamesToReview). For the weekly review
// (.claude/skills/weekly-review), where "which build" tells a problem already fixed from a live one.

import { answerOnce, markedTests } from '../../server/service/sessions.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { quoteSessions } from './events.mjs';
import { carrierRefusal, reportsOf } from './carrier-reports.mjs';
import { NEVER_ADVANCE, cleanAdvanceLabel } from '../../src/restricted.js';
import { receivedAt } from './daily.mjs';
import { defaultsInForce, isOwnDefault } from './agent-defaults.mjs';
import { isRenameShape } from '../../src/kit/rename-shape.js';

/**
 * Fields read from archived events, including older extension versions.
 * An event carries only the fields for its type. The current writer's
 * required fields may be absent in the historical log.
 * @typedef {object} ReportEvent
 * @property {string} [type]
 * @property {string} [session]
 * @property {string} [carrier]
 * @property {string} [page]
 * @property {string} [step]
 * @property {string} [t]
 * @property {string} [receivedAt]
 * @property {string} [agent]
 * @property {string} [install]
 * @property {number} [seq]
 * @property {string} [v]
 * @property {string} [channel]
 * @property {string} [commit]
 * @property {string} [rules]
 * @property {string} [run]
 * @property {string} [view]
 * @property {string} [key]
 * @property {string} [q]
 * @property {string} [label]
 * @property {string} [by]
 * @property {string} [source]
 * @property {string} [vsAutofill]
 * @property {string} [result]
 * @property {string} [kind]
 * @property {string} [reason]
 * @property {string} [mark]
 * @property {string} [code]
 * @property {string} [text]
 * @property {string} [error]
 * @property {string} [where]
 * @property {string} [auto]
 * @property {string} [decision]
 * @property {string} [leaveWhy]
 * @property {unknown} [advanced]
 * @property {unknown[]} [clicked]
 * @property {unknown[]} [renamed]
 * @property {string[]} [dropped]
 * @property {string[]} [matchesIntake]
 * @property {string[]} [blockerList]
 * @property {string[]} [ruleIds]
 * @property {string[]} [stack]
 * @property {boolean} [retried]
 * @property {boolean} [autofilled]
 * @property {boolean} [pageChanged]
 * @property {boolean} [review]
 * @property {boolean} [background]
 * @property {number} [blockers]
 * @property {number} [ms]
 * @property {number} [hiddenMs]
 * @property {number} [count]
 * @property {number} [items]
 * @property {number} [suggested]
 * @property {number} [filled]
 * @property {number} [unknown]
 * @property {number} [reworded]
 * @property {import('../../types.js').AmbiguousContinue} [ambiguousContinue]
 * @property {{os?: string, chrome?: number}} [platform]
 * @property {Record<string, unknown>} [values]
 * @typedef {{total?: object, decided?: object, quotes?: number, entries?: number, proposed?: number}} AnswerTotals
 */

// Numbers and quoted values masked, so one problem across vehicles, amounts and options counts once.
export const mask = (s) => String(s ?? '').replace(/"[^"]*"/g, '"…"').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
// Actions the extension must never take itself: the fill engine's own list (src/restricted.js
// NEVER_ADVANCE), signing, paying and discarding a form among them. "Save & Continue" is not one, as
// in pagekit, which reads it as Continue.
export const RESTRICTED = NEVER_ADVANCE;
// Minimum support for "Typed from the intake, unanswered by a fill": at least 3 quotes and at least
// 20% of the quotes that reached the page (or step) in the period, so one-off edits stay out while
// recurring ignored or unmapped intake boxes surface.
export const TYPED_FROM_INTAKE_MIN_QUOTES = 3;
export const TYPED_FROM_INTAKE_MIN_SHARE = 0.2;
const TYPED_FROM_INTAKE_MAX_ROWS = 15;
const FILL_ANSWERED = new Set(['filled', 'kept']);
const fillAnswered = (e) => e.type === 'fill_field' && FILL_ANSWERED.has(e.result);
const CHOICE_KINDS = new Set(['select', 'radio', 'checkbox', 'combo']);
const isTypedKind = (kind) => !!kind && !CHOICE_KINDS.has(kind);
const pageOf = (e) => `${e.page}${e.step ? ` › ${mask(e.step)}` : ''}`;
const pageKey = (e) => `${e.carrier}|${pageOf(e)}`;
const questionOf = (e) => (e.q ? `q:${e.q}` : e.label ? `label:${mask(e.label)}` : null);
const normalizeIntakePath = (p) => String(p).replace(/:part$/, '').replace(/\[\d+\]/g, '[]');
const agentId = (e) => {
  const initials = String(e.agent ?? '').trim().toUpperCase();
  if (initials) return `agent:${initials}`;
  return e.install ? `install:${e.install}` : null;
};
// The retry tally's lines (below) name a page, not a button: never a restricted action themselves.
const RETRIED = 'Continue clicked again on ';
const clickedAction = (action) => !action.startsWith(RETRIED) && isRestricted(action);
export const isRestricted = (action) => {
  const isAdvance = action.startsWith('advance ');
  const unquoted = action.replace(/^(helper|advance) /, '').replace(/^"(.*)"$/, '$1');
  const label = isAdvance ? cleanAdvanceLabel(unquoted).replace(/^save\s*(?:&|and)\s*continue$/i, 'continue') : unquoted;
  return RESTRICTED.test(label);
};
const tally = (map, key, n = 1) => map.set(key, (map.get(key) ?? 0) + n);
const top = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n);
const topGroups = (groups, n) => top([...groups].map(([key, sessions]) => [key, sessions.size]), n);

function median(values) {
  values.sort((a, b) => a - b);
  return values.length ? Math.round(values[Math.floor(values.length / 2)]) : null;
}

const build = (e) => `${e.v ?? '?'} ${e.channel ?? '?'}`;
const where = (e) => `${e.carrier ?? '?'} ${e.page ?? '?'}${e.step ? ` › ${mask(e.step)}` : ''}`;
// Compare versions numerically ("0.9.10" after "0.9.9").
const byVersion = (a, b) => {
  const pa = String(a).split(/[.\s]/).map(Number);
  const pb = String(b).split(/[.\s]/).map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return String(a).localeCompare(String(b));
};

// Where a quote is done, per carrier (carrier-reports.mjs finalPage, finalClick): a heuristic for
// the weekly numbers, not a carrier's definition. The panel's own page strip (a carrier's
// `quoteSteps`) is a separate list.
const finalPage = (carrier, page) => !!reportsOf(carrier)?.finalPage.test(page ?? '');
const finalClick = (e) => {
  const c = reportsOf(e.carrier)?.finalClick;
  return e.type === 'agent_click' && !!c && c.page.test(e.page) && c.text.test(String(e.text ?? '').trim());
};
// A carrier's login page reached in the middle of a quote: the carrier's session ran out.
const loginPage = (e) => !!reportsOf(e.carrier)?.loginPage.test(e.page ?? '');

// A test run: an intake the agent marked as a test (`test` on intake_loaded), or one of the
// fingerprints the reviewer listed (`testIntakes`, full or leading hex).
export const MIN_TEST_PREFIX = 8;
// A short or non-hex line would match unrelated quotes: refused rather than hiding them.
const intakePrefixes = (ids) => [...ids].map((x) => String(x).trim().toLowerCase()).filter(Boolean);
const badFingerprints = (list) => list.filter((x) => x.length < MIN_TEST_PREFIX || !/^[0-9a-f]+$/.test(x));
// `agent:AD` in the test-run list: the maintainer's initials, not a fingerprint.
const AGENT_LINE = 'agent:';
const tooShort = (bad) => `Test fingerprints need at least ${MIN_TEST_PREFIX} hex characters: ${bad.join(', ')}`;

// What the reports say without a local list (a git worktree, CI or another computer has no
// reviews/test-intakes.txt).
export const NO_TEST_LIST = 'No test-run list: the maintainer\'s test quotes are counted as agents\' work (fixture intakes and intakes marked as a test are still left out). Pass --tests <file>; from a git worktree, the main checkout\'s reviews/test-intakes.txt.';
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// Intake PDFs that are tests wherever the review runs: the committed fixtures and the generated
// synthetic intakes. Not client data, so their fingerprints need no local list.
const FIXTURE_PDFS = ['test/fixtures', 'dist/synthetic-intakes/pdfs'];
const pdfsIn = (dir) => (fs.existsSync(dir)
  ? fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile() && /\.pdf$/i.test(e.name)).map((e) => path.join(e.parentPath, e.name))
  : []);

/**
 * The test-run list every review script uses: the fingerprints in `tests` (a file), else in
 * <root>/reviews/test-intakes.txt when there is one, plus the SHA-256 of every PDF under
 * test/fixtures/ and dist/synthetic-intakes/pdfs/. A line `agent:<initials>` names the
 * maintainer's own initials instead (testSessionsOf: every quote on a computer that ever used them).
 * Throws when `tests` is missing or a line isn't at least MIN_TEST_PREFIX hex characters.
 * @param {{tests?: string|null, root?: string}} opts  root: the repository (default this one)
 * @returns {{file: string|null, intakes: string[], agents: string[], warning: string|null}}  file:
 *   the list read; agents: the initials, upper case; warning: NO_TEST_LIST when there was none,
 *   for stderr and the report
 */
export function readTestList({ tests = null, root = REPO } = {}) {
  if (tests && !fs.existsSync(tests)) throw new Error(`--tests ${tests}: no such file.`);
  const fallback = path.join(root, 'reviews', 'test-intakes.txt');
  const file = tests || (fs.existsSync(fallback) ? fallback : null);
  const lines = file ? fs.readFileSync(file, 'utf8').split(/\r\n|\r|\n/).map((l) => l.replace(/#.*/, '').trim().toLowerCase()).filter(Boolean) : [];
  const agents = [...new Set(lines.filter((l) => l.startsWith(AGENT_LINE)).map((l) => l.slice(AGENT_LINE.length).trim().toUpperCase()))];
  if (agents.includes('')) throw new Error(`${file}: an ${AGENT_LINE} line needs the initials after it.`);
  const listed = lines.filter((l) => !l.startsWith(AGENT_LINE));
  const bad = badFingerprints(listed);
  if (bad.length) throw new Error(`${file}: ${tooShort(bad)}`);
  const fixtures = FIXTURE_PDFS.flatMap((dir) => pdfsIn(path.join(root, dir))).map((f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex'));
  return { file, intakes: [...new Set([...listed, ...fixtures])], agents, warning: file ? null : NO_TEST_LIST };
}

// The sessions that are test runs: an intake loaded as one (marked before, `test` on
// intake_loaded) or listed (`testIntakes`), a quote on the maintainer's computers (`agents`: every
// install that ever sent one of those initials, so a quote sent before they were typed in counts
// too), and the agent's latest mark in the panel (intake_marked: marked, or unmarked after).
// Shared with the review (scripts/review.mjs).
const maintainerMatcher = (events, agents) => {
  const own = new Set([...agents].map((a) => String(a).trim().toUpperCase()).filter(Boolean));
  if (!own.size) return () => false;
  const installs = new Set(events.filter((e) => e.install && own.has(String(e.agent ?? '').toUpperCase())).map((e) => e.install));
  return (e) => own.has(String(e.agent ?? '').toUpperCase()) || (!!e.install && installs.has(e.install));
};

/**
 * @param {ReportEvent[]} all
 * @param {Iterable<string>} testIntakes
 * @param {{agents?: Iterable<string>}} options
 */
export function testSessionsOf(all, testIntakes = [], { agents = [] } = {}) {
  const listed = intakePrefixes(testIntakes);
  const bad = badFingerprints(listed);
  if (bad.length) throw new Error(tooShort(bad));
  return markedTests(all, listed, maintainerMatcher(all, agents));
}

// The test runs the learner's reports leave out (learn-rules, rule-proposals). A capped export or a
// slice of days can lack a quote's intake_loaded, which testSessionsOf reads, while its other
// events still carry the intake's fingerprint (learn() counts support by it) or install/initials:
// those are matched too, unless the agent's latest mark in the panel says the quote is no test
// (CodeRabbit on PR #369).
export function learnerTestRuns(events, testIntakes = [], { agents = [] } = {}) {
  const tests = testSessionsOf(events, testIntakes, { agents });
  const listed = intakePrefixes(testIntakes);
  const maintainers = maintainerMatcher(events, agents);
  const marks = new Map();
  for (const e of events) if (e.type === 'intake_marked' && e.session) marks.set(e.session, e.test === true);
  for (const e of events) {
    if (!e.session || marks.get(e.session) === false) continue;
    if ((e.intakeId && listed.some((id) => String(e.intakeId).toLowerCase().startsWith(id))) || maintainers(e)) tests.add(e.session);
  }
  return tests;
}

/**
 * How each quote ended on each carrier it went to: done (its final page or final click, after this
 * quote's own fill there), declined (the carrier stopped it), or stopped at its last page; with its
 * first and last carrier event, and how often the carrier's login came up in the middle (its
 * session ran out). Shared by the weekly numbers and the quoting history warehouse (warehouse.mjs).
 * @param {ReportEvent[]} events  in time order
 * @param {Set<string>} quotes  the sessions to report
 * @returns {{carrier, session, first: number, last: number, lastPage: string|null, done: boolean, declined: boolean, logins: number, seenWork: boolean}[]}
 */
export function quoteOutcomes(events, quotes) {
  const perQuote = new Map();
  for (const e of events) {
    if (!quotes.has(e.session) || !e.carrier || !e.page) continue;
    const k = `${e.carrier}|${e.session}`;
    const q = perQuote.get(k) ?? { carrier: e.carrier, session: e.session, first: Date.parse(e.t), last: Date.parse(e.t), lastPage: null, done: false, declined: false, logins: 0, seenWork: false };
    const t = Date.parse(e.t);
    q.first = Math.min(q.first, t);
    q.last = Math.max(q.last, t);
    const page = pageOf(e);
    if (['page_view', 'fill_run', 'page_layout', 'fill_field', 'field_change'].includes(e.type)) q.lastPage = page;
    if (e.type === 'fill_run') q.seenWork = true;
    // Only after this quote's own fill: the page the panel opens on may be the previous client's
    // confirmation, or an old quote the agent reopened.
    if (q.seenWork && (finalPage(e.carrier, page) || finalPage(e.carrier, e.page) || finalClick(e))) q.done = true;
    // Only the carrier's refusal (carrier-reports.mjs carrierRefusal: Progressive's DeclinationNotice,
    // GEICO's referral); a stop step (GEICO's, a final page) is the agent's part of a quote that got
    // there, and GEICO's Add USDOT Number screen waits on the agent's answer (W48-03).
    if (e.type === 'fill_run' && (e.blockerList ?? []).some((b) => carrierRefusal(e.carrier, b))) q.declined = true;
    if (e.type === 'page_view' && loginPage(e) && q.seenWork) q.logins++;
    perQuote.set(k, q);
  }
  return [...perQuote.values()];
}

// Renames to review: each known question a carrier's page showed under another data-model name, by
// (carrier, page, field -> now), a one-address carrier's step its page, with its runs, installs and
// first and last day, and what the rule would need: the `fieldAliases` line for a parsed new name, or,
// when the page adapter couldn't read the new id, its masked shape (src/kit/rename-shape.js); and
// where the rule is. A proposal only, never an edit: a "rename" may be another question sharing the
// wording (Progressive's DBA became its own rule, DBAPrefillOptions), so the maintainer decides.
// A line is given only for a name of letters, digits, _ and . (a data-model name, as fieldKeyOf in
// src/usage.js reads one): the log is uploaded text.
export function renamesToReview(runs, { root = REPO } = {}) {
  const found = new Map();
  for (const r of runs) {
    // One run counts once per rename, however many boxes of it showed the same one.
    const seen = new Set();
    const page = r.step ? pageOf(r) : r.page ?? null;
    for (const x of r.renamed ?? []) {
      if (!x || typeof x !== 'object' || typeof x.field !== 'string') continue;
      const now = typeof x.now === 'string' && x.now ? x.now : null;
      // Masked shapes of one field count together (an id with random letters differs every load); the
      // row shows the first and how many different ones there were.
      const shape = isRenameShape(now);
      const key = JSON.stringify([r.carrier ?? null, page, x.field, shape ? 'shape' : now]);
      const c = found.get(key) ?? { carrier: r.carrier ?? null, page, field: x.field, now, shape, shapes: new Set(), runs: 0, installs: new Set(), first: null, last: null };
      if (shape) c.shapes.add(now);
      if (seen.has(key)) continue;
      seen.add(key);
      c.runs++;
      if (r.install) c.installs.add(r.install);
      const day = receivedAt(r).slice(0, 10);
      if (day && (!c.first || day < c.first)) c.first = day;
      if (day && (!c.last || day > c.last)) c.last = day;
      found.set(key, c);
    }
  }
  const files = new Map();
  const carrierFile = (carrier) => {
    if (!files.has(carrier)) {
      const file = `src/carriers/${carrier}.js`;
      try { files.set(carrier, { file, lines: fs.readFileSync(path.join(root, file), 'utf8').split('\n') }); } catch { files.set(carrier, null); }
    }
    return files.get(carrier);
  };
  return [...found.values()].map((c) => {
    const src = carrierFile(String(c.carrier ?? '').replace(/[^\w-]/g, ''));
    const comment = (l) => /^\s*(\/\/|\*|\/\*)/.test(l);
    const fieldOf = (l) => (comment(l) ? undefined : /\bfield:\s*(['"])(.*?)\1/.exec(l)?.[2]);
    // The rules naming the field, comment lines left out. A rule's page is set elsewhere in the file,
    // so the page can't narrow them: several matches are said, and the first is shown.
    const hits = src ? src.lines.flatMap((l, i) => (fieldOf(l) === c.field ? [i] : [])) : [];
    const at = hits.length ? hits[0] : -1;
    // A rule that has aliases already (on its line or the next two) gets the new name added to them.
    const next = at < 0 ? -1 : src.lines.slice(at + 1, at + 3).findIndex((l) => /\bfield:|^\s*\{/.test(l));
    const own = at < 0 ? [] : src.lines.slice(at, next < 0 ? at + 3 : at + 1 + next);
    const have = at < 0 ? null : own.join(' ').match(/fieldAliases:\s*\[([^\]]*)\]/)?.[1].trim() ?? null;
    const quoted = c.now && !c.shape && /^[\w.]+$/.test(c.now) ? `'${c.now}'` : null;
    const aliased = Boolean(quoted && have && have.split(',').some((a) => a.trim() === quoted || a.trim() === `"${c.now}"`));
    // A new name that is another rule's own field is a different question, not a rename.
    const other = c.now && !c.shape && src ? src.lines.findIndex((l) => fieldOf(l) === c.now) : -1;
    const { shapes, ...rest } = c;
    return {
      ...rest, installs: c.installs.size, shapes: shapes.size,
      rule: at < 0 ? null : `${src.file}:${at + 1}`,
      ruleMatches: hits.length,
      aliased,
      otherRule: other < 0 ? null : `${src.file}:${other + 1}`,
      alias: quoted && !aliased && other < 0 ? `fieldAliases: [${have ? `${have}, ` : ''}${quoted}]` : null,
    };
  }).sort((a, b) => b.installs - a.installs || b.runs - a.runs || String(a.field).localeCompare(b.field));
}

/**
 * @param {ReportEvent[]} all  every event (loadEvents), for which sessions are quotes
 * @param {{since?: string|null, top?: number, testIntakes?: Iterable<string>, testAgents?: Iterable<string>, answerKey?: AnswerTotals|null, root?: string}} opts  since: ISO
 *   time the server received them from; testIntakes: intake fingerprints whose quotes are tests;
 *   testAgents: maintainer initials whose installs' quotes are tests (readTestList().agents);
 *   answerKey: today's rules scored against TNI's answer key (answer-key.mjs scoreKey: `total`,
 *   `decided`, `quotes`, `entries`, `proposed`), when one is configured
 */
export function signals(all, { since = null, top: n = 12, testIntakes = [], testAgents = [], answerKey = null, root = REPO } = {}) {
  // An unparsable `since` means no period, not an error.
  const from = since && !Number.isNaN(Date.parse(since)) ? new Date(since).toISOString() : null;
  const testSessions = testSessionsOf(all, testIntakes, { agents: testAgents });
  const periodAll = from ? all.filter((e) => receivedAt(e) >= from) : all;
  // Test runs are left out of everything below, and counted.
  const events = periodAll.filter((e) => !testSessions.has(e.session));
  const quotes = quoteSessions(all);
  const inPeriod = new Set(events.filter((e) => e.type === 'intake_loaded' && quotes.has(e.session)).map((e) => e.session));

  // Builds: which version and copy (store zip, unpacked, repository files) logged the period's events.
  const builds = new Map();
  for (const e of events) {
    const k = build(e);
    const b = builds.get(k) ?? { version: e.v ?? '?', channel: e.channel ?? '?', commits: new Set(), rules: new Set(), events: 0, quotes: new Set(), agents: new Set(), first: receivedAt(e), last: receivedAt(e) };
    b.events++;
    if (e.commit) b.commits.add(e.commit);
    if (e.rules) b.rules.add(e.rules);
    if (inPeriod.has(e.session)) b.quotes.add(e.session);
    if (e.agent) b.agents.add(e.agent);
    if (receivedAt(e) < b.first) b.first = receivedAt(e);
    if (receivedAt(e) > b.last) b.last = receivedAt(e);
    builds.set(k, b);
  }

  // How far quotes got: per carrier, how many of the period's quotes reached each page (a
  // one-address application's steps as pages; a heading's counts masked), in the order quotes
  // usually reach them (the median of each page's place among a quote's pages on that carrier).
  const funnel = new Map();
  const reached = new Map();
  for (const e of events) {
    if (!inPeriod.has(e.session) || !e.carrier || !e.page || !['page_view', 'fill_run', 'page_layout', 'fill_field'].includes(e.type)) continue;
    const k = pageKey(e);
    const s = reached.get(k) ?? new Map();
    if (!s.has(e.session)) s.set(e.session, Date.parse(e.t));
    reached.set(k, s);
  }
  const visits = new Map();
  for (const [k, s] of reached) {
    const carrier = k.split('|')[0];
    for (const [session, t] of s) {
      const v = visits.get(`${carrier}|${session}`) ?? [];
      v.push([k, t]);
      visits.set(`${carrier}|${session}`, v);
    }
  }
  const place = new Map();
  const onCarrier = new Map();
  for (const [cs, v] of visits) {
    tally(onCarrier, cs.split('|')[0]);
    v.sort((a, b) => a[1] - b[1]).forEach(([k], i) => place.set(`${k}|${cs.split('|')[1]}`, i));
  }
  for (const [k, s] of reached) {
    const [carrier, page] = k.split('|');
    const ranks = [...s.keys()].map((session) => place.get(`${k}|${session}`)).sort((a, b) => a - b);
    const list = funnel.get(carrier) ?? { quotes: onCarrier.get(carrier) ?? 0, pages: [] };
    list.pages.push({ page, quotes: s.size, rank: ranks[Math.floor(ranks.length / 2)] });
    funnel.set(carrier, list);
  }
  for (const list of funnel.values()) list.pages.sort((a, b) => a.rank - b.rank || b.quotes - a.quotes);

  // Left to the agent: each question once per quote, page and unit (fills repeat on a page).
  const left = new Map();
  const leftQuestions = new Map();
  const failed = new Map();
  const failedCodes = new Map();
  for (const e of events) {
    if (e.type !== 'fill_field' || FILL_ANSWERED.has(e.result)) continue;
    const once = `${e.session}|${e.page}|${e.view ?? ''}|${e.key ?? e.q ?? ''}|${e.label ?? ''}`;
    const r = left.get(e.result) ?? new Set();
    if (r.has(once)) continue;
    r.add(once);
    left.set(e.result, r);
    const q = leftQuestions.get(e.result) ?? new Map();
    tally(q, `${where(e)}: "${mask(e.label)}"`);
    leftQuestions.set(e.result, q);
    // By its code (types.js FailCode), so a reworded message stays one row; a build before codes by
    // its masked text.
    if (e.result === 'failed') {
      tally(failed, `${where(e)}: "${mask(e.label)}" · ${e.code ?? mask(e.reason)}`);
      tally(failedCodes, e.code ?? `no code: ${mask(e.reason)}`);
    }
  }

  // Typed from the intake on questions no fill answered: catches ignored or unmapped boxes where
  // agents keep typing a value the intake already holds. Each quote counts once per question and
  // once per matched intake path (paths only, never values).
  const filledQuestions = new Set();
  for (const e of events) {
    if (!fillAnswered(e) || !e.carrier || !e.page) continue;
    const q = questionOf(e);
    if (q) filledQuestions.add(`${e.session}|${pageKey(e)}|${q}`);
  }
  const typedMap = new Map();
  for (const e of events) {
    if (e.type !== 'field_change' || e.by !== 'agent' || e.autofilled || !isTypedKind(e.kind)) continue;
    if (!Array.isArray(e.matchesIntake) || !e.matchesIntake.length) continue;
    if (!inPeriod.has(e.session) || !e.carrier || !e.page) continue;
    const q = questionOf(e);
    if (!q) continue;
    const pk = pageKey(e);
    if (filledQuestions.has(`${e.session}|${pk}|${q}`)) continue;
    const k = `${pk}|${q}`;
    let row = typedMap.get(k);
    if (!row) {
      row = { carrier: e.carrier, page: pageOf(e), pageKey: pk, question: q, label: e.label ? mask(e.label) : q, quotes: new Set(), agents: new Set(), paths: new Map() };
      typedMap.set(k, row);
    } else if (row.label === row.question && e.label) {
      row.label = mask(e.label);
    }
    row.quotes.add(e.session);
    const ag = agentId(e);
    if (ag) row.agents.add(ag);
    for (const raw of e.matchesIntake) {
      const p = normalizeIntakePath(raw);
      (row.paths.get(p) ?? row.paths.set(p, new Set()).get(p)).add(e.session);
    }
  }
  const typedFromIntake = [...typedMap.values()]
    .map((r) => {
      const count = r.quotes.size;
      const reachedQuotes = reached.get(r.pageKey)?.size ?? 0;
      const share = reachedQuotes ? count / reachedQuotes : 0;
      return {
        carrier: r.carrier,
        page: r.page,
        question: r.question,
        label: r.label,
        quotes: count,
        reached: reachedQuotes,
        percent: reachedQuotes ? Math.round(share * 100) : 0,
        paths: [...r.paths.entries()].map(([p, s]) => [p, s.size]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
        agents: r.agents.size,
        _share: share,
      };
    })
    .filter((r) => r.quotes >= TYPED_FROM_INTAKE_MIN_QUOTES && r._share >= TYPED_FROM_INTAKE_MIN_SHARE)
    .sort((a, b) => b.quotes - a.quotes || b._share - a._share || a.carrier.localeCompare(b.carrier) || a.page.localeCompare(b.page) || a.label.localeCompare(b.label))
    .map(({ _share, ...r }) => r);

  // What held Continue (fill_run blockerList), per quote.
  const blockers = new Map();
  for (const e of events) {
    if (e.type !== 'fill_run') continue;
    for (const b of new Set((e.blockerList ?? []).map((x) => `${e.carrier} ${e.page}: ${mask(typeof x === 'string' ? x : JSON.stringify(x))}`))) {
      const s = blockers.get(b) ?? new Set();
      s.add(e.session);
      blockers.set(b, s);
    }
  }

  const runs = events.filter((e) => e.type === 'fill_run');
  // Fills while the quote tab was in the background or its page hidden (audit 2026-11-07, FLOW-12):
  // Chrome slows a hidden tab's timers. Their median time against the others', per carrier, to
  // judge whether the slowdown is worth saying in the dock.
  const hiddenFills = {};
  const msMedian = (list) => median(list.filter(Number.isFinite));
  for (const carrier of [...new Set(runs.map((r) => r.carrier))].sort()) {
    const mine = runs.filter((r) => r.carrier === carrier && r.auto !== 'stop');
    const hidden = mine.filter((r) => r.background || r.hiddenMs > 0);
    if (!hidden.length) continue;
    hiddenFills[carrier] = { runs: mine.length, background: mine.filter((r) => r.background).length, hidden: mine.filter((r) => r.hiddenMs > 0).length,
      medianMs: msMedian(hidden.map((r) => r.ms)), medianMsOthers: msMedian(mine.filter((r) => !hidden.includes(r)).map((r) => r.ms)) };
  }
  // Software defects show in test runs too: page changes, the extension's clicks, errors, dropped
  // fields and problem reports count every run of the period, a test run's marked as one.
  const allRuns = periodAll.filter((e) => e.type === 'fill_run');
  const changed = new Map();
  for (const r of allRuns) {
    if (r.pageChanged) tally(changed, `${r.carrier} ${r.page}: page looked changed`);
    if (r.reworded > 0) tally(changed, `${r.carrier} ${r.page}: ${r.reworded} known question(s) reworded`);
    for (const name of r.renamed ?? []) tally(changed, `${r.carrier} ${r.page}: renamed ${mask(typeof name === 'string' ? name : JSON.stringify(name))}`);
  }

  // What the extension itself clicked: helpers (`clicked`) and continuation (`advanced`). Any that
  // reads as a restricted action (submit, bind, buy, …) is a safety finding; expected none.
  const actions = new Map();
  for (const r of allRuns) {
    for (const c of r.clicked ?? []) tally(actions, `helper ${String(typeof c === 'string' ? c : JSON.stringify(c)).replace(/:\d+$/, '')}`);
    if (r.advanced) tally(actions, `advance "${typeof r.advanced === 'string' ? r.advanced : JSON.stringify(r.advanced)}"`);
    // A Continue clicked a second time because its page stayed unchanged for about 6 s (`retried`):
    // whether the retry still earns its place. A retry fill held before Continue (Let me look first, a
    // blocker) clicked nothing. Its button's own text is checked above (`advanced`), so this line,
    // which names the page (Save Quote, say), isn't read as a restricted action.
    if (r.retried && r.advanced) tally(actions, `${RETRIED}${r.carrier} ${r.page}`);
  }
  // A Continue pressed while another separate button read as Continue too (`ambiguousContinue`, log
  // only: the press is unchanged): per carrier, page and step (one-address carriers' steps share a
  // page), by what the others are (in a dialog, in another form, a top and bottom bar's pair), to
  // decide whether Continue needs a refusal there.
  const ambiguousContinues = new Map();
  for (const r of allRuns) {
    const a = r.ambiguousContinue;
    if (!a || !Number.isSafeInteger(a.n)) continue;
    const kinds = [a.dialog ? `${a.dialog} in a dialog${a.clickedDialog ? ' (the pressed one too)' : ''}` : '', a.form ? `${a.form} in another form` : '', a.pair ? `${a.pair} same-words pair` : ''].filter(Boolean);
    tally(ambiguousContinues, `${where(r)}: ${a.n} buttons${kinds.length ? `, ${kinds.join(', ')}` : ''}`);
  }
  const restricted = [...actions].filter(([a]) => clickedAction(a));

  const fillErrors = new Map();
  for (const e of periodAll.filter((x) => x.type === 'fill_error')) tally(fillErrors, `${build(e)} · ${where(e)}: ${mask(e.error)}`);
  const layoutErrors = new Map();
  for (const e of periodAll.filter((x) => x.type === 'layout_error')) tally(layoutErrors, `${build(e)} · ${where(e)}: ${mask(e.error ?? e.kind)}`);

  const dropped = new Map();
  let droppedLast = null;
  for (const e of periodAll.filter((x) => x.dropped?.length)) {
    for (const f of e.dropped) tally(dropped, `${e.type}.${f}`);
    if (!droppedLast || receivedAt(e) > droppedLast) droppedLast = receivedAt(e);
  }

  // The AI assistant per build: requests, errors (by text) and decisions.
  const ai = new Map();
  for (const e of events.filter((x) => x.type === 'ai_suggest' || x.type === 'ai_decision')) {
    const a = ai.get(build(e)) ?? { requests: 0, errors: new Map(), decisions: new Map() };
    if (e.type === 'ai_suggest') {
      a.requests++;
      if (e.error) tally(a.errors, mask(e.error));
    } else tally(a.decisions, e.decision ?? '?');
    ai.set(build(e), a);
  }

  // The questions Luna left most (ai_leave: carrier, page, question code or label, why), and the TNI
  // rules its decisions cited, by what the agent did with them (audit 2026-11-07, AI-07). The page
  // keeps one label's questions on two pages apart (CodeRabbit on PR #413); ai_leave carries no step.
  const aiLeft = new Map();
  for (const e of events.filter((x) => x.type === 'ai_leave')) tally(aiLeft, `${e.carrier ?? '?'} · ${e.page ?? '?'} · ${e.q ?? mask(e.label ?? '?')} · ${e.leaveWhy ?? '?'}`);
  const aiRules = new Map();
  for (const e of events.filter((x) => x.type === 'ai_decision' && Array.isArray(x.ruleIds))) for (const id of e.ruleIds) tally(aiRules, `${id} · ${e.decision ?? '?'}`);

  // Problem reports with their build and the fill around them (5 minutes either side, same quote).
  const near = (r, e) => e.session === r.session && Math.abs(Date.parse(e.t) - Date.parse(r.t)) <= 5 * 60 * 1000;
  const problems = periodAll.filter((e) => e.type === 'problem_report').map((r) => {
    const around = all.filter((e) => near(r, e));
    // The fill the report names (`run`, since the panel sends it), else the last one on its page.
    const lastRun = (r.run && all.find((e) => e.type === 'fill_run' && e.run === r.run)) ?? around.filter((e) => e.type === 'fill_run' && e.page === r.page && e.t <= r.t).at(-1);
    return {
      t: r.t, test: testSessions.has(r.session), agent: r.agent ?? null, view: r.view ?? null, run: r.run ?? null, version: r.v ?? null, channel: r.channel ?? null, commit: r.commit ?? null, carrier: r.carrier ?? null, page: r.page ?? null, session: r.session ?? null,
      text: String(r.text ?? '').trim(),
      fillRuns: around.filter((e) => e.type === 'fill_run').length,
      fillErrors: around.filter((e) => e.type === 'fill_error').map((e) => mask(e.error)),
      lastRun: lastRun ? { blockers: (lastRun.blockerList ?? []).map((x) => mask(typeof x === 'string' ? x : JSON.stringify(x))), advanced: lastRun.advanced ?? null, filled: lastRun.filled ?? null, unknown: lastRun.unknown ?? null } : null,
    };
  });

  const perQuote = quoteOutcomes(events, inPeriod);
  const outcomes = {};
  for (const q of perQuote) {
    const o = (outcomes[q.carrier] ??= { quotes: 0, done: 0, declined: 0, stopped: new Map(), minutes: [], loginInterrupted: 0 });
    o.quotes++;
    if (q.done) { o.done++; o.minutes.push((q.last - q.first) / 60000); } else if (q.declined) o.declined++; else tally(o.stopped, q.lastPage ?? '?');
    if (q.logins) o.loginInterrupted++;
  }
  for (const o of Object.values(outcomes)) { o.medianMinutesDone = median(o.minutes); delete o.minutes; o.stopped = top(o.stopped, 8); }

  // The fixed weekly numbers (the brief tracks them week over week): per quote, so a quote filled
  // twenty times counts once.
  // Each autofilled answer the agent changed counts once per quote, as the filled ones do (W46-07:
  // counting every change event, one answer changed three times was three).
  const agentChanges = events.filter((e) => e.type === 'field_change' && e.by === 'agent' && e.autofilled);
  const correctedOnce = new Set(agentChanges.filter((e) => e.vsAutofill === 'different' || e.vsAutofill === 'cleared').map(answerOnce));
  const corrected = correctedOnce.size;
  // agent defaults: of those, answers the fill gave from the agent's own default (its last fill of the
  // answer said so): the agent overriding themselves, not a TNI rule to review.
  const filledSource = new Map(events.filter((e) => e.type === 'fill_field' && e.result === 'filled').map((e) => [answerOnce(e), e.source]));
  const correctedOwnDefault = [...correctedOnce].filter((k) => isOwnDefault(filledSource.get(k))).length;
  const reformatted = new Set(agentChanges.filter((e) => e.vsAutofill === 'format').map(answerOnce)).size;
  const asks = events.filter((e) => e.type === 'ai_suggest');
  const per = (x, q) => (q ? Math.round((x / q) * 10) / 10 : null);
  const percent = (x, q) => (q ? Math.round((x / q) * 100) : null);
  // Luna's answers and what became of them (audit 2026-11-07, AI-07): counts and ids only.
  const answered = asks.filter((a) => !a.error);
  const asked = answered.reduce((n, a) => n + (Number(a.items) || 0), 0);
  const suggested = answered.reduce((n, a) => n + (Number(a.suggested) || 0), 0);
  const aiDecisions = events.filter((e) => e.type === 'ai_decision');
  const decided = aiDecisions.filter((e) => ['accepted', 'approved', 'dismissed', 'rejected'].includes(e.decision));
  // An answer Luna put in (the agent's Use, or an automatic pick) that the agent changed afterwards
  // on the same quote, page, view (tab, and vehicle or driver) and question: a signal for review,
  // not a count of wrong answers, since a wrong answer the agent left in place isn't counted and a
  // client may have changed their mind. Each answer once. A decision from a build that logged no
  // view (before 2026-11-07) matches a change in any view of its page (CodeRabbit on PR #413).
  // A question without a code (AmWINS, GEICO) by its label, masked as the report masks it: both
  // events log it redacted the same way, and neither logs the control's key (CodeRabbit on PR #413).
  const aiOnce = (e, view = e.view ?? '') => `${e.session}|${e.page}|${view}|${questionOf(e)}`;
  const putIn = new Map();
  for (const e of aiDecisions.filter((x) => (x.decision === 'accepted' || x.decision === 'auto') && questionOf(x))) {
    const k = aiOnce(e, e.view ?? '*');
    if (!putIn.has(k)) putIn.set(k, e.t);
  }
  const changedAfter = new Set();
  for (const e of events) {
    if (e.type !== 'field_change' || e.by !== 'agent' || !questionOf(e)) continue;
    const k = [aiOnce(e), aiOnce(e, '*')].find((x) => putIn.has(x));
    if (k && e.t > putIn.get(k)) changedAfter.add(k);
  }
  const allDone = Object.values(outcomes).reduce((a, o) => a + o.done, 0);
  const carrierQuotes = Object.values(outcomes).reduce((a, o) => a + o.quotes, 0);
  const kpis = {
    quotes: inPeriod.size,
    carrierQuotes,
    testRunsLeftOut: new Set(periodAll.filter((e) => e.type === 'intake_loaded' && testSessions.has(e.session) && quotes.has(e.session)).map((e) => e.session)).size,
    filledPerQuote: per(filledSource.size, inPeriod.size),
    correctedPer100Filled: filledSource.size ? Math.round((corrected / filledSource.size) * 1000) / 10 : null,
    corrected,
    correctedOwnDefault,
    reformatted,
    leftPerQuote: Object.fromEntries([...left].map(([r, s2]) => [r, per(s2.size, inPeriod.size)])),
    donePercent: carrierQuotes ? Math.round((allDone / carrierQuotes) * 100) : null,
    medianMinutesDone: median(perQuote.filter((q) => q.done).map((q) => (q.last - q.first) / 60000)),
    problemReportsPer10Quotes: per(events.filter((e) => e.type === 'problem_report').length * 10, inPeriod.size),
    problemReportsInTestRuns: periodAll.filter((e) => e.type === 'problem_report' && testSessions.has(e.session)).length,
    aiRequests: asks.length,
    aiErrorPercent: asks.length ? Math.round((asks.filter((a) => a.error).length / asks.length) * 100) : null,
    aiSuggestedPercent: percent(suggested, asked),
    aiAcceptedPercent: percent(decided.filter((e) => e.decision === 'accepted' || e.decision === 'approved').length, decided.length),
    aiPutIn: putIn.size,
    aiChangedLater: changedAfter.size,
    restrictedActions: restricted.reduce((x, [, c]) => x + c, 0),
    // Not the period's: today's rules on the keyed quotes, whenever they were recorded.
    // All keyed answers, and those the reviewer decided (not confirmed as proposed) apart.
    answerKey: answerKey ? { quotes: answerKey.quotes, entries: answerKey.entries, proposed: answerKey.proposed, all: keyCounts(answerKey.total), decided: keyCounts(answerKey.decided) } : null,
  };

  // Crashes in the panel (client_error), by build and message; test runs too.
  const crashes = new Map();
  for (const e of periodAll.filter((x) => x.type === 'client_error')) tally(crashes, `${build(e)} · ${e.where ?? 'panel'} · ${mask(e.error)}${e.stack?.[0] ? ` @ ${e.stack[0]}` : ''}`);

  // The settings in force for each quote: its last agent_settings; how many quotes had each on.
  const lastSettings = new Map();
  for (const e of events) if (e.type === 'agent_settings' && inPeriod.has(e.session) && e.values) lastSettings.set(e.session, e.values);
  const settingsOn = new Map();
  for (const v of lastSettings.values()) for (const [k, x] of Object.entries(v)) tally(settingsOn, typeof x === 'boolean' ? (x ? `${k} on` : `${k} off`) : `${k}: ${x}`);

  // agent defaults: the agents' own defaults the period's quotes were filled with.
  // Read from all the events, so a quote of the period whose settings arrived before it keeps them.
  const ownDefaults = defaultsInForce(all, inPeriod);

  // Buttons the agents clicked themselves, per quote; checks they dismissed; where answers came from.
  const clicks = new Map();
  for (const e of events.filter((x) => x.type === 'agent_click')) {
    const k = `${e.carrier} ${e.page}${e.step ? ` › ${e.step}` : ''}: "${mask(e.text)}"`;
    (clicks.get(k) ?? clicks.set(k, new Set()).get(k)).add(e.session);
  }
  const dismissed = new Map();
  for (const e of events.filter((x) => x.type === 'check_dismissed')) {
    const k = `${e.carrier} ${e.page}: "${mask(e.label)}" (${e.mark ?? '?'})`;
    (dismissed.get(k) ?? dismissed.set(k, new Set()).get(k)).add(e.session);
  }
  const sources = new Map();
  const sourceOnce = new Set();
  for (const e of events.filter((x) => x.type === 'fill_field' && x.result === 'filled' && x.source)) {
    const once = `${e.session}|${e.page}|${e.view ?? ''}|${e.key ?? e.q ?? ''}`;
    if (sourceOnce.has(once)) continue;
    sourceOnce.add(once);
    tally(sources, `${e.source}${e.review ? ' (review mode)' : ''}`);
  }
  const platforms = new Map();
  for (const e of events.filter((x) => x.type === 'intake_loaded' && inPeriod.has(x.session) && x.platform)) tally(platforms, `${e.platform.os ?? '?'} · Chrome ${e.platform.chrome ?? '?'}`);

  // Events lost on the way: what a computer's log dropped (usage_lost), and gaps in each install's
  // numbers (`seq`) among the events received.
  const lostLocally = periodAll.filter((e) => e.type === 'usage_lost').reduce((x, e) => x + (Number(e.count) || 0), 0);
  // Gaps are found over every event received, but counted only when the event after the gap
  // falls in the period, so an old gap does not come back every week.
  const bySeq = new Map();
  for (const e of all) {
    if (!e.install || !Number.isSafeInteger(e.seq)) continue;
    const seqs = bySeq.get(e.install) ?? bySeq.set(e.install, new Map()).get(e.install);
    const at = receivedAt(e);
    if (!seqs.has(e.seq) || at < seqs.get(e.seq)) seqs.set(e.seq, at);
  }
  let missing = 0;
  for (const seqs of bySeq.values()) {
    const sorted = [...seqs].sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < sorted.length; i++) if (!from || sorted[i][1] >= from) missing += sorted[i][0] - sorted[i - 1][0] - 1;
  }

  const versions = [...new Set([...builds.values()].map((b) => b.version))].sort(byVersion);
  return {
    since: from,
    events: events.length,
    quotes: inPeriod.size,
    newestVersion: versions.at(-1) ?? null,
    builds: [...builds.values()].sort((a, b) => byVersion(b.version, a.version) || b.events - a.events)
      .map((b) => ({ ...b, commits: [...b.commits].sort(), rules: [...b.rules].sort(), quotes: b.quotes.size, agents: [...b.agents].sort() })),
    kpis,
    outcomes,
    funnel: Object.fromEntries([...funnel].map(([c, list]) => [c, { quotes: list.quotes, pages: list.pages.slice(0, 25) }])),
    left: Object.fromEntries([...left].map(([result, s]) => [result, { answers: s.size, top: top(leftQuestions.get(result), n) }])),
    typedFromIntake,
    failed: top(failed, n),
    failedCodes: top(failedCodes, n),
    blockers: topGroups(blockers, n),
    blockedRuns: runs.filter((r) => r.blockers > 0).length,
    runs: runs.length,
    pageChanges: top(changed, n),
    renames: renamesToReview(allRuns, { root }),
    hiddenFills,
    actions: top(actions, 40),
    ambiguousContinues: top(ambiguousContinues, n),
    restricted,
    fillErrors: top(fillErrors, n),
    layoutErrors: top(layoutErrors, n),
    dropped: { fields: top(dropped, n), last: droppedLast },
    ai: [...ai].sort((a, b) => byVersion(b[0], a[0])).map(([b, a]) => ({ build: b, requests: a.requests, errors: top(a.errors, 5), decisions: Object.fromEntries(a.decisions) })),
    aiLeft: top(aiLeft, n),
    aiRules: top(aiRules, n),
    problems,
    crashes: top(crashes, n),
    settings: { quotes: lastSettings.size, on: top(settingsOn, 30) },
    ownDefaults,
    agentClicks: topGroups(clicks, n),
    dismissed: topGroups(dismissed, n),
    sources: top(sources, 10),
    platforms: top(platforms, 10),
    lost: { locally: lostLocally, installs: bySeq.size, missingInSeq: missing },
  };
}

const keyCounts = (t) => Object.fromEntries(['cells', 'right', 'wrong', 'missed', 'invented', 'unsure', 'unkeyed'].map((x) => [x, t[x]]));

// The answer key's weekly number: of the keyed answers judged, the share today's rules get right,
// for every keyed answer and for the reviewer's decided ones (a proposal agrees with the rules by
// construction), with how many entries were accepted as proposed.
const keyLine = (a) => {
  const part = (c) => {
    const judged = c.right + c.wrong + c.missed + c.invented;
    return `${judged ? Math.round((c.right / judged) * 100) : '—'}% · ${c.wrong} · ${c.missed} · ${c.invented}`;
  };
  return `| Today's rules against TNI's answer key (${a.quotes} keyed intake${a.quotes === 1 ? '' : 's'}, their quotes of any date): right · wrong · missed · invented (must be 0), all answers / decided by the reviewer; entries accepted as proposed | ${part(a.all)} / ${part(a.decided)}; ${a.proposed} of ${a.entries} |`;
};

// The same as Markdown, for the weekly brief. noTestList: no test-run list was found.
export function markdown(s, { noTestList = false } = {}) {
  const L = [];
  const list = (rows, unit = '') => (rows.length ? rows.map(([k, v]) => `- ${v}${unit} · ${k}`) : ['None.']);
  L.push(`# Weekly signals ${s.since ? `since ${s.since.slice(0, 16).replace('T', ' ')} UTC` : '(all data)'}`, '');
  L.push(`${s.events} events · ${s.quotes} quotes · ${s.runs} fill runs (${s.blockedRuns} ended with something holding Continue). Newest version seen: ${s.newestVersion ?? '?'}.${s.kpis.testRunsLeftOut ? ` ${s.kpis.testRunsLeftOut} test run(s) left out.` : ''}`, '');
  if (noTestList) L.push(`**${NO_TEST_LIST}**`, '');
  const k = s.kpis;
  L.push('## Weekly numbers', '', 'Per quote (a quote re-filled many times counts once). Track these week over week.', '', '| Number | Value |', '| --- | --- |',
    `| Quotes (on any carrier · per carrier) | ${k.quotes} · ${k.carrierQuotes} |`,
    `| Quotes done (reached the carrier's final page or printed, GEICO's PrintQuote too) | ${k.donePercent ?? '—'}% |`,
    `| Median minutes for a done quote | ${k.medianMinutesDone ?? '—'} |`,
    `| Answers filled by the rules, per quote | ${k.filledPerQuote ?? '—'} |`,
    `| Autofilled answers the agent corrected, per 100 filled (another value or cleared; reformatted apart: ${k.reformatted}${k.correctedOwnDefault ? `; ${k.correctedOwnDefault} of them the agent's own default` : ''}) | ${k.correctedPer100Filled ?? '—'} (${k.corrected}) |`,
    `| Left to the agent per quote: ${Object.keys(k.leftPerQuote).join(' / ') || '—'} | ${Object.values(k.leftPerQuote).join(' / ') || '—'} |`,
    `| Problem reports per 10 quotes (plus ${k.problemReportsInTestRuns} in test runs) | ${k.problemReportsPer10Quotes ?? '—'} |`,
    `| AI requests · error rate | ${k.aiRequests} · ${k.aiErrorPercent ?? '—'}% |`,
    `| AI: questions suggested · decisions accepted or approved | ${k.aiSuggestedPercent ?? '—'}% · ${k.aiAcceptedPercent ?? '—'}% |`,
    `| AI answers put in that the agent changed later | ${k.aiChangedLater} of ${k.aiPutIn} |`,
    `| Restricted actions by the extension (must be 0) | ${k.restrictedActions} |`,
    ...(k.answerKey ? [keyLine(k.answerKey)] : []), '');
  L.push('## Builds', '', 'Which version and copy logged the period (store: Web Store zip, unpacked: the development package, source: repository files). A problem seen only on older builds may already be fixed.', '');
  L.push('| Version | Channel | Commits | Rule sets | Quotes | Events | Agents | First – last received |', '| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const b of s.builds) L.push(`| ${b.version} | ${b.channel} | ${b.commits.join(', ') || '—'} | ${b.rules.join(', ') || '—'} | ${b.quotes} | ${b.events} | ${b.agents.join(', ') || '—'} | ${b.first.slice(0, 10)} – ${b.last.slice(0, 10)} |`);
  L.push('', '## How far quotes got', '', 'Quotes of the period that reached each page, in the order quotes usually reach them. A page few quotes reach late in the flow is where quotes stopped (finished elsewhere, or abandoned).', '');
  for (const [carrier, f] of Object.entries(s.funnel)) {
    L.push(`**${carrier}** (${f.quotes} quotes)`, '', '| Page | Quotes |', '| --- | --- |', ...f.pages.map((p) => `| ${p.page} | ${p.quotes} |`), '');
  }
  L.push('## How quotes ended', '', 'Per carrier a quote went to: done (its final page, Progressive\'s Print/Send or GEICO\'s printed quote, after the quote\'s own fill), declined by the carrier (its refusal: Progressive\'s declination, GEICO\'s referral), or stopped at its last page (finished elsewhere, abandoned, or still open). A login in the middle means the carrier\'s session ran out.', '');
  for (const [carrier, o] of Object.entries(s.outcomes)) {
    L.push(`**${carrier}**: ${o.quotes} quotes · ${o.done} done (median ${o.medianMinutesDone ?? '—'} min) · ${o.declined} declined · ${o.loginInterrupted} interrupted by a login`, '', ...(o.stopped.length ? o.stopped.map(([p, c]) => `- stopped at ${p}: ${c}`) : []), '');
  }
  L.push('## Left to the agent', '', 'Each question counted once per quote, page and unit. unfamiliar: no rule; leftRequired: required and unanswered; noData: the intake has no answer; failed: the fill could not set it.', '');
  for (const [result, x] of Object.entries(s.left)) L.push(`**${result}**: ${x.answers}`, '', ...list(x.top), '');
  L.push('## Typed from the intake, unanswered by a fill', '', `Questions no fill answered where agents typed an answer matching the intake, in at least ${TYPED_FROM_INTAKE_MIN_QUOTES} quotes and at least ${Math.round(TYPED_FROM_INTAKE_MIN_SHARE * 100)}% of quotes reaching the page or step. The rule ignores or has no rule for a question whose answer the intake holds; propose mapping it from the path shown, as a Decide item when a TNI workflow says to leave it blank.`, '');
  if (!s.typedFromIntake?.length) {
    L.push('None.', '');
  } else {
    const cell = (v) => String(v ?? '').replace(/\|/g, '\\|');
    L.push('| Carrier | Page | Question | Quotes | Reached | Intake paths | Agents |', '| --- | --- | --- | --- | --- | --- | --- |');
    for (const r of s.typedFromIntake.slice(0, TYPED_FROM_INTAKE_MAX_ROWS)) {
      L.push(`| ${cell(r.carrier)} | ${cell(r.page)} | ${cell(r.label)} | ${r.quotes} (${r.percent}%) | ${r.reached} | ${cell(r.paths.map(([p, c]) => `${p} (${c})`).join(', '))} | ${r.agents} |`);
    }
    if (s.typedFromIntake.length > TYPED_FROM_INTAKE_MAX_ROWS) L.push('', `${s.typedFromIntake.length - TYPED_FROM_INTAKE_MAX_ROWS} more not shown.`);
    L.push('');
  }
  L.push('## Fill failures by reason', '', 'Each question once per quote, page and unit, by why it failed (its code; `kit.exception` is an error of the kit itself, a defect rather than a refusal; a build before codes by its text).', '', ...list(s.failedCodes), '', ...list(s.failed), '');
  L.push('## What held Continue', '', `Blockers at the end of fill runs, by the number of quotes they held.`, '', ...list(s.blockers, ' quotes'), '');
  L.push('## Continue pressed with another Continue on the page', '', 'Fill runs that pressed Continue while another separate button read as Continue too (log only: the press is the first one in the page, as before), by carrier, page and step and what the others are.', '', ...list(s.ambiguousContinues, ' runs'), '');
  L.push('## Restricted actions by the extension', '', s.restricted.length ? '**Safety finding: the extension clicked something that reads as a restricted action.**' : 'None: every click the extension made was a helper or a continuation.', ...(s.restricted.length ? list(s.restricted, ' runs') : []), '', `Its clicks: ${s.actions.map(([a, c]) => `${a} ×${c}`).join(', ') || 'none'}.`, '');
  L.push('## Signs a carrier changed a page', '', ...list(s.pageChanges, ' runs'), '');
  L.push('## Renames to review', '', 'Known questions whose data-model name was not on the page while their wording was (left with the agent), by carrier, page and old -> new name; test runs included. A proposal only: check that the new control is the same question (it may be another one with the same wording) before adding the line to the rule. A new name the page adapter could not read is shown as the masked shape of its id or name (`id:` or `name:`; digits, and runs that read as an id, as #): the adapter has to learn it first.', '',
    ...(s.renames?.length ? s.renames.flatMap((r) => [`- ${r.carrier} ${r.page}: \`${r.field}\` -> ${r.now ? `\`${r.now}\`${r.shape ? ` (masked shape, not a parsed name${r.shapes > 1 ? `; ${r.shapes} different ones` : ''})` : ''}` : 'new name not logged (a build before shapes, or a box with no usable id or name)'} · ${r.runs} runs, ${r.installs} install(s), ${r.first ?? '?'} to ${r.last ?? '?'} · ${r.rule ? `rule ${r.rule}${r.ruleMatches > 1 ? ` (first of ${r.ruleMatches} rules naming it: check)` : ''}` : 'rule not found'}${r.aliased ? ' · already in its fieldAliases (an older run, or not yet released)' : ''}${r.otherRule ? ` · the new name is another rule's field (${r.otherRule}): probably a different question` : ''}${r.now && !r.shape && !r.alias && !r.aliased && !r.otherRule ? ' · not a data-model name: no line proposed' : ''}`,
      ...(r.alias ? [`  - add to the rule: \`${r.alias}\``] : [])]) : ['None.']), '');
  L.push('## Fills of a hidden tab', '', 'Fill runs while the quote tab was in the background or its page hidden, where Chrome slows timers: their median time against the other runs on that carrier.', '',
    ...(Object.keys(s.hiddenFills ?? {}).length ? Object.entries(s.hiddenFills).map(([c, h]) => `- ${c}: ${h.background} in the background, ${h.hidden} hidden, of ${h.runs} runs · median ${h.medianMs ?? '—'} ms against ${h.medianMsOthers ?? '—'} ms`) : ['None.']), '');
  L.push('## Crashes', '', 'Errors nothing in the panel caught (where panel), and exceptions the recorder on the page caught and reported (where recorder): client_error, by build and where; test runs included. Each one is a finding.', '', ...list(s.crashes), '');
  L.push('## Settings in force', '', `The last agent_settings of each quote (${s.settings.quotes} quotes reported one).`, '', ...list(s.settings.on, ' quotes'), '');
  L.push("## Agents' own defaults", '', `The defaults each quote's last agent_settings logged in place of TNI's (${s.ownDefaults.quotes} quotes reported them), by the number of quotes and who had them. An answer they filled reads as agent-default below, never as a TNI standard.`, '', ...(s.ownDefaults.defaults.length ? s.ownDefaults.defaults.map((d) => `- ${d.quotes} quotes · ${d.text} · ${d.agents.join(', ') || '?'}`) : ['None.']), '');
  L.push('## Buttons agents clicked themselves', '', 'By the number of quotes: a helper the extension has (Recalculate, Print, Lookup VIN) clicked by hand is one it didn\'t do.', '', ...list(s.agentClicks, ' quotes'), '');
  L.push('## Checks agents dismissed', '', 'Needs-you items waved through with ×, by the number of quotes.', '', ...list(s.dismissed, ' quotes'), '');
  L.push('## Where filled answers came from', '', ...list(s.sources), '');
  L.push('## Platforms', '', ...list(s.platforms, ' quotes'), '');
  L.push('## Events lost on the way', '', `${s.lost.locally} dropped by full logs on agents' computers (usage_lost); ${s.lost.missingInSeq} missing from the numbering of ${s.lost.installs} install(s) (events never received, or not yet).`, '');
  L.push('## Fill errors', '', ...list(s.fillErrors), '', '## Layout errors', '', ...list(s.layoutErrors), '');
  L.push('## Fields the usage server dropped', '', s.dropped.fields.length ? `Last on ${s.dropped.last?.slice(0, 16).replace('T', ' ')} UTC (a server older than the extension; see docs/hosting.md).` : '', ...list(s.dropped.fields), '');
  L.push('## AI assistant by build', '');
  if (!s.ai.length) L.push('No AI activity.', '');
  for (const a of s.ai) L.push(`- ${a.build}: ${a.requests} requests, ${a.errors.reduce((n, [, c]) => n + c, 0)} errors${a.errors.length ? ` (${a.errors.map(([m, c]) => `${c}× ${m}`).join('; ')})` : ''}; decisions ${Object.entries(a.decisions).map(([d, c]) => `${d} ${c}`).join(', ') || 'none'}`);
  L.push('', '## Questions Luna left most', '', 'By carrier, question and why (missing, conflict, chose, noSource, unverified, tooLarge, restricted): where a rule or an intake mapping would pay off.', '', ...list(s.aiLeft));
  L.push('', '## TNI rules Luna cited', '', 'By rule id and what the agent did with the pick (accepted, auto, approved, dismissed, rejected).', '', ...list(s.aiRules));
  L.push('', '## Problem reports', '', 'With the build that logged each and the fill around it (same quote, 5 minutes either side). Check the build against the fixes made since before treating one as open.', '');
  if (!s.problems.length) L.push('None.');
  s.problems.forEach((p, i) => {
    L.push(`${i + 1}. ${p.t.slice(0, 16).replace('T', ' ')}${p.test ? ' · test run' : ''}${p.view ? ` · ${p.view}` : ''} · ${p.agent ?? '?'} · ${p.version ?? '?'} ${p.channel ?? ''}${p.commit ? ` ${p.commit}` : ''} · ${p.carrier ?? '?'} ${p.page ?? '?'}`);
    L.push(`   > ${p.text.replace(/\n+/g, '\n   > ')}`);
    const run = p.lastRun ? `last fill here: ${p.lastRun.filled ?? '?'} filled, ${p.lastRun.unknown ?? '?'} unfamiliar, ${p.lastRun.advanced ? 'continued' : 'did not continue'}${p.lastRun.blockers.length ? `; held by ${p.lastRun.blockers.slice(0, 4).join('; ')}` : ''}` : 'no fill on this page just before';
    L.push(`   Around it: ${p.fillRuns} fill runs; ${run}${p.fillErrors.length ? `; fill errors: ${p.fillErrors.join('; ')}` : ''}.`);
  });
  L.push('');
  return L.join('\n');
}
