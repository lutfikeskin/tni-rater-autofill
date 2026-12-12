// @ts-check
import { oneLine, squash, humanize } from './text.js';
import { adapter, closestOwn, fieldRef, dataName } from './adapter.js';
import {
  CONTROL_SELECTOR,
  deepQueryAll,
  isVisible,
  safeMatches,
  radioHost,
  slotText,
} from './dom-tree.js';
import { labelFor, radioGroupLabel, textOutsideControls, isRequired } from './dom-labels.js';

/**
 * @typedef {object} PageControlOption
 * @property {Element} [el]
 * @property {string} text
 * @property {string} [value]
 * @property {any} [widget]
 * @property {Element | null} [host]
 */

/**
 * @typedef {object} PageControl
 * @property {'text' | 'checkbox' | 'radio' | 'select'} kind
 * @property {HTMLElement} el
 * @property {string} type
 * @property {any} [widget]
 * @property {string | null} [label]
 * @property {boolean} [nameOnly]
 * @property {number | string | null} [q]
 * @property {string | null} [ref]
 * @property {string | null} [row]
 * @property {string} [text]
 * @property {string} [hint]
 * @property {boolean} [required]
 * @property {string | null} [vehicle]
 * @property {string | null} [vehicleId]
 * @property {HTMLInputElement[]} [radios]
 * @property {PageControlOption[]} [options]
 */

export const SKIP_INPUT_TYPES = new Set([
  'hidden',
  'submit',
  'button',
  'reset',
  'image',
  'file',
  'password',
  'search',
]);
export const ADDRESS_SEARCH =
  'input[type=search][aria-autocomplete=list][aria-controls]:not(.select2-search__field)';
export const REVIEW_LISTS = ['unknown', 'failed', 'noData', 'leftRequired', 'checks'];
export const VEHICLE_LABEL = /^(?:19|20)\d{2}\s+\S/;

/**
 * Returns the stable field key for control c.
 * @param {PageControl} c
 * @returns {string}
 */
export function fieldKey(c) {
  return globalThis.__raterFieldKey(c.el, { q: c.q });
}

export function shownControl(controls, cond) {
  const re = cond.label ? new RegExp(cond.label, 'i') : null;
  return controls.find((x) => x.ref === cond.field && (!re || re.test(x.text ?? ''))) ?? null;
}

export const otherStep = (el) => {
  const tab = closestOwn(el, 'otherStep');
  return !!tab && !isVisible(tab);
};

/** @type {string[]} */
let hiddenOk = [];
export const getHiddenOk = () => hiddenOk;
export const setHiddenOk = (val) => {
  hiddenOk = val ? [].concat(val) : [];
};

let controlReads = 0;
export const getControlReads = () => controlReads;

const hiddenOf = new WeakMap();
const hiddenKeySets = new WeakMap();

/**
 * Harvests all interactive form controls currently rendered on screen.
 * @returns {PageControl[]}
 */
export function collectControls() {
  controlReads++;
  const a = adapter();
  /** @type {PageControl[]} */
  const out = [];
  /** @type {Map<string, PageControl>} */
  const groups = new Map();
  /** @type {Map<PageControl, string>} */
  const rawLabels = new Map();
  const hidden = [];
  for (const el of deepQueryAll(document, CONTROL_SELECTOR)) {
    const hEl = /** @type {HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement} */ (el);
    const type =
      hEl.tagName === 'INPUT' ? (hEl.type || 'text').toLowerCase() : hEl.tagName.toLowerCase();
    if (
      hEl.tagName === 'INPUT' &&
      SKIP_INPUT_TYPES.has(type) &&
      !(type === 'search' && safeMatches(hEl, ADDRESS_SEARCH))
    )
      continue;
    if (hEl.disabled || (!isVisible(hEl) && !hiddenOk.some((sel) => safeMatches(hEl, sel)))) {
      hidden.push(hEl);
      continue;
    }
    const widget = a.widget(hEl);
    if (type === 'radio') {
      const widgetGroup = a.radioGroup(widget);
      const key = widgetGroup
        ? a.groupKey(widgetGroup)
        : `${hEl.form ? 'f' : ''}:${globalThis.__raterFieldKey(hEl)}|${hEl.name ?? ''}`;
      let g = groups.get(key);
      if (!g) {
        g = { kind: 'radio', el: hEl, type, radios: [], widget: widgetGroup };
        groups.set(key, g);
        out.push(g);
      }
      g.radios.push(/** @type {HTMLInputElement} */ (hEl));
      continue;
    }
    /** @type {PageControl} */
    const c = {
      kind: hEl.tagName === 'SELECT' ? 'select' : type === 'checkbox' ? 'checkbox' : 'text',
      el: hEl,
      type,
      widget,
    };
    const choices = a.choices(widget);
    if (choices) {
      c.kind = 'select';
      c.options = choices;
    }
    c.label = a.label(widget, c.kind, hEl) ?? labelFor(hEl);
    c.nameOnly =
      !!c.label &&
      (c.label === oneLine(humanize(hEl.name || hEl.id)) ||
        (!!dataName(hEl) && c.label === oneLine(humanize(dataName(hEl)))));
    c.q = a.question(widget, hEl);
    c.ref = fieldRef(hEl);
    out.push(c);
  }
  for (const g of groups.values()) {
    g.options = g.radios.map((r) => {
      const item = a.widget(r);
      const host = radioHost(r);
      return {
        el: r,
        widget: item,
        host,
        text:
          a.optionText(item) ||
          oneLine([...(r.labels ?? [])].map(textOutsideControls).join(' ')) ||
          slotText(host, 'label') ||
          r.value,
        value: r.value,
      };
    });
    const optionTexts = g.options.map((o) => o.text);
    g.label = a.label(g.widget, 'radio', g.el) ?? radioGroupLabel(g.radios, optionTexts);
    // The displayed label is the clean caption; "required" reads the page's own text, `*` included.
    rawLabels.set(
      g,
      a.label(g.widget, 'radio', g.el) ?? radioGroupLabel(g.radios, optionTexts, true),
    );
    g.q =
      a.question(g.widget, g.el) ??
      String(/** @type {HTMLInputElement} */ (g.el).name).match(/^[a-z]+_([0-9A-F]+)/)?.[1] ??
      null;
    g.ref = g.radios.map(fieldRef).find(Boolean) ?? null;
  }
  for (const c of out) {
    c.text = squash(c.label);
    c.hint = humanize(
      dataName(c.el) || /** @type {HTMLInputElement} */ (c.el).name || c.el.id || '',
    );
    c.required = a.required(c.widget, c.el) || isRequired(c.el, rawLabels.get(c) ?? c.label);
  }
  const rowVehicle = new Map();
  for (const c of out) {
    c.row = a.row(c.widget, c.el);
    if (!c.row || !VEHICLE_LABEL.test(c.label ?? '')) continue;
    rowVehicle.set(
      c.row,
      rowVehicle.has(c.row) && rowVehicle.get(c.row) !== c.text ? null : c.text,
    );
  }
  const rowIds = out.some((c) => c.row) ? (a.rowIds?.() ?? null) : null;
  for (const c of out) {
    c.vehicle = VEHICLE_LABEL.test(c.label ?? '')
      ? c.text
      : (c.row && rowVehicle.get(c.row)) || null;
    c.vehicleId = (c.row && rowIds?.get(c.row)) || null;
  }
  hiddenOf.set(out, hidden);
  return out;
}

export function hiddenKeys(controls) {
  let keys = hiddenKeySets.get(controls);
  if (!keys) {
    const a = adapter();
    keys = new Set(
      (hiddenOf.get(controls) ?? []).map((el) =>
        globalThis.__raterFieldKey(el, { q: a.question(a.widget(el), el) }),
      ),
    );
    hiddenKeySets.set(controls, keys);
  }
  return keys;
}

const keyIndexes = new WeakMap();
export function keyIndex(controls) {
  let index = keyIndexes.get(controls);
  if (!index) {
    index = new Map();
    for (const c of controls) {
      const key = fieldKey(c);
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(c);
    }
    keyIndexes.set(controls, index);
  }
  return index;
}

export function controlOf(index, key, label) {
  const same = index.get(key) ?? [];
  if (same.length < 2) return { c: same[0] ?? null, sure: true };
  const own = same.filter((x) => x.label === label);
  return { c: own[0] ?? same[0], sure: own.length === 1 };
}
