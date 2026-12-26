// @ts-check
// The client's raters in React (#board-root, at the top of the view while an intake is loaded): one row
// per rater of the intake's product, each tab of this client's quote on it a button that brings that
// tab to the front (act.show), and Open all raters (act.openAll), which opens the agent home page of
// each rater with no tab yet behind this one. Drawn from what renderBoard (coordinator.js) says
// (state.board, rater-board.js). It says nothing aloud: a tab not in front stays quiet (#384).
// One part of the panel; sidepanel.js mounts it (mountBoard).
import { useLayoutEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal, flushSync } from 'react-dom';
import { useStore } from 'zustand';
import { panelStore } from './state-store.js';

/** @import { Board, BoardRow, BoardTab } from './rater-board.js' */

/** @param {number} n @param {string} one @param {string} [many] */
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** @param {number} at */
const timeSaid = (at) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

// What a tab's row says: its step, then what is left for the agent there, as of its last fill when it
// isn't in front. What the panel hasn't seen there is said so, never as 0 or not done.
/** @param {BoardTab} t @returns {{ step: string | null, notes: { text: string, tone: string }[], asOf: string | null }} */
function tabSaid(t) {
  if (t.waiting) return { step: null, notes: [{ text: 'Opened · sign in and start the quote', tone: '' }], asOf: null };
  const step = t.step ? `${t.step.name} ${t.step.index + 1}/${t.step.count}` : null;
  if (!t.seen) return { step, notes: [{ text: t.front ? 'Not filled yet' : 'Bring it forward to see', tone: '' }], asOf: null };
  /** @type {{ text: string, tone: string }[]} */
  const notes = [];
  if (t.done) notes.push({ text: t.left || t.manualFinish ? 'Autofill finished' : 'Quote done', tone: t.left ? 'warn' : 'done' });
  if (t.left) notes.push({ text: t.done ? count(t.left, 'agent action') : `${t.left} need${t.left === 1 ? 's' : ''} you`, tone: 'warn' });
  if (t.ai) notes.push({ text: count(t.ai, 'AI pick'), tone: 'active' });
  if (!notes.length) notes.push({ text: 'Nothing left on its page', tone: '' });
  return { step, notes, asOf: !t.front && t.at ? `as of ${timeSaid(t.at)}` : null };
}

// The board folded: how many tabs wait on the agent, and how many quotes are done.
/** @param {BoardRow[]} rows */
function summarySaid(rows) {
  const tabs = rows.flatMap((r) => r.tabs);
  const front = tabs.find((t) => t.front);
  if (front?.step) {
    const name = rows.find((r) => r.tabs.includes(front))?.name;
    const pending = Math.max(front.left, front.ai);
    const others = tabs.filter((t) => !t.front && (t.left || t.ai)).length;
    return [`${name} ${front.step.index + 1}/${front.step.count}`, pending && `${pending} pending`,
      others && `${count(others, 'other tab')} waiting`].filter(Boolean).join(' · ');
  }
  const done = tabs.filter((t) => t.done && !t.left && !t.manualFinish).length;
  const need = tabs.filter((t) => t.left || t.ai).length;
  const parts = [`${rows.filter((r) => r.tabs.length).length} of ${rows.length} open`];
  if (need) parts.push(`${need} need${need === 1 ? 's' : ''} you`);
  if (done) parts.push(`${done} done`);
  return parts.join(' · ');
}

/** @param {{ row: BoardRow, act: { show?: (tabId: number) => void, open?: (url: string) => void } }} props */
function RaterRow({ row, act }) {
  if (!row.tabs.length) {
    return (
      <li className="board-row none" data-carrier={row.carrier}>
        <img className="board-logo" src={row.logo} alt="" />
        <span className="board-name">{row.name}</span>
        <button className="ghost small" type="button" aria-label={`Open ${row.name}`} onClick={() => act.open?.(row.portalUrl)}>Open</button>
      </li>
    );
  }
  return row.tabs.map((t) => {
    const said = tabSaid(t);
    return (
      <li key={t.tabId} className="board-row" data-carrier={row.carrier} data-tab={t.tabId}>
        <button type="button" className="board-go" aria-current={t.front ? 'true' : undefined}
          title={t.front ? `${row.name} is in front` : `Bring ${row.name} to the front`} onClick={() => act.show?.(t.tabId)}>
          <img className="board-logo" src={row.logo} alt="" />
          <span className="board-name">{row.name}</span>
          {said.step && <span className="board-step">{said.step}</span>}
          {said.notes.map((n) => <span key={n.text} className="board-note" data-state={n.tone || undefined}>{n.text}</span>)}
          {said.asOf && <span className="board-asof muted">{said.asOf}</span>}
        </button>
      </li>
    );
  });
}

/** @param {{ act?: { show?: (tabId: number) => void, open?: (url: string) => void, openAll?: () => void } }} props */
function RaterBoard({ act = {} }) {
  /** @type {Board | null} */
  const board = useStore(panelStore, (s) => s.board ?? null);
  const preference = useStore(panelStore, (s) => s.boardOpen);
  const working = useStore(panelStore, (s) => s.view === 'check' || !!s.feed?.report || !!s.feed?.pastKey || s.dock?.phase === 'filling');
  const context = board?.rows.some((r) => r.tabs.some((t) => t.front && t.step)) ? document.getElementById('carrier-switch') : null;
  const open = preference ?? (!working && !context);
  const settings = useStore(panelStore, (s) => !!s.settingsOpen);
  const list = useRef(/** @type {HTMLElement | null} */ (null));
  useLayoutEffect(() => {
    if (preference && context) list.current?.scrollIntoView?.({ block: 'nearest' });
  }, [preference, context]);
  if (!board || settings || !board.rows.length) return null;
  const waiting = board.rows.flatMap((row) => row.tabs).filter((t) => !t.front && (t.left || t.ai)).length;
  const toggle = (
    <button type="button" id="rater-board-title" className="board-title" aria-expanded={open} aria-controls={open ? 'rater-board-rows' : undefined}
      title={summarySaid(board.rows)} onClick={() => panelStore.setState({ boardOpen: !open })}>
      <span>{context ? (open ? 'Close' : 'Raters') : open ? 'This client’s raters' : 'Raters'}</span>
      {context && !open && waiting > 0 && <span className="step-count">{waiting}<span className="sr-only">{waiting === 1 ? ' other tab waiting' : ' other tabs waiting'}</span></span>}
      {!context && !open && <span className="board-summary muted">{summarySaid(board.rows)}</span>}
    </button>
  );
  return (
    <section ref={list} id="rater-board" className="rater-board" aria-labelledby={context ? 'board-label' : 'rater-board-title'} hidden={!!context && !open}>
      <div className="board-head">
        {context ? createPortal(toggle, context) : toggle}
        {context && <span id="board-label" className="board-label">Raters</span>}
        <button type="button" id="open-all-raters" hidden={!open} className="ghost small" disabled={!board.toOpen.length}
          title={board.toOpen.length ? 'Opens each rater’s agent site in a tab behind this one. Signing in and starting the quote stay yours.' : 'Every rater has a tab for this client'}
          onClick={() => act.openAll?.()}>Open all raters</button>
      </div>
      {open && <ul id="rater-board-rows" className="board-rows">{board.rows.map((row) => <RaterRow key={row.carrier} row={row} act={act} />)}</ul>}
    </section>
  );
}

// Draws the board into `host`, before it returns.
/** @param {Element} host @param {{ show?: (tabId: number) => void, open?: (url: string) => void, openAll?: () => void }} act */
function mountBoard(host, act) {
  const root = createRoot(host);
  flushSync(() => root.render(<RaterBoard act={act} />));
}

export { RaterBoard, mountBoard, summarySaid, tabSaid };
