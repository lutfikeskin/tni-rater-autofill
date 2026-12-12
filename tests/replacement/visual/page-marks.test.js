// Replaces test/pagekit.test.mjs test at line 1030: the colors of the side panel's "Marks on the
// rater page" key against the outlines the fill engine draws, run as the extension injects it.
import vm from 'node:vm';
import { afterEach, expect, test } from 'vitest';
import { kitCode } from '../../../scripts/lib/kit.mjs';
import '../../../src/content/field-key.js'; // the field keys the kit reads, loaded in the page before it
import { COLORS } from '../../../src/kit/marks.js';
import { declared, panelRules } from './styles-helpers.js';

const STATUSES = ['agent', 'ai', 'failed', 'filled', 'needs', 'own', 'standard'];

afterEach(() => {
  document.body.innerHTML = '';
  delete globalThis.__raterKit;
});

test('the side panel key shows the page marks in the page kit colors', async () => {
  vm.runInThisContext(await kitCode());
  const kit = globalThis.__raterKit;
  if (!kit) throw new Error('the kit did not load');
  document.body.innerHTML = '<label for="zip">Garaging ZIP</label><input id="zip" name="zip">';
  const field = /** @type {HTMLInputElement} */ (document.getElementById('zip'));
  // jsdom lays nothing out: the field says it is on the page, as a drawn one does.
  field.getClientRects = () =>
    /** @type {DOMRectList} */ (/** @type {unknown} */ ([new DOMRect(0, 0, 120, 24)]));
  const key = globalThis.__raterFieldKey?.(field) ?? '';
  /** The outline's color on the field marked so. @param {string} status */
  const outline = (status) => {
    expect(kit.markKey(key, undefined, status), status).toBe(true);
    expect(field.getAttribute('data-rater-autofill')).toBe(status);
    return /#[0-9a-f]{6}$/i.exec(field.style.outline)?.[0].toLowerCase();
  };

  expect(Object.keys(COLORS).sort()).toEqual(STATUSES);
  const rules = panelRules();
  const keyed = new Set(
    rules
      .filter((rule) => rule.selector === ':root')
      .flatMap((rule) => rule.declarations)
      .map(({ prop }) => /^--mark-(\w+)$/.exec(prop)?.[1])
      .filter(Boolean),
  );
  expect([...keyed].sort()).toEqual(STATUSES);
  // A status the kit has no color for is outlined in another color: none of the seven is that one.
  const unknown = outline('no-such-status');
  for (const status of STATUSES) {
    const hex = declared(rules, ':root', `--mark-${status}`) ?? '';
    expect(hex, status).toMatch(/^#[0-9a-f]{6}$/i);
    expect(outline(status), status).toBe(hex.toLowerCase());
    expect(outline(status), status).not.toBe(unknown);
    expect(
      rules.some(
        (rule) =>
          rule.selectors.includes(`.mark.${status}`) &&
          rule.declarations.some(({ value }) => value.includes(`var(--mark-${status})`)),
      ),
      status,
    ).toBe(true);
  }
});
