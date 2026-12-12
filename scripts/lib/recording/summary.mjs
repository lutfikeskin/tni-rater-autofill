/** @import { RecordingManifest } from '../../../types.js' */
import { isAnswer, isPress } from './events.mjs';
import { stepTimes, waitGroups } from './time.mjs';

/** @param {RecordingManifest} manifest */
export function summarize(manifest, { ordered, t0, end, told }) {
  const { rows, all } = stepTimes(ordered, told, end);
  const at = (t) => Math.round(t - t0);
  const stepOf = (t) => told.findLast(({ s }) => s.start <= t)?.n ?? 1;
  const time = (r) => ({
    onScreenMs: r.screen,
    fillingMs: r.filling,
    answers: r.answers,
    waitingMs: r.waiting,
    slackMs: r.slack,
    requests: r.requests,
    requestMs: r.requestMs,
    failedRequests: r.failed,
  });
  return {
    summary: 1,
    id: manifest.id,
    carrier: manifest.carrier,
    scenario: manifest.scenario ?? null,
    started: manifest.started ?? null,
    ended: manifest.ended ?? null,
    build: manifest.build ?? null,
    events: ordered.length,
    steps: rows.map(({ s, n, row }) => {
      const leftBy = told[n - 1].leftBy;
      return {
        n,
        page: s.page,
        step: s.step,
        arrivedMs: at(s.start),
        ...time(row),
        leftBy: leftBy
          ? { button: leftBy.button.text ?? '', by: leftBy.kind === 'kit' ? 'extension' : 'you' }
          : null,
      };
    }),
    all: time(all),
    waits: waitGroups(ordered),
    answers: ordered
      .filter(isAnswer)
      .map((e) => ({
        key: e.field?.key ?? null,
        label: e.field?.label ?? '',
        ok: e.ok !== false,
        ...(e.ok === false && e.code ? { code: e.code } : {}),
        ...(e.source ? { source: e.source } : {}),
        step: stepOf(e.start ?? e.t),
        atMs: at(e.start ?? e.t),
      })),
    presses: ordered
      .filter(isPress)
      .map((e) => ({ button: e.button?.text ?? '', step: stepOf(e.t), atMs: at(e.t) })),
  };
}
