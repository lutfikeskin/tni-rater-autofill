// @ts-check
import { currentPage, pageBusy } from './adapter.js';
import { fieldKey, getControlReads, stepKey, stepIs } from './dom.js';
import { COVERED_HELPER, findAdvanceButton, findButton } from './actions.js';
import { AGENT_PRESSED } from './apply.js';
/** @import { FillRun } from './cursor-run.js' */
/** @import { FillPage } from './cursor-page.js' */

/**
 * @param {FillRun} run
 * @param {FillPage} page
 */
export function checkBlockers(run, page, sections, finalRead, reconcile, advance, doneSteps) {
  const { state, startPage, plan, actions } = run;
  const { stepChanged, startStep, premiumPages, snapshotPremium } = page;
  const { actionHere, settledItem, answered } = sections;
  const { stillHere, pairs, controls, endReads, finalControls } = finalRead;
  // A helper the agent must otherwise do by hand (the vehicle tile) that couldn't be clicked here,
  // once the helpers it follows have run (an NTL still on the quote after the agent set it to No).
  if (
    window === window.top &&
    currentPage() === startPage &&
    !stepChanged() &&
    !state.stoppedAt &&
    !state.unreadStep
  ) {
    for (const a of actions) {
      if (
        !a.missing ||
        state.clicked.has(a.action) ||
        state.exhausted.has(a.action) ||
        !actionHere(a) ||
        findButton(a) ||
        !a.afterActions.every((id) => state.clicked.has(id)) ||
        a.unlessActions?.some((id) => state.clicked.has(id)) ||
        settledItem(a)
      )
        continue;
      // A markable one carries its own id, scoped as `clicked` has it, for the panel's Mark done.
      state.report.noData.push({
        label: a.label ?? a.name,
        path: a.path,
        name: a.name,
        key: null,
        q: null,
        controlKind: null,
        note: a.missing,
        action: a.markable ? a.action : null,
      });
    }
    // Clicked earlier, but what it adds never got in (Add Trailer opened, the trailer page left
    // without filling it): the agent finishes it before Continue. A helper kept to a container
    // (`within`: GEICO's add row) says so only where its list is on screen, not on the unit's
    // own form, which one address draws in its place.
    for (const a of actions) {
      if (
        !a.unfinished ||
        !a.doneWhen?.length ||
        !state.clicked.has(a.action) ||
        a.doneWhen.some((id) => state.clicked.has(id)) ||
        !actionHere(a) ||
        (a.within && !findButton(a, { disabledToo: true }))
      )
        continue;
      state.report.noData.push({
        label: a.label ?? a.name,
        path: a.path,
        name: a.name,
        key: null,
        q: null,
        controlKind: null,
        note: a.unfinished,
      });
    }
  }
  // A button that was waiting earlier in this fill and got clicked later isn't waiting any more.
  // Nor is one that waited only for answers the page now shows, once the page took the button
  // away: Progressive looked a second vehicle's VIN up by itself once it was typed (SC
  // 2026-10-19), and the panel still said Look up VIN was waiting for the VIN. The page did it,
  // so it's done, unclicked, as one already shown is: a helper that follows it (Add Trailer after
  // every vehicle's lookup) doesn't wait for it either. One still waiting for another helper, a
  // page or a premium stays, as does a menu item (`opener`: shown only with its menu open) and a
  // helper the agent must do by hand (`missing`, reported above).
  const doneByPage = (b) => {
    if (
      !stillHere ||
      !b.waits?.length ||
      !b.waits.every((w) => w.path && !w.set && answered(pairs, w.path))
    )
      return false;
    const a = actions.find((x) => x.action === b.id);
    // A missing button never proves a value-dependent action ran, even when
    // that particular value was already selected and absent from its waits.
    return !!a && !a.afterValue && !a.opener && !a.missing && !findButton(a);
  };
  for (const b of state.report.blocked) {
    if (state.clicked.has(b.id) || !doneByPage(b)) continue;
    state.clicked.add(b.id);
    state.report.actions.push({ id: b.id, text: 'done by the page itself', alreadyShown: true });
  }
  // Each helper once, with what held it last (its prerequisites in one round, something open over
  // it in the next).
  state.report.blocked = state.report.blocked.filter(
    (b, i, all) => !state.clicked.has(b.id) && all.findLastIndex((x) => x.id === b.id) === i,
  );
  // Helpers still held by something open over them: the panel names them (`coveredHelpers`).
  const coveredHelpers = state.report.blocked
    .filter((b) => b.why === COVERED_HELPER)
    .map((b) => b.text);
  if (coveredHelpers.length) state.report.coveredHelpers = coveredHelpers;
  // The items as the page is now, from the read above (no read or wait of its own): one whose
  // question is gone is no item and holds nothing; the others say what the page shows now.
  if (stillHere) {
    reconcile(controls, pairs, getControlReads() - endReads);
    snapshotPremium(premiumPages == null && state.report.premium !== undefined);
  }
  // Where each item's field is on the page (`order`: its place among the page's questions, in
  // document order), so the side panel lists what's left in the page's order, whichever kind
  // of item it is. Read once, from the page as it is now (as the last round read it when a
  // helper opened the next page). An item with no field there (a helper, a unit without its row,
  // a field gone since) gets none: the panel lists it last.
  const placeOf = new Map();
  (stillHere ? controls : state.roundControls).forEach((c, i) => {
    const key = fieldKey(c);
    if (!placeOf.has(`${key}|${c.label}`)) placeOf.set(`${key}|${c.label}`, i);
    if (!placeOf.has(key)) placeOf.set(key, i);
  });
  // Answers filled too: the panel lists the whole page in one list, in this order.
  for (const x of [
    state.report.filled,
    state.report.unknown,
    state.report.failed,
    state.report.noData,
    state.report.leftRequired,
    state.report.kept,
    state.report.checks,
  ].flat()) {
    // Rows of one question share a key; their labels tell them apart.
    const at =
      x.key == null ? undefined : (placeOf.get(`${x.key}|${x.label}`) ?? placeOf.get(x.key));
    if (at !== undefined) x.order = at;
  }
  // Anything the agent should look at before moving on.
  // The carrier probably changed this page: a known field renamed, or most of its questions
  // unfamiliar at once. Continue waits for the agent, and the panel says so.
  state.report.pageChanged =
    state.report.renamed.length > 0 ||
    (state.report.unknown.length >= 5 &&
      state.report.unknown.length >= 0.4 * Math.max(1, state.report.fields));
  // A field drawn without a caption (the cargo commodity lists) is named after its rule.
  const called = (x) => x.label || x.name || x.path || 'a question with no label';
  state.report.blockers = [
    ...(state.report.pageChanged
      ? [
          `page changed: ${state.report.unknown.length} unfamiliar question(s)${state.report.renamed.length ? `, ${state.report.renamed.length} known field(s) renamed` : ''}`,
        ]
      : []),
    // An unfamiliar question with no answer yet is left for the agent even when the page
    // doesn't mark it required (Progressive validates some only on Continue).
    ...state.report.unknown
      .filter((x) => x.required || x.current == null)
      .map((x) => `unfamiliar: ${called(x)}`),
    ...state.report.noData.map((x) => `needs you: ${called(x)}`),
    ...state.report.failed.map((x) => `failed: ${called(x)}`),
    ...state.report.leftRequired.map((x) => `required: ${called(x)}`),
    ...state.report.kept.filter((x) => x.differs).map((x) => `differs: ${called(x)}`),
    // Another step's hidden fields (otherStep: AmWINS' prior carriers, filled again on every
    // step) are confirmed on their own step, not again on each later one (audit 2026-10-10).
    ...state.report.checks.filter((x) => !x.otherStep).map((x) => `check: ${called(x)}`),
    ...state.report.blocked.map(
      (x) => `button: ${x.id}${x.why?.startsWith('waiting for ') ? ` (${x.why})` : ''}`,
    ),
    ...(state.report.halted ? [state.report.reason] : []),
    // The agent's own button during the fill (Next, "+", Looks Good): that step's move is theirs.
    ...(state.agentPressed ? [AGENT_PRESSED] : []),
  ];
  if (state.agentPressed) state.report.agentPressed = true;
  // The step this fill was on: the one it started on when the agent moved to another meanwhile
  // (its items are that step's).
  state.report.stepKey = stepChanged() ? startStep : stepKey();
  // A page the plan expects questions on that shows none yet, with nothing done on it, is still
  // drawing (Business Owner Info right after the state is picked, OK 2026-10-07): Continue there
  // only gets "fields are empty" errors. (A tile page that was clicked continues.) Only a frame of
  // the page in front says so: Progressive keeps a hidden frame loaded with Business Owner Info's
  // address for the whole quote, and on every later page it found none of "its" questions and said
  // the page wasn't drawn, so the panel took the top frame's held Continue for "No questions found"
  // and filled the page once more (live recording, 2026-10-24). On a page the plan has questions for,
  // only a tile pick is done while it shows none (clickNextAction, W44-03).
  const notDrawn =
    !state.report.fields &&
    !state.report.actions.length &&
    !state.report.blockers.length &&
    (state.topPage == null || state.topPage === startPage) &&
    plan.some((s) => s.pages?.includes(startPage));
  // The panel tries such a page again in a moment, and says nothing of it yet (W43-42).
  if (notDrawn && !state.report.halted) state.report.notDrawn = true;
  // Continue only on a page or step the carrier lists (`pages`, `steps`: the maintainer,
  // 2026-11-07, audit ENG-01): one it doesn't list, a page the carrier added or renamed, is
  // answered and left for the agent. Done there with a Continue showing that would have been
  // clicked, the report says so (`unlisted`): the panel tells the agent, and the log names it.
  const listed =
    !advance ||
    ((!advance.pages?.length || advance.pages.includes(currentPage())) &&
      (!advance.steps?.length ||
        (!!state.report.stepKey && stepIs(advance.steps, state.report.stepKey))));
  if (
    advance &&
    !listed &&
    window === window.top &&
    !state.report.blockers.length &&
    !notDrawn &&
    !state.report.halted &&
    currentPage() === startPage &&
    !stepChanged() &&
    !(advance.exceptPages ?? []).includes(currentPage()) &&
    findAdvanceButton(advance.text, advance)
  )
    state.report.unlisted = true;
  if (
    advance &&
    listed &&
    window === window.top &&
    !state.report.blockers.length &&
    !notDrawn &&
    currentPage() === startPage &&
    !stepChanged() &&
    !pageBusy() &&
    !(advance.exceptPages ?? []).includes(currentPage()) &&
    !doneSteps.includes(state.report.stepKey)
  ) {
    return { placeOf, called, finalControls };
  }
  return null;
}
