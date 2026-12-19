// @ts-nocheck -- not type-checked yet (audit 2026-11-07, QA-08): fix its errors and take this line out
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { injectedCode } from '../scripts/lib/injected.mjs';
import { panelPart } from './panel-part.mjs';
import { panelStyles } from './panel-styles.mjs';
import nodeVm from 'node:vm';
import { randomUUID } from 'node:crypto';
import * as MESSAGES from '../sidepanel/panel/messages.js';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assistContextKey, pseudonymizeChoices, neverReason, pageAnswers } from '../src/ai/common.js';
import { DEFAULT_MODEL, POLICY_VERSION } from '../src/ai/luna.js';
import { RELEASED_TO_AGENTS, setAgentDefaultsOn, setActiveDefaults } from '../src/agent-defaults/index.js';
import { fieldChangeEvent, fillEvents, loggedTimeline, redactor, sha256Hex, knownStep } from '../src/usage.js';
import { notePremium, premiumHere, readPremium, PREMIUM_EVENT } from '../src/premium.js';
import { advanceFor } from '../src/units.js';
import { isStandard, resolutionOf } from '../src/resolution.js';
import { buildPlan } from '../src/plan.js';
import { checkHolds, noNumberEdit, normalizeIntake, rederive } from '../src/normalize.js';
import { KEPT_WORK_MS, KEPT_WORK_PREFIX, checksOn, keptFresh, keptWorkOf, pruneKeptWork } from '../src/kept-work.js';
import { get as getPath, set as setPath } from '../src/shared/record-paths.js';
import { amwins } from '../src/carriers/amwins.js';
import { geico } from '../src/carriers/geico.js';
import { geicoPa } from '../src/carriers/geico-pa.js';
import { progressive } from '../src/carriers/progressive.js';
import { progressivePa } from '../src/carriers/progressive-pa.js';
import { quoteProgress, ratersFor, ratersSaid, stopScreen } from '../src/carriers.js';
import { productOf } from '../src/products.js';
import { quotedCarrierPolicy } from '../src/util.js';
import { SECTIONS, fieldInfo } from '../src/schema.js';
import { layoutTransitions } from '../scripts/lib/transitions.mjs';
import * as realUsageLog from '../sidepanel/usage-log.js';
import { assistPageWithDecisions } from '../sidepanel/panel/decisions-assist.js';
import { fillAddress, fillAddressKey } from '../src/shared/fill-address.js';
import { PANEL_SOURCE } from './panel-source.mjs';

// What the panel says (sidepanel/panel/messages.js) is in every vm context the tests run a panel
// function in, as the panel's other imports are given there: the real words, not stubs. A context's
// own value of a name wins.
const withMessages = (context = {}) => Object.assign(context, { ...MESSAGES, productOf, fillAddress, fillAddressKey, ...context });
const vm = { ...nodeVm,
  createContext: (context, ...rest) => nodeVm.createContext(withMessages(context), ...rest),
  runInNewContext: (code, context, ...rest) => nodeVm.runInNewContext(code, withMessages(context), ...rest) };

// The panel's parts and its wiring as one text (test/panel-source.mjs): functions are found by name.
const SIDEPANEL = PANEL_SOURCE;
// Layout scheduling has its own tests (layoutHarness); others only need it to exist.
const LAYOUT_STUB = '\nfunction scheduleLayout() {}';

// Most tests take single functions out of the panel's script, and some only match its text: the
// whole script must still parse (a stray line break in a string once passed them all).
test('the panel script parses', () => {
  const r = spawnSync(process.execPath, ['--check', fileURLToPath(new URL('../sidepanel/sidepanel.js', import.meta.url))], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

// What the dock, a report's head, the intake checks' title and the answers' source tags say is in
// the panel's messages (sidepanel/panel/messages.js: audit 2026-11-07, UX-17), not in the code that
// decides which is said: those functions keep no sentence of their own. A string of words (two or
// more, a capital or a space between letters) in one of them is a sentence that belongs there.
test('the dock, the report head, the checks\' title and the source tags take their words from messages.js', () => {
  const said = ['dockFor', 'fillingSaid', 'fillShare', 'continueSaid', 'renderWarnings', 'answerSource'].flatMap((name) => {
    const body = extractFunction(name).replace(/\/\/.*$/gm, '');
    return [...body.matchAll(/'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g)].map((m) => m[0])
      .filter((s) => /[A-Za-z]{2,} [A-Za-z]/.test(s.replace(/\$\{[^}]*\}/g, ''))).map((s) => `${name}: ${s}`);
  });
  // renderReport's head and announcement (its log and keys keep their own words).
  const report = extractFunction('renderReport').replace(/\/\/.*$/gm, '');
  for (const phrase of ['No questions found', 'Nothing to fill on this page', 'You stopped the fill', 'Filling stopped', 'seems to have changed', 'left for you.', 'weren’t', 'Clicked “']) {
    if (report.includes(phrase)) said.push(`renderReport: ${phrase}`);
  }
  assert.deepEqual(said, []);
  // Every message is used by the code it names (none left behind once a word is changed there).
  const panel = ['coordinator.js', 'fill.js', 'record.js', 'screen-view.jsx', 'checks-view.jsx', 'steps-view.jsx', 'review-view.jsx', 'feed-view.jsx', 'report-view.jsx', 'settings-summary.js'].map(panelPart).join('\n');
  const unused = Object.entries(MESSAGES).flatMap(([group, words]) => Object.keys(words).filter((id) => !new RegExp(`\\b${group}\\.${id}\\b|\\b(words|open)\\.${id}\\b|\\{[^}]*\\b${id}\\b[^}]*\\} = ${group}\\b`).test(panel)).map((id) => `${group}.${id}`));
  assert.deepEqual(unused, []);
});

// $(id) finds the first: an icon named like its button once took the button's clicks.
test('every id in the panel\'s page is used once', () => {
  const html = fs.readFileSync(new URL('../sidepanel/sidepanel.html', import.meta.url), 'utf8');
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
});

test('AI accept refuses a suggestion for a previous driver, vehicle or intake', async () => {
  const record = { vehicles: [{ value: 34000 }, { value: 36000 }] };
  const active = { drivers: 0, vehicles: 0 };
  const ctx = { tabId: 1, page: '/quote', contextKey: assistContextKey(record, active) };
  let writes = 0;
  const state = { filling: false, tab: { id: 1, url: 'https://example.test/quote' }, intake: { record }, active };
  const sandbox = { state, assistContextKey, pageOf: url => new URL(url).pathname, tellRecorder: () => { writes++; } };
  vm.createContext(sandbox);
  vm.runInContext(extractFunction('applyAi'), sandbox);
  state.active = { ...active, vehicles: 1 };
  assert.equal(await sandbox.applyAi([], ctx, 'accepted'), false);
  state.active = { ...active, drivers: 1 };
  assert.equal(await sandbox.applyAi([], ctx, 'accepted'), false);
  state.active = active;
  record.vehicles[0].value = 50000;
  assert.equal(await sandbox.applyAi([], ctx, 'accepted'), false);
  assert.equal(writes, 0, 'stale choices never reach the page');
});

// Keep these tests coupled to the production functions.  The side panel is an ES module with
// browser-only imports, so extract only the functions under test and evaluate those functions in
// a small VM harness instead of copying their implementation into a test helper.
function extractFunction(name) {
  const match = SIDEPANEL.match(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
  assert.ok(match, `could not find ${name} in sidepanel/sidepanel.js`);
  const start = match.index;
  const params = SIDEPANEL.indexOf('(', start);
  let parameterDepth = 1, parameterEnd = params + 1;
  for (; parameterDepth && parameterEnd < SIDEPANEL.length; parameterEnd++) {
    if (SIDEPANEL[parameterEnd] === '(') parameterDepth++;
    if (SIDEPANEL[parameterEnd] === ')') parameterDepth--;
  }
  const open = SIDEPANEL.indexOf('{', parameterEnd);
  let depth = 0;
  let quote = null;
  let escaped = false;
  for (let i = open; i < SIDEPANEL.length; i += 1) {
    const ch = SIDEPANEL[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '/' && SIDEPANEL[i + 1] === '/') {
      i = SIDEPANEL.indexOf('\n', i);
      if (i < 0) break;
      continue;
    }
    if (ch === '/' && SIDEPANEL[i + 1] === '*') {
      i = SIDEPANEL.indexOf('*/', i + 2) + 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (!depth) {
        let source = SIDEPANEL.slice(start, i + 1);
        // Agents' own defaults (sidepanel/panel/agent-defaults/store.js) have their own tests: elsewhere
        // no quote waits on them, no fill carries their fingerprint, and an answer is the agent's own
        // default only by its source, unless the harness gives them.
        const defaultsStubs = { defaultsHold: '() => false', fillDefaultsHash: '() => undefined', isOwnDefault: "(x) => x?.source === 'agent-default'",
          initialsChanged: 'async () => {}', refreshDefaults: '() => {}', quoteStarting: '() => {}', settingsDefaults: '() => undefined',
          // Whose quote a tab is (quote-owner.js) has its own tests (test/panel/quote-owner.test.jsx):
          // elsewhere every tab is this intake's, unless the harness says otherwise.
          quoteOwnerIssue: '() => null', portalHold: '() => false', releasePortal: '() => {}', openPortal: 'async () => {}', bindQuoteTab: '() => {}', noteQuoteTab: '() => {}', noteNewTab: '() => {}', noteQuoteClick: '() => {}', settleQuoteEntries: 'async () => {}',
          // A fill stopped before the intake is replaced or cleared (stopFillFirst) has its own tests:
          // elsewhere none is running.
          stopFillFirst: 'async () => {}',
          // Whether a recording runs on the tab (core.js, REC-14):
          // elsewhere no recording runs.
          traced: '() => false',
          // A recording's note of the tab the panel follows (dev-recording.js) has its own test:
          // elsewhere none is running.
          noteFollowed: '() => {}',
          // A tab's journal (FLOW-06) has its own tests: elsewhere nothing is kept.
          keepJournal: '() => Promise.resolve()', forgetJournals: '() => Promise.resolve()', restoreJournal: 'async () => {}',
          // The agent's corrections and checks kept on this computer (FLOW-17) have their own test:
          // elsewhere nothing is kept or brought back.
          forgetKeptWork: 'async () => []', restoreKeptWork: 'async () => null', keepKeptWork: 'async () => {}', editChecks: '() => {}', ownerDrivesAnswered: '() => false', noNumberEdit: '() => false', clearKeptWork: 'async () => "cleared"', keptWorkCleared: 'async () => ({ known: true, after: -Infinity })', holdKeptWork: '() => {}',
          // A page a hold kept back (resumeHeldFill) has its own test: elsewhere none waits.
          resumeHeldFill: '() => {}',
          // Settled free-text field_change coalescing (#587) has its own tests; unrelated extracted
          // functions no-op unless the harness provides flushPendingTextChanges.
          flushPendingTextChanges: '() => {}',
          // Fill-time premium logging (#584, #585) has its own tests; unrelated extracted logFill /
          // autoFill tests no-op unless the harness provides noteFillPremium.
          noteFillPremium: '() => {}' };
        if ((name === 'onRecorderMessage' || name === 'logFieldChanges' || name === 'registerTextChangeFlush') && !/function flushPendingTextChanges\(/.test(source)) source += `\n${extractFunction('flushPendingTextChanges')}`;
        for (const [stub, fallback] of Object.entries(defaultsStubs)) {
          // Right after the function, before its helpers, so a test keeping only its first function
          // (split at a new line's `function `) keeps it.
          if (name !== stub && new RegExp(`\\b${stub}\\(`).test(source) && !new RegExp(`function ${stub}\\(`).test(source)) source += `\nvar ${stub} = globalThis.${stub} ?? (${fallback});`;
        }
        if (name !== 'persistGuardedEdits' && /\bpersistGuardedEdits\(/.test(source)) source += `\n${extractFunction('persistGuardedEdits')}`;
        // The filling switches are read through switchOn (the harness's boxes stand in for Settings).
        if (name !== 'switchOn' && /\bswitchOn\(/.test(source)) source += `\n${extractFunction('switchOn')}`;
        // Agent-edit scoping is shared by many functions: bring its helpers along.
        if (name !== 'agentEdited' && /\bagentEdited\(/.test(source)) source += `\n${extractFunction('agentEdited')}`;
        // So are a fill's context and its tab's maps (fillContext, rememberFill), and the tab's
        // step with the stops it may carry (tabStep, stopNoteFor: GEICO's stop steps), and the agent's
        // keys a fill leaves alone (fillSkip, fillSkipBy, formScoped: GEICO's per step and form) or
        // an edit is filed under (changeScopes, unitScope: GEICO's by the forms on screen). The
        // panel's cards come along as data (issueSaid), an intake field's box as data (fieldSaid), and the report's rows as data (report-rows.js,
        // answerOf); drawRow only counts a draw (report-view.jsx draws them, test/panel).
        for (const helper of ['finishLeftOk', 'itemsLeft', 'tabMaps', 'fillContext', 'staleFill', 'fillCurrent', 'noteStaleFill', 'logFill', 'fillErrorText', 'fillErrorMessage', 'logFillError', 'fillTimeline', 'stepOfResults', 'tabStep', 'stopNoteFor', 'stopPageRefusal', 'fillSkip', 'fillSkipBy', 'formScoped', 'changeScopes', 'pageEditScope', 'pageEditScopes', 'hasAgentPageEdit', 'unitScope', 'issueSaid', 'fieldSaid', 'answerRecord', 'needRecord', 'needId', 'rowHead', 'rowClass', 'setHead', 'settleRow', 'reopenRow', 'showLive', 'leftOf', 'worthRank', 'listCounts', 'defaultFilter', 'drawRow', 'drawList', 'drawRowNow', 'answerOf', 'answerSource', 'nowSaid', 'optionsSaid', 'needSay', 'stepOf', 'answerSources', 'groupRows', 'choicesOf', 'pdfAvailable', 'scrollBehavior', 'pageMoved', 'notePageMoved', 'noteTabLeft', 'filledReport', 'firstUnits', 'finishingAction', 'fillShown', 'fillingSaid', 'fillShare', 'continuedKey', 'logFieldChanges', 'isCoalescedText', 'formsKeyOf', 'samePendingText', 'shouldFlushBefore']) {
          if (name !== helper && new RegExp(`\\b${helper}\\(`).test(source) && !new RegExp(`function ${helper}\\(`).test(source)) source += `\n${extractFunction(helper)}`;
        }
        // Free-text field_change coalescer state (sidepanel/panel/usage.js, #587).
        if (/\bpendingText\b/.test(source) && !/let pendingText =/.test(source)) source += '\nvar TEXT_SETTLE_MS = globalThis.TEXT_SETTLE_MS ?? 4000;\nvar pendingText = null;\nvar pendingTextTimer = null;';
        // A carrier's own rules fingerprint is the build's (CARR-14): none here, unless the harness gives one.
        if (source.includes('carrierRulesOf(') && !source.includes('const carrierRulesOf =')) source += '\nvar carrierRulesOf = globalThis.carrierRulesOf ?? (() => undefined);';
        // The quote-state hold (stateIssue) has its own tests: elsewhere no state differs, unless
        // the harness gives one.
        if (name !== 'stateIssue' && /\bstateIssue\(/.test(source) && !/function stateIssue\(/.test(source)) source += '\nvar stateIssue = globalThis.stateIssue ?? (() => null);';
        // Reports kept for a reopened panel (keepReport, forgetKeptReports) have their own tests:
        // elsewhere nothing is kept, unless the harness gives a store. So has the agent's change
        // after the quote's finishing action (noteChangedAfterDone): elsewhere nothing is marked. And
        // the chime when the quote is done (noteQuoteDone): elsewhere nothing sounds.
        // The rows drawn (rowNodes) and Show on page's timers: the harness's, or none. A row's key (rowIds) counts on across the helpers that make rows, and
        // a draw before the focus that follows (flushSync) is the draw itself.
        if (/\browIds\b/.test(source) && !/let rowIds =/.test(source)) source += '\nvar rowIds = globalThis.rowIds ?? 0;';
        if (/\bflushSync\(/.test(source)) source += '\nvar flushSync = globalThis.flushSync ?? ((fn) => fn());';
        // refreshTab's count of its calls (the latest wins), module-level in tab.js.
        if (/\btabRefreshes\b/.test(source) && !/let tabRefreshes =/.test(source)) source += '\nvar tabRefreshes = 0;';
        // The recorder's poll on a loading tab (tab.js), the same way.
        if (/\bloadingPoll\b/.test(source) && !/let loadingPoll =/.test(source)) source += '\nvar loadingPoll = 0, loadingTimer = null;';
        for (const map of ['rowNodes', 'whereTimers']) {
          if (new RegExp(`\\b${map}\\b`).test(source) && !new RegExp(`const ${map} =`).test(source)) source += `\nvar ${map} = globalThis.${map} ?? new WeakMap();`;
        }
        for (const kept of ['keepReport', 'forgetKeptReports', 'noteChangedAfterDone', 'noteQuoteDone']) {
          if (name !== kept && new RegExp(`\\b${kept}\\(`).test(source) && !new RegExp(`function ${kept}\\(`).test(source)) source += `\nvar ${kept} = globalThis.${kept} ?? (() => {});`;
        }
        return name !== 'editScope' && /\beditScope\(/.test(source) ? `${source}\n${extractFunction('editScope')}` : name !== 'stepScope' && /\bstepScope\(/.test(source) && name === 'editScope' ? `${source}\n${extractFunction('stepScope')}` : source;
      }
    }
  }
  throw new Error(`could not find the end of ${name}`);
}

const HELPERS_START = SIDEPANEL.indexOf('const samePage =');
const HELPERS_END = SIDEPANEL.indexOf('\n\n// Watch the rater tab', HELPERS_START);
const PAGE_HELPERS = SIDEPANEL.slice(HELPERS_START, HELPERS_END);
// The recorder's wait on a loading tab (tab.js): its constants and its poll's two module-level variables.
const LOADING_POLL_CONSTANTS = [...SIDEPANEL.matchAll(/^const (LOADING_POLL_MS|LOADING_POLL_LIMIT|LOADING_READ_MS) = \d+;$/gm)].map((m) => m[0]).join('\n');
const FUNCTIONS = `${LOADING_POLL_CONSTANTS}\n` + ['rememberFill', 'retireStaleFills', 'showStaleNote', 'scheduleAutoFill', 'tabInView', 'quoteUnderWay', 'refreshTab', 'cancelLoadingPoll', 'injectRecorder', 'checkTopFrame', 'showHeldNote', 'quoteHere', 'backToQuote', 'focusTab', 'issueSaid', 'quoteFinished'].map(extractFunction).join('\n') + LAYOUT_STUB;

function harness() {
  const state = {
    tab: null,
    filled: new Map(),
    labels: new Map(),
    choices: new Map(),
    autoPages: new Set(),
    tabSessions: new Map(),
    agentKeys: new Map(),
    filling: false,
    autoTimer: null,
    autoPending: false,
    autoPaused: false,
    doneActions: new Set(),
    visitedPages: new Set(),
    cards: {},
    lookingAt: null,
    quoteMove: null,
  };
  const ui = { 'auto-followups': { checked: true } };
  const scheduled = [];
  const cleared = [];
  const rendered = [];
  let timerId = 0;
  let activeTab = null;
  const openTabs = new Map();
  const updated = [];

  const context = {
    URL,
    state,
    isStandard,
    resolutionOf,
    inExtension: true,
    $: (id) => ui[id],
    onQuotePage: () => true,
    setTimeout: (fn, ms) => {
      const handle = { id: ++timerId };
      scheduled.push({ fn, ms, handle });
      return handle;
    },
    clearTimeout: (handle) => cleared.push(handle),
    renderSite: () => rendered.push(state.tab?.id ?? null), renderPickers: () => {}, save: () => {},
    ensureRecorder: async () => {}, retireAiOrigins: async () => {}, restoreAgentKeys: async () => {}, persistAgentKeys: async () => {}, restoreDoneActions: async () => {}, persistDoneActions: async () => {}, restoreReports: async () => {},
    seedQuoteState: () => {}, noteQuoteState: () => {}, knownStep, popped: false,
    dropReports() {}, clientNote() {}, fillProblem() {}, answeredOnPage() {},
    pendingAi: () => [],
    carrierForUrl: (url) => (/foragentsonly/.test(url) ? { id: 'progressive', name: 'Progressive', practice: false } : /geico/.test(url) ? { id: 'geico', name: 'GEICO', practice: false } : null),
    chrome: {
      scripting: {},
      tabs: { query: async () => [activeTab], get: async (id) => (openTabs.get(id) ?? Promise.reject(new Error('No tab'))), update: async (id, props) => { updated.push([id, props]); } },
      windows: { update: async (id, props) => { updated.push([`window ${id}`, props]); } },
    },
  };
  vm.runInNewContext(`${PAGE_HELPERS}\n${FUNCTIONS}`, context, { filename: 'sidepanel/sidepanel.js' });

  return {
    state,
    context,
    ui,
    scheduled,
    cleared,
    rendered,
    refreshTab: context.refreshTab,
    quoteHere: context.quoteHere,
    backToQuote: context.backToQuote,
    updated,
    rememberFill: context.rememberFill,
    scheduleAutoFill: context.scheduleAutoFill,
    setActiveTab(tab) { activeTab = tab; },
    openTab(tab) { openTabs.set(tab.id, tab); },
  };
}

const quoteTab = (id, page = 'AddVehicle') => ({
  id,
  url: `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${page}`,
});

// CodeRabbit on #410: the fill's own tab's AI picks hold its Continue, read by that tab's quote,
// whichever tab is in front.
test('the fill options hold Continue for the fill\'s own tab\'s AI picks, by that tab\'s quote', () => {
  const start = SIDEPANEL.indexOf('const fillOptions =');
  const source = SIDEPANEL.slice(start, SIDEPANEL.indexOf('\n});', start) + 4);
  const carrier = { id: 'amwins', advance: { text: '^continue$' } };
  // Tab 7's pick, made on its quote A; tab 8 (quote B) is in front.
  const state = { tab: { id: 8, url: 'https://carrier.test/quote?id=B', carrier }, intake: { record: {} }, recording: null, tabSessions: new Map(),
    aiCache: new Map([['7\n/quote\nm\np\nc\nitem', { done: 'auto', key: 'k', quoteHash: 'https://carrier.test/quote?id=A' }]]) };
  const context = { state, switchOn: () => false, advanceFor: () => ({ text: '^continue$' }), stepScope: (page) => page, knownStep: () => null, unitNameFor: () => null,
    editScope: (page) => page, pageOf: (url) => new URL(url).pathname, firstUnits: () => ({}), usage: { currentSession: () => null }, aiFingerprint: (url) => url };
  vm.createContext(context);
  vm.runInContext(`${source}\n${['tabMaps', 'givenEarlier', 'aiDecisionBlocks', 'pendingAi'].map(extractFunction).join('\n')}\nglobalThis.fillOptions = fillOptions;`, context);
  const options = context.fillOptions(carrier, {}, true, {}, false, { tabId: 7, tabUrl: 'https://carrier.test/quote?id=A', intake: state.intake });
  assert.equal(options.advance, null, 'tab 7\'s pick holds its Continue');
  // A pick from another quote that tab showed before: not this quote's.
  const other = context.fillOptions(carrier, {}, true, {}, false, { tabId: 7, tabUrl: 'https://carrier.test/quote?id=C', intake: state.intake });
  assert.deepEqual(other.advance, { text: '^continue$' });
});

// Audit 2026-11-07, GAP-01: an intake correction made after a page was filled wasn't traced to the
// pages and tabs holding the old value. A fill's answers keep where they were filled; an edit of
// their path (or one derived from it) names each in a card; filling that page again with it, or Got
// it, lifts it. Nothing fills by itself.
test('an intake correction after a fill names each page and tab that holds the old answer', () => {
  const h = harness();
  h.state.tab = { ...quoteTab(1), carrier: { id: 'progressive', name: 'Progressive' } };
  h.state.staleFills = [];
  h.rememberFill([{ fields: 2, stepKey: 'AddVehicle', filled: [{ key: 'zip', path: 'garaging.zip', shown: '33101', label: 'Garaging ZIP' }, { key: 'yr', path: 'vehicles[0].year', shown: '2020', label: 'Year' }] }],
    { tabId: 1, carrier: { id: 'progressive', name: 'Progressive' }, page: 'AddVehicle' });
  assert.deepEqual(JSON.parse(JSON.stringify(h.state.filled.get('zip'))), { path: 'garaging.zip', shown: '33101', standard: false, own: false, page: 'AddVehicle', step: null, label: 'Garaging ZIP', carrier: 'Progressive' });

  const context = { state: {
    tab: { id: 1 }, cards: {}, staleFills: [], filled: h.state.filled,
    tabSessions: new Map([[1, { filled: new Map() }], [2, { filled: new Map([['dob', { path: 'drivers[0].dob', page: '/drivers', step: 'Drivers & Incidents', label: 'Date of birth', carrier: 'GEICO' }]]) }]]),
  }, issueSaid: h.context.issueSaid };
  vm.createContext(context);
  vm.runInContext(['noteStaleFills', 'retireStaleFills', 'showStaleNote'].map(extractFunction).join('\n'), context);
  const { state } = context;
  context.noteStaleFills(['operations.radius']);
  assert.equal(state.cards.stale ?? null, null, 'a path nothing was filled from: no card');
  context.noteStaleFills(['drivers[0].dob']);
  assert.equal(state.cards.stale.title, 'You corrected the intake after this answer was filled');
  assert.deepEqual(JSON.parse(JSON.stringify(state.cards.stale.compare)), [['GEICO · Drivers & Incidents', 'Date of birth']]);
  // A derived path too (agentEdit passes the edited path and rederive's), and the same answer once.
  context.noteStaleFills(['garaging.zip', 'drivers[0].dob']);
  assert.equal(state.cards.stale.title, 'You corrected the intake after 2 answers were filled');
  assert.deepEqual(JSON.parse(JSON.stringify(state.cards.stale.compare)), [['GEICO · Drivers & Incidents', 'Date of birth'], ['Progressive · AddVehicle', 'Garaging ZIP']]);
  assert.match(state.cards.stale.text, /Fill the page again and check what it flags, or change the answer on the carrier page/);
  // That page filled again with it: lifted there only.
  context.retireStaleFills(1, 'AddVehicle', ['vehicles[0].year']);
  assert.equal(state.staleFills.length, 2, 'another answer filled: still said');
  context.retireStaleFills(1, 'AddVehicle', ['garaging.zip']);
  assert.deepEqual(JSON.parse(JSON.stringify(state.staleFills.map((x) => x.label))), ['Date of birth']);
  state.cards.stale.actions[0].onClick();
  assert.deepEqual([state.staleFills.length, state.cards.stale], [0, null], 'Got it');

  // One address, two steps, the same label (GEICO's /quote; review of PR #499): two notices, and a
  // fill on one step lifts that step's only.
  state.tabSessions = new Map([[3, { filled: new Map([
    ['zipA', { path: 'garaging.zip', page: '/quote', step: 'Customer Information', label: 'ZIP code', carrier: 'GEICO' }],
    ['zipB', { path: 'garaging.zip', page: '/quote', step: 'Vehicles', label: 'ZIP code', carrier: 'GEICO' }]]) }]]);
  state.tab = { id: 9 };
  state.filled = new Map();
  context.noteStaleFills(['garaging.zip']);
  assert.deepEqual(JSON.parse(JSON.stringify(state.staleFills.map((x) => x.step))), ['Customer Information', 'Vehicles']);
  context.retireStaleFills(3, '/quote', [{ path: 'garaging.zip', step: 'Vehicles' }]);
  assert.deepEqual(JSON.parse(JSON.stringify(state.staleFills.map((x) => x.step))), ['Customer Information']);

  // agentEdit says it after the rederive, with the edited and the derived paths.
  assert.match(extractFunction('agentEdit'), /intakeEdited\(\);\n(?:\s*\/\/[^\n]*\n)*\s*noteStaleFills\(\[path, \.\.\.derived\]\);/);
});

// Audit 2026-11-07, FLOW-14: overlapping calls (a tab switch, an address change and its load, a
// window's focus) each asked for the tab in front, and one whose answer came late put the panel
// back on a tab no longer in front. The latest call wins; one overtaken stops where it waited.
test('overlapping tab refreshes: the latest wins, and one overtaken stops where it waited', async () => {
  const h = harness();
  h.state.tab = { ...quoteTab(1), carrier: { id: 'progressive' } };
  const answers = [];
  h.context.chrome.tabs.query = () => new Promise((resolve) => answers.push(resolve));
  const drawn = h.rendered.length;
  // The agent goes to tab 2, then straight to tab 3: tab 3's answer comes first, tab 2's late.
  const first = h.refreshTab();
  const second = h.refreshTab();
  answers[1]([quoteTab(3)]);
  await second;
  answers[0]([quoteTab(2)]);
  await first;
  assert.equal(h.state.tab.id, 3, 'the tab in front, not the late answer\'s');
  assert.ok(!h.state.tabSessions.has(3), 'tab 3 is the one in front');
  assert.deepEqual(h.rendered.slice(drawn), [3], 'drawn once, for the tab in front');
  // A later call overtaking one past the swap: the earlier stops before drawing, the later draws.
  h.context.chrome.tabs.query = async () => [quoteTab(3)];
  let release;
  h.context.restoreReports = () => new Promise((resolve) => { release = resolve; });
  const slow = h.refreshTab();
  await new Promise((r) => setImmediate(r));
  h.context.restoreReports = async () => {};
  await h.refreshTab();
  release();
  await slow;
  assert.deepEqual(h.rendered.slice(drawn), [3, 3]);
  // A closed tab's session and quote state go with it (its view number stays: viewOf counts them).
  assert.match(SIDEPANEL, /chrome\.tabs\.onRemoved\.addListener\(\(tabId\) => \{[^\n]*state\.tabSessions\.delete\(tabId\); state\.quoteStates\.delete\(tabId\);/);
  assert.doesNotMatch(SIDEPANEL.match(/chrome\.tabs\.onRemoved\.addListener[^\n]*/)[0], /viewTabs/);
});

// Audit 2026-11-07, QA-03: the kit is injected by one executeScript and called by a second, so a
// tab that navigates between them has no kit; `globalThis.__raterKit.fill(...)` then threw on the
// carrier's page. Every call the panel makes is optional, so a frame without the kit answers null,
// and a fill whose top frame had none is a page that moved (kitGone).
test('every kit call the panel makes is guarded: a frame without the kit answers null, never throws', async () => {
  const unguarded = [...SIDEPANEL.matchAll(/__raterKit\.[A-Za-z]+/g)].map((m) => SIDEPANEL.slice(Math.max(0, m.index - 60), m.index + 40));
  assert.deepEqual(unguarded, [], 'no __raterKit.<name> outside a guard (__raterKit?.<name>)');
  const guarded = SIDEPANEL.match(/__raterKit\?\.[A-Za-z]+\(/g).length;
  assert.ok(guarded >= 20, `the panel's kit calls, each guarded (${guarded})`);
  // The fill's own call, in a page without the kit and in one with it.
  const fillCall = SIDEPANEL.match(/runKit\(tabId, carrier, (\(p, o\) => globalThis\.__raterKit\?\.fill\(p, o\)), \[plan, options\]\)/)[1];
  const page = {};
  vm.createContext(page);
  const fill = vm.runInContext(fillCall, page);
  assert.equal(fill('plan', 'options') ?? null, null, 'no kit in the page');
  page.__raterKit = { fill: (p, o) => ({ filled: [p, o] }) };
  assert.deepEqual(JSON.parse(JSON.stringify(fill('plan', 'options'))), { filled: ['plan', 'options'] });
  // Both fills take a top frame without the kit as a page that moved on.
  const gone = /results\.some\(\(r\) => r\.result\?\.pageMoved\) \|\| (results\.some\(\(r\) => r\.frameId === 0 && r\.result == null\))\)/;
  for (const name of ['fillPage', 'autoFill']) assert.match(extractFunction(name), gone, name);
  const kitGone = vm.runInNewContext(`(results) => ${extractFunction('fillPage').match(gone)[1]}`);
  assert.equal(kitGone([{ frameId: 0, result: { filled: [] } }]), false);
  assert.equal(kitGone([{ frameId: 0, result: null }, { frameId: 3, result: { filled: [] } }]), true, 'the top frame had no kit');
  assert.equal(kitGone([{ frameId: 0 }]), true, 'no result at all');
  assert.equal(kitGone([{ frameId: 3, result: null }]), false, 'a child frame only');
});

test('the fill hands the kit the named-form check and what this tab\'s fills gave', () => {
  const context = {};
  vm.runInNewContext(`${extractFunction('unitNameFor')}\nglobalThis.unitNameFor = unitNameFor;`, context);
  const record = { drivers: [{ first: 'Jordan', last: 'Sample-Smith' }, { first: 'Casey', last: 'Example' }, { first: null, last: null }] };
  const spec = { unitNames: [{ page: 'AddDriver', list: 'drivers', text: '^questions about (.+)$' }] };
  assert.deepEqual(JSON.parse(JSON.stringify(context.unitNameFor(spec, 'AddDriver', { drivers: 1 }, record))), {
    list: 'drivers', text: '^questions about (.+)$', names: [['JORDAN', 'SAMPLE', 'SMITH'], ['CASEY', 'EXAMPLE'], []], active: 1, label: 'Casey Example',
  });
  assert.equal(context.unitNameFor(spec, 'BusinessOwnerInfo', { drivers: 1 }, record), null, 'another page');
  assert.equal(context.unitNameFor({}, 'AddDriver', { drivers: 1 }, record), null, 'a carrier whose forms name no one');
  assert.equal(context.unitNameFor(spec, 'AddDriver', { drivers: 2 }, record).label, 'the selected driver');
  assert.equal(progressive.unitNames[0].page, progressive.driverPage);
  assert.ok(new RegExp(progressive.unitNames[0].text, 'i').test('Questions about Jordan Sample'));

  const start = SIDEPANEL.indexOf('const fillOptions =');
  const body = SIDEPANEL.slice(start, SIDEPANEL.indexOf('\n});', start));
  assert.match(body, /formUnit: unitNameFor\(carrier, extra\.expectPage \?\? page, active, fill\.intake\?\.record\)/);
  assert.ok(body.includes('givenBefore: { ...givenEarlier(fill.tabId), ...Object.fromEntries([...(maps.filled ?? [])].map(([key, x]) => [key, { path: x.path ?? null, shown: x.shown ?? null }])) },'));
});


// renderReport's sandbox: the page's list (its box), putReport keeping the report for its page (here:
// showing it), what the report says above its list as React gets it (headHost: its items, each card
// as issueSaid puts it), the AI's place (reportNode), and the report's list as React gets it
// (rowsHost): its records, made as the panel makes them (answerOf, needRecord, agentPickable). Their
// drawing is notes-view.jsx's and report-view.jsx's (test/panel/notes-view.test.jsx,
// test/panel/report-rows.test.jsx).
function reportHarness(state, extra = {}) {
  const box = { className: '', children: [], replaceChildren(...children) { this.children = children; } };
  const context = {
    $: () => box, knownStep, renderSteps() {}, announce() {}, refreshAnswers() {}, currentReportKey: () => null,
    state, pageOf: (url) => url, neverReason, isStandard, resolutionOf, sourcePlace: () => null, fieldInfo: (path) => ({ label: path }), get: () => undefined,
    reportKey: (tabId, page) => `${tabId}|${page}`,
    putReport(entry, nodes) { box.replaceChildren(...nodes); state.reportFor = entry; },
    headHost: (entry, items) => ({ tag: 'div', props: { class: 'report-head' }, items }),
    reportNode: (className, hidden = false) => ({ tag: 'div', props: { class: className, hidden } }),
    rowsHost: (entry, ctx) => ({ tag: 'div', props: { class: 'rows' }, children: [], entry, ctx }),
    ...extra,
  };
  // What a row says (nowSaid, needSay) and what its buttons do (markRow, showRow, seeRow), as
  // report-view.jsx has them.
  vm.runInNewContext(['renderReport', 'agentPickable', 'choiceSaid', 'pdfPageSaid', 'nowSaid', 'needSay', 'markRow', 'showRow', 'seeRow'].map(extractFunction).join('\n'), context);
  return { context, box };
}
// The report's list of answers and items, in order: the records its rows are drawn from.
const rowsOf = (box) => [...box.children.find((n) => n?.props?.class === 'rows')?.entry.list ?? []];
// What the report says above its list, in order (renderReport's head, drawn by notes-view.jsx); [] when
// it says nothing there. And the titles of its cards.
const headOf = (box) => [...box.children.find((n) => n?.props?.class === 'report-head')?.items ?? []];
const headCards = (box) => headOf(box).filter((item) => item.card).map((item) => item.card);
// pagekit `covered`: something on the page was open over Continue, so the fill didn't click it.
test('fill report says Continue wasn\'t clicked when something was open over it', () => {
  const said = (frames) => {
    const { context, box } = reportHarness({ tab: { id: 1, url: 'AddVehicle' } }, { pageOf: () => 'AddVehicle' });
    context.renderReport(frames);
    // A yellow card, said politely.
    for (const card of headCards(box)) assert.deepEqual([card.tone, card.role, card.text], ['warn', 'status', `Close what is open over ${/weren’t/.test(card.title) ? 'them' : 'it'}, then fill again.`]);
    return headCards(box).map((c) => c.title);
  };
  const frame = { fields: 1, filled: [{ label: 'VIN', shown: '1FTBR3X87MKA12345' }], kept: [], failed: [], noData: [], leftRequired: [], actions: [] };
  assert.deepEqual(said([{ ...frame, covered: true, blockers: ['something on the page is open over Continue: close it, then fill again'] }]), ['Continue wasn’t clicked']);
  assert.deepEqual(said([frame]), []);
  // Continued in another frame: nothing to say.
  assert.deepEqual(said([{ ...frame, covered: true }, { ...frame, advanced: 'Continue' }]), []);
  // A helper held for it (pagekit `coveredHelpers`), by its words.
  assert.deepEqual(said([{ ...frame, coveredHelpers: ['Lookup VIN'] }]), ['Lookup VIN wasn’t clicked']);
  assert.deepEqual(said([{ ...frame, coveredHelpers: ['Lookup VIN'] }, { ...frame, covered: true }]), ['Lookup VIN and Continue weren’t clicked']);
  // A follow-up fill shows its report for it, as for a page held for the agent's check.
  assert.match(extractFunction('autoFill'), /const covered = frames\.some\(\(f\) => f\.covered \|\| f\.coveredHelpers\?\.length\);[\s\S]{0,1500}const rendered = current && \([^)]*\bcovered\b[^)]*\);[\s\S]{0,120}if \(current && \(newStep \|\| unseen \|\| held \|\| covered \|\| leftOut\)\) showFinish/);
});

// Live run 2026-10-09: with automatic filling on, the agent moved to AmWINS' Vehicles step (same
// address, new questions) and it was filled as a quiet follow-up: no report, and "Fill this page
// again" as if done. A page or step without a report is filled as a new page, with its report.
test('an automatic follow-up on a step without a report fills it as a new page, with its report', async () => {
  const fills = [];
  const state = { tab: { id: 1, url: 'Quote', carrier: { id: 'amwins', layoutSteps: ['Insured Info', 'Vehicles'] } }, intake: { record: {} }, autoPaused: false, filling: false,
    reports: new Map([['1|Insured Info', { fields: 9 }]]), tabSteps: new Map([[1, 'Vehicles']]) };
  const context = { watchFill: () => () => {}, state, switchOn: () => true, pageOf: (u) => u, fillPage: (o) => fills.push(o), reportKey: (tabId) => `${tabId}|${state.tabSteps.get(tabId)}`,
    fillContext: () => { throw new Error('no follow-up fill'); }, stateIssue: () => null };
  // autoFill alone: its helpers (fillContext and the rest) are the stubs above; its stop check is
  // the panel's own (no stop here).
  context.renderSteps ??= () => {};
  vm.runInNewContext(`${extractFunction('autoFill').split('\nfunction ')[0]}\n${extractFunction('stopNoteFor')}\n${extractFunction('filledReport')}`, context);
  await context.autoFill('Quote');
  assert.deepEqual(JSON.parse(JSON.stringify(fills)), [{ auto: 'page' }]);
  // Back on the step that has its report: a follow-up there stays a follow-up.
  state.tabSteps.set(1, 'Insured Info');
  await assert.rejects(context.autoFill('Quote'), /no follow-up fill/);
  assert.equal(fills.length, 1);
});

test('a fill report does not list the buttons waiting on others', () => {
  assert.doesNotMatch(extractFunction('renderReport'), /'Buttons waiting'/);
});

test('an automatic fill says so on This page and brings it into view, unless the agent is working on the Intake tab', () => {
  const { context, box } = reportHarness({ tab: { id: 1, url: 'Quote' } });
  context.renderReport([{ fields: 2, kept: [], failed: [], noData: [], leftRequired: [], actions: [], filled: [{ label: 'A', key: 'a', shown: 'x' }] }], { auto: 'page' });
  assert.equal(context.state.reportFor.auto, true);
  assert.equal(rowsOf(box).length, 1);
  assert.match(extractFunction('pageTabSaid'), /`\$\{report\.filled\} filled\$\{report\.auto \? ' automatically' : ''\}`/);
  let focused = true, scrolled = 0, shown = 0;
  const state = { view: 'check' };
  const ctx = { state, renderSteps() {}, showScreen() { shown++; }, matchMedia: () => ({ matches: true }), document: { activeElement: 'field' },
    $: (id) => (id === 'check-view' ? { contains: () => focused } : { scrollIntoView: () => scrolled++ }) };
  vm.runInNewContext(extractFunction('showFinish'), ctx);
  ctx.showFinish({ auto: true });
  assert.deepEqual([state.view, shown, scrolled], ['check', 0, 0], 'step 1 stays where the agent is working');
  focused = false;
  ctx.showFinish({ auto: true });
  assert.deepEqual([state.view, shown, scrolled], ['page', 1, 1]);
  // Asked for (Fill this page): the answers come into view wherever the agent is.
  state.view = 'check';
  focused = true;
  ctx.showFinish();
  assert.deepEqual([state.view, shown, scrolled], ['page', 2, 2]);
});

test('a file loaded again keeps the agent\'s corrections and checks, and says what stayed', () => {
  const context = {};
  vm.runInNewContext(['keepWork', 'workSaid'].map(extractFunction).join('\n'), context);
  const was = { record: { applicant: { name: 'Corrected' } }, warnings: [{ text: 'w' }], done: [0], agentEdited: ['applicant.name'], notesReview: { a: 1 }, ntlAdded: true };
  const fresh = { record: { applicant: { name: 'From PDF' } }, warnings: [], done: [], agentEdited: [], places: { fresh: true }, fileName: 'same.pdf' };
  context.keepWork(fresh, was);
  assert.equal(fresh.record.applicant.name, 'Corrected');
  assert.deepEqual(JSON.parse(JSON.stringify([fresh.done, fresh.agentEdited, fresh.ntlAdded, fresh.places])), [[0], ['applicant.name'], true, { fresh: true }]);
  assert.notEqual(fresh.done, was.done, 'copies, not the old intake\'s lists');
  assert.equal(context.workSaid(2, 1), 'corrected 2 answers and checked 1 item');
  assert.equal(context.workSaid(0, 0), '');
  assert.match(extractFunction('loadFile'), /usage\.currentSession\(\)\?\.intakeId === summary\.intakeId \? state\.intake : null/, 'only the same intake keeps them');
});

// Live review 2026-10-09: "Clear this client" and "Change file" took the agent's work in one click.
test('Clear always asks first, and Change file asks once the agent has done work', () => {
  // The header's buttons (client-view.jsx) ask the panel (mountClient's `act`).
  const wire = extractFunction('wire');
  assert.match(wire, /\n    clear: \(\) => \{[\s\S]{0,300}askFile\('clear'/);
  // Change file, and a PDF dropped on the panel, go through file-drop.js (test/panel/file-drop.test.jsx)
  // with the panel's own picker, question, note and loadFile; Yes and Cancel answer it.
  assert.match(wire, /const replacing = fileReplacer\(\{ state, load: \(file\) => loadFile\(file\), pick: \(\) => \$\('file'\)\.click\(\), ask: \(text, yes\) => askFile\('replace', text, yes\),\s+note: \(text\) => clientNote\(text\), work: workSaid \}\);/);
  assert.match(wire, /\n    replace: \(\) => replacing\.replace\(\),/);
  assert.match(wire, /\n  const cancelAskFile = \(\) => \{ state\.fileConfirm = null; replacing\.answered\(false\);/);
  assert.match(wire, /\n    cancel: cancelAskFile,/);
  assert.match(wire, /if \(what === 'replace'\) replacing\.answered\(true\);/);
  // Audit 2026-11-07, UX-01: a PDF dropped anywhere on the panel was loaded at once, even while
  // answers went in and over the agent's corrections and checks.
  assert.match(wire, /t\.addEventListener\('drop', \(e\) => \{ e\.preventDefault\(\); drop\.classList\.remove\('over'\); if \(e\.dataTransfer\.files\[0\]\) replacing\.replace\(e\.dataTransfer\.files\[0\]\); \}\);/);
  assert.equal((wire.match(/\bloadFile\(/g) ?? []).length, 2, 'loadFile only from the file picker and through file-drop.js');
  const view = fs.readFileSync(new URL('../sidepanel/panel/client-view.jsx', import.meta.url), 'utf8');
  for (const [id, act] of [['clear-client', 'clear'], ['replace', 'replace'], ['file-confirm-no', 'cancel']]) {
    assert.match(view, new RegExp(`id="${id}"[^>]*onClick=\\{\\(\\) => act\\.${act}\\(\\)\\}`), id);
  }
});

// The maintainer, 2026-11-09 (a GEICO recording: the quote tab dragged out of its window and back):
// a side panel holds the quote's tab only while it is in the panel's own window, so a tab dragged to
// another window isn't worked by two copies at once. Popped out, the panel keeps holding it.
test('a quote tab dragged to another window is let go by the side panel, held popped out, and held again back in its window', async () => {
  const start = (popped) => {
    const h = harness();
    h.context.popped = popped;
    h.state.intake = { record: {} };
    h.state.tab = { ...quoteTab(1, 'AddVehicle'), carrier: { id: 'progressive', name: 'Progressive' }, windowId: 1 };
    h.state.filled = new Map([['vin', { path: 'vehicles[0].vin', shown: '1FT' }]]);
    h.openTab({ ...quoteTab(1, 'AddVehicle'), windowId: 2 });
    h.setActiveTab({ id: 3, url: 'https://mail.example/inbox', windowId: 1 });
    return h;
  };
  const side = start(false);
  await side.refreshTab();
  assert.deepEqual([side.state.tab?.id, side.state.tab?.background], [3, false], 'the side panel follows its own window\'s tab');
  assert.equal(side.state.cards.held, null);
  assert.ok(side.state.tabSessions.get(1).filled.has('vin'), 'the quote tab keeps its records');
  const pop = start(true);
  pop.context.chrome.windows.getLastFocused = async () => ({ id: 1 });
  await pop.refreshTab();
  assert.deepEqual([pop.state.tab?.id, pop.state.tab?.background], [1, true], 'popped out, the quote tab is still held');
  // Dragged back into the side panel's window: held again.
  const back = start(false);
  back.openTab({ ...quoteTab(1, 'AddVehicle'), windowId: 1 });
  await back.refreshTab();
  assert.deepEqual([back.state.tab?.id, back.state.tab?.background], [1, true]);
  // The panel reads the tab again when a tab moves between windows.
  assert.match(SIDEPANEL, /chrome\.tabs\.onAttached\.addListener\(refreshTab\);\s+chrome\.tabs\.onDetached\.addListener\(refreshTab\);/);
});

test('an AI pick made before an intake or driver/vehicle change still holds Continue until the agent decides', () => {
  const before = assistContextKey({ drivers: [{ first: 'Alex' }] }, { drivers: 0 });
  const after = assistContextKey({ drivers: [{ first: 'Alex' }] }, { drivers: 1 });
  const stale = { done: 'auto', approved: false, rejected: false, contextKey: before };
  const fresh = { done: 'auto', approved: false, rejected: false, contextKey: after };
  const state = { aiCache: new Map([[`1\n/quote\nm\n${before}\nk1`, stale], [`1\n/quote\nm\n${after}\nk2`, fresh], [`1\n/other\nm\n${after}\nk3`, { ...fresh }]]) };
  const context = { state };
  vm.createContext(context);
  vm.runInContext(`${extractFunction('aiDecisionBlocks')}\n${extractFunction('pendingAi')}`, context);
  assert.equal(context.pendingAi(1, '/quote').length, 2, 'the earlier pick is still pending on this page');
  stale.rejected = true;
  const left = context.pendingAi(1, '/quote');
  assert.equal(left.length, 2, 'rejection still holds Continue until resolved');
  stale.confirmed = true;
  assert.equal(context.pendingAi(1, '/quote').length, 1, 'explicit confirmation releases the rejected pick');
  assert.equal(context.pendingAi(1, '/quote')[0], fresh);
});


// Audit 2026-11-07, LEARN-08: a store that can't be written (full, broken) was silent, and the
// panel reopened would add units again or refill answers the agent changed. Now each failed write
// says so where the agent works (state.notes.storage) and is logged as the panel's error, and its
// queue goes on to the next write.
test('a write the panel cannot save on this computer is said and logged, and the next write still runs', async () => {
  const state = { tab: { id: 1 }, agentKeys: new Map([['Quote', new Set(['manual-choice'])]]), doneActions: new Set(['addVehicle:0']), notes: { usage: null, window: null, storage: null } };
  const crashes = [];
  let broken = true;
  const writes = [];
  const set = (what) => async (...args) => { if (broken) { const e = new Error('QUOTA_BYTES quota exceeded'); e.name = 'QuotaExceededError'; throw e; } writes.push([what, args]); };
  const context = { state, unsaved: new Set(), agentKeysQueue: Promise.resolve(), doneActionsQueue: Promise.resolve(), usage: { currentSession: () => ({ intakeId: 'intake-a' }) },
    agentKeysStore: { get: async () => [], set: set('keys') }, doneActionsStore: { set: set('done') }, logCrash: (err) => crashes.push(err.message) };
  vm.createContext(context);
  vm.runInContext(['persistFailed', 'persistAgentKeys', 'persistDoneActions'].map(extractFunction).join('\n'), context);
  await context.persistAgentKeys();
  await context.persistDoneActions();
  await context.persistAgentKeys();
  assert.equal(state.notes.storage?.tone, 'warn');
  assert.equal(state.notes.storage.role, 'alert');
  assert.match(state.notes.storage.title, /may not be remembered/);
  // Every write that failed is named, not only the last (CodeRabbit on PR #395).
  assert.match(state.notes.storage.text, /^The panel couldn't save which answers you changed or save the buttons and vehicles already done on this computer\./);
  assert.deepEqual(crashes, ["storage: couldn't save which answers you changed: QuotaExceededError", "storage: couldn't save the buttons and vehicles already done: QuotaExceededError",
    "storage: couldn't save which answers you changed: QuotaExceededError"], 'logCrash itself logs each message once');
  assert.equal(state.notes.usage, null, 'the other notes are kept');
  broken = false;
  await context.persistAgentKeys();
  await context.persistDoneActions();
  assert.deepEqual(writes.map(([what]) => what), ['keys', 'done'], 'each queue still writes after a failure');
});


test('AI application drops stale in-flight work and refuses duplicate frame questions', async () => {
  for (const scenario of ['new-intake', 'evicted', 'tab', 'url', 'duplicates']) {
    const record = { drivers: [] }, intake = { record };
    const x = { key: 'choice', label: 'Choice', controlKind: 'radio', choice: 'No', autoOk: true };
    const frame = { frameId: 0, documentId: 'doc-0', result: JSON.stringify(['Quote', [{ key: x.key, label: x.label, current: '' }]]) };
    const frames = scenario === 'duplicates' ? [frame, { ...frame, frameId: 2, documentId: 'doc-2' }] : [frame];
    const state = { filling: false, intake, active: {}, tab: { id: 1, url: 'https://example.test/quote' },
      aiCache: new Map([['1\n/quote', x]]), agentKeys: new Map() };
    const ctx = { tabId: 1, page: '/quote', tabUrl: state.tab.url, intake, carrier: { practice: true },
      contextKey: assistContextKey(record, state.active), snapshots: frames };
    let resolveSnapshot, snapshotEntered, calls = 0, persisted = 0;
    const started = new Promise(resolve => { snapshotEntered = resolve; });
    const snapshot = new Promise(resolve => { resolveSnapshot = resolve; });
    const context = { state, crypto: { randomUUID }, assistContextKey, aiFingerprint: JSON.stringify, pageOf: url => new URL(url).pathname,
      runKit: (tabId, carrier, func) => /answerEdits/.test(String(func)) ? frames.map(frame => ({ ...frame, result: [] })) : (calls++, snapshotEntered(), snapshot), tellRecorder: async () => {},
      persistAiPending: async () => { persisted++; }, usage: { currentSession: () => ({ intakeId: 'scope' }) } };
    vm.runInNewContext(['aiActionCurrent', 'canonicalSnapshotMetadata', 'canonicalSnapshotFrame', 'canonicalSnapshots',
      'snapshotsEqual', 'aiSnapshotFields', 'aiSnapshotFieldMatches', 'applyAi'].map(extractFunction).join('\n') + LAYOUT_STUB, context);
    const action = context.applyAi([x], ctx, 'auto');
    await started;
    if (scenario === 'new-intake') state.intake = { record };
    if (scenario === 'evicted') state.aiCache.clear();
    if (scenario === 'tab') state.tab = { ...state.tab, id: 2 };
    if (scenario === 'url') state.tab = { ...state.tab, url: 'https://example.test/quote?quote=other' };
    resolveSnapshot(frames);
    assert.equal(await action, false, scenario);
    assert.equal(calls, 1, `${scenario}: no answer execution follows the snapshot`);
    assert.equal(x.done, undefined, `${scenario}: stale work cannot become a pending approval`);
    if (scenario !== 'duplicates') assert.equal(persisted, 0, `${scenario}: stale work is not persisted`);
  }
});

test('approval expects the successful answer when a carrier redraw changes its value', async () => {
  const record = {}, intake = { record };
  const x = { key: 'choice', label: 'Choice', controlKind: 'radio', choice: 'No', autoOk: true };
  const field = { key: x.key, label: x.label, current: '' };
  const pre = [{ frameId: 0, documentId: 'doc-0', result: JSON.stringify(['Quote', [field]]) }];
  const post = [{ ...pre[0], result: JSON.stringify(['Quote', [{ ...field, current: 'Yes' }]]) }];
  const responses = [pre, [{ frameId: 0, documentId: 'doc-0', result: [{ key: x.key, label: x.label, ok: true, shown: 'No' }] }], post];
  const state = { filling: false, intake, active: {}, tab: { id: 1, url: 'https://example.test/quote' },
    aiCache: new Map([['1\n/quote', x]]), agentKeys: new Map(), filled: new Map() };
  const ctx = { tabId: 1, page: '/quote', tabUrl: state.tab.url, intake, carrier: { practice: true },
    contextKey: assistContextKey(record, state.active), snapshots: pre };
  const context = { state, crypto: { randomUUID }, assistContextKey, aiFingerprint: JSON.stringify, pageOf: url => new URL(url).pathname,
    runKit: async (tabId, carrier, func) => /answerEdits/.test(String(func)) ? pre.map(frame => ({ ...frame, result: [] })) : responses.shift(), tellRecorder: async () => {}, persistAiPending: async () => {},
    usage: { currentSession: () => ({ intakeId: 'scope' }) }, aiSafeText: String, aiRetiredSignatures: new Set() };
  vm.runInNewContext(['aiActionCurrent', 'canonicalSnapshotMetadata', 'canonicalSnapshotFrame', 'canonicalSnapshots',
    'snapshotsEqual', 'snapshotFingerprint', 'snapshotHashMatches', 'aiSnapshotFields', 'aiSnapshotFieldMatches',
    'aiQuestionHash', 'aiLiveFieldHash', 'aiOriginRecord', 'aiAnswerOrigin', 'aiCurrentAnswerPresent',
    'applyAi'].map(extractFunction).join('\n') + LAYOUT_STUB, context);
  assert.equal(await context.applyAi([x], ctx, 'auto'), true);
  assert.equal(x.done, 'auto', 'the applied choice remains a review hold');
  assert.equal(x.origin.fieldHash, JSON.stringify(['choice', 'Choice', 'No']));
  assert.equal(context.aiCurrentAnswerPresent(post, x), false, 'the redraw cannot substitute a new approval value');
  assert.equal(context.aiCurrentAnswerPresent([{ ...post[0], result: JSON.stringify(['Quote', [{ ...field, current: 'No' }]]) }], x), true);
});

// Codex review (2026-10-09): answer()'s protection did not survive executeScript, and a halt in one
// frame did not stop the others. The items carry it now; frames go one at a time.
test('an agent edit caught during an AI apply is protected, and stops the answers of the frames still to come', async () => {
  const record = {}, intake = { record };
  const xs = [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }].map(x => ({ ...x, controlKind: 'radio', choice: 'No', autoOk: true }));
  const pre = [0, 1].map(i => ({ frameId: i, documentId: `doc-${i}`, result: JSON.stringify(['Quote', [{ key: xs[i].key, label: xs[i].label, current: '' }]]) }));
  const answered = [];
  // Frame 0 answers A; the agent edited C meanwhile. Frame 1 has nothing of A's.
  const runKit = async (tabId, carrier, func, args = []) => {
    if (/answerEdits/.test(String(func))) return pre.map(frame => ({ ...frame, result: [] }));
    if (!args.length) return pre;
    answered.push(args[0].map(a => a.key).join(','));
    return [{ frameId: 0, documentId: 'doc-0', result: [{ key: 'a', label: 'A', ok: true, shown: 'No' },
      { key: 'c', label: 'C', ok: false, protected: true, reason: 'you changed this question yourself while the AI answers went in; your answer stays' }] },
    { frameId: 1, documentId: 'doc-1', result: [{ key: 'a', label: 'A', ok: false, reason: 'the question is no longer on this page' }] }];
  };
  let persisted = 0;
  const state = { filling: false, intake, active: {}, tab: { id: 1, url: 'https://example.test/quote' },
    aiCache: new Map(xs.map((x, i) => [`${i}\n/quote`, x])), agentKeys: new Map(), filled: new Map() };
  const ctx = { tabId: 1, page: '/quote', tabUrl: state.tab.url, intake, carrier: { practice: true },
    contextKey: assistContextKey(record, state.active), snapshots: pre };
  const context = { state, crypto: { randomUUID }, assistContextKey, aiFingerprint: JSON.stringify, pageOf: url => new URL(url).pathname,
    runKit, tellRecorder: async () => {}, persistAiPending: async () => {},
    agentKeysQueue: Promise.resolve(), agentKeysStore: { get: async () => [], set: async () => { persisted++; } },
    usage: { currentSession: () => ({ intakeId: 'scope' }) }, aiSafeText: String, aiRetiredSignatures: new Set() };
  vm.runInNewContext(['aiActionCurrent', 'canonicalSnapshotMetadata', 'canonicalSnapshotFrame', 'canonicalSnapshots',
    'snapshotsEqual', 'snapshotFingerprint', 'snapshotHashMatches', 'aiSnapshotFields', 'aiSnapshotFieldMatches',
    'aiQuestionHash', 'aiLiveFieldHash', 'aiOriginRecord', 'aiAnswerOrigin', 'aiCurrentAnswerPresent',
    'applyAi'].map(extractFunction).join('\n') + LAYOUT_STUB, context);
  const applied = await context.applyAi(xs, ctx, 'auto');
  assert.equal(applied, true, JSON.stringify(xs.map(x => x.error)));
  assert.deepEqual(answered, ['a'], 'frame 1\'s answer is not sent after the halt');
  assert.equal(xs[0].done, 'auto');
  assert.equal(xs[1].done, null);
  assert.match(xs[1].error, /agent edit interrupted/);
  assert.deepEqual([...state.agentKeys.get('/quote')].sort(), ['a', 'c'], 'the agent\'s edit is kept from a later fill');
  assert.equal(persisted, 1);
});

const DISPATCH_HELPERS = ['aiOriginRecord', 'aiSnapshotFields', 'aiSnapshotFieldMatches', 'aiQuestionHash',
  'aiLiveFieldHash', 'aiAnswerOrigin', 'aiActionCurrent', 'aiCacheSignature', 'aiDecisionBlocks',
  'canonicalSnapshotMetadata', 'canonicalSnapshotFrame', 'canonicalSnapshots', 'snapshotsEqual',
  'snapshotFingerprint', 'aiPendingRecord', 'persistAiPending', 'restoreAiPending',
  'discardAiSuggestions', 'pendingAi', 'applyAi'].map(extractFunction).join('\n') + LAYOUT_STUB;

test('dispatched answers retain durable holds across intake, cache and transport changes', async () => {
  for (const scenario of ['intake-replaced', 'intake-cleared', 'cache-cleared', 'transport-error']) {
    const record = {}, intake = { record }, url = 'https://example.test/quote';
    const x = { key: 'choice', label: 'Choice', controlKind: 'radio', choice: 'No', autoOk: true };
    const quoteHash = JSON.stringify(url);
    const sig = ['1', '/quote', 'gpt-6-luna', 'policy', 'context', 'item', quoteHash].join('\n');
    const field = { key: x.key, label: x.label, current: '' };
    const pre = [{ frameId: 0, documentId: 'doc-0', result: JSON.stringify(['Quote', [field]]) }];
    const after = [{ ...pre[0], result: JSON.stringify(['Quote', [{ ...field, current: 'No' }]]) }];
    const state = { filling: false, intake, active: {}, tab: { id: 1, url },
      aiCache: new Map([[sig, x]]), agentKeys: new Map(), filled: new Map() };
    const ctx = { tabId: 1, page: '/quote', tabUrl: url, intake, carrier: { practice: true },
      contextKey: assistContextKey(record, state.active), snapshots: pre };
    let stored = [], scope = 'original-intake', calls = 0, release, fail, entered;
    const started = new Promise(resolve => { entered = resolve; });
    const settlement = new Promise((resolve, reject) => { release = resolve; fail = reject; });
    const context = { state, crypto: { randomUUID }, assistContextKey, aiFingerprint: JSON.stringify, aiSafeText: String,
      DEFAULT_MODEL: 'gpt-6-luna', POLICY_VERSION: 'policy', pageOf: value => new URL(value).pathname,
      usage: { currentSession: () => scope ? { intakeId: scope } : null },
      aiPersistQueue: Promise.resolve(), aiRetiredSignatures: new Set(),
      aiPendingStore: { get: async () => stored, set: async value => { stored = value; } },
      tellRecorder: async () => {},
      runKit: (tabId, carrier, func) => {
        if (/answerEdits/.test(String(func))) return Promise.resolve(pre.map(frame => ({ ...frame, result: [] })));
        calls++;
        if (calls === 1) return Promise.resolve(pre);
        if (calls === 2) { entered(); return settlement; }
        return Promise.resolve(after);
      } };
    vm.runInNewContext(DISPATCH_HELPERS, context);
    const action = context.applyAi([x], ctx, 'auto');
    await started;
    assert.equal(stored.length, 1, 'the hold is saved before answer dispatch settles');
    assert.equal(stored[0].origin.documentId, 'doc-0');
    if (scenario === 'intake-replaced') {
      state.intake = { record: { replacement: true } }; scope = 'replacement-intake';
      context.discardAiSuggestions();
    } else if (scenario === 'intake-cleared') {
      state.intake = null; scope = null; state.aiCache.clear();
    } else state.aiCache.clear();
    if (scenario === 'transport-error') fail(new Error('settlement unavailable'));
    else release([{ frameId: 0, documentId: 'doc-0', result: [{ key: x.key, label: x.label, ok: true, shown: 'No' }] }]);
    await action;
    assert.equal(stored.length, 1, `${scenario}: no lost or duplicated pending record`);
    assert.equal(stored[0].scope, 'original-intake');
    assert.equal(context.pendingAi(1, '/quote').length, 1, `${scenario}: Continue still waits`);
    assert.equal(state.filled.size, 0, 'stale execution does not update the replacement intake bookkeeping');
    state.aiCache.clear(); scope = 'replacement-intake';
    await context.restoreAiPending();
    assert.equal(context.pendingAi(1, '/quote').length, 1, 'the physical quote hold survives reload under a new intake');
    assert.equal(stored.some(value => Object.hasOwn(value, 'record') || Object.hasOwn(value, 'contextKey')), false);
  }
});

// Codex on PR #43: a panel closed or reloaded mid-quote must not add a vehicle or trailer again.
test('done actions are kept per intake and tab, restored once after a reload', async () => {
  const memoryStore = {};
  const tab = { id: 7 };
  const session = { intakeId: 'intake-a' };
  const make = () => {
    const state = { tab, doneActions: new Set() };
    const context = { state, usage: { currentSession: () => session }, Promise, Set,
      doneActionsStore: { get: async (scope, tabId) => memoryStore[`${scope}:${tabId}`] ?? [], set: async (scope, tabId, ids) => { memoryStore[`${scope}:${tabId}`] = ids; } }, doneActionsQueue: Promise.resolve(),
      unitFormsStore: { get: async () => null } };
    vm.runInNewContext(`var doneActionsQueue = Promise.resolve();\n${SIDEPANEL.match(/const doneRestored = new Set\(\);/)[0]}\n` + ['persistDoneActions', 'restoreDoneActions'].map(extractFunction).join('\n'), context);
    return context;
  };
  const before = make();
  before.state.doneActions = new Set(['lookupVin:0', 'trailerEntered:0']);
  await before.persistDoneActions();
  const after = make();
  await after.restoreDoneActions(7);
  assert.deepEqual([...after.state.doneActions].sort(), ['lookupVin:0', 'trailerEntered:0']);
  after.state.doneActions.delete('lookupVin:0');
  await after.restoreDoneActions(7);
  assert.ok(!after.state.doneActions.has('lookupVin:0'), 'restored once: a later arrival keeps the panel\'s own set');
  session.intakeId = 'intake-b';
  const other = make();
  await other.restoreDoneActions(7);
  assert.equal(other.state.doneActions.size, 0, 'another intake starts clean');
  // Codex on PR #43: another tab's record is its own key; writing one never drops the other.
  session.intakeId = 'intake-a';
  const otherTab = make();
  otherTab.state.tab = { id: 8 };
  otherTab.state.doneActions = new Set(['trailerEntered:0']);
  await otherTab.persistDoneActions();
  const back = make();
  await back.restoreDoneActions(7);
  assert.deepEqual([...back.state.doneActions].sort(), ['lookupVin:0', 'trailerEntered:0'], 'tab 7 kept');
});

// Audit 2026-11-07, FLOW-06: a panel opened again forgot the steps it had continued from (an
// automatic fill on a step the agent went back to clicked Next again), a pause, the pages whose
// follow-ups fill by themselves and the tab's quote-state hold. Each tab's journal is kept in
// storage.session (the panel's `store`), keys and ids only, and read as the panel comes to the tab.
// `memory`: the store's contents; `writes`: each key written.
function journalHarness(memory, { session = { intakeId: 'intake-a' }, tabId = 7 } = {}) {
  const writes = [];
  const state = { tab: { id: tabId }, tabSessions: new Map(), quoteStates: new Map(), doneSteps: new Set(), autoPages: new Set(), autoPaused: false, advanceRetried: new Set(), agentPageEdits: new Set() };
  const context = {
    state, usage: { currentSession: () => session },
    store: { get: async (k) => structuredClone(memory[k]), set: async (k, v) => { writes.push(k); memory[k] = structuredClone(v); }, remove: async (k) => { delete memory[k]; }, keys: async () => Object.keys(memory) },
  };
  const block = SIDEPANEL.slice(SIDEPANEL.indexOf("const JOURNAL_PREFIX = 'journal:';"), SIDEPANEL.indexOf('function journalOf('));
  const names = ['journalOf', 'journalMerged', 'keepJournal', 'forgetJournals', 'restoreJournal'].filter((name) => SIDEPANEL.includes(`function ${name}(`));
  vm.runInNewContext(`${block}\n${names.map(extractFunction).join('\n')}`, context);
  return { context, state, writes };
}

test('a tab’s continued steps, pause, filled pages and quote state outlive the panel (FLOW-06)', async () => {
  // Made in the harness's realm: compared as plain data.
  const plain = (x) => JSON.parse(JSON.stringify(x));
  const memory = {};
  const session = { intakeId: 'intake-a' };
  const pick = { carrier: 'progressive', code: 'CA', session: 's1', dismissed: null };
  const before = journalHarness(memory, { session });
  Object.assign(before.state, { doneSteps: new Set(['application|v0|Vehicles@next']), autoPages: new Set(['application']), autoPaused: true, advanceRetried: new Set(['application|v1|Vehicles@next']), agentPageEdits: new Set(['/quote|s:Policyholder Information']) });
  before.state.quoteStates.set(7, pick);
  await before.context.keepJournal(7);
  await before.context.keepJournal(7);
  assert.deepEqual(before.writes, ['journal:7'], 'written once while nothing changed');
  // Another tab's, from its kept session: its own key.
  before.state.tabSessions.set(8, { doneSteps: new Set(['Drivers|d0|next']), autoPages: new Set(), autoPaused: false });
  await before.context.keepJournal(8);
  assert.deepEqual(plain([memory['journal:8'].doneSteps, memory['journal:8'].quoteState]), [['Drivers|d0|next'], null]);
  // No answer or client text: keys, pages and the state's code only.
  assert.deepEqual(Object.keys(memory['journal:7']).sort(), ['advanceRetried', 'agentPageEdits', 'autoPages', 'autoPaused', 'doneSteps', 'quoteState', 'scope']);

  // The panel opened again on that tab: all of it is back, once.
  const after = journalHarness(memory, { session });
  await after.context.restoreJournal(7);
  assert.deepEqual(plain([[...after.state.doneSteps], [...after.state.autoPages], after.state.autoPaused, [...after.state.advanceRetried], [...after.state.agentPageEdits], after.state.quoteStates.get(7)]),
    [['application|v0|Vehicles@next'], ['application'], true, ['application|v1|Vehicles@next'], ['/quote|s:Policyholder Information'], pick]);
  after.state.autoPaused = false;
  after.state.doneSteps.clear();
  await after.context.restoreJournal(7);
  assert.deepEqual([after.state.autoPaused, after.state.doneSteps.size], [false, 0], 'once: what the panel did since stays');
  // A tab no longer in front by the time the journal is read: left for its own arrival.
  const moved = journalHarness(memory, { session });
  const reading = moved.context.restoreJournal(7);
  moved.state.tab = { id: 9 };
  await reading;
  assert.deepEqual([moved.state.doneSteps.size, moved.state.quoteStates.size], [0, 0]);
  // Another intake: the tab's quote state only (it outlives the intake), no fill's record.
  const other = journalHarness(memory, { session: { intakeId: 'intake-b' } });
  await other.context.restoreJournal(7);
  assert.deepEqual(plain([other.state.doneSteps.size, other.state.autoPages.size, other.state.autoPaused, other.state.quoteStates.get(7)]), [0, 0, false, pick]);

  // A new, cleared or reloaded client: every journal keeps its quote state only; a closed tab's goes.
  await after.context.forgetJournals();
  assert.deepEqual([plain(memory['journal:7']), memory['journal:8']], [{ scope: null, quoteState: pick }, undefined]);
  const reloaded = journalHarness(memory, { session });
  await reloaded.context.restoreJournal(7);
  assert.deepEqual(plain([reloaded.state.doneSteps.size, reloaded.state.autoPaused, reloaded.state.quoteStates.get(7)]), [0, false, pick]);
  await after.context.forgetJournals(7);
  assert.equal(memory['journal:7'], undefined);

  // Read as the panel comes to a tab, before the page's layout is asked for; kept as each fill ends,
  // as Continue is clicked again or pauses, as the agent's Fill lifts a pause, and as the quote state
  // changes. Forgotten on a new or cleared client and a closed tab.
  assert.match(extractFunction('refreshTab'), /await restoreJournal\(state\.tab\?\.id\);[\s\S]*scheduleLayout\(/);
  for (const name of ['fillPage', 'autoFill']) assert.match(extractFunction(name), /\} finally \{[\s\S]*?state\.filling = false;[\s\S]*?keepJournal\(tabId\);/, name);
  assert.match(extractFunction('fillPage'), /if \(!auto && state\.autoPaused\) \{ state\.autoPaused = false; keepJournal\(state\.tab\.id, \{ dropped: \['autoPaused'\] \}\); \}/);
  assert.equal(extractFunction('watchNextStep').match(/keepJournal\(tabId(, \{ dropped: [^\n]*\})?\);/g)?.length, 2);
  for (const name of ['noteQuoteState', 'inheritQuoteState', 'stateIssue', 'dismissState']) assert.match(extractFunction(name), /keepJournal\(/, name);
  assert.match(extractFunction('loadFile'), /state\.doneSteps = new Set\(\);[\s\S]*await forgetJournals\(\);/);
  assert.match(extractFunction('clearClient'), /await forgetJournals\(\);/);
  assert.match(SIDEPANEL, /chrome\.tabs\.onRemoved\.addListener\(\(tabId\) => \{[^\n]*forgetJournals\(tabId\);/);
});

// #401 review: a journal written before the panel read it back (a recorder message reaching
// noteQuoteState while refreshTab waited) replaced the stored one; the Continues clicked again were
// the panel's, not the tab's; and a write that failed was taken as written.
test('a tab’s journal written before it is read back keeps what was stored, each tab its own retried Continues', async () => {
  const plain = (x) => JSON.parse(JSON.stringify(x));
  const pick = { carrier: 'progressive', code: 'CA', session: 's1', dismissed: null };
  const memory = { 'journal:7': { scope: 'intake-a', doneSteps: ['application|v0|Vehicles@next'], autoPages: ['application'], autoPaused: true, advanceRetried: ['application|v1|Vehicles@next'], quoteState: null } };
  const early = journalHarness(memory);
  early.state.quoteStates.set(7, pick);
  await early.context.keepJournal(7);
  assert.deepEqual(plain(memory['journal:7']), { scope: 'intake-a', doneSteps: ['application|v0|Vehicles@next'], autoPages: ['application'], autoPaused: true,
    advanceRetried: ['application|v1|Vehicles@next'], agentPageEdits: [], quoteState: pick }, 'the stored journal stays, with the quote state added');
  await early.context.restoreJournal(7);
  assert.deepEqual(plain([[...early.state.doneSteps], [...early.state.autoPages], early.state.autoPaused, [...early.state.advanceRetried]]),
    [['application|v0|Vehicles@next'], ['application'], true, ['application|v1|Vehicles@next']]);

  // Each tab's own retried Continues: tab 8's kept session, not the tab in front.
  early.state.tabSessions.set(8, { doneSteps: new Set(), autoPages: new Set(), autoPaused: false, advanceRetried: new Set(['Drivers|d0|next']) });
  await early.context.keepJournal(8);
  assert.deepEqual(plain(memory['journal:8'].advanceRetried), ['Drivers|d0|next']);
  assert.match(extractFunction('refreshTab'), /const keys = \[[^\]]*'advanceRetried'[^\]]*\];/);
  assert.match(extractFunction('refreshTab'), /Object\.assign\(state, previous \?\? \{[\s\S]*?advanceRetried: new Set\(\)[\s\S]*?\}\);/);
  assert.match(extractFunction('tabMaps'), /saved = \{[\s\S]*?advanceRetried: new Set\(\)[\s\S]*?\};/);

  // A write that fails is written again by the next call, unchanged as the journal is.
  const failing = journalHarness({});
  failing.state.doneSteps.add('application|v0|Vehicles@next');
  const set = failing.context.store.set;
  failing.context.store.set = async () => { throw new Error('quota'); };
  await failing.context.keepJournal(7);
  failing.context.store.set = set;
  await failing.context.keepJournal(7);
  assert.deepEqual(failing.writes, ['journal:7']);
});

// #401 review: a journal merged before it was read back could only add, so a quote state the panel
// forgot (another carrier, no state), a pause the agent's Fill lifted, or a step to continue from
// again came back from the stored copy, and a stale pick then held every fill on the tab.
test('what the panel takes out of a tab’s journal before reading it back stays out', async () => {
  const plain = (x) => JSON.parse(JSON.stringify(x));
  const pick = { carrier: 'progressive', code: 'CA', session: 's1', dismissed: null };
  const memory = { 'journal:7': { scope: 'intake-a', doneSteps: ['application|v0|Vehicles@next', 'Drivers|d0|next'], autoPages: ['application'], autoPaused: true, advanceRetried: [], quoteState: pick } };
  const early = journalHarness(memory);
  // The panel had the pick, then forgot it; Fill lifted the pause; a lost Continue is to be clicked again.
  await early.context.keepJournal(7, { dropped: ['quoteState', 'autoPaused', 'step:Drivers|d0|next'] });
  assert.deepEqual(plain([memory['journal:7'].quoteState, memory['journal:7'].autoPaused, memory['journal:7'].doneSteps]), [null, false, ['application|v0|Vehicles@next']]);
  // Stored before the change (the write failed, or another copy's): the read-back leaves them out too.
  memory['journal:7'] = { scope: 'intake-a', doneSteps: ['Drivers|d0|next'], autoPages: [], autoPaused: true, advanceRetried: [], quoteState: pick };
  const later = journalHarness(memory);
  later.context.store.set = async () => { throw new Error('quota'); };
  await later.context.keepJournal(7, { dropped: ['quoteState', 'autoPaused', 'step:Drivers|d0|next'] });
  await later.context.restoreJournal(7);
  assert.deepEqual([later.state.quoteStates.has(7), later.state.autoPaused, later.state.doneSteps.size], [false, false, 0]);
  // #401 review: a write before the read-back merged the stored pick in, but cached the copy's own
  // journal, so forgetting the pick, which leaves that journal as it was, wrote nothing, and a panel
  // opened later brought the pick back. The cache holds what was stored.
  memory['journal:7'] = { scope: 'intake-a', doneSteps: [], autoPages: [], autoPaused: false, advanceRetried: [], quoteState: pick };
  const cached = journalHarness(memory);
  await cached.context.keepJournal(7);
  assert.deepEqual(plain(memory['journal:7'].quoteState), pick, 'a fill ending first keeps the stored pick');
  await cached.context.keepJournal(7, { dropped: ['quoteState'] });
  assert.equal(memory['journal:7'].quoteState, null, 'the pick forgotten is written out');
  await cached.context.restoreJournal(7);
  const reopened = journalHarness(memory);
  await reopened.context.restoreJournal(7);
  assert.equal(reopened.state.quoteStates.has(7), false, 'and a panel opened later has none');
  // Another copy wrote the old pick back after this one forgot it, before this one read the tab's
  // journal back: the read-back leaves it out here and writes it out there, whatever was cached.
  const raced = journalHarness(memory);
  await raced.context.keepJournal(7, { dropped: ['quoteState'] });
  memory['journal:7'] = { ...memory['journal:7'], quoteState: pick };
  await raced.context.restoreJournal(7);
  assert.deepEqual([raced.state.quoteStates.has(7), memory['journal:7'].quoteState], [false, null]);
  // Where they are taken out.
  assert.match(extractFunction('noteQuoteState'), /else state\.quoteStates\.delete\(tabId\);\n\s*keepJournal\(tabId, code \? \{\} : \{ dropped: \['quoteState'\] \}\);/);
  assert.match(extractFunction('stateIssue'), /state\.quoteStates\.delete\(tabId\); pick = null; keepJournal\(tabId, \{ dropped: \['quoteState'\] \}\);/);
  assert.match(extractFunction('fillPage'), /state\.autoPaused = false; keepJournal\(state\.tab\.id, \{ dropped: \['autoPaused'\] \}\);/);
  assert.match(extractFunction('watchNextStep'), /state\.doneSteps\.delete\(doneKey\);\n\s*keepJournal\(tabId, \{ dropped: \[`step:\$\{doneKey\}`\] \}\);/);
});

// Audit 2026-11-07, FLOW-17 (the maintainer: 24 hours on this computer): after a browser restart the
// same PDF came back with none of the agent's corrections and checks. Each save keeps them in local
// storage (keepKeptWork); the same intake loaded with no copy in the session gets them back
// (restoreKeptWork), the derived values following; a new client's intake or Clear lets them go.
test('the agent\'s corrections and checks of an intake come back after a browser restart, for a day', async () => {
  const memory = {};
  const local = {
    get: async (k) => Object.fromEntries([].concat(k).filter((x) => x in memory).map((x) => [x, structuredClone(memory[x])])),
    set: async (o) => { Object.assign(memory, structuredClone(o)); }, remove: async (k) => { for (const x of k) delete memory[x]; },
  };
  const context = { keptWorkLocal: local, KEPT_WORK_PREFIX, checksOn, keptFresh, keptWorkOf, get: getPath, set: setPath, rederive, JSON, Date, structuredClone, keptHeld: new Set() };
  vm.runInNewContext(['keepKeptWork', 'restoreKeptWork'].map(extractFunction).join('\n'), context);
  const warnings = [{ code: 'drivers.cdl', path: 'drivers[0].cdl' }, { code: 'garaging.zip', path: 'garaging.zip' }];
  const fresh = () => ({ intakeId: 'pdf-1', record: { garaging: { zip: '33101' }, drivers: [{ cdl: null }] }, warnings: warnings.map((w) => ({ ...w })), agentEdited: [], done: [] });
  const intake = fresh();
  intake.record.garaging.zip = '33139';
  intake.agentEdited = ['garaging.zip'];
  intake.done = [0];
  await context.keepKeptWork(intake);
  const key = `${KEPT_WORK_PREFIX}pdf-1`;
  const at = memory[key].at;
  assert.deepEqual([memory[key].edits, memory[key].checks], [[['garaging.zip', '33139']], [{ code: 'drivers.cdl', path: 'drivers[0].cdl', n: 0 }]]);
  // A save that changed neither leaves their day as it was.
  memory[key].at = at - 1000;
  await context.keepKeptWork(intake);
  assert.equal(memory[key].at, at - 1000);
  // The same PDF read again with no session copy: they are back.
  const again = fresh();
  assert.equal(JSON.stringify(await context.restoreKeptWork(again)), JSON.stringify({ edits: 1, checks: 1 }));
  assert.deepEqual([again.record.garaging.zip, [...again.agentEdited], [...again.done]], ['33139', ['garaging.zip'], [0]]);
  // Past the day: nothing comes back, and the kept copy goes.
  memory[key].at = Date.now() - KEPT_WORK_MS - 1;
  assert.equal(await context.restoreKeptWork(fresh()), null);
  assert.equal(memory[key], undefined);
  // Undone: nothing left to keep, so nothing is kept.
  const undone = fresh();
  await context.keepKeptWork({ ...undone, agentEdited: ['garaging.zip'] });
  assert.ok(memory[key]);
  await context.keepKeptWork(undone);
  assert.equal(memory[key], undefined);
  // Kept with each save; brought back only where no copy of the same intake was in the session, after
  // the last client's go; Clear this client and the panel opening let theirs go.
  assert.match(extractFunction('save'), /await store\.set\('intake', state\.intake\);\n\s+await keepKeptWork\(state\.intake\);/);
  const load = extractFunction('loadFile');
  assert.match(load, /if \(same\) keepWork\(state\.intake, same\);[\s\S]{0,400}await forgetKeptWork\(\{ except: summary\.intakeId \}\);[\s\S]{0,400}const restored = gate\?\.known \? await restoreKeptWork\(state\.intake, gate\.after\) : null;[\s\S]{0,200}state\.view = firstView\(state\.intake\);/);
  assert.match(load, /restored \? `Same intake as earlier: you \$\{work\}, and that's back \(kept on this computer for a day\)\.`/);
  assert.match(extractFunction('clearClient'), /await clearKeptWork\(\)/);
  assert.match(extractFunction('init'), /\n\s+forgetKeptWork\(\);\n/);
});

// #436 review: Clear this client said nothing when the kept corrections couldn't be deleted, and the
// same PDF loaded before their day ran out brought them back. A failed Clear is said, remembered (in
// memory, and in local storage where it can be), and tried again, for what was kept before it,
// before anything kept is read back; while it still fails, nothing comes back.
test('a Clear that could not delete the kept corrections says so, and is tried again before any come back', async () => {
  const memory = { 'keptWork:pdf-1': { at: 1, edits: [['garaging.zip', '33139']], checks: [] } };
  let failing = true;
  const local = {
    get: async (k) => Object.fromEntries([].concat(k).filter((x) => x in memory).map((x) => [x, memory[x]])),
    set: async (o) => { Object.assign(memory, o); },
    remove: async (k) => { if (failing && k.some((x) => x.startsWith('keptWork:'))) throw new Error('storage'); for (const x of k) delete memory[x]; },
    getKeys: async () => Object.keys(memory),
  };
  // forgetKeptWork as core.js has it (null when the storage refused).
  assert.match(SIDEPANEL, /const forgetKeptWork = \(options = \{\}\) => pruneKeptWork\(keptWorkLocal, options\)\.catch\(\(\) => null\);/);
  const context = { keptWorkLocal: local, forgetKeptWork: (options = {}) => pruneKeptWork(local, options).catch(() => null), Date, Number };
  vm.runInNewContext(`let keptClearAt = null;\nconst KEPT_CLEAR_KEY = 'keptWorkClear';\n${['clearKeptWork', 'keptWorkCleared'].map(extractFunction).join('\n')}`, context);
  assert.equal(await context.clearKeptWork(), 'retry');
  assert.ok(memory['keptWork:pdf-1'], 'still there');
  const at = memory.keptWorkClear;
  assert.ok(Number.isFinite(at), 'the failed Clear is remembered');
  // Still failing: only what was kept since the Clear may come back.
  assert.deepEqual({ ...(await context.keptWorkCleared()) }, { known: true, after: at });
  failing = false;
  assert.deepEqual({ ...(await context.keptWorkCleared()) }, { known: true, after: -Infinity });
  assert.deepEqual(Object.keys(memory), []);
  // #436 review: the failed Clear can't be noted either: it says the work may come back.
  const unnoted = { ...context, keptWorkLocal: { ...local, set: async () => { throw new Error('storage'); } } };
  failing = true;
  memory['keptWork:pdf-1'] = { at: 1, edits: [], checks: [] };
  vm.runInNewContext(`let keptClearAt = null;\nconst KEPT_CLEAR_KEY = 'keptWorkClear';\n${['clearKeptWork', 'keptWorkCleared'].map(extractFunction).join('\n')}`, unnoted);
  assert.equal(await unnoted.clearKeptWork(), 'unsure');
  // The note can't be read: not known, so nothing comes back.
  const unread = { ...context, keptWorkLocal: { ...local, get: async () => { throw new Error('storage'); } } };
  vm.runInNewContext(`let keptClearAt = null;\nconst KEPT_CLEAR_KEY = 'keptWorkClear';\n${['clearKeptWork', 'keptWorkCleared'].map(extractFunction).join('\n')}`, unread);
  assert.deepEqual({ ...(await unread.keptWorkCleared()) }, { known: false });
  // Said where Clear leaves the panel, as it stands, and tried again before the same PDF's work is
  // read back, which brings back only what was kept after the Clear.
  const clear = extractFunction('clearClient');
  assert.match(clear, /const cleared = await clearKeptWork\(\);\n\s+if \(cleared !== 'cleared'\) \{[\s\S]{0,700}\$\('load-error'\)\.hidden = false;/);
  assert.match(clear, /cleared === 'unsure'/);
  const load = extractFunction('loadFile');
  assert.match(load, /const gate = same \? null : await keptWorkCleared\(\);\n\s+const restored = gate\?\.known \? await restoreKeptWork\(state\.intake, gate\.after\) : null;/);
  assert.match(load, /if \(gate && !gate\.known\) holdKeptWork\(state\.intake\.intakeId\);/);
  assert.match(extractFunction('init'), /\n\s+keptWorkCleared\(\);\n/);
});

// #436 review: a correction can raise a check of its own (NTL set to Yes with cargo: agentEdit's
// ntlCargoEdited). The PDF read again after a restart has no such check, so its kept Looks right had
// nothing to land on, and the next save dropped it. The checks a correction raises are raised again
// before the kept checks are matched, as agentEdit does; Owner drives answered likewise, by its edit
// and by its check's Looks right.
test('a correction brought back after a restart raises its own checks again, and keeps their Looks right', async () => {
  const memory = {};
  const local = {
    get: async (k) => Object.fromEntries([].concat(k).filter((x) => x in memory).map((x) => [x, structuredClone(memory[x])])),
    set: async (o) => { Object.assign(memory, structuredClone(o)); }, remove: async (k) => { for (const x of k) delete memory[x]; },
  };
  const replayed = [];
  const context = { keptWorkLocal: local, KEPT_WORK_PREFIX, checksOn, keptFresh, keptWorkOf, get: getPath, set: setPath, rederive, JSON, Date, structuredClone, keptHeld: new Set(),
    ntlWithCargo: (r) => r.coverage.ntl === true && r.coverage.cargo === true, NTL_CARGO_MESSAGE: 'NTL and cargo',
    ntlAnswerEdited: (intake, path) => replayed.push(['answer', path]), ntlPrimaryEdited: () => replayed.push(['primary']), ntlNotesItem: () => replayed.push(['notes']),
    ownerDrivesAnswered: (intake, what) => { replayed.push(['owner', what]); return false; } };
  const names = ['keepKeptWork', 'restoreKeptWork', 'ntlCargoEdited', 'editChecks'].filter((name) => name === 'ntlCargoEdited' || PANEL_SOURCE.includes(`function ${name}(`));
  vm.runInNewContext(names.map(extractFunction).join('\n'), context);
  const fresh = () => ({ intakeId: 'pdf-2', record: { coverage: { ntl: false, cargo: true, autoLiability: 'Yes' }, applicant: {} },
    warnings: [{ code: 'drivers.owner-excluded', path: 'applicant.ownerDrives' }], agentEdited: [], done: [] });
  // The agent set NTL to Yes (agentEdit raised the NTL-and-cargo check), then said Looks right on it and on the owner's.
  const intake = fresh();
  intake.record.coverage.ntl = true;
  intake.agentEdited = ['coverage.ntl'];
  context.ntlCargoEdited(intake);
  intake.done = [0, 1];
  await context.keepKeptWork(intake);
  const again = fresh();
  await context.restoreKeptWork(again);
  assert.deepEqual(JSON.parse(JSON.stringify([again.warnings.map((w) => w.code), [...again.done].sort()])), [['drivers.owner-excluded', 'coverage.ntl-cargo'], [0, 1]]);
  assert.deepEqual(JSON.parse(JSON.stringify(replayed)), [['answer', 'coverage.ntl'], ['primary'], ['owner', { check: { i: 0, done: true } }]]);
});

// Typing "No" / "None" / "N/A" into USDOT or MC empties the box and sets noDot/noMc + dot.none/mc.none
// (noNumberEdit). Kept work keeps the No as 'No' so a browser-restart restore reproduces the record
// state, the "No" intake note (whatever word was typed), and carrier answers — while a number or an
// emptied box keeps its own meaning.
test('USDOT or MC typed as No survives kept-work restore with its "No" note and carrier answers; a number or emptied box keeps its own meaning', async () => {
  const memory = {};
  const local = {
    get: async (k) => Object.fromEntries([].concat(k).filter((x) => x in memory).map((x) => [x, structuredClone(memory[x])])),
    set: async (o) => { Object.assign(memory, structuredClone(o)); },
    remove: async (k) => { for (const x of k) delete memory[x]; },
  };
  const context = {
    keptWorkLocal: local, KEPT_WORK_PREFIX, checksOn, keptFresh, keptWorkOf,
    get: getPath, set: setPath, noNumberEdit, rederive, JSON, Date, structuredClone, keptHeld: new Set(),
  };
  vm.runInNewContext(['keepKeptWork', 'restoreKeptWork', 'changedFromRead'].map(extractFunction).join('\n'), context);

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { readIntakeFields } = await import('../src/intake.js');
  const sampleRaw = await readIntakeFields(pdfjs, new Uint8Array(fs.readFileSync(new URL('./fixtures/sample-intake.pdf', import.meta.url))));
  const baseRaw = { ...sampleRaw, dot_number: '', mc_number: '', mc_dot_60days: '' };
  const load = (id, overrides = {}) => {
    const res = normalizeIntake({ ...baseRaw, ...overrides }, { today: new Date('2026-09-30') });
    return { ...res, intakeId: id, done: [], agentEdited: [], intakeRecord: structuredClone(res.record) };
  };
  const editLive = (intake, path, value) => {
    setPath(intake.record, path, value);
    noNumberEdit(intake, path);
    const edited = new Set(intake.agentEdited);
    edited.add(path);
    intake.agentEdited = [...edited];
    rederive(intake.record, path, { keep: edited, intake });
  };
  const progressiveDot = (r) => buildPlan(r, progressive).find((s) => s.q === '1ED')?.value;
  const geicoDot = (r) => buildPlan(r, geico).find((s) => s.name === 'Has a USDOT number')?.value;
  const amwinsMc = (r) => buildPlan(r, amwins).find((s) => s.selector === '#hasMcNumber')?.value;

  // 1. Typed "No", "None", "N/A" into USDOT: restored as 'No' with the "No" note whatever word was typed.
  for (const typed of ['No', 'None', 'N/A']) {
    const id = `dot-${typed}`;
    const live = load(id);
    editLive(live, 'applicant.dot', typed);
    await context.keepKeptWork(live);
    assert.deepEqual(memory[`${KEPT_WORK_PREFIX}${id}`].edits, [['applicant.dot', 'No']], typed);
    const restored = load(id);
    const counts = await context.restoreKeptWork(restored);
    assert.deepEqual(JSON.parse(JSON.stringify(counts)), { edits: 1, checks: 0 }, typed);
    assert.deepEqual([restored.record.applicant.dot, restored.record.applicant.noDot], [null, true], typed);
    assert.deepEqual([...restored.agentEdited], ['applicant.dot'], typed);
    assert.equal(restored.warnings.find((w) => w.code === 'dot.none')?.msg, 'USDOT # "No": the client has no USDOT number.', typed);
    assert.equal(progressiveDot(restored.record), 'No - and the customer will not have a USDOT number', typed);
    assert.equal(geicoDot(restored.record), 'No', typed);
  }

  // 2. Typed "None" into MC: restored as 'No' with the "No" note and AmWINS answer false.
  const liveMc = load('mc-none');
  editLive(liveMc, 'applicant.mc', 'None');
  await context.keepKeptWork(liveMc);
  assert.deepEqual(memory[`${KEPT_WORK_PREFIX}mc-none`].edits, [['applicant.mc', 'No']]);
  const restoredMc = load('mc-none');
  await context.restoreKeptWork(restoredMc);
  assert.deepEqual([restoredMc.record.applicant.mc, restoredMc.record.applicant.noMc], [null, true]);
  assert.equal(restoredMc.warnings.find((w) => w.code === 'mc.none')?.msg, 'MC # "No": the client has no MC number.');
  assert.equal(amwinsMc(restoredMc.record), false);

  // 3. Counterexample: a real USDOT number restored (over a PDF that said "No").
  const liveNum = load('dot-num-over-no', { dot_number: 'No' });
  editLive(liveNum, 'applicant.dot', '7654321');
  await context.keepKeptWork(liveNum);
  const restoredNum = load('dot-num-over-no', { dot_number: 'No' });
  await context.restoreKeptWork(restoredNum);
  assert.deepEqual([restoredNum.record.applicant.dot, restoredNum.record.applicant.noDot], ['7654321', null]);
  assert.match(restoredNum.warnings.find((w) => w.code === 'dot.none')?.msg ?? '', /^No longer applies after your edit:/);
  assert.equal(progressiveDot(restoredNum.record), 'Yes - the customer has a USDOT number');

  // 4. Counterexample: emptying the USDOT box when the PDF had a number leaves noDot null and adds no note.
  const liveCleared = load('dot-cleared', { dot_number: '1234567' });
  editLive(liveCleared, 'applicant.dot', null);
  await context.keepKeptWork(liveCleared);
  assert.deepEqual(memory[`${KEPT_WORK_PREFIX}dot-cleared`].edits, [['applicant.dot', null]]);
  const restoredCleared = load('dot-cleared', { dot_number: '1234567' });
  await context.restoreKeptWork(restoredCleared);
  assert.deepEqual([restoredCleared.record.applicant.dot, restoredCleared.record.applicant.noDot], [null, null]);
  assert.equal(restoredCleared.warnings.find((w) => w.code === 'dot.none'), undefined);

  // 5. Counterexample: emptying a box whose PDF already said "No" keeps the earlier No,
  //    and legacy kept work (['applicant.dot', null]) written by the released build also restores cleanly.
  const liveEmptyOnNo = load('dot-empty-on-no', { dot_number: 'No' });
  editLive(liveEmptyOnNo, 'applicant.dot', null);
  await context.keepKeptWork(liveEmptyOnNo);
  const restoredEmptyOnNo = load('dot-empty-on-no', { dot_number: 'No' });
  await context.restoreKeptWork(restoredEmptyOnNo);
  assert.deepEqual([restoredEmptyOnNo.record.applicant.dot, restoredEmptyOnNo.record.applicant.noDot], [null, true]);
  assert.equal(restoredEmptyOnNo.warnings.find((w) => w.code === 'dot.none')?.msg, 'USDOT # "No": the client has no USDOT number.');

  memory[`${KEPT_WORK_PREFIX}legacy-null`] = { at: Date.now(), edits: [['applicant.dot', null]], checks: [] };
  const legacyRestored = load('legacy-null', { dot_number: 'No' });
  await context.restoreKeptWork(legacyRestored);
  assert.deepEqual([legacyRestored.record.applicant.dot, legacyRestored.record.applicant.noDot], [null, true]);
  assert.equal(legacyRestored.warnings.find((w) => w.code === 'dot.none')?.msg, 'USDOT # "No": the client has no USDOT number.');
});

// restoreKeptWork must pass intake to rederive (as agentEdit does) so fixed checks (id.invalid,
// phone.invalid, dob.invalid, claims.blank, etc.) retire to info instead of staying open after a
// browser restart, and derived warnings (like prior.carrier-is-quoted) are raised again.
test('a correction brought back after a restart settles its intake checks and re-raises derived warnings as agentEdit does', async () => {
  const memory = {};
  const local = {
    get: async (k) => Object.fromEntries([].concat(k).filter((x) => x in memory).map((x) => [x, structuredClone(memory[x])])),
    set: async (o) => { Object.assign(memory, structuredClone(o)); },
    remove: async (k) => { for (const x of k) delete memory[x]; },
  };
  const context = {
    keptWorkLocal: local, KEPT_WORK_PREFIX, checksOn, keptFresh, keptWorkOf,
    get: getPath, set: setPath, noNumberEdit, rederive, checkHolds, quotedCarrierPolicy,
    state: { tab: { carrier: { id: 'progressive' } } },
    JSON, Date, structuredClone, keptHeld: new Set(),
  };
  vm.runInNewContext(['keepKeptWork', 'restoreKeptWork', 'changedFromRead', 'followChecks', 'checkShown', 'firstView'].map(extractFunction).join('\n'), context);

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { readIntakeFields } = await import('../src/intake.js');
  const sampleRaw = await readIntakeFields(pdfjs, new Uint8Array(fs.readFileSync(new URL('./fixtures/sample-intake.pdf', import.meta.url))));
  const rawWithChecks = {
    ...sampleRaw,
    garaging_address: '125 Maple Leaf Dr, Springfield, IL 62704',
    phone_number: '555-123',
    dot_number: 'pending',
    mc_number: '',
    mc_dot_60days: '',
    drv_first_1: 'Jordan',
    drv_dob_1: '13/45/1980',
    drv_dob_2: '07/09/1995',
    drv_cdl_yr_1: '',
    veh_vin_2: '1FTBR3X87MKA12345',
    veh_ownership: 'Owned',
    ins_type_1: 'Commercial Auto', ins_carrier_1: 'Travelers', ins_limit_1: '$1M CSL', ins_exp_1: '10/31/2026',
    claims_details: '',
  };
  const load = () => {
    const res = normalizeIntake(rawWithChecks, { today: new Date('2026-09-30') });
    return { ...res, intakeId: 'checks-1', done: [], agentEdited: [], intakeRecord: structuredClone(res.record) };
  };

  // Sanity check: the fresh PDF opens with all four checks active.
  const initial = load();
  for (const code of ['id.invalid', 'phone.invalid', 'dob.invalid', 'claims.blank']) {
    assert.equal(initial.warnings.find((w) => w.code === code)?.level, 'check', `fresh PDF should have ${code}`);
  }
  assert.equal(initial.warnings.find((w) => w.code === 'prior.carrier-is-quoted'), undefined);

  // Simulate live agentEdit fixing all four checks and editing prior carrier to Progressive,
  // then marking the resulting prior.carrier-is-quoted alert done.
  const live = load();
  const liveEdits = [
    ['applicant.dot', '1234567'],
    ['applicant.phone', '305-555-1234'],
    ['drivers[0].dob', '04/12/1980'],
    ['claims.text', 'No claims'],
    ['priorInsurance[0].carrier', 'Progressive'],
  ];
  const edited = new Set();
  for (const [path, value] of liveEdits) {
    setPath(live.record, path, value);
    noNumberEdit(live, path);
    edited.add(path);
    live.agentEdited = [...edited];
    context.followChecks(live, path, value);
    rederive(live.record, path, { keep: edited, intake: live });
  }
  const quotedIdx = live.warnings.findIndex((w) => w.code === 'prior.carrier-is-quoted');
  assert.ok(quotedIdx >= 0, 'live edit raises prior.carrier-is-quoted');
  live.done = [...new Set([...live.done, quotedIdx])];

  // Keep work and restore on a fresh PDF after a simulated browser restart.
  await context.keepKeptWork(live);
  const restored = load();
  await context.restoreKeptWork(restored);

  for (const code of ['id.invalid', 'phone.invalid', 'dob.invalid', 'claims.blank']) {
    const w = restored.warnings.find((x) => x.code === code);
    assert.equal(w?.level, 'info', `${code} should be retired to info after restore`);
    assert.match(w?.msg ?? '', /^No longer applies after your edit:/, code);
    assert.equal(context.checkShown(w, restored), false, `${code} must not show as an open check`);
  }
  const restoredQuotedIdx = restored.warnings.findIndex((w) => w.code === 'prior.carrier-is-quoted');
  assert.ok(restoredQuotedIdx >= 0, 'derived prior.carrier-is-quoted warning is re-raised on restore');
  assert.ok(restored.done.includes(restoredQuotedIdx), 'Looks right on derived warning survives restore');
  assert.equal(context.firstView(restored), context.firstView(live), 'firstView matches live edit');
  assert.equal(context.firstView(restored), 'page');
});

// W43-39 (2026-10-22): opened again three times on one quote, the panel came back with no report.
// Each tab's reports are kept in storage.session (the panel's `store`) as the fill results they were
// made from, and made again from them on reopen. `memory`: the store's contents.
// `front`: the report key of the page in front; `live`: what the page shows (liveItems' answer), each
// read recorded in `reads`.
function keptReportsHarness(memory, { session = { intakeId: 'intake-a' }, state = {}, front = null, live = [] } = {}) {
  const rendered = [];
  const reads = [];
  const context = {
    state: { tab: { id: 7, carrier: { id: 'progressive' } }, intake: { record: {} }, reports: new Map(), ...state },
    usage: { currentSession: () => session },
    store: { get: async (k) => structuredClone(memory[k]), set: async (k, v) => { memory[k] = structuredClone(v); }, remove: async (k) => { delete memory[k]; }, keys: async () => Object.keys(memory) },
    firstUnits: () => ({ vehicles: 0, drivers: 0, trailers: 0 }),
    planFor: (record, carrier, active) => [{ drivers: active.drivers }],
    renderReport: (frames, ctx) => rendered.push({ frames, ctx }), refreshAnswers: () => rendered.push('refreshAnswers'),
    currentReportKey: () => front,
    liveItems: async (tabId, carrier, items) => { reads.push(items); return live; },
  };
  const block = SIDEPANEL.slice(SIDEPANEL.indexOf("const REPORTS_PREFIX = 'reports:';"), SIDEPANEL.indexOf('let reportsQueue = Promise.resolve();'));
  vm.runInNewContext(`${block}\nvar reportsQueue = Promise.resolve();\n${['keepReport', 'forgetKeptReports', 'restoreReports', 'reviewItems', 'answerItems', 'liveFrames', 'liveOf', 'looseText'].map(extractFunction).join('\n')}\nglobalThis.kept = () => reportsQueue;`, context);
  return { context, rendered, reads };
}

test('the panel opened again makes the tab\'s kept reports again, as of their fill, then checks the one in front against the page (W43-39)', async () => {
  const memory = { 'reports:7': { scope: 'intake-a', entries: [
    { key: '7|Drivers', page: 'Drivers', active: { drivers: 0 }, at: 100, stopped: false, frames: [{ fields: 1 }] },
    { key: '7|AddDriver|d1', page: 'AddDriver', active: { drivers: 1 }, at: 200, stopped: true, frames: [{ fields: 2 }] },
    { key: '7|Shown', page: 'Shown', at: 300, frames: [{ fields: 1 }] },
    { key: '8|Elsewhere', page: 'Elsewhere', at: 400, frames: [{ fields: 1 }] },
  ] } };
  const { context, rendered } = keptReportsHarness(memory, { state: { reports: new Map([['7|Shown', { key: '7|Shown' }]]) } });
  await context.restoreReports(7);
  const said = () => rendered.map((r) => (r === 'refreshAnswers' ? r : [r.ctx.keptKey, r.ctx.page, r.ctx.restoredAt, r.ctx.stopped, r.ctx.active.drivers, r.ctx.active.vehicles, r.ctx.plan[0].drivers, r.frames[0].fields]));
  assert.deepEqual(said(), [
    ['7|Drivers', 'Drivers', 100, false, 0, 0, 0, 1],
    ['7|AddDriver|d1', 'AddDriver', 200, true, 1, 0, 1, 2],
    'refreshAnswers',
  ], 'a report made since the panel opened is newer, and another tab\'s is never this one\'s');
  await context.restoreReports(7);
  assert.equal(rendered.length, 3, 'made again once: a later visit keeps what the panel has');
  // Another intake's, or a tab no longer in front: nothing.
  const other = keptReportsHarness(memory, { session: { intakeId: 'intake-b' } });
  await other.context.restoreReports(7);
  const moved = keptReportsHarness(memory, { state: { tab: { id: 9, carrier: { id: 'progressive' } } } });
  await moved.context.restoreReports(7);
  const none = keptReportsHarness({});
  await none.context.restoreReports(7);
  assert.deepEqual([other.rendered.length, moved.rendered.length, none.rendered.length], [0, 0, 0]);
  // A tab first shown off the rater gets them once it shows the rater.
  const later = keptReportsHarness(memory, { state: { tab: { id: 7, carrier: null } } });
  await later.context.restoreReports(7);
  assert.equal(later.rendered.length, 0);
  later.context.state.tab.carrier = { id: 'progressive' };
  await later.context.restoreReports(7);
  assert.equal(later.rendered.length, 4, 'all three reports, then the check against the page');
  // The panel's tab switch makes them again after the tab's other records.
  assert.match(extractFunction('refreshTab'), /await restoreDoneActions\(state\.tab\?\.id\);\n\s+await restoreReports\(state\.tab\?\.id\);/);
});

// GEICO live run, 2026-10-28: Quote & Coverages' report kept property damage and UMPD, which a CSL
// limit had taken off the page, as "Needs your answer… On the page now: $25,000", and they held
// Recalculate until the agent marked them done. A kept report is made again as the page is now: the
// page in front read once for all its items before it shows; a question gone isn't listed or counted,
// and what a row says the page shows is the page's now, never what the fill read.
const plain = (v) => JSON.parse(JSON.stringify(v));
test('kept reports go with the shown ones: a closed tab\'s, a cleared page\'s, all for a new or cleared client (W43-39)', async () => {
  const memory = { intake: { kept: true },
    'reports:7': { scope: 'intake-a', entries: [{ key: '7|A', page: 'A' }, { key: '7|B', page: 'B' }] },
    'reports:8': { scope: 'intake-a', entries: [{ key: '8|A', page: 'A' }] } };
  const { context } = keptReportsHarness(memory);
  context.forgetKeptReports((e) => e.tabId === 8);
  await context.kept();
  assert.deepEqual(Object.keys(memory).sort(), ['intake', 'reports:7']);
  context.forgetKeptReports((e) => e.key === '7|A');
  await context.kept();
  assert.deepEqual(memory['reports:7'].entries.map((e) => e.key), ['7|B']);
  context.forgetKeptReports(() => true);
  await context.kept();
  assert.deepEqual(Object.keys(memory), ['intake'], 'the intake itself stays');
  assert.match(extractFunction('dropReports'), /forgetKeptReports\(drop\);/);
});

function assistHarness({ suggest, cfg = {}, record = { vehicles: [] }, extra = {} } = {}) {
  const logged = [], rendered = [], applied = [], holders = [];
  // The usage log's quote (usage-log.js currentSession): a test may replace it mid-review.
  const session = { current: { id: 'quote-1', intakeId: 'intake-1' } };
  // The report's holders above the list (aiHolder in ai-view.jsx): each placed by its node, saying
  // what it was told last (`said`).
  const aiHolder = () => {
    const node = { isConnected: false, remove() { this.isConnected = false; } };
    const made = { node, said: null, get isConnected() { return node.isConnected; }, say(said) { this.said = said; }, remove() { node.remove(); } };
    holders.push(made);
    return made;
  };
  const report = { append(child) { child.isConnected = true; this.children = [...(this.children ?? []), child]; }, querySelector: () => null };
  const state = { intake: { record }, active: { drivers: 0, vehicles: 0 }, tab: { id: 1, url: 'https://rater.test/Default.aspx?pageName=CoveragesRates' },
    aiRun: 0, aiCache: new Map(), aiSettingsRun: 0, aiAsking: new Map(), agentKeys: new Map(), filling: false };
  const context = {
    state, assistContextKey, pseudonymizeChoices, pageOf: (url) => new URL(url).searchParams.get('pageName'), aiHolder, $: () => report,
    aiSettings: async () => ({ on: true, apiKey: 'synthetic', ready: true, model: 'gpt-6-luna', provider: 'luna', auto: false, ...cfg }),
    PROVIDERS: { luna: { name: 'Luna', policy: 'synthetic-policy' } },
    collectItems: () => ({ items: [{ key: '1FF9', label: '2016 FREIGHTLINER CASCADIA 125' }], blocked: [] }),
    aiSettledOnPage: () => false, aiFingerprint: (v) => JSON.stringify(v), aiItemFingerprint: (x) => `${x.key}|${x.label}`,
    aiCacheSignature: (x) => JSON.stringify(x), runKit: async () => [{ frameId: 0, result: 'snapshot' }],
    suggest, assistPageWithDecisions,
    suggestWithDecisions: async () => { throw new Error('unexpected decisions suggest'); },
    verifyWithDecisions: async () => { throw new Error('unexpected decisions verify'); },
    AssistError: class extends Error {}, usage: { log: (...events) => logged.push(...events), currentSession: () => session.current },
    renderAi: (...args) => rendered.push(args), applyAi: async (...args) => { applied.push(args); return false; },
    syncAiBanner: () => {}, pendingAi: () => [], pageAnswers, redactor: () => (s) => s, redactionTerms: () => [],
    viewOf: () => 't1', TextEncoder, ...extra,
  };
  vm.runInNewContext(extractFunction('aiActionCurrent') + extractFunction('leaveCounts') + extractFunction('spentOf') + extractFunction('lunaTrace') + extractFunction('aiLeaveEvents') + extractFunction('aiContextEvents') + extractFunction('runAssist'), context);
  const ctx = { tabId: 1, page: 'CoveragesRates', carrier: { id: 'progressive' } };
  return { state, context, ctx, report, logged, rendered, applied, session, holder: () => holders.find((made) => made.node === report.children.at(-1)) };
}

// 2026-10-09 to 10-26: 12 of 58 page reviews ended "The page or intake changed", most on GEICO's
// quote page: a fill of the same page redrew the report and asked Luna again while it answered,
// so its answer was thrown away and the same questions were asked (and paid for) twice.
const lunaAnswer = { suggestions: [{ key: '1FF9', label: '2016 FREIGHTLINER CASCADIA 125', choice: 'Yes', autoOk: false }], tokensIn: 10, tokensOut: 2, modelCalls: 1 };
function lunaCalls(answers = [lunaAnswer]) {
  const calls = [];
  const suggest = (items, context, cfg, opts) => new Promise((resolve, reject) => calls.push({ items, opts, resolve: () => resolve(answers[calls.length - 1] ?? lunaAnswer), reject }));
  return { calls, suggest };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
// What a fill's renderReport does to the report on screen: the holder is no longer in it.
const redraw = (t) => { for (const child of t.report.children ?? []) child.isConnected = false; t.report.children = []; };

test('a Luna answer is still discarded when the driver/vehicle, page or assistant settings changed while it answered', async () => {
  const record = { vehicles: [{ year: 2016 }, { year: 2019 }] };
  for (const [scenario, change, error] of [
    ['vehicle', (t) => { t.state.active = { ...t.state.active, vehicles: 1 }; }, 'Answer discarded: the intake, driver/vehicle or your defaults changed.'],
    // Audit 2026-11-07, AI-05: the agent's own defaults rewrite the rules Luna was given.
    ['defaults', () => { setAgentDefaultsOn(true); setActiveDefaults({ values: { umCsl: { value: 300_000 }, medPay: { value: 2_000 } } }); },
      'Answer discarded: the intake, driver/vehicle or your defaults changed.'],
    ['intake', (t) => { t.state.intake = { record: { ...record } }; }, 'Answer discarded: the tab or page changed.'],
    ['page', (t) => { t.state.tab = { ...t.state.tab, url: 'https://rater.test/Default.aspx?pageName=ChangePaymentPlan' }; }, 'Answer discarded: the tab or page changed.'],
    ['settings', (t) => { t.state.aiSettingsRun = ++t.state.aiRun; t.state.aiAsking.clear(); }, 'Answer discarded: the assistant settings changed.'],
  ]) {
    const luna = lunaCalls();
    const t = assistHarness({ suggest: luna.suggest, record });
    const first = t.context.runAssist([{}], t.ctx);
    await settle();
    change(t);
    redraw(t);
    assert.equal(luna.calls[0].opts.isStale(), true, `${scenario}: Luna stops between its calls`);
    luna.calls[0].resolve();
    await first;
    assert.equal(t.logged[0].error, error, scenario);
    assert.equal(t.state.aiCache.size, 0, `${scenario}: nothing cached`);
    assert.equal(t.state.aiAsking.size, 0, `${scenario}: nothing left waiting`);
    assert.equal(t.rendered.length, 0, `${scenario}: nothing shown`);
    setActiveDefaults(null);
    setAgentDefaultsOn(RELEASED_TO_AGENTS);
  }
});

test('a panel edit of the claims box or the Additional Notes box asks Luna again; other edits do not', async () => {
  const { get, set } = await import('../src/shared/record-paths.js');
  const { rederive } = await import('../src/normalize.js');
  const calls = [];
  const sandbox = {
    noNumberEdit: () => false,
    state: { intake: { record: { claims: { text: 'No' }, notes: { text: null }, applicant: {} }, warnings: [] } },
    get, set, rederive, document: { getElementById: () => null }, intakeEdited: () => {}, noteStaleFills: () => {}, usage: { log: () => {} }, save: async () => {}, profileLater() {},
    renderSections() {}, renderWarnings() {},
    claimsTextEdited: () => calls.push('claimsTextEdited'), reviewClaimsBox: () => calls.push('reviewClaimsBox'), reviewDriverGender: () => {},
  };
  vm.createContext(sandbox);
  vm.runInContext(['agentEdit', 'changedFromRead', 'followChecks'].map(extractFunction).join('\n'), sandbox);
  await sandbox.agentEdit('notes.text', 'Needs hired auto', 'textarea');
  assert.deepEqual(calls.splice(0), ['claimsTextEdited', 'reviewClaimsBox']);
  await sandbox.agentEdit('claims.text', 'Yes', 'textarea');
  assert.deepEqual(calls.splice(0), ['claimsTextEdited', 'reviewClaimsBox']);
  await sandbox.agentEdit('applicant.name', 'X', 'text');
  assert.deepEqual(calls, []);
});

// Audit 2026-11-07, DATA-04: a correction in the panel left what was derived from the corrected box
// as the intake had it. The edit recomputes it from the corrected record (the claims answer, the
// ownership its notes give), the checks follow in place, and the check list is said again.
test('a panel edit of the claims box recomputes what derives from it and says the checks again', async () => {
  const { get, set } = await import('../src/shared/record-paths.js');
  const { rederive } = await import('../src/normalize.js');
  const calls = [];
  const intake = {
    record: { claims: { text: 'Clean MVR', hasClaims: false, notes: null }, notes: { text: null }, applicant: { yearEstablished: 2021, yearsInBusiness: 5 },
      operations: { vehicleOwnership: null }, vehicles: [{ type: 'Box Truck' }], coverage: {} },
    warnings: [{ code: 'ownership.missing', path: 'operations.vehicleOwnership', level: 'check', msg: 'Not selected.' }], done: [], agentEdited: [], readFrom: {},
  };
  const sandbox = {
    state: { intake }, get, set, rederive, noNumberEdit: () => false, document: { getElementById: () => null }, intakeEdited: () => {}, noteStaleFills: () => {}, save: async () => {}, profileLater() {},
    usage: { log: (e) => calls.push(['log', e.path, e.warnings]) },
    renderSections: (o) => calls.push(['renderSections', o.keep]), renderWarnings: () => calls.push(['renderWarnings', intake.warnings[0].level]),
    claimsTextEdited() {}, reviewClaimsBox() {}, reviewDriverGender() {},
  };
  vm.createContext(sandbox);
  vm.runInContext(['agentEdit', 'changedFromRead', 'followChecks'].map(extractFunction).join('\n'), sandbox);
  await sandbox.agentEdit('claims.text', 'Yes - 1 accident 2024\nFinanced', 'textarea');
  assert.deepEqual([intake.record.claims.hasClaims, intake.record.claims.notes, intake.record.operations.vehicleOwnership], [true, 'Financed', 'Financed']);
  assert.deepEqual(intake.readFrom, { 'operations.vehicleOwnership': ['claims_details'] });
  assert.equal(intake.warnings.length, 1, 'kept by position');
  assert.deepEqual(calls.map(([what]) => what), ['renderSections', 'renderWarnings', 'log']);
  assert.ok(['claims.hasClaims', 'claims.notes', 'operations.vehicleOwnership'].every((p) => calls[0][1].includes(p)), 'the recomputed rows stay shown');
  assert.equal(calls[1][1], 'info', 'the check list is said again with the ownership check retired');
  // An edit that changes no check says nothing again.
  calls.length = 0;
  await sandbox.agentEdit('applicant.name', 'X', 'text');
  assert.deepEqual(calls.map(([what]) => what), ['log']);
});

// The layout recorder with stubs around it: `controls()` is what the page shows when captured.
function layoutHarness(controls, { session = 'quote-1' } = {}) {
  const logged = [];
  const record = { garaging: { state: 'FL' }, operations: { businessClass: 'Expediter' }, vehicles: [{ type: 'Cargo Van' }], trailers: [], drivers: [{}], coverage: {} };
  const context = {
    state: { tab: { id: 1, url: 'Vehicles', carrier: { id: 'progressive', layoutUrl: /./ } }, intake: { record }, active: {}, filling: false, intakeRevision: 0, layoutGeneration: 0, layoutHold: false, layoutReadyTabs: new Set(), layoutNewTabs: new Set(), layoutLatest: null, viewTabs: new Map(),
      lastLayouts: new Map(), layoutChain: Promise.resolve(), layoutTimer: null, layoutPending: null, layoutErrors: 0, layoutErrorsLogged: new Set(), stopScreens: new Map() },
    stopScreen, fillEvents, isStandard, resolutionOf, renderSite: () => { context.rendered = (context.rendered ?? 0) + 1; },
    // These carriers declare no quote-state control (the state warning has its own test).
    quoteStatePick: () => undefined, showStateNote: () => {},
    sha256Hex, planFor: () => [], redactionTerms: () => [], editScope: (page) => page, pageOf: (url) => url, onQuotePage: () => true,
    busy: false, runs: [],
    runKit: async (tabId, carrier, func) => {
      const source = String(func);
      context.runs.push(source.includes('busy') ? 'busy' : 'capture');
      if (source.includes('busy')) {
        if (context.busyError) throw context.busyError;
        return [{ result: context.busy }];
      }
      // The page as the page itself names it (pagekit's capture), normally the tab's.
      return [{ result: { controls: controls(), buttons: context.buttons ?? ['Continue'], isTopFrame: true, page: context.domPage ?? context.state.tab.url, step: context.domStep ?? '', messages: context.messages ?? [] } }];
    },
    sessionId: session,
    usage: { currentSession: () => (context.sessionId ? { id: context.sessionId } : null), log: (e) => logged.push(e) },
    store: { saved: {}, set(k, v) { this.saved[k] = v; return Promise.resolve(); } },
    LAYOUT_DELAY_MS: 0, setTimeout: (fn) => { context.pending = fn; return 1; }, clearTimeout: () => { context.pending = null; }, knownStep,
    // The premium hook (src/premium.js), noted here: its own tests are test/premium.test.mjs.
    premiumsSeen: new Map(), premiumCalls: [], notePremium: (o) => context.premiumCalls.push(o), premiumHere: () => true,
  };
  vm.runInNewContext(['viewOf', 'saveViews', 'resetViews', 'stepScope', 'recordLayout', 'layoutJob', 'jobCurrent', 'intakeEdited', 'sameLayoutScope', 'superseded', 'holdLayouts', 'captureLayout', 'noteStopScreen', 'waitForFill', 'layoutFailed', 'layoutErrorKind', 'scheduleLayout', 'cancelLayouts', 'layoutWhenQuiet']
    .map(extractFunction).join('\n'), context);
  return { context, logged };
}

test('a capture whose quote, page or vehicle changes while its layout is being compared is dropped', async () => {
  const controls = [{ q: '2A1', kind: 'radio', label: 'Hauls hazmat?', options: ['Yes', 'No'], selected: 'Yes' }];
  const { context, logged } = layoutHarness(() => controls);
  context.sha256Hex = async (text) => { context.state.active = { vehicles: 1 }; return sha256Hex(text); };
  await context.recordLayout('Vehicles', 'changed');
  context.state.active = {};
  context.sha256Hex = async (text) => { context.sessionId = 'quote-2'; return sha256Hex(text); };
  await context.recordLayout('Vehicles', 'changed');
  assert.deepEqual(logged, []);
});

test('picking another vehicle replaces a capture waiting for the previous one', async () => {
  const controls = [{ q: '2A1', kind: 'radio', label: 'Hauls hazmat?', options: ['Yes', 'No'], selected: 'Yes' }];
  const { context, logged } = layoutHarness(() => controls);
  context.scheduleLayout('Vehicles', 'arrived');
  context.state.active = { vehicles: 1 };
  context.scheduleLayout('Vehicles', 'picked');
  await context.pending();
  await context.state.layoutChain;
  assert.deepEqual(logged.map((e) => e.reason), ['picked']);
  assert.match(SIDEPANEL, /state\.active\[list\] = i;[\s\S]{0,300}scheduleLayout\(pageOf\(state\.tab\?\.url\), 'picked'\)/, 'the vehicle/driver picker asks for the layout');
});

test('after an intake is loaded, a tab gives layouts only once it shows a new page or is filled', async () => {
  const controls = [{ q: '2A1', kind: 'radio', label: 'Hauls hazmat?', options: ['Yes', 'No'], selected: 'Yes' }];
  const { context, logged } = layoutHarness(() => controls);
  Object.assign(context, { samePage: (p) => p, $: () => ({ checked: false }), redactor: () => (s) => s, scheduleAutoFill: () => {},
    fieldChangeEvent: () => ({ type: 'field_change' }), knownStep });
  Object.assign(context.state, { visitedPages: new Set(), autoPages: new Set(), filled: new Map(), labels: new Map() });
  vm.runInContext(extractFunction('onRecorderMessage'), context);
  const sender = { tab: { id: 1 } };
  // The previous client's quote is still in the tab when the next PDF is loaded.
  context.holdLayouts();
  context.onRecorderMessage({ ra: 'usage', event: 'new_fields', page: 'Vehicles', keys: ['x'] }, sender);
  context.scheduleLayout('Vehicles', 'arrived');
  assert.equal(context.pending, undefined, 'nothing asked from the old quote');
  // A reload of the same page isn't a new page either.
  context.onRecorderMessage({ ra: 'usage', event: 'page_view', page: 'Vehicles', from: 'Vehicles', fields: 3 }, sender);
  assert.equal(context.pending, undefined);
  // The agent opens another page of the quote (or fills it with this intake): layouts again.
  context.state.tab.url = 'Drivers';
  context.onRecorderMessage({ ra: 'usage', event: 'page_view', page: 'Drivers', from: 'Vehicles', fields: 3 }, sender);
  await context.pending();
  await context.state.layoutChain;
  assert.deepEqual(logged.filter((e) => e.type === 'page_layout').map((e) => [e.page, e.reason]), [['Drivers', 'arrived']]);
  // Fills ready their tab once they went through (tested with autoFill below; fillPage the same).
  // (After the stale check: a fill whose intake changed meanwhile proves nothing for the new one;
  // nor does one whose page had moved on, which filled nothing.)
  assert.equal((extractFunction('fillPage').match(/__raterKit\?\.fill\(p, o\), \[plan, options\]\);\s+\/\/[^\n]*\n\s+if \(staleFill\(ctx\)\) \{ noteStaleFill\(ctx\); return; \}\s+if \(results\.some\(\(r\) => r\.result\?\.pageMoved\) \|\| results\.some\(\(r\) => r\.frameId === 0 && r\.result == null\)\) \{ notePageMoved\(ctx, results\); return; \}\s+\/\/[^\n]*\n\s+state\.layoutReadyTabs\.add\(tabId\);/g) ?? []).length, 1);
});

test('after an intake is loaded, only a tab opened since may give its first page without a new page or fill', async () => {
  const controls = [{ q: '2A1', kind: 'radio', label: 'Hauls hazmat?', options: ['Yes', 'No'], selected: 'Yes' }];
  const { context, logged } = layoutHarness(() => controls);
  Object.assign(context, { samePage: (p) => p, $: () => ({ checked: false }) });
  Object.assign(context.state, { visitedPages: new Set(), autoPages: new Set() });
  vm.runInContext(extractFunction('onRecorderMessage'), context);
  context.holdLayouts();
  // A tab that was already open gets a recorder for the first time: it may show the old quote.
  context.onRecorderMessage({ ra: 'usage', event: 'page_view', page: 'Vehicles', from: null, fields: 3 }, { tab: { id: 1 } });
  assert.equal(context.pending, undefined);
  // The quote Progressive opens in a new tab.
  context.state.layoutNewTabs.add(2);
  context.state.tab = { ...context.state.tab, id: 2 };
  context.onRecorderMessage({ ra: 'usage', event: 'page_view', page: 'Vehicles', from: null, fields: 3 }, { tab: { id: 2 } });
  await context.pending();
  await context.state.layoutChain;
  assert.deepEqual(logged.filter((e) => e.type === 'page_layout').map((e) => e.reason), ['arrived']);
  assert.match(SIDEPANEL, /chrome\.tabs\.onCreated\.addListener\(\(tab\) => \{ if \(state\.layoutHold\) state\.layoutNewTabs\.add\(tab\.id\); inheritQuoteState\(tab\); noteNewTab\(tab\); \}\)/);
});

test('Luna\'s picks ask for a layout only while their tab is still the one followed', () => {
  assert.match(extractFunction('applyAi'), /if \(dispatched && state\.tab\?\.id === ctx\.tabId\) scheduleLayout\(ctx\.page, 'changed'\);/);
});

test('an intake restored when the panel opens holds layouts like a newly loaded one', () => {
  assert.match(extractFunction('init'), /wire\(\);[\s\S]{0,500}holdLayouts\(\);[\s\S]{0,80}state\.intake = \(await store\.get\('intake'\)\)/);
});

test('an intake opens on its checks while one is open, else on the page, loaded or restored', () => {
  const firstView = vm.runInNewContext(`${extractFunction('checkShown')}\n${extractFunction('firstView')}; firstView`, { state: { tab: null }, quotedCarrierPolicy });
  const warnings = [{ level: 'info' }, { level: 'check' }];
  assert.equal(firstView({ warnings, done: [] }), 'check');
  assert.equal(firstView({ warnings, done: [1] }), 'page', 'every check looked at');
  assert.equal(firstView({ warnings: [{ level: 'info' }], done: [] }), 'page', 'cleanup notes alone');
  assert.match(extractFunction('loadFile'), /state\.view = firstView\(state\.intake\);/);
  // The panel reopened on a saved intake: its checks again only while one is open.
  assert.match(extractFunction('init'), /state\.intake = \(await store\.get\('intake'\)\) \?\? null;\s+if \(state\.intake\) state\.view = firstView\(state\.intake\);/);
});

// TNI, 2026-10-21: the first driver's name showed on Progressive's business page, as if the page
// were about them, and AmWINS (every driver and vehicle on one page) showed only the first. The
// pickers show only where a page or step is about one unit, or adds the next one.
test('the unit pickers show only on pages and steps about one driver, vehicle or trailer', () => {
  const context = { state: { tab: null }, pageOf: (u) => u, tabStep: () => undefined };
  vm.runInNewContext(extractFunction('unitListsHere'), context);
  const here = (carrier, page, step) => [...context.unitListsHere(carrier, page, step)].sort();
  const [, , vehicles, drivers] = geico.layoutSteps;
  assert.deepEqual(here(progressive, 'BusinessOwnerInfo'), []);
  assert.deepEqual(here(progressive, 'AddDriver'), ['drivers']);
  assert.deepEqual(here(progressive, 'DriverSummary'), ['drivers'], 'the list where the next driver is added');
  assert.deepEqual(here(progressive, 'AddVehicle'), ['vehicles']);
  assert.deepEqual(here(progressive, 'VehicleSummary'), ['trailers', 'vehicles']);
  assert.deepEqual(here(progressive, 'AddTrailer'), ['trailers']);
  for (const step of amwins.layoutSteps) assert.deepEqual(here(amwins, '/application', step), [], `AmWINS ${step}: every unit on one page`);
  assert.deepEqual(here(geico, '/quote', drivers), ['drivers']);
  assert.deepEqual(here(geico, '/quote', vehicles), ['trailers', 'vehicles']);
  assert.deepEqual(here(geico, '/quote', geico.layoutSteps[1]), []);
  assert.deepEqual(here(null, 'AddDriver'), [], 'not a rater');
  assert.match(extractFunction('renderPickers'), /here\.includes\(list\) && \(record\[list\] \?\? \[\]\)\.length > 1/);
  assert.match(extractFunction('renderSteps'), /renderPickers\(\);/, 'they follow the page in front');
});

// TNI, 2026-10-21: an earlier page's answers (the business page, once on Vehicles) could only be
// checked on the rater. The answers' page menu lists the tab's other filled pages by name, in the
// order filled, and shows one read-only.
test('the page menu lists the other pages filled on this tab, by name, and shows one read-only', () => {
  const entry = (key, extra = {}) => ({ key, tabId: Number(key.split('|')[0]), fields: 3, nodes: [], ...extra });
  const reports = new Map(['1|BusinessOwnerInfo||', '1|AddDriver|d1|', '1|AddVehicle|v0|', '2|BusinessOwnerInfo||', '7|/application||Insured Info']
    .map((key) => [key, entry(key)]));
  reports.set('1|PortalHome||', entry('1|PortalHome||', { fields: 0 }));
  const context = { state: { tab: { id: 1 }, reports, pastKey: null }, currentReportKey: () => '1|AddVehicle|v0|', renderSteps() {}, announce() {} };
  vm.runInNewContext(['earlierReports', 'reportTitle', 'showPast'].map(extractFunction).join('\n'), context);
  assert.deepEqual([...context.earlierReports()].map((e) => context.reportTitle(e)), ['Business Owner Info', 'Add Driver · Driver 2'],
    'in the order filled; never the page in front, another tab\'s, or a page with no answers');
  assert.equal(context.reportTitle(reports.get('7|/application||Insured Info')), 'Insured Info', 'a one-address application: its step');
  context.showPast('2|BusinessOwnerInfo||');
  assert.equal(context.state.pastKey, null, 'another tab\'s page is not shown here');
  context.showPast('1|AddDriver|d1|');
  assert.equal(context.state.pastKey, '1|AddDriver|d1|');
  context.showPast(null);
  assert.equal(context.state.pastKey, null);
  assert.match(extractFunction('renderSteps'), /const earlier = onRater && !filling \? earlierReports\(\) : \[\];/, 'never while a fill runs');
  assert.match(extractFunction('setView'), /state\.pastKey = null;/, 'a step button goes back to the page in front');
  // Read-only: what changes an answer works only on the page in front, so it isn't offered there.
  const css = panelStyles();
  const start = css.indexOf('.past .change');
  const rule = css.slice(start, css.indexOf('}', start) + 1);
  for (const cls of ['change', 'mark-done', 'show-on-page', 'opts', 'opt-select', 'change-slot', 'ai-slot', 'ai-holder', 'ai-orphan']) assert.ok(rule.includes(`.past .${cls}`), cls);
  assert.match(rule, /\{ display: none; \}$/);
});

// React PR 6 (2026-11-01): what the page's list says around its answers (state.feed, drawn by
// feed-view.jsx; its drawing: test/panel/feed-view.test.jsx), as renderSteps wrote it on the page:
// the title, the page menu and the earlier page shown in place of this one, the filters and their
// counts, what an empty list says, the key, Clear the marks and a kept report's age. React PR 7: the
// cards above it it says (state.cards, cards-view.jsx): the rater to open, and the last fill's error.
test('the page\'s list says what it shows: this page\'s report, an earlier one read-only, or the fill going in', () => {
  const list = [{ type: 'answer', kind: 'intake' }, { type: 'answer', kind: 'standard' }, { type: 'need' }, { type: 'need', settled: 'marked' }];
  const report = { key: '1|Quote||', tabId: 1, fields: 4, filled: 3, list, at: Date.UTC(2026, 10, 1, 15, 5) };
  const earlier = { key: '1|AddDriver|d1|', tabId: 1, fields: 2, at: Date.UTC(2026, 10, 1, 14, 50), nodes: ['row'] };
  const past = [];
  const state = { intake: { warnings: [], done: [] }, tab: { id: 1, url: 'Quote', carrier: { id: 'progressive' } }, view: 'page', filter: 'needs',
    filling: false, fillingFor: null, keyOpen: false, pastKey: null, pastNodes: null };
  const el = () => ({ dataset: {}, replaceChildren() {} });
  const ui = { past: { replaceChildren: (...nodes) => past.splice(0, past.length, ...nodes) } };
  let reports = [];
  const context = { state, inExtension: true, popped: false, Date, $: (id) => (ui[id] ??= el()), renderDock() {}, renderPickers() {}, checkShown: () => true,
    pageOf: (u) => u, stopNoteFor: () => null, showReport: () => report, earlierReports: () => reports, quoteFinished: () => false, pendingAi: () => [],
    listCounts: (l = []) => ({ all: l.length, needs: l.filter((r) => r.type === 'need' && !r.settled).length, worth: l.filter((r) => r.kind === 'standard' || r.settled).length, done: l.filter((r) => r.type !== 'need' || r.settled).length }) };
  vm.runInNewContext(['renderSteps', 'pageTabSaid', 'reportTitle'].map(extractFunction).join('\n'), context);
  const at = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  context.renderSteps();
  assert.deepEqual({ ...state.feed, pages: [...state.feed.pages], counts: { ...state.feed.counts } }, {
    shown: true, title: 'Quote', filledCount: 3, pages: [], pastKey: null, pastWhen: '', report: true, filter: 'needs',
    counts: { all: 4, needs: 1, worth: 2, done: 3 }, empty: null, keyOpen: false, unmark: true, age: null });
  // The Needs and Worth a look filters with nothing left: the list says so. The key opened.
  Object.assign(state, { filter: 'needs', keyOpen: true });
  report.list = [{ type: 'answer', kind: 'intake' }];
  context.renderSteps();
  assert.deepEqual([state.feed.filter, state.feed.empty, state.feed.keyOpen], ['needs', 'Nothing needs you on this page.', true]);
  state.filter = 'worth';
  context.renderSteps();
  assert.deepEqual([state.feed.filter, state.feed.empty], ['worth', 'Nothing flagged as worth a look on this page.']);
  // Kept while another page was in front: its age. Another page filled earlier: the menu, titled.
  Object.assign(state, { filter: 'all', keyOpen: false });
  report.restored = true;
  reports = [earlier];
  context.renderSteps();
  assert.deepEqual([state.feed.title, JSON.parse(JSON.stringify(state.feed.pages)), state.feed.age],
    ['Quote', [{ key: '1|AddDriver|d1|', title: 'Add Driver · Driver 2' }], `From the fill at ${at(report.at)}. Fill again if the page changed.`]);
  // That page picked: shown read-only in place of this one, with no filters, Clear page marks or age.
  state.pastKey = earlier.key;
  context.renderSteps();
  assert.deepEqual([state.feed.title, state.feed.pastKey, state.feed.pastWhen, state.feed.report, state.feed.counts, state.feed.unmark, state.feed.age, state.feed.empty, state.feed.keyOpen],
    ['Answers', '1|AddDriver|d1|', `Add Driver · Driver 2 · filled ${at(earlier.at)} · view only`, false, null, false, null, null, false]);
  assert.deepEqual(past, ['row'], 'its rows moved into #past');
  // A fill going in on the tab: its answers in place of all that, no menu, no key.
  Object.assign(state, { filling: true, fillingFor: { tabId: 1, filled: 2, rows: [{}] } });
  context.renderSteps();
  assert.deepEqual([state.feed.shown, state.feed.title, state.feed.pages.length, state.feed.pastKey, state.feed.empty, state.feed.keyOpen], [true, 'Filling now', 0, null, null, null]);
  assert.deepEqual(past, [], 'the earlier page put away');
  // Not filled yet, nothing earlier: hidden; off a rater: hidden.
  Object.assign(state, { filling: false, fillingFor: null });
  reports = [];
  context.showReport = () => null;
  context.renderSteps();
  assert.deepEqual([state.feed.shown, state.feed.empty, state.feed.report, state.feed.unmark], [false, 'This page isn’t filled yet.', false, false]);
  // A fill that didn't finish, or found no questions: its card above the answers (cards-view.jsx).
  context.showReport = () => ({ ...report, error: 'The page stopped answering.' });
  context.renderSteps();
  assert.deepEqual([state.cards.waiting, state.cards.fill.title, state.cards.fill.text, state.cards.fill.role, state.cards.fill.tone],
    [null, 'Filling didn’t finish', 'The page stopped answering.', 'alert', '']);
  context.showReport = () => ({ fields: 0, notice: 'No questions found on this page.' });
  context.renderSteps();
  assert.deepEqual([state.cards.fill.title, state.cards.fill.tone, state.cards.fill.role], ['No questions found on this page.', 'quiet', 'status']);
  context.showReport = () => null;
  context.renderSteps();
  assert.equal(state.cards.fill, null);
  state.tab.carrier = null;
  context.renderSteps();
  assert.equal(state.feed.shown, false);
  // Off a rater: which to open, or why the page can't be read.
  assert.equal(state.cards.waiting, 'Open the client’s quote on one of these raters.');
  // A tab with no address is unreadable only while a rater site's access is withheld (tab.js
  // refreshTab); otherwise it is the agent's email or agency system, not a rater.
  state.tab.url = '';
  context.renderSteps();
  assert.equal(state.cards.waiting, 'Open the client’s quote on one of these raters.');
  state.tab.unreadable = true;
  context.renderSteps();
  assert.equal(state.cards.waiting, 'The extension can’t read this page. Allow it on this site (toolbar icon or site access), then reload.');
  // Wired: the filters, the page menu and the way back, the key and Clear the marks (feed-view.jsx asks).
  assert.match(SIDEPANEL, /mountFeed\(\$\('feed-root'\), \{\s+setFilter: \(filter\) => setFilter\(filter\),\s+showPast: \(key\) => showPast\(key\),\s+toggleKey: \(\) => \{ state\.keyOpen = !state\.keyOpen; renderSteps\(\); \},\s+clearMarks: \(\) => clearMarks\(\),\s+\}\);/);
});

// All client details opens in a drawer from the right (TNI, 2026-10-21: the collapsed list was hard
// to read): focus goes into it, Escape or Close closes it, and focus goes back where it was.
test('client details open in a drawer that takes focus and gives it back', () => {
  const nodes = {};
  const context = { state: { intake: {}, detailsOpen: false, detailsReturn: null }, document: { activeElement: null },
    render() {}, showScreen() {} };
  const el = (id) => (nodes[id] ??= { id, isConnected: true, focus() { context.document.activeElement = this; }, contains: (n) => n === nodes['details-close'] });
  context.$ = el;
  vm.runInNewContext(['openDetails', 'closeDetails'].map(extractFunction).join('\n'), context);
  const opener = el('details-row');
  opener.focus();
  context.openDetails();
  assert.equal(context.state.detailsOpen, true);
  assert.equal(context.document.activeElement, el('details-close'));
  context.closeDetails();
  assert.equal(context.state.detailsOpen, false);
  assert.equal(context.document.activeElement, opener, 'focus back on the row that opened it');
  assert.match(extractFunction('jumpTo'), /flushSync\(openDetails\);/, 'Show in client details opens it at the field');
  // Escape closes it and Tab stays inside it (overlayKey: test/panel/overlay-keys.test.jsx).
  assert.match(extractFunction('wire'), /\{ el: \$\('details-view'\), open: !!state\.detailsOpen, close: closeDetails, modal: true \}/);
});

// The panel in a window of its own (TNI, 2026-10-22: keep it on another monitor while the quote
// tab has the screen): it follows the browser window the agent last used, and Dock puts it back.
test('the panel follows the active tab of its own browser window, or popped out, of the window the agent last used', async () => {
  const queries = [];
  let focused = { id: 7 };
  const chrome = {
    tabs: { query: async (q) => { queries.push({ ...q }); return [{ id: 10 + (q.windowId ?? 1), windowId: q.windowId ?? 1 }]; } },
    windows: { getLastFocused: async (o) => { assert.deepEqual([...o.windowTypes], ['normal'], 'never the panel\'s own window'); return focused; } },
  };
  const context = { chrome, popped: false };
  vm.runInNewContext(extractFunction('tabInView'), context);
  assert.equal((await context.tabInView()).id, 11);
  assert.deepEqual(queries.pop(), { active: true, currentWindow: true });
  context.popped = true;
  assert.equal((await context.tabInView()).id, 17);
  assert.deepEqual(queries.pop(), { active: true, windowId: 7 });
  focused = null;
  assert.equal(await context.tabInView(), undefined, 'no browser window open: no tab');
  assert.match(extractFunction('refreshTab'), /const tab = await tabInView\(\);/);
  assert.match(extractFunction('refreshTab'), /background: true, windowId: quote\.windowId/, 'a quote filled in the background: its own window');
});

test('Pop out opens the panel in a window of its own where the agent last left it, never while a fill runs', async () => {
  const created = [];
  const said = [];
  let saved;
  let fail = 0;
  const chrome = {
    runtime: { getURL: (path) => `chrome-extension://x/${path}` },
    storage: { local: { get: async (key) => ({ [key]: saved }) } },
    windows: { create: async (o) => { created.push({ ...o }); if (fail-- > 0) throw new Error('off every screen'); return { id: 9 }; } },
  };
  const context = { chrome, inExtension: true, popped: false, state: { filling: false }, windowProblem: (m) => { if (m) said.push(m); } };
  vm.runInNewContext(extractFunction('popOut'), context);
  const popup = { url: 'chrome-extension://x/sidepanel/sidepanel.html?window=popup', type: 'popup', focused: true };
  await context.popOut();
  assert.deepEqual(created.pop(), { ...popup, width: 420, height: 860 }, 'the first time: Chrome places it');
  saved = { left: 1930, top: 40, width: 380, height: 700 };
  await context.popOut();
  assert.deepEqual(created.pop(), { ...popup, ...saved }, 'where the agent left it');
  saved = { left: 1930, top: 40, width: 100, height: 90 };
  await context.popOut();
  assert.deepEqual(created.pop(), { ...popup, left: 1930, top: 40, width: 420, height: 860 }, 'never too small to use');
  fail = 1;
  await context.popOut();
  assert.deepEqual(created.splice(0), [{ ...popup, left: 1930, top: 40, width: 420, height: 860 }, { ...popup, width: 420, height: 860 }], 'a place no screen shows: Chrome places it');
  fail = 2;
  await context.popOut();
  assert.equal(created.splice(0).length, 2);
  assert.deepEqual(said, ['The panel couldn’t open in its own window.']);
  for (const [key, value] of [['inExtension', false], ['popped', true]]) {
    context[key] = value;
    await context.popOut();
    context[key] = !value;
  }
  context.state.filling = true;
  await context.popOut();
  assert.equal(created.length, 0, 'not while a fill runs, already popped out, or outside the extension');
  assert.equal(said.at(-1), 'Wait for the answers going in to finish, then try again.', 'an answer going in: said, not a silent no');
  assert.match(extractFunction('wire'), /\$\('pop-out'\)\.addEventListener\('click', popOut\);/);
  assert.match(extractFunction('renderSteps'), /\$\('pop-out'\)\.hidden = !inExtension \|\| popped;\s+\$\('dock-back'\)\.hidden = !popped;\s+\$\('pop-out'\)\.disabled = \$\('dock-back'\)\.disabled = !!state\.filling;/);
  assert.match(extractFunction('init'), /if \(inExtension && popped\) keepPlace\(\);/, 'its place is kept for the next time');
});

test('Dock opens Chrome\'s side panel in the quote\'s window within the click, then the panel\'s window closes', async () => {
  const opened = [];
  const said = [];
  let closed = 0;
  let refuse = false;
  const chrome = { sidePanel: { open: (o) => { opened.push({ ...o }); return refuse ? Promise.reject(new Error('no gesture')) : Promise.resolve(); } } };
  const context = { chrome, popped: true, state: { filling: false, closing: false, tab: { id: 4, windowId: 2 }, browserWindow: 3 },
    closeSelf: () => { closed++; }, windowProblem: (m) => said.push(m), setTimeout: (fn) => fn() };
  vm.runInNewContext(extractFunction('dock'), context);
  context.dock();
  assert.deepEqual(opened.splice(0), [{ windowId: 2 }], 'opened before anything is awaited: the click\'s gesture');
  await new Promise(setImmediate);
  assert.equal(closed, 1);
  context.state.tab = null;
  context.dock();
  assert.deepEqual(opened.splice(0), [{ windowId: 3 }], 'no tab in view: the browser window last used');
  await new Promise(setImmediate);
  refuse = true;
  context.dock();
  await new Promise(setImmediate);
  assert.equal(closed, 2, 'the side panel did not open: the window stays');
  assert.match(said.pop(), /extension’s icon in the toolbar/);
  opened.length = 0;
  context.state.filling = true;
  context.dock();
  context.state.filling = false;
  context.popped = false;
  context.dock();
  context.popped = true;
  context.state.browserWindow = null;
  context.dock();
  assert.equal(opened.length, 0, 'not while a fill runs, as a side panel, or with no browser window');
  assert.deepEqual(said.slice(-2), ['Wait for the answers going in to finish, then try again.', 'Click into the quote’s Chrome window, then try again.'], 'said why');
  // The side panel took over meanwhile (giveWay closes this window): not closed twice.
  refuse = false;
  context.state.browserWindow = 3;
  context.state.closing = true;
  context.dock();
  await new Promise(setImmediate);
  assert.deepEqual([opened.length, closed], [1, 2]);
  assert.doesNotMatch(extractFunction('dock'), /await/);
  assert.match(extractFunction('wire'), /\$\('dock-back'\)\.addEventListener\('click', dock\);/);
});

// React PR (notes and cards, 2026-11-01): what windowProblem, showLoadError and renderHealth say is
// data the panel's notes draw (notes-view.jsx, test/panel/notes-view.test.jsx): a Pop out or Dock
// that didn't work in a yellow card said at once, the next try clearing it; a PDF that couldn't be
// read, by its name; a usage log that can't be saved, in a yellow card said at once.
test('a Pop out or Dock that didn\'t work, a PDF that couldn\'t be read and a usage log that can\'t be saved are said as notes', () => {
  const ui = { 'window-note': { hidden: true }, 'load-error': { hidden: true } };
  const state = { notes: { usage: null, window: null }, loadError: null };
  const context = { state, $: (id) => ui[id] };
  vm.runInNewContext(['windowProblem', 'showLoadError'].map(extractFunction).join('\n'), context);
  context.windowProblem('The panel couldn’t open in its own window.');
  assert.deepEqual([plain(state.notes.window), ui['window-note'].hidden], [{ tone: 'warn', title: 'The panel couldn’t open in its own window.', text: null, notes: [], compare: [], actions: [], role: 'alert' }, false]);
  context.windowProblem(null);
  assert.deepEqual([plain(state.notes), ui['window-note'].hidden], [{ usage: null, window: null }, true]);
  context.showLoadError('That is not a PDF.');
  assert.deepEqual([plain(state.loadError), ui['load-error'].hidden], [{ title: 'Couldn\'t read that file', text: 'That is not a PDF.' }, false]);
  context.showLoadError('No fillable fields.', 'scan.pdf');
  assert.deepEqual(plain(state.loadError), { title: 'Couldn\'t read scan.pdf', text: 'No fillable fields.' });
  // The usage log's notice: assigned anew (the view redraws on an assignment), the window's note kept.
  assert.match(extractFunction('renderHealth'), /state\.notes = \{ \.\.\.state\.notes, usage: saved\.state === 'error' \? issueSaid\(\{ tone: 'warn', role: 'alert', title: "Usage log can't be saved on this computer",\s+text: `Nothing is recorded now \(\$\{saved\.message\}\)\. \$\{locked \?/);
});

test('with the panel in its own window only the newest copy stays, and one filling stops before it closes', async () => {
  const sent = [];
  const steps = [];
  let rendered = 0;
  const context = {
    inExtension: true, popped: false, panelCopy: { id: 'b', at: 100 },
    state: { closing: false, fillingFor: null, tabSteps: new Map([[4, 'Vehicles']]), stopScreens: new Map([[4, { name: 'USDOT', page: '/q' }]]), quoteStates: new Map(), layoutReadyTabs: new Set([4]) },
    chrome: { runtime: { sendMessage: (m) => { sent.push({ ...m }); return Promise.resolve(); } } },
    usage: { currentSession: () => ({ intakeId: 'i1' }) }, renderSite: () => { rendered++; }, setTimeout: (fn) => fn(),
    stopFill: async () => { steps.push('stop'); context.state.fillingFor.stopping = true; },
    closeSelf: () => steps.push('close'),
  };
  vm.runInNewContext(['announceCopy', 'onPanelMessage', 'giveWay', 'handOver', 'takeOver'].map(extractFunction).join('\n'), context);
  context.announceCopy();
  assert.deepEqual(sent.splice(0), [{ ra: 'panel', event: 'opened', id: 'b', at: 100, popped: false }]);
  context.onPanelMessage({ ra: 'panel', event: 'opened', id: 'c', at: 200, popped: false });
  assert.deepEqual([sent.length, steps.length], [0, 0], 'side panels of two browser windows each stay, as before');
  context.onPanelMessage({ ra: 'panel', event: 'opened', id: 'b', at: 100, popped: true });
  context.onPanelMessage({ ra: 'usage', event: 'opened', id: 'c', at: 200, popped: true });
  assert.deepEqual([sent.length, steps.length], [0, 0], 'its own message, and others, are not about copies');
  context.onPanelMessage({ ra: 'panel', event: 'opened', id: 'a', at: 50, popped: true });
  assert.deepEqual([sent.length, steps.length], [1, 0], 'an older copy hears from this one again, and this one stays');
  sent.length = 0;
  context.state.fillingFor = { stopping: false };
  context.onPanelMessage({ ra: 'panel', event: 'opened', id: 'c', at: 200, popped: true });
  context.onPanelMessage({ ra: 'panel', event: 'opened', id: 'd', at: 300, popped: true });
  await new Promise(setImmediate);
  assert.deepEqual(steps.splice(0), ['stop', 'close'], 'a newer copy in its own window: the fill stops, then this copy closes, once');
  // Before it closes, it hands over what only its memory holds about the tabs.
  const handoff = JSON.parse(JSON.stringify(sent.find((m) => m.event === 'handoff')));
  assert.deepEqual(handoff, { ra: 'panel', event: 'handoff', id: 'b', to: 'c', intakeId: 'i1', tabSteps: [[4, 'Vehicles']],
    stopScreens: [[4, { name: 'USDOT', page: '/q' }]], quoteStates: [], layoutReadyTabs: [4] });
  // The copy taking over keeps what it learned itself, and takes the rest for its own intake only.
  Object.assign(context.state, { tabSteps: new Map([[4, 'Drivers']]), stopScreens: new Map(), layoutReadyTabs: new Set(), tab: { id: 4 } });
  context.onPanelMessage({ ...handoff, id: 'c', to: 'x' });
  context.onPanelMessage({ ...handoff, id: 'c', to: 'b', intakeId: 'another' });
  assert.deepEqual([context.state.stopScreens.size, rendered], [0, 0], 'not for this copy, or another intake\'s');
  context.onPanelMessage({ ...handoff, id: 'c', to: 'b' });
  assert.deepEqual([[...context.state.tabSteps], [...context.state.stopScreens.keys()], [...context.state.layoutReadyTabs], rendered],
    [[[4, 'Drivers']], [4], [4], 1]);
  Object.assign(context, { popped: true });
  Object.assign(context.state, { closing: false, fillingFor: null });
  context.onPanelMessage({ ra: 'panel', event: 'opened', id: 'a', at: 100, popped: false });
  context.onPanelMessage({ ra: 'panel', event: 'opened', id: 'c', at: 100, popped: false });
  await new Promise(setImmediate);
  assert.deepEqual(steps, ['close'], 'popped out: a side panel opened since (the toolbar icon, Dock) takes over; the same moment, by id');
  // An answer still going in (a pick from a row) finishes first, then the copy closes.
  steps.length = 0;
  Object.assign(context.state, { closing: false, filling: true });
  let waits = 0;
  context.setTimeout = (fn) => { if (++waits === 3) context.state.filling = false; fn(); };
  context.onPanelMessage({ ra: 'panel', event: 'opened', id: 'e', at: 400, popped: false });
  await new Promise(setImmediate);
  assert.deepEqual([waits, steps], [3, ['close']]);
  for (const name of ['fillPage', 'autoFill', 'agentAnswer', 'applyAi']) assert.match(extractFunction(name), /state\.closing/, `${name}: nothing new starts while it closes`);
  assert.match(extractFunction('wire'), /chrome\.runtime\.onMessage\.addListener\(onPanelMessage\);/);
  assert.match(extractFunction('init'), /wire\(\);[\s\S]*usage\.restoreSession\([\s\S]{0,400}announceCopy\(\);/, 'it says so once it listens and its intake is known');
});

// 2026-10-05: Progressive showed DeclinationNotice after Business Owner Info (the client already
// has a commercial auto policy with Progressive). The quote stops there: nothing filled, nothing
// clicked, Luna not asked, and the agent is told why.
function stopHarness(page = 'DeclinationNotice') {
  const box = () => ({ hidden: false, className: '', children: [], replaceChildren(...next) { this.children = next; } });
  const ui = { report: box(), 'auto-followups': { checked: true }, 'auto-pages': { checked: true }, 'auto-advance': { checked: true } };
  const carrier = { id: 'progressive', name: 'Progressive', stopPages: { DeclinationNotice: 'Progressive says this client already has a commercial auto policy with Progressive.' } };
  const record = { applicant: { name: 'Synthetic Client LLC' } };
  const url = (p) => `https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=${p}`;
  const state = {
    intake: { record }, tab: { id: 4, url: url(page), carrier },
    autoPages: new Set(['DeclinationNotice', 'BusinessOwnerInfo']), autoPaused: false, filling: false, autoTimer: null, autoPending: false,
    pagePending: null, agentKeys: new Map(), aiCache: new Map(), active: {}, visitedPages: new Set(),
    layoutHold: false, layoutReadyTabs: new Set(), layoutNewTabs: new Set(), viewTabs: new Map(),
  };
  const logged = [], kits = [], timers = [];
  const context = {
    state, URL, $: (id) => ui[id], onQuotePage: () => true, fillEvents, isStandard, resolutionOf,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: () => {},
    usage: { log: (...events) => logged.push(...events), currentSession: () => ({ id: 'quote-1' }) },
    runKit: async (...args) => { kits.push(args); return []; }, tellRecorder: async () => {}, ensureRecorder: async () => {},
    pickListItem: async () => {}, noteMissingUnit: () => {}, retireAiOrigins: async () => {}, planFor: () => [], fillOptions: () => ({}),
    scheduleLayout: () => {}, store: { set: async () => {} },
  };
  vm.runInNewContext(`${PAGE_HELPERS}\n${['showStopPage', 'stopPageIsOurs', 'fillPage', 'scheduleAutoFill', 'autoFill', 'aiActionCurrent', 'onRecorderMessage', 'viewOf', 'saveViews', 'stepScope'].map(extractFunction).join('\n')}`, context);
  // The recorder announcing a page (a new document has no `from`).
  const arrive = (to, from = null) => {
    state.tab = { ...state.tab, url: url(to) };
    context.onRecorderMessage({ ra: 'usage', event: 'page_view', page: to, from, fields: 0 }, { tab: { id: 4 }, frameId: 0 });
  };
  // The stop card above the answers (showStopPage), or null.
  return { state, context, ui, logged, kits, timers, carrier, arrive, stops: () => logged.filter((e) => e.type === 'fill_run'), note: () => state.cards?.stop ?? null };
}

// Audit 2026-11-07 (FLOW-08): the options were read from the tab in front, which may have changed
// while the fill was prepared: tab A could be filled with tab B's done actions, done steps and AI holds.
test('the fill options are the fill\'s own tab\'s, whichever tab is in front', () => {
  const start = SIDEPANEL.indexOf('const fillOptions =');
  const source = SIDEPANEL.slice(start, SIDEPANEL.indexOf('\n});', start) + 4);
  const carrier = { id: 'amwins', advance: { text: '^continue$', steps: ['Drivers'] }, keepTakenBack: ['Coverage'] };
  const intakeA = { record: { vehicles: [{}, {}], drivers: [{}], trailers: [] } };
  const pending = [];
  const tabA = { filled: new Map([['ref:A', { path: 'a', shown: '1' }]]), doneActions: new Set(['addVehicle:0']), doneSteps: new Set(), visitedPages: new Set(['/quote-A']),
    unitForms: { vehicles: { 0: 'form-a' }, drivers: {}, trailers: {} }, agentKeys: new Map([['/quote-A', new Set(['ref:A-agent'])]]) };
  // Tab B in front: its own maps on `state`, tab A's kept aside.
  const state = { tab: { id: 8, url: 'https://carrier.test/quote-B', carrier }, intake: { record: { vehicles: [], drivers: [], trailers: [] } }, recording: null,
    filled: new Map([['ref:B', {}]]), doneActions: new Set(['addVehicle:1']), doneSteps: new Set(), visitedPages: new Set(['/quote-B']),
    unitForms: { vehicles: { 0: 'form-b' }, drivers: {}, trailers: {} }, agentKeys: new Map([['/quote-B', new Set(['ref:B-agent'])]]), tabSessions: new Map([[7, tabA]]),
    // What each tab's fills gave before the panel opened (givenEarlier).
    givenEarlier: new Map([[7, { scope: 'intake-a', given: [['ref:A-early', { path: 'e', shown: '2' }]] }], [8, { scope: 'intake-a', given: [['ref:B-early', {}]] }]]) };
  const context = { state, switchOn: () => false, pendingAi: (tabId, page) => { pending.push([tabId, page]); return []; }, advanceFor: () => ({ text: '^continue$' }),
    stepScope: (page) => page, knownStep: () => null, unitNameFor: () => null, editScope: (page) => page, pageOf: (url) => new URL(url).pathname, firstUnits: () => ({}),
    usage: { currentSession: () => ({ intakeId: 'intake-a' }) } };
  vm.createContext(context);
  vm.runInContext(`${source}\n${extractFunction('tabMaps')}\n${extractFunction('givenEarlier')}\nglobalThis.fillOptions = fillOptions;`, context);
  const options = JSON.parse(JSON.stringify(context.fillOptions(carrier, {}, true, { vehicles: 1 }, false, { tabId: 7, tabUrl: 'https://carrier.test/quote-A', intake: intakeA })));
  assert.deepEqual([options.filledBefore, options.doneActions, options.visitedPages, options.skip, options.units.bound.vehicles, options.units.count.vehicles, Object.keys(options.takenBack.keys)],
    [['ref:A'], ['addVehicle:0'], ['/quote-A'], ['ref:A-agent'], { 0: 'form-a' }, 2, ['ref:A-early', 'ref:A']]);
  assert.deepEqual(Object.keys(options.givenBefore), ['ref:A-early', 'ref:A'], 'tab A\'s answers, those given before the panel opened too');
  assert.deepEqual(pending, [[7, '/quote-A']], 'tab A\'s AI holds');
  // Without the fill's tab, the tab in front's, as before.
  assert.deepEqual(JSON.parse(JSON.stringify(context.fillOptions(carrier, {}, true, {}, false))).doneActions, ['addVehicle:1']);
});

test('the fill options hand the carrier\'s stop pages to the page kit', () => {
  const start = SIDEPANEL.indexOf('const fillOptions =');
  const body = SIDEPANEL.slice(start, SIDEPANEL.indexOf('\n});', start));
  assert.match(body, /stopPages: Object\.keys\(carrier\.stopPages \?\? \{\}\)/);
});

// Audit 2026-11-07, FLOW-12: a fill of the quote tab while the agent is on another tab (refreshTab's
// `background`) says so on its fill_run, taken with its context as it begins.
test('a fill of the quote tab while the agent is on another tab is logged as in the background', () => {
  const logged = [];
  const state = { tab: { id: 7, background: true }, intake: { record: {} }, intakeRevision: 0, active: { vehicles: 0, drivers: 0, trailers: 0 } };
  const context = { state, crypto: { randomUUID: () => 'run-1' }, usage: { currentSession: () => ({ id: 's', intakeId: 'i' }), log: (...e) => logged.push(...e) },
    viewOf: () => 't1', editScope: () => 'p', tabStep: () => null, switchOn: () => true, fillDefaultsHash: () => undefined,
    redactor: () => (t) => t, redactionTerms: () => [], stepOfResults: () => null, rulesVersion: null, carrierRulesOf: () => undefined, fillEvents };
  vm.runInNewContext(['fillContext', 'logFill'].map((name) => extractFunction(name).split('\nfunction ')[0]).join('\n'), context);
  const carrier = { id: 'geico', practice: false };
  const fill = (tabId) => { const ctx = context.fillContext({ tabId, carrier, page: 'Vehicles', tabUrl: 'x' }); context.logFill(ctx, [{ fields: 1, hiddenMs: 800 }], [], Date.now()); };
  fill(7);
  // Another tab's fill (one the agent left running there): not this tab's background.
  fill(8);
  state.tab.background = false;
  fill(7);
  const runs = logged.filter((e) => e.type === 'fill_run');
  assert.deepEqual(runs.map((e) => [e.background ?? false, e.hiddenMs]), [[true, 800], [false, 800], [false, 800]]);
});

test('fills take their view before waiting, stop pages log theirs, and a reopened panel keeps the quote\'s views', () => {
  for (const name of ['fillPage', 'autoFill']) {
    const body = extractFunction(name);
    assert.ok(body.indexOf('const ctx = fillContext(') < body.indexOf('await pickListItem('), `${name} takes its context (with the view) before any waiting`);
    assert.match(body, /logFill\(ctx, frames, results, started, plan\)/, `${name} logs that view`);
  }
  assert.match(extractFunction('fillContext'), /view: viewOf\(tabId, page, carrier\)/);
  assert.match(extractFunction('logFill'), /fillEvents\(ctx\.listNote \? \[\.\.\.frames, \{ blockers: \[ctx\.listNote\] \}\] : frames, \{[^}]*\bview: ctx\.view\b/);
  assert.match(extractFunction('onRecorderMessage'), /auto: 'stop'/);
  assert.match(extractFunction('onRecorderMessage'), /page: stopPage, view: viewOf\(sender\.tab\.id, stopPage\)/);
  assert.match(extractFunction('init'), /usage\.restoreSession\([\s\S]{0,80}\);\s+const views = await store\.get\('views'\);\s+if \(views\?\.session && views\.session === usage\.currentSession\(\)\?\.id\) state\.viewTabs = new Map\(views\.tabs\);/);
});

test('a manual capture is numbered in its scenario, keeps a redacted note and scenario, and is only downloaded', async () => {
  const downloads = [], blobs = [];
  let settings = {};
  const ui = { 'capture-scenario': { value: ' Jordan Avery van ' }, 'capture-note': { value: 'set hazmat for Jordan Avery to Yes' }, 'capture-status': {},
    report: { replaceChildren() { throw new Error('a capture never writes over the fill report'); } } };
  const context = {
    state: { tab: { id: 3, url: 'Operations', carrier: { id: 'progressive' } }, intake: { record: { garaging: {}, operations: {}, vehicles: [], trailers: [], coverage: {} } }, active: {}, intakeRevision: 0 },
    $: (id) => ui[id], document: { createElement: (tag) => ({ tag, click() { assert.equal(this.tag, 'a'); assert.equal(this.href, 'blob:x'); downloads.push(this.download); } }) },
    redactor: () => (s) => s.split('Jordan Avery').join('[client]'), redactionTerms: () => [], planFor: () => [],
    pageOf: (u) => u, viewOf: () => 't1',
    runKit: async () => [{ result: { isTopFrame: true, page: context.domPage ?? 'Operations', step: 'Business Owner Info', controls: [{ q: '2A1' }], openLists: [] } },
      // A child frame with no questions but a message: kept as evidence.
      { result: { isTopFrame: false, controls: [], messages: ['Enter a valid ZIP'], openLists: [] } }, { result: { isTopFrame: false, controls: [], messages: [], openLists: [] } }],
    usage: { currentSession: () => ({ id: 'quote-1' }) },
    captureCountsStore: { get: async () => settings.captureCounts, set: async (v) => { settings = { ...settings, captureCounts: v }; } },
    Blob: class { constructor(parts) { blobs.push(JSON.parse(parts[0])); } },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} }, setTimeout: () => 0, JSON, String,
  };
  vm.runInNewContext(['nextCaptureNumber', 'captureSaid', 'capturePage'].map(extractFunction).join('\n'), context);
  await context.capturePage();
  await context.capturePage();
  assert.deepEqual(downloads, ['capture-progressive-client-van-quot-001-Operations.json', 'capture-progressive-client-van-quot-002-Operations.json']);
  assert.deepEqual([blobs[0].kind, blobs[0].version, blobs[0].scenario, blobs[0].quote, blobs[0].n, blobs[0].note, blobs[0].view], ['page-capture', 2, '[client] van', 'quote-1', 1, 'set hazmat for [client] to Yes', 't1']);
  assert.equal(blobs[1].note, null, 'a note belongs to the capture it was written for');
  assert.equal(blobs[0].step, null, 'Progressive pages name themselves; their headings are no step');
  assert.equal(blobs[0].frames.length, 2, 'the frame with a message is kept, the empty one not');
  assert.deepEqual(JSON.parse(JSON.stringify(settings.captureCounts)), { 'quote-1|[client] van': 2 }, 'counted per quote and scenario, kept across browser restarts');
  // A note typed for the next step while this capture runs is kept.
  const kit = context.runKit;
  context.runKit = async (...args) => { ui['capture-note'].value = 'next: hazmat No'; return kit(...args); };
  await context.capturePage();
  assert.equal(ui['capture-note'].value, 'next: hazmat No');
  context.runKit = kit;
  // The page moved on while it was read: nothing saved.
  context.domPage = 'Drivers';
  await context.capturePage();
  assert.equal(downloads.length, 3);
  // No intake loaded: nothing to redact client details with, so no capture.
  context.domPage = undefined;
  context.state.intake = null;
  await context.capturePage();
  assert.equal(downloads.length, 3);
  assert.match(SIDEPANEL, /if \(command === 'capture-page'\) captureFromShortcut\(\)\.then\(\(file\) => \{ if \(recordable && file\) noteCaptured\(file\); \}\);/);
  assert.match(SIDEPANEL, /if \(command === 'record-toggle' && recordable\) toggleRecording\(\);/);
  assert.match(extractFunction('captureFromShortcut'), /mine\.id !== focused\.id\) return;/, 'only the focused window\'s panel captures');
});

// 2026-10-08 live run: a Florida intake, Utah picked on Progressive's home page; the intake was
// then cleared and loaded again, and nothing said the quote was for another state until Progressive
// refused the Florida ZIP on Add Vehicle. The panel warns as soon as they disagree.
async function stateNoteHarness() {
  const { quoteStatePick, stateCode, stateMismatch } = await import('../src/quote-state.js');
  const { progressive } = await import('../src/carriers/progressive.js');
  const { amwins } = await import('../src/carriers/amwins.js');
  const ui = { 'auto-followups': { checked: false }, 'auto-pages': { checked: false }, 'auto-advance': { checked: false } };
  const session = { current: { id: 's1', intakeId: 'fl-intake' } };
  const record = (st) => ({ applicant: { name: 'Synthetic Client LLC' }, garaging: { state: st } });
  const state = {
    intake: { record: record('FL') }, tab: { id: 7, url: 'https://www.foragentsonly.com/home/', carrier: progressive },
    quoteStates: new Map(), tabSessions: new Map(), filled: new Map(), labels: new Map(), choices: new Map(), agentKeys: new Map(), doneActions: new Set(),
    viewTabs: new Map(), layoutReadyTabs: new Set(), layoutNewTabs: new Set(), visitedPages: new Set(), active: {},
    intakeRevision: 0, layoutPending: null,
  };
  const logged = [];
  const page = { shown: null };
  const context = {
    state, URL, $: (id) => ui[id], quoteStatePick, stateCode, stateMismatch, inExtension: false,
    usage: { log: (...e) => logged.push(...e), currentSession: () => session.current },
    fieldChangeEvent: (c) => ({ type: 'field_change', key: c.key }), knownStep, redactor: () => (x) => x, redactionTerms: () => [],
    scheduleLayout: () => {}, persistAgentKeys: () => {}, persistDoneActions: () => {}, save: () => {}, settleRejectedAi: async () => false,
    scheduleAutoFill: () => {}, syncAiBanner: () => {}, showStopPage: () => {}, fillEvents, isStandard, resolutionOf, store: { set: async () => {} },
    unitArrival: () => {}, onQuotePage: () => false, fillPage: async () => {}, setTimeout: () => 0, answeredOnPage() {},
    renderSteps() {}, sourcePlace: () => null, pdfPageSaid: () => '', openPdf() {},
    // The page's quote-state control as the page shows it (chrome.scripting in the extension).
    readQuoteState: async () => page.shown,
  };
  vm.runInNewContext(`${PAGE_HELPERS}\n${['onRecorderMessage', 'showStateNote', 'stateIssue', 'dismissState', 'noteQuoteState', 'seedQuoteState', 'inheritQuoteState', 'rememberFill', 'retireStaleFills', 'showStaleNote', 'quoteFinished', 'intakeEdited', 'viewOf', 'saveViews', 'stepScope', 'editScope'].map(extractFunction).join('\n')}`, context);
  const pick = (after, key = 'QuoteStateList', at = '/home/', tabId = 7) =>
    context.onRecorderMessage({ ra: 'usage', event: 'field_changes', page: at, changes: [{ key, after, agent: true }] }, { tab: { id: tabId }, frameId: 0 });
  const arrive = async (at, from = null, tabId = 7) => {
    context.onRecorderMessage({ ra: 'usage', event: 'page_view', page: at, from, fields: 6 }, { tab: { id: tabId }, frameId: 0 });
    await new Promise((resolve) => setImmediate(resolve));
  };
  // The quote-state card above the answers (showStateNote), or null.
  const note = () => state.cards?.state ?? null;
  return {
    context, state, ui, logged, page, session, record, progressive, amwins, pick, arrive, note,
    text: () => JSON.stringify(note()),
    // The card's "<state> is right" (dismissState).
    button: () => note()?.actions.find((a) => / is right$/.test(a.label)),
  };
}

// Codex on PR #60, and the run's own tabs: Progressive opened the quote in a new tab (t2 → t3).
test('the quote state comes from the page as it is, the fill, the tab the quote opened from; intake edits recheck it', async () => {
  const t = await stateNoteHarness();
  // Already Utah when the recorder sees the home page (restored, defaulted, picked before it attached).
  t.page.shown = 'Utah';
  await t.arrive('/home/');
  assert.equal(t.state.quoteStates.get(7)?.code, 'UT');
  assert.equal(!!t.note(), true);
  // Another page of the same tab isn't read; the home page with no state forgets it.
  t.page.shown = 'Florida';
  await t.arrive('BusinessOwnerInfo', '/home/');
  assert.equal(t.state.quoteStates.get(7)?.code, 'UT');
  // Read again unchanged: still the pick made before (its "before this intake" wording, its dismissal).
  t.session.current = { id: 's2', intakeId: 'fl-intake' };
  t.page.shown = 'Utah';
  await t.arrive('/home/');
  assert.match(t.text(), /before this intake was loaded/);
  // The quote opens in a new tab from the home page: it inherits the pick.
  t.context.inheritQuoteState({ id: 8, openerTabId: 7 });
  t.context.inheritQuoteState({ id: 9, openerTabId: 99 });
  t.state.tab = { id: 8, url: 'https://clpolicy.foragentsonly.com/Express/Default.aspx?pageName=BusinessOwnerInfo', carrier: t.progressive };
  t.context.showStateNote();
  assert.equal(!!t.note(), true, 'the quote tab says it too');
  assert.equal(t.state.quoteStates.has(9), false, 'a tab opened from elsewhere inherits nothing');
  // Codex on PR #60 (ed1e23e): with no intake the home page isn't watched, so its pick may be stale.
  const loaded = t.state.intake;
  t.state.intake = null;
  t.context.inheritQuoteState({ id: 20, openerTabId: 7 });
  assert.equal(t.state.quoteStates.has(20), false, 'no intake: nothing inherited');
  t.state.intake = loaded;
  // The intake's garaging state edited to Utah: the note goes at once; back to Florida: it comes back.
  t.state.intake.record.garaging.state = 'UT';
  t.context.intakeEdited();
  assert.equal(t.note(), null);
  t.state.intake.record.garaging.state = 'FL';
  t.context.intakeEdited();
  assert.equal(!!t.note(), true);
  t.page.shown = '';
  t.state.tab = { id: 7, url: 'https://www.foragentsonly.com/home/', carrier: t.progressive };
  await t.arrive('/home/');
  assert.equal(t.state.quoteStates.has(7), false, 'the home page with no state: a new quote');
  // AmWINS: the risk state the fill picked (the recorder is paused while filling).
  t.state.tab = { id: 10, url: 'https://myagency.amwinsadmittedplacement.com/commerciallines', carrier: t.amwins };
  t.page.shown = null;
  t.context.rememberFill([{ filled: [{ key: 'riskState', path: 'amwins.riskState', shown: 'Virginia' }] }]);
  assert.equal(t.state.quoteStates.get(10)?.code, 'VA');
  assert.match(t.text(), /This AmWINS quote is for Virginia. The intake says Florida./);
  t.context.rememberFill([{ filled: [{ key: 'mailingState', path: 'garaging.state', shown: 'Utah' }] }]);
  assert.equal(t.state.quoteStates.get(10)?.code, 'VA', 'the mailing state is an address, not the quote');
  // A pick made while the page is being read is newer than what the read returns.
  t.state.tab = { id: 7, url: 'https://www.foragentsonly.com/home/', carrier: t.progressive };
  let release;
  t.context.readQuoteState = () => new Promise((resolve) => { release = resolve; });
  t.context.onRecorderMessage({ ra: 'usage', event: 'page_view', page: '/home/', from: null, fields: 6 }, { tab: { id: 7 }, frameId: 0 });
  t.pick('Florida');
  release('Utah');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(t.state.quoteStates.get(7)?.code, 'FL');
  // Codex on PR #60 (ef5d7d1): the panel reopened on the home page, its recorder still there and
  // silent: the tab's page is read when the panel finds the tab.
  assert.match(extractFunction('refreshTab'), /seedQuoteState\(state\.tab\.id, state\.tab\.carrier, pageOf\(state\.tab\.url\)\)/);
  t.state.quoteStates.clear();
  t.context.readQuoteState = async () => 'Utah';
  t.context.seedQuoteState(7, t.progressive, '/home/');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(t.state.quoteStates.get(7)?.code, 'UT');
  t.state.intake = null;
  t.context.seedQuoteState(8, t.progressive, '/home/');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(t.state.quoteStates.has(8), false, 'no intake: the tab isn\'t watched');
  t.state.intake = { record: t.record('FL') };
  // A fill's risk state goes to the fill's tab, also when the agent is on another tab by then.
  t.state.tab = { id: 11, url: 'https://myagency.amwinsadmittedplacement.com/commerciallines', carrier: t.amwins };
  t.context.rememberFill([{ filled: [{ key: 'riskState', path: 'amwins.riskState', shown: 'Ohio' }] }], { tabId: 12, carrier: t.amwins });
  assert.equal(t.state.quoteStates.get(12)?.code, 'OH');
  assert.equal(t.state.quoteStates.has(11), false);
  assert.match(SIDEPANEL, /rememberFill\(frames, ctx\);[\s\S]*rememberFill\(frames, ctx\);/, 'both fills say whose tab');
});

// ---------------------------------------------------------------------------------------------
// Audit 2026-10-08, finding 5 (PR claude/run-identity): a fill's context is taken before it waits,
// and its results are checked against it before anything is remembered.

// A fill that waits on the carrier while the panel moves on, as the Codex reproduction modelled it.
function fillHarness({ carrier = { id: 'amwins', practice: false, layoutSteps: amwins.layoutSteps }, rules = 'abcdef012345' } = {}) {
  let release, reject, markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const pending = new Promise((resolve, fail) => { release = resolve; reject = fail; });
  const intakeA = { id: 'intake-A', record: { client: 'A' } };
  const state = {
    intake: intakeA, intakeRevision: 0, active: { drivers: 0, vehicles: 0, trailers: 0 },
    tab: { id: 7, url: 'https://carrier.test/quote-A', carrier }, tabSessions: new Map(),
    filled: new Map(), labels: new Map(), choices: new Map(), agentKeys: new Map(), doneActions: new Set(), visitedPages: new Set(), autoPages: new Set(), doneSteps: new Set(),
    layoutReadyTabs: new Set(), autoPaused: false, autoPending: false, pagePending: null, filling: false, autoTimer: null,
    // A follow-up fill runs on a page that already has its report (else autoFill hands it to fillPage).
    reports: new Map([['7|report', {}]]),
  };
  const ui = {
    overwrite: { checked: false }, 'auto-advance': { checked: true }, 'auto-followups': { checked: true }, 'auto-pages': { checked: false },
    fill: { disabled: false, textContent: '' }, report: { children: [], replaceChildren(...c) { this.children = c; }, append(...c) { this.children.push(...c); } },
    'fill-stop': {},
  };
  const seen = { plan: null, logged: [], rendered: 0, reportTabs: [], problems: [], layouts: 0, persistedKeys: [], persistedActions: [], afterFill: [], options: null };
  const context = {
    state, URL, crypto, Date, rulesVersion: rules, $: (id) => ui[id], pageOf: (url) => new URL(url).pathname, onQuotePage: () => true, showStopPage() {},
    clearTimeout() {}, setTimeout: () => 1, pickListItem: async () => {}, noteMissingUnit: () => {},
    planFor: (record, c, active) => { seen.plan = { client: record.client, active: { ...active } }; return []; },
    fillOptions: () => ({}), pendingAi: () => [], ensureRecorder: async () => {}, tellRecorder: async () => {}, retireAiOrigins: async () => {},
    runKit: async (tabId, carrier, func, args) => { seen.options = args[1]; markStarted(); return pending; }, afterFill: (frames, ctx) => { seen.afterFill.push(ctx); return false; }, recordLayout: () => { seen.layouts++; },
    fillEvents, loggedTimeline, isStandard, resolutionOf, knownStep, advanceFor, redactionTerms: () => ['A value'], redactor: (terms) => (text) => terms.reduce((acc, t) => acc.split(t).join('[client]'), String(text)),
    renderReport: (frames, ctx) => { seen.rendered++; seen.reportTabs.push(ctx?.tabId); }, renderSite() {}, renderSteps() {}, runPendingPage() {}, remarkAi: async () => {}, assistAfterFill() {},
    reportKey: (tabId) => `${tabId}|report`, watchFill: () => () => {}, showFinish() {}, reportShown: () => true,
    fillProblem: (ctx, text) => { seen.problems.push({ tabId: ctx.tabId, text, active: ctx.active }); },
    viewOf: () => 't1', usage: { currentSession: () => ({ id: `session-${state.intake.id}`, intakeId: state.intake.id, keySalt: 'salt' }), log: (...events) => seen.logged.push(...events) },
    save: async () => {},
    persistAgentKeys: (tabId, keys) => { seen.persistedKeys.push([tabId, keys]); }, persistDoneActions: (tabId, ids) => { seen.persistedActions.push([tabId, ids]); },
    stateCode: () => null, noteQuoteState() {},
  };
  vm.createContext(context);
  vm.runInContext(['rememberFill', 'retireStaleFills', 'showStaleNote', 'fillPage', 'autoFill'].map(extractFunction).join('\n'), context);
  const results = [{ frameId: 0, result: {
    fields: 1, filled: [{ key: 'old-field', path: 'clientA.field', shown: 'A value', controlKind: 'select' }], actions: [{ id: 'old-helper' }], protectedKeys: ['old-manual-edit'],
    labels: [['old-field', 'Old field']], choices: [['old-choice', ['A']]], invalidatedActions: [], halted: false, stepKey: 'Vehicles / A value',
  } }];
  return { state, ui, seen, context, intakeA, started, release, reject, results };
}

// The maintainer, 2026-11-07 (LEARN-07), in place of 2026-10-21's "give back, then Recalculate": an
// answer the page shows otherwise since the fill gave it may be the agent's, one no panel heard. The
// agent's Fill this page, an automatic fill and Looks right all keep what the page shows (the
// carrier's `takenBack`, as fillOptions builds it); only Replace existing answers gives it again.
test('every fill, the agent\'s Fill this page too, keeps an answer the page took back', async () => {
  const runs = [];
  for (const args of [[], [{ auto: 'page' }], [{ confirmed: 'receipt' }]]) {
    const t = fillHarness({ carrier: { id: 'geico', practice: false, layoutSteps: amwins.layoutSteps, keepTakenBack: ['Quote & Coverages'] } });
    t.context.fillOptions = (carrier, extra) => ({ takenBack: { steps: ['Quote & Coverages'], keys: {} }, ...extra });
    const run = t.context.fillPage(...args);
    await t.started;
    t.release(t.results);
    await run;
    runs.push(t.seen.options.takenBack);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(runs)), [{ steps: ['Quote & Coverages'], keys: {} }, { steps: ['Quote & Coverages'], keys: {} }, { steps: ['Quote & Coverages'], keys: {} }]);
  // Review of PR #374: the real fillOptions names the keys a fill on the tab gave before the panel
  // was opened again (its kept reports, givenEarlier) as well as this panel's own.
  const t = fillHarness({ carrier: { id: 'geico', practice: false, layoutSteps: amwins.layoutSteps, keepTakenBack: ['Quote & Coverages'] } });
  const start = SIDEPANEL.indexOf('const fillOptions =');
  vm.runInContext(SIDEPANEL.slice(start, SIDEPANEL.indexOf('\n});', start) + 4) + `\n${extractFunction('unitNameFor')}\n${extractFunction('givenEarlier')}\nglobalThis.fillOptions = fillOptions;`, t.context);
  t.context.usage = { ...t.context.usage, currentSession: () => ({ intakeId: 'intake-a' }) };
  t.state.givenEarlier = new Map([[t.state.tab.id, { scope: 'intake-a', given: [['cov:BI#1', { path: 'coverages.bi', shown: '100/300' }]] }]]);
  t.state.filled.set('cov:PD#1', { path: 'coverages.pd', shown: '100,000' });
  const run = t.context.fillPage();
  await t.started;
  t.release(t.results);
  await run;
  assert.deepEqual(Object.keys(t.seen.options.takenBack.keys).sort(), ['cov:BI#1', 'cov:PD#1']);
});

// Audit 2026-10-08, finding 5: loading a PDF wiped every intake's edit keys and helper records,
// so coming back to a client whose quote was still open added its vehicles again.
test('loading another intake keeps the first intake\'s edit keys and helper records; Clear forgets only the current one', async () => {
  const memory = {};
  const records = { keys: [], seen: {} };
  const context = {
    Promise, Set, Date, state: { agentKeysEpochs: new Map() }, agentKeysQueue: Promise.resolve(), doneActionsQueue: Promise.resolve(), KEEP_INTAKES: 20, KEEP_INTAKE_DAYS: 30,
    agentKeysStore: { get: async () => records.keys, set: async (v) => { records.keys = v; } },
    doneActionsStore: {
      clear: async (scope) => { for (const k of Object.keys(memory)) if (k.startsWith(`doneActions:${scope}:`)) delete memory[k]; },
      scopes: async () => Object.keys(memory).filter((k) => k.startsWith('doneActions:')).map((k) => k.split(':')[1]),
    },
    // The unit forms (GEICO) are kept and let go with the helper records.
    unitFormsStore: {
      clear: async (scope) => { for (const k of Object.keys(memory)) if (k.startsWith(`unitForms:${scope}:`)) delete memory[k]; },
      scopes: async () => Object.keys(memory).filter((k) => k.startsWith('unitForms:')).map((k) => k.split(':')[1]),
    },
    intakesSeenStore: { get: async () => records.seen, set: async (v) => { records.seen = v; } },
  };
  vm.runInNewContext(['clearAgentKeys', 'pruneAgentRecords'].map(extractFunction).join('\n'), context);
  const day = 86_400_000;
  const seed = () => { records.keys = [{ scope: 'A', tabId: 7, page: 'Quote', keys: ['k'] }]; memory['doneActions:A:7'] = ['addVehicle:0']; memory['unitForms:A:7'] = { vehicles: { form1: 0 } }; };
  seed();
  assert.deepEqual(JSON.parse(JSON.stringify(await context.pruneAgentRecords('A', 1000 * day))), []);
  assert.deepEqual(JSON.parse(JSON.stringify(await context.pruneAgentRecords('B', 1001 * day))), [], 'loading B keeps A');
  assert.deepEqual([records.keys.length, memory['doneActions:A:7'], memory['unitForms:A:7']], [1, ['addVehicle:0'], { vehicles: { form1: 0 } }]);
  assert.deepEqual(JSON.parse(JSON.stringify(await context.pruneAgentRecords('A', 1002 * day))), [], 'A again (the same PDF): its records are still there');
  await context.clearAgentKeys('B');
  assert.deepEqual([records.keys.length, memory['doneActions:A:7']], [1, ['addVehicle:0']], 'Clear on B leaves A');
  await context.clearAgentKeys(null);
  assert.equal(records.keys.length, 1, 'nothing is cleared without an intake');
  await context.clearAgentKeys('A');
  assert.deepEqual([records.keys.length, Object.keys(memory)], [0, []]);
  // A unit-form record alone still dates its intake, so it is let go in time.
  const seenBefore = records.seen;
  memory['unitForms:old:3'] = { drivers: { form2: 1 } };
  records.seen = {};
  await context.pruneAgentRecords('A', 1000 * day);
  assert.equal(records.seen.old, new Date(1000 * day).toISOString());
  delete memory['unitForms:old:3'];
  records.seen = seenBefore;
  // Another intake's records go after 30 days without being loaded...
  seed();
  await context.pruneAgentRecords('A', 1000 * day);
  assert.deepEqual(JSON.parse(JSON.stringify(await context.pruneAgentRecords('B', 1031 * day))), ['A']);
  assert.deepEqual([records.keys.length, Object.keys(memory), Object.keys(records.seen)], [0, [], ['B']]);
  // ...or once more than 20 intakes have records (the ones loaded longest ago go first); a record
  // from before intakes were stamped counts from now.
  records.seen = {};
  for (let i = 1; i <= 21; i++) await context.pruneAgentRecords(`C${i}`, (2000 + i) * day);
  records.keys = [{ scope: 'old', tabId: 1, page: 'P', keys: ['k'] }];
  assert.deepEqual(JSON.parse(JSON.stringify(await context.pruneAgentRecords('D', 2030 * day))), ['C3', 'C2'], 'C1 already went when the 21st was loaded');
  assert.deepEqual(records.keys.map((x) => x.scope), ['old']);
  assert.equal(records.seen.old, new Date(2030 * day).toISOString());
  // The panel: on load, this intake's records may be restored again and the others are pruned;
  // Clear takes the intake before the session is dropped; nothing clears every intake any more.
  assert.match(extractFunction('loadFile'), /doneRestored\.clear\(\);/);
  assert.match(extractFunction('loadFile'), /await pruneAgentRecords\(summary\.intakeId\);/);
  assert.doesNotMatch(SIDEPANEL, /clearAgentKeys\(\)/);
  assert.match(extractFunction('clearClient'), /^async function clearClient\(\) \{\s+const scope = usage\.currentSession\(\)\?\.intakeId;[\s\S]{0,1200}usage\.restoreSession\(null\);[\s\S]{0,500}await clearAgentKeys\(scope\);/);
  assert.match(SIDEPANEL, /if \(what === 'clear'\) clearClient\(\)\.catch\(storageSaid\);/, 'Clear runs once the agent confirms it');
});

// Codex on PR #65 (2c8eeb9): Clear was done once the edit keys were gone, while the helper records'
// removal could still be queued; the same PDF loaded right after got the cleared helper ids back.
test('Clear is done only once the helper records are gone, and a restore waits for it', async () => {
  let releaseClear;
  const memory = { 'doneActions:A:7': ['addVehicle:0'] };
  const context = {
    Promise, Number, Array, Set, agentKeysQueue: Promise.resolve(), doneActionsQueue: Promise.resolve(),
    agentKeysStore: { get: async () => [], set: async () => {} },
    doneActionsStore: {
      clear: (scope) => new Promise((resolve) => { releaseClear = () => { delete memory[`doneActions:${scope}:7`]; resolve(); }; }),
      get: async (scope, tabId) => memory[`doneActions:${scope}:${tabId}`] ?? [],
    },
    unitFormsStore: { clear: async () => {}, get: async () => null },
    usage: { currentSession: () => ({ intakeId: 'A' }) }, state: { tab: { id: 7 }, doneActions: new Set() },
  };
  vm.runInNewContext(`${SIDEPANEL.match(/const doneRestored = new Set\(\);/)[0]}\n${['clearAgentKeys', 'restoreDoneActions'].map(extractFunction).join('\n')}`, context);
  let cleared = false;
  const clear = context.clearAgentKeys('A').then(() => { cleared = true; });
  const restore = context.restoreDoneActions(7);
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(cleared, false, 'still removing the helper records');
  releaseClear();
  await Promise.all([clear, restore]);
  assert.equal(cleared, true);
  assert.deepEqual([...context.state.doneActions], [], 'the cleared ids are not restored');
});

// Codex on PR #65 (2c8eeb9): listing helper records read the whole of extension storage, with the
// usage queue (up to 20,000 events), on every PDF load.
test('helper records are listed by key, without reading the stored values where Chrome can', async () => {
  const context = { Object };
  vm.runInNewContext(extractFunction('storedKeys'), context);
  const values = { 'doneActions:A:7': ['x'], usageLog: new Array(3).fill({}) };
  const modern = { getKeys: async () => Object.keys(values), get: async (k) => { if (k === null) throw new Error('read everything'); return {}; } };
  assert.deepEqual(await context.storedKeys(modern), ['doneActions:A:7', 'usageLog']);
  const older = { get: async (k) => (k === null ? values : {}) }; // Chrome before 130
  assert.deepEqual(await context.storedKeys(older), ['doneActions:A:7', 'usageLog']);
  assert.doesNotMatch(SIDEPANEL, /storage\.local\.get\(null\)/);
});

// Audit 2026-10-08, finding 5: a recorder paused by a fill the panel never finished (closed
// mid-fill) stayed paused, blind until the page reloaded.
test('a recorder already in the page is told to resume, unless a fill or AI apply is under way', async () => {
  const sent = [];
  const state = { intake: {}, tab: { id: 4, carrier: { id: 'progressive' } }, filling: false };
  const context = { state, inExtension: true, framesReady: async () => null, chrome: { scripting: { executeScript: async () => {} } }, tellRecorder: async (cmd, tabId) => sent.push([cmd, tabId]) };
  vm.runInNewContext(extractFunction('ensureRecorder'), context);
  await context.ensureRecorder();
  assert.deepEqual(sent, [['resume', 4]]);
  state.filling = true;
  await context.ensureRecorder();
  assert.equal(sent.length, 1, 'a fill (or applyAi) paused it on purpose');
  state.filling = false;
  context.chrome.scripting.executeScript = async () => { throw new Error('no access'); };
  await context.ensureRecorder();
  assert.equal(sent.length, 1, 'no recorder in the page: nothing to resume');
  assert.match(extractFunction('fillPage'), /await ensureRecorder\(\);\s+await tellRecorder\('pause', tabId\);/, 'a fill pauses right after, with filling already set');
});

// Audit 2026-10-08, finding 6: a Continue that didn't take went unreported after the silent retry.
test('a Continue that did not take after its retry pauses automatic filling, tells the agent and is logged', async () => {
  const logged = [], appended = [], asked = [];
  let fills = 0;
  const state = { tab: { id: 1, url: 'Step' }, intake: {}, filling: false, pagePending: null, autoPaused: false, advanceRetried: new Set(), doneSteps: new Set(['Step||Vehicles']) };
  const context = { state, pageOf: (u) => u, $: () => ({ checked: true }), setTimeout: (fn) => fn(), fillProblem: (ctx, text) => appended.push(text),
    runKit: async () => [{ frameId: 0, result: 'same' }], fillPage: (o) => { fills++; asked.push(o); }, usage: { log: (e) => logged.push(e) } };
  vm.runInNewContext(extractFunction('watchNextStep'), context);
  const carrier = { id: 'amwins', practice: false };
  await context.watchNextStep(carrier, 'Step', 'same', 'Step||Vehicles', 'run-1');
  assert.equal(fills, 1, 'the lost Continue is clicked once more, silently');
  // Logged as the retry it is (audit 2026-11-07, FLOW-11): fillPage marks its fill (ctx.retried),
  // and its fill_run and fill_error say `retried`.
  // Its retry names the step it is for (#404 review): only a fill that continues that step is one.
  assert.deepEqual(JSON.parse(JSON.stringify(asked)), [{ auto: 'page', retried: 'Step||Vehicles' }]);
  assert.match(extractFunction('afterFill'), /const doneKey = continuedKey\(frames, page, carrier, active\);/);
  assert.match(extractFunction('logFill'), /retried: !!ctx\.retried,/);
  assert.match(extractFunction('logFillError'), /\.\.\.\(ctx\.retried \? \{ retried: true \} : \{\}\)/);
  assert.deepEqual([[...state.advanceRetried], state.doneSteps.has('Step||Vehicles'), state.autoPaused, logged], [['Step||Vehicles'], false, false, []]);
  // The retried fill clicked Continue again and watches again; the step still doesn't change.
  await context.watchNextStep(carrier, 'Step', 'same', 'Step||Vehicles', 'run-2');
  assert.equal(fills, 1, 'not clicked a third time');
  assert.equal(state.autoPaused, true);
  assert.match(appended[0], /Continue didn't take: click it yourself\./);
  assert.deepEqual(JSON.parse(JSON.stringify(logged)), [{ type: 'fill_error', carrier: 'amwins', page: 'Step', run: 'run-2', auto: 'page', error: 'continue did not take' }]);
  // A practice page says it but logs nothing; a step that does change is filled as before.
  state.autoPaused = false;
  await context.watchNextStep({ id: 'amwins', practice: true }, 'Step', 'same', 'Step||Vehicles');
  assert.deepEqual([state.autoPaused, logged.length, appended.length], [true, 1, 2]);
  let reads = 0;
  context.runKit = async () => [{ frameId: 0, result: ++reads > 2 ? 'next' : 'same' }];
  await context.watchNextStep(carrier, 'Step', 'same', 'Step||Other');
  assert.equal(fills, 2);
  assert.match(extractFunction('afterFill'), /watchNextStep\(carrier, page, advanced\.signatureBefore, doneKey, run, ctx\)/);
});

// Audit 2026-10-08, finding 11: a problem report waited for the next minute's upload, which the
// panel was often closed before.
test('a problem report is uploaded as soon as it is logged', () => {
  // The line under the usage card is said as data (state.usageNote; settings-view.jsx draws it).
  assert.match(extractFunction('wireUsage'), /type: 'problem_report'[\s\S]{0,900}state\.usageNote = 'Thanks — saved with the usage log\.';\s+sayProblem\([^\n]*\);\s+\}\s+\/\/[^\n]*\n\s+await uploadNow\(\);/);
});

// Audit 2026-11-07, UX-11: Save report closed the box with no word but the screen reader's. The
// footer says it was saved, then whether it reached TNI, and whether the page's last fill goes with
// it; the line goes when the box opens again. Reviews of #422: "sent" is this report's own fate
// (usage.eventFate: gone from this computer only by an upload the server confirmed), not the
// upload's `ok`, which a refused report or an empty queue's health check also ends in; a report not
// saved says so and keeps its text; and a report's upload that ends after the box opened again, or
// after a newer report, says nothing.
test('a saved problem report says in the footer whether it reached TNI', async () => {
  const at = new Date(2026, 10, 7, 15, 42);
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const said = {};
  vm.runInNewContext(extractFunction('problemSaid') + extractFunction('problemFate'), said);
  assert.equal(said.problemSaid('sent', { state: 'ok' }, true, at), `Report saved and sent to TNI at ${time}, with this page's last fill.`);
  assert.equal(said.problemSaid('sent', { state: 'ok' }, false, at), `Report saved and sent to TNI at ${time}.`);
  assert.equal(said.problemSaid('refused', { state: 'ok', sent: 0 }, false, at), "Report saved on this computer, but the usage server didn't take it: it stays here, so tell TNI about the problem yourself.");
  assert.equal(said.problemSaid('queued', { state: 'ok', sent: 0 }, false, at), 'Report saved on this computer. It goes to TNI with the next upload.');
  assert.equal(said.problemSaid('queued', { state: 'error' }, false, at), 'Report saved on this computer. It goes to TNI with the next upload.');
  assert.equal(said.problemSaid('queued', { state: 'off' }, true, at), "Report saved on this computer, with this page's last fill. No usage server is set, so it isn't sent.");
  assert.equal(said.problemSaid('unknown', { state: 'ok' }, false, at), "Report saved. Whether it reached TNI couldn't be confirmed.");

  // The handlers, as wired.
  const make = ({ saved = true, fate = 'sent', logGate = null } = {}) => {
    const handlers = {};
    const el = (id) => ({ id, value: '', hidden: true, disabled: false, textContent: '', attrs: {}, focus() {}, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener: (type, fn) => { handlers[id] = fn; } });
    const els = Object.fromEntries(['report-problem', 'problem-form', 'problem-text', 'problem-kind', 'cancel-problem', 'send-problem', 'problem-said'].map((id) => [id, el(id)]));
    let release;
    const logged = [], announced = [];
    const context = { state: { intake: null, tab: null }, $: (id) => els[id], document: { addEventListener() {} }, setInterval() {}, setTimeout: () => 1, clearTimeout() {},
      unlockAudio() {}, renderUsage() {}, announce: (t) => announced.push(t), redactor: () => (x) => x, redactionTerms: () => [], pageOf: (u) => u, problemContext: () => ({}),
      crypto: { randomUUID: () => `id-${logged.length}` }, problemSaidTimer: null, PROBLEM_SAID_MS: 10_000, problemRun: 0,
      PROBLEM_KINDS: ['wrong-answer', 'stuck', 'missing-question', 'slow', 'other'], problemRef: () => 'REF',
      uploadNow: () => new Promise((r) => { release = r; }),
      usage: { log: async (e) => { logged.push(e); await logGate; }, lastSave: () => (saved ? { state: 'ok' } : { state: 'error', message: 'quota' }), lastUpload: () => ({ state: 'ok', sent: 0 }),
        eventFate: async () => { if (fate instanceof Error) throw fate; return fate; } } };
    vm.runInNewContext(['problemSaid', 'problemFate', 'sayProblem', 'wireUsage'].map(extractFunction).join('\n'), context);
    context.wireUsage();
    return { els, handlers, logged, announced, release: () => release?.(), context };
  };
  // Refused by the server, though the upload ended ok: not said as sent.
  const refused = make({ fate: 'refused' });
  refused.els['problem-text'].value = 'The vehicle page froze';
  const sending = refused.handlers['send-problem']();
  await new Promise((r) => setImmediate(r));
  assert.equal(refused.els['problem-said'].textContent, 'Report saved. Sending it to TNI…');
  refused.release();
  await sending;
  assert.match(refused.els['problem-said'].textContent, /didn't take it/);
  // Each line the footer shows is said to screen readers too, through #announce.
  assert.deepEqual(refused.announced.filter((t) => t !== 'Thanks — saved with the usage log.'), ['Report saved. Sending it to TNI…', refused.els['problem-said'].textContent]);
  assert.equal(refused.logged[0].id, 'id-0', 'logged with the id its fate is read by');
  // Not saved: said, its text kept and the box left open; nothing is sent.
  const lost = make({ saved: false });
  lost.els['problem-text'].value = 'The vehicle page froze';
  lost.els['problem-form'].hidden = false;
  await lost.handlers['send-problem']();
  assert.deepEqual([lost.els['problem-text'].value, lost.els['problem-form'].hidden, lost.els['send-problem'].disabled], ['The vehicle page froze', false, false]);
  assert.match(lost.els['problem-said'].textContent, /couldn't be saved/);
  // The box opened again while the report went: its outcome isn't said over it.
  const reopened = make();
  reopened.els['problem-text'].value = 'The vehicle page froze';
  const going = reopened.handlers['send-problem']();
  await new Promise((r) => setImmediate(r));
  reopened.handlers['report-problem']();
  reopened.release();
  await going;
  assert.deepEqual([reopened.els['problem-said'].textContent, reopened.els['problem-said'].hidden], ['', true]);
  // Where the report is couldn't be read: not said as sent, nor as waiting.
  const unread = make({ fate: new Error('storage') });
  unread.els['problem-text'].value = 'The vehicle page froze';
  const reading = unread.handlers['send-problem']();
  await new Promise((r) => setImmediate(r));
  unread.release();
  await reading;
  assert.equal(unread.els['problem-said'].textContent, "Report saved. Whether it reached TNI couldn't be confirmed. Reference: REF.");
  // LEARN-14: the report is logged with the kind picked in its box; one not in the list is `other`.
  assert.equal(unread.logged.at(-1).kind, 'other');
  // The box opened again while the report was still being saved: what the agent types there stays.
  let saveDone;
  const slow = make({ logGate: new Promise((r) => { saveDone = r; }) });
  slow.els['problem-text'].value = 'The vehicle page froze';
  slow.els['problem-form'].hidden = false;
  const saving = slow.handlers['send-problem']();
  slow.handlers['report-problem']();
  slow.handlers['report-problem']();
  slow.els['problem-text'].value = 'And the drivers page';
  saveDone();
  await new Promise((r) => setImmediate(r));
  slow.release();
  await saving;
  assert.deepEqual([slow.els['problem-text'].value, slow.els['problem-form'].hidden, slow.els['problem-said'].textContent], ['And the drivers page', false, '']);
  assert.equal(slow.logged.length, 1, 'the first report is still saved, and sent');
  const html = fs.readFileSync(new URL('../sidepanel/sidepanel.html', import.meta.url), 'utf8');
  // The line has no live role: what it says goes through #announce (announce.js) as it shows.
  assert.match(html, /<div id="problem-form"[\s\S]*?<\/div>\n\s+<\/div>\n\s+<!--[^\n]*-->\n\s+<p id="problem-said" class="problem-said" hidden><\/p>/);
});

// Audit 2026-11-07, UX-12a: a new agent met a dense panel whose only sign of missing setup was a dot
// on the gear. Home lists what setting up takes, each item ticked by the health check Settings' note
// already used (setupItems), while anything is left; the note says the same items.
test('Home\'s setup checklist is ticked by the health checks, and gone once all is done', async () => {
  const run = async ({ agent = '', ai = { on: false, ready: false, provider: 'openai' }, up = { state: 'idle' }, locked = false, save = { state: 'ok' } }) => {
    const els = { 'foot-version': {}, 'settings-dot': {} };
    const state = { notes: {}, usageCard: { locked } };
    const ctx = { state, inExtension: false, $: (id) => els[id], usage: { settings: async () => ({ agent }), agentInitials: async () => agent || null, lastSave: () => save },
      aiSettings: async () => ai, PROVIDERS: { openai: { keyLabel: 'OpenAI key' } }, issueSaid: (x) => x };
    vm.runInNewContext(['setupItems', 'renderHealth', 'joinAnd'].map(extractFunction).join('\n'), ctx);
    await ctx.renderHealth({ up });
    return { health: plain(state.health), dot: els['settings-dot'].hidden, notes: state.notes };
  };
  const fresh = await run({ ai: { on: true, ready: false, provider: 'openai' }, up: { state: 'off' } });
  assert.deepEqual(fresh.health.checklist, [
    { id: 'initials', label: 'Add your initials, so your quotes count as yours', done: false, focus: 'agent' },
    { id: 'ai', label: 'Turn the AI assistant on with its key, or leave it off', done: false, focus: 'ai-on' },
    { id: 'server', label: 'Set the usage server, so TNI gets your runs', done: false, focus: 'server-url' },
  ]);
  assert.equal(fresh.health.setup, 'To finish setup, add your initials, add the OpenAI key and set the usage server (Advanced).');
  assert.equal(fresh.dot, false);
  // The store copy has no Advanced (PR #534 review): its server item opens no box and says to tell
  // TNI (open only when a policy set no server), and a log that can't be saved says only to tell TNI.
  const store = await run({ ai: { on: true, ready: false, provider: 'openai' }, up: { state: 'off' }, locked: true, save: { state: 'error', message: 'quota' } });
  assert.deepEqual(store.health.checklist.at(-1), { id: 'server', label: "No usage server is set, so TNI doesn't get your runs: tell TNI", done: false, focus: null });
  assert.equal(store.health.setup, 'To finish setup, add your initials, add the OpenAI key and tell TNI no usage server is set.');
  assert.deepEqual((await run({ agent: 'JK', up: { state: 'ok' }, locked: true })).health.checklist, null, "TNI's server: nothing to set up");
  assert.equal(store.notes.usage.text, 'Nothing is recorded now (quota). Tell TNI.');
  assert.equal((await run({ save: { state: 'error', message: 'quota' } })).notes.usage.text, 'Nothing is recorded now (quota). Export the log (Settings, Advanced) and tell TNI.');
  // Initials typed, the AI off, the server shipped: only the initials' item was open, now all done.
  const half = await run({ up: { state: 'ok' } });
  assert.deepEqual(half.health.checklist.map((x) => [x.id, x.done]), [['initials', false], ['ai', true], ['server', true]]);
  assert.equal(half.health.setup, 'To finish setup, add your initials.');
  const done = await run({ agent: 'JK', ai: { on: true, ready: true, provider: 'openai' }, up: { state: 'ok' } });
  assert.deepEqual([done.health.checklist, done.health.setup, done.dot], [null, null, true]);
  const html = fs.readFileSync(new URL('../sidepanel/sidepanel.html', import.meta.url), 'utf8');
  assert.match(html, /<section id="home"[\s\S]*?<div id="setup-root"><\/div>\n\s+<\/section>/);
  assert.match(SIDEPANEL, /mountSetup\(\$\('setup-root'\), \{ open: \(focus\) => openSettings\(focus\) \}\);/);
  // Set up opens the fold that holds its box (review of #450: the AI fold closed hid ai-on).
  for (const focus of ['agent', 'ai-on', 'server-url']) {
    const box = { focused: false, focus() { this.focused = true; }, scrollIntoView() {} };
    const fold = (holds) => ({ open: false, contains: (el) => el === box && holds });
    const ui = { view: {}, advanced: fold(focus === 'server-url'), assistant: fold(focus === 'ai-on'), [focus]: box };
    const scrolled = [];
    box.scrollIntoView = (o) => scrolled.push(o.behavior);
    const opened = { state: {}, $: (id) => ui[id], showScreen: () => {}, openKeyForm: () => {}, matchMedia: () => ({ matches: true }) };
    vm.runInNewContext(extractFunction('openSettings'), opened);
    opened.openSettings(focus);
    assert.deepEqual([box.focused, ui.advanced.open, ui.assistant.open], [true, focus === 'server-url', focus === 'ai-on'], focus);
    // It scrolls to the box as the panel's other scrolling does (scrollBehavior): not smoothly with reduced motion.
    assert.deepEqual(scrolled, ['auto'], focus);
  }
});

// PR #65 round 4: local tab ids are scoped to one browser/extension session. Evaluate the
// actual store declarations as well as persistence functions so every read/write path is gated.
function tabRecordsHarness(localData = {}, sessionData = {}, locks) {
  const clone = (value) => value === undefined ? undefined : structuredClone(value);
  const area = (data) => ({
    get: async (key) => clone(key == null ? data : Object.fromEntries((Array.isArray(key) ? key : [key]).map((k) => [k, data[k]]))),
    set: async (values) => Object.assign(data, clone(values)),
    remove: async (keys) => { for (const key of Array.isArray(keys) ? keys : [keys]) delete data[key]; },
    getKeys: async () => Object.keys(data),
  });
  if (!locks) {
    let queue = Promise.resolve();
    locks = { request: (name, task) => { const result = queue.then(task); queue = result.catch(() => {}); return result; } };
  }
  const state = { tab: { id: 7 }, agentKeys: new Map(), doneActions: new Set() };
  let intakeId = 'A';
  const context = { state, inExtension: true, memory: {}, chrome: { storage: { local: area(localData), session: area(sessionData) } },
    navigator: { locks }, crypto, usage: { currentSession: () => ({ intakeId }) } };
  vm.createContext(context);
  vm.runInContext(SIDEPANEL.slice(SIDEPANEL.includes('const TAB_RECORDS_SESSION_KEY') ? SIDEPANEL.indexOf('const TAB_RECORDS_SESSION_KEY') : SIDEPANEL.indexOf('const AGENT_KEYS_KEY'), SIDEPANEL.indexOf('function persistAgentKeys('))
    + '\nconst doneRestored = new Set();\n'
    + ['persistAgentKeys', 'persistGuardedEdits', 'restoreAgentKeys', 'persistDoneActions', 'persistUnitForms', 'restoreDoneActions', 'clearAgentKeys', 'pruneAgentRecords'].map(extractFunction).join('\n')
    + '\nglobalThis.stores = { agentKeysStore, doneActionsStore, unitFormsStore };', context);
  return { context, state, localData, sessionData, locks, setIntake: (id) => { intakeId = id; } };
}

// The last Auto-advance choice before kit execution is the effective switch, including a
// change while list verification or AI retirement was pending. AI approval remains a hold.
test('manual and automatic fills log the Auto-advance switch used after async preparation', async () => {
  for (const auto of [false, true]) for (const waitAt of ['pickListItem', 'retireAiOrigins']) for (const enabled of [false, true]) {
    const t = fillHarness({ carrier: { id: 'amwins', advance: amwins.advance, layoutSteps: amwins.layoutSteps } });
    const start = SIDEPANEL.indexOf('const fillOptions =');
    vm.runInContext(SIDEPANEL.slice(start, SIDEPANEL.indexOf('\n});', start) + 4) + `\n${extractFunction('unitNameFor')}\n${extractFunction('givenEarlier')}\nglobalThis.fillOptions = fillOptions;`, t.context);
    t.ui['auto-advance'].checked = !enabled;
    t.context[waitAt] = async () => { await Promise.resolve(); t.ui['auto-advance'].checked = enabled; };
    const run = auto ? t.context.autoFill('/quote-A') : t.context.fillPage();
    await t.started;
    assert.equal(!!t.seen.options.advance, enabled, `${auto}/${waitAt}: latest setting controls the kit`);
    t.release(t.results);
    await run;
    assert.equal(t.seen.logged.find((e) => e.type === 'fill_run').settings.autoAdvance, enabled);
  }
  const t = fillHarness({ carrier: { id: 'amwins', advance: /Continue/ } });
  const start = SIDEPANEL.indexOf('const fillOptions =');
  vm.runInContext(SIDEPANEL.slice(start, SIDEPANEL.indexOf('\n});', start) + 4) + `\n${extractFunction('unitNameFor')}\n${extractFunction('givenEarlier')}\nglobalThis.fillOptions = fillOptions;`, t.context);
  t.context.pendingAi = () => [{ approved: false }];
  const run = t.context.fillPage();
  await t.started;
  assert.equal(t.seen.options.advance, null, 'the enabled switch cannot bypass the pending AI approval hold');
  t.release(t.results);
  await run;
  assert.equal(t.seen.logged.find((e) => e.type === 'fill_run').settings.autoAdvance, true, 'telemetry records the switch; approval still gates continuation');
});

// The developer recording (docs/developer-recording.md): the kit says what it waits for and does
// only while a recording runs on the tab in front, and never once it is stopping; the switch is
// never logged.
test('a fill asks the kit to trace only while a recording runs on its tab, and never logs it', async () => {
  for (const [recording, traced] of [[{ tabId: 7, stopping: false }, true], [{ tabId: 8, stopping: false }, false], [{ tabId: 7, stopping: true }, false], [null, false]]) {
    const t = fillHarness({ carrier: { id: 'amwins', advance: /Continue/ } });
    const start = SIDEPANEL.indexOf('const fillOptions =');
    vm.runInContext(SIDEPANEL.slice(start, SIDEPANEL.indexOf('\n});', start) + 4) + `\n${extractFunction('unitNameFor')}\n${extractFunction('givenEarlier')}\nglobalThis.fillOptions = fillOptions;`, t.context);
    t.context.state.recording = recording;
    const run = t.context.fillPage();
    await t.started;
    assert.equal(t.seen.options.trace === true, traced, JSON.stringify(recording));
    if (!traced) assert.ok(!('trace' in t.seen.options));
    t.release(t.results);
    await run;
    assert.ok(!JSON.stringify(t.seen.logged).includes('"trace"'), 'not in the usage log');
  }
});

// Check answers before Continue: the switch reaches the kit as `hold`, Looks right's receipt as
// `confirmed` (with nothing replaced), and the switch is never in the usage log (the server takes
// exactly the four filling switches).
test('Check answers before Continue reaches the kit as hold and is never logged', async () => {
  const t = fillHarness({ carrier: { id: 'amwins', advance: /Continue/ } });
  const start = SIDEPANEL.indexOf('const fillOptions =');
  vm.runInContext(SIDEPANEL.slice(start, SIDEPANEL.indexOf('\n});', start) + 4) + `\n${extractFunction('unitNameFor')}\n${extractFunction('givenEarlier')}\nglobalThis.fillOptions = fillOptions;`, t.context);
  t.ui['check-continue'] = { checked: true };
  t.ui.overwrite.checked = true;
  let run = t.context.fillPage();
  await t.started;
  assert.equal(t.seen.options.hold, true);
  assert.equal(t.seen.options.confirmed, null);
  assert.equal(t.seen.options.overwrite, true, 'a plain manual fill keeps the overwrite switch');
  t.release(t.results);
  await run;
  const run1 = t.seen.logged.find((e) => e.type === 'fill_run');
  assert.deepEqual(Object.keys(run1.settings).sort(), ['autoAdvance', 'autoFollowUps', 'autoPages', 'overwrite']);
  // Looks right.
  run = t.context.fillPage({ confirmed: 'r1-seen' });
  await run;
  assert.equal(t.seen.options.confirmed, 'r1-seen');
  assert.equal(t.seen.options.overwrite, false, 'Looks right replaces nothing');
  assert.equal(t.seen.options.hold, true);
});

// Bitwarden comparison (2026-10-22): a fill went on with the page it was asked for while the panel
// prepared (the list pick, the recorder, the AI retirement), whatever the tab showed by then. The
// tab's page is read again just before the kit is asked, and the kit checks it as it starts.
test('a fill whose page moved on before it began fills nothing, and only the agent\'s own says so', async () => {
  for (const auto of [false, 'page']) {
    const t = fillHarness();
    let kitCalls = 0;
    t.context.runKit = async () => { kitCalls++; return []; };
    t.context.chrome = { tabs: { get: async (id) => ({ id, url: 'https://carrier.test/quote-B' }) } };
    // The page in front, waiting while this fill ran (state.pagePending): its fill once this one is over.
    const pending = [];
    t.context.runPendingPage = () => pending.push(t.state.filling);
    await t.context.fillPage({ auto });
    assert.equal(kitCalls, 0, 'the kit is not asked to fill');
    assert.deepEqual(t.seen.problems.map((p) => p.text), auto ? [] : ['The page changed before the fill began. Nothing was filled or clicked; fill the page in front.']);
    // Logged only for the agent's own fill: an automatic one's is routine (a Continue just left the page).
    assert.deepEqual(t.seen.logged.filter((e) => e.type === 'fill_error').map((e) => e.error), auto ? [] : ['page moved before the fill began']);
    assert.deepEqual([t.state.filling, t.state.layoutReadyTabs.size, t.state.autoPaused], [false, 0, false], 'automatic filling goes on for the page in front');
    assert.deepEqual(pending, [false], 'the waiting page is filled, after this fill');
  }
  // The kit found another page as it began (pagekit `pageMoved`): nothing is remembered from it.
  const u = fillHarness();
  const start = SIDEPANEL.indexOf('const fillOptions =');
  vm.runInContext(SIDEPANEL.slice(start, SIDEPANEL.indexOf('\n});', start) + 4) + `\n${extractFunction('unitNameFor')}\n${extractFunction('givenEarlier')}\nglobalThis.fillOptions = fillOptions;`, u.context);
  u.context.chrome = { tabs: { get: async (id) => ({ id, url: 'https://carrier.test/quote-A' }) } };
  const run = u.context.fillPage();
  await u.started;
  assert.equal(u.seen.options.expectPage, '/quote-A', 'the kit is told the page');
  u.release([{ frameId: 0, result: { ...u.results[0].result, pageMoved: '/quote-B' } }]);
  await run;
  assert.deepEqual([u.seen.rendered, u.state.layoutReadyTabs.size, u.seen.problems.length], [0, 0, 1]);
  assert.match(extractFunction('autoFill'), /if \(await pageMoved\(ctx\)\) \{ moved = true; notePageMoved\(ctx\); return; \}[\s\S]{0,700}expectPage: ctx\.page[\s\S]{0,800}if \(results\.some\(\(r\) => r\.result\?\.pageMoved\) \|\| results\.some\(\(r\) => r\.frameId === 0 && r\.result == null\)\) \{ moved = true; notePageMoved\(ctx\); return; \}/);
  // autoFill too: once it is over, the page in front gets its stop card or its own fill.
  // (runPendingPage then runs from every end of a fill, whichever tab is in front: FLOW-07.)
  assert.match(extractFunction('autoFill'), /finally \{[\s\S]{0,1300}if \(moved && fillCurrent\(ctx\) && stopNoteFor\([^\n]*\) showStopPage\(\);\s+runPendingPage\(ctx\);\n[^\n]*\n\s+resumeHeldFill\(\);\n\s+\}/);
});

// Review 2026-10-22: rows a follow-up fill added had no source or group, so a worked-out answer or
// one from the agent's correction showed as the intake's, and grouped boxes as one row each.
test('a follow-up fill lists its answers with their sources and groups, as the report does', () => {
  const context = { state: { intake: { agentEdited: ['owner.first'] } } };
  vm.runInNewContext(['answerSources', 'groupRows'].map(extractFunction).join('\n'), context);
  const plan = [{ id: 's1', from: ['owner.first', 'owner.last'] }, { id: 'g1', group: 'Symbols', value: true }, { id: 'g2', group: 'Symbols', value: false }, { id: 'p1' }];
  const { fromOf, groupOf, ticks, editedBy } = context.answerSources(plan);
  assert.deepEqual([[...fromOf.keys()], [...groupOf.keys()], [...ticks]], [['s1'], ['g1', 'g2'], ['g1']]);
  assert.deepEqual([editedBy('x.y', fromOf.get('s1')), editedBy('x.y'), editedBy('owner.first')], [true, false, true]);
  const rows = context.groupRows([{ label: 'Name', answer: true }, { label: '1', group: 'Symbols', stepId: 'g1', answer: true, standard: true }, { label: '2', group: 'Symbols', stepId: 'g2', answer: false, standard: true }], ticks);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), [{ label: 'Name', answer: true },
    { label: 'Symbols', grouped: 'Symbols', ticked: ['1'], standard: true, answer: true, value: '1' }]);
  // Each a row of the report shown (answerOf), drawn at the end of its list, marked new (appendRows).
  assert.match(extractFunction('autoFill'), /answerSources\(plan\)[\s\S]{0,600}groupRows\(added\.map[\s\S]{0,600}appendRows\(\[\.\.\.answers, /);
  assert.match(extractFunction('appendRows'), /const recs = rows\.map\(\(row\) => answerOf\(\{ \.\.\.row, fresh: true \}\)\);\s+entry\.list = \[\.\.\.\(entry\.list \?\? \[\]\), \.\.\.recs\];/);
  assert.match(extractFunction('renderReport'), /answerSources\(ctx\.plan\)[\s\S]{0,40}const doneRows = groupRows\(\[/);
});

test('answerSource quotes the real intake fields for edited derived rows instead of synthetic carrier paths', () => {
  const context = {
    state: { intake: { record: { applicant: { dot: '1234567' }, drivers: [{ dob: '04/29/1971' }] } } },
    SOURCE: MESSAGES.SOURCE,
    fieldInfo,
    get: (obj, path) => path.replace(/\[(\d+)\]/g, '.$1').split('.').reduce((a, k) => (a == null ? undefined : a[k]), obj),
    pdfAvailable: () => false,
    sourcePlace: () => null,
    pdfPageSaid: () => null,
  };
  vm.runInNewContext(extractFunction('answerSource'), context);

  const editedDerived = context.answerSource({ kind: 'edited', path: 'amwins.q15', from: ['drivers[0].dob'], value: '04/29/1971' });
  assert.equal(editedDerived.title, null, 'the row\'s Your edit tag says it: the open row doesn\'t again');
  assert.equal(editedDerived.quote, `${fieldInfo('drivers[0].dob').label}: 04/29/1971`);
  assert.doesNotMatch(editedDerived.quote, /amwins\.q15|not on the intake/);

  const editedDirect = context.answerSource({ kind: 'edited', path: 'applicant.dot', value: '1234567' });
  assert.equal(editedDirect.quote, `${fieldInfo('applicant.dot').label}: 1234567`);

  const syntheticOnly = context.answerSource({ kind: 'edited', path: 'amwins.q15', value: '04/29/1971' });
  assert.equal(syntheticOnly.quote, MESSAGES.SOURCE.answer('04/29/1971'));
  assert.doesNotMatch(syntheticOnly.quote, /amwins\.q15|not on the intake/);
});

// Audit 2026-10-10: Stop while the panel still prepared (recorder, AI retirement) was lost and the
// fill ran. The kit isn't asked to fill, the pause holds, and the report says so.
test('Stop pressed before the kit is asked to fill means no fill at all', async () => {
  const t = fillHarness({ carrier: { id: 'amwins', advance: /Continue/ } });
  let kitCalls = 0;
  t.context.runKit = async () => { kitCalls++; return []; };
  t.context.retireAiOrigins = async () => { t.state.fillingFor.stopping = true; };
  await t.context.fillPage();
  assert.equal(kitCalls, 0);
  assert.equal(t.state.autoPaused, true, "automatic filling stays paused");
  assert.deepEqual(t.seen.problems.map((p) => p.text), ['You stopped the fill. Nothing was filled or clicked.']);
  assert.equal(t.state.filling, false);
  // The fill's run id goes to the kit, so a Stop that reaches a frame first still counts.
  const u = fillHarness({ carrier: { id: 'amwins', advance: /Continue/ } });
  const start = SIDEPANEL.indexOf('const fillOptions =');
  vm.runInContext(SIDEPANEL.slice(start, SIDEPANEL.indexOf('\n});', start) + 4) + `\n${extractFunction('unitNameFor')}\n${extractFunction('givenEarlier')}\nglobalThis.fillOptions = fillOptions;`, u.context);
  const run = u.context.fillPage();
  await u.started;
  assert.match(u.seen.options.run, /^[0-9a-f-]{36}$/);
  u.release(u.results);
  await run;
});

// The dock before a fill: what the fill will and won't do here. Continue is said to be clicked for
// the agent only while that setting is on and the carrier has an advance pattern.
function dockHarness({ carrier, switches = {}, background = false, issue = null, url = 'Quote', step = null, extra = {} } = {}) {
  const ui = { 'auto-advance': { checked: true }, 'check-continue': { checked: false }, 'auto-followups': { checked: true }, report: { querySelector: () => null }, ...switches };
  const state = { intake: { warnings: [], done: [] }, view: 'page', tab: { id: 7, url, carrier, background }, tabSteps: new Map(step ? [[7, step]] : []), autoPages: new Set(), aiDocks: new Map(), filling: false, fillingFor: null };
  const context = { state, $: (id) => ui[id], inExtension: true, pageOf: (u) => u, onQuotePage: () => true, showReport: () => null, quoteProgress: () => null,
    ratersFor, productOf, stateIssue: () => issue, pendingAi: () => [], ...extra };
  vm.runInNewContext(['dockFor', 'continueSaid'].map(extractFunction).join('\n'), context);
  return { dock: () => context.dockFor(), ui, state };
}

// Agents' own defaults: while the quote's question waits, Fill this page is held. On the page's
// answers the question's card is above the dock; on the intake's checks it isn't drawn, so the dock
// opens it (Show the question) instead of a held Fill with nothing above it.
test('the defaults hold opens the quote\'s question from the intake\'s checks, and holds Fill under it', () => {
  const held = (view) => {
    const h = dockHarness({ carrier: { name: 'AmWINS' }, extra: { defaultsHold: () => true } });
    h.state.view = view;
    return h.dock();
  };
  const page = held('page');
  assert.deepEqual([page.phase, page.title, page.button, page.disabled], ['hold', 'Answer the question above', 'fill', true]);
  const check = held('check');
  assert.deepEqual([check.phase, check.title, check.button, check.label, !!check.disabled], ['hold', 'Whose defaults does this quote take?', 'dock-defaults', 'Show the question', false]);
  // The dock's button opens the page's answers, where the card is.
  assert.match(SIDEPANEL, /defaults: \(\) => setView\('page'\),/);
});

// Answered, the page in front is filled as on opening when no fill has answered it yet and Fill
// pages when they open is on; never while still held, with that switch off, or over a page filled.
// Only the page whose opening fill the question held fills after it, once, for the same intake: never
// a page nothing was waiting on, such as the last client's quote left in front when a new intake loads.
// Audit 2026-11-07, FLOW-16: the tab's quote-state hold keeps a page's opening fill the same way, and
// "<state> is right" fills it; one that lifted while something went in (a fill, a pick from a row,
// an AI answer) fills as that ends.
test('after a hold lifts, the page whose opening fill it held fills as on opening, once', () => {
  const intake = {};
  const run = ({ held = { key: 'key', intake }, hold = false, stateHeld = false, autoPages = true, report = false, filling = false, front = 'key', now = intake, twice = false } = {}) => {
    const fills = [];
    const state = { intake: now, filling, tab: { id: 7, url: 'Quote', carrier: { name: 'AmWINS' } }, reports: new Map(report ? [['key', {}]] : []), switches: { autoPages } };
    const context = { state, heldFill: held, $: () => null, defaultsHold: () => hold, stateIssue: () => (stateHeld ? { picked: 'Texas' } : null), onQuotePage: () => true, currentReportKey: () => front, fillPage: (o) => fills.push(o) };
    vm.runInNewContext(extractFunction('resumeHeldFill'), context);
    context.resumeHeldFill();
    if (twice) context.resumeHeldFill();
    return { fills: JSON.parse(JSON.stringify(fills)), kept: context.heldFill, context };
  };
  assert.deepEqual(run().fills, [{ auto: 'page' }]);
  assert.deepEqual(run({ twice: true }).fills, [{ auto: 'page' }], 'once');
  assert.deepEqual(run({ held: null }).fills, [], 'no fill waited on a hold: the page in front is not filled');
  assert.deepEqual(run({ now: {} }).fills, [], 'held for another intake');
  assert.deepEqual(run({ front: 'other' }).fills, [], 'another page in front');
  assert.deepEqual(run({ report: true }).fills, [], 'a page filled since keeps its answers');
  for (const still of [run({ hold: true }), run({ stateHeld: true })]) {
    assert.deepEqual(still.fills, []);
    assert.ok(still.kept, 'still held (the defaults question, or the quote state): kept for the hold to lift');
  }
  assert.deepEqual(run({ autoPages: false }).fills, []);
  // Something going in as the hold lifted: kept, and filled once that ends.
  const busy = run({ filling: true });
  assert.deepEqual([busy.fills, !!busy.kept], [[], true]);
  busy.context.state.filling = false;
  busy.context.resumeHeldFill();
  assert.equal(busy.context.heldFill, null);
  // Recorded only by a page's own opening fill a hold stopped: the quote state's, the question's.
  const fillPage = extractFunction('fillPage');
  assert.match(fillPage, /if \(state\.intake && stateIssue\(\)\) \{\n\s*if \(auto === 'page'\) heldFill = \{ key: currentReportKey\(\), intake: state\.intake \};/);
  assert.match(fillPage, /if \(state\.intake && defaultsHold\(\)\) \{\s*\/\/[^\n]*\n\s*if \(auto === 'page'\) heldFill = \{ key: currentReportKey\(\), intake: state\.intake \};/);
  assert.match(SIDEPANEL, /onDefaultsAnswer\(async \(choice\) => \{ await answerDefaults\(choice\); logSettings\('changed', 'defaults'\); renderSteps\(\); resumeHeldFill\(\); \}\);/);
  // The developer hiding the feature lifts the hold too: the held page fills as in the store build.
  assert.match(SIDEPANEL, /defaultsShown: async \(on\) => \{ await setDefaultsShown\(on\); renderSteps\(\); resumeHeldFill\(\); \}/);
  // "<state> is right" fills it; the dock's Fill anyway fills the page as the agent's, as before.
  assert.match(extractFunction('showStateNote'), /\{ label: `\$\{picked\} is right`, className: 'tinted', onClick: \(\) => \{ dismissState\(\); resumeHeldFill\(\); \} \}/);
  assert.doesNotMatch(extractFunction('dismissState'), /resumeHeldFill/);
  // Tried as each thing that goes in ends: a fill, an automatic one, a pick from a row, an AI answer.
  assert.match(fillPage, /\} finally \{[\s\S]*?state\.filling = false;[\s\S]*?resumeHeldFill\(\);\n\s*\}/);
  assert.match(extractFunction('autoFill'), /\} finally \{[\s\S]*?state\.filling = false;[\s\S]*?resumeHeldFill\(\);\n\s*\}/);
  assert.match(extractFunction('agentAnswer'), /state\.filling = false; \}\n\s*if \(button\) button\.disabled = false;\n[^\n]*\n\s*resumeHeldFill\(\);/);
  assert.match(extractFunction('applyAi'), /state\.filling = false; \}\n[^\n]*\n\s*resumeHeldFill\(\);/);
});

test('the fill hint says Continue is clicked for the agent only while that setting is on and the carrier has an advance pattern', () => {
  const geico = { name: 'GEICO', advance: { text: 'Next' }, unitLists: {} };
  const prog = { name: 'Progressive', advance: { text: 'Continue' } };
  const plain = { name: 'Plain' };
  const sub = (o) => dockHarness(o).dock().sub;
  assert.equal(sub({ carrier: geico }), 'Adds missing vehicles, trailers and drivers, and clicks Next up to Quote & Coverages. Never submits or binds.');
  assert.equal(sub({ carrier: prog }), 'Clicks Continue once nothing is left for you. Never submits or binds.');
  // A page the carrier's advance doesn't list (audit ENG-01): Continue is the agent's.
  const listed = { ...prog, advance: { text: 'Continue', pages: ['Quote'] } };
  assert.equal(sub({ carrier: listed }), 'Clicks Continue once nothing is left for you. Never submits or binds.');
  assert.equal(sub({ carrier: listed, url: 'PaymentDetails' }), 'Fills what it can. This page isn’t one the extension continues on: Continue is yours.');
  for (const carrier of [geico, prog]) assert.equal(sub({ carrier, switches: { 'auto-advance': { checked: false } } }), 'Nothing is submitted. Review, then click Next yourself.');
  assert.equal(sub({ carrier: plain }), 'Nothing is submitted. Review, then click Next yourself.');
  assert.equal(sub({ carrier: prog, background: true }), 'Fills the quote tab in the background. Go back to it to review.');
  const ready = dockHarness({ carrier: prog }).dock();
  assert.deepEqual([ready.phase, ready.button, ready.label], ['ready', 'fill', 'Fill this page']);
  // The hint follows the switch: renderSite redraws the steps, and with them the dock, before the
  // switch is saved (settingsActs, which Settings' switch asks: settings-view.jsx).
  const t = settingsActsHarness();
  let saved;
  t.context.usage.saveSettings = (patch) => { t.calls.push(['save', { ...patch }]); return new Promise((resolve) => { saved = resolve; }); };
  const switching = t.acts.switch('autoAdvance', false);
  assert.equal(t.state.switches.autoAdvance, false, 'what Settings draws follows it at once');
  assert.deepEqual(t.calls, [['save', { autoAdvance: false }], ['renderSite']], 'the hint follows the switch');
  saved();
  return switching.then(() => {
    assert.deepEqual(t.calls.at(-1), ['logSettings', 'changed', 'autoAdvance']);
    assert.match(extractFunction('renderSite').split('\nfunction ')[0], /renderSteps\(\);\s*\}$/);
    assert.match(extractFunction('renderSteps').split('\nfunction ')[0], /renderDock\(\);\s*\}$/);
  });
});

// Review of PR #282: a filling switch read with no saved value and no box is its default as Settings
// draws it, so Let me look first stays on and Replace answers off; every read goes through switchOn.
test('a filling switch with no value reads as its default: Let me look first on, Replace answers off', () => {
  const context = { state: { switches: {} }, $: () => null };
  vm.runInNewContext(extractFunction('switchOn').split('\nfunction ')[0], context);
  assert.equal(context.switchOn('checkBeforeContinue', 'check-continue'), true);
  assert.equal(context.switchOn('overwrite', 'overwrite'), false);
  for (const name of ['autoPages', 'autoFollowUps', 'autoAdvance', 'finishSound']) assert.equal(context.switchOn(name, name), true, name);
  context.state.switches = { checkBeforeContinue: false, overwrite: true };
  assert.equal(context.switchOn('checkBeforeContinue', 'check-continue'), false, 'the saved value wins');
  assert.equal(context.switchOn('overwrite', 'overwrite'), true);
  const start = SIDEPANEL.indexOf('const fillOptions =');
  assert.match(SIDEPANEL.slice(start, SIDEPANEL.indexOf('\n});', start)), /hold: switchOn\('checkBeforeContinue', 'check-continue'\),/);
  assert.doesNotMatch(SIDEPANEL, /typeof switchOn/, 'no copies of switchOn inline');
  assert.doesNotMatch(SIDEPANEL, /switchOn\('\w+', '[\w-]+', /, 'no call site picks its own default');
});

// What Settings' switches, boxes and usage buttons ask the panel to do (settingsActs), in a vm with
// the calls recorded.
function settingsActsHarness() {
  const calls = [];
  const state = { switches: { autoPages: true, autoFollowUps: true, autoAdvance: true, checkBeforeContinue: true, overwrite: false, finishSound: true }, usageNote: '' };
  const record = (name) => (...args) => { calls.push([name, ...args]); };
  const context = { state, calls, confirm: () => true,
    usage: { saveSettings: async (patch) => { calls.push(['save', { ...patch }]); }, settings: async () => ({}), count: async () => 3, exportLog: async () => 3, 
      // As usage-log.js: the question's mark (the count, and `seq`, the last event's number), and with
      // `expected`, deleted only while the mark is still that.
      seq: 7,
      logMark: async function () { return { n: await this.count(), seq: this.seq }; },
      clearLog: async function ({ expected } = {}) { if (expected !== undefined && (expected.n !== await this.count() || expected.seq !== this.seq)) return false; calls.push(['clearLog']); return true; } },
    logSettings: record('logSettings'), renderSite: record('renderSite'), renderSteps: record('renderSteps'), uploadNow: record('uploadNow'), renderAiSettings: record('renderAiSettings'), renderUsage: record('renderUsage') };
  vm.runInNewContext(`${extractFunction('settingsActs')}\nvar acts = settingsActs();`, context);
  return { acts: context.acts, calls, state, context };
}

test('the panel opens no browser dialog: its questions are asked in the panel', () => {
  const files = [...fs.readdirSync('sidepanel/panel').filter((n) => /\.jsx?$/.test(n)).map((n) => `sidepanel/panel/${n}`),
    ...fs.readdirSync('sidepanel/panel/agent-defaults').map((n) => `sidepanel/panel/agent-defaults/${n}`), 'sidepanel/sidepanel.js'];
  const dialogs = files.filter((f) => /(^|[^.\w])(confirm|alert|prompt)\s*\(/m.test(fs.readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '')));
  assert.deepEqual(dialogs, []);
});

// Audit 2026-10-08: a panel edit set one field and only bumped the capture revision, so the
// radius typed as "Unlimited" kept its old 100 miles. The derived value follows the edit, its
// row on screen shows it, and both happen before the capture revision moves on.
// React PR 9 (2026-11-01): client details are said as data (renderSections, details-view.jsx draws
// them): the row is read from what the drawer says, its edit is the row's own.
test('editing a source field in the panel recomputes what derives from it and refreshes that row', async () => {
  const { get, set } = await import('../src/shared/record-paths.js');
  const { STATES } = await import('../src/util.js');
  const { parseEdit, rederive } = await import('../src/normalize.js');
  const record = { operations: { radius: '100', radiusMiles: 100 }, applicant: {} };
  const calls = [];
  const sandbox = {
    noNumberEdit: () => false,
    state: { intake: { record, warnings: [], done: [] }, detailsClosed: new Set(), showEmpty: false, details: null },
    get, set, parseEdit, rederive, fieldInfo, SECTIONS, sectionsOf: () => SECTIONS, partsOf: () => ({ unnamed: 'Unnamed business' }), STATES,
    intakeEdited: () => calls.push(['intakeEdited', record.operations.radiusMiles]), noteStaleFills: () => {},
    usage: { log: (e) => calls.push(['log', e.type, e.path]) },
    save: async () => { calls.push(['save']); stored = structuredClone(sandbox.state.intake); },
    claimsTextEdited: () => {}, reviewClaimsBox: () => {}, reviewDriverGender: () => {}, profileLater() {},
  };
  let stored = null;
  vm.createContext(sandbox);
  vm.runInContext(['checkShown', 'openFlags', 'renderSections', 'fieldRow', 'agentEdit', 'changedFromRead', 'followChecks'].map(extractFunction).join('\n'), sandbox);
  sandbox.renderSections();
  // A row as the drawer says it now, and the agent's edit of it (the box's change).
  const row = (path) => sandbox.state.details.sections.flatMap((s) => s.rows).find((r) => r.path === path);
  const edit = (path, value) => row(path).edit(value);
  await edit('operations.radius', 'Unlimited');
  assert.equal(record.operations.radius, 'Unlimited');
  assert.equal(record.operations.radiusMiles, null, 'the miles follow the edit');
  assert.deepEqual([row('operations.radiusMiles').value, row('operations.radiusMiles').empty], ['', false], 'the miles row on screen shows it, and stays shown though it emptied');
  assert.deepEqual(calls, [['intakeEdited', null], ['log', 'intake_edit', 'operations.radius'], ['save']], 'recomputed before the revision moves on; one edit logged');
  // The agent's own miles are theirs: nothing else is recomputed from them.
  calls.length = 0;
  await edit('operations.radiusMiles', '77');
  assert.equal(record.operations.radiusMiles, 77);
  assert.equal(record.operations.radius, 'Unlimited');
  assert.deepEqual(calls, [['intakeEdited', 77], ['log', 'intake_edit', 'operations.radiusMiles'], ['save']]);
  // Codex review on a7ee49e: the agent's miles stay theirs when the radius text is edited later.
  calls.length = 0;
  sandbox.renderSections();
  await edit('operations.radius', '100-500 miles');
  assert.equal(record.operations.radius, '100-500 miles');
  assert.equal(record.operations.radiusMiles, 77, 'the corrected miles are not recomputed');
  assert.equal(row('operations.radiusMiles').value, '77');
  assert.deepEqual(calls, [['intakeEdited', 77], ['log', 'intake_edit', 'operations.radius'], ['save']]);
  // Same for years in business corrected directly, then a year established edit.
  await edit('applicant.yearsInBusiness', '12');
  await edit('applicant.yearEstablished', '2020');
  assert.equal(record.applicant.yearEstablished, 2020);
  assert.equal(record.applicant.yearsInBusiness, 12, 'the corrected years are not recomputed');
  // Codex review on f49a270: the panel restarts (init() reads the saved intake back); the edits
  // were saved with it, so a later source edit still leaves the agent's miles alone.
  sandbox.state.intake = structuredClone(stored);
  sandbox.renderSections();
  await edit('operations.radius', '300 miles');
  assert.equal(sandbox.state.intake.record.operations.radius, '300 miles');
  assert.equal(sandbox.state.intake.record.operations.radiusMiles, 77, 'after a restart the corrected miles are still kept');
  assert.equal(stored.record.operations.radiusMiles, 77, 'and saved that way');
  sandbox.state.intake = { record, warnings: [], done: [] };
  // A new intake starts clean: its derived values follow their source again.
  assert.match(SIDEPANEL, /state\.intake = \{ \.\.\.result, fileName: file\.name, done: \[\], agentEdited: \[\], places, test, intakeId: summary\.intakeId, intakeRecord: JSON\.parse\(JSON\.stringify\(result\.record\)\) \};/, 'a loaded intake starts with no edits, the record as read kept');
  sandbox.renderSections();
  await edit('operations.radius', '250');
  assert.equal(record.operations.radiusMiles, 250, 'another intake: the miles follow the edit');
  assert.equal(row('operations.radiusMiles').value, '250');
});

// Audit 2026-11-07, UX-07: a correction in client details looked like an intake value afterwards,
// what the client wrote was gone, and undoing a typo meant retyping it from the PDF; 96 fields had no
// search. An edited row says so, with the intake's value and Restore; a box finds fields, and Your
// corrections lists only the agent's.
test('client details mark the agent\'s corrections, show the intake\'s value with Restore, and find fields', async () => {
  const { get, set } = await import('../src/shared/record-paths.js');
  const { STATES } = await import('../src/util.js');
  const { parseEdit, rederive } = await import('../src/normalize.js');
  const read = { operations: { radius: '100', radiusMiles: 100 }, applicant: { name: 'Acme Freight', yearEstablished: 2010, yearsInBusiness: 15 } };
  const record = structuredClone(read);
  const logged = [];
  const sandbox = {
    state: { intake: { record, intakeRecord: read, warnings: [], done: [], agentEdited: [] }, detailsClosed: new Set(['operations']), showEmpty: false, details: null, detailsQuery: '', detailsEditedOnly: false },
    get, set, parseEdit, rederive, fieldInfo, SECTIONS, sectionsOf: () => SECTIONS, partsOf: () => ({ unnamed: 'Unnamed business' }), STATES, flushSync: (fn) => fn(), noNumberEdit: () => false, renderWarnings() {},
    intakeEdited() {}, noteStaleFills() {}, usage: { log: (e) => logged.push([e.path, e.change]) }, save: async () => {},
    claimsTextEdited: () => {}, reviewClaimsBox: () => {}, reviewDriverGender: () => {}, profileLater() {},
  };
  vm.createContext(sandbox);
  vm.runInContext(['checkShown', 'openFlags', 'renderSections', 'fieldRow', 'restoreField', 'restoreNoNumber', 'agentEdit', 'changedFromRead', 'followChecks'].map(extractFunction).join('\n'), sandbox);
  sandbox.renderSections();
  const rows = () => JSON.parse(JSON.stringify(sandbox.state.details.sections.flatMap((s) => s.rows).filter((r) => r.path)));
  const live = () => sandbox.state.details.sections.flatMap((s) => s.rows).filter((r) => r.path);
  const row = (path) => live().find((r) => r.path === path);
  assert.deepEqual([row('operations.radius').edited, row('operations.radius').original, sandbox.state.details.edited], [false, undefined, null], 'nothing corrected: no mark, no Your corrections');

  await row('operations.radius').edit('Unlimited');
  sandbox.renderSections();
  assert.deepEqual([row('operations.radius').edited, row('operations.radius').original, record.operations.radiusMiles], [true, '100', null]);
  assert.equal(row('operations.radiusMiles').edited, false, 'a derived value that followed is not the agent\'s');
  // CodeRabbit on #480: the miles recomputed from the correction count as the agent's for the log
  // (agentDerived), until the correction is restored.
  assert.deepEqual([...sandbox.state.intake.agentDerived], ['operations.radiusMiles']);
  assert.equal(sandbox.state.details.edited, 'Your corrections (1)');
  // Restore: the intake's value back, no longer the agent's, the miles following it again.
  await row('operations.radius').restore();
  assert.deepEqual([record.operations.radius, record.operations.radiusMiles, [...sandbox.state.intake.agentEdited]], ['100', 100, []]);
  assert.deepEqual([...sandbox.state.intake.agentDerived], [], 'restored: the miles are the intake value again');
  assert.deepEqual([row('operations.radius').edited, row('operations.radius').original], [false, undefined]);
  assert.deepEqual(logged, [['operations.radius', 'changed'], ['operations.radius', 'restored']], 'logged as undone, without the value');
  // CodeRabbit on #480: years in business worked out again from the PDF's own year established, after
  // a claims box edit, is still the parser's: only a value the correction changed counts.
  const years = new Date().getFullYear() - 2010;
  read.applicant.yearsInBusiness = years;
  record.applicant.yearsInBusiness = years;
  await sandbox.agentEdit('claims.text', 'No losses', 'textarea');
  assert.equal(record.applicant.yearsInBusiness, years);
  assert.ok(!sandbox.state.intake.agentDerived.includes('applicant.yearsInBusiness'), JSON.stringify(sandbox.state.intake.agentDerived));
  await sandbox.restoreField('claims.text', undefined, 'textarea');
  logged.length = 2;
  // A field the intake left blank, corrected: its original is said as blank.
  await row('applicant.name').edit('');
  sandbox.renderSections();
  assert.equal(row('applicant.name').original, 'Acme Freight');
  sandbox.state.intake.agentEdited = ['applicant.fein'];
  set(record, 'applicant.fein', '12-3456789');
  sandbox.renderSections();
  assert.equal(row('applicant.fein').original, 'blank on the form');
  // An intake saved by an older build (no record as read): marked, but nothing to restore to.
  sandbox.state.intake.intakeRecord = undefined;
  sandbox.renderSections();
  assert.deepEqual([row('applicant.fein').edited, row('applicant.fein').restore], [true, undefined]);
  sandbox.state.intake.intakeRecord = read;

  // Find: by label, empty fields too, folded sections opened; nothing else listed.
  sandbox.state.details.search('radius');
  assert.deepEqual(rows().map((r) => [r.path, r.empty]), [['operations.radius', false], ['operations.radiusMiles', false]]);
  assert.equal(sandbox.state.details.sections[0].open, true, 'a folded section with a match is open');
  assert.equal(sandbox.state.details.toggle, null, 'no empty-fields button while finding');
  sandbox.state.details.fold('operations', false);
  assert.ok(sandbox.state.detailsClosed.has('operations') && sandbox.state.detailsClosed.size === 1, 'folding while finding leaves the drawer\'s folds as they were');
  sandbox.state.details.search('no such field');
  assert.deepEqual([rows().length, sandbox.state.details.nothing], [0, 'No field matches.']);
  sandbox.state.details.search('');
  // Your corrections: only the agent's.
  sandbox.state.details.editedToggle();
  assert.deepEqual(rows().map((r) => r.path), ['applicant.fein']);
  assert.equal(sandbox.state.details.editedOnly, true);
  sandbox.state.details.editedToggle();
  assert.ok(rows().length > 3, 'all of them again');
  // The intake keeps its record as read from the PDF, before any correction.
  assert.match(SIDEPANEL, /intakeRecord: JSON\.parse\(JSON\.stringify\(result\.record\)\)/);

  // CodeRabbit on #474: restoring the USDOT box put back the empty box but not the intake's "no
  // number". The intake said No (noDot, its note); the agent typed a number (rederive cleared both);
  // Restore brings both back. And an intake with a blank box, after the agent's typed No: Restore
  // takes the No and its note away again, the checks after it keeping their Looks right.
  const noDot = (applicant, warnings, done) => {
    const rec = { applicant: { ...applicant } };
    sandbox.state.intake = { record: rec, intakeRecord: { applicant: { ...applicant } }, warnings, done, agentEdited: ['applicant.dot'] };
    return rec;
  };
  const said = noDot({ dot: null, noDot: true }, [{ code: 'dot.none', path: 'applicant.dot', level: 'info', msg: 'x' }], []);
  said.applicant.dot = '1234567';
  said.applicant.noDot = null;
  sandbox.state.intake.warnings = [];
  await sandbox.restoreField('applicant.dot', null, 'text');
  assert.deepEqual(JSON.parse(JSON.stringify([said.applicant, sandbox.state.intake.warnings.map((w) => w.code), sandbox.state.intake.agentEdited])),
    [{ dot: null, noDot: true }, ['dot.none'], []]);
  const blank = noDot({ dot: null, noDot: null }, [{ code: 'dot.none', path: 'applicant.dot', level: 'info', msg: 'typed No' }, { code: 'mc.none', path: 'applicant.mc', level: 'info', msg: 'm' }], [1]);
  blank.applicant.noDot = true;
  await sandbox.restoreField('applicant.dot', null, 'text');
  assert.deepEqual(JSON.parse(JSON.stringify([blank.applicant.noDot, sandbox.state.intake.warnings.map((w) => w.code), sandbox.state.intake.done])), [null, ['mc.none'], [0]]);
});

for (const switchTo of ['tab', 'intake', 'entity', 'clear']) for (const transport of ['complete', 'failure']) {
  test(`guarded edits keep origin scope after ${switchTo} switch (${transport})`, async () => {
    const h = harness(), { state, context } = h;
    const originRecord = { applicant: { name: 'PRIVATE_CLIENT_TEXT' }, vehicles: [{}, {}] };
    const intake = { record: originRecord };
    const carrier = { id: 'progressive', practice: true, vehiclePages: ['AddVehicle'] };
    const originTab = { ...quoteTab(1), carrier };
    state.tab = originTab; state.intake = intake; state.active = { vehicles: 0 };
    state.agentKeys = new Map([['AddVehicle|v0', new Set(['existing-key'])]]);
    const originKeys = state.agentKeys;
    const choice = { key: 'planned-choice', label: 'Choice', controlKind: 'select', choice: 'No', autoOk: true };
    state.aiCache = new Map([['1\nAddVehicle', choice]]);
    let scope = 'origin-fingerprint';
    let records = [
      { scope, tabId: 1, page: 'AddVehicle|v0', keys: ['existing-key'] },
      { scope, tabId: 1, page: 'OtherPage', keys: ['other-page-key'] },
      { scope: 'other-fingerprint', tabId: 2, page: 'AddVehicle|v0', keys: ['other-client-key'] },
    ];
    let answerStarted, resolveAnswer, rejectAnswer, edited = false;
    const entered = new Promise(resolve => { answerStarted = resolve; });
    const pending = new Promise((resolve, reject) => { resolveAnswer = resolve; rejectAnswer = reject; });
    const frame = { frameId: 0, documentId: 'origin-document', result: JSON.stringify([originTab.url,
      [{ key: choice.key, label: choice.label, current: '' }]]) };
    const protectedItem = { key: 'agent-correction', label: 'PRIVATE_CARRIER_VALUE', ok: false, protected: true };
    const resultFrames = items => [{ ...frame, result: items }];
    let nextRecord = { applicant: {}, vehicles: [] }, nextFingerprint = 'replacement-fingerprint';
    h.ui['load-error'] = {};
    Object.assign(context, {
      crypto: { randomUUID }, assistContextKey, aiFingerprint: JSON.stringify, aiSafeText: String, doneRestored: new Set(),
      usage: { currentSession: () => scope ? { intakeId: scope } : null, log() {},
        startSession: fingerprint => { scope = fingerprint; return { intakeId: fingerprint }; } },
      agentKeysQueue: Promise.resolve(), agentKeysStore: { get: async () => structuredClone(records),
        set: async value => { records = structuredClone(value); } },
      doneActionsQueue: Promise.resolve(), doneActionsStore: { clear: async () => {} }, unitFormsStore: { clear: async () => {} },
      tellRecorder: async () => {}, persistAiPending: async () => {}, restoreAiPending: async () => {},
      aiRetiredSignatures: new Set(),
      runKit: async (tabId, c, func, args = []) => {
        assert.equal(tabId, 1, 'the apply continues observing its originating tab');
        if (/answerEdits/.test(String(func))) return resultFrames(edited ? [protectedItem] : []);
        if (/\.answer\(/.test(String(func))) { answerStarted(); return pending; }
        return [frame];
      },
      pruneAgentRecords: async () => [], testIntakes: { get: async () => [] }, logSettings: async () => {}, platformOf: () => ({ os: null, chrome: null }),
      profileTimer: null, logProfile: () => false,
      readIntakeFields: async () => ({ synthetic: true }), readIntakePlaces: async () => null, keepPdf: async () => {}, readIntake: () => ({ record: nextRecord, warnings: [] }),
      intakeSummary: async () => ({ intakeId: nextFingerprint }), pdfjs: {},
      cancelLayouts() {}, holdLayouts() {}, resetViews() {}, discardAiSuggestions() {}, uploadNow() {},
      store: { set: async () => {} }, render() {}, reviewClaimsBox() {}, reviewIntake() {}, verifyIntakeAddress() {}, refreshTab() {}, fillsHeld: async () => false,
    });
    const functions = ['aiActionCurrent', 'canonicalSnapshotMetadata', 'canonicalSnapshotFrame', 'canonicalSnapshots',
      'snapshotsEqual', 'snapshotFingerprint', 'snapshotHashMatches', 'aiSnapshotFields', 'aiSnapshotFieldMatches',
      'aiQuestionHash', 'aiLiveFieldHash', 'aiOriginRecord', 'aiAnswerOrigin', 'aiCurrentAnswerPresent', 'applyAi',
      'persistAgentKeys', 'restoreAgentKeys', 'clearAgentKeys', 'firstView', 'loadFile'];
    vm.runInNewContext(functions.map(extractFunction).join('\n') + LAYOUT_STUB, context);
    const ctx = { tabId: 1, page: 'AddVehicle', tabUrl: originTab.url, intake, carrier,
      contextKey: assistContextKey(originRecord, state.active, carrier.id), snapshots: [frame] };
    const apply = context.applyAi([choice], ctx, 'auto');
    await entered;
    if (switchTo === 'tab') {
      context.carrierForUrl = () => carrier;
      h.setActiveTab(quoteTab(2));
      await h.refreshTab();
      assert.equal(state.tabSessions.get(1).agentKeys, originKeys, 'the original tab was snapshotted before the edit arrived');
    } else if (switchTo === 'intake') {
      await context.loadFile({ name: 'synthetic.pdf', arrayBuffer: async () => new ArrayBuffer(0) });
    } else if (switchTo === 'entity') state.active = { vehicles: 1 };
    else { state.intake = null; scope = null; await context.clearAgentKeys('origin-fingerprint'); }
    edited = true;
    if (transport === 'failure') rejectAnswer(new Error('Answer transport unavailable'));
    else resolveAnswer(resultFrames([{ key: choice.key, label: choice.label, ok: true, shown: 'No' }, protectedItem]));
    await apply;
    await context.agentKeysQueue;
    if (switchTo === 'clear') {
      assert.deepEqual(records, [{ scope: 'other-fingerprint', tabId: 2, page: 'AddVehicle|v0', keys: ['other-client-key'] }], 'Clear deletes only the origin and prevents its late apply from recreating records');
      assert.equal(originKeys.get('AddVehicle|v0').has('agent-correction'), false);
      return;
    }
    const saved = records.find(x => x.scope === 'origin-fingerprint' && x.tabId === 1 && x.page === 'AddVehicle|v0');
    assert.ok(saved?.keys.includes('agent-correction'), 'the trusted key is durable in its originating intake/tab/entity');
    assert.ok(saved.keys.includes('existing-key'), 'a late edit merges with earlier origin protection');
    assert.ok(records.some(x => x.page === 'OtherPage' && x.keys.includes('other-page-key')), 'other origin pages survive');
    assert.ok(records.some(x => x.scope === 'other-fingerprint' && x.keys.includes('other-client-key')), 'another intake is untouched');
    assert.equal(JSON.stringify(records).includes('PRIVATE'), false, 'durable records contain keys, never labels, values or client text');
    if (switchTo === 'tab') {
      assert.equal(state.agentKeys.get('AddVehicle|v0')?.has('agent-correction') ?? false, false, 'the newly followed tab is untouched');
      h.setActiveTab(quoteTab(1)); await h.refreshTab();
      assert.ok(state.agentKeys.get('AddVehicle|v0').has('agent-correction'), 'returning to the origin restores its late edit');
    } else if (switchTo === 'entity') {
      assert.equal(state.agentKeys.has('AddVehicle|v1'), false, 'the next vehicle never inherits the correction');
    } else assert.equal(state.agentKeys.size, 0, 'the replacement intake stays untouched');
    if (switchTo === 'intake') {
      nextRecord = originRecord; nextFingerprint = 'origin-fingerprint';
      await context.loadFile({ name: 'origin.pdf', arrayBuffer: async () => new ArrayBuffer(0) });
    }
    // A panel reload can recover the protection using only its original opaque scope.
    scope = 'origin-fingerprint'; state.tab = originTab; state.active = { vehicles: 0 }; state.agentKeys = new Map();
    await context.restoreAgentKeys(1);
    assert.deepEqual([...state.agentKeys.get('AddVehicle|v0')].sort(), ['agent-correction', 'existing-key']);
    assert.deepEqual(Object.keys(saved).sort(), ['keys', 'page', 'scope', 'tabId']);
  });
}


for (const failAt of ['first-guard-read', 'second-guard-read', 'answer-transport']) {
  test(`AI dispatch holds reflect actual sends on ${failAt} failure`, async () => {
    const record = {}, intake = { record }, url = 'https://example.test/quote';
    const choices = ['first', 'second'].map(key => ({ key, label: key, controlKind: 'radio', choice: 'No', autoOk: true }));
    const pre = [{ frameId: 0, documentId: 'doc', result: JSON.stringify(['Quote', choices.map(x => ({ key: x.key, label: x.label, current: '' }))]) }];
    const state = { filling: false, intake, active: {}, tab: { id: 1, url }, agentKeys: new Map(), filled: new Map(),
      aiCache: new Map(choices.map(x => [[1, '/quote', DEFAULT_MODEL, POLICY_VERSION, 'context', x.key, JSON.stringify(url)].join('\n'), x])) };
    const ctx = { tabId: 1, page: '/quote', tabUrl: url, intake, carrier: { practice: true },
      contextKey: assistContextKey(record, state.active), snapshots: pre };
    let stored = [], sends = 0, reads = 0, sawPrepared = false;
    const context = { state, crypto: { randomUUID }, assistContextKey, aiFingerprint: JSON.stringify, aiSafeText: String,
      DEFAULT_MODEL, POLICY_VERSION, pageOf: value => new URL(value).pathname,
      usage: { currentSession: () => ({ intakeId: 'A' }) }, aiPersistQueue: Promise.resolve(), aiRetiredSignatures: new Set(),
      aiPendingStore: { get: async () => stored, set: async value => { stored = value; } }, tellRecorder: async () => {},
      runKit: async (tabId, carrier, func, args) => {
        if (/answerEdits/.test(String(func))) {
          if (args[0] === 'read') {
            reads++; sawPrepared = stored.length === 2;
            if (reads === (failAt === 'first-guard-read' ? 1 : 2)) throw new Error('Guard transport unavailable');
          }
          return pre.map(frame => ({ ...frame, result: [] }));
        }
        if (/\.answer\(/.test(String(func))) {
          sends++;
          if (failAt === 'answer-transport') throw new Error('Answer transport unavailable');
          return [{ ...pre[0], result: [{ key: 'first', label: 'first', ok: true, shown: 'No' }] }];
        }
        return pre;
      } };
    vm.runInNewContext(DISPATCH_HELPERS, context);
    assert.equal(await context.applyAi(choices, ctx, 'auto'), false);
    assert.equal(sawPrepared, true, 'conservative holds exist before the guard read');
    assert.equal(sends, failAt === 'first-guard-read' ? 0 : 1);
    const count = failAt === 'first-guard-read' ? 0 : 2;
    assert.equal(stored.length, count, 'unsent preparation clears; ambiguous partial dispatch stays held');
    assert.equal(context.pendingAi(1, '/quote').length, count);
    assert.match(choices[0].error, failAt === 'first-guard-read' ? /couldn't reach/ : /sent but could not be confirmed/);
    state.aiCache.clear();
    await context.restoreAiPending();
    assert.equal(context.pendingAi(1, '/quote').length, count, 'reload preserves only actual-dispatch holds');
  });
}

// PR63 origin writes and PR65 scoped Clear share the nonce-gated production stores. A Clear
// while a write awaits storage must invalidate only the cleared intake, including later edits.
for (const clearedScope of ['A', 'B']) test(`Clear ${clearedScope} ${clearedScope === 'A' ? 'cancels' : 'preserves'} an in-flight guarded edit for intake A`, async () => {
  const t = tabRecordsHarness({ tabRecordsSession: 'browser-session', agentEditedKeys: [
    { scope: 'A', tabId: 7, page: 'Quote|v0', keys: ['earlier-A'] },
    { scope: 'B', tabId: 7, page: 'Quote|v0', keys: ['earlier-B'] },
  ], 'doneActions:A:7': ['lookupVin:0'], 'doneActions:B:7': ['lookupVin:1'] }, { tabRecordsSession: 'browser-session' });
  const originKeys = new Map([['Quote|v0', new Set(['earlier-A'])]]);
  t.state.agentKeys = originKeys;
  const origin = { scope: 'A', tabId: 7, page: 'Quote|v0', keys: originKeys, epoch: 0 };
  let readStarted, releaseRead, first = true;
  const entered = new Promise(resolve => { readStarted = resolve; });
  const waiting = new Promise(resolve => { releaseRead = resolve; });
  const get = t.context.chrome.storage.local.get;
  t.context.chrome.storage.local.get = async key => {
    if (key === 'agentEditedKeys' && first) { first = false; readStarted(); await waiting; }
    return get(key);
  };
  const writing = t.context.persistGuardedEdits(origin, ['trusted-A']);
  await entered;
  t.setIntake(clearedScope);
  t.state.agentKeys = new Map();
  const clearing = t.context.clearAgentKeys(clearedScope);
  releaseRead();
  await Promise.all([writing, clearing]);
  const remaining = clearedScope === 'A' ? 'B' : 'A';
  assert.deepEqual(t.localData.agentEditedKeys.map(record => record.scope), [remaining]);
  assert.equal(t.localData[`doneActions:${clearedScope}:7`], undefined);
  assert.ok(t.localData[`doneActions:${remaining}:7`], 'another intake keeps its helper records');
  if (clearedScope === 'B') assert.deepEqual(t.localData.agentEditedKeys[0].keys.sort(), ['earlier-A', 'trusted-A']);
  await t.context.persistGuardedEdits(origin, ['even-later-A']);
  if (clearedScope === 'A') assert.equal(t.localData.agentEditedKeys.some(record => record.scope === 'A'), false, 'late guard results cannot recreate cleared A');
  else assert.deepEqual(t.localData.agentEditedKeys[0].keys.sort(), ['earlier-A', 'even-later-A', 'trusted-A'], 'Clear B never invalidates A\'s captured origin');
  assert.equal(t.localData.tabRecordsSession, 'browser-session', 'integration keeps the shared browser-session marker');
});

test('marking a test run remembers the PDF on this computer and logs it once per change', async () => {
  const logged = [];
  let list = ['other-pdf'];
  const sandbox = { state: { intake: { record: {}, test: false } }, usage: { currentSession: () => ({ intakeId: 'this-pdf' }), log: (e) => logged.push(e) },
    testIntakes: { get: async () => list, set: async (v) => { list = v; } }, save: async () => {} };
  vm.createContext(sandbox);
  vm.runInContext(extractFunction('markTestRun'), sandbox);
  await sandbox.markTestRun(true);
  await sandbox.markTestRun(true);
  assert.deepEqual([...list], ['other-pdf', 'this-pdf']);
  assert.equal(sandbox.state.intake.test, true);
  await sandbox.markTestRun(false);
  assert.deepEqual([...list], ['other-pdf']);
  assert.deepEqual(JSON.parse(JSON.stringify(logged)), [{ type: 'intake_marked', test: true }, { type: 'intake_marked', test: false }]);
  // A test PDF loaded again carries the mark on intake_loaded.
  assert.match(SIDEPANEL, /const test = \(await testIntakes\.get\(\)\)\.includes\(summary\.intakeId\);/);
  assert.match(SIDEPANEL, /usage\.log\(\{ type: 'intake_loaded', \.\.\.summary, \.\.\.\(test \? \{ test: true \} : \{\}\), platform: platformOf\(\) \}\);/);
});

test('the agent\'s settings are logged whole: on load, on opening, and on each change', async () => {
  assert.match(extractFunction('loadFile'), /usage\.log\(\{ type: 'intake_loaded'[^\n]*\n\s+await logSettings\('intake'\);/);
  // Each Filling switch in Settings (settings-view.jsx) asks settingsActs for its own name, which
  // logs the change.
  const view = fs.readFileSync(new URL('../sidepanel/panel/settings-view.jsx', import.meta.url), 'utf8');
  for (const [id, name] of [['auto-followups', 'autoFollowUps'], ['auto-pages', 'autoPages'], ['auto-advance', 'autoAdvance'], ['overwrite', 'overwrite']]) {
    assert.match(view, new RegExp(`<SwitchRow id="${id}" [^\\n]*onChange=\\{flip\\('${name}'\\)\\} />`), `${id} asks for ${name}`);
    const t = settingsActsHarness();
    await t.acts.switch(name, true);
    assert.equal(t.state.switches[name], true);
    assert.deepEqual(t.calls.at(-1), ['logSettings', 'changed', name], `${id} logs its change`);
  }
  assert.match(extractFunction('aiActs'), /await usage\.saveSettings\(patch\);\s+logSettings\('changed'/);
  assert.match(SIDEPANEL, /if \(state\.intake && usage\.currentSession\(\)\) logSettings\('opened'\);/);
});

test('a problem report names the fill it is about: view, run, step and what held Continue', () => {
  let now = 1_000_000;
  const state = { intake: { record: {} }, lastRuns: new Map([['7|Rates', { run: 'run-1234-abcd', at: now - 90_000, step: undefined, blockers: ['button: recalculate'] }]]) };
  const sandbox = { state, viewOf: () => 't1', Date: { now: () => now }, Math };
  vm.createContext(sandbox);
  vm.runInContext(extractFunction('problemContext'), sandbox);
  const tab = { id: 7, carrier: { id: 'progressive' } };
  assert.deepEqual(JSON.parse(JSON.stringify(sandbox.problemContext(tab, 'Rates'))), { view: 't1', run: 'run-1234-abcd', blockerList: ['button: recalculate'], since: 90 });
  assert.deepEqual(JSON.parse(JSON.stringify(sandbox.problemContext(tab, 'AddVehicle'))), { view: 't1' }, 'no fill on that page: only where');
  now += 31 * 60 * 1000;
  assert.equal(sandbox.problemContext(tab, 'Rates').run, undefined, 'a fill half an hour old is not what the report is about');
  assert.deepEqual(JSON.parse(JSON.stringify(sandbox.problemContext(tab, 'Rates'))), { view: 't1' });
  state.intake = null;
  assert.deepEqual(JSON.parse(JSON.stringify(sandbox.problemContext(tab, 'Rates'))), {});
  assert.match(extractFunction('wireUsage'), /const context = problemContext\(state\.tab, page\);[\s\S]{0,600}await usage\.log\(\{ id, type: 'problem_report'[^\n]*\.\.\.context \}\);/);
});

test('Luna\'s GL and driver-gender check cards set the record as the agent\'s edit, or dismiss', async () => {
  const { get, set } = await import('../src/shared/record-paths.js');
  const { rederive } = await import('../src/normalize.js');
  const { ownerDrivesAnswered } = await import('../src/answers/owner.js');
  const { GL_CHOICES, genderChoices } = await import('../src/ai/luna.js');
  const nodes = {};
  const $ = (id) => (nodes[id] ??= { id, hidden: false, textContent: '', replaceChildren(...kids) { this.kids = kids; }, focus() {} });
  const record = { coverage: { gl: null, hasGl: null }, drivers: [{ first: 'Maria' }, { first: 'John' }] };
  const intake = { record, agentEdited: [], done: [], warnings: [
    { code: 'other', level: 'check', path: 'applicant.name', msg: 'other' },
    { code: 'ai.gl', level: 'check', path: 'coverage.hasGl', msg: 'Luna: the claims box mentions general liability: "Has GL".', choices: GL_CHOICES.map((c) => ({ ...c })) },
    { code: 'ai.driver-gender', level: 'check', path: 'drivers[0].gender', msg: 'Gender is filled Male.', choices: genderChoices(0) },
    { code: 'ai.driver-gender', level: 'check', path: 'drivers[1].gender', msg: 'Gender is filled Male.', choices: genderChoices(1) },
  ] };
  const calls = [];
  const sandbox = {
    noNumberEdit: () => false, checkHolds,
    state: { intake, view: 'check' }, $, get, set, rederive, ownerDrivesAnswered, fieldInfo: (p) => ({ label: p }), sourcePlace: () => null, pdfPageSaid: () => '',
    document: { getElementById: () => null, querySelector: () => null },
    renderSteps() {}, renderSections: () => calls.push(['renderSections', get(record, 'drivers[0].gender') ?? null]), jumpTo() {}, openPdf() {},
    intakeEdited: () => calls.push(['intakeEdited']), noteStaleFills: () => {}, usage: { log: (e) => calls.push(['log', e.type, e.path, e.code ?? null]) },
    save: async () => calls.push(['save']), claimsTextEdited() {}, reviewClaimsBox: () => calls.push(['reviewClaimsBox']), reviewDriverGender: () => calls.push(['reviewDriverGender']),
    profileLater() {},
  };
  vm.createContext(sandbox);
  vm.runInContext(['checkShown', 'renderWarnings', 'toggleDone', 'agentEdit', 'followChecks', 'applyCheckChoice'].map(extractFunction).join('\n') + `\nconst CHOICE_FIELDS = ${SIDEPANEL.match(/const CHOICE_FIELDS = (.*);/)[1]};`, sandbox);
  sandbox.renderWarnings();
  assert.equal(sandbox.state.checks.title, '4 to check on the intake');
  // The open items' cards (a checked one is a row with Undo), and their buttons in order, as
  // checks-view.jsx draws them (test/panel/checks-view.test.jsx).
  const cards = () => sandbox.state.checks.cards.filter((c) => !c.done);
  const buttons = (card) => [...(card.choices ?? []), ...(card.lookRight ? [{ label: 'Looks right', onClick: card.lookRight }] : []),
    ...(card.pdf ? [card.pdf] : []), ...(card.details ? [{ label: 'Show details', onClick: card.details }] : [])];
  assert.deepEqual(buttons(cards()[0]).map((b) => b.label), ['Looks right', 'Show details'], 'other cards unchanged');
  assert.deepEqual(buttons(cards()[1]).map((b) => b.label), ['Client has GL', 'Not GL']);
  assert.deepEqual(buttons(cards()[2]).map((b) => b.label), ['Use Female', 'Keep Male']);

  await buttons(cards()[2])[0].onClick();
  assert.equal(record.drivers[0].gender, 'FEMALE');
  assert.deepEqual([...intake.agentEdited], ['drivers[0].gender'], 'the agent\'s edit, kept with the intake');
  assert.deepEqual([...intake.done], [2], 'the item is checked');
  assert.deepEqual(calls.slice(0, 4), [['intakeEdited'], ['log', 'intake_edit', 'drivers[0].gender', null], ['save'], ['renderSections', 'FEMALE']], 'set and saved, logged without the value');
  assert.ok(calls.some((c) => c[1] === 'warning_checked' && c[3] === 'ai.driver-gender'));
  assert.ok(!calls.some((c) => c[0] === 'reviewClaimsBox' || c[0] === 'reviewDriverGender'), 'setting a gender reads nothing again');

  sandbox.renderWarnings();
  await buttons(cards()[2])[1].onClick();
  assert.equal(record.drivers[1].gender, 'MALE', 'Keep Male sets it too: the agent decided');

  calls.length = 0;
  sandbox.renderWarnings();
  await buttons(cards()[1])[1].onClick();
  assert.equal(record.coverage.hasGl, null, 'Not GL leaves the record alone');
  assert.deepEqual([...intake.done].sort(), [1, 2, 3]);
  intake.done = intake.done.filter((d) => d !== 1);
  await sandbox.applyCheckChoice(1, intake.warnings[1].choices[0]);
  assert.equal(record.coverage.hasGl, true, 'Client has GL sets coverage.hasGl');
  assert.equal(record.coverage.gl, null, 'and asks for no GL quote (audit 2026-10-10)');
  assert.ok(intake.agentEdited.includes('coverage.hasGl'));
  assert.ok(!calls.some((c) => c[0] === 'reviewClaimsBox'), 'GL is not form coverage Luna compares with: no re-read');

  // Stored items are data: a choice not on the item, another field or another value does nothing.
  const before = JSON.stringify(record);
  intake.done = [];
  await sandbox.applyCheckChoice(2, { label: 'Use Female', path: 'drivers[1].gender', value: 'FEMALE' });
  intake.warnings.push({ code: 'ai.gl', level: 'check', path: 'coverage.hasGl', msg: 'x', choices: [{ label: 'Set', path: 'applicant.name', value: 'X' }, { label: 'Bad', path: 'coverage.hasGl', value: 'yes' }, { label: 'Request', path: 'coverage.gl', value: true }] });
  await sandbox.applyCheckChoice(4, intake.warnings[4].choices[0]);
  await sandbox.applyCheckChoice(4, intake.warnings[4].choices[1]);
  await sandbox.applyCheckChoice(4, intake.warnings[4].choices[2]);
  assert.equal(JSON.stringify(record), before);
  assert.deepEqual([...intake.done], []);
});

// TNI, 2026-10-26 (answer to PR #189's question 9): the current carrier being one the panel quotes
// is said in red on the intake check screen, before any carrier page, first among the checks. It is
// a check like the others (its field, Looks right), no stop (question 19).
test('an alert intake check is red and first on the check screen, with its field and Looks right', () => {
  const intake = { record: { priorInsurance: [{ type: 'Commercial Auto', carrier: 'GEICO' }] }, agentEdited: [], done: [], warnings: [
    { code: 'other', level: 'check', path: 'applicant.name', msg: 'other' },
    { code: 'prior.carrier-is-quoted', level: 'check', path: 'priorInsurance[0].carrier', alert: true, msg: 'Current insurance is with GEICO: a GEICO quote may be declined or routed.' },
  ] };
  const get = (o, p) => p.split(/[.[\]]+/).filter(Boolean).reduce((v, k) => v?.[k], o);
  const sandbox = { state: { intake, view: 'check', tab: { carrier: geico } }, get, fieldInfo: (p) => ({ label: `Field ${p}`, kind: 'text' }), sourcePlace: () => null, pdfPageSaid: () => '',
    renderSteps() {}, jumpTo() {}, openPdf() {}, quotedCarrierPolicy };
  vm.createContext(sandbox);
  vm.runInContext(extractFunction('checkShown'), sandbox);
  vm.runInContext(extractFunction('renderWarnings'), sandbox);
  // The cards as renderWarnings says them (state.checks); checks-view.jsx draws an alert one red
  // ('check alert') and said at once (role alert): test/panel/checks-view.test.jsx.
  const cards = () => sandbox.state.checks.cards;
  const rows = () => cards().map((c) => c.field?.path ?? null);
  sandbox.renderWarnings();
  assert.equal(sandbox.state.checks.title, '2 to check on the intake');
  const [first, second] = cards();
  assert.deepEqual([first.alert, first.i], [true, 1], 'red, said at once, first');
  assert.deepEqual([second.alert, second.i], [false, 0], 'the others as before');
  assert.equal(typeof first.lookRight, 'function', 'Looks right');
  assert.deepEqual(rows(), ['priorInsurance[0].carrier', 'applicant.name']);
  assert.equal(first.field.value, 'GEICO', 'its field shows the intake\'s answer');
  // Checked, it is a row like any other.
  intake.done = [1];
  sandbox.renderWarnings();
  assert.equal(cards()[0].done, true);
  const css = panelStyles();
  assert.match(css, /\.check\.alert\s*\{[^}]*border-color:\s*var\(--signal-line\)/);
  // Only on that carrier's site (TNI, 2026-10-27): on another carrier's, or before any carrier page,
  // it isn't shown or counted.
  intake.done = [];
  for (const tab of [{ carrier: progressive }, null]) {
    sandbox.state.tab = tab;
    sandbox.renderWarnings();
    assert.equal(sandbox.state.checks.title, '1 to check on the intake', tab?.carrier.id ?? 'no carrier');
    assert.deepEqual(rows(), ['applicant.name']);
  }
});

// ---------------------------------------------------------------------------------------------
// GEICO (survey 2026-10-20): every step of the quote is one address (sales.geico.com/quote), the
// Vehicles and Drivers & Incidents steps draw one unit's form at a time, and Final Quote Details,
// MVR & CLUE and Payment Information are the agent's (src/carriers/geico.js).

test('a stop is the carrier\'s stop page or, on a one-address application, a step that is the agent\'s', () => {
  const state = { tab: { id: 3 }, tabSteps: new Map([[3, 'MVR & CLUE']]) };
  const context = { state };
  vm.runInNewContext(extractFunction('stopNoteFor'), context);
  const progressive = { stopPages: { DeclinationNotice: 'Declined.' } };
  assert.equal(context.stopNoteFor(progressive, 'DeclinationNotice'), 'Declined.');
  assert.equal(context.stopNoteFor(progressive, 'Rates'), null);
  // The step the tab is on (noteStep), or the one the caller has from the page.
  assert.equal(context.stopNoteFor(geico, '/quote'), geico.stopSteps['MVR & CLUE']);
  assert.equal(context.stopNoteFor(geico, '/quote', 'Payment Information'), geico.stopSteps['Payment Information']);
  assert.equal(context.stopNoteFor(geico, '/quote', 'Quote & Coverages'), null);
  assert.equal(context.stopNoteFor(progressivePa, '/Quote/Index/', 'Point of Sale'), progressivePa.stopSteps['Point of Sale']);
  assert.equal(context.stopNoteFor(progressivePa, '/Quote/Index/', 'Coverages'), null);
  state.tabSteps.set(3, 'Vehicles');
  assert.equal(context.stopNoteFor(geico, '/quote'), null);
  state.tabSteps.delete(3);
  assert.equal(context.stopNoteFor(geico, '/quote'), null, 'a step not read yet is no stop here (the kit reads it on the page)');
  // Step names count only for a carrier with steps; no steps known, or no carrier: no stop.
  state.tabSteps.set(3, 'MVR & CLUE');
  assert.equal(context.stopNoteFor({ stopSteps: geico.stopSteps }, '/quote'), null);
  delete state.tabSteps;
  assert.equal(context.stopNoteFor(geico, '/quote'), null);
  assert.equal(context.stopNoteFor(undefined, '/quote'), null);
  // Every other check goes through it: only its own lookup, the stop page's arrival log, the
  // wording of the stop page's card and of the dock (once stopNoteFor said it's a stop; the dock's
  // with a stop screen marked `stopped`, W44-04), and captureLayout skipping stopPages read stopPages.
  assert.equal((SIDEPANEL.match(/stopPages\?\.\[/g) ?? []).length, 5);
  assert.match(extractFunction('dockFor'), /if \(stopNoteFor\(carrier, page, step\)\) \{\s+const screen = [^;]+;\s+if \(stopPageRefusal\(carrier\.stopPages\?\.\[page\]\) \|\| carrier\.stopButtons\?\.\[screen\]\?\.stopped\)/);
});

// The stop harness on GEICO's quote: the tab on `step` (as noteStep heard it).
function stopStepHarness(step = 'Quote & Coverages') {
  const t = stopHarness();
  Object.assign(t.state, { tab: { id: 4, url: 'https://sales.geico.com/quote', carrier: geico }, tabSteps: new Map([[4, step]]), autoPages: new Set(['/quote']), reports: new Map() });
  Object.assign(t.context, { knownStep, renderSite: () => t.context.showStopPage() });
  vm.runInContext(extractFunction('noteStep'), t.context);
  const show = (to, event = 'step_shown', extra = {}) => t.context.noteStep({ ra: 'usage', event, page: '/quote', step: to, ...extra }, { tab: { id: 4 }, frameId: 0 });
  return { ...t, show };
}

// W43-27 (TNI, 2026-10-21): after Business & Owner Info GEICO showed a screen with only Add USDOT
// Number and Skip (SC, PA; the kit reads no step there), and the panel said nothing. Its layout
// names it (`stopButtons`): a red stop, logged as a fill run that stopped; nothing filled, clicked or
// asked; Add or Skip is the agent's; the next step ends it.
test('GEICO\'s Add USDOT Number screen: read from its layout\'s buttons, logged once as a stop, ended by a layout without it', async () => {
  const { context, logged } = layoutHarness(() => []);
  context.state.tab = { id: 1, url: '/quote', carrier: { ...geico, layoutUrl: /./ } };
  context.knownStep = knownStep;
  context.buttons = ['Menu', 'Add USDOT Number', 'Skip'];
  await context.recordLayout('/quote', 'arrived+removed');
  assert.deepEqual({ ...context.state.stopScreens.get(1) }, { name: 'USDOT Number', page: '/quote' });
  const stops = () => JSON.parse(JSON.stringify(logged.filter((e) => e.type === 'fill_run')));
  assert.deepEqual(stops().map((e) => [e.blockerList, e.auto, e.page, e.fields]), [[['stop: USDOT Number'], 'stop', '/quote', 0]]);
  // The page's layout is logged as before, with the button the next review looks for.
  assert.ok(logged.some((e) => e.type === 'page_layout' && e.buttons.includes('Add USDOT Number')));
  assert.equal(context.rendered, 1);
  // Read again on the same screen: logged once.
  await context.recordLayout('/quote', 'changed');
  assert.equal(stops().length, 1);
  // Another page's layout without the button (Skip led on): over.
  context.buttons = ['Menu', 'Next'];
  await context.recordLayout('/quote', 'arrived');
  assert.equal(context.state.stopScreens.has(1), false);
  assert.equal(stops().length, 1);
  // No such screen for a carrier without stopButtons.
  const other = layoutHarness(() => []);
  other.context.buttons = ['Add USDOT Number'];
  await other.context.recordLayout('Vehicles', 'arrived');
  assert.equal(other.context.state.stopScreens.size, 0);
  assert.equal(stopScreen(geico, ['  Add   USDOT Number ']), 'USDOT Number');
  assert.equal(stopScreen(geico, ['Add USDOT Number later', 'Skip']), null);
});

// W44-04, GEICO IL (TNI, 2026-10-26): after Additional Business Info GEICO showed a page with no step
// and no questions, only Menu, GEICO's phone number and "Return to GEICO Gateway" (GEICO won't quote
// the business online), and the panel said nothing. Its layout names it (`stopButtons`, `stopped`):
// GEICO's stop, said in red in the dock and above the answers as a stop page's, logged once as a
// stop; nothing filled, clicked or asked there. Not the quiet card of the USDOT screen (W43-27).
test('GEICO\'s referral page: read from its layout\'s buttons, logged once, said as GEICO\'s red stop', async () => {
  const { context, logged } = layoutHarness(() => []);
  context.state.tab = { id: 1, url: '/quote', carrier: { ...geico, layoutUrl: /./ } };
  context.knownStep = knownStep;
  context.buttons = ['Menu', '(800) 624-2513', 'Return to GEICO Gateway'];
  await context.recordLayout('/quote', 'arrived+removed');
  assert.deepEqual({ ...context.state.stopScreens.get(1) }, { name: 'GEICO referral', page: '/quote' });
  const stops = () => JSON.parse(JSON.stringify(logged.filter((e) => e.type === 'fill_run')));
  assert.deepEqual(stops().map((e) => [e.blockerList, e.auto, e.page, e.fields]), [[['stop: GEICO referral'], 'stop', '/quote', 0]]);
  assert.ok(logged.some((e) => e.type === 'page_layout' && e.buttons.includes('Return to GEICO Gateway')));
  await context.recordLayout('/quote', 'changed');
  assert.equal(stops().length, 1);
  // Only that button's words; the USDOT screen stays its own.
  assert.equal(stopScreen(geico, ['Menu', 'Return to GEICO Gateway later']), null);
  assert.equal(stopScreen(geico, ['Menu', 'Add USDOT Number', 'Skip']), 'USDOT Number');
  // Nothing filled, clicked, scheduled or asked there.
  const t = stopStepHarness('Additional Business Info');
  t.state.stopScreens = new Map([[4, { name: 'GEICO referral', page: '/quote' }]]);
  await t.context.fillPage({ auto: 'page' });
  await t.context.fillPage();
  t.context.scheduleAutoFill('/quote');
  await t.context.autoFill('/quote');
  assert.deepEqual([t.kits, t.timers, t.state.filling], [[], [], false]);
  assert.equal(t.context.aiActionCurrent({ intake: t.state.intake, tabId: 4, tabUrl: t.state.tab.url, page: '/quote' }, []), false);
  // Above the answers: red, with role alert, as a stop page's.
  t.context.showStopPage();
  const text = JSON.stringify(t.note());
  assert.equal(!!t.note(), true);
  assert.match(text, /^{"tone":"",.*"role":"alert"}$/);
  assert.match(text, /GEICO stopped this quote/);
  assert.match(text, /GEICO won't quote this online/);
  assert.match(text, /Nothing on this page is filled or clicked/);
  assert.doesNotMatch(text, /"tone":"quiet"|GEICO referral: yours|Additional Business Info: yours/);
  // The dock: GEICO's stop, no fill offered.
  const dock = dockHarness({ carrier: geico, url: '/quote', step: 'Additional Business Info', extra: {} });
  dock.state.stopScreens = new Map([[7, { name: 'GEICO referral', page: '/quote' }]]);
  const d = dock.dock();
  assert.deepEqual([d.phase, d.tone, d.eyebrow, d.button], ['stopped', 'bad', 'Stopped by GEICO', undefined]);
});

// The site strip and Fill button as renderSite draws them, for a tab on `step`.
// `filled`: the page has a report. The strip's marks as renderSite says them (site-view.jsx draws
// them) are its `siteTrack`.
function siteHarness(carrier, step, filled = false) {
  const el = () => ({ hidden: false, textContent: '', disabled: false, className: '', title: '', alt: '', children: [], isConnected: true,
    classList: { toggle() {} }, replaceChildren(...c) { this.children = c; }, getAttribute: () => null, removeAttribute() {}, cloneNode: () => el(), replaceWith() {} });
  const ui = {};
  const state = { tab: { id: 4, url: 'https://sales.geico.com/quote', carrier }, intake: { record: {} }, filling: false, reports: new Map(), autoPages: new Set(), tabSteps: new Map(step ? [[4, step]] : []),
    reportFor: filled ? { fields: 3 } : null };
  const context = { state, URL, inExtension: true, $: (id) => (ui[id] ??= el()), quoteProgress,
    reportShown: () => filled, currentReportKey: () => '4|/quote', showCarrierNote() {}, showStopPage() {}, showStateNote() {}, showOwnerNote() {}, showReviewMode() {}, renderSteps() {}, renderWarnings() {} };
  vm.runInNewContext(`${PAGE_HELPERS}\n${extractFunction('renderSite')}`, context);
  context.renderSite();
  return Object.assign(ui, { siteTrack: plain(state.siteTrack) });
}

// Audit 2026-11-07, UX-14: the header's logo and caption, the dock's raters and review mode's words
// come from the carrier's `display`, not from the panel's code.
test('the header, the dock and review mode say the carrier as its display says it', () => {
  const page = siteHarness({ ...amwins, quoteSteps: undefined });
  assert.equal(page['site-caption'].textContent, 'Commercial auto');
  assert.doesNotMatch(extractFunction('renderSite'), /assets\/raters|'Commercial auto'/);
  assert.match(extractFunction('renderSite'), /const src = carrier\?\.display\?\.logo \|\| null;/);
  const off = dockHarness({ carrier: null, extra: { ratersSaid } });
  assert.equal(off.dock().sub, 'Progressive, GEICO or AmWINS.');
  const review = (carrier) => {
    const state = { tab: { carrier }, intake: { record: { operations: { businessClass: 'Towing' } } }, cards: {} };
    const context = { state, supportedClass: () => false, issueSaid: (c) => c };
    vm.runInNewContext(extractFunction('showReviewMode'), context);
    context.showReviewMode();
    return state.cards.review.text;
  };
  assert.equal(review(geico), 'GEICO\'s rules cover expediters and general freight. Confirm the marked answers: Continue waits on each page.');
  assert.equal(review({ name: 'New carrier' }), 'New carrier\'s rules weren’t written for this business class. Confirm the marked answers: Continue waits on each page.');
  // A logo opens the agent site in a new tab, only in the extension.
  assert.match(SIDEPANEL, /mountCards\(\$\('cards-root'\), \{ portal: \(url\) => \{ if \(inExtension\) openPortal\(url\); \} \}\);/);
});

// TNI, 2026-10-26, W44-27: the intake's current insurance is with the carrier the tab is on (GEICO or
// Progressive, spelling variants included, util.js sameCarrier): a red card at the top of the page's
// cards from arrival, before any fill, while the tab is on that carrier. It is no stop: nothing that
// fills, clicks or asks the AI reads it.
test('a red card says the client\'s current insurance is with the carrier the tab is on, and stops nothing', async () => {
  const { sameCarrier, noPriorInsurance, quotedCarrierPolicy } = await import('../src/util.js');
  const state = { tab: { id: 4, url: 'https://sales.geico.com/quote', carrier: geico }, intake: null };
  const context = { state, sameCarrier, noPriorInsurance, quotedCarrierPolicy };
  vm.runInNewContext(extractFunction('showCarrierNote'), context);
  // `prior`: the intake's current-insurance row; null: a blank section; undefined: no intake.
  const show = (carrier, prior) => {
    state.tab = carrier ? { id: 4, url: 'https://example.test/quote', carrier } : null;
    state.intake = prior === undefined ? null : { record: { priorInsurance: prior ? [prior] : [] } };
    context.showCarrierNote();
    return state.cards?.carrier ? JSON.stringify(state.cards.carrier) : null;
  };
  const policy = (carrier, more = {}) => ({ type: 'Commercial Auto', carrier, limit: '$1M CSL', expiration: '12/31/2026', ...more });
  for (const name of ['GEICO', 'Gieco', 'GICO', 'Geico Commercial']) {
    const card = show(geico, policy(name));
    assert.ok(card, name);
    assert.match(card, /The client's current insurance is with GEICO/);
    assert.match(card, /GEICO may decline or route this quote\. Check with the client before going on\./);
    assert.match(card, /"role":"alert"/);
    assert.match(card, /^{"tone":"",/, 'red: a card with no tone');
    assert.match(card, /Filling goes on as usual/, 'it says it is no stop');
  }
  assert.match(show(progressive, policy('Progresive')), /The client's current insurance is with Progressive/);
  assert.match(show(progressive, policy('Progressive Commercial')), /Progressive may decline or route this quote/);
  // None: the tab on another carrier, another insurer with a similar name, no prior insurance, a
  // blank section, no intake, no carrier page, and AmWINS (a wholesaler, never the current carrier).
  assert.equal(show(progressive, policy('GEICO')), null);
  assert.equal(show(geico, policy('Progressive')), null);
  assert.equal(show(geico, policy('Gainsco')), null);
  assert.equal(show(progressive, policy('Protective')), null);
  assert.equal(show(geico, { type: null, carrier: 'No GEICO', limit: null, expiration: null }), null, 'no prior insurance');
  assert.equal(show(geico, null), null, 'a blank current-insurance section');
  assert.equal(show(geico, undefined), null, 'no intake');
  assert.equal(show(null, policy('GEICO')), null, 'not a rater page');
  assert.equal(show(amwins, policy('AmWINS')), null, 'a wholesaler');
  // TNI, 2026-10-26 (answer to PR question 18): only a commercial auto policy with the carrier. A
  // personal auto, GL-only, cargo or other policy with GEICO says nothing; one of no type is said
  // (only a warning), and so is an expired or undated one, as before.
  for (const type of ['Personal Auto', 'General Liability', 'Cargo', 'Other']) assert.equal(show(geico, policy('GEICO', { type })), null, type);
  assert.equal(show(progressive, policy('Progressive', { type: 'Personal Auto' })), null, 'Progressive personal auto');
  for (const more of [{ type: null }, { expiration: '01/31/2026' }, { expiration: null }]) assert.ok(show(geico, policy('GEICO', more)), JSON.stringify(more));
  // Shown on arrival with the other cards (renderSite runs as the tab reaches a carrier page and as
  // the intake loads or changes), first among them.
  assert.match(extractFunction('renderSite').split('\nfunction ')[0], /showCarrierNote\(\);[\s\S]{0,400}?renderWarnings\(\); \}\s*showStopPage\(\);/);
  // First among the cards above the answers (#carrier-note first in #issues): test/panel/cards-view.test.jsx.
  // The cards are drawn above the page's answers (review of #249: the markup the old check read held both).
  const html = fs.readFileSync(new URL('../sidepanel/sidepanel.html', import.meta.url), 'utf8');
  const pageView = html.slice(html.indexOf('<section id="page-view"'), html.indexOf('</section>', html.indexOf('<section id="page-view"')));
  assert.ok(pageView.includes('<div id="cards-root"></div>') && pageView.indexOf('id="cards-root"') < pageView.indexOf('id="feed-root"'), 'the cards above the answers');
  // No stop: the fill, follow-ups, the dock, the stop checks and the AI never read it, and
  // Progressive's DeclinationNotice stays its stop page.
  for (const fn of ['fillPage', 'scheduleAutoFill', 'dockFor', 'stopNoteFor', 'showStopPage', 'aiActionCurrent', 'stateIssue']) {
    assert.doesNotMatch(extractFunction(fn), /showCarrierNote|carrier-note|sameCarrier|quotedCarrierPolicy|carrier-is-quoted|\.alert\b/, fn);
  }
  assert.ok(progressive.stopPages?.DeclinationNotice, 'Progressive\'s stop page stays');
});

// The fill options as the panel builds them: the declaration itself, with its scope helpers.
function fillOptionsOf(state, carrier, active, { autoAdvance = false, unitsListed = false } = {}) {
  const start = SIDEPANEL.indexOf('const fillOptions =');
  const context = { state, URL, knownStep, advanceFor, $: () => ({ checked: false }), pageOf: (url) => new URL(url).pathname, pendingAi: () => [] };
  vm.runInNewContext(`${extractFunction('editScope')}\n${SIDEPANEL.slice(start, SIDEPANEL.indexOf('\n});', start) + 4)}\n${extractFunction('unitNameFor')}\n${extractFunction('givenEarlier')}\n${extractFunction('switchOn')}\n${extractFunction('tabMaps')}\nglobalThis.fillOptions = fillOptions;`, context);
  return context.fillOptions(carrier, {}, autoAdvance, active, unitsListed);
}

test('the kit is told the stop steps by name, and the plan\'s units with the forms they were filled on', () => {
  const state = { tab: { id: 1, url: 'https://sales.geico.com/quote', carrier: geico }, active: { vehicles: 0, drivers: 0, trailers: 0 }, agentKeys: new Map(), doneActions: new Set(), visitedPages: new Set(), doneSteps: new Set(), tabSteps: new Map(),
    intake: { record: { vehicles: [{}, {}], drivers: [{}, {}], trailers: [{}] } }, unitForms: { vehicles: { Id_Marker_101: 0 }, drivers: {}, trailers: {} } };
  const options = fillOptionsOf(state, geico, { vehicles: 1, drivers: 1, trailers: 0 });
  assert.deepEqual([...options.stopSteps], ['Final Quote Details', 'MVR & CLUE', 'Payment Information']);
  assert.deepEqual(JSON.parse(JSON.stringify(options.units)), {
    active: { vehicles: 1, drivers: 1, trailers: 0 }, count: { vehicles: 2, drivers: 2, trailers: 1 }, bound: { vehicles: { Id_Marker_101: 0 }, drivers: {}, trailers: {} } });
  options.units.bound.vehicles.Id_Marker_202 = 1;
  assert.deepEqual(Object.keys(state.unitForms.vehicles), ['Id_Marker_101'], 'a copy: nothing the kit does writes the panel\'s record');
  // Other carriers: no stop steps, nothing bound, the plan's units all the same.
  const plain = fillOptionsOf({ ...state, unitForms: undefined, intake: { record: {} } }, { id: 'progressive' });
  assert.deepEqual(JSON.parse(JSON.stringify([plain.stopSteps, plain.units])), [[], {
    active: { vehicles: 0, drivers: 0, trailers: 0 }, count: { vehicles: 0, drivers: 0, trailers: 0 }, bound: { vehicles: {}, drivers: {}, trailers: {} } }]);
  // Both fills hand over the units their plan was built for.
  // and whether the unit list on screen holds every intake unit (GEICO's Looks Good: advanceFor).
  assert.equal((SIDEPANEL.match(/ctx\.settings\.autoAdvance && !editedOnPage, ctx\.active, ctx\.unitsListed, ctx\);/g) ?? []).length, 2);
  const start = SIDEPANEL.indexOf('const fillOptions =');
  assert.match(SIDEPANEL.slice(start, SIDEPANEL.indexOf('\n});', start)), /stopSteps: Object\.keys\(carrier\.stopSteps \?\? \{\}\)/);
});

// Survey 2026-10-20: once a vehicle is saved, GEICO draws the next vehicle's form at the same
// address, and the automatic follow-up fill would type the saved vehicle's VIN and year into it.
// The form a fill answered is bound to the unit its plan was for; the agent's pick lets it go.
test('the unit form a fill answered is bound to the unit its plan was for, on the fill\'s own tab', async () => {
  const h = harness();
  const persisted = [];
  h.context.persistUnitForms = (tabId, forms) => persisted.push([tabId, JSON.parse(JSON.stringify(forms))]);
  h.state.tab = { id: 7, url: 'https://sales.geico.com/quote', carrier: geico };
  h.state.unitForms = { vehicles: {}, drivers: {}, trailers: {} };
  const fill = (frames, active, tabId = 7) => h.rememberFill(frames, { tabId, carrier: geico, page: '/quote', scope: '/quote', active });
  fill([{ filled: [], unitForm: { list: 'vehicles', id: 'Id_YesNoPreQuoteHaveFullVinActivity_85493' } }], { vehicles: 0, drivers: 0, trailers: 0 });
  // The next form, filled once the agent picked vehicle 2, and an Add Driver form.
  fill([{ filled: [], unitForm: { list: 'vehicles', id: 'Id_YesNoPreQuoteHaveFullVinActivity_37768' } }, { filled: [], unitForm: { list: 'drivers', id: 'Id_GiveDriverRelationshipToBusiness_83448' } }], { vehicles: 1, drivers: 1, trailers: 0 });
  assert.deepEqual(JSON.parse(JSON.stringify(h.state.unitForms)), {
    vehicles: { Id_YesNoPreQuoteHaveFullVinActivity_85493: 0, Id_YesNoPreQuoteHaveFullVinActivity_37768: 1 }, drivers: { Id_GiveDriverRelationshipToBusiness_83448: 1 }, trailers: {} });
  assert.deepEqual(persisted.map(([id]) => id), [7, 7], 'kept for a panel reload');
  // A fill without a unit form, or with one the kit named oddly, binds nothing.
  fill([{ filled: [] }, { filled: [], unitForm: { list: 'pets', id: 'x' } }, { filled: [], unitForm: { list: 'vehicles', id: '' } }], { vehicles: 0 });
  assert.equal(persisted.length, 2);
  // A fill finishing while another tab is in front binds on its own tab.
  h.state.tab = { id: 8, url: 'https://sales.geico.com/quote', carrier: geico };
  fill([{ filled: [], unitForm: { list: 'trailers', id: 'Id_GiveOtherVehicleType_55555' } }], { vehicles: 0, drivers: 0, trailers: 0 });
  assert.deepEqual(JSON.parse(JSON.stringify(h.state.tabSessions.get(7).unitForms.trailers)), { Id_GiveOtherVehicleType_55555: 0 });
  assert.deepEqual(JSON.parse(JSON.stringify(h.state.unitForms.trailers)), {});
  // Each quote tab keeps its own forms when the agent switches tabs.
  const geicoTab = (id) => ({ id, url: 'https://sales.geico.com/quote' });
  h.context.carrierForUrl = () => geico;
  h.state.tab = { ...geicoTab(1), carrier: geico };
  h.state.unitForms = { vehicles: { Id_Marker_1: 0 }, drivers: {}, trailers: {} };
  h.setActiveTab(geicoTab(2));
  await h.refreshTab();
  assert.deepEqual(JSON.parse(JSON.stringify(h.state.unitForms)), { vehicles: {}, drivers: {}, trailers: {} });
  h.setActiveTab(geicoTab(1));
  await h.refreshTab();
  assert.deepEqual(JSON.parse(JSON.stringify(h.state.unitForms.vehicles)), { Id_Marker_1: 0 });
  // Never in the usage log: a fill's events carry no unit form.
  const frame = { fields: 1, filled: [], unitForm: { list: 'vehicles', id: 'Id_Marker_1' }, unitHeld: { list: 'vehicles', id: 'Id_Marker_2' } };
  assert.doesNotMatch(JSON.stringify(fillEvents([frame], { carrier: 'geico', page: '/quote', redact: (x) => x })), /Id_Marker/);
});

test('picking a unit in the panel lets go of the forms bound to it, and only those', () => {
  const persisted = [];
  const state = { tab: { id: 7 }, unitForms: { vehicles: { A: 0, B: 1, C: 1 }, drivers: { D: 1 }, trailers: {} } };
  const context = { state, persistUnitForms: (tabId, forms) => persisted.push([tabId, JSON.parse(JSON.stringify(forms))]) };
  vm.runInNewContext(extractFunction('releaseUnitForms'), context);
  context.releaseUnitForms('vehicles', 1);
  assert.deepEqual(JSON.parse(JSON.stringify(state.unitForms)), { vehicles: { A: 0 }, drivers: { D: 1 }, trailers: {} });
  assert.deepEqual(persisted, [[7, { vehicles: { A: 0 }, drivers: { D: 1 }, trailers: {} }]]);
  context.releaseUnitForms('vehicles', 3);
  context.releaseUnitForms('trailers', 0);
  assert.equal(persisted.length, 1, 'nothing let go: nothing written');
  state.unitForms = undefined;
  context.releaseUnitForms('vehicles', 0);
  assert.equal(persisted.length, 1, 'a tab with no unit forms');
  // The form on the page is no exception: picking the next vehicle before saving this one's form
  // must not let the next fill type the next vehicle into it (review 2026-10-20).
  state.unitForms = { vehicles: { A: 0, B: 1 }, drivers: {}, trailers: {} };
  state.unitShown = { step: 'Vehicles', list: 'vehicles', id: 'A', held: false };
  context.releaseUnitForms('vehicles', 1);
  assert.deepEqual(JSON.parse(JSON.stringify(state.unitForms.vehicles)), { A: 0 });
  assert.doesNotMatch(extractFunction('releaseUnitForms'), /unitShown/);
  // The picker does it before the unit changes, before anything waits.
  assert.match(extractFunction('pickUnit'), /releaseUnitForms\(list, i\);\s+state\.active\[list\] = i;\s+renderPickers\(\);\s+await save\(\);/);
});

test('an agent edit on GEICO is protected per vehicle or driver by the step it came with', () => {
  const state = { intake: { record: {} }, tab: { id: 1, url: 'https://sales.geico.com/quote', carrier: geico }, filled: new Map(), labels: new Map(), choices: new Map(),
    agentKeys: new Map(), visitedPages: new Set(), autoPages: new Set(), layoutReadyTabs: new Set(), layoutNewTabs: new Set(), quoteStates: new Map(),
    active: { vehicles: 1, drivers: 0, trailers: 0 }, tabSteps: new Map([[1, 'Business & Owner Info']]) };
  const context = { state, URL, $: () => ({ checked: false }), usage: { log() {}, currentSession: () => ({ keySalt: 's' }) }, redactor: () => (s) => s, redactionTerms: () => [],
    fieldChangeEvent: (c) => ({ type: 'field_change', key: c.key }), knownStep, viewOf: () => 't1', scheduleLayout() {}, scheduleAutoFill() {}, quoteStatePick: () => undefined,
    persistAgentKeys() {}, settleRejectedAi: async () => false, answeredOnPage() {} };
  vm.runInNewContext(`${PAGE_HELPERS}\n${extractFunction('onRecorderMessage')}`, context);
  const change = (step, key) => context.onRecorderMessage({ ra: 'usage', event: 'field_changes', page: '/quote', step, changes: [{ key, before: '', after: 'x', agent: true }] }, { tab: { id: 1 }, frameId: 0 });
  // The tab still says Business & Owner Info: the change's own step decides.
  change('Vehicles', 'ref:GiveZip');
  change('Business & Owner Info', 'ref:GiveBusinessName');
  change('Drivers & Incidents', 'ref:GiveFirstName');
  assert.deepEqual([...state.agentKeys].map(([scope, keys]) => [scope, [...keys]]), [['/quote|v1', ['ref:GiveZip']], ['/quote|s:Business & Owner Info', ['ref:GiveBusinessName']], ['/quote|d0', ['ref:GiveFirstName']]]);
  // On the trailer form the latest fill ended on: the trailer's. On a form held as maybe another
  // unit's: that form's. A step the recorder couldn't name: the tab's.
  state.agentKeys.clear();
  state.unitShown = { step: 'Vehicles', list: 'trailers', id: 'Id_GiveOtherVehicleType_55555', held: false };
  change('Vehicles', 'ref:GiveYear');
  state.unitShown = { step: 'Vehicles', list: 'vehicles', id: 'Id_YesNoPreQuoteHaveFullVinActivity_37768', held: true };
  change('Vehicles', 'ref:GiveOtherVehicleType');
  change('Somewhere else', 'ref:GiveDescription');
  assert.deepEqual([...state.agentKeys].map(([scope, keys]) => [scope, [...keys]]), [['/quote|tr0', ['ref:GiveYear']], ['/quote|f:Id_YesNoPreQuoteHaveFullVinActivity_37768', ['ref:GiveOtherVehicleType']],
    ['/quote|s:Business & Owner Info', ['ref:GiveDescription']]]);
  // The panel hears the step before the same message is scoped.
  assert.match(extractFunction('wire'), /addListener\(noteStep\);\s+chrome\.runtime\.onMessage\.addListener\(onRecorderMessage\);/);
});

// Verifier, round 2 (L1): the undo recomputed the scope, and after Next or a pick took the field
// back from another step's or unit's edits.
test('undoing Mark done takes the field back from where it was marked, though the step or form moved on', async () => {
  const state = { tab: { id: 1, url: 'https://sales.geico.com/quote', carrier: geico }, active: { vehicles: 1, drivers: 0, trailers: 0 }, tabSteps: new Map([[1, 'Vehicles']]),
    unitShown: { step: 'Vehicles', list: 'vehicles', id: 'Id_H', held: true }, agentKeys: new Map([['/quote|v1', new Set(['ref:GiveYear'])]]), filling: false };
  // Its row (needRecord).
  const itemOf = () => ({ type: 'need', icon: '?', wait: 'Needs your answer', settled: null });
  const undos = [];
  const context = { state, URL, persistAgentKeys: async () => {}, pageOf: (url) => new URL(url).pathname, recount() {},
    settleNeed: (item, how, undo) => { item.settled = how; undos.push(undo); } };
  vm.runInNewContext(`${extractFunction('markDone')}\n${extractFunction('undoMarkDone')}`, context);
  const keys = (scope) => [...(state.agentKeys.get(scope) ?? [])];
  // Marked on a held form; the agent then picks its vehicle and a fill binds it.
  await context.markDone(itemOf(), 'ref:GiveYear', 1, '/quote');
  assert.deepEqual(keys('/quote|f:Id_H'), ['ref:GiveYear']);
  state.unitShown = { step: 'Vehicles', list: 'vehicles', id: 'Id_H', held: false };
  await undos[0]();
  assert.deepEqual([keys('/quote|f:Id_H'), keys('/quote|v1')], [[], ['ref:GiveYear']], 'the vehicle\'s own edit stays');
  // Marked on Business & Owner Info; the agent then clicks Next.
  state.tabSteps.set(1, 'Business & Owner Info');
  await context.markDone(itemOf(), 'ref:GiveLastName', 1, '/quote');
  state.tabSteps.set(1, 'Drivers & Incidents');
  state.agentKeys.set('/quote|d0', new Set(['ref:GiveLastName']));
  await undos[1]();
  assert.deepEqual([keys('/quote|s:Business & Owner Info'), keys('/quote|d0')], [[], ['ref:GiveLastName']]);
  // Mark done hands its own scope to the undo.
  assert.match(extractFunction('markDone'), /undoMarkDone\(rec, key, tabId, page, scope\)/);
});

// Verifier, round 2 (L3): GEICO's progress bar and title disagree for a moment right after Next;
// the kit halts there reading nothing (pagekit stepUnread), and that paused every automatic fill
// on the quote until the agent clicked Fill.
test('a step the kit couldn\'t read pauses nothing, and an automatic fill there is tried once more until a fill reads a step', () => {
  const UNREAD = 'The step on screen could not be read (the progress bar and the page title disagree): fill again once the page settles.';
  const h = harness();
  h.context.persistUnitForms = () => {};
  const retries = [];
  h.context.scheduleAutoFill = (page) => retries.push(page);
  const quote = { id: 7, url: 'https://sales.geico.com/quote', carrier: geico };
  h.state.tab = quote;
  h.state.unitShown = null;
  const unread = { fields: 0, filled: [], halted: true, reason: UNREAD, stepUnread: true, stepKey: '' };
  const read = { fields: 6, filled: [], stepKey: 'Vehicles' };
  const fill = (frames, auto = false) => h.rememberFill(frames, { tabId: 7, carrier: geico, page: '/quote', active: { vehicles: 0, drivers: 0, trailers: 0 }, auto });
  const retryTimers = () => h.scheduled.filter((s) => s.ms === 1500);
  h.state.autoPending = true;
  fill([unread], true);
  assert.deepEqual([h.state.autoPaused, h.state.autoPending, h.state.unreadRetried, h.cleared.length], [false, true, true, 0], 'no pause, pending work kept');
  assert.equal(retryTimers().length, 1);
  retryTimers()[0].fn();
  assert.deepEqual(retries, ['/quote']);
  // Unread again (the retry, or the page's own automatic fill): no second retry.
  fill([unread], 'page');
  assert.equal(retryTimers().length, 1, 'one retry');
  assert.equal(h.state.autoPaused, false);
  // A fill that reads a step: the next unread step gets its retry.
  fill([read], true);
  assert.equal(h.state.unreadRetried, false);
  fill([unread], 'page');
  assert.equal(retryTimers().length, 2);
  // Read since the retry was set, or the tab is on another page: no retry.
  fill([read]);
  retryTimers()[1].fn();
  fill([unread], true);
  h.state.tab = { ...quote, url: 'https://sales.geico.com/dashboard' };
  retryTimers()[2].fn();
  h.state.tab = quote;
  assert.deepEqual(retries, ['/quote']);
  // A fill the agent asked for is not retried, nor paused.
  fill([read]);
  fill([unread]);
  assert.deepEqual([retryTimers().length, h.state.autoPaused, h.state.unreadRetried], [3, false, false]);
  // Any other halt pauses as before, an unread frame beside it or not.
  fill([unread, { fields: 2, filled: [], halted: true, reason: 'You changed a field during the fill.' }], true);
  assert.equal(h.state.autoPaused, true);
  // Kept per tab, reset with a new intake.
  assert.match(extractFunction('refreshTab'), /'autoPaused', 'unreadRetried',/);
  assert.match(SIDEPANEL, /state\.unitShown = null;\n\s+state\.unreadRetried = false;/);
});



// ---------------------------------------------------------------------------------------------
// v5: the agent's own pick, put in from the panel (agentPickable, agentAnswer), and the quote-state
// hold (stateIssue, dismissState).

// The tab's quote is for another state than the intake's: nothing is filled, on request or
// automatically, until the agent says the state is right (or Fill anyway, which says so).
test('no fill, follow-up or scheduled fill while the quote state differs from the intake\'s', async () => {
  const issue = { picked: 'Utah', intake: 'Florida' };
  const t = fillHarness({ carrier: { id: 'progressive', advance: /Continue/ } });
  let notes = 0;
  t.context.showStateNote = () => { notes++; };
  // The opening fill it holds is kept by its page's report key (resumeHeldFill, FLOW-16).
  t.context.currentReportKey = () => '7|/quote-A';
  t.context.stateIssue = () => issue;
  await t.context.fillPage();
  await t.context.fillPage({ auto: 'page' });
  await t.context.autoFill('/quote-A');
  assert.equal(t.seen.options, null, 'the kit is never asked to fill');
  assert.deepEqual([t.state.filling, t.seen.rendered, notes], [false, 0, 2], 'Fill this page says why, above the page');
  // The agent said the state is right: the fill runs.
  t.context.stateIssue = () => null;
  const run = t.context.fillPage();
  await t.started;
  t.release(t.results);
  await run;
  assert.equal(t.seen.rendered, 1);
  // A follow-up (its page filled, with a report) isn't scheduled either.
  const timers = [];
  const state = { autoPaused: false, autoPages: new Set(['Quote']), tab: { id: 1, url: 'Quote', carrier: { id: 'progressive' } }, filling: false, intake: {}, tabSteps: new Map(), reports: new Map([['1|Quote', {}]]) };
  const context = { state, $: () => ({ checked: true }), onQuotePage: () => true, setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout() {}, pageOf: (u) => u, stateIssue: () => issue,
    reportKey: (tabId, page) => `${tabId}|${page}`, fillPage: () => timers.push('fillPage') };
  vm.runInNewContext(extractFunction('scheduleAutoFill'), context);
  context.scheduleAutoFill('Quote');
  assert.equal(timers.length, 0);
  context.stateIssue = () => null;
  context.scheduleAutoFill('Quote');
  assert.equal(timers.length, 1);
  // The dock holds Fill this page, and offers Fill anyway, which says the state is right first.
  const held = dockHarness({ carrier: { id: 'progressive', name: 'Progressive' }, issue }).dock();
  assert.deepEqual([held.phase, held.button, held.disabled, held.alt, held.altLabel], ['hold', 'fill', true, 'fill-anyway', 'Fill anyway']);
  // The dock's alternative asks with what it offers (its data-go: test/panel/steps-view.test.jsx).
  assert.match(SIDEPANEL, /alt: \(go\) => \{\s+if \(go === 'fill-anyway'\) dismissState\(\);\s+fillPage\(\);\s+\},/);
});

test('"<state> is right" lets the quote state stand for this intake only, and for this pick', async () => {
  const { stateMismatch } = await import('../src/quote-state.js');
  const session = { intakeId: 'intake-1' };
  const pick = { carrier: 'progressive', code: 'UT', dismissed: null };
  const state = { tab: { id: 7, carrier: { id: 'progressive' } }, intake: { record: { garaging: { state: 'FL' } } }, quoteStates: new Map([[7, pick]]) };
  let drawn = 0;
  const context = { state, stateMismatch, usage: { currentSession: () => session }, showStateNote() { drawn++; }, renderSteps() { drawn++; } };
  vm.runInNewContext(['stateIssue', 'dismissState'].map(extractFunction).join('\n'), context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.stateIssue())), { picked: 'Utah', intake: 'Florida', pick: { carrier: 'progressive', code: 'UT', dismissed: null }, intakeId: 'intake-1' });
  context.dismissState();
  assert.equal(pick.dismissed, 'intake-1|UT');
  assert.equal(context.stateIssue(), null);
  assert.equal(drawn, 2, 'the note and the steps (and the dock) are drawn again');
  // Nothing to dismiss: nothing changes.
  context.dismissState();
  assert.deepEqual([pick.dismissed, drawn], ['intake-1|UT', 2]);
  // Another intake hears it again; so does this one, for another pick.
  session.intakeId = 'intake-2';
  assert.equal(context.stateIssue()?.picked, 'Utah');
  session.intakeId = 'intake-1';
  pick.code = 'VA';
  assert.equal(context.stateIssue()?.picked, 'Virginia');
});

test('a page with nothing to fill and nothing left offers Continue, a fill that replaces nothing', () => {
  const dock = extractFunction('dockFor');
  assert.match(dock, /if \(report\?\.empty\) return continueSaid\(\{ \.\.\.report, tabId: state\.tab\.id \}, carrier\);/);
  assert.ok(dock.indexOf('report?.empty') < dock.indexOf('if (report?.fields)'), 'before the page-with-questions word');
  // The dock's Fill asks with its `go` (test/panel/steps-view.test.jsx), and a Continue fills nothing over.
  assert.match(SIDEPANEL, /fill: \(go\) => fillPage\(\{ continuing: go === 'continue' \}\),/);
  assert.match(extractFunction('fillPage'), /const overwrite = auto \|\| confirmed \|\| continuing \? false : switchOn\('overwrite', 'overwrite'\);/);
  // What the dock says keeps dockFor's word, its `go` included.
  const state = { settingsOpen: false, filling: false, reportFor: { at: 1700 } };
  const word = { phase: 'ready-continue', title: 'Ready for Continue', button: 'fill', label: 'Continue', go: 'continue', alt: 'fill-again' };
  const marked = [];
  const context = { state, dockFor: () => word, markTab: (d) => marked.push(d), noteTurn: () => false, pausedSaid: () => '' };
  vm.runInNewContext(extractFunction('renderDock'), context);
  context.renderDock();
  assert.deepEqual({ ...state.dock }, { ...word, hidden: false, report: '1700', busy: false, paused: '' });
  // The quote's tab in the tab strip follows the same word (tab-mark.js, test/tab-mark.test.mjs).
  assert.deepEqual(marked, [word]);
  // While a fill runs it is about no report and holds Fill. Settings open hides the dock, except
  // its Stop while a fill runs (audit 2026-11-07, UX-02: Settings was the one screen with no Stop).
  Object.assign(state, { filling: true, settingsOpen: true });
  context.dockFor = () => ({ phase: 'filling', title: 'Reading the page…', button: 'fill-stop', label: 'Stop' });
  context.renderDock();
  assert.deepEqual([state.dock.report, state.dock.busy, state.dock.hidden], ['', true, false]);
  context.dockFor = () => word;
  context.renderDock();
  assert.equal(state.dock.hidden, true, 'any other word is hidden under Settings');
  // Settings' Filling note says a switch changed meanwhile reaches what is filled after, and the fill
  // under way only while it gets ready (reviews of #389): each fill, a follow-up's included, reads
  // Continue's switch again and Check answers before Continue (fillOptions' hold) as it asks the kit.
  for (const name of ['fillPage', 'autoFill']) assert.match(extractFunction(name), /ctx\.settings\.autoAdvance = switchOn\('autoAdvance', 'auto-advance'\);[\s\S]*= fillOptions\(carrier, [\s\S]*?__raterKit\?\.fill\(p, o\), \[plan, options\]\)/, name);
  assert.match(SIDEPANEL, /const fillOptions = [^\n]*\n(?:[^\n]*\n)*?  hold: switchOn\('checkBeforeContinue', 'check-continue'\),/);
  // Opening or closing Settings draws the dock again (showScreen).
  assert.match(extractFunction('showScreen'), /renderDock\(\);\n\}$/);
});

// Settings closed with keyboard focus inside it gives focus back to its button in the header, however
// it closed: Done and Escape did, but a new intake loaded while
// it was open (intake.js) left focus on a hidden box, so the next Tab started from the page's top.
test('Settings closed with focus in it gives focus back to its button, however it closed', () => {
  const document = { activeElement: null };
  const nodes = {};
  const el = (id) => (nodes[id] ??= { id, hidden: false, attrs: {}, inside: [], setAttribute(k, v) { this.attrs[k] = v; },
    contains(n) { return n === this || this.inside.includes(n); }, focus() { document.activeElement = this; } });
  const box = { id: 'agent-initials' };
  el('settings').inside.push(box);
  const state = { intake: {}, settingsOpen: true, view: 'check' };
  const context = { state, document, $: el, renderDock() {} };
  vm.runInNewContext(['showScreen', 'closeSettings'].map(extractFunction).join('\n'), context);
  context.showScreen();
  document.activeElement = box;
  // Closed by the panel itself (a new intake: intake.js sets settingsOpen and draws).
  state.settingsOpen = false;
  context.showScreen();
  assert.deepEqual([el('settings').hidden, document.activeElement?.id, el('settings-btn').attrs['aria-expanded']], [true, 'settings-btn', 'false']);
  // Focus elsewhere (the page's answers) stays where it is.
  state.settingsOpen = true;
  context.showScreen();
  const row = { id: 'step-fill' };
  document.activeElement = row;
  state.settingsOpen = false;
  context.showScreen();
  assert.equal(document.activeElement, row);
  // Done, Escape and its button close it through closeSettings, which always gives its button focus.
  state.settingsOpen = true;
  context.showScreen();
  context.closeSettings();
  assert.deepEqual([state.settingsOpen, el('settings').hidden, document.activeElement?.id], [false, true, 'settings-btn']);
  const wire = extractFunction('wire');
  assert.match(wire, /\$\('settings-btn'\)\.addEventListener\('click', \(\) => \{ if \(state\.settingsOpen\) closeSettings\(\); else openSettings\(\); \}\);/);
  assert.match(wire, /done: \(\) => closeSettings\(\),/);
  assert.match(wire, /\{ el: \$\('settings'\), open: !!state\.settingsOpen, close: closeSettings \},\n\s+\]\)\);/);
});

// Audit 2026-11-07, FLOW-13: after a Stop or an error, every later page on that tab stopped filling
// itself until the agent's own Fill, and on the next page the dock read as if nothing were different.
test('automatic filling paused on the tab in front is said under the dock\'s word, on every page, until a Fill lifts it', () => {
  const state = { intake: {}, tab: { id: 7, carrier: { id: 'progressive' } }, autoPaused: true, filling: false, switches: { autoPages: true, autoFollowUps: true } };
  const context = { state, $: () => null };
  vm.runInNewContext(['pausedSaid', 'switchOn'].map(extractFunction).join('\n') + `\n${SIDEPANEL.match(/const PAUSE_QUIET = [^\n]+/)[0]}`, context);
  const said = 'Automatic filling is paused on this tab. Your next Fill turns it back on.';
  for (const phase of ['ready', 'needs', 'ready-continue', 'check', 'stopped-fill', 'error', 'yours']) assert.equal(context.pausedSaid({ phase }), said, phase);
  // Not where nothing fills, nor while a fill runs.
  for (const phase of ['start', 'off', 'portal', 'stopped', 'finished', 'filling', 'elsewhere']) assert.equal(context.pausedSaid({ phase }), '', phase);
  state.filling = true;
  assert.equal(context.pausedSaid({ phase: 'ready' }), '');
  state.filling = false;
  // Nothing to pause with both switches off; nothing said once a Fill lifted it, or off the raters.
  state.switches = { autoPages: false, autoFollowUps: false };
  assert.equal(context.pausedSaid({ phase: 'ready' }), '');
  state.switches = { autoPages: false, autoFollowUps: true };
  assert.equal(context.pausedSaid({ phase: 'ready' }), said);
  state.autoPaused = false;
  assert.equal(context.pausedSaid({ phase: 'ready' }), '');
  state.autoPaused = true;
  state.tab = { id: 7, carrier: null };
  assert.equal(context.pausedSaid({ phase: 'ready' }), '');
  // The dock carries it (renderDock), and the agent's own Fill lifts it (fillPage).
  assert.match(extractFunction('renderDock'), /busy: !!state\.filling, paused: pausedSaid\(d\) \};/);
  assert.match(extractFunction('fillPage'), /if \(!auto && state\.autoPaused\) \{ state\.autoPaused = false;/);
  assert.match(extractFunction('fillPage'), /if \(!auto\) releasePortal\(state\.tab\.id\);/);
});

// W43-42 (Progressive, 2026-10-22): a 29-second automatic follow-up fill showed no rows until it
// ended. An automatic fill is watched as the agent's is; its rows show from the first answer in.
test('an automatic fill lists its answers as they go in, from the first one', async () => {
  const t = fillHarness();
  let watched = null;
  t.context.watchFill = (ctx) => { watched = ctx.run; return () => { watched = `${watched}:stopped`; }; };
  const run = t.context.autoFill('/quote-A');
  await t.started;
  const f = t.state.fillingFor;
  assert.deepEqual([f?.auto, f?.tabId, watched === f?.run], [true, 7, true]);
  t.release(t.results);
  await run;
  assert.equal(t.state.fillingFor, null);
  assert.match(watched, /:stopped$/);
  // Shown once a row is in, or once it has gone on a while (fillShown, below), never for a quick
  // follow-up that has answered nothing yet: the dock here, the live list in test/panel/live-view.test.jsx.
  assert.match(extractFunction('dockFor'), /if \(state\.filling && fillShown\(f\)\) return fillingSaid\(f\);/);
});

test('watchFill says a quiet automatic fill as one once it has gone on QUIET_MS, and autoFill holds the dock from its start', async () => {
  const ticks = [];
  let drawn = 0;
  const state = { fillingFor: { run: 'r', auto: true, rows: [], started: 1000 } };
  let now = 1000;
  const context = { state, inExtension: true, QUIET_MS: 1500, UNANSWERED_MS: 5000, Date: { now: () => now }, renderSteps: () => { drawn++; },
    setInterval: (fn) => { ticks.push(fn); return 1; }, clearInterval() {}, worldFor: () => 'ISOLATED', fillRunning() {}, fillEnded() {},
    chrome: { scripting: { executeScript: async () => [] } } };
  vm.runInNewContext(extractFunction('watchFill'), context);
  context.watchFill({ run: 'r', tabId: 7, carrier: {} });
  now = 2000;
  await ticks[0]();
  assert.equal(!!state.fillingFor.shown, false);
  now = 2600;
  await ticks[0]();
  assert.deepEqual([state.fillingFor.shown, drawn > 0], [true, true]);
  assert.match(extractFunction('autoFill'), /state\.filling = true;\n\s+state\.autoPending = false;\n\s+\/\/[^\n]*\n\s+renderSteps\(\);/);
  assert.match(extractFunction('autoFill'), /auto: true, started: Date\.now\(\) \};/);
});

test('the business profile is logged on load, after a correction settles, and on opening, only when it changed', async () => {
  const { intakeProfile, redactor } = await import('../src/usage.js');
  const { redactionTerms } = await import('../src/plan.js');
  const logged = [];
  const timers = [];
  const record = { applicant: { name: 'Sample Co' }, garaging: { state: 'TX' }, operations: { businessClass: 'Freight Hauler' }, drivers: [], vehicles: [], trailers: [], coverage: {} };
  const sandbox = {
    state: { intake: { record } }, PROFILE_DELAY: 15_000, profileTimer: null, intakeProfile, redactor, redactionTerms,
    usage: { currentSession: () => ({ id: 's1' }), log: (e) => logged.push(e) },
    save: async () => logged.push('save'),
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: () => {},
  };
  vm.createContext(sandbox);
  vm.runInContext(['logProfile', 'profileLater'].map(extractFunction).join('\n'), sandbox);
  assert.equal(sandbox.logProfile(), true);
  assert.equal(logged[0].type, 'intake_profile');
  assert.equal(logged[0].business.state, 'TX');
  assert.equal(sandbox.logProfile(), false, 'the same profile again is not logged');
  record.garaging.state = 'OK';
  sandbox.profileLater();
  assert.equal(timers.at(-1).ms, 15_000, 'a correction waits for the agent to finish');
  timers.at(-1).fn();
  await Promise.resolve();
  assert.deepEqual([logged.length, logged[1].business.state, logged[2]], [3, 'OK', 'save'], 'the corrected profile, then saved with the intake');
  sandbox.usage.currentSession = () => null;
  record.garaging.state = 'KS';
  assert.equal(sandbox.logProfile(), false, 'no quote session, nothing logged');

  // One still waiting stays with its own quote: logged before the intake is replaced or cleared.
  assert.match(extractFunction('loadFile'), /if \(profileTimer\) logProfile\(\);\n\s+if \(state\.intake\) usage\.log\(\{ type: 'intake_closed', reason: reset \? 'reset' : 'replaced' \}\);/);
  assert.match(extractFunction('loadFile'), /await logSettings\('intake'\);\n\s+logProfile\(\);/);
  assert.match(extractFunction('clearClient'), /if \(profileTimer\) logProfile\(\);\n\s+usage\.log\(\{ type: 'intake_closed', reason: 'cleared' \}\);/);
  assert.match(extractFunction('agentEdit'), /usage\.log\(\{ type: 'intake_edit'[^\n]*\n\s+profileLater\(\);/);
  assert.match(extractFunction('init'), /logSettings\('opened'\);\n[^\n]*\n\s+if \(logProfile\(\)\) save\(\);/);
});

// Review of PR #149: the wiring above was checked by its order only. Here loadFile runs, with timers
// that really cancel: a correction's profile still waiting when another intake is loaded is logged
// under its own quote, before that quote is closed, and no timer outlives the switch.
test('a profile still waiting when another intake is loaded goes to its own quote, and its timer is gone', async () => {
  const { intakeProfile, redactor } = await import('../src/usage.js');
  const { redactionTerms } = await import('../src/plan.js');
  const records = { a: { garaging: { state: 'TX' }, drivers: [], vehicles: [], trailers: [] }, b: { garaging: { state: 'FL' }, drivers: [], vehicles: [], trailers: [] } };
  let loading = 'a', session = null, n = 0;
  const logged = [];
  const timers = new Map();
  const state = { intake: null, tabSessions: new Map(), layoutPending: null, aiCache: new Map() };
  const context = { state, doneRestored: new Set(), DEFAULT_MODEL: 'gpt-6-luna', POLICY_VERSION: 'policy',
    aiFingerprint: JSON.stringify, aiSafeText: String, aiPersistQueue: Promise.resolve(), aiRetiredSignatures: new Set(),
    aiPendingStore: { get: async () => [], set: async () => {} },
    usage: { currentSession: () => session, startSession: (intakeId) => (session = { id: `s${++n}`, intakeId }), log: (e) => logged.push({ ...e, session: session?.id }) },
    $: () => ({}), pdfjs: {}, readIntakeFields: async () => ({ synthetic: true }), readIntakePlaces: async () => null, keepPdf: async () => {},
    readIntake: () => ({ record: records[loading], warnings: [] }), intakeSummary: async () => ({ intakeId: loading }),
    store: { set: async () => {} }, pruneAgentRecords: async () => [], testIntakes: { get: async () => [] }, logSettings: async () => {}, platformOf: () => ({ os: null, chrome: null }), uploadNow() {},
    save: async () => {}, render() {}, refreshTab() {}, reviewClaimsBox() {}, reviewIntake() {}, verifyIntakeAddress() {}, dropReports() {}, clientNote() {},
    PROFILE_DELAY: 15_000, profileTimer: null, intakeProfile, redactor, redactionTerms, fillsHeld: async () => false,
    setTimeout: (fn) => { timers.set(timers.size + 1, fn); return timers.size; }, clearTimeout: (id) => timers.delete(id) };
  vm.runInNewContext(['aiOriginRecord', 'aiCacheSignature', 'aiPendingRecord', 'aiDecisionBlocks', 'persistAiPending', 'restoreAiPending',
    'discardAiSuggestions', 'cancelLayouts', 'holdLayouts', 'resetViews', 'saveViews', 'loadFile', 'keepWork', 'workSaid', 'logProfile', 'profileLater', 'firstView'].map(extractFunction).join('\n'), context);
  const pdf = { name: 'synthetic.pdf', arrayBuffer: async () => new ArrayBuffer(1) };
  await context.loadFile(pdf);
  records.a.garaging.state = 'OK';
  context.profileLater();
  assert.equal(timers.size, 1, 'the corrected profile waits');
  loading = 'b';
  await context.loadFile(pdf);
  const seen = logged.filter((e) => ['intake_loaded', 'intake_profile', 'intake_closed'].includes(e.type)).map((e) => [e.type, e.session, e.business?.state ?? null]);
  assert.deepEqual(seen, [
    ['intake_loaded', 's1', null], ['intake_profile', 's1', 'TX'],
    ['intake_profile', 's1', 'OK'], ['intake_closed', 's1', null],
    ['intake_loaded', 's2', null], ['intake_profile', 's2', 'FL'],
  ]);
  assert.equal(timers.size, 0, 'no timer outlives the switch');
});

// Audit 2026-11-07 (FLOW-10, LIVE-03): every kit call put the 211 KB kit into every frame first,
// every 150 ms while a Continue's next step drew. It goes only into a frame without this build of it.
test('runKit puts the kit only into frames that lack this build, and calls again where a document was replaced meanwhile', async () => {
  const kitOf = (build) => (build ? { version: 94, build, value: () => `kit ${build}` } : undefined);
  // The tab's frames: each a document (id) and the kit's build in it.
  const frames = new Map([[0, { doc: 'd0', kit: null }], [1, { doc: 'd1', kit: null }]]);
  const injected = [];
  let calls = 0;
  let beforeCall = null;
  const context = {
    worldFor: () => 'ISOLATED',
    chrome: { scripting: { executeScript: async ({ target, files, func, args = [] }) => {
      calls++;
      const ids = target.allFrames ? [...frames.keys()] : target.frameIds;
      if (files) {
        if (files.some((f) => f.endsWith('pagekit.js'))) injected.push(ids);
        for (const id of ids) frames.get(id).kit = 'b2';
        return ids.map((id) => ({ frameId: id, documentId: frames.get(id).doc }));
      }
      if (func.name !== 'kitIn' && beforeCall) { beforeCall(); beforeCall = null; }
      return ids.map((id) => {
        // The frame's globals, as the panel's functions (here) and the test's read them.
        context.__raterKit = globalThis.__raterKit = kitOf(frames.get(id).kit);
        try {
          return { frameId: id, documentId: frames.get(id).doc, result: func(...args) ?? null };
        } finally {
          delete globalThis.__raterKit;
        }
      });
    } } },
  };
  context.framesReady = async () => null;
  vm.createContext(context);
  const declared = (re) => SIDEPANEL.match(re)?.[0] ?? '';
  vm.runInContext(`${declared(/const kitIn = .*;/)}\n${declared(/const kitBuild = .*;/)}\n${['injectKit', 'runKit'].map(extractFunction).join('\n')}`, context);
  const read = () => globalThis.__raterKit?.value() ?? null;
  const carrier = { id: 'amwins' };
  // The first call: the kit goes into every frame (its build learned there).
  assert.deepEqual(plainResults(await context.runKit(1, carrier, read)), ['kit b2', 'kit b2']);
  assert.deepEqual(JSON.parse(JSON.stringify(injected)), [[0, 1]]);
  // Then: no frame gets it again, call after call; two calls each, the check and the call.
  calls = 0;
  for (let i = 0; i < 5; i++) assert.deepEqual(plainResults(await context.runKit(1, carrier, read)), ['kit b2', 'kit b2']);
  assert.deepEqual([injected.length, calls], [1, 10]);
  // A frame's new document, and another's earlier build: only those get the kit.
  frames.set(1, { doc: 'd1b', kit: null });
  frames.get(0).kit = 'b1';
  assert.deepEqual(plainResults(await context.runKit(1, carrier, read)), ['kit b2', 'kit b2']);
  assert.deepEqual(JSON.parse(JSON.stringify(injected.at(-1))), [0, 1]);
  frames.set(1, { doc: 'd1c', kit: null });
  await context.runKit(1, carrier, read);
  assert.deepEqual(JSON.parse(JSON.stringify(injected.at(-1))), [1]);
  // The top frame's document replaced between the check and the call: it gets the kit, and the call again.
  const before = injected.length;
  beforeCall = () => frames.set(0, { doc: 'd0b', kit: null });
  assert.deepEqual(plainResults(await context.runKit(1, carrier, read)), ['kit b2', 'kit b2']);
  assert.deepEqual(JSON.parse(JSON.stringify(injected.slice(before))), [[0]]);
  // Asked for the top frame only: only it is checked and called.
  calls = 0;
  assert.deepEqual(plainResults(await context.runKit(1, carrier, read, [], [0])), ['kit b2']);
  assert.equal(calls, 2);
});
const plainResults = (results) => JSON.parse(JSON.stringify(results.map((r) => r.result)));

test('the panel keeps only the recorded tab\'s trace events, redacted with their frame and a fill by their time, and says it took them', () => {
  const kept = [];
  const state = { filling: false, recording: null };
  const steps = [];
  const context = { state, momentAfterRun() {}, knownStep: (carrier, s) => { steps.push([carrier.id, s]); return null; },
    stampEvents: (events, opts) => events.map((e) => ({ ...e, frame: opts.frame, filling: opts.fillingAt(e.t), step: opts.stepName(e.step ?? ''), label: opts.redact(e.label) })) };
  vm.runInNewContext(extractFunction('onTraceMessage'), context);
  const replies = [];
  const send = (msg, tabId, frameId = 0) => context.onTraceMessage(msg, { tab: { id: tabId }, frameId }, (r) => replies.push(r));
  send({ ra: 'trace', events: [{ kind: 'click', t: 1, label: 'x' }] }, 4);
  // A fill ran from 3 to 5: the panel gets the batch afterwards, and still dates each event.
  state.recording = { tabId: 4, carrier: { id: 'progressive' }, fills: [{ start: 3, end: 5 }], redact: (s) => s.replace('Sam', '[client]'), store: { add: (events) => kept.push(...events) } };
  send({ ra: 'trace', events: [{ kind: 'click', t: 2, label: 'Sam' }] }, 5);
  send({ ra: 'usage', events: [{ kind: 'click', t: 3, label: 'Sam' }] }, 4);
  send({ ra: 'trace', events: [{ kind: 'click', t: 4, label: 'Sam', step: 'About Sam' }, { kind: 'click', t: 6, label: 'x' }], dropped: 3 }, 4, 2);
  assert.deepEqual(kept.map((e) => [e.kind, e.t < 10 ? e.t : 'now', e.frame, e.filling ?? null, e.label ?? null, e.dropped ?? null]), [
    ['click', 4, 2, true, '[client]', null], ['click', 6, 2, false, 'x', null], ['gap', 'now', 2, null, null, 3],
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(steps.filter(([, s]) => s))), [['progressive', 'About Sam']], 'steps go through the carrier\'s step names');
  assert.deepEqual(JSON.parse(JSON.stringify(replies)), [{ ok: true }], 'only the batch it kept is answered');
  // Settings draws its card only when wire gives it the recording's buttons (settings-view.jsx; Vitest
  // checks it hidden without them), which it does only where the build may record.
  const view = fs.readFileSync(new URL('../sidepanel/panel/settings-view.jsx', import.meta.url), 'utf8');
  assert.match(view, /<div id="devrec" className="devrec" hidden=\{!act\}>/, 'hidden unless the panel sees a build that may record');
  assert.match(view, /<DevRecording act=\{act\.devrec\} \/>/);
  const wire = extractFunction('wire');
  assert.match(wire, /const recordable = inExtension && canRecord\(usage\.build\(\)\.channel\);/);
  assert.match(wire, /const devrecActs = \{ start: \(\) => startRecording\(\),[^\n]*\};\n/);
  assert.match(wire, /\n    devrec: recordable \? devrecActs : null,\n/);
  // The footer's pill too (REC-17), only where the build may record.
  assert.match(wire, /mountRecordingLine\(\$\('recording-root'\), recordable \? devrecActs : null\);/);
  assert.match(wire, /if \(recordable\) \{\s+chrome\.runtime\.onMessage\.addListener\(onTraceMessage\);/, 'its trace is taken there only');
});

test('loading another client\'s intake stops and saves the recording, redacted with the first client\'s', async () => {
  const { redactor } = await import('../src/usage.js');
  const { redactionTerms } = await import('../src/plan.js');
  const records = { a: { garaging: { state: 'TX' }, drivers: [], vehicles: [], trailers: [] }, b: { garaging: { state: 'FL' }, drivers: [], vehicles: [], trailers: [] } };
  let loading = 'a', session = null, n = 0;
  const stopped = [];
  const state = { intake: null, tabSessions: new Map(), layoutPending: null, aiCache: new Map(), recording: null };
  const context = { state, doneRestored: new Set(), DEFAULT_MODEL: 'gpt-6-luna', POLICY_VERSION: 'policy',
    aiFingerprint: JSON.stringify, aiSafeText: String, aiPersistQueue: Promise.resolve(), aiRetiredSignatures: new Set(),
    aiPendingStore: { get: async () => [], set: async () => {} },
    usage: { currentSession: () => session, startSession: (intakeId) => (session = { id: `s${++n}`, intakeId }), log() {} },
    $: () => ({}), pdfjs: {}, readIntakeFields: async () => ({ synthetic: true }), readIntakePlaces: async () => null, keepPdf: async () => {},
    readIntake: () => ({ record: records[loading], warnings: [] }), intakeSummary: async () => ({ intakeId: loading }),
    store: { set: async () => {} }, pruneAgentRecords: async () => [], testIntakes: { get: async () => [] }, logSettings: async () => {}, platformOf: () => ({ os: null, chrome: null }), uploadNow() {},
    save: async () => {}, render() {}, refreshTab() {}, reviewClaimsBox() {}, reviewIntake() {}, verifyIntakeAddress() {}, dropReports() {}, clientNote() {},
    PROFILE_DELAY: 15_000, profileTimer: null, intakeProfile: () => null, redactor, redactionTerms, logProfile() {}, profileLater() {}, fillsHeld: async () => false,
    stopRecording: async (why) => { stopped.push([why, state.intake?.record.garaging.state]); state.recording = null; },
    setTimeout: () => 1, clearTimeout() {} };
  vm.runInNewContext(['aiOriginRecord', 'aiCacheSignature', 'aiPendingRecord', 'aiDecisionBlocks', 'persistAiPending', 'restoreAiPending',
    'discardAiSuggestions', 'cancelLayouts', 'holdLayouts', 'resetViews', 'saveViews', 'loadFile', 'keepWork', 'workSaid', 'firstView'].map(extractFunction).join('\n'), context);
  const pdf = { name: 'synthetic.pdf', arrayBuffer: async () => new ArrayBuffer(1) };
  await context.loadFile(pdf);
  state.recording = { tabId: 4 };
  // The same PDF again keeps the recording: the same client.
  await context.loadFile(pdf);
  assert.deepEqual(stopped, []);
  loading = 'b';
  await context.loadFile(pdf);
  assert.equal(stopped.length, 1);
  assert.match(stopped[0][0], /recording stopped/);
  assert.equal(stopped[0][1], 'TX', 'stopped while the first client was still the intake');
});

// Audit 2026-11-07, FLOW-02: Clear and Change file let a running fill go on entering the earlier
// intake's answers for the rest of its rounds. Now the fill, on any tab, gets Stop's stop first and
// is waited for, with no fill starting meanwhile (`resetting`), before the intake changes.
function intakeChangeHarness({ fillEndMs = 15000 } = {}) {
  const seen = { stops: [], order: [], logged: [] };
  const intakeA = { record: { garaging: { state: 'TX' }, drivers: [], vehicles: [], trailers: [], applicant: { name: 'A' } }, done: [], agentEdited: [], warnings: [] };
  let session = { id: 's1', intakeId: 'a' };
  // A fill on tab 9 while the panel shows tab 4: it ends a little after its stop reaches the page.
  const state = { intake: intakeA, tab: { id: 4 }, filling: true, resetting: false, fillingFor: { run: 'run-1', tabId: 9, carrier: { id: 'progressive' }, stopping: false },
    tabSessions: new Map(), layoutPending: null, aiCache: new Map(), recording: null };
  const ends = () => setTimeout(() => { seen.order.push(['fill ended', state.intake === intakeA]); state.filling = false; state.fillingFor = null; }, 20);
  const context = { state, Date, Promise, setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 5)), clearTimeout, FILL_END_MS: fillEndMs, doneRestored: new Set(),
    DEFAULT_MODEL: 'gpt-6-luna', POLICY_VERSION: 'policy', aiFingerprint: JSON.stringify, aiSafeText: String, aiPersistQueue: Promise.resolve(), aiRetiredSignatures: new Set(),
    aiPendingStore: { get: async () => [], set: async () => {} },
    usage: { currentSession: () => session, startSession: (intakeId) => (session = { id: 's2', intakeId }), restoreSession: (s) => { session = s; }, log: (e) => { seen.order.push([e.type, state.resetting]); seen.logged.push(e); } },
    pageOf: () => '/quote',
    $: () => ({}), pdfjs: {}, readIntakeFields: async () => ({ synthetic: true }), readIntakePlaces: async () => null, keepPdf: async () => {}, forgetPdf: async () => {},
    readIntake: () => ({ record: { garaging: { state: 'FL' }, drivers: [], vehicles: [], trailers: [] }, warnings: [] }), intakeSummary: async () => ({ intakeId: 'b' }),
    store: { set: async () => {}, remove: async () => {} }, pruneAgentRecords: async () => [], clearAgentKeys: async () => {}, testIntakes: { get: async () => [] }, logSettings: async () => {},
    platformOf: () => ({ os: null, chrome: null }), uploadNow() {}, save: async () => {}, render() {}, renderSite() {}, renderSteps() {}, refreshTab() {}, reviewIntake() {}, verifyIntakeAddress() {}, dropReports() {}, clientNote() {},
    profileTimer: null, logProfile() {}, stopRecording: async () => {}, worldFor: () => 'ISOLATED', fillsHeld: async () => false, holdFills: async () => true, releaseFills: async () => {}, FILLS_HELD_NOTE: 'held',
    chrome: { scripting: { executeScript: async ({ target }, ...rest) => { seen.stops.push([target.tabId, target.allFrames, state.intake === intakeA, state.resetting]); ends(); return []; } } } };
  // The stop goes with its run id (`args`), as Stop's does.
  context.chrome.scripting.executeScript = async (spec) => { seen.stops.push([spec.target.tabId, spec.args, state.intake === intakeA, state.resetting]); if (spec.args) ends(); return []; };
  vm.runInNewContext(['stopFill', 'stopFillFirst', 'aiOriginRecord', 'aiCacheSignature', 'aiPendingRecord', 'aiDecisionBlocks', 'persistAiPending', 'restoreAiPending',
    'discardAiSuggestions', 'cancelLayouts', 'holdLayouts', 'resetViews', 'saveViews', 'loadFile', 'keepWork', 'workSaid', 'firstView', 'clearClient'].map(extractFunction).join('\n'), context);
  return { state, seen, context, intakeA };
}

// CodeRabbit on PR #395, the maintainer 2026-11-07: after a New quote that failed, the intake's fills
// stay held (fillsHeld) through the same PDF loaded again, after a Clear or another intake too, and
// only New quote's own load lifts it; another intake isn't held.
test('a failed New quote holds its intake\'s fills through any load of it but New quote\'s own', async () => {
  const pdf = { name: 'client.pdf', arrayBuffer: async () => new ArrayBuffer(1) };
  const held = new Set(['a']);
  const harness = (intakeId) => {
    const t = intakeChangeHarness();
    t.state.filling = false;
    t.state.fillingFor = null;
    Object.assign(t.context, { intakeSummary: async () => ({ intakeId }), fillsHeld: async (id) => held.has(id) });
    return t;
  };
  let t = harness('a');
  await t.context.loadFile(pdf);
  assert.equal(t.state.newQuoteFailed, true, 'the same PDF again');
  await t.context.clearClient();
  await t.context.loadFile(pdf);
  assert.equal(t.state.newQuoteFailed, true, 'the same PDF after a Clear');
  await t.context.loadFile(pdf, { reset: true });
  assert.equal(t.state.newQuoteFailed, false, 'New quote\'s own load');
  t = harness('b');
  t.state.newQuoteFailed = true;
  await t.context.loadFile(pdf);
  assert.equal(t.state.newQuoteFailed, false, 'another intake, not held');
  // The panel opened again reads the hold once the saved intake is (restoreHold, below).
  const init = extractFunction('init');
  assert.ok(init.indexOf('await restoreHold();') > init.indexOf("state.intake = (await store.get('intake'))"), 'read once the saved intake is');
});

// The held intakes (core.js's whole section, as it is), as a panel, two panels and a panel opened
// again (its memory new) read them: kept in the session store; a hold that can't be saved says so
// (and New quote doesn't start); one that can't be read holds its intake; two panels holding two
// intakes at once each keep theirs (CodeRabbit on PR #395).
const HELD_SECTION = (() => {
  const core = fs.readFileSync(new URL('../sidepanel/panel/core.js', import.meta.url), 'utf8');
  return core.slice(core.indexOf('const FILLS_HELD'), core.indexOf('// A Clear\'s or New quote\'s catch'));
})();
function heldPanel(store, failed = []) {
  const context = { store, Set, Array, logCrash: () => {}, persistFailed: (what) => failed.push(what), state: { intake: null } };
  vm.createContext(context);
  vm.runInContext(`${HELD_SECTION}\n${extractFunction('restoreHold')}\nObject.assign(globalThis, { holdFills, releaseFills, fillsHeld, restoreHold, FILLS_HELD_NOTE });`, context);
  return context;
}
// A session store as chrome.storage.session answers: each call settles later, so two panels' calls
// interleave; `broken` fails writes, `unreadable` fails reads.
function sessionStore() {
  const kept = {};
  const later = () => new Promise((resolve) => setTimeout(resolve, 1));
  const store = { kept,
    get: async (k) => { await later(); if (store.unreadable) throw new Error('storage read failed'); return kept[k]; },
    set: async (k, v) => { await later(); if (store.broken) throw new Error('QUOTA_BYTES quota exceeded'); kept[k] = v; },
    remove: async (k) => { await later(); if (store.broken) throw new Error('storage write failed'); delete kept[k]; } };
  return store;
}
const openedOn = async (store, intakeId) => { const p = heldPanel(store); p.state.intake = { intakeId }; await p.restoreHold(); return [p.state.newQuoteFailed, p.state.clientNote ?? null]; };

// CodeRabbit on PR #395: a New quote whose hold can't be saved, then the panel opened again: the
// last quote's stored records (edit keys, helper actions) are all still there, the panel opened again
// restores them (core.js's own restore), and its next fill leaves the agent's edit alone and doesn't
// redo a helper already done; nothing is held that needn't be.
test('a New quote whose hold can\'t be saved removes nothing, and the panel opened again keeps every protection', async () => {
  const store = sessionStore();
  const session = { intakeId: 'abc' };
  // The stored records, as core.js keeps them (agentKeysStore, doneActionsStore).
  let keyRecords = [{ scope: 'abc', tabId: 4, page: 'Quote', keys: ['ref:Name'] }];
  const done = { 'abc:4': ['addVehicle:0'] };
  const panel = heldPanel(store);
  const state = { intake: { fileName: 'client.pdf', intakeId: 'abc' }, filling: false, tab: { id: 4, carrier: { id: 'geico' } }, tabSessions: new Map() };
  const notes = [];
  const context = { state, inExtension: true, File: class {}, intakePdfBytes: async () => new Uint8Array([1, 2]), usage: { currentSession: () => session },
    runKit: async () => [], clearAgentKeys: async () => { keyRecords = []; delete done['abc:4']; },
    loadFile: async () => {}, clientNote: (t) => notes.push(t), render: () => {},
    holdFills: panel.holdFills, releaseFills: panel.releaseFills, FILLS_HELD_NOTE: panel.FILLS_HELD_NOTE };
  vm.runInNewContext(extractFunction('newQuote'), context);
  store.broken = true;
  await context.newQuote();
  store.broken = false;
  assert.deepEqual([keyRecords.length, done['abc:4']], [1, ['addVehicle:0']], 'nothing removed');
  assert.match(notes.at(-1), /Nothing was changed: try New quote again/);
  // The panel opened again: not held, and its records back from the store.
  assert.deepEqual(await openedOn(store, 'abc'), [false, null], 'opened again: nothing held');
  const reopened = { state: { tab: { id: 4 }, agentKeys: new Map(), doneActions: new Set() }, usage: { currentSession: () => session }, Promise, Set,
    agentKeysStore: { get: async () => keyRecords }, doneActionsStore: { get: async (scope, tabId) => done[`${scope}:${tabId}`] ?? [] }, unitFormsStore: { get: async () => null } };
  vm.runInNewContext(`var doneActionsQueue = Promise.resolve();\n${SIDEPANEL.match(/const doneRestored = new Set\(\);/)[0]}\n${['restoreAgentKeys', 'restoreDoneActions', 'fillSkip'].map(extractFunction).join('\n')}\nObject.assign(globalThis, { fillSkip });`, reopened);
  await reopened.restoreAgentKeys(4);
  await reopened.restoreDoneActions(4);
  // Its next fill: the agent's edit is skipped (formScoped is false for this carrier), the helper isn't done again.
  reopened.formScoped = () => false;
  assert.deepEqual([...reopened.fillSkip(reopened.state.agentKeys, 'Quote', 'Quote', {})], ['ref:Name'], 'the agent\'s edit is left alone');
  assert.equal(reopened.state.doneActions.has('addVehicle:0'), true, 'the vehicle already added isn\'t added again');
});

// Real Chromium, 2026-11-22: a call made in every frame comes back only once each frame's document
// has loaded, so an iframe whose page never answered held every fill, Stop and Clear, and with the
// calls bounded each one still waited four seconds and then went into the top frame alone. A read
// made at once says which frames may not have loaded; each of those is asked by itself, once, and one
// that doesn't answer is left out of the calls until it does.
test('the frames a call is made in leave out one whose document never loads, until it does', async () => {
  const noted = [];
  const asked = [];
  // The panel told that a frame left out answered after all.
  const late = [];
  let frames = [];
  // The frames' own calls still unanswered, by frame.
  const pending = new Map();
  const context = {
    Promise, readyDocs: new Set(), stuckDocs: new Set(), FRAME_READY_MS: 40, setTimeout, clearTimeout, frameLate: (tabId) => { late.push(tabId); },
    noteFrameTimeout: (tabId, what) => { noted.push([tabId, what]); },
    chrome: { scripting: { executeScript: ({ target, injectImmediately, func }) => {
      if (injectImmediately) {
        assert.equal(target.allFrames, true, 'the read is made in every frame, at once');
        return Promise.resolve(frames.map((f) => { context.document = { readyState: f.loading ? 'loading' : 'complete' }; context.location = { href: f.blank ? 'about:blank' : 'https://carrier.test/' };
          try { return { frameId: f.id, documentId: f.doc, result: func() }; } finally { delete context.document; delete context.location; } }));
      }
      const [id] = target.frameIds;
      asked.push(id);
      const f = frames.find((x) => x.id === id);
      if (!f.never) return Promise.resolve([{ frameId: id, result: true }]);
      return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); });
    } } },
  };
  vm.runInNewContext(extractFunction('framesReady'), context);
  // Every frame loaded: all are called as one, and none is asked by itself.
  frames = [{ id: 0, doc: 'd0' }, { id: 3, doc: 'd3' }];
  assert.equal(await context.framesReady(1), null);
  assert.deepEqual(asked, []);
  // A frame still on its first, empty document whose page never answers (5), one still loading that
  // never ends (6), an empty one that is just empty (7) and one loading that answers (8).
  frames = [{ id: 0, doc: 'd0', loading: true }, { id: 3, doc: 'd3' }, { id: 5, doc: 'd5', blank: true, never: true }, { id: 6, doc: 'd6', loading: true, never: true },
    { id: 7, doc: 'd7', blank: true }, { id: 8, doc: 'd8', loading: true }];
  assert.deepEqual([...await context.framesReady(1)], [0, 3, 7, 8], 'the top frame is never left out');
  assert.deepEqual(asked.splice(0), [5, 6, 7, 8], 'only the frames that may not have loaded are asked, and never the top one');
  assert.deepEqual(noted.splice(0), [[1, 'frame not ready'], [1, 'frame not ready']]);
  // From then on neither is waited for, nor asked again, and the ones that answered aren't either.
  const before = Date.now();
  assert.deepEqual([...await context.framesReady(1)], [0, 3, 7, 8]);
  assert.ok(Date.now() - before < 10, 'no wait');
  assert.deepEqual([asked.splice(0), noted], [[], []]);
  // The empty frame's page came in the end: its own call comes back, and it is called again.
  assert.deepEqual(late, [], 'a frame that answered in time is no news');
  pending.get(5).resolve([{ frameId: 5, result: true }]);
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual(late, [1], 'the panel is told, so the recorder goes into it');
  assert.deepEqual([...await context.framesReady(1)], [0, 3, 5, 7, 8]);
  // A frame that went (its call rejects) isn't remembered as stuck: another document there is asked anew.
  pending.get(6).reject(new Error('Frame with ID 6 was removed.'));
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(context.stuckDocs.size, 0);
  assert.deepEqual(late, [1], 'and a frame that went is no news');
  // An empty frame is waited for as long as a loading one: its page may only be slow.
  assert.doesNotMatch(extractFunction('framesReady'), /BLANK/);
  // No page to ask (a tab gone, a page the extension can't script): the call itself says so.
  context.chrome.scripting.executeScript = () => Promise.reject(new Error('No tab with id: 1'));
  assert.equal(await context.framesReady(1), null);
  // The calls made in every frame take those frames; a caller's own frames are its own.
  assert.match(extractFunction('runKit'), /let loaded = frameIds \? null : await framesReady\(tabId\);\s+let target = \{ tabId, \.\.\.\(frameIds \? \{ frameIds \} : loaded \? \{ frameIds: loaded \} : \{ allFrames: true \}\) \};/);
  assert.match(extractFunction('ensureRecorder'), /let ready = await framesReady\(tabId\);\s+try \{\s+await inject\(ready \? \{ tabId, frameIds: ready \} : \{ tabId, allFrames: true \}\);/);
  // A frame named in a call went meanwhile: Chrome refuses the whole call (real Chromium, 2026-11-22:
  // "No frame with id 6 in tab with id …", where a call in every frame has one frame less), so the
  // frames are read again, once, and the call made in those.
  const calls = [];
  let lists = [[0, 5, 6], [0, 5]];
  const kit = {
    state: {}, worldFor: () => 'ISOLATED', kitIn: () => '99:b1', kitBuild: { now: '99:b1' }, injectKit: async () => [], noteFrameTimeout() {}, Promise, setTimeout, clearTimeout,
    framesReady: async () => lists.shift() ?? null,
    chrome: { scripting: { executeScript: ({ target, func }) => {
      calls.push([func === kit.kitIn ? 'check' : 'call', [...target.frameIds ?? ['all']]]);
      if (target.frameIds?.includes(6)) return Promise.reject(new Error('No frame with id 6 in tab with id 4'));
      return Promise.resolve((target.frameIds ?? [0]).map((id) => ({ frameId: id, documentId: `d${id}`, result: func === kit.kitIn ? '99:b1' : 'done' })));
    } } },
  };
  vm.runInNewContext(extractFunction('runKit'), kit);
  assert.deepEqual((await kit.runKit(4, {}, () => 'done')).map((r) => r.frameId), [0, 5]);
  assert.deepEqual(calls.splice(0), [['check', [0, 5, 6]], ['check', [0, 5]], ['call', [0, 5]]]);
  // And where it went between the check and the call itself.
  lists = [[0, 5], [0]];
  kit.chrome.scripting.executeScript = ({ target, func }) => {
    calls.push([func === kit.kitIn ? 'check' : 'call', [...target.frameIds]]);
    if (func !== kit.kitIn && target.frameIds.includes(5)) return Promise.reject(new Error('No frame with id 5 in tab with id 4'));
    return Promise.resolve(target.frameIds.map((id) => ({ frameId: id, documentId: `d${id}`, result: func === kit.kitIn ? '99:b1' : 'done' })));
  };
  assert.deepEqual((await kit.runKit(4, {}, () => 'done')).map((r) => r.frameId), [0]);
  assert.deepEqual(calls.splice(0), [['check', [0, 5]], ['call', [0, 5]], ['call', [0]]]);
  // A caller's own frames aren't read again: its error is its own.
  await assert.rejects(kit.runKit(4, {}, () => 'done', [], [5]), /No frame with id 5/);
  // The recorder's injection, the same.
  const targets = [];
  lists = [[0, 6], null];
  const rec = { state: { intake: {}, tab: { id: 4, carrier: { id: 'amwins' } }, filling: true, recording: null }, inExtension: true, tellRecorder: async () => {}, noteFrameTimeout() {}, Promise, setTimeout, clearTimeout,
    framesReady: async () => lists.shift(),
    chrome: { scripting: { executeScript: ({ target }) => { targets.push(target.frameIds ? [...target.frameIds] : 'all'); return target.frameIds?.includes(6) ? Promise.reject(new Error('No frame with id 6 in tab with id 4')) : Promise.resolve([]); } } } };
  vm.runInNewContext(extractFunction('ensureRecorder'), rec);
  await rec.ensureRecorder();
  assert.deepEqual(targets, [[0, 6], 'all']);
  // Stop and the fill's progress go in at once, which waits on no frame.
  assert.match(extractFunction('stopFill'), /executeScript\(\{ target, world: worldFor\(f\.carrier\), injectImmediately: true,/);
  assert.match(extractFunction('watchFill'), /allFrames: true \}, world: worldFor\(ctx\.carrier\), injectImmediately: true,\s+func: \(s\) => globalThis\.__raterKit\?\.progress/);
});

// `filling` let go of by an intake change (stopFillFirst) may be held by something else when the fill
// it was taken from ends, much later (a wedged call rejects as its page reloads). That fill's
// `finally` let go of it again whenever no fill was named (`fillingFor`, which a fill names only
// after its first waits and an AI apply or a row pick never does) and resumed the recorder under
// what was writing.
test('a fill an intake change let go of leaves the next holder\'s lock and the recorder alone as it ends', async () => {
  for (const auto of [false, true]) {
    const which = auto ? 'a follow-up' : 'a fill the agent asked for';
    const t = fillHarness();
    const told = [];
    t.context.tellRecorder = async (what) => { told.push(what); };
    if (auto) t.state.autoPages.add('/quote-A');
    const run = auto ? t.context.autoFill('/quote-A') : t.context.fillPage();
    await t.started;
    assert.equal(typeof t.state.fillingLock, 'string', `${which}: holds the lock by its run`);
    // stopFillFirst let go of it, and an AI apply took it since.
    Object.assign(t.state, { filling: false, fillingLock: null, fillingFor: null });
    Object.assign(t.state, { filling: true, fillingLock: 'ai-apply' });
    told.length = 0;
    t.reject(new Error('Frame was removed'));
    await run;
    assert.equal(t.state.filling, true, `${which}: the apply still holds it`);
    assert.equal(t.state.fillingLock, 'ai-apply', which);
    assert.deepEqual(told, [], `${which}: the recorder stays paused under the apply`);
    // With nothing holding it since, the fill still resumes the recorder it paused.
    const u = fillHarness();
    u.context.tellRecorder = async (what) => { told.push(what); };
    if (auto) u.state.autoPages.add('/quote-A');
    const left = auto ? u.context.autoFill('/quote-A') : u.context.fillPage();
    await u.started;
    Object.assign(u.state, { filling: false, fillingLock: null, fillingFor: null });
    told.length = 0;
    u.reject(new Error('Frame was removed'));
    await left;
    assert.deepEqual(told, ['resume'], which);
    assert.equal(u.state.filling, false, which);
  }
  // Everything that takes `filling` lets go of it only while it still holds it.
  for (const name of ['fillPage', 'autoFill', 'agentAnswer', 'applyAi']) {
    const body = extractFunction(name);
    assert.match(body, /^\s*state\.fillingLock = (?:ctx\.run|token|guardToken);$/m, `${name}: takes the lock by its own id`);
    assert.match(body, /if \(held\(\) \|\| !state\.filling\) await tellRecorder\('resume', [\w.]+\);\n(?:[\s\S]{0,400}?\n)?\s+if \(held\(\)\) \{ state\.fillingLock = null; state\.filling = false; \}/, name);
    assert.doesNotMatch(body, /^\s*state\.filling = false;/m, `${name}: never lets go of another's`);
  }
});

// The maintainer, 2026-10-23: on GEICO's last steps, in a short popped-out window, the header and the
// client strip went out of view, and the panel began at the answers. A hidden overflow is still a
// scroll container, and a focus() or scrollIntoView() scrolled the body once the header, the client
// strip and the dock outgrew the window. The body is clipped, so nothing can scroll it; the dock
// gives way (and scrolls) instead, and the middle keeps a minimum.
test('nothing scrolls the panel\'s body: it is clipped, and the dock shrinks before the header goes', () => {
  const css = panelStyles();
  const start = css.indexOf('\nbody {');
  const body = css.slice(start, css.indexOf('\n}', start));
  assert.match(body, /overflow: clip;/);
  assert.doesNotMatch(body, /overflow: hidden/);
  assert.match(css, /\.foot \{ flex: 0 1 auto; min-height: 0; overflow-y: auto;/);
  assert.match(css, /\.view \{ position: relative; flex: 1; min-height: 96px;/);
  // W44-10 (AmWINS' declaration, 2026-10-26): body's overflow passes to the viewport, where clip is
  // hidden, which code still scrolls; html is clipped too. The middle is positioned, so the
  // screen-reader text in its rows (absolutely placed) doesn't make the document taller than the
  // window (npm run e2e:extension fails if the panel's document scrolls).
  assert.match(css, /\nhtml \{[^}]*overflow: clip;/);
  // The PDF sheet is a column: its hint row comes and goes with a marked item, and with fixed grid
  // rows the whole-PDF view (no hint) had the footer over the page controls (zoom unreachable).
  assert.match(css, /\.sheet-panel \{[^}]*display: flex; flex-direction: column;/);
  assert.doesNotMatch(css, /grid-template-rows: auto auto minmax\(0, 1fr\) auto auto/);
  assert.match(css, /\.pdf-scroll \{ flex: 1 1 auto; min-height: 0; overflow: auto;/);
});

// The intake PDF opened at 200%, and at a side panel's width the agent scrolled sideways to find
// anything (the maintainer, 2026-10-23). It opens at the panel's width; a marked item still at 200%;
// the page pans with left-click drag and zooms toward the cursor with the scroll wheel.
test('the PDF opens at the panel\'s width, a marked item at 200%, and pans or zooms with the wheel', () => {
  assert.match(SIDEPANEL, /const PDF_OPEN_ZOOM = 1;/);
  assert.match(SIDEPANEL, /const PDF_FOCUS_ZOOM = 2;/);
  const pan = extractFunction('pdfPan');
  assert.match(pan, /addEventListener\('pointerdown'/);
  assert.match(pan, /scroll\.scrollLeft = drag\.left - \(e\.clientX - drag\.x\);/);
  assert.match(pan, /addEventListener\('wheel', \(e\) => \{\s+if \(!state\.pdf \|\| !e\.deltaY\) return;\s+e\.preventDefault\(\);/);
  assert.match(extractFunction('wire'), /pdfPan\(\$\('pdf-scroll'\)\);/);
});

// The PDF sheet is drawn by pdf-sheet-view.jsx (React PR, 2026-11-01) from what openPdf and drawPdf
// say (state.pdfSheet); the page itself is still drawn by drawPdf on the sheet's canvas. What the
// sheet draws from that, and what each button asks: test/panel/pdf-sheet-view.test.jsx. Here, the
// real functions: what they say for a marked item, a PDF no longer kept or one that can't be read,
// the page copied onto the sheet's canvas, the marks drawn before the view moves to them, and the
// view's page and zoom assigned anew (so the sheet redraws), never reopened by a draw after Back.
test('the PDF sheet: what openPdf and drawPdf say, the page copied onto the sheet\'s canvas, and its buttons wired as before', async () => {
  const calls = [];
  const el = (id, more = {}) => ({ id, focus: () => calls.push(['focus', id]), ...more });
  const copies = [];
  const shownCanvas = el('pdf-canvas', { width: 0, height: 0, style: {}, getContext: () => ({ drawImage: (c, x, y) => copies.push([c.width, c.height, x, y]) }) });
  const scroll = el('pdf-scroll', { clientWidth: 628, clientHeight: 400, scrollLeft: 0, scrollTop: 0, scrollWidth: 1228, scrollHeight: 1628,
    scrollTo: (x, y) => calls.push(['scrollTo', x, y]), getBoundingClientRect: () => ({ top: 0, left: 0 }) });
  const nodes = { 'pdf-canvas': shownCanvas, 'pdf-scroll': scroll, 'pdf-back': el('pdf-back'), 'step-check': el('step-check'),
    'pdf-marks': { get children() { calls.push(['marks read']); return []; } } };
  const page = { getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale, convertToViewportRectangle: (r) => r.map((v) => v * scale) }),
    render: () => ({ promise: Promise.resolve(), cancel() {} }) };
  let doc = { numPages: 1, getPage: async () => page };
  const opener = { isConnected: true, focus: () => calls.push(['focus', 'opener']) };
  const state = { intake: { fileName: 'acme.pdf', places: { pages: [{}] }, agentEdited: [] }, pdf: null, pdfSheet: null, pdfDraw: 0, pdfTask: null, view: 'check' };
  const context = {
    state, $: (id) => nodes[id], render: () => calls.push(['render']), sourcePlace: (paths) => (paths.includes('garaging.state') ? { page: 0, rect: [10, 10, 50, 20] } : null),
    intakePdfDocument: async () => (typeof doc === 'function' ? doc() : doc), flushSync: (fn) => { calls.push(['flush']); fn(); },
    document: { activeElement: opener, createElement: () => ({ width: 0, height: 0, getContext: () => ({}) }) }, window: { devicePixelRatio: 1 },
    pdfjs: { AnnotationMode: { ENABLE: 2 } }, PDF_ZOOMS: [1, 1.5, 2, 3, 4], PDF_OPEN_ZOOM: 1, PDF_FOCUS_ZOOM: 2, Promise, Math, Error,
  };
  vm.runInNewContext(['openPdf', 'drawPdf', 'pdfControls', 'pdfPageSaid', 'focusPdfMark', 'closePdf', 'pdfZoom', 'pdfPage'].map(extractFunction).join('\n'), context);
  const plain = (v) => JSON.parse(JSON.stringify(v));

  // A check item marked on a one-page intake: at 200%, its label the title, the sheet loading and
  // drawn (render shows it) before Back takes focus, then the page and its mark, then the view
  // moves to the mark.
  await context.openPdf({ path: 'garaging.state', label: 'Garaging state', kind: 'check' });
  assert.deepEqual(plain(calls.slice(0, 4)), [['flush'], ['render'], ['scrollTo', 0, 0], ['focus', 'pdf-back']]);
  assert.deepEqual(plain(calls.slice(4)), [['flush'], ['marks read']], 'the marks are drawn before the view moves to them');
  assert.deepEqual([state.pdf.page, state.pdf.zoom, state.pdf.pages, state.pdf.mark.kind], [0, 2, 1, 'check']);
  assert.equal(state.pdfReturn, opener);
  assert.deepEqual(plain(state.pdfSheet), {
    title: 'Garaging state', name: 'Intake · marked', shown: 'page', error: null,
    hint: { kind: 'check', label: 'Garaging state', where: '', several: false },
    controls: { pages: '1 / 1', prev: false, next: false, zoomOut: true, zoomIn: true, fit: true, tab: true, focus: true, zoom: 200 },
    marks: [{ filled: false, left: 18, top: 18, width: 84, height: 24 }],
  });
  // The page, drawn off screen at the panel's width times the zoom, copied onto the sheet's canvas.
  assert.deepEqual([shownCanvas.width, shownCanvas.height, shownCanvas.style.width, shownCanvas.style.height], [1200, 1600, '1200px', '1600px']);
  assert.deepEqual(copies, [[1200, 1600, 0, 0]]);

  // Zoom and page are assigned anew, so the sheet hears them; a step past the last page does nothing.
  let before = state.pdf;
  context.pdfZoom(3);
  assert.notEqual(state.pdf, before);
  assert.deepEqual([before.zoom, state.pdf.zoom, state.pdfSheet.controls.zoom], [2, 3, 300]);
  before = state.pdf;
  context.pdfPage(1);
  assert.equal(state.pdf, before, 'no page after the last');

  // The whole PDF on an intake of three pages: its name, at the page's width, no hint; Next to page 2.
  doc = { numPages: 3, getPage: async () => page };
  state.intake.places.pages = [{}, {}, {}];
  await context.openPdf();
  assert.deepEqual([state.pdfSheet.title, state.pdfSheet.name, state.pdfSheet.hint, state.pdfSheet.marks.length], ['Intake PDF', 'acme.pdf', null, 0]);
  assert.deepEqual(plain(state.pdfSheet.controls), { pages: '1 / 3', prev: false, next: true, zoomOut: false, zoomIn: true, fit: true, tab: true, focus: true, zoom: 100 });
  before = state.pdf;
  context.pdfPage(1);
  assert.notEqual(state.pdf, before);
  assert.equal(state.pdf.page, 1);
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(plain(state.pdfSheet.controls).pages, '2 / 3');
  assert.deepEqual([state.pdfSheet.controls.prev, state.pdfSheet.controls.next], [true, true]);

  // A filled answer the agent corrected, worked out from two fields: its hint by its kind.
  state.intake.agentEdited = ['garaging.state'];
  context.sourcePlace = () => ({ page: 1, rects: [[0, 0, 10, 10], [20, 20, 30, 30]] });
  await context.openPdf({ path: 'x', from: ['garaging.state', 'garaging.zip'], label: 'Garaging', kind: 'filled' });
  assert.deepEqual(plain(state.pdfSheet.hint), { kind: 'edited', label: 'Garaging', where: ' on page 2', several: true });
  assert.equal(state.pdfSheet.name, 'Intake, page 2 · marked');
  assert.deepEqual(state.pdfSheet.marks.map((m) => m.filled), [true, true]);

  // A PDF no longer kept: said, nothing to page, zoom or mark, and no tab. One that can't be read:
  // said, and the tab can still try.
  doc = null;
  await context.openPdf();
  assert.deepEqual([state.pdfSheet.shown, state.pdfSheet.error, state.pdfSheet.hint], ['error', 'This PDF is no longer kept. Load the same file again (Change file); your work stays.', null]);
  assert.deepEqual(['prev', 'next', 'zoomOut', 'fit', 'zoomIn', 'focus', 'tab'].map((k) => state.pdfSheet.controls[k]), Array(7).fill(false));
  doc = () => { throw new Error('bad'); };
  await context.openPdf();
  assert.deepEqual([state.pdfSheet.shown, state.pdfSheet.error, state.pdfSheet.controls.tab, state.pdfSheet.controls.next], ['error', 'Couldn’t show this PDF here. Open it in a new tab instead.', true, false]);

  // Back while the PDF is still opening: the draw that finishes after it doesn't open it again.
  let release;
  doc = () => new Promise((r) => { release = () => r({ numPages: 5, getPage: async () => page }); });
  const opening = context.openPdf();
  await new Promise((r) => setTimeout(r));
  context.closePdf();
  release();
  await opening;
  assert.equal(state.pdf, null, 'closed stays closed');
  assert.deepEqual(plain(calls.at(-1)), ['focus', 'opener'], 'Back gives focus back where it was');

  // Its buttons, wired as before: Back, Close and the scrim close it; Open full PDF; Zoom to it; the
  // pages and the zoom steps.
  const wire = extractFunction('wire');
  assert.match(wire, /mountPdf\(\$\('pdf-view'\), \{\s+close: \(\) => closePdf\(\),\s+tab: \(\) => openPdfInTab\(\),\s+focus: \(\) => pdfZoom\(Math\.max\(state\.pdf\?\.zoom \?\? 1, PDF_FOCUS_ZOOM\), \{ focus: true \}\),\s+page: \(step\) => pdfPage\(step\),\s+zoomIn: \(\) => pdfZoom\(PDF_ZOOMS\.find\(\(z\) => z > state\.pdf\?\.zoom\)\),\s+zoomOut: \(\) => pdfZoom\(PDF_ZOOMS\.findLast\(\(z\) => z < state\.pdf\?\.zoom\)\),\s+fit: \(\) => pdfZoom\(1\),\s+\}\);\s+pdfPan\(\$\('pdf-scroll'\)\);/);
  // The sheet keeps focus and Escape closes it, as before: #pdf-view stays the page's host.
  assert.match(wire, /document\.addEventListener\('keydown', \(e\) => overlayKey\(e, \[\n\s+\{ el: \$\('pdf-view'\), open: !!state\.pdf, close: closePdf, modal: true \},/);
  // The file popover is a layer too, after the sheets and before Settings, counted only while it shows.
  assert.match(wire, /\{ el: \$\('details-view'\), open: !!state\.detailsOpen, close: closeDetails, modal: true \},\n\s+\{ el: \$\('file-confirm'\), open: !!state\.fileConfirm && !\$\('file-confirm'\)\?\.closest\('\[hidden\]'\), close: cancelAskFile \},\n\s+\{ el: \$\('settings'\),/);
  assert.match(wire, /cancel: cancelAskFile,/);
});

// The client strip (the maintainer, 2026-10-23): Change file and Clear were behind a ⋯ menu (three
// clicks to start the next client); the name card opens the client details, and the file tools are
// buttons in view, with New quote with this intake beside them. The steps name the intake, then the
// page in front filled and reviewed: "Confirm" read as the quote's end on every page.
test('the client strip: the name opens client details, and Change file, New quote and Clear are buttons in view, no menu', () => {
  const html = fs.readFileSync(new URL('../sidepanel/sidepanel.html', import.meta.url), 'utf8');
  // The header is drawn by client-view.jsx (React PR 9, 2026-11-01): what it draws and that its
  // buttons say whether client details are open, test/panel/client-view.test.jsx.
  const view = fs.readFileSync(new URL('../sidepanel/panel/client-view.jsx', import.meta.url), 'utf8');
  assert.match(html, /<section id="quote" class="client" hidden>\s+(<!--[\s\S]*?-->\s+)?<div id="client-root"><\/div>/);
  assert.match(view, /<button type="button" id="client-card" className="client-title" aria-controls="details-view" aria-expanded=\{detailsOpen\}/);
  assert.match(view, /<span id="client-name" className="client-name"[^>]*>\{client\?\.name \?\? ''\}<\/span>\s+<\/button>\s+<p id="client-meta" className="client-meta" hidden=\{onRater \|\| !client\?\.meta\}>[\s\S]*?\(client\?\.meta \?\? ''\)\}\s+<\/p>/, 'name in the top-bar button, intake meta on the context line (its counts with icons, else its words)');
  const toolsAt = view.indexOf('<div className="client-tools">');
  const tools = view.slice(toolsAt, view.indexOf('</div>', toolsAt));
  for (const id of ['open-pdf', 'replace', 'new-quote', 'clear-client']) assert.match(tools, new RegExp(`id="${id}"`), id);
  assert.doesNotMatch(html + view, /file-menu-btn|details-btn|⋯/);
  assert.match(extractFunction('wire'), /mountClient\(\$\('client-root'\), \{\s+details: \(\) => \(state\.detailsOpen \? closeDetails\(\) : openDetails\(\)\),/);
  // Both openers say whether client details are open, from the same state: the name (client-view.jsx)
  // and the checks' All client details row (test/panel/checks-view.test.jsx).
  assert.match(view, /const detailsOpen = useStore\(panelStore, \(s\) => !!s\.detailsOpen\);/);
  assert.match(extractFunction('wire'), /mountChecks\(\$\('check-view'\), \{\s+openDetails: \(\) => openDetails\(\),\s+showAll: \(\) => setChecksAll\(true\),\s+showOne: \(\) => setChecksAll\(false\),\s+\}\);/, 'the checks view opens client details and toggles focus/list mode through act');
  assert.match(extractFunction('askFile'), /state\.fileConfirmFrom = from;/, 'Cancel gives focus back to the button that asked');
  // New quote is off while answers go in: renderSteps says it, the header draws it.
  assert.match(extractFunction('renderSteps'), /state\.newQuoteOff = !!state\.filling;/);
  assert.match(view, /disabled=\{newQuoteOff\} onClick=\{\(\) => act\.newQuote\(\)\}/);
  // The two tabs under the strip: drawn by steps-view.jsx (their labels and order:
  // test/panel/steps-view.test.jsx).
  assert.match(html, /<div id="steps" class="steps" role="tablist" aria-label="Intake or this page"><\/div>\s+<\/section>/);
  assert.match(SIDEPANEL, /mountSteps\(\$\('steps'\), \{\s+check: \(\) => setView\('check'\),\s+fill: \(\) => setView\('page'\),\s+confirm: \(\) => \{ setView\('page'\); refreshAnswers\(\); checkItems\(\); \},\s+\}\);/);
});

// New quote with this intake: the agent quotes the same client on the next carrier, or again, and
// this quote's fills, marks and clicks must not carry over (a report "from the fill at 10:12" on a
// page reached again in the same tab, a vehicle taken as already added), while the intake and their
// corrections stay. The kept PDF is loaded again as the same file (loadFile keeps the work on the
// same intake), after the page's marks and this intake's per-tab records go.
test('New quote with this intake loads the kept PDF again as the same file, after the page marks and this intake\'s tab records go', async () => {
  const calls = [];
  const state = { intake: { fileName: 'client.pdf', ntlAdded: true }, filling: false, tab: { id: 4, carrier: { id: 'geico' } }, tabSessions: new Map() };
  const context = { state, inExtension: true, File: class { constructor(parts, name, opts) { Object.assign(this, { parts, name, type: opts?.type }); } },
    intakePdfBytes: async () => new Uint8Array([1, 2]), usage: { currentSession: () => ({ intakeId: 'abc' }) },
    runKit: async (tabId) => { calls.push(['clear', tabId]); return []; }, clearAgentKeys: async (scope) => { calls.push(['keys', scope]); },
    loadFile: async (file, opts) => { calls.push(['load', file.name, file.type, opts]); }, clientNote: (t) => calls.push(['note', t]),
    holdFills: async (scope) => { calls.push(['hold', scope]); return true; }, releaseFills: async (scope) => { calls.push(['release', scope]); }, FILLS_HELD_NOTE: 'Nothing fills until it does' };
  vm.runInNewContext(extractFunction('newQuote'), context);
  await context.newQuote();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['hold', 'abc'], ['clear', 4], ['keys', 'abc'], ['release', 'abc'], ['load', 'client.pdf', 'application/pdf', { reset: true }]],
    'held before anything goes, and let go once a New quote finishes');
  assert.equal(state.intake.ntlAdded, false, 'NTL is added again on the new quote');
  // While answers go in, or without the PDF kept: said, nothing done.
  calls.length = 0;
  state.filling = true;
  await context.newQuote();
  state.filling = false;
  context.intakePdfBytes = async () => null;
  await context.newQuote();
  assert.deepEqual(calls.map((c) => c[0]), ['note', 'note']);
  // CodeRabbit on PR #395: records that couldn't be removed fail the New quote, and the quote on
  // screen, without the panel's records of it, gets no fill until a New quote or a load finishes.
  calls.length = 0;
  context.intakePdfBytes = async () => new Uint8Array([1, 2]);
  context.clearAgentKeys = async () => { throw Object.assign(new Error('storage: said in the panel'), { name: 'StorageSaid' }); };
  context.render = () => calls.push(['render']);
  await assert.rejects(context.newQuote(), { name: 'StorageSaid' });
  assert.equal(calls.some((c) => c[0] === 'load'), false, 'no new quote loaded');
  assert.equal(state.newQuoteFailed, true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['hold', 'abc'], ['clear', 4], ['note', 'Nothing fills until it does'], ['render']], 'still held for its intake, said, and drawn');
  // A hold that can't be saved: the New quote doesn't start, and nothing is let go.
  calls.length = 0;
  state.newQuoteFailed = false;
  context.holdFills = async (scope) => { calls.push(['hold', scope]); return false; };
  await context.newQuote();
  assert.deepEqual(calls.map((c) => c[0]), ['hold', 'note', 'render'], 'nothing cleared, said');
  assert.match(calls[1][1], /couldn’t save that it was starting\. Nothing was changed/);
  assert.equal(state.newQuoteFailed, false);
  assert.match(extractFunction('fillPage'), /state\.resetting \|\| state\.newQuoteFailed \|\| !state\.intake/);
  assert.match(extractFunction('autoFill'), /state\.resetting \|\| state\.newQuoteFailed \|\| !state\.intake/);
  state.newQuoteFailed = false;
  // Asked first, under the client's name; loadFile says what stays and logs the reset.
  assert.match(extractFunction('wire'), /\n    newQuote: \(\) => \{\s+if \(state\.filling\) return;\s+askFile\('new-quote'/);
  assert.match(extractFunction('wire'), /if \(what === 'new-quote'\) newQuote\(\)\.catch\(storageSaid\);/);
  assert.match(extractFunction('loadFile'), /reset \? 'New quote with the same intake' : 'Same intake'/);
});

// Client details: 96 fields on the sample intake, 44 px each, a third of them blank; the drawer was
// too long to scroll (the maintainer, 2026-10-23). Dense rows, sections that fold, and the blank
// fields hidden unless flagged, behind "Show N empty fields"; Show in client details brings one out.
test('client details hide the fields the intake leaves blank unless flagged, fold by section, and a jump brings a hidden field out', async () => {
  const css = panelStyles();
  assert.match(css, /\.drawer-panel\[data-empty="hidden"\] \.field\.empty:not\(\.flagged\) \{ display: none; \}/);
  const fieldHeight = Number(css.match(/\.field \{[^}]*min-height:\s*(\d+)px;/)?.[1]);
  assert.ok(fieldHeight > 0 && fieldHeight <= 30, `dense .field min-height <= 30px, got ${fieldHeight}`);
  // What the drawer says (renderSections; details-view.jsx draws it, with data-empty on the
  // panel: test/panel/details-view.test.jsx).
  const { get } = await import('../src/shared/record-paths.js');
  const { STATES } = await import('../src/util.js');
  const record = { applicant: { name: 'Acme' }, garaging: { city: 'Austin' }, operations: {}, coverage: {}, drivers: [{ first: 'A' }], vehicles: [], trailers: [], priorInsurance: [] };
  const intake = { record, agentEdited: [], done: [], warnings: [{ code: 'x', level: 'check', path: 'garaging.zip', msg: 'Zip missing' }] };
  const context = { state: { intake, detailsClosed: new Set(['coverage']), showEmpty: false, details: null }, get, fieldInfo, SECTIONS, sectionsOf: () => SECTIONS, STATES, parseEdit: (k, v) => v, agentEdit() {} };
  vm.runInNewContext(['checkShown', 'openFlags', 'renderSections', 'fieldRow'].map(extractFunction).join('\n'), context);
  context.renderSections();
  const said = context.state.details;
  const section = (id) => context.state.details.sections.find((s) => s.id === id);
  const rows = (id) => [...section(id).rows].filter((r) => r.path);
  const blank = said.sections.flatMap((s) => s.rows).filter((r) => r.path && r.empty && !r.flagged).length;
  assert.ok(blank > 10);
  assert.equal(said.toggle, `Show ${blank} empty fields`);
  assert.deepEqual(rows('garaging').filter((r) => !r.empty || r.flagged).map((r) => r.path).sort(), ['garaging.city', 'garaging.zip'], 'the answered field and the flagged blank one are shown');
  assert.equal(section('garaging').flags, 1);
  assert.equal(section('garaging').hiddenSaid, `${rows('garaging').length - 2} empty`);
  assert.equal(section('coverage').open, false, 'a section the agent folded stays folded');
  assert.equal(section('drivers').rows[0].item, 'Driver 1');
  assert.ok(!said.sections.some((s) => s.id === 'vehicles'), 'an empty list has no section');
  said.fold('coverage', true);
  assert.equal(context.state.detailsClosed.has('coverage'), false);
  // Shown: every field, and the button says Hide.
  context.state.showEmpty = true;
  context.renderSections();
  assert.deepEqual([context.state.details.toggle, context.state.details.showEmpty, section('garaging').hiddenSaid], ['Hide empty fields', true, null]);
  assert.match(extractFunction('jumpTo'), /if \(!state\.showEmpty && row\.classList\.contains\('empty'\) && !row\.classList\.contains\('flagged'\)\) \{\s+state\.showEmpty = true;\s+flushSync\(renderSections\);/);
  assert.match(extractFunction('jumpTo'), /if \(section instanceof HTMLDetailsElement\) section\.open = true;/);
});

// The end of a GEICO quote read like every other page: "Ready", "Moving on is yours" (the maintainer,
// 2026-10-23). Where TNI stops on a rater (the carrier's `finishedBy` action clicked on its step, nothing
// left for the agent), the dock and the strip say the quote is done.
test('the quote is done where TNI stops on the rater: the finishing action clicked on its step, nothing left', () => {
  const geicoLike = { name: 'GEICO', finishedBy: 'printProposal', actions: [{ id: 'printProposal', steps: ['Quote & Coverages'] }], advance: { text: 'Next', steps: ['Vehicles'] }, layoutSteps: ['Vehicles', 'Quote & Coverages'] };
  const done = new Set(['recalculate', 'printProposal']);
  // extractFunction brings the panel's own tabStep along: the step comes from state.tabSteps.
  const context = { state: { tab: { id: 7, url: 'quote' }, doneActions: done, tabSteps: new Map([[7, 'Quote & Coverages']]) }, pageOf: (u) => u };
  vm.runInNewContext(extractFunction('quoteFinished'), context);
  const report = { fields: 12, filled: 12, left: 0, waiting: 0 };
  assert.equal(context.quoteFinished(geicoLike, report), true);
  assert.equal(context.quoteFinished(geicoLike, { ...report, left: 1 }), false, 'something left for the agent');
  assert.equal(context.quoteFinished(geicoLike, { ...report, waiting: 1 }), false, 'a button left to click');
  assert.equal(context.quoteFinished(geicoLike, report, 'quote', 'Vehicles'), false, 'another step\'s report');
  assert.equal(context.quoteFinished(geicoLike, report, 'quote', 'Quote & Coverages', new Set(['recalculate'])), false, 'not printed yet');
  assert.equal(context.quoteFinished({ name: 'Progressive', actions: [] }, report), false, 'no finishing action on this rater');
  const prog = { name: 'Progressive', finishedBy: 'print', actions: [{ id: 'print', page: 'CoveragesRates' }] };
  assert.equal(context.quoteFinished(prog, report, 'CoveragesRates', undefined, new Set(['print'])), true);
  assert.equal(context.quoteFinished(prog, report, 'Drivers', undefined, new Set(['print'])), false, 'another page\'s report');
  // The dock says so, with the quote's summary to open (UX-05) and Fill this page again beside it;
  // the strip's Review page says Quote done.
  const d = dockHarness({ carrier: geicoLike, step: 'Quote & Coverages', extra: { showReport: () => report, quoteFinished: context.quoteFinished } });
  d.state.doneActions = done;
  const word = d.dock();
  assert.deepEqual([word.phase, word.eyebrow, word.title, word.button ?? null, word.label, word.alt], ['finished', 'Quote done', 'The quote proposal is printed', 'dock-summary', 'Quote summary', 'fill-again']);
  assert.equal(word.sub, 'This is where TNI stops on GEICO.');
  // (quoteFinished reads the done actions of the state it was extracted with: the same Set.)
  done.delete('printProposal');
  assert.equal(d.dock().phase, 'yours', 'not printed: moving on is the agent\'s, as before');
  assert.match(extractFunction('renderSteps'), /const finished = filled && quoteFinished\(carrier, report, page\) && !pendingAi\(state\.tab\.id, page\)\.length;/);
  assert.match(extractFunction('pageTabSaid'), /if \(!filled\) return \{ tone: 'active', note: 'Ready to fill' \};\s*if \(finished\) return \{ tone: 'done', note: 'Quote done' \};/);
  assert.equal(geico.finishedBy, 'printProposal');
  assert.ok(geico.actions.some((a) => a.id === 'printProposal' && a.steps.includes('Quote & Coverages')));
});

// A fill waiting on GEICO's Recalculate, the premium or a quiet page read as stuck on "Working…"
// (the maintainer, 2026-10-23). The kit says what it waits on (`phase`), the live list's last row
// says it, and the dock names the long waits.
test('the live list and the dock say what the kit waits on (its phase), and a phase alone redraws them', async () => {
  const context = {};
  vm.runInNewContext(extractFunction('phaseSaid'), context);
  const said = (phase, n) => [...context.phaseSaid(phase, n)];
  assert.deepEqual(said(null, 0), ['Reading the page', 'Working…']);
  assert.deepEqual(said(null, 3), ['Next answer', 'Working…']);
  assert.deepEqual(said({ name: 'premium' }), ['Waiting for the premium', 'The rater is rating the quote…']);
  assert.equal(context.phaseSaid({ name: 'helper', what: 'Recalculate' })[0], 'Clicked: Recalculate');
  assert.equal(context.phaseSaid({ name: 'waiting' })[0], 'Waiting for the page');
  assert.equal(context.phaseSaid({ name: 'continue' })[0], 'Clicking Continue');
  // watchFill keeps the phase with the rows, and a changed phase alone is a change.
  let tick = null;
  let reply = [];
  let renders = 0;
  const state = { fillingFor: { run: 'r1', filled: 0, rows: [] } };
  const wctx = { inExtension: true, state, worldFor: () => 'MAIN', fillRunning() {}, fillEnded() {}, renderSteps: () => { renders++; }, setInterval: (fn) => { tick = fn; return 1; }, clearInterval() {},
    chrome: { scripting: { executeScript: async () => reply } } };
  vm.runInNewContext(extractFunction('watchFill'), wctx);
  wctx.watchFill({ run: 'r1', tabId: 3, carrier: {} });
  reply = [{ result: { frame: 'f', list: 'f:1', since: 0, rows: [], phase: { name: 'reading', what: null } } }];
  const began = state.fillingFor;
  await tick();
  assert.deepEqual([JSON.parse(JSON.stringify(state.fillingFor.phase)), renders], [{ name: 'reading', what: null }, 1]);
  // React PR 3: a new fillingFor is assigned (the live list redraws on it), the one before left as it was.
  assert.ok(state.fillingFor !== began && began.phase === undefined);
  const read = state.fillingFor;
  await tick();
  assert.equal(renders, 1, 'the same phase: nothing redrawn');
  assert.equal(state.fillingFor, read, 'and nothing assigned');
  reply = [{ result: { frame: 'f', list: 'f:1', since: 0, rows: [], phase: { name: 'premium', what: null } } }];
  await tick();
  assert.deepEqual([state.fillingFor.phase.name, renders], ['premium', 2]);
  // The dock names the long waits; the wait after each answer keeps "Just filled" (no flicker).
  assert.match(SIDEPANEL, /const DOCK_PHASES = new Set\(\['reading', 'helper', 'premium', 'continue'\]\);/);
  const d = dockHarness({ carrier: { name: 'GEICO', advance: { text: 'Next' } }, extra: { phaseSaid: context.phaseSaid, DOCK_PHASES: new Set(['reading', 'helper', 'premium', 'continue']) } });
  Object.assign(d.state, { filling: true, fillingFor: { tabId: 7, filled: 3, rows: [{ label: 'Liability' }], phase: { name: 'premium' } } });
  assert.equal(d.dock().title, 'Waiting for the premium…');
  d.state.fillingFor.phase = { name: 'waiting' };
  assert.equal(d.dock().title, 'Just filled: Liability');
  // The live list follows its last row only while the agent is at its end: test/panel/live-view.test.jsx.
});

// Review of PR #170: "Quote done" stayed after the agent changed the quote on the page once the
// proposal was printed (GEICO's Recalculate is clicked once a quote, so no fill re-rates or
// re-prints), and a fill the agent stopped after the print read as done too. The agent's change
// on the finishing step is marked with the done actions (`printProposal:changed`), until a fill
// clicks the action again.
test('an agent change on the finishing step after the print, or a stopped fill, is not "Quote done"', () => {
  const geicoLike = { name: 'GEICO', finishedBy: 'printProposal', actions: [{ id: 'printProposal', steps: ['Quote & Coverages'] }], layoutSteps: ['Vehicles', 'Quote & Coverages'] };
  const persisted = [];
  const state = { tab: { id: 7, url: 'quote' }, doneActions: new Set(['printProposal']), tabSteps: new Map([[7, 'Quote & Coverages']]) };
  const context = { state, pageOf: (u) => u, persistDoneActions: (tabId) => persisted.push(tabId) };
  vm.runInNewContext(['quoteFinished', 'noteChangedAfterDone'].map(extractFunction).join('\n'), context);
  const report = { fields: 12, filled: 12, left: 0, waiting: 0 };
  assert.equal(context.quoteFinished(geicoLike, report), true);
  assert.equal(context.quoteFinished(geicoLike, { ...report, stopped: true }), false, 'a fill the agent stopped');
  // A change on another step, or on a rater without a finishing action, marks nothing.
  assert.equal(context.noteChangedAfterDone(geicoLike, 'quote', 'Vehicles', 7), false);
  assert.equal(context.noteChangedAfterDone({ name: 'Progressive', actions: [] }, 'quote', 'Quote & Coverages', 7), false);
  assert.deepEqual([...state.doneActions], ['printProposal']);
  assert.equal(persisted.length, 0);
  // The agent changed a limit on Quote & Coverages after the print: marked, kept, not done.
  assert.equal(context.noteChangedAfterDone(geicoLike, 'quote', 'Quote & Coverages', 7), true);
  assert.deepEqual([...state.doneActions], ['printProposal', 'printProposal:changed']);
  assert.deepEqual(persisted, [7]);
  assert.equal(context.quoteFinished(geicoLike, report), false, 'the printed proposal is no longer the quote on the page');
  assert.equal(context.noteChangedAfterDone(geicoLike, 'quote', 'Quote & Coverages', 7), false, 'marked once');
  // Before the print, a change marks nothing.
  state.doneActions = new Set();
  assert.equal(context.noteChangedAfterDone(geicoLike, 'quote', 'Quote & Coverages', 7), false);
  // Wired: the recorder's field_changes by the agent on the tab in front; a fill that clicks the
  // action again lifts the mark; the strip asks about pending AI picks as the dock does.
  assert.match(SIDEPANEL, /const byAgent = msg\.changes\.filter\(\(c\) => c\.agent\);\s+if \(byAgent\.length\) \{\s+const page = samePage\(msg\.page\);\s+if \(noteChangedAfterDone\(state\.tab\.carrier, page, step, sender\.tab\.id\)\) renderSteps\(\);/);
  assert.match(SIDEPANEL, /for \(const a of frames\.flatMap\(\(f\) => f\.actions \?\? \[\]\)\) \{ maps\.doneActions\.add\(a\.id\); maps\.doneActions\.delete\(`\$\{a\.id\}:changed`\); \}/);
  assert.match(extractFunction('renderSteps'), /const finished = filled && quoteFinished\(carrier, report, page\) && !pendingAi\(state\.tab\.id, page\)\.length;/);
});

// The maintainer, 2026-11-07 (answer 1 on PR #367): "No" typed into the USDOT box in the panel is
// saved as no number, as the intake's own No: the box empty, noDot true, the note said, and the row
// and the checks said again.
test('a panel edit of "No" into the USDOT box saves no number, and says the row and the note again', async () => {
  const { get, set } = await import('../src/shared/record-paths.js');
  const { noNumberEdit, rederive } = await import('../src/normalize.js');
  const calls = [];
  const intake = { record: { applicant: { dot: '1234567', noDot: null } }, warnings: [], done: [], agentEdited: [] };
  const sandbox = {
    state: { intake, fieldRevs: new Map() }, get, set, noNumberEdit, rederive, document: { getElementById: () => null }, intakeEdited: () => {}, noteStaleFills: () => {}, save: async () => {}, profileLater() {},
    usage: { log: (e) => calls.push(['log', e.path]) }, renderSections: (o) => calls.push(['renderSections', o.keep]), renderWarnings: () => calls.push(['renderWarnings']),
    claimsTextEdited() {}, reviewClaimsBox() {}, reviewDriverGender() {},
  };
  vm.createContext(sandbox);
  vm.runInContext(['agentEdit', 'changedFromRead', 'followChecks'].map(extractFunction).join('\n'), sandbox);
  await sandbox.agentEdit('applicant.dot', 'No', 'text');
  assert.deepEqual([intake.record.applicant.dot, intake.record.applicant.noDot, [...intake.agentEdited]], [null, true, ['applicant.dot']]);
  assert.deepEqual(intake.warnings.map((w) => [w.code, w.level]), [['dot.none', 'info']]);
  assert.equal(sandbox.state.fieldRevs.get('applicant.dot'), 1, 'its box is said again with the record value (details-view.jsx rev)');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['renderSections', ['applicant.dot']], ['renderWarnings'], ['log', 'applicant.dot']]);
  calls.length = 0;
  await sandbox.agentEdit('applicant.dot', '7654321', 'text');
  assert.equal(intake.record.applicant.dot, '7654321', 'a number stays as typed');
  // Reviews of PR #376: the number clears the No and retires its note (rederive), said again.
  assert.deepEqual([intake.record.applicant.noDot, intake.warnings[0].msg.startsWith('No longer applies after your edit: ')], [null, true]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['renderSections', ['applicant.noDot']], ['renderWarnings'], ['log', 'applicant.dot']]);
  // Review of PR #376 (CodeRabbit): words near a No ("none yet") are not one: kept as typed, no No.
  await sandbox.agentEdit('applicant.dot', 'none yet', 'text');
  assert.deepEqual([intake.record.applicant.dot, intake.record.applicant.noDot, sandbox.state.fieldRevs.get('applicant.dot')], ['none yet', null, 1]);
});

// Review of PR #170: a field the agent emptied in the drawer went with the blank ones (hidden at the
// next render, its focus with it), and a derived row vanished as the agent typed. The agent's own
// fields are never hidden, and a derived row that empties waits for the next render.
test('client details never hide a field the agent edited, and a derived row that empties stays until the next render', () => {
  const context = { state: { intake: { record: { x: { a: null, b: null, c: 'kept' } }, agentEdited: ['x.a'] } }, get: (o, p) => p.split('.').reduce((v, k) => v?.[k], o), agentEdit() {}, parseEdit: (k, v) => v, fieldInfo };
  vm.runInNewContext(extractFunction('fieldRow'), context);
  // Said as data (details-view.jsx draws `empty` as the row's class: test/panel/details-view.test.jsx).
  const empty = (path, shown) => context.fieldRow(path, path, 'text', false, shown).empty;
  assert.equal(empty('x.a'), false, 'emptied by the agent: shown');
  assert.equal(empty('x.b'), true, 'blank on the intake: hidden unless flagged');
  assert.equal(empty('x.c'), false);
  assert.equal(empty('x.b', true), false, 'a row kept shown (a derived one that just emptied) stays');
  // A derived row that empties is kept shown until the drawer is said again without it (the test
  // 'editing a source field in the panel…' edits the radius and reads the miles row).
  assert.match(extractFunction('agentEdit'), /if \(derived\.length\) renderSections\(\{ keep: derived \}\);/);
});

// TNI, 2026-10-27: the intake's dropdowns (business class, vehicle type, limits …) were plain text
// boxes in client details. They are the form's dropdown, a value off the list kept as written.
test('client details offer the intake form\'s dropdown options, and keep a value off the list', () => {
  const record = { operations: { businessClass: 'Expediter' }, vehicles: [{ type: 'Cargo Van' }], coverage: { autoLiabLimit: null }, drivers: [{ licenseState: 'TX' }], applicant: { name: 'X' } };
  const context = { state: { intake: { record, agentEdited: [] } }, get: (o, p) => p.split(/[.[\]]+/).filter(Boolean).reduce((v, k) => v?.[k], o), agentEdit() {}, parseEdit: (k, v) => v, fieldInfo, STATES: { TX: 'Texas', MD: 'Maryland' } };
  vm.runInNewContext(extractFunction('fieldRow'), context);
  // Said as data: the box, its options and the value it shows (details-view.jsx picks that option:
  // test/panel/details-view.test.jsx).
  const input = (path) => { const { kind } = fieldInfo(path); return context.fieldRow(path, path, kind, false); };
  const options = (row) => [...row.options].map(([value]) => [value, value !== '' && value === row.value]);
  const cls = input('operations.businessClass');
  assert.equal(cls.control, 'select');
  assert.deepEqual(options(cls).slice(0, 3), [['', false], ['Expediter', true], ['Freight Hauler', false]]);
  assert.deepEqual(options(input('vehicles[0].type')).slice(0, 3), [['', false], ['Cargo Van', true], ['Van', false]], 'off the list: kept, first');
  assert.deepEqual([options(input('coverage.autoLiabLimit')).filter(([, on]) => on), input('coverage.autoLiabLimit').value], [[], ''], 'blank: nothing picked');
  assert.deepEqual(options(input('drivers[0].licenseState')), [['', false], ['TX', true], ['MD', false]]);
  assert.equal(input('applicant.name').control, 'input', 'a text box stays one');
  // Every choice field has its list.
  for (const s of SECTIONS) for (const [path, , kind] of s.fields) if (kind === 'choice') assert.ok(fieldInfo(path).options?.length, path);
});

// Review of #454 (CodeRabbit): a fill that read fields and stopped short with nothing left gave This
// page a done bar and "n filled"; a halted fill is never done there.
test('This page never says a halted fill is done, nor one still waiting on the agent, and a stop screen comes first', () => {
  const context = {};
  vm.runInNewContext(extractFunction('pageTabSaid'), context);
  const tab = (report, extra = {}) => JSON.parse(JSON.stringify(context.pageTabSaid({ onRater: true, filling: false, error: null, stopped: false, filled: true, finished: false, left: 0, report: { filled: 4, ...report }, ...extra })));
  assert.deepEqual(tab({}), { tone: 'done', note: '4 filled' });
  assert.deepEqual(tab({ halted: true }), { tone: 'warn', note: 'Filling stopped' });
  // Stop pressed during Continue's wait: the report is both advanced and halted (the second review).
  assert.deepEqual(tab({ advanced: 'Continue', halted: true }), { tone: 'warn', note: 'Continued · filling stopped' });
  assert.deepEqual(tab({ advanced: 'Continue' }), { tone: 'done', note: 'Continued' });
  // Still waiting on the agent, as the dock says (CodeRabbit on #454).
  assert.deepEqual(tab({}, { aiPending: 2 }), { tone: 'active', note: '2 AI picks to approve' });
  assert.deepEqual(tab({ waiting: 2 }), { tone: 'active', note: 'Buttons left to click' });
  assert.deepEqual(tab({ held: true }), { tone: 'active', note: 'Check, then Looks right' });
  // A stop screen on a step an earlier fill reported on (GEICO's USDOT or referral stop).
  assert.deepEqual(tab({}, { stopped: true }), { tone: 'bad', note: 'Stopped' });
  assert.deepEqual(tab({}, { left: 1 }), { tone: 'active', note: '1 needs you' });
  assert.ok(extractFunction('renderSteps').includes('...pageTabSaid({ onRater, filling,'), 'renderSteps takes the tab from pageTabSaid');
});

// The same for an AI pick put in on the page (applyAi): it is on the page, approved or not.
test('an AI pick put in on the page marks the quote changed after its finishing action', async () => {
  const record = {}, intake = { record };
  const x = { key: 'choice', label: 'Choice', controlKind: 'radio', choice: 'No', autoOk: true };
  const field = { key: x.key, label: x.label, current: '' };
  const pre = [{ frameId: 0, documentId: 'doc-0', result: JSON.stringify(['Quote', [field]]) }];
  const post = [{ ...pre[0], result: JSON.stringify(['Quote', [{ ...field, current: 'No' }]]) }];
  const responses = [pre, [{ frameId: 0, documentId: 'doc-0', result: [{ key: x.key, label: x.label, ok: true, shown: 'No' }] }], post];
  const state = { filling: false, intake, active: {}, tab: { id: 1, url: 'https://example.test/quote' },
    aiCache: new Map([['1\n/quote', x]]), agentKeys: new Map(), filled: new Map() };
  const ctx = { tabId: 1, page: '/quote', tabUrl: state.tab.url, intake, carrier: { practice: true },
    contextKey: assistContextKey(record, state.active), snapshots: pre };
  const marks = [];
  const context = { state, crypto: { randomUUID }, assistContextKey, aiFingerprint: JSON.stringify, pageOf: url => new URL(url).pathname,
    runKit: async (tabId, carrier, func) => /answerEdits/.test(String(func)) ? pre.map(frame => ({ ...frame, result: [] })) : responses.shift(), tellRecorder: async () => {}, persistAiPending: async () => {},
    usage: { currentSession: () => ({ intakeId: 'scope' }) }, aiSafeText: String, aiRetiredSignatures: new Set(),
    noteChangedAfterDone: (...args) => { marks.push(args); return false; } };
  vm.runInNewContext(['aiActionCurrent', 'canonicalSnapshotMetadata', 'canonicalSnapshotFrame', 'canonicalSnapshots',
    'snapshotsEqual', 'snapshotFingerprint', 'snapshotHashMatches', 'aiSnapshotFields', 'aiSnapshotFieldMatches',
    'aiQuestionHash', 'aiLiveFieldHash', 'aiOriginRecord', 'aiAnswerOrigin', 'aiCurrentAnswerPresent',
    'applyAi'].map(extractFunction).join('\n') + LAYOUT_STUB, context);
  assert.equal(await context.applyAi([x], ctx, 'auto'), true);
  assert.equal(marks.length, 1);
  assert.equal(marks[0][0], ctx.carrier);
  assert.deepEqual(marks[0].slice(1), ['/quote', undefined, 1]);
});

// Review of PR #170 (Claude): New quote cleared this intake's stored records, but the panel's own sets
// (the tab's helpers clicked, the agent's edits on the page, unit forms) only went later, after the PDF
// was read again: anything that saved them meanwhile (an edit on the page, a unit arrival) wrote the old
// quote's back, and the new quote took vehicles as already added. They go first now. Nothing starts a
// fill while it is under way, and a confirmed New quote while answers go in says so.
test('New quote lets go of the panel\'s own records before the stored ones, starts no fill meanwhile, and says why it waits', async () => {
  const seen = [];
  const state = { intake: { fileName: 'client.pdf' }, filling: false, tab: { id: 4, carrier: { id: 'geico' } },
    doneActions: new Set(['addVehicle:0', 'printProposal']), agentKeys: new Map([['quote|s:Drivers', new Set(['k1'])]]),
    unitForms: { vehicles: { form1: 0 }, drivers: {}, trailers: {} }, tabSessions: new Map([[5, { doneActions: new Set(['addVehicle:1']) }]]) };
  const snapshot = (what) => seen.push([what, [...state.doneActions], state.agentKeys.size, Object.keys(state.unitForms.vehicles).length, state.tabSessions.size, !!state.resetting]);
  const notes = [];
  const context = { state, inExtension: true, File: class { constructor(parts, name, opts) { Object.assign(this, { parts, name, type: opts?.type }); } },
    intakePdfBytes: async () => new Uint8Array([1, 2]), usage: { currentSession: () => ({ intakeId: 'abc' }) },
    runKit: async () => [], clearAgentKeys: async () => snapshot('keys'), loadFile: async () => snapshot('load'), clientNote: (t) => notes.push(t), holdFills: async () => true, releaseFills: async () => {} };
  vm.runInNewContext(extractFunction('newQuote'), context);
  await context.newQuote();
  assert.deepEqual(JSON.parse(JSON.stringify(seen)), [['keys', [], 0, 0, 0, true], ['load', [], 0, 0, 0, true]]);
  assert.equal(!!state.resetting, false, 'over');
  // fillPage and autoFill start nothing while it is under way.
  for (const name of ['fillPage', 'autoFill']) assert.match(extractFunction(name), /state\.resetting/, name);
  // Over even when the PDF couldn't be read again.
  context.loadFile = async () => { throw new Error('unreadable'); };
  await assert.rejects(context.newQuote());
  assert.equal(!!state.resetting, false);
  // Confirmed while answers go in: said, nothing done.
  state.filling = true;
  seen.length = 0;
  await context.newQuote();
  assert.deepEqual([seen, notes], [[], ['Wait for the answers going in to finish, then start the new quote.']]);
});


test('Sound when the quote is done is a Filling switch, on by default, kept on this computer and never logged', async () => {
  // Settings draws it among the Filling switches (settings-view.jsx; Vitest checks its row), on until
  // the saved settings say otherwise.
  const view = fs.readFileSync(new URL('../sidepanel/panel/settings-view.jsx', import.meta.url), 'utf8');
  assert.match(view, /<SwitchRow id="finish-sound" name="Sound when the quote is done" checked=\{switches\.finishSound !== false\} said=\{switches\} onChange=\{flip\('finishSound'\)\} \/>/);
  assert.match(SIDEPANEL, /switches: \{ autoPages: true, autoFollowUps: true, autoAdvance: true, checkBeforeContinue: true, overwrite: false, finishSound: true, turnSound: true \},/, 'on by default');
  const t = settingsActsHarness();
  await t.acts.switch('finishSound', false);
  assert.deepEqual(t.calls, [['save', { finishSound: false }]], 'saved, not in the usage log');
  assert.equal(t.state.switches.finishSound, false);
  assert.match(extractFunction('wireUsage'), /document\.addEventListener\('pointerdown', unlockAudio, \{ once: true, capture: true \}\);/, 'the audio is unlocked by the agent\'s first click in the panel');
  assert.match(extractFunction('init'), /flushSync\(\(\) => \{\s+state\.switches = \{ \.\.\.state\.switches, [^\n]*\n\s+checkBeforeContinue: saved\.checkBeforeContinue \?\? true, finishSound: saved\.finishSound \?\? true, turnSound: saved\.turnSound \?\? true \};/);
});


// The maintainer, 2026-10-25: on AmWINS the quote is done at the declaration ("I declare …") at the
// end of Underwriting; the agent ticks it and clicks Submit. No button ends it for the fill, so its
// end is a step (`finishedAt`): a fill there that leaves the agent nothing but the declaration. Then
// the strip says Quote done, the dock says the declaration and Submit are the agent's, and the quote
// chimes once. The declaration stays unticked and Submit unclicked.
const DECLARATION = { name: 'Declaration', key: 'accept', label: 'I declare that the information provided is true', source: 'attestation', note: 'The declaration is yours to confirm; never ticked. Then Submit (yours too).' };
test('what is left besides the declaration is counted with the report, and again as the agent answers', () => {
  // renderReport keeps the count of items other than the finishing step's own (otherLeft), and
  // the declaration's row is marked (needRecord's \`finish\`) so recount (leftOf) keeps that count as
  // the agent answers.
  assert.match(extractFunction('renderReport'), /otherLeft: needs\.filter\(\(x\) => !finishLeftOk\(carrier, x\)\)\.length/);
  assert.match(extractFunction('recount'), /const \{ left, otherLeft \} = leftOf\(entry\.list\);\s+entry\.otherLeft = otherLeft;/);
  const rows = { agentPickable: () => false };
  vm.runInNewContext(['needRecord', 'leftOf'].map(extractFunction).join('\n'), rows);
  const declaration = rows.needRecord(DECLARATION, amwins, 'Underwriting');
  const marital = rows.needRecord({ name: 'Marital status', key: 'marital' }, amwins, 'Underwriting');
  assert.deepEqual([declaration.finish, marital.finish], [true, false]);
  assert.deepEqual(plain(rows.leftOf([declaration, marital])), { left: 2, otherLeft: 1 });
  marital.settled = 'answered';
  assert.deepEqual(plain(rows.leftOf([declaration, marital])), { left: 1, otherLeft: 0 });
  const context = {};
  vm.runInNewContext(extractFunction('finishLeftOk'), context);
  assert.equal(context.finishLeftOk(amwins, DECLARATION), true);
  assert.equal(context.finishLeftOk(amwins, { name: 'Marital status' }), false);
  assert.equal(context.finishLeftOk(geico, DECLARATION), false, 'only where the carrier names it');
});


// The NTL-with-cargo check follows the agent's edits in the panel (NTL, cargo, auto liability):
// asked when both are Yes, asked again after a change, retired to a note when no longer so.
test('the NTL-with-cargo check follows the agent\'s edits', () => {
  const intake = { record: { coverage: { ntl: true, cargo: true } }, warnings: [], done: [] };
  const context = { ntlWithCargo: (r) => r.coverage.ntl === true && r.coverage.cargo === true, NTL_CARGO_MESSAGE: 'ntl and cargo' };
  vm.runInNewContext(extractFunction('ntlCargoEdited'), context);
  context.ntlCargoEdited(intake);
  assert.deepEqual(intake.warnings.map((w) => [w.code, w.level, w.path]), [['coverage.ntl-cargo', 'check', 'coverage.cargo']]);
  intake.done = [0];
  intake.record.coverage.cargo = false;
  context.ntlCargoEdited(intake);
  assert.deepEqual(intake.warnings.map((w) => [w.code, w.level]), [['coverage.ntl-cargo', 'info']], 'retired');
  intake.record.coverage.cargo = true;
  context.ntlCargoEdited(intake);
  assert.deepEqual([intake.warnings.map((w) => [w.code, w.level]), intake.done], [[['coverage.ntl-cargo', 'check']], []], 'asked again, not checked');
  assert.match(extractFunction('agentEdit'), /if \(\['coverage\.ntl', 'coverage\.cargo', 'coverage\.autoLiability'\]\.includes\(path\)\) \{ ntlCargoEdited\(state\.intake\); await save\(\); render\(\); \}/);
});

// (TNI, 2026-10-26: answer to PR question, #192) NTL and primary auto liability both asked for is
// an intake check naming the conflict. Today's form can't ask for both (Non-Trucking is its auto
// liability answer): the agent's NTL Yes with auto liability Yes does, so the check follows the
// agent's edits of NTL or auto liability, as the NTL-with-cargo check does.
test('the NTL-with-primary-liability check follows the agent\'s edits', () => {
  const intake = { record: { coverage: { ntl: true, autoLiability: 'Yes' } }, warnings: [], done: [] };
  const context = { ntlWithPrimary: (r) => r.coverage.ntl === true && r.coverage.autoLiability === 'Yes', NTL_PRIMARY_MESSAGE: 'ntl and primary' };
  vm.runInNewContext(extractFunction('ntlPrimaryEdited'), context);
  context.ntlPrimaryEdited(intake);
  assert.deepEqual(intake.warnings.map((w) => [w.code, w.level, w.path, w.msg]), [['coverage.ntl-primary', 'check', 'coverage.autoLiability', 'ntl and primary']]);
  intake.done = [0];
  intake.record.coverage.ntl = false;
  context.ntlPrimaryEdited(intake);
  assert.deepEqual(intake.warnings.map((w) => [w.code, w.level]), [['coverage.ntl-primary', 'info']], 'retired');
  intake.record.coverage.ntl = true;
  context.ntlPrimaryEdited(intake);
  assert.deepEqual([intake.warnings.map((w) => [w.code, w.level]), intake.done], [[['coverage.ntl-primary', 'check']], []], 'asked again, not checked');
  // Never asked while they aren't both asked for.
  const other = { record: { coverage: { ntl: true, autoLiability: 'Non-Trucking' } }, warnings: [], done: [] };
  context.ntlPrimaryEdited(other);
  assert.deepEqual(other.warnings, []);
  assert.match(extractFunction('agentEdit'), /if \(\['coverage\.ntl', 'coverage\.autoLiability'\]\.includes\(path\)\) ntlPrimaryEdited\(state\.intake\);/);
});

// The review of PR #176: auto liability edited away from Non-Trucking left "NTL is set to Yes" on
// the intake (NTL was unset) and asked nothing about an NTL mention in the notes, the only warning
// AmWINS gives; edited to Non-Trucking, the notes' question stayed, asking to set what is set.
test('an edit of auto liability or NTL keeps the intake\'s NTL items in step', () => {
  const context = { ntlMention: (t) => (/NTL/.test(t) ? 'Needs NTL' : null), ntlCheckMessage: (l) => `ask: ${l}`, NTL_FORM_MESSAGE: 'form says NTL',
    intakeNotes: (r) => [r.claims?.text, r.notes?.text].filter(Boolean).join('\n'), nonTruckingAnswer: (v) => /^non[\s-]*trucking$/i.test(String(v ?? '')) };
  vm.runInNewContext(`${extractFunction('ntlNotesItem')}\n${extractFunction('ntlAnswerEdited')}`, context);
  const intake = { record: { coverage: { autoLiability: 'Non-Trucking', ntl: true }, claims: { text: 'No' }, notes: { text: 'Needs NTL' } },
    warnings: [{ code: 'coverage.ntl-form', path: 'coverage.ntl', level: 'info', msg: 'form says NTL' }], done: [0] };
  const items = () => intake.warnings.map((w) => [w.code, w.level, w.msg === 'form says NTL' || /^ask/.test(w.msg)]);
  // Yes (rederive unset NTL): the form's note retired, the notes asked about.
  intake.record.coverage = { autoLiability: 'Yes', ntl: null };
  context.ntlAnswerEdited(intake, 'coverage.autoLiability');
  assert.deepEqual(items(), [['coverage.ntl-form', 'info', false], ['coverage.ntl', 'check', true]]);
  // Non-Trucking again: the form's note back, the notes' question retired.
  intake.record.coverage = { autoLiability: 'Non-Trucking', ntl: true };
  context.ntlAnswerEdited(intake, 'coverage.autoLiability');
  assert.deepEqual(items(), [['coverage.ntl-form', 'info', true], ['coverage.ntl', 'info', false]]);
  // NTL set to No by the agent: the form's note follows; the notes aren't asked about again.
  intake.record.coverage = { autoLiability: 'Non-Trucking', ntl: false };
  context.ntlAnswerEdited(intake, 'coverage.ntl');
  assert.deepEqual(items(), [['coverage.ntl-form', 'info', false], ['coverage.ntl', 'info', false]]);
  assert.match(extractFunction('agentEdit'), /if \(\['coverage\.ntl', 'coverage\.autoLiability'\]\.includes\(path\)\) ntlAnswerEdited\(state\.intake, path\);/);
  assert.match(extractFunction('claimsTextEdited'), /ntlNotesItem\(intake\);/);
});


// The maintainer, 2026-10-26, live run: Progressive's Rates on an NTL quote showed a "Non-trucking
// liability" item asking to be marked done, with no Mark done (a helper's reminder has no field). Its
// Mark done marks the helper done for the tab, as a click of the fill's would, and can be undone.
test('a helper\'s reminder has a Mark done that marks the helper done for the tab', async () => {
  // The review of PR #176: only a reminder the fill marks as markable (`action`, the helper's own
  // scoped id), never one parsed from its path (ntlStillAdded's hold, a vehicle tile's `:0`). Its
  // row's Mark done (report-view.jsx: one for a field or an `action`) marks the helper (markRow).
  const marks = [];
  const row = { state: {}, markDone: (...a) => marks.push(['field', a[1]]), markActionDone: (...a) => marks.push(['action', a[1]]) };
  vm.runInNewContext(extractFunction('markRow'), row);
  const ctx = { tabId: 4, page: 'CoveragesRates' };
  for (const x of [{ key: 'k', action: 'ignored' }, { key: null, action: 'ntlRates' }, { key: null, path: 'action.ntlRates' }]) row.markRow({ x }, ctx);
  assert.deepEqual(marks, [['field', 'k'], ['action', 'ntlRates']], 'a field first; a reminder by its action; none from a path');
  assert.doesNotMatch(extractFunction('markRow'), /x\.path\.slice\('action\.'/);
  const state = { tab: { id: 4, url: 'CoveragesRates' }, filling: false, doneActions: new Set(), intake: null };
  const persisted = [];
  let settled = null;
  // Its row (needRecord).
  const item = { type: 'need', icon: '•', wait: 'Left for you', settled: null };
  const context = { state, pageOf: (u) => u, persistDoneActions: async (tabId) => { persisted.push([tabId, [...state.doneActions]]); },
    settleNeed: (it, how, undo) => { settled = { how, undo }; it.settled = how; it.note = { text: '✓ Marked done' }; }, recount() {}, usage: { log() {} } };
  vm.runInNewContext(extractFunction('markActionDone'), context);
  await context.markActionDone(item, 'ntlRates', 4, 'CoveragesRates');
  assert.deepEqual([[...state.doneActions], settled.how, persisted.at(-1)], [['ntlRates'], 'marked', [4, ['ntlRates']]]);
  await settled.undo();
  assert.deepEqual([[...state.doneActions], item.settled, item.note], [[], null, null], 'undone: the row open again');
  // Another tab or page in front, or a fill running: nothing.
  await context.markActionDone(item, 'ntlRates', 5, 'CoveragesRates');
  state.filling = true;
  await context.markActionDone(item, 'ntlRates', 4, 'CoveragesRates');
  assert.deepEqual([...state.doneActions], []);
});


// The AI key (CLAUDE.md: credentials stay out of logs): Add key opens its box with the saved key in
// it, put there by the panel and read from there on Save; the panel's state only says whether the box
// is open. Escape closes it without saving, and not Settings with it.
test('the AI key is put in its box and read from it, never into the panel\'s state; Save, Enter and Escape', async () => {
  const els = new Map();
  const el = (id) => {
    if (!els.has(id)) els.set(id, { id, value: '', focus() { focused.push(id); } });
    return els.get(id);
  };
  const focused = [];
  const calls = [];
  const settings = { lunaKey: 'sk-saved' };
  const state = { keyFormOpen: false, aiSettingsRun: 0, aiRun: 0, aiAsking: new Map(), aiCache: new Map([['a', { done: false }], ['b', { done: true }]]) };
  const context = { state, $: el, flushSync: (fn) => { calls.push('flush'); fn(); },
    usage: { settings: async () => settings, saveSettings: async (patch) => { calls.push(['save', { ...patch }]); Object.assign(settings, patch); } },
    logSettings: (...args) => calls.push(['logSettings', ...args]), renderAiSettings: async () => calls.push('renderAiSettings'), reviewIntake: () => calls.push('reviewIntake') };
  vm.runInNewContext(`${extractFunction('openKeyForm')}\n${extractFunction('aiActs')}\nvar acts = aiActs();`, context);
  // Add key: the box is drawn open first, then the saved key put in it and focused.
  await context.acts.keyEdit();
  assert.equal(state.keyFormOpen, true);
  assert.deepEqual([calls[0], el('ai-openai-key').value, focused], ['flush', 'sk-saved', ['ai-openai-key']]);
  // Enter saves what the box holds, trimmed; the box is emptied and closed, and focus goes back.
  el('ai-openai-key').value = ' sk-new ';
  let prevented = 0;
  context.acts.keyKey({ key: 'Enter', preventDefault: () => { prevented++; }, stopPropagation: () => { throw new Error('Enter is not stopped'); } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(calls.filter((c) => c[0] === 'save'), [['save', { lunaKey: 'sk-new' }]]);
  assert.deepEqual(calls.find((c) => c[0] === 'logSettings'), ['logSettings', 'changed', 'aiKey']);
  assert.deepEqual([el('ai-openai-key').value, state.keyFormOpen, focused.at(-1), prevented], ['', false, 'key-edit', 1]);
  assert.deepEqual([...state.aiCache.keys()], ['b'], 'answers asked with the old key are dropped');
  // The driver-name check's switch (AI-15) saves its own setting and logs it by its name.
  await context.acts.aiNames(false);
  assert.deepEqual(calls.filter((c) => c[0] === 'save').at(-1), ['save', { lunaNames: false }]);
  assert.deepEqual(calls.filter((c) => c[0] === 'logSettings').at(-1), ['logSettings', 'changed', 'aiNames']);
  // Escape: emptied and closed without saving; stopped, so Settings stays open.
  await context.acts.keyEdit();
  el('ai-openai-key').value = 'typed';
  let stopped = 0;
  context.acts.keyKey({ key: 'Escape', preventDefault() {}, stopPropagation: () => { stopped++; } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual([el('ai-openai-key').value, state.keyFormOpen, stopped, focused.at(-1), calls.filter((c) => c[0] === 'save').length], ['', false, 1, 'key-edit', 2]);
  assert.doesNotMatch(JSON.stringify([...Object.entries(state)]), /sk-/, 'no key in the panel\'s state');
  // The box and its button in Settings (settings-view.jsx): a password box, never given a value by React.
  const view = fs.readFileSync(new URL('../sidepanel/panel/settings-view.jsx', import.meta.url), 'utf8');
  assert.match(view, /<input id="ai-openai-key" type="password" placeholder="Paste the key from your manager" autoComplete="off" aria-labelledby="key-label" onKeyDown=\{\(e\) => act\.keyKey\(e\)\} \/>/);
});

// A frame that swaps its document between the panel's injection of the kit and its snapshot read (a
// hidden chat frame still loading: the AmWINS mock's Intercom frame) has no kit when the read runs.
// The read threw there ("Cannot read properties of undefined (reading 'decisionSnapshot')", the Luna
// mock, 2026-10-26, 3 of 11 runs on the speed branch, 0 of 6 on main). It now gives that frame null,
// which differs from any snapshot taken before, so the decision is refused as on a changed page,
// as the panel's callers already did when the read failed.
test('every snapshot read gives a frame without the kit null instead of throwing', () => {
  const reads = SIDEPANEL.match(/\(\) => \(?globalThis\.__raterKit[^\n]*?decisionSnapshot\(\)[^\n]*?\)(?=[),;])/g) ?? [];
  assert.ok(reads.length >= 9, `snapshot reads found: ${reads.length}`);
  for (const source of reads) {
    assert.equal(vm.runInNewContext(`(${source})()`, {}), null, `no kit: ${source}`);
    assert.equal(vm.runInNewContext(`(${source})()`, { __raterKit: { decisionSnapshot: () => 'snapshot' } }), 'snapshot', `the kit's: ${source}`);
  }
  assert.doesNotMatch(SIDEPANEL, /\(\) => globalThis\.__raterKit\.decisionSnapshot\(\)/, 'no read that throws without the kit');
});

// REC-14 (audit 2026-11-07): an AI apply and the agent's own panel answer wrote the same "fill"
// marker as a fill, and their answers said nothing to the recording.
test('a recording\'s fill marker says what went in, and AI applies and picks from a row ask the kit to say what they do', () => {
  // The marker says what went in (`what`, FLOW-15); the kit says its answers by whom too.
  assert.match(SIDEPANEL, /rec\.store\.add\(\[\{ kind: 'fill', t, frame: 0, on, what: fillingWhat, \.\.\.which \}\]\);/);
  const ai = extractFunction('applyAi');
  assert.match(ai, /state\.fillingKind = 'ai';\s+state\.filling = true;/);
  assert.match(ai, /\[\[a\], expected, guardToken, \{ stopSteps: Object\.keys\(ctx\.carrier\.stopSteps \?\? \{\}\), \.\.\.\(traced\(ctx\.tabId\) \? \{ trace: true \} : \{\}\) \}\]/);
  const agent = extractFunction('agentAnswer');
  assert.match(agent, /state\.fillingKind = 'pick';\s+state\.filling = true;/);
  // (`by` carries a type-only cast to 'agent', for RaterKit's answer.)
  assert.match(agent, /by: \/\*\* @type \{'agent'\} \*\/ \('agent'\), \.\.\.\(traced\(tabId\) \? \{ trace: true \} : \{\}\) \}\]/);
  // The traced tab: only the recording's own, while it runs.
  const at = SIDEPANEL.indexOf('const traced = ');
  const context = { state: { recording: { tabId: 4, stopping: false } } };
  vm.runInNewContext(SIDEPANEL.slice(at, SIDEPANEL.indexOf(';\n', at) + 1).replace('const traced', 'globalThis.traced'), context);
  assert.deepEqual([context.traced(4), context.traced(5)], [true, false]);
  context.state.recording.stopping = true;
  assert.equal(context.traced(4), false);
});

// REC-04 (audit 2026-11-07; W44-23): with the panel on another tab, each new document of the recorded
// tab lost the trace, nothing said so, and a closed recorded tab left the recording running empty.
test('the recording follows its own tab whatever tab the panel follows, says when the panel is away, and ends with the tab', async () => {
  const added = [];
  const injected = [];
  const said = [];
  const stops = [];
  const store = { count: 0, durable: true, writeFailures: 0, beat() {}, add: (events) => added.push(...events) };
  const state = { tab: { id: 4 }, recording: { tabId: 4, started: 0, stopping: false, carrier: { pageAdapter: 'src/content/carriers/progressive.js' }, store }, devrec: {} };
  const context = { state, Date, Number,
    devrecSaid: (s) => said.push(s), stopRecording: (why) => { stops.push(why); state.recording.stopping = true; },
    chrome: { scripting: { executeScript: async ({ target, files }) => { injected.push([target.tabId, target.allFrames, files.map((f) => f.split('/').pop())]); } } } };
  vm.runInNewContext(['renderDevrec', 'noteFollowed', 'recordedTabUpdated', 'recordedTabRemoved'].map(extractFunction).join('\n'), context);
  context.renderDevrec();
  assert.deepEqual(added, [], 'on the recorded tab: nothing to say');
  // The panel follows another tab: said once in the timeline, and on the panel's line while it lasts.
  state.tab = { id: 9 };
  state.filled = new Map();
  context.renderDevrec();
  context.renderDevrec();
  assert.deepEqual(JSON.parse(JSON.stringify(added)).map((e) => [e.kind, e.away, e.followed, e.recorded]), [['panel', true, 9, 4]]);
  assert.match(said.at(-1), /The panel is on another tab: only the tab the recording began on is recorded/);
  // A new document in the recorded tab gets the trace, with the recorder and the carrier's adapter.
  await context.recordedTabUpdated(4, { status: 'loading' });
  await context.recordedTabUpdated(7, { status: 'complete' });
  await context.recordedTabUpdated(4, { status: 'complete' });
  assert.deepEqual(JSON.parse(JSON.stringify(injected)), [[4, true, ['progressive.js', 'field-key.js', 'recorder.js', 'trace.js']]]);
  // Back on it: said, and the panel's own reinjection (ensureRecorder) does it again.
  state.tab = { id: 4 };
  context.renderDevrec();
  assert.deepEqual(added.map((e) => e.away), [true, false]);
  assert.doesNotMatch(said.at(-1), /another tab/);
  await context.recordedTabUpdated(4, { status: 'complete' });
  assert.equal(injected.length, 1);
  // Another tab closed: nothing; the recorded one: the recording is saved, saying why.
  context.recordedTabRemoved(9);
  assert.deepEqual(stops, []);
  context.recordedTabRemoved(4);
  assert.deepEqual(stops, ['The recorded tab was closed.']);
  assert.equal(added.at(-1).closed, true);
  const wire = extractFunction('wire');
  assert.match(wire, /chrome\.tabs\.onUpdated\.addListener\(recordedTabUpdated\);\s+chrome\.tabs\.onRemoved\.addListener\(recordedTabRemoved\);/);
  // Review of PR #383: noted as the panel changes tab, not only at the line's next render, so a
  // move away and back within a second is in the timeline too.
  const marks = added.length;
  state.recording.stopping = false;
  state.tab = { id: 9 };
  state.filled = new Map();
  context.noteFollowed();
  state.tab = { id: 4 };
  context.noteFollowed();
  assert.deepEqual(added.slice(marks).map((e) => e.away), [true, false]);
  const refresh = extractFunction('refreshTab');
  const sets = [...refresh.matchAll(/^\s*state\.tab = (?!null; return).*$/gm)];
  assert.equal(sets.length, 2);
  for (const m of sets) assert.match(refresh.slice(m.index + m[0].length), /^\s*(?:\/\/.*\s*)*noteFollowed\(\);/, 'each tab the panel follows is noted as it is set');
});

// REC-01 (audit 2026-11-07): the recording didn't say which fill run it was, nor what it left and
// why; those facts were in the usage log only.
test('a recording copies in the usage events of its own quote as they are logged, and its fill ends name their run', async () => {
  const added = [];
  let tap = null;
  const rec = { stopping: false, store: { manifest: { session: 's1' }, add: (events) => added.push(...events) } };
  const state = { recording: rec };
  const context = { state, Date, Number, usage: { onLogged: (fn) => { tap = fn; return () => { tap = null; }; } } };
  vm.runInNewContext(extractFunction('copyUsage'), context);
  const untap = context.copyUsage(rec);
  tap([{ type: 'fill_run', run: 'r1' }, { type: 'fill_field', run: 'r1', result: 'failed' }], { t: '2026-11-07T10:00:00.000Z', session: 's1' });
  tap([{ type: 'page_view' }], { t: '2026-11-07T10:00:01.000Z', session: 's2' });
  assert.deepEqual(added.map((e) => [e.kind, e.t, e.frame, e.event.type]), [['usage', Date.parse('2026-11-07T10:00:00.000Z'), 0, 'fill_run'], ['usage', Date.parse('2026-11-07T10:00:00.000Z'), 0, 'fill_field']], 'another quote\'s are not');
  rec.stopping = true;
  tap([{ type: 'fill_run' }], { t: '2026-11-07T10:00:02.000Z', session: 's1' });
  assert.equal(added.length, 2, 'nothing once the recording stops');
  untap();
  assert.equal(tap, null);
  // The usage log tells its taps each event as it is logged.
  const usageLog = await import('../sidepanel/usage-log.js');
  const told = [];
  const off = usageLog.onLogged((events, at) => told.push([events.map((e) => e.type), at.session]));
  await usageLog.log({ type: 'page_view' });
  off();
  await usageLog.log({ type: 'page_view' });
  assert.deepEqual(told, [[['page_view'], null]]);
  // A fill's end marker names its run, how it was asked and its page (core.js), as fill.js and
  // coordinator.js say them on fillingFor.
  assert.match(SIDEPANEL, /const which = f\?\.run \? \{ run: f\.run, how: f\.how \?\? null, page: f\.page \?\? null \} : \{\};\n\s+rec\.store\.add\(\[\{ kind: 'fill', t, frame: 0, on, what: fillingWhat, \.\.\.which \}\]\);/);
  // A problem report keeps the page's layout as it is (REC-08), once the report is on its way.
  assert.match(extractFunction('wireUsage'), /await uploadNow\(\);\n\s+\/\/[^\n]*\n\s+\/\/[^\n]*\n\s+if \(page\) scheduleLayout\(page, 'problem'\);/);
  assert.match(extractFunction('fillPage'), /how: auto \? String\(auto\) : confirmed \? 'looks-right' : continuing \? 'continue' : 'agent', page \};/);
  assert.match(extractFunction('autoFill'), /stopping: false, how: 'follow-up', page, auto: true, started: Date\.now\(\) \};/);
});

// REC-05 (audit 2026-11-07): nothing showed what the page looked like at a failure.
test('a fill that ended with something failed, left or holding Continue, and a note, keep the page\'s layout in the recording', async () => {
  const added = [];
  const layouts = [];
  const asked = [];
  const rec = { tabId: 4, carrier: { id: 'amwins', layoutSteps: true }, stopping: false, momentBusy: false,
    store: { layouts: 0, manifest: { id: 'amwins-x' }, add: (events) => added.push(...events), addLayout: async (l) => { layouts.push(l); return `layouts/000${++rec.store.layouts}.json`; } } };
  const state = { recording: rec, intake: { record: {} }, active: {}, filling: false, layoutChain: Promise.resolve() };
  const frames = [{ isTopFrame: true, page: '/application', step: 'Drivers', controls: [{}, {}] }, { isTopFrame: false, controls: [] }];
  const context = { state, Date, String, Error, Object, Promise, setTimeout, MOMENT_WAIT_MS: 60_000, planFor: () => [], redactionTerms: () => [],
    runKit: async (tabId) => { asked.push(tabId); return frames.map((result) => ({ result })); } };
  vm.runInNewContext(['takeMoment', 'momentAfterRun'].map(extractFunction).join('\n'), context);
  context.momentAfterRun([{ kind: 'kit', what: 'run', on: false, filled: 3, failed: 0, leftRequired: 0, blockers: 0 }]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(added, [], 'a fill that left nothing: no moment');
  // Asked as the kit's run ends, while the panel's fill is still under way: read once it has ended
  // (a capture during a fill could catch the page half filled, or get in the fill's way).
  state.filling = true;
  context.momentAfterRun([{ kind: 'kit', what: 'run', on: false, filled: 3, failed: 1, leftRequired: 2, blockers: 0 }]);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(asked, [], 'never read while filling');
  state.filling = false;
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(asked, [4], 'the recorded tab is read');
  assert.deepEqual(added.map((e) => [e.kind, e.why, e.layout, e.fields]), [['moment', 'fill ended: 1 failed, 2 left for you', 'layouts/0001.json', 2]]);
  assert.deepEqual([layouts[0].kind, layouts[0].version, layouts[0].note, layouts[0].page, layouts[0].step, layouts[0].frames.length], ['page-capture', 2, 'fill ended: 1 failed, 2 left for you', '/application', 'Drivers', 1]);
  // A note takes one too, with its words; a capture taken meanwhile is a note naming its file.
  const noted = { ...context, $: () => ({ value: '' }) };
  rec.redact = (s) => s;
  vm.runInNewContext(['noteRecording', 'noteCaptured'].map(extractFunction).join('\n'), noted);
  noted.takeMoment = (why, extra) => added.push({ kind: 'moment', why, ...extra });
  assert.equal(noted.noteRecording('waited too long'), true);
  noted.noteCaptured('capture-amwins-x-001-application.json');
  assert.deepEqual(added.slice(1).map((e) => [e.kind, e.text ?? e.why, e.note ?? e.capture ?? null]),
    [['note', 'waited too long', null], ['moment', 'note', 'waited too long'], ['note', 'capture capture-amwins-x-001-application.json', 'capture-amwins-x-001-application.json']]);
  // It only reads the page: no click, value or event of its own.
  assert.doesNotMatch(extractFunction('takeMoment'), /\.click\(|\.value\s*=|dispatchEvent/);
});

// Audit 2026-11-07, LIVE-14: a fill that ends needing the agent while they look elsewhere sounds a
// short tone, once per page, only with its own switch on (off by default).
test('the your-turn tone: a fill ending on the agent, switch on, once per page, only when they look elsewhere', async () => {
  let played = 0;
  let away = true;
  const sandbox = { state: { switches: { turnSound: true }, tab: { id: 7, url: 'https://rater.test/a' } }, Set, Promise,
    lookingElsewhere: async () => away, playTurnTone: () => { played++; } };
  vm.createContext(sandbox);
  const src = PANEL_SOURCE;
  const start = src.indexOf('const TURN_SOUND_PHASES');
  vm.runInContext(src.slice(start, src.indexOf('\n}\n', src.indexOf('function noteTurn', start)) + 2).replace(/^let /gm, 'var ').replace(/^const /gm, 'var '), sandbox);
  const settle = () => new Promise((resolve) => { setImmediate(resolve); });
  const step = (phase) => sandbox.noteTurn({ phase });
  assert.equal(step('ready'), false);
  assert.equal(step('filling'), false);
  assert.equal(step('needs'), true, 'filling → needs: the agent\'s turn');
  await settle();
  assert.equal(played, 1);
  step('filling');
  assert.equal(step('needs'), false, 'the same page: once');
  sandbox.state.tab.url = 'https://rater.test/b';
  step('filling');
  away = false;
  assert.equal(step('check'), true);
  await settle();
  assert.equal(played, 1, 'they look at the quote tab: no tone');
  // Review of #506: a page whose fill ended in view stays eligible; two checks at once play once.
  away = true;
  step('filling');
  assert.equal(step('needs'), true, 'no tone yet on this page: asked again');
  step('filling');
  assert.equal(step('needs'), false, 'a check under way: not asked twice');
  await settle();
  assert.equal(played, 2, 'the later fill, ended while they look elsewhere, sounds once');
  step('filling');
  assert.equal(step('needs'), false, 'played on this page: once');
  sandbox.state.tab.url = 'https://rater.test/c';
  step('filling');
  assert.equal(step('finished'), false, 'quote done has its own chime');
  sandbox.state.switches.turnSound = false;
  sandbox.state.tab.url = 'https://rater.test/d';
  step('filling');
  assert.equal(step('needs'), false, 'switch off');
  // Never set by the agent: on, the default for agents (the maintainer, 2026-11-10).
  delete sandbox.state.switches.turnSound;
  sandbox.state.tab.url = 'https://rater.test/e';
  step('filling');
  assert.equal(step('needs'), true, 'on by default');
  const view = fs.readFileSync(new URL('../sidepanel/panel/settings-view.jsx', import.meta.url), 'utf8');
  assert.ok(view.includes('id="turn-sound"') && view.includes('checked={switches.turnSound !== false}'));
});

// Audit 2026-11-07, LIVE-08: the dock's bar is measured while the fill answers (the share of the
// page's questions judged), and moves without a measure while it reads, waits or continues.
test('the dock measures a fill by the questions judged, only while it answers', () => {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(extractFunction('fillShare'), sandbox);
  assert.equal(sandbox.fillShare({ count: { judged: 3, seen: 12 }, phase: null }), 0.25);
  assert.equal(sandbox.fillShare({ count: { judged: 15, seen: 12 }, phase: null }), 1, 'never past full');
  assert.equal(sandbox.fillShare({ count: { judged: 3, seen: 12 }, phase: { name: 'waiting' } }), null, 'waiting: unmeasured');
  assert.equal(sandbox.fillShare({ count: { judged: 0, seen: 0 }, phase: null }), null, 'nothing read yet');
  assert.ok(extractFunction('fillingSaid').includes('progress: share ?? true'));
  const view = fs.readFileSync(new URL('../sidepanel/panel/steps-view.jsx', import.meta.url), 'utf8');
  assert.ok(view.includes('role="progressbar"') && view.includes('aria-valuenow={Math.round(d.progress * 100)}'));
});

// Audit 2026-11-07, LEARN-14: a report has a kind from the box's list and a reference the agent can
// quote, the first eight characters of its event id.
test('a problem report is logged with its kind, and the footer says its reference', () => {
  const said = {};
  vm.runInNewContext(extractFunction('problemSaid') + extractFunction('problemFate'), said);
  const at = new Date(2026, 10, 9, 14, 5);
  assert.match(said.problemSaid('queued', { state: 'ok' }, false, at, '1A2B3C4D'), /It goes to TNI with the next upload. Reference: 1A2B3C4D.$/);
  assert.ok(SIDEPANEL.includes("const problemRef = (id) => String(id).replace(/-/g, '').slice(0, 8).toUpperCase();"));
  assert.ok(SIDEPANEL.includes("type: 'problem_report', carrier: state.tab?.carrier?.id ?? null, page, kind,"));
  const html = fs.readFileSync(new URL('../sidepanel/sidepanel.html', import.meta.url), 'utf8');
  for (const kind of ['wrong-answer', 'stuck', 'missing-question', 'slow', 'other']) assert.ok(html.includes(`<option value="${kind}"`), kind);
});

// Audit 2026-11-07, DATA-05: the agent fixing a flagged value checks its card off, breaking it
// again reopens it; a check the value alone doesn't settle, and an info note, stay as they were.
test('a check on a field follows the agent\'s edit of it: fixed, it is checked; broken again, open', () => {
  const sandbox = { checkHolds };
  vm.createContext(sandbox);
  vm.runInContext(extractFunction('followChecks'), sandbox);
  const intake = { done: [2], warnings: [
    { code: 'dob.invalid', level: 'check', path: 'drivers[0].dob' },
    { code: 'dob.unusual-age', level: 'check', path: 'drivers[0].dob' },
    { code: 'vin.missing', level: 'check', path: 'vehicles[0].vin' },
    { code: 'dob.invalid', level: 'info', path: 'drivers[0].dob' },
  ] };
  assert.equal(sandbox.followChecks(intake, 'drivers[0].dob', '04/12/1980', 2026), true);
  assert.deepEqual([...intake.done], [2, 0], 'a valid date: checked; the age check and the note as they were');
  assert.equal(sandbox.followChecks(intake, 'drivers[0].dob', '04/12/1980', 2026), false, 'nothing new');
  assert.equal(sandbox.followChecks(intake, 'drivers[0].dob', '13/45/1980', 2026), true);
  assert.deepEqual([...intake.done], [2], 'broken again: open');
  assert.equal(sandbox.followChecks(intake, 'vehicles[0].vin', '', 2026), true);
  assert.deepEqual([...intake.done], [], 'the VIN emptied: missing again');
  assert.match(extractFunction('agentEdit'), /if \(followChecks\(state\.intake, path, after\)\) renderWarnings\(\);/);
});

// The header's carrier logo shared .rater-logo with the Open a rater card's buttons, whose padding
// squeezed the 15px image to a few pixels (the maintainer, 2026-11-09). Its class is its own: one
// rule sizes it, with no padding, at a readable height.
test('the header carrier logo has its own class, sized by one rule without padding', () => {
  const css = panelStyles();
  const html = fs.readFileSync(new URL('../sidepanel/sidepanel.html', import.meta.url), 'utf8');
  const cls = html.match(/<img id="site-logo" class="([\w-]+)"/)?.[1];
  assert.equal(cls, 'carrier-logo');
  const rules = [...css.matchAll(new RegExp(String.raw`(^|[\s,}])\.${cls}(?![\w-])[^{]*\{([^}]*)\}`, 'g'))].map((m) => m[2]);
  assert.equal(rules.length, 1, 'one rule styles the header logo');
  assert.doesNotMatch(rules[0], /padding/);
  assert.ok(Number(rules[0].match(/(?:^|;)\s*height:\s*(\d+)px/)?.[1]) >= 20, rules[0]);
});

// Issue #587: free-text typing coalesces into one settled field_change usage event while keeping
// agent-edit bookkeeping immediate, choice/date controls unchanged, and causal log ordering intact.
function textCoalesceHarness({ carrier = { id: 'amwins', layoutSteps: amwins.layoutSteps, autoFillUrl: /amwins\.test/ }, record = { applicant: { email: 'jordan@avery.test', name: 'Avery Freight' }, operations: {}, vehicles: [], trailers: [], drivers: [], coverage: {} }, filled = new Map(), session = { id: 'sess-1', intakeId: 'int-1', keySalt: 'salt-1' }, extraFns = [], overrides = {}, useRealUsageLog = false } = {}) {
  const logged = [];
  const taps = new Set();
  const beforeHooks = new Set();
  let flushingBefore = false;
  let seq = 0;
  const timers = new Map();
  let nextTimer = 1;
  let currentSession = session;
  let clock = Date.parse('2026-11-19T12:00:00.000Z');
  const persistedKeys = [];
  const answered = [];
  const replies = [];
  const recorderCmds = [];
  const state = {
    intake: { record, intakeId: session?.intakeId ?? 'int-1' },
    tab: { id: 1, url: 'https://amwins.test/application/businessauto', carrier },
    active: { drivers: 0, vehicles: 0, trailers: 0 },
    switches: { autoFollowUps: true, autoAdvance: false, autoPages: false, overwrite: false },
    filled,
    labels: new Map(),
    choices: new Map(),
    agentKeys: new Map(),
    visitedPages: new Set(),
    autoPages: new Set(['/application/businessauto']),
    autoPaused: false,
    autoPending: false,
    autoDrawn: null,
    autoTimer: null,
    layoutReadyTabs: new Set([1]),
    layoutNewTabs: new Set(),
    layoutHold: false,
    lastLayouts: new Map(),
    layoutChain: Promise.resolve(),
    layoutTimer: null,
    layoutPending: null,
    layoutLatest: null,
    layoutGeneration: 0,
    layoutErrors: 0,
    layoutErrorsLogged: new Set(),
    intakeRevision: 0,
    quoteStates: new Map(),
    tabSteps: new Map([[1, 'Insured Info']]),
    stopScreens: new Map(),
    tabSessions: new Map(),
    doneActions: new Set(),
    doneSteps: new Set(),
    advanceRetried: new Set(),
    unitForms: { vehicles: {}, drivers: {}, trailers: {} },
    unitShown: null,
    reports: new Map([['1|/application/businessauto|Insured Info', { fields: 5, filled: 5 }]]),
    reportFor: null,
    lastRuns: new Map(),
    recording: null,
    filling: false,
    fillingKind: null,
    fillingFor: null,
    closing: false,
    resetting: false,
    resetDepth: 0,
    newQuoteFailed: false,
    aiDocks: new Map(),
    staleFills: [],
    cards: {},
  };
  let logDelay = null;
  const mockUsage = {
    beforeLog: (fn) => { beforeHooks.add(fn); return () => beforeHooks.delete(fn); },
    onLogged: (fn) => { taps.add(fn); return () => taps.delete(fn); },
    currentSession: () => currentSession,
    startSession: (intakeId) => { currentSession = { id: `sess-${intakeId}`, intakeId, keySalt: `salt-${intakeId}` }; return currentSession; },
    restoreSession: (s) => { currentSession = s; },
    log: (...events) => {
      if (!flushingBefore && beforeHooks.size) {
        flushingBefore = true;
        try { for (const fn of beforeHooks) fn(events); } finally { flushingBefore = false; }
      }
      const fallbackT = new Date(clock).toISOString();
      const sid = currentSession?.id ?? null;
      const iid = currentSession?.intakeId ?? null;
      const stamped = events.map((e) => ({ seq: ++seq, t: fallbackT, session: sid, intakeId: iid, ...e }));
      for (const fn of taps) fn(stamped, { t: fallbackT, session: sid });
      logged.push(...stamped);
      return logDelay ? logDelay() : Promise.resolve();
    },
  };
  const usage = useRealUsageLog ? realUsageLog : mockUsage;
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  }
  const context = {
    state,
    URL,
    Date: FakeDate,
    Number,
    Array,
    Map,
    Set,
    Promise,
    JSON,
    Object,
    crypto: { randomUUID },
    chrome: { tabs: { sendMessage: async (tabId, msg) => { recorderCmds.push({ tabId, ...msg }); }, get: async (id) => ({ id, url: state.tab?.url ?? '' }) } },
    rulesVersion: null,
    fillDefaultsHash: () => undefined,
    fillProblem() {},
    setTimeout: (fn, ms) => {
      const id = nextTimer++;
      timers.set(id, { fn, ms, due: clock + ms });
      return id;
    },
    clearTimeout: (id) => { timers.delete(id); },
    clearInterval: () => {},
    $: () => ({ checked: false, hidden: false }),
    usage,
    redactor,
    redactionTerms: () => [],
    fieldChangeEvent,
    knownStep,
    sha256Hex,
    fillEvents,
    viewOf: (tabId, page) => `t${tabId}:${page === 'AddVehicle' ? `v${state.active.vehicles}` : 'top'}`,
    scheduleLayout() {},
    scheduleAutoFill() {},
    agentHelperDone() {},
    quoteStatePick: () => undefined,
    persistAgentKeys: () => persistedKeys.push(new Map([...state.agentKeys].map(([k, v]) => [k, new Set(v)]))),
    persistUnitForms() {},
    persistAiPending: async () => {},
    restoreAiPending: async () => {},
    pruneAgentRecords: async () => {},
    clearAgentKeys: async () => {},
    settleRejectedAi: async () => false,
    retireAiOrigins: async () => {},
    answeredOnPage: (page, list) => answered.push({ page, keys: list.map((c) => c.key) }),
    renderSite() {},
    renderSteps() {},
    renderPickers() {},
    render() {},
    refreshAnswers() {},
    renderDevrec() {},
    devrecSaid() {},
    saveRecording: async () => {},
    save: async () => {},
    stopPageIsOurs: () => false,
    onQuotePage: () => true,
    quoteOwnerIssue: () => false,
    portalHold: () => false,
    defaultsHold: () => false,
    stateIssue: () => null,
    pickListItem: async () => {},
    planFor: () => [],
    fillOptions: () => ({}),
    watchFill: () => () => {},
    noteMissingUnit() {},
    rememberFill: () => false,
    afterFill: () => false,
    runPendingPage() {},
    resumeHeldFill() {},
    showFinish() {},
    assistAfterFill() {},
    remarkAi: async () => {},
    bindQuoteTab() {},
    reportShown: () => false,
    recordLayout() {},
    ensureRecorder: async () => {},
    ...overrides,
  };
  vm.createContext(context);
  const fns = ['onRecorderMessage', 'registerTextChangeFlush', 'tellRecorder', 'noteStep', 'copyUsage', 'stopRecording', ...extraFns];
  vm.runInContext(`${PAGE_HELPERS}\n${fns.map(extractFunction).join('\n')}`, context);
  const unhook = context.registerTextChangeFlush();
  const advance = async (ms) => {
    const target = clock + ms;
    for (;;) {
      const next = [...timers.entries()].filter(([, e]) => e.due <= target).sort((a, b) => a[1].due - b[1].due)[0];
      if (!next) break;
      const [id, entry] = next;
      timers.delete(id);
      clock = entry.due;
      await entry.fn();
      for (let k = 0; k < 4; k++) await new Promise((r) => setImmediate(r));
    }
    clock = target;
  };
  const send = (msg, sender = { tab: { id: 1 }, frameId: 0 }) => context.onRecorderMessage({ ra: 'usage', ...msg }, sender, (r) => replies.push(r));
  return {
    context, state, logged, timers, advance, send, persistedKeys, answered, replies, recorderCmds, unhook,
    setSession: (s) => { currentSession = s; },
    setLogDelay: (fn) => { logDelay = fn; },
    now: () => clock,
    setNow: (ms) => { clock = ms; },
  };
}

test('real scheduleAutoFill/autoFill (including no-op auto fills that log fill_run on unfamiliar/held/advanceDue) does not split multi-tick free-text typing, while alternating step and no-step ticks coalesce with the known step', async () => {
  const filled = new Map([['desc', { path: 'operations.whatHaul', shown: 'General freight' }]]);
  let runKitCalls = 0;
  let kitResult = () => ({
    frameId: 0,
    result: {
      fields: 5, filled: [], kept: [{ key: 'desc' }], failed: [], noData: [], leftRequired: [],
      // Real conditions that force autoFill to call logFill even when filled/clicked are 0:
      unknown: [{ key: 'u1', label: 'Extra question', controlKind: 'text' }],
      held: 'check', advanceDue: 'none', actions: [], blockers: [],
    },
  });
  const h = textCoalesceHarness({
    filled,
    extraFns: ['reportKey', 'stepScope', 'scheduleAutoFill', 'autoFill'],
    overrides: {
      renderReport() {},
      runKit: async () => { runKitCalls++; return [kitResult()]; },
    },
  });
  h.state.switches.autoAdvance = true;
  h.state.switches.checkBeforeContinue = true;
  h.state.reports.set(h.context.reportKey(1, '/application/businessauto', h.state.tab.carrier), { fields: 5, filled: 5 });

  // Alternating stepped and step-less ticks (real AmWINS/GEICO behavior) + autoFill logging fill_run every tick!
  const ticks = [
    ['General freight', 'General freight - ', 'Insured Info'],
    ['General freight - ', 'General freight - dry', undefined],
    ['General freight - dry', 'General freight - dry van', 'Insured Info'],
    ['General freight - dry van', 'jordan@', undefined],
    ['jordan@', 'jordan@avery.test', undefined],
  ];
  let lastTickIso = '';
  for (let i = 0; i < ticks.length; i++) {
    const [before, after, step] = ticks[i];
    if (i === ticks.length - 1) h.state.labels.set('desc', 'Updated Operations Description');
    lastTickIso = new Date(h.now()).toISOString();
    h.send({ event: 'field_changes', page: '/application/businessauto', ...(step ? { step } : {}),
      changes: [{ key: 'desc', q: null, label: 'Operations Description', kind: 'text', before, after, agent: true }] });
    if (i === 0) {
      assert.equal(h.state.agentKeys.get('/application/businessauto')?.has('desc'), true, 'agent key protected immediately on tick 1');
    }
    if (i < ticks.length - 1) await h.advance(1500);
  }
  assert.ok(runKitCalls >= 4, `real autoFill ran between typing ticks (${runKitCalls} calls)`);
  assert.ok(h.logged.filter((e) => e.type === 'fill_run' && e.auto === true).length >= 4, 'no-op autoFill logged fill_run on unfamiliar/held/advanceDue');
  assert.equal(h.logged.filter((e) => e.type === 'field_change').length, 0, 'no partial field_change written despite auto fill_run logging and missing steps');
  assert.equal(h.persistedKeys.length, ticks.length, 'persistAgentKeys ran on every tick');
  assert.equal(h.answered.length, ticks.length, 'answeredOnPage ran on every tick');
  assert.equal(h.replies.filter((r) => r?.ok).length, ticks.length, 'every recorder message acknowledged immediately');

  // Quiet interval (4 s) flushes the one settled event, keeping the known step and last tick's timestamp
  await h.advance(4000);
  const fc = h.logged.filter((e) => e.type === 'field_change');
  assert.equal(fc.length, 1, 'exactly one field_change event after settling');
  assert.equal(fc[0].page, '/application/businessauto');
  assert.equal(fc[0].step, 'Insured Info', 'known step preserved when trailing ticks had no step');
  assert.equal(fc[0].label, 'Updated Operations Description', 'refreshed label on later tick is used');
  assert.equal(fc[0].change, 'edited', 'derived from first before ("General freight") and final after');
  assert.equal(fc[0].vsAutofill, 'different');
  assert.deepEqual(fc[0].matchesIntake, ['applicant.email'], 'matchesIntake computed on the final value');
  assert.equal(fc[0].t, lastTickIso, 'timestamp is the last recorder tick, not flush time');
  assert.equal(fc[0].session, 'sess-1');
  assert.equal(fc[0].intakeId, 'int-1');

  // Conversely: starting step-less then gaining a step upgrades to the known step, AND an autoFill
  // that actually fills a follow-up question flushes the pending text edit FIRST.
  h.logged.length = 0;
  kitResult = () => ({
    frameId: 0,
    result: {
      fields: 5, filled: [{ key: 'follow', label: 'Follow-up', controlKind: 'select', shown: 'Yes' }],
      kept: [], failed: [], noData: [], leftRequired: [], unknown: [], actions: [], blockers: [],
    },
  });
  h.send({ event: 'field_changes', page: '/application/businessauto',
    changes: [{ key: 'box2', q: null, label: 'Notes 2', kind: 'text', before: '', after: 'a', agent: true }] });
  h.send({ event: 'field_changes', page: '/application/businessauto', step: 'Underwriting',
    changes: [{ key: 'box2', q: null, label: 'Notes 2', kind: 'text', before: 'a', after: 'ab', agent: true }] });
  await h.advance(600);
  const seqTypes = h.logged.map((e) => e.type);
  assert.equal(seqTypes[0], 'field_change', 'autoFill that filled a follow-up flushes pending text first');
  assert.equal(seqTypes[1], 'fill_run');
  assert.equal(h.logged[0].step, 'Underwriting', 'upgraded from step-less tick to known step');
});

test('real usage-log.js beforeLog and real sidepanel/panel/usage.js registration flush field_change before page_layout so layoutTransitions still sees it', async () => {
  // Removing the module-level registration in sidepanel/panel/usage.js must fail this test.
  const usageSrc = fs.readFileSync(new URL('../sidepanel/panel/usage.js', import.meta.url), 'utf8');
  assert.match(usageSrc, /^registerTextChangeFlush\(\);$/m, 'sidepanel/panel/usage.js registers its beforeLog hook on load');

  await realUsageLog.clearLog();
  const realSess = realUsageLog.startSession('int-real-1');
  let controls = [{ q: '2A1', kind: 'text', label: 'Commodity notes', pageHasValue: false }];
  const h = textCoalesceHarness({
    useRealUsageLog: true,
    session: realSess,
    carrier: { id: 'progressive', autoFillUrl: /progressive\.test/ },
    extraFns: ['layoutJob', 'jobCurrent', 'sameLayoutScope', 'superseded', 'captureLayout', 'recordLayout', 'scheduleLayout', 'layoutWhenQuiet'],
    overrides: {
      LAYOUT_DELAY_MS: 1200,
      premiumHere: () => false,
      noteStopScreen() {},
      layoutErrorKind: () => 'other',
      layoutFailed() {},
      waitForFill() {},
      runKit: async (_tabId, _carrier, fn) => {
        if (String(fn).includes('busy')) return [{ frameId: 0, result: false }];
        return [{ frameId: 0, result: { isTopFrame: true, page: 'Operations', controls, buttons: [], messages: [] } }];
      },
    },
  });
  const stored = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    stored.push(...body.events);
    return { ok: true, json: async () => ({ accepted: body.events.length, duplicates: 0, rejected: [] }) };
  };
  try {
    await realUsageLog.saveSettings({ serverUrl: 'http://usage.test' });
    h.state.tab.url = 'https://progressive.test/quote?pageName=Operations';
    await h.context.recordLayout('Operations', 'arrived');

    // Agent types in a text box; the page reveals a follow-up question and scheduleLayout fires at 1.2 s (< 4 s quiet interval)
    controls = [
      { q: '2A1', kind: 'text', label: 'Commodity notes', pageHasValue: true },
      { q: '2A2', kind: 'text', label: 'Placards carried', pageHasValue: false },
    ];
    h.send({ event: 'field_changes', page: 'Operations',
      changes: [{ key: '2A1', q: '2A1', label: 'Commodity notes', kind: 'text', before: '', after: 'Hazmat', agent: true }] });
    await h.advance(1200);
    await h.state.layoutChain;
    await realUsageLog.upload();

    assert.deepEqual(stored.map((e) => e.type), ['page_layout', 'field_change', 'page_layout'], 'real usage-log.js beforeLog flushed field_change before page_layout');
    assert.ok(stored[1].seq < stored[2].seq, 'field_change got an earlier seq than page_layout');
    const transitions = layoutTransitions(stored);
    assert.equal(transitions.length, 1, 'layoutTransitions sees the text-triggered transition');
    assert.deepEqual(transitions[0].appeared, ['Placards carried']);
    assert.equal(transitions[0].after[0].question, 'Commodity notes');
  } finally {
    h.unhook?.();
    globalThis.fetch = origFetch;
    await realUsageLog.clearLog();
    realUsageLog.restoreSession(null);
  }
});

test('real recorder date messages keep one event per change, while two plain text boxes coalesce to one event each and choices stay immediate', async () => {
  const recorderSrc = await injectedCode('src/content/recorder.js');
  const amwinsAdapterSrc = fs.readFileSync(new URL('../src/content/carriers/amwins.js', import.meta.url), 'utf8');
  // Run real recorder.js + real amwins adapter to capture real field_changes messages for date, text, and select controls
  const sentByRecorder = [];
  const makeEl = (tag, { id, type = 'text', value = '', cls = [], attrs = {} }) => ({
    tagName: tag.toUpperCase(),
    id,
    name: id,
    type,
    value,
    disabled: false,
    labels: [],
    selectedOptions: tag === 'select' ? [{ value, text: value }] : [],
    classList: { contains: (c) => cls.includes(c) },
    getAttribute: (k) => attrs[k] ?? null,
    getClientRects: () => [{ width: 100, height: 20 }],
    closest: () => null,
    matches: () => false,
  });
  const dateEl = makeEl('input', { id: 'ownerDob', type: 'text', value: '', cls: ['datepicker-input'], attrs: { 'data-type': 'date' } });
  const nativeDateEl = makeEl('input', { id: 'effDate', type: 'date', value: '' });
  const text1 = makeEl('input', { id: 'box1', type: 'text', value: '' });
  const text2 = makeEl('textarea', { id: 'box2', type: 'textarea', value: '' });
  const selectEl = makeEl('select', { id: 'state', type: 'select-one', value: '' });
  const controls = [dateEl, nativeDateEl, text1, text2, selectEl];
  const recCtx = {
    window: null,
    location: { pathname: '/application/businessauto', search: '', hash: '' },
    document: {
      title: 'AmWINS',
      body: {},
      querySelectorAll: (sel) => (sel === '*' || sel.includes('input') ? controls : []),
      createTreeWalker: () => ({ previousNode: () => false }),
    },
    NodeFilter: { SHOW_TEXT: 4 },
    addEventListener() {},
    removeEventListener() {},
    setInterval: () => 1,
    clearInterval() {},
    setTimeout: (fn) => { fn(); return 1; },
    chrome: {
      runtime: {
        id: 'ext',
        sendMessage: (m) => { sentByRecorder.push(m); return Promise.resolve({ ok: true }); },
        onMessage: { addListener() {}, removeListener() {} },
      },
    },
    __raterFieldKey: (el) => el.id,
  };
  recCtx.window = recCtx;
  recCtx.window.top = recCtx;
  vm.createContext(recCtx);
  vm.runInContext(amwinsAdapterSrc, recCtx);
  vm.runInContext(recorderSrc, recCtx);
  sentByRecorder.length = 0;

  const h = textCoalesceHarness();
  const pollAndFeed = () => {
    recCtx.__raterRecorder.poll();
    for (const msg of sentByRecorder.splice(0)) {
      if (msg.event === 'field_changes') h.context.onRecorderMessage(msg, { tab: { id: 1 }, frameId: 0 });
    }
  };

  // Two edits to the AmWINS date picker + one to native <input type="date">: all log immediately, never coalesced
  dateEl.value = '01/02/1990';
  pollAndFeed();
  dateEl.value = '01/03/1990';
  pollAndFeed();
  nativeDateEl.value = '2026-05-01';
  pollAndFeed();
  assert.equal(h.logged.length, 3, 'date controls log one event per change immediately');
  assert.deepEqual(h.logged.map((e) => [e.key, e.kind, e.change, 'from' in e, 'to' in e]), [
    ['ownerDob', 'text', 'entered', false, false],
    ['ownerDob', 'text', 'edited', false, false],
    ['effDate', 'text', 'entered', false, false],
  ]);

  // Two plain text boxes edited in turn over multiple ticks: 1 event each
  h.logged.length = 0;
  text1.value = 'First';
  pollAndFeed();
  text1.value = 'First line';
  pollAndFeed();
  assert.equal(h.logged.length, 0, 'text1 still coalescing');
  text2.value = 'Second';
  pollAndFeed();
  assert.equal(h.logged.length, 1, 'moving to text2 flushes text1');
  assert.equal(h.logged[0].key, 'box1');
  text2.value = 'Second line';
  pollAndFeed();
  assert.equal(h.logged.length, 1, 'text2 still coalescing');

  // Choice control flushes text2 and logs one event per change
  selectEl.value = 'TX';
  selectEl.selectedOptions = [{ value: 'TX', text: 'TX' }];
  pollAndFeed();
  selectEl.value = 'OH';
  selectEl.selectedOptions = [{ value: 'OH', text: 'OH' }];
  pollAndFeed();
  assert.deepEqual(h.logged.map((e) => [e.key, e.kind, e.kind === 'text' ? e.change : e.from, e.to ?? null]), [
    ['box1', 'text', 'entered', null],
    ['box2', 'text', 'entered', null],
    ['state', 'select', null, 'TX'],
    ['state', 'select', 'TX', 'OH'],
  ]);
});

test('real flush paths (page_view, noteStep, fillPage, pickUnit, refreshTab, tabs.onRemoved, agent_click, recording stop), no-op drop and practice suppression', async () => {
  const h = textCoalesceHarness({
    extraFns: ['reportKey', 'stepScope', 'fillPage', 'pickUnit', 'refreshTab', 'cancelLoadingPoll', 'injectRecorder', 'tabInView', 'quoteUnderWay', 'showHeldNote'],
    overrides: {
      inExtension: true,
      popped: false,
      releaseUnitForms() {},
      restoreAgentKeys: async () => {},
      restoreDoneActions: async () => {},
      restoreReports: async () => {},
      restoreJournal: async () => {},
      noteFollowed() {},
      noteQuoteTab() {},
      seedQuoteState() {},
      carrierForUrl: () => h.state.tab.carrier,
      productOf: () => null,
      issueSaid: (x) => x,
      chrome: {
        tabs: {
          sendMessage: async () => {},
          get: async (id) => ({ id, url: h.state.tab?.url ?? '' }),
          query: async () => [{ id: 2, url: 'https://amwins.test/application/businessauto', windowId: 1 }],
        },
      },
      runKit: async () => [{ frameId: 0, result: { fields: 0, filled: [], kept: [], failed: [], noData: [], leftRequired: [], unknown: [], actions: [], blockers: [] } }],
      renderReport() {},
      keepJournal() {},
    },
  });

  // 1. page_view flushes under old page before logging page_view
  h.send({ event: 'field_changes', page: 'PageA', step: 'Insured Info',
    changes: [{ key: 'boxA', label: 'Box A', kind: 'text', before: '', after: 'hello', agent: true }] });
  h.send({ event: 'page_view', page: 'PageB', from: 'PageA', fields: 5 });
  assert.deepEqual(h.logged.map((e) => [e.type, e.page, e.step ?? null]), [
    ['field_change', 'PageA', 'Insured Info'],
    ['page_view', 'PageB', null],
  ]);
  h.logged.length = 0;

  // 2. noteStep flushes under old step
  h.state.tabSteps.set(1, 'Insured Info');
  h.send({ event: 'field_changes', page: '/application/businessauto', step: 'Insured Info',
    changes: [{ key: 'boxB', label: 'Box B', kind: 'text', before: '', after: 'step one', agent: true }] });
  h.context.noteStep({ ra: 'usage', event: 'step_shown', page: '/application/businessauto', step: 'Drivers' }, { tab: { id: 1 } });
  assert.deepEqual(h.logged.map((e) => [e.key, e.step]), [['boxB', 'Insured Info']]);
  h.logged.length = 0;

  // 3. agent_click flushes before logging agent_click
  h.send({ event: 'field_changes', page: '/application/businessauto', step: 'Drivers',
    changes: [{ key: 'boxClick', label: 'Box Click', kind: 'text', before: '', after: 'typed', agent: true }] });
  h.send({ event: 'agent_click', page: '/application/businessauto', step: 'Drivers', text: 'Continue' });
  assert.deepEqual(h.logged.map((e) => e.type), ['field_change', 'agent_click']);
  h.logged.length = 0;

  // 4. pickUnit flushes under the old unit's view before switching state.active
  h.state.active.vehicles = 0;
  h.send({ event: 'field_changes', page: 'AddVehicle', step: 'Vehicles',
    changes: [{ key: 'vehNote', label: 'Vehicle note', kind: 'text', before: '', after: 'unit 0', agent: true }] });
  await h.context.pickUnit('vehicles', 1);
  assert.equal(h.logged.length, 1);
  assert.equal(h.logged[0].view, 't1:v0', 'kept original unit view before pickUnit changed state.active');
  assert.equal(h.state.active.vehicles, 1);
  h.logged.length = 0;

  // 5. fillPage start flushes pending text before filling
  h.send({ event: 'field_changes', page: '/application/businessauto', step: 'Drivers',
    changes: [{ key: 'boxFill', label: 'Box Fill', kind: 'text', before: '', after: 'before fill', agent: true }] });
  await h.context.fillPage();
  assert.equal(h.logged[0]?.type, 'field_change');
  assert.equal(h.logged[0]?.key, 'boxFill');
  h.logged.length = 0;

  // 6. tabs.onRemoved(otherTab) leaves tab 1 pending; refreshTab switching to tab 2 flushes tab 1
  h.send({ event: 'field_changes', page: '/application/businessauto', step: 'Drivers',
    changes: [{ key: 'boxTab', label: 'Box Tab', kind: 'text', before: '', after: 'on tab 1', agent: true }] });
  h.context.flushPendingTextChanges(99);
  assert.equal(h.logged.length, 0, 'removing another tab does not flush tab 1');
  h.state.autoPages.clear();
  h.state.filled.clear();
  await h.context.refreshTab();
  assert.equal(h.logged.length, 1, 'refreshTab to tab 2 flushes tab 1');
  assert.equal(h.logged[0].key, 'boxTab');
  assert.equal(h.logged[0].view, 't1:top');
  h.logged.length = 0;

  // 7. stopRecording flushes pending edit into recording timeline before untap
  h.state.tab = { id: 1, url: 'https://amwins.test/application/businessauto', carrier: h.state.tab.carrier };
  const recorded = [];
  const rec = { tabId: 1, stopping: false, timer: 0, store: { manifest: { session: 'sess-1' }, add: (ev) => recorded.push(...ev) } };
  h.state.recording = rec;
  rec.untap = h.context.copyUsage(rec);
  h.send({ event: 'field_changes', page: '/application/businessauto', step: 'Insured Info',
    changes: [{ key: 'recBox', label: 'Rec Notes', kind: 'text', before: '', after: 'part 1', agent: true }] });
  h.send({ event: 'field_changes', page: '/application/businessauto', step: 'Insured Info',
    changes: [{ key: 'recBox', label: 'Rec Notes', kind: 'text', before: 'part 1', after: 'part 1 + 2', agent: true }] });
  const stopping = h.context.stopRecording();
  for (let i = 0; i < 20 && !h.timers.size; i++) await new Promise((r) => setImmediate(r));
  await h.advance(600);
  await stopping;
  assert.equal(recorded.length, 1, 'recording received the coalesced event before untap');
  assert.equal(recorded[0].event.key, 'recBox');

  // 8. No-op backspace back to starting value drops the event
  h.logged.length = 0;
  h.send({ event: 'field_changes', page: '/application/businessauto', step: 'Insured Info',
    changes: [{ key: 'undo', label: 'Undo', kind: 'text', before: 'same', after: 'sameX', agent: true }] });
  h.send({ event: 'field_changes', page: '/application/businessauto', step: 'Insured Info',
    changes: [{ key: 'undo', label: 'Undo', kind: 'text', before: 'sameX', after: 'same', agent: true }] });
  await h.advance(4000);
  assert.equal(h.logged.length, 0, 'no-op settled edit is dropped');

  // 9. Practice carrier logs nothing while still protecting agentKeys
  const p = textCoalesceHarness({ carrier: { id: 'test', practice: true } });
  p.send({ event: 'field_changes', page: '/quote',
    changes: [{ key: 'txt', label: 'Notes', kind: 'text', before: '', after: 'abc', agent: true }] });
  await p.advance(4000);
  assert.equal(p.logged.length, 0, 'practice carrier logs nothing');
  assert.equal(p.state.agentKeys.get('/quote')?.has('txt'), true, 'practice carrier still protects agent key');
});

// Issues #584, #585: quote_premium is logged when a fill sees a current premium on a premium page,
// even when the fill navigates or opens a new tab before captureLayout can read the page, while
// sharing premiumsSeen dedupe with captureLayout and respecting stale, stop-step and practice guards.
test('fill-time quote_premium logs once across navigation/tab switch, deduplicates with captureLayout, and respects guards (#584, #585)', async () => {
  const logged = [];
  const premiumsSeen = new Map();
  let pageText = '';
  let domPage = 'CoveragesRates';
  let domStep = '';
  const session = { id: 'sess-p1', intakeId: 'int-p1', keySalt: 'salt' };
  const state = {
    intake: { record: { garaging: { state: 'FL' }, operations: { businessClass: 'Freight Hauler' }, vehicles: [], trailers: [], drivers: [], coverage: {} } },
    intakeRevision: 0,
    tab: { id: 7, url: 'CoveragesRates', carrier: progressive },
    active: { vehicles: 0, drivers: 0, trailers: 0 },
    viewTabs: new Map([[7, 1]]),
    tabSteps: new Map(),
    tabSessions: new Map(),
    lastLayouts: new Map(),
    lastRuns: new Map(),
    layoutChain: Promise.resolve(),
    layoutGeneration: 0,
    filling: false,
  };
  const context = {
    state,
    $: () => ({ checked: true }),
    crypto: { randomUUID: () => 'run-p1' },
    usage: { currentSession: () => session, log: (...e) => logged.push(...e) },
    chrome: { scripting: { executeScript: async () => [{ result: pageText }] } },
    store: { set: () => Promise.resolve() },
    pageOf: (u) => u,
    planFor: () => [],
    redactionTerms: () => [],
    redactor: () => (t) => t,
    rulesVersion: null,
    carrierRulesOf: () => undefined,
    fillDefaultsHash: () => undefined,
    switchOn: () => true,
    viewOf: () => 't1',
    editScope: (p) => p,
    tabStep: () => null,
    noteStopScreen() {},
    layoutFailed() {},
    layoutErrorKind: () => 'other',
    waitForFill() {},
    sha256Hex,
    fillEvents,
    knownStep,
    notePremium,
    premiumHere,
    premiumsSeen,
    runKit: async () => [{ frameId: 0, result: { isTopFrame: true, page: domPage, step: domStep, title: domStep, controls: [{ q: '1', kind: 'select', label: 'Liability', options: ['$1M'] }], buttons: [], messages: [] } }],
  };
  // Load noteFillPremium first so logFill binds to the real implementation (not the no-op stub).
  vm.runInNewContext([
    'stepOfResults', 'noteFillPremium', 'fillContext', 'logFill',
    'layoutJob', 'jobCurrent', 'sameLayoutScope', 'superseded', 'captureLayout', 'recordLayout',
  ].map(extractFunction).join('\n'), context);

  const premiums = () => logged.filter((e) => e.type === PREMIUM_EVENT);

  // 1. Progressive: fill recalculates and clicks billPlan -> tab moves to ChangePaymentPlan before captureLayout.
  const progCtx = context.fillContext({ tabId: 7, carrier: progressive, page: 'CoveragesRates', tabUrl: 'CoveragesRates' });
  const progReport = { fields: 1, filled: [], kept: [], failed: [], noData: [], leftRequired: [], unknown: [], blockers: [],
    actions: [{ id: 'recalculate', text: 'Recalculate' }, { id: 'billPlan', text: 'View bill plan options' }],
    navigatedTo: 'ChangePaymentPlan', premium: readPremium('Total premium amount $12,815.00 per year') };
  state.tab.url = 'ChangePaymentPlan';
  domPage = 'ChangePaymentPlan';
  context.logFill(progCtx, [progReport], [{ frameId: 0, result: progReport }], Date.now());
  await context.recordLayout('CoveragesRates');
  assert.equal(premiums().length, 1, 'logs quote_premium even though the tab already navigated to ChangePaymentPlan');
  assert.deepEqual({ ...premiums()[0] }, {
    type: PREMIUM_EVENT, carrier: 'progressive', page: 'CoveragesRates', view: 't1',
    total: 12815, termMonths: 12, dueToday: null, payments: null, payment: null,
  });

  // 2. Later layout capture back on CoveragesRates sees the exact same premium: not logged twice.
  state.tab.url = 'CoveragesRates';
  domPage = 'CoveragesRates';
  pageText = 'Total premium amount $12,815.00 per year';
  await context.recordLayout('CoveragesRates');
  await new Promise((r) => setImmediate(r));
  assert.equal(premiums().length, 1, 'same premium seen by later layout capture is deduplicated via premiumsSeen');

  // 3. Stale page (no report.premium, stale text in captureLayout): logs nothing new.
  const staleReport = { fields: 1, filled: [], kept: [], failed: [], noData: [], leftRequired: [], unknown: [], blockers: [], actions: [] };
  pageText = 'Total premium amount **** per year\nPlease recalculate';
  context.logFill(progCtx, [staleReport], [{ frameId: 0, result: staleReport }], Date.now());
  await context.recordLayout('CoveragesRates');
  await new Promise((r) => setImmediate(r));
  assert.equal(premiums().length, 1, 'stale page logs no quote_premium');

  // 4. Changed premium before Print (EFT discount) logs a second quote_premium.
  const eftReport = { ...progReport, actions: [{ id: 'print', text: 'Print, Email, Fax' }], navigatedTo: 'PrintEmailFax',
    premium: readPremium('Total premium amount $12,500.00 per year including EFT') };
  state.tab.url = 'PrintEmailFax';
  context.logFill(progCtx, [eftReport], [{ frameId: 0, result: eftReport }], Date.now());
  assert.deepEqual(premiums().map((e) => e.total), [12815, 12500]);

  // 5. Practice carrier and recon/non-premium carrier (no premiumPages) log nothing.
  const practiceCarrier = { ...progressive, practice: true };
  const reconCarrier = { id: 'recon', name: 'Recon', rules: [] };
  const pracCtx = context.fillContext({ tabId: 7, carrier: practiceCarrier, page: 'CoveragesRates', tabUrl: 'CoveragesRates' });
  const reconCtx = context.fillContext({ tabId: 7, carrier: reconCarrier, page: 'CoveragesRates', tabUrl: 'CoveragesRates' });
  const amwinsCtx = context.fillContext({ tabId: 7, carrier: amwins, page: '/application/businessauto', tabUrl: '/application/businessauto' });
  for (const c of [pracCtx, reconCtx, amwinsCtx]) {
    const r = { ...progReport, premium: { total: 9999, termMonths: 12, dueToday: null, payments: null, payment: null } };
    context.logFill(c, [r], [{ frameId: 0, result: r }], Date.now());
  }
  assert.equal(premiums().length, 2, 'practice, recon and carriers without premiumPages log no quote_premium');

  // 6. GEICO on Quote & Coverages: Print Quote Proposal opens /PrintQuote in a new tab (state.tab changes),
  //    so captureLayout never runs, yet logFill logs quote_premium with step; later layout capture deduplicates;
  //    a stop step logs nothing.
  state.tab = { id: 8, url: '/quote', carrier: geico };
  const geicoCtx = context.fillContext({ tabId: 8, carrier: geico, page: '/quote', tabUrl: '/quote' });
  const geicoText = '12 Month Total Premium: $101,287.00\nDue Today $16,908.71\n10 Additional Payments of $8,437.83';
  const geicoReport = { fields: 2, filled: [], kept: [], failed: [], noData: [], leftRequired: [], unknown: [], blockers: [],
    stepKey: 'Quote & Coverages', actions: [{ id: 'recalculate', text: 'Recalculate' }, { id: 'printProposal', text: 'Print Quote Proposal' }],
    premium: readPremium(geicoText) };
  // New tab /PrintQuote took focus before fill returned.
  state.tab = { id: 9, url: '/PrintQuote', carrier: geico };
  context.logFill(geicoCtx, [geicoReport], [{ frameId: 0, result: geicoReport }], Date.now());
  assert.equal(premiums().length, 3, 'GEICO quote_premium logged even after Print Quote Proposal opened a new tab');
  assert.deepEqual({ ...premiums()[2] }, {
    type: PREMIUM_EVENT, carrier: 'geico', page: '/quote', view: 't1', step: 'Quote & Coverages',
    total: 101287, termMonths: 12, dueToday: 16908.71, payments: 10, payment: 8437.83,
  });
  // Returning to Quote & Coverages: layout capture with the same premium does not log a duplicate.
  state.tab = { id: 8, url: '/quote', carrier: geico };
  domPage = '/quote';
  domStep = 'Quote & Coverages';
  pageText = geicoText;
  await context.recordLayout('/quote');
  await new Promise((r) => setImmediate(r));
  assert.equal(premiums().length, 3, 'GEICO layout capture deduplicates against fill-logged premium');
  // GEICO stop step logs nothing even if a report somehow carried a premium (both when stepKey is
  // the stop step and when stepKey stayed 'Quote & Coverages' while stopStep is 'Final Quote Details').
  const stopReport = { ...geicoReport, stepKey: 'Final Quote Details', premium: { total: 55555, termMonths: 12, dueToday: null, payments: null, payment: null } };
  context.logFill(geicoCtx, [stopReport], [{ frameId: 0, result: stopReport }], Date.now());
  const midStopReport = { ...geicoReport, stepKey: 'Quote & Coverages', stopStep: 'Final Quote Details', premium: { total: 66666, termMonths: 12, dueToday: null, payments: null, payment: null } };
  context.logFill(geicoCtx, [midStopReport], [{ frameId: 0, result: midStopReport }], Date.now());
  assert.equal(premiums().length, 3, 'stop step (including mid-fill stopStep with prior stepKey) never logs quote_premium');

  // 6b. A quote not shown to be this intake's (opened from GEICO's list: another client's) logs no
  //     premium as this intake's, from a fill or from a layout capture; shown to be, it does.
  const otherCtx = context.fillContext({ tabId: 12, carrier: geico, page: '/quote', tabUrl: '/quote' });
  const otherReport = { ...geicoReport, premium: readPremium('12 Month Total Premium: $5,000.00\nDue Today $500.00\n10 Additional Payments of $450.00') };
  context.quoteOwnerIssue = (tabId) => (tabId === 12 ? { owner: null, intakeId: 'int-p1' } : null);
  context.logFill(otherCtx, [otherReport], [{ frameId: 0, result: otherReport }], Date.now());
  assert.equal(premiums().length, 3, 'a quote not shown to be this intake\'s logs no quote_premium from a fill');
  state.tab = { id: 12, url: '/quote', carrier: geico };
  state.viewTabs.set(12, 2);
  pageText = '12 Month Total Premium: $5,000.00\nDue Today $500.00\n10 Additional Payments of $450.00';
  await context.recordLayout('/quote');
  await new Promise((r) => setImmediate(r));
  assert.equal(premiums().length, 3, 'nor from a layout capture');
  context.quoteOwnerIssue = () => null;
  context.logFill(otherCtx, [otherReport], [{ frameId: 0, result: otherReport }], Date.now());
  assert.equal(premiums().length, 4, 'once the tab is shown to be this intake\'s, its premium is logged');
  state.tab = { id: 8, url: '/quote', carrier: geico };

  // 7. fillOptions passes carrier.premiumPages to the kit.
  const optsState = { ...state, tab: { id: 8, url: 'https://carrier.test/quote' }, doneSteps: new Set(), doneActions: new Set(), visitedPages: new Set(), filled: new Map(), agentKeys: new Map(), unitForms: {} };
  assert.deepEqual([...fillOptionsOf(optsState, progressive).premiumPages], ['CoveragesRates']);
  assert.deepEqual([...fillOptionsOf(optsState, geico).premiumPages], ['Quote & Coverages']);
  assert.deepEqual([...fillOptionsOf(optsState, amwins).premiumPages], []);

  // 8. No-op autoFill (0 filled, 0 actions, 0 warnings, no advanceDue/held/unlisted) still logs
  //    a brand-new quote_premium via its else noteFillPremium branch without emitting a fill_run.
  const af = fillHarness({ carrier: progressive });
  const afSeen = new Map();
  af.state.tab.url = 'https://progressive.test/quote?pageName=CoveragesRates';
  af.context.pageOf = () => 'CoveragesRates';
  af.context.notePremium = notePremium;
  af.context.premiumHere = premiumHere;
  af.context.premiumsSeen = afSeen;
  vm.runInContext(extractFunction('noteFillPremium'), af.context);
  const noopReport = {
    fields: 1, filled: [], kept: [], failed: [], noData: [], leftRequired: [], unknown: [],
    actions: [], blockers: [], invalidatedActions: [], protectedKeys: [], labels: [], choices: [], halted: false,
    premium: readPremium('Total premium amount $14,200.00 per year'),
  };
  af.context.runKit = async () => [{ frameId: 0, result: noopReport }];
  await af.context.autoFill('CoveragesRates');
  assert.equal(af.seen.logged.filter((e) => e.type === 'fill_run').length, 0, 'no-op autoFill logs no fill_run');
  assert.deepEqual(af.seen.logged.filter((e) => e.type === PREMIUM_EVENT).map((e) => [e.carrier, e.page, e.total, e.termMonths]),
    [['progressive', 'CoveragesRates', 14200, 12]], 'no-op autoFill still logs quote_premium via else noteFillPremium');
  // A second no-op autoFill with the same premium deduplicates via premiumsSeen.
  await af.context.autoFill('CoveragesRates');
  assert.equal(af.seen.logged.filter((e) => e.type === PREMIUM_EVENT).length, 1);
});

test('direct rater-page edit suppresses autoAdvance in autoFill and automatic fillPage on that step/page only', async () => {
  const seenAdvance = [];
  const af = fillHarness({ carrier: geicoPa });
  af.state.tab = { id: 7, url: 'https://sales.geico.com/quote', carrier: geicoPa };
  af.state.tabSteps = new Map([[7, 'Policyholder Information']]);
  af.state.agentPageEdits = new Set();
  af.state.reportFor = { filled: 0 };
  af.context.pageOf = () => '/quote';
  af.context.appendRows = () => {};
  af.context.announce = () => {};
  af.context.fillOptions = (carrier, extra, autoAdvance) => {
    seenAdvance.push(autoAdvance);
    return { ...extra, advance: autoAdvance ? advanceFor(carrier, false) : null };
  };
  af.context.runKit = async (tabId, carrier, fn, args) => {
    af.seen.options = args[1];
    return [{ frameId: 0, result: { fields: 2, filled: [{ key: 'k2', shown: 'Yes' }], kept: [], failed: [], noData: [], leftRequired: [], unknown: [], actions: [], blockers: [], invalidatedActions: [], protectedKeys: [], labels: [], choices: [], halted: false, stepKey: af.state.tabSteps.get(7) } }];
  };
  // Before any rater-page edit: autoFill and automatic fillPage allow autoAdvance.
  await af.context.autoFill('/quote');
  assert.equal(af.state.autoPaused, false, 'autoFill completes without pausing');
  assert.equal(seenAdvance.length, 1);
  assert.equal(seenAdvance.at(-1), true, 'autoFill allows autoAdvance before any page edit');
  assert.ok(af.seen.options.advance, 'kit receives advance before any page edit');

  // Record a direct rater-page edit on Policyholder Information via onRecorderMessage (field_changes with agent: true).
  let stepsRendered = 0;
  const recCtx = {
    state: af.state, URL, $: af.context.$, usage: af.context.usage, redactor: () => (s) => s, redactionTerms: () => [],
    fieldChangeEvent: (c) => ({ type: 'field_change', key: c.key }), knownStep, viewOf: () => 't1',
    scheduleLayout() {}, scheduleAutoFill() {}, quoteStatePick: () => undefined, persistAgentKeys() {},
    settleRejectedAi: async () => false, answeredOnPage() {}, renderSteps: () => { stepsRendered++; },
  };
  vm.runInNewContext(`${PAGE_HELPERS}\n${extractFunction('onRecorderMessage')}`, recCtx);
  recCtx.onRecorderMessage({
    ra: 'usage', event: 'field_changes', page: '/quote', step: 'Policyholder Information',
    changes: [{ key: 'ref:Opt', before: 'No', after: 'Yes', agent: true }],
  }, { tab: { id: 7 }, frameId: 0 });
  assert.ok(af.state.agentPageEdits.has('/quote|s:Policyholder Information'), 'field_changes records step-scoped agentPageEdits');
  assert.equal(stepsRendered, 1, 'dock redraws when a new page edit scope is recorded');

  // Follow-up autoFill on Policyholder Information still runs and fills, but suppresses autoAdvance.
  await af.context.autoFill('/quote');
  assert.equal(af.state.autoPaused, false);
  assert.equal(seenAdvance.length, 2, 'follow-up autoFill actually ran after page edit');
  assert.equal(seenAdvance.at(-1), false, 'autoFill suppresses autoAdvance after rater-page edit');
  assert.equal(af.seen.options.advance, null, 'kit receives advance: null in autoFill after rater-page edit');

  // Automatic fillPage ({ auto: 'page' } and { auto: 'retry' }) also suppresses autoAdvance.
  await af.context.fillPage({ auto: 'page' });
  assert.equal(seenAdvance.length, 3);
  assert.equal(seenAdvance.at(-1), false, 'automatic fillPage (page) suppresses autoAdvance after rater-page edit');
  assert.equal(af.seen.options.advance, null);
  await af.context.fillPage({ auto: 'retry' });
  assert.equal(seenAdvance.length, 4);
  assert.equal(seenAdvance.at(-1), false, 'automatic fillPage (retry) suppresses autoAdvance after rater-page edit');
  assert.equal(af.seen.options.advance, null);

  // Manual Fill this page (!auto) still honors autoAdvance.
  await af.context.fillPage({ auto: false });
  assert.equal(seenAdvance.length, 5);
  assert.equal(seenAdvance.at(-1), true, 'manual fillPage keeps autoAdvance');
  assert.ok(af.seen.options.advance);

  // Moving to the next step (Current Insurance) does NOT carry the suppression over.
  af.state.tabSteps.set(7, 'Current Insurance');
  await af.context.autoFill('/quote');
  assert.equal(seenAdvance.length, 6);
  assert.equal(seenAdvance.at(-1), true, 'autoFill restores autoAdvance on the next step');
  assert.ok(af.seen.options.advance);
  await af.context.fillPage({ auto: 'page' });
  assert.equal(seenAdvance.length, 7);
  assert.equal(seenAdvance.at(-1), true, 'automatic fillPage restores autoAdvance on the next step');
  assert.ok(af.seen.options.advance);
});

test('agentPageEdits is preserved across tab switches and cleared on New Quote and Clear', async () => {
  const h = harness();
  h.state.agentPageEdits = new Set(['AddVehicle|v0']);
  h.state.tab = { id: 1, url: 'https://progressive.test/quote?pageName=AddVehicle', carrier: progressive };
  h.state.intake = { record: {} };
  let activeTab = { id: 2, url: 'https://progressive.test/quote?pageName=BusinessOwnerInfo', windowId: 1 };
  h.context.inExtension = true;
  h.context.popped = false;
  h.context.chrome = {
    tabs: { query: async () => [activeTab], get: async () => null },
    windows: { getLastFocused: async () => ({ id: 1 }) },
  };
  h.context.carrierForUrl = () => progressive;
  h.context.restoreAgentKeys = async () => {};
  h.context.restoreDoneActions = async () => {};
  h.context.restoreReports = async () => {};
  h.context.retireAiOrigins = async () => {};
  h.context.renderPickers = () => {};
  h.context.renderSite = () => {};
  h.context.ensureRecorder = () => {};
  h.context.seedQuoteState = () => {};
  h.context.showHeldNote = () => {};
  h.context.pageOf = (u) => new URL(u).searchParams.get('pageName');
  // Switch from tab 1 -> tab 2.
  await h.context.refreshTab();
  assert.equal(h.state.tab.id, 2);
  assert.equal(h.state.agentPageEdits.size, 0, 'new tab starts with empty agentPageEdits');
  assert.ok(h.state.tabSessions.get(1).agentPageEdits.has('AddVehicle|v0'), 'tab 1 session preserves agentPageEdits');
  // Switch back to tab 1.
  activeTab = { id: 1, url: 'https://progressive.test/quote?pageName=AddVehicle', windowId: 1 };
  await h.context.refreshTab();
  assert.equal(h.state.tab.id, 1);
  assert.ok(h.state.agentPageEdits.has('AddVehicle|v0'), 'returning to tab 1 restores agentPageEdits');

  // Verify New Quote, loadFile, and Clear all reset agentPageEdits.
  assert.match(extractFunction('newQuote'), /state\.agentPageEdits = new Set\(\);/);
  assert.match(extractFunction('loadFile'), /state\.agentPageEdits = new Set\(\);/);
  assert.match(extractFunction('clearClient'), /state\.agentPageEdits = new Set\(\);/);
});

test('the fill injects the recorder whatever the tab is doing, and only the logging sites clear what gave up', () => {
  const panel = new URL('../sidepanel/panel/', import.meta.url);
  const dispatch = 'fill/dispatch.js';
  const owner = fs.existsSync(new URL(dispatch, panel)) ? dispatch : 'fill.js';
  const fill = fs.readFileSync(new URL(owner, panel), 'utf8');
  assert.match(fill, /try \{\n\s*await ensureRecorder\(\);\n\s*await tellRecorder\('pause', tabId\);/, 'the fill\'s own injection is unconditional');
  const tab = fs.readFileSync(new URL('../sidepanel/panel/tab.js', import.meta.url), 'utf8');
  assert.equal(tab.match(/ensureRecorder\(\)/g).length, 2, 'tab.js injects in injectRecorder (at once) and in its poll, nowhere else');
  assert.equal(tab.match(/injectRecorder\(/g).length, 3, 'both branches of refreshTab go through injectRecorder');
  const sites = [];
  for (const f of fs.readdirSync(new URL('../sidepanel/panel/', import.meta.url), { recursive: true }).filter((n) => /\.(js|jsx)$/.test(n))) {
    if (/frameTimeouts\.delete/.test(fs.readFileSync(new URL(`../sidepanel/panel/${f}`, import.meta.url), 'utf8'))) sites.push(f.replaceAll('\\', '/'));
  }
  assert.deepEqual(sites.sort(), ['coordinator.js', owner]);
});
