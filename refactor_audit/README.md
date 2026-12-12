# Halve-LOC refactor audit

## Phase 4 results

See the [verified report](final/report.md), [all file sizes and module purposes](final/files.tsv),
[original public names](final/public.tsv) and [rule audit](final/audit.md) for
production at `561b8df0`. These results supersede all draft projections.
No production file exceeds 497 code lines. No import cycle remains.
The tracked totals grew from 89,056 to 89,989 lines and from 655,098 to
662,070 tokens. The requested reductions remain open.

## Current review

Phase 3 is approved. See [the running measurements](progress.md#phase-3) and
the [original Phase 2 proposal](architecture.md) reviewed at `0f826521`.
The [Phase 1 mapping](test_mapping.md) is a frozen review artifact. Its status and
old line numbers describe `537e3693`. The maintainer subsequently approved the
317 proposed retirements, unused setup and the empty update-ready file.
See [the deletion ledger](retirements.tsv) and [evidence](dead_code.md).

The [carrier test mapping addendum](test_mapping_carriers.md) records the
review at `4e2f2b32`. The maintainer approved both changes. The 18 new cases
passed on original code and were frozen at `54a44db1`. One provenance case
and its exclusive setup, plus the single commercial list loop in the package
case, were retired. The freeze check reconstructs both files from the
originals using the approved line ranges and checks their [remaining
bytes](carrier-retained.sha256).

The maintainer separately approved the [two-line checklist update](new-carrier-checklist.patch)
to point to the provenance cases and fingerprint registry. The freeze still verifies
the original issue template against the manifest. It checks the entire resulting
file by SHA-256 and compares its exact Git diff. All workflow checks are unchanged.
The three [nested module checks](../tests/replacement/rule-modules.test.js)
and their hashes are pinned to `f9234991`.

The original baseline is preserved. The revised scope excludes precisely the six
frozen mock scripts listed in [the extra manifest](replacement-hashes.sha256).
Subtract their rows from [the recorded measurements](baseline/measure/files.csv)
on both sides of a comparison. This leaves 269 baseline files, 89,056 code lines
and 655,098 tokens. The raw measurement command still reports those six scripts.
The 50% target is 44,528 lines. At exactly that reduction the token cap is
393,058. A larger line reduction requires a correspondingly larger token reduction.

The [freeze check](check-frozen.sh) checks original hashes and the two approved
test discovery changes separately. The first 664 replacement cases and their
helpers are frozen at `157175d4`. The additional carrier cases and helpers have
their own [manifest](carrier-replacements.sha256). The surviving bytes in the nine affected paths and the
deletion ledger are anchored to `54fad500`. The original baseline is intact.

## Historical baseline

The record of the "cut production code by half" refactor on branch `refactor/halve-loc`: how the
code is measured, the baseline, what the tests pin, and the progress log.

## Commands (fixed at baseline)

| What | Command |
|---|---|
| Measure lines and tokens | `node scripts/refactor-audit/measure.mjs <out-dir>` |
| Public-surface snapshot | `node scripts/refactor-audit/surface.mjs <out.json>` |
| Suppression counts | `node scripts/refactor-audit/suppressions.mjs <out.tsv>` |
| Full check after each commit | `refactor_audit/check.sh`: frozen files unchanged since the source commit (`git diff --exit-code`, working tree and HEAD) and the SHA-256 manifest, `npm test`, characterization suite, typecheck, lint |
| CI browser jobs, locally | `refactor_audit/e2e.sh <log-dir>`, exits non-zero if any job failed (package, every `mock:*`, `e2e --fixtures` with and without `--renumber`, `mock:luna`, `e2e:extension` plain and `E2E_DEFAULTS=advanced`) |
| Characterization suite | `node --test "test/characterization/*.test.mjs"` (`npm test`'s glob, `test/*.test.mjs`, does not reach the subfolder) |

## Measurement

- **Scope**: every tracked or new (not ignored) `.js .mjs .cjs .jsx .ts .tsx .css .html` file except
  `test/`, `tests/`, `lib/` (vendored pdf.js and fflate), `dist/`, `node_modules/` and
  `vitest.config.js` (test config). The audit's own scripts (`scripts/refactor-audit/`) are counted
  on both sides. A file
  created anywhere else is counted automatically. JSON data files outside the excluded folders are
  counted separately (`data-files.csv`) to show no logic moved into data.
- **Formatting**: each run copies the files to a temporary folder and formats the copy with
  `npx --yes prettier@3.6.2 --config refactor_audit/prettierrc.json --no-editorconfig --write .`
  (100 columns, single quotes). The working tree is never reformatted. A formatter failure stops the run.
- **Lines**: `cloc 2.12 --by-file --csv --quiet --skip-uniqueness --strip-str-comments`, code column.
  `--strip-str-comments` is needed: without it a `/*` inside a string made cloc read 560 lines of
  `scripts/luna-mock.mjs` as a comment. Each file is cross-checked against an independent count
  (lines with a character outside the parser's comment ranges); baseline disagreements are ±1–2
  lines per file (shebang lines), listed in `summary.json`.
- **Tokens**: `scripts/refactor-audit/tokens.mjs`, on the formatted copy. JavaScript is parsed with oxc
  (`rolldown/utils`): each literal and each template piece is one token, comments none, the rest
  is split into identifiers, numbers and punctuators. CSS and HTML: words, quoted strings and
  punctuation marks, comments removed.

## Baseline (`baseline/`)

| File | What |
|---|---|
| `environment.txt` | source commit, Node, cloc and Prettier versions, suite timings |
| `measure/` | `summary.json`, `files.csv` (per file: code, comment, blank, tokens, AST nodes), `data-files.csv` |
| `npm-test.log`, `typecheck.log`, `lint.log` | the project's checks, all green |
| `e2e/` | the CI browser jobs: 11 of 11 passed |
| `coverage-node.tsv` | line coverage per file from the node:test suite, without and with the characterization tests |
| `coverage-classes.tsv` | how each file is exercised: node-covered, Vitest-imported, extracted by name into the panel harness, run as the page bundle, an e2e harness, spawned by tests, or untested |
| `test-hashes.sha256` | SHA-256 of every file under `test/` (the characterization tests included), the test and type/lint config, `package.json` and `.github/` |
| `surface.json` | exports with kinds and parameters, runtime shapes of importable modules, env vars, CLI flags, server routes, npm scripts, manifest, managed schema |
| `suppressions.tsv` | `@ts-nocheck`, `@ts-ignore`, disable comments, `any`, catch clauses, swallowed promises |

## Pins (`pins/`)

What the frozen tests fix, which decides the legal refactoring moves:

- `panel-vm-extracted.tsv`: the panel's top-level declarations, and whether tests take them out by
  name and run them in a sandbox (`test/sidepanel-safety.test.mjs` and two others). Such a
  function keeps its name and declaration form and may call no helper the sandbox lacks.
- `text-pinned-tests.tsv`: the 72 tests that failed when every production file was only
  reformatted with Prettier: they match exact source text.
- `test-reach.tsv`: how many test files import each production file (directly, transitively)
  or read it as text.

## Earlier inventory and architecture study

- `inventory.md`: the 77 files over 300 measured lines, classified (essential, duplicated, dead,
  boilerplate, over-engineered) with estimated savings; scanners' full tables in `inventory/`.
- `dead_code.md`: dead-code candidates, the evidence, and what was ruled out.
- `architecture-legacy.md`: the earlier layout, function map, commit plan and
  projection (about 98% of baseline); `architecture/` holds the study it rests on.
- `progress.md`: one row per refactor commit.
- `evidence/`: the clone detector's output (exact 60-token windows, identifier-normalized 50- and
  80-token windows) and the inventory roll-up.
- `architecture/prototypes/`: the study's prototypes as diffs against the files they change (not
  applied).

## Changes to the baseline after it was first recorded

- `tests/characterization/control-center.test.mjs` first read the main checkout's local
  `reviews/test-intakes.txt` (not in git), so its recording differed on another computer. It now
  gives the center its own test list; the recording and the hash manifest were refreshed before any
  production code changed (no refactor commit exists yet).
- The baseline commit (80fec6bb) put the audit scripts in `refactor_audit/` and the characterization
  tests in `tests/characterization/`. Once tracked, they failed `test/typecheck-config.test.mjs`:
  the maintainer's rule (audit 2026-11-07, QA-08) is that every tracked JavaScript file is in a
  type-checked program, and both tsconfigs are frozen. They moved to `scripts/refactor-audit/` and
  `test/characterization/` (the goal named `tests/characterization/`; the repository's test folder
  is `test/`), with type fixes only (the recordings still match). The baseline was then measured
  again: 94,662 code lines and 698,681 tokens (+2 lines and +23 tokens, all in the audit's own
  surface script; production code unchanged; the surface snapshot lists the same 1,612 exports).
