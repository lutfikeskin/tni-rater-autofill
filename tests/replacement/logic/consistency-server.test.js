// @vitest-environment node
// Replaces test/consistency.test.mjs tests at lines 183: the server's half (what it accepts), in
// Node as the server runs; the panel's half is in consistency.test.js.
import { expect, test } from 'vitest';
import { EVENT_FIELDS } from '../../../server/index.mjs';

test('legacy AI evidence is accepted only on decisions and current clients do not emit it (part 1)', () => {
  for (const legacy of ['probability', 'support', 'evidenceProbability', 'confidence']) {
    expect(EVENT_FIELDS.ai_decision).toContain(legacy);
    for (const [type, fields] of Object.entries(EVENT_FIELDS))
      if (type !== 'ai_decision')
        expect(fields, `${type} does not accept ${legacy}`).not.toContain(legacy);
  }
  expect(Object.values(EVENT_FIELDS).flat()).not.toContain('cached');
});
