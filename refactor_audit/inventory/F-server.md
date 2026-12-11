# Inventory F: server and control center (read-only scan)

Scope: server/index.mjs, server/dashboard.mjs, scripts/control-center/app.js, scripts/control-center/app.css,
scripts/lib/control-center/tui-view.mjs, scripts/lib/control-center/analytics.mjs. Raw = `wc -l`; measured = the
`code` column of measure-files.csv (Prettier at 100 columns). Removable counts are raw code lines, conservative.
Cross-file duplicates are listed in their file's table as "cross" and are NOT in that file's total; they only
become removable if one shared module is served or imported by both sides (see the closing notes).

Totals: raw 3984 lines (1324 + 527 + 720 + 363 + 626 + 424); measured 7733 code lines.
In-file removable: 93 raw lines (duplicated 81, boilerplate 5, dead 7, over-engineered 0). Cross-file, conditional: 42.

---

### `server/index.mjs` — 1324 raw lines, measured 1977 code lines
Purpose: the usage server: POST /v1/events (validated, deduplicated, appended to the day file), /v1/luna and /v1/decisions
(proxies to OpenAI with a daily count and token budget), /v1/address (delegates to server/address.mjs), the admin export,
health, the two maintainer pages, and the CLI entry.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-53 | header comment: route list, env vars, contract notes | essential | comments only | 0 |
| 2 | 54-67 | imports | essential | every name is used | 0 |
| 3 | 68-92 | size limits, SERVER_HASH (hash of this file and the files the image copies) | essential | SERVER_HASH pins the deployed version (test/server.test.mjs) | 0 |
| 4 | 93-127 | logLine, framesOf, ROUTES, reasonKey, PAGE_HEADERS | essential | each used by respond()/failed() | 0 |
| 5 | 128-166 | UPLOAD_LIMITS, rateLimiter inputs, MIN_FREE_MB, minFreeBytesFrom, extensionIdsFrom | essential | env parsing with documented fallbacks | 0 |
| 6 | 167-217 | Luna constants and lunaRequestError | essential | request allow-list, pinned by the panel contract | 0 |
| 7 | 218-238 | Decisions constants and daily-limit wrappers | essential | limits and wrappers used by CLI and createServer | 0 |
| 8 | 239-245 | decisionsRequestError opening: object check, extra-key check, model check | duplicated | 242-245 repeat 204-207 (lunaRequestError) line for line. Shared form: `requestShape(b, allowedKeys, model)` helper, used by both | 3 |
| 9 | 246-261 | decisions input and questions checks | essential | Decisions-only contract | 0 |
| 10 | 262-269 | choice option check (value and description) | duplicated | 262-269 and 274-281 are the same shape (object, exactly two keys, two non-empty texts). Shared form: `pairOf(item, k1, k2)` | 2 |
| 11 | 270-281 | score level check (label and description) | duplicated | same as row 10 (274-281). Net of the shared helper (4 lines defined once, 8 lines saved) | 2 |
| 12 | 282-286 | size cap and return | essential | none | 0 |
| 13 | 288-295 | LOOPBACK, startupError | essential | pinned by test/server.test.mjs:617-618 | 0 |
| 14 | 297-330 | EVENT_FIELDS copy, AI_LEAVE_WHY, SUMMARY_SHAPE and its helpers | essential | quote_summary shape, refused whole | 0 |
| 15 | 331-352 | PROBLEM_KINDS, SETTINGS_KEYS, fillWaits, ambiguousContinue | essential | field shapes, exported | 0 |
| 16 | 353-377 | RUN_FIELDS, validTimeline | essential | run identity and timeline shapes | 0 |
| 17 | 379-404 | COMMON_SHAPES, COMMON_SAID | essential | common field shapes | 0 |
| 18 | 406-456 | FIELD_SOURCES and the PROFILE shape spec | essential | intake_profile contract | 0 |
| 19 | 458-471 | keepShape | essential | profile trimming; a per-field check would be longer | 0 |
| 20 | 473-496 | rateLimiter, freeSpaceOf | essential | token bucket and disk guard | 0 |
| 21 | 498-533 | createServer JSDoc and signature | essential | exported signature must stay | 0 |
| 22 | 534-563 | dirs, limiters, clientIp, tooFull (disk guard) | essential | upload guards | 0 |
| 23 | 564-582 | seen-id load, and the directory fsync at 579-582 | duplicated | fsync open/close/finally pattern at 572-573 and 579-582 repeats at 782-790 (store). Shared form: `syncPath(p, flags)` and `syncDir(dir)`. Net of the helper | 4 |
| 24 | 583-607 | matches, authorized, dashboardAuthorized, readRecent, dayFiles | essential | timing-safe token checks | 0 |
| 25 | 608-647 | clean(): envelope, schema, type, id, time, size checks, test-page refusal | essential | refusals must stay as written | 0 |
| 26 | 648-715 | clean(): per-type optional-field drops | boilerplate | repeated `if (out.k !== undefined && !check) drop('k')` idiom; multi-line checks at 658-659, 672-676, 712-714 could use a shared `keepIf(k, ok)` helper. Saves raw lines only, behaviour unchanged | 5 |
| 27 | 716-769 | clean(): agent defaults, agent_settings, client_error, quote_premium, intake_profile, dropped bookkeeping, layouts | essential | per-type contracts; quote_premium refusal must stay | 0 |
| 28 | 770-792 | store(): append and fsync | essential | its fsync lines 787-790 are counted in row 23 | 0 |
| 29 | 793-818 | corsHeaders, send | essential | response headers | 0 |
| 30 | 819-850 | Luna daily counter: lunaFile, LUNA_COUNTS, lunaToday, saveLuna, lunaSaid | duplicated | 819-850 and 910-936 are the same counter with names changed (lunaToday 829-838 = decisionsToday 916-925; saveLuna 839-848 = saveDecisions 926-935). Shared form: `dailyCounter({ dir, names, label })` factory, used by both | 8 |
| 31 | 851-852 | tokenCount | essential | none | 0 |
| 32 | 853-908 | askLuna: validation, daily quota, count before call, timeout fetch, upstream error mapping, usage accounting | duplicated | the request plumbing (856-876, 877-893) is the same as askDecisions at 938-976: quota, count, AbortSignal.timeout fetch, gaveUp, status mapping (401/403/404 or insufficient_quota to 424), retry-after, json read. Shared form: `askProxy({...})` core with a per-route usage hook. Keep Luna's error-code regex `/^[a-z0-9_]{1,40}$/` (line 883) and Decisions' `/i` (line 966) as parameters: they differ | 15 |
| 33 | 909-936 | Decisions daily counter (see row 30) | duplicated | see row 30 | 8 |
| 34 | 937-985 | askDecisions | duplicated | see row 32; the two routes differ only in the usage hook (input-only tokens, no output), messages and log keys | 10 |
| 35 | 986-994 | handleAddress wiring | essential | address.mjs does the work | 0 |
| 36 | 995-1054 | metrics, health, failed, arrived, guarded | essential | counters and 500 handling | 0 |
| 37 | 1055-1093 | respond preamble, OPTIONS, /privacy, /v1/health | essential | none | 0 |
| 38 | 1094-1120 | /dashboard route: 404 when off, 405, 401 with www-authenticate, cache, page | duplicated | the auth gate at 1095-1098 is repeated at 1123-1126 (sales route). Shared form: `dashboardGate(req, res, done)` returning true when refused | 3 |
| 39 | 1121-1140 | /dashboard/sales route | duplicated | auth gate (row 38) and page write at 1136-1138 repeat 1116-1118. Shared form: `sendPage(res, html)` | 2 |
| 40 | 1141-1165 | PUT /v1/sales: admin check, body read, store | duplicated | body read at 1146-1148 and 1153-1156 repeats 1233-1241 and 1247 (events route). Shared form: `readJson(req, res, maxBytes, done, then)` | 3 |
| 41 | 1166-1198 | GET /v1/days and /v1/export (streaming, gzip) | essential | streaming export: one day file at a time, so it stays as written | 0 |
| 42 | 1199-1232 | route dispatch, 501 and 204 answers, body size per route, upload guards | essential | the 1199 route list repeats ROUTES (row 4) but a set would be no shorter | 0 |
| 43 | 1233-1247 | /v1/events body read and JSON parse | duplicated | see row 40 | 3 |
| 44 | 1248-1281 | event handling: clean, dedupe, store, metrics, answer | essential | core upload path | 0 |
| 45 | 1282-1324 | CLI entry: env wiring, listen, signals, uncaught handlers | essential | every env var stays | 0 |

Total removable (raw): 68 of 1324. Pinned by tests: test/dashboard.test.mjs:189-193 reads this file's `from './...'` imports and
server/Dockerfile (keep every import line); test/server.test.mjs:617-618 pins startupError text and :1289 pins the
"(Luna on, ...)" startup banner; SERVER_HASH (86-92) lists the files the image copies, so a new helper module would also
need Dockerfile, hash and test changes: keep helpers inside this file. Error strings and response bodies are the contract.

---

### `server/dashboard.mjs` — 527 raw lines, measured 695 code lines
Purpose: the maintainer's /dashboard page: summarizes the stored events (per period, per agent, carrier, build, AI
reviews, problems, unfamiliar questions) and renders them as server HTML with inline CSS.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-13 | header comment | essential | comments only | 0 |
| 2 | 14-21 | imports, WINDOWS, MIN_DASHBOARD_TOKEN, constants | essential | exported | 0 |
| 3 | 22-24 | receivedAt, isCarrierEvent | essential | used throughout | 0 |
| 4 | 26-30 | quoteSessions | essential | imported by scripts/lib/control-center/ops.mjs:10 | 0 |
| 5 | 31-42 | testSessions | essential | exported and tested | 0 |
| 6 | 43-46 | testIntakesFrom | essential | exported and tested | 0 |
| 7 | 47-56 | prepare | essential | exported and tested | 0 |
| 8 | 57-63 | label helpers, answerKey, pageKey, agentChange | essential | none | 0 |
| 9 | 64-81 | counts() | essential | per-window totals | 0 |
| 10 | 82-103 | breakdown(); line 97 recomputes the started-quote set already built at line 67 | duplicated | 67 and 97 both build `new Set(live.filter(intake_loaded && quotes.has).map(session))`. Shared form: `startedIn(live, quotes)` | 1 |
| 11 | 104-128 | AI constants, tidyText, questionKey | essential | none | 0 |
| 12 | 129-195 | aiSummary | essential | the AI table and cross-check | 0 |
| 13 | 196-265 | summarize | essential | the page's data | 0 |
| 14 | 266-292 | eventReader (size-keyed cache, id dedupe) | essential | documented performance and dedupe | 0 |
| 15 | 293-304 | esc, exact, fmt, CARRIERS, carrierName, PERIOD_NAMES, plural | essential | CARRIERS (301) is cross-file, see notes; test/new-carrier.test.mjs:89 reads it | 0 |
| 16 | 305-317 | ago, testTag, badge, where, bar, empty | essential | HTML helpers; ago's wording differs from the control center's (cross-file) | 0 |
| 17 | 318-327 | TILES | essential | none | 0 |
| 18 | 328-341 | renderChart | essential | none | 0 |
| 19 | 342-349 | renderPeople | essential | none | 0 |
| 20 | 350-368 | renderAi | essential | none | 0 |
| 21 | 369-388 | renderShare, activityLine | essential | none | 0 |
| 22 | 389-470 | STYLE (inline CSS). Lines 393-394 and 395-396 repeat the dark values for the media query and the data-theme selector | essential | merging them changes when dark applies (the data-theme rule is not inside the media query), so not removable as is | 0 |
| 23 | 471-527 | renderDashboard | essential | the page | 0 |

Total removable (raw): 1 of 527. Pinned by tests: test/new-carrier.test.mjs:89-111 regex-reads the one-line CARRIERS object (301);
test/dashboard.test.mjs imports summarize, renderDashboard, aiSummary, quoteSessions, testSessions, testIntakesFrom,
prepare, eventReader and asserts markup at lines 113-119, 179-180, 321-322. The file is already lean.

---

### `scripts/control-center/app.js` — 720 raw lines, measured 1729 code lines
Purpose: the web control center: draws the snapshot (views Overview, Sales, Lookup, Analytics, Usage, Server, Actions),
runs actions over SSE, and does the quote lookup in the browser (PDF hashed locally).

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-8 | header comment, import of charts.js | essential | none | 0 |
| 2 | 9-13 | MIN_N, token, $, CARRIERS, carrier | duplicated (cross) | 9 repeats analytics.mjs MIN_N (cross, 1 line). CARRIERS (12) has labels that differ from findings.mjs:12 ("GEICO personal auto") and dashboard.mjs:301 ("GEICO Personal Auto"): one list needs a maintainer decision, not a dedupe | 0 (cross: 1) |
| 3 | 14-20 | snap, view, shownRun, n0, state | essential | none | 0 |
| 4 | 21-23 | n0, money, pct. money (22) and pct (23) are identical to tui-view.mjs:50-51 | duplicated (cross) | shared formatter module needed in the browser | 0 (cross: 2) |
| 5 | 24-32 | ago | essential | wording differs from tui-view.mjs:52-60 ("min ago" vs "m ago") and dashboard.mjs:306-311: not identical | 0 |
| 6 | 33-41 | when, dur. dur (40) is identical to tui-view.mjs:61 | duplicated (cross) | as row 4 | 0 (cross: 1) |
| 7 | 42-47 | api | essential | none | 0 |
| 8 | 49-56 | card | essential | none | 0 |
| 9 | 57-75 | table | essential | none | 0 |
| 10 | 76-85 | barTd, legend, A, rowsOf, analyticCard | essential | none | 0 |
| 11 | 86-121 | overview(); lines 109-118 are the weekly stacked-column block | duplicated | the same stackedColumns + scale + axis + legend block is written in 109-118, 162-166, 216-226, 228-234. Shared form: `weeklyStack(rows, parts, legend)`. Saves 8 here (helper cost counted in row 15/17) | 8 |
| 12 | 122-128 | kpiCard, AREA_VIEW | essential | none | 0 |
| 13 | 129-143 | findingsBody, scaleNote | essential | none | 0 |
| 14 | 144-151 | funnelBody (done, declined, stopped per carrier) | essential | web rendering; the same shares are drawn in tui-view.mjs:256-268 (concept duplicate, not counted) | 0 |
| 15 | 152-166 | analytics(): its opener at 154 is the same "no warehouse" card as 198; weekly block 162-166 | duplicated | 154 = 198; 162-166 = the shared weekly block (row 11). Saves 4 here | 4 |
| 16 | 167-196 | analytics(): headToHead, autofill, ruleSources, topCorrected, premiums, quoteTime, states, classes, fleet, authority, versions, agents | essential | per-analytic tables | 0 |
| 17 | 197-247 | sales(): 198 "no warehouse" card (row 15), 216-226 and 228-234 weekly blocks (row 11) | duplicated | saves 9 (216-226) + 5 (228-234) = 14 here | 14 |
| 18 | 249-300 | quote lookup state, sha256, runLookup, openQuote, drawLookup, cells | essential | none | 0 |
| 19 | 301-351 | lookupView, lookupOut | essential | none | 0 |
| 20 | 352-409 | FILTERS, recordView | essential | none | 0 |
| 21 | 410-435 | usage() | essential | tables and heat map | 0 |
| 22 | 436-473 | server(); line 454 is the disk-guard ratio `lf.guardMB / lf.freeMB` | duplicated (cross) | same formula at tui-view.mjs:453 | 0 (cross: 1) |
| 23 | 474-487 | actions(): reach group labels at 478 | essential | wording differs from tui-view.mjs:509 | 0 |
| 24 | 488-495 | clock (489-494) identical to tui-view.mjs:127-131; elapsed (495) | duplicated (cross) | shared pure module needed | 0 (cross: 5) |
| 25 | 496-512 | runProgress (502-512) is tui-view.mjs:137-146 plus a `done` field | duplicated (cross) | shared pure module needed | 0 (cross: 11) |
| 26 | 513-524 | progressHtml, consoleHtml | essential | none | 0 |
| 27 | 525-559 | head(), actionsNote | essential | sidebar notes | 0 |
| 28 | 560-563 | VIEWS, LABELS (562), KEYS. LABELS repeats tui-view.mjs:25 TITLES | duplicated (cross) | shared module needed | 0 (cross: 1) |
| 29 | 564-582 | render() | essential | none | 0 |
| 30 | 583-594 | load, soon | essential | none | 0 |
| 31 | 595-620 | click handler | essential | none | 0 |
| 32 | 621-637 | ask (typed confirmation) | essential | none | 0 |
| 33 | 638-654 | key and submit handlers | essential | none | 0 |
| 34 | 655-671 | showLookup, lookFile, change handler | essential | none | 0 |
| 35 | 672-684 | drag and drop handlers | essential | none | 0 |
| 36 | 685-720 | EventSource, timers, load() | essential | none | 0 |

Total removable (raw): 14 of 720 (in-file: the weekly-block helper, 26 lines saved minus a 12-line helper). Cross-file, conditional on a
shared browser module: 22 more (rows 2, 4, 6, 22, 24, 25, 28). Pinned by tests: none of these lines are read by a test (no test
references app.js; scripts/control-center.mjs:30 serves it). The control center's SQL-free helpers are not pinned.

---

### `scripts/control-center/app.css` — 363 raw lines, measured 1479 code lines
Purpose: the web control center's stylesheet (tokens, shell, cards, tables, charts, lookup, actions).

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-6 | header comment | essential | comments only | 0 |
| 2 | 7-45 | :root tokens. `--s-blue` (37) has the same value as `--accent` (20); used at .c-brand, .legend .brand, .legend .standard | duplicated | replace `var(--s-blue)` with `var(--accent)` and drop line 37 | 1 |
| 3 | 46-63 | reset, base type, helpers | essential | none | 0 |
| 4 | 64-79 | buttons (.primary, .danger-solid used by index.html) | essential | none | 0 |
| 5 | 80-110 | shell, sidebar, steps | essential | used by index.html | 0 |
| 6 | 111-123 | header, quote finder, rule bar, slide keyframes | essential | app.js:681 toggles .over | 0 |
| 7 | 124-128 | @media (max-width: 760px) block A | duplicated | a second 760px block at 357-363 has the same breakpoint. Merge into one: drop the @media line and closing brace here | 2 |
| 8 | 129-137 | grid, span classes, 1280px and 720px breakpoints | essential | none | 0 |
| 9 | 138-158 | card, card head, details.how | essential | none | 0 |
| 10 | 159-171 | kpi | essential | none | 0 |
| 11 | 172-173 | .delta, .delta.up/.down/.flat | dead | grep of scripts/control-center (index.html, app.js, charts.js, control-center.mjs): no `delta` class | 2 |
| 12 | 174-185 | findings | essential | app.js:131-139 | 0 |
| 13 | 186 | .counts | dead | no `class="counts"` in scripts/control-center (matches are prose or variables) | 1 |
| 14 | 187-189 | .pill (+ .bad, .warn) | dead | no `pill` in scripts/control-center | 3 |
| 15 | 190-212 | tables, tags | essential | app.js tag classes | 0 |
| 16 | 213-232 | chart classes (.c-*, .h*) | essential | charts.js builds c-${tone} dynamically | 0 |
| 17 | 233 | .c-ai | dead | the only tone that would build it is 'ai', and no caller passes it (app.js, charts.js) | 1 |
| 18 | 234-255 | chart axes, heat, legend, vs | essential | none | 0 |
| 19 | 256-269 | actions, console | essential | none | 0 |
| 20 | 270-285 | progress bar, reduced-motion block | essential | none. Note the class `.seg` here collides with the filter `.seg` at 335-339 (see notes) | 0 |
| 21 | 286-298 | runs, confirm popover | essential | index.html | 0 |
| 22 | 299-306 | empty, lists | essential | none | 0 |
| 23 | 307-313 | small buttons, chip, kpi-value.small | essential | none | 0 |
| 24 | 314-329 | lookup, drop zone, 900px breakpoint | essential | none | 0 |
| 25 | 330-333 | facts | essential | none | 0 |
| 26 | 334-339 | .seg (segmented filter) | essential | see note: same class as the progress segment at 274 | 0 |
| 27 | 340-355 | answers table, timeline | essential | none | 0 |
| 28 | 356-363 | @media (max-width: 760px) block B | essential | merged with block A (row 7) | 0 |

Total removable (raw): 10 of 363 (duplicated 3, dead 7). Pinned by tests: none (no test reads app.css; served at
scripts/control-center.mjs:32). Notes: the `.seg` collision (rows 20 and 26): the filter rule at 336 sets background and
border-radius on every `.seg`, so the progress bar's idle segments (`.seg` with no state) pick up its surface colour and
radius. A visual bug, not a removal: fixing it means renaming one class in app.js:519 and in this file.

---

### `scripts/lib/control-center/tui-view.mjs` — 626 raw lines, measured 1434 code lines
Purpose: the terminal control center screen (npm run cc:tui), drawn with the tui package from the same snapshot as the web page.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-6 | header comment | essential | comments only | 0 |
| 2 | 7-9 | imports (tui, findings.mjs carrierName, MIN_N) | essential | none | 0 |
| 3 | 10-12 | typedefs | essential | comments only | 0 |
| 4 | 13-21 | palette C | essential | none | 0 |
| 5 | 22-25 | HEAT, VIEWS (exported, used by the entry point), TITLES | essential | TITLES (25) repeats app.js:562 LABELS (counted there as cross) | 0 |
| 6 | 26-47 | inks(). Two items are never read: `badBg` (43) and `selMuted` (42), grep finds no `k.badBg` or `k.selMuted` | dead | items sit on lines that keep other items, so no whole line goes | 0 (2 items) |
| 7 | 48-51 | n0, pct, money. pct (50) and money (51) are identical to app.js:22-23 | duplicated (cross) | shared pure module needed | 0 (cross: 2) |
| 8 | 52-60 | ago | essential | wording differs from app.js:24-32 | 0 |
| 9 | 61-62 | dur (61, identical to app.js:40, cross: 1), pad | essential otherwise | none | 0 |
| 10 | 63-70 | card | essential | none | 0 |
| 11 | 71-99 | GLYPHS, bigNumber | essential | exported | 0 |
| 12 | 100-124 | hbar, splitBar | essential | none | 0 |
| 13 | 125-131 | clock (identical to app.js:489-494) | duplicated (cross) | shared pure module needed | 0 (cross: 5) |
| 14 | 132-146 | runProgress (137-146) and the same logic in app.js:502-512 | duplicated (cross) | shared pure module needed | 0 (cross: 10) |
| 15 | 147-169 | createScreen: state, spring, charts, analyticNames | essential | none | 0 |
| 16 | 170-209 | header, footer | essential | the status line repeats app.js head() logic (concept only) | 0 |
| 17 | 210-276 | overview() | essential | none | 0 |
| 18 | 277-304 | SPECS: column lists for each analytic. Same analytics and fields as app.js analytics()/sales() column lists (cross, concept) | duplicated (cross) | one shared column spec could drive both renderers, but kinds differ (web draws bars inside 'n' columns), so this needs a maintainer decision | 0 |
| 19 | 305-332 | fmtCell, table | essential | none | 0 |
| 20 | 333-382 | analytics() with its chart and headToHead special cases | essential | none | 0 |
| 21 | 383-432 | usage() | essential | none | 0 |
| 22 | 433-494 | server(); line 453 is the disk-guard ratio, same formula as app.js:454 | duplicated (cross) | 1 line, see app.js row 22 | 0 (cross: 1) |
| 23 | 495-530 | actions(): reach labels at 509 (wording differs from app.js:478) | essential | none | 0 |
| 24 | 531-570 | progressBar, DRAW, ordered | essential | none | 0 |
| 25 | 571-626 | return object: view, keys | essential | none | 0 |

Total removable (raw): 0 of 626 in-file. Cross-file, conditional on a shared pure module: 20 (rows 7, 9, 13, 14, 5, 22).
Pinned by tests: test/control-center.test.mjs:422 imports createScreen (the screen's behaviour, not its text, is tested).

---

### `scripts/lib/control-center/analytics.mjs` — 424 raw lines, measured 419 code lines
Purpose: the named SQL queries (ANALYTICS) over the warehouse and runAnalytics(), which opens it read-only and runs them.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-10 | header comment | essential | comments only; line 8-9 states each query must run as written in the DuckDB CLI | 0 |
| 2 | 11-14 | import fs, MIN_N | essential | MIN_N is imported by tui-view.mjs and tests | 0 |
| 3 | 15-25 | typedef, ANALYTICS opener | essential | none | 0 |
| 4 | 26-369 | the 24 queries | essential | each query is self-contained (contract at lines 8-9). Duplicated fragments, kept on purpose: the `low` CTE (177, 193); the per-quote done/declined CTE (165-168, 178-181, 195-199, 212-218); `WITH b AS (SELECT max(bitrix_pulled_at) ...)` (260, 327, 357); the done_pct/declined_pct round(100.0 * ...) expression in about eight queries. A shared form would be a DuckDB macro built in the warehouse, which changes the warehouse rather than this file | 0 |
| 5 | 370 | closing brace | essential | none | 0 |
| 6 | 372-384 | plain() | essential | DuckDB value conversion | 0 |
| 7 | 386-424 | runAnalytics | essential | time zone check, read-only open, per-query error capture | 0 |

Total removable (raw): 0 of 424. Pinned by tests: test/control-center.test.mjs:13 imports ANALYTICS, MIN_N, runAnalytics; the
tests run every query, so the SQL text is the contract.

---

## Notes for the caller

1. Server proxy plumbing (question 1): /v1/luna (askLuna, 853-908), /v1/decisions (askDecisions, 937-985) and /v1/address repeat
   the same plumbing: a daily count written before the call, a timeout fetch, a 3600 s retry-after, and a 424 for upstream
   auth, quota or 403 answers. The address version is server/address.mjs:166-218 (not in this scope): it has the same daily
   count, AbortSignal timeout (504), and upstream mapping, but a different status map (400/401/403/404/429 to 424, other to 502).
   A single core with a per-route status map would cover all three. Two things must stay per route: the error-code regex
   (line 883 is lowercase only, line 966 is case-insensitive) and the usage accounting (Luna counts output tokens, Decisions does not).
2. Web and terminal control center (question 2): both read one snapshot (computed elsewhere, scripts/lib/control-center/center.mjs,
   not in this scope), so the data is not computed twice. What is written twice is presentation: formatters (money, pct, dur,
   clock), runProgress, the disk-guard ratio, the view and reach labels, and the analytic column lists. The one computed-twice
   figure is "answers changed %" (app.js:105, tui-view.mjs:219). The carrier label lists differ in spelling across three files
   (app.js:12, findings.mjs:12, dashboard.mjs:301). Those differences need the maintainer's decision before any dedupe.
3. Cross-file totals (not counted above): 42 raw lines if one browser-and-node shared module (formatters, clock, runProgress,
   MIN_N, view labels) is served to app.js and imported by tui-view.mjs.
4. Constraints checked: every route, env var and response string is left as is in all the rows; no row removes an export;
   no row changes a pinned test line.
