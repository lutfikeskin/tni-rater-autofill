# Inventory H: scripts/lib (maintainer CLIs and their libraries), read-only scan

Scope: the 14 files assigned (scripts/lib/signals.mjs, answer-key-sheet.html, recording.mjs, ledger.mjs, warehouse.mjs, proposals.mjs, learn.mjs, answer-key.mjs, ai-score.mjs, scripts/review.mjs, lib/benchmark.mjs, lib/daily.mjs, lib/layouts.mjs, scripts/benchmark.mjs). Raw = `wc -l`. Measured = `code` column of measure-files.csv (Prettier-formatted code lines; the measure is larger than raw because Prettier splits long lines, so removable estimates are in raw lines only).

Shared-helper check: `scripts/lib/events.mjs` already is the one usage-log loader (readEvents / loadEvents / quoteSessions / quotePage / isPageLayout). Every usage-log reader in the set goes through it (signals, learn, warehouse, benchmark, ai-score, layouts, review, lib/benchmark). Usage-log READING is therefore not duplicated in this set. What is duplicated is the post-load code: median, tally/count, a version comparator, a text normaliser, a markdown cell escape, plural helpers, the `--flag` argument parsing in the two CLIs, and the table printers.

Dead code: a grep over every non-exported `const`/`function` in the 13 .mjs files found no unused declaration. One exported name has no caller anywhere in the repository: `RESULTS` (scripts/lib/answer-key.mjs:221). It may not be removed (exports stay), so it is counted as nothing.

Removable totals (raw code lines): 92 of 6269 in the 14 files (1.5%). By category: duplicated 68, boilerplate 24, dead 0, over-engineered 0, essential 6177.

Shared-helper suggestion (one place, new or existing): a `scripts/lib/report-helpers.mjs` (or additions to events.mjs) holding `median`, `tally`/`countBy`, `plural(n, one)`, `markdownCell`, `shortTime` (the `slice(0,16).replace('T',' ')` form), `compareVersions` (ledger.mjs:244 is the canonical one), `squash`/`textOf`, `parseFlags(argv, valued)`, and a `table(title, note, rows, columns)` printer. Behaviour notes are on each row: where a copy differs (tie-break, null vs '—' for empty, averaging the two middles) it is NOT counted as removable.

---

### `scripts/lib/signals.mjs` — raw 795 lines, measured 1169 code lines
Purpose: the period's usage events reduced to the weekly numbers, funnel, fill failures, AI-by-build, problem reports and the markdown brief section (also feeds review.mjs, the warehouse and the ledger).

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 11-20 | imports | essential | 10 import lines, all used | 0 |
| 2 | 21-59 | masking, restricted-action test, tally/top/build/where helpers | essential | `tally` (56) is the canonical counter; answer-key.mjs:342 is a copy (counted there) | 0 |
| 3 | 61-66 | `byVersion` version comparator | duplicated | same job as ledger.mjs:244-249 `compareVersions` and daily.mjs:192-193; differs only in the tie-break (localeCompare on equal numbers), so not counted | 0 |
| 4 | 68-87 | finalPage/finalClick/loginPage, MIN_TEST_PREFIX, badFingerprints, tooShort | essential | used by quoteOutcomes and readTestList | 0 |
| 5 | 89-123 | NO_TEST_LIST, readTestList | essential | the test-run list, read by review, benchmark, weekly-signals | 0 |
| 6 | 125-148 | maintainerMatcher, testSessionsOf (line 138 `listed` normalising, 144-146 intake marks) | essential | the original of the copy in row 7 | 0 |
| 7 | 150-166 | learnerTestRuns | duplicated | lines 157 (`listed` normalising, a copy of 138) and 159-160 (the intake-marks loop, a copy of 144-146) inside the same file; a shared `intakeMarks(events)` helper would take both | 3 |
| 8 | 168-200 | quoteOutcomes (per quote and carrier: done / declined / stopped, logins) | essential | the warehouse reads it too (warehouse.mjs:311) | 0 |
| 9 | 202-269 | renamesToReview | essential | one proposal per renamed field, with the rule's line in src/carriers | 0 |
| 10 | 271-288 | signals(): since, sessions, period filter, quote and in-period sets | essential | the period filter `receivedAt(e) >= from` also in review.mjs:72 (one line each, not counted) | 0 |
| 11 | 289-302 | builds (version, channel, commits, rules, quotes, agents) | essential | feeds the Builds table | 0 |
| 12 | 304-338 | funnel: reached per page, visit order by median place | essential | ordering semantics; a simpler form would change the output | 0 |
| 13 | 340-361 | left-to-agent and failed tallies (once per quote, page and unit) | essential | | 0 |
| 14 | 363-417 | typed-from-intake (coverage share, paths, agents) | essential | | 0 |
| 15 | 419-428 | blockers per quote | essential | | 0 |
| 16 | 430-451 | hidden-tab fills (uses msMedian, 435), changed-page tallies | essential | | 0 |
| 17 | 453-476 | clicked and advanced actions, ambiguous Continue | essential | | 0 |
| 18 | 478-490 | fill errors, layout errors, dropped fields | essential | | 0 |
| 19 | 491-507 | AI by build, Luna's left questions and cited rules | essential | | 0 |
| 20 | 509-522 | problem reports with the fill around them | essential | | 0 |
| 21 | 524-533 | outcomes per carrier; line 532 `med`: a copy of msMedian (435) without the finite filter (values are always finite here) | duplicated | signals.mjs:435 `msMedian` | 1 |
| 22 | 535-603 | weekly numbers (once per quote), AI acted on, answer-key numbers, kpis object | essential | | 0 |
| 23 | 605-657 | crashes, settings, own defaults, clicks, dismissed checks, sources, platforms, lost events, missing sequence numbers | essential | | 0 |
| 24 | 659-699 | return object | essential | | 0 |
| 25 | 701-713 | keyCounts, keyLine (answer-key table cell) | essential | | 0 |
| 26 | 715-795 | markdown(): the Weekly signals brief | essential | line 752 `cell` is a copy of ledger.mjs:549 `cell` minus the newline rule (not identical, not counted); lines 718, 779, 788 repeat `slice(0,16).replace('T',' ')` (shortTime, not counted: same length) | 0 |

Total removable (raw): 4 of 795. Pinned by tests: exports and the markdown are pinned by test/weekly-signals.test.mjs (6 importers, reach.tsv); the test-list fingerprint rules are pinned by the same tests.

---

### `scripts/lib/answer-key-sheet.html` — raw 430 lines, measured 1067 code lines
Note: the measure's 1067 is more than the 430 raw lines of this file; the csv does not match the file as it is. Treated as the raw count here.
Purpose: the browser review page (model injected by answer-key.mjs sheetHtml): confirm or change each answer, save key.json.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-8 | doctype, head, comment | essential | | 0 |
| 2 | 9-71 | CSS | essential | one rule set; no duplicate rule found | 0 |
| 3 | 73-111 | header, intro prose, intakes, sections A/B/C markup | essential | prose is content, not code | 0 |
| 4 | 112-127 | model parse, Q/C maps, STORE, KINDS labels, today, kindOf, clone, el | essential | | 0 |
| 5 | 134-145 | sectionOf, fresh() | essential | | 0 |
| 6 | 146-176 | applyKey, keep, forget, restore | essential | | 0 |
| 7 | 178-185 | answered, stamp | essential | | 0 |
| 8 | 187-213 | buildKey() | essential | | 0 |
| 9 | 216-222 | summaryOf | essential | | 0 |
| 10 | 224-267 | editor(); line 245 is a copy of answer-key.mjs:43 `PATH` (the record-path regex); it can come from the model instead | duplicated | scripts/lib/answer-key.mjs:43 | 1 |
| 11 | 269-271 | chips, where, quoteName; line 270 `where` is a copy of benchmark.mjs:72 and proposals.mjs:430 (other language: the page cannot import them, so the model would have to carry the label) | duplicated | scripts/lib/proposals.mjs:430 | 1 |
| 12 | 273-283 | quoteTable | essential | | 0 |
| 13 | 285-308 | questionRow, chooser | essential | | 0 |
| 14 | 310-326 | cellRow | essential | | 0 |
| 15 | 328-351 | render() | essential | | 0 |
| 16 | 356-368 | confirmSection | essential | | 0 |
| 17 | 370-410 | by handler, download, save, load, hideDone | essential | | 0 |
| 18 | 411-427 | boot: data-confirm wiring, paths, intakes table, leftOut text (415 and 425 repeat the shortTime form) | essential | | 0 |

Total removable (raw): 2 of 430. Pinned by tests: test/answer-key.test.mjs:237 renders the page with sheetHtml and may match text in it; the two removed lines change no text, but check that test before a PR.

---

### `scripts/lib/recording.mjs` — raw 640 lines, measured 950 code lines
Purpose: reads a developer recording (zip or folder) and tells it as a timed story, per step, plus the outcome of each fill, waits by kind, Luna's calls, and a two-recording comparison. Not the usage log.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-18 | header and imports | essential | | 0 |
| 2 | 19-36 | readRecording(): folder or zip, recording.json and events.jsonl; line 34 is a JSON-lines parse | duplicated | events.mjs:23-31 readFile does the same split and per-line try/parse | 1 |
| 3 | 38-62 | clock, secs, quote, codePath, BY/TRIED, LOADED_HOW, loadLine, fieldName, docY | essential | | 0 |
| 4 | 64-74 | yours, whose, many (plural), failed | essential | `many` is the same idea as ledger.mjs:550 `n` (not counted: each file keeps its own) | 0 |
| 5 | 75-91 | SPANS, WAITS, NOT_TAKEN, FILL_HOW, endedSaid, slackSaid | essential | WAITS (86) is pinned as source text by test/trace.test.mjs:492-495 | 0 |
| 6 | 92-107 | median (averages the two middle values), isAction | essential | not the same as signals.mjs:532 (lower middle), so not counted | 0 |
| 7 | 109-125 | cliArgs (flag grammar: --out, --compare) | essential | the CLI argument grammar; compare with review.mjs:35-40 (row in that file) | 0 |
| 8 | 127-148 | segments (pages and steps in order) | essential | | 0 |
| 9 | 150-245 | actions(): one branch per event kind | essential | each branch carries its own wording | 0 |
| 10 | 247-306 | stepTimes, timeTable | essential | | 0 |
| 11 | 308-342 | outcomes (each fill's run, held-by, failed or left questions) | essential | | 0 |
| 12 | 344-359 | waitTable | essential | | 0 |
| 13 | 361-405 | Luna lines and lunaSection | essential | | 0 |
| 14 | 407-422 | waitGroups | essential | | 0 |
| 15 | 424-489 | prepared(): fill ms, slack, answer waits, steps | essential | | 0 |
| 16 | 491-551 | recordingReport (Markdown) | essential | | 0 |
| 17 | 553-580 | recordingSummary (data for --compare and the tests) | essential | | 0 |
| 18 | 582-640 | compareReport | essential | | 0 |

Total removable (raw): 1 of 640. Pinned by tests: test/trace.test.mjs:491-495 reads this file's source and matches `const WAITS = {…}` (line 81-86), so that line must keep its form; test/recording.test.mjs imports readRecording, recordingSummary, compareReport, cliArgs.

---

### `scripts/lib/ledger.mjs` — raw 598 lines, measured 729 code lines
Purpose: reads the open weekly-review ledger issue (item lines, signatures), checks each item's fix against the builds in the period, and renders the ledger check and weekly-numbers comparison.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-21 | header, imports, ITEM_LINE, TYPE, PRS, STATUS | essential | | 0 |
| 2 | 23-61 | parseItemLine | essential | | 0 |
| 3 | 63-79 | numbersTable (the weekly numbers table of the ledger) | essential | | 0 |
| 4 | 81-102 | parseLedger | essential | | 0 |
| 5 | 104-175 | signature grammar: tokenize, condition, clause, parsePattern | essential | | 0 |
| 6 | 177-202 | parseSignature (structured or free text) | essential | | 0 |
| 7 | 204-239 | valueAt, present, holds, matches, scenarioOf | essential | | 0 |
| 8 | 241-249 | compareVersions (canonical) | essential | the copies are counted in signals.mjs (row 3 there, tie-break differs) and daily.mjs:192-193 | 0 |
| 9 | 251-287 | fixOf, buildContains | essential | | 0 |
| 10 | 289-297 | buildKey, buildName, gitEnv | essential | buildName is near review.mjs:154 buildOf (not identical: not counted) | 0 |
| 11 | 299-328 | gitReader (memoised git) | essential | | 0 |
| 12 | 330-333 | sessionOf | essential | | 0 |
| 13 | 335-393 | judgePattern | essential | | 0 |
| 14 | 395-401 | countNamed | essential | | 0 |
| 15 | 403-414 | combine | essential | | 0 |
| 16 | 416-462 | judgeItem | essential | | 0 |
| 17 | 464-497 | NUMBERS (the tracked numbers, their redefinitions) | essential | pinned by test/ledger.test.mjs:499-523 | 0 |
| 18 | 499-505 | cellNumber | essential | | 0 |
| 19 | 507-542 | weeklyRows (trend rules) | essential | | 0 |
| 20 | 544-547 | inPeriod | essential | same period filter as signals.mjs:283 and review.mjs:72 (one line each, not counted) | 0 |
| 21 | 549-550 | cell, n (plural) | essential here | copies: signals.mjs:752 (without newline rule) and recording.mjs:72 `many`; shared helper would own them | 0 |
| 22 | 552-573 | evidence (the table's evidence cell) | essential | | 0 |
| 23 | 575-598 | markdown() | essential | | 0 |

Total removable (raw): 0 of 598. Pinned by tests: test/ledger.test.mjs asserts rendered markdown (lines 499-523). Its own duplicates are credited to signals.mjs and daily.mjs.

---

### `scripts/lib/warehouse.mjs` — raw 376 lines, measured 631 code lines
Purpose: builds the quoting-history DuckDB file: table and view definitions, rows from the usage events (quotes, vehicles, drivers, prior insurance, carriers, premiums, final answers), and the writer.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-12 | header, imports (events.mjs, signals.mjs, learn.mjs) | essential | | 0 |
| 2 | 14-57 | PROFILE_COLUMNS, UNIT_COLUMNS (the column table) | essential | data | 0 |
| 3 | 59-189 | TABLES (columns, keys, comments) | essential | schema data | 0 |
| 4 | 191-210 | VIEWS (v_quotes, v_quote_premium, v_quote_sales) | essential | | 0 |
| 5 | 212-229 | sqlString, schemaSql | essential | | 0 |
| 6 | 231-244 | value casts (str, int, bool, strs, group, list), cast table, constants | essential | the cast table and writeWarehouse dispatch map the same types, but the appender API needs both | 0 |
| 7 | 246-252 | eventRows | essential | | 0 |
| 8 | 254-338 | warehouseRows (profile, vehicles, drivers, prior insurance, carriers, premiums, answers) | essential | | 0 |
| 9 | 340-376 | writeWarehouse (DuckDB appender) | essential | | 0 |

Total removable (raw): 0 of 376. Pinned by tests: test/warehouse.test.mjs imports warehouseRows and the table definitions; no source-text pins.

---

### `scripts/lib/proposals.mjs` — raw 471 lines, measured 578 code lines
Purpose: drafts one rule proposal per question left to the agent (Luna, or OpenAI Decisions, or the hybrid), checks each against the schema and TNI's rules, scores it against the agents' answers, and renders the proposals section.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-32 | header, imports, typedefs | essential | | 0 |
| 2 | 34-41 | KINDS, PROPOSAL_PROVIDERS, NONE, MAX_EXPLANATION, KEYS | essential | | 0 |
| 3 | 42 | INSTRUCTIONS (prompt text) | essential | | 0 |
| 4 | 43-54 | object, oneOf, intakeFields, valuesOf | essential | | 0 |
| 5 | 56-86 | proposalRequest (Luna's request: schema, state, size check) | essential | the state object 72-80 is the one kept copy | 0 |
| 6 | 88-125 | problem(), parseProposal() (code-side checks) | essential | | 0 |
| 7 | 127-142 | scoreProposal | essential | | 0 |
| 8 | 144-167 | proposeRules (Luna loop) | essential | this is the loop the other two copy; kept | 0 |
| 9 | 169-172 | Decisions constants (MAX_DECISIONS_OPTS) | essential | | 0 |
| 10 | 174-186 | decisionsProposalRequest header and answer list; line 186 repeats line 62 (`answers` computed the same way, with a slice) | duplicated | proposals.mjs:62 | 1 |
| 11 | 187-197 | decisionsProposalRequest state object (190-197), a copy of 72-80 without intakeFields | duplicated | proposals.mjs:72-80; one shared `proposalState(c, rules, fields)` | 8 |
| 12 | 198-268 | decisionsProposalRequest questions (predicates, choices, size check) | essential | data | 0 |
| 13 | 270-285 | readDecisionPredicate, readDecisionChoice | essential | | 0 |
| 14 | 287-343 | parseDecisionsProposal (enforces agentsOwn in code) | essential | | 0 |
| 15 | 345-375 | proposeRulesWithDecisions: lines 361-374 are the loop of proposeRules (152-166) with a different token count; one `draftEach(candidates, {max, build, call, parse})` | duplicated | proposals.mjs:152-166 | 13 |
| 16 | 377-427 | proposeRulesHybrid (screen, then Luna drafts) | essential | | 0 |
| 17 | 429-438 | pct, where, counted, decide | essential | pct is a copy in scripts/benchmark.mjs:70 (counted there) | 0 |
| 18 | 440-471 | proposalsMarkdown | essential | | 0 |

Total removable (raw): 22 of 471. Pinned by tests: test/proposals.test.mjs and test/proposals-decisions.test.mjs import the proposers and proposalsMarkdown: names and signatures stay.

---

### `scripts/lib/learn.mjs` — raw 501 lines, measured 551 code lines
Purpose: learns from the usage events what each question's answer should be (standard, per-state, mapping, review, page answer, agent-only) and lists the undecided candidates for rule proposals.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-24 | header, imports | essential | | 0 |
| 2 | 26-33 | CHOICE, textOf (27), UI_CHROME, tidyLabel, blind | essential except 27 | textOf is a copy of daily.mjs:34 `text` and layouts.mjs:71 `textOf` (same expression); counted on line 27 | 1 |
| 3 | 35-47 | ATTESTATION, CLIENT_FACT, agentsOwn | essential | | 0 |
| 4 | 49-89 | identify, questionOf | essential | | 0 |
| 5 | 91-152 | finalAnswers (who gave each answer, corrections) | essential | | 0 |
| 6 | 154-212 | pageLeftAnswers (the page's answer left standing) | essential | | 0 |
| 7 | 214 | share | essential | | 0 |
| 8 | 216-228 | newestRules | essential | | 0 |
| 9 | 230-273 | learn(): options, claims, observations by question | essential | | 0 |
| 10 | 274-300 | learn(): suggestion buckets, fingerprints, support | essential | | 0 |
| 11 | 302-330 | consider(): caption, identity, mapped-or-not, review and page-answer branches; lines 328-330 count values by hand then call share | duplicated | the count-then-share form repeated at 363-365, 398-400, 409-416 | 1 |
| 12 | 332-338 | pageAnswer suggestion push | essential | | 0 |
| 13 | 340-360 | mapped branch: review suggestion | essential | | 0 |
| 14 | 362-366 | standard and byState: lines 363-364 count by hand | duplicated | same pattern as 328-330 (one shared `shareOf(list, pick)`) | 1 |
| 15 | 368-391 | agent line, standard, byState | essential | | 0 |
| 16 | 393-405 | pageSets: lines 398-399 count by hand | duplicated | same pattern, the third copy | 1 |
| 17 | 407-419 | mapping: lines 409-412 count by hand | duplicated | same pattern, the fourth copy | 1 |
| 18 | 421-445 | undecided list, pasted rules, sorting, return | essential | | 0 |
| 19 | 447-474 | undecidedOf (candidate for proposals) | essential | | 0 |
| 20 | 476-485 | quote, target (the rule's selector) | essential | | 0 |
| 21 | 487-499 | decision text, agentRule | essential | `decision` text is pinned by use in proposals and the weekly skill | 0 |
| 22 | 501 | squash (label normaliser) | duplicated | benchmark.mjs:38 (lib) and coverage.mjs:11, identical body | 1 |

Total removable (raw): 6 of 501. Pinned by tests: test/learn.test.mjs (reach 3 for the file; layouts pin counts through learn). The suggestion shapes are pinned by that test.

---

### `scripts/lib/answer-key.mjs` — raw 492 lines, measured 550 code lines
Purpose: TNI's answer key: the key's format and checks, scoring of today's rules and the agents' answers against it, keyByQuestion, the review-sheet model and sheetHtml.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-30 | header comments | essential | | 0 |
| 2 | 31-37 | imports | essential | | 0 |
| 3 | 39-43 | KEY_KIND, KINDS, CHOICE, PATH | essential | PATH also copied in answer-key-sheet.html:245 (counted there) | 0 |
| 4 | 45-54 | answerKind | essential | | 0 |
| 5 | 56-66 | byIdOnly, quotePage re-export, keyable | essential | | 0 |
| 6 | 68-86 | readKey | essential | | 0 |
| 7 | 88-103 | unitName, unitPath, listPath | essential | | 0 |
| 8 | 105-143 | keyCells, keyEntry | essential | | 0 |
| 9 | 145-157 | wanted | essential | | 0 |
| 10 | 159-198 | PAGE_PICKS, yesNo, sameText, keyVerdict, VERDICT, agentVerdict | essential | | 0 |
| 11 | 200-219 | scoreCell | essential | | 0 |
| 12 | 221 | RESULTS: exported, no caller in the repository | dead export | grep finds the definition only; kept because exports stay | 0 |
| 13 | 222-223 | counts() factory | essential | | 0 |
| 14 | 225-258 | keyEntries, scoreKey | essential | | 0 |
| 15 | 260-264 | rightPercent | essential | | 0 |
| 16 | 266-282 | keyByQuestion | duplicated | the same skeleton as lib/benchmark.mjs:349-366 byQuestion; counted there | 0 |
| 17 | 284-288 | compareKey | essential | | 0 |
| 18 | 290-306 | COVERAGE_PAGE, show, holdable, raw, STATUS | essential | | 0 |
| 19 | 309-343 | agentText, readable, intakeValues, frozen, tally (342) | duplicated | line 342 is the same one-line counter as signals.mjs:56 `tally` | 1 |
| 20 | 345-484 | sheetModel (review-sheet rows and proposals) | essential | | 0 |
| 21 | 486-492 | sheetHtml (injects the model into the page) | essential | | 0 |

Total removable (raw): 1 of 492. Pinned by tests: test/answer-key.test.mjs imports the named functions (line 16) and renders sheetHtml (line 237).

---

### `scripts/lib/ai-score.mjs` — raw 410 lines, measured 497 code lines
Purpose: scores Luna's page-review decisions and leaves against what each quote finally kept (exact match, Wilson intervals, evidence tiers, candidates).

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-22 | header comments | essential | | 0 |
| 2 | 23-29 | imports, PUT_IN, KEPT_OFF | essential | | 0 |
| 3 | 31-43 | tidy, CHECKED, UNCHECKED, sameChoice | essential | tidy is the same as learn.mjs:27 without the tag strip; not counted | 0 |
| 4 | 45-59 | wilson | essential | | 0 |
| 5 | 61 | viewOk | essential | | 0 |
| 6 | 63-116 | outcomeIndex | essential | | 0 |
| 7 | 118-178 | aiScore | essential | | 0 |
| 8 | 180-181 | SIDE_REVIEWS | essential | | 0 |
| 9 | 183-210 | requestStats; line 193 `sum` is a copy of review.mjs:112 | duplicated | scripts/review.mjs:112 | 1 |
| 10 | 212-218 | recordBase | essential | | 0 |
| 11 | 220-244 | rates, groupBy | essential | | 0 |
| 12 | 246-321 | summarize (tiers, leave reasons, wrong picks, candidates) | essential | | 0 |
| 13 | 323-325 | pct, ci, cell | essential | | 0 |
| 14 | 327-351 | compareScores | essential | | 0 |
| 15 | 353-410 | markdown() | essential | | 0 |

Total removable (raw): 1 of 410. Pinned by tests: test/ai-score.test.mjs (reach 3).

---

### `scripts/review.mjs` — raw 279 lines, measured 430 code lines
Purpose: the weekly review in one command: summary, AI assistant, speed, problem reports and the learn, layouts, transitions and captures reports, written to reviews/review-<date>.md.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-19 | header comments (usage text) | essential | | 0 |
| 2 | 21-32 | imports | essential | | 0 |
| 3 | 34-40 | root, args, fail, opt, valued, inputs | boilerplate | same flag scanning as scripts/benchmark.mjs:34-46 and lib/recording.mjs:114-125; a shared `parseFlags(argv, valued)` | 4 |
| 4 | 41-51 | input check, test list read and warning | essential | | 0 |
| 5 | 53-67 | today, previous review, since, out, side folder | essential | | 0 |
| 6 | 69-77 | load events, period filter, test-run split | essential | | 0 |
| 7 | 79-100 | temp file, run() child process helper, cleanup | essential | | 0 |
| 8 | 102-124 | weekly numbers (signals), quotes, agents, states, corrections | essential | | 0 |
| 9 | 112 | `sum` (also in ai-score.mjs:193) | duplicated | counted in ai-score | 0 |
| 10 | 126-157 | AI assistant: decisions by question, uncovered questions | essential | | 0 |
| 11 | 159-180 | report head and "At a glance" table | essential | | 0 |
| 12 | 181-200 | AI assistant section | essential | | 0 |
| 13 | 202-232 | Speed section (per page and per question) | essential | | 0 |
| 14 | 234-239 | Problem reports section | essential | | 0 |
| 15 | 241-252 | coverage, new questions, rule suggestions, usage summary, layouts, captures, transitions sections | essential | | 0 |
| 16 | 254-268 | write report and --summary JSON | essential | | 0 |
| 17 | 269 | console line | essential | | 0 |
| 18 | 271-275 | count(list): tallies keys into an object (review's copy of signals.mjs:56 tally) | duplicated | signals.mjs:56; answer-key.mjs:342 | 5 |
| 19 | 276-279 | median(list), returns '—' for empty; copy of signals.mjs:435 and 532 (returns null; same middle element) | duplicated | scripts/lib/signals.mjs:435 | 4 |

Total removable (raw): 14 of 279 (args 4, count 5, median 4, sum 1). Pinned by tests: test/learn.test.mjs:878 and 940 read the review's output; the flag names (--since, --tests, --out, --summary, --all) stay.

---

### `scripts/lib/benchmark.mjs` — raw 397 lines, measured 408 code lines
Purpose: the replay benchmark: runs today's rules on each recorded quote (intake read again), pairs each answer with the agent's final answer and scores agree, differ, unsure, blank, left.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-23 | header comments | essential | | 0 |
| 2 | 24-36 | imports, CHOICE | essential | | 0 |
| 3 | 38 | squash (label normaliser) | duplicated | learn.mjs:501; coverage.mjs:11 | 1 |
| 4 | 40-51 | moneyTokens | essential | | 0 |
| 5 | 53-89 | choiceVerdict | essential | | 0 |
| 6 | 91-112 | textVerdict | essential | | 0 |
| 7 | 114-123 | truthOf | essential | | 0 |
| 8 | 125-129 | activeOf | essential | | 0 |
| 9 | 131-132 | kindOf | essential | | 0 |
| 10 | 134-143 | ruleByPath | essential | | 0 |
| 11 | 145-167 | elementIds: loop over page-layout fields keyed by session, page, step and label | duplicated | the same loop skeleton as layoutOptions (172-183) | 2 |
| 12 | 169-183 | layoutOptions: the same loop skeleton (lines 174-177) | duplicated | elementIds (148-151) | 2 |
| 13 | 185-247 | today(): claims, rule paths, unit steps, answer status | essential | | 0 |
| 14 | 249-251 | shown | essential | exported | 0 |
| 15 | 253-332 | benchmark(): replays each quote, builds rows | essential | | 0 |
| 16 | 334-344 | summarize | essential | | 0 |
| 17 | 346-347 | NOW labels | essential | | 0 |
| 18 | 349-366 | byQuestion: one row per question (Map, Set of intakes, pairs Map, sort) | duplicated | scripts/lib/answer-key.mjs:266-282 keyByQuestion: the same skeleton; one shared `groupQuestions(rows, extra)` | 6 |
| 19 | 368-386 | CHANGES, changeKind | essential | | 0 |
| 20 | 388-397 | compareRuns | essential | rules expression (139, 196) is not counted: 196 has a filter | 0 |

Total removable (raw): 11 of 397 (squash 1, layout loop 4, byQuestion skeleton 6). Pinned by tests: test/benchmark.test.mjs (imports changeKind, textVerdict, compareRuns) and the scripts' output.

---

### `scripts/lib/daily.mjs` — raw 324 lines, measured 389 code lines
Purpose: the daily review's window, questions without a rule, quiet-stretch and server heartbeat, alerts thresholds and the daily issue comment body.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-13 | header, imports, receivedAt | essential | | 0 |
| 2 | 15-26 | lastSuccess, windowStart, DOWNLOAD_STEP | essential | | 0 |
| 3 | 28-41 | questionId | essential | | 0 |
| 4 | 43-47 | AmWINS mock ids (mockFor) | essential | | 0 |
| 5 | 49-82 | questions(), uncoveredQuestions | essential | | 0 |
| 6 | 84-116 | QUIET_HOURS, lastReceipts, quietStretch | essential | | 0 |
| 7 | 118-140 | ALERTS thresholds | essential | | 0 |
| 8 | 142-206 | alerts(): page-changed, renamed, failed-rise, crashes, lost | essential except 172-173 | lines 172-173 (`if (e.install) c.installs.add`, `c.runs++`) copy 152-153 in the same function | 2 |
| 9 | 192-193 | version, newer (a copy of ledger.mjs:244-249 compareVersions, and of signals.mjs:61-66) | duplicated | ledger.mjs:244 | 2 |
| 10 | 208-216 | decide | essential | | 0 |
| 11 | 218-265 | commentBody | essential | | 0 |
| 12 | 266-301 | DRIFT_PER_PAGE, DRIFT_LINES, alertLines, alertLine | essential | | 0 |
| 13 | 302-305 | rebuild, MAX_PROBLEMS | essential | | 0 |
| 14 | 306-315 | untrusted | essential | | 0 |
| 15 | 316-324 | minute, MAX_COMMENT | essential | | 0 |
| 16 | 34 | text(s): lower-cased, whitespace-collapsed (a copy of learn.mjs:27 textOf) | duplicated | learn.mjs:27; layouts.mjs:71 | 1 |

Total removable (raw): 5 of 324 (text 1, version 2, alerts install/run counting 2). Pinned by tests: test/daily.test.mjs (reach 1 plus daily-issue and daily-run); the workflow text is pinned by test/daily.test.mjs:24-184.

---

### `scripts/lib/layouts.mjs` — raw 348 lines, measured 365 code lines
Purpose: merges page_layout events into one layout per carrier, state and product: pages, questions, options, follow-up conditions; and the field identities the learner uses.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-11 | header, imports | essential | | 0 |
| 2 | 13-31 | STEPPED, BY_ID, layoutStep, ENTITY_PAGES | essential | | 0 |
| 3 | 33 | KIND | essential | | 0 |
| 4 | 35-40 | tidy (36, a copy of drift.mjs:57 with `?? ''`), dedupe | duplicated | scripts/lib/drift.mjs:57 | 1 |
| 5 | 42-48 | layoutKey | essential | | 0 |
| 6 | 50-57 | triggerIdentity | essential | | 0 |
| 7 | 59-139 | snapshotKeys (field keys across layouts, rows, repeated texts) | essential | | 0 |
| 8 | 141-163 | addField | essential | | 0 |
| 9 | 165-185 | mergeUnnamed | essential | | 0 |
| 10 | 187-201 | sameIdentities | essential | | 0 |
| 11 | 203-205 | baseId | essential | | 0 |
| 12 | 207-264 | fieldIdentities: line 221 is the portal guard (copy of 272); line 224 the chrome-field filter (copy of 286) | duplicated | layouts.mjs:272, 286 | 2 |
| 13 | 266-272 | buildLayouts start: line 272 is the portal guard, the copy of 221 | duplicated | layouts.mjs:221 | 1 |
| 14 | 286 | buildLayouts: the chrome-field filter, the copy of 224 | duplicated | layouts.mjs:224 | 1 |
| 15 | 275-348 | buildLayouts rest: empty-layout rule, groups, conditions, output | essential | | 0 |
| 16 | 71 | textOf(f) (a copy of learn.mjs:27) | duplicated | learn.mjs:27 | 1 |

Total removable (raw): 6 of 348 (tidy 1, textOf 1, portal guard 2, chrome-field filter 2). Pinned by tests: test/learn.test.mjs (reach 3) and the layout shape the replay reads (test/conditions.test.mjs and others, reach 21 for the file).

---

### `scripts/benchmark.mjs` — raw 208 lines, measured 365 code lines
Purpose: CLI for the replay benchmark: loads usage events and intake PDFs, runs lib/benchmark.mjs, writes reviews/benchmark-<date>.md, optionally saves a run and compares with an earlier one, and scores against the answer key.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-24 | header comments (usage) | essential | | 0 |
| 2 | 25-33 | imports | essential | | 0 |
| 3 | 34-46 | args, valued, values, inputs, fail, testsAt check | boilerplate | the same flag scanning as scripts/review.mjs:35-40 and lib/recording.mjs:114-125; a shared `parseFlags` | 4 |
| 4 | 47-59 | key file read, test list | essential | | 0 |
| 5 | 60-69 | events, test sessions, intake PDFs, run, summary | essential | | 0 |
| 6 | 70 | pct(n, d): a copy of scripts/bakeoff-score.mjs:49 | duplicated | scripts/bakeoff-score.mjs:49 | 1 |
| 7 | 71-74 | intakes count, where, label, pairs | essential | where is a copy of lib/benchmark.mjs's labels and proposals.mjs:430 (not counted) | 0 |
| 8 | 76-100 | GROUPS, header lines, unsure reasons | essential | | 0 |
| 9 | 102-116 | section() table printer and its calls | essential (this copy kept) | the twin of keySection (134-141) | 0 |
| 10 | 118-133 | answer-key table headers and summary text | essential | | 0 |
| 11 | 134-141 | keySection(): a copy of section() with another header and row mapping | boilerplate | lines 102-109 section(); one table printer with a `columns` argument | 8 |
| 12 | 142-145 | keySection calls | essential | | 0 |
| 13 | 147-148 | keyRow | essential | | 0 |
| 14 | 150-173 | --against: changed answers grouped by question (154 `count` is a copy of signals.mjs:56 tally) | boilerplate | the grouping by question repeats in 183-188; 154 duplicates the tally | 1 |
| 15 | 176-192 | --against: answer-key changes grouped by question (lines 183-187, the same grouping as 160-168) | boilerplate | 160-168 | 5 |
| 16 | 195-208 | write report, save run, console output | essential | | 0 |

Total removable (raw): 19 of 208 (args 4, pct 1, table printer 8, count 1, group 5). Pinned by tests: test/benchmark.test.mjs; the flag names (--intakes, --key, --tests, --save, --against, --out) stay.

---

## Summary of removable raw lines (14 files)

| File | Raw | Removable | Duplicated | Boilerplate | Dead | Over-engineered |
|------|-----|-----------|------------|-------------|------|-----------------|
| scripts/lib/signals.mjs | 795 | 4 | 4 | 0 | 0 | 0 |
| scripts/lib/answer-key-sheet.html | 430 | 2 | 2 | 0 | 0 | 0 |
| scripts/lib/recording.mjs | 640 | 1 | 1 | 0 | 0 | 0 |
| scripts/lib/ledger.mjs | 598 | 0 | 0 | 0 | 0 | 0 |
| scripts/lib/warehouse.mjs | 376 | 0 | 0 | 0 | 0 | 0 |
| scripts/lib/proposals.mjs | 471 | 22 | 22 | 0 | 0 | 0 |
| scripts/lib/learn.mjs | 501 | 6 | 6 | 0 | 0 | 0 |
| scripts/lib/answer-key.mjs | 492 | 1 | 1 | 0 | 0 | 0 |
| scripts/lib/ai-score.mjs | 410 | 1 | 1 | 0 | 0 | 0 |
| scripts/review.mjs | 279 | 14 | 10 | 4 | 0 | 0 |
| scripts/lib/benchmark.mjs | 397 | 11 | 11 | 0 | 0 | 0 |
| scripts/lib/daily.mjs | 324 | 5 | 3 | 2 | 0 | 0 |
| scripts/lib/layouts.mjs | 348 | 6 | 6 | 0 | 0 | 0 |
| scripts/benchmark.mjs | 208 | 19 | 1 | 18 | 0 | 0 |
| Total | 6269 | 92 | 68 | 24 | 0 | 0 |

The per-file rows above are the source of these numbers; the Total row is their sum (92 = 68 duplicated + 24 boilerplate, dead and over-engineered 0).

Cross-file duplicates not counted in any row (each is counted once, in the file whose copy it is): `median` in review.mjs:276 and signals.mjs:435, 532; `tally` in signals.mjs:56, answer-key.mjs:342, review.mjs:271, ai-score.mjs:197; `pct` in scripts/benchmark.mjs:70, scripts/bakeoff-score.mjs:49, lib/proposals.mjs:429; `squash` in lib/learn.mjs:501, lib/benchmark.mjs:38, lib/coverage.mjs:11; `tidy` in lib/layouts.mjs:36, lib/drift.mjs:57; compareVersions in lib/ledger.mjs:244, lib/signals.mjs:61, lib/daily.mjs:192; the `slice(0, 16).replace('T', ' ')` time form in about ten places (signals, ledger, daily, review, answer-key-sheet.html, benchmark.mjs).

Caveat on the estimates: all are conservative. Each removable line is a copy that a shared helper would replace; none changes an export, a CLI flag or a pinned string, provided the helper keeps the same output. Where a copy differs in behaviour (tie-break in byVersion, '—' versus null for an empty median, averaging the two middle values in recording.mjs), it is not counted.
