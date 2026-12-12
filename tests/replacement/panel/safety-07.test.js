// Replaces test/sidepanel-safety.test.mjs lines 8985–10473: GEICO's edits, forms and fills per step and unit, the agent's own pick from a row, the quote-state hold, the dock's words, the business profile's log.
import { afterEach, expect, test } from 'vitest';
import { amwins } from '../../../src/carriers/amwins.js';
import { geico } from '../../../src/carriers/geico.js';
import { makeChrome } from './chrome-fake.js';
import { put } from './harness.js';
import {
  closePanels,
  edited,
  eventsLogged,
  fillsOn,
  gate,
  kitPage,
  openPanel,
  panelOf,
  pdfFile,
  plain,
  report,
  setIntake,
  setTab,
  settle,
  tick,
} from './safety-07-helpers.js';

afterEach(closePanels);

const GEICO_QUOTE = 'https://sales.geico.com/quote';
/** AmWINS as a carrier at an address of the test's: one address, its steps by name. */
const AMWINS = { id: 'amwins', name: 'AmWINS', practice: false, layoutSteps: amwins.layoutSteps };
const QUOTE_A = 'https://carrier.test/quote-A';
const UNREAD =
  'The step on screen could not be read (the progress bar and the page title disagree): fill again once the page settles.';
const BOTH_FILLS = /** @type {const} */ (['fillPage', 'autoFill']);
const PROGRESSIVE_PAGES = {
  vehiclePages: ['AddVehicle'],
  trailerPages: ['AddTrailer'],
  driverPage: 'AddDriver',
};

/** GEICO's own Continue, without its Looks Good. */
const listed = (carrier) => ({ ...carrier.advance, listed: undefined });

/** The page in front as one filled before, with its report: its next automatic fill is a follow-up (autoFill). */
function filledBefore(panel, entry = { fields: 1, filled: 0 }) {
  const {
    core: { state },
    reportModel,
    usage,
  } = panel;
  state.autoPages.add(usage.pageOf(state.tab.url));
  const key = reportModel.currentReportKey();
  const before = { key, tabId: state.tab.id, ...entry };
  state.reports.set(key, before);
  return before;
}

/** The page in front filled by the agent's Fill this page, or by an automatic follow-up, to its end (or as far as its page answers). */
async function fillBy(panel, which, options = {}) {
  if (which === 'fillPage') {
    panel.fill.fillPage(options);
    await settle(40);
    return;
  }
  if (!panel.core.state.reports.has(panel.reportModel.currentReportKey())) filledBefore(panel);
  panel.coordinator.scheduleAutoFill(panel.usage.pageOf(panel.core.state.tab.url));
  await tick(650);
  await settle(40);
}

/** What the recorder in the tab in front says, as Chrome hands it to the panel. */
function recorderSays(panel, message, sender = {}) {
  const { tab } = panel.core.state;
  panel.chrome.events.runtime.onMessage.fire(
    { ra: 'usage', ...message },
    { tab: { id: tab.id, url: tab.url }, frameId: 0, documentId: 'doc-0', ...sender },
    () => {},
  );
}

test("a one-address step about one vehicle or driver is scoped like Progressive's vehicle and driver pages", async () => {
  const {
    core: { state },
    scope,
    reportModel,
    coordinator,
  } = await panelOf();
  put(state, {
    tab: { id: 1, carrier: geico },
    active: { vehicles: 1, drivers: 2, trailers: 0 },
    tabSteps: new Map([[1, 'Vehicles']]),
    viewTabs: new Map([[1, 1]]),
  });
  const { reportKey } = reportModel;
  expect(reportKey(1, '/quote', geico, { vehicles: 1 }, 'Vehicles')).toBe('1|/quote|v1|Vehicles');
  expect(reportKey(1, '/quote', geico, { drivers: 2 }, 'Drivers & Incidents')).toBe(
    '1|/quote|d2|Drivers & Incidents',
  );
  expect(
    reportKey(1, '/quote', geico, { vehicles: 1 }, 'Quote & Coverages'),
    'other steps are quote-wide',
  ).toBe('1|/quote||Quote & Coverages');
  // With no step given: the tab's, and the vehicle the panel's picker is on.
  expect(reportKey(1, '/quote', geico)).toBe('1|/quote|v1|Vehicles');
  expect(coordinator.viewOf(1, '/quote', geico)).toBe('t1:v1');
  expect(scope.editScope('/quote', geico)).toBe('/quote|v1');
  // The step the page named wins over the tab's, which can lag it by a message.
  state.tabSteps.set(1, 'Business & Owner Info');
  expect(scope.editScope('/quote', geico)).toBe('/quote|s:Business & Owner Info');
  expect(scope.editScope('/quote', geico, 'Vehicles')).toBe('/quote|v1');
  expect(scope.editScope('/quote', geico, 'Drivers & Incidents')).toBe('/quote|d2');
  expect(reportKey(1, '/quote', geico, state.active, 'Vehicles')).toBe('1|/quote|v1|Vehicles');
  // Another tab's report is never scoped by the step of the tab in front.
  expect(reportKey(2, '/quote', geico)).toBe('2|/quote||');
  // AmWINS (no unit steps) and Progressive (page names) as before.
  expect(reportKey(1, '/application/businessauto', amwins, { vehicles: 1 }, 'Vehicles')).toBe(
    '1|/application/businessauto||Vehicles',
  );
  expect(reportKey(1, 'AddVehicle', PROGRESSIVE_PAGES, { vehicles: 1 })).toBe('1|AddVehicle|v1|');
  expect(reportKey(1, 'Rates', PROGRESSIVE_PAGES, { vehicles: 1 })).toBe('1|Rates||');
  expect(coordinator.viewOf(1, 'AddDriver', PROGRESSIVE_PAGES)).toBe('t1:d2');
});

// GEICO asks one field name on several steps and forms at one address (the owner's and each
// driver's name, the business's and each vehicle's ZIP): an edit is kept to its step and form.
test('an agent edit on GEICO is scoped by its step, and on a unit step by its form; other carriers as before', async () => {
  const {
    core: { state },
    scope: { editScope },
  } = await panelOf();
  put(state, {
    tab: { id: 1, carrier: geico },
    active: { vehicles: 1, drivers: 2, trailers: 0 },
    tabSteps: new Map([[1, 'Business & Owner Info']]),
    unitShown: null,
  });
  const scope = (step, shown = null) => {
    state.unitShown = shown;
    return editScope('/quote', geico, step);
  };
  expect(scope('Business & Owner Info'), 'a step about no unit').toBe(
    '/quote|s:Business & Owner Info',
  );
  expect(scope('Quote & Coverages')).toBe('/quote|s:Quote & Coverages');
  // No unit form seen on the step yet: the picker's unit, as before.
  expect(scope('Vehicles')).toBe('/quote|v1');
  expect(scope('Drivers & Incidents')).toBe('/quote|d2');
  // The form the tab's latest fill ended on there: its unit, or the form itself while held.
  expect(scope('Vehicles', { step: 'Vehicles', list: 'vehicles', id: 'Id_V', held: false })).toBe(
    '/quote|v1',
  );
  expect(
    scope('Vehicles', { step: 'Vehicles', list: 'trailers', id: 'Id_T', held: false }),
    "the trailer form is the trailer's",
  ).toBe('/quote|tr0');
  expect(
    scope('Vehicles', { step: 'Vehicles', list: 'vehicles', id: 'Id_H', held: true }),
    'a held form is its own',
  ).toBe('/quote|f:Id_H');
  expect(
    scope('Drivers & Incidents', {
      step: 'Drivers & Incidents',
      list: 'drivers',
      id: 'Id_D',
      held: true,
    }),
  ).toBe('/quote|f:Id_D');
  // A form seen on another step says nothing about this one.
  expect(
    scope('Drivers & Incidents', { step: 'Vehicles', list: 'vehicles', id: 'Id_H', held: true }),
  ).toBe('/quote|d2');
  expect(
    scope('Business & Owner Info', { step: 'Vehicles', list: 'vehicles', id: 'Id_H', held: true }),
  ).toBe('/quote|s:Business & Owner Info');
  // A step not known: the page. None given: the tab's.
  expect(scope(null)).toBe('/quote');
  expect(scope(undefined)).toBe('/quote|s:Business & Owner Info');
  state.tabSteps.delete(1);
  expect(scope(undefined)).toBe('/quote');
  // Another tab's units and form (rememberFill), not the tab in front's.
  state.unitShown = { step: 'Vehicles', list: 'vehicles', id: 'Id_H', held: true };
  expect(
    editScope('/quote', geico, 'Vehicles', {
      active: { vehicles: 0 },
      shown: { step: 'Vehicles', list: 'vehicles', id: 'Id_V', held: false },
    }),
  ).toBe('/quote|v0');
  expect(editScope('/quote', geico, 'Vehicles', { active: { vehicles: 0 }, shown: null })).toBe(
    '/quote|v0',
  );
  // Progressive and AmWINS as before, whatever the tab's shown form.
  state.tabSteps.set(1, 'Vehicles');
  expect(
    ['AddVehicle', 'AddTrailer', 'AddDriver', 'Rates'].map((p) => editScope(p, PROGRESSIVE_PAGES)),
  ).toEqual(['AddVehicle|v1', 'AddTrailer|tr0', 'AddDriver|d2', 'Rates']);
  expect(
    ['Vehicles', 'Drivers', null, undefined].map((s) =>
      editScope('/application/businessauto', amwins, s),
    ),
  ).toEqual(Array(4).fill('/application/businessauto'));
});

test("a GEICO fill always leaves the page's own edits alone, and the kit gets the rest by step, unit and form", async () => {
  const {
    core: { state },
    scope: { fillSkip, fillSkipBy },
  } = await panelOf();
  put(state, { active: { vehicles: 0, drivers: 0, trailers: 0 } });
  const keys = new Map([
    ['/quote', new Set(['ref:GiveNote'])],
    ['/quote|s:Business & Owner Info', new Set(['ref:GiveLastName', 'ref:GiveZip'])],
    ['/quote|v1', new Set(['ref:GiveYear'])],
    ['/quote|v0', new Set(['ref:GiveVin'])],
    ['/quote|tr0', new Set(['ref:GiveOtherVehicleType'])],
    ['/quote|d1', new Set(['ref:GiveFirstName'])],
    ['/quote|f:Id_H', new Set(['ref:GiveCostNew'])],
    ['/other', new Set(['a'])],
    ['/other|s:Vehicles', new Set(['b'])],
    ['/other|f:Id_X', new Set(['c'])],
  ]);
  const stepUnits = { Vehicles: 'vehicles', 'Drivers & Incidents': 'drivers' };
  expect(
    fillSkip(keys, '/quote|v1', '/quote', geico),
    'only the edits made where no step was read',
  ).toEqual(['ref:GiveNote']);
  expect(fillSkipBy(keys, '/quote', geico, { vehicles: 1, drivers: 1, trailers: 0 })).toEqual({
    steps: { 'Business & Owner Info': ['ref:GiveLastName', 'ref:GiveZip'] },
    units: {
      vehicles: ['ref:GiveYear'],
      trailers: ['ref:GiveOtherVehicleType'],
      drivers: ['ref:GiveFirstName'],
    },
    forms: { Id_H: ['ref:GiveCostNew'] },
    stepUnits,
  });
  expect(
    fillSkipBy(keys, '/quote', geico)?.units.vehicles,
    "the picker's units when none are given",
  ).toEqual(['ref:GiveVin']);
  expect(fillSkipBy(new Map(), '/quote', geico)).toEqual({
    steps: {},
    units: { vehicles: [], trailers: [], drivers: [] },
    forms: {},
    stepUnits,
  });
  // Other carriers: the fill's own scope, as before, and nothing by step.
  const progressive = { id: 'progressive', vehiclePages: ['AddVehicle'] };
  const prog = new Map([
    ['AddVehicle|v1', new Set(['a'])],
    ['AddVehicle', new Set(['b'])],
  ]);
  expect(fillSkip(prog, 'AddVehicle|v1', 'AddVehicle', progressive)).toEqual(['a']);
  expect(fillSkip(prog, 'AddVehicle|v0', 'AddVehicle', progressive)).toEqual([]);
  expect(fillSkipBy(prog, 'AddVehicle', progressive)).toBe(null);
  const amw = new Map([['/application/businessauto', new Set(['c'])]]);
  expect(fillSkip(amw, '/application/businessauto', '/application/businessauto', amwins)).toEqual([
    'c',
  ]);
  expect(fillSkipBy(amw, '/application/businessauto', amwins)).toBe(null);
});

/** What the kit is told for the tab in front, as the panel builds it (fillOptions). */
const fillOptionsOf = (panel, carrier, active, { autoAdvance = false, unitsListed = false } = {}) =>
  panel.coordinator.fillOptions(carrier, {}, autoAdvance, active, unitsListed);

test("a continued GEICO step is remembered per vehicle by the step the kit read, not the tab's", async () => {
  const {
    core: { state },
    fill,
  } = await panelOf();
  // The switches off: nothing waits for the page's next step.
  put(state, {
    active: { vehicles: 0, drivers: 0 },
    tab: { id: 1, url: GEICO_QUOTE, carrier: geico },
    tabSteps: new Map([[1, 'Business & Owner Info']]),
    switches: { autoPages: false, autoFollowUps: false },
  });
  fill.afterFill(
    [/** @type {never} */ ({ advanced: 'Next', signatureBefore: 'before', stepKey: 'Vehicles' })],
    { carrier: geico, page: '/quote' },
  );
  fill.afterFill(
    [
      /** @type {never} */ ({
        advanced: 'Next',
        signatureBefore: 'before',
        stepKey: 'Business Class & USDOT',
      }),
    ],
    { carrier: geico, page: '/quote' },
  );
  expect([...state.doneSteps]).toEqual(['/quote|v0|Vehicles', '/quote||Business Class & USDOT']);
});

// A step with forms and lists is continued per form and button (the kit's advanceKey): Vehicles is
// left by each unit's Next, then Looks Good (FL live run 3, 2026-10-21).
test('a GEICO Continue is remembered per form and button, by the key the kit gave', async () => {
  const panel = await panelOf();
  const {
    core: { state },
    fill,
  } = panel;
  setIntake(panel, {});
  put(state, {
    active: { vehicles: 1, drivers: 0 },
    tab: { id: 1, url: GEICO_QUOTE, carrier: geico },
    tabSteps: new Map([[1, 'Vehicles']]),
    switches: { autoPages: false, autoFollowUps: false },
  });
  const NEXT = 'Vehicles@next@Id_YesNoPreQuoteHaveFullVinActivity_63452';
  fill.afterFill(
    [
      /** @type {never} */ ({
        advanced: 'Next',
        signatureBefore: 'before',
        stepKey: 'Vehicles',
        advanceKey: NEXT,
      }),
    ],
    { carrier: geico, page: '/quote', active: state.active },
  );
  fill.afterFill(
    [
      /** @type {never} */ ({
        advanced: 'Looks Good',
        signatureBefore: 'before',
        stepKey: 'Vehicles',
        advanceKey: 'Vehicles@looks good',
      }),
    ],
    { carrier: geico, page: '/quote', active: state.active },
  );
  expect([...state.doneSteps]).toEqual([`/quote|v1|${NEXT}`, '/quote|v1|Vehicles@looks good']);
  // They reach the kit as they were given, by their own step and the plan's vehicle.
  expect(fillOptionsOf(panel, geico, { vehicles: 1, drivers: 0, trailers: 0 }).doneSteps).toEqual([
    NEXT,
    'Vehicles@looks good',
  ]);
  expect(fillOptionsOf(panel, geico, { vehicles: 2, drivers: 0, trailers: 0 }).doneSteps).toEqual(
    [],
  );
});

test("GEICO's Continue reaches the kit with the switch on: Looks Good only once every intake unit is on the list", async () => {
  const panel = await panelOf();
  setIntake(panel, {});
  put(panel.core.state, { tab: { id: 1, url: GEICO_QUOTE, carrier: geico } });
  const { listed, ...rest } = geico.advance;
  expect(fillOptionsOf(panel, geico, undefined, { autoAdvance: false }).advance).toBe(null);
  expect(fillOptionsOf(panel, geico, undefined, { autoAdvance: true }).advance).toEqual(rest);
  expect(
    fillOptionsOf(panel, geico, undefined, { autoAdvance: true, unitsListed: true }).advance?.text,
  ).toBe(`(?:${rest.text})|(?:${listed})`);
  // Another carrier's, as it is.
  expect(
    fillOptionsOf(panel, amwins, undefined, { autoAdvance: true, unitsListed: true }).advance,
  ).toBe(amwins.advance);
});

// The panel's word on the tab's step lags the page by a message, and GEICO's Vehicles is continued
// once per vehicle.
test('steps already continued reach the kit by their own step: per vehicle on GEICO, as before elsewhere', async () => {
  const panel = await panelOf();
  const { state } = panel.core;
  setIntake(panel, {});
  const done = (carrier, active) => fillOptionsOf(panel, carrier, active).doneSteps;
  put(state, {
    tab: { id: 1, url: GEICO_QUOTE, carrier: geico },
    tabSteps: new Map([[1, 'Business & Owner Info']]),
    active: { vehicles: 0, drivers: 0, trailers: 0 },
    doneSteps: new Set([
      '/quote||Business Class & USDOT',
      '/quote|v0|Vehicles',
      '/quote|d0|Drivers & Incidents',
      '/other|v0|Vehicles',
    ]),
  });
  // The tab still said Business & Owner Info as the fill on Vehicles began.
  expect(done(geico)).toEqual(['Business Class & USDOT', 'Vehicles', 'Drivers & Incidents']);
  expect(
    done(geico, { vehicles: 1, drivers: 0, trailers: 0 }),
    "the next vehicle's Vehicles is a new step",
  ).toEqual(['Business Class & USDOT', 'Drivers & Incidents']);
  expect(
    done(geico, { vehicles: 0, drivers: 1, trailers: 0 }),
    "and the next driver's Drivers & Incidents",
  ).toEqual(['Business Class & USDOT', 'Vehicles']);
  state.tabSteps.set(1, 'Vehicles');
  state.active = { vehicles: 1, drivers: 0, trailers: 0 };
  expect(
    done(geico, { vehicles: 0, drivers: 0, trailers: 0 }),
    "the plan's vehicle, not the picker's",
  ).toEqual(['Business Class & USDOT', 'Vehicles', 'Drivers & Incidents']);
  // AmWINS: its raw headings (not always step names) pass as before, whatever the tab's step and row.
  put(state, {
    tab: { id: 1, url: 'https://x.test/application/businessauto', carrier: amwins },
    tabSteps: new Map([[1, 'Vehicles']]),
    doneSteps: new Set([
      '/application/businessauto||Draft Application Saved! / Vehicles',
      '/application/businessauto||Drivers',
      '/other||Drivers',
    ]),
  });
  expect(done(amwins, { vehicles: 1, drivers: 1, trailers: 0 })).toEqual([
    'Draft Application Saved! / Vehicles',
    'Drivers',
  ]);
  // Progressive: per vehicle on its vehicle pages, by the page alone.
  const progressive = { id: 'progressive', vehiclePages: ['/AddVehicle'] };
  put(state, {
    tab: { id: 1, url: 'https://x.test/AddVehicle', carrier: progressive },
    tabSteps: new Map(),
    doneSteps: new Set([
      '/AddVehicle|v0|Vehicle Information',
      '/AddVehicle|v1|Vehicle Information / Common Questions',
      '/Rates||Rates',
    ]),
  });
  expect(done(progressive, { vehicles: 1 })).toEqual(['Vehicle Information / Common Questions']);
});

test("the kit is told the stop steps by name, and the plan's units with the forms they were filled on", async () => {
  const panel = await openPanel();
  const {
    chrome,
    core: { state },
  } = panel;
  const record = { vehicles: [{}, {}], drivers: [{}, {}], trailers: [{}] };
  setIntake(panel, record);
  put(state, {
    tab: { id: 1, url: GEICO_QUOTE, carrier: geico },
    unitForms: { vehicles: { Id_Marker_101: 0 }, drivers: {}, trailers: {} },
  });
  const options = fillOptionsOf(panel, geico, { vehicles: 1, drivers: 1, trailers: 0 });
  expect(options.stopSteps).toEqual(['Final Quote Details', 'MVR & CLUE', 'Payment Information']);
  expect(options.units).toEqual({
    active: { vehicles: 1, drivers: 1, trailers: 0 },
    count: { vehicles: 2, drivers: 2, trailers: 1 },
    bound: { vehicles: { Id_Marker_101: 0 }, drivers: {}, trailers: {} },
  });
  put(options.units?.bound?.vehicles ?? {}, { Id_Marker_202: 1 });
  expect(
    Object.keys(state.unitForms.vehicles),
    "a copy: nothing the kit does writes the panel's record",
  ).toEqual(['Id_Marker_101']);
  // Other carriers: no stop steps, nothing bound, the plan's units all the same.
  put(state, { unitForms: undefined, active: { vehicles: 0, drivers: 0, trailers: 0 } });
  setIntake(panel, {});
  const other = fillOptionsOf(panel, { id: 'progressive' });
  expect([other.stopSteps, other.units]).toEqual([
    [],
    {
      active: { vehicles: 0, drivers: 0, trailers: 0 },
      count: { vehicles: 0, drivers: 0, trailers: 0 },
      bound: { vehicles: {}, drivers: {}, trailers: {} },
    },
  ]);
  // Both fills hand over the units their plan was built for (the agent picks others while the fill
  // gets ready), and whether the unit list on screen holds every intake unit (GEICO's Looks Good:
  // advanceFor): the list here holds both vehicles and the trailer.
  const { get } = chrome.api.tabs;
  for (const which of BOTH_FILLS) {
    setIntake(panel, record);
    put(state, {
      unitForms: { vehicles: {}, drivers: {}, trailers: {} },
      active: { vehicles: 1, drivers: 1, trailers: 0 },
      doneActions: new Set(),
      tabSteps: new Map([[7, 'Vehicles']]),
    });
    setTab(panel, { url: GEICO_QUOTE, carrier: geico });
    const page = fillsOn(chrome, {
      answer: () => report({ fields: 3, stepKey: 'Vehicles' }),
      kit: {
        step: () => 'Vehicles',
        unitFormsNow: () => [],
        unitList: (selector, items) =>
          /Vehicle/.test(selector) ? { rows: 3, shown: items.map(() => true) } : null,
      },
    });
    chrome.api.tabs.get = async (id) => {
      if (state.filling) state.active = { vehicles: 0, drivers: 0, trailers: 0 };
      return get(id);
    };
    await fillBy(panel, which);
    expect(page.fills.length, which).toBe(1);
    expect(page.fills[0].options.units, which).toMatchObject({
      active: { vehicles: 1, drivers: 1, trailers: 0 },
      count: { vehicles: 2, drivers: 2, trailers: 1 },
    });
    expect(page.fills[0].options.advance, `${which}: every unit listed`).toMatchObject({
      text: `(?:${listed(geico).text})|(?:${geico.advance.listed})`,
    });
  }
});

test("both fills hand GEICO's kit its skip and skipBy for the plan's units; other carriers no skipBy", async () => {
  for (const [carrier, url, page] of /** @type {const} */ ([
    [geico, GEICO_QUOTE, '/quote'],
    [AMWINS, QUOTE_A, '/quote-A'],
  ])) {
    for (const which of BOTH_FILLS) {
      const panel = await openPanel();
      const { state } = panel.core;
      setIntake(panel, { vehicles: [{}, {}] });
      put(state, {
        active: { drivers: 0, vehicles: 1, trailers: 0 },
        agentKeys: new Map([
          [page, new Set(['ref:GiveNote'])],
          [`${page}|s:Business & Owner Info`, new Set(['ref:GiveLastName'])],
          [`${page}|v1`, new Set(['ref:GiveYear'])],
        ]),
      });
      setTab(panel, { url, carrier });
      const { fills } = fillsOn(panel.chrome);
      await fillBy(panel, which);
      const said = `${which} on ${carrier.id}`;
      expect(fills.length, said).toBe(1);
      const [{ options }] = fills;
      expect(options.skip, `${said}: the page's own`).toEqual(['ref:GiveNote']);
      if (carrier === geico) {
        expect(options.skipBy, said).toMatchObject({
          steps: { 'Business & Owner Info': ['ref:GiveLastName'] },
          units: { vehicles: ['ref:GiveYear'] },
        });
      } else expect('skipBy' in options, `${said}: AmWINS' options as before`).toBe(false);
      await closePanels();
    }
  }
});

/** A filled page on the panel as the extension opens it, its fills counted: what the recorder says there may be followed up. */
async function followedPage({ url, carrier, step = null, switches = {} }) {
  const panel = await openPanel();
  const { state } = panel.core;
  setIntake(panel, { vehicles: [{}], drivers: [{}] });
  put(state, {
    switches: {
      autoPages: true,
      autoFollowUps: true,
      autoAdvance: true,
      checkBeforeContinue: true,
      ...switches,
    },
    tabSteps: new Map(step ? [[7, step]] : []),
  });
  setTab(panel, { url, carrier });
  state.autoPages.add(panel.usage.pageOf(url));
  const { fills } = fillsOn(panel.chrome);
  /** How many fills came of what the recorder said, its wait run out. */
  const after = async (message) => {
    const before = fills.length;
    recorderSays(panel, message);
    await tick(1000);
    await settle(30);
    return fills.length - before;
  };
  return { panel, state, fills, after };
}

// FL live run 3, 2026-10-21: the agent's Next on vehicle 1's form drew the list, which has no
// question, and nothing ran until the agent clicked "+".
test('on a GEICO unit list step, a form that went away gets a follow-up fill with the switch on', async () => {
  const { state, after } = await followedPage({
    url: GEICO_QUOTE,
    carrier: geico,
    step: 'Vehicles',
  });
  const removed = (page = '/quote') =>
    after({ event: 'removed_fields', page, keys: ['ref:GiveYear'] });
  expect(await removed()).toBe(1);
  state.tabSteps.set(7, 'Drivers & Incidents');
  expect(await removed()).toBe(1);
  // Another step, the switch off, or a carrier without unit lists: no fill, as before.
  state.tabSteps.set(7, 'Additional Business Info');
  expect(await removed()).toBe(0);
  state.tabSteps.set(7, 'Vehicles');
  put(state, { switches: { ...state.switches, autoAdvance: false } });
  expect(await removed()).toBe(0);
  await closePanels();
  const other = await followedPage({
    url: 'https://x.test/application/businessauto',
    carrier: amwins,
    step: 'Vehicles',
  });
  expect(
    await other.after({ event: 'removed_fields', page: '/application/businessauto', keys: ['x'] }),
  ).toBe(0);
  // (Questions drawn there would be followed up: the page itself takes automatic fills.)
  expect(
    await other.after({ event: 'new_fields', page: '/application/businessauto', keys: ['x'] }),
  ).toBe(1);
});

// FL live run 6, 2026-10-21: GEICO drew the vehicle list 5–7 s after the agent's Next on a vehicle
// form, after the follow-up for the form that went away had run, and nothing ran on the list.
test('a GEICO unit list drawn gets a follow-up fill with either switch on', async () => {
  const { panel, state, after } = await followedPage({
    url: GEICO_QUOTE,
    carrier: geico,
    step: 'Additional Business Info',
    switches: { autoAdvance: false, autoPages: true },
  });
  const drawn = (step) => after({ event: 'list_shown', page: '/quote', step });
  const switches = (patch) => put(state, { switches: { ...state.switches, ...patch } });
  // The step it came with counts, though the panel's word on the tab's step lags (its own listener
  // alone, before the tab's step is noted).
  /** @type {unknown[]} */ (panel.chrome.events.runtime.onMessage.listeners).length = 0;
  panel.chrome.events.runtime.onMessage.addListener(
    /** @type {import('./chrome-fake.js').Listener} */ (
      /** @type {unknown} */ (panel.usage.onRecorderMessage)
    ),
  );
  expect(await drawn('Vehicles')).toBe(1);
  expect(state.tabSteps.get(7)).toBe('Additional Business Info');
  switches({ autoPages: false, autoAdvance: true });
  expect(await drawn('Drivers & Incidents')).toBe(1);
  // Both off (the agent's Fill this page adds it then), a step without a list, or a carrier without
  // unit lists: nothing.
  switches({ autoAdvance: false });
  expect(await drawn('Vehicles')).toBe(0);
  switches({ autoAdvance: true });
  expect(await drawn('Quote & Coverages')).toBe(0);
  await closePanels();
  const other = await followedPage({
    url: 'https://x.test/application/businessauto',
    carrier: amwins,
  });
  expect(
    await other.after({ event: 'list_shown', page: '/application/businessauto', step: 'Vehicles' }),
  ).toBe(0);
});

/** How often a key of the panel's storage was written (one ending in ':': any key it begins). */
function writesOf(panel, name) {
  const writes = { count: 0 };
  panel.chrome.api.storage.onChanged.addListener((changes) => {
    if (
      Object.keys(/** @type {object} */ (changes)).some((key) =>
        name.endsWith(':') ? key.startsWith(name) : key === name,
      )
    )
      writes.count++;
  });
  return writes;
}

// Survey 2026-10-20: once a vehicle is saved, GEICO draws the next vehicle's form at the same
// address: the form a fill answered is bound to the unit its plan was for.
test("the unit form a fill answered is bound to the unit its plan was for, on the fill's own tab", async () => {
  const panel = await openPanel();
  const {
    chrome,
    core: { state },
    coordinator,
    tab,
  } = panel;
  setIntake(panel, { vehicles: [{}, {}], drivers: [{}, {}], trailers: [{}] });
  setTab(panel, { url: GEICO_QUOTE, carrier: geico });
  const kept = () => plain(chrome.api.storage.local.data.get('unitForms:intake-A:7'));
  const writes = writesOf(panel, 'unitForms:');
  const fill = async (frames, active, tabId = 7) => {
    coordinator.rememberFill(
      frames.map((f) => report(f)),
      { tabId, carrier: geico, page: '/quote', scope: '/quote', active },
    );
    await settle();
  };
  await fill(
    [{ unitForm: { list: 'vehicles', id: 'Id_YesNoPreQuoteHaveFullVinActivity_85493' } }],
    { vehicles: 0, drivers: 0, trailers: 0 },
  );
  // The next form, filled once the agent picked vehicle 2, and an Add Driver form.
  await fill(
    [
      { unitForm: { list: 'vehicles', id: 'Id_YesNoPreQuoteHaveFullVinActivity_37768' } },
      { unitForm: { list: 'drivers', id: 'Id_GiveDriverRelationshipToBusiness_83448' } },
    ],
    { vehicles: 1, drivers: 1, trailers: 0 },
  );
  const bound = {
    vehicles: {
      Id_YesNoPreQuoteHaveFullVinActivity_85493: 0,
      Id_YesNoPreQuoteHaveFullVinActivity_37768: 1,
    },
    drivers: { Id_GiveDriverRelationshipToBusiness_83448: 1 },
    trailers: {},
  };
  expect(plain(state.unitForms)).toEqual(bound);
  expect([writes.count, kept()], 'kept for a panel reload').toEqual([2, bound]);
  // A fill without a unit form, or with one the kit named oddly, binds nothing.
  await fill(
    [{}, { unitForm: { list: 'pets', id: 'x' } }, { unitForm: { list: 'vehicles', id: '' } }],
    { vehicles: 0 },
  );
  expect([writes.count, plain(state.unitForms)]).toEqual([2, bound]);
  // A fill finishing while another tab is in front binds on its own tab.
  put(state, {
    tab: { id: 8, url: GEICO_QUOTE, carrier: geico },
    unitForms: { vehicles: {}, drivers: {}, trailers: {} },
  });
  await fill([{ unitForm: { list: 'trailers', id: 'Id_GiveOtherVehicleType_55555' } }], {
    vehicles: 0,
    drivers: 0,
    trailers: 0,
  });
  expect(plain(state.tabSessions.get(7).unitForms.trailers)).toEqual({
    Id_GiveOtherVehicleType_55555: 0,
  });
  expect(plain(state.unitForms.trailers)).toEqual({});
  // Each quote tab keeps its own forms when the agent switches tabs.
  const show = async (id) => {
    for (const t of chrome.tabs.values()) t.active = false;
    chrome.openTab({ id, url: GEICO_QUOTE, active: true });
    await tab.refreshTab();
  };
  put(state, {
    tab: { id: 1, url: GEICO_QUOTE, carrier: geico },
    unitForms: { vehicles: { Id_Marker_1: 0 }, drivers: {}, trailers: {} },
  });
  await show(2);
  expect([state.tab.id, plain(state.unitForms)]).toEqual([
    2,
    { vehicles: {}, drivers: {}, trailers: {} },
  ]);
  await show(1);
  expect([state.tab.id, plain(state.unitForms.vehicles)]).toEqual([1, { Id_Marker_1: 0 }]);
  // Never in the usage log: a fill's events carry no unit form.
  const events = eventsLogged(panel);
  coordinator.logFill(
    { carrier: geico, intake: state.intake, page: '/quote', view: 't1', run: 'r', settings: {} },
    [
      /** @type {never} */ (
        report({
          fields: 1,
          unitForm: { list: 'vehicles', id: 'Id_Marker_1' },
          unitHeld: { list: 'vehicles', id: 'Id_Marker_2' },
        })
      ),
    ],
    [],
    Date.now(),
  );
  expect(events.map((e) => e.type)).toContain('fill_run');
  expect(JSON.stringify(events)).not.toMatch(/Id_Marker/);
});

test("a GEICO fill notes the unit form it ended on, and files the agent's edits during it by that form", async () => {
  const panel = await openPanel();
  const {
    chrome,
    core: { state },
    coordinator,
    tab,
  } = panel;
  setIntake(panel, { vehicles: [{}, {}], drivers: [{}], trailers: [{}] });
  setTab(panel, { url: GEICO_QUOTE, carrier: geico });
  const active = { vehicles: 1, drivers: 0, trailers: 0 };
  // `scope`: what the fill began with, which GEICO's bookkeeping no longer uses.
  const fill = (frames, tabId = 7) =>
    coordinator.rememberFill(
      frames.map((f) => report(f)),
      { tabId, carrier: geico, page: '/quote', scope: '/quote|v0', active },
    );
  const shown = (maps = state) => plain(maps.unitShown);
  fill([
    {
      stepKey: 'Vehicles',
      unitForm: { list: 'vehicles', id: 'Id_V2' },
      protectedKeys: ['ref:GiveYear'],
    },
  ]);
  expect(shown()).toEqual({ step: 'Vehicles', list: 'vehicles', id: 'Id_V2', held: false });
  // The trailer form, filled after it.
  fill([
    {
      stepKey: 'Vehicles',
      unitForm: { list: 'trailers', id: 'Id_T1' },
      protectedKeys: ['ref:GiveCostExcludingPermanentlyAttachedEquipment'],
    },
  ]);
  expect(shown()).toEqual({ step: 'Vehicles', list: 'trailers', id: 'Id_T1', held: false });
  // A held form wins over a filled one: it is the one the agent looks at.
  fill([
    {
      stepKey: 'Vehicles',
      unitForm: { list: 'vehicles', id: 'Id_V2' },
      unitHeld: { list: 'vehicles', id: 'Id_V3' },
      protectedKeys: ['ref:GiveOtherVehicleType'],
    },
  ]);
  expect(shown()).toEqual({ step: 'Vehicles', list: 'vehicles', id: 'Id_V3', held: true });
  fill([
    { stepKey: 'Vehicles', unitHeld: { list: 'vehicles', id: 'Id_V3' } },
    { unitForm: { list: 'vehicles', id: 'Id_V2' } },
  ]);
  expect(shown().id, 'in any frame').toBe('Id_V3');
  // A step about no unit leaves the form as it was; a step the kit couldn't read too, and its edits
  // go to the page, left alone by every fill.
  fill([{ stepKey: 'Business & Owner Info', protectedKeys: ['ref:GiveLastName'] }]);
  fill([{ stepKey: '', protectedKeys: ['ref:GiveDescription'] }]);
  expect(shown().id).toBe('Id_V3');
  // A fill on a unit step that read nothing (the page never settled, Stop): the form may still be
  // there, and an edit on it is still its own (verifier D5).
  fill([
    {
      stepKey: 'Vehicles',
      fields: 0,
      halted: true,
      reason: 'The page is still waiting on its server. Review and retry.',
    },
  ]);
  expect(shown()).toEqual({ step: 'Vehicles', list: 'vehicles', id: 'Id_V3', held: true });
  // A unit step that shows no form, read (its form closed, the owner's own driver form): noted with
  // no form, and an edit there is the step's, never the picked driver's (verifier round 2, D3).
  fill([{ stepKey: 'Drivers & Incidents', fields: 4, protectedKeys: ['ref:GiveFirstName'] }]);
  expect(shown()).toEqual({ step: 'Drivers & Incidents', list: null, id: null, held: false });
  expect(edited(state.agentKeys)).toEqual({
    '/quote|v1': ['ref:GiveYear'],
    '/quote|tr0': ['ref:GiveCostExcludingPermanentlyAttachedEquipment'],
    '/quote|f:Id_V3': ['ref:GiveOtherVehicleType'],
    '/quote|s:Business & Owner Info': ['ref:GiveLastName'],
    '/quote': ['ref:GiveDescription'],
    '/quote|s:Drivers & Incidents': ['ref:GiveFirstName'],
  });
  // A fill finishing while another tab is in front: its own tab's form and keys.
  state.unitShown = { step: 'Vehicles', list: 'vehicles', id: 'Id_V3', held: true };
  fill(
    [
      {
        stepKey: 'Vehicles',
        unitForm: { list: 'vehicles', id: 'Id_V9' },
        protectedKeys: ['ref:GiveZip'],
      },
    ],
    8,
  );
  const other = state.tabSessions.get(8);
  expect([shown(other), edited(other.agentKeys)]).toEqual([
    { step: 'Vehicles', list: 'vehicles', id: 'Id_V9', held: false },
    { '/quote|v1': ['ref:GiveZip'] },
  ]);
  expect(shown().id, 'the tab in front keeps its own').toBe('Id_V3');
  // A new tab starts with none; the tab's own comes back with it.
  const show = async (id) => {
    for (const t of chrome.tabs.values()) t.active = false;
    chrome.openTab({ id, url: GEICO_QUOTE, active: true });
    await tab.refreshTab();
  };
  await show(9);
  expect([state.tab.id, state.unitShown]).toEqual([9, null]);
  await show(7);
  expect([state.tab.id, shown().id]).toEqual([7, 'Id_V3']);
  // Progressive: the scope the fill began with, as before, and no form noted.
  await closePanels();
  const p = await panelOf();
  setIntake(p, {});
  put(p.core.state, {
    tab: { id: 1, url: 'https://x.test/?pageName=AddVehicle', carrier: { id: 'progressive' } },
  });
  p.coordinator.rememberFill(
    [
      /** @type {never} */ (
        report({
          stepKey: 'Vehicles',
          unitForm: { list: 'vehicles', id: 'Id_V2' },
          protectedKeys: ['k'],
        })
      ),
    ],
    {
      tabId: 1,
      carrier: /** @type {never} */ ({ id: 'progressive', vehiclePages: ['AddVehicle'] }),
      page: 'AddVehicle',
      scope: 'AddVehicle|v0',
      active,
    },
  );
  expect([edited(p.core.state.agentKeys), p.core.state.unitShown]).toEqual([
    { 'AddVehicle|v0': ['k'] },
    null,
  ]);
});

test('picking a unit in the panel lets go of the forms bound to it, and only those', async () => {
  const panel = await panelOf();
  const {
    chrome,
    core: { state },
    record,
  } = panel;
  setIntake(panel, { vehicles: [{}, {}, {}, {}], drivers: [{}, {}], trailers: [{}] });
  put(state, {
    tab: { id: 7, url: GEICO_QUOTE, carrier: geico },
    tabSteps: new Map([[7, 'Vehicles']]),
    unitForms: { vehicles: { A: 0, B: 1, C: 1 }, drivers: { D: 1 }, trailers: {} },
  });
  const writes = writesOf(panel, 'unitForms:');
  const left = { vehicles: { A: 0 }, drivers: { D: 1 }, trailers: {} };
  // The picker lets go and moves before anything waits: a fill starting meanwhile finds both.
  const picked = record.pickUnit('vehicles', 1);
  expect([
    plain(state.unitForms),
    state.active.vehicles,
    state.pickers.find((x) => x.list === 'vehicles')?.active,
  ]).toEqual([left, 1, 1]);
  await picked;
  await settle();
  expect([writes.count, chrome.api.storage.local.data.get('unitForms:intake-A:7')]).toEqual([
    1,
    left,
  ]);
  expect(chrome.api.storage.session.data.get('active'), 'the pick saved').toMatchObject({
    vehicles: 1,
  });
  await record.pickUnit('vehicles', 3);
  await record.pickUnit('trailers', 0);
  await settle();
  expect(writes.count, 'nothing let go: nothing written').toBe(1);
  state.unitForms = undefined;
  await record.pickUnit('vehicles', 0);
  await settle();
  expect(writes.count, 'a tab with no unit forms').toBe(1);
  // The form on the page is no exception: picking the next vehicle before saving this one's form
  // must not let the next fill type the next vehicle into it (review 2026-10-20).
  put(state, {
    unitForms: { vehicles: { A: 0, B: 1 }, drivers: {}, trailers: {} },
    unitShown: { step: 'Vehicles', list: 'vehicles', id: 'A', held: false },
  });
  await record.pickUnit('vehicles', 1);
  expect(plain(state.unitForms.vehicles)).toEqual({ A: 0 });
  // Which form the page shows changes nothing: one bound to the vehicle picked is let go there too.
  await record.pickUnit('vehicles', 0);
  expect(plain(state.unitForms.vehicles)).toEqual({});
});

test('unit forms are kept like helper records: across a panel reload, per intake and tab, gone with Clear or a new browser session', async () => {
  const opened = async (chrome, intakeId) => {
    const panel = await panelOf({ chrome });
    panel.usageLog.restoreSession({ id: 's', intakeId });
    put(panel.core.state, { tab: { id: 7, url: GEICO_QUOTE } });
    return panel.core;
  };
  const chrome = makeChrome();
  const local = chrome.api.storage.local.data;
  const first = await opened(chrome, 'A');
  first.state.unitForms = {
    vehicles: { Id_Marker_101: 0 },
    drivers: { Id_Driver_202: 1 },
    trailers: {},
  };
  await first.persistUnitForms();
  expect(local.get('unitForms:A:7')).toEqual({
    vehicles: { Id_Marker_101: 0 },
    drivers: { Id_Driver_202: 1 },
    trailers: {},
  });
  // The reloaded panel bound a form since it opened: its own binding stays.
  const reload = await opened(chrome, 'A');
  reload.state.unitForms = {
    vehicles: { Id_Marker_303: 1 },
    drivers: { Id_Driver_202: 0 },
    trailers: {},
  };
  await reload.restoreDoneActions(7);
  expect(plain(reload.state.unitForms)).toEqual({
    vehicles: { Id_Marker_303: 1, Id_Marker_101: 0 },
    drivers: { Id_Driver_202: 0 },
    trailers: {},
  });
  // Nothing bound: no record. Clear: gone with the intake's other records.
  reload.state.unitForms = { vehicles: {}, drivers: {}, trailers: {} };
  await reload.persistUnitForms();
  expect(local.has('unitForms:A:7')).toBe(false);
  reload.state.unitForms = { vehicles: { Id_Marker_404: 0 }, drivers: {}, trailers: {} };
  await reload.persistUnitForms();
  expect(local.has('unitForms:A:7')).toBe(true);
  await reload.clearAgentKeys('A');
  expect(local.has('unitForms:A:7')).toBe(false);
  // Another intake's tab record is its own; a fresh browser session expires every one (tab ids
  // are reused across restarts).
  const b = await opened(chrome, 'B');
  b.state.unitForms = { vehicles: { Id_Marker_404: 0 }, drivers: {}, trailers: {} };
  await b.persistUnitForms();
  expect(local.get('unitForms:B:7')).toBeTruthy();
  const restartedChrome = makeChrome();
  for (const [key, value] of local) restartedChrome.api.storage.local.data.set(key, value);
  const restarted = await opened(restartedChrome, 'B');
  await restarted.restoreDoneActions(7);
  expect(plain(restarted.state.unitForms)).toEqual({ vehicles: {}, drivers: {}, trailers: {} });
  expect(
    [...restartedChrome.api.storage.local.data.keys()].some((k) => k.startsWith('unitForms:')),
  ).toBe(false);
  // A damaged record restores only what it can.
  local.set('unitForms:A:7', { vehicles: { Y: 'one', Z: -1, W: 2 }, drivers: 'x' });
  const odd = await opened(chrome, 'A');
  await odd.restoreDoneActions(7);
  expect(plain(odd.state.unitForms)).toEqual({ vehicles: { W: 2 }, drivers: {}, trailers: {} });
});

test("an automatic fill that holds a form as maybe another unit's shows its report", async () => {
  for (const unitHeld of [null, { list: 'vehicles', id: 'Id_Marker_37768' }]) {
    const panel = await openPanel();
    const { state } = panel.core;
    setIntake(panel, { vehicles: [{}] });
    put(state, { tabSteps: new Map([[7, 'Vehicles']]) });
    setTab(panel, { url: GEICO_QUOTE, carrier: geico });
    const before = filledBefore(panel);
    const { fills } = fillsOn(panel.chrome, {
      answer: () => report({ fields: 1, stepKey: 'Vehicles', unitHeld }),
    });
    await fillBy(panel, 'autoFill');
    expect(fills.length).toBe(1);
    expect(
      state.reports.get(before.key) !== before,
      "the hold's item is in the report, not behind the last form's",
    ).toBe(!!unitHeld);
    if (unitHeld) expect(state.reportFor.key).toBe(before.key);
    await closePanels();
  }
});

// GEICO's progress bar and title can disagree while a step is drawn: the kit halts and reads nothing
// there (pagekit), and a fill on Vehicles once offered the pay plan and coverage lists to Luna.
test("an automatic GEICO fill that halted on a step it couldn't read doesn't ask Luna; other halts as before", async () => {
  for (const [carrier, url, stepKey, asked] of /** @type {const} */ ([
    [geico, GEICO_QUOTE, '', false],
    [geico, GEICO_QUOTE, 'Not a step', false],
    [geico, GEICO_QUOTE, 'Vehicles', true],
    [AMWINS, QUOTE_A, '', true],
    [AMWINS, QUOTE_A, 'Vehicles / A value', true],
  ])) {
    const panel = await openPanel({ ai: true });
    setIntake(panel, { vehicles: [{}] });
    setTab(panel, { url, carrier });
    filledBefore(panel);
    // Luna is asked about the page as it stands: its questions are read first (decisionSnapshot).
    let snapshots = 0;
    const { fills } = fillsOn(panel.chrome, {
      answer: () =>
        report({
          fields: 1,
          stepKey,
          halted: true,
          reason: UNREAD,
          noData: [
            {
              key: 'k1',
              label: 'Hauls hazardous materials',
              controlKind: 'radio',
              options: ['Yes', 'No'],
            },
          ],
        }),
      kit: {
        decisionSnapshot: () => {
          snapshots++;
          return JSON.stringify(['', []]);
        },
      },
    });
    await fillBy(panel, 'autoFill');
    expect(fills.length).toBe(1);
    expect(snapshots > 0, `${carrier.id} on "${stepKey}"`).toBe(asked);
    await closePanels();
  }
});

/** One question the agent changed on the page, as the recorder says it. */
const agentChange = (key) => ({
  key,
  q: null,
  label: key,
  kind: 'select',
  combo: null,
  before: '',
  after: 'x',
  agent: true,
});

test('an agent edit on GEICO is protected per vehicle or driver by the step it came with', async () => {
  const panel = await openPanel();
  const { state } = panel.core;
  setIntake(panel, { vehicles: [{}, {}], drivers: [{}], trailers: [{}] });
  put(state, {
    active: { vehicles: 1, drivers: 0, trailers: 0 },
    tabSteps: new Map([[1, 'Business & Owner Info']]),
  });
  setTab(panel, { id: 1, url: GEICO_QUOTE, carrier: geico });
  const logged = eventsLogged(panel);
  const change = (step, key) =>
    recorderSays(panel, {
      event: 'field_changes',
      page: '/quote',
      step,
      changes: [agentChange(key)],
    });
  const scopes = () => [...state.agentKeys].map(([scope, keys]) => [scope, [...keys]]);
  // The tab still says Business & Owner Info: the change's own step decides.
  change('Vehicles', 'ref:GiveZip');
  // The panel hears the step before the same message is scoped: the change is logged as vehicle 2's.
  expect(
    logged.filter((e) => e.type === 'field_change').map((e) => [e.key, e.view, e.step]),
  ).toEqual([['ref:GiveZip', 't1:v1', 'Vehicles']]);
  change('Business & Owner Info', 'ref:GiveBusinessName');
  change('Drivers & Incidents', 'ref:GiveFirstName');
  expect(scopes()).toEqual([
    ['/quote|v1', ['ref:GiveZip']],
    ['/quote|s:Business & Owner Info', ['ref:GiveBusinessName']],
    ['/quote|d0', ['ref:GiveFirstName']],
  ]);
  // On the trailer form the latest fill ended on: the trailer's. On a form held as maybe another
  // unit's: that form's. A step the recorder couldn't name: the tab's.
  state.agentKeys.clear();
  state.unitShown = {
    step: 'Vehicles',
    list: 'trailers',
    id: 'Id_GiveOtherVehicleType_55555',
    held: false,
  };
  change('Vehicles', 'ref:GiveYear');
  state.unitShown = {
    step: 'Vehicles',
    list: 'vehicles',
    id: 'Id_YesNoPreQuoteHaveFullVinActivity_37768',
    held: true,
  };
  change('Vehicles', 'ref:GiveOtherVehicleType');
  state.tabSteps.set(1, 'Business & Owner Info');
  change('Somewhere else', 'ref:GiveDescription');
  expect(scopes()).toEqual([
    ['/quote|tr0', ['ref:GiveYear']],
    ['/quote|f:Id_YesNoPreQuoteHaveFullVinActivity_37768', ['ref:GiveOtherVehicleType']],
    ['/quote|s:Business & Owner Info', ['ref:GiveDescription']],
  ]);
});

// Verifier, round 2 (D1, D3, D4): an edit on a unit form no fill had read yet was filed under the
// picker's vehicle, then typed over by the next fill. The recorder now says which unit forms are on
// screen (pagekit unitFormsNow).
test('a GEICO edit on a unit step is filed by the unit forms on screen with it; other carriers as before', async () => {
  const {
    core: { state },
    scope: { changeScopes },
  } = await panelOf();
  put(state, {
    tab: { id: 1, carrier: geico },
    active: { vehicles: 1, drivers: 2, trailers: 0 },
    tabSteps: new Map([[1, 'Vehicles']]),
    unitShown: { step: 'Vehicles', list: 'vehicles', id: 'Id_V1', held: false },
    unitForms: { vehicles: { Id_V1: 1 }, drivers: {}, trailers: {} },
  });
  const scopes = (step, forms, carrier = geico, page = '/quote') =>
    changeScopes(page, carrier, step, forms);
  // A step about no unit: the step's, whatever is on screen. No step known: the page's; none given: the tab's.
  expect(scopes('Business & Owner Info', [{ list: 'vehicles', id: 'Id_V1' }])).toEqual([
    '/quote|s:Business & Owner Info',
  ]);
  expect(scopes('Quote & Coverages', null)).toEqual(['/quote|s:Quote & Coverages']);
  expect(scopes(null, [])).toEqual(['/quote']);
  expect(scopes(undefined, [])).toEqual(['/quote|s:Vehicles']);
  // A unit step with no unit form on screen (the owner check, a list): the step's.
  expect(scopes('Vehicles', [])).toEqual(['/quote|s:Vehicles']);
  expect(scopes('Drivers & Incidents', [])).toEqual(['/quote|s:Drivers & Incidents']);
  // The trailer form just opened, while the tab's latest fill ended on the vehicle's: the trailer's.
  expect(scopes('Vehicles', [{ list: 'trailers', id: 'Id_T1' }])).toEqual([
    '/quote|f:Id_T1',
    '/quote|tr0',
  ]);
  // The active vehicle's form: its own and the vehicle's.
  expect(scopes('Vehicles', [{ list: 'vehicles', id: 'Id_V1' }])).toEqual([
    '/quote|f:Id_V1',
    '/quote|v1',
  ]);
  // A form the kit holds (new while the active vehicle was filled on another, or filled for
  // another vehicle): its own only, before any fill has held it.
  expect(scopes('Vehicles', [{ list: 'vehicles', id: 'Id_V2' }])).toEqual(['/quote|f:Id_V2']);
  state.unitForms.vehicles = { Id_V0: 0 };
  expect(scopes('Vehicles', [{ list: 'vehicles', id: 'Id_V0' }])).toEqual(['/quote|f:Id_V0']);
  // No form filled for the active vehicle yet: a new one is its.
  expect(scopes('Vehicles', [{ list: 'vehicles', id: 'Id_V2' }])).toEqual([
    '/quote|f:Id_V2',
    '/quote|v1',
  ]);
  // Two forms on screen; a driver's form; odd entries skipped.
  expect(
    scopes('Vehicles', [
      { list: 'vehicles', id: 'Id_V2' },
      { list: 'trailers', id: 'Id_T1' },
      { list: 'vehicles', id: 'Id_V2' },
    ]),
  ).toEqual(['/quote|f:Id_V2', '/quote|v1', '/quote|f:Id_T1', '/quote|tr0']);
  expect(scopes('Drivers & Incidents', [{ list: 'drivers', id: 'Id_D1' }])).toEqual([
    '/quote|f:Id_D1',
    '/quote|d2',
  ]);
  expect(
    scopes('Vehicles', [{ list: 'pets', id: 'x' }, { list: 'vehicles', id: '' }, null]),
  ).toEqual(['/quote|s:Vehicles']);
  // No forms known (no fill in that document named its markers): the tab's latest form, as before.
  expect(scopes('Vehicles', null)).toEqual(['/quote|v1']);
  expect(scopes('Vehicles', undefined)).toEqual(['/quote|v1']);
  state.unitShown = { step: 'Vehicles', list: 'vehicles', id: 'Id_H', held: true };
  expect(scopes('Vehicles', null)).toEqual(['/quote|f:Id_H']);
  // The units and forms given, not the panel's.
  expect(
    changeScopes('/quote', geico, 'Vehicles', [{ list: 'vehicles', id: 'Id_V0' }], {
      active: { vehicles: 0 },
      bound: { vehicles: { Id_V0: 0 }, drivers: {}, trailers: {} },
    }),
  ).toEqual(['/quote|f:Id_V0', '/quote|v0']);
  // Progressive and AmWINS: editScope's one scope, whatever the recorder says is on screen.
  for (const f of [[{ list: 'vehicles', id: 'Id_V1' }], [], null]) {
    expect(
      ['AddVehicle', 'AddTrailer', 'AddDriver', 'Rates'].map((p) =>
        scopes(undefined, f, /** @type {never} */ (PROGRESSIVE_PAGES), p),
      ),
    ).toEqual([['AddVehicle|v1'], ['AddTrailer|tr0'], ['AddDriver|d2'], ['Rates']]);
    expect(
      ['Vehicles', 'Drivers', null, undefined].map((s) =>
        scopes(s, f, amwins, '/application/businessauto'),
      ),
    ).toEqual(Array(4).fill(['/application/businessauto']));
  }
});

test('editScope and changeScopes use the active units passed in on per-unit pages, not state.active', async () => {
  const {
    core: { state },
    scope: { changeScopes, editScope },
  } = await panelOf();
  put(state, {
    tab: { id: 1, carrier: null },
    active: { vehicles: 1, drivers: 2, trailers: 1 },
    unitForms: {},
  });
  const active = { vehicles: 0, drivers: 0, trailers: 0 };
  const pages = ['AddVehicle', 'AddTrailer', 'AddDriver'];
  expect(pages.map((p) => editScope(p, PROGRESSIVE_PAGES, undefined, { active }))).toEqual([
    'AddVehicle|v0',
    'AddTrailer|tr0',
    'AddDriver|d0',
  ]);
  expect(pages.map((p) => changeScopes(p, PROGRESSIVE_PAGES, undefined, null, { active }))).toEqual(
    [['AddVehicle|v0'], ['AddTrailer|tr0'], ['AddDriver|d0']],
  );
});

test("the recorder's field_changes file a GEICO edit under each scope its forms give, the tab's latest form when it names none", async () => {
  const panel = await openPanel();
  const { state } = panel.core;
  setIntake(panel, { vehicles: [{}, {}], trailers: [{}] });
  put(state, {
    active: { vehicles: 1, drivers: 0, trailers: 0 },
    tabSteps: new Map([[1, 'Vehicles']]),
    unitShown: { step: 'Vehicles', list: 'vehicles', id: 'Id_V1', held: false },
    unitForms: { vehicles: { Id_V1: 1 }, drivers: {}, trailers: {} },
  });
  setTab(panel, { id: 1, url: GEICO_QUOTE, carrier: geico });
  await panel.core.persistAgentKeys(); // the browser session's first write clears what an earlier one left
  const writes = writesOf(panel, 'agentEditedKeys');
  const change = (
    key,
    forms,
    page = '/quote',
    step = /** @type {string | undefined} */ ('Vehicles'),
  ) =>
    recorderSays(panel, {
      event: 'field_changes',
      page,
      step,
      ...(forms === undefined ? {} : { forms }),
      changes: [agentChange(key)],
    });
  const filed = () => [...state.agentKeys].map(([scope, keys]) => [scope, [...keys]]);
  change('ref:GiveYear', [{ list: 'trailers', id: 'Id_T1' }]);
  change('ref:GiveLastName', []);
  change('ref:GiveOtherVehicleType', [{ list: 'vehicles', id: 'Id_V2' }]);
  change('ref:GiveVin', undefined);
  expect(filed()).toEqual([
    ['/quote|f:Id_T1', ['ref:GiveYear']],
    ['/quote|tr0', ['ref:GiveYear']],
    ['/quote|s:Vehicles', ['ref:GiveLastName']],
    ['/quote|f:Id_V2', ['ref:GiveOtherVehicleType']],
    ['/quote|v1', ['ref:GiveVin']],
  ]);
  await settle();
  expect(writes.count, 'kept once per batch').toBe(4);
  // Progressive: its page's scope as before, whatever the message carries.
  state.agentKeys.clear();
  setTab(panel, {
    id: 1,
    url: 'https://x.test/?pageName=AddVehicle',
    carrier: { id: 'progressive', vehiclePages: ['AddVehicle'] },
  });
  change('k', [{ list: 'trailers', id: 'Id_T1' }], 'AddVehicle', undefined);
  change('r', [], 'Rates', undefined);
  expect(filed()).toEqual([
    ['AddVehicle|v1', ['k']],
    ['Rates', ['r']],
  ]);
});

test("a GEICO form bound to its unit takes the edits filed under it to that unit, for the unit's next form", async () => {
  const panel = await panelOf();
  const {
    core: { state },
    coordinator,
  } = panel;
  setIntake(panel, { vehicles: [{}, {}], trailers: [{}] });
  put(state, {
    tab: { id: 7, url: GEICO_QUOTE, carrier: geico },
    unitForms: { vehicles: { Id_V1: 0 }, drivers: {}, trailers: {} },
    unitShown: { step: 'Vehicles', list: 'vehicles', id: 'Id_V2', held: true },
    agentKeys: new Map([
      ['/quote|f:Id_V2', new Set(['ref:GiveOtherVehicleType'])],
      ['/quote|v1', new Set(['ref:GiveVin'])],
      ['/quote|f:Id_X', new Set(['ref:GiveYear'])],
    ]),
  });
  await panel.core.persistAgentKeys(); // the browser session's first write clears what an earlier one left
  const writes = writesOf(panel, 'agentEditedKeys');
  const fill = async (unitForm, active, tabId = 7) => {
    coordinator.rememberFill(
      [/** @type {never} */ (report({ fields: 9, stepKey: 'Vehicles', unitForm }))],
      { tabId, carrier: geico, page: '/quote', scope: '/quote', active },
    );
    await settle();
  };
  const kept = (tabId) =>
    Object.fromEntries(
      /** @type {{ tabId: number, page: string, keys: string[] }[]} */ (
        panel.chrome.api.storage.local.data.get('agentEditedKeys')
      )
        .filter((x) => x.tabId === tabId)
        .map((x) => [x.page, x.keys]),
    );
  // The agent edited the held form, picked vehicle 2, and the next fill answered the form for it.
  await fill({ list: 'vehicles', id: 'Id_V2' }, { vehicles: 1, drivers: 0, trailers: 0 });
  const after = {
    '/quote|f:Id_V2': ['ref:GiveOtherVehicleType'],
    '/quote|v1': ['ref:GiveVin', 'ref:GiveOtherVehicleType'],
    '/quote|f:Id_X': ['ref:GiveYear'],
  };
  expect(edited(state.agentKeys)).toEqual(after);
  expect([writes.count, kept(7)], "the fill's edits, then the copy").toEqual([2, after]);
  // A form with nothing filed under it: nothing copied.
  await fill({ list: 'trailers', id: 'Id_T1' }, { vehicles: 1, drivers: 0, trailers: 0 });
  expect(writes.count).toBe(3);
  expect(edited(state.agentKeys)['/quote|tr0']).toBe(undefined);
  // A fill finishing while another tab is in front: that tab's keys.
  coordinator.tabMaps(8).agentKeys.set('/quote|f:Id_V5', new Set(['ref:GiveYear']));
  await fill({ list: 'vehicles', id: 'Id_V5' }, { vehicles: 0, drivers: 0, trailers: 0 }, 8);
  const theirs = { '/quote|f:Id_V5': ['ref:GiveYear'], '/quote|v0': ['ref:GiveYear'] };
  expect([edited(state.tabSessions.get(8).agentKeys), kept(8)]).toEqual([theirs, theirs]);
  expect(edited(state.agentKeys)['/quote|v0']).toBe(undefined);
  // Progressive: nothing of the kind.
  put(state, {
    tab: { id: 1, url: 'https://x.test/?pageName=AddVehicle', carrier: { id: 'progressive' } },
    agentKeys: new Map([['AddVehicle|f:Id_V2', new Set(['k'])]]),
  });
  coordinator.rememberFill(
    [/** @type {never} */ (report({ fields: 3, unitForm: { list: 'vehicles', id: 'Id_V2' } }))],
    {
      tabId: 1,
      carrier: /** @type {never} */ ({ id: 'progressive', vehiclePages: ['AddVehicle'] }),
      page: 'AddVehicle',
      scope: 'AddVehicle|v0',
      active: { vehicles: 0 },
    },
  );
  expect(edited(state.agentKeys)).toEqual({ 'AddVehicle|f:Id_V2': ['k'] });
});

/** A question left for the agent, as a fill reports it. */
const hazmat = {
  key: 'k1',
  q: 'q-hazmat',
  label: 'Hauls hazardous materials',
  controlKind: 'radio',
  options: ['Yes', 'No'],
  order: 0,
};

// Verifier, round 2 (L1): the undo recomputed the scope, and after Next or a pick took the field
// back from another step's or unit's edits.
test('undoing Mark done takes the field back from where it was marked, though the step or form moved on', async () => {
  const panel = await openPanel();
  const {
    core: { state },
    fill,
  } = panel;
  setIntake(panel, { vehicles: [{}, {}], drivers: [{}] });
  put(state, {
    active: { vehicles: 1, drivers: 0, trailers: 0 },
    agentKeys: new Map([['/quote|v1', new Set(['ref:GiveYear'])]]),
  });
  setTab(panel, { id: 1, url: GEICO_QUOTE, carrier: geico });
  const keys = (scope) => [...(state.agentKeys.get(scope) ?? [])];
  /** The row of a question the page's report leaves for the agent, marked done. */
  const marked = async (key, stepKey) => {
    fill.renderReport([
      /** @type {never} */ (report({ fields: 2, stepKey, noData: [{ ...hazmat, key }] })),
    ]);
    const rec = state.reportFor.list.find((r) => r.key === key);
    await fill.rowActs.markRow(rec, { tabId: 1, page: '/quote' });
    expect([rec.settled, typeof rec.note?.undo]).toEqual(['marked', 'function']);
    return rec;
  };
  // Marked on a held form; the agent then picks its vehicle and a fill binds it.
  state.unitShown = { step: 'Vehicles', list: 'vehicles', id: 'Id_H', held: true };
  const first = await marked('ref:GiveYear', 'Vehicles');
  expect(keys('/quote|f:Id_H')).toEqual(['ref:GiveYear']);
  state.unitShown = { step: 'Vehicles', list: 'vehicles', id: 'Id_H', held: false };
  await first.note.undo();
  expect([keys('/quote|f:Id_H'), keys('/quote|v1')], "the vehicle's own edit stays").toEqual([
    [],
    ['ref:GiveYear'],
  ]);
  expect(first.settled, 'the row is open again').toBe(null);
  // Marked on Business & Owner Info; the agent then clicks Next.
  const second = await marked('ref:GiveLastName', 'Business & Owner Info');
  expect(keys('/quote|s:Business & Owner Info')).toEqual(['ref:GiveLastName']);
  state.tabSteps.set(1, 'Drivers & Incidents');
  state.agentKeys.set('/quote|d0', new Set(['ref:GiveLastName']));
  await second.note.undo();
  expect([keys('/quote|s:Business & Owner Info'), keys('/quote|d0')]).toEqual([
    [],
    ['ref:GiveLastName'],
  ]);
});

const unread = report({ halted: true, reason: UNREAD, stepUnread: true });

// Verifier, round 2 (L3): GEICO's progress bar and title disagree for a moment right after Next; the
// kit halts there reading nothing (pagekit stepUnread), and that paused every automatic fill on the
// quote until the agent clicked Fill.
test("a step the kit couldn't read pauses nothing, and an automatic fill there is tried once more until a fill reads a step", async () => {
  const panel = await openPanel();
  const {
    chrome,
    core: { state },
    coordinator,
    intake,
    tab,
  } = panel;
  setIntake(panel, { vehicles: [{}] });
  setTab(panel, { url: GEICO_QUOTE, carrier: geico });
  const front = state.tab;
  filledBefore(panel);
  // The page of the retry reads no better.
  const { fills } = fillsOn(chrome, { answer: () => unread });
  const read = report({ fields: 6, stepKey: 'Vehicles' });
  const fill = (frames, auto = /** @type {boolean | string} */ (false)) =>
    coordinator.rememberFill(/** @type {never[]} */ (frames), {
      tabId: 7,
      carrier: geico,
      page: '/quote',
      active: { vehicles: 0, drivers: 0, trailers: 0 },
      auto,
    });
  let waited = 0;
  state.autoTimer = setTimeout(() => {
    waited++;
  }, 100);
  state.autoPending = true;
  fill([unread], true);
  expect([state.autoPaused, state.autoPending, state.unreadRetried]).toEqual([false, true, true]);
  state.autoPending = false;
  await tick(1400);
  expect([waited, fills.length], 'no pause, pending work kept').toEqual([1, 0]);
  // The retry, 1.5 s later (a follow-up fill, after its own wait). Unread again: no second one.
  await tick(800);
  expect(fills.length).toBe(1);
  expect([state.autoPaused, state.unreadRetried]).toEqual([false, true]);
  fill([unread], 'page');
  await tick(10_000);
  expect([fills.length, state.autoPaused], 'one retry').toEqual([1, false]);
  // A fill that reads a step: the next unread step gets its retry.
  fill([read], true);
  expect(state.unreadRetried).toBe(false);
  fill([unread], 'page');
  await tick(2500);
  expect(fills.length).toBe(2);
  // Read since the retry was set, or the tab is on another page: no retry.
  fill([read]);
  fill([unread], true);
  fill([read]);
  await tick(10_000);
  fill([unread], true);
  state.tab = { ...front, url: 'https://sales.geico.com/dashboard' };
  await tick(10_000);
  state.tab = front;
  expect(fills.length).toBe(2);
  // A fill the agent asked for is not retried, nor paused.
  fill([read]);
  fill([unread]);
  await tick(10_000);
  expect([fills.length, state.autoPaused, state.unreadRetried]).toEqual([2, false, false]);
  // Any other halt pauses as before, an unread frame beside it or not, and drops what was waiting.
  state.autoTimer = setTimeout(() => {
    waited++;
  }, 100);
  state.autoPending = true;
  fill(
    [unread, report({ fields: 2, halted: true, reason: 'You changed a field during the fill.' })],
    true,
  );
  expect([state.autoPaused, state.autoPending]).toEqual([true, false]);
  await tick(200);
  expect(waited).toBe(1);
  // Kept per tab, and reset with a new intake.
  const show = async (id) => {
    for (const t of chrome.tabs.values()) t.active = false;
    chrome.openTab({ id, url: GEICO_QUOTE, active: true });
    await tab.refreshTab();
    return [state.tab.id, state.autoPaused, state.unreadRetried];
  };
  state.autoPages.clear();
  state.unreadRetried = true;
  expect(await show(9)).toEqual([9, false, false]);
  expect(await show(7)).toEqual([7, true, true]);
  state.unitShown = { step: 'Vehicles', list: 'vehicles', id: 'Id_V', held: true };
  await intake.loadFile(await pdfFile());
  expect([
    state.intake.intakeId !== 'intake-A',
    state.autoPaused,
    state.unreadRetried,
    state.unitShown,
  ]).toEqual([true, false, false, null]);
});

test("both fills tell their bookkeeping whether they were automatic: only an automatic one is retried on a step the kit couldn't read", async () => {
  for (const [which, options, retried] of /** @type {const} */ ([
    ['autoFill', {}, true],
    ['fillPage', {}, false],
    ['fillPage', { auto: 'page' }, true],
  ])) {
    const panel = await openPanel();
    const { state } = panel.core;
    setIntake(panel, { vehicles: [{}] });
    setTab(panel, { url: GEICO_QUOTE, carrier: geico });
    const { fills } = fillsOn(panel.chrome, { answer: () => unread });
    await fillBy(panel, which, options);
    expect(fills.length).toBe(1);
    await tick(10_000);
    expect([state.autoPaused, fills.length], `${which} ${JSON.stringify(options)}`).toEqual([
      false,
      retried ? 2 : 1,
    ]);
    await closePanels();
  }
});

test("the report of a step the kit couldn't read doesn't say automatic filling paused; another halt's still does", async () => {
  const panel = await openPanel();
  const {
    core: { state },
    fill,
  } = panel;
  setIntake(panel, {});
  setTab(panel, { url: GEICO_QUOTE, carrier: geico });
  const said = (...frames) => {
    fill.renderReport(/** @type {never[]} */ (frames));
    return state.reportFor.error;
  };
  expect(said(unread)).toBe(UNREAD);
  expect(
    said(
      report({
        halted: true,
        reason: 'The page is still waiting on its server. Review and retry.',
      }),
    ),
  ).toBe(
    'Automatic filling and helpers paused. The page is still waiting on its server. Review and retry.',
  );
  expect(
    said(unread, report({ halted: true, reason: 'You stopped the fill.' })),
    'the frame that paused is the one said',
  ).toBe('Automatic filling and helpers paused. You stopped the fill.');
});

// FL live run, 2026-10-21: each follow-up fill on Quote & Coverages set a coverage again, GEICO
// requoted and the agent's choices went. The step is filled when it opens and on Fill this page only.
test('GEICO Quote & Coverages: once filled, an automatic fill runs there only for questions it draws', async () => {
  const opened = async (step) => {
    const panel = await openPanel();
    setIntake(panel, { vehicles: [{}] });
    put(panel.core.state, { tabSteps: new Map([[7, step]]) });
    setTab(panel, { url: GEICO_QUOTE, carrier: geico });
    filledBefore(panel, { fields: 24, filled: 0 });
    const { fills } = fillsOn(panel.chrome, {
      answer: () => report({ fields: 24, stepKey: step }),
    });
    const followUp = async (drawn = false) => {
      panel.coordinator.scheduleAutoFill('/quote', undefined, drawn);
      const waits = panel.core.state.autoDrawn;
      await tick(700);
      await settle(30);
      return [fills.length, waits];
    };
    return {
      state: panel.core.state,
      fill: panel.fill,
      coordinator: panel.coordinator,
      fills,
      followUp,
    };
  };
  const t = await opened('Quote & Coverages');
  // After an answer or a redraw (no new question): nothing.
  expect(await t.followUp()).toEqual([0, null]);
  await t.fill.fillPage({ auto: 'page' });
  await t.fill.fillPage({ auto: true });
  expect([t.fills.length, t.state.filling]).toEqual([0, false]);
  // New questions drawn there (FL live run 2: the cargo section's): followed up, once.
  expect(await t.followUp(true)).toEqual([1, '/quote']);
  expect(t.state.autoDrawn, 'the new questions used by that fill').toBe(null);
  expect(await t.followUp(), 'the next follow-up without new questions: nothing').toEqual([
    1,
    null,
  ]);
  // New questions whose follow-up never ran (the agent's Fill this page cancelled it): a later
  // follow-up, after an answer, isn't one for them.
  t.coordinator.scheduleAutoFill('/quote', undefined, true);
  await t.fill.fillPage();
  expect([t.fills.length, t.state.autoDrawn], 'Fill this page used the drawn questions').toEqual([
    2,
    null,
  ]);
  expect(await t.followUp(), 'a follow-up after an answer there: nothing').toEqual([2, null]);
  // Another step is followed up as before (the kit runs).
  await closePanels();
  const v = await opened('Vehicles');
  expect(await v.followUp()).toEqual([1, null]);
});

/** One of a panel's records as it stands when the kit is asked to fill, before the fill's own bookkeeping. */
function beforeFill(panel, read, kit, answer = () => report({ fields: 1 })) {
  const seen = { at: /** @type {unknown} */ (null) };
  const page = fillsOn(panel.chrome, {
    answer: () => {
      seen.at = read();
      return answer();
    },
    kit,
  });
  return { page, seen };
}

// FL live run, 2026-10-21: the second vehicle's and second driver's Add forms waited for a pick, and
// the panel's driver was the owner GEICO already lists.
const fillUnitForm = async ({
  forms,
  active = {},
  unitForms = {},
  record,
  listedDriver = () => -1,
  omittedDriver = () => -1,
}) => {
  const panel = await openPanel();
  const { state } = panel.core;
  setIntake(panel, record);
  put(state, {
    active: { vehicles: 0, drivers: 0, trailers: 0, ...active },
    unitForms: { vehicles: {}, drivers: {}, trailers: {}, ...unitForms },
    tabSteps: new Map([[7, forms[0].list === 'drivers' ? 'Drivers & Incidents' : 'Vehicles']]),
  });
  setTab(panel, { url: GEICO_QUOTE, carrier: { ...geico, listedDriver, omittedDriver } });
  panel.record.renderPickers();
  const saved = writesOf(panel, 'active');
  const { page, seen } = beforeFill(
    panel,
    () => ({
      active: { ...state.active },
      saved: saved.count,
      picker: state.pickers.find((p) => p.list === forms[0].list)?.active,
    }),
    { unitFormsNow: () => forms },
  );
  await fillBy(panel, 'fillPage');
  expect(page.fills.length).toBe(1);
  expect(page.fills[0].options.units, 'the fill is for the unit picked').toMatchObject({
    active: state.active,
  });
  await closePanels();
  return /** @type {{ active: Record<string, number>, saved: number, picker: number }} */ (seen.at);
};

test('a new, blank GEICO unit form is the next intake unit no form was filled for; never the owner GEICO lists', async () => {
  const record = { vehicles: [{}, {}, {}], drivers: [{}, {}, {}], trailers: [] };
  // The second vehicle's form opens while vehicle 1 is bound to the first form.
  let out = await fillUnitForm({
    forms: [{ list: 'vehicles', id: 'B', blank: true }],
    unitForms: { vehicles: { A: 0 } },
    record,
  });
  expect([out.active.vehicles, out.saved, out.picker], 'picked, saved, and shown').toEqual([
    1, 1, 1,
  ]);
  // GEICO lists the owner (driver 1) itself: the first Add Driver form is driver 2.
  out = await fillUnitForm({
    forms: [{ list: 'drivers', id: 'D', blank: true }],
    record,
    listedDriver: () => 0,
  });
  expect(out.active.drivers).toBe(1);
  // Owner listed and driver 2 bound: the next form is driver 3.
  out = await fillUnitForm({
    forms: [{ list: 'drivers', id: 'E', blank: true }],
    unitForms: { drivers: { D: 1 } },
    active: { drivers: 1 },
    record,
    listedDriver: () => 0,
  });
  expect(out.active.drivers).toBe(2);
});

test('a new, blank GEICO unit form is the next intake unit no form was filled for; never the owner GEICO lists (part 2)', async () => {
  const record = { vehicles: [{}, {}, {}], drivers: [{}, {}, {}], trailers: [] };
  // The owner who doesn't drive, whose row GEICO's quote leaves out (TNI, 2026-10-26: answer to PR
  // question, T1): an Add Driver form is never theirs either.
  let out = await fillUnitForm({
    forms: [{ list: 'drivers', id: 'D', blank: true }],
    record,
    omittedDriver: () => 0,
  });
  expect(out.active.drivers).toBe(1);
  out = await fillUnitForm({
    forms: [{ list: 'drivers', id: 'E', blank: true }],
    unitForms: { drivers: { D: 0 } },
    record,
    omittedDriver: () => 1,
  });
  expect(out.active.drivers).toBe(2);
});

test('a new, blank GEICO unit form is the next intake unit no form was filled for; never the owner GEICO lists (part 3)', async () => {
  const record = { vehicles: [{}, {}, {}], drivers: [{}, {}, {}], trailers: [] };
  // An answered form (a saved unit opened again), a form already bound, a free active unit, or no unit
  // left: no change.
  for (const args of [
    {
      forms: [{ list: 'vehicles', id: 'B', blank: false }],
      unitForms: { vehicles: { A: 0 } },
      record,
    },
    {
      forms: [{ list: 'vehicles', id: 'A', blank: true }],
      unitForms: { vehicles: { A: 0 } },
      record,
    },
    {
      forms: [{ list: 'vehicles', id: 'B', blank: true }],
      unitForms: { vehicles: { A: 0 } },
      active: { vehicles: 2 },
      record,
    },
    {
      forms: [{ list: 'vehicles', id: 'C', blank: true }],
      unitForms: { vehicles: { A: 0, B: 1, X: 2 } },
      record,
    },
  ]) {
    const out = await fillUnitForm(args);
    const active = args.active?.vehicles ?? 0;
    expect([out.active.vehicles, out.saved, out.picker], JSON.stringify(args)).toEqual([
      active,
      0,
      active,
    ]);
  }
});

// FL live run 2, 2026-10-21: GEICO's Start New Quote window opened over Recent Policies and Quotes, a
// page already drawn (no fields on arrival), and its ZIP was never filled.
test('GEICO: questions drawn over a gateway page no fill answered anything on get its first fill; a page filled before, a follow-up', async () => {
  const GATEWAY = '/recent-policy-and-quotes';
  const GATEWAY_URL = `https://gateway2.geico.com${GATEWAY}`;
  const panel = await openPanel();
  const { state } = panel.core;
  setIntake(panel, { vehicles: [{}] });
  const logged = eventsLogged(panel);
  let filled = [];
  const { fills } = fillsOn(panel.chrome, {
    answer: () => report({ fields: 3, filled, noData: [hazmat] }),
  });
  /** The fills that came at once (a page's first, 100 ms) and by the follow-up's wait (600 ms), and whether they are for the questions drawn. */
  const drawn = async (page = GATEWAY) => {
    const from = fills.length;
    recorderSays(panel, { event: 'new_fields', page, keys: ['zip'] });
    const { autoDrawn } = state;
    await tick(200);
    const first = fills.length - from;
    await tick(800);
    await settle(30);
    return { first, followUps: fills.length - from - first, drawn: autoDrawn };
  };
  const onTab = (url, carrier = /** @type {object} */ (geico)) => setTab(panel, { url, carrier });
  onTab(GATEWAY_URL);
  expect(await drawn()).toEqual({ first: 1, followUps: 0, drawn: null });
  expect(
    logged.filter((e) => e.type === 'fill_run').map((e) => e.auto),
    'as on arriving at the page',
  ).toEqual(['page']);
  // That fill answered nothing (a gateway control drawn before the window, ignored): the window's
  // questions still get a first fill.
  expect([state.autoPages.has(GATEWAY), state.reportFor.filled]).toEqual([true, 0]);
  filled = [{ key: 'zip', path: 'garaging.zip', shown: '20001', label: 'ZIP' }];
  expect(await drawn()).toEqual({ first: 1, followUps: 0, drawn: null });
  // A fill answered something there: a follow-up, for questions drawn.
  expect(await drawn()).toEqual({ first: 0, followUps: 1, drawn: GATEWAY });
  // On the quote itself questions are drawn with their step: a follow-up as before.
  state.autoPages = new Set(['/quote']);
  onTab(GEICO_QUOTE);
  expect(await drawn('/quote')).toEqual({ first: 0, followUps: 1, drawn: '/quote' });
  // "Fill each new page" off: no first fill.
  onTab(GATEWAY_URL);
  state.autoPages.clear();
  put(state, { switches: { ...state.switches, autoPages: false, autoFollowUps: false } });
  expect(await drawn()).toEqual({ first: 0, followUps: 0, drawn: null });
  // A carrier whose pages draw with their questions (Progressive): a follow-up as before.
  put(state, {
    switches: { ...state.switches, autoPages: true, autoFollowUps: true },
    autoPages: new Set([GATEWAY]),
  });
  onTab(GATEWAY_URL, { id: 'progressive', layoutUrl: /./ });
  expect(await drawn()).toEqual({ first: 0, followUps: 1, drawn: GATEWAY });
});

// FL live run, 2026-10-21: "click + and add the new vehicle", "click Next after choosing Vehicle or
// Trailer". On GEICO's unit lists the panel names the unit the fill adds (ctx.adding), by the intake's
// order, from what the list shows and the forms fills answered, and moves the picker to it.
test("GEICO: the next intake unit not on the quote is the one added; never one listed, filled, or past the intake's count", async () => {
  const run = async ({
    step = 'Vehicles',
    forms = [],
    lists,
    active = {},
    unitForms = {},
    done = [],
    record,
    autoAdvance = true,
    autoPages = false,
    asked = false,
  }) => {
    const panel = await openPanel();
    const { state } = panel.core;
    setIntake(panel, record);
    put(state, {
      active: { vehicles: 0, drivers: 0, trailers: 0, ...active },
      unitForms: { vehicles: {}, drivers: {}, trailers: {}, ...unitForms },
      doneActions: new Set(done),
      tabSteps: new Map([[7, step]]),
      switches: { autoAdvance, autoPages, autoFollowUps: true },
    });
    setTab(panel, { url: GEICO_QUOTE, carrier: geico });
    panel.record.renderPickers();
    const saved = writesOf(panel, 'active');
    const persisted = writesOf(panel, 'doneActions:');
    const asks = [];
    const { page, seen } = beforeFill(
      panel,
      () => ({
        active: { ...state.active },
        done: [...state.doneActions].sort(),
        saved: saved.count,
        persisted: persisted.count,
        picker: Object.fromEntries(state.pickers.map((p) => [p.list, p.active])),
      }),
      {
        step: () => step,
        unitFormsNow: () => forms,
        unitList: (selector, items) => {
          asks.push({ selector, items });
          return lists[asks.length - 1] ?? null;
        },
      },
      () => report({ fields: 1, stepKey: step }),
    );
    await fillBy(panel, asked ? 'fillPage' : 'autoFill');
    expect(page.fills.length).toBe(1);
    await closePanels();
    const [{ plan, options }] = page.fills;
    const steps =
      /** @type {{ kind?: string, action?: string, selector?: string, field?: string, name?: string, value?: unknown }[]} */ (
        plan
      );
    const advance = /** @type {{ text: string } | null} */ (options.advance);
    return {
      asked: asks,
      // What the plan adds: the chooser's answer, and the unit whose "+" it clicks.
      chooser: steps.find((s) => /^Vehicle or trailer to add/.test(s.name ?? ''))?.value ?? null,
      clicks: steps
        .filter((s) => s.kind === 'action' && /^add(Vehicle|Trailer|Driver):/.test(s.action ?? ''))
        .map((s) => s.action),
      listed: !!advance?.text.includes(geico.advance.listed),
      .../** @type {{ active: Record<string, number>, done: string[], saved: number, persisted: number, picker: Record<string, number> }} */ (
        seen.at
      ),
    };
  };
  const VIN1 = '1FTBR3X80MKA12345';
  const record = {
    applicant: { ownerDrives: true, owner1: 'Sample Driver' },
    vehicles: [{ vin: VIN1 }, { vin: null }],
    trailers: [{ vin: null }],
    drivers: [
      { first: 'Sample', last: 'Driver' },
      { first: 'Casey', last: 'Example' },
    ],
  };
  // The vehicle list after vehicle 1's form (filled on form A): vehicle 2 is next, and the picker moves to it.
  let out = await run({
    lists: [{ rows: 1, shown: [true, false, false] }, null],
    unitForms: { vehicles: { A: 0 } },
    record,
  });
  expect([out.chooser, out.clicks, out.listed]).toEqual(['Vehicle', ['addVehicle:1'], false]);
  expect([out.active.vehicles, out.saved, out.picker.vehicles]).toEqual([1, 1, 1]);
  expect(out.done).toEqual(['vehicleEntered:0']);
  // Only the VINs, names and the selectors go to the page.
  expect(out.asked).toEqual([
    { selector: '#summaryPage-AddCommercialVehicle', items: [VIN1, '', ''] },
    {
      selector: '#summaryPage-AddDriver',
      items: [
        ['Sample', 'Driver'],
        ['Casey', 'Example'],
      ],
    },
  ]);
  // Both vehicles in (vehicle 2 filled on form B): the trailer, Trailer on the chooser. The "+" is
  // clicked with "Fill the pages" or "Click Continue" on (W43-20), and on the agent's own Fill this
  // page with both off (FL live run 6); an automatic fill with both off has the same unit, and only
  // answers the chooser.
  const both = {
    lists: [{ rows: 2, shown: [true, false, false] }, null],
    unitForms: { vehicles: { A: 0, B: 1 } },
    active: { vehicles: 1 },
    record,
  };
  for (const [switches, clicks] of /** @type {const} */ ([
    [{}, true],
    [{ autoAdvance: false, autoPages: true }, true],
    [{ autoAdvance: false }, false],
    [{ autoAdvance: false, asked: true }, true],
  ])) {
    out = await run({ ...both, ...switches });
    expect([out.chooser, out.clicks], JSON.stringify(switches)).toEqual([
      'Trailer',
      clicks ? ['addTrailer:0'] : [],
    ]);
  }
  // As many units listed as the intake has (one added by hand, with no fill): nothing is added, and
  // every intake unit on the list: its Looks Good may be clicked (FL live run 3, 2026-10-21).
  out = await run({
    lists: [{ rows: 3, shown: [true, false, false] }, null],
    unitForms: { vehicles: { A: 0 } },
    record,
  });
  expect([out.chooser, out.clicks, out.listed]).toEqual([null, [], true]);
  // The chooser (no list, no form on screen): the unit from what was recorded, the picker moved.
  out = await run({ lists: [null, null], done: ['vehicleEntered:0'], record });
  expect([out.chooser, out.clicks, out.active.vehicles, out.persisted, out.listed]).toEqual([
    'Vehicle',
    ['addVehicle:1'],
    1,
    0,
    false,
  ]);
  // A unit form on screen: the unit is named (not the picker's, so no "+" for it), the picker left to pickUnitForm.
  out = await run({
    lists: [null, null],
    forms: [{ list: 'vehicles', id: 'B', blank: true }],
    done: ['vehicleEntered:0'],
    record,
  });
  expect([out.chooser, out.clicks, out.active.vehicles, out.saved]).toEqual(['Vehicle', [], 0, 0]);
  // Drivers: the owner GEICO lists (driver 1) is never added; driver 2 is, until the list shows them.
  out = await run({
    step: 'Drivers & Incidents',
    lists: [null, { rows: 1, shown: [true, false] }],
    record,
  });
  expect([out.clicks, out.active.drivers]).toEqual([['addDriver:1'], 1]);
  out = await run({
    step: 'Drivers & Incidents',
    lists: [null, { rows: 1, shown: [true, true] }],
    record,
  });
  expect([out.chooser, out.clicks, out.done]).toEqual([
    null,
    [],
    ['driverEntered:0', 'driverEntered:1'],
  ]);
  // A row the panel can't account for (one added by hand) while the next unit can't be read on the
  // list (no VIN): it may be that row, so it is left to the agent, never added twice.
  const noVin = { ...record, trailers: [{ vin: null }, { vin: null }] };
  out = await run({
    lists: [{ rows: 3, shown: [true, false, false, false] }, null],
    unitForms: { vehicles: { A: 0, B: 1 } },
    active: { vehicles: 1 },
    record: noVin,
  });
  expect([out.chooser, out.clicks, out.done, out.persisted]).toEqual([
    null,
    [],
    ['trailerEntered:0', 'trailerEntered:1', 'vehicleEntered:0', 'vehicleEntered:1'],
    1,
  ]);
  // Another step, or a carrier without unit lists: nothing.
  out = await run({ step: 'Additional Business Info', lists: [null, null], record });
  expect([out.chooser, out.clicks]).toEqual([null, []]);
});

// ---------------------------------------------------------------------------------------------
// v5: the agent's own pick, put in from the panel (agentPickable, agentAnswer), and the quote-state
// hold (stateIssue, dismissState).

/** An address whose page is `name` (`?pageName=`), as the panel reads one. */
const pageUrl = (name) => `https://x.test/?pageName=${name}`;

// The panel offers its choices only for a question it may answer for the agent: a radio, a list or
// a box the page offers choices for, never a typed answer, one TNI leaves to the agent on the page
// (neverReason), a lookup identity they verify there (reviewOnly), or anything on a stop.
test("the panel offers to put in the agent's pick only for a choice it may answer, never on a stop", async () => {
  const panel = await openPanel();
  const {
    core: { state },
    fill,
    reportModel,
    reportRows,
  } = panel;
  setIntake(panel, {});
  const carrier = {
    id: 'progressive',
    name: 'Progressive',
    stopPages: { DeclinationNotice: 'Declined.' },
  };
  setTab(panel, { id: 1, url: pageUrl('Quote'), carrier });
  const ok = (x, page = 'Quote') => reportModel.agentPickable(x, carrier, page);
  const radio = {
    key: 'k',
    label: 'Hauls hazardous materials',
    controlKind: 'radio',
    options: ['Yes', 'No'],
  };
  expect(ok(radio)).toBe(true);
  expect(ok({ ...radio, controlKind: 'select' })).toBe(true);
  expect(
    ok({ key: 'b', label: 'Owner operator', controlKind: 'checkbox' }),
    'a box: checked or unchecked',
  ).toBe(true);
  expect(
    ok({ ...radio, controlKind: 'text' }),
    'a typed answer is never put in for the agent',
  ).toBe(false);
  expect(ok({ ...radio, controlKind: undefined })).toBe(false);
  expect(ok({ ...radio, key: null }), 'no field to put it in').toBe(false);
  expect(ok({ ...radio, options: [] }), 'no choices offered').toBe(false);
  for (const label of [
    'Signature of applicant',
    'Order MVR reports now?',
    'Payment plan',
    'Pay in full',
    'Exclude this driver?',
    'I agree to the terms',
  ]) {
    expect(ok({ ...radio, label }), label).toBe(false);
  }
  expect(
    ok({ ...radio, label: 'Choice', section: 'Payment Information' }),
    'by its section too',
  ).toBe(false);
  expect(
    ok({ ...radio, label: 'Medical payments' }),
    'Medical Payments is coverage, not a payment',
  ).toBe(true);
  expect(
    ok({ ...radio, reviewOnly: true }),
    'a lookup identity the agent verifies on the page',
  ).toBe(false);
  expect(ok(radio, 'DeclinationNotice'), 'a carrier stop page').toBe(false);
  // Without a pick allowed, the item says to answer it on the page, and offers no choice.
  fill.renderReport([
    /** @type {never} */ (
      report({
        fields: 2,
        noData: [
          { ...radio, order: 0 },
          { ...radio, key: 'p', label: 'Payment plan', order: 1 },
        ],
      })
    ),
  ]);
  await settle();
  const [pickable, payment] = state.reportFor.list;
  expect([pickable.pickable, pickable.options]).toEqual([true, ['Yes', 'No']]);
  expect(payment.pickable).toBe(false);
  expect(reportRows.needSay(payment)).toBe('Answer it on the page, then mark it done.');
  // Drawn so: the first row's choices are buttons, the other's row has none of them.
  const rows = [...document.querySelectorAll('#report .rows > .row')];
  const buttons = (row) => [...row.querySelectorAll('button')].map((b) => b.textContent);
  for (const [i, row] of rows.entries()) {
    if (!state.reportFor.list[i].open) fill.rowActs.toggleRow(state.reportFor.list[i]);
    await settle();
    expect(buttons(row).filter((b) => ['Yes', 'No'].includes(b ?? ''))).toEqual(
      i === 0 ? ['Yes', 'No'] : [],
    );
  }
  // A stop step (GEICO's MVR & CLUE), and a stop screen on the tab: nothing.
  put(state, {
    tab: { id: 1, url: GEICO_QUOTE, carrier: geico },
    tabSteps: new Map([[1, 'MVR & CLUE']]),
  });
  expect(reportModel.agentPickable(radio, geico, '/quote'), 'a stop step').toBe(false);
  state.tabSteps.set(1, 'Vehicles');
  expect(reportModel.agentPickable(radio, geico, '/quote')).toBe(true);
  state.stopScreens = new Map([[1, { name: 'USDOT Number', page: '/quote' }]]);
  expect(reportModel.agentPickable(radio, geico, '/quote'), 'a stop screen').toBe(false);
});

/**
 * A question left for the agent on the panel's report, and the page it is on: `kit` notes what the
 * page is asked as the agent's pick goes in (the guard's begin and end, the snapshot, the answer),
 * `frames` is what the page shows, `answer` what it says of the answer.
 */
async function pickPage({
  carrier = /** @type {Record<string, unknown>} */ ({
    id: 'progressive',
    name: 'Progressive',
    stopSteps: { 'Payment Information': 'Yours.' },
  }),
  left = /** @type {Record<string, unknown>} */ ({ noData: [hazmat] }),
} = {}) {
  const panel = await openPanel();
  const {
    chrome,
    core: { state },
    fill,
  } = panel;
  setIntake(panel, {}, 'intake-1');
  setTab(panel, { id: 1, url: pageUrl('Quote'), carrier });
  filledBefore(panel);
  fill.renderReport([/** @type {never} */ (report({ fields: 2, ...left }))]);
  const field = {
    key: 'k1',
    label: 'Hauls hazardous materials',
    kind: 'radio',
    options: ['Yes', 'No'],
    current: 'Yes',
    section: 'Operations',
  };
  const t = {
    panel,
    state,
    field,
    carrier,
    kit: /** @type {unknown[][]} */ ([]),
    fills: 0,
    banners: 0,
    logged: eventsLogged(panel),
    frames: /** @type {Record<number, unknown[]>} */ ({ 0: [field] }),
    answer: /** @type {(items: { key: string, value: string }[]) => unknown} */ (
      (items) => [{ key: items[0].key, ok: true, shown: items[0].value }]
    ),
    /** The question's row. */
    item: state.reportFor.list.find((r) => r.key === 'k1'),
    pick: async (choice, where = {}) => {
      await fill.rowActs.pickRow(t.item, choice, { tabId: 1, page: 'Quote', carrier, ...where });
      await settle();
    },
    keys: () => [...(state.agentKeys.get('Quote') ?? [])],
    changes: () => t.logged.filter((e) => e.type === 'field_change'),
    stored: () => chrome.api.storage.local.data.get('agentEditedKeys'),
    /** The automatic fills that follow, their wait run out: questions the answer revealed. */
    followUps: async () => {
      const from = t.fills;
      await tick(700);
      return t.fills - from;
    },
  };
  kitPage(
    chrome,
    (frameId) => ({
      answerEdits: (what) => {
        if (!frameId) t.kit.push(['answerEdits', what]);
        return [];
      },
      decisionSnapshot: () => {
        if (!frameId) t.kit.push(['snapshot']);
        return JSON.stringify(['Operations', t.frames[frameId] ?? []]);
      },
      answer: (...args) => {
        t.kit.push(['answer', frameId, ...plain(args)]);
        return t.answer(args[0]);
      },
      aiBanner: () => {
        t.banners++;
        return null;
      },
      fill: () => {
        if (!frameId) t.fills++;
        return report({ fields: 2 });
      },
    }),
    { frames: [0, 3] },
  );
  return t;
}

test("the agent's pick from a row is refused while filling, on another tab or page, and on a question it may not answer", async () => {
  const t = await pickPage();
  t.state.filling = true;
  await t.pick('No');
  t.state.filling = false;
  await t.pick('No', { tabId: 2 });
  await t.pick('No', { page: 'Drivers' });
  const { tab } = t.state;
  t.state.tab = { ...tab, url: pageUrl('Drivers') };
  await t.pick('No');
  t.state.tab = tab;
  // A typed answer, or one TNI leaves to the agent: never put in.
  const { x } = t.item;
  t.item.x = { ...x, controlKind: 'text' };
  await t.pick('No');
  t.item.x = { ...x, label: 'Signature of applicant' };
  await t.pick('No');
  expect(t.kit, 'nothing asked of the page').toEqual([]);
  expect([t.keys(), t.changes(), t.item.settled, await t.followUps()]).toEqual([[], [], null, 0]);
  // (The same pick on its own row, tab and page goes in.)
  t.item.x = x;
  await t.pick('No');
  expect(t.keys()).toEqual(['k1']);
});

test("the agent's pick is refused when the page no longer shows its question once, or the choice", async () => {
  for (const [label, frames] of /** @type {const} */ ([
    ['gone', () => ({ 0: [] })],
    ['twice', (field) => ({ 0: [field], 3: [field] })],
    ['not offered now', (field) => ({ 0: [{ ...field, options: ['Yes'] }] })],
  ])) {
    const t = await pickPage();
    t.frames = frames(t.field);
    await t.pick('No');
    expect(t.kit, `${label}: read, never answered; the guard is let go`).toEqual([
      ['answerEdits', 'begin'],
      ['snapshot'],
      ['answerEdits', 'end'],
    ]);
    expect(t.item.note?.text, label).toBe(
      label === 'not offered now'
        ? 'The page doesn’t offer that answer now: answer it on the page.'
        : 'The page changed: answer it on the page.',
    );
    expect(
      [t.keys(), t.changes(), t.item.settled, t.state.filling, await t.followUps()],
      label,
    ).toEqual([[], [], null, false, 0]);
    await closePanels();
  }
  // On a page where it became a question TNI leaves to the agent: refused as well.
  const t = await pickPage();
  t.frames = { 0: [{ ...t.field, section: 'Payment Information' }] };
  await t.pick('No');
  expect(t.kit.map(([what]) => what)).toEqual(['answerEdits', 'snapshot', 'answerEdits']);
});

test("the agent's pick goes in as theirs: by the agent, never on a stop step, logged, their field after", async () => {
  const t = await pickPage();
  // The AI picked the other choice on this row: once the agent's own is in, it is no longer marked
  // or taken as accepting the AI's (review of #245).
  let accepted = 0;
  Object.assign(t.item, {
    aiPick: 'Yes',
    aiAccept: () => {
      accepted++;
    },
  });
  await t.pick('No');
  expect([t.item.aiPick, t.item.aiAccept, t.item.pressed, accepted]).toEqual([null, null, 'No', 0]);
  // Only in the frame that shows the question.
  expect(
    t.kit.map(([what, how]) => (what === 'answer' ? `answer in ${how}` : (how ?? what))),
  ).toEqual(['begin', 'snapshot', 'answer in 0', 'end']);
  const [, , items, , token, options] = t.kit[2];
  expect(items).toEqual([
    {
      key: 'k1',
      label: 'Hauls hazardous materials',
      value: 'No',
      expected: { kind: 'radio', section: 'Operations', options: ['Yes', 'No'], current: 'Yes' },
    },
  ]);
  expect(options).toEqual({ stopSteps: ['Payment Information'], by: 'agent' });
  expect(typeof token).toBe('string');
  expect(t.keys(), "the field is the agent's on this page now").toEqual(['k1']);
  expect(t.changes().map((e) => [e.key, e.q, e.from, e.to, e.by])).toEqual([
    ['k1', 'q-hazmat', 'Yes', 'No', 'agent'],
  ]);
  expect([t.item.settled, t.item.head.value]).toEqual(['picked', 'No']);
  expect(t.state.filling).toBe(false);
  expect(t.stored(), 'kept for the panel opened again').toEqual([
    { scope: 'intake-1', tabId: 1, page: 'Quote', keys: ['k1'] },
  ]);
  expect(await t.followUps(), 'questions it revealed are filled as after an edit').toBe(1);
  await closePanels();
  // The page didn't take it: not the agent's, nothing logged, said on the row.
  const refused = await pickPage();
  refused.answer = () => [{ key: 'k1', ok: false, reason: 'the option is disabled' }];
  await refused.pick('No');
  expect([refused.keys(), refused.changes(), refused.item.settled]).toEqual([[], [], null]);
  expect(refused.item.note.text).toBe(
    'The page didn’t take it (the option is disabled). Answer it on the page.',
  );
  await closePanels();
  // The kit couldn't be reached: the same.
  const lost = await pickPage();
  lost.answer = () => {
    throw new Error('Frame was removed');
  };
  await lost.pick('No');
  expect([lost.keys(), lost.changes(), lost.state.filling]).toEqual([[], [], false]);
  expect(lost.item.note.text).toBe('Couldn’t reach the page. Answer it on the page.');
  await closePanels();
  // A practice carrier: the field is the agent's, and nothing is logged.
  const practice = await pickPage({
    carrier: { id: 'synthetic', name: 'Practice', practice: true },
  });
  await practice.pick('No');
  expect(practice.kit[2].at(-1)).toEqual({ stopSteps: [], by: 'agent' });
  expect([practice.keys(), practice.changes()]).toEqual([['k1'], []]);
});

// Review of #245: a field listed twice (it failed, and isn't on the intake) has the AI's suggestion
// on its first row only (renderAi). Answered from its other row, the suggestion is dismissed all the
// same, and neither row keeps the AI's card, mark or accept; a pick waiting for approval is the
// agent's answer then.
test("the agent's pick from one row of a field settles the AI's word on its other row too", async () => {
  for (const done of [undefined, 'auto']) {
    const t = await pickPage({
      left: {
        failed: [{ ...hazmat, reason: 'the option is disabled' }],
        noData: [{ ...hazmat, order: 1 }],
      },
    });
    const rows = t.state.reportFor.list.filter((r) => r.key === 'k1');
    expect(rows.length, 'its two rows').toBe(2);
    const [first, second] = rows;
    /** @type {Record<string, unknown>} */
    const sugg = { ...hazmat, choice: 'Yes', ...(done ? { done } : {}) };
    t.state.aiCache.set(`1\nQuote\ns`, sugg);
    put(first, {
      ai: sugg,
      aiCard: { kind: done ? 'picked' : 'suggest' },
      aiPick: 'Yes',
      aiAccept: () => {},
    });
    t.item = second;
    await t.pick('No');
    expect(
      [first.aiCard, first.aiPick, first.aiAccept],
      `${done ?? 'suggested'}: the AI's word off its row, its card too`,
    ).toEqual([null, null, null]);
    expect(
      rows.map((r) => r.settled),
      'both rows settled',
    ).toEqual(['picked', 'picked']);
    const decisions = t.logged.filter((e) => e.type === 'ai_decision').map((e) => e.decision);
    if (done)
      expect(
        [sugg.manual, sugg.dismissed, t.banners > 0, decisions],
        "a pick waiting for approval: the agent's now",
      ).toEqual([true, undefined, true, []]);
    else
      expect([sugg.dismissed, decisions], 'a suggestion: dismissed, and logged').toEqual([
        true,
        ['dismissed'],
      ]);
    await closePanels();
  }
});

// Review 2026-10-22: the agent moved to another tab while their pick went in. The page holds it, so
// it is theirs where it went in (no fill puts the intake value back) and logged; their row there
// isn't touched from the other tab.
test("the agent's pick stays theirs when they move to another tab before it is in", async () => {
  const t = await pickPage();
  const theirs = t.state.agentKeys;
  const answerIn = t.answer;
  t.answer = (items) => {
    put(t.state, {
      tab: { id: 2, url: pageUrl('Drivers'), carrier: t.carrier },
      agentKeys: new Map(),
    });
    return answerIn(items);
  };
  await t.pick('No');
  expect([...(theirs.get('Quote') ?? [])], "the quote tab's keys").toEqual(['k1']);
  expect(edited(t.state.agentKeys), "not the tab in front's").toEqual({});
  expect(t.stored()).toEqual([{ scope: 'intake-1', tabId: 1, page: 'Quote', keys: ['k1'] }]);
  expect(t.changes().map((e) => [e.key, e.to, e.by])).toEqual([['k1', 'No', 'agent']]);
  expect([t.item.settled, t.item.note?.text ?? null, await t.followUps(), t.state.filling]).toEqual(
    [null, null, 0, false],
  );
});

/** A Progressive quote picked for Utah while the intake is Florida's, on a page a test fills. */
async function otherState() {
  const panel = await openPanel();
  const { state } = panel.core;
  setIntake(panel, { garaging: { state: 'FL' } }, 'intake-1');
  setTab(panel, {
    url: pageUrl('Quote'),
    carrier: {
      id: 'progressive',
      name: 'Progressive',
      advance: { text: 'Continue', pages: ['Quote'] },
    },
  });
  const pick = { carrier: 'progressive', code: 'UT', dismissed: null };
  state.quoteStates.set(7, pick);
  return { panel, state, pick };
}

// The tab's quote is for another state than the intake's: nothing is filled, on request or
// automatically, until the agent says the state is right (or Fill anyway, which says so).
test("no fill, follow-up or scheduled fill while the quote state differs from the intake's", async () => {
  const { panel, state, pick } = await otherState();
  const { coordinator, fill } = panel;
  const before = filledBefore(panel);
  const { fills } = fillsOn(panel.chrome);
  for (const options of [{}, { auto: 'page' }]) {
    state.cards = { ...state.cards, state: null };
    await fill.fillPage(options);
    expect(state.cards.state?.title, 'Fill this page says why, above the page').toBe(
      'This Progressive quote is for Utah. The intake says Florida.',
    );
  }
  // A follow-up (its page filled, with a report) isn't scheduled either.
  state.autoTimer = null;
  coordinator.scheduleAutoFill('Quote');
  expect(state.autoTimer).toBe(null);
  await tick(2000);
  expect(
    [fills.length, state.filling, state.reports.get(before.key) === before],
    'the kit is never asked to fill',
  ).toEqual([0, false, true]);
  // One already waiting when the state was found to differ doesn't run.
  pick.dismissed = 'intake-1|UT';
  coordinator.scheduleAutoFill('Quote');
  pick.dismissed = null;
  await tick(2000);
  expect(fills.length).toBe(0);
  // The dock holds Fill this page, and offers Fill anyway, which says the state is right first.
  coordinator.renderSteps();
  await settle();
  expect(state.dock).toMatchObject({
    phase: 'hold',
    button: 'fill',
    disabled: true,
    alt: 'fill-anyway',
    altLabel: 'Fill anyway',
  });
  const alt = /** @type {HTMLButtonElement} */ (document.getElementById('dock-alt'));
  expect([
    alt.textContent,
    alt.dataset.go,
    /** @type {HTMLButtonElement} */ (document.getElementById('fill')).disabled,
  ]).toEqual(['Fill anyway', 'fill-anyway', true]);
  alt.click();
  await settle(40);
  expect([pick.dismissed, fills.length, state.reports.get(before.key) === before]).toEqual([
    'intake-1|UT',
    1,
    false,
  ]);
  // The agent said the state is right: a follow-up is scheduled, and runs.
  coordinator.scheduleAutoFill('Quote');
  await tick(700);
  await settle(30);
  expect(fills.length).toBe(2);
});

test('"<state> is right" lets the quote state stand for this intake only, and for this pick', async () => {
  const { panel, state, pick } = await otherState();
  const { coordinator, fill, usageLog } = panel;
  expect(plain(coordinator.stateIssue())).toEqual({
    picked: 'Utah',
    intake: 'Florida',
    pick: { carrier: 'progressive', code: 'UT', dismissed: null },
    intakeId: 'intake-1',
  });
  await fill.fillPage();
  expect([!!state.cards.state, state.dock.phase]).toEqual([true, 'hold']);
  coordinator.dismissState();
  expect(pick.dismissed).toBe('intake-1|UT');
  expect(coordinator.stateIssue()).toBe(null);
  expect(
    [state.cards.state, state.dock.phase],
    'the note and the steps (and the dock) are drawn again',
  ).toEqual([null, 'ready']);
  // Nothing to dismiss: nothing changes.
  const { cards } = state;
  coordinator.dismissState();
  expect([pick.dismissed, state.cards === cards]).toEqual(['intake-1|UT', true]);
  // Another intake hears it again; so does this one, for another pick.
  usageLog.startSession('intake-2');
  expect(coordinator.stateIssue()?.picked).toBe('Utah');
  usageLog.startSession('intake-1');
  expect(coordinator.stateIssue()).toBe(null);
  pick.code = 'VA';
  expect(coordinator.stateIssue()?.picked).toBe('Virginia');
});

// W43-40 (a list page with nothing left and no Continue to click yet) and W43-42 (Progressive's
// Business Owner Info filled before it drew its questions): the page is filled once more in a
// moment, once per page and step, and its report says nothing until then.
test('a page still drawing, or done with no Continue to click yet, is filled once more and said nothing of until then', async () => {
  const panel = await openPanel();
  const {
    core: { state },
    coordinator,
    fill,
  } = panel;
  setIntake(panel, {});
  setTab(panel, {
    id: 1,
    url: pageUrl('VehicleSummary'),
    carrier: { id: 'progressive', name: 'Progressive' },
  });
  state.autoPages.add('VehicleSummary');
  const { fills } = fillsOn(panel.chrome, { answer: () => report({ advanceDue: 'none' }) });
  const remember = (frame) =>
    coordinator.rememberFill([/** @type {never} */ (report(frame))], {
      page: 'VehicleSummary',
      auto: 'page',
      intake: state.intake,
      revision: state.intakeRevision,
    });
  expect(remember({ advanceDue: 'none' })).toBe(true);
  // 1.5 s later, after a follow-up's own wait (600 ms). Due again on the same page: not tried a third time.
  await tick(2000);
  expect(fills.length).toBe(0);
  await tick(200);
  expect(fills.length).toBe(1);
  await tick(10_000);
  expect(fills.length).toBe(1);
  expect(remember({ advanceDue: 'none' })).toBe(false);
  await tick(10_000);
  expect(fills.length).toBe(1);
  // A fill there that found neither lets a later one try again.
  expect(remember({})).toBe(false);
  expect(remember({ notDrawn: true })).toBe(true);
  // Halted or continued: never.
  expect(remember({})).toBe(false);
  expect(remember({ notDrawn: true, halted: true, reason: 'x' })).toBe(false);
  state.autoPaused = false;
  expect(remember({ advanceDue: 'none', advanced: 'Continue' })).toBe(false);
  // The report: nothing while it is tried again; a page still empty after that says so.
  setTab(panel, {
    url: pageUrl('BusinessOwnerInfo'),
    carrier: { id: 'progressive', name: 'Progressive' },
  });
  state.reportFor = null;
  fill.renderReport([/** @type {never} */ (report({ notDrawn: true }))], { retrying: true });
  expect(state.reportFor).toBeFalsy();
  fill.renderReport([/** @type {never} */ (report({ notDrawn: true }))], { retrying: false });
  expect(state.reportFor.notice).toMatch(/No questions found on this page/);
});

test('a page with nothing to fill and nothing left offers Continue, a fill that replaces nothing', async () => {
  const { markFor } = await import('../../../src/tab-mark.js');
  const panel = await openPanel();
  const {
    chrome,
    core: { state },
    coordinator,
    fill,
    record,
  } = panel;
  setIntake(panel, {});
  put(state, {
    view: 'page',
    switches: {
      autoPages: true,
      autoFollowUps: true,
      autoAdvance: true,
      checkBeforeContinue: false,
      overwrite: true,
    },
  });
  setTab(panel, {
    url: pageUrl('Quote'),
    carrier: {
      id: 'progressive',
      name: 'Progressive',
      advance: { text: 'Continue', pages: ['Quote'] },
    },
  });
  const done = gate();
  const page = fillsOn(chrome, { answer: () => done.promise });
  fill.renderReport([/** @type {never} */ (report())]);
  expect(state.reportFor.empty).toBe(true);
  const word = {
    phase: 'ready-continue',
    title: 'Ready for Continue',
    button: 'fill',
    go: 'continue',
    label: 'Continue',
    alt: 'fill-again',
  };
  expect(state.dock).toMatchObject({
    ...word,
    hidden: false,
    report: String(state.reportFor.at),
    busy: false,
    paused: '',
  });
  // Before the page-with-questions word.
  const { key } = state.reportFor;
  state.reports.set(key, { ...state.reportFor, fields: 3, left: 2 });
  coordinator.renderDock();
  expect(state.dock).toMatchObject(word);
  // The quote's tab in the tab strip follows the same word (tab-mark.js).
  const marks = () => chrome.ports.filter((p) => p.name === 'tab-mark').flatMap((p) => p.sent);
  expect(marks().at(-1)).toMatchObject({ tabId: 7, mark: markFor(state.dock, true) });
  // The dock's Fill asks with its `go`, and a Continue fills nothing over, with Replace answers on.
  await settle();
  const button = /** @type {HTMLButtonElement} */ (document.getElementById('fill'));
  expect([button.hidden, button.dataset.go, button.textContent]).toEqual([
    false,
    'continue',
    'Continue',
  ]);
  button.click();
  await settle(40);
  expect(page.fills.map((f) => f.options.overwrite)).toEqual([false]);
  // While a fill runs it is about no report and holds Fill. Settings open hides the dock, except
  // its Stop while a fill runs (audit 2026-11-07, UX-02). Opening or closing Settings draws it again.
  expect(state.dock).toMatchObject({
    phase: 'filling',
    button: 'fill-stop',
    report: '',
    busy: true,
    hidden: false,
  });
  record.openSettings();
  expect(state.dock).toMatchObject({ button: 'fill-stop', busy: true, hidden: false });
  done.open(report());
  await settle(40);
  coordinator.renderDock();
  expect(
    [state.filling, state.dock.phase, state.dock.hidden],
    'any other word is hidden under Settings',
  ).toEqual([false, 'ready-continue', true]);
  record.closeSettings();
  expect(state.dock.hidden).toBe(false);
  // (The agent's own Fill this page replaces answers, with that switch on.)
  await fillBy(panel, 'fillPage');
  expect(page.fills.at(-1)?.options.overwrite).toBe(true);
  // Check answers before Continue switched on while a fill gets ready reaches that fill, a follow-up's
  // included (reviews of #389): read as the kit is asked.
  const { get } = chrome.api.tabs;
  for (const which of BOTH_FILLS) {
    put(state, { switches: { ...state.switches, checkBeforeContinue: false }, autoPaused: false });
    if (which === 'autoFill') filledBefore(panel);
    chrome.api.tabs.get = async (id) => {
      put(state, { switches: { ...state.switches, checkBeforeContinue: true } });
      return get(id);
    };
    const from = page.fills.length;
    await fillBy(panel, which);
    chrome.api.tabs.get = get;
    expect(
      page.fills.slice(from).map((f) => f.options.hold),
      which,
    ).toEqual([true]);
  }
});

// Settings closed with keyboard focus inside it gives focus back to its button in the header, however
// it closed: a new intake loaded while it was open left focus on a hidden box, so the next Tab
// started from the page's top.
test('Settings closed with focus in it gives focus back to its button, however it closed', async () => {
  const panel = await openPanel();
  const {
    core: { state },
    record,
  } = panel;
  setIntake(panel, {});
  record.showScreen();
  await settle();
  const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const button = $('settings-btn');
  const inside = () =>
    /** @type {HTMLElement} */ ($('settings').querySelector('input, button, summary'));
  const now = () => [
    state.settingsOpen,
    $('settings').hidden,
    document.activeElement?.id,
    button.getAttribute('aria-expanded'),
  ];
  const closed = [false, true, 'settings-btn', 'false'];
  button.click();
  await settle();
  expect([state.settingsOpen, $('settings').hidden, button.getAttribute('aria-expanded')]).toEqual([
    true,
    false,
    'true',
  ]);
  inside().focus();
  expect($('settings').contains(document.activeElement)).toBe(true);
  // Closed by the panel itself (a new intake: intake.js sets settingsOpen and draws).
  state.settingsOpen = false;
  record.showScreen();
  expect(now()).toEqual(closed);
  // Focus elsewhere stays where it is.
  state.settingsOpen = true;
  record.showScreen();
  $('report-problem').focus();
  state.settingsOpen = false;
  record.showScreen();
  expect(document.activeElement?.id).toBe('report-problem');
  // Done, Escape and its button close it, which always gives its button focus.
  const closers = {
    Done: () =>
      [...$('settings').querySelectorAll('button')]
        .find((b) => b.textContent?.trim() === 'Done')
        ?.click(),
    Escape: () =>
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    'its button': () => button.click(),
    closeSettings: () => record.closeSettings(),
  };
  for (const [how, close] of Object.entries(closers)) {
    button.click();
    await settle();
    expect(state.settingsOpen, how).toBe(true);
    $('report-problem').focus();
    close();
    await settle();
    expect(now(), how).toEqual(closed);
  }
});

// Reviews of #389: Continue's switch was read before the page check (pageMoved), so one flipped
// while the panel checked the page missed the fill about to begin, and GEICO's add clicks kept the
// value read with the list.
test('a switch flipped while the fill checks the page reaches that fill, its add clicks too', async () => {
  for (const which of BOTH_FILLS) {
    for (const flipped of [false, true]) {
      const panel = await openPanel();
      const {
        chrome,
        core: { state },
      } = panel;
      setIntake(panel, { vehicles: [{ vin: '1FTBR3X80MKA12345' }, {}] });
      put(state, {
        tabSteps: new Map([[7, 'Vehicles']]),
        switches: { autoAdvance: true, autoPages: false, autoFollowUps: true },
      });
      setTab(panel, { url: GEICO_QUOTE, carrier: geico });
      // GEICO's list with the next vehicle to add, its "+" clicked with Continue's switch on.
      const { fills } = fillsOn(chrome, {
        answer: () => report({ fields: 1, stepKey: 'Vehicles' }),
        kit: {
          step: () => 'Vehicles',
          unitFormsNow: () => [],
          unitList: (selector) =>
            /Vehicle/.test(selector) ? { rows: 1, shown: [true, false] } : null,
        },
      });
      const { get } = chrome.api.tabs;
      chrome.api.tabs.get = async (id) => {
        if (flipped) put(state, { switches: { ...state.switches, autoAdvance: false } });
        return get(id);
      };
      await fillBy(panel, which);
      expect(fills.length, which).toBe(1);
      const [{ plan, options }] = fills;
      expect(options.advance === null, `${which}, flipped: ${flipped}`).toBe(flipped);
      const adds = /** @type {{ action?: string }[]} */ (plan).filter(
        (s) => s.action === 'addVehicle:1',
      ).length;
      if (which === 'autoFill')
        expect(adds, 'the add clicks follow the switch as sent').toBe(flipped ? 0 : 1);
      await closePanels();
    }
  }
});

// Audit 2026-11-07, FLOW-13: after a Stop or an error, every later page on that tab stopped filling
// itself until the agent's own Fill, and on the next page the dock read as if nothing were different.
test("automatic filling paused on the tab in front is said under the dock's word, on every page, until a Fill lifts it", async () => {
  const panel = await openPanel();
  const {
    chrome,
    core: { state },
    coordinator,
    fill,
    reportModel,
  } = panel;
  setIntake(panel, {});
  const carrier = {
    id: 'progressive',
    name: 'Progressive',
    autoFillUrl: /pageName=(?!Home)/,
    advance: { text: 'Continue', pages: ['Quote'] },
    finishedBy: 'print',
    actions: [{ id: 'print', page: 'Print' }],
    stopPages: {
      Declined: 'Progressive declined this quote.',
      Pay: { title: 'Payment is yours.', refusal: false },
    },
  };
  const switches = {
    autoPages: true,
    autoFollowUps: true,
    autoAdvance: true,
    checkBeforeContinue: false,
  };
  const said = 'Automatic filling is paused on this tab. Your next Fill turns it back on.';
  const { intake } = state;
  /** The dock on a page, with its report and what else the state says: its phase, and what it says of the pause. */
  const dockOn = (page, entry = /** @type {object | null} */ (null), patch = {}) => {
    put(state, {
      view: 'page',
      intake,
      switches,
      autoPaused: true,
      filling: false,
      fillingFor: null,
      stopScreens: new Map(),
      tabSteps: new Map(),
    });
    setTab(panel, { url: pageUrl(page), carrier });
    put(state, patch);
    state.reports.clear();
    state.reportFor = null;
    const key = reportModel.currentReportKey();
    if (entry && key) state.reports.set(key, { key, tabId: 7, page, at: 1700, list: [], ...entry });
    coordinator.renderDock();
    return [state.dock.phase, state.dock.paused];
  };
  expect(dockOn('Quote')).toEqual(['ready', said]);
  expect(dockOn('Quote', { fields: 3, filled: 2, left: 1 })).toEqual(['needs', said]);
  expect(dockOn('Quote', { fields: 3, filled: 3, left: 0 })).toEqual(['ready-continue', said]);
  expect(
    dockOn(
      'Quote',
      { fields: 3, filled: 3, left: 0, held: 'check' },
      { switches: { ...switches, checkBeforeContinue: true } },
    ),
  ).toEqual(['check', said]);
  expect(dockOn('Quote', { fields: 3, filled: 1, stopped: true })).toEqual(['stopped-fill', said]);
  expect(dockOn('Quote', { error: 'Filling failed.' })).toEqual(['error', said]);
  expect(
    dockOn('Quote', null, {
      tab: { id: 7, url: GEICO_QUOTE, carrier: geico },
      tabSteps: new Map([[7, 'Payment Information']]),
    }),
  ).toEqual(['yours', said]);
  // Not where nothing fills, nor while a fill runs.
  expect(dockOn('Quote', null, { intake: null })).toEqual(['start', '']);
  expect(
    dockOn('Quote', null, { tab: { id: 7, url: 'https://news.example/', carrier: null } }),
  ).toEqual(['off', '']);
  expect(dockOn('Home')).toEqual(['portal', '']);
  const stopped = dockOn('Quote', null, {
    tab: { id: 7, url: GEICO_QUOTE, carrier: geico },
    stopScreens: new Map([
      [
        7,
        {
          name: Object.keys(geico.stopButtons ?? {}).find((k) => geico.stopButtons?.[k]?.stopped),
          page: '/quote',
        },
      ],
    ]),
  });
  expect(stopped).toEqual(['stopped', '']);
  const running = { run: 'r', tabId: 7, carrier, rows: [{ label: 'Gender' }], filled: 1 };
  expect(dockOn('Quote', null, { filling: true, fillingFor: running })).toEqual(['filling', '']);
  expect(dockOn('Quote', null, { filling: true, fillingFor: { ...running, tabId: 9 } })).toEqual([
    'elsewhere',
    '',
  ]);
  expect(dockOn('Quote', null, { filling: true }), 'a fill not shown yet').toEqual(['ready', '']);
  const { doneActions } = state;
  expect(
    dockOn('Print', { fields: 1, filled: 1, left: 0 }, { doneActions: new Set(['print']) }),
  ).toEqual(['finished', '']);
  state.doneActions = doneActions;
  // Nothing to pause with both switches off; nothing said once a Fill lifted it.
  expect(
    dockOn('Quote', null, { switches: { ...switches, autoPages: false, autoFollowUps: false } }),
  ).toEqual(['ready', '']);
  expect(dockOn('Quote', null, { switches: { ...switches, autoPages: false } })).toEqual([
    'ready',
    said,
  ]);
  expect(dockOn('Quote', null, { autoPaused: false })).toEqual(['ready', '']);
  // Drawn under the dock's word, and the agent's own Fill lifts it, on a tab a rater's logo opened
  // too (theirs to fill from then on).
  dockOn('Quote');
  await settle();
  const line = /** @type {HTMLElement} */ (document.getElementById('dock-paused'));
  expect([line.hidden, line.textContent]).toEqual([false, said]);
  state.portalTabs.set(7, pageUrl('Home'));
  const { fills } = fillsOn(chrome, { answer: () => report({ fields: 2 }) });
  await fill.fillPage({ auto: 'page' });
  expect([fills.length, state.autoPaused]).toEqual([0, true]);
  await fill.fillPage();
  expect([fills.length, state.autoPaused, state.portalTabs.has(7), state.dock.paused]).toEqual([
    1,
    false,
    false,
    '',
  ]);
  await settle();
  expect(line.hidden).toBe(true);
});

// W43-40: GEICO's Looks Good was never clicked on a list that needed a VIN or name read; the log
// says, in counts, what the list showed when it isn't read as complete.
test('a unit list not read as complete is said in counts in the usage log', async () => {
  const NOTE = 'list: 2 rows for 2 units, 1 shown, 0 saved by a fill';
  const run = async (list, unitForms = {}) => {
    const panel = await openPanel();
    const { state } = panel.core;
    setIntake(panel, {
      vehicles: [{ vin: '1FTBR3X80MKA12341' }, { vin: '1FTBR3X80MKA12342' }],
      trailers: [],
      drivers: [],
    });
    put(state, {
      active: { vehicles: 1, drivers: 0, trailers: 0 },
      unitForms: { vehicles: {}, drivers: {}, trailers: {}, ...unitForms },
      tabSteps: new Map([[7, 'Vehicles']]),
      switches: { autoAdvance: true, autoFollowUps: true, autoPages: true },
    });
    setTab(panel, { url: GEICO_QUOTE, carrier: geico });
    const logged = eventsLogged(panel);
    const { fills } = fillsOn(panel.chrome, {
      answer: () => report({ stepKey: 'Vehicles', advanceDue: 'none' }),
      kit: {
        step: () => 'Vehicles',
        unitFormsNow: () => [],
        unitList: (selector) => (/Vehicle/.test(selector) ? list : null),
      },
    });
    await fillBy(panel, 'fillPage');
    const advance = /** @type {{ text: string }} */ (fills[0].options.advance);
    const fillRun = logged.find((e) => e.type === 'fill_run');
    await closePanels();
    expect(fillRun, 'the fill is logged').toBeTruthy();
    return [
      advance.text.includes(geico.advance.listed),
      /** @type {string[]} */ (fillRun?.blockerList ?? []).filter((b) => b.startsWith('list:')),
    ];
  };
  expect(await run({ rows: 2, shown: [true, false] })).toEqual([false, [NOTE]]);
  expect(
    await run({ rows: 2, shown: [true, false] }, { vehicles: { B: 1 } }),
    'vehicle 2 saved by a fill',
  ).toEqual([true, []]);
  expect(await run({ rows: 1, shown: [true, false] }), 'a unit still to add: no word').toEqual([
    false,
    [],
  ]);
  // Logged with the fill's own blockers, nothing else added.
  const panel = await panelOf();
  const logged = eventsLogged(panel);
  panel.coordinator.logFill(
    {
      carrier: geico,
      intake: { record: {} },
      page: '/quote',
      view: 't1',
      run: 'r',
      settings: {},
      listNote: NOTE,
    },
    [/** @type {never} */ (report({ blockers: [], advanceDue: 'none' }))],
    [{ frameId: 0, result: { stepKey: 'Vehicles' } }],
    Date.now(),
  );
  const fillRun = logged.find((e) => e.type === 'fill_run');
  expect([fillRun?.blockerList, fillRun?.blockers, fillRun?.fields]).toEqual([
    [NOTE, 'continue: none to click'],
    1,
    0,
  ]);
});

// Audit 2026-11-07, LEARN-11: the fill's kept answers are logged once per usage session; a new
// quote's session starts again.
test('a fill logs its kept answers once per quote, and again for a new quote', async () => {
  const panel = await panelOf();
  const logged = eventsLogged(panel);
  panel.usageLog.startSession('intake-A');
  const fill = () =>
    panel.coordinator.logFill(
      {
        carrier: geico,
        intake: { record: {} },
        page: '/quote',
        view: 't1',
        run: 'r',
        settings: {},
      },
      [
        /** @type {never} */ (
          report({
            fields: 1,
            blockers: [],
            kept: [
              { label: 'Garaging ZIP', key: 'ref:GiveZip', controlKind: 'text', now: '20001' },
            ],
          })
        ),
      ],
      [{ frameId: 0, result: { stepKey: 'Vehicles' } }],
      Date.now(),
    );
  const kept = () => logged.filter((e) => e.result === 'kept').length;
  fill();
  fill();
  expect([kept(), logged.filter((e) => e.type === 'fill_run').length]).toEqual([1, 2]);
  panel.usageLog.startSession('intake-A');
  fill();
  expect(kept(), 'a new quote logs it again').toBe(2);
});

/** A follow-up fill on AmWINS held open by its page: `done` ends it, `progress` is what the page says of it meanwhile. */
async function runningFollowUp() {
  const panel = await openPanel();
  const { state } = panel.core;
  setIntake(panel, {});
  put(state, { view: 'page' });
  setTab(panel, { url: QUOTE_A, carrier: AMWINS });
  filledBefore(panel);
  const done = gate();
  const t = {
    panel,
    state,
    done,
    progress: /** @type {unknown} */ (null),
    reads: 0,
    atStart: /** @type {unknown} */ (null),
  };
  fillsOn(panel.chrome, {
    answer: () => done.promise,
    kit: {
      progress: () => {
        t.reads++;
        return t.progress;
      },
    },
  });
  // As it begins, before the kit is asked: what the dock says when the recorder is told to wait.
  panel.chrome.answer.tabMessage = (tabId, message) => {
    if (/** @type {{ cmd?: string }} */ (message)?.cmd === 'pause')
      t.atStart ??= { filling: state.filling, busy: state.dock?.busy, pending: state.autoPending };
  };
  await fillBy(panel, 'autoFill');
  return t;
}

// W43-42 (Progressive, 2026-10-22): a 29-second automatic follow-up fill showed no rows until it
// ended. An automatic fill is watched as the agent's is; its rows show from the first answer in.
test('an automatic fill lists its answers as they go in, from the first one', async () => {
  const { panel, state, done, ...t } = await runningFollowUp();
  const { run } = state.fillingFor;
  expect([state.fillingFor.auto, state.fillingFor.tabId, typeof run]).toEqual([true, 7, 'string']);
  // Nothing in yet: a quick follow-up isn't said as a fill.
  expect(state.dock.phase).not.toBe('filling');
  // The page is read every half second; the first answer in is listed, and the dock says the fill.
  const kit = {
    progress: () => {
      t.reads++;
      return { frame: 'f', list: 'f:1', since: 0, rows: [{ label: 'Gender', shown: 'Male' }] };
    },
  };
  fillsOn(panel.chrome, { kit });
  await tick(500);
  expect(state.fillingFor.run).toBe(run);
  expect(state.fillingFor.rows.map((r) => r.label)).toEqual(['Gender']);
  expect(state.fillingFor.shown, 'shown for its row, before it has gone on a while').toBeFalsy();
  expect(state.dock).toMatchObject({
    phase: 'filling',
    button: 'fill-stop',
    eyebrow: 'Filling · 1 in',
  });
  await settle();
  expect(document.getElementById('live')?.textContent).toContain('Gender');
  done.open(
    report({
      fields: 1,
      filled: [{ key: 'gender', path: 'drivers.0.gender', shown: 'Male', label: 'Gender' }],
    }),
  );
  await settle(40);
  expect(state.fillingFor).toBe(null);
  const { reads } = t;
  await tick(3000);
  expect([t.reads, reads > 0], 'the reading ends with the fill').toEqual([reads, true]);
});

// Audit 2026-11-07, FLOW-05: a quiet automatic follow-up (waiting on a helper, Recalculate or the
// premium, W43-42: 29 s) ran with no Stop under the last report's buttons, and a fill on another quote
// tab couldn't be stopped from the tab in front.
test('a fill running is said with its Stop: a quiet follow-up once it has gone on a while, one on another tab by its carrier', async () => {
  const panel = await openPanel();
  const {
    core: { state },
    coordinator,
  } = panel;
  setIntake(panel, {});
  const carrier = { id: 'geico', name: 'GEICO', advance: { text: 'Next' } };
  put(state, { view: 'page' });
  setTab(panel, { url: pageUrl('Quote'), carrier });
  const dock = (fillingFor) => {
    put(state, { filling: true, fillingFor });
    coordinator.renderDock();
    return state.dock;
  };
  // A quick follow-up with nothing in yet: the page's own word stays (its buttons held: busy).
  const quiet = {
    run: 'r',
    tabId: 7,
    carrier,
    auto: true,
    rows: [],
    filled: 0,
    started: Date.now(),
    phase: { name: 'premium' },
  };
  expect(dock(quiet)).toMatchObject({ phase: 'ready', busy: true });
  // Gone on a while (watchFill marks it `shown`): the fill, with Stop and what it waits on.
  expect(dock({ ...quiet, shown: true })).toMatchObject({
    phase: 'filling',
    title: 'Waiting for the premium…',
    button: 'fill-stop',
    label: 'Stop',
    disabled: false,
  });
  // On another tab than the one in front, a rater's or not: named, with Stop.
  const other = { run: 'r', tabId: 9, carrier, rows: [{ label: 'Gender' }], filled: 1 };
  expect(dock(other)).toMatchObject({
    phase: 'elsewhere',
    eyebrow: 'Filling · 1 in',
    title: 'Filling your other GEICO tab',
    button: 'fill-stop',
    label: 'Stop',
  });
  state.tab = { id: 3, url: 'https://news.example/', carrier: null };
  expect(dock(other).phase).toBe('elsewhere');
  expect(dock({ ...other, stopping: true })).toMatchObject({
    eyebrow: 'Stopping',
    label: 'Stopping…',
    disabled: true,
  });
});

test('watchFill says a quiet automatic fill as one once it has gone on QUIET_MS, and autoFill holds the dock from its start', async () => {
  const { panel, state, done, atStart } = await runningFollowUp();
  expect(panel.live.QUIET_MS).toBe(1500);
  // From its start, before the kit is asked: filling, its follow-up no longer waiting, the dock's buttons held.
  expect(atStart).toEqual({ filling: true, busy: true, pending: false });
  const { started, auto } = state.fillingFor;
  expect([auto, Number.isInteger(started), Date.now() - started < 1000]).toEqual([
    true,
    true,
    true,
  ]);
  // (fillBy's clock: the follow-up's wait, 650 ms, of which the fill has run under 100 ms.)
  await tick(started + 1000 - Date.now());
  expect([!!state.fillingFor.shown, state.dock.phase === 'filling']).toEqual([false, false]);
  await tick(started + 2000 - Date.now());
  expect([state.fillingFor.shown, state.dock.phase, state.dock.button], 'said, and drawn').toEqual([
    true,
    'filling',
    'fill-stop',
  ]);
  done.open(report({ fields: 1 }));
  await settle(40);
  expect([state.filling, state.dock.busy]).toEqual([false, false]);
});

test('the business profile is logged on load, after a correction settles, and on opening, only when it changed', async () => {
  const record = () => ({
    applicant: { name: 'Sample Co' },
    garaging: { state: 'TX' },
    operations: { businessClass: 'Freight Hauler' },
    drivers: [],
    vehicles: [],
    trailers: [],
    coverage: {},
  });
  const panel = await openPanel();
  const {
    chrome,
    core: { state },
    intake,
    record: view,
    pdfView,
    usageLog,
  } = panel;
  const logged = eventsLogged(panel);
  const profiles = () =>
    logged
      .filter((e) => e.type === 'intake_profile')
      .map((e) => /** @type {{ state: string }} */ (e.business).state);
  setIntake(panel, record(), 'intake-1');
  expect(intake.logProfile()).toBe(true);
  expect(profiles()).toEqual(['TX']);
  expect(intake.logProfile(), 'the same profile again is not logged').toBe(false);
  // A correction waits for the agent to finish: 15 s after the last one, then saved with the intake.
  await view.agentEdit('garaging.state', 'OK', 'text');
  await tick(10_000);
  await view.agentEdit('garaging.state', 'KS', 'text');
  await tick(14_900);
  expect(profiles()).toEqual(['TX']);
  const saved = writesOf(panel, 'intake');
  await tick(200);
  expect(profiles()).toEqual(['TX', 'KS']);
  expect(saved.count).toBe(1);
  expect(chrome.api.storage.session.data.get('intake')).toMatchObject({
    profileLogged: state.intake.profileLogged,
  });
  // No quote session, nothing logged.
  const session = usageLog.currentSession();
  usageLog.restoreSession(null);
  state.intake.record.garaging.state = 'MO';
  expect(intake.logProfile()).toBe(false);
  usageLog.restoreSession(session);
  // One still waiting stays with its own quote: logged before the intake is replaced, and the new
  // intake's own after its settings.
  const types = () =>
    logged
      .map((e) =>
        e.type === 'intake_closed'
          ? `closed: ${e.reason}`
          : e.type === 'intake_profile'
            ? `profile: ${/** @type {{ state: string }} */ (e.business).state}`
            : e.type,
      )
      .filter((t) =>
        /^(closed|profile)|intake_loaded|agent_settings/.test(/** @type {string} */ (t)),
      );
  await view.agentEdit('garaging.state', 'AR', 'text');
  logged.length = 0;
  await intake.loadFile(await pdfFile());
  await settle(20);
  const own = `profile: ${state.intake.record.garaging.state}`;
  expect(types()).toEqual([
    'profile: AR',
    'closed: replaced',
    'intake_loaded',
    'agent_settings',
    own,
  ]);
  // And before it is cleared.
  await view.agentEdit('garaging.state', 'LA', 'text');
  logged.length = 0;
  await pdfView.clearClient();
  expect(types()).toEqual(['profile: LA', 'closed: cleared']);
  await tick(20_000);
  expect(types(), 'no wait outlives its quote').toEqual(['profile: LA', 'closed: cleared']);
  await closePanels();
  // The panel opened on a saved intake: its profile is logged beside its settings (which are read from
  // storage first), and saved with it, once.
  const kept = makeChrome();
  kept.api.storage.session.data.set('intake', {
    intakeId: 'intake-1',
    record: record(),
    warnings: [],
    done: [],
    stats: { filled: 4 },
    fileName: 'sample.pdf',
  });
  kept.api.storage.session.data.set('session', { id: 's1', intakeId: 'intake-1' });
  for (const first of [true, false]) {
    logged.length = 0;
    await openPanel({
      chrome: kept,
      loaded: (p) => {
        p.usageLog.onLogged((events) =>
          logged.push(...events.map((e) => /** @type {Record<string, unknown>} */ (e))),
        );
      },
    });
    expect(types()).toEqual(first ? ['profile: TX', 'agent_settings'] : ['agent_settings']);
    expect(kept.api.storage.session.data.get('intake')).toHaveProperty('profileLogged');
    await closePanels();
  }
});
