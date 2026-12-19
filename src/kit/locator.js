// @ts-check
// The locator: which control on the page answers each plan step (`assign`), and which option of
// a list is the answer (`matchOption`), with the unit-row and option helpers they use. The fill
// engine (src/kit/pagekit.js) creates it once (`createLocator(kit)`) and keeps the names it calls;
// the engine's helpers come in `kit` (they live in its closure), the ones defined further down the
// engine as functions called when needed (`currentPage`, `stepKey`). `extraRowKeys` is the
// engine's own Map, shared.

// The maintainer's 2026-11-07 option fallback policy is documented in locator-options.
import { optionMatching, ruleRegex } from './locator-options.js';
import { rowMatching } from './locator-rows.js';
export { ruleRegex };

/**
 * @typedef {{count: number, key: string, rows: WeakMap<Element, string>}} ExtraRow
 * @typedef {Pick<typeof import('./text.js'), 'squash' | 'humanize' | 'STATE_NAMES' | 'isPlaceholderOption'>} LocatorText
 * @typedef {Pick<typeof import('./dom.js'), 'optionsOf' | 'safeMatches' | 'shownControl' | 'stepIs' | 'stepKey'>} LocatorControls
 * @param {LocatorText & LocatorControls & {
 *   unitFormsOf: typeof import('./units.js').unitFormsOf,
 *   currentPage: () => string,
 *   extraRowKeys: Map<string, ExtraRow>
 * }} kit
 */
export function createLocator(kit) {
  const {
    squash,
    optionsOf,
    safeMatches,
    shownControl,
    unitFormsOf,
    stepIs,
    stepKey,
    currentPage,
    extraRowKeys,
  } = kit;
  const choices = optionMatching(kit);
  const { idText, matchedVehicleRow, witnessRow, rowWitnessOf, namedRow, notes } = rowMatching(
    kit.humanize,
  );

  // Kinds of step that answer a text box, and kinds that pick a choice: which of two questions
  // reading the same ("Business Name" as a registered-name choice, or a box) is a step's.
  const TEXT_STEPS = new Set(['text', 'date', 'address-suggest']);
  const TYPED_STEPS = new Set(['date', 'address-suggest']);
  // Yes / No too (Codex on PR #43): a question that became a text box is never typed "Yes" into.
  const CHOICE_STEPS = new Set(['choice', 'pick-not', 'first-option', 'selected-option', 'bool']);

  // Pairs plan steps with page fields. A carrier's known question is found by what it is, never
  // by its question id: Progressive renumbered every question on 2026-10-07, and an id kept from
  // before then named another question (Business Name got the trucker type). So, by
  // - the field's data-model name (`field`, Duck Creek's fieldref: "ComprehensiveInput.Deductible"),
  //   on whatever page it is; its expected wording (`ask`/`re`) is a check: other words on the field
  //   fill it, flagged for the agent (`reworded`);
  // - else its question on its page (`ask`, the exact text, or `re` on `pages`), never a field
  //   another rule knows by its data-model name; the first one after an anchor question when the
  //   text repeats (`askAfter`: the business "City" comes after "Street Address", the owner's after
  //   "Home Address"; with no anchor on screen, none);
  // - else the list offering a given answer (`withOption`), or a selector.
  // A known question not found stays with the agent: it never falls back to a looser label rule.
  // A data-model name not on the page while its expected wording is (a renamed field) is reported
  // (`pairs.renamed`) and left with the agent. Then label rules, then a pass on the field's name/id.
  // Each pair says how it was found (`how`).
  // On a one-address application whose steps share their field names (GEICO's GiveFirstName is the
  // owner on one step and a driver on another), a rule kept to steps (`steps`) or to a form
  // (`whenShown` / `unlessShown`: a question only that form asks) is live only there; one that
  // isn't live neither answers nor claims a field. A unit's form that may be another unit's is held
  // (`pairs.units`, `pairs.held`; see unitFormsOf).
  function assign(controls, plan) {
    const used = new Set();
    const donePaths = new Set();
    const pairs = [];
    // Steps with a witness whose unit's row isn't among the rows on the page (none or several
    // read as the unit): left for the agent, named by unit (pairs.unwitnessed).
    const unwitnessed = [];
    // The rows a witness step chooses among: known questions, never unfamiliar ones, also while
    // no unit's row is among them yet (the rows before an import) (pairs.witnessed).
    const witnessed = new Set();
    // Rows showing a witness (a VIN) no intake unit has: a vehicle on the quote the intake doesn't
    // list. Never answered or changed; each row is a check for the agent (pairs.extraRows).
    const extraRows = new Map();
    // Rows of a per-unit question that name their unit: the rule each is for.
    // One no step took (e.g. a row matching no intake unit, or identical-model rows tied without
    // distinguishing VINs) is a check naming the row for the agent, never an unfamiliar question
    // (pairs.unmatchedRows).
    const namedRows = new Map();
    // Units whose step genuinely tied on one or more labelled rows (VIN tie or full-hint caption
    // tie, never an unrelated unit sharing only year+make): `makePager` uses this to avoid emitting
    // a contradictory "No row on this page reads as Vehicle N" note alongside `unmatchedRows`.
    const tiedCandidates = [];
    const page = currentPage();
    // The step on screen, read only for a plan kept to steps ('' when no step is named: then no
    // stepped rule is live, and GEICO's fields stay the agent's).
    const stepNow = plan.some((s) => s.steps?.length) ? stepKey() : '';
    const live = (s) =>
      (!s.steps?.length || stepIs(s.steps, stepNow)) &&
      (!s.whenShown || !!shownControl(controls, s.whenShown)) &&
      (!s.unlessShown || !shownControl(controls, s.unlessShown));
    const steps = plan.filter(live).map((s) => ({
      ...s,
      reC: s.re ? ruleRegex(s.re) : null,
      exC: s.ex ? ruleRegex(s.ex) : null,
    }));
    const units = unitFormsOf(controls, steps);
    // Steps of a held form: they keep their fields (no other rule takes them, and they aren't
    // unfamiliar), but answer nothing.
    const isHeld = (s) =>
      !!s.whenShown?.unit && !!units.find((u) => u.list === s.whenShown.unit)?.held;
    // Every witness value an intake unit claims (its VIN): a row reading as none of them isn't ours.
    const wanted = new Set(
      steps
        .filter((s) => s.witness)
        .map((s) => idText(s.witness.value))
        .filter(Boolean),
    );
    const take = (s, c, how, reworded = false) => {
      used.add(c);
      donePaths.add(s.path);
      pairs.push({ step: s, control: c, how, reworded });
    };
    const fits = (s, c) => (!s.control || c.kind === s.control) && !(c.kind === 'checkbox' && s.kind !== 'bool');
    // A label pattern kept to pages or steps is a known question there, as a data-model name is.
    const known = (s) =>
      !!(s.field || s.ask?.length || (s.reC && (s.pages?.length || s.steps?.length)));
    // A question's own pages (`notPages`: never there, whatever finds it).
    const onPage = (s) =>
      (!s.pages?.length || s.pages.includes(page)) && !s.notPages?.includes(page);
    // A data-model name is found on any page, except where the step is fenced off: a trailer's
    // questions carry the vehicle's names (RiskInput.VIN), so each is kept to its own pages.
    const nameHere = (s) => (s.pageOnly ? onPage(s) : !s.notPages?.includes(page));
    const worded = (s) => !!s.ask?.length || !!s.reC;
    const textIs = (s, x) =>
      !!x.text &&
      ((s.ask ?? []).some((a) => squash(a) === x.text) ||
        (!!s.reC && s.reC.test(x.text) && !(s.exC && s.exC.test(x.text))));
    // Data-model names some rule knows here: those fields are that rule's, never a text rule's. A
    // name fenced off this page (a trailer's RiskInput.PAValue on Add Vehicle) claims nothing here.
    const stepFields = (s) => (s.field ? [s.field, ...(s.fieldAliases ?? [])] : []);
    const claimed = new Set(steps.filter((s) => s.field && nameHere(s)).flatMap(stepFields));
    const isIt = (s, x) =>
      s.field
        ? stepFields(s).includes(x.ref) && nameHere(s)
        : onPage(s) && worded(s) && !claimed.has(x.ref) && textIs(s, x);
    // A choice is never typed into a box, nor a typed address or date put in a choice; a plain
    // text step only gives way to a box when its text names a box and a choice.
    const definite = (s, x) =>
      !(CHOICE_STEPS.has(s.kind) && x.kind === 'text') &&
      !(TYPED_STEPS.has(s.kind) && x.kind !== 'text');
    const kindFits = (s, x) => !(TEXT_STEPS.has(s.kind) && x.kind !== 'text');
    const afterAnchor = (same, anchor) => {
      const at = controls.findIndex((x) => x.text === squash(anchor));
      const next = at < 0 ? null : same.find((x) => controls.indexOf(x) > at);
      return next ? [next] : [];
    };
    // The fields a known question is on this page (several: one per vehicle, or one per group).
    const fieldsOf = (s) => {
      if (!known(s)) return [];
      // `control`: the kind of field the question is, when its text is shared with another kind.
      // `row`: 1-based entity row/column key (`adapter().row`), when a field or caption repeats across units.
      let same = controls.filter(
        (x) =>
          isIt(s, x) &&
          definite(s, x) &&
          (!s.control || x.kind === s.control) &&
          (s.row == null || String(x.row ?? '') === String(s.row)),
      );
      if (!same.length && s.allowMissingRef && s.control && onPage(s)) {
        same = controls.filter(
          (x) => !x.ref && x.kind === s.control && s.ask?.some((a) => squash(a) === x.text),
        );
      }
      if (same.length > 1 && same.some((x) => kindFits(s, x)))
        same = same.filter((x) => kindFits(s, x));
      // The anchor tells repeated texts apart; a data-model name is already the one field.
      return s.askAfter && !s.field ? afterAnchor(same, s.askAfter) : same;
    };
    const found = new Map(steps.map((s) => [s, fieldsOf(s)]));
    // A label fallback can't tell rows of one question apart, nor a vehicle's question from
    // another vehicle's: those are only answered by a known question and its vehicle. (Rows of one
    // question share a question id on the page: that compares the page with itself.)
    const repeated = new Set(
      controls.map((x) => x.q).filter((q, i, all) => q && all.indexOf(q) !== i),
    );
    // Fields of a per-vehicle question: its steps come one per vehicle (activeVehicle true or
    // false), with or without a year/make/model to name its row.
    const perVehicle = new Set(
      steps.filter((s) => s.activeVehicle != null).flatMap((s) => found.get(s)),
    );
    // A page about one vehicle (Add Vehicle): no question names a vehicle and the per-vehicle
    // questions sit in one row. Rows of several vehicles without their names stay with the agent.
    const oneVehicle =
      !controls.some((x) => x.vehicle || x.vehicleId) &&
      new Set([...perVehicle].map((x) => x.row)).size <= 1;

    // Distinct known questions may share intake data (business and home ZIP/City).
    // Match every known question; path deduplication applies only to label fallbacks.
    for (const s of steps) {
      if (isHeld(s)) continue;
      let c = null;
      let how = s.field ? 'field' : 'text';
      const same = found.get(s);
      if (known(s) && s.activeVehicle != null) {
        // One step per vehicle (several in the quote): on a page showing one vehicle at a time, the
        // active vehicle's; otherwise the row matching this unit's VIN (when the page shows one) or
        // labelled with its year/make/model (when unambiguous across both rows and intake units).
        // Labelled rows left unmatched (including tied identical-model vehicles without VINs) are
        // recorded in `namedRows` so they route to `unmatchedRows` checks instead of `unknown` +
        // `pageChanged` (W49-06).
        if (oneVehicle) {
          c = s.activeVehicle && same.length === 1 ? same[0] : null;
        } else {
          c = matchedVehicleRow(same, s, steps, found, tiedCandidates);
          for (const x of same)
            if ((x.vehicle || x.vehicleId) && !namedRows.has(x)) namedRows.set(x, s);
        }
        if (c && used.has(c)) c = null;
      } else if (known(s)) {
        // Without a vehicle, several fields for one question are ambiguous: they stay yellow.
        // `each`: a question repeated in several groups, one step per group.
        const free = same.filter((x) => !used.has(x));
        c = s.each ? (free[0] ?? null) : free.length > 1 ? null : (free[0] ?? null);
      } else if (onPage(s)) {
        how = 'selector';
        if (s.selector) {
          const all = controls.filter(
            (x) =>
              safeMatches(x.el, s.selector) || x.radios?.some((r) => safeMatches(r, s.selector)),
          );
          const matching = all.filter((x) => !used.has(x));
          // A repeated question's rows (AmWINS' vehicle rows): the step's unit's row is the one
          // whose witness (its VIN) reads as the unit's, never the row at the unit's position.
          // No such row, or two, while rows are there: the unit is the agent's (unwitnessed).
          if (s.witness) {
            c = witnessRow(matching, s.witness);
            if (!c && all.length) unwitnessed.push(s);
            for (const x of all) {
              witnessed.add(x);
              const w = rowWitnessOf(x, s.witness);
              if (w?.value && !wanted.has(w.value) && !extraRows.has(w.el))
                extraRows.set(w.el, s.witness);
            }
          } else if (s.activeVehicle != null && all.some((x) => x.vehicle)) {
            // A per-unit question's rows that name their unit (GEICO's coverage rows, "2020 RAM 3500
            // …", a trailer among the vehicles): the step's unit's row is the one naming it, never
            // the row at the unit's position, which a trailer listed among the vehicles shifts
            // (GEICO live run, 2026-10-28). A row no unit names, or two alike, is the agent's (namedRows).
            c = s.vehicleHint ? namedRow(all, s, steps) : null;
            if (c && used.has(c)) c = null;
            for (const x of all) if (x.vehicle && !namedRows.has(x)) namedRows.set(x, s);
          } else c = matching[0] ?? null;
          // An ignored step for every match (`every`: the gateway's other product boxes, however many).
          if (s.ignore && s.every) for (const x of matching.slice(1)) take(s, x, how);
        }
        // A dropdown with no usable label, known by one of its options ("NO PRIOR").
        if (!c && s.withOption) {
          how = 'option';
          c = controls.find(
            (x) =>
              !used.has(x) && optionsOf(x).some((o) => squash(o.text) === squash(s.withOption)),
          );
        }
      }
      // Reworded: found by its data-model name, its wording isn't the rule's. A field with no wording
      // of its own (nameOnly) can't say so: it was taken for reworded, a check that held Progressive's
      // Rates helpers on TX's caption-less PIP limit (live recording, 2026-10-23).
      if (c && s.field && !c.ref) how = 'text';
      if (c) take(s, c, how, !!s.field && worded(s) && !c.nameOnly && !textIs(s, c));
    }
    // A held form's fields (its steps' and its marker question) that no live step took: nobody
    // else's, and not unfamiliar either. The form is one check for the agent (fill).
    const held = new Set();
    for (const s of steps.filter(isHeld)) {
      const mine = known(s)
        ? found.get(s)
        : s.selector
          ? controls.filter(
              (x) =>
                safeMatches(x.el, s.selector) || x.radios?.some((r) => safeMatches(r, s.selector)),
            )
          : [];
      for (const x of mine) if (!used.has(x)) held.add(x);
    }
    for (const u of units) if (u.held && !used.has(u.marker)) held.add(u.marker);
    for (const x of held) used.add(x);
    // A data-model name not on the page, while its expected wording is: the field was probably renamed.
    const renamed = steps
      .filter((s) => s.field && worded(s) && onPage(s) && nameHere(s) && !found.get(s).length)
      .flatMap((s) => {
        const x = controls.find(
          (y) =>
            !used.has(y) &&
            !stepFields(s).includes(y.ref) &&
            !claimed.has(y.ref) &&
            textIs(s, y) &&
            (s.row == null || String(y.row ?? '') === String(s.row)),
        );
        return x ? [{ step: s, control: x }] : [];
      });
    // A label rule kept out of a carrier's row sections (`notWithin`): its rows are answered by
    // their own rules, or stay the agent's.
    const fenced = (s, x) =>
      !!s.notWithin?.some((sel) => {
        try {
          return !!x.el?.closest(sel);
        } catch {
          return false;
        }
      });
    for (const field of ['text', 'hint']) {
      for (const s of steps) {
        if (!s.reC || known(s) || isHeld(s) || donePaths.has(s.path) || !onPage(s)) continue;
        const c = controls.find(
          (x) =>
            !used.has(x) &&
            !repeated.has(x.q) &&
            !perVehicle.has(x) &&
            !fenced(s, x) &&
            x[field] &&
            fits(s, x) &&
            s.reC.test(x[field]) &&
            !(s.exC && s.exC.test(x[field])),
        );
        if (c) take(s, c, field === 'text' ? 'label' : 'name');
      }
    }
    // A list condition with a value (`onlyIf`: GEICO's Medical Payments is Not Included where it
    // offers no limit, Basic PIP I decline where Medical Payments offers one; TNI, 2026-10-26,
    // W44-26) answers in place of the rule's, read from the lists on the page now, so every check of
    // the answer (kept, accepted, changed since it was given) agrees with what was given.
    for (const p of pairs) {
      const value =
        p.step.onlyIf && p.step.value != null && !p.step.note
          ? choices.holdingCondition(p.step, p.control, pairs)?.value
          : null;
      if (value != null) p.step = { ...p.step, value };
    }
    const unmatchedRows = [...namedRows]
      .filter(([x]) => !used.has(x))
      .map(([control, step]) => ({ control, step }));
    const tiedUnits = new Set(
      tiedCandidates
        .filter(({ rows }) => rows.some((x) => !used.has(x)))
        .map(({ unit }) => `${unit.list}:${unit.index}`),
    );
    // Numbered by their place among the page's rows (by their witness controls), never by value.
    const witnesses = steps.filter((s) => s.witness).map((s) => s.witness);
    const rowWitnesses = [
      ...new Set(
        controls.flatMap((x) =>
          witnesses.some((w) => safeMatches(x.el, w.selector)) ? [x.el] : [],
        ),
      ),
    ];
    const identities = [...extraRows].map(([el, witness]) =>
      JSON.stringify([
        witness.selector,
        String(witness.path ?? '').replace(/\[\d+\]/g, '[]'),
        idText(el.value),
      ]),
    );
    // A removed identity loses its acknowledgement, including a later re-addition of the same VIN.
    // Without visible witness rows (another application step), absence proves no removal.
    if (rowWitnesses.length) {
      for (const identity of extraRowKeys.keys())
        if (!identities.includes(identity)) extraRowKeys.delete(identity);
    }
    const rowDetails = [...extraRows].map(([el, witness], i) => {
      const identity = identities[i];
      const count = identities.filter((id) => id === identity).length;
      // A duplicate's VIN cannot identify which row was reviewed. Keep its key on that DOM
      // control through reordering; after a redraw each duplicate requires fresh confirmation.
      if (extraRowKeys.get(identity)?.count !== count) {
        extraRowKeys.set(identity, {
          count,
          key: `extra-row:${crypto.randomUUID()}`,
          rows: new WeakMap(),
        });
      }
      const entry = extraRowKeys.get(identity);
      if (count > 1 && !entry.rows.has(el)) entry.rows.set(el, `extra-row:${crypto.randomUUID()}`);
      return {
        witness,
        position: rowWitnesses.indexOf(el) + 1,
        key: count === 1 ? entry.key : entry.rows.get(el),
      };
    });
    return Object.assign(pairs, {
      renamed,
      unwitnessed,
      witnessed,
      unmatchedRows,
      tiedUnits,
      held,
      units,
      extraRows: rowDetails,
    });
  }

  return { assign, ...choices, ...notes };
}
