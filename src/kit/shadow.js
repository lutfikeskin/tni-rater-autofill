// @ts-check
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
