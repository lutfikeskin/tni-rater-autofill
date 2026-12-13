// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { expect, test } from 'vitest';
import { parseArgs } from '../../scripts/ai-eval.mjs';

test.each([
  { value: 'absent', tail: [] },
  { value: 'another flag', tail: ['--check'] },
  { value: 'empty', tail: [''] },
  { value: 'blank', tail: ['  '] },
])('GEICO rejects --from when the directory is $value', ({ tail }) => {
  const run = spawnSync(
    process.execPath,
    ['scripts/geico-fixture.mjs', '--dry-run', '--from', ...tail],
    { encoding: 'utf8' },
  );
  expect(run.status).toBe(2);
  expect(run.stderr).toContain('--from requires a directory');
  expect(run.stdout).toBe('');
});

test.each(['--cases', '--notes-cases', '--names-cases', '--score', '--replay', '--out', '--responses'])(
  'AI evaluation rejects missing %s values before choosing a mode',
  (flag) => {
    for (const tail of [[], ['--provider', 'both'], [''], ['  ']]) {
      expect(() => parseArgs(['--live', flag, ...tail])).toThrow(flag + ' requires a file path');
    }
  },
);
