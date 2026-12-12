// @ts-check
import { loose } from './text.js';
import { perfNow } from './adapter.js';
import {
  fieldKey,
  describe,
  shownNow,
  REVIEW_LISTS,
  keyIndex,
  controlOf,
  hiddenKeys,
} from './dom.js';
import { assign, agreesWith } from './apply.js';
/** @import { FillRun } from './cursor-run.js' */

/** @param {FillRun} run */
export function reconcilePage({ plan, state, skippedField }, unitGroups) {
  // The rules of coverage sections the page closes (offPage), and the failed choices given once more
  // against options the page redrew (retryRedrawn), by step id.
  const closable = new Set(plan.filter((s) => s.section?.part === 'section').map((s) => s.id));
  const redrawRetried = new Set();

  // What the report says of the page holds only for questions on it (the invariant in
  // docs/browser-filling.md, "Only what is on the page"). An answer may take questions off the page
  // or redraw them after the fill read them (GEICO, 2026-10-28: a CSL liability limit removes
  // Property Damage Liability and UMPD and redraws UM's limits as CSL), so the items are checked
  // against the page as the fill ends.
  // `offPage`: an item whose field isn't on screen now but is still this page's question, as the
  // kit knows: read while another group of units was shown ('group': `pager`), or in a coverage
  // section the page closes ('section': a carrier's `sections`, Progressive's cargo, GL and trailer
  // interchange behind their Done); or an item about the fill's own answer, whose field the page
  // took away on it ('answer': a summary in its place, `vanished`), which the agent still checks.
  // And one whose field is in the page but not shown or open now ('hidden': a collapsed card such as
  // GEICO's cargo after Recalculate, a section closed), as `controls`, the read, found it.
  function offPage(x, controls) {
    return x.vanished
      ? 'answer'
      : x.key != null && unitGroups.readElsewhere(x.key)
        ? 'group'
        : x.stepId != null && closable.has(x.stepId)
          ? 'section'
          : x.key != null && hiddenKeys(controls).has(x.key)
            ? 'hidden'
            : null;
  }
  // A row the intake doesn't have (pairs.extraRows): its check's key is the row's own token, no field's.
  function rowCheck(x) {
    return String(x.key ?? '').startsWith('extra-row:');
  }
  // Whether a report item's question is on the page `controls` were read from: its field, by its
  // key or by the rule that found it (a row whose key moved), or one off screen for now (offPage).
  // An item with no field (a helper, a unit without its row) is.
  function liveOn(controls) {
    const index = keyIndex(controls);
    let steps = null;
    return (x) => {
      if (x.key == null || rowCheck(x) || index.has(x.key) || offPage(x, controls)) return true;
      if (x.stepId == null) return false;
      steps ??= new Set(assign(controls, plan).map((p) => p.step.id));
      return steps.has(x.stepId);
    };
  }
  // The report made to agree with one read of the page as the fill ends (`now`, with `pairsNow`,
  // assign's pairs of it): an item whose field is gone (and isn't offPage) is dropped, so it is no
  // blocker and the panel never lists it; each other one takes what its field shows and offers now
  // (describe), never what an earlier round read, and its key and label where its rule now finds
  // another row. Answers (filled, and kept as the page had them) stay in the report, for what the
  // fill did (the usage log, the panel's bookkeeping), each with what its field shows now (`now`,
  // shownNow: the panel shows that, never what the fill put in), `changed` when that is no longer
  // the fill's answer ('you': a field the agent took over; 'page': the page's change), and `gone`
  // when its field isn't on the page (the panel shows no row for it). `reads`: the page reads
  // since the rounds ended, said in `report.reconcile` with its time (`ms`), the items it dropped
  // and the answers gone.
  function reconcile(now, pairsNow, reads = null) {
    const t0 = perfNow();
    const index = keyIndex(now);
    const byStep = new Map(pairsNow.map((p) => [p.step.id, p.control]));
    const rows = new Set((pairsNow.extraRows ?? []).map((r) => r.key));
    const steps = new Map(plan.map((s) => [s.id, s]));
    let dropped = 0;
    let gone = 0;
    const answer = (x, filled) => {
      if (x.key == null || rowCheck(x)) return;
      const ruled = x.stepId != null ? (byStep.get(x.stepId) ?? null) : null;
      const { c, sure } = ruled ? { c: ruled, sure: true } : controlOf(index, x.key, x.label);
      delete x.now;
      delete x.changed;
      if (!c) {
        const off = offPage(x, now);
        if (off) {
          x.offPage = off;
          delete x.gone;
        } else {
          x.gone = true;
          delete x.offPage;
          gone++;
        }
        return;
      }
      delete x.gone;
      delete x.offPage;
      const key = fieldKey(c);
      if (key !== x.key) Object.assign(x, { key, label: c.label, q: c.q ?? null });
      if (!sure) return;
      x.now = shownNow(c);
      // Not the fill's answer any more: neither what it put in nor the answer as the fill judges it
      // (a ZIP+4, an address in the page's own format, the plan picked in place of one never offered).
      const step = steps.get(x.stepId);
      if (filled && step && loose(x.now) !== loose(x.shown) && !agreesWith(step, c))
        x.changed = skippedField(c) ? 'you' : 'page';
    };
    const live = (x) => {
      if (x.key == null) return true;
      if (rowCheck(x)) {
        if (rows.has(x.key)) return true;
        dropped++;
        return false;
      }
      const ruled = x.stepId != null ? (byStep.get(x.stepId) ?? null) : null;
      const { c, sure } = ruled ? { c: ruled, sure: true } : controlOf(index, x.key, x.label);
      if (!c) {
        const off = offPage(x, now);
        if (!off) {
          dropped++;
          return false;
        }
        // Not on screen now: nothing it shows is the page's now; a field taken away offers nothing.
        x.offPage = off;
        if ('current' in x) x.current = null;
        if (off === 'answer' && 'options' in x) x.options = [];
        return true;
      }
      delete x.offPage;
      const key = fieldKey(c);
      if (key !== x.key) Object.assign(x, { key, label: c.label, q: c.q ?? null });
      if ('controlKind' in x) x.controlKind = c.kind;
      // A row of a shared key that can't be told now shows nothing as the page's.
      if ('current' in x || 'options' in x)
        Object.assign(x, sure ? describe(c) : { current: null });
      return true;
    };
    for (const k of REVIEW_LISTS) state.report[k] = state.report[k].filter(live);
    state.report.kept = state.report.kept.filter((x) => !x.differs || live(x));
    for (const x of state.report.filled) answer(x, true);
    for (const x of state.report.kept) if (!x.differs) answer(x, false);
    const was = state.report.reconcile;
    state.report.reconcile = {
      ms: Math.round(((was?.ms ?? 0) + perfNow() - t0) * 100) / 100,
      reads: reads ?? was?.reads ?? 0,
      dropped: (was?.dropped ?? 0) + dropped,
      gone,
      retried: redrawRetried.size,
    };
  }
  // A choice that failed against options the page has redrawn since (GEICO, 2026-10-28: UM was tried
  // against the split limits shown before the CSL liability limit redrew them as CSL) is given once
  // more, against the options on the page now: taken off the report, the next round answers it as
  // any other answer. Once a fill (redrawRetried); never after a halt or the agent's own button.
  function retryRedrawn(pairsNow) {
    if (state.report.halted || state.agentPressed) return false;
    const byStep = new Map(pairsNow.map((p) => [p.step.id, p]));
    let again = false;
    for (const x of [...state.report.failed]) {
      const pair = x.stepId == null || redrawRetried.has(x.stepId) ? null : byStep.get(x.stepId);
      if (
        !pair ||
        !Array.isArray(x.options) ||
        !['radio', 'select'].includes(pair.control.kind) ||
        skippedField(pair.control)
      )
        continue;
      const { step, control } = pair;
      if (step.value == null || step.note || step.ignore || step.verifyOnly) continue;
      const options = describe(control).options;
      if (options.length === x.options.length && options.every((o, i) => o === x.options[i]))
        continue;
      redrawRetried.add(step.id);
      state.report.failed = state.report.failed.filter((y) => y !== x);
      state.handled.delete(step.id);
      again = true;
    }
    return again;
  }

  return { liveOn, reconcile, retryRedrawn };
}
