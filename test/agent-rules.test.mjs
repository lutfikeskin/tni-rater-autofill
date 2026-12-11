// @ts-check
// AGENTS.md's mechanical rules, checked here so the file can drop them: what a test enforces, an
// agent doesn't need to be told. Each test names the rule it replaced.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GENERAL, GENERAL_PA, CARRIER_PARTS } from '../src/ai/tni-rules.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** @param {string} p */
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

/** @param {import('node:test').TestContext} t @param {string[]} [args] @returns {string[] | null} */
function tracked(t, args = []) {
  try {
    return execFileSync('git', ['ls-files', '-z', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean);
  } catch {
    t.skip('git is not available here (a packaged copy, or no repository)');
    return null;
  }
}

// The agent-facing markdown: the root file, every skill and its references, and docs/.
/** @param {string[]} files */
const guidance = (files) => files.filter((f) => f === 'AGENTS.md' || /^docs\/[^/]+\.md$/.test(f) || /^\.(claude|bb)\/(skills|agents)\/.+\.md$/.test(f));

// Was: "Type checking is gradual JSDoc on the JavaScript ... no `.ts` files."
test('the repository holds no TypeScript sources: types are JSDoc comments on the JavaScript', (t) => {
  const listed = tracked(t, ['*.ts', '*.tsx', '*.mts', '*.cts']);
  if (!listed) return;
  // The one declaration file: what the page scripts leave on a page's globalThis (the kit, the
  // adapter, the field-key reader), which JSDoc can't declare. Declarations only, no code.
  const files = listed.filter((f) => f !== 'kit-globals.d.ts');
  assert.deepEqual(files, [], 'write JavaScript with JSDoc types instead');
});

// Was: "one that doesn't pass yet starts with `// @ts-nocheck -- <why>` ... Don't add one to new code."
// The format is test/typecheck-config.test.mjs's. This is the ratchet: the count only goes down.
// Taking a file's line out (fixing its errors)? Lower NOCHECK_CEILING to the new count.
const NOCHECK_CEILING = 85;
test('no new file opts out of the type check: the @ts-nocheck count only goes down', (t) => {
  const files = tracked(t, ['*.js', '*.mjs', '*.jsx']);
  if (!files) return;
  const off = files.filter((f) => {
    const [a = '', b = ''] = read(f).split('\n', 2);
    return /@ts-nocheck/.test(a.startsWith('#!') ? b : a);
  }).filter((f) => !f.startsWith('lib/'));
  assert.ok(off.length <= NOCHECK_CEILING, `${off.length} files carry // @ts-nocheck, more than the ${NOCHECK_CEILING} allowed: type-check the new one instead`);
  if (off.length < NOCHECK_CEILING) t.diagnostic(`only ${off.length} files opt out now: lower NOCHECK_CEILING to ${off.length}`);
});

// Was: "This file is the project guidance for every agent; `CLAUDE.md` only imports it."
test('CLAUDE.md only imports AGENTS.md, so every agent reads the same guidance', () => {
  assert.equal(read('CLAUDE.md').trim(), '@AGENTS.md');
});

// Was: "Keep raw carrier HTML/PDFs and client captures in ignored `layouts/`." Whether anything
// under it is tracked is test/consistency.test.mjs's; this is that git ignores it at all.
test('layouts/ is ignored by git', () => {
  assert.match(read('.gitignore'), /^layouts\/$/m);
});

// test/consistency.test.mjs checks `npm run X` in AGENTS.md, the README and docs/hosting.md; a skill
// or another document naming a script that doesn't exist sent agents to a dead command as well.
// A document's plan for a script not written yet says so here.
const PLANNED_SCRIPTS = { 'mock:bhhc': "bhhc-spec.md's plan, not built" };
test('every `npm run` a document or skill names is a script in package.json', (t) => {
  const files = tracked(t);
  if (!files) return;
  const scripts = JSON.parse(read('package.json')).scripts;
  const missing = guidance(files).flatMap((doc) => [...read(doc).matchAll(/npm run ([a-z][\w:-]*[\w])/g)]
    .map((m) => m[1]).filter((name) => !scripts[name] && !Object.hasOwn(PLANNED_SCRIPTS, name)).map((name) => `${doc}: npm run ${name}`));
  assert.deepEqual([...new Set(missing)], []);
});

// Relative links in skills go where they say (docs/ and the README are consistency.test.mjs's).
test('every relative link in a skill resolves to a tracked file', (t) => {
  const files = tracked(t);
  if (!files) return;
  const all = new Set(files);
  for (const f of files) for (let i = f.indexOf('/'); i > 0; i = f.indexOf('/', i + 1)) all.add(f.slice(0, i));
  const broken = guidance(files).filter((f) => f.startsWith('.')).flatMap((doc) => [...read(doc).matchAll(/\]\(([^)\s]+)\)/g)]
    .map((m) => m[1]).filter((l) => !/^[a-z]+:|^#/.test(l))
    .map((l) => decodeURIComponent(l.replace(/#.*$/, '')))
    .map((l) => path.posix.normalize(l.startsWith('/') ? l.slice(1) : path.posix.join(path.posix.dirname(doc), l)).replace(/\/$/, ''))
    .filter((p) => !all.has(p)).map((p) => `${doc}: ${p}`));
  assert.deepEqual(broken, []);
});

// A link to a line number (`file.js#L47`) points at the wrong line as soon as the file changes, and
// docs carried dozens that did. Link the file and name the symbol instead.
test('no document or skill links to a line number', (t) => {
  const files = tracked(t);
  if (!files) return;
  const anchored = guidance([...files, 'README.md']).flatMap((doc) => [...read(doc).matchAll(/\]\(([^)\s]+#L\d[^)]*)\)/g)].map((m) => `${doc}: ${m[1]}`));
  assert.deepEqual(anchored, [], 'link the file and name the function or constant');
});

// A dated walkthrough, handoff or report is evidence for its day, and went stale in docs/ while
// agents read it as current guidance. It belongs in the PR, the commit or an issue.
test('docs/ holds no dated snapshot', (t) => {
  const files = tracked(t);
  if (!files) return;
  assert.deepEqual(files.filter((f) => /^docs\/[^/]*\d{4}-\d{2}-\d{2}[^/]*\.md$/.test(f)), []);
});

// Was: "A TNI standard ... counts only as a `standard` rule that [Intake and rules] records as TNI's."
// The record is the rulebook entry (test/rulebook.test.mjs ties every standard-source rule to one);
// its text says it is TNI's (or the maintainer's, for TNI). Older entries that don't are counted
// here, and the count only goes down: a new standard names who decided.
const UNATTRIBUTED_STANDARDS = 49;
test('every new TNI standard in the rulebook says it is TNI\'s', (t) => {
  const entries = [GENERAL, GENERAL_PA, ...Object.values(CARRIER_PARTS)]
    .flatMap((part) => part?.sections ?? []).flatMap((s) => s.rules ?? []).filter((r) => r.kind === 'standard');
  const bare = entries.filter((r) => !/\bTNI\b|maintainer/.test(r.text)).map((r) => r.id);
  assert.ok(bare.length <= UNATTRIBUTED_STANDARDS, `standard entries that don't say whose decision they are: ${bare.length}, more than ${UNATTRIBUTED_STANDARDS}. Say "TNI standard" or "the maintainer, for TNI, <date>" in the new one`);
  if (bare.length < UNATTRIBUTED_STANDARDS) t.diagnostic(`lower UNATTRIBUTED_STANDARDS to ${bare.length}`);
});

// A link to a heading (`doc.md#heading`) finds it: pruned or renamed headings left links that land
// at the top of the page. GitHub's slug: lower case, punctuation dropped, spaces to hyphens.
/** @param {string} heading */
const slug = (heading) => heading.trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');
/** @param {string} doc */
const headings = (doc) => read(doc).replace(/```[\s\S]*?```/g, '').split('\n').filter((l) => /^#{1,6} /.test(l)).map((l) => slug(l.replace(/^#+ /, '').replace(/`/g, '')));
test('every heading link finds its heading, and no document repeats a heading', (t) => {
  const files = tracked(t);
  if (!files) return;
  const docs = guidance([...files, 'README.md']);
  const repeated = docs.flatMap((doc) => headings(doc).filter((h, i, all) => all.indexOf(h) !== i).map((h) => `${doc}: #${h}`));
  assert.deepEqual(repeated, [], 'a heading appears twice in one document');
  const broken = docs.flatMap((doc) => [...read(doc).matchAll(/\]\(([^)\s]*)#([^)\s]+)\)/g)].flatMap(([, file, anchor]) => {
    const target = file ? path.posix.normalize(path.posix.join(path.posix.dirname(doc), file)) : doc;
    if (!/\.md$/.test(target) || !fs.existsSync(path.join(root, target))) return [];
    return headings(target).includes(decodeURIComponent(anchor)) ? [] : [`${doc}: ${file}#${anchor}`];
  }));
  assert.deepEqual(broken, []);
});

// Skills and agents register only with frontmatter whose name is their folder's (a skill) or file's
// (an agent), and a description; an agent's model is one Claude Code knows.
/** @param {string} file @returns {Record<string, string> | null} */
function frontmatter(file) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(read(file));
  if (!m) return null;
  /** @type {Record<string, string>} */
  const out = {};
  let key = '';
  for (const line of m[1].split('\n')) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);
    if (kv) { key = kv[1]; out[key] = kv[2].replace(/^["']|["']$/g, '').replace(/^>-?$/, ''); } else if (key && /^\s/.test(line)) out[key] = `${out[key]} ${line.trim()}`.trim();
  }
  return out;
}
test('every skill and agent has frontmatter naming it, with a description', (t) => {
  const files = tracked(t);
  if (!files) return;
  const bad = [];
  for (const f of files.filter((x) => /^\.(claude|bb)\/skills\/[^/]+\/SKILL\.md$/.test(x))) {
    const fm = frontmatter(f);
    if (fm?.name !== f.split('/')[2] || !fm?.description) bad.push(`${f}: name must be "${f.split('/')[2]}", with a description`);
  }
  for (const f of files.filter((x) => /^\.claude\/agents\/[^/]+\.md$/.test(x))) {
    const fm = frontmatter(f);
    if (fm?.name !== path.posix.basename(f, '.md') || !fm?.description) bad.push(`${f}: name must be its file's, with a description`);
    if (fm?.model && !['opus', 'sonnet', 'haiku', 'fable', 'inherit'].includes(fm.model)) bad.push(`${f}: unknown model ${fm.model}`);
  }
  assert.deepEqual(bad, []);
});

// A skill or agent named in another one exists: as **name** skill, `/name`, "the name skill", or
// `name` agent. Built-in Claude Code commands named the same way are listed here.
const BUILT_IN = new Set(['code-review', 'review', 'simplify', 'loop', 'schedule', 'init', 'security-review', 'thermos',
  // Prose that reads like a name: "the project-local skill".
  'project-local']);
test('every skill or agent a skill, agent or AGENTS.md names exists', (t) => {
  const files = tracked(t);
  if (!files) return;
  const skills = new Set(files.map((f) => /^\.(?:claude|bb)\/skills\/([^/]+)\/SKILL\.md$/.exec(f)?.[1]).filter(Boolean));
  const agents = new Set(files.map((f) => /^\.claude\/agents\/([^/]+)\.md$/.exec(f)?.[1]).filter(Boolean));
  const missing = guidance(files).filter((f) => !f.startsWith('docs/')).flatMap((doc) => {
    const text = read(doc);
    const named = [...text.matchAll(/\*\*([a-z][a-z0-9-]+)\*\* skill|`\/([a-z][a-z0-9-]+)`|(?:^|[\s(])\/([a-z]+-[a-z0-9-]+)\b(?![/.])|\bthe ([a-z]+-[a-z0-9-]+) skill/gm)]
      .map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]).filter((n) => !skills.has(n) && !BUILT_IN.has(n)).map((n) => `${doc}: skill ${n}`);
    const agentsNamed = [...text.matchAll(/`([a-z][a-z0-9-]+)` agent/g)].map((m) => m[1]).filter((n) => !agents.has(n)).map((n) => `${doc}: agent ${n}`);
    return [...named, ...agentsNamed];
  });
  assert.deepEqual([...new Set(missing)], []);
});

// The feature-map entry contract (create-verification-skill): each feature file is an H1, a
// paragraph, then exactly these four H2s in order; the map's README links every feature file.
test('every verification skill\'s feature map keeps the entry contract', (t) => {
  const files = tracked(t);
  if (!files) return;
  const bad = [];
  const maps = [...new Set(files.map((f) => /^(\.claude\/skills\/(?:verify-[^/]+|create-verification-skill\/references\/feature-map-example))\//.exec(f)?.[1]).filter(Boolean))];
  assert.ok(maps.some((m) => m.endsWith('verify-tni-rater')), 'verify-tni-rater has a feature map');
  for (const root of maps) {
    const dir = root.endsWith('feature-map-example') ? root : `${root}/features`;
    const features = files.filter((f) => f.startsWith(`${dir}/`) && f.endsWith('.md') && !f.endsWith('/README.md'));
    const index = read(`${dir}/README.md`);
    const linked = [...index.matchAll(/\]\(\.\/([^)]+\.md)\)/g)].map((m) => `${dir}/${m[1]}`);
    for (const f of features) {
      const lines = read(f).split('\n');
      const h2 = lines.filter((l) => l.startsWith('## '));
      if (!lines[0].startsWith('# ') || !lines[2]?.trim() || lines[2].startsWith('#')) bad.push(`${f}: starts with an H1 and one paragraph`);
      if (h2.length !== 4 || h2[0] !== '## Sub-features' || h2[1] !== '## How to get to it (user POV)' || !h2[2].startsWith('## Driving it with ') || h2[3] !== '## Gotchas') bad.push(`${f}: H2s are Sub-features, How to get to it (user POV), Driving it with <harness>, Gotchas`);
      if (!linked.includes(f)) bad.push(`${f}: not in ${dir}/README.md`);
    }
    for (const l of linked) if (!features.includes(l)) bad.push(`${dir}/README.md: links ${l}, which isn't a feature file`);
  }
  assert.deepEqual(bad, []);
});

// A switched-off lint rule says why, like a file left out of the type check.
test('every lint exception names its rule and says why', (t) => {
  const files = tracked(t, ['*.js', '*.mjs', '*.jsx']);
  if (!files) return;
  const bare = files.filter((f) => !f.startsWith('lib/')).flatMap((f) => read(f).split('\n').map((line, i) => ({ f, i, line })))
    .filter(({ line }) => /^\s*(?:\/\/|\/\*)\s*(?:ox|es)lint-disable/.test(line) && !/(?:ox|es)lint-disable(?:-next-line|-line)?\s+[\w/-]+(?:,\s*[\w/-]+)*\s+--\s+\S/.test(line))
    .map(({ f, i }) => `${f}:${i + 1}`);
  assert.deepEqual(bare, [], 'write // oxlint-disable-next-line <rule> -- <why>');
});

// Was: "Say in the PR which documents changed, or why none needed to." The template asks it.
test('the pull request template asks which documents changed', () => {
  assert.match(read('.github/pull_request_template.md'), /^## Docs\n[\s\S]*documents[\s\S]*why none/m);
});
