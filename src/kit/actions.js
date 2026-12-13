// @ts-check
// Advance button and carrier helper discovery, safety restrictions, and cross-world press event dispatching.

import { drawnParent, deepQueryAll, buttonText, hostDisabled } from './dom.js';
import { closestOwn, noteOwnAction, withAdapter } from './adapter.js';
import { BANNER_ID } from './marks.js';
import { kitTrace } from './trace.js';
import { NEVER_ADVANCE, NEVER_CLICK, cleanAdvanceLabel } from '../restricted.js';

// The commit words a button never has when the fill clicks it: one list, src/restricted.js.
export { NEVER_ADVANCE, NEVER_CLICK };
export const COVERED = 'something on the page is open over Continue: close it, then fill again';
export const COVERED_HELPER = 'something on the page is open over it';

// A helper that closes a coverage section (`verify: { closed }`, from the carrier's `sections`:
// src/plan.js): the section, or null.
export const closedSection = (a) => (a?.verify && typeof a.verify === 'object' && 'closed' in a.verify ? a.verify : null);

/**
 * Checks whether something modal or floating covers element el at its center.
 * @param {Element} el
 * @returns {Element | null}
 */
export function coveredBy(el) {
  const drawnIn = (node, outer) => {
    for (let n = node; n; n = drawnParent(n)) if (n === outer) return true;
    return false;
  };
  const look = () => {
    const r = el.getBoundingClientRect?.();
    if (!r?.width || !r.height) return null;
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return 'off';
    const root = el.getRootNode?.();
    const top = (root && 'elementFromPoint' in root ? /** @type {Document} */ (root) : document).elementFromPoint?.(x, y);
    return !top || drawnIn(top, el) || drawnIn(el, top) || top.closest?.(`#${BANNER_ID}`) ? null : top;
  };
  if (!look()) return null;
  el.scrollIntoView?.({ block: 'center', inline: 'center', behavior: 'instant' });
  const cover = look();
  return cover === 'off' ? null : /** @type {Element | null} */ (cover);
}

/**
 * Dispatches a button press event either via page-world bridge or directly.
 * @param {Element} el
 * @param {{ late?: (() => void) | null, kit?: boolean }} [options]
 * @returns {'page' | 'kit'}
 */
export function pressButton(el, { late = null, kit = false } = {}) {
  // A wait after it counts its quiet from the press at the earliest (settle's `since`).
  noteOwnAction();
  let taken = false;
  if (!kit) {
    try { taken = !el.dispatchEvent(new CustomEvent('rater-press', { bubbles: true, composed: true, cancelable: true })); } catch { /* no CustomEvent */ }
  }
  kitTrace('press', { button: { text: buttonText(el).slice(0, 60) }, how: taken ? 'page' : 'kit' });
  if (!taken) {
    /** @type {HTMLElement} */ (el).click();
    return 'kit';
  }
  if (late) el.addEventListener('rater-pressed-late', late, { once: true });
  return 'page';
}

/**
 * Determines whether element el or any drawn parent matches selector.
 * @param {Element} el
 * @param {string} selector
 * @returns {boolean}
 */
export const insideOf = (el, selector) => {
  for (let n = el; n; n = drawnParent(n)) if (n.matches?.(selector)) return true;
  return false;
};

/**
 * Whether one element is drawn inside the other, either way, through shadow roots too (a host and
 * the button in its shadow root are one button; contains() stops at the root).
 * @param {Element} a
 * @param {Element} b
 * @returns {boolean}
 */
const nested = (a, b) => {
  const within = (node, outer) => {
    for (let n = node; n; n = drawnParent(n)) if (n === outer) return true;
    return false;
  };
  return within(a, b) || within(b, a);
};

/**
 * Every visible, enabled Continue / Next button matching pattern: `best` is the one the fill presses
 * (the first in document order, the inner button of a pair nested in the page in its place; a shadow
 * host stays, as contains() stops at its root), `separate` the distinct ones, a nested pair (a shadow
 * host and its button too) counted once.
 * @param {string} pattern
 * @param {{ notWithin?: string | null }} [options]
 * @returns {{ best: Element | null, separate: Element[] }}
 */
function advanceCandidates(pattern, { notWithin = null } = {}) {
  const re = new RegExp(pattern, 'i');
  let best = null;
  /** @type {Element[]} */
  const separate = [];
  for (const el of deepQueryAll(document, withAdapter('a, button, [role=button], input[type=button], input[type=submit]', 'buttons'))) {
    if (!el.getClientRects().length || /** @type {HTMLButtonElement} */ (el).disabled || el.getAttribute('aria-disabled') === 'true' || el.closest(withAdapter('[aria-disabled="true"]', 'disabled')) || hostDisabled(el) || closestOwn(el, 'stepLinks')) continue;
    if (notWithin && insideOf(el, notWithin)) continue;
    const text = cleanAdvanceLabel(buttonText(el));
    // Its words ("Save & Continue" read as Continue; Progressive PA's "(submit and move to next step)"
    // accessibility suffix stripped on non-sale step buttons via cleanAdvanceLabel) and its aria-label
    // and title, as for a helper: each name on its own, so a label or title repeating it reads cleanly too.
    const committing = NEVER_ADVANCE.test(namesOf(el, text, (s) => cleanAdvanceLabel(s).replace(/^save\s*(?:&|and)\s*continue$/i, 'continue')));
    if (text.length > 40 || committing || !re.test(text)) continue;
    if (!best || best.contains(el)) best = el;
    if (!separate.some((s) => nested(s, el))) separate.push(el);
  }
  return { best, separate };
}

/**
 * Finds the best Continue / Next advance button matching pattern.
 * @param {string} pattern
 * @param {{ notWithin?: string | null }} [options]
 * @returns {Element | null}
 */
export function findAdvanceButton(pattern, options = {}) {
  return advanceCandidates(pattern, options).best;
}

// A dialog or modal: the native element, the roles and aria-modal.
const DIALOG = 'dialog, [role=dialog], [role=alertdialog], [aria-modal="true"]';

/**
 * What else on the page reads as the Continue the fill is about to press, when it is more than one
 * separate button: a confirmation dialog's Continue, another form's, a top and bottom bar's pair.
 * Log only: which button is pressed is findAdvanceButton's, unchanged. Counts and flags, never a
 * button's words. Null for a single button.
 * @param {string} pattern
 * @param {{ notWithin?: string | null }} [options]
 * @returns {{ n: number, dialog: number, form: number, pair: number, clickedDialog: boolean } | null}
 */
export function advanceAmbiguity(pattern, options = {}) {
  const { best, separate } = advanceCandidates(pattern, options);
  if (!best) return null;
  // The pressed button stands for its nested pair: the others are the separate buttons around it.
  const others = separate.filter((s) => !nested(s, best));
  if (!others.length) return null;
  /** @type {(el: Element) => Element | null} */
  const formOf = (el) => {
    for (let n = el; n; n = drawnParent(n)) if (n.localName === 'form') return n;
    return null;
  };
  const wordsOf = (el) => cleanAdvanceLabel(buttonText(el)).toLowerCase().replace(/\s+/g, ' ').trim();
  const form = formOf(best);
  const words = wordsOf(best);
  // dialog: the buttons in a dialog or modal, the pressed one too; form: others in a different form
  // (or outside one); pair: others in the same form (or all outside one) with the same words (a top and
  // bottom bar). Others in the same form with other words are in n only.
  // The log keeps counts up to 50 (src/usage.js), so a long pager of Next links is clamped, not
  // dropped: n at 50, dialog at n, form and pair (others only) each at n - 1.
  const n = Math.min(50, others.length + 1);
  const tally = { n, dialog: Math.min(n, separate.filter((s) => insideOf(s, DIALOG)).length), form: 0, pair: 0, clickedDialog: insideOf(best, DIALOG) };
  for (const o of others) {
    if (tally.clickedDialog || insideOf(o, DIALOG)) continue; // across a dialog, the form and the words say nothing
    if (formOf(o) !== form) tally.form = Math.min(n - 1, tally.form + 1);
    else if (wordsOf(o) === words) tally.pair = Math.min(n - 1, tally.pair + 1);
  }
  return tally;
}

/**
 * A button's words and the name an icon button has instead (aria-label, title), checked against the
 * commit words: a button found by its `token` (id, href, onclick, data-*), or an advance whose words
 * read as Continue, is held to them too (audit 2026-11-07, CARR-13).
 * @param {Element} el
 * @param {string} text its words
 * @param {(name: string) => string} [normalize] applied to each name on its own
 * @returns {string}
 */
function namesOf(el, text, normalize = (s) => s) {
  return [text, el.getAttribute('aria-label'), el.getAttribute('title')].filter(Boolean).map((s) => normalize(String(s).trim())).join(' ');
}

/**
 * Checks whether el is in a section mentioning near with no other such button.
 * @param {Element} el
 * @param {string} near
 * @param {RegExp | null} re
 * @returns {boolean}
 */
export function isNear(el, near, re) {
  const want = near.toLowerCase();
  for (let p = el.parentElement, i = 0; p && i < 10; p = p.parentElement, i++) {
    if (!p.textContent?.toLowerCase().includes(want)) continue;
    const alike = [...p.querySelectorAll(withAdapter('a, button, [role=button], [onclick]', 'buttons'))].filter((b) => re && re.test(buttonText(b)));
    return alike.filter((b) => !b.contains(el) && !el.contains(b)).length === 0;
  }
  return false;
}

/**
 * Finds a helper button for a carrier action step.
 * @param {any} step
 * @param {{ disabledToo?: boolean }} [options]
 * @returns {Element | null}
 */
export function findButton(step, { disabledToo = false } = {}) {
  const re = step.text ? new RegExp(step.text, 'i') : null;
  let best = null;
  /** @type {Element[]} */
  const matches = [];
  for (const el of deepQueryAll(document, withAdapter('a, button, [role=button], [role=link], input[type=button], input[type=submit], [onclick], [data-testid][tabindex]:not([tabindex="-1"])', 'buttons'))) {
    if (!el.getClientRects().length || closestOwn(el, 'stepLinks')) continue;
    if (step.within && !insideOf(el, step.within)) continue;
    if (!disabledToo && (/** @type {HTMLButtonElement} */ (el).disabled || el.getAttribute('aria-disabled') === 'true' || el.closest(withAdapter('[aria-disabled="true"]', 'disabled')) || hostDisabled(el))) continue;
    const text = buttonText(el);
    const named = namesOf(el, text);
    if (step.moveOn && step.within ? NEVER_ADVANCE.test(named) : NEVER_CLICK.test(named)) continue;
    const attrs = [el.id, el.getAttribute('name'), el.getAttribute('href'), el.getAttribute('onclick'), el.getAttribute('aria-labelledby'),
      ...[...el.attributes].filter((a) => a.name.startsWith('data-')).map((a) => a.value)].join(' ');
    const hit = (re && text.length <= 80 && re.test(text)) || (step.token && attrs.includes(step.token));
    if (!hit || (step.near && !isNear(el, step.near, re))) continue;
    if (!best || best.contains(el)) best = el;
    if (step.unique) {
      // A shadow host and its button are one target. Two matching siblings under
      // the same matching host are still ambiguous, so compare every match.
      if (matches.some((other) => !nested(other, el))) return null;
      matches.push(el);
    }
  }
  return best;
}

/**
 * Resolves a same-origin `target="_blank"` link URL for a download/preview button (such as
 * GEICO PA's `<gds-button target="_blank" href="/PrintQuote?...">` wrapping a shadow `<a href>`).
 * Returns the resolved `http:`/`https:` URL when strictly same-origin with `location.origin`, or
 * `null` so callers fall back to pressing the button in-page.
 * @param {Element | null | undefined} el
 * @returns {string | null}
 */
export function downloadLinkUrl(el) {
  if (!el) return null;
  const root = /** @type {ShadowRoot | Document | null} */ (el.getRootNode?.() ?? null);
  const host = root && 'host' in root ? root.host : null;
  const inner = el.shadowRoot?.querySelector?.('a[href]') ?? el.querySelector?.('a[href]') ?? null;
  const nodes = [el, inner, host].filter(Boolean);
  const target = nodes.map((n) => n?.getAttribute?.('target')).find((t) => t != null && t.trim() !== '');
  if (String(target ?? '').trim().toLowerCase() !== '_blank') return null;
  const raw = nodes.map((n) => n?.getAttribute?.('href')).find((h) => h != null && h.trim() !== '');
  const href = String(raw ?? '').trim();
  if (!href || href.startsWith('#')) return null;
  try {
    const base = location.href || `${location.origin}${location.pathname || '/'}${location.search || ''}`;
    const resolved = new URL(href, base);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
    if (resolved.origin !== location.origin) return null;
    return resolved.href;
  } catch {
    return null;
  }
}

/**
 * Returns selectors for carrier buttons and actions the agent might click.
 * @returns {string}
 */
export const agentPress = () => withAdapter(withAdapter('button, input[type=submit], input[type=button], [data-testid=addIcon]', 'agentPress'), 'buttons');
