import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { RULE_FILES } from '../src/usage.js';
import { codeOnly, rulesHash } from '../scripts/lib/rules-fingerprint.mjs';

// The rules fingerprint hashes the rule files' code, not their text: a comment or a re-wrapped line
// must not split the learner's grouping, and a change to what the code does must.
const BASE = `// header
import { x } from './x.js';
/** Doc. */
export const RULES = [
  { q: 'Drivers', re: /^dr(iver)?s?$/i, tpl: \`a \${x} b\`, n: 0x10 },
];
export function pick(a, b) {
  return a ? b : 'none'; // why
}
`;
const hash = (text) => rulesHash([text]);

test('a comment or formatting edit keeps the fingerprint', async () => {
  const base = await hash(BASE);
  assert.match(base, /^[0-9a-f]{12}$/);
  const noComments = BASE.replace(/^\/\/ header\n/, '').replace('/** Doc. */\n', '').replace(' // why', '');
  assert.equal(await hash(noComments), base, 'comments removed');
  assert.equal(await hash(`/* more */\n${BASE}\n\n// trailing`), base, 'comments added');
  const rewrapped = BASE.replace(/\n {2}/g, '\n\t\t').replace('return a ? b : \'none\';', 'return (a\n    ? b\n    : "none");').replace('0x10', '16');
  assert.equal(await hash(rewrapped), base, 'indent, line breaks, parentheses, quote style and number spelling');
  assert.equal(await hash(BASE.replace('\n', '\r\n')), base, 'line endings');
  assert.equal(await hash(`\n\n${BASE}`), base, 'leading blank lines');
});

test('a code edit changes the fingerprint, in a string, a template, a regex and JSX text too', async () => {
  const base = await hash(BASE);
  const edits = [
    ["'Drivers'", "'Driver'"], ['/^dr(iver)?s?$/i', '/^dr(iver)?s?$/'], ['a ${x} b', 'a ${x}  b'], ['0x10', '0x11'], [": 'none'", ": 'None'"],
    ['pick(a, b)', 'pick(b, a)'], ['{ x }', '{ y }'], ['export const', 'const'], ['a ? b : ', 'b ? a : '],
  ];
  for (const [from, to] of edits) {
    assert.ok(BASE.includes(from), from);
    assert.notEqual(await hash(BASE.replace(from, to)), base, `${from} -> ${to}`);
  }
  assert.notEqual(await hash(`${BASE}\nexport const added = 1;`), base, 'a new statement');
  // A comment-looking text inside a string or a template is code, not a comment.
  assert.notEqual(await hash('const a = "x // y";'), await hash('const a = "x";'));
  assert.notEqual(await hash('const a = `x /* y */`;'), await hash('const a = `x`;'));
  const jsx = (text) => codeOnly(`const a = <p title="t">${text}</p>;`, 'view.jsx');
  assert.equal(jsx('Hello {1}'), jsx('Hello {/* c */ 1}'));
  assert.notEqual(jsx('Hello'), jsx('Hello!'), 'JSX text');
});

test('a function moved within a file changes the fingerprint', async () => {
  const a = 'function one() { return 1; }\nfunction two() { return 2; }\n';
  const b = 'function two() { return 2; }\nfunction one() { return 1; }\n';
  assert.notEqual(await hash(a), await hash(b));
});

test('the files are told apart: moving a line from one file to the next changes it', async () => {
  assert.notEqual(await rulesHash(['const a = 1;', 'const b = 2;']), await rulesHash(['const a = 1;\nconst b = 2;', '']));
});

// Pinned, so a parser upgrade (or a change to what codeOnly leaves out) can't shift every
// fingerprint unseen. If this fails after an upgrade, the fingerprint of every rule moves at that
// release, like any rule change: say so in the release notes (docs/learning.md) and re-pin.
test('a pinned input hashes to a pinned fingerprint', async () => {
  assert.equal(await hash(BASE), '3e0ba2fa7df3');
  assert.equal(codeOnly('const a = `x${1}` + /r/g + 10n;'), '{"type":"Program","body":[{"type":"VariableDeclaration","kind":"const","declarations":[{"type":"VariableDeclarator","id":{"type":"Identifier","name":"a"},"init":{"type":"BinaryExpression","left":{"type":"BinaryExpression","left":{"type":"TemplateLiteral","quasis":[{"type":"TemplateElement","value":{"raw":"x","cooked":"x"},"tail":false},{"type":"TemplateElement","value":{"raw":"","cooked":""},"tail":true}],"expressions":[{"type":"Literal","value":1}]},"operator":"+","right":{"type":"Literal","value":{},"regex":{"pattern":"r","flags":"g"}}},"operator":"+","right":{"type":"Literal","value":"10n","bigint":"10"}}}]}],"sourceType":"script","hashbang":null}');
});

test('every rule file parses, and comments alone do not move its fingerprint', async () => {
  for (const f of RULE_FILES) {
    const text = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.doesNotThrow(() => codeOnly(text, f), f);
    assert.equal(codeOnly(`// x\n${text}\n// y`, f), codeOnly(text, f), f);
  }
});
