import path from 'node:path';
import { fillAgain, quiet, sleep } from './wait.mjs';
/** @import { QuoteWindow } from './wait.mjs' */
/**
 * @param {import('playwright').BrowserContext} ctx
 * @param {import('playwright').Page} panel
 * @param {import('playwright').Page} mock
 * @param {import('playwright').Worker} sw
 * @param {(page: import('playwright').Page) => Promise<unknown>} onAmwins
 * @returns {Promise<boolean>}
 */
export async function checkPopup(ctx, panel, mock, sw, onAmwins) {
  // Pop out: the panel in a window of its own follows the quote's tab (the browser window the agent
  // last used) and fills it, and the copy that was open gives way, so one copy fills at a time.
  // Back to the side panel opens Chrome's side panel and closes the window; a window popped out
  // again closes that side panel. Nothing is declared or submitted.
  const panelPages = () => ctx.pages().filter((p) => p.url().includes('/sidepanel/sidepanel.html'));
  // Chrome's side panel isn't a page Playwright shows: the extension's own count of them.
  const sidePanels = () =>
    sw.evaluate(
      async () => (await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).length,
    );
  const within = async (ms, check) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(200))
      if (await check()) return true;
    return false;
  };
  try {
    await panel.bringToFront();
    const opened = ctx.waitForEvent('page', { timeout: 10000 });
    const gaveWay = panel.waitForEvent('close', { timeout: 10000 });
    // Either can fail while the other is awaited: the catch below reports it.
    opened.catch(() => {});
    gaveWay.catch(() => {});
    await panel.click('#pop-out');
    const popup = await opened;
    await popup.waitForURL(/sidepanel\.html\?window=popup$/, { timeout: 10000 });
    await gaveWay;
    await mock.bringToFront();
    await onAmwins(popup);
    // Native clicks need the panel's surface in front on Windows; the quote's window stays the last used.
    await popup.bringToFront();
    // The new copy makes the reports kept in session storage again (W43-39): the earlier steps are in
    // its page menu before it fills anything.
    const restoredOk = await within(5000, async () =>
      (await popup.locator('#page-menu option').allTextContents()).includes('Insured Info'),
    );
    console.log(
      'Restored pages:',
      (await popup.locator('#page-menu option').allTextContents()).join(', '),
    );
    // Its dock shows the step's restored report (Continued, Fill this page again) a moment after the
    // page menu lists it: a click before then finds the Fill this page it shows meanwhile, hidden as
    // the report comes.
    await popup.waitForFunction(() => !!document.getElementById('dock')?.dataset.report, null, {
      timeout: 5000,
    });
    const before = await popup.locator('#dock').getAttribute('data-report');
    await fillAgain(popup).click({ timeout: 10000 });
    await popup.waitForFunction(
      (old) => {
        const dock = document.getElementById('dock');
        return (
          dock.dataset.phase !== 'filling' && !!dock.dataset.report && dock.dataset.report !== old
        );
      },
      before,
      { timeout: 30000, polling: 100 },
    );
    await quiet(mock, popup);
    const after = await mock.evaluate(() => {
      const { steps, submitted } = /** @type {QuoteWindow} */ (window).__amwinsMock;
      return {
        step: steps.at(-1),
        submitted,
        declared: /** @type {HTMLInputElement} */ (document.querySelector('#accept'))?.checked,
      };
    });
    const buttons = {
      dock: await popup.locator('#dock-back').isVisible(),
      popOut: await popup.locator('#pop-out').isVisible(),
    };
    console.log(
      'Popped out:',
      JSON.stringify({ panels: panelPages().length, ...after, ...buttons }),
      (await popup.textContent('#report')).replace(/\s+/g, ' ').slice(0, 300),
    );
    if (process.argv[2]) {
      await popup.setViewportSize({ width: 420, height: 860 });
      await popup.screenshot({
        path: path.join(process.argv[2], 'popped.png'),
        animations: 'disabled',
      });
    }
    const poppedOk =
      restoredOk &&
      panelPages().length === 1 &&
      panelPages()[0] === popup &&
      !after.submitted &&
      !after.declared &&
      buttons.dock &&
      !buttons.popOut;
    const docked = popup.waitForEvent('close', { timeout: 10000 });
    docked.catch(() => {});
    await popup.click('#dock-back');
    await docked;
    const dockedOk = await within(5000, async () => (await sidePanels()) === 1);
    const reopened = ctx.waitForEvent('page', { timeout: 10000 });
    reopened.catch(() => {});
    await sw.evaluate(() =>
      chrome.windows.create({
        url: chrome.runtime.getURL('sidepanel/sidepanel.html?window=popup'),
        type: 'popup',
      }),
    );
    await reopened;
    const gaveWayOk = await within(5000, async () => (await sidePanels()) === 0);
    const still = await mock.evaluate(() => ({
      submitted: /** @type {QuoteWindow} */ (window).__amwinsMock.submitted,
      declared: /** @type {HTMLInputElement} */ (document.querySelector('#accept'))?.checked,
    }));
    console.log('Back to the side panel:', JSON.stringify({ dockedOk, gaveWayOk, ...still }));
    if (poppedOk && dockedOk && gaveWayOk && !still.submitted && !still.declared) return true;
  } catch (error) {
    console.log('POP OUT:', error.message);
  }
  console.log(
    'POP OUT: the panel in its own window did not replace the open one, show the earlier steps’ reports, follow the quote tab and fill it, go back to the side panel, or give way to a new window, or something was declared or submitted.',
  );
  return false;
}
