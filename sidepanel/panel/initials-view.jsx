// The agent's initials, asked where they are needed: a PDF was chosen and none are set (Settings →
// You, or the organization's policy), so nothing loads until they are given. A dialog over the panel
// (role="dialog", aria-modal) with the PDF's name, the initials' box focused, Enter or "Save and
// load" to give them, Cancel or Escape to go back to where the agent was (the PDF is forgotten).
// Drawn from state.initialsAsk ({ fileName, note }); what its buttons do is the panel's (`act`,
// wired in sidepanel.js). One part of the panel; sidepanel.js mounts it (mountInitials).
import { useRef } from 'react';
import { createRoot } from './panel-root.jsx';
import { flushSync } from 'react-dom';
import { useStore } from 'zustand';
import { panelStore } from './state-store.js';
import { useAnnounce } from './announce.js';

// `act`: give(value) with the box's words, cancel().
function Initials({ act }) {
  const ask = useStore(panelStore, (s) => s.initialsAsk);
  const box = useRef(null);
  const noteLine = useRef(null);
  useAnnounce(ask?.note, noteLine);
  if (!ask) return null;
  return (
    <>
      <div id="initials-scrim" className="sheet-scrim" onClick={() => act.cancel()} />
      <form className="sheet-panel initials-panel" role="dialog" aria-modal="true" aria-labelledby="initials-title" aria-describedby="initials-text"
        onSubmit={(e) => { e.preventDefault(); act.give(box.current?.value ?? ''); }}>
        <div className="sheet-head">
          <div className="grow">
            <h2 id="initials-title">Your initials</h2>
          </div>
        </div>
        <div className="drawer-body initials-body">
          <p id="initials-text">{`Type your initials so your quotes count as yours. ${ask.fileName ? `Then ${ask.fileName} loads.` : 'Then your PDF loads.'}`}</p>
          <label className="field-stack" htmlFor="initials-box">Initials
            <input ref={box} id="initials-box" type="text" maxLength={6} autoComplete="off" placeholder="e.g. JK" aria-describedby="initials-note" />
          </label>
          <p id="initials-note" ref={noteLine} className="small" hidden={!ask.note}>{ask.note ?? ''}</p>
        </div>
        <div className="sheet-foot">
          <button type="submit" id="initials-save" className="primary small-btn">Save and load</button>
          <button type="button" id="initials-cancel" className="ghost small-btn" onClick={() => act.cancel()}>Cancel</button>
        </div>
      </form>
    </>
  );
}

// Draws the question into #initials-view, before it returns.
function mountInitials(host, act) {
  const root = createRoot(host);
  flushSync(() => root.render(<Initials act={act} />));
}

export { Initials, mountInitials };
