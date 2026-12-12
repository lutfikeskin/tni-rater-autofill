// The developer recording's trace (docs/developer-recording.md): injected by the side panel next to
// the recorder, in its isolated world and every frame, only while a recording runs (unpacked
// builds). It watches and never acts: it clicks nothing, sets no value and dispatches no event.
//
// Each event is stamped with the page's own clock at the moment it happened (an input event's
// timeStamp), in milliseconds, and sent to the panel in small batches; the panel redacts and stores
// them. It names a question as the recorder does (the recorder's readers, `__raterRecorder.read`),
// so a recording's keys and labels are the usage log's. Typed characters are never kept: a text
// box's change keeps its length, a key its name (Enter, Tab…) or only that it was a printable one;
// nothing at all is kept for a password box.
//
// Alongside what the person does: what the page did (its DOM changes as bursts, the questions they
// drew or took away, its own requests) and what the extension's fill said it did (pagekit.js
// `kitTrace`: its waits, answers and presses), so a recording shows where a quote's time went.

/** @import { PanelMessage, PageMessage } from '../../types.js' */

import { round, scroll, viewport, when } from './trace/measurements.js';
import { traceInteractions } from './trace/interactions.js';
import { traceMutations } from './trace/mutations.js';

(() => {
  const VERSION = 2;
  const previous = globalThis.__raterTrace;
  if (previous?.version === VERSION && previous.alive?.()) return;
  previous?.dispose?.();
  // The recorder (version 12 on) is injected with this file, before it, in the same world.
  const read = globalThis.__raterRecorder?.read;
  // An empty frame (about:blank, as the agents' site has two of) has nothing to record.
  if (!read || /^about:/.test(location.href ?? '')) return;

  const isTop = window === window.top;
  const BATCH_MS = 250;
  // Kept while no panel takes them (closed, reloading); past this the oldest go, and the next batch
  // says how many (`dropped`). With no panel taking them for a minute, the trace stops: a panel opened
  // again doesn't take up the recording, and offers to save what it had written.
  const MAX_BUFFER = 2000;
  const ORPHAN_MS = 60_000;
  let failingSince = 0;

  let disposed = false;
  let seq = 0;
  let buffer = [];
  let dropped = 0;
  let timer = null;
  const listeners = [];
  const listen = (target, type, fn) => { target.addEventListener(type, fn, true); listeners.push([target, type, fn]); };

  function push(kind, fields, e) {
    if (disposed) return;
    buffer.push({ kind, t: when(e), seq: ++seq, ...fields });
    if (buffer.length > MAX_BUFFER) { buffer.shift(); dropped++; }
    if (!timer) timer = setTimeout(flush, BATCH_MS);
  }

  function flush() {
    timer = null;
    if (!buffer.length || !chrome.runtime?.id) return;
    const events = buffer;
    const lost = dropped;
    buffer = [];
    dropped = 0;
    // The panel answers a batch it took; none (no panel, or one not recording this tab) keeps it.
    // `v`, `recorder`: which trace and recorder wrote them, for the recording's manifest.
    chrome.runtime.sendMessage(/** @type {PanelMessage} */ ({ ra: 'trace', events, dropped: lost, v: VERSION, recorder: globalThis.__raterRecorder?.version ?? null })).then((reply) => {
      if (!reply?.ok) throw new Error('not taken');
      failingSince = 0;
    }).catch(() => {
      failingSince ||= performance.now();
      if (performance.now() - failingSince > ORPHAN_MS) { dispose(); return; }
      const all = [...events, ...buffer];
      dropped += lost + Math.max(0, all.length - MAX_BUFFER);
      buffer = all.slice(-MAX_BUFFER);
      if (!timer && !disposed) timer = setTimeout(flush, 2000);
    });
  }

  const stopInteractions = traceInteractions({ read, isTop, listen, push, flush });

  // The page and, in the top frame, the step on screen (GEICO's progress bar, AmWINS' headings; null
  // while they can't be read, as mid-redraw), looked at twice a second.
  const stepNow = () => { try { return isTop ? read.stepKey() ?? null : null; } catch { return null; } };
  // The path without its ids, as the page key has none (an application's number), each part decoded:
  // the panel redacts a client's name as words, which `Sam%20Smith` isn't (review of PR #257).
  const decoded = (p) => String(p ?? '').split('/').map((part) => { try { return decodeURIComponent(part); } catch { return part; } }).join('/');
  const idless = (p) => decoded(p).replace(/\/(?:[0-9a-f]{8}-[0-9a-f-]{27,}|\d{3,})(?=\/|$)/gi, '/:id');
  const pathOf = () => idless(location.pathname);
  let page = read.pageKey();
  let step = stepNow();
  // A document the trace is in from its load (`fresh`: put in within LOAD_MS of its navigation,
  // as the panel does on each load, and the first trace in it): its first `page` is stamped at its
  // navigation start (`injectedAt`: when the trace was put in), a `load` says how it loaded, and
  // the requests it made before the trace are read from the browser's buffer (REC-03, 2026-11-07:
  // a full page load's time and its first requests, often the slow part, were charged to the step
  // before or lost). Once per document: a trace put in again doesn't read them twice.
  const LOAD_MS = 30_000;
  let nav = null;
  try { nav = performance.getEntriesByType?.('navigation')?.[0] ?? null; } catch { /* no timing */ }
  const fresh = !!nav && performance.now() < LOAD_MS && !globalThis.__raterTraceLoaded;
  globalThis.__raterTraceLoaded = true;
  const navAt = (ms) => (typeof ms === 'number' && ms > 0 ? round(performance.timeOrigin + ms) : null);
  push('page', { page, path: pathOf(), title: document.title, step, top: isTop, viewport: viewport(), scroll: scroll(), ...(fresh ? { injectedAt: round(performance.timeOrigin + performance.now()) } : {}) },
    fresh ? { at: performance.timeOrigin } : undefined);
  // `how`: navigate, reload or back_forward; when the server's answer ended (`response`), the
  // document was ready (DOMContentLoaded) and loaded (load), each null while not yet.
  if (fresh) {
    push('load', { how: /^(navigate|reload|back_forward|prerender)$/.test(String(nav.type)) ? nav.type : null, response: navAt(nav.responseEnd),
      ready: navAt(nav.domContentLoadedEventEnd), loaded: navAt(nav.loadEventEnd) }, { at: performance.timeOrigin });
  }
  const watch = setInterval(() => {
    if (!chrome.runtime?.id) { dispose(); return; }
    const nowPage = read.pageKey();
    if (nowPage !== page) {
      push('page', { page: nowPage, from: page, path: pathOf(), title: document.title, step: stepNow(), top: isTop });
      page = nowPage;
    }
    const nowStep = stepNow();
    if (isTop && nowStep !== step) {
      push('step', { step: nowStep, from: step });
      step = nowStep;
    }
    // A component that has its shadow root only now (below).
    lateRoots();
  }, 500);

  const { lateRoots, endBurst, stopMutations } = traceMutations({ read, push });

  // The page's own requests (fetch or XHR to its origin), each as it finishes: its path without the
  // query or ids, when it started (the event's time) and ended, and the HTTP status the server
  // answered (`status`; 0 when the browser doesn't say, as for an opaque response), so a carrier's
  // own error shows (REC-20, 2026-11-07). One still running isn't seen.
  const recordRequests = (entries) => {
    for (const r of entries) {
      if (!/^(fetch|xmlhttprequest)$/.test(r.initiatorType) || !String(r.name).startsWith(`${location.origin}/`)) continue;
      let p = '';
      try { p = new URL(r.name).pathname; } catch { continue; }
      const status = Number.isInteger(r.responseStatus) ? { status: r.responseStatus } : {};
      push('request', { path: idless(p), end: round(performance.timeOrigin + r.responseEnd), ms: round(r.responseEnd - r.startTime), via: r.initiatorType === 'fetch' ? 'fetch' : 'xhr', ...status }, { timeStamp: r.startTime });
    }
  };
  let requests = null;
  try {
    requests = new PerformanceObserver((list) => recordRequests(list.getEntries()));
    requests.observe({ type: 'resource', buffered: fresh });
  } catch { requests = null; }

  // What the extension's fill says (pagekit.js `kitTrace`), by its own time: a JSON string from
  // whichever world the kit runs in. The page could dispatch the same event, so each is built
  // afresh from its documented fields: a number or a yes/no only as one, a fixed word only as one
  // of its words, a step's kind only as one of the plan's (the carriers' rules and the kit's; a
  // kind not listed here is shown as none, never kept as text: a shape let `sam-smith` through,
  // review of PR #258). Nothing the page gave is passed on as it is; a long one, or one missing
  // what it must say, is left out (review of PR #257).
  const WAITS_FOR = new Set(['answer', 'round', 'load', 'before-load', 'rated', 'continue', 'drawn', 'start', 'helper', 'continued', 'keep', 'reset', 'pager', 'quiet-end', 'kept', 'put-back', 'reopen', 'address', 'list']);
  const STEP_KINDS = new Set(['action', 'address-suggest', 'bool', 'choice', 'date', 'first-option', 'int', 'money', 'phone', 'pick-not', 'radio',
    'search-select', 'selected-option', 'state', 'text']);
  const TIMING = ['ms', 'settleMs', 'ajax', 'revealed', 'removed', 'changed'];
  // A fill report code (FailCode: `answer.not-kept`, `page.unsettled`…): two lowercase words and a dot.
  const FAIL_CODE = /^[a-z]+\.[a-z-]{1,30}$/;
  const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
  const words = (s, max) => (typeof s === 'string' ? s.slice(0, max) : null);
  function kitSaid(said) {
    const nums = (from, keys) => Object.fromEntries(keys.filter((k) => isNum(from[k])).map((k) => [k, from[k]]));
    const yesNo = (from, keys) => Object.fromEntries(keys.filter((k) => typeof from[k] === 'boolean').map((k) => [k, from[k]]));
    const has = (x) => !!x && typeof x === 'object';
    // `source`: an AI apply's or the agent's panel answer's (the kit's `answer`), none for a fill.
    const source = said.source === 'ai' || said.source === 'agent' ? { source: said.source } : {};
    if (said.what === 'run') return { what: 'run', ...yesNo(said, ['on', 'halted']), ...nums(said, ['steps', 'filled', 'failed', 'leftRequired', 'blockers', 'unknown']), ...source };
    if (said.what === 'press') return { what: 'press', button: { text: words(said.button?.text, 60) ?? '' }, ...(said.how === 'page' || said.how === 'kit' ? { how: said.how } : {}) };
    if (said.what === 'wait') {
      // `stopped`: the agent stopped the fill while it waited (adapter.js settle's `abort`).
      if (!isNum(said.start) || !isNum(said.ms) || !['quiet', 'limit', 'stopped'].includes(said.ended)) return null;
      const held = has(said.held) ? { held: { busy: said.held.busy === true, changing: said.held.changing === true, requests: said.held.requests === true } } : {};
      return { what: 'wait', why: WAITS_FOR.has(said.why) ? said.why : null, start: said.start, ms: said.ms, ended: said.ended,
        ...nums(said, ['quietMs', 'maxMs', 'lastChange', 'lastHeld']), ...yesNo(said, ['requests', 'settled']), ...held };
    }
    if (said.what === 'answer') {
      if (!has(said.field) || !isNum(said.start)) return null;
      const timing = has(said.timing) ? { timing: { ...nums(said.timing, TIMING), ...yesNo(said.timing, ['batch']) } } : {};
      return { what: 'answer', field: { key: words(said.field.key, 200), label: words(said.field.label, 200) ?? '' },
        stepKind: STEP_KINDS.has(said.stepKind) ? said.stepKind : null, start: said.start,
        ...yesNo(said, ['ok']), ...nums(said, ['applyMs']), ...timing, ...source,
        // Why it didn't take, only as the fill report's code (FailCode, REC-01): never words of the page.
        ...(typeof said.code === 'string' && FAIL_CODE.test(said.code) ? { code: said.code } : {}) };
    }
    return null;
  }
  listen(document, 'rater-trace', (e) => {
    const text = typeof e.detail === 'string' ? e.detail : '';
    if (!text || text.length > 4000) return;
    let said;
    try { said = JSON.parse(text); } catch { return; }
    if (!said || typeof said !== 'object' || !isNum(said.t)) return;
    const fields = kitSaid(said);
    if (fields) push('kit', fields, { timeStamp: said.t - performance.timeOrigin });
  });

  // Stop: what is buffered goes, then nothing more. Requests the browser finished but hasn't
  // handed the observer yet are taken first: disconnecting drops them (review of PR #257).
  const onMessage = (/** @type {PageMessage} */ msg) => {
    if (msg?.ra !== 'trace' || msg.cmd !== 'stop') return;
    endBurst();
    try { recordRequests(requests?.takeRecords?.() ?? []); } catch { /* none to take */ }
    flush();
    dispose();
  };
  chrome.runtime.onMessage.addListener(onMessage);

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearInterval(watch);
    clearTimeout(timer);
    stopInteractions();
    stopMutations();
    requests?.disconnect();
    for (const [target, type, fn] of listeners) target.removeEventListener(type, fn, true);
    chrome.runtime.onMessage.removeListener?.(onMessage);
    if (globalThis.__raterTrace === api) delete globalThis.__raterTrace;
  }

  const api = { version: VERSION, alive: () => !disposed && !!chrome.runtime?.id, dispose, flush };
  globalThis.__raterTrace = api;
})();
