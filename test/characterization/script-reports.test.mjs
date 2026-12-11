// Characterization of two maintainer scripts below 80% line coverage at baseline:
// scripts/coverage.mjs (62%: loadLayouts and report) and scripts/geico-fixture.mjs (26%: its
// privacy gate, privacyFindings; the fixture build itself needs client captures kept off the repo).
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadLayouts, report } from '../../scripts/coverage.mjs';
import { FAKE, PREFILLS, TOKEN_PATTERNS, privacyFindings } from '../../scripts/geico-fixture.mjs';
import { goldens } from './golden.mjs';

const golden = goldens('script-reports');
const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('coverage: layouts from files and folders, and the report', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coverage-char-'));
  const layouts = {
    'amwins-a': { carrier: 'amwins', quotes: 3, pages: { '/application/businessauto': { fields: [
      { id: 'ownerDob', caption: 'owner dob' }, { id: 'renamedField', caption: 'Brand new question' }, { id: 'zz', caption: 'Another', q: 4 },
    ] } } },
    'geico-a': { carrier: 'geico', quotes: 1, pages: { Vehicles: { fields: [{ id: 'Id_VehicleYear_1', caption: 'Vehicle year' }, { dataId: 'x1', caption: 'Something odd' }] } } },
    'progressive-a': { carrier: 'progressive', pages: { '/quote/drivers': { fields: [{ id: 'unknownBox', caption: 'Unknown box' }] } } },
    'test-carrier': { carrier: 'test', pages: { p: { fields: [] } } },
    'no-pages': { carrier: 'amwins' },
    'unknown-carrier': { carrier: 'nobody', pages: { p: { fields: [{ id: 'a', caption: 'b' }] } } },
  };
  fs.mkdirSync(path.join(dir, 'folder'));
  for (const [key, layout] of Object.entries(layouts)) fs.writeFileSync(path.join(dir, 'folder', `${key}.json`), JSON.stringify(layout));
  fs.writeFileSync(path.join(dir, 'folder', 'ignored.txt'), 'not json');
  fs.writeFileSync(path.join(dir, 'single.json'), JSON.stringify(layouts['amwins-a']));
  const loaded = loadLayouts([path.join(dir, 'folder'), path.join(dir, 'single.json'), path.join(dir, 'missing')]);
  golden.check('loaded', loaded.map(({ key, layout }) => ({ key, carrier: layout.carrier })).sort((a, b) => a.key.localeCompare(b.key)));
  const sorted = loaded.sort((a, b) => a.key.localeCompare(b.key));
  const { markdown, results } = report(sorted);
  golden.check('markdown', markdown.replaceAll(ROOT, '<root>'));
  golden.check('results', JSON.parse(JSON.stringify(results).replaceAll(ROOT, '<root>')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('geico-fixture: the privacy gate', () => {
  golden.check('constants', { FAKE, PREFILLS, TOKEN_PATTERNS: TOKEN_PATTERNS.map(String) });
  const committed = fs.readFileSync(path.join(ROOT, 'test/fixtures/geico/quote.html'), 'utf8');
  /** @type {Record<string, [string, Map<string, string>]>} */
  const samples = {
    committed: [committed, new Map()],
    clean: ['<html><body><p>client@example.test (402) 555-0100</p><script src="mock.js"></script></body></html>', new Map()],
    tokens: ['<a href="/x?ssotoken=1">x</a><div data-tkey="1" auth=2>geicoApp retentionKey conversationId commercialPolicyRef convToken saved from url</div>', new Map()],
    scripts: ['<script>alert(1)</script><script src="other.js"></script><script src="mock.js">', new Map()],
    pii: ['VIN 1HGCM82633A004352, call (312) 555-8899, mail jo@gmail.com, 617 Wheaton Rd, SSN 123-45-6789, USDOT 1234567', new Map()],
    harvested: ['<p>Driver Jonathan Q&#32;Smith lives on Maple   Street; ab; fake ok</p>', new Map([['Jonathan Q Smith', 'name'], ['Maple Street', 'street'], ['ab', 'short'], [String(FAKE.zip ?? 'zzz'), 'fake']])],
  };
  golden.check('findings', Object.fromEntries(Object.entries(samples).map(([k, [html, secrets]]) => [k, privacyFindings(html, secrets)])));
});
