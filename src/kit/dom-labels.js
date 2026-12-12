// @ts-check
import { oneLine, humanize } from './text.js';
import { adapter, withAdapter, fieldRef, dataName } from './adapter.js';
import { CONTROL_SELECTOR, radioHost, slotText, safeMatches } from './dom-tree.js';

/**
 * Text inside root, skipping the contents of form controls (so option lists don't leak in).
 * @param {Node} root
 * @returns {string}
 */
export function textOutsideControls(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const p = node.parentElement;
      if (
        !p ||
        p.closest(
          'select, option, textarea, button, script, style, noscript, [hidden], [aria-hidden="true"]',
        )
      ) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let t = '';
  while (walker.nextNode()) t += ` ${walker.currentNode.nodeValue}`;
  return oneLine(t);
}

export const countControls = (el) => el.querySelectorAll(CONTROL_SELECTOR).length;

export function byId(el, id) {
  const root = /** @type {Document | ShadowRoot} */ (el.getRootNode?.());
  return root?.getElementById?.(id) ?? document.getElementById(id);
}

export function withoutCalendar(text) {
  const t = oneLine(text);
  const cut = t.search(/\b(su mo tu we th fr sa|mo tu we th fr sa su)\b|[«»]/i);
  return (cut >= 0 ? t.slice(0, cut) : t).trim();
}

/**
 * Resolves the visual/accessible label for a control element.
 * @param {Element} el
 * @returns {string}
 */
export function labelFor(el) {
  const parts = [];
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy)
    for (const id of labelledBy.split(/\s+/)) {
      const n = byId(el, id);
      if (n) parts.push(n.textContent);
    }
  for (const l of /** @type {HTMLInputElement} */ (el).labels ?? [])
    parts.push(textOutsideControls(l));
  // Without markup: GEICO writes some as HTML (<span …>Name</span>'s Driver License State) or with **…** marks.
  if (el.getAttribute('aria-label'))
    parts.push(
      el
        .getAttribute('aria-label')
        .replace(/<[^>]*>/g, '')
        .replace(/\*\*/g, ''),
    );
  // No explicit label: the smallest wrapper that holds only this field, preferring its label element.
  if (!oneLine(parts.join(''))) {
    let p = el.parentElement;
    for (let i = 0; i < 5 && p && p !== document.body; i++, p = p.parentElement) {
      if (countControls(p) > 1) break;
      const own = p.querySelector?.('label, .control-label, .form-label');
      const t = withoutCalendar(textOutsideControls(own ?? p));
      if (t) {
        parts.push(t);
        break;
      }
    }
  }
  if (!oneLine(parts.join('')) && /** @type {HTMLInputElement} */ (el).placeholder)
    parts.push(/** @type {HTMLInputElement} */ (el).placeholder);
  // The tooltip our own marks put on a field is never its question.
  const title =
    /** @type {HTMLElement} */ (el).dataset?.raPrevTitle ??
    (/^Rater Autofill:/.test(/** @type {HTMLElement} */ (el).title ?? '')
      ? ''
      : /** @type {HTMLElement} */ (el).title);
  if (!oneLine(parts.join('')) && title) parts.push(title);
  const text = oneLine(parts.join(' ')).slice(0, 160);
  const name = dataName(el);
  if (name && !/[a-z]/i.test(text)) return oneLine(humanize(name));
  return text || oneLine(humanize(/** @type {HTMLInputElement} */ (el).name || el.id));
}

/**
 * A design-system group: the nearest element above option hosts with words in its [slot=legend].
 * @param {HTMLInputElement[]} radios
 * @returns {Element | null}
 */
export function legendHolder(radios) {
  const hosts = (radios ?? []).map(radioHost);
  if (!hosts.length || !hosts.every(Boolean)) return null;
  for (
    let n = /** @type {Element | null} */ (hosts[0]?.parentElement ?? null), i = 0;
    n && i < 3;
    n = n.parentElement ?? /** @type {Node & {host?: Element}} */ (n.getRootNode?.())?.host, i++
  ) {
    if (hosts.every((h) => n.contains(h)) && slotText(n, 'legend')) return n;
  }
  return null;
}

const ownTooltipTag = (n) =>
  (adapter().selectors?.tooltips ?? []).some(
    (t) => t.toUpperCase() === String(n.tagName ?? '').toUpperCase(),
  );

export function legendWords(radios) {
  const part = [...(legendHolder(radios)?.children ?? [])].find(
    (n) => n.getAttribute?.('slot') === 'legend',
  );
  const words = (n) => {
    if (n.nodeType === 3) return n.nodeValue ?? n.textContent ?? '';
    if (
      n.matches?.(withAdapter('[role=tooltip]', 'tooltips')) ||
      ownTooltipTag(n) ||
      n.getAttribute?.('role') === 'tooltip'
    )
      return '';
    const nodes = n.childNodes ? [...n.childNodes] : null;
    if (nodes) return nodes.map(words).join(' ');
    return n.children?.length ? [...n.children].map(words).join(' ') : (n.textContent ?? '');
  };
  return part ? oneLine(words(part)) : '';
}

/**
 * A radio group's question text. By default the carrier's own clean caption wins (it strips the
 * required `*`); `raw` skips it and reads the page's own text, which keeps the `*` for `isRequired`.
 * @param {HTMLInputElement[]} radios @param {string[]} optionTexts @param {boolean} [raw]
 */
export function radioGroupLabel(radios, optionTexts, raw = false) {
  const first = radios[0];
  const ownCaption = raw ? '' : adapter().caption?.(first);
  if (ownCaption) return oneLine(ownCaption).slice(0, 160);
  const holder = legendHolder(radios);
  if (holder) return slotText(holder, 'legend').slice(0, 160);
  const group = first.closest('[role=radiogroup]');
  if (group && (group.getAttribute('aria-label') || group.getAttribute('aria-labelledby')))
    return labelFor(group);
  const fieldset = first.closest('fieldset');
  if (fieldset && radios.every((r) => fieldset.contains(r))) {
    const legend = fieldset.querySelector('legend');
    if (legend) return oneLine(legend.textContent);
  }
  let c = first.parentElement;
  while (c && !radios.every((r) => c.contains(r))) c = c.parentElement;
  for (let i = 0; c && i < 3; i++, c = c.parentElement) {
    let t = textOutsideControls(c);
    for (const o of optionTexts) if (o) t = t.replace(o, ' ');
    t = oneLine(t);
    if (t) return t.slice(0, 160);
    if (countControls(c) > radios.length) break;
  }
  const refName = fieldRef(first)?.split('.').pop() ?? '';
  return oneLine(humanize(dataName(first) || refName || first.name));
}

export function isRequired(el, label) {
  return (
    el.required ||
    el.getAttribute('aria-required') === 'true' ||
    el.getAttribute('app-valid-rq') === '1' ||
    !!el.closest?.('table[app-valid-rq="1"]') ||
    /\*/.test(label)
  );
}

export function sectionOf(el) {
  const priv = adapter().selectors?.privateHeadings ?? [];
  const skipHeading = (h) => priv.some((sel) => safeMatches(h, sel));
  for (let p = el.parentElement, i = 0; p && i < 8; p = p.parentElement, i++) {
    const heads = [...p.querySelectorAll('h1, h2, h3, h4, legend, [role=heading]')].filter(
      (h) => !skipHeading(h) && h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
    if (heads.length) return oneLine(heads.at(-1).textContent).slice(0, 100);
  }
  return '';
}
