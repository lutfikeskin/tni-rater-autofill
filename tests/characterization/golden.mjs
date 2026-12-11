// Golden-master helper for the characterization tests (halve-LOC refactor, Phase 0).
// A value is turned into plain JSON (functions, undefined, Maps, Sets, Dates and errors named)
// and compared with tests/characterization/golden/<suite>.json, recorded once from the code
// before the refactor. CHARACTERIZE_RECORD=1 writes the recordings; the committed files are
// hashed in refactor_audit/baseline/test-hashes.sha256, so a later re-recording is caught.
import assert from 'node:assert/strict';
import fs from 'node:fs';

const RECORD = process.env.CHARACTERIZE_RECORD === '1';

/**
 * @param {unknown} value
 * @returns {unknown}
 */
export function plain(value) {
  if (value === undefined) return '[undefined]';
  if (typeof value === 'function') return `[function ${value.length}]`;
  if (typeof value === 'number' && !Number.isFinite(value)) return `[number ${value}]`;
  if (typeof value === 'bigint') return `[bigint ${value}]`;
  if (value instanceof Error) return { error: value.name, message: value.message };
  if (value instanceof Date) return { date: value.toISOString() };
  if (value instanceof Map) return { map: [...value.entries()].map(([k, v]) => [plain(k), plain(v)]) };
  if (value instanceof Set) return { set: [...value].map(plain) };
  if (value instanceof RegExp) return { regexp: String(value) };
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).map((k) => [k, plain(/** @type {any} */ (value)[k])]));
  }
  return value;
}

/**
 * A suite's recordings: `check(name, value)` compares one value with the recording of that name.
 * @param {string} suite
 */
export function goldens(suite) {
  const file = new URL(`./golden/${suite}.json`, import.meta.url);
  /** @type {Record<string, unknown>} */
  const recorded = RECORD || !fs.existsSync(file) ? {} : JSON.parse(fs.readFileSync(file, 'utf8'));
  /** @type {Record<string, unknown>} */
  const seen = {};
  return {
    /**
     * @param {string} name
     * @param {unknown} value
     */
    check(name, value) {
      const actual = plain(value);
      if (RECORD) {
        seen[name] = actual;
        fs.mkdirSync(new URL('./golden/', import.meta.url), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '{}'), ...seen }, null, 1) + '\n');
        return;
      }
      assert.ok(Object.hasOwn(recorded, name), `no recording named "${name}" in golden/${suite}.json`);
      assert.deepEqual(actual, recorded[name], `${suite}: ${name}`);
    },
  };
}
