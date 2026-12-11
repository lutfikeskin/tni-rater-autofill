# Inventory A: kit and content scripts (read-only scan)

Scope: src/kit/cursor.js, dom.js, locator.js, adapter.js, apply.js, pagekit.js, src/content/recorder.js, trace.js.
Raw line counts from `wc -l`; measured code lines (M) from measure-files.csv (Prettier at 100 columns). Removable estimates are raw code lines, net of any helper the change itself adds. Comments and blanks are excluded.

Overall: raw 6215 lines in 8 files; removable now 28 raw lines (duplicated 14, boilerplate 14, dead 0, over-engineered 0). The largest real lever is a duplicated-helper block between recorder.js and the kit (about 50 raw lines), which is not counted because recorder.js and trace.js are injected as classic scripts with no imports and are run in a vm by test/trace.test.mjs. Removing it needs a build step like scripts/lib/kit.mjs.

Dead-code check: a regex pass over every non-exported declaration in the eight files found no declaration with zero references (trace.js `base`, `nums`, `yesNo` look unused to the regex but are referenced via `...spread`). Exported names are not counted as dead (every export must stay).

---

### `src/kit/pagekit.js` — raw 214 lines, measured 323 code lines
Purpose: the page-script entry point that assembles the kit and publishes `globalThis.__raterKit` (fill, answer, progress, stop, and read-back helpers).

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-17 | header comment and imports from trace, adapter, dom, marks, units, guard, capture, apply, cursor | essential | every imported name is used in the file or in `__raterKit` (lines 186-213) | 0 |
| 2 | 19-28 | TIMELINE_EVENTS, build-version guard, `watchTyping()` | essential | build stamp `BUILD` decides reuse of an older kit (line 26) | 0 |
| 3 | 30-52 | `answer()` wrapper: trace on/off around `answerAll` | duplicated | same setTracing(true)/try/finally(setTracing(false)) shape as `tracedFill` at 150-184 (`setTracing(!!options?.trace)` line 151, `setTracing(false)` line 182) | 1 (one `withTracing(on, fn)` helper in this file; net of the helper's own lines) |
| 4 | 54-61 | `answerAll` signature and two early-return guards | boilerplate | result records `{ key: a.key, label: a.label, ok: false, code, reason }` repeated at lines 63, 66-67, 70 | 1 (the two-line literal at 66-67 folds to one call) |
| 5 | 62-82 | agent flag, stop-step and edit-token guards, `find` helper | essential | distinct guards; `find` used by lines 86 and 119 | 0 |
| 6 | 83-140 | per-answer loop: expected-shape check, apply, settle, mark, result push, trace | essential | behaviour per answer; result literals at 85, 87, 96, 113, 120, 122, 134 are one line each, so a helper saves no lines | 0 |
| 7 | 141-148 | blank plus comments and `(` / `}` closing `answerAll` | essential | structure only | 0 |
| 8 | 150-184 | `tracedFill`: visibility tracking for hidden time, waits tally, report timeline | essential | hidden-time and timeline logic (FLOW-12, ENG-07) | 0 |
| 9 | 186-213 | `globalThis.__raterKit` object literal | essential | public surface consumed by the panel and tests | 0 |
| 10 | 214 | closing of IIFE | essential | structure | 0 |

Total removable (raw): 2 of 214. Pinned by tests: no source-text regex targets this file; behaviour is tested through the bundle. Note that the `answer` and `tracedFill` trace toggles share a helper, so the estimate for rows 3 and 4 is net of that helper.

---

### `src/kit/adapter.js` — raw 459 lines, measured 362 code lines
Purpose: the carrier adapter hook, page busy and component checks, request watching, the wait (`settle`), and page names.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-9 | imports and JSDoc imports | essential | `oneLine`, `sleep`, `RATES_STALE`, `readPremium`, `kitTrace`, `isTracing` all used | 0 |
| 2 | 11-49 | `NO_ADAPTER` default hook table | essential | one default per adapter hook; required by `adapter()` merge (line 85-89) | 0 |
| 3 | 51-75 | `adapterHooks`, `setAdapterHooks` | essential | hooks passed to carrier `create()` | 0 |
| 4 | 77-111 | `adapter()`, `withAdapter`, `closestOwn` | essential | `withAdapter` and `closestOwn` have many callers in dom.js and cursor.js | 0 |
| 5 | 113-125 | `fieldRef`, `dataName` | duplicated | two one-line wrappers over `globalThis.__raterFieldKey` (lines 118 and 125) with the same `?.` chain shape; a factory would save no lines | 0 |
| 6 | 127-168 | `pageBusy`, `UNDEFINED_MS`, `partsUndefined` | essential | busy mask and undefined components (wait holds) | 0 |
| 7 | 170-213 | request watching: `requestWatch`, `recentRequests`, `isBeat`, `isOwnRequest` | essential | heartbeat classifier (poll) with documented limits (lines 186-193) | 0 |
| 8 | 215-247 | `isKnownBeat`, `recordRequests` | essential | synchronous fallback for undelivered entries (line 262-270) | 0 |
| 9 | 249-287 | `requestSentSince`, `watchRequests` | essential | used by cursor.js continue refusal check (line 2673) | 0 |
| 10 | 289-310 | `stopWaitsWhen`, `waitsStopped`, `pause` | essential | stop ends every wait within 60 ms (WAKE_MS) | 0 |
| 11 | 312-334 | wait tally: `waitTally`, `tallyWaits`, `waitsTallied` | essential | per-kind wait counts for the usage log (REC-09) | 0 |
| 12 | 336-405 | `quietFrom`, `noteOwnAction`, `settle` head and `told` | essential | quiet-window carry-over (speed review, 2026-11-09) | 0 |
| 13 | 406-429 | `settle` body: `held`, loop, `finally` watch handover | essential | same as above; `watching` handover is what `since` relies on | 0 |
| 14 | 431-458 | `pageAt`, `currentPage`, `ratesStale`, `premiumReady` | essential | the `replace(/\/(?:[0-9a-f]{8}-...)/gi, '/:id')` page-key regex is also in recorder.js:444 and trace.js:218, which are separate worlds | 0 |

Total removable (raw): 0 of 459. Pinned by tests: no source-text pins found for this file (its only source read in tests is plan-hooks' doesNotMatch over all src/kit files). No duplicate removable inside the file: the `fieldRef`/`dataName` pair is already minimal.

---

### `src/kit/apply.js` — raw 313 lines, measured 344 code lines
Purpose: writes one plan step into a control (driver registry, option pick, text/checkbox), and the agreement check; plus the locator wiring.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-14 | header and imports | essential | all imports used (`unitFormsOf` at line 88, `createAddressDriver`, `createSelect2Drivers`, guard names) | 0 |
| 2 | 16-38 | exported Maps/WeakSets and timing constants (WAIT_MS .. RESET_QUIET_MS) | essential | constants read by cursor.js and tests | 0 |
| 3 | 40-65 | `noMatch`, `summaryAccepted` | essential | used by cursor.js (`summaryAccepted`, line 1257) and drivers | 0 |
| 4 | 67-93 | `createLocator({...})` call and destructure | essential | wiring of locator.js exports | 0 |
| 5 | 95-113 | `setAdapterHooks`, `callerStop`, `driverKit`, `drivers` | essential | driver order is behaviour | 0 |
| 6 | 115-150 | `apply()`: halt check, typing wait, focus restore | essential | ENG-18 typing wait, CodeRabbit #435 focus fix | 0 |
| 7 | 152-154 | TYPING_WAIT_MS, TYPING_POLL_MS | essential | constants | 0 |
| 8 | 156-210 | `write()`: multi-select pick (166-176), text, checkbox, option list | duplicated | the two `new Event('input'/'change')` dispatch pairs (172-173) repeat dom.js `setNativeValue` (479-480); a shared `fireChange(el)` helper would save one line here and cost about as much in dom.js | 0 |
| 9 | 212-262 | `agreesWith()` branches: checkbox, text (zip, money, mask), multi-select, choice | essential | each branch is distinct behaviour (zip, money, mask cases tested) | 0 |
| 10 | 264-284 | `exceedsTarget()` | essential | `replace: 'lower'` rule (cursor.js line 1060) | 0 |
| 11 | 286-313 | `looseMatch()`, `looseNote` | essential | maintainer decision 2026-11-07 (documented) | 0 |

Total removable (raw): 0 of 313. Pinned by tests: none found. Clones reported by clones-norm50 are in other files: apply 168-171 ~ src/kit/drivers/select2.js 157-160, and apply 197-203 ~ select2.js 174-180. Those are select2 driver duplicates in a file outside this scope.

---

### `src/kit/dom.js` — raw 625 lines, measured 625 code lines
Purpose: DOM traversal and control harvesting, labels, groups, stable keys, native value writes, step detection, and the receipt fingerprint.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-6 | imports | essential | all used | 0 |
| 2 | 37-42 | SKIP_INPUT_TYPES, ADDRESS_SEARCH, REVIEW_LISTS, VEHICLE_LABEL, CONTROL_SELECTOR | essential | constants used here and in cursor.js (`REVIEW_LISTS`) | 0 |
| 3 | 44-63 | `drawnParent`, `shadowOf` | duplicated | `shadowOf` body is the same as recorder.js:84-88 (separate isolated world, cannot import); if a build bundled recorder.js, one copy would go | 0 (the removable copy is in recorder.js, see that section) |
| 4 | 65-91 | `deepQueryAll`, `radioHost` | essential | used by collectControls and kit | 0 |
| 5 | 93-121 | `slotText`, `buttonText` | duplicated | `slotText` is the same as recorder.js:110-116 (separate world); `buttonText` is a narrower version of recorder.js:711-713 | 0 (copy in recorder.js) |
| 6 | 123-163 | `hostDisabled`, `isVisible`, `textOutsideControls` | essential | used by collectControls, labelFor, legendWords | 0 |
| 7 | 165-176 | `countControls`, `byId`, `withoutCalendar` | essential | used by labelFor and collectControls | 0 |
| 8 | 178-208 | `labelFor` | essential | label cascade with GEICO markup and tooltip rules | 0 |
| 9 | 210-236 | `legendHolder`, `ownTooltipTag`, `legendWords` | essential | design-system legend (W43-46) | 0 |
| 10 | 238-267 | `radioGroupLabel` | essential | fallback chain, documented per rule | 0 |
| 11 | 269-291 | `isRequired`, `sectionOf`, `fieldKey` | essential | field key is the stable identity used everywhere | 0 |
| 12 | 293-307 | `safeMatches`, `shownControl`, `otherStep`, hidden-ok state | essential | used by cursor.js and locator.js | 0 |
| 13 | 309-391 | `controlReads`, `hiddenOf`, `collectControls` | essential | harvest, row and vehicle assignment | 0 |
| 14 | 393-423 | `hiddenKeys`, `keyIndex`, `controlOf` | essential | key index cache per control list | 0 |
| 15 | 425-466 | `optionsOf`, `describe`, `optionOn`, `textValue`, `hasValue`, `selectedText`, `invalidControl` | essential | option and value reads | 0 |
| 16 | 468-483 | `shownNow`, `setNativeValue` | duplicated | lines 479-480 dispatch `input` and `change`, as apply.js:172-173 does; a shared helper would cost its own lines | 0 |
| 17 | 485-513 | `textFor`, `hasOptions`, `cssPath` | essential | used by apply and drivers | 0 |
| 18 | 515-565 | `rated`, `stepBars`, `barStep`, `stepKey`, `stepIs` | essential | step detection; recorder.js:445-469 re-implements the bar read (separate world) | 0 |
| 19 | 567-591 | `knownStopSteps`, `addStopSteps`, `stopStepOn` | essential | stop-step rule | 0 |
| 20 | 593-625 | `receipt` (cyrb53), `signature` | essential | receipt for "Looks right" approval | 0 |

Total removable (raw): 0 of 625. Pinned by tests: no source-text pins. The `setNativeValue` pair and `shadowOf`/`slotText` copies are the shared-helper candidates; the removable side is recorder.js.

---

### `src/kit/locator.js` — raw 580 lines, measured 583 code lines
Purpose: assigns plan steps to page controls (`assign`), picks an option (`matchHow`), and the per-vehicle row matching.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-7 | header comment | essential | comment only | 0 |
| 2 | 9-26 | `ruleRegex` compiled-regex cache | essential | ENG-16 cache with cap | 0 |
| 3 | 28-37 | `createLocator` head, kind sets (TEXT/TYPED/CHOICE steps) | essential | step kind classes | 0 |
| 4 | 39-58 | comment block describing assign rules | essential | comments only | 0 |
| 5 | 59-268 | `assign()`: rules, pairs, held forms, extra rows, label fallbacks, renamed, onlyIf | essential | main pairing; every block is a documented rule with a test | 0 |
| 6 | 270-292 | `unitNoun`, `heldFormNote`, `idText`, `unitName`, `witnessName` | essential | held-unit messages | 0 |
| 7 | 293-316 | `witnessRow`, `rowWitnessOf` | essential | VIN witness rows (AmWINS) | 0 |
| 8 | 318-326 | `vehicleRow` with its own `score` (line 322) | duplicated | the same whole-word hint score is written inline at 349-350 (matchedVehicleRow), 365 (tiedVehicleRows) and 389 (namedRow); one module-level `vehicleScore(row, hint)` replaces three `score` lines | 2 (the three removed copies, minus the one helper line added) |
| 9 | 328-352 | `matchedVehicleRow` (its `rivalsFor` at 333) | duplicated | `rivalsFor` at 333 and 358 are the same one-line arrow; hoisting it to one definition saves one line | 1 |
| 10 | 354-379 | `tiedVehicleRows` (its `rivalsFor` at 358) | essential | the tie logic; only the duplicated `rivalsFor` line counted above | 0 |
| 11 | 381-393 | `unmatchedRowNote`, `namedRow` | essential | per-unit caption rules (GEICO 2026-10-28) | 0 |
| 12 | 395-408 | `moneyTokens` | essential | dollar matching | 0 |
| 13 | 410-424 | `candidates`, `beginsWith`, `hasWords` | essential | option matching | 0 |
| 14 | 426-449 | `businessNameKey`, `companyKey`, `uniqueBusinessNames` | essential | registered name matching (`companyKey` tested as documented) | 0 |
| 15 | 451-473 | `standIn`, `usableOptions`, `offersLimit` | essential | stand-in and placeholder rules | 0 |
| 16 | 475-481 | `holdingCondition` | essential | onlyIf rule (TNI 2026-10-26) | 0 |
| 17 | 483-575 | `matchHow()`: pick-not, selected, first, matchName, matchStart, exact, amount, band, prefix, contains | essential | ordered matching; order is behaviour | 0 |
| 18 | 577-580 | `matchOption` and the return object | essential | exports | 0 |

Total removable (raw): 3 of 580. Pinned by tests: no source-text regex pins. (Behaviour is tested through pagekit.test.mjs.) The `uniqueBusinessNames` and `usableOptions` dedupe loops look similar but `usableOptions` also drops stand-ins, so a shared helper would save almost nothing; not counted.

---

### `src/kit/cursor.js` — raw 2698 lines, measured 3351 code lines
Purpose: the multi-round fill engine: rounds and cursor, answer passes, helper clicks and their verification, the end-of-fill reconcile, and Continue.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-40 | header, imports (about 35 imported names), `getRunning` | essential | all imports are used; `getRunning` used by capture.js:152 | 0 |
| 2 | 43-63 | `running`, `stoppedRuns`, `settledAt`, `topPageNow`, `stopWaitsWhen` setup | essential | fill state | 0 |
| 3 | 66-93 | `progress()` | essential | live list rows and items (LIVE-01, LIVE-08) | 0 |
| 4 | 94-108 | `stop()` and `stopRun()` | duplicated | both set `stoppedRuns` when the run is not the current one and call `running.halt(STOP_HALT)`; one shared body could serve both | 2 |
| 5 | 113-118 | `resolveItems()` | essential | exported, used by line 2686 | 0 |
| 6 | 121-255 | JSDoc on `fill` options and `RunState`/`RoundState` typedefs | essential | comments only | 0 |
| 7 | 256-272 | `fill()` head: takeover of an earlier fill | essential | UX-03 | 0 |
| 8 | 273-342 | state setup: skip keys, scoped keys, `skipWhere`, `actions`, `state.clicked` and maps | essential | documented skip rules (GEICO) | 0 |
| 9 | 344-412 | more state: unoffered, substituted, keepWait, unitHeld, waitingSince, `mayWait`, quiet, `countAjax` | essential | state per fill | 0 |
| 10 | 413-449 | stop-page, stop-step, `serverBacked`, halt and lag state | essential | stop checks | 0 |
| 11 | 450-512 | `halt`, `stalled`, `changedSinceFilled`, `sameUnit`, `needsOf`, `dependentsOf`, `holdDependent`, `holdUnit` | essential | needs-you holds (W43-31, Duck Creek) | 0 |
| 12 | 513-544 | `thisFill` object, `phase`, budget timer, `releaseEditGuard` | essential | `phase` lines are pinned (see pins) | 0 |
| 13 | 545-567 | settle at start: `phase('reading')` and `settle` call | essential | pinned by pagekit.test.mjs:10358 (frozen) | 0 |
| 14 | 568-616 | restart-on-frame, `hasSteps`, `onPremiumPage`, `snapshotPremium` | essential | premium snapshot logic (#584, #585) | 0 |
| 15 | 617-672 | `agentPressed` guard, `notePress`, `identityDiffers`, `identityAfterAnswer` | essential | agent press and identity rules (CodeRabbit #435) | 0 |
| 16 | 673-690 | `setFillUnits`, `answeredLists`, `makePager`, `closable`, `redrawRetried` | essential | units and pager | 0 |
| 17 | 691-740 | round loop head: step checks, form unit mismatch, `controls`, lag bound | essential | round cursor | 0 |
| 18 | 741-800 | unit form binding, `renamed` and `unmatched` maps, invalid-control retries | essential | W43-38, retryOnce | 0 |
| 19 | 801-857 | `keptDiffers`, `keepDiffering`, `judgeControls` (judgment up to the cursor) | essential | "Judged at the cursor" invariant | 0 |
| 20 | 858-882 | changed-since-filled loop and `judged()` wrapper | essential | answers the page changed | 0 |
| 21 | 883-903 | helper-next branch: verify, settle, continue | essential | Verify DOT and Lookup VIN | 0 |
| 22 | 904-937 | `pairs` setup, sort by place, round cursor variables | essential | rule order rules (batch vs one-at-a-time) | 0 |
| 23 | 938-1405 | `answerPasses()`: per-pair judgment, keep, hold, replace, apply, settle, outcomes; two passes | boilerplate | 12 two-line pairs of `state.report.X.push({...})` followed by `state.handled.set(step.id, { status, note })` (e.g. 975-976, 994-995, 1007-1008, 1026-1027, 1118-1119, 1122-1123, 1126-1127, 1130-1131, 1139-1140, 1324-1325, 1346-1347, 1381-1383); a shared `noteItem(list, item, status, note)` removes one line per pair, about 6 net of its own body | 6 |
| 24 | 1406-1439 | end of round judgment and pager turn | essential | pager (`unitGroups.next`), pinned behaviour of the cursor | 0 |
| 25 | 1440-1498 | load-due wait, no-change exits, the post-answer quiet wait (`quietDue`) and `retryRedrawn` | essential | documented waits | 0 |
| 26 | 1499-1563 | helper result waits: loads, `revealed`/page/appears, `rates` premium wait | essential | `phase('premium')` at 1552-1553 is pinned | 0 |
| 27 | 1564-1578 | verify and step/page checks after the helper | essential | flow | 0 |
| 28 | 1579-1584 | end of rounds: agent Next check | essential | flow | 0 |
| 29 | 1586-1687 | `revealedNow`, `verifyAction`, `resultShown`, `controlSnapshot` | duplicated | `controlSnapshot` (1686) is the same expression as `snap` (1204-1206); `snap` can be removed and `controlSnapshot` used directly, and its inline `x.kind === 'text' ? x.el.value : selectedText(x)` can call `answerShown` (1728) | 1 |
| 30 | 1689-1737 | `unitNamedNow`, `givenForOtherUnit`, `answerPlaces`, `answerShown`, `sameShown` | essential | W43-38, unit names | 0 |
| 31 | 1739-1793 | `answersNow`, trace start/read/end of a helper | essential | recalc trace (W43-44) | 0 |
| 32 | 1795-1906 | `keptChanged`, `visibleErrors`, `answersKept` | boilerplate | the `state.report.failed.push({ label: a.label ?? 'Recalculate', path: null, name: a.label ?? a.action, key: null, q: null, controlKind: null, ... })` head appears at 1836, 1845 and 1903; with 1607, 1656 and 1664 that is five sites; a shared `actionItem(a, fields)` saves one line at each two-line site | 1 |
| 33 | 1911-1959 | `watchKept`, `substitute` (orMost) | essential | W43-32 | 0 |
| 34 | 1963-2033 | `actionHere`, `holdOpen`, `sectionClosedOn`, `settledItem`, `answered`, `leftForAgent`, `firstOpen` | essential | documented holds | 0 |
| 35 | 2038-2052 | `streamItems`: place map at 2039-2044 and the list | duplicated | the place map built here (`at` map from controls, keys `key|label` and `key`) is the same as the one at 2495-2500 in `finishFill`; one `placeIndex(controls)` helper replaces both | 5 (net of the helper's definition) |
| 36 | 2054-2084 | `offPage`, `rowCheck`, `liveOn` | essential | "Only what is on the page" invariant | 0 |
| 37 | 2096-2158 | `reconcile()` with the `answer` and `live` closures | essential | reconcile rules; the duplicated `const ruled ... controlOf(...)` lines (2106-2107, 2133-2134) would save no raw lines in a helper, so not counted | 0 |
| 38 | 2163-2180 | `retryRedrawn` | essential | GEICO 2026-10-28 | 0 |
| 39 | 2182-2327 | `clickNextAction()`: holds, opener menu, nudge, waits, click; `holdCovered` at 2192-2195, blocked push at 2277-2278, `actions.push` at 2221-2222 and 2283-2284 | duplicated | `blocked.push(id)` + `report.blocked.push({...})` pair at 2193-2194 and 2277-2278, and `clicked.add` + `report.actions.push({ alreadyShown: true })` at 2221-2222 and 2283-2284 (and 2475-2476 in finishFill) follow one pattern; one `block(a, why, extra)` and one `markShown(id, text)` helper | 2 |
| 40 | 2329-2360 | `finishFill` head: unwitnessed units, `pager` missing, extra rows | essential | unit checks | 0 |
| 41 | 2361-2439 | extra rows, emptyNote, refill and waiting items, unknown/renamed filter, labels, choices, leftRequired, offer pending | essential | report bookkeeping | 0 |
| 42 | 2440-2477 | helper menus and missing helpers, `doneByPage` | essential | `doneByPage` is the rule for helpers the page finished | 0 |
| 43 | 2478-2494 | blocked de-dupe, covered helpers, reconcile call | essential | flow | 0 |
| 44 | 2495-2506 | `placeOf` map for item order | duplicated | same map as 2039-2044 (row 35) | counted in row 35 |
| 45 | 2507-2553 | blockers list, `pageChanged`, `notDrawn`, `listed`/`unlisted` | essential | Continue rules (ENG-01) | 0 |
| 46 | 2554-2685 | Continue: quiet wait, reconcile, changed answers, identity, `drawn`, press, repeat guard | essential | pinned by pagekit.test.mjs:10360 (`phase(hold && ...)` at 2564-2565) | 0 |
| 47 | 2686-2698 | `resolveItems`, return, `finally` cleanup | essential | cleanup | 0 |

Not in the table: `delete state.report.premium;` appears 28 times in this file, most inline; a `dropPremium()` helper saves about 5 net lines where the statement stands alone on its line. Those lines sit in rows 14, 23, 26, 27 and 32, so the 5 is an estimate across them and is counted in the total below.

Total removable (raw): 22 of 2698 (duplicated 10: rows 4, 29, 35, 39; boilerplate 12: row 23 note pairs 6, `dropPremium` 5, row 32 `actionItem` 1). All estimates are net of the helper's own lines. Pinned by tests: pagekit.test.mjs:25 reads this file as `CURSOR_SOURCE`; the frozen lines are 92 (`phase: running.phase ?? null, itemsAt:`), 545-558 (start settle block with `phase('reading')`), 694-695 (`report.rounds = round + 1;` then `phase(null);`), 1507 (`if (thisRound.helperClicked) phase('helper', ...)`), 1552-1553 (`phase('premium')`, `const until = Date.now() + LOAD_MS;`), 2564-2565 (`phase(hold && confirmed == null ? ...)` then `if (serverBacked) await settle`). Also pagekit.test.mjs:4436 requires every line containing `pressButton(`, `adapter().reselect(widget` or `setNativeValue(pair.control` to have `thisFill.timeUp()` within the 14 lines above it: lines 1431, 1827, 2240-2241, 2296, 2321, 2640 (pressButton, reselect, setNativeValue). Any edit near those lines must keep that window.

---

### `src/content/recorder.js` — raw 800 lines, measured 873 code lines
Purpose: the usage recorder injected into rater pages (isolated world): it snapshots fields every 1.5 s and reports changes, page switches and agent clicks to the side panel.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-17 | header comment | essential | comment only | 0 |
| 2 | 18-41 | version guard, reuse of an older recorder, `inherited` edits, `dispose` | essential | VERSION (line 19) is pinned, see below | 0 |
| 3 | 43-49 | `generation`, `isCurrent` | essential | stale-recorder guard | 0 |
| 4 | 51-58 | SKIP_TYPES, ADDRESS_SEARCH, TICK_MS, `oneLine`, `squash` | duplicated | SKIP_TYPES equals dom.js:37 content; ADDRESS_SEARCH equals dom.js:38; `oneLine` and `squash` equal text.js helpers. Recorder is a classic script with no imports (test/trace.test.mjs runs it in a vm), so these cannot be shared without a build step | 0 now (about 6 raw lines if a build injected shared modules) |
| 5 | 60-67 | `shared`, `own`, `withOwn`, `closestOwn`, `humanize` | duplicated | `withOwn` and `closestOwn` mirror adapter.js:100-111; `humanize` mirrors text.js. Same isolated-world constraint | 0 now (about 4 raw lines in a build) |
| 6 | 69-88 | `deepAll`, `shadowOf` | duplicated | `shadowOf` (84-88) is the same body as dom.js:59-63; `deepAll` mirrors dom.js `deepQueryAll` (72-79) | 0 now (about 19 raw lines in a build) |
| 7 | 90-124 | `eventTarget`, `radioHost`, `radioOn`, `slotText`, `optionRadio` | duplicated | `radioHost` (98-103) mirrors dom.js:86-91; `slotText` (110-116) mirrors dom.js:100-106 | 0 now (about 13 raw lines in a build) |
| 8 | 126-170 | trusted state, `errors`, `tellErrors`, `report`, `guarded`, `listen`, `isControl` | essential | error reporting (LEARN-10) | 0 |
| 9 | 176-225 | `controlForEvent` (select2, ExtJS, popup, label routes) | essential | event-to-control routes | 0 |
| 10 | 227-269 | gesture tracking, `sameGroup`, `gestureOn` | essential | agent-vs-fill rule | 0 |
| 11 | 271-322 | `oneControlState`, `isDiscreteControl`, `trustedValue` | essential | trusted change path | 0 |
| 12 | 324-352 | `questionId`, `fieldKey`, `isVisible`, `textBefore` | essential | question naming; `isVisible` (338) mirrors dom.js:139-143 (1 line) | 0 |
| 13 | 354-400 | `captionOf`, `legendFor`, `dataName`, `refName`, `labelFor`, `isCombo`, `isDate` | duplicated | `dataName` (370-372) and `refName` mirror adapter.js:118-125 | 0 now (about 6 raw lines in a build) |
| 14 | 402-439 | `snapshot()` | essential | the per-poll read | 0 |
| 15 | 441-469 | `pageKey`, `stepKey` (step bar and heading read) | duplicated | `pageKey` (444) repeats the page-key regex in adapter.js:436 and trace.js:218. `stepKey` (456-469) repeats the bar read in dom.js:537-554 | 0 now (about 9 raw lines in a build) |
| 16 | 471-492 | `messages`, `unitForms`, `unitLists` | essential | messages and unit forms | 0 |
| 17 | 494-550 | state, `shownLists`, `shownStep`, `send`, `keepUnheard`, `sendUnheard` | essential | agent edits the panel did not take | 0 |
| 18 | 552-569 | `changedFields` | duplicated | the change object literal at 564-565 is the same as the one at 691 in `resume` | 0 (a helper costs more lines than it saves) |
| 19 | 571-698 | `flushTrusted`, `tick`, `pageChanged`, `rebaseline`, `resume` | essential | poll and resume rules | 0 |
| 20 | 700-724 | agent click listener, `buttonText` | duplicated | `buttonText` (711-713) is a narrower copy of dom.js:113-121 | 0 now (about 3 raw lines in a build) |
| 21 | 726-748 | timer, `cancelResume`, `onMessage` | essential | pause/resume protocol (W51-02) | 0 |
| 22 | 750-800 | `dispose`, `describe`, `choiceText`, api object, first page_view | essential | read API used by trace.js | 0 |

Total removable (raw): 0 of 800 now. Duplicated with kit helpers (not counted, blocked by the injection rule): about 50 raw lines in rows 4-7, 13, 15, 20 if recorder.js were built from shared modules the way scripts/lib/kit.mjs builds pagekit. Pinned by tests: VERSION at line 19 is read by test/trace.test.mjs:144 (`RECORDER.match(/const VERSION = (\d+);/)`); recorder.js source is also read by test/recorder.test.mjs, test/geico-pa-adapter.test.mjs, test/progressive-pa-adapter.test.mjs and test/sidepanel-safety.test.mjs:13407 (I did not verify each assertion, so treat other line text as possibly pinned).

---

### `src/content/trace.js` — raw 526 lines, measured 759 code lines
Purpose: the developer-recording trace (watches only; clicks, typing and DOM changes, with the kit's own timeline events).

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-17 | header comment and JSDoc import | essential | comment only | 0 |
| 2 | 18-26 | IIFE, version guard, recorder check | essential | VERSION at line 19 is pinned (trace.test.mjs:144) | 0 |
| 3 | 28-49 | `round`, `when`, BATCH_MS, MAX_BUFFER, ORPHAN_MS, state, `listen` | essential | timing on the page clock | 0 |
| 4 | 51-78 | `push`, `flush` (with retry and drop accounting) | essential | buffer and dropped count | 0 |
| 5 | 80-123 | `num`, `viewport`, `scroll`, `box`, `fieldBox`, `isPassword`, `targetOf`, `about` | essential | event target naming | 0 |
| 6 | 125-137 | gesture map, pointer and click listeners | boilerplate | `const target = targetOf(e); if (target.password) return;` repeated in each listener | 0 (see row 7) |
| 7 | 139-172 | key, input/change, focus listeners | boilerplate | the same `targetOf` then password/control check at 141-142, 152-153 and 168-169 (2-line pairs); a `controlTarget(e)` helper returning null for password or non-control saves one line each and costs about as much | 1 (net) |
| 8 | 174-210 | scroll, visibility, pageshow/pagehide, paste/drop, resize | essential | page-level events | 0 |
| 9 | 212-256 | step, `fresh` load, `page`/`load` events, `stepNow` | essential | load timing (REC-03) | 0 |
| 10 | 258-330 | DOM burst tracking: `burst`, `endBurst`, `changeNow` | essential | REC-19 | 0 |
| 11 | 331-425 | shadow root scan: `watchedRoots`, `lookForShadows`, `lateRoots`, MutationObserver | essential | GEICO shadow roots | 0 |
| 12 | 427-444 | `recordRequests` (page fetch and XHR) | essential | REC-20 | 0 |
| 13 | 446-495 | `kitSaid()` whitelist and `rater-trace` listener | essential | only documented fields kept (PR #257/#258) | 0 |
| 14 | 462-463 | `nums` and `yesNo` one-line helpers | over-engineered | near-identical `Object.fromEntries` filters; a single `pick(from, keys, test)` is the same length | 0 |
| 15 | 497-526 | `onMessage` stop, `dispose`, `api` | essential | stop and cleanup | 0 |

Total removable (raw): 1 of 526. Pinned by tests: VERSION at line 19 (test/trace.test.mjs:144). WAITS_FOR set on line 453 is read by test/trace.test.mjs:490 (`TRACE.match(/WAITS_FOR = new Set\(\[([^\]]*)\]\)/)`), so that line text must keep its form.

---

## Summary by category (raw code lines, removable now)

| file | raw lines | removable now | duplicated | boilerplate | dead | over-engineered |
|------|-----------|---------------|------------|-------------|------|-----------------|
| src/kit/pagekit.js | 214 | 2 | 1 | 1 | 0 | 0 |
| src/kit/adapter.js | 459 | 0 | 0 | 0 | 0 | 0 |
| src/kit/apply.js | 313 | 0 | 0 | 0 | 0 | 0 |
| src/kit/dom.js | 625 | 0 | 0 | 0 | 0 | 0 |
| src/kit/locator.js | 580 | 3 | 3 | 0 | 0 | 0 |
| src/kit/cursor.js | 2698 | 22 | 10 | 12 | 0 | 0 |
| src/content/recorder.js | 800 | 0 | 0 | 0 | 0 | 0 |
| src/content/trace.js | 526 | 1 | 0 | 1 | 0 | 0 |
| **total** | **6215** | **28** | **14** | **14** | **0** | **0** |

The recorder.js duplication with kit helpers (about 50 raw lines) is blocked by the injection rule and is excluded from every total above.
