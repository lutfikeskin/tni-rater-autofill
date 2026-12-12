// @ts-check
// Format the reviewed evidence and weekly numbers for the Markdown brief.
import { MIN_TREND_QUOTES } from './trends.mjs';

const cell = (s) =>
  String(s ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
const n = (x, one, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;

function evidence(r) {
  const parts = [];
  const merged = r.prs.filter((p) => p.state === 'MERGED' && p.onMain);
  if (merged.length || r.fix) {
    const commits = merged.length
      ? merged.map((p) => `#${p.number} → ${String(p.mergeCommit).slice(0, 7)}`)
      : r.fix.commits.map((c) => c.slice(0, 7));
    const release = r.fix?.release ? `first in ${r.fix.release}` : 'unreleased';
    parts.push(`${commits.join(', ')}, ${release}`);
  }
  if (r.note) parts.push(r.note);
  if (r.lookup) parts.push(`lookup failed: ${r.lookup}`);
  if (r.builds?.length)
    parts.push(`fixed builds: ${r.builds.join(', ')} (${n(r.fixedQuotes, 'quote')})`);
  const other = (p) =>
    `${p.older ? `; ${p.older} on older builds` : ''}${p.unplaced ? `; ${p.unplaced} on builds that can't be placed` : ''}`;
  const testCount = (tests) => (tests ? `, ${tests} test` : '');
  for (const p of r.patterns ?? []) {
    const only = `${p.testOnly ? ' (test runs only)' : ''}${p.unmatchedText ? ' (its text never matched an event, on any build: reworded? match on `code=`)' : ''}`;
    let result;
    if (p.kind === 'symptom') {
      result = `${p.quotes} of ${n(p.reached, 'quote')} that reached it${testCount(p.reachedTests)}`;
    } else if (p.missing) {
      result = `missing on ${p.missing} of ${n(p.reached, 'quote')}`;
    } else {
      result = n(p.quotes, 'quote') + testCount(p.tests);
    }
    parts.push(`\`${p.text}\`: ${result}${only}${other(p)}`);
  }
  for (const x of r.named ?? []) {
    const result = n(x.quotes, 'quote') + testCount(x.tests);
    parts.push(`\`${x.text}\` on fixed builds: ${result}${other(x)}`);
  }
  return parts.join(' · ');
}

/**
 * The report as Markdown: the brief's "Last period's decisions" and "Weekly numbers".
 * `r.noTestList`: the warning readTestList gave when there was no test-run list (signals.mjs).
 */
export function markdown(r) {
  const L = [];
  L.push(
    `# Ledger check: ${r.ledger.title || 'weekly-review ledger'}${r.ledger.number ? ` (#${r.ledger.number})` : ''}`,
    '',
  );
  L.push(
    `Events received since ${r.since ? r.since.slice(0, 16).replace('T', ' ') : 'the start'} UTC: ${n(r.quotes, 'quote')}${r.testRunsLeftOut ? `, plus ${n(r.testRunsLeftOut, 'test run')} the weekly numbers leave out (the items' counts keep them, marked "test")` : ''}. Read only: the ledger isn't changed. IDs, builds and counts only, no client data.`,
    '',
  );
  if (r.noTestList) L.push(`**${r.noTestList}**`, '');
  L.push("## Last period's decisions", '');
  L.push('| ID | Title | Status (proposed) | Evidence |', '| --- | --- | --- | --- |');
  for (const x of r.items) {
    L.push(
      `| ${x.id}${x.inComment ? '*' : ''} | ${cell(x.title)} | ${x.status} | ${cell(evidence(x))} |`,
    );
  }
  L.push(
    '',
    "Proposed from counts of quotes, for the reviewer to confirm: **verified** (on a build with the fix, the expected event was there, or the scenario ran without the symptom), **recurred** (the symptom on a build with the fix, or the expected event missing where it should be), **not exercised** (no build with the fix reached it); **(test runs only)**: every quote it rests on is a test run, so no quote by an agent has shown it yet. A build contains a fix when its commit descends from the fix's merge commit, else when its version is at least the first release after it.",
  );
  if (r.items.some((x) => x.named))
    L.push(
      '',
      'A free-text signature is not judged: whether it describes the fix or the symptom is yours to read. The counts of the events it names in backticks are information only; write it as `expect …` or `symptom …` to have it judged.',
    );
  if (r.items.some((x) => x.inComment))
    L.push('', '`*`: the line is only in a comment. The issue body is the ledger: move it there.');
  const w = r.weekly;
  L.push('', '## Weekly numbers', '');
  L.push(
    `| Number | This period (${n(w.quotes, 'quote')}) | ${cell(w.column)}${w.prevQuotes != null ? ` (${n(w.prevQuotes, 'quote')})` : ''} | Trend |`,
    '| --- | --- | --- | --- |',
  );
  for (const row of w.rows)
    L.push(`| ${row.label} | ${cell(row.now)} | ${cell(row.before)} | ${row.trend} |`);
  L.push(
    '',
    w.enough
      ? "Trend: this period against the ledger's."
      : `No trend called: a period has fewer than ${MIN_TREND_QUOTES} quotes.`,
  );
  for (const x of w.redefined ?? [])
    L.push(
      '',
      `**${x.name}: two definitions.** ${cell(w.column)}'s number was counted before the change (${x.change}); this period's follows it, so no trend is called.`,
    );
  L.push(
    '',
    '## Builds this period',
    '',
    '| Build | Quotes | Merged fixes it contains |',
    '| --- | --- | --- |',
  );
  for (const b of r.builds) L.push(`| ${b.name} | ${b.quotes} | ${cell(b.fixes)} |`);
  if (r.notes?.length) L.push('', '## Notes', '', ...r.notes.map((x) => `- ${x}`));
  return `${L.join('\n')}\n`;
}
