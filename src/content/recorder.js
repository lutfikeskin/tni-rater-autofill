// Usage recorder, injected by the side panel into supported rater pages while an
// intake is loaded. Runs in the extension's isolated world, so the rater page's own scripts
// can't see it.
//
// Every 1.5 s it snapshots the visible form fields and reports what changed, plus page switches,
// to the side panel. The side panel decides what gets logged: typed text is compared with the
// intake there and thrown away. Nothing is stored here and nothing leaves the computer.
//
// A trusted input/change event identifies the exact control the agent changed. A gesture on that
// control remains a compatibility fallback for widgets which do not emit those events.
//
// GEICO (sales.geico.com) draws its radios and buttons inside open shadow roots: the snapshot
// reads through them, and every event is taken at the element it happened on (composedPath), not
// at the shadow host it reaches the window as.

/** @import { PanelMessage, PageMessage, RecorderEvent } from '../../types.js' */

import { oneLine } from '../kit/words.js';
import { controlForEvent, eventTarget, isControl, radioHost, shared } from './recorder/controls.js';
import { choiceText, describe, snapshot } from './recorder/fields.js';
import { buttons, buttonText, messages, pageKey, stepKey, unitForms, unitLists } from './recorder/page.js';

(() => {
  const VERSION = 16;
  const previous = globalThis.__raterRecorder;
  // A recorder left by an extension that was reloaded or updated can no longer reach the panel.
  const orphaned = previous?.alive?.() === false;
  let inheritedError;
  // The agent's edits a replaced recorder still held for a panel (`unheard`): this one keeps them.
  let inherited = [];
  if (previous) {
    // Report what changed since the recorder's last poll before reusing or replacing it, so an
    // edit that landed immediately before reinjection doesn't disappear into a new baseline: the
    // panel reinjects on every tab update, and an ExtJS combo pick fires no input/change event
    // (2026-10-20: a General Liability limit picked just before "Done with this coverage" was never
    // logged). A version-8 recorder has no poll: it flushes its trusted edits and rebaselines.
    // An older recorder whose poll throws (it reports nothing) is still replaced: its error is told
    // once this one is in place (CodeRabbit on PR #403).
    if (!orphaned) try { (previous.poll ?? previous.rebaseline)?.(); } catch (e) { inheritedError = e; }
    // Reusing the current recorder avoids resetting its listeners on every fill. Older versions
    // have no dispose hook, so rebaseline and leave the sole installed recorder in place rather
    // than starting a second timer that would duplicate usage events.
    if ((previous.version === VERSION && !orphaned) || typeof previous.dispose !== 'function') return;
    try { inherited = previous.unheard?.() ?? []; } catch { inherited = []; }
    previous.dispose();
  }

  const generation = Number(globalThis.__raterRecorderGeneration ?? 0) + 1;
  globalThis.__raterRecorderGeneration = generation;
  let api;
  let disposed = false;
  const isCurrent = () => !disposed
    && globalThis.__raterRecorderGeneration === generation
    && globalThis.__raterRecorder === api;

  const TICK_MS = 1500;

  let lastTrusted = 0;
  let lastTrustedControl = null;
  const trustedPending = new Map();
  const trustedImmediate = new Set();
  const eventListeners = [];
  // An exception in the recorder's poll, its listeners or what they schedule (a carrier's new markup
  // it can't read) would leave it quiet: the poll throws again each tick before its baseline moves,
  // and no agent edit is reported. Each one is told to the panel, which logs it as a `client_error`
  // where 'recorder', and the recorder goes on (audit 2026-11-07, LEARN-10). Only the message and the
  // stack, never the page's values. At most five messages, each told again on the later polls until
  // the panel says it took it (`logged` in its reply: a closed panel, or one with no intake, doesn't),
  // and at most 40 times (a minute) (CodeRabbit on PR #403).
  /** @type {Map<string, { msg: RecorderEvent, tries: number, logged: boolean, sending: boolean }>} */
  const errors = new Map();
  const tellErrors = () => {
    if (!isCurrent() || !chrome.runtime?.id) return;
    for (const told of errors.values()) {
      if (told.logged || told.sending || told.tries >= 40) continue;
      told.tries++;
      told.sending = true;
      Promise.resolve(chrome.runtime.sendMessage(/** @type {PanelMessage} */ ({ ra: 'usage', ...told.msg })))
        .then((reply) => { if (reply?.logged) told.logged = true; }, () => {})
        .finally(() => { told.sending = false; });
    }
  };
  const report = (e) => {
    try {
      const message = String(e?.message ?? e).slice(0, 300);
      if (!errors.has(message) && errors.size < 5) errors.set(message, { msg: { event: 'recorder_error', message, stack: String(e?.stack ?? '').slice(0, 2000) }, tries: 0, logged: false, sending: false });
      tellErrors();
    } catch { /* reporting must never throw */ }
  };
  const guarded = (fn) => (...args) => {
    try {
      return fn(...args);
    } catch (e) {
      report(e);
      return undefined;
    }
  };
  const listen = (type, listener) => {
    const own = guarded(listener);
    addEventListener(type, own, true);
    eventListeners.push([type, own]);
  };

  // The last trusted gesture, kept apart from lastTrusted (which a value event resets). While
  // paused it decides whose a trusted input/change is: the extension's own .click() on a radio or
  // checkbox fires trusted input/change too, with no gesture before it.
  // It must also be on that control: an agent edit on one field starts a follow-up fill, and the
  // fill's click on another radio within the 2 s is not the agent's.
  let lastGesture = -Infinity;
  let lastGestureTarget = null;
  let lastGestureControl = null;
  const GESTURE_TYPES = new Set(['pointerdown', 'keydown', 'paste', 'drop']);
  for (const type of ['pointerdown', 'mousedown', 'keydown', 'paste', 'drop']) {
    listen(type, (e) => {
      if (!e.isTrusted) return;
      const target = eventTarget(e);
      lastTrusted = Date.now();
      lastTrustedControl = controlForEvent(target);
      if (GESTURE_TYPES.has(type)) {
        lastGesture = lastTrusted;
        lastGestureTarget = target ?? null;
        // Mapped now: an ExtJS option pick resolves through the focused combo, valid only now.
        lastGestureControl = lastTrustedControl;
      }
    });
  }

  // Is the last gesture on this control? Its target is the control, a radio of its group (arrow
  // keys move the pick), its label (label[for] or a wrapping label; for a radio, the label of any
  // radio in its group), or an element holding no other control than it (or its radio group).
  const sameGroup = (a, b) => a === b || (!!a && !!b && a.type === 'radio' && b.type === 'radio'
    && !!a.name && a.name === b.name && (a.form ?? null) === (b.form ?? null));
  const gestureOn = (el) => {
    const target = lastGestureTarget;
    if (!target) return false;
    if (sameGroup(target, el) || sameGroup(lastGestureControl, el)) return true;
    const label = target.closest?.('label');
    if (label) {
      const forId = label.htmlFor || label.getAttribute?.('for');
      const linked = label.control ?? (forId ? document.getElementById?.(forId) : null)
        ?? label.querySelector?.('input, select, textarea');
      if (sameGroup(linked, el)) return true;
    }
    if (target === document.body || target === document.documentElement || !target.contains?.(el)) return false;
    return [...(target.querySelectorAll?.('input, select, textarea') ?? [])].every((x) => sameGroup(x, el));
  };

  const oneControlState = (el) => {
    if (!isControl(el)) return null;
    const type = (el.type || el.tagName).toLowerCase();
    if (type === 'radio' || type === 'checkbox') return `${type}:${el.checked ? '1' : '0'}:${String(el.value ?? '')}`;
    if (el.tagName?.toUpperCase() === 'SELECT') {
      const option = el.selectedOptions?.[0];
      return `select:${String(el.value ?? '')}:${oneLine(option?.text ?? '')}`;
    }
    return `text:${String(el.value ?? '')}`;
  };

  const isDiscreteControl = (el) => {
    if (!isControl(el)) return false;
    const type = (el.type || el.tagName).toLowerCase();
    if (type === 'radio' || type === 'checkbox' || el.tagName?.toUpperCase() === 'SELECT') return true;
    // A carrier's dropdown drawn as a text box (its adapter's `combo`: an ExtJS combo) is a pick too.
    return !!shared().combo?.(el);
  };

  // input/change fires after the native control has its new value. Store that value so a page
  // script which immediately changes the same control is not mistaken for the agent's answer.
  // Ordinary text waits for the existing poll, coalescing a typing sequence into one event;
  // discrete controls still flush immediately so follow-up questions can be detected promptly.
  // GEICO's radio input sits in a shadow root: its input event (composed) reaches the window as the
  // option host's, and its change event (not composed) doesn't reach it at all.
  const trustedValue = (e) => {
    const el = eventTarget(e);
    if (!isCurrent() || !e.isTrusted || !isControl(el)) return;
    // A select2 list's search box is no question: typing in it must not make the pick that follows
    // (before the next poll) look like the page's, as pending trusted input does.
    if (/\bselect2-search__field\b/.test(String(el.className ?? ''))) return;
    // While the kit puts answers in, a value event counts as the agent's only within 2 s of a
    // trusted gesture on that control (the rule of pagekit's guardEdits); otherwise it is the
    // fill's own click.
    if (paused && (Date.now() - lastGesture > 2000 || !gestureOn(el))) return;
    trustedPending.set(el, oneControlState(el));
    const discrete = isDiscreteControl(el);
    if (discrete) trustedImmediate.add(el);
    // Once an explicit value event exists, the broad gesture fallback must not classify another
    // control changed in the same polling window as manual.
    lastTrusted = 0;
    lastTrustedControl = null;
    if (!discrete) return;
    const flush = guarded(() => flushTrusted({ immediateOnly: true }));
    // A design-system option shows the pick on its host only once the page has handled the event,
    // after this capture listener: flushed in a later task, or the snapshot reads the old pick and
    // the agent's change is lost.
    if (radioHost(el)) setTimeout(flush, 0);
    else Promise.resolve().then(flush);
  };
  listen('input', trustedValue);
  listen('change', trustedValue);

  const isTop = window === window.top;

  let paused = false;
  let page = pageKey();
  // Read guarded: a page the recorder can't read yet still gets a recorder, which says why.
  let prev = guarded(snapshot)() ?? new Map();
  let prevMessages = guarded(messages)() ?? new Set();
  // The unit lists last seen. Not taken again on rebaseline: a list a fill's own Next drew while
  // the recorder was paused is news to the panel, which adds the next unit to it.
  let shownLists = unitLists();
  // The step headings last seen, so a move to another step is sent even when no answer changes and
  // no question appears with it (a step whose questions are still loading or in a closed section).
  let shownStep = isTop ? stepKey() : undefined;

  /** @param {RecorderEvent} msg */
  function send(msg) {
    if (!isCurrent()) return;
    if (!chrome.runtime?.id) { clearInterval(timer); return; } // extension was reloaded
    const sent = chrome.runtime.sendMessage(/** @type {PanelMessage} */ ({ ra: 'usage', ...msg }));
    // The agent's own edits must reach a panel, or no fill knows they are theirs: the panel answers
    // the changes it took ({ ok: true }); none answers while it is closed, follows another tab or
    // window, or has no intake. Those edits are kept (`unheard`) and sent again when a panel attaches
    // (resume) or a fill begins (pause), not lost as the baseline moves on.
    const agents = msg.event === 'field_changes' ? msg.changes.filter((c) => c.agent) : [];
    if (!agents.length) { sent?.catch?.(() => {}); return; }
    Promise.resolve(sent).then((reply) => { if (!reply?.ok) throw new Error('not taken'); })
      .catch(() => keepUnheard({ ...msg, changes: agents }));
  }

  // The agent's edits no panel took, by page and field: the first edit's `before` and the last
  // one's `after`, with the step and unit forms they were made on. At most MAX_UNHEARD, the oldest
  // going first. Only what a field change carries anyway; nothing is stored.
  const MAX_UNHEARD = 200;
  const unheard = new Map();
  function keepUnheard(msg) {
    if (disposed) return;
    for (const c of msg.changes) {
      const id = `${msg.page}\n${c.key}`;
      const was = unheard.get(id);
      unheard.delete(id);
      unheard.set(id, { page: msg.page, step: msg.step, forms: msg.forms ?? null, change: was ? { ...c, before: was.change.before } : c });
    }
    while (unheard.size > MAX_UNHEARD) unheard.delete(unheard.keys().next().value);
  }
  for (const x of inherited) if (x?.change?.key != null) keepUnheard({ page: x.page, step: x.step, forms: x.forms, changes: [x.change] });
  // Sent again as they were made, one message per page, step and unit forms; what no panel takes
  // this time is kept again (send).
  function sendUnheard() {
    if (!isCurrent() || !unheard.size) return;
    const groups = new Map();
    for (const x of unheard.values()) {
      const id = JSON.stringify([x.page, x.step ?? null, x.forms]);
      const group = groups.get(id) ?? { page: x.page, step: x.step, forms: x.forms, changes: [] };
      group.changes.push(x.change);
      groups.set(id, group);
    }
    unheard.clear();
    for (const g of groups.values()) send({ event: 'field_changes', page: g.page, step: g.step, forms: g.forms, changes: g.changes });
  }

  function changedFields(cur, explicitControls = null, skipControls = null) {
    const agent = Date.now() - lastTrusted < 3000 + TICK_MS;
    const changes = [];
    for (const [key, c] of cur) {
      if (skipControls && c.controls.some((el) => skipControls.has(el))) continue;
      const before = prev.get(key);
      // A field that just appeared (a follow-up question) isn't a change until it's answered.
      if (!before && !c.v) continue;
      // One that appears already answered (a step shown again, a lookup adding a row) was filled
      // by the page, never by the agent, even right after the agent clicked.
      if ((before?.v ?? '') !== c.v) {
        const manual = before && c.controls.some((el) => trustedPending.get(el) === oneControlState(el));
        changes.push({ key, q: c.q, label: c.label, kind: c.kind, combo: c.combo, ...(c.date ? { date: true } : {}), before: before?.v ?? '', after: c.v,
          agent: before ? (explicitControls ? manual : agent && c.controls.includes(lastTrustedControl)) : false });
      }
    }
    return changes;
  }

  function flushTrusted({ immediateOnly = false } = {}) {
    if (!isCurrent() || paused || !trustedPending.size) return;
    const pending = new Set([...trustedPending.keys()].filter((el) => !immediateOnly || trustedImmediate.has(el)));
    if (!pending.size) return;
    const nowPage = pageKey();
    const cur = snapshot();
    if (nowPage !== page) {
      pageChanged(nowPage, cur);
      prev = cur;
      return;
    }
    // Keep the old baseline for deferred text controls when a discrete choice flushes first.
    // Otherwise the later poll would see no difference and lose the coalesced text event.
    const deferred = immediateOnly
      ? new Set([...trustedPending.keys()].filter((el) => !pending.has(el))) : new Set();
    const changes = changedFields(cur, pending, deferred);
    const appeared = [...cur.entries()]
      .filter(([key, c]) => !prev.has(key) && (!immediateOnly || !c.controls.some((el) => deferred.has(el))))
      .map(([key]) => key);
    for (const [key, c] of cur) if (!c.controls.some((el) => deferred.has(el))) prev.set(key, c);
    if (changes.length) send({ event: 'field_changes', page, step: stepKey(), forms: unitForms(), changes });
    if (appeared.length) send({ event: 'new_fields', page, step: stepKey(), keys: appeared });
    for (const el of pending) {
      trustedPending.delete(el);
      trustedImmediate.delete(el);
    }
  }

  function tick() {
    if (!isCurrent() || paused) return;
    const nowPage = pageKey();
    const cur = snapshot();
    if (nowPage !== page) {
      pageChanged(nowPage, cur);
      prev = cur;
      return;
    }
    const pending = trustedPending.size ? new Set(trustedPending.keys()) : null;
    const changes = changedFields(cur, pending);
    const appeared = [...cur.keys()].filter((k) => !prev.has(k));
    const removed = [...prev.keys()].filter((k) => !cur.has(k));
    prev = cur;
    const shown = messages();
    const newMessages = [...shown].some((m) => !prevMessages.has(m));
    prevMessages = shown;
    if (changes.length) send({ event: 'field_changes', page, step: stepKey(), forms: unitForms(), changes });
    // A trusted value event is valid for one snapshot only. This also drops controls that were
    // replaced by a redraw before the poll, keeping an old element from authorizing later edits.
    trustedPending.clear();
    trustedImmediate.clear();
    // New questions (follow-ups revealed by an answer, or a panel that opened): the side panel
    // may fill them automatically.
    if (appeared.length) send({ event: 'new_fields', page, step: stepKey(), keys: appeared });
    // Questions that went away (hidden, disabled or removed by an answer): the panel records the
    // page's layout again, so both sides of a follow-up question are seen.
    if (removed.length) send({ event: 'removed_fields', page, keys: removed });
    if (newMessages) send({ event: 'new_messages', page });
    // A unit list drawn, or its rows changed: the panel may add the next intake unit to it.
    const lists = unitLists();
    if (lists !== shownLists) {
      shownLists = lists;
      if (lists) send({ event: 'list_shown', page, step: stepKey() });
    }
    // The agent moved to another step of a one-address application (AmWINS' Drivers and Vehicles
    // tabs): the panel shows that step's report (live run 2026-10-19).
    if (isTop) {
      const step = stepKey();
      if (step !== shownStep) {
        shownStep = step;
        if (step) send({ event: 'step_shown', page, step });
      }
    }
  }

  // Only the top frame reports page switches; embedded frames (ads, trackers) would be noise.
  function pageChanged(nowPage, cur) {
    trustedPending.clear();
    trustedImmediate.clear();
    if (isTop) send({ event: 'page_view', page: nowPage, from: page, step: stepKey(), fields: cur.size, title: document.title });
    page = nowPage;
    prevMessages = messages();
  }

  // After a pause (autofill running) the page may have moved on; report that, then start fresh.
  function rebaseline() {
    if (!isCurrent()) return;
    // ensureRecorder() can reinject this script immediately after a native change, before the
    // microtask flush runs. Emit that trusted change before replacing the baseline.
    flushTrusted();
    const cur = snapshot();
    if (pageKey() !== page) pageChanged(pageKey(), cur);
    prev = cur;
    prevMessages = messages();
    trustedPending.clear();
    trustedImmediate.clear();
  }

  // The pause ends (the fill or AI answer is done). What the agent changed themselves meanwhile is
  // reported first, as theirs: a trusted value still on its control (a question the pause revealed
  // included; a value a page script replaced since is the page's). The extension's own answers
  // were logged by the panel as it gave them, so the rest becomes the new baseline unreported,
  // and the questions they revealed are not announced as new (the fill answered them).
  // Told to resume while not paused (the panel attaching, after reinjecting it): nothing on the page
  // is the extension's, so what changed since the last poll is reported as a poll would, and the
  // step on screen is sent again: a reused recorder had sent it to the panel before, and a panel
  // that was closed and opened again doesn't know it (GEICO's steps all share /quote).
  function resume() {
    if (!isCurrent()) return;
    sendUnheard();
    if (!paused) {
      shownStep = undefined;
      tick();
      return;
    }
    paused = false;
    if (trustedPending.size && pageKey() === page) {
      const changes = [];
      for (const [key, c] of snapshot()) {
        if (!c.controls.some((el) => trustedPending.get(el) === oneControlState(el))) continue;
        const before = prev.get(key)?.v ?? '';
        if (before !== c.v) changes.push({ key, q: c.q, label: c.label, kind: c.kind, combo: c.combo, ...(c.date ? { date: true } : {}), before, after: c.v, agent: true });
      }
      if (changes.length) send({ event: 'field_changes', page, step: stepKey(), forms: unitForms(), changes });
    }
    trustedPending.clear();
    trustedImmediate.clear();
    rebaseline();
  }

  // Buttons and links the agent clicks themselves (Continue, Recalculate, Print, a lookup): the
  // review sees a helper the extension didn't click and a Continue the agent pressed. The
  // extension's own clicks are untrusted and never reported. Only the button's text (60
  // characters), the step on screen and the unit forms on it (element names, no values; the panel
  // logs neither the forms nor more than the text).
  listen('click', (e) => {
    if (!isCurrent() || !e.isTrusted) return;
    // The button on the click's path, also inside a shadow root: the click reaches the window as the
    // <gds-button> host's, which is no button, and was never reported (2026-10-20 GEICO captures).
    const selector = buttons();
    const el = (e.composedPath?.() ?? []).find((n) => n.matches?.(selector)) ?? e.target?.closest?.(selector);
    if (!el) return;
    const text = buttonText(el).slice(0, 60);
    // With the unit forms on screen (element names only), so a discarded form lets go of its unit (W44-05).
    if (text) send({ event: 'agent_click', page, step: stepKey(), text, forms: unitForms() });
  });

  const timer = setInterval(guarded(() => { tellErrors(); tick(); }), TICK_MS);
  /** @type {ReturnType<typeof setTimeout> | null} */
  let resumeTimer = null;
  const cancelResume = () => {
    if (resumeTimer != null) {
      if (typeof clearTimeout === 'function') clearTimeout(resumeTimer);
      resumeTimer = null;
    }
  };

  const onMessage = guarded(/** @param {PageMessage} msg */ (msg, _sender, sendResponse) => {
    if (!isCurrent() || msg?.ra !== 'recorder') return;
    // The agent's edits no panel took go first, so the fill about to begin leaves them alone.
    if (msg.cmd === 'pause') { cancelResume(); sendUnheard(); paused = true; sendResponse?.({ ok: true }); }
    // Acknowledge resume immediately and defer the Shadow DOM snapshot (rebaseline/tick) so
    // `tellRecorder('resume')` does not time out on slow devices (W51-02).
    if (msg.cmd === 'resume') {
      sendResponse?.({ ok: true });
      cancelResume();
      resumeTimer = setTimeout(guarded(() => { resumeTimer = null; resume(); }), 0);
    }
  });
  chrome.runtime.onMessage.addListener(onMessage);

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearInterval(timer);
    cancelResume();
    trustedPending.clear();
    trustedImmediate.clear();
    unheard.clear();
    eventListeners.forEach(([type, listener]) => removeEventListener?.(type, listener, true));
    chrome.runtime.onMessage.removeListener?.(onMessage);
  }

  api = {
    version: VERSION,
    rebaseline,
    // A poll now, as the timer's (nothing while paused: resume reports the agent's edits then).
    poll: guarded(tick),
    dispose,
    alive: () => !!chrome.runtime?.id,
    // The agent's edits no panel took yet, for a recorder that replaces this one.
    unheard: () => [...unheard.values()],
    // Reading only (docs/developer-recording.md).
    read: { controlForEvent, describe, choiceText, stepKey, pageKey, buttonText, buttons },
  };
  globalThis.__raterRecorder = api;
  if (inheritedError) report(inheritedError);

  if (isTop) send({ event: 'page_view', page, from: null, step: stepKey(), fields: prev.size, title: document.title });
})();
