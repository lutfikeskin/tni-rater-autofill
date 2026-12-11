# Family study: server proxy plumbing and AI request plumbing

Baseline (measured, Prettier 100 col): server/index.mjs 1,977 lines / 15,111 tokens; src/ai/luna.js 1,186 / 8,554;
decisions.js 1,415 / 9,749; guardian.js 533 / 2,969; common.js 423 / 3,643.
Prototypes: /private/tmp/claude-501/s/634761222982/scratchpad/arch/proto-server-ai/ (server/index.mjs, src/ai/{luna,decisions,guardian}.js).
Test tree used: /private/tmp/claude-501/s/634761222982/scratchpad/arch/tree-sa (rsync copy, node_modules symlinked; the repo was not touched).

## Family 1: server

### What is duplicated
- Luna vs Decisions proxy in server/index.mjs is written twice, almost line for line:
  - day counter: lunaFile/LUNA_COUNTS/lunaDay/lunaToday/saveLuna/lunaSaid (raw 825-850) = decisionsFile/.../decisionsSaid (912-936).
    This is the "86/87, 611 windows" self-clone.
  - request: askLuna (853-909) = askDecisions (937-985): quota and budget 429s, count-before-call, AbortSignal.timeout,
    fetch, gaveUp 504, error-code read, 401/403/404/insufficient_quota -> 424, retry-after pass-through, unreadable 502, usage add, save.
  - Real differences (kept as parameters in the prototype): log key (`luna`/`decisions`), limit name, error subject
    ("OpenAI" vs "OpenAI Decisions"), URL/timeout/limit/budget, token accounting (in+out vs input only with total_tokens fallback),
    and the error-code regex (Decisions has the `i` flag, Luna does not).
- Address (server/address.mjs createAddressHandler, 166-221) is NOT a third copy: in-memory cache, in-memory day count (not
  persisted), different mapping (network failure 502 vs timeout 504; 400/401/403/404/429 -> 424, the rest 502; Google `error.status`
  uppercase code), response parsed and reshaped. Only the 6-line "read upstream error code" idiom is shared; a helper would be net ~0.
- Auth, rate limit, body read and size cap are already written once for the three proxies and events (respond(), raw 1199-1250).
  The only second copy is PUT /v1/sales (1146-1156 body read) and the dashboard gate (1095-1100 = 1123-1128).

### Candidates
| Candidate | Shared code holds | Files | Gross removed | New code | NET lines | NET tokens | Blocker / condition | Basis |
|---|---|---|---|---|---|---|---|---|
| S1 one OpenAI proxy | `usageDay(key,label,counts)` -> {today, save}; `askOpenAI(spec, body, done, res)`; askLuna/askDecisions keep validation + a `spend(json)` hook each | server/index.mjs (same file) | ~165 | ~89 | **-76** (1,977 -> 1,901) | **-528** (15,111 -> 14,583) | none found; 151/151 tests pass (server, luna-budget, server-address, dashboard, sales, usage-log, logs-pull, schema-gate) and test/luna.test.mjs | PROTOTYPE, measured |
| S2 dashboard gate + readJson | `dashboardGate(req,res,done)`; `readJsonBody(req,res,max,done,then)` for /v1/sales and the POST routes | server/index.mjs | ~22 | ~12 | about -10 | about -80 | byteLimit check sits between end-of-body and parse on the events route only: the helper needs a hook, which eats most of the gain | estimate |
| S3 request-shape helpers (lunaRequestError / decisionsRequestError openings, option/level pair check) | `pairOf`, shape opening | server/index.mjs | ~14 | ~7 | about -7 | about -60 | error strings are asserted by test/server.test.mjs and test/luna.test.mjs; must stay byte-equal | estimate (inventory rows 8, 10, 11) |

S1 overlaps inventory rows 30-34 of inv-F-server.md (which estimated ~36 raw lines); the prototype shows more because Prettier
explodes the long fetch/done lines. Do not add S1 on top of the inventory's 101 for this file: count S1 (76) + the unrelated
inventory rows (about 25-30) => about 105-115 measured lines for server/index.mjs in total (5-6% of the file).

### Splitting server/index.mjs into modules
- Possible, but it ADDS measured lines. Every test imports from `../server/index.mjs` (11 direct importers; 40+ export names),
  so each moved export needs a re-export line there (`export { ... } from './x.mjs'`), plus imports, plus closures turned into
  parameters (clean/store/askLuna use dataDir, eventsDir, logLine, fetchImpl, clock, openaiKey from createServer's scope).
- Each new server file also needs: a `COPY` in server/Dockerfile (test/dashboard.test.mjs:188 "the deployed image has every file
  the server imports"), one more `.update(readFileSync(...))` in SERVER_HASH in the Dockerfile's order (test/server.test.mjs:456-470),
  and it is covered by the frozen workflow's `server/**` path (test/deploy.test.mjs:26). All satisfiable without touching tests.
- Estimated cost: event contract + validators to server/event-shapes.mjs (+12 to +18 lines), OpenAI proxy to server/openai-proxy.mjs
  (+10 to +15: factory signature, deps object, import, hash line), routes to server/routes/*.mjs (+25 to +40). Total +45 to +75
  measured lines, ~+500 tokens. Tokens never go down from a split.
- Surface snapshot (refactor_audit/surface.mjs): exports, env vars and routes are recorded PER FILE (`exportsByFile[file]`,
  `envVars[file]` by `process.env.X` regex, `routes[file]` from string literals matching /^\/[a-z0-9]…/ in server/ files).
  Moving a route string or a `process.env` read into another file changes the snapshot's keys even though the server behaves the
  same; a new shared module with exports adds an `exportsByFile` entry. Keeping ROUTES and the env reads in index.mjs avoids it.
  S1 as prototyped (same file, no new export) leaves the snapshot byte-identical.
- Text pins on server/index.mjs: test/dashboard.test.mjs:189 (reads its `from './…'` imports), test/server.test.mjs:624 (spawns it),
  test/deploy.test.mjs. Not in text-pinned-tests.tsv: reformatting does not break them.

### Rejected
- Folding address into askOpenAI: different failure mapping and cache; would need 5+ flags (metaprogramming by parameters) and
  risks changing 502/504 behaviour.
- Moving the event field tables into JSON: forbidden (logic in data), and src/usage-schema.js is already the shared contract.
- A generic route table for respond(): the routes differ in method, auth kind and streaming; a table would hide control flow and
  saves under 15 lines.

Family 1 realistic net: **-76 measured (prototype) and about -17 more estimated => about -90 lines / -650 tokens (4.6% of index.mjs,
2.7% of server/)**. A module split on top gives back +45 to +75 lines.

## Family 2: AI request plumbing

### What already lives in common.js
LEAVE, stableJson, assistContextKey, neverReason/manualOnlyReason, collectItems, intakePathOf/intakeValue, entityOf, rowsFor,
pseudonymizeChoices, pageAnswers, scopedIntake, rulesSent, evidenceFor, AssistError, RequestTooLarge. So redaction, scoping,
never-lists and the evidence index are already shared. What is NOT shared is the transport and small helpers.

### Duplicates found (raw line ranges)
| luna.js | decisions.js / guardian.js | Same? |
|---|---|---|
| KINDS 19, BATCH_SIZE 20, UNIT_ROW 104, UNIT_SAID 114 | decisions 24, 26, 27, 28 (also common.js 11, 111 private) | identical |
| fieldContext 90-93 (+entityField 95-98) | decisions 167-174 | same result |
| otherRow 105-110, blankFieldStep 115-119 | decisions 177-182, 185-189 | identical |
| noteFragments 582-586 | decisions 856-860 | identical |
| mayHoldSurname 738-743 | decisions 1138-1143 | identical (`!!` vs `Boolean`) |
| — | decisions isObject 131, prob 134, isPersonalAuto 137 = guardian 155, 158, 161 | identical |
| callModel 363-406 | callDecisions 620-708 | same skeleton (abort timer, 3 attempts, 429/5xx backoff, catch/finally); different: error wording ("own OpenAI key" vs "own API key", "This OpenAI key" vs "This OpenAI API key", "OpenAI project" vs "API project"), `err.status`, old-server 413/400 path (OldServerLimit), unavailableProxies, model check, post-loop throw |
| addUsage 465-473 | decisions 305-313 via extractDecisionsUsage | not identical: Decisions falls back to total_tokens |
| buildRequest validation 57-65 | decisions 336-346 | same rules; different statement shapes |
| reviewNotes 703-717, names loop 746-753, reviewDriverNames 783-792 | decisions 1103-1131, 1153-1160, 1214-1236 | parallel, different parse/threshold/trace options |
| notes warnings 674-687 | decisions 1050-1071 | same intent, DIFFERENT wording to the agent: merging changes text (needs the maintainer) |

### Candidates
| Candidate | Shared code holds | Files | Gross removed | New code | NET lines | NET tokens | Blocker / condition | Basis |
|---|---|---|---|---|---|---|---|---|
| A1 helper dedupe | luna.js exports KINDS, BATCH_SIZE, UNIT_ROW, fieldContext, otherRow, blankFieldStep, noteFragments, mayHoldSurname; decisions.js exports isObject, prob, isPersonalAuto; decisions/guardian import them | luna, decisions, guardian | 47 | 6 | **-41** (3,134 -> 3,093) | **-524** (21,272 -> 20,748) | none: decisions/guardian/luna/ai-common/unused-exports/import-cycles/boundaries/assistant-name tests and both panel characterization tests pass (96/96 in the last run); oxlint clean; `tsc -p .` clean. 11 new export names appear in surface.json (additions only). Decisions' `@param {any}` JSDoc on the three deleted copies goes with them (luna's copies are untyped): no checked type is lost, tsc still passes | PROTOTYPE, measured |
| A2 one transport | `postWithRetry({ via, wire, timeoutMs, sleep, fetchImpl }, onResponse, onFailure)` in common.js: abort timer, attempt loop, 429/500/502/503 backoff, catch/finally; callModel and callDecisions keep their own error maps and checks | luna, decisions, common | ~34 | ~22 | about -12 | about -120 | the two catch blocks differ (OldServerLimit when over the old server's body size); Decisions throws after the loop, Luna returns undefined: needs two callbacks. Low value, more indirection | estimate |
| A3 notes/names shared pieces | `notesFacts(record, redact)` (luna 619-628 = decisions 922-931), `namesToAsk(record)` (746-753 = 1153-1160), `zeroUsage()` (luna 451, decisions 776, guardian 515-520) | luna, decisions, guardian | ~38 | ~16 | about -22 | about -200 | tests assert request bodies and returned shapes exactly (test/luna.test.mjs, test/decisions.test.mjs): must stay equal | estimate |
| A4 shared item validation + state | `checkItems(items)` for luna 57-65 / decisions 336-346; `stateFor(context, facts)` for decisions 376-386, 1261-1270, guardian 312-318 | luna, decisions, guardian | ~26 | ~12 | about -14 | about -130 | AssistError messages are asserted by tests; must match | estimate |
| A5 predicate-push helper | `predicate(name, instructions)` for decisions 416-425, 879-905, guardian 333-357 | decisions, guardian | ~24 | ~4 | about -20 | about -60 | none; note tokens barely move (line effect of Prettier unwrapping one-property-per-line objects) | estimate |

Constraints checked:
- test/import-cycles.test.mjs: luna -> common, decisions -> luna + common, guardian -> decisions + common is already the direction;
  A1 adds no edge. Helpers must NOT go from luna into a module that imports luna.
- test/boundaries.test.mjs line 18: src/ai/ is left out of the product boundary rule; nothing new is restricted.
- test/unused-exports.test.mjs: counts a name as used if it appears in any other file; every A1 export is imported by decisions or
  guardian, so it passes (run).
- refactor_audit/surface.mjs: exports are recorded per file. A1 keeps every existing export where it is (nothing moved, so no
  re-export cost) and ADDS 11 names; if the maintainer reads "public surface unchanged" as "no additions either", A1 would instead
  need a private shared module… which also adds an `exportsByFile` entry. Either way an addition; no existing name or parameter list changes.
- No test reads these four files as text (test-reach.tsv: 0 text readers); test/assistant-name.test.mjs:13 only lists luna.js and
  common.js for a wording scan (passes).
- Moving the helpers into common.js instead of exporting from luna.js costs ~+4 lines (extra import of fieldInfo in common, import
  line in luna) for the same result; mayHoldSurname needs firstNameOf from luna, so it must stay in luna.js.

### Rejected
- One `review()` for Luna and Decisions page reviews (suggest/reviewGroups vs suggestWithDecisions): different protocols (JSON-schema
  text answer + a second verification call vs bounded predicate/choice questions with probability thresholds), different batching
  (requestGroups by size vs fixed 12 with queue split) and capture shapes. Shared skeleton would be parameters all the way down.
- Merging the two notes-warning builders: the agent-facing sentences differ; a wording change is a product decision.
- Merging addUsage: Decisions' total_tokens fallback is behaviour.
- Panel callers (sidepanel/panel/assistant.js, decisions-assist.js, guardian.js): assistant.js is vm-extracted by name
  (panel-vm-extracted.tsv) and its self-clone (raw 88-111) is two provider branches inside pinned functions; not examined further here.

Family 2 realistic net: **-41 measured (prototype) + about -68 estimated (A2-A5) => about -110 lines / -1,030 tokens of 3,557 lines
(3.1%)**. This is LESS than the line inventory's roll-up for the same files (174 + 147 + 34 = 355 measured): the inventory counts
both sides of each duplicate pair as removable (e.g. luna's otherRow AND decisions' otherRow), but one copy must stay, and it counts
parallel-but-different code (callModel/callDecisions, reviewNotes pairs, warnings wording) at full length. Use ~110, not 355.

## Totals
| Family | Baseline lines | Realistic net lines | % | Net tokens | Of which prototype-measured |
|---|---|---|---|---|---|
| Server (index.mjs; address/sales/dashboard unchanged) | 3,334 | about -90 | 2.7% | about -650 | -76 / -528 |
| AI (luna, decisions, guardian, common) | 3,557 | about -110 | 3.1% | about -1,030 | -41 / -524 |
| Both | 6,891 | about -200 | 2.9% | about -1,700 | -117 / -1,052 |

Splitting server/index.mjs into focused modules is allowed by the tests but costs +45 to +75 lines back.
