// Record fill events and errors using the fingerprints stamped by the build.
import { redactionTerms } from '../../../src/plan.js';
import { fillEvents, loggedTimeline, redactor } from '../../../src/usage.js';
import * as usage from '../../usage-log.js';
import { state } from '../core/state.js';
import { runKit } from '../fill/kit.js';
import { fillErrorText, stepOfResults } from '../fill-checks.js';
import { noteFillPremium } from './premium.js';
/** @import { CarrierConfig, FillReport } from '../../../types.js' */

/**
 * @param {{
 *   rulesVersion: string | null,
 *   carrierRulesOf: (id?: string) => string | undefined,
 *   fillProblem: ReturnType<typeof import('./steps.js').quoteSteps>['fillProblem'],
 * }} actions
 */
export function fillEvidence({ rulesVersion, carrierRulesOf, fillProblem }) {
  // A correction (the same intake, a later revision): the fill went on with the answers it started
  // with, so the page was filled from the intake as it was before the correction.
  function noteStaleFill(ctx) {
    logFillError(ctx, 'stale: intake changed during the fill');
    fillProblem(ctx, state.intake === ctx.intake
      ? 'You corrected the intake during the fill: this page may hold answers from before the correction. Check it, then fill again.'
      : 'The intake changed during the fill: the page may hold earlier answers. Check it, then fill again.');
  }
  // Chrome also returns null for an exception in the page. Only promise that
  // nothing was filled when the page check rejected the plan before it ran.
  function notePageMoved(ctx, results = []) {
    if (ctx.auto) return;
    if (results.some((r) => r.frameId === 0 && r.result == null)) {
      logFillError(ctx, 'no fill result from the main frame');
      fillProblem(ctx, 'The page did not report the fill result. Check the answers on the page before trying again.', 'notice');
      return;
    }
    if (results.some(({ result }) => result?.halted || result?.filled?.length || result?.actions?.length || result?.advanced)) {
      logFillError(ctx, 'page changed during the fill');
      fillProblem(ctx, 'The page changed during filling. Check the quote and any answers already entered before filling again.', 'notice');
      return;
    }
    logFillError(ctx, 'page moved before the fill began');
    fillProblem(ctx, 'The page changed before the fill began. Nothing was filled or clicked; fill the page in front.', 'notice');
  }

  // The events of a fill, redacted with the intake it filled from.
  /** @param {{ carrier: CarrierConfig, [key: string]: any }} ctx @param {FillReport[]} frames */
  // `plan`: the plan the fill was given, for each answer's rule concept and TNI entry.
  function logFill(ctx, frames, results, started, plan = null) {
    if (ctx.carrier.practice) return;
    // The kept answers logged in this quote (fillEvents' keptLogged): a new usage session, a new set.
    const session = usage.currentSession()?.id ?? null;
    if (state.keptLogged?.session !== session) state.keptLogged = { session, seen: new Set() };
    const redact = redactor(redactionTerms(ctx.intake.record));
    state.lastRuns?.set(`${ctx.tabId}|${ctx.page}`, { run: ctx.run, at: Date.now(), step: stepOfResults(ctx.carrier, results),
      blockers: frames.flatMap((f) => f.blockers ?? []).slice(0, 6).map((b) => redact(String(b)).slice(0, 120)) });
    // Why a unit list's Looks Good wasn't among the buttons (pickUnitToAdd), with the kit's blockers.
    usage.log(...fillEvents(ctx.listNote ? [...frames, { blockers: [ctx.listNote] }] : frames, {
      carrier: ctx.carrier.id, page: ctx.page, view: ctx.view, overwrite: ctx.overwrite, auto: ctx.auto, ms: Date.now() - started,
      redact: redactor(redactionTerms(ctx.intake.record)), keySalt: usage.currentSession()?.keySalt,
      run: ctx.run, rules: rulesVersion ?? undefined, carrierRules: carrierRulesOf(ctx.carrier.id), settings: ctx.settings, step: stepOfResults(ctx.carrier, results), defaultsHash: ctx.defaultsHash, background: !!ctx.background, retried: !!ctx.retried,
      keptLogged: state.keptLogged.seen, plan,
    }));
    noteFillPremium(ctx, frames, results);
  }
  // A rejected fill has no fill_run result to carry its rule version and switches. `timeline`: the
  // kit's last waits, presses and answers, where the page still has them (fillTimeline).
  function logFillError(ctx, error, timeline = null) {
    if (ctx.carrier.practice) return;
    const logged = timeline ? loggedTimeline(timeline, redactor(redactionTerms(ctx.intake?.record ?? {})), usage.currentSession()?.keySalt) : undefined;
    usage.log({ type: 'fill_error', carrier: ctx.carrier.id, page: ctx.page, run: ctx.run,
      rules: rulesVersion ?? undefined, ...(carrierRulesOf(ctx.carrier.id) ? { carrierRules: carrierRulesOf(ctx.carrier.id) } : {}), settings: ctx.settings, ...(ctx.defaultsHash ? { defaultsHash: ctx.defaultsHash } : {}), auto: ctx.auto, ...(ctx.retried ? { retried: true } : {}), error: fillErrorText(ctx, error),
      ...(logged ? { timeline: logged } : {}), ...ctx.ids });
  }
  // The timeline of a fill whose report never came back (its call rejected): read from the kit in
  // the tab's frames, the first that has one; none from a page gone or slow to answer (a second).
  async function fillTimeline(ctx) {
    if (ctx.carrier?.practice) return null;
    try {
      const frames = await Promise.race([
        runKit(ctx.tabId, ctx.carrier, () => globalThis.__raterKit?.timeline?.() ?? null),
        new Promise((resolve) => { setTimeout(() => resolve([]), 1000); }),
      ]);
      return frames.map((f) => f?.result).find((t) => Array.isArray(t) && t.length) ?? null;
    } catch { return null; }
  }

  return { logFill, logFillError, fillTimeline, noteStaleFill, notePageMoved };
}
