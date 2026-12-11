# Inventory C: core AI, usage, plan, normalize, address, personal-auto reader, carrier adapters

Read-only scan of /Users/lutfikeskin/Documents/GitHub/tni-rater-autofill. Nothing in the repository was edited.

Method: each file was read in full. Removable counts are raw code lines (comments and blanks excluded), gross, meaning the copies a shared helper would replace. A shared helper's own lines are not netted here (see the totals). Dead-code check: for every top-level name in the 12 files, a regex count of non-declaration references within its own file (`(?<![\w$])name(?![\w$])`). Result: no internal name is unreferenced. Exports were checked only in-file, so "exported" is not a claim about repo-wide use.

Categories: essential, duplicated, boilerplate, over-engineered, dead.

Sum over the 12 files: raw lines R = 8058, measured code lines M = 9,230. Removable (gross) = 438 (5.4% of R). Breakdown: duplicated 362, boilerplate 73, over-engineered 3, dead 0. About 90 to 110 of the duplicated lines would be re-added as shared helpers, so the net is roughly 330 to 350. Where a row depends on a decision or a test, it is marked.

---

### `src/normalize.js` — 1676 raw lines, measured 2157 code lines
Purpose: turns the TNI commercial intake's raw PDF field map into the client record, with the check items the agent must confirm; also the edit-time re-checks (`rederive`, `checkHolds`, `parseEdit`).

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-38 | imports, row constants, radius constants | essential | | 0 |
| 2 | 39-75 | `parseRadius`, `readMiles` | essential | | 0 |
| 3 | 76-98 | `parseLimitDeductible` | essential | | 0 |
| 4 | 99-116 | `cargoChecks` | essential | | 0 |
| 5 | 117-123 | `NTL_WORDS`, `intakeNotes` | essential | | 0 |
| 6 | 124-161 | tenure number-word table `TENURE_NUMBER_WORDS` (150) and `yearsNumber` (161) | over-engineered | A second number-word reader beside `numberValue` (375-382), which `yearsInBusinessFromNotes` uses. `yearsNumber` only sees NUMBER_SAID words (`\d`, one..twenty), which `numberValue` already maps the same way. Replace `yearsNumber(x)` with `numberValue(x)` and delete the table. | 2 |
| 7 | 162-238 | start/years regexes, `saidSpan`, `yearsSpan`, `insurerTenure` | essential | | 0 |
| 8 | 239-302 | `tenureBand`, NTL and ntl-message constants, ownership words | essential | | 0 |
| 9 | 303-318 | `CLAIMS_CLEAN`, `NEW_AUTHORITY`, `withDigit` | essential | | 0 |
| 10 | 319-476 | years-in-business regex family and constants | essential | Decision-bearing (TNI 2026-10-26/27 comments). Leave. | 0 |
| 11 | 477-575 | `yearsInBusinessFromNotes` | essential | | 0 |
| 12 | 576-603 | `ownershipFromNotes` | essential | | 0 |
| 13 | 604-623 | `licenseBox` ("Excluded" in the license box) | essential | | 0 |
| 14 | 624-645 | `KNOWN_FIELDS` | essential | data table | 0 |
| 15 | 646-661 | `NO_NUMBER`, `numberBoxAsWritten`, `noNumberNotes` | essential | | 0 |
| 16 | 662-672 | `claimsAnswer` | essential | | 0 |
| 17 | 673-688 | `ownershipReading`, `ownershipMissing` | essential | | 0 |
| 18 | 689-700 | `radiusReading` | essential | | 0 |
| 19 | 701-758 | `yearsInBusinessReading` | essential | | 0 |
| 20 | 759-778 | `tenureChecks` | essential | | 0 |
| 21 | 779-791 | `UNKNOWN_INTAKE_ERROR`, `isCommercialAutoIntake` | essential | | 0 |
| 22 | 792-812 | `normalizeIntake` head, `check`/`info`, `saysNo`, `idNumber` | essential | | 0 |
| 23 | 813-928 | record construction (applicant, operations, coverage, claims, notes) | essential | | 0 |
| 24 | 929-940 | applicant: FEIN, year-established head | duplicated | FEIN checks 934 (`fein.none`) and 938 (`fein.invalid`) restate `BOX_CHECKS` 1423-1428 | 2 |
| 25 | 941-950 | `yearEstablished`, `phone`, `email` checks | duplicated | restated by `BOX_CHECKS` 1429-1440 (same codes and messages) | 10 |
| 26 | 951-967 | `dot.pending`, `noNumberNotes`, years-experience, years reading | essential | | 0 |
| 27 | 968-991 | driver loop head: name split, row object, license reading | essential | | 0 |
| 28 | 992-999 | driver DOB checks (`dob.invalid`, `dob.missing`, `dob.unusual-age`) | duplicated | restated by `BOX_CHECKS` 1453-1463; also `read.js` 168-175 | 8 |
| 29 | 1000-1007 | license parse and state-mismatch check | essential | state mismatch is not in `BOX_CHECKS` | 0 |
| 30 | 1008-1009 | `license.missing`, `license-state.missing` | duplicated | `BOX_CHECKS` 1464-1473 | 2 |
| 31 | 1010-1024 | `license.cleaned` info, excluded warning | essential | `read.js` 177-179 holds a copy, counted there | 0 |
| 32 | 1025-1029 | suffix and middle-initial info | essential | | 0 |
| 33 | 1030-1036 | multi-word first, `name.missing-part`, CDL-year checks | duplicated | `BOX_CHECKS` 1475-1495 | 7 |
| 34 | 1037-1041 | push driver, `drivers.none`, company info | essential | | 0 |
| 35 | 1042-1080 | owner-drives and owner-excluded checks | essential | Decision-bearing (TNI 2026-10-28, 2026-11-05). Leave. | 0 |
| 36 | 1081-1093 | `units()` head | essential | | 0 |
| 37 | 1094-1106 | vehicle/trailer year, value, VIN, type checks | duplicated | `BOX_CHECKS` 1496-1523 (identical messages) | 13 |
| 38 | 1107-1121 | unit push, `vehicles.none`, tractor-vs-trailer check | essential | | 0 |
| 39 | 1122-1126 | radius miles and warnings | essential | | 0 |
| 40 | 1127 | `eld-brand.missing` | duplicated | `BOX_CHECKS` 1524-1525 | 1 |
| 41 | 1128-1130 | NTL-quote filings note | essential | | 0 |
| 42 | 1131 | `filings-which.missing` | duplicated | `BOX_CHECKS` 1526-1527 | 1 |
| 43 | 1132-1137 | filings-no-number, hazmat | essential | | 0 |
| 44 | 1138-1141 | prior-insurance object | essential | | 0 |
| 45 | 1142 | `prior-expiration.invalid` | duplicated | `BOX_CHECKS` 1540-1543 | 1 |
| 46 | 1143-1171 | no-prior / no-POP / prior-record branches | essential | | 0 |
| 47 | 1172-1180 | cargo read, coverage fields, `auto-limit`/GL preamble | essential | | 0 |
| 48 | 1181-1183 | `auto-limit.other`, `auto-limit.missing`, `gl-limit.missing` | duplicated | `BOX_CHECKS` 1531-1538 | 3 |
| 49 | 1184-1227 | claims box, ownership, tenure, NTL checks, unknown fields, return | essential | | 0 |
| 50 | 1228-1249 | `noNumberEdit` | essential | | 0 |
| 51 | 1250-1270 | `parseEdit` | essential | | 0 |
| 52 | 1271-1280 | `checkHolds` head, `MISSING_CHECKS` | essential | | 0 |
| 53 | 1281-1300 | `checkHolds` switch: predicates for 10 codes | duplicated | Same predicates as `BOX_CHECKS` (1437-1508). A shared per-code predicate would serve both. `normalize.test.mjs` ~2597 ties the two together, so the test still has to pass. | 10 |
| 54 | 1301-1310 | `DERIVATIONS` comments | essential | | 0 |
| 55 | 1311-1387 | `DERIVATIONS` table (radius, ownership, years, cargo, NTL, USDOT) | essential | The table itself is essential. Its values are also computed inline by `normalizeIntake` (1124-1126, 1193-1195, 958-961, 1174-1178). Running `DERIVATIONS` once at load would remove those copies, but warning order must stay the same. | 8 (conditional on warning order) |
| 56 | 1388-1419 | `unitWho`, `driverName`, `unitName`, `chk`, `multiWordFirst` | essential | | 0 |
| 57 | 1420-1452 | `BOX_CHECKS` entries: claims, FEIN, year, phone, email, id | essential | | 0 |
| 58 | 1453-1495 | `BOX_CHECKS` driver entries (dob, license, name, cdl) | boilerplate | Each of 5 entries repeats `const {i,n,p} = unitWho(...); const d = r.drivers?.[i]; if (!d) return [];`. One helper, `driverCheck(m, r, rows, fn)`, replaces that. | 10 |
| 59 | 1496-1523 | `BOX_CHECKS` unit entries (year, value, vin, type) | boilerplate | The label ternary `m[1] === 'vehicles' ? 'Vehicle' : 'Trailer'` repeats (1499, 1506, 1512, 1521). One `unitLabel(m)` helper. | 4 |
| 60 | 1524-1564 | `BOX_CHECKS` ops, coverage, GL, prior entries | essential | | 0 |
| 61 | 1565-1605 | `priorQuotedChecks`, `priorPersonalAutoNotes`, `priorIncompleteChecks`, `priorExpiredChecks` | essential | | 0 |
| 62 | 1606-1631 | `recheck` | essential | | 0 |
| 63 | 1632-1676 | `rederive` | essential | | 0 |

Total removable (raw): 82 of 1676. Pinned by tests: `test/normalize.test.mjs` ~2597 requires that `BOX_CHECKS` restate `normalizeIntake`'s checks, "in the same words". Rows 24-48 and 53 are that restatement. The comment at 1389-1397 calls it deliberate, so removing the copies should be the maintainer's call; the drift test would then check nothing. `test/usage.test.mjs:453` requires that `normalize.js`'s imports be in `RULE_FILES` (`usage.js:459`), so a new shared module imported here changes the rule fingerprint list. Breakdown: duplicated 66, boilerplate 14, over-engineered 2.

---

### `src/ai/decisions.js` — 1411 raw lines, measured 1415 code lines
Purpose: the OpenAI Decisions API client (`/v1/decisions`): page review (pick, sufficiency, conflict, basis, rule), verification, claims-box and notes review, driver first-name check, retry/HTTP.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-13 | imports | essential | | 0 |
| 2 | 14-23 | exported constants (`DECISIONS_MODEL`, `MAX_NOTE_LINES`, `MAX_NAMES`, ...) | essential | exports, tests import them | 0 |
| 3 | 24-28 | `BATCH_SIZE` (24), `MAX_RULE_CHUNK` (25), `KINDS` (26), `UNIT_ROW` (27), `UNIT_SAID` (28) | duplicated | 24 = `luna.js:20`; 26 = `luna.js:19` and `common.js:11`; 27 = `luna.js:104` and `common.js:111`; 28 = `luna.js:114`. Keep one set in `common.js`; export `KINDS`, `UNIT_ROW`, `UNIT_SAID`, `BATCH_SIZE`. | 4 |
| 4 | 29-64 | `BASIS_KEYS`, `NAME_SET`, proxy-unavailable helpers, `DEFAULT_THRESHOLDS` | essential | `decisions.test.mjs:260-309` | 0 |
| 5 | 65-109 | `NOTE_TRAP_DETECTORS` | essential | | 0 |
| 6 | 110-128 | typedefs (comments only) | essential | | 0 |
| 7 | 129-137 | `isObject` (131), `prob` (134), `isPersonalAuto` (137) | duplicated | identical to `guardian.js:155`, `158`, `161` | 3 |
| 8 | 138-164 | `choicesFromMap`, `compactRuleDesc`, `scopedIntakeValue` | essential | | 0 |
| 9 | 165-174 | `fieldContext` | duplicated | `luna.js:90-93` (same result: `intakePath`, `intakeBlank`, `entity`) | 8 |
| 10 | 175-182 | `otherRow` | duplicated | identical to `luna.js:105-110` | 6 |
| 11 | 183-189 | `blankFieldStep` | duplicated | identical to `luna.js:115-119` (only the regex variable differs) | 5 |
| 12 | 190-210 | `describeField`, rule-text constants | essential | | 0 |
| 13 | 211-231 | `indexAnswers` | essential | | 0 |
| 14 | 232-284 | `readPredicate`, `readChoice` | essential | | 0 |
| 15 | 285-302 | `extractDecisionsUsage` | essential | reads `input_tokens ?? total_tokens` (295) | 0 |
| 16 | 303-313 | `addUsage` (305-313) | duplicated | same counter logic as `luna.js:465-473`. Merging them needs a choice: `luna.js` has no `total_tokens` fallback, `decisions.js` does (295). | 9 |
| 17 | 314-326 | `decisionsPromptHash` | essential | | 0 |
| 18 | 327-335 | `buildDecisionsRequest` head, batch guard | essential | | 0 |
| 19 | 336-346 | batch and per-item validation | duplicated | identical messages and rules to `luna.js:57-65` | 11 |
| 20 | 347-375 | facts, rules, rule chunks (`__rule`, `__rule_N`) | essential | unique to Decisions (the rulebook is the choice list) | 0 |
| 21 | 376-386 | `state` object (carrier, rules, product, page, active, intake, pageAnswers) | duplicated | same shape as `guardian.js:312-318` and `decisions.js:1261-1270`. One `stateFor(context, facts, extra)` in `common.js`. | 5 |
| 22 | 387-405 | per-item loop head: fields map, options | essential | | 0 |
| 23 | 406-415 | `__pick` choice question | essential | | 0 |
| 24 | 416-425 | `__sufficient`, `__conflict` predicate pushes | boilerplate | 5-line `questions.push({type:'predicate',...})` blocks. A `predicate(name, text)` helper; about 2 lines saved per block once Prettier wraps. | 4 |
| 25 | 426-446 | `__basis` choice and rule-chunk pushes | essential | | 0 |
| 26 | 447-457 | `MAX_QUESTIONS` and size checks | essential | | 0 |
| 27 | 458-495 | `automaticChoiceAllowed`, `suggestionTip` | essential | | 0 |
| 28 | 496-610 | `parseDecisionsResponse` | essential | | 0 |
| 29 | 611-637 | `callDecisions` head: `via` selection, `AbortController` | essential | | 0 |
| 30 | 638-640 | timer, abort, body serialisation | duplicated | `luna.js:367` and the timer in `callModel` | 3 |
| 31 | 641-650 | attempt loop, fetch call | essential | | 0 |
| 32 | 651-659 | retry on 429/500/502/503, Retry-After, backoff | duplicated | identical to `luna.js:375-382` | 9 |
| 33 | 660-698 | proxy and direct error maps, JSON and model check | essential | the two error maps differ | 0 |
| 34 | 699-707 | final throw, catch (abort vs network), `finally` clearTimeout | duplicated | `luna.js:401-405` | 9 |
| 35 | 708 | `}` | essential | | 0 |
| 36 | 709-723 | `decisionsCapture` head | essential | | 0 |
| 37 | 724 | `base` rulebook map | duplicated | `luna.js:483` | 1 |
| 38 | 725-728 | capture inner closure | essential | | 0 |
| 39 | 729 | `state.rules` shrink to ids | duplicated | `luna.js:488-490` | 1 |
| 40 | 730-755 | `answer`, `check`, log entry | essential | | 0 |
| 41 | 756-850 | `suggestWithDecisions` (batching, queue split, trace, usage) | essential | | 0 |
| 42 | 851-855 | `noteFragments` comment | essential | | 0 |
| 43 | 856-860 | `noteFragments` body | duplicated | identical to `luna.js:582-586` | 5 |
| 44 | 861-878 | `buildDecisionsNotesRequest` head, lines, ids, coverage split | essential | | 0 |
| 45 | 879-905 | five notes question pushes (ntl, GL, coverage, years, trap loop) | boilerplate | the same push pattern as row 24; 2 lines saved per block | 10 |
| 46 | 906-921 | notes size check, body | essential | | 0 |
| 47 | 922-931 | `a`, `yearsRange`, `yearsUnread`, `yearsText`, `intakeYears`, `inClaims`, `fromNotes` | duplicated | identical to `luna.js:619-628`. Move into a `notesFacts(record, redact)` helper. | 7 |
| 48 | 932-948 | return object (`body`, `lines`, `fromNotes`, `quoted`, ...) | essential | | 0 |
| 49 | 949-1017 | `parseDecisionsNotesResponse` (per-line probabilities, traps) | essential | | 0 |
| 50 | 1018-1038 | `statedYearsFrom` (text fallback) | essential | Re-reads years from the line text, as `yearsInBusinessFromNotes` does in `normalize.js`. Removing it would change behaviour. | 0 |
| 51 | 1039-1071 | `decisionsNotesWarnings` head and the years-in-business message (1050-1071) | duplicated | `luna.js:674-687` gives the same message with different wording ("Check Years in business here" vs "If the line is right, enter ..."). A shared builder with a wording parameter. Wording change needs maintainer approval. | 8 (conditional on wording) |
| 52 | 1072-1088 | NOTE_TRAP warnings loop | essential | | 0 |
| 53 | 1089-1102 | `reviewNotesWithDecisions` head, `buildDecisionsNotesRequest` call, early return | essential | | 0 |
| 54 | 1103-1106 | `review` build, early return | duplicated | `luna.js:703-704` | 3 |
| 55 | 1107 | `call` | essential | | 0 |
| 56 | 1108-1110 | `spent`, `addUsage` | duplicated | `luna.js:706-707` | 3 |
| 57 | 1111-1118 | parse try/catch | essential | | 0 |
| 58 | 1119 | warnings | duplicated | `luna.js:710` | 1 |
| 59 | 1120 | `flagged` comment line | essential | | 0 |
| 60 | 1121-1122 | `flagged`, delete `w.line` | duplicated | `luna.js:712-713` | 2 |
| 61 | 1123-1130 | truncation push | duplicated | `luna.js:715` | 8 |
| 62 | 1131 | return | duplicated | `luna.js:717` | 1 |
| 63 | 1132 | `}` | essential | | 0 |
| 64 | 1133-1136 | comments | essential | | 0 |
| 65 | 1137-1143 | `mayHoldSurname` | duplicated | identical to `luna.js:738-743` | 6 |
| 66 | 1144-1152 | `buildDecisionsNameRequest` head | essential | | 0 |
| 67 | 1153-1160 | names loop, ids | duplicated | identical to `luna.js:746-753` | 8 |
| 68 | 1161-1181 | name questions (choice with 3 options), body, return | essential | | 0 |
| 69 | 1182-1206 | `parseDecisionsNameResponse` (threshold) | essential | | 0 |
| 70 | 1207-1236 | `reviewDriverNamesWithDecisions` | duplicated | parallels `luna.js:783-792` (`reviewDriverNames`) | 10 |
| 71 | 1237-1247 | `buildDecisionsVerifyRequest` head | essential | | 0 |
| 72 | 1248-1255 | targets, rows, facts | essential | | 0 |
| 73 | 1256-1258 | `redact`, `notes` | duplicated | identical to `guardian.js:303-305` | 3 |
| 74 | 1259-1270 | verify `state` | duplicated | as row 21, with `notes` | 5 |
| 75 | 1271-1278 | verify question head, `proposed` text | essential | | 0 |
| 76 | 1279-1293 | three verify predicate pushes | boilerplate | as row 24 | 6 |
| 77 | 1294-1303 | size check, body, return | essential | | 0 |
| 78 | 1304-1353 | `parseDecisionsVerifyResponse` | essential | | 0 |
| 79 | 1354-1384 | `verifyWithDecisions` head, first stale check | essential | | 0 |
| 80 | 1385-1390 | stale block (`code: 'stale'`, `usage`) | boilerplate | the same 6-line block repeats at 1393-1398 (`assertFresh(isStale, spent)`) | 5 |
| 81 | 1391-1392 | call, `addUsage` | essential | | 0 |
| 82 | 1393-1398 | second stale block | boilerplate | as row 80 | 5 |
| 83 | 1399-1411 | parse, counts, return, `RequestTooLarge` export | essential | | 0 |

Total removable (raw): 174 of 1411. Pinned by tests: `decisions.test.mjs` imports the exports listed above and `isDecisionsProxyUnavailable`/`resetDecisionsProxyState` (260-309). `sidepanel-safety.test.mjs:3970, 8338` stub `reviewNotesWithDecisions`/`reviewDriverNamesWithDecisions`. Breakdown: duplicated 144, boilerplate 30.

---

### `src/ai/luna.js` — 792 raw lines, measured 1186 code lines
Purpose: the OpenAI Responses API client for Luna (`gpt-6-luna`): page review (`suggest`), evidence verification, claims-box notes review, driver first-name check, retry/HTTP, `requestGroups` planning.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-7 | imports | essential | | 0 |
| 2 | 8-18 | `DEFAULT_MODEL`, `isLunaModel`, `API_URL`, `POLICY_VERSION` | essential | | 0 |
| 3 | 19-20 | `KINDS` (19), `BATCH_SIZE` (20) | duplicated | `decisions.js:24`, `26`; `common.js:11`. See `decisions.js` row 3. | 2 |
| 4 | 21-35 | size and timeout constants, `object`, `strings` | essential | | 0 |
| 5 | 36-41 | `INSTRUCTIONS`, `PA_INSTRUCTIONS`, `instructionsFor` | essential | prompt text | 0 |
| 6 | 42-50 | `request()` (Responses envelope, json_schema, size limit) | essential | Different wire format from `decisions.js`; no shared code | 0 |
| 7 | 51-55 | `withRows`, `buildRequest` comment | essential | | 0 |
| 8 | 56-65 | `buildRequest` head and per-item validation (57-65) | duplicated | identical to `decisions.js:336-346` | 7 |
| 9 | 66-86 | `buildRequest` body: fields, schema, enums | essential | | 0 |
| 10 | 87-93 | `fieldContext` (90-93) | duplicated | identical to `decisions.js:167-173` | 4 |
| 11 | 94-100 | `entityField`, `pageContext` | essential | | 0 |
| 12 | 101-104 | `UNIT_ROW` (104) | duplicated | `decisions.js:27`, `common.js:111` | 1 |
| 13 | 105-110 | `otherRow` | duplicated | identical to `decisions.js:177-182` | 6 |
| 14 | 111-114 | `UNIT_SAID` (114) | duplicated | `decisions.js:28` | 1 |
| 15 | 115-119 | `blankFieldStep` | duplicated | identical to `decisions.js:185-189` | 5 |
| 16 | 120-141 | `citedSaid`, `citedRuleFull` | essential | | 0 |
| 17 | 142-161 | `DERIVED_LABELS`, `citedLabel` | essential | | 0 |
| 18 | 162-184 | `responseData` (Responses envelope, `output_text`) | essential | | 0 |
| 19 | 185-188 | `exactKeys`, `shortList` | essential | | 0 |
| 20 | 189-224 | `parseResponse` | essential | | 0 |
| 21 | 225-252 | `buildVerification`, `VERIFY_INSTRUCTIONS`, `promptHash` | essential | `promptHash` (249-252) is the same idea as `decisionsPromptHash` | 0 |
| 22 | 253-259 | `verificationRequest` | essential | | 0 |
| 23 | 260-273 | `preflightVerification` | essential | | 0 |
| 24 | 274-309 | `requestGroups` (planning, splitting, too-large) | essential | | 0 |
| 25 | 310-316 | `tooLargeLeave` | essential | | 0 |
| 26 | 317-328 | `verifyResponse` | essential | | 0 |
| 27 | 329-354 | `restsOnClientText`, `automaticChoiceAllowed` | essential | | 0 |
| 28 | 355-362 | `OldServerLimit`, comment | essential | | 0 |
| 29 | 363-366 | `callModel` head, `via` | essential | | 0 |
| 30 | 367 | timer and abort | duplicated | `decisions.js:638-640` | 1 |
| 31 | 368-374 | `overOldServer` logic, fetch call | essential | | 0 |
| 32 | 375-382 | retry on 429/500/502/503 | duplicated | identical to `decisions.js:651-659` | 8 |
| 33 | 383-400 | error maps, old-server 413/400 handling, JSON return | essential | | 0 |
| 34 | 401-405 | catch and `finally` | duplicated | `decisions.js:699-707` | 5 |
| 35 | 406 | `}` | essential | | 0 |
| 36 | 407-438 | `traced` (recording) | essential | | 0 |
| 37 | 439-448 | `suggest` (prompt hash on error) | essential | | 0 |
| 38 | 449-463 | `reviewPage` (counters, error usage) | essential | | 0 |
| 39 | 464-473 | `addUsage` (465-473) | duplicated | identical counter logic to `decisions.js:305-313` (see its row 16) | 9 |
| 40 | 474-482 | `safeCapture` head | essential | | 0 |
| 41 | 483 | `base` rulebook map | duplicated | `decisions.js:724` | 1 |
| 42 | 484-487 | capture request copy | essential | | 0 |
| 43 | 488-490 | rules shrink to ids | duplicated | `decisions.js:729` | 3 |
| 44 | 491-498 | capture entry, error | essential | | 0 |
| 45 | 499-561 | `reviewGroups` (waves, `OLD_SERVER_CHARS` re-plan) | essential | | 0 |
| 46 | 562-581 | notes constants, `NOTES_INSTRUCTIONS` | essential | `MAX_NOTE_LINES` is non-exported here and exported from `decisions.js:21`; no saving without a circular import | 0 |
| 47 | 582-586 | `noteFragments` | duplicated | identical to `decisions.js:856-860` | 5 |
| 48 | 587-598 | `claimsTruncated`, `noteLines` | essential | | 0 |
| 49 | 599-618 | `buildNotesReview` head, `request` for notes | essential | | 0 |
| 50 | 619-628 | `a`, `yearsRange`, `yearsUnread`, `yearsText`, `intakeYears`, `inClaims`, `fromNotes` | duplicated | identical to `decisions.js:922-931` | 7 |
| 51 | 629-634 | return object | essential | | 0 |
| 52 | 635-651 | `yearsOrNull`, `parseNotesReview` | essential | | 0 |
| 53 | 652-653 | `statedYears` | essential | | 0 |
| 54 | 654-699 | `notesWarnings` (GL, years, NTL, coverage) | essential | keeper for the years message (see `decisions.js` row 51) | 0 |
| 55 | 700-702 | `reviewNotes` head | essential | | 0 |
| 56 | 703-717 | `reviewNotes` body: build, call, usage, parse, warnings, truncation, return | duplicated | `decisions.js:1103-1131`. Shared runner (see `decisions.js` row 53). | 13 |
| 57 | 718 | `}` | essential | | 0 |
| 58 | 719-728 | driver-name constants, `MAX_NAMES` (727) | essential | `MAX_NAMES` exported by `decisions.js:22` | 0 |
| 59 | 729-735 | `firstNameOf` | essential | | 0 |
| 60 | 736-744 | `mayHoldSurname` (738-743) | duplicated | identical to `decisions.js:1138-1143` | 6 |
| 61 | 745 | `buildNameReview` head | essential | | 0 |
| 62 | 746-753 | names loop (746-753) | duplicated | identical to `decisions.js:1153-1160` | 8 |
| 63 | 754-758 | name request body, return | essential | | 0 |
| 64 | 759-767 | `parseNameReview` | essential | | 0 |
| 65 | 768-781 | `genderChoices`, `nameWarnings` | essential | | 0 |
| 66 | 782-792 | `reviewDriverNames` (785-791) | duplicated | parallels `decisions.js:1214-1236` | 7 |

Total removable (raw): 98 of 792. Pinned by tests: `luna.test.mjs` imports `callModel`-related names, `promptHash`, `citedSaid`, `citedRuleFull` and others from this file; `luna-budget.test.mjs` checks the request sizes. `server.test.mjs:1188` uses a real panel request. Breakdown: duplicated 98 (all copies of `decisions.js` or `common.js` code).

---

### `src/ai/guardian.js` — 550 raw lines, measured 533 code lines
Purpose: the Whole-Quote Semantic Guardian: builds one Decisions request for coverage, contradiction and per-field checks plus a quote-risk score, and parses it. Advisory only.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-11 | header, imports (`callDecisions`, `indexAnswers`, `readPredicate`, `extractDecisionsUsage`) | essential | | 0 |
| 2 | 12-17 | policy version, thresholds, `MAX_GUARDIAN_FIELDS`, `PRIVATE_FIELD_LABEL` | essential | | 0 |
| 3 | 18-84 | `COVERAGE_CHECKS` | essential | data | 0 |
| 4 | 85-136 | `CONTRADICTION_CHECKS` | essential | data | 0 |
| 5 | 137-145 | `RISK_LEVELS` | essential | data | 0 |
| 6 | 146-152 | typedefs | essential | comments | 0 |
| 7 | 153-158 | `isObject` (155), `prob` (158) | duplicated | identical to `decisions.js:131`, `134` | 2 |
| 8 | 159-161 | `isPersonalAuto` (161) | duplicated | identical to `decisions.js:137` | 1 |
| 9 | 162-216 | `sanitizeEnteredAnswers` | essential | | 0 |
| 10 | 217-257 | `COVERAGE_PAGE_RE`, `CONTRADICTION_SCOPES` | essential | | 0 |
| 11 | 258-286 | `selectCoverageChecks`, `selectContradictionChecks` | essential | | 0 |
| 12 | 287-305 | `buildGuardianRequest` head: `redact`, `rawNotes`, `notes` (303-305) | duplicated | 303-305 identical to `decisions.js:1256-1258` | 3 |
| 13 | 306-318 | `fields`, `pageText`, check selection, `state` carrier/rules/product/page/active/intake (312-318) | duplicated | as `decisions.js:376-386` | 5 |
| 14 | 319-332 | `state.enteredAnswers`, `questions`, `safetySuffix` | essential | | 0 |
| 15 | 333-340 | coverage check predicate pushes | boilerplate | 5-line `questions.push` blocks (333-339) | 2 |
| 16 | 341-348 | contradiction check predicate pushes | boilerplate | as row 15 (341-347) | 2 |
| 17 | 349-357 | per-field predicate push | boilerplate | as row 15 (351-356) | 2 |
| 18 | 358-380 | `quote_risk` score question, body, return | essential | | 0 |
| 19 | 381-404 | `readRiskScore` | essential | | 0 |
| 20 | 405-427 | `parseGuardianResponse` head, thresholds, `risk`, `findings` | essential | | 0 |
| 21 | 428-441 | coverage findings loop | boilerplate | merged with row 22 into one loop over `[category, check, threshold]` | 6 |
| 22 | 442-456 | contradiction findings loop | boilerplate | same shape as row 21 | 6 |
| 23 | 457-476 | per-field findings loop | essential | | 0 |
| 24 | 477-486 | return of `parseGuardianResponse` | essential | | 0 |
| 25 | 487-505 | `auditQuote` head, `buildGuardianRequest` call, stale check | essential | | 0 |
| 26 | 506-523 | "nothing to check" early return (zero counters at 515-520) | boilerplate | 18 lines, with the usage counters written out. A `zeroUsage()` helper (also in `decisions.js:776`, `luna.js:451`) and a shared result builder cut it. | 6 |
| 27 | 524-527 | `hasDecisionsFields`, `apiKey`, `proxy` | essential | | 0 |
| 28 | 528-550 | call, `extractDecisionsUsage`, stale check, parse, return | essential | | 0 |

Total removable (raw): 35 of 550. Pinned by tests: `guardian.test.mjs` imports `buildGuardianRequest`, `parseGuardianResponse`, `auditQuote` and the check tables. `decisions.js` exports used here must remain. Breakdown: duplicated 11, boilerplate 24.

---

### `src/ai/common.js` — 330 raw lines, measured 423 code lines
Purpose: shared AI helpers: `neverReason`/`manualOnlyReason`, `collectItems`, the intake scoping (`scopedIntake`, `visibleIntake`, `cleaner`), `rowsFor`, `entityOf`, `evidenceFor`, `rulesSent`, `pseudonymizeChoices`, `pageAnswers`, `assistContextKey`.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-9 | imports | essential | | 0 |
| 2 | 10-12 | `LEAVE`, `CHOICE_KINDS` (canonical copy), `MAX_OPTIONS` | essential | canonical home for `KINDS` | 0 |
| 3 | 13-31 | `stableJson`, `assistContextKey` | essential | | 0 |
| 4 | 32-65 | `NEVER`, `TYPED_ID`, `REVIEW`, `manualOnlyReason`, `neverReason` | essential | | 0 |
| 5 | 66-107 | `collectItems` | essential | | 0 |
| 6 | 108-119 | `SECTION_KEYS`, `UNIT_LISTS`, `UNIT_PATH` (canonical), `intakePathOf` | essential | | 0 |
| 7 | 120-137 | `intakeValue`, `entityOf` | essential | | 0 |
| 8 | 138-150 | `rowsFor` | essential | | 0 |
| 9 | 151-220 | `pseudonymizeChoices` | essential | | 0 |
| 10 | 221-252 | `pageAnswers` | essential | | 0 |
| 11 | 253-274 | `scopedIntake` | essential | | 0 |
| 12 | 275-289 | `cleaner` | essential | | 0 |
| 13 | 290-299 | `visibleIntake` (292-298) | duplicated | same loops as `scopedIntake` (262-273), with every row index and the same `computed` block (297 = 272). `visibleIntake(r)` could be `scopedIntake(r, {}, allRowIndexes(r))`. | 6 |
| 14 | 300-305 | `rulesSent` | essential | | 0 |
| 15 | 306-327 | `evidenceFor` | essential | | 0 |
| 16 | 328-330 | `AssistError`, `RequestTooLarge` | essential | | 0 |

Total removable (raw): 6 of 330. Pinned by tests: `ai-common.test.mjs` imports these names; `consistency.test.mjs:31-35` scans `src/ai/*.js` for `type: '<x_y>'` event literals (none removed). Breakdown: duplicated 6. Common is the keeper for the AI shared helpers, so its own lines are not counted as removals.

---

### `src/usage.js` — 647 raw lines, measured 721 code lines
Purpose: the usage log: the event builders (`fillEvents`, `fieldChangeEvent`, `intakeProfile`, `intakeSummary`, `agentSettingsEvent`, `aiAuditEvent`, ...), the redactor, and the `RULE_FILES` fingerprint list.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-17 | imports | essential | | 0 |
| 2 | 19-59 | `FILL_FIELD_OPTIONS`, `waitSummary`, `ambiguousContinue` | essential | | 0 |
| 3 | 60-70 | `@import`, `LOG_KEY`, `MAX_EVENTS`, `sha256Hex` | essential | | 0 |
| 4 | 71-93 | `intakeSummary` | essential | | 0 |
| 5 | 94-133 | event-contract re-exports, `ID_PARTS`, `idFact`, `ageOn`, `looseVin` | essential | | 0 |
| 6 | 134-195 | `intakeProfile` | essential | | 0 |
| 7 | 196-249 | `normalizeForMatch`, `compareText`, `leaves`, `matchIntake`, `redactor` | essential | | 0 |
| 8 | 250-266 | `platformOf` | essential | | 0 |
| 9 | 267-304 | `checkDismissedEvent`, `agentSettingsEvent` | essential | | 0 |
| 10 | 305-340 | `clientErrorEvent`, `fieldKeyOf` | essential | | 0 |
| 11 | 341-366 | `loggedTimeline`, `digest` | essential | | 0 |
| 12 | 367-377 | `LOOKS_TYPED`, `oneLine`, `tidyLabel` | essential | | 0 |
| 13 | 378-432 | `isComboPick`, `fieldChangeEvent` | essential | | 0 |
| 14 | 433-450 | `STEP_MAX`, `knownStep`, `stepOf` | essential | | 0 |
| 15 | 451-476 | `RULE_FILES`, `RULE_CARRIERS`, `carrierRuleFiles` | essential | `test/usage.test.mjs` import-graph check; `package.test.mjs:168-196` pins file lists | 0 |
| 16 | 477-490 | `fieldWhy` | essential | | 0 |
| 17 | 491-615 | `fillEvents` | essential | | 0 |
| 18 | 616-625 | `aiAuditEvent` head, `codes` | essential | | 0 |
| 19 | 626 | `int` count helper | duplicated | same clamp as `decisions.js:293` and `luna.js:466`. Use one shared `nonNegativeCount`. | 1 |
| 20 | 627-647 | `aiAuditEvent` body and return | essential | | 0 |

Total removable (raw): 1 of 647. Pinned by tests: `consistency.test.mjs:328` and `usage.test.mjs:453` (import graph); `RULE_FILES` is a fingerprint input. The event contract is essential and this file is already lean.

---

### `src/plan.js` — 627 raw lines, measured 627 code lines
Purpose: builds the plan of field and action steps from the record and the carrier rules: `buildPlan`, `stepOf`, `actionSteps`, `readsOf`, `redactionTerms`.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-12 | imports, `@import` | essential | | 0 |
| 2 | 13-23 | `SOURCES`, `AGENT_SOURCES` | essential | `test/provenance.test.mjs` | 0 |
| 3 | 24-45 | `supportedClass`, `reviewWarn` | essential | | 0 |
| 4 | 46-66 | `buildPlan` | essential | | 0 |
| 5 | 67-80 | `closedVerify`, `withIndex` | essential | | 0 |
| 6 | 81-100 | `actionSteps` head, `action` id by scope (101-102) | essential | | 0 |
| 7 | 101-102 | per-scope id suffix | duplicated | the same unit-suffix choice as 171-174 in this file. One `unitKey(id, scope, active)` helper. | 2 |
| 8 | 103-170 | action fields (text, scope, wait flags) | essential | | 0 |
| 9 | 171-174 | `unlessActions` suffix mapping | duplicated | same as row 7 | 1 |
| 10 | 175-192 | action fields (`afterActions`, `verify`, `shownBy`, filter) | essential | | 0 |
| 11 | 193-209 | `unitRows`, `shownOn`, `onlyIfOf` | essential | | 0 |
| 12 | 210-254 | `UNREADABLE`, `yearUnreadable`, `HELD_READS`, `heldBox`, `isVin`, `unreadable` | essential | | 0 |
| 13 | 255-313 | `fieldSteps` head, `expand`, row expansion | essential | | 0 |
| 14 | 314-324 | `ruleErrorStep` | essential | | 0 |
| 15 | 325-328 | `stepOf` head: `list`, `path` | duplicated | 326-328 reimplement `withIndex` (77-80) | 2 |
| 16 | 329-464 | `stepOf` body: kind, source, value, unreadable, derived `from` | essential | | 0 |
| 17 | 465-468 | `replace` IIFE | over-engineered | the IIFE only maps `'lower'`. Removing it is roughly neutral in lines, so counted as 0. | 0 |
| 18 | 469-551 | `stepOf` remaining fields and resolution | essential | | 0 |
| 19 | 552-590 | `readsOf` (Proxy evidence) | essential | | 0 |
| 20 | 591-627 | `redactionTerms`, `GENERIC_WORDS` | essential | | 0 |

Total removable (raw): 5 of 627. Pinned by tests: `plan-hooks.test.mjs`, `usage.test.mjs:453` (import graph of plan.js and normalize.js), `provenance.test.mjs`. Breakdown: duplicated 5.

---

### `src/shared/address.js` — 420 raw lines, measured 562 code lines
Purpose: splits a one-line address (`parseAddress`), reads the garaging box (`readGaraging`), ZIP/unit helpers, `streetLine`, `streetMatchTokens`, `mergeStandardizedAddress` (USPS merge policy).

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-6 | imports | essential | | 0 |
| 2 | 8-22 | street and direction word sets, `UNIT_WORD` | essential | | 0 |
| 3 | 23-31 | `statesWrittenOut` | essential | | 0 |
| 4 | 32-69 | `ZIP`, `zipOf`, `stateAndZip` | essential | | 0 |
| 5 | 70-149 | `parseAddress` | essential | | 0 |
| 6 | 150-182 | `readGaraging` | essential | | 0 |
| 7 | 183-218 | `zip5`, `zipValue`, `zipNote` | essential | | 0 |
| 8 | 219-242 | `UNIT_TYPES`, `UNIT_TEXT`, `STREET_UNIT`, `streetParts` | essential | | 0 |
| 9 | 243-265 | `unitParts`, `streetWithUnit` | essential | | 0 |
| 10 | 266-297 | `streetLine`, `streetMatchTokens` | essential | | 0 |
| 11 | 298-324 | `formatAddressLine`, `coreStreetWords`, `houseNumberOf`, `unitsMatch` | essential | | 0 |
| 12 | 325-357 | `mergeStandardizedAddress` head and status messages | essential | | 0 |
| 13 | 358-372 | three `asCheck` returns, identical message "USPS suggests ... Confirm before quoting." (359, 365, 371) | boilerplate | Three `if` blocks with the same return can become one `if` with `||` (the conditions are pure and only read values computed before them). | 5 |
| 14 | 373-420 | core-word, unit and "unchanged" checks, `apply` result | essential | | 0 |

Total removable (raw): 5 of 420. Pinned by tests: `address-verify.test.mjs`, `normalize.test.mjs` (imports `parseAddress`), `provenance.test.mjs:217` (names `streetWithUnit`). Breakdown: boilerplate 5.

---

### `src/products/personal-auto/read.js` — 409 raw lines, measured 560 code lines
Purpose: reads the TNI personal-auto intake (first and second form versions) into the personal-auto record, with checks.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-21 | header, imports, `UNKNOWN_FORM_ERROR` | essential | | 0 |
| 2 | 22-50 | `DATE_IN`, `EMAIL`, `OLD_NAME`, `splitNameAndBirth` | essential | | 0 |
| 3 | 51-68 | `splitLicense` | essential | | 0 |
| 4 | 69-91 | `readPersonalAuto` head, `check`/`info`, `pdfName`, `rows`, `readFrom` | essential | | 0 |
| 5 | 92-99 | applicant object | essential | | 0 |
| 6 | 100-101 | phone and email checks | duplicated | identical to `normalize.js:946-950` (`phone.invalid`, `email.invalid`) | 2 |
| 7 | 102-104 | garaging read and its checks | essential | | 0 |
| 8 | 105-117 | driver loop head, first-version name/DOB split | essential | | 0 |
| 9 | 118-130 | license reading (first version box, second version clean) | essential | | 0 |
| 10 | 131-147 | name split, middle-initial rule (TNI 2026-11-24) | essential | | 0 |
| 11 | 148-166 | driver record object | essential | | 0 |
| 12 | 167 | `name.missing-part` | duplicated | `normalize.js:1033`, `BOX_CHECKS` 1482 | 1 |
| 13 | 168-175 | DOB block (`dob.invalid`, `dob.missing`, `dob.unusual-age`) | duplicated | identical to `normalize.js:992-999`; age limits differ (15/100 here, 18/90 there), so a shared check needs a parameter | 8 |
| 14 | 176-180 | `license.missing`, `license.cleaned`, `license-state.missing` | duplicated | `normalize.js:1008-1012` | 5 |
| 15 | 181-191 | year-licensed check, one-box checks | essential | | 0 |
| 16 | 192-212 | driver push, insured and spouse checks, primary | essential | | 0 |
| 17 | 213-220 | vehicle loop head | essential | | 0 |
| 18 | 221-243 | vehicle record object | essential | | 0 |
| 19 | 244-250 | vehicle year, VIN, value checks | duplicated | `normalize.js:1096-1105`, `1098-1101` (same messages) | 7 |
| 20 | 251-255 | vehicle push, `vehicles.none` | essential | | 0 |
| 21 | 256-289 | financed list, first-version one-box handling, damage | essential | | 0 |
| 22 | 290-347 | second-version lienholder assignment | essential | | 0 |
| 23 | 348-359 | residence, policy object | essential | | 0 |
| 24 | 360-364 | `prior-expiration.invalid` | duplicated | `normalize.js:1140-1142`, `BOX_CHECKS` 1540-1545 | 5 |
| 25 | 365-392 | priorInsurance, coverage (first version), discounts | essential | | 0 |
| 26 | 393-409 | record object, `known`, `filled`, return | essential | | 0 |

Total removable (raw): 28 of 409. Pinned by tests: `personal-auto` tests and `progressive-pa.test.mjs:223` (comment naming this file). Breakdown: duplicated 28.

---

### `src/content/carriers/geico-pa.js` — 524 raw lines, measured 415 code lines
Purpose: GEICO Personal Auto page adapter (classic script, `globalThis.__raterAdapter`): step detection, data-model keys, captions, date detection, grid ordering, XHR/fetch tracking.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-10 | header comment | essential | | 0 |
| 2 | 11-17 | IIFE head, regex constants | essential | | 0 |
| 3 | 18-36 | `STEPS` | essential | data | 0 |
| 4 | 37-67 | `COMMERCIAL_STEPS`, `COMMERCIAL_MARKERS` | essential | commercial detection | 0 |
| 5 | 68-117 | `GRID_PRIORITY` | essential | data | 0 |
| 6 | 118-123 | `squash` (120), `words` | essential | `squash` duplicates `progressive-pa.js:31` and `progressive.js:24`; see note | 0 |
| 7 | 124-143 | `isCommercialQuote` | essential | | 0 |
| 8 | 144-172 | `lightEl`, `cleanText` | essential | | 0 |
| 9 | 173-206 | `dataName`, `gridColumnOf` | essential | | 0 |
| 10 | 207-253 | `licenseDriverIndexOf`, `quoteVehicleIndexOf` | essential | | 0 |
| 11 | 254-298 | `rowOf`, `coverageKey` | essential | | 0 |
| 12 | 299-317 | `specialKey` | essential | | 0 |
| 13 | 318-360 | `captionOf` (id escape at 347 duplicates `progressive-pa.js:191`) | essential | | 0 |
| 14 | 361-406 | `shared` (selectors, step, keys, caption, date) | essential | | 0 |
| 15 | 407-430 | `orderControls` | duplicated | same column-first sort as `progressive-pa.js:283-298`. Pinned: see note. | 0 |
| 16 | 431-508 | `ensureNetTracker` (XHR/fetch wrapper) | duplicated | identical to `progressive-pa.js:303-376` apart from the global name and the `trackUrl` rule. Pinned: see note. | 0 |
| 17 | 509-521 | `create()` | essential | | 0 |
| 18 | 522-524 | registration | essential | | 0 |

Total removable (raw): 0 of 524. Pinned by tests: `geico-pa-adapter.test.mjs:84, 214` and `geico-pa.test.mjs:29` load this file alone with `vm`; `pagekit.test.mjs:9636` scans every `src/content/carriers/*.js` for `reason`/`code` pairs. Note: the duplicated `ensureNetTracker`, `orderControls`, `squash` and the id escape (rows 6, 15, 16) can only be shared through a separate classic script. The harnesses above load each adapter alone, so a shared file would break tests that must stay byte-identical. Counted as 0.

---

### `src/content/carriers/progressive-pa.js` — 393 raw lines, measured 328 code lines
Purpose: Progressive Personal Auto page adapter (classic script): step names from the nav bar, `ref`/`row`/`picker` keys, captions, UM-before-BIPD ordering, column ordering, XHR/fetch tracking.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-8 | header comment | essential | | 0 |
| 2 | 9-13 | IIFE head, regex constants | essential | | 0 |
| 3 | 15-28 | `STEPS` | essential | data | 0 |
| 4 | 30-31 | `squash` | essential | duplicated by `geico-pa.js:120` and `progressive.js:24`; pinned, see note | 0 |
| 5 | 33-52 | `isRadio`, `matchEmbedded`, `isPickerInput` | essential | | 0 |
| 6 | 54-83 | `refOf`, `rowOf` | essential | | 0 |
| 7 | 85-108 | `labelText`, `hasStar`, `isRequiredQuestion` | essential | | 0 |
| 8 | 110-199 | `shared` (selectors, step, keys, caption, date) | essential | | 0 |
| 9 | 200-209 | `columnOf` head and the picker fallback (209-210) | duplicated | the loop over `question.querySelectorAll('input, select, textarea')` repeats `special` (152-158) in this file. One shared `firstRowControl(question)` helper. | 3 |
| 10 | 211-221 | `columnOf` tail | essential | | 0 |
| 11 | 222-225 | `UM_BEFORE_BIPD`, `IS_BIPD` | essential | | 0 |
| 12 | 226-273 | `orderUmBeforeBipd` | essential | Progressive-specific (UM/UIM before BIPD); keep | 0 |
| 13 | 274-298 | `orderByColumn` | duplicated | same sort as `geico-pa.js:415-430`. Pinned, see note in geico-pa. | 0 |
| 14 | 299-376 | `ensureNetTracker` | duplicated | same as `geico-pa.js:431-508`. Pinned, see note. | 0 |
| 15 | 377-393 | `create()`, registration | essential | | 0 |

Total removable (raw): 3 of 393. Pinned by tests: `progressive-pa-adapter.test.mjs:15, 63, 503, 510` load this file alone with `vm`; `pagekit.test.mjs:29` and `571`; `pagekit.test.mjs:9636` (reason/code scan). Breakdown: duplicated 3 (within-file only).

---

### `src/content/carriers/progressive.js` — 279 raw lines, measured 303 code lines
Purpose: Progressive (Duck Creek / ExtJS) page adapter (classic script): field keys from `fieldref`, captions, combo and date detection, the `apply` writer, list options, and rearm.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-15 | header comment | essential | | 0 |
| 2 | 16-27 | IIFE head, `questionId`, `pageRow`, `squash` (24), `triggerOf` | essential | `squash` duplicates `geico-pa.js:120`; pinned | 0 |
| 3 | 28-76 | `shared` (selectors, page, keys, caption, combo, date) | essential | | 0 |
| 4 | 77-96 | `create` head, `halted`, `widget`, `caption`, `value` | essential | | 0 |
| 5 | 97-130 | `storeOptions`, `focusAndBlur`, `queryCombo` | essential | | 0 |
| 6 | 131-193 | `apply` (radio, select with search and type-ahead, checkbox, text) | essential | | 0 |
| 7 | 194-208 | returned hooks: `widget`, `radioGroup`, `groupKey`, `choices`, `label` | essential | | 0 |
| 8 | 209-222 | `rowIds` | essential | | 0 |
| 9 | 223-254 | `required`, `value`, `shown`, `holds`, `invalid`, `groupOf`, `setText`, `changed` | essential | | 0 |
| 10 | 255-262 | `rearm` (nested ternaries for cargo, GL, interchange) | over-engineered | could be a small section-to-done map. The pattern is short enough that the gain is about 1 line. | 1 |
| 11 | 263-275 | `serverBacked`, `onRequest`, `offRequest`, `listOwner` | essential | | 0 |
| 12 | 276-279 | `create` close, registration | essential | | 0 |

Total removable (raw): 1 of 279. Pinned by tests: `recorder.test.mjs:10`, `pagekit.test.mjs:29, 9636`, `conditions.test.mjs:209`, `coverage-kit`, and `package.test.mjs` file lists. Breakdown: over-engineered 1.

---

## Totals

| file | raw R | code M | removable (raw) |
|------|------:|-------:|----------------:|
| src/normalize.js | 1676 | 2157 | 82 |
| src/ai/decisions.js | 1411 | 1415 | 174 |
| src/ai/luna.js | 792 | 1186 | 98 |
| src/ai/guardian.js | 550 | 533 | 35 |
| src/ai/common.js | 330 | 423 | 6 |
| src/usage.js | 647 | 721 | 1 |
| src/plan.js | 627 | 627 | 5 |
| src/shared/address.js | 420 | 562 | 5 |
| src/products/personal-auto/read.js | 409 | 560 | 28 |
| src/content/carriers/geico-pa.js | 524 | 415 | 0 |
| src/content/carriers/progressive-pa.js | 393 | 328 | 3 |
| src/content/carriers/progressive.js | 279 | 303 | 1 |
| **Total** | **8058** | **9230** | **438** |

By category (gross): duplicated 362, boilerplate 73, over-engineered 3, dead 0, essential 7620 (the rest of R).

Notes on the figures:
- Gross. The shared helpers that would replace the copies are not netted: about 90 to 110 lines, mostly in `src/ai/common.js` (validation, `otherRow`/`UNIT_ROW`, `fieldContext`, the counters, `noteFragments`, `mayHoldSurname`, a notes-review runner, `postWithRetry`, `notesFacts`), plus about 10 for the `BOX_CHECKS` helpers. Net is roughly 330 to 350.
- Conditional on a maintainer decision or a test change: 48 lines of `normalize.js` restate `BOX_CHECKS` on purpose (comment at normalize.js:1389-1397; `test/normalize.test.mjs` ~2597); 8 lines in `normalize.js` depend on warning order (row 55); 8 lines in `decisions.js` (row 51) depend on wording, since `decisions.js:1050-1071` and `luna.js:674-687` use different text; 9+9 lines of `addUsage` (`decisions.js:305-313`, `luna.js:464-473`) need a choice, because `decisions.js` falls back to `total_tokens` and `luna.js` does not.
- The carrier adapters contribute nothing. Their cross-file duplicates (`ensureNetTracker`, `orderControls`/`orderByColumn`, `squash`, the id escape) are pinned because the tests load each adapter file alone with `vm`.

## Decisions and plumbing: `decisions.js` vs `luna.js`

Both are request builders and response parsers for two OpenAI endpoints. They share HTTP plumbing and a fair amount of request-building logic, and little of the wire format.

Shared plumbing (exact ranges):
- HTTP send, retry and timeout: `luna.js:363-406` (`callModel`) vs `decisions.js:620-708` (`callDecisions`). Both have the same 3-attempt loop, the same 429/500/502/503 retry with `Retry-After` (`luna.js:375-382`, `decisions.js:651-659`), an AbortController timer (`luna.js:367`, `decisions.js:638-640`), and the same catch and finally (`luna.js:401-405`, `decisions.js:699-707`). They differ in timeout (55 s, `luna.js:32`; 30 s, `decisions.js:17`), in the error maps (`luna.js:389-398`, `decisions.js:661-691`), and in the old-server handling (`luna.js:368-370`, `387-388`, `403`), which only Luna has.
- Usage counters: `luna.js:464-473` (`addUsage`) and `decisions.js:303-313` (`addUsage`), which reads `extractDecisionsUsage` (`decisions.js:291-302`).
- Request validation: `luna.js:57-65` and `decisions.js:336-346`, with the same messages.
- Per-question helpers: `fieldContext` (`luna.js:90-93`, `decisions.js:167-173`), `otherRow` (`luna.js:105-110`, `decisions.js:177-182`), `blankFieldStep` (`luna.js:115-119`, `decisions.js:185-189`), `UNIT_ROW` (`luna.js:104`, `decisions.js:27`, `common.js:111`), `UNIT_SAID` (`luna.js:114`, `decisions.js:28`).
- Notes and name review: `noteFragments` (`luna.js:582-586`, `decisions.js:856-860`), the facts block (`luna.js:619-628`, `decisions.js:922-931`), `reviewNotes` (`luna.js:702-718`) vs `reviewNotesWithDecisions` (`decisions.js:1096-1132`), `mayHoldSurname` (`luna.js:738-743`, `decisions.js:1138-1143`), names request (`luna.js:745-758`, `decisions.js:1151-1181`), `reviewDriverNames` (`luna.js:783-792`, `decisions.js:1214-1236`).
- Constants: `KINDS` (`luna.js:19`, `decisions.js:26`, `common.js:11`), `BATCH_SIZE` (`luna.js:20`, `decisions.js:24`).

Not shared, and should not be forced together:
- Request envelope: Luna uses the Responses API (`luna.js:43-50`: `model, store, reasoning, text.format json_schema`); Decisions uses `{model, input, questions}` (`decisions.js:451-456`). Different wire formats.
- Response parsing: `luna.js:164-184` (`responseData`, Responses `output_text`) vs `decisions.js:218-231` (`indexAnswers`, answers by name). Both fail closed on model identity via `isLunaModel` (`luna.js:12-13`).
- Decisions-only: per-option probabilities, `readChoice` (`decisions.js:258-284`), `__basis` and `__rule` questions, `suggestWithDecisions` batching (`decisions.js:756-850`).

Shared home: `src/ai/common.js` already holds `neverReason`, `rowsFor`, `scopedIntake`, `rulesSent`. The duplicated helpers (rows marked above) fit there. The HTTP retry loop is the largest single item (about 20 lines per copy).

## Constraints and things to check before editing

- `normalize.js` `BOX_CHECKS` (1420-1564) restates `normalizeIntake`'s checks on purpose, and `test/normalize.test.mjs` ~2597 runs the same values through both paths. Merging them keeps the test passing but makes it check nothing. Maintainer's call.
- `test/usage.test.mjs:453` checks the import graph of `plan.js` and `normalize.js` against `RULE_FILES` (`usage.js:459`). A new shared module imported by either file must go into `RULE_FILES`, which changes the rules fingerprint. `test/boundaries.test.mjs:19-40` limits which layers may import which.
- `test/consistency.test.mjs:31-35` scans `src/ai/*.js` and `src/usage.js` for `type: '<x_y>'` literals. Keep those literals.
- `test/pagekit.test.mjs:9636` requires every `reason:` in `src/content/carriers/*.js` to have a `code:` beside it. Nothing proposed here touches those objects.
- Adapter files are loaded alone by `vm` in `geico-pa-adapter.test.mjs:84`, `progressive-pa-adapter.test.mjs:63`, `pagekit.test.mjs:486`, `recorder.test.mjs:221`. Their duplicates cannot be shared through a separate file without changing those tests.
- AGENTS.md: none of the proposed changes alters a TNI rule. The two items that touch wording (decisions row 51) and TNI-dated comments (`normalize.js` 1389-1397) need the maintainer before any edit.
