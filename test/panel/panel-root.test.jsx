import { afterEach, expect, test, vi } from 'vitest';
import { act } from 'react';
import { createRoot, onViewCrash } from '../../sidepanel/panel/panel-root.jsx';

// Scout review 2026-12-11: a part of the panel that threw while drawing left an empty area, with no
// message, no way back and no log. Each root now shows a card, logs the crash, and the rest draws on.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/** @returns {import('react').ReactNode} */
function Broken() {
  throw new Error('drawing failed');
}

afterEach(() => {
  onViewCrash(null);
  document.body.innerHTML = '';
});

test('a part that throws shows its card and is logged by name; the other parts still draw', async () => {
  const crashes = [];
  onViewCrash((error, part) => crashes.push([part, error instanceof Error ? error.message : String(error)]));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  document.body.innerHTML = '<div id="cards-root"></div><div id="feed-root"></div>';
  const cards = createRoot(document.getElementById('cards-root'));
  const feed = createRoot(document.getElementById('feed-root'));
  await act(async () => { cards.render(<Broken />); feed.render(<p>answers</p>); });

  const card = document.querySelector('#cards-root [role="alert"]');
  expect(card.textContent).toContain('This part of the panel stopped working');
  expect(card.querySelector('button').textContent).toBe('Reload panel');
  expect(crashes).toEqual([['cards-root', 'drawing failed']]);
  expect(document.getElementById('feed-root').textContent).toBe('answers');

  // Drawn again with something that works, the part comes back.
  await act(async () => { cards.render(<p>cards</p>); });
  expect(document.getElementById('cards-root').textContent).toBe('cards');
  vi.restoreAllMocks();
});

test('a reporter that throws never takes the card down', async () => {
  onViewCrash(() => { throw new Error('log failed'); });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  document.body.innerHTML = '<div id="site-root"></div>';
  const site = createRoot(document.getElementById('site-root'));
  await act(async () => { site.render(<Broken />); });
  expect(document.querySelector('#site-root [role="alert"]')).not.toBeNull();
  vi.restoreAllMocks();
});
