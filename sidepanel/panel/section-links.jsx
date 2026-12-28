import { useLayoutEffect, useRef, useState } from 'react';
import { handleRovingKey } from './roving-focus.js';

/**
 * Direct links to sections of a long list. Only one Tab stop even on a long quote.
 * @param {{ id?: string, label: string, items: { key: string, text: string, title?: string }[], current?: string, onPick: (key: string) => void }} props
 */
export function SectionLinks({ id, label, items, current, onPick }) {
  const [focus, setFocus] = useState(/** @type {string | null} */ (null));
  const stop = [focus, current].find((key) => items.some((item) => item.key === key)) ?? items[0]?.key;
  /** @type {import('react').RefObject<HTMLDivElement | null>} */
  const bar = useRef(null);
  useLayoutEffect(() => {
    const row = bar.current;
    const active = row?.querySelector('[aria-current]');
    if (!row || !active) return;
    const bounds = row.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    if (item.left < bounds.left) row.scrollLeft += item.left - bounds.left;
    else if (item.right > bounds.right) row.scrollLeft += item.right - bounds.right;
  }, [current]);
  return (
    <div id={id} ref={bar} className="section-links" role="toolbar" aria-label={label} hidden={!items.length}
      onKeyDown={(event) => handleRovingKey(event, event.currentTarget, 'button')}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocus(null); }}>
      {items.map(({ key, text, title }) => (
        <button type="button" value={key} key={key} title={title} aria-label={title}
          aria-current={current === key ? 'page' : undefined} tabIndex={stop === key ? 0 : -1}
          onFocus={() => setFocus(key)} onClick={() => onPick(key)}>{text}</button>
      ))}
    </div>
  );
}
