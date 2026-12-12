// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { carrierRulesOf, rulesOf } from '../../../scripts/lib/package.mjs';
import { rulesHash } from '../../../scripts/lib/rules-fingerprint.mjs';
import { RATERS } from '../../../src/carriers.js';
import { RULE_CARRIERS, RULE_FILES, carrierRuleFiles } from '../../../src/usage.js';
import { privateRules } from './private-rules.js';

const shipped = ['progressive', 'amwins', 'geico', 'geico-pa', 'progressive-pa'];
const shared = RULE_FILES.filter((f) => !f.startsWith('src/carriers/'));
const expected = new Map();
for (const id of shipped) {
  const [entry, ...parts] = privateRules(id).keys();
  expected.set(id, [...shared, entry, ...parts.sort(), `src/content/carriers/${id}.js`]);
}

test('the global fingerprint includes every reachable private rule exactly once', () => {
  const owned = shipped.flatMap((id) => [...privateRules(id).keys()]);
  const registered = RULE_FILES.filter((f) => f.startsWith('src/carriers/'));
  expect(registered.sort()).toEqual(owned.sort());
  expect([...RULE_CARRIERS].sort()).toEqual([...shipped].sort());
  expect(new Set(RULE_FILES).size).toBe(RULE_FILES.length);
});

for (const id of shipped) {
  test(`${id} hashes shared files, its entry, its private modules and its adapter in order`, () => {
    const config = RATERS.find((c) => c.id === id);
    expect(config.pageAdapter).toBe(`src/content/carriers/${id}.js`);
    expect(carrierRuleFiles(id)).toEqual(expected.get(id));
    expect(carrierRuleFiles(config)).toEqual(expected.get(id));
  });
}

test('editing a private rule or adapter changes only its owner, shared edits affect every carrier', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'tni-rule-ownership-'));
  // Unique, inert JS literals as fingerprint inputs. None of these files is executed.
  function write(file, content) {
    const dest = path.join(root, file);
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, JSON.stringify(content));
  }
  const files = new Set([...expected.values()].flat());
  try {
    for (const file of files) write(file, file);
    const original = await carrierRulesOf(root);
    const global = await rulesOf(root);
    expect(Object.keys(original).sort()).toEqual([...shipped].sort());
    for (const [id, ordered] of expected) {
      const texts = ordered.map((file) => JSON.stringify(file));
      expect(original[id]).toBe(await rulesHash(texts, ordered));
    }
    for (const file of files) {
      write(file, 'changed');
      const updated = await carrierRulesOf(root);
      const changed = shipped.filter((id) => updated[id] !== original[id]);
      const owners = shipped.filter((id) => expected.get(id).includes(file));
      expect(changed, file).toEqual(owners);
      expect((await rulesOf(root)) !== global, file).toBe(RULE_FILES.includes(file));
      write(file, file);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
