// @ts-check
// A committed selection or text edit. Type-ahead searches dispatch their own
// typing events before a value is committed.
/** @param {EventTarget} el */
export function dispatchInputChange(el) {
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

export function setNativeValue(el, value) {
  let proto;
  if (el instanceof HTMLTextAreaElement) proto = HTMLTextAreaElement.prototype;
  else if (el instanceof HTMLSelectElement) proto = HTMLSelectElement.prototype;
  else proto = HTMLInputElement.prototype;
  /** @type {HTMLElement} */ (el).focus({ preventScroll: true });
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  dispatchInputChange(el);
  if (el.classList?.contains('datepicker-input'))
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }),
    );
  /** @type {HTMLElement} */ (el).blur();
}
