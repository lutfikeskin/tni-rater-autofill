import { markedTests } from '../../../server/service/sessions.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
/** @import { ReportEvent } from './keys.mjs' */

// A test run: an intake the agent marked as a test (`test` on intake_loaded), or one of the
// fingerprints the reviewer listed (`testIntakes`, full or leading hex).
export const MIN_TEST_PREFIX = 8;
// A short or non-hex line would match unrelated quotes: refused rather than hiding them.
const intakePrefixes = (ids) => [...ids].map((x) => String(x).trim().toLowerCase()).filter(Boolean);
const badFingerprints = (list) =>
  list.filter((x) => x.length < MIN_TEST_PREFIX || !/^[0-9a-f]+$/.test(x));
// `agent:AD` in the test-run list: the maintainer's initials, not a fingerprint.
const AGENT_LINE = 'agent:';
const tooShort = (bad) =>
  `Test fingerprints need at least ${MIN_TEST_PREFIX} hex characters: ${bad.join(', ')}`;

// What the reports say without a local list (a git worktree, CI or another computer has no
// reviews/test-intakes.txt).
export const NO_TEST_LIST =
  "No test-run list: the maintainer's test quotes are counted as agents' work (fixture intakes and intakes marked as a test are still left out). Pass --tests <file>; from a git worktree, the main checkout's reviews/test-intakes.txt.";
export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
// Intake PDFs that are tests wherever the review runs: the committed fixtures and the generated
// synthetic intakes. Not client data, so their fingerprints need no local list.
const FIXTURE_PDFS = ['test/fixtures', 'dist/synthetic-intakes/pdfs'];
const pdfsIn = (dir) =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir, { withFileTypes: true, recursive: true })
        .filter((e) => e.isFile() && /\.pdf$/i.test(e.name))
        .map((e) => path.join(e.parentPath, e.name))
    : [];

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
  const lines = file
    ? fs
        .readFileSync(file, 'utf8')
        .split(/\r\n|\r|\n/)
        .map((l) => l.replace(/#.*/, '').trim().toLowerCase())
        .filter(Boolean)
    : [];
  const agents = [
    ...new Set(
      lines
        .filter((l) => l.startsWith(AGENT_LINE))
        .map((l) => l.slice(AGENT_LINE.length).trim().toUpperCase()),
    ),
  ];
  if (agents.includes(''))
    throw new Error(`${file}: an ${AGENT_LINE} line needs the initials after it.`);
  const listed = lines.filter((l) => !l.startsWith(AGENT_LINE));
  const bad = badFingerprints(listed);
  if (bad.length) throw new Error(`${file}: ${tooShort(bad)}`);
  const fixtures = FIXTURE_PDFS.flatMap((dir) => pdfsIn(path.join(root, dir))).map((f) =>
    createHash('sha256').update(fs.readFileSync(f)).digest('hex'),
  );
  return {
    file,
    intakes: [...new Set([...listed, ...fixtures])],
    agents,
    warning: file ? null : NO_TEST_LIST,
  };
}

// The sessions that are test runs: an intake loaded as one (marked before, `test` on
// intake_loaded) or listed (`testIntakes`), a quote on the maintainer's computers (`agents`: every
// install that ever sent one of those initials, so a quote sent before they were typed in counts
// too), and the agent's latest mark in the panel (intake_marked: marked, or unmarked after).
// Shared with the review (scripts/review.mjs).
const maintainerMatcher = (events, agents) => {
  const own = new Set([...agents].map((a) => String(a).trim().toUpperCase()).filter(Boolean));
  if (!own.size) return () => false;
  const installs = new Set(
    events
      .filter((e) => e.install && own.has(String(e.agent ?? '').toUpperCase()))
      .map((e) => e.install),
  );
  return (e) =>
    own.has(String(e.agent ?? '').toUpperCase()) || (!!e.install && installs.has(e.install));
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
  for (const e of events)
    if (e.type === 'intake_marked' && e.session) marks.set(e.session, e.test === true);
  for (const e of events) {
    if (!e.session || marks.get(e.session) === false) continue;
    if (
      (e.intakeId && listed.some((id) => String(e.intakeId).toLowerCase().startsWith(id))) ||
      maintainers(e)
    )
      tests.add(e.session);
  }
  return tests;
}
