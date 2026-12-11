// Counts suppressions and error-swallowing patterns in production files, per file and in total,
// so the end state can be checked for "no new suppressions". Usage:
//   node scripts/refactor-audit/suppressions.mjs <out.tsv>
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const JS = /\.(js|mjs|cjs|jsx|ts|tsx)$/;
const EXCLUDED = [/^test\//, /^tests\//, /^lib\//, /^dist\//, /^node_modules\//, /^vitest\.config\.js$/];
const PATTERNS = {
  tsNocheck: /@ts-nocheck/g,
  tsIgnore: /@ts-ignore/g,
  tsExpectError: /@ts-expect-error/g,
  lintDisable: /(?:eslint|oxlint)-disable/g,
  jsdocAny: /\{\s*(?:any|\*)\s*\}|\bany\b(?=[^\n]*\*\/)|<any>|:\s*any\b/g,
  catchClause: /\bcatch\s*(?:\(|\{)/g,
  emptyCatch: /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/g,
  swallowPromise: /\.catch\(\s*\(\s*\w*\s*\)\s*=>\s*(?:\{\s*\}|undefined|null|void 0)\s*\)/g,
};

const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n').filter((f) => f && JS.test(f) && !EXCLUDED.some((re) => re.test(f)) && fs.existsSync(path.join(ROOT, f))).sort();
const names = Object.keys(PATTERNS);
/** @type {Record<string, number>} */
const totals = Object.fromEntries(names.map((n) => [n, 0]));
const rows = [];
for (const file of files) {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const counts = names.map((n) => (text.match(PATTERNS[n]) ?? []).length);
  counts.forEach((c, i) => (totals[names[i]] += c));
  if (counts.some(Boolean)) rows.push([file, ...counts].join('\t'));
}
const out = process.argv[2] ?? path.join(ROOT, 'refactor_audit', 'current', 'suppressions.tsv');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, [['file', ...names].join('\t'), ...rows, ['TOTAL', ...names.map((n) => totals[n])].join('\t')].join('\n') + '\n');
console.log(totals);
