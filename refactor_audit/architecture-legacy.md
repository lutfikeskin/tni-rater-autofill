# Phase 2: target architecture, plan and projection

Inputs: the inventory (`inventory.md`, `inventory/`), the pins (`pins/`), and an independent
architecture study (`architecture/decision.md`, with family studies `architecture/fam-*.md`) that
prototyped the biggest consolidations, formatted and counted them with the audit's own tools, and
ran the affected tests on copies.

## 1. Projection: about 98% of baseline, not 50%

| | Baseline | After the allowed plan | Change |
|---|--:|--:|--:|
| Measured code lines | 94,662 | about 92,800 (range 92,500–93,200) | about −2.0% |
| Tokens | 698,681 | about 684,700 | about −2.0% |
| Target | ≤ 47,331 lines, ≤ 419,209 tokens | | −50% / −40% |

Three facts decide it:

1. **The source is already dense.** 48,978 raw code lines become 94,660 measured once formatted
   (×1.93; 3,021 lines are over 160 characters). The measure cancels layout on purpose, so that
   density can't be spent again.
2. **There is little to merge.** Exact clones cover 1,149 raw lines in the whole repository. The
   larger structural "clones" are rule-table shape: 59% of `src/carriers` is one rule row per
   carrier question, and the rows differ on purpose (dated TNI decisions). The mock harnesses are
   85–90% single-use scenario text. Dead code: two CSS selectors.
3. **The tests fix the rest.** 359 panel functions (86% of the panel) are extracted by name and run
   without access to new helpers; 72 tests match exact text; page adapters and the recorder are
   run alone without imports; every one of 1,612 exports stays.

This is a projection, not the "impossible" claim: per the goal, that claim needs Phase 3 done and
the proof table. Section 5 shows what each relaxation would add, so the decision is yours.

## 2. Target module layout

Dependency direction stays one-way and acyclic: `scripts/*.mjs` → `scripts/lib/**` → `src/**`;
`sidepanel/**` → `src/**`; `server/**` imports nothing new from `src/`; inside `src/ai`:
`common.js` → `luna.js` → `decisions.js` → `guardian.js` (today's order).

No file is split for size. Under this measure a split never removes a token and always adds import,
export and re-export lines (`server/index.mjs`: +45 to +75; `src/kit/cursor.js`: +80 to +150 and
partly text-pinned; panel functions cannot leave the `PANEL_FILES` set). If you want focused
modules for their own sake, that is a separate change that costs lines.

| Function or constant | From | New home | Surface effect |
|---|---|---|---|
| `answered`, `agents`, `discount`, `deductible`, `liabilityRule`, `uninsuredRule`, `limit`, `licenseFacts` | repeated rule rows and two prologues in `src/carriers/geico-pa.js` | same file, private | none |
| `leftAlone`, `deductible` | `src/carriers/progressive-pa.js` | same file, private | none |
| `standardBool`, `UNDERWRITING_NO` | `src/carriers/amwins.js` | same file, private | none |
| tile-note helper, deductible rule, `standardChoice` | `src/carriers/progressive.js` | same file, private | none |
| `usageDay`, `askOpenAI` (one proxy for `/v1/luna` and `/v1/decisions`; validation, wording, token accounting and the error-code pattern stay per route) | `server/index.mjs` `askLuna`/`askDecisions` and their day counters | same file, private | none |
| `mockPage`, `refuse`, `extensionWorld`, the `chrome.runtime` stand-ins | five copies each in `scripts/geico-mock.mjs` | same file, private | none |
| `pageBundle`, `personalAutoRecord`, `listenLocal`, `onlyOrigin`, `openWithKit`, `activeStep`, `setStep`, `assertClean`, `readControls` | the two personal-auto mocks (and small copies in four other harnesses) | new `scripts/lib/mock-page.mjs`, or file-private copies if you don't approve new exports | +9 exports (new module) |
| `KINDS`, `BATCH_SIZE`, `UNIT_ROW`, `fieldContext`, `otherRow`, `blankFieldStep`, `noteFragments`, `mayHoldSurname`; `isObject`, `prob`, `isPersonalAuto`; `notesFacts`, `namesToAsk`, `zeroUsage`, `checkItems`, `stateFor`, `predicate` | second copies in `src/ai/decisions.js` and `src/ai/guardian.js` | `src/ai/luna.js`, `decisions.js`, `common.js` | +17 exports |
| `filingsQuoted` | identical in `amwins.js` and `progressive.js` | `src/answers/filings.js` | +1 export |
| `money`, `pct`, `dur`, `clock`, `runProgress` | `scripts/control-center/app.js` and `tui-view.mjs` | new `scripts/control-center/format.js`, served by `scripts/control-center.mjs` | new served path |
| shared statistics and argument helpers (median, tally, version compare, argument scan, table print) | `scripts/review.mjs`, `scripts/benchmark.mjs`, `scripts/lib/*` | `scripts/lib/` (an existing module where one fits) | new exports |

The "surface effect" column matters because your rule says the public surface matches the baseline
snapshot unless you approve a change, and the snapshot lists exports per file. No existing export,
signature, flag, route, env var or format changes anywhere in this plan; some rows **add** exports.
Without approval for additions, those rows become file-private copies or are dropped, which costs
about 200 lines of the saving (total about 98.3%).

## 3. Phase 3 commits (one logical change each)

Each commit: `refactor_audit/check.sh` green (hashes, `npm test`, characterization, typecheck,
lint), measure appended to `progress.md`, and the extra proof named here.

| # | Change | Extra proof | Projected lines |
|---|---|---|--:|
| 1 | Delete the two dead CSS selectors | dead_code.md evidence | −8 |
| 2 | GEICO personal-auto rule-row helpers (C1) | behaviour compare of the carrier object on fixture records | −197 |
| 3 | Progressive personal-auto helpers (C2) | same | −45 |
| 4 | AmWINS, Progressive and GEICO commercial helpers (C3, file-private part) | same | −164 |
| 5 | One OpenAI proxy in the server (S1) and server leftovers (S2) | `test/server.test.mjs`, `test/luna.test.mjs` | −110 |
| 6 | GEICO mock file-local helpers (M2) | `npm run mock:geico` | −84 |
| 7 | Mock page helpers (M1, M3) | every `mock:*`, `e2e`, `e2e:extension` job (`refactor_audit/e2e.sh`) | −142 to −184 |
| 8 | AI helper dedupe (A1, A2) | `test/luna.test.mjs`, `test/decisions.test.mjs`, guardian tests | −110 |
| 9 | Control-center formatters (W1) | characterize `tui-view.mjs` (79%) first; `npm run cc` smoke | −31 |
| 10 | Maintainer-CLI helpers | characterize `scripts/benchmark.mjs` (73%) first | −90 |
| 11 | Remaining inventory rows (kit, normalize, panel internals, scripts/lib, CSS safe merges) | per file | −480 |
| 12 | Files under 300 lines (not inventoried; extrapolated) | per file | −370 |
| | **Total** | | **about −1,850** |

Order: zero-surface changes first (1–6, 11), then the rows that add exports (7–10) only if you
approve additions. Phase 4 then re-measures, diffs the surface, reruns every browser job, greps the
diff for each rule, and has a fresh reviewer read the diff.

## 4. Rejected reductions (and the rule each would break)

| Idea | Would remove | Rule or test it breaks |
|---|--:|---|
| Positional rule rows (`rule(concept, steps, selector, name, kind, …)`) for the 616 carrier rows, and a rulebook entry factory | 2,750–3,150 | No line-cramming and no clever metaprogramming: it only deletes the key names the formatter prints one per line. AGENTS.md: `kind: 'standard'` entries record TNI decisions. |
| Panel functions sharing new helpers | under 200 | `test/sidepanel-safety.test.mjs` extracts 359 functions by name into a sandbox with a fixed helper set. |
| Page adapters, recorder and trace sharing kit helpers | about 120 | `test/geico-pa-adapter.test.mjs`, `test/progressive-pa-adapter.test.mjs`, `test/trace.test.mjs` run each file alone; sharing needs codegen. |
| CSS selector merges beyond the provable ones | about 345 | Nine tests match `sidepanel.css` text; no rendered check proves the cascade unchanged. |
| One review path for Luna and Decisions; merged `addUsage` | about 100 | Changes behaviour (Decisions falls back to `total_tokens`) and agent-facing wording. |

## 5. What going further would take (your decision, not recommended here)

Each step as a share of the original 94,660 lines, cumulative:

| Step | Lines left | % of baseline |
|---|--:|--:|
| The allowed plan above | about 92,800 | 98.0% |
| plus every pin and style rule in section 4 relaxed | about 89,100 | 94.1% |
| plus the ten mock and e2e harness scripts counted as test code (a scope change) | about 79,800 | 84.3% |
| plus the rest of `scripts/` left out of the measure (count only what ships) | about 59,400 | 62.7% |
| plus four shipped features removed (personal auto, developer recording and trace, the Decisions provider, preview) | about 50,100 | about 53% |

Even the whole stack, including a narrower definition of production code and removed features,
ends a little above 50%.
