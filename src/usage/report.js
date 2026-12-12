import { isStandard, resolutionOf } from '../resolution.js';
/** @import {AmbiguousContinue, FillFieldEvent, FillItem, FillReport, FillRunWaits} from '../../types.js' */

// A fill's waits by what they were for, summed over its frames (each frame's report's `waits`):
// at most WAIT_KINDS kinds, each { n, ms, limit, slack } in whole numbers; null when it had none.
const WAIT_KINDS = 12;
/**
 * @param {Partial<FillReport>[]} frames
 * @returns {FillRunWaits | null}
 */
export function waitSummary(frames) {
  /** @type {FillRunWaits} */
  const out = {};
  for (const f of frames) {
    for (const [why, w] of Object.entries(f?.waits ?? {})) {
      if (
        !/^[a-z-]{1,20}$/.test(why) ||
        !w ||
        !['n', 'ms', 'limit', 'slack'].every((k) => Number.isSafeInteger(w[k]) && w[k] >= 0)
      )
        continue;
      const t =
        out[why] ??
        (Object.keys(out).length < WAIT_KINDS
          ? (out[why] = { n: 0, ms: 0, limit: 0, slack: 0 })
          : null);
      if (!t) continue;
      t.n += w.n;
      t.ms += w.ms;
      t.limit += w.limit;
      t.slack += w.slack;
    }
  }
  return Object.keys(out).length ? out : null;
}

// The Continue a fill pressed had another separate button reading as Continue: the frame's counts
// and flags (pagekit advanceAmbiguity), rebuilt from numbers and one boolean so nothing else passes;
// null when no frame says so. The server keeps the same shape (server/index.mjs ambiguousContinue).
/**
 * @param {Partial<FillReport>[]} frames
 * @returns {AmbiguousContinue | null}
 */
export function ambiguousContinue(frames) {
  for (const f of frames) {
    const a = f?.ambiguousContinue;
    if (
      !a ||
      !['n', 'dialog', 'form', 'pair'].every(
        (k) => Number.isSafeInteger(a[k]) && a[k] >= 0 && a[k] <= 50,
      ) ||
      a.n < 2 ||
      typeof a.clickedDialog !== 'boolean'
    )
      continue;
    return { n: a.n, dialog: a.dialog, form: a.form, pair: a.pair, clickedDialog: a.clickedDialog };
  }
  return null;
}

// A fill_field event's why fields, set only when true or given, from the item's resolution (one
// rebuilt from its fields for a report from before resolutions): `source` its method, `standard` a
// TNI standard, `manualOnly` the agent's alone; `review` the item's own (see fillEvents).
/** @param {FillItem} x @param {string} list @returns {Pick<FillFieldEvent, 'source' | 'standard' | 'manualOnly' | 'review' | 'edited'>} */
export function fieldWhy(x, list) {
  const r = resolutionOf(x, list);
  return {
    ...(r.method ? { source: r.method } : {}),
    ...(isStandard(x, list) ? { standard: true } : {}),
    ...(r.status === 'agent' ? { manualOnly: true } : {}),
    ...(x.review ? { review: true } : {}),
    // From a value the agent set or corrected in the panel, not the parser's reading (plan.js `edited`).
    // A filled answer only: one the carrier changed or refused isn't the agent's (CodeRabbit on #480).
    ...(x.edited && list === 'filled' ? { edited: true } : {}),
  };
}
