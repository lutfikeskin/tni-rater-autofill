// Replaces test/panel-contrast.test.mjs tests at lines 28, 36, 42, 56, 72, 81, 90: the panel's
// contrast, text sizes, reduced motion and grid columns, read from the rules its page loads.
// Audit 2026-11-07, UX-09: muted text fell under 4.5:1 on the canvas and the sunken surface, the edge
// of an input and the switch's off track under 3:1 on white, several labels were 9-10px, and with
// reduced motion on the fill's sliding bar froze at a third, reading as progress. jsdom computes no
// colors, so an axe pass there could not see them.
import { expect, test } from 'vitest';
import { REDUCED_MOTION, declared, panelRules } from './styles-helpers.js';

const rules = panelRules();

/** @param {string} name a color token's hex value */
const token = (name) => {
  const value = declared(rules, ':root', `--${name}`) ?? '';
  expect(value, `--${name} is a hex token`).toMatch(/^#[0-9a-f]{6}$/i);
  return value;
};
// WCAG 2.x relative luminance and contrast ratio.
/** @param {string} hex */
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** @param {string} a @param {string} b */
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** @param {string} ink @param {string} ground @param {number} least */
const expectContrast = (ink, ground, least) => {
  expect(ratio(token(ink), token(ground)), `--${ink} on --${ground}`).toBeGreaterThanOrEqual(least);
};
const GROUNDS = [
  'surface',
  'canvas',
  'surface-sunken',
  'surface-hover',
  'surface-selected',
  'surface-open',
  'ai-soft',
  'ai-badge',
  'brand-soft',
  'brand-faint',
  'amber-soft',
  'warning-faint',
];

test('muted text is 4.5:1 on every surface it sits on (WCAG 1.4.3)', () => {
  // Every light surface token the panel has, the AI's tints and the blended tab canvases too
  // (#ai-note.off sits on --ai-soft; CodeRabbit on #459).
  for (const ground of GROUNDS) expectContrast('ink-muted', ground, 4.5);
});

test('amber to-check text (--amber) is 4.5:1 on every surface it sits on (WCAG 1.4.3)', () => {
  for (const ground of GROUNDS) expectContrast('amber', ground, 4.5);
});

test('blended folder-tab view canvases (--brand-soft, --amber-soft) meet 4.5:1 contrast and have no divider seam', () => {
  for (const ground of ['brand-soft', 'amber-soft']) {
    for (const ink of [
      'ink',
      'ink-secondary',
      'ink-muted',
      'brand',
      'amber',
      'warning-ink',
      'success-ink',
      'signal-dark',
    ])
      expectContrast(ink, ground, 4.5);
  }
  expect(
    declared(
      rules,
      '.view:has(#check-view:not([hidden])):not(:has(#settings:not([hidden])))',
      'background',
    ),
  ).toBe('var(--amber-soft)');
  expect(
    declared(
      rules,
      '.view:has(#page-view:not([hidden])):not(:has(#settings:not([hidden])))',
      'background',
    ),
  ).toBe('var(--brand-soft)');
  const seams = rules
    .filter((rule) => /\.view:has\(#(?:check|page)-view/.test(rule.selector))
    .flatMap((rule) =>
      rule.declarations
        .filter(({ prop }) => /^(?:border-top.*|box-shadow)$/.test(prop))
        .map(({ prop }) => `${rule.selector} ${prop}`),
    );
  expect(seams).toEqual([]);
  expect(declared(rules, '.steps', 'border-bottom')).toBe('1.5px solid var(--border-card)');
  expect(
    declared(
      rules,
      'body:not(:has(#settings:not([hidden]))) .steps:has(#step-check[aria-selected="true"])',
      'border-bottom-color',
    ),
  ).toBe('var(--warning-bar)');
  expect(
    declared(
      rules,
      'body:not(:has(#settings:not([hidden]))) .steps:has(#step-fill[aria-selected="true"])',
      'border-bottom-color',
    ),
  ).toBe('var(--brand)');
});

test('an input’s edge and the switch’s off track are 3:1 on white and on what they sit on (WCAG 1.4.11)', () => {
  // Against the white box inside it and whatever it sits on: the canvas, the blended tab canvases,
  // the sunken surface, a hovered row (CodeRabbit on #459: a picker's select on the canvas).
  for (const ground of [
    'surface',
    'canvas',
    'brand-soft',
    'amber-soft',
    'surface-sunken',
    'surface-hover',
  ])
    expectContrast('border-control', ground, 3);
  // Every input, select and textarea with a grey edge takes the control border, and so does the
  // switch. Left as they are: the AI key's box, edged in brand blue (above 3:1), and client details'
  // filled boxes, which have no edge (the 2026-10-29 design's quiet rows, each beside its label).
  const edges = rules
    .filter((rule) => /(input|select|textarea|#agent|\.opt-btn)\b/.test(rule.selector))
    .flatMap((rule) =>
      rule.declarations
        .filter(({ prop, value }) => prop === 'border' && value.startsWith('1px solid'))
        .map(({ value }) => ({ selector: rule.selector, value })),
    )
    .filter(({ value }) => !/^1px solid (var\(--brand\)|transparent)/.test(value));
  expect(edges.length, 'the controls are found').toBeGreaterThanOrEqual(8);
  for (const { selector, value } of edges)
    expect(value, selector).toBe('1px solid var(--border-control)');
  expect(declared(rules, '.switch', 'background')).toBe('var(--border-control)');
});

test('no text in the panel is under 13px, beyond decorative glyphs', () => {
  // The PDF button's tiny "PDF" mark (aria-hidden) and a section's fold arrow are pictures, not text.
  const decorative = new Set(['.pdf-icon', '.section-title::before']);
  const sizes = rules
    .filter((rule) => !decorative.has(rule.selector))
    .flatMap((rule) =>
      rule.declarations
        .filter(({ prop }) => prop === 'font' || prop === 'font-size')
        .map(({ value }) => ({ selector: rule.selector, value })),
    );
  expect(sizes.length, 'the text sizes are found').toBeGreaterThan(100);
  // Each names its size in px, or takes its parent's.
  const small = sizes.filter(
    ({ value }) =>
      value !== 'inherit' && !(Number(/(?:^|\s)(\d+(?:\.\d+)?)px/.exec(value)?.[1]) >= 13),
  );
  expect(small).toEqual([]);
});

test('with reduced motion, a fill shows a steady full bar and a still spinner, not a bar frozen at a third', () => {
  // As the cascade gives it with the setting on: a rule after the reduced-motion one would undo it.
  /** @param {string} selector @param {string} prop */
  const reduced = (selector, prop) => declared(rules, selector, prop, REDUCED_MOTION);
  expect(reduced('.progress span', 'width')).toBe('100%');
  expect(reduced('.spinner::before', 'content')).toBe('"…"');
  expect(reduced('.spinner', 'border')).toBe('0');
  // Nothing else moves either: every element and its before and after content.
  for (const every of ['*', '*::before', '*::after']) {
    expect([reduced(every, 'animation'), reduced(every, 'transition')], every).toEqual([
      'none !important',
      'none !important',
    ]);
  }
});

test('grid containers holding selects and need actions constrain columns to minmax(0, 1fr) so long <option> text never clips buttons', () => {
  for (const selector of [
    '.view',
    '.report',
    '.rows',
    '.row-body',
    '.row-tray',
    '.row-tray-info',
    '.change-slot',
  ]) {
    expect(declared(rules, selector, 'grid-template-columns'), selector).toBe('minmax(0, 1fr)');
  }
  expect(declared(rules, '.opt-select', 'min-width')).toBe('0');
  expect(declared(rules, '.opt-select select', 'width')).toBe('0');
  expect(declared(rules, '.opt-select select', 'min-width')).toBe('0');
  expect(declared(rules, '.opt-select > button', 'flex')).toBe('0 0 auto');
});
