// Measures the production code of this repository the same way every time (halve-LOC refactor).
// Fixed at baseline: the scope rules, formatter version and config, and counters below must not
// change after refactor_audit/baseline/ was recorded.
//
// 1. Lists production files: tracked and untracked-but-not-ignored files with a code extension,
//    minus the excluded paths (tests, test config, vendored libraries, build output). The audit's
//    own scripts (scripts/refactor-audit/) are counted on both sides. A file created later anywhere outside those exclusions is
//    counted automatically.
// 2. Copies them to a temporary folder and formats the copy with Prettier (pinned version, the
//    fixed config in refactor_audit/prettierrc.json). The working tree is never reformatted.
// 3. Counts the formatted copy: cloc's "code" column per file, and tokens (scripts/refactor-audit/tokens.mjs).
//    Each file's cloc count is cross-checked against an independent count (lines with a character
//    outside the parser's comment ranges); disagreements are listed in summary.json.
// Any formatter failure or file cloc did not count stops the run: no silent undercount.
//
// Usage: node scripts/refactor-audit/measure.mjs <out-dir>
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { countTokens } from './tokens.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PRETTIER = 'prettier@3.6.2';
const PRETTIER_CONFIG = path.join(ROOT, 'refactor_audit', 'prettierrc.json');
const CLOC_ARGS = ['--by-file', '--csv', '--quiet', '--skip-uniqueness', '--strip-str-comments', '.'];
const CODE_EXT = /\.(js|mjs|cjs|jsx|ts|tsx|css|html)$/;
// Excluded from production code: tests (incl. test/characterization), test config, vendored
// libraries and build output.
const EXCLUDED = [/^test\//, /^tests\//, /^lib\//, /^dist\//, /^node_modules\//, /^vitest\.config\.js$/];
const DATA_EXT = /\.json$/;
const DATA_EXCLUDED = [...EXCLUDED, /^refactor_audit\//, /^package-lock\.json$/, /^docs\//, /^evals\//, /^captures\//, /^reviews\//];

/** @returns {string[]} */
function repoFiles() {
  const out = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' });
  return out.split('\n').filter(Boolean).filter((f) => fs.existsSync(path.join(ROOT, f))).sort();
}

/** @param {string} file */
const isProduction = (file) => CODE_EXT.test(file) && !EXCLUDED.some((re) => re.test(file));
/** @param {string} file */
const isData = (file) => DATA_EXT.test(file) && !DATA_EXCLUDED.some((re) => re.test(file));

/**
 * Runs cloc over a folder and returns code/comment/blank lines per file, keyed by relative path.
 * @param {string} dir
 * @returns {Map<string, { lang: string, blank: number, comment: number, code: number }>}
 */
function cloc(dir) {
  const csv = execFileSync('cloc', CLOC_ARGS, { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 });
  /** @type {Map<string, { lang: string, blank: number, comment: number, code: number }>} */
  const rows = new Map();
  for (const line of csv.split('\n')) {
    const cells = line.split(',');
    if (cells.length < 5 || cells[0] === 'language' || cells[0] === 'SUM') continue;
    const file = cells[1].replace(/^\.\//, '');
    rows.set(file, { lang: cells[0], blank: Number(cells[2]), comment: Number(cells[3]), code: Number(cells[4]) });
  }
  return rows;
}

/**
 * @param {string[]} files
 * @param {boolean} format
 */
function measure(files, format) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'halve-loc-'));
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(tmp, file)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, file), path.join(tmp, file));
  }
  if (format) {
    const run = spawnSync('npx', ['--yes', PRETTIER, '--config', PRETTIER_CONFIG, '--no-editorconfig', '--log-level', 'warn', '--write', '.'], { cwd: tmp, encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`Prettier failed (status ${run.status}):\n${run.stderr}`);
  }
  const lines = cloc(tmp);
  const rows = files.map((file) => {
    const code = fs.readFileSync(path.join(tmp, file), 'utf8');
    const counted = lines.get(file);
    if (!counted) throw new Error(`cloc did not count ${file}`);
    const tokens = CODE_EXT.test(file) ? countTokens(file, code) : { tokens: 0, astNodes: 0, parseErrors: 0, codeLines: counted.code };
    return { file, ...counted, ...tokens };
  });
  fs.rmSync(tmp, { recursive: true, force: true });
  return { rows };
}

/** @param {Array<{ file: string, code: number, tokens: number }>} rows */
function byTopDir(rows) {
  /** @type {Record<string, { files: number, code: number, tokens: number }>} */
  const dirs = {};
  for (const row of rows) {
    const top = row.file.includes('/') ? row.file.split('/')[0] : '(root)';
    dirs[top] ??= { files: 0, code: 0, tokens: 0 };
    dirs[top].files++;
    dirs[top].code += row.code;
    dirs[top].tokens += row.tokens;
  }
  return dirs;
}

const outDir = path.resolve(process.argv[2] ?? path.join(ROOT, 'refactor_audit', 'current'));
fs.mkdirSync(outDir, { recursive: true });
const all = repoFiles();
const production = all.filter(isProduction);
const data = all.filter(isData);
const code = measure(production, true);
const dataRows = measure(data, false).rows;
const total = code.rows.reduce((acc, r) => ({ code: acc.code + r.code, tokens: acc.tokens + r.tokens, astNodes: acc.astNodes + r.astNodes }), { code: 0, tokens: 0, astNodes: 0 });
const summary = {
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(),
  formatter: `npx --yes ${PRETTIER} --config refactor_audit/prettierrc.json --no-editorconfig --log-level warn --write . (run on a temporary copy)`,
  counter: `cloc ${execFileSync('cloc', ['--version'], { encoding: 'utf8' }).trim()} ${CLOC_ARGS.join(' ')} (code column)`,
  tokenizer: 'scripts/refactor-audit/tokens.mjs (oxc via rolldown/utils parseSync)',
  files: production.length,
  total,
  byTopDir: byTopDir(code.rows),
  parseErrorFiles: code.rows.filter((r) => r.parseErrors > 0).map((r) => r.file),
  crossCheck: {
    independentTotal: code.rows.reduce((sum, r) => sum + r.codeLines, 0),
    disagreements: code.rows.filter((r) => r.code !== r.codeLines).map((r) => `${r.file}: cloc ${r.code}, parser ${r.codeLines}`),
  },
  data: { files: data.length, code: dataRows.reduce((sum, r) => sum + r.code, 0) },
};
const header = 'file,lang,code,comment,blank,tokens,ast_nodes,parser_code_lines';
fs.writeFileSync(path.join(outDir, 'files.csv'), [header, ...code.rows.map((r) => [r.file, r.lang, r.code, r.comment, r.blank, r.tokens, r.astNodes, r.codeLines].join(','))].join('\n') + '\n');
fs.writeFileSync(path.join(outDir, 'data-files.csv'), ['file,lang,code', ...dataRows.map((r) => [r.file, r.lang, r.code].join(','))].join('\n') + '\n');
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify({ files: summary.files, total, byTopDir: summary.byTopDir, data: summary.data, parseErrorFiles: summary.parseErrorFiles, crossCheck: { independentTotal: summary.crossCheck.independentTotal, disagreements: summary.crossCheck.disagreements.length } }, null, 2));
