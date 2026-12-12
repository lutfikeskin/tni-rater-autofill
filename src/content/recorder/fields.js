// Read the same field identity, label and selection for snapshots and event traces.
import { humanize, oneLine } from '../../kit/words.js';
import { deepAll, radioHost, radioOn, shared, slotText } from './controls.js';

const SKIP_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image', 'file', 'password', 'search']);
// A search box that is an address question is recorded, as pagekit collects it: GEICO's street
// box (type=search with its suggestion list). A site search or a select2 list's filter box is not.
const ADDRESS_SEARCH = 'input[type=search][aria-autocomplete=list][aria-controls]:not(.select2-search__field)';

// The page's own question id: the carrier's (its adapter's `keys.question`: Duck Creek's, from the
// element id), else one a field name carries.
const questionId = (el) => shared().keys?.question?.(el)
  ?? el.name?.match(/^[a-z]+_([0-9A-F]+)(\||$)/i)?.[1]?.toUpperCase() ?? null;

const fieldKey = (el, q, radio) => {
  try {
    if (typeof globalThis.__raterFieldKey === 'function') {
      return globalThis.__raterFieldKey(el, { q, radio });
    }
  } catch { /* fall through to the stable legacy key */ }
  return q ?? ((radio ? el.name : el.name || el.id) || '');
};

const isVisible = (el) => el.getClientRects().length > 0 || [...(el.labels ?? [])].some((l) => l.getClientRects().length);

// Nearest text before the field (Duck Creek puts the question text just above its answers).
function textBefore(el) {
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  w.currentNode = el;
  for (let i = 0; i < 12 && w.previousNode(); i++) {
    const p = w.currentNode.parentElement;
    // Skip other fields' answers, validation messages and bare numbers (ZIPs, dates).
    if (!p || p.closest('script, style, option, label, button, [role=alert], [class*="error"], [class*="invalid"], [class*="boxLabel"], [class*="cb-label"], [aria-hidden="true"], .sr-only, .visually-hidden, help-icon, [class*="help-text"]')) continue;
    const t = oneLine(w.currentNode.nodeValue);
    if (t.length > 2 && !/^[\d\s/().,$-]+$/.test(t) && !/^(mm\/dd\/yyyy|continue|back|next)$/i.test(t)) return t.slice(0, 160);
  }
  return '';
}

// A question's caption as the carrier draws it (its adapter's `caption`: Progressive's c_<id>
// label, which pagekit reads from ExtJS where this isolated world can't). textBefore skips labels.
const captionOf = (el) => shared().caption?.(el) || '';

// A design-system radio group's question (GEICO), as pagekit's radioGroupLabel reads it: the
// [slot=legend] child of the nearest element around the option. The option's own shadow root has
// no text before its radio, so textBefore finds nothing there.
function legendFor(control) {
  for (let n = radioHost(control), i = 0; n && i < 4; n = n.parentElement ?? n.getRootNode?.()?.host ?? null, i++) {
    const text = slotText(n, 'legend');
    if (text) return text;
  }
  return '';
}

// GEICO's data-model name (field-key.js), without the render number its name and id carry.
const dataName = (el) => {
  try { return globalThis.__raterFieldKey?.dataName?.(el) ?? null; } catch { return null; }
};
const refName = (el) => {
  try { return globalThis.__raterFieldKey?.ref?.(el)?.split('.').pop() ?? null; } catch { return null; }
};

const labels = new Map();
// el: the field, or a radio's group; control: the field's own control (a radio of the group).
function labelFor(key, el, control = el) {
  if (!labels.has(key)) {
    const own = oneLine([...(el.labels ?? [])].map((l) => l.textContent).join(' ') || el.getAttribute('aria-label') || '');
    const radioOwn = el.type === 'radio' ? '' : own;
    const name = dataName(control) || refName(control);
    labels.set(key, captionOf(control) || legendFor(control) || radioOwn || textBefore(el)
      || el.placeholder || (name ? humanize(name) : own || el.name) || '');
  }
  return labels.get(key);
}

// A carrier's dropdown drawn as a text box (its adapter's `combo`: an ExtJS combo, never a date
// picker, whose text is typed).
const isCombo = (el) => !!shared().combo?.(el);
// A date control: native <input type="date">, common date-picker inputs (.datepicker-input,
// data-type="date"), or the carrier adapter's own `date` hook (ExtJS calendar triggers, GEICO's
// <gds-date-input-wrapper>). Keeps kind 'text' so values are never logged, and carries `date: true`
// so the panel logs one event per change instead of coalescing as free text.
const isDate = (el, type) => type === 'date'
  || !!el?.classList?.contains?.('datepicker-input')
  || el?.getAttribute?.('data-type')?.toLowerCase() === 'date'
  || !!shared().date?.(el);

function radioText(el) {
  return oneLine([...(el.labels ?? [])].map((label) => label.textContent).join(' '))
    || slotText(radioHost(el), 'label')
    || el.value;
}

function snapshot() {
  const out = new Map();
  for (const el of deepAll(document, 'input, select, textarea')) {
    const type = (el.type || el.tagName).toLowerCase();
    if ((SKIP_TYPES.has(type) && !(type === 'search' && el.matches?.(ADDRESS_SEARCH))) || el.disabled || !isVisible(el)) continue;
    const q = questionId(el);
    if (type === 'radio') {
      const key = fieldKey(el, q, true);
      const entry = out.get(key) ?? { key, q, kind: 'radio', label: labelFor(key, el.closest('[role=radiogroup], fieldset') ?? el, el), v: '', controls: [] };
      if (!entry.controls.includes(el)) entry.controls.push(el);
      if (radioOn(el)) entry.v = radioText(el);
      out.set(key, entry);
      continue;
    }
    const key = fieldKey(el, q, false);
    let kind = 'text';
    let combo;
    let date;
    let v = el.value;
    if (el.tagName === 'SELECT') {
      kind = 'select';
      const o = el.selectedOptions[0];
      v = o && o.value !== '' ? oneLine(o.text) : '';
    } else if (type === 'checkbox') {
      kind = 'checkbox';
      v = el.checked ? 'checked' : 'unchecked';
    } else if (isCombo(el)) {
      // The box text, which can be a search typed into it, not a pick. Flagged so the side panel
      // logs it as a choice only when it's one of the combo's options.
      kind = 'select';
      combo = true;
    } else if (isDate(el, type)) {
      date = true;
    }
    out.set(key, { key, q, kind, combo, ...(date ? { date: true } : {}), label: labelFor(key, el), v: String(v ?? ''), controls: [el] });
  }
  return out;
}

// A control as the snapshot names it (its key, question id, kind and label), and the words of the
// choice it shows (null for a text box): for the developer recording's trace (trace.js), so a
// recording names a question exactly as this recorder and the usage log do.
const describe = (el) => {
  const type = (el.type || el.tagName).toLowerCase();
  const q = questionId(el);
  if (type === 'radio') {
    const key = fieldKey(el, q, true);
    return { key, q, kind: 'radio', label: labelFor(key, el.closest?.('[role=radiogroup], fieldset') ?? el, el) };
  }
  const key = fieldKey(el, q, false);
  const kind = el.tagName === 'SELECT' || isCombo(el) ? 'select' : type === 'checkbox' ? 'checkbox' : 'text';
  return { key, q, kind, label: labelFor(key, el) };
};
const choiceText = (el) => {
  const type = (el.type || el.tagName).toLowerCase();
  if (type === 'radio') return radioOn(el) ? radioText(el) : null;
  if (type === 'checkbox') return el.checked ? 'checked' : 'unchecked';
  if (el.tagName === 'SELECT') { const o = el.selectedOptions?.[0]; return o && o.value !== '' ? oneLine(o.text) : ''; }
  return null;
};

export { choiceText, describe, snapshot };
