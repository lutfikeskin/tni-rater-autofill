# Phase 4 · production at `561b8df0`

**The module size and dependency goals passed. The reduction goals remain open.**
The branch now has 613 tracked production files, each at most 497 formatted
code lines. The 19 panel modules that previously depended on one another in
a cycle are now acyclic. Tracked code grew by 933 lines and 6,972 tokens.
This report makes no claim about an essential minimum.

| Measured item | Frozen scope | Current tracked | Change |
|---|---:|---:|---:|
| Production paths | 269 | 613 | +344 |
| Code lines | 89,056 | 89,989 | +933 (+1.05%) |
| Tokens | 655,098 | 662,070 | +6,972 (+1.06%) |
| Over 500 lines | 43 | 0 | −43 |
| Largest file | 4,278 | 497 | −3,781 |
| Groups of mutually dependent modules | 1 | 0 | −1 |

The requested 50% reduction would leave 44,528 lines. At that reduction,
the token ceiling is 393,058. The tracked tree exceeds those amounts by
45,461 lines and 269,012 tokens. Neither measure has decreased.

- [Before and after for every file, including each module's purpose](files.tsv)
- [Current dependency pairs with reference counts](dependencies.tsv)
- [Public paths, baseline exports and original and current implementations](public.tsv)
- [CLI, environment and route literals](interfaces.tsv)
- [Both Progressive replays by layout](replay.tsv)
- [Scope reconciliation](scope.tsv) and [commit history with measurements](../progress.md#phase-3)
- [Rule checks and independent review](audit.md)

## What changed

| Area | Lines before | Lines after | Tokens before | Tokens after | Main boundary |
|---|---:|---:|---:|---:|---|
| Scripts | 25,404 | 24,859 | 209,704 | 207,135 | Commands parse inputs and delegate to reporting, scoring and storage modules |
| Server | 3,334 | 3,244 | 27,122 | 26,203 | Request dispatch uses bounded reads, validation, storage and provider clients |
| Side panel | 24,548 | 25,188 | 171,620 | 175,952 | The coordinator connects controllers once and passes callbacks for later events |
| Extension source | 34,901 | 35,828 | 240,034 | 246,163 | Carrier entries compose rules, the planner prepares steps, the page engine applies them |
| Remaining files | 869 | 870 | 6,618 | 6,617 | Preview, background, declarations, build configuration and the tracked verification doctor |
| **Total** | **89,056** | **89,989** | **655,098** | **662,070** | |

Sharing personal auto controls, discount decisions and rule builders saved
296 lines in `e4b37163`. Optional event validation saved 169 in `61a3ddf7`.
The eight commands sharing option checks saved 51 in `9d21e3e5`. At
`7b52b7e2` the tracked tree measured 88,358 lines and 649,712 tokens.
These individual comparisons are already included in the overall change.

The split required explicit connections between separate owners. Static
JavaScript import declarations rose from 1,030 to 2,288. Export declarations
forwarding another module's bindings rose from 1 to 129. Existing import
paths, callback wiring, type information and the expanded fingerprint list
all count. A decrease in one entry file alone would mostly measure moves.

The graph covers module imports, re-exports, dynamic imports, local require
calls, stylesheet imports and local HTML script and stylesheet references.
It resolves the doctor's computed package-helper path explicitly. It treats
external packages, Node built-ins and the two existing vendor libraries as
external. There were 2,152 internal references to 2,090 distinct pairs.
All 613 paths sorted in dependency order with zero unresolved local targets.
This measures dependencies between files. It does not exclude recurring
events or callbacks between objects at runtime.

### A beginner's guide

Imagine changing how a vehicle is matched to a form. The carrier rules
describe the answer, the planner chooses the steps, and the page code finds
and fills the controls. Each part has a place where that change belongs.
For the panel, a single startup function gives each part the actions it needs.
That lets the fill controls request a review without importing the review
screen and making that screen import the fill controls in return. Old entry
files still forward calls for existing users. Those connections take space.

## Reproducing the measurement

The original application is `98ca1566`. The reused [baseline](../baseline/measure/files.csv)
includes the counted audit tooling at `0cb9af22`. The last pre-production
control was `0f826521`. The baseline files, formatter config and four audit
scripts are unchanged since `0cb9af22`. The earlier [checkpoint](../evidence/phase3-checkpoint.tsv)
is a proposal. The [current table](files.tsv) includes the additional CLI module.

Run the [fixed commands](../README.md#commands-fixed-at-baseline) in a checkout
with the pinned formatter available. The verification used
`npm_config_offline=true node scripts/refactor-audit/measure.mjs <out-dir>`.
It runs `npx --yes prettier@3.6.2 --config <root>/refactor_audit/prettierrc.json --no-editorconfig --log-level warn --write .`
on a temporary copy at width 100, then
`cloc --by-file --csv --quiet --skip-uniqueness --strip-str-comments .`
with cloc 2.12 and the unchanged [tokenizer](../../scripts/refactor-audit/tokens.mjs).
The audit scripts are included in both totals. Their location keeps them in
the repository's type-checked source set. Two measurements gave identical
per-file CSV bytes. No parser failed. The independent line cross-check differed
from raw cloc by 49 lines overall across 54 files. Only cloc code counts here.

| Measurement stage | Paths | Code | Tokens |
|---|---:|---:|---:|
| Original raw baseline | 275 | 94,662 | 698,681 |
| Frozen baseline after removing the six mock rows | 269 | 89,056 | 655,098 |
| Pre-edit local control with the extra doctor | 270 | 89,205 | 656,357 |
| Final raw local run | 620 | 95,745 | 706,920 |
| **Final local run after removing the same six mock rows** | **614** | **90,138** | **663,329** |
| Final tracked comparison | 613 | 89,989 | 662,070 |

The fixed local count includes an existing untracked copy of the verification
doctor under `.agents`. It matches the tracked `.claude` copy byte for byte.
The tracked comparison removes only that extra copy, 149 lines and 1,259
tokens. The local total exceeds the frozen baseline by 1,082 lines and
8,231 tokens. The approved GEICO mock loader added one line and eight tokens
to the excluded rows. The scope change gets no savings credit.

## Compatibility

All 1,612 original export entries resolve, with 531 implementations changing
location. The comparison followed aliases, named and star exports and the
actions returned by panel controllers. A literal scan alone missed 121 names
behind star exports. Each was verified through a runtime export. Of the
original entries, 1,278 retained matching parameter and default structures,
332 retained their initializer kind and one retained its destructuring.
The remaining entry, `sidepanel/panel/core.js`'s `testIntakes`, now uses the
shared local storage helper. It retains its get and set methods, key and
empty-list default. Signature checks are distinct from behavioral tests.

All 998 runtime snapshot entries remained present. The changed value hash
for `src/usage.js`'s `RULE_FILES` reflects the expanded rule fingerprint
registry. Two page-only entries were unavailable to the original Node import
probe. Their execution is covered separately by injection and browser checks.
The 25 environment names, 97 distinct option literals, 11 distinct route
literals, package scripts, bin field, manifest and managed schema matched.
Some option literals are arguments to subprocesses. The snapshot does not
enumerate every possible invocation. Across eight commands, 45 offline
invalid-input comparisons against `0f826521` matched exit status, stdout and
stderr byte for byte. No external service was invoked for these comparisons.

The offline answer sheet retains its standalone format and interactions.
Its HTML source changed. The first export reads static template assets and
caches them for the life of the process. Restart to see asset edits. Each
export still uses fresh review data. The packaged page kit, recorder and
trace remain classic scripts at their original URLs. Source consumers of the
recorder and trace now need the same build step used by the package,
preview and replay servers.

## Test and browser results

On `561b8df0`, [the full check](../check.sh) passed 2,032 Node tests, 948
Vitest cases in 82 files and 23 characterization tests, **3,003 total**.
Zero failures or skips. The frozen file checks, typecheck, lint, package and
`npm run skills:drift -- 0f826521` passed. Failed earlier attempts and the
reverts remain in the [log](../progress.md). The frozen intake-switch test
kept its clock, timeout and expectations. Intake loading now overlaps the
optional PDF location read with the existing summary calculation and waits
for both before changing intake state.

All 11 Chromium jobs passed using local mocks, fixtures and isolated profiles.

| Jobs | Result |
|---|---|
| AmWINS regular and reversed | 126 and 132 answers as expected. Declaration and submission stayed manual. |
| GEICO commercial | 100 answers as expected, protected edits retained |
| GEICO personal auto | 58 answers across nine quote steps |
| Progressive personal auto | 76 answers across five steps |
| Progressive fixtures and renumbered fixtures | Both sets of nine layout totals match the original logs. Each still has 21 failed fields and 22 without a rule, with zero new issues. |
| Luna | 109 checks passed |
| Extension standard, advanced defaults and extracted Store ZIP | All opened, docked and reopened the panel without declaring or submitting |

For the fixture comparisons, filled and failed counts came from both
[original runs](../baseline/e2e/). All nine complete rows including no-rule
counts also matched the archived runs at `8d7f8443` in each mode. Local
evidence is in the ignored `reviews/verify-tni-rater/2026-12-12-561b8df0/`
directory. The tables here contain no client records.

## Timings

Against `0f826521`, the benchmark CLI saved the same 60 result rows from the
checked-in sample PDF and 20 synthetic quote sessions. Normalized data,
carrier plans and replay output matched. The recorder comparison used 80
synthetic controls in JSDOM and identical messages. Reported times are
medians in milliseconds per operation from 21 alternating paired samples
after warmup. Percentages use unrounded times.

| Operation | Before | Current | Change |
|---|---:|---:|---:|
| Intake normalization | 0.048 | 0.048 | +1.5% |
| Plans across carriers | 4.155 | 4.083 | −1.7% |
| Replay | 3.107 | 3.084 | −0.8% |
| Recorder poll | 0.621 | 0.619 | −0.32% |
| Recorder reinjection | 0.598 | 0.598 | +0.01% |

No final measured slowdown exceeded 10%. The [progress log](../progress.md)
includes earlier observations under concurrent browser load and a slow draft
of sheet generation corrected by caching. These are local comparisons on
macOS arm64 with Node 26.13.1. The project pins Node 22. Windows path
normalization was exercised with simulated separators. Native Windows,
external carrier sites, deployed APIs and unmeasured workloads remain
outside the results.
