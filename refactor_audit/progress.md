# Progress

## Revised goal

| Commit | Scope | Checks | Code lines | Tokens |
|---|---|---|---:|---:|
| `157175d4` | Freeze 664 new cases on the original production code. All original tests remain. | 2,349 Node, 926 Vitest and 23 characterization passed. Hashes, typecheck and lint passed. | 89,056 | 655,098 |
| `54fad500` | Retire 317 approved cases, unused setup and one empty file. | 2,033 Node, 925 Vitest and 23 characterization passed, zero skipped. Frozen bytes, discovery diff, typecheck and lint passed. | 89,056 | 655,098 |

The [scope change](README.md#current-review) excludes six frozen mock scripts from
the old baseline. It contributes zero savings. Counts above are carried forward
from identical production files. The [architecture proposal](architecture.md)
awaits approval. No production refactor has started.

## Earlier goal

One row per refactor commit: the full check (`refactor_audit/check.sh`) and the measure
(`node scripts/refactor-audit/measure.mjs`), against the baseline. Targets: code lines ≤ 47,331
(50% of 94,662) and tokens ≤ 419,209 (60% of 698,681).

| Commit | Change | Check | Code lines | vs baseline | Tokens | vs baseline |
|---|---|---|---|---|---|---|
| 80fec6bb | Baseline: audit tooling and characterization tests (no production change) | red: `test/typecheck-config.test.mjs` (new JS outside both tsconfigs) | 94,660 | — | 698,658 | — |
| (this commit) | Audit scripts to `scripts/refactor-audit/`, characterization tests to `test/characterization/` (type fixes only), control-center recording made machine-independent; baseline re-recorded | green | 94,662 | baseline | 698,681 | baseline |
