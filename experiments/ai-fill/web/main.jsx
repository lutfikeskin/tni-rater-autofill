import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Icon, names, date, Questions, Summary } from './results.jsx';
import tni from '../../../sidepanel/logo.png';
import progressive from '../../../sidepanel/assets/raters/progressive.svg';
import geico from '../../../sidepanel/assets/raters/geico.gif';
import amwins from '../../../sidepanel/assets/raters/amwins.svg';
import '../../../sidepanel/styles/tokens.css';
import './style.css';
import { Matching } from './matching.jsx';
import './matching.css';
import { LiveTesting } from './live.jsx';
import './live.css';
import { PilotDashboard } from './pilot.jsx';

const logos = { progressive, geico, amwins };
const modes = {
  both: 'Both',
  mapped: 'Mapped',
  blind: 'Blind',
  offline: 'Offline',
  live: 'Live AI',
  replay: 'Replay',
};

async function api(path, selection) {
  const res = await fetch(
    '/api/' + path,
    selection && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(selection),
    },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

function History({ history, selected, openRun, close }) {
  const modal = useRef(null);
  useEffect(() => {
    modal.current.showModal();
  }, []);
  return (
    <dialog
      ref={modal}
      aria-label="Run history"
      onCancel={close}
      onClick={(event) => {
        if (event.target === modal.current) close();
      }}
    >
      <div>
        <div className="heading">
          <h2>Run history</h2>
          <button className="close" aria-label="Close history" onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        <p>Saved on this Mac. Opening a run uses no credits.</p>
        {history.length ? (
          history.map((h) => (
            <button
              className="old"
              key={h.id}
              aria-current={selected === h.id}
              onClick={() => openRun(h.id)}
            >
              <span>
                <strong>{date(h.startedAt)}</strong>
                <small>{h.carriers.map((c) => names[c] ?? 'New carrier').join(', ')}</small>
                <small>
                  {modes[h.mode]} · {h.questions} questions
                  {h.retried && ' · Includes one retry'}
                  {h.readerErrors > 0 && ` · ${h.readerErrors} reader errors`}
                  {h.engineErrors && ' · Engine errors'}
                  {h.readerErrors == null && h.hasErrors && ' · Errors'}
                </small>
              </span>
              <Icon name="more" />
            </button>
          ))
        ) : (
          <p>No saved runs yet.</p>
        )}
      </div>
    </dialog>
  );
}

function Banner({ matching = false, live = false, locked, open }) {
  return (
    <header>
      <div className="wrap">
        <img className="logo" src={tni} alt="Truckers National" />
        <h1>AI Fill</h1>
        <span className="subtitle">Commercial auto comparison</span>
        <span className="readonly">
          <Icon name="shield" />
          Read only
        </span>
        <button className="ghost" disabled={locked} onClick={open}>
          <Icon name="history" />
          {live ? 'Refresh' : 'Run history'}
        </button>
      </div>
      <nav className="wrap experiments" aria-label="Experiments">
        <a href="#answers" aria-current={!matching && !live ? 'page' : undefined}>
          Answer comparison
        </a>
        <a href="#matching" aria-current={matching ? 'page' : undefined}>
          Field matching
        </a>
        <a href="#live" aria-current={live ? 'page' : undefined}>
          Live Testing
        </a>
      </nav>
    </header>
  );
}

function Answers() {
  const [state, setState] = useState(null);
  const [history, setHistory] = useState(false);
  const [run, setRun] = useState(null);
  const [carriers, setCarriers] = useState(Object.keys(names));
  const [mode, setMode] = useState('both');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(null);
  const [busy, setBusy] = useState(false);
  const locked = busy || !!progress;

  async function load() {
    try {
      const data = await api('state');
      setState(data);
      setProgress(data.running);
      if (data.history.length) await openRun(data.history[0].id);
    } catch {
      setError('Cannot load AI Fill. Check that the local app is running.');
    }
  }
  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!locked) return;
    let stopped = false;
    const timer = setInterval(async () => {
      try {
        const { running } = await api('status');
        if (stopped) return;
        if (running) setProgress(running);
        else if (!busy) {
          clearInterval(timer);
          await load();
        }
      } catch {
        if (!stopped && !busy) setProgress(null);
      }
    }, 650);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [locked, busy]);

  async function openRun(id) {
    setHistory(false);
    setError('');
    try {
      const saved = await api('history/' + id);
      setRun(saved);
      setCarriers(saved.carriers);
      setMode(saved.mode);
    } catch {
      setError('Could not open this run.');
    }
  }
  async function start() {
    if (locked || !carriers.length || !state?.ready) return;
    setBusy(true);
    setProgress({ done: 0, total: 0 });
    setError('');
    try {
      const result = await api('run', { carriers, mode });
      setRun(result);
      const info = await api('state');
      setState(info);
    } catch (e) {
      setError(e.message + ' Check Run history before retrying.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  const preview = state?.preview.filter((q) => carriers.includes(q.carrier)) ?? [];
  const changed =
    run &&
    (run.mode !== mode ||
      run.carriers.length !== carriers.length ||
      carriers.some((c) => !run.carriers.includes(c)));
  return (
    <>
      <Banner locked={locked || !state} open={() => setHistory(true)} />
      <main className="wrap">
        <div className="sheet config">
          <div className="settings">
            <fieldset className="carriers" disabled={locked}>
              <legend className="sr">Carriers</legend>
              {Object.entries(logos).map(([id, logo]) => (
                <label key={id}>
                  <input
                    type="checkbox"
                    checked={carriers.includes(id)}
                    aria-label={names[id]}
                    onChange={(e) =>
                      setCarriers(
                        e.target.checked ? [...carriers, id] : carriers.filter((c) => c !== id),
                      )
                    }
                  />
                  <img src={logo} alt={names[id]} className={id} />
                </label>
              ))}
            </fieldset>
            <div className="mode">
              Mode
              <div role="group" aria-label="Comparison mode">
                {Object.entries(modes).map(([id, label]) => (
                  <button
                    disabled={locked}
                    aria-pressed={mode === id}
                    key={id}
                    onClick={() => setMode(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <button
              className="primary"
              disabled={!state?.ready || !carriers.length || locked}
              onClick={start}
            >
              <Icon name="play" />
              {locked ? 'Running…' : 'Run comparison'}
            </button>
          </div>
          <p>Synthetic cases only. Live runs use OpenAI credits.</p>
          {locked && (
            <div role="status" className="running">
              <progress max={progress?.total || 1} value={progress?.total ? progress.done : undefined} />
              {progress?.total
                ? names[progress.carrier] +
                  ' · ' +
                  progress.done +
                  ' of ' +
                  progress.total +
                  ' page checks'
                : 'Starting comparison…'}
            </div>
          )}
          {!carriers.length && <p role="status">Select at least one carrier.</p>}
          {state && !state.ready && (
            <p className="error">
              The local server could not find an OpenAI key. You can still review saved runs.
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {changed && (
            <p>The results below are from the previous selection. Your changes apply to the next run.</p>
          )}
        </div>
        {run && <Summary run={run} />}
        {state && (
          <Questions
            key={run?.id ?? carriers.join()}
            rows={run?.rows ?? preview}
            engines={run?.engines}
          />
        )}
      </main>
      {history && (
        <History
          history={state.history}
          selected={run?.id}
          openRun={openRun}
          close={() => setHistory(false)}
        />
      )}
    </>
  );
}

function App() {
  const [view, setView] = useState(window.location.hash);
  useEffect(() => {
    const navigate = () => setView(window.location.hash);
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  if (view === '#live') return <PilotDashboard {...{ Banner, logos, api }} />;
  if (view === '#manual') return <LiveTesting {...{ Banner, logos, api }} />;
  return view === '#matching' ? <Matching {...{ Banner, History, logos, api }} /> : <Answers />;
}
createRoot(document.querySelector('#root')).render(<App />);
