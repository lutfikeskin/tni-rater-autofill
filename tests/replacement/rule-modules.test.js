// @vitest-environment node
// Extra coverage for module moves. The original checks still run unchanged.
import { readFileSync, readdirSync } from 'node:fs';
import { expect, test } from 'vitest';
import { renamesToReview } from '../../scripts/lib/signals.mjs';

test('the weekly report locates every rule, distinguishes conflicts and counts repeated field names', () => {
  const runs = [
    {
      carrier: 'geico-pa',
      t: '2026-12-11T00:00:00Z',
      renamed: [
        { field: 'GiveEducationLevel', now: 'GiveVinPreQuote' },
        { field: 'GiveVinPreQuote', now: 'New.Name' },
        { field: 'GiveFirstName', now: 'Other.Name' },
      ],
    },
  ];
  const rows = renamesToReview(runs, { root: process.cwd() });
  const byField = new Map(rows.map((row) => [row.field, row]));
  const vin = byField.get('GiveVinPreQuote');
  expect(vin).toMatchObject({
    ruleMatches: 1,
    otherRule: null,
    alias: "fieldAliases: ['New.Name']",
  });
  expect(byField.get('GiveEducationLevel')).toMatchObject({
    ruleMatches: 1,
    otherRule: vin.rule,
    alias: null,
  });
  expect(byField.get('GiveFirstName').ruleMatches).toBe(2);
  for (const { rule, field } of rows) {
    const [file, line] = rule.split(':');
    // A maintainer following a reported location must land on that field.
    expect(readFileSync(file, 'utf8').split('\n')[Number(line) - 1]).toContain(field);
  }
});

// Keep the assistant-name and duplicate-helper invariants in nested files too.
// The original tests explicitly enumerate the flat directories.
function sources(dir) {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((path) => /\.jsx?$/.test(path))
    .map((path) => dir + '/' + path.replaceAll('\\', '/'));
}
function literals(src) {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');
  return [
    ...code.matchAll(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`|>[^<>{}]+</g),
  ].map((m) => m[0]);
}

test('private carrier and reviewer modules keep internal assistant names out of agent text', () => {
  const files = [
    ...sources('src/carriers'),
    ...sources('sidepanel/panel'),
    // Reviewer replies and errors. Provider metadata has its own internal model names.
    ...sources('src/ai').filter((file) =>
      /^src\/ai\/(common\.|luna[./]|decisions[./]|guardian[./]|review-|provider-http\.)/.test(file),
    ),
  ];
  for (const file of files) {
    const names = literals(readFileSync(file, 'utf8')).filter((s) => /\bLuna\b/.test(s));
    expect(names, file).toEqual([]);
  }
});

test('commercial carrier modules keep the common NTL and vehicle helpers shared', () => {
  for (const file of sources('src/carriers')) {
    if (/^src\/carriers\/(progressive|geico|amwins)(\/|\.js$)/.test(file)) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(
        /const (held|holdOr|vehicleValueNote) = /,
      );
    }
  }
});
