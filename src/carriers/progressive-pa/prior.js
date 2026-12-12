// @ts-check

/**
 * One prior-limit amount in dollars: "$1M", "500K", "1,000,000", "300", "1000". A bare number
 * below 10000 is in thousands (how the intake writes "100/300" and "1000 CSL"); k is thousands, M
 * millions; 10000 and up is dollars. Anything else is null.
 * @param {string} text
 */
function priorLimitDollars(text) {
  const m = text.trim().match(/^\$?\s*(\d[\d,]*(?:\.\d+)?)\s*([km])?$/i);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = m[2]?.toLowerCase();
  return unit === 'm' ? n * 1_000_000 : unit === 'k' ? n * 1000 : n < 10_000 ? n * 1000 : n;
}

const PRIOR_BI_STATE_MIN = 'State Minimum Limits';
const PRIOR_BI_ABOVE_MIN = 'Greater than State Minimum, Less than 100/300 or 100 CSL';
const PRIOR_BI_MID = 'Greater than or Equal to 100/300 or 100 CSL, Less than 250/500 or 300 CSL';
const PRIOR_BI_TOP = 'Greater than or Equal to 250/500 or 300 CSL';
const PRIOR_BI_B_LOW = 'Less than or Equal to 25/50 or 60 CSL';
const PRIOR_BI_B_HIGH = 'Greater than 25/50 or 60 CSL, Less than 100/300 or 100 CSL';
// IL and NC drop "or 100 CSL" from the middle tier; IA and MD have a 50/100 tier, and IA also a
// tier between State Minimum and 50/100.
const PRIOR_BI_MID_NO_CSL = 'Greater than or Equal to 100/300, Less than 250/500 or 300 CSL';
const PRIOR_BI_50_100 = 'Greater than or Equal to 50/100, Less than 100/300 or 100 CSL';
const PRIOR_BI_IA_LOW = 'Greater than State Minimum, Less than 50/100';

/**
 * Map intake prior BI limit to Progressive PA's tiers. The page's list differs by state (events
 * through 2026-12-04): TX/TN "State Minimum Limits", "Greater than State Minimum, Less than 100/300
 * or 100 CSL", the 100/300 and 250/500 tiers; KY has no State Minimum option but numeric wording
 * ("Less than or Equal to 25/50 or 60 CSL", "Greater than 25/50 or 60 CSL, Less than 100/300 ...");
 * IL/NC have State Minimum, 100/300 (no "or 100 CSL") and 250/500 only; IA adds "Greater than State
 * Minimum, Less than 50/100" and "Greater than or Equal to 50/100, Less than 100/300 or 100 CSL";
 * MD has State Minimum, that 50/100 tier, 100/300 and 250/500. The value is the TX/TN wording and
 * the aliases are the other lists' wording for the same range, in order; a page offers one list, so
 * the tier is the one option that reads so, and a range the page has no option for is the agent's.
 * TNI's rules: the state minimum is always worded, so only "State Minimum" picks that tier and any
 * numbered limit (30/60 and 50/100 alike) is above it (2026-12-07); where the page has no State
 * Minimum option (KY), "State Minimum" picks the page's lowest option (2026-12-07).
 * @param {string | null | undefined} limit
 * @returns {{ value: string, aliases: string[] } | null}
 */
export function priorBiTier(limit) {
  const s = String(limit ?? '').trim();
  if (!s) return null;
  if (/^state\s+minimum\b/i.test(s))
    return { value: PRIOR_BI_STATE_MIN, aliases: [PRIOR_BI_B_LOW] };

  // A single amount is a combined single limit ("$1M", "300 CSL"); two amounts split per
  // person/per accident, and a third (property damage) is ignored.
  const parts = s.replace(/\s*csl$/i, '').split('/');
  const dollars = parts.map(priorLimitDollars);
  if (dollars.some((d) => d === null)) return null;
  const isSplit = parts.length > 1;
  if (isSplit && (parts.length > 3 || /csl/i.test(s))) return null;
  const [first = 0, second = 0] = /** @type {number[]} */ (dollars);
  if (isSplit && second < first) return null;

  if (isSplit ? first >= 250_000 && second >= 500_000 : first >= 300_000)
    return { value: PRIOR_BI_TOP, aliases: [] };
  if (isSplit ? first >= 100_000 && second >= 300_000 : first >= 100_000)
    return { value: PRIOR_BI_MID, aliases: [PRIOR_BI_MID_NO_CSL] };
  if (isSplit && first >= 50_000 && second >= 100_000)
    return { value: PRIOR_BI_ABOVE_MIN, aliases: [PRIOR_BI_B_HIGH, PRIOR_BI_50_100] };
  const setBLow = isSplit ? first <= 25_000 && second <= 50_000 : first <= 60_000;
  // A CSL over 60 and under 100 is no 50/100 split (nothing says which side of it): IA's and MD's
  // 50/100 tiers are not offered for it, so those pages leave it to the agent.
  const aliases = setBLow
    ? [PRIOR_BI_B_LOW, PRIOR_BI_IA_LOW]
    : isSplit
      ? [PRIOR_BI_B_HIGH, PRIOR_BI_IA_LOW]
      : [PRIOR_BI_B_HIGH];
  return { value: PRIOR_BI_ABOVE_MIN, aliases };
}

/** Map intake prior insurer duration to Progressive PA's 4 bands. @param {string | null | undefined} raw */
export function priorTenureBand(raw) {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!s) return null;
  const mo = s.match(/^(\d+(?:\.\d+)?)\s*(?:months?|mos?)$/);
  if (mo) {
    const n = Number(mo[1]);
    if (n < 12) return 'Less than 1 year';
    if (n < 36) return 'At least 1 year but less than 3 years';
    if (n < 60) return 'At least 3 years but less than 5 years';
    return '5 years or more';
  }
  if (/^less than 1 year$|^under 1\b/.test(s)) return 'Less than 1 year';
  if (/^1\s*-\s*3\s*years?$|^[12]\s*years?$/.test(s))
    return 'At least 1 year but less than 3 years';
  if (/^3\s*-\s*5\s*years?$|^[34]\s*years?$/.test(s))
    return 'At least 3 years but less than 5 years';
  if (/^5\+?\s*years?$|^(?:[5-9]|[1-9]\d)\s*years?$/.test(s)) return '5 years or more';
  return null;
}
