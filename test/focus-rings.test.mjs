// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Scout review 2026-12-11: the focus ring is drawn outside a control, and a container that clips its
// overflow cut it off (no ring at all on the client tools, one line on All client details). Every
// clipping container either holds no control or draws its controls' rings inside.
const css = fs.readFileSync(new URL('../sidepanel/sidepanel.css', import.meta.url), 'utf8');

// Clipping rules that hold no focusable control: text cut with an ellipsis, bars, hidden text.
const NO_CONTROLS = new Set(['.sr-only', '.svg-defs', '.brand span', '.site', '.site-step', '.rule', '.client-name', '.step-label', '.step-note',
  '.view:has(#owner-note:not([hidden])) #screen-head[data-screen="owner"]', '.feed-title .eyebrow', '.row-label', '.row-value', '#ai-note', '.fold-note', '.sheet-sub', '.progress']);

test('every container that clips its overflow draws its controls\' focus rings inside', () => {
  const inset = /:where\(([^)]*)\) :where\(a, button, input, select, textarea, summary, \[tabindex\]\):focus-visible \{\s*outline-offset: -2px;/.exec(css);
  assert.ok(inset, 'the inset ring rule');
  const insetContainers = new Set(inset[1].split(',').map((s) => s.trim()));
  const clipping = [...css.matchAll(/(^|\n)([^{}\n]+?)\s*\{[^}]*overflow: hidden/g)].map((m) => m[2].trim());
  assert.ok(clipping.length > 10);
  for (const rule of clipping) {
    const selectors = rule.split(',').map((s) => s.trim().replace(/:not\(\.checks-focus\)$/, '').replace(/\.alert$/, ''));
    for (const s of selectors) assert.ok(NO_CONTROLS.has(s) || insetContainers.has(s), `${s} clips its overflow: list it in the inset ring rule, or here if it holds no control`);
  }
});
