#!/usr/bin/env node
// Read-only. Says, lane by lane, whether this checkout is worth driving:
//   mocks    the carrier mocks and Progressive replays (Playwright Chromium only)
//   luna     the packaged Luna mock (adds a package built from this code)
//   panel    the packaged panel on AmWINS, npm run e2e:extension (adds this checkout's replay on 8792)
//   preview  the panel from source, npm run preview (port 5180 free or already the preview)
//
//   node .claude/skills/verify-tni-rater/scripts/doctor.mjs           # every lane; exit 0 when all are ready
//   node .claude/skills/verify-tni-rater/scripts/doctor.mjs panel     # one lane; exit 0 when it is ready
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const LANES = ['mocks', 'luna', 'panel', 'preview'];
const asked = process.argv[2];
if (asked && !LANES.includes(asked)) {
  console.log(`unknown lane ${asked}; one of ${LANES.join(', ')}`);
  process.exit(2);
}

function findRoot(start) {
  let dir = start;
  while (dir !== path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, 'package.json')) && fs.existsSync(path.join(dir, 'manifest.json'))) return dir;
    dir = path.dirname(dir);
  }
  throw new Error('Run this from a TNI Rater Autofill checkout.');
}

const root = findRoot(path.dirname(fileURLToPath(import.meta.url)));
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const lines = [];
/** @type {Record<string, string[]>} what each lane still lacks */
const missing = Object.fromEntries(LANES.map((l) => [l, []]));
const lack = (what, ...lanes) => lanes.forEach((l) => missing[l].push(what));

// Node: CI runs 22. Another major usually works; say so, don't fail.
const nodeMajor = Number(process.versions.node.split('.')[0]);
lines.push(`node ${process.version}${nodeMajor === 22 ? '' : ' (CI runs 22: a failure only here may be the version)'}`);
if (nodeMajor < 22) lack('node 22+', ...LANES);

// Playwright and its Chromium, resolved as the scripts resolve them (a worktree under
// .claude/worktrees/ uses the main checkout's node_modules).
const require = createRequire(path.join(root, 'package.json'));
let chromium = '';
try {
  chromium = require(require.resolve('playwright')).chromium.executablePath();
} catch {
  lines.push('playwright missing. Run npm ci, then npx playwright install chromium.');
}
if (chromium && fs.existsSync(chromium)) lines.push(`chromium ${chromium}`);
else {
  if (chromium) lines.push(`chromium missing at ${chromium}. Run npx playwright install chromium.`);
  lack('chromium', 'mocks', 'luna', 'panel');
}
try {
  require.resolve('vite');
} catch {
  lines.push('vite missing. Run npm ci.');
  lack('vite', 'preview');
}

// The package: built from the code as it is now, or it proves older code.
const manifest = path.join(root, 'dist', 'tni-rater-autofill', 'manifest.json');
const bundle = path.join(root, 'dist', 'tni-rater-autofill', 'sidepanel', 'bundle', 'sidepanel.js');
if (!fs.existsSync(manifest) || !fs.existsSync(bundle)) {
  lines.push('package missing. Run npm run package.');
  lack('package', 'luna', 'panel');
} else {
  const version = JSON.parse(fs.readFileSync(manifest, 'utf8')).version;
  const stamp = /PROVENANCE = \{\s*channel: "(\w+)",\s*commit: (?:"([^"]+)"|null)/.exec(fs.readFileSync(bundle, 'utf8'));
  const commit = stamp?.[2] ?? null;
  const { PACKAGED } = await import(pathToFileURL(path.join(root, 'scripts', 'lib', 'package.mjs')).href);
  const inputs = [...PACKAGED, 'vite.config.js', 'package.json', 'package-lock.json'];
  let stale = '';
  if (!commit) stale = 'it names no commit';
  else if (commit.endsWith('+dirty')) stale = `it was built from uncommitted changes on ${commit.slice(0, -6)}`;
  else {
    try {
      if (git('diff', '--name-only', commit, 'HEAD', '--', ...inputs)) stale = `the packaged files changed since ${commit}`;
      else if (git('status', '--porcelain', '--', ...inputs)) stale = 'the packaged files have uncommitted changes';
    } catch {
      stale = `commit ${commit} is not in this checkout`;
    }
  }
  if (stale) {
    lines.push(`package ${version} is stale: ${stale}. Run npm run package.`);
    lack('fresh package', 'luna', 'panel');
  } else lines.push(`package ${version} built from ${commit}, current`);
}

if (!fs.existsSync(path.join(root, 'test', 'fixtures', 'sample-intake.pdf'))) {
  lines.push('sample intake test/fixtures/sample-intake.pdf missing.');
  lack('sample intake', 'panel');
}

/** @returns {Promise<{status?: number, body?: string, error?: string}>} */
function get(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', (/** @type {NodeJS.ErrnoException} */ err) => resolve({ error: err.code || err.message }));
    req.setTimeout(2000, () => {
      req.destroy();
      resolve({ error: 'timeout' });
    });
  });
}

// The replay on 8792: e2e:extension has that port built in, so one per machine.
const fixture = path.join(root, 'test', 'fixtures', 'amwins', 'application.html');
const replay = await get('http://127.0.0.1:8792/test/fixtures/amwins/application.html');
if (replay.error) {
  lines.push(`replay down on 127.0.0.1:8792 (${replay.error}). Start node scripts/replay.mjs in the background and keep its PID.`);
  lack('replay', 'panel');
} else if (replay.status !== 200 || !replay.body?.includes('CL - Business Auto (mock)')) {
  lines.push(`port 8792 answered ${replay.status} but is not this repo's replay. Don't start a second listener; ask whoever owns it.`);
  lack('replay', 'panel');
} else if (replay.body !== fs.readFileSync(fixture, 'utf8')) {
  lines.push('port 8792 is another checkout\'s replay (its AmWINS fixture differs). Leave it; ask whoever started it, then node scripts/replay.mjs here.');
  lack('replay', 'panel');
} else lines.push('replay this checkout\'s, on http://127.0.0.1:8792');

// The preview's port: free, or already the preview.
const preview = await get('http://127.0.0.1:5180/preview/');
if (preview.error) lines.push('preview port 5180 free');
else if (preview.body?.includes('Panel preview')) lines.push('preview already up on http://127.0.0.1:5180/preview/ (reuse it if you started it)');
else {
  lines.push(`port 5180 answered ${preview.status} but is not the preview. Leave it.`);
  lack('port 5180', 'preview');
}

console.log('verify-tni-rater doctor');
console.log(`root ${root}`);
for (const line of lines) console.log(`  ${line}`);
const shown = asked ? [asked] : LANES;
for (const lane of shown) console.log(missing[lane].length ? `NOT READY ${lane}: ${missing[lane].join(', ')}` : `READY ${lane}`);
process.exit(shown.some((l) => missing[l].length) ? 1 : 0);
