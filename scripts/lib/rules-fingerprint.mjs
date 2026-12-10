// The rules fingerprint (`rules` and `carrierRules` on fill_run and fill_error): the first 12 hex of
// SHA-256 over the rule files' code, not their text. A comment, a line break, an indent, a quote
// style or a redundant parenthesis leaves it as it was; any change to what the code does (a name,
// a string, a template, a regular expression, JSX text, the order of statements) changes it.
// Computed where the build and the review scripts run, with the JavaScript parser Vite ships; the
// extension never parses (src/usage.js keeps the file lists and the log events only).
//
// The fingerprint is the hash of each file's syntax tree with its positions and its source
// spellings (`raw`) left out, so a parser upgrade that reshapes the tree shifts every fingerprint.
// test/rules-fingerprint.test.mjs pins one input to its hash for that.
import { parseAst } from 'vite';
import { sha256Hex } from '../../src/usage.js';
// Builds before the release that follows 0.9.49 fingerprinted the files' raw text instead; the cut-over
// is in docs/learning.md ("Fills"), where the learner's reader finds it.

// Fields of the tree that spell the source rather than say what it means: where a node sits
// (`start`, `end`) and how a literal was written (`raw`: 'a' or "a", 0x10 or 16). A literal's
// `value`, a template's `value.raw` and a JSX text's `value` stay.
const SPELLING = new Set(['start', 'end', 'raw']);
/** @param {string} key @param {unknown} value */
function replacer(key, value) {
  // A template element's `value` holds its own `raw` (the text between the backticks), which is
  // code: only a node's `raw` field is spelling, and a template element's is nested in `value`.
  if (SPELLING.has(key) && !(key === 'raw' && typeof value === 'string' && this?.cooked !== undefined)) return undefined;
  return typeof value === 'bigint' ? `${value}n` : value;
}

/** @param {string} text @param {string} [file] @returns {string} the file's code, without comments or formatting */
export function codeOnly(text, file = 'rules.js') {
  const lang = file.endsWith('.jsx') ? 'jsx' : 'js';
  return JSON.stringify(parseAst(text, { lang }), replacer);
}

// The fingerprint of rule files, given as their text in the order of RULE_FILES (or a carrier's own
// list). `files` names them for the parser; it can be left out for plain JavaScript.
/** @param {string[]} texts @param {string[]} [files] */
export async function rulesHash(texts, files = []) {
  return (await sha256Hex(texts.map((t, i) => codeOnly(t, files[i])).join('\n'))).slice(0, 12);
}
