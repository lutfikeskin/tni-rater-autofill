#!/usr/bin/env node
// Release gate: the extension must never ship ahead of the usage server. A server older than the
// extension's SCHEMA_VERSION refuses its events, which then wait on agents' computers
// (docs/hosting.md). Reads the server's public /v1/health (no token) and exits 1 while its
// `schema` is lower than this checkout's src/usage-schema.js. With --wait <seconds> it asks again
// every 30 s until then, for a server deploy that is still running.
//
//   node scripts/schema-gate.mjs                 # the central server (or RATER_SERVER)
//   node scripts/schema-gate.mjs --wait 900

import { SCHEMA_VERSION } from '../src/usage-schema.js';
import { schemaGate, serverUrl } from './lib/central.mjs';

const args = process.argv.slice(2);
const i = args.indexOf('--wait');
const waitMs = i >= 0 ? Math.max(0, Number(args[i + 1]) || 0) * 1000 : 0;
const every = Number(process.env.SCHEMA_GATE_EVERY_MS) || 30_000;
const base = serverUrl();
const deadline = Date.now() + waitMs;

for (;;) {
  const gate = await schemaGate(base, SCHEMA_VERSION);
  if (gate.status === 'ok') {
    console.log(`The usage server at ${base} is on schema ${gate.server}; this extension sends ${SCHEMA_VERSION}.`);
    process.exit(0);
  }
  if (Date.now() + every > deadline) {
    const said = 'server' in gate
      ? `The usage server at ${base} is on schema ${gate.server}, older than this extension's ${SCHEMA_VERSION}: it would refuse the extension's events. Deploy the server first (deploy-server.yml, or npm run deploy:server), then run this again; in the release workflow, re-run all jobs, not only the failed ones.`
      : `Couldn't read the usage server's schema at ${base} (${gate.detail}).`;
    console.error(process.env.GITHUB_ACTIONS ? `::error::${said}` : said);
    process.exit(1);
  }
  console.log('server' in gate ? `Server on schema ${gate.server}, waiting for ${SCHEMA_VERSION}…` : `Server unreadable (${gate.detail}), asking again…`);
  await new Promise((resolve) => setTimeout(resolve, every));
}
