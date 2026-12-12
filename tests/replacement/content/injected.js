// The scripts the panel puts into a carrier's page, in the order it injects them, found by running
// the panel's own injection (sidepanel/panel/usage.js ensureRecorder) against the stand-in chrome.*
// and reading what it asked chrome.scripting.executeScript to load. The content tests run these
// files, whatever they are named and however many there are, as the extension runs them.
import fs from 'node:fs';
import { injectedCode, RECORDER, TRACE } from '../../../scripts/lib/injected.mjs';
import { loadPanel, put } from '../panel/harness.js';

const scripts = new Map([
  [RECORDER, await injectedCode(RECORDER)],
  [TRACE, await injectedCode(TRACE)],
]);

const ADAPTER = 'src/content/carriers/test-adapter.js';
const FIELD_KEY = 'src/content/field-key.js';

/**
 * The files ensureRecorder injects into a tab of a carrier with a page adapter, while a developer
 * recording runs there or not.
 * @param {{ recording: boolean }} options
 * @returns {Promise<string[]>}
 */
async function recorderInjection({ recording }) {
  const panel = await loadPanel();
  const tab = {
    id: 7,
    url: 'https://carrier.test/quote',
    carrier: { id: 'test', name: 'Test', pageAdapter: ADAPTER },
  };
  put(panel.core.state, {
    intake: { record: {} },
    tab,
    recording: recording ? { tabId: 7, stopping: false } : null,
    filling: false,
  });
  await panel.usage.ensureRecorder();
  const injections = panel.chrome
    .callsTo('scripting.executeScript')
    .map(([injection]) => /** @type {{ files?: string[] }} */ (injection));
  const withFiles = injections.filter((injection) => injection.files?.length);
  if (withFiles.length !== 1)
    throw new Error(`expected one injection of files, got ${withFiles.length}`);
  return withFiles[0].files ?? [];
}

/**
 * The recorder's own files (after the carrier's adapter and the field-key helper, which the tests
 * load themselves when they want them) and the trace's (what a recording adds after those).
 * @returns {Promise<{ recorder: string[], trace: string[] }>}
 */
export async function contentScripts() {
  const plain = await recorderInjection({ recording: false });
  const recorded = await recorderInjection({ recording: true });
  if (plain[0] !== ADAPTER || plain[1] !== FIELD_KEY)
    throw new Error(`unexpected injection order: ${plain.join(', ')}`);
  if (recorded.slice(0, plain.length).join('\n') !== plain.join('\n'))
    throw new Error("a recording changes the recorder's own files");
  return { recorder: plain.slice(2), trace: recorded.slice(plain.length) };
}

/**
 * The text of each file, with its path, to run in order with node:vm.
 * @param {string[]} files
 * @returns {{ file: string, code: string }[]}
 */
export const readScripts = (files) =>
  files.map((file) => ({ file, code: scripts.get(file) ?? fs.readFileSync(file, 'utf8') }));
