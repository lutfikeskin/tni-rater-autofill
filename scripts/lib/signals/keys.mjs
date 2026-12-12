/**
 * Fields read from archived events, including older extension versions.
 * An event carries only the fields for its type. The current writer's
 * required fields may be absent in the historical log.
 * @typedef {object} ReportEvent
 * @property {string} [type]
 * @property {string} [session]
 * @property {string} [carrier]
 * @property {string} [page]
 * @property {string} [step]
 * @property {string} [t]
 * @property {string} [receivedAt]
 * @property {string} [agent]
 * @property {string} [install]
 * @property {number} [seq]
 * @property {string} [v]
 * @property {string} [channel]
 * @property {string} [commit]
 * @property {string} [rules]
 * @property {string} [run]
 * @property {string} [view]
 * @property {string} [key]
 * @property {string} [q]
 * @property {string} [label]
 * @property {string} [by]
 * @property {string} [source]
 * @property {string} [vsAutofill]
 * @property {string} [result]
 * @property {string} [kind]
 * @property {string} [reason]
 * @property {string} [mark]
 * @property {string} [code]
 * @property {string} [text]
 * @property {string} [error]
 * @property {string} [where]
 * @property {string} [auto]
 * @property {string} [decision]
 * @property {string} [leaveWhy]
 * @property {unknown} [advanced]
 * @property {unknown[]} [clicked]
 * @property {unknown[]} [renamed]
 * @property {string[]} [dropped]
 * @property {string[]} [matchesIntake]
 * @property {string[]} [blockerList]
 * @property {string[]} [ruleIds]
 * @property {string[]} [stack]
 * @property {boolean} [retried]
 * @property {boolean} [autofilled]
 * @property {boolean} [pageChanged]
 * @property {boolean} [review]
 * @property {boolean} [background]
 * @property {number} [blockers]
 * @property {number} [ms]
 * @property {number} [hiddenMs]
 * @property {number} [count]
 * @property {number} [items]
 * @property {number} [suggested]
 * @property {number} [filled]
 * @property {number} [unknown]
 * @property {number} [reworded]
 * @property {import('../../../types.js').AmbiguousContinue} [ambiguousContinue]
 * @property {{os?: string, chrome?: number}} [platform]
 * @property {Record<string, unknown>} [values]
 * @typedef {{total?: object, decided?: object, quotes?: number, entries?: number, proposed?: number}} AnswerTotals
 */

// Numbers and quoted values masked, so one problem across vehicles, amounts and options counts once.
export const mask = (s) =>
  String(s ?? '')
    .replace(/"[^"]*"/g, '"…"')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
export const pageOf = (e) => `${e.page}${e.step ? ` › ${mask(e.step)}` : ''}`;
export const pageKey = (e) => `${e.carrier}|${pageOf(e)}`;
export const questionOf = (e) => (e.q ? `q:${e.q}` : e.label ? `label:${mask(e.label)}` : null);
export const tally = (map, key, n = 1) => map.set(key, (map.get(key) ?? 0) + n);
export const top = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n);
export const topGroups = (groups, n) =>
  top(
    [...groups].map(([key, sessions]) => [key, sessions.size]),
    n,
  );

export function median(values) {
  values.sort((a, b) => a - b);
  return values.length ? Math.round(values[Math.floor(values.length / 2)]) : null;
}

export const build = (e) => `${e.v ?? '?'} ${e.channel ?? '?'}`;
export const where = (e) =>
  `${e.carrier ?? '?'} ${e.page ?? '?'}${e.step ? ` › ${mask(e.step)}` : ''}`;
// Compare versions numerically ("0.9.10" after "0.9.9").
export const byVersion = (a, b) => {
  const pa = String(a).split(/[.\s]/).map(Number);
  const pb = String(b).split(/[.\s]/).map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return String(a).localeCompare(String(b));
};
