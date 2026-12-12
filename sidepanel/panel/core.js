// @ts-check
// The side panel: its state, what it keeps in Chrome's storage, and the helpers every part uses.
// One part of the panel; sidepanel.js wires the parts together.
/** @import { StoredLocal } from '../../types.js' */
import { pruneKeptWork } from '../../src/kept-work.js';
import { redactionTerms } from '../../src/plan.js';
import { onPlanEdits, onPlanRuleError, planFor } from './plan-for.js';
import { clientErrorEvent, redactor } from '../../src/usage.js';
import * as usage from '../usage-log.js';
import { migrateStorage } from '../../src/storage-version.js';
import { DEFAULT_MODEL, POLICY_VERSION } from '../../src/ai/luna.js';
import { inExtension } from './env.js';
import { panelStore } from './state-store.js';
import { firstUnits, state, traced } from './core/state.js';
import { framesReady, noteFrameTimeout, whenFrameLate } from './core/frames.js';
import { pageOf } from './usage/watch.js';
import { liveFrames, liveItems, refreshAnswers, renderReport } from './fill.js';
import { runKit, worldFor } from './fill/kit.js';
import { editScope } from './scope.js';
import { answerItems, currentReportKey, reviewItems, stopNoteFor } from './report-model.js';

const memory = {};
// A deferred profile save must write to the same storage area as the edit
// that scheduled it, even if the surrounding browser context has changed.
const originSession = globalThis.chrome?.storage?.session;
const sessionArea = () => originSession ?? chrome.storage.session;
const store = inExtension
  ? {
      get: async (k) => (await sessionArea().get(k))[k],
      set: (k, v) => sessionArea().set({ [k]: v }),
      remove: (k) => sessionArea().remove(k),
      keys: () => storedKeys(sessionArea()),
    }
  : { get: async (k) => memory[k], set: async (k, v) => { memory[k] = v; }, remove: async (k) => { delete memory[k]; }, keys: async () => Object.keys(memory) };

// The agent's corrections and checks of an intake, kept on this computer for a day (src/kept-work.js,
// FLOW-17): the storage, as chrome.storage.local's get, set and remove, or in memory outside it.
const keptWorkLocal = inExtension && globalThis.chrome?.storage?.local
  ? chrome.storage.local
  : { get: async (k) => (k == null ? { ...memory } : Object.fromEntries([].concat(k).filter((x) => x in memory).map((x) => [x, memory[x]]))),
      set: async (o) => { Object.assign(memory, o); }, remove: async (k) => { for (const x of [].concat(k)) delete memory[x]; } };
// Lets go of what is kept past its day, and with `except` or `all` the other intakes' (pruneKeptWork).
// A failure leaves them for the next time.
// Returns what went, or null when the storage refused.
const forgetKeptWork = (options = {}) => pruneKeptWork(keptWorkLocal, options).catch(() => null);
// Clear this client: all of it goes (as kept up to `before`, now). One that fails is remembered, in
// memory and in local storage (KEPT_CLEAR_KEY), and tried again (keptWorkCleared) for what was kept
// up to the first failure only, so a correction made since stays. `cleared`; `retry` when it failed
// and is noted; `unsure` when it couldn't be noted either (a panel opened again doesn't know of it).
const KEPT_CLEAR_KEY = 'keptWorkClear';
let keptClearAt = null;
async function clearKeptWork(before = Date.now()) {
  if (await forgetKeptWork({ before })) {
    keptClearAt = null;
    await keptWorkLocal.remove([KEPT_CLEAR_KEY]).catch(() => {});
    return 'cleared';
  }
  keptClearAt = keptClearAt ?? before;
  return keptWorkLocal.set({ [KEPT_CLEAR_KEY]: keptClearAt }).then(() => 'retry', () => 'unsure');
}
// Before anything kept is read back, and as the panel opens: a Clear that failed is tried again.
// `{ known: true, after }`: what was kept after `after` may come back (-Infinity: all of it); while
// the Clear still fails, only what was kept since. `{ known: false }`: its note couldn't be read, so
// nothing may come back.
async function keptWorkCleared() {
  let at = keptClearAt;
  if (at == null) {
    try { at = (await keptWorkLocal.get(KEPT_CLEAR_KEY))?.[KEPT_CLEAR_KEY]; } catch { return { known: false }; }
  }
  if (!Number.isFinite(at) || (await clearKeptWork(at)) === 'cleared') return { known: true, after: -Infinity };
  return { known: true, after: at };
}
// Tab ids can be reused after Chrome restarts. Local edit/helper records belong to the
// extension's current browser session, whose nonce survives panel reloads in storage.session.
const TAB_RECORDS_SESSION_KEY = 'tabRecordsSession';
const tabStorage = inExtension ? globalThis.chrome?.storage : null;
const localArea = tabStorage?.local;
let tabRecordsSessionReady = null;
function tabRecordsReady() {
  if (tabRecordsSessionReady) return tabRecordsSessionReady;
  const initialize = async () => {
    let nonce = (await tabStorage.session.get(TAB_RECORDS_SESSION_KEY))[TAB_RECORDS_SESSION_KEY];
    if (!nonce) {
      nonce = crypto.randomUUID();
      await tabStorage.session.set({ [TAB_RECORDS_SESSION_KEY]: nonce });
    }
    const local = localArea;
    const previous = (await local.get(TAB_RECORDS_SESSION_KEY))[TAB_RECORDS_SESSION_KEY];
    if (previous !== nonce) {
      // Also expire legacy records without a nonce: their numeric tabs cannot be identified.
      await local.remove((await storedKeys(local)).filter((k) => k.startsWith(DONE_ACTIONS_PREFIX) || k.startsWith(UNIT_FORMS_PREFIX)));
      await local.set({ [AGENT_KEYS_KEY]: [], [TAB_RECORDS_SESSION_KEY]: nonce });
    }
  };
  // Two panels opening together must not create different nonces or clear each other's writes.
  tabRecordsSessionReady = navigator.locks.request('rater-tab-records-session', initialize).catch((e) => {
    tabRecordsSessionReady = null;
    throw e;
  });
  return tabRecordsSessionReady;
}

/**
 * @template {keyof StoredLocal} K
 * @param {K} key
 * @param {() => StoredLocal[K]} empty
 * @param {boolean} [sessionBound]
 */
function localRecord(key, empty, sessionBound = false) {
  /** @type {Partial<StoredLocal>} */
  const preview = memory;
  return {
    async get() {
      if (!localArea) return preview[key] ?? empty();
      if (sessionBound) await tabRecordsReady();
      const saved = /** @type {Partial<StoredLocal>} */ (await localArea.get(key));
      return saved[key] ?? empty();
    },
    /** @param {StoredLocal[K]} value */
    async set(value) {
      if (!localArea) {
        preview[key] = value;
        return;
      }
      if (sessionBound) await tabRecordsReady();
      return localArea.set(/** @type {Partial<StoredLocal>} */ ({ [key]: value }));
    },
  };
}

// Automatic AI decisions must still be awaiting approval after the panel document reloads. Keep
// only opaque fingerprints plus the small page-level decision needed to show and approve them;
// provider keys, intake context, and raw page snapshots never enter this ledger.
const aiPendingStore = localRecord('aiPendingDecisions', () => []);

// Intakes the agent marked as a test run (fingerprints, newest last, at most 200), kept on this
// computer so the same test PDF loaded again is marked again. The weekly review leaves their
// quotes out of its numbers (scripts/lib/signals.mjs).
const testIntakes = localRecord('testIntakes', () => []);

// Keys only, scoped to the intake and tab: no typed answer or client text is retained here.
const AGENT_KEYS_KEY = 'agentEditedKeys';
const agentKeysStore = localRecord(AGENT_KEYS_KEY, () => [], true);
let agentKeysQueue = Promise.resolve();
// Buttons clicked and vehicles/drivers/trailers entered on a quote tab, so a panel closed or
// reloaded mid-quote never adds a vehicle or trailer again (ids only, scoped like the keys above).
// One storage key per intake and tab: two panels filling two quote tabs never overwrite each
// other's record (Codex on PR #43).
const DONE_ACTIONS_PREFIX = 'doneActions:';
// `clear(scope)`: one intake's records; `scopes()`: the intakes with records (pruneAgentRecords).
// The keys in extension storage, without reading their values: the usage queue (up to 20,000
// events) shares that storage, and every PDF load lists these records (Codex on PR #65). Chrome
// has getKeys from 130; the manifest allows 116, where all of it is still read.
async function storedKeys(local) {
  return typeof local.getKeys === 'function' ? local.getKeys() : Object.keys(await local.get(null));
}
function tabStore(prefix, empty, keep) {
  const key = (scope, tabId) => `${prefix}${scope}:${tabId}`;
  function matching(keys, scope = null) {
    const start = scope ? `${prefix}${scope}:` : prefix;
    return keys.filter((k) => k.startsWith(start));
  }
  return {
    async get(scope, tabId) {
      const id = key(scope, tabId);
      if (!localArea) return memory[id] ?? empty();
      await tabRecordsReady();
      return (await localArea.get(id))[id] ?? empty();
    },
    async set(scope, tabId, value) {
      const id = key(scope, tabId);
      if (localArea) {
        await tabRecordsReady();
        if (keep(value)) return localArea.set({ [id]: value });
        return localArea.remove(id);
      }
      if (keep(value)) memory[id] = value;
      else delete memory[id];
    },
    async clear(scope) {
      if (localArea) {
        await tabRecordsReady();
        return localArea.remove(matching(await storedKeys(localArea), scope));
      }
      for (const id of matching(Object.keys(memory), scope)) delete memory[id];
    },
    async scopes() {
      if (localArea) await tabRecordsReady();
      const keys = localArea ? await storedKeys(localArea) : Object.keys(memory);
      return matching(keys).map((id) => id.slice(prefix.length).replace(/:[^:]*$/, ''));
    },
  };
}
// Preview retains empty action lists, while Chrome drops their keys.
const doneActionsStore = tabStore(DONE_ACTIONS_PREFIX, () => [], (ids) => !localArea || ids.length);
let doneActionsQueue = Promise.resolve();
// Which form on the page each vehicle, driver and trailer was filled on (state.unitForms), kept
// per intake and tab like the helper records above and on the same queue: GEICO draws every unit's
// form at one address, and a panel reloaded mid-quote must still know that the form it filled for
// vehicle 1 isn't vehicle 2's. Element names only: `{ vehicles: { <name>: <index> }, … }`.
const UNIT_FORMS_PREFIX = 'unitForms:';
const anyUnitForms = (forms) => Object.values(forms ?? {}).some((list) => Object.keys(list ?? {}).length > 0);
const unitFormsStore = tabStore(UNIT_FORMS_PREFIX, () => null, anyUnitForms);
// When each intake (by fingerprint) was last loaded: the age of its edit keys and helper records,
// which have no time of their own, so pruneAgentRecords can let old intakes' records go.
const INTAKES_SEEN_KEY = 'intakesSeen';
const intakesSeenStore = localArea
  ? { get: async () => (/** @type {Partial<StoredLocal>} */ (await localArea.get(INTAKES_SEEN_KEY)))[INTAKES_SEEN_KEY] ?? {},
      set: (v) => localArea.set(/** @type {Partial<StoredLocal>} */ ({ [INTAKES_SEEN_KEY]: v })) }
  : { get: async () => memory[INTAKES_SEEN_KEY] ?? {}, set: async (v) => { memory[INTAKES_SEEN_KEY] = v; } };
// Records of intakes other than the loaded one are kept for this many intakes, and this long.
const KEEP_INTAKES = 20;
const KEEP_INTAKE_DAYS = 30;

const FNV_OFFSET = 1469598103934665603n;
const FNV_PRIME = 1099511628211n;
const FNV_MASK = (1n << 64n) - 1n;
const aiFingerprint = (value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? '';
  let hash = FNV_OFFSET;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = (hash * FNV_PRIME) & FNV_MASK;
  }
  return hash.toString(16);
};

// Chrome's scripting InjectionResult metadata is semantically stable but its property order and
// frame order can differ between Chromium platforms. Keep identity metadata in the snapshot while
// canonicalizing only the outer execution-result envelope; pagekit's inner result string stays raw
// because answer() compares it exactly before applying an AI choice.
function canonicalSnapshotMetadata(value) {
  if (Array.isArray(value)) return value.map(canonicalSnapshotMetadata);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalSnapshotMetadata(value[key])]));
}

function canonicalSnapshotFrame(frame) {
  const input = frame && typeof frame === 'object' && !Array.isArray(frame) ? frame : {};
  const output = {};
  for (const key of Object.keys(input).filter((key) => key !== 'result').sort()) {
    output[key] = canonicalSnapshotMetadata(input[key]);
  }
  if (Object.hasOwn(input, 'result')) output.result = input.result;
  return output;
}

function canonicalSnapshots(results) {
  if (!Array.isArray(results)) return results;
  return results.map(canonicalSnapshotFrame).sort((a, b) => {
    const af = Number.isFinite(Number(a.frameId)) ? Number(a.frameId) : Number.POSITIVE_INFINITY;
    const bf = Number.isFinite(Number(b.frameId)) ? Number(b.frameId) : Number.POSITIVE_INFINITY;
    if (af !== bf) return af - bf;
    const ad = String(a.documentId ?? ''), bd = String(b.documentId ?? '');
    if (ad !== bd) return ad < bd ? -1 : 1;
    const ac = JSON.stringify(a), bc = JSON.stringify(b);
    return ac === bc ? 0 : ac < bc ? -1 : 1;
  });
}

function snapshotFingerprint(results) {
  return aiFingerprint(canonicalSnapshots(results));
}

function snapshotsEqual(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right)) return false;
  return JSON.stringify(canonicalSnapshots(left)) === JSON.stringify(canonicalSnapshots(right));
}

// Pending records written before canonicalization used the raw JSON hash. Accept that legacy hash
// only as an exact fallback; new records use snapshotFingerprint above.
function snapshotHashMatches(results, expected) {
  return expected != null && (snapshotFingerprint(results) === expected || aiFingerprint(results) === expected);
}

function aiSnapshotFields(frame) {
  try {
    const parsed = JSON.parse(frame?.result);
    return Array.isArray(parsed?.[1]) ? parsed[1].filter(field => field && typeof field === 'object') : [];
  } catch { return []; }
}

function aiLiveFieldHash(field) {
  return aiFingerprint([field.key, field.label, field.current]);
}

function aiQuestionHash(field) {
  return aiFingerprint([field.key, field.label]);
}

function aiOriginRecord(origin) {
  if (!origin || !Number.isInteger(origin.frameId) || typeof origin.documentId !== 'string'
    || typeof origin.questionHash !== 'string' || typeof origin.fieldHash !== 'string') return null;
  return {
    frameId: origin.frameId,
    documentId: origin.documentId,
    questionHash: origin.questionHash,
    fieldHash: origin.fieldHash,
  };
}

function aiSnapshotFieldMatches(frames, x) {
  return (Array.isArray(frames) ? frames : []).flatMap(frame => aiSnapshotFields(frame)
    .filter(field => field.key === x.key && field.label === x.label)
    .map(field => ({ frame, field })));
}

function aiAnswerOrigin(frames, x, answerFrame) {
  const matches = aiSnapshotFieldMatches(frames, x);
  if (matches.length !== 1 || !answerFrame) return null;
  const [{ frame, field }] = matches;
  if (frame.frameId !== answerFrame.frameId || frame.documentId !== answerFrame.documentId) return null;
  return aiOriginRecord({
    frameId: answerFrame.frameId,
    documentId: answerFrame.documentId,
    questionHash: aiQuestionHash(field),
    fieldHash: aiLiveFieldHash({ ...field, current: answerFrame.shown }),
  });
}

function aiActionCurrent(ctx, list) {
  return !!ctx.intake && state.intake === ctx.intake && state.tab?.id === ctx.tabId
    && state.tab?.url === ctx.tabUrl && pageOf(state.tab?.url) === ctx.page && !stopNoteFor(state.tab?.carrier, ctx.page, undefined, ctx.tabId)
    && list.every(x => [...state.aiCache.values()].includes(x));
}

function aiItemFingerprint(x) {
  return aiFingerprint([x.key, x.label, x.section, x.current, x.options, x.status, x.reason,
    x.reviewOnly, x.manualOnly, x.fieldType]);
}
let aiPersistQueue = Promise.resolve();
const aiRetiredSignatures = new Set();

// A fill starting and ending, noted for the developer recording timeline, with what went in (`what`:
// state.fillingKind as it began), so the agent's pick from a row or an AI answer applied doesn't read
// as a fill there (audit 2026-11-07, FLOW-15). Its end says what it began as.
// Routed through panelStore subscription so state.filling updates remain reactive on the store.
let fillingPrevious = !!panelStore.getState().filling;
let fillingWhat = null;
panelStore.subscribe((stateNow) => {
  const on = !!stateNow.filling;
  if (on !== fillingPrevious) {
    if (on) fillingWhat = stateNow.fillingKind ?? 'fill';
    const rec = stateNow.recording ?? state.recording;
    if (rec && !rec.stopping) {
      const t = Date.now();
      if (on) rec.fills.push({ start: t, end: null, what: fillingWhat });
      else if (rec.fills.at(-1)) rec.fills.at(-1).end = t;
      // A fill's end also says which run it was (the usage log's fill_run and fill_field carry the
      // same `run`), how it was asked (`how`: 'agent' for Fill this page, 'page' as a page opened,
      // 'follow-up', 'looks-right', 'continue') and its page (REC-01): its start can't, as the run is
      // named after state.filling is set.
      const f = !on ? stateNow.fillingFor ?? state.fillingFor : null;
      const which = f?.run ? { run: f.run, how: f.how ?? null, page: f.page ?? null } : {};
      rec.store.add([{ kind: 'fill', t, frame: 0, on, what: fillingWhat, ...which }]);
    }
    fillingPrevious = on;
  }
});

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
/**
 * A filling switch: what Settings says (state.switches), else its box (the test harnesses' vm has
 * only boxes), else its default as Settings draws it: Replace answers off, every other one on.
 * @param {keyof import('../../types.js').PanelSwitches} name
 * @param {string} domId
 * @returns {boolean}
 */
function switchOn(name, domId) {
  if (typeof state.switches?.[name] === 'boolean') return state.switches[name];
  const box = /** @type {HTMLInputElement | null} */ ($(domId));
  if (typeof box?.checked === 'boolean') return box.checked;
  return name !== 'overwrite';
}

// Crashes nothing in the panel caught (an exception, a promise nobody awaited) go in the usage log,
// so a review sees what the agent only saw as a panel that stopped: each message once while the
// panel is open, at most 20, with the page it happened on. Practice pages log nothing, as usual.
const loggedCrashes = new Set();
// What is stored on this computer brought up to this build's version (src/storage-version.js), by
// one copy of the panel at a time. A migration that fails leaves the data as it was and is logged
// as the panel's error, by its version and the error's name only (settings hold the OpenAI key).
async function migrateStoredData() {
  if (!inExtension) return;
  const run = () => migrateStorage(chrome.storage.local);
  const result = /** @type {*} */ (await (navigator.locks ? navigator.locks.request('rater-storage-version', run) : run()).catch((error) => ({ error })));
  if (result.error) logCrash(new Error(`stored data not migrated${result.failedAt ? ` to version ${result.failedAt}` : ''}: ${result.error?.name ?? 'Error'}`));
}

// `where`: 'panel', 'recorder' for one the page's recorder caught and told (usage.js
// onRecorderMessage), or 'plan' for a carrier rule that threw while a plan was built (planFor),
// with `at` naming the rule: its carrier, concept and question.
function logCrash(err, where = 'panel', at = null) {
  try {
    if (state.tab?.carrier?.practice) return;
    // An intake without a record (the very crash this log exists for) has no terms to redact. If
    // the redactor itself can't be built, the message is dropped rather than logged unredacted.
    let redact;
    try { redact = state.intake?.record ? redactor(redactionTerms(state.intake.record)) : (x) => x; } catch { redact = () => ''; }
    const event = clientErrorEvent(err, { where, redact });
    const rule = at ? { ...(at.concept ? { concept: at.concept } : {}), ...(at.q ? { q: at.q } : {}) } : {};
    const once = `${where}|${event.error}|${at?.carrier ?? ''}|${at?.concept ?? ''}|${at?.q ?? ''}`;
    if (loggedCrashes.has(once) || loggedCrashes.size >= 20) return;
    loggedCrashes.add(once);
    usage.log({ ...event, ...rule, carrier: at?.carrier ?? state.tab?.carrier?.id ?? null, page: state.tab?.url ? pageOf(state.tab.url) : null });
  } catch { /* logging a crash must never crash */ }
}
onPlanRuleError((error, at) => logCrash(error, 'plan', at));
// A plan for the intake on screen marks the answers that read the agent's corrections (planFor).
onPlanEdits((record) => (state.intake?.record === record ? [...(state.intake.agentEdited ?? []), ...(state.intake.agentDerived ?? [])] : []));
globalThis.addEventListener?.('error', (e) => logCrash(e.error ?? e.message));
globalThis.addEventListener?.('unhandledrejection', (e) => logCrash(e.reason));

function aiSafeText(value) {
  if (value == null) return value;
  const redact = state.intake ? redactor(redactionTerms(state.intake.record)) : (x) => x;
  return redact(String(value)).slice(0, 240);
}

function aiCacheSignature({ tabId, page, model, policy = POLICY_VERSION, contextHash, itemHash, quoteHash }) {
  return [tabId, page, model, policy, contextHash, itemHash, ...(quoteHash ? [quoteHash] : [])].join('\n');
}

function aiDecisionBlocks(x) {
  return x.done === 'auto' && !x.approved && !x.manual && !x.confirmed;
}

// A manual answer observed before a panel reload must remain protected even though the in-memory
// agent-key map is rebuilt. A rejected choice whose current carrier value is still present also
// stays on the existing pending record instead of starting a second AI decision for the same key.
function aiSettledOnPage(tabId, page, item) {
  for (const [sig, x] of state.aiCache) {
    const [t, p] = sig.split('\n');
    if (t !== String(tabId) || p !== page || x.key !== item.key
      || (x.quoteHash && x.quoteHash !== aiFingerprint(state.tab?.url))) continue;
    if (aiDecisionBlocks(x)) return true;
    if (x.manual || x.confirmed || x.approved) return true;
    if (x.rejected && (item.current === x.choice || (item.current != null && item.current !== ''))) return true;
  }
  return false;
}

function aiPendingRecord(sig, x, scope) {
  const [tabId, page, model, policy, contextHash, itemHash] = sig.split('\n');
  return {
    version: 1, scope: x.pendingScope ?? x.scope ?? scope, quoteHash: x.quoteHash ?? null, tabId: Number(tabId), page, model, policy, contextHash, itemHash,
    // Which prompt picked it (luna.js promptHash): told apart, never retired for it.
    promptHash: x.promptHash ?? null,
    key: x.key, label: x.pendingLabel ?? aiSafeText(x.label), choice: x.pendingChoice ?? aiSafeText(x.choice), controlKind: x.controlKind,
    done: x.done, approved: !!x.approved, rejected: !!x.rejected, manual: !!x.manual, confirmed: !!x.confirmed, unconfirmed: !!x.unconfirmed,
    fieldHash: x.fieldHash ?? (x.restored ? null : aiFingerprint([x.key, x.label, x.choice])),
    snapshotHash: x.snapshotHash ?? (x.snapshots ? snapshotFingerprint(x.snapshots) : null),
    origin: aiOriginRecord(x.origin),
    originAmbiguous: !!x.originAmbiguous,
    // Where its protected key lives (the page, with the vehicle/driver on vehicle and driver pages).
    editScope: typeof x.editScope === 'string' ? x.editScope : null,
  };
}

// A write to this computer's storage that failed (a full or broken store): the panel goes on, but
// what it keeps across a reload, or forgets for a new quote, may not be so. It says so where the
// agent works (state.notes.storage, in #storage-note), naming every write that failed since the
// panel opened (`unsaved`), and logs each once as the panel's error, by what failed and the error's
// name (audit 2026-11-07, LEARN-08). Its queue goes on to the next write. `what`: what the panel
// couldn't do ("save which answers you changed"); `err`: the store's error.
const unsaved = new Set();
function persistFailed(what, err) {
  unsaved.add(what);
  const all = [...unsaved];
  const said = all.length > 1 ? `${all.slice(0, -1).join(', ')} or ${all.at(-1)}` : all[0];
  state.notes = { ...state.notes, storage: { tone: 'warn', role: 'alert', title: 'Your edits on this quote may not be remembered',
    text: `The panel couldn't ${said} on this computer. If the panel closes or reloads, or the quote starts again, check the page before filling it: it may add vehicles again, skip ones not added yet or refill answers you changed.`,
    notes: [], compare: [], actions: [] } };
  logCrash(new Error(`storage: couldn't ${what}: ${err?.name ?? 'Error'}`));
}

function persistAiPending() {
  const task = aiPersistQueue.then(async () => {
    const scope = usage.currentSession()?.intakeId;
    const entries = [...state.aiCache.entries()];
    const retired = [...aiRetiredSignatures];
    const managed = new Set([...entries.map(([sig]) => sig), ...retired]);
    const records = entries.filter(([, x]) => x.done === 'auto' && !x.approved)
      .map(([sig, x]) => aiPendingRecord(sig, x, scope)).filter(x => x.scope);
    const existing = await aiPendingStore.get();
    const others = existing.filter(x => !managed.has(aiCacheSignature(x)));
    await aiPendingStore.set([...others, ...records].slice(-200));
    retired.forEach(sig => aiRetiredSignatures.delete(sig));
  });
  aiPersistQueue = task.catch((err) => persistFailed('save the AI answers waiting for you', err));
  return task;
}

async function restoreAiPending() {
  const scope = usage.currentSession()?.intakeId;
  const all = await aiPendingStore.get();
  const valid = all.filter(x => x?.scope && Number.isInteger(x.tabId) && x.page && x.itemHash && x.contextHash);
  // New records follow their physical quote/document even after the intake changes. Legacy
  // records without that identity retain their original intake scope.
  const records = valid.filter(x => x.quoteHash || aiOriginRecord(x.origin) || x.scope === scope);
  for (const x of records) {
    const sig = aiCacheSignature(x);
    if (state.aiCache.has(sig)) continue;
    const retired = x.model !== DEFAULT_MODEL || x.policy !== POLICY_VERSION;
    state.aiCache.set(sig, {
      ...x, restored: true, retired, provider: 'luna', pendingScope: x.scope,
      pendingLabel: x.label, pendingChoice: x.choice, done: 'auto', approved: !!x.approved,
      rejected: !!x.rejected || (retired && !x.approved && !x.manual && !x.confirmed),
      manual: !!x.manual, confirmed: !!x.confirmed, unconfirmed: !!x.unconfirmed,
      error: x.unconfirmed ? 'the answer was sent but could not be confirmed; review the page before continuing' : null,
      tip: '', checks: [], leave: false,
      origin: aiOriginRecord(x.origin), originAmbiguous: !!x.originAmbiguous,
      applyable: true, autoOk: !retired, contextKey: null, snapshots: null,
    });
  }
  if (valid.length !== all.length) await aiPendingStore.set(valid);
}

// An intake replacement can discard suggestions, but an answer already sent to the carrier
// remains a review hold in its original quote until the agent settles it or its document is gone.
function discardAiSuggestions() {
  for (const [sig, x] of state.aiCache) if (!aiDecisionBlocks(x)) {
    state.aiCache.delete(sig);
    aiRetiredSignatures.add(sig);
  }
}

// `tabId`, `agentKeys`: a fill's own tab and its maps, when its results come back after the
// agent moved to another tab (rememberFill); by default the tab in front.
function persistAgentKeys(tabId = state.tab?.id, agentKeys = state.agentKeys) {
  const scope = usage.currentSession()?.intakeId;
  if (!scope || !Number.isInteger(tabId)) return Promise.resolve();
  const records = [...agentKeys].filter(([, keys]) => keys.size)
    .map(([page, keys]) => ({ scope, tabId, page, keys: [...keys] }));
  const task = agentKeysQueue.then(async () => {
    const existing = await agentKeysStore.get();
    await agentKeysStore.set([...existing.filter(x => x.scope !== scope || x.tabId !== tabId), ...records]);
  });
  agentKeysQueue = task.catch((err) => persistFailed('save which answers you changed', err));
  return agentKeysQueue;
}

// A paused recorder may resume after the panel moved to another tab/intake/entity. Guarded
// edits still belong to the captured origin, whose tab snapshot may already have been saved.
// Merge only field keys into that origin's ledger; never persist a label, answer or snapshot.
function persistGuardedEdits(origin, editedKeys) {
  const additions = editedKeys.filter(key => typeof key === 'string' && key);
  if (!additions.length || origin.epoch !== (state.agentKeysEpochs?.get(origin.scope) ?? 0)) return Promise.resolve();
  const merge = (pages) => {
    if (!pages) return;
    const keys = pages.get(origin.page) ?? new Set();
    for (const key of additions) keys.add(key);
    pages.set(origin.page, keys);
  };
  merge(origin.keys);
  if (usage.currentSession()?.intakeId === origin.scope) {
    merge(state.tab?.id === origin.tabId ? state.agentKeys : state.tabSessions?.get(origin.tabId)?.agentKeys);
  }
  if (!origin.scope || !Number.isInteger(origin.tabId)) return Promise.resolve();
  const keys = [...origin.keys.get(origin.page)];
  const task = agentKeysQueue.then(async () => {
    if (origin.epoch !== (state.agentKeysEpochs?.get(origin.scope) ?? 0)) return;
    const existing = await agentKeysStore.get();
    if (origin.epoch !== (state.agentKeysEpochs?.get(origin.scope) ?? 0)) return;
    const matches = record => record.scope === origin.scope && record.tabId === origin.tabId && record.page === origin.page;
    const merged = new Set(existing.filter(matches).flatMap(record => record.keys ?? []).filter(key => typeof key === 'string' && key));
    for (const key of keys) merged.add(key);
    await agentKeysStore.set([...existing.filter(record => !matches(record)),
      { scope: origin.scope, tabId: origin.tabId, page: origin.page, keys: [...merged] }]);
  });
  agentKeysQueue = task.catch((err) => persistFailed('save which answers you changed', err));
  return agentKeysQueue;
}

async function restoreAgentKeys(tabId) {
  const scope = usage.currentSession()?.intakeId;
  if (!scope || !Number.isInteger(tabId)) return;
  const records = await agentKeysStore.get();
  if (state.tab?.id !== tabId || usage.currentSession()?.intakeId !== scope) return;
  for (const x of records) {
    if (x.scope !== scope || x.tabId !== tabId || typeof x.page !== 'string' || !Array.isArray(x.keys)) continue;
    const keys = state.agentKeys.get(x.page) ?? new Set();
    for (const key of x.keys) if (typeof key === 'string' && key) keys.add(key);
    state.agentKeys.set(x.page, keys);
  }
}

// Forgets one intake's edit keys and helper records on every tab (Clear). Until the 2026-10-08
// audit this wiped every intake's: coming back to a client whose quote was still open then added
// its vehicles again and refilled what the agent had corrected. Nothing without a scope.
function clearAgentKeys(scope) {
  if (!scope) return Promise.resolve();
  // Cancel that intake's in-flight origin writes before waiting on either persistence queue.
  const epochs = state.agentKeysEpochs ??= new Map();
  epochs.set(scope, (epochs.get(scope) ?? 0) + 1);
  const task = agentKeysQueue.then(async () => agentKeysStore.set((await agentKeysStore.get()).filter((x) => x.scope !== scope)));
  agentKeysQueue = task.catch((err) => persistFailed('forget which answers you changed', err));
  const done = doneActionsQueue.then(() => Promise.all([doneActionsStore.clear(scope), unitFormsStore.clear(scope)])).then(() => {});
  doneActionsQueue = done.catch((err) => persistFailed('forget the buttons and vehicles already done', err));
  // Done once the helper records are gone too: the same PDF loaded again right after a Clear must
  // not get the cleared intake's helper ids back (units taken as already added; Codex on PR #65).
  // A removal that failed fails the Clear or New quote too, rather than finishing as if it worked
  // (CodeRabbit on PR #395); the queues go on. persistFailed has said and logged it, so it fails
  // with STORAGE_SAID, which the caller lets go (storageSaid), rather than the store's own message,
  // which a crash log would take again, unredacted once the client is cleared.
  return Promise.all([task, done]).catch(() => { throw Object.assign(new Error('storage: said in the panel'), { name: STORAGE_SAID }); });
}
const STORAGE_SAID = 'StorageSaid';

// The intakes whose New quote may have removed some of the last quote's records and not all
// (newQuote): the quote on screen lost them, so no fill runs for that intake, after a Clear, another
// intake or the panel opening again too, until a New quote for it finishes (the maintainer,
// 2026-11-07). Kept in chrome.storage.session (`store`), one key per intake (`fillsHeld:<intake>`),
// so two panels holding different intakes never write over each other's hold, and in this panel's
// memory. New quote holds its intake before it removes anything and doesn't start if that can't be
// saved, so a hold is never only in memory; it lets go once the records are gone. A hold that can't
// be read holds its intake (fail closed) (CodeRabbit on PR #395).
const FILLS_HELD_PREFIX = 'fillsHeld:';
const FILLS_HELD_NOTE = 'The new quote didn’t start: this computer couldn’t let go of the last quote’s records. Nothing fills until it does: press New quote again.';
const heldIntakes = new Set();
const heldKey = (intakeId) => `${FILLS_HELD_PREFIX}${intakeId}`;
// Held, saved: true; false when it couldn't be saved (said, and logged).
async function holdFills(intakeId) {
  if (!intakeId) return true;
  heldIntakes.add(intakeId);
  try {
    await store.set(heldKey(intakeId), true);
    return true;
  } catch (err) {
    persistFailed('keep that this quote waits for New quote', err);
    return false;
  }
}
async function releaseFills(intakeId) {
  if (!intakeId) return;
  heldIntakes.delete(intakeId);
  try {
    await store.remove(heldKey(intakeId));
  } catch (err) {
    persistFailed('forget that this quote waited for New quote', err);
  }
}
async function fillsHeld(intakeId) {
  if (!intakeId) return false;
  if (heldIntakes.has(intakeId)) return true;
  try {
    return (await store.get(heldKey(intakeId))) === true;
  } catch (err) {
    logCrash(err);
    return true;
  }
}
// A Clear's or New quote's catch: a failure persistFailed already said goes no further; any other
// is thrown again (a crash, logged as one).
function storageSaid(err) {
  if (err?.name !== STORAGE_SAID) throw err;
}

// On loading an intake: its own records stay (a PDF dropped again is the same intake, and its
// quote tabs may still be open), and so do other intakes' until there are more than KEEP_INTAKES
// of them or one hasn't been loaded for KEEP_INTAKE_DAYS; a record from before intakes were
// stamped counts from now. Returns the intakes whose records were let go.
async function pruneAgentRecords(current, now = Date.now()) {
  if (!current) return [];
  const seen = await intakesSeenStore.get();
  seen[current] = new Date(now).toISOString();
  const [keys, doneScopes, unitScopes] = await Promise.all([agentKeysStore.get(), doneActionsStore.scopes(), unitFormsStore.scopes()]);
  for (const scope of new Set([...keys.map((x) => x.scope), ...doneScopes, ...unitScopes])) if (scope && !seen[scope]) seen[scope] = seen[current];
  const others = Object.keys(seen).filter((scope) => scope !== current).sort((a, b) => Date.parse(seen[b]) - Date.parse(seen[a]));
  const gone = others.filter((scope, i) => i >= KEEP_INTAKES - 1 || now - Date.parse(seen[scope]) > KEEP_INTAKE_DAYS * 86_400_000);
  for (const scope of gone) delete seen[scope];
  await intakesSeenStore.set(seen);
  // An older intake's records that couldn't be removed stay until the next load: that never stops
  // this intake loading (persistFailed has said it).
  await Promise.all(gone.map((scope) => clearAgentKeys(scope).catch(() => {})));
  return gone;
}

function persistDoneActions(tabId = state.tab?.id, doneActions = state.doneActions) {
  const scope = usage.currentSession()?.intakeId;
  if (!scope || !Number.isInteger(tabId)) return Promise.resolve();
  const ids = [...doneActions].filter((id) => typeof id === 'string');
  doneActionsQueue = doneActionsQueue.then(() => doneActionsStore.set(scope, tabId, ids)).catch((err) => persistFailed('save the buttons and vehicles already done', err));
  return doneActionsQueue;
}

// The tab's unit forms (state.unitForms), saved like its helper records: as they are now.
function persistUnitForms(tabId = state.tab?.id, unitForms = state.unitForms) {
  const scope = usage.currentSession()?.intakeId;
  if (!scope || !Number.isInteger(tabId)) return Promise.resolve();
  const forms = JSON.parse(JSON.stringify(unitForms ?? {}));
  doneActionsQueue = doneActionsQueue.then(() => unitFormsStore.set(scope, tabId, forms)).catch((err) => persistFailed('save which vehicle each form is for', err));
  return doneActionsQueue;
}

// Once per tab and intake while the panel is open (after a reload): later arrivals keep the
// panel's own set, which may have dropped a button to run again (Print / Send on a return). The
// tab's unit forms come back with them; a form the panel has bound since keeps its own unit.
const doneRestored = new Set();
// The reports of a quote tab's pages, kept for the browser session (`store`, storage.session: gone
// when the browser closes), so the panel opened again shows what it showed (W43-39, 2026-10-22:
// opened again three times on one quote, it came back empty each time). Each is kept as the fill
// results it was made from (`REPORT_PARTS` of each frame), the last REPORTS_KEPT per tab and intake
// within about REPORTS_BYTES (the store's 10 MB also holds the intake and its PDF), and made again from them when the panel opens on that tab, marked as from its fill's time
// (`restoredAt`). The answers of the one in front are read back from the page (refreshAnswers).
const REPORTS_PREFIX = 'reports:';
const REPORTS_KEPT = 30;
const REPORTS_BYTES = 512 * 1024;
const REPORT_PARTS = ['fields', 'filled', 'kept', 'failed', 'noData', 'leftRequired', 'unknown', 'checks', 'actions', 'blocked', 'skipped',
  'halted', 'reason', 'stepUnread', 'stepKey', 'notDrawn', 'advanced', 'advanceDue', 'unlisted', 'held', 'covered', 'coveredHelpers', 'renamed', 'pageChanged'];
const reportsRestored = new Set();
let reportsQueue = Promise.resolve();
function keepReport(tabId, saved) {
  const scope = usage.currentSession()?.intakeId;
  if (!scope || !Number.isInteger(tabId)) return;
  const frames = saved.frames.map((f) => Object.fromEntries(REPORT_PARTS.filter((k) => f[k] !== undefined).map((k) => [k, f[k]])));
  reportsQueue = reportsQueue.then(async () => {
    const was = await store.get(`${REPORTS_PREFIX}${tabId}`);
    const entries = [...(was?.scope === scope && Array.isArray(was.entries) ? was.entries : []).filter((e) => e.key !== saved.key), { ...saved, frames }].slice(-REPORTS_KEPT);
    // The oldest go first; the newest stays.
    let size = entries.reduce((n, e) => n + JSON.stringify(e).length, 0);
    while (entries.length > 1 && size > REPORTS_BYTES) size -= JSON.stringify(entries.shift()).length;
    await store.set(`${REPORTS_PREFIX}${tabId}`, { scope, entries });
  }).catch((err) => persistFailed("save this page's report", err));
}
// Forgets kept reports as dropReports forgets shown ones (`drop` gets each with its tabId): a new
// or cleared client, a closed tab, one page's.
function forgetKeptReports(drop) {
  reportsQueue = reportsQueue.then(async () => {
    for (const k of (await store.keys()).filter((key) => key.startsWith(REPORTS_PREFIX))) {
      const was = await store.get(k);
      const tabId = Number(k.slice(REPORTS_PREFIX.length));
      const entries = (Array.isArray(was?.entries) ? was.entries : []).filter((e) => !drop({ ...e, tabId }));
      await (entries.length ? store.set(k, { ...was, entries }) : store.remove(k));
    }
  }).catch((err) => persistFailed("forget the pages' reports", err));
}
async function restoreReports(tabId) {
  const scope = usage.currentSession()?.intakeId;
  const done = `${scope}|${tabId}`;
  if (!scope || !Number.isInteger(tabId) || reportsRestored.has(done)) return;
  const was = await store.get(`${REPORTS_PREFIX}${tabId}`).catch(() => null);
  const carrier = state.tab?.carrier;
  // Once, and only once the tab shows a rater for this intake: one opened elsewhere first gets its
  // reports when it comes to the rater.
  if (reportsRestored.has(done) || state.tab?.id !== tabId || !carrier || !state.intake || usage.currentSession()?.intakeId !== scope) return;
  reportsRestored.add(done);
  if (was?.scope !== scope || !Array.isArray(was.entries)) return;
  // What those fills gave, the newest last: a fill since the panel opened knows its own (state.filled).
  const given = new Map();
  for (const e of was.entries) {
    if (!String(e?.key ?? '').startsWith(`${tabId}|`)) continue;
    for (const f of Array.isArray(e.frames) ? e.frames : []) for (const x of Array.isArray(f?.filled) ? f.filled : []) if (x?.key) given.set(x.key, { path: x.path ?? null, shown: x.shown ?? null });
  }
  state.givenEarlier?.set(tabId, { scope, given });
  // A report a fill made since the panel opened is newer: kept. Each keeps its key, which holds
  // its step on a one-address application (GEICO, AmWINS): the tab's step may not be known yet.
  // Each is made again as the page is now (liveFrames): the page in front's read once for all its
  // items before it shows (a question gone since never shows again), another page's with nothing
  // said of its page until it is in front (checkItems).
  const front = currentReportKey();
  for (const e of was.entries) {
    if (!e?.key || !String(e.key).startsWith(`${tabId}|`) || state.reports.has(e.key) || !Array.isArray(e.frames)) continue;
    const active = { ...firstUnits(), ...(e.active ?? {}) };
    const plan = planFor(state.intake.record, carrier, active);
    const live = e.key === front ? await liveItems(tabId, carrier, [...reviewItems(e.frames), ...answerItems(e.frames)], plan) : null;
    // A fill, another tab or another intake since the page was read: not made again here.
    if (state.reports.has(e.key) || state.tab?.id !== tabId || usage.currentSession()?.intakeId !== scope) continue;
    renderReport(liveFrames(e.frames, live), { tabId, page: e.page, carrier, active, plan, stopped: !!e.stopped, leftOut: !!e.leftOut, keptKey: e.key, restoredAt: e.at ?? Date.now(), filledBefore: e.filledBefore });
  }
  refreshAnswers();
}

// What a quote tab's fills have been through, kept for the browser session (`store`, storage.session)
// so the panel opened again goes on as it was (audit 2026-11-07, FLOW-06): the steps continued from
// (`doneSteps`: a step the agent goes back to isn't continued again), the pages filled (`autoPages`:
// their follow-up questions fill by themselves), automatic filling paused (`autoPaused`), the lost
// Continues clicked a second time (`advanceRetried`), and the state the tab's quote was picked for
// (`quoteState`, with "<state> is right"). Keys and ids only, no answer. One storage key per tab;
// all but the quote state are the loaded intake's (`scope`), as the tab's quote state outlives the
// intake (state.quoteStates). The tab's step and stop screen aren't kept: the page is read for them
// as the panel opens (scheduleLayout, noteStep), and one kept could be one the agent has left.
const JOURNAL_PREFIX = 'journal:';
const journalWritten = new Map(); // tab id -> the journal as last stored (merged, before its read-back), as JSON
const journalRestored = new Set();
// tab id -> what this copy took out of the tab's journal before reading it back (keepJournal's
// `dropped`: 'quoteState', 'autoPaused', or `step:<doneSteps key>`), so the stored copy doesn't
// bring it back.
const journalDropped = new Map();
let journalQueue = Promise.resolve();
const journalIds = (list) => (Array.isArray(list) ? list : []).filter((x) => typeof x === 'string' && x);
function journalOf(tabId) {
  const maps = state.tab?.id === tabId ? state : state.tabSessions.get(tabId);
  const pick = state.quoteStates.get(tabId);
  return { scope: usage.currentSession()?.intakeId ?? null, doneSteps: [...(maps?.doneSteps ?? [])], autoPages: [...(maps?.autoPages ?? [])],
    autoPaused: !!maps?.autoPaused, advanceRetried: [...(maps?.advanceRetried ?? [])], agentPageEdits: [...(maps?.agentPageEdits ?? [])], quoteState: pick ? { ...pick } : null };
}
// A tab's journal not yet read back for this intake (restoreJournal) adds to the stored one rather
// than replacing it: a recorder message or a fill ending before the panel came to the tab would
// otherwise leave it with only what this copy learned. What this copy took out meanwhile
// (`dropped`) isn't taken from the stored one.
function journalMerged(was, journal, dropped = new Set()) {
  if (!was || typeof was !== 'object') return journal;
  const same = !!journal.scope && was.scope === journal.scope;
  const union = (key, prefix = '') => (same ? [...new Set([...journalIds(was[key]).filter((x) => !dropped.has(`${prefix}${x}`)), ...journal[key]])] : journal[key]);
  const pick = !dropped.has('quoteState') && was.quoteState && typeof was.quoteState.carrier === 'string' && typeof was.quoteState.code === 'string' && was.quoteState.code ? was.quoteState : null;
  return { ...journal, doneSteps: union('doneSteps', 'step:'), autoPages: union('autoPages'), autoPaused: journal.autoPaused || (same && was.autoPaused === true && !dropped.has('autoPaused')),
    advanceRetried: union('advanceRetried'), agentPageEdits: union('agentPageEdits'), quoteState: journal.quoteState ?? pick };
}
// Called where a tab's fill ends and where its quote state changes; written only when it changed.
// `dropped`: what the caller just took out (a quote state forgotten, a pause lifted, a step to
// continue from again), kept from coming back while the tab's journal isn't read back yet.
function keepJournal(tabId, { dropped = [] } = {}) {
  if (!Number.isInteger(tabId)) return journalQueue;
  const journal = journalOf(tabId);
  const restored = journalRestored.has(`${journal.scope}|${tabId}`);
  // A removal is always written: what is stored may still hold it.
  if (dropped.length) journalWritten.delete(tabId);
  if (!restored && dropped.length) journalDropped.set(tabId, new Set([...(journalDropped.get(tabId) ?? []), ...dropped]));
  const json = JSON.stringify(journal);
  if (journalWritten.get(tabId) === json) return journalQueue;
  const key = `${JOURNAL_PREFIX}${tabId}`;
  journalQueue = journalQueue.then(async () => {
    const out = restored ? journal : journalMerged(await store.get(key), journal, journalDropped.get(tabId));
    await store.set(key, out);
    journalWritten.set(tabId, JSON.stringify(out));
  }).catch(() => { journalWritten.delete(tabId); }); // not stored: the next call writes it again
  return journalQueue;
}
// A new or cleared client, or the same PDF loaded again, starts the fills over: every tab's
// journal keeps only its quote state. A closed tab's goes (`tabId`).
function forgetJournals(tabId = null) {
  journalQueue = journalQueue.then(async () => {
    for (const k of (await store.keys()).filter((key) => key.startsWith(JOURNAL_PREFIX))) {
      const id = Number(k.slice(JOURNAL_PREFIX.length));
      if (tabId != null && id !== tabId) continue;
      journalWritten.delete(id);
      if (tabId != null) journalDropped.delete(id);
      const was = tabId == null ? await store.get(k) : null;
      await (was?.quoteState ? store.set(k, { scope: null, quoteState: was.quoteState }) : store.remove(k));
    }
  }).catch(() => {});
  return journalQueue;
}
// Once per tab and intake while the panel is open, as the panel comes to the tab (refreshTab): what
// the panel has learned since it opened stays, and the journal adds to it.
async function restoreJournal(tabId) {
  const scope = usage.currentSession()?.intakeId ?? null;
  const done = `${scope}|${tabId}`;
  if (!Number.isInteger(tabId) || journalRestored.has(done)) return;
  await journalQueue; // a reset's forgetting still queued is done first
  const was = await store.get(`${JOURNAL_PREFIX}${tabId}`).catch(() => null);
  if (state.tab?.id !== tabId || (usage.currentSession()?.intakeId ?? null) !== scope || journalRestored.has(done)) return;
  journalRestored.add(done);
  // What this copy took out before now (keepJournal's `dropped`) stays out.
  const dropped = journalDropped.get(tabId) ?? new Set();
  journalDropped.delete(tabId);
  if (!was || typeof was !== 'object') return;
  const pick = was.quoteState;
  if (!state.quoteStates.has(tabId) && !dropped.has('quoteState') && pick && typeof pick.carrier === 'string' && typeof pick.code === 'string' && pick.code) {
    state.quoteStates.set(tabId, { carrier: pick.carrier, code: pick.code, session: pick.session ?? null, dismissed: typeof pick.dismissed === 'string' ? pick.dismissed : null });
  }
  if (scope && was.scope === scope) {
    for (const key of journalIds(was.doneSteps)) if (!dropped.has(`step:${key}`)) state.doneSteps.add(key);
    for (const page of journalIds(was.autoPages)) state.autoPages.add(page);
    for (const key of journalIds(was.advanceRetried)) state.advanceRetried.add(key);
    for (const key of journalIds(was.agentPageEdits)) (state.agentPageEdits ??= new Set()).add(key);
    if (was.autoPaused === true && !dropped.has('autoPaused')) state.autoPaused = true;
  }
  // What this copy learned before reading it, stored with it; nothing written when they agree.
  const json = JSON.stringify(journalOf(tabId));
  // Stored otherwise (another copy wrote it since, say): written out whatever was cached.
  if (JSON.stringify(was) === json) journalWritten.set(tabId, json);
  else { journalWritten.delete(tabId); await keepJournal(tabId); }
}

async function restoreDoneActions(tabId) {
  const scope = usage.currentSession()?.intakeId;
  if (!scope || !Number.isInteger(tabId) || doneRestored.has(`${scope}|${tabId}`)) return;
  await doneActionsQueue; // a Clear's removal still queued is done first
  const [ids, forms] = await Promise.all([doneActionsStore.get(scope, tabId), unitFormsStore.get(scope, tabId)]);
  if (state.tab?.id !== tabId || usage.currentSession()?.intakeId !== scope) return;
  doneRestored.add(`${scope}|${tabId}`);
  for (const id of Array.isArray(ids) ? ids : []) if (typeof id === 'string' && id) state.doneActions.add(id);
  const mine = state.unitForms ??= { vehicles: {}, drivers: {}, trailers: {} };
  for (const list of ['vehicles', 'drivers', 'trailers']) {
    const kept = forms?.[list] && typeof forms[list] === 'object' ? forms[list] : {};
    for (const [id, i] of Object.entries(kept)) if (id && Number.isInteger(i) && i >= 0 && !Object.hasOwn(mine[list] ??= {}, id)) mine[list][id] = i;
  }
}

// Durable decisions store display text separately from the exact live-value fingerprint.
function aiCurrentAnswerPresent(frames, x) {
  const entries = (Array.isArray(frames) ? frames : []).flatMap(frame => aiSnapshotFields(frame)
    .map(field => ({ frame, field })));
  const origin = aiOriginRecord(x.origin);
  if (x.originAmbiguous) return false;
  if (origin) {
    const matches = entries.filter(({ field }) => field.key === x.key
      && aiQuestionHash(field) === origin.questionHash);
    if (matches.length !== 1) return false;
    const [{ frame, field }] = matches;
    return frame.frameId === origin.frameId && frame.documentId === origin.documentId
      && aiLiveFieldHash(field) === origin.fieldHash;
  }
  // Older records have no frame identity. They can be confirmed only when their whole-page
  // snapshot is unchanged; a matching key or display string cannot prove the originating frame.
  const matches = entries.filter(({ field }) => field.key === x.key);
  return !!(x.snapshotHash && snapshotHashMatches(frames, x.snapshotHash))
    && matches.length === 1 && (!x.fieldHash || aiLiveFieldHash(matches[0].field) === x.fieldHash);
}

async function settleRejectedAi(page, changes, sender, tabId = state.tab?.id) {
  if (!Number.isInteger(sender?.frameId) || typeof sender.documentId !== 'string') return false;
  const tab = state.tab, intake = state.intake;
  const eligible = [...state.aiCache].filter(([sig, x]) => {
    const [cachedTab, cachedPage] = sig.split('\n');
    return cachedTab === String(tabId) && cachedPage === page && x.done === 'auto' && !x.approved && !x.manual && !x.confirmed
      && (!x.quoteHash || x.quoteHash === aiFingerprint(tab?.url));
  });
  let fresh = null;
  if (eligible.some(([, x]) => !x.origin && !x.originAmbiguous)) {
    try { fresh = await runKit(tabId, tab.carrier, () => (globalThis.__raterKit?.decisionSnapshot() ?? null)); } catch { /* page navigating */ }
  }
  if (state.tab?.id !== tabId || state.tab?.url !== tab?.url || state.intake !== intake) return false;
  let changed = false;
  for (const [sig, x] of eligible) {
    if (state.aiCache.get(sig) !== x || x.originAmbiguous) continue;
    let questionHash = x.origin?.questionHash;
    if (x.origin) {
      if (sender.frameId !== x.origin.frameId || sender.documentId !== x.origin.documentId) continue;
    } else {
      // An old record has no origin. A trusted edit must target the single live question with
      // this key, in the sender's current document; another frame's copy cannot settle it.
      const matches = (Array.isArray(fresh) ? fresh : []).flatMap(frame => aiSnapshotFields(frame)
        .filter(field => field.key === x.key).map(field => ({ frame, field })));
      if (matches.length !== 1 || matches[0].frame.frameId !== sender.frameId
        || matches[0].frame.documentId !== sender.documentId) continue;
      questionHash = aiQuestionHash(matches[0].field);
    }
    if (!changes.some(c => c?.key === x.key
      && aiQuestionHash({ key: c.key, label: c.label }) === questionHash)) continue;
    x.manual = true;
    changed = true;
  }
  if (changed) persistAiPending();
  return changed;
}

// Missing injection results alone can mean denied access. Retire a missing source document only
// when Chrome explicitly reports that it no longer exists; other failures keep the hold.
async function aiDocumentGone(tabId, documentId, carrier) {
  try {
    await chrome.scripting.executeScript({ target: { tabId, documentIds: [documentId] },
      world: worldFor(carrier), func: () => true });
    return false;
  } catch (e) {
    return /No (?:document|frame) with id .+ in tab with id/i.test(String(e?.message ?? e));
  }
}

async function retireAiOrigins(ctx, frames = null) {
  const current = () => state.tab?.id === ctx.tabId && state.tab?.url === ctx.tabUrl
    && state.intake === ctx.intake;
  if (!current()) return false;
  const quoteHash = aiFingerprint(ctx.tabUrl);
  const entries = [...state.aiCache].filter(([sig, x]) => sig.split('\n')[0] === String(ctx.tabId)
    && x.done === 'auto' && (x.quoteHash || aiOriginRecord(x.origin)));
  if (!entries.length) return false;
  if (frames == null && entries.some(([, x]) => x.origin && (!x.quoteHash || x.quoteHash === quoteHash))) {
    try { frames = await runKit(ctx.tabId, ctx.carrier, () => (globalThis.__raterKit?.decisionSnapshot() ?? null)); }
    catch { frames = null; }
  }
  if (!current()) return false;
  const known = Array.isArray(frames) ? frames.filter(f => Number.isInteger(f?.frameId)
    && typeof f.documentId === 'string') : [];
  const retiring = [];
  for (const [sig, x] of entries) {
    if (state.aiCache.get(sig) !== x) continue;
    let gone = !!x.quoteHash && x.quoteHash !== quoteHash;
    const origin = aiOriginRecord(x.origin);
    if (!gone && origin && known.length) {
      const replacement = known.find(f => f.frameId === origin.frameId);
      if (replacement) gone = replacement.documentId !== origin.documentId;
      else gone = await aiDocumentGone(ctx.tabId, origin.documentId, ctx.carrier);
    }
    if (!current()) return false;
    if (gone) retiring.push([sig, x]);
  }
  let changed = false;
  for (const [sig, x] of retiring) if (state.aiCache.get(sig) === x) {
    state.aiCache.delete(sig);
    aiRetiredSignatures.add(sig);
    // From the vehicle/driver the pick was made on, not whichever is active now.
    state.agentKeys.get(x.editScope ?? editScope(sig.split('\n')[1]))?.delete(x.key);
    changed = true;
  }
  if (changed) {
    await persistAiPending();
    await persistAgentKeys();
  }
  return changed;
}

export { $, framesReady, logCrash, noteFrameTimeout, traced, whenFrameLate, storageSaid, FILLS_HELD_NOTE, fillsHeld, holdFills, releaseFills, aiActionCurrent, aiAnswerOrigin, aiCacheSignature, aiCurrentAnswerPresent, aiDecisionBlocks, aiFingerprint, aiItemFingerprint, aiLiveFieldHash, aiOriginRecord, aiQuestionHash, aiRetiredSignatures, aiSafeText, aiSettledOnPage, aiSnapshotFieldMatches, clearAgentKeys, discardAiSuggestions, doneRestored, forgetKeptReports, keepReport, memory, migrateStoredData, persistAgentKeys, persistAiPending, persistDoneActions, persistGuardedEdits, persistUnitForms, pruneAgentRecords, restoreAgentKeys, restoreAiPending, restoreDoneActions, restoreReports, retireAiOrigins, settleRejectedAi, snapshotFingerprint, snapshotHashMatches, snapshotsEqual, state, store, switchOn, testIntakes, clearKeptWork, forgetKeptWork, keptWorkCleared, keptWorkLocal, forgetJournals, keepJournal, restoreJournal };
