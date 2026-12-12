// Reads a developer recording (docs/developer-recording.md) and tells it as a story: the pages and
// steps in order with how long each was on screen and what left it, then each step's actions with
// their times and the time since the one before. Typing on one question is one line (its keys and
// final length, never its text); an answer above the previous one on the step is marked ↑; a pause
// over 3 s is named. What wasn't the person's says whose it may be: "not you, during a fill" (the
// extension's, or the page's own script while a fill ran), else "the page".
//
// What the extension's fill said (`kit` events) and what the page did on its own (`burst`,
// `request`) are in the same timeline: each answer the fill gave and how long it waited for the
// page after it, each other wait with its slack (how long it went on after the page's last change or
// request), the questions the page drew and how long after the last action, and per step where its
// time went (filling, the fill's waits and their slack, the page's requests, the time without a fill).

/** @import { TraceEvent, RecordingManifest } from '../../types.js' */
import { summarize, compare } from './recording/summary.mjs';
import { RECORDING_VERSION } from '../../src/recording.js';

import { clock, secs, quote, loadedIn, many } from './recording/format.mjs';
import { failed } from './recording/events.mjs';
import { outcomes, lunaSection } from './recording/outcomes.mjs';
import { timeTable, waitTable } from './recording/time.mjs';
import { prepared } from './recording/timeline.mjs';

export { readRecording, cliArgs } from './recording/input.mjs';

const PAUSE_MS = 3000;

// A wait's own words: what it was for (pagekit.js settle's `why`).
const WAITS = { answer: 'after an answer', round: 'after a round of answers', load: 'for a new view to load', 'before-load': 'before a button that loads a view',
  rated: 'for the premium', continue: 'before pressing Continue', continued: 'after pressing Continue', drawn: 'for a late question', start: 'before the fill',
  helper: 'for a lookup\'s answer', keep: 'before giving again an answer the page didn\'t keep', reset: 'before answering again a choice the page reset',
  pager: 'for another group of vehicles', 'quiet-end': 'for the page to go quiet after the answers', kept: 'to see the answers stayed after Recalculate',
  'put-back': 'after putting back answers the page changed', reopen: 'to reopen coverages and check answers after Recalculate',
  address: 'for an address suggestion to take', list: 'for a searchable list\'s choice to take' };

/** The report, as Markdown. */
export function recordingReport({ manifest, events }) {
  const { ordered, t0, end, told } = prepared({ manifest, events }, WAITS);
  const out = [`# Recording ${manifest.id}`, ''];
  out.push(
    `${manifest.carrier} · scenario ${quote(manifest.scenario)} · ${new Date(t0).toISOString()} · ${clock(end - t0)} long · ${ordered.length} events${manifest.dropped ? ` (${manifest.dropped} lost)` : ''}`,
  );
  out.push(
    `Build ${manifest.build?.version ?? '?'} (${manifest.build?.channel ?? '?'}${manifest.build?.commit ? `, ${manifest.build.commit}` : ''})${manifest.test ? ' · a test run' : ''}${manifest.ended ? '' : ' · cut short (no end)'}`,
    '',
  );
  // What the run needs to be reproduced (format 2 on, REC-10), and a format newer than this report.
  if ((manifest.version ?? 1) > RECORDING_VERSION)
    out.push(
      `**This recording's format is version ${manifest.version}; this report reads up to ${RECORDING_VERSION}: what it says may be incomplete or wrong. Update the repository first.**`,
      '',
    );
  if ((manifest.version ?? 1) >= 2) {
    const s = manifest.settings;
    const on = s
      ? Object.entries({
          'auto-advance': s.autoAdvance,
          'follow-ups': s.autoFollowUps,
          'automatic pages': s.autoPages,
          'check before Continue': s.checkBeforeContinue,
        })
          .filter(([, v]) => v != null)
          .map(([k, v]) => `${k} ${v ? 'on' : 'off'}`)
          .join(', ')
      : '?';
    out.push(
      `Rules ${manifest.rules ?? '?'} · defaults ${manifest.defaultsHash ?? "TNI's"} · ${on} · trace ${manifest.versions?.trace ?? '?'}, recorder ${manifest.versions?.recorder ?? '?'} · ${manifest.platform ?? '?'} · session ${manifest.session ?? '?'}`,
      '',
    );
  }
  out.push(
    'Times are from the start (m:ss.s). ↑: an answer above the previous one on the step. Typed text is never kept.',
    '',
  );
  // The carrier's own server errors, said up front: a step that failed on them isn't the fill's.
  const errors = ordered.filter((e) => e.kind === 'request' && failed(e));
  if (errors.length) {
    const byStatus = [...new Set(errors.map((e) => e.status))]
      .sort((a, b) => a - b)
      .map((s) => `HTTP ${s} ×${errors.filter((e) => e.status === s).length}`)
      .join(', ');
    out.push(
      `The page's server answered ${many(errors.length, 'request')} with an error (${byStatus}): each is in its step's timeline.`,
      '',
    );
  }
  // The panel away from the recorded tab (REC-04): said up front, with how long, since the quote may
  // have gone on in the tab the panel followed.
  let awayMs = 0;
  let awayFrom = null;
  for (const e of ordered.filter((x) => x.kind === 'panel' && !x.closed)) {
    if (e.away && awayFrom == null) awayFrom = e.t;
    else if (!e.away && awayFrom != null) {
      awayMs += e.t - awayFrom;
      awayFrom = null;
    }
  }
  if (awayFrom != null) awayMs += end - awayFrom;
  if (awayMs > 0)
    out.push(
      `The panel followed another tab for ${secs(awayMs)}: its pages are not traced in this recording, which follows only the tab it began on; a fill there still shows in **Outcome of each fill**, under its carrier and view, since the usage log is the quote's.`,
      '',
    );
  if (ordered.some((e) => e.kind === 'panel' && e.closed))
    out.push('The recorded tab was closed, which ended the recording.', '');

  out.push(
    '## Flow',
    '',
    '| # | Page · step | Arrived | On screen | Actions | Left by |',
    '| --- | --- | --- | --- | --- | --- |',
  );
  for (const { s, lines, next, leftBy, n } of told) {
    const by = leftBy
      ? `${quote(leftBy.button.text)} (${leftBy.kind === 'kit' ? 'extension' : 'you'})`
      : '—';
    const load = s.events.find(
      (e) => e.kind === 'load' && (e.frame ?? 0) === 0 && loadedIn(e) != null,
    );
    out.push(
      `| ${n} | ${s.page}${s.step ? ` · ${s.step}` : ''} | ${clock(s.start - t0)}${load ? ` (loaded in ${secs(loadedIn(load))})` : ''} | ${secs(next - s.start)} | ${lines.length} | ${by} |`,
    );
  }
  out.push('');
  if (ordered.some((e) => e.kind === 'kit')) out.push(...timeTable(ordered, told, end));
  out.push(...outcomes(ordered, t0));
  out.push(...waitTable(ordered, WAITS));
  out.push(...lunaSection(ordered, t0));

  for (const { s, lines, n } of told) {
    out.push(`## ${n}. ${s.page}${s.step ? ` · ${s.step}` : ''}`, '');
    if (!lines.length) {
      out.push('Nothing done here.', '');
      continue;
    }
    let prevT = s.start;
    let prevY = null;
    for (const line of lines) {
      const gap = line.t - prevT;
      const up = line.answer != null && prevY != null && line.answer < prevY ? ' ↑' : '';
      out.push(
        `- ${clock(line.t - t0)} (+${secs(gap)}${gap > PAUSE_MS ? ', a pause' : ''})${up} ${line.text}`,
      );
      prevT = line.t;
      if (line.answer != null) prevY = line.answer;
    }
    out.push('');
  }
  return out.join('\n');
}

/**
 * The recording's numbers as data (REC-12): what a review reads off the report by hand, for
 * scripts and for `--compare`. Its steps (where the time went, in ms, and what left each), its waits
 * by kind (as **Waits by kind**), the fill's answers in the order given (the field's key and label as
 * the trace redacted them, whether the page kept it and, when not, why) and the buttons it pressed.
 * Never a value: the trace keeps none.
 * @param {{ manifest: RecordingManifest, events: TraceEvent[] }} recording
 */
export function recordingSummary({ manifest, events }) {
  return summarize(manifest, prepared({ manifest, events }, WAITS));
}

/**
 * Two recordings of the same quote side by side (REC-12, `npm run recording -- --compare a b`):
 * the proof that a change (a shortened wait, a new rule) still answered the same things. What A's
 * fill answered and kept that B's didn't comes first and is flagged, then what B answered that A
 * didn't, answers kept in one and not the other, the buttons the fill pressed, the waits by kind
 * (n and median) and the totals. Answers are matched by their field's key (its label when it has
 * none), as the trace redacted it.
 * @param {ReturnType<typeof recordingSummary>} a
 * @param {ReturnType<typeof recordingSummary>} b
 */
export function compareReport(a, b) {
  return compare(a, b, WAITS);
}
