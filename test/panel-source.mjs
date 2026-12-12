// The side panel's source as one text: its parts (sidepanel/panel/) in the order they were one
// file, then sidepanel.js, which wires them. Tests that read a panel function or line by its name or
// words find it in whichever part it lives.
import fs from 'node:fs';

export const PANEL_FILES = ['env', 'state-store', 'core', 'intake', 'record', 'tab', 'plan-for', 'usage', 'scope', 'fill-checks', 'live', 'report-model', 'report-rows', 'coordinator', 'fill', 'dev-recording',
  'assistant', 'usage-panel', 'pdf-view', 'window'].map((part) => `sidepanel/panel/${part}.js`).concat('sidepanel/sidepanel.js');

// Keep all original entries first, including the panel entry point. Append the
// JavaScript parts of the split modules in a fixed, platform-independent order.
const panel = new URL('../sidepanel/panel/', import.meta.url);
const parts = [
  'core',
  'intake',
  'record',
  'usage',
  'coordinator',
  'fill',
  'recording',
  'assistant',
  'pdf',
];
for (const part of parts) {
  const directory = new URL(`${part}/`, panel);
  if (!fs.existsSync(directory)) continue;
  for (const file of fs.readdirSync(directory).sort()) {
    if (file.endsWith('.js')) PANEL_FILES.push(`sidepanel/panel/${part}/${file}`);
  }
}
if (fs.existsSync(new URL('wire.js', panel))) PANEL_FILES.push('sidepanel/panel/wire.js');

export const PANEL_SOURCE = PANEL_FILES.map((f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')).join('\n');
