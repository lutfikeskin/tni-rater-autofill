// The side panel: the usage log panel and problem reports.
// One part of the panel; sidepanel.js wires the parts together.
import { redactionTerms } from '../../src/plan.js';
import { redactor } from '../../src/usage.js';
import * as usage from '../usage-log.js';
import { $ } from './core/controls.js';
import { state } from './core/state.js';
import { logSettings } from './intake/profile.js';
import { problemContext } from './coordinator/views.js';
import { pageOf } from './usage/watch.js';
import { announce } from './announce.js';
import { renderSite, renderSteps, scheduleLayout } from './coordinator.js';
import { unlockAudio } from './coordinator/sound.js';
import { connectSettings, renderAiSettings, renderUsage, setupItems } from './usage/settings.js';
import { initialsChanged } from './agent-defaults/store.js';

// ---------------------------------------------------------------------------------------------
// Usage log panel and problem reports

async function uploadNow() {
  await usage.upload();
  renderUsage();
}

// What Settings' switches, boxes and usage buttons do (settings-view.jsx asks for them: sidepanel.js
// passes these in its `act`). A box's value is its change event's, as before.
function settingsActs() {
  /** @param {'autoAdvance' | 'autoFollowUps' | 'autoPages'} name @param {boolean} on */
  async function saveAutomatic(name, on) {
    if (name === 'autoFollowUps' && !on) {
      clearTimeout(state.autoTimer);
      state.autoPending = false;
      state.autoDrawn = null;
    }
    const saving = usage.saveSettings({ [name]: on });
    if (name === 'autoAdvance') renderSite();
    await saving;
    logSettings('changed', name);
  }

  /** @param {'serverUrl' | 'serverToken'} name @param {string} value */
  async function saveServer(name, value) {
    const v = value.trim();
    // Blank means export only. Tokens are opaque, including a blank to clear one.
    if (name === 'serverUrl' && v && !/^https?:\/\/[^\s]+$/i.test(v)) {
      state.usageNote = 'Server must look like http://host:port';
      return;
    }
    await usage.saveSettings({ [name]: v });
    uploadNow();
    // Without a key of the agent's own, Luna goes through this server (settingsFrom).
    renderAiSettings();
  }

  const switches = {
    autoFollowUps: (on) => saveAutomatic('autoFollowUps', on),
    autoPages: (on) => saveAutomatic('autoPages', on),
    autoAdvance: (on) => saveAutomatic('autoAdvance', on),
    overwrite: () => logSettings('changed', 'overwrite'),
    // Saved with the other switches but never logged (fillContext's settings are the four the
    // usage server knows). The dock follows it (Looks right, continue).
    checkBeforeContinue: (on) => { usage.saveSettings({ checkBeforeContinue: on }); renderSteps(); },
    // Saved, never logged, like the one above. The chime needs a click in the panel first (unlockAudio).
    finishSound: (on) => { usage.saveSettings({ finishSound: on }); },
    // Saved, never logged, on unless the agent turns it off (coordinator.js noteTurn).
    turnSound: (on) => { usage.saveSettings({ turnSound: on }); },
  };
  // Clear log's question, with what it names (usage.logMark: the count `n` and the last event's `seq`).
  const askClearLog = async () => {
    const { lastExportCount = 0 } = await usage.settings();
    const { n, seq } = await usage.logMark();
    state.usageAsk = n > lastExportCount
      ? { n, seq, text: `${n} events aren't uploaded or exported. Delete them anyway?`, yes: 'Delete them' }
      : { n, seq, text: `Delete the ${n} exported events from this computer?`, yes: 'Delete' };
  };
  return {
    // A Filling switch: what Settings draws follows it at once (Let me look first is off with
    // Continue when the page is done); the panel reads the switch from its box.
    switch: (name, on) => { state.switches = { ...state.switches, [name]: on }; return switches[name](on); },
    serverUrl: (value) => saveServer('serverUrl', value),
    serverToken: (value) => saveServer('serverToken', value),
    upload: () => uploadNow(),
    agent: async (value) => {
      const initials = value.trim().toUpperCase().slice(0, 6) || null;
      await usage.saveSettings({ agent: initials });
      // agent defaults: new initials, no active profile until one is picked again.
      await initialsChanged(initials);
      renderUsage();
    },
    exportLog: async () => {
      const n = await usage.exportLog();
      state.usageNote = `Exported ${n} events to your Downloads.`;
      renderUsage();
    },
    // Clear log asks first, in the panel under its button (state.usageAsk, as the client's file tools
    // ask: askFile), never with a browser dialog, which would hold the panel and a fill's Stop while open.
    clearLog: () => askClearLog(),
    // A yes deletes what the question named: the log checks what it asked about (`n`, `seq`) under its
    // lock as it deletes (usage.clearLog `expected`), and events logged since are asked about again,
    // with the new count, instead.
    clearLogYes: async () => {
      const asked = state.usageAsk;
      if (!asked) return;
      if (!await usage.clearLog({ expected: { n: asked.n, seq: asked.seq } })) { await askClearLog(); return; }
      state.usageAsk = null;
      state.usageNote = 'Usage log cleared.';
      renderUsage();
    },
    clearLogNo: () => { state.usageAsk = null; },
  };
}

// What the footer says once a problem report is saved (audit 2026-11-07, UX-11: the box closed with
// no word but the screen reader's): whether it reached TNI, by where the report itself is after the
// upload right after it (`fate`: usage.eventFate, `sent` only once the server confirmed it), with
// the upload's status for why it waits (`off`: no server), and whether the page's last fill goes with
// it (`withFill`: problemContext found one). `at`: the time to say.
// `ref`: the report's reference, the first characters of its event id (audit 2026-11-07, LEARN-14), for
// the agent to quote when they ask about it; TNI finds the report by it.
function problemSaid(fate, status, withFill, at = new Date(), ref = null) {
  return problemFate(fate, status, withFill, at) + (ref ? ` Reference: ${ref}.` : '');
}
function problemFate(fate, status, withFill, at) {
  const fill = withFill ? ", with this page's last fill" : '';
  if (fate === 'sent') return `Report saved and sent to TNI at ${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${fill}.`;
  if (fate === 'refused') return `Report saved on this computer${fill}, but the usage server didn't take it: it stays here, so tell TNI about the problem yourself.`;
  if (fate === 'unknown') return `Report saved${fill}. Whether it reached TNI couldn't be confirmed.`;
  if (status?.state === 'off') return `Report saved on this computer${fill}. No usage server is set, so it isn't sent.`;
  return `Report saved on this computer${fill}. It goes to TNI with the next upload.`;
}
// A problem report's kinds (the box's list; the server keeps only these), and its reference: the
// first eight characters of its event id, in capitals (LEARN-14).
const PROBLEM_KINDS = ['wrong-answer', 'stuck', 'missing-question', 'slow', 'other'];
const problemRef = (id) => String(id).replace(/-/g, '').slice(0, 8).toUpperCase();
// The footer's line about the report just saved, for a while (PROBLEM_SAID_MS), and gone when the box
// opens again. Said through #announce as it shows (announce.js): the line has no live role, since a
// region shown as its words go in is often not read.
// Long enough to note the reference.
const PROBLEM_SAID_MS = 30_000;
let problemSaidTimer = null;
// Counts the box opened and the reports saved: a report's upload that ends after either says nothing.
let problemRun = 0;
function sayProblem(text) {
  clearTimeout(problemSaidTimer);
  const line = $('problem-said');
  if (!line) return;
  line.textContent = text ?? '';
  line.hidden = !text;
  if (text) announce(text);
  if (text) problemSaidTimer = setTimeout(() => sayProblem(null), PROBLEM_SAID_MS);
}

/** @param {HTMLElement | null} settingsPane */
function wireUsage(settingsPane) {
  document.addEventListener('pointerdown', unlockAudio, { once: true, capture: true });
  setInterval(uploadNow, 60_000);
  // Report a problem opens its box above the footer, and says so (aria-expanded).
  const problemOpen = (open) => { $('problem-form').hidden = !open; $('report-problem').setAttribute('aria-expanded', String(open)); };
  $('report-problem').addEventListener('click', () => {
    problemRun++;
    sayProblem(null);
    problemOpen($('problem-form').hidden);
    if (!$('problem-form').hidden) $('problem-text').focus();
  });
  $('cancel-problem').addEventListener('click', () => { $('problem-text').value = ''; $('problem-kind').value = 'other'; problemOpen(false); $('report-problem').focus(); });
  $('send-problem').addEventListener('click', async () => {
    const text = $('problem-text').value.trim();
    if (!text) return;
    const redact = state.intake ? redactor(redactionTerms(state.intake.record)) : (x) => x;
    const page = state.tab?.url ? pageOf(state.tab.url) : null;
    const context = problemContext(state.tab, page);
    const run = ++problemRun;
    // Its own id, to say where it is once uploaded (usage.eventFate).
    const id = crypto.randomUUID();
    // What kind of problem, from the box's list (LEARN-14): one of PROBLEM_KINDS, else other.
    const kind = PROBLEM_KINDS.includes($('problem-kind').value) ? $('problem-kind').value : 'other';
    const ref = problemRef(id);
    $('send-problem').disabled = true;
    await usage.log({ id, type: 'problem_report', carrier: state.tab?.carrier?.id ?? null, page, kind, text: redact(text).slice(0, 1000), ...context });
    $('send-problem').disabled = false;
    // The box opened again meanwhile: what the agent types there is theirs, and this report goes
    // without a word.
    const current = () => run === problemRun;
    // Not saved (storage full, say): said, and the text stays in the box to try again or copy.
    if (usage.lastSave().state === 'error') { if (current()) sayProblem("The report couldn't be saved on this computer. Copy it, then try again."); return; }
    if (current()) {
      $('problem-text').value = '';
      $('problem-kind').value = 'other';
      problemOpen(false);
      announce('Thanks — saved with the usage log.');
      state.usageNote = 'Thanks — saved with the usage log.';
      sayProblem('Report saved. Sending it to TNI…');
    }
    // Sent now rather than on the minute: the panel is often closed right after (audit 2026-10-08).
    await uploadNow();
    // The page as it is now, under the layout rules every layout follows (reason `problem`): one
    // unchanged since the last layout logged adds nothing, and the last one shows it (REC-08).
    if (page) scheduleLayout(page, 'problem');
    // Said in the footer, where the box was, as this report went (and to a screen reader,
    // role=status), unless the box opened again or another report was saved meanwhile. Where it is
    // can't be read: not known.
    const fate = await usage.eventFate(id).catch(() => 'unknown');
    if (current()) sayProblem(problemSaid(fate, usage.lastUpload(), !!context.run, new Date(), ref));
  });
  const refresh = setInterval(() => {
    if (settingsPane?.isConnected) return renderUsage();
    clearInterval(refresh);
  }, 5000);
}

function connectUsage() {
  wireUsage(connectSettings());
}

export { problemSaid, renderUsage, settingsActs, setupItems, uploadNow, connectUsage as wireUsage };
