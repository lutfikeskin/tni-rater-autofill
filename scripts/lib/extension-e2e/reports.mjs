import fs from 'node:fs';
import { screenshotPair } from './shots.mjs';
/** @import { QuoteWindow, AnswerControl } from './wait.mjs' */
/**
 * @param {import('playwright').Page} panel
 * @param {import('playwright').Page} mock
 */
export async function checkReports(panel, mock) {
  // An earlier step's answers from the list's page menu: shown read-only (nothing to change there),
  // then back to this step's.
  const earlierPages = await panel.locator('#page-menu option').allTextContents();
  console.log('Earlier pages:', earlierPages.join(', '));
  let earlierOk = earlierPages[0] === 'This page' && earlierPages.includes('Insured Info');
  if (earlierOk) {
    await panel.locator('#page-menu').selectOption({ label: 'Insured Info' });
    const firstRow = panel.locator('#past .row').first();
    await firstRow.waitFor({ timeout: 5000 });
    await firstRow.locator('.row-head').click();
    if (process.argv[2]) {
      await panel.click('#key-btn');
      await screenshotPair(panel, 'earlier-page', true);
      await panel.click('#key-btn');
    }
    earlierOk =
      (await panel.locator('#report').isHidden()) &&
      !(await firstRow
        .locator('.change, .mark-done, .show-on-page')
        .evaluateAll((els) =>
          els.some((e) => /** @type {HTMLElement} */ (e).offsetParent !== null),
        ));
    await panel.click('#past-back');
    earlierOk &&=
      (await panel.locator('#past').isHidden()) && (await panel.locator('#report').isVisible());
  }
  if (!earlierOk)
    console.log(
      'EARLIER PAGES: the page menu did not show Insured Info read-only and come back to this step.',
    );
  // The quote summary from the client strip (UX-05): every step filled, each answer with its source,
  // read only; Save summary puts one HTML file in Downloads; the carrier's page doesn't change.
  let summaryOk = false;
  let at = 'open';
  try {
    // The carrier page as it is: the mock's own record and every control's value.
    const pageNow = () =>
      mock.evaluate(() =>
        JSON.stringify([
          /** @type {QuoteWindow} */ (window).__amwinsMock,
          [...document.querySelectorAll('input, select, textarea')].map(
            (/** @type {AnswerControl} */ el) => [
              el.id || el.name || '',
              el.type === 'checkbox' || el.type === 'radio'
                ? /** @type {HTMLInputElement} */ (el).checked
                : el.value,
            ],
          ),
        ]),
      );
    const mockBefore = await pageNow();
    await panel.click('#quote-summary');
    at = 'shown';
    await panel.locator('#summary-view').waitFor({ state: 'visible', timeout: 5000 });
    const pages = await panel.locator('.summary-page > summary .title').allTextContents();
    // Every step the quote went through on the mock, each a page of the summary (and of its file). The
    // mock names a step a little differently from AmWINS' heading the panel reads (Coverage, Coverages).
    const visited = [
      ...new Set(await mock.evaluate(() => /** @type {QuoteWindow} */ (window).__amwinsMock.steps)),
    ];
    const rows = await panel.locator('.summary-row').count();
    const boxes = await panel
      .locator('#summary-view input, #summary-view select, #summary-view textarea')
      .count();
    // A known answer with its source: Coverage's medical payment, TNI's standard $5,000.
    const medical = await panel
      .locator('.summary-row')
      .evaluateAll(
        (els) =>
          els
            .map((el) => [
              el.querySelector('.summary-q')?.textContent,
              el.querySelector('.summary-a')?.textContent,
              el.querySelector('.summary-tag')?.textContent,
            ])
            .find(([q]) => /^medical payment$/i.test(q ?? '')) ?? null,
      );
    const download = panel.waitForEvent('download', { timeout: 10000 });
    download.catch(() => {});
    at = 'save';
    await panel.click('#summary-save');
    at = 'download';
    const file = await download;
    const html = fs.readFileSync(await file.path(), 'utf8');
    const saved = await panel.locator('#summary-saved').textContent();
    await panel.click('#summary-back');
    await panel.locator('#summary-view').waitFor({ state: 'hidden', timeout: 5000 });
    const mockAfter = await pageNow();
    console.log(
      'Quote summary:',
      JSON.stringify({
        visited,
        pages,
        rows,
        boxes,
        medical,
        file: file.suggestedFilename(),
        bytes: html.length,
        saved,
        pageUnchanged: mockBefore === mockAfter,
      }),
    );
    summaryOk =
      visited.length >= 4 &&
      visited.every((step) => pages.some((title) => title.startsWith(step))) &&
      rows > 10 &&
      boxes === 0 &&
      /^quote-summary-.+\.html$/.test(file.suggestedFilename()) &&
      visited.every((step) => html.includes(`<h3>${step}`)) &&
      html.startsWith('<!doctype html>') &&
      !/<script/i.test(html) &&
      html.includes('AmWINS') &&
      /Saved quote-summary-/.test(saved ?? '') &&
      mockBefore === mockAfter &&
      medical?.[1] === '$5,000' &&
      medical?.[2] === 'TNI standard' &&
      /<td>medical payment<\/td><td>\$5,000<\/td><td>TNI standard<\/td>/i.test(html);
  } catch (e) {
    console.log(
      'QUOTE SUMMARY:',
      at,
      String(e.message).split(String.fromCharCode(10)).slice(0, 12).join(' | '),
    );
  }
  if (!summaryOk)
    console.log(
      'QUOTE SUMMARY: the summary did not list the steps read-only, save its HTML file, or left the carrier page changed.',
    );

  return { earlierOk, summaryOk };
}
