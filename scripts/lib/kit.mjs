// One classic script for each extension injection. The preview and replay server
// rebuild on demand so a reload sees edits. Tests cache the kit for one process.
import { buildInjection, RECORDER, TRACE } from './injected.mjs';

export const KIT_ENTRY = 'src/kit/pagekit.js';
export const KIT_OUTPUT = 'src/content/pagekit.js';

export async function buildKit() {
  return buildInjection(KIT_ENTRY, KIT_OUTPUT);
}

let built = null;
export const kitCode = async () => (await (built ??= buildKit())).code;

// Only fixed extension paths are build targets, never an arbitrary URL.
/** @param {string} file */
export function pageScript(file) {
  const script = file.endsWith('.map') ? file.slice(0, -4) : file;
  if (script === KIT_OUTPUT) return buildKit();
  if (script === RECORDER || script === TRACE) return buildInjection(script);
  return null;
}
