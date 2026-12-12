/** @import { TraceEvent, RecordingManifest } from '../../../types.js' */
import { tally } from '../signals/keys.mjs';
import { secs, quote, many, WAITS } from './format.mjs';
import { isAnswer, isPress } from './events.mjs';
import { stepTimes, waitGroups } from './time.mjs';
import { prepared } from './timeline.mjs';

/**
 * The recording's numbers as data (REC-12): what a review reads off the report by hand, for
 * scripts and for `--compare`. Its steps (where the time went, in ms, and what left each), its waits
 * by kind (as **Waits by kind**), the fill's answers in the order given (the field's key and label as
 * the trace redacted them, whether the page kept it and, when not, why) and the buttons it pressed.
 * Never a value: the trace keeps none.
 * @param {{ manifest: RecordingManifest, events: TraceEvent[] }} recording
 */
export function recordingSummary({ manifest, events }) {
  const { ordered, t0, end, told } = prepared({ manifest, events });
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
  const name = (x) => quote(x.label || x.key || 'a question');
  // A key counts as kept by how many of its answers the page kept, not by its last attempt: a refill
  // that failed after two kept answers leaves both kept (review of PR #481). GEICO gives each
  // vehicle's form the same keys, so one vehicle's answer missing in B leaves the key answered: a key
  // kept fewer times in B is flagged. A refill of a kept answer counts too, so a flag is a question to
  // look at, not proof, and equal counts can still hide a missing unit the trace doesn't name.
  function attempts(answers) {
    const last = new Map();
    const kept = new Map();
    for (const answer of answers) {
      const key = answer.key ?? `label:${answer.label}`;
      last.set(key, answer);
      if (answer.ok) tally(kept, key);
    }
    return { last, kept };
  }
  const { last: A, kept: timesA } = attempts(a.answers);
  const { last: B, kept: timesB } = attempts(b.answers);
  const inA = (k) => timesA.get(k) ?? 0,
    inB = (k) => timesB.get(k) ?? 0;
  const onlyA = [...A.keys()].filter((k) => inA(k) && !B.has(k));
  const onlyB = [...B.keys()].filter((k) => inB(k) && !A.has(k));
  const lostInB = [...A.keys()].filter((k) => inA(k) && B.has(k) && !inB(k));
  const gainedInB = [...B.keys()].filter((k) => inB(k) && A.has(k) && !inA(k));
  const fewerInB = [...A.keys()].filter((k) => inB(k) && inB(k) < inA(k));
  const describe = (r) =>
    `${r.carrier} · ${quote(r.scenario)} · build ${r.build?.version ?? '?'}${r.build?.commit ? ` (${r.build.commit})` : ''} · ${many(r.answers.length, 'answer')} · ${secs(r.all.onScreenMs)}`;
  const out = [
    `# Recordings compared: A ${a.id} · B ${b.id}`,
    '',
    `A: ${describe(a)}`,
    `B: ${describe(b)}`,
    '',
  ];
  if (a.carrier !== b.carrier)
    out.push("**Not the same carrier: the answers can't be compared.**", '');
  out.push('## Answers', '');
  if (!onlyA.length && !lostInB.length && !fewerInB.length)
    out.push("Every answer A's fill gave and the page kept, B's gave and the page kept too.");
  for (const k of onlyA)
    out.push(`- **NOT ANSWERED IN B**: ${name(A.get(k))} (step ${A.get(k).step} in A)`);
  for (const k of lostInB)
    out.push(
      `- **NOT KEPT IN B**: ${name(B.get(k))}${B.get(k).code ? ` (\`${B.get(k).code}\`)` : ''}, kept in A`,
    );
  for (const k of fewerInB)
    out.push(
      `- **KEPT FEWER TIMES IN B**: ${name(A.get(k))}, ${timesA.get(k)} times in A, ${timesB.get(k) ?? 0} in B (one for each vehicle, driver or trailer, or a refill)`,
    );
  for (const k of onlyB)
    out.push(`- answered in B only: ${name(B.get(k))} (step ${B.get(k).step} in B)`);
  for (const k of gainedInB)
    out.push(
      `- kept in B, not in A: ${name(A.get(k))}${A.get(k).code ? ` (\`${A.get(k).code}\` in A)` : ''}`,
    );
  out.push('', '## Buttons the fill pressed', '');
  const buttonsA = a.presses.map((p) => p.button);
  const buttonsB = b.presses.map((p) => p.button);
  const names = (buttons) => buttons.map(quote).join(', ') || 'none';
  if (JSON.stringify(buttonsA) === JSON.stringify(buttonsB)) {
    out.push(`The same, in the same order: ${names(buttonsA)}.`);
  } else {
    out.push(`- A: ${names(buttonsA)}`, `- B: ${names(buttonsB)}`);
  }
  out.push(
    '',
    '## Waits by kind',
    '',
    '| Wait | A n | A median | B n | B median | Median change |',
    '| --- | --- | --- | --- | --- | --- |',
  );
  const kinds = [...new Set([...a.waits, ...b.waits].map((g) => g.why ?? null))];
  for (const why of kinds) {
    const x = a.waits.find((g) => (g.why ?? null) === why),
      y = b.waits.find((g) => (g.why ?? null) === why);
    const change =
      x && y
        ? `${y.medianMs - x.medianMs >= 0 ? '+' : '−'}${secs(Math.abs(y.medianMs - x.medianMs))}`
        : '—';
    out.push(
      `| ${WAITS[why] ?? why ?? 'for the page'} | ${x?.n ?? 0} | ${x ? secs(x.medianMs) : '—'} | ${y?.n ?? 0} | ${y ? secs(y.medianMs) : '—'} | ${change} |`,
    );
  }
  out.push('', '## Time', '', '| | A | B |', '| --- | --- | --- |');
  for (const [label, k] of [
    ['On screen', 'onScreenMs'],
    ['Filling', 'fillingMs'],
    ['Waiting', 'waitingMs'],
    ['Slack', 'slackMs'],
  ])
    out.push(`| ${label} | ${secs(a.all[k])} | ${secs(b.all[k])} |`);
  out.push(`| Answers | ${a.all.answers} | ${b.all.answers} |`, '');
  return out.join('\n');
}
