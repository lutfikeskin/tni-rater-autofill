import {
  attr,
  hasAttr,
  setAttr,
  delAttr,
  checkRadio,
  classes,
  walk,
  els,
  kids,
  decode,
  textOf,
  oneLine,
  esc,
} from './html.mjs';
import { stemOf, inSummary } from './fields.mjs';
import { FAKE, PREFILLS, secretPattern, bump, VEHICLE_LINE, PREMIUM } from './privacy.mjs';
const money = (i) => `$${(1000 + 111 * i).toLocaleString('en-US')}.00`;
// ---------------------------------------------------------------------------------------------------
// 2. Scrub one saved page in place.
const DROP_TAGS = new Set([
  'script',
  'noscript',
  'link',
  'meta',
  'iframe',
  'svg',
  'img',
  'base',
  'object',
  'embed',
]);
const DROP_ATTRS = new Set([
  'nonce',
  'integrity',
  'crossorigin',
  'data-select2-id',
  'data-link',
  'data-link-name',
  'data-1p-ignore',
  'data-side-panel-trigger',
  'data-side-panel',
  'srcset',
  'src',
  'externalwindow',
  'data-rater-autofill',
  'action',
]);
const NO_REPLACE_ATTRS = new Set([
  'id',
  'name',
  'for',
  'input-id',
  'group-id',
  'aria-controls',
  'aria-labelledby',
  'aria-describedby',
  'slot',
  'class',
  'shadowrootmode',
  'shadowrootclonable',
  'type',
  'data-testid',
  'fieldset-aria-labelledby',
]);
const BLOCKISH = new Set([
  'html',
  'head',
  'body',
  'div',
  'form',
  'section',
  'main',
  'ul',
  'ol',
  'fieldset',
  'template',
  'select',
  'optgroup',
  'table',
  'tr',
  'gds-progress-bar-group',
  'button',
]);
export function hiddenByAncestor(n) {
  for (let p = n; p; p = p.parent) {
    if (p.type !== 'el') continue;
    const c = classes(p);
    if (c.includes('hide') || c.includes('hidden') || hasAttr(p, 'hidden')) return true;
    if (
      (c.includes('expandable-form-content-container') || c.includes('modal')) &&
      !/display:\s*block/.test(attr(p, 'style') ?? '')
    )
      return true;
  }
  return false;
}

export function scrubPage(tree, state, { answers = 'reset', keepValues = [] } = {}) {
  const report = { removed: {}, reset: [], keptHidden: [], marksUndone: 0 };
  const note = (list, s) => {
    if (s && !list.includes(s)) list.push(s);
  };
  const vehicle = FAKE.vehicle;
  const VEHICLE_STEMS = {
    GiveYear: vehicle.year,
    GiveMake: vehicle.make,
    GiveModel: vehicle.model,
  };
  for (const n of els(tree)) {
    if (n.name === 'span' && classes(n).includes('select2-selection__rendered')) {
      const stem = stemOf(String(attr(n, 'id') ?? '').replace(/^select2-/, ''));
      if (stem in VEHICLE_STEMS && oneLine(textOf(n)) && !kids(n).length) {
        n.children = [{ type: 'text', v: VEHICLE_STEMS[stem], parent: n }];
        if (hasAttr(n, 'title')) setAttr(n, 'title', VEHICLE_STEMS[stem]);
      }
    }
    if (n.name === 'strong' || (n.name === 'p' && !inSummary(n))) {
      for (const c of n.children)
        if (c.type === 'text' && VEHICLE_LINE.test(oneLine(decode(c.v))))
          c.v = ` ${vehicle.year} ${vehicle.make} ${vehicle.model} `;
    }
  }
  // Structure the mock does not need: scripts, styles, the site header and footer, comments (Chrome's
  // "saved from url" and Lit's part markers), hidden inputs (ssotoken, tkey, isMobile), the "Jury Notes" plog.
  const dropWhy = (n) => {
    if (n.type === 'comment' || n.type === 'doctype') return 'comment';
    if (n.type !== 'el') return null;
    if (DROP_TAGS.has(n.name)) return n.name;
    const id = attr(n, 'id');
    if (
      (n.name === 'header' && id === 'primary-header') ||
      (n.name === 'nav' && id === 'primary-navigation')
    )
      return n.name;
    if (n.name === 'input' && attr(n, 'type') === 'hidden') return 'hidden input';
    if (classes(n).includes('plog') || classes(n).includes('consolidated-plog-items'))
      return '.plog';
    if (/^gds-(footer|drawer|skip-to-content)$/.test(n.name)) return n.name;
    return null;
  };
  (function prune(node) {
    if (!node.children) return;
    node.children = node.children.filter((c) => {
      const why = dropWhy(c);
      if (why) bump(report.removed, why);
      return !why;
    });
    node.children.forEach(prune);
  })(tree);
  for (const n of els(tree)) {
    // The extension's own marks, left in the save by a fill: undone the way pagekit.js clear() does.
    if (hasAttr(n, 'data-rater-autofill') || hasAttr(n, 'data-ra-prev-title')) {
      report.marksUndone++;
      const style = (attr(n, 'style') ?? '')
        .split(';')
        .map((s) => s.trim())
        .filter((s) => s && !/^outline(-offset)?\s*:/.test(s));
      if (attr(n, 'data-ra-prev-outline'))
        style.push(`outline: ${attr(n, 'data-ra-prev-outline')}`);
      if (attr(n, 'data-ra-prev-offset'))
        style.push(`outline-offset: ${attr(n, 'data-ra-prev-offset')}`);
      if (style.length) setAttr(n, 'style', style.join('; ') + ';');
      else delAttr(n, 'style');
      if (attr(n, 'data-ra-prev-title')) setAttr(n, 'title', attr(n, 'data-ra-prev-title'));
      else delAttr(n, 'title');
      for (const k of [
        'data-ra-prev-outline',
        'data-ra-prev-offset',
        'data-ra-prev-title',
        'data-rater-autofill',
      ])
        delAttr(n, k);
    }
    for (const [k] of [...n.attrs]) if (DROP_ATTRS.has(k) || /^on[a-z]+$/i.test(k)) delAttr(n, k);
    // Links keep no query and no address: the Print Quote Proposal link keeps its path so it can be told
    // apart, every other link becomes "#".
    if (hasAttr(n, 'href'))
      setAttr(n, 'href', /\/PrintQuote\b/i.test(decode(attr(n, 'href'))) ? '/PrintQuote' : '#');
    if (n.name === 'option' && hasAttr(n, 'data-code') && attr(n, 'data-code') === attr(n, 'value'))
      delAttr(n, 'data-code');
    if (
      n.name === 'option' &&
      hasAttr(n, 'data-value') &&
      oneLine(decode(attr(n, 'data-value'))) === oneLine(textOf(n))
    )
      delAttr(n, 'data-value');
    // mock.js clones views and parts with their shadow roots: cloneNode/importNode drop non-clonable ones.
    if (n.name === 'template' && hasAttr(n, 'shadowrootmode') && !hasAttr(n, 'shadowrootclonable'))
      n.attrs.push(['shadowrootclonable', '']);
    // Sizes GEICO's script wrote for its own layout.
    if (hasAttr(n, 'style')) {
      const s = attr(n, 'style')
        .split(';')
        .map((x) => x.trim())
        .filter(
          (x) => x && (!/^(height|min-width|white-space|top)\s*:/.test(x) || /display/.test(x)),
        );
      if (s.length) setAttr(n, 'style', s.join('; ') + ';');
      else delAttr(n, 'style');
    }
    // Three saves caught a request in flight (Looks Good on the driver list, Next on the insured
    // Additional Business Info, every button on the stale quote): GEICO disables its buttons meanwhile. The
    // views start at rest; mock.js disables a pressed button until its view is drawn.
    if (n.name === 'gds-button' && hasAttr(n, 'disabled')) {
      delAttr(n, 'disabled');
      for (const b of els(n))
        if (/^(button|a)$/.test(b.name)) {
          delAttr(b, 'disabled');
          if (hasAttr(b, 'aria-disabled')) setAttr(b, 'aria-disabled', 'false');
        }
    }
  }
  // Answers: what the agent answered on screen is reset; hidden questions keep their state (nobody can
  // click a hidden question, so it is GEICO's own or carried from an earlier step). Quote & Coverages keeps
  // everything: its answers on screen are GEICO's defaults (the pay plan).
  for (const n of els(tree)) {
    if (n.name === 'gds-radio-button-group') {
      const opts = kids(n).filter((c) => c.name === 'gds-radio-button');
      if (!opts.some((o) => hasAttr(o, 'checked'))) continue;
      if (answers === 'reset' && !hiddenByAncestor(n)) {
        for (const o of opts) checkRadio(o, false);
        setAttr(n, 'active-index', '-1');
        note(report.reset, stemOf(attr(n, 'id')));
      } else if (hiddenByAncestor(n)) note(report.keptHidden, stemOf(attr(n, 'id')));
    }
    if (
      n.name === 'input' &&
      attr(n, 'value') != null &&
      !['radio', 'checkbox', 'hidden'].includes(attr(n, 'type'))
    ) {
      const stem = stemOf(attr(n, 'name') || attr(n, 'id'));
      if (keepValues.includes(stem)) {
        if (PREFILLS[stem]) setAttr(n, 'value', PREFILLS[stem]);
      } else if (answers === 'reset' || !hiddenByAncestor(n)) {
        delAttr(n, 'value');
        note(report.reset, stem);
      }
    }
    if (
      answers === 'reset' &&
      n.name === 'span' &&
      classes(n).includes('select2-selection__rendered') &&
      !hiddenByAncestor(n) &&
      oneLine(textOf(n)) &&
      !kids(n).some((c) => classes(c).includes('select2-selection__placeholder'))
    ) {
      n.children = [
        {
          type: 'el',
          name: 'span',
          attrs: [['class', 'select2-selection__placeholder']],
          children: [{ type: 'text', v: 'Please Select' }],
          parent: n,
        },
      ];
      delAttr(n, 'title');
      note(report.reset, stemOf(String(attr(n, 'id') ?? '').replace(/^select2-/, '')));
    }
    if (
      answers === 'reset' &&
      n.name === 'ul' &&
      classes(n).includes('select2-selection__rendered') &&
      !hiddenByAncestor(n)
    ) {
      n.children = n.children.filter(
        (c) => !(c.type === 'el' && classes(c).includes('select2-selection__choice')),
      );
    }
  }
  // Every learned value replaced wherever it occurs (whole tokens), never inside id/name/for: render
  // numbers are 5 digits, like a ZIP. Premiums become fakes everywhere but option lists.
  const pairs = [...state.repl.entries()].sort((a, b) => b[0].length - a[0].length);
  const patterns = pairs.map(([original, fake]) => [secretPattern(original, 'giu'), fake]);
  const fixText = (s, inOption) => {
    let out = s;
    for (const [re, f] of patterns) out = out.replace(re, f);
    if (!inOption)
      out = out.replace(PREMIUM, (m) => {
        const k = m.replace(/\s/g, '');
        if (!state.amounts.has(k)) state.amounts.set(k, money(state.amounts.size));
        return state.amounts.get(k);
      });
    return out;
  };
  const cityOption = (o) => !!(o?.parent && stemOf(attr(o.parent, 'id')) === 'GiveCity');
  for (const n of walk(tree)) {
    if (n.type === 'text') {
      const inOption =
        !!(n.parent && (n.parent.name === 'option' || n.parent.name === 'optgroup')) &&
        !cityOption(n.parent);
      const text = decode(n.v);
      const fixed = fixText(text, inOption);
      if (fixed !== text) n.v = esc(fixed).replace(/&quot;/g, '"');
    } else if (n.type === 'el') {
      for (const a of n.attrs) {
        if (a[1] == null || NO_REPLACE_ATTRS.has(a[0])) continue;
        const text = decode(a[1]);
        const fixed = fixText(text, n.name === 'option' && !cityOption(n));
        if (fixed !== text) a[1] = fixed;
      }
    }
  }
  // Whitespace between block containers carries nothing (the kit joins text nodes with a space).
  for (const n of walk(tree)) {
    if (n.type === 'text' && !(n.parent && ['pre', 'textarea'].includes(n.parent.name)))
      n.v = n.v.replace(/\s+/g, ' ');
    if (n.type === 'el' && BLOCKISH.has(n.name))
      n.children = n.children.filter((c) => !(c.type === 'text' && c.v === ' '));
  }
  return report;
}

// A unit list saved right after Add was pressed (Drivers & Incidents2): put it back at rest, like the
// vehicle list, and mark the saved unit's row as the one mock.js copies for each unit.
export function restList(tree) {
  for (const n of els(tree)) {
    if (n.name === 'li' && n.parent && classes(n.parent).includes('expandable-form')) {
      delAttr(n, 'aria-disabled');
      if (classes(n).includes('add-state')) setAttr(n, 'class', 'add-state');
      else setAttr(n, 'data-mock', 'unit-row');
    }
    if (classes(n).includes('action--disable-click'))
      setAttr(
        n,
        'class',
        classes(n)
          .filter((c) => c !== 'action--disable-click')
          .join(' '),
      );
    if (classes(n).includes('expandable-form-add-icon')) delAttr(n, 'aria-expanded');
    if (
      classes(n).includes('expandable-form-content-container') &&
      n.parent?.name === 'li' &&
      classes(n.parent).includes('add-state')
    ) {
      delAttr(n, 'style');
      setAttr(n, 'aria-hidden', 'true');
    }
    if (classes(n).includes('expandable-form-edit-icon')) setAttr(n, 'tabindex', '0');
  }
}
