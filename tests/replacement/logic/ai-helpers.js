// An AI pick waiting on the quote page, for the logic tests: the question, its answer as the panel
// keeps Luna's (nothing is asked of the network), and the page's kit that takes it.
import { assistContextKey, collectItems } from '../../../src/ai/common.js';
import { DEFAULT_MODEL } from '../../../src/ai/luna.js';
import { PROVIDERS } from '../../../src/ai/providers.js';
import { filledFrame, flush } from './panel-helpers.js';

/** @typedef {Awaited<ReturnType<typeof import('./panel-helpers.js').quotePanel>>} QuotePanel */

/** The question a fill left, as the page's kit says it. */
export const CHOICE = {
  key: 'choice',
  label: 'Choice',
  controlKind: 'radio',
  options: ['Yes', 'No'],
  current: '',
};

/**
 * A page with that one question: what it shows (`now.current`), and a kit that takes an answer to it.
 * @param {string} [page]
 */
export function choiceKit(page = 'AddVehicle') {
  const now = { current: '' };
  const kit = {
    decisionSnapshot: () =>
      JSON.stringify([
        page,
        [
          {
            key: CHOICE.key,
            label: CHOICE.label,
            kind: CHOICE.controlKind,
            options: CHOICE.options,
            current: now.current,
          },
        ],
      ]),
    answer: (/** @type {{ key: string, label: string, value: string }[]} */ answers) =>
      answers.map((a) => {
        now.current = a.value;
        return { key: a.key, label: a.label, ok: true, shown: a.value };
      }),
  };
  return { now, kit };
}

/**
 * The page's report with the question left to the agent, and the AI's answer to it kept before ("No",
 * one the AI may put in itself). `assist()` is what follows that fill (runAssist); `auto`: the AI
 * puts its answers in by itself.
 * @param {QuotePanel} panel
 * @param {Record<string, unknown>} [extra] more of the kept answer
 * @param {{ auto?: boolean }} [options]
 */
export async function answeredBefore(
  { core, state, carrier, usageLog, fill, assistant, usage, finish },
  extra = {},
  { auto = true } = {},
) {
  await usageLog.saveSettings({ lunaAuto: auto });
  const tab = /** @type {{ id: number, url: string }} */ (state.tab);
  const page = usage.pageOf(tab.url);
  const pick = /** @type {Record<string, unknown>} */ ({
    ...CHOICE,
    choice: 'No',
    autoOk: true,
    applyable: true,
    tip: '',
    checks: [],
    ...extra,
  });
  const frames = /** @type {import('../../../types.js').FillReport[]} */ (
    /** @type {unknown} */ ([filledFrame({ unknown: [CHOICE] })])
  );
  const contextHash = core.aiFingerprint(
    assistContextKey(state.intake.record, state.active, carrier.id),
  );
  for (const item of collectItems(frames).items) {
    state.aiCache.set(
      core.aiCacheSignature({
        tabId: tab.id,
        page,
        model: DEFAULT_MODEL,
        policy: PROVIDERS.luna.policy,
        contextHash,
        itemHash: core.aiItemFingerprint(item),
        quoteHash: core.aiFingerprint(tab.url),
      }),
      pick,
    );
  }
  fill.renderReport(frames, { tabId: tab.id, page, carrier, plan: [] });
  const assist = async () => {
    await finish(assistant.runAssist(frames, { tabId: tab.id, page, carrier }));
    await flush();
  };
  return { pick, frames, page, assist };
}
