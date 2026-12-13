import fs from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import { recordingReport } from '../recording.mjs';
import { idlePanel } from './wait.mjs';
// The developer recording, end to end in the unpacked copy (REC-18): Record before the first fill,
// a note from the footer's pill, the fill, then Stop from the pill; the zip it saves must hold the
// page's, the fill's and the panel's events and a moment's layout, and the report must read it. The
// mock is a practice page, whose fills log no usage events (logFill), so none are copied in here:
// that copy is the unit tests' (test/sidepanel-safety.test.mjs).
/**
 * @param {import('playwright').Page} panel
 * @param {boolean} RECORDS
 * @returns {Promise<boolean>}
 */
export async function startFill(panel, RECORDS) {
  if (RECORDS) {
    await panel.evaluate(() => document.getElementById('devrec-start').click());
    await panel.locator('#devrec-pill').waitFor({ state: 'visible', timeout: 10000 });
    await panel.click('#devrec-pill-noting');
    await panel.fill('#devrec-pill-note', 'before the first fill');
    await panel.press('#devrec-pill-note', 'Enter');
  }
  await panel.bringToFront();
  await panel.click('#fill');
  let recordingOk = !RECORDS;
  if (RECORDS) {
    try {
      await idlePanel(panel, 30000);
      const [saved] = await Promise.all([
        panel.waitForEvent('download', { timeout: 15000 }),
        panel.click('#devrec-pill-stop'),
      ]);
      const zip = unzipSync(fs.readFileSync(await saved.path()));
      const named = (end) => Object.keys(zip).find((n) => n.endsWith(end));
      const manifest = JSON.parse(strFromU8(zip[named('/recording.json')]));
      const events = strFromU8(zip[named('/events.jsonl')])
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l));
      const has = (kind, what) => events.some((e) => e.kind === kind && (!what || e.what === what));
      const counts = Object.fromEntries(
        ['page', 'burst', 'request', 'fill', 'note', 'moment', 'usage']
          .map((k) => [k, events.filter((e) => e.kind === k).length])
          .concat(
            ['run', 'answer', 'wait', 'press'].map((w) => [
              `kit ${w}`,
              events.filter((e) => e.kind === 'kit' && e.what === w).length,
            ]),
          ),
      );
      const moment = events.find((e) => e.kind === 'moment' && e.layout);
      const layout =
        moment && zip[named(`/${moment.layout}`)]
          ? JSON.parse(strFromU8(zip[named(`/${moment.layout}`)]))
          : null;
      const report = recordingReport({ manifest, events });
      const fillEnd = events.find((e) => e.kind === 'fill' && e.on === false);
      console.log(
        'Recording:',
        JSON.stringify({
          id: manifest.id,
          ended: !!manifest.ended,
          events: events.length,
          counts,
          layout: layout?.kind ?? null,
          fillRun: !!fillEnd?.run,
        }),
      );
      recordingOk =
        !!manifest.ended &&
        has('page') &&
        has('burst') &&
        has('kit', 'run') &&
        has('kit', 'answer') &&
        has('kit', 'wait') &&
        !!fillEnd?.run &&
        events.some((e) => e.kind === 'note' && e.text === 'before the first fill') &&
        layout?.kind === 'page-capture' &&
        /## Where the time went/.test(report) &&
        /## Outcome of each fill/.test(report) &&
        !events.some((e) => e.kind === 'gap');
      if (!recordingOk)
        console.log(
          "RECORDING: the saved recording lacks the page's, the fill's or the panel's events, its moment's layout, or the report's sections (above).",
        );
    } catch (error) {
      console.log('RECORDING:', error.message);
    }
  }
  return recordingOk;
}
