// @ts-check
import { oneLine } from './text.js';
import { adapter, currentPage, settle, pause } from './adapter.js';
import { deepQueryAll, collectControls, fieldKey, describe } from './dom.js';
import { findButton, coveredBy } from './actions.js';
import { mark } from './marks.js';
import { assign, apply, agreesWith, LOAD_MS, KEPT_WATCH_MS } from './apply.js';
import { answerPlaces, answerShown } from './cursor-snapshots.js';
/** @import { FailCode } from '../../types.js' */
/** @import { FillRun } from './cursor-run.js' */

/**
 * A recalculation error belongs to the action itself, even if no individual field failed.
 * @param {{action: string, label?: string|null}} action
 * @param {FailCode} code
 * @param {string} reason
 */
export function recalculationFailure(action, code, reason) {
  return {
    label: action.label ?? 'Recalculate',
    path: null,
    name: action.label ?? action.action,
    key: null,
    q: null,
    controlKind: null,
    code,
    reason,
  };
}

/** @param {FillRun} run */
export function checkRetention(
  { state, plan, skippedField, startPage },
  stepChanged,
  traceRead,
  reopen,
) {
  // Once its result shows (W43-31: GEICO drew its own choices back after a Recalculate the fill
  // clicked): an answer the page shows otherwise now is given back once if it was the fill's, and
  // left as it is if it was the agent's. Each is red, and one more item says the premium may not
  // be for the answers shown. The helper isn't clicked again (`once`): the agent recalculates,
  // and Print waits for them (`whenClear`).
  // Whether any answer had changed.
  function keptChanged(a, now) {
    return a.kept.flatMap((k) => {
      const c = now.get(k.at);
      return c && answerShown(c) !== k.shown ? [{ k, c }] : [];
    });
  }
  function visibleErrors() {
    const sels = adapter().selectors?.errors ?? [];
    if (!sels.length) return '';
    const texts = [];
    for (const el of deepQueryAll(document, sels.join(', '))) {
      if (!el.getClientRects().length) continue;
      const t = oneLine(el.textContent ?? '');
      if (t) texts.push(t);
    }
    return texts.join('; ');
  }
  async function answersKept(a) {
    let now = new Map(answerPlaces(collectControls()));
    // A carrier that collapses its editable controls when Recalculate finishes (GEICO PA's
    // Quote Summary collapses its coverage selects back to read-only cards): reopen them once
    // (`reopen`) so every kept answer is verified against the server-persisted values.
    if (a.reopen && a.kept.some((k) => !now.has(k.at))) {
      const reopenBtn = findButton({ text: a.reopen });
      if (reopenBtn && !coveredBy(reopenBtn)) {
        if (!reopen(reopenBtn)) return false;
        await settle({ quietMs: 250, maxMs: 5000, why: 'reopen' });
        if (state.report.halted) return false;
        now = new Map(answerPlaces(collectControls()));
      }
      const missing = a.kept.filter((k) => !now.has(k.at));
      if (missing.length) {
        state.premiumRejected = true;
        delete state.report.premium;
        state.report.failed.push(
          recalculationFailure(
            a,
            'answer.changed',
            `could not verify ${missing.length === 1 ? 'an answer' : `${missing.length} answers`} after recalculation: click Edit to confirm the coverages before printing.`,
          ),
        );
        return true;
      }
    }
    const errText = visibleErrors();
    if (errText) {
      state.premiumRejected = true;
      delete state.report.premium;
      state.report.failed.push(
        recalculationFailure(
          a,
          'answer.changed',
          `the page showed an error after recalculation ("${errText.slice(0, 120)}"): review coverages and click Recalculate yourself.`,
        ),
      );
      return true;
    }
    if (!keptChanged(a, now).length) return false;
    // A change counts only if it is still there once the page and its own requests have been
    // quiet again. A request still running can't be seen, and a value the page then draws back
    // by itself isn't a change (W43-41, FL, 2026-10-22: four answers marked as changed and put
    // back, which the agent saw right the whole time).
    await settle({
      quietMs: a.quietMs ?? 1000,
      maxMs: LOAD_MS,
      requests: () => !state.report.halted,
      why: 'kept',
    });
    if (state.report.halted) return false;
    now = new Map(answerPlaces(collectControls()));
    traceRead(a, now);
    const changed = keptChanged(a, now);
    if (!changed.length) return false;
    // The page changed an answer during Recalculate: the rate on screen may not match the answers
    // shown, even when no DOM put-back runs (an agent's answer was reset).
    state.premiumRejected = true;
    delete state.report.premium;
    const pairs = assign([...now.values()], plan);
    const given = new Set();
    // What the page showed instead, before anything is put back.
    const seen = new Map(changed.map(({ k, c }) => [k.at, answerShown(c)]));
    for (const { k, c } of changed) {
      // Stopped meanwhile (Stop, or the agent's edit): nothing more is put back; nor an answer the
      // agent has made theirs.
      if (state.report.halted) break;
      const step =
        k.stepId != null
          ? pairs.find((p) => p.control === c && p.step.id === k.stepId)?.step
          : null;
      if (!step || skippedField(c)) continue;
      let result;
      try {
        result = await apply(step, c);
      } catch (e) {
        result = { ok: false };
      }
      if (result.ok) {
        given.add(k.at);
        a.trace?.putBack.push(k.at);
      }
    }
    if (given.size) await settle({ quietMs: 250, maxMs: LOAD_MS, why: 'put-back' });
    const after = new Map(answerPlaces(collectControls()));
    for (const { k, c: before } of changed) {
      const c = after.get(k.at) ?? before;
      const step = k.stepId != null ? plan.find((s) => s.id === k.stepId) : null;
      // A choice's own words only (a typed box may hold a client's value).
      const was = c.kind === 'text' ? '' : ` (it was "${k.shown}")`;
      const back = !!step && given.has(k.at) && after.has(k.at) && agreesWith(step, c);
      const reason = !step
        ? `the page changed your answer when it recalculated${was}: answer it again, then click Recalculate yourself.`
        : back
          ? `the page changed this answer when it recalculated${c.kind === 'text' ? '' : ` (to "${seen.get(k.at)}")`}, and the fill put it back: click Recalculate yourself, then check the answer is kept.`
          : `the page changed this answer when it recalculated${was}, and the fill couldn't put it back: answer it yourself, then click Recalculate.`;
      const key = fieldKey(c);
      // Only this answer's own entry (its step, key and label): another field with its key (a
      // sibling, another step's) keeps its own. The agent's answer has none.
      const own = (list) => {
        const i = step
          ? list.findIndex((x) => x.stepId === step.id && x.key === key && x.label === c.label)
          : -1;
        return i < 0 ? list : list.filter((_, j) => j !== i);
      };
      state.report.filled = own(state.report.filled);
      state.report.kept = own(state.report.kept);
      state.report.failed.push({
        stepId: step?.id ?? null,
        label: c.label,
        path: step?.path ?? null,
        name: step?.name ?? c.label,
        key,
        q: c.q ?? null,
        controlKind: c.kind,
        code: 'answer.changed',
        reason,
        ...describe(c),
      });
      mark(c, 'failed', reason);
      if (step) state.handled.set(step.id, { status: 'failed', note: reason });
    }
    const n = changed.length;
    state.report.failed.push(
      recalculationFailure(
        a,
        'answer.changed',
        `the page changed ${n === 1 ? 'an answer' : `${n} answers`} when it recalculated (marked above), so the premium may not be for the answers shown. Check them and click Recalculate yourself: the fill clicks it once a quote.`,
      ),
    );
    return true;
  }

  // A redraw after the first check (GEICO's came 9 to 14 s after the click): the answers are read
  // again every half second until KEPT_WATCH_MS after the click, and a change is checked as above
  // once the page is quiet. An agent edit, another page or another step ends the watch.
  async function watchKept(a) {
    while (
      Date.now() - a.clickedAt < KEPT_WATCH_MS &&
      !state.report.halted &&
      currentPage() === startPage &&
      !stepChanged()
    ) {
      await pause(500);
      const now = new Map(answerPlaces(collectControls()));
      traceRead(a, now);
      if (!keptChanged(a, now).length) continue;
      await settle({
        quietMs: a.quietMs ?? 1000,
        maxMs: LOAD_MS,
        requests: () => !state.report.halted,
        why: 'kept',
      });
      return await answersKept(a);
    }
    return false;
  }

  return { answersKept, watchKept };
}
