// Replaces test/assistant-name.test.mjs test at line 29: the name the Settings row and the
// suggestion cards give the assistant, rendered.
// The panel calls the assistant "AI assistant" and never shows "Luna" (maintainer, 2026-11-07).
import { afterEach, expect, test } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import '../panel/harness.js'; // offline: no view here reaches the network
import { AiCard } from '../../../sidepanel/panel/ai-view.jsx';
import { Settings } from '../../../sidepanel/panel/settings-view.jsx';
import { storeState } from '../../../sidepanel/panel/state-store.js';

afterEach(cleanup);

test('the Settings row and the cards call it the AI assistant', () => {
  storeState({
    switches: {
      autoPages: true,
      autoFollowUps: true,
      autoAdvance: true,
      checkBeforeContinue: true,
      overwrite: false,
      finishSound: true,
    },
  });
  const row = render(<Settings act={{ switch() {} }} />).container.querySelector(
    '#assistant > summary .fold-name',
  );
  expect(row?.textContent).toBe('AI assistant');
  cleanup();

  /** @param {object} card @param {string} line where the card names it */
  const said = (card, line) => {
    const text = render(<AiCard card={card} />).container.querySelector(line)?.textContent;
    cleanup();
    return text;
  };
  expect(said({ kind: 'picked', choice: 'No', notes: [] }, '.ai-says')).toBe(
    'Picked by the AI assistant: No',
  );
  expect(said({ kind: 'tip', says: 'Left to you', next: 'No' }, '.ai-next')).toBe(
    'The AI assistant recommends: No',
  );
  expect(said({ kind: 'suggest', choice: 'No' }, '.ai-says')).toBe('The AI assistant suggests No');
});
