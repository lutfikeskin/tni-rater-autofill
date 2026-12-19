import { decision } from '../learn.mjs';
import { scrubReview } from '../review-privacy.mjs';

const pct = (x) => `${Math.round(x * 100)}%`;
const where = (s) =>
  `${s.carrier} ${s.page}${s.step ? ` › ${s.step}` : ''}${s.field ? ` ${s.field}` : ''}${s.coverage ? ` cov:${s.coverage}` : ''}`;
const counted = (list) => list.map((a) => `"${a.value}" ×${a.count}`).join(', ');

// What the maintainer decides for each kind; a standard needs TNI's recorded decision.
function decide(p) {
  if (p.kind === 'standard-candidate') return decision(p.answer);
  if (p.kind === 'intake-path')
    return `Does \`${p.intakePath}\` answer it for every client? If so, write its rule by hand with that path${p.mapping.length ? ' and the mapping' : ''}, after checking it on a few quotes; else keep it with the agent.`;
  return 'Keep it with the agent (a note), or say what decides it.';
}

/** The proposals as a Markdown section for the weekly review. Drafted: a proposeRules() result, or null (not run live). */
export function proposalsMarkdown(
  candidates,
  drafted,
  {
    generated = new Date().toISOString().slice(0, 10),
    quotes = 0,
    intakes = 0,
    minIntakes = 5,
    testRunsLeftOut = 0,
  } = {},
) {
  const scored = (drafted?.results ?? []).filter((r) => r.score?.agreement != null);
  const agreed = scored.reduce((n, r) => n + r.score.agreed, 0),
    of = scored.reduce((n, r) => n + r.score.of, 0);
  const lines = [
    `# Rule proposals for questions left to the agent (${candidates.length})`,
    '',
    `Generated ${generated} from ${quotes} quote${quotes === 1 ? '' : 's'} of ${intakes} intake PDF${intakes === 1 ? '' : 's'}. Questions left to the agent in at least ${minIntakes} intake PDFs that no rule suggestion answers. ${testRunsLeftOut} test run${testRunsLeftOut === 1 ? '' : 's'} left out.`,
    '',
    "Drafted by Luna offline, for the maintainer to decide: nothing is applied or promoted. A standard-candidate is no TNI standard until TNI decides it and records it in its rulebook. Agreement is the share of the agents' final answers the proposal matches: a consistent answer is not always a correct one.",
    '',
  ];
  if (!drafted) lines.push('Not drafted: run with `--live` (needs `OPENAI_API_KEY`).', '');
  else {
    lines.push(
      `Agreement over the scored proposals: ${of ? `${agreed} of ${of} answers (${pct(agreed / of)})` : 'none scored'}. ${drafted.usage.modelCalls} request${drafted.usage.modelCalls === 1 ? '' : 's'}, ${drafted.usage.tokensIn} tokens in, ${drafted.usage.tokensOut} out.${drafted.notDrafted ? ` ${drafted.notDrafted} more not drafted (--max).` : ''}`,
      '',
    );
  }
  // Both providers return one result per candidate in order, including errors,
  // up to --max. Redacted copies do not share the originals' object identity.
  for (const [index, candidate] of candidates.entries()) {
    const c = scrubReview(candidate);
    lines.push(
      `- **${where(c)}** "${c.label}": left to the agent in ${c.left} answer${c.left === 1 ? '' : 's'} (${c.quotes} quotes, ${c.intakes} PDFs).${c.answers ? ` Agents answered ${counted(c.agentAnswers)}.` : ''}${c.typed ? ` Typed answers matched ${counted(c.typedMatches)}.` : ''}${c.options.length ? ` Options: ${c.options.map((o) => `"${o}"`).join(', ')}.` : ''}`,
    );
    const r = scrubReview(drafted?.results[index]);
    if (!drafted) continue;
    if (!r) {
      lines.push('  Not drafted (--max).');
      continue;
    }
    if (r.error) {
      lines.push(`  Not drafted: ${r.error}`);
      continue;
    }
    const p = r.proposal;
    const what =
      p.kind === 'standard-candidate'
        ? `"${p.answer}"`
        : p.kind === 'intake-path'
          ? `\`${p.intakePath}\`${p.mapping.length ? `, ${p.mapping.map((m) => `${m.from} → "${m.to}"`).join(', ')}` : ''}`
          : 'kept with the agent';
    lines.push(
      `  Proposal (${p.kind}): ${what}.${p.ruleIds.length ? ` Rules cited: ${p.ruleIds.join(', ')}.` : ''} ${r.score.agreement == null ? `Not scored: ${r.score.basis}.` : `Agreement: ${r.score.agreed} of ${r.score.of}, ${r.score.basis} (${pct(r.score.agreement)}).`}`,
    );
    lines.push(`  Luna: ${p.explanation.replace(/\s+/g, ' ')}`);
    lines.push(`  Decide: ${decide(p)}`);
  }
  lines.push('');
  return lines.join('\n');
}
