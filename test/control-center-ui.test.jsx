import { afterEach, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('the control center distinguishes navigation from refreshing the current report', async () => {
  const html = readFileSync('scripts/control-center/index.html', 'utf8');
  const page = new DOMParser().parseFromString(html, 'text/html');
  document.body.replaceChildren(...page.body.children);
  history.replaceState(null, '', '#analytics');
  const stream = new EventTarget();
  const weekly = { title: 'Weekly totals', read: 'How to compare weeks', rows: [
    { week: '2026-12-07', quotes: 3, done_somewhere: 2, declined_somewhere: 1 },
  ] };
  const snapshot = { offline: true, analytics: { ok: true, results: { weekly } } };
  vi.useFakeTimers();
  vi.stubGlobal('EventSource', class { constructor() { return stream; } });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => snapshot })));
  vi.stubGlobal('scrollTo', vi.fn((_, y) => { window.scrollY = y; }));
  const find = (selector) => document.querySelector(selector);
  await import('../scripts/control-center/app.js');
  await vi.advanceTimersByTimeAsync(0);
  expect(find('[aria-current=page]').id).toBe('tab-analytics');
  const summary = find('#report-weekly details:not(.chart-data) summary');
  summary.focus();
  summary.click();
  window.scrollY = 480;
  for (let i = 0; i < 3; i++) {
    stream.dispatchEvent(new Event('update'));
    await vi.advanceTimersByTimeAsync(500);
    expect(document.activeElement).toBe(summary);
    expect(summary.parentElement.open).toBe(true);
    expect(window.scrollY).toBe(480);
  }
  expect(fetch).toHaveBeenCalledTimes(4);
  weekly.rows[0].quotes++;
  stream.dispatchEvent(new Event('update'));
  await vi.advanceTimersByTimeAsync(500);
  expect(document.activeElement.textContent).toBe('How to read it');
  expect(document.activeElement.parentElement.hasAttribute('open')).toBe(true);
  expect(find('#report-weekly table').textContent).toContain('4');
  expect(find('#report-weekly svg').getAttribute('aria-label')).toContain('2026-12-07');
  expect(find('#report-weekly .table-wrap').getAttribute('aria-label')).toBe(weekly.title);
  const length = history.length;
  find('#tab-lookup').click();
  expect(history.length).toBe(length + 1);
  expect(window.scrollY).toBe(0);
  expect(document.activeElement.id).toBe('view-title');
  expect(find('#mobile-view').value).toBe('lookup');
  expect(find('#choose-pdf').tagName).toBe('BUTTON');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: '6' }));
  expect(location.hash).toBe('#server');
  expect(find('#view h2').textContent).toBe('Offline');
  expect(history.length).toBe(length + 2);

  // A live refresh must not move Records to a different quote.
  const rows = [{ session: 'first' }, { session: 'second' }];
  snapshot.analytics.results.sales = { rows: [{ on_a_deal: 2 }] };
  snapshot.analytics.results.salesOpen = { title: 'Open deals', rows };
  find('#tab-sales').click();
  find('[data-lookup="second"]').focus();
  rows[0].quotes = 2;
  stream.dispatchEvent(new Event('update'));
  await vi.advanceTimersByTimeAsync(500);
  expect(document.activeElement.dataset.lookup).toBe('second');

  snapshot.findings = ['First', 'Second'].map((text) => ({ text, area: 'usage', level: 'watch' }));
  find('#tab-overview').click();
  document.querySelectorAll('.finding button')[1].focus();
  snapshot.findings.reverse();
  stream.dispatchEvent(new Event('update'));
  await vi.advanceTimersByTimeAsync(500);
  expect(document.activeElement.closest('.finding').querySelector('.text').textContent).toBe('Second');
});
