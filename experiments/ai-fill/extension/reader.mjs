// The pilot also compares visible choice indices in memory. Never collect typed values.
export function readVisible(observe = false, token = '') {
  const { hostname, pathname, protocol, search } = location;
  if (protocol !== 'https:') return null;
  const progressive =
    /(^|\.)(foragentsonly|progressive)\.com$/.test(hostname) &&
    /^\/Express\/Default\.aspx$/i.test(pathname);
  const geico = hostname === 'sales.geico.com' && /^\/quote(?:\/|$)/i.test(pathname);
  const amwins =
    /(^|\.)amwinsadmittedplacement\.com$/.test(hostname) &&
    /\/application\/businessauto(?:\/|$)/i.test(pathname);
  if (!progressive && !geico && !amwins) return null;
  const carrier = progressive ? 'progressive' : geico ? 'geico' : 'amwins';
  const clean = (s) =>
    String(s ?? '')
      .replace(/\s+/g, ' ')
      .trim();
  const words = (node) => {
    if (!node || /^(INPUT|TEXTAREA|SELECT|SCRIPT|STYLE|BUTTON)$/.test(node.nodeName)) return '';
    if (node.nodeType === 3) return node.textContent;
    if (node.matches?.('[hidden],[aria-hidden="true"],[role=tooltip]')) return '';
    return clean([...node.childNodes].map(words).join(' '));
  };
  const visible = (e) => !!e?.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
  const parent = (e) => e.parentElement || e.getRootNode()?.host;
  const blocked = (e) => {
    for (let node = e; node; node = parent(node)) {
      if (
        node.matches(
          '[inert],[hidden],[aria-hidden=true],[aria-disabled=true],:disabled,.x-item-disabled,.app-hide,.d-none',
        )
      )
        return true;
    }
    return false;
  };
  const title = (el) => {
    const ids = clean(el.getAttribute('aria-labelledby')).split(' ').filter(Boolean);
    return (
      clean(ids.map((id) => words(el.getRootNode().getElementById(id))).join(' ')) ||
      clean(el.getAttribute('aria-label')) ||
      clean([...(el.labels ?? [])].map(words).join(' '))
    );
  };
  const nodes = [];
  const visit = (root) => {
    for (const node of root.querySelectorAll('*')) {
      nodes.push(node);
      if (!node.localName.includes('-') && !node.shadowRoot) continue;
      const inner =
        node.shadowRoot ||
        (node instanceof HTMLElement && globalThis.chrome?.dom?.openOrClosedShadowRoot?.(node));
      if (inner) visit(inner);
    }
  };
  visit(document);
  const all = (s) => nodes.filter((node) => node.matches(s));
  if (all('input[type=password],.x-mask-loading,#loadingDefault,[aria-busy=true]').some(visible))
    return null;
  const page = progressive
    ? clean(new URLSearchParams(search).get('pageName')).replace(/-Reload$/, '')
    : '';
  let step = '';
  if (geico) {
    const bars = all('gds-progress-bar[value]').filter(
      (b) => visible(b) && +b.getAttribute('value') > 0 && +b.getAttribute('value') < 100,
    );
    if (bars.length === 1 && document.title.toLowerCase().includes(words(bars[0]).toLowerCase()))
      step = words(bars[0]);
  }
  if (amwins) {
    const tabs = all('.form-tab[data-title]').filter(visible);
    if (tabs.length === 1) {
      const title = clean(tabs[0].getAttribute('data-title'));
      step = title === 'Coverage' ? 'Coverages' : title;
    } else if (!tabs.length) step = all('h1,h2,h3').filter(visible).slice(0, 4).map(words).join(' / ');
  }
  // Keep the last selection when the quote navigates before the next poll.
  // A short lease removes listeners even if the separate window disappears.
  const controller = observe && token ? new AbortController() : null;
  if (controller) {
    globalThis.__tniChoiceLease?.abort();
    globalThis.__tniChoiceLease = controller;
    setTimeout(() => controller.abort(), 4000);
  }
  const listen = (el, index, getIndex) => {
    if (!controller) return;
    el.addEventListener(
      'change',
      (event) => {
        if (!event.isTrusted) return;
        const selected = getIndex();
        if (selected < 0) return;
        chrome.runtime.sendMessage({ token, index, selected }).catch(() => {});
      },
      { capture: true, passive: true, signal: controller.signal },
    );
  };
  const controls = [];
  const radioGroups = new Map();
  for (const el of all('input,textarea,select')) {
    if (
      ['hidden', 'password', 'file', 'button', 'reset', 'submit', 'image', 'search'].includes(el.type) ||
      blocked(el) ||
      el.closest('[contenteditable=true]')
    )
      continue;
    const radio = el.type === 'radio';
    const host = el.getRootNode().host;
    if (
      !visible(el) &&
      ![...(el.labels ?? [])].some(visible) &&
      !((radio || el.type === 'checkbox') && visible(host))
    )
      continue;
    const slot = host?.querySelector('[slot=label]');
    const group = radio
      ? host?.closest('gds-radio-button-group') ||
        el.closest('table.radio-control,[role=radiogroup],fieldset,.x-form-radio-group')
      : null;
    const scope = group || host || el;
    const box = scope.closest('.row,.x-form-item,.form-group');
    const caption =
      words(group?.querySelector('[slot=legend],legend')) ||
      (group && title(group)) ||
      words(box?.querySelector(':scope > label,.x-form-item-label'));
    const cell = el.closest('td');
    const header = cell?.closest('table')?.querySelectorAll('tr:first-child > th')?.[cell.cellIndex];
    const label = (radio ? caption : words(slot) || title(el) || caption || words(header)) || '';
    const ref = progressive
      ? el.closest('[fieldref]')?.getAttribute('fieldref') || ''
      : geico
        ? [scope.id, el.name, el.id]
            .map((s) => s?.match(/^Id_([A-Za-z]\w*?)_(?:Applicant_)?\d+(?:maskedField|-shadow)?$/)?.[1])
            .find(Boolean) || ''
        : '';
    const combo =
      el.getAttribute('role') === 'combobox' ||
      !!el.closest('.x-form-trigger-wrap') ||
      !!host?.matches('gds-dropdown,gds-select');
    const kind = radio
      ? 'radio'
      : el.type === 'checkbox'
        ? 'checkbox'
        : el.tagName === 'SELECT' || combo
          ? 'select'
          : 'text';
    const item = {
      label: clean(label),
      kind,
      ref,
      name: amwins ? el.name : '',
      required:
        el.required ||
        el.getAttribute('aria-required') === 'true' ||
        group?.getAttribute('app-valid-rq') === '1',
      options: [],
    };
    if (radio) {
      const key = group?.matches('gds-radio-button-group,table.radio-control,[role=radiogroup]')
        ? group
        : el.name || group || el;
      if (!radioGroups.has(key)) {
        radioGroups.set(key, item);
        controls.push(item);
      }
      const groupItem = radioGroups.get(key);
      const option = words(slot) || title(el);
      if (observe && el.checked && option) groupItem.observed = groupItem.options.length;
      const optionIndex = groupItem.options.length;
      if (option && controller)
        listen(el, controls.indexOf(groupItem), () => (el.checked ? optionIndex : -1));
      if (option) groupItem.options.push(option);
      else groupItem.optionsTruncated = true;
      continue;
    }
    if (el.tagName === 'SELECT') {
      const offered = [...el.options].filter(
        (o) => !o.hidden && !o.matches(':disabled') && clean(o.label),
      );
      item.options = offered.map((o) => clean(o.label));
      if (observe && !el.multiple) {
        item.observed = offered.findIndex((o) => o.selected);
        listen(el, controls.length, () =>
          offered.findIndex((o, i) => o.selected && clean(o.label) === item.options[i]),
        );
      }
    } else if (combo) {
      const list = el
        .getRootNode()
        .getElementById(el.getAttribute('aria-controls') || el.getAttribute('aria-owns') || '');
      if (visible(list))
        item.options = [...list.querySelectorAll('[role=option],.x-boundlist-item')]
          .filter((o) => visible(o) && !blocked(o))
          .map(words);
    }
    if (observe && kind === 'checkbox' && !el.indeterminate) {
      item.observed = el.checked ? 1 : 0;
      listen(el, controls.length, () => (el.indeterminate ? -1 : el.checked ? 1 : 0));
    }
    controls.push(item);
  }
  return { carrier, page, step, controls, frames: document.querySelectorAll('iframe,frame').length };
}
