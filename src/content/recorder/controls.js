// Resolve events to controls through native widgets, adapters and shadow roots.
import { oneLine } from '../../kit/words.js';
import { shadowOf } from '../../kit/shadow.js';

// What only one carrier's pages draw is its page adapter's `shared` part (src/content/carriers/,
// which the panel injects into this world before the recorder): its own elements by role, its
// page names, how it names questions and draws dropdowns. None on a plain page.
const shared = () => globalThis.__raterAdapter?.shared ?? {};
const own = (role) => shared().selectors?.[role] ?? [];
const withOwn = (base, role) => [base, ...own(role)].filter(Boolean).join(', ');
const closestOwn = (el, role) => (own(role).length ? el?.closest?.(own(role).join(', ')) ?? null : null);

// Every match under root in page order, open shadow roots included: a shadow root's matches at
// its host's place, as pagekit's deepQueryAll. A page with no shadow root (Progressive, AmWINS)
// is read with one query, as before.
function deepAll(root, selector) {
  const all = [...(root.querySelectorAll?.('*') ?? [])];
  const roots = all.map(shadowOf);
  if (!roots.some(Boolean)) return [...(root.querySelectorAll?.(selector) ?? [])];
  const out = [];
  all.forEach((el, i) => {
    if (el.matches?.(selector)) out.push(el);
    if (roots[i]) out.push(...deepAll(roots[i], selector));
  });
  return out;
}

// The element an event happened on. An event from inside a shadow root reaches the window
// retargeted to the host (GEICO's <gds-radio-button>, <gds-button>), which is no control.
const eventTarget = (e) => e.composedPath?.()[0] ?? e.target;

// A design-system radio option (GEICO's <gds-radio-button>): its radio input is alone in the
// option's own shadow root, named like the option. Another tree's radios don't uncheck it, so the
// pick is the host's [checked] (as pagekit's optionOn reads it), and the option's words are its
// [slot=label] child. Null for any other radio.
const radioHost = (el) => {
  const root = el?.getRootNode?.();
  const host = root?.host;
  if (!host || el.type?.toLowerCase() !== 'radio' || host.getAttribute?.('name') !== el.name) return null;
  return (root.querySelectorAll?.('input[type=radio]') ?? []).length === 1 ? host : null;
};
const radioOn = (el) => {
  const host = radioHost(el);
  return host ? host.hasAttribute?.('checked') === true : !!el.checked;
};
// The words of a host's direct child in slot `name`, without a tooltip in it (GEICO's legend holds
// a <gds-tooltip> whose body is ordinary text: its adapter's `tooltips`).
const slotText = (host, name) => {
  const part = [...(host?.children ?? [])].find((n) => n.getAttribute?.('slot') === name);
  if (!part) return '';
  let text = part.textContent ?? '';
  for (const tip of part.querySelectorAll?.(withOwn('[role=tooltip]', 'tooltips')) ?? []) text = text.replace(tip.textContent, ' ');
  return oneLine(text);
};
// The radio of the option a gesture is on: its card, its slotted words, anything in its shadow root.
const optionRadio = (target) => {
  for (let n = target, i = 0; n && i < 12; n = n.parentElement ?? n.getRootNode?.()?.host ?? null, i++) {
    const radio = shadowOf(n)?.querySelector?.('input[type=radio]');
    if (radio && radioHost(radio) === n) return radio;
  }
  return null;
};
const isControl = (el) => {
  const tag = el?.tagName?.toUpperCase();
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
};

const controlForEvent = (target) => {
  if (isControl(target)) return target;
  const direct = target?.closest?.('input, select, textarea');
  if (isControl(direct)) return direct;
  const option = optionRadio(target);
  if (option) return option;
  // Inside a widget's box with its own buttons (the adapter's `fieldWrap`: an ExtJS trigger wrap).
  const wrapper = closestOwn(target, 'fieldWrap');
  const nested = wrapper?.querySelector?.('input, select, textarea');
  if (isControl(nested)) return nested;
  // A select2 option (the pick sends only select2's own jQuery events): its list, drawn at the end
  // of the page, is select2-<id>-results, and its <select> sits before the box, which holds no
  // input; the owner lookup below gives the list's search box (from 4.0.9 it names the list too).
  // #<id>, else the <select> before the box that owns the open list (aria-owns), as pagekit's
  // guardEdits reads it.
  const drawn = target?.closest?.('.select2-results__option')?.closest?.('.select2-results__options[id]');
  const drawnId = /^select2-(.+)-results$/.exec(drawn?.id ?? '')?.[1];
  if (drawnId) {
    const own = (el) => (el?.tagName?.toUpperCase() === 'SELECT' && /\bselect2-hidden-accessible\b/.test(String(el.className ?? '')) ? el : null);
    const named = own(document.getElementById?.(drawnId));
    if (named) return named;
    const box = [...(document.querySelectorAll?.('.select2-selection[aria-owns]') ?? [])]
      .find((b) => String(b.getAttribute?.('aria-owns') ?? '').split(/\s+/).includes(drawn.id));
    const boxed = own(box?.closest?.('.select2-container')?.previousElementSibling);
    if (boxed) return boxed;
  }
  const listOption = target?.closest?.(withOwn('[role=option]', 'options'));
  const popup = listOption?.closest?.(withOwn('[role=listbox]', 'lists'));
  if (popup) {
    const popupId = popup.id || popup.getAttribute?.('id');
    if (popupId) {
      const owners = document.querySelectorAll?.('input, select, textarea, [role=combobox]') ?? [];
      for (const owner of owners) {
        const refs = `${owner.getAttribute?.('aria-owns') ?? ''} ${owner.getAttribute?.('aria-controls') ?? ''}`.split(/\s+/).filter(Boolean);
        if (!refs.includes(popupId)) continue;
        const ownerControl = isControl(owner) ? owner : owner.querySelector?.('input, select, textarea');
        if (isControl(ownerControl)) return ownerControl;
      }
    }
    // ExtJS often leaves the combo input focused while the option popup receives the click.
    const focused = document.activeElement;
    if (isControl(focused)) return focused;
    const focusedControl = focused?.closest?.('input, select, textarea');
    if (isControl(focusedControl)) return focusedControl;
  }
  // A label names a control of its own tree (a shadow root's label, one of its own radios).
  const id = target?.htmlFor || target?.getAttribute?.('for');
  const linked = id ? (target.getRootNode?.()?.getElementById?.(id) ?? document.getElementById?.(id)) : null;
  return isControl(linked) ? linked : null;
};

export { controlForEvent, deepAll, eventTarget, isControl, own, radioHost, radioOn, shared, slotText, withOwn };
