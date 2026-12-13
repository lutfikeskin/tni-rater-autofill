// @ts-check
/** @import { FillOptions, FillReport, PlanStep } from '../../types.js' */
import { kitTrace, setTracing, traceReset, traceTail } from './trace.js';
import { perfNow, tallyWaits, waitsTallied } from './adapter.js';

// The events a fill's timeline keeps: the last waits, presses and answers before it halted.
const TIMELINE_EVENTS = 40;

/** @returns {import('../../types.js').TimelineEvent[]} */
export const timeline = () => traceTail(TIMELINE_EVENTS);

/**
 * A fill asked with trace (the developer recording) says what it does while it runs. Every fill
 * keeps its waits, presses and answers (trace.js), and one that halted or failed an answer carries
 * the last of them as its `timeline` (audit 2026-11-07, ENG-07).
 * @param {PlanStep[]} plan
 * @param {FillOptions} options
 * @param {() => Promise<FillReport>} execute
 * @returns {Promise<FillReport>}
 */
export async function tracedFill(plan, options, execute) {
  setTracing(!!options?.trace);
  traceReset();
  kitTrace('run', { on: true, steps: plan?.length ?? 0 });
  // How long the page was hidden while it filled (`hiddenMs`, only when it was): Chrome slows a
  // hidden tab's timers, which the fill's waits run on (audit 2026-11-07, FLOW-12). Measured, not
  // worked around.
  let hiddenMs = 0;
  let hiddenSince = document.visibilityState === 'hidden' ? perfNow() : null;
  const seen = () => {
    if (document.visibilityState === 'hidden') hiddenSince ??= perfNow();
    else if (hiddenSince != null) {
      hiddenMs += perfNow() - hiddenSince;
      hiddenSince = null;
    }
  };
  /** @type {FillReport | undefined} */
  let report;
  try {
    document.addEventListener('visibilitychange', seen);
    tallyWaits();
    report = await execute();
    // How it ended, as counts (REC-01): what failed, was left for the agent, held Continue or was
    // new to the rules. Which ones, and why, are in the usage log's fill_field events, which a
    // recording copies in.
    kitTrace('run', {
      on: false,
      filled: report?.filled?.length ?? 0,
      halted: !!report?.halted,
      failed: report?.failed?.length ?? 0,
      leftRequired: report?.leftRequired?.length ?? 0,
      blockers: report?.blockers?.length ?? 0,
      unknown: report?.unknown?.length ?? 0,
    });
    if (hiddenSince != null) hiddenMs += perfNow() - hiddenSince;
    if (report && hiddenMs >= 1) report.hiddenMs = Math.round(hiddenMs);
    if (report && (report.halted || report.failed?.length)) report.timeline = timeline();
    return report;
  } finally {
    // Its waits by what they were for (REC-09): the usage log's fill_run sums them over its frames.
    const waits = waitsTallied();
    if (report && waits) report.waits = waits;
    document.removeEventListener('visibilitychange', seen);
    setTracing(false);
  }
}
