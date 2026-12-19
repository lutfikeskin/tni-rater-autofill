import React, { useState } from 'react';
import { outcome } from '../score.mjs';

export const names = { progressive: 'Progressive', geico: 'GEICO', amwins: 'AmWINS' };
const labels = { rules: 'Rules', decisions: 'Decisions', luna: 'Luna' };
const statuses = { match: 'Matched', wrong: 'Wrong pick', missed: 'Missed answer', error: 'Error' };
const filters = {
  all: 'All outcomes',
  different: 'Disagreements',
  wrong: 'Wrong picks',
  missed: 'Missed answers',
  ask: 'Should ask agent',
  match: 'All matched',
  error: 'Errors',
  extraction: 'Reader errors',
};
const shapes = {
  match: 'M4 12l5 5L20 6',
  wrong: 'M6 6l12 12M6 18 18 6',
  missed: 'M5 12h14',
  error: 'M12 4v10m0 5v1',
  more: 'M9 5l7 7-7 7',
  close: 'M6 6l12 12M6 18 18 6',
  shield: 'M12 2c3 2 6 3 9 3v6c0 5-4 9-9 11-5-2-9-6-9-11V5c3 0 6-1 9-3ZM8 12l3 3 5-6',
  history: 'M3 12a9 9 0 1 0 9-9 9 9 0 0 0-9 9ZM12 7v5l4 2',
  play: 'M5 3v18l15-9Z',
};

export function Icon({ name }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={'icon ' + name}
      width="18"
      height="18"
      fill={name === 'play' ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={shapes[name]} />
    </svg>
  );
}

const cap = (text) => text[0].toUpperCase() + text.slice(1);
const title = (engine) =>
  engine.mode ? labels[engine.provider] + ' · ' + cap(engine.mode) : 'Existing rules';
const answer = (value) => value ?? 'Ask agent';
const fact = (value) =>
  value == null ? 'Blank' : value === true ? 'Yes' : value === false ? 'No' : String(value);
export const date = (iso) =>
  new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'medium' });
const ms = (time) =>
  time == null ? '—' : time < 1000 ? time.toFixed(1) + ' ms' : (time / 1000).toFixed(2) + ' s';
const cost = (value) => (value === null ? '—' : value === 0 ? '$0.00' : '$' + value.toFixed(5));

export function Summary({ run }) {
  const n = run.rows.length;
  const held = run.rows.filter((row) =>
    run.engines.slice(1).every((e) => row.results[e.key]?.source === 'Local safeguard'),
  ).length;
  const dollars = run.engines.every((e) => e.summary.cost != null)
    ? run.engines.reduce((total, e) => total + e.summary.cost, 0)
    : null;
  return (
    <section>
      <div className="heading">
        <h2>Run summary</h2>
        <span>
          Run on {date(run.startedAt)} <b>·</b> Draft answer key
        </span>
      </div>
      <div className="sheet scroller" tabIndex={0} role="region" aria-label="Run summary">
        <table className="summary">
          <thead>
            <tr>
              <th>Engine</th>
              <th>Model</th>
              <th>Matched</th>
              <th>Wrong picks</th>
              <th>Missed answers</th>
              <th>Errors</th>
              <th>Median time</th>
              <th>Est. cost</th>
            </tr>
          </thead>
          <tbody>
            {run.engines.map((engine) => {
              const s = engine.summary;
              const onlyLocal = engine.mode && held > 0 && s.scored === held;
              const pct = s.scored && !onlyLocal ? (100 * s.match) / s.scored : null;
              return (
                <tr key={engine.key}>
                  <th scope="row">{title(engine)}</th>
                  <td>{engine.model === 'gpt-6-luna' ? 'GPT-6 Luna' : (engine.model ?? 'Local')}</td>
                  <td>
                    <div className="ratio">
                      {onlyLocal ? (
                        'Local checks only'
                      ) : pct === null ? (
                        'No scores'
                      ) : (
                        <>
                          {s.match} / {s.scored} ({Number(pct.toFixed(1))}%)
                          <progress max={100} value={pct} aria-label="Matches" />
                        </>
                      )}
                    </div>
                  </td>
                  <td className={s.wrong ? 'wrong' : ''}>{s.wrong}</td>
                  <td className={s.missed ? 'missed' : ''}>{s.missed}</td>
                  <td className={s.errors ? 'error' : ''}>{s.errors}</td>
                  <td>{ms(s.medianMs)}</td>
                  <td>{cost(s.cost)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="note">
        <span>
          <span className={run.extractionErrors ? 'error' : ''}>
            {n - run.extractionErrors} of {n} fields read · {run.extractionErrors} reader errors
          </span>
          {held > 0 && <> · {held} held locally for agent review before AI</>}
          {dollars != null && <> · Est. total {cost(dollars)}</>}
        </span>
        <details>
          <summary>How scores work</summary>
          <p>
            Matches include correct requests for agent review. A wrong pick includes choosing an option when
            the draft says to ask. A missed answer means the engine asked when the draft gave a choice.
            Unreadable controls and engine errors are excluded from accuracy.
          </p>
          <p>
            Mapped runs include known intake paths. Blind runs receive the same intake, question, choices
            and TNI rules without field mappings. Both include local safeguards in their scores. A field
            held locally counts as “Ask agent” and is omitted from AI requests. The comparison scores
            suggestions, including those requiring approval. Times are medians per successful page. Costs
            use reported tokens and standard rates. A dash means the measurement is unavailable.
          </p>
          {run.engines.map((e) => (
            <p key={e.key}>
              <strong>{title(e)}</strong> · {e.summary.asked} correct requests for review ·{' '}
              {e.summary.unsafe} picks where review was required · {e.summary.pagesTimed} pages timed
            </p>
          ))}
        </details>
      </div>
    </section>
  );
}

const reasons = {
  restricted: 'Held locally for the agent',
  missing: 'Insufficient evidence',
  conflict: 'Conflicting evidence',
  chose: 'Left for the agent',
  noSource: 'No supporting source',
  lowConfidence: 'Low confidence',
  unverified: 'Failed verification',
};
function Evidence({ row, engines }) {
  return (
    <div className="evidence">
      <div className="facts">
        <div>
          <h3>Intake facts</h3>
          {row.facts.map((f) => (
            <div key={f.path}>
              <code>{f.path}</code> <strong>{fact(f.value)}</strong>
            </div>
          ))}
          <p>Visible choices · {row.options.join(' / ') || 'Unavailable'}</p>
        </div>
        <div>
          <h3>TNI rule</h3>
          <code>{row.rule.id}</code>
          <p>{row.rule.text}</p>
        </div>
        <div>
          <h3>Why the draft says {row.expected ?? 'to ask the agent'}</h3>
          <p>{row.why}</p>
          <p>
            {row.reader} · {row.page}
          </p>
          <code>{row.field}</code>
          {row.mapping && (
            <p>
              Mapped hint · <code>{row.mapping}</code>
            </p>
          )}
        </div>
      </div>
      {engines.map((engine) => {
        const result = row.results[engine.key];
        if (!result) return null;
        const sample = engine.samples.find((s) => s.pageId === row.pageId);
        const details = [
          result.error,
          reasons[result.reason] ?? result.reason,
          result.matchedBy && 'Matched by ' + result.matchedBy,
          !result.reason && result.source,
          result.rule,
          ...(result.ruleIds ?? []),
          ...(result.paths ?? []),
          result.verified && 'Passed AI evidence checks',
          result.review && 'Review required',
          result.confidence != null && Math.round(result.confidence * 100) + '% confidence',
        ].filter(Boolean);
        return (
          <div className="detail" key={engine.key}>
            <strong>{title(engine)}</strong>
            <span>{details.join(' · ') || 'No source returned'}</span>
            <span>
              {result.source === 'Local safeguard'
                ? 'No API call for field'
                : 'Page · ' + ms(sample.ms) + ' · ' + cost(sample.cost)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function matches(row, filter) {
  if (filter === 'all') return true;
  if (row.extractionError) return filter === 'extraction';
  if (filter === 'ask') return row.expected === null;
  const results = Object.values(row.results);
  if (filter === 'different') return new Set(results.filter((r) => !r.error).map((r) => r.choice)).size > 1;
  const states = results.map((r) => outcome(row.expected, r));
  return filter === 'match' ? states.every((x) => x === 'match') : states.includes(filter);
}

function Row({ row, engines }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <tr className="question" data-open={open} onClick={() => setOpen(!open)}>
        <th scope="row">
          <button aria-expanded={open}>
            <Icon name="more" />
            <span>
              {row.label}
              <small>
                {names[row.carrier]} · {row.scenario}
              </small>
            </span>
          </button>
        </th>
        <td>{answer(row.expected)}</td>
        {row.extractionError ? (
          <td colSpan={Math.max(engines.length, 1)} className="error">
            Reader error · {row.extractionError}
          </td>
        ) : engines.length ? (
          engines.map((e) => {
            const result = row.results[e.key];
            const status = outcome(row.expected, result);
            return (
              <td key={e.key}>
                <span className={'pick ' + status} title={statuses[status]}>
                  <Icon name={status} />
                  <span className="sr">{statuses[status]} </span>
                  {result.error ?? answer(result.choice)}
                </span>
              </td>
            );
          })
        ) : (
          <td>{row.reader}</td>
        )}
      </tr>
      {open && (
        <tr>
          <td colSpan={2 + Math.max(1, engines.length)}>
            <Evidence row={row} engines={engines} />
          </td>
        </tr>
      )}
    </>
  );
}

export function Questions({ rows, engines = [] }) {
  const [carrier, setCarrier] = useState('');
  const [filter, setFilter] = useState('all');
  const visible = rows.filter((r) => (!carrier || carrier === r.carrier) && matches(r, filter));
  return (
    <section>
      <div className="heading">
        <h2>Questions</h2>
        <div className="filters">
          <select aria-label="Filter carrier" value={carrier} onChange={(e) => setCarrier(e.target.value)}>
            <option value="">All carriers</option>
            {[...new Set(rows.map((r) => r.carrier))].map((c) => (
              <option key={c} value={c}>
                {names[c]}
              </option>
            ))}
          </select>
          {engines.length > 0 && (
            <select aria-label="Filter outcome" value={filter} onChange={(e) => setFilter(e.target.value)}>
              {Object.entries(filters).map(([id, label]) => (
                <option value={id} key={id}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
      <div className="sheet scroller" tabIndex={0} role="region" aria-label="Questions">
        <table className={engines.length ? 'results' : 'preview'}>
          <thead>
            <tr>
              <th>Question</th>
              <th>Draft answer</th>
              {engines.length ? (
                engines.map((e) => (
                  <th key={e.key}>
                    {labels[e.provider]}
                    {e.mode && <span>{cap(e.mode)}</span>}
                  </th>
                ))
              ) : (
                <th>Page reader</th>
              )}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <Row key={row.id} row={row} engines={engines} />
            ))}
          </tbody>
        </table>
        {!visible.length && <p className="empty">No questions match these filters.</p>}
      </div>
    </section>
  );
}
