// @vitest-environment node
import { expect, test } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { zipSync, strToU8 } from 'fflate';
import { packagedCommit, offlineEvaluation } from '../../scripts/lib/package.mjs';
import { checkInjections } from '../../scripts/lib/zip.mjs';

test('only offline evaluation is excluded from the assistant package and dirty stamp', () => {
  const root = mkdtempSync(join(tmpdir(), 'evaluation-build-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  try {
    git('init', '-q');
    git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'base');
    const clean = git('rev-parse', '--short=10', 'HEAD').trim();
    mkdirSync(join(root, 'src/ai/evaluation'), { recursive: true });
    writeFileSync(join(root, 'src/ai/evaluation/pages.js'), 'export const offline = true;');
    expect(packagedCommit(root)).toBe(clean);
    writeFileSync(join(root, 'src/ai/luna.js'), 'export const runtime = true;');
    expect(packagedCommit(root)).toBe(clean + '+dirty');
    expect(offlineEvaluation('src/ai/evaluation')).toBe(true);
    expect(offlineEvaluation('src/ai/evaluation/pages.js')).toBe(true);
    expect(offlineEvaluation('src/ai/evaluation-errors.js')).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test.each(['pagekit', 'recorder', 'trace'])('the Store archive contains the exact %s classic script', (name) => {
  const path = 'src/content/' + name + '.js';
  const script = '(() => {})();\n';
  const expected = { [path]: script };
  expect(() => checkInjections(zipSync({}), expected)).toThrow(path);
  for (const bad of ['import "./part.js"', script + '//# sourceMappingURL=src.js.map']) {
    expect(() => checkInjections(zipSync({ [path]: strToU8(bad) }), expected)).toThrow(path);
  }
  expect(() => checkInjections(zipSync({ [path]: strToU8(script) }), expected)).not.toThrow();
});
