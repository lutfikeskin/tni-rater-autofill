export const NAME_GUESSES = Object.freeze(['likely_female', 'likely_male', 'unclear']);
export const MAX_NAMES = 20;

// The first word of a first-name field, when it looks like a name (two or more letters).
export function firstNameOf(value) {
  const word = (
    String(value ?? '')
      .trim()
      .split(/\s+/)[0] ?? ''
  ).replace(/[.,]+$/, '');
  return /^\p{L}[\p{L}'’-]{1,29}$/u.test(word) ? word : null;
}

// A first-name box that may hold the surname ("Smith, Jane", "SMITH JANE" with no last name, or
// the last name itself) sends nothing for that driver: only first names leave the computer.
/** @param {{first?: string, last?: string}} d */
const mayHoldSurname = (d) => {
  const first = String(d?.first ?? '').trim();
  const last = String(d?.last ?? '').trim();
  return (
    first.includes(',') ||
    (!last && /\s/.test(first)) ||
    (!!last &&
      firstNameOf(first)?.toLowerCase() ===
        last
          .split(/\s+/)[0]
          .replace(/[.,]+$/, '')
          .toLowerCase())
  );
};

export function namesForReview(record) {
  /** @type {Record<string, string>} */
  const names = {};
  (record?.drivers ?? []).slice(0, MAX_NAMES).forEach((d, i) => {
    if (d?.gender || mayHoldSurname(d)) return;
    const name = firstNameOf(d?.first);
    if (name) names[`d${i}`] = name;
  });
  return names;
}
