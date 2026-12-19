import React, { useState } from 'react';
import { Icon, names } from '../web/results.jsx';
import { engines, verdicts, reasons, outcomes } from '../live.mjs';

function Rating({ vote, onVote, menu, locked }) {
  const [editing, edit] = useState(false);
  const [reason, choose] = useState('');
  const [correction, correct] = useState('');
  function pick(verdict) {
    if (verdict === 'wrong') {
      edit(!editing);
      choose(vote?.reason ?? '');
      correct(vote?.correction ?? '');
      return;
    }
    edit(false);
    onVote({ verdict, reason: null, correction: null });
  }
  const fixable = reason && !['ask', 'reader'].includes(reason);
  return (
    <>
      <div className="votes">
        {Object.entries(verdicts).map(([id, title]) => (
          <button
            key={id}
            className={id}
            disabled={locked}
            aria-pressed={vote?.verdict === id}
            onClick={() => pick(id)}
          >
            <Icon name={id === 'correct' ? 'match' : id === 'wrong' ? 'wrong' : 'missed'} />
            {title}
          </button>
        ))}
      </div>
      {editing ? (
        <div className="correction">
          <label>
            What went wrong?
            <select
              value={reason}
              disabled={locked}
              onChange={(e) => {
                choose(e.target.value);
                correct('');
              }}
            >
              <option value="">Choose a reason</option>
              {Object.entries(reasons).map(([id, title]) => (
                <option value={id} key={id}>
                  {title}
                </option>
              ))}
            </select>
          </label>
          {fixable && (
            <label>
              Correction · optional
              <select value={correction} disabled={locked} onChange={(e) => correct(e.target.value)}>
                <option value="">No correction</option>
                <option value="agent">Ask the agent</option>
                {Object.keys(menu)
                  .sort()
                  .map((key) => (
                    <option key={key} value={key}>
                      {key}
                    </option>
                  ))}
              </select>
              {menu[correction] && <p>{menu[correction]}</p>}
            </label>
          )}
          <div className="line">
            <button className="link" disabled={locked} onClick={() => edit(false)}>
              Cancel
            </button>
            <button
              disabled={locked || !reason}
              onClick={() => {
                edit(false);
                onVote({
                  verdict: 'wrong',
                  reason,
                  correction: reason === 'ask' ? 'agent' : correction || null,
                });
              }}
            >
              Apply feedback
            </button>
          </div>
        </div>
      ) : (
        vote && (
          <div className="line">
            <small>{describeVote(vote)}</small>
            <button className="link" disabled={locked} onClick={() => onVote(null)}>
              Undo
            </button>
          </div>
        )
      )}
    </>
  );
}

function describeVote(vote) {
  if (!vote) return 'Unrated';
  return [
    reasons[vote.reason] || verdicts[vote.verdict],
    vote.correction === 'agent' ? 'Ask agent' : vote.correction,
  ]
    .filter(Boolean)
    .join(' · ');
}

function Answer({ row, engine, vote, locked, onVote, menu }) {
  const title = engines[engine] ?? 'Approved mapping';
  const { choice, readerError } = row;
  const status = readerError ? 'error' : choice == null ? 'missed' : row.review ? 'error' : 'match';
  return (
    <div className={'proposal ' + engine} role="group" aria-label={title}>
      <div className="line">
        <strong>{title}</strong>
        {row.review && choice != null && <small>Confirm</small>}
      </div>
      <div className={'answer ' + status}>
        <Icon name={status} />
        <b>{readerError ? 'Reader error' : (choice ?? 'Ask agent')}</b>
      </div>
      {row.reason && <p>{row.reason}</p>}
      <details>
        <summary>{[row.concept, row.source].filter(Boolean).join(' · ') || 'Field details'}</summary>
        <p>
          {row.question.kind}
          {row.question.options.length ? ' · ' + row.question.options.join(' / ') : ''}
        </p>
        {row.path && <code>{row.path}</code>}
        {row.rule && <p>{row.rule}</p>}
      </details>
      {onVote && !readerError && <Rating {...{ vote, locked, onVote, menu }} />}
    </div>
  );
}

export function Card({ row, checked, toggle, locked, limit, luna, learned, votes, rate, menu, masked }) {
  const eligible = row.eligible && !luna && !masked;
  return (
    <article>
      <h3>
        {row.question.label || 'Unlabelled control'}
        {row.required && ' *'}
      </h3>
      <Answer
        row={row}
        engine="local"
        vote={votes?.local}
        onVote={(v) => rate('local', v)}
        {...{ locked, menu }}
      />
      {learned && <Answer row={learned} engine="learned" vote={null} locked onVote={null} menu={menu} />}
      {luna && (
        <Answer
          row={luna}
          engine="luna"
          vote={votes?.luna}
          onVote={(v) => rate('luna', v)}
          {...{ locked, menu }}
        />
      )}
      {masked && <small className="masked">Private details hidden · no reuse</small>}
      <label className="check">
        <input
          type="checkbox"
          checked={checked}
          disabled={locked || limit || !eligible}
          onChange={toggle}
          aria-label={'Review with Luna — ' + row.question.label}
        />
        {eligible ? 'Include in Luna review' : luna ? 'Reviewed with Luna' : 'Local only'}
      </label>
    </article>
  );
}

function SummaryLine({ engine, result }) {
  return (
    <p>
      <b>{engines[engine]}</b> ·{' '}
      {[outcomes[result.outcome], result.concept, describeVote(result.vote)].filter(Boolean).join(' · ')}
    </p>
  );
}

export function SavePreview({ test, report, hidden, hide, back, save, locked }) {
  const masked = test.rows.filter((row) => !row.question).length;
  return (
    <section className="reviewList">
      <h2>Review local test</h2>
      <p>
        {names[test.carrier]} · {test.page} · {test.rows.length} fields · {masked} hidden{' '}
        {test.partial && '· Partial scan'}
      </p>
      <p>
        Check every question and choice for private details. Hidden fields keep only position and result
        categories. Hiding even one choice prevents reuse.
      </p>
      <p>
        Only this summary, a random test ID and timestamps stay on this Mac. Future ratings and Luna
        results for this snapshot save automatically without answer values. No PDF, file name or URL.
      </p>
      {test.rows.map(({ question, local, luna }, i) => (
        <article key={i}>
          <h3>
            {i + 1}. {question?.label ?? 'Hidden field'}
          </h3>
          {question && (
            <p>
              {question.kind} ·{' '}
              {question.options.map((o) => o ?? '[hidden]').join(' / ') || 'No listed choices'}
            </p>
          )}
          {!!question?.options.length && (
            <details>
              <summary>Choose which options to hide</summary>
              {question.options.map((option, n) => (
                <div className="line" key={n}>
                  <small>
                    {n + 1}. {option ?? 'Hidden option'}
                  </small>
                  <button className="link" disabled={locked} onClick={() => hide(i + '.' + n)}>
                    {option === null ? 'Restore' : 'Hide'}
                  </button>
                </div>
              ))}
            </details>
          )}
          <SummaryLine engine="local" result={local} />
          {luna && <SummaryLine engine="luna" result={luna} />}
          {report.rows[i].shareable && (
            <button className="link" disabled={locked} onClick={() => hide(i)}>
              {hidden.includes(i) ? 'Restore question' : 'Hide question'}
            </button>
          )}
        </article>
      ))}
      <button disabled={locked} onClick={back}>
        Back to results
      </button>
      <button className="primary" disabled={locked} onClick={save}>
        Save test on this Mac
      </button>
    </section>
  );
}
