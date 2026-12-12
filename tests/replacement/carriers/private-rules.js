import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { parseAst } from 'vite';

// Discover the modules from their imports, independently of the fingerprint registry.
// Shared answers are indirect reads. Only the carrier entry and its private rules
// contribute direct reads. Looking at every file in a folder would count orphan rules.
export function privateRules(id, read = (file) => readFileSync(file, 'utf8')) {
  const root = `src/carriers/${id}`;
  const modules = new Map();
  function visit(file) {
    if (modules.has(file)) return;
    const source = read(file);
    modules.set(file, source);
    for (const node of parseAst(source).body) {
      if (
        node.type !== 'ImportDeclaration' &&
        node.type !== 'ExportNamedDeclaration' &&
        node.type !== 'ExportAllDeclaration'
      )
        continue;
      const name = node.source?.value;
      if (typeof name !== 'string' || !name.startsWith('.')) continue;
      const next = posix.join(posix.dirname(file), name);
      if (!next.startsWith('src/carriers/')) continue;
      if (next !== root + '.js' && !next.startsWith(root + '/')) {
        throw new Error(`${file} imports another carrier's private rules from ${next}`);
      }
      visit(next);
    }
  }
  visit(root + '.js');
  return modules;
}
