// @ts-check
import { currentPage, pageBusy, ratesStale, premiumReady } from './adapter.js';
import { deepQueryAll, buttonText, hasValue, selectedText, signature } from './dom.js';
import { COVERED_HELPER, closedSection, findButton, coveredBy } from './actions.js';
import { assign, agreesWith, NOTHING_LEFT } from './apply.js';
/** @import { FillRun } from './cursor-run.js' */

/** @param {FillRun} run */
export function helperActions(run, sections, resultShown, { nudge, openMenu, pressHelper }) {
  const { state, plan, actions, expectsQuestions, startPage, skippedField } = run;
  const { actionHere, answered, sectionClosedOn, holdOpen, leftForAgent } = sections;
  function clickNextAction(controls, immediateOnly = false) {
    // A page the plan has questions for that shows none yet is still drawing: its helpers wait for
    // them, a tile pick aside (W44-03, Progressive Business Owner Info in KY and OH, 2026-10-26: the
    // business type's Search was the only thing to do on the undrawn page, its click counted as
    // something done there, and "Ok, start quote." followed it).
    const blank = !controls.length && expectsQuestions && currentPage() === startPage;
    const pairs = assign(controls, plan);
    const has = (path) => answered(pairs, path);
    const blocked = [];
    // A helper's button with something open over it: waits, as one waiting for its prerequisites.
    const holdCovered = (a, el) => {
      blocked.push(a.action);
      state.report.blocked.push({
        id: a.action,
        why: COVERED_HELPER,
        waits: [{ say: 'what is open over it closed' }],
        text: buttonText(el).slice(0, 60) || (a.label ?? ''),
      });
    };
    for (const a of actions.filter(
      (x) =>
        (!immediateOnly || x.immediate) &&
        (!blank || x.onBlankPage) &&
        (window === window.top || x.inFrame),
    )) {
      // A link verified by its going away that is back on its page (NTL removed by hand, then
      // asked for again) is due again.
      if (state.clicked.has(a.action) && a.verify === 'gone' && actionHere(a) && findButton(a))
        state.clicked.delete(a.action);
      if (state.clicked.has(a.action) || state.exhausted.has(a.action) || !actionHere(a)) continue;
      // A blank repeater row is already sufficient: do not add a duplicate merely because
      // its fields have not been filled yet (or the agent went back to this step).
      if (a.unlessSelector && deepQueryAll(document, a.unlessSelector).length) {
        state.clicked.add(a.action);
        continue;
      }
      // A helper that answers many questions at once (AmWINS' Default all answers to No) would
      // reset an answer the agent gave on this page: not clicked while one is here (the rules
      // answer the other questions one by one), and not counted as clicked either.
      if (a.skipIfProtected && controls.some((c) => skippedField(c))) continue;
      if (state.report.halted || pageBusy()) return false;
      if (
        a.action === 'printSend' &&
        controls.some((c) => /^(email|e mail|fax)$/.test(c.text) && hasValue(c))
      ) {
        state.report.blocked.push({
          id: a.action,
          why: 'Email or Fax is ticked; untick it to print',
        });
        continue;
      }
      if (a.unless.some(has) || (a.unlessActions ?? []).some((id) => state.clicked.has(id))) {
        state.clicked.add(a.action);
        continue;
      }
      // A coverage section already added and closed on the page, by the agent or an earlier fill:
      // its Done is done, unclicked, so what follows it runs (general liability's "+" after cargo:
      // the maintainer, 2026-10-28, after an FL run where the agent closed cargo and GL was never
      // added). Only as this fill found the page (after a click of its own, a "+", a section still
      // being drawn isn't closed), and with no Done with this coverage showing (a section is open).
      if (
        closedSection(a) &&
        !state.report.actions.some((x) => !x.alreadyShown) &&
        !findButton(a) &&
        sectionClosedOn(controls, closedSection(a), { found: true })
      ) {
        state.clicked.add(a.action);
        state.report.actions.push({ id: a.action, text: 'closed on the page', alreadyShown: true });
        continue;
      }
      // Recalculate only when the rates are out of date; otherwise it isn't waited for.
      if (a.needsRecalculation && !ratesStale()) continue;
      const button = findButton(a);
      // `nudge`: a button that shows only once the page took an answer (Progressive's "Done with
      // this coverage" after the cargo commodity): with everything else ready and no button, that
      // answer is picked again, once (the agent's re-pick is what made it show).
      if (
        !button &&
        a.nudge &&
        !state.nudged.has(a.action) &&
        a.after.every(has) &&
        a.afterActions.every((id) => state.clicked.has(id))
      ) {
        const pair = pairs.find(({ step }) => step.path === a.nudge && step.value != null);
        if (pair && agreesWith(pair.step, pair.control)) {
          return nudge(a, pair);
        }
      }
      // Menu items ("Add Vehicle" under "Add") only show once their menu button is opened.
      const alreadyShown = a.verify === 'revealed' && resultShown(a, pairs);
      if (!button && !a.opener && !alreadyShown) continue;
      const holds = actions.filter((h) => (a.heldBy ?? []).includes(h.baseAction) && holdOpen(h));
      // A page button that the carrier refuses while a required question is empty (Rates' bill
      // plan, SC 2026-10-07: clicked right after UM/UIM were cleared, and nothing opened).
      const openRequired = a.waitRequired
        ? controls.filter((c) => c.required && !hasValue(c) && !skippedField(c))
        : [];
      const leftOpen = a.whenClear ? leftForAgent(controls) : 0;
      const valueReady =
        !a.afterValue ||
        pairs.some(
          ({ step, control }) =>
            step.path === a.afterValue[0] &&
            new RegExp(a.afterValue[1], 'i').test(selectedText(control) ?? ''),
        );
      const ready =
        !holds.length &&
        !openRequired.length &&
        !leftOpen &&
        (!a.afterAny?.length || a.afterAny.some(has)) &&
        (!a.needsPremium || premiumReady()) &&
        (!a.needsRecalculation || ratesStale()) &&
        a.after.every(has) &&
        a.afterActions.every((id) => state.clicked.has(id)) &&
        (!a.afterPages.length || a.afterPages.some((p) => state.visited.has(p))) &&
        valueReady;
      if (!ready) {
        // Name what it waits for (field paths, buttons, pages: no client values), so the panel
        // and the usage log say why a helper didn't run: `why` for the log, and `waits` (the same,
        // by kind) to tell, at the end of the fill, one the page did itself (doneByPage).
        const waits = [
          ...a.after.filter((p) => !has(p)).map((path) => ({ path })),
          ...(a.afterAny?.length && !a.afterAny.some(has) ? [{ any: a.afterAny }] : []),
          ...a.afterActions.filter((id) => !state.clicked.has(id)).map((action) => ({ action })),
          ...(a.afterPages.length && !a.afterPages.some((p) => state.visited.has(p))
            ? [{ pages: a.afterPages }]
            : []),
          ...(a.needsPremium && !premiumReady() ? [{ say: 'a current premium' }] : []),
          ...(!valueReady ? [{ path: a.afterValue[0], set: true }] : []),
          ...holds.map((h) => ({ action: h.action, say: `${h.label ?? h.baseAction} resolved` })),
          ...openRequired
            .slice(0, 3)
            .map((c) => ({ say: `${c.label || 'a required question'} answered` })),
          ...(leftOpen ? [{ say: NOTHING_LEFT }] : []),
        ];
        const waitingFor = waits.map(
          (w) =>
            w.say ??
            (w.any
              ? `one of ${w.any.join(' / ')}`
              : w.action
                ? `${w.action} clicked`
                : w.pages
                  ? `${w.pages.join(' / ')} visited`
                  : `${w.path}${w.set ? ' set' : ''}`),
        );
        blocked.push(a.action);
        state.report.blocked.push({
          id: a.action,
          why: waitingFor.length
            ? `waiting for ${waitingFor.join(', ')}`
            : 'waiting for its prerequisites',
          waits,
        });
        continue;
      }
      // Its result already shows (the agent ran the lookup before Fill): done, not clicked again.
      if (alreadyShown) {
        state.clicked.add(a.action);
        state.report.actions.push({
          id: a.action,
          text: 'already shown on the page',
          alreadyShown: true,
        });
        continue;
      }
      if (!button) {
        const opener = !state.openersTried.has(a.action) && findButton({ text: a.opener });
        if (!opener) continue;
        // Something open over it (a dialog, a message): not clicked through it.
        if (coveredBy(opener)) {
          holdCovered(a, opener);
          continue;
        }

        return openMenu(a, opener);
      }
      if (
        (a.loads || a.quietMs) &&
        !(state.quiet?.action === a.action && state.quiet.sig === signature())
      ) {
        state.loadDue = a.action;
        return false;
      }
      // Something open over it (a dialog, a message): not clicked through it; clicked once it's gone.
      if (coveredBy(button)) {
        holdCovered(a, button);
        continue;
      }

      return pressHelper(a, button);
    }
    return false;
  }

  return clickNextAction;
}
