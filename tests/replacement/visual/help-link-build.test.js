// @vitest-environment node
// Replaces test/panel/help-link.test.jsx test at line 14, the part on the build: the guide the '?'
// links open is built with the panel, read from the build's own configuration.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import config from '../../../vite.config.js';

// No test reaches the network (as ../panel/harness.js, which needs a page, has it).
globalThis.fetch = () => Promise.reject(new TypeError('Failed to fetch (offline in tests)'));

test('each view has a ? that opens the guide at its own section in a new tab (part 2)', async () => {
  for (const mode of ['production', 'store']) {
    const { root, build } = await config({ command: 'build', mode });
    const input = build?.rollupOptions?.input;
    if (!root || typeof input !== 'object' || Array.isArray(input))
      throw new Error('the build names its pages');
    // The package carries it beside sidepanel.html: a page is written at its place under the root,
    // and the links' `guide.html` is read from the panel page's own folder.
    expect(path.relative(root, input.sidepanel), mode).toBe('sidepanel.html');
    expect(path.relative(root, input.guide), mode).toBe('guide.html');
    expect(input.guide, mode).toBe(path.resolve('sidepanel/guide.html'));
    expect(fs.existsSync(input.guide), mode).toBe(true);
  }
});
