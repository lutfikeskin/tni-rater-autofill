// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { CARRIERS } from '../../src/carriers.js';
import { renamesToReview } from '../../scripts/lib/signals.mjs';

function review(carrier, renamed) {
  return renamesToReview([{ t: '2026-12-11T11:42:00Z', carrier, renamed }]);
}

test('GEICO PA driver status is a different rule, never an alias of first name', () => {
  const [item] = review('geico-pa', [{ field: 'GiveFirstName', now: 'GiveDriverStatus' }]);
  expect(item.alias).toBeNull();
  const [file, line] = item.otherRule.split(':');
  expect(readFileSync(file, 'utf8').split('\n')[Number(line) - 1]).toContain('GiveDriverStatus');
});

test('a helper-generated field and a literal field have the same collision protection', () => {
  for (const { id, rules } of CARRIERS) {
    const names = rules.map((rule) => rule.field).filter((f) => typeof f === 'string');
    const rows = review(id, [...new Set(names)].map((now) => ({ field: 'OldName', now })));
    for (const row of rows) {
      expect(row.otherRule, id + ' ' + row.now).toBeTruthy();
      expect(row.alias).toBeNull();
    }
  }
});

test('aliases already in use cannot be assigned to another question', () => {
  const [item] = review('progressive', [{ field: 'OldName', now: 'DriverInput.YearCDLIssued' }]);
  expect(item.alias).toBeNull();
  expect(item.otherRule).toBeTruthy();
});
