import React, { useEffect, useState } from 'react';
import { date, names, Icon } from './results.jsx';
import { Results, Survey } from './review.jsx';

const modes = { offline: 'Offline', live: 'Live AI', replay: 'Replay' };
const toggle = (selection, key) =>
  selection.includes(key) ? selection.filter((x) => x !== key) : [...selection, key];

function Configuration({ state, logos, locked, selection, change, start, busy }) {
  const { groups, carriers, mode } = selection;
  const tests = state.tests.filter((t) => groups.includes(t.group) && carriers.includes(t.carrier));
  const candidates = new Set(tests.filter((t) => t.key).map((t) => t.key));
  const calls = 2 * Math.ceil(candidates.size / state.batchSize);
  const live = mode === 'live';
  const approved = [...candidates].filter((k) => state.library[k]?.action === 'approve').length;
  const disabled = locked || !tests.length || (live && (!state.ready || !calls || calls > state.limit));
  const set = (patch) => change({ ...selection, ...patch });
  return (
    <section className="sheet config">
      <div className="settings">
        <fieldset className="carriers" disabled={locked}>
          <legend className="sr">Test carriers</legend>
          {state.carriers.map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                aria-label={names[k] ?? 'New carrier'}
                checked={carriers.includes(k)}
                onChange={() => set({ carriers: toggle(carriers, k) })}
              />
              {logos[k] ? <img className={k} alt={names[k]} src={logos[k]} /> : <span>New carrier</span>}
            </label>
          ))}
        </fieldset>
        <div className="mode">
          <div role="group" aria-label="Test mode">
            {Object.entries(modes).map(([key, label]) => (
              <button
                key={key}
                disabled={locked}
                aria-pressed={mode === key}
                onClick={() => set({ mode: key })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <button className="primary" disabled={disabled} onClick={start}>
          <Icon name="play" />
          {busy
            ? 'Running…'
            : live
              ? 'Run live test'
              : mode === 'replay'
                ? 'Replay locally'
                : 'Run offline test'}
        </button>
      </div>
      <div className="explain">
        <details>
          <summary>
            Test scenarios · {groups.length} of {Object.keys(state.groups).length}
          </summary>
          <fieldset disabled={locked}>
            <legend className="sr">Scenarios</legend>
            <button onClick={() => set({ groups: groups.length ? [] : Object.keys(state.groups) })}>
              {groups.length ? 'Clear all' : 'Select all'}
            </button>
            {Object.entries(state.groups).map(([id, label]) => (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={groups.includes(id)}
                  onChange={() => set({ groups: toggle(groups, id) })}
                />
                {label}
              </label>
            ))}
          </fieldset>
        </details>
        <span>
          {tests.length} cases · {candidates.size} unique questions beyond exact matching · {approved}{' '}
          approved
        </span>
      </div>
      <p>
        {!tests.length
          ? 'Choose a carrier and at least one applicable scenario.'
          : live
            ? !state.ready
              ? 'No local OpenAI key. Offline tests and replay remain available.'
              : !calls
                ? 'No unresolved questions in this selection. Use Offline.'
                : 'Uses OpenAI credits for up to ' +
                  calls +
                  ' requests. Both APIs classify synthetic questions without customer data.'
            : mode === 'replay'
              ? 'A second synthetic customer uses approved mappings. Rules recalculate each answer locally. No API calls.'
              : 'Compare the current planner, exact labels and catalog wording locally. No API calls.'}
      </p>
      {state.running && (
        <div className="running" role="status">
          <progress max={state.running.total || 1} value={state.running.done} />
          {state.running.total
            ? state.running.done + ' / ' + state.running.total + ' checks'
            : 'Starting comparison…'}
        </div>
      )}
    </section>
  );
}

export function Matching({ Banner, History, logos, api }) {
  const [state, setState] = useState(null);
  const [selection, setSelection] = useState(null);
  const [run, setRun] = useState(null);
  const [history, setHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [section, setSection] = useState('results');
  const [notice, setNotice] = useState('');
  const locked = busy || !!state?.running;
  function show(saved) {
    setRun(saved);
    setSection('results');
    setSelection({ groups: saved.groups, mode: saved.mode, carriers: saved.carriers });
  }
  async function openRun(id) {
    setHistory(false);
    setError('');
    setNotice('');
    setBusy(true);
    try {
      show(await api('matching/' + id));
    } catch {
      setError('Unable to read this saved test.');
    } finally {
      setBusy(false);
    }
  }
  async function load() {
    try {
      const data = await api('matching');
      setState(data);
      setSelection({ groups: Object.keys(data.groups), mode: 'offline', carriers: data.carriers });
      if (data.history.length) await openRun(data.history[0].id);
    } catch {
      setError('Could not load the matching lab. Check the local server.');
    }
  }
  useEffect(() => {
    load();
  }, []);
  useEffect(() => {
    if (!locked) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const { running } = await api('status');
        if (cancelled) return;
        if (!running && !busy) {
          clearInterval(timer);
          await load();
        } else setState((old) => ({ ...old, running }));
      } catch {
        if (!cancelled) setError('Cannot check progress. Reopen history before starting another run.');
      }
    }, 800);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [locked, busy]);
  async function start() {
    if (locked) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api('matching/run', selection);
      show(result);
      setState(await api('matching'));
    } catch (e) {
      setError(e.message + ' Check history before retrying.');
    } finally {
      setBusy(false);
    }
  }
  async function review(rowId, engine, action) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { library } = await api('matching/review', { id: run.id, rowId, engine, action });
      setState((old) => ({ ...old, library }));
      setNotice(
        action === 'remove'
          ? 'Review removed.'
          : 'Review saved on this Mac. Choose Replay to test the second customer.',
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const changed =
    run &&
    (selection.mode !== run.mode ||
      ['groups', 'carriers'].some(
        (k) => selection[k].length !== run[k].length || selection[k].some((x) => !run[k].includes(x)),
      ));
  return (
    <>
      <Banner matching locked={locked || !state} open={() => setHistory(true)} />
      <main className="wrap lab">
        {state && selection && (
          <Configuration {...{ state, logos, selection, locked, busy, start }} change={setSelection} />
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {state && (
          <>
            <nav className="switch" aria-label="Matching reports">
              {Object.entries({
                results: 'Test results',
                library: 'Review library · ' + Object.keys(state.library).length,
                layouts: '8-state layouts',
              }).map(([id, text]) => (
                <button key={id} aria-pressed={section === id} onClick={() => setSection(id)}>
                  {text}
                </button>
              ))}
            </nav>
            {section === 'layouts' ? (
              <Survey api={api} />
            ) : section === 'library' ? (
              <section className="sheet intro">
                <h2>Review library</h2>
                <p>
                  Open the source run to inspect or undo a decision. Only the mapping is reused. No customer
                  answers are stored in this library.
                </p>
                {Object.values(state.library).length === 0 ? (
                  <p>No reviews yet. Expand a changed question in Test results to start.</p>
                ) : (
                  Object.entries(state.library).map(([key, entry]) => (
                    <button
                      className="old"
                      key={key}
                      disabled={locked}
                      onClick={() => openRun(entry.runId)}
                    >
                      <span>
                        {entry.label}
                        <small>
                          {names[entry.carrier] ?? 'New carrier'} · {entry.page} ·{' '}
                          {entry.concept ?? 'Rejected'} · {date(entry.updatedAt)}
                        </small>
                      </span>
                      <Icon name="more" />
                    </button>
                  ))
                )}
              </section>
            ) : (
              <>
                {changed && (
                  <p className="notice">
                    Settings changed. Results still show the saved {modes[run.mode]} run.
                  </p>
                )}
                {notice && (
                  <p className="notice" role="status">
                    {notice}
                  </p>
                )}
                {run ? (
                  <Results
                    key={run.id + '-' + section}
                    {...{ run, state, review, locked }}
                    title={modes[run.mode] + ' · ' + date(run.startedAt)}
                  />
                ) : (
                  <section className="sheet intro">
                    <h2>Can we recognize a changed question?</h2>
                    <p>
                      Start with an offline test. Inspect wrong mappings and agent referrals, then approve a
                      mapping for a second customer.
                    </p>
                    <p>New carrier is a fictional commercial auto form. No test touches a quote.</p>
                  </section>
                )}
              </>
            )}
          </>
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
