// The panel's React component tests (test/**/*.test.jsx), run by `npm test` after the node:test
// files: rendered in jsdom with Testing Library. The node:test files (test/*.test.mjs) stay on
// node --test; Vitest doesn't run them. The behavior tests that replaced the ones reading the
// source's text (tests/replacement/, refactor_audit/test_mapping.md) run here too.

import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    include: ['test/**/*.test.jsx', 'tests/**/*.test.{js,jsx}'],
    environment: 'jsdom',
  },
});
