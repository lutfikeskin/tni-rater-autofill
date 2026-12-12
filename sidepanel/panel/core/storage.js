// Persist intake and tab records, their opaque identifiers and write queues.
import { state } from './state.js';
import * as usage from '../../usage-log.js';
import { persistFailed } from './recovery.js';
import { inExtension } from '../env.js';
/** @import { StoredLocal } from '../../../types.js' */
import { pruneKeptWork } from '../../../src/kept-work.js';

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

export { aiFingerprint, clearAgentKeys, doneRestored, memory, persistAgentKeys, persistDoneActions, persistGuardedEdits, persistUnitForms, pruneAgentRecords, restoreAgentKeys, restoreDoneActions, store, testIntakes, clearKeptWork, forgetKeptWork, keptWorkCleared, keptWorkLocal, STORAGE_SAID, aiPendingStore };
