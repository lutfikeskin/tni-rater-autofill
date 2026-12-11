// Characterization of sidepanel/panel/guardian.js (32% line coverage at baseline): its exports'
// outputs for a spread of inputs, recorded from the code before the refactor.
import test from 'node:test';
import {
  MAX_COLLECTED_ANSWERS, SUPERSEDED_NOTES_CODES, collectEnteredAnswers, guardianFindingKey, guardianCardFromResult,
  guardianUnavailableCard, parseBusinessYearsFromLine, needsYearsExtractionFallback, triageNotes, triageDriverNames, runQuoteAudit,
} from '../../sidepanel/panel/guardian.js';
import { goldens } from './golden.mjs';

const golden = goldens('panel-guardian');
const TODAY = new Date('2026-06-15T12:00:00Z');

test('constants', () => {
  golden.check('constants', { MAX_COLLECTED_ANSWERS, SUPERSEDED_NOTES_CODES, frozen: Object.isFrozen(SUPERSEDED_NOTES_CODES) });
});

test('collectEnteredAnswers: filled, kept, the page snapshot, dedupe, enrichment, limits and bad input', () => {
  const frames = [
    { filled: [
      { key: 'k1', label: '  Years   in business ', section: 'Business', now: ' 5 ', path: 'applicant.years', controlKind: 'text' },
      { key: null, name: 'Garaging ZIP', shown: '30301', kind: 'text' },
      { key: 'k3', label: 'Skipped other step', value: 'x', otherStep: true },
      { key: 'k4', label: 'Gone', value: 'x', gone: true },
      { key: 'k5', label: '', value: 'no label' },
      { key: 'k6', label: 'No value', value: '   ' },
      null,
    ], kept: [
      { key: 'k7', label: 'Kept one', value: 'Yes', section: null },
      { key: 'k1', label: 'Years in business', value: '7', controlKind: 'select' },
    ] },
    'not a frame',
    { filled: 'not an array', kept: [{ label: 'garaging zip', value: '99999' }] },
  ];
  const snapshots = [
    { result: JSON.stringify([null, [
      { key: 'k8', label: 'Agent field', current: ' typed ', section: 'S', rulePath: 'a.b', kind: 'radio' },
      { key: 'k9', label: 'Untouched', current: 'page default' },
      { key: 'k7', label: 'Kept one', current: 'No', kind: 'checkbox' },
      { key: 'k10', label: 'Empty', current: '' },
      'junk',
    ]]) },
    { result: [null, [{ key: 'k11', label: 'Object result', current: 'v', path: 'p' }]] },
    { result: '{not json' },
    null,
  ];
  const agentChanged = (key) => key === 'k8' || key === 'k11' || key === 'k7';
  golden.check('collect-full', collectEnteredAnswers(frames, snapshots, { agentChanged }));
  golden.check('collect-default-agentChanged', collectEnteredAnswers(frames, snapshots));
  golden.check('collect-max-2', collectEnteredAnswers(frames, snapshots, { max: 2, agentChanged }));
  golden.check('collect-empty', collectEnteredAnswers());
  golden.check('collect-non-arrays', collectEnteredAnswers(/** @type {any} */ ('x'), /** @type {any} */ (5)));
  const agentFirst = collectEnteredAnswers(
    [{ filled: [{ key: 'z', label: 'Z label', value: 'filled', path: null, section: null }] }],
    [{ result: [null, [{ key: 'z', label: 'Z label', current: 'agent', section: 'Sec', rulePath: 'r.p', kind: 'text' }]] }],
    { agentChanged: () => true },
  );
  golden.check('collect-filled-then-agent', agentFirst);
  golden.check('collect-agent-then-filled', collectEnteredAnswers(
    [],
    [{ result: [null, [{ key: 'z', label: 'Z label', current: 'agent', section: 'Sec', rulePath: 'r.p', kind: 'text' }]] }],
    { agentChanged: () => true },
  ));
});

test('guardianFindingKey', () => {
  const cases = [
    { code: ' ai.gl ', category: 'coverage' },
    { code: 'f.x', category: 'field', key: ' key1 ' },
    { code: 'f.x', category: 'field', label: ' Some  Label ' },
    { code: 'f.x', category: 'field' },
    { category: 'contradiction' },
    null,
    undefined,
  ];
  golden.check('finding-keys', cases.map((f) => guardianFindingKey(/** @type {any} */ (f))));
});

test('guardianCardFromResult and guardianUnavailableCard', () => {
  const findings = [
    { code: 'c1', category: 'coverage', msg: ' Coverage   differs ', label: 'Liability' },
    { code: 'c2', category: 'contradiction', msg: 'Owner drives', label: 'owner' },
    { code: 'f1', category: 'field', key: 'k', msg: 'Field wrong', label: '' },
    { code: 'f2', category: 'field', label: 'Garaging', msg: 'garaging ZIP mismatch' },
    { code: 'o1', category: 'other', msg: 'Other thing' },
    { code: 'n1', category: 'coverage', msg: '   ' },
    'junk',
    null,
  ];
  const onDismiss = () => {};
  golden.check('card-null-cases', [
    guardianCardFromResult(null),
    guardianCardFromResult(undefined),
    guardianCardFromResult(/** @type {any} */ ({ clean: true, findings })),
    guardianCardFromResult(/** @type {any} */ ({ findings: 'x' })),
    guardianCardFromResult(/** @type {any} */ ({ findings: [] })),
  ]);
  golden.check('card-full', guardianCardFromResult(/** @type {any} */ ({ findings }), { onDismiss }));
  golden.check('card-no-dismiss', guardianCardFromResult(/** @type {any} */ ({ findings: findings.slice(0, 1) })));
  golden.check('card-dismissed', guardianCardFromResult(/** @type {any} */ ({ findings }), { dismissedCodes: new Set(['c1', 'f1:k', 'f2:garaging']) }));
  golden.check('card-all-dismissed', guardianCardFromResult(/** @type {any} */ ({ findings: findings.slice(0, 1) }), { dismissedCodes: new Set(['c1']) }));
  golden.check('unavailable', [guardianUnavailableCard(), guardianUnavailableCard({ onDismiss })]);
});

test('parseBusinessYearsFromLine and needsYearsExtractionFallback', () => {
  const lines = [
    'Established in 2015', 'est. 1999 family business', 'Operating since 2030', 'founded 1850', 'since 2020',
    '12 years in business', '5+ yrs operating', 'In business for 8 years', 'operating 3 yrs', 'established 15 years',
    'about a decade', '', null, undefined, '120 years in business', 'Started 2024 and 3 years in business',
  ];
  golden.check('parse-lines', lines.map((l) => parseBusinessYearsFromLine(l, 2026)));
  golden.check('fallback', [
    needsYearsExtractionFallback(/** @type {any} */ ('x'), 2026),
    needsYearsExtractionFallback([], 2026),
    needsYearsExtractionFallback([{ yearsStated: true, line: 'about a decade' }], 2026),
    needsYearsExtractionFallback([{ yearsStated: true, line: '12 years in business' }], 2026),
    needsYearsExtractionFallback([{ yearsStated: true, businessYears: 4, line: 'x' }], 2026),
    needsYearsExtractionFallback([{ yearsStated: false, line: 'about a decade' }], 2026),
    needsYearsExtractionFallback([null, { yearsStated: true, businessSince: 2001 }], 2026),
  ]);
});

/** Records calls of a fake review function. */
function fake(name, result, calls) {
  return async (...args) => {
    calls.push([name, args.length, args[2] ? Object.keys(args[2]).sort() : null]);
    if (result instanceof Error) throw result;
    return typeof result === 'function' ? result() : result;
  };
}

test('triageNotes: every path', async () => {
  const record = { applicant: { yearsInBusiness: 12 } };
  const usageError = Object.assign(new Error('decisions down'), { usage: { tokensIn: 7, tokensOut: 2, modelCalls: 1, cachedTokens: null } });
  const dec = { results: [{ yearsStated: true, line: '12 years in business' }], warnings: [{ code: 'ai.years-in-business', line: '12 years in business' }, { code: 'ai.gl' }], flagged: 2, tokensIn: 10, tokensOut: 5 };
  const decVague = { results: [{ yearsStated: true, line: 'about a decade' }], warnings: [{ code: 'ai.prior-lapse' }, { code: 'ai.gl' }], tokensIn: 3, tokensOut: 1, modelCalls: 1 };
  const gen = { warnings: [{ code: 'ai.gl' }], tokensIn: 100, tokensOut: 50, modelCalls: 1, cachedTokens: 4 };
  const scenarios = {
    'decisions-ok-years-match': [{ decisionsReady: true, ready: true, model: 'gen-model' }, dec, gen],
    'decisions-vague-falls-back': [{ decisionsReady: true, ready: true, model: 'gen-model' }, decVague, gen],
    'decisions-vague-fallback-fails': [{ decisionsReady: true, ready: true, model: 'gen-model' }, decVague, usageError],
    'decisions-vague-no-generative': [{ decisionsReady: true, ready: false }, decVague, gen],
    'decisions-error-falls-back': [{ decisionsReady: true, ready: true, model: 'gen-model' }, usageError, gen],
    'generative-only': [{ ready: true, model: 'gen-model' }, dec, gen],
    'nothing-ready': [{}, dec, gen],
    'no-cfg': [null, dec, gen],
  };
  for (const [name, [cfg, decResult, genResult]] of Object.entries(scenarios)) {
    const calls = [];
    const result = await triageNotes(record, cfg, { reviewNotesWithDecisions: fake('dec', decResult, calls), reviewNotes: fake('gen', genResult, calls), redact: (s) => s, today: TODAY });
    golden.check(`notes-${name}`, { result, calls });
  }
  const calls = [];
  const thrown = await triageNotes(record, { decisionsReady: true }, { reviewNotesWithDecisions: fake('dec', usageError, calls), reviewNotes: fake('gen', gen, calls), today: TODAY }).catch((e) => e);
  golden.check('notes-decisions-error-no-generative', { thrown, calls });
  const stringYears = await triageNotes({ applicant: { yearsExperience: ' 12 ' } }, { decisionsReady: true }, { reviewNotesWithDecisions: async () => dec, reviewNotes: async () => gen, today: TODAY });
  golden.check('notes-string-intake-years', stringYears);
  const sinceMatch = await triageNotes({ applicant: { yearsInBusiness: 6 } }, { decisionsReady: true }, { reviewNotesWithDecisions: async () => ({ results: [{ yearsStated: true, businessSince: 2020 }], warnings: [{ code: 'ai.years-in-business' }] }), reviewNotes: async () => gen, today: TODAY });
  golden.check('notes-since-match-unflagged', sinceMatch);
});

test('triageDriverNames: every path', async () => {
  const usageError = Object.assign(new Error('down'), { usage: { tokensIn: 1, modelCalls: 1 } });
  const scenarios = {
    'decisions-ok': [{ decisionsReady: true, ready: true, model: 'm' }, { names: ['a'] }, { names: ['b'] }],
    'decisions-error-falls-back': [{ decisionsReady: true, ready: true, model: 'm' }, usageError, { names: ['b'], tokensIn: 2 }],
    'generative-only': [{ ready: true, model: 'm' }, { names: ['a'] }, { names: ['b'] }],
    'nothing-ready': [{}, { names: ['a'] }, { names: ['b'] }],
  };
  for (const [name, [cfg, decResult, genResult]] of Object.entries(scenarios)) {
    const calls = [];
    const result = await triageDriverNames({}, cfg, { reviewDriverNamesWithDecisions: fake('dec', decResult, calls), reviewDriverNames: fake('gen', genResult, calls) });
    golden.check(`names-${name}`, { result, calls });
  }
  const thrown = await triageDriverNames({}, { decisionsReady: true }, { reviewDriverNamesWithDecisions: async () => { throw usageError; }, reviewDriverNames: async () => ({}) }).catch((e) => e);
  golden.check('names-error-no-generative', thrown);
});

test('runQuoteAudit: silent, clean, findings, stale, dismissal, practice and failures', async () => {
  const record = { applicant: { businessName: 'Acme Hauling LLC', firstName: 'Pat' } };
  const frames = [{ filled: [{ key: 'k1', label: 'Liability', value: '1,000,000' }, { key: 'k2', label: 'Garaging', value: '30301' }] }];
  const context = { carrier: 'geico', page: 'Coverages' };
  const cfg = { on: true, decisionsReady: true };
  const findings = [{ code: 'c1', category: 'coverage', msg: 'Liability differs' }, { code: 'f1', category: 'field', key: 'k2', msg: 'ZIP mismatch' }];
  /** @param {Record<string, any>} over */
  const run = async (over = {}) => {
    const log = [];
    const cards = [];
    const dismissed = [];
    const out = await runQuoteAudit({ record, frames, context, cfg, auditQuote: async () => ({}), origin: { id: 's1', intakeId: 'i1' }, onLog: (e) => log.push({ ...e, ms: typeof e.ms }), onCard: (c) => cards.push(c), onDismiss: (keys) => dismissed.push(keys), ...over });
    return { out, log, cards, dismissed };
  };
  golden.check('audit-silent', [
    await runQuoteAudit({ record, frames, context, cfg: { on: false, decisionsReady: true }, auditQuote: async () => ({}) }),
    await runQuoteAudit({ record, frames, context, cfg: { on: true }, auditQuote: async () => ({}) }),
    await runQuoteAudit({ record: null, frames, context, cfg, auditQuote: async () => ({}) }),
    await runQuoteAudit({ record, frames: [], context, cfg, auditQuote: async () => ({}) }),
  ]);
  golden.check('audit-clean', await run({ auditQuote: async () => ({ clean: true, findings: [], ms: 5, checked: 2, riskScore: 0.1 }) }));
  const dismissedCodes = new Set(['zzz']);
  const withFindings = await run({ dismissedCodes, auditQuote: async (rec, answers, ctx, c, opts) => ({ findings, ms: 9, tokensIn: 30, tokensOut: 4, modelCalls: 1, seen: { answers: answers.length, ctx, opts: Object.keys(opts) } }) });
  withFindings.cards[0]?.actions[0]?.onClick();
  golden.check('audit-findings', { ...withFindings, dismissedCodes });
  golden.check('audit-stale', await run({ isStale: () => true, auditQuote: async () => ({ findings, ms: 1 }) }));
  golden.check('audit-practice', await run({ practice: true, auditQuote: async () => ({ findings, ms: 1 }) }));
  golden.check('audit-no-ms', (await run({ auditQuote: async () => ({ findings: 'x' }) })).log.map((e) => ({ ...e, checked: e.checked })));
  golden.check('audit-unconfigured', await run({ auditQuote: async () => { throw Object.assign(new Error('Server said 501 for Acme Hauling LLC'), { usage: { tokensIn: 3 } }); } }));
  golden.check('audit-404', await run({ auditQuote: async () => { throw Object.assign(new Error('nope'), { status: 404 }); } }));
  golden.check('audit-runtime-error', await run({ auditQuote: async () => { throw new Error('Timeout talking about Acme Hauling LLC and Pat'); } }));
  golden.check('audit-runtime-error-stale', await run({ isStale: () => true, auditQuote: async () => { throw 'plain string failure'; } }));
});
