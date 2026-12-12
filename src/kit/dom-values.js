// @ts-check
import { oneLine, isPlaceholderOption } from './text.js';
import { adapter } from './adapter.js';
import { hasPrivateOptions } from '../redaction.js';
import { sectionOf } from './dom-labels.js';

export function optionsOf(c) {
  if (c.options) return c.options;
  if (c.kind === 'select')
    return [.../** @type {HTMLSelectElement} */ (c.el).options].map((o) => ({
      el: o,
      text: oneLine(o.text),
      value: o.value,
    }));
  return [];
}

export function describe(c) {
  const options =
    /agent|producer/i.test(c.label ?? '') || hasPrivateOptions(c)
      ? []
      : [
          ...new Set(
            optionsOf(c)
              .map((o) => o.text)
              .filter((t) => t && !isPlaceholderOption(t)),
          ),
        ];
  return {
    options,
    section: sectionOf(c.el),
    current: c.kind === 'text' ? (textValue(c.el) ? 'has a value' : null) : selectedText(c),
  };
}

export const optionOn = (o) =>
  o.widget
    ? !!adapter().value(o.widget, o.el)
    : o.host
      ? o.host.hasAttribute('checked')
      : o.el.checked;

const MASK_ONLY = /^(?:[\s_\-/.()#*]|MM|DD|YYYY|YY)*$/i;
export const textValue = (el) => {
  const value = /** @type {HTMLInputElement} */ (el).value ?? '';
  return MASK_ONLY.test(value) ? '' : value;
};

export function hasValue(c) {
  if (c.kind === 'radio') return c.options.some(optionOn);
  if (c.widget && c.kind === 'select') return adapter().holds(c.widget, c.el, isPlaceholderOption);
  if (c.kind === 'text') return textValue(c.el).trim() !== '';
  if (c.kind === 'checkbox') return /** @type {HTMLInputElement} */ (c.el).checked;
  const o = /** @type {HTMLSelectElement} */ (c.el).selectedOptions?.[0];
  return !!o && o.value !== '' && !isPlaceholderOption(o.text);
}

export function selectedText(c) {
  if (c.kind === 'checkbox')
    return /** @type {HTMLInputElement} */ (c.el).checked ? 'checked' : 'unchecked';
  if (c.kind === 'radio') return c.options.find(optionOn)?.text ?? null;
  if (c.widget) return adapter().shown(c.widget);
  if (c.kind === 'select' && /** @type {HTMLSelectElement} */ (c.el).multiple) {
    return (
      [.../** @type {HTMLSelectElement} */ (c.el.selectedOptions ?? [])]
        .map((x) => oneLine(x.text))
        .filter((t) => t && !isPlaceholderOption(t))
        .join('; ') || null
    );
  }
  const o = /** @type {HTMLSelectElement} */ (c.el).selectedOptions?.[0];
  return o && !isPlaceholderOption(o.text) ? oneLine(o.text) : null;
}

export function invalidControl(c) {
  if (
    c.el.getAttribute('aria-invalid') === 'true' ||
    /** @type {HTMLInputElement} */ (c.el).validity?.valid === false
  )
    return true;
  const widget = c.widget ?? adapter().groupOf(c.options?.[0]);
  return !!widget && adapter().invalid(widget);
}

export function shownNow(c) {
  if (c.kind === 'checkbox')
    return (
      c.widget ? !!adapter().value(c.widget, c.el) : /** @type {HTMLInputElement} */ (c.el).checked
    )
      ? 'checked'
      : 'unchecked';
  if (c.kind === 'text')
    return textValue(c.el) || (c.widget ? String(adapter().value(c.widget, c.el) ?? '') : '');
  return selectedText(c) ?? '';
}

export function textFor(step, c) {
  const v = step.value;
  switch (step.kind) {
    case 'bool':
      return v ? 'Yes' : 'No';
    case 'date': {
      const m = String(v).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      return m && c.type === 'date' ? `${m[3]}-${m[1]}-${m[2]}` : String(v);
    }
    case 'phone':
      return c.el.maxLength > 0 && c.el.maxLength <= 10 ? String(v).replace(/\D/g, '') : String(v);
    default:
      return String(v);
  }
}

export const hasOptions = (options) => options.some((o) => !isPlaceholderOption(o.text));
