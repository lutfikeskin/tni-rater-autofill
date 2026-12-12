import path from 'node:path';
import fs from 'node:fs';
import { sleep } from './wait.mjs';
function eventTypes(stored) {
  return stored.map((event) => event.type);
}
function readStoredEvents(eventDir) {
  return fs.readdirSync(eventDir).flatMap((file) => {
    const lines = fs.readFileSync(path.join(eventDir, file), 'utf8').split('\n');
    return lines.filter(Boolean).map((line) => JSON.parse(line));
  });
}
/**
 * @param {import('playwright').Page} panel
 */
export async function waitForUpload(panel, usageDir) {
  // The events the panel uploaded (it sends right after the intake loads, then every minute).
  await panel.evaluate(() => document.getElementById('upload-usage')?.click()).catch(() => {});
  const eventDir = path.join(usageDir, 'events');
  for (const end = Date.now() + 10000; Date.now() < end; await sleep(100)) {
    if (fs.existsSync(eventDir) && eventTypes(readStoredEvents(eventDir)).includes('intake_loaded'))
      break;
  }
}
export function checkUsage({
  usageDir,
  channelUiOk,
  CHANNEL,
  DEFAULTS,
  MINE,
  defaultsAsked,
  outside,
  PRODUCTION_HOST,
  kept,
  seenMarks,
}) {
  const stored = readStoredEvents(path.join(usageDir, 'events'));
  const received = eventTypes(stored);
  const profileWhole = stored.some((e) => e.type === 'intake_profile' && !e.dropped);
  fs.rmSync(usageDir, { recursive: true, force: true });
  const toProduction = outside.filter((r) => r.includes(`//${PRODUCTION_HOST}/`));
  console.log(
    `Usage: ${received.length} events to the local server (${[...new Set(received)].join(', ')}), ${outside.length} requests off this machine (${toProduction.length} to production)`,
  );
  if (outside.length) console.log('OFF THIS MACHINE:', outside.join('; '));
  const usageOk = !outside.length && received.includes('intake_loaded') && profileWhole;
  // Every event is stamped with the build's channel: the store build's are 'store'.
  const channels = [...new Set(stored.map((e) => e.channel))];
  const channelOk = channelUiOk && channels.length === 1 && channels[0] === CHANNEL;
  if (!channelOk)
    console.log(`CHANNEL: events stamped ${JSON.stringify(channels)}, want only ${CHANNEL}.`);
  // Agents' own defaults: what was filled and logged.
  let defaultsOk = true;
  if (DEFAULTS) {
    // The settings each quote logs (agent_settings is logged on practice pages too; a fill there never
    // is, so fill_run's defaultsHash and fill_field's source are the unit tests', not this run's).
    const marks = {
      um: seenMarks.uninsuredMotoristsLimit ?? null,
      comp: seenMarks.comprehensiveDeductible ?? null,
    };
    const settingsLogged = stored
      .filter((e) => e.type === 'agent_settings' && Array.isArray(e.defaults))
      .sort((a, b) => Date.parse(a.t) - Date.parse(b.t))
      .map((e) => e.defaults);
    const mine = MINE;
    // The same defaults, whatever order the server keeps each one's keys in.
    const sameList = (a, b) =>
      Array.isArray(a) &&
      a.length === b.length &&
      a.every(
        (x, i) =>
          Object.keys(b[i]).length === Object.keys(x).length &&
          Object.entries(b[i]).every(([k, v]) => x[k] === v),
      );
    // The page marks the agent's own default teal (`own`), TNI's standard blue (`standard`).
    const logged = [
      { id: 'umCsl', value: 300000 },
      { id: 'compDeductible', value: 500 },
    ];
    let want = { um: '$100K', comp: '$1,000', mark: 'standard', logged: [] };
    if (mine) want = { um: '$300K', comp: '$500', mark: 'own', logged };
    if (DEFAULTS === 'advanced')
      want = {
        um: '$500K',
        comp: '$500',
        mark: 'own',
        logged: [...logged, { id: 'umCsl', value: 500000, carrier: 'amwins' }],
      };
    console.log(
      'Defaults:',
      JSON.stringify({
        um: kept.um,
        comp: kept.comp,
        umMark: marks.um,
        compMark: marks.comp,
        logged: settingsLogged.at(-1) ?? null,
      }),
    );
    defaultsOk =
      defaultsAsked &&
      kept.um === want.um &&
      kept.comp === want.comp &&
      marks.um === want.mark &&
      marks.comp === want.mark &&
      sameList(settingsLogged.at(-1), want.logged);
    if (!defaultsOk)
      console.log(
        `DEFAULTS: ${mine ? "the agent's amounts were not filled or logged as theirs" : "TNI's amounts were not filled, or defaults were logged"}.`,
      );
  }
  return { usageOk, channelOk, defaultsOk };
}
