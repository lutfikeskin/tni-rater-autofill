// Record premium evidence without repeating what the layout already saw.
import { knownStep } from '../../../src/usage.js';
import { notePremium, premiumHere } from '../../../src/premium.js';
import * as usage from '../../usage-log.js';
import { stepOfResults } from '../fill-checks.js';
import { quoteOwnerIssue } from '../quote-owner.js';
/** @import { CarrierConfig, FillReport } from '../../../types.js' */

// The last premium logged per quote, tab and carrier (notePremium).
const premiumsSeen = new Map();

// The current premium a fill saw on a premium page (pagekit report.premium), logged with the same
// guards, dedupe (premiumsSeen) and event shape as captureLayout so a fill that navigates or opens
// a new tab before captureLayout lands still logs quote_premium (#584, #585).
/** @param {{ carrier: CarrierConfig, [key: string]: any }} ctx @param {FillReport[]} frames @param {any[]} results */
function noteFillPremium(ctx, frames, results) {
  if (ctx.carrier.practice) return;
  if (frames.some((f) => f?.stopStep)) return;
  // A quote not shown to be this intake's (opened from the carrier's list, or the last client's) has
  // another client's premium: never logged as this intake's.
  if (quoteOwnerIssue(ctx.tabId)) return;
  const session = ctx.ids?.session ?? usage.currentSession()?.id;
  if (!session) return;
  const top = results?.find?.((r) => r.frameId === 0)?.result;
  const premium = top !== undefined ? top?.premium : frames.find((f) => f?.premium)?.premium;
  if (!premium) return;
  const step = ctx.carrier.layoutSteps
    ? (top !== undefined ? stepOfResults(ctx.carrier, results) : knownStep(ctx.carrier, frames.find((f) => f?.stepKey)?.stepKey))
    : undefined;
  if (step && ctx.carrier.stopSteps?.[step]) return;
  if (!premiumHere(ctx.carrier, ctx.page, step)) return;
  notePremium({
    key: `${session}|${ctx.tabId}|${ctx.carrier.id}`,
    step: step ?? null,
    seen: premiumsSeen,
    premium,
    log: (e) => {
      if (usage.currentSession()?.id !== session) return false;
      usage.log({ carrier: ctx.carrier.id, page: ctx.page, view: ctx.view, ...e });
      return true;
    },
  });
}

export { premiumsSeen, noteFillPremium };
