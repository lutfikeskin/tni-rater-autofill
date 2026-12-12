# Dead code: candidates, evidence, deletions

A deletion needs proof: no static reference, no dynamic or string reference (built names, string
lookups, message types), not an entry point, not public API (an export, a CLI flag, a route, a
config key). Nothing is deleted before the Phase 2 go-ahead; this file lists what the inventory
found and how each was checked.

## Deleted in Phase 3

| Where | What | Evidence |
|---|---|---|
| `sidepanel/sidepanel.css:364` | `.setup-more { … }` | `grep -rnwF setup-more` over src/, sidepanel/, scripts/, server/, preview/, test/: the rule itself only. No class built from a `setup-` prefix anywhere (`grep -rnoE "['\"\`]setup-\$\{"`). |
| `sidepanel/sidepanel.css:670` | `.src-how { … }` | Same greps for `src-how` and a `src-` prefix: the rule itself only. |

The line numbers refer to the original sheet at `0f826521`. Immediately before
deletion, `git grep -nE 'setup-more|src-how' -- ':!refactor_audit/**' ':!lib/**'`
again found only these two selectors. The setup, settings and report views use
literal classes. A second scan for concatenated and interpolated prefixes and
suffixes in production found no dynamic builder for either name. The separate
control center uses a literal `how` class. Neither selector is a public hook,
entry point, extension resource path, plugin key or registered message.
After removing the two rules and sharing equivalent styles, a PostCSS comparison
with the original found identical property values and priorities for all 782
remaining selector and media or keyframe combinations.

## Not dead after checking

| Where | What | Why it stays |
|---|---|---|
| `scripts/control-center/app.css:233` | `.c-ai` | `charts.js` builds `c-${tone}` from data (lines 24–67): a tone `ai` can't be ruled out statically. |
| `scripts/lib/answer-key.mjs:221` | `export const RESULTS` | No caller in the repository, but it is an export: public surface stays. |
| `sidepanel/usage-log.js` | `DEFAULT_TOKEN`, `MANAGED_KEYS` | Referenced by tests; exports. |
| `scripts/control-center/app.css` | `.delta`, `.counts`, `.pill` | Static grep finds the words in the control center's markup and code (11, 456 and 75 hits including prose); not proven unused without a rendered-DOM check. |
| `scripts/lib/control-center/tui-view.mjs:42-43` | `inks().badBg`, `inks().selMuted` | Never read, but they share lines with live items: deleting them removes no line. |

## Whole-file and function-level search

- Clone and reference scans (refactor_audit/inventory.md) found no unreferenced top-level
  function or constant in the 77 files over 300 lines; oxlint's `no-unused-vars` (error) already
  rejects unused locals and imports in every file.
- `test/unused-exports.test.mjs` already fails on any export under src/ that nothing references.

## Approved test retirements, 2026-12-12

This section concerns test code only. Production deletions remain at zero.
The maintainer approved the 317 declarations marked **Propose** at `537e3693`, then
separately approved unused setup and removal of the empty update-ready test file.
[The deletion ledger](retirements.tsv) records each original path, line range,
zero-based byte interval (end excluded), SHA-256 of the removed bytes, declaration
line and name. The intervals include attached comments and separators.

- 317 test calls matched the approved file, line and title. The new cases were
  already passing and frozen at `157175d4`. No other test declaration was selected.
- Oxlint's unused-variable analysis after removing the calls identified the
  first group of helpers and imports. The second pass found setup referenced
  only by the first group. The ledger lists each name, including individual
  specifiers in partial imports. All removed helpers are local to these tests.
  None is exported or registered as a callback or entry point. The VM code
  looks up panel functions, not these lexical helpers. In particular the
  remaining local `geicoTab` and mock property `intakeNotes` have separate bindings.
  The isolated `rowHeadOf` VM only constructs a local renderer for `rowSaid`.
- The four approved cases in `test/update-ready.test.mjs` were the file's
  entire suite. Its private source reader and extractor were its only setup.
  The corresponding worker and panel scenarios live in
  [the replacement suite](../tests/replacement/logic/update-ready.test.js).
- The two separator rows remove newly exposed blank lines at EOF. Replaying
  every interval against `537e3693` reproduced the eight retained files exactly
  and left zero bytes for the removed file. The 166 remaining panel safety
  cases also matched their previous runtime names and all passed.

The [post-retirement hashes](retained-hashes.sha256) cover the eight results and
the ledger. The original manifest and mapping are preserved as historical evidence.

### Private learner argument

At `837f5692`, a repository search for `pageLeftAnswers` in sources and tests
found only the direct call and private declaration in `scripts/lib/learn.mjs`
at lines 150 and 169. Its `out` parameter was never read. This module-local
function is never exported, registered, passed as a value or looked up by name.
It has no arguments-object or arity access. The removed call argument was a
local variable read. The `get` closure still updates the original map. All
192 session maps matched, including selections inferred on page departure.

### Approved test retirement after the carrier mapping

The [approval scope](test_mapping_carriers.md) is frozen at `4e2f2b32`.
Only one case was removed in full. In `test/provenance.test.mjs`, original
lines 254–276 read the unsplit source. Lines 112–253 are the private reader
and exception declarations. The filesystem and schema imports at 9 and
11–12 had no other references. None were exported, reflected on or registered
elsewhere. The exceptions at 118–252 matched the frozen copy byte for byte.
The other 28 cases still run. In `test/package.test.mjs` only lines 187–190
were retired, the comment and list loop. All 14 cases still run. Both files
are compared byte for byte to the originals minus exactly these ranges, and
to the [retained SHA-256 manifest](carrier-retained.sha256).

### AmWINS question table consolidation

No dead rule deleted. The former `UNDERWRITING_CONCEPTS` object and the separate `UNDERWRITING_NO` list had one private consumer, the map in `src/carriers/amwins.js`. A search of source, scripts and tests found no other lookup by either name. The combined table retains all 21 spellings and their order, including misspellings on the form. The original and revised configurations yielded the same 189 rules and 181 plans.

### GEICO coverage consolidation

No coverage or behavior deleted. The private `ROW_COVERAGES`, `ROW_CONCEPTS`, `ROW_NEEDS` and `withNeeds` were only inputs to the one vehicle coverage map in `src/carriers/geico.js`. Each of its eight rows now supplies the same metadata at declaration. The two private uses of `noValueNote` now share the missing-value branch of `equipmentNote`. No names were exported, entry points or used in string lookups. Searching src, tests, test and scripts found no remaining references. Configuration and plan comparisons covered 190 rules and 181 plans.
