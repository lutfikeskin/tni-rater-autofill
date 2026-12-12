// Classic scripts for chrome.scripting, the replay server, preview and test pages.
// Keep one unminified chunk per entry, with the source map alongside its output.
import path from 'node:path';
import { build } from 'rolldown';

const root = path.resolve(import.meta.dirname, '../..');
export const RECORDER = 'src/content/recorder.js';
export const TRACE = 'src/content/trace.js';

/** @param {string} input @param {string} [file] */
export async function buildInjection(input, file = input) {
  const { output } = await build({
    cwd: root,
    input: path.join(root, input),
    write: false,
    logLevel: 'warn',
    treeshake: false,
    transform: { target: 'esnext' },
    output: { format: 'iife', sourcemap: true, minify: false, file: path.join(root, file) },
  });
  const chunks = output.filter((o) => o.type === 'chunk');
  if (chunks.length !== 1) {
    if (input !== file) throw new Error('the kit must build into one script');
    throw new Error(`${input} must build into one script`);
  }
  const [chunk] = chunks;
  const map = output.find((o) => o.type === 'asset' && o.fileName.endsWith('.map'));
  return { code: chunk.code, map: map?.type === 'asset' ? String(map.source) : JSON.stringify(chunk.map) };
}

/** @param {string} file */
export async function injectedCode(file) {
  return (await buildInjection(file)).code;
}
