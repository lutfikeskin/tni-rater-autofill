// ---------------------------------------------------------------------------------------------------
// A small HTML tree for Chrome's own serializer output (explicit end tags, declarative shadow DOM as
// <template shadowrootmode>). Not a spec parser.
const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);
const RAW = new Set([
  'script',
  'style',
  'textarea',
  'title',
  'xmp',
  'iframe',
  'noembed',
  'noframes',
  'noscript',
]);
export function parse(src) {
  const top = { type: 'root', children: [], parent: null };
  let cur = top;
  const push = (n) => {
    n.parent = cur;
    cur.children.push(n);
  };
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      push({ type: 'text', v: src.slice(i) });
      break;
    }
    if (lt > i) push({ type: 'text', v: src.slice(i, lt) });
    i = lt;
    if (src.startsWith('<!--', i)) {
      const e = src.indexOf('-->', i + 4);
      const stop = e < 0 ? src.length : e + 3;
      push({ type: 'comment', v: src.slice(i, stop) });
      i = stop;
      continue;
    }
    if (src[i + 1] === '!' || src[i + 1] === '?') {
      const e = src.indexOf('>', i);
      push({ type: 'doctype', v: src.slice(i, e + 1) });
      i = e + 1;
      continue;
    }
    const closing = src[i + 1] === '/';
    const tag = closing ? /^<\/([A-Za-z][^\s/>]*)\s*>/ : /^<([A-Za-z][^\s/>]*)/;
    const m = tag.exec(src.slice(i, i + 200));
    if (!m) {
      push({ type: 'text', v: '<' });
      i++;
      continue;
    }
    const name = m[1].toLowerCase();
    if (closing) {
      let p = cur;
      while (p && p.type === 'el' && p.name !== name) p = p.parent;
      if (p && p.type === 'el') cur = p.parent;
      i += m[0].length;
      continue;
    }
    let j = i + m[0].length;
    const attrs = [];
    for (;;) {
      while (j < src.length && /\s/.test(src[j])) j++;
      if (src[j] === '>') {
        j++;
        break;
      }
      if (src[j] === '/' && src[j + 1] === '>') {
        j += 2;
        break;
      }
      if (src[j] === '/') {
        j++;
        continue;
      }
      const am = /^[^\s/>=]+/.exec(src.slice(j, j + 500));
      if (!am) {
        j++;
        continue;
      }
      j += am[0].length;
      while (j < src.length && /\s/.test(src[j])) j++;
      let av = null;
      if (src[j] === '=') {
        j++;
        while (j < src.length && /\s/.test(src[j])) j++;
        const q = src[j];
        if (q === '"' || q === "'") {
          const e = src.indexOf(q, j + 1);
          av = src.slice(j + 1, e);
          j = e + 1;
        } else {
          av = /^[^\s>]*/.exec(src.slice(j, j + 5000))[0];
          j += av.length;
        }
      }
      attrs.push([am[0], av]);
    }
    const el = { type: 'el', name, attrs, children: [], parent: cur };
    cur.children.push(el);
    i = j;
    if (RAW.has(name)) {
      const re = new RegExp(`</${name}\\s*>`, 'ig');
      re.lastIndex = i;
      const em = re.exec(src);
      const stop = em ? em.index : src.length;
      if (stop > i) el.children.push({ type: 'raw', v: src.slice(i, stop), parent: el });
      i = em ? em.index + em[0].length : src.length;
    } else if (!VOID.has(name)) cur = el;
  }
  return top;
}
const escAttr = (v) =>
  String(v)
    .replace(/&(?![a-zA-Z#][a-zA-Z0-9]*;)/g, '&amp;')
    .replace(/"/g, '&quot;');
export const serialize = (n) => {
  if (n.type === 'root') return n.children.map(serialize).join('');
  if (n.type !== 'el') return n.v;
  const a = n.attrs.map(([k, v]) => (v == null ? ` ${k}` : ` ${k}="${escAttr(v)}"`)).join('');
  return VOID.has(n.name)
    ? `<${n.name}${a}>`
    : `<${n.name}${a}>${n.children.map(serialize).join('')}</${n.name}>`;
};
export const inner = (n) => n.children.map(serialize).join('');
export const attr = (el, k) => el.attrs?.find(([a]) => a === k)?.[1] ?? null;
export const hasAttr = (el, k) => !!el.attrs?.some(([a]) => a === k);
export const setAttr = (el, k, v) => {
  const a = el.attrs.find(([x]) => x === k);
  if (a) a[1] = v;
  else el.attrs.push([k, v]);
};
export const delAttr = (el, k) => {
  el.attrs = el.attrs.filter(([x]) => x !== k);
};
// The group stores its state on both the option and its native input.
export function checkRadio(option, checked) {
  for (const node of els(option)) {
    if (node !== option && node.name !== 'input') continue;
    if (checked) setAttr(node, 'checked', null);
    else delAttr(node, 'checked');
  }
}
export const classes = (el) => (attr(el, 'class') ?? '').split(/\s+/).filter(Boolean);
export function* walk(n) {
  yield n;
  for (const c of n.children ?? []) yield* walk(c);
}
export const els = (tree) => [...walk(tree)].filter((n) => n.type === 'el');
export const find = (tree, pred) => els(tree).find(pred) ?? null;
export const kids = (n) => n.children.filter((c) => c.type === 'el');
export const decode = (s) =>
  String(s ?? '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
export const textOf = (n) =>
  n.type === 'text'
    ? decode(n.v)
    : n.type === 'el' || n.type === 'root'
      ? n.children.map(textOf).join('')
      : '';
export const oneLine = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();
export const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
