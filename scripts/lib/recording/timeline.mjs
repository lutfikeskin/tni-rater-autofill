import { isAnswer, isAction, isPress, isWait, timedWait } from './events.mjs';
import { actions } from './actions.mjs';

/** The top frame's pages and steps, in order, each with its events. */
function segments(events) {
  const out = [];
  let current = null;
  const open = (e, page, step) => {
    current = { page, step, start: e.t, events: [] };
    out.push(current);
  };
  for (const e of events) {
    const top = (e.frame ?? 0) === 0;
    // A new document (`injectedAt`: the trace was in from its load) opens its own step even on the
    // same page and step, so a reload's load is told as its own (review of PR #397).
    if (
      top &&
      e.kind === 'page' &&
      (!current ||
        e.injectedAt != null ||
        e.page !== current.page ||
        (e.step ?? null) !== current.step)
    )
      open(e, e.page, e.step ?? null);
    else if (top && e.kind === 'step' && current && (e.step ?? null) !== current.step)
      open(e, current.page, e.step ?? null);
    else if (!current) open(e, e.page ?? '(before the first page event)', null);
    // The fill's wait or answer is logged when it ends: one begun on an earlier step (the wait after
    // Continue, which ends on the next page) is told on the step it began on, not before its start.
    const begun =
      e.kind === 'kit' && typeof e.start === 'number' && e.start < current.start
        ? out.findLast((x) => x.start <= e.start)
        : null;
    (begun ?? current).events.push(e);
  }
  return out;
}

/**
 * A recording read once for the report and the summary: its events in order, each fill's `ms`, each
 * wait's `slack` and each answer's own wait worked out, its start and end, and its steps (`told`,
 * each with its lines, its end and what left it).
 */
export function prepared({ manifest, events }, waitNames) {
  const ordered = [...events].sort(
    (a, b) => a.t - b.t || (a.frame ?? 0) - (b.frame ?? 0) || (a.seq ?? 0) - (b.seq ?? 0),
  );
  // How long each fill ran, on its end.
  let began = null;
  for (const e of ordered) {
    if (e.kind !== 'fill') continue;
    if (e.on) began = e.t;
    else if (began != null) {
      e.ms = e.t - began;
      began = null;
    }
  }
  // Each wait's slack: how long it went on after the page's last change or request (all of it when
  // the page was quiet from its start), in its own frame: a wait watches its own document, so another
  // frame's change didn't hold it. A burst's time since the last action before it.
  // An answer is an action from when it began (its event comes once its wait is over).
  const requests = ordered.filter((e) => e.kind === 'request');
  const activity = ordered
    .filter((e) => e.kind === 'burst' || e.kind === 'request')
    .map((e) => ({ at: e.end ?? e.t, frame: e.frame ?? 0 }));
  const actionTimes = ordered.filter(isAction).map((e) => (isAnswer(e) ? (e.start ?? e.t) : e.t));
  for (const e of ordered) {
    if (timedWait(e)) {
      const waitEnd = e.start + e.ms;
      e.slack =
        waitEnd -
        activity.reduce(
          (m, a) => (a.frame === (e.frame ?? 0) && a.at <= waitEnd && a.at > m ? a.at : m),
          e.start,
        );
      // What the wait saw itself (REC-02): the attributes it watches, a busy page, an undefined
      // component, a request going; the trace sees none of them. The later of the two counts, and a
      // disagreement is said (`slackTrace`). A recording from before has the trace's alone.
      if (typeof e.lastChange === 'number' || typeof e.lastHeld === 'number') {
        const kitLast = Math.min(
          waitEnd,
          Math.max(e.start, e.lastChange ?? e.start, e.lastHeld ?? e.start),
        );
        if (waitEnd - kitLast < e.slack) {
          e.slackTrace = e.slack;
          e.slack = waitEnd - kitLast;
        }
      }
      // A request is said as it ends (its event's `t` is its start): one in the wait's frame that began
      // before the wait ended and ended after it was still running then, so none of the wait is
      // slack (review of PR #481).
      e.running = requests.some(
        (r) => (r.frame ?? 0) === (e.frame ?? 0) && r.t < waitEnd && (r.end ?? r.t) > waitEnd,
      );
      if (e.running) e.slack = 0;
    }
    if (e.kind === 'burst') {
      const last = actionTimes.reduce((m, a) => (a < e.t && (m == null || a > m) ? a : m), null);
      if (last != null) e.sinceAction = e.t - last;
    }
  }
  // Each answer's own wait: the frame's answer wait that ran between the answer's start and its event,
  // said by then (a wait said after the answer is the next answer's, though it began in the same ms).
  const answerWaits = ordered.filter(
    (e) => isWait(e) && e.why === 'answer' && typeof e.start === 'number',
  );
  for (const e of ordered) {
    if (!isAnswer(e) || typeof e.start !== 'number') continue;
    e.answerWait =
      answerWaits.findLast(
        (w) =>
          (w.frame ?? 0) === (e.frame ?? 0) && w.start >= e.start && w.start <= e.t && w.t <= e.t,
      ) ?? null;
  }
  const t0 = Date.parse(manifest.started) || ordered[0]?.t || 0;
  const end = Date.parse(manifest.ended) || ordered.at(-1)?.t || t0;
  const segs = segments(ordered);
  const told = segs.map((s, i) => {
    const next = segs[i + 1]?.start ?? end;
    // In time order: a wait moved here from a later step is logged after this step's own lines.
    const lines = actions(s.events, waitNames).sort((x, y) => x.t - y.t);
    // Left by the last button pressed on it: the agent's (a trusted click) or the extension's (the
    // kit's press), whichever came last (REC-13, 2026-11-07: the agent's earlier click was named when
    // the fill pressed Continue, and a step only the fill left showed none).
    const leftBy = s.events
      .filter((e) => e.button && ((e.kind === 'click' && e.trusted !== false) || isPress(e)))
      .reduce((last, e) => (!last || e.t >= last.t ? e : last), null);
    return { s, lines, next, leftBy, n: i + 1 };
  });
  return { ordered, t0, end, told };
}
