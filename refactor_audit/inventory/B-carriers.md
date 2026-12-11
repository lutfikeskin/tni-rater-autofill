### `src/carriers/progressive.js` — raw 1398 lines, measured 3402 code lines
Purpose: Progressive Commercial Auto (Duck Creek / ForAgentsOnly) rule table: per-page fill rules, intake helper answers, and the Rates/Add Vehicle/Add Driver click actions.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-48 | header comments and imports | essential | 16 imports, all referenced | 0 |
| 2 | 49-66 | std value formatters (umCsl, deductible, rental, medPay) and constants | essential | used by rules and by `std` metadata | 0 |
| 3 | 67-202 | insured-with-Progressive, registered name, vehicle ZIP/ownership, excluded driver, ELD vendor, claims mention | essential | TNI decision comments dated 2026-10-07 to 2026-12-08 | 0 |
| 4 | 203-241 | incident rows, hazmat placard, radius, attached equipment | essential | TNI comments 2026-10-19 / W48-04 | 0 |
| 5 | 242-267 | cargo, federal filing intent | essential | filingsIntent from answers/filings.js already shared | 0 |
| 6 | 268 | `filingsQuoted` (`"${String(r.operations.filingsWhich ...).slice(0, 40)}"`) | duplicated | identical one-liner at `src/carriers/amwins.js:387`; cross-file, the shared reading is intentional (TNI, 2026-11-07, "shared by the carriers") | 1 (cross-file, move to answers/filings.js) |
| 7 | 269-277 | `federalFilingNote`: intent.open cases to a note | duplicated | same branches as `src/carriers/amwins.js:389-397`, differing only in wording; one shared `federalFilingNote(r, wording)` in answers/filings.js | 6 (cross-file) |
| 8 | 278-333 | filings page, GL limit/notes, GL answers | essential | TNI decisions W48 / 2026-10-20 | 0 |
| 9 | 334-363 | trailer interchange limits, notes, warnings | essential | shared util.js helpers already used | 0 |
| 10 | 364-401 | business type (expediter/freight/popup list) | essential | TNI 2026-10-28 / 2026-11-05 comments | 0 |
| 11 | 402-452 | BECA popup, structure, USDOT verify | essential | TNI 2026-10-26 / 2026-10-28 | 0 |
| 12 | 453-496 | NTL/rates constants, action selectors | essential | unique selectors (CARGO_SECTION, GL_SECTION, ...) | 0 |
| 13 | 497-524 | SAFE_LABEL_RULES (reviewed label fallbacks) | essential | rules array; read by generic-rules check | 0 |
| 14 | 525-545 | VEHICLE_TILES, TRAILER_TILES, trailerTile | essential | tile maps per intake type | 0 |
| 15 | 546-552 | `trailerTileNote` (no type / no tile / unmatched type notes) | duplicated | same shape as `vehicleTileNote` 561-568 in this file; one `tileNote(kind, type, tiles)` helper | 4 |
| 16 | 553-560 | `isReefer`, `vehicleTile` | essential | Reefer rule (TNI) | 0 |
| 17 | 561-568 | `vehicleTileNote` | duplicated | counted at row 15 (same helper) | 0 |
| 18 | 569-583 | `vehicleTypeNote`, `onPage` helper | essential | used by every onPage group | 0 |
| 19 | 584-625 | `sections`, `supportedClasses`, `replaceChoices`, buttons header | essential | config | 0 |
| 20 | 626-771 | `actions` array (USDOT verify, Verify Address, Add Vehicle/Driver/Trailer, cargo/GL/interchange "+", Rates, Print) | essential | each action has a distinct id, selector and verify | 0 |
| 21 | 772-860 | vehiclePages, unitPager, trailer/driver lists, quoteSteps, premiumPages, agentPages, stopPages, advance | essential | config | 0 |
| 22 | 861-1271 | rules for BusinessOwnerInfo, NoHit, MoreAboutBusiness, Filings, AddVehicle, AddTrailer, AddDriver | essential | each `q` is a distinct Duck Creek question; TNI decisions in comments | 0 |
| 23 | 1272-1275 | vehicle comp/coll deductible rules | duplicated | same shape as trailer-row comp/coll 1339-1342; one `deductibleRule(scope, q, name)` factory | 0 (counted at row 25) |
| 24 | 1276-1338 | vehicle coverages (UM, BI/PD, PIP, medpay, rental, roadside, cargo, GL, interchange) | essential | distinct questions and TNI standards | 0 |
| 25 | 1339-1342 | trailer-row comp/coll deductible rules | duplicated | pairs with 1272-1275 under the factory above (gross 4, factory call 2, net 2) | 2 |
| 26 | 1343-1398 | trailer-row rental/fire-theft/value, ChangePaymentPlan, PrintEmailFax, SaveQuote, TellUsWhatHappened, AdditionalDetails, `};` | essential | unique questions | 0 |

Total removable (raw): 13 of 1398. Pinned by tests: no test reads this file's text (only imports; test/std-metadata holds `std` rules by behaviour); rule names, notes and `std` metadata must stay byte-identical. Row 15 counts 4 net after the shared helper; cross-file rows 6-7 need the shared helper in answers/filings.js (not in this scan's scope).

---

### `src/carriers/geico.js` — raw 1652 lines, measured 2788 code lines
Purpose: GEICO commercial auto (sales.geico.com/quote) rule table: business, owner, vehicle/trailer, driver and coverage questions by data-model name, plus unit-add and Recalculate/print actions.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-50 | header comments | essential | comments only | 0 |
| 2 | 51-65 | imports | essential | all imported names used | 0 |
| 3 | 66-101 | STEPS, URL regexes, form conditions (VEHICLE_FORM, TRAILER_FORM, ...) | essential | used by `on()` and `whenShown` | 0 |
| 4 | 102-125 | list selectors, `on()`, `fact()`, `quote()` | essential | helpers used throughout | 0 |
| 5 | 126-135 | Armed Forces course answer | essential | W44-32 / W50-02 | 0 |
| 6 | 136-160 | USDOT status and notes | essential | TNI 2026-10-26/27 comments | 0 |
| 7 | 161-198 | current GEICO commercial policy, describe notes | essential | TNI 2026-10-26 / W49-04 | 0 |
| 8 | 199-236 | for-hire classes, notesLine, noUnless, team driving, placard | essential | noUnless is already the shared factory | 0 |
| 9 | 237-289 | filings type/notes, FILING_WORDS, filing boxes | essential | answers/filings.js reading | 0 |
| 10 | 290-296 | NTL hold comment | essential | comment | 0 |
| 11 | 297-335 | owner name, DOB, MAX_NAME notes | essential | TNI 2026-10-27 V4 comments | 0 |
| 12 | 336-364 | ownership type, phone, street, RECORD note | essential | companyStructure shared | 0 |
| 13 | 365-380 | unit number/type notes | essential | GEICO Unit Type list | 0 |
| 14 | 381-399 | OWNER_IDENTITY rules (shared by Business & Owner and Vehicles steps) | essential | reused via `...OWNER_IDENTITY` | 0 |
| 15 | 400-450 | vehicle/trailer lookups, VIN, type mapping, customization context | essential | TNI 2026-10-21 comments | 0 |
| 16 | 451-467 | customization (attached equipment) logic and notes | essential | W43-30 notes | 0 |
| 17 | 468-473 | `noValueNote`, `valueSource` | essential | used by 3 customization rules | 0 |
| 18 | 474-479 | `customizationValue` and its note for the vehicle | duplicated | structurally the same as trailer 480-486 (equipTrailer vs equipVehicle, count); one factory `customizationFor(unit)` | 2 |
| 19 | 480-486 | `trailerCustomizationValue` and its note | duplicated | pairs with 474-479 (counted there) | 1 |
| 20 | 487-517 | physical damage notes, DEDUCTIBLE, UM limits, PAY_PLAN | essential | TNI W43-17/18/33, W47-03, W48-11 | 0 |
| 21 | 518-536 | distance bands and notes | essential | "501 miles" long-haul rule | 0 |
| 22 | 537-541 | personal use | essential | W43-30 | 0 |
| 23 | 542-556 | parking rules (`parking(unit)`) | essential | shared per unit | 0 |
| 24 | 557-574 | driverOf, listedDriver, driversKnown | essential | owner/driver TNI V4 | 0 |
| 25 | 575-617 | omittedDriver, driverMissing, owner form notes, driverNote | essential | TNI T1/V1/V3 | 0 |
| 26 | 618-625 | relationship to business | essential | TNI standard Employee | 0 |
| 27 | 626-653 | SR-22 owner/driver, excludedWarn | essential | TNI W43-34 | 0 |
| 28 | 654-660 | startBucket (years in business) | essential | GEICO band | 0 |
| 29 | 661-687 | currentAuto, employees | essential | TNI 2026-10-21/26 | 0 |
| 30 | 688-708 | yearsWithInsurer, GEICO_TENURE | essential | TNI 2026-10-26/27 | 0 |
| 31 | 709-719 | currentAutoNote, yearsNote | essential | notes text | 0 |
| 32 | 720-741 | BI_LIMITS map, currentBi | essential | exact option map | 0 |
| 33 | 742-753 | other liability (GL) | essential | TNI standard None | 0 |
| 34 | 754-778 | liability coverage type, NTL | essential | maintainer 2026-10-26 | 0 |
| 35 | 779-809 | medpay / PIP decisions, `pipKept` | essential | TNI W44-26, W50-01, W51-05 | 0 |
| 36 | 810-818 | reefer breakdown | essential | TNI standard | 0 |
| 37 | 819-832 | motor truck cargo choice and notes | essential | noCargoDeductible shared | 0 |
| 38 | 833-843 | household goods | essential | TNI W43-30 | 0 |
| 39 | 844-855 | `cargoNo`, MOBILE_HOMES, LIVE_ANIMALS | essential | TNI W43-23 | 0 |
| 40 | 856-879 | commodities table | essential | ordered COMMODITIES | 0 |
| 41 | 880-890 | GL limit and notes | essential | GL_LIMITS | 0 |
| 42 | 891-920 | trailer interchange limits, types, warnings | essential | INTERCHANGE_TYPES map | 0 |
| 43 | 921-931 | card selectors, sectionsOpened/Limits | essential | Quote & Coverages cards | 0 |
| 44 | 932-961 | ROW_COVERAGES text, RENTAL, DOWNTIME, ROW_CONCEPTS, ROW_NEEDS, withNeeds | essential | used by ROW_COVERAGES rules | 0 |
| 45 | 962-1004 | addUnit, chooseUnit, `named()` | essential | unit list actions | 0 |
| 46 | 1005-1006 | blank / JSDoc | essential | — | 0 |
| 47 | 1007-1088 | config: display, hosts, pressInPage, unitLists, actions (addUnit, chooseUnit, noOtherDriver) | essential | config | 0 |
| 48 | 1089-1147 | actions: openCargo, openInterchange, openGl, ntlLease, recalculate, morePayPlans, printProposal | essential | distinct selectors and verifies | 0 |
| 49 | 1148-1167 | advance (Continue) config | essential | config | 0 |
| 50 | 1168-1196 | stopButtons (USDOT Number, GEICO referral) | essential | TNI W43-27, W44-04 | 0 |
| 51 | 1197-1224 | stopSteps, finishedBy, stepNotes, newQuestionsOnlySteps | essential | config | 0 |
| 52 | 1225-1229 | comments | essential | — | 0 |
| 53 | 1230-1254 | gateway rules (ZIP, USDOT, product, gateway controls) | essential | GATEWAY_OFF scope | 0 |
| 54 | 1255-1296 | Business Class & USDOT rules | essential | TNI 2026-10-21 | 0 |
| 55 | 1297-1307 | USDOT record / has-USDOT rules | essential | W43-24 | 0 |
| 56 | 1308-1333 | Business & Owner Info rules | essential | TNI 2026-10-26/27 | 0 |
| 57 | 1334-1336 | owner SSN (never filled) | essential | — | 0 |
| 58 | 1337-1350 | vehicle-or-trailer chooser answer; stated amount | essential | W43-14 | 0 |
| 59 | 1351-1395 | vehicle form rules (VIN, year/make/model, type, customization, parking, facts) | essential | distinct GEICO questions | 0 |
| 60 | 1396-1413 | trailer form rules | essential | W48-05, W49-21 | 0 |
| 61 | 1414-1426 | owner's Drivers & Incidents form (license state, SR-22, CDL) | essential | TNI W44-25 / W49-16 | 0 |
| 62 | 1427-1429 | owner-drives rule on the owner's form (W49-16) | duplicated | near-copy of 1326-1327 and 1453-1454; a shared `ownerDrivesRule(extra)` gains only ~1 line | 0 |
| 63 | 1430-1432 | Armed Forces course rule (owner form) | essential | W44-32 | 0 |
| 64 | 1433-1452 | Add Driver rules (name, DOB, license state, relationship, CDL, SR-22) | essential | distinct questions | 0 |
| 65 | 1453-1454 | owner-drives rule on Add Driver | duplicated | counted with row 62 (no net gain: stays) | 0 |
| 66 | 1455-1458 | owner mobile phone and Armed Forces (Add Driver) | essential | W43-29 | 0 |
| 67 | 1459-1494 | Additional Business Info rules | essential | distinct questions | 0 |
| 68 | 1495-1496 | section comment | essential | — | 0 |
| 69 | 1497-1523 | Quote & Coverages: payment plan, liability, NTL limit | essential | W43-18/32 | 0 |
| 70 | 1524-1529 | `UninsuredMotorist` (UM BI) rule with `std` | duplicated | same shape as 1530-1535 (UMBI, UIMBI); one `umRule(q, ask, what)` factory | 2 |
| 71 | 1530-1532 | `UninsuredMotoristUmbi` rule | duplicated | counted with row 70 | 1 |
| 72 | 1533-1535 | `UnderinsuredMotorist` (UIMBI) rule | duplicated | counted with row 70 | 1 |
| 73 | 1536-1541 | UM deductible, UM type | essential | TNI 2026-10-27 | 0 |
| 74 | 1542-1544 | PD liability, UMPD (agent's facts) | essential | W43-33 | 0 |
| 75 | 1545-1575 | stacked UM, medpay, basic/additional PIP, PIP options, ROW... through extended PIP | essential | pipKept decisions | 0 |
| 76 | 1576-1589 | ROW_COVERAGES mapping: nested ternary over 8 coverage suffixes | over-engineered | one 5-branch ternary chain on `suffix`; a per-suffix table of `{ name, tni, source, value }` expresses the same rows | 5 |
| 77 | 1590-1591 | per-vehicle customization value (Quote & Coverages) | essential | comment: asked on Rates per vehicle | 0 |
| 78 | 1592-1593 | per-vehicle customization value/note | duplicated | copies 1363-1364 with a different scope; share one const | 1 |
| 79 | 1594-1596 | vehicle value without customizations; cost new | essential | — | 0 |
| 80 | 1597-1650 | cargo questions, interchange, hired/non-owned facts, GL questions | essential | TNI 2026-10-28 | 0 |
| 81 | 1651-1652 | closing | essential | — | 0 |

Total removable (raw): 13 of 1652. Pinned by tests: no test reads this file's text; `std` metadata (test/std-metadata.test.mjs) and rule names/notes must stay byte-identical. Estimated net of new helpers. Rows 18-19 and 70-72 count the shared-factory saving only. Dead-code scan: no unused top-level names. Cross-carrier look-alikes (interchange, filings notes, owner rules) are essential here, not duplicates.

---

### `src/carriers/geico-pa.js` — raw 1427 lines, measured 2024 code lines
Purpose: GEICO Personal Auto (sales.geico.com/quote, React/GDS app) rule table: Policyholder, Current Insurance, Vehicle, Driver, License History, Groups and Quote Summary rules, plus the vehicle/driver add actions and the Print Quote Proposal click.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-54 | header comments and imports | essential | — | 0 |
| 2 | 55-72 | step names, URL regexes, stop notes | essential | used by rules | 0 |
| 3 | 73-92 | `geicoPaUnitNumber` (Apt # box) | essential | MAX_UNIT_LENGTH rule | 0 |
| 4 | 93-103 | `hasValidLicenseNumber`, NO_INS/MILITARY/GROUP regexes, GEICO_DEDUCTIBLES | essential | used by rules | 0 |
| 5 | 104-203 | GEICO_PROVIDERS list, EXACT_PROVIDER map, PROVIDER_ALIASES, `geicoProviderChoice` | essential | exact 90-item list | 0 |
| 6 | 204-231 | `geicoPriorYearsChoice` opening mappings | essential | TNI D-rules | 0 |
| 7 | 232 | `return { value: null, source: 'fact', note: "Years with current insurer ... couldn't be mapped" }` | duplicated | same literal at 252, 261, 270, 277; one `unmapped(raw)` helper | 1 |
| 8 | 233-251 | year-range mappings | essential | distinct regex branches | 0 |
| 9 | 252 | same unmapped literal (month range) | duplicated | counted at row 7 | 1 |
| 10 | 253-260 | month/year range | essential | — | 0 |
| 11 | 261 | same unmapped literal | duplicated | counted at row 7 | 1 |
| 12 | 262-269 | year range | essential | — | 0 |
| 13 | 270 | same unmapped literal | duplicated | counted at row 7 | 1 |
| 14 | 271-276 | open-ended years | essential | — | 0 |
| 15 | 277 | same unmapped literal | duplicated | the helper keeps one copy: 0 | 0 |
| 16 | 278-315 | PRIOR_BI_STATE_MIN_NOT, `geicoPriorBiChoice` | essential | exact limit mapping | 0 |
| 17 | 316-362 | `hadInsuranceLast30Days`, `policyExpiration` | essential | W50-05 | 0 |
| 18 | 363-457 | `geicoOwnershipLength`, `geicoVehicleUse`, `geicoAnnualMileageBand/Choice` | essential | GEICO bucket mapping | 0 |
| 19 | 458-532 | relationship, education, employment, `geicoPriorYears` helpers | essential | TNI D12/D13 | 0 |
| 20 | 533-546 | `substantialLicenseHistory` prologue (state check, typeof year, dob regex, dob/year checks) | duplicated | same prologue as 575-588 (`geicoAgeFirstLicensed`); one `licenseInputs(d, today, subject)` helper | 6 |
| 21 | 547-574 | `substantialLicenseHistory` age calc; `geicoAgeFirstLicensed` JSDoc | essential | boundary-year logic | 0 |
| 22 | 575-588 | `geicoAgeFirstLicensed` prologue | duplicated | pairs with 533-546 | 6 |
| 23 | 589-607 | `geicoAgeFirstLicensed` age range check | essential | D-rule range check | 0 |
| 24 | 608-643 | `isFullCoverageVehicle`, `geicoVehicleDeductible` | essential | D15 | 0 |
| 25 | 644-676 | `gatewayRules` | essential | gateway ZIP and product rules | 0 |
| 26 | 677-751 | `policyholderRules` | essential | TNI standards | 0 |
| 27 | 752-784 | `currentInsuranceRules` opening rules (currently insured, provider) | essential | — | 0 |
| 28 | 785-787 | prior provider (current) triple `source/value/note` from `geicoProviderChoice` | boilerplate | one `fromResult(fn)` helper maps `{source,value,note}` from a result object | 2 |
| 29 | 788-792 | prior provider rule (ignore) | essential | — | 0 |
| 30 | 793-795 | prior provider (previous) triple | boilerplate | as row 28 | 2 |
| 31 | 796-800 | years-with-provider rule | essential | — | 0 |
| 32 | 801-803 | years with insurer triple | boilerplate | as row 28 | 2 |
| 33 | 804-810 | BI limit rule | essential | — | 0 |
| 34 | 811-813 | BI limit triple | boilerplate | as row 28 | 2 |
| 35 | 814-818 | expiration rule | essential | — | 0 |
| 36 | 819-821 | expiration triple | boilerplate | as row 28 | 2 |
| 37 | 822-826 | last-30-days rule | essential | — | 0 |
| 38 | 827-829 | last-30-days triple | boilerplate | as row 28 | 2 |
| 39 | 830-832 | end of currentInsuranceRules | essential | — | 0 |
| 40 | 833-836 | `vehicleColumnRules` header | essential | — | 0 |
| 41 | 837 | `const missing = (r) => !vehicleAt(r, i)` | boilerplate | same as `missing` at 948, 1071; one shared `unitMissing` helper | 1 |
| 42 | 838-898 | vehicle column rules (VIN, year/make/model, safety, body style, ownership) | essential | distinct questions | 0 |
| 43 | 899-901 | ownership-length triple | boilerplate | as row 28 | 2 |
| 44 | 902-937 | primary use, commute, business use, mileage-related | essential | — | 0 |
| 45 | 938-940 | annual mileage triple | boilerplate | as row 28 | 2 |
| 46 | 941-943 | end of vehicle rules | essential | — | 0 |
| 47 | 944-947 | `driverColumnRules` header | essential | — | 0 |
| 48 | 948 | `missing` for drivers | boilerplate | counted at row 41 | 1 |
| 49 | 949-971 | driver name, DOB, gender, marital status | essential | — | 0 |
| 50 | 972-974 | relationship triple | boilerplate | as row 28 | 2 |
| 51 | 975-978 | relationship rule tail | essential | — | 0 |
| 52 | 979-981 | education triple | boilerplate | as row 28 | 2 |
| 53 | 982-998 | military / government affiliation rules | essential | TNI D-rules | 0 |
| 54 | 999-1001 | employment triple | boilerplate | as row 28 | 2 |
| 55 | 1002-1043 | industry, occupation, license status, excluded driver, facts | essential | — | 0 |
| 56 | 1044-1064 | good student / student away / defensive course: three 7-line blocks with the same `source`/`value` shape | boilerplate | one `discountRule(field, name, flag)` factory; same shape in progressive-pa 541-560 | 11 |
| 57 | 1065-1070 | end of driver rules | essential | — | 0 |
| 58 | 1071 | `missing` for license history | boilerplate | counted at row 41 | 1 |
| 59 | 1072-1075 | `licenseHistoryDriverRules` opening | essential | — | 0 |
| 60 | 1076-1078 | substantial license history triple | boilerplate | as row 28 | 2 |
| 61 | 1079-1083 | license history rule tail | essential | — | 0 |
| 62 | 1084-1086 | age first licensed triple | boilerplate | as row 28 | 2 |
| 63 | 1087-1095 | month/year first licensed, end of rules | essential | — | 0 |
| 64 | 1096-1111 | `groupsRules`, `quoteSummaryVehicleRules` header | essential | — | 0 |
| 65 | 1112-1115 | `quoteSummaryVehicleRules` opening | essential | — | 0 |
| 66 | 1116-1123 | Vehicle N Comprehensive deductible | duplicated | same as 1124-1131 (Collision); one `deductibleRule(label, field, name)` factory | 3 |
| 67 | 1124-1131 | Vehicle N Collision deductible | duplicated | counted at row 66 | 3 |
| 68 | 1132-1140 | Emergency Road Service (full coverage) | essential | TNI W43-17 | 0 |
| 69 | 1141-1150 | Rental reimbursement (full coverage) | essential | TNI W43-22 | 0 |
| 70 | 1151 | end of vehicle rules | essential | — | 0 |
| 71 | 1152-1159 | customer-advised acknowledgement | essential | — | 0 |
| 72 | 1160-1180 | Bodily Injury Liability rule (select, split parse, note) | duplicated | 1181-1201 (PD) is the same rule with `.pd`; one `liabilityRule(side)` factory | 8 |
| 73 | 1181-1201 | Property Damage Liability rule | duplicated | counted at row 72 | 8 |
| 74 | 1202-1204 | medical payments (keep default) and A1 comment | essential | — | 0 |
| 75 | 1205-1221 | UMBI "lower to match BI" rule | duplicated | 1222-1238 (UMPD) has the same kind/ignore/value shape; shares factory with row 72 | 6 |
| 76 | 1222-1238 | UMPD "lower to match PD" rule | duplicated | counted at row 75 | 6 |
| 77 | 1239-1246 | purchased claim forgiveness; `quoteSummaryRules` tail | essential | — | 0 |
| 78 | 1247-1251 | `geicoPaActions` header | essential | — | 0 |
| 79 | 1252-1268 | addVehicle sequential action (columns 2-4) | boilerplate | pairs with 1274-1290; one `addSequential(kind, idx)` factory | 4 |
| 80 | 1269-1273 | driver-action comment and opener | essential | TNI: marital status timing | 0 |
| 81 | 1274-1290 | addDriver sequential action | boilerplate | counted at row 79 | 4 |
| 82 | 1291-1300 | incidentsReview action | essential | — | 0 |
| 83 | 1301-1311 | editCoverages action | essential | — | 0 |
| 84 | 1312-1325 | recalculate action | essential | — | 0 |
| 85 | 1326-1336 | printProposal action | essential | — | 0 |
| 86 | 1337-1338 | end of actions | essential | — | 0 |
| 87 | 1339-1427 | `geicoPa` export: config, advance, stopSteps, display, rules array | essential | — | 0 |

Total removable (raw): 89 of 1427 (gross rows sum to 98; minus 9 for the new helper definitions: unmapped 2, BI/UM 2, triple 4, unitMissing 1). Pinned by tests: no test reads this file's text (tests import it). Rule names, notes and `std` metadata must stay byte-identical. Self-clone data (`same file` 48-67 ~ 48-67, 1116-1147, etc.) is mostly rule-table shape, not logic: the real duplicated logic is rows 7-22, 66-76, 79-81 and the discount trio (row 56). Dead-code scan: no unused top-level names.

---

### `src/carriers/progressive-pa.js` — raw 947 lines, measured 1614 code lines
Purpose: Progressive Personal Auto (ForAgentsOnly, Angular SPA) rule table: Named Insured, Products (vehicles), Household Members (drivers), Additional Details, Coverages and Portfolio rules, plus the vehicle/driver/VIN actions.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-48 | header comments and imports | essential | — | 0 |
| 2 | 49-119 | vehicle use, non-employed, ownership bucket, vehicleUse, annual mileage band, years licensed | essential | Progressive option lists | 0 |
| 3 | 120-257 | priorLimitDollars, BI tier table and `priorBiTier`, priorTenureBand, license hold note, shortSplitBi, UM_BI_CONTROLS, vehicleDeductible, constants | essential | TNI 2026-12-07 comments | 0 |
| 4 | 258-268 | namedInsuredRules opening | essential | — | 0 |
| 5 | 269-274 | named insured gender rule | duplicated | same shape as driver gender 458-463; counted there | 0 |
| 6 | 275-309 | named insured rest (name, email, phone, address, residence) | essential | — | 0 |
| 7 | 310-316 | productVehicleRules header | essential | — | 0 |
| 8 | 317-327 | vehicle type rule | essential | pre/post 1981 | 0 |
| 9 | 328-337 | VIN and decoded-field rules | essential | — | 0 |
| 10 | 338-364 | ownership length, primary use, commute days, commute miles | essential | — | 0 |
| 11 | 365-371 | rideshare/TNC rule | duplicated | same shape as delivery 372-378 (name, concept, note text differ); one `rideshareRule(sel, concept, name, note)` | 3 |
| 12 | 372-378 | delivery rule | duplicated | counted at row 11 | 2 |
| 13 | 379-397 | annual miles rule | essential | — | 0 |
| 14 | 398-399 | end of vehicle rules | essential | — | 0 |
| 15 | 400-426 | productsRules (effective date, named operator, lienholder/interest) | essential | — | 0 |
| 16 | 427-428 | blank / JSDoc | essential | — | 0 |
| 17 | 429-431 | driverRowRules header | essential | — | 0 |
| 18 | 432 | `missing` for drivers | essential | counted at row 46 | 0 |
| 19 | 433-440 | driver name and middle/suffix rules | essential | — | 0 |
| 20 | 441-447 | relationship rule | essential | — | 0 |
| 21 | 448-457 | second named insured, DOB, SSN | essential | — | 0 |
| 22 | 458-463 | driver gender rule | duplicated | same shape as 269-274; one `genderRule(selector, pick, name)` | 3 |
| 23 | 464-473 | employment rule | essential | — | 0 |
| 24 | 474-482 | occupation rule | essential | — | 0 |
| 25 | 483-489 | auto driver status (excluded) | essential | — | 0 |
| 26 | 490-503 | license type and status | essential | — | 0 |
| 27 | 504-511 | license state and number | essential | — | 0 |
| 28 | 512-527 | SR-22 and military mention | essential | — | 0 |
| 29 | 528-540 | years licensed | essential | — | 0 |
| 30 | 541-546 | mature driver discount (matureCourse) | boilerplate | three 6-line blocks with the same `source`/`value` shape (541, 548, 555); one `discountRule(field, flag, name)` factory | 3 |
| 31 | 547 | read-only senior driver field | essential | — | 0 |
| 32 | 548-553 | distant student discount | boilerplate | counted at row 30 | 3 |
| 33 | 554 | read-only student location field | essential | — | 0 |
| 34 | 555-560 | good student discount | boilerplate | counted at row 30 | 3 |
| 35 | 561-567 | read-only good student, incident code/date ignores | essential | — | 0 |
| 36 | 568-703 | additionalDetailsRules (insured today, prior carrier, BI limit, tenure, drivers ack, paperless, residents, residence, renters, animal, compliance, PIP claims, spinoff, multipolicy) | essential | TNI W52-05 comments | 0 |
| 37 | 704-707 | coverageVehicleRules header | essential | — | 0 |
| 38 | 708 | `missing` for vehicles (coverage rules) | boilerplate | same as `missing` at 314; one shared `unitMissing` helper | 1 |
| 39 | 709-757 | liability display, UM/UIM flatMap, BI/PD rule, UMPD/medpay keep-default | essential | TNI 2026-12-08 | 0 |
| 40 | 758-765 | Vehicle N Comprehensive deductible | duplicated | same shape as 766-773; one `deductibleRule` factory | 3 |
| 41 | 766-773 | Vehicle N Collision deductible | duplicated | counted at row 40 | 3 |
| 42 | 774-793 | roadside, PVP, equipment, payoff, snapshot | essential | — | 0 |
| 43 | 794-818 | coveragesAndPortfolioRules (vehicles spread, accident forgiveness, deductible savings, bill plan, portfolio) | essential | — | 0 |
| 44 | 819-821 | progressivePaActions header | essential | — | 0 |
| 45 | 822-823 | comment | essential | — | 0 |
| 46 | 824-839 | addVehicle sequential action | boilerplate | pairs with addDriver 854-869; one `addSequential` factory | 3 |
| 47 | 840-853 | verifyVin action (per vehicle) | essential | — | 0 |
| 48 | 854-869 | addDriver (household member) sequential action | boilerplate | counted at row 46 | 3 |
| 49 | 870-879 | recalculate action | essential | — | 0 |
| 50 | 880-891 | emailPrint action and close | essential | — | 0 |
| 51 | 892-947 | config: url, layout, quoteSteps, advance, stopSteps, display, rules array, actions | essential | — | 0 |

Total removable (raw): 30 of 947. Pinned by tests: no test reads this file's text; rule names and notes must stay byte-identical. Cross-carrier look-alikes (ownership bucket vs geicoOwnershipLength, vehicleDeductible vs geicoVehicleDeductible, priorBiTier vs geicoPriorBiChoice) are different option sets and outputs: essential. Dead-code scan: no unused top-level names.

---

### `src/carriers/amwins.js` — raw 779 lines, measured 1362 code lines
Purpose: AmWINS Admitted Placement commercial auto (single-page application) rule table: Insured Info, Drivers, Vehicles, Coverages and Underwriting rules, plus the Import Data, Save & Continue and Submit-stop actions.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-51 | header comments | essential | comments only | 0 |
| 2 | 52-62 | imports; `HAZ_HAUL` is imported from `../util.js` on its own line (56) as well as in the 55 import | boilerplate | two import lines from the same module | 1 |
| 3 | 63-68 | umK, @import | essential | — | 0 |
| 4 | 69-135 | entity type, years in business, class search, freight helpers | essential | TNI 2026-10-09/27 | 0 |
| 5 | 136-206 | disclosure text, trailer line, bad VIN notes, body type | essential | TNI 2026-10-08/26 | 0 |
| 6 | 207-253 | gender, license year, excluded driver, license number | essential | TNI 2026-10-10 | 0 |
| 7 | 254-255 | LEFT_AS_IS | essential | — | 0 |
| 8 | 256-262 | UNDERWRITING_NO list (22 strings) | duplicated | keys are identical, same order, to UNDERWRITING_CONCEPTS 263-271 (checked); replace with `Object.keys(UNDERWRITING_CONCEPTS)` | 6 |
| 9 | 263-271 | UNDERWRITING_CONCEPTS | essential | concept per question | 0 |
| 10 | 272-335 | NTL/filings notes, hazmat, radius, loss-history fields | essential | TNI 2026-10-26/27, W48-04 | 0 |
| 11 | 336-386 | authority age, tenure bands, filing intent, filing notes head | essential | TNI 2026-10-26/27 | 0 |
| 12 | 387 | `filingsQuoted` | duplicated | identical to `src/carriers/progressive.js:268`; cross-file, move to answers/filings.js | 1 |
| 13 | 388 | JSDoc | essential | — | 0 |
| 14 | 389-397 | `federalFilingNote` | duplicated | same intent.open branches as `src/carriers/progressive.js:269-277` (wording differs); one shared helper | 6 |
| 15 | 398-399 | liability / cargo note aliases | essential | — | 0 |
| 16 | 400-476 | EXCLUSIONS, filing regexes, onlyStateFilings, filingLine, filings-required standard | essential | TNI 2026-10-26/27, 2026-11-07 | 0 |
| 17 | 477-530 | perRow (row sections, VIN witness), config header | essential | — | 0 |
| 18 | 531-578 | actions (addDriver x3, riskState, Open New Application, Import Data, defaultNo), advance, finishedAt, rowSections | essential | — | 0 |
| 19 | 579-777 | rules: Insured Info, Drivers, Vehicles, Coverages, Underwriting (std rules, loss history map, exclusions map, prior carriers) | essential | `std`, exclusion and loss-row maps already factored | 0 |
| 20 | 778-779 | rules close and export | essential | — | 0 |

Total removable (raw): 14 of 779. Pinned by tests: `std` metadata (test/std-metadata.test.mjs) and rule names/notes must stay byte-identical; no test reads this file's text. Rows 8 and 14 need their output strings unchanged. Rows 12 and 14 are cross-file duplicates of progressive.js rows 6-7 (the shared filings reading is intentional per the TNI 2026-11-07 comment). Dead-code scan: no unused top-level names.

---

### `src/ai/rulebook/progressive.js` — raw 105 lines, measured 407 code lines
Purpose: Progressive's part of the TNI rulebook (pages, options, state exceptions, Progressive-only standards) as `RulebookPart` data.

| # | raw lines | responsibility | category | evidence | est. removable raw code lines |
|---|-----------|----------------|----------|----------|-------------------------------|
| 1 | 1-7 | header comments, imports, @import | essential | — | 0 |
| 2 | 8-12 | export opening, title, sections opening | essential | — | 0 |
| 3 | 13-103 | 13 section objects with rule records (`{ id, kind, text }`), each rule a unique id and a TNI decision text | essential | data table; each record is a distinct rule id; a factory would not shorten the literal form | 0 |
| 4 | 104-105 | section close, export close | essential | — | 0 |

Total removable (raw): 0 of 105. Pinned by tests: rule ids and text are read by the AI rulebook and by tests of the rulebook; keep byte-identical. Nothing in this file duplicates code: it is data.

---

## Summary of estimates (raw code lines)

| file | raw lines | removable | duplicated (within file) | cross-file duplicated | boilerplate | over-engineered | dead |
|------|-----------|-----------|--------------------------|-----------------------|-------------|-----------------|------|
| src/carriers/progressive.js | 1398 | 13 | 6 | 7 | 0 | 0 | 0 |
| src/carriers/geico.js | 1652 | 13 | 8 | 0 | 0 | 5 | 0 |
| src/carriers/geico-pa.js | 1427 | 89 | 46 | 0 | 43 | 0 | 0 |
| src/carriers/progressive-pa.js | 947 | 30 | 14 | 0 | 16 | 0 | 0 |
| src/carriers/amwins.js | 779 | 14 | 6 | 7 | 1 | 0 | 0 |
| src/ai/rulebook/progressive.js | 105 | 0 | 0 | 0 | 0 | 0 | 0 |
| **total** | **6308** | **159** | **80** | **14** | **60** | **5** | **0** |

Method: each file read in full; top-level names checked for unused use (none); tests checked for source-text pins (none on these files). Estimates are net of the helper definitions a shared form would add; ±30%. Cross-file rows (filings notes shared by progressive.js and amwins.js) need a change outside this scan's scope.
