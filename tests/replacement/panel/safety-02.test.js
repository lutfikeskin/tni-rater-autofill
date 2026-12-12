// Replaces test/sidepanel-safety.test.mjs lines 1529–3066: the tab the panel follows, the AI picks' holds and their ledger, units entered, tab journals and the work kept on this computer.
import fs from 'node:fs';
import * as pdfjsNode from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterEach, expect, test, vi } from 'vitest';
import { assistContextKey, collectItems } from '../../../src/ai/common.js';
import { DEFAULT_MODEL, POLICY_VERSION } from '../../../src/ai/luna.js';
import { PROVIDERS } from '../../../src/ai/providers.js';
import { amwins } from '../../../src/carriers/amwins.js';
import { geico } from '../../../src/carriers/geico.js';
import { progressive } from '../../../src/carriers/progressive.js';
import { readIntakeFields } from '../../../src/intake.js';
import { KEPT_WORK_MS } from '../../../src/kept-work.js';
import { normalizeIntake } from '../../../src/normalize.js';
import { buildPlan } from '../../../src/plan.js';
import { makeChrome } from './chrome-fake.js';
import { eventsOf, loadPanel, put } from './harness.js';

/** @typedef {import('./chrome-fake.js').FakeChrome} FakeChrome */
/** @typedef {import('./chrome-fake.js').Injection} Injection */
/** @typedef {import('../../../types.js').FillReport} FillReport */

/** What a panel started without waiting for (its reads, its drawing) has ended: it never draws into the next one's page. */
async function settled() {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(async () => {
  vi.useRealTimers();
  await settled();
  vi.unstubAllGlobals();
  globalThis.__raterKit = undefined;
});

const quoteTab = (/** @type {number} */ id, page = 'AddVehicle') => ({
  id,
  url: `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${page}`,
});
const geicoTab = (/** @type {number} */ id, extra = {}) => ({
  id,
  url: 'https://gateway.geico.com/quote#/vehicles',
  windowId: 1,
  ...extra,
});

/**
 * The carrier's page as the kit in it answers: every call the panel makes into the tab's frames runs
 * against `kit` (one top frame), the kit's own scripts going in as nothing.
 * @param {FakeChrome} chrome
 * @param {Record<string, unknown>} kit
 */
function pageWithKit(chrome, kit) {
  globalThis.__raterKit = /** @type {import('../../../types.js').RaterKit} */ (
    /** @type {unknown} */ ({ version: 'test', build: '1', ...kit })
  );
  chrome.answer.executeScript = (injection) => [
    {
      frameId: 0,
      documentId: 'doc-0',
      result: injection.func ? injection.func(...(injection.args ?? [])) : undefined,
    },
  ];
}

// The page's answers are drawn by the panel's React views (feed-view.jsx), which the harness doesn't
// mount: the hosts the panel fills there (the report, an earlier page's, the live questions) stand in.
function feedHosts() {
  for (const id of ['report', 'past', 'live-root'])
    if (!document.getElementById(id))
      document.body.append(Object.assign(document.createElement('div'), { id }));
}

// A loaded intake as the panel keeps one: its record, with no checks raised or done yet.
const intakeOf = (/** @type {Record<string, unknown>} */ record) => ({
  record,
  warnings: [],
  done: [],
  agentEdited: [],
});

/** @param {unknown[]} frames */
const reports = (frames) => /** @type {FillReport[]} */ (/** @type {unknown} */ (frames));

/**
 * The panel on the Progressive quote tab 1 with `front` the tab in front, after it looked again.
 * @param {{ quote?: { id: number, url: string }, front: Record<string, unknown> & { id: number }, open?: boolean, intake?: boolean, patch?: Record<string, unknown> }} setup
 */
async function following({ quote = quoteTab(1), front, open = true, intake = true, patch = {} }) {
  const chrome = makeChrome();
  if (open) chrome.openTab({ ...quote, active: false });
  chrome.openTab({ ...front, active: true });
  const panel = await loadPanel({ chrome });
  feedHosts();
  put(panel.core.state, {
    intake: intake ? intakeOf({}) : null,
    tab: { ...quote, carrier: progressive },
    ...patch,
  });
  await panel.tab.refreshTab();
  return panel.core.state;
}

test('another rater tab is followed when the quote has not started, when the quote tab opened it, or once the quote tab is gone', async () => {
  // No fill on the tab yet: the panel follows the rater tab in front, as before.
  expect((await following({ front: geicoTab(2) })).tab.id).toBe(2);
  // A fill running on the quote tab is a quote under way.
  expect(
    (await following({ front: geicoTab(2), patch: { filling: true, fillingFor: { tabId: 1 } } }))
      .tab.id,
  ).toBe(1);
  // Progressive's home page opens the quote in a new tab: the quote moving on, followed.
  const opened = await following({
    quote: quoteTab(1, 'Home'),
    front: { ...quoteTab(3, 'BusinessOwnerInfo'), windowId: 1, openerTabId: 1 },
    patch: { autoPages: new Set(['Home']) },
  });
  expect(opened.tab.id).toBe(3);
  // Another tab of the same carrier (another client's quote): held, said as another tab.
  const same = await following({
    front: { ...quoteTab(4), windowId: 1 },
    patch: { doneActions: new Set(['lookupVin:0']) },
  });
  expect(same.tab.id).toBe(1);
  expect(same.cards.held.title).toMatch(/^Another Progressive tab is in front/);
  expect(same.cards.held.actions[0].label).toBe('Quote on this tab');
  // The quote tab closed (or left the rater): the rater tab in front is followed.
  const closed = await following({
    front: geicoTab(2),
    open: false,
    patch: { autoPages: new Set(['AddVehicle']) },
  });
  expect(closed.tab.id).toBe(2);
  expect(closed.cards.held).toBe(null);
  // No intake: the panel follows the tab in front.
  expect(
    (
      await following({
        front: geicoTab(2),
        intake: false,
        patch: { autoPages: new Set(['AddVehicle']) },
      })
    ).tab.id,
  ).toBe(2);
});

/** @typedef {{ frameId: number, documentId: string, kit: Record<string, unknown> }} KitFrame */

/** @typedef {{ promise: Promise<void>, release: () => void, fail: (err: Error) => void }} Deferred */
/** @returns {Deferred} */
function deferred() {
  /** @type {() => void} */
  let release = () => {};
  /** @type {(err: Error) => void} */
  let fail = () => {};
  const promise = new Promise((resolve, reject) => {
    release = () => resolve(undefined);
    fail = reject;
  });
  return { promise, release, fail };
}

/**
 * The tab's frames as the kit in each answers: every call the panel makes into the tab (runKit's
 * checks, the kit going in, the call itself) runs the injected function against that frame's kit.
 * `holdNext(method)`: the next call that uses that kit method is held back once it has run, until the
 * test releases it (or fails it, as Chrome does when the tab goes); `count(method)`: the calls that did.
 * @param {FakeChrome} chrome
 * @param {KitFrame[]} frames
 */
function framesWithKits(chrome, frames) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  /** @type {{ method: string, reached: Deferred, held: Deferred } | null} */
  let next = null;
  const page = {
    frames,
    count: (/** @type {string} */ method) => counts.get(method) ?? 0,
    holdNext(/** @type {string} */ method) {
      const hold = { method, reached: deferred(), held: deferred() };
      next = hold;
      return { reached: hold.reached.promise, release: hold.held.release, fail: hold.held.fail };
    },
  };
  chrome.answer.executeScript = (/** @type {Injection} */ injection) => {
    const named = injection.target.frameIds;
    /** @type {Set<string>} */
    const used = new Set();
    const out = page.frames
      .filter((f) => !named || named.includes(f.frameId))
      .map((f) => {
        /** @type {Record<string, unknown>} */
        const kit = {
          answerEdits: () => [],
          markKey: () => undefined,
          aiBanner: () => undefined,
          fill: () => ({ fields: 0, filled: [] }),
          ...f.kit,
        };
        const methods = Object.fromEntries(
          Object.entries(kit)
            .filter(([, fn]) => typeof fn === 'function')
            .map(([name, fn]) => [
              name,
              (/** @type {unknown[]} */ ...args) => {
                used.add(name);
                return /** @type {(...args: unknown[]) => unknown} */ (fn)(...args);
              },
            ]),
        );
        globalThis.__raterKit = /** @type {import('../../../types.js').RaterKit} */ (
          /** @type {unknown} */ ({ version: 'test', build: '1', ...methods })
        );
        return {
          frameId: f.frameId,
          documentId: f.documentId,
          result: injection.func ? injection.func(...(injection.args ?? [])) : undefined,
        };
      });
    for (const name of used) counts.set(name, page.count(name) + 1);
    if (next && used.has(next.method)) {
      const hold = next;
      next = null;
      hold.reached.release();
      return hold.held.promise.then(() => out);
    }
    return out;
  };
  return page;
}

/** A page's decision snapshot, as the kit gives it: its page and its questions. @param {Record<string, unknown>[]} fields */
const snapshotOf = (fields, page = 'Quote') => JSON.stringify([page, fields]);

/**
 * How many times the AI answers waiting for approval were written to this computer (persistAiPending).
 * @param {FakeChrome} chrome
 */
function pendingWrites(chrome) {
  let n = 0;
  chrome.api.storage.onChanged.addListener(
    (/** @type {unknown} */ changes, /** @type {unknown} */ area) => {
      if (area === 'local' && Object.hasOwn(/** @type {object} */ (changes), 'aiPendingDecisions'))
        n++;
    },
  );
  return () => n;
}

/** @param {FakeChrome} chrome */
const storedPending = async (chrome) =>
  /** @type {Record<string, unknown>[]} */ (
    (await chrome.api.storage.local.get('aiPendingDecisions')).aiPendingDecisions ?? []
  );

test('an AI pick made before an intake or driver/vehicle change still holds Continue until the agent decides', async () => {
  const { assistant, core } = await loadPanel();
  const before = assistContextKey({ drivers: [{ first: 'Alex' }] }, { drivers: 0 });
  const after = assistContextKey({ drivers: [{ first: 'Alex' }] }, { drivers: 1 });
  /** @type {Record<string, unknown>} */
  const stale = { done: 'auto', approved: false, rejected: false, contextKey: before };
  const fresh = { done: 'auto', approved: false, rejected: false, contextKey: after };
  core.state.aiCache = new Map([
    [`1\n/quote\nm\n${before}\nk1`, stale],
    [`1\n/quote\nm\n${after}\nk2`, fresh],
    [`1\n/other\nm\n${after}\nk3`, { ...fresh }],
  ]);
  expect(
    assistant.pendingAi(1, '/quote').length,
    'the earlier pick is still pending on this page',
  ).toBe(2);
  stale.rejected = true;
  expect(
    assistant.pendingAi(1, '/quote').length,
    'rejection still holds Continue until resolved',
  ).toBe(2);
  stale.confirmed = true;
  expect(
    assistant.pendingAi(1, '/quote').length,
    'explicit confirmation releases the rejected pick',
  ).toBe(1);
  expect(assistant.pendingAi(1, '/quote')[0]).toBe(fresh);
});

test('correcting a rejected field releases only its originating frame hold', async () => {
  const chrome = makeChrome();
  const { core } = await loadPanel({ chrome });
  const writes = pendingWrites(chrome);
  const origin = {
    frameId: 0,
    documentId: 'doc-1',
    questionHash: core.aiQuestionHash({ key: 'choice', label: 'Choice' }),
    fieldHash: 'live',
  };
  /** @type {Record<string, unknown>} */
  const first = { key: 'choice', done: 'auto', rejected: true, origin };
  /** @type {Record<string, unknown>} */
  const second = {
    key: 'choice',
    done: 'auto',
    rejected: true,
    origin: { ...origin, documentId: 'doc-2' },
  };
  /** @type {Record<string, unknown>} */
  const otherTab = { key: 'choice', done: 'auto', rejected: true, origin };
  put(core.state, {
    tab: { id: 1 },
    aiCache: new Map([
      ['1\nQuote\nfirst', first],
      ['1\nQuote\nsecond', second],
      ['2\nQuote\nother', otherTab],
    ]),
  });
  const sender = { frameId: 0, documentId: 'doc-1' };
  expect(
    await core.settleRejectedAi('Quote', [{ key: 'choice', label: 'Choice' }], sender),
    'only the sender document is settled',
  ).toBe(true);
  expect(first.manual).toBe(true);
  expect(second.manual).toBe(undefined);
  expect(otherTab.manual, 'another quote tab remains untouched').toBe(undefined);
  await vi.waitFor(() => expect(writes()).toBe(1));
  first.manual = undefined;
  expect(
    await core.settleRejectedAi('Quote', [{ key: 'choice', label: 'Choice' }], {
      frameId: 1,
      documentId: 'other-doc',
    }),
    'a same-key edit from another frame cannot release the hold',
  ).toBe(false);
  expect(writes()).toBe(1);
});

test('legacy in-memory holds require a fresh unique sender frame', async () => {
  const chrome = makeChrome();
  const { core } = await loadPanel({ chrome });
  const kit = {
    decisionSnapshot: () => snapshotOf([{ key: 'choice', label: 'Choice', current: 'No' }]),
  };
  const page = framesWithKits(chrome, [{ frameId: 3, documentId: 'doc-3', kit }]);
  /** @type {Record<string, unknown>} */
  const legacy = { key: 'choice', done: 'auto', rejected: true };
  put(core.state, { tab: { id: 1, carrier: {} }, aiCache: new Map([['1\nQuote', legacy]]) });
  const settle = (/** @type {number} */ frameId) =>
    core.settleRejectedAi('Quote', [{ key: 'choice', label: 'Choice' }], {
      frameId,
      documentId: `doc-${frameId}`,
    });
  expect(await settle(4)).toBe(false);
  page.frames = [
    { frameId: 3, documentId: 'doc-3', kit },
    { frameId: 4, documentId: 'doc-4', kit },
  ];
  expect(await settle(3), 'a duplicate key in another frame leaves legacy holds unresolved').toBe(
    false,
  );
  page.frames = [{ frameId: 3, documentId: 'doc-3', kit }];
  expect(await settle(3)).toBe(true);
  legacy.manual = false;
  const late = page.holdNext('decisionSnapshot');
  const pending = settle(3);
  await late.reached;
  core.state.aiCache.clear();
  late.release();
  expect(await pending, 'a cleared intake cannot be settled by a late snapshot').toBe(false);
  expect(legacy.manual).toBe(false);
});

test('retired assistant decisions retain their hold and require current-answer review', async () => {
  const chrome = makeChrome();
  const { core, assistant, usageLog } = await loadPanel({ chrome });
  usageLog.startSession('intake');
  await chrome.api.storage.local.set({
    aiPendingDecisions: [
      {
        scope: 'intake',
        tabId: 1,
        page: 'Quote',
        model: 'retired-model',
        policy: 'retired-policy',
        contextHash: 'context',
        itemHash: 'item',
        key: 'choice',
        label: 'Choice',
        choice: 'No',
        done: 'auto',
      },
    ],
  });
  framesWithKits(chrome, [
    {
      frameId: 0,
      documentId: 'doc-0',
      kit: {
        decisionSnapshot: () => snapshotOf([{ key: 'choice', label: 'Choice', current: 'No' }]),
      },
    },
  ]);
  put(core.state, { tab: { id: 1, carrier: {} } });
  await core.restoreAiPending();
  const restored = /** @type {Record<string, unknown>} */ ([...core.state.aiCache.values()][0]);
  expect(restored.retired).toBe(true);
  expect(restored.autoOk, 'old model verification cannot qualify as Luna verification').toBe(false);
  expect(restored.rejected, 'explicit confirmation or a manual correction is required').toBe(true);
  expect(assistant.pendingAi(1, 'Quote').length).toBe(1);
  const sender = { frameId: 0, documentId: 'doc-0' };
  expect(await core.settleRejectedAi('Quote', [{ key: 'unrelated', label: 'Other' }], sender)).toBe(
    false,
  );
  expect(assistant.pendingAi(1, 'Quote').length).toBe(1);
  expect(await core.settleRejectedAi('Quote', [{ key: 'choice', label: 'Choice' }], sender)).toBe(
    true,
  );
  expect(assistant.pendingAi(1, 'Quote').length).toBe(0);
});

test('current Luna decisions and completed retired corrections retain their review state', async () => {
  const chrome = makeChrome();
  const { core, assistant, usageLog } = await loadPanel({ chrome });
  usageLog.startSession('intake');
  const base = {
    scope: 'intake',
    tabId: 1,
    page: 'Quote',
    contextHash: 'context',
    key: 'choice',
    done: 'auto',
  };
  await chrome.api.storage.local.set({
    aiPendingDecisions: [
      { ...base, model: DEFAULT_MODEL, policy: POLICY_VERSION, itemHash: 'current' },
      {
        ...base,
        model: 'retired-model',
        policy: 'retired-policy',
        itemHash: 'manual',
        manual: true,
      },
      {
        ...base,
        model: 'retired-model',
        policy: 'retired-policy',
        itemHash: 'confirmed',
        confirmed: true,
      },
    ],
  });
  await core.restoreAiPending();
  const [current, manual, confirmed] = /** @type {Record<string, unknown>[]} */ ([
    ...core.state.aiCache.values(),
  ]);
  expect(current.retired).toBe(false);
  expect(current.rejected).toBe(false);
  expect(current.autoOk).toBe(true);
  expect(manual.manual).toBe(true);
  expect(confirmed.confirmed).toBe(true);
  expect(assistant.pendingAi(1, 'Quote').length, 'only the unresolved Luna answer blocks').toBe(1);
});

// Audit 2026-11-07, AI-11: a hold is stored under the model the panel asked for (the cache signature's),
// not the dated snapshot the provider answered as, so a reload keeps it a current Luna hold.
test('a pick the dated snapshot answered is saved under the configured model and restored as a current hold', async () => {
  const chrome = makeChrome();
  const { core, assistant, usageLog } = await loadPanel({ chrome });
  usageLog.startSession('intake');
  const sig = core.aiCacheSignature({
    tabId: 1,
    page: 'Quote',
    model: DEFAULT_MODEL,
    policy: POLICY_VERSION,
    contextHash: 'context',
    itemHash: 'item',
    quoteHash: null,
  });
  const pick = {
    model: `${DEFAULT_MODEL}-2026-10-01`,
    key: 'choice',
    label: 'Choice',
    choice: 'No',
    controlKind: 'radio',
    done: 'auto',
    pendingScope: 'intake',
  };
  core.state.aiCache.set(sig, pick);
  await core.persistAiPending();
  const saved = await storedPending(chrome);
  expect(saved.length).toBe(1);
  expect(saved[0].model).toBe(DEFAULT_MODEL);
  core.state.aiCache.clear();
  await core.restoreAiPending();
  const restored = /** @type {Record<string, unknown>} */ (core.state.aiCache.get(sig));
  expect([restored.retired, restored.rejected, restored.autoOk]).toEqual([false, false, true]);
  expect(assistant.pendingAi(1, 'Quote').length).toBe(1);
});

test('safety metadata changes invalidate cached choice fingerprints', async () => {
  const { core } = await loadPanel();
  const field = {
    key: 'choice',
    label: 'Choice',
    options: ['Yes', 'No'],
    current: '',
    manualOnly: false,
    reviewOnly: false,
    fieldType: null,
  };
  const before = core.aiItemFingerprint(field);
  for (const metadata of [{ manualOnly: true }, { reviewOnly: true }, { fieldType: 'identity' }]) {
    expect(core.aiItemFingerprint({ ...field, ...metadata })).not.toBe(before);
  }
});

test('a quote opened in a new tab is followed once it loads, even while the old portal tab is followed', async () => {
  const chrome = makeChrome();
  const panel = await loadPanel({ chrome });
  feedHosts();
  panel.core.state.tab = { id: 1 };
  // The panel looks again at the tab in front (refreshTab asks Chrome for it): counted as it starts.
  const looks = () => chrome.callsTo('tabs.query').length;
  const update = (
    /** @type {number} */ id,
    /** @type {Record<string, unknown>} */ change,
    /** @type {{ id: number, active: boolean }} */ tab,
  ) => {
    const before = looks();
    panel.tab.onTabUpdated(id, change, tab);
    return looks() - before;
  };
  expect(
    update(2, { status: 'complete' }, { id: 2, active: true }),
    'the active new tab finished loading',
  ).toBe(1);
  expect(
    update(3, { status: 'complete' }, { id: 3, active: false }),
    'a background tab loading elsewhere is ignored',
  ).toBe(0);
  expect(
    update(1, { url: 'https://example.test/next' }, { id: 1, active: false }),
    'the followed tab still counts',
  ).toBe(1);
  expect(
    update(2, { title: 'x' }, { id: 2, active: true }),
    'no reload or address change: nothing to do',
  ).toBe(0);
  // No tab is in front in this window: the looks it started settle on none.
  await vi.waitFor(() => expect(panel.core.state.tab).toBe(null));
});

test('ordinary manual keys survive reload and remain scoped to the intake, tab and page', async () => {
  const chrome = makeChrome();
  const { core, usageLog } = await loadPanel({ chrome });
  usageLog.startSession('first-intake');
  const { state } = core;
  put(state, { tab: { id: 1 }, agentKeys: new Map([['Quote', new Set(['manual-choice'])]]) });
  await core.persistAgentKeys();
  state.agentKeys = new Map();
  await core.restoreAgentKeys(1);
  expect(state.agentKeys.get('Quote')?.has('manual-choice')).toBe(true);
  expect(state.agentKeys.has('OtherPage')).toBe(false);
  put(state, { agentKeys: new Map(), tab: { id: 2 } });
  await core.restoreAgentKeys(2);
  expect(state.agentKeys.size, 'another quote tab is untouched').toBe(0);
  put(state, { tab: { id: 1 } });
  usageLog.startSession('second-intake');
  await core.restoreAgentKeys(1);
  expect(state.agentKeys.size, 'a different intake is untouched').toBe(0);
  const records = /** @type {Record<string, unknown>[]} */ (
    (await chrome.api.storage.local.get('agentEditedKeys')).agentEditedKeys
  );
  expect(Object.keys(records[0]).sort()).toEqual(['keys', 'page', 'scope', 'tabId']);
});

/**
 * This computer's storage for the panel's helper records (its edit keys and done actions), broken
 * while `store.broken` says: their writes (`set`) or removals (`remove`) fail as the store's error.
 * @param {FakeChrome} chrome
 * @param {'set' | 'remove'} how
 * @param {() => Error} error
 */
function brokenHelperRecords(chrome, how, error) {
  const local = chrome.api.storage.local;
  const store = { broken: true, /** @type {string[]} */ written: [] };
  const helper = (/** @type {string} */ k) =>
    k === 'agentEditedKeys' || k.startsWith('doneActions:') || k.startsWith('unitForms:');
  const { set, remove } = local;
  local.set = async (/** @type {Record<string, unknown>} */ items) => {
    const keys = Object.keys(items).filter(helper);
    if (how === 'set' && store.broken && keys.length) throw error();
    store.written.push(...keys);
    return set(items);
  };
  local.remove = async (/** @type {string | string[]} */ keys) => {
    if (how === 'remove' && store.broken) throw error();
    return remove(keys);
  };
  return store;
}

// Audit 2026-11-07, LEARN-08: a store that can't be written (full, broken) was silent, and the
// panel reopened would add units again or refill answers the agent changed. Now each failed write
// says so where the agent works (state.notes.storage) and is logged as the panel's error, and its
// queue goes on to the next write.
test('a write the panel cannot save on this computer is said and logged, and the next write still runs', async () => {
  const chrome = makeChrome();
  const { core, usageLog } = await loadPanel({ chrome });
  usageLog.startSession('intake-a');
  /** @type {Record<string, unknown>[]} */
  const crashes = [];
  usageLog.onLogged((events) => crashes.push(...eventsOf(events, 'client_error')));
  const { state } = core;
  put(state, {
    tab: { id: 1 },
    agentKeys: new Map([['Quote', new Set(['manual-choice'])]]),
    doneActions: new Set(['addVehicle:0']),
  });
  // The tab records' session is set up first, as any first read does.
  await core.restoreAgentKeys(1);
  const store = brokenHelperRecords(chrome, 'set', () =>
    Object.assign(new Error('QUOTA_BYTES quota exceeded'), { name: 'QuotaExceededError' }),
  );
  await core.persistAgentKeys();
  await core.persistDoneActions();
  await core.persistAgentKeys();
  expect(state.notes.storage?.tone).toBe('warn');
  expect(state.notes.storage?.role).toBe('alert');
  expect(state.notes.storage?.title).toMatch(/may not be remembered/);
  // Every write that failed is named, not only the last (CodeRabbit on PR #395).
  expect(state.notes.storage?.text).toMatch(
    /^The panel couldn't save which answers you changed or save the buttons and vehicles already done on this computer\./,
  );
  // Each message logged once: the third failure repeats the first.
  await vi.waitFor(() =>
    expect(crashes.map((e) => e.error)).toEqual([
      "storage: couldn't save which answers you changed: QuotaExceededError",
      "storage: couldn't save the buttons and vehicles already done: QuotaExceededError",
    ]),
  );
  expect(crashes.every((e) => e.where === 'panel')).toBe(true);
  expect(state.notes.usage, 'the other notes are kept').toBe(null);
  store.broken = false;
  await core.persistAgentKeys();
  await core.persistDoneActions();
  expect(store.written, 'each queue still writes after a failure').toEqual([
    'agentEditedKeys',
    'doneActions:intake-a:1',
  ]);
});

// CodeRabbit on PR #395: a Clear or New quote whose removal of the helper records failed fails too,
// rather than finishing as if they were gone (the same PDF then gets them back: a vehicle skipped).
// Its queue goes on; loading another intake, which prunes old intakes' records, isn't stopped by it.
test('a Clear whose helper records could not be removed fails, and the next write still runs', async () => {
  const chrome = makeChrome();
  const { core, usageLog } = await loadPanel({ chrome });
  usageLog.startSession('intake-a');
  /** @type {Record<string, unknown>[]} */
  const crashes = [];
  usageLog.onLogged((events) => crashes.push(...eventsOf(events, 'client_error')));
  const { state } = core;
  put(state, { tab: { id: 1 } });
  await core.restoreAgentKeys(1);
  await chrome.api.storage.local.set({
    agentEditedKeys: [
      { scope: 'intake-a', tabId: 1, page: 'p', keys: ['k'] },
      { scope: 'intake-b', tabId: 1, page: 'p', keys: ['k'] },
    ],
    intakesSeen: { 'intake-a': '2026-01-01T00:00:00Z' },
  });
  const store = brokenHelperRecords(
    chrome,
    'remove',
    () => new Error('IO error at /Users/Jordan Avery'),
  );
  // It fails as already said, without the store's message, which the crash log would take again
  // (unredacted once the client is cleared: CodeRabbit on PR #395); its caller lets that go only.
  const failed = await core.clearAgentKeys('intake-a').then(
    () => null,
    (/** @type {Error} */ err) => err,
  );
  expect([failed?.name, /IO error|Jordan/.test(failed?.message ?? '')]).toEqual([
    'StorageSaid',
    false,
  ]);
  expect(() => core.storageSaid(failed)).not.toThrow();
  expect(() => core.storageSaid(new Error('another'))).toThrow(/another/);
  expect(state.notes.storage?.text).toMatch(
    /couldn't forget the buttons and vehicles already done/,
  );
  await vi.waitFor(() =>
    expect(crashes.map((e) => e.error)).toEqual([
      "storage: couldn't forget the buttons and vehicles already done: Error",
    ]),
  );
  // An old intake's records pruned on a load: the failure is said, the load goes on.
  expect(
    [...(await core.pruneAgentRecords('intake-c', Date.parse('2026-11-07T00:00:00Z')))],
    'its 30 days are over',
  ).toEqual(['intake-a']);
  store.broken = false;
  put(state, { doneActions: new Set(['addVehicle:0']) });
  await core.persistDoneActions();
  expect(
    (await chrome.api.storage.local.get('doneActions:intake-a:1'))['doneActions:intake-a:1'],
    'the queue still writes after a failure',
  ).toEqual(['addVehicle:0']);
});

test('canonical AI snapshots ignore Chromium metadata and frame ordering but retain identity', async () => {
  const { core } = await loadPanel();
  const first = [
    { result: 'frame 2', frameId: 2, documentId: 'doc-2' },
    { documentId: 'doc-0', result: 'frame 0', frameId: 0 },
  ];
  const reordered = [
    { frameId: 0, result: 'frame 0', documentId: 'doc-0' },
    { result: 'frame 2', documentId: 'doc-2', frameId: 2 },
  ];
  // Both canonicalize to one snapshot: its metadata in key order, the raw pagekit result last, by frame.
  const canonical = [
    { documentId: 'doc-0', frameId: 0, result: 'frame 0' },
    { documentId: 'doc-2', frameId: 2, result: 'frame 2' },
  ];
  expect(core.snapshotFingerprint(first)).toBe(core.aiFingerprint(canonical));
  expect(core.snapshotFingerprint(reordered)).toBe(core.aiFingerprint(canonical));
  expect(core.snapshotsEqual(first, reordered)).toBe(true);
  expect(core.snapshotHashMatches(first, core.snapshotFingerprint(reordered))).toBe(true);
  expect(
    core.snapshotHashMatches(first, core.aiFingerprint(first)),
    'old raw hashes remain readable',
  ).toBe(true);
  expect(
    core.snapshotsEqual(first, [
      { ...reordered[0], documentId: 'different-document' },
      reordered[1],
    ]),
    'document identity remains part of the guard',
  ).toBe(false);
  expect(
    core.snapshotsEqual(first, [{ ...reordered[0], frameId: 9 }, reordered[1]]),
    'frame identity remains part of the guard',
  ).toBe(false);
  expect(
    core.snapshotsEqual(first, [{ result: 'frame 0', documentId: 'doc-0' }, reordered[1]]),
    'an omitted frame identity remains part of the guard',
  ).toBe(false);
  expect(
    core.snapshotsEqual(first, [
      { ...reordered[0], current: 'changed', options: { beta: true } },
      reordered[1],
    ]),
    'current and options metadata remain part of the guard',
  ).toBe(false);
  expect(
    core.snapshotsEqual(first, [{ ...reordered[0], result: 'changed page' }, reordered[1]]),
    'the pagekit result remains part of the guard',
  ).toBe(false);
  expect(core.snapshotsEqual([], null), 'invalid snapshots do not equal an empty snapshot').toBe(
    false,
  );
});

test('restored confirmation uses a field fingerprint instead of redacted display strings', async () => {
  const { core } = await loadPanel();
  const field = { key: 'choice', label: 'Driver Alex Example', current: 'Client 12345' };
  const frames = [{ result: snapshotOf([field]) }];
  const origin = {
    frameId: 0,
    documentId: 'doc-0',
    questionHash: core.aiFingerprint([field.key, field.label]),
    fieldHash: core.aiFingerprint([field.key, field.label, field.current]),
  };
  const x = {
    key: 'choice',
    label: 'Driver [redacted]',
    choice: 'Client [redacted]',
    origin,
    fieldHash: origin.fieldHash,
  };
  const identified = [{ frameId: 0, documentId: 'doc-0', result: frames[0].result }];
  expect(core.aiCurrentAnswerPresent(identified, x)).toBe(true);
  expect(
    core.aiCurrentAnswerPresent(
      [
        {
          frameId: 0,
          documentId: 'doc-0',
          result: snapshotOf([{ ...field, current: 'Other value' }]),
        },
      ],
      x,
    ),
  ).toBe(false);
  expect(
    core.aiCurrentAnswerPresent([{ frameId: 1, documentId: 'doc-1', result: frames[0].result }], x),
  ).toBe(false);
  expect(
    core.aiCurrentAnswerPresent(frames, {
      ...x,
      origin: null,
      fieldHash: null,
      snapshotHash: core.aiFingerprint(frames),
    }),
    'old redacted records can be confirmed only if their whole page is unchanged',
  ).toBe(true);
  expect(
    core.aiCurrentAnswerPresent(frames, { ...x, origin: null, fieldHash: x.fieldHash }),
    'old field hashes without a whole-page proof cannot identify a frame',
  ).toBe(false);
});

test('restored confirmation requires the originating frame and rejects duplicate questions', async () => {
  const { core } = await loadPanel();
  const field = { key: 'choice', label: 'Choice', current: 'No' };
  const frame = { frameId: 4, documentId: 'doc-4', result: snapshotOf([field]) };
  const answerFrame = { ...frame, shown: 'No' };
  const origin = core.aiAnswerOrigin([frame], field, answerFrame);
  expect(JSON.stringify(origin)).toBe(
    JSON.stringify({
      frameId: 4,
      documentId: 'doc-4',
      questionHash: core.aiFingerprint(['choice', 'Choice']),
      fieldHash: core.aiFingerprint(['choice', 'Choice', 'No']),
    }),
  );
  expect(core.aiCurrentAnswerPresent([frame], { ...field, origin })).toBe(true);
  expect(
    core.aiCurrentAnswerPresent([{ ...frame, documentId: 'replaced-doc' }], { ...field, origin }),
    'a replacement document cannot satisfy the confirmation',
  ).toBe(false);
  expect(
    core.aiCurrentAnswerPresent([{ ...frame, frameId: 5 }], { ...field, origin }),
    'the same value in another frame cannot satisfy the confirmation',
  ).toBe(false);
  expect(
    core.aiCurrentAnswerPresent([frame, { ...frame, frameId: 5, documentId: 'doc-5' }], {
      ...field,
      origin,
    }),
    'duplicate same-key same-label frames fail closed',
  ).toBe(false);
  expect(
    core.aiCurrentAnswerPresent(
      [{ ...frame, result: snapshotOf([{ ...field, current: 'Yes' }]) }],
      { ...field, origin },
    ),
    'the originating live value must still match',
  ).toBe(false);
  const changed = [{ ...frame, result: snapshotOf([{ ...field, current: 'Yes' }]) }];
  const expectedOrigin = core.aiAnswerOrigin(changed, field, answerFrame);
  expect(expectedOrigin?.fieldHash, 'the successful answer value remains the expected value').toBe(
    origin?.fieldHash,
  );
  expect(
    core.aiCurrentAnswerPresent(changed, { ...field, origin: expectedOrigin }),
    'a changed post-answer value cannot be approved',
  ).toBe(false);
});

const QUOTE_URL = 'https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=AddVehicle';

/** @typedef {Record<string, unknown> & { key: string, label: string }} Pick */

/**
 * The panel on Progressive's quote tab 1, its page answering through framesWithKits, the AI's answers
 * already there for the questions a fill left (`seed`): what runAssist finds cached, it doesn't ask for.
 * `holders`: the AI's holders runAssist placed in the report (ai-view.jsx). `fills`: how many of the
 * panel's own fills began.
 * @param {{ frames: KitFrame[], auto?: boolean, record?: Record<string, unknown>, session?: string }} setup
 */
async function assisting({ frames, auto = false, record = {}, session = 'scope' }) {
  const chrome = makeChrome();
  const panel = await loadPanel({ chrome });
  vi.stubGlobal('fetch', async () => {
    throw new Error('offline');
  });
  feedHosts();
  if (auto) await panel.usageLog.saveSettings({ lunaAuto: true });
  panel.usageLog.startSession(session);
  const page = framesWithKits(chrome, frames);
  const { core } = panel;
  const { state } = core;
  put(state, {
    intake: { record, warnings: [], done: [] },
    active: { drivers: 0, vehicles: 0, trailers: 0 },
    tab: { id: 1, url: QUOTE_URL, carrier: progressive },
  });
  const pageName = panel.usage.pageOf(QUOTE_URL);
  /** @type {HTMLElement[]} */
  const holders = [];
  new MutationObserver((records) => {
    for (const r of records)
      for (const n of r.addedNodes)
        if (n instanceof HTMLElement && n.className === 'ai-holder') holders.push(n);
  }).observe(/** @type {HTMLElement} */ (document.getElementById('report')), { childList: true });
  const { panelStore } = await import('../../../sidepanel/panel/state-store.js');
  const began = { fills: 0 };
  panelStore.subscribe((now, was) => {
    if (now.filling && !was.filling && now.fillingKind === 'fill') began.fills++;
  });
  /** The signature runAssist files a question's answer under. @param {Record<string, unknown>} item */
  const sigOf = (item) =>
    core.aiCacheSignature({
      tabId: 1,
      page: pageName,
      model: DEFAULT_MODEL,
      policy: PROVIDERS.luna.policy,
      contextHash: core.aiFingerprint(assistContextKey(record, state.active, progressive.id)),
      itemHash: core.aiItemFingerprint(item),
      quoteHash: core.aiFingerprint(QUOTE_URL),
    });
  /** Luna's answers to the questions a fill left, kept as runAssist keeps them. @param {Record<string, unknown>[]} fill @param {Pick[]} answers */
  const seed = (fill, answers) => {
    for (const item of collectItems(fill).items) {
      const answer = answers.find((x) => x.key === item.key);
      if (answer) state.aiCache.set(sigOf(item), answer);
    }
  };
  /** @param {Record<string, unknown>[]} fill the fill's frames, the questions it left in `unknown` */
  const assist = (fill) =>
    panel.assistant.runAssist(fill, { tabId: 1, page: pageName, carrier: progressive });
  return { ...panel, chrome, state, page, pageName, holders, began, seed, sigOf, assist };
}

/** A choice question a fill left for the agent. @param {string} key @param {string} label @param {Record<string, unknown>} [extra] */
const question = (key, label, extra = {}) => ({
  key,
  label,
  controlKind: 'radio',
  options: ['Yes', 'No'],
  current: '',
  ...extra,
});

/** The questions on a page frame as its kit shows them, each with its answer now. @param {Pick[]} xs @param {Record<string, string>} [now] */
const pageFields = (xs, now = {}) =>
  xs.map((x) => ({
    key: x.key,
    label: x.label,
    current: now[x.key] ?? '',
    options: ['Yes', 'No'],
  }));

test('AI application drops stale in-flight work and refuses duplicate frame questions', async () => {
  for (const scenario of ['new-intake', 'evicted', 'tab', 'url', 'duplicates']) {
    const x = /** @type {Pick} */ ({
      key: 'choice',
      label: 'Choice',
      controlKind: 'radio',
      choice: 'No',
      autoOk: true,
      applyable: true,
      options: ['Yes', 'No'],
      tip: '',
      checks: [],
    });
    /** @type {string[]} */
    const answered = [];
    /** @type {{ holdNext: (method: string) => { reached: Promise<void>, release: () => void } } | null} */
    let page = null;
    /** @type {{ reached: Promise<void>, release: () => void } | null} */
    let late = null;
    const kit = {
      decisionSnapshot: () => snapshotOf(pageFields([x])),
      // The panel puts the answers in from here on (applyAi): its own look at the page next is the one held.
      answerEdits: (/** @type {string} */ cmd) => {
        if (cmd === 'begin' && scenario !== 'duplicates')
          late = page?.holdNext('decisionSnapshot') ?? null;
        return [];
      },
      answer: (/** @type {Pick[]} */ list) => {
        answered.push(...list.map((a) => a.key));
        return [];
      },
    };
    const frames = [
      { frameId: 0, documentId: 'doc-0', kit },
      ...(scenario === 'duplicates' ? [{ frameId: 2, documentId: 'doc-2', kit }] : []),
    ];
    const h = await assisting({ frames, auto: true });
    page = h.page;
    const writes = pendingWrites(h.chrome);
    const fill = [{ unknown: [question('choice', 'Choice')] }];
    h.seed(fill, [x]);
    const run = h.assist(fill);
    if (scenario !== 'duplicates') {
      await vi.waitFor(() => expect(late, `${scenario}: the answers were going in`).not.toBe(null));
      const held = /** @type {{ reached: Promise<void>, release: () => void }} */ (
        /** @type {unknown} */ (late)
      );
      await held.reached;
      if (scenario === 'new-intake')
        h.state.intake = { record: h.state.intake.record, warnings: [], done: [] };
      if (scenario === 'evicted') h.state.aiCache.clear();
      if (scenario === 'tab') h.state.tab = { ...h.state.tab, id: 2 };
      if (scenario === 'url') h.state.tab = { ...h.state.tab, url: `${QUOTE_URL}&quote=other` };
      held.release();
    }
    await run;
    expect(answered, `${scenario}: no answer execution follows the snapshot`).toEqual([]);
    expect(x.done, `${scenario}: stale work cannot become a pending approval`).toBe(undefined);
    if (scenario === 'duplicates')
      expect(x.error).toBe('the question is ambiguous across page frames; answer it on the page');
    else expect(writes(), `${scenario}: stale work is not persisted`).toBe(0);
  }
});

test('approval expects the successful answer when a carrier redraw changes its value', async () => {
  const x = /** @type {Pick} */ ({
    key: 'choice',
    label: 'Choice',
    controlKind: 'radio',
    choice: 'No',
    autoOk: true,
    applyable: true,
    options: ['Yes', 'No'],
    tip: '',
    checks: [],
  });
  let redrawn = false;
  const kit = {
    decisionSnapshot: () => snapshotOf(pageFields([x], redrawn ? { choice: 'Yes' } : {})),
    // The answer goes in as "No"; the carrier then draws the question again with "Yes".
    answer: () => {
      redrawn = true;
      return [{ key: x.key, label: x.label, ok: true, shown: 'No' }];
    },
  };
  const h = await assisting({ frames: [{ frameId: 0, documentId: 'doc-0', kit }], auto: true });
  const fill = [{ unknown: [question('choice', 'Choice')] }];
  h.seed(fill, [x]);
  await h.assist(fill);
  expect(x.done, 'the applied choice remains a review hold').toBe('auto');
  expect(x.error).toBe(null);
  expect(/** @type {{ fieldHash: string }} */ (x.origin).fieldHash).toBe(
    h.core.aiFingerprint(['choice', 'Choice', 'No']),
  );
  const post = [
    { frameId: 0, documentId: 'doc-0', result: snapshotOf(pageFields([x], { choice: 'Yes' })) },
  ];
  expect(
    h.core.aiCurrentAnswerPresent(post, x),
    'the redraw cannot substitute a new approval value',
  ).toBe(false);
  expect(
    h.core.aiCurrentAnswerPresent(
      [{ ...post[0], result: snapshotOf(pageFields([x], { choice: 'No' })) }],
      x,
    ),
  ).toBe(true);
});

// Codex review (2026-10-09): answer()'s protection did not survive executeScript, and a halt in one
// frame did not stop the others. The items carry it now; frames go one at a time.
test('an agent edit caught during an AI apply is protected, and stops the answers of the frames still to come', async () => {
  const xs = [
    { key: 'a', label: 'A' },
    { key: 'b', label: 'B' },
  ].map(
    (x) =>
      /** @type {Pick} */ ({
        ...x,
        controlKind: 'radio',
        choice: 'No',
        autoOk: true,
        applyable: true,
        options: ['Yes', 'No'],
        tip: '',
        checks: [],
      }),
  );
  /** @type {string[]} */
  const answered = [];
  const answers =
    (/** @type {Record<string, unknown>[]} */ results) => (/** @type {Pick[]} */ list) => {
      answered.push(list.map((a) => a.key).join(','));
      return results;
    };
  const h = await assisting({
    frames: [
      // Frame 0 answers A; the agent edited C meanwhile. Frame 1 has nothing of A's.
      {
        frameId: 0,
        documentId: 'doc-0',
        kit: {
          decisionSnapshot: () => snapshotOf(pageFields([xs[0]])),
          answer: answers([
            { key: 'a', label: 'A', ok: true, shown: 'No' },
            {
              key: 'c',
              label: 'C',
              ok: false,
              protected: true,
              reason:
                'you changed this question yourself while the AI answers went in; your answer stays',
            },
          ]),
        },
      },
      {
        frameId: 1,
        documentId: 'doc-1',
        kit: {
          decisionSnapshot: () => snapshotOf(pageFields([xs[1]])),
          answer: answers([
            { key: 'a', label: 'A', ok: false, reason: 'the question is no longer on this page' },
          ]),
        },
      },
    ],
    auto: true,
  });
  // Each write of the answers the agent changed that holds any (the tab records' first setup writes none).
  let persisted = 0;
  h.chrome.api.storage.onChanged.addListener((/** @type {unknown} */ changes) => {
    const keys = /** @type {{ agentEditedKeys?: { newValue?: unknown[] } }} */ (changes)
      .agentEditedKeys?.newValue;
    if (keys?.length) persisted++;
  });
  const fill = [{ unknown: [question('a', 'A'), question('b', 'B')] }];
  h.seed(fill, xs);
  await h.assist(fill);
  expect(answered, "frame 1's answer is not sent after the halt").toEqual(['a']);
  expect(xs[0].done).toBe('auto');
  expect(xs[0].error).toBe(null);
  expect(xs[1].done).toBe(null);
  expect(xs[1].error).toMatch(/agent edit interrupted/);
  const kept = h.state.agentKeys.get(h.scope.editScope(h.pageName, progressive)) ?? new Set();
  expect([...kept].sort(), "the agent's edit is kept from a later fill").toEqual(['a', 'c']);
  await vi.waitFor(() => expect(persisted).toBe(1));
});

/** A card renderAi says on its question's row (ai-view.jsx draws it): what it says, and what its buttons do. */
/** @typedef {Record<string, unknown> & { kind: string, use?: () => Promise<unknown> | null, noThanks?: () => void }} RowCard */

/** A question left for the agent, as a row of the report shown keeps it. @param {Pick} x */
const rowOf = (x) => ({ type: 'need', x: { key: x.key, label: x.label }, settled: null });

/** The report shown for the page in front, with these rows. @param {Awaited<ReturnType<typeof assisting>>} h @param {ReturnType<typeof rowOf>[]} rows */
function showRows(h, rows) {
  const entry = {
    key: h.reportModel.currentReportKey(),
    tabId: 1,
    page: h.pageName,
    fields: rows.length,
    left: rows.length,
    list: rows,
  };
  h.state.reports.set(
    entry.key,
    /** @type {typeof h.state.reportFor} */ (/** @type {unknown} */ (entry)),
  );
  put(h.state, { reportFor: entry });
}

test('a question Luna left shows its recommendation; an answered one shows none', async () => {
  const x = /** @type {Pick} */ ({
    key: 'sr22',
    label: 'SR-22?',
    leave: true,
    applyable: true,
    controlKind: 'radio',
    options: ['Yes', 'No'],
    tip: 'Not on the intake.',
    nextStep:
      'The intake leaves "Needs SR-22" blank: confirm it with the client, then add it under All client details.',
    checks: [],
  });
  const h = await assisting({
    frames: [
      {
        frameId: 0,
        documentId: 'doc-0',
        kit: { decisionSnapshot: () => snapshotOf(pageFields([x])) },
      },
    ],
  });
  const row = rowOf(x);
  showRows(h, [row]);
  const card = () => /** @type {RowCard} */ (/** @type {Record<string, unknown>} */ (row).aiCard);
  const fill = [{ unknown: [question('sr22', 'SR-22?')] }];
  h.seed(fill, [x]);
  await h.assist(fill);
  // Drawn as "The AI assistant leaves this one to you.", its tip, then what it recommends (ai-view.jsx).
  expect({ ...card() }).toEqual({
    kind: 'tip',
    says: 'The AI assistant leaves this one to you.',
    tip: 'Not on the intake.',
    next: 'The intake leaves "Needs SR-22" blank: confirm it with the client, then add it under All client details.',
  });
  expect(card().use, 'a recommendation is no answer to put in').toBe(undefined);
  // Luna answered it: its answer to put in, and no recommendation anywhere it is said.
  h.seed(fill, [{ ...x, leave: false, choice: 'No', nextStep: null, evidenceSources: [] }]);
  await h.assist(fill);
  expect(card().kind).toBe('suggest');
  expect(JSON.stringify(card())).not.toMatch(/recommends|SR-22" blank/);
  expect(h.holders.at(-1)?.textContent).not.toMatch(/recommends|SR-22" blank/);
});

// Each suggestion's card on its question's row (the row's record, `aiCard`, drawn with the row by
// report-view.jsx), or above the list without one; Use all for two or more sure picks; what each card
// says and asks for.
test("renderAi puts each suggestion's card on its question's row, and the rest above the list", async () => {
  const base = {
    controlKind: 'radio',
    options: ['Yes', 'No'],
    applyable: true,
    autoOk: false,
    checks: ['"Yes" is one of the page\'s choices'],
    evidenceSources: [{ basis: 'intake', path: 'operations.hazmat' }],
    cited: ['Hazmat placards: No', 'TNI rule: No hazmat unless the intake says so.'],
  };
  const sure = /** @type {Pick} */ ({
    ...base,
    key: 'k1',
    label: 'Hazmat',
    choice: 'No',
    tip: 'The intake says no hazmat.',
    autoOk: true,
  });
  const ruled = /** @type {Pick} */ ({
    ...base,
    key: 'k2',
    label: 'Years',
    choice: 'Yes',
    autoOk: true,
    tip: '',
    citedRules: ['TNI rule: the whole rule, exceptions included.'],
  });
  const done = /** @type {Pick} */ ({
    ...base,
    key: 'k3',
    label: 'Placards',
    choice: 'No',
    done: 'accepted',
  });
  const error = /** @type {Pick} */ ({
    ...base,
    key: 'k4',
    label: 'Radius',
    choice: '300',
    error: 'the page changed',
  });
  const mine = /** @type {Pick} */ ({ ...base, key: 'k5', label: 'Cargo', choice: 'Yes' });
  const unsure = /** @type {Pick} */ ({
    ...base,
    key: 'k7',
    label: 'Trips',
    choice: 'Yes',
    tip: 'Likely.',
  });
  const orphan = /** @type {Pick} */ ({
    ...base,
    key: 'k6',
    label: 'No row',
    choice: 'Yes',
    autoOk: true,
  });
  const all = [sure, ruled, done, error, mine, unsure, orphan];
  /** @type {{ keys: string[], note: string }[]} */
  const applied = [];
  const kit = {
    decisionSnapshot: () => snapshotOf(pageFields(all)),
    answer: (/** @type {{ key: string, label: string, value: string, note: string }[]} */ list) => {
      applied.push({ keys: list.map((a) => a.key), note: list[0].note });
      return list.map((a) => ({ key: a.key, label: a.label, ok: true, shown: a.value }));
    },
  };
  const h = await assisting({ frames: [{ frameId: 0, documentId: 'doc-0', kit }] });
  /** @type {Record<string, unknown>[]} */
  const logged = [];
  h.usageLog.onLogged((events) => logged.push(...eventsOf(events, 'ai_decision')));
  const { state } = h;
  const rows = [sure, ruled, done, error, mine, unsure].map(rowOf);
  showRows(h, rows);
  put(state, { rowsDrawn: 0 });
  const card = (/** @type {number} */ i) =>
    /** @type {RowCard} */ (/** @type {Record<string, unknown>} */ (rows[i]).aiCard);
  const said = (/** @type {number} */ i) =>
    Object.fromEntries(Object.entries(card(i)).filter(([, v]) => typeof v !== 'function'));
  const fill = [{ unknown: all.map((x) => question(x.key, x.label)) }];
  h.seed(fill, all);
  await h.assist(fill);
  const drawn = () => rows.map((r) => /** @type {Record<string, unknown>} */ (r).v);
  // Each row drawn again (drawRow, report-view.jsx): its record's draw count.
  expect([drawn(), state.rowsDrawn], 'each row drawn again').toEqual([[1, 1, 1, 1, 1, 1], 6]);
  expect(
    rows.map((_, i) => card(i).kind),
    'each on its row',
  ).toEqual(['suggest', 'suggest', 'done', 'error', 'suggest', 'suggest']);
  // Audit 2026-11-07, AI-12: what the pick rests on, as the agent reads it; no raw paths or fixed "checked" lines.
  expect(said(0)).toEqual({
    kind: 'suggest',
    choice: 'No',
    tip: 'The intake says no hazmat.',
    why: 'Based on Hazmat placards: No · TNI rule: No hazmat unless the intake says so.',
  });
  expect(card(1).tip).toBe(null);
  expect(card(1).rules, 'a shortened rule, whole, to open (CodeRabbit on PR #393)').toEqual([
    'TNI rule: the whole rule, exceptions included.',
  ]);
  expect(card(2).text).toBe('Put in “No” (purple on the page).');
  expect(card(3).text).toBe(
    "The page didn't take the AI answer (the page changed). Answer it on the page.",
  );
  // The AI's pick among the row's own choices; picking it there accepts it.
  expect([0, 1, 2].map((i) => /** @type {Record<string, unknown>} */ (rows[i]).aiPick)).toEqual([
    'No',
    'Yes',
    null,
  ]);
  // Above the list: Use all, and the suggestion without a row.
  const holder = /** @type {HTMLElement} */ (h.holders.at(-1));
  const useAll = () =>
    [...holder.querySelectorAll('button')].find((b) => /^Use all/.test(b.textContent ?? ''));
  expect(useAll()?.textContent).toBe('Use all 3 AI answers');
  expect(
    [...holder.querySelectorAll('.ai-orphan')].map((o) => [
      o.querySelector('b')?.textContent,
      /The AI assistant suggests/.test(o.textContent ?? ''),
    ]),
  ).toEqual([['No row', true]]);
  // While a fill runs nothing is put in: it says so, and the button isn't shown as busy (null).
  const live = /** @type {HTMLElement} */ (document.getElementById('announce'));
  state.filling = true;
  for (const put_ of [card(0).use, /** @type {Record<string, unknown>} */ (rows[0]).aiAccept]) {
    expect(typeof put_ === 'function' ? put_() : undefined).toBe(null);
    await vi.waitFor(() =>
      expect(live.textContent).toContain('Wait for the fill to finish, then try again.'),
    );
    live.textContent = '';
  }
  expect(applied).toEqual([]);
  state.filling = false;
  // No thanks: dismissed, logged, and its card gone from the row.
  card(5).noThanks?.();
  expect([
    unsure.dismissed,
    logged.map((e) => e.decision),
    /** @type {Record<string, unknown>} */ (rows[5]).aiCard,
  ]).toEqual([true, ['dismissed'], null]);
  // The agent answered Cargo on the page meanwhile (the recorder marks it theirs).
  mine.manual = true;
  const before = drawn();
  // Use this answer puts it in as accepted (applyAi checks the page first), then says it again.
  await card(0).use?.();
  expect(applied).toEqual([
    { keys: ['k1'], note: 'AI suggestion you accepted: The intake says no hazmat.' },
  ]);
  expect(sure.done).toBe('accepted');
  expect(drawn(), 'said again after it went in').toEqual(before.map((v) => Number(v) + 1));
  expect([card(0).kind, card(4).kind]).toEqual(['done', 'mine']);
  // Use all: every sure pick not yet in.
  expect(useAll()?.textContent).toBe('Use all 2 AI answers');
  useAll()?.click();
  await vi.waitFor(() => expect(applied.slice(1).map((a) => a.keys)).toEqual([['k2'], ['k6']]));
  await vi.waitFor(() => expect([ruled.done, orphan.done]).toEqual(['accepted', 'accepted']));
});

/**
 * An automatic pick waiting on the page, its card above the list (it has no row here) and the dock's
 * Approve for the page: what each asks for goes through renderAi.
 * @param {{ rejected?: boolean, via: 'row' | 'dock' }} setup
 */
async function pickWaiting({ rejected = false, via }) {
  const field = { key: 'choice', label: 'Choice', current: 'No', options: ['Yes', 'No'] };
  const h = await assisting({
    frames: [
      { frameId: 0, documentId: 'doc-1', kit: { decisionSnapshot: () => snapshotOf([field]) } },
    ],
  });
  const { core, state } = h;
  const result = [{ frameId: 0, documentId: 'doc-1', result: snapshotOf([field]) }];
  const x = /** @type {Pick} */ ({
    key: 'choice',
    label: 'Choice',
    choice: 'No',
    controlKind: 'select',
    section: 'Quote',
    options: ['Yes', 'No'],
    current: 'No',
    done: 'auto',
    autoOk: true,
    approved: false,
    rejected,
    manual: false,
    confirmed: false,
    dismissed: false,
    leave: false,
    applyable: true,
    provider: 'luna',
    evidenceSources: [],
    model: 'synthetic-model',
    policy: 'synthetic-policy',
    basis: 'intake',
    intakePath: 'record.client',
    confidence: 0.9,
    checks: [],
    tip: '',
    snapshotHash: core.snapshotFingerprint(result),
    origin: {
      frameId: 0,
      documentId: 'doc-1',
      questionHash: core.aiQuestionHash(field),
      fieldHash: core.aiLiveFieldHash(field),
    },
  });
  const sig = ['1', h.pageName, 'synthetic-model', 'synthetic-policy', 'context', 'item'].join(
    '\n',
  );
  state.aiCache = new Map([[sig, x]]);
  // A fill that left nothing more to ask: the picks waiting keep their card.
  await h.assist([{ unknown: [] }]);
  const holder = h.holders.at(-1);
  const orphans = [...(holder?.querySelectorAll('.ai-orphan') ?? [])];
  expect(
    [orphans.length, orphans[0]?.querySelector('b')?.textContent],
    'its card is above the list',
  ).toEqual([1, 'Choice']);
  const own = [...orphans[0].querySelectorAll('button')].find((b) =>
    (rejected ? /confirm/i : /^Approve$/).test(b.textContent ?? ''),
  );
  expect(own, `real renderAi ${rejected ? 'Confirm' : 'Approve'} button rendered`).toBeDefined();
  const dock = state.aiDocks.get(`1|${h.pageName}`);
  expect(
    [[...state.aiDocks.keys()], dock?.canContinue],
    'the dock approves the picks of this page',
  ).toEqual([[`1|${h.pageName}`], true]);
  // The Guardian's own read of the page (runGuardian) comes first: the next is the button's.
  await vi.waitFor(() => expect(h.page.count('decisionSnapshot')).toBeGreaterThan(0));
  const late = h.page.holdNext('decisionSnapshot');
  /** @type {Promise<unknown>} */
  const acted =
    via === 'dock'
      ? Promise.resolve(dock?.go())
      : Promise.resolve(/** @type {HTMLButtonElement} */ (own).click());
  await late.reached;
  return {
    ...h,
    x,
    sig,
    late,
    acted,
    settle: async () => {
      late.release();
      await acted;
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

/** What can change while the panel reads the page for an approval or a confirmation. */
const MOVES = /** @type {[string, (h: Awaited<ReturnType<typeof pickWaiting>>) => void][]} */ ([
  [
    'new intake',
    (h) => {
      h.state.intake = { record: { client: 'replacement' }, warnings: [], done: [] };
    },
  ],
  [
    'cleared intake',
    (h) => {
      h.state.intake = null;
      h.state.aiCache.clear();
    },
  ],
  [
    'cache eviction',
    (h) => {
      h.state.aiCache.clear();
    },
  ],
  [
    'cached item replacement',
    (h) => {
      h.state.aiCache.set(h.sig, { ...h.x });
    },
  ],
  [
    'cache replacement',
    (h) => {
      h.state.aiCache = new Map([[`1\n${h.pageName}\nreplacement`, { key: 'replacement' }]]);
    },
  ],
  [
    'tab replacement',
    (h) => {
      h.state.tab = { ...h.state.tab, id: 2 };
    },
  ],
  [
    'URL change',
    (h) => {
      h.state.tab = { ...h.state.tab, url: `${QUOTE_URL}&quote=other` };
    },
  ],
]);

test('renderAi approval ignores a deferred snapshot after intake, cache, tab, or URL changes', async () => {
  for (const via of /** @type {const} */ (['row', 'dock']))
    for (const [label, move] of MOVES) {
      const h = await pickWaiting({ via });
      move(h);
      await h.settle();
      expect(h.x.approved, `${via}, ${label}: late approval did not mark the cached item`).toBe(
        false,
      );
      expect(
        h.x.rejected,
        `${via}, ${label}: late approval did not rewrite the item as moved`,
      ).toBe(false);
      expect(h.began.fills, `${via}, ${label}: late approval did not start a fill`).toBe(0);
    }
});

test('renderAi confirmation ignores a deferred snapshot after intake, cache, tab, or URL changes', async () => {
  for (const via of /** @type {const} */ (['row', 'dock']))
    for (const [label, move] of MOVES) {
      const h = await pickWaiting({ rejected: true, via });
      move(h);
      await h.settle();
      expect(h.x.confirmed, `${via}, ${label}: late confirmation did not settle the hold`).toBe(
        false,
      );
      expect(h.began.fills, `${via}, ${label}: late confirmation did not start a fill`).toBe(0);
    }
});

test('renderAi approval and confirmation allow an active-driver change when intake/page/cache remain current', async () => {
  for (const via of /** @type {const} */ (['row', 'dock'])) {
    const approved = await pickWaiting({ via });
    approved.state.active = { drivers: 1, vehicles: 0, trailers: 0 };
    await approved.settle();
    expect(approved.x.approved, 'active-driver change does not invalidate approval').toBe(true);
    await vi.waitFor(() =>
      expect(approved.began.fills, 'current approval still continues the fill').toBe(1),
    );

    const confirmed = await pickWaiting({ rejected: true, via });
    confirmed.state.active = { drivers: 1, vehicles: 0, trailers: 0 };
    await confirmed.settle();
    expect(confirmed.x.confirmed, 'active-driver change does not invalidate confirmation').toBe(
      true,
    );
    await vi.waitFor(() =>
      expect(confirmed.began.fills, 'current confirmation still continues the fill').toBe(1),
    );
  }
});

test('dispatched answers retain durable holds across intake, cache and transport changes', async () => {
  for (const scenario of [
    'intake-replaced',
    'intake-cleared',
    'cache-cleared',
    'transport-error',
  ]) {
    const x = /** @type {Pick} */ ({
      key: 'choice',
      label: 'Choice',
      controlKind: 'radio',
      choice: 'No',
      autoOk: true,
      applyable: true,
      options: ['Yes', 'No'],
      tip: '',
      checks: [],
    });
    let wrote = false;
    const kit = {
      decisionSnapshot: () => snapshotOf(pageFields([x], wrote ? { choice: 'No' } : {})),
      answer: () => {
        wrote = true;
        return [{ key: x.key, label: x.label, ok: true, shown: 'No' }];
      },
    };
    const h = await assisting({
      frames: [{ frameId: 0, documentId: 'doc-0', kit }],
      auto: true,
      session: 'original-intake',
    });
    const fill = [{ unknown: [question('choice', 'Choice')] }];
    h.seed(fill, [x]);
    const answering = h.page.holdNext('answer');
    const run = h.assist(fill);
    await answering.reached;
    let stored = await storedPending(h.chrome);
    expect(stored.length, 'the hold is saved before answer dispatch settles').toBe(1);
    expect(/** @type {{ documentId: string }} */ (stored[0].origin).documentId).toBe('doc-0');
    if (scenario === 'intake-replaced') {
      h.state.intake = { record: { replacement: true }, warnings: [], done: [] };
      h.usageLog.startSession('replacement-intake');
      h.core.discardAiSuggestions();
    } else if (scenario === 'intake-cleared') {
      h.state.intake = null;
      h.usageLog.restoreSession(null);
      h.state.aiCache.clear();
    } else h.state.aiCache.clear();
    if (scenario === 'transport-error') answering.fail(new Error('settlement unavailable'));
    else answering.release();
    await run;
    stored = await storedPending(h.chrome);
    expect(stored.length, `${scenario}: no lost or duplicated pending record`).toBe(1);
    expect(stored[0].scope).toBe('original-intake');
    expect(h.assistant.pendingAi(1, h.pageName).length, `${scenario}: Continue still waits`).toBe(
      1,
    );
    expect(
      h.state.filled.size,
      'stale execution does not update the replacement intake bookkeeping',
    ).toBe(0);
    h.state.aiCache.clear();
    h.usageLog.startSession('replacement-intake');
    await h.core.restoreAiPending();
    expect(
      h.assistant.pendingAi(1, h.pageName).length,
      'the physical quote hold survives reload under a new intake',
    ).toBe(1);
    expect(
      stored.some((value) => Object.hasOwn(value, 'record') || Object.hasOwn(value, 'contextKey')),
    ).toBe(false);
  }
});

test('a trusted correction before Reject settles the originating automatic choice', async () => {
  const { core, assistant } = await loadPanel();
  /** @type {Record<string, unknown>} */
  const x = {
    key: 'choice',
    done: 'auto',
    rejected: false,
    origin: {
      frameId: 0,
      documentId: 'doc-0',
      questionHash: core.aiQuestionHash({ key: 'choice', label: 'Choice' }),
      fieldHash: 'expected',
    },
  };
  put(core.state, { tab: { id: 1 }, aiCache: new Map([['1\nQuote', x]]) });
  expect(
    await core.settleRejectedAi('Quote', [{ key: 'choice', label: 'Choice' }], {
      frameId: 0,
      documentId: 'doc-0',
    }),
  ).toBe(true);
  expect(x.manual).toBe(true);
  x.rejected = true;
  expect(
    assistant.pendingAi(1, 'Quote').length,
    'Reject cannot reinstate a hold on an already trusted correction',
  ).toBe(0);
});

/**
 * An automatic pick rejected on quote one's tab 1, and its copy on tab 2, both of quote one's address.
 * @param {FakeChrome} [chrome]
 */
async function quoteRetirement(chrome = makeChrome()) {
  const panel = await loadPanel({ chrome });
  const saved = pendingWrites(chrome);
  const url = 'https://example.test/quote?id=one';
  const intake = { record: {} };
  /** @type {Record<string, unknown>} */
  const x = {
    key: 'choice',
    done: 'auto',
    rejected: true,
    quoteHash: panel.core.aiFingerprint(url),
    origin: {
      frameId: 0,
      documentId: 'original-doc',
      questionHash: 'question',
      fieldHash: 'value',
    },
  };
  const other = { ...x };
  put(panel.core.state, {
    intake,
    tab: { id: 1, url },
    aiCache: new Map([
      ['1\n/quote', x],
      ['2\n/quote', other],
    ]),
    agentKeys: new Map([['/quote', new Set(['choice'])]]),
  });
  const ctx = { tabId: 1, tabUrl: url, intake, carrier: {} };
  return { ...panel, chrome, state: panel.core.state, x, other, ctx, saved };
}

test('retirement distinguishes replacement documents from changed answers and isolates quotes', async () => {
  const live = await quoteRetirement();
  expect(
    await live.core.retireAiOrigins(live.ctx, [
      { frameId: 0, documentId: 'original-doc', result: 'changed value' },
    ]),
  ).toBe(false);
  expect(
    live.assistant.pendingAi(1, '/quote').length,
    'a changed answer in the same document still requires review',
  ).toBe(1);
  const replaced = await quoteRetirement();
  expect(
    await replaced.core.retireAiOrigins(replaced.ctx, [
      { frameId: 0, documentId: 'replacement-doc' },
    ]),
  ).toBe(true);
  expect(replaced.assistant.pendingAi(1, '/quote').length).toBe(0);
  expect(replaced.state.aiCache.get('2\n/quote'), 'another tab is untouched').toBe(replaced.other);
  expect(replaced.x.approved, 'retirement cannot approve an answer').toBe(undefined);
  const otherQuote = await quoteRetirement();
  otherQuote.state.tab.url = 'https://example.test/quote?id=two';
  expect(
    otherQuote.assistant.pendingAi(1, '/quote').length,
    'normalized page names cannot inherit another quote hold',
  ).toBe(0);
  expect(
    await otherQuote.core.retireAiOrigins(
      { ...otherQuote.ctx, tabUrl: otherQuote.state.tab.url },
      [],
    ),
  ).toBe(true);
});

test('missing frame results do not retire a hold without explicit document-gone proof', async () => {
  const h = await quoteRetirement();
  put(/** @type {object} */ (h.x.origin), { frameId: 2 });
  const frames = [{ frameId: 0, documentId: 'top-doc' }];
  // Chrome reaches the pick's document: it is still there.
  expect(await h.core.retireAiOrigins(h.ctx, frames)).toBe(false);
  expect(h.assistant.pendingAi(1, '/quote').length).toBe(1);
  // Chrome says the document is gone.
  h.chrome.answer.executeScript = (injection) => {
    throw new Error(`No document with id ${injection.target.documentIds?.[0]} in tab with id 1.`);
  };
  expect(await h.core.retireAiOrigins(h.ctx, frames)).toBe(true);
});

test('stale retirement snapshots cannot remove a replacement intake or cached decision', async () => {
  for (const change of ['intake', 'url', 'cache']) {
    const h = await quoteRetirement();
    const page = framesWithKits(h.chrome, [
      {
        frameId: 0,
        documentId: 'replacement-doc',
        kit: { decisionSnapshot: () => snapshotOf([]) },
      },
    ]);
    const late = page.holdNext('decisionSnapshot');
    const action = h.core.retireAiOrigins(h.ctx);
    await late.reached;
    if (change === 'intake') h.state.intake = { record: {} };
    if (change === 'url') h.state.tab.url = 'https://example.test/quote?id=two';
    if (change === 'cache') h.state.aiCache.set('1\n/quote', { ...h.x });
    late.release();
    expect(await action, change).toBe(false);
    expect(h.state.aiCache.has('1\n/quote'), change).toBe(true);
    expect(h.saved(), change).toBe(0);
  }
});

test('reloading an intake drops settled ledger entries without losing unresolved holds', async () => {
  const chrome = makeChrome();
  const panel = await openWhole(chrome);
  const { core } = panel;
  await load(panel, new Uint8Array(SAMPLE_PDF));
  const id = core.state.intake?.intakeId;
  const sig = (/** @type {string} */ item) =>
    ['1', '/quote', DEFAULT_MODEL, POLICY_VERSION, 'context', item].join('\n');
  const manual = { key: 'manual', label: 'Manual', choice: 'Yes', done: 'auto', manual: true };
  const pending = { key: 'pending', label: 'Pending', choice: 'No', done: 'auto' };
  core.state.aiCache = new Map([
    [sig('manual'), manual],
    [sig('pending'), pending],
  ]);
  const stored = async () =>
    /** @type {{ key: string, scope: string }[]} */ (
      (await chrome.api.storage.local.get('aiPendingDecisions')).aiPendingDecisions ?? []
    );
  await core.persistAiPending();
  expect(
    (await stored()).map((x) => [x.key, x.scope]),
    'the previous ledger contains the settled and unresolved decisions',
  ).toEqual([
    ['manual', id],
    ['pending', id],
  ]);
  core.doneRestored.add(`${id}|1`);
  await load(panel, new Uint8Array(SAMPLE_PDF));
  expect(core.state.intake?.intakeId, 'the same intake').toBe(id);
  expect(
    core.state.aiCache.has(sig('manual')),
    'the old manual decision cannot suppress a fresh unresolved question',
  ).toBe(false);
  expect(
    core.state.aiCache.get(sig('pending')),
    'the existing unresolved hold keeps its identity',
  ).toBe(pending);
  expect((await stored()).map((x) => x.key)).toEqual(['pending']);
  expect(
    core.doneRestored.size,
    "the intake's done actions may be restored again (its records are kept now)",
  ).toBe(0);
}, 20_000);

// Audit 2026-11-07, AI-04: a decision and a pending hold say which prompt picked them.
test('an AI decision event and a pending hold record carry the prompt hash', async () => {
  const chrome = makeChrome();
  const { core, assistant } = await loadPanel({ chrome });
  put(core.state, { intake: { record: {} } });
  const x = {
    key: 'k',
    label: 'Q',
    choice: 'No',
    controlKind: 'radio',
    model: 'gpt-6-luna',
    policy: 'luna-evidence-v6',
    promptHash: '0123456789ab',
    done: 'auto',
    pendingScope: 'scope',
  };
  expect(
    assistant.aiDecisionEvent(x, { carrier: { id: 'progressive' }, page: 'p' }, 'approved')
      .promptHash,
  ).toBe('0123456789ab');
  core.state.aiCache.set(['1', 'p', 'gpt-6-luna', 'luna-evidence-v6', 'ctx', 'item'].join('\n'), x);
  await core.persistAiPending();
  expect((await storedPending(chrome))[0].promptHash).toBe('0123456789ab');
});

// 2026-10-05 FL run: after the first vehicle's Add Vehicle was continued, the second and third
// vehicles' (same headings) were taken for the agent going back, and Continue wasn't clicked.
test('a continued step is remembered per vehicle on vehicle pages, per driver on the driver page, quote-wide elsewhere', async () => {
  vi.useFakeTimers();
  const chrome = makeChrome();
  const { core, fill, scope } = await loadPanel({ chrome });
  feedHosts();
  // The page after the Continue on Add Vehicle: still the step it was (its signature unchanged).
  pageWithKit(chrome, { busy: () => false, signature: () => 'before' });
  const { state } = core;
  put(state, {
    intake: intakeOf({}),
    active: { vehicles: 0, drivers: 0, trailers: 0 },
    tab: { ...quoteTab(5, 'AddVehicle'), carrier: progressive },
  });
  const continued = (/** @type {string} */ page, /** @type {string} */ stepKey) =>
    fill.afterFill(reports([{ advanced: 'Continue', signatureBefore: 'before', stepKey }]), {
      carrier: progressive,
      page,
    });
  continued('AddVehicle', 'Vehicle Information / Common Questions');
  continued('BusinessOwnerInfo', 'Named Insured');
  continued('AddDriver', 'Driver');
  expect([...state.doneSteps]).toEqual([
    'AddVehicle|v0|Vehicle Information / Common Questions',
    'BusinessOwnerInfo||Named Insured',
    'AddDriver|d0|Driver',
  ]);
  const remembered = (/** @type {string} */ page) =>
    [...state.doneSteps].filter((s) => s.startsWith(scope.stepScope(page, progressive))).length;
  expect(remembered('AddVehicle'), 'back on the first vehicle: not continued again').toBe(1);
  state.active.vehicles = 1;
  expect(remembered('AddVehicle'), 'the next vehicle is a new step').toBe(0);
  state.active.drivers = 1;
  expect(
    remembered('BusinessOwnerInfo'),
    'a picker change never makes a page the agent left new again',
  ).toBe(1);
  expect(remembered('AddDriver'), 'the next driver is a new step').toBe(0);
  // One-address applications (AmWINS) keep one entry per page and step, whatever the active row.
  expect(scope.stepScope('Step', {})).toBe('Step||');
  // The Continue on Add Vehicle didn't take: clicked once more, as the entry its fill continued from.
  await vi.advanceTimersByTimeAsync(7000);
  expect([...state.advanceRetried], 'the lost-Continue retry uses the same entry').toEqual([
    'AddVehicle|v0|Vehicle Information / Common Questions',
  ]);
  expect(state.doneSteps.has('AddVehicle|v0|Vehicle Information / Common Questions')).toBe(false);
});

/**
 * The panel on Progressive's quote tab 3 with this intake's units, its done actions kept in local
 * storage for `intake-a`.
 * @param {{ record: Record<string, unknown>, active?: Record<string, number>, doneActions?: string[], kit?: Record<string, unknown> }} setup
 */
async function onList({ record, active = {}, doneActions = [], kit = {} }) {
  const chrome = makeChrome();
  const panel = await loadPanel({ chrome });
  panel.usageLog.startSession('intake-a');
  pageWithKit(chrome, kit);
  put(panel.core.state, {
    intake: intakeOf(record),
    active: { vehicles: 0, trailers: 0, drivers: 0, ...active },
    doneActions: new Set(doneActions),
    tab: { ...quoteTab(3, 'VehicleSummary'), carrier: progressive },
  });
  /** The done actions kept for tab 3 (persistDoneActions). */
  const kept = async () =>
    /** @type {string[] | undefined} */ (
      (await chrome.api.storage.local.get('doneActions:intake-a:3'))['doneActions:intake-a:3']
    );
  return { ...panel, state: panel.core.state, kept };
}

// OK live run, 2026-10-07: Progressive had filled the owner's driver page itself (nothing to fill,
// four answers kept), so the driver wasn't counted as entered and the driver list added it again.
test('a driver is entered once the driver list comes back from its page, filled or already there', async () => {
  const { fill, state } = await onList({ record: { drivers: [{}, {}] } });
  // Codex on PR #43: answers on the page alone (one may have failed, or the page was left) don't count.
  fill.afterFill(reports([{ filled: [], kept: [{ label: 'Driver Last Name' }] }]), {
    carrier: progressive,
    page: 'AddDriver',
  });
  expect(state.doneActions.has('driverEntered:0')).toBe(false);
  fill.unitArrival(progressive, 'AddDriver', 'DriverSummary');
  expect(state.doneActions.has('driverEntered:0'), 'continued: the list comes back from it').toBe(
    true,
  );
  await fill.pickListItem(progressive, 'DriverSummary');
  expect(state.active.drivers, 'the next driver').toBe(1);
  // Add Driver opened for the next one and left: not entered.
  state.doneActions.add('addDriver:1');
  await fill.pickListItem(progressive, 'DriverSummary');
  expect(state.active.drivers).toBe(1);
  expect(state.doneActions.has('driverEntered:1')).toBe(false);
});

// TN live run, 2026-10-07: the first intake trailer. Its pages are per trailer, its page marks it
// entered, and the vehicle list then works on the next trailer not entered yet.
test('trailers: their own page scope, entered once their page is filled, the next one picked on the list', async () => {
  const { fill, scope, state, kept } = await onList({
    record: { vehicles: [{}], trailers: [{}, {}], drivers: [{}] },
    doneActions: ['lookupVin:0', 'addTrailer:0'],
  });
  expect(scope.stepScope('AddTrailer', progressive)).toBe('AddTrailer|tr0|');
  expect(scope.stepScope('MostCommonTrailers', progressive)).toBe('MostCommonTrailers|tr0|');
  // Codex on PR #43: Add Trailer opened isn't the trailer entered (an unsupported tile, left), nor
  // answers filled on its page (one may have failed): only the list coming back from it.
  await fill.pickListItem(progressive, 'VehicleSummary');
  expect(state.active.trailers, 'still the first trailer').toBe(0);
  fill.afterFill(reports([{ filled: [{ label: 'VIN' }], kept: [] }]), {
    carrier: progressive,
    page: 'AddTrailer',
  });
  fill.unitArrival(progressive, 'AddTrailer', 'MostCommonTrailers');
  expect(
    state.doneActions.has('trailerEntered:0'),
    'filled, or gone back to the tiles: not entered',
  ).toBe(false);
  fill.unitArrival(progressive, 'AddTrailer', 'VehicleSummary');
  expect(state.doneActions.has('trailerEntered:0')).toBe(true);
  await vi.waitFor(async () =>
    expect(await kept(), 'kept for a panel reload').toContain('trailerEntered:0'),
  );
  await fill.pickListItem(progressive, 'VehicleSummary');
  expect(state.active.trailers, 'the next trailer not entered').toBe(1);
  expect(state.active.vehicles, 'the vehicle stays').toBe(0);
});

// Codex on PR #43: coming back to the list (Back, the top menu) is no proof; the list showing the
// trailer's VIN is. Progressive lists each unit on the quote with its VIN.
test('a trailer is on the quote when the vehicle list shows its VIN', async () => {
  const record = {
    vehicles: [{ vin: '1XPWD40X1DD000001' }],
    trailers: [{ vin: '1W1MAFZB0KA000002' }],
    drivers: [],
  };
  const run = async (/** @type {string[]} */ doneActions, /** @type {boolean[]} */ shown) => {
    /** @type {unknown[]} */
    const asked = [];
    const { fill, state } = await onList({
      record,
      doneActions,
      kit: {
        listed: (/** @type {unknown} */ items) => {
          asked.push(items);
          return shown;
        },
      },
    });
    await fill.pickListItem(progressive, 'VehicleSummary');
    return { done: state.doneActions, asked };
  };
  // Listed: entered, whatever the return looked like.
  let r = await run(['lookupVin:0', 'addTrailer:0'], [true, true]);
  expect(r.done.has('trailerEntered:0')).toBe(true);
  expect(r.asked).toEqual([['1XPWD40X1DD000001', '1W1MAFZB0KA000002']]);
  // Back from Add Trailer (marked on the return), the list shows the truck's VIN but not the trailer's: not entered.
  r = await run(['lookupVin:0', 'addTrailer:0', 'trailerEntered:0'], [true, false]);
  expect(r.done.has('trailerEntered:0')).toBe(false);
  // A list that shows no VINs at all proves nothing: the return decides.
  r = await run(['lookupVin:0', 'addTrailer:0', 'trailerEntered:0'], [false, false]);
  expect(r.done.has('trailerEntered:0')).toBe(true);
});

// Codex on PR #43: the panel closed while the agent finished a driver's page misses the return; the
// driver list showing the driver's name counts.
test('a driver the driver list shows by name is entered', async () => {
  let shown = [true, true];
  const { fill, state } = await onList({
    record: {
      vehicles: [],
      trailers: [],
      drivers: [
        { first: 'Jordan', last: 'Sample' },
        { first: 'Casey', last: 'Example' },
      ],
    },
    active: { drivers: 1 },
    doneActions: ['driverEntered:0', 'addDriver:1'],
    kit: { listed: () => shown },
  });
  await fill.pickListItem(progressive, 'DriverSummary');
  expect(state.doneActions.has('driverEntered:1'), 'listed: entered').toBe(true);
  // Not shown proves nothing (the list may write the name another way): markers stay.
  shown = [false, false];
  await fill.pickListItem(progressive, 'DriverSummary');
  expect(state.doneActions.has('driverEntered:0')).toBe(true);
});

// Codex on PR #43: one row with a name two intake drivers share would count for both, and the
// second driver would never be added. Such a name (or one inside another's) proves nothing.
test('a driver name another intake driver shares is not taken as entered', async () => {
  /** @type {unknown[]} */
  const asked = [];
  // Every name asked about is on the list (as the page's listed() would say for a shown row).
  const listed = (/** @type {string[][]} */ names) => {
    asked.push(names);
    return names.map((n) => n.length >= 2);
  };
  const { fill, state } = await onList({
    record: {
      vehicles: [],
      trailers: [],
      drivers: [
        { first: 'Jordan', last: 'Sample' },
        { first: 'Jordan', last: 'Sample' },
        { first: 'Mary Ann', last: 'Lee' },
        { first: 'Ann', last: 'Lee' },
        { first: 'Casey', last: 'Example' },
      ],
    },
    kit: { listed },
  });
  await fill.pickListItem(progressive, 'DriverSummary');
  expect(asked[0]).toEqual([[], [], ['Mary Ann', 'Lee'], [], ['Casey', 'Example']]);
  expect([...state.doneActions].sort()).toEqual(['driverEntered:2', 'driverEntered:4']);
  expect(state.active.drivers, 'the first Jordan Sample is still to add').toBe(0);
});

// Codex on PR #43: the agent switched tabs while the list was read: the answer is the old tab's.
test('a list read for one tab is not applied after the agent switched tabs', async () => {
  const agent = { switchesTabs: () => {} };
  const { fill, state } = await onList({
    record: {
      vehicles: [{ vin: '1XPWD40X1DD000001' }],
      trailers: [{ vin: '1W1MAFZB0KA000002' }],
      drivers: [],
    },
    doneActions: ['lookupVin:0'],
    kit: {
      listed: () => {
        agent.switchesTabs();
        return [true, true];
      },
    },
  });
  // The agent brings another quote tab to the front while the page answers.
  agent.switchesTabs = () => {
    state.tab = { ...quoteTab(4, 'VehicleSummary'), carrier: progressive };
  };
  await fill.pickListItem(progressive, 'VehicleSummary');
  expect(state.tab.id).toBe(4);
  expect(state.doneActions.has('trailerEntered:0')).toBe(false);
});

// Live run 2026-10-10: the agent ran the VIN lookup on Add Vehicle themselves, and on Vehicle
// Summary the automatic fill clicked Add Vehicle for the same vehicle again. A vehicle back from
// its own pages that the list shows by its VIN is on the quote: no Add Vehicle for it. The VIN
// alone isn't enough (audit 2026-10-10): the list also shows the vehicles the USDOT lookup found,
// which are added only with Add Vehicle.
test('a vehicle back from its pages that the summary lists by its VIN counts as added', async () => {
  let shown = [true, true];
  const { fill, state } = await onList({
    record: {
      vehicles: [{ vin: '1XPWD40X1DD000001' }, { vin: '1FTBR3X87MKA00002' }],
      trailers: [],
      drivers: [],
    },
    kit: { listed: () => shown },
  });
  // Both VINs shown (the USDOT lookup's list), neither vehicle's page visited: still to add.
  await fill.pickListItem(progressive, 'VehicleSummary');
  expect([...state.doneActions]).toEqual([]);
  expect(state.active.vehicles).toBe(0);
  // The agent added the first one themselves (its VIN lookup on Add Vehicle) and came back.
  fill.unitArrival(progressive, 'AddVehicle', 'VehicleSummary');
  fill.unitArrival(progressive, 'DriverSummary', 'VehicleSummary');
  await fill.pickListItem(progressive, 'VehicleSummary');
  expect([...state.doneActions].sort()).toEqual([
    'addVehicle:0',
    'lookupVin:0',
    'vehicleReturned:0',
  ]);
  expect(state.active.vehicles, 'the second vehicle is the one to add').toBe(1);
  // Back from the second one's pages, but the list doesn't show its VIN: proves nothing.
  shown = [true, false];
  fill.unitArrival(progressive, 'AddVehicle', 'VehicleSummary');
  await fill.pickListItem(progressive, 'VehicleSummary');
  expect(state.doneActions.has('addVehicle:1') || state.doneActions.has('lookupVin:1')).toBe(false);
  // Shown now: added.
  shown = [true, true];
  await fill.pickListItem(progressive, 'VehicleSummary');
  expect(state.doneActions.has('lookupVin:1') && state.doneActions.has('addVehicle:1')).toBe(true);
});

const PICK = { carrier: 'progressive', code: 'CA', session: 's1', dismissed: null };

/** @typedef {{ scope: string | null, doneSteps: string[], autoPages: string[], autoPaused: boolean, advanceRetried: string[], agentPageEdits: string[], quoteState: typeof PICK | null }} Journal */
/** A tab's journal as the panel keeps it for the browser session (storage.session). @param {FakeChrome} chrome @param {number} tabId */
const journalIn = async (chrome, tabId) =>
  /** @type {Journal | undefined} */ (
    (await chrome.api.storage.session.get(`journal:${tabId}`))[`journal:${tabId}`]
  );

const SAMPLE_PDF = fs.readFileSync('test/fixtures/sample-intake.pdf');

/** The sample application's answers as the panel reads them (garaged in Springfield, IL). */
async function sampleRecord() {
  const raw = await readIntakeFields(pdfjsNode, new Uint8Array(SAMPLE_PDF));
  const read = normalizeIntake(raw, { today: new Date('2026-12-12') });
  if (!('record' in read)) throw new Error('the sample application was not read');
  return read.record;
}

/** What the panel's page has in Chrome and jsdom lacks. */
function browserPieces() {
  vi.stubGlobal('matchMedia', (/** @type {string} */ query) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
}

/** The sample application with these boxes filled in otherwise, saved as a PDF. @param {Record<string, string>} values */
async function pdfWith(values) {
  const doc = await pdfjsNode.getDocument({
    data: new Uint8Array(SAMPLE_PDF),
    isEvalSupported: false,
  }).promise;
  const fields = (await doc.getFieldObjects()) ?? {};
  for (const [name, value] of Object.entries(values)) {
    for (const widget of /** @type {{ id: string }[]} */ (fields[name] ?? []))
      doc.annotationStorage.setValue(widget.id, { value });
  }
  const bytes = await doc.saveDocument();
  await doc.destroy();
  return bytes;
}

/** The panel opened whole, as Chrome opens it (sidepanel.js), on what `chrome` has stored, the AI assistant off. @param {FakeChrome} chrome */
async function openWhole(chrome) {
  await settled();
  browserPieces();
  vi.stubGlobal('fetch', async () => {
    throw new Error('offline');
  });
  const panel = await loadPanel({ chrome });
  await panel.usageLog.saveSettings({ aiOn: false, lunaNames: false });
  vi.stubGlobal('pdfjsWorker', await import('../../../lib/pdf.worker.min.mjs'));
  await import('../../../sidepanel/sidepanel.js');
  await vi.waitFor(() => expect(chrome.callsTo('tabs.query').length).toBeGreaterThan(0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  return panel;
}

/**
 * The browser closed and opened again, the panel with it: what was kept for the session is gone.
 * `setup`: what this computer's storage is like before the panel opens.
 * @param {FakeChrome} chrome
 * @param {(next: FakeChrome) => void} [setup]
 */
async function restarted(chrome, setup) {
  const next = makeChrome();
  await next.api.storage.local.set(Object.fromEntries(chrome.api.storage.local.data));
  setup?.(next);
  return { chrome: next, panel: await openWhole(next) };
}

/** An intake PDF the agent loads. @param {Awaited<ReturnType<typeof openWhole>>} panel @param {Uint8Array} bytes */
const load = (panel, bytes, name = 'intake.pdf') =>
  panel.intake.loadFile(
    /** @type {File} */ (
      /** @type {unknown} */ ({
        name,
        type: 'application/pdf',
        arrayBuffer: async () => bytes.slice().buffer,
      })
    ),
  );

/** What is kept of an intake's corrections and checks on this computer (src/kept-work.js). @param {FakeChrome} chrome @param {string} id */
const keptWork = async (chrome, id) =>
  /** @type {{ at: number, edits: unknown[], checks: unknown[] } | undefined} */ (
    (await chrome.api.storage.local.get(`keptWork:${id}`))[`keptWork:${id}`]
  );

/** The panel on quote tab 7 for intake `intakeId`, its journals in `chrome`'s session storage, the AI assistant off. @param {FakeChrome} chrome @param {string} [intakeId] */
async function onQuoteTab(chrome, intakeId = 'intake-a') {
  browserPieces();
  const panel = await loadPanel({ chrome });
  await panel.usageLog.saveSettings({ aiOn: false, lunaNames: false });
  const record = await sampleRecord();
  feedHosts();
  panel.usageLog.startSession(intakeId);
  put(panel.core.state, {
    intake: { record, warnings: [], done: [], agentEdited: [] },
    tab: { id: 7, url: QUOTE_URL, carrier: progressive },
    quoteOwners: new Map([[7, intakeId]]),
  });
  return panel;
}

/** Quote tab 7's page: a fill puts one answer in, and the page stays on its step after a Continue. @param {FakeChrome} chrome */
const pageOnStep = (chrome) =>
  pageWithKit(chrome, {
    fill: () => ({ fields: 2, filled: [{ key: 'a', label: 'A', path: null, shown: '1' }] }),
    answerEdits: () => [],
    busy: () => false,
    signature: () => 'before',
    decisionSnapshot: () => null,
  });

// Audit 2026-11-07, FLOW-06: a panel opened again forgot the steps it had continued from (an
// automatic fill on a step the agent went back to clicked Next again), a pause, the pages whose
// follow-ups fill by themselves and the tab's quote-state hold. Each tab's journal is kept in
// storage.session (the panel's `store`), keys and ids only, and read as the panel comes to the tab.
test('a tab’s continued steps, pause, filled pages and quote state outlive the panel (FLOW-06)', async () => {
  const chrome = makeChrome();
  const before = await onQuoteTab(chrome);
  /** @type {string[]} */
  const writes = [];
  chrome.api.storage.onChanged.addListener(
    (/** @type {unknown} */ changes, /** @type {unknown} */ area) => {
      if (area === 'session')
        writes.push(
          ...Object.keys(/** @type {object} */ (changes)).filter((k) => k.startsWith('journal:')),
        );
    },
  );
  put(before.core.state, {
    doneSteps: new Set(['application|v0|Vehicles@next']),
    autoPages: new Set(['application']),
    autoPaused: true,
    advanceRetried: new Set(['application|v1|Vehicles@next']),
    agentPageEdits: new Set(['/quote|s:Policyholder Information']),
  });
  before.core.state.quoteStates.set(7, { ...PICK });
  await before.core.keepJournal(7);
  await before.core.keepJournal(7);
  expect(writes, 'written once while nothing changed').toEqual(['journal:7']);
  // Another tab's, from its kept session: its own key.
  before.core.state.tabSessions.set(8, {
    doneSteps: new Set(['Drivers|d0|next']),
    autoPages: new Set(),
    autoPaused: false,
  });
  await before.core.keepJournal(8);
  const other8 = await journalIn(chrome, 8);
  expect([other8?.doneSteps, other8?.quoteState]).toEqual([['Drivers|d0|next'], null]);
  // No answer or client text: keys, pages and the state's code only.
  expect(Object.keys((await journalIn(chrome, 7)) ?? {}).sort()).toEqual([
    'advanceRetried',
    'agentPageEdits',
    'autoPages',
    'autoPaused',
    'doneSteps',
    'quoteState',
    'scope',
  ]);

  // The panel opened again on that tab: all of it is back, once.
  const after = await onQuoteTab(chrome);
  const s = after.core.state;
  await after.core.restoreJournal(7);
  expect([
    [...s.doneSteps],
    [...s.autoPages],
    s.autoPaused,
    [...s.advanceRetried],
    [...s.agentPageEdits],
    s.quoteStates.get(7),
  ]).toEqual([
    ['application|v0|Vehicles@next'],
    ['application'],
    true,
    ['application|v1|Vehicles@next'],
    ['/quote|s:Policyholder Information'],
    PICK,
  ]);
  s.autoPaused = false;
  s.doneSteps.clear();
  await after.core.restoreJournal(7);
  expect([s.autoPaused, s.doneSteps.size], 'once: what the panel did since stays').toEqual([
    false,
    0,
  ]);
  // A tab no longer in front by the time the journal is read: left for its own arrival.
  const moved = await onQuoteTab(chrome);
  const reading = moved.core.restoreJournal(7);
  put(moved.core.state, { tab: { id: 9 } });
  await reading;
  expect([moved.core.state.doneSteps.size, moved.core.state.quoteStates.size]).toEqual([0, 0]);
  // Another intake: the tab's quote state only (it outlives the intake), no fill's record.
  const other = await onQuoteTab(chrome, 'intake-b');
  await other.core.restoreJournal(7);
  expect([
    other.core.state.doneSteps.size,
    other.core.state.autoPages.size,
    other.core.state.autoPaused,
    other.core.state.quoteStates.get(7),
  ]).toEqual([0, 0, false, PICK]);

  // A new, cleared or reloaded client: every journal keeps its quote state only; a closed tab's goes.
  await after.core.forgetJournals();
  expect([await journalIn(chrome, 7), await journalIn(chrome, 8)]).toEqual([
    { scope: null, quoteState: PICK },
    undefined,
  ]);
  const reloaded = await onQuoteTab(chrome);
  await reloaded.core.restoreJournal(7);
  expect([
    reloaded.core.state.doneSteps.size,
    reloaded.core.state.autoPaused,
    reloaded.core.state.quoteStates.get(7),
  ]).toEqual([0, false, PICK]);
  await after.core.forgetJournals(7);
  expect(await journalIn(chrome, 7)).toBe(undefined);
});

test('a tab’s continued steps, pause, filled pages and quote state outlive the panel (FLOW-06) (part 2)', async () => {
  // Read as the panel comes to a tab, before the page's layout is asked for.
  const chrome = makeChrome();
  chrome.openTab({ id: 7, url: QUOTE_URL, active: true });
  await chrome.api.storage.session.set({
    'journal:7': {
      scope: 'intake-a',
      doneSteps: ['AddVehicle|v0|next'],
      autoPages: [],
      autoPaused: false,
      advanceRetried: [],
      agentPageEdits: [],
      quoteState: null,
    },
  });
  const panel = await onQuoteTab(chrome);
  const { state } = panel.core;
  put(state, { tab: null });
  const session = chrome.api.storage.session;
  const get = session.get.bind(session);
  /** @type {(() => void) | null} */
  let release = null;
  session.get = async (/** @type {Parameters<typeof get>[0]} */ keys) => {
    if (keys === 'journal:7')
      await new Promise((resolve) => {
        release = () => resolve(undefined);
      });
    return get(keys);
  };
  const arriving = panel.tab.refreshTab();
  await vi.waitFor(() => expect(release, 'the journal is being read').not.toBe(null));
  expect(state.layoutPending, 'no layout is asked for before it').toBe(null);
  /** @type {() => void} */ (/** @type {unknown} */ (release))();
  await arriving;
  expect([...state.doneSteps]).toEqual(['AddVehicle|v0|next']);
  expect(state.layoutPending?.page).toBe('AddVehicle');
  clearTimeout(state.layoutTimer);
  session.get = get;

  // Kept as each fill ends: the agent's, and a follow-up one.
  pageOnStep(chrome);
  state.doneSteps.add('AddVehicle|v1|next');
  await panel.fill.fillPage();
  await vi.waitFor(async () =>
    expect((await journalIn(chrome, 7))?.doneSteps).toEqual([
      'AddVehicle|v0|next',
      'AddVehicle|v1|next',
    ]),
  );
  vi.useFakeTimers();
  state.autoPages.add('AddVehicle');
  state.doneSteps.add('AddVehicle|v2|next');
  panel.coordinator.scheduleAutoFill('AddVehicle');
  await vi.advanceTimersByTimeAsync(1000);
  expect(state.filling).toBe(false);
  expect((await journalIn(chrome, 7))?.doneSteps, 'a follow-up fill keeps it too').toEqual([
    'AddVehicle|v0|next',
    'AddVehicle|v1|next',
    'AddVehicle|v2|next',
  ]);

  // As the agent's Fill lifts a pause.
  put(state, { autoPaused: true });
  await panel.core.keepJournal(7);
  expect((await journalIn(chrome, 7))?.autoPaused).toBe(true);
  await panel.fill.fillPage();
  await vi.advanceTimersByTimeAsync(0);
  expect((await journalIn(chrome, 7))?.autoPaused).toBe(false);

  // As Continue is clicked again (its step to continue from again), then as it pauses.
  const step = 'AddVehicle|v0|Vehicles';
  const continued = () =>
    panel.fill.afterFill(
      /** @type {import('../../../types.js').FillReport[]} */ (
        /** @type {unknown} */ ([
          { advanced: 'Continue', signatureBefore: 'before', stepKey: 'Vehicles' },
        ])
      ),
      { carrier: progressive, page: 'AddVehicle' },
    );
  continued();
  expect(state.doneSteps.has(step)).toBe(true);
  await vi.advanceTimersByTimeAsync(7000);
  const retried = await journalIn(chrome, 7);
  expect([retried?.doneSteps.includes(step), retried?.advanceRetried.includes(step)]).toEqual([
    false,
    true,
  ]);
  continued();
  await vi.advanceTimersByTimeAsync(7000);
  expect([state.autoPaused, (await journalIn(chrome, 7))?.autoPaused]).toEqual([true, true]);

  // As the quote state changes: picked, taken over by a tab it opened, said right.
  const { coordinator } = panel;
  coordinator.noteQuoteState(7, 'progressive', 'CA');
  coordinator.inheritQuoteState({ id: 9, openerTabId: 7 });
  await vi.advanceTimersByTimeAsync(0);
  expect([
    (await journalIn(chrome, 7))?.quoteState,
    (await journalIn(chrome, 9))?.quoteState,
  ]).toMatchObject([
    { carrier: 'progressive', code: 'CA' },
    { carrier: 'progressive', code: 'CA' },
  ]);
  coordinator.dismissState();
  await vi.advanceTimersByTimeAsync(0);
  expect((await journalIn(chrome, 7))?.quoteState?.dismissed).toBe('intake-a|CA');
  // Another carrier's pick on this tab: forgotten (stateIssue).
  state.quoteStates.set(7, { ...PICK, carrier: 'geico' });
  coordinator.stateIssue();
  await vi.advanceTimersByTimeAsync(0);
  expect((await journalIn(chrome, 7))?.quoteState).toBe(null);
});

test('a tab’s continued steps, pause, filled pages and quote state outlive the panel (FLOW-06) (part 3)', async () => {
  const chrome = makeChrome();
  const panel = await openWhole(chrome);
  const { state } = panel.core;
  const stored = {
    scope: 'intake-a',
    doneSteps: ['AddVehicle|v0|next'],
    autoPages: ['AddVehicle'],
    autoPaused: true,
    advanceRetried: [],
    agentPageEdits: [],
    quoteState: PICK,
  };
  // A new client's intake, and the client cleared, start the fills over: each tab keeps its quote state only.
  await chrome.api.storage.session.set({ 'journal:7': stored });
  put(state, { doneSteps: new Set(['AddVehicle|v0|next']) });
  await load(panel, new Uint8Array(SAMPLE_PDF));
  expect(state.doneSteps.size).toBe(0);
  expect(await journalIn(chrome, 7)).toEqual({ scope: null, quoteState: PICK });
  await chrome.api.storage.session.set({ 'journal:7': stored });
  await panel.pdfView.clearClient();
  expect(await journalIn(chrome, 7)).toEqual({ scope: null, quoteState: PICK });
  // A closed tab's goes.
  chrome.events.tabs.onRemoved.fire(7, { isWindowClosing: false });
  await vi.waitFor(async () => expect(await journalIn(chrome, 7)).toBe(undefined));
});

// #401 review: a journal written before the panel read it back (a recorder message reaching
// noteQuoteState while refreshTab waited) replaced the stored one; the Continues clicked again were
// the panel's, not the tab's; and a write that failed was taken as written.
test('a tab’s journal written before it is read back keeps what was stored, each tab its own retried Continues', async () => {
  const chrome = makeChrome();
  await chrome.api.storage.session.set({
    'journal:7': {
      scope: 'intake-a',
      doneSteps: ['application|v0|Vehicles@next'],
      autoPages: ['application'],
      autoPaused: true,
      advanceRetried: ['application|v1|Vehicles@next'],
      quoteState: null,
    },
  });
  const early = await onQuoteTab(chrome);
  const s = early.core.state;
  s.quoteStates.set(7, { ...PICK });
  await early.core.keepJournal(7);
  expect(
    await journalIn(chrome, 7),
    'the stored journal stays, with the quote state added',
  ).toEqual({
    scope: 'intake-a',
    doneSteps: ['application|v0|Vehicles@next'],
    autoPages: ['application'],
    autoPaused: true,
    advanceRetried: ['application|v1|Vehicles@next'],
    agentPageEdits: [],
    quoteState: PICK,
  });
  await early.core.restoreJournal(7);
  expect([[...s.doneSteps], [...s.autoPages], s.autoPaused, [...s.advanceRetried]]).toEqual([
    ['application|v0|Vehicles@next'],
    ['application'],
    true,
    ['application|v1|Vehicles@next'],
  ]);

  // Each tab's own retried Continues: tab 8's kept session, not the tab in front.
  s.tabSessions.set(8, {
    doneSteps: new Set(),
    autoPages: new Set(),
    autoPaused: false,
    advanceRetried: new Set(['Drivers|d0|next']),
  });
  await early.core.keepJournal(8);
  expect((await journalIn(chrome, 8))?.advanceRetried).toEqual(['Drivers|d0|next']);
  // They go with their tab as the panel follows another, which starts with none, and come back with it.
  const tabs = await onQuoteTab(makeChrome());
  const { state } = tabs.core;
  state.advanceRetried.add('AddVehicle|v0|next');
  for (const id of [7, 8]) tabs.chrome?.openTab({ id, url: QUOTE_URL, active: id === 8 });
  await tabs.tab.refreshTab();
  expect([
    state.tab?.id,
    [...state.advanceRetried],
    [...state.tabSessions.get(7).advanceRetried],
  ]).toEqual([8, [], ['AddVehicle|v0|next']]);
  for (const id of [7, 8]) tabs.chrome?.openTab({ id, url: QUOTE_URL, active: id === 7 });
  await tabs.tab.refreshTab();
  expect([state.tab?.id, [...state.advanceRetried]]).toEqual([7, ['AddVehicle|v0|next']]);
  // And a tab the panel keeps nothing for yet has its own, empty.
  expect(tabs.coordinator.tabMaps(12).advanceRetried).toEqual(new Set());
  clearTimeout(state.layoutTimer);

  // A write that fails is written again by the next call, unchanged as the journal is.
  const failingChrome = makeChrome();
  const failing = await onQuoteTab(failingChrome);
  failing.core.state.doneSteps.add('application|v0|Vehicles@next');
  const session = failingChrome.api.storage.session;
  const set = session.set.bind(session);
  session.set = async () => {
    throw new Error('quota');
  };
  await failing.core.keepJournal(7);
  expect(await journalIn(failingChrome, 7)).toBe(undefined);
  session.set = set;
  await failing.core.keepJournal(7);
  expect((await journalIn(failingChrome, 7))?.doneSteps).toEqual(['application|v0|Vehicles@next']);
});

// #401 review: a journal merged before it was read back could only add, so a quote state the panel
// forgot (another carrier, no state), a pause the agent's Fill lifted, or a step to continue from
// again came back from the stored copy, and a stale pick then held every fill on the tab.
test('what the panel takes out of a tab’s journal before reading it back stays out', async () => {
  const stored = {
    scope: 'intake-a',
    doneSteps: ['application|v0|Vehicles@next', 'Drivers|d0|next'],
    autoPages: ['application'],
    autoPaused: true,
    advanceRetried: [],
    quoteState: PICK,
  };
  const chrome = makeChrome();
  const { set } = chrome.api.storage.session;
  const put7 = (/** @type {object} */ journal) =>
    chrome.api.storage.session.set({ 'journal:7': journal });
  await put7(stored);
  // The panel had the pick, then forgot it; Fill lifted the pause; a lost Continue is to be clicked again.
  const early = await onQuoteTab(chrome);
  await early.core.keepJournal(7, {
    dropped: ['quoteState', 'autoPaused', 'step:Drivers|d0|next'],
  });
  const j = await journalIn(chrome, 7);
  expect([j?.doneSteps, j?.autoPaused, j?.quoteState]).toEqual([
    ['application|v0|Vehicles@next'],
    false,
    null,
  ]);
  // Stored before the change (the write failed, or another copy's): the read-back leaves them out too.
  await put7({ ...stored, doneSteps: ['Drivers|d0|next'], autoPages: [] });
  const later = await onQuoteTab(chrome);
  chrome.api.storage.session.set = async () => {
    throw new Error('quota');
  };
  await later.core.keepJournal(7, {
    dropped: ['quoteState', 'autoPaused', 'step:Drivers|d0|next'],
  });
  chrome.api.storage.session.set = set;
  await later.core.restoreJournal(7);
  expect([
    later.core.state.quoteStates.has(7),
    later.core.state.autoPaused,
    later.core.state.doneSteps.size,
  ]).toEqual([false, false, 0]);
  // #401 review: a write before the read-back merged the stored pick in, but cached the copy's own
  // journal, so forgetting the pick, which leaves that journal as it was, wrote nothing, and a panel
  // opened later brought the pick back. The cache holds what was stored.
  await put7({ ...stored, doneSteps: [], autoPages: [], autoPaused: false });
  const cached = await onQuoteTab(chrome);
  await cached.core.keepJournal(7);
  expect(
    (await journalIn(chrome, 7))?.quoteState,
    'a fill ending first keeps the stored pick',
  ).toEqual(PICK);
  await cached.core.keepJournal(7, { dropped: ['quoteState'] });
  expect((await journalIn(chrome, 7))?.quoteState, 'the pick forgotten is written out').toBe(null);
  await cached.core.restoreJournal(7);
  const reopened = await onQuoteTab(chrome);
  await reopened.core.restoreJournal(7);
  expect(reopened.core.state.quoteStates.has(7), 'and a panel opened later has none').toBe(false);
  // Another copy wrote the old pick back after this one forgot it, before this one read the tab's
  // journal back: the read-back leaves it out here and writes it out there, whatever was cached.
  const raced = await onQuoteTab(chrome);
  await raced.core.keepJournal(7, { dropped: ['quoteState'] });
  await put7({ ...(await journalIn(chrome, 7)), quoteState: PICK });
  await raced.core.restoreJournal(7);
  expect([raced.core.state.quoteStates.has(7), (await journalIn(chrome, 7))?.quoteState]).toEqual([
    false,
    null,
  ]);
});

test('what the panel takes out of a tab’s journal before reading it back stays out (part 2)', async () => {
  // Where they are taken out, each before the tab's journal is read back (the stored one still has them).
  const stored = {
    scope: 'intake-a',
    doneSteps: ['AddVehicle|v0|Vehicles'],
    autoPages: [],
    autoPaused: true,
    advanceRetried: [],
    agentPageEdits: [],
    quoteState: PICK,
  };
  const opened = async () => {
    const chrome = makeChrome();
    await chrome.api.storage.session.set({ 'journal:7': stored });
    const panel = await onQuoteTab(chrome);
    pageOnStep(chrome);
    return { ...panel, chrome, state: panel.core.state, journal: () => journalIn(chrome, 7) };
  };
  // A tab's quote state gone from the page, or another carrier's (stateIssue).
  const gone = await opened();
  gone.coordinator.noteQuoteState(7, 'progressive', null);
  await vi.waitFor(async () => expect((await gone.journal())?.quoteState).toBe(null));
  const another = await opened();
  another.state.quoteStates.set(7, { ...PICK, carrier: 'geico' });
  another.coordinator.stateIssue();
  await vi.waitFor(async () => expect((await another.journal())?.quoteState).toBe(null));
  // A pause the agent's Fill lifts, and the lost Continue's step clicked again.
  vi.useFakeTimers();
  const filled = await opened();
  filled.state.autoPaused = true;
  await filled.fill.fillPage();
  await vi.advanceTimersByTimeAsync(0);
  expect((await filled.journal())?.autoPaused).toBe(false);
  const retried = await opened();
  retried.fill.afterFill(
    /** @type {import('../../../types.js').FillReport[]} */ (
      /** @type {unknown} */ ([
        { advanced: 'Continue', signatureBefore: 'before', stepKey: 'Vehicles' },
      ])
    ),
    { carrier: progressive, page: 'AddVehicle' },
  );
  await vi.advanceTimersByTimeAsync(7000);
  expect((await retried.journal())?.doneSteps).toEqual([]);
});

// Audit 2026-11-07, FLOW-17 (the maintainer: 24 hours on this computer): after a browser restart the
// same PDF came back with none of the agent's corrections and checks. Each save keeps them in local
// storage (keepKeptWork); the same intake loaded with no copy in the session gets them back
// (restoreKeptWork), the derived values following; a new client's intake or Clear lets them go.
test("the agent's corrections and checks of an intake come back after a browser restart, for a day", async () => {
  let chrome = makeChrome();
  let panel = await openWhole(chrome);
  await load(panel, new Uint8Array(SAMPLE_PDF));
  const id = String(panel.core.state.intake?.intakeId);
  const correct = async () => {
    const intake = /** @type {NonNullable<typeof panel.core.state.intake>} */ (
      panel.core.state.intake
    );
    intake.record.garaging.zip = '33139';
    intake.agentEdited = ['garaging.zip'];
    intake.done = [intake.warnings.findIndex((w) => w.code === 'vin.invalid')];
    await panel.intake.save();
  };
  await correct();
  const first = await keptWork(chrome, id);
  expect([first?.edits, first?.checks]).toEqual([
    [['garaging.zip', '33139']],
    [{ code: 'vin.invalid', path: 'vehicles[1].vin', n: 0 }],
  ]);
  // A save that changed neither leaves their day as it was.
  const at = Number(first?.at);
  await chrome.api.storage.local.set({ [`keptWork:${id}`]: { ...first, at: at - 1000 } });
  await panel.intake.save();
  expect((await keptWork(chrome, id))?.at).toBe(at - 1000);
  // The same PDF loaded again while it is open keeps the agent's work, and says so.
  await load(panel, new Uint8Array(SAMPLE_PDF));
  expect([panel.core.state.intake?.record.garaging.zip, panel.core.state.clientNote]).toEqual([
    '33139',
    'Same intake: you corrected 1 answer and checked 1 item, and that stays.',
  ]);
  // The same PDF read again with no session copy: they are back.
  ({ chrome, panel } = await restarted(chrome));
  await load(panel, new Uint8Array(SAMPLE_PDF));
  const back = /** @type {NonNullable<typeof panel.core.state.intake>} */ (panel.core.state.intake);
  expect([
    back.record.garaging.zip,
    back.agentEdited,
    back.done.map((i) => back.warnings[i].code),
  ]).toEqual(['33139', ['garaging.zip'], ['vin.invalid']]);
  expect(panel.core.state.clientNote).toBe(
    "Same intake as earlier: you corrected 1 answer and checked 1 item, and that's back (kept on this computer for a day).",
  );
  // Undone: nothing left to keep, so nothing is kept.
  back.record.garaging.zip = '62704';
  back.agentEdited = [];
  back.done = [];
  await panel.intake.save();
  expect(await keptWork(chrome, id)).toBe(undefined);
  // Past the day: nothing comes back, and the kept copy goes as the panel opens.
  await correct();
  const old = await keptWork(chrome, id);
  await chrome.api.storage.local.set({
    [`keptWork:${id}`]: { ...old, at: Date.now() - KEPT_WORK_MS - 1 },
  });
  ({ chrome, panel } = await restarted(chrome));
  await vi.waitFor(async () => expect(await keptWork(chrome, id)).toBe(undefined));
  await load(panel, new Uint8Array(SAMPLE_PDF));
  expect([panel.core.state.intake?.record.garaging.zip, panel.core.state.clientNote]).toEqual([
    '62704',
    null,
  ]);
  // The last client's go with another client's intake, and with Clear this client.
  await correct();
  expect(await keptWork(chrome, id)).toBeDefined();
  await load(
    panel,
    new Uint8Array(fs.readFileSync('test/fixtures/multi-vehicle-intake.pdf')),
    'other.pdf',
  );
  expect(panel.core.state.intake?.intakeId).not.toBe(id);
  expect(await keptWork(chrome, id)).toBe(undefined);
  await load(panel, new Uint8Array(SAMPLE_PDF));
  await correct();
  expect(await keptWork(chrome, id)).toBeDefined();
  await panel.pdfView.clearClient();
  expect(await keptWork(chrome, id)).toBe(undefined);
}, 30_000);

/**
 * This computer's storage refusing some calls, while `refuses` says so: removing kept work, noting
 * or reading a Clear that failed (keptWorkClear), reading kept work.
 * @param {FakeChrome} chrome
 * @param {{ remove?: boolean, note?: boolean, readNote?: boolean, readWork?: boolean }} refuses
 */
function refusing(chrome, refuses) {
  const local = chrome.api.storage.local;
  const { get, set, remove } = local;
  const keysOf = (/** @type {unknown} */ keys) =>
    typeof keys === 'string'
      ? [keys]
      : Array.isArray(keys)
        ? keys.map(String)
        : Object.keys(keys ?? {});
  const refuse = () => {
    throw new Error('storage');
  };
  local.get = async (keys) => {
    if (refuses.readNote && keysOf(keys).includes('keptWorkClear')) refuse();
    if (refuses.readWork && keysOf(keys).some((k) => k.startsWith('keptWork:'))) refuse();
    return get(keys);
  };
  local.set = async (items) => {
    if (refuses.note && 'keptWorkClear' in items) refuse();
    return set(items);
  };
  local.remove = async (keys) => {
    if (refuses.remove && keysOf(keys).some((k) => k.startsWith('keptWork:'))) refuse();
    return remove(keys);
  };
  return refuses;
}

/** The agent's zip correction, saved. @param {Awaited<ReturnType<typeof openWhole>>} panel @param {string} zip */
async function correctZip(panel, zip) {
  const intake = /** @type {NonNullable<typeof panel.core.state.intake>} */ (
    panel.core.state.intake
  );
  intake.record.garaging.zip = zip;
  intake.agentEdited = ['garaging.zip'];
  await panel.intake.save();
}
const zipOf = (/** @type {Awaited<ReturnType<typeof openWhole>>} */ panel) =>
  panel.core.state.intake?.record.garaging.zip;
const clearNote = async (/** @type {FakeChrome} */ chrome) =>
  (await chrome.api.storage.local.get('keptWorkClear')).keptWorkClear;

// #436 review: Clear this client said nothing when the kept corrections couldn't be deleted, and the
// same PDF loaded before their day ran out brought them back. A failed Clear is said, remembered (in
// memory, and in local storage where it can be), and tried again, for what was kept before it,
// before anything kept is read back; while it still fails, nothing comes back.
test('a Clear that could not delete the kept corrections says so, and is tried again before any come back', async () => {
  const sample = new Uint8Array(SAMPLE_PDF);
  const chrome = makeChrome();
  const panel = await openWhole(chrome);
  const { core } = panel;
  await load(panel, sample);
  const id = String(core.state.intake?.intakeId);
  await correctZip(panel, '33139');
  const storage = refusing(chrome, { remove: true });
  await panel.pdfView.clearClient();
  expect(core.state.loadError).toEqual({
    title: 'Not cleared from this computer',
    text: "Clear couldn't delete this client's corrections and checks kept on this computer. They aren't brought back, and are deleted as the panel opens or the next PDF loads.",
  });
  expect(document.getElementById('load-error')?.hidden).toBe(false);
  expect(await keptWork(chrome, id), 'still there').toBeDefined();
  const at = await clearNote(chrome);
  expect(Number.isFinite(at), 'the failed Clear is remembered').toBe(true);
  // Still failing: only what was kept since the Clear may come back, so the same PDF brings nothing.
  expect(await core.clearKeptWork()).toBe('retry');
  expect(await core.keptWorkCleared()).toEqual({ known: true, after: at });
  await load(panel, sample);
  expect([zipOf(panel), core.state.clientNote]).toEqual(['62704', null]);
  expect(await keptWork(chrome, id)).toBeDefined();
  storage.remove = false;
  expect(await core.keptWorkCleared()).toEqual({ known: true, after: -Infinity });
  expect([...chrome.api.storage.local.data.keys()].filter((k) => k.startsWith('keptWork'))).toEqual(
    [],
  );

  // Tried again as the next PDF loads, and as the panel opens.
  const failedClear = async () => {
    await load(panel, sample);
    await correctZip(panel, '33139');
    storage.remove = true;
    await panel.pdfView.clearClient();
    storage.remove = false;
    expect(await keptWork(chrome, id)).toBeDefined();
  };
  await failedClear();
  await load(panel, sample);
  expect([zipOf(panel), await keptWork(chrome, id), await clearNote(chrome)]).toEqual([
    '62704',
    undefined,
    undefined,
  ]);
  await failedClear();
  const opened = await restarted(chrome);
  await vi.waitFor(async () =>
    expect([await keptWork(opened.chrome, id), await clearNote(opened.chrome)]).toEqual([
      undefined,
      undefined,
    ]),
  );

  // #436 review: the failed Clear can't be noted either: it says the work may come back.
  await load(opened.panel, sample);
  await correctZip(opened.panel, '33139');
  refusing(opened.chrome, { remove: true, note: true });
  expect(await opened.panel.core.clearKeptWork()).toBe('unsure');
  await opened.panel.pdfView.clearClient();
  expect(opened.panel.core.state.loadError?.text).toBe(
    "Clear couldn't delete this client's corrections and checks kept on this computer. Loaded again within a day, this PDF may bring them back.",
  );
  // The note can't be read: not known, so nothing comes back, nor is the kept copy saved over.
  const unread = await restarted(opened.chrome, (next) => refusing(next, { readNote: true }));
  expect(await unread.panel.core.keptWorkCleared()).toEqual({ known: false });
  await load(unread.panel, sample);
  expect([zipOf(unread.panel), unread.panel.core.state.clientNote]).toEqual(['62704', null]);
  await correctZip(unread.panel, '90001');
  expect((await keptWork(unread.chrome, id))?.edits).toEqual([['garaging.zip', '33139']]);
}, 30_000);

// #436 review: after a failed Clear, the next client's corrections were made and kept; the same PDF
// loaded again while the Clear still failed brought nothing back, and the save after it deleted
// them. What was kept after the Clear comes back; where the kept copy can't be read, saves leave
// it alone.
test('corrections kept after a failed Clear come back, and an unreadable kept copy is never overwritten', async () => {
  const sample = new Uint8Array(SAMPLE_PDF);
  const first = makeChrome();
  const reader = await openWhole(first);
  await load(reader, sample);
  const id = String(reader.core.state.intake?.intakeId);
  const now = Date.now();
  const stored = makeChrome();
  await stored.api.storage.local.set({
    [`keptWork:${id}`]: { at: now - 10, edits: [['garaging.zip', '33139']], checks: [] },
    keptWorkClear: now - 1000,
  });
  const after = await restarted(stored, (next) => refusing(next, { remove: true }));
  await load(after.panel, sample);
  expect(zipOf(after.panel), 'kept after the Clear: back').toBe('33139');
  await stored.api.storage.local.set({ keptWorkClear: now });
  const before = await restarted(stored, (next) => refusing(next, { remove: true }));
  await load(before.panel, sample);
  expect(
    [zipOf(before.panel), before.panel.core.state.clientNote],
    'kept before it: not back',
  ).toEqual(['62704', null]);
  // Unreadable: nothing comes back, and a save leaves the kept copy as it is.
  await stored.api.storage.local.remove('keptWorkClear');
  /** @type {{ readWork?: boolean }} */
  let refuses = {};
  const held = await restarted(stored, (next) => {
    refuses = refusing(next, { readWork: true });
  });
  await load(held.panel, sample);
  expect([zipOf(held.panel), held.panel.core.state.clientNote]).toEqual(['62704', null]);
  refuses.readWork = false;
  await held.panel.intake.save();
  expect((await keptWork(held.chrome, id))?.edits).toEqual([['garaging.zip', '33139']]);
}, 30_000);

// #436 review: a correction can raise a check of its own (NTL set to Yes with cargo: agentEdit's
// ntlCargoEdited). The PDF read again after a restart has no such check, so its kept Looks right had
// nothing to land on, and the next save dropped it. The checks a correction raises are raised again
// before the kept checks are matched, as agentEdit does; Owner drives answered likewise, by its edit
// and by its check's Looks right.
test('a correction brought back after a restart raises its own checks again, and keeps their Looks right', async () => {
  const pdf = await pdfWith({ owner_drives: 'No' });
  const chrome = makeChrome();
  const panel = await openWhole(chrome);
  await load(panel, pdf);
  const loadedIn = (/** @type {typeof panel} */ p) =>
    /** @type {NonNullable<typeof p.core.state.intake>} */ (p.core.state.intake);
  const live = loadedIn(panel);
  const at = (/** @type {string} */ code) => live.warnings.findIndex((w) => w.code === code);
  expect(
    [live.record.coverage.cargo, at('drivers.owner-excluded') >= 0, at('coverage.ntl-cargo')],
    'cargo, and an owner who does not drive to look at',
  ).toEqual([true, true, -1]);
  // The agent set NTL to Yes (which raises the NTL-and-cargo check), then said Looks right on it and on the owner's.
  await panel.record.agentEdit('coverage.ntl', true, 'select');
  expect(at('coverage.ntl-cargo')).toBeGreaterThanOrEqual(0);
  await panel.record.toggleDone(at('coverage.ntl-cargo'), true);
  await panel.record.toggleDone(at('drivers.owner-excluded'), true);
  await panel.intake.save();
  const again = await restarted(chrome);
  await load(again.panel, pdf);
  const back = loadedIn(again.panel);
  const codes = (/** @type {typeof live} */ i) => ({
    raised: i.warnings.map((w) => w.code).sort(),
    done: i.done.map((n) => i.warnings[n].code).sort(),
  });
  expect(codes(back)).toEqual(codes(live));
  expect(codes(back).done).toEqual(['coverage.ntl-cargo', 'drivers.owner-excluded']);
  // What the replayed edits and the owner's Looks right do to the record: as they did live.
  expect([back.record.coverage, back.record.applicant, back.record.drivers]).toEqual([
    live.record.coverage,
    live.record.applicant,
    live.record.drivers,
  ]);
}, 30_000);

// Typing "No" / "None" / "N/A" into USDOT or MC empties the box and sets noDot/noMc + dot.none/mc.none
// (noNumberEdit). Kept work keeps the No as 'No' so a browser-restart restore reproduces the record
// state, the "No" intake note (whatever word was typed), and carrier answers — while a number or an
// emptied box keeps its own meaning.
test('USDOT or MC typed as No survives kept-work restore with its "No" note and carrier answers; a number or emptied box keeps its own meaning', async () => {
  const blank = await pdfWith({ dot_number: '', mc_number: '' });
  const saidNo = await pdfWith({ dot_number: 'No', mc_number: '' });
  const numbered = await pdfWith({ dot_number: '1234567', mc_number: '' });
  /** The agent's edit of a PDF's answer, kept, and the same PDF loaded after a restart. @param {Uint8Array} pdf @param {string} path @param {string | null} value */
  const roundTrip = async (pdf, path, value) => {
    const chrome = makeChrome();
    const panel = await openWhole(chrome);
    await load(panel, pdf);
    await panel.record.agentEdit(path, value, 'text');
    const kept = await keptWork(chrome, String(panel.core.state.intake?.intakeId));
    const again = await restarted(chrome);
    await load(again.panel, pdf);
    const intake = /** @type {NonNullable<typeof again.panel.core.state.intake>} */ (
      again.panel.core.state.intake
    );
    return {
      edits: kept?.edits,
      intake,
      note: again.panel.core.state.clientNote,
      said: (/** @type {string} */ code) => intake.warnings.find((w) => w.code === code)?.msg,
    };
  };
  /** @typedef {Awaited<ReturnType<typeof roundTrip>>['intake']['record']} IntakeRecord */
  const progressiveDot = (/** @type {IntakeRecord} */ r) =>
    buildPlan(r, progressive).find((x) => 'q' in x && x.q === '1ED')?.value;
  const geicoDot = (/** @type {IntakeRecord} */ r) =>
    buildPlan(r, geico).find((x) => x.name === 'Has a USDOT number')?.value;
  const amwinsMc = (/** @type {IntakeRecord} */ r) =>
    buildPlan(r, amwins).find((x) => 'selector' in x && x.selector === '#hasMcNumber')?.value;
  const NO_DOT = 'USDOT # "No": the client has no USDOT number.';

  // 1. Typed "No", "None", "N/A" into USDOT: restored as 'No' with the "No" note whatever word was typed.
  for (const typed of ['No', 'None', 'N/A']) {
    const { edits, intake, note, said } = await roundTrip(blank, 'applicant.dot', typed);
    expect(edits, typed).toEqual([['applicant.dot', 'No']]);
    expect(note, typed).toBe(
      "Same intake as earlier: you corrected 1 answer, and that's back (kept on this computer for a day).",
    );
    expect([intake.record.applicant.dot, intake.record.applicant.noDot], typed).toEqual([
      null,
      true,
    ]);
    expect(intake.agentEdited, typed).toEqual(['applicant.dot']);
    expect(said('dot.none'), typed).toBe(NO_DOT);
    expect(progressiveDot(intake.record), typed).toBe(
      'No - and the customer will not have a USDOT number',
    );
    expect(geicoDot(intake.record), typed).toBe('No');
  }

  // 2. Typed "None" into MC: restored as 'No' with the "No" note and AmWINS answer false.
  const mc = await roundTrip(blank, 'applicant.mc', 'None');
  expect(mc.edits).toEqual([['applicant.mc', 'No']]);
  expect([mc.intake.record.applicant.mc, mc.intake.record.applicant.noMc]).toEqual([null, true]);
  expect(mc.said('mc.none')).toBe('MC # "No": the client has no MC number.');
  expect(amwinsMc(mc.intake.record)).toBe(false);

  // 3. Counterexample: a real USDOT number restored (over a PDF that said "No").
  const number = await roundTrip(saidNo, 'applicant.dot', '7654321');
  expect([number.intake.record.applicant.dot, number.intake.record.applicant.noDot]).toEqual([
    '7654321',
    null,
  ]);
  expect(number.said('dot.none') ?? '').toMatch(/^No longer applies after your edit:/);
  expect(progressiveDot(number.intake.record)).toBe('Yes - the customer has a USDOT number');

  // 4. Counterexample: emptying the USDOT box when the PDF had a number leaves noDot null and adds no note.
  const cleared = await roundTrip(numbered, 'applicant.dot', null);
  expect(cleared.edits).toEqual([['applicant.dot', null]]);
  expect([cleared.intake.record.applicant.dot, cleared.intake.record.applicant.noDot]).toEqual([
    null,
    null,
  ]);
  expect(cleared.said('dot.none')).toBe(undefined);

  // 5. Counterexample: emptying a box whose PDF already said "No" keeps the earlier No,
  //    and legacy kept work (['applicant.dot', null]) written by the released build also restores cleanly.
  const empty = await roundTrip(saidNo, 'applicant.dot', null);
  expect([empty.intake.record.applicant.dot, empty.intake.record.applicant.noDot]).toEqual([
    null,
    true,
  ]);
  expect(empty.said('dot.none')).toBe(NO_DOT);

  const chrome = makeChrome();
  await chrome.api.storage.local.set({
    [`keptWork:${empty.intake.intakeId}`]: {
      at: Date.now(),
      edits: [['applicant.dot', null]],
      checks: [],
    },
  });
  const legacy = await openWhole(chrome);
  await load(legacy, saidNo);
  const restored = /** @type {typeof empty.intake} */ (legacy.core.state.intake);
  expect(restored.agentEdited, 'the kept copy was read').toEqual(['applicant.dot']);
  expect([restored.record.applicant.dot, restored.record.applicant.noDot]).toEqual([null, true]);
  expect(restored.warnings.find((w) => w.code === 'dot.none')?.msg).toBe(NO_DOT);
}, 60_000);
