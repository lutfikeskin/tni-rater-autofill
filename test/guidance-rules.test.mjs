// @ts-check
// Rules the agent guidance used to state in prose, checked here instead (test/boundaries.test.mjs holds the module boundaries).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (/** @type {string} */ f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
/** @param {string} dir @returns {string[]} */
const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : /\.(m?js|jsx)$/.test(e.name) ? [`${dir}/${e.name}`] : []));
const code = (/** @type {string} */ f) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

// The agent's own defaults are an overlay on the plan: a plan built anywhere else in the panel
// would skip it.
test('the panel builds a plan only through planFor()', () => {
  const callers = walk('sidepanel').filter((f) => /\bbuildPlan\s*\(/.test(code(f)));
  assert.deepEqual(callers, ['sidepanel/panel/plan-for.js']);
});

// A carrier's files import shared layers only, never another carrier's, so one carrier can be
// added or changed without touching the others.
test('no carrier module imports another carrier\'s', () => {
  const carriers = fs.readdirSync(path.join(ROOT, 'src/carriers')).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3));
  const crossings = [];
  for (const dir of ['src/carriers', 'src/content/carriers', 'src/ai/rulebook']) {
    for (const f of fs.readdirSync(path.join(ROOT, dir)).filter((x) => x.endsWith('.js'))) {
      const own = f.slice(0, -3);
      for (const [, from, dynamic, bare] of code(`${dir}/${f}`).matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g)) {
        const spec = from ?? dynamic ?? bare;
        const target = spec && path.posix.basename(spec).replace(/\.m?js$/, '');
        if (carriers.includes(target) && target !== own && /(^|\/)(carriers|rulebook)\//.test(path.posix.join(dir, spec))) crossings.push(`${dir}/${f} -> ${spec}`);
      }
    }
  }
  assert.deepEqual(crossings, []);
});

// A new permission or required host shows agents a warning and disables the installed extension
// until each one accepts it: adding one is a deliberate change made here, with the store's
// justification (docs/chrome-web-store.md).
test('the manifest asks for exactly the permissions and hosts it is known to need', () => {
  const manifest = JSON.parse(read('manifest.json'));
  assert.deepEqual([...manifest.permissions].sort(), ['scripting', 'sidePanel', 'storage', 'unlimitedStorage']);
  assert.deepEqual(manifest.optional_permissions ?? [], []);
  assert.deepEqual([...manifest.host_permissions].sort(), [
    'http://127.0.0.1/*', 'http://localhost/*', 'https://*.amwinsadmittedplacement.com/*', 'https://*.foragentsonly.com/*',
    'https://*.geico.com/*', 'https://*.progressive.com/*', 'https://api.openai.com/*', 'https://usage-server-production.up.railway.app/*',
  ]);
});

// A screen reader reads a `role="status"` region only when its words change while it is on the
// page, so a note drawn hidden or mounted with its words is never said. Such a note calls
// useAnnounce (sidepanel/panel/announce.js; test/panel/announce.test.jsx) instead. The places
// that still carry the role are listed and may only shrink: the live region itself, and a note
// in Settings → Your defaults that predates the rule.
test('a panel view says a note with useAnnounce, not a role="status" of its own', () => {
  const ALLOWED = ['sidepanel/panel/agent-defaults/view.jsx', 'sidepanel/sidepanel.html'];
  const files = [...walk('sidepanel'), 'sidepanel/sidepanel.html'];
  const found = files.filter((f) => /role=["']status["']/.test(code(f)));
  assert.deepEqual(found.sort(), ALLOWED, 'use useAnnounce(text, ref) instead of role="status"; a place that dropped the role comes off ALLOWED');
  assert.equal((read('sidepanel/sidepanel.html').match(/role="status"/g) ?? []).length, 1, 'only #announce, the live region announce() fills');
});

// The panel serves every product: it asks product-parts (src/product-parts.js) for the loaded
// intake's product and never names one, so a product added later needs no change in the panel.
test('the panel names no product', async () => {
  const { PRODUCTS } = await import('../src/products.js');
  const ids = (Array.isArray(PRODUCTS) ? PRODUCTS : Object.values(PRODUCTS)).map((p) => p.id);
  assert.ok(ids.length >= 2);
  const named = walk('sidepanel').flatMap((f) => ids.filter((id) => new RegExp(`['"\`]${id}['"\`]`).test(code(f))).map((id) => `${f}: ${id}`));
  assert.deepEqual(named, [], 'ask product-parts for the loaded intake\'s product instead of naming one');
});
