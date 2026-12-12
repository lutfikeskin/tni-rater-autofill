import { fieldInfo } from '../../../src/product-parts.js';
import { STATES } from '../../../src/states.js';
import { get } from '../../../src/shared/record-paths.js';
import { state } from '../core/state.js';

// An intake field's box as data: its `id` in client details, the `control` ('select', 'textarea' or
// 'input'), the `value` it shows, a select's `options` ([value, text]), and whether the intake leaves
// it `blank`. In client details (fieldRow, details-view.jsx) and on a check card (checks-view.jsx).
function fieldSaid(path, kind) {
  const value = get(state.intake.record, path);
  const said = { id: `f-${path.replace(/[^\w]/g, '_')}`, value: value == null ? '' : String(value), blank: value == null };
  if (kind === 'bool') return { ...said, control: 'select', options: [['', '—'], ['true', 'Yes'], ['false', 'No']] };
  if (kind === 'textarea') return { ...said, control: 'textarea' };
  const options = kind === 'state' ? Object.keys(STATES) : fieldInfo(path, state.intake?.record).options;
  if (options) {
    // The intake form's dropdown, its options in client details too. Its boxes also take typed
    // text, so a value off the list stays, as written, among the options.
    const shown = value == null ? null : String(value);
    return { ...said, control: 'select', options: [['', '—'],
      ...(shown != null && !options.includes(shown) ? [[shown, shown]] : []),
      ...options.map((o) => [o, o])] };
  }
  return { ...said, control: 'input', maxLength: kind === 'state' ? 2 : 200 };
}

export { fieldSaid };
