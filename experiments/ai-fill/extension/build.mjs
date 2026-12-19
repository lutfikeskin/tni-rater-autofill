import { build } from 'vite';
import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('.', import.meta.url));
const output = join(root, '../dist/luna-preview');
await mkdir(output, { recursive: true });
await build({
  root,
  base: './',
  publicDir: false,
  configFile: false,
  envDir: false,
  build: {
    outDir: output,
    emptyOutDir: true,
    target: 'chrome120',
    modulePreload: false,
    minify: false,
    assetsInlineLimit: 0,
  },
});
for (const [src, dest] of [
  ['manifest.json', 'manifest.json'],
  ['background.js', 'background.js'],
  ['../../../sidepanel/logo.png', 'logo.png'],
  ['../../../lib/pdf.min.mjs', 'pdf.min.mjs'],
  ['../../../lib/pdf.worker.min.mjs', 'pdf.worker.min.mjs'],
])
  await copyFile(join(root, src), join(output, dest));
console.log('Load unpacked from', output);
