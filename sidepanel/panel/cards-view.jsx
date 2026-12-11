// The cards at the top of the page view in React: the rater to open while the tab in front is none,
// another rater's tab in front while the panel stays on the quote tab (showHeldNote),
// then what's wrong or different about this tab's quote, above its answers: the client's current
// insurance with this carrier (showCarrierNote), the quote's state against the intake's
// (showStateNote), a quote not started with this intake (showOwnerNote), the carrier's stop or
// the agent's step (showStopPage), review mode (showReviewMode) and the last fill that didn't
// finish (renderSteps). Drawn from what those say (state.cards, each card as issueSaid in
// coordinator.js puts it).
// One part of the panel; sidepanel.js mounts it (mountCards).
import { createRoot } from './panel-root.jsx';
import { flushSync } from 'react-dom';
import { useStore } from 'zustand';
import { panelStore } from './state-store.js';
import { screenFor } from './screen.js';
import { HelpLink } from './help-link.jsx';
import { ratersFor } from '../../src/carriers.js';
import { productOf } from '../../src/products.js';

// A card: its tone ('' red, 'warn', 'info', 'quiet'), title, what it says, its notes, what it
// compares side by side, and its buttons. The panel's other cards are drawn with it too (notes-view.jsx).
function IssueCard({ tone, title, text, notes, sections = [], compare, actions, role, help = null }) {
  return (
    <div className={`issue${tone ? ` ${tone}` : ''}`} role={role}>
      <div className="issue-head">
        <span className="bang" aria-hidden="true">{tone === 'info' ? 'i' : '!'}</span>
        <div className="issue-text">
          <span className="issue-title">{title}</span>
          {text ? <span>{text}</span> : null}
          {notes.map((note, i) => <span key={`${i}:${note}`} className="small-note">{note}</span>)}
          {sections.map((s, i) => (
            <div key={`s${i}`} className="issue-section">
              {s.heading ? <span className="issue-section-head">{s.heading}</span> : null}
              <ul className="issue-list">{s.items.map((item, j) => <li key={j}>{item}</li>)}</ul>
            </div>
          ))}
        </div>
        {help ? <HelpLink topic={help} /> : null}
      </div>
      {compare.length ? <div className="compare">{compare.map(([k, v], i) => <span key={i}><span className="k">{`${k}:`}</span>{` ${v}`}</span>)}</div> : null}
      {actions.length ? (
        <div className="issue-actions">
          {actions.map((a) => <button key={a.label} type="button" className={a.className} onClick={a.onClick}>{a.label}</button>)}
        </div>
      ) : null}
    </div>
  );
}

// The cards above the answers, in this order, each in its place (`id`), hidden while it says nothing.
const NOTES = [
  // Another rater's tab in front while the panel stays on the quote tab (tab.js showHeldNote).
  { name: 'held', id: 'held-note' },
  { name: 'carrier', id: 'carrier-note' },
  { name: 'state', id: 'state-note' },
  // The tab's quote wasn't started with this intake (coordinator.js showOwnerNote, quote-owner.js).
  { name: 'owner', id: 'owner-note' },
  // Answers filled before the agent corrected the intake (coordinator.js showStaleNote, GAP-01).
  { name: 'stale', id: 'stale-note' },
  // agent defaults: whose defaults this quote fills with (sidepanel/panel/agent-defaults/store.js).
  { name: 'defaults', id: 'defaults-note' },
  { name: 'stop', id: 'stop-note' },
  { name: 'review', id: 'review-note' },
  { name: 'fill', id: 'fill-error' },
];

// `cards.waiting`: why there is nothing to fill here (no rater in front), or null. Under it, each
// rater's logo (its `display`, carriers.js) is a button that opens its agent site in a new tab
// (`act.portal`, with the URL): a page the agent asked for, where nothing is filled by itself.
/** @param {{ act?: { portal?: (url: string) => void } }} props */
function Cards({ act = {} }) {
  const cards = useStore(panelStore, (s) => s.cards) ?? {};
  const product = useStore(panelStore, (s) => productOf(s.intake?.record));
  const screen = useStore(panelStore, screenFor);
  const raters = ratersFor(product);
  return (
    <>
      <div id="fill-waiting" className="pane waiting" hidden={cards.waiting == null}>
        <p id="fill-waiting-text" className="muted">{cards.waiting ?? ''}</p>
        <div className="rater-logos">
          {raters.map(({ id, name, display }) => (
            <button key={id} type="button" className="rater-logo" data-carrier={id} title={`Open ${name} in a new tab`}
              onClick={() => act.portal?.(display.portalUrl)}><img src={display.logo} alt={name} /></button>
          ))}
        </div>
      </div>
      <div id="issues" className="issues">
        {NOTES.map(({ name, id }) => (
          <div key={id} id={id} hidden={!cards[name]}>
            {cards[name] ? <IssueCard {...cards[name]} help={name === 'owner' && screen === 'owner' ? 'page' : null} /> : null}
          </div>
        ))}
      </div>
    </>
  );
}

// Draws the cards into their place at the top of the page view (#cards-root), before it returns.
/** @param {HTMLElement} host @param {{ portal?: (url: string) => void }} [act] */
function mountCards(host, act = {}) {
  const root = createRoot(host);
  flushSync(() => root.render(<Cards act={act} />));
}

export { Cards, IssueCard, mountCards };
