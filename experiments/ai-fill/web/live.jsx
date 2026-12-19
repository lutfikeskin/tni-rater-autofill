import React, { useState, useEffect, useRef } from 'react';
import { Icon, names, date } from './results.jsx';
import { engines, reasons, verdicts, outcomes, resultStatus, summarize } from '../live.mjs';
import { CONCEPTS } from '../../../src/concepts.js';

const labels = { ...verdicts, pending: 'Unrated', reader: 'Reader error', absent: 'Not requested' };
const viewLabels = {
  questions: 'Questions',
  pending: 'Approval queue',
  approved: 'Approved',
  dismissed: 'Dismissed',
  conflict: 'Conflicts',
};
const metricLabels = {
  total: 'Fields',
  proposed: 'Proposed',
  ask: 'Ask agent',
  correct: 'Correct',
  wrong: 'Wrong',
  unsure: 'Unsure',
  pending: 'Unrated',
  reader: 'Reader errors',
};
const count = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's');
const judged = (r) => ['correct', 'wrong'].includes(resultStatus(r));
const matched = (row) => judged(row.local) && judged(row.luna);
const emptyFilters = { carrier: '', engine: '', status: '', reason: '', query: '', test: '', step: '' };
const listOf = (tests) =>
  tests.flatMap(({ rows, ...test }) => rows.map((row, index) => ({ ...row, test, index })));

function Scores({ logos, rows, filter }) {
  return (
    <div className="sheet scroller">
      <table className="liveTable" aria-label="Carrier and engine results">
        <thead>
          <tr>
            <th>Carrier</th>
            <th>Engine</th>
            {Object.values(metricLabels).map((title) => (
              <th key={title}>{title}</th>
            ))}
            <th>Accuracy</th>
          </tr>
        </thead>
        <tbody>
          {Object.keys(names).map((carrier) => (
            <React.Fragment key={carrier}>
              {Object.entries(engines).map(([engine, label], i) => {
                const stats = summarize(
                  rows.filter((r) => r.test.carrier === carrier).map((r) => r[engine]),
                );
                return (
                  <tr key={engine}>
                    {i === 0 && (
                      <th rowSpan={2}>
                        <img src={logos[carrier]} className={carrier} alt={names[carrier]} />
                      </th>
                    )}
                    <th className={engine}>{label}</th>
                    {Object.entries(metricLabels).map(([metric, title]) => (
                      <td key={metric}>
                        <button
                          disabled={!stats[metric]}
                          className={'count ' + metric}
                          aria-label={[names[carrier], label, title, stats[metric]].join(' · ')}
                          onClick={() => filter({ carrier, engine, status: metric })}
                        >
                          {stats[metric]}
                        </button>
                      </td>
                    ))}
                    <td>
                      {stats.judged ? (
                        <div className="rate">
                          <strong>{stats.accuracy}%</strong>
                          <span>
                            {stats.correct} / {stats.judged}
                          </span>
                          <progress value={stats.correct} max={stats.judged} />
                        </div>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function matches(result, filters) {
  const { status, reason } = filters;
  if (!result || (reason && reason !== result.vote?.reason)) return false;
  const current = resultStatus(result);
  if (!status || status === 'total') return true;
  if (status === 'judged') return judged(result);
  if (status === 'proposed') return current !== 'reader' && result.outcome !== 'ask';
  if (status === 'ask') return current !== 'reader' && result.outcome === 'ask';
  return current === status;
}
function Select({ name, options, value, change }) {
  return (
    <select aria-label={name} value={value} onChange={(e) => change(e.target.value)}>
      <option value="">{name}</option>
      {Object.entries(options).map(([id, text]) => (
        <option key={id} value={id}>
          {text}
        </option>
      ))}
    </select>
  );
}
function Result({ result }) {
  const status = resultStatus(result);
  const { vote } = result ?? {};
  return (
    <div className="resultCell">
      <strong className={status}>{labels[status]}</strong>
      {result && (
        <span>
          {outcomes[result.outcome]}
          {result.concept && ' · ' + result.concept}
        </span>
      )}
      {vote?.reason && <span>{reasons[vote.reason]}</span>}
      {vote?.correction && <b>→ {vote.correction === 'agent' ? 'Ask agent' : vote.correction}</b>}
    </div>
  );
}
function Fields({ rows, tests, filters, setFilters }) {
  const steps = [...new Set(tests.map((t) => t.page))].sort();
  const select = (field, name, options) => (
    <Select
      {...{ name, options }}
      value={filters[field]}
      change={(v) => setFilters({ ...filters, [field]: v })}
    />
  );
  const fields = rows.filter((row) => {
    const { carrier, page, id } = row.test;
    if (
      (filters.carrier && carrier !== filters.carrier) ||
      (filters.step && page !== filters.step) ||
      (filters.test && id !== filters.test)
    )
      return false;
    const term = filters.query.toLowerCase().trim();
    if (
      term &&
      ![
        row.question?.label,
        row.local.concept,
        row.luna?.concept,
        row.local.vote?.correction,
        row.luna?.vote?.correction,
      ].some((text) => text?.toLowerCase().includes(term))
    )
      return false;
    return (filters.engine ? [filters.engine] : Object.keys(engines)).some((engine) =>
      matches(row[engine], filters),
    );
  });
  return (
    <>
      <div className="liveFilters">
        <input
          type="search"
          placeholder="Question or TNI concept"
          aria-label="Search questions"
          value={filters.query}
          onChange={(e) => setFilters({ ...filters, query: e.target.value })}
        />
        {select('carrier', 'All carriers', names)}
        {select('engine', 'Both engines', engines)}
        {select('status', 'All results', { ...metricLabels, judged: 'Judged' })}
        {select('reason', 'All reasons', reasons)}
        {select('step', 'All steps', Object.fromEntries(steps.map((s) => [s, s])))}
        {select(
          'test',
          'All snapshots',
          Object.fromEntries(
            tests.map((t) => [
              t.id,
              names[t.carrier] + ' · ' + t.page + ' · ' + date(t.createdAt) + ' · ' + t.id.slice(0, 6),
            ]),
          ),
        )}
        <button onClick={() => setFilters(emptyFilters)}>Reset</button>
      </div>
      <p className="caption">
        {count(fields.length, 'field')} · Expand a question for the choices and test details. Customer
        answers stay in the panel.
      </p>
      {!fields.length ? (
        <section className="sheet blank">No questions match this view.</section>
      ) : (
        <div className="sheet scroller">
          <table className="fieldList" aria-label="Saved questions">
            <thead>
              <tr>
                <th>Question</th>
                <th>Existing engine</th>
                <th>Luna</th>
              </tr>
            </thead>
            <tbody>
              {fields.map(({ test, index, question, local, luna, eligible }) => (
                <tr key={test.id + index}>
                  <th>
                    <small>
                      {names[test.carrier]} · {test.page} · Field {index + 1}
                    </small>
                    <details>
                      <summary>{question?.label ?? 'Hidden field'}</summary>
                      {question && (
                        <p>
                          {question.kind} ·{' '}
                          {question.options.map((o) => o ?? '[hidden]').join(' / ') ||
                            'No listed choices'}
                        </p>
                      )}
                      <p>
                        {date(test.createdAt)} · {test.id.slice(0, 6)}
                        {test.partial && ' · Partial scan'}
                      </p>
                      <p>
                        {question
                          ? eligible
                            ? 'Eligible for review'
                            : question.options.includes(null)
                              ? 'Choices hidden · reuse off'
                              : 'Local only'
                          : 'Question and concept withheld'}
                      </p>
                    </details>
                  </th>
                  <td>
                    <Result result={local} />
                  </td>
                  <td>
                    {!luna && question && !eligible && !question.options.includes(null) ? (
                      <span className="muted">Local only</span>
                    ) : (
                      <Result result={luna} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Queue({ items, busy, act, tests }) {
  return (
    <>
      <p className="caption">
        Approval adds a separate preview only for the exact carrier, step, wording, control and choices.
        Each answer is recalculated from the current intake.
      </p>
      {!items.length && <section className="sheet blank">No mappings in this view.</section>}
      {items.map((item) => {
        const { key, carrier, page, question, sources, status } = item;
        return (
          <section key={key} className="mappingReview sheet">
            <div>
              <small>
                {names[carrier]} · {page}
              </small>
              <h3>{question.label}</h3>
              <p>
                {question.kind} ·{' '}
                {question.options.map((o) => o ?? '[hidden]').join(' / ') || 'No listed choices'}
              </p>
              <details>
                <summary>{count(sources.length, 'rating')}</summary>
                {sources.map(({ id, index, engine, vote, original }) => (
                  <p key={id + index + engine}>
                    {date(tests.find((t) => t.id === id).createdAt)} · Field {index + 1} ·{' '}
                    {engines[engine]} · {original ?? 'No mapping'} · {verdicts[vote.verdict]}
                    {vote.reason && ' · ' + reasons[vote.reason]}
                    {vote.correction && ' → ' + vote.correction}
                  </p>
                ))}
              </details>
            </div>
            <div>
              {item.concepts.map((c) => (
                <div key={c}>
                  <strong>{c}</strong>
                  <p>{CONCEPTS[c]}</p>
                </div>
              ))}
            </div>
            <div className="decisions">
              {status === 'conflict' ? (
                <p>Conflicting evidence. Reuse blocked.</p>
              ) : status === 'pending' ? (
                <>
                  <button disabled={busy} className="primary" onClick={() => act(item, 'approved')}>
                    Approve reuse
                  </button>
                  <button disabled={busy} className="ghost" onClick={() => act(item, 'dismissed')}>
                    Dismiss
                  </button>
                </>
              ) : (
                <button disabled={busy} className="ghost" onClick={() => act(item, 'pending')}>
                  {status === 'approved' ? 'Revoke approval' : 'Return to queue'}
                </button>
              )}
            </div>
          </section>
        );
      })}
    </>
  );
}

export function LiveTesting({ Banner, logos, api }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState('questions');
  const [filters, setFilters] = useState(emptyFilters);
  const [paired, setPaired] = useState(false);
  const list = useRef(null);
  const epoch = useRef(0);
  async function refresh() {
    const seq = ++epoch.current;
    try {
      const next = await api('live');
      if (seq === epoch.current) {
        setData(next);
        setError('');
      }
    } catch {
      if (seq === epoch.current)
        setError('Could not load saved tests. Check the AI Fill server and refresh.');
    }
  }
  useEffect(() => {
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      epoch.current++;
      window.removeEventListener('focus', refresh);
    };
  }, []);
  async function act({ key, token }, status) {
    setBusy(true);
    try {
      await api('live/decision', { key, token, status });
      await refresh();
    } catch (e) {
      setError(e.message || 'Could not save the decision. Refresh and try again.');
    } finally {
      setBusy(false);
    }
  }
  const { tests = [], items = [] } = data ?? {};
  const issues = tests.filter((t) => t.partial || !t.rows.length);
  const all = listOf(tests);
  const pairs = all.filter(matched);
  const rows = paired ? pairs : all;
  function filter(selection) {
    setView('questions');
    setFilters({ ...emptyFilters, ...selection });
    list.current?.scrollIntoView({ block: 'start' });
  }
  return (
    <>
      <Banner live locked={busy} open={refresh} />
      <main className="wrap lab live">
        <div className="heading">
          <h2>Manual tests</h2>
          <a href="#live">Quote comparisons</a>
          {data && (
            <span>
              {count(tests.length, 'saved snapshot')} · {count(all.length, 'field')} ·{' '}
              {count(all.filter((r) => r.luna).length, 'Luna result')}
            </span>
          )}
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {!data && !error && <p>Loading tests…</p>}
        {data && (
          <>
            {!!issues.length && (
              <details className="sheet blank">
                <summary>Empty or partial scans · {issues.length}</summary>
                {issues.map((t) => (
                  <p key={t.id}>
                    {names[t.carrier]} · {t.page} · {date(t.createdAt)} ·{' '}
                    {t.rows.length ? 'Partial scan' : 'No visible fields'}
                  </p>
                ))}
              </details>
            )}
            {tests.length === 0 && (
              <section className="sheet blank introLive">
                <Icon name="shield" />
                <div>
                  <h3>Save your first test from Luna Preview</h3>
                  <p>
                    Choose an intake PDF and read a quote page. In the panel, select{' '}
                    <b>Review &amp; save test</b>, check the questions and save on this Mac. Ratings
                    appear here after you refresh.
                  </p>
                </div>
              </section>
            )}
            <div className="compareScope">
              <div role="group" aria-label="Score scope">
                <button
                  aria-pressed={!paired}
                  onClick={() => {
                    setPaired(false);
                    setFilters(emptyFilters);
                  }}
                >
                  All fields
                </button>
                <button
                  aria-pressed={paired}
                  onClick={() => {
                    setPaired(true);
                    setFilters(emptyFilters);
                  }}
                >
                  Both judged · {pairs.length}
                </button>
              </div>
              <span>
                {paired
                  ? 'Same questions with a correct or wrong rating for each engine.'
                  : 'Luna covers only the questions you sent. Select a count to inspect those results.'}
              </span>
            </div>
            <Scores {...{ logos, rows, filter }} />
            <p className="caption">
              Accuracy = correct ÷ (correct + wrong), including judged deferrals. Reader errors, unrated
              fields and unsure ratings are excluded.
            </p>
            <div className="switch" ref={list}>
              {Object.entries(viewLabels).map(([id, title]) => (
                <button key={id} aria-pressed={view === id} onClick={() => setView(id)}>
                  {title} ·{' '}
                  {id === 'questions' ? rows.length : items.filter((i) => i.status === id).length}
                </button>
              ))}
            </div>
            {view === 'questions' ? (
              <Fields {...{ rows, tests, filters, setFilters }} />
            ) : (
              <Queue items={items.filter((i) => i.status === view)} {...{ busy, act, tests }} />
            )}
          </>
        )}
      </main>
    </>
  );
}
