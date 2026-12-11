// Characterization of sidepanel/panel/decisions-assist.js (61% line coverage at baseline):
// assistPageWithDecisions on every engine path, recorded from the code before the refactor.
import test from 'node:test';
import { assistPageWithDecisions } from '../../sidepanel/panel/decisions-assist.js';
import { goldens } from './golden.mjs';

const golden = goldens('panel-decisions-assist');

/**
 * @param {string} name
 * @param {unknown} result
 * @param {unknown[]} calls
 */
const fake = (name, result, calls) => async (...args) => {
  calls.push([name, args.length, Object.keys(args.at(-1) ?? {}).sort()]);
  if (result instanceof Error) throw result;
  return typeof result === 'function' ? result(...args) : result;
};
const err = (message, extra) => Object.assign(new Error(message), extra);

const primary = { suggestions: [{ key: 'a', autoOk: true }, { key: 'b', autoOk: false }, { key: 'c', autoOk: true, leave: true }], tokensIn: 10, tokensOut: 2, promptHash: 'ph' };
const primaryNoAuto = { suggestions: [{ key: 'a', autoOk: false }], tokensIn: 1 };
const decisions = { suggestions: [{ key: 'a', autoOk: true }], tokensIn: 5 };

const scenarios = {
  'none-ready': [{}, {}, {}],
  'prefer-decisions-ok': [{ ready: true, decisionsReady: true }, { preferDecisions: true }, { swd: decisions }],
  'prefer-decisions-error-fallback': [{ ready: true, decisionsReady: true }, { preferDecisions: true }, { swd: err('x', { usage: { tokensIn: 3, modelCalls: 1 } }), suggest: primary }],
  'prefer-decisions-error-fallback-no-usage': [{ ready: true, decisionsReady: true }, { preferDecisions: true }, { swd: err('x'), suggest: primary }],
  'decisions-only': [{ decisionsReady: true }, {}, { swd: decisions }],
  'primary-only': [{ ready: true }, {}, { suggest: primary }],
  'no-auto-picks': [{ ready: true, decisionsReady: true }, {}, { suggest: primaryNoAuto }],
  'primary-no-suggestions': [{ ready: true, decisionsReady: true }, {}, { suggest: { tokensIn: 1 } }],
  'stale-before-verify': [{ ready: true, decisionsReady: true }, { isStale: () => true }, { suggest: primary }],
  'verified-agree': [{ ready: true, decisionsReady: true }, {}, { suggest: primary, verify: { suggestions: [{ key: 'a', autoOk: true, crossModelVerified: true }], tokensIn: 4, modelCalls: 1, demotedCount: 0 } }],
  'verified-demoted-count': [{ ready: true, decisionsReady: true }, {}, { suggest: primary, verify: { suggestions: [{ key: 'a', autoOk: false }], demotedCount: 1 } }],
  'verified-demoted-flag': [{ ready: true, decisionsReady: true }, {}, { suggest: primary, verify: { suggestions: [{ key: 'a', autoOk: false, crossModelVerified: false }] } }],
  'verified-no-suggestions': [{ ready: true, decisionsReady: true }, {}, { suggest: primary, verify: { tokensIn: 2 } }],
  'verify-unavailable-501': [{ ready: true, decisionsReady: true }, {}, { suggest: primary, verify: err('no key', { status: 501 }) }],
  'verify-unavailable-404': [{ ready: true, decisionsReady: true }, {}, { suggest: primary, verify: err('no key', { status: 404 }) }],
  'verify-transient': [{ ready: true, decisionsReady: true }, {}, { suggest: primary, verify: err('timeout', { usage: { tokensIn: 9, tokensOut: 1 } }) }],
  'verify-transient-no-usage': [{ ready: true, decisionsReady: true }, {}, { suggest: primary, verify: err('timeout') }],
};

test('assistPageWithDecisions: every engine path', async () => {
  for (const [name, [cfg, opts, fakes]] of Object.entries(scenarios)) {
    const calls = [];
    const result = await assistPageWithDecisions([{ key: 'a' }], { page: 'P' }, cfg, {
      suggest: fake('suggest', fakes.suggest, calls),
      suggestWithDecisions: fake('suggestWithDecisions', fakes.swd, calls),
      verifyWithDecisions: fake('verifyWithDecisions', fakes.verify, calls),
    }, { trace: () => {}, capture: () => {}, ...opts });
    golden.check(name, { result, calls });
  }
});

test('assistPageWithDecisions: errors that propagate', async () => {
  const calls = [];
  const deps = (over) => ({ suggest: fake('suggest', primary, calls), suggestWithDecisions: fake('swd', decisions, calls), verifyWithDecisions: fake('verify', {}, calls), ...over });
  const preferNoPrimary = await assistPageWithDecisions([], {}, { decisionsReady: true }, deps({ suggestWithDecisions: async () => { throw err('boom'); } }), { preferDecisions: true }).catch((e) => e);
  golden.check('prefer-decisions-error-no-primary', preferNoPrimary);
  const stale = err('stale', { code: 'stale', usage: { tokensIn: 2, cachedTokens: 1 } });
  const staleThrown = await assistPageWithDecisions([], {}, { ready: true, decisionsReady: true }, deps({ verifyWithDecisions: async () => { throw stale; } })).catch((e) => e);
  golden.check('stale-during-verify', { thrown: staleThrown, usage: staleThrown.usage, promptHash: staleThrown.promptHash });
  const stale2 = err('stale', { code: 'stale', promptHash: 'own' });
  const staleOwnHash = await assistPageWithDecisions([], {}, { ready: true, decisionsReady: true }, deps({ verifyWithDecisions: async () => { throw stale2; } })).catch((e) => e);
  golden.check('stale-during-verify-own-hash', { usage: staleOwnHash.usage, promptHash: staleOwnHash.promptHash });
  const primaryThrows = await assistPageWithDecisions([], {}, { ready: true, decisionsReady: true }, deps({ suggest: async () => { throw err('primary down'); } })).catch((e) => e);
  golden.check('primary-throws', primaryThrows);
  golden.check('calls', calls);
});
