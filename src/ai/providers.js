// @ts-check
import * as luna from './luna.js';
import * as decisions from './decisions.js';
import * as guardian from './guardian.js';
import * as router from './router.js';
import * as multimodal from './multimodal.js';

export const PROVIDERS = Object.freeze({
  luna: {
    name: 'GPT-6 Luna',
    company: 'OpenAI',
    keyLabel: 'OpenAI API key',
    keySetting: 'lunaKey',
    autoSetting: 'lunaAuto',
    defaultModel: luna.DEFAULT_MODEL,
    policy: luna.POLICY_VERSION,
    suggest: luna.suggest,
    reviewNotes: luna.reviewNotes,
    reviewDriverNames: luna.reviewDriverNames,
    automatic: true,
  },
  decisions: {
    name: 'Gemini Decisions',
    company: 'Google',
    keyLabel: 'Gemini API key',
    keySetting: 'geminiKey',
    autoSetting: 'lunaAuto',
    defaultModel: decisions.DECISIONS_MODEL,
    policy: decisions.DECISIONS_POLICY_VERSION,
    suggest: decisions.suggestWithDecisions,
    verify: decisions.verifyWithDecisions,
    reviewNotes: decisions.reviewNotesWithDecisions,
    reviewDriverNames: decisions.reviewDriverNamesWithDecisions,
    auditQuote: guardian.auditQuoteWithDecisions,
    routeIntake: router.routeIntakeWithDecisions,
    auditPdf: multimodal.auditPdfWithDecisions,
    checkScreenSafety: multimodal.checkScreenSafetyWithDecisions,
    automatic: true,
  },
});

/** @param {any} config */
const decisionsConfig = (config) => {
  if (config && ('decisionsApiKey' in config || 'decisionsProxy' in config)) {
    return { apiKey: config.decisionsApiKey || '', proxy: config.decisionsProxy ?? null };
  }
  return { apiKey: config?.apiKey || '', proxy: config?.proxy ?? null };
};

// `server` is the usage server in use (usage-log.js serverConfig): without a key of the agent's own,
// Luna goes through its /v1/luna with TNI's key, and Decisions goes through /v1/decisions.
// Suggestions are on unless the agent turned them off; automatic picks stay off unless the agent
// turned them on. The driver-name check (`names`) has its own switch, on unless the agent turned
// it off, whatever Suggest answers says (the maintainer, 2026-11-07, AI-15).
/**
 * @param {Record<string, any>} [saved]
 * @param {{ serverUrl?: string, serverToken?: string }} [server]
 * @returns {{ provider: 'luna', on: boolean, auto: boolean, names: boolean, apiKey: string, proxy: { url: string, token: string } | null, ready: boolean, model: string, decisionsApiKey: string, decisionsProxy: { url: string, token: string } | null, decisionsReady: boolean, decisionsModel: string, multimodalEnabled: boolean }}
 */
export function settingsFrom(saved = {}, server = {}) {
  // Dedicated Luna settings only: obsolete provider credentials are never reused.
  const apiKey = saved.lunaKey || '';
  let proxy = null;
  if (!apiKey && server.serverUrl) {
    try { proxy = { url: new URL('/v1/luna', server.serverUrl).href, token: server.serverToken || '' }; } catch { /* not a URL: no server */ }
  }
  const decisionsApiKey = saved.geminiKey || '';
  let decisionsProxy = null;
  if (!decisionsApiKey && server.serverUrl) {
    try {
      const url = new URL('/v1/decisions', server.serverUrl).href;
      if (!decisions.isDecisionsProxyUnavailable(url)) {
        decisionsProxy = { url, token: server.serverToken || '' };
      }
    } catch { /* not a URL: no server */ }
  }
  // Keep Decisions fields non-enumerable so existing Luna settingsFrom callers/tests comparing
  // enumerable keys remain 100% backward-compatible while panel callers read them directly.
  return /** @type {any} */ (Object.defineProperties({
    provider: 'luna',
    on: saved.aiOn !== false,
    auto: saved.lunaAuto === true,
    names: saved.lunaNames !== false,
    apiKey,
    proxy,
    ready: !!(apiKey || proxy),
    model: luna.DEFAULT_MODEL,
  }, {
    decisionsApiKey: { value: decisionsApiKey, enumerable: false },
    decisionsProxy: { value: decisionsProxy, enumerable: false },
    decisionsReady: { value: !!(decisionsApiKey || decisionsProxy), enumerable: false },
    decisionsModel: { value: decisions.DECISIONS_MODEL, enumerable: false },
    multimodalEnabled: { value: saved.multimodalEnabled === true, enumerable: false },
  }));
}

export const suggest = (items, context, config, opts) => luna.suggest(items, context, config, opts);
export const reviewNotes = (record, config, opts) => luna.reviewNotes(record, config, opts);
export const reviewDriverNames = (record, config, opts) => luna.reviewDriverNames(record, config, opts);

export const auditQuote = (record, enteredAnswers, context, config, opts) => guardian.auditQuoteWithDecisions(record, enteredAnswers, context, decisionsConfig(config), opts);
export const suggestWithDecisions = (items, context, config, opts) => decisions.suggestWithDecisions(items, context, decisionsConfig(config), opts);
export const verifyWithDecisions = (suggestions, context, config, opts) => decisions.verifyWithDecisions(suggestions, context, decisionsConfig(config), opts);
export const reviewNotesWithDecisions = (record, config, opts) => decisions.reviewNotesWithDecisions(record, decisionsConfig(config), opts);
export const reviewDriverNamesWithDecisions = (record, config, opts) => decisions.reviewDriverNamesWithDecisions(record, decisionsConfig(config), opts);
export const routeIntake = (record, config, opts) => router.routeIntakeWithDecisions(record, decisionsConfig(config), opts);
export const auditPdf = (pdfBase64, record, config, opts) => multimodal.auditPdfWithDecisions(pdfBase64, record, decisionsConfig(config), {
  multimodalEnabled: config?.multimodalEnabled === true,
  ...opts,
});
export const checkScreenSafety = (imageBase64, mimeType, context, config, opts) => multimodal.checkScreenSafetyWithDecisions(imageBase64, mimeType, context, decisionsConfig(config), {
  multimodalEnabled: config?.multimodalEnabled === true,
  ...opts,
});
