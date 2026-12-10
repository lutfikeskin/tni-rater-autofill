import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseSync } from 'rolldown/utils';
import { RULE_CARRIERS, RULE_FILES, carrierRuleFiles, sha256Hex } from '../src/usage.js';
import { codeOnly, rulesHash } from '../scripts/lib/rules-fingerprint.mjs';
import { PACKAGED, RULES_FILE } from '../scripts/lib/package.mjs';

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
// Every file behind `rules` and `carrierRules`: RULE_FILES and the carriers' page adapters.
const FINGERPRINTED = [...new Set([...RULE_FILES, ...RULE_CARRIERS.flatMap(carrierRuleFiles)])];
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('a comment or formatting edit keeps the fingerprint', async () => {
  const base = await hash(BASE);
  assert.match(base, /^[0-9a-f]{12}$/);
  const noComments = BASE.replace(/^\/\/ header\n/, '').replace('/** Doc. */\n', '').replace(' // why', '');
  assert.equal(await hash(noComments), base, 'comments removed');
  assert.equal(await hash(`/* more */\n${BASE}\n\n// trailing`), base, 'comments added');
  const rewrapped = BASE.replace(/\n {2}/g, '\n\t\t').replace('return a ? b : \'none\';', 'return (a\n    ? b\n    : "none");').replace('0x10', '16');
  assert.equal(await hash(rewrapped), base, 'indent, line breaks, parentheses, quote style and number spelling');
  assert.equal(await hash(BASE.replaceAll('\n', '\r\n')), base, 'line endings');
  assert.equal(await hash('const a = `x\r\ny`;'), await hash('const a = `x\ny`;'), 'line endings inside a template');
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
  // String.raw reads a template's source text, so its spelling is code: `\n` against a line break.
  assert.notEqual(await hash('const a = String.raw`x\\ny`;'), await hash('const a = String.raw`x\ny`;'));
  // Literals whose `raw` is left out still keep their kind: Infinity isn't null, 10n isn't '10n'.
  assert.notEqual(await hash('const a = 1e999;'), await hash('const a = null;'));
  assert.notEqual(await hash('const a = 10n;'), await hash('const a = \'10n\';'));
  assert.notEqual(await hash('const a = 10n;'), await hash('const a = 11n;'));
  const jsx = (text) => codeOnly(`const a = <p title="t">${text}</p>;`, 'view.jsx');
  assert.equal(jsx('Hello {1}'), jsx('Hello {/* c */ 1}'));
  assert.notEqual(jsx('Hello'), jsx('Hello!'), 'JSX text');
});

// The parser leaves a regular expression's `value` null when the Node running it can't build the
// pattern (Node 22 has no `(?i:...)`, a later Node does), so it mustn't count: the release is
// packaged on Node 22 and a developer's copy may be built on another.
test('the fingerprint does not depend on which regular expressions the running Node can build', async () => {
  const text = 'export const re = [/(?i:drivers?)/, /^a+$/u];';
  const here = await hash(text);
  const { RegExp: real } = globalThis;
  globalThis.RegExp = /** @type {any} */ (function RegExp() { throw new SyntaxError('not on this Node'); });
  try {
    assert.equal(await hash(text), here);
  } finally {
    globalThis.RegExp = real;
  }
  assert.doesNotMatch(codeOnly(text), /"value"/, 'a regex literal is its pattern and flags');
});

test('a function moved within a file changes the fingerprint', async () => {
  const a = 'function one() { return 1; }\nfunction two() { return 2; }\n';
  const b = 'function two() { return 2; }\nfunction one() { return 1; }\n';
  assert.notEqual(await hash(a), await hash(b));
});

test('the files are hashed in their order and told apart: moving a line from one file to the next changes it', async () => {
  const [a, b] = ['const a = 1; // one', 'const b = 2;'];
  assert.equal(await rulesHash([a, b]), (await sha256Hex(`${codeOnly(a)}\n${codeOnly(b)}`)).slice(0, 12), 'each file\'s code, a line apart');
  assert.notEqual(await rulesHash([a, b]), await rulesHash([b, a]), 'in their order');
  assert.notEqual(await rulesHash(['const a = 1;', 'const b = 2;']), await rulesHash(['const a = 1;\nconst b = 2;', '']));
});

// Every kind of syntax the fingerprinted files use (the last test checks it), so a parser upgrade
// that reshapes any of them fails the pin here before it moves every live fingerprint.
const SAMPLE = `import { a, b as c } from './x.js';
export { a };
export const d = [1, 'two', \`t\${a}\`, /re/gi, null, true, ...c];
export function f(x, y = 2, ...rest) {
  const { p, q: [r, s] } = x ?? {};
  let n = 0;
  for (let i = 0; i < rest.length; i++) { if (i === 1) continue; n += i; }
  for (const v of rest) { if (!v) break; n++; }
  while (n > 10) n--;
  switch (typeof p) { case 'string': return p; default: n = (n, 1); }
  try { throw new Error(\`bad \${n}\`); } catch (e) { void e; }
  return x?.y?.(this) ? String.raw\`a\${r}\` : async () => await s;
}
const g = function () { return { [a]: 1, b, get h() { return 2; } }; };
`;
/** @param {unknown} node @param {Set<string>} [out] @returns {Set<string>} the node types in a tree */
const typesIn = (node, out = new Set()) => {
  if (Array.isArray(node)) node.forEach((n) => typesIn(n, out));
  else if (node && typeof node === 'object') {
    const { type } = /** @type {{ type?: unknown }} */ (node);
    if (typeof type === 'string') out.add(type);
    Object.values(node).forEach((v) => typesIn(v, out));
  }
  return out;
};

// Pinned, so a parser upgrade (Vite's, or rolldown's under it) or a change to what codeOnly leaves
// out can't shift every fingerprint unseen. If this fails after an upgrade, every rules and
// carrierRules fingerprint moves at the release that ships it, like a rule change for every
// carrier: say so beside the cut-over in docs/learning.md, then re-pin.
test('a pinned input hashes to a pinned fingerprint', async () => {
  assert.equal(await hash(SAMPLE), '3f2b6cb750e0');
  assert.equal(await hash(BASE), '9b8946c17027');
  assert.equal(codeOnly('const a = `x${1}` + /r/g + 10n;'), '{"type":"Program","body":[{"type":"VariableDeclaration","kind":"const","declarations":[{"type":"VariableDeclarator","id":{"type":"Identifier","name":"a"},"init":{"type":"BinaryExpression","left":{"type":"BinaryExpression","left":{"type":"TemplateLiteral","quasis":[{"type":"TemplateElement","value":{"raw":"x","cooked":"x"},"tail":false},{"type":"TemplateElement","value":{"raw":"","cooked":""},"tail":true}],"expressions":[{"type":"Literal","value":1}]},"operator":"+","right":{"type":"Literal","regex":{"pattern":"r","flags":"g"}}},"operator":"+","right":{"type":"Literal","bigint":"10"}}}]}],"sourceType":"script","hashbang":null}');
});

// A rule file or page adapter with syntax the sample lacks leaves the pin blind to that syntax: add
// it to SAMPLE and re-pin. The sample's own fingerprint is no live one, so re-pinning it moves none.
test('the pinned sample holds every kind of syntax the fingerprinted files use', () => {
  const sample = typesIn(JSON.parse(codeOnly(SAMPLE)));
  const missing = new Set();
  for (const f of FINGERPRINTED) for (const type of typesIn(JSON.parse(codeOnly(read(f), f)))) if (!sample.has(type)) missing.add(`${type} (${f})`);
  assert.deepEqual([...missing], []);
});

// Each file with every comment taken out keeps its fingerprint: a comment pass over the rule files
// and the page adapters moves neither `rules` nor `carrierRules`.
test('every fingerprinted file parses, and keeps its fingerprint with its comments taken out', () => {
  let taken = 0;
  for (const f of FINGERPRINTED) {
    const text = read(f);
    const { comments, errors } = parseSync(f, text);
    assert.deepEqual(errors, [], f);
    let bare = '';
    let at = 0;
    for (const c of comments) {
      // A comment that spans lines ends a statement as a line break does.
      bare += text.slice(at, c.start) + (c.type === 'Block' && /[\r\n]/.test(c.value) ? '\n' : ' ');
      at = c.end;
    }
    bare += text.slice(at);
    assert.deepEqual(parseSync(f, bare).comments, [], `${f}: every comment taken out`);
    assert.equal(codeOnly(bare, f), codeOnly(text, f), f);
    taken += comments.length;
  }
  assert.ok(taken > 0, 'the files have comments to take out');
});

// The extension never parses: nothing it ships (PACKAGED) imports a script or a package only the
// build has (Vite, rolldown), so neither the parser nor this module reaches it.
test('nothing the extension ships imports the parser or the fingerprint module', () => {
  const { devDependencies } = JSON.parse(read('package.json'));
  const at = (p) => new URL(`../${p}`, import.meta.url);
  /** @param {string} p @returns {string[]} */
  const filesIn = (p) => (fs.statSync(at(p)).isDirectory() ? fs.readdirSync(at(p)).flatMap((e) => filesIn(`${p}/${e}`)) : [p]);
  const shipped = PACKAGED.flatMap(filesIn).filter((f) => /\.(m?js|jsx)$/.test(f));
  assert.ok(shipped.includes('src/usage.js') && shipped.includes(RULES_FILE));
  const wrong = [];
  for (const f of shipped) {
    /** @param {any} node */
    const walk = (node) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== 'object') return;
      const from = /^(Import|ExportNamed|ExportAll)Declaration$|^ImportExpression$/.test(node.type) ? node.source?.value : null;
      if (typeof from === 'string') {
        const to = from.startsWith('.') ? path.posix.join(path.posix.dirname(f), from) : from;
        if (to.startsWith('scripts/') || Object.keys(devDependencies).some((d) => to === d || to.startsWith(`${d}/`))) wrong.push(`${f} -> ${from}`);
      }
      Object.values(node).forEach(walk);
    };
    walk(parseSync(f, read(f), { lang: 'jsx' }).program);
  }
  assert.deepEqual(wrong, []);
});
