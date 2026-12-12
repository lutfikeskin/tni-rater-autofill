// Replaces test/panel/feed-view.test.jsx test at line 228: the one-sheet report's rules, read from
// the styles the panel's page loads.
import { expect, test } from 'vitest';
import { panelStylesheet } from '../panel/harness.js';
import { declared, panelRules, styleRules } from './styles-helpers.js';

/**
 * Whether a selector has a :has() inside another, which browsers reject (the whole rule is dropped).
 * @param {string} selector
 */
function nestsHas(selector) {
  /** @type {boolean[]} for each bracket open here, whether it is a :has( */
  const open = [];
  for (const [token] of selector.matchAll(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|:has\(|[()]/g)) {
    if (token === ':has(') {
      if (open.includes(true)) return true;
      open.push(true);
    } else if (token === '(') open.push(false);
    else if (token === ')') open.pop();
  }
  return false;
}

test('unified sheet CSS avoids nested :has(), retires data-focus="need" and #review, and keeps #feed-root display:contents', () => {
  expect(
    styleRules('.a:has(> .b:not(:has(.c))) {}').map((rule) => nestsHas(rule.selector)),
  ).toEqual([true]);
  const rules = panelRules();
  expect(rules.filter((rule) => rule.selector.includes(':has(')).length).toBeGreaterThan(0);
  expect(rules.filter((rule) => nestsHas(rule.selector)).map((rule) => rule.selector)).toEqual([]);
  expect(
    rules.filter((rule) => rule.selector === '#feed-root').map((rule) => rule.declarations),
  ).toEqual([[{ prop: 'display', value: 'contents' }]]);
  expect(
    declared(rules, '.report[data-filter="worth"] .row:not([data-worth="1"])', 'display'),
  ).toBe('none');
  expect(declared(rules, '#report .row[data-search-hide="1"]', 'display')).toBe('none');
  const css = panelStylesheet();
  expect(css).not.toContain('.report .row[data-search-hide="1"]');
  expect(css).not.toContain('data-focus="need"');
  expect(css).not.toContain('#review-worth');
});
