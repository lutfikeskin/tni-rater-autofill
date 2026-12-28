import test from 'node:test';
import assert from 'node:assert/strict';
import { modeSaid } from '../sidepanel/panel/settings-summary.js';

// One case per autoPages × autoAdvance × checkBeforeContinue; "Let me look first" only counts while
// Continue is the panel's.
/** @type {Array<[boolean, boolean, boolean, string]>} */
const cases = [
  [true, true, true, 'Pages fill on open. You review before continuing.'],
  [true, true, false, 'Pages fill on open. Continues when clear.'],
  [true, false, true, 'Pages fill on open. You click Continue.'],
  [true, false, false, 'Pages fill on open. You click Continue.'],
  [false, true, true, 'You start each fill. You review before continuing.'],
  [false, true, false, 'You start each fill. Continues when clear.'],
  [false, false, true, 'You start each fill. You click Continue.'],
  [false, false, false, 'You start each fill. You click Continue.'],
];
for (const [autoPages, autoAdvance, checkBeforeContinue, said] of cases) {
  test(`modeSaid: autoPages ${autoPages}, autoAdvance ${autoAdvance}, checkBeforeContinue ${checkBeforeContinue}`, () => {
    assert.equal(modeSaid({ autoPages, autoAdvance, checkBeforeContinue }), said);
  });
}

test('modeSaid reads missing switches as their defaults (on)', () => {
  assert.equal(modeSaid(undefined), 'Pages fill on open. You review before continuing.');
  assert.equal(modeSaid({}), modeSaid({ autoPages: true, autoAdvance: true, checkBeforeContinue: true }));
});
