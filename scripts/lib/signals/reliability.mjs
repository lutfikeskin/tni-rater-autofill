import { NEVER_ADVANCE, cleanAdvanceLabel } from '../../../src/restricted.js';
import { receivedAt } from '../daily.mjs';
import { mask, build, median, tally, where, top, topGroups } from './keys.mjs';
import { renamesToReview } from './renames.mjs';
/** @import { ReportEvent } from './keys.mjs' */

// Actions the extension must never take itself: the fill engine's own list (src/restricted.js
// NEVER_ADVANCE), signing, paying and discarding a form among them. "Save & Continue" is not one, as
// in pagekit, which reads it as Continue.
export const RESTRICTED = NEVER_ADVANCE;
// The retry tally's lines (below) name a page, not a button: never a restricted action themselves.
const RETRIED = 'Continue clicked again on ';
const clickedAction = (action) => !action.startsWith(RETRIED) && isRestricted(action);
export const isRestricted = (action) => {
  const isAdvance = action.startsWith('advance ');
  const unquoted = action.replace(/^(helper|advance) /, '').replace(/^"(.*)"$/, '$1');
  const label = isAdvance
    ? cleanAdvanceLabel(unquoted).replace(/^save\s*(?:&|and)\s*continue$/i, 'continue')
    : unquoted;
  return RESTRICTED.test(label);
};

/** @param {ReportEvent[]} events @param {ReportEvent[]} periodAll */
export function reliability(events, periodAll, root, n) {
  // What held Continue (fill_run blockerList), per quote.
  const blockers = new Map();
  for (const e of events) {
    if (e.type !== 'fill_run') continue;
    for (const b of new Set(
      (e.blockerList ?? []).map(
        (x) => `${e.carrier} ${e.page}: ${mask(typeof x === 'string' ? x : JSON.stringify(x))}`,
      ),
    )) {
      const s = blockers.get(b) ?? new Set();
      s.add(e.session);
      blockers.set(b, s);
    }
  }

  const runs = events.filter((e) => e.type === 'fill_run');
  // Fills while the quote tab was in the background or its page hidden (audit 2026-11-07, FLOW-12):
  // Chrome slows a hidden tab's timers. Their median time against the others', per carrier, to
  // judge whether the slowdown is worth saying in the dock.
  const hiddenFills = {};
  const msMedian = (list) => median(list.filter(Number.isFinite));
  for (const carrier of [...new Set(runs.map((r) => r.carrier))].sort()) {
    const mine = runs.filter((r) => r.carrier === carrier && r.auto !== 'stop');
    const hidden = mine.filter((r) => r.background || r.hiddenMs > 0);
    if (!hidden.length) continue;
    hiddenFills[carrier] = {
      runs: mine.length,
      background: mine.filter((r) => r.background).length,
      hidden: mine.filter((r) => r.hiddenMs > 0).length,
      medianMs: msMedian(hidden.map((r) => r.ms)),
      medianMsOthers: msMedian(mine.filter((r) => !hidden.includes(r)).map((r) => r.ms)),
    };
  }
  // Software defects show in test runs too: page changes, the extension's clicks, errors, dropped
  // fields and problem reports count every run of the period, a test run's marked as one.
  const allRuns = periodAll.filter((e) => e.type === 'fill_run');
  const changed = new Map();
  for (const r of allRuns) {
    if (r.pageChanged) tally(changed, `${r.carrier} ${r.page}: page looked changed`);
    if (r.reworded > 0)
      tally(changed, `${r.carrier} ${r.page}: ${r.reworded} known question(s) reworded`);
    for (const name of r.renamed ?? [])
      tally(
        changed,
        `${r.carrier} ${r.page}: renamed ${mask(typeof name === 'string' ? name : JSON.stringify(name))}`,
      );
  }

  // What the extension itself clicked: helpers (`clicked`) and continuation (`advanced`). Any that
  // reads as a restricted action (submit, bind, buy, …) is a safety finding; expected none.
  const actions = new Map();
  for (const r of allRuns) {
    for (const c of r.clicked ?? [])
      tally(
        actions,
        `helper ${String(typeof c === 'string' ? c : JSON.stringify(c)).replace(/:\d+$/, '')}`,
      );
    if (r.advanced)
      tally(
        actions,
        `advance "${typeof r.advanced === 'string' ? r.advanced : JSON.stringify(r.advanced)}"`,
      );
    // A Continue clicked a second time because its page stayed unchanged for about 6 s (`retried`):
    // whether the retry still earns its place. A retry fill held before Continue (Let me look first, a
    // blocker) clicked nothing. Its button's own text is checked above (`advanced`), so this line,
    // which names the page (Save Quote, say), isn't read as a restricted action.
    if (r.retried && r.advanced) tally(actions, `${RETRIED}${r.carrier} ${r.page}`);
  }
  // A Continue pressed while another separate button read as Continue too (`ambiguousContinue`, log
  // only: the press is unchanged): per carrier, page and step (one-address carriers' steps share a
  // page), by what the others are (in a dialog, in another form, a top and bottom bar's pair), to
  // decide whether Continue needs a refusal there.
  const ambiguousContinues = new Map();
  for (const r of allRuns) {
    const a = r.ambiguousContinue;
    if (!a || !Number.isSafeInteger(a.n)) continue;
    const kinds = [
      a.dialog ? `${a.dialog} in a dialog${a.clickedDialog ? ' (the pressed one too)' : ''}` : '',
      a.form ? `${a.form} in another form` : '',
      a.pair ? `${a.pair} same-words pair` : '',
    ].filter(Boolean);
    tally(
      ambiguousContinues,
      `${where(r)}: ${a.n} buttons${kinds.length ? `, ${kinds.join(', ')}` : ''}`,
    );
  }
  const restricted = [...actions].filter(([a]) => clickedAction(a));

  const fillErrors = new Map();
  for (const e of periodAll.filter((x) => x.type === 'fill_error'))
    tally(fillErrors, `${build(e)} · ${where(e)}: ${mask(e.error)}`);
  const layoutErrors = new Map();
  for (const e of periodAll.filter((x) => x.type === 'layout_error'))
    tally(layoutErrors, `${build(e)} · ${where(e)}: ${mask(e.error ?? e.kind)}`);

  const dropped = new Map();
  let droppedLast = null;
  for (const e of periodAll.filter((x) => x.dropped?.length)) {
    for (const f of e.dropped) tally(dropped, `${e.type}.${f}`);
    if (!droppedLast || receivedAt(e) > droppedLast) droppedLast = receivedAt(e);
  }

  return {
    blockers: topGroups(blockers, n),
    blockedRuns: runs.filter((r) => r.blockers > 0).length,
    runs: runs.length,
    pageChanges: top(changed, n),
    renames: renamesToReview(allRuns, { root }),
    hiddenFills,
    actions: top(actions, 40),
    ambiguousContinues: top(ambiguousContinues, n),
    restricted,
    fillErrors: top(fillErrors, n),
    layoutErrors: top(layoutErrors, n),
    dropped: { fields: top(dropped, n), last: droppedLast },
  };
}
