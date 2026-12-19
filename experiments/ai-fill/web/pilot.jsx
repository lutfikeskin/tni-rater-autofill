import React, { useEffect, useRef, useState } from 'react';
import { Icon, names, date } from './results.jsx';
import { Rate } from './rate.jsx';
import {
  methods,
  primary,
  providers,
  votes,
  feedback,
  issues,
  outcomes,
  canRate,
  judgment,
  scenarioName,
  threshold,
} from '../pilot/shared.mjs';
import { analyze, concern, report } from '../pilot/report.mjs';
import './pilot.css';

const ms = (v) => (v == null ? '—' : v + ' ms');
const usd = (v) => '$' + v.toFixed(6);
const price = (m) => (m.count === m.unpriced ? '—' : usd(m.cost) + (m.unpriced ? ' + ?' : ''));
const options = (o) =>
  Object.entries(o).map(([k, v]) => (
    <option key={k} value={k}>
      {v}
    </option>
  ));
const metrics = {
  proposed: 'Proposed',
  ask: 'Ask agent',
  correct: 'Correct',
  wrong: 'Wrong',
  unsure: 'Unsure',
  unrated: 'Unrated',
  different: 'Form differs',
  error: 'API error',
  reader: 'Reader',
  excluded: 'Not sent',
  waiting: 'Pending',
};
const reset = { key: '', step: '', status: '', text: '', cause: '' };
const rootCause = (key) =>
  feedback[key] ??
  issues[key] ??
  { selection: 'Form selection differs', split: 'Engines disagree' }[key];
const source = (k) => methods[k] ?? (k === 'all' ? 'Across engines' : 'Eligibility');
function download(runs, scope) {
  const blob = new Blob([JSON.stringify(report(runs, scope), null, 2)], { type: 'application/json' });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = 'tni-quote-comparison.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 30000);
}
function RequestLog({ runs }) {
  return (
    <details className="pilotNote" id="requestLog">
      <summary>Session logs, reader gaps & API failures</summary>
      {runs.map((r) => (
        <div key={r.id}>
          <p>
            <b>
              {scenarioName(r.scenario)} · {names[r.carrier]} · {date(r.startedAt)}
            </b>{' '}
            · {r.phase} · {r.pages.length} scans · {r.readFailures} read pauses
          </p>
          {r.pages
            .filter((p) => p.partial || !p.rows.length || p.page === 'Unconfirmed step')
            .map((p) => (
              <p key={p.number} className="warn">
                Scan {p.number + 1} · {p.page}
                {p.partial ? ' · Inaccessible frames' : ''}
                {!p.rows.length ? ' · No readable fields' : ''}
              </p>
            ))}
          {r.groups.length > 0 && (
            <div className="sheet scroller">
              <table>
                <thead>
                  <tr>
                    <th>Group</th>
                    <th>Step</th>
                    <th>Questions</th>
                    {providers.map((k) => (
                      <th key={k}>{methods[k]}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {r.groups.map((g) => (
                    <tr key={g.number}>
                      <th>{g.number + 1}</th>
                      <td>{g.page}</td>
                      <td>{g.labels.length}</td>
                      {providers.map((k) => {
                        const s = g.samples?.[k];
                        return (
                          <td key={k} className={s?.error ? 'bad' : ''}>
                            {s ? (
                              <>
                                {issues[s.error] ?? 'OK'} · {ms(s.ms)}
                                <small>
                                  {s.status ? 'HTTP ' + s.status : 'No status'} ·{' '}
                                  {s.cost == null ? 'Unpriced' : usd(s.cost)}
                                </small>
                              </>
                            ) : (
                              'Incomplete'
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ))}
    </details>
  );
}
function Performance({ stats, focus }) {
  const { samples, scores, diagnostics: d, routing, simulation } = stats;
  return (
    <>
      <div className="heading">
        <h2>Engine results</h2>
        <span>Accuracy uses Correct and Wrong ratings only</span>
      </div>
      <div className="sheet scroller">
        <table aria-label="Engine results">
          <thead>
            <tr>
              <th>Engine</th>
              <th>Accuracy</th>
              {Object.values(metrics).map((label) => (
                <th key={label}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Object.entries(methods).map(([key, name]) => {
              const s = scores[key];
              return (
                <tr key={key} className={primary.includes(key) ? '' : 'replayRow'}>
                  <th>
                    {name}
                    {routing[key] && <small>Offline</small>}
                  </th>
                  <td>
                    <strong>{s.accuracy == null ? '—' : s.accuracy + '%'}</strong>
                    <small>{s.judged} rated</small>
                  </td>
                  {Object.keys(metrics).map((f) => (
                    <td key={f}>
                      <button
                        disabled={!s[f]}
                        className={'meter ' + f}
                        aria-label={name + ' · ' + metrics[f] + ' · ' + s[f]}
                        onClick={() => focus({ key, status: f })}
                      >
                        {s[f]}
                      </button>
                      {f === 'different' && s.selectedDifferent > 0 && (
                        <small>{s.selectedDifferent} after event</small>
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="fine">
        Form differences include defaults. {d.initial} initial selections, {d.selected} change events and{' '}
        {d.changed} other changes observed. {d.split} fields have competing mappings or answers. Reader
        failures and unavailable results stay outside accuracy.
      </div>
      <details className="pilotNote">
        <summary>How matching and offline scoring work</summary>
        <p>
          All three APIs map the same questions to TNI concepts. The local planner applies the PDF and
          TNI rules. Decisions and Gemini use a {threshold} confidence cutoff. A missing or ambiguous
          match goes to the agent.
        </p>
        <p>
          Unfiltered Gemini uses the original pick. Gemini → Luna uses Luna for low confidence, errors
          and deferrals. The last route keeps a decisive existing answer first. Each replay inherits its
          source rating when the suggestion is identical. No extra calls or measured production latency
          for these simulations.
        </p>
        {Object.entries(routing).map(([k, v]) => (
          <p key={k}>
            <b>{methods[k]}</b> ·{' '}
            {Object.entries(v)
              .map(([key, n]) => methods[key] + ' × ' + n)
              .join(' · ') || 'No results'}
          </p>
        ))}
      </details>
      <div className="heading">
        <h2>Time & cost</h2>
        <span>All scans and requests in selected sessions</span>
      </div>
      <div className="sheet scroller">
        <table aria-label="Time and cost">
          <thead>
            <tr>
              <th>Stage</th>
              <th>Samples</th>
              <th>Median</th>
              <th>P95</th>
              <th>Failed</th>
              <th>Incomplete</th>
              <th>Tokens in / out</th>
              <th>Estimated USD</th>
              <th>Unpriced</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries({ read: d.read, local: d.local, ...samples }).map(([k, s]) => {
              const paid = providers.includes(k);
              return (
                <tr key={k}>
                  <th>
                    {methods[k] ?? 'Read page'}
                    <small>{paid ? 'Per group' : 'Per new scan'}</small>
                  </th>
                  <td>{s.count}</td>
                  <td>{ms(s.median)}</td>
                  <td>{ms(s.p95)}</td>
                  <td>{paid ? s.failed : '—'}</td>
                  <td>{s.missing}</td>
                  <td>{paid && s.count > s.unpriced ? s.tokensIn + ' / ' + s.tokensOut : '—'}</td>
                  <td>{paid ? price(s) : 'Local'}</td>
                  <td>{s.unpriced}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="fine">
        One group covers up to eight distinct questions per API. Estimates use recorded tokens and
        project rates. Unknown charges are excluded. Read time includes tab access. {d.partial} partial
        scans · {d.empty} empty scans · {d.interruptions} read pauses.
      </p>
      <details className="pilotNote">
        <summary>Offline cost and time estimates</summary>
        <p>
          For each recorded group, count a full API call if any field needs it. Sum sequential API times,
          using zero for groups handled locally. These estimates omit local computation, queue time and
          groups without linked results.
        </p>
        <div className="sheet scroller">
          <table aria-label="Offline estimates">
            <thead>
              <tr>
                <th>Alternative</th>
                <th>Groups</th>
                <th>Calls</th>
                <th>Median / group</th>
                <th>P95 / group</th>
                <th>Estimated USD</th>
                <th>Unpriced</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(simulation).map(([k, s]) => (
                <tr key={k}>
                  <th>{methods[k]}</th>
                  <td>{s.groups}</td>
                  <td>{s.count}</td>
                  <td>{ms(s.median)}</td>
                  <td>{ms(s.p95)}</td>
                  <td>{s.groups && !s.count ? 'Local' : price(s)}</td>
                  <td>{s.unpriced}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

function Detail({ row, save }) {
  return (
    <div className="detailGrid">
      {Object.entries(methods).map(([k, name]) => {
        const r = row.results[k],
          sample = row.samples?.[k],
          v = judgment(row, k);
        return (
          <div key={k}>
            <b>{name}</b>
            <p>
              {outcomes[r.outcome]}
              {r.concept ? ' · ' + r.concept : ''}
              {r.confidence != null ? ' · ' + (r.confidence * 100).toFixed(1) + '%' : ''}
            </p>
            <small>
              {[
                issues[r.issue],
                r.observed === 'same'
                  ? 'Matches selection'
                  : r.observed === 'different'
                    ? 'Differs from selection'
                    : '',
                r.via ? 'Uses ' + methods[r.via] : '',
                sample?.model,
                sample && ms(sample.ms),
                sample?.status ? 'HTTP ' + sample.status : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
            {canRate(row, k) ? (
              <Rate value={v} save={(vote) => save(row, k, vote)} />
            ) : (
              v && <p>{votes[v.verdict]}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
function Questions({ rows, filters, change, save }) {
  const [limit, setLimit] = useState(25);
  const { key, status, step, text, cause } = filters;
  const visible = rows.filter(
    (row) =>
      (!step || row.page === step) &&
      (!text ||
        [row.label, ...Object.values(row.results).map((r) => r.concept)]
          .join(' ')
          .toLowerCase()
          .includes(text.toLowerCase())) &&
      (key ? [key] : Object.keys(methods)).some(
        (k) =>
          concern(row, k, status) &&
          (!cause || row.results[k].issue === cause || judgment(row, k)?.reason === cause),
      ),
  );
  const set = (k, v) => {
    setLimit(25);
    change({ ...filters, [k]: v });
  };
  return (
    <div id="pilotQuestions">
      <div className="heading">
        <h2>Question review</h2>
        <span>
          {visible.length} of {rows.length} fields
        </span>
      </div>
      <div className="pilotFilters">
        <select aria-label="Engine" value={key} onChange={(e) => set('key', e.target.value)}>
          <option value="">All engines</option>
          {options(methods)}
        </select>
        <select aria-label="Step" value={step} onChange={(e) => set('step', e.target.value)}>
          <option value="">All steps</option>
          {[...new Set(rows.map((r) => r.page))].map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <select aria-label="Result" value={status} onChange={(e) => set('status', e.target.value)}>
          <option value="">All results</option>
          {options({
            review: 'Disagreements',
            split: 'Engines differ',
            selected: 'Selection event differs',
            changed: 'Other change differs',
            ...metrics,
          })}
        </select>
        <select aria-label="Cause" value={cause} onChange={(e) => set('cause', e.target.value)}>
          <option value="">All reasons</option>
          {options({ ...issues, ...feedback })}
        </select>
        <input
          placeholder="Question or concept"
          aria-label="Question or concept"
          value={text}
          onChange={(e) => set('text', e.target.value)}
        />
        <button className="ghost" onClick={() => change(reset)}>
          Clear filters
        </button>
      </div>
      <p className="fine">
        Open a field to rate each engine. Customer answers appear only in the test window. Rate while you
        can verify them.
      </p>
      <div className="sheet questionBook">
        {visible.slice(0, limit).map((row) => (
          <details key={row.id + '-' + row.number + '-' + row.index}>
            <summary>
              <div>
                <small>
                  {scenarioName(row.scenario)} · {names[row.carrier]} · {row.page} · {row.number + 1}.
                  {row.index + 1} · {row.kind}
                </small>
                <strong>{row.label || 'Local field · label withheld'}</strong>
                <small>
                  {row.observed === 'initial'
                    ? 'Initial selection'
                    : row.observed === 'selected'
                      ? 'Selection changed (event)'
                      : row.observed === 'changed'
                        ? 'Selection changed'
                        : 'No observed selection'}
                  {row.disagree ? ' · Engines differ' : ''}
                </small>
              </div>
              {primary.map((k) => {
                const r = row.results[k],
                  v = judgment(row, k);
                return (
                  <div
                    key={k}
                    className={
                      v?.verdict === 'wrong' || r.outcome === 'error'
                        ? 'bad'
                        : r.observed === 'different'
                          ? 'warn'
                          : ''
                    }
                  >
                    <small>{methods[k]}</small>
                    {v ? votes[v.verdict] : outcomes[r.outcome]}
                    {r.observed === 'different' ? ' · Differs' : ''}
                  </div>
                );
              })}
              <Icon name="more" />
            </summary>
            <Detail row={row} save={save} />
          </details>
        ))}
        {!visible.length && <p>No questions match these filters.</p>}
      </div>
      {visible.length > limit && (
        <button className="ghost" onClick={() => setLimit(limit + 25)}>
          Show more fields
        </button>
      )}
    </div>
  );
}

export function PilotDashboard({ Banner, logos, api }) {
  const [data, setData] = useState(null),
    [error, setError] = useState(''),
    epoch = useRef(0);
  const [scenario, setScenario] = useState(''),
    [carrier, setCarrier] = useState(''),
    [session, setSession] = useState(''),
    [scope, setScope] = useState('all');
  const [filters, setFilters] = useState(reset),
    [more, setMore] = useState(false);
  async function refresh() {
    const n = ++epoch.current;
    try {
      const d = await api('pilot');
      if (epoch.current === n) {
        setData(d);
        setError('');
      }
    } catch {
      if (epoch.current === n) setError('Cannot refresh. Check the AI Fill server.');
    }
  }
  useEffect(() => {
    refresh();
    const timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, 5000);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(timer);
      epoch.current++;
      window.removeEventListener('focus', refresh);
    };
  }, []);
  async function save({ id, number, index }, engine, vote) {
    await api('pilot/vote', { id, number, index, engine, vote });
    await refresh();
  }
  const all = data?.runs ?? [];
  const subset = all.filter(
    (r) => (!scenario || r.scenario === Number(scenario)) && (!carrier || r.carrier === carrier),
  );
  const runs = subset.filter((r) => !session || r.id === session);
  const stats = analyze(runs, scope);
  const { rows, diagnostics: d, samples, problems } = stats;
  const spend = Object.values(samples).reduce((n, s) => n + s.cost, 0);
  const unpriced = Object.values(samples).reduce((n, s) => n + s.unpriced, 0);
  function focus(f) {
    setFilters({ ...reset, ...f });
    document.getElementById('pilotQuestions')?.scrollIntoView({ block: 'start' });
  }
  return (
    <>
      <Banner live open={refresh} locked={false} />
      <main className="wrap pilotDash">
        <div className="heading">
          <h2>Live Testing</h2>
          <a href="#manual">Manual tests & approval queue ↗</a>
        </div>
        {error && <p role="alert">{error}</p>}
        {!data && !error && <p>Loading sessions…</p>}
        {data && !all.length && (
          <div className="sheet startTest">
            <Icon name="shield" />
            <div>
              <h2>Compare a quote as you work</h2>
              <p>
                Open a commercial auto quote and click the TNI Luna Preview toolbar icon. Pick a scenario
                number and intake PDF, then start the paid comparison in its separate window.
              </p>
              <div>
                {Object.entries(logos).map(([k, url]) => (
                  <img key={k} src={url} alt={names[k]} />
                ))}
              </div>
              <p>
                The existing engine, Luna, OpenAI Decisions and Gemini Decision 2 will appear here. Three
                offline alternatives reuse the same results. This dashboard refreshes automatically.
              </p>
            </div>
          </div>
        )}
        {!!all.length && (
          <>
            <section className="sheet pilotBar">
              <div className="pilotFilters">
                <select
                  aria-label="Scenario"
                  value={scenario}
                  onChange={(e) => {
                    setScenario(e.target.value);
                    setSession('');
                    setFilters(reset);
                  }}
                >
                  <option value="">All scenarios</option>
                  {[...new Set(all.map((r) => r.scenario))]
                    .sort((a, b) => a - b)
                    .map((n) => (
                      <option key={n} value={n}>
                        {scenarioName(n)}
                      </option>
                    ))}
                </select>
                <select
                  aria-label="Carrier"
                  value={carrier}
                  onChange={(e) => {
                    setCarrier(e.target.value);
                    setSession('');
                    setFilters(reset);
                  }}
                >
                  <option value="">All carriers</option>
                  {options(names)}
                </select>
                <select
                  aria-label="Session"
                  value={session}
                  onChange={(e) => {
                    setSession(e.target.value);
                    setFilters(reset);
                  }}
                >
                  <option value="">All sessions ({subset.length})</option>
                  {subset.map((r) => (
                    <option key={r.id} value={r.id}>
                      {scenarioName(r.scenario)} · {names[r.carrier]} · {date(r.startedAt)} · {r.phase}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Field scope"
                  value={scope}
                  onChange={(e) => {
                    setScope(e.target.value);
                    setFilters(reset);
                  }}
                >
                  {options({ all: 'All fields', sent: 'Sent to all APIs', rated: 'All four rated' })}
                </select>
                <button
                  className="primary"
                  disabled={!runs.length}
                  onClick={() => download(runs, scope)}
                >
                  Download anonymous JSON
                </button>
              </div>
              <div className="pilotNumbers">
                <div>
                  <strong>{runs.length}</strong>Sessions ·{' '}
                  {runs.filter((r) => r.phase === 'running').length} active
                </div>
                <div>
                  <strong>
                    {d.sent} / {d.fields}
                  </strong>
                  Fields sent / observed
                </div>
                <button onClick={() => focus({ status: 'review' })}>
                  <strong>{d.review}</strong>Review disagreements
                </button>
                <button
                  onClick={() => {
                    const log = document.getElementById('requestLog');
                    log.setAttribute('open', '');
                    log.scrollIntoView();
                  }}
                >
                  <strong>{Object.values(samples).reduce((n, s) => n + s.failed, 0)}</strong>Failed
                  requests
                </button>
                <div>
                  <strong>{unpriced === d.groups * 3 ? '—' : usd(spend)}</strong>Estimated · {unpriced}{' '}
                  unpriced
                </div>
              </div>
            </section>
            {runs.some((r) => r.phase === 'interrupted') && (
              <p className="fine warn">
                An interrupted session is included. Pending measurements may be incomplete.
              </p>
            )}
            <Performance stats={stats} focus={focus} />
            <RequestLog runs={runs} />
            <div className="heading">
              <h2>Improvement priorities</h2>
              <span>Agent findings first, then failures and possible causes</span>
            </div>
            <div className="sheet problemList">
              {problems.slice(0, more ? undefined : 5).map((p, i) => (
                <button
                  key={i}
                  onClick={() => {
                    if (!carrier) setCarrier(p.carrier);
                    focus({
                      step: p.page,
                      key: methods[p.key] ? p.key : '',
                      cause: ['selection', 'split'].includes(p.cause) ? '' : p.cause,
                      status:
                        p.cause === 'selection'
                          ? 'different'
                          : p.cause === 'split'
                            ? 'split'
                            : p.level === 1
                              ? 'wrong'
                              : '',
                    });
                  }}
                >
                  <b>{p.count}×</b>
                  <span>
                    {['', 'Agent flagged', 'Failure', 'Review', 'Check'][p.level]} · {rootCause(p.cause)}
                    <small>
                      {names[p.carrier]} · {p.page} · {source(p.key)}
                    </small>
                  </span>
                  <span>{p.action}</span>
                  <Icon name="more" />
                </button>
              ))}
              {!problems.length && <p>No issues flagged in this selection.</p>}
            </div>
            {problems.length > 5 && (
              <button className="fine" onClick={() => setMore(!more)}>
                {more ? 'Show fewer' : 'See all ' + problems.length + ' findings'}
              </button>
            )}
            <Questions rows={rows} filters={filters} change={setFilters} save={save} />
          </>
        )}
      </main>
    </>
  );
}
