import {
  parse,
  serialize,
  inner,
  attr,
  setAttr,
  delAttr,
  checkRadio,
  classes,
  els,
  find,
  kids,
  textOf,
  oneLine,
  esc,
} from './html.mjs';
import { stemOf, formOf } from './fields.mjs';
import { FAKE, learn } from './privacy.mjs';
import { hiddenByAncestor, scrubPage, restList } from './scrub.mjs';
import {
  captureControls,
  markupKit,
  freshNumber,
  synthesizeView,
  placeholderView,
} from './views.mjs';
import {
  FIXTURE_CSS,
  VIEWS,
  VARIANTS,
  ALSO_HARVEST,
  INTERCHANGE_SAVE,
  INTERCHANGE_STEMS,
} from './pages.mjs';
import fs from 'node:fs';
import path from 'node:path';
function readPages(rawDir) {
  const ne = (f) => {
    const p = path.join(rawDir, 'NE-no-dot', f);
    if (!fs.existsSync(p)) throw new Error(`missing raw page: NE-no-dot/${f}`);
    return fs.readFileSync(p, 'utf8');
  };
  const sources = {};
  for (const [id, file] of VIEWS) if (file.endsWith('.html')) sources[id] = ne(file);
  for (const [k, file] of Object.entries(VARIANTS)) sources[k] = ne(file);
  const extraRaw = ALSO_HARVEST.filter((f) => fs.existsSync(path.join(rawDir, 'NE-no-dot', f))).map(
    ne,
  );
  const trees = Object.fromEntries(Object.entries(sources).map(([k, s]) => [k, parse(s)]));
  const state = learn([...Object.values(trees), ...extraRaw.map((s) => parse(s))]);
  // pages.md (the handoff's own list of sensitive values), when present, joins the refusal list.
  const pagesMd = path.join(rawDir, 'claude-handoff/pages.md');
  if (fs.existsSync(pagesMd)) {
    const md = fs.readFileSync(pagesMd, 'utf8');
    const at = md.indexOf('## Client-identifying and sensitive values');
    for (const line of at < 0 ? [] : md.slice(at).split('\n')) {
      const cells = line.split('|').map((c) => c.trim());
      if (
        cells.length < 8 ||
        cells[1] === 'Category' ||
        /^-+$/.test(cells[1]) ||
        /^(rating context|dates)/i.test(cells[1])
      )
        continue;
      if (!/not reproduced|^\(kept\)$|^<\d+ chars/.test(cells[3]) && cells[3].length >= 3) {
        const v = oneLine(cells[3].replace(/`/g, ''));
        if (!state.secrets.has(v)) state.secrets.set(v, 'pages.md');
      }
    }
  }
  // The make whose model list Vehicles.html holds: the list stays only when it is the fake vehicle's make.
  const make = find(trees['vehicle-form'], (n) =>
    /^select2-Id_GiveMake_/.test(attr(n, 'id') ?? ''),
  );
  const savedMake = make ? oneLine(textOf(make)) : '';

  const reports = {};
  for (const [k, tree] of Object.entries(trees)) {
    reports[k] = scrubPage(tree, state, {
      answers: k.startsWith('quote') ? 'keep' : 'reset',
      keepValues: k === 'business-class' ? ['GiveInitialZipCode'] : [],
    });
  }
  restList(trees['driver-list']);
  restList(trees['vehicle-list']);
  // The trailer form was saved with its "discard changes?" confirmation open: it starts closed.
  for (const n of els(trees['trailer-form']))
    if (classes(n).includes('modal')) {
      setAttr(
        n,
        'class',
        classes(n)
          .filter((c) => !/^modal--(show|animate)$/.test(c))
          .join(' '),
      );
      const s = (attr(n, 'style') ?? '').replace(/display:\s*block;?/, '').trim();
      if (s) setAttr(n, 'style', s);
      else delAttr(n, 'style');
    }
  const model = find(
    trees['vehicle-form'],
    (n) => n.name === 'select' && stemOf(attr(n, 'id')) === 'GiveModel',
  );
  if (savedMake.toUpperCase() === FAKE.vehicle.make)
    setAttr(model, 'data-mock-make', FAKE.vehicle.make);
  else {
    model.children = model.children.filter(
      (o) => o.type !== 'el' || attr(o, 'value') === '' || /vehicle not listed/i.test(textOf(o)),
    );
  }
  const forms = Object.fromEntries(Object.entries(trees).map(([k, t]) => [k, formOf(t)]));
  for (const [k, f] of Object.entries(forms))
    if (!f) throw new Error(`${k}: no form#salesForm in the saved page`);
  return { trees, state, reports, savedMake, forms };
}

function prepareForms(forms, rawDir, state, reports) {
  const block = (k, i) => kids(forms[k])[i - 1];
  const slot = (n, name) => {
    if (!n) throw new Error(`fixture slot ${name}: not where the saves put it`);
    setAttr(n, 'data-mock-slot', name);
    return n;
  };
  const blockOf = (k, pred) => {
    const n = find(forms[k], pred);
    let p = n;
    while (p && p.parent !== forms[k]) p = p.parent;
    return p;
  };
  const byStem = (stem) => (n) => stemOf(attr(n, 'id') || attr(n, 'name')) === stem;

  // Where answers draw things (positions from the saves and captures; GEICO's ids change every render).
  slot(block('business-class', 5), 'usdot-number'); // FL 001: #salesForm > div:nth-of-type(5) > div > input
  slot(blockOf('business-class', byStem('GiveExtendUsDotVerifyBusinessAddress')), 'usdot-verify');
  slot(block('business-info', 7), 'insurer-years'); // filled on the insured save (…InfoAlt): FL 039 -> 040
  slot(block('business-info', 8), 'insurer-limits');
  slot(block('business-info', 26), 'add-filings'); // FL 038: div:nth-of-type(26) > fieldset > div > div > input
  const quoteBlocks = kids(forms.quote);
  slot(
    blockOf('quote', (n) => /^Id_PolicyTermSliderCollect_/.test(attr(n, 'id') ?? '')),
    'term',
  );
  slot(quoteBlocks[3], 'stale-card');
  slot(
    blockOf(
      'quote',
      (n) =>
        n.name === 'gds-radio-button-group' &&
        stemOf(attr(n, 'id')) === 'GivePayPlanV2' &&
        !hiddenByAncestor(n),
    ),
    'pay',
  );
  slot(
    blockOf('quote', (n) => classes(n).includes('font--center') && /pay in full/i.test(textOf(n))),
    'pay-in-full',
  );
  const footers = quoteBlocks.filter((b) => find(b, (n) => n.name === 'gds-sticky-bar'));
  slot(
    footers.find((b) => !classes(b).includes('hide')),
    'rated',
  );
  slot(
    footers.find((b) => classes(b).includes('hide')),
    'recalc',
  );
  const panel = (k, re) => find(forms[k], (n) => n.name === 'li' && re.test(attr(n, 'id') ?? ''));
  const cargo = /^Id_MtcCoverageQuestionsComboActivityData_/;
  const liability = /^Id_MotorTruckGeneralLiabilityEligibilityComboActivityData_/;
  const limit = (source, id) => kids(panel(source, id))[2];
  slot(limit('quote', cargo), 'mtc-limit');
  slot(limit('quote', liability), 'gl-limit');

  // Fragments: the parts an answer draws, from the save that shows them.
  const frags = {};
  frags['insurer-years'] = inner(block('abiInsured', 7));
  frags['insurer-limits'] = inner(block('abiInsured', 8));
  frags['stale-card'] = inner(kids(forms.quoteStale)[3]);
  const staleSelect = (suffix) =>
    find(
      forms.quoteStale,
      (n) => n.name === 'select' && new RegExp(`_${suffix}$`).test(attr(n, 'id') ?? ''),
    );
  const options = ['COLL', 'Rental', 'ERS'];
  for (const suffix of options) frags[`options-${suffix}`] = inner(staleSelect(suffix));
  frags['mtc-limit'] = inner(limit('quoteCargo', cargo));
  frags['gl-limit'] = inner(limit('quoteGl', liability));
  // Check the cards before the option lists, retaining the first error reported.
  const cards = ['insurer-years', 'insurer-limits', 'stale-card', 'mtc-limit', 'gl-limit'];
  for (const k of [...cards, ...options.map((suffix) => `options-${suffix}`)]) {
    if (!frags[k].trim()) throw new Error(`fragment ${k} is empty in its save`);
  }
  // The Trailer Interchange card (INTERCHANGE_SAVE): learned and scrubbed on its own (the NE pages'
  // fakes and premiums stay as they were), its values joining the refusal list.
  const tiFile = path.join(rawDir, INTERCHANGE_SAVE);
  if (!fs.existsSync(tiFile)) throw new Error(`missing raw page: ${INTERCHANGE_SAVE}`);
  const tiTree = parse(fs.readFileSync(tiFile, 'utf8'));
  const tiState = learn([tiTree]);
  for (const [v, cat] of tiState.secrets)
    if (!state.secrets.has(v)) state.secrets.set(v, `${cat} (${INTERCHANGE_SAVE})`);
  reports.quoteInterchange = scrubPage(tiTree, tiState, { answers: 'keep' });
  const tiCard = find(
    formOf(tiTree),
    (n) =>
      n.name === 'li' &&
      /^Id_TrailerInterchangeQuestionsComboActivityData_/.test(attr(n, 'id') ?? '') &&
      !!find(n, (x) => stemOf(attr(x, 'id')) === INTERCHANGE_STEMS[0]),
  );
  if (!tiCard) throw new Error(`${INTERCHANGE_SAVE}: no Trailer Interchange card`);
  for (const n of els(tiCard)) {
    const stem = stemOf(attr(n, 'id'));
    if (n.name === 'gds-radio-button-group' && INTERCHANGE_STEMS.includes(stem)) {
      const opts = kids(n).filter((c) => c.name === 'gds-radio-button');
      const first = stem === INTERCHANGE_STEMS[0];
      for (const o of opts) checkRadio(o, first && attr(o, 'value') === 'No');
      setAttr(
        n,
        'active-index',
        first ? String(opts.findIndex((o) => attr(o, 'value') === 'No')) : '-1',
      );
      if (!first) setAttr(n.parent, 'class', ' hide');
    }
    if (n.name === 'select' && INTERCHANGE_STEMS.includes(stem)) {
      for (const o of kids(n)) delAttr(o, 'selected');
      const field = n.parent?.parent;
      if (field)
        setAttr(field, 'class', [...classes(field).filter((c) => c !== 'hide'), 'hide'].join(' '));
    }
  }
  const tiLimit = kids(tiCard).find((c) => classes(c).includes('coverage-form-field-wrapper'));
  if (!tiLimit || !find(tiLimit, (n) => n.name === 'select'))
    throw new Error(`${INTERCHANGE_SAVE}: no Trailer Interchange limit list`);
  frags['ti-limit'] = inner(tiLimit);
  tiLimit.children = [];
  slot(tiLimit, 'ti-limit');
  const nonOwned = panel('quote', /^Id_TrailerInterchangeQuestionsComboActivityData_/);
  nonOwned.parent.children.splice(nonOwned.parent.children.indexOf(nonOwned) + 1, 0, tiCard);
  tiCard.parent = nonOwned.parent;
  return frags;
}

function capturedViews(forms, frags, fl, flAll, readCapture) {
  // FL 001: the USDOT number box, a light-DOM tel input labelled by its aria-label.
  const dot = fl('001').controls.find(
    (c) => stemOf(c.name || c.id) === 'GiveDepartmentOfTransportationNumber',
  );
  const dotId = `Id_GiveDepartmentOfTransportationNumber_${freshNumber()}`;
  frags['usdot-number'] =
    `<div data-mock-inferred="drawn from FL capture 001 (path, type, label); never saved as HTML"><input type="${esc(dot.type)}" id="${dotId}" name="${dotId}" aria-label="${esc(dot.label)}" autocomplete="off" aria-invalid="false"></div>`;
  // FL 038: three filing boxes sharing one name, the box in the id.
  const filings = fl('038').controls.filter((c) => stemOf(c.name) === 'AddFilings');
  const fn = freshNumber();
  frags['add-filings'] =
    `<fieldset data-mock-inferred="drawn from FL capture 038 (ids, name, labels, path); never saved as HTML"><div>${filings
      .map((c) => {
        const box = String(c.id).match(/-([A-Za-z0-9]+)$/)[1];
        return `<div><input type="checkbox" id="checkbox-Id_AddFilings_${fn}-${box}" name="Id_AddFilings_${fn}" value="${box}"><label for="checkbox-Id_AddFilings_${fn}-${box}">${esc(c.label)}</label></div>`;
      })
      .join('')}</div></fieldset>`;
  // The vehicle type list: never saved with its options (GEICO draws it after the vehicle is known); the
  // FL captures hold it (its order changes per VIN: the first full list is used). Trailers: the FL trailer
  // form's list as a developer recording saved it (2026-11-09), GEICO's own names, no client data.
  const typeList =
    flAll
      .map(readCapture)
      .flatMap((fr) => fr.controls)
      .find(
        (c) => stemOf(c.name || c.id) === 'GiveOtherVehicleType' && (c.options ?? []).length > 10,
      )?.options ?? [];
  if (typeList.some((o) => /\[client\]/.test(o)))
    throw new Error('the vehicle type list holds a redacted value');
  const optionsHtml = (list) =>
    list
      .map((o, i) =>
        i === 0 && /^please select$/i.test(o)
          ? ''
          : `<option code="${esc(o)}" value="${esc(o)}">${esc(o)}</option>`,
      )
      .join('');
  frags['vehicle-types'] = optionsHtml(typeList);
  frags['trailer-types'] = optionsHtml([
    'Please Select',
    'Dry Freight Trailer',
    'Flatbed Trailer',
    'Utility Trailer > 12 ft.',
    'Utility Trailer <= 12 ft.',
    'Dump Body Trailer',
    'Auto Hauling Trailer',
    'Bulk Commodity Trailer',
    'Concession Trailer',
    'Gooseneck Trailer',
    'Horse Trailer (1-2 stalls)',
    'Livestock Trailer',
    'Logging Trailer',
    'Lowboy Trailer',
    'Pole Trailer',
    'Rag Top Trailer',
    'Refrigerated Dry Freight Trailer',
    'Tank Trailer',
    'Tilt Trailer',
    'Travel Trailer',
  ]);

  // Synthesized views.
  const kit = markupKit(forms);
  const synth = {
    'business-owner': synthesizeView(kit, [fl('004'), fl('005')], {
      actions: 'BusinessOwnerInfoComboActivityDataActions',
      extra: {
        // Search boxes are not captured (type=search is skipped): the gap between Email (15) and Unit (17).
        16: {
          kind: 'street',
          label: 'Street address (label not captured)',
          inferred:
            "position from the gap between captured questions; GEICO's label was never captured",
        },
        // The radio's path stops at its shadow root: after Marital Status (12), in the first free slot.
        13: {
          ...captureControls([fl('004')]).get('GiveOwnerActiveDriverStatusYesNo'),
          inferred:
            'position unknown (the capture path stops at the shadow root); legend from NE Add Driver (same stem)',
        },
      },
    }),
    'owner-verification': synthesizeView(kit, [fl('007')], {
      actions: 'OwnerVerificationComboActivityDataActions',
    }),
  };
  for (const [id, file, step] of VIEWS)
    if (file === 'placeholder') synth[id] = placeholderView(kit, step);

  return synth;
}

function renderFixture(shell, forms, synth, frags) {
  // The page: the scrubbed Business Class shell (summary panel, progress bar, loaders, an empty form);
  // the progress labels (a link for a finished step, a span for the others) are drawn by mock.js.

  const shellForm = forms['business-class'];
  const views = {};
  for (const [id] of VIEWS) views[id] = synth[id] ?? inner(forms[id]);
  shellForm.children = [];
  for (const n of els(shell))
    if (n.name === 'gds-progress-bar') n.children = n.children.filter((c) => c.name === 'template');
  const head = find(shell, (n) => n.name === 'head');
  let title = find(shell, (n) => n.name === 'title');
  if (!title) {
    title = { type: 'el', name: 'title', attrs: [], children: [] };
    head.children.push(title);
  }
  title.children = [{ type: 'text', v: 'GEICO Business Class &amp; USDOT', parent: title }];
  head.children.unshift({ type: 'raw', v: '<meta charset="utf-8">' });
  head.children.push({
    type: 'raw',
    v: `<style id="geico-fixture-css">\n${FIXTURE_CSS}\n</style>`,
  });
  const body = find(shell, (n) => n.name === 'body');
  for (const [id, , step] of VIEWS)
    body.children.push({
      type: 'raw',
      v: `\n<template id="view-${id}" data-step="${esc(step)}">${views[id]}</template>`,
    });
  for (const [id, html] of Object.entries(frags))
    body.children.push({ type: 'raw', v: `\n<template id="frag-${id}">${html}</template>` });
  body.children.push({ type: 'raw', v: '\n<script src="mock.js"></script>\n' });
  const doc = serialize(shell).replace(/^\s+/, '');
  const html = `<!doctype html>\n<!-- GEICO commercial auto quote (/quote), every step one view: built by scripts/geico-fixture.mjs from the NE pages saved 2026-10-20 and the FL captures; client, agent and session values replaced; played by mock.js. -->\n${doc}`;
  const stems = Object.fromEntries(
    Object.entries(views).map(([id, h]) => [
      id,
      [
        ...new Set(
          [...h.matchAll(/\b(?:id|name)="Id_([A-Za-z][A-Za-z0-9]*)_(?:Applicant_)?\d+/g)].map(
            (m) => m[1],
          ),
        ),
      ].length,
    ]),
  );
  return {
    html,
    stems,
  };
}

export function build(rawDir) {
  const folder = path.join(rawDir, 'json_layouts_FL_DOT');
  const readCapture = (file) =>
    JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8')).frames[0];
  const fl = (n) => readCapture(`capture-geico-unnamed-f519-${n}-quote.json`);
  const flAll = fs
    .readdirSync(folder)
    .filter((f) => /^capture-geico-.*\.json$/.test(f))
    .sort();

  const { trees, forms, state, reports, savedMake } = readPages(rawDir);
  const frags = prepareForms(forms, rawDir, state, reports);
  const synth = capturedViews(forms, frags, fl, flAll, readCapture);
  const { html, stems } = renderFixture(trees['business-class'], forms, synth, frags);
  return {
    html,
    state,
    reports,
    stems,
    frags: Object.keys(frags),
    savedMake: savedMake.toUpperCase() === FAKE.vehicle.make,
  };
}
