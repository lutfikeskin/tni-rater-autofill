// @vitest-environment node
// Extend the existing entry-point checks to the files those entries delegate to.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { posix as path } from 'node:path';
import { parseAst } from 'vite';
import { expect, test } from 'vitest';

/** @param {string} file */
function importsOf(file) {
  /** @type {Set<string>} */
  const files = new Set();
  /** @param {unknown} node */
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if ('type' in node && 'source' in node && [
      'ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression',
    ].includes(String(node.type)) && node.source) {
      const source = node.source;
      if (typeof source !== 'object' || !('value' in source) || typeof source.value !== 'string') {
        throw new Error('Review the computed import in ' + file);
      }
      const name = source.value;
      if (!isBuiltin(name)) {
        files.add(name.startsWith('.') ? path.join(path.dirname(file), name) : name);
      }
    }
    for (const child of Object.values(node)) visit(child);
  }
  visit(parseAst(readFileSync(file, 'utf8'), { lang: 'jsx' }));
  return files;
}

test('plan and usage parts retain the same three product imports at the public entries', () => {
  const edges = [];
  for (const folder of ['src/plan', 'src/usage']) {
    const modules = [folder + '.js'];
    if (existsSync(folder)) {
      for (const file of readdirSync(folder, { recursive: true, encoding: 'utf8' })) {
        if (/\.(m?js|jsx)$/.test(file)) modules.push(folder + '/' + file.replaceAll('\\', '/'));
      }
    }
    for (const file of modules) {
      for (const target of importsOf(file)) {
        if (/^src\/(?:answers\/|(?:normalize|util|schema|rules|standards)\.js$)/.test(target)) {
          edges.push(file + ' -> ' + target);
        }
      }
    }
  }
  expect(edges.sort()).toEqual([
    'src/plan.js -> src/rules.js',
    'src/plan.js -> src/schema.js',
    'src/usage.js -> src/util.js',
  ]);
});

test('the deployment image supplies the entire server import tree at its runtime paths', () => {
  const docker = readFileSync('server/Dockerfile', 'utf8');
  const image = new Map();
  for (const line of docker.split('\n')) {
    if (!line.startsWith('COPY ')) continue;
    const files = line.trim().split(/\s+/).slice(1);
    const destination = files.pop();
    expect(destination).toMatch(/\/$/);
    for (const source of files) image.set(path.join(destination, path.basename(source)), source);
  }
  const reachable = new Set(['server/index.mjs']);
  for (const file of reachable) {
    expect(image.get(file), file).toBe(file);
    for (const dependency of importsOf(file)) reachable.add(dependency);
  }
  expect(reachable.has('server/dashboard.mjs')).toBe(true);
  expect(reachable.has('src/usage-schema.js')).toBe(true);
});
