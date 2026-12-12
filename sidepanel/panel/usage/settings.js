// Read the effective policy and draw the Settings and setup cards.
import { PROVIDERS, settingsFrom } from '../../../src/ai/providers.js';
import * as usage from '../../usage-log.js';
import { inExtension } from '../env.js';
import { $ } from '../core/controls.js';
import { state } from '../core/state.js';
import { issueSaid } from '../coordinator/issue.js';

async function aiSettings() {
  // The AI's defaults may be the organization's (usage.settingsWithPolicy).
  return settingsFrom(await usage.settingsWithPolicy(), await usage.serverConfig());
}

// The AI's card in Settings, said as data (state.ai; settings-view.jsx draws it): its switches, whose
// key Luna uses, the key's button, and the row's note. Never the key itself.
async function renderAiSettings() {
  const cfg = await aiSettings();
  const provider = PROVIDERS[cfg.provider];
  // No key of the agent's own: the usage server in use lends its key (settingsFrom), so none is
  // needed. TNI's unless a test server is set under Advanced.
  const central = !!cfg.proxy && new URL(cfg.proxy.url).origin === new URL(usage.DEFAULT_SERVER).origin;
  const lender = central ? "TNI's server" : 'the usage server';
  state.ai = {
    on: cfg.on,
    auto: cfg.auto,
    names: cfg.names,
    autoOff: !cfg.on || !provider.automatic,
    autoShown: !!provider.automatic,
    keyStatus: cfg.apiKey ? 'Saved on this computer' : cfg.proxy ? `Not needed: ${lender} provides it` : 'Not added yet',
    keyTone: cfg.ready ? 'ok' : 'warn',
    // The key's button while its box is closed (open, it says Cancel).
    keyEdit: cfg.apiKey ? 'Change' : cfg.proxy ? 'Use my own key' : 'Add key',
    // On without a key: it can't help yet, said on its card and with a dot on the Settings button.
    // Folded otherwise; opened so that warning isn't hidden.
    // The driver-name check alone on counts as on (its own switch).
    warn: (cfg.on || cfg.names) && !cfg.ready,
    note: !cfg.on && !cfg.names ? 'Off' : !cfg.ready ? 'Needs a key'
      : !cfg.on ? 'On. Checks driver names.' : cfg.auto ? 'On. Picks answers you approve.' : 'On. Suggests answers.',
    noteTone: !cfg.on && !cfg.names ? 'off' : !cfg.ready ? 'warn' : 'on',
  };
  renderUsage();
}

// Async updates belong to the panel that wired these controls. A replacement
// must never receive this panel's saved token.
/** @type {HTMLElement | null} */
let settingsPane = null;

export function connectSettings() {
  settingsPane = $('settings');
  return settingsPane;
}

// The usage card in Settings, said as data (state.usageCard; settings-view.jsx draws it): how many
// events wait here, and the last upload, in its tone.
async function renderUsage() {
  const n = await usage.count();
  const { agent = '', serverToken = '' } = await usage.settings();
  const { serverUrl, managed, locked } = await usage.serverConfig();
  if (settingsPane && !settingsPane.isConnected) return;
  const up = usage.lastUpload();
  const when = up.at ? new Date(up.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  state.usageCard = {
    count: (n
      ? `${n.toLocaleString()} event${n === 1 ? '' : 's'} waiting on this computer.`
      : 'Nothing waiting on this computer.')
      + (state.layoutErrors ? ` ${state.layoutErrors} page layout${state.layoutErrors === 1 ? '' : 's'} couldn't be read (logged).` : ''),
    // A server the organization's policy set is said so in every state (usage.serverConfig `managed`).
    upload: ({
      ok: `Uploaded to the server at ${when}.`,
      error: `Upload failed at ${when}: ${up.message}. Saved here and retried every minute.`,
      // The store copy has no Advanced, so no Export log to point to (PR #534 review).
      off: locked ? 'No server set, so the log stays on this computer. Tell TNI.' : 'No server set. Use Export log to hand it in.',
      idle: serverUrl ? `Uploads to ${serverUrl} every minute.` : '',
    }[up.state] ?? '') + (managed && up.state !== 'off' ? ' Your organization set this server.' : ''),
    uploadTone: up.state === 'ok' ? 'ok' : up.state === 'error' || up.state === 'off' ? 'warn' : '',
    // The store copy's server and token are TNI's or the policy's, not the agent's (SRV-16).
    locked: !!locked,
  };
  // The boxes are the agent's: what is saved is put in them by id, unless they are typing there (the
  // token never goes into the panel's state).
  for (const [id, v] of [['agent', agent], ['server-url', serverUrl], ['server-token', locked ? '' : serverToken]]) {
    if (document.activeElement !== $(id)) $(id).value = v;
  }
  state.recordingLine = !!state.intake && !state.tab?.carrier?.practice;
  renderHealth({ up, pane: settingsPane });
}

// What setting up the panel takes, each item done when its health check passes: initials (so the
// agent's quotes count as theirs), the AI assistant ready or turned off, and a usage server. Each
// item says what it is (`label`), whether it is `done`, what the Settings note asks while it isn't
// (`todo`) and the Settings box that does it (`focus`, for openSettings). Home draws it as the setup
// checklist (home-view.jsx), Settings as its setup note (renderHealth). In the store copy (`locked`) the
// server is TNI's or the policy's and Settings has no Advanced, so its server item has no box to open
// (`focus` null) and asks the agent to tell TNI; it is only ever open when a policy set no server
// (PR #534 review).
function setupItems({ agent, ai, upState, locked = false }) {
  return [
    { id: 'initials', label: 'Add your initials, so your quotes count as yours', done: !!agent, todo: 'add your initials', focus: 'agent' },
    { id: 'ai', label: 'Turn the AI assistant on with its key, or leave it off', done: !(ai.on && !ai.ready),
      todo: `add the ${PROVIDERS[ai.provider]?.keyLabel ?? 'AI key'}`, focus: 'ai-on' },
    locked
      ? { id: 'server', label: "No usage server is set, so TNI doesn't get your runs: tell TNI", done: upState !== 'off', todo: 'tell TNI no usage server is set', focus: null }
      : { id: 'server', label: 'Set the usage server, so TNI gets your runs', done: upState !== 'off', todo: 'set the usage server (Advanced)', focus: 'server-url' },
  ];
}

// The version this browser is running, and setup problems that otherwise go unnoticed until a
// review shows missing data: no initials, no AI key, no usage server (said in Settings, with a dot
// on its button, and on Home as a checklist: setupItems), and a usage log that can't be saved (said
// on the main screen: nothing is recorded).
async function renderHealth({ up, pane }) {
  const version = inExtension ? chrome.runtime.getManifest().version : 'dev';
  $('foot-version').textContent = `v${version}`;
  const agent = (await usage.agentInitials()) ?? '';
  const ai = await aiSettings();
  if (pane && !pane.isConnected) return;
  const locked = !!state.usageCard?.locked;
  const items = setupItems({ agent, ai, upState: up.state, locked });
  const setup = items.filter((x) => !x.done).map((x) => x.todo);
  // Said in Settings as data (state.health; settings-view.jsx): the version, the setup note (null:
  // none) and the initials' box marked while empty. On Home (home-view.jsx), the checklist while
  // anything is left to set up (null: all done).
  state.health = { version: `Version ${version}`, setup: setup.length ? `To finish setup, ${joinAnd(setup)}.` : null, agentMissing: !agent,
    checklist: setup.length ? items.map(({ id, label, done, focus }) => ({ id, label, done, focus })) : null };
  $('settings-dot').hidden = !setup.length;
  // Events that can't even be saved here are lost: that is said where the agent works.
  const saved = usage.lastSave();
  state.notes = { ...state.notes, usage: saved.state === 'error' ? issueSaid({ tone: 'warn', role: 'alert', title: "Usage log can't be saved on this computer",
    text: `Nothing is recorded now (${saved.message}). ${locked ? 'Tell TNI.' : 'Export the log (Settings, Advanced) and tell TNI.'}` }) : null };
}

// "a", "a and b", "a, b and c".
function joinAnd(list) {
  return list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] ?? '';
}

export { aiSettings, renderAiSettings, renderUsage, setupItems };
