// @ts-check
// The record paths a rule's value function reads (`drivers[0].dob`, `applicant.dot`): it runs once
// more on a view of the record that notes every value looked up. For the evidence, and for the
// number boxes whose text holds an answer (HELD_READS, with `all`: every path it read); the answer
// is the one computed from the record itself, so a rule that throws here changes nothing. Blank
// answers it looked at (a unit number, the notes) are left out, unless they're all it read: an
// answer worked out from what the intake left blank points at those blanks. A list the rule
// searched (every driver, for the owner's row) keeps only the items whose answers are in `value`.
export function readsOf(fn, record, active, value, all = false) {
  const read = new Map();
  const view = (obj, at) =>
    new Proxy(obj, {
      get(target, key, receiver) {
        const v = Reflect.get(target, key, receiver);
        if (typeof key !== 'string' || typeof v === 'function') return v;
        // A list's own properties (length) aren't facts; its items are.
        const path = Array.isArray(target)
          ? /^\d+$/.test(key)
            ? `${at}[${key}]`
            : null
          : at
            ? `${at}.${key}`
            : key;
        if (path === null) return v;
        if (v && typeof v === 'object') return view(v, path);
        read.set(path, v);
        return v;
      },
    });
  try {
    fn(view(record, ''), active);
  } catch {
    /* evidence only */
  }
  const filled = [...read].filter(([, v]) => v != null && v !== '');
  if (all || !filled.length) return [...read.keys()];
  // Words and digits only: "(555) 010-0100" is in "5550100100".
  const bare = (x) =>
    String(x)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  const answer = typeof value === 'string' || typeof value === 'number' ? bare(value) : '';
  const echoed = ([, v]) =>
    (typeof v === 'string' || typeof v === 'number') &&
    bare(v).length >= 2 &&
    answer.includes(bare(v));
  const itemOf = (path) => path.match(/^(.*?)\[\d+\]/)?.[0] ?? null;
  const listOf = (item) => item.replace(/\[\d+\]$/, '');
  const inAnswer = new Set(
    filled
      .filter(echoed)
      .map(([p]) => itemOf(p))
      .filter(Boolean),
  );
  const searched = new Set([...inAnswer].map(listOf));
  return filled
    .map(([p]) => p)
    .filter((p) => {
      const item = itemOf(p);
      return !item || !searched.has(listOf(item)) || inAnswer.has(item);
    });
}
