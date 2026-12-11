// Token counter for the halve-LOC refactor audit. Fixed at baseline: do not change it after
// refactor_audit/baseline/ was recorded, or the before/after numbers stop being comparable.
//
// JavaScript family (.js .mjs .cjs .jsx .ts .tsx): parsed with oxc (rolldown/utils parseSync), so
// string, regex and template literals, JSX text and comments are found exactly. Each literal is one
// token, each template piece between substitutions is one token, comments are no tokens, and the
// rest of the text is split into identifiers, numbers and punctuators by a lexical regex.
// CSS and HTML: comments removed, then words, quoted strings and single punctuation marks.
import { parseSync } from 'rolldown/utils';

const JS_REST = /[\p{ID_Start}$_][\p{ID_Continue}$‌‍]*|#[\p{ID_Start}$_][\p{ID_Continue}$]*|0[xXoObB][\da-fA-F_]+n?|\d[\d_]*(?:\.[\d_]*)?(?:[eE][+-]?\d+)?n?|\.\d[\d_]*(?:[eE][+-]?\d+)?|>>>=|\.\.\.|===|!==|\*\*=|<<=|>>=|>>>|\?\?=|&&=|\|\|=|=>|==|!=|<=|>=|&&|\|\||\?\?|\?\.(?!\d)|\+\+|--|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|\*\*|<<|>>|\S/gu;
const MARKUP = /[-\w#.%!@]+|"[^"]*"|'[^']*'|\S/g;

/**
 * Counts lexical tokens and AST nodes of one JavaScript-family source.
 * @param {string} filename
 * @param {string} code
 * @returns {{ tokens: number, astNodes: number, parseErrors: number, codeLines: number }}
 */
export function countJs(filename, code) {
  const lang = /\.tsx$/.test(filename) ? 'tsx' : /\.ts$/.test(filename) ? 'ts' : 'jsx';
  const result = parseSync(filename, code, { lang, sourceType: 'module' });
  /** @type {Array<[number, number]>} */
  const masked = [];
  let atomic = 0;
  let astNodes = 0;
  /** @param {unknown} node */
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    const n = /** @type {Record<string, any>} */ (node);
    if (typeof n.type === 'string') {
      astNodes++;
      if (n.type === 'Literal') {
        masked.push([n.start, n.end]);
        atomic++;
        return;
      }
      if (n.type === 'JSXText') {
        masked.push([n.start, n.end]);
        if (code.slice(n.start, n.end).trim()) atomic++;
        return;
      }
      if (n.type === 'TemplateLiteral') {
        let from = n.start;
        for (const expr of n.expressions) {
          masked.push([from, expr.start]);
          from = expr.end;
        }
        masked.push([from, n.end]);
        atomic += n.quasis.length;
        for (const expr of n.expressions) walk(expr);
        return;
      }
    }
    for (const key of Object.keys(n)) {
      if (key === 'type' || key === 'start' || key === 'end' || key === 'range') continue;
      walk(n[key]);
    }
  };
  walk(result.program);
  for (const comment of result.comments) masked.push([comment.start, comment.end]);
  masked.sort((a, b) => a[0] - b[0]);
  let rest = 0;
  let pos = 0;
  /** @param {string} text */
  const lex = (text) => (text.match(JS_REST) ?? []).length;
  for (const [start, end] of masked) {
    if (start > pos) rest += lex(code.slice(pos, start));
    pos = Math.max(pos, end);
  }
  rest += lex(code.slice(pos));
  return { tokens: atomic + rest, astNodes, parseErrors: result.errors.length, codeLines: codeLinesOutside(code, result.comments) };
}

/**
 * Independent line count, to cross-check cloc: lines holding at least one non-space character
 * outside the parser's comment ranges.
 * @param {string} code
 * @param {Array<{ start: number, end: number }>} comments
 */
function codeLinesOutside(code, comments) {
  const chars = code.split('');
  for (const { start, end } of comments) {
    for (let i = start; i < end; i++) if (chars[i] !== '\n') chars[i] = ' ';
  }
  return chars.join('').split('\n').filter((line) => line.trim()).length;
}

/**
 * Counts tokens of a CSS or HTML source.
 * @param {string} code
 * @returns {{ tokens: number, astNodes: number, parseErrors: number, codeLines: number }}
 */
export function countMarkup(code) {
  const stripped = code.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
  return { tokens: (stripped.match(MARKUP) ?? []).length, astNodes: 0, parseErrors: 0, codeLines: stripped.split('\n').filter((line) => line.trim()).length };
}

/**
 * @param {string} filename
 * @param {string} code
 */
export function countTokens(filename, code) {
  return /\.(css|html)$/.test(filename) ? countMarkup(code) : countJs(filename, code);
}
