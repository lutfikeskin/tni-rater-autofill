import React, { useState } from 'react';
import { feedback, votes } from '../pilot/shared.mjs';
import './rate.css';

export function Rate({ value, save }) {
  const [wrong, setWrong] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  async function send(verdict, reason = null) {
    setBusy(true);
    setError(false);
    try {
      await save(verdict ? { verdict, reason } : null);
      setWrong(false);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="pilotRate">
      {Object.entries(votes).map(([k, name]) => (
        <button
          key={k}
          disabled={busy}
          aria-pressed={value?.verdict === k}
          className={'rate-' + k}
          onClick={() => (k === 'wrong' ? setWrong(!wrong) : send(k))}
        >
          {name}
        </button>
      ))}
      {value && (
        <button disabled={busy} onClick={() => send(null)}>
          Undo
        </button>
      )}
      {wrong ? (
        <select
          aria-label="Reason for error"
          value=""
          disabled={busy}
          onChange={(e) => send('wrong', e.target.value)}
        >
          <option value="" disabled>
            Choose reason…
          </option>
          {Object.entries(feedback).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
      ) : (
        value?.reason && <small>{feedback[value.reason]}</small>
      )}
      {error && <span role="alert">Rating not saved. Try again.</span>}
    </div>
  );
}
