# Architecture decision: what the halve-LOC refactor can and cannot reach

> Filed in the repository after the study. Since then: the audit scripts moved from
> `refactor_audit/` to `scripts/refactor-audit/` and the characterization tests from
> `tests/characterization/` to `test/characterization/` (type-check rule); the control-center
> characterization failure noted in section 6 was a recording that read a local, untracked test list,
> and is resolved; the prototypes are kept as diffs in `prototypes/` (the scratch copies and the
> records used for the carrier comparison are not kept). The baseline is now 94,662 lines and
> 698,681 tokens (+2 and +23, in the audit's own scripts).

Read-only study of `/Users/lutfikeskin/Documents/GitHub/tni-rater-autofill` at the baseline commit. Nothing in the
repository was edited. Prototypes, scripts and the four family studies are in
`/private/tmp/claude-501/s/634761222982/scratchpad/arch/` (`fam-mocks.md`, `fam-carriers.md`, `fam-cc-css.md`,
`fam-server-ai.md`, `proto-*/`, measuring helper `m.mjs`: pinned Prettier 3.6.2 + cloc + `refactor_audit/tokens.mjs`).

## 1. Decision

**Under the stated rules the allowed changes bring the code to about 98% of baseline: roughly 92,800 measured lines
(-1,850, range -1,500 to -2,200) and 684,700 tokens (-14,000, about -2.0%).** The 50% line target and the 40% token
target are out of reach by a factor of about 25. Lifting every pin and style rule that is not "remove a feature" adds
about 4 points more; see section 5.

Why, in three measured facts:

1. **The source is already written at half the measured size.** Raw code lines in the 275 files: 48,978. Measured
   (Prettier at 100 columns): 94,660, which is 1.93 times as many. 3,021 source lines are longer than 160 characters.
   The metric deliberately cancels formatting, so nothing that changes how code is laid out counts, and the density the
   authors already used cannot be used again.
2. **There is very little duplicated logic.** Exact 60-token clones cover 1,149 raw lines in the whole repository;
   identifier-normalized 80-token clones cover 4,628, most of it table shape (rule rows, style tables, SQL lists), not
   logic. The line inventory of the 77 large files found about 2% removable; the structural pass below, which read
   about 43,000 of the 94,660 lines (section 6 says which), finds the same order of size there and in one place
   (the AI files) a third of the inventory's figure.
3. **The big files are big because their content exists once.** 59% of `src/carriers` (6,647 of 11,190 lines) is rule
   rows, one per carrier question, that differ on purpose. The mock harnesses are 85 to 90% single-use scenario text.
   The control center's two views show different cards, columns and wording.

How much of this is measured: 616 lines and 5,087 tokens of the projected saving come from prototypes formatted and
counted with the audit's own tools (carriers 242, mocks 226, server 76, AI 41, control center 31). The server and AI
prototypes ran the repository's affected tests in a scratch copy (151 of 151 and 96 of 96 passed). The two carrier
prototypes were compared with the originals function by function on 8 records. The mock prototypes only pass
`node --check`: no browser run. Everything else is an estimate with its basis given.

Two corrections to the inventory roll-up (`rollup.tsv`): `src/kit/cursor.js` shows 2,535 "duplicated" rows and
`sidepanel/guide.html` 238 projected lines; both are parsing artifacts (the inventories state 22 raw lines and 0). And
the AI files' 355 projected lines count both sides of each duplicate pair; the realistic figure is about 110.

## 2. Structural consolidations, family by family

Net figures are measured lines and tokens after the pinned formatter, net of the new shared code. "P" = prototype
measured, "E" = estimate.

### 2.1 Allowed

| # | Consolidation | Shared code holds | Files touched | Net lines | Net tokens | Basis | Condition |
|---|---|---|---|---|---|---|---|
| C1 | GEICO PA rule-row helpers, private to the file | `answered(fn)` (one resolver feeds `source`/`value`/`note`, 16 rows), `agents(...)` (14 agent-only rows), `discount`, `deductible`, `liabilityRule`/`uninsuredRule` with `limit(part)`, `licenseFacts()` prologue shared by `substantialLicenseHistory` and `geicoAgeFirstLicensed` | `src/carriers/geico-pa.js` | -197 (2,024 to 1,827) | -1,415 | P, behaviour-compared | Same keys in the same order, no `undefined` keys (`src/plan.js:317` copies non-function entries; the surface hash reads the JSON form) |
| C2 | Progressive PA helpers, private | `leftAlone(...)` for 27 `ignore: true` rows, `deductible(...)` | `src/carriers/progressive-pa.js` | -45 | -338 | P, behaviour-compared | same |
| C3 | Remaining carrier helpers | Progressive PA rest (-25); AmWINS `standardBool`, `std` amount rows, `UNDERWRITING_NO` from the concept map (-55); Progressive tile note, deductible rule, `standardChoice` (-60); GEICO inventory items (-25); `filingsQuoted` shared by AmWINS and Progressive (-6) | the other four carrier files | about -170 | about -1,150 | E | AmWINS and Progressive helpers take five positional strings per row: borderline for readability, do not push further |
| M1 | `scripts/lib/mock-page.mjs` (new, 58 lines) | `pageBundle`, `personalAutoRecord`, `listenLocal`, `onlyOrigin`, `openWithKit`, `activeStep`, `setStep`, `assertClean`, `readControls` | `scripts/progressive-pa-mock.mjs` (514 to 376), `scripts/geico-pa-mock.mjs` (850 to 788) | -142 | -1,245 | P, not run in a browser, not type-checked | 54 of the lines come from splitting three value-reading blocks in progressive-pa into `readControls` plus a small evaluate; without that the row is about -88. A new module under `scripts/lib/` adds its exports to the surface snapshot |
| M2 | File-local helpers in the GEICO mock | `mockPage()`, `refuse`, `extensionWorld(page, name)`, the two `chrome.runtime` stand-ins (5 copies each today) | `scripts/geico-mock.mjs` (1,987 to 1,903) | -84 | -694 | P, not run in a browser | `async function fill(` and its `const options = {` literal stay as they are (`test/geico-mock-options.test.mjs:36-47`) |
| M3 | Small harness leftovers | `pageBundle`/`listenLocal` in amwins-mock, intake-mocks, e2e, luna-mock (-12); luna-mock's own file server replaced by `createReplayServer` (-15, needs a `mock:luna` run: headers and 403/405 differ); counter readers in geico-pa-mock (-15) | 5 scripts | about -42 | about -360 | E | `const RUNNERS = {` in intake-mocks untouched (`test/new-carrier.test.mjs:93-100`) |
| S1 | One OpenAI proxy inside `server/index.mjs` | `usageDay(key, label, counts)` and `askOpenAI(spec, body, done, res)` with a `spend(json)` hook; `askLuna`/`askDecisions` keep their validation | `server/index.mjs` (1,977 to 1,901) | -76 | -528 | P, 151 server-side tests pass | Log key, wording, token accounting and the error-code regex flag stay as parameters; no new export, snapshot unchanged |
| S2 | Server leftovers | dashboard gate, JSON body read for `/v1/sales`, request-shape openings, unrelated inventory rows | `server/index.mjs`, `server/dashboard.mjs` | about -35 | about -270 | E | Error strings are asserted by `test/server.test.mjs` and `test/luna.test.mjs` |
| A1 | AI helper dedupe | `luna.js` exports `KINDS`, `BATCH_SIZE`, `UNIT_ROW`, `fieldContext`, `otherRow`, `blankFieldStep`, `noteFragments`, `mayHoldSurname`; `decisions.js` exports `isObject`, `prob`, `isPersonalAuto`; the second copies go | `src/ai/luna.js`, `decisions.js`, `guardian.js` | -41 | -524 | P, 96 tests, oxlint and `tsc` pass | Adds 11 export names to the surface snapshot (the 8 + 3 listed; additions only, no existing name or parameter list changes). Maintainer's call whether an addition counts as "unchanged" |
| A2 | AI shared pieces | `notesFacts`, `namesToAsk`, `zeroUsage`, `checkItems`, `stateFor`, `predicate`, retry loop of `callModel`/`callDecisions` | same three plus `src/ai/common.js` | about -68 | about -510 | E | Request bodies, returned shapes and `AssistError` messages are asserted exactly by `test/luna.test.mjs` and `test/decisions.test.mjs` |
| W1 | Control center formatters | `scripts/control-center/format.js` (new, 35 lines): `money`, `pct`, `dur`, `clock`, `runProgress` | `scripts/control-center/app.js`, `scripts/lib/control-center/tui-view.mjs` | -31 | -343 | P | Needs one new entry in `FILES` of `scripts/control-center.mjs` (a new served static path). No snapshot lists it, but it is new surface: maintainer's call. Without it: 0 |
| X1 | CSS | delete `.setup-more` and `.src-how` (proven dead); merge the selector lists whose merge is provably order-safe | `sidepanel/sidepanel.css`, `scripts/control-center/app.css` | about -45 | about -200 | E (script-counted: 17 + 4 lines of safe merges) | Pinned rules stay put (`test/focus-rings.test.mjs:17-23`, `test/panel-contrast.test.mjs:43-48`, `test/sidepanel-safety.test.mjs:11396-11402`, `13049-13056`) |
| L1 | Line-level items from the inventory not covered above | see `inv-*.md` | kit, content scripts, `src/normalize.js`, `src/products/personal-auto/read.js`, panel, `scripts/lib`, `scripts/control-center/app.js` | about -480 | about -3,500 | E (inventory, corrected) | |
| L2 | The 198 files under 300 lines and the JSX views, not inventoried | extrapolated at 1.5 to 2% | 21,188 lines | about -370 | about -2,800 | E (extrapolation) | |

### 2.2 Blocked or rejected

| Idea | Would remove | What blocks it |
|---|---|---|
| Positional or tuple rule rows (`rule(concept, steps, selector, name, kind, ...)`) for the 616 carrier rows | 2,500 to 2,900 lines | Rule: no line-cramming, no clever metaprogramming. It only removes the key names the formatter prints one per line, and row shapes are a long tail (the commonest key set covers 5 to 28 rows of 81 to 202 per file) |
| Rulebook entry factory in `src/ai/rulebook/` | about 250 lines, almost no tokens | AGENTS.md: `kind: 'standard'` is the record of a TNI decision; and it is a formatting effect |
| One rule set for GEICO PA and Progressive PA, or for the three commercial carriers | 0 | Carriers differ on purpose (different options, selectors and standards; `ownershipBucket` vs `geicoOwnershipLength` etc.). The shared parsing already lives in `src/products/personal-auto/answers.js` |
| Shared network tracker for the page adapters (88 raw lines in each of the two PA adapters) | about 60 | `test/geico-pa-adapter.test.mjs:84,214,616` and `test/progressive-pa-adapter.test.mjs:63` run each adapter alone in a vm and pin `__raterGpaNet`; adapters are import-less classic scripts and `pageAdapter` is one path (`sidepanel/panel/fill.js:52`) |
| Kit helpers shared with `src/content/recorder.js` and `trace.js` (`shadowOf`, `slotText`, page-key regex, step-bar read) | about 60 | Classic scripts in another world, run alone by `test/trace.test.mjs`; sharing needs a bundling step (codegen) |
| One view-model for the control center's web and terminal views | under 100 beyond W1 | Different cards, KPI windows, columns and wording on purpose; the terminal text is pinned by `test/control-center.test.mjs:436-462`; `analytics.mjs` is not browser-loadable. Self-clones in `tui-view.mjs` and `analytics.mjs` are table shape |
| CSS selector merges beyond the provable ones | about 345 lines, 1.1k tokens | Not provable without a rendered comparison the frozen tests do not give; `sidepanel.css` text is pinned by 9 tests; 248 of the lines are one-declaration rules whose merge breaks the by-component layout |
| One shared stylesheet for panel, guide, control center and answer-key sheet | about 0 | Separate documents with their own tokens; only 5 identical rules (16 lines) |
| Data-driven carrier mock runner | 0 or worse | Steps would move into data (forbidden) or become one callback per step, which is today's code |
| Shared "launch the extension" for `luna-mock` and `extension-e2e` | 3 | `test/extension-e2e-host.test.mjs:6-48` pins the host constants, `OFFLINE` and the launch call as text |
| Address proxy folded into the OpenAI proxy | under 10 | Different failure mapping (502/504/424), cache and count: would need five flags and risks behaviour |
| One `review()` for Luna and Decisions; merged notes warnings; merged `addUsage` | about 100 | Different protocols and batching; agent-facing wording differs (maintainer's decision); the `total_tokens` fallback is behaviour |
| Dedupe inside the panel (`assistant.js` provider branches and others) | under 200 | 359 functions (6,825 of 7,921 raw top-level lines) are taken out by name and run in a sandbox with a fixed helper set (`test/sidepanel-safety.test.mjs` `extractFunction`, `test/consistency.test.mjs:184`, `test/ai-post-dispatch-failure.test.mjs`): a new helper they call does not exist there |

## 3. Target module layout (allowed changes only)

Dependency direction stays one-way: `scripts/*.mjs` to `scripts/lib/**` to `src/**`; `sidepanel/**` to `src/**`;
`server/**` imports nothing from `src/` beyond what it does today; inside `src/ai`: `common.js` then `luna.js` then
`decisions.js` then `guardian.js` (already the order; `test/import-cycles.test.mjs` passes on the prototype).

| Function or constant | From | New home | Kind |
|---|---|---|---|
| `answered`, `agents`, `discount`, `deductible`, `liabilityRule`, `uninsuredRule`, `limit`, `licenseFacts` | repeated row literals and two prologues in `src/carriers/geico-pa.js` | same file, module-private | new private helpers |
| `leftAlone`, `deductible` | row literals in `src/carriers/progressive-pa.js` | same file, private | new private helpers |
| `standardBool`, `UNDERWRITING_NO = Object.keys(UNDERWRITING_CONCEPTS)` | `src/carriers/amwins.js` | same file, private | new private helpers |
| tile-note helper, deductible rule, `standardChoice` | `src/carriers/progressive.js` | same file, private | new private helpers |
| `filingsQuoted` | `amwins.js` and `progressive.js` (identical) | one existing `src/answers/` module, imported by both | one new export |
| `KINDS`, `BATCH_SIZE`, `UNIT_ROW`, `fieldContext`, `otherRow`, `blankFieldStep`, `noteFragments`, `mayHoldSurname` | second copy in `src/ai/decisions.js` | stay in `src/ai/luna.js`, exported (moving them to `common.js` costs 4 more lines; `mayHoldSurname` needs `firstNameOf` from luna) | 8 new exports |
| `isObject`, `prob`, `isPersonalAuto` | second copy in `src/ai/guardian.js` | stay in `src/ai/decisions.js`, exported | 3 new exports (11 new names in all, checked by diffing the prototype's export lines) |
| `notesFacts`, `namesToAsk`, `zeroUsage`, `checkItems` | luna, decisions, guardian | `src/ai/common.js` | new exports |
| `stateFor`, `predicate` | decisions, guardian | `src/ai/decisions.js` | new exports |
| `usageDay`, `askOpenAI` | `lunaDay`/`saveLuna`/`askLuna` and the Decisions twins | `server/index.mjs`, private; routes, env reads and exports do not move | new private helpers |
| `pageBundle`, `personalAutoRecord`, `listenLocal`, `onlyOrigin`, `openWithKit`, `activeStep`, `setStep`, `assertClean`, `readControls` | the PA mocks, amwins-mock, intake-mocks, e2e, luna-mock | new `scripts/lib/mock-page.mjs` (imports `scripts/lib/kit.mjs`, `src/intake.js`, `src/intake-forms.js`) | new module |
| `mockPage`, `refuse`, `extensionWorld` | five copies in `scripts/geico-mock.mjs` | same file | new private helpers |
| `money`, `pct`, `dur`, `clock`, `runProgress` | `scripts/control-center/app.js` and `scripts/lib/control-center/tui-view.mjs` | new `scripts/control-center/format.js`, served through `FILES` | new module (conditional) |

Splitting the large files into focused modules is a separate question from shrinking them, and under this measure the
two pull in opposite directions: a split never removes a token and always adds import, export and re-export lines.

| File (measured) | Can it be split without breaking a pin? | Effect on the measure |
|---|---|---|
| `sidepanel/panel/coordinator.js` (2,585), `fill.js` (2,160), `assistant.js` (1,665), `core.js` (1,562) | Only among the 21 files named in `test/panel-source.mjs` (`PANEL_FILES`): a function moved to any new file is no longer in `PANEL_SOURCE`, and the 359 extracted functions are then "not found". Moves between the listed parts keep the tests but must keep each `function name(` form | about 0, plus an import line per move |
| `src/kit/cursor.js` (3,351) | `fill` is one closure of about 2,400 lines. `test/pagekit.test.mjs:4435` needs the press and nudge sites, each with `thisFill.timeUp()` within 14 lines above, in this file's text; `10347-10363` need the `phase(...)` sequences here. Only helpers that touch neither could leave, as factories taking the run state (the way `apply.js` wires `createLocator`) | adds; my estimate +80 to +150 lines (not prototyped) |
| `server/index.mjs` (1,977) | Yes: 11 test files import from it, so every moved export needs a re-export; each new file needs a Dockerfile `COPY` (`test/dashboard.test.mjs:188`) and a `SERVER_HASH` line (`test/server.test.mjs:456-470`); route strings and `process.env` reads must stay in `index.mjs` or the per-file surface snapshot changes | +45 to +75 lines, about +500 tokens |
| `src/carriers/progressive.js` (3,402), `geico.js` (2,788) | Yes (imported only, no text pins); the carrier object and its exports must stay exported from the same file | adds about +10 to +20 lines per new file |
| `src/normalize.js` (2,157), `scripts/lib/signals.mjs`, `recording.mjs` | Yes, with re-exports for every name tests import | adds |
| `scripts/geico-mock.mjs` (1,987), `luna-mock.mjs`, `extension-e2e.mjs` | Top-level scenarios over shared mutable state; `extension-e2e.mjs` and `geico-mock.mjs` are text-pinned in part | adds |

Recommendation on layout: make the consolidations in the table above, keep the file set of the panel, kit and server
as it is, and do not split for size. If the maintainer wants focused modules for their own sake (a fair goal), budget
about +300 to +500 measured lines for it and expect the total to end at or slightly above 98%.

## 4. Bottom-up projection (allowed changes)

| Area | Baseline lines | Lines removed | After | Baseline tokens | Tokens removed | Main source |
|---|---|---|---|---|---|---|
| `src/carriers` | 11,190 | 410 | 10,780 | 61,999 | 2,900 | C1 to C3 (242 measured) |
| `src/ai` | 5,039 | 110 | 4,929 | 30,079 | 1,030 | A1, A2 (41 measured; A1 needs 10 added exports) |
| `src` core, products, shared, answers (rest of `src`, without kit and content) | 8,653 | 190 | 8,463 | 65,397 | 1,400 | inventory (`normalize.js` 105, `read.js` 38), small files |
| `src/kit`, `src/content` | 10,019 | 60 | 9,959 | 82,559 | 450 | inventory, small files |
| `sidepanel` JS and JSX | 19,722 | 230 | 19,492 | 150,064 | 1,750 | inventory (about 115), small files and views (about 115) |
| CSS and HTML (all) | 7,751 | 50 | 7,701 | 33,209 | 230 | X1 |
| `server` JS | 3,190 | 115 | 3,075 | 26,071 | 830 | S1 (76 measured), S2 |
| Control center JS (`scripts/control-center`, `scripts/lib/control-center`, CLIs) | 5,230 | 70 | 5,160 | 40,789 | 620 | W1 (31 measured, conditional), inventory 34 |
| Mock and e2e harnesses (10 scripts) | 9,553 | 270 | 9,283 | 76,681 | 2,300 | M1 to M3 (226 measured, no browser run) |
| Other `scripts` and `scripts/lib` | 13,057 | 320 | 12,737 | 121,617 | 2,300 | inventory 126, small files |
| Root, preview, `refactor_audit`, skill script (JS) | 1,256 | 25 | 1,231 | 10,193 | 180 | extrapolation |
| **Total** | **94,660** | **about 1,850** | **about 92,810 (98.0%)** | **698,658** | **about 13,990** | **about 684,670 (98.0%)** |

Area baselines are a regrouping of `files.csv` and sum to the baseline exactly. Range for the total: 97.7% to
98.4% of baseline lines, 97.6% to 98.4% of tokens. With module splits added, see section 3.

Strict reading of "public surface unchanged": `refactor_audit/surface.mjs` records the exports of every module under
`src/` and `scripts/lib/` per file, so any helper shared ACROSS files there adds entries (no existing entry changes).
That touches A1 (41), A2 (about 68), `filingsQuoted` (6), M1 and the `pageBundle` part of M3 (about 154; roughly 100 of
it could be kept as file-private helpers in each mock instead) and W1 (31, a new served path). If the maintainer reads
additions as changes, subtract about 200 lines: the total becomes about 98.3%. C1, C2, C3 (bar `filingsQuoted`), M2, S1
and S2 add nothing to the snapshot.

## 5. What it would take to go further (for the maintainer to decide; not recommended here)

Each row is independent; figures are additional to section 4. None of them is a change I would make to tests or rules
myself.

| Relaxation | Rule or test that would change | Additional lines | Additional tokens | Note |
|---|---|---|---|---|
| Positional carrier rule rows and a rulebook entry factory | "no line-cramming", "no clever metaprogramming"; AGENTS.md on `kind: 'standard'` | 2,750 to 3,150 (about 3.1%) | about 5,000 (rough: two tokens per dropped key line) | Rule tables lose their key names |
| Unproven CSS selector merges | text pins on `sidepanel.css` (9 tests) plus a rendered check that does not exist | 345 | 1,100 | |
| Panel functions free to share new helpers | the by-name sandbox extraction (`test/sidepanel-safety.test.mjs`, two others) | under 200 | under 1,500 | Clone evidence in the panel is about 320 raw lines in all |
| Page adapters and recorder/trace allowed a shared file or a build step | adapter-alone tests (`test/geico-pa-adapter.test.mjs:84,214,616`, `test/progressive-pa-adapter.test.mjs:63`, `test/trace.test.mjs`), "no codegen" | about 120 | about 900 | |
| Web/terminal wording unified in the control center | `test/control-center.test.mjs:436-462`, "output formats unchanged" | under 100 | under 800 | |
| **All of the above** | | **about 3,500 to 3,900 (about 4%)** | **about 9,300 (1.3%)** | Total would be about 94% of baseline lines, 96.7% of tokens |
| Measure scope: count the ten mock and e2e scenario scripts as test code | the scope fixed in `refactor_audit/measure.mjs` | 9,553 (10.1%) | 76,681 (11.0%) | A reclassification, not a reduction; replaces their 270 above |
| Measure scope: count only what ships (extension and server), leaving out `scripts/` | same | 30,512 (32.2%) | 249,172 (35.7%) | Same remark; replaces all `scripts` savings above |
| Removing features (sizes only, summed from `files.csv` by file name): personal auto (two carriers, adapters, rulebooks, product module: 6,007 shipped plus 1,364 of mocks); developer recording and trace (2,394 shipped plus 998 in `scripts`); the Decisions provider (1,520, callers in shared files not counted); preview (560); one of the two control-center views (1,434 terminal or 3,424 web) | "no features removed", the frozen tests | about 14,300 to 16,300 (15 to 17%) together | not summed | Listed so the size of each is known; every one breaks frozen tests |

The steps stacked, always as a share of the original 94,660 lines (later steps are net of what earlier ones already took):

| Step | Lines left | % of baseline |
|---|---|---|
| Allowed changes (section 4) | about 92,800 | 98.0% |
| plus every pin and style rule above relaxed | about 89,100 | 94.1% |
| plus the ten harness scripts counted as tests | about 79,800 | 84.3% |
| plus the rest of `scripts/` left out of the measure | about 59,400 | 62.7% |
| plus the shipped features above removed (personal auto, recording and trace, Decisions, preview) | about 50,100 | about 53% |

So even the full stack, including a narrower definition of production code and four removed features, ends a little
above 50% of the original baseline (the last two rows are rough: sums by file name, overlaps estimated). The honest framing for
the maintainer: this codebase is dense and specific rather than redundant; the refactor can make it somewhat smaller
(about 2%) and, separately, better organized (at a small cost in lines), but not half the size.

## 6. Open points and limits of this study

- Mock prototypes were not run against a browser; `refactor_audit/e2e.sh` must pass on them before the numbers stand.
- The carrier prototypes were not type-checked or run under `npm test` (they were behaviour-compared instead).
- `refactor_audit/surface.mjs` was not rerun on any prototype. S1 and the carrier helpers add no export and move no
  route or env read; A1, A2, `filingsQuoted`, `mock-page.mjs` and `format.js` add exports or a served path.
- `tests/characterization/control-center.test.mjs` ("an offline center on an empty data folder") failed in the
  scratch copy with the original files too; it should be checked in the repository before it is relied on as a gate.
- Coverage boundary. Read structurally for this study (about 43,000 measured lines): the mock and e2e harnesses,
  `src/carriers`, `src/ai`, the rulebooks, `src/content/carriers`, `server/`, the control center and all CSS. NOT read
  structurally: the panel's JS and JSX (19,722), `src/kit` and the content scripts (about 9,000), the rest of `src`
  (8,653) and the other `scripts` (13,057). For those the figures rest on the line inventory, on the clone data and on
  the pins. The clone data gives no sign of a missed family there: normalized 50-token windows touch 1,511 raw lines
  in `sidepanel/` (712 within a file, 799 across files), 1,313 in `scripts/lib`, 1,434 in the rest of `src`, 694 in
  kit and content, and the cross-file hits I sampled are map-literal shape (`quote-summary.js:15-40` and
  `core.js:485-512` match `src/states.js`, `messages.js` and a dozen unrelated tables), not a `.js` renderer repeated
  as a `.jsx` view. That is evidence of absence at clone level only.
- Rows L1 and L2 (850 of the 1,850 lines) rest on the line inventory and on extrapolation, not on prototypes. Where a
  prototype checked the inventory it was once three times too high (AI files) and twice too low after formatting
  (`server/index.mjs` proxy rows, GEICO PA); treat L1 and L2 as good to within a factor of two, which moves the total
  by under half a point either way.
- C3's -170 is an estimate spread over four carrier files; only C1 and C2 are measured.
- The repository was left untouched: `git status --porcelain` shows only untracked files under `refactor_audit/`
  (`dead_code.md`, `progress.md`, `inventory.md`, `inventory/`), none written by this study, and no file outside
  `.git` is newer than this study's start. All prototypes and test runs used copies in the scratchpad.
