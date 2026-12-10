// The rules fingerprint (`rules` and `carrierRules` on fill_run and fill_error): the first 12 hex of
// SHA-256 over the rule files' code, not their text. A comment, a line break, an indent, a quote
// style, a number's spelling or a redundant parenthesis leaves it as it was; a change to the code
// itself (a name, a string, a template, a regular expression, JSX text, the order of statements)
// changes it.
// Computed where the panel's build stamps it (scripts/lib/package.mjs rulesPlugin), with the
// JavaScript parser Vite ships; the extension never parses (src/usage.js keeps the file lists and
// the log events only).
//
// The fingerprint is the hash of each file's syntax tree with its positions and its source
// spellings (`raw`) left out, so a parser upgrade that reshapes the tree shifts every fingerprint.
// test/rules-fingerprint.test.mjs pins a sample of every kind of syntax the files use to its hash
// for that. Builds before this module hashed the files' raw text: the cut-over is in
// docs/learning.md ("Rules fingerprint cut-over").
import { parseAst } from 'vite';
import { sha256Hex } from '../../src/usage.js';

// Fields of the tree that spell the source rather than say what it means: where a node sits
// (`start`, `end`) and how a literal was written (`raw`: 'a' or "a", 0x10 or 16). A string's or a
// number's `value`, a template's `value.raw` and a JSX text's `value` stay.
/** @this {any} @param {string} key @param {unknown} value */
function replacer(key, value) {
  if (key === 'start' || key === 'end') return undefined;
  // A template element's `value` holds its own `raw` (the text between the backticks), which is
  // code (String.raw reads it): only a node's `raw` field is spelling.
  if (key === 'raw' && !(typeof value === 'string' && this?.cooked !== undefined)) return undefined;
  // A regular expression's or a BigInt's `value` is what the running Node builds (a RegExp, a
  // BigInt) from the node's `regex` or `bigint`, which say the same: a pattern one Node can't build
  // is null where another's is {}, and the fingerprint would follow the machine that built the panel.
  if (key === 'value' && (this?.regex !== undefined || this?.bigint !== undefined)) return undefined;
  // 1e999 is Infinity, which JSON writes as null: the null literal's value.
  if (typeof value === 'number' && !Number.isFinite(value)) return { number: String(value) };
  return value;
}

/** @param {string} text @param {string} [file] @returns {string} the file's code, without comments or formatting */
export function codeOnly(text, file = 'rules.js') {
  const lang = file.endsWith('.jsx') ? 'jsx' : 'js';
  // Past the language, the file's name only says where a syntax error is.
  return JSON.stringify(parseAst(text, { lang }, file), replacer);
}

// The fingerprint of rule files, given as their text in the order of RULE_FILES (or a carrier's own
// list). `files` names them for the parser; it can be left out for plain JavaScript.
/** @param {string[]} texts @param {string[]} [files] */
export async function rulesHash(texts, files = []) {
  return (await sha256Hex(texts.map((t, i) => codeOnly(t, files[i])).join('\n'))).slice(0, 12);
}
