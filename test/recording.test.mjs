// @ts-nocheck -- not type-checked yet (audit 2026-11-07, QA-08): fix its errors and take this line out
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { canRecord, recordingId, stampEvents, newManifest, recordingFiles } from '../src/recording.js';
import { RecordingStore, fileSystem } from '../sidepanel/recording.js';
import { cliArgs, compareReport, readRecording, recordingReport, recordingSummary } from '../scripts/lib/recording.mjs';

// The developer recording's plain parts, the panel's store on a stand-in for the browser's origin
// private file system, and the report (docs/developer-recording.md).

const build = { version: '0.9.22', channel: 'unpacked', commit: 'abc1234567' };
const manifestFor = (id = 'geico-fl-van-20261023-1412-ab12') => newManifest({ id, carrier: 'geico', scenario: 'FL van', started: '2026-10-23T14:12:00.000Z', build, intake: 'f00d', test: true });

// Live recording, 2026-10-23: `npm run recording -- <zip>` said "Usage" (the first argument was
// skipped when there was no --out).
test('npm run recording takes the recording as the first argument, with or without --out', () => {
  assert.deepEqual(cliArgs(['a.zip']), { source: 'a.zip', out: null });
  assert.deepEqual(cliArgs(['a.zip', '--out', 'r.md']), { source: 'a.zip', out: 'r.md' });
  assert.deepEqual(cliArgs(['--out', 'r.md', 'a.zip']), { source: 'a.zip', out: 'r.md' });
  assert.deepEqual(cliArgs([]), { source: null, out: null });
  // Two recordings side by side (REC-12).
  assert.deepEqual(cliArgs(['--compare', 'a.zip', 'b.zip']), { source: null, out: null, compare: ['a.zip', 'b.zip'] });
  assert.deepEqual(cliArgs(['--compare', 'a.zip', '--out', 'c.md', 'b.zip']), { source: null, out: 'c.md', compare: ['a.zip', 'b.zip'] });
  // A typo or a missing file is said, never run as something else (review of PR #481).
  assert.deepEqual([cliArgs(['a.zip', '--out']), cliArgs(['--out', '--compare', 'a', 'b']), cliArgs(['--compre', 'a', 'b'])].map((x) => x.error),
    ['--out needs a file name', '--out needs a file name', 'unknown option --compre']);
});

test('only builds that aren\'t the store\'s may record', () => {
  assert.deepEqual(['source', 'unpacked', 'store', null, undefined].map(canRecord), [true, true, false, false, false]);
});

test('a recording is named by carrier, scenario, local time and four hex digits', () => {
  assert.equal(recordingId('geico', 'FL van, hazmat yes/no', new Date(2026, 9, 23, 14, 7), () => 0.5), 'geico-fl-van-hazmat-yes-no-20261023-1407-8000');
  assert.equal(recordingId('amwins', '', new Date(2026, 0, 2, 3, 4), () => 0), 'amwins-unnamed-20260102-0304-0000');
});

test('the panel stamps the trace\'s events with their frame and a fill by their own time, and redacts the words', () => {
  const redact = (s) => s.replace(/Sam Smith/g, '[client]');
  const events = stampEvents([
    { kind: 'change', t: 1, seq: 1, field: { key: 'ref:GiveOwner', label: 'Is Sam Smith a driver?', rect: null }, value: 'Sam Smith' },
    { kind: 'click', t: 2, seq: 2, button: { text: 'Save Sam Smith', rect: null } },
    { kind: 'page', t: 3, seq: 3, page: '/quote', title: 'Quote for Sam Smith' },
    { nonsense: true },
  ], { frame: 2, fillingAt: (t) => t >= 2, redact });
  assert.equal(events.length, 3, 'one without a kind or a time is dropped');
  assert.deepEqual(events.map((e) => [e.frame, e.filling ?? false]), [[2, false], [2, true], [2, true]]);
  assert.deepEqual([events[0].field.label, events[0].value, events[0].field.key, events[1].button.text, events[2].title],
    ['Is [client] a driver?', '[client]', 'ref:GiveOwner', 'Save [client]', 'Quote for [client]']);
});

// Live recording, 2026-10-23: Progressive's page headings were kept as steps, splitting its pages
// and naming the drivers ("A few more questions about …").
test('a step is kept only as one of the carrier\'s step names, redacted; a step event naming none goes', () => {
  const steps = ['Business Class & USDOT', 'Vehicles'];
  const stepName = (headings) => headings.split(' / ').find((h) => steps.includes(h)) ?? null;
  const events = stampEvents([
    { kind: 'page', t: 1, page: 'AddDriver', step: 'A few more questions about SAM / Driving History' },
    { kind: 'step', t: 2, step: 'A few more questions about SAM: / Driving History', from: 'A few more questions about SAM / Driving History' },
    { kind: 'page', t: 3, page: '/quote', step: 'Dashboard / Business Class & USDOT' },
    { kind: 'step', t: 4, step: 'Vehicles', from: 'Business Class & USDOT' },
  ], { stepName, redact: (s) => s.replace('SAM', '[client]') });
  assert.deepEqual(events.map((e) => [e.kind, e.step, e.from ?? null]), [
    ['page', null, null], ['page', 'Business Class & USDOT', null], ['step', 'Vehicles', 'Business Class & USDOT'],
  ]);
  assert.ok(!JSON.stringify(events).includes('SAM'), 'no heading with a name in it is kept');
});

test('a saved recording is its manifest and its events in the order they happened', () => {
  const files = recordingFiles(manifestFor(), [
    { kind: 'click', t: 20, seq: 1, frame: 0 }, { kind: 'gap', t: 15, frame: 0, dropped: 4 }, { kind: 'page', t: 10, seq: 1, frame: 1 },
  ]);
  const manifest = JSON.parse(files['recording.json']);
  assert.deepEqual([manifest.kind, manifest.events, manifest.dropped, manifest.test, manifest.build.channel], ['recording', 3, 4, true, 'unpacked']);
  assert.deepEqual(files['events.jsonl'].trim().split('\n').map((l) => JSON.parse(l).kind), ['page', 'gap', 'click']);
});

// REC-10 (audit 2026-11-07): two recordings on "the same build" could differ in rules, defaults,
// switches or trace, and the report couldn't tell; a newer format was read without a word.
test('a recording says what its run needs to be reproduced, and the report warns of a format it doesn\'t know', () => {
  const manifest = newManifest({ id: 'geico-x', carrier: 'geico', scenario: 'x', started: '2026-10-23T14:12:00.000Z', build, session: 'session-1', rules: 'rules-1',
    defaultsHash: null, settings: { autoAdvance: true, autoFollowUps: false, autoPages: true, checkBeforeContinue: true }, platform: 'Windows' });
  manifest.versions.trace = 2;
  manifest.versions.recorder = 12;
  assert.equal(manifest.version, 2);
  const report = recordingReport({ manifest, events: [] });
  assert.match(report, /Rules rules-1 · defaults TNI's · auto-advance on, follow-ups off, automatic pages on, check before Continue on · trace 2, recorder 12 · Windows · session session-1/);
  assert.doesNotMatch(report, /format is version/);
  assert.match(recordingReport({ manifest: { ...manifest, version: 3 }, events: [] }), /This recording's format is version 3; this report reads up to 2/);
  assert.doesNotMatch(recordingReport({ manifest: { ...manifest, version: 1 }, events: [] }), /^Rules /m, 'a format-1 recording has none of it');
});

// The origin private file system's handles, as much of them as the store uses.
class FakeFile {
  constructor() { this.content = ''; }
  async createWritable() { let buf = ''; return { write: async (t) => { buf += t; }, close: async () => { this.content = buf; } }; }
  async getFile() { const content = this.content; return { text: async () => content }; }
}
class FakeDir {
  constructor() { this.items = new Map(); }
  async getDirectoryHandle(name, { create = false } = {}) { return this.#get(name, create, FakeDir); }
  async getFileHandle(name, { create = false } = {}) { return this.#get(name, create, FakeFile); }
  #get(name, create, Kind) {
    if (!this.items.has(name)) { if (!create) throw new Error(`${name}: not found`); this.items.set(name, new Kind()); }
    return this.items.get(name);
  }
  async *entries() { yield* this.items.entries(); }
  async removeEntry(name) { this.items.delete(name); }
}
const unzipText = async (blob) => Object.fromEntries(Object.entries(unzipSync(new Uint8Array(await blob.arrayBuffer()))).map(([n, b]) => [n, strFromU8(b)]));
const clicks = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ kind: 'click', t: 1000 + from + i, seq: from + i + 1, frame: 0 }));

test('the store writes chunks as it goes, zips the recording as one folder, and forgets it once saved', async () => {
  const root = new FakeDir();
  fileSystem.root = async () => root;
  const store = await RecordingStore.start(manifestFor());
  assert.equal(store.durable, true);
  for (let i = 0; i < 9; i++) await store.add(clicks(50, i * 50));
  const folder = await (await root.getDirectoryHandle('recordings')).getDirectoryHandle(store.manifest.id);
  assert.deepEqual([...folder.items.keys()].sort(), ['events-00001.jsonl', 'events-00002.jsonl', 'live.json', 'recording.json'], 'a chunk every 200 events');
  // Under way (live.json fresh): not offered as unfinished; once its panel has stopped beating, it is.
  assert.deepEqual(await RecordingStore.unfinished(), []);
  assert.deepEqual((await RecordingStore.unfinished(Date.now() + 31_000)).map((m) => m.id), [store.manifest.id]);
  const { blob, events } = await store.zip(new Date('2026-10-23T14:30:00Z'));
  assert.equal(events, 450);
  const files = await unzipText(blob);
  assert.deepEqual(Object.keys(files).sort(), [`${store.manifest.id}/events.jsonl`, `${store.manifest.id}/recording.json`]);
  assert.equal(files[`${store.manifest.id}/events.jsonl`].trim().split('\n').length, 450);
  assert.equal(JSON.parse(files[`${store.manifest.id}/recording.json`]).ended, '2026-10-23T14:30:00.000Z');
  await store.discard();
  assert.deepEqual(await RecordingStore.unfinished(Date.now() + 31_000), []);
});

test('a panel closed mid-recording leaves what it wrote, which the next panel saves', async () => {
  const root = new FakeDir();
  fileSystem.root = async () => root;
  const store = await RecordingStore.start(manifestFor('amwins-x-20261023-0900-0001'));
  await store.add(clicks(250));
  await store.add(clicks(30, 250));
  // The panel goes: the 30 events not yet written go with it.
  const again = await RecordingStore.reopen('amwins-x-20261023-0900-0001');
  const { events } = await again.zip();
  assert.equal(events, 250);
});

// Review of PR #166: a recording saved the next day from a panel closed mid-recording said it ran a
// day. Its end isn't known: none in its manifest, and the report says it was cut short.
test('a recording saved from a closed panel has no end, and the report says it was cut short', async () => {
  const root = new FakeDir();
  fileSystem.root = async () => root;
  const store = await RecordingStore.start(manifestFor('amwins-x-20261023-0900-0002'));
  await store.add(clicks(250));
  const again = await RecordingStore.reopen('amwins-x-20261023-0900-0002');
  const files = await unzipText((await again.zip()).blob);
  const manifest = JSON.parse(files['amwins-x-20261023-0900-0002/recording.json']);
  assert.equal(manifest.ended, null);
  assert.match(recordingReport({ manifest, events: [] }), /cut short \(no end\)/);
});

test('without the file system the recording is kept in memory, and still saved', async () => {
  fileSystem.root = async () => { throw new Error('no OPFS here'); };
  const store = await RecordingStore.start(manifestFor());
  assert.equal(store.durable, false);
  await store.add(clicks(250));
  assert.equal((await store.zip()).events, 250);
  assert.deepEqual(await RecordingStore.unfinished(), []);
});

// REC-15 (audit 2026-11-07): a chunk the file system refused went to memory without a word, and a
// panel in another window offered the live recording as unfinished, whose save deleted its folder.
test('a refused write is counted as kept in memory only, and a recording under way is never another panel\'s unfinished one', async () => {
  const root = new FakeDir();
  fileSystem.root = async () => root;
  const store = await RecordingStore.start(manifestFor('amwins-x-20261023-0900-0003'));
  const folder = await (await root.getDirectoryHandle('recordings')).getDirectoryHandle('amwins-x-20261023-0900-0003');
  const getFileHandle = folder.getFileHandle.bind(folder);
  folder.getFileHandle = async (name, opts) => { if (name.startsWith('events-')) throw new Error('QuotaExceededError'); return getFileHandle(name, opts); };
  await store.add(clicks(200));
  assert.deepEqual([store.durable, store.writeFailures], [true, 200]);
  assert.equal((await store.zip()).events, 200, 'still saved from memory');
  // Another window's panel lists only what no panel is recording.
  assert.deepEqual(await RecordingStore.unfinished(), []);
  // The panel that recorded it closed a minute ago: offered, and its Discard deletes it.
  const later = Date.now() + 60_000;
  assert.deepEqual((await RecordingStore.unfinished(later)).map((m) => m.id), ['amwins-x-20261023-0900-0003']);
  await (await RecordingStore.reopen('amwins-x-20261023-0900-0003')).discard();
  assert.deepEqual(await RecordingStore.unfinished(later), []);
});

// REC-05 (audit 2026-11-07): nothing showed what the page looked like at a failure.
test('a moment\'s page layout is kept beside the events and saved in the zip as layouts/<n>.json, from a reopened recording too', async () => {
  const root = new FakeDir();
  fileSystem.root = async () => root;
  const store = await RecordingStore.start(manifestFor('amwins-x-20261023-0900-0004'));
  const name = await store.addLayout({ kind: 'page-capture', version: 2, frames: [] });
  assert.equal(name, 'layouts/0001.json');
  await store.add([{ kind: 'moment', t: 1000, frame: 0, why: 'note', layout: name }]);
  let files = await unzipText((await store.zip()).blob);
  assert.deepEqual(Object.keys(files).sort(), ['amwins-x-20261023-0900-0004/events.jsonl', 'amwins-x-20261023-0900-0004/layouts/0001.json', 'amwins-x-20261023-0900-0004/recording.json']);
  assert.equal(JSON.parse(files['amwins-x-20261023-0900-0004/layouts/0001.json']).kind, 'page-capture');
  const again = await RecordingStore.reopen('amwins-x-20261023-0900-0004');
  assert.equal(await again.addLayout({ kind: 'page-capture' }), 'layouts/0002.json', 'numbered on from what the folder holds');
  files = await unzipText((await again.zip()).blob);
  assert.equal(Object.keys(files).filter((n) => n.includes('/layouts/')).length, 2);
  // Without a file system, in memory.
  fileSystem.root = async () => { throw new Error('no OPFS here'); };
  const memoryOnly = await RecordingStore.start(manifestFor());
  await memoryOnly.addLayout({ kind: 'page-capture' });
  assert.deepEqual(Object.keys(await memoryOnly.layoutFiles()), ['layouts/0001.json']);
});

// Live recording, 2026-10-23: the fill's radio picks read as the agent's (a script's click on a radio
// fires trusted events), its typing as "0 keys", and each frame said the tab was hidden.
test('the report tells the flow and each step\'s actions: whose each is, typing as one line, an answer above the last one, a pause', () => {
  const t0 = Date.parse('2026-10-23T14:12:00.000Z');
  const field = (key, label, docY) => ({ key, q: null, kind: 'text', label, rect: { x: 0, y: 0, w: 100, h: 20, docY } });
  const choice = (key, label, docY) => ({ ...field(key, label, docY), kind: 'radio' });
  const events = [
    { kind: 'page', t: t0 + 100, seq: 1, frame: 0, page: '/quote', step: 'Business Class & USDOT', top: true },
    { kind: 'change', t: t0 + 1000, seq: 2, frame: 0, trusted: true, gestureMs: 120, field: choice('ref:Team', 'Team driving?', 600), value: 'No' },
    { kind: 'input', t: t0 + 1001, seq: 3, frame: 0, trusted: true, gestureMs: 121, field: choice('ref:Team', 'Team driving?', 600), value: 'No' },
    { kind: 'fill', t: t0 + 1100, frame: 0, on: true },
    { kind: 'change', t: t0 + 1200, seq: 4, frame: 0, trusted: true, gestureMs: null, filling: true, field: choice('ref:Haz', 'Hazmat placard?', 700), value: 'No' },
    { kind: 'input', t: t0 + 1250, seq: 5, frame: 0, trusted: false, gestureMs: null, filling: true, len: 7, field: field('ref:Name', 'Business name', 650) },
    { kind: 'fill', t: t0 + 1400, frame: 0, on: false },
    { kind: 'key', t: t0 + 1500, seq: 6, frame: 0, printable: true, field: field('ref:Dot', 'USDOT number', 300) },
    { kind: 'key', t: t0 + 1600, seq: 7, frame: 0, printable: true, field: field('ref:Dot', 'USDOT number', 300) },
    { kind: 'input', t: t0 + 1610, seq: 8, frame: 0, trusted: true, gestureMs: 10, len: 2, field: field('ref:Dot', 'USDOT number', 300) },
    { kind: 'note', t: t0 + 6000, frame: 0, text: 'waiting too long' },
    { kind: 'click', t: t0 + 6500, seq: 9, frame: 0, trusted: true, button: { text: 'Next', rect: null } },
    { kind: 'click', t: t0 + 6600, seq: 10, frame: 0, trusted: false, button: { text: 'Recalculate', rect: null } },
    { kind: 'visible', t: t0 + 6700, seq: 11, frame: 0, state: 'hidden' },
    { kind: 'visible', t: t0 + 6700, seq: 1, frame: 3, state: 'hidden' },
    { kind: 'step', t: t0 + 7000, seq: 9, frame: 0, step: 'Business & Owner Info', from: 'Business Class & USDOT' },
    { kind: 'scroll', t: t0 + 7100, seq: 10, frame: 0, x: 0, y: 400, height: 2400 },
    { kind: 'scroll', t: t0 + 7200, seq: 11, frame: 0, x: 0, y: 800, height: 2400 },
  ];
  const files = recordingFiles({ ...manifestFor(), ended: '2026-10-23T14:12:09.000Z' }, events);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recording-'));
  const zipFile = path.join(dir, 'recording.zip');
  fs.writeFileSync(zipFile, zipSync(Object.fromEntries(Object.entries(files).map(([n, t]) => [`r/${n}`, strToU8(t)]))));
  const report = recordingReport(readRecording(zipFile));
  // The same from the folder unzipped.
  fs.mkdirSync(path.join(dir, 'r'));
  for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'r', n), t);
  assert.equal(recordingReport(readRecording(dir)), report);
  fs.rmSync(dir, { recursive: true, force: true });

  assert.match(report, /\| 1 \| \/quote · Business Class & USDOT \| 0:00\.1 \| 6\.9 s \| 10 \| "Next" \(you\) \|/);
  assert.match(report, /\| 2 \| \/quote · Business & Owner Info \| 0:07\.0 \| 2\.0 s \| 1 \| — \|/);
  assert.match(report, /0:01\.0 \(\+0\.9 s\) picked "No" for "Team driving\?"\n/, 'yours, with your gesture; input and change of one pick: one line');
  assert.match(report, /0:01\.1 \(\+0\.1 s\) a fill started\n.*set "No" for "Hazmat placard\?" \(not you, during a fill\)\n.*↑ set "Business name" \(length 7\) \(not you, during a fill\)\n.*the fill ended \(it ran 0\.3 s\)/,
    'a trusted pick with no gesture of yours is not yours; typing with no keys is set');
  assert.match(report, /0:01\.5 \(\+0\.1 s\) ↑ typed into "USDOT number": 2 keys, length 2 over 0\.1 s/, 'above the answer before it');
  assert.match(report, /0:06\.0 \(\+4\.5 s, a pause\) NOTE: waiting too long/);
  assert.match(report, /clicked the "Next" button\n.*clicked the "Recalculate" button \(the page\)/);
  assert.equal(report.match(/the tab became hidden/g)?.length, 1, 'once, from the top frame');
  assert.match(report, /scrolled to y=800 of 2400/);
  assert.ok(!/scrolled to y=400/.test(report), 'a scroll run is one line, where it ended');
});

// The page's own changes and requests and the extension's account (docs/developer-recording.md):
// what may name the client is redacted as a field's label is.
// Audit 2026-11-07, FLOW-15: the agent's pick from a row and an AI answer applied set `filling` as
// a fill does, and read as fills in the timeline. Each span says what went in (`what`); one with
// none (an older recording) is a fill.
test('the timeline says what went in while the panel was filling: a fill, the agent\'s pick, an AI answer', () => {
  const t0 = Date.parse('2026-10-23T14:12:00.000Z');
  const events = [
    { kind: 'page', t: t0 + 100, seq: 1, frame: 0, page: '/quote', step: 'Vehicles', top: true },
    { kind: 'fill', t: t0 + 1000, frame: 0, on: true, what: 'fill' },
    { kind: 'fill', t: t0 + 1500, frame: 0, on: false, what: 'fill' },
    { kind: 'fill', t: t0 + 2000, frame: 0, on: true, what: 'pick' },
    { kind: 'fill', t: t0 + 2200, frame: 0, on: false, what: 'pick' },
    { kind: 'fill', t: t0 + 3000, frame: 0, on: true, what: 'ai' },
    { kind: 'fill', t: t0 + 3400, frame: 0, on: false, what: 'ai' },
    { kind: 'fill', t: t0 + 4000, frame: 0, on: true },
    { kind: 'fill', t: t0 + 4100, frame: 0, on: false },
  ];
  const report = recordingReport({ manifest: { ...manifestFor(), ended: '2026-10-23T14:12:05.000Z' }, events });
  // The pick's and the AI answer's ends say they ended, not that the answer went in: a pick that found
  // no field, or an AI answer whose page had changed, ends the same way (#412 review).
  assert.match(report, /0:01\.0 .*a fill started\n.*the fill ended \(it ran 0\.5 s\)\n.*the panel began putting in the agent's pick from a row\n.*the pick ended \(it ran 0\.2 s\)\n.*the panel began putting in an AI answer\n.*the AI answer ended \(it ran 0\.4 s\)\n.*a fill started\n.*the fill ended \(it ran 0\.1 s\)/);
  assert.doesNotMatch(report, /was in/);
});

test('the questions a page drew, a request\'s path and what the fill answered are redacted as a field is', () => {
  const redact = (s) => s.replace(/Sam Smith/g, '[client]');
  const [burst, request, answer, press] = stampEvents([
    { kind: 'burst', t: 1, end: 2, records: 3, drawn: [{ key: 'ref:Lic', kind: 'text', label: 'Sam Smith\'s license' }], drawnCount: 1 },
    { kind: 'request', t: 1, end: 5, ms: 4, path: '/drivers/Sam Smith/save', via: 'xhr' },
    { kind: 'kit', t: 3, what: 'answer', field: { key: 'ref:Lic', label: 'Sam Smith\'s license' }, stepKind: 'text', ok: true, start: 2, applyMs: 1 },
    { kind: 'kit', t: 4, what: 'press', button: { text: 'Save Sam Smith' }, how: 'page' },
  ], { redact });
  assert.deepEqual([burst.drawn[0].label, burst.drawn[0].key, request.path, answer.field.label, press.button.text],
    ['[client]\'s license', 'ref:Lic', '/drivers/[client]/save', '[client]\'s license', 'Save [client]']);
  // A key that is no data-model name, built from a control's name or id, is redacted too (review of
  // PR #257); a data-model name is kept as it is, as above.
  const [change, drew] = stampEvents([
    { kind: 'change', t: 5, field: { key: 'name:Sam Smith-dob', label: 'Date of birth', rect: null }, value: '' },
    { kind: 'burst', t: 6, end: 7, records: 1, drawn: [{ key: 'id:Sam Smith_license', kind: 'text', label: 'License' }], drawnCount: 1 },
  ], { redact });
  assert.deepEqual([change.field.key, drew.drawn[0].key], ['name:[client]-dob', 'id:[client]_license']);
});

// Review of PR #439: a wait held by several things said only the first, its slack counted another
// frame's change, and an answer could take the next answer's wait begun in the same ms.
test('a wait says all that held it, its slack is its own frame\'s, and an answer keeps its own wait', () => {
  const t0 = Date.parse('2026-10-23T14:12:00.000Z');
  const at = (ms) => t0 + ms;
  const events = [
    { kind: 'page', t: at(100), seq: 1, frame: 0, page: '/quote', step: 'Vehicles', top: true },
    { kind: 'kit', t: at(2000), seq: 2, frame: 0, what: 'wait', why: 'rated', quietMs: 250, maxMs: 1000, requests: true, start: at(1000), ms: 1000, ended: 'limit', settled: false, held: { busy: true, changing: false, requests: true } },
    { kind: 'request', t: at(1500), seq: 3, frame: 1, path: '/api/other', end: at(1900), ms: 400, via: 'xhr' },
    { kind: 'kit', t: at(3200), seq: 4, frame: 0, what: 'answer', field: { key: 'ref:A', label: 'First' }, stepKind: 'text', ok: true, start: at(3000), applyMs: 50, timing: { ms: 200, settleMs: 150, ajax: 0, revealed: 0, removed: 0, changed: 0 } },
    { kind: 'kit', t: at(3400), seq: 5, frame: 0, what: 'wait', why: 'answer', quietMs: 150, maxMs: 3000, requests: false, start: at(3200), ms: 200, ended: 'quiet' },
    { kind: 'kit', t: at(3400), seq: 6, frame: 0, what: 'answer', field: { key: 'ref:B', label: 'Second' }, stepKind: 'text', ok: true, start: at(3200), applyMs: 10, timing: { ms: 200, settleMs: 200, ajax: 0, revealed: 0, removed: 0, changed: 0 } },
  ];
  const report = recordingReport({ manifest: manifestFor(), events });
  assert.match(report, /at its limit of 1\.0 s, the page still busy and requests still finishing; the page did nothing during it/);
  assert.match(report, /\| for the premium \| 1 \| 1\.0 s \| 1\.0 s \| 0 \| 1 \| 0 \| 1\.0 s \|/);
  assert.match(report, /the extension answered "First" in 0\.1 s, then waited 0\.1 s for the page\n/, 'the wait said after it is not its own');
  assert.match(report, /the extension answered "Second" in 0\.0 s, then waited 0\.2 s for the page \(the page was quiet; the page did nothing during it\)\n/);
});

test('the report tells what the fill answered and waited for, what the page drew and when, and where each step\'s time went', () => {
  const t0 = Date.parse('2026-10-23T14:12:00.000Z');
  const at = (ms) => t0 + ms;
  const events = [
    { kind: 'page', t: at(100), seq: 1, frame: 0, page: '/quote', step: 'Vehicles', top: true },
    { kind: 'fill', t: at(1000), frame: 0, on: true },
    { kind: 'kit', t: at(1000), seq: 2, frame: 0, what: 'run', on: true, steps: 2 },
    { kind: 'kit', t: at(1700), seq: 3, frame: 0, what: 'answer', field: { key: 'ref:Year', label: 'Vehicle year' }, stepKind: 'choice', ok: true, start: at(1100), applyMs: 400,
      timing: { ms: 600, settleMs: 200, ajax: 1, revealed: 2, removed: 0, changed: 0 } },
    { kind: 'kit', t: at(1700), seq: 4, frame: 0, what: 'wait', why: 'answer', quietMs: 150, maxMs: 3000, requests: false, start: at(1500), ms: 200, ended: 'quiet' },
    { kind: 'request', t: at(1550), seq: 5, frame: 0, path: '/api/vin', end: at(1650), ms: 100, via: 'xhr' },
    { kind: 'burst', t: at(1600), seq: 6, frame: 0, end: at(1640), records: 9, drawn: [{ key: 'ref:Make', kind: 'select', label: 'Make' }, { key: 'ref:Model', kind: 'select', label: 'Model' }], drawnCount: 3 },
    { kind: 'kit', t: at(4000), seq: 7, frame: 0, what: 'wait', why: 'continue', quietMs: 500, maxMs: 6000, requests: false, start: at(2000), ms: 2000, ended: 'quiet' },
    { kind: 'kit', t: at(4100), seq: 8, frame: 0, what: 'press', button: { text: 'Continue' }, how: 'page' },
    { kind: 'kit', t: at(10200), seq: 9, frame: 0, what: 'wait', why: 'rated', quietMs: 250, maxMs: 6000, requests: true, start: at(4200), ms: 6000, ended: 'limit', settled: false, held: { busy: true, changing: false, requests: false } },
    { kind: 'burst', t: at(4300), seq: 10, frame: 0, end: at(4310), records: 1 },
    { kind: 'kit', t: at(10300), seq: 11, frame: 0, what: 'run', on: false, filled: 1, halted: false },
    { kind: 'fill', t: at(10300), frame: 0, on: false },
    { kind: 'step', t: at(12000), seq: 12, frame: 0, step: 'Drivers', from: 'Vehicles' },
    { kind: 'click', t: at(13000), seq: 13, frame: 0, trusted: true, button: { text: 'Next', rect: null } },
  ];
  const files = recordingFiles({ ...manifestFor(), ended: '2026-10-23T14:12:14.000Z' }, events);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recording-'));
  for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), t);
  const report = recordingReport(readRecording(dir));
  fs.rmSync(dir, { recursive: true, force: true });

  // REC-12 (audit 2026-11-07): an answer's wait says how it ended and its slack, and the waits are
  // added up by kind, which a review did by hand from events.jsonl.
  assert.match(report, /0:01\.1 \(\+0\.1 s\) the extension answered "Vehicle year" in 0\.4 s, then waited 0\.2 s for the page \(the page was quiet; 0\.1 s after the page's last change\), 1 request, it drew 2\n/, 'by when it began, its own wait folded in');
  assert.match(report, /## Waits by kind\n\n\| Wait \| n \| Median \| Longest \| Quiet \| At its limit \| Stopped \| Median slack \|\n\| --- [^\n]*\n\| after an answer \| 1 \| 0\.2 s \| 0\.2 s \| 1 \| 0 \| 0 \| 0\.1 s \|\n\| before pressing Continue \| 1 \| 2\.0 s \| 2\.0 s \| 1 \| 0 \| 0 \| 2\.0 s \|\n\| for the premium \| 1 \| 6\.0 s \| 6\.0 s \| 0 \| 1 \| 0 \| 5\.9 s \|\n/);
  assert.ok(!/waited 0\.2 s after an answer/.test(report), 'an answer\'s wait is on its answer\'s line');
  assert.match(report, /the page drew 3 questions \("Make", "Model", …\), 0\.5 s after the last action/);
  assert.equal(report.match(/the page (drew|took away)/g).length, 1, 'a burst that drew no question is no line');
  assert.match(report, /0:02\.0 \(\+0\.4 s\) the extension waited 2\.0 s before pressing Continue \(quiet 500 ms\): the page was quiet; the page did nothing during it\n/, 'nothing changed during it: all slack');
  assert.match(report, /the extension pressed the "Continue" button/);
  assert.match(report, /the extension waited 6\.0 s for the premium \(quiet 250 ms and its requests\): at its limit of 6\.0 s, the page still busy; 5\.9 s after the page's last change/);
  assert.match(report, /## Where the time went/);
  assert.match(report, /\| 1 \| \/quote · Vehicles \| 11\.9 s \| 9\.3 s \| 1 \| 8\.2 s \| 7\.9 s \| 1 \(0\.1 s\) \| 2\.6 s \|/);
  assert.match(report, /\| 2 \| \/quote · Drivers \| 2\.0 s \| 0\.0 s \| 0 \| 0\.0 s \| 0\.0 s \| 0 \(0\.0 s\) \| 2\.0 s \|/);
  assert.match(report, /\| \| All \| 13\.9 s \| 9\.3 s \| 1 \| 8\.2 s \| 7\.9 s \| 1 \(0\.1 s\) \| 4\.6 s \|/);
  // A recording without the extension's account has no such table.
  const older = recordingReport({ manifest: manifestFor(), events: events.filter((e) => e.kind !== 'kit') });
  assert.ok(!/Where the time went/.test(older));
});

// Review of PR #257: a wait begun on one step and ended on the next counted whole on the next, which
// could then show more waiting than time on screen.
test('a wait that crosses into the next step counts on each step by the part of it there', () => {
  const t0 = Date.parse('2026-10-23T14:12:00.000Z');
  const events = [
    { kind: 'page', t: t0, seq: 1, frame: 0, page: '/quote', step: 'Vehicles', top: true },
    { kind: 'fill', t: t0 + 100, frame: 0, on: true },
    { kind: 'kit', t: t0 + 200, seq: 2, frame: 0, what: 'answer', field: { key: 'ref:Year', label: 'Year' }, ok: true, start: t0 + 150, applyMs: 50 },
    { kind: 'step', t: t0 + 2000, seq: 3, frame: 0, step: 'Drivers', from: 'Vehicles' },
    { kind: 'kit', t: t0 + 2500, seq: 4, frame: 0, what: 'wait', why: 'continue', quietMs: 500, maxMs: 6000, start: t0 + 1000, ms: 1500, ended: 'quiet' },
    { kind: 'fill', t: t0 + 2600, frame: 0, on: false },
  ];
  const report = recordingReport({ manifest: { ...manifestFor(), ended: '2026-10-23T14:12:03.000Z' }, events });
  // Nothing of the page during the wait: all of it slack, 1.0 s on Vehicles and 0.5 s on Drivers.
  assert.match(report, /\| 1 \| \/quote · Vehicles \| 2\.0 s \| 1\.9 s \| 1 \| 1\.0 s \| 1\.0 s \| 0 \(0\.0 s\) \| 0\.1 s \|/);
  assert.match(report, /\| 2 \| \/quote · Drivers \| 1\.0 s \| 0\.6 s \| 0 \| 0\.5 s \| 0\.5 s \| 0 \(0\.0 s\) \| 0\.4 s \|/);
  assert.match(report, /\| \| All \| 3\.0 s \| 2\.5 s \| 1 \| 1\.5 s \| 1\.5 s \| 0 \(0\.0 s\) \| 0\.5 s \|/);
  // Told on the step it began on, after the answer before it, never before the step's start.
  const vehicles = report.split('## 1. ')[1].split('## 2. ')[0];
  assert.match(vehicles, /answered "Year"[^\n]*\n- 0:01\.0 \(\+0\.8 s\) the extension waited 1\.5 s /);
  assert.doesNotMatch(report.split('## 2. ')[1], /waited 1\.5 s/);
  assert.doesNotMatch(report, /\+-/);
  // The same wait in another frame at the same time (the fill runs in every frame): counted once.
  const framed = recordingReport({ manifest: { ...manifestFor(), ended: '2026-10-23T14:12:03.000Z' },
    events: [...events, { ...events[4], seq: 1, frame: 2, start: t0 + 1200, ms: 1000 }] });
  assert.match(framed, /\| \| All \| 3\.0 s \| 2\.5 s \| 1 \| 1\.5 s \| 1\.5 s \| 0 \(0\.0 s\) \| 0\.5 s \|/);
});

// Review of PR #166: the store ZIP ships lib/, and MIT asks that a copy keep its notice.
test('the vendored fflate keeps its MIT copyright and permission notice', () => {
  const vendored = fs.readFileSync(new URL('../lib/fflate.mjs', import.meta.url), 'utf8');
  const license = fs.readFileSync(new URL('../node_modules/fflate/LICENSE', import.meta.url), 'utf8');
  const head = vendored.slice(0, 2000);
  for (const line of [license.match(/^Copyright.*$/m)[0], 'Permission is hereby granted, free of charge']) assert.ok(head.includes(line), line);
});

// Progressive's recordings of 2026-11-04: its hidden "Current Page Errored" box (no size, at the top of
// the page) is ticked and unticked by every Continue; each was marked ↑, above the answer before it.
test('a box with no size is never marked above an answer, and the order goes on from the answer before it', () => {
  const t0 = Date.parse('2026-11-04T13:21:00.000Z');
  const field = (key, label, docY, w = 100, h = 20) => ({ key, q: null, kind: 'text', label, rect: { x: 0, y: 0, w, h, docY } });
  const events = [
    { kind: 'page', t: t0 + 100, seq: 1, frame: 0, page: 'MoreAboutBusiness', step: null, top: true },
    { kind: 'input', t: t0 + 1000, seq: 2, frame: 0, trusted: false, gestureMs: null, len: 3, field: field('ref:A', 'Upper question', 500) },
    { kind: 'change', t: t0 + 1100, seq: 3, frame: 0, trusted: true, gestureMs: null, field: { ...field('ref:Errored', 'Current Page Errored', 0, 0, 0), kind: 'checkbox' }, value: 'checked' },
    { kind: 'input', t: t0 + 1200, seq: 4, frame: 0, trusted: false, gestureMs: null, len: 3, field: field('ref:B', 'Lower question', 600) },
    { kind: 'input', t: t0 + 1300, seq: 5, frame: 0, trusted: false, gestureMs: null, len: 3, field: field('ref:C', 'Middle question', 550) },
  ];
  const files = recordingFiles({ ...manifestFor(), ended: '2026-11-04T13:21:05.000Z' }, events);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recording-'));
  for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), t);
  const report = recordingReport(readRecording(dir));
  fs.rmSync(dir, { recursive: true, force: true });
  assert.match(report, /\) set "checked" for "Current Page Errored"/);
  assert.doesNotMatch(report, /↑ set "checked" for "Current Page Errored"/);
  assert.doesNotMatch(report, /↑ set "Lower question"/);
  assert.match(report, /↑ set "Middle question"/, 'above the lower one, the answer before it');
});

// REC-20 (audit 2026-11-07): the report showed a failed request as one that finished.
test('a page request its server answered with an error is in the step\'s timeline, its table row and up front', () => {
  const t0 = Date.parse('2026-10-23T14:12:00.000Z');
  const events = [
    { kind: 'page', t: t0, seq: 1, frame: 0, page: '/quote', step: 'Vehicles', top: true },
    { kind: 'fill', t: t0 + 100, frame: 0, on: true },
    { kind: 'kit', t: t0 + 200, seq: 2, frame: 0, what: 'answer', field: { key: 'ref:Year', label: 'Year' }, ok: true, start: t0 + 150, applyMs: 50 },
    { kind: 'request', t: t0 + 300, seq: 3, frame: 0, path: '/api/rate', end: t0 + 1500, ms: 1200, via: 'fetch', status: 503 },
    { kind: 'request', t: t0 + 400, seq: 4, frame: 0, path: '/api/save', end: t0 + 500, ms: 100, via: 'xhr', status: 200 },
    { kind: 'request', t: t0 + 600, seq: 5, frame: 0, path: '/api/old', end: t0 + 700, ms: 100, via: 'xhr' },
    { kind: 'fill', t: t0 + 2000, frame: 0, on: false },
  ];
  const report = recordingReport({ manifest: { ...manifestFor(), ended: '2026-10-23T14:12:03.000Z' }, events });
  assert.match(report, /the page's request to `\/api\/rate` failed: HTTP 503 after 1\.2 s/);
  assert.equal(report.match(/failed: HTTP/g).length, 1, 'a 200 or a request with no status is no line');
  // Review of PR #379: a decoded path holding a line break and Markdown stays code on its one line.
  const odd = recordingReport({ manifest: manifestFor(), events: events.map((e) => (e.status === 503 ? { ...e, path: '/api/\n\n# Extra `x`' } : e)) });
  assert.match(odd, /the page's request to `\/api\/ # Extra 'x'` failed: HTTP 503/);
  assert.doesNotMatch(odd, /^# Extra/m);
  assert.match(report, /\| 3 \(1\.4 s\), 1 failed \|/);
  assert.match(report, /The page's server answered 1 request with an error \(HTTP 503 ×1\)/);
  assert.ok(!/with an error/.test(recordingReport({ manifest: manifestFor(), events: events.filter((e) => e.status !== 503) })));
});

// REC-13 (audit 2026-11-07): "Left by" named the agent's earlier click (Add vehicle) when the fill
// pressed Continue, and a step only the fill left showed none.
test('a step is left by the last button pressed on it, the agent\'s or the extension\'s', () => {
  const t0 = Date.parse('2026-10-23T14:12:00.000Z');
  const events = [
    { kind: 'page', t: t0, seq: 1, frame: 0, page: '/quote', step: 'Vehicles', top: true },
    { kind: 'click', t: t0 + 1000, seq: 2, frame: 0, trusted: true, button: { text: 'Add vehicle', rect: null } },
    { kind: 'click', t: t0 + 1900, seq: 3, frame: 0, trusted: false, button: { text: 'Continue', rect: null } },
    { kind: 'kit', t: t0 + 2000, seq: 4, frame: 0, what: 'press', button: { text: 'Continue' }, how: 'page' },
    { kind: 'step', t: t0 + 3000, seq: 5, frame: 0, step: 'Drivers', from: 'Vehicles' },
    { kind: 'kit', t: t0 + 4000, seq: 6, frame: 0, what: 'press', button: { text: 'Continue' }, how: 'kit' },
    { kind: 'step', t: t0 + 5000, seq: 7, frame: 0, step: 'Coverages', from: 'Drivers' },
    { kind: 'kit', t: t0 + 5500, seq: 8, frame: 0, what: 'press', button: { text: 'Recalculate' }, how: 'kit' },
    { kind: 'click', t: t0 + 6000, seq: 9, frame: 0, trusted: true, button: { text: 'Next', rect: null } },
    { kind: 'step', t: t0 + 7000, seq: 10, frame: 0, step: 'Summary', from: 'Coverages' },
  ];
  const report = recordingReport({ manifest: { ...manifestFor(), ended: '2026-10-23T14:12:08.000Z' }, events });
  assert.match(report, /\| 1 \| \/quote · Vehicles \|[^\n]*\| "Continue" \(extension\) \|/);
  assert.match(report, /\| 2 \| \/quote · Drivers \|[^\n]*\| "Continue" \(extension\) \|/, 'a step only the fill left');
  assert.match(report, /\| 3 \| \/quote · Coverages \|[^\n]*\| "Next" \(you\) \|/);
  assert.match(report, /\| 4 \| \/quote · Summary \|[^\n]*\| — \|/);
});

// REC-14 (audit 2026-11-07): an AI apply read as "a fill started", its answers as the page's. The
// span says what went in (`what`, FLOW-15); the kit's answers say whose they were (`source`).
test('an AI apply and the agent\'s own pick from a row are told apart from a fill, their answers too', () => {
  const t0 = Date.parse('2026-10-23T14:12:00.000Z');
  const events = [
    { kind: 'page', t: t0, seq: 1, frame: 0, page: '/quote', step: 'Vehicles', top: true },
    { kind: 'fill', t: t0 + 100, frame: 0, on: true, what: 'ai' },
    { kind: 'kit', t: t0 + 300, seq: 2, frame: 0, what: 'answer', field: { key: 'ref:Use', label: 'Vehicle use' }, ok: true, start: t0 + 200, applyMs: 50, source: 'ai', timing: { ms: 160, settleMs: 110 } },
    { kind: 'kit', t: t0 + 350, seq: 5, frame: 0, what: 'answer', field: { key: 'ref:Garage', label: 'Garaging' }, ok: false, start: t0 + 320, applyMs: 20, source: 'ai' },
    { kind: 'fill', t: t0 + 400, frame: 0, on: false, what: 'ai' },
    { kind: 'fill', t: t0 + 500, frame: 0, on: true, what: 'pick' },
    { kind: 'kit', t: t0 + 700, seq: 3, frame: 0, what: 'answer', field: { key: 'ref:Radius', label: 'Radius' }, ok: true, start: t0 + 600, applyMs: 50, source: 'agent' },
    { kind: 'fill', t: t0 + 800, frame: 0, on: false, what: 'pick' },
    { kind: 'fill', t: t0 + 900, frame: 0, on: true, what: 'fill' },
    { kind: 'kit', t: t0 + 1100, seq: 4, frame: 0, what: 'answer', field: { key: 'ref:Year', label: 'Year' }, ok: true, start: t0 + 1000, applyMs: 50 },
    { kind: 'fill', t: t0 + 1200, frame: 0, on: false, what: 'fill' },
  ];
  const report = recordingReport({ manifest: { ...manifestFor(), ended: '2026-10-23T14:12:02.000Z' }, events });
  assert.match(report, /the panel began putting in an AI answer\n.*the AI's answer went into "Vehicle use" in 0\.1 s, then waited 0\.1 s for the page\n.*the panel tried to put the AI's answer into "Garaging" in 0\.0 s \(not kept\)\n.*the AI answer ended/);
  assert.match(report, /the panel began putting in the agent's pick from a row\n.*your pick from the panel went into "Radius" in 0\.1 s\n.*the pick ended/);
  assert.match(report, /a fill started\n.*the extension answered "Year" in 0\.1 s\n.*the fill ended/);
});

// REC-02 (audit 2026-11-07): a wait held by GEICO's `active-index`, a radio's `checked` or a busy page
// read as "the page did nothing during it", a safe speed-up to the review, from the trace's observer.
test('a wait\'s slack counts what the wait saw itself, and says when the trace saw less', () => {
  const t0 = Date.parse('2026-10-23T14:12:00.000Z');
  const wait = { kind: 'kit', t: t0 + 3000, seq: 2, frame: 0, what: 'wait', why: 'continue', quietMs: 500, maxMs: 6000, requests: false, start: t0 + 1000, ms: 2000, ended: 'quiet' };
  const page = { kind: 'page', t: t0, seq: 1, frame: 0, page: '/quote', step: 'Vehicles', top: true };
  const report = (more) => recordingReport({ manifest: { ...manifestFor(), ended: '2026-10-23T14:12:04.000Z' }, events: [page, { ...wait, ...more }] });
  // The page changed an attribute until 2.4 s: 0.6 s of slack, not 2.0 s.
  const seen = report({ lastChange: t0 + 2400, lastHeld: t0 + 1000 });
  assert.match(seen, /the extension waited 2\.0 s before pressing Continue \(quiet 500 ms\): the page was quiet; 0\.6 s after the page's last change \(the wait saw the page change or busy 1\.4 s after the trace's last change: not slack\)/);
  // Busy until 2.2 s, no change seen.
  assert.match(report({ lastChange: t0 + 1000, lastHeld: t0 + 2200 }), /; 0\.8 s after the page's last change \(the wait saw/);
  // Nothing seen by either: all slack, as before; and a recording from before REC-02: the trace's alone.
  assert.match(report({ lastChange: t0 + 1000, lastHeld: t0 + 1000 }), /the page did nothing during it\n/);
  assert.match(report({}), /the page did nothing during it\n/);
});

// Review of PR #481: a request is said once it ends, so one still running as a wait ended read as slack.
test('a wait that ended while a page request in its frame was still running has no slack', () => {
  const t0 = Date.parse('2026-10-23T14:12:00.000Z');
  const page = { kind: 'page', t: t0, seq: 1, frame: 0, page: '/quote', step: 'Vehicles', top: true };
  const wait = { kind: 'kit', t: t0 + 3000, seq: 2, frame: 0, what: 'wait', why: 'continue', quietMs: 500, maxMs: 6000, requests: false, start: t0 + 1000, ms: 2000, ended: 'quiet' };
  const request = (frame) => ({ kind: 'request', t: t0 + 1500, seq: 3, frame, path: '/api/rate', end: t0 + 3500, ms: 2000, via: 'fetch', status: 200 });
  const report = (more) => recordingReport({ manifest: { ...manifestFor(), ended: '2026-10-23T14:12:04.000Z' }, events: [page, { ...wait }, ...more] });
  assert.match(report([request(0)]), /the extension waited 2\.0 s before pressing Continue \(quiet 500 ms\): the page was quiet; a page request was still running as it ended: no slack\n/);
  assert.match(report([request(1)]), /the page did nothing during it\n/, 'another frame\'s request didn\'t hold it');
  assert.match(report([]), /the page did nothing during it\n/);
});

// REC-03 (audit 2026-11-07): a page's load time was invisible, charged to the step before it.
test('a page loaded with the trace in it says how long it took, in the Flow and its own lines', () => {
  const t0 = Date.parse('2026-10-23T14:12:00.000Z');
  const events = [
    { kind: 'page', t: t0, seq: 1, frame: 0, page: '/quote', step: 'Vehicles', top: true },
    { kind: 'click', t: t0 + 5000, seq: 2, frame: 0, button: { text: 'Continue' }, trusted: true },
    { kind: 'page', t: t0 + 5200, seq: 1, frame: 0, page: '/drivers', step: 'Drivers', top: true, injectedAt: t0 + 8000 },
    { kind: 'load', t: t0 + 5200, seq: 2, frame: 0, how: 'navigate', response: t0 + 6100, ready: t0 + 7000, loaded: t0 + 7800 },
    { kind: 'load', t: t0 + 5300, seq: 1, frame: 1, how: 'navigate', response: null, ready: null, loaded: t0 + 9000 },
  ];
  const report = recordingReport({ manifest: { ...manifestFor(), ended: '2026-10-23T14:12:20.000Z' }, events });
  assert.match(report, /\| 2 \| \/drivers · Drivers \| 0:05\.2 \(loaded in 2\.6 s\) \|/);
  assert.match(report, /the page loaded \(a new page\): its server answered in 0\.9 s, ready at 1\.8 s, loaded at 2\.6 s/);
  assert.equal(report.match(/the page loaded/g).length, 1, 'a frame\'s load is not the page\'s');
  assert.match(report, /\| 1 \| \/quote · Vehicles \| 0:00\.0 \|/);
  // Review of PR #397: a reload, the same page and step, is a step of its own with its load.
  const reload = recordingReport({ manifest: { ...manifestFor(), ended: '2026-10-23T14:12:20.000Z' }, events: [...events,
    { kind: 'page', t: t0 + 12_000, seq: 1, frame: 0, page: '/drivers', step: 'Drivers', top: true, injectedAt: t0 + 13_500 },
    { kind: 'load', t: t0 + 12_000, seq: 2, frame: 0, how: 'reload', response: t0 + 12_400, ready: t0 + 12_900, loaded: t0 + 13_100 }] });
  assert.match(reload, /\| 3 \| \/drivers · Drivers \| 0:12\.0 \(loaded in 1\.1 s\) \|/);
  assert.match(reload, /the page loaded \(reloaded\): its server answered in 0\.4 s, ready at 0\.9 s, loaded at 1\.1 s/);
  // The same page seen again by a trace put in again in that document (no injectedAt): no new step.
  const again = recordingReport({ manifest: { ...manifestFor(), ended: '2026-10-23T14:12:20.000Z' }, events: [...events,
    { kind: 'page', t: t0 + 12_000, seq: 1, frame: 0, page: '/drivers', step: 'Drivers', top: true }] });
  assert.doesNotMatch(again, /^\| 3 \|/m);
});

// REC-04 (audit 2026-11-07): a recording whose panel followed another tab looked complete.
test('the report says when the panel followed another tab, and for how long, and when the recorded tab was closed', () => {
  const t0 = Date.parse('2026-10-23T14:12:00.000Z');
  const events = [
    { kind: 'page', t: t0, seq: 1, frame: 0, page: 'Home', top: true },
    { kind: 'panel', t: t0 + 1000, frame: 0, away: true, followed: 9, recorded: 4 },
    { kind: 'panel', t: t0 + 4000, frame: 0, away: false, followed: 4, recorded: 4 },
    { kind: 'panel', t: t0 + 5000, frame: 0, closed: true, recorded: 4 },
  ];
  const report = recordingReport({ manifest: { ...manifestFor(), ended: '2026-10-23T14:12:05.000Z' }, events });
  assert.match(report, /The panel followed another tab for 3\.0 s: its pages are not traced in this recording, which follows only the tab it began on; a fill there still shows in \*\*Outcome of each fill\*\*, under its carrier and view/);
  assert.match(report, /THE PANEL MOVED TO ANOTHER TAB/);
  assert.match(report, /the panel is back on the recorded tab/);
  assert.match(report, /THE RECORDED TAB WAS CLOSED/);
  assert.match(report, /The recorded tab was closed, which ended the recording\./);
  assert.ok(!/followed another tab/.test(recordingReport({ manifest: manifestFor(), events: events.slice(0, 1) })));
});

// REC-12 (audit 2026-11-07), parts 3 and 4: a review added the numbers up by hand, and compared a
// recording before a change with one after by reading the two reports.
test('the summary holds the report\'s numbers as data: steps, waits by kind, answers and presses', () => {
  const t0 = Date.parse('2026-10-23T14:12:00.000Z');
  const at = (ms) => t0 + ms;
  const events = [
    { kind: 'page', t: at(0), seq: 1, frame: 0, page: '/quote', step: 'Vehicles', top: true },
    { kind: 'fill', t: at(1000), frame: 0, on: true },
    { kind: 'kit', t: at(1700), seq: 2, frame: 0, what: 'answer', field: { key: 'ref:Year', label: 'Vehicle year' }, ok: true, start: at(1100), applyMs: 400 },
    { kind: 'kit', t: at(1900), seq: 3, frame: 0, what: 'answer', field: { key: 'ref:Zip', label: 'ZIP' }, ok: false, code: 'answer.not-kept', start: at(1750), applyMs: 50 },
    { kind: 'kit', t: at(4000), seq: 4, frame: 0, what: 'wait', why: 'continue', quietMs: 500, maxMs: 6000, requests: false, start: at(2000), ms: 2000, ended: 'quiet' },
    { kind: 'kit', t: at(4100), seq: 5, frame: 0, what: 'press', button: { text: 'Continue' }, how: 'page' },
    { kind: 'fill', t: at(4200), frame: 0, on: false },
    { kind: 'step', t: at(5000), seq: 6, frame: 0, step: 'Drivers', from: 'Vehicles' },
  ];
  const s = recordingSummary({ manifest: { ...manifestFor(), ended: '2026-10-23T14:12:06.000Z' }, events });
  assert.deepEqual([s.summary, s.id, s.carrier, s.events], [1, 'geico-fl-van-20261023-1412-ab12', 'geico', 8]);
  assert.deepEqual(s.steps.map((x) => [x.n, x.page, x.step, x.arrivedMs, x.onScreenMs, x.fillingMs, x.answers, x.waitingMs, x.slackMs, x.leftBy]),
    [[1, '/quote', 'Vehicles', 0, 5000, 3200, 2, 2000, 2000, { button: 'Continue', by: 'extension' }], [2, '/quote', 'Drivers', 5000, 1000, 0, 0, 0, 0, null]]);
  assert.deepEqual([s.all.onScreenMs, s.all.answers], [6000, 2]);
  assert.deepEqual(s.waits, [{ why: 'continue', n: 1, medianMs: 2000, maxMs: 2000, quiet: 1, limit: 0, stopped: 0, medianSlackMs: 2000 }]);
  assert.deepEqual(s.answers, [{ key: 'ref:Year', label: 'Vehicle year', ok: true, step: 1, atMs: 1100 }, { key: 'ref:Zip', label: 'ZIP', ok: false, code: 'answer.not-kept', step: 1, atMs: 1750 }]);
  assert.deepEqual(s.presses, [{ button: 'Continue', step: 1, atMs: 4100 }]);
});

test('--compare flags what A answered and kept that B didn\'t, and sets the buttons, waits and times side by side', () => {
  const t0 = Date.parse('2026-10-23T14:12:00.000Z');
  const answer = (t, key, label, ok = true, more = {}) => ({ kind: 'kit', t: t0 + t + 100, frame: 0, what: 'answer', field: { key, label }, ok, start: t0 + t, applyMs: 50, ...more });
  const wait = (t, ms) => ({ kind: 'kit', t: t0 + t + ms, frame: 0, what: 'wait', why: 'continue', quietMs: 500, maxMs: 6000, start: t0 + t, ms, ended: 'quiet' });
  const press = (t, text) => ({ kind: 'kit', t: t0 + t, frame: 0, what: 'press', button: { text } });
  const page = { kind: 'page', t: t0, seq: 1, frame: 0, page: '/quote', step: 'Vehicles', top: true };
  const a = recordingSummary({ manifest: manifestFor('a-1'), events: [page, answer(100, 'ref:Year', 'Year'), answer(200, 'ref:Zip', 'ZIP'), answer(300, 'ref:Use', 'Use'), answer(350, 'ref:Old', 'Old', false), wait(400, 2000), press(2500, 'Continue')] });
  const b = recordingSummary({ manifest: manifestFor('b-1'), events: [page, answer(100, 'ref:Year', 'Year'), answer(200, 'ref:Zip', 'ZIP', false, { code: 'page.unsettled' }), answer(250, 'ref:New', 'New'), answer(350, 'ref:Old', 'Old'), wait(400, 800), press(1300, 'Continue')] });
  const report = compareReport(a, b);
  assert.match(report, /^# Recordings compared: A a-1 · B b-1\n/);
  assert.match(report, /- \*\*NOT ANSWERED IN B\*\*: "Use" \(step 1 in A\)\n- \*\*NOT KEPT IN B\*\*: "ZIP" \(`page\.unsettled`\), kept in A\n- answered in B only: "New" \(step 1 in B\)\n- kept in B, not in A: "Old"\n/);
  assert.match(report, /The same, in the same order: "Continue"\./);
  assert.match(report, /\| before pressing Continue \| 1 \| 2\.0 s \| 1 \| 0\.8 s \| −1\.2 s \|/);
  assert.match(report, /\| Answers \| 4 \| 4 \|/);
  // One key kept for two vehicles in A, for one in B (review of PR #481): flagged, not hidden.
  const two = recordingSummary({ manifest: manifestFor('a-2'), events: [page, answer(100, 'ref:Year', 'Year'), answer(500, 'ref:Year', 'Year')] });
  const one = recordingSummary({ manifest: manifestFor('b-2'), events: [page, answer(100, 'ref:Year', 'Year')] });
  assert.match(compareReport(two, one), /- \*\*KEPT FEWER TIMES IN B\*\*: "Year", 2 times in A, 1 in B/);
  // Kept twice in A, then a refill that failed: still kept twice, so B's one is flagged and B isn't
  // said to have kept what A didn't (review of PR #481).
  const twoThenFailed = recordingSummary({ manifest: manifestFor('a-3'), events: [page, answer(100, 'ref:Year', 'Year'), answer(500, 'ref:Year', 'Year'), answer(900, 'ref:Year', 'Year', false)] });
  const refilled = compareReport(twoThenFailed, one);
  assert.match(refilled, /- \*\*KEPT FEWER TIMES IN B\*\*: "Year", 2 times in A, 1 in B/);
  assert.doesNotMatch(refilled, /kept in B, not in A/);
  // The same answers both times: said so, nothing flagged.
  const same = compareReport(a, a);
  assert.match(same, /Every answer A's fill gave and the page kept, B's gave and the page kept too\./);
  assert.doesNotMatch(same, /NOT (ANSWERED|KEPT) IN B/);
});

// REC-01 (audit 2026-11-07): a recording told where the time went, never which field failed or was
// left and why, nor which fill run it was; the usage log's fill_run and fill_field are copied in.
test('the report says how each fill ended: what failed or was left and why, from the usage log copied in, or the kit\'s own end', () => {
  const t0 = Date.parse('2026-10-23T14:12:00.000Z');
  const usage = (t, event) => ({ kind: 'usage', t: t0 + t, frame: 0, event });
  const events = [
    { kind: 'page', t: t0, seq: 1, frame: 0, page: '/quote', step: 'Drivers', top: true },
    { kind: 'fill', t: t0 + 1000, frame: 0, on: true },
    { kind: 'kit', t: t0 + 1800, seq: 2, frame: 0, what: 'answer', field: { key: 'ref:Zip', label: 'ZIP' }, start: t0 + 1500, applyMs: 40, ok: false, code: 'answer.not-kept' },
    { kind: 'fill', t: t0 + 3000, frame: 0, on: false, run: 'run-1', how: 'follow-up', page: '/quote' },
    usage(3000, { type: 'fill_run', run: 'run-1', carrier: 'geico', view: 'tab-7', page: '/quote', step: 'Drivers', auto: true, filled: 4, failed: 1, leftRequired: 1, unknown: 0, noData: 2, advanced: null, blockerList: ['differs: ZIP'] }),
    usage(3000, { type: 'fill_field', run: 'run-1', result: 'failed', label: 'ZIP', reason: 'the page did not keep the answer; check it' }),
    usage(3000, { type: 'fill_field', run: 'run-1', result: 'leftRequired', label: 'Marital status' }),
    usage(3000, { type: 'fill_field', run: 'run-1', result: 'filled', label: 'Birth date' }),
    { kind: 'moment', t: t0 + 3200, frame: 0, why: 'fill ended: 1 failed', layout: 'layouts/0001.json', fields: 9 },
  ];
  const report = recordingReport({ manifest: { ...manifestFor(), ended: '2026-10-23T14:12:05.000Z' }, events });
  assert.match(report, /the extension answered "ZIP" in 0\.0 s \(not kept: the page didn't keep it\)/);
  assert.match(report, /the fill ended \(it ran 2\.0 s\): run `run-1`, a follow-up/);
  assert.match(report, /the page was saved as layouts\/0001\.json \(fill ended: 1 failed, 9 questions\)/);
  assert.match(report, /## Outcome of each fill\n\n- 0:03\.0 geico \/quote · Drivers \(view `tab-7`\), a follow-up \(run `run-1`\): 4 filled, 1 failed, 1 left for you, 0 unfamiliar, 2 without data; not continued, held by "differs: ZIP"\n  - failed: "ZIP": the page did not keep the answer; check it\n  - left for you: "Marital status"\n\n/);
  assert.doesNotMatch(report, /Birth date/, 'a filled field is not an outcome to look at');
  // A practice page logs no fill_run: the kit's own end, and its answers not taken.
  const practice = recordingReport({ manifest: manifestFor(), events: [...events.slice(0, 4),
    { kind: 'kit', t: t0 + 2900, seq: 3, frame: 0, what: 'run', on: false, filled: 4, halted: false, failed: 1, leftRequired: 1, blockers: 0, unknown: 0 }] });
  assert.match(practice, /- 0:02\.9 the extension's fill: 4 filled, 1 failed, 1 left for you, 0 holding Continue, 0 unfamiliar\n  - "ZIP": not kept: the page didn't keep it\n/);
  assert.match(practice, /No fill_run in this recording/);
});

// Audit 2026-11-07, AI-08: what Luna was asked and answered, in the timeline and its own section.
test('the report tells each Luna call in the timeline, and what it was asked, cited and answered', () => {
  const t0 = Date.parse('2026-10-23T14:12:00.000Z');
  const state = { fields: { f1: { label: 'Hazmat placards?', current: '', options: { o0: 'Yes', o1: 'No' } }, f2: { label: 'Years with prior carrier', current: '', options: { o0: '1', o1: '2+' } } },
    sources: { 'general.hazmat-blank': { basis: 'tni_rule', rule: 'A blank hazmat placard is No.' }, s1: { basis: 'intake', path: 'operations.hazPlacard', value: false } } };
  const events = [
    { kind: 'page', t: t0, seq: 1, frame: 0, page: '/quote', step: 'Operations', top: true },
    { kind: 'luna', t: t0 + 4000, frame: 0, page: '/quote', call: 'propose', ms: 3200, model: 'gpt-6-luna', tokensIn: 900, tokensOut: 40, request: state, error: null,
      answer: { decisions: { f1: { option: 'o1', sourceIds: ['s1', 'general.hazmat-blank'], explanation: 'The intake says no placards.', missingInformation: [], conflicts: [] },
        f2: { option: '__leave__', sourceIds: [], explanation: '', missingInformation: ['how long with the prior carrier'], conflicts: [] } } } },
    { kind: 'luna', t: t0 + 6000, frame: 0, page: '/quote', call: 'verify', ms: 1500, model: 'gpt-6-luna', tokensIn: 300, tokensOut: 10, error: null,
      request: { sources: state.sources, proposed: { f1: { label: 'Hazmat placards?', answer: 'No', sourceIds: ['s1'] } } }, answer: { decisions: { f1: { supported: true, gap: '' } } } },
    { kind: 'luna', t: t0 + 7000, frame: 0, page: '/quote', call: 'propose', ms: 45000, model: null, request: state, answer: null, error: 'Luna took too long. Nothing was applied.' },
  ];
  const report = recordingReport({ manifest: { ...manifestFor(), ended: '2026-10-23T14:12:10.000Z' }, events });
  assert.match(report, /Luna answered 2 questions: 1 picked, 1 left \(3\.2 s, 900 tokens in, 40 out\)/);
  assert.match(report, /Luna checked 1 answer: 1 supported \(1\.5 s, 300 tokens in, 10 out\)/);
  assert.match(report, /Luna's review failed after 45\.0 s: Luna took too long\. Nothing was applied\./);
  assert.match(report, /## Luna\n/);
  assert.match(report, /- "Hazmat placards\?": picked "No"\n {2}- cited: operations\.hazPlacard = false; general\.hazmat-blank: "A blank hazmat placard is No\."\n {2}- why: The intake says no placards\./);
  assert.match(report, /- "Years with prior carrier": left\n {2}- missing: how long with the prior carrier/);
  assert.match(report, /- "Hazmat placards\?": "No" on operations\.hazPlacard = false → supported/);
  assert.doesNotMatch(recordingReport({ manifest: manifestFor(), events: events.slice(0, 1) }), /## Luna/);
});

test('every wait in the fill engine says what it is for, the trace keeps the word, and the report has words for it', () => {
  const dir = path.join(import.meta.dirname, '..', 'src', 'kit');
  const files = [...fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => path.join(dir, f)),
    ...fs.readdirSync(path.join(dir, 'drivers')).filter((f) => f.endsWith('.js')).map((f) => path.join(dir, 'drivers', f))];
  const whys = new Set();
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    for (const call of source.matchAll(/await settle\(([^;]*?)\)\)? *[;{)]/g)) {
      const named = [...call[1].matchAll(/why: '([a-z-]+)'/g)].map((m) => m[1]);
      assert.ok(named.length, `${path.basename(file)}: a wait with no why: settle(${call[1]})`);
      for (const why of named) whys.add(why);
    }
  }
  const trace = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'content', 'trace.js'), 'utf8');
  const kept = new Set(JSON.parse(trace.match(/const WAITS_FOR = new Set\((\[[^\]]*\])\)/)[1].replaceAll("'", '"')));
  const report = recordingReport({ manifest: { id: 'r', carrier: 'geico', started: '2026-11-09T00:00:00.000Z', ended: '2026-11-09T00:01:00.000Z' },
    events: [...whys].map((why, i) => ({ kind: 'kit', t: 1000 + i * 10, seq: i, frame: 0, what: 'wait', why, quietMs: 250, maxMs: 1000, requests: false, start: 1000 + i * 10, ms: 5, ended: 'quiet' })) });
  for (const why of whys) {
    assert.ok(kept.has(why), `the trace drops the wait "${why}"`);
  }
  // A wait the report has no words for is said as one "for the page".
  assert.doesNotMatch(report, /waited [^\n]* for the page \(quiet/);
  assert.ok(whys.size >= 18);
});

test('waterfall uses action starts, frame and step boundaries, request order and wait slack', () => {
  const recording = { manifest: {}, events: [
    { kind: 'page', page: '/quote', step: 'Vehicles', t: 100 },
    { kind: 'request', frame: 2, t: 110, end: 200, path: '/child', status: 0 },
    { kind: 'request', t: 120, end: 350, ms: 230, path: '/save', status: 200 },
    { kind: 'request', t: 130, end: 150, ms: 20, path: '/rate', status: 504 },
    { kind: 'kit', what: 'wait', why: 'answer', start: 115, t: 450, ms: 335, ended: 'quiet' },
    { kind: 'kit', what: 'answer', start: 105, t: 451, field: { key: 'year' }, ok: true },
    { kind: 'click', t: 460 },
    { kind: 'request', t: 470, end: 480, path: '/next', status: 503 },
    { kind: 'step', t: 500, step: 'Drivers' },
    { kind: 'request', t: 510, end: 520, path: '/list' },
  ] };
  const groups = recordingSummary(recording).waterfall;
  assert.deepEqual(groups.map((g) => [g.frame, g.step, g.action?.kind, g.unknown]), [
    [2, 'Vehicles', undefined, 1], [0, 'Vehicles', 'answer', 0], [0, 'Vehicles', 'click', 0], [0, 'Drivers', undefined, 1],
  ]);
  const g = groups[1];
  assert.deepEqual(g.requests.map((r) => r.path), ['/save', '/rate']);
  assert.deepEqual([g.action.key, g.n, g.success, g.failed, g.timeouts, g.totalMs, g.maxMs, g.wait.slackMs], ['year', 2, 1, 1, 1, 250, 230, 100]);
  assert.match(recordingReport(recording), /Request waterfall[\s\S]*100 ms slack/);
});

test('retention uses latest completion and in-flight requests only in this frame and step', () => {
  const change = (t, by, step = 'A') => ({ kind: 'usage', t, event: { type: 'field_change', by, step, key: 'year', autofilled: 'vehicle.year', change: 'cleared' } });
  const recording = { manifest: {}, events: [
    change(1, 'agent'), { kind: 'page', page: '/quote', step: 'A', t: 5 },
    { kind: 'request', t: 10, end: 100, path: '/save' },
    { kind: 'request', t: 20, end: 50, path: '/early' },
    { kind: 'request', t: 30, end: 200, path: '/open' },
    { kind: 'request', frame: 1, t: 40, end: 109, path: '/child' },
    change(110, 'page'), change(111, 'agent'), change(112, 'page', 'B'),
    { kind: 'usage', t: 115, event: { type: 'fill_field', code: 'answer.changed', key: 'model' } },
    { kind: 'kit', what: 'answer', start: 60, t: 120, ok: false, code: 'answer.not-kept', field: { key: 'year' } },
    change(5000, 'page'), { kind: 'step', t: 5010, step: 'B' }, change(5020, 'page', 'B'),
  ] };
  const [save, early, open, child] = recordingSummary(recording).waterfall.flatMap((g) => g.requests);
  assert.deepEqual(save.retention.map((x) => [x.key, x.reason, x.afterMs]), [['year', 'cleared', 10], ['model', 'answer.changed', 15], ['year', 'answer.not-kept', 20]]);
  assert.deepEqual(open.retention.map((x) => x.afterMs), [null, null, null]);
  assert.deepEqual([early.retention, child.retention], [[], []]);
  assert.match(recordingReport(recording), /\/save.*year.*cleared.*10 ms/);
});

test('waterfall omits absent traffic and bounds large bursts without exposing request data', () => {
  const recording = { manifest: {}, events: [] };
  assert.deepEqual(recordingSummary(recording).waterfall, []);
  assert.doesNotMatch(recordingReport(recording), /Request waterfall/);
  recording.events = Array.from({ length: 500 }, (_, i) => ({ kind: 'request', t: i + 1, ms: 10,
    path: i === 499 ? '/fail?token=SECRET' : '/safe#SECRET', status: i === 499 ? 500 : 200, body: 'SECRET', cookie: 'SECRET' }));
  const report = recordingReport(recording);
  const summary = recordingSummary(recording);
  assert.doesNotMatch(report + JSON.stringify(summary), /SECRET|token=/);
  assert.equal(summary.waterfall[0].n, 500);
  assert.match(report, /500 requests.*\/fail/);
  assert.ok(report.split('/safe').length < 10);
});

test('waterfall bounds repeated failures and keeps page and request keys free of credentials and ids', () => {
  const recording = { manifest: {}, events: [
    { kind: 'page', t: 1, page: '/quote?token=SECRET' },
    ...Array.from({ length: 500 }, (_, i) => ({ kind: 'request', t: 2 + i, ms: 2, status: 408,
      path: 'https://SECRET@example.invalid/api/12345/lookup?cookie=SECRET', headers: 'SECRET' })),
  ] };
  const report = recordingReport(recording);
  const summary = recordingSummary(recording);
  assert.equal(summary.waterfall[0].timeouts, 500);
  assert.equal(summary.waterfall[0].requests[0].path, '/api/:id/lookup');
  assert.doesNotMatch(report + JSON.stringify(summary), /SECRET|12345/);
  assert.equal(report.match(/failed: HTTP/g).length, 10);
});

test('waterfall masks JWT-shaped segments on any route in both report formats', () => {
  const token = 'eyJhbGciOiJub25lIn0.eyJ0ZXN0Ijp0cnVlfQ.fake_signature';
  const events = stampEvents([
    { kind: 'request', t: 5, path: `/reset/${token}/confirm`, status: 200, ms: 5 },
    { kind: 'request', t: 15, path: `/other/${token}`, status: 401, ms: 5 },
    { kind: 'request', t: 25, path: '/api/v1.2.3', status: 200, ms: 5 },
  ], {});
  const recording = { manifest: {}, events };
  const summary = recordingSummary(recording);
  assert.ok(!recordingReport(recording).includes(token));
  assert.ok(!JSON.stringify(summary).includes(token));
  assert.deepEqual(summary.waterfall[0].requests.map((r) => r.path), ['/reset/:token/confirm', '/other/:token', '/api/v1.2.3']);
});

test('waterfall keeps the child page across top steps but resets action and request history', () => {
  const recording = { manifest: {}, events: [
    { kind: 'page', t: 1, page: '/quote', step: 'A' },
    { kind: 'page', t: 2, frame: 2, page: '/embed' },
    { kind: 'click', t: 3, frame: 2 },
    { kind: 'request', t: 4, frame: 2, end: 25 },
    { kind: 'step', t: 20, step: 'B' },
    { kind: 'kit', what: 'answer', frame: 2, start: 21, t: 26, code: 'answer.changed', field: { key: 'year' } },
    { kind: 'request', t: 30, frame: 2, end: 31 },
    { kind: 'page', t: 32, frame: 2, page: '/other' },
    { kind: 'request', t: 33, frame: 2, end: 34 },
  ] };
  const groups = recordingSummary(recording).waterfall;
  assert.deepEqual(groups.map((g) => [g.page, g.step, g.action?.kind]), [
    ['/embed', 'A', 'click'], ['/embed', 'B', 'answer'], ['/other', 'B', undefined],
  ]);
  assert.deepEqual(groups[0].requests[0].retention, []);
});

test('waterfall excludes kit losses spanning a step change or same-page reload', () => {
  for (const boundary of [{ kind: 'step', step: 'B' }, { kind: 'page', page: '/quote', step: 'A', injectedAt: 20 }]) {
    const recording = { manifest: {}, events: [
      { kind: 'page', page: '/quote', step: 'A', t: 1 },
      { ...boundary, t: 20 },
      { kind: 'request', t: 25, end: 30 },
      { kind: 'kit', what: 'answer', start: 5, t: 40, code: 'answer.not-kept', field: { key: 'year' } },
    ] };
    assert.deepEqual(recordingSummary(recording).waterfall[0].requests[0].retention, []);
  }
});

test('waterfall and wait slack use request duration when end is absent', () => {
  for (const [ms, slack] of [[100, 0], [50, 25]]) {
    const recording = { manifest: {}, events: [
      { kind: 'page', page: '/quote', t: 1 },
      { kind: 'request', t: 25, ms },
      { kind: 'kit', what: 'wait', why: 'continue', start: 30, ms: 70, t: 100, ended: 'quiet' },
    ] };
    const summary = recordingSummary(recording);
    assert.deepEqual([summary.waits[0].medianSlackMs, summary.waterfall[0].wait.slackMs], [slack, slack]);
    assert.equal(summary.waterfall[0].requests[0].endMs, 24 + ms);
  }
});

test('waterfall never infers a completion or retention link without request timing', () => {
  const recording = { manifest: {}, events: [
    { kind: 'request', t: 25, path: '/save' },
    { kind: 'usage', t: 40, event: { type: 'fill_field', code: 'answer.changed', key: 'year' } },
  ] };
  recording.events.push({ kind: 'kit', what: 'wait', start: 30, t: 100, ms: 70, ended: 'quiet' });
  const summary = recordingSummary(recording);
  assert.equal(summary.waits[0].medianSlackMs, null);
  const request = summary.waterfall[0].requests[0];
  assert.deepEqual([request.endMs, request.ms, request.retention], [null, null, []]);
  assert.match(recordingReport(recording), /\/save.*\? ms/);
});

test('waterfall recovers a missing request start only from a known end and duration', () => {
  const recording = { manifest: {}, events: [
    { kind: 'page', t: 1, page: '/quote' },
    { kind: 'request', path: '/unknown', ms: 50 },
    { kind: 'request', path: '/known', end: 75, ms: 50 },
    { kind: 'kit', what: 'wait', start: 30, t: 100, ms: 70, ended: 'quiet' },
  ] };
  const summary = recordingSummary(recording);
  assert.deepEqual(summary.waterfall.flatMap((g) => g.requests.map((r) => [r.path, r.atMs])), [['/known', 24]]);
  assert.equal(summary.waits[0].medianSlackMs, 25);
});

test('unknown wait slack stays unknown in step and overall totals, Markdown and comparison', () => {
  const recording = (timing) => ({ manifest: {}, events: [
    { kind: 'page', t: 1, page: '/quote', step: 'A' },
    { kind: 'request', t: 25, ...timing },
    { kind: 'kit', what: 'wait', start: 30, t: 730, ms: 700, ended: 'quiet' },
  ] });
  const unknown = recording({});
  const a = recordingSummary(unknown);
  const b = recordingSummary(recording({ end: 750 }));
  const rows = recordingReport(unknown).split('## Where the time went')[1].split('##')[0].split('\n');
  const mixed = recording({});
  mixed.events.push(
    { kind: 'step', t: 730, step: 'B' },
    { kind: 'kit', what: 'wait', frame: 2, start: 730, t: 930, ms: 200, ended: 'quiet' },
  );
  const c = recordingSummary(mixed);
  assert.deepEqual({
    step: a.steps[0].slackMs, total: a.all.slackMs,
    markdown: rows.filter((line) => line.startsWith('| 1 |') || line.startsWith('| | All |')).map((line) => line.split('|')[7].trim()),
    comparison: compareReport(a, b).split('\n').find((line) => line.startsWith('| Slack |')),
    mixed: [c.steps[0].slackMs, c.steps[1].slackMs, c.all.slackMs],
  }, {
    step: null, total: null, markdown: ['?', '?'],
    comparison: '| Slack | ? | 0.0 s |', mixed: [null, 200, null],
  });
});
