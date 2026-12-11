# Inventory E: side panel files (read-only scan, no repository edits)

Measure: R = `wc -l` raw lines; M = measured formatted code lines from measure-files.csv. M is Prettier-formatted, so for CSS and HTML it is far above R (sidepanel.css: R 983, M 4278). Removable counts are raw code lines (no comments or blanks). Counts are estimates from reading the files; they are gross of the helpers that shared-helper rows would add (about 15 lines in total, see the summary).

Totals: 18 files, R = 6860, M = 11740. Estimated removable: 89 raw lines (about 1.3% of R). Excluded from the count: about 150 CSS lines that repeat a declaration block of an earlier rule but need a cascade review before merging.

---

### `sidepanel/panel/record.js` — raw 567 lines, measured 644 code lines
Purpose: draws the client record (header, checks, client-details drawer, pickers) and applies the agent's intake edits.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-25 | imports, header comment | essential | every import used (checked with a usage scan) | 0 |
| 2 | 26-82 | render, showScreen (pinned, vm) | essential | render/showScreen pinned vm-extracted | 0 |
| 3 | 84-143 | closeSettings, openSettings, openKeyForm, setView, setChecksAll, setAllAnswers, decideLater | essential | named in test/sidepanel-safety | 0 |
| 4 | 145-215 | checkShown, firstView, setFilter, renderWarnings | essential | checkShown carries TNI 2026-10-27 decision (not dedupable) | 0 |
| 5 | 217-238 | toggleDone, openFlags | essential | pinned | 0 |
| 6 | 240-348 | renderSections, showEmpty, fieldSaid, fieldRow | essential | pinned (renderSections vm) | 0 |
| 7 | 350-372 | restoreNoNumber, restoreField | essential | restoreNoNumber vm-pinned | 0 |
| 8 | 374-399 | changedFromRead, followChecks | essential | exported, named in tests | 0 |
| 9 | 401-463 | agentEdit: the NTL follow-up conditions at 458-461 repeat editChecks in intake.js:287-292 | duplicated | intake.js:289-290 has the same `['coverage.ntl', 'coverage.autoLiability']` and `['coverage.ntl','coverage.cargo','coverage.autoLiability']` tests; shared form: one `ntlEdit(intake, path)` in assistant.js, called from both | 1 |
| 10 | 465-487 | jumpTo | over-engineered | lines 471-473 and 477-478 repeat `$('sections').querySelector(...)` twice; a local `const find = (sel) => ...` inside jumpTo (no new module helper, vm-safe) | 2 |
| 11 | 489-521 | unitListsHere, renderPickers | essential | unitListsHere vm-pinned | 0 |
| 12 | 523-565 | pickUnit, releaseDiscardedForms, releaseUnitForms | essential | pinned | 0 |
| 13 | 566-567 | export list | essential | every export named in tests | 0 |

Total removable (raw): 3 of 567. Pinned by tests: render, showScreen, openSettings, jumpTo, agentEdit, renderSections, renderWarnings and most others are vm-extracted by name (test/sidepanel-safety); only their internals may change.

---

### `sidepanel/panel/settings-view.jsx` — raw 302 lines, measured 621 code lines
Purpose: draws Settings in React (switches, AI card, usage log, Advanced, developer recording).
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-24 | header comment, imports | essential | all imports used | 0 |
| 2 | 31-43 | Check (checkbox bound by id) | duplicated | effect at 36-41 is the same add/removeEventListener('change') pattern as TextBox 49-54 and checks-view.jsx:25-30 (CheckField); shared form: `useChangeEvent(ref, onChange)` hook | 3 |
| 3 | 47-56 | TextBox | duplicated | see row 2 | (counted in row 2) |
| 4 | 61-69 | SwitchRow | essential | used 6 times | 0 |
| 5 | 75-105 | Assistant card (AI switches, key form) | essential | aiOn/aiAuto/aiNames/keyEdit wired | 0 |
| 6 | 109-130 | DevRecording card | essential | devrec buttons | 0 |
| 7 | 137-192 | Settings body: You, Filling, defaults mount, usage card | essential | ids are read by the panel by id | 0 |
| 8 | 199-245 | Advanced fold: test-run, server, capture, clear-log confirm | essential | locked/readOnly rules (SRV-16) | 0 |
| 9 | 255-287 | RecordingLine, DevRecordingPill | essential | REC-17 | 0 |
| 10 | 290-300 | mountSettings, mountRecordingLine: `createRoot` + `flushSync(() => root.render(...))` | boilerplate | same two lines as checks-view.jsx:231-240; shared `mountInto(host, element)` in panel-root.jsx | 2 |
| 11 | 302 | export | essential | | 0 |

Total removable (raw): 5 of 302. Pinned by tests: mountSettings, Settings, RecordingLine exported; Testing Library tests in test/panel read the ids (`#auto-pages`, `#ai-on`, etc.).

---

### `sidepanel/panel/pdf-view.js` — raw 499 lines, measured 538 code lines
Purpose: shows the intake PDF in the panel (keep, draw, zoom, pan, page) and the new-quote and clear-client flows.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-19 | imports | essential | every import used (fillEvents and knownStep are used via spread at lines 340-342) | 0 |
| 2 | 23-36 | PDF_KEY, PDF_KEEP_MAX, zoom constants | essential | PDF_ZOOMS, PDF_OPEN_ZOOM, PDF_FOCUS_ZOOM named in tests | 0 |
| 3 | 38-46 | pdfAvailable, pdfPageSaid | essential | | 0 |
| 4 | 48-60 | keepPdf (base64 encode loop) | essential | | 0 |
| 5 | 62-68 | forgetPdf: `state.pdfDoc?.doc.then(...).catch(...)` also at line 50 | duplicated | same one-line destroy in keepPdf:50; a shared destroy helper would add as many lines as it saves | 0 |
| 6 | 70-78 | intakePdfBytes: base64 decode loop (lines 74-76) | over-engineered | `Uint8Array.from(atob(kept), (c) => c.charCodeAt(0))` replaces the 3-line loop; intakePdfBytes is not vm-pinned | 3 |
| 7 | 80-88 | intakePdfDocument | essential | | 0 |
| 8 | 90-113 | openPdf | essential | | 0 |
| 9 | 115-131 | openDetails, closeDetails | essential | | 0 |
| 10 | 133-140 | closePdf (vm-pinned) | essential | | 0 |
| 11 | 142-226 | drawPdf, focusPdfMark | essential | drawPdf vm-pinned, 66 lines | 0 |
| 12 | 228-310 | pdfControls, pdfZoom, pdfPan, pdfPage | essential | | 0 |
| 13 | 312-351 | openPdfInTab, noteStep | essential | noteStep vm-pinned | 0 |
| 14 | 353-368 | workSaid, askFile | essential | | 0 |
| 15 | 370-427 | newQuote: `state.resetDepth = ...; state.resetting = true; try/finally { resetDepth -= 1; resetting = resetDepth > 0 }` (383-384, 423-425) | duplicated | identical pattern in clearClient (438-439, 494-495, pdf-view.js) and intake.js:60-61, 165-166 (loadFile); shared `withReset(fn)` in core.js | 4 |
| 16 | 429-432 | clientNote | essential | | 0 |
| 17 | 434-497 | clearClient: the reset pattern (438-439, 493-495) | duplicated | see row 15 | 2 |
| 18 | 499 | export list | essential | | 0 |

Total removable (raw): 9 of 499 (3 own, 6 with the shared reset helper). Pinned by tests: PDF_ZOOMS, PDF_OPEN_ZOOM, PDF_FOCUS_ZOOM, pdfAvailable, pdfPageSaid, openPdf, drawPdf, newQuote, clearClient, noteStep are named or vm-extracted (test/sidepanel-safety).

---

### `sidepanel/sidepanel.js` — raw 365 lines, measured 507 code lines
Purpose: wires the page's controls to the panel's parts and starts the panel (init).
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-49 | imports (45 lines, one per part) | essential | every import used (checked) | 0 |
| 2 | 51-58 | onViewCrash logger | essential | | 0 |
| 3 | 63-135 | wire: buttons, Settings mount, Change file, Clear and New quote | essential | wire is vm-pinned (238 lines) | 0 |
| 4 | 136-214 | wire: checks, details, summary, cards, board, review, feed, PDF sheet | essential | | 0 |
| 5 | 225-231 | Escape key list (overlayKey) | essential | | 0 |
| 6 | 232-240 | file input, drop zone; `for (const t of [document.body]) {` wrapper (lines 234 and 239) | over-engineered | a one-element loop; `document.body` used directly removes the loop and its closing brace | 2 |
| 7 | 242-266 | mountDock, mountScreen, commands listener | essential | | 0 |
| 8 | 268-275 | developer recording listeners | essential | | 0 |
| 9 | 277-297 | runtime, tabs, windows, permissions listeners: lines 286, 290, 292-293, 295-296 are six one-line `addListener(refreshTab)` calls | boilerplate | a loop over [chrome.tabs.onActivated, chrome.windows.onFocusChanged, chrome.tabs.onAttached, chrome.tabs.onDetached, chrome.permissions.onAdded, chrome.permissions.onRemoved] | 4 |
| 10 | 298-300 | pagehide, visibilitychange | essential | | 0 |
| 11 | 302-356 | init | essential | init vm-pinned (55 lines) | 0 |
| 12 | 358-365 | restoreHold, init() call | essential | restoreHold vm-pinned | 0 |

Total removable (raw): 6 of 365. Pinned by tests: wire and init are vm-extracted (test/sidepanel-safety); restoreHold is named in tests.

---

### `sidepanel/panel/usage.js` — raw 482 lines, measured 499 code lines
Purpose: records field changes, page views and agent clicks to the usage log; coalesces free-text edits; keeps the recorder in the tab.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-18 | imports | essential | all used (fieldChangeEvent and fillEvents are used through spread) | 0 |
| 2 | 20-54 | TEXT_SETTLE_MS, PendingTextChange typedef, pending vars | essential | TEXT_SETTLE_MS named in tests | 0 |
| 3 | 56-107 | isCoalescedText, formsKeyOf, samePendingText, shouldFlushBefore | essential | | 0 |
| 4 | 109-145 | flushPendingTextChanges, registerTextChangeFlush | essential | | 0 |
| 5 | 147-202 | logFieldChanges | essential | | 0 |
| 6 | 204-213 | samePage, pageOf | essential | pageOf used across panel | 0 |
| 7 | 215-268 | ensureRecorder, tellRecorder | essential | `typeof setTimeout` guards (232, 263) are kept on purpose: test sandboxes run these functions without setTimeout | 0 |
| 8 | 270-442 | onRecorderMessage (vm-pinned, 169 lines) | essential | every branch is a recorder event | 0 |
| 9 | 444-480 | agentHelperDone (vm-pinned) | essential | | 0 |
| 10 | 482 | export list | essential | | 0 |

Total removable (raw): 0 of 482. Pinned by tests: TEXT_SETTLE_MS, ensureRecorder, tellRecorder, onRecorderMessage, agentHelperDone and others are named or vm-extracted (test/sidepanel-safety). Nothing found that is dead or duplicated.

---

### `sidepanel/panel/guardian.js` — raw 580 lines, measured 464 code lines
Purpose: the quote check and intake notes triage (read-only advisory cards from the AI assistant).
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-38 | imports, constants (MAX_COLLECTED_ANSWERS, TRAP_WARNING_CODES, SUPERSEDED_NOTES_CODES), cleanText | essential | all exports referenced (grep); MAX_COLLECTED_ANSWERS is referenced only by tests/characterization | 0 |
| 2 | 40-155 | collectEnteredAnswers: the `frame.filled` loop (112-123) and the `frame.kept` loop (124-135) are the same 12 lines, differing only in `source` | duplicated | one loop `for (const [source, items] of [['filled', frame.filled], ['kept', frame.kept]])` over the same body | 11 |
| 3 | 157-177 | CATEGORY_HEADING, guardianFindingKey | essential | | 0 |
| 4 | 179-250 | guardianCardFromResult, guardianUnavailableCard: the `actions:` ternary (224-226 and 245-247) is the same expression; `role: undefined` (227, 248) | duplicated | shared `dismissActions(onDismiss)` helper: one line each instead of three; `role: undefined` removable only if no test uses toStrictEqual on cards (2 lines, conditional, not counted) | 1 |
| 5 | 252-285 | parseBusinessYearsFromLine: the `yearsBefore` and `yearsAfter` branches (272-282) differ only in regex and are identical in body | duplicated | loop over the two regexes, same range check: `for (const re of [...]) { const m = text.match(re); ... }` | 4 |
| 6 | 287-316 | needsYearsExtractionFallback, mergeTrapWarnings | essential | | 0 |
| 7 | 318-366 | resolvedBusinessYears, filterMatchingYearsWarnings | essential | | 0 |
| 8 | 368-384 | addErrorUsage: its `num` lambda (376) is the same as the one in runQuoteAudit (549) | duplicated | one module-level `nonNegative(v)`; the two inline lambdas go | 1 |
| 9 | 386-454 | triageNotes, triageDriverNames | essential | token merge is specific to the two paths | 0 |
| 10 | 456-580 | runQuoteAudit | essential | pinned by test/panel/guardian.test.jsx and tests/characterization/panel-guardian.test.mjs | 0 |

Total removable (raw): 17 of 580 (plus 2 conditional on the `role: undefined` check). Pinned by tests: every export is referenced by test/panel/guardian.test.jsx or tests/characterization/panel-guardian.test.mjs; keep names and signatures.

---

### `sidepanel/panel/intake.js` — raw 415 lines, measured 464 code lines
Purpose: loads an intake PDF, keeps the agent's corrections and checks, verifies the address, logs the profile.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-28 | imports | essential | all used | 0 |
| 2 | 30-170 | loadFile (vm-pinned, 138 lines): the `state.resetDepth` and `state.resetting` pattern (60-61, and the finally at 164-168) | duplicated | same as pdf-view.js:383-425; shared `withReset(fn)` in core.js | 4 |
| 3 | 172-183 | problemContext (vm-pinned) | essential | | 0 |
| 4 | 185-198 | logSettings | essential | | 0 |
| 5 | 200-223 | logProfile, profileLater, PROFILE_DELAY | essential | | 0 |
| 6 | 225-237 | markTestRun | essential | | 0 |
| 7 | 239-282 | restoreKeptWork | essential | | 0 |
| 8 | 284-292 | editChecks: `ntlAnswerEdited`, `ntlPrimaryEdited`, `ntlCargoEdited` on the same paths as agentEdit (record.js:456-461) | duplicated | shared `ntlEdit(intake, path)` in assistant.js (see record.js row 9) | 1 |
| 9 | 294-325 | keepKeptWork, keepWork, showLoadError, save | essential | | 0 |
| 10 | 327-330 | firstUnits | essential | exported, named in tests | 0 |
| 11 | 332-376 | PARSE_WARNING_CODES, applyVerifiedAddress | essential | | 0 |
| 12 | 378-415 | verifyIntakeAddress, export | essential | deps injection is used by tests | 0 |

Total removable (raw): 5 of 415. Pinned by tests: loadFile, problemContext, firstUnits and other exports (test/sidepanel-safety: loadFile vm-pinned).

---

### `sidepanel/usage-log.js` — raw 413 lines, measured 453 code lines
Purpose: the usage log on this computer: queue, settings, policy, upload to the server, export, clear.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-22 | imports, storage adapters (chrome or memory) | essential | | 0 |
| 2 | 24-46 | session, settings, saveSettings | essential | | 0 |
| 3 | 48-91 | MANAGED_SHAPES, managedSettings, settingsWithPolicy, agentInitials | essential | MANAGED_KEYS is test-only (tests/characterization/usage-log.test.mjs), must stay | 0 |
| 4 | 93-130 | installId, exclusive, taps (onLogged), beforeLogs | essential | | 0 |
| 5 | 132-199 | log, counts, count, logMark | essential | | 0 |
| 6 | 201-215 | exportLog: `createObjectURL`, anchor, `click`, `setTimeout` revoke (lines 207-212) | duplicated | same download in dev-recording.js:275-279, quote-summary.js:187-189 and fill.js:1670; shared `downloadBlob(blob, name)` helper | 3 |
| 7 | 217-241 | DEFAULT_SERVER, DEFAULT_TOKEN, serverConfig | essential | DEFAULT_TOKEN is test-only | 0 |
| 8 | 242-300 | REJECTED_KEY, BATCH, timedFetch, lastUpload, nextBatch, receiptFor, park, noteConfirmed | essential | | 0 |
| 9 | 302-384 | upload (the failed `uploadStatus` objects repeat 6 times; a helper saves no lines) | essential | | 0 |
| 10 | 386-413 | eventFate, clearLog | essential | | 0 |

Total removable (raw): 3 of 413 (shared download helper). Pinned by tests: the exports are used by panel files and tests/characterization/usage-log.test.mjs.

---

### `sidepanel/panel/dev-recording.js` — raw 310 lines, measured 407 code lines
Purpose: the developer recording (unpacked builds only): start, moments, notes, stop and save, unfinished recordings.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-23 | imports, header | essential | all used | 0 |
| 2 | 25-46 | devrecSaid, renderDevrec | essential | | 0 |
| 3 | 48-64 | copyUsage | essential | | 0 |
| 4 | 66-110 | takeMoment (vm-pinned), momentAfterRun | essential | | 0 |
| 5 | 112-124 | noteFollowed | essential | | 0 |
| 6 | 126-136 | recordedTabUpdated: the carrier's adapter line (132) and the file list (134) repeat usage.js:228-229 in ensureRecorder | duplicated | one `recorderFiles(carrier, trace)` in usage.js or core.js, used by both | 1 |
| 7 | 138-144 | recordedTabRemoved | essential | | 0 |
| 8 | 146-178 | startRecording (vm-pinned) | essential | | 0 |
| 9 | 180-220 | onTraceMessage, noteRecording, noteCaptured | essential | | 0 |
| 10 | 222-231 | toggleRecording | essential | | 0 |
| 11 | 233-253 | discardUnfinished | essential | | 0 |
| 12 | 255-286 | stopRecording, saveRecording: the download (275-279) | duplicated | shared `downloadBlob` (see exportLog) | 3 |
| 13 | 288-308 | renderUnfinished, recoverRecording | essential | | 0 |
| 14 | 310 | export list | essential | | 0 |

Total removable (raw): 4 of 310 (1 duplicated file list, 3 shared download helper). Pinned by tests: startRecording, takeMoment, onTraceMessage, stopRecording and others are vm-extracted or named in tests.

---

### `sidepanel/panel/report-view.jsx` — raw 228 lines, measured 400 code lines
Purpose: the report's answer and need rows in React.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-15 | header, imports | essential | all used | 0 |
| 2 | 17-38 | VIN_PATH, setJumpToPath, Tag, Note | essential | | 0 |
| 3 | 40-72 | Choices (buttons or select past six) | essential | | 0 |
| 4 | 74-117 | Head, AnswerBody | essential | | 0 |
| 5 | 119-143 | AnswerRow (memo; `v` prop is what memo compares: keep) | essential | | 0 |
| 6 | 145-206 | NeedRow: "Show on page" button at 179-180 and 192-193, "Mark done" at 181-184 and 196-197 | duplicated | two small components (ShowOnPage, MarkDone) replace the repeated attributes and labels | 2 |
| 7 | 208-218 | ReportRows: `needPos` and `needTotal` props (216) are never read by NeedRow | dead | no reads in report-view.jsx (grep); removing them changes no line count | 0 |
| 8 | 220-228 | mountRows, export | essential | | 0 |

Total removable (raw): 2 of 228. Pinned by tests: AnswerBody, Note, ReportRows, mountRows, setJumpToPath exported (test/panel/report-view tests).

---

### `sidepanel/panel/agent-defaults/view.jsx` — raw 223 lines, measured 400 code lines
Purpose: Settings → Your defaults and the quote's defaults pill, in React.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-15 | header, imports | essential | all used | 0 |
| 2 | 17-20 | same, pickedValue | essential | | 0 |
| 3 | 22-37 | DefaultRow: label, `opt-text`, select with TNI's first | duplicated | CarrierRow (39-60) has the same label/select shell; a shared `OptSelect` component | 2 |
| 4 | 39-60 | CarrierRow | duplicated | see row 3 | 2 |
| 5 | 62-88 | ABOUT_ADVANCED, Advanced | essential | | 0 |
| 6 | 90-100 | ABOUT_DEFAULTS, summaryOf | essential | | 0 |
| 7 | 102-163 | TniDefaults | essential | | 0 |
| 8 | 165-205 | DefaultsChip | essential | | 0 |
| 9 | 207-223 | DefaultsDevSwitch | essential | | 0 |

Total removable (raw): 4 of 223 (shared OptSelect shell). Pinned by tests: TniDefaults, DefaultsChip, DefaultsDevSwitch exported; test/panel tests read their ids.

---

### `sidepanel/panel/quote-summary.js` — raw 268 lines, measured 369 code lines
Purpose: the quote summary (rows per page, overrides, AI decisions, marked done) and its HTML file.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-18 | header, imports | essential | | 0 |
| 2 | 20-44 | SOURCES, SOURCE_ORDER, blank, said | essential | SOURCES keys are read dynamically | 0 |
| 3 | 46-88 | summaryRow, fieldSaid, pageSaid | essential | | 0 |
| 4 | 90-138 | quoteSummary | essential | | 0 |
| 5 | 140-176 | esc, summaryHtml (inline CSS 160-164 is output, essential) | essential | | 0 |
| 6 | 178-191 | summaryFileName, downloadSummary: the download pattern (187-189) | duplicated | shared `downloadBlob` (see usage-log.js exportLog) | 3 |
| 7 | 193-222 | summaryNow, openSummary, closeSummary | essential | | 0 |
| 8 | 224-266 | summaryEvent, saveSummary | essential | | 0 |
| 9 | 268 | export list | essential | | 0 |

Total removable (raw): 3 of 268 (shared download helper). Pinned by tests: exports named in test/panel tests; quote-summary.js is not in PANEL_FILES.

---

### `sidepanel/panel/agent-defaults/store.js` — raw 348 lines, measured 356 code lines
Purpose: the agent's own default profiles and the quote's answer to "Fill this quote with <profile>'s defaults?".
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-40 | header comment (storage shape), imports | essential | all used | 0 |
| 2 | 41-68 | hiddenStore, local, session: three `inExtension ? { get, set, clear } : { memory }` adapters | boilerplate | shared `kvArea(key, area)` helper; saves 2 lines | 2 |
| 3 | 49-62 | defaultsShownFor, show | essential | defaultsShownFor exported | 0 |
| 4 | 70-116 | empty, cleanStored, activeProfile, replacesAny, DEFAULTS_CARRIERS, choiceHere, apply | essential | | 0 |
| 5 | 118-175 | loadDefaults, store, defaultsHold, quoteStarting, settingsDefaults, fillDefaultsHash | essential | | 0 |
| 6 | 177-199 | isOwnDefault, initialsChanged, onDefaultsAnswer | essential | exported | 0 |
| 7 | 201-277 | changes, say, answerDefaults, refreshDefaults | essential | say builds the card and chip; the copy is the agent's words | 0 |
| 8 | 279-295 | setDefaultsShown | essential | | 0 |
| 9 | 297-347 | defaultsActs: create, pick, remove; set (321-329) and setCarrier (333-344) repeat the same 4-line preamble (`stored = now(); id = stored.active; profile = ...; if (!profile || !REGISTRY.some(...)) return;`) | duplicated | shared `editActive(stdId, edit)` inside the file (not vm); each preamble goes | 4 |

Total removable (raw): 6 of 348. Pinned by tests: exports are used by the panel and test/panel tests; store.js is not in PANEL_FILES.

---

### `sidepanel/panel/checks-view.jsx` — raw 242 lines, measured 353 code lines
Purpose: step 1's checks (focus mode and full list), the All client details row, and the unit pickers, in React.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-15 | header, imports | essential | all used | 0 |
| 2 | 17-36 | CheckField: its change-listener effect (25-30) is the same pattern as settings-view.jsx:36-41, 49-54 | duplicated | shared `useChangeEvent(ref, onChange)` hook; one line here | 4 |
| 3 | 38-45 | CheckHead | essential | | 0 |
| 4 | 47-84 | CheckCard: the `pdf` button (58) and the choices block (59-71) and the actions block (72-83) repeat FocusCheck (95, 112-126) | duplicated | shared `Choices`, `Actions`, `pdfButton` pieces used by both | 9 |
| 5 | 86-144 | FocusCheck | essential | apart from the shared pieces in row 4 | 0 |
| 6 | 146-215 | Checks: focus or list, the client-details row | essential | | 0 |
| 7 | 217-228 | Pickers | essential | | 0 |
| 8 | 230-240 | mountChecks, mountPickers: `createRoot` + `flushSync` (same as settings-view.jsx:290-300) | boilerplate | shared `mountInto(host, element)` in panel-root.jsx | 2 |
| 9 | 242 | export | essential | | 0 |

Total removable (raw): 15 of 242 (4 shared hook, 9 shared choices and actions, 2 shared mount). Pinned by tests: CheckCard, Checks, FocusCheck, Pickers, mountChecks, mountPickers exported; test/panel/checks-view tests read the markup.

---

### `sidepanel/panel/messages.js` — raw 247 lines, measured 351 code lines
Purpose: the panel's words by id (dock, filling, continue, report, checks, source tags, screen, settings, needs, feed).
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-13 | header, plural helper | essential | | 0 |
| 2 | 15-55 | DOCK catalog | essential | every key referenced (grep over sidepanel and test) | 0 |
| 3 | 57-71 | FILLING | essential | every key referenced | 0 |
| 4 | 73-101 | CONTINUE | essential | every key referenced | 0 |
| 5 | 103-124 | REPORT | essential | every key referenced | 0 |
| 6 | 126-147 | CHECKS | essential | every key referenced | 0 |
| 7 | 149-180 | SOURCE (tag, value, answer, open, see) | essential | SOURCE.open is used by destructuring at fill.js:1273; tags read dynamically by live-view.jsx:26 | 0 |
| 8 | 182-215 | SCREEN, SETTINGS, NEEDS | essential | every key referenced | 0 |
| 9 | 217-247 | FEED | essential | every key referenced | 0 |

Total removable (raw): 0 of 247. Pinned by tests: test/sidepanel-safety checks that the dock, report head, checks title and source tags take their words from this file; SOURCE and DOCK are imported by test/panel and test/panel-screen.

---

### `sidepanel/panel/usage-panel.js` — raw 268 lines, measured 312 code lines
Purpose: the usage card in Settings, setup items and health, Settings' switch and box actions, the problem report box.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-13 | imports | essential | all used | 0 |
| 2 | 15-50 | renderUsage | essential | | 0 |
| 3 | 52-98 | setupItems, renderHealth, joinAnd | essential | | 0 |
| 4 | 100-103 | uploadNow | essential | | 0 |
| 5 | 105-172 | settingsActs: the switches (115-119: checkBeforeContinue, finishSound, turnSound each save one key) | essential | the three closures differ in side effects (renderSteps, none); a generic closure saves no lines | 0 |
| 6 | 174-212 | problemSaid, problemFate, PROBLEM_KINDS, sayProblem | essential | | 0 |
| 7 | 214-266 | wireUsage | essential | | 0 |
| 8 | 268 | export list | essential | | 0 |

Total removable (raw): 0 of 268. Pinned by tests: renderUsage, setupItems, settingsActs, wireUsage, problemSaid and others are vm-extracted or named in tests. Nothing found that is dead or duplicated.

---

### `sidepanel/sidepanel.css` — raw 983 lines, measured 4278 code lines
Purpose: the side panel's styles (one file for every view).
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 364 | `.setup-more { font-size: 13px; color: var(--ink-muted); }` | dead | grep over the repo (all js, jsx, html, css, mjs, excluding node_modules): no reference to `setup-more`, and no dynamic class built from it | 1 |
| 2 | 670 | `.src-how { font-size: 13px; color: var(--ink-secondary); }` | dead | same grep: no reference to `src-how` | 1 |
| 3 | the rest of the rules (about 700) | selectors used by the panel | essential | 351 of 353 class selectors are referenced in sidepanel/ or src/ | 0 |
| 4 | the repeated declaration blocks: 63 bodies repeat an earlier rule's body (161 extra rules, about 170 raw lines). Only 5 of them are safe to merge without a cascade check: no rule in between sets the same property | duplicated | a grouped selector list in the first occurrence, e.g. `.ghost:hover:not(:disabled), .ghost.danger:hover:not(:disabled), .stop:hover:not(:disabled) { ... }`; the other repeats share properties with rules in between, so their order decides the cascade and they need a review, not a merge | 5 (safe merges only; about 150 more need review) |
| 5 | comments and blank lines | comments | (not code) | 71 comment and 30 blank lines | 0 |

Total removable (raw): 7 of 983 (2 dead, 5 safe merges); about 150 further raw lines are repeated declaration blocks that need a cascade review. Pinned by tests: five test files read this file as text and match selectors or declarations: test/focus-rings.test.mjs, test/panel-contrast.test.mjs, test/pagekit.test.mjs, test/sidepanel-safety.test.mjs (5 reads), test/panel/feed-view.test.jsx and test/panel/screen-view.test.jsx. Matched selectors and declarations must stay as written.

---

### `sidepanel/guide.html` — raw 120 lines, measured 324 code lines
Purpose: the agent's short guide to the side panel, opened from the `?` links.
| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-33 | doctype, head, styles | essential | the styles are the page's look | 0 |
| 2 | 34-119 | sections home, intake, page, details, settings, ai, privacy, and the nav | essential (user-facing content) | every anchor is used: home, intake, page, details, settings (HELP_TOPICS in help-link.jsx; test/panel/help-link.test.jsx; sidepanel.html:94); ai and privacy are linked from the nav | 0 |

Total removable (raw): 0 of 120. Pinned by tests: test/panel/help-link.test.jsx reads the file and checks the `guide.html#<topic>` links and the section text; vite.config.js names this file.

---

## Summary by category (raw code lines, estimated)

| category | lines | where |
|---|---|---|
| duplicated | 65 | guardian.js 17, checks-view.jsx 13, pdf-view.js 6, settings-view.jsx 3, intake.js 5, dev-recording.js 4, agent-defaults/view.jsx 4, agent-defaults/store.js 4, usage-log.js 3, quote-summary.js 3, record.js 1, report-view.jsx 2 |
| boilerplate | 10 | sidepanel.js 4, store.js 2, settings-view.jsx 2, checks-view.jsx 2 |
| over-engineered | 7 | pdf-view.js 3, record.js 2, sidepanel.js 2 |
| dead | 2 | sidepanel.css (`.setup-more`, `.src-how`) |
| CSS safe merges | 5 | sidepanel.css |

Total removable (raw): 89 of 6860 raw lines (gross). The shared helpers the duplicated and boilerplate rows depend on (withReset, a download helper, a change-event hook, mountInto, a NTL edit helper, a recorder file list, OptSelect, and the checks-view pieces) would add back about 15 lines, so the net is about 74. About 150 CSS lines repeat an earlier rule's declarations but need a cascade review before merging; they are not counted.
