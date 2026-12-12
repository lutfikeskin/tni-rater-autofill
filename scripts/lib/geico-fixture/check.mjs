import { VIEWS, INTERCHANGE_STEMS } from './pages.mjs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
// ---------------------------------------------------------------------------------------------------
// 6. --check: each view against its raw page in headless Chromium.
export async function check(rawDir, OUT) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  // `without`: a part the raw page doesn't have (the quote's Trailer Interchange card, from another save).
  const probe = (without) => {
    const outside = (el) => {
      for (let n = el; n; n = n.parentElement ?? n.getRootNode?.()?.host ?? null)
        if (without && n.matches?.(without)) return false;
      return true;
    };
    const deep = (r, sel, acc = []) => {
      acc.push(...[...r.querySelectorAll(sel)].filter(outside));
      for (const el of r.querySelectorAll('*')) if (el.shadowRoot) deep(el.shadowRoot, sel, acc);
      return acc;
    };
    const form = document.getElementById('salesForm');
    const visible = (el) =>
      !!(
        (el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden') ||
        [...(el.labels ?? [])].some((l) => l.getClientRects().length)
      );
    const stem = (el) =>
      String(el.name || el.id || '')
        .replace(/^Id_([A-Za-z][A-Za-z0-9]*)_(?:Applicant_)?\d+.*$/, '$1')
        .replace(/^Id_[0-9a-f-]{36}_\d+(_[A-Za-z]+)?$/, 'coverage$1');
    const controls = deep(form, 'input:not([type=hidden]), select, textarea').map((el) => ({
      stem: stem(el),
      visible: visible(el),
      disabled: el.disabled,
    }));
    const shown = [
      ...new Set(controls.filter((c) => c.visible && !c.disabled).map((c) => c.stem)),
    ].sort();
    const hidden = [...new Set(controls.filter((c) => !c.visible).map((c) => c.stem))]
      .filter((s) => !shown.includes(s))
      .sort();
    const hosts = deep(form, '*').filter((e) => e.shadowRoot).length;
    return {
      shown,
      hidden,
      hosts,
      unattached: form.querySelectorAll('template[shadowrootmode]').length,
      title: document.title,
    };
  };
  const open = async (url, allow) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const seen = { aborted: 0, errors: [] };
    await page.route('**/*', (r) =>
      allow(r.request().url()) ? r.continue() : (seen.aborted++, r.abort()),
    );
    page.on('pageerror', (e) => seen.errors.push(e.message));
    await page.goto(url, { waitUntil: 'load' });
    return { page, seen };
  };
  const fixture = pathToFileURL(OUT).href;
  const mockJs = pathToFileURL(path.join(path.dirname(OUT), 'mock.js')).href;
  let failures = 0;
  for (const [id, file, step] of VIEWS) {
    if (!file.endsWith('.html')) continue;
    const raw = pathToFileURL(path.join(rawDir, 'NE-no-dot', file)).href;
    const a = await open(raw, (u) => u === raw || (u.startsWith('file:') && /\.css$/i.test(u)));
    const A = await a.page.evaluate(probe);
    await a.page.close();
    const b = await open(
      `${fixture}?view=${id}&delay=0`,
      (u) => u.startsWith(fixture) || u === mockJs,
    );
    await b.page.waitForFunction(() => {
      const page = /** @type {Window & {__geicoMock?: {renders: number}}} */ (window);
      return page.__geicoMock?.renders >= 1;
    });
    const B = await b.page.evaluate(
      probe,
      id === 'quote' ? `li:has([id^="Id_${INTERCHANGE_STEMS[0]}_"])` : null,
    );
    await b.page.close();
    const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
    const ok =
      same(A.shown, B.shown) &&
      same(A.hidden, B.hidden) &&
      A.hosts === B.hosts &&
      !B.unattached &&
      !b.seen.aborted &&
      !b.seen.errors.length &&
      B.title === `GEICO ${step}`;
    if (!ok) failures++;
    console.log(
      `${ok ? 'ok  ' : 'DIFF'} ${id}: ${B.shown.length} shown / ${B.hidden.length} hidden stems, ${B.hosts} shadow hosts (raw ${A.hosts}), title "${B.title}"` +
        (ok
          ? ''
          : `\n     shown only raw ${JSON.stringify(A.shown.filter((s) => !B.shown.includes(s)))}, only fixture ${JSON.stringify(B.shown.filter((s) => !A.shown.includes(s)))}; hidden only raw ${JSON.stringify(A.hidden.filter((s) => !B.hidden.includes(s)))}, only fixture ${JSON.stringify(B.hidden.filter((s) => !A.hidden.includes(s)))}; unattached ${B.unattached}; aborted ${b.seen.aborted}; errors ${b.seen.errors.length}`),
    );
  }
  await browser.close();
  return failures;
}
