// Read the linked panel styles in cascade order. Keep the raw selectors and
// declarations so the focus and contrast checks also inspect imported rules.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';

const root = path.resolve(import.meta.dirname, '../sidepanel');

/** @param {string} file @param {Set<string>} stack @returns {string} */
function readSheet(file, stack) {
  if (!file.startsWith(root + path.sep)) throw new Error(`Outside panel: ${file}`);
  if (stack.has(file)) throw new Error(`Circular stylesheet import: ${file}`);
  stack.add(file);
  const css = readFileSync(file, 'utf8');
  const imports = /@import\s+(?:url\(\s*)?["']?([^"')\s]+)["']?\s*\)?[^;]*;/gi;
  const text = css.replace(imports, (_, href) => readSheet(path.resolve(path.dirname(file), href), stack));
  stack.delete(file);
  return text;
}

export function panelStyles() {
  const html = readFileSync(path.join(root, 'sidepanel.html'), 'utf8');
  const page = JSDOM.fragment(html);
  const links = Array.from(page.querySelectorAll('link[rel~="stylesheet"]'));
  const sheets = links.map((link) => path.resolve(root, link.getAttribute('href') ?? ''));
  if (!sheets.includes(path.join(root, 'sidepanel.css'))) throw new Error('Missing panel stylesheet');
  return sheets.map((file) => readSheet(file, new Set())).join('\n');
}
