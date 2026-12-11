// @ts-check
// The client's raters in React (#board-root, at the top of the view while an intake is loaded): one row
// per rater of the intake's product, each tab of this client's quote on it a button that brings that
// tab to the front (act.show), and Open all raters (act.openAll), which opens the agent home page of
// each rater with no tab yet behind this one. Drawn from what renderBoard (coordinator.js) says
// (state.board, rater-board.js). It says nothing aloud: a tab not in front stays quiet (#384).
// One part of the panel; sidepanel.js mounts it (mountBoard).
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useStore } from 'zustand';
import { panelStore } from './state-store.js';
import { choiceSaid } from './report-model.js';
import { phaseSaid } from './live.js';

/** @import { Board, BoardRow, BoardTab } from './rater-board.js' */
/** @import { InboxItem, TabFillEntry, TabWatchEntry, WorkspaceInbox } from './tiled-workspace.js' */
/**
 * @typedef {{
 *   show?: (tabId: number) => void,
 *   openAll?: () => void,
 *   fillAll?: () => void,
 *   fillTab?: (tabId: number) => void,
 *   stopTab?: (tabId: number) => void,
 *   stopAll?: () => void,
 *   toggleAutoRun?: (on: boolean) => void,
 *   answerInbox?: (item: InboxItem, choice: string, button: HTMLButtonElement | null) => void,
 *   markInbox?: (item: InboxItem) => void,
 *   showInbox?: (item: InboxItem) => void,
 *   lookRightInbox?: (item: InboxItem, button: HTMLButtonElement | null) => void,
 *   approveInbox?: (item: InboxItem, button: HTMLButtonElement | null) => void,
 * }} BoardActions
 */

/** @param {number} n @param {string} one @param {string} [many] */
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** @param {number} at */
const timeSaid = (at) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/**
 * Formats a concise live phase label for a concurrently filling tab row.
 * @param {TabFillEntry} f
 */
function livePhaseText(f) {
  if (f.stopping) return 'Stopping\u2026';
  const base = f.phase ? phaseSaid(f.phase, f.filled ?? 0)[0] : 'Filling\u2026';
  if (f.seen && f.seen > 0) return `${base} (${Math.min(f.judged ?? 0, f.seen)}/${f.seen})`;
  return base;
}

// What a tab's row says: its step, then what is left for the agent there, as of its last fill when it
// isn't in front. What the panel hasn't seen there is said so, never as 0 or not done.
/** @param {BoardTab} t @returns {{ step: string | null, notes: { text: string, tone: string }[], asOf: string | null }} */
function tabSaid(t) {
  if (t.waiting) return { step: null, notes: [{ text: 'Opened \u00b7 sign in and start the quote', tone: '' }], asOf: null };
  const step = t.step ? `${t.step.name} ${t.step.index + 1}/${t.step.count}` : null;
  if (t.stopName && !t.done) {
    return { step, notes: [{ text: `Stopped: ${t.stopName}`, tone: 'bad' }], asOf: !t.front && t.at ? `as of ${timeSaid(t.at)}` : null };
  }
  if (!t.seen) {
    const notes = [];
    if (t.paused) notes.push({ text: 'Paused', tone: 'warn' });
    notes.push({ text: t.front ? 'Not filled yet' : 'Bring it forward to see', tone: '' });
    return { step, notes, asOf: null };
  }
  /** @type {{ text: string, tone: string }[]} */
  const notes = [];
  if (t.done) notes.push({ text: 'Quote done', tone: 'done' });
  if (t.paused && !t.done) notes.push({ text: 'Paused', tone: 'warn' });
  if (t.left) notes.push({ text: `${t.left} need${t.left === 1 ? 's' : ''} you`, tone: 'warn' });
  if (t.ai) notes.push({ text: count(t.ai, 'AI pick'), tone: 'active' });
  if (!notes.length) notes.push({ text: 'Nothing left on its page', tone: '' });
  return { step, notes, asOf: !t.front && t.at ? `as of ${timeSaid(t.at)}` : null };
}

// The board folded: how many tabs wait on the agent, and how many quotes are done.
/** @param {BoardRow[]} rows */
function summarySaid(rows) {
  const tabs = rows.flatMap((r) => r.tabs);
  const done = tabs.filter((t) => t.done).length;
  const need = tabs.filter((t) => !t.done && (t.left || t.ai)).length;
  const parts = [`${rows.filter((r) => r.tabs.length).length} of ${rows.length} open`];
  if (need) parts.push(`${need} need${need === 1 ? 's' : ''} you`);
  if (done) parts.push(`${done} done`);
  return parts.join(' \u00b7 ');
}

/** @param {{ row: BoardRow, tiledOn: boolean, fillingTabs: Record<number, TabFillEntry>, watchingTabs: Record<number, TabWatchEntry>, act: BoardActions }} props */
function RaterRow({ row, tiledOn, fillingTabs, watchingTabs, act }) {
  if (!row.tabs.length) {
    return (
      <li className="board-row none" data-carrier={row.carrier}>
        <img className="board-logo" src={row.logo} alt="" />
        <span className="board-name">{row.name}</span>
        <span className="board-note muted">Not opened for this client</span>
      </li>
    );
  }
  return row.tabs.map((t) => {
    const said = tabSaid(t);
    const activeFill = fillingTabs[t.tabId] ?? null;
    const watching = !activeFill ? (watchingTabs[t.tabId] ?? null) : null;
    const running = !!activeFill || !!watching;
    const showResume = tiledOn && !running && !t.waiting && !t.done && !t.stopName && (!!t.paused || !t.seen);
    return (
      <li
        key={t.tabId}
        className="board-row"
        data-carrier={row.carrier}
        data-tab={t.tabId}
        data-filling={activeFill ? '1' : undefined}
        data-watching={watching ? '1' : undefined}
        data-paused={t.paused ? '1' : undefined}
      >
        <div className="board-row-inner">
          <button type="button" className="board-go" aria-current={t.front ? 'true' : undefined}
            title={t.front ? `${row.name} is in front` : `Bring ${row.name} to the front`} onClick={() => act.show?.(t.tabId)}>
            <img className="board-logo" src={row.logo} alt="" />
            <span className="board-name">{row.name}</span>
            {said.step && <span className="board-step">{said.step}</span>}
            {activeFill
              ? <span className="board-note" data-state="active">{livePhaseText(activeFill)}</span>
              : watching
                ? <span className="board-note" data-state="active">{watching.status}</span>
                : said.notes.map((n) => <span key={n.text} className="board-note" data-state={n.tone || undefined}>{n.text}</span>)}
            {!running && said.asOf && <span className="board-asof muted">{said.asOf}</span>}
          </button>
          {running ? (
            <button
              type="button"
              className="ghost small board-stop"
              disabled={!!activeFill?.stopping}
              aria-label={`Stop ${row.name}`}
              onClick={() => act.stopTab?.(t.tabId)}
            >
              Stop
            </button>
          ) : showResume ? (
            <button
              type="button"
              className="ghost small board-resume"
              aria-label={t.paused ? `Resume ${row.name}` : `Fill ${row.name}`}
              onClick={() => act.fillTab?.(t.tabId)}
            >
              {t.paused ? 'Resume' : 'Fill'}
            </button>
          ) : null}
        </div>
      </li>
    );
  });
}

/** @param {{ item: InboxItem, busy: boolean, act: BoardActions }} props */
function InboxRow({ item, busy, act }) {
  return (
    <li className="inbox-item" data-carrier={item.carrier} data-tab={item.tabId} data-kind={item.kind}>
      <div className="inbox-head">
        <img className="board-logo" src={item.logo} alt="" />
        <span className="board-name">{item.carrierName}</span>
        {item.stepLabel ? <span className="board-step">{item.stepLabel}</span> : null}
        <button type="button" className="link small subtle inbox-jump" onClick={() => act.show?.(item.tabId)}>
          {item.front ? 'In front' : 'Focus'}
        </button>
      </div>
      {item.kind === 'need' ? (
        <>
          <p className="inbox-q"><strong>{item.label}</strong>{item.why ? <span className="muted"> — {item.why}</span> : null}</p>
          {item.note?.text ? <p className={`inbox-note${item.note.bad ? ' bad' : ''}`}>{item.note.text}</p> : null}
          {item.pickable && item.options?.length ? (
            <div className="inbox-choices">
              {item.options.length <= 6 ? item.options.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  className={`choice-btn${item.aiPick === opt ? ' ai-pick' : ''}`}
                  aria-pressed={item.pressed === opt ? 'true' : undefined}
                  disabled={busy}
                  onClick={(e) => act.answerInbox?.(item, opt, e.currentTarget)}
                >
                  {choiceSaid(opt)}
                </button>
              )) : (
                <select
                  className="inbox-select"
                  aria-label={`${item.carrierName}: ${item.label}`}
                  defaultValue=""
                  disabled={busy}
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    if (v) act.answerInbox?.(item, v, null);
                  }}
                >
                  <option value="">Choose an answer…</option>
                  {item.options.map((opt) => (
                    <option key={opt} value={opt}>{item.aiPick === opt ? `${choiceSaid(opt)} (AI pick)` : choiceSaid(opt)}</option>
                  ))}
                </select>
              )}
              {item.showable ? <button type="button" className="link small subtle" disabled={busy} onClick={() => act.showInbox?.(item)}>Show</button> : null}
            </div>
          ) : (
            <div className="inbox-actions">
              {item.showable ? <button type="button" className="ghost small" disabled={busy} onClick={() => act.showInbox?.(item)}>Show on page</button> : null}
              {item.markable ? <button type="button" className="ghost small" disabled={busy} onClick={() => act.markInbox?.(item)}>Mark done</button> : null}
            </div>
          )}
        </>
      ) : null}
      {item.kind === 'look-right' ? (
        <div className="inbox-actions">
          <button type="button" className="primary small-btn" disabled={busy} onClick={(e) => act.lookRightInbox?.(item, e.currentTarget)}>Looks right, continue</button>
        </div>
      ) : null}
      {item.kind === 'ai-approve' ? (
        <div className="inbox-actions">
          <button type="button" className="primary small-btn" disabled={busy} onClick={(e) => act.approveInbox?.(item, e.currentTarget)}>
            {`Approve ${count(item.aiCount ?? 1, 'AI pick')}${item.canContinue ? ' & continue' : ''}`}
          </button>
        </div>
      ) : null}
    </li>
  );
}

/** @type {WorkspaceInbox} */
const EMPTY_INBOX = { items: [], count: 0 };
/** @type {Record<number, TabFillEntry>} */
const EMPTY_FILLING = {};
/** @type {Record<number, TabWatchEntry>} */
const EMPTY_WATCHING = {};

/** @param {{ act?: BoardActions }} props */
function RaterBoard({ act = {} }) {
  /** @type {Board | null} */
  const board = useStore(panelStore, (s) => s.board ?? null);
  const open = useStore(panelStore, (s) => s.boardOpen !== false);
  const settings = useStore(panelStore, (s) => !!s.settingsOpen);
  const tiledOn = useStore(panelStore, (s) => !!s.tiledOn);
  const autoRun = useStore(panelStore, (s) => !!s.workspaceAutoRun);
  const frontBusy = useStore(panelStore, (s) => !!s.filling);
  /** @type {Record<number, TabFillEntry>} */
  const fillingTabs = useStore(panelStore, (s) => s.fillingTabs ?? EMPTY_FILLING);
  /** @type {Record<number, TabWatchEntry>} */
  const watchingTabs = useStore(panelStore, (s) => s.watchingTabs ?? EMPTY_WATCHING);
  /** @type {WorkspaceInbox} */
  const inbox = useStore(panelStore, (s) => s.workspaceInbox ?? EMPTY_INBOX);
  const inboxOpen = useStore(panelStore, (s) => s.boardInboxOpen !== false);
  if (!board || settings || !board.rows.length) return null;
  const toggle = () => panelStore.setState({ boardOpen: !open });
  const toggleInbox = () => panelStore.setState({ boardInboxOpen: !inboxOpen });
  const anyActive = frontBusy || Object.keys(fillingTabs).length > 0 || Object.keys(watchingTabs).length > 0;
  const openLabel = tiledOn ? (board.toOpen.length ? 'Open & tile' : 'Tile windows') : 'Open all raters';
  const openDisabled = tiledOn ? false : !board.toOpen.length;
  const openTitle = tiledOn
    ? 'Opens missing raters in side-by-side visible windows beside a popped-out panel. Signing in and starting each quote stay yours.'
    : (board.toOpen.length ? 'Opens each rater’s agent site in a tab behind this one. Signing in and starting the quote stay yours.' : 'Every rater has a tab for this client');
  return (
    <section id="rater-board" className="rater-board" aria-labelledby="rater-board-title">
      <div className="board-head">
        <button type="button" id="rater-board-title" className="board-title" aria-expanded={open} aria-controls="rater-board-rows" onClick={toggle}>
          <span>This client’s raters</span>
          {!open && <span className="board-summary muted">{summarySaid(board.rows)}</span>}
        </button>
        <div className="board-actions">
          {tiledOn ? (
            <>
              <button
                type="button"
                id="workspace-fill-all"
                className="primary small-btn board-fill-all"
                title="Starts filling every open carrier quote page for this client at the same time. Portal login pages and other clients’ quotes stay untouched."
                onClick={() => act.fillAll?.()}
              >
                Fill all
              </button>
              {anyActive ? (
                <button
                  type="button"
                  id="workspace-stop-all"
                  className="stop small board-stop-all"
                  title="Stops every running rater fill and pauses Auto-run."
                  onClick={() => act.stopAll?.()}
                >
                  Stop all
                </button>
              ) : null}
              <button
                type="button"
                id="workspace-autorun"
                className={`ghost small board-pill${autoRun ? ' on' : ''}`}
                aria-pressed={autoRun}
                title={autoRun ? 'Claimed rater tabs fill in parallel as pages open. Click to pause.' : 'Auto-run is paused. Click to resume filling claimed tabs in parallel.'}
                onClick={() => act.toggleAutoRun?.(!autoRun)}
              >
                {autoRun ? 'Auto-run on' : 'Auto-run paused'}
              </button>
            </>
          ) : null}
          <button type="button" id="open-all-raters" className="ghost small" disabled={openDisabled} title={openTitle} onClick={() => act.openAll?.()}>
            {openLabel}
          </button>
        </div>
      </div>
      {open && (
        <ul id="rater-board-rows" className="board-rows">
          {board.rows.map((row) => (
            <RaterRow key={row.carrier} row={row} tiledOn={tiledOn} fillingTabs={fillingTabs} watchingTabs={watchingTabs} act={act} />
          ))}
        </ul>
      )}
      {tiledOn && inbox.count > 0 ? (
        <div id="workspace-inbox" className="workspace-inbox">
          <button type="button" id="workspace-inbox-title" className="board-title inbox-toggle" aria-expanded={inboxOpen} aria-controls="workspace-inbox-list" onClick={toggleInbox}>
            <span>{`Questions across raters (${inbox.count})`}</span>
          </button>
          {inboxOpen ? (
            <ul id="workspace-inbox-list" className="inbox-list">
              {inbox.items.map((item) => <InboxRow key={item.id} item={item} busy={frontBusy || !!fillingTabs[item.tabId]} act={act} />)}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

// Draws the board into `host`, before it returns.
/** @param {Element} host @param {BoardActions} act */
function mountBoard(host, act) {
  const root = createRoot(host);
  flushSync(() => root.render(<RaterBoard act={act} />));
}

export { RaterBoard, livePhaseText, mountBoard, summarySaid, tabSaid };
