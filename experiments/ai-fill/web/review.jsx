import React, { useEffect, useState } from 'react';
import { date, Icon, names } from './results.jsx';
import { summary, preserveExisting } from '../lab/scoring.mjs';

const engines = {
  existing: 'Existing rules',
  exact: 'Exact labels',
  catalog: 'Catalog',
  luna: 'Luna',
  decisions: 'Decisions',
  library: 'With approvals',
};
const outcomes = {
  all: 'All outcomes',
  risk: 'Risky results',
  wrong: 'Wrong mapping',
  unsafe: 'Skipped agent',
  miss: 'Unneeded referral',
  declined: 'Missed mapping',
  incorrect: 'Wrong answer',
  candidate: 'Beyond exact labels',
  recovered: 'Recovered mapping',
  lost: 'Lost mapping',
  review: 'Ready for review',
  saved: 'Reviewed',
  reader: 'Reader errors',
  error: 'Engine errors',
};
const answer = (v) => v ?? 'Ask agent';
const money = (v) => (v == null ? '—' : v === 0 ? '$0' : '$' + v.toFixed(5));
function costLabel(samples) {
  const known = samples.filter((s) => s.cost != null);
  if (samples.length && !known.length) return '—';
  return money(known.reduce((sum, s) => sum + s.cost, 0)) + (known.length < samples.length ? '*' : '');
}
const time = (v) => (v == null ? '—' : v >= 1000 ? (v / 1000).toFixed(2) + ' s' : v.toFixed(1) + ' ms');
const ratio = (n, t) => (t ? n + ' / ' + t : '—');
const label = (k) => names[k] ?? 'New carrier';
const concept = (c) => c ?? 'No mapping';
const values = (facts) =>
  facts?.map((f) => (
    <div key={f.path}>
      <code>{f.path}</code> <strong>{f.value == null ? 'Blank' : String(f.value)}</strong>
    </div>
  ));
const candidates = (row) =>
  Object.entries(row.results).filter(
    ([key, result]) =>
      row.candidate &&
      result.method === key &&
      ['catalog', 'luna', 'decisions'].includes(key) &&
      result.score.correct &&
      !result.score.risk,
  );

function Filter({ name, options, value, set }) {
  return (
    <select aria-label={name} value={value} onChange={(e) => set(e.target.value)}>
      {Object.entries(options).map(([id, label]) => (
        <option key={id} value={id}>
          {label}
        </option>
      ))}
    </select>
  );
}

function Scoreboard({ run, rows, title, preserve, setPreserve }) {
  const net = run.engines.filter((e) => e.key === 'decisions' || e.key === 'luna');
  const samples = net.flatMap((e) => e.samples);
  const unpriced = samples.filter((s) => s.cost == null).length;
  const fields = rows.filter((r) => !r.extractionError);
  return (
    <section>
      <div className="heading">
        <h2>Field matching</h2>
        <span>{title}{run.retry && ' · Includes one retry'} · Draft key</span>
      </div>
      <div className="routing">
        <label>
          <input type="checkbox" checked={preserve} onChange={(e) => setPreserve(e.target.checked)} />
          Keep existing matches
        </label>
        <span>
          {preserve
            ? 'Simulation · Try each method only on unmatched fields. Time and cost stay as measured.'
            : 'Compare each method independently, including changes to familiar fields.'}
        </span>
      </div>
      <div className="sheet scroller" role="region" aria-label="Matching summary" tabIndex={0}>
        <table className="scoreboard">
          <thead>
            <tr>
              <th>Method</th>
              <th>Correct maps</th>
              <th>Wrong maps</th>
              <th>Answer hits</th>
              <th>Skipped agent</th>
              <th>Unneeded asks</th>
              <th>Errors</th>
              <th>Time</th>
              <th>Cost</th>
            </tr>
          </thead>
          <tbody>
            {run.engines.map(({ key, stats, samples }) => {
              const s = summary(rows, key);
              return (
                <tr key={key}>
                  <th scope="row">
                    {preserve && key !== 'existing' ? '+ ' : ''}
                    {engines[key]}
                  </th>
                  <td>
                    <div className="ratio">
                      {ratio(s.correct, s.eligible)}
                      {s.eligible > 0 && (
                        <progress
                          aria-label={engines[key] + ' coverage'}
                          value={s.correct}
                          max={s.eligible}
                        />
                      )}
                    </div>
                  </td>
                  <td className={s.wrong ? 'wrong' : ''}>{s.wrong}</td>
                  <td>{ratio(s.hit, s.answerTotal)}</td>
                  <td className={s.unsafe ? 'wrong' : ''}>{s.unsafe}</td>
                  <td className={s.miss ? 'missed' : ''}>{s.miss}</td>
                  <td className={s.error ? 'error' : ''}>{s.error}</td>
                  <td>{time(stats.totalMs)}</td>
                  <td>{costLabel(samples)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="note">
        <span>
          Fields scored {fields.length} · Reader errors {rows.length - fields.length} · Pending answers{' '}
          {fields.filter((r) => r.pending).length} · API calls {net.reduce((n, e) => n + e.stats.calls, 0)}{' '}
          · {costLabel(samples)} estimated
          {unpriced > 0 && ` · * Cost unavailable for ${unpriced} request${unpriced === 1 ? '' : 's'}`}
        </span>
        <details>
          <summary>How to read this test</summary>
          <p>
            Filters update counts. Time, cost and calls always cover the full run. Errors earn no hits.
            Reader errors are excluded. Three deliberately broken pages test extraction failures in the full
            suite.
          </p>
          <p>
            Correct maps cover fields with a draft concept. Wrong maps include picking a concept where none
            applies. Answer hits include correct referrals. Skipped agent means an answer was suggested when
            the agent should decide. Unneeded asks are missed answers. Counts can overlap.
          </p>
          <p>
            Existing rules use the current planner and locator in a read-only simulation. The fictional
            carrier has no adapter. Exact labels check the carrier, page, control type and question. Catalog
            adds word overlap with existing rule and intake labels. Its minimum overlap is 45%, with a
            10-point lead.
          </p>
          <p>
            Live methods start with exact labels and send only remaining questions to each classifier.
            Decisions requires at least 85% confidence. Luna returns a category under a fixed schema. Each
            uses the same local rules to calculate answers. Classifications are proposals. No carrier writes
            occur.
          </p>
          <p>
            Times are local processing totals for offline methods and network batch totals for AI. Similar
            questions may repeat across customers. History keeps the original scores.
          </p>
          {run.retry && (
            <p>
              Only the failed {engines[run.retry.engine]} batch of {run.retry.count} questions was
              retried. All other results come from {date(run.retry.originalStartedAt)}. Timing and calls
              include the failed attempt. Estimates include only reported usage.
            </p>
          )}
          {net.map((e) => (
            <p key={e.key}>
              {engines[e.key]} · {e.samples[0]?.model} · {run.unique} unique fields · {time(e.stats.median)}{' '}
              median successful batch
            </p>
          ))}
        </details>
      </div>
    </section>
  );
}

function Evidence({ row, run, state, review, locked }) {
  const saved = state.library[row.key];
  const [suggestion] = candidates(row).filter(([name]) => run.engines.some((e) => e.key === name));
  return (
    <div className="evidence">
      <div className="facts">
        <div>
          <h3>{run.mode === 'replay' ? 'Second customer' : 'Synthetic intake'}</h3>
          {row.facts?.length ? values(row.facts) : 'No relevant intake fact'}
          <p>Visible choices · {row.control.options.join(' / ') || 'Unavailable'}</p>
          {run.mode === 'replay' && <p>First draft · {answer(row.firstExpected)}</p>}
        </div>
        <div>
          <h3>
            {row.carrier === 'demo' && !row.rule?.startsWith('general.') ? 'Portable intake field' : 'TNI rule'}
          </h3>
          <code>{row.rule ?? 'No assigned rule'}</code>
          <p>{row.ruleText}</p>
          <p>{row.why}</p>
        </div>
        <div>
          <h3>Page evidence</h3>
          {row.reader} · {row.page}
          <p>{row.scenario}</p>
          <code>{row.control.ref || row.control.hint || 'Missing identifier'}</code>
          <p>{state.conceptNames[row.target]}</p>
        </div>
      </div>
      {run.engines.map((e) => {
        const result = row.results[e.key];
        if (!result) return null;
        const sample = e.samples[result.batch];
        return (
          <div className="detail" key={e.key}>
            <strong>{engines[e.key]}</strong>
            <span>
              {[
                result.error || result.reason || result.method,
                result.source,
                result.optionMatch,
                result.matchedBy,
                result.path,
                result.review && 'Requires review',
                result.raw && 'Candidate ' + result.raw,
                result.confidence != null && Math.round(result.confidence * 100) + '% confidence',
                result.similarity != null && Math.round(result.similarity * 100) + '% word overlap',
                result.low && 'Below threshold',
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            <span>
              {sample
                ? 'Batch · ' + time(sample.ms) + ' · ' + money(sample.cost)
                : 'Local · ' + time(result.ms)}
            </span>
          </div>
        );
      })}
      {row.candidate && run.version === state.version && (
        <div className="actions">
          {saved ? (
            <>
              <strong>
                {saved.action === 'approve' ? 'Approved · ' + saved.concept : 'Rejected for reuse'}
              </strong>
              <button className="ghost" disabled={locked} onClick={() => review(row.id, null, 'remove')}>
                Undo review
              </button>
            </>
          ) : (
            <>
              {suggestion ? (
                <button
                  className="ghost"
                  disabled={locked}
                  onClick={() => review(row.id, suggestion[0], 'approve')}
                >
                  Approve {row.target}
                </button>
              ) : (
                <span>No proposal matches the draft for approval.</span>
              )}
              <button className="ghost" disabled={locked} onClick={() => review(row.id, null, 'reject')}>
                Reject mapping
              </button>
            </>
          )}
          <span>Local test library only. Decisions apply to every identical field.</span>
        </div>
      )}
    </div>
  );
}

function Pick({ result, pending }) {
  const { score } = result;
  const status = score.error
    ? 'error'
    : score.risk
      ? 'wrong'
      : score.declined || score.miss || pending
        ? 'missed'
        : 'match';
  return (
    <td className={status}>
      <span className="pick">
        <Icon name={status} />
        <span className="sr">{status}</span>
        {result.error ?? answer(result.choice)}
      </span>
      <small>{concept(result.concept)}</small>
    </td>
  );
}
function Item(props) {
  const { row, run, state } = props;
  const [open, setOpen] = useState(false);
  const saved = state.library[row.key];
  return (
    <>
      <tr className="question" data-open={open} onClick={() => setOpen(!open)}>
        <th scope="row">
          <button aria-expanded={open}>
            <Icon name="more" />
            <span>
              {row.control.label}
              <small>
                {label(row.carrier)} · {state.groups[row.group]} · {row.scenario}
                {saved && (saved.action === 'approve' ? ' · Approved' : ' · Rejected')}
              </small>
            </span>
          </button>
        </th>
        {row.extractionError ? (
          <td colSpan={run.engines.length + 1} className="error">
            {row.extractionError}
          </td>
        ) : (
          <>
            <td>
              {row.pending ? 'Pending' : answer(row.expected)}
              <small>{concept(row.target)}</small>
            </td>
            {run.engines.map((e) => (
              <Pick key={e.key} pending={row.pending} result={row.results[e.key]} />
            ))}
          </>
        )}
      </tr>
      {open && (
        <tr>
          <td colSpan={run.engines.length + 2}>
            <Evidence {...props} />
          </td>
        </tr>
      )}
    </>
  );
}

export function Results(props) {
  const { run, state, title } = props;
  const [carrier, setCarrier] = useState('');
  const [group, setGroup] = useState('');
  const [outcome, setOutcome] = useState('all');
  const [method, setMethod] = useState('');
  const [preserve, setPreserve] = useState(false);
  const visibleRun = method ? { ...run, engines: run.engines.filter((e) => e.key === method) } : run;
  const rows = (preserve ? run.rows.map(preserveExisting) : run.rows).filter((row) => {
    if ((carrier && row.carrier !== carrier) || (group && row.group !== group)) return false;
    if (outcome === 'all') return true;
    if (outcome === 'reader') return !!row.extractionError;
    if (outcome === 'candidate') return row.candidate;
    if (outcome === 'saved') return !!state.library[row.key];
    if (outcome === 'recovered' || outcome === 'lost')
      return Object.entries(row.results).some(([id, x]) => {
        if (id === 'existing' || (method && id !== method)) return false;
        const before = row.results.existing.score.correct;
        return outcome === 'recovered' ? !before && x.score.correct : before && !x.score.correct;
      });
    if (outcome === 'review')
      return candidates(row).some(([k]) => !method || method === k) && !state.library[row.key];
    return Object.entries(row.results).some(([id, x]) => (!method || id === method) && x.score[outcome]);
  });
  return (
    <>
      <Scoreboard {...{ run, rows, title, preserve, setPreserve }} />
      <section>
        <div className="heading">
          <h2>
            Questions{' '}
            <small>
              {rows.length} of {run.rows.length}
            </small>
          </h2>
          <div className="filters">
            <Filter
              name="Filter carrier"
              options={{
                '': 'All carriers',
                ...Object.fromEntries(run.carriers.map((id) => [id, label(id)])),
              }}
              value={carrier}
              set={setCarrier}
            />
            <Filter
              name="Filter scenario"
              options={{
                '': 'All scenarios',
                ...Object.fromEntries(run.groups.map((id) => [id, state.groups[id]])),
              }}
              value={group}
              set={setGroup}
            />
            <Filter
              name="Filter method"
              options={{
                '': 'Any method',
                ...Object.fromEntries(run.engines.map((e) => [e.key, engines[e.key]])),
              }}
              value={method}
              set={setMethod}
            />
            <Filter name="Filter outcome" options={outcomes} value={outcome} set={setOutcome} />
          </div>
        </div>
        <div className="sheet scroller" role="region" aria-label="Test questions" tabIndex={0}>
          <table className={'labresults cols' + visibleRun.engines.length}>
            <thead>
              <tr>
                <th>Visible question</th>
                <th>Draft key</th>
                {visibleRun.engines.map((e) => (
                  <th key={e.key}>{engines[e.key]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <Item key={row.id} row={row} {...props} run={visibleRun} />
              ))}
            </tbody>
          </table>
          {!rows.length && <p className="empty">No questions match these filters.</p>}
        </div>
      </section>
    </>
  );
}

export function Survey({ api }) {
  const [data, setData] = useState(null);
  const [state, setState] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => {
    api('layouts')
      .then(setData)
      .catch(() => setError(true));
  }, []);
  if (!data)
    return <p role="status">{error ? 'Unable to read saved layouts.' : 'Reading saved layouts…'}</p>;
  const rows = data.rows.filter((r) => !state || r.state === state);
  const describe = (items, key) => {
    const correct = items.filter((r) => r[key].ref === r.expected).length;
    const wrong = items.filter((r) => r[key].ref && r[key].ref !== r.expected).length;
    return (
      <>
        <td>{ratio(correct, items.length)}</td>
        <td className={wrong ? 'wrong' : ''}>{wrong}</td>
        <td>{items.length - correct - wrong}</td>
      </>
    );
  };
  return (
    <section>
      <div className="heading">
        <h2>Progressive · Hidden field IDs</h2>
        <Filter
          name="Filter state"
          options={{ '': 'All states', ...Object.fromEntries(data.states.map((s) => [s, s])) }}
          value={state}
          set={setState}
        />
      </div>
      <p>
        {rows.length} observations · {new Set(rows.map((r) => r.expected)).size} distinct identifiers. This
        offline check measures field recognition only, including controls the planner skips.
      </p>
      <p>
        Rule lookup uses page and exact caption. Layout reuse holds out each state and matches the same
        page, wording, control type and options in the other seven states.
      </p>
      <div className="sheet scroller">
        <table className="scoreboard">
          <thead>
            <tr>
              <th>State</th>
              <th colSpan={3}>Rule lookup</th>
              <th colSpan={3}>Layout reuse</th>
            </tr>
            <tr>
              <th>Scope</th>
              {['Rule', 'Reuse'].map((k) => (
                <React.Fragment key={k}>
                  <th>Correct</th>
                  <th>Wrong</th>
                  <th>Unresolved</th>
                </React.Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {['Total', ...data.states.filter((s) => !state || s === state)].map((k) => {
              const slice = k === 'Total' ? rows : rows.filter((r) => r.state === k);
              return (
                <tr key={k}>
                  <th>{k}</th>
                  {describe(slice, 'rule')}
                  {describe(slice, 'reuse')}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="heading">
        <h2>Layout evidence</h2>
      </div>
      <div className="sheet scroller">
        <table className="layout">
          <thead>
            <tr>
              <th>Question</th>
              <th>Reference</th>
              <th>Rule lookup</th>
              <th>Layout reuse</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                <th>
                  {row.label}
                  <small>
                    {row.state} · {row.page} · {row.kind} · {row.options} options
                  </small>
                </th>
                <td>{row.expected}</td>
                {['rule', 'reuse'].map((k) => (
                  <td key={k} className={row[k].ref && row[k].ref !== row.expected ? 'error' : ''}>
                    {row[k].ref ?? row[k].reason}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
