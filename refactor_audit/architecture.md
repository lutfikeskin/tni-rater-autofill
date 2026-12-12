# Phase 2 proposal · separate responsibilities and remove repetition

**Proposed. Awaiting maintainer approval before production work.** The approved
test retirements are in `54fad500`. Production still matches the original
extension, server and tools. This proposal supersedes the [earlier study](architecture-legacy.md).

## Decision requested

Start Phase 3 with the GEICO personal auto license and rule helpers, followed by
Progressive personal auto and the shared server request path. Measure each
change independently. Use those results to size the splits. Keep the 500-line
limit, reduction target, token check, test freeze and existing behavior intact.
Stop at a conflict with a frozen contract. This proposal authorizes no further
test changes, additional packages or public surface removals.

There is a significant cost to the full layout below. It separates the large
files into maintainable units, but its first estimate **adds about 1,664 lines**.
I recommend using the proposed boundaries to guide the work and combining
adjacent parts of the same responsibility when they fit. Budgets are estimates.
This is neither a result nor an essential minimum. The reduction work remains open.

### Review material

- [File index and module sheets](architecture/modules.md) give responsibilities,
  source ranges, destination paths and individual line estimates. Start with
  [Progressive](architecture/modules.md#family-2), [cursor](architecture/modules.md#family-3)
  or [coordinator](architecture/modules.md#family-5).
- [Function map](architecture/function-map.tsv) assigns the 6,016 function nodes
  in the 55 reviewed files plus another 111 in files over 400 physical lines only.
  Filter by original path, name or proposed home. This includes nested functions,
  JSX callbacks, object methods and the answer sheet's inline JavaScript.
- [Panel imports](architecture/panel-edges.tsv) lists each of the 107 dependencies
  inside the panel cycle and the proposed replacement for each of 28 back edges.
- [Dependency order](architecture/dependency-order.tsv) and [per-path projection](architecture/projection.tsv)
  cover the design including smaller unchanged files. Existing import paths remain available.
- [Original test mapping](test_mapping.md) is frozen at `537e3693`. The [retirement ledger](retirements.tsv)
  and [evidence](dead_code.md) record the subsequent approvals and exact cuts.

## Baseline and projection

The [baseline](baseline/measure/files.csv) includes 275 files. Exclude only
the six frozen mock scripts in [the manifest](replacement-hashes.sha256) from
both sides. That removes 5,606 lines and 43,583 tokens from scope with **zero
credit** toward savings. Keep the extension exercise, fixture builder, audit tools,
other scripts, CSS and offline sheet in scope. Count all future production paths.
Use [the existing measurement commands](README.md#commands-fixed-at-baseline)
with Prettier 3.6.2 at width 100, cloc 2.12 code and the original tokenizer.

| Metric | Current | First full split estimate | Required |
|---|---:|---:|---:|
| Production code | 89,056 | 90,720 | ≤44,528 or the specified post-refactor proof |
| Production paths | 269 | 556 | No path count target |
| Files over 500 code lines | 43 | 0 conditional on resolving the gates | 0 |
| Largest file | 4,278 | 449 | ≤500 |
| Tokens | 655,098 | Pending implementation | ≤393,058 at exactly 50% line reduction |

Use the unrounded percentage reductions. Token reduction must be at least
0.8 times line reduction. No token discount is assumed for moving functions.
The 55 files over 400 code lines account for 62,222 lines. Even halving those
files alone would leave 57,945 lines overall. Revisit smaller files and shared
workflows during Phase 3. The initial split projection leaves a 46,192-line
gap to target.

### How the estimate was made

The file index includes 55 measured files, plus `adapter.js`, personal auto
`answers.js` and `types.js` for physical-line completeness. The latter three
stay in place. The original lines in the tables locate the work. The projected
lines use the formatted baseline. For each source file, align word sequences
from the original and formatted copy, weight the sections by formatted
non-comment lines, then scale and round cumulatively to the file's cloc total.
This allocates each baseline line exactly once. Count wiring separately.

| Estimated change | Lines | Basis |
|---|---:|---|
| Imports and exports | +1,881 | 285 additional local modules, one entry line each plus six per non-stylesheet-family module (266) |
| Former closures | +228 | Four additional lines of explicit parameters or results in each of 57 extracted units across cursor, server, screen, signals, recorder, trace, plan, locator and personal intake |
| Panel and fingerprints | +100 | Three lines per reversed dependency and 16 for rule membership |
| Shared files and small supporting paths | +109 | Evidence 55, transport 22, filing text 3, local asset allowlist 16 and panel links 13 |
| Carrier repetition | −411 | 197 GEICO PA, 70 Progressive PA, 62 Progressive, 57 AmWINS and 25 GEICO, including four lines relocated into filing text |
| Server | −93 | Proxy 76 plus estimated 17 for request validation and reading |
| AI | −130 | Gross duplicate evidence, scalar checks and retry logic across three clients. Shared bodies counted above |
| Proposals and CSS | −20 | 12 for repeated iteration and eight for the two documented selectors, subject to rechecking |
| **Net** | **+1,664** | **89,056 + 2,318 − 654 = 90,720** |

The 55 families project to 63,777 lines before supporting paths. All other
paths including shared work contribute 26,943. Header estimates are sensitive
to dependency count, closures and retained exports. Local budgets omit any
module that becomes unnecessary when the same logic is reused. An actual new
file always counts. Only the historical prototypes below have measured savings.
Use each real diff to replace these estimates, including any failed trial.

## Boundaries and dependency direction

The root starts work, a feature coordinates it, a rule decides what to do and
an adapter performs I/O. Pass the minimum data required. Keep the old entry
point as the public surface, with explicit re-exports where necessary. Internal
modules import lower-level owners directly. No global service registry, lookup
by function name or generic rule interpreter.

| Area | Direction of work and ownership |
|---|---|
| Carrier rules | Carrier descriptor → ordered page groups → carrier value resolvers → existing shared answer and product helpers. Keep the original rule order, including fallbacks. |
| Intake and planning | Public reader → applicant, driver, unit and policy readers → parsers. Plan → expansion → field evaluation → visibility and evidence. Recheck edited boxes through the same named validations where the semantics agree. |
| Page kit | `cursor.js` owns the active run, phase transitions and guarded presses. Pass and finish code return work to the owner. Matching and snapshots read controls. Only the current run may apply a write. |
| Panel | `sidepanel.js` binds the UI to run and quote workflows. State and persistence take plain data. View code renders snapshots and publishes explicit user actions. No lower-level module imports the root. |
| AI | Provider entry → request, verification and response policies → shared evidence and transport. Keep provider messages, schemas, approval thresholds, cancellation and accounting local. |
| Usage and server | Events → redaction and validation → storage. HTTP entry → response dispatch → route handlers → validators, storage and provider I/O. Dashboard rendering only consumes prepared summaries. |
| Tools | CLI entry → workflows → readers, scoring and renderers. Retain arguments, paths, exit codes, diagnostics, output ordering, offline controls and privacy checks. |

**Panel cycle.** The original static graph contains one mutually dependent group
of 19 files. In the proposal, core owns state, recorder input becomes an event,
and the current quote owner schedules work. For example, fill currently imports
coordinator and coordinator imports fill. Let coordinator supply the run context
and watchdog to fill. Fill returns progress and a result. Coordinator checks run
identity before recording the result, refreshing the board or scheduling a new
fill. Similarly, pass the current report key into storage and the existing
fingerprint into capture. Preserve timer ownership, completion order and error
paths. Use small explicit callbacks only for effects that must occur mid-run.
Avoid passing the whole panel through a context object.

**Graph check.** Parse static relative imports and re-exports of the baseline
JavaScript modules. Condense mutually reachable files, rank the 19 panel files
and remove the 28 listed back edges in the model. Allow startup to depend on
the panel. Each split entry can import its children. Children may depend on
strictly lower local ranks and the old family's remaining external dependencies.
Include the shared filing, evidence and transport paths. The dependency table
is a conservative set of possible links, not a list of imports to add.
Its height is zero at a leaf and otherwise one greater than the highest
dependency. All modeled edges decrease in height. Vendored PDF and compression
imports terminate at external leaves. This checks the proposed static layout.
Dynamic loads, Chrome message flows, deployment assets and callbacks still need
runtime checks. Repeat the import scan against actual source after each move.

**Function map conventions.** Parse original JavaScript and JSX with the installed
Oxc parser and the sheet's executable script with its HTML offset. A location
is one-based, with the column measured in UTF-16 code units. Function declarations,
function expressions and arrows each have one row. A callback's label may name
its property or call site. Its position is the identifier. A large containing
function stays responsible for sequencing even when part of its body moves.
For example `fill`, `answerPasses`, `finishFill`, `createServer`, `respond` and
`normalizeIntake` each have a single owner. The module sheets allocate their
inner sections. A shared function keeps one implementation and all old public
names. Comments, JSDoc, standards and date-specific decisions travel with the
behavior. Dashes in tables mark empty cells.

## Carrier reductions to test first

The [carrier study](architecture/fam-carriers.md) found 616 rule rows across
11,190 code lines in the five definitions. Preserve selectors, missing properties,
property order where observed, choice labels and when a resolver runs. The
following are proposed trials. Historical diffs are evidence, not patches to
apply wholesale.

| Source | Consolidation | Boundary to preserve |
|---|---|---|
| [GEICO PA](../src/carriers/geico-pa.js#L533) | Share license evidence between the two history calculations. Share the resolver fields for 16 rows, the 14 agent-only rows, and discount and deductible patterns. [Prototype](architecture/prototypes/C1-geico-pa.diff) saved 197 lines and 1,415 tokens before splitting. | Missing date, jurisdiction, boundary year and invalid license stay distinct. Keep answers and explanations at their original columns. |
| [Progressive PA](../src/carriers/progressive-pa.js#L312) | A named helper for the 27 ignored questions and paired deductibles. [Prototype](architecture/prototypes/C2-progressive-pa.diff) saved 45 lines and 338 tokens. Check the remaining gender, use and UM pairs independently. | Preserve ignore versus manual review, prior tiers, option text and state exceptions. |
| [AmWINS](../src/carriers/amwins.js#L256) | Compare ordered underwriting names to concept keys. If identical, retain one ordered definition. Use named boolean and amount helpers for equal-shaped standards. | Keep every question ID, default, exception and evidence source. |
| [Progressive](../src/carriers/progressive.js#L528) | Share tile notes and the corresponding vehicle and trailer deductible construction. Group genuinely identical standard choices. | Keep driver and trailer ownership, dates, action order and conditions local. |
| [GEICO](../src/carriers/geico.js#L1496) | Compare coverage rows for equal selectors, applicability and provenance before sharing value helpers. | PIP, UM and per-unit eligibility continue to be decided individually. |
| [Progressive filing text](../src/carriers/progressive.js#L268) and [AmWINS](../src/carriers/amwins.js#L387) | Share only `filingsQuoted` in the existing filing helper. | The federal filing messages and liability versus cargo decisions actually differ. Keep both policies and their exact words. |

Use named, typed records for repeated rules in counted source. Preserve an
unknown answer, explicit No, and not applicable as three states. Never infer
an insurance answer from a nearby standard. Compare ordered rule structures
and evaluated plans on synthetic cases, including disputed fields, invalid
inputs and missing rows. Exercise all frozen carrier mocks after carrier changes.

Other trials include the [server proxy](architecture/prototypes/S1-server-openai-proxy.diff)
(76 lines, 528 tokens measured), identical [AI evidence helpers](architecture/fam-server-ai.md)
and the two loops in [proposals](../scripts/lib/proposals.mjs#L149). Preserve
provider-specific regular expression flags, aborts, retries, response handling,
error text and token accounting. Do not adopt any prototype that drops a type.

## Review gates

These conditions are part of the estimate. The proposed destinations describe
ownership even where a physical move is conditional. Retain the original
implementation if the move cannot satisfy a frozen check. Never add a second
implementation, inert source fragment or alternate test-only path to satisfy it.

| Gate | Existing constraint | Phase 3 action |
|---|---|---|
| fingerprint | [Usage](../test/usage.test.mjs#L445) requires the full rule import graph. [Package](../test/package.test.mjs#L180) asserts the exact per-carrier lists for Progressive, AmWINS and GEICO. [The implementation](../src/usage.js#L459) also derives IDs from file names. | In-file consolidation first. Keep five public carrier IDs. Model shared logic separately from each carrier's private contributors. A new private file must change only the owning carrier's fingerprint plus the global one. The three commercial splits are conditional on resolving that file-list assertion. Do not call private rules shared to evade it. |
| PA hash | Personal auto has the same import graph requirement. | Enumerate the actual private contributors for each PA carrier, derive IDs from descriptors and verify both global and per-carrier watch lists. Keep the two stamps in `coordinator.js`. |
| standalone | [Recorder](../test/recorder.test.mjs), [trace](../test/trace.test.mjs#L103) and [GEICO PA adapter](../test/geico-pa-adapter.test.mjs) execute classic scripts directly, without a module loader. | Keep the 415-line adapter intact. Simplify recorder and trace in place first. A physical split needs a loading contract that also works in the frozen VM. The proposed recorder and trace subfiles are conditional. Do not use generated copies, string loaders or alternate test builds. |
| panel | [Panel source](../test/panel-source.mjs) enumerates files. [Safety](../test/sidepanel-safety.test.mjs), [page kit](../test/pagekit.test.mjs) and other protected checks still extract some functions into isolated contexts. | Move unbound logic first. Keep inspected behavior and required lexical dependencies in the original set. A re-export alone cannot serve an isolated function. Stop before moving any function whose behavior cannot be exercised in that context. |
| press | [Deadline check](../test/pagekit.test.mjs#L4435) requires at least six guarded action sites in the original cursor. [Phase checks](../test/pagekit.test.mjs#L10347) inspect reading, premium, helper and continuation. | Keep every actual press, nudge, deadline guard and phase change under cursor ownership. Extract selection, inputs and observations around them. Test cancellation, takeover and late DOM replacement. |
| cascade | [Contrast](../test/panel-contrast.test.mjs), [focus](../test/focus-rings.test.mjs), [feed](../test/panel/feed-view.test.jsx#L229) and other retained tests inspect the original CSS. | Keep directly checked selectors in place with their real declarations. Use ordered stylesheet links for the rest. Compare built cascade, theme, focus and reduced motion. Reallocate budgets if a group spans a pinned selector. |
| deployment | [Image contract](../test/dashboard.test.mjs#L188) checks direct imports and the standalone shared event schema. | Keep the direct dashboard and schema imports and schema isolation. Explicitly copy the whole new server dependency closure into the image, checking the actual build. |
| assets | [Local control center](../scripts/control-center.mjs#L28) serves specific paths with a strict content policy. | Keep the original entry URLs and all host and token checks. Add only the exact static file names required. Review any new served URLs before shipping. Never expose a directory. |
| offline | [Extension isolation](../test/extension-e2e-host.test.mjs) inspects the browser harness. | Keep network interception and host validation at startup. Move scenarios behind that boundary. Leave the six frozen mocks untouched. |
| sheet | The [answer sheet](../scripts/lib/answer-key.mjs#L488) must open as one offline HTML file with escaped intake data. | Use counted, independently readable static script and style assets in the existing sheet output step. Preserve the model slot and escaping. No generated implementation or runtime loading from the network. |

If a frozen layout check ultimately requires another replacement, bring the
specific conflict back for separate review. Write the proposed behavior
coverage against the original first and map it before seeking deletion approval.
The approval for 317 cases applies only to the recorded ledger.

## Alternatives and rollout

| Option | Benefit | Cost |
|---|---|---|
| Consolidate inside current files only | Lowest immediate risk and fast feedback on real reductions | Leaves oversized scripts and the panel cycle |
| Split every row immediately | Gives all proposed destinations a file | Adds import and closure overhead before their costs are known and encounters unresolved freeze gates |
| **Recommended, simplify each area then split** | Measure the saving, separate actual responsibilities and revisit high-overhead boundaries | Requires several passes and checks of still-frozen source dependencies |

The work queues below describe order. Each independent change gets its own
commit. Revert an unsuccessful step if it cannot be fixed cleanly. Never
relax a test or type check.

1. Measure representative plan, locator, cursor and report workloads on the
   unchanged branch using synthetic inputs. Record environment, warmup, sample
   count, timings and output checks. Distinguish the answer-quality benchmark
   from elapsed-time measurements. Reject regressions over 10%.
2. Try the GEICO PA license and repeated field helpers independently. Continue
   through Progressive PA and each commercial carrier's local repetitions.
   Review rule membership before moving files. Recheck the two dead selectors
   against all source and dynamic names before any deletion.
3. Separate proxy transport from provider policy, then AI evidence and validation.
   Compare exact outputs including errors, rejected answers, logs and receipts.
   Split handlers and reports with the complete deployment asset list.
4. Split normalization and plan evaluation by evidence source. Separate DOM
   collection, matching and observations from guarded interactions. Run the
   actual page kit and browser jobs after affected changes.
5. Remove panel back edges in rank order, one interaction at a time. Separate
   display from effects, then move controls, styles, report rows and viewer
   work that the protected tests permit. Recheck refresh races, ownership and
   retained edits across navigation.
6. Split readers, scoring and output layers in the tools. Revisit each remaining
   group, including sub-400 files, for equivalent policies, duplicate dispatch
   and needless adapters. Track additional consolidation separately from the
   costs of extraction. Count every resulting source file.

For each commit run [the full check](check.sh), verify the [frozen files](check-frozen.sh)
and log scoped LOC and tokens in [progress](progress.md). After carrier changes
also run [the browser jobs](e2e.sh) with local fixtures. Include the store ZIP
scenario and skill drift verification from CI. At the end run all checks again,
compare the public surface including arity, old paths, CLI help, protocols,
flags, schemas, output and configuration, then review performance and the full
diff for each prohibited tactic. Use an independent reviewer if available.
A proof about the final size requires completed modularization, all reductions
tried, the per-file and essential-block accounting and concrete rejected
changes specified in the goal. This design is not that proof.
