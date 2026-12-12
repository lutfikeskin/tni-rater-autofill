import fs from 'node:fs';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';

/** A recording from its zip, its unzipped folder, or the folder holding that one. */
export function readRecording(source) {
  const files = {};
  if (fs.statSync(source).isDirectory()) {
    const inside = fs.existsSync(path.join(source, 'recording.json'))
      ? source
      : fs
          .readdirSync(source)
          .map((n) => path.join(source, n))
          .find((p) => fs.existsSync(path.join(p, 'recording.json')));
    if (!inside) throw new Error(`no recording.json in ${source}`);
    for (const name of ['recording.json', 'events.jsonl'])
      files[name] = fs.existsSync(path.join(inside, name))
        ? fs.readFileSync(path.join(inside, name), 'utf8')
        : '';
  } else {
    for (const [name, bytes] of Object.entries(unzipSync(fs.readFileSync(source))))
      files[path.posix.basename(name)] = strFromU8(bytes);
  }
  if (!files['recording.json']) throw new Error(`no recording.json in ${source}`);
  const manifest = JSON.parse(files['recording.json']);
  const events = String(files['events.jsonl'] ?? '')
    .split('\n')
    .filter((l) => l.trim())
    .flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    });
  return { manifest, events };
}

/**
 * `npm run recording -- <zip or folder> [--out file.md]`: the source, and where the report goes
 * (null: the default). Without --out the source is the first argument (it was skipped: live
 * recording, 2026-10-23). With `--compare`, its recordings (REC-12): every argument but --out's.
 */
export function cliArgs(argv) {
  // Only --out (with its file) and --compare: a typo or a missing file is said, never run as
  // something else (review of PR #481).
  const unknown = argv.find((a) => a.startsWith('--') && a !== '--out' && a !== '--compare');
  if (unknown) return { error: `unknown option ${unknown}` };
  const outAt = argv.indexOf('--out');
  if (outAt >= 0 && (argv[outAt + 1] == null || argv[outAt + 1].startsWith('--')))
    return { error: '--out needs a file name' };
  const out = outAt >= 0 ? argv[outAt + 1] : null;
  const given = argv.filter((a, i) => !a.startsWith('--') && (outAt < 0 || i !== outAt + 1));
  if (argv.includes('--compare')) return { source: null, out, compare: given };
  return { source: given[0] ?? null, out };
}
