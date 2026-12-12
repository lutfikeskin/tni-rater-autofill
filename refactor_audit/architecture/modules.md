# Proposed modules by source file

These are design estimates. Original paths are relative to the repository. Ranges use original lines at `98ca1566`. A range locates responsibility, including work inside a large function. It is never a cut-and-paste instruction. Move complete rules, comments, annotations and selectors together. The [function index](function-map.tsv) identifies each function by its original line and column and takes precedence for shared helpers.

Within one family, an importer may depend only on lower local ranks. The original path owns assembly and existing exports. The [full projection](projection.tsv) gives global dependency heights for the proposed static graph. The [review gates](../architecture.md#review-gates) apply before moving any affected code.

## Index

| Original file | Code | Functions | Modules | Estimate | Gate |
|---|---:|---:|---:|---:|---|
| [`sidepanel/sidepanel.css`](#family-1) | 4,278 | 0 | 14 | 4,283 | cascade |
| [`src/carriers/progressive.js`](#family-2) | 3,402 | 308 | 18 | 3,459 | fingerprint |
| [`src/kit/cursor.js`](#family-3) | 3,351 | 311 | 19 | 3,549 | press |
| [`src/carriers/geico.js`](#family-4) | 2,788 | 319 | 15 | 2,861 | fingerprint |
| [`sidepanel/panel/coordinator.js`](#family-5) | 2,585 | 259 | 13 | 2,669 | panel |
| [`sidepanel/panel/fill.js`](#family-6) | 2,160 | 275 | 9 | 2,216 | panel |
| [`src/normalize.js`](#family-7) | 2,157 | 167 | 14 | 2,248 |  |
| [`src/carriers/geico-pa.js`](#family-8) | 2,024 | 200 | 13 | 1,911 | PA hash |
| [`server/index.mjs`](#family-9) | 1,977 | 153 | 13 | 2,016 | deployment |
| [`scripts/control-center/app.js`](#family-10) | 1,729 | 167 | 11 | 1,799 | assets |
| [`sidepanel/panel/assistant.js`](#family-11) | 1,665 | 174 | 8 | 1,714 | panel |
| [`src/carriers/progressive-pa.js`](#family-12) | 1,614 | 203 | 9 | 1,600 | PA hash |
| [`sidepanel/panel/core.js`](#family-13) | 1,562 | 242 | 9 | 1,618 | panel |
| [`scripts/control-center/app.css`](#family-14) | 1,479 | 0 | 7 | 1,485 | assets |
| [`scripts/lib/control-center/tui-view.mjs`](#family-15) | 1,434 | 77 | 7 | 1,500 |  |
| [`scripts/geico-fixture.mjs`](#family-16) | 1,420 | 169 | 8 | 1,469 |  |
| [`src/ai/decisions.js`](#family-17) | 1,415 | 95 | 8 | 1,399 |  |
| [`src/carriers/amwins.js`](#family-18) | 1,362 | 160 | 9 | 1,361 | fingerprint |
| [`src/ai/luna.js`](#family-19) | 1,186 | 117 | 7 | 1,172 |  |
| [`scripts/lib/signals.mjs`](#family-20) | 1,169 | 180 | 8 | 1,246 |  |
| [`scripts/extension-e2e.mjs`](#family-21) | 1,157 | 158 | 6 | 1,192 | offline |
| [`scripts/ai-eval.mjs`](#family-22) | 1,119 | 111 | 6 | 1,154 |  |
| [`scripts/lib/answer-key-sheet.html`](#family-23) | 1,067 | 59 | 7 | 1,109 | sheet |
| [`scripts/lib/recording.mjs`](#family-24) | 950 | 143 | 6 | 985 |  |
| [`src/content/recorder.js`](#family-25) | 873 | 105 | 4 | 906 | standalone |
| [`src/content/trace.js`](#family-26) | 759 | 71 | 4 | 792 | standalone |
| [`scripts/lib/ledger.mjs`](#family-27) | 729 | 130 | 5 | 757 |  |
| [`src/usage.js`](#family-28) | 721 | 94 | 4 | 758 | fingerprint |
| [`server/dashboard.mjs`](#family-29) | 695 | 132 | 4 | 716 |  |
| [`sidepanel/panel/record.js`](#family-30) | 644 | 84 | 3 | 658 | panel |
| [`scripts/lib/warehouse.mjs`](#family-31) | 631 | 28 | 3 | 645 |  |
| [`src/plan.js`](#family-32) | 627 | 65 | 4 | 660 |  |
| [`src/kit/dom.js`](#family-33) | 625 | 89 | 5 | 653 |  |
| [`sidepanel/panel/settings-view.jsx`](#family-34) | 620 | 57 | 3 | 634 |  |
| [`src/kit/locator.js`](#family-35) | 583 | 144 | 3 | 605 |  |
| [`scripts/lib/proposals.mjs`](#family-36) | 578 | 58 | 4 | 587 |  |
| [`src/shared/address.js`](#family-37) | 562 | 46 | 3 | 576 |  |
| [`src/products/personal-auto/read.js`](#family-38) | 560 | 35 | 4 | 593 |  |
| [`scripts/lib/learn.mjs`](#family-39) | 551 | 90 | 2 | 558 |  |
| [`scripts/lib/answer-key.mjs`](#family-40) | 550 | 74 | 3 | 564 |  |
| [`sidepanel/panel/pdf-view.js`](#family-41) | 538 | 48 | 3 | 552 | panel |
| [`src/ai/guardian.js`](#family-42) | 533 | 19 | 3 | 538 |  |
| [`sidepanel/sidepanel.js`](#family-43) | 507 | 92 | 2 | 598 | panel |
| [`sidepanel/panel/usage.js`](#family-44) | 499 | 43 | 2 | 506 | panel |
| [`scripts/lib/ai-score.mjs`](#family-45) | 497 | 91 | 3 | 511 |  |
| [`sidepanel/panel/guardian.js`](#family-46) | 464 | 33 | 2 | 471 |  |
| [`sidepanel/panel/intake.js`](#family-47) | 464 | 31 | 3 | 478 | panel |
| [`sidepanel/usage-log.js`](#family-48) | 453 | 78 | 2 | 460 |  |
| [`scripts/review.mjs`](#family-49) | 430 | 52 | 3 | 444 |  |
| [`src/ai/common.js`](#family-50) | 423 | 52 | 3 | 437 |  |
| [`scripts/lib/control-center/analytics.mjs`](#family-51) | 419 | 4 | 2 | 426 |  |
| [`src/content/carriers/geico-pa.js`](#family-52) | 415 | 42 | 1 | 415 | standalone |
| [`scripts/lib/benchmark.mjs`](#family-53) | 408 | 41 | 3 | 422 |  |
| [`sidepanel/panel/dev-recording.js`](#family-54) | 407 | 41 | 2 | 414 | panel |
| [`src/ai/rulebook/progressive.js`](#family-55) | 407 | 0 | 4 | 428 |  |

Three more files exceed 400 physical lines only. All remain intact.

| Original file | Code | Functions | Modules | Estimate | Gate |
|---|---:|---:|---:|---:|---|
| [`src/kit/adapter.js`](#family-56) | 362 | 82 | 1 | 362 |  |
| [`src/products/personal-auto/answers.js`](#family-57) | 261 | 29 | 1 | 261 |  |
| [`types.js`](#family-58) | 0 | 0 | 1 | 0 |  |

## Shared work and supporting paths

Counted once outside the families below. The estimate for an existing path includes its original code.

| Path | Responsibility | Additional | Estimate |
|---|---|---:|---:|
| `src/ai/evidence.js` | Shared evidence, row scope and scalar guards | 55 | 55 |
| `src/ai/transport.js` | Time one request and retry eligible responses | 22 | 22 |
| `src/answers/filings.js` | Quote the original filing text | 3 | 37 |
| `scripts/control-center.mjs` | Allowlist the new dashboard assets | 16 | 208 |
| `sidepanel/sidepanel.html` | Load panel styles in the existing cascade order | 13 | 237 |

## Family 1

[`sidepanel/sidepanel.css`](../../sidepanel/sidepanel.css) · 4,278 original code lines · 4,283 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–171 | Theme, focus and base controls | `sidepanel/sidepanel.css` | 3 | 377 |
| 577–638 | Answer states and row actions | `sidepanel/styles/answers.css` | 2 | 270 |
| 698–762 | Assistant suggestions | `sidepanel/styles/assistant.css` | 2 | 320 |
| 305–343 | Quote status board | `sidepanel/styles/board.css` | 2 | 179 |
| 407–469 | Review checks and intake actions | `sidepanel/styles/checks.css` | 2 | 331 |
| 470–528 | Section and field editors | `sidepanel/styles/details.css` | 2 | 287 |
| 902–983 | Footer controls, recording status and motion overrides | `sidepanel/styles/dock.css` | 2 | 368 |
| 529–576 | Report menu and page navigation | `sidepanel/styles/feed.css` | 2 | 253 |
| 172–261 | Site header and client popover | `sidepanel/styles/header.css` | 2 | 449 |
| 262–304 | Step tabs and screen headings | `sidepanel/styles/navigation.css` | 2 | 221 |
| 344–406 | Setup and issue list | `sidepanel/styles/onboarding.css` | 2 | 299 |
| 834–901 | Document drawer and viewer | `sidepanel/styles/pdf.css` | 2 | 339 |
| 639–697 | Answer sources and key | `sidepanel/styles/provenance.css` | 2 | 275 |
| 763–833 | Settings forms and status | `sidepanel/styles/settings.css` | 2 | 315 |

## Family 2

[`src/carriers/progressive.js`](../../src/carriers/progressive.js) · 3,402 original code lines · 3,459 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 583–625 | Carrier descriptor and ordered assembly | `src/carriers/progressive.js` | 4 | 41 |
| 626–771 | Page actions and conditions | `src/carriers/progressive/actions.js` | 3 | 367 |
| 861–913, 975–996 | Applicant fields and no-hit fallback | `src/carriers/progressive/applicant.js` | 2 | 320 |
| 997–1081 | Business detail and filing questions | `src/carriers/progressive/business.js` | 2 | 348 |
| 1338–1398 | State exclusions and payment fields | `src/carriers/progressive/closing.js` | 2 | 262 |
| 1164–1206 | Driver fields | `src/carriers/progressive/driver.js` | 2 | 154 |
| 1207–1289 | Liability and injury protection fields | `src/carriers/progressive/liability.js` | 2 | 335 |
| 914–974 | Classification fields | `src/carriers/progressive/operations.js` | 2 | 256 |
| 1290–1337 | Optional coverages and GL | `src/carriers/progressive/optional.js` | 2 | 226 |
| 461–499, 772–860 | Navigation prerequisites and stops | `src/carriers/progressive/readiness.js` | 2 | 122 |
| 1142–1163 | Active trailer fields | `src/carriers/progressive/trailer.js` | 2 | 105 |
| 1082–1141 | Active vehicle fields | `src/carriers/progressive/vehicle.js` | 2 | 238 |
| 368–460 | Business class and DOT status | `src/carriers/progressive/classification.js` | 1 | 102 |
| 259–367 | Coverage and filing evidence | `src/carriers/progressive/filings.js` | 1 | 114 |
| 1–109 | Prior and named insured answers | `src/carriers/progressive/insurance.js` | 1 | 142 |
| 110–155, 228–258, 528–579 | Unit ownership, equipment and tile choices | `src/carriers/progressive/ownership.js` | 1 | 89 |
| 500–527, 580–582 | Scope safe label rules to pages | `src/carriers/progressive/pages.js` | 1 | 144 |
| 156–227 | Driver and incident evidence | `src/carriers/progressive/people.js` | 1 | 94 |

## Family 3

[`src/kit/cursor.js`](../../src/kit/cursor.js) · 3,351 original code lines · 3,549 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 72–93, 256–298, 545–559, 690–698, 1425–1434, 1505–1510, 1552–1556, 1823–1831, 2229–2244, 2287–2300, 2310–2325, 2564–2567, 2625–2645 | Drive rounds and own guarded presses | `src/kit/cursor.js` | 5 | 299 |
| 2333–2446 | Final blocker and stop evaluation | `src/kit/cursor/finish.js` | 4 | 209 |
| 942–1129 | Schedule answer passes | `src/kit/cursor/passes.js` | 4 | 271 |
| 699–795 | Refresh pending work and round readiness | `src/kit/cursor/round.js` | 4 | 117 |
| 2182–2228, 2245–2286, 2301–2309, 2326–2332 | Choose the next eligible action | `src/kit/cursor/action.js` | 3 | 151 |
| 2540–2563, 2568–2624, 2646–2698 | Validate advance and observe transitions | `src/kit/cursor/advance.js` | 3 | 183 |
| 645–689, 1586–1674 | Verify action outcomes and quote identity | `src/kit/cursor/identity.js` | 3 | 150 |
| 796–941 | Judge visible controls | `src/kit/cursor/judge.js` | 3 | 233 |
| 2096–2181 | Reconcile changes and redraw retries | `src/kit/cursor/reconcile.js` | 3 | 112 |
| 113–255, 2447–2539 | Produce report and resolve items | `src/kit/cursor/report.js` | 3 | 125 |
| 1818–1822, 1832–1929 | Confirm retained answers and page changes | `src/kit/cursor/retention.js` | 3 | 150 |
| 1295–1424, 1435–1504, 1511–1551 | Observe dependent fields and helper results | `src/kit/cursor/server-waits.js` | 3 | 311 |
| 1130–1294 | Apply an answer and verify the control | `src/kit/cursor/write.js` | 3 | 252 |
| 605–644, 1557–1585 | Observe premium and stabilize rate reads | `src/kit/cursor/premium.js` | 2 | 119 |
| 434–544, 560–604 | Initialize run state and unit holds | `src/kit/cursor/run-state.js` | 2 | 181 |
| 1930–2095 | Classify remaining live work | `src/kit/cursor/sections.js` | 2 | 185 |
| 1675–1817 | Compare displayed answers and trace changes | `src/kit/cursor/snapshots.js` | 2 | 200 |
| 299–433 | Enforce run limits and protected edits | `src/kit/cursor/budget.js` | 1 | 137 |
| 1–71, 94–112 | Running fill cancellation and ownership | `src/kit/cursor/lifecycle.js` | 1 | 164 |

## Family 4

[`src/carriers/geico.js`](../../src/carriers/geico.js) · 2,788 original code lines · 2,861 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1007–1077 | Carrier descriptor and ordered assembly | `src/carriers/geico.js` | 4 | 46 |
| 981–1006, 1078–1229 | Navigation and add-unit policy | `src/carriers/geico/units.js` | 3 | 182 |
| 1415–1496 | Drivers and further business fields | `src/carriers/geico/driver.js` | 2 | 350 |
| 1230–1337 | Business and owner identity fields | `src/carriers/geico/gateway.js` | 2 | 320 |
| 1576–1652 | Per-unit and optional coverage fields | `src/carriers/geico/options.js` | 2 | 313 |
| 1497–1575 | Liability, UM and injury protection fields | `src/carriers/geico/protection.js` | 2 | 246 |
| 1338–1414 | Vehicle and trailer fields | `src/carriers/geico/vehicle.js` | 2 | 280 |
| 558–653 | Driver evidence and warnings | `src/carriers/geico/drivers.js` | 1 | 72 |
| 1–217 | Application and prior policy eligibility | `src/carriers/geico/eligibility.js` | 1 | 203 |
| 412–557 | Unit characteristics, parking and distance | `src/carriers/geico/equipment.js` | 1 | 201 |
| 218–296 | Placards and filing evidence | `src/carriers/geico/filings.js` | 1 | 81 |
| 654–767 | Prior policy limits and tenure | `src/carriers/geico/insurance.js` | 1 | 151 |
| 768–909 | Liability, cargo and GL choices | `src/carriers/geico/liability.js` | 1 | 150 |
| 297–411 | Owner and unit identity | `src/carriers/geico/owner.js` | 1 | 176 |
| 910–980 | Trailer type and row coverage choices | `src/carriers/geico/trailers.js` | 1 | 90 |

## Family 5

[`sidepanel/panel/coordinator.js`](../../sidepanel/panel/coordinator.js) · 2,585 original code lines · 2,669 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 160–179, 430–609 | Schedule automatic fills and attribute builds | `sidepanel/panel/coordinator.js` | 5 | 304 |
| 1396–1469, 1622–1778 | Present fill controls and continuation status | `sidepanel/panel/coordinator/dock.js` | 3 | 350 |
| 899–1086, 1169–1262 | Keep and retrieve per-tab report history | `sidepanel/panel/coordinator/history.js` | 3 | 316 |
| 610–662, 694–898 | Queue, capture and invalidate page layouts | `sidepanel/panel/coordinator/layout.js` | 3 | 312 |
| 1779–1866 | Stop and review notices | `sidepanel/panel/coordinator/notices.js` | 3 | 130 |
| 1087–1168, 1263–1395 | Present site and page progress | `sidepanel/panel/coordinator/site.js` | 3 | 279 |
| 232–364 | Watchdog and cancellation | `sidepanel/panel/coordinator/watch.js` | 3 | 174 |
| 84–159, 180–231 | Collect a consistent fill context | `sidepanel/panel/coordinator/options.js` | 2 | 152 |
| 1867–1987 | Quote state and ownership | `sidepanel/panel/coordinator/ownership.js` | 2 | 207 |
| 1539–1621 | Audio cues | `sidepanel/panel/coordinator/sound.js` | 2 | 96 |
| 1470–1538 | Invalidate stale results | `sidepanel/panel/coordinator/stale.js` | 2 | 91 |
| 365–429, 663–693 | Record fill and premium observations | `sidepanel/panel/coordinator/timeline.js` | 2 | 125 |
| 1–83 | Save and reset view history | `sidepanel/panel/coordinator/views.js` | 1 | 133 |

## Family 6

[`sidepanel/panel/fill.js`](../../sidepanel/panel/fill.js) · 2,160 original code lines · 2,216 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 191–425 | Resume or start a page fill | `sidepanel/panel/fill.js` | 5 | 319 |
| 1439–1571 | Apply an agent answer | `sidepanel/panel/fill/edit.js` | 4 | 228 |
| 1572–1684 | Manual capture | `sidepanel/panel/fill/capture.js` | 3 | 176 |
| 661–855 | Handle post-fill work and completion | `sidepanel/panel/fill/documents.js` | 3 | 220 |
| 1107–1255 | Render report summary | `sidepanel/panel/fill/report.js` | 3 | 241 |
| 1256–1438 | Render actionable rows with provenance | `sidepanel/panel/fill/rows.js` | 3 | 212 |
| 426–660 | Select a unit and verify arrival on list | `sidepanel/panel/fill/unit.js` | 3 | 263 |
| 856–1106 | Detect and resolve outstanding answers | `sidepanel/panel/fill/checks.js` | 2 | 276 |
| 1–190 | Inject kit and bound its execution | `sidepanel/panel/fill/kit.js` | 2 | 281 |

## Family 7

[`src/normalize.js`](../../src/normalize.js) · 2,157 original code lines · 2,248 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 787–820, 1222–1235 | Intake type, validation order and result | `src/normalize.js` | 5 | 40 |
| 1311–1397, 1613–1676 | Recompute affected fields and warnings | `src/normalize/derivations.js` | 4 | 207 |
| 821–967 | Build applicant record and provenance | `src/normalize/applicant.js` | 3 | 159 |
| 1398–1566 | Edited box validation | `src/normalize/boxes.js` | 3 | 440 |
| 968–1080 | Driver rows and owner checks | `src/normalize/people.js` | 3 | 138 |
| 1122–1221 | Operations, insurance and claims validation | `src/normalize/policies.js` | 3 | 121 |
| 1081–1121 | Vehicle and trailer rows | `src/normalize/units.js` | 3 | 81 |
| 174–279, 761–786, 1567–1612 | Validate prior coverage and tenure | `src/normalize/duration.js` | 2 | 184 |
| 657–760 | Resolve ambiguous intake evidence | `src/normalize/readings.js` | 2 | 169 |
| 105–173, 280–374 | Validate cargo and NTL requests | `src/normalize/cargo.js` | 1 | 151 |
| 1236–1310 | Parse edits and holds | `src/normalize/edit.js` | 1 | 102 |
| 428–617 | Interpret business and ownership notes | `src/normalize/years.js` | 1 | 216 |
| 1–104, 375–427 | Parse numeric intake values | `src/normalize/limits.js` | 0 | 145 |
| 618–656 | Known fields and license boxes | `src/normalize/schema.js` | 0 | 95 |

## Family 8

[`src/carriers/geico-pa.js`](../../src/carriers/geico-pa.js) · 2,024 original code lines · 1,911 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–51, 1341–1427 | Assemble carrier and step descriptors | `src/carriers/geico-pa.js` | 4 | 129 |
| 1249–1340 | Page actions | `src/carriers/geico-pa/actions.js` | 3 | 87 |
| 946–1068 | Driver column | `src/carriers/geico-pa/driver.js` | 2 | 251 |
| 645–753 | Gateway and policyholder questions | `src/carriers/geico-pa/gateway.js` | 2 | 225 |
| 1069–1112 | License history and group rows | `src/carriers/geico-pa/history.js` | 2 | 53 |
| 754–834 | Current insurance fields | `src/carriers/geico-pa/insurance.js` | 2 | 111 |
| 1113–1248 | Quote summary and per-unit coverage | `src/carriers/geico-pa/summary.js` | 2 | 167 |
| 835–945 | Vehicle column | `src/carriers/geico-pa/vehicle.js` | 2 | 162 |
| 81–105, 467–615 | Validate drivers, relationships and license history | `src/carriers/geico-pa/drivers.js` | 1 | 204 |
| 220–374 | Prior coverage and expiration bands | `src/carriers/geico-pa/prior.js` | 1 | 200 |
| 106–219 | Carrier aliases and provider choice | `src/carriers/geico-pa/providers.js` | 1 | 172 |
| 375–466, 616–644 | Unit ownership and deductible choices | `src/carriers/geico-pa/vehicles.js` | 1 | 124 |
| 52–80 | Step names, unit bounds and gateway constants | `src/carriers/geico-pa/steps.js` | 0 | 26 |

## Family 9

[`server/index.mjs`](../../server/index.mjs) · 1,977 original code lines · 2,016 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 528–545, 1284–1324 | Construct and start the server | `server/index.mjs` | 5 | 121 |
| 1029–1081, 1199–1233 | Respond and classify failures | `server/service/respond.mjs` | 4 | 116 |
| 1166–1198 | List stored days and stream exported events | `server/service/export.mjs` | 3 | 67 |
| 1082–1165 | Privacy, health, dashboard and sales endpoints | `server/service/health.mjs` | 3 | 136 |
| 839–986 | Shared provider transport with distinct accounting policies | `server/service/provider.mjs` | 3 | 200 |
| 771–798, 1234–1283 | Read bounded POST bodies and store valid events | `server/service/store.mjs` | 3 | 111 |
| 987–1028 | Address provider | `server/service/address.mjs` | 2 | 65 |
| 460–527, 546–608 | Guard access and storage capacity | `server/service/capacity.mjs` | 2 | 135 |
| 609–770 | Event sanitization | `server/service/sanitize.mjs` | 2 | 402 |
| 1–137, 799–838 | HTTP headers and origin policy | `server/service/headers.mjs` | 1 | 183 |
| 138–202, 292–317 | Validate environment and startup limits | `server/service/limits.mjs` | 1 | 92 |
| 203–291 | Model input contracts | `server/service/requests.mjs` | 1 | 134 |
| 318–459 | Event shape validation | `server/service/schema.mjs` | 1 | 254 |

## Family 10

[`scripts/control-center/app.js`](../../scripts/control-center/app.js) · 1,729 original code lines · 1,799 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 42–50, 528–595 | Load data and render the active page | `scripts/control-center/app.js` | 4 | 154 |
| 596–720 | Bind page events, file drops and job updates | `scripts/control-center/views/events.js` | 3 | 190 |
| 475–527 | Draw tasks and progress | `scripts/control-center/views/actions.js` | 2 | 93 |
| 131–196 | Findings and analytics | `scripts/control-center/views/analytics.js` | 2 | 319 |
| 89–130 | Overview | `scripts/control-center/views/overview.js` | 2 | 89 |
| 354–410 | Quote detail | `scripts/control-center/views/record.js` | 2 | 166 |
| 197–255 | Sales summary | `scripts/control-center/views/sales.js` | 2 | 224 |
| 256–353 | Look up quote and draw results | `scripts/control-center/views/search.js` | 2 | 199 |
| 437–474 | Server view | `scripts/control-center/views/server.js` | 2 | 103 |
| 411–436 | Usage view | `scripts/control-center/views/usage.js` | 2 | 145 |
| 1–41, 51–88 | Format table cells and analytic cards | `scripts/control-center/views/cards.js` | 1 | 117 |

## Family 11

[`sidepanel/panel/assistant.js`](../../sidepanel/panel/assistant.js) · 1,665 original code lines · 1,714 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 397–550 | Run assistance and manage requests | `sidepanel/panel/assistant.js` | 5 | 251 |
| 619–825 | Apply suggestions | `sidepanel/panel/assistant/apply.js` | 4 | 287 |
| 303–396 | Quote audit lifecycle | `sidepanel/panel/assistant/audit.js` | 3 | 114 |
| 551–580, 826–892 | Attribute and record model decisions | `sidepanel/panel/assistant/events.js` | 3 | 136 |
| 1–47, 1076–1143 | Manage assistant preferences | `sidepanel/panel/assistant/settings.js` | 3 | 204 |
| 581–618, 893–1075 | Present assistance and pending state | `sidepanel/panel/assistant/view.js` | 3 | 341 |
| 48–225 | Claims review | `sidepanel/panel/assistant/claims.js` | 2 | 255 |
| 226–302 | Driver name review | `sidepanel/panel/assistant/names.js` | 2 | 126 |

## Family 12

[`src/carriers/progressive-pa.js`](../../src/carriers/progressive-pa.js) · 1,614 original code lines · 1,600 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 894–947 | Carrier descriptor | `src/carriers/progressive-pa.js` | 4 | 64 |
| 821–893 | Page actions | `src/carriers/progressive-pa/actions.js` | 3 | 74 |
| 706–820 | Assemble vehicle coverage and portfolio | `src/carriers/progressive-pa/portfolio.js` | 3 | 215 |
| 250–311, 402–428 | Assemble the product and policyholder page | `src/carriers/progressive-pa/products.js` | 3 | 262 |
| 568–705 | Additional details | `src/carriers/progressive-pa/details.js` | 2 | 212 |
| 429–567 | Driver row | `src/carriers/progressive-pa/driver.js` | 2 | 345 |
| 312–401 | Product vehicle row | `src/carriers/progressive-pa/vehicle.js` | 2 | 202 |
| 106–208 | Driver history and insurance tiers | `src/carriers/progressive-pa/prior.js` | 1 | 82 |
| 1–105, 209–249 | Map vehicle use and deductible options | `src/carriers/progressive-pa/vehicle-values.js` | 1 | 144 |

## Family 13

[`sidepanel/panel/core.js`](../../sidepanel/panel/core.js) · 1,562 original code lines · 1,618 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 295–667 | Own panel state and frame deadlines | `sidepanel/panel/core.js` | 3 | 245 |
| 962–1090, 1176–1191 | Store completed work and reports | `sidepanel/panel/core/completion.js` | 2 | 208 |
| 1091–1175 | Journal updates | `sidepanel/panel/core/journal.js` | 2 | 137 |
| 1192–1304 | Rejections and source state | `sidepanel/panel/core/origins.js` | 2 | 223 |
| 713–828 | Persist pending assistance | `sidepanel/panel/core/pending.js` | 2 | 166 |
| 668–712 | Migration and crash handling | `sidepanel/panel/core/recovery.js` | 2 | 61 |
| 829–961 | Edit keys and holds | `sidepanel/panel/core/edits.js` | 1 | 138 |
| 175–294 | Fingerprints and snapshots | `sidepanel/panel/core/snapshots.js` | 1 | 142 |
| 1–174 | Manage persisted tab state | `sidepanel/panel/core/storage.js` | 1 | 298 |

## Family 14

[`scripts/control-center/app.css`](../../scripts/control-center/app.css) · 1,479 original code lines · 1,485 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| New | Preserve stylesheet order | `scripts/control-center/app.css` | 2 | 6 |
| 267–299 | Task console and motion | `scripts/control-center/styles/actions.css` | 1 | 148 |
| 208–266 | Chart marks and legends | `scripts/control-center/styles/charts.css` | 1 | 324 |
| 150–207 | Statistics and comparison badges | `scripts/control-center/styles/indicators.css` | 1 | 275 |
| 300–363 | Responsive search and detail views | `scripts/control-center/styles/lookup.css` | 1 | 217 |
| 81–149 | Sidebar navigation and page frame | `scripts/control-center/styles/shell.css` | 1 | 346 |
| 1–80 | Palette, control defaults and focus | `scripts/control-center/styles/primitives.css` | 0 | 169 |

## Family 15

[`scripts/lib/control-center/tui-view.mjs`](../../scripts/lib/control-center/tui-view.mjs) · 1,434 original code lines · 1,500 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 153–211, 575–626 | Compose screen frame and handle keys | `scripts/lib/control-center/tui-view.mjs` | 3 | 243 |
| 497–574 | Task selection and progress | `scripts/lib/control-center/tui/actions.mjs` | 2 | 146 |
| 334–384 | Analytics screen | `scripts/lib/control-center/tui/analytics.mjs` | 2 | 148 |
| 212–306 | Findings overview | `scripts/lib/control-center/tui/overview.mjs` | 2 | 367 |
| 435–496 | Server status screen | `scripts/lib/control-center/tui/server.mjs` | 2 | 177 |
| 385–434 | Usage screen | `scripts/lib/control-center/tui/usage.mjs` | 2 | 128 |
| 1–152, 307–333 | Terminal visual primitives | `scripts/lib/control-center/tui/primitives.mjs` | 1 | 291 |

## Family 16

[`scripts/geico-fixture.mjs`](../../scripts/geico-fixture.mjs) · 1,420 original code lines · 1,469 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 514–526, 768–789 | Locate input and dispatch CLI | `scripts/geico-fixture.mjs` | 4 | 74 |
| 527–701 | Assemble fixture tree | `scripts/fixture/build.mjs` | 3 | 375 |
| 702–767 | Reject identifying material | `scripts/fixture/privacy.mjs` | 3 | 125 |
| 211–279 | Learn page questions | `scripts/fixture/questions.mjs` | 2 | 166 |
| 415–513 | Render synthetic question views | `scripts/fixture/render.mjs` | 2 | 199 |
| 280–414 | Remove private markup | `scripts/fixture/sanitize.mjs` | 2 | 221 |
| 109–210 | Parse and serialize captures | `scripts/fixture/markup.mjs` | 1 | 200 |
| 1–108 | Synthetic identities and variants | `scripts/fixture/catalogue.mjs` | 0 | 109 |

## Family 17

[`src/ai/decisions.js`](../../src/ai/decisions.js) · 1,415 original code lines · 1,399 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 723–855 | Capture and suggest page decisions | `src/ai/decisions.js` | 4 | 190 |
| 1138–1247 | Driver name review | `src/ai/decisions/names.js` | 3 | 110 |
| 856–1137 | Run and validate notes review | `src/ai/decisions/notes.js` | 3 | 260 |
| 1248–1411 | Verify page choices | `src/ai/decisions/verify.js` | 3 | 149 |
| 143–217, 335–464 | Scope fields and prepare request | `src/ai/decisions/fields.js` | 2 | 199 |
| 218–290, 465–619 | Decode and validate suggestions | `src/ai/decisions/response.js` | 2 | 230 |
| 291–334, 620–722 | Meter and send model calls | `src/ai/decisions/transport.js` | 2 | 129 |
| 1–142 | Thresholds and trap detectors | `src/ai/decisions/policy.js` | 0 | 132 |

## Family 18

[`src/carriers/amwins.js`](../../src/carriers/amwins.js) · 1,362 original code lines · 1,361 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 501–571 | Assemble ordered actions and carrier rules | `src/carriers/amwins.js` | 4 | 97 |
| 572–618 | Insured and contact fields | `src/carriers/amwins/contact.js` | 2 | 255 |
| 680–748 | Driver and unit rows | `src/carriers/amwins/driver.js` | 2 | 277 |
| 749–779 | Exclusion and underwriting fields | `src/carriers/amwins/exclusions.js` | 2 | 112 |
| 619–679 | Insurance and loss questions | `src/carriers/amwins/insurance.js` | 2 | 146 |
| 1–149, 317–383 | Applicant identity and authority history | `src/carriers/amwins/applicant.js` | 1 | 141 |
| 150–253 | Interpret unit and driver evidence | `src/carriers/amwins/equipment.js` | 1 | 133 |
| 479–500 | Repeat unit fields | `src/carriers/amwins/rows.js` | 1 | 43 |
| 254–316, 384–478 | Evaluate underwriting and filing exceptions | `src/carriers/amwins/underwriting.js` | 1 | 157 |

## Family 19

[`src/ai/luna.js`](../../src/ai/luna.js) · 1,186 original code lines · 1,172 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 439–464, 500–576 | Review pages by batch | `src/ai/luna.js` | 4 | 124 |
| 726–792 | Driver name review | `src/ai/luna/names.js` | 3 | 107 |
| 577–725 | Notes review | `src/ai/luna/notes.js` | 3 | 215 |
| 164–225, 317–358 | Parse and gate suggestions | `src/ai/luna/response.js` | 2 | 222 |
| 359–438, 465–499 | Meter and send model calls | `src/ai/luna/transport.js` | 2 | 164 |
| 226–316 | Group and preflight verification | `src/ai/luna/verification.js` | 2 | 148 |
| 1–163 | Scope prompt and schema with model policy | `src/ai/luna/request.js` | 1 | 192 |

## Family 20

[`scripts/lib/signals.mjs`](../../scripts/lib/signals.mjs) · 1,169 original code lines · 1,246 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 279–288, 659–700 | Select period and assemble report | `scripts/lib/signals.mjs` | 4 | 97 |
| 701–795 | Render report | `scripts/lib/signals/markdown.mjs` | 3 | 316 |
| 177–209, 289–339 | Measure quote progression | `scripts/lib/signals/funnel.mjs` | 2 | 106 |
| 210–278, 340–418 | Identify mapping gaps | `scripts/lib/signals/gaps.mjs` | 2 | 195 |
| 490–604 | Track weekly and assistant indicators | `scripts/lib/signals/numbers.mjs` | 2 | 193 |
| 419–489, 605–658 | Summarize blockers and delivery failures | `scripts/lib/signals/reliability.mjs` | 2 | 150 |
| 81–176 | Detect test sessions | `scripts/lib/signals/test-sessions.mjs` | 1 | 110 |
| 1–80 | Masking and grouping keys | `scripts/lib/signals/keys.mjs` | 0 | 79 |

## Family 21

[`scripts/extension-e2e.mjs`](../../scripts/extension-e2e.mjs) · 1,157 original code lines · 1,192 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–144, 715–752 | Launch offline browser and enforce network and exit checks | `scripts/extension-e2e.mjs` | 4 | 252 |
| 340–522 | Drive fill rounds and manual steps | `scripts/extension/journey.mjs` | 3 | 259 |
| 145–245 | Verify startup and channel defaults | `scripts/extension/setup.mjs` | 3 | 151 |
| 246–339 | Exercise edits and recording | `scripts/extension/edits.mjs` | 2 | 151 |
| 523–641 | Verify history and retained answers | `scripts/extension/history.mjs` | 2 | 248 |
| 642–714 | Validate detached panel and uploads | `scripts/extension/popup.mjs` | 2 | 131 |

## Family 22

[`scripts/ai-eval.mjs`](../../scripts/ai-eval.mjs) · 1,119 original code lines · 1,154 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 798–903 | Parse CLI and dispatch evaluations | `scripts/ai-eval.mjs` | 4 | 123 |
| 634–797 | Replay and compare model performance | `scripts/evaluation/compare.mjs` | 3 | 184 |
| 217–454 | Score and calibrate page results | `scripts/evaluation/calibration.mjs` | 2 | 284 |
| 102–216 | Prepare and run page model evaluations | `scripts/evaluation/providers.mjs` | 2 | 161 |
| 455–633 | Run and score notes and name cases | `scripts/evaluation/reviews.mjs` | 2 | 275 |
| 1–101 | Validate evaluation cases | `scripts/evaluation/cases.mjs` | 0 | 127 |

## Family 23

[`scripts/lib/answer-key-sheet.html`](../../scripts/lib/answer-key-sheet.html) · 1,067 original code lines · 1,109 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–9, 71–113, 428–430 | Standalone document shell and review markup | `scripts/lib/answer-key-sheet.html` | 5 | 138 |
| 328–427 | Render and wire offline review | `scripts/lib/sheet/actions.js` | 4 | 170 |
| 224–268 | Edit cell answers | `scripts/lib/sheet/editor.js` | 2 | 123 |
| 269–327 | Quote and cell selection | `scripts/lib/sheet/table.js` | 2 | 186 |
| 140–223 | Load and serialize review state | `scripts/lib/sheet/draft.js` | 1 | 168 |
| 114–139 | DOM primitives and model access | `scripts/lib/sheet/controls.js` | 0 | 38 |
| 10–70 | Sheet styles | `scripts/lib/sheet/theme.css` | 0 | 286 |

## Family 24

[`scripts/lib/recording.mjs`](../../scripts/lib/recording.mjs) · 950 original code lines · 985 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 429–560 | Assemble recording report | `scripts/lib/recording.mjs` | 3 | 196 |
| 561–640 | Produce concise and comparison views | `scripts/lib/recording/summary.mjs` | 2 | 149 |
| 151–251 | Classify actions | `scripts/lib/recording/actions.mjs` | 1 | 182 |
| 1–150 | Read and segment recordings | `scripts/lib/recording/events.mjs` | 1 | 205 |
| 315–412 | Classify recording and AI outcomes | `scripts/lib/recording/outcomes.mjs` | 1 | 148 |
| 252–314, 413–428 | Compute step and wait duration | `scripts/lib/recording/steps.mjs` | 1 | 105 |

## Family 25

[`src/content/recorder.js`](../../src/content/recorder.js) · 873 original code lines · 906 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–71, 507–551, 714–800 | Own recorder lifecycle and message delivery | `src/content/recorder.js` | 4 | 234 |
| 237–340, 552–645 | Observe trusted input changes | `src/content/recorder/gestures.js` | 3 | 198 |
| 402–506, 646–713 | Observe page and step transitions | `src/content/recorder/snapshot.js` | 3 | 211 |
| 72–236, 341–401 | Identify recorder targets and labels | `src/content/recorder/targets.js` | 1 | 263 |

## Family 26

[`src/content/trace.js`](../../src/content/trace.js) · 759 original code lines · 792 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–102, 508–526 | Own trace lifecycle and event delivery | `src/content/trace.js` | 4 | 136 |
| 242–460 | Observe page changes and bursts | `src/content/trace/bursts.js` | 2 | 311 |
| 461–507 | Record kit activity | `src/content/trace/kit.js` | 2 | 100 |
| 103–241 | Describe interactions and targets | `src/content/trace/targets.js` | 2 | 245 |

## Family 27

[`scripts/lib/ledger.mjs`](../../scripts/lib/ledger.mjs) · 729 original code lines · 757 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 332–465 | Judge fixes and combine evidence | `scripts/lib/ledger.mjs` | 3 | 150 |
| 466–598 | Report weekly evidence | `scripts/lib/ledger/trends.mjs` | 2 | 259 |
| 244–331 | Resolve build ancestry and fixes | `scripts/lib/ledger/builds.mjs` | 1 | 104 |
| 1–113 | Ledger entries and number tables | `scripts/lib/ledger/parse.mjs` | 1 | 98 |
| 114–243 | Parse and evaluate conditions | `scripts/lib/ledger/patterns.mjs` | 1 | 146 |

## Family 28

[`src/usage.js`](../../src/usage.js) · 721 original code lines · 758 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 481–647 | Emit fill and review events | `src/usage.js` | 3 | 257 |
| 258–439 | Emit settings and field changes | `src/usage/environment.js` | 2 | 147 |
| 440–480 | Step names and rule fingerprint inputs | `src/usage/rules.js` | 1 | 76 |
| 1–257 | Redact and describe intake data | `src/usage/summary.js` | 1 | 278 |

## Family 29

[`server/dashboard.mjs`](../../server/dashboard.mjs) · 695 original code lines · 716 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 298–527 | Render styled dashboard | `server/dashboard.mjs` | 3 | 284 |
| 58–115, 203–268 | Build activity metrics | `server/dashboard/counts.mjs` | 2 | 210 |
| 116–202 | AI outcomes | `server/dashboard/assistant.mjs` | 1 | 129 |
| 1–57, 269–297 | Read and select event sessions | `server/dashboard/sessions.mjs` | 1 | 93 |

## Family 30

[`sidepanel/panel/record.js`](../../sidepanel/panel/record.js) · 644 original code lines · 658 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–171 | Record view navigation | `sidepanel/panel/record.js` | 4 | 166 |
| 352–567 | Apply edits and select units | `sidepanel/panel/record/edits.js` | 3 | 230 |
| 172–351 | Render checks and details | `sidepanel/panel/record/sections.js` | 3 | 262 |

## Family 31

[`scripts/lib/warehouse.mjs`](../../scripts/lib/warehouse.mjs) · 631 original code lines · 645 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 346–376 | Write warehouse snapshot | `scripts/lib/warehouse.mjs` | 3 | 32 |
| 232–345 | Cast events to table rows | `scripts/lib/warehouse/rows.mjs` | 2 | 197 |
| 1–231 | Define schema and views | `scripts/lib/warehouse/schema.mjs` | 1 | 416 |

## Family 32

[`src/plan.js`](../../src/plan.js) · 627 original code lines · 660 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–195 | Compose actions and field plans | `src/plan.js` | 4 | 139 |
| 196–324 | Expand visible field rows | `src/plan/fields.js` | 3 | 148 |
| 325–560 | Evaluate one field rule | `src/plan/step.js` | 2 | 250 |
| 561–627 | Read tracking and redaction terms | `src/plan/reads.js` | 1 | 123 |

## Family 33

[`src/kit/dom.js`](../../src/kit/dom.js) · 625 original code lines · 653 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 500–625 | Page step and receipt detection | `src/kit/dom.js` | 3 | 110 |
| 269–424 | Collect and index controls | `src/kit/dom/controls.js` | 2 | 199 |
| 150–268 | Control labels and legends | `src/kit/dom/labels.js` | 1 | 137 |
| 425–499 | Read and set values | `src/kit/dom/values.js` | 1 | 119 |
| 1–149 | Shadow tree traversal and visibility | `src/kit/dom/tree.js` | 0 | 88 |

## Family 34

[`sidepanel/panel/settings-view.jsx`](../../sidepanel/panel/settings-view.jsx) · 620 original code lines · 634 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 137–254, 290–302 | Settings screen and mount points | `sidepanel/panel/settings-view.jsx` | 3 | 326 |
| 1–108 | Render assistant form controls | `sidepanel/panel/settings/controls.jsx` | 2 | 166 |
| 109–136, 255–289 | Recording controls and status | `sidepanel/panel/settings/recording.jsx` | 2 | 142 |

## Family 35

[`src/kit/locator.js`](../../src/kit/locator.js) · 583 original code lines · 605 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–273 | Compile rules and assign controls | `src/kit/locator.js` | 3 | 283 |
| 398–580 | Select and rank candidates | `src/kit/locator/candidates.js` | 2 | 192 |
| 274–397 | Form row and vehicle matching | `src/kit/locator/rows.js` | 1 | 130 |

## Family 36

[`scripts/lib/proposals.mjs`](../../scripts/lib/proposals.mjs) · 578 original code lines · 587 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 149–171, 350–428 | Run proposals and combine providers | `scripts/lib/proposals.mjs` | 4 | 113 |
| 172–349 | Decisions request and validation | `scripts/lib/proposals/decisions.mjs` | 2 | 211 |
| 1–148 | Luna proposal contract | `scripts/lib/proposals/luna.mjs` | 2 | 187 |
| 429–471 | Render findings | `scripts/lib/proposals/markdown.mjs` | 2 | 76 |

## Family 37

[`src/shared/address.js`](../../src/shared/address.js) · 562 original code lines · 576 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 336–420 | Merge verified address components | `src/shared/address.js` | 3 | 129 |
| 1–219 | Parse addresses and garaging ZIP | `src/shared/address/parse.js` | 2 | 344 |
| 220–335 | Street and unit comparison | `src/shared/address/street.js` | 1 | 103 |

## Family 38

[`src/products/personal-auto/read.js`](../../src/products/personal-auto/read.js) · 560 original code lines · 593 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–105, 393–409 | Read applicant and assemble personal auto intake | `src/products/personal-auto/read.js` | 3 | 109 |
| 106–212 | Read driver rows | `src/products/personal-auto/personal/drivers.js` | 2 | 165 |
| 349–392 | Read residence, insurance and discounts | `src/products/personal-auto/personal/policy.js` | 2 | 98 |
| 213–348 | Read vehicle and lienholder rows | `src/products/personal-auto/personal/vehicles.js` | 2 | 221 |

## Family 39

[`scripts/lib/learn.mjs`](../../scripts/lib/learn.mjs) · 551 original code lines · 558 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 240–501 | Aggregate review candidates and decisions | `scripts/lib/learn.mjs` | 3 | 332 |
| 1–239 | Identify questions and final answer evidence | `scripts/lib/learn/questions.mjs` | 2 | 226 |

## Family 40

[`scripts/lib/answer-key.mjs`](../../scripts/lib/answer-key.mjs) · 550 original code lines · 564 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 294–492 | Prepare and emit the standalone answer sheet | `scripts/lib/answer-key.mjs` | 4 | 276 |
| 147–293 | Verdicts and comparisons | `scripts/lib/key/score.mjs` | 2 | 174 |
| 1–146 | Read key and resolve unit paths | `scripts/lib/key/entries.mjs` | 1 | 114 |

## Family 41

[`sidepanel/panel/pdf-view.js`](../../sidepanel/panel/pdf-view.js) · 538 original code lines · 552 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–141 | Manage PDF bytes and viewer lifecycle | `sidepanel/panel/pdf-view.js` | 5 | 144 |
| 330–499 | Start and clear quote | `sidepanel/panel/pdf/client.js` | 4 | 203 |
| 142–329 | Draw and navigate pages | `sidepanel/panel/pdf/draw.js` | 2 | 205 |

## Family 42

[`src/ai/guardian.js`](../../src/ai/guardian.js) · 533 original code lines · 538 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 386–550 | Run and validate audit | `src/ai/guardian.js` | 3 | 158 |
| 139–385 | Select and sanitize audit evidence | `src/ai/guardian/request.js` | 2 | 228 |
| 1–138 | Coverage and contradiction criteria | `src/ai/guardian/checks.js` | 0 | 152 |

## Family 43

[`sidepanel/sidepanel.js`](../../sidepanel/sidepanel.js) · 507 original code lines · 598 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–62, 302–365 | Compose the panel and restore state | `sidepanel/sidepanel.js` | 6 | 290 |
| 63–301 | Bind panel events | `sidepanel/panel/wire.js` | 5 | 308 |

## Family 44

[`sidepanel/panel/usage.js`](../../sidepanel/panel/usage.js) · 499 original code lines · 506 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 205–482 | Manage recorder messages | `sidepanel/panel/usage.js` | 4 | 340 |
| 1–204 | Coalesce and record edits | `sidepanel/panel/usage/text.js` | 2 | 166 |

## Family 45

[`scripts/lib/ai-score.mjs`](../../scripts/lib/ai-score.mjs) · 497 original code lines · 511 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 237–322 | Summarize scores | `scripts/lib/ai-score.mjs` | 3 | 114 |
| 323–410 | Format score comparisons | `scripts/lib/ai-score/report.mjs` | 2 | 186 |
| 1–236 | Match outcomes and score decisions | `scripts/lib/ai-score/score.mjs` | 2 | 211 |

## Family 46

[`sidepanel/panel/guardian.js`](../../sidepanel/panel/guardian.js) · 464 original code lines · 471 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 157–259, 373–580 | Run reviews and present findings | `sidepanel/panel/guardian.js` | 3 | 253 |
| 1–156, 260–372 | Prepare audit evidence and business years | `sidepanel/panel/guardian/evidence.js` | 1 | 218 |

## Family 47

[`sidepanel/panel/intake.js`](../../sidepanel/panel/intake.js) · 464 original code lines · 478 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–247 | Load and profile intake | `sidepanel/panel/intake.js` | 4 | 267 |
| 332–415 | Verify and apply intake addresses | `sidepanel/panel/intake/address.js` | 3 | 100 |
| 248–331 | Keep and restore work | `sidepanel/panel/intake/recovery.js` | 2 | 111 |

## Family 48

[`sidepanel/usage-log.js`](../../sidepanel/usage-log.js) · 453 original code lines · 460 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–222 | Manage log sessions and storage policy | `sidepanel/usage-log.js` | 4 | 213 |
| 223–413 | Deliver batches and track receipts | `sidepanel/usage/delivery.js` | 3 | 247 |

## Family 49

[`scripts/review.mjs`](../../scripts/review.mjs) · 430 original code lines · 444 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–105, 254–270 | CLI inputs and file writes | `scripts/review.mjs` | 3 | 133 |
| 160–253, 271–279 | Format weekly review | `scripts/review/markdown.mjs` | 2 | 242 |
| 106–159 | Calculate review metrics | `scripts/review/numbers.mjs` | 1 | 69 |

## Family 50

[`src/ai/common.js`](../../src/ai/common.js) · 423 original code lines · 437 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 303–330 | Supply rule evidence and error types | `src/ai/common.js` | 3 | 29 |
| 167–302 | Pseudonymize choices and filter page data | `src/ai/common/privacy.js` | 2 | 212 |
| 1–166 | Determine eligible fields and intake identity | `src/ai/common/eligibility.js` | 1 | 196 |

## Family 51

[`scripts/lib/control-center/analytics.mjs`](../../scripts/lib/control-center/analytics.mjs) · 419 original code lines · 426 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 373–424 | Execute and normalize results | `scripts/lib/control-center/analytics.mjs` | 1 | 74 |
| 1–372 | Named report definitions | `scripts/lib/control-center/analytics/queries.mjs` | 0 | 352 |

## Family 52

[`src/content/carriers/geico-pa.js`](../../src/content/carriers/geico-pa.js) · 415 original code lines · 415 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–524 | Keep the standalone GEICO personal auto page adapter as one injection unit | `src/content/carriers/geico-pa.js` | 0 | 415 |

## Family 53

[`scripts/lib/benchmark.mjs`](../../scripts/lib/benchmark.mjs) · 408 original code lines · 422 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 263–397 | Run and compare benchmark results | `scripts/lib/benchmark.mjs` | 3 | 174 |
| 117–262 | Resolve layout and current answers | `scripts/lib/benchmark/rules.mjs` | 2 | 157 |
| 1–116 | Compare typed and selected answers | `scripts/lib/benchmark/verdicts.mjs` | 1 | 91 |

## Family 54

[`sidepanel/panel/dev-recording.js`](../../sidepanel/panel/dev-recording.js) · 407 original code lines · 414 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 129–310 | Manage recording lifecycle and recovery | `sidepanel/panel/dev-recording.js` | 4 | 249 |
| 1–128 | Render status and capture moments | `sidepanel/panel/recording/moments.js` | 2 | 165 |

## Family 55

[`src/ai/rulebook/progressive.js`](../../src/ai/rulebook/progressive.js) · 407 original code lines · 428 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–12, 95–105 | Assemble ordered rulebook sections and closeout | `src/ai/rulebook/progressive.js` | 2 | 44 |
| 13–32, 58–69 | Business and filing standards | `src/ai/rulebook/progressive/applicant.js` | 0 | 147 |
| 70–94 | Coverage and rates standards | `src/ai/rulebook/progressive/rates.js` | 0 | 116 |
| 33–57 | Vehicle and driver standards | `src/ai/rulebook/progressive/units.js` | 0 | 121 |

## Family 56

[`src/kit/adapter.js`](../../src/kit/adapter.js) · 362 original code lines · 362 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–459 | Keep the adapter runtime boundary | `src/kit/adapter.js` | 0 | 362 |

## Family 57

[`src/products/personal-auto/answers.js`](../../src/products/personal-auto/answers.js) · 261 original code lines · 261 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–425 | Keep shared personal auto answer parsing | `src/products/personal-auto/answers.js` | 0 | 261 |

## Family 58

[`types.js`](../../types.js) · 0 original code lines · 0 projected locally

| Original lines | Responsibility | Proposed path | Rank | Lines |
|---|---|---|---:|---:|
| 1–1857 | Retain global JSDoc contracts | `types.js` | 0 | 0 |
