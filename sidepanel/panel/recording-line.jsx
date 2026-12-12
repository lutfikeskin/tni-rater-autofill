import { useState } from 'react';
import { flushSync } from 'react-dom';
import { useStore } from 'zustand';
import { panelStore } from './state-store.js';
import { createRoot } from './panel-root.jsx';

// The footer's "Recording usage": while an intake is loaded, except on a practice page (render,
// renderSite, renderUsage say it: state.recordingLine).
// `act`: the developer recording's (devrec: note(text), stop), whose pill shows here while one runs,
// or null where it isn't offered.
function RecordingLine({ act = null }) {
  const on = useStore(panelStore, (s) => !!s.recordingLine);
  return (
    <>
      <span
        id="recording"
        className="recording"
        title="Usage is recorded, never client information. See Settings."
        hidden={!on}
      >
        <span className="rec-dot">●</span> Recording usage
      </span>
      {act ? <DevRecordingPill act={act} /> : null}
    </>
  );
}

// While a developer recording runs: its time and events, Note (a one-line box here, so a note
// doesn't mean leaving the quote for Settings) and Stop and save (REC-17).
function DevRecordingPill({ act }) {
  const devrec = useStore(panelStore, (s) => s.devrec);
  const [noting, setNoting] = useState(false);
  const [text, setText] = useState('');
  if (!devrec?.on || !devrec.pill) return null;
  const send = () => {
    if (act.note(text)) setText('');
    setNoting(false);
  };
  return (
    // A group, not a live region: its time changes every second, and a screen reader would read it
    // out each time. The recording's start and stop are said by #devrec-status (review of PR #471).
    <span id="devrec-pill" className="devrec-pill" role="group" aria-label="Developer recording">
      <span className="rec-dot devrec-dot" aria-hidden="true">
        ●
      </span>
      <span id="devrec-pill-text">Developer recording {devrec.pill}</span>
      {noting ? (
        <input
          id="devrec-pill-note"
          type="text"
          maxLength={200}
          autoFocus
          placeholder="What's wrong here"
          aria-label="Note for the recording"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') send();
            if (e.key === 'Escape') setNoting(false);
          }}
        />
      ) : (
        <button
          type="button"
          id="devrec-pill-noting"
          className="link small"
          onClick={() => setNoting(true)}
        >
          Note
        </button>
      )}
      {noting ? (
        <button type="button" id="devrec-pill-add" className="link small" onClick={send}>
          Add
        </button>
      ) : null}
      <button type="button" id="devrec-pill-stop" className="link small" onClick={() => act.stop()}>
        Stop
      </button>
    </span>
  );
}

// Draws the footer's Recording usage line (and the developer recording's pill) into #recording-root,
// before it returns.
function mountRecordingLine(host, act = null) {
  const root = createRoot(host);
  flushSync(() => root.render(<RecordingLine act={act} />));
}

export { RecordingLine, mountRecordingLine };
