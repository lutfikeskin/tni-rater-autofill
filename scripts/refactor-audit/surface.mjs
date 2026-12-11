// Public-surface snapshot for the halve-LOC refactor: run at baseline and at the end, then diff.
// Usage: node scripts/refactor-audit/surface.mjs <out.json>
//
// Per production JavaScript file (the scope of measure.mjs): exported names with their kind and
// parameter list (from the oxc AST). Per module under src/ and scripts/lib/ that Node can import:
// each export's runtime shape (a function's arity, a primitive's value, a hash of an object's
// JSON form). Also: environment variables read, CLI flags named, server routes, npm scripts, the
// extension manifest and the managed-storage schema.
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseSync } from 'rolldown/utils';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const JS = /\.(js|mjs|cjs|jsx|ts|tsx)$/;
// The audit's own scripts (scripts/refactor-audit/) are tooling, not the product's surface.
const EXCLUDED = [/^test\//, /^tests\//, /^lib\//, /^dist\//, /^node_modules\//, /^refactor_audit\//, /^scripts\/refactor-audit\//, /^vitest\.config\.js$/];
const RUNTIME = [/^src\/.*\.js$/, /^scripts\/lib\/.*\.mjs$/];

/**
 * Describes the exports of one file from its syntax tree.
 * @param {string} file
 */
function staticExports(file) {
  const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const { program } = parseSync(file, code, { lang: /\.tsx?$/.test(file) ? 'ts' : 'jsx', sourceType: 'module' });
  /** @param {any} fn */
  const params = (fn) => fn.params.map((p) => code.slice(p.start, p.end).replace(/\s+/g, ' ')).join(', ');
  /** @type {Record<string, string>} */
  const out = {};
  /** @param {any} decl */
  const describe = (decl) => {
    if (decl.type === 'FunctionDeclaration') out[decl.id.name] = `${decl.async ? 'async ' : ''}function${decl.generator ? '*' : ''}(${params(decl)})`;
    else if (decl.type === 'ClassDeclaration') out[decl.id.name] = `class { ${decl.body.body.map((m) => `${m.static ? 'static ' : ''}${m.key?.name ?? '?'}`).join(', ')} }`;
    else if (decl.type === 'VariableDeclaration') {
      for (const d of decl.declarations) {
        if (d.id.type !== 'Identifier') {
          out[code.slice(d.id.start, d.id.end)] = `${decl.kind} destructured`;
          continue;
        }
        const init = d.init;
        const fn = init && (init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression');
        out[d.id.name] = fn ? `${decl.kind} ${init.async ? 'async ' : ''}(${params(init)}) =>` : `${decl.kind} ${init?.type ?? 'undefined'}`;
      }
    }
  };
  /** @param {import('@oxc-project/types').ModuleExportName} n */
  const nameOf = (n) => (n.type === 'Literal' ? n.value : n.name);
  for (const node of program.body) {
    if (node.type === 'ExportNamedDeclaration') {
      if (node.declaration) describe(node.declaration);
      for (const s of node.specifiers ?? []) out[nameOf(s.exported)] = node.source ? `re-export ${nameOf(s.local)} from ${node.source.value}` : `alias of ${nameOf(s.local)}`;
    } else if (node.type === 'ExportDefaultDeclaration') {
      out.default = node.declaration.type;
    } else if (node.type === 'ExportAllDeclaration') {
      out[`* from ${node.source.value}`] = node.exported ? `as ${nameOf(node.exported)}` : 'all';
    }
  }
  return out;
}

/**
 * String literals in a file that match a pattern (flags, routes).
 * @param {string} file
 * @param {RegExp} pattern
 */
function literals(file, pattern) {
  const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const found = new Set();
  for (const m of code.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) if (pattern.test(m[2])) found.add(m[2]);
  return [...found].sort();
}

const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n').filter((f) => f && JS.test(f) && !EXCLUDED.some((re) => re.test(f)) && fs.existsSync(path.join(ROOT, f))).sort();

/** @type {Record<string, any>} */
const exportsByFile = {};
for (const file of files) {
  const found = staticExports(file);
  if (Object.keys(found).length) exportsByFile[file] = found;
}

// Runtime shapes, each module in its own Node process so a module's side effects stay there.
const RUNTIME_PROBE = `
import crypto from 'node:crypto';
const mod = await import(process.argv[1]);
const seen = new WeakSet();
const plain = (v) => {
  if (typeof v === 'function') return '[fn ' + v.length + ']';
  if (v instanceof Map) return { map: [...v.entries()].map(([k, x]) => [plain(k), plain(x)]) };
  if (v instanceof Set) return { set: [...v].map(plain) };
  if (v instanceof RegExp) return String(v);
  if (v && typeof v === 'object') {
    if (seen.has(v)) return '[cycle]';
    seen.add(v);
    const o = Array.isArray(v) ? v.map(plain) : Object.fromEntries(Object.keys(v).sort().map((k) => [k, plain(v[k])]));
    seen.delete(v);
    return o;
  }
  return v === undefined ? '[undefined]' : v;
};
const out = {};
for (const name of Object.keys(mod).sort()) {
  const v = mod[name];
  if (typeof v === 'function') out[name] = /^class\\b/.test(Function.prototype.toString.call(v)) ? 'class' : 'function/' + v.length;
  else if (v === null || typeof v !== 'object') out[name] = typeof v + ':' + JSON.stringify(v);
  else out[name] = (Array.isArray(v) ? 'array' : v.constructor?.name ?? 'object') + ':' + crypto.createHash('sha256').update(JSON.stringify(plain(v))).digest('hex').slice(0, 16);
}
process.stdout.write(JSON.stringify(out));
`;
/** @type {Record<string, any>} */
const runtime = {};
for (const file of files.filter((f) => RUNTIME.some((re) => re.test(f)))) {
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', RUNTIME_PROBE, pathToFileURL(path.join(ROOT, file)).href], { cwd: ROOT, encoding: 'utf8', timeout: 20000 });
  runtime[file] = run.status === 0 ? JSON.parse(run.stdout) : { notImportableInNode: (run.stderr || `status ${run.status}`).split('\n').find((l) => /Error/.test(l)) ?? 'failed' };
}

/** @type {Record<string, string[]>} */
const envVars = {};
/** @type {Record<string, string[]>} */
const cliFlags = {};
for (const file of files) {
  const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const names = new Set([...code.matchAll(/process\.env(?:\.([A-Z_][A-Z0-9_]*)|\[['"]([A-Z_][A-Z0-9_]*)['"]\])|import\.meta\.env\.([A-Z_][A-Z0-9_]*)/g)].map((m) => m[1] ?? m[2] ?? m[3]));
  if (names.size) envVars[file] = [...names].sort();
  if (/^(scripts|server|\.claude)\//.test(file) || file === 'vite.config.js') {
    const flags = literals(file, /^--[a-z][a-z0-9-]*(=.*)?$/);
    if (flags.length) cliFlags[file] = flags;
  }
}
/** @type {Record<string, string[]>} */
const routes = {};
for (const file of files.filter((f) => f.startsWith('server/'))) {
  const found = literals(file, /^\/[a-z0-9][a-z0-9/_.-]*$/i);
  if (found.length) routes[file] = found;
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const snapshot = {
  exportsByFile,
  runtime,
  envVars,
  cliFlags,
  routes,
  npmScripts: pkg.scripts,
  bin: pkg.bin ?? null,
  manifest: JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')),
  managedSchema: JSON.parse(fs.readFileSync(path.join(ROOT, 'src/managed-schema.json'), 'utf8')),
  sha256OfThis: '',
};
snapshot.sha256OfThis = crypto.createHash('sha256').update(JSON.stringify({ ...snapshot, sha256OfThis: '' })).digest('hex');
const out = path.resolve(process.argv[2] ?? path.join(ROOT, 'refactor_audit', 'current', 'surface.json'));
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(snapshot, null, 2) + '\n');
const notImportable = Object.entries(runtime).filter(([, v]) => v.notImportableInNode).length;
console.log(`exports: ${Object.values(exportsByFile).reduce((n, e) => n + Object.keys(e).length, 0)} in ${Object.keys(exportsByFile).length} files; runtime-probed ${Object.keys(runtime).length} (${notImportable} not importable); env vars ${new Set(Object.values(envVars).flat()).size}; files with CLI flags ${Object.keys(cliFlags).length}; routes ${Object.values(routes).flat().length}`);
