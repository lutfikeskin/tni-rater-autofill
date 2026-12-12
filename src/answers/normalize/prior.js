// @ts-check
import { quotedCarriersOf, priorInsuranceAssumed, priorPolicyExpiredBy } from '../../util.js';
import { chk } from './row-checks.js';

/** The check for a current policy with a carrier the panel quotes. */
export function priorQuotedChecks(prior) {
  // The current commercial auto policy is with a carrier the panel quotes (TNI, 2026-10-26: answer
  // to PR question 9: said on the intake check screen, so the agent doesn't fill that carrier's
  // pages for nothing; question 18: commercial auto only, util.js quotedCarrierPolicy). Named,
  // since an intake isn't tied to one carrier; in red (`alert`), and a warning only (question 19):
  // filling goes on. The panel shows it only on that carrier's site (checkShown; TNI, 2026-10-27),
  // and the carrier's pages say it again (W44-27).
  const quoted = quotedCarriersOf(prior);
  return quoted.length
    ? [
        {
          code: 'prior.carrier-is-quoted',
          path: 'priorInsurance[0].carrier',
          level: 'check',
          alert: true,
          msg: `Current insurance is with ${quoted.join(' and ')}: a ${quoted.join(' or ')} quote may be declined or routed. Check with the client first.`,
        },
      ]
    : [];
}
export const priorPersonalAutoNotes = (prior) =>
  prior.type === 'Personal Auto'
    ? [
        {
          code: 'prior.personal-auto',
          path: 'priorInsurance[0].type',
          level: 'info',
          msg: 'Current insurance is a personal auto policy — no prior commercial coverage.',
        },
      ]
    : [];

/** The check for a current policy with boxes left blank. */
export function priorIncompleteChecks(record, prior) {
  // TNI (2026-10-26, W44-29): any box filled is proof of prior insurance, 1-3 years (util.js
  // priorInsuranceAssumed), and the agent is told at the start which boxes are blank.
  const missing = [
    ['policy type', prior.type],
    ['carrier', prior.carrier],
    ['limit', prior.limit],
    ['expiration date', prior.expiration],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (!missing.length) return [];
  const named =
    missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}` : missing[0];
  return [
    chk(
      'prior.incomplete',
      'priorInsurance[0]',
      priorInsuranceAssumed(record, prior)
        ? `Current insurance: missing the ${named}. Proof of prior insurance (1-3 years) is assumed (TNI); get the rest from the client.`
        : `Current insurance: missing the ${named}. Confirm before quoting.`,
    ),
  ];
}

/** The check for a current policy expired by today's date or the application date. */
export function priorExpiredChecks(record, prior) {
  // Expired by today's date or the application date: the carriers' rules read it the same way
  // (priorPolicyExpired; the maintainer, 2026-11-07, audit DATA-02), so the check names the date.
  const { byToday, byApplication } = priorPolicyExpiredBy(record, prior);
  if (!byToday && !byApplication) return [];
  const applied = record.applicant?.applicationDate;
  const before = byApplication
    ? byToday
      ? 'before the application date and today'
      : 'before the application date'
    : applied
      ? `before today, though after the application date ${applied}`
      : 'before today';
  return [
    chk(
      'prior-expiration.expired',
      'priorInsurance[0].expiration',
      `Expired ${prior.expiration}, ${before}: an expired policy is not current insurance. Review it.`,
    ),
  ];
}
