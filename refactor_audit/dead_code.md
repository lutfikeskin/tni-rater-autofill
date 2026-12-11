# Dead code: candidates, evidence, deletions

A deletion needs proof: no static reference, no dynamic or string reference (built names, string
lookups, message types), not an entry point, not public API (an export, a CLI flag, a route, a
config key). Nothing is deleted before the Phase 2 go-ahead; this file lists what the inventory
found and how each was checked.

## Proven dead (to delete in Phase 3)

| Where | What | Evidence |
|---|---|---|
| `sidepanel/sidepanel.css:364` | `.setup-more { … }` | `grep -rnwF setup-more` over src/, sidepanel/, scripts/, server/, preview/, test/: the rule itself only. No class built from a `setup-` prefix anywhere (`grep -rnoE "['\"\`]setup-\$\{"`). |
| `sidepanel/sidepanel.css:670` | `.src-how { … }` | Same greps for `src-how` and a `src-` prefix: the rule itself only. |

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
