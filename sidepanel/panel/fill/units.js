// Match lists, forms and arriving pages to the active driver, vehicle or trailer.
import { planFor } from '../plan-for.js';
import { unitListSpecs, unitToAdd, unitMissing, unitMissingItem, unitExtraRowsItem } from '../../../src/units.js';
import { knownStep } from '../../../src/usage.js';
import { state } from '../core/state.js';
import { persistDoneActions } from '../core/storage.js';
import { runKit } from './kit.js';
import { save } from '../intake/save.js';
import { renderPickers } from '../record/units.js';
import { formScoped } from '../scope.js';
import { fillCurrent } from '../fill-checks.js';

// On the carrier's vehicle list page, work on the first intake vehicle not added yet (its Add
// Vehicle or VIN lookup not done in this quote). When every vehicle is in, the active one stays
// and nothing is left to add, so the page's Continue is clicked. Trailers (added from the same
// list) and the driver list work the same way (a driver or trailer counts as entered once its
// page was filled).
async function pickListItem(carrier, page, ctx = { tabId: state.tab?.id, intake: state.intake, revision: state.intakeRevision }) {
  await pickUnitForm(carrier, ctx);
  if (!fillCurrent(ctx)) return;
  await pickUnitToAdd(carrier, ctx);
  if (!fillCurrent(ctx)) return;
  await verifyListed(carrier, page, ctx);
  // Another tab came to the front while the list was read: its own fill picks for it.
  if (!fillCurrent(ctx)) return;
  const lists = [
    [carrier?.vehicleList, 'vehicles', (i) => ['lookupVin', 'addVehicle'].some((a) => state.doneActions.has(`${a}:${i}`))],
    // A trailer only once its page was filled: Add Trailer opened and left (an unsupported tile)
    // doesn't count, and Vehicle Summary holds Continue for it (the action's `unfinished` note).
    [carrier?.trailerList, 'trailers', (i) => state.doneActions.has(`trailerEntered:${i}`)],
    [carrier?.driverList, 'drivers', (i) => state.doneActions.has(`driverEntered:${i}`)],
  ];
  for (const [listPage, list, done] of lists) {
    if (!listPage || page !== listPage) continue;
    const next = (state.intake?.record[list] ?? []).findIndex((_, i) => !done(i));
    if (next < 0 || next === state.active[list]) continue;
    state.active[list] = next;
    await save();
    if (!fillCurrent(ctx)) return;
    renderPickers();
  }
}

// Where one address draws each unit's form (formScoped: GEICO's Add Vehicle or Trailer, Add
// Driver), a new, blank form while the panel's unit was already filled on another one is the next
// intake unit no form was filled for (FL live run, 2026-10-21: the second vehicle's and the second
// driver's forms waited for a pick). The driver the carrier lists itself (`listedDriver`: GEICO's
// owner who drives) is never the one an Add Driver form is for, nor the one its quote leaves out
// (`omittedDriver`: GEICO's owner who doesn't drive, TNI 2026-10-26 and 2026-10-27, T1, V3). A form with answers (a
// saved unit opened again) or with no unit left keeps the pagekit hold.
async function pickUnitForm(carrier, ctx) {
  if (!formScoped(carrier) || !Number.isInteger(ctx.tabId) || !ctx.intake) return;
  let forms = null;
  try {
    const frames = await runKit(ctx.tabId, carrier, () => globalThis.__raterKit?.unitFormsNow?.() ?? null);
    forms = frames.map((f) => f?.result).find(Array.isArray) ?? null;
  } catch { return; }
  if (!fillCurrent(ctx)) return;
  const record = ctx.intake.record ?? {};
  let picked = false;
  for (const { list, id, blank } of forms ?? []) {
    const bound = state.unitForms?.[list] ?? {};
    if (!blank || Object.hasOwn(bound, id)) continue;
    const listed = list === 'drivers' ? carrier.listedDriver?.(record) ?? -1 : -1;
    const omitted = list === 'drivers' ? carrier.omittedDriver?.(record) ?? -1 : -1;
    const taken = new Set(Object.values(bound));
    const free = (i) => !taken.has(i) && i !== listed && i !== omitted;
    const active = state.active[list] ?? 0;
    if (free(active)) continue;
    const next = (record[list] ?? []).findIndex((_, i) => free(i));
    if (next < 0) continue;
    state.active[list] = next;
    picked = true;
  }
  if (!picked) return;
  await save();
  if (fillCurrent(ctx)) renderPickers();
}

// Where one address shows the quote's unit lists on a step (carrier.unitLists: GEICO's Vehicles and
// Trailers, Drivers), the unit the fill adds next (`ctx.adding`: { list, index }, for the plan: the
// chooser's answer and the add helpers), read from the lists and chosen by src/units.js unitToAdd:
// the intake's next unit no fill answered a form for and the list doesn't show (marked
// `<unit>Entered:<i>` while the list is on screen), never the driver GEICO lists itself, none while
// the list holds as many units as the intake, and none the list can't be read for while it has a
// row no intake unit is known to be on (it may be that one, added by hand). With no unit form on
// screen (the list, the chooser, the owner's own forms) the picker moves to that unit, so the plan
// is for it. The plan clicks the list's "+" and the chooser's Next for it (`click`) with "Fill the
// pages" or "Click Continue when the page is done" on (TNI, FL live run 5, 2026-10-21, W43-20), and
// on the agent's own Fill this page with both off (FL live run 6, 2026-10-21: Fill this page on the
// vehicle list did nothing, and the agent clicked "+"); an automatic fill with both off only answers
// the chooser.
async function pickUnitToAdd(carrier, ctx) {
  ctx.adding = null;
  ctx.unitsListed = false;
  ctx.unitMissing = null;
  ctx.listGaps = null;
  if (!carrier?.unitLists?.length || !Number.isInteger(ctx.tabId) || !ctx.intake) return;
  const record = ctx.intake.record ?? {};
  const specs = unitListSpecs(carrier, record);
  let seen = null;
  try {
    const frames = await runKit(ctx.tabId, carrier, (specs) => {
      const kit = globalThis.__raterKit;
      if (!kit?.unitList) return null;
      return { step: kit.step?.() ?? '', forms: kit.unitFormsNow?.() ?? null, lists: specs.map((s) => kit.unitList(s.selector, s.items)) };
    }, [specs.map(({ selector, items }) => ({ selector, items }))]);
    seen = frames.map((f) => f?.result).find((x) => x && Array.isArray(x.lists)) ?? null;
  } catch { return; }
  if (!seen || !fillCurrent(ctx)) return;
  const next = unitToAdd(carrier, record, knownStep(carrier, seen.step), seen, { unitForms: state.unitForms, done: state.doneActions });
  if (!next) return;
  // Every intake unit on the list on screen: its Looks Good may be clicked (advanceFor). A list
  // holding as many rows as the intake that isn't read as complete is said in the usage log, in
  // counts only (W43-40: GEICO's Looks Good never clicked on a list that needed a VIN or name read).
  ctx.unitsListed = !!next.complete;
  const read = next.read;
  ctx.listNote = !next.complete && read && read.rows >= read.units ? `list: ${read.rows} rows for ${read.units} units, ${read.shown} shown, ${read.saved} saved by a fill` : null;
  // And told to the agent (GAP-02): each intake unit the list can be read for that isn't on it, and
  // the rows no intake unit is known to be (noteMissingUnit).
  if (next.missing?.length || next.extra) {
    const spec = carrier.unitLists.find((s) => s.steps.includes(knownStep(carrier, seen.step)));
    ctx.listGaps = { missing: next.missing ?? [], extra: next.extra ?? 0, lists: spec?.lists ?? [] };
  }
  if (next.marks.some((id) => !state.doneActions.has(id))) {
    next.marks.forEach((id) => state.doneActions.add(id));
    persistDoneActions(ctx.tabId, state.doneActions);
  }
  if (!next.adding) return;
  ctx.adding = { ...next.adding, click: !!(ctx.settings?.autoPages || ctx.settings?.autoAdvance || ctx.asked) };
  const { list, index } = next.adding;
  if (next.move && state.active[list] !== index) {
    state.active[list] = index;
    await save();
    if (fillCurrent(ctx)) renderPickers();
  }
  // The list on screen without this unit, and no helper that would add it even with its clicks
  // allowed (GEICO's Add Driver while the panel's driver is another one): named after the fill,
  // left for the agent (noteMissingUnit; W44-01, OH 2026-10-26: the quote printed with one of two
  // drivers, the panel silent).
  try { ctx.unitMissing = unitMissing(next, planFor(record, carrier, { ...state.active, adding: { ...next.adding, click: true } })); } catch { /* no plan, nothing said */ }
}

// The unit pickUnitToAdd found missing from the list on screen with nothing to add it (ctx.unitMissing),
// as an item the top frame's report leaves for the agent, which holds its Continue: the list's Looks
// Good is the agent's (W44-01).
// A list whose rows look full but aren't the intake's (ctx.listGaps, GAP-02): each intake unit not on
// it and the rows the intake doesn't have, the same way.
function noteMissingUnit(results, ctx) {
  if (!ctx.unitMissing && !ctx.listGaps) return;
  const top = results.find((r) => r.frameId === 0)?.result;
  if (!top || top.halted) return;
  const record = ctx.intake?.record ?? {};
  const items = [
    ...(ctx.unitMissing ? [unitMissingItem(ctx.carrier, record, ctx.unitMissing)] : []),
    ...(ctx.listGaps?.missing ?? []).map((u) => unitMissingItem(ctx.carrier, record, u)),
    ...(ctx.listGaps?.extra ? [unitExtraRowsItem(ctx.carrier, ctx.listGaps.lists, ctx.listGaps.extra)] : []),
  ];
  top.noData = [...(top.noData ?? []), ...items];
  top.blockers = [...(top.blockers ?? []), ...items.map((item) => `needs you: ${item.label}`)];
}

// On the vehicle list, a trailer is on the quote when the list shows its VIN (Progressive lists each
// unit with its VIN), and not when the list shows the quote's vehicles by VIN but not this one
// (Add Trailer left by Back or the top menu, Codex on PR #43). Without VINs to compare, the return
// from its page decides (unitArrival).
async function verifyListed(carrier, page, ctx = { tabId: state.tab?.id, intake: state.intake, revision: state.intakeRevision }) {
  if (carrier?.driverList && page === carrier.driverList) return verifyDrivers(carrier, ctx);
  const onList = (carrier?.trailerList && page === carrier.trailerList) || (carrier?.vehicleList && page === carrier.vehicleList);
  if (!onList || !Number.isInteger(ctx.tabId)) return;
  const record = ctx.intake?.record ?? {};
  const vin = (u) => String(u?.vin ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const trailers = (record.trailers ?? []).map(vin);
  const vehicles = (record.vehicles ?? []).map(vin);
  if (![...vehicles, ...trailers].some((v) => v.length >= 11)) return;
  let shown = null;
  const tabId = ctx.tabId;
  try {
    const frames = await runKit(tabId, carrier, (vins) => globalThis.__raterKit?.listed?.(vins) ?? null, [[...vehicles, ...trailers]]);
    shown = frames.map((f) => f?.result).find(Array.isArray) ?? null;
  } catch { return; }
  if (!shown || !fillCurrent(ctx)) return;
  const showsVins = shown.slice(0, vehicles.length).some(Boolean);
  // A vehicle back from its own pages (vehicleReturned, unitArrival) that the list now shows by
  // its VIN is on the quote, however it got there (the agent's own VIN lookup included): Add
  // Vehicle is never clicked for it again (live run 2026-10-10: the automatic fill added the same
  // vehicle a second time). The VIN alone isn't enough: the list also shows the vehicles the USDOT
  // lookup found, which aren't on the quote until added (audit 2026-10-10). A VIN not shown
  // proves nothing.
  if (carrier.vehicleList === page) {
    vehicles.forEach((v, i) => {
      if (v.length >= 11 && shown[i] && state.doneActions.has(`vehicleReturned:${i}`)) for (const id of [`lookupVin:${i}`, `addVehicle:${i}`]) state.doneActions.add(id);
    });
  }
  trailers.forEach((v, i) => {
    if (v.length < 11) return;
    if (shown[vehicles.length + i]) state.doneActions.add(`trailerEntered:${i}`);
    else if (showsVins) state.doneActions.delete(`trailerEntered:${i}`);
  });
  persistDoneActions(tabId, state.doneActions);
}

// On the driver list, a driver it shows by name (first and last) is entered, also when the panel
// was closed while the agent finished the driver's page (Codex on PR #43). A name not shown proves
// nothing (the list may write it another way): the return from the driver page decides. Nor does
// a name another intake driver's name holds (two John Smiths, Ann Lee and Mary Ann Lee): one row
// would count for both, and the other driver would never be added (Codex on PR #43).
async function verifyDrivers(carrier, ctx = { tabId: state.tab?.id, intake: state.intake, revision: state.intakeRevision }) {
  if (!Number.isInteger(ctx.tabId)) return;
  const words = (d) => [d.first, d.last].flatMap((n) => String(n ?? '').toUpperCase().split(/[^A-Z0-9]+/)).filter((w) => w.length >= 2);
  const drivers = (ctx.intake?.record?.drivers ?? []).map(words);
  const names = (ctx.intake?.record?.drivers ?? []).map((d, i) => drivers.some((other, j) => j !== i && drivers[i].every((w) => other.includes(w)))
    ? [] : [d.first, d.last].filter(Boolean));
  if (!names.some((n) => n.length >= 2)) return;
  let shown = null;
  const tabId = ctx.tabId;
  try {
    const frames = await runKit(tabId, carrier, (items) => globalThis.__raterKit?.listed?.(items) ?? null, [names]);
    shown = frames.map((f) => f?.result).find(Array.isArray) ?? null;
  } catch { return; }
  // The agent switched tabs meanwhile: the answer is about the other tab's quote (Codex on PR #43).
  if (!shown || !fillCurrent(ctx)) return;
  shown.forEach((on, i) => { if (on) state.doneActions.add(`driverEntered:${i}`); });
  persistDoneActions(tabId, state.doneActions);
}

// A driver or trailer is entered once the carrier took its page: its list comes back from it (its
// Continue went through). Answers filled there alone don't count: the page may still have failed
// or been left (Codex on PR #43). A driver page Progressive filled itself from Business Owner Info
// counts the same way once continued (OK 2026-10-07: the list added that driver again).
function unitArrival(carrier, from, page) {
  for (const [unitPage, listPage, list, marker] of [[carrier?.driverPage, carrier?.driverList, 'drivers', 'driverEntered'], [carrier?.trailerPage, carrier?.trailerList, 'trailers', 'trailerEntered']]) {
    if (!unitPage || from !== unitPage || page !== listPage) continue;
    // The unit the form named, when it named one (W43-37): a form for no intake driver marks none.
    const named = state.unitNamed?.list === list && state.unitNamed.page === unitPage ? state.unitNamed : null;
    const index = named ? named.index : state.active[list] ?? 0;
    if (index != null) state.doneActions.add(`${marker}:${index}`);
    if (named) state.unitNamed = null;
    persistDoneActions();
  }
  // Back on the vehicle list from the active vehicle's pages: only a mark that it may be on the
  // quote; the list showing its VIN decides (verifyListed).
  if (carrier?.vehicleList && page === carrier.vehicleList && carrier.vehiclePages?.includes(from)) {
    state.doneActions.add(`vehicleReturned:${state.active.vehicles ?? 0}`);
    persistDoneActions();
  }
}

export { pickListItem, noteMissingUnit, unitArrival };
