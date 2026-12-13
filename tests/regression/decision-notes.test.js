// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { test, expect } from 'vitest';

test('all 14 dated decisions retired with source tests remain beside their replacement references', () => {
  const ledger = readFileSync('refactor_audit/decision-notes.md', 'utf8');
  const entries = [...ledger.matchAll(/\(\.\.\/(tests\/replacement\/panel\/safety-\d+\.test\.js)#L(\d+)\)\n\n~~~js\n([\s\S]*?)\n~~~/g)];
  expect(entries).toHaveLength(14);
  for (const [, file, line] of entries) {
    const target = readFileSync(file, 'utf8').split('\n')[Number(line) - 1];
    expect(target?.trim(), file + ':' + line).toBeTruthy();
  }
  const notes = entries.map((entry) => entry[3]).join('\n');
  expect(createHash('sha256').update(notes).digest('hex')).toBe('ebacf386ce8b1d587a27df09489536e9693e01e3d3e8c7823b4c8aee0efd7802');
});
