# Inventory G: Playwright mocks, extension e2e, intake mocks, ai-eval (read-only scan)

Scope: the nine files assigned in the brief. Raw line counts are `wc -l`; M is `measured code lines` from measure-files.csv (Prettier 100 cols). Removable counts are raw code lines (comments and blanks excluded). Nothing in the repository was edited.

Totals: 9 files, 6057 raw lines, 313 removable raw code lines (5.2%). By category: dead 14, duplicated 106, boilerplate 185, over-engineered 8, essential 0 (by definition of removable).

## Shared harness plumbing (the cross-file picture)

Existing shared code under `scripts/lib/` (grep, 2026-12-11):
- `scripts/lib/replay-server.mjs` `createReplayServer(root)`: static server over the repo that also serves the built fill engine. Already used by `scripts/intake-mocks.mjs:13,39`, `scripts/e2e.mjs:28,51`, `scripts/replay.mjs:3,8`.
- `scripts/lib/kit.mjs` `kitCode()` / `buildKit()`: the fill engine build. Used by every mock.
- There is NO Playwright helper in `scripts/lib/`: `grep -rn "chromium\|launchPersistentContext" scripts/lib` returns 0 hits. Launch, persistent-context, extension, route, world and checks plumbing is re-written in each mock.

Proposed single module (new): `scripts/lib/browser-harness.mjs`. Exports, each replacing the ranges listed:

| Theme | Where it repeats (exact ranges) | Replacement in `browser-harness.mjs` |
|---|---|---|
| Launch Chromium with headed flag | amwins-mock.mjs:117; progressive-pa-mock.mjs:53; geico-pa-mock.mjs:88; intake-mocks.mjs:42; geico-mock.mjs:191; geico-fixture.mjs:721-722 | `launchChromium({ headed })` |
| Launch with unpacked extension (persistent profile, --load-extension) | luna-mock.mjs:24, 49-50; extension-e2e.mjs:55, 66 (66 pinned, see below) | `launchExtensionContext({ profile, extDir, args })` plus `tempDir(prefix)` |
| Extension service worker id | luna-mock.mjs:121-123; extension-e2e.mjs:137-139 | `extensionWorker(context)` returning `{ worker, id }` |
| Open the side panel as a tab | luna-mock.mjs:135-136; extension-e2e.mjs:179 | `openSidePanel(context, id)` |
| Seed chrome.storage settings | luna-mock.mjs:132-134, 354-356, 380-381; extension-e2e.mjs:145-149 | `seedSettings(worker, settings)` |
| Edit the session intake through storage | luna-mock.mjs:183-188, 207-212; extension-e2e.mjs:271-278, 286-293 (as waits) | `editSessionIntake(panel, mutate)` and `waitForSavedEdit(panel, path, check, message)` |
| Static server over the repo | luna-mock.mjs:16-23 (own copy of createReplayServer, weaker: no HEAD, no traversal guard); progressive-pa-mock.mjs:37-51 and geico-pa-mock.mjs:58-85 (own servers with /api/ and /PrintQuote stubs); intake-mocks.mjs:38-41 (already uses createReplayServer) | Reuse `createReplayServer(root)`; add `listenLoopback(server)` returning the base URL; keep the per-mock route table as a callback |
| Intake PDF read | progressive-pa-mock.mjs:31-35 and geico-pa-mock.mjs:51-55 (readIntakeFields + readIntake, identical); intake-mocks.mjs:291-293 uses normalizeIntake (a different reader, commercial-auto only) | `readPersonalAutoIntake(root, today)` |
| Page errors | amwins-mock.mjs:119-120; progressive-pa-mock.mjs:56-57, 272; geico-pa-mock.mjs:93-95, 163; intake-mocks.mjs:286-287; luna-mock.mjs:129; extension-e2e.mjs:126-136; geico-mock.mjs:194-195, 627, 1136, 1190, 1254 | `collectPageErrors(page)` |
| Block outside requests | progressive-pa-mock.mjs:58, 273; geico-pa-mock.mjs:91; geico-fixture.mjs:739; geico-mock.mjs:199, 629, 1138, 1194-1204, 1256; luna-mock.mjs:116-119; extension-e2e.mjs:98-111 | `refuseExternal(page, refused)` |
| Isolated extension world (CDP) | geico-mock.mjs:206-218 (main), 632-644 (sidePage), 1141-1150 (noElevenPayments), 1208-1217 (steadyBeat), 1259-1268 (interchangeAndGl) | `isolatedWorld(page, { name, scripts, chromeStub })` |
| Kit plus page script sources | amwins-mock.mjs:27; intake-mocks.mjs:37; geico-pa-mock.mjs:39, 41-46; progressive-pa-mock.mjs:26, 28; geico-mock.mjs:57, 60-64 | `pageKit(files)` and `repoSource(rel)` |
| Wait for the next step / idle dock | amwins-mock.mjs:170; intake-mocks.mjs:73, 86; luna-mock.mjs:137-144 (waitForPanel, re-implements page.waitForFunction), 287-292 (dockIdle); extension-e2e.mjs:358-376 (quiet), 377-383 (idlePanel), 656-659 (within); geico-mock.mjs:512-516 (settled) | Use `page.waitForFunction` (async predicates are supported; extension-e2e already does this); keep `quiet` and `settled` as domain waits |
| Check and assert collection | amwins-mock.mjs:187-188, 195-196; intake-mocks.mjs:46 (check); luna-mock.mjs:42-45 (verify); geico-mock.mjs:360-361 (fail) and 1040-1060 | `createChecks()` returning `{ check, verify, checks, failures }` |
| Artifact saving | intake-mocks.mjs:24, 143, 205, 278, 301, 317-318; luna-mock.mjs:14, 412, 415, 628, 751-752, 755; extension-e2e.mjs:219, 253-257, 577, 590-595, 694-695 (screenshots when argv[2]); no artifacts in amwins, progressive, geico-pa, geico-mock | `writeArtifacts(dir, files)` plus `artifactDir(prefix)` |
| Safe read in a failure path | luna-mock.mjs:716-718 | `safely(fn, fallback)` |

Estimated size of `browser-harness.mjs`: about 110 to 130 raw lines (not counted below). Net repository reduction after the move: about 313 minus 120, roughly 190 raw lines.

## Pins that constrain removals (grep of test/)

- extension-e2e.mjs: test/extension-e2e-host.test.mjs:29-32 (MOCK_HOST route lines 76, 103, 109; MOCK_URL line 85), :40 (OFFLINE line 65), :42 (launchPersistentContext line 66), and the `constant()` regex reads MOCK_PATH/MOCK_PREFIX/PORTAL_PATH (lines 80-84). Those lines stay textually as they are.
- geico-mock.mjs: test/geico-mock-options.test.mjs:39, 43 reads the `const options = {` object inside fill() (lines 391-410). Not touched.
- intake-mocks.mjs: test/new-carrier.test.mjs:93-102 pins RUNNERS (lines 27-31), `arg('carrier', 'both')` (line 30) and `: RUNNERS[carrier](` (line 296). The `arg` name stays.
- luna-mock.mjs: test/workflows.test.mjs:15 runs `npm run mock:luna -- "$RUNNER_TEMP/artifacts"`, so argv[2] stays the output folder.
- ai-eval.mjs: test/ai-eval.test.mjs:40 copies the file and runs it; test/ai-eval-decisions.test.mjs:446, 470, 481 expect the table title (formatBakeoffTable, line 790). Every export stays.
- geico-fixture.mjs: test/geico-fixture.test.mjs:13 imports FAKE (line 37), PREFILLS (46), TOKEN_PATTERNS (701), privacyFindings (702).
- progressive-pa-mock.mjs and geico-pa-mock.mjs: only npm script names are pinned (test/workflows.test.mjs:55-56).
- amwins-mock.mjs: no pin (comment only, test/resolution.test.mjs:6).

## Per-file tables

### `scripts/amwins-mock.mjs` — raw 201 lines, measured M 395 code lines
Purpose: runs the saved AmWINS Business Auto application through the real fill engine, step by step, then checks each answer against EXPECT.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-13 | header comment, ts-nocheck | essential | comments | 0 |
| 2 | 14-21 | imports | essential | — | 0 |
| 3 | 22-24 | root path, headed flag | boilerplate | same two lines in every mock (geico-mock.mjs:55-56, geico-pa-mock.mjs:37-38, progressive-pa-mock.mjs:24-25) | 0 |
| 4 | 25-27 | PAGEKIT: field-key, carriers/amwins.js, kit | duplicated | same join at intake-mocks.mjs:37; `pageKit(files)` keeps it at one line | 0 |
| 5 | 28-48 | synthetic record | essential | — | 0 |
| 6 | 49-84 | EXPECT table | essential | — | 0 |
| 7 | 85-99 | AGENT_ANSWERS, DECLARATION | essential | — | 0 |
| 8 | 100-115 | --reversed rows and expected list | essential | — | 0 |
| 9 | 116-118 | browser launch, page with viewport | boilerplate | `launchChromium` (also geico-mock.mjs:191-192, intake-mocks.mjs:42) saves no line | 0 |
| 10 | 119-120 | page error collector | boilerplate | `page.on('pageerror')` pattern; `collectPageErrors(page)` | 1 |
| 11 | 121-125 | fixture URL, goto, PAGEKIT eval, plan | essential | — | 0 |
| 12 | 126-136 | plan, done/skip sets, lines, unfamiliar | essential | — | 0 |
| 13 | 137-168 | step loop: read step, fill, assertReportResolutions, report lines, agent answers | essential | the fill call is the same shape as progressive-pa-mock.mjs:62-68 (one line either way) | 0 |
| 14 | 169-172 | wait for background save and next step; loop close | duplicated | same wait shape as intake-mocks.mjs:73 and 86 (one line each, nothing to save) | 0 |
| 15 | 173-173 | loop close | essential | — | 0 |
| 16 | 174-186 | read every expected control (radio group, checkbox, datepicker, select, value) | duplicated | value reader at intake-mocks.mjs:90 and extension-e2e.mjs:535; shared `readControl`, keeps the radio branch 175-178 | 6 |
| 17 | 187-188 | wrong-answer filter | boilerplate | check collection repeated in luna-mock.mjs:42-45, intake-mocks.mjs:46, geico-mock.mjs:1040-1053; `createChecks()` | 1 |
| 18 | 189-198 | mock counters, timing, report lines | essential | — | 0 |
| 19 | 199-201 | console output, exit code | essential | — | 0 |

Total removable (raw): 8 of 201. Pinned by tests: none (comment only in test/resolution.test.mjs:6).

### `scripts/progressive-pa-mock.mjs` — raw 306 lines, measured M 514 code lines
Purpose: drives the Progressive Personal Auto quote pages (six steps plus Point of Sale) through the fill engine on a served quote page and asserts the answers.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-8 | header comment | essential | — | 0 |
| 2 | 9-22 | imports | essential | — | 0 |
| 3 | 23-25 | root, headed flag | boilerplate | as amwins-mock.mjs:22-24 | 0 |
| 4 | 26 | `src` reader | duplicated | geico-pa-mock.mjs:39 and geico-mock.mjs:57; `repoSource(rel)` | 1 |
| 5 | 27-29 | KIT (field-key, progressive adapter, kit), HTML fixture | duplicated | pageKit join as amwins-mock.mjs:27 | 0 |
| 6 | 30-35 | intake PDF read and readIntake, throw, record | duplicated | identical to geico-pa-mock.mjs:51-55; `readPersonalAutoIntake(root, today)` | 4 |
| 7 | 36-47 | server: createServer, /api/ 120 ms JSON stub, HTML reply | boilerplate | /api/ stub identical to geico-pa-mock.mjs:60-66; `startFixtureServer({ html, api })` | 6 |
| 8 | 48-52 | listen, address, url, blank lines | essential | — | 0 |
| 9 | 53-54 | browser launch, try | boilerplate | `launchChromium` | 0 |
| 10 | 55-60 | first page: newPage, errors, pageerror, route, goto, kit | boilerplate | same as page2 at 271-275; `openQuotePage(browser, url, kit)` | 5 |
| 11 | 61-68 | fillCurrentStep: buildPlan and __raterKit.fill | duplicated | same evaluate shape at geico-pa-mock.mjs:136-141 and page2 281-284; `fillStep(page, plan, opts)` | 5 |
| 12 | 69-70 | activeStep, setStep | essential | — | 0 |
| 13 | 71-270 | assertions for Named Insured, Products, Household, Additional Details, Coverages, Portfolio, Point of Sale | essential | — | 0 |
| 14 | 271-275 | second page: newPage, pageerror, route, goto, kit | boilerplate | same as 55-60 | 4 |
| 15 | 276-280 | plan2 for the Progressive-prior case | essential | — | 0 |
| 16 | 281-284 | second fill call | duplicated | same as 61-68 | 3 |
| 17 | 285-302 | Progressive-prior assertions, errors, success line | essential | — | 0 |
| 18 | 303-306 | finally: browser and server close | boilerplate | `withBrowserAndServer` | 2 |

Total removable (raw): 30 of 306. Pinned by tests: only the npm script name (test/workflows.test.mjs:56).

### `scripts/geico-pa-mock.mjs` — raw 681 lines, measured M 850 code lines
Purpose: runs the GEICO Personal Auto quote (gateway, policyholder through quote summary, Print Quote Proposal) through the fill engine and asserts each step.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-21 | header comment | essential | — | 0 |
| 2 | 22-35 | imports | essential | — | 0 |
| 3 | 36-38 | root, headed flag | boilerplate | as amwins-mock.mjs:22-24 | 0 |
| 4 | 39 | `src` reader | duplicated | progressive-pa-mock.mjs:26, geico-mock.mjs:57 | 1 |
| 5 | 40-46 | KIT (page-press, field-key, geico-pa adapter, kit) | duplicated | same pattern as progressive KIT; `pageKit(files)` | 5 |
| 6 | 47-50 | fixture HTML constants, PRINT_QUOTE_HTML | essential | — | 0 |
| 7 | 51-55 | intake PDF read (readIntakeFields, readIntake, throw) | duplicated | identical to progressive-pa-mock.mjs:31-35 | 4 |
| 8 | 56-57 | printQuoteRequests counter | essential | — | 0 |
| 9 | 58-59 | createServer, reqUrl | essential | — | 0 |
| 10 | 60-66 | /api/ stub (120 ms JSON) | boilerplate | identical to progressive-pa-mock.mjs:38-43 | 6 |
| 11 | 67-80 | /PrintQuote, /search-results and default routes, server close | essential | — | 0 |
| 12 | 81-83 | listen, address | boilerplate | `listenLoopback(server)` | 1 |
| 13 | 84-87 | origin, url, gatewayUrl | essential | — | 0 |
| 14 | 88-89 | browser launch, try | boilerplate | `launchChromium` | 0 |
| 15 | 90-91 | new context, context.route | boilerplate | route line identical to progressive-pa-mock.mjs:58 | 1 |
| 16 | 92-94 | page, errors | essential | — | 0 |
| 17 | 95 | pageerror | boilerplate | `collectPageErrors(page)` | 1 |
| 18 | 96-100 | popupPages and context page listener | essential | — | 0 |
| 19 | 101-104 | loadFresh: goto and kit | boilerplate | same as progressive page setup; `openQuotePage` | 2 |
| 20 | 105-130 | openPanelDocument (mirrors sidepanel/panel/fill.js openFillDocument) | essential | production mirror, not counted | 0 |
| 21 | 131-141 | fillOnPage: evaluate and __raterKit.fill call | duplicated | progressive-pa-mock.mjs:62-68, amwins-mock.mjs:139 | 3 |
| 22 | 142-160 | options object, fillCurrentStep, activeStep, setStep | essential | — | 0 |
| 23 | 161-163 | gateway page creation and pageerror | boilerplate | `collectPageErrors` | 1 |
| 24 | 164-205 | gateway block (ZIP replacement and Auto checkbox) | essential | — | 0 |
| 25 | 206-260 | Policyholder, Vehicle Prefill, Current Insurance assertions | essential | — | 0 |
| 26 | 261-296 | vehicle prefill values, Vehicle Information setup and colSel | essential | — | 0 |
| 27 | 297-303 | colSel: reader for the #veh-tbody cells | essential | kept as the shared form for item 36 | 0 |
| 28 | 304-339 | vehicle values, driver setup | essential | — | 0 |
| 29 | 340-346 | colVal: reader for the #drv-tbody cells | duplicated | same function as colSel (297-303) with another table id; keep one with a table parameter | 7 |
| 30 | 347-400 | driver values, license history setup | essential | — | 0 |
| 31 | 401-434 | License History, Incidents, Groups assertions | essential | — | 0 |
| 32 | 435-481 | Quote Summary 8a assertions | essential | — | 0 |
| 33 | 482-521 | Quote Summary 8b assertions (25/50/25) | essential | — | 0 |
| 34 | 522-557 | 8c silent revert, 8d form error assertions | essential | — | 0 |
| 35 | 558-565 | 8e fallback assertions | essential | — | 0 |
| 36 | 566-673 | full clear chain, stop steps | essential | — | 0 |
| 37 | 674-677 | final error assertion, success line | essential | — | 0 |
| 38 | 678-681 | finally: browser and server close | boilerplate | `withBrowserAndServer` | 2 |

Total removable (raw): 34 of 681. Pinned by tests: only the npm script name (test/workflows.test.mjs:55).

### `scripts/intake-mocks.mjs` — raw 319 lines, measured M 540 code lines
Purpose: runs the local synthetic intake PDFs against the AmWINS mock and the captured Progressive FAO replays, and records each check.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-4 | header, ts-nocheck | essential | — | 0 |
| 2 | 5-19 | imports | essential | — | 0 |
| 3 | 20-22 | root, arg helper | essential | `arg` name pinned by test/new-carrier.test.mjs:100 | 0 |
| 4 | 23-33 | pool, out, manifest, selected cases, RUNNERS, carriers, workers | essential | RUNNERS pinned, test/new-carrier.test.mjs:93-102 | 0 |
| 5 | 34-37 | KIT and kitFor (field-key, carrier adapter, kit) | duplicated | pageKit join as amwins-mock.mjs:27 | 0 |
| 6 | 38-41 | server, listen, base | boilerplate | already createReplayServer; `listenLoopback` | 1 |
| 7 | 42 | browser launch | boilerplate | `launchChromium` | 0 |
| 8 | 43-54 | queue, results, check, money, fill() | essential | `check` is the shared check (see table above) | 0 |
| 9 | 55-64 | amwinsCase start: GVW override, addInitScript, goto, kit eval, busy wait | boilerplate | goto plus kit eval plus busy wait | 2 |
| 10 | 65-88 | five-step loop with agent handoffs | essential | the two identical waits at 73 and 86 save no line | 0 |
| 11 | 89-101 | got: read the page values | duplicated | value reader, amwins-mock.mjs:174-186 and extension-e2e.mjs:535 | 1 |
| 12 | 102-146 | checks, screenshot, return | essential | — | 0 |
| 13 | 147-151 | progressiveCase start: layout name, replay path | essential | — | 0 |
| 14 | 152-153 | goto replay page and wait for window.replay | duplicated | identical to lookupCase 212-213 | 1 |
| 15 | 154-210 | replay layout load, per-page fill, expected answers | essential | — | 0 |
| 16 | 211 | lookupCase header | essential | — | 0 |
| 17 | 212-213 | goto replay page and wait | duplicated | same as 152-153 | 1 |
| 18 | 214-280 | lookup scenario controls and checks | essential | — | 0 |
| 19 | 281-305 | worker: job queue, parse PDF, normalizeIntake, result file | essential | — | 0 |
| 20 | 306-308 | try / finally browser and server close | essential | 1 line each | 0 |
| 21 | 309-319 | summary, summary.json, exit code | essential | — | 0 |

Total removable (raw): 6 of 319. Pinned by tests: RUNNERS lines and `arg('carrier', 'both')` (test/new-carrier.test.mjs:93-102, 296). Reader note: this file uses normalizeIntake while the two PA mocks use readIntake, so `readPersonalAutoIntake` is not the replacement here.

### `scripts/luna-mock.mjs` — raw 759 lines, measured M 1320 code lines
Purpose: drives the packaged extension on the AmWINS mock with intercepted OpenAI responses (Luna page review, claims box, first names) and checks the panel's behaviour end to end.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-3 | header | essential | — | 0 |
| 2 | 4-12 | imports | essential | — | 0 |
| 3 | 13-15 | root, out folder (argv[2], pinned), mkdir | essential | out folder pinned by test/workflows.test.mjs:15 | 0 |
| 4 | 16-21 | own static server over the repo | boilerplate | same job as scripts/lib/replay-server.mjs createReplayServer(root) (weaker: no HEAD, no traversal guard) | 5 |
| 5 | 22-23 | listen, base | boilerplate | `listenLoopback` | 1 |
| 6 | 24 | profile temp dir | essential | — | 0 |
| 7 | 25-41 | counters, AGENT_FACT, provider hosts, pageAnswersSent | essential | — | 0 |
| 8 | 42-45 | verify: checks.push plus assert.equal | boilerplate | `createChecks()` (also intake-mocks.mjs:46, amwins-mock.mjs:187) | 3 |
| 9 | 46-48 | try, phase, extension path | essential | — | 0 |
| 10 | 49-50 | launchPersistentContext with the extension args | boilerplate | `launchExtensionContext` (also extension-e2e.mjs:66) | 1 |
| 11 | 51-120 | context.route: OpenAI mocks for decisions, claims_review, driver_first_names, Luna | essential | — | 0 |
| 12 | 121-123 | service worker id | boilerplate | `extensionWorker(context)` (also extension-e2e.mjs:137-139) | 2 |
| 13 | 124-129 | mock and panel pages, viewport, pageerror collector | essential | — | 0 |
| 14 | 130-131 | phase, comment | essential | — | 0 |
| 15 | 132-134 | seed settings (aiOn, keys, autoFollowUps) | boilerplate | `seedSettings(worker, settings)` (also extension-e2e.mjs:145-149) | 2 |
| 16 | 135-136 | panel goto and reload | boilerplate | `openSidePanel(context, id)` (also extension-e2e.mjs:179) | 1 |
| 17 | 137-144 | waitForPanel: polls a function in the panel | over-engineered | re-implements page.waitForFunction, which takes an arg, a timeout and polling; the 8 call sites keep their lines | 8 |
| 18 | 145-158 | openMock: goto, inject Mock Luna choice, wait for tab | essential | — | 0 |
| 19 | 159-182 | loadPdf: clear, setInputFiles, review waits, reload | essential | — | 0 |
| 20 | 183-188 | storage edit of hazPlacard (and optional entity) | boilerplate | `editSessionIntake(panel, mutate)` | 5 |
| 21 | 189-202 | reload, tab wait, verify unchanged review count | essential | — | 0 |
| 22 | 203-206 | loadPdfMissingYears head | essential | — | 0 |
| 23 | 207-212 | storage edit of yearsInBusiness and yearsExperience | boilerplate | `editSessionIntake(panel, mutate)` | 5 |
| 24 | 213-214 | reload | essential | — | 0 |
| 25 | 215-251 | keyboardSelect: trusted typeahead | essential | — | 0 |
| 26 | 252-263 | addThreePriorRows | essential | — | 0 |
| 27 | 264-272 | openAgent, closeAgent | essential | — | 0 |
| 28 | 273-286 | clickFill with retry | essential | the selector string also at extension-e2e.mjs:383, 684 (a constant would save no line) | 0 |
| 29 | 287-292 | dockIdle with diagnostics | essential | — | 0 |
| 30 | 293-309 | openRow | essential | — | 0 |
| 31 | 310-342 | savedSettings, fillAndWait, waitSetting, installSnapshotVariation | essential | — | 0 |
| 32 | 343-713 | scenario: legacy profile, missing key, auto approval, reject, missing years, intake checks, conflict, slow, intake-checks off | essential | — | 0 |
| 33 | 714 | final console line | essential | — | 0 |
| 34 | 715-718 | catch head and safe() | boilerplate | `safely(fn, fallback)` | 3 |
| 35 | 719-750 | diagnostics object | essential | — | 0 |
| 36 | 751-752 | failure screenshot, failure.json | boilerplate | `writeArtifacts` | 1 |
| 37 | 753 | rethrow | essential | — | 0 |
| 38 | 754-758 | finally: summary.json, close context, close server, rm profile | boilerplate | `writeArtifacts`, profile removal in `tempDir` | 1 |

Total removable (raw): 38 of 759. Pinned by tests: argv[2] output folder (test/workflows.test.mjs:15). Note: the static server (rows 4-5) also serves the same files as createReplayServer; swapping it is a small behaviour change (HEAD and traversal handling), so it belongs with the maintainer's call.

### `scripts/extension-e2e.mjs` — raw 752 lines, measured M 1157 code lines
Purpose: runs the packaged extension (unpacked or store build) on the AmWINS mock: fill, agent answers, reloads, recording, quote summary, pop-out, usage events.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-43 | header comment | essential | — | 0 |
| 2 | 44-50 | imports | essential | — | 0 |
| 3 | 51-54 | PRODUCTION_HOST, ext path, CHANNEL check | essential | — | 0 |
| 4 | 55-56 | userDir, usageDir (mkdtemp) | essential | `tempDir` saves no line; userDir is never removed (only usageDir, line 720) | 0 |
| 5 | 57-59 | usage server, listen, url | boilerplate | `listenLoopback` | 1 |
| 6 | 60-66 | OFFLINE args and launchPersistentContext | essential | pinned, test/extension-e2e-host.test.mjs:40, 42 | 0 |
| 7 | 67-69 | LOCAL_HOSTS | essential | — | 0 |
| 8 | 70-76 | MOCK_HOST, USAGE_HOST, leavesMachine | essential | line 76 pinned, test/extension-e2e-host.test.mjs:29 | 0 |
| 9 | 77-85 | MOCK_PATH, MOCK_PREFIX, PORTAL_PATH, MOCK_URL | essential | pinned, test/extension-e2e-host.test.mjs:32 and constant() | 0 |
| 10 | 86-95 | DEFAULTS, VALUES, PROFILE, MINE | essential | — | 0 |
| 11 | 96-97 | MOCK_HTML, MOCK_ASSETS | essential | — | 0 |
| 12 | 98-100 | outside list, request listener, leavesMachine route | essential | — | 0 |
| 13 | 101-111 | store build MOCK_HOST route | essential | pinned, test/extension-e2e-host.test.mjs:30-31 | 0 |
| 14 | 112-117 | USAGE_HOST route (same shape as 102-111, not pinned) | duplicated | in-file copy; one helper `proxyTo(host, base)` | 3 |
| 15 | 118-125 | BENIGN list | essential | — | 0 |
| 16 | 126-136 | surface, noteError, console and weberror listeners | essential | — | 0 |
| 17 | 137-139 | service worker and id | boilerplate | `extensionWorker(context)` (also luna-mock.mjs:121-123) | 2 |
| 18 | 140-144 | id log, comment | essential | — | 0 |
| 19 | 145-149 | agent settings seed (serverUrl, aiOn off, profile) | boilerplate | `seedSettings(worker, settings)` (also luna-mock.mjs:132-134) | 3 |
| 20 | 150-156 | usage log, mock and panel pages | essential | — | 0 |
| 21 | 157-160 | panel viewport | essential | — | 0 |
| 22 | 161-178 | scroll and kit-count init script | essential | — | 0 |
| 23 | 179-180 | panel open and bring to front | essential | `openSidePanel` saves no line here | 0 |
| 24 | 181-186 | onAmwins, setInputFiles, intake wait | essential | — | 0 |
| 25 | 187-191 | store build: mock goto and portal wait | essential | — | 0 |
| 26 | 192-196 | site log, comments | essential | — | 0 |
| 27 | 197-202 | channelUi read | essential | — | 0 |
| 28 | 203-206 | wantUi, channelUiOk, log | essential | — | 0 |
| 29 | 207-241 | agent defaults asked and answered | essential | — | 0 |
| 30 | 242-258 | comments, CLEARED, client-details screenshots (argv[2]) | boilerplate | the narrow-viewport dance at 254-257 is `narrowShot(page, name)` | 4 |
| 31 | 259-270 | clearedBox check and clearing | essential | — | 0 |
| 32 | 271-278 | wait until the panel saves the cleared marital status | duplicated | same try/waitForFunction/throw shape as 286-293; `waitForSavedEdit(panel, path, check, message)` | 7 |
| 33 | 279-281 | VIN comment | essential | — | 0 |
| 34 | 282-285 | VIN fill and Tab | essential | — | 0 |
| 35 | 286-293 | wait until the panel saves the corrected VIN | duplicated | same as 271-278 | 7 |
| 36 | 294-296 | details close, log | essential | — | 0 |
| 37 | 297-301 | recording comment, RECORDS | essential | — | 0 |
| 38 | 302-309 | developer recording start and note | essential | — | 0 |
| 39 | 310-312 | fill click | essential | — | 0 |
| 40 | 313-337 | recording wait, zip checks | essential | — | 0 |
| 41 | 338-349 | AGENT_ANSWERS | essential | — | 0 |
| 42 | 350-357 | state, atStep, sleep | essential | — | 0 |
| 43 | 358-376 | quiet: settle the mock and the panel | essential | — | 0 |
| 44 | 377-383 | idlePanel and fillAgain | boilerplate | same wait as luna-mock.mjs:287-292 dockIdle; a shared idle helper | 3 |
| 45 | 384-397 | recorderContext, recordedKey (executeScript) | essential | — | 0 |
| 46 | 398-407 | acknowledgedEdit | essential | — | 0 |
| 47 | 408-432 | resumeFromPanel | essential | — | 0 |
| 48 | 433-522 | main answer loop | essential | — | 0 |
| 49 | 523-530 | manual and kit-count logs | essential | — | 0 |
| 50 | 531-555 | kept values read (v helper at 535, the reader) | duplicated | same reader as amwins-mock.mjs:174-186 and intake-mocks.mjs:90 | 1 |
| 51 | 556-564 | EXACT, lost list | essential | — | 0 |
| 52 | 565-576 | Prev step, After Prev, MOCK and REPORT logs | essential | — | 0 |
| 53 | 577 | panel.png (argv[2]) | essential | one line | 0 |
| 54 | 578-587 | earlier pages menu | essential | — | 0 |
| 55 | 588-597 | earlier-page screenshots with the narrow dance (argv[2]) | boilerplate | `narrowShot` | 3 |
| 56 | 598-602 | earlier-page checks, back | essential | — | 0 |
| 57 | 603-640 | quote summary (UX-05) checks and save | essential | — | 0 |
| 58 | 641-642 | usage upload click | essential | — | 0 |
| 59 | 643-647 | eventsIn: reads usage events folder | duplicated | the same folder read at 717-718 (stored); `readUsageEvents()` | 3 |
| 60 | 648-659 | panelPages, sidePanels, within | essential | — | 0 |
| 61 | 660-667 | pop-out start | essential | — | 0 |
| 62 | 668-672 | pop-out wait, mock front | essential | — | 0 |
| 63 | 673-683 | popup restore and fill | essential | — | 0 |
| 64 | 684 | fill-again on the popup (same selector as 383) | essential | — | 0 |
| 65 | 685-692 | popped-out fill wait and log | essential | — | 0 |
| 66 | 693-696 | popped-out screenshot with narrow dance (argv[2]) | boilerplate | `narrowShot` | 2 |
| 67 | 697-713 | pop-out checks, back to side panel | essential | — | 0 |
| 68 | 714-716 | pop-out failure log, context and usage server close | essential | — | 0 |
| 69 | 717-720 | stored events, profileWhole, usageDir removal | essential | — | 0 |
| 70 | 721-728 | usage log, channel check | essential | — | 0 |
| 71 | 729-747 | defaults check and log | essential | — | 0 |
| 72 | 748-752 | final result and exit | essential | — | 0 |

Total removable (raw): 39 of 752. Pinned by tests: test/extension-e2e-host.test.mjs:29-32, 40, 42 (MOCK_HOST, MOCK_URL, route, OFFLINE, launch); those lines are kept. Observation (not counted): userDir (`rater-ext-*`, line 55) is never removed; only usageDir is, at line 720.

### `scripts/geico-mock.mjs` — raw 1347 lines, measured M 1987 code lines
Purpose: plays the GEICO one-file quote (test/fixtures/geico/quote.html) with the site's behaviour, runs the fill engine the way the side panel does, and checks every answer and every extension click.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-42 | header comment | essential | — | 0 |
| 2 | 43-53 | imports | essential | — | 0 |
| 3 | 54-56 | root, headed flag | boilerplate | as amwins-mock.mjs:22-24 | 0 |
| 4 | 57 | source() reader | duplicated | geico-pa-mock.mjs:39, progressive-pa-mock.mjs:26; `repoSource(rel)` | 1 |
| 5 | 58-64 | KIT (field-key, geico adapter, kit), PRESS, RECORDER | essential | — | 0 |
| 6 | 65-94 | synthetic client record | essential | — | 0 |
| 7 | 95-177 | EXPECT table | essential | — | 0 |
| 8 | 178-190 | NEEDS_YOU, STOP_STEPS | essential | — | 0 |
| 9 | 191-199 | main page: launch, newPage, setDefaultTimeout, pageerror, PRESS init, refused route | boilerplate | same open sequence at sidePage 626-631, noElevenPayments 1135-1140, steadyBeat 1189-1193, interchangeAndGl 1253-1258; `openWorldPage` | 7 |
| 10 | 200-201 | goto, wait for view | boilerplate | goto and wait repeated the same way at 630-631, 1139-1140, 1257-1258 | 1 |
| 11 | 202-205 | comment block | essential | — | 0 |
| 12 | 206-218 | main isolated world: CDP session, createIsolatedWorld, inWorld, chrome stub, KIT, RECORDER | boilerplate | same bootstrap at 632-644, 1141-1150, 1208-1217, 1259-1268; `isolatedWorld(page, {...})` | 12 |
| 13 | 219-221 | tellRecorder, mock(), values() | essential | — | 0 |
| 14 | 222-240 | side-panel state (active, unitForms, unitShown, tabStep, agentKeys, doneSteps) | essential | mirrors sidepanel/panel/scope.js state | 0 |
| 15 | 241-256 | unitScope, editScope | duplicated | mirrors sidepanel/panel/scope.js:35 editScope and :57 unitScope; not counted (see note) | 0 |
| 16 | 257-282 | changeScopes | duplicated | mirrors sidepanel/panel/scope.js changeScopes; not counted | 0 |
| 17 | 283-300 | keysIn, keysOf, skipBy | essential | fill skip bookkeeping | 0 |
| 18 | 301-324 | pickUnitToAdd | duplicated | mirrors sidepanel/panel/fill.js:501 pickUnitToAdd; not counted | 0 |
| 19 | 325-333 | pick() | essential | — | 0 |
| 20 | 334-357 | heard(), poll() | essential | — | 0 |
| 21 | 358-374 | run state (lines, failures, fills, needsSeen, filledKeys, given, left, totalMs, reconciled) | essential | — | 0 |
| 22 | 375-410 | fill() plan and options object | essential | pinned, test/geico-mock-options.test.mjs:39, 43 | 0 |
| 23 | 411-479 | fill(): recorder pause and resume, report bookkeeping, log lines | essential | — | 0 |
| 24 | 480-483 | fillAll comment | essential | — | 0 |
| 25 | 484-494 | fillAll loop | duplicated | same loop shape as 498-507; one loop with a stop predicate | 3 |
| 26 | 495-497 | fillDrawn comment | essential | — | 0 |
| 27 | 498-507 | fillDrawn loop | duplicated | see 484-494 | 3 |
| 28 | 508-516 | visible, settled | essential | — | 0 |
| 29 | 517-521 | agent.press | essential | — | 0 |
| 30 | 522-529 | agent.go | essential | — | 0 |
| 31 | 530-543 | agent.radio, agent.text | essential | — | 0 |
| 32 | 544-559 | agent.choose | essential | — | 0 |
| 33 | 560-565 | agent.click | essential | — | 0 |
| 34 | 566-568 | pickList comment | dead | comments only | 0 |
| 35 | 569-578 | agent.pickList | dead | grep `pickList` in scripts/geico-mock.mjs: only 569; test/sidepanel-safety.test.mjs and test/fixtures/geico/mock.js hit other symbols; no `agent.pickList` caller | 10 |
| 36 | 579-580 | open comment | dead | comments only | 0 |
| 37 | 581-584 | agent.open | dead | grep `open(` and `.open` in scripts/geico-mock.mjs: only 581; no `agent.open` caller | 4 |
| 38 | 585 | end of agent object | essential | — | 0 |
| 39 | 586-592 | coverage(caption) | essential | — | 0 |
| 40 | 593-608 | leave, continued | essential | — | 0 |
| 41 | 609-619 | same, corrected | essential | — | 0 |
| 42 | 620 | formIdOf | essential | — | 0 |
| 43 | 621-625 | sidePage comment | essential | — | 0 |
| 44 | 626-631 | sidePage page open | boilerplate | see row 9 | 5 |
| 45 | 632-644 | sidePage isolated world | boilerplate | see row 12 | 12 |
| 46 | 645-647 | heard, recorder, return | essential | — | 0 |
| 47 | 648-649 | blank and comment | essential | — | 0 |
| 48 | 650-658 | agentSelect2Pick comment, AGENT_PICK | essential | — | 0 |
| 49 | 659-660 | agentSelect2Pick start, sidePage call | essential | — | 0 |
| 50 | 661-662 | plan for the business-description rule, length check | duplicated | same as 741-742 and 1273-1274 | 1 |
| 51 | 663-704 | select2 pick: fill, guard, follow-up | essential | — | 0 |
| 52 | 705-709 | usdotScreen comment | essential | — | 0 |
| 53 | 710-732 | usdotScreen | essential | — | 0 |
| 54 | 733-739 | slowSelect2 comment | essential | — | 0 |
| 55 | 740-742 | slowSelect2 start, plan | duplicated | see 661-662 | 1 |
| 56 | 743-756 | slowSelect2 modes loop | essential | — | 0 |
| 57 | 757-760 | gatewayZip comment | essential | — | 0 |
| 58 | 761-789 | gatewayZip | essential | — | 0 |
| 59 | 790-795 | quote header, firstForm, filledOn | essential | — | 0 |
| 60 | 796-800 | scenario start (Business Class fills) | essential | — | 0 |
| 61 | 801-1025 | scenario body: the agent's run through the quote | essential | — | 0 |
| 62 | 1026 | end of scenario | essential | — | 0 |
| 63 | 1027-1031 | try scenario, catch fail | boilerplate | repeated phase try/catch, rows 89-91 and 1032-1038 | 4 |
| 64 | 1032-1038 | loop over extra phases, each in try/catch | boilerplate | `runPhase(label, fn)` | 5 |
| 65 | 1039-1052 | EXPECT answers check | essential | — | 0 |
| 66 | 1053-1060 | NEEDS_YOU check | essential | — | 0 |
| 67 | 1061-1082 | unit and correction checks | essential | — | 0 |
| 68 | 1083-1093 | owner check, comments | essential | — | 0 |
| 69 | 1094-1110 | add, continue, picker, helper click checks | essential | — | 0 |
| 70 | 1111-1126 | kit press and Recalculate checks | essential | — | 0 |
| 71 | 1127-1129 | SSN and premium checks | essential | — | 0 |
| 72 | 1130-1133 | noElevenPayments comment | essential | — | 0 |
| 73 | 1134-1140 | noElevenPayments start and page open | boilerplate | see row 9 | 5 |
| 74 | 1141-1150 | noElevenPayments isolated world | boilerplate | see row 12 | 9 |
| 75 | 1151-1156 | carrier, plan, options, first fill | essential | — | 0 |
| 76 | 1157-1181 | noElevenPayments checks | essential | — | 0 |
| 77 | 1182-1188 | steadyBeat comment | essential | — | 0 |
| 78 | 1189-1193 | steadyBeat page open, ORIGIN, FILES, PRESS init | boilerplate | see row 9 (ORIGIN and FILES stay) | 3 |
| 79 | 1194-1205 | steadyBeat route (answers the session check) | essential | — | 0 |
| 80 | 1206-1207 | goto, wait for beats | essential | — | 0 |
| 81 | 1208-1217 | steadyBeat isolated world | boilerplate | see row 12 | 9 |
| 82 | 1218-1244 | steadyBeat body and checks | essential | — | 0 |
| 83 | 1245-1251 | interchange comment | essential | — | 0 |
| 84 | 1252-1258 | interchangeAndGl start and page open | boilerplate | see row 9 | 5 |
| 85 | 1259-1268 | interchangeAndGl isolated world | boilerplate | see row 12 | 9 |
| 86 | 1269-1275 | client, carrier build (1273-1274) | duplicated | same rules-filter carrier as 661-662; `planOnly` | 1 |
| 87 | 1276-1313 | interchange fill and checks | essential | — | 0 |
| 88 | 1314-1318 | try noElevenPayments | boilerplate | see row 63 | 4 |
| 89 | 1319-1323 | try interchangeAndGl | boilerplate | see row 63 | 4 |
| 90 | 1324-1328 | try steadyBeat | boilerplate | see row 63 | 4 |
| 91 | 1329-1347 | page errors, refused count, browser close, summary, exit | essential | — | 0 |

Total removable (raw): 122 of 1347. Pinned by tests: fill() options object (test/geico-mock-options.test.mjs:43).
Note, not counted: rows 15, 16 and 18 (lines 241-324) re-implement sidepanel/panel/scope.js editScope, changeScopes and unitScope and sidepanel/panel/fill.js pickUnitToAdd in GEICO form (about 60 code lines). Test code already reads production functions from source text; a shared extraction would remove them, but that is a maintainer decision.

### `scripts/geico-fixture.mjs` — raw 789 lines, measured M 1420 code lines
Purpose: builds the committed GEICO fixture (test/fixtures/geico/quote.html) from the ignored raw captures, with a privacy gate and a --check mode.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-24 | header comment | essential | — | 0 |
| 2 | 25-32 | imports, root, OUT | essential | OUT exported | 0 |
| 3 | 33-47 | FAKE identity, PREFILLS, money | essential | exported, test/geico-fixture.test.mjs:13 | 0 |
| 4 | 48-66 | FIXTURE_CSS | essential | — | 0 |
| 5 | 67-102 | VIEWS, VARIANTS, ALSO_HARVEST, INTERCHANGE_* | essential | — | 0 |
| 6 | 103-108 | VOID, RAW sets | essential | — | 0 |
| 7 | 109-167 | parse(): small HTML tree | essential | hand parser; jsdom (a devDependency, used in test/*.test.mjs) could replace it, but serialized bytes would change, so not counted | 0 |
| 8 | 168-199 | serializer and DOM helpers | essential | — | 0 |
| 9 | 200-210 | regex constants, PHONE, EMAIL, VIN | essential | — | 0 |
| 10 | 211-270 | learn(): sensitive values | essential | — | 0 |
| 11 | 271-288 | DROP sets, hiddenByAncestor | essential | — | 0 |
| 12 | 289-411 | scrubPage | essential | — | 0 |
| 13 | 412-427 | restList | essential | — | 0 |
| 14 | 428-510 | markupKit, drawQuestion, synthesizeView, placeholderView | essential | — | 0 |
| 15 | 511-525 | locateRaw (git worktree fallback) | essential | — | 0 |
| 16 | 526-697 | build(rawDir) | essential | exported, used by --dry-run and tests | 0 |
| 17 | 698-716 | privacyFindings | essential | exported, test/geico-fixture.test.mjs:13 | 0 |
| 18 | 717-720 | check() header comment and start | essential | — | 0 |
| 19 | 721-722 | import playwright, chromium.launch | boilerplate | `launchChromium` | 1 |
| 20 | 723-735 | probe (visible and hidden stems in the page) | essential | — | 0 |
| 21 | 736-743 | open(url, allow): newPage, route allow-list, pageerror | boilerplate | `openLocal(browser, url, allow)` (same as geico-mock.mjs:199, 629) | 2 |
| 22 | 744-766 | per-view comparison loop | essential | — | 0 |
| 23 | 767-789 | main: arguments, --check, build, privacy gate, write | essential | — | 0 |

Total removable (raw): 3 of 789. Pinned by tests: exports FAKE, PREFILLS, TOKEN_PATTERNS, privacyFindings (test/geico-fixture.test.mjs:13). No dead helpers found (every top-level name is referenced at least twice).

### `scripts/ai-eval.mjs` — raw 903 lines, measured M 1119 code lines
Purpose: offline scoring and opt-in live evaluation of Luna and OpenAI Decisions on page reviews, the claims-box review and the driver-name check, with replay and a bake-off table.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-18 | header comment | essential | — | 0 |
| 2 | 19-35 | imports | essential | — | 0 |
| 3 | 36-44 | paths, PROVIDERS, thresholds, costs (exported) | essential | exported | 0 |
| 4 | 45-48 | clone, tidy, isChoice | essential | — | 0 |
| 5 | 49-56 | USAGE_METRICS, safeMetric | essential | — | 0 |
| 6 | 57-60 | fail | essential | — | 0 |
| 7 | 61-69 | readCases: version, IDs and loop head | duplicated | same checks as readSet (458-465); readCases should call readSet with a per-entry check | 8 |
| 8 | 70-72 | readCases per-entry checks (context, items, expected) | essential | — | 0 |
| 9 | 73 | expertReviewed check in readCases | duplicated | identical to readSet line 465 | 1 |
| 10 | 74-100 | readCases item and expected checks, return | essential | — | 0 |
| 11 | 101-104 | safeKey | essential | — | 0 |
| 12 | 105-120 | providerItems, providerContext | essential | exported | 0 |
| 13 | 121-126 | lunaConfig | duplicated | same five lines as decisionsConfig 128-132; `providerConfig(env, { model, what })` | 4 |
| 14 | 127-127 | blank | essential | — | 0 |
| 15 | 128-132 | decisionsConfig | duplicated | see 121-126 | 4 |
| 16 | 133-154 | safeSuggestion | essential | — | 0 |
| 17 | 155-173 | safeLiveResult | essential | exported | 0 |
| 18 | 174-199 | runPageProvider | essential | — | 0 |
| 19 | 200-215 | runProvider, runDecisionsProvider | essential | exported | 0 |
| 20 | 216-234 | expectedMap, resultMap, estimateDecisionsCost | essential | — | 0 |
| 21 | 235-259 | calibrationBuckets | essential | — | 0 |
| 22 | 260-307 | computeCalibration | essential | exported | 0 |
| 23 | 308-314 | isDecisionsResult | essential | — | 0 |
| 24 | 315-451 | scoreResult | essential | exported | 0 |
| 25 | 452-457 | comments, NOTE_FLAGS, NOTE_NUMBERS | essential | — | 0 |
| 26 | 458-470 | readSet (the shared case-file reader) | essential | — | 0 |
| 27 | 471-491 | readNotesCases, readNamesCases | essential | exported | 0 |
| 28 | 492-506 | runEach | essential | — | 0 |
| 29 | 507-518 | runNotes | duplicated | same shape as runDecisionsNotes 537-550; `reviewRunner(build, parse, map)` | 2 |
| 30 | 519-524 | runNames header, comments | essential | — | 0 |
| 31 | 525-531 | runNames | duplicated | same shape as runDecisionsNames 556-570 | 2 |
| 32 | 532-536 | runDecisionsNotes header | essential | — | 0 |
| 33 | 537-550 | runDecisionsNotes | duplicated | see 507-518 | 1 |
| 34 | 551-555 | runDecisionsNames header | essential | — | 0 |
| 35 | 556-570 | runDecisionsNames | duplicated | see 525-531 | 1 |
| 36 | 571-577 | scoreNotes header, byId, flags | essential | — | 0 |
| 37 | 578-579 | run lookup and service-error branch | duplicated | identical lines at scoreNames 611-612 | 1 |
| 38 | 580-604 | scoreNotes body and aggregate | essential | exported | 0 |
| 39 | 605-611 | scoreNames header, byId, counters | essential | — | 0 |
| 40 | 612 | scoreNames service-error branch | duplicated | see 578-579 | 1 |
| 41 | 613-628 | scoreNames body and aggregate | essential | exported | 0 |
| 42 | 629-652 | requestKey, savingCall, replayCall | essential | exported | 0 |
| 43 | 653-659 | itemMatches | essential | — | 0 |
| 44 | 660-676 | providerLeaveRate | essential | same definition as scoreResult leave count; merging changes the loop, not counted | 0 |
| 45 | 677-746 | compareProviders | essential | exported | 0 |
| 46 | 747-759 | fmt helpers, formatBakeoffTable head | essential | — | 0 |
| 47 | 760-796 | formatBakeoffTable | essential | exported, pinned output (test/ai-eval-decisions.test.mjs:446) | 0 |
| 48 | 797-819 | valueAfter, parseArgs | essential | exported | 0 |
| 49 | 820-834 | scoreAll, scoreBakeoff | essential | — | 0 |
| 50 | 835-855 | runSingleProvider | duplicated | the decisions branch (839-847) and the luna branch (848-854) build the same object (run, notes, names); one builder with a provider argument | 6 |
| 51 | 856-870 | main: score path | essential | — | 0 |
| 52 | 871-880 | main: both providers, first writes (879-880) | duplicated | same two writes as 886-889; `writeSaved(options, result, store)` | 1 |
| 53 | 881-885 | main: both-provider output | essential | — | 0 |
| 54 | 886-889 | main: single-provider writes | duplicated | same two writes as 879-880; `writeSaved(options, result, store)` | 1 |
| 55 | 890-894 | main: single-provider output | essential | — | 0 |
| 56 | 895-903 | entry guard, error output | essential | — | 0 |

Total removable (raw): 33 of 903. Pinned by tests: exports and the bake-off table title (test/ai-eval-decisions.test.mjs:446-481); test/ai-eval.test.mjs:40 copies the file. Rows 7-9 and 29-35 must keep the same error messages if they move.

## Notes for the maintainer (not counted above)

1. Dead code: geico-mock.mjs `agent.pickList` (569-578) and `agent.open` (581-584) have no caller. Removing them is the only dead-code finding in the nine files.
2. Mock-side copies of production panel logic (geico-mock.mjs 241-324: editScope, changeScopes, unitScope, pickUnitToAdd, roughly 60 code lines) could be replaced by extracting the production functions from source, as the tests already do. Not counted: it needs a decision and changes what the mock tests.
3. luna-mock.mjs's own static server (16-21) lacks the HEAD and traversal guards of createReplayServer; swapping it is a small behaviour change.
4. extension-e2e.mjs never removes its userDir (`rater-ext-*`, line 55); only usageDir is removed (line 720). A temp-folder leak per run.
5. intake-mocks.mjs reads intakes with normalizeIntake; the two PA mocks use readIntake. The shared PDF reader must offer both, or intake-mocks keeps its own.
6. waitForPanel (luna-mock.mjs:137-144) and the e2e wait helpers re-implement page.waitForFunction; the change is safe because extension-e2e already passes async predicates to it.
