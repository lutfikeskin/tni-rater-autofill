import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { parseIntake, preview } from './engine.mjs';
import { captureTab, sendApproved, getLibrary, saveTest } from './browser.mjs';
import { Card, SavePreview } from './feedback.jsx';
import { libraryPreview, snapshotTest } from './feedback.mjs';
import { origin } from './policy.mjs';
import { Icon, names } from '../web/results.jsx';
import '../../../sidepanel/styles/tokens.css';
import './panel.css';
import { Pilot } from './pilot.jsx';

const initialUnits = { drivers: 0, vehicles: 0, trailers: 0 };
const titles = { drivers: 'Driver', vehicles: 'Vehicle', trailers: 'Trailer' };
const filters = ['All', 'Proposed', 'Ask agent', 'Luna eligible', 'Unrated'];

function App() {
  const [record, setRecord] = useState(null);
  const [fileName, setName] = useState('');
  const [active, setActive] = useState(initialUnits);
  const [scan, setScan] = useState(null);
  const [report, setReport] = useState(null);
  const [selected, setSelected] = useState([]);
  const [filter, setFilter] = useState('All');
  const [reviewing, setReviewing] = useState(false);
  const [ratings, setRatings] = useState({});
  const [hidden, setHidden] = useState([]);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [failed, setFailed] = useState(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const source = useRef(null);
  const input = useRef(null);
  const epoch = useRef(0);
  const pending = useRef(null);
  const withheld = (i) => hidden.includes(i) || hidden.some((key) => String(key).startsWith(i + '.'));
  function toggleHidden(key) {
    if (hidden.includes(key)) setHidden(hidden.filter((n) => n !== key));
    else {
      setHidden([...hidden, key]);
      const index = Number(String(key).split('.')[0]);
      setSelected(selected.filter((i) => i !== index));
    }
  }

  function resetPage() {
    epoch.current++;
    pending.current?.abort();
    source.current = null;
    setScan(null);
    setRatings({});
    setHidden([]);
    setSaving(false);
    setRevision(0);
    setFailed(null);
    setReport(null);
    setBusy('');
    setSelected([]);
    setFilter('All');
    setReviewing(false);
    setMessage('');
  }
  function clear() {
    resetPage();
    setRecord(null);
    setName('');
    setActive(initialUnits);
  }
  useEffect(() => {
    const invalidate = () => {
      if (source.current == null) return;
      resetPage();
      setMessage('The tab changed. Click the extension icon on the quote and read it again.');
    };
    const update = (id, change) => {
      if (id === source.current && (change.status === 'loading' || change.url)) invalidate();
    };
    chrome.tabs.onActivated.addListener(invalidate);
    chrome.tabs.onUpdated.addListener(update);
    return () => {
      chrome.tabs.onActivated.removeListener(invalidate);
      chrome.tabs.onUpdated.removeListener(update);
      pending.current?.abort();
    };
  }, []);
  async function load(file) {
    if (!file) return;
    clear();
    const id = epoch.current;
    setBusy('Reading PDF…');
    try {
      const pdfjs = await import(/* @vite-ignore */ chrome.runtime.getURL('pdf.min.mjs'));
      pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdf.worker.min.mjs');
      const result = await parseIntake(pdfjs, file);
      if (id !== epoch.current) return;
      setRecord(result);
      setName(file.name);
    } catch {
      if (id === epoch.current)
        setMessage('Cannot read this PDF. Choose a fillable TNI Commercial Quote Application.');
    } finally {
      if (id === epoch.current) setBusy('');
    }
  }
  async function read() {
    resetPage();
    const id = epoch.current;
    setBusy('Reading page…');
    try {
      const snapshot = await captureTab();
      if (id !== epoch.current) return;
      const result = preview(record, active, snapshot.frames);
      source.current = snapshot.tabId;
      const library = await getLibrary().catch(() => null);
      if (id !== epoch.current) return;
      if (!library) setMessage('Local library offline. Start AI Fill for saved tests and Luna.');
      const learned = libraryPreview(record, active, snapshot.frames, result, library ?? []);
      setScan({
        ...snapshot,
        id: crypto.randomUUID(),
        concepts: {},
        luna: {},
        learned,
        time: new Date().toLocaleTimeString(),
      });
      setReport(result);
    } catch (error) {
      if (id === epoch.current)
        setMessage(
          /^(Open a |No visible |The page changed)/.test(error.message)
            ? error.message
            : 'Cannot read this quote. Click the extension icon on the carrier tab and try again.',
        );
    } finally {
      if (id === epoch.current) setBusy('');
    }
  }
  async function persist(test) {
    const id = epoch.current;
    setBusy('Saving on this Mac…');
    try {
      await saveTest(test);
      if (id !== epoch.current) return;
      setRevision(test.revision);
      setSaving(false);
      setFailed(null);
      if (test.revision === 1) window.scrollTo(0, 0);
    } catch {
      if (id === epoch.current) {
        setFailed(test);
        window.scrollTo(0, 0);
      }
    } finally {
      if (id === epoch.current) setBusy('');
    }
  }
  function rate(i, engine, vote) {
    const next = { ...ratings, [i]: { ...ratings[i], [engine]: vote } };
    setRatings(next);
    if (revision) void persist(snapshotTest(report, scan, next, hidden, revision + 1));
  }
  async function approve() {
    if (!reviewing || !selected.length || busy) return;
    const id = epoch.current;
    const controller = new AbortController();
    pending.current = controller;
    setBusy('Checking page…');
    setMessage('');
    try {
      const current = await captureTab().catch(() => null);
      if (id !== epoch.current) return;
      if (
        !current ||
        current.tabId !== scan.tabId ||
        JSON.stringify(current.documents) !== JSON.stringify(scan.documents) ||
        JSON.stringify(current.frames) !== JSON.stringify(scan.frames)
      ) {
        resetPage();
        setMessage('Page changed or unavailable. Nothing sent. Read the page again.');
        return;
      }
      if (!selected.every((i) => report.rows[i].eligible && !scan.luna[i] && !withheld(i)))
        throw Error('Ineligible');
      const batch = {
        carrier: report.carrier,
        page: report.page,
        fields: selected.map((i) => report.rows[i].question),
      };
      setBusy('Asking Luna…');
      const result = await sendApproved(batch, controller.signal);
      if (id !== epoch.current) return;
      const concepts = { ...scan.concepts };
      result.forEach((key, j) => {
        if (typeof key !== 'string' || !(key === 'none' || Object.hasOwn(report.menu, key)))
          throw Error('Unknown concept');
        concepts[selected[j]] = key;
      });
      const updated = preview(record, active, scan.frames, concepts);
      const luna = { ...scan.luna };
      selected.forEach((i) => {
        luna[i] = updated.rows[i];
      });
      const next = { ...scan, concepts, luna };
      setScan(next);
      if (revision) await persist(snapshotTest(report, next, ratings, hidden, revision + 1));
      if (id !== epoch.current) return;
      setMessage('Reviewed ' + selected.length + ' with Luna. Answers calculated on this device.');
      setSelected([]);
      setFilter('All');
      setReviewing(false);
    } catch {
      if (id === epoch.current)
        setMessage(
          'No usable response. Check the local AI Fill server and its key. No automatic retry.',
        );
    } finally {
      if (id === epoch.current) setBusy('');
    }
  }
  const toggle = (i) =>
    setSelected((old) => (old.includes(i) ? old.filter((n) => n !== i) : [...old, i]));
  const locked = !!busy || !!failed;
  const rated = Object.values(ratings)
    .flatMap((pair) => Object.values(pair))
    .filter(Boolean).length;
  const proposed = report?.rows.filter((r) => r.choice != null).length ?? 0;
  const errors = report?.rows.filter((r) => r.readerError).length ?? 0;
  const rows =
    report?.rows
      .map((row, i) => ({ row, i }))
      .filter(
        ({ row, i }) =>
          filter === 'All' ||
          (filter === 'Proposed' && row.choice != null) ||
          (filter === 'Ask agent' && row.choice == null && !row.readerError) ||
          (filter === 'Luna eligible' && row.eligible && !scan.luna[i] && !withheld(i)) ||
          (filter === 'Unrated' &&
            ((!row.readerError && !ratings[i]?.local) || (scan.luna[i] && !ratings[i]?.luna))),
      ) ?? [];
  return (
    <>
      <header>
        <img width="42" height="42" src="logo.png" alt="TNI" />
        <h1>Luna Preview</h1>
        <span>
          <Icon name="shield" />
          Read only
        </span>
      </header>
      <main>
        {!reviewing && !saving && (
          <section className="setup">
            <div className="line">
              <h2>Commercial auto</h2>
              {record && (
                <button className="link" disabled={!!busy} onClick={clear}>
                  Clear intake
                </button>
              )}
            </div>
            <p>{record ? fileName : 'Choose a fillable TNI intake PDF. It stays in this panel.'}</p>
            <input
              type="file"
              ref={input}
              accept="application/pdf,.pdf"
              hidden
              onChange={(e) => {
                load(e.target.files[0]);
                e.target.value = '';
              }}
            />
            <button disabled={!!busy} onClick={() => input.current.click()}>
              {record ? 'Change PDF' : 'Choose intake PDF'}
            </button>
            {record && (
              <>
                <div className="units">
                  {Object.keys(titles)
                    .filter((k) => record[k]?.length)
                    .map((k) => (
                      <label key={k}>
                        {titles[k]}
                        <select
                          disabled={locked || record[k].length === 1}
                          value={active[k]}
                          onChange={(e) => {
                            resetPage();
                            setActive({ ...active, [k]: Number(e.target.value) });
                          }}
                        >
                          {record[k].map((_, i) => (
                            <option key={i} value={i}>
                              {i + 1}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                </div>
                <button className="primary" disabled={locked} onClick={read}>
                  {scan ? 'Read page again' : 'Read current page'}
                </button>
              </>
            )}
            <p className="sub">
              Read only. Reading checks this Mac for approved mappings. Only selected, approved questions
              go to Luna.
            </p>
          </section>
        )}
        {(message || busy) && <p role="status">{busy || message}</p>}
        {!report && !busy && !message && (
          <section className="empty">
            <h2>Preview a quote</h2>
            <p>
              Use the extension icon on a Progressive, GEICO or AmWINS commercial quote. Choose the
              correct driver and vehicle, then read the page.
            </p>
            <p>
              Check local answers first. Select questions to review with Luna before anything is sent.
            </p>
          </section>
        )}
        {failed && (
          <div role="alert">
            Save not confirmed. Keep this snapshot open and check the local server.
            <button disabled={!!busy} onClick={() => persist(failed)}>
              Retry local save
            </button>
          </div>
        )}
        {saving && (
          <SavePreview
            report={report}
            test={snapshotTest(report, scan, ratings, hidden, 1)}
            hidden={hidden}
            hide={toggleHidden}
            locked={locked}
            back={() => setSaving(false)}
            save={() => persist(snapshotTest(report, scan, ratings, hidden, 1))}
          />
        )}
        {report && !reviewing && !saving && (
          <>
            <div className="line">
              <h2>{names[report.carrier]}</h2>
              <small>Snapshot · {scan.time}</small>
            </div>
            <p>{report.page}</p>
            {!report.rows.length ? (
              <p role="status">
                No visible fields. Wait for the page to load and read again, or save an empty scan to
                report the reader issue.
              </p>
            ) : (
              <p className="stats">
                Local · {proposed} proposed · {report.rows.length - proposed - errors} ask agent ·{' '}
                {report.rows.length} fields{errors > 0 && ' · ' + errors + ' reader errors'}
              </p>
            )}
            {scan.partial && <p role="status">Some frames could not be read. Results are partial.</p>}
            <section className="tracking">
              <div className="line">
                <strong>{rated} ratings</strong>
                {revision > 0 && !locked && (
                  <a target="_blank" rel="noreferrer" href={origin + '/#manual'}>
                    Live Testing ↗
                  </a>
                )}
              </div>
              {revision ? (
                <small>
                  {failed
                    ? 'Changes unsaved'
                    : busy
                      ? 'Test in progress'
                      : 'Saved on this Mac · Autosave on'}
                </small>
              ) : (
                <>
                  <p>
                    Ratings stay here until you save this snapshot. Reading again or switching tabs
                    clears it.
                  </p>
                  <button
                    disabled={locked}
                    onClick={() => {
                      setSaving(true);
                      setMessage('');
                      window.scrollTo(0, 0);
                    }}
                  >
                    Review &amp; save test
                  </button>
                </>
              )}
            </section>
            {!!report.rows.length && (
              <div className="filters">
                {filters.map((f) => (
                  <button
                    className="link"
                    aria-pressed={filter === f}
                    key={f}
                    onClick={() => setFilter(f)}
                  >
                    {f}
                  </button>
                ))}
              </div>
            )}
            {rows.map(({ row, i }) => (
              <Card
                key={i}
                row={row}
                toggle={() => toggle(i)}
                checked={selected.includes(i)}
                locked={locked}
                limit={selected.length >= 8 && !selected.includes(i)}
                menu={report.menu}
                luna={scan.luna[i]}
                learned={scan.learned[i]}
                masked={withheld(i) || (revision > 0 && !row.shareable)}
                votes={ratings[i]}
                rate={(engine, vote) => rate(i, engine, vote)}
              />
            ))}
            {!!report.rows.length && !rows.length && (
              <p className="sub">No questions match this filter.</p>
            )}
          </>
        )}
        {reviewing && (
          <section className="reviewList">
            <h2>Review before sending</h2>
            <p>
              {names[report.carrier]} · {report.page}
            </p>
            <p>
              One paid OpenAI request through local AI Fill. Check for private information. Only the
              selected question text, control types, choices, carrier and step go with the TNI concept
              list. No PDF or answers.
            </p>
            {selected.map((i) => {
              const item = report.rows[i].question;
              return (
                <article key={i}>
                  <h3>{item.label}</h3>
                  <p>
                    {item.kind} · {item.options.join(' / ') || 'No listed choices'}
                  </p>
                  <button
                    disabled={!!busy}
                    className="link"
                    onClick={() => {
                      toggle(i);
                      if (selected.length === 1) setReviewing(false);
                    }}
                  >
                    Remove
                  </button>
                </article>
              );
            })}
            <button disabled={!!busy} onClick={() => setReviewing(false)}>
              Back to local answers
            </button>
          </section>
        )}
      </main>
      {!!report?.rows.length && !saving && (
        <footer>
          <button
            className="primary"
            disabled={!selected.length || locked}
            onClick={
              reviewing
                ? approve
                : () => {
                    setMessage('');
                    setReviewing(true);
                    window.scrollTo(0, 0);
                  }
            }
          >
            {reviewing ? 'Approve and send to Luna' : 'Review selection'} · {selected.length} / 8
          </button>
        </footer>
      )}
    </>
  );
}
const target = new URLSearchParams(location.search).get('pilot');
createRoot(document.getElementById('root')).render(target ? <Pilot tabId={Number(target)} /> : <App />);
