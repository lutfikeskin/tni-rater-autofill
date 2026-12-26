import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { sheetHtml } from '../scripts/lib/answer-key.mjs';

function review(t) {
  const question = { id: 'q', group: 'agent', page: 'Form', label: 'Sample', carrier: 'Example', kind: 'text',
    today: [], agents: [], proposal: { answer: { value: 'Previous' } }, quotes: 1, cells: [] };
  const html = sheetHtml({ kind: 'tni-answer-key-sheet', generated: new Date().toISOString(), intakes: [], paths: [],
    key: null, left: { byId: 0, offQuote: 0 }, cells: [], questions: [question] });
  const { window } = new JSDOM(html, { url: 'https://example.test/', runScripts: 'dangerously' });
  t.after(() => window.close());
  const query = (s) => window.document.querySelector(s);
  query('#by').value = 'QA';
  const edit = (selector, value) => {
    const field = query(selector);
    field.value = value;
    field.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  return { query, edit, key: () => window.eval('buildKey()').questions.q };
}

test('incomplete intake edits block both confirmation paths until corrected', (t) => {
  const { query, edit, key } = review(t);
  edit('.editor select', 'fromIntake');
  query('.editor input[type=checkbox]').click();
  assert.equal(key(), undefined);
  assert.equal(query('[aria-invalid=true]').getAttribute('list'), 'paths');
  edit('input[list=paths]', 'drivers[');
  query('[data-confirm=C]').click();
  assert.equal(key(), undefined);
  assert.match(query('#progress').textContent, /^0 of 1/);
  edit('input[list=paths]', 'drivers[].dob');
  assert.equal(key().answer.fromIntake, 'drivers[].dob');
  assert.match(query('#progress').textContent, /^1 of 1/);
});

test('an empty fixed value removes a prior confirmation until cancel or correction', (t) => {
  const { query, edit, key } = review(t);
  query('.editor input[type=checkbox]').click();
  assert.equal(key().answer.value, 'Previous');
  edit('.editor input[type=text]', '  ');
  query('.editor input[type=checkbox]').click();
  assert.equal(key(), undefined);
  assert.match(query('#progress').textContent, /^0 of 1/);
  query('.editor button').click();
  assert.equal(key().answer.value, 'Previous');
});
