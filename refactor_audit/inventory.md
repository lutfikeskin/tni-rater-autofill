# Phase 1 inventory

Every production file over 300 measured lines (77 files, 73,472 of the baseline's 94,660 measured
lines), with each responsibility classified as essential, duplicated, dead, boilerplate or
over-engineered, and what removing the non-essential part would save.

## How it was done

1. **Hard data first** (scripts kept in the session scratchpad; their outputs are in `pins/`):
   - a token-window clone detector over every production file: exact clones (60-token windows)
     and identifier-normalized clones (50- and 80-token windows);
   - the pin map: which panel functions the tests extract by name (`pins/panel-vm-extracted.tsv`),
     which tests match exact source text (`pins/text-pinned-tests.tsv`, found by reformatting
     every production file in a scratch worktree and running the suite), and which files tests
     import (`pins/test-reach.tsv`);
   - reference searches for dead code.
2. **Line-by-line scan** of the 77 files by eight Haiku scanners, one per area, each given the
   same brief (classify every line range, cite the duplicate's location or the grep that proves a
   line dead, estimate removable raw code lines net of any helper the change adds, respect the
   pins). Their full tables are in `inventory/` (A kit, B carriers, C core, D big panel modules,
   E other panel modules, F server and control center, G mock harnesses, H scripts library).
3. **Spot checks** against the code: the server's Luna and Decisions proxy duplication
   (`server/index.mjs` 853–908 vs 937–985: confirmed, with deliberate differences: the error-code
   pattern is case-insensitive only for Decisions, and their token accounting differs); the GEICO
   personal-auto rows (`src/carriers/geico-pa.js` 232–277 repeated "couldn't be mapped" result,
   533–546 vs 575–588 license-history prologue: confirmed); every dead-code claim (two confirmed,
   four rejected: see `dead_code.md`).

## What the code is like

- **Little duplication.** Exact clones cover about 1,150 raw lines of ~48,000 (2.4%).
  Identifier-normalized 50-token clones cover 8,704 raw lines (18%), but most of that is the
  shape of rule tables (`{ key, value: (r) => …, source, note }` entries), not repeated logic: the
  scanners found the real repetition inside those stretches to be a few lines per rule family.
- **Almost no dead code.** oxlint already fails on unused locals and imports, and
  `test/unused-exports.test.mjs` on unused exports under `src/`. The scan found two unused CSS
  selectors and one unused export outside `src/` (`scripts/lib/answer-key.mjs` `RESULTS`, which
  stays as public surface).
- **Dense, decision-heavy code.** Rule modules are mostly TNI decisions with dated comments
  (comments are not counted). The repository's own style runs past 150 columns, so the formatter
  roughly doubles its line count (48,000 raw → 94,660 measured): that ratio is the same before and
  after, so it gives no lever.

## What the tests pin

| Pin | Extent | Effect on refactoring |
|---|---|---|
| Panel functions extracted by name and run in a vm sandbox (`test/sidepanel-safety.test.mjs`, `test/ai-post-dispatch-failure.test.mjs`, `test/panel/agent-defaults-storage.test.jsx`) | 359 functions, 6,825 of the panel's 7,921 raw top-level lines (86%); about 12,500 measured lines | Each keeps its name, its `function name(` form and its file among `PANEL_FILES`, and may call no helper the sandbox doesn't provide. Repetition between two such functions can't move into a shared helper. |
| Exact source text | 72 tests (`pins/text-pinned-tests.tsv`): 56 in sidepanel-safety, plus pagekit (cursor.js lines), usage, extension-e2e-host, trace/recording (`WAITS_FOR`, `VERSION`), and single tests elsewhere | The matched lines can't change, even in formatting. |
| Page scripts loaded alone with `vm` (`src/content/recorder.js`, `trace.js`, `src/content/carriers/*.js`) | ~3,000 measured lines | No imports: helpers they repeat from `src/kit/` (about 50 raw lines in recorder.js) can't be shared without a build step. |
| Every export, CLI flag, route, env var | 1,612 exports in 205 files (`baseline/surface.json`) | Exports stay even when unused; signatures stay. |

## Results by area

| Area | Files | Raw lines | Measured | Removable raw (net) | Projected measured removed | Share |
|---|--:|--:|--:|--:|--:|--:|
| A Fill engine kit and page scripts | 8 | 6,215 | 7,220 | 28 | 34 | 0.5% |
| B Carrier rule tables | 6 | 6,308 | 11,597 | 159 | 255 | 2.2% |
| C Core logic (normalize, AI, usage, plan, adapters) | 12 | 8,058 | 9,230 | ~340 (438 gross) | 522 (about 280 after the AI correction below) | 5.7% (3.0%) |
| D Big panel modules | 4 | 6,118 | 7,972 | 21 | 27 | 0.3% |
| E Other panel modules, CSS, guide | 18 | 6,860 | 11,739 | ~74 (89 gross) | 131 | 1.1% |
| F Server and control center | 6 | 3,984 | 7,733 | 93 (+42 conditional) | 177 | 2.3% |
| G Mock and e2e harnesses | 9 | 6,057 | 9,302 | 313 gross (~190 net of a new shared module) | 470 | 5.1% |
| H Scripts library | 14 | 6,269 | 8,679 | 92 | 126 | 1.5% |
| **Inventoried total** | 77 | 55,415 | 73,472 | | **1,742 (about 1,500 corrected)** | **2.4% (2.0%)** |

Token projection for the same files: 12,577 of 532,061 tokens (2.4%).

The measured projection converts each file's removable raw lines by that file's measured-to-raw
ratio, so CSS (each declaration on its own line when formatted) weighs more than dense JavaScript.

### Biggest real opportunities (each confirmed in the code)

| Change | Where | Net raw | Notes |
|---|---|--:|---|
| One OpenAI request helper for Luna and Decisions (retry on 429/5xx, timeout, abort) | `src/ai/luna.js` 363–406, `src/ai/decisions.js` 620–708 | ~60 | The wire formats differ and stay apart; Decisions falls back to `total_tokens` for usage, Luna doesn't: kept as a parameter. |
| Notes and driver-name review shared between Luna and Decisions | `luna.js` 582–792, `decisions.js` 855–1236 | ~150 | Prompt texts and response envelopes differ; only the record walk and result shaping are shared. |
| One proxy core for the server's `/v1/luna`, `/v1/decisions` (and `/v1/address`) | `server/index.mjs` 853–908, 937–985; `server/address.mjs` 166–218 | ~25–45 | The per-route error-code pattern, status map and token accounting stay per route. |
| Rule-family helpers inside GEICO and Progressive personal auto | `src/carriers/geico-pa.js`, `progressive-pa.js` | ~120 | BI/PD and UM/UMPD, deductibles, driver discounts, license-history prologue, add-vehicle/driver actions. |
| Shared Playwright harness for the mock scripts, and file-local helpers in the GEICO mock | `scripts/progressive-pa-mock.mjs`, `geico-pa-mock.mjs`, `geico-mock.mjs` and four smaller harnesses | ~190 | No helper exists in `scripts/lib/` today. Pinned text stays: `fill()` options in geico-mock (`test/geico-mock-options.test.mjs`), host constants in extension-e2e (`test/extension-e2e-host.test.mjs`), `RUNNERS` in intake-mocks (`test/new-carrier.test.mjs`). Needs the browser jobs to prove it. |
| Small statistics and argument helpers for the maintainer CLIs | `scripts/review.mjs`, `scripts/benchmark.mjs`, `scripts/lib/*` | ~90 | median, tally, version compare, argument scanning, table printing. |

### Blocked by a rule (not counted above)

| Would-be change | Raw lines | Blocked by |
|---|--:|---|
| Shared helpers between panel functions (assistant.js review pairs, NTL edits, redaction copies; fill.js same-file clones; coordinator/fill autoFill clone) | ~40 in assistant.js alone; ~150 across the big panel modules | vm-extracted functions can't call new helpers (`test/sidepanel-safety.test.mjs` harness). |
| recorder.js / trace.js reusing `src/kit/` helpers | ~50 | Loaded alone with `vm` by `test/trace.test.mjs` and `test/recorder.test.mjs`: no imports. |
| Carrier page adapters sharing `ensureNetTracker`, `orderControls`, `squash` | ~40 | Each adapter is loaded alone with `vm` (`test/geico-pa-adapter.test.mjs`, `test/progressive-pa-adapter.test.mjs`). |
| `normalize.js` `BOX_CHECKS` restating `normalizeIntake`'s checks | 48 | Deliberate (comment at 1389–1397); `test/normalize.test.mjs` checks the two agree. The maintainer's call. |
| About 150 raw lines of CSS repeating an earlier rule's declarations | ~150 | Not a rule, but merging them reorders the cascade: each needs a rendered check. |

## Per-file roll-up

From the scanners' tables (`inventory/*.md`). "Removable raw" is the file's stated net total.

| Group | File | Raw | Measured | Dup | Dead | Boiler | Over-eng | Removable raw (stated) | Projected measured |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|
| A-kit | `src/kit/pagekit.js` | 215 | 323 | 1 | 0 | 1 | 0 | 2 | 3 |
| A-kit | `src/kit/adapter.js` | 460 | 362 | 0 | 0 | 0 | 0 | 0 | 0 |
| A-kit | `src/kit/apply.js` | 314 | 344 | 0 | 0 | 0 | 0 | 0 | 0 |
| A-kit | `src/kit/dom.js` | 626 | 625 | 0 | 0 | 0 | 0 | 0 | 0 |
| A-kit | `src/kit/locator.js` | 581 | 583 | 3 | 0 | 0 | 0 | 3 | 3 |
| A-kit | `src/kit/cursor.js` | 2699 | 3351 | (see note) | 0 | 7 | 0 | 22 | 27 |
| A-kit | `src/content/recorder.js` | 801 | 873 | 0 | 0 | 0 | 0 | 0 | 0 |
| A-kit | `src/content/trace.js` | 527 | 759 | 0 | 0 | 1 | 0 | 1 | 1 |
| B-carriers | `src/carriers/progressive.js` | 1399 | 3402 | 13 | 0 | 0 | 0 | 13 | 32 |
| B-carriers | `src/carriers/geico.js` | 1653 | 2788 | 8 | 0 | 0 | 5 | 13 | 22 |
| B-carriers | `src/carriers/geico-pa.js` | 1428 | 2024 | 50 | 0 | 48 | 0 | 89 | 126 |
| B-carriers | `src/carriers/progressive-pa.js` | 948 | 1614 | 14 | 0 | 16 | 0 | 30 | 51 |
| B-carriers | `src/carriers/amwins.js` | 780 | 1362 | 13 | 0 | 1 | 0 | 14 | 24 |
| B-carriers | `src/ai/rulebook/progressive.js` | 106 | 407 | 0 | 0 | 0 | 0 | 0 | 0 |
| C-core | `src/normalize.js` | 1677 | 2157 | 58 | 0 | 14 | 2 | 82 | 105 |
| C-core | `src/ai/decisions.js` | 1412 | 1415 | 144 | 0 | 30 | 0 | 174 | 174 |
| C-core | `src/ai/luna.js` | 793 | 1186 | 99 | 0 | 0 | 0 | 98 | 147 |
| C-core | `src/ai/guardian.js` | 551 | 533 | 11 | 0 | 24 | 0 | 35 | 34 |
| C-core | `src/ai/common.js` | 331 | 423 | 6 | 0 | 0 | 0 | 6 | 8 |
| C-core | `src/usage.js` | 648 | 721 | 1 | 0 | 0 | 0 | 1 | 1 |
| C-core | `src/plan.js` | 628 | 627 | 5 | 0 | 0 | 0 | 5 | 5 |
| C-core | `src/shared/address.js` | 421 | 562 | 0 | 0 | 0 | 0 | 5 | 7 |
| C-core | `src/products/personal-auto/read.js` | 410 | 560 | 28 | 0 | 0 | 0 | 28 | 38 |
| C-core | `src/content/carriers/geico-pa.js` | 525 | 415 | 0 | 0 | 0 | 0 | 0 | 0 |
| C-core | `src/content/carriers/progressive-pa.js` | 394 | 328 | 3 | 0 | 0 | 0 | 3 | 2 |
| C-core | `src/content/carriers/progressive.js` | 280 | 303 | 0 | 0 | 0 | 1 | 1 | 1 |
| D-panel-big | `sidepanel/panel/coordinator.js` | 1988 | 2585 | 0 | 0 | 0 | 2 | 2 | 3 |
| D-panel-big | `sidepanel/panel/fill.js` | 1685 | 2160 | 0 | 0 | 0 | 1 | 1 | 1 |
| D-panel-big | `sidepanel/panel/assistant.js` | 1144 | 1665 | 4 | 0 | 2 | 1 | 7 | 10 |
| D-panel-big | `sidepanel/panel/core.js` | 1305 | 1562 | 19 | 0 | 0 | 0 | 11 | 13 |
| E-panel-rest | `sidepanel/panel/record.js` | 568 | 644 | 1 | 0 | 0 | 2 | 3 | 3 |
| E-panel-rest | `sidepanel/panel/settings-view.jsx` | 303 | 620 | 5 | 0 | 2 | 0 | 5 | 10 |
| E-panel-rest | `sidepanel/panel/pdf-view.js` | 500 | 538 | 6 | 0 | 0 | 3 | 9 | 10 |
| E-panel-rest | `sidepanel/sidepanel.js` | 366 | 507 | 0 | 0 | 4 | 2 | 6 | 8 |
| E-panel-rest | `sidepanel/panel/usage.js` | 483 | 499 | 0 | 0 | 0 | 0 | 0 | 0 |
| E-panel-rest | `sidepanel/panel/guardian.js` | 581 | 464 | 17 | 0 | 0 | 0 | 17 | 14 |
| E-panel-rest | `sidepanel/panel/intake.js` | 416 | 464 | 5 | 0 | 0 | 0 | 5 | 6 |
| E-panel-rest | `sidepanel/usage-log.js` | 414 | 453 | 3 | 0 | 0 | 0 | 3 | 3 |
| E-panel-rest | `sidepanel/panel/dev-recording.js` | 311 | 407 | 4 | 0 | 0 | 0 | 4 | 5 |
| E-panel-rest | `sidepanel/panel/report-view.jsx` | 229 | 400 | 2 | 0 | 0 | 0 | 2 | 3 |
| E-panel-rest | `sidepanel/panel/agent-defaults/view.jsx` | 224 | 400 | 4 | 0 | 0 | 0 | 4 | 7 |
| E-panel-rest | `sidepanel/panel/quote-summary.js` | 269 | 369 | 3 | 0 | 0 | 0 | 3 | 4 |
| E-panel-rest | `sidepanel/panel/agent-defaults/store.js` | 349 | 356 | 0 | 0 | 2 | 0 | 6 | 6 |
| E-panel-rest | `sidepanel/panel/checks-view.jsx` | 243 | 353 | 13 | 0 | 2 | 0 | 15 | 22 |
| E-panel-rest | `sidepanel/panel/messages.js` | 248 | 351 | 0 | 0 | 0 | 0 | 0 | 0 |
| E-panel-rest | `sidepanel/panel/usage-panel.js` | 269 | 312 | 0 | 0 | 0 | 0 | 0 | 0 |
| E-panel-rest | `sidepanel/sidepanel.css` | 984 | 4278 | 0 | 2 | 0 | 0 | 7 | 30 |
| E-panel-rest | `sidepanel/guide.html` | 121 | 324 | 0 | 0 | 0 | 0 | 0 | 0 |
| F-server | `server/index.mjs` | 1325 | 1977 | 63 | 0 | 5 | 0 | 68 | 101 |
| F-server | `server/dashboard.mjs` | 528 | 695 | 1 | 0 | 0 | 0 | 1 | 1 |
| F-server | `scripts/control-center/app.js` | 721 | 1729 | 26 | 0 | 0 | 0 | 14 | 34 |
| F-server | `scripts/control-center/app.css` | 364 | 1479 | 3 | 7 | 0 | 0 | 10 | 41 |
| F-server | `scripts/lib/control-center/tui-view.mjs` | 627 | 1434 | 0 | 0 | 0 | 0 | 0 | 0 |
| F-server | `scripts/lib/control-center/analytics.mjs` | 425 | 419 | 0 | 0 | 0 | 0 | 0 | 0 |
| G-mocks | `scripts/amwins-mock.mjs` | 202 | 395 | 6 | 0 | 2 | 0 | 8 | 16 |
| G-mocks | `scripts/progressive-pa-mock.mjs` | 307 | 514 | 13 | 0 | 17 | 0 | 30 | 50 |
| G-mocks | `scripts/geico-pa-mock.mjs` | 682 | 850 | 20 | 0 | 14 | 0 | 34 | 42 |
| G-mocks | `scripts/intake-mocks.mjs` | 320 | 540 | 3 | 0 | 3 | 0 | 6 | 10 |
| G-mocks | `scripts/luna-mock.mjs` | 760 | 1320 | 0 | 0 | 30 | 8 | 38 | 66 |
| G-mocks | `scripts/extension-e2e.mjs` | 753 | 1157 | 21 | 0 | 18 | 0 | 39 | 60 |
| G-mocks | `scripts/geico-mock.mjs` | 1348 | 1987 | 10 | 14 | 98 | 0 | 122 | 180 |
| G-mocks | `scripts/geico-fixture.mjs` | 790 | 1420 | 0 | 0 | 3 | 0 | 3 | 5 |
| G-mocks | `scripts/ai-eval.mjs` | 904 | 1119 | 33 | 0 | 0 | 0 | 33 | 41 |
| H-scripts-lib | `scripts/lib/signals.mjs` | 796 | 1169 | 4 | 0 | 0 | 0 | 4 | 6 |
| H-scripts-lib | `scripts/lib/answer-key-sheet.html` | 431 | 1067 | 2 | 0 | 0 | 0 | 2 | 5 |
| H-scripts-lib | `scripts/lib/recording.mjs` | 641 | 950 | 1 | 0 | 0 | 0 | 1 | 1 |
| H-scripts-lib | `scripts/lib/ledger.mjs` | 599 | 729 | 0 | 0 | 0 | 0 | 0 | 0 |
| H-scripts-lib | `scripts/lib/warehouse.mjs` | 377 | 631 | 0 | 0 | 0 | 0 | 0 | 0 |
| H-scripts-lib | `scripts/lib/proposals.mjs` | 472 | 578 | 22 | 0 | 0 | 0 | 22 | 27 |
| H-scripts-lib | `scripts/lib/learn.mjs` | 502 | 551 | 5 | 0 | 0 | 0 | 6 | 7 |
| H-scripts-lib | `scripts/lib/answer-key.mjs` | 493 | 550 | 1 | 0 | 0 | 0 | 1 | 1 |
| H-scripts-lib | `scripts/lib/ai-score.mjs` | 411 | 497 | 1 | 0 | 0 | 0 | 1 | 1 |
| H-scripts-lib | `scripts/review.mjs` | 280 | 430 | 9 | 0 | 4 | 0 | 14 | 22 |
| H-scripts-lib | `scripts/lib/benchmark.mjs` | 398 | 408 | 11 | 0 | 0 | 0 | 11 | 11 |
| H-scripts-lib | `scripts/lib/daily.mjs` | 325 | 389 | 3 | 0 | 0 | 0 | 5 | 6 |
| H-scripts-lib | `scripts/lib/layouts.mjs` | 349 | 365 | 6 | 0 | 0 | 0 | 6 | 6 |
| H-scripts-lib | `scripts/benchmark.mjs` | 209 | 365 | 1 | 0 | 18 | 0 | 19 | 33 |

Note: the category columns are summed from the scanners’ rows; for `src/kit/cursor.js` that sum is a parsing artifact (its rows cite line ranges in the estimate column), and the file’s stated total (22) is what counts. The C rows for `src/ai/luna.js` and `src/ai/decisions.js` count both sides of each duplicate pair; the architecture study measured the realistic figure for the AI files at about 110 lines, not 355.
