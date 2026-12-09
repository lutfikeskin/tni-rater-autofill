// @ts-check
// scripts/skill-drift.mjs: which skills a change left stale, and which dated TNI notes it deleted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { listSkills, watchedBy, drift, removedNotes, acks } from '../scripts/skill-drift.mjs';

const scripts = { review: 'node scripts/review.mjs server-data', e2e: 'node scripts/e2e.mjs', lint: 'oxlint' };

test('a skill watches the paths it names and the script behind each npm run, digits included', () => {
  const text = 'Run `npm run review`, then `npm run e2e`. Read src/kit/ and scripts/lib/daily.mjs. Not src.';
  assert.deepEqual(watchedBy(text, scripts), ['scripts/e2e.mjs', 'scripts/lib/daily.mjs', 'scripts/review.mjs', 'src/kit/']);
  assert.deepEqual(watchedBy('`npm run lint` and npm run missing', scripts), []);
});

test('skills and agents are found by folder; only their markdown is read', () => {
  const skills = listSkills(['.claude/skills/weekly-review/SKILL.md', '.claude/skills/weekly-review/references/triage.md', '.claude/skills/weekly-review/x.json', '.bb/skills/pr-review/SKILL.md', '.claude/agents/comment-sicko.md', 'docs/testing.md']);
  assert.deepEqual(skills.map((s) => [s.name, s.docs.length]), [['weekly-review', 2], ['pr-review', 1], ['comment-sicko', 1]]);
});

test('a skill is stale when its watched code changed and nothing of it did, unless a commit says so', () => {
  const skills = [
    { name: 'weekly-review', root: '.claude/skills/weekly-review/', watched: ['scripts/review.mjs', 'src/kit/'] },
    { name: 'verify-tni-rater', root: '.claude/skills/verify-tni-rater/', watched: ['scripts/e2e.mjs'] },
  ];
  assert.deepEqual(drift(skills, ['scripts/review.mjs', 'src/kit/cursor.js', 'README.md']), [{ skill: 'weekly-review', files: ['scripts/review.mjs', 'src/kit/cursor.js'] }]);
  assert.deepEqual(drift(skills, ['scripts/review.mjs', '.claude/skills/weekly-review/SKILL.md']), [], 'updated with it');
  assert.deepEqual(drift(skills, ['scripts/review.mjs'], new Set(['weekly-review'])), [], 'acknowledged');
  assert.deepEqual(drift(skills, ['src/kitchen.js']), [], 'a folder watch matches inside the folder only');
});

const diff = (file, lines) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n${lines.join('\n')}\n`;

test('a deleted comment saying who decided and when is flagged; a reworded one is not', () => {
  const d = diff('src/carriers/geico.js', [
    '-  // TNI standard (2026-10-21): Medical Payments $5,000.',
    '-  // maintainer, 2026-11-07: never Luna in the panel.',
    '+  // Never Luna in the panel (maintainer, 2026-11-07).',
    '-  const x = 1; // plain code line, 2026-01-01 TNI',
    '-  // A note with no date, TNI.',
  ]);
  assert.deepEqual(removedNotes(d), [{ file: 'src/carriers/geico.js', line: '// TNI standard (2026-10-21): Medical Payments $5,000.' }]);
  assert.deepEqual(removedNotes(d, new Set(['src/carriers/geico.js'])), [], 'acknowledged');
  const md = diff('docs/new-carrier.md', ['-GEICO keeps its preset (TNI, 2026-12-07).', '-Plain prose, 2026-12-07.']);
  assert.deepEqual(removedNotes(md).map((n) => n.line), ['GEICO keeps its preset (TNI, 2026-12-07).'], 'in markdown any line counts');
});

test('acknowledgements come from commit-message lines', () => {
  const a = acks('Fix it\n\nSkill-unaffected: weekly-review, ship-pr\nTNI-note-removed: src/a.js\n');
  assert.deepEqual([...a.skills], ['weekly-review', 'ship-pr']);
  assert.deepEqual([...a.notes], ['src/a.js']);
});
