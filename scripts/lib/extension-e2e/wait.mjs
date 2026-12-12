// The two pages have separate browser globals. Keep these types local to the harness.
/**
 * @typedef {typeof window & {
 *   __amwinsMock: {steps: string[], saves: number, prevs?: number, reloads?: number, submitted: boolean},
 *   __e2eMarks?: Record<string, string>
 * }} QuoteWindow
 * @typedef {typeof window & {__scripts: {calls: number, kit: number}, __docScrolled: number}} PanelWindow
 */
/** @typedef {(HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) & {__harnessTrustedChange?: boolean}} AnswerControl */
// Idle: no fill running on the tab (the dock's phase), and a fill's report in front (its time).
/**
 * @param {import('playwright').Page} panel
 */
export const idlePanel = (panel, timeout = 20000) =>
  panel.waitForFunction(
    () => {
      const dock = document.getElementById('dock');
      return dock.dataset.phase !== 'filling' && !!dock.dataset.report;
    },
    null,
    { timeout, polling: 100 },
  );

/**
 * @param {import('playwright').Page} mock
 */
export const atStep = (mock) =>
  mock.evaluate(() => {
    const { steps, saves } = /** @type {QuoteWindow} */ (window).__amwinsMock;
    return { step: steps.at(-1), saves };
  });
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// The mock and the panel are quiet: every Save & Continue's background save has reloaded the steps,
// the mock's loading overlay is gone, no fill runs, and nothing of these changed for `quietMs`.
// `surface`: the panel's page (the popped-out window once it is the panel). In place of fixed waits.
/**
 * @param {import('playwright').Page} mock
 * @param {import('playwright').Page} surface
 */
export const quiet = async (mock, surface, quietMs = 1000, timeoutMs = 30000) => {
  const look = async () =>
    JSON.stringify([
      await mock.evaluate(() => {
        const m = /** @type {QuoteWindow} */ (window).__amwinsMock;
        const overlay = document.querySelector('#loadingDefault');
        return [
          m.saves,
          m.reloads ?? 0,
          m.steps.length,
          m.steps.at(-1),
          m.prevs ?? 0,
          !!overlay && getComputedStyle(overlay).display !== 'none',
        ];
      }),
      await surface.evaluate(() => {
        const dock = document.getElementById('dock');
        return [dock.dataset.phase, dock.dataset.report];
      }),
    ]);
  let last = null;
  let since = 0;
  for (const end = Date.now() + timeoutMs; Date.now() < end; await sleep(100)) {
    const now = await look();
    const [[saves, reloads, , , , loading], [phase]] = JSON.parse(now);
    if (now !== last) {
      last = now;
      since = Date.now();
      continue;
    }
    if (saves === reloads && !loading && phase !== 'filling' && Date.now() - since >= quietMs)
      return;
  }
  throw new Error(`The mock and the panel did not settle in ${timeoutMs / 1000} s: ${last}`);
};

// The dock's way to fill the page again: its button, or its alternative while questions remain.
/** @param {import('playwright').Page} panel */
export const fillAgain = (panel) =>
  panel
    .locator('#fill:not([hidden]):not(:disabled), #dock-alt[data-go="fill-again"]:not([hidden])')
    .first();
