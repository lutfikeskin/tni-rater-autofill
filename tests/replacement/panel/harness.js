// The side panel as the extension runs it, for one test: a fresh copy of its modules (nothing left
// over from another test), loaded against the stand-in chrome.* (chrome-fake.js) and the panel's
// own page. Passing the same FakeChrome again is the panel reopened: its storage is still there.
import fs from 'node:fs';
import path from 'node:path';
import { vi } from 'vitest';
import { makeChrome } from './chrome-fake.js';

const PAGE = fs.readFileSync('sidepanel/sidepanel.html', 'utf8');

// No test reaches the network: the panel uploads usage events and asks TNI's server for AI reviews
// on its own timers. A test that answers fetch stubs it (vi.stubGlobal); everything else is offline.
globalThis.fetch = () => Promise.reject(new TypeError('Failed to fetch (offline in tests)'));

/**
 * Sets some of the panel's state (or any object's) for a test: only the fields a test needs.
 * @param {object} target
 * @param {Record<string, unknown>} patch
 */
export const put = (target, patch) => Object.assign(target, patch);

/**
 * The events of one type the usage log was given, as plain records.
 * @param {object[]} events
 * @param {string} type
 * @returns {Record<string, unknown>[]}
 */
export const eventsOf = (events, type) =>
  events.map((e) => /** @type {Record<string, unknown>} */ (e)).filter((e) => e.type === type);

/**
 * The styles the panel's page loads, in order: each stylesheet its <link>s name, with the
 * stylesheets their import rules bring in, wherever the rules live. CSS has no other way to be
 * tested here (jsdom draws nothing), so checks on the panel's look read this text.
 * @returns {string}
 */
export function panelStylesheet() {
  const page = new DOMParser().parseFromString(PAGE, 'text/html');
  /** @param {string} file @param {Set<string>} seen @returns {string} */
  const read = (file, seen) => {
    if (seen.has(file)) return '';
    seen.add(file);
    const css = fs.readFileSync(file, 'utf8');
    return css.replace(/@import\s+(?:url\()?\s*['"]?([^'")\s]+)['"]?\s*\)?[^;]*;/g, (_, href) =>
      read(path.join(path.dirname(file), href), seen),
    );
  };
  const seen = new Set();
  return [...page.querySelectorAll('link[rel="stylesheet"]')]
    .map((link) => read(path.join('sidepanel', link.getAttribute('href') ?? ''), seen))
    .join('\n');
}

/** navigator.locks, which jsdom lacks: one holder per name at a time, in the order asked. */
function installLocks() {
  /** @type {Map<string, Promise<unknown>>} */
  const held = new Map();
  const locks = {
    /** @param {string} name @param {unknown} optionsOrFn @param {() => unknown} [maybeFn] */
    request(name, optionsOrFn, maybeFn) {
      const fn =
        typeof optionsOrFn === 'function' ? /** @type {() => unknown} */ (optionsOrFn) : maybeFn;
      if (!fn) return Promise.reject(new TypeError('a lock needs a callback'));
      const before = held.get(name) ?? Promise.resolve();
      const run = before.then(
        () => fn(),
        () => fn(),
      );
      held.set(name, run);
      return run;
    },
  };
  Object.defineProperty(globalThis.navigator, 'locks', { value: locks, configurable: true });
}

/**
 * Loads a fresh copy of the panel's modules.
 * @param {{ chrome?: import('./chrome-fake.js').FakeChrome | null, search?: string }} [options]
 *   chrome: the stand-in to run against (null: outside the extension, as the preview runs it);
 *   search: the panel page's query (`?window=popup` for a panel popped out).
 */
export async function loadPanel({ chrome = makeChrome(), search = '' } = {}) {
  vi.resetModules();
  globalThis.chrome = /** @type {typeof globalThis.chrome} */ (
    /** @type {unknown} */ (chrome?.api)
  );
  window.history.replaceState(null, '', `/sidepanel/sidepanel.html${search}`);
  document.body.innerHTML = new DOMParser().parseFromString(PAGE, 'text/html').body.innerHTML;
  installLocks();
  const [
    core,
    coordinator,
    fill,
    fillChecks,
    scope,
    reportModel,
    reportRows,
    usage,
    tab,
    intake,
    record,
    assistant,
    live,
    window_,
    devRecording,
    usagePanel,
    pdfView,
    usageLog,
    messages,
  ] = await Promise.all([
    import('../../../sidepanel/panel/core.js'),
    import('../../../sidepanel/panel/coordinator.js'),
    import('../../../sidepanel/panel/fill.js'),
    import('../../../sidepanel/panel/fill-checks.js'),
    import('../../../sidepanel/panel/scope.js'),
    import('../../../sidepanel/panel/report-model.js'),
    import('../../../sidepanel/panel/report-rows.js'),
    import('../../../sidepanel/panel/usage.js'),
    import('../../../sidepanel/panel/tab.js'),
    import('../../../sidepanel/panel/intake.js'),
    import('../../../sidepanel/panel/record.js'),
    import('../../../sidepanel/panel/assistant.js'),
    import('../../../sidepanel/panel/live.js'),
    import('../../../sidepanel/panel/window.js'),
    import('../../../sidepanel/panel/dev-recording.js'),
    import('../../../sidepanel/panel/usage-panel.js'),
    import('../../../sidepanel/panel/pdf-view.js'),
    import('../../../sidepanel/usage-log.js'),
    import('../../../sidepanel/panel/messages.js'),
  ]);
  return {
    chrome,
    core,
    coordinator,
    fill,
    fillChecks,
    scope,
    reportModel,
    reportRows,
    usage,
    tab,
    intake,
    record,
    assistant,
    live,
    window: window_,
    devRecording,
    usagePanel,
    pdfView,
    usageLog,
    messages,
  };
}
