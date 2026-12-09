// @ts-check
// Skill drift: on a pull request, which skills describe code the change touched without being
// touched themselves, and which dated TNI or maintainer notes in comments it deleted.
//
// A skill's watch list is read from its own text, so it follows the skill as the skill changes:
// every repository file it names (a path under scripts/, src/, server/, sidepanel/, test/ or
// preview/ with a file extension) and the script file behind every `npm run <name>` it names.
// A folder mention (`src/kit/`, `src/ai/rulebook/`) isn't watched: it says where things live,
// not how they work, and watching it flagged every PR touching anything inside (2026-12-09:
// all four alarms on PRs #648 and #649 were folder mentions). A skill that names no file (the
// principle skills) can't drift this way. The check flags; it never rewrites a skill.
//
// A flag is cleared by updating the skill, or by a commit in the range saying why it still holds:
//   Skill-unaffected: weekly-review
//   TNI-note-removed: src/carriers/geico.js
//
// Usage: npm run skills:drift -- [base]   (default origin/main; CI passes the PR's base branch)

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const CODE_PATH = /(?<![\w./-])((?:scripts|src|server|sidepanel|test|preview)\/[\w./-]*[\w/])/g;
const NPM_RUN = /npm run ([\w:-]+)/g;
const FILE = /\/[^/]*\.[A-Za-z0-9]+$/;
const DATE = /\b20\d\d-\d\d-\d\d\b/;
const WHO = /\b(?:TNI|maintainer)\b/;

/**
 * Skills and agents among the tracked files: name, the folder (or file) that is the skill.
 * @param {string[]} files
 * @returns {{ name: string, root: string, docs: string[] }[]}
 */
export function listSkills(files) {
  /** @type {Map<string, { name: string, root: string, docs: string[] }>} */
  const out = new Map();
  for (const f of files) {
    const skill = /^(\.(?:claude|bb)\/skills\/([^/]+)\/)/.exec(f);
    const agent = /^(\.claude\/agents\/([^/]+)\.md)$/.exec(f);
    const m = skill ?? agent;
    if (!m) continue;
    const root = m[1];
    const entry = out.get(root) ?? { name: m[2], root, docs: [] };
    if (f.endsWith('.md')) entry.docs.push(f);
    out.set(root, entry);
  }
  return [...out.values()];
}

/** @param {string} text  the code files a text names; folders and extensionless paths are left out */
const filesIn = (text) => [...text.matchAll(CODE_PATH)].map((m) => m[1]).filter((p) => FILE.test(p));

/**
 * The code a skill's text names: files, and the script files behind the npm scripts it runs.
 * @param {string} text
 * @param {Record<string, string>} scripts  package.json's scripts
 * @returns {string[]}
 */
export function watchedBy(text, scripts) {
  const paths = new Set(filesIn(text));
  for (const [, name] of text.matchAll(NPM_RUN)) {
    for (const p of filesIn(scripts[name] ?? '')) paths.add(p);
  }
  return [...paths].sort();
}

/**
 * Skills whose watched code changed while nothing of the skill did.
 * @param {{ name: string, root: string, watched: string[] }[]} skills
 * @param {string[]} changed
 * @param {Set<string>} [acked]  skill names a commit said are unaffected
 * @returns {{ skill: string, files: string[] }[]}
 */
export function drift(skills, changed, acked = new Set()) {
  return skills.flatMap((s) => {
    if (acked.has(s.name) || changed.some((f) => f.startsWith(s.root))) return [];
    const files = changed.filter((f) => s.watched.includes(f));
    return files.length ? [{ skill: s.name, files }] : [];
  });
}

/** @param {string} line */
const isComment = (line) => /^\s*(?:\/\/|\/?\*|<!--|#)/.test(line);

/**
 * Lines a unified diff deletes that record who decided and when (TNI or the maintainer, with a
 * date): comment lines in code, any line in markdown. Not flagged when the same file adds a line
 * with that date and author back (reworded, moved).
 * @param {string} diff  `git diff -U0` output
 * @param {Set<string>} [acked]  files a commit said lost a note on purpose
 * @returns {{ file: string, line: string }[]}
 */
export function removedNotes(diff, acked = new Set()) {
  /** @type {Map<string, { removed: string[], added: string[] }>} */
  const byFile = new Map();
  let file = '';
  for (const line of diff.split('\n')) {
    const head = /^diff --git a\/(\S+) b\//.exec(line);
    if (head) { file = head[1]; byFile.set(file, { removed: [], added: [] }); continue; }
    if (line.startsWith('---') || line.startsWith('+++') || !file) continue;
    const entry = byFile.get(file);
    if (!entry) continue;
    if (line.startsWith('-')) entry.removed.push(line.slice(1));
    else if (line.startsWith('+')) entry.added.push(line.slice(1));
  }
  const out = [];
  for (const [f, { removed, added }] of byFile) {
    if (acked.has(f)) continue;
    const counts = f.endsWith('.md') ? () => true : isComment;
    for (const line of removed) {
      if (!counts(line) || !WHO.test(line)) continue;
      const date = DATE.exec(line)?.[0];
      if (!date) continue;
      const who = WHO.exec(line)?.[0] ?? '';
      if (added.some((a) => counts(a) && a.includes(date) && a.includes(who))) continue;
      out.push({ file: f, line: line.trim() });
    }
  }
  return out;
}

/**
 * `Skill-unaffected:` and `TNI-note-removed:` lines in the range's commit messages.
 * @param {string} log
 */
export function acks(log) {
  const take = (/** @type {RegExp} */ re) => new Set([...log.matchAll(re)].flatMap((m) => m[1].split(/[\s,]+/).filter(Boolean)));
  return { skills: take(/^Skill-unaffected:\s*(.+)$/gm), notes: take(/^TNI-note-removed:\s*(.+)$/gm) };
}

function main() {
  const base = process.argv[2] ?? 'origin/main';
  const git = (/** @type {string[]} */ ...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const files = git('ls-files').split('\n').filter(Boolean);
  const changed = git('diff', '--name-only', `${base}...HEAD`).split('\n').filter(Boolean);
  const { scripts = {} } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const skills = listSkills(files).map((s) => ({ ...s, watched: watchedBy(s.docs.map((d) => fs.readFileSync(d, 'utf8')).join('\n'), scripts) }));
  const ack = acks(git('log', '--format=%B', `${base}..HEAD`));
  const stale = drift(skills, changed, ack.skills);
  const notes = removedNotes(git('diff', '-U0', `${base}...HEAD`), ack.notes);
  for (const s of stale) {
    console.log(`Skill ${s.skill} names code this change touched, and wasn't updated:\n  ${s.files.join('\n  ')}`);
  }
  for (const n of notes) console.log(`${n.file}: a dated TNI or maintainer note was deleted:\n  ${n.line}`);
  if (!stale.length && !notes.length) { console.log('No skill drift and no deleted TNI notes.'); return; }
  console.log('\nUpdate the skill or restore the note; or, if it still holds, add a line to a commit message:\n  Skill-unaffected: <skill>\n  TNI-note-removed: <file>');
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
