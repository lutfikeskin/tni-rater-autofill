import { useRef, useLayoutEffect, useEffect } from 'react';

// Both controls use native change events. Text commits on blur or Enter,
// and switching a checkbox reports the new checked state.
/**
 * @template {'checked' | 'value'} K
 * @param {K} property
 * @param {(value: HTMLInputElement[K]) => void} onChange
 */
function useBoxChange(property, onChange) {
  const ref = useRef(/** @type {HTMLInputElement | null} */ (null));
  useEffect(() => {
    const box = ref.current;
    const changed = () => onChange(box[property]);
    box.addEventListener('change', changed);
    return () => box.removeEventListener('change', changed);
  }, [onChange, property]);
  return ref;
}

// A checkbox the panel reads by id. It shows `checked` whenever that changes, or whenever `said`
// (what it was said in) is said again, and the agent's click is passed on as the box's own change
// event says it (`onChange(checked)`), as the panel's listener took it before.
/** @param {{ checked: boolean, said?: unknown, onChange: (checked: boolean) => void } & Record<string, unknown>} props */
function Check({ checked, said, onChange, ...props }) {
  const ref = useBoxChange('checked', onChange);
  useLayoutEffect(() => {
    if (ref.current.checked !== checked) ref.current.checked = checked;
  }, [checked, said]);
  return <input ref={ref} type="checkbox" {...props} />;
}

// A text box whose value the panel reads and writes by id; `onChange(value)` when the agent leaves it
// changed or presses Enter (its change event), not on each key.
function TextBox({ onChange, ...props }) {
  const ref = useBoxChange('value', onChange);
  return <input ref={ref} {...props} />;
}

// A Filling switch, as a row: its name, what it does under it, and the switch. What it does is
// written out, not left to a tooltip that keyboard, touch and screen-reader users never get (audit
// 2026-11-07, UX-10; as Your defaults' Per carrier, #305).
/** @param {{ id: string, name: string, title?: string, rowId?: string, hidden?: boolean, sub?: boolean, checked: boolean, said?: unknown, disabled?: boolean, onChange: (checked: boolean) => void }} props */
function SwitchRow({ id, name, title, rowId, hidden, sub, checked, said, disabled, onChange }) {
  return (
    <label id={rowId} hidden={hidden} className={`opt${sub ? ' sub' : ''}`}>
      <span className="opt-text">
        <b>{name}</b>
        {title ? <span>{title}</span> : null}
      </span>
      <Check
        role="switch"
        className="switch"
        id={id}
        checked={checked}
        said={said}
        disabled={disabled}
        onChange={onChange}
      />
    </label>
  );
}

export { Check, SwitchRow, TextBox };
