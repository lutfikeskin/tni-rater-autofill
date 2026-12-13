// @vitest-environment node
import { expect, test } from 'vitest';
import { runPageProvider } from '../../src/ai/evaluation/pages.js';

test('direct offline page evaluation defaults to Luna and the system clock', async () => {
  const run = await runPageProvider([{ id: 'empty', items: [] }], {
    suggest: async () => { throw new Error('Empty case must not query a provider'); },
  });
  expect(run.provider).toBe('luna');
  expect(run.cases[0].timingMs).toBeGreaterThanOrEqual(0);
  expect(run.cases[0].status).toBe('ok');
});
