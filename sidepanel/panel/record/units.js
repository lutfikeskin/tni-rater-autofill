// Show the units relevant to this page and release discarded form bindings.
import { state } from '../core/state.js';
import { persistUnitForms } from '../core/storage.js';
import { tabStep } from '../scope.js';
import { pageOf } from '../usage/watch.js';

// The intake lists the page in front is about one of, or adds the next of: Progressive's vehicle
// and trailer pages and their list, Add Driver and the driver list; GEICO's Vehicles (vehicles and
// trailers) and Drivers & Incidents steps. None elsewhere: a business page isn't about a driver,
// and AmWINS shows every driver and every vehicle on one page.
function unitListsHere(carrier = state.tab?.carrier, page = pageOf(state.tab?.url), step = tabStep(carrier)) {
  if (!carrier) return [];
  const lists = new Set();
  if (carrier.vehiclePages?.includes(page) || carrier.vehicleList === page || (step && carrier.vehicleSteps?.includes(step))) lists.add('vehicles');
  if (carrier.trailerPages?.includes(page) || carrier.trailerList === page || (step && carrier.vehicleSteps?.includes(step))) lists.add('trailers');
  if (carrier.driverPage === page || carrier.driverList === page || (step && carrier.driverSteps?.includes(step))) lists.add('drivers');
  return [...lists];
}

// Which driver / vehicle / trailer the page is about (only when the intake has several, and only
// on a page about one of them: unitListsHere), as a compact choice each at the top of the page view.
// Said as data (state.pickers: the list, what it is, each one's name, the one picked); checks-view.jsx
// draws them.
function renderPickers() {
  if (!state.intake) return;
  const { record } = state.intake;
  const here = unitListsHere();
  /** @type {['drivers' | 'vehicles' | 'trailers', string, string[]][]} */
  const specs = [
    ['drivers', 'Driver', ['first', 'last']],
    ['vehicles', 'Vehicle', ['year', 'make', 'model']],
    ['trailers', 'Trailer', ['year', 'make', 'type']],
  ];
  const pickers = [];
  for (const [list, what, fields] of specs) {
    const selectable = here.includes(list) && (record[list] ?? []).length > 1;
    if (!selectable) continue;
    const names = record[list].map((item, i) => {
      const label = fields.map((field) => item[field]).filter(Boolean).join(' ');
      return `${i + 1}. ${label || what}`;
    });
    pickers.push({ list, what, names, active: state.active[list] ?? null });
  }
  // Said again only when what it shows changes.
  if (JSON.stringify(pickers) !== JSON.stringify(state.pickers ?? [])) state.pickers = pickers;
}

// The unit forms on screen as the agent discarded their changes (GEICO's "Yes, Discard Changes"; the
// recorder sends the forms with the click): a form's unit was never saved from it, so it no longer
// holds that unit (unitForms). The next blank form is filled for it, and the list's "+" adds it, unless
// the list already shows it (W44-05, PA 2026-10-26: the van's discarded form kept the van bound, so the
// next blank form was filled as the box truck and the van was never added). Its other marks stay: a
// unit a list showed while bound is still on the quote.
function releaseDiscardedForms(forms) {
  let released = false;
  for (const { list, id } of forms) {
    if (!id || !Object.hasOwn(state.unitForms?.[list] ?? {}, id)) continue;
    delete state.unitForms[list][id];
    released = true;
  }
  if (released) persistUnitForms(state.tab?.id, state.unitForms);
}

// Picking vehicle (driver, trailer) `index` in the panel: the forms bound to it (unitForms) are
// let go, so the form on the page now can be filled for it (pagekit holds a form while the active
// unit was filled on another one). Other units' forms stay theirs, the one on the page too: picking
// the next vehicle before saving this one must not type the next vehicle into it. (The kit binds
// only a form it answered something on, so the owner's Add Driver, which GEICO already lists and
// the kit leaves empty, never holds the next driver back.)
function releaseUnitForms(list, index) {
  const forms = state.unitForms?.[list];
  if (!forms) return;
  const gone = Object.keys(forms).filter((id) => forms[id] === index);
  for (const id of gone) delete forms[id];
  if (gone.length) persistUnitForms(state.tab?.id, state.unitForms);
}

export { releaseDiscardedForms, releaseUnitForms, renderPickers };
