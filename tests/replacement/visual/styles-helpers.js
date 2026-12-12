// The panel's stylesheet as rules, for the checks on its look: every rule the page loads
// (panelStylesheet() in ../panel/harness.js), whichever file it is in and however it is laid out.
// Read here rather than through jsdom's CSSOM, which drops declarations it can't parse (a border or
// a font that uses var()).
import { panelStylesheet } from '../panel/harness.js';

/**
 * @typedef {object} StyleRule
 * @property {string} at the conditions it is under (`@media (max-width: 340px)`), '' for none
 * @property {string} selector its whole selector, on one line
 * @property {string[]} selectors the selectors in that list
 * @property {{ prop: string, value: string }[]} declarations in order, each value on one line
 */

const oneLine = (/** @type {string} */ text) => text.replace(/\s+/g, ' ').trim();

/**
 * A text cut at each `mark` that is outside brackets and strings.
 * @param {string} text
 * @param {string} mark
 * @returns {string[]}
 */
function cutAt(text, mark) {
  const parts = [''];
  let depth = 0;
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        parts[parts.length - 1] += ch;
        i += 1;
        parts[parts.length - 1] += text[i] ?? '';
        continue;
      }
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    else if (ch === mark && depth === 0) {
      parts.push('');
      continue;
    }
    parts[parts.length - 1] += ch;
  }
  return parts.map(oneLine).filter(Boolean);
}

/**
 * Every style rule of a stylesheet in order, those inside @media and other conditions included
 * (@keyframes' steps are not rules on an element: left out).
 * @param {string} css
 * @returns {StyleRule[]}
 */
export function styleRules(css) {
  /** @type {StyleRule[]} */
  const rules = [];
  // Comments out, strings kept whole (a brace in a `content` opens nothing).
  const tokens =
    css.match(
      /\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|[{};]|[^{};"'/]+|\//g,
    ) ?? [];
  /** @type {string[]} */
  const open = [];
  let text = '';
  for (const token of tokens) {
    if (token.startsWith('/*')) continue;
    if (token === '{') {
      open.push(oneLine(text));
      text = '';
    } else if (token === '}') {
      const head = open.pop();
      if (head === undefined) throw new Error("a } closes nothing in the panel's styles");
      if (!head.startsWith('@') && !open.some((outer) => outer.startsWith('@keyframes'))) {
        rules.push({
          at: open.join(' '),
          selector: head,
          selectors: cutAt(head, ','),
          declarations: cutAt(text, ';').map((line) => {
            const colon = line.indexOf(':');
            return { prop: line.slice(0, colon).trim(), value: line.slice(colon + 1).trim() };
          }),
        });
      }
      text = '';
    } else if (token === ';' && open.length === 0) text = '';
    else text += token;
  }
  if (open.length)
    throw new Error(`a rule in the panel's styles is never closed: ${open.join(' ')}`);
  return rules;
}

/** The rules the panel's page loads. */
export const panelRules = () => styleRules(panelStylesheet());

/** Where the panel's reduced-motion rules are. */
export const REDUCED_MOTION = '@media (prefers-reduced-motion: reduce)';

/**
 * What the rules for exactly this selector set a property to: the last one, as the cascade takes it
 * between rules for the same selector. `at`: also the rules under that condition, as when it holds.
 * @param {StyleRule[]} rules
 * @param {string} selector
 * @param {string} prop
 * @param {string} [at]
 * @returns {string | undefined}
 */
export function declared(rules, selector, prop, at = '') {
  return rules
    .filter((rule) => (rule.at === '' || rule.at === at) && rule.selectors.includes(selector))
    .flatMap((rule) => rule.declarations)
    .findLast((declaration) => declaration.prop === prop)?.value;
}
