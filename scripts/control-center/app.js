// The control center's page (scripts/control-center.mjs serves it): draws the snapshot the server
// keeps (scripts/lib/control-center/center.mjs), runs its actions, and looks up one quote's records
// (scripts/lib/control-center/lookup.mjs). Every value from the data is escaped (esc) before it
// reaches the page: labels and report texts come from agents' logs. An intake PDF dropped on the
// Lookup view is hashed here and only its SHA-256 is sent: the file never leaves the page.

import { $, snap, api, token, refreshSnapshot } from './snapshot.js';
import { navigation } from './navigation.js';
import { head } from './header.js';
import { LABELS, clock } from './format.js';
import { overview } from './overview.js';
import { analytics } from './analytics.js';
import { lookupView, openQuote, runLookup, drawLookup, lookFile } from './lookup.js';
import { look } from './quote.js';
import { sales } from './sales.js';
import { server } from './server.js';
import { usage } from './usage.js';
import { actions, actionsNote, progressHtml, consoleHtml, elapsed } from './actions.js';

/** @type {string|null} */
let shownRun = null;

const VIEWS = /** @type {Record<string, () => string>} */ ({
  overview,
  sales,
  lookup: lookupView,
  analytics,
  usage,
  server,
  actions: () => actions(shownRun),
});
// Number shortcuts follow the same order as the web tabs.
const KEYS = Object.fromEntries(
  Object.keys(VIEWS).map((viewName, index) => [index + 1, viewName]),
);
function navigate(/** @type {string} */ name) {
  navigation.view = name;
  history.replaceState(null, '', `#${name}`);
  render(true);
}
let drawn = '';
/** Draws the view. A live update (not `fresh`) leaves the Lookup view as it is: its result is the reader's, not the snapshot's. */
function render(fresh = false) {
  if (!snap) return;
  head();
  if (!VIEWS[navigation.view]) navigation.view = 'overview';
  for (const tab of document.querySelectorAll('.step'))
    tab.setAttribute(
      'aria-selected',
      String(/** @type {HTMLElement} */ (tab).dataset.view === navigation.view),
    );
  $('#view-title').textContent = LABELS[navigation.view];
  document.title = `${LABELS[navigation.view]} · TNI Control Center`;
  if (navigation.view === 'lookup' && drawn === 'lookup' && !fresh) return;
  drawn = navigation.view;
  const scroll = window.scrollY;
  const open = [...document.querySelectorAll('details.how[open]')].map(
    (d) => d.closest('.card')?.querySelector('h2')?.textContent,
  );
  $('#view').innerHTML = VIEWS[navigation.view]();
  for (const d of document.querySelectorAll('details.how'))
    if (open.includes(d.closest('.card')?.querySelector('h2')?.textContent))
      d.setAttribute('open', '');
  window.scrollTo(0, scroll);
  const con = document.getElementById('console');
  if (con) con.scrollTop = con.scrollHeight;
}

let pending = 0;
async function load() {
  clearTimeout(pending);
  try {
    await refreshSnapshot();
    render();
  } catch (e) {
    $('#ctx').textContent =
      `Could not read the control center: ${/** @type {Error} */ (e).message}`;
  }
}
const soon = () => {
  clearTimeout(pending);
  pending = window.setTimeout(load, 400);
};

document.addEventListener('click', async (ev) => {
  const el = /** @type {HTMLElement|null} */ (
    /** @type {HTMLElement} */ (ev.target).closest(
      '[data-view],[data-run],[data-stop],[data-show],[data-lookup],[data-quote],[data-filter],#refresh',
    )
  );
  if (!el) return;
  if (el.dataset.view) {
    navigate(el.dataset.view);
    $('#view').focus({ preventScroll: true });
    return;
  }
  if (el.dataset.lookup) {
    showLookup();
    runLookup(el.dataset.lookup);
    return;
  }
  if (el.dataset.quote) {
    openQuote(el.dataset.quote);
    return;
  }
  if (el.dataset.filter) {
    look.filter = el.dataset.filter;
    drawLookup();
    return;
  }
  if (el.id === 'refresh') {
    el.setAttribute('disabled', '');
    try {
      await api('/api/refresh', { method: 'POST' });
      await load();
    } finally {
      el.removeAttribute('disabled');
    }
    return;
  }
  if (el.dataset.show) {
    shownRun = el.dataset.show;
    const run = await api(`/api/runs/${encodeURIComponent(shownRun)}`);
    const i = snap.runs.findIndex((/** @type {any} */ r) => r.id === run.id);
    if (i >= 0) snap.runs[i].tail = run.lines;
    render();
    return;
  }
  if (el.dataset.stop) {
    await api('/api/stop', { method: 'POST' });
    return;
  }
  if (el.dataset.run) {
    const word = el.dataset.confirm;
    let confirm;
    if (word) {
      confirm = await ask(el.dataset.label ?? '', el.dataset.does ?? '', word);
      if (confirm === null) return;
    }
    try {
      const { id } = await api(`/api/actions/${encodeURIComponent(el.dataset.run)}`, {
        method: 'POST',
        body: JSON.stringify({ confirm }),
      });
      shownRun = id;
      await load();
    } catch (e) {
      alert(/** @type {Error} */ (e).message);
    }
  }
});

/** The typed confirmation for an action that changes something outside this computer. */
function ask(/** @type {string} */ label, /** @type {string} */ does, /** @type {string} */ word) {
  const dlg = /** @type {HTMLDialogElement} */ ($('#confirm'));
  const input = /** @type {HTMLInputElement} */ ($('#confirm-word'));
  const go = /** @type {HTMLButtonElement} */ ($('#confirm-go'));
  $('#confirm-title').textContent = label;
  $('#confirm-text').textContent = does;
  $('#confirm-need').textContent = word;
  input.value = '';
  go.disabled = true;
  input.oninput = () => {
    go.disabled = input.value.trim() !== word;
  };
  dlg.showModal();
  input.focus();
  return new Promise((resolve) => {
    dlg.onclose = () =>
      resolve(dlg.returnValue === 'go' && input.value.trim() === word ? word : null);
  });
}

document.addEventListener('keydown', (ev) => {
  if (ev.target instanceof HTMLInputElement || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (KEYS[ev.key]) {
    navigate(KEYS[ev.key]);
  }
});

// The lookup's form: a pasted id, or a PDF chosen or dropped (hashed here; only the hash is sent).
document.addEventListener('submit', (ev) => {
  const id = /** @type {HTMLElement} */ (ev.target).id;
  if (id !== 'look-form' && id !== 'find') return;
  ev.preventDefault();
  const input = /** @type {HTMLInputElement} */ ($(id === 'find' ? '#find-q' : '#look-q'));
  const q = input.value.trim();
  if (!q) return;
  if (id === 'find') {
    input.value = '';
    showLookup();
  }
  runLookup(q);
});
/** Switches to the Lookup view, from the header's finder or a Records button. */
function showLookup() {
  if (navigation.view === 'lookup') return;
  navigate('lookup');
  window.scrollTo(0, 0);
}
document.addEventListener('change', (ev) => {
  const input = /** @type {HTMLInputElement} */ (ev.target);
  if (input.id === 'look-file') {
    lookFile(input.files?.[0]);
    input.value = '';
  }
});
// A file dragged anywhere on the page is caught, so a drop that misses doesn't open the PDF in the
// tab; only a drop on the Lookup view's zone or the header's finder is looked up.
for (const type of ['dragover', 'dragleave', 'drop']) {
  window.addEventListener(type, (ev) => {
    const dt = /** @type {DragEvent} */ (ev).dataTransfer;
    if (!dt || ![...dt.types].includes('Files')) return;
    ev.preventDefault();
    const drop = /** @type {HTMLElement|null} */ (
      /** @type {HTMLElement} */ (ev.target).closest?.('#drop, #find')
    );
    if (type === 'dragover') dt.dropEffect = drop ? 'copy' : 'none';
    for (const zone of document.querySelectorAll('#drop, #find'))
      zone.classList.toggle('over', type === 'dragover' && zone === drop);
    if (type === 'drop' && drop) {
      if (drop.id === 'find') showLookup();
      lookFile(dt.files?.[0]);
    }
  });
}

const stream = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
stream.addEventListener('update', soon);
stream.addEventListener('run', (ev) => {
  const e = JSON.parse(/** @type {MessageEvent} */ (ev).data);
  const run = snap?.runs?.find((/** @type {any} */ r) => r.id === e.id);
  if (!run || e.done) return soon();
  // A server from before the progress bar sends no step: the bar then waits for the next load.
  if (typeof e.step === 'number' && e.step !== run.step) {
    run.step = e.step;
    const bar = document.getElementById('progress');
    if (bar && bar.dataset.id === run.id) bar.outerHTML = progressHtml(run);
    head();
  }
  if (e.line !== null) {
    run.tail.push(e.line);
    if (run.tail.length > 400) run.tail.shift();
    const con = document.getElementById('console');
    if (con && navigation.view === 'actions' && (shownRun ?? snap.runs[0]?.id) === e.id) {
      con.innerHTML = consoleHtml(run.tail);
      con.scrollTop = con.scrollHeight;
    }
  }
});
setInterval(() => {
  if (snap) head();
}, 30_000);
// While an action runs: its time in the sidebar and under its bar, once a second.
setInterval(() => {
  const r = (snap?.runs ?? []).find((/** @type {any} */ x) => x.status === 'running');
  if (!r) return;
  const n = document.getElementById('note-actions');
  if (n) n.textContent = actionsNote(r);
  const bar = document.getElementById('progress');
  const t = document.getElementById('elapsed');
  if (t && bar?.dataset.id === r.id) t.textContent = clock(elapsed(r));
}, 1000);
load();
