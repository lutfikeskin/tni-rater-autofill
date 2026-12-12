import { serialize, attr, find, textOf, oneLine, esc } from './html.mjs';
import { stemOf } from './fields.mjs';
import { FAKE } from './privacy.mjs';
// ---------------------------------------------------------------------------------------------------
// 3. Views GEICO never saved as HTML, drawn from the FL captures (which questions, kinds, labels, options,
// #salesForm positions; no values) with the markup GEICO uses for the same kind on the scrubbed NE pages.
// What the captures cannot show is marked data-mock-inferred.
export function markupKit(scrubbed) {
  const container = (tree, test) => {
    const n = find(tree, test);
    if (!n) throw new Error('markup template not found');
    let p = n;
    while (p.parent && attr(p.parent, 'id') !== 'salesForm') p = p.parent;
    return serialize(p);
  };
  const addDriver = scrubbed['add-driver'],
    vehicles = scrubbed['vehicle-form'],
    bc = scrubbed['business-class'];
  return {
    text: container(
      addDriver,
      (n) => n.name === 'input' && stemOf(attr(n, 'name')) === 'GiveFirstName',
    ),
    date: container(
      addDriver,
      (n) => n.name === 'input' && stemOf(attr(n, 'name')) === 'GiveDateOfBirth',
    ),
    select: container(vehicles, (n) => n.name === 'select' && stemOf(attr(n, 'id')) === 'GiveCity'),
    radio: container(
      addDriver,
      (n) =>
        n.name === 'gds-radio-button-group' &&
        stemOf(attr(n, 'id')) === 'GiveOwnerActiveDriverStatusYesNo',
    ),
    street: container(
      vehicles,
      (n) => n.name === 'input' && stemOf(attr(n, 'name')) === 'GiveStreet',
    ),
    next: container(bc, (n) => n.name === 'gds-button' && oneLine(textOf(n)) === 'Next'),
  };
}
const FROM = {
  text: 'GiveFirstName',
  date: 'GiveDateOfBirth',
  select: 'GiveCity',
  radio: 'GiveOwnerActiveDriverStatusYesNo',
  street: 'GiveStreet',
};
let renderSeed = 40000;
export const freshNumber = () => String(((renderSeed += 41) % 90000) + 10000);
const freshHex = () => (renderSeed * 7919).toString(16).padStart(32, '0').slice(-32);
function drawQuestion(
  kit,
  kind,
  stem,
  label,
  { options = [], type = null, description = null, masked = false } = {},
) {
  const n = freshNumber();
  let h = kit[kind]
    .replace(new RegExp(`Id_${FROM[kind]}_\\d{5}`, 'g'), `Id_${stem}_${n}`)
    .replace(/id="Id_[0-9a-f]{32}"/, `id="Id_${freshHex()}"`);
  if (kind === 'radio')
    return h
      .replace(/<div class="\s*hide">/, '<div class="">')
      .replace(/ checked=""/g, '')
      .replace(/active-index="-?\d+"/, 'active-index="-1"');
  h = h.replace(
    /(<gds-label-legend[^>]*>(?:<template[\s\S]*?<\/template>)?<span>)[^<]*(<\/span>)/,
    `$1${esc(label)}$2`,
  );
  h = h.replace(/aria-label="[^"]*"/, kind === 'date' ? '' : `aria-label="${esc(label)}"`);
  if (description)
    h = h.replace(
      /(<gds-label-legend[^>]*>(?:<template[\s\S]*?<\/template>)?<span>[^<]*<\/span>)/,
      `$1<span slot="description"><span>${esc(description)}</span></span>`,
    );
  if (type) h = h.replace(/(<input[^>]*?) type="text"/, `$1 type="${type}"`);
  // GEICO's masked boxes (VIN, SSN) carry the mask in the name: Id_<Stem>_<n>maskedField.
  if (masked)
    h = h.replace(new RegExp(`name="Id_${stem}_(\\d+)"`), `name="Id_${stem}_$1maskedField"`);
  if (kind === 'select') {
    const opts = options
      .map((o, i) => {
        if (i === 0 && /^please select$/i.test(o)) {
          return `<option value="" readonly="" hidden="">${esc(o)}</option>`;
        }
        const value = esc(o === '[client]' ? FAKE.city : o);
        return `<option value="${value}">${value}</option>`;
      })
      .join('');
    h = h.replace(/(<select[^>]*>)[\s\S]*?(<\/select>)/, `$1${opts}$2`);
  }
  return h.replace(/(<input[^>]*?) value="[^"]*"/g, '$1');
}
const capturePos = (sel) =>
  Number(String(sel).match(/^(?:#salesForm > )?div:nth-of-type\((\d+)\)/)?.[1] ?? NaN);
export function captureControls(caps) {
  const out = new Map();
  for (const cap of caps)
    for (const c of cap.controls) {
      const stem = stemOf(c.name || c.id);
      if (!stem || out.has(stem)) continue;
      if (/\[client\]|data-qm-encrypt/.test(c.label ?? ''))
        throw new Error(`${stem}: a capture label holds a redacted client value; draw it by hand`);
      out.set(stem, {
        stem,
        kind: c.kind,
        type: c.type,
        label: oneLine(c.label),
        options: c.options ?? [],
        at: capturePos(c.selector),
        masked: /maskedField$/.test(c.name ?? ''),
      });
    }
  return out;
}
export function synthesizeView(kit, caps, { extra = {}, actions }) {
  const slots = new Map();
  for (const c of captureControls(caps).values()) if (Number.isFinite(c.at)) slots.set(c.at, c);
  for (const [at, c] of Object.entries(extra)) slots.set(Number(at), c);
  const parts = [];
  for (let i = 1; i <= Math.max(...slots.keys()); i++) {
    const c = slots.get(i);
    if (!c) {
      parts.push(
        `<div id="Id_${freshHex()}" data-mock-inferred="wrapper without a control"></div>`,
      );
      continue;
    }
    let h;
    if (c.kind === 'street') h = drawQuestion(kit, 'street', 'GiveStreet', c.label);
    else if (c.kind === 'radio') h = drawQuestion(kit, 'radio', c.stem, c.label);
    else if (c.kind === 'select')
      h = drawQuestion(kit, 'select', c.stem, c.label, { options: c.options });
    else if (/date of birth|coverage start date/i.test(c.label)) {
      const [first, ...rest] = c.label.split(/(?<=Date) /);
      h = drawQuestion(kit, 'date', c.stem, first, { description: rest.join(' ') || null });
    } else
      h = drawQuestion(kit, 'text', c.stem, c.label, {
        type: c.type === 'tel' ? 'tel' : null,
        masked: c.masked,
      });
    if (c.kind === 'street')
      h = h.replace(
        /(<gds-label-legend[^>]*>(?:<template[\s\S]*?<\/template>)?<span>)[^<]*(<\/span>)/,
        `$1${esc(c.label)}$2`,
      );
    if (c.inferred) h = h.replace(/^<div /, `<div data-mock-inferred="${esc(c.inferred)}" `);
    parts.push(h);
  }
  return (
    parts.join('') +
    kit.next.replace(/Id_[A-Za-z]+ComboActivityDataActions_\d+/, `Id_${actions}_${freshNumber()}`)
  );
}

// Stop steps were never captured: a placeholder view per step, so the stop is provable (mock.js records
// any click or fill there). Nothing on them is GEICO's markup.
export function placeholderView(kit, step) {
  const h = drawQuestion(
    kit,
    'text',
    'MockPlaceholderQuestion',
    `${step}: placeholder question (this step was never captured)`,
  );
  const button = (text) =>
    kit.next
      .replace(
        /Id_[A-Za-z]+ComboActivityDataActions_\d+/,
        `Id_MockPlaceholderActions_${freshNumber()}`,
      )
      .replace('>Next</gds-button>', `>${esc(text)}</gds-button>`);
  return (
    `<div data-mock-inferred="placeholder for a step never captured"><h2>${esc(step)}</h2><p>Placeholder view: GEICO's ${esc(step)} was never captured.</p></div>${h}` +
    (step === 'Payment Information' ? button('Purchase') : '') +
    button('Next')
  );
}
