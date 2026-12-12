// Replaces test/sidepanel-safety.test.mjs lines 11946–13514: the quote done and its chime, NTL checks, AI settings, the developer recording, typed edits in the usage log.
import fs from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import { layoutTransitions } from '../../../scripts/lib/transitions.mjs';
import { DEFAULT_MODEL } from '../../../src/ai/luna.js';
import { PROVIDERS } from '../../../src/ai/providers.js';
import { amwins } from '../../../src/carriers/amwins.js';
import { geico } from '../../../src/carriers/geico.js';
import { progressive } from '../../../src/carriers/progressive.js';
import { NTL_FORM_MESSAGE, NTL_PRIMARY_MESSAGE, ntlCheckMessage } from '../../../src/normalize.js';
import { unitExtraRowsItem, unitMissingItem } from '../../../src/units.js';
import { makeChrome } from './chrome-fake.js';
import { eventsOf, loadPanel, panelStylesheet, put } from './harness.js';
import {
  QUIET_KIT,
  carrierOf,
  closePanels,
  control,
  fakeAudio,
  fakeDownloads,
  fakeFileSystem,
  fakePage,
  fakeTones,
  flush,
  framesOf,
  intakeOf,
  leftRecording,
  message,
  openPanel,
  pdfFile,
  plain,
  quotePanel,
  quoteTab,
  recordOf,
  recordedOn,
  textsIn,
  withSettings,
} from './safety-09-helpers.js';

afterEach(async () => {
  await closePanels();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// GEICO's quote: one address holds every step.
const GEICO_QUOTE = 'https://sales.geico.com/quote';
// The carrier's Continue, on the page the tests are on.
const CONTINUES = {
  id: 'progressive',
  name: 'Progressive',
  advance: { text: 'Continue', pages: ['Quote'] },
};

// Review of PR #170 (Cursor and Claude): with only buttons left to click and Let me look before Continue
// on, the dock said Continue would click them and then the page's Continue, though the fill holds
// Continue for Looks right; and that a button it can't click says why in its row, a row the report
// never draws (buttons waiting on others aren't listed). It says what the fill does.
test('Buttons left to click says Looks right comes after with Let me look on, and promises no row the report lacks', async () => {
  const { core, fill, coordinator, state } = await quotePanel({
    carrier: CONTINUES,
    switches: { autoAdvance: true, autoFollowUps: true, checkBeforeContinue: true },
  });
  const answer = (/** @type {string} */ key) => ({ key, label: key, shown: 'Yes' });
  fill.renderReport(
    framesOf({
      fields: 3,
      filled: ['a', 'b', 'c'].map(answer),
      blocked: [{ id: 'one' }, { id: 'two' }],
    }),
  );
  const held = core.state.dock;
  expect([held.phase, held.title, held.button, held.label, held.go, held.alt]).toEqual([
    'waiting',
    'Buttons left to click',
    'fill',
    'Click them for me',
    'continue',
    'fill-again',
  ]);
  expect(held.sub).toBe('Then check the answers and click Looks right.');
  state.switches = { ...state.switches, checkBeforeContinue: false };
  coordinator.renderDock();
  const goes = core.state.dock;
  expect([goes.button, goes.label, goes.go]).toEqual(['fill', 'Continue', 'continue']);
  expect(goes.sub).toBe(
    'Continue clicks the ones it can in turn, and the page’s Continue once none is left.',
  );
  // The report lists the answers only: no row for a button waiting on another.
  expect(
    state.reportFor.list.map((/** @type {{ type: string, label: string }} */ r) => [
      r.type,
      r.label,
    ]),
  ).toEqual([
    ['answer', 'a'],
    ['answer', 'b'],
    ['answer', 'c'],
  ]);
});

// Review of #454 (CodeRabbit): a fill that read fields and stopped short with nothing left gave This
// page a done bar and "n filled"; a halted fill is never done there.
test('This page never says a halted fill is done, nor one still waiting on the agent, and a stop screen comes first', async () => {
  const carrier = {
    id: 'progressive',
    name: 'Progressive',
    stopButtons: { 'USDOT stop': { note: 'Yours from here.' } },
  };
  const { core, fill, coordinator, state } = await quotePanel({ carrier });
  // What This page's tab says of a fill that put four answers in, and what else its report says.
  const tab = (
    /** @type {Record<string, unknown>} */ report = {},
    /** @type {() => void} */ meanwhile = () => {},
  ) => {
    fill.renderReport(
      framesOf({
        fields: 4,
        filled: ['a', 'b', 'c', 'd'].map((key) => ({ key, label: key, shown: 'Yes' })),
        ...report,
      }),
    );
    meanwhile();
    coordinator.renderSteps();
    const { tone, note } = core.state.steps.fill;
    return { tone, note };
  };
  expect(tab()).toEqual({ tone: 'done', note: '4 filled' });
  expect(tab({ halted: true })).toEqual({ tone: 'warn', note: 'Filling stopped' });
  // Stop pressed during Continue's wait: the report is both advanced and halted (the second review).
  expect(tab({ advanced: 'Continue', halted: true })).toEqual({
    tone: 'warn',
    note: 'Continued · filling stopped',
  });
  expect(tab({ advanced: 'Continue' })).toEqual({ tone: 'done', note: 'Continued' });
  // Still waiting on the agent, as the dock says (CodeRabbit on #454).
  const picks = () => {
    for (const key of ['p', 'q'])
      state.aiCache.set(`7\nQuote\n${key}`, { key, label: key, choice: 'No', done: 'auto' });
  };
  expect(tab({}, picks)).toEqual({ tone: 'active', note: '2 AI picks to approve' });
  state.aiCache.clear();
  expect(tab({ blocked: [{ id: 'one' }, { id: 'two' }] })).toEqual({
    tone: 'active',
    note: 'Buttons left to click',
  });
  expect(tab({ held: 'check' })).toEqual({ tone: 'active', note: 'Check, then Looks right' });
  expect(tab({ noData: [{ key: 'n', label: 'Garaging', note: 'Not on the intake.' }] })).toEqual({
    tone: 'active',
    note: '1 needs you',
  });
  // A stop screen on a step an earlier fill reported on (GEICO's USDOT or referral stop).
  expect(tab({}, () => state.stopScreens.set(7, { page: 'Quote', name: 'USDOT stop' }))).toEqual({
    tone: 'bad',
    note: 'Stopped',
  });
});

// A quote whose finishing action is on a step of a one-address application, as GEICO's Print Quote Proposal.
const PRINTS_ON_STEP = {
  id: 'geico',
  name: 'GEICO',
  finishedBy: 'printProposal',
  actions: [{ id: 'printProposal', steps: ['Quote & Coverages'] }],
  layoutSteps: ['Vehicles', 'Quote & Coverages'],
};

// Review of PR #170 (Claude): "Quote done" over a fill that halted (its list says "Filling stopped"),
// and over a report that found no questions, where the strip said "After the fill"; and the finishing
// action's `page` or `steps` read as one name only (CarrierAction: a name or a list).
test('a halted fill, or a report without questions, is not "Quote done"; the action\'s page or steps may be a name or a list', async () => {
  const { reportModel, fill, state } = await quotePanel({
    carrier: PRINTS_ON_STEP,
    url: 'https://gateway.example/quote',
  });
  state.doneActions = new Set(['printProposal']);
  state.tabSteps.set(7, 'Quote & Coverages');
  const geicoLike = carrierOf(PRINTS_ON_STEP);
  const report = { fields: 12, filled: 12, left: 0, waiting: 0 };
  expect(reportModel.quoteFinished(geicoLike, report)).toBe(true);
  expect(reportModel.quoteFinished(geicoLike, { ...report, halted: true }), 'the fill halted').toBe(
    false,
  );
  expect(
    reportModel.quoteFinished(geicoLike, { notice: 'No questions found on this page.' }),
    'no questions found',
  ).toBe(false);
  const done = new Set(['print']);
  const pages = carrierOf({
    finishedBy: 'print',
    actions: [{ id: 'print', page: ['CoveragesRates', 'Rates'] }],
  });
  expect(
    reportModel.quoteFinished(pages, report, 'Rates', undefined, done),
    'one of its pages',
  ).toBe(true);
  expect(reportModel.quoteFinished(pages, report, 'Drivers', undefined, done)).toBe(false);
  const named = carrierOf({
    finishedBy: 'print',
    actions: [{ id: 'print', steps: 'Quote & Coverages' }],
    layoutSteps: ['Quote', 'Quote & Coverages'],
  });
  expect(
    reportModel.quoteFinished(named, report, 'quote', 'Quote & Coverages', done),
    'its step, named alone',
  ).toBe(true);
  expect(
    reportModel.quoteFinished(named, report, 'quote', 'Quote', done),
    'a step whose name is part of its name is another',
  ).toBe(false);
  // The report says the fill halted (renderReport).
  const frame = {
    fields: 3,
    filled: [{ key: 'k1', label: 'Liability', shown: '$1M', path: 'coverage.liability' }],
  };
  fill.renderReport(framesOf({ ...frame, halted: true, reason: 'the agent interrupted filling' }));
  expect(state.reportFor.halted).toBe(true);
  fill.renderReport(framesOf(frame));
  expect(state.reportFor.halted).toBe(false);
});

// Review of PR #170 (Claude): after the print, Fill this page again on Quote & Coverages that put an
// answer in (a limit the agent corrected in client details; GEICO's replaceChoices) clicked neither
// Recalculate (once a quote) nor Print Quote Proposal again, and the dock said the printed proposal was
// the quote. A fill on the finishing step that puts an answer in, or keeps an edit the agent made during
// it, without clicking the action, marks it changed; the fill that clicks it lifts the mark.
test('a fill that changes the finishing step after the print marks the quote changed; the fill that prints lifts it', async () => {
  const { coordinator, state } = await quotePanel({
    carrier: PRINTS_ON_STEP,
    url: 'https://gateway.example/quote',
    switches: { finishSound: false },
  });
  const fill = (extra = {}) =>
    coordinator.rememberFill(framesOf({ fields: 12, stepKey: 'Quote & Coverages', ...extra }));
  const answer = { key: 'k1', path: 'coverage.liability', shown: '$1M' };
  state.doneActions = new Set(['recalculate', 'printProposal']);
  fill();
  expect([...state.doneActions], 'nothing put in: the printed quote stands').toEqual([
    'recalculate',
    'printProposal',
  ]);
  fill({ filled: [answer], stepKey: 'Vehicles' });
  expect([...state.doneActions], 'another step').toEqual(['recalculate', 'printProposal']);
  fill({ filled: [answer] });
  expect(state.doneActions.has('printProposal:changed'), 'an answer put in after the print').toBe(
    true,
  );
  fill({ filled: [answer], actions: [{ id: 'printProposal' }] });
  expect(state.doneActions.has('printProposal:changed'), 'printed again: lifted').toBe(false);
  fill({ protectedKeys: ['k2'] });
  expect(state.doneActions.has('printProposal:changed'), "the agent's edit during the fill").toBe(
    true,
  );
});

const PRINT = { id: 'print', text: 'Print, Email, Fax' };
// Progressive as the print tests use it: Print, Email, Fax on the page in front ends the quote.
const PRINTS_HERE = {
  id: 'progressive',
  name: 'Progressive',
  finishedBy: 'print',
  actions: [{ id: 'print', page: 'Quote' }],
};
const HAZMAT = {
  key: 'k1',
  label: 'Hauls hazardous materials',
  section: 'Operations',
  kind: 'radio',
  options: ['Yes', 'No'],
  current: 'Yes',
};

// Review of PR #170 (Claude): the agent's pick from the panel (Change answer, an item's choices) goes in
// with the recorder paused, so no field_changes came and "Quote done" outlived a limit changed after the
// print. A pick that went in marks the finishing step changed, as the agent's change on the page does.
test("the agent's pick from the panel marks the quote changed after its finishing action, as a change on the page does", async () => {
  const { fill, state, page, carrier } = await quotePanel({ carrier: PRINTS_HERE });
  page.kit = {
    answerEdits: () => [],
    decisionSnapshot: () => JSON.stringify(['Operations', [HAZMAT]]),
    answer: () => [{ key: 'k1', ok: false, reason: 'the page did not keep the answer' }],
  };
  state.doneActions = new Set(['print']);
  fill.renderReport(
    framesOf({ fields: 1, filled: [{ key: 'k1', label: HAZMAT.label, shown: 'Yes' }] }),
  );
  const said = () => [
    state.steps.fill.note,
    state.dock.phase,
    state.doneActions.has('print:changed'),
  ];
  expect(said()).toEqual(['Quote done', 'finished', false]);
  const [row] = state.reportFor.list;
  const pick = async () => {
    await fill.rowActs.changeRow(row, { tabId: 7, page: 'Quote', carrier });
    await fill.rowActs.pickRow(row, 'No', { tabId: 7, page: 'Quote', carrier });
  };
  // One the page didn't take changes nothing.
  await pick();
  expect(row.note.text).toBe(
    'The page didn’t take it (the page did not keep the answer). Answer it on the page.',
  );
  expect(said()).toEqual(['Quote done', 'finished', false]);
  row.change = null;
  page.kit = { ...page.kit, answer: () => [{ key: 'k1', ok: true, shown: 'No' }] };
  await pick();
  // Marked on this tab, for its carrier's finishing action, and said at once on the tab and the dock.
  expect(row.note.text).toBe('✓ Put in for you. No fill changes it now.');
  expect(said()).toEqual(['1 filled', 'ready-continue', true]);
});

// A question the assistant answered before (as it keeps Luna's answers: nothing is asked of the
// network) for the page in front, and the fill's frames that left it.
async function answeredBefore(
  /** @type {Awaited<ReturnType<typeof quotePanel>>} */ { core, state, carrier },
  /** @type {Record<string, unknown>} */ question,
  /** @type {string} */ choice,
) {
  const { assistContextKey, collectItems } = await import('../../../src/ai/common.js');
  const pick = /** @type {Record<string, unknown>} */ ({
    ...question,
    choice,
    autoOk: true,
    applyable: true,
    tip: '',
    checks: [],
  });
  const frames = framesOf({ fields: 1, unknown: [question] });
  const contextHash = core.aiFingerprint(
    assistContextKey(state.intake.record, state.active, carrier.id),
  );
  for (const item of collectItems(frames).items) {
    state.aiCache.set(
      core.aiCacheSignature({
        tabId: 7,
        page: 'Quote',
        model: DEFAULT_MODEL,
        policy: PROVIDERS.luna.policy,
        contextHash,
        itemHash: core.aiItemFingerprint(item),
        quoteHash: core.aiFingerprint(state.tab.url),
      }),
      pick,
    );
  }
  return { pick, frames };
}

// The same for an AI pick put in on the page (applyAi): it is on the page, approved or not.
test('an AI pick put in on the page marks the quote changed after its finishing action', async () => {
  const panel = await quotePanel({ carrier: PRINTS_HERE });
  const { assistant, fill, state, page, usageLog, carrier } = panel;
  await usageLog.saveSettings({ lunaAuto: true });
  const question = {
    key: 'choice',
    label: 'Choice',
    controlKind: 'radio',
    options: ['Yes', 'No'],
    current: '',
  };
  let current = '';
  page.kit = {
    answerEdits: () => [],
    markKey: () => undefined,
    aiBanner: () => undefined,
    decisionSnapshot: () =>
      JSON.stringify([
        'Quote',
        [{ key: 'choice', label: 'Choice', options: ['Yes', 'No'], current }],
      ]),
    answer: () => {
      current = 'No';
      return [{ key: 'choice', label: 'Choice', ok: true, shown: 'No' }];
    },
  };
  const { pick, frames } = await answeredBefore(panel, question, 'No');
  state.doneActions = new Set(['print']);
  fill.renderReport(frames);
  await assistant.runAssist(frames, { tabId: 7, page: 'Quote', carrier });
  expect([pick.done, pick.error, current]).toEqual(['auto', null, 'No']);
  expect([...state.doneActions]).toEqual(['print', 'print:changed']);
});

// Review of PR #170 (Claude): once marked changed, "Quote done" never came back on GEICO: the fill never
// clicks Print Quote Proposal again (done once a quote), and the agent's own click of it, after their
// Recalculate, left the mark. The agent's click of the finishing action lifts it, as a fill's does.
test("the agent's own click of the finishing action lifts the changed mark", async () => {
  const { usage, fill, state } = await quotePanel({ carrier: geico, url: GEICO_QUOTE });
  const heard = fakeAudio();
  const click = (/** @type {string} */ text) =>
    usage.onRecorderMessage(
      message({
        ra: 'usage',
        event: 'agent_click',
        page: '/quote',
        step: 'Quote & Coverages',
        text,
      }),
      { tab: { id: 7 }, frameId: 0 },
    );
  state.tabSteps.set(7, 'Quote & Coverages');
  state.doneActions = new Set(['recalculate', 'printProposal', 'printProposal:changed']);
  fill.renderReport(
    framesOf({
      fields: 12,
      stepKey: 'Quote & Coverages',
      filled: [{ key: 'k1', label: 'Liability', shown: '$1M' }],
    }),
  );
  const said = () => [state.steps.fill.note, state.dock.phase];
  expect(said()[0]).not.toBe('Quote done');
  click('Print Quote Proposal');
  expect([...state.doneActions]).toEqual(['recalculate', 'printProposal']);
  expect(said(), 'lifted, and the strip and the dock say so').toEqual(['Quote done', 'finished']);
  // The agent's own click of the finishing action is the quote done: the chime (noteQuoteDone).
  expect(heard.played.length).toBe(1);
  state.doneActions.delete('recalculate');
  click('Recalculate');
  expect(heard.played.length, "another helper of the agent's: no chime").toBe(1);
});

// Progressive's quote ends, for the fill, at Print, Email, Fax on Rates (its `print` helper, clicked
// after the bill plan): the print page it opens is the agent's. Review page says Quote done there, and
// the dock says what was clicked (`finishedSaid`), not GEICO's printed proposal.
test("Progressive's quote is done at Print, Email, Fax, and the dock says so in its own words", async () => {
  expect(progressive.finishedBy).toBe('print');
  expect(
    progressive.actions.some((a) => a.id === 'print' && a.page === 'CoveragesRates'),
    'the helper on Rates',
  ).toBe(true);
  // Clicked by the fill or by the agent (agentHelperDone): the words say neither (the review of PR #171).
  expect(progressive.finishedSaid).toBe('Print, Email, Fax was clicked');
  const filled = [{ key: 'k1', label: 'Liability', shown: '$1M' }];
  const prog = await quotePanel({ carrier: progressive, url: quoteTab(7, 'CoveragesRates').url });
  prog.state.doneActions = new Set(['print']);
  prog.fill.renderReport(framesOf({ fields: 12, filled }));
  const { phase, eyebrow, title, sub } = prog.state.dock;
  expect([phase, eyebrow, title, sub]).toEqual([
    'finished',
    'Quote done',
    'Print, Email, Fax was clicked',
    'This is where TNI stops on Progressive.',
  ]);
  expect(prog.state.steps.fill.note).toBe('Quote done');
  const g = await quotePanel({ carrier: geico, url: GEICO_QUOTE });
  g.state.doneActions = new Set(['printProposal']);
  g.fill.renderReport(framesOf({ fields: 12, stepKey: 'Quote & Coverages', filled }));
  expect([g.state.dock.phase, g.state.dock.title], 'GEICO as before').toEqual([
    'finished',
    'The quote proposal is printed',
  ]);
});

// The maintainer, 2026-10-25: on AmWINS the quote is done at the declaration ("I declare …") at the
// end of Underwriting; the agent ticks it and clicks Submit. No button ends it for the fill, so its
// end is a step (`finishedAt`): a fill there that leaves the agent nothing but the declaration. Then
// the strip says Quote done, the dock says the declaration and Submit are the agent's, and the quote
// chimes once. The declaration stays unticked and Submit unclicked.
const DECLARATION = {
  name: 'Declaration',
  key: 'accept',
  label: 'I declare that the information provided is true',
  source: 'attestation',
  note: 'The declaration is yours to confirm; never ticked. Then Submit (yours too).',
};
const AMWINS_APP = 'https://amwins.example/application/businessauto';
test("AmWINS's quote is done at the declaration: Underwriting with nothing else left", async () => {
  expect(amwins.finishedBy, 'no button ends it').toBe(undefined);
  expect(plain(amwins.finishedAt)).toEqual({
    id: 'declaration',
    steps: ['Underwriting'],
    left: ['Declaration'],
    said: 'Tick the declaration, then click Submit',
    sub: '',
  });
  expect(
    amwins.rules.some(
      (r) =>
        r.selector === '#accept' &&
        r.name === 'Declaration' &&
        r.source === 'attestation' &&
        !('value' in r),
    ),
    'the declaration is still never filled',
  ).toBe(true);
  const { reportModel, fill, state } = await quotePanel({ carrier: amwins, url: AMWINS_APP });
  state.tabSteps.set(7, 'Underwriting');
  const report = { fields: 30, filled: 29, left: 1, otherLeft: 0, waiting: 0 };
  expect(reportModel.quoteFinished(amwins, report), 'only the declaration left').toBe(true);
  expect(
    reportModel.quoteFinished(amwins, { ...report, left: 0 }),
    'the agent ticked it: still done',
  ).toBe(true);
  expect(
    reportModel.quoteFinished(amwins, { ...report, left: 2, otherLeft: 1 }),
    'another question left for the agent',
  ).toBe(false);
  expect(
    reportModel.quoteFinished(amwins, { ...report, waiting: 1 }),
    'a button left to click',
  ).toBe(false);
  expect(
    reportModel.quoteFinished(amwins, { ...report, halted: true }),
    'a fill stopped short',
  ).toBe(false);
  expect(reportModel.quoteFinished(amwins, { ...report, fields: 0 }), 'no questions found').toBe(
    false,
  );
  expect(reportModel.quoteFinished(amwins, report, 'app', 'Coverages'), 'another step').toBe(false);
  // The dock: the declaration and Submit are the agent's.
  fill.renderReport(
    framesOf({
      fields: 30,
      stepKey: 'Underwriting',
      filled: [{ key: 'k1', label: 'Prior losses', shown: 'No' }],
      noData: [DECLARATION],
    }),
  );
  const word = state.dock;
  expect([word.phase, word.eyebrow, word.title, word.sub, word.button ?? null, word.alt]).toEqual([
    'finished',
    'Quote done',
    'Tick the declaration, then click Submit',
    '',
    'dock-summary',
    'fill-again',
  ]);
});

test('what is left besides the declaration is counted with the report, and again as the agent answers', async () => {
  // renderReport keeps the count of items other than the finishing step's own (otherLeft), and
  // the declaration's row is marked (`finish`) so recount keeps that count as the agent answers.
  const { reportModel, reportRows, coordinator, fill, state } = await quotePanel({
    carrier: amwins,
    url: AMWINS_APP,
  });
  fill.renderReport(
    framesOf({
      fields: 30,
      stepKey: 'Underwriting',
      noData: [DECLARATION, { name: 'Marital status', key: 'marital', label: 'Marital status' }],
    }),
  );
  const entry = state.reportFor;
  expect([entry.left, entry.otherLeft]).toEqual([2, 1]);
  const rows = entry.list.filter((/** @type {{ type: string }} */ r) => r.type === 'need');
  expect(
    rows.map((/** @type {{ key: string, finish: boolean }} */ r) => [r.key, r.finish]),
  ).toEqual([
    ['accept', true],
    ['marital', false],
  ]);
  expect(state.dock.phase).toBe('needs');
  rows[1].settled = 'answered';
  coordinator.recount();
  expect([entry.left, entry.otherLeft]).toEqual([1, 0]);
  expect(state.dock.phase, 'only the declaration is left: the quote is done').toBe('finished');
  // The same counts, from the rows themselves.
  const declaration = reportRows.needRecord(DECLARATION, amwins, 'Underwriting');
  const marital = reportRows.needRecord(
    { name: 'Marital status', key: 'marital' },
    amwins,
    'Underwriting',
  );
  expect([declaration.finish, marital.finish]).toEqual([true, false]);
  expect(reportRows.leftOf([declaration, marital])).toEqual({ left: 2, otherLeft: 1 });
  marital.settled = 'answered';
  expect(reportRows.leftOf([declaration, marital])).toEqual({ left: 1, otherLeft: 0 });
  expect(reportModel.finishLeftOk(amwins, DECLARATION)).toBe(true);
  expect(reportModel.finishLeftOk(amwins, { name: 'Marital status' })).toBe(false);
  expect(reportModel.finishLeftOk(geico, DECLARATION), 'only where the carrier names it').toBe(
    false,
  );
});

// The review of PR #173: the tab's step is the last one it saw (tabSteps), so on the start page of
// the next quote in the same tab it still reads Underwriting. Only a report whose own fill read
// Underwriting is the quote done, as for the chime (rememberFill).
test("AmWINS's quote is done on a fill of Underwriting, not on the start page with the tab's step left there", async () => {
  const start = 'https://amwins.example/commerciallines';
  const { reportModel, fill, state } = await quotePanel({ carrier: amwins, url: start });
  state.tabSteps.set(7, 'Underwriting');
  const frame = {
    fields: 2,
    filled: [{ key: 'state', label: 'Risk state', shown: 'NE' }],
    actions: [{ id: 'openApplication', text: 'Open New Application' }],
  };
  fill.renderReport(framesOf(frame), { tabId: 7, page: '/commerciallines', carrier: amwins });
  expect(
    reportModel.quoteFinished(amwins, state.reportFor, '/commerciallines', 'Underwriting'),
    'the start page: its fill read no step',
  ).toBe(false);
  expect(state.dock.phase).not.toBe('finished');
  state.tab = { ...state.tab, url: AMWINS_APP };
  fill.renderReport(
    framesOf({ ...frame, actions: [], stepKey: 'Underwriting', noData: [DECLARATION] }),
    { tabId: 7, page: '/application/businessauto', carrier: amwins },
  );
  expect(
    reportModel.quoteFinished(amwins, state.reportFor, '/application/businessauto', 'Underwriting'),
    'Underwriting with only the declaration left',
  ).toBe(true);
  expect(state.dock.phase).toBe('finished');
});

// Review of PR #170 (Claude): New quote cleared this intake's stored records, but the panel's own sets
// (the tab's helpers clicked, the agent's edits on the page, unit forms) only went later, after the PDF
// was read again: anything that saved them meanwhile (an edit on the page, a unit arrival) wrote the old
// quote's back, and the new quote took vehicles as already added. They go first now. Nothing starts a
// fill while it is under way, and a confirmed New quote while answers go in says so.
test("New quote lets go of the panel's own records before the stored ones, starts no fill meanwhile, and says why it waits", async () => {
  let fills = 0;
  const kit = {
    ...QUIET_KIT,
    fill: () => {
      fills++;
      return framesOf({ fields: 1, filled: [{ key: 'k', label: 'Name', shown: 'Yes' }] })[0];
    },
  };
  const { core, intake, fill, coordinator, pdfView, usageLog, chrome, state, page } =
    await quotePanel({ kit, switches: { autoFollowUps: true } });
  await intake.loadFile(await pdfFile());
  await flush();
  const loaded = state.intake;
  const scope = String(usageLog.currentSession()?.intakeId);
  state.quoteOwners.set(7, scope);
  await usageLog.saveSettings({ aiOn: false });
  // Outside a New quote, the agent's fill and a page's follow-up both run.
  const askFills = async () => {
    const before = fills;
    await fill.fillPage();
    state.autoPages.add('Quote');
    coordinator.scheduleAutoFill('Quote');
    await vi.advanceTimersByTimeAsync(700);
    await flush();
    return fills - before;
  };
  expect(await askFills()).toBe(2);
  const oldRecords = async () => {
    state.doneActions = new Set(['addVehicle:0', 'printProposal']);
    state.agentKeys = new Map([['quote|s:Drivers', new Set(['k1'])]]);
    state.unitForms = { vehicles: { form1: 0 }, drivers: {}, trailers: {} };
    state.tabSessions = new Map([
      [
        5,
        /** @type {Parameters<typeof state.tabSessions.set>[1]} */ (
          /** @type {unknown} */ ({ doneActions: new Set(['addVehicle:1']) })
        ),
      ],
    ]);
    await Promise.all([
      core.persistDoneActions(),
      core.persistAgentKeys(),
      core.persistUnitForms(),
    ]);
  };
  await oldRecords();
  // What the panel holds of the old quote as each stored record goes, and as the intake is read again.
  /** @type {[string, string[], number, number, number, boolean][]} */
  const seen = [];
  chrome.api.storage.onChanged.addListener((changes) => {
    for (const key of Object.keys(/** @type {object} */ (changes))) {
      const what =
        key === 'agentEditedKeys'
          ? 'keys'
          : /^(doneActions|unitForms):/.test(key)
            ? key.split(':')[0]
            : key === 'intake'
              ? 'load'
              : null;
      if (what)
        seen.push([
          what,
          [...state.doneActions],
          state.agentKeys.size,
          Object.keys(state.unitForms.vehicles).length,
          state.tabSessions.size,
          !!state.resetting,
        ]);
    }
  });
  // While the page's marks go (the first thing it does there), a fill is asked for: none starts.
  let meanwhile = -1;
  page.kit = {
    ...kit,
    clear: async () => {
      meanwhile = await askFills();
    },
  };
  await pdfView.newQuote();
  expect(meanwhile, 'fillPage and autoFill start nothing while it is under way').toBe(0);
  expect(new Set(seen.map(([what]) => what))).toEqual(
    new Set(['keys', 'doneActions', 'unitForms', 'load']),
  );
  const firstLoad = seen.findIndex(([what]) => what === 'load');
  expect(
    seen
      .slice(0, firstLoad)
      .map(([what]) => what)
      .sort(),
    'the stored ones before the intake is read again',
  ).toEqual(['doneActions', 'keys', 'unitForms']);
  for (const [what, ...held] of seen.slice(0, firstLoad + 1))
    expect(held, what).toEqual([[], 0, 0, 0, true]);
  expect(state.resetting, 'over').toBe(false);
  expect(state.intake, 'the same PDF, read again').not.toBe(loaded);
  // Over even when the PDF couldn't be read again, or the old records couldn't be removed.
  state.pdfBytes = new Uint8Array([1, 2]);
  await pdfView.newQuote();
  expect([control('load-error').hidden, state.loadError?.title]).toEqual([
    false,
    "Couldn't read sample-intake.pdf",
  ]);
  expect(state.resetting).toBe(false);
  const { remove } = chrome.api.storage.local;
  chrome.api.storage.local.remove = async () => {
    throw new Error('storage is gone');
  };
  await expect(pdfView.newQuote()).rejects.toThrow('storage: said in the panel');
  chrome.api.storage.local.remove = remove;
  expect(state.resetting).toBe(false);
  // Confirmed while answers go in: said, nothing done.
  await flush();
  state.filling = true;
  await oldRecords();
  const { intake: now } = state;
  seen.length = 0;
  await pdfView.newQuote();
  await flush();
  expect([seen, state.clientNote]).toEqual([
    [],
    'Wait for the answers going in to finish, then start the new quote.',
  ]);
  expect([state.intake === now, [...state.doneActions]]).toEqual([
    true,
    ['addVehicle:0', 'printProposal'],
  ]);
  state.filling = false;
});

// Review of PR #170 (Cursor and Claude): the live list took the first frame's phase that said one, so
// Progressive's hidden frame reading its old page spoke over the top frame answering (null). The top
// frame's word goes while its fill runs; another frame's once it is over there.
test("the live list takes the top frame's phase while its fill runs", async () => {
  const { coordinator, state, page, carrier } = await quotePanel();
  put(state, { fillingFor: { run: 'r1', tabId: 7, carrier, filled: 0, rows: [] } });
  const progress = (
    /** @type {string} */ frame,
    /** @type {{ name: string, what: null } | null} */ phase,
  ) => ({ progress: () => ({ frame, list: `${frame}:1`, since: 0, rows: [], phase }) });
  const stop = coordinator.watchFill({ run: 'r1', tabId: 7, carrier });
  const tick = async () => {
    await vi.advanceTimersByTimeAsync(500);
    await flush();
  };
  page.frames = [
    { frameId: 0, kit: progress('top', { name: 'premium', what: null }) },
    { frameId: 5, kit: progress('hidden', { name: 'reading', what: null }) },
  ];
  await tick();
  expect(state.fillingFor.phase.name).toBe('premium');
  page.frames = [
    { frameId: 5, kit: progress('hidden', { name: 'reading', what: null }) },
    { frameId: 0, kit: progress('top', null) },
  ];
  await tick();
  expect(state.fillingFor.phase, 'the top frame answering').toBe(null);
  page.frames = [
    { frameId: 0, kit: { progress: () => null } },
    { frameId: 5, kit: progress('hidden', { name: 'waiting', what: null }) },
  ];
  await tick();
  expect(state.fillingFor.phase?.name, "the top frame's fill is over: the other's word").toBe(
    'waiting',
  );
  stop();
});

// Review of PR #170 (Claude): a report made again on reopen judged the page without the frame's
// Continue due (advanceDue wasn't kept), so a page the live report read "Nothing to fill" with
// Continue on read "No questions found" once the panel opened again. It is kept with the other parts.
test("a kept report keeps a frame's Continue due, which judges the page as it did live", async () => {
  const chrome = makeChrome();
  const { url } = quoteTab(7, 'VehicleSummary');
  const frames = /** @type {ReturnType<typeof framesOf>} */ (
    /** @type {unknown} */ ([
      { fields: 0, advanceDue: 'none' },
      { fields: 0, notDrawn: true },
    ])
  );
  const said = (/** @type {{ empty?: boolean, notice?: string }} */ report) => [
    report.empty,
    report.notice,
  ];
  const live = await quotePanel({ chrome, url });
  live.fill.renderReport(frames);
  expect(said(live.state.reportFor)).toEqual([true, 'Nothing to fill on this page.']);
  await flush();
  const kept = /** @type {{ entries: { frames: unknown[] }[] }} */ (
    chrome.api.storage.session.data.get('reports:7')
  );
  expect(kept.entries[0].frames).toEqual([
    { fields: 0, advanceDue: 'none' },
    { fields: 0, notDrawn: true },
  ]);
  // The panel opened again on that tab: the same word.
  const again = await quotePanel({ chrome, url });
  expect(again.state.reports.size).toBe(0);
  await again.core.restoreReports(7);
  expect(said(again.state.reportFor)).toEqual([true, 'Nothing to fill on this page.']);
});

// The maintainer, 2026-10-25: "a ding when we finish the quote, not just one page". Their notification
// sound (sidepanel/sounds/quote-done.mp3) when the quote's finishing action is clicked (noteQuoteDone:
// the fill's click, rememberFill, or the agent's own, agentHelperDone; once a print, by the tab's done
// actions: the tests after the review of PR #171 below). Never with Sound when the quote is done off
// (Settings → Filling, `finish-sound`, saved as `finishSound`).
test("the quote-done chime plays the maintainer's sound from the start, never with the switch off, and silently fails", async () => {
  const { core, coordinator } = await loadPanel();
  const { state } = core;
  const heard = fakeAudio({ refuse: true });
  // Refused (no click in the panel yet): the rejected play is caught, nothing thrown.
  expect(coordinator.noteQuoteDone()).toBe(true);
  expect(heard.played, "the maintainer's sound, from the start").toEqual([
    ['sounds/quote-done.mp3', 0],
  ]);
  expect(state.audio?.preload).toBe('auto');
  expect(
    fs.existsSync('sidepanel/sounds/quote-done.mp3'),
    "the sound is in the panel's folder, so it is packaged",
  ).toBe(true);
  expect(coordinator.noteQuoteDone()).toBe(true);
  expect(heard.played[1], 'rewound before playing again').toEqual(['sounds/quote-done.mp3', 0]);
  expect(heard.made, 'one audio element, kept').toBe(1);
  // The switch off: silent.
  state.switches = { ...state.switches, finishSound: false };
  expect(coordinator.noteQuoteDone()).toBe(false);
  expect(heard.played.length).toBe(2);
  // No audio here (a preview outside Chrome): nothing thrown.
  state.switches = { ...state.switches, finishSound: true };
  vi.stubGlobal('Audio', undefined);
  state.audio = null;
  expect(coordinator.noteQuoteDone()).toBe(false);
});

test("the fill's click of the finishing action is the quote done: the chime, once", async () => {
  const { coordinator, state } = await quotePanel({
    carrier: { id: 'progressive', finishedBy: 'print' },
    url: quoteTab(7, 'CoveragesRates').url,
  });
  const heard = fakeAudio();
  const fill = (/** @type {Record<string, unknown>[]} */ ...actions) =>
    coordinator.rememberFill(framesOf({ fields: 11, actions }), { auto: 'page' });
  fill({ id: 'recalculate', text: 'Recalculate' });
  expect(heard.played.length, 'another helper: not the end').toBe(0);
  fill({ id: 'billPlan', text: 'View bill plan options' }, PRINT);
  expect(heard.played.length).toBe(1);
  fill({ id: 'print', text: 'already shown on the page', alreadyShown: true });
  expect(heard.played.length, 'found done already: no click, no chime').toBe(1);
  state.doneActions.clear();
  fill({ id: 'print', text: 'already shown on the page', alreadyShown: true });
  expect(heard.played.length, 'nor in a tab with no record of it').toBe(1);
  // Without a finishing action on the rater (AmWINS): never.
  put(state, { tab: { ...state.tab, carrier: { id: 'amwins' } } });
  state.doneActions.clear();
  fill({ id: 'print', text: 'Print' });
  expect(heard.played.length).toBe(1);
});

test('Sound when the quote is done is a Filling switch, on by default, kept on this computer and never logged', async () => {
  // On until the saved settings say otherwise.
  expect((await loadPanel()).core.state.switches).toEqual({
    autoPages: true,
    autoFollowUps: true,
    autoAdvance: true,
    checkBeforeContinue: true,
    overwrite: false,
    finishSound: true,
    turnSound: true,
  });
  const heard = fakeAudio();
  const panel = await openPanel();
  const { state, chrome } = panel;
  const settings = () =>
    /** @type {Record<string, unknown>} */ (chrome.api.storage.local.data.get('settings') ?? {});
  const box = () => /** @type {HTMLInputElement} */ (control('finish-sound'));
  expect(panel.state.switches).toMatchObject({
    checkBeforeContinue: true,
    finishSound: true,
    turnSound: true,
  });
  expect([
    box().checked,
    box().labels?.[0]?.textContent ??
      document.getElementById(String(box().getAttribute('aria-labelledby')))?.textContent,
  ]).toEqual([true, 'Sound when the quote is done']);
  // A quote under way, whose log says when a switch is changed (Fill follow-up questions), never this one.
  panel.usageLog.startSession('intake-A');
  put(state, { intake: intakeOf() });
  /** @type {object[]} */
  const logged = [];
  panel.usageLog.onLogged((events) => logged.push(...events));
  control('auto-followups').click();
  await flush();
  expect(eventsOf(logged, 'agent_settings').map((e) => e.changed)).toEqual(['autoFollowUps']);
  logged.length = 0;
  box().click();
  await flush();
  expect([settings().finishSound, state.switches.finishSound, box().checked]).toEqual([
    false,
    false,
    false,
  ]);
  expect(logged, 'saved, not in the usage log').toEqual([]);
  // The audio is unlocked by the agent's first click in the panel: made and loaded, not played.
  expect([state.audio, heard.made]).toEqual([null, 0]);
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect([state.audio?.preload, heard.made, heard.played]).toEqual(['auto', 1, []]);
  state.audio = null;
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(heard.made, 'the first click only').toBe(1);
  // The panel opened again on this computer: as saved, its neighbours too.
  chrome.api.storage.local.data.set('settings', {
    ...settings(),
    checkBeforeContinue: false,
    turnSound: false,
  });
  const again = await openPanel({ chrome });
  expect(again.state.switches).toMatchObject({
    checkBeforeContinue: false,
    finishSound: false,
    turnSound: false,
  });
  expect(box().checked).toBe(false);
});

// Review of PR #171 (Claude, Cursor): the chime kept a record of its own (`chimed`, by tab and the
// intake's PDF) beside the tab's done actions, and missed what they follow. It follows them now: a
// click of the finishing action chimes where the action wasn't done, or was changed or re-armed since.
const LIMIT = { key: 'limit', label: 'Liability limit', shown: '$1,000,000' };
async function ratesPanel() {
  const { coordinator, state } = await quotePanel({
    carrier: { ...PRINTS_HERE, actions: [{ id: 'print', page: 'CoveragesRates' }] },
    url: quoteTab(7, 'CoveragesRates').url,
  });
  const heard = fakeAudio();
  return {
    state,
    heard,
    fill: (/** @type {Record<string, unknown>} */ frame) =>
      coordinator.rememberFill(framesOf({ fields: 11, ...frame }), { auto: 'page' }),
  };
}

test("a fill's answer on Rates re-arms Print, Email, Fax: printed again, the quote chimes again", async () => {
  const { state, heard, fill } = await ratesPanel();
  fill({ actions: [PRINT] });
  expect(heard.played.length, 'the fill printed the quote').toBe(1);
  // The agent corrects the limit and a follow-up fill puts it in on Rates: pagekit re-arms Recalculate
  // and Print, Email, Fax (invalidatedActions), and a later fill clicks it again.
  fill({ filled: [LIMIT], invalidatedActions: ['recalculate', 'print'] });
  expect(state.doneActions.has('print'), 're-armed').toBe(false);
  fill({ actions: [PRINT] });
  expect(heard.played.length, 'the changed quote printed again').toBe(2);
  // Re-armed and clicked again in the same fill: printed again too.
  fill({ filled: [LIMIT], invalidatedActions: ['recalculate', 'print'], actions: [PRINT] });
  expect(heard.played.length).toBe(3);
});

test('New quote with this intake on the same tab: its print chimes', async () => {
  const { state, heard, fill } = await ratesPanel();
  fill({ actions: [PRINT] });
  expect(heard.played.length).toBe(1);
  // New quote with this intake (newQuote): the tab's done actions go, the same PDF (the same intake) stays.
  state.doneActions = new Set();
  fill({ actions: [PRINT] });
  expect(heard.played.length, "the new quote's print").toBe(2);
});

test('a fill that prints with something left for the agent, or stopped short, is not the quote done: no chime', async () => {
  for (const left of [
    { checks: [{ key: 'c', note: 'Check it' }] },
    { noData: [{ key: 'n', note: 'Not on the intake.' }] },
    { failed: [{ key: 'f', reason: 'not kept' }] },
    { unknown: [{ key: 'u', label: 'New question' }] },
    { blocked: [{ id: 'doneGl', why: 'waits' }] },
    { halted: true, reason: 'You stopped the fill.' },
  ]) {
    const { state, heard, fill } = await ratesPanel();
    fill({ actions: [PRINT], ...left });
    expect(state.doneActions.has('print'), 'printed').toBe(true);
    expect(heard.played.length, JSON.stringify(left)).toBe(0);
  }
});

test("the agent's own click of a finishing action already done and unchanged chimes no more, as in a panel opened again", async () => {
  const { usage, state } = await quotePanel({ carrier: geico, url: GEICO_QUOTE });
  const heard = fakeAudio();
  const print = () =>
    usage.onRecorderMessage(
      message({
        ra: 'usage',
        event: 'agent_click',
        page: '/quote',
        step: 'Quote & Coverages',
        text: 'Print Quote Proposal',
      }),
      { tab: { id: 7 }, frameId: 0 },
    );
  // The panel opened again (or moved into its own window): the tab's done actions are restored, the
  // quote printed and nothing changed since.
  state.doneActions = new Set(['recalculate', 'printProposal']);
  print();
  expect(heard.played.length, 'the same quote printed again').toBe(0);
  state.doneActions.add('printProposal:changed');
  print();
  expect(heard.played.length, 'changed since: the new quote printed').toBe(1);
});

test("the AmWINS fill that reaches the declaration chimes once; one that leaves more doesn't", async () => {
  const { coordinator, state } = await quotePanel({ carrier: amwins, url: AMWINS_APP });
  const heard = fakeAudio();
  const fill = (/** @type {Record<string, unknown>} */ frame) =>
    coordinator.rememberFill(framesOf({ fields: 30, ...frame }), { auto: 'page' });
  fill({ stepKey: 'Coverages' });
  expect(heard.played.length, 'another step').toBe(0);
  fill({
    stepKey: 'Underwriting',
    noData: [DECLARATION, { name: 'Disclosure details', key: 'disclosure', note: null }],
  });
  expect(heard.played.length, 'something else left for the agent').toBe(0);
  fill({ stepKey: 'Underwriting', noData: [DECLARATION], halted: true });
  expect(heard.played.length, 'stopped short').toBe(0);
  fill({ stepKey: 'Underwriting', noData: [DECLARATION] });
  expect(
    [heard.played.length, state.doneActions.has('declaration')],
    'the declaration is next: the chime, and the quote marked done',
  ).toEqual([1, true]);
  fill({ stepKey: 'Underwriting', noData: [DECLARATION] });
  expect(heard.played.length, 'once a quote').toBe(1);
  // New quote or Clear empties the tab's done actions: the next quote chimes.
  state.doneActions.clear();
  fill({ stepKey: 'Underwriting', noData: [DECLARATION] });
  expect(heard.played.length).toBe(2);
});

// Audit 2026-11-07, LIVE-14: a fill that ends needing the agent while they look elsewhere sounds a
// short tone, once per page, only with its own switch on (off by default).
test('the your-turn tone: a fill ending on the agent, switch on, once per page, only when they look elsewhere', async () => {
  const carrier = {
    id: 'progressive',
    name: 'Progressive',
    finishedBy: 'print',
    actions: [{ id: 'print', page: '/c' }],
  };
  const { coordinator, fill, state, chrome } = await quotePanel({
    carrier,
    url: 'https://rater.test/a',
    switches: { turnSound: true, finishSound: false },
  });
  const tones = fakeTones();
  // Another app in front: no Chrome window has the focus.
  const look = (/** @type {'away' | 'quote' | 'other tab'} */ where) => {
    Object.assign(chrome.windows.get(1) ?? {}, { focused: where !== 'away' });
    Object.assign(chrome.tabs.get(7) ?? {}, { active: where !== 'other tab' });
  };
  chrome.openTab({ id: 9, url: 'https://mail.test/', active: false });
  look('away');
  const go = (/** @type {string} */ page, /** @type {Record<string, unknown>} */ frame) => {
    state.tab = { ...state.tab, url: `https://rater.test/${page}` };
    if (frame)
      fill.renderReport(
        framesOf({ fields: 2, filled: [{ key: 'k', label: 'Name', shown: 'Yes' }], ...frame }),
      );
  };
  // The dock's next word, and whether it asked where the agent is looking (the tone's check).
  const step = (/** @type {string} */ phase) => {
    const before = chrome.callsTo('windows.getLastFocused').length;
    put(
      state,
      phase === 'filling'
        ? { filling: true, fillingFor: { run: 'r', tabId: 7, carrier, filled: 0, rows: [] } }
        : { filling: false, fillingFor: null },
    );
    coordinator.renderDock();
    expect(state.dock.phase).toBe(phase);
    return chrome.callsTo('windows.getLastFocused').length > before;
  };
  const NEEDS = { noData: [{ key: 'n', label: 'Garaging', note: 'Not on the intake.' }] };
  expect(step('ready')).toBe(false);
  expect(step('filling')).toBe(false);
  state.filling = false;
  go('a', NEEDS);
  await flush();
  expect(tones.played, "filling → needs: the agent's turn").toBe(1);
  step('filling');
  expect(step('needs'), 'the same page: once').toBe(false);
  // Drawn before any fill runs there: no fill ended, so nothing is asked.
  go('b', { held: 'check' });
  step('filling');
  look('quote');
  expect(step('check')).toBe(true);
  await flush();
  expect(tones.played, 'they look at the quote tab: no tone').toBe(1);
  // Review of #506: a page whose fill ended in view stays eligible; two checks at once play once.
  look('other tab');
  step('filling');
  expect(step('check'), 'no tone yet on this page: asked again').toBe(true);
  step('filling');
  expect(step('check'), 'a check under way: not asked twice').toBe(false);
  await flush();
  expect(tones.played, 'the later fill, ended while they look elsewhere, sounds once').toBe(2);
  step('filling');
  expect(step('check'), 'played on this page: once').toBe(false);
  look('away');
  state.doneActions = new Set(['print']);
  go('c', {});
  step('filling');
  expect(step('finished'), 'quote done has its own chime').toBe(false);
  state.switches = { ...state.switches, turnSound: false };
  go('d', NEEDS);
  step('filling');
  expect(step('needs'), 'switch off').toBe(false);
  // Never set by the agent: on, the default for agents (the maintainer, 2026-11-10).
  const { turnSound: _, ...unset } = state.switches;
  put(state, { switches: unset });
  go('e', NEEDS);
  step('filling');
  expect(step('needs'), 'on by default').toBe(true);
  await flush();
  expect(tones.played).toBe(3);
  // Its switch in Settings: on until the agent turns it off.
  const opened = await openPanel();
  const box = () => /** @type {HTMLInputElement} */ (control('turn-sound')).checked;
  expect(box()).toBe(true);
  put(opened.state, { switches: { ...opened.state.switches, turnSound: undefined } });
  await flush();
  expect(box()).toBe(true);
  put(opened.state, { switches: { ...opened.state.switches, turnSound: false } });
  await flush();
  expect(box()).toBe(false);
});

// Audit 2026-11-07, LIVE-08: the dock's bar is measured while the fill answers (the share of the
// page's questions judged), and moves without a measure while it reads, waits or continues.
test('the dock measures a fill by the questions judged, only while it answers', async () => {
  const { coordinator, state, carrier } = await quotePanel();
  const progress = async (/** @type {Record<string, unknown>} */ f) => {
    put(state, {
      filling: true,
      fillingFor: { run: 'r', tabId: 7, carrier, filled: 1, rows: [], ...f },
    });
    coordinator.renderDock();
    await flush();
    const bar = control('fill-progress');
    return [
      state.dock.progress,
      bar.getAttribute('role'),
      bar.getAttribute('aria-valuenow'),
      bar.hidden,
    ];
  };
  expect(await progress({ count: { judged: 3, seen: 12 }, phase: null })).toEqual([
    0.25,
    'progressbar',
    '25',
    false,
  ]);
  expect(
    await progress({ count: { judged: 15, seen: 12 }, phase: null }),
    'never past full',
  ).toEqual([1, 'progressbar', '100', false]);
  expect(
    await progress({ count: { judged: 3, seen: 12 }, phase: { name: 'waiting' } }),
    'waiting: unmeasured',
  ).toEqual([true, null, null, false]);
  expect(
    await progress({ count: { judged: 0, seen: 0 }, phase: null }),
    'nothing read yet',
  ).toEqual([true, null, null, false]);
});

// The intake's items whose code starts with `code`, as [code, level].
const itemsOf = (
  /** @type {{ warnings: { code: string, level: string }[] }} */ intake,
  code = '',
) => intake.warnings.filter((w) => w.code.startsWith(code)).map((w) => [w.code, w.level]);
// The panel with an intake asking for these coverages, the AI's own reviews off (they read the same boxes).
async function coveragePanel(
  /** @type {Record<string, unknown>} */ coverage,
  /** @type {Record<string, unknown>} */ extra = {},
) {
  const chrome = makeChrome();
  chrome.api.storage.local.data.set('settings', { aiOn: false, lunaNames: false });
  const panel = await quotePanel({
    chrome,
    record: recordOf({ coverage, claims: { text: 'No' }, ...extra }),
  });
  return {
    ...panel,
    kept: () =>
      /** @type {{ warnings: { code: string, level: string }[], done: number[] }} */ (
        chrome.api.storage.session.data.get('intake')
      ),
  };
}
const NTL_NOTES = { notes: { text: 'Needs non-trucking liability' } };

// The maintainer, 2026-10-26: Non-Trucking on the form's auto liability is NTL asked for. An edit
// of the claims box or notes that names NTL then asks nothing: NTL is already Yes.
test('a notes edit naming NTL asks nothing when the form already asked for NTL', async () => {
  const run = async (/** @type {Record<string, unknown>} */ coverage) => {
    const { assistant, record, state } = await coveragePanel(coverage, NTL_NOTES);
    assistant.claimsTextEdited(state.intake);
    const direct = state.intake.warnings.map((/** @type {{ code: string }} */ w) => w.code);
    // The same from the agent's edit of the notes in the panel.
    state.intake.warnings = [];
    await record.agentEdit('notes.text', 'Wants non-trucking liability (NTL)', 'text');
    return [direct, itemsOf(state.intake, 'coverage.ntl').map(([code]) => code)];
  };
  expect(await run({ autoLiability: 'Non-Trucking', ntl: true })).toEqual([[], []]);
  expect(
    await run({ autoLiability: 'Yes', ntl: null }),
    'not asked on the form: the notes ask the agent, as before',
  ).toEqual([['coverage.ntl'], ['coverage.ntl']]);
});

// The NTL-with-cargo check follows the agent's edits in the panel (NTL, cargo, auto liability):
// asked when both are Yes, asked again after a change, retired to a note when no longer so.
test("the NTL-with-cargo check follows the agent's edits", async () => {
  const { assistant, record, state, kept } = await coveragePanel({
    ntl: true,
    cargo: true,
    autoLiability: 'Non-Trucking',
  });
  const bare = {
    record: { coverage: { ntl: true, cargo: true } },
    warnings: /** @type {{ code: string, level: string, path: string }[]} */ ([]),
    done: /** @type {number[]} */ ([]),
  };
  assistant.ntlCargoEdited(bare);
  expect(bare.warnings.map((w) => [w.code, w.level, w.path])).toEqual([
    ['coverage.ntl-cargo', 'check', 'coverage.cargo'],
  ]);
  bare.done = [0];
  bare.record.coverage.cargo = false;
  assistant.ntlCargoEdited(bare);
  expect(itemsOf(bare), 'retired').toEqual([['coverage.ntl-cargo', 'info']]);
  bare.record.coverage.cargo = true;
  assistant.ntlCargoEdited(bare);
  expect([itemsOf(bare), bare.done], 'asked again, not checked').toEqual([
    [['coverage.ntl-cargo', 'check']],
    [],
  ]);
  // The agent's own edits of any of the three do it, saved and drawn at once.
  const { intake } = state;
  const item = () => [itemsOf(intake, 'coverage.ntl-cargo'), itemsOf(kept(), 'coverage.ntl-cargo')];
  for (const [path, off, on] of /** @type {const} */ ([
    ['coverage.cargo', false, true],
    ['coverage.ntl', false, true],
    ['coverage.autoLiability', 'Yes', 'Non-Trucking'],
  ])) {
    intake.agentEdited = [];
    await record.agentEdit(path, on, 'bool');
    expect(item(), `${path} on`).toEqual([
      [['coverage.ntl-cargo', 'check']],
      [['coverage.ntl-cargo', 'check']],
    ]);
    intake.agentEdited = [];
    await record.agentEdit(path, off, 'bool');
    expect(item(), `${path} off`).toEqual([
      [['coverage.ntl-cargo', 'info']],
      [['coverage.ntl-cargo', 'info']],
    ]);
    await record.agentEdit(path, on, 'bool');
  }
});

// (TNI, 2026-10-26: answer to PR question, #192) NTL and primary auto liability both asked for is
// an intake check naming the conflict. Today's form can't ask for both (Non-Trucking is its auto
// liability answer): the agent's NTL Yes with auto liability Yes does, so the check follows the
// agent's edits of NTL or auto liability, as the NTL-with-cargo check does.
test("the NTL-with-primary-liability check follows the agent's edits", async () => {
  const { assistant, record, state } = await coveragePanel({ ntl: false, autoLiability: 'Yes' });
  const bare = {
    record: { coverage: { ntl: true, autoLiability: 'Yes' } },
    warnings: /** @type {{ code: string, level: string, path: string, msg: string }[]} */ ([]),
    done: /** @type {number[]} */ ([]),
  };
  assistant.ntlPrimaryEdited(bare);
  expect(bare.warnings.map((w) => [w.code, w.level, w.path, w.msg])).toEqual([
    ['coverage.ntl-primary', 'check', 'coverage.autoLiability', NTL_PRIMARY_MESSAGE],
  ]);
  bare.done = [0];
  bare.record.coverage.ntl = false;
  assistant.ntlPrimaryEdited(bare);
  expect(itemsOf(bare), 'retired').toEqual([['coverage.ntl-primary', 'info']]);
  bare.record.coverage.ntl = true;
  assistant.ntlPrimaryEdited(bare);
  expect([itemsOf(bare), bare.done], 'asked again, not checked').toEqual([
    [['coverage.ntl-primary', 'check']],
    [],
  ]);
  // Never asked while they aren't both asked for.
  const other = {
    record: { coverage: { ntl: true, autoLiability: 'Non-Trucking' } },
    warnings: [],
    done: [],
  };
  assistant.ntlPrimaryEdited(other);
  expect(other.warnings).toEqual([]);
  // The agent's edit of either does it.
  const item = () => itemsOf(state.intake, 'coverage.ntl-primary');
  await record.agentEdit('coverage.ntl', true, 'bool');
  expect(item()).toEqual([['coverage.ntl-primary', 'check']]);
  await record.agentEdit('coverage.autoLiability', 'No', 'text');
  expect(item()).toEqual([['coverage.ntl-primary', 'info']]);
  await record.agentEdit('coverage.autoLiability', 'Yes', 'text');
  expect(item()).toEqual([['coverage.ntl-primary', 'check']]);
});

// The review of PR #176: auto liability edited away from Non-Trucking left "NTL is set to Yes" on
// the intake (NTL was unset) and asked nothing about an NTL mention in the notes, the only warning
// AmWINS gives; edited to Non-Trucking, the notes' question stayed, asking to set what is set.
test("an edit of auto liability or NTL keeps the intake's NTL items in step", async () => {
  const mention = ntlCheckMessage('Needs NTL');
  const items = (
    /** @type {{ warnings: { code: string, level: string, msg: string }[] }} */ intake,
  ) =>
    intake.warnings
      .filter((w) => ['coverage.ntl-form', 'coverage.ntl'].includes(w.code))
      .map((w) => [w.code, w.level, w.msg === NTL_FORM_MESSAGE || w.msg === mention]);
  const notes = { notes: { text: 'Needs NTL' } };
  const formNote = () => ({
    code: 'coverage.ntl-form',
    path: 'coverage.ntl',
    level: 'info',
    msg: NTL_FORM_MESSAGE,
  });
  const { assistant, record, state } = await coveragePanel(
    { autoLiability: 'Non-Trucking', ntl: true },
    notes,
  );
  const bare = {
    record: {
      coverage: /** @type {Record<string, unknown>} */ ({
        autoLiability: 'Non-Trucking',
        ntl: true,
      }),
      claims: { text: 'No' },
      ...notes,
    },
    warnings: [formNote()],
    done: [0],
  };
  // Yes (rederive unset NTL): the form's note retired, the notes asked about.
  bare.record.coverage = { autoLiability: 'Yes', ntl: null };
  assistant.ntlAnswerEdited(bare, 'coverage.autoLiability');
  expect(items(bare)).toEqual([
    ['coverage.ntl-form', 'info', false],
    ['coverage.ntl', 'check', true],
  ]);
  // Non-Trucking again: the form's note back, the notes' question retired.
  bare.record.coverage = { autoLiability: 'Non-Trucking', ntl: true };
  assistant.ntlAnswerEdited(bare, 'coverage.autoLiability');
  expect(items(bare)).toEqual([
    ['coverage.ntl-form', 'info', true],
    ['coverage.ntl', 'info', false],
  ]);
  // NTL set to No by the agent: the form's note follows; the notes aren't asked about again.
  bare.record.coverage = { autoLiability: 'Non-Trucking', ntl: false };
  assistant.ntlAnswerEdited(bare, 'coverage.ntl');
  expect(items(bare)).toEqual([
    ['coverage.ntl-form', 'info', false],
    ['coverage.ntl', 'info', false],
  ]);
  // The same from the agent's edits in the panel, where the edit sets NTL itself (rederive).
  const { intake } = state;
  intake.warnings = [formNote()];
  await record.agentEdit('coverage.autoLiability', 'Yes', 'text');
  expect(items(intake)).toEqual([
    ['coverage.ntl-form', 'info', false],
    ['coverage.ntl', 'check', true],
  ]);
  await record.agentEdit('coverage.autoLiability', 'Non-Trucking', 'text');
  expect(items(intake)).toEqual([
    ['coverage.ntl-form', 'info', true],
    ['coverage.ntl', 'info', false],
  ]);
  await record.agentEdit('coverage.ntl', false, 'bool');
  expect(items(intake)).toEqual([
    ['coverage.ntl-form', 'info', false],
    ['coverage.ntl', 'info', false],
  ]);
});

// The maintainer, 2026-10-26, live run: Progressive's Rates on an NTL quote showed a "Non-trucking
// liability" item asking to be marked done, with no Mark done (a helper's reminder has no field). Its
// Mark done marks the helper done for the tab, as a click of the fill's would, and can be undone.
test("a helper's reminder has a Mark done that marks the helper done for the tab", async () => {
  // The review of PR #176: only a reminder the fill marks as markable (`action`, the helper's own
  // scoped id), never one parsed from its path (ntlStillAdded's hold, a vehicle tile's `:0`). Its
  // row's Mark done (report-view.jsx: one for a field or an `action`) marks the helper (markRow).
  const { fill, state, chrome, carrier, usageLog } = await quotePanel({
    url: quoteTab(7, 'CoveragesRates').url,
  });
  const ctx = { tabId: 7, page: 'CoveragesRates', carrier };
  const keys = () => [...state.agentKeys.values()].flatMap((set) => [...set]);
  const stored = () =>
    chrome.api.storage.local.data.get(`doneActions:${usageLog.currentSession()?.intakeId}:7`) ?? [];
  fill.renderReport(
    framesOf({
      fields: 3,
      noData: [
        { key: 'k', action: 'ignored', label: 'A field', note: 'Yours.' },
        {
          key: null,
          action: 'ntlRates',
          label: 'Non-trucking liability',
          note: 'Add it on Rates.',
        },
        { key: null, path: 'action.ntlRates', label: 'Held', note: 'Still added.' },
      ],
    }),
  );
  const [field, reminder, held] = state.reportFor.list;
  await fill.rowActs.markRow(field, ctx);
  expect([field.settled, keys(), [...state.doneActions]], 'a field first').toEqual([
    'marked',
    ['k'],
    [],
  ]);
  await fill.rowActs.markRow(held, ctx);
  expect([held.settled, keys(), [...state.doneActions]], 'none from a path').toEqual([
    null,
    ['k'],
    [],
  ]);
  // Another tab or page in front, or a fill running: nothing.
  await fill.rowActs.markRow(reminder, { ...ctx, tabId: 5 });
  await fill.rowActs.markRow(reminder, { ...ctx, page: 'Drivers' });
  state.filling = true;
  await fill.rowActs.markRow(reminder, ctx);
  state.filling = false;
  expect([reminder.settled, [...state.doneActions]]).toEqual([null, []]);
  await fill.rowActs.markRow(reminder, ctx);
  expect([reminder.settled, [...state.doneActions], stored()], 'a reminder by its action').toEqual([
    'marked',
    ['ntlRates'],
    ['ntlRates'],
  ]);
  expect(reminder.note.text).toMatch(/Marked done/);
  await reminder.note.undo();
  expect(
    [reminder.settled, reminder.note, [...state.doneActions], stored()],
    'undone: the row open again',
  ).toEqual([null, null, [], []]);
});

// Review of PR 179: with no key of the agent's own, Assistant credited TNI's server whatever the
// Server setting: also with a test server set under Advanced (whose key it is). Its paragraph on what
// is sent is gone (the maintainer, 2026-10-29); the privacy policy says it (server/privacy.html).
test("Assistant names whose key Luna uses: the agent's, TNI's server, or another server", async () => {
  // The AI's card is said as data (state.ai; settings-view.jsx draws it).
  const { assistant, state, usageLog } = await quotePanel();
  const said = async (/** @type {Record<string, unknown>} */ settings) => {
    await usageLog.saveSettings({
      aiOn: true,
      lunaAuto: false,
      lunaNames: true,
      lunaKey: '',
      serverUrl: undefined,
      ...settings,
    });
    await assistant.renderAiSettings();
    return { key: state.ai.keyStatus, ai: state.ai };
  };
  const own = await said({ lunaKey: 'sk-own' });
  expect(own.key).toBe('Saved on this computer');
  expect(JSON.stringify(own.ai), "the key itself is never in the panel's state").not.toMatch(
    /sk-own/,
  );
  expect([own.ai.keyEdit, own.ai.keyTone, own.ai.warn, own.ai.note, own.ai.noteTone]).toEqual([
    'Change',
    'ok',
    false,
    'On. Suggests answers.',
    'on',
  ]);
  expect((await said({})).key).toMatch(/TNI's server provides it/);
  const other = await said({ serverUrl: 'http://localhost:8787' });
  expect(other.key).toMatch(/^Not needed: /);
  expect(other.key).not.toMatch(/TNI's/);
  const none = await said({ serverUrl: '' });
  expect(none.key).toBe('Not added yet');
  // On without a key: it says so, and its fold opens (warn). The picks switch is disabled only while
  // AI is off (or with a provider that can't pick).
  expect([
    none.ai.keyEdit,
    none.ai.keyTone,
    none.ai.warn,
    none.ai.note,
    none.ai.noteTone,
    none.ai.autoOff,
  ]).toEqual(['Add key', 'warn', true, 'Needs a key', 'warn', false]);
  const off = await said({ serverUrl: '', aiOn: false, lunaNames: false });
  expect([
    off.ai.warn,
    off.ai.note,
    off.ai.noteTone,
    off.ai.autoOff,
    off.ai.autoShown,
    off.ai.names,
  ]).toEqual([false, 'Off', 'off', true, true, false]);
  // Maintainer, 2026-11-07 (AI-15): the driver-name check has its own switch; on alone, the card says so.
  const names = await said({ aiOn: false, lunaKey: 'sk-own' });
  expect([names.ai.on, names.ai.names, names.ai.warn, names.ai.note, names.ai.noteTone]).toEqual([
    false,
    true,
    false,
    'On. Checks driver names.',
    'on',
  ]);
  const namesNoKey = await said({ serverUrl: '', aiOn: false });
  expect(
    [namesNoKey.ai.warn, namesNoKey.ai.note],
    "the check on without a key: it can't run yet",
  ).toEqual([true, 'Needs a key']);
});

// The AI key (CLAUDE.md: credentials stay out of logs): Add key opens its box with the saved key in
// it, put there by the panel and read from there on Save; the panel's state only says whether the box
// is open. Escape closes it without saving, and not Settings with it.
test("the AI key is put in its box and read from it, never into the panel's state; Save, Enter and Escape", async () => {
  const { state, chrome, record, usageLog } = await openPanel({
    chrome: withSettings({ aiOn: false, lunaNames: true, lunaKey: 'sk-saved' }),
  });
  usageLog.startSession('intake-A');
  put(state, { intake: intakeOf() });
  /** @type {Record<string, unknown>[]} */
  const logged = [];
  usageLog.onLogged((events) => logged.push(...eventsOf(events, 'agent_settings')));
  const saved = () =>
    /** @type {Record<string, unknown>} */ (chrome.api.storage.local.data.get('settings'));
  /** @type {Record<string, unknown>[]} */
  const saves = [];
  chrome.api.storage.onChanged.addListener((changes) => {
    if (/** @type {Record<string, unknown>} */ (changes).settings) saves.push(saved());
  });
  const box = () => /** @type {HTMLInputElement} */ (control('ai-openai-key'));
  const press = (/** @type {string} */ key) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    box().dispatchEvent(event);
    return event;
  };
  // What goes on to the page past the key's box.
  /** @type {string[]} */
  const heard = [];
  const hear = (/** @type {KeyboardEvent} */ e) => heard.push(e.key);
  document.addEventListener('keydown', hear);
  record.openSettings();
  await flush();
  // A password box, never given a value by the view.
  expect([
    box().type,
    box().getAttribute('placeholder'),
    box().autocomplete,
    box().getAttribute('aria-labelledby'),
    box().getAttribute('value'),
    box().value,
  ]).toEqual(['password', 'Paste the key from your manager', 'off', 'key-label', null, '']);
  expect(control('key-form').hidden).toBe(true);
  for (const [sig, done] of /** @type {const} */ ([
    ['a', false],
    ['b', 'accepted'],
  ]))
    state.aiCache.set(sig, { done });
  // Add key: the box is drawn open first, then the saved key put in it and focused.
  control('key-edit').click();
  await flush();
  expect([
    state.keyFormOpen,
    control('key-form').hidden,
    box().value,
    document.activeElement?.id,
  ]).toEqual([true, false, 'sk-saved', 'ai-openai-key']);
  // Enter saves what the box holds, trimmed; the box is emptied and closed, and focus goes back.
  box().value = ' sk-new ';
  expect(press('Enter').defaultPrevented).toBe(true);
  await flush();
  expect([saves.length, saved().lunaKey]).toEqual([1, 'sk-new']);
  expect(logged.map((e) => [e.reason, e.changed])).toEqual([['changed', 'aiKey']]);
  expect([box().value, state.keyFormOpen, document.activeElement?.id]).toEqual([
    '',
    false,
    'key-edit',
  ]);
  expect([...state.aiCache.keys()], 'answers asked with the old key are dropped').toEqual(['b']);
  // The driver-name check's switch (AI-15) saves its own setting and logs it by its name.
  control('ai-names').click();
  await flush();
  expect([saves.length, saved()]).toEqual([
    2,
    { aiOn: false, lunaNames: false, lunaKey: 'sk-new' },
  ]);
  expect(logged.at(-1)).toMatchObject({ reason: 'changed', changed: 'aiNames' });
  // Escape: emptied and closed without saving; stopped, so Settings stays open.
  control('key-edit').click();
  await flush();
  box().value = 'typed';
  press('Escape');
  await flush();
  expect([
    box().value,
    state.keyFormOpen,
    state.settingsOpen,
    document.activeElement?.id,
    saves.length,
    saved().lunaKey,
  ]).toEqual(['', false, true, 'key-edit', 2, 'sk-new']);
  expect(heard, 'Enter is not stopped, Escape is').toEqual(['Enter']);
  document.removeEventListener('keydown', hear);
  // Save does as Enter. Settings closes with an Escape of its own.
  control('key-edit').click();
  await flush();
  box().value = 'sk-third';
  control('key-save').click();
  await flush();
  expect([saved().lunaKey, box().value, state.keyFormOpen]).toEqual(['sk-third', '', false]);
  control('key-edit').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
  );
  await flush();
  expect(state.settingsOpen).toBe(false);
  expect(
    textsIn(state).filter((text) => text.includes('sk-')),
    "no key in the panel's state",
  ).toEqual([]);
  expect(JSON.stringify(logged), 'nor in the log').not.toContain('sk-');
});

// A frame that swaps its document between the panel's injection of the kit and its snapshot read (a
// hidden chat frame still loading: the AmWINS mock's Intercom frame) has no kit when the read runs.
// The read threw there ("Cannot read properties of undefined (reading 'decisionSnapshot')", the Luna
// mock, 2026-10-26, 3 of 11 runs on the speed branch, 0 of 6 on main). It now gives that frame null,
// which differs from any snapshot taken before, so the decision is refused as on a changed page,
// as the panel's callers already did when the read failed.
test('every snapshot read gives a frame without the kit null instead of throwing', async () => {
  const panel = await quotePanel();
  const { assistant, core, fill, state, page, thrown, answers, carrier, usageLog } = panel;
  await usageLog.saveSettings({ lunaAuto: true });
  let current = '';
  const snapshot = () =>
    JSON.stringify([
      'Quote',
      [{ key: 'choice', label: 'Choice', kind: 'radio', options: ['Yes', 'No'], current }],
    ]);
  const kit = {
    answerEdits: () => [],
    markKey: () => undefined,
    aiBanner: () => undefined,
    decisionSnapshot: snapshot,
    answer: (/** @type {{ key: string, value: string }[]} */ [a]) => {
      current = a.value;
      return [{ key: 'choice', label: 'Choice', ok: true, shown: a.value }];
    },
  };
  // The chat frame's document was replaced after the kit went in: it has none.
  page.frames = [
    { frameId: 0, kit },
    { frameId: 3, kit: null },
  ];
  // Every snapshot read since the last look: the quote's frame gives its snapshot, the chat frame null.
  let looked = 0;
  const reads = async () => {
    const found = (await Promise.all(answers.slice(looked))).filter((frames) =>
      frames.some(
        (f) => f.frameId === 0 && typeof f.result === 'string' && f.result.startsWith('["Quote"'),
      ),
    );
    looked = answers.length;
    for (const frames of found)
      expect(frames.map((f) => [f.frameId, f.result === null])).toEqual([
        [0, false],
        [3, true],
      ]);
    return found.length;
  };
  const ctx = { tabId: 7, page: 'Quote', carrier };
  const question = {
    key: 'choice',
    label: 'Choice',
    controlKind: 'radio',
    options: ['Yes', 'No'],
    current: '',
  };
  const { pick, frames } = await answeredBefore(panel, question, 'No');
  // The page review's, the check of the page's answers (guardian), and the two of putting a pick in:
  // the frame that answers nothing is a changed page, so the pick is refused.
  fill.renderReport(frames);
  await assistant.runAssist(frames, ctx);
  await flush();
  expect([pick.done, pick.error, current]).toEqual([
    null,
    'the page or frame changed while applying the answers; request fresh suggestions',
    '',
  ]);
  expect(await reads()).toBe(4);
  // Put in while every frame had the kit, approved once the chat frame had lost it: refused again,
  // and the agent keeps the page's answer.
  page.frames = [
    { frameId: 0, kit },
    { frameId: 3, kit: { ...kit, decisionSnapshot: () => JSON.stringify(['Chat', []]) } },
  ];
  pick.error = null;
  await assistant.runAssist(frames, ctx);
  await flush();
  expect([pick.done, current]).toEqual(['auto', 'No']);
  page.frames = [
    { frameId: 0, kit },
    { frameId: 3, kit: null },
  ];
  looked = answers.length;
  const [row] = state.reportFor.list;
  await row.aiCard.approve();
  expect([pick.approved, pick.rejected, pick.error, await reads()]).toEqual([
    undefined,
    true,
    'the page changed after this choice; run Fill again and review it',
    1,
  ]);
  await row.aiCard.confirm();
  expect([pick.confirmed, await reads()]).toEqual([true, 1]);
  // An approval waiting on a page that loaded again, and the agent's edit of one kept without its frame.
  Object.assign(pick, { approved: false, rejected: false, confirmed: false, done: 'auto' });
  await core.retireAiOrigins({ tabId: 7, tabUrl: state.tab.url, intake: state.intake, carrier });
  expect(await reads()).toBe(1);
  Object.assign(pick, { origin: null, originAmbiguous: false });
  expect(
    await core.settleRejectedAi('Quote', [{ key: 'choice', label: 'Choice' }], {
      frameId: 0,
      documentId: 'doc-0',
    }),
  ).toBe(true);
  expect([pick.manual, await reads()]).toEqual([true, 1]);
  // Change answer on a filled row, and the agent's pick there.
  fill.renderReport(
    framesOf({ fields: 1, filled: [{ key: 'choice', label: 'Choice', shown: 'No' }] }),
  );
  const [answer] = state.reportFor.list;
  await fill.rowActs.changeRow(answer, ctx);
  await fill.rowActs.pickRow(answer, 'Yes', ctx);
  expect([answer.note.text, await reads()]).toEqual([
    '✓ Put in for you. No fill changes it now.',
    2,
  ]);
  expect(thrown, 'no read throws in the frame without the kit').toEqual([]);
});

// Review of PR 178: the next-step watch's read (busy, then the step's signature) still threw in a
// frame without the kit, the frame the snapshot reads above now read as null. Chrome then gives that
// frame null and reports the error on its page (Chromium 153, 2026-10-26), as it did for the snapshot
// reads that failed the Luna mock; the watch, reading every 150 ms now, did that twice as often.
test('the next-step watch reads a frame without the kit as nothing, without throwing there', async () => {
  const { fill, page, thrown, carrier } = await quotePanel({
    switches: { autoFollowUps: true, autoPages: true },
  });
  let fills = 0,
    reads = 0;
  const kit = {
    ...QUIET_KIT,
    signature: () => {
      reads++;
      return reads > 2 ? 'next' : 'same';
    },
    fill: () => {
      fills++;
      return framesOf({ fields: 1 })[0];
    },
  };
  // The page's document was replaced after the kit went in, so it has none for two reads; another
  // frame never has one. Then the kit is back, and the next step shows from its third read.
  page.frames = [
    { frameId: 0, kit: null },
    { frameId: 3, kit: null },
  ];
  fill.afterFill(framesOf({ advanced: 'Continue', signatureBefore: 'same', stepKey: 'Vehicles' }), {
    tabId: 7,
    carrier,
    page: 'Quote',
  });
  const tick = async () => {
    await vi.advanceTimersByTimeAsync(150);
    await flush();
  };
  await tick();
  await tick();
  expect([thrown, reads, fills]).toEqual([[], 0, 0]);
  page.frames = [
    { frameId: 0, kit },
    { frameId: 3, kit: null },
  ];
  for (let i = 0; i < 4; i++) await tick();
  expect([reads, fills], 'the same questions twice, the new ones not yet settled').toEqual([4, 0]);
  for (let i = 0; i < 4; i++) await tick();
  expect(thrown).toEqual([]);
  expect([reads, fills], 'the next step is filled, once').toEqual([5, 1]);
});

// The unit forms as stored, each time they are.
function unitFormsKept(/** @type {Awaited<ReturnType<typeof quotePanel>>} */ { chrome }) {
  /** @type {unknown[]} */
  const kept = [];
  chrome.api.storage.onChanged.addListener((changes) => {
    for (const [key, change] of Object.entries(
      /** @type {Record<string, { newValue?: unknown }>} */ (changes),
    ))
      if (key.startsWith('unitForms:')) kept.push([key.split(':').at(-1), change.newValue]);
  });
  return kept;
}

// W44-05, GEICO PA (2026-10-26): the agent left Vehicles during the van's form and confirmed "Yes,
// Discard Changes"; the van's form kept the van bound (unitForms), so back on Vehicles the next blank
// form was filled as the box truck, and the van was never added. A discarded form lets go of its unit.
test('a unit form the agent discards no longer holds its unit; other forms and clicks change nothing', async () => {
  const panel = await quotePanel({ carrier: geico, url: GEICO_QUOTE });
  const { record, state } = panel;
  const kept = unitFormsKept(panel);
  state.unitForms = { vehicles: { VAN: 0, OTHER: 1 }, drivers: { D: 0 }, trailers: {} };
  record.releaseDiscardedForms([{ list: 'vehicles', id: 'VAN', blank: false }]);
  const left = { vehicles: { OTHER: 1 }, drivers: { D: 0 }, trailers: {} };
  expect(state.unitForms).toEqual(left);
  await flush();
  expect(kept).toEqual([['7', left]]);
  // A form no fill bound, or none on screen: nothing to let go, nothing saved.
  record.releaseDiscardedForms([{ list: 'vehicles', id: 'NEW', blank: true }]);
  record.releaseDiscardedForms([]);
  await flush();
  expect([state.unitForms, kept.length]).toEqual([left, 1]);
});

// W44-05: only the agent's Yes to GEICO's discard question lets go of the forms on screen. "Discard
// Changes" only opens the question, and "No, please don't discard." keeps the form and its answers: let
// go there, the form the agent kept would be filled as the next unit picked (the mock's #action-modal).
test('only a confirmed discard, with the forms on screen, lets go of their units', async () => {
  const { usage, state } = await quotePanel({ carrier: geico, url: GEICO_QUOTE });
  state.unitForms = { vehicles: { VAN: 0 }, drivers: {}, trailers: {} };
  const click = (
    /** @type {string} */ text,
    /** @type {object[] | null} */ forms = [{ list: 'vehicles', id: 'VAN', blank: false }],
  ) => {
    usage.onRecorderMessage(
      message({ ra: 'usage', event: 'agent_click', page: '/quote', text, forms }),
      { tab: { id: 7 }, frameId: 0 },
    );
    return Object.keys(state.unitForms.vehicles);
  };
  for (const text of ['Discard Changes', "No, please don't discard.", 'Save and Continue'])
    expect(click(text), text).toEqual(['VAN']);
  expect(click('Yes, please discard.', null), 'no forms sent').toEqual(['VAN']);
  expect(click('Yes, please discard.'), 'the confirm lets go').toEqual([]);
  state.unitForms.vehicles.VAN = 0;
  expect(click('Yes, Discard Changes'), "the live run's words").toEqual([]);
});

// W44-01: the unit pickUnitToAdd found missing from the list with nothing to add it is an item the top
// frame's report leaves for the agent, holding its Continue; nothing for another frame, a halted fill,
// or when nothing is missing.
test("a unit missing from the list with no helper for it is left for the agent in the top frame's report", async () => {
  const { fill } = await quotePanel({ carrier: geico, url: GEICO_QUOTE });
  const record = {
    applicant: { ownerDrives: null },
    drivers: [
      { first: 'Pat', last: 'Owner' },
      { first: 'Sam', last: 'Second' },
    ],
  };
  const ctx = { carrier: geico, intake: { record }, unitMissing: { list: 'drivers', index: 1 } };
  const frame = (/** @type {number} */ frameId, extra = {}) => ({
    frameId,
    result: {
      noData: /** @type {{ label: string, path: string, note: string }[]} */ ([]),
      blockers: /** @type {string[]} */ ([]),
      ...extra,
    },
  });
  const results = [frame(3), frame(0, { blockers: ['continue: none to click'] })];
  fill.noteMissingUnit(results, ctx);
  expect(results[0].result).toEqual({ noData: [], blockers: [] });
  const top = results[1].result;
  expect([top.noData.map((x) => [x.label, x.path]), top.blockers]).toEqual([
    [['Add Driver', 'drivers[1]']],
    ['continue: none to click', 'needs you: Add Driver'],
  ]);
  expect(top.noData[0].note).toMatch(/^Sam Second \(driver 2 of the intake\)/);
  const halted = [frame(0, { halted: true })];
  fill.noteMissingUnit(halted, ctx);
  expect(halted[0].result.noData.length).toBe(0);
  const none = [frame(0)];
  fill.noteMissingUnit(none, { ...ctx, unitMissing: null });
  expect(none[0].result.noData.length).toBe(0);
});

// Audit 2026-11-07, GAP-02: a list holding as many rows as the intake or more that isn't the intake's
// was said only in the usage log. Each intake unit not on it, and the rows the intake doesn't have,
// are left for the agent in the top frame's report; nothing is added or deleted.
test("a full unit list that isn't the intake's leaves its missing units and extra rows for the agent", async () => {
  const record = recordOf({
    vehicles: [{ vin: '1FTBR3X80MKA12341' }, { vin: '1FTBR3X80MKA12342' }],
  });
  const { fill, state, page, logged } = await quotePanel({
    carrier: geico,
    url: GEICO_QUOTE,
    record,
    switches: { autoAdvance: true },
  });
  let shown = { rows: 3, shown: [true, false] };
  /** What each fill was asked to add (plan steps that click the list's "+"). @type {unknown[][]} */
  const adds = [];
  page.kit = {
    ...QUIET_KIT,
    step: () => 'Vehicles',
    unitFormsNow: () => [],
    unitList: (/** @type {string} */ selector) =>
      selector === geico.unitLists?.find((s) => s.steps.includes('Vehicles'))?.selector
        ? shown
        : null,
    fill: (/** @type {{ kind: string, action?: string }[]} */ plan) => {
      adds.push(
        plan.filter(
          (s) => s.kind === 'action' && /^add(Vehicle|Trailer|Unit)/i.test(String(s.action)),
        ),
      );
      return {
        ...framesOf({
          fields: 1,
          stepKey: 'Vehicles',
          filled: [{ key: 'k', label: 'Name', shown: 'Yes' }],
        })[0],
        blockers: [],
      };
    },
  };
  const filled = async () => {
    await fill.fillPage();
    await flush();
    return state.reportFor.list
      .filter((/** @type {{ type: string }} */ r) => r.type === 'need')
      .map((/** @type {{ x: { label: string, path: string | null, note: string } }} */ { x }) => x);
  };
  const needs = await filled();
  // Both items, exactly as the list's gaps word them: the second vehicle, and two rows too many.
  const expected = [
    unitMissingItem(geico, record, { list: 'vehicles', index: 1 }),
    unitExtraRowsItem(geico, ['vehicles', 'trailers'], 2),
  ];
  expect(needs.map((x) => [x.label, x.note])).toEqual(expected.map((x) => [x.label, x.note]));
  expect(expected.map((x) => x.label)).toEqual(['Add Vehicle', 'Check the vehicle list']);
  expect(needs[0].note).toMatch(/Vehicle 2 of the intake isn't on GEICO's list/);
  expect(needs[1].note).toMatch(/GEICO's vehicle list has 2 rows the intake doesn't: check them/);
  expect(adds, 'nothing added').toEqual([[]]);
  // Both hold Continue, beside the usage log's own count of the list (pickUnitToAdd's note).
  expect(eventsOf(logged, 'fill_run').at(-1)?.blockerList).toEqual([
    'needs you: Add Vehicle',
    'needs you: Check the vehicle list',
    'list: 3 rows for 2 units, 1 shown, 0 saved by a fill',
  ]);
  // The intake's list exactly: no gaps.
  shown = { rows: 2, shown: [true, true] };
  expect(await filled()).toEqual([]);
  // On a new quote, a list still short of the intake's second vehicle is one the fill adds it to: not a gap.
  shown = { rows: 1, shown: [true, false] };
  state.doneActions = new Set();
  state.reports.clear();
  expect(await filled()).toEqual([]);
  expect(adds.map((steps) => steps.length > 0)).toEqual([false, false, true]);
});

// The maintainer, 2026-10-26: "Save the unfinished recording" said "Couldn't open it: A requested
// file or directory could not be found", and the button stayed. Its recording was gone from the
// browser (saved by another panel). Said in words, and the button drawn again.
test('an unfinished recording already gone is said so, and the button is drawn again', async () => {
  const root = fakeFileSystem();
  const { devRecording, state } = await quotePanel();
  await leftRecording(root, { id: 'geico-old', started: '2026-11-01T10:00:00.000Z' });
  await leftRecording(root, { id: 'geico-new', started: '2026-11-02T10:00:00.000Z' });
  // The button is said from what is left: the newest first.
  put(state, { devrec: { on: false, status: 'Recording 0:05 · 3 events.', unfinished: null } });
  await devRecording.renderUnfinished();
  expect(state.devrec).toEqual({
    on: false,
    status: 'Recording 0:05 · 3 events.',
    unfinished: { id: 'geico-new', label: 'Save 2 unfinished recordings, one by one' },
  });
  // Gone meanwhile: another panel saved it.
  const recordings = await root.getDirectoryHandle('recordings');
  await recordings.removeEntry('geico-new');
  await devRecording.recoverRecording();
  expect(state.devrec.status).toBe(
    'That recording is no longer in this browser: another panel already saved it.',
  );
  expect(state.devrec.unfinished, 'drawn again from what is left').toEqual({
    id: 'geico-old',
    label: 'Save the unfinished recording',
  });
  const { getDirectoryHandle } = recordings;
  recordings.getDirectoryHandle = async () => {
    throw new Error('disk full');
  };
  await devRecording.recoverRecording();
  expect([state.devrec.status, state.devrec.unfinished]).toEqual([
    "Couldn't open it: disk full",
    null,
  ]);
  recordings.getDirectoryHandle = getDirectoryHandle;
  // Not the one recording now; none, no button.
  await devRecording.startRecording();
  const now = state.recording.store.manifest.id;
  vi.setSystemTime(Date.now() + 60_000);
  await devRecording.renderUnfinished();
  expect(state.devrec.unfinished).toEqual({
    id: 'geico-old',
    label: 'Save the unfinished recording',
  });
  await recordings.removeEntry('geico-old');
  await devRecording.renderUnfinished();
  expect([[...recordings.children.keys()], state.devrec.unfinished]).toEqual([[now], null]);
});

/** A recording's events as kept so far, with their times left out unless asked. @param {Awaited<ReturnType<typeof quotePanel>>['state']} state @param {string} [kind] */
const recorded = async (state, kind) =>
  /** @type {Record<string, unknown>[]} */ (
    /** @type {unknown} */ (await state.recording.store.events())
  ).filter((e) => !kind || e.kind === kind);

// REC-14 (audit 2026-11-07): an AI apply and the agent's own panel answer wrote the same "fill"
// marker as a fill, and their answers said nothing to the recording.
test("a recording's fill marker says what went in, and AI applies and picks from a row ask the kit to say what they do", async () => {
  fakeFileSystem();
  const panel = await quotePanel({
    carrier: {
      id: 'progressive',
      name: 'Progressive',
      stopSteps: { 'Payment Information': 'Yours.' },
    },
  });
  const { assistant, core, devRecording, fill, state, page, carrier, usageLog } = panel;
  await usageLog.saveSettings({ lunaAuto: true });
  const question = {
    key: 'choice',
    label: 'Choice',
    controlKind: 'radio',
    options: ['Yes', 'No'],
    current: '',
  };
  let current = '';
  /** What the kit was told with each answer. @type {Record<string, unknown>[]} */
  const told = [];
  page.kit = {
    ...QUIET_KIT,
    answerEdits: () => [],
    fill: () => framesOf({ fields: 1 })[0],
    decisionSnapshot: () =>
      JSON.stringify([
        'Quote',
        [{ key: 'choice', label: 'Choice', kind: 'radio', options: ['Yes', 'No'], current }],
      ]),
    answer: (
      /** @type {{ value: string }[]} */ [a],
      /** @type {unknown} */ _snapshots,
      /** @type {unknown} */ _token,
      /** @type {Record<string, unknown>} */ options,
    ) => {
      told.push(options);
      current = a.value;
      return [{ key: 'choice', label: 'Choice', ok: true, shown: a.value }];
    },
  };
  const ctx = { tabId: 7, page: 'Quote', carrier };
  // The AI's pick put in, then the agent's own from a filled row.
  const putIn = async () => {
    current = '';
    state.aiCache.clear();
    state.agentKeys.clear();
    const { frames } = await answeredBefore(panel, question, 'No');
    fill.renderReport(frames);
    await assistant.runAssist(frames, ctx);
    fill.renderReport(
      framesOf({ fields: 1, filled: [{ key: 'choice', label: 'Choice', shown: 'No' }] }),
    );
    const [row] = state.reportFor.list;
    await fill.rowActs.changeRow(row, ctx);
    await fill.rowActs.pickRow(row, 'Yes', ctx);
    await flush();
  };
  // The carrier's stop steps go along too: after a reload no fill has told the page about them.
  const stopSteps = ['Payment Information'];
  await putIn();
  expect(told, "no recording: the kit isn't asked to say it").toEqual([
    { stopSteps },
    { stopSteps, by: 'agent' },
  ]);
  await devRecording.startRecording();
  // The traced tab: only the recording's own, while it runs.
  expect([core.traced(7), core.traced(5)]).toEqual([true, false]);
  told.length = 0;
  await putIn();
  expect(told).toEqual([
    { stopSteps, trace: true },
    { stopSteps, by: 'agent', trace: true },
  ]);
  await fill.fillPage();
  expect((await recorded(state, 'fill')).map((e) => [e.what, e.on])).toEqual([
    ['ai', true],
    ['ai', false],
    ['pick', true],
    ['pick', false],
    ['fill', true],
    ['fill', false],
  ]);
  state.recording.stopping = true;
  expect(core.traced(7)).toBe(false);
});

// REC-04 (audit 2026-11-07; W44-23): with the panel on another tab, each new document of the recorded
// tab lost the trace, nothing said so, and a closed recorded tab left the recording running empty.
test('the recording follows its own tab whatever tab the panel follows, says when the panel is away, and ends with the tab', async () => {
  fakeFileSystem();
  const saved = fakeDownloads();
  const chrome = withSettings({ aiOn: false, autoPages: false, autoFollowUps: false });
  for (const id of [4, 9]) chrome.openTab({ ...quoteTab(id, 'DriverInfo'), active: id === 4 });
  chrome.openTab({ id: 5, url: 'https://mail.test/', active: false });
  chrome.api.storage.session.data.set('intake', intakeOf());
  chrome.api.storage.session.data.set('session', { id: 's1', intakeId: 'intake-A' });
  const { devRecording, state } = await openPanel({ chrome });
  expect(state.tab.id).toBe(4);
  await devRecording.startRecording();
  const second = async () => {
    await vi.advanceTimersByTimeAsync(1000);
    await flush();
  };
  // The agent goes to another tab: Chrome says so, and the panel follows it (a rater's) or not.
  const front = async (/** @type {number} */ id) => {
    for (const tab of chrome.tabs.values()) tab.active = tab.id === id;
    chrome.events.tabs.onActivated.fire({ tabId: id, windowId: 1 });
    await flush(20);
  };
  const said = async () =>
    (await recorded(state, 'panel')).map((e) => [e.away, e.followed, e.recorded]);
  await second();
  expect(await said(), 'on the recorded tab: nothing to say').toEqual([]);
  expect(state.devrec.status).toMatch(/^Recording 0:01 · \d+ events\.$/);
  await front(5);
  expect(
    [state.tab.id, await said()],
    "looking at a site that isn't a rater keeps the panel on the quote",
  ).toEqual([4, []]);
  // The panel follows another tab: said once in the timeline, and on the panel's line while it lasts.
  await front(9);
  expect(state.tab.id).toBe(9);
  await second();
  await second();
  expect(await said()).toEqual([[true, 9, 4]]);
  expect(state.devrec.status).toMatch(
    /The panel is on another tab: only the tab the recording began on is recorded/,
  );
  // A new document in the recorded tab gets the trace, with the recorder and the carrier's adapter.
  const traces = () =>
    chrome
      .callsTo('scripting.executeScript')
      .map(([x]) => /** @type {import('./chrome-fake.js').Injection} */ (x))
      .filter((x) => x.files?.some((f) => f.endsWith('/trace.js')))
      .map(({ target, files }) => [
        target.tabId,
        target.allFrames,
        files?.map((f) => f.split('/').pop()),
      ]);
  const before = traces().length;
  for (const [id, status] of /** @type {const} */ ([
    [4, 'loading'],
    [7, 'complete'],
    [4, 'complete'],
  ])) {
    chrome.events.tabs.onUpdated.fire(id, { status }, { ...chrome.tabs.get(id), id });
    await flush();
  }
  expect(traces().slice(before)).toEqual([
    [4, true, ['progressive.js', 'field-key.js', 'recorder.js', 'trace.js']],
  ]);
  // Back on it: said, and the panel's own reinjection (ensureRecorder) does it again.
  await front(4);
  await second();
  expect((await said()).map(([away]) => away)).toEqual([true, false]);
  expect(state.devrec.status).not.toMatch(/another tab/);
  const injected = chrome.callsTo('scripting.executeScript').length;
  await devRecording.recordedTabUpdated(4, { status: 'complete' });
  expect(chrome.callsTo('scripting.executeScript').length).toBe(injected);
  // Review of PR #383: noted as the panel changes tab, not only at the line's next render, so a
  // move away and back within a second is in the timeline too.
  await front(9);
  await front(4);
  expect((await said()).map(([away]) => away)).toEqual([true, false, true, false]);
  // Another tab closed: nothing; the recorded one: the recording is saved, saying why.
  chrome.events.tabs.onRemoved.fire(9, {});
  await flush();
  expect(state.recording?.stopping).toBe(false);
  chrome.events.tabs.onRemoved.fire(4, {});
  await second();
  expect(state.recording).toBe(null);
  expect(state.devrec.status).toMatch(
    /^The recorded tab was closed\. Saved recording-progressive-.+\.zip \(\d+ events\) to Downloads\./,
  );
  const events = (await saved.files(0))['events.jsonl']
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(events.filter((e) => e.kind === 'panel').at(-1)).toMatchObject({
    closed: true,
    recorded: 4,
  });
});

// REC-01 (audit 2026-11-07): the recording didn't say which fill run it was, nor what it left and
// why; those facts were in the usage log only.
test('a recording copies in the usage events of its own quote as they are logged, and its fill ends name their run', async () => {
  fakeFileSystem();
  fakeDownloads();
  vi.stubGlobal(
    'fetch',
    async (/** @type {string} */ _url, /** @type {{ body: string }} */ init) => {
      const { events } = JSON.parse(init.body);
      sent.push(...events.map((/** @type {{ type: string }} */ e) => e.type));
      return {
        ok: true,
        status: 200,
        json: async () => ({ accepted: events.length, duplicates: 0, rejected: [] }),
      };
    },
  );
  /** @type {string[]} */
  const sent = [];
  const chrome = withSettings({
    aiOn: false,
    autoPages: false,
    autoFollowUps: true,
    checkBeforeContinue: false,
  });
  chrome.openTab({ ...quoteTab(7, 'DriverInfo'), active: true });
  chrome.api.storage.session.data.set('intake', intakeOf());
  chrome.api.storage.session.data.set('session', { id: 's1', intakeId: 'intake-A' });
  const { coordinator, devRecording, fill, state, usageLog } = await openPanel({ chrome });
  state.quoteOwners.set(7, 'intake-A');
  // The page kit, whose every answer is a filled question.
  /** How each fill was asked, as the kit fills. @type {unknown[][]} */
  const asked = [];
  fakePage(chrome, () => [
    {
      frameId: 0,
      kit: {
        ...QUIET_KIT,
        fill: () => {
          const f = state.fillingFor;
          asked.push([f.run, f.how, f.page, f.stopping, f.how === 'follow-up' ? f.auto : null]);
          return framesOf({ fields: 1, filled: [{ key: 'k', label: 'Name', shown: 'Yes' }] })[0];
        },
        capture: () => ({
          isTopFrame: true,
          page: 'DriverInfo',
          step: '',
          buttons: [],
          messages: [],
          controls: [{ kind: 'text', label: 'Name' }],
        }),
      },
    },
  ]);
  const usageEvents = async () =>
    (await recorded(state, 'usage')).map((e) => [
      e.t,
      e.frame,
      /** @type {{ type: string }} */ (e.event).type,
    ]);
  await devRecording.startRecording();
  const { store } = state.recording;
  const { length } = await usageEvents();
  const t = Date.now();
  await usageLog.log(
    { type: 'fill_run', run: 'r1' },
    { type: 'fill_field', run: 'r1', result: 'failed' },
  );
  expect((await usageEvents()).slice(length)).toEqual([
    [t, 0, 'fill_run'],
    [t, 0, 'fill_field'],
  ]);
  await usageLog.log({ type: 'page_view', session: 's2' });
  expect((await usageEvents()).length, "another quote's are not").toBe(length + 2);
  // A fill's end marker names its run, how it was asked and its page.
  const fills = async () =>
    (await recorded(state, 'fill')).map((e) => [
      e.on,
      e.how ?? null,
      e.page ?? null,
      e.run ?? null,
    ]);
  /** @type {Record<string, unknown>[]} */
  const runs = [];
  usageLog.onLogged((events) => runs.push(...eventsOf(events, 'fill_run')));
  await fill.fillPage();
  await fill.fillPage({ auto: 'page' });
  await fill.fillPage({ confirmed: 'same' });
  await fill.fillPage({ continuing: true });
  state.autoPages.add('DriverInfo');
  coordinator.scheduleAutoFill('DriverInfo');
  await vi.advanceTimersByTimeAsync(600);
  await flush(20);
  expect(runs.length).toBe(5);
  const hows = ['agent', 'page', 'looks-right', 'continue', 'follow-up'];
  expect(asked).toEqual(
    hows.map((how, i) => [
      runs[i].run,
      how,
      'DriverInfo',
      false,
      how === 'follow-up' ? true : null,
    ]),
  );
  // (A follow-up's own end marker names no run today: autoFill lets go of fillingFor before it ends.)
  expect((await fills()).slice(0, 8)).toEqual(
    hows.slice(0, 4).flatMap((how, i) => [
      [true, null, null, null],
      [false, how, 'DriverInfo', runs[i].run],
    ]),
  );
  // A problem report keeps the page's layout as it is (REC-08), once the report is on its way.
  await vi.advanceTimersByTimeAsync(5000);
  await flush(20);
  sent.length = 0;
  /** @type {Record<string, unknown>[]} */
  const layouts = [];
  usageLog.onLogged((events) =>
    layouts.push(
      ...eventsOf(events, 'page_layout').map((e) => ({
        reason: e.reason,
        after: sent.includes('problem_report'),
      })),
    ),
  );
  state.lastLayouts.clear();
  /** @type {HTMLTextAreaElement} */ (control('problem-text')).value = 'It picked the wrong limit';
  control('send-problem').click();
  await flush(20);
  await vi.advanceTimersByTimeAsync(5000);
  await flush(20);
  expect(layouts).toEqual([{ reason: 'problem', after: true }]);
  // Nothing once the recording is stopping, before it lets go of the log too.
  const { count } = store;
  state.recording.stopping = true;
  await usageLog.log({ type: 'fill_run', run: 'r9' });
  expect(store.count).toBe(count);
  state.recording.stopping = false;
  const stopping = devRecording.stopRecording();
  await vi.advanceTimersByTimeAsync(1000);
  await stopping;
  await usageLog.log({ type: 'page_view' });
  expect(store.count, 'nor after it').toBe(count);
});

// The usage log tells its taps each event as it is logged, until they let go.
test('a recording copies in the usage events of its own quote as they are logged, and its fill ends name their run (part 2)', async () => {
  const { usageLog } = await loadPanel();
  /** @type {unknown[]} */
  const told = [];
  const off = usageLog.onLogged((events, at) =>
    told.push([events.map((e) => /** @type {{ type: string }} */ (e).type), at.session]),
  );
  await usageLog.log({ type: 'page_view' });
  off();
  await usageLog.log({ type: 'page_view' });
  expect(told).toEqual([[['page_view'], null]]);
});

// REC-05 (audit 2026-11-07): nothing showed what the page looked like at a failure.
test("a fill that ended with something failed, left or holding Continue, and a note, keep the page's layout in the recording", async () => {
  fakeFileSystem();
  const { chrome, devRecording, state, page } = await quotePanel({
    carrier: { id: 'amwins', name: 'AmWINS', layoutSteps: ['Drivers'] },
    url: AMWINS_APP,
  });
  /** What was asked of the page's kit, by method. @type {string[]} */
  const asked = [];
  const layoutNow = { isTopFrame: true, page: '/application', step: 'Drivers', controls: [{}, {}] };
  const kit = Object.fromEntries(
    ['capture', 'fill', 'answer', 'stop', 'clear', 'markKey'].map((name) => [
      name,
      () => {
        asked.push(name);
        return name === 'capture' ? layoutNow : undefined;
      },
    ]),
  );
  page.frames = [
    { frameId: 0, kit },
    { frameId: 2, kit: { capture: () => ({ isTopFrame: false, controls: [] }) } },
  ];
  await devRecording.startRecording();
  // The kit's fill ended, as the page's trace says it.
  const ended = (/** @type {Record<string, number>} */ left) => {
    let took = false;
    devRecording.onTraceMessage(
      message({
        ra: 'trace',
        events: [
          {
            kind: 'kit',
            what: 'run',
            t: Date.now(),
            on: false,
            filled: 3,
            failed: 0,
            leftRequired: 0,
            blockers: 0,
            ...left,
          },
        ],
      }),
      { tab: { id: 7 }, frameId: 0 },
      (/** @type {{ ok: boolean }} */ r) => {
        took = r.ok;
      },
    );
    expect(took).toBe(true);
  };
  const moments = () => recorded(state, 'moment');
  ended({});
  await flush();
  expect([await moments(), asked], 'a fill that left nothing: no moment').toEqual([[], []]);
  // Asked as the kit's run ends, while the panel's fill is still under way: read once it has ended
  // (a capture during a fill could catch the page half filled, or get in the fill's way).
  state.filling = true;
  // The panel is on another tab by then.
  const recordedTab = state.tab;
  state.tab = { ...recordedTab, id: 9 };
  const callsBefore = chrome.callsTo('scripting.executeScript').length;
  ended({ failed: 1, leftRequired: 2 });
  await vi.advanceTimersByTimeAsync(300);
  expect(asked, 'never read while filling').toEqual([]);
  state.filling = false;
  await vi.advanceTimersByTimeAsync(300);
  await flush();
  expect(asked, 'read once').toEqual(['capture']);
  expect(
    chrome
      .callsTo('scripting.executeScript')
      .slice(callsBefore)
      .map(([x]) => /** @type {import('./chrome-fake.js').Injection} */ (x).target.tabId)
      .every((id) => id === 7),
    'the recorded tab, not the one in front',
  ).toBe(true);
  state.tab = recordedTab;
  expect((await moments()).map((e) => [e.why, e.layout, e.fields])).toEqual([
    ['fill ended: 1 failed, 2 left for you', 'layouts/0001.json', 2],
  ]);
  const layout = JSON.parse((await state.recording.store.layoutFiles())['layouts/0001.json']);
  expect([
    layout.kind,
    layout.version,
    layout.note,
    layout.page,
    layout.step,
    layout.frames.length,
  ]).toEqual([
    'page-capture',
    2,
    'fill ended: 1 failed, 2 left for you',
    '/application',
    'Drivers',
    1,
  ]);
  ended({ blockers: 1 });
  await flush();
  expect((await moments()).at(-1)?.why).toBe('fill ended: 1 holding Continue');
  // A note takes one too, with its words; a capture taken meanwhile is a note naming its file.
  expect(devRecording.noteRecording('waited too long')).toBe(true);
  await flush();
  devRecording.noteCaptured('capture-amwins-x-001-application.json');
  expect(
    (await recorded(state))
      .filter((e) => e.kind === 'note' || e.kind === 'moment')
      .slice(2)
      .map((e) => [e.kind, e.text ?? e.why, e.note ?? e.capture ?? null]),
  ).toEqual([
    ['note', 'waited too long', null],
    ['moment', 'note', 'waited too long'],
    [
      'note',
      'capture capture-amwins-x-001-application.json',
      'capture-amwins-x-001-application.json',
    ],
  ]);
  expect(new Set(asked), 'it only reads the page').toEqual(new Set(['capture']));
});

// REC-15 (audit 2026-11-07): an unfinished recording could not be removed.
test("Discard deletes an unfinished recording only once the developer confirms it can't be undone", async () => {
  const root = fakeFileSystem();
  // Asked in the panel (#463): no browser dialog.
  vi.stubGlobal('confirm', () => {
    throw new Error('no browser dialog');
  });
  const { devRecording, state } = await quotePanel();
  await leftRecording(root, { id: 'geico-x', started: '2026-11-02T10:00:00.000Z' });
  const recordings = await root.getDirectoryHandle('recordings');
  await devRecording.renderUnfinished();
  await devRecording.discardUnfinished();
  expect([...recordings.children.keys()], 'not on the first Discard').toEqual(['geico-x']);
  expect(state.devrec.status).toMatch(
    /^Discard again to delete the unfinished recording geico-x .*can't be undone.$/,
  );
  await devRecording.discardUnfinished();
  expect([[...recordings.children.keys()], state.devrec.status, state.devrec.unfinished]).toEqual([
    [],
    'Deleted the unfinished recording geico-x.',
    null,
  ]);
});

// Audit 2026-11-07, LEARN-14: a report has a kind from the box's list and a reference the agent can
// quote, the first eight characters of its event id.
test('a problem report is logged with its kind, and the footer says its reference', async () => {
  const at = new Date(2026, 10, 9, 14, 5);
  const { usagePanel } = await loadPanel();
  expect(usagePanel.problemSaid('queued', { state: 'ok' }, false, at, '1A2B3C4D')).toMatch(
    /It goes to TNI with the next upload. Reference: 1A2B3C4D.$/,
  );
  const chrome = withSettings({ aiOn: false });
  chrome.openTab({ ...quoteTab(7, 'DriverInfo'), active: true });
  const { usageLog } = await openPanel({ chrome });
  /** @type {Record<string, unknown>[]} */
  const reports = [];
  usageLog.onLogged((events) => reports.push(...eventsOf(events, 'problem_report')));
  const kinds = ['wrong-answer', 'stuck', 'missing-question', 'slow', 'other'];
  const box = /** @type {HTMLSelectElement} */ (control('problem-kind'));
  expect([...box.options].map((o) => o.value)).toEqual(expect.arrayContaining(kinds));
  for (const kind of kinds) {
    box.value = kind;
    /** @type {HTMLTextAreaElement} */ (control('problem-text')).value = `It went wrong: ${kind}`;
    control('send-problem').click();
    await flush(20);
    const report = reports.at(-1);
    expect([report?.type, report?.carrier, report?.page, report?.kind]).toEqual([
      'problem_report',
      'progressive',
      'DriverInfo',
      kind,
    ]);
    const ref = String(report?.id).replace(/-/g, '').slice(0, 8).toUpperCase();
    expect(ref).toMatch(/^[0-9A-F]{8}$/);
    expect(control('problem-said').textContent).toMatch(new RegExp(` Reference: ${ref}\\.$`));
  }
  expect(reports.length).toBe(kinds.length);
});

// Audit 2026-11-07, DATA-05: the agent fixing a flagged value checks its card off, breaking it
// again reopens it; a check the value alone doesn't settle, and an info note, stay as they were.
test("a check on a field follows the agent's edit of it: fixed, it is checked; broken again, open", async () => {
  const flagged = () => ({
    done: [2],
    warnings: [
      { code: 'dob.invalid', level: 'check', path: 'drivers[0].dob', msg: 'Not a date.' },
      { code: 'dob.unusual-age', level: 'check', path: 'drivers[0].dob', msg: 'Unusual age.' },
      { code: 'vin.missing', level: 'check', path: 'vehicles[0].vin', msg: 'No VIN.' },
      { code: 'dob.invalid', level: 'info', path: 'drivers[0].dob', msg: 'Not a date.' },
    ],
  });
  const { record, state } = await coveragePanel(
    {},
    {
      drivers: [{ first: 'Pat', last: 'Owner', dob: '13/45/1980' }],
      vehicles: [{ vin: '1FTBR3X80MKA12341' }],
    },
  );
  const intake = flagged();
  expect(record.followChecks(intake, 'drivers[0].dob', '04/12/1980', 2026)).toBe(true);
  expect(intake.done, 'a valid date: checked; the age check and the note as they were').toEqual([
    2, 0,
  ]);
  expect(record.followChecks(intake, 'drivers[0].dob', '04/12/1980', 2026), 'nothing new').toBe(
    false,
  );
  expect(record.followChecks(intake, 'drivers[0].dob', '13/45/1980', 2026)).toBe(true);
  expect(intake.done, 'broken again: open').toEqual([2]);
  expect(record.followChecks(intake, 'vehicles[0].vin', '', 2026)).toBe(true);
  expect(intake.done, 'the VIN emptied: missing again').toEqual([]);
  // The agent's edits in the panel do the same, and the checks are drawn again.
  Object.assign(state.intake, flagged());
  record.renderWarnings();
  const drawn = () => JSON.stringify(state.checks);
  const before = drawn();
  await record.agentEdit('drivers[0].dob', '04/12/1980', 'date');
  expect(state.intake.done).toEqual([2, 0]);
  const fixed = drawn();
  expect(fixed).not.toBe(before);
  await record.agentEdit('drivers[0].dob', '13/45/1980', 'date');
  expect(state.intake.done).toEqual([2]);
  expect(drawn()).not.toBe(fixed);
  // The checks' count follows it at once.
  const i =
    state.intake.warnings.push({
      code: 'email.invalid',
      level: 'check',
      path: 'applicant.email',
      msg: 'Not an email.',
    }) - 1;
  record.renderWarnings();
  const { open } = state.checks;
  await record.agentEdit('applicant.email', 'pat@avery.test', 'text');
  expect([state.intake.done.includes(i), state.checks.open]).toEqual([true, open - 1]);
});

// The header's carrier logo shared .rater-logo with the Open a rater card's buttons, whose padding
// squeezed the 15px image to a few pixels (the maintainer, 2026-11-09). Its class is its own: one
// rule sizes it, with no padding, at a readable height.
test('the header carrier logo has its own class, sized by one rule without padding', async () => {
  await loadPanel();
  expect(control('site-logo').className).toBe('carrier-logo');
  const rules = [
    ...panelStylesheet().matchAll(/(^|[\s,}])\.carrier-logo(?![\w-])[^{]*\{([^}]*)\}/g),
  ].map((m) => m[2]);
  expect(rules.length, 'one rule styles the header logo').toBe(1);
  expect(rules[0]).not.toMatch(/padding/);
  expect(
    Number(rules[0].match(/(?:^|;)\s*height:\s*(\d+)px/)?.[1]),
    rules[0],
  ).toBeGreaterThanOrEqual(20);
});

// Issue #587: free-text typing coalesces into one settled field_change usage event while keeping
// agent-edit bookkeeping immediate, choice/date controls unchanged, and causal log ordering intact.
const TYPED_RECORD = { applicant: { email: 'jordan@avery.test', name: 'Avery Freight' } };
const AMWINS_TYPED = {
  id: 'amwins',
  name: 'AmWINS',
  layoutSteps: amwins.layoutSteps,
  autoFillUrl: /amwins\.test/,
};
const TYPED_PAGE = '/application/businessauto';

test('real scheduleAutoFill/autoFill (including no-op auto fills that log fill_run on unfamiliar/held/advanceDue) does not split multi-tick free-text typing, while alternating step and no-step ticks coalesce with the known step', async () => {
  const chrome = withSettings({ aiOn: false });
  const { fill, usage, usageLog, state, logged, page } = await quotePanel({
    chrome,
    carrier: AMWINS_TYPED,
    record: recordOf(TYPED_RECORD),
    url: `https://amwins.test${TYPED_PAGE}`,
    switches: { autoFollowUps: true, autoAdvance: true, checkBeforeContinue: true },
  });
  const session = usageLog.currentSession();
  let fills = 0;
  // Real conditions that force autoFill to log its run even when filled/clicked are 0.
  let report = framesOf({
    fields: 5,
    stepKey: 'Insured Info',
    kept: [{ key: 'desc', label: 'Operations Description' }],
    unknown: [{ key: 'u1', label: 'Extra question', controlKind: 'text' }],
    held: 'check',
    advanceDue: 'none',
    blockers: [],
  })[0];
  page.kit = {
    ...QUIET_KIT,
    fill: () => {
      fills++;
      return structuredClone(report);
    },
  };
  state.filled.set('desc', { path: 'operations.whatHaul', shown: 'General freight' });
  state.autoPages.add(TYPED_PAGE);
  fill.renderReport([structuredClone(report)]);
  /** @type {unknown[]} */
  const replies = [];
  const send = (/** @type {Record<string, unknown>} */ m) =>
    usage.onRecorderMessage(
      message({ ra: 'usage', event: 'field_changes', page: TYPED_PAGE, ...m }),
      { tab: { id: 7 }, frameId: 0 },
      (/** @type {unknown} */ r) => replies.push(r),
    );
  const pass = async (/** @type {number} */ ms) => {
    for (let left = ms; left > 0; left -= 300) {
      await vi.advanceTimersByTimeAsync(Math.min(300, left));
      await flush();
    }
  };
  let keysSaved = 0;
  chrome.api.storage.onChanged.addListener((changes) => {
    if ('agentEditedKeys' in /** @type {object} */ (changes)) keysSaved++;
  });

  // Alternating stepped and step-less ticks (real AmWINS/GEICO behavior) + autoFill logging fill_run every tick!
  const ticks = [
    ['General freight', 'General freight - ', 'Insured Info'],
    ['General freight - ', 'General freight - dry', undefined],
    ['General freight - dry', 'General freight - dry van', 'Insured Info'],
    ['General freight - dry van', 'jordan@', undefined],
    ['jordan@', 'jordan@avery.test', undefined],
  ];
  let lastTick = '';
  for (const [i, [before, after, step]] of ticks.entries()) {
    if (i === ticks.length - 1) state.labels.set('desc', 'Updated Operations Description');
    lastTick = new Date().toISOString();
    const savedBefore = keysSaved;
    send({
      ...(step ? { step } : {}),
      changes: [
        {
          key: 'desc',
          q: null,
          label: 'Operations Description',
          kind: 'text',
          before,
          after,
          agent: true,
        },
      ],
    });
    // At once, on every tick: the key is the agent's, its row says their answer, and the recorder is answered.
    expect(state.agentKeys.get(TYPED_PAGE)?.has('desc'), 'agent key protected immediately').toBe(
      true,
    );
    const row = state.reportFor.list.find((/** @type {{ key: string }} */ r) => r.key === 'desc');
    expect([row.value, row.head.tag.text], 'their answer on its row').toEqual([after, 'You']);
    expect(replies, 'acknowledged immediately').toEqual(
      Array.from({ length: i + 1 }, () => ({ ok: true })),
    );
    await flush();
    expect(keysSaved, "the agent's keys kept on every tick").toBeGreaterThan(savedBefore);
    if (i < ticks.length - 1) await pass(1500);
  }
  expect(fills, 'real autoFill ran between typing ticks').toBeGreaterThanOrEqual(4);
  expect(
    eventsOf(logged, 'fill_run').filter((e) => e.auto === true).length,
    'no-op autoFill logged fill_run on unfamiliar/held/advanceDue',
  ).toBeGreaterThanOrEqual(4);
  expect(
    eventsOf(logged, 'field_change').length,
    'no partial field_change written despite auto fill_run logging and missing steps',
  ).toBe(0);

  // Quiet interval (4 s) flushes the one settled event, keeping the known step and last tick's timestamp
  await pass(4000);
  const changes = eventsOf(logged, 'field_change');
  expect(changes.length, 'exactly one field_change event after settling').toBe(1);
  const {
    page: where,
    step,
    label,
    change,
    vsAutofill,
    matchesIntake,
    t,
    session: id,
    intakeId,
  } = changes[0];
  // The known step kept though the trailing ticks had none, the label refreshed on a later tick, the
  // change from the first before to the final after, compared with the intake on the final value, at
  // the last recorder tick, not when it was flushed.
  expect({ where, step, label, change, vsAutofill, matchesIntake, t, id, intakeId }).toEqual({
    where: TYPED_PAGE,
    step: 'Insured Info',
    label: 'Updated Operations Description',
    change: 'edited',
    vsAutofill: 'different',
    matchesIntake: ['applicant.email'],
    t: lastTick,
    id: session?.id,
    intakeId: 'intake-A',
  });

  // Conversely: starting step-less then gaining a step upgrades to the known step, AND an autoFill
  // that actually fills a follow-up question flushes the pending text edit FIRST.
  logged.length = 0;
  report = framesOf({
    fields: 5,
    stepKey: 'Insured Info',
    filled: [{ key: 'follow', label: 'Follow-up', controlKind: 'select', shown: 'Yes' }],
    blockers: [],
  })[0];
  const typed = (/** @type {string} */ before, /** @type {string} */ after) => [
    { key: 'box2', q: null, label: 'Notes 2', kind: 'text', before, after, agent: true },
  ];
  send({ changes: typed('', 'a') });
  send({ step: 'Underwriting', changes: typed('a', 'ab') });
  await pass(600);
  expect(
    logged.slice(0, 2).map((e) => e.type),
    'autoFill that filled a follow-up flushes pending text first',
  ).toEqual(['field_change', 'fill_run']);
  expect(logged[0].step, 'upgraded from step-less tick to known step').toBe('Underwriting');
});

test('real usage-log.js beforeLog and real sidepanel/panel/usage.js registration flush field_change before page_layout so layoutTransitions still sees it', async () => {
  // The panel as its modules load: nothing here registers the flush.
  const { coordinator, usage, usageLog, state, page } = await quotePanel({
    carrier: { id: 'progressive', name: 'Progressive', autoFillUrl: /progressive\.test/ },
    url: 'https://progressive.test/quote?pageName=Operations',
  });
  let controls = [{ q: '2A1', kind: 'text', label: 'Commodity notes', pageHasValue: false }];
  page.kit = {
    ...QUIET_KIT,
    capture: () => ({ isTopFrame: true, page: 'Operations', controls, buttons: [], messages: [] }),
  };
  /** @type {Record<string, unknown>[]} */
  const stored = [];
  vi.stubGlobal(
    'fetch',
    async (/** @type {string} */ _url, /** @type {{ body: string }} */ init) => {
      const { events } = JSON.parse(init.body);
      stored.push(...events);
      return {
        ok: true,
        status: 200,
        json: async () => ({ accepted: events.length, duplicates: 0, rejected: [] }),
      };
    },
  );
  await usageLog.saveSettings({ serverUrl: 'http://usage.test' });
  state.layoutReadyTabs.add(7);
  await coordinator.recordLayout('Operations', 'arrived');

  // Agent types in a text box; the page reveals a follow-up question and scheduleLayout fires at 1.2 s (< 4 s quiet interval)
  controls = [
    { q: '2A1', kind: 'text', label: 'Commodity notes', pageHasValue: true },
    { q: '2A2', kind: 'text', label: 'Placards carried', pageHasValue: false },
  ];
  usage.onRecorderMessage(
    message({
      ra: 'usage',
      event: 'field_changes',
      page: 'Operations',
      changes: [
        {
          key: '2A1',
          q: '2A1',
          label: 'Commodity notes',
          kind: 'text',
          before: '',
          after: 'Hazmat',
          agent: true,
        },
      ],
    }),
    { tab: { id: 7 }, frameId: 0 },
  );
  await vi.advanceTimersByTimeAsync(1200);
  await flush();
  await state.layoutChain;
  await usageLog.upload();

  expect(
    stored.map((e) => e.type),
    'real usage-log.js beforeLog flushed field_change before page_layout',
  ).toEqual(['page_layout', 'field_change', 'page_layout']);
  expect(Number(stored[1].seq), 'field_change got an earlier seq than page_layout').toBeLessThan(
    Number(stored[2].seq),
  );
  const transitions = layoutTransitions(stored);
  expect(transitions.length, 'layoutTransitions sees the text-triggered transition').toBe(1);
  expect(transitions[0].appeared).toEqual(['Placards carried']);
  expect(transitions[0].after[0].question).toBe('Commodity notes');
});

test('real recorder date messages keep one event per change, while two plain text boxes coalesce to one event each and choices stay immediate', async () => {
  // The real recorder.js and AmWINS adapter on an application page, for the field_changes messages of
  // date, text and select controls: each edit, then the recorder's next poll.
  const batches = await recordedOn(
    `
    <label>Owner date of birth <input id="ownerDob" type="text" class="datepicker-input" data-type="date"></label>
    <label>Effective date <input id="effDate" type="date"></label>
    <label>Box one <input id="box1" type="text"></label>
    <label>Box two <textarea id="box2"></textarea></label>
    <label>State <select id="state"><option value=""></option><option value="TX">TX</option><option value="OH">OH</option></select></label>`,
    TYPED_PAGE,
    [
      ['ownerDob', '01/02/1990'],
      ['ownerDob', '01/03/1990'],
      ['effDate', '2026-05-01'],
      ['box1', 'First'],
      ['box1', 'First line'],
      ['box2', 'Second'],
      ['box2', 'Second line'],
      ['state', 'TX'],
      ['state', 'OH'],
    ],
  );
  expect(
    batches.map((b) => b.length),
    'one message each',
  ).toEqual(Array.from({ length: 9 }, () => 1));

  const { usage, logged } = await quotePanel({
    chrome: withSettings({ aiOn: false }),
    carrier: AMWINS_TYPED,
    record: recordOf(TYPED_RECORD),
    url: `https://amwins.test${TYPED_PAGE}`,
  });
  const feed = (/** @type {number} */ from, /** @type {number} */ to) => {
    for (const m of batches.slice(from, to).flat())
      usage.onRecorderMessage(message(m), { tab: { id: 7 }, frameId: 0 });
  };
  const keyed = (/** @type {string} */ id) => expect.stringContaining(id);

  // Two edits to the AmWINS date picker + one to native <input type="date">: all log immediately, never coalesced
  feed(0, 3);
  expect(
    logged.map((e) => [e.key, e.kind, e.change, 'from' in e, 'to' in e]),
    'date controls log one event per change immediately',
  ).toEqual([
    [keyed('ownerDob'), 'text', 'entered', false, false],
    [keyed('ownerDob'), 'text', 'edited', false, false],
    [keyed('effDate'), 'text', 'entered', false, false],
  ]);

  // Two plain text boxes edited in turn over multiple ticks: 1 event each
  logged.length = 0;
  feed(3, 5);
  expect(logged.length, 'text1 still coalescing').toBe(0);
  feed(5, 6);
  expect(
    logged.map((e) => e.key),
    'moving to text2 flushes text1',
  ).toEqual([keyed('box1')]);
  feed(6, 7);
  expect(logged.length, 'text2 still coalescing').toBe(1);

  // Choice control flushes text2 and logs one event per change
  feed(7, 9);
  expect(
    logged.map((e) => [e.key, e.kind, e.kind === 'text' ? e.change : e.from, e.to ?? null]),
  ).toEqual([
    [keyed('box1'), 'text', 'entered', null],
    [keyed('box2'), 'text', 'entered', null],
    [keyed('state'), 'select', null, 'TX'],
    [keyed('state'), 'select', 'TX', 'OH'],
  ]);
});
