import { attr, classes, find } from './html.mjs';
// The data-model name, as src/content/carriers/geico.js reads it (the owner's boxes: _Applicant_<n>).
export const stemOf = (s) =>
  String(s ?? '').match(/^Id_([A-Za-z][A-Za-z0-9]*)_(?:Applicant_)?\d+/)?.[1] ?? null;
export const formOf = (tree) => find(tree, (n) => attr(n, 'id') === 'salesForm');
export const hasAncestorClass = (n, c) => {
  for (let p = n.parent; p; p = p.parent)
    if (p.type === 'el' && classes(p).includes(c)) return true;
  return false;
};
export const inSummary = (n) => {
  for (let p = n; p; p = p.parent)
    if (p.type === 'el' && attr(p, 'id') === 'consolidated-summary-component') return true;
  return false;
};
