// Handle page transitions and schedule work revealed by a fill.
import { fillAddress } from '../../../src/shared/fill-address.js';
import * as usage from '../../usage-log.js';
import { switchOn } from '../core/controls.js';
import { keepJournal } from '../core/journal.js';
import { state } from '../core/state.js';
import { runKit } from './kit.js';
import { pageOf } from '../usage/watch.js';
import { tabMaps } from '../coordinator/sessions.js';
import { fillCurrent } from '../fill-checks.js';
import { continuedKey, openFillDocument } from './documents.js';
/** @import { FillReport } from '../../../types.js' */

/**
 * @param {{
 *   scheduleAutoFill: typeof import('../coordinator.js').scheduleAutoFill,
 *   runAssist: typeof import('../assistant.js').runAssist,
 *   fillProblem: typeof import('../coordinator.js').fillProblem,
 *   fillPage: typeof import('../fill.js').fillPage,
 * }} actions
 */
export function followUps({ scheduleAutoFill, runAssist, fillProblem, fillPage }) {
  // Bookkeeping after a fill: a click that opens more
  // questions (cargo "+", Add a commodity) gets a follow-up fill once the page has drawn them.
  // Returns whether that follow-up fill is coming.
  /** @param {FillReport[]} frames */
  function afterFill(frames, { tabId = state.tab?.id, carrier, page, tabUrl = state.tab?.url, run = null, intake = state.intake, revision = state.intakeRevision, active = state.active }) {
    const ctx = { tabId, carrier, page, run, intake, revision, tabUrl };
    if (typeof openFillDocument === 'function') openFillDocument(frames, { carrier, tabUrl });
    const maps = tabMaps(tabId);
    // A helper found already done on the page (alreadyShown) clicked nothing: no follow-up for it.
    const clicked = frames.some((f) => (f.actions ?? []).some((a) => !a.alreadyShown));
    const moved = frames.some((f) => f.navigatedTo || f.advanced || f.halted);
    const advanced = frames.find((f) => f.advanced && f.signatureBefore != null);
    // Scoped by the step the fill continued from, as the kit read it (the tab's step is noted later);
    // per form and button where the carrier continues a step so (advance `byForm`: advanceKey).
    const doneKey = continuedKey(frames, page, carrier, active);
    if (doneKey) maps.doneSteps.add(doneKey);
    // Keep the origin's bookkeeping, but never start helpers or Continue work in another tab.
    if (!fillCurrent(ctx)) return false;
    if (clicked && !moved) setTimeout(() => {
      if (fillCurrent(ctx) && fillAddress(state.tab?.url) === fillAddress(tabUrl) && pageOf(state.tab?.url) === page) scheduleAutoFill(page);
    }, 900);
    if (advanced) watchNextStep(carrier, page, advanced.signatureBefore, doneKey, run, ctx);
    return clicked && !moved && !state.autoPaused && switchOn('autoFollowUps', 'auto-followups');
  }

  // Luna is asked once the page has stopped changing: after the last follow-up fill of a helper
  // chain (cargo "+", Add a commodity), and never about a page the fill has just left
  // (2026-10-05: asked while the cargo follow-up still ran, its answer came back stale).
  function assistAfterFill(frames, ctx, followUp) {
    const moved = frames.some((f) => f.navigatedTo || f.advanced);
    const wait = followUp && !moved ? ctx.page : null;
    // The agent switched rater tabs while this fill ran: its marker goes to its own tab's session.
    if (state.tab?.id !== ctx.tabId) {
      const saved = state.tabSessions.get(ctx.tabId);
      if (saved) saved.assistPage = wait;
      return;
    }
    state.assistPage = wait;
    if (!followUp && !moved) runAssist(frames, ctx);
  }

  // After Continue on an application that keeps one address for every step (AmWINS' Save &
  // Continue), no page_view comes: wait until the questions on screen have changed (and stopped
  // changing), then fill the new step. If the address changes instead, page_view handles it. Never
  // fills the old step again, so Continue can't be clicked twice.
  // A Continue that didn't take (the page neither moved nor changed for about 6 s, and isn't
  // loading) is tried once more: Progressive's Change Payment Plan lost one while it redrew.
  // When the second click doesn't take either, automatic filling pauses and the agent is told
  // (audit 2026-10-08, finding 6): until then the lost Continue went unreported.
  // A carrier without the retry (`continueRetry: false`: GEICO, FL live run 4, 2026-10-21, where the
  // retry sent Next again while GEICO still worked on the first) is never clicked again: its page
  // may load for up to a minute, and a quiet page that hasn't moved for about 18 s is the agent's.
  // `doneKey`: the continued step's entry in state.doneSteps (see stepScope); `run`: the fill's.
  // The page is read every 150 ms, and the new step is filled once three reads in a row (300 ms) show
  // the same questions: the same 300 ms as when it was read every 300 ms and two reads had to agree,
  // which made the new step wait 0.6 s at least (0.63 s on GEICO's 114 fills after a Continue since
  // 2026-10-15). The patience is counted in reads as before: about 6 s (18 s without the retry) of a
  // page unchanged since the Continue, 30 s (60 s) in all.
  async function watchNextStep(carrier, page, before, doneKey = null, run = null, ctx = { tabId: state.tab?.id, intake: state.intake, revision: state.intakeRevision, tabUrl: state.tab?.url }) {
    const tabId = ctx.tabId;
    const watching = () => fillCurrent(ctx) && pageOf(state.tab?.url) === page &&
      fillAddress(state.tab?.url) === fillAddress(ctx.tabUrl) &&
      (switchOn('autoFollowUps', 'auto-followups') || switchOn('autoPages', 'auto-pages'));
    if (!watching()) return;
    let last = null;
    let same = 0;
    let unchanged = 0;
    const retries = carrier.continueRetry !== false;
    const patience = retries ? 40 : 120;
    for (let i = 0; i < (retries ? 200 : 400); i++) {
      await new Promise((r) => setTimeout(r, 150));
      if (!watching() || !state.intake) return;
      let now = null;
      try {
        // While the page saves / reloads (its loading overlay) the step isn't ready yet. A frame without
        // the kit (its document replaced after the kit went in) reads as nothing, as the snapshot reads do.
        // The top frame's only: the step is read there.
        const results = await runKit(tabId, carrier, () => { const kit = globalThis.__raterKit; return !kit || kit.busy() ? null : kit.signature(); }, [], [0]);
        now = results.find((r) => r.frameId === 0)?.result ?? null;
      } catch { return; }
      if (!watching()) return;
      same = now === last ? same + 1 : 0;
      last = now;
      if (now != null && now !== before && same >= 2) {
        if (state.filling) state.pagePending = { tabId: ctx.tabId, page };
        else fillPage({ auto: 'page' });
        return;
      }
      unchanged = now != null && now === before ? unchanged + 1 : 0;
      if (retries && unchanged >= patience && doneKey && !state.filling && !state.advanceRetried.has(doneKey)) {
        state.advanceRetried.add(doneKey);
        state.doneSteps.delete(doneKey);
        keepJournal(tabId, { dropped: [`step:${doneKey}`] });
        fillPage({ auto: 'page', retried: doneKey });
        return;
      }
      if (unchanged >= patience && doneKey && !state.filling && (!retries || state.advanceRetried.has(doneKey))) {
        state.autoPaused = true;
        keepJournal(tabId);
        fillProblem({ tabId, page, carrier }, 'Continue didn\'t take: click it yourself.');
        if (!carrier.practice) usage.log({ type: 'fill_error', carrier: carrier.id, page, ...(run ? { run } : {}), auto: 'page', error: 'continue did not take' });
        return;
      }
    }
  }

  return { afterFill, assistAfterFill };
}
