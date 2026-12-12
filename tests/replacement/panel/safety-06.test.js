// Replaces test/sidepanel-safety.test.mjs lines 7482–8984: holds, the dock, Settings' usage acts, fills that fail, client details, the agent's kept work, logging, Luna's checks, stop steps and screens, through the real modules.
import { afterEach, expect, test, vi } from 'vitest';
import { amwins } from '../../../src/carriers/amwins.js';
import { geico } from '../../../src/carriers/geico.js';
import { progressivePa } from '../../../src/carriers/progressive-pa.js';
import { progressive } from '../../../src/carriers/progressive.js';
import { stopScreen } from '../../../src/carriers.js';
import { makeChrome } from './chrome-fake.js';
import { eventsOf, panelStylesheet, put } from './harness.js';
import {
  GEICO_QUOTE,
  assistOn,
  carrierOf,
  closePanels,
  fillReport,
  gate,
  kitPage,
  layoutPanel,
  message,
  mountReportBox,
  noDownloads,
  openPanel,
  panelOf,
  pdfFile,
  pdfWorker,
  plain,
  progressiveUrl,
  quotePanel,
  settle,
  snapshot,
  storedBefore,
  storedEvents,
  usageBoxes,
} from './safety-06-helpers.js';

afterEach(async () => {
  await closePanels();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// #414 review: AmWINS' next step opens at the same address (new_fields -> scheduleAutoFill ->
// autoFill, which fills a step without a report as a new page). Under a state or defaults hold a step
// with no report yet goes to fillPage, which keeps it for when the hold lifts; a follow-up on a step
// already filled waits for nothing.
test('a new step at the same address opened under a hold is kept for when the hold lifts', async () => {
  const url = 'https://amwins.test/quote';
  const carrier = carrierOf({ id: 'amwins', name: 'AmWINS', layoutSteps: amwins.layoutSteps });
  /** @param {{ hold?: 'state' | 'defaults' | null, report?: boolean, front?: number }} [options] */
  const run = async ({ hold = 'state', report = false, front = 7 } = {}) => {
    const t = await quotePanel({
      carrier,
      url,
      tabId: 7,
      step: 'Coverages',
      record: { garaging: { state: 'FL' } },
    });
    const { state, coordinator, fill, chrome } = t;
    const page = t.usage.pageOf(url);
    const defaults = await import('../../../sidepanel/panel/agent-defaults/store.js');
    if (hold === 'state') {
      state.quoteStates.set(7, {
        carrier: 'amwins',
        code: 'TX',
        session: 'quote-1',
        dismissed: null,
      });
      expect(coordinator.stateIssue()?.picked).toBe('Texas');
    }
    if (hold === 'defaults') {
      await chrome.api.storage.local.set({
        settings: { agent: 'JK' },
        agentDefaults: {
          v: 1,
          active: 'p1',
          activeFor: 'JK',
          profiles: { p1: { name: 'Jordan K.', values: { medPay: { value: 2000 } } } },
        },
      });
      await defaults.loadDefaults();
      expect(defaults.defaultsHold()).toBe(true);
    }
    state.autoPages = new Set([page]);
    if (report)
      put(state, {
        reports: new Map([[t.reportModel.reportKey(7, page, carrier), { tabId: 7, fields: 2 }]]),
      });
    coordinator.scheduleAutoFill(
      page,
      { tabId: front, intake: state.intake, revision: state.intakeRevision },
      true,
    );
    const waiting = !!state.autoTimer;
    await t.run();
    const before = t.fills.length;
    // The hold lifts as it does for the agent: "Texas is right", or the question answered.
    if (hold === 'state') coordinator.dismissState();
    if (hold === 'defaults') await defaults.answerDefaults('tni');
    fill.resumeHeldFill();
    await t.run();
    const { fillingKind } = state;
    await closePanels();
    return { waiting, before, after: t.fills.length, fillingKind };
  };
  const kept = { waiting: false, before: 0, after: 1, fillingKind: 'fill' };
  expect(await run()).toEqual(kept);
  expect(await run({ hold: 'defaults' })).toEqual(kept);
  // A follow-up on a step filled, or another tab's: nothing waits.
  expect(await run({ report: true })).toMatchObject({ waiting: false, before: 0, after: 0 });
  expect(await run({ front: 8 })).toMatchObject({ waiting: false, before: 0, after: 0 });
  // No hold: scheduled, and filled once its wait ends.
  expect(await run({ hold: null })).toMatchObject({ waiting: true, before: 1 });

  // Nor does that follow-up take the place of the new step that waits: the agent looks back at a step
  // filled, whose questions change, then goes on to the new one, which fills as the hold lifts.
  const t = await quotePanel({
    carrier,
    url,
    tabId: 7,
    step: 'Coverages',
    record: { garaging: { state: 'FL' } },
  });
  const page = t.usage.pageOf(url);
  t.state.quoteStates.set(7, {
    carrier: 'amwins',
    code: 'TX',
    session: 'quote-1',
    dismissed: null,
  });
  t.state.autoPages = new Set([page]);
  t.coordinator.scheduleAutoFill(page, undefined, true);
  t.state.tabSteps.set(7, 'Vehicles');
  t.state.reports.set(t.reportModel.reportKey(7, page, carrier), { tabId: 7, fields: 2 });
  t.coordinator.scheduleAutoFill(page, undefined, true);
  t.state.tabSteps.set(7, 'Coverages');
  t.coordinator.dismissState();
  t.fill.resumeHeldFill();
  await t.run();
  expect(t.fills.length).toBe(1);
});

test('the fill hint says Continue is clicked for the agent only while that setting is on and the carrier has an advance pattern', async () => {
  const gei = { id: 'geico', name: 'GEICO', advance: { text: 'Next' }, unitLists: {} };
  const prog = { id: 'progressive', name: 'Progressive', advance: { text: 'Continue' } };
  /** @param {Record<string, unknown>} carrier @param {{ page?: string, on?: boolean, background?: boolean }} [options] */
  const dock = async (carrier, { page = 'Quote', on = true, background = false } = {}) => {
    const { core, coordinator } = await panelOf();
    await mountReportBox();
    put(core.state, {
      intake: { record: {}, warnings: [], done: [], intakeId: 'a' },
      view: 'page',
      switches: { autoAdvance: on },
      tab: { id: 7, url: progressiveUrl(page), carrier, background },
    });
    core.state.quoteOwners.set(7, 'a');
    coordinator.renderDock();
    return core.state.dock ?? {};
  };
  expect((await dock(gei)).sub).toBe(
    'Adds missing vehicles, trailers and drivers, and clicks Next up to Quote & Coverages. Never submits or binds.',
  );
  expect((await dock(prog)).sub).toBe(
    'Clicks Continue once nothing is left for you. Never submits or binds.',
  );
  // A page the carrier's advance doesn't list (audit ENG-01): Continue is the agent's.
  const listed = { ...prog, advance: { text: 'Continue', pages: ['Quote'] } };
  expect((await dock(listed)).sub).toBe(
    'Clicks Continue once nothing is left for you. Never submits or binds.',
  );
  expect((await dock(listed, { page: 'PaymentDetails' })).sub).toBe(
    'Fills what it can. This page isn’t one the extension continues on: Continue is yours.',
  );
  const manual = 'Nothing is submitted. Review, then click Next yourself.';
  for (const carrier of [gei, prog]) expect((await dock(carrier, { on: false })).sub).toBe(manual);
  expect((await dock({ id: 'plain', name: 'Plain' })).sub).toBe(manual);
  expect((await dock(prog, { background: true })).sub).toBe(
    'Fills the quote tab in the background. Go back to it to review.',
  );
  const ready = await dock(prog);
  expect([ready.phase, ready.button, ready.label]).toEqual(['ready', 'fill', 'Fill this page']);

  // The hint follows Settings' switch at once, before it is saved; the change is logged after.
  const t = await quotePanel({ carrier: carrierOf(prog), url: progressiveUrl('Quote') });
  t.coordinator.renderDock();
  expect(t.state.dock?.sub).toBe(
    'Clicks Continue once nothing is left for you. Never submits or binds.',
  );
  /** @type {ReturnType<typeof gate<void>>} */
  const saving = gate();
  const { local } = t.chrome.api.storage;
  const set = local.set.bind(local);
  local.set = async (items) => {
    if ('settings' in items) await saving.promise;
    return set(items);
  };
  const switching = t.usagePanel.settingsActs().switch('autoAdvance', false);
  await settle();
  expect([
    t.state.switches?.autoAdvance,
    t.state.dock?.sub,
    (await t.usageLog.settings()).autoAdvance,
    t.logged,
  ]).toEqual([false, manual, undefined, []]);
  saving.open();
  await switching;
  await settle();
  expect((await t.usageLog.settings()).autoAdvance).toBe(false);
  expect(t.logged.map((e) => [e.type, e.reason, e.changed])).toEqual([
    ['agent_settings', 'changed', 'autoAdvance'],
  ]);
});

// Managed setup (audit 2026-11-07, UX-12 d): a server the organization's policy set is said so on the
// usage card whatever the last upload did, and not for the agent's own server.
test('the usage card says a server the organization set, after an upload as before one', async () => {
  /** @param {'idle' | 'ok' | 'error' | 'off'} up how the last upload went @param {boolean} managed the policy set the server */
  const card = async (up, managed) => {
    const { chrome, usagePanel, usageLog, core } = await panelOf();
    usageBoxes();
    const server = up === 'off' ? '' : 'https://usage.agency.test';
    if (managed) await chrome.api.storage.managed.set({ serverUrl: server });
    else await usageLog.saveSettings({ serverUrl: server });
    vi.stubGlobal('fetch', async () => new Response('{}', { status: up === 'error' ? 500 : 200 }));
    if (up !== 'idle') await usageLog.upload();
    expect(usageLog.lastUpload().state).toBe(up);
    await usagePanel.renderUsage();
    return String(core.state.usageCard?.upload);
  };
  for (const up of /** @type {const} */ (['idle', 'ok', 'error'])) {
    expect(await card(up, true)).toMatch(/Your organization set this server\.$/);
    expect(await card(up, false)).not.toMatch(/organization/);
  }
  expect(await card('off', true)).toBe('No server set. Use Export log to hand it in.');
});

test("Settings' usage boxes and buttons: a server that isn't a URL is refused, the initials are kept short, Clear log asks first", async () => {
  const { chrome, usagePanel, usageLog, core } = await panelOf();
  usageBoxes();
  const restore = noDownloads();
  /** @type {string[]} */
  const asked = [];
  /** @type {(string | undefined)[]} */
  const tokens = [];
  vi.stubGlobal(
    'fetch',
    async (
      /** @type {URL | string} */ url,
      /** @type {{ headers?: Record<string, string> }} */ init = {},
    ) => {
      asked.push(String(url));
      tokens.push(init.headers?.authorization);
      return new Response('{}', { status: 503 });
    },
  );
  const acts = usagePanel.settingsActs();
  await acts.serverUrl(' ftp://x ');
  expect([await usageLog.settings(), core.state.usageNote, asked]).toEqual([
    {},
    'Server must look like http://host:port',
    [],
  ]);
  // Saved, uploaded, and whose key Luna uses said again.
  await acts.serverUrl(' https://usage.example ');
  expect((await usageLog.settings()).serverUrl).toBe('https://usage.example');
  await vi.waitFor(() => expect(asked).toEqual(['https://usage.example/v1/health']));
  await vi.waitFor(() =>
    expect(core.state.ai?.keyStatus).toBe('Not needed: the usage server provides it'),
  );
  // The token: saved, uploaded with, and whose key Luna uses said again.
  put(core.state, { ai: null });
  await acts.serverToken(' tok ');
  expect((await usageLog.settings()).serverToken).toBe('tok');
  await vi.waitFor(() =>
    expect([asked.length, asked[1], tokens]).toEqual([
      2,
      'https://usage.example/v1/health',
      [undefined, 'Bearer tok'],
    ]),
  );
  await vi.waitFor(() =>
    expect(core.state.ai?.keyStatus).toBe('Not needed: the usage server provides it'),
  );
  // Blank: no server (nothing uploaded, and Luna has no server to lend a key).
  await acts.serverUrl('');
  expect((await usageLog.settings()).serverUrl).toBe('');
  await vi.waitFor(() => expect(core.state.ai?.keyStatus).toBe('Not added yet'));
  await usageLog.upload();
  expect([usageLog.lastUpload().state, asked.length]).toEqual(['off', 2]);
  put(core.state, { usageCard: null });
  await acts.agent(' jkabcdefg ');
  expect((await usageLog.settings()).agent).toBe('JKABCD');
  await vi.waitFor(() =>
    expect(/** @type {HTMLInputElement} */ (document.getElementById('agent')).value).toBe('JKABCD'),
  );
  expect(core.state.usageCard).not.toBe(null);

  // Clear log asks in the panel (state.usageAsk), never with a browser dialog (audit 2026-11-07, UX-17).
  vi.stubGlobal('confirm', () => {
    throw new Error('no browser dialog');
  });
  const seq = async () =>
    /** @type {number} */ ((await chrome.api.storage.local.get('usageSeq')).usageSeq);
  for (let i = 0; i < 3; i++) await usageLog.log({ type: 'test_event' });
  await acts.clearLog();
  expect({ ...core.state.usageAsk }).toEqual({
    n: 3,
    seq: await seq(),
    text: "3 events aren't uploaded or exported. Delete them anyway?",
    yes: 'Delete them',
  });
  expect(await usageLog.count()).toBe(3);
  acts.clearLogNo();
  expect(core.state.usageAsk).toBe(null);
  // A yes with nothing asked deletes nothing.
  await acts.clearLogYes();
  expect(await usageLog.count()).toBe(3);
  await acts.clearLog();
  await acts.clearLogYes();
  expect([await usageLog.count(), core.state.usageNote, core.state.usageAsk]).toEqual([
    0,
    'Usage log cleared.',
    null,
  ]);
  await vi.waitFor(() =>
    expect(core.state.usageCard?.count).toBe('Nothing waiting on this computer.'),
  );
  // Exported: the question names the exported events.
  for (let i = 0; i < 3; i++) await usageLog.log({ type: 'test_event' });
  await acts.exportLog();
  expect(core.state.usageNote).toBe('Exported 3 events to your Downloads.');
  await acts.clearLog();
  expect({ ...core.state.usageAsk }).toEqual({
    n: 3,
    seq: await seq(),
    text: 'Delete the 3 exported events from this computer?',
    yes: 'Delete',
  });
  // Events logged after the question: the yes asks again with the new count, and deletes nothing yet.
  for (let i = 0; i < 2; i++) await usageLog.log({ type: 'test_event' });
  await acts.clearLogYes();
  expect([{ ...core.state.usageAsk }, await usageLog.count()]).toEqual([
    {
      n: 5,
      seq: await seq(),
      text: "5 events aren't uploaded or exported. Delete them anyway?",
      yes: 'Delete them',
    },
    5,
  ]);
  // An event logged into a full queue keeps the count, but not the last event's number: asked again too.
  const before = await seq();
  await chrome.api.storage.local.set({ usageSeq: before + 1 });
  await acts.clearLogYes();
  expect([core.state.usageAsk?.seq, await usageLog.count()]).toEqual([before + 1, 5]);
  await acts.clearLogYes();
  expect([core.state.usageAsk, await usageLog.count()]).toEqual([null, 0]);
  restore();
});

// Audit 2026-11-07, UX-17: a browser dialog would hold the panel, and a fill's Stop, while it is open.
test('the panel opens no browser dialog: its questions are asked in the panel', async () => {
  /** @type {string[]} */
  const dialogs = [];
  for (const name of ['confirm', 'alert', 'prompt'])
    vi.stubGlobal(name, () => {
      dialogs.push(name);
      return null;
    });
  const chrome = makeChrome();
  const restore = noDownloads();
  // A quote page in front, whose kit answers a fill with nothing to fill.
  chrome.openTab({ id: 4, url: progressiveUrl('Quote'), active: true });
  kitPage(chrome, {
    fill: () => fillReport(),
    list: () => null,
    present: () => [],
    busy: () => false,
    stop: () => true,
    timeline: () => null,
    capture: () => null,
    clear: () => null,
  });
  const t = await openPanel({ chrome });
  const { state } = t.core;
  const click = async (/** @type {string} */ id) => {
    document.getElementById(id)?.click();
    await settle();
  };
  await t.intake.loadFile(pdfFile('sample-intake.pdf'));
  // The agent's work, which the file tools ask about before it goes.
  await t.record.agentEdit('applicant.name', 'Another Name', 'text');
  await settle();
  /** @type {unknown[]} */
  const asked = [];
  for (const id of ['replace', 'new-quote', 'clear-client']) {
    await click(id);
    asked.push([state.fileConfirm, !!state.fileQuestion?.text]);
    await click('file-confirm-no');
    expect(state.fileConfirm).toBe(null);
  }
  expect(asked).toEqual([
    ['replace', true],
    ['new-quote', true],
    ['clear', true],
  ]);
  t.record.openSettings();
  await settle();
  await t.usagePanel.settingsActs().clearLog();
  await settle();
  expect(state.usageAsk?.text).toMatch(/Delete/);
  // Every button the panel shows, on each of its screens, pressed once.
  /** @type {Set<Element>} */
  const pressed = new Set();
  // Not those that draw the PDF: jsdom has no canvas to draw it on.
  const drawsPdf = (/** @type {Element} */ b) =>
    /\b(pdf|see intake)\b/i.test(`${b.id} ${b.textContent} ${b.getAttribute('title')}`);
  const pressAll = async () => {
    for (const button of document.querySelectorAll('button')) {
      if (
        drawsPdf(button) ||
        pressed.has(button) ||
        !button.isConnected ||
        button.disabled ||
        button.closest('[hidden]')
      )
        continue;
      pressed.add(button);
      button.click();
      await settle(2);
    }
  };
  await pressAll();
  t.record.closeSettings();
  for (const view of ['check', 'page']) {
    t.record.setView(view);
    await settle();
    await pressAll();
  }
  await vi.advanceTimersByTimeAsync(2000);
  await settle();
  expect(pressed.size).toBeGreaterThan(20);
  expect(dialogs).toEqual([]);
  restore();
});

test("Looks right sends the top frame's receipt with a fill, only for the page in front", async () => {
  /** @type {Record<number, string | null>} */
  let receipts = { 3: 'r1-frame', 0: 'r1-top' };
  const t = await quotePanel({
    carrier: progressive,
    url: progressiveUrl('Quote'),
    tabId: 7,
    frames: [3, 0],
    kit: (frameId) => ({ receipt: () => receipts[frameId] }),
  });
  const read = () => t.touched.filter((name) => name === 'receipt').length;
  const button = document.createElement('button');
  button.disabled = true;
  await t.fill.lookRight(7, 'Quote', progressive, button);
  expect([read(), t.fills.length]).toEqual([2, 2]);
  // One fill, in each of the page's two frames, with the top frame's receipt.
  expect(t.fills.map((f) => f.options.confirmed)).toEqual(['r1-top', 'r1-top']);
  expect(new Set(t.fills.map((f) => f.options.run)).size).toBe(1);
  await t.run();
  // The page couldn't be read: the button is back and nothing is filled.
  t.fills.length = 0;
  receipts = { 3: 'r1-frame', 0: null };
  button.disabled = true;
  await t.fill.lookRight(7, 'Quote', progressive, button);
  expect([read(), t.fills.length, button.disabled]).toEqual([4, 0, false]);
  await t.run();
  expect(document.getElementById('announce')?.textContent).toBe(
    'Couldn’t read the page. Try Looks right again.',
  );
  // Another page in front, or a fill running: nothing read or filled.
  receipts = { 3: 'r1-frame', 0: 'r1-top' };
  await t.fill.lookRight(7, 'Drivers', progressive, button);
  t.state.filling = true;
  await t.fill.lookRight(7, 'Quote', progressive, button);
  t.state.filling = false;
  expect([read(), t.fills.length]).toEqual([4, 0]);
});

test('failed manual and automatic fills retain bounded run metadata without a result event or client text', async () => {
  const boom = () => new Error('Acme Freight could not be filled');
  for (const auto of [false, true]) {
    for (const operation of /** @type {const} */ (['runKit', 'retireAiOrigins', 'recorder'])) {
      const t = await quotePanel({
        carrier: progressive,
        url: progressiveUrl('Quote'),
        record: { applicant: { name: 'Acme Freight' } },
        switches: { autoPages: false, overwrite: false },
        kit:
          operation === 'runKit'
            ? {
                fill: () => {
                  throw boom();
                },
              }
            : {},
      });
      const { state, chrome, core } = t;
      // What the panel does before and as it fills fails: the page's fill, letting go of an AI pick of
      // the quote this tab showed before (its ledger can't be saved), or pausing the recorder.
      if (operation === 'retireAiOrigins') {
        state.aiCache.set(
          core.aiCacheSignature({
            tabId: 4,
            page: 'Quote',
            model: 'm',
            contextHash: 'c',
            itemHash: 'i',
            quoteHash: 'another quote',
          }),
          { key: 'k', label: 'K', choice: 'No', done: 'auto', quoteHash: 'another quote' },
        );
        const { local } = chrome.api.storage;
        const set = local.set.bind(local);
        local.set = async (items) => {
          if ('aiPendingDecisions' in items) throw boom();
          return set(items);
        };
      }
      if (operation === 'recorder') {
        chrome.api.tabs.sendMessage = (_, message) => {
          if (/** @type {{ cmd?: string }} */ (message).cmd === 'pause') throw boom();
          return Promise.resolve();
        };
      }
      const page = 'Quote';
      if (auto) {
        state.autoPages.add(page);
        state.reports.set(t.reportModel.reportKey(4, page, progressive), { tabId: 4, fields: 1 });
        t.coordinator.scheduleAutoFill(page);
      } else t.fill.fillPage();
      await t.run();
      expect(state.filling).toBe(false);
      // One diagnostic event for the fill that failed, and no result's.
      const fills = t.logged.filter((e) => /^fill/.test(String(e.type)));
      expect(
        fills.map((e) => e.type),
        `${auto}/${operation}`,
      ).toEqual(['fill_error']);
      const [error] = fills;
      expect([error.settings, error.auto, error.error]).toEqual([
        { autoAdvance: true, autoFollowUps: true, autoPages: false, overwrite: false },
        auto,
        '[client] could not be filled',
      ]);
      expect(error.run).toMatch(/^[0-9a-f-]{36}$/);
      expect([error.session, error.intakeId]).toEqual(['quote-1', 'intake-a']);
      // An unbuilt copy's rules have no fingerprint: none is made up.
      expect(error.rules).toBe(undefined);
      expect(JSON.stringify(t.logged)).not.toMatch(/Acme/);
      await closePanels();
    }
  }
});

/** A row of client details as a test reads it (record.js fieldRow). @typedef {{ path: string, label: string, value: string, empty: boolean, edited: boolean, original?: string, edit: (value: string) => Promise<void>, restore?: () => Promise<void> }} DetailsRow */
/** The fields client details lists now. @param {{ details?: unknown }} state @returns {DetailsRow[]} */
const detailRows = (state) =>
  /** @type {{ sections: { rows: DetailsRow[] }[] }} */ (state.details).sections
    .flatMap((s) => s.rows)
    .filter((r) => r.path);
/** One of them. @param {{ details?: unknown }} state @param {string} path */
const detailRow = (state, path) =>
  /** @type {DetailsRow} */ (detailRows(state).find((r) => r.path === path));

// Audit 2026-10-08: a panel edit set one field and only bumped the capture revision, so the
// radius typed as "Unlimited" kept its old 100 miles. The derived value follows the edit, its
// row on screen shows it, and both happen before the capture revision moves on.
test('editing a source field in the panel recomputes what derives from it and refreshes that row', async () => {
  const t = await quotePanel({
    carrier: progressive,
    url: progressiveUrl('Quote'),
    record: { operations: { radius: '100', radiusMiles: 100 } },
  });
  const { state, chrome } = t;
  const { record } = t.intake;
  // What an edit does, in the order it does it: the capture revision moves, the edit is logged, the
  // intake is saved (the miles as each finds them).
  /** @type {unknown[][]} */
  const order = [];
  const { panelStore } = await import('../../../sidepanel/panel/state-store.js');
  panelStore.subscribe((next, prev) => {
    if (next.intakeRevision !== prev.intakeRevision)
      order.push(['revision', next.intake.record.operations.radiusMiles]);
  });
  t.usageLog.onLogged((events) => {
    for (const e of events) {
      const { type, path } = /** @type {Record<string, unknown>} */ (e);
      order.push(['log', type, path]);
    }
  });
  chrome.api.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && 'intake' in /** @type {object} */ (changes)) order.push(['save']);
  });
  t.record.renderSections();
  /** @param {string} path */
  const row = (path) => detailRow(state, path);
  await row('operations.radius').edit('Unlimited');
  expect([record.operations.radius, record.operations.radiusMiles]).toEqual(['Unlimited', null]);
  // The miles row on screen shows it, and stays shown though it emptied.
  expect([row('operations.radiusMiles').value, row('operations.radiusMiles').empty]).toEqual([
    '',
    false,
  ]);
  expect(order).toEqual([
    ['revision', null],
    ['log', 'intake_edit', 'operations.radius'],
    ['save'],
  ]);
  // The agent's own miles are theirs: nothing else is recomputed from them.
  order.length = 0;
  await row('operations.radiusMiles').edit('77');
  expect([record.operations.radiusMiles, record.operations.radius]).toEqual([77, 'Unlimited']);
  expect(order).toEqual([
    ['revision', 77],
    ['log', 'intake_edit', 'operations.radiusMiles'],
    ['save'],
  ]);
  // Codex review on a7ee49e: the agent's miles stay theirs when the radius text is edited later.
  order.length = 0;
  t.record.renderSections();
  await row('operations.radius').edit('100-500 miles');
  expect([
    record.operations.radius,
    record.operations.radiusMiles,
    row('operations.radiusMiles').value,
  ]).toEqual(['100-500 miles', 77, '77']);
  expect(order).toEqual([['revision', 77], ['log', 'intake_edit', 'operations.radius'], ['save']]);
  // Same for years in business corrected directly, then a year established edit.
  await row('applicant.yearsInBusiness').edit('12');
  await row('applicant.yearEstablished').edit('2020');
  expect([record.applicant.yearEstablished, record.applicant.yearsInBusiness]).toEqual([2020, 12]);

  // Codex review on f49a270: the panel opens again on the saved intake; the edits were saved with it,
  // so a later source edit still leaves the agent's miles alone.
  const again = await quotePanel({ carrier: progressive, url: progressiveUrl('Quote'), chrome });
  const stored = async () => /** @type {typeof t.intake} */ (await again.core.store.get('intake'));
  put(again.state, { intake: await stored() });
  again.record.renderSections();
  await detailRow(again.state, 'operations.radius').edit('300 miles');
  expect([
    again.state.intake.record.operations.radius,
    again.state.intake.record.operations.radiusMiles,
  ]).toEqual(['300 miles', 77]);
  expect((await stored()).record.operations.radiusMiles).toBe(77);

  // A new intake starts clean, its record as read kept: its derived values follow their source again.
  await pdfWorker();
  await again.loading.loadFile(pdfFile('sample-intake.pdf'));
  const loaded = again.state.intake;
  expect([loaded.agentEdited, loaded.done, loaded.fileName]).toEqual([[], [], 'sample-intake.pdf']);
  expect(loaded.intakeRecord).toEqual(loaded.record);
  expect(loaded.intakeRecord).not.toBe(loaded.record);
  again.record.renderSections();
  await detailRow(again.state, 'operations.radius').edit('250');
  expect([
    loaded.record.operations.radiusMiles,
    detailRow(again.state, 'operations.radiusMiles').value,
  ]).toEqual([250, '250']);
  expect(loaded.intakeRecord.operations.radius).not.toBe('250');
});

// Audit 2026-11-07, UX-07: an edited row says so, with the intake's value and Restore; a box finds
// fields, and Your corrections lists only the agent's.
test("client details mark the agent's corrections, show the intake's value with Restore, and find fields", async () => {
  const read = {
    operations: { radius: '100', radiusMiles: 100 },
    applicant: { name: 'Acme Freight', yearEstablished: 2010, yearsInBusiness: 15 },
  };
  const t = await quotePanel({
    carrier: progressive,
    url: progressiveUrl('Quote'),
    record: structuredClone(read),
  });
  const { state } = t;
  const { record } = t.intake;
  const intakeRecord = { ...structuredClone(record) };
  put(t.intake, { intakeRecord });
  state.detailsClosed = new Set(['operations']);
  const edits = () =>
    t.logged.filter((e) => e.type === 'intake_edit').map((e) => [e.path, e.change]);
  /** @param {string} path */
  const row = (path) => detailRow(state, path);
  /** The one way back to the intake's value: the row's Restore. @param {string} path */
  const restore = (path) => {
    t.record.renderSections();
    return row(path).restore?.();
  };
  t.record.renderSections();
  // Nothing corrected: no mark, no Your corrections.
  expect([
    row('operations.radius').edited,
    row('operations.radius').original,
    state.details?.edited,
  ]).toEqual([false, undefined, null]);

  await row('operations.radius').edit('Unlimited');
  t.record.renderSections();
  expect([
    row('operations.radius').edited,
    row('operations.radius').original,
    record.operations.radiusMiles,
  ]).toEqual([true, '100', null]);
  // A derived value that followed is not the agent's.
  expect(row('operations.radiusMiles').edited).toBe(false);
  // CodeRabbit on #480: the miles recomputed from the correction count as the agent's for the log
  // (agentDerived), until the correction is restored.
  expect(state.intake.agentDerived).toEqual(['operations.radiusMiles']);
  expect(state.details?.edited).toBe('Your corrections (1)');
  // Restore: the intake's value back, no longer the agent's, the miles following it again.
  await restore('operations.radius');
  expect([
    record.operations.radius,
    record.operations.radiusMiles,
    state.intake.agentEdited,
    state.intake.agentDerived,
  ]).toEqual(['100', 100, [], []]);
  expect([row('operations.radius').edited, row('operations.radius').original]).toEqual([
    false,
    undefined,
  ]);
  expect(edits()).toEqual([
    ['operations.radius', 'changed'],
    ['operations.radius', 'restored'],
  ]);
  expect(JSON.stringify(t.logged)).not.toMatch(/Unlimited/);
  // CodeRabbit on #480: years in business worked out again from the PDF's own year established, after
  // a claims box edit, is still the parser's: only a value the correction changed counts.
  const years = new Date().getFullYear() - 2010;
  intakeRecord.applicant.yearsInBusiness = years;
  record.applicant.yearsInBusiness = years;
  await t.record.agentEdit('claims.text', 'No losses', 'textarea');
  expect(record.applicant.yearsInBusiness).toBe(years);
  expect(state.intake.agentDerived).not.toContain('applicant.yearsInBusiness');
  await restore('claims.text');
  // A field the intake left blank, corrected: its original is said as blank.
  await row('applicant.name').edit('');
  t.record.renderSections();
  expect(row('applicant.name').original).toBe('Acme Freight');
  state.intake.agentEdited = ['applicant.fein'];
  record.applicant.fein = '12-3456789';
  t.record.renderSections();
  expect(row('applicant.fein').original).toBe('blank on the form');
  // An intake saved by an older build (no record as read): marked, but nothing to restore to.
  put(t.intake, { intakeRecord: undefined });
  t.record.renderSections();
  expect([row('applicant.fein').edited, row('applicant.fein').restore]).toEqual([true, undefined]);
  put(t.intake, { intakeRecord });

  // Find: by label, empty fields too, folded sections opened; nothing else listed.
  const details = () => /** @type {NonNullable<typeof state.details>} */ (state.details);
  details().search('radius');
  expect(detailRows(state).map((r) => [r.path, r.empty])).toEqual([
    ['operations.radius', false],
    ['operations.radiusMiles', false],
  ]);
  // A folded section with a match is open, and there's no empty-fields button while finding.
  expect([details().sections[0].open, details().toggle]).toEqual([true, null]);
  // Folding while finding leaves the drawer's folds as they were.
  details().fold('operations', false);
  expect([...state.detailsClosed]).toEqual(['operations']);
  details().search('no such field');
  expect([detailRows(state).length, details().nothing]).toEqual([0, 'No field matches.']);
  details().search('');
  // Your corrections: only the agent's.
  details().editedToggle();
  expect(detailRows(state).map((r) => r.path)).toEqual(['applicant.fein']);
  expect(details().editedOnly).toBe(true);
  details().editedToggle();
  expect(detailRows(state).length).toBeGreaterThan(3);

  // CodeRabbit on #474: restoring the USDOT box put back the empty box but not the intake's "no
  // number". The intake said No (noDot, its note); the agent typed a number (both cleared); Restore
  // brings both back. And an intake with a blank box, after the agent's typed No: Restore takes the
  // No and its note away again, the checks after it keeping their Looks right.
  const note = (/** @type {string} */ code, /** @type {string} */ path) => ({
    code,
    path,
    level: 'info',
    msg: 'x',
  });
  const withDot = (
    /** @type {Record<string, unknown>} */ applicant,
    /** @type {typeof t.intake.warnings} */ warnings,
    /** @type {number[]} */ done,
  ) => {
    const one = structuredClone({
      ...t.intake,
      record: { ...t.intake.record, applicant },
      intakeRecord: { ...intakeRecord, applicant: { ...applicant } },
      warnings,
      done,
      agentEdited: [],
      agentDerived: [],
      agentDerivedBy: {},
    });
    put(state, { intake: one });
    t.record.renderSections();
    return one;
  };
  const said = withDot({ dot: null, noDot: true }, [note('dot.none', 'applicant.dot')], []);
  await row('applicant.dot').edit('1234567');
  expect(said.record.applicant).toMatchObject({ dot: '1234567', noDot: null });
  // Its note gone with the number (one the edit kept in place, as no longer applying, stays the one note).
  said.warnings = [];
  await restore('applicant.dot');
  expect([
    said.record.applicant.dot,
    said.record.applicant.noDot,
    said.warnings.map((w) => w.code),
    said.agentEdited,
  ]).toEqual([null, true, ['dot.none'], []]);
  const blank = withDot(
    { dot: null, noDot: null },
    [note('dot.none', 'applicant.dot'), note('mc.none', 'applicant.mc')],
    [1],
  );
  put(blank.record.applicant, { noDot: true });
  blank.agentEdited = ['applicant.dot'];
  await restore('applicant.dot');
  expect([blank.record.applicant.noDot, blank.warnings.map((w) => w.code), blank.done]).toEqual([
    null,
    ['mc.none'],
    [0],
  ]);
  // The intake keeps its record as read from the PDF, before any correction.
  await pdfWorker();
  await t.loading.loadFile(pdfFile('sample-intake.pdf'));
  const name = state.intake.record.applicant.name;
  expect(name).toBeTruthy();
  t.record.renderSections();
  await row('applicant.name').edit('Another Name');
  t.record.renderSections();
  expect([
    state.intake.record.applicant.name,
    state.intake.intakeRecord.applicant.name,
    row('applicant.name').original,
  ]).toEqual(['Another Name', name, name]);
});

for (const switchTo of /** @type {const} */ (['tab', 'intake', 'entity', 'clear']))
  for (const transport of /** @type {const} */ (['complete', 'failure'])) {
    test(`guarded edits keep origin scope after ${switchTo} switch (${transport})`, async () => {
      const PAGE = 'AddVehicle|v0';
      const entered = gate();
      /** @type {ReturnType<typeof gate<unknown>>} */
      const answer = gate();
      let edited = false;
      const protectedItem = {
        key: 'agent-correction',
        label: 'PRIVATE_CARRIER_VALUE',
        ok: false,
        protected: true,
      };
      const chrome = makeChrome();
      storedBefore(chrome, {});
      const t = await quotePanel({
        carrier: progressive,
        url: progressiveUrl('AddVehicle'),
        tabId: 1,
        chrome,
        intakeId: 'none-yet',
        switches: { autoPages: false, autoFollowUps: false, autoAdvance: false },
        kit: {
          markKey: () => null,
          aiBanner: () => null,
          decisionSnapshot: () => snapshot('AddVehicle', ['planned-choice']),
          answerEdits: () => (edited ? [protectedItem] : []),
          answer: () => {
            entered.open(undefined);
            return answer.promise;
          },
        },
      });
      const { state, core, usageLog } = t;
      await pdfWorker();
      // The client whose quote it is, read from its PDF (two vehicles).
      await t.loading.loadFile(pdfFile('multi-vehicle-intake.pdf'));
      await settle();
      const scope = String(usageLog.currentSession()?.intakeId);
      const client = String(state.intake.record.applicant.name);
      expect(state.intake.record.vehicles.length).toBeGreaterThan(1);
      await chrome.api.storage.local.set({
        agentEditedKeys: [
          { scope, tabId: 1, page: PAGE, keys: ['existing-key'] },
          { scope, tabId: 1, page: 'OtherPage', keys: ['other-page-key'] },
          { scope: 'other-fingerprint', tabId: 2, page: PAGE, keys: ['other-client-key'] },
        ],
      });
      await core.restoreAgentKeys(1);
      const originKeys = state.agentKeys;
      const records = () =>
        /** @type {{ scope: string, tabId: number, page: string, keys: string[] }[]} */ (
          chrome.api.storage.local.data.get('agentEditedKeys')
        );
      const { assist } = await assistOn(t, ['planned-choice']);
      const applying = assist();
      await entered.promise;

      if (switchTo === 'tab') {
        // Progressive's quote moves on to a tab this one opened.
        chrome.tabs.forEach((tab) => {
          tab.active = false;
        });
        chrome.openTab({ id: 2, url: progressiveUrl('AddVehicle'), active: true, openerTabId: 1 });
        await t.tab.refreshTab();
        expect(state.tab?.id).toBe(2);
        // The original tab was snapshotted before the edit arrived.
        expect(state.tabSessions.get(1)?.agentKeys).toBe(originKeys);
      } else if (switchTo === 'intake') {
        // The answer going in is waited for, then let go of (stopFillFirst).
        const loading = t.loading.loadFile(pdfFile('sample-intake.pdf'));
        for (let i = 0; i < 50; i++) {
          await settle(2);
          await vi.advanceTimersByTimeAsync(100);
        }
        await loading;
        expect(usageLog.currentSession()?.intakeId).not.toBe(scope);
      } else if (switchTo === 'entity') state.active = { ...state.active, vehicles: 1 };
      else {
        state.intake = null;
        usageLog.restoreSession(null);
        await core.clearAgentKeys(scope);
      }
      // Another panel kept one more of the agent's there meanwhile: merged with, not written over.
      if (switchTo !== 'clear')
        await chrome.api.storage.local.set({
          agentEditedKeys: records().map((r) =>
            r.scope === scope && r.page === PAGE
              ? { ...r, keys: [...r.keys, 'kept-elsewhere'] }
              : r,
          ),
        });
      edited = true;
      const switched = t.askedIn.length;
      if (transport === 'failure') answer.fail(new Error('Answer transport unavailable'));
      else
        answer.open([
          { key: 'planned-choice', label: 'Question planned-choice', ok: true, shown: 'No' },
          protectedItem,
        ]);
      await applying;
      await settle();
      // The apply went on observing the tab it began on, whichever is in front now.
      const guarded = t.askedIn
        .slice(switched)
        .filter((x) => ['answerEdits', 'answer', 'decisionSnapshot'].includes(x.name));
      expect(guarded.map((x) => x.name)).toContain('answerEdits');
      expect([...new Set(guarded.map((x) => x.tabId))]).toEqual([1]);

      if (switchTo === 'clear') {
        // Clear deletes only the origin and prevents its late apply from recreating records.
        expect(records()).toEqual([
          { scope: 'other-fingerprint', tabId: 2, page: PAGE, keys: ['other-client-key'] },
        ]);
        expect(originKeys.get(PAGE)?.has('agent-correction')).toBe(false);
        return;
      }
      // The trusted key is durable in its originating intake, tab and entity, merged with what was there.
      const saved = records().find((x) => x.scope === scope && x.tabId === 1 && x.page === PAGE);
      expect(saved?.keys).toEqual(
        expect.arrayContaining(['agent-correction', 'existing-key', 'kept-elsewhere']),
      );
      expect(Object.keys(saved ?? {}).sort()).toEqual(['keys', 'page', 'scope', 'tabId']);
      expect(records().find((x) => x.page === 'OtherPage')?.keys).toEqual(['other-page-key']);
      expect(records().find((x) => x.scope === 'other-fingerprint')?.keys).toEqual([
        'other-client-key',
      ]);
      // Durable records contain keys, never labels, values or client text.
      expect(JSON.stringify(records())).not.toMatch(/PRIVATE/);
      expect(JSON.stringify(records())).not.toContain(client);
      if (switchTo === 'tab') {
        // The newly followed tab is untouched, and returning to the origin restores its late edit.
        expect(state.agentKeys.get(PAGE)?.has('agent-correction') ?? false).toBe(false);
        chrome.tabs.forEach((tab) => {
          tab.active = tab.id === 1;
        });
        await t.tab.refreshTab();
        expect(state.tab?.id).toBe(1);
        expect(state.agentKeys.get(PAGE)?.has('agent-correction')).toBe(true);
      } else if (switchTo === 'entity') {
        // The next vehicle never inherits the correction.
        expect(state.agentKeys.has('AddVehicle|v1')).toBe(false);
      } else {
        expect(state.agentKeys.size).toBe(0);
        await t.loading.loadFile(pdfFile('multi-vehicle-intake.pdf'));
        await settle();
        expect(usageLog.currentSession()?.intakeId).toBe(scope);
      }
      // A panel reload can recover the protection using only its original opaque scope.
      const again = await quotePanel({
        carrier: progressive,
        url: progressiveUrl('AddVehicle'),
        tabId: 1,
        chrome,
        intakeId: scope,
      });
      await again.core.restoreAgentKeys(1);
      expect([...(again.state.agentKeys.get(PAGE) ?? [])].sort()).toEqual([
        'agent-correction',
        'existing-key',
        'kept-elsewhere',
      ]);
    });
  }

test('Clear also cancels an origin edit write already waiting on local storage', async () => {
  const chrome = makeChrome();
  storedBefore(chrome, {
    agentEditedKeys: [{ scope: 'origin', tabId: 1, page: 'Quote', keys: ['earlier'] }],
  });
  const { core, usageLog } = await panelOf({ chrome });
  usageLog.restoreSession({ id: 's', intakeId: 'origin' });
  put(core.state, { tab: { id: 1, url: progressiveUrl('Quote') } });
  const entered = gate();
  /** @type {ReturnType<typeof gate<void>>} */
  const reading = gate();
  const { local } = chrome.api.storage;
  const get = local.get.bind(local);
  let first = true;
  local.get = async (keys) => {
    if (keys === 'agentEditedKeys' && first) {
      first = false;
      entered.open(undefined);
      const read = await get(keys);
      await reading.promise;
      return read;
    }
    return get(keys);
  };
  const writing = core.persistGuardedEdits(
    { scope: 'origin', tabId: 1, page: 'Quote', keys: core.state.agentKeys, epoch: 0 },
    ['late-key'],
  );
  await entered.promise;
  const clearing = core.clearAgentKeys('origin');
  reading.open();
  await Promise.all([writing, clearing]);
  // The queued write from before the Clear cannot recreate deleted protection.
  expect(local.data.get('agentEditedKeys')).toEqual([]);
});

// The same panel replaces its live sets, but must reread each fingerprint's durable helpers.
test('completed helpers survive actual intake A to B to A loading and panel reload', async () => {
  await pdfWorker();
  const chrome = makeChrome();
  const PDFS = { A: 'multi-vehicle-intake.pdf', B: 'sample-intake.pdf' };
  const open = async () => {
    const t = await quotePanel({
      carrier: progressive,
      url: progressiveUrl('AddVehicle'),
      tabId: 7,
      chrome,
      intakeId: 'none-yet',
      switches: { autoPages: false, autoFollowUps: false, autoAdvance: false },
    });
    await pdfWorker();
    /** @param {'A' | 'B'} id */
    const load = async (id) => {
      await t.loading.loadFile(pdfFile(PDFS[id]));
      await settle(20);
    };
    return { ...t, load };
  };
  const none = { vehicles: {}, drivers: {}, trailers: {} };
  const first = await open();
  await first.load('A');
  first.state.doneActions.add('lookupVin:0');
  first.state.doneActions.add('addDriver:0');
  await first.core.persistDoneActions();
  // GEICO's unit forms go and come back with them.
  first.state.unitForms.vehicles.Id_Marker_101 = 0;
  await first.core.persistUnitForms();
  await first.load('B');
  // A different intake has no completed helpers, nor unit forms.
  expect([first.state.doneActions.size, plain(first.state.unitForms)]).toEqual([0, none]);
  await first.load('A');
  expect([...first.state.doneActions].sort()).toEqual(['addDriver:0', 'lookupVin:0']);
  expect(plain(first.state.unitForms)).toEqual({ ...none, vehicles: { Id_Marker_101: 0 } });
  // Ordinary arrivals still respect an intentional rerun.
  first.state.doneActions.delete('lookupVin:0');
  await first.tab.refreshTab();
  expect(first.state.doneActions.has('lookupVin:0')).toBe(false);
  // The durable records also restore after the panel is opened again.
  const reopened = await open();
  await reopened.load('A');
  expect([...reopened.state.doneActions].sort()).toEqual(['addDriver:0', 'lookupVin:0']);
  expect(plain(reopened.state.unitForms)).toEqual({ ...none, vehicles: { Id_Marker_101: 0 } });
});

for (const failAt of /** @type {const} */ ([
  'first-guard-read',
  'second-guard-read',
  'answer-transport',
])) {
  test(`AI dispatch holds reflect actual sends on ${failAt} failure`, async () => {
    const chrome = makeChrome();
    const held = () =>
      /** @type {unknown[]} */ (chrome.api.storage.local.data.get('aiPendingDecisions') ?? [])
        .length;
    let sends = 0;
    let reads = 0;
    /** The holds saved as each guard read began. @type {number[]} */
    const prepared = [];
    const t = await quotePanel({
      carrier: progressive,
      url: progressiveUrl('Quote'),
      tabId: 1,
      chrome,
      switches: { autoPages: false, autoFollowUps: false, autoAdvance: false },
      kit: {
        markKey: () => null,
        aiBanner: () => null,
        decisionSnapshot: () => snapshot('Quote', ['first', 'second']),
        answerEdits: (/** @type {string} */ command) => {
          if (command === 'read') {
            reads++;
            prepared.push(held());
            if (reads === (failAt === 'first-guard-read' ? 1 : 2))
              throw new Error('Guard transport unavailable');
          }
          return [];
        },
        answer: (/** @type {{ key: string, label: string }[]} */ [a]) => {
          sends++;
          if (failAt === 'answer-transport') throw new Error('Answer transport unavailable');
          return [{ key: a.key, label: a.label, ok: true, shown: 'No' }];
        },
      },
    });
    const { picks, page, assist } = await assistOn(t, ['first', 'second']);
    await assist();
    // Conservative holds exist before the guard read.
    expect(prepared[0]).toBe(2);
    expect(sends).toBe(failAt === 'first-guard-read' ? 0 : 1);
    // Unsent preparation clears; an ambiguous partial dispatch stays held.
    const count = failAt === 'first-guard-read' ? 0 : 2;
    expect([held(), t.assistant.pendingAi(1, page).length]).toEqual([count, count]);
    expect(picks[0].error).toMatch(
      failAt === 'first-guard-read' ? /couldn't reach/ : /sent but could not be confirmed/,
    );
    // A reload preserves only actual-dispatch holds.
    t.state.aiCache.clear();
    await t.core.restoreAiPending();
    expect(t.assistant.pendingAi(1, page).length).toBe(count);
  });
}

// PR63 origin writes and PR65 scoped Clear share the nonce-gated production stores. A Clear
// while a write awaits storage must invalidate only the cleared intake, including later edits.
for (const clearedScope of ['A', 'B'])
  test(`Clear ${clearedScope} ${clearedScope === 'A' ? 'cancels' : 'preserves'} an in-flight guarded edit for intake A`, async () => {
    const chrome = makeChrome();
    storedBefore(chrome, {
      agentEditedKeys: [
        { scope: 'A', tabId: 7, page: 'Quote|v0', keys: ['earlier-A'] },
        { scope: 'B', tabId: 7, page: 'Quote|v0', keys: ['earlier-B'] },
      ],
      'doneActions:A:7': ['lookupVin:0'],
      'doneActions:B:7': ['lookupVin:1'],
    });
    const { core, usageLog } = await panelOf({ chrome });
    usageLog.restoreSession({ id: 's', intakeId: 'A' });
    put(core.state, { tab: { id: 7, url: progressiveUrl('Quote') } });
    const originKeys = new Map([['Quote|v0', new Set(['earlier-A'])]]);
    core.state.agentKeys = originKeys;
    const origin = { scope: 'A', tabId: 7, page: 'Quote|v0', keys: originKeys, epoch: 0 };
    const { local } = chrome.api.storage;
    const entered = gate();
    const waiting = gate();
    const get = local.get.bind(local);
    let first = true;
    local.get = async (keys) => {
      if (keys === 'agentEditedKeys' && first) {
        first = false;
        entered.open(undefined);
        await waiting.promise;
      }
      return get(keys);
    };
    const writing = core.persistGuardedEdits(origin, ['trusted-A']);
    await entered.promise;
    usageLog.restoreSession({ id: 's2', intakeId: clearedScope });
    core.state.agentKeys = new Map();
    const clearing = core.clearAgentKeys(clearedScope);
    waiting.open(undefined);
    await Promise.all([writing, clearing]);
    const records = () =>
      /** @type {{ scope: string, keys: string[] }[]} */ (local.data.get('agentEditedKeys'));
    const remaining = clearedScope === 'A' ? 'B' : 'A';
    expect(records().map((r) => r.scope)).toEqual([remaining]);
    // The other intake keeps its helper records.
    expect([
      local.data.has(`doneActions:${clearedScope}:7`),
      local.data.has(`doneActions:${remaining}:7`),
    ]).toEqual([false, true]);
    if (clearedScope === 'B')
      expect([...records()[0].keys].sort()).toEqual(['earlier-A', 'trusted-A']);
    await core.persistGuardedEdits(origin, ['even-later-A']);
    // Late guard results cannot recreate cleared A; Clear B never invalidates A's captured origin.
    if (clearedScope === 'A') expect(records().map((r) => r.scope)).toEqual(['B']);
    else expect([...records()[0].keys].sort()).toEqual(['earlier-A', 'even-later-A', 'trusted-A']);
    // The shared browser-session marker is kept.
    expect(local.data.get('tabRecordsSession')).toBe('browser-session');
  });

/** A carrier whose every address is one of its quote pages, for layouts. */
const anyPage = carrierOf({ id: 'progressive', name: 'Progressive', layoutUrl: /./ });
const distance = { q: '2B9D', kind: 'select', label: 'Farthest distance', options: ['50 miles'] };

test("a layout carries the page's messages, and a new message logs the page again", async () => {
  const t = await layoutPanel({ carrier: anyPage, url: progressiveUrl('Vehicles') });
  t.shown.controls = [distance];
  await t.coordinator.recordLayout('Vehicles');
  expect(t.layouts().map((e) => e.messages)).toEqual([undefined]);
  // Nothing new on the page.
  await t.coordinator.recordLayout('Vehicles', 'messages');
  expect(t.layouts().length).toBe(1);
  t.shown.messages = ['This field is required'];
  await t.coordinator.recordLayout('Vehicles', 'messages');
  expect(t.layouts().map((e) => [e.reason, e.messages])).toEqual([
    ['fill', undefined],
    ['messages', ['This field is required']],
  ]);
});

test('marking a test run remembers the PDF on this computer and logs it once per change', async () => {
  const chrome = makeChrome();
  await chrome.api.storage.local.set({ testIntakes: ['other-pdf'] });
  await pdfWorker();
  const t = await quotePanel({ carrier: progressive, url: progressiveUrl('Quote'), chrome });
  await pdfWorker();
  const { platformOf } = await import('../../../src/usage.js');
  const load = (/** @type {string} */ fixture) => t.loading.loadFile(pdfFile(fixture));
  const list = () => chrome.api.storage.local.data.get('testIntakes');
  await load('sample-intake.pdf');
  const id = t.usageLog.currentSession()?.intakeId;
  await t.loading.markTestRun(true);
  await t.loading.markTestRun(true);
  expect(list()).toEqual(['other-pdf', id]);
  expect(t.state.intake.test).toBe(true);
  // A test PDF loaded again carries the mark, on the intake and on intake_loaded; another doesn't.
  await load('multi-vehicle-intake.pdf');
  expect(t.state.intake.test).toBe(false);
  await load('sample-intake.pdf');
  expect(t.state.intake.test).toBe(true);
  await t.loading.markTestRun(false);
  expect(list()).toEqual(['other-pdf']);
  expect(t.logged.filter((e) => e.type === 'intake_marked')).toEqual([
    { type: 'intake_marked', test: true },
    { type: 'intake_marked', test: false },
  ]);
  const loaded = t.logged.filter((e) => e.type === 'intake_loaded');
  expect(loaded.map((e) => [e.intakeId === id, 'test' in e, e.test])).toEqual([
    [true, false, undefined],
    [false, false, undefined],
    [true, true, true],
  ]);
  for (const e of loaded) expect(e.platform).toEqual(platformOf());
});

test("the agent's settings are logged whole: on load, on opening, and on each change", async () => {
  const chrome = makeChrome();
  const t = await openPanel({ chrome });
  const settingsOf = () => storedEvents(chrome).filter((e) => e.type === 'agent_settings');
  // No intake: the panel opening logs none.
  expect(settingsOf()).toEqual([]);
  await t.intake.loadFile(pdfFile('sample-intake.pdf'));
  await settle();
  const types = storedEvents(chrome).map((e) => [e.type, e.reason]);
  expect(types.slice(0, 2)).toEqual([
    ['intake_loaded', undefined],
    ['agent_settings', 'intake'],
  ]);
  // All of them each time.
  expect(Object.keys(/** @type {object} */ (settingsOf()[0].values)).length).toBeGreaterThan(5);
  // Each Filling switch in Settings asks for its own name, which is logged.
  t.record.openSettings();
  await settle();
  for (const [id, name] of /** @type {const} */ ([
    ['auto-followups', 'autoFollowUps'],
    ['auto-pages', 'autoPages'],
    ['auto-advance', 'autoAdvance'],
    ['overwrite', 'overwrite'],
  ])) {
    const before = settingsOf().length;
    const was = !!(/** @type {Record<string, unknown>} */ (t.core.state.switches)[name]);
    /** @type {HTMLInputElement} */ (document.getElementById(id)).click();
    await settle();
    expect(/** @type {Record<string, unknown>} */ (t.core.state.switches)[name], id).toBe(!was);
    expect(
      settingsOf()
        .slice(before)
        .map((e) => [e.reason, e.changed]),
      id,
    ).toEqual([['changed', name]]);
  }
  // The AI's switches too.
  const before = settingsOf().length;
  await t.assistant.aiActs().aiNames(false);
  await settle();
  expect(
    settingsOf()
      .slice(before)
      .map((e) => [e.reason, e.changed]),
  ).toEqual([['changed', 'aiNames']]);
  // The panel opened on the saved intake: the settings in force for the rest of its quote.
  await closePanels();
  const count = settingsOf().length;
  await openPanel({ chrome });
  expect(
    settingsOf()
      .slice(count)
      .map((e) => [e.reason, e.changed]),
  ).toEqual([['opened', undefined]]);
});

test('marking a needs-you item done logs which question and why, keyed like fill events', async () => {
  const rates = {
    key: '1D97',
    q: '1D97',
    label: 'Liability',
    controlKind: 'select',
    options: ['1M', '2M'],
    current: '',
  };
  const distanceLeft = {
    key: '2B9D',
    q: '2B9D',
    label: 'Distance',
    controlKind: 'select',
    options: ['50', '100'],
    current: '',
  };
  const t = await quotePanel({
    carrier: progressive,
    url: progressiveUrl('Rates'),
    tabId: 7,
    switches: { autoPages: false, autoFollowUps: false, autoAdvance: false },
    kit: { fill: () => fillReport({ fields: 2, unknown: [rates, distanceLeft] }) },
  });
  const { state } = t;
  await t.fill.fillPage();
  await t.run();
  /** @param {string} key */
  const left = (key) =>
    /** @type {{ settled: string | null, x: object }} */ (
      (state.reportFor?.list ?? []).find(
        (/** @type {{ type: string, x?: { key: string } }} */ r) =>
          r.type === 'need' && r.x?.key === key,
      )
    );
  const dismissed = () => t.logged.filter((e) => e.type === 'check_dismissed');
  const ctx = { tabId: 7, page: 'Rates', carrier: progressive };
  await t.fill.rowActs.markRow(left('1D97'), ctx);
  expect(dismissed()).toEqual([
    {
      type: 'check_dismissed',
      q: '1D97',
      key: '1D97',
      label: 'Liability',
      mark: 'needs',
      carrier: 'progressive',
      page: 'Rates',
      view: 't1',
    },
  ]);
  // And the question is still the agent's, as before.
  expect([state.agentKeys.get('Rates')?.has('1D97'), left('1D97').settled]).toEqual([
    true,
    'marked',
  ]);
  // Practice pages log nothing.
  put(state, { tab: { ...state.tab, carrier: { ...progressive, practice: true } } });
  await t.fill.rowActs.markRow(left('2B9D'), ctx);
  expect([state.agentKeys.get('Rates')?.has('2B9D'), dismissed().length]).toEqual([true, 1]);
});

test('a problem report names the fill it is about: view, run, step and what held Continue', async () => {
  const t = await quotePanel({
    carrier: progressive,
    url: progressiveUrl('Rates'),
    tabId: 7,
    switches: { autoPages: false, autoFollowUps: false, autoAdvance: false },
  });
  const { state } = t;
  const about = t.loading.problemContext;
  state.lastRuns = new Map([
    [
      '7|Rates',
      {
        run: 'run-1234-abcd',
        at: Date.now() - 90_000,
        step: undefined,
        blockers: ['button: recalculate'],
      },
    ],
  ]);
  const { tab } = state;
  expect(about(tab, 'Rates')).toEqual({
    view: 't1',
    run: 'run-1234-abcd',
    blockerList: ['button: recalculate'],
    since: 90,
  });
  // With its step, where the fill had one.
  state.lastRuns.set('7|Quote', { run: 'run-5', at: Date.now(), step: 'Vehicles', blockers: [] });
  expect(about(tab, 'Quote')).toEqual({
    view: 't1',
    run: 'run-5',
    step: 'Vehicles',
    blockerList: [],
    since: 0,
  });
  // No fill on that page: only where (the tab, and the vehicle its page is about).
  expect(about(tab, 'AddVehicle')).toEqual({ view: 't1:v0' });
  // Sent from the panel's box: the report carries it, with its own id.
  t.usagePanel.wireUsage();
  /** @type {HTMLTextAreaElement} */ (document.getElementById('problem-text')).value =
    'Continue is stuck';
  document.getElementById('send-problem')?.click();
  await settle();
  const reports = t.logged.filter((e) => e.type === 'problem_report');
  expect(reports).toEqual([
    {
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      type: 'problem_report',
      carrier: 'progressive',
      page: 'Rates',
      kind: 'other',
      text: 'Continue is stuck',
      view: 't1',
      run: 'run-1234-abcd',
      blockerList: ['button: recalculate'],
      since: 90,
    },
  ]);
  // A fill half an hour old is not what the report is about.
  vi.setSystemTime(Date.now() + 31 * 60 * 1000);
  expect(about(tab, 'Rates')).toEqual({ view: 't1' });
  state.intake = null;
  expect(about(tab, 'Rates')).toEqual({});
});

// CodeRabbit on PR #403: the recorder tells its exception again until the panel says it logged
// it; a panel with no intake, or another tab's, says nothing, so it is told again later.
test('the panel logs a recorder exception where recorder and says it took it', async () => {
  const t = await quotePanel({ carrier: progressive, url: progressiveUrl('Quote'), tabId: 1 });
  /** @type {unknown[]} */
  const replies = [];
  const tell = (/** @type {number} */ tab) =>
    t.usage.onRecorderMessage(
      message({ ra: 'usage', event: 'recorder_error', message: 'boom', stack: 'at recorder.js' }),
      { tab: { id: tab } },
      (r) => replies.push(r),
    );
  const crashes = () =>
    t.logged.filter((e) => e.type === 'client_error').map((e) => [e.error, e.where]);
  // Another tab's, or no intake: nothing logged, no reply.
  tell(2);
  const { intake } = t.state;
  t.state.intake = null;
  tell(1);
  t.state.intake = intake;
  expect([crashes(), replies]).toEqual([[], []]);
  tell(1);
  expect([crashes(), replies]).toEqual([[['boom', 'recorder']], [{ logged: true }]]);
});

test("the agent's own button clicks are logged redacted, with a known step only", async () => {
  const t = await quotePanel({
    carrier: geico,
    url: GEICO_QUOTE,
    tabId: 1,
    record: { applicant: { name: 'Acme Freight' } },
    switches: { autoPages: false, autoFollowUps: false, autoAdvance: false },
  });
  const click = (/** @type {string | undefined} */ step, text = 'Remove Acme Freight') =>
    t.usage.onRecorderMessage(
      message({ ra: 'usage', event: 'agent_click', page: '/quote', step, text }),
      { tab: { id: 1 }, frameId: 0 },
    );
  click('Vehicles');
  click('Acme Freight LLC');
  expect(t.logged.filter((e) => e.type === 'agent_click')).toEqual([
    {
      type: 'agent_click',
      carrier: 'geico',
      page: '/quote',
      view: 't1',
      step: 'Vehicles',
      text: 'Remove [client]',
    },
    { type: 'agent_click', carrier: 'geico', page: '/quote', view: 't1', text: 'Remove [client]' },
  ]);
  expect(JSON.stringify(t.logged)).not.toMatch(/Acme/);
});

test("a new intake does not inherit the previous client's fill in problem reports", async () => {
  const t = await quotePanel({
    carrier: progressive,
    url: progressiveUrl('Rates'),
    tabId: 7,
    switches: { autoPages: false, autoFollowUps: false, autoAdvance: false },
  });
  const { state } = t;
  state.lastRuns = new Map([
    [
      '7|Rates',
      { run: 'run-1234-abcd', at: Date.now() - 60_000, blockers: ['button: recalculate'] },
    ],
  ]);
  expect(t.loading.problemContext(state.tab, 'Rates').run).toBe('run-1234-abcd');
  // Client B has no fill yet on that page.
  await pdfWorker();
  await t.loading.loadFile(pdfFile('sample-intake.pdf'));
  await settle();
  expect(t.loading.problemContext({ id: 7, carrier: progressive }, 'Rates')).toEqual({
    view: 't1',
  });
});

test('a settings change is logged only with an intake and session open, and a failure stays inside', async () => {
  const t = await quotePanel({ carrier: progressive, url: progressiveUrl('Quote') });
  const { logSettings } = t.loading;
  const reasons = () => t.logged.filter((e) => e.type === 'agent_settings').map((e) => e.reason);
  const { intake } = t.state;
  t.usageLog.restoreSession(null);
  t.state.intake = null;
  await logSettings('changed', 'autoPages');
  expect(reasons()).toEqual([]);
  // An intake without a session.
  t.state.intake = intake;
  await logSettings('changed', 'autoPages');
  expect(reasons()).toEqual([]);
  t.usageLog.restoreSession({ id: 's', intakeId: 'x' });
  await logSettings('changed', 'autoPages');
  expect(reasons()).toEqual(['changed']);
  // The settings can't be read: nothing logged, nothing thrown.
  const { local } = t.chrome.api.storage;
  const get = local.get.bind(local);
  local.get = async () => {
    throw new Error('storage');
  };
  await expect(logSettings('changed', 'autoPages')).resolves.toBe(undefined);
  await expect(logSettings('intake')).resolves.toBe(undefined);
  local.get = get;
  expect(reasons()).toEqual(['changed']);
});

test('an empty page is logged for a combined reason that includes messages, and skipped when the reason lacks it', async () => {
  const t = await layoutPanel({ carrier: anyPage, url: progressiveUrl('Vehicles') });
  t.shown.messages = ['This field is required'];
  // Messages on an empty page do not count without the messages reason, combined or not.
  await t.coordinator.recordLayout('Vehicles', 'changed');
  await t.coordinator.recordLayout('Vehicles', 'arrived+changed');
  expect(t.layouts()).toEqual([]);
  await t.coordinator.recordLayout('Vehicles', 'changed+messages');
  expect(t.layouts().map((e) => [e.reason, e.messages, e.fields])).toEqual([
    ['changed+messages', ['This field is required'], []],
  ]);
  // The messages reason with no message on an empty page is still skipped.
  t.shown.messages = [];
  t.state.lastLayouts = new Map();
  await t.coordinator.recordLayout('Vehicles', 'changed+messages');
  expect(t.layouts().length).toBe(1);
});

test('a panel crash is still logged when the intake has no record, and never unredacted if the redactor fails', async () => {
  const { core, usageLog } = await panelOf();
  /** @type {Record<string, unknown>[]} */
  const logged = [];
  usageLog.onLogged((events) => logged.push(...eventsOf(events, 'client_error')));
  put(core.state, {
    tab: { carrier: { id: 'progressive' }, url: progressiveUrl('AddVehicle') },
    intake: {},
  });
  core.logCrash(new Error('no record'));
  put(core.state, { intake: { record: null } });
  core.logCrash(new Error('null record'));
  expect(logged.map((e) => e.error)).toEqual(['no record', 'null record']);
  // A record whose names can't be read: the event is still logged, its message dropped, never unredacted.
  put(core.state, {
    intake: {
      record: {
        get applicant() {
          throw new Error('terms failed');
        },
      },
    },
  });
  core.logCrash(new Error('Ada Lovelace typed this'));
  expect(logged.length).toBe(3);
  expect(logged[2].error).toBe('');
  expect(JSON.stringify(logged)).not.toMatch(/Ada/);
});

/**
 * A quote panel whose AI assistant has the agent's own key, with OpenAI answered by the test: the
 * driver-name requests Luna gets (`requests`), each waiting for `answer()`; OpenAI's Decisions, asked
 * first, refuses, so Luna decides. `reply`: what Luna says of every name, or 'fail' (an answer out of
 * its list). Anything else asked of the network is offline.
 * @param {{ settings?: Record<string, unknown>, record?: Record<string, unknown> }} [options]
 */
async function lunaPanel({ settings = { lunaKey: 'test-key' }, record = {} } = {}) {
  const chrome = makeChrome();
  await chrome.api.storage.local.set({ settings });
  const t = await quotePanel({
    carrier: progressive,
    url: progressiveUrl('Quote'),
    chrome,
    ai: true,
    record,
    intakeId: 'intake-1',
    switches: { autoPages: false, autoFollowUps: false, autoAdvance: false },
  });
  t.usageLog.restoreSession({ id: 'quote-1', intakeId: 'intake-1' });
  const luna = {
    reply: /** @type {'ok' | 'fail'} */ ('ok'),
    requests: /** @type {Record<string, unknown>[]} */ ([]),
    asked: 0,
  };
  /** @type {ReturnType<typeof gate<unknown>>[]} */
  const gates = [];
  vi.stubGlobal(
    'fetch',
    async (/** @type {unknown} */ url, /** @type {{ body?: string }} */ init = {}) => {
      const { hostname, pathname } = new URL(String(url));
      if (hostname !== 'api.openai.com') throw new TypeError('offline');
      luna.asked++;
      if (pathname === '/v1/decisions') return new Response('{}', { status: 400 });
      const body = JSON.parse(init.body ?? '{}');
      const { firstNames } = JSON.parse(body.input[0].content);
      luna.requests.push(firstNames);
      const { reply } = luna;
      const held = gate();
      gates.push(held);
      await held.promise;
      const women = ['Maria', 'Mario'];
      const said = Object.fromEntries(
        Object.entries(firstNames ?? {}).map(([id, name]) => [
          id,
          reply === 'fail'
            ? 'perhaps'
            : women.includes(String(name))
              ? 'likely_female'
              : 'likely_male',
        ]),
      );
      return Response.json({
        status: 'completed',
        model: 'gpt-6-luna',
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: JSON.stringify({ drivers: said }) }],
          },
        ],
        usage: {
          input_tokens: 5,
          output_tokens: 1,
          input_tokens_details: { cached_tokens: 0 },
          output_tokens_details: { reasoning_tokens: 0 },
        },
      });
    },
  );
  /** Luna answers what it was asked last, and the panel takes it. */
  const answer = async () => {
    await settle();
    gates.shift()?.open(undefined);
    await settle();
  };
  const suggested = () => t.logged.filter((e) => e.type === 'ai_suggest');
  return { ...t, luna, answer, suggested };
}
/** An intake with two drivers and one check of its own. */
const namesIntake = () => ({
  record: {
    applicant: {},
    garaging: {},
    operations: {},
    claims: {},
    notes: {},
    vehicles: [],
    trailers: [],
    priorInsurance: [],
    coverage: {},
    drivers: /** @type {Record<string, unknown>[]} */ ([
      { first: 'Maria', last: 'Sample' },
      { first: 'John', last: 'Sample' },
    ]),
  },
  warnings: /** @type {{ code: string, level: string, msg: string, path?: string }[]} */ ([
    { code: 'other', level: 'check', msg: 'x' },
  ]),
  done: [],
  stats: { filled: 0 },
  fileName: 'intake.pdf',
  intakeId: 'intake-1',
  namesReview: /** @type {{ done?: boolean } | undefined} */ (undefined),
});

// Maintainer 2026-10-10: Luna's driver-name check, beside the claims-box review. Gender is filled
// MALE (TNI standard); a likely_female first name becomes a check item; with its switch off
// nothing is sent and nothing changes.
test('Luna checks driver first names once per intake, never with its switch off, and fails to an info note', async () => {
  const codes = (/** @type {ReturnType<typeof namesIntake>} */ intake) =>
    intake.warnings.map((w) => w.code);
  const levels = (/** @type {ReturnType<typeof namesIntake>} */ intake) =>
    intake.warnings.map((w) => [w.code, w.level]);
  // The check's own switch off, or no key (nor a server to lend one): nothing is sent, nothing changes.
  for (const settings of [{ lunaKey: 'test-key', lunaNames: false }, { serverUrl: '' }]) {
    const t = await lunaPanel({ settings });
    const intake = namesIntake();
    put(t.state, { intake });
    await t.assistant.reviewDriverGender({ retry: true });
    expect([t.luna.asked, codes(intake), intake.namesReview], JSON.stringify(settings)).toEqual([
      0,
      ['other'],
      undefined,
    ]);
    await closePanels();
  }
  // Maintainer, 2026-11-07 (AI-15): the check has its own switch, so Suggest answers off doesn't stop it.
  {
    const t = await lunaPanel({ settings: { lunaKey: 'test-key', aiOn: false } });
    const intake = namesIntake();
    put(t.state, { intake });
    t.assistant.reviewDriverGender({ retry: true });
    await t.answer();
    expect([t.luna.requests.length, intake.namesReview?.done]).toEqual([1, true]);
    await closePanels();
  }
  const t = await lunaPanel();
  const { reviewDriverGender } = t.assistant;
  const intake = namesIntake();
  put(t.state, { intake });
  reviewDriverGender();
  await t.answer();
  // Only the first names went.
  expect(t.luna.requests).toEqual([{ d0: 'Maria', d1: 'John' }]);
  expect(levels(intake)).toEqual([
    ['other', 'check'],
    ['ai.driver-gender', 'check'],
  ]);
  expect([intake.warnings[1].path, intake.namesReview?.done]).toEqual(['drivers[0].gender', true]);
  // Counts only, never a name.
  const [event] = t.suggested();
  expect(Object.keys(event).sort()).toEqual([
    'cacheWriteTokens',
    'cachedTokens',
    'intakeId',
    'items',
    'leave',
    'model',
    'modelCalls',
    'ms',
    'page',
    'reasoningTokens',
    'session',
    'suggested',
    'tokensIn',
    'tokensOut',
    'type',
  ]);
  expect([event.page, event.session, event.intakeId, event.items, event.suggested]).toEqual([
    'DriverNames',
    'quote-1',
    'intake-1',
    2,
    1,
  ]);
  // Once per intake.
  await reviewDriverGender({ retry: true });
  expect(t.luna.requests.length).toBe(1);
  // The agent set the gender meanwhile: that isn't a change to what Luna read.
  intake.record.drivers[0].gender = 'MALE';
  await reviewDriverGender({ retry: true });
  expect(t.luna.requests.length).toBe(1);
  // A first name edited afterwards: the old item is retired in place and the names are read again;
  // the new answer adds none for a driver whose gender is set.
  intake.record.drivers[0].first = 'Mario';
  reviewDriverGender({ retry: true });
  await t.answer();
  expect(t.luna.requests.length).toBe(2);
  expect(levels(intake)).toEqual([
    ['other', 'check'],
    ['ai.driver-gender-superseded', 'info'],
  ]);
  await closePanels();

  // A failure: an info note (the TNI standard stands), retried on a settings change.
  const f = await lunaPanel();
  const failing = namesIntake();
  put(f.state, { intake: failing });
  f.luna.reply = 'fail';
  f.assistant.reviewDriverGender();
  await f.answer();
  expect(levels(failing)).toEqual([
    ['other', 'check'],
    ['ai.driver-names-failed', 'info'],
  ]);
  expect(failing.warnings[1].msg).toMatch(/Gender is filled Male \(TNI standard\)/);
  // Not retried on every panel reload.
  await f.assistant.reviewDriverGender();
  expect(f.luna.requests.length).toBe(1);
  f.luna.reply = 'ok';
  f.assistant.reviewDriverGender({ retry: true });
  await f.answer();
  expect(codes(failing)).toEqual(['other', 'ai.driver-names-reviewed', 'ai.driver-gender']);
  await closePanels();

  // An intake replaced while Luna answered: nothing for it, and the usage is logged as the quote
  // the check began in (CodeRabbit on PR #391).
  for (const reply of /** @type {const} */ (['ok', 'fail'])) {
    const r = await lunaPanel();
    const old = namesIntake();
    put(r.state, { intake: old });
    r.luna.reply = reply;
    r.assistant.reviewDriverGender();
    await settle();
    put(r.state, { intake: namesIntake() });
    r.usageLog.restoreSession({ id: 'quote-2', intakeId: 'intake-2' });
    await r.answer();
    expect([codes(old), old.namesReview], reply).toEqual([['other'], undefined]);
    expect(
      r.suggested().map((e) => [e.session, e.intakeId, e.error]),
      reply,
    ).toEqual([
      [
        'quote-1',
        'intake-1',
        reply === 'ok'
          ? 'Answer discarded: the intake was replaced.'
          : 'The AI assistant returned an invalid driver-name review.',
      ],
    ]);
    await closePanels();
  }
});

/** A check card as record.js says it (renderWarnings). @typedef {{ i: number, done?: boolean, alert?: boolean, title: string | null, choices?: { label: string, onClick: () => Promise<void> }[], lookRight?: () => Promise<void>, details?: (() => void) | null, pdf?: { label: string, onClick: () => void } | null, field?: { path: string, value: string } | null }} CheckCard */
/** @param {{ checks?: unknown }} state @returns {CheckCard[]} */
const checkCards = (state) => /** @type {{ cards: CheckCard[] }} */ (state.checks).cards;

test("Luna's GL and driver-gender check cards set the record as the agent's edit, or dismiss", async () => {
  const t = await lunaPanel({
    record: {
      coverage: { gl: null, hasGl: null },
      drivers: [{ first: 'Maria' }, { first: 'John' }],
      claims: { text: 'Has GL' },
    },
  });
  const { state, chrome, intake } = t;
  const { GL_CHOICES, genderChoices } = await import('../../../src/ai/luna.js');
  const { record } =
    /** @type {{ record: { coverage: Record<string, unknown>, drivers: Record<string, unknown>[] } }} */ (
      /** @type {unknown} */ (intake)
    );
  /** @typedef {{ label: string, path?: string, value?: unknown }} Choice */
  const warnings =
    /** @type {{ code: string, level: string, path: string, msg: string, choices?: Choice[] }[]} */ (
      intake.warnings
    );
  warnings.push(
    { code: 'other', level: 'check', path: 'drivers', msg: 'other' },
    {
      code: 'ai.gl',
      level: 'check',
      path: 'coverage.hasGl',
      msg: 'Luna: the claims box mentions general liability: "Has GL".',
      choices: GL_CHOICES.map((c) => ({ ...c })),
    },
    {
      code: 'ai.driver-gender',
      level: 'check',
      path: 'drivers[0].gender',
      msg: 'Gender is filled Male.',
      choices: genderChoices(0),
    },
    {
      code: 'ai.driver-gender',
      level: 'check',
      path: 'drivers[1].gender',
      msg: 'Gender is filled Male.',
      choices: genderChoices(1),
    },
  );
  state.view = 'check';
  t.record.renderSections();
  t.record.renderWarnings();
  expect(state.checks?.title).toBe('4 to check on the intake');
  // The open items' cards (a checked one is a row with Undo), and their buttons in order.
  const open = () => {
    t.record.renderWarnings();
    return checkCards(state).filter((c) => !c.done);
  };
  const buttons = (/** @type {CheckCard} */ card) => [
    ...(card.choices ?? []),
    ...(card.lookRight ? [{ label: 'Looks right', onClick: card.lookRight }] : []),
    ...(card.pdf ? [card.pdf] : []),
    ...(card.details ? [{ label: 'Show details', onClick: card.details }] : []),
  ];
  const labels = open().map((card) => buttons(card).map((b) => b.label));
  expect(labels).toEqual([
    ['Looks right', 'Show details'],
    ['Client has GL', 'Not GL'],
    ['Use Female', 'Keep Male'],
    ['Use Female', 'Keep Male'],
  ]);

  // What a pick does, in order: the revision moves with it set, it is logged without its value, saved.
  /** @type {unknown[][]} */
  const order = [];
  const { panelStore } = await import('../../../sidepanel/panel/state-store.js');
  panelStore.subscribe((next, prev) => {
    if (next.intakeRevision !== prev.intakeRevision)
      order.push(['revision', record.drivers[0].gender]);
  });
  t.usageLog.onLogged((events) => {
    for (const e of events) {
      const { type, path, code } = /** @type {Record<string, unknown>} */ (e);
      order.push(['log', type, path, code]);
    }
  });
  chrome.api.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && 'intake' in /** @type {object} */ (changes)) order.push(['save']);
  });
  await buttons(open()[2])[0].onClick();
  expect(record.drivers[0].gender).toBe('FEMALE');
  // The agent's edit, kept with the intake, and the item checked.
  expect([intake.agentEdited, intake.done]).toEqual([['drivers[0].gender'], [2]]);
  expect(order).toEqual([
    ['revision', 'FEMALE'],
    ['log', 'intake_edit', 'drivers[0].gender', undefined],
    ['save'],
    ['log', 'warning_checked', 'drivers[0].gender', 'ai.driver-gender'],
    ['save'],
  ]);
  expect(JSON.stringify(t.logged)).not.toMatch(/FEMALE/);
  expect(detailRow(state, 'drivers[0].gender').value).toBe('FEMALE');
  // Keep Male sets it too: the agent decided.
  await buttons(open()[2])[1].onClick();
  expect(record.drivers[1].gender).toBe('MALE');
  // Not GL leaves the record alone.
  await buttons(open()[1])[1].onClick();
  expect([record.coverage.hasGl, [...intake.done].sort()]).toEqual([null, [1, 2, 3]]);
  // Client has GL sets coverage.hasGl, and asks for no GL quote (audit 2026-10-10).
  intake.done = intake.done.filter((d) => d !== 1);
  await t.assistant.applyCheckChoice(1, warnings[1].choices?.[0]);
  expect([record.coverage.hasGl, record.coverage.gl]).toEqual([true, null]);
  expect(intake.agentEdited).toContain('coverage.hasGl');
  // None of it read the claims box or the names again...
  await settle();
  expect(t.luna.asked).toBe(0);

  // Stored items are data: a choice not on the item, another field or another value does nothing.
  const before = JSON.stringify(record);
  intake.done = [];
  await t.assistant.applyCheckChoice(2, {
    label: 'Use Female',
    path: 'drivers[1].gender',
    value: 'FEMALE',
  });
  const choices = [
    { label: 'Set', path: 'applicant.name', value: 'X' },
    { label: 'Bad', path: 'coverage.hasGl', value: 'yes' },
    { label: 'Request', path: 'coverage.gl', value: true },
  ];
  warnings.push({ code: 'ai.gl', level: 'check', path: 'coverage.hasGl', msg: 'x', choices });
  for (const choice of choices) await t.assistant.applyCheckChoice(4, choice);
  expect([JSON.stringify(record), intake.done]).toEqual([before, []]);
  // ...as a coverage the claims box is compared with does.
  await t.record.agentEdit('coverage.cargo', '100000', 'text');
  await settle();
  expect(t.luna.asked).toBeGreaterThan(0);
});

// TNI, 2026-10-26 (answer to PR #189's question 9): the current carrier being one the panel quotes
// is said in red on the intake check screen, first among the checks. It is a check like the others
// (its field, Looks right), no stop (question 19).
test('an alert intake check is red and first on the check screen, with its field and Looks right', async () => {
  const t = await quotePanel({
    carrier: geico,
    url: GEICO_QUOTE,
    record: { priorInsurance: [{ type: 'Commercial Auto', carrier: 'GEICO' }] },
  });
  const { state, intake } = t;
  intake.warnings.push(
    { code: 'other', level: 'check', path: 'applicant.name', msg: 'other' },
    {
      code: 'prior.carrier-is-quoted',
      level: 'check',
      path: 'priorInsurance[0].carrier',
      alert: true,
      msg: 'Current insurance is with GEICO: a GEICO quote may be declined or routed.',
    },
  );
  state.view = 'check';
  const rows = () => checkCards(state).map((c) => c.field?.path ?? null);
  t.record.renderWarnings();
  expect(state.checks?.title).toBe('2 to check on the intake');
  const [first, second] = checkCards(state);
  // Red, said at once, first; the others as before.
  expect([first.alert, first.i, second.alert, second.i]).toEqual([true, 1, false, 0]);
  expect(typeof first.lookRight).toBe('function');
  expect(rows()).toEqual(['priorInsurance[0].carrier', 'applicant.name']);
  expect(first.field?.value).toBe('GEICO');
  // Checked, it is a row like any other.
  await first.lookRight?.();
  expect([intake.done, checkCards(state)[0].done]).toEqual([[1], true]);
  expect(panelStylesheet()).toMatch(/\.check\.alert\s*\{[^}]*border-color:\s*var\(--signal-line\)/);
  // Only on that carrier's site (TNI, 2026-10-27): on another carrier's, or before any carrier page,
  // it isn't shown or counted.
  intake.done = [];
  for (const tab of [{ id: 4, url: progressiveUrl('Quote'), carrier: progressive }, null]) {
    put(state, { tab });
    t.record.renderWarnings();
    expect([state.checks?.title, rows()], tab?.carrier.id ?? 'no carrier').toEqual([
      '1 to check on the intake',
      ['applicant.name'],
    ]);
  }
});

// ---------------------------------------------------------------------------------------------
// GEICO (survey 2026-10-20): every step of the quote is one address (sales.geico.com/quote), the
// Vehicles and Drivers & Incidents steps draw one unit's form at a time, and Final Quote Details,
// MVR & CLUE and Payment Information are the agent's (src/carriers/geico.js).

/** GEICO's quote tab (4) on `step`, this intake's. @param {string | null} step @param {Partial<Parameters<typeof quotePanel>[0]>} [options] */
async function geicoPanel(step, options = {}) {
  const t = await quotePanel({
    carrier: geico,
    url: GEICO_QUOTE,
    step,
    record: { applicant: { name: 'Synthetic Client LLC' } },
    ...options,
  });
  /** The recorder telling the step the page shows. @param {string} to @param {string} [event] @param {Record<string, unknown>} [extra] */
  const show = (to, event = 'step_shown', extra = {}) =>
    t.pdfView.noteStep(message({ ra: 'usage', event, page: '/quote', step: to, ...extra }), {
      tab: { id: 4 },
      frameId: 0,
    });
  return {
    ...t,
    show,
    stops: () => t.logged.filter((e) => e.type === 'fill_run' && e.auto === 'stop'),
    card: () => t.state.cards?.stop ?? null,
    current: () =>
      t.core.aiActionCurrent(
        { intake: t.state.intake, tabId: 4, tabUrl: t.state.tab?.url, page: '/quote' },
        [],
      ),
  };
}

/**
 * Everything that fills the page in front, one after the other: its opening fill, the agent's own, a
 * follow-up asked for, and one already waiting (asked for on a step that takes it) when the page came
 * to what it shows now. What the page's kit was asked, and whether any was left waiting or filling.
 * @param {Awaited<ReturnType<typeof geicoPanel>>} t
 */
async function tryAll(t) {
  const { state, coordinator, fill } = t;
  t.touched.length = 0;
  state.autoPages.add('/quote');
  await fill.fillPage({ auto: 'page' });
  await fill.fillPage();
  coordinator.scheduleAutoFill('/quote');
  const scheduled = !!state.autoTimer;
  // A follow-up that was waiting when the page got there.
  const { tabSteps, stopScreens } = state;
  put(state, { tabSteps: new Map([[4, 'Quote & Coverages']]), stopScreens: new Map() });
  coordinator.scheduleAutoFill('/quote');
  expect(!!state.autoTimer).toBe(true);
  put(state, { tabSteps, stopScreens });
  // As a follow-up on a page filled before, it would fill by itself, not as a new page's opening fill.
  state.reports.set(t.reportModel.reportKey(4, '/quote', t.state.tab?.carrier), {
    tabId: 4,
    fields: 1,
  });
  await t.run();
  state.autoTimer = null;
  return {
    asked: [...new Set(t.touched)],
    fills: t.fills.length,
    scheduled,
    filling: state.filling,
  };
}
const NOTHING = { asked: [], fills: 0, scheduled: false, filling: false };

test("a stop is the carrier's stop page or, on a one-address application, a step that is the agent's", async () => {
  const { core, coordinator, reportModel } = await panelOf();
  await mountReportBox();
  const { stopNoteFor } = reportModel;
  const { state } = core;
  put(state, { tab: { id: 3 }, tabSteps: new Map([[3, 'MVR & CLUE']]) });
  const declines = carrierOf({
    id: 'progressive',
    name: 'Progressive',
    stopPages: { DeclinationNotice: 'Declined.', Yours: { note: 'Yours.', stopped: false } },
  });
  expect([stopNoteFor(declines, 'DeclinationNotice'), stopNoteFor(declines, 'Rates')]).toEqual([
    'Declined.',
    null,
  ]);
  // The step the tab is on (noteStep), or the one the caller has from the page.
  const steps = /** @type {Record<string, string>} */ (geico.stopSteps);
  expect(stopNoteFor(geico, '/quote')).toBe(steps['MVR & CLUE']);
  expect(stopNoteFor(geico, '/quote', 'Payment Information')).toBe(steps['Payment Information']);
  expect(stopNoteFor(geico, '/quote', 'Quote & Coverages')).toBe(null);
  expect(stopNoteFor(progressivePa, '/Quote/Index/', 'Point of Sale')).toBe(
    /** @type {Record<string, string>} */ (progressivePa.stopSteps)['Point of Sale'],
  );
  expect(stopNoteFor(progressivePa, '/Quote/Index/', 'Coverages')).toBe(null);
  state.tabSteps.set(3, 'Vehicles');
  expect(stopNoteFor(geico, '/quote')).toBe(null);
  // A step not read yet is no stop here (the kit reads it on the page).
  state.tabSteps.delete(3);
  expect(stopNoteFor(geico, '/quote')).toBe(null);
  // Step names count only for a carrier with steps; no steps known, or no carrier: no stop.
  state.tabSteps.set(3, 'MVR & CLUE');
  expect(stopNoteFor(carrierOf({ stopSteps: geico.stopSteps }), '/quote')).toBe(null);
  put(state, { tabSteps: undefined });
  expect([stopNoteFor(geico, '/quote'), stopNoteFor(undefined, '/quote')]).toEqual([null, null]);
  // The dock says the carrier's stop in red only for a stop page that refused, or a stop screen marked
  // `stopped` (W44-04); a page, step or screen that is the agent's is theirs to finish.
  /** @param {unknown} carrier @param {string} url @param {{ step?: string, screen?: { name: string, page: string } }} [shows] */
  const dock = (carrier, url, { step, screen } = {}) => {
    put(state, {
      view: 'page',
      intake: { record: {}, warnings: [], done: [], intakeId: 'a' },
      tab: { id: 3, url, carrier },
      tabSteps: new Map(step ? [[3, step]] : []),
      stopScreens: new Map(screen ? [[3, screen]] : []),
    });
    state.quoteOwners.set(3, 'a');
    coordinator.renderDock();
    return [state.dock?.phase, state.dock?.tone];
  };
  expect(dock(declines, progressiveUrl('DeclinationNotice'))).toEqual(['stopped', 'bad']);
  expect(dock(declines, progressiveUrl('Yours'))).toEqual(['yours', undefined]);
  expect(dock(geico, GEICO_QUOTE, { step: 'MVR & CLUE' })).toEqual(['yours', undefined]);
  expect(dock(geico, GEICO_QUOTE, { screen: { name: 'GEICO referral', page: '/quote' } })).toEqual([
    'stopped',
    'bad',
  ]);
  expect(dock(geico, GEICO_QUOTE, { screen: { name: 'USDOT Number', page: '/quote' } })).toEqual([
    'yours',
    undefined,
  ]);
  expect(dock(geico, GEICO_QUOTE, { step: 'Vehicles' })).toEqual(['ready', undefined]);
});

// GEICO's Quote & Coverages note (carrier stepNotes): said, not a stop.
const STEP_NOTE = {
  title: 'Quote & Coverages',
  text: /** @type {Record<string, string>} */ (geico.stepNotes)['Quote & Coverages'],
  role: 'status',
  tone: 'info',
  notes: [],
};

test('on a stop step nothing is filled, clicked or scheduled, manual or automatic, and Luna is not asked', async () => {
  const names = Object.keys(geico.stopSteps ?? {});
  expect(names.length).toBeGreaterThan(0);
  for (const step of names) {
    const t = await geicoPanel(step);
    expect(await tryAll(t), step).toEqual(NOTHING);
    expect(t.current(), step).toBe(false);
    // Said as the step's own, about no client (no "GEICO stopped this quote"), in a quiet card: the
    // step is the agent's, nothing went wrong.
    expect(t.card(), step).toEqual({
      tone: 'quiet',
      title: `${step}: yours`,
      text: /** @type {Record<string, string>} */ (geico.stopSteps)[step],
      notes: ['Nothing on this step is filled or clicked.'],
      compare: [],
      actions: [],
      role: 'status',
    });
    expect(JSON.stringify(t.card())).not.toMatch(/stopped this quote|another client/);
    await closePanels();
  }
  // The step before them is filled as before, with its own note: the quote stops there.
  const t = await geicoPanel('Quote & Coverages');
  expect(await tryAll(t)).toMatchObject({
    asked: expect.arrayContaining(['fill']),
    scheduled: true,
    filling: false,
  });
  expect(t.fills.length).toBeGreaterThan(1);
  expect(t.current()).toBe(true);
  t.coordinator.showStopPage();
  expect(t.card()).toMatchObject(STEP_NOTE);
});

test("each arrival at a stop step is logged once as a fill_run blocker, with the step's name only", async () => {
  const t = await geicoPanel('Quote & Coverages');
  t.show('Final Quote Details');
  // Shown again, new questions on it, changes on it: the same arrival.
  t.show('Final Quote Details');
  t.show('Final Quote Details', 'new_fields');
  t.show('Final Quote Details', 'field_changes', { changes: [] });
  expect(t.stops().length).toBe(1);
  // A reloaded document on it is a new one, as for a stop page.
  t.show('Final Quote Details', 'page_view', { from: null, fields: 3 });
  t.show('MVR & CLUE');
  expect(t.stops().map((e) => [e.blockerList, e.step, e.auto, e.page, e.advanced])).toEqual([
    [['stop: Final Quote Details'], 'Final Quote Details', 'stop', '/quote', null],
    [['stop: Final Quote Details'], 'Final Quote Details', 'stop', '/quote', null],
    [['stop: MVR & CLUE'], 'MVR & CLUE', 'stop', '/quote', null],
  ]);
  for (const k of ['filled', 'failed', 'noData', 'kept', 'leftRequired', 'unknown', 'ms', 'fields'])
    expect(t.stops()[0][k], k).toBe(0);
  expect(JSON.stringify(t.logged)).not.toMatch(/Synthetic Client/);
  expect(t.card()?.title).toBe('MVR & CLUE: yours');
  // Back on a step that is not the agent's: nothing logged, the note goes. A heading that is no
  // step name changes nothing.
  t.show('Quote & Coverages');
  t.show('Jordan Avery Trucking LLC');
  expect(t.stops().length).toBe(3);
  expect(t.card()).toMatchObject(STEP_NOTE);
  // Practice copies log nothing; nor does a tab that showed it before this client was loaded,
  // though the step's note (about no client) is said all the same.
  const practice = await geicoPanel('Quote & Coverages', { carrier: { ...geico, practice: true } });
  practice.show('MVR & CLUE');
  expect([practice.stops(), practice.card()?.title]).toEqual([[], 'MVR & CLUE: yours']);
  const before = await geicoPanel('Quote & Coverages');
  before.state.layoutHold = true;
  before.show('Payment Information');
  expect([before.stops(), before.card()?.title]).toEqual([[], 'Payment Information: yours']);
});

// W43-27 (TNI, 2026-10-21): after Business & Owner Info GEICO showed a screen with only Add USDOT
// Number and Skip (SC, PA; the kit reads no step there). Its layout names it (`stopButtons`): logged as
// a fill run that stopped; Add or Skip is the agent's; the next step ends it.
test("GEICO's Add USDOT Number screen: read from its layout's buttons, logged once as a stop, ended by a layout without it", async () => {
  const t = await layoutPanel({ carrier: geico, url: GEICO_QUOTE });
  t.shown.buttons = ['Menu', 'Add USDOT Number', 'Skip'];
  await t.coordinator.recordLayout('/quote', 'arrived+removed');
  expect(t.state.stopScreens.get(1)).toEqual({ name: 'USDOT Number', page: '/quote' });
  expect(t.stops().map((e) => [e.blockerList, e.auto, e.page, e.fields])).toEqual([
    [['stop: USDOT Number'], 'stop', '/quote', 0],
  ]);
  // The page's layout is logged as before, with the button the next review looks for; the panel says it.
  expect(t.layouts().map((e) => e.buttons)).toEqual([['Menu', 'Add USDOT Number', 'Skip']]);
  expect(t.state.cards?.stop?.title).toBe('USDOT Number: yours');
  // Read again on the same screen: logged once.
  await t.coordinator.recordLayout('/quote', 'changed');
  expect(t.stops().length).toBe(1);
  // Another page's layout without the button (Skip led on): over.
  t.shown.buttons = ['Menu', 'Next'];
  await t.coordinator.recordLayout('/quote', 'arrived');
  expect([t.state.stopScreens.has(1), t.stops().length, t.state.cards?.stop]).toEqual([
    false,
    1,
    null,
  ]);
  // No such screen for a carrier without stopButtons.
  const other = await layoutPanel({ carrier: anyPage, url: progressiveUrl('Vehicles') });
  other.shown.buttons = ['Add USDOT Number'];
  other.shown.controls = [distance];
  await other.coordinator.recordLayout('Vehicles', 'arrived');
  expect([other.layouts().length, other.state.stopScreens.size]).toEqual([1, 0]);
  expect(stopScreen(geico, ['  Add   USDOT Number '])).toBe('USDOT Number');
  expect(stopScreen(geico, ['Add USDOT Number later', 'Skip'])).toBe(null);
});

// Session 0d1e3c78 (2026-12-02): a quote opened from GEICO's list is not shown to be this intake's.
// Its stop screen is still shown to the agent, but is not logged as this intake's fill run.
test("a stop screen on a quote not shown to be this intake's is shown but not logged as its fill run", async () => {
  const t = await layoutPanel({ carrier: geico, url: GEICO_QUOTE, owned: false });
  t.shown.buttons = ['Menu', 'Add USDOT Number', 'Skip'];
  await t.coordinator.recordLayout('/quote', 'arrived+removed');
  expect(t.state.stopScreens.get(1)).toEqual({ name: 'USDOT Number', page: '/quote' });
  expect([t.layouts().length, t.stops()]).toEqual([1, []]);
});

// W44-04, GEICO IL (TNI, 2026-10-26): after Additional Business Info GEICO showed a page with no step
// and no questions, only Menu, GEICO's phone number and "Return to GEICO Gateway". Its layout names it
// (`stopButtons`, `stopped`): GEICO's stop, said in red in the dock and above the answers as a stop
// page's, logged once as a stop; nothing filled, clicked or asked there.
test("GEICO's referral page: read from its layout's buttons, logged once, said as GEICO's red stop", async () => {
  const l = await layoutPanel({ carrier: geico, url: GEICO_QUOTE });
  l.shown.buttons = ['Menu', '(800) 624-2513', 'Return to GEICO Gateway'];
  await l.coordinator.recordLayout('/quote', 'arrived+removed');
  expect(l.state.stopScreens.get(1)).toEqual({ name: 'GEICO referral', page: '/quote' });
  expect(l.stops().map((e) => [e.blockerList, e.auto, e.page, e.fields])).toEqual([
    [['stop: GEICO referral'], 'stop', '/quote', 0],
  ]);
  expect(
    l.layouts().map((e) => /** @type {string[]} */ (e.buttons).includes('Return to GEICO Gateway')),
  ).toEqual([true]);
  await l.coordinator.recordLayout('/quote', 'changed');
  expect(l.stops().length).toBe(1);
  // Only that button's words; the USDOT screen stays its own.
  expect(stopScreen(geico, ['Menu', 'Return to GEICO Gateway later'])).toBe(null);
  expect(stopScreen(geico, ['Menu', 'Add USDOT Number', 'Skip'])).toBe('USDOT Number');
  // Nothing filled, clicked, scheduled or asked there.
  const t = await geicoPanel('Additional Business Info');
  t.state.stopScreens = new Map([[4, { name: 'GEICO referral', page: '/quote' }]]);
  expect(await tryAll(t)).toEqual(NOTHING);
  expect(t.current()).toBe(false);
  // Above the answers: red, with role alert, as a stop page's.
  t.coordinator.showStopPage();
  expect(t.card()).toMatchObject({
    tone: '',
    role: 'alert',
    title: 'GEICO stopped this quote',
    notes: ['Nothing on this page is filled or clicked.'],
  });
  expect(t.card()?.text).toMatch(/GEICO won't quote this online/);
  expect(JSON.stringify(t.card())).not.toMatch(
    /"tone":"quiet"|GEICO referral: yours|Additional Business Info: yours/,
  );
  // The dock: GEICO's stop, no fill offered.
  t.coordinator.renderDock();
  const { phase, tone, eyebrow, button } = t.state.dock ?? {};
  expect([phase, tone, eyebrow, button]).toEqual(['stopped', 'bad', 'Stopped by GEICO', undefined]);
});

test("on GEICO's Add USDOT Number screen the panel says so, and nothing is filled, clicked, scheduled or asked until the next step", async () => {
  const screen = { name: 'USDOT Number', page: '/quote' };
  const t = await geicoPanel('Business & Owner Info');
  const { state, coordinator, reportModel } = t;
  state.stopScreens = new Map([[4, screen]]);
  expect(await tryAll(t)).toEqual(NOTHING);
  expect(t.current()).toBe(false);
  coordinator.showStopPage();
  // v5: the agent's screen, said in the quiet card a stop step has.
  expect(t.card()).toMatchObject({
    tone: 'quiet',
    role: 'status',
    title: 'USDOT Number: yours',
    notes: ['Nothing on this screen is filled or clicked.'],
  });
  expect(t.card()?.text).toMatch(
    /GEICO asks for a USDOT number, and the intake has none\. Add USDOT Number or Skip is yours\./,
  );
  expect(JSON.stringify(t.card())).not.toMatch(/Business & Owner Info: yours/);
  // The dock offers no fill there, and names the screen.
  coordinator.renderDock();
  expect([state.dock?.phase, state.dock?.button, state.dock?.title, state.dock?.sub]).toEqual([
    'yours',
    undefined,
    'Finish USDOT Number yourself',
    'Nothing on this screen is filled or clicked.',
  ]);
  // An intake with a USDOT number: the note names it.
  put(t.intake.record.applicant, { dot: '1234567' });
  coordinator.showStopPage();
  expect(t.card()?.text).toMatch(/the intake's is "1234567"/);
  // Another page of the tab (the gateway): not that screen.
  expect(reportModel.stopNoteFor(geico, '/')).toBe(null);
  // Skip led to Vehicles: over, and the step is filled again.
  t.show('Vehicles');
  expect(state.stopScreens.has(4)).toBe(false);
  expect(JSON.stringify(t.card())).not.toMatch(/USDOT/);
  coordinator.scheduleAutoFill('/quote');
  expect(!!state.autoTimer).toBe(true);
  await t.run();
  expect(t.fills.length).toBeGreaterThan(0);
  // A question or list GEICO draws while the screen shows doesn't end it (review of #141); a new
  // document does.
  const again = await geicoPanel('Business & Owner Info');
  again.state.stopScreens = new Map([[4, screen]]);
  again.state.autoPages.add('/quote');
  for (const event of ['new_fields', 'list_shown', 'field_changes', 'step_shown']) {
    again.show('Business & Owner Info', event);
    expect(again.state.stopScreens.has(4), event).toBe(true);
  }
  again.coordinator.scheduleAutoFill('/quote');
  expect(!!again.state.autoTimer).toBe(false);
  again.show('Business & Owner Info', 'page_view');
  expect(again.state.stopScreens.has(4)).toBe(false);
  // Two GEICO quote tabs (review of #141): the screen is the tab's that shows it. Tab 7 shows it,
  // tab 4 is filled: tab 4's fills and follow-ups go on, tab 7's are refused.
  const two = await geicoPanel('Business & Owner Info');
  two.state.stopScreens = new Map([[7, screen]]);
  two.state.autoPages.add('/quote');
  two.state.quoteOwners.set(7, 'intake-a');
  expect(two.reportModel.stopNoteFor(geico, '/quote')).toBe(null);
  expect(two.reportModel.stopNoteFor(geico, '/quote', undefined, 7)).toMatch(
    /Add USDOT Number or Skip is yours/,
  );
  two.coordinator.scheduleAutoFill('/quote', {
    tabId: 7,
    intake: two.state.intake,
    revision: two.state.intakeRevision,
  });
  expect(!!two.state.autoTimer).toBe(false);
  two.coordinator.scheduleAutoFill('/quote');
  expect([!!two.state.autoTimer, two.current()]).toEqual([true, true]);
  await two.run();
  expect(two.fills.length).toBeGreaterThan(0);
});

// W44-14 (TNI, 2026-10-26; W43-49): Progressive's NoHit page should get more attention: its note is a
// yellow warning box (`warnPages`), above the answers; other agent pages' notes stay a line of text.
test("Progressive's NoHit note is a yellow warning box; other agent pages' notes stay lines", async () => {
  const pages = /** @type {Record<string, string>} */ (progressive.agentPages);
  /** What the report's head says above the list, drawn (notes-view.jsx). @param {string} page */
  const render = async (page) => {
    const t = await quotePanel({
      carrier: progressive,
      url: progressiveUrl(page),
      tabId: 1,
      switches: { autoPages: false, autoFollowUps: false, autoAdvance: false },
      kit: {
        fill: () =>
          fillReport({ filled: [{ key: 'k', label: 'Owner first name', shown: 'Synthetic' }] }),
      },
    });
    await t.fill.fillPage();
    await t.run();
    const report = /** @type {HTMLElement} */ (document.getElementById('report'));
    // Above the list, first in what the report says there.
    expect(report.children[0].className).toBe('report-head');
    const said = [...report.children[0].children].map((el) => ({
      class: el.className,
      role: el.getAttribute('role'),
      title: el.querySelector('.issue-title')?.textContent ?? null,
      text: el.textContent,
    }));
    await closePanels();
    return said;
  };
  const noHit = await render('NoHit');
  expect(noHit.map((n) => [n.class, n.role, n.title])).toEqual([
    ['issue warn', 'status', 'Owner not verified'],
  ]);
  expect(noHit[0].text).toContain(pages.NoHit);
  const print = await render('PrintEmailFax');
  expect(print.map((n) => [n.class, n.title, n.text])).toEqual([
    ['note-line agent-page', null, pages.PrintEmailFax],
  ]);
  expect(progressive.warnPages).toEqual({ NoHit: 'Owner not verified' });
});

/** The header as the page shows it, after renderSite, with the strip's marks. @param {Awaited<ReturnType<typeof quotePanel>>} t */
const siteSaid = (t) => {
  t.coordinator.renderSite();
  const el = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  return {
    caption: el('site-caption').textContent,
    logo: el('site-logo').getAttribute('src'),
    step: el('site-step'),
    count: el('site-count').textContent,
    trackHidden: el('site-track').hidden,
    track: /** @type {{ name: string, at: string | null }[]} */ (plain(t.state.siteTrack)),
  };
};

// Audit 2026-11-07, UX-14: the header's logo and caption, the dock's raters and review mode's words
// come from the carrier's `display`, not from the panel's code.
test('the header, the dock and review mode say the carrier as its display says it', async () => {
  const t = await quotePanel({
    carrier: { ...amwins, quoteSteps: undefined },
    url: 'https://amwins.test/quote',
  });
  const { state } = t;
  const site = siteSaid(t);
  expect(amwins.display?.logo).toBeTruthy();
  expect([site.caption, site.logo]).toEqual(['Commercial auto', amwins.display?.logo]);
  put(state, {
    tab: {
      id: 4,
      url: 'https://new.test/quote',
      carrier: {
        id: 'new',
        name: 'New carrier',
        display: { logo: 'logos/new.svg', product: 'Motor truck' },
      },
    },
  });
  expect(siteSaid(t)).toMatchObject({ caption: 'Motor truck', logo: 'logos/new.svg' });
  // None of its own: none said, and the name stands for the logo.
  put(state, {
    tab: { id: 4, url: 'https://new.test/quote', carrier: { id: 'new', name: 'New carrier' } },
  });
  expect(siteSaid(t)).toMatchObject({ caption: '', logo: null });
  expect([
    document.getElementById('site')?.textContent,
    document.getElementById('site')?.hidden,
  ]).toEqual(['New carrier', false]);
  // No rater in front: the raters by their names.
  put(state, { tab: null });
  t.coordinator.renderDock();
  expect(state.dock?.sub).toBe('Progressive, GEICO or AmWINS.');
  const review = (/** @type {unknown} */ carrier) => {
    put(t.intake.record, { operations: { businessClass: 'Towing' } });
    put(state, { tab: { id: 4, url: 'https://new.test/quote', carrier } });
    t.coordinator.renderSite();
    return state.cards?.review?.text;
  };
  expect(review(geico)).toBe(
    "GEICO's rules cover expediters and general freight. Confirm the marked answers: Continue waits on each page.",
  );
  expect(review({ id: 'new', name: 'New carrier', supportedClasses: [/^expediter$/i] })).toBe(
    "New carrier's rules weren’t written for this business class. Confirm the marked answers: Continue waits on each page.",
  );
  await closePanels();

  // A logo opens the agent site in a new tab, only in the extension.
  for (const extension of [true, false]) {
    const chrome = makeChrome();
    if (!extension) put(chrome.api, { scripting: undefined });
    const p = await openPanel({ chrome, waitForTab: extension });
    await p.intake.loadFile(pdfFile('sample-intake.pdf'));
    p.record.setView('page');
    await settle();
    const logos = [...document.querySelectorAll('#cards-root button')].filter((b) =>
      b.querySelector('img'),
    );
    expect(logos.length).toBe(3);
    for (const logo of logos) /** @type {HTMLElement} */ (logo).click();
    await settle();
    const opened = chrome
      .callsTo('tabs.create')
      .map(([props]) => /** @type {{ url: string }} */ (props).url);
    const urls = [progressive, geico, amwins].map((c) => c.display?.portalUrl).sort();
    expect([...opened].sort()).toEqual(extension ? urls : []);
    await closePanels();
  }
});

test('on a stop step the panel offers no fill; on the other steps it names the step', async () => {
  const on = async (/** @type {string | null} */ step) => {
    const t = await geicoPanel(step, { switches: { autoAdvance: false } });
    const site = siteSaid(t);
    const dock = /** @type {Record<string, unknown>} */ (t.state.dock);
    return { t, site, dock };
  };
  // The dock: on a stop step no button at all, and why; elsewhere Fill, named after the step.
  const stopped = await on('MVR & CLUE');
  expect([stopped.dock.phase, stopped.dock.button, stopped.dock.alt]).toEqual([
    'yours',
    undefined,
    undefined,
  ]);
  expect([stopped.dock.title, stopped.dock.sub]).toEqual([
    'Finish MVR & CLUE yourself',
    'Nothing on this step is filled or clicked.',
  ]);
  expect([stopped.site.step.textContent, stopped.site.count]).toEqual([
    'MVR & CLUE page',
    'Stage 8 of 9',
  ]);
  expect(stopped.site.track.map((s) => s.at)).toEqual([...Array(7).fill('done'), 'here', null]);
  const vehicles = await on('Vehicles');
  expect([
    vehicles.dock.phase,
    vehicles.dock.button,
    vehicles.dock.label,
    vehicles.dock.title,
  ]).toEqual(['ready', 'fill', 'Fill this page', 'Fill the Vehicles page']);
  expect(vehicles.dock.sub).toBe('Nothing is submitted. Review, then click Next yourself.');
  expect([vehicles.site.step.textContent, vehicles.site.count, vehicles.site.trackHidden]).toEqual([
    'Vehicles page',
    'Stage 3 of 9',
    false,
  ]);
  // The strip: the steps before done, the tab's here (filled once its page has a report), the rest to come.
  expect(vehicles.site.track.map((s) => s.at)).toEqual([
    'done',
    'done',
    'here',
    null,
    null,
    null,
    null,
    null,
    null,
  ]);
  expect(vehicles.site.track.map((s) => s.name)).toEqual(geico.quoteSteps?.map((s) => s.name));
  await vehicles.t.fill.fillPage();
  await vehicles.t.run();
  expect(siteSaid(vehicles.t).track[2]).toEqual({ name: 'Vehicles', at: 'here filled' });
  // Audit 2026-11-07, UX-04: the start dock has no step number beside the header's stage.
  vehicles.t.state.intake = null;
  vehicles.t.coordinator.renderDock();
  expect([vehicles.t.state.dock?.phase, vehicles.t.state.dock?.eyebrow]).toEqual([
    'start',
    'Start',
  ]);
  // A step not read yet: no stop in the panel (the kit still reads the page), no place in the strip.
  const unread = await on(null);
  expect([unread.dock.phase, unread.dock.button]).toEqual(['ready', 'fill']);
  expect([unread.site.step.hidden, unread.site.trackHidden, unread.site.track]).toEqual([
    true,
    true,
    [],
  ]);
});

// TNI, 2026-10-26, W44-27: the intake's current insurance is with the carrier the tab is on (GEICO or
// Progressive, spelling variants included): a red card at the top of the page's cards from arrival,
// before any fill, while the tab is on that carrier. It is no stop: nothing that fills, clicks or asks
// the AI reads it.
test("a red card says the client's current insurance is with the carrier the tab is on, and stops nothing", async () => {
  const t = await quotePanel({ carrier: geico, url: GEICO_QUOTE });
  const { state } = t;
  // `prior`: the intake's current-insurance row; null: a blank section; undefined: no intake.
  const show = (/** @type {unknown} */ carrier, /** @type {object | null} [prior] */ prior) => {
    put(state, {
      tab: carrier ? { id: 4, url: 'https://example.test/quote', carrier } : null,
      intake:
        prior === undefined
          ? null
          : { ...t.intake, record: { ...t.intake.record, priorInsurance: prior ? [prior] : [] } },
    });
    t.coordinator.renderSite();
    return state.cards?.carrier ?? null;
  };
  const policy = (/** @type {string} */ carrier, more = {}) => ({
    type: 'Commercial Auto',
    carrier,
    limit: '$1M CSL',
    expiration: '12/31/2026',
    ...more,
  });
  for (const name of ['GEICO', 'Gieco', 'GICO', 'Geico Commercial']) {
    // Red: a card with no tone; it says it is no stop.
    expect(show(geico, policy(name)), name).toMatchObject({
      tone: '',
      role: 'alert',
      title: "The client's current insurance is with GEICO",
      text: 'GEICO may decline or route this quote. Check with the client before going on.',
      notes: ['Filling goes on as usual.'],
    });
  }
  expect(show(progressive, policy('Progresive'))?.title).toBe(
    "The client's current insurance is with Progressive",
  );
  expect(show(progressive, policy('Progressive Commercial'))?.text).toMatch(
    /Progressive may decline or route this quote/,
  );
  // None: the tab on another carrier, another insurer with a similar name, no prior insurance, a
  // blank section, no intake, no carrier page, and AmWINS (a wholesaler, never the current carrier).
  expect([
    show(progressive, policy('GEICO')),
    show(geico, policy('Progressive')),
    show(geico, policy('Gainsco')),
    show(progressive, policy('Protective')),
  ]).toEqual([null, null, null, null]);
  expect(show(geico, { type: null, carrier: 'No GEICO', limit: null, expiration: null })).toBe(
    null,
  );
  expect([
    show(geico, null),
    show(geico, undefined),
    show(null, policy('GEICO')),
    show(amwins, policy('AmWINS')),
  ]).toEqual([null, null, null, null]);
  // TNI, 2026-10-26 (answer to PR question 18): only a commercial auto policy with the carrier; one of
  // no type is said (only a warning), and so is an expired or undated one.
  for (const type of ['Personal Auto', 'General Liability', 'Cargo', 'Other'])
    expect(show(geico, policy('GEICO', { type })), type).toBe(null);
  expect(show(progressive, policy('Progressive', { type: 'Personal Auto' }))).toBe(null);
  for (const more of [{ type: null }, { expiration: '01/31/2026' }, { expiration: null }])
    expect(show(geico, policy('GEICO', more)), JSON.stringify(more)).not.toBe(null);
  await closePanels();

  // Shown as the tab reaches the carrier's page, before any fill, first among the cards, which are
  // above the page's answers; and nothing it says stops anything: fills, follow-ups, the dock and the
  // AI go on as without it.
  /** @param {string} carrier */
  const arrive = async (carrier) => {
    const g = await geicoPanel('Quote & Coverages', {
      record: { priorInsurance: [policy(carrier)] },
    });
    const { mountCards } = await import('../../../sidepanel/panel/cards-view.jsx');
    mountCards(/** @type {HTMLElement} */ (document.getElementById('cards-root')));
    g.state.tab = null;
    await g.tab.refreshTab();
    await settle();
    const cards = [...document.querySelectorAll('#page-view #cards-root .issue')].map(
      (el) => el.querySelector('.issue-title')?.textContent,
    );
    const above = document
      .getElementById('cards-root')
      ?.compareDocumentPosition(/** @type {HTMLElement} */ (document.getElementById('feed-root')));
    g.state.tabSteps.set(4, 'Quote & Coverages');
    g.coordinator.renderSite();
    const { phase, button, title, sub } = g.state.dock ?? {};
    const before = g.fills.length;
    const said = {
      above: above === Node.DOCUMENT_POSITION_FOLLOWING,
      stop: g.reportModel.stopNoteFor(geico, '/quote'),
      stopCard: g.card(),
      state: g.coordinator.stateIssue(),
      current: g.current(),
      dock: [phase, button, title, sub],
      all: await tryAll(g),
    };
    await closePanels();
    return { cards, before, said };
  };
  const without = await arrive('Gainsco');
  const withCard = await arrive('GEICO');
  expect(withCard.cards[0]).toBe("The client's current insurance is with GEICO");
  expect(without.cards).not.toContain("The client's current insurance is with GEICO");
  expect(withCard.before).toBe(0);
  expect(withCard.said).toEqual(without.said);
  expect(withCard.said).toMatchObject({
    above: true,
    stop: null,
    current: true,
    all: { asked: expect.arrayContaining(['fill']), scheduled: true, filling: false },
  });
  expect(withCard.said.all.fills).toBeGreaterThan(1);
  expect(withCard.said.dock.slice(0, 2)).toEqual(['ready', 'fill']);
  // Progressive's stop page stays.
  expect(t.reportModel.stopNoteFor(progressive, 'DeclinationNotice')).toBeTruthy();
});
