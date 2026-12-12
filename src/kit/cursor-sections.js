// @ts-check
import { oneLine } from './text.js';
import { currentPage } from './adapter.js';
import { fieldKey, hasValue, selectedText, invalidControl, stepIs } from './dom.js';
import { findButton } from './actions.js';
import { assign, moneyTokens, agreesWith } from './apply.js';
/** @import { FillRun } from './cursor-run.js' */

/** @param {FillRun} run */
export function trackSections({ state, plan, skippedField }, liveOn, thisFill) {
  // A choice never offered once the helper that shows every option was clicked (`orMost`: GEICO's
  // pay plans, W43-32: TX offers no 11 Payments): among the options of every field of its
  // question, the one with the highest count (`count`'s first group; `one`: an option that counts
  // 1) becomes its answer, given next round and named in the report. Clicked by an earlier fill,
  // the page may have drawn fewer plans since: only the page's own pick, when it is that one (a
  // later fill agrees with the 9 Payments the first picked). No option with a count, or one of its
  // fields already answered: still the agent's.
  function substitute() {
    const byPath = new Map();
    for (const u of state.unoffered.values()) {
      const m = u.step.orMost;
      if (!m || !state.clicked.has(m.after)) continue;
      byPath.set(u.step.path, [...(byPath.get(u.step.path) ?? []), u]);
    }
    let any = false;
    for (const [path, group] of byPath) {
      if (
        state.report.filled.some((x) => x.path === path) ||
        plan.some((s) => s.path === path && state.substituted.has(s.id))
      )
        continue;
      const { count, one, name } = group[0].step.orMost;
      const counted = (text) =>
        one && new RegExp(one, 'i').test(text)
          ? 1
          : Number(new RegExp(count, 'i').exec(text)?.[1] ?? NaN);
      let best = null;
      for (const u of group) {
        for (const text of u.options) {
          const n = counted(oneLine(text));
          if (Number.isFinite(n) && (!best || n > best.n))
            best = { n, text: oneLine(text), id: u.step.id, control: u.control };
        }
      }
      if (!best) continue;
      const fresh = state.report.actions.some((x) => x.id === group[0].step.orMost.after);
      if (!fresh && oneLine(selectedText(best.control) ?? '') !== best.text) continue;
      const step = plan.find((s) => s.id === best.id);
      state.substituted.set(
        step.id,
        `The page doesn't offer "${step.value}" here: the fill picked "${best.text}", ${name}.`,
      );
      step.value = best.text;
      state.unoffered.delete(step.id);
      any = true;
    }
    return any;
  }

  // A helper's own pages, and its own steps of a one-address application (`steps`: GEICO's
  // Recalculate only on Quote & Coverages; a later step's text can ask to recalculate too).
  function actionHere(a) {
    return (
      (!a.pages.length || a.pages.includes(currentPage())) && (!a.steps?.length || stepIs(a.steps))
    );
  }

  // A helper the agent must otherwise do by hand is open while the helpers it follows have run
  // and the page hasn't settled it (NTL added, then set back to No, and still on the quote).
  function holdOpen(a) {
    return (
      !!a.missing &&
      a.afterActions.every((id) => state.clicked.has(id)) &&
      !state.clicked.has(a.action) &&
      actionHere(a) &&
      !settledItem(a)
    );
  }

  // A coverage section added and closed (`verify: { closed }`, the carrier's `sections`): none of its
  // questions on screen (found by the rules tagged for it, `section.part` 'section'), and its row keeps the limit.
  // Checking the fill's own Done: the intake's limit (with `anyLimit`, any limit when the intake
  // has none), or the row's `words` showing the intake's amounts.
  // `found` (a section the fill finds closed, by the agent or an earlier fill): the intake's limit
  // or one the agent set themselves, not one this fill put in (a limit chosen in the row adds the
  // coverage, whose section Progressive hasn't drawn yet), and never by the row's words.
  function sectionClosedOn(controls, section, { found = false } = {}) {
    const tag = section.closed;
    const partOf = (s) => (s.section?.id === tag ? s.section.part : null);
    if (assign(controls, plan).some(({ step }) => partOf(step) === 'section')) return false;
    // The row's limit steps, assigned among themselves (cargo's row and section read the same).
    const limitSteps = plan.filter(
      (s) => partOf(s) === 'limit' && (s.value != null || (section.anyLimit && !found)),
    );
    const kept = ({ step, control }) =>
      found
        ? !state.report.filled.some((x) => x.key === fieldKey(control)) &&
          (agreesWith(step, control) || (skippedField(control) && hasValue(control)))
        : (!section.anyLimit || hasValue(control)) &&
          (step.value == null || agreesWith(step, control));
    if (assign(controls, limitSteps).some(kept)) return true;
    if (found || !section.words) return false;
    const amounts = moneyTokens(
      (document.body.innerText ?? '').match(new RegExp(section.words, 'i'))?.[0] ?? '',
    );
    return limitSteps.some(
      (s) =>
        moneyTokens(s.value).length >= 2 && moneyTokens(s.value).every((n) => amounts.includes(n)),
    );
  }

  // Its button back on the page (`resolvedBy`: the Add NTL link, NTL removed), or a page the agent
  // has been to since (`settledByPages`).
  function settledItem(a) {
    return (
      !!(a.resolvedBy && findButton({ text: a.resolvedBy })) ||
      !!a.settledByPages?.some((p) => state.visited.has(p))
    );
  }

  // A prerequisite holds when its field shows the intake's answer, or an answer the agent chose
  // themselves (their correction counts as resolved). Missing, rejected or different: not yet.
  function answered(pairs, path) {
    return pairs.some(
      ({ step, control }) =>
        step.path === path &&
        !step.ignore &&
        !invalidControl(control) &&
        ((step.value != null && agreesWith(step, control)) ||
          (skippedField(control) && hasValue(control))),
    );
  }

  // What this fill has left for the agent so far (`whenClear` helpers wait for none): its needs-you,
  // failed and check items, an answer kept that differs, and an empty question it reported as
  // unfamiliar (only those the panel lists, so the agent can answer or mark each one done).
  // Only items whose question is on the page now count (liveOn): one an answer took off the page
  // holds nothing (GEICO, 2026-10-28: Property Damage Liability, gone once the liability limit was
  // CSL, held Recalculate until the agent marked it done).
  function leftForAgent(controls) {
    const here = liveOn(controls);
    return (
      state.report.noData.filter(here).length +
      state.report.failed.filter(here).length +
      state.report.checks.filter(here).length +
      state.report.leftRequired.filter(here).length +
      // An answer the page didn't keep, still to give again (`keepWait`): not done yet.
      [...state.keepWait].filter((id) => !state.handled.has(id)).length +
      state.report.kept.filter((x) => x.differs && here(x)).length +
      controls.filter(
        (c) =>
          !hasValue(c) &&
          !skippedField(c) &&
          state.report.unknown.some((x) => x.key === fieldKey(c)),
      ).length +
      // Questions below the round's cursor, not judged yet: what they hold isn't known.
      state.provisionalLeft
    );
  }

  // The place of the first question in `pairsNow` the fill hasn't settled (not answered, kept or
  // left yet, and not the agent's): at most where the round's cursor is (Infinity: none).
  function firstOpen(pairsNow, place) {
    let first = Infinity;
    for (const { step, control } of pairsNow)
      if (!state.handled.has(step.id) && !skippedField(control))
        first = Math.min(first, place.get(control) ?? Infinity);
    return first;
  }

  // What the panel streams while the fill runs (progress): the items judged so far, each with its
  // place on the page as this round read it (`order`), in one snapshot a round (`at`), and the
  // places the answers' rows take from the same read.
  function streamItems(controls) {
    const at = new Map();
    controls.forEach((c, i) => {
      const key = fieldKey(c);
      if (!at.has(`${key}|${c.label}`)) at.set(`${key}|${c.label}`, i);
      if (!at.has(key)) at.set(key, i);
    });
    const order = (x) =>
      x.key == null ? null : (at.get(`${x.key}|${x.label}`) ?? at.get(x.key) ?? null);
    const lists = [
      ['unknown', state.report.unknown],
      ['failed', state.report.failed],
      ['noData', state.report.noData],
      ['leftRequired', state.report.leftRequired],
      ['differs', state.report.kept.filter((x) => x.differs)],
      ['checks', state.report.checks],
    ];
    thisFill.places = order;
    // In page order; those with no field on the page (a helper, a unit without its row) last.
    const list = lists.flatMap(([kind, xs]) =>
      /** @type {any[]} */ (xs)
        .filter((x) => !x.otherStep)
        .map((x) => ({
          kind,
          key: x.key ?? null,
          label: x.label || x.name || '',
          order: order(x),
        })),
    );
    list.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
    thisFill.items = { at: (thisFill.items?.at ?? 0) + 1, list };
  }

  return {
    substitute,
    actionHere,
    holdOpen,
    sectionClosedOn,
    settledItem,
    answered,
    leftForAgent,
    firstOpen,
    streamItems,
  };
}
