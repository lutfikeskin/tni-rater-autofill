// @vitest-environment node
import { expect, test } from 'vitest';
import { RATERS } from '../../../src/carriers.js';
import { SECTIONS as PA_SECTIONS } from '../../../src/products/personal-auto/sections.js';
import { SECTIONS } from '../../../src/schema.js';
import { privateRules } from './private-rules.js';
import { NOT_MAPPED, READ_INDIRECTLY } from './schema-exceptions.js';

// Same path normalization, comment stripping and dot-access test as the original.
// Strip each file separately so the end of one module cannot alter the next.
const stripComments = (s) =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

function directReads(rules, modules) {
  const source = [...modules.values()].map(stripComments).join('\n');
  const paths = new Set(rules.map((r) => r.path?.replace(/\[\d+\]/, '[]')).filter(Boolean));
  return (path) => {
    const leaf = path.split('.').at(-1);
    return paths.has(path) || new RegExp(`\\??\\.${leaf}\\b`).test(source);
  };
}

for (const carrier of RATERS) {
  test(`${carrier.id} accounts for every schema field in its own rules`, () => {
    const sections = carrier.product === 'personal-auto' ? PA_SECTIONS : SECTIONS;
    const paths = sections.flatMap((s) => s.fields.map(([path]) => path));
    const consumed = directReads(carrier.rules, privateRules(carrier.id));
    const notMapped = NOT_MAPPED[carrier.id] ?? {};
    const indirect = READ_INDIRECTLY[carrier.id] ?? {};
    for (const path of paths) {
      if (consumed(path)) {
        expect(path in notMapped, `${path} is read but listed as unmapped`).toBe(false);
      } else {
        expect(path in notMapped || path in indirect, `unexplained field ${path}`).toBe(true);
      }
    }
    for (const path of [...Object.keys(notMapped), ...Object.keys(indirect)]) {
      expect(paths, `stale exception ${path}`).toContain(path);
    }
    if (carrier.product === 'commercial-auto') {
      expect(consumed('operations.equipVehicle')).toBe(true);
    }
  });
}

test('only reachable private files can supply a direct read', () => {
  const files = new Map([
    ['src/carriers/example.js', "import './example/list.js'; import '../shared/address.js';"],
    ['src/carriers/example/list.js', "export * from './forms/driver.js';"],
    ['src/carriers/example/forms/driver.js', "export { field } from './field.js';"],
    [
      'src/carriers/example/forms/field.js',
      'export const field = row?.goodStudent && row.licenseState; // row.ignored',
    ],
    ['src/carriers/example/orphan.js', 'row.unused;'],
    ['src/shared/address.js', 'row.street;'],
  ]);
  const read = () =>
    directReads(
      [{ path: 'drivers[2].dob' }],
      privateRules('example', (name) => files.get(name)),
    );
  const consumed = read();
  expect(consumed('drivers[].dob')).toBe(true);
  expect(consumed('drivers[].goodStudent')).toBe(true);
  expect(consumed('drivers[].licenseState')).toBe(true);
  for (const leaf of ['unused', 'ignored', 'street', 'license']) {
    expect(consumed(`drivers[].${leaf}`)).toBe(false);
  }
  files.set(
    'src/carriers/example/forms/field.js',
    '/* row?.goodStudent */ export const field = row.licenseState;',
  );
  expect(read()('drivers[].goodStudent')).toBe(false);
  files.set('src/carriers/example/list.js', "export * from '../sibling/driver.js';");
  expect(read).toThrow(/another carrier/);
});
