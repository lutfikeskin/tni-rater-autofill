// Replaces test/focus-rings.test.mjs test at line 15: every container that clips its overflow draws
// its controls' focus rings inside, read from the rules the panel's page loads.
// Scout review 2026-12-11: the focus ring is drawn outside a control, and a container that clips its
// overflow cut it off (no ring at all on the client tools, one line on All client details). Every
// clipping container either holds no control or draws its controls' rings inside.
import { expect, test } from 'vitest';
import { panelRules } from './styles-helpers.js';

// Clipping rules that hold no focusable control: text cut with an ellipsis, bars, hidden text.
const NO_CONTROLS = new Set([
  '.sr-only',
  '.svg-defs',
  '.brand span',
  '.site',
  '.site-step',
  '.rule',
  '.client-name',
  '.step-label',
  '.step-note',
  '.view:has(#owner-note:not([hidden])) #screen-head[data-screen="owner"]',
  '.feed-title .eyebrow',
  '.row-label',
  '.row-value',
  '#ai-note',
  '.fold-note',
  '.sheet-sub',
  '.progress',
]);

const FOCUSED = ':where(a, button, input, select, textarea, summary, [tabindex]):focus-visible';

test("every container that clips its overflow draws its controls' focus rings inside", () => {
  const rules = panelRules();
  const outside = rules.findLastIndex(
    (rule) =>
      rule.selector === FOCUSED &&
      rule.declarations.some(({ prop }) => prop === 'outline' || prop === 'outline-offset'),
  );
  expect(outside, 'the ring rule').toBeGreaterThanOrEqual(0);
  // The containers whose controls' rings are drawn inside, by a rule after the ring's own: both are
  // as specific (:where counts for nothing), so the later one is the one that holds.
  const inset = rules
    .slice(outside + 1)
    .filter(
      (rule) =>
        rule.at === '' &&
        rule.selector.startsWith(':where(') &&
        rule.selector.endsWith(`) ${FOCUSED}`),
    )
    .filter((rule) =>
      rule.declarations.some(({ prop, value }) => prop === 'outline-offset' && value === '-2px'),
    );
  expect(inset.length, 'the inset ring rule').toBeGreaterThan(0);
  const insetContainers = new Set(
    inset.flatMap((rule) =>
      rule.selector
        .slice(':where('.length, -`) ${FOCUSED}`.length)
        .split(',')
        .map((s) => s.trim()),
    ),
  );
  const clipping = rules.filter((rule) =>
    rule.declarations.some(({ prop, value }) => prop === 'overflow' && value.startsWith('hidden')),
  );
  expect(clipping.length).toBeGreaterThan(10);
  for (const rule of clipping) {
    for (const s of rule.selectors.map((selector) =>
      selector.replace(/:not\(\.checks-focus\)$/, '').replace(/\.alert$/, ''),
    )) {
      expect(
        NO_CONTROLS.has(s) || insetContainers.has(s),
        `${s} clips its overflow: list it in the inset ring rule, or here if it holds no control`,
      ).toBe(true);
    }
  }
});
