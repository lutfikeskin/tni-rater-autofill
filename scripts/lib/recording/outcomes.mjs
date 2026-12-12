import { clock, secs, oneLine, quote, fieldName, many, notTakenSaid } from './format.mjs';
import { isAnswer } from './events.mjs';

// How a fill was asked, as its end marker says (core.js, REC-01).
export const FILL_HOW = {
  agent: 'Fill this page',
  page: 'as the page opened',
  'follow-up': 'a follow-up',
  'looks-right': 'Looks right',
  continue: "the dock's Continue",
};

/**
 * How each fill ended, for correctness rather than time (REC-01): per run, as the usage log's
 * fill_run (copied in while recording) says it, what it filled, failed, left for the agent or didn't
 * know, whether it continued and what held it, then each failed, left or unfamiliar question with
 * its reason (fill_field). A fill with no fill_run (a practice page, a recording from before the
 * usage log was copied in) is told by the kit's own end: its counts and its answers not taken.
 */
export function outcomes(ordered, t0) {
  const usage = ordered.filter((e) => e.kind === 'usage' && e.event);
  const runs = usage.filter((e) => e.event.type === 'fill_run');
  const ends = ordered.filter((e) => e.kind === 'kit' && e.what === 'run' && e.on === false);
  if (!runs.length && !ends.length) return [];
  const out = ['## Outcome of each fill', ''];
  const marker = (run) => ordered.find((e) => e.kind === 'fill' && e.on === false && e.run === run);
  for (const { t, event: r } of runs) {
    const how =
      FILL_HOW[marker(r.run)?.how] ??
      (r.auto ? (r.auto === true ? 'automatic' : String(r.auto)) : 'Fill this page');
    const blockers = (r.blockerList ?? []).map((b) => quote(b)).join(', ');
    // The usage session is the quote's, not the tab's: a fill on another tab the panel followed is
    // copied in too, so each run names its carrier and view (the tab and unit; review of PR #471).
    out.push(
      `- ${clock(t - t0)} ${r.carrier ? `${r.carrier} ` : ''}${r.page ?? '?'}${r.step ? ` · ${r.step}` : ''}${r.view ? ` (view \`${r.view}\`)` : ''}, ${how}${r.run ? ` (run \`${r.run}\`)` : ''}: ${r.filled ?? 0} filled, ${r.failed ?? 0} failed, ${r.leftRequired ?? 0} left for you, ${r.unknown ?? 0} unfamiliar, ${r.noData ?? 0} without data; ${r.advanced ? `continued (${quote(r.advanced)})` : 'not continued'}${blockers ? `, held by ${blockers}` : ''}`,
    );
    for (const { event: f } of usage.filter(
      (e) =>
        e.event.type === 'fill_field' &&
        e.event.run === r.run &&
        ['failed', 'leftRequired', 'unfamiliar'].includes(e.event.result),
    )) {
      out.push(
        `  - ${f.result === 'leftRequired' ? 'left for you' : f.result}: ${quote(f.label || f.key || 'a question')}${f.reason ? `: ${String(f.reason).replace(/\s+/g, ' ').slice(0, 160)}` : ''}`,
      );
    }
  }
  if (!runs.length) {
    for (const e of ends) {
      const notTaken = ordered.filter(
        (a) =>
          isAnswer(a) &&
          a.ok === false &&
          a.frame === e.frame &&
          (a.start ?? a.t) <= e.t &&
          (a.start ?? a.t) >=
            (ordered.findLast(
              (x) =>
                x.kind === 'kit' && x.what === 'run' && x.on && x.frame === e.frame && x.t <= e.t,
            )?.t ?? 0),
      );
      out.push(
        `- ${clock(e.t - t0)} the extension's fill${(e.frame ?? 0) ? ` (frame ${e.frame})` : ''}: ${e.filled ?? 0} filled${e.failed != null ? `, ${e.failed} failed, ${e.leftRequired ?? 0} left for you, ${e.blockers ?? 0} holding Continue, ${e.unknown ?? 0} unfamiliar` : ''}${e.halted ? ', halted' : ''}`,
      );
      for (const a of notTaken) out.push(`  - ${fieldName(a)}: ${notTakenSaid(a.code)}`);
    }
    out.push(
      '',
      'No fill_run in this recording (a practice page, or one recorded before the usage log was copied in): the fields left and why are in the usage log.',
    );
  }
  out.push('');
  return out;
}

// Luna's calls (kind `luna`, the panel's while a recording runs; audit 2026-11-07, AI-08): one line
// each in the timeline, and what each was asked and answered in the Luna section.
const LEAVE = '__leave__';
const lunaDecisions = (e) => Object.entries(e.answer?.decisions ?? {});
export function lunaLine(e) {
  const took = `${secs(e.ms ?? 0)}${e.tokensIn != null ? `, ${e.tokensIn} tokens in, ${e.tokensOut ?? '?'} out` : ''}`;
  if (e.error)
    return `Luna's ${e.call === 'verify' ? 'evidence check' : 'review'} failed after ${took}: ${oneLine(e.error)}`;
  const all = lunaDecisions(e);
  if (e.call === 'verify')
    return `Luna checked ${many(all.length, 'answer')}: ${all.filter(([, d]) => d?.supported).length} supported (${took})`;
  const left = all.filter(([, d]) => d?.option === LEAVE).length;
  return `Luna answered ${many(all.length, 'question')}: ${all.length - left} picked, ${left} left (${took})`;
}
export function lunaSection(ordered, t0) {
  const calls = ordered.filter((e) => e.kind === 'luna');
  if (!calls.length) return [];
  const out = [
    '## Luna',
    '',
    'Each call as Luna got it and answered (the intake as sent, redacted; the questions and their options as the page showed them).',
    '',
  ];
  const cited = (state, id) => {
    const s = state?.sources?.[id];
    if (!s) return `${id} (not a source)`;
    return s.basis === 'tni_rule'
      ? `${id}: ${quote(String(s.rule ?? '').slice(0, 120))}`
      : `${s.path} = ${oneLine(JSON.stringify(s.value))}`;
  };
  for (const e of calls) {
    out.push(
      `### ${clock(e.t - t0)} · ${e.call === 'verify' ? 'evidence check' : 'review'} · ${e.page ?? '?'} · ${e.model ?? '?'}`,
      '',
      `- ${lunaLine(e)}`,
    );
    const decisions = Object.fromEntries(lunaDecisions(e));
    if (e.call === 'verify') {
      for (const [id, p] of Object.entries(e.request?.proposed ?? {})) {
        const d = decisions[id];
        out.push(
          `- ${quote(p.label)}: ${quote(p.answer)} on ${(p.sourceIds ?? []).map((s) => cited(e.request, s)).join('; ') || 'nothing'} → ${d ? (d.supported ? 'supported' : `not supported: ${oneLine(d.gap) || 'no reason given'}`) : 'no answer'}`,
        );
      }
    } else {
      for (const [id, f] of Object.entries(e.request?.fields ?? {})) {
        const d = decisions[id];
        const pick = !d
          ? 'no answer'
          : d.option === LEAVE
            ? 'left'
            : `picked ${quote(f.options?.[d.option] ?? d.option)}`;
        out.push(
          `- ${quote(f.label)}${f.current ? ` (on the page: ${quote(f.current)})` : ''}: ${pick}`,
        );
        if (d?.sourceIds?.length)
          out.push(`  - cited: ${d.sourceIds.map((s) => cited(e.request, s)).join('; ')}`);
        if (d?.explanation) out.push(`  - why: ${oneLine(d.explanation)}`);
        for (const [k, said] of [
          ['missingInformation', 'missing'],
          ['conflicts', 'conflict'],
        ])
          if (d?.[k]?.length) out.push(`  - ${said}: ${d[k].map(oneLine).join(' · ')}`);
      }
    }
    out.push('');
  }
  return out;
}
