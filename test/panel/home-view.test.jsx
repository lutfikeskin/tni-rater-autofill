import { afterEach, beforeEach, expect, test } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { storeState } from '../../sidepanel/panel/state-store.js';
import { SetupCard } from '../../sidepanel/panel/home-view.jsx';

// Home shows outstanding setup tasks and opens their controls in Settings.
let state;
beforeEach(() => { state = storeState({ health: null }); });
afterEach(cleanup);

const items = (done) => [
  { id: 'initials', label: 'Add your initials, so your quotes count as yours', done: done.includes('initials'), focus: 'agent' },
  { id: 'ai', label: 'Turn the AI assistant on with its key, or leave it off', done: done.includes('ai'), focus: 'ai-on' },
  { id: 'server', label: 'Set the usage server, so TNI gets your runs', done: done.includes('server'), focus: 'server-url' },
];

test('the checklist shows only unfinished tasks and opens the corresponding settings', () => {
  const opened = [];
  const { container } = render(<div id="setup-root"><SetupCard act={{ open: (focus) => opened.push(focus) }} /></div>);
  const root = container.querySelector('#setup-root');
  expect(root.childNodes.length).toBe(0);
  act(() => { state.health = { checklist: items(['ai', 'server']) }; });
  const rows = () => [...root.querySelectorAll('.setup-list li')].map((li) => li.getAttribute('data-item'));
  expect(root.querySelector('h3').textContent).toBe('Finish setting up');
  expect(rows()).toEqual(['initials']);
  expect(root.querySelector('.setup-label').textContent).toBe(items([])[0].label);
  fireEvent.click(root.querySelector('li[data-item="initials"] button'));
  expect(opened).toEqual(['agent']);
  act(() => { state.health = { checklist: items([]) }; });
  expect(rows()).toEqual(['initials', 'ai', 'server']);
  fireEvent.click(root.querySelector('[data-item="ai"] button'));
  fireEvent.click(root.querySelector('[data-item="server"] button'));
  expect(opened).toEqual(['agent', 'ai-on', 'server-url']);
  act(() => { state.health = { checklist: items(['initials', 'ai', 'server']) }; });
  expect(root.childNodes.length).toBe(0);
  act(() => { state.health = { checklist: null }; });
  expect(root.childNodes.length).toBe(0);
});
