import React, { useEffect, useState, useRef } from 'react';
import { allowedTab, origin } from './policy.mjs';
import { parseIntake } from './engine.mjs';
import { pilotRequest } from './browser.mjs';
import { monitor } from './monitor.mjs';
import { Icon, names } from '../web/results.jsx';
import { Rate } from '../web/rate.jsx';
import {
  methods,
  issues,
  outcomes,
  primary,
  threshold,
  scenarioName,
  forReview,
  canRate,
  withRoutes,
  judgment,
  maxBatches,
} from '../pilot/shared.mjs';
import './pilot.css';

const units = { drivers: 'Driver', vehicles: 'Vehicle', trailers: 'Trailer' };
const filters = ['Current step', 'Review', 'All fields', 'Errors', 'Not sent'];
function Field({ original, rate, multi }) {
  const row = withRoutes(original);
  function prediction(k) {
    const r = row.results[k];
    return (
      <div key={k} className="pilotResult">
        <div>
          <strong>{methods[k]}</strong>
          <p className={r.observed === 'different' ? 'diff' : ''}>
            {r.choice ?? outcomes[r.outcome]}
            {r.choice != null && r.outcome === 'confirm' ? ' · Confirm' : ''}
          </p>
          <small>
            {[
              r.concept,
              r.confidence != null ? Math.round(100 * r.confidence) + '% confidence' : '',
              issues[r.issue],
              r.observed === 'different'
                ? 'Differs from form'
                : r.observed === 'same'
                  ? 'Matches form'
                  : '',
              r.via ? 'Uses ' + methods[r.via] : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
        </div>
        {canRate(row, k) && <Rate value={judgment(row, k)} save={(vote) => rate(original, k, vote)} />}
      </div>
    );
  }
  return (
    <article>
      <small>
        {row.page} · Field {row.position + 1}
        {multi.map((key) => ' · ' + units[key] + ' ' + (row.units[key] + 1))}{' '}
        {row.disagree ? ' · Engines differ' : ''}
        {row.observed === 'initial'
          ? ' · Initial selection'
          : row.observed === 'selected'
            ? ' · Selection changed (event)'
            : row.observed === 'changed'
              ? ' · Selection changed'
              : ''}
      </small>
      <h3>{row.label || 'Unreadable field'}</h3>
      {primary.map(prediction)}
      {row.localReason && <p>{row.localReason}</p>}
      <details>
        <summary>Offline alternatives</summary>
        {['raw', 'route', 'hybrid'].map(prediction)}
      </details>
    </article>
  );
}
export function Pilot({ tabId }) {
  const [target, setTarget] = useState(null),
    [ready, setReady] = useState(null),
    [scenario, setScenario] = useState(1);
  const [record, setRecord] = useState(null),
    [active, setActive] = useState({ drivers: 0, vehicles: 0, trailers: 0 });
  const [state, setState] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [filter, setFilter] = useState(filters[0]),
    [count, setCount] = useState(25);
  const input = useRef(null),
    run = useRef(null);
  async function preflight() {
    setError('');
    setReady(null);
    setTarget(null);
    try {
      const tab = await chrome.tabs.get(tabId);
      if (!allowedTab(tab.url)) throw Error();
      const url = new URL(tab.url);
      const carrier =
        url.hostname === 'sales.geico.com'
          ? 'geico'
          : url.hostname.endsWith('.amwinsadmittedplacement.com') ||
              url.hostname === 'amwinsadmittedplacement.com'
            ? 'amwins'
            : 'progressive';
      setTarget({ carrier, origin: url.origin });
    } catch {
      setError('Open a supported quote and click the Luna Preview toolbar icon there.');
      return;
    }
    try {
      const info = await pilotRequest({ op: 'ready' });
      if (!info.ready) throw Error();
      setReady(info);
    } catch {
      setError('Check the AI Fill local server and both API keys, then try again.');
    }
  }
  useEffect(() => {
    preflight();
    const closed = (id) => {
      if (id === tabId) {
        setTarget(null);
        setError('The selected quote tab has closed.');
        run.current?.finish();
      }
    };
    chrome.tabs.onRemoved.addListener(closed);
    return () => chrome.tabs.onRemoved.removeListener(closed);
  }, []);
  async function load(file) {
    if (!file) return;
    setRecord(null);
    setBusy(true);
    setError('');
    setActive({ drivers: 0, vehicles: 0, trailers: 0 });
    try {
      const pdf = await import(/* @vite-ignore */ chrome.runtime.getURL('pdf.min.mjs'));
      pdf.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdf.worker.min.mjs');
      setRecord(await parseIntake(pdf, file));
    } catch {
      setError('Could not read this intake. Choose a fillable TNI commercial auto PDF.');
    } finally {
      setBusy(false);
    }
  }
  async function start() {
    setBusy(true);
    setError('');
    try {
      const tab = await chrome.tabs.get(tabId);
      if (!allowedTab(tab.url) || new URL(tab.url).origin !== target.origin) throw Error();
      const { id } = await pilotRequest({
        op: 'start',
        carrier: target.carrier,
        scenario,
        consent: true,
      });
      run.current = monitor({ ...target, tabId, id, active, record, onChange: setState });
      run.current.start();
    } catch {
      setError('Could not start. Check the quote tab and local server.');
    } finally {
      setBusy(false);
    }
  }
  const multi = Object.keys(units).filter((k) => record?.[k]?.length > 1);
  const ended = state?.ended;
  const rows = state?.all ?? [];
  const review = rows.filter(forReview);
  const shown =
    filter === 'Current step'
      ? (state?.current ?? [])
      : filter === 'Review'
        ? review
        : filter === 'Errors'
          ? rows.filter((row) =>
              primary.some((k) => ['reader', 'error'].includes(row.results[k].outcome)),
            )
          : filter === 'Not sent'
            ? rows.filter((row) => row.results.luna.outcome === 'excluded')
            : rows;
  return (
    <div className="pilot">
      <header>
        <img width="42" height="42" src="logo.png" alt="TNI" />
        <h1>Quote comparison</h1>
        <span>
          <Icon name="shield" />
          Read only
        </span>
      </header>
      <main>
        <section>
          <div className="line">
            <h2>
              {names[target?.carrier] ?? 'Commercial auto'}
              {state ? ' · ' + scenarioName(scenario) : ''}
            </h2>
            <a href={origin + '/#live'} target="_blank" rel="noreferrer">
              Live Testing ↗
            </a>
          </div>
          {error && <p role="alert">{error}</p>}
          {!state && (
            <>
              {error && (
                <button className="link" onClick={preflight}>
                  Check connection
                </button>
              )}
              <p>
                Only the quote tab you opened this window from will be observed. Keep this window open
                while you work.
              </p>
              <div className="units">
                <label>
                  Scenario
                  <select value={scenario} onChange={(e) => setScenario(Number(e.target.value))}>
                    {Array.from({ length: 99 }, (_, i) => (
                      <option key={i} value={i + 1}>
                        {scenarioName(i + 1)}
                      </option>
                    ))}
                  </select>
                </label>
                <input
                  ref={input}
                  hidden
                  type="file"
                  accept=".pdf,application/pdf"
                  onChange={(e) => {
                    load(e.target.files[0]);
                    e.target.value = '';
                  }}
                />
                <button disabled={busy} onClick={() => input.current.click()}>
                  {record ? 'Replace intake PDF' : 'Choose intake PDF'}
                </button>
              </div>
              {record && (
                <p className="stats">
                  Intake ready ·{' '}
                  {Object.keys(units)
                    .map((k) => (record[k]?.length ?? 0) + ' ' + k)
                    .join(' · ')}
                </p>
              )}
              <p className="sub">
                Use the same scenario number for this intake across carriers. Start a new session for
                each customer.
              </p>
            </>
          )}
          {multi.length > 0 && !ended && (
            <>
              <p>
                Pause before switching drivers or vehicles. Select the matching PDF row here, then
                resume.
              </p>
              <div className="units">
                {multi.map((k) => (
                  <label key={k}>
                    {units[k]}
                    <select
                      disabled={busy || (!!state && (!state.paused || state.ending))}
                      value={active[k]}
                      onChange={(e) => {
                        const next = { ...active, [k]: Number(e.target.value) };
                        setActive(next);
                        run.current?.units(next);
                      }}
                    >
                      {record[k].map((_, i) => (
                        <option value={i} key={i}>
                          {i + 1}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </>
          )}
          {!state ? (
            <div className="permit">
              <h3>Existing engine + three paid APIs</h3>
              <p>
                Starting authorizes Luna, OpenAI Decisions and Gemini Decision 2 for this session. Each
                gets the same eligible questions, choices, carrier, step and concept menu. Up to{' '}
                {maxBatches} groups · {maxBatches * 3} requests · 2 hours.
              </p>
              <p>
                The PDF, form selections and URL stay in the browser. Eligible question labels, metrics
                and ratings save on this Mac. No form edits.
              </p>
              <button
                className="primary"
                onClick={start}
                disabled={!record || busy || !ready || !target}
              >
                {busy ? 'Preparing…' : 'Start paid comparison'}
              </button>
              {ready && <small>Keys configured · Gemini and Decisions cutoff {threshold}</small>}
            </div>
          ) : (
            <>
              <p className="stats" role="status">
                {ended
                  ? 'Session saved'
                  : state.ending
                    ? 'Finishing…'
                    : state.paused
                      ? 'Paused'
                      : 'Observing'}{' '}
                · {state.step || 'Looking for fields'}
              </p>
              <div className="pilotTotals">
                {[
                  [rows.length, 'Fields'],
                  [review.length, 'To review'],
                  [state.batches + '/' + maxBatches, 'Groups'],
                  [state.pending, 'In queue'],
                ].map(([n, title]) => (
                  <div key={title}>
                    <b>{n}</b>
                    <small>{title}</small>
                  </div>
                ))}
              </div>
              {state.notice && !ended && <p>{state.notice}</p>}
              {(state.unsaved || state.limit || state.failed) && (
                <p role="alert">
                  {state.unsaved
                    ? 'Local save pending. Check server before closing.'
                    : state.failed
                      ? 'AI calls stopped after a connection failure. Check server.'
                      : 'API limit reached. No more paid calls.'}
                </p>
              )}
              {ended ? (
                <>
                  <p>Review the suggestions before closing. Customer answers are only visible here.</p>
                  <button onClick={() => location.reload()}>Clear intake and reset</button>
                </>
              ) : (
                <>
                  <div className="line">
                    <button onClick={run.current.toggle} disabled={state.ending}>
                      {state.paused ? 'Resume' : 'Pause'}
                    </button>
                    <button className="primary" disabled={state.ending} onClick={run.current.finish}>
                      Finish session
                    </button>
                  </div>
                  <p className="sub">
                    Pause stops new reads and requests. Finish waits for the current group and cancels
                    queued groups. Allow a moment before changing steps.
                  </p>
                </>
              )}
            </>
          )}
        </section>
        {state && (
          <>
            <div className="filters">
              {filters.map((f) => (
                <button
                  className="link"
                  key={f}
                  aria-pressed={filter === f}
                  onClick={() => {
                    setFilter(f);
                    setCount(25);
                  }}
                >
                  {f}
                </button>
              ))}
            </div>
            {shown.length === 0 && <p className="empty">No fields in this view yet.</p>}
            {shown.slice(0, count).map((r) => (
              <Field key={r.number + '-' + r.index} original={r} rate={run.current.vote} multi={multi} />
            ))}
            {shown.length > count && (
              <button onClick={() => setCount(count + 25)}>Show more fields</button>
            )}
          </>
        )}
      </main>
    </div>
  );
}
