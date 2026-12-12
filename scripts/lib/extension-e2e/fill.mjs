import { fillAgain, atStep, idlePanel, quiet } from './wait.mjs';
/** @import { QuoteWindow, PanelWindow, AnswerControl } from './wait.mjs' */
/**
 * @param {import('playwright').Page} panel
 * @param {import('playwright').Page} mock
 * @param {import('playwright').Worker} sw
 */
export async function fillQuote(panel, mock, sw) {
  // These are explicit synthetic agent answers for this workflow test, not facts inferred from
  // the PDF. Never dismiss a review item or inject protected keys to make navigation succeed.
  /** @type {[string, RegExp, string, string][]} */
  const AGENT_ANSWERS = [
    // The fact cleared above, answered on the second driver's row only. DIVORCED is neither the
    // PDF's answer (MARRIED) nor the first driver's (SINGLE), so a refill from the intake or from
    // the wrong row shows in EXACT below.
    [
      'Drivers',
      /^marital status$/i,
      '#driversPanel .app-rp-section[data-id="1"] [data-id="martialStatus"]',
      'DIVORCED',
    ],
    // TNI standards the extension fills, checked by EXACT below: additional interest and vehicles
    // leased No (2026-10-09); driver gender MALE and license year birth year + 17 (2026-10-10); how
    // long with the current carrier 1 TO 2 YEARS, claim-free and valued loss runs No (2026-10-19).
    // A question left unresolved on any step fails the run.
  ];
  const manualFailures = [],
    agentAnswered = new Set();
  const answeredSteps = new Map();
  let reachedDeclaration = false;
  const recorderContext = await sw.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((tab) => tab.url === url);
    /** @type {{session?: {intakeId?: string}}} */
    const { session } = await chrome.storage.session.get('session');
    return { tabId: tab?.id, scope: session?.intakeId };
  }, mock.url());
  if (!Number.isInteger(recorderContext.tabId) || !recorderContext.scope)
    throw new Error('The mock tab or intake recorder scope is missing.');
  const recordedKey = async (selector) => {
    const [{ result: key }] = await sw.evaluate(
      async ({ tabId, selector }) =>
        chrome.scripting.executeScript({
          target: { tabId, frameIds: [0] },
          world: 'ISOLATED',
          args: [selector],
          func: (selector) => globalThis.__raterFieldKey?.(document.querySelector(selector)),
        }),
      { tabId: recorderContext.tabId, selector },
    );
    if (!key) throw new Error(`The recorder field key is missing: ${selector}`);
    return key;
  };
  const acknowledgedEdit = async (key) => {
    try {
      await panel.waitForFunction(
        async ({ tabId, scope, key }) => {
          /** @type {{agentEditedKeys?: {tabId: number, scope: string, keys: string[]}[]}} */
          const { agentEditedKeys = [] } = await chrome.storage.local.get('agentEditedKeys');
          return agentEditedKeys.some(
            (record) =>
              record.tabId === tabId && record.scope === scope && record.keys.includes(key),
          );
        },
        { ...recorderContext, key },
        { timeout: 15000, polling: 100 },
      );
    } catch (error) {
      throw new Error(`The recorder did not acknowledge the trusted agent edit: ${key}`, {
        cause: error,
      });
    }
  };
  const resumeFromPanel = async () => {
    // The harness opens the side panel as a browser tab. Native clicks need that surface
    // in front on Windows, just as the agent would focus the real side panel to resume.
    await panel.bringToFront();
    await idlePanel(panel);
    const oldReport = await panel.locator('#dock').getAttribute('data-report');
    const deadline = Date.now() + 15000;
    let lastTimeout;
    // Automatic follow-ups do not always replace the report. A click while one is running is
    // ignored. An accepted ordinary Fill starts a new report (the dock's data-report changes);
    // observing that also catches a fill that starts and finishes very quickly.
    const replaced = () =>
      panel
        .locator('#dock')
        .evaluate(
          (dock, old) => dock.dataset.phase === 'filling' || dock.dataset.report !== old,
          oldReport,
        );
    while (!(await replaced())) {
      const remaining = deadline - Date.now();
      if (remaining <= 0)
        throw new Error(
          'The panel did not accept Fill after the recorder acknowledged the agent answers.',
          { cause: lastTimeout },
        );
      try {
        await fillAgain(panel).click({ timeout: Math.min(1000, remaining) });
        await panel.waitForFunction(
          (old) => {
            const dock = document.getElementById('dock');
            return dock.dataset.phase === 'filling' || dock.dataset.report !== old;
          },
          oldReport,
          { timeout: Math.min(250, Math.max(1, deadline - Date.now())), polling: 50 },
        );
      } catch (error) {
        if (error.name !== 'TimeoutError') throw error;
        lastTimeout = error;
      }
    }
    await idlePanel(panel);
  };
  for (let round = 0; round < 20; round++) {
    await idlePanel(panel);
    await quiet(mock, panel); // the carrier's background save/reload and the next page's fill
    if ((await panel.locator('#dock').getAttribute('data-phase')) === 'filling') continue;
    const before = await atStep(mock);
    const needs = await panel
      .locator('#report .row.need:not(.resolved) .row-label')
      .allTextContents();
    const unresolved = needs.filter((label) => !/i declare/i.test(label));
    console.log('Step:', before.step, 'saves:', before.saves, 'needs:', unresolved.join(', '));
    if (
      before.step === 'Underwriting' &&
      needs.some((label) => /i declare/i.test(label)) &&
      !unresolved.length &&
      AGENT_ANSWERS.every(([, , selector]) => agentAnswered.has(selector))
    ) {
      reachedDeclaration = true;
      break;
    }
    if (!unresolved.length) continue; // next-page report may still be waiting behind the background save
    // A trusted edit or Save & Continue can land before the panel publishes its next report.
    // Wait only for recognized facts already answered in this or a completed step. Never
    // answer a control twice; the bounded loop and every hold/retention assertion stay active.
    const settlingReport = unresolved.every((label) => {
      const matches = AGENT_ANSWERS.filter(
        ([step, re]) =>
          (step === before.step || answeredSteps.get(step) < before.saves) && re.test(label),
      );
      return matches.length > 0 && matches.every(([, , selector]) => agentAnswered.has(selector));
    });
    if (settlingReport) continue;
    const remaining = [...AGENT_ANSWERS];
    const answers = unresolved.map((label) => {
      const index = remaining.findIndex(([step, re]) => step === before.step && re.test(label));
      return index < 0 ? null : remaining.splice(index, 1)[0];
    });
    if (!answers.length || answers.some((answer) => !answer)) {
      manualFailures.push(
        `Unexpected unresolved questions on ${before.step}: ${unresolved.join(', ')}`,
      );
      break;
    }
    // The agent has not answered yet: the blank facts must remain unresolved and Continue held, the
    // mock and the panel quiet for 1.5 s meanwhile.
    await quiet(mock, panel, 1500);
    const held = await atStep(mock);
    if (held.step !== before.step || held.saves !== before.saves) {
      manualFailures.push(`Continue ran before the agent answered ${before.step}`);
      break;
    }
    await mock.bringToFront();
    for (const [, , selector, value] of answers) {
      const key = await recordedKey(selector);
      const control = mock.locator(selector);
      const blank = await control.evaluate((/** @type {AnswerControl} */ el) =>
        el.type === 'radio'
          ? ![...document.querySelectorAll(`input[name="${el.name}"]`)].some(
              (/** @type {HTMLInputElement} */ r) => r.checked,
            )
          : !el.value,
      );
      if (!blank)
        manualFailures.push(`Manual fact was filled before the agent answered: ${selector}`);
      // Observe the real native event: selectOption() dispatches a synthetic change and cannot
      // establish the recorder's trusted agent-answer provenance, so use keyboard selection.
      await control.evaluate((/** @type {AnswerControl} */ el) => {
        el.__harnessTrustedChange = false;
        el.addEventListener('change', (event) => {
          if (event.isTrusted) el.__harnessTrustedChange = true;
        });
      });
      if (await control.evaluate((/** @type {AnswerControl} */ el) => el.type === 'radio'))
        await control.check();
      else if (
        await control.evaluate((/** @type {AnswerControl} */ el) => el.tagName === 'SELECT')
      ) {
        const prefix = await control.evaluate((/** @type {AnswerControl} */ el, want) => {
          const options = /** @type {HTMLSelectElement} */ (el).options;
          const labels = [...options].map((option) => option.text.trim());
          const label = [...options].find((option) => option.value === want)?.text.trim();
          if (!label) return null;
          for (let n = 1; n <= label.length; n++) {
            const candidate = label.slice(0, n);
            if (
              labels.filter((text) => text.toLowerCase().startsWith(candidate.toLowerCase()))
                .length === 1
            )
              return candidate;
          }
          return null;
        }, value);
        if (!prefix) throw new Error(`Synthetic answer has no unique keyboard prefix: ${selector}`);
        await control.focus();
        await control.pressSequentially(prefix); // native select type-ahead works in headless macOS Chromium
        await control.press('Tab');
      } else {
        await control.click();
        await control.press('ControlOrMeta+A');
        await control.pressSequentially(value);
        await control.press('Tab');
      }
      if (
        !(await control.evaluate(
          (/** @type {AnswerControl} */ el, want) => el.__harnessTrustedChange && el.value === want,
          value,
        ))
      )
        manualFailures.push(`No trusted agent change: ${selector}`);
      await acknowledgedEdit(key);
      agentAnswered.add(selector);
    }
    answeredSteps.set(before.step, before.saves);
    // A trusted edit can schedule a follow-up fill; the explicit panel click is still the
    // ordinary resume action and must preserve every correction the recorder just observed.
    await resumeFromPanel();
    const afterResume = await atStep(mock);
    const freshNeeds = await panel
      .locator('#report .row.need:not(.resolved) .row-label')
      .allTextContents();
    if (
      afterResume.step === before.step &&
      freshNeeds.some((label) => answers.some(([, re]) => re.test(label)))
    ) {
      manualFailures.push(
        `The fresh report still needs acknowledged agent answers on ${before.step}: ${freshNeeds.join(', ')}`,
      );
      break;
    }
  }
  for (const [, , selector] of AGENT_ANSWERS)
    if (!agentAnswered.has(selector))
      manualFailures.push(`Manual hold wasn't exercised: ${selector}`);
  const scripts = await panel.evaluate(() => /** @type {PanelWindow} */ (window).__scripts);
  const savesSoFar = await mock.evaluate(
    () => /** @type {QuoteWindow} */ (window).__amwinsMock.saves,
  );
  console.log(
    `Kit put into the page: ${scripts.kit} times, ${scripts.calls} executeScript calls in all, over ${savesSoFar} Save & Continue (${(scripts.kit / Math.max(1, savesSoFar)).toFixed(1)} and ${(scripts.calls / Math.max(1, savesSoFar)).toFixed(1)} per Continue)`,
  );
  const docScrolled = await panel.evaluate(() => /** @type {PanelWindow} */ (window).__docScrolled);
  console.log('Panel document scrolled at most:', docScrolled);
  if (docScrolled)
    console.log(
      "SCROLLED: the panel's document scrolled, so its header and client strip went out of view.",
    );
  if (manualFailures.length) console.log('MANUAL:', manualFailures.join('; '));

  return { reachedDeclaration, manualFailures, docScrolled };
}
