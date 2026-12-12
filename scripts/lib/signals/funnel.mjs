import { carrierRefusal, reportsOf } from '../carrier-reports.mjs';
import { pageOf, pageKey, tally, median, top } from './keys.mjs';
/** @import { ReportEvent } from './keys.mjs' */

// Where a quote is done, per carrier (carrier-reports.mjs finalPage, finalClick): a heuristic for
// the weekly numbers, not a carrier's definition. The panel's own page strip (a carrier's
// `quoteSteps`) is a separate list.
const finalPage = (carrier, page) => !!reportsOf(carrier)?.finalPage.test(page ?? '');
const finalClick = (e) => {
  const c = reportsOf(e.carrier)?.finalClick;
  return (
    e.type === 'agent_click' &&
    !!c &&
    c.page.test(e.page) &&
    c.text.test(String(e.text ?? '').trim())
  );
};
// A carrier's login page reached in the middle of a quote: the carrier's session ran out.
const loginPage = (e) => !!reportsOf(e.carrier)?.loginPage.test(e.page ?? '');

/**
 * How each quote ended on each carrier it went to: done (its final page or final click, after this
 * quote's own fill there), declined (the carrier stopped it), or stopped at its last page; with its
 * first and last carrier event, and how often the carrier's login came up in the middle (its
 * session ran out). Shared by the weekly numbers and the quoting history warehouse (warehouse.mjs).
 * @param {ReportEvent[]} events  in time order
 * @param {Set<string>} quotes  the sessions to report
 * @returns {{carrier, session, first: number, last: number, lastPage: string|null, done: boolean, declined: boolean, logins: number, seenWork: boolean}[]}
 */
export function quoteOutcomes(events, quotes) {
  const perQuote = new Map();
  for (const e of events) {
    if (!quotes.has(e.session) || !e.carrier || !e.page) continue;
    const k = `${e.carrier}|${e.session}`;
    const q = perQuote.get(k) ?? {
      carrier: e.carrier,
      session: e.session,
      first: Date.parse(e.t),
      last: Date.parse(e.t),
      lastPage: null,
      done: false,
      declined: false,
      logins: 0,
      seenWork: false,
    };
    const t = Date.parse(e.t);
    q.first = Math.min(q.first, t);
    q.last = Math.max(q.last, t);
    const page = pageOf(e);
    if (['page_view', 'fill_run', 'page_layout', 'fill_field', 'field_change'].includes(e.type))
      q.lastPage = page;
    if (e.type === 'fill_run') q.seenWork = true;
    // Only after this quote's own fill: the page the panel opens on may be the previous client's
    // confirmation, or an old quote the agent reopened.
    if (q.seenWork && (finalPage(e.carrier, page) || finalPage(e.carrier, e.page) || finalClick(e)))
      q.done = true;
    // Only the carrier's refusal (carrier-reports.mjs carrierRefusal: Progressive's DeclinationNotice,
    // GEICO's referral); a stop step (GEICO's, a final page) is the agent's part of a quote that got
    // there, and GEICO's Add USDOT Number screen waits on the agent's answer (W48-03).
    if (e.type === 'fill_run' && (e.blockerList ?? []).some((b) => carrierRefusal(e.carrier, b)))
      q.declined = true;
    if (e.type === 'page_view' && loginPage(e) && q.seenWork) q.logins++;
    perQuote.set(k, q);
  }
  return [...perQuote.values()];
}

/** @param {ReportEvent[]} events @param {Set<string>} inPeriod */
export function progression(events, inPeriod) {
  // How far quotes got: per carrier, how many of the period's quotes reached each page (a
  // one-address application's steps as pages; a heading's counts masked), in the order quotes
  // usually reach them (the median of each page's place among a quote's pages on that carrier).
  const funnel = new Map();
  const reached = new Map();
  for (const e of events) {
    if (
      !inPeriod.has(e.session) ||
      !e.carrier ||
      !e.page ||
      !['page_view', 'fill_run', 'page_layout', 'fill_field'].includes(e.type)
    )
      continue;
    const k = pageKey(e);
    const s = reached.get(k) ?? new Map();
    if (!s.has(e.session)) s.set(e.session, Date.parse(e.t));
    reached.set(k, s);
  }
  const visits = new Map();
  for (const [k, s] of reached) {
    const carrier = k.split('|')[0];
    for (const [session, t] of s) {
      const v = visits.get(`${carrier}|${session}`) ?? [];
      v.push([k, t]);
      visits.set(`${carrier}|${session}`, v);
    }
  }
  const place = new Map();
  const onCarrier = new Map();
  for (const [cs, v] of visits) {
    tally(onCarrier, cs.split('|')[0]);
    v.sort((a, b) => a[1] - b[1]).forEach(([k], i) => place.set(`${k}|${cs.split('|')[1]}`, i));
  }
  for (const [k, s] of reached) {
    const [carrier, page] = k.split('|');
    const ranks = [...s.keys()]
      .map((session) => place.get(`${k}|${session}`))
      .sort((a, b) => a - b);
    const list = funnel.get(carrier) ?? { quotes: onCarrier.get(carrier) ?? 0, pages: [] };
    list.pages.push({ page, quotes: s.size, rank: ranks[Math.floor(ranks.length / 2)] });
    funnel.set(carrier, list);
  }
  for (const list of funnel.values())
    list.pages.sort((a, b) => a.rank - b.rank || b.quotes - a.quotes);

  const perQuote = quoteOutcomes(events, inPeriod);
  const outcomes = {};
  for (const q of perQuote) {
    const o = (outcomes[q.carrier] ??= {
      quotes: 0,
      done: 0,
      declined: 0,
      stopped: new Map(),
      minutes: [],
      loginInterrupted: 0,
    });
    o.quotes++;
    if (q.done) {
      o.done++;
      o.minutes.push((q.last - q.first) / 60000);
    } else if (q.declined) o.declined++;
    else tally(o.stopped, q.lastPage ?? '?');
    if (q.logins) o.loginInterrupted++;
  }
  for (const o of Object.values(outcomes)) {
    o.medianMinutesDone = median(o.minutes);
    delete o.minutes;
    o.stopped = top(o.stopped, 8);
  }

  return {
    reached,
    perQuote,
    outcomes,
    funnel: Object.fromEntries(
      [...funnel].map(([c, list]) => [c, { quotes: list.quotes, pages: list.pages.slice(0, 25) }]),
    ),
  };
}
