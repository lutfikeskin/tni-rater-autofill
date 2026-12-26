// @ts-check
// The address driver: an address box with the carrier's own suggestions (step kind
// address-suggest). The fill engine (src/kit/pagekit.js) asks it, in its driver list, whether it
// writes a step to a control (`writes`), to write it (`write`: { ok, shown } or { ok: false,
// reason }), and whether the control already holds the answer (`agrees`: undefined when the step
// isn't its). It takes the engine's helpers (`kit`) rather than importing them: they live in the
// engine's closure.

/** @param {any} kit */
export function createAddressDriver(kit) {
  const { adapter, withAdapter, deepQueryAll, oneLine, sleep, settle, hasValue, unpicked, halted, interrupted } = kit;

  // Address boxes with the carrier's own address suggestions: type the whole one-line address,
  // wait for the suggestion list, pick its first entry for that address (which fills street, city
  // and ZIP): one with its house number and, when both show one, its ZIP. No such suggestion means
  // the address needs the agent; the ZIP/city rules then check the rest. GEICO's are
  // <gds-dropdown-list-item type="address">, in its address wrapper's shadow root, read as list items
  // (its script; FL live run 3, 2026-10-21).
  // A list's items (the adapter's `options`) and the carrier's own suggestions (its `suggestions`).
  const suggestionSelector = () => withAdapter(withAdapter('[role=option], [class*="suggest"] li, [class*="Suggest"] li, [class*="autocomplete"] li, [class*="Autocomplete"] li', 'options'), 'suggestions');
  // An address's house number (its leading number) and ZIP (after a state's two letters).
  const houseNumberOf = (text) => String(text ?? '').match(/^\s*(\d+)\b/)?.[1] ?? null;
  // The state a one-line address ends with ("Davenport, IA, USA", "Davenport, IA 52806").
  const stateSuffix = /,\s*([A-Z]{2})(?:\s+\d{5}(?:-\d{4})?)?(?:,\s*(?:USA|United States))?$/;
  const stateOf = (text) => oneLine(text).match(stateSuffix)?.[1] ?? null;
  // Google puts the street and locality in adjacent spans with no space between them.
  const pacTown = (item) => {
    const secondary = item.querySelector('.pac-item-query')?.nextElementSibling?.textContent ?? item.textContent;
    return oneLine(secondary).replace(stateSuffix, '').split(',').at(-1).trim().toLowerCase();
  };
  const zipOf = (text) => String(text ?? '').match(/\b[A-Z]{2}\s+(\d{5})(?:-\d{4})?\b/i)?.[1] ?? null;
  // Even a visible Google row with role=option must go through the Google matcher.
  const isPac = (el) => el.classList.contains('pac-item');
  const shownSuggestions = () => deepQueryAll(document, suggestionSelector()).filter((el) => !isPac(el) && el.getClientRects().length && oneLine(el.textContent));
  async function applyAddress(step, c) {
    const text = String(step.value);
    let typed = text;
    const { el, widget } = c;
    const before = new Set(shownSuggestions());
    // Google's address autocomplete (Progressive uses it): its list (.pac-item) is only shown
    // while the box has focus, which it doesn't while the agent works in the side panel. The
    // suggestions are still there, hidden; they're picked the way the keyboard does (↓, Enter).
    const pacBefore = new Map(deepQueryAll(document, '.pac-item').map((x) => [x, x.textContent]));
    const houseNumber = text.match(/^\s*(\d+)/)?.[1] ?? null;
    const number = houseNumber && new RegExp(`(^|\\D)${houseNumber}(?!\\d)`);
    const wantState = stateOf(text);
    const wantZip = zipOf(text);
    const town = oneLine(text.split(',').at(-2)).toLowerCase();
    const newPac = () => deepQueryAll(document, '.pac-item').filter((x) => pacBefore.get(x) !== x.textContent && oneLine(x.textContent));
    // Google's own for this address: its house number whole ("12" is not "1234"; a suggestion that
    // begins with a place's name may hold it further on), in the address's state and ZIP when both
    // show one; the intake's town first, as Google may name the town another way.
    const freshPac = (rows) => {
      const fitting = rows.filter((x) => {
        const shown = oneLine(x.textContent);
        const leading = houseNumberOf(shown);
        const state = stateOf(shown);
        return (!number || (leading ? leading === houseNumber : number.test(shown)))
          && (!wantState || !state || state === wantState)
          && (!wantZip || !zipOf(shown) || zipOf(shown) === wantZip);
      });
      return (town && fitting.find((x) => pacTown(x) === town)) || fitting[0] || null;
    };
    const setAndTrigger = (val) => {
      el.focus?.({ preventScroll: true });
      el.dispatchEvent(new Event('focus'));
      el.dispatchEvent(new Event('focusin', { bubbles: true }));
      if (widget) adapter().setText(widget, val);
      else Object.getOwnPropertyDescriptor(c.el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, val);
      // Suggestion lists listen for typing: send the events typing would (Angular Material
      // mat-autocomplete opens on focusin + input).
      const inputEv = typeof InputEvent === 'function' ? new InputEvent('input', { bubbles: true, data: val, inputType: 'insertText' }) : new Event('input', { bubbles: true });
      el.dispatchEvent(inputEv);
      for (const type of ['keydown', 'keyup']) el.dispatchEvent(new Event(type, { bubbles: true }));
      if (widget) adapter().changed(widget, val);
    };
    setAndTrigger(text);
    // What the page adds while it thinks: when no known list shows up, the reason names the new
    // elements (tag.class), so the carrier's suggestion list can be recognised next time.
    const added = [];
    const mo = typeof MutationObserver === 'function' ? new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1 && added.length < 40) added.push(n);
    }) : null;
    mo?.observe(document.body, { subtree: true, childList: true });
    // A suggestion for this address: the same house number, and the same ZIP when both show one
    // (another town's same street is not it).
    const fits = (x) => {
      const shown = oneLine(x.textContent);
      return (!houseNumber || houseNumberOf(shown) === houseNumber) && (!wantZip || !zipOf(shown) || zipOf(shown) === wantZip);
    };
    const pollFor = async (ms) => {
      for (const start = Date.now(); Date.now() - start < ms && !halted();) {
        await sleep(200);
        const fresh = shownSuggestions().filter((x) => !before.has(x));
        const rows = newPac();
        offered ||= fresh.length > 0;
        googleOffered ||= rows.length > 0;
        const hit = freshPac(rows) ?? fresh.find(fits) ?? null;
        if (hit) return hit;
      }
      return null;
    };
    let first = null;
    let offered = false;
    let googleOffered = false;
    try {
      const hasFallback = !!step.fallback && oneLine(step.fallback) !== oneLine(text);
      first = await pollFor(hasFallback ? 2400 : 4000);
      // Some Smarty / Material address autocompletes return nothing for a full comma-separated
      // string and only suggest once the street alone is typed: retry with `fallback` while still
      // matching against the full address's house number and ZIP.
      if (!first && !halted() && hasFallback) {
        typed = String(step.fallback);
        setAndTrigger(typed);
        first = await pollFor(2400);
      }
    } finally {
      mo?.disconnect();
    }
    // Stopped meanwhile (the agent's Stop, or their edit): the typed text stays, nothing is picked.
    if (halted()) return interrupted();
    const rememberRejection = (reason) => {
      const failure = { code: 'address.no-suggestion', reason };
      unpicked.set(el, { value: el.value, failure });
      return failure;
    };
    if (!first) {
      // A box with its own city/ZIP boxes gets back just the street.
      if (step.fallback) {
        if (widget) adapter().setText(widget, step.fallback);
        else Object.getOwnPropertyDescriptor(c.el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, step.fallback);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
      el.blur?.();
      if (step.checkNumber || googleOffered) rememberRejection('no address suggestion was picked for it: pick the address yourself');
      if (googleOffered) return { ok: false, code: 'address.no-suggestion', reason: "none of the page's address suggestions matches the intake address: pick the address yourself" };
      if (offered) return { ok: false, code: 'address.no-suggestion', reason: `none of the page's address suggestions has the intake's house number${wantZip ? ' and ZIP' : ''}: pick the address yourself` };
      const seen = [...new Set(added.filter((n) => n.getClientRects?.().length).map((n) => `${n.tagName.toLowerCase()}${n.id ? `#${String(n.id).replace(/\d{3,}/g, '#')}` : ''}${typeof n.className === 'string' && n.className.trim() ? `.${n.className.trim().split(/\s+/).slice(0, 3).join('.')}` : ''}${n.getAttribute?.('role') ? `[role=${n.getAttribute('role')}]` : ''}`))].slice(0, 8);
      return { ok: false, code: 'address.no-suggestion', reason: `the page offered no address suggestion; check the address, city and ZIP${seen.length ? ` (new on the page: ${seen.join(', ')})` : ''}` };
    }
    const shown = oneLine(first.textContent).slice(0, 120);
    const google = isPac(first);
    if (google) {
      // Down to this suggestion's own place in its list: one ArrowDown takes the first.
      const place = [...(first.parentElement?.children ?? [])].filter(isPac).indexOf(first);
      for (let i = 0; i <= Math.max(0, place); i++) el.dispatchEvent(keyEvent('keydown', 'ArrowDown', 40));
      el.dispatchEvent(keyEvent('keydown', 'Enter', 13));
      await settle({ quietMs: 300, maxMs: 5000, why: 'address' });
      if (halted()) return interrupted();
    }
    // Still the typed text: Google didn't take the keys; click the suggestion instead.
    if (!google || el.value === typed) {
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) first.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
      first.click?.();
      await settle({ quietMs: 300, maxMs: 5000, why: 'address' });
      if (halted()) return interrupted();
    }
    const took = houseNumberOf(el.value);
    if (houseNumber && took && took !== houseNumber) {
      const failure = rememberRejection('the page took another address than the one picked: pick the address yourself');
      return { ok: false, ...failure };
    }
    return { ok: true, shown };
  }

  // A key press as page scripts read it (Google's autocomplete looks at keyCode).
  function keyEvent(type, key, code) {
    // An Event where KeyboardEvent is missing (a test's page), given `key` below.
    /** @type {any} */
    const e = typeof KeyboardEvent === 'function' ? new KeyboardEvent(type, { key, bubbles: true, cancelable: true }) : new Event(type, { bubbles: true });
    for (const prop of ['keyCode', 'which']) { try { Object.defineProperty(e, prop, { get: () => code }); } catch { /* read-only */ } }
    if (!('key' in e)) e.key = key;
    return e;
  }

  return {
    name: 'address',
    writes: (step, c) => step.kind === 'address-suggest' && c.kind === 'text',
    write: applyAddress,
    // The chosen suggestion rewrites the typed address in the page's own format. `checkNumber`: an
    // address the page put there itself (GEICO's, from its USDOT record) agrees only with the
    // intake's house number. Any address step is this driver's, whatever the control.
    agrees: (step, c) => (step.kind === 'address-suggest'
      ? c.kind === 'text' && hasValue(c) && (!step.checkNumber || houseNumberOf(c.el.value) === houseNumberOf(step.value))
      : undefined),
  };
}
