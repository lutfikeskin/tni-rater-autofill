import path from 'node:path';
import { screenshotPair } from './shots.mjs';
/** @import { PanelWindow, QuoteWindow } from './wait.mjs' */
/**
 * @param {{ctx: import('playwright').BrowserContext, id:string, CHANNEL:string, DEFAULTS:string, MINE:boolean, MOCK_HOST:string|null, MOCK_URL:string, PORTAL_PATH:string}} options
 */
export async function setupPanel({
  ctx,
  id,
  CHANNEL,
  DEFAULTS,
  MINE,
  MOCK_HOST,
  MOCK_URL,
  PORTAL_PATH,
}) {
  const mock = await ctx.newPage();
  // The store build starts on AmWINS' Commercial Lines and opens the application once the intake is
  // loaded, as an agent does: a real carrier's quote is the intake's only when entered from there
  // (quote-owner.js); a practice page is all quote.
  await mock.goto(MOCK_HOST ? `https://${MOCK_HOST}${PORTAL_PATH}` : MOCK_URL);
  const panel = await ctx.newPage();
  // The panel's document never scrolls: its middle (.view) and dock do. A fill's scrollIntoView once
  // scrolled the document, and at AmWINS' declaration, the last step, the header and client strip
  // stayed out of view (W44-10, 2026-10-26). At a side panel's size, the furthest it ever scrolled.
  await panel.setViewportSize({ width: 400, height: 860 });
  await panel.addInitScript(() => {
    const page = /** @type {PanelWindow} */ (window);
    page.__docScrolled = 0;
    const note = () => {
      page.__docScrolled = Math.max(page.__docScrolled, document.scrollingElement?.scrollTop ?? 0);
    };
    document.addEventListener('scroll', note, { capture: true, passive: true });
    setInterval(note, 100);
    // How often the panel puts the kit into the page (an executeScript of its files, pagekit.js), and
    // all its executeScript calls: printed per Save & Continue at the end (audit FLOW-10, LIVE-03).
    page.__scripts = { kit: 0, calls: 0 };
    const scripting = globalThis.chrome?.scripting;
    if (scripting?.executeScript) {
      const executeScript = scripting.executeScript.bind(scripting);
      scripting.executeScript = (options, ...rest) => {
        page.__scripts.calls++;
        if (options?.files?.some((f) => f.endsWith('pagekit.js'))) page.__scripts.kit++;
        return executeScript(options, ...rest);
      };
    }
  });
  await panel.goto(`chrome-extension://${id}/sidepanel/sidepanel.html`);
  await mock.bringToFront();
  // The panel follows the mock's tab, then reads the intake.
  const onAmwins = (page) =>
    page.waitForFunction(
      () => /^AmWINS/.test(document.querySelector('#site')?.textContent ?? ''),
      null,
      { timeout: 10000 },
    );
  await onAmwins(panel);
  await panel.setInputFiles('#file', 'test/fixtures/sample-intake.pdf');
  await panel.waitForFunction(
    async () => !!(await chrome.storage.session.get('intake')).intake,
    null,
    { timeout: 15000, polling: 100 },
  );
  await panel.locator('#details-row').waitFor({ state: 'visible', timeout: 10000 });
  if (MOCK_HOST) {
    await mock.goto(MOCK_URL);
    await mock.bringToFront();
    await panel.waitForFunction(
      () => !/portal/i.test(document.querySelector('#dock-sub')?.textContent ?? ''),
      null,
      { timeout: 10000 },
    );
  }
  console.log('site:', await panel.textContent('#site'));
  // What the build's channel shows in Settings (drawn while it is closed): the developer recording card
  // and the defaults' developer switch in the unpacked copy only, and Your defaults there (the switch
  // on, as it starts) but not in the store build while RELEASED_TO_AGENTS is false; Advanced, for setup
  // only, in the unpacked copy only (the maintainer, 2026-11-09).
  const channelUi = await panel.evaluate(() => ({
    recording: !!document.querySelector('#devrec:not([hidden])'),
    defaults: !!document.querySelector('#tni-defaults'),
    defaultsSwitch: !!document.querySelector('#defaults-dev-row'),
    advanced: !!document.querySelector('#advanced:not([hidden])'),
  }));
  const wantUi =
    CHANNEL === 'store'
      ? { recording: false, defaults: false, defaultsSwitch: false, advanced: false }
      : { recording: true, defaults: true, defaultsSwitch: true, advanced: true };
  const channelUiOk = Object.entries(wantUi).every(([k, v]) => channelUi[k] === v);
  console.log(`Channel ${CHANNEL}:`, JSON.stringify(channelUi));
  if (!channelUiOk)
    console.log(
      `CHANNEL: Settings does not show what the ${CHANNEL} build shows (want ${JSON.stringify(wantUi)}).`,
    );
  // Agents' own defaults: the quote asks whose defaults it fills with, and nothing fills until the
  // agent answers in the panel.
  let defaultsAsked = !DEFAULTS;
  if (DEFAULTS) {
    await panel.bringToFront();
    if (
      await panel
        .locator('#page-view')
        .isHidden()
        .catch(() => true)
    )
      await panel.click('#step-fill').catch(() => {});
    const title = panel.locator('#defaults-note .issue-title');
    await title.waitFor({ state: 'visible', timeout: 10000 });
    const asked = await title.textContent();
    const held = await panel.locator('#dock').getAttribute('data-phase');
    const fillOff = await panel
      .locator('#fill')
      .isDisabled()
      .catch(() => null);
    console.log('Defaults asked:', JSON.stringify({ asked, held, fillOff }));
    if (process.argv[2])
      await panel.screenshot({
        path: path.join(process.argv[2], `defaults-asked.png`),
        animations: 'disabled',
      });
    // The first mark the fill puts on UM and the comprehensive deductible (the carrier's reload after
    // Save & Continue redraws the page without them, so they are watched, not read at the end).
    await mock.evaluate(() => {
      const quote = /** @type {QuoteWindow} */ (window);
      const seen = (quote.__e2eMarks = {});
      new MutationObserver((changes) => {
        for (const change of changes) {
          const target = /** @type {Element} */ (change.target);
          const mark = target.getAttribute?.('data-rater-autofill');
          if (mark && ['uninsuredMotoristsLimit', 'comprehensiveDeductible'].includes(target.id))
            seen[target.id] ??= mark;
        }
      }).observe(document, {
        subtree: true,
        attributes: true,
        attributeFilter: ['data-rater-autofill'],
      });
    });
    await panel
      .locator('#defaults-note button', { hasText: MINE ? 'Yes, mine' : "Use TNI's" })
      .click();
    // Answered: the card goes, and the client strip's pill says whose defaults the quote takes.
    const chip = panel.locator('#defaults-chip');
    await chip.waitFor({ state: 'visible', timeout: 10000 });
    const now = await chip.getAttribute('aria-label');
    const cardGone = await panel.locator('#defaults-note').isHidden();
    console.log('Defaults answered:', JSON.stringify({ now, cardGone }));
    defaultsAsked =
      asked === "Fill this quote with Test Agent's defaults?" &&
      held === 'hold' &&
      fillOff !== false &&
      cardGone &&
      (MINE
        ? now === `Test Agent's defaults: ${DEFAULTS === 'advanced' ? 3 : 2} in place of TNI's`
        : now === "TNI's standards for this quote");
    if (!defaultsAsked)
      console.log(
        'DEFAULTS: the quote did not ask and hold before filling, or the answer was not taken.',
      );
  }
  // The sample intake answers every client fact AmWINS asks, and TNI's standards answer the rest,
  // so nothing would be left to the agent. Clear the second driver's marital status (Married on the
  // PDF) in All client details, as an agent correcting the intake would: that row's marital status
  // is then a client fact the intake leaves blank (amwins.js `clientFact`), the agent's to answer.
  const CLEARED = 'drivers[1].maritalStatus';
  await panel.bringToFront();
  if (await panel.locator('#check-view').isHidden()) await panel.click('#step-check');
  // All client details opens in a drawer from the right (the row under the checks).
  await panel.click('#details-row');
  await panel.locator('#details-view').waitFor({ state: 'visible' });
  if (process.argv[2]) {
    await screenshotPair(panel, 'client-details');
  }
  const editBox = (field) => panel.locator(`#f-${field.replace(/[^\w]/g, '_')}`);
  // A client-details change must reach the stored intake before we proceed.
  // Only these two edits are made in the mock.
  async function waitForEdit(path, vin = null) {
    try {
      await panel.waitForFunction(
        async ({ path, vin }) => {
          /** @type {{intake?: {agentEdited?: string[], record: {drivers: {maritalStatus?: string}[], vehicles: {vin?: string}[]}}}} */
          const { intake } = await chrome.storage.session.get('intake');
          if (!intake?.agentEdited?.includes(path)) return false;
          if (vin === null) return intake.record.drivers[1].maritalStatus == null;
          return intake.record.vehicles[1].vin === vin;
        },
        { path, vin },
        { timeout: 5000, polling: 100 },
      );
    } catch (error) {
      const action = vin === null ? 'cleared' : 'corrected';
      throw new Error(`The panel did not save the ${action} ${path}.`, { cause: error });
    }
  }
  const clearedBox = editBox(CLEARED);
  if (!(await clearedBox.inputValue()))
    throw new Error(`The sample intake no longer answers ${CLEARED}.`);
  // Client details draws a <select> for the intake's dropdowns (schema choice/state); a text box
  // for the rest. Clearing must work for both: Delete empties a text box, the blank "—" option a select.
  const tag = await clearedBox.evaluate((el) => el.tagName);
  if (tag === 'SELECT') await clearedBox.selectOption('');
  else {
    await clearedBox.click();
    await clearedBox.press('ControlOrMeta+A');
    await clearedBox.press('Delete');
  }
  await clearedBox.press('Tab'); // the panel saves a client-details edit on change
  await waitForEdit(CLEARED);
  // The sample intake's second VIN fails the check digit (its vin.invalid check), so the fill would
  // hold it for the agent (W48-02). Correct it here, as that step's note says: a VIN the agent typed
  // in client details fills and is looked up as usual.
  const [VIN_PATH, VIN_FIXED] = ['vehicles[1].vin', '1FTBR3X88MKA12399'];
  const vinBox = editBox(VIN_PATH);
  await vinBox.fill(VIN_FIXED);
  await vinBox.press('Tab');
  await waitForEdit(VIN_PATH, VIN_FIXED);
  await panel.click('#details-close');
  await panel.locator('#details-view').waitFor({ state: 'hidden' });
  console.log(
    'fill btn:',
    await panel.textContent('#fill'),
    'hint:',
    await panel.textContent('#dock-sub'),
  );

  return { mock, panel, onAmwins, channelUiOk, defaultsAsked };
}
