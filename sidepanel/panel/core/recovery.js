// Log panel failures, flag unsaved changes and handle storage migration.
import { state } from './state.js';
import * as usage from '../../usage-log.js';
import { pageOf } from '../usage/watch.js';
import { inExtension } from '../env.js';
import { redactionTerms } from '../../../src/plan.js';
import { clientErrorEvent, redactor } from '../../../src/usage.js';
import { migrateStorage } from '../../../src/storage-version.js';

// Crashes nothing in the panel caught (an exception, a promise nobody awaited) go in the usage log,
// so a review sees what the agent only saw as a panel that stopped: each message once while the
// panel is open, at most 20, with the page it happened on. Practice pages log nothing, as usual.
const loggedCrashes = new Set();
// What is stored on this computer brought up to this build's version (src/storage-version.js), by
// one copy of the panel at a time. A migration that fails leaves the data as it was and is logged
// as the panel's error, by its version and the error's name only (settings hold the OpenAI key).
async function migrateStoredData() {
  if (!inExtension) return;
  const run = () => migrateStorage(chrome.storage.local);
  const migration = navigator.locks ? navigator.locks.request('rater-storage-version', run) : run();
  const result = await migration.catch((error) => ({ error, failedAt: undefined }));
  if (result.error) logCrash(new Error(`stored data not migrated${result.failedAt ? ` to version ${result.failedAt}` : ''}: ${result.error?.name ?? 'Error'}`));
}

// `where`: 'panel', 'recorder' for one the page's recorder caught and told (usage.js
// onRecorderMessage), or 'plan' for a carrier rule that threw while a plan was built (planFor),
// with `at` naming the rule: its carrier, concept and question.
function logCrash(err, where = 'panel', at = null) {
  try {
    if (state.tab?.carrier?.practice) return;
    // An intake without a record (the very crash this log exists for) has no terms to redact. If
    // the redactor itself can't be built, the message is dropped rather than logged unredacted.
    let redact;
    try { redact = state.intake?.record ? redactor(redactionTerms(state.intake.record)) : (x) => x; } catch { redact = () => ''; }
    const event = clientErrorEvent(err, { where, redact });
    const rule = at ? { ...(at.concept ? { concept: at.concept } : {}), ...(at.q ? { q: at.q } : {}) } : {};
    const once = `${where}|${event.error}|${at?.carrier ?? ''}|${at?.concept ?? ''}|${at?.q ?? ''}`;
    if (loggedCrashes.has(once) || loggedCrashes.size >= 20) return;
    loggedCrashes.add(once);
    usage.log({ ...event, ...rule, carrier: at?.carrier ?? state.tab?.carrier?.id ?? null, page: state.tab?.url ? pageOf(state.tab.url) : null });
  } catch { /* logging a crash must never crash */ }
}

// A write to this computer's storage that failed (a full or broken store): the panel goes on, but
// what it keeps across a reload, or forgets for a new quote, may not be so. It says so where the
// agent works (state.notes.storage, in #storage-note), naming every write that failed since the
// panel opened (`unsaved`), and logs each once as the panel's error, by what failed and the error's
// name (audit 2026-11-07, LEARN-08). Its queue goes on to the next write. `what`: what the panel
// couldn't do ("save which answers you changed"); `err`: the store's error.
const unsaved = new Set();
function persistFailed(what, err) {
  unsaved.add(what);
  const all = [...unsaved];
  const said = all.length > 1 ? `${all.slice(0, -1).join(', ')} or ${all.at(-1)}` : all[0];
  state.notes = { ...state.notes, storage: { tone: 'warn', role: 'alert', title: 'Your edits on this quote may not be remembered',
    text: `The panel couldn't ${said} on this computer. If the panel closes or reloads, or the quote starts again, check the page before filling it: it may add vehicles again, skip ones not added yet or refill answers you changed.`,
    notes: [], compare: [], actions: [] } };
  logCrash(new Error(`storage: couldn't ${what}: ${err?.name ?? 'Error'}`));
}

export { logCrash, migrateStoredData, persistFailed };
