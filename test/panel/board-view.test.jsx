import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { storeState } from '../../sidepanel/panel/state-store.js';
import { RaterBoard, summarySaid, tabSaid } from '../../sidepanel/panel/board-view.jsx';

// The board of the client's raters (board-view.jsx) as the panel draws it from state.board: a row per
// tab of this client's, a click brings that tab forward, Open all raters while a rater has no tab. It
// is never a live region: a tab not in front stays quiet (#384).

let state;
beforeEach(() => { state = storeState({ board: null, boardOpen: true, settingsOpen: false }); });
afterEach(cleanup);

const tab = (more) => ({ tabId: 1, front: false, waiting: false, seen: true, step: null, left: 0, ai: 0, done: false, at: null, ...more });
const row = (carrier, name, tabs) => ({ carrier, name, logo: `assets/raters/${carrier}.svg`, portalUrl: `https://${carrier}.example/`, tabs });

test('nothing shows without an intake\'s board, or while Settings is open', () => {
  const { container } = render(<RaterBoard />);
  expect(container.innerHTML).toBe('');
  act(() => { state.board = { rows: [row('geico', 'GEICO', [])], toOpen: ['geico'] }; state.settingsOpen = true; });
  expect(container.innerHTML).toBe('');
});

test('each tab says its step and what waits on the agent there; a click brings it forward', () => {
  const show = vi.fn();
  const { container, getByText } = render(<RaterBoard act={{ show }} />);
  act(() => {
    state.board = {
      rows: [
        row('amwins', 'AmWINS', []),
        row('progressive', 'Progressive', [tab({ tabId: 4, step: { name: 'Drivers', index: 2, count: 7 }, left: 2, ai: 1, at: Date.UTC(2026, 11, 10, 15, 0) })]),
        row('geico', 'GEICO', [tab({ tabId: 9, front: true, seen: false })]),
      ],
      toOpen: ['amwins'],
    };
  });
  const rows = [...container.querySelectorAll('.board-row')].map((li) => li.textContent);
  expect(rows[0]).toBe('AmWINSOpen');
  expect(rows[1]).toMatch(/^ProgressiveDrivers 3\/72 need you1 AI pickas of /);
  expect(rows[2]).toBe('GEICONot filled yet');
  expect(container.querySelector('[data-tab="9"] button').getAttribute('aria-current')).toBe('true');
  fireEvent.click(getByText('Drivers 3/7'));
  expect(show).toHaveBeenCalledWith(4);
  expect(container.querySelector('[aria-live]')).toBeNull();
  expect(container.querySelector('[role="status"], [role="alert"]')).toBeNull();
});

test('Open all raters while a rater has no tab for this client; disabled once each has one', () => {
  const openAll = vi.fn();
  const { getByText } = render(<RaterBoard act={{ openAll }} />);
  act(() => { state.board = { rows: [row('geico', 'GEICO', [])], toOpen: ['geico'] }; });
  fireEvent.click(getByText('Open all raters'));
  expect(openAll).toHaveBeenCalledTimes(1);
  act(() => { state.board = { rows: [row('geico', 'GEICO', [tab({ waiting: true, seen: false })])], toOpen: [] }; });
  expect(/** @type {HTMLButtonElement} */ (getByText('Open all raters')).disabled).toBe(true);
  expect(getByText('Opened · sign in and start the quote')).toBeTruthy();
});

test('folded, the board says how many raters are open, how many need the agent and how many are done', () => {
  const { container, getByText } = render(<RaterBoard />);
  act(() => {
    state.board = { rows: [row('amwins', 'AmWINS', []), row('progressive', 'Progressive', [tab({ left: 1 })]), row('geico', 'GEICO', [tab({ tabId: 2, done: true })])], toOpen: ['amwins'] };
  });
  fireEvent.click(getByText('This client’s raters'));
  expect(container.querySelector('.board-rows')).toBeNull();
  expect(getByText('2 of 3 open · 1 needs you · 1 done')).toBeTruthy();
});

test('what a tab says: unknown is never 0, and a tab with nothing left says so', () => {
  expect(tabSaid(tab({ seen: false })).notes.map((n) => n.text)).toEqual(['Bring it forward to see']);
  expect(tabSaid(tab({})).notes.map((n) => n.text)).toEqual(['Nothing left on its page']);
  expect(tabSaid(tab({ done: true })).notes.map((n) => n.text)).toEqual(['Quote done']);
  const handoff = tab({ done: true, manualFinish: true });
  expect(tabSaid(handoff).notes.map((n) => n.text)).toEqual(['Autofill finished']);
  expect(summarySaid([row('amwins', 'AmWINS', [handoff])])).not.toContain('done');
  expect(summarySaid([row('geico', 'GEICO', [])])).toBe('0 of 1 open');
});

test('compact status names the current carrier and flags work on other tabs', () => {
  const step = { name: 'Drivers', index: 1, count: 5 };
  expect(summarySaid([row('amwins', 'AmWINS', [tab({ front: true, step, left: 1 })]),
    row('geico', 'GEICO', [tab({ tabId: 2, ai: 2 })])])).toBe('AmWINS 2/5 · 1 pending · 1 other tab waiting');
});

test('on a quote, Raters shares the carrier line and opens the same set of tabs', () => {
  const host = document.createElement('div');
  host.id = 'carrier-switch';
  document.body.append(host);
  try {
    const show = vi.fn();
    const { container } = render(<RaterBoard act={{ show }} />);
    act(() => {
      state.boardOpen = null;
      state.board = { rows: [
        row('amwins', 'AmWINS', [tab({ front: true, step: { name: 'Drivers', index: 1, count: 5 } })]),
        row('geico', 'GEICO', [tab({ tabId: 2, left: 1 })]),
      ], toOpen: [] };
    });
    const button = host.querySelector('button');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.textContent).toBe('Raters1 other tab waiting');
    expect(container.querySelector('.board-rows')).toBeNull();
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(container.querySelector('[data-tab="2"] button'));
    expect(show).toHaveBeenCalledWith(2);
  } finally {
    host.remove();
  }
});
