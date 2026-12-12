// Keep each source check scoped to its original entry and that entry's own parts.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../sidepanel/panel');

/** @param {string} file */
export function panelPart(file) {
  const files = [file];
  const directory = path.join(root, file.slice(0, -3));
  if (file.endsWith('.js') && fs.existsSync(directory)) {
    for (const part of fs.readdirSync(directory).sort()) {
      if (part.endsWith('.js')) files.push(path.join(path.basename(directory), part));
    }
  }
  return files.map((name) => fs.readFileSync(path.join(root, name), 'utf8')).join('\n');
}
