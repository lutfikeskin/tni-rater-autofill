import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { humanize, oneLine } from '../../src/kit/text.js';

const source = {
  progressive: 'progressive/progressive_FL_expediter_van.json',
  geico: 'geico/quote.html',
  amwins: 'amwins/application.html',
};

export const readerName = {
  progressive: 'Progressive · ExtJS layout',
  geico: 'GEICO · Shadow DOM',
  amwins: 'AmWINS · HTML form',
};

const text = (el) => oneLine(el?.textContent ?? '');
function single(list) {
  if (list.length !== 1) throw new Error(list.length ? 'Ambiguous control' : 'Control not found');
  return list[0];
}

// A saved tab or template represents the active step, even when another tab was open at capture.
function available(el, stepRoot) {
  for (let node = el; node && node !== stepRoot; node = node.parentElement) {
    if (
      node.matches('[hidden], [disabled], [inert], [aria-hidden="true"], [aria-disabled="true"]') ||
      node.style.display === 'none' ||
      node.style.visibility === 'hidden'
    )
      throw new Error('Unavailable control');
  }
  return el;
}

function progressive(layout, step, id) {
  const field = single(layout.pages[step].fields.filter((f) => f.ref === id));
  if (field.hidden || field.disabled) throw new Error('Unavailable control');
  const kind = { radio: 'radio', combo: 'select' }[field.kind];
  return { ref: field.ref, label: field.caption, kind, options: field.opts };
}

// The saved GEICO fixture serializes open shadow roots as declarative templates.
// Read the slots and their assigned labels without executing page scripts.
function geico(document, step, id) {
  const root = single(document.querySelectorAll('template[data-step="' + step + '"]')).content;
  const group = single(
    [...root.querySelectorAll('gds-radio-button-group')].filter(
      (el) => el.id.replace(/^Id_/, '').replace(/_\d+$/, '') === id,
    ),
  );
  const shadow = (el) => single(el.querySelectorAll(':scope > template[shadowrootmode="open"]')).content;
  const groupContent = shadow(group);
  available(single(groupContent.querySelectorAll('slot[name="legend"]')), groupContent);
  available(single(groupContent.querySelectorAll('slot#items-slot')), groupContent);
  const options = [...group.querySelectorAll(':scope > gds-radio-button')].map((button) => {
    const content = shadow(button);
    available(single(content.querySelectorAll('input[type="radio"]')), content);
    available(single(content.querySelectorAll('slot[name="label"]')), content);
    return text(available(single(button.querySelectorAll(':scope > [slot="label"]')), root));
  });
  return {
    ref: id,
    label: text(available(single(group.querySelectorAll(':scope > [slot="legend"]')), root)),
    kind: 'radio',
    options,
  };
}

function amwins(document, step, id) {
  const root = single(document.querySelectorAll('.form-tab[data-title="' + step + '"]'));
  const table = single(root.querySelectorAll('table.radio-control[app-id="' + id + '"]'));
  const inputs = [...table.querySelectorAll('input[type="radio"]')];
  const options = inputs.map((input) => {
    if (input.name !== id) throw new Error('Unexpected radio group');
    available(input, root);
    return text(available(single(input.labels), root));
  });
  const label = single(table.closest('.row').querySelectorAll(':scope > label'));
  return { hint: humanize(id), label: text(available(label, root)), kind: 'radio', options };
}

const readers = { progressive, geico, amwins };
export function parseFixture(carrier, data) {
  return carrier === 'progressive' ? JSON.parse(data) : new JSDOM(data).window.document;
}

export function readQuestion(carrier, document, step, item) {
  try {
    const control = readers[carrier](document, step, item.id);
    if (
      !control.kind ||
      !control.label ||
      !Array.isArray(control.options) ||
      control.options.length < 2 ||
      new Set(control.options).size !== control.options.length ||
      !control.options.every((x) => typeof x === 'string' && x.trim())
    )
      throw new Error('Invalid choices');
    return { ...item, ...control };
  } catch {
    return {
      ...item,
      label: humanize(item.id),
      options: [],
      extractionError: 'Missing, ambiguous or unsupported control in the saved page',
    };
  }
}

export function readPages(scenarios) {
  const fixtures = new Map();
  return scenarios.map((p) => {
    if (!fixtures.has(p.carrier)) {
      const file = new URL('../../test/fixtures/' + source[p.carrier], import.meta.url);
      try {
        fixtures.set(p.carrier, parseFixture(p.carrier, readFileSync(file, 'utf8')));
      } catch {
        fixtures.set(p.carrier, null);
      }
    }
    const fixture = fixtures.get(p.carrier);
    return {
      ...p,
      reader: readerName[p.carrier],
      fixture: source[p.carrier],
      questions: p.questions.map((q) => readQuestion(p.carrier, fixture, p.page, q)),
    };
  });
}
