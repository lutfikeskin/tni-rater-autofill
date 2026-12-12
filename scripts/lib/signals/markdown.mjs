import {
  TYPED_FROM_INTAKE_MIN_QUOTES,
  TYPED_FROM_INTAKE_MIN_SHARE,
  TYPED_FROM_INTAKE_MAX_ROWS,
} from './gaps.mjs';
import { NO_TEST_LIST } from './test-sessions.mjs';

// The answer key's weekly number: of the keyed answers judged, the share today's rules get right,
// for every keyed answer and for the reviewer's decided ones (a proposal agrees with the rules by
// construction), with how many entries were accepted as proposed.
const keyLine = (a) => {
  const part = (c) => {
    const judged = c.right + c.wrong + c.missed + c.invented;
    return `${judged ? Math.round((c.right / judged) * 100) : '—'}% · ${c.wrong} · ${c.missed} · ${c.invented}`;
  };
  return `| Today's rules against TNI's answer key (${a.quotes} keyed intake${a.quotes === 1 ? '' : 's'}, their quotes of any date): right · wrong · missed · invented (must be 0), all answers / decided by the reviewer; entries accepted as proposed | ${part(a.all)} / ${part(a.decided)}; ${a.proposed} of ${a.entries} |`;
};

// The same as Markdown, for the weekly brief. noTestList: no test-run list was found.
export function markdown(s, { noTestList = false } = {}) {
  const L = [];
  const list = (rows, unit = '') =>
    rows.length ? rows.map(([k, v]) => `- ${v}${unit} · ${k}`) : ['None.'];
  L.push(
    `# Weekly signals ${s.since ? `since ${s.since.slice(0, 16).replace('T', ' ')} UTC` : '(all data)'}`,
    '',
  );
  L.push(
    `${s.events} events · ${s.quotes} quotes · ${s.runs} fill runs (${s.blockedRuns} ended with something holding Continue). Newest version seen: ${s.newestVersion ?? '?'}.${s.kpis.testRunsLeftOut ? ` ${s.kpis.testRunsLeftOut} test run(s) left out.` : ''}`,
    '',
  );
  if (noTestList) L.push(`**${NO_TEST_LIST}**`, '');
  const k = s.kpis;
  L.push(
    '## Weekly numbers',
    '',
    'Per quote (a quote re-filled many times counts once). Track these week over week.',
    '',
    '| Number | Value |',
    '| --- | --- |',
    `| Quotes (on any carrier · per carrier) | ${k.quotes} · ${k.carrierQuotes} |`,
    `| Quotes done (reached the carrier's final page or printed, GEICO's PrintQuote too) | ${k.donePercent ?? '—'}% |`,
    `| Median minutes for a done quote | ${k.medianMinutesDone ?? '—'} |`,
    `| Answers filled by the rules, per quote | ${k.filledPerQuote ?? '—'} |`,
    `| Autofilled answers the agent corrected, per 100 filled (another value or cleared; reformatted apart: ${k.reformatted}${k.correctedOwnDefault ? `; ${k.correctedOwnDefault} of them the agent's own default` : ''}) | ${k.correctedPer100Filled ?? '—'} (${k.corrected}) |`,
    `| Left to the agent per quote: ${Object.keys(k.leftPerQuote).join(' / ') || '—'} | ${Object.values(k.leftPerQuote).join(' / ') || '—'} |`,
    `| Problem reports per 10 quotes (plus ${k.problemReportsInTestRuns} in test runs) | ${k.problemReportsPer10Quotes ?? '—'} |`,
    `| AI requests · error rate | ${k.aiRequests} · ${k.aiErrorPercent ?? '—'}% |`,
    `| AI: questions suggested · decisions accepted or approved | ${k.aiSuggestedPercent ?? '—'}% · ${k.aiAcceptedPercent ?? '—'}% |`,
    `| AI answers put in that the agent changed later | ${k.aiChangedLater} of ${k.aiPutIn} |`,
    `| Restricted actions by the extension (must be 0) | ${k.restrictedActions} |`,
    ...(k.answerKey ? [keyLine(k.answerKey)] : []),
    '',
  );
  L.push(
    '## Builds',
    '',
    'Which version and copy logged the period (store: Web Store zip, unpacked: the development package, source: repository files). A problem seen only on older builds may already be fixed.',
    '',
  );
  L.push(
    '| Version | Channel | Commits | Rule sets | Quotes | Events | Agents | First – last received |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  );
  for (const b of s.builds)
    L.push(
      `| ${b.version} | ${b.channel} | ${b.commits.join(', ') || '—'} | ${b.rules.join(', ') || '—'} | ${b.quotes} | ${b.events} | ${b.agents.join(', ') || '—'} | ${b.first.slice(0, 10)} – ${b.last.slice(0, 10)} |`,
    );
  L.push(
    '',
    '## How far quotes got',
    '',
    'Quotes of the period that reached each page, in the order quotes usually reach them. A page few quotes reach late in the flow is where quotes stopped (finished elsewhere, or abandoned).',
    '',
  );
  for (const [carrier, f] of Object.entries(s.funnel)) {
    L.push(
      `**${carrier}** (${f.quotes} quotes)`,
      '',
      '| Page | Quotes |',
      '| --- | --- |',
      ...f.pages.map((p) => `| ${p.page} | ${p.quotes} |`),
      '',
    );
  }
  L.push(
    '## How quotes ended',
    '',
    "Per carrier a quote went to: done (its final page, Progressive's Print/Send or GEICO's printed quote, after the quote's own fill), declined by the carrier (its refusal: Progressive's declination, GEICO's referral), or stopped at its last page (finished elsewhere, abandoned, or still open). A login in the middle means the carrier's session ran out.",
    '',
  );
  for (const [carrier, o] of Object.entries(s.outcomes)) {
    L.push(
      `**${carrier}**: ${o.quotes} quotes · ${o.done} done (median ${o.medianMinutesDone ?? '—'} min) · ${o.declined} declined · ${o.loginInterrupted} interrupted by a login`,
      '',
      ...(o.stopped.length ? o.stopped.map(([p, c]) => `- stopped at ${p}: ${c}`) : []),
      '',
    );
  }
  L.push(
    '## Left to the agent',
    '',
    'Each question counted once per quote, page and unit. unfamiliar: no rule; leftRequired: required and unanswered; noData: the intake has no answer; failed: the fill could not set it.',
    '',
  );
  for (const [result, x] of Object.entries(s.left))
    L.push(`**${result}**: ${x.answers}`, '', ...list(x.top), '');
  L.push(
    '## Typed from the intake, unanswered by a fill',
    '',
    `Questions no fill answered where agents typed an answer matching the intake, in at least ${TYPED_FROM_INTAKE_MIN_QUOTES} quotes and at least ${Math.round(TYPED_FROM_INTAKE_MIN_SHARE * 100)}% of quotes reaching the page or step. The rule ignores or has no rule for a question whose answer the intake holds; propose mapping it from the path shown, as a Decide item when a TNI workflow says to leave it blank.`,
    '',
  );
  if (!s.typedFromIntake?.length) {
    L.push('None.', '');
  } else {
    const cell = (v) => String(v ?? '').replace(/\|/g, '\\|');
    L.push(
      '| Carrier | Page | Question | Quotes | Reached | Intake paths | Agents |',
      '| --- | --- | --- | --- | --- | --- | --- |',
    );
    for (const r of s.typedFromIntake.slice(0, TYPED_FROM_INTAKE_MAX_ROWS)) {
      L.push(
        `| ${cell(r.carrier)} | ${cell(r.page)} | ${cell(r.label)} | ${r.quotes} (${r.percent}%) | ${r.reached} | ${cell(r.paths.map(([p, c]) => `${p} (${c})`).join(', '))} | ${r.agents} |`,
      );
    }
    if (s.typedFromIntake.length > TYPED_FROM_INTAKE_MAX_ROWS)
      L.push('', `${s.typedFromIntake.length - TYPED_FROM_INTAKE_MAX_ROWS} more not shown.`);
    L.push('');
  }
  L.push(
    '## Fill failures by reason',
    '',
    'Each question once per quote, page and unit, by why it failed (its code; `kit.exception` is an error of the kit itself, a defect rather than a refusal; a build before codes by its text).',
    '',
    ...list(s.failedCodes),
    '',
    ...list(s.failed),
    '',
  );
  L.push(
    '## What held Continue',
    '',
    `Blockers at the end of fill runs, by the number of quotes they held.`,
    '',
    ...list(s.blockers, ' quotes'),
    '',
  );
  L.push(
    '## Continue pressed with another Continue on the page',
    '',
    'Fill runs that pressed Continue while another separate button read as Continue too (log only: the press is the first one in the page, as before), by carrier, page and step and what the others are.',
    '',
    ...list(s.ambiguousContinues, ' runs'),
    '',
  );
  L.push(
    '## Restricted actions by the extension',
    '',
    s.restricted.length
      ? '**Safety finding: the extension clicked something that reads as a restricted action.**'
      : 'None: every click the extension made was a helper or a continuation.',
    ...(s.restricted.length ? list(s.restricted, ' runs') : []),
    '',
    `Its clicks: ${s.actions.map(([a, c]) => `${a} ×${c}`).join(', ') || 'none'}.`,
    '',
  );
  L.push('## Signs a carrier changed a page', '', ...list(s.pageChanges, ' runs'), '');
  L.push(
    '## Renames to review',
    '',
    'Known questions whose data-model name was not on the page while their wording was (left with the agent), by carrier, page and old -> new name; test runs included. A proposal only: check that the new control is the same question (it may be another one with the same wording) before adding the line to the rule. A new name the page adapter could not read is shown as the masked shape of its id or name (`id:` or `name:`; digits, and runs that read as an id, as #): the adapter has to learn it first.',
    '',
    ...(s.renames?.length
      ? s.renames.flatMap((r) => [
          `- ${r.carrier} ${r.page}: \`${r.field}\` -> ${r.now ? `\`${r.now}\`${r.shape ? ` (masked shape, not a parsed name${r.shapes > 1 ? `; ${r.shapes} different ones` : ''})` : ''}` : 'new name not logged (a build before shapes, or a box with no usable id or name)'} · ${r.runs} runs, ${r.installs} install(s), ${r.first ?? '?'} to ${r.last ?? '?'} · ${r.rule ? `rule ${r.rule}${r.ruleMatches > 1 ? ` (first of ${r.ruleMatches} rules naming it: check)` : ''}` : 'rule not found'}${r.aliased ? ' · already in its fieldAliases (an older run, or not yet released)' : ''}${r.otherRule ? ` · the new name is another rule's field (${r.otherRule}): probably a different question` : ''}${r.now && !r.shape && !r.alias && !r.aliased && !r.otherRule ? ' · not a data-model name: no line proposed' : ''}`,
          ...(r.alias ? [`  - add to the rule: \`${r.alias}\``] : []),
        ])
      : ['None.']),
    '',
  );
  L.push(
    '## Fills of a hidden tab',
    '',
    'Fill runs while the quote tab was in the background or its page hidden, where Chrome slows timers: their median time against the other runs on that carrier.',
    '',
    ...(Object.keys(s.hiddenFills ?? {}).length
      ? Object.entries(s.hiddenFills).map(
          ([c, h]) =>
            `- ${c}: ${h.background} in the background, ${h.hidden} hidden, of ${h.runs} runs · median ${h.medianMs ?? '—'} ms against ${h.medianMsOthers ?? '—'} ms`,
        )
      : ['None.']),
    '',
  );
  L.push(
    '## Crashes',
    '',
    'Errors nothing in the panel caught (where panel), and exceptions the recorder on the page caught and reported (where recorder): client_error, by build and where; test runs included. Each one is a finding.',
    '',
    ...list(s.crashes),
    '',
  );
  L.push(
    '## Settings in force',
    '',
    `The last agent_settings of each quote (${s.settings.quotes} quotes reported one).`,
    '',
    ...list(s.settings.on, ' quotes'),
    '',
  );
  L.push(
    "## Agents' own defaults",
    '',
    `The defaults each quote's last agent_settings logged in place of TNI's (${s.ownDefaults.quotes} quotes reported them), by the number of quotes and who had them. An answer they filled reads as agent-default below, never as a TNI standard.`,
    '',
    ...(s.ownDefaults.defaults.length
      ? s.ownDefaults.defaults.map(
          (d) => `- ${d.quotes} quotes · ${d.text} · ${d.agents.join(', ') || '?'}`,
        )
      : ['None.']),
    '',
  );
  L.push(
    '## Buttons agents clicked themselves',
    '',
    "By the number of quotes: a helper the extension has (Recalculate, Print, Lookup VIN) clicked by hand is one it didn't do.",
    '',
    ...list(s.agentClicks, ' quotes'),
    '',
  );
  L.push(
    '## Checks agents dismissed',
    '',
    'Needs-you items waved through with ×, by the number of quotes.',
    '',
    ...list(s.dismissed, ' quotes'),
    '',
  );
  L.push('## Where filled answers came from', '', ...list(s.sources), '');
  L.push('## Platforms', '', ...list(s.platforms, ' quotes'), '');
  L.push(
    '## Events lost on the way',
    '',
    `${s.lost.locally} dropped by full logs on agents' computers (usage_lost); ${s.lost.missingInSeq} missing from the numbering of ${s.lost.installs} install(s) (events never received, or not yet).`,
    '',
  );
  L.push(
    '## Fill errors',
    '',
    ...list(s.fillErrors),
    '',
    '## Layout errors',
    '',
    ...list(s.layoutErrors),
    '',
  );
  L.push(
    '## Fields the usage server dropped',
    '',
    s.dropped.fields.length
      ? `Last on ${s.dropped.last?.slice(0, 16).replace('T', ' ')} UTC (a server older than the extension; see docs/hosting.md).`
      : '',
    ...list(s.dropped.fields),
    '',
  );
  L.push('## AI assistant by build', '');
  if (!s.ai.length) L.push('No AI activity.', '');
  for (const a of s.ai)
    L.push(
      `- ${a.build}: ${a.requests} requests, ${a.errors.reduce((n, [, c]) => n + c, 0)} errors${a.errors.length ? ` (${a.errors.map(([m, c]) => `${c}× ${m}`).join('; ')})` : ''}; decisions ${
        Object.entries(a.decisions)
          .map(([d, c]) => `${d} ${c}`)
          .join(', ') || 'none'
      }`,
    );
  L.push(
    '',
    '## Questions Luna left most',
    '',
    'By carrier, question and why (missing, conflict, chose, noSource, unverified, tooLarge, restricted): where a rule or an intake mapping would pay off.',
    '',
    ...list(s.aiLeft),
  );
  L.push(
    '',
    '## TNI rules Luna cited',
    '',
    'By rule id and what the agent did with the pick (accepted, auto, approved, dismissed, rejected).',
    '',
    ...list(s.aiRules),
  );
  L.push(
    '',
    '## Problem reports',
    '',
    'With the build that logged each and the fill around it (same quote, 5 minutes either side). Check the build against the fixes made since before treating one as open.',
    '',
  );
  if (!s.problems.length) L.push('None.');
  s.problems.forEach((p, i) => {
    L.push(
      `${i + 1}. ${p.t.slice(0, 16).replace('T', ' ')}${p.test ? ' · test run' : ''}${p.view ? ` · ${p.view}` : ''} · ${p.agent ?? '?'} · ${p.version ?? '?'} ${p.channel ?? ''}${p.commit ? ` ${p.commit}` : ''} · ${p.carrier ?? '?'} ${p.page ?? '?'}`,
    );
    L.push(`   > ${p.text.replace(/\n+/g, '\n   > ')}`);
    const run = p.lastRun
      ? `last fill here: ${p.lastRun.filled ?? '?'} filled, ${p.lastRun.unknown ?? '?'} unfamiliar, ${p.lastRun.advanced ? 'continued' : 'did not continue'}${p.lastRun.blockers.length ? `; held by ${p.lastRun.blockers.slice(0, 4).join('; ')}` : ''}`
      : 'no fill on this page just before';
    L.push(
      `   Around it: ${p.fillRuns} fill runs; ${run}${p.fillErrors.length ? `; fill errors: ${p.fillErrors.join('; ')}` : ''}.`,
    );
  });
  L.push('');
  return L.join('\n');
}
