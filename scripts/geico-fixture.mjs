#!/usr/bin/env node
// Builds the committed GEICO fixture, test/fixtures/geico/quote.html, from the ignored raw evidence:
// the NE quote pages saved with Chrome's "Save page as" on 2026-10-20 (layouts/geico/NE-no-dot/) and,
// for what was never saved as HTML (Business & Owner Info, the owner/SSN sub-form, the USDOT number box,
// the filing boxes, the vehicle type list), the FL Alt+Shift+C captures (layouts/geico/json_layouts_FL_DOT/),
// and for the Trailer Interchange card the FL Quote & Coverages saved on 2026-10-28 (INTERCHANGE_SAVE).
// test/fixtures/geico/mock.js plays GEICO's page script on it; scripts/geico-mock.mjs drives the fill.
//
// It only runs on a machine that holds those ignored captures. It writes nothing when a privacy check
// fails: findPii (scripts/lib/privacy.mjs), GEICO's session token and link patterns, and every client,
// agent and session value it harvested from the raw pages (checked by whole token, reported by category
// and count, never printed).
//
//   node scripts/geico-fixture.mjs                 # build; --from <dir> when layouts/geico is elsewhere
//   node scripts/geico-fixture.mjs --dry-run       # build and check, write nothing
//   node scripts/geico-fixture.mjs --check         # after a build: each view against its raw page in
//                                                  # headless Chromium (visible and hidden stems, shadow
//                                                  # roots), every request but the page's own aborted
//
// One file for the whole quote because every live GEICO step is the same address (/quote): the kit is
// never re-injected between steps, and file:// cannot fetch sibling views. Each step is an inert
// <template id="view-…">, each answer-drawn part a <template id="frag-…">; mock.js swaps them in.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from './lib/geico-fixture/build.mjs';
import { check } from './lib/geico-fixture/check.mjs';
import { privacyFindings } from './lib/geico-fixture/privacy.mjs';

export { build, privacyFindings };
export { FAKE, PREFILLS, TOKEN_PATTERNS } from './lib/geico-fixture/privacy.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const OUT = path.join(root, 'test/fixtures/geico/quote.html');
// ---------------------------------------------------------------------------------------------------
// 4. Build.
/** @param {string[]} args @returns {string | null} */
function locateRaw(args) {
  const i = args.indexOf('--from');
  const tries = [];
  if (i >= 0) {
    const from = args[i + 1];
    if (!from?.trim() || from.startsWith('--')) {
      console.error('--from requires a directory.');
      process.exit(2);
    }
    tries.push(path.resolve(from));
  } else {
    tries.push(path.join(root, 'layouts/geico'));
    // A git worktree has no ignored folders of its own: try the main checkout's layouts/.
    try {
      const common = execFileSync(
        'git',
        ['rev-parse', '--path-format=absolute', '--git-common-dir'],
        { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      ).trim();
      tries.push(path.join(path.dirname(common), 'layouts/geico'));
    } catch {
      /* not a checkout */
    }
  }
  return (
    tries.find(
      (d) =>
        fs.existsSync(path.join(d, 'NE-no-dot')) &&
        fs.existsSync(path.join(d, 'json_layouts_FL_DOT')),
    ) ?? null
  );
}
// ---------------------------------------------------------------------------------------------------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const rawDir = locateRaw(args);
  if (!rawDir) {
    console.error(
      'The GEICO raw captures are not here. This script only runs on a machine that holds the ignored layouts/geico/' +
        ' folder (NE-no-dot/*.html and json_layouts_FL_DOT/*.json); pass --from <that folder> when it is elsewhere.' +
        ' The committed fixture (test/fixtures/geico/quote.html) is used as it is everywhere else.',
    );
    process.exit(2);
  }
  if (args.includes('--check')) process.exit((await check(rawDir, OUT)) ? 1 : 0);
  const { html, state, reports, stems, frags, savedMake } = build(rawDir);
  const findings = privacyFindings(html, state.secrets);
  console.log(
    `views: ${Object.entries(stems)
      .map(([k, n]) => `${k} (${n} stems)`)
      .join(', ')}`,
  );
  console.log(`fragments: ${frags.join(', ')}; model list kept: ${savedMake}`);
  console.log(
    `hidden answers kept: ${
      Object.entries(reports)
        .filter(([, r]) => r.keptHidden.length)
        .map(([k, r]) => `${k}: ${r.keptHidden.join(', ')}`)
        .join('; ') || 'none'
    }`,
  );
  console.log(
    `privacy: ${state.secrets.size} harvested values, ${state.amounts.size} premiums replaced; findings: ${JSON.stringify(findings)}`,
  );
  if (Object.keys(findings).length) {
    console.error(
      'Refused: the fixture would hold client, agent or session data (categories and counts above). Nothing written.',
    );
    process.exit(1);
  }
  if (args.includes('--dry-run')) {
    console.log(`dry run: ${Buffer.byteLength(html)} bytes, not written`);
    process.exit(0);
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, html);
  console.log(`${path.relative(root, OUT)}: ${Buffer.byteLength(html)} bytes`);
}
