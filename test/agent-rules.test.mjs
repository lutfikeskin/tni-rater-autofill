// @ts-check
// AGENTS.md's mechanical rules, checked here so the file can drop them: what a test enforces, an
// agent doesn't need to be told. Each test names the rule it replaced.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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
const guidance = (files) => files.filter((f) => f === 'AGENTS.md' || /^docs\/[^/]+\.md$/.test(f) || /^\.(claude|bb)\/skills\/.+\.md$/.test(f));

// Was: "Type checking is gradual JSDoc on the JavaScript ... no `.ts` files."
test('the repository holds no TypeScript sources: types are JSDoc comments on the JavaScript', (t) => {
  const files = tracked(t, ['*.ts', '*.tsx', '*.mts', '*.cts']);
  if (!files) return;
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

// Was: "Say in the PR which documents changed, or why none needed to." The template asks it.
test('the pull request template asks which documents changed', () => {
  assert.match(read('.github/pull_request_template.md'), /^## Docs\n[\s\S]*documents[\s\S]*why none/m);
});
