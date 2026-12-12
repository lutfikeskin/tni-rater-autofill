# Progress

## Revised goal

| Commit | Scope | Checks | Code lines | Tokens |
|---|---|---|---:|---:|
| `157175d4` | Freeze 664 new cases on the original production code. All original tests remain. | 2,349 Node, 926 Vitest and 23 characterization passed. Hashes, typecheck and lint passed. | 89,056 | 655,098 |
| `54fad500` | Retire 317 approved cases, unused setup and one empty file. | 2,033 Node, 925 Vitest and 23 characterization passed, zero skipped. Frozen bytes, discovery diff, typecheck and lint passed. | 89,056 | 655,098 |

The [scope change](README.md#current-review) excludes six frozen mock scripts from
the old baseline. It contributes zero savings. Counts above are carried forward
from identical production files. The maintainer approved [Phase 3](architecture.md)
after `0f826521`, simplifying before splitting.

## Phase 3

The fixed counter sees one additional, pre-existing untracked source file,
`.agents/skills/verify-tni-rater/scripts/doctor.mjs`. It matches the tracked
`.claude` doctor byte for byte. The local totals include both copies and exclude
only the six frozen mock scripts. The original targets remain unchanged.
The control measurement before any production edit differed from the baseline
only by this file. The tracked comparison isolates the effect of the code edits.

| Commit | Change | Local LOC | Local tokens | Tracked LOC | Tracked tokens | Checks |
|---|---|---:|---:|---:|---:|---|
| `0f826521` | Pre-edit control | 89,205 | 656,357 | 89,056 | 655,098 | Baseline plus 149 lines and 1,259 tokens from the local doctor |
| `ddf68d13` | Share license evidence and age calculation, GEICO PA | 89,169 | 656,169 | 89,020 | 654,910 | 2,981 passed, frozen check, types, lint, skill drift, package and 11 browser jobs passed |

The license change matched the original on 587 synthetic driver/date cases
for each of two public decisions, 248 rules and 81 generated plans. The
comparison used the committed personal-auto PDF fixture and deliberately
missing, invalid, boundary and populated values. For the first commit the
paired median times changed by −0.16% for buildPlan, +1.31% for assign and
+0.19% for resolveItems. Timed 13 alternating pairs after warmup, 100 plans
or 800 smaller operations per sample. These are local microbenchmarks.

Browser evidence lives under the ignored
`reviews/verify-tni-rater/2026-12-12-<short-commit>/` folders. Each carrier
run checks both AmWINS orders, GEICO, GEICO PA, Progressive PA, Progressive
fixtures and renumbering, Luna, unpacked panel, advanced defaults and store ZIP.

## Earlier goal

One row per refactor commit: the full check (`refactor_audit/check.sh`) and the measure
(`node scripts/refactor-audit/measure.mjs`), against the baseline. Targets: code lines ≤ 47,331
(50% of 94,662) and tokens ≤ 419,209 (60% of 698,681).

| Commit | Change | Check | Code lines | vs baseline | Tokens | vs baseline |
|---|---|---|---|---|---|---|
| 80fec6bb | Baseline: audit tooling and characterization tests (no production change) | red: `test/typecheck-config.test.mjs` (new JS outside both tsconfigs) | 94,660 | — | 698,658 | — |
| (this commit) | Audit scripts to `scripts/refactor-audit/`, characterization tests to `test/characterization/` (type fixes only), control-center recording made machine-independent; baseline re-recorded | green | 94,662 | baseline | 698,681 | baseline |
