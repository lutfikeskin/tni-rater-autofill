// Report gestures and field choices without storing typed text or password events.
import { isPassword, num, round, scroll, viewport, when } from './measurements.js';

export function traceInteractions({ read, isTop, listen, push, flush }) {
  const NAMED_KEYS = new Set(['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);
  const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph']);
  // Where an element is: its box in the viewport, and its height on the page (`docY`), by which the
  // report tells whether answers went down the page.
  const box = (el) => {
    try {
      const r = el.getBoundingClientRect();
      return { x: num(r.left), y: num(r.top), w: num(r.width), h: num(r.height), docY: num(r.top + (window.scrollY ?? 0)) };
    } catch { return null; }
  };
  // Where a question is: its own box, or, for one drawn with no size and a label on screen (a radio
  // or checkbox shown by its label), the label's, so the report can tell its order down the page.
  const fieldBox = (el) => {
    const own = box(el);
    if (!own || own.w || own.h) return own;
    const label = [...(el.labels ?? [])].find((l) => l.getClientRects?.().length);
    return label ? box(label) ?? own : own;
  };

  // What an event was on: the question, as the recorder names it, else the button (its words, as the
  // recorder's agent_click reads them), else the element's tag.
  function targetOf(e) {
    const path = e.composedPath?.() ?? [e.target];
    const el = path[0];
    let control = null;
    try { control = read.controlForEvent(el); } catch { /* not a control */ }
    // An input that is a button (Progressive's Select Product(s), Add Products to Quote) is named
    // by its words, as a button.
    if (control && /^(button|submit|reset|image)$/i.test(control.type ?? '')) {
      return { button: { text: String(control.value || control.alt || control.getAttribute?.('aria-label') || '').trim().slice(0, 60), rect: box(control) } };
    }
    if (control) {
      if (isPassword(control)) return { password: true };
      let field;
      try { field = read.describe(control); } catch { field = { key: null, q: null, kind: null, label: '' }; }
      return { control, field: { key: field.key, q: field.q, kind: field.kind, label: field.label, rect: fieldBox(control) } };
    }
    const selector = read.buttons();
    const button = path.find((n) => n?.matches?.(selector));
    if (button) return { button: { text: read.buttonText(button).slice(0, 60), rect: box(button) } };
    return { other: { tag: String(el?.tagName ?? '').toLowerCase() || null } };
  }
  const about = (/** @type {{ field?: object, button?: object, other?: object }} */ { field, button, other }) => (field ? { field } : button ? { button } : { other });

  // The last trusted gesture on each control: a value event long after it (or with none) is the
  // page's or the extension's (the recorder's rule; the report judges, from `trusted` and this).
  const gestures = new WeakMap();

  for (const type of ['pointerdown', 'click']) {
    listen(window, type, (e) => {
      const target = targetOf(e);
      if (target.password) return;
      if (e.isTrusted && target.control) gestures.set(target.control, when(e));
      push(type === 'click' ? 'click' : 'pointer', { trusted: !!e.isTrusted, x: num(e.clientX), y: num(e.clientY), ...about(target) }, e);
    });
  }

  listen(window, 'keydown', (e) => {
    if (!e.isTrusted || MODIFIERS.has(e.key)) return;
    const target = targetOf(e);
    if (target.password) return;
    if (target.control) gestures.set(target.control, when(e));
    // Space types a character in a text box (printable); on a radio, a box or a button it picks.
    const key = e.key === ' ' ? (target.field?.kind === 'text' ? null : 'Space') : NAMED_KEYS.has(e.key) ? e.key : null;
    const mods = ['ctrlKey', 'altKey', 'metaKey', 'shiftKey'].filter((m) => e[m]).map((m) => m.replace('Key', ''));
    push('key', { ...(key ? { key } : { printable: String(e.key ?? '').length === 1 }), ...(mods.length ? { mods } : {}), ...about(target) }, e);
  });

  for (const type of ['input', 'change']) {
    listen(window, type, (e) => {
      const target = targetOf(e);
      if (!target.control || target.password) return;
      const g = gestures.get(target.control);
      const base = { trusted: !!e.isTrusted, gestureMs: g == null ? null : round(when(e) - g), ...about(target) };
      // A choice's words once the page has shown it: a GEICO option shows its pick on its host only
      // after the page has handled the event (as the recorder reads it, a task later).
      setTimeout(() => {
        let value = null;
        try { value = read.choiceText(target.control); } catch { /* unreadable */ }
        push(type, value == null ? { ...base, len: String(target.control.value ?? '').length } : { ...base, value }, e);
      }, 0);
    });
  }

  for (const [type, kind] of [['focusin', 'focus'], ['focusout', 'blur']]) {
    listen(window, type, (e) => {
      const target = targetOf(e);
      if (!target.control || target.password) return;
      push(kind, about(target), e);
    });
  }

  // Scrolling, at most one event per 100 ms per scrolled thing: the window's position and the page's
  // height, or a scrolled element's own offset. A text box scrolling its own text as it's typed into
  // isn't the page moving.
  const scrolling = new Map();
  listen(window, 'scroll', (e) => {
    const el = e.target && e.target !== document && e.target !== window && e.target.nodeType === 1 ? e.target : null;
    if (/^(INPUT|TEXTAREA)$/.test(el?.tagName ?? '')) return;
    const which = el ?? window;
    if (scrolling.has(which)) return;
    scrolling.set(which, setTimeout(() => {
      scrolling.delete(which);
      push('scroll', el
        ? { el: { tag: el.tagName.toLowerCase(), id: el.id || null }, top: num(el.scrollTop), left: num(el.scrollLeft) }
        : { ...scroll(), height: num(document.documentElement?.scrollHeight) });
    }, 100));
  });

  // The tab shown or hidden: once, from its top frame (every frame of it sees the same).
  if (isTop) listen(document, 'visibilitychange', (e) => push('visible', { state: document.visibilityState }, e));
  for (const type of ['pageshow', 'pagehide']) {
    listen(window, type, (e) => {
      if (isTop) push('visible', { state: type === 'pagehide' ? 'hidden' : document.visibilityState, why: type }, e);
      if (type === 'pagehide') flush();
    });
  }
  // Pasting or dropping into a box is the person's too (as the recorder counts gestures).
  for (const type of ['paste', 'drop']) {
    listen(window, type, (e) => {
      const target = targetOf(e);
      if (e.isTrusted && target.control && !target.password) gestures.set(target.control, when(e));
    });
  }
  let resizing = null;
  listen(window, 'resize', () => {
    if (resizing) return;
    resizing = setTimeout(() => { resizing = null; push('resize', viewport()); }, 200);
  });


  return function stopInteractions() {
    clearTimeout(resizing);
    for (const timer of scrolling.values()) clearTimeout(timer);
  };
}
