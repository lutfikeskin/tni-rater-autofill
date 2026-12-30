// The client's header in React: their name and garaging state (a button to every answer on the intake), the intake
// half of the context line when no rater is in front, the intake PDF and the file actions, the file tools' question before the agent's work would go, and the
// line about the file just loaded. Drawn from what render() says (state.client), state.tab,
// clientNote (state.clientNote) and renderSteps (state.newQuoteOff). What its buttons do is the
// panel's (`act`, wired in sidepanel.js).
// One part of the panel; sidepanel.js mounts it (mountClient).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from './panel-root.jsx';
import { flushSync } from 'react-dom';
import { useStore } from 'zustand';
import { panelStore } from './state-store.js';
import { useAnnounce } from './announce.js';
import { handleRovingKey } from './roving-focus.js';
// agent defaults: the quote's defaults, once answered, as a pill among the tools.
import { DefaultsChip } from './agent-defaults/view.jsx';

// A count on the context line: an icon and the number, its words for a screen reader.
function Count({ icon, n, one }) {
  const said = `${n} ${one}${n === 1 ? '' : 's'}`;
  return (
    <span className="meta-count" title={said}>
      <svg aria-hidden="true"><use href={`#${icon}`} /></svg>
      <span aria-hidden="true">{n}</span>
      <span className="sr-only">{said}</span>
    </span>
  );
}

// The file tools' question as a popover under the button that asked (askFile's `fileConfirmFrom`):
// its arrow points at that button. Escape or a click outside it is Cancel.
const ASK_TITLES = { replace: 'Change file?', 'new-quote': 'Start a new quote?', 'clear-client': 'Clear this client?' };
function usePopover(open, from, cancel) {
  /** @type {import('react').RefObject<HTMLDivElement | null>} */
  const box = useRef(null);
  // Placed on the element itself: its left edge, and where its arrow points (--arrow-x).
  useLayoutEffect(() => {
    const pop = box.current;
    if (!open || !pop) return;
    const host = pop.offsetParent;
    const button = document.getElementById(from);
    if (!host || !button) return;
    const place = () => {
      const h = host.getBoundingClientRect();
      const b = button.getBoundingClientRect();
      const width = pop.offsetWidth;
      const center = b.left - h.left + b.width / 2;
      const left = Math.max(8, Math.min(center - width / 2, h.width - width - 8));
      pop.style.top = `${b.bottom - h.top + 8}px`;
      pop.style.left = `${left}px`;
      pop.style.setProperty('--arrow-x', `${Math.max(14, Math.min(center - left, width - 14))}px`);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(host);
    return () => observer.disconnect();
  }, [open, from]);
  useEffect(() => {
    if (!open) return undefined;
    const outside = (e) => {
      if (box.current?.contains(e.target) || (from && document.getElementById(from)?.contains(e.target))) return;
      cancel();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open, from, cancel]);
  return box;
}

// `act`: details (the name: client details open or closed), pdf, replace,
// newQuote, clear, and the question's yes and cancel.
function ClientHead({ act }) {
  const client = useStore(panelStore, (s) => s.client);
  const onRater = useStore(panelStore, (s) => !!s.tab?.carrier);
  const detailsOpen = useStore(panelStore, (s) => !!s.detailsOpen);
  const loadingPdf = useStore(panelStore, (s) => !!s.loadingPdf);
  const newQuoteOff = useStore(panelStore, (s) => !!s.newQuoteOff);
  const note = useStore(panelStore, (s) => s.loadingPdf ? 'Reading PDF…' : s.clientNote);
  const tools = useRef(null);
  useLayoutEffect(() => {
    if (!loadingPdf && document.activeElement === tools.current) document.getElementById('replace')?.focus();
  }, [loadingPdf]);
  const ask = client?.ask;
  const askFrom = useStore(panelStore, (s) => s.fileConfirmFrom);
  const popover = usePopover(!!ask, askFrom, act.cancel);
  const noteLine = useRef(null);
  const [toolStop, setToolStop] = useState(/** @type {string | null} */ (null));
  const activeTool = toolStop && !(toolStop === 'new-quote' && newQuoteOff) ? toolStop : 'replace';
  useEffect(() => {
    if (!ask || !popover.current) return;
    if (!popover.current.contains(document.activeElement)) {
      /** @type {HTMLButtonElement | null} */ (popover.current.querySelector('#file-confirm-no'))?.focus();
    }
  }, [ask, popover]);
  useAnnounce(note, noteLine);
  return (
    <>
      <div className="client-head">
        <button type="button" id="client-card" className="client-title" aria-controls="details-view" aria-expanded={detailsOpen}
          title={client?.name ? `${client.name} · Client details` : "Client details"} onClick={() => act.details()}>
          <span id="client-name" className="client-name" title={client?.title}>{client?.name ?? ''}</span>
          {client?.stateCode ? <>{" "}<span className="client-state">{client.stateCode}</span></> : null}
        </button>
        <p id="client-meta" className="client-meta" hidden={onRater || !client?.meta}>
          {client?.counts ? (
            <>
              <Count icon="driver" n={client.counts.drivers} one="driver" />
              <Count icon="truck" n={client.counts.vehicles} one="vehicle" />
              {client.counts.trailers ? <Count icon="trailer" n={client.counts.trailers} one="trailer" /> : null}
            </>
          ) : (client?.meta ?? '')}
        </p>
        <div className="client-tools">
          <DefaultsChip />
          <button type="button" id="open-pdf" className="icon-btn" aria-label="Intake PDF" title="Show the intake PDF" hidden={!client?.pdf} onClick={() => act.pdf()}>
            <span className="pdf-icon" aria-hidden="true">PDF</span>
          </button>
          <div className="file-tools" ref={tools} tabIndex={-1} role="toolbar" aria-label="File actions"
            onFocus={(e) => setToolStop(e.target.id)}
            onKeyDown={(e) => handleRovingKey(e, e.currentTarget, 'button', { onMove: (el) => setToolStop(el.id) })}>
            <button type="button" id="replace" className="icon-btn" aria-label={loadingPdf ? 'Reading PDF' : 'Change file'} title={loadingPdf ? 'Reading PDF…' : 'Change file: load another intake PDF'}
              tabIndex={activeTool === 'replace' ? 0 : -1} disabled={loadingPdf} onClick={() => act.replace()}>
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6m-8 10v-8m-3.5 3.5L12 10l3.5 3.5" /></svg>
            </button>
            <button type="button" id="new-quote" className="icon-btn" aria-label="New quote" title="New quote with this intake: forgets this quote’s fills, marks and clicks; keeps the intake, your corrections and checks"
              tabIndex={activeTool === 'new-quote' ? 0 : -1} disabled={loadingPdf || newQuoteOff} onClick={() => act.newQuote()}>
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6m-8 3v7m-3.5-3.5h7" /></svg>
            </button>
            <button type="button" id="clear-client" className="icon-btn" aria-label="Clear" title="Clear this client"
              tabIndex={activeTool === 'clear-client' ? 0 : -1} disabled={loadingPdf} onClick={() => act.clear()}>
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h18M9 6V3h6v3M5 6l1 14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-14M10 10v8m4-8v8" /></svg>
            </button>
          </div>
        </div>
        {/* Asked before work the agent did on this intake would go (askFile): a modal alertdialog
            popover under the button that asked, trapping Tab between Cancel and its action. */}
        <div id="file-confirm" ref={popover} className="file-confirm popover" role="alertdialog" aria-modal="true" aria-labelledby="file-confirm-title" aria-describedby="file-confirm-text" hidden={!ask}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.stopPropagation(); act.cancel(); return; }
            if (e.key !== 'Tab') return;
            const stops = /** @type {HTMLButtonElement[]} */ ([...e.currentTarget.querySelectorAll('button:not([hidden]):not(:disabled)')]);
            if (stops.length < 2) return;
            const first = stops[0];
            const last = stops.at(-1);
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
          }}>
          <p id="file-confirm-title" className="popover-title">{ASK_TITLES[askFrom] ?? 'Are you sure?'}</p>
          <p id="file-confirm-text" className="popover-text">{ask?.text ?? ''}</p>
          <div className="popover-actions">
            <button type="button" id="file-confirm-no" className="ghost" onClick={() => act.cancel()}>Cancel</button>
            <button type="button" id="file-confirm-yes" className={askFrom === 'clear-client' ? 'danger-solid' : 'primary'} onClick={() => act.yes()}>{ask?.yes ?? ''}</button>
          </div>
        </div>
      </div>
      <p id="client-note" ref={noteLine} className="client-note small" hidden={!note}>{note ?? ''}</p>
    </>
  );
}

// Draws the client's header into #client-root, before it returns.
function mountClient(host, act) {
  const root = createRoot(host);
  flushSync(() => root.render(<ClientHead act={act} />));
}

export { ClientHead, mountClient };
