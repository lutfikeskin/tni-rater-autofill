// @ts-check
import { oneLine } from './text.js';
import { withAdapter } from './adapter.js';

export const CONTROL_SELECTOR = 'input:not([type=hidden]), select, textarea';

/**
 * Up the page as it is drawn: a slotted element to its slot, a shadow root's top to its host.
 * @param {Node} n
 * @returns {Element | null}
 */
export const drawnParent = (n) =>
  /** @type {Node & {assignedSlot?: HTMLSlotElement}} */ (n).assignedSlot ??
  n.parentElement ??
  /** @type {Node & {host?: Element}} */ (n.getRootNode?.())?.host ??
  null;

/**
 * An element's shadow root: an open one, or a closed one where the browser gives it to the kit
 * (`chrome.dom.openOrClosedShadowRoot`, in an extension's isolated world, GEICO's; not in the page's
 * own world). Asked only of a custom element (a design system's), where a closed root would be (audit
 * 2026-11-07, ENG-14: a carrier's components switched to closed roots would hide its whole page).
 * @param {Element} el
 * @returns {ShadowRoot | null}
 */
export function shadowOf(el) {
  if (el?.shadowRoot) return el.shadowRoot;
  if (!el?.localName?.includes('-')) return null;
  try {
    return (
      globalThis.chrome?.dom?.openOrClosedShadowRoot?.(/** @type {HTMLElement} */ (el)) ?? null
    );
  } catch {
    return null;
  }
}

/**
 * Recursively queries elements including through shadow roots (closed ones too: shadowOf).
 * @param {ParentNode} root
 * @param {string} selector
 * @param {Element[]} [out]
 * @returns {Element[]}
 */
export function deepQueryAll(root, selector, out = []) {
  for (const el of root.querySelectorAll('*')) {
    if (el.matches(selector)) out.push(el);
    const shadow = shadowOf(el);
    if (shadow) deepQueryAll(shadow, selector, out);
  }
  return out;
}

/** @param {Node & {host?: Element}} root */
function shadowHost(root) {
  return root && root !== document ? root.host : null;
}

/**
 * Returns a design-system radio host element if r is enclosed in its own shadow root.
 * @param {HTMLInputElement} r
 * @returns {Element | null}
 */
export function radioHost(r) {
  const root = /** @type {Document | ShadowRoot} */ (r?.getRootNode?.());
  const host = shadowHost(root);
  if (!host || host.getAttribute?.('name') !== r.name) return null;
  return root.querySelectorAll?.('input[type=radio]').length === 1 ? host : null;
}

/**
 * The words of a host's light-DOM part for one of its slots ([slot=label], [slot=legend]), without
 * its tooltip's.
 * @param {Element | null} host
 * @param {string} name
 * @returns {string}
 */
export function slotText(host, name) {
  const part = [...(host?.children ?? [])].find((n) => n.getAttribute?.('slot') === name);
  if (!part) return '';
  let text = part.textContent ?? '';
  for (const tip of part.querySelectorAll(withAdapter('[role=tooltip]', 'tooltips')))
    if (tip.textContent) text = text.replace(tip.textContent, ' ');
  return oneLine(text);
}

/**
 * A button's words as drawn: its own text; else what its slots show; else its host's.
 * @param {Element} el
 * @returns {string}
 */
export function buttonText(el) {
  const own = oneLine(/** @type {HTMLInputElement} */ (el).value || el.textContent);
  if (own) return own;
  const slotted = oneLine(
    [...(el.querySelectorAll?.('slot') ?? [])]
      .flatMap((s) => s.assignedNodes?.({ flatten: true }) ?? [])
      .map((n) => n.textContent)
      .join(' '),
  );
  if (slotted) return slotted;
  const root = el.getRootNode?.();
  const host = shadowHost(root);
  return host &&
    (/(^|-)button$/i.test(host.tagName ?? '') || host.getAttribute?.('role') === 'button')
    ? oneLine(host.textContent)
    : '';
}

/**
 * Disabled on its shadow host as well (<gds-button disabled>).
 * @param {Element} el
 * @returns {boolean}
 */
export const hostDisabled = (el) => {
  const root = el.getRootNode?.();
  const host = shadowHost(root);
  return (
    !!host && (host.hasAttribute?.('disabled') || host.getAttribute?.('aria-disabled') === 'true')
  );
};

/**
 * Checks whether an element is visible on screen.
 * @param {Element} el
 * @returns {boolean}
 */
export function isVisible(el) {
  if (el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden') return true;
  // Styled radios/checkboxes often hide the real input and show the <label> instead.
  const labels = /** @type {HTMLInputElement} */ (el).labels ?? [];
  return [...labels].some((label) => label.getClientRects().length);
}

export function safeMatches(el, selector) {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

export function cssPath(el) {
  const looksStable = (s) => s && !/\d{4,}|[a-f0-9]{8,}|^(mat|ng|react|ember|ext)-?/i.test(s);
  if (looksStable(el.id) && el.getRootNode().querySelectorAll(`#${CSS.escape(el.id)}`).length === 1)
    return `#${CSS.escape(el.id)}`;
  if (looksStable(el.name))
    return `${el.tagName.toLowerCase()}[name="${el.name.replace(/"/g, '\\"')}"]`;
  const parts = [];
  for (let e = el; e && e.nodeType === 1 && parts.length < 5; e = e.parentElement) {
    let part = e.tagName.toLowerCase();
    if (looksStable(e.id)) {
      parts.unshift(`#${CSS.escape(e.id)}`);
      break;
    }
    const same = e.parentElement
      ? [...e.parentElement.children].filter((x) => x.tagName === e.tagName)
      : [];
    if (same.length > 1) part += `:nth-of-type(${same.indexOf(e) + 1})`;
    parts.unshift(part);
  }
  return parts.join(' > ');
}
