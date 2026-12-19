// Exercise the real panel store, recorder and answer guards with a synthetic quote and local kit.
import { afterEach, expect, test, vi } from 'vitest';
import { assistContextKey, collectItems } from '../../src/ai/common.js';
import {
  closePanels,
  eventsLogged,
  gate,
  kitPage,
  openPanel,
  setIntake,
  setTab,
  settle,
} from '../replacement/panel/safety-07-helpers.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await closePanels();
});

const page = '/quote';
const carrier = { id: 'synthetic', name: 'Synthetic', advance: 'Continue' };
const field = {
  key: 'color',
  label: 'Color',
  kind: 'radio',
  section: 'Details',
  options: ['Blue', 'Green'],
  current: 'Blue',
};
const frame = { frameId: 0, documentId: 'doc-0', result: JSON.stringify(['Details', [field]]) };

async function quote() {
  const panel = await openPanel();
  const { core, coordinator, chrome, reportRows, fill } = panel;
  const { state } = core;
  const tabUrl = 'https://synthetic.test/quote';
  setIntake(panel, {});
  setTab(panel, { id: 7, url: tabUrl, carrier });
  const ctx = {
    tabId: 7,
    carrier,
    page,
    tabUrl,
    intake: state.intake,
    contextKey: assistContextKey({}, state.active, carrier.id),
    snapshots: [frame],
  };
  const item = {
    ...field,
    controlKind: 'radio',
    choice: 'Blue',
    autoOk: true,
    applyable: true,
    origin: core.aiAnswerOrigin([frame], field, { ...frame, shown: 'Blue' }),
    snapshotHash: core.snapshotFingerprint([frame]),
    quoteHash: core.aiFingerprint(tabUrl),
  };
  const sig = ['7', page, 'model', 'policy', 'context', 'item', item.quoteHash].join('\n');
  state.aiCache.set(sig, item);
  const pick = state.aiCache.get(sig);
  const row = reportRows.needRecord(item, carrier, page);
  const key = panel.reportModel.currentReportKey();
  state.reportFor = { key, page, tabId: 7, fields: 1, left: 1, list: [row] };
  state.reports.set(key, state.reportFor);
  const kit = {
    answerEdits: () => [],
    decisionSnapshot: vi.fn(async () => frame.result),
    answer: vi.fn(() => [{ key: field.key, label: field.label, ok: true, shown: field.current }]),
    aiBanner: vi.fn(),
    markKey: vi.fn(),
  };
  kitPage(chrome, kit);
  const actions = {
    renderSteps: coordinator.renderSteps,
    scheduleLayout: vi.fn(),
    scheduleAutoFill: vi.fn(),
    runPendingPage: vi.fn(),
    resumeHeldFill: vi.fn(),
  };
  const { guardedApproval } = await import('../../sidepanel/panel/assistant/approval.js');
  const { manualChoice } = await import('../../sidepanel/panel/fill/answer.js');
  const { suggestionCards } = await import('../../sidepanel/panel/assistant/cards.js');
  const applyAi = guardedApproval(actions);
  const manual = manualChoice({ ...actions, settleNeed: reportRows.settleRow });
  const fillPage = vi.fn(async () => {});
  const render = suggestionCards({
    ...actions,
    applyAi,
    tabMaps: coordinator.tabMaps,
    drawRow: fill.drawRow,
    recount: coordinator.recount,
    fillPage,
  });
  const holder = { isConnected: true, say: vi.fn() };
  const show = () => render(holder, [pick], ctx);
  const logged = eventsLogged(panel);
  const decisions = () => logged.filter((e) => e.type === 'ai_decision');
  /** @param {Partial<import('../../types.js').RecorderChange>} [changes] @param {string} [documentId] @param {string} [url] */
  const edit = (changes = {}, documentId = frame.documentId, url = tabUrl) => {
    const sender = { tab: { id: 7, url }, frameId: 0, documentId };
    panel.usage.onRecorderMessage(
      {
        ra: 'usage',
        event: 'field_changes',
        page,
        forms: null,
        changes: [
          {
            ...field,
            q: null,
            combo: false,
            before: 'Blue',
            after: 'Green',
            agent: true,
            ...changes,
          },
        ],
      },
      sender,
    );
  };
  return {
    ...panel,
    state,
    row,
    pick,
    ctx,
    kit,
    actions,
    show,
    fillPage,
    decisions,
    edit,
    logged,
    apply: () => applyAi([pick], ctx, 'auto'),
    manual: () => manual(row, item, 'Blue', ctx),
    dock: () => state.aiDocks.get('7|/quote'),
    needs: () => reportRows.listCounts([row]).needs,
  };
}

for (const method of /** @type {const} */ (['manual', 'apply'])) {
  test(`${method} releases the busy dock and hands a queued page to the original intake`, async () => {
    const h = await quote();
    const revision = h.state.intakeRevision;
    h.kit.decisionSnapshot.mockImplementationOnce(async () => {
      h.state.tab = { ...h.state.tab, url: 'https://synthetic.test/next' };
      h.state.pagePending = { tabId: 7, page: '/next' };
      h.coordinator.renderSteps();
      return frame.result;
    });
    await h[method]();
    expect(h.state.filling).toBe(false);
    expect(h.state.dock.busy).toBe(false);
    expect(h.actions.runPendingPage).toHaveBeenCalledWith(
      expect.objectContaining({ intake: h.ctx.intake, revision }),
    );
    expect(h.kit.answer).not.toHaveBeenCalled();
  });

  test(`${method} never drains the next owner's page or resumes its recorder`, async () => {
    const h = await quote();
    h.kit.decisionSnapshot.mockImplementationOnce(async () => {
      h.state.fillingLock = 'next';
      h.state.pagePending = { tabId: 7, page };
      return frame.result;
    });
    await h[method]();
    expect(h.state.fillingLock).toBe('next');
    expect(h.state.filling).toBe(true);
    expect(h.actions.runPendingPage).not.toHaveBeenCalled();
    expect(h.kit.answer).not.toHaveBeenCalled();
  });

  test(`${method} recovers a failed recorder pause and schedules a pending follow-up`, async () => {
    const h = await quote();
    h.state.autoPending = true;
    vi.spyOn(h.chrome.api.tabs, 'sendMessage').mockImplementationOnce(() => {
      throw new Error('offline');
    });
    await h[method]();
    expect(h.state.fillingLock).toBeNull();
    expect(h.state.filling).toBe(false);
    expect(h.actions.scheduleAutoFill).toHaveBeenCalledWith(page);
    expect(h.kit.answer).not.toHaveBeenCalled();
  });
}

test('a manual pick dismisses its suggestion in the correct telemetry view', async () => {
  const h = await quote();
  h.show();
  await h.manual();
  expect(h.decisions()).toMatchObject([{ decision: 'dismissed', view: 't1' }]);
  expect(h.row.aiCard).toBeNull();
});

for (const rejected of [false, true]) {
  test(`a trusted manual edit settles the ${rejected ? 'rejected' : 'picked'} answer, card and dock`, async () => {
    const h = await quote();
    Object.assign(h.pick, { done: 'auto', rejected });
    h.show();
    expect(h.state.dock.phase).toBe('ai');
    h.edit();
    await settle();
    expect(h.pick.manual).toBe(true);
    expect(h.state.dock.phase).not.toBe('ai');
    expect(h.row.aiCard).toBeNull();
    expect(h.row.head.value).toBe('Green');
    expect(h.needs()).toBe(0);
    expect(h.kit.aiBanner).toHaveBeenCalledWith([]);
    h.show();
    expect(h.row.aiCard).toBeNull();
  });
}

test('an ambiguous, empty or untrusted edit leaves the pending question actionable', async () => {
  const h = await quote();
  Object.assign(h.pick, { done: 'auto' });
  h.show();
  h.edit({}, 'other-doc');
  h.edit({ label: 'Other question' });
  h.edit({ after: '' });
  h.edit({ after: '   ' });
  h.edit({ agent: false });
  await settle();
  expect(h.core.aiDecisionBlocks(h.pick)).toBe(true);
  expect(h.row.settled).toBeNull();
  expect(h.needs()).toBe(1);
  expect(h.row.aiCard.kind).toBe('picked');
  expect(h.state.dock.phase).toBe('ai');
});

test('a panel pick on a replacement document cannot free a different document’s hold', async () => {
  const h = await quote();
  Object.assign(h.pick, { done: 'auto', origin: { ...h.pick.origin, documentId: 'old-doc' } });
  h.show();
  await h.manual();
  expect(h.core.aiDecisionBlocks(h.pick)).toBe(true);
  expect(h.state.dock.phase).toBe('ai');
  expect(h.row.aiCard.kind).toBe('picked');
});

for (const rejected of [false, true]) {
  test(`a card and dock double-click perform just one ${rejected ? 'confirmation' : 'approval'}`, async () => {
    const h = await quote();
    Object.assign(h.pick, { done: 'auto', rejected });
    h.show();
    const click = rejected ? h.row.aiCard.confirm : h.row.aiCard.approve;
    const dock = h.dock();
    await Promise.all([click(), dock.go()]);
    await click();
    expect(h.kit.decisionSnapshot).toHaveBeenCalledTimes(1);
    expect(h.decisions()).toHaveLength(1);
    expect(h.fillPage).toHaveBeenCalledTimes(1);
    expect(h.needs()).toBe(0);
    expect(h.state.dock.phase).not.toBe('ai');
  });
}

test('an approval waiting for a snapshot cannot supersede a manual edit', async () => {
  const h = await quote();
  h.pick.done = 'auto';
  h.show();
  const wait = gate();
  h.kit.decisionSnapshot.mockImplementationOnce(async () => {
    await wait.promise;
    return frame.result;
  });
  const approval = h.dock().go();
  await settle();
  h.edit();
  await settle();
  wait.open();
  await approval;
  expect(h.pick.manual).toBe(true);
  expect(h.pick.approved).toBeFalsy();
  expect(h.decisions()).toEqual([]);
  expect(h.fillPage).not.toHaveBeenCalled();
});

/** @param {Awaited<ReturnType<typeof quote>>} h @param {number} [skip] */
function failWrites(h, skip = 0) {
  const local = h.chrome.api.storage.local;
  const save = local.set;
  return vi.spyOn(local, 'set').mockImplementation(async (values) => {
    if ('aiPendingDecisions' in values && skip-- <= 0) throw new Error('synthetic quota');
    await save(values);
  });
}

test('a failed AI ledger write is logged and the queue recovers on its next write', async () => {
  const h = await quote();
  h.pick.done = 'auto';
  const writes = failWrites(h);
  await h.core.persistAiPending();
  expect(h.state.notes.storage.text).toMatch(/save the AI answers/);
  expect(h.logged.some((e) => e.type === 'client_error')).toBe(true);
  writes.mockRestore();
  await h.core.persistAiPending();
  expect(h.chrome.api.storage.local.data.get('aiPendingDecisions')).toMatchObject([
    { key: field.key },
  ]);
});

test('failure to durably record a hold prevents dispatch and still lets the panel finish', async () => {
  const h = await quote();
  failWrites(h);
  expect(await h.apply()).toBe(false);
  expect(h.kit.answer).not.toHaveBeenCalled();
  expect(h.core.aiDecisionBlocks(h.pick)).toBe(false);
  expect(h.state.filling).toBe(false);
  expect(h.state.notes.storage).toBeTruthy();
});

test('a failed post-dispatch write preserves the hold and a failed review write still refreshes the controls', async () => {
  const h = await quote();
  failWrites(h, 1);
  expect(await h.apply()).toBe(true);
  expect(h.core.aiDecisionBlocks(h.pick)).toBe(true);
  h.show();
  await h.row.aiCard.reject();
  expect(h.row.aiCard.kind).toBe('rejected');
  expect(h.state.dock.busy).toBe(false);
  expect(h.state.notes.storage).toBeTruthy();
});

test('a late Guardian audit for the same page cannot replace a more recent result', async () => {
  const h = await quote();
  const providers = await import('../../src/ai/providers.js');
  const { runGuardian } = await import('../../sidepanel/panel/assistant/guardian.js');
  const late = gate();
  const audit = vi.spyOn(providers, 'auditQuote').mockImplementation(async () => {
    await late.promise;
    return { findings: [{ code: 'test', category: 'field', msg: 'Old warning' }] };
  });
  const frames = [{ filled: [{ ...field, shown: 'Green' }] }];
  const run = () => runGuardian(frames, h.ctx, { on: true, decisionsReady: true }, null);
  const first = run();
  await settle();
  expect(audit).toHaveBeenCalledOnce();
  audit.mockResolvedValueOnce({ clean: true, findings: [] });
  await run();
  late.open();
  await first;
  expect(document.querySelector('.guardian-holder')).toBeNull();
});

test('the wired Change answer action drains the queue and redraws the dock even on a refused pick', async () => {
  const h = await quote();
  const row = h.reportRows.answerRecord({ key: field.key, field: field.label, value: 'Green' });
  row.change = { x: h.row.x };
  h.state.reportFor.list = [row];
  h.kit.answer.mockImplementationOnce(() => {
    h.state.pagePending = { tabId: 7, page };
    h.coordinator.renderSteps();
    return [];
  });
  await h.fill.rowActs.pickRow(row, 'Blue', h.ctx);
  expect(h.kit.answer).toHaveBeenCalledOnce();
  expect(h.state.pagePending).toBeNull();
  expect(h.state.dock.busy).toBe(false);
  expect(row.note.bad).toBe(true);
});

test('a stale recorder URL cannot free a hold for a different quote in the same tab', async () => {
  const h = await quote();
  h.pick.done = 'auto';
  h.show();
  h.edit({}, frame.documentId, 'https://synthetic.test/quote?client=other');
  await settle();
  expect(h.core.aiDecisionBlocks(h.pick)).toBe(true);
  expect(h.row.settled).toBeNull();
});

test('an edited choice never gets the AI mark back on a later fill or a banner on a different page', async () => {
  const h = await quote();
  Object.assign(h.pick, { done: 'auto', contextKey: h.ctx.contextKey });
  h.show();
  h.edit();
  await settle();
  await h.assistant.remarkAi(h.ctx);
  expect(h.kit.markKey).not.toHaveBeenCalled();
  h.kit.aiBanner.mockClear();
  h.state.tab = { ...h.state.tab, url: 'https://synthetic.test/replaced' };
  await h.assistant.syncAiBanner(h.ctx);
  expect(h.kit.aiBanner).not.toHaveBeenCalled();
});

test('an ambiguous AI response after dispatch keeps a conservative review hold', async () => {
  const h = await quote();
  h.kit.answer.mockReturnValueOnce([]);
  await h.apply();
  expect(h.core.aiDecisionBlocks(h.pick)).toBe(true);
  expect(h.pick.unconfirmed).toBe(true);
  h.show();
  expect(h.row.aiCard.kind).toBe('unconfirmed');
});

test('a cached automatic review survives quota failures and exits its waiting state', async () => {
  const h = await quote();
  const { PROVIDERS } = await import('../../src/ai/providers.js');
  await h.usageLog.saveSettings({ aiOn: true, lunaAuto: true });
  const cfg = await h.assistant.aiSettings();
  const frames = [{ unknown: [h.row.x] }];
  const [item] = collectItems(frames).items;
  expect(item).toBeTruthy();
  const key = h.core.aiCacheSignature({
    tabId: 7,
    page,
    model: cfg.model,
    policy: PROVIDERS[cfg.provider].policy,
    contextHash: h.core.aiFingerprint(h.ctx.contextKey),
    itemHash: h.core.aiItemFingerprint(item),
    quoteHash: h.pick.quoteHash,
  });
  h.state.aiCache = new Map([[key, h.pick]]);
  failWrites(h, 1);
  await h.assistant.runAssist(frames, h.ctx);
  expect(h.kit.answer).toHaveBeenCalledOnce();
  expect(h.state.dock.busy).toBe(false);
  expect(h.row.aiCard.kind).toBe('picked');
  expect(h.state.dock.phase).toBe('ai');
  expect(document.querySelector('.ai-holder')?.textContent).not.toContain('Asking');
});

test('a transient read error keeps the pending approval retryable on its own row', async () => {
  const h = await quote();
  h.pick.done = 'auto';
  h.show();
  h.kit.decisionSnapshot.mockRejectedValueOnce(new Error('page unavailable'));
  await h.row.aiCard.approve();
  expect(h.core.aiDecisionBlocks(h.pick)).toBe(true);
  expect(h.row.pending).toBe(true);
  await h.row.aiCard.approve();
  expect(h.pick.approved).toBe(true);
  expect(h.fillPage).toHaveBeenCalledOnce();
});

test('the remaining rejected choice is the only one confirmed after another is corrected manually', async () => {
  const h = await quote();
  h.pick.done = 'auto';
  const other = { ...field, key: 'size', label: 'Size' };
  const snapshot = { ...frame, result: JSON.stringify(['Details', [other, field]]) };
  const second = {
    ...h.pick,
    ...other,
    rejected: true,
    origin: h.core.aiAnswerOrigin([snapshot], other, { ...snapshot, shown: other.current }),
  };
  h.state.aiCache.set('7\n/quote\nmodel\npolicy\ncontext\nother', second);
  const row = h.reportRows.needRecord(second, carrier, page);
  h.state.reportFor.list.push(row);
  h.kit.decisionSnapshot.mockResolvedValue(snapshot.result);
  h.show();
  h.edit();
  await settle();
  expect(h.row.aiCard).toBeNull();
  expect(h.state.dock.phase).toBe('ai');
  await h.dock().go();
  expect(h.decisions()).toMatchObject([{ decision: 'rejected_confirmed', label: 'Size' }]);
  expect(h.state.dock.phase).not.toBe('ai');
  expect(h.reportRows.listCounts(h.state.reportFor.list).needs).toBe(0);
  expect(h.fillPage).not.toHaveBeenCalled();
});

test('a pending hold protects its row before the card is mounted', async () => {
  const h = await quote();
  h.pick.done = 'auto';
  h.edit({}, 'other-doc');
  await settle();
  expect(h.row.settled).toBeNull();
  h.show();
  expect(h.row.aiCard.kind).toBe('picked');
  expect(h.needs()).toBe(1);
});

test('a late rejection cannot supersede another click or emit duplicate telemetry', async () => {
  const h = await quote();
  h.pick.done = 'auto';
  h.show();
  const old = h.row.aiCard;
  await Promise.all([old.reject(), old.reject(), old.approve()]);
  expect(h.decisions()).toMatchObject([{ decision: 'rejected' }]);
  expect(h.kit.markKey).toHaveBeenCalledOnce();
  expect(h.row.aiCard.kind).toBe('rejected');
  expect(h.core.aiDecisionBlocks(h.pick)).toBe(true);
});

test('a fill retries a failed retirement even when the old hold has left memory', async () => {
  const h = await quote();
  h.pick.done = 'auto';
  await h.core.persistAiPending();
  const tabUrl = 'https://synthetic.test/next';
  setTab(h, { id: 7, url: tabUrl, carrier });
  const ctx = { tabId: 7, tabUrl, intake: h.state.intake, carrier };
  const writes = failWrites(h);
  // Refresh may proceed after a logged storage failure. The fill must wait for a durable write.
  await h.core.retireAiOrigins(ctx);
  expect(h.state.aiCache.size).toBe(0);
  expect(h.state.notes.storage.text).toMatch(/save the AI answers/);
  h.state.filling = true;
  await expect(h.core.retireAiOrigins(ctx)).rejects.toThrow('synthetic quota');
  writes.mockRestore();
  await h.core.retireAiOrigins(ctx);
  expect(h.chrome.api.storage.local.data.get('aiPendingDecisions')).toEqual([]);
});

for (const method of ['manual', 'approval']) {
  test.each(['throw', 'reject'])(`${method} accepts the original callbacks and logs a recorder resume failure (%s)`, async (mode) => {
    const h = await quote();
    const { guardedApproval } = await import('../../sidepanel/panel/assistant/approval.js');
    const { manualChoice } = await import('../../sidepanel/panel/fill/answer.js');
    const { scheduleAutoFill, scheduleLayout, resumeHeldFill, renderSteps } = h.actions;
    const actions = { scheduleAutoFill, scheduleLayout, resumeHeldFill };
    const manual = manualChoice({ ...actions, renderSteps, settleNeed: h.reportRows.settleRow });
    const apply = guardedApproval(actions);
    const send = h.chrome.api.tabs.sendMessage;
    vi.spyOn(h.chrome.api.tabs, 'sendMessage').mockImplementation((tabId, message) => {
      if (/** @type {{cmd?: string}} */ (message).cmd === 'resume') {
        const error = new Error('lost recorder');
        if (mode === 'reject') return Promise.reject(error);
        throw error;
      }
      return send(tabId, message);
    });
    h.state.pagePending = { tabId: 7, page };
    if (method === 'manual') await manual(h.row, h.pick, 'Blue', h.ctx);
    else await apply([h.pick], h.ctx, 'auto');
    expect(h.state.filling).toBe(false);
    expect(h.state.fillingLock).toBeNull();
    expect(h.logged.some(e => e.type === 'client_error')).toBe(true);
  });
}

test.each(['approve', 'confirm'])('an intake correction during %s invalidates the read but allows a fresh review', async method => {
  const h = await quote();
  Object.assign(h.pick, { done: 'auto', unconfirmed: method === 'confirm' });
  h.show();
  const pending = gate();
  h.kit.decisionSnapshot.mockImplementationOnce(async () => {
    await pending.promise;
    return frame.result;
  });
  const work = h.row.aiCard[method]();
  await settle();
  expect(h.kit.decisionSnapshot).toHaveBeenCalledOnce();
  h.state.intake.record.applicant = { name: 'Changed' };
  h.coordinator.intakeEdited();
  pending.open();
  await work;
  expect(h.core.aiDecisionBlocks(h.pick)).toBe(true);
  expect(h.decisions()).toEqual([]);
  expect(h.fillPage).not.toHaveBeenCalled();
  await h.dock().go();
  expect(h.core.aiDecisionBlocks(h.pick)).toBe(false);
});

test('turning off suggestions still gives the new report its own working review controls', async () => {
  const h = await quote();
  await h.usageLog.saveSettings({ aiOn: true });
  h.pick.done = 'auto';
  h.show();
  const old = h.dock();
  const report = h.state.reportFor;
  Object.assign(h.kit, { fill: () => ({
    fields: 1, filled: [], kept: [], failed: [], leftRequired: [], noData: [],
    unknown: [{ ...field, controlKind: 'radio' }], actions: [], protectedKeys: [], halted: false,
  }) });
  await h.usageLog.saveSettings({ aiOn: false });
  await h.fill.fillPage();
  await settle(40);
  expect(h.state.reportFor).not.toBe(report);
  expect(h.state.dock.button).toBe('ai-approve');
  await old.go();
  expect(h.pick.approved).toBeFalsy();
  await h.dock().go();
  expect(h.pick.approved).toBe(true);
  expect(h.decisions()).toMatchObject([{ decision: 'approved' }]);
});

test('an answer interrupted after writing stays held on disk until explicitly confirmed', async () => {
  const h = await quote();
  h.pick.choice = 'Green';
  h.kit.decisionSnapshot.mockResolvedValueOnce(frame.result)
    .mockResolvedValue(JSON.stringify(['Details', [{ ...field, current: 'Green' }]]));
  const interrupted = { key: field.key, label: field.label, ok: false, shown: null, code: 'answer.unconfirmed' };
  h.kit.answer.mockReturnValueOnce([interrupted]);
  await h.apply();
  expect(h.core.aiDecisionBlocks(h.pick)).toBe(true);
  expect(h.chrome.api.storage.local.data.get('aiPendingDecisions')).toMatchObject([
    { key: field.key, done: 'auto', unconfirmed: true },
  ]);
  h.show();
  expect(h.row.aiCard.kind).toBe('unconfirmed');
  await h.row.aiCard.confirm();
  expect(h.core.aiDecisionBlocks(h.pick)).toBe(false);
});
