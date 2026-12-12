/** @import { TraceEvent } from '../../../types.js' */
import { secs } from './format.mjs';
import { failed, isAnswer, isWait, timedWait } from './events.mjs';

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/**
 * Where each step's time went, for a recording with the extension's account (kit events): how long
 * a fill ran, its answers, its waits for the page and their slack, the page's requests, and the time
 * without a fill (the person's, or nobody's).
 */
export function stepTimes(ordered, told, end) {
  const spans = [];
  for (const e of ordered) {
    if (e.kind !== 'fill' || (e.frame ?? 0) !== 0) continue;
    if (e.on) spans.push({ start: e.t, end });
    else if (spans.at(-1)) spans.at(-1).end = e.t;
  }
  const overlap = (from, to, a, b) => Math.max(0, Math.min(b, to) - Math.max(a, from));
  const filling = (a, b) => spans.reduce((sum, f) => sum + overlap(f.start, f.end, a, b), 0);
  // A wait (and its slack, its last part) counts in each step by the part of it on that step: one
  // begun on a step and ended on the next is split. Waits at the same time count once: the fill runs
  // in every frame, each waiting on its own (review of PR #257). An answer and a request count on
  // the step where they began.
  const union = (spans) =>
    spans
      .filter(([a, b]) => b > a)
      .sort((x, y) => x[0] - y[0])
      .reduce((out, [a, b]) => {
        const last = out.at(-1);
        if (last && a <= last[1]) last[1] = Math.max(last[1], b);
        else out.push([a, b]);
        return out;
      }, []);
  const waited = ordered.filter(timedWait);
  const waits = union(waited.map((e) => [e.start, e.start + e.ms]));
  const slacks = union(waited.map((e) => [e.start + e.ms - (e.slack ?? 0), e.start + e.ms]));
  const within = (list, a, b) => list.reduce((m, [from, to]) => m + overlap(from, to, a, b), 0);
  const answers = ordered.filter(isAnswer).map((e) => e.start ?? e.t);
  const requests = ordered.filter((e) => e.kind === 'request');
  const all = {
    screen: 0,
    filling: 0,
    answers: 0,
    waiting: 0,
    slack: 0,
    requests: 0,
    requestMs: 0,
    failed: 0,
  };
  const rows = told.map(({ s, next, n }) => {
    const on = (t) => t >= s.start && t < next;
    const theirs = requests.filter((e) => on(e.t));
    const row = {
      screen: next - s.start,
      filling: filling(s.start, next),
      answers: answers.filter(on).length,
      waiting: within(waits, s.start, next),
      slack: within(slacks, s.start, next),
      requests: theirs.length,
      requestMs: theirs.reduce((m, e) => m + (e.ms ?? 0), 0),
      failed: theirs.filter(failed).length,
    };
    for (const k of Object.keys(all)) all[k] += row[k];
    return { s, n, row };
  });
  return { rows, all };
}

/**
 * **Where the time went**, per step and in all (stepTimes).
 * @param {TraceEvent[]} ordered
 * @param {{s: {start: number, page: string, step?: string|null}, next: number, n: number}[]} told
 * @param {number} end
 */
export function timeTable(ordered, told, end) {
  const { rows, all } = stepTimes(ordered, told, end);
  const out = [
    '## Where the time went',
    '',
    "Filling: while a fill ran. Waiting: the fill waiting for the page, after its answers too; slack: the part after the page's last change or request. Without a fill: the person's time, or nobody's.",
    '',
    '| # | Page · step | On screen | Filling | Answers | Waiting | Slack | Page requests | Without a fill |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  const cells = (r) =>
    `${secs(r.screen)} | ${secs(r.filling)} | ${r.answers} | ${secs(r.waiting)} | ${secs(r.slack)} | ${r.requests} (${secs(r.requestMs)})${r.failed ? `, ${r.failed} failed` : ''} | ${secs(r.screen - r.filling)}`;
  for (const { s, n, row } of rows) {
    out.push(`| ${n} | ${s.page}${s.step ? ` · ${s.step}` : ''} | ${cells(row)} |`);
  }
  out.push(`| | All | ${cells(all)} |`, '');
  return out;
}

/**
 * **Waits by kind** (REC-12): the fill's waits grouped by what they were for, each with how many,
 * the median and the longest, how they ended and the median slack, so a review needn't add them up
 * by hand. Each frame's waits count (the fill runs in every frame). None without the fill's waits.
 * @param {TraceEvent[]} ordered
 */
export function waitTable(ordered, waitNames) {
  const groups = waitGroups(ordered);
  if (!groups.length) return [];
  const out = [
    '## Waits by kind',
    '',
    '| Wait | n | Median | Longest | Quiet | At its limit | Stopped | Median slack |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const g of groups) {
    out.push(
      `| ${waitNames[g.why] ?? g.why ?? 'for the page'} | ${g.n} | ${secs(g.medianMs)} | ${secs(g.maxMs)} | ${g.quiet} | ${g.limit} | ${g.stopped} | ${g.medianSlackMs == null ? '?' : secs(g.medianSlackMs)} |`,
    );
  }
  out.push('');
  return out;
}

/**
 * The fill's waits grouped by what they were for (its `why`, null for none), in the order first seen:
 * how many, the median and longest ms, how many ended quiet, at their limit or stopped, and the
 * median slack (null where none is known). Each frame's waits count.
 * @param {TraceEvent[]} ordered
 */
export function waitGroups(ordered) {
  const waits = ordered.filter((e) => isWait(e) && typeof e.ms === 'number');
  return [...new Set(waits.map((e) => e.why ?? null))].map((why) => {
    const of = waits.filter((e) => (e.why ?? null) === why);
    const count = (ended) => of.filter((e) => e.ended === ended).length;
    const durations = of.map((e) => e.ms);
    const slacks = of.map((e) => e.slack).filter((s) => typeof s === 'number');
    return {
      why,
      n: of.length,
      medianMs: median(durations),
      maxMs: Math.max(...durations),
      quiet: count('quiet'),
      limit: count('limit'),
      stopped: count('stopped'),
      medianSlackMs: slacks.length ? median(slacks) : null,
    };
  });
}
