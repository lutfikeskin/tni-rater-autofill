// @ts-check
// Home shows the remaining setup tasks. Each link opens the relevant control in Settings.
// One part of the panel; sidepanel.js mounts it in #setup-root (mountSetup), renderHealth says it
// (state.health.checklist).
import { createRoot } from './panel-root.jsx';
import { flushSync } from 'react-dom';
import { useStore } from 'zustand';
import { panelStore } from './state-store.js';

/** @typedef {{ id: string, label: string, done: boolean, focus: string | null }} SetupItem */

// `act.open(focus)`: open Settings at that box (openSettings).
/** @param {{ act: { open: (focus: string) => void } }} props */
function SetupCard({ act }) {
  /** @type {SetupItem[] | null} */
  const items = useStore(panelStore, (s) => s.health?.checklist ?? null);
  const remaining = items?.filter((x) => !x.done);
  if (!remaining?.length) return null;
  return (
    <section id="setup-card" className="setup-card" aria-labelledby="setup-card-title">
      <h3 id="setup-card-title">Finish setting up</h3>
      <ul className="setup-list">
        {remaining.map((x) => (
          <li key={x.id} data-item={x.id}>
            <span className="setup-label">{x.label}</span>
            {x.focus && <button type="button" className="link small" onClick={() => act.open(x.focus)}>Set up</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

// Draws the checklist into `host`, before it returns.
/** @param {Element} host @param {{ open: (focus: string) => void }} act */
function mountSetup(host, act) {
  const root = createRoot(host);
  flushSync(() => root.render(<SetupCard act={act} />));
}

export { SetupCard, mountSetup };
