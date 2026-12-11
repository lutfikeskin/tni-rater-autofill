// The side panel: the developer recording (docs/developer-recording.md).
// One part of the panel; sidepanel.js wires the parts together.
import { redactionTerms } from '../../src/plan.js';
import { redactor, knownStep } from '../../src/usage.js';
import { carrierForUrl } from '../../src/carriers.js';
import { productOf } from '../../src/products.js';
import * as usage from '../usage-log.js';
import { recordingId, stampEvents, newManifest } from '../../src/recording.js';
import { RecordingStore } from '../recording.js';
import { $, state, switchOn } from './core.js';
import { popped } from './env.js';
import { rulesFingerprint } from './coordinator.js';
import { fillDefaultsHash } from './agent-defaults/store.js';
import { ensureRecorder, ensureRecorderOn, flushPendingTextChanges } from './usage.js';
import { runKit } from './fill.js';
import { planFor } from './plan-for.js';

// ---------------------------------------------------------------------------------------------
// Developer recording (docs/developer-recording.md): unpacked builds only. While it runs, the trace
// (src/content/trace.js) goes into the recorded tab with the recorder, and its events are stamped,
// redacted (labels, button words, choices, titles) and kept (sidepanel/recording.js) until Stop and
// save writes one zip to Downloads. Nothing of it is uploaded or logged.
// Its card in Settings is said as data (state.devrec; settings-view.jsx draws it): whether one runs,
// its line, and the unfinished recording to save.

function devrecSaid(text) {
  state.devrec = { ...state.devrec, status: text || null };
}

function renderDevrec() {
  const rec = state.recording;
  // Its buttons follow it, and Advanced's title says it, seen with Advanced folded too.
  state.devrec = { ...state.devrec, on: !!rec };
  if (!rec || rec.stopping) return;
  noteFollowed(rec);
  const entries = [rec, ...(rec.extras?.values() ?? [])];
  for (const e of entries) e.store.beat();
  const s = Math.floor((Date.now() - rec.started) / 1000);
  const elapsed = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const totalEvents = entries.reduce((sum, e) => sum + e.store.count, 0);
  const multi = entries.length > 1;
  const away = !multi && rec.away ? ' The panel is on another tab: only the tab the recording began on is recorded, and what the quote does here is not.' : '';
  const allDurable = entries.every((e) => e.store.durable);
  const totalFailures = entries.reduce((sum, e) => sum + e.store.writeFailures, 0);
  // A chunk the file system refused (a full disk, a quota) is in memory only: lost if the panel
  // closes, said rather than claimed durable (REC-15).
  const memoryOnly = !allDurable ? '. Kept in memory only: closing the panel loses it'
    : totalFailures ? `. ${totalFailures} events kept in memory only (the browser refused to write them): closing the panel loses those` : '';
  const raterWord = multi ? ` · ${entries.length} raters` : '';
  devrecSaid(`Recording ${elapsed}${raterWord} · ${totalEvents} events${memoryOnly}.${away}`);
  // The footer's pill while it runs, seen from the quote itself (REC-17).
  state.devrec = { ...state.devrec, pill: `${elapsed}${raterWord} · ${totalEvents} events${totalFailures || !allDurable ? ' · memory only' : ''}` };
}

// The usage log's events, copied into the timeline as they are logged while the recording runs
// (REC-01): the fill's runs and each field's result and reason (fill_run, fill_field), the agent's
// edits, page layouts and the rest, as logged (already redacted, nothing more leaves the browser).
// Only this quote's (the recording's usage session), and only while the recording runs.
function copyUsage(rec) {
  return usage.onLogged((events, { t, session }) => {
    if (rec.stopping || state.recording !== rec) return;
    const mine = rec.store.manifest.session;
    const matched = events.filter((/** @type {any} */ e) => e && typeof e.type === 'string' && (!mine || ('session' in e ? e.session : session) === mine));
    if (!matched.length) return;
    const fallbackAt = Date.parse(t);
    const entries = [rec, ...(rec.extras?.values() ?? [])];
    for (const raw of matched) {
      const event = /** @type {any} */ (raw);
      const at = event.t ? Date.parse(event.t) : fallbackAt;
      const target = (entries.length > 1 && event.carrier ? entries.find((e) => e.carrier?.id === event.carrier) : null) ?? rec;
      target.store.add([{ kind: 'usage', t: Number.isFinite(at) ? at : Date.now(), frame: 0, event }]);
    }
  });
}

// A moment of the timeline whose page matters (REC-05): a fill that ended with an answer failed,
// a question left for the agent or something holding Continue, and each note. The kit's capture
// of the recorded tab (as Alt+Shift+C saves it: the form as data, redacted, no typed text) goes
// into the recording as layouts/<n>.json, and a `moment` event names it. One at a time: one asked
// while another is being read is left out. It only reads the page, never while something is going
// in: a moment asked during a fill waits for its end, MOMENT_WAIT_MS at most, then says it couldn't.
const MOMENT_WAIT_MS = 60_000;
async function takeMoment(why, extra = {}, entry = state.recording) {
  const rec = state.recording;
  if (!rec || !entry || rec.stopping || entry.momentBusy) return;
  entry.momentBusy = true;
  const t = Date.now();
  const busyHere = () => !!state.fillingTabs?.[entry.tabId] || (!!state.filling && (!state.fillingFor || state.fillingFor.tabId === entry.tabId));
  try {
    // Never while something is going in: the page is read once the fill (or pick, or AI answer)
    // has ended, after the layouts already asked for, as the usage log's layouts are (captureLayout).
    for (const until = t + MOMENT_WAIT_MS; busyHere() && Date.now() < until;) await new Promise((r) => setTimeout(r, 200));
    if (busyHere()) throw Object.assign(new Error('still filling'), { name: 'StillFilling' });
    if (state.recording !== rec || rec.stopping) return;
    const record = state.intake?.record;
    const active = (entry.tabId === state.tab?.id ? state.active : state.tabSessions?.get?.(entry.tabId)?.active) ?? state.active;
    const read = (state.layoutChain ?? Promise.resolve()).then(() => runKit(entry.tabId, entry.carrier, (p, r) => globalThis.__raterKit?.capture(p, r) ?? null,
      [record ? planFor(record, entry.carrier, active) : null, record ? redactionTerms(record) : []]));
    state.layoutChain = read.catch(() => {});
    const results = await read;
    const frames = results.map((r) => r.result).filter((f) => f && (f.controls?.length || f.isTopFrame || f.messages?.length || f.openLists?.length));
    const top = frames.find((f) => f.isTopFrame);
    if (state.recording !== rec || rec.stopping) return;
    const layout = { tool: 'tni-rater-autofill', kind: 'page-capture', version: 2, carrier: entry.carrier.id, capturedAt: new Date(t).toISOString(),
      scenario: entry.store.manifest.id, quote: null, n: entry.store.layouts + 1, note: why, page: top?.page ?? null, step: (entry.carrier.layoutSteps && top?.step) || null, view: null, context: null, frames };
    const name = await entry.store.addLayout(layout);
    entry.store.add([{ kind: 'moment', t, frame: 0, why, layout: name, fields: frames.reduce((n, f) => n + (f.controls?.length ?? 0), 0), ...extra }]);
  } catch (e) {
    if (state.recording === rec) entry.store.add([{ kind: 'moment', t, frame: 0, why, layout: null, error: String(e?.name || 'Error').slice(0, 40), ...extra }]);
  } finally {
    entry.momentBusy = false;
  }
}

// The kit's fill ended (its `run` with `on` false): a moment when it left something to look at.
function momentAfterRun(events, entry = state.recording) {
  for (const e of events) {
    if (e.kind !== 'kit' || e.what !== 'run' || e.on !== false) continue;
    const said = [['failed', 'failed'], ['leftRequired', 'left for you'], ['blockers', 'holding Continue']].filter(([k]) => e[k] > 0).map(([k, words]) => `${e[k]} ${words}`);
    if (said.length) takeMoment(`fill ended: ${said.join(', ')}`, {}, entry);
  }
}

// The recording follows the one tab it began on (rec.tabId), whatever tab the panel follows (REC-04,
// 2026-11-07; W44-23: 4 of 10 recordings held nothing of the quote, which had moved to another tab).
// When the panel follows another tab, or comes back, the timeline says so (`panel`: `away`, and the
// tab followed, a tab number only), once each time, and the panel's line above says it while it lasts.
// Noted as the panel changes tab (refreshTab), so a move away and back between two of the line's
// renders is in the timeline too (review of PR #383).
function noteFollowed(rec = state.recording) {
  if (!rec || rec.stopping) return;
  const away = state.tab?.id !== rec.tabId && !rec.extras?.has?.(state.tab?.id);
  if (away === !!rec.away) return;
  rec.away = away;
  rec.store.add([{ kind: 'panel', t: Date.now(), frame: 0, away, followed: Number.isInteger(state.tab?.id) ? state.tab.id : null, recorded: rec.tabId }]);
}

// The recorded tab loaded a new document while the panel follows another one: the panel's own
// reinjection (ensureRecorder) is only for the tab it follows, so the trace goes in here, with the
// recorder whose readers it uses and the carrier's page adapter. It only watches (trace.js).
async function recordedTabUpdated(tabId, change) {
  const rec = state.recording;
  if (!rec || rec.stopping || change?.status !== 'complete') return;
  let entry = Number.isInteger(tabId) ? (rec.tabId === tabId ? rec : rec.extras?.get(tabId) ?? null) : null;
  if (!entry && state.tiledOn && state.intake) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    const carrier = tab?.url ? carrierForUrl(tab.url, { product: productOf(state.intake.record) }) : null;
    if (carrier) entry = await attachRecordedTab(tabId, carrier);
  }
  if (!entry || state.tab?.id === tabId) return;
  const adapter = entry.carrier?.pageAdapter ? [entry.carrier.pageAdapter] : [];
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: [...adapter, 'src/content/field-key.js', 'src/content/recorder.js', 'src/content/trace.js'] });
  } catch { /* not a page the extension may read now; the next load tries again */ }
}

// The recorded tab was closed: nothing more can be recorded, so the recording is saved, saying why.
function recordedTabRemoved(tabId) {
  const rec = state.recording;
  if (!rec || rec.stopping) return;
  if (tabId === rec.tabId) {
    rec.store.add([{ kind: 'panel', t: Date.now(), frame: 0, closed: true, recorded: rec.tabId }]);
    stopRecording('The recorded tab was closed.');
    return;
  }
  const extra = rec.extras?.get(tabId);
  if (extra) {
    rec.extras.delete(tabId);
    extra.store.add([{ kind: 'panel', t: Date.now(), frame: 0, closed: true, recorded: tabId }]);
    saveRecording(extra.store, `Closed ${extra.carrier?.name ?? 'rater'} tab:`);
    renderDevrec();
  }
}

// Attaches another carrier tab to an active multi-tab recording while experimental tiled workspace is on.
async function attachRecordedTab(tabId, carrier) {
  const rec = state.recording;
  if (!rec || rec.stopping || !state.tiledOn || !Number.isInteger(tabId) || !carrier) return null;
  const existing = rec.tabId === tabId ? rec : rec.extras?.get(tabId) ?? null;
  if (existing) return existing;
  rec.extras ??= new Map();
  await chrome.tabs.sendMessage(tabId, { ra: 'trace', cmd: 'stop' }).catch(() => {});
  if (state.recording !== rec || rec.stopping) return null;
  const again = rec.tabId === tabId ? rec : rec.extras.get(tabId) ?? null;
  if (again) return again;
  const started = new Date();
  /** @type {Navigator & { userAgentData?: { platform?: string } }} */
  const nav = navigator;
  const manifest = newManifest({ id: recordingId(carrier.id, rec.scenario ?? 'unnamed', started), carrier: carrier.id, scenario: rec.scenario ?? 'unnamed', started,
    build: usage.build(), intake: usage.currentSession()?.intakeId ?? null, test: !!state.intake?.test,
    session: usage.currentSession()?.id ?? null, rules: rulesFingerprint(), defaultsHash: fillDefaultsHash() ?? null,
    settings: { autoAdvance: switchOn('autoAdvance', 'auto-advance'), autoFollowUps: switchOn('autoFollowUps', 'auto-followups'), autoPages: switchOn('autoPages', 'auto-pages'),
      checkBeforeContinue: switchOn('checkBeforeContinue', 'check-continue') },
    platform: nav.userAgentData?.platform || nav.platform || null });
  const store = await RecordingStore.start(manifest);
  if (state.recording !== rec || rec.stopping) { await store.discard().catch(() => {}); return null; }
  const activeFill = state.fillingTabs?.[tabId];
  const entry = { store, tabId, carrier, fills: activeFill ? [{ start: started.getTime(), end: null, what: 'fill' }] : [], momentBusy: false };
  rec.extras.set(tabId, entry);
  if (activeFill) store.add([/** @type {any} */ ({ kind: 'fill', t: started.getTime(), frame: 0, on: true, what: 'fill', run: activeFill.run, page: activeFill.page ?? null })]);
  await ensureRecorderOn(tabId, carrier);
  renderDevrec();
  return entry;
}

// Records start/end fill markers for concurrent fills running in parallel-runner.js.
function noteParallelFill(tabId, { on, what = 'fill', run = null, how = null, page = null }) {
  const rec = state.recording;
  if (!rec || rec.stopping || !Number.isInteger(tabId)) return;
  const entry = rec.tabId === tabId ? rec : rec.extras?.get(tabId) ?? null;
  if (!entry) return;
  const t = Date.now();
  if (on) entry.fills.push({ start: t, end: null, what });
  else if (entry.fills.at(-1)) entry.fills.at(-1).end = t;
  const which = !on && run ? { run, how, page } : {};
  entry.store.add([{ kind: 'fill', t, frame: 0, on: !!on, what, ...which }]);
}

async function startRecording() {
  if (state.recording) return;
  // Labels and choices are redacted with the loaded intake's names and numbers, as captures are.
  if (!state.intake?.record) { devrecSaid('Load the intake first, so client details can be redacted from the timeline.'); return; }
  /** @type {{ tabId: number, carrier: any }[]} */
  const targets = [];
  if (state.tab?.carrier) targets.push({ tabId: state.tab.id, carrier: state.tab.carrier });
  if (state.tiledOn && globalThis.chrome?.tabs?.query) {
    const product = productOf(state.intake.record);
    const allTabs = await chrome.tabs.query({}).catch(() => []);
    for (const t of allTabs) {
      if (!Number.isInteger(t.id) || !t.url || targets.some((x) => x.tabId === t.id)) continue;
      const carrier = carrierForUrl(t.url, { product });
      if (carrier) targets.push({ tabId: t.id, carrier });
    }
  }
  if (!targets.length) { devrecSaid('Open a carrier page to record.'); return; }
  const primary = targets[0];
  const { tabId, carrier } = primary;
  // A trace a closed panel left in the tab (alive for up to a minute) would be taken up as this
  // recording's, without its opening page and with events from before it: stopped first.
  await Promise.allSettled(targets.map((x) => chrome.tabs.sendMessage(x.tabId, { ra: 'trace', cmd: 'stop' }).catch(() => {})));
  const redact = redactor(redactionTerms(state.intake.record));
  const scenario = redact($('capture-scenario').value.trim()).slice(0, 60) || 'unnamed';
  const started = new Date();
  /** @type {Navigator & { userAgentData?: { platform?: string } }} */
  const nav = navigator;
  const makeManifest = (/** @type {any} */ c, /** @type {Date} */ at) => newManifest({
    id: recordingId(c.id, scenario, at), carrier: c.id, scenario, started: at,
    build: usage.build(), intake: usage.currentSession()?.intakeId ?? null, test: !!state.intake?.test,
    session: usage.currentSession()?.id ?? null, rules: rulesFingerprint(), defaultsHash: fillDefaultsHash() ?? null,
    settings: { autoAdvance: switchOn('autoAdvance', 'auto-advance'), autoFollowUps: switchOn('autoFollowUps', 'auto-followups'), autoPages: switchOn('autoPages', 'auto-pages'),
      checkBeforeContinue: switchOn('checkBeforeContinue', 'check-continue') },
    platform: nav.userAgentData?.platform || nav.platform || null,
  });
  const store = await RecordingStore.start(makeManifest(carrier, started));
  const primaryFilling = (state.filling && (!state.fillingFor || state.fillingFor.tabId === tabId)) || !!state.fillingTabs?.[tabId];
  // `fills`: when fills ran ({ start, end, what }), noted by state.filling's setter or noteParallelFill.
  state.recording = { store, tabId, carrier, redact, scenario, extras: new Map(), fills: primaryFilling ? [{ start: started.getTime(), end: null, what: state.fillingKind ?? 'fill' }] : [], started: started.getTime(), timer: setInterval(renderDevrec, 1000), stopping: false, momentBusy: false };
  state.recording.untap = copyUsage(state.recording);
  // Started during a fill: its start is the recording's, so the timeline counts that fill as one
  // (its end alone would be no fill at all to the report).
  if (primaryFilling) store.add([{ kind: 'fill', t: started.getTime(), frame: 0, on: true, what: state.fillingKind ?? 'fill' }]);
  for (const [i, other] of targets.slice(1).entries()) {
    const at = new Date(started.getTime() + (i + 1) * 1000);
    const extraStore = await RecordingStore.start(makeManifest(other.carrier, at));
    const otherFilling = !!state.fillingTabs?.[other.tabId];
    const entry = { store: extraStore, tabId: other.tabId, carrier: other.carrier, fills: otherFilling ? [{ start: started.getTime(), end: null, what: 'fill' }] : [], momentBusy: false };
    state.recording.extras.set(other.tabId, entry);
    if (otherFilling) extraStore.add([/** @type {any} */ ({ kind: 'fill', t: started.getTime(), frame: 0, on: true, what: 'fill' })]);
  }
  renderDevrec();
  if (state.tab?.id === tabId) await ensureRecorder();
  else await ensureRecorderOn(tabId, carrier);
  await Promise.allSettled(targets.slice(1).map((x) => ensureRecorderOn(x.tabId, x.carrier)));
}

// Answered, so the trace knows the batch was taken: one it can't deliver it keeps and sends again.
function onTraceMessage(msg, sender, sendResponse) {
  const rec = state.recording;
  const tabId = sender.tab?.id;
  const entry = rec && Number.isInteger(tabId) ? (rec.tabId === tabId ? rec : rec.extras?.get(tabId) ?? null) : null;
  if (msg?.ra !== 'trace' || !rec || !entry) return;
  const frame = sender.frameId ?? 0;
  const fillingAt = (t) => entry.fills.some((f) => t >= f.start && (f.end == null || t <= f.end));
  const events = stampEvents(msg.events, { frame, fillingAt, redact: rec.redact, stepName: (s) => knownStep(entry.carrier, s) ?? null });
  // What the trace couldn't keep while no panel took its events (closed, reloading).
  if (msg.dropped > 0) events.push({ kind: 'gap', t: Date.now(), frame, dropped: msg.dropped });
  // Which trace and recorder wrote them (REC-10), the top frame's first word on it kept.
  const versions = entry.store.manifest?.versions;
  if (versions && frame === 0 && versions.trace == null && Number.isInteger(msg.v)) {
    versions.trace = msg.v;
    versions.recorder = Number.isInteger(msg.recorder) ? msg.recorder : null;
  }
  entry.store.add(events);
  momentAfterRun(events, entry);
  sendResponse({ ok: true });
}

// A note as a moment of the timeline ("waiting too long", "this is wrong"), with the page as it is
// then: Settings' Note box, or the footer pill's own (`text`, REC-17).
function noteRecording(text = null) {
  const rec = state.recording;
  const box = text == null ? $('capture-note') : null;
  const said = rec?.redact(String(text ?? box?.value ?? '').trim()).slice(0, 200);
  if (!rec || !said) return false;
  const entries = [rec, ...(rec.extras?.values() ?? [])];
  for (const entry of entries) {
    entry.store.add([{ kind: 'note', t: Date.now(), frame: 0, text: said }]);
    takeMoment('note', { note: said }, entry);
  }
  if (box) box.value = '';
  return true;
}

// An Alt+Shift+C capture taken while recording: a note naming its file, so the capture and the
// recording share one timeline (REC-17).
function noteCaptured(file) {
  const rec = state.recording;
  if (!rec || rec.stopping || !file) return;
  const tabId = state.tab?.id;
  const entry = (Number.isInteger(tabId) ? (rec.tabId === tabId ? rec : rec.extras?.get(tabId)) : null) ?? rec;
  entry.store.add([{ kind: 'note', t: Date.now(), frame: 0, text: `capture ${String(file).slice(0, 160)}`, capture: String(file).slice(0, 160) }]);
}

// Alt+Shift+R (manifest "commands"): starts a recording, or stops and saves the one running. The
// shortcut reaches every window's panel: only the focused window's acts, as for Alt+Shift+C.
// Popped out, the panel is the only copy and acts wherever focus is.
async function toggleRecording() {
  if (!popped) {
    const [mine, focused] = await Promise.all([chrome.windows.getCurrent(), chrome.windows.getLastFocused()]).catch(() => [null, null]);
    if (mine && focused && mine.id !== focused.id) return;
  }
  return state.recording ? stopRecording() : startRecording();
}

// The unfinished recording's Discard: removes its copy from the browser, which can't be undone,
// once the developer says so (REC-15). Never one another panel is recording (unfinished leaves
// those out). Asked in the panel, never in a browser dialog (#463): the first Discard says what it
// deletes, and a second one for the same recording deletes it.
async function discardUnfinished() {
  const unfinished = state.devrec?.unfinished;
  const id = unfinished?.id;
  if (!id) return;
  if (!unfinished.discardAsked) {
    unfinished.discardAsked = true;
    devrecSaid(`Discard again to delete the unfinished recording ${id} from this browser. It is not saved anywhere else, and this can't be undone.`);
    return;
  }
  try {
    await (await RecordingStore.reopen(id)).discard();
    devrecSaid(`Deleted the unfinished recording ${id}.`);
  } catch (e) {
    devrecSaid(e?.name === 'NotFoundError' ? 'That recording is no longer in this browser: another panel already saved it.' : `Couldn't delete it: ${e.message}`);
  }
  await renderUnfinished();
}

async function stopRecording(why = '') {
  const rec = state.recording;
  if (!rec || rec.stopping) return;
  flushPendingTextChanges();
  rec.stopping = true;
  clearInterval(rec.timer);
  rec.untap?.();
  const entries = [rec, ...(rec.extras?.values() ?? [])];
  state.devrec = { ...state.devrec, pill: null };
  devrecSaid(entries.length > 1 ? `Saving ${entries.length} recordings…` : 'Saving the recording…');
  // The trace sends what it holds, then stops; its last batch is taken before the stores close.
  await Promise.allSettled(entries.map((e) => chrome.tabs.sendMessage(e.tabId, { ra: 'trace', cmd: 'stop' }).catch(() => {})));
  await new Promise((resolve) => setTimeout(resolve, 600));
  state.recording = null;
  renderDevrec();
  if (entries.length === 1) {
    await saveRecording(rec.store, why);
    return;
  }
  const saved = [];
  for (const [i, e] of entries.entries()) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, 150));
    const ok = await saveRecording(e.store, why, { quiet: true });
    if (ok) saved.push(ok);
  }
  if (saved.length) devrecSaid(`${why ? `${why} ` : ''}Saved ${saved.length} recordings (${saved.join(', ')}) to Downloads. Keep them in layouts/recordings/, never in git.`);
  await renderUnfinished();
}

async function saveRecording(store, why = '', { quiet = false } = {}) {
  try {
    const { blob, events } = await store.zip();
    const file = `recording-${store.manifest.id}.zip`;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    Object.assign(link, { href: url, download: file });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    await store.discard();
    if (!quiet) devrecSaid(`${why ? `${why} ` : ''}Saved ${file} (${events} events) to Downloads. It shows the client as the page did: keep it in layouts/recordings/, never in git.`);
    if (!quiet) await renderUnfinished();
    return `${file} (${events})`;
  } catch (e) {
    devrecSaid(`Couldn't save the recording: ${e.message}. ${store.durable ? 'It stays in the browser: save it from here later.' : 'It was kept in memory only, so it is lost.'}`);
    if (!quiet) await renderUnfinished();
    return null;
  }
}

// A recording a closed or reloaded panel left unsaved: saved from here, newest first.
async function renderUnfinished() {
  const rec = state.recording;
  const activeIds = new Set((rec ? [rec, ...(rec.extras?.values() ?? [])] : []).map((e) => e.store?.manifest?.id));
  const left = (await RecordingStore.unfinished().catch(() => [])).filter((m) => !activeIds.has(m.id));
  // Its button: the newest one's id, and how many are left (null: none).
  state.devrec = { ...state.devrec, unfinished: left.length
    ? { id: left[0].id, label: left.length > 1 ? `Save ${left.length} unfinished recordings, one by one` : 'Save the unfinished recording' }
    : null };
}

async function recoverRecording() {
  const id = state.devrec?.unfinished?.id;
  if (!id) return;
  try { await saveRecording(await RecordingStore.reopen(id), 'From a panel closed while recording:'); } catch (e) {
    // Gone from the browser since the button was drawn: another panel (the side panel and its
    // popped-out window) saved it, which removes it from the store (the maintainer, 2026-10-26:
    // "Couldn't open it: A requested file or directory could not be found", and the button
    // stayed). The button is drawn again from what is left.
    devrecSaid(e?.name === 'NotFoundError' ? 'That recording is no longer in this browser: another panel already saved it.' : `Couldn't open it: ${e.message}`);
    await renderUnfinished();
  }
}

export { attachRecordedTab, discardUnfinished, noteCaptured, noteFollowed, noteParallelFill, noteRecording, onTraceMessage, recordedTabRemoved, recordedTabUpdated, recoverRecording, renderUnfinished, startRecording, stopRecording, takeMoment, toggleRecording };
