// Describe the current page, step, units, messages and visible actions.
import { oneLine, squash } from '../../kit/words.js';
import { own, shared, withOwn } from './controls.js';

// Progressive reloads a page as "<Page>-Reload" after some answers; it's the same page.
// A page's name: the carrier's own (its adapter's `page`: Progressive's ?pageName=), else its path
// or #/route (ids normalised).
const pageKey = () => (shared().page?.(location) || (location.pathname + ((location.hash ?? '').startsWith('#/') ? location.hash.slice(1).split('?')[0] : '')).replace(/\/(?:[0-9a-f]{8}-[0-9a-f-]{27,}|\d{3,})(?=\/|$)/gi, '/:id')).replace(/-Reload$/, '');
// The step of a one-address application (AmWINS), as pagekit's stepKey reads it: the visible
// h1-h3 headings. Sent with each batch of changes, new questions and page arrival, so the panel
// can name the step a change was on and see the agent move to the next step (its steps share the
// page's address); the panel keeps it only as one of such a carrier's step names.
// A page with a step progress bar (GEICO: every step is /quote, and its visible headings read
// "Dashboard" on every step) names the step by the one part under way (0 < value < 100), as
// pagekit's stepKey reads it, only while the page title names it too: mid-redraw, the bar and the
// form can be different steps', and then no step is named.
// An adapter's own `step` hook (Progressive Personal Auto's navigation bar) takes precedence and
// never falls back to headings, returning undefined when no step is marked.
const stepKey = () => {
  const ownStep = shared().step;
  if (typeof ownStep === 'function') return ownStep() || undefined;
  // The bar's parts are the adapter's `stepBar` (GEICO's <gds-progress-bar>).
  const bars = own('stepBar').length ? [...(document.querySelectorAll?.(own('stepBar').join(', ')) ?? [])] : [];
  if (bars.length) {
    const current = bars.filter((el) => { const v = Number(el.getAttribute?.('value')); return v > 0 && v < 100; });
    const step = current.length === 1 ? oneLine(current[0].textContent) : '';
    return squash(step) && squash(document.title).includes(squash(step)) ? step : undefined;
  }
  const headings = [...(document.querySelectorAll?.('h1, h2, h3') ?? [])].filter((el) => /^H[1-3]$/.test(el.tagName ?? '')
    && el.getClientRects?.().length && globalThis.getComputedStyle?.(el)?.visibility !== 'hidden');
  return headings.map((el) => oneLine(el.textContent)).filter(Boolean).slice(0, 4).join(' / ') || undefined;
};

// Error and validation messages on screen, as pagekit's capture reads them. When one appears that
// wasn't there (a Continue the carrier refused: "This field is required"), the panel records the
// page's layout again, which carries the messages. Only that one appeared is sent, never its text.
const messages = () => new Set([...(document.querySelectorAll?.(withOwn('[role=alert], [class*="error-message"], [class*="validation-message"], [class*="help-block"]', 'errors')) ?? [])]
  .filter((el) => el.getClientRects?.().length).map((el) => oneLine(el.textContent)).filter(Boolean));

// The unit forms on screen as the kit reads them (pagekit unitFormsNow): GEICO draws every
// vehicle's, trailer's and driver's form at one address, one at a time. [{ list, id }], the id the
// form's first question's element name; [] when none is; null when no fill has told the kit which
// questions start a form, or the kit runs in another world (Progressive's, in the page's own). Sent
// with each batch of changes, so the panel files an agent edit under the form it was made on, also
// one no fill has read yet. Element names only, never a value.
const unitForms = () => {
  try { return globalThis.__raterKit?.unitFormsNow?.() ?? null; } catch { return null; }
};

// The unit lists on screen as the kit reads them (pagekit unitListsNow), with their rows: GEICO
// draws a vehicle or driver list with no question on it, seconds after the form it saves went
// away. '' when none is, or the kit isn't in this world. Selectors and counts only.
const unitLists = () => {
  try { return globalThis.__raterKit?.unitListsNow?.() ?? ''; } catch { return ''; }
};
// With the carrier's own buttons (its adapter's `buttons`: ExtJS's .x-btn).
const buttons = () => withOwn('a, button, [role=button], input[type=button], input[type=submit]', 'buttons');
// A button's words: its own, else the words slotted into it. GEICO's <gds-button> draws a
// <button> in its shadow root around a <slot>: "Next" is the host's text, shown through the slot.
// Not the host's whole text: a tooltip's icon button (<gds-tooltip>) would be logged with the help
// paragraph its host holds.
const buttonText = (el) => oneLine(el.value || el.textContent)
  || oneLine([...(el.querySelectorAll?.('slot') ?? [])].flatMap((s) => [...(s.assignedNodes?.({ flatten: true }) ?? [])])
    .map((n) => n.textContent).join(' '));

export { buttons, buttonText, messages, pageKey, stepKey, unitForms, unitLists };
