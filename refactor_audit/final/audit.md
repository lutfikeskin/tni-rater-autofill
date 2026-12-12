# Rule audit for `561b8df0`

[Return to results](report.md) · [Per-file counts](files.tsv) · [Frozen check](../check-frozen.sh)

The production comparison uses `git diff --no-renames --unified=0 0f826521 561b8df0`
on the paths from the two measurements. The original application and test
comparison starts at `98ca1566`. For tests introduced during the baseline
work, the reused freeze point is `0cb9af22`. The audit also checks changed
paths outside the measured set. Counts below distinguish pattern matches from
findings. A move appears in a zero-context diff as a removal and an addition.

## Self-audit

| Rule checked | Search and follow-up | Violations found |
|---|---|---|
| No unapproved test, fixture, snapshot or mock changes | Reconstruct the approved retirements and replay the exact loader patches. Check SHA-256 and compare both Git and working files. See the reconciliation below. | None found |
| No added skips, xfails or runner retries | Searched test additions for skip, only, todo, xfail, fails, retry and retries. Matches include page skip lists, retry messages and exercised application behavior. No added runner controls. | None found |
| No formatting manipulation or longer line length | Compared the measurement tool, tokenizer and Prettier config against the frozen revision. Checked added lines over 150 characters, brace bodies and same-line statements. Formatting remains at 100 columns. | None found |
| No statement packing, conditional stuffing or comprehension golf | Searched semicolon pairs, inline branches, chained operations and nested conditions. Compared parsed statements including inline HTML scripts. Adjacent same-line pairs fell from 740 to 373, nested conditions from 498 to 438, sequence expressions stayed at 11. The two unmatched statement pairs on the answer sheet already used the same increments with the old variable name. | None found |
| No hidden implementation | Inspected new paths, templates, string and data changes, dynamic calls, build inputs and excluded directories. The answer sheet uses counted CSS, HTML and scripts. The page builds take counted source. The only changed non-document, non-test file outside measured extensions in Phase 3 is the deployment Dockerfile with copy instructions for runtime modules. | None found |
| No new dependencies | Compared package manifest, lockfile and external imports. The existing Rolldown installation builds the classic scripts. No dependency requested. | None found |
| Keep options, formats and public paths | Compared original definitions with resolved implementations and runtime shapes. Checked option literals, environment lookups, route literals, manifest, schema and package commands. Exercised CLI errors, recorded outputs and packaged extension paths. See [compatibility limits](report.md#compatibility). | None found |
| Keep safeguards, types, input checks, retries, errors and logging | Examined removed throw, reject, assert, validate, timeout, abort, limit, retry, guard, redact, sanitize, console, logger and recordEvent sites alongside moved code and tests. Checked TNI and dated comments, rulebook, protected edits, fill stops, event validation, recording privacy and approval requirements. Typecheck passed. | None found |
| No new suppressions | Looked for noqa, ts-ignore, ts-nocheck, ts-expect-error, linter disable directives, any casts and JSDoc wildcard annotations. Zero added ignore directives in the production diff. The four displaced type occurrences in quote state, snapshot and cargo were present in the original. Other keyword hits included prose. | None found |
| No broad new catches or swallowed errors | Compared catch clauses and promise handlers by syntax tree. Production clauses fell from 353 to 341 and handlers from 107 to 105. Inspected 13 changed catch bodies and two changed handlers, including provider error translation, usage on errors, frame retry and trace continuation. No empty catch added. | None found |
| No reflection or metaprogramming shortcuts | Searched eval, exec, Function, Proxy, Reflect, dynamic import and property-definition calls. The record read proxy moved from plan.js to plan/evidence.js. The graph resolves the doctor's existing computed target. No new dynamic code construction found. | None found |
| No unproven dead-code removal | Checked local bindings, public references, strings, dynamic lookups and registration paths against [the deletion evidence](../dead_code.md). The stylesheet selectors and private argument are listed below. | None found |
| No slowdown above 10% | Reviewed the [paired benchmarks](report.md#timings), intermediate timing outliers, retained changes and output equality. Largest increase among the five final measurements was 1.5%. | None found on measured operations |

The original suppression script's broader, unfiltered totals are a separate
cross-check. Files marked ts-nocheck went from 24 to 14. The ts-ignore,
ts-expect-error and lint-disable totals remained one each. The JSDoc pattern
count moved from 703 to 600, raw catch matches from 467 to 459, empty catches
stayed at zero and swallowed-promise matches moved from 63 to 62. Counts
alone cannot prove individual checks survived. The earlier characterization
suite already contains JSDoc any casts when compared with the pre-audit
application. Its frozen bytes were retained.

The numerical reduction requirements failed. The rule searches above
address how the change was made. They do not certify the reduction target
or prove equivalence for every possible input.

## Test mapping and byte checks

The current checker verified 613 direct matches among 642 original entries.
The other 29 paths have approved changes. It checks original bytes against
history, exact edits and retained file hashes at each step. Reporting 642
direct matches would be incorrect. Of the 61 files in the first replacement
manifest, 59 still match directly. The two later reader changes are the
GEICO mock and the replacement injection helper. The checker verifies their
old hashes at `ca3c47c5` and their final hashes with the complete approved
patch. All nine paths in the last [hash set](../injected-hashes.sha256) match.
The other five mocks match their first hashes.

| Approved scope | Evidence |
|---|---|
| Original source checks and unused private setup | [Mapping](../test_mapping.md), [retired ranges](../retirements.tsv), [retained files](../retained-hashes.sha256). 664 new cases ran on the original code before 317 approved retirements. All four cases in the removed update-ready file were mapped. |
| Test discovery | [Exact additions](../test-discovery.patch) to the Node type configuration and Vitest include paths |
| Carrier field provenance and commercial fingerprint loop | [Mapping and exclusions](../test_mapping_carriers.md). 18 new cases ran on the original. One source case and the approved list loop were removed. The remaining package checks still run. |
| New-carrier instructions | [Two checklist lines](../new-carrier-checklist.patch). No workflow modification. |
| Panel source, styles and parts | [Source](../test_mapping_panel.md), [styles](../test_mapping_styles.md) and [parts](../test_mapping_parts.md). The checks follow the new modules and styles. |
| Controller composition and injected scripts | [Wiring](../test_mapping_wiring.md), [script readers](../test_mapping_injected.md) and [Windows separator change](../windows-reader.patch). Applied in the approved order. Only the loader changed in the GEICO mock. |
| Additional import and deployment checks | [Rule module hashes](../module-checks.sha256) and [boundary hashes](../module-boundaries.sha256). Dependencies of nested modules and their installed paths are checked. |

## Deletions and remaining repetition

- The former `.setup-more` and `.src-how` rules had no static reference or
  dynamically constructed selector with the corresponding prefix.
- The private `pageLeftAnswers` argument `out` was unread. The sole call
  supplied a local variable. There was no callback registration, arity
  inspection or public entry. All 192 session maps matched.
- [The ledger](../dead_code.md) separates these removals from the AmWINS
  and GEICO consolidations, which kept the same rule outputs. It also records
  rejected candidates such as the dynamically constructed `.c-ai` class.

A final duplicate-body comparison still found small common patterns. The
two personal auto adapters are injected separately. Their wrappers run in
isolated page contexts. Similar escaping exists in the server and panel,
which ship separately. The name tokenizer in the panel also has isolated
source consumers. The two provider transports initialize similar usage
records but account for incomplete provider responses differently.
These are remaining opportunities for review. No estimate here sets a
lower bound on source size.

## Independent review and follow-up

A fresh reviewer examined the full diff from `98ca1566` through `561b8df0`
without editing it. They reconstructed the original-test edits and reported
matching results for 192 synthetic intakes, 448 carrier plans, 18,630 event
validation cases and 51 panel registrations. They found no confirmed new
behavior loss or measurement manipulation. Three observations required
follow-up.

1. The existing popup harness can retain a successful return value after a
   late docking exception. A synthetic timeout demonstrated it on logic also
   present in the original. The check itself is unchanged in behavior. The
   three final browser logs each contain exactly one successful return to the
   side panel with both dockedOk and gaveWayOk true, submitted and declared
   false, and no popup error. The old false-positive risk remains for future
   runs.
2. CI checks the page kit's Store map handling explicitly. For this run,
   each of the page kit, recorder and trace ZIP entries was compared with
   its unpacked counterpart after stripping only the final map reference.
   All three matched. Their Store sizes were 279,396, 27,532 and 21,412
   bytes respectively. No maps or unbundled implementation folders leaked
   into the Store archive. Each separate source map matched its unpacked
   bytes. The local preview and replay servers returned the expected scripts
   and maps at all three paths. CI itself remains unchanged.
3. The prior checkpoint described a draft. Two final measurements matched
   byte for byte and include the CLI helper. The maximum is now certified
   by the [actual per-file table](files.tsv) at 497 lines in
   `scripts/lib/ai-score.mjs`.
