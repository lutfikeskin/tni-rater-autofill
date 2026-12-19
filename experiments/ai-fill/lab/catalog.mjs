import { RATERS } from '../../../src/carriers.js';
import { fieldInfo } from '../../../src/schema.js';
import { conceptNames, portable } from './corpus.mjs';

// A reproducible offline comparator, using only TNI descriptions, intake labels and existing rule captions.
const stopWords = new Set(
  'a an as this the that they what where is are has have will which do does any if on or of to from it for in with and by at how its your customer s'.split(
    ' ',
  ),
);
const words = (text) =>
  new Set(
    text
      .toLowerCase()
      .match(/[a-z0-9]+/g)
      ?.filter((t) => !stopWords.has(t))
      .map((t) => t.replace(/s$/, '')),
  );
const entries = Object.entries(conceptNames).map(([id, description]) => {
  const labels = [description, id];
  if (portable[id]) labels.push(fieldInfo(portable[id]).label);
  for (const carrier of RATERS.filter((c) => ['progressive', 'geico', 'amwins'].includes(c.id))) {
    for (const r of carrier.rules.filter((r) => r.concept === id && r.ask))
      labels.push(...(Array.isArray(r.ask) ? r.ask : [r.ask]));
  }
  return { id, vectors: labels.filter((x) => typeof x === 'string').map(words) };
});

export function lookup(label) {
  const query = words(label);
  const ranked = entries
    .map(({ id, vectors }) => ({
      id,
      value: Math.max(
        ...vectors.map((v) => (2 * [...query].filter((w) => v.has(w)).length) / (query.size + v.size || 1)),
      ),
    }))
    .sort((a, b) => b.value - a.value);
  const [first, next] = ranked;
  // This is a word-overlap score, never a probability.
  const pass = first.value >= 0.45 && first.value - next.value >= 0.1;
  return {
    concept: pass ? first.id : null,
    raw: first.id,
    similarity: first.value,
    runnerUp: next.id,
    low: !pass,
  };
}
