# Family: carrier definitions and page adapters

Scope (measured lines / tokens at baseline): `src/carriers/*.js` 11,190 / 61,999; `src/ai/rulebook/*.js`
1,364 / 4,245; `src/concepts.js` 212 / 792; `src/content/carriers/*.js` 1,127 / 8,763. Total 13,893 lines.

Prototypes and checker: `/private/tmp/claude-501/s/634761222982/scratchpad/arch/proto-carriers/`
(`geico-pa.proto.js`, `progressive-pa.proto.js`, `eq.mjs`, `records.json`). Classifier:
`/private/tmp/claude-501/s/634761222982/scratchpad/arch/classify.mjs`. Nothing in the repository was touched.

## 1. What the measured lines are

AST classification of the Prettier-formatted copy (code lines only; "row" = an object literal with a
`concept`/`name` and at least three rule keys):

| File | Measured | Rule rows (count) | Row lines: braces | one-line properties | multi-line properties (functions) | Helper functions | Tables/consts | Imports |
|---|---|---|---|---|---|---|---|---|
| progressive.js | 3,402 | 202 | 410 | 1,638 | 117 | 376 | 777 | 84 |
| geico.js | 2,788 | 138 | 290 | 1,098 | 113 | 727 | 481 | 79 |
| geico-pa.js | 2,024 | 81 | 162 | 700 | 185 | 696 | 259 | 22 |
| progressive-pa.js | 1,614 | 111 | 222 | 801 | 171 | 295 | 98 | 27 |
| amwins.js | 1,362 | 84 | 171 | 550 | 19 | 331 | 255 | 36 |
| Total | 11,190 | 616 | 1,255 | 4,787 | 605 | 2,425 | 1,870 | 248 |

- 6,647 lines (59%) are rule rows; 4,787 of those are single `key: value,` lines. The source writes
  most rows on one long line (progressive.js is 1,399 raw lines); Prettier at 100 columns puts one
  property per line. That expansion, not duplicated logic, is why the family measures 11k.
- Row shapes are a long tail: the most common key set covers 16 of 84 rows (AmWINS), 14 of 81
  (GEICO PA), 5 of 138 (GEICO), 28 of 111 (Progressive PA), 11 of 202 (Progressive). There is no
  dominant shape a single constructor could take over.
- Normalized-clone hits in these files, the rulebook and `concepts.js` are table shape (rows with
  the same keys), as the brief suspected, except the cases listed below.

## 2. What pins and rules allow

- No test reads `src/carriers/*`, `src/ai/rulebook/*` or `src/concepts.js` as text
  (`refactor_audit/pins/test-reach.tsv`: 0 in `tests_reading_text_via_url`); they are imported.
- The engine reads rule properties by name (`src/plan.js:336-345`, `typeof rule.x === 'function'`).
  Key order and the exact key set do matter in one place: `ruleErrorStep` copies a rule's
  non-function entries (`src/plan.js:317`), and `refactor_audit/surface.mjs` hashes each export's
  JSON form. So a factory must emit the same keys in the same order and never add an
  `undefined`-valued key. No code reads a rule function's `length`.
- A new module-private helper changes no surface. A new export in `src/` passes
  `test/unused-exports.test.mjs` if it is referenced, and `test/boundaries.test.mjs` restricts only
  `src/shared/`, the engine list and `src/products/`; `src/carriers/` may import from
  `src/products/personal-auto/`. But a new export does add an entry to the surface snapshot (an
  addition, not a change): the prototypes below need none.
- AGENTS.md: `kind: 'standard'` rulebook entries and dated TNI comments record decisions. Every
  factory below keeps each row's values, `tni` ids and comments where they are.

## 3. Candidates

Measured = prototype formatted with the pinned Prettier and counted with cloc and `tokens.mjs`.
Equivalence check (`eq.mjs`): original and prototype modules imported side by side; same export
names and arities; the carrier object's keys in the same order at every depth; every non-function
value equal; every rule and action function called on 8 records (undefined, null, empty and 5
synthetic personal-auto records with blank, unmappable and boundary values) with equal results or
equal throws; exported helpers called on those records' drivers and vehicles. GEICO PA: 248 rows,
5,232 function comparisons, all equal; `JSON.stringify` of the carrier object identical.
Progressive PA: 370 rows, 5,608 comparisons, all equal. Typecheck and the repository's tests were
not run on the prototypes (read-only repository).

| # | Candidate | Files | Net lines | Net tokens | Blocker | Basis |
|---|---|---|---|---|---|---|
| C1 | GEICO PA in-file helpers: `answered(fn)` spreads `source`/`value`/`note` from one resolver (16 rows); `agents(concept, field, name, note)` for agent-only choice rows inside the driver and vehicle builders (14 rows); `discount(...)` (3 rows); `deductible(...)` (2); `liabilityRule`/`uninsuredRule` with shared `limit(part)` (4 rows); `licenseFacts()` shared prologue of `substantialLicenseHistory` and `geicoAgeFirstLicensed` | `src/carriers/geico-pa.js` | -197 (2,024 to 1,827, -9.7%) | -1,415 (12,010 to 10,595, -11.8%) | none | measured, behaviour-checked |
| C2 | Progressive PA: `leftAlone(concept, steps, selector, name)` for 27 `ignore: true` rows, `deductible(...)` for comp/coll | `src/carriers/progressive-pa.js` | -45 (1,614 to 1,569, -2.8%) | -338 (-3.5%) | none | measured, behaviour-checked |
| C3 | Progressive PA, rest: `answered` on 2 more rows, rideshare/delivery pair, the two gender rows, UM kind/ignore helper | same | about -25 | about -200 | none | estimate from C1's per-pattern yield |
| C4 | AmWINS: `UNDERWRITING_NO = Object.keys(UNDERWRITING_CONCEPTS)`, a `standardBool(concept, tni, name, label, value)` row helper (16 rows), `std:` amount rows (4) | `src/carriers/amwins.js` | about -55 | about -350 | readability is borderline: five positional strings per row (see below) | estimate (inventory 24 + about 2 lines per row) |
| C5 | Progressive: tile-note helper, comp/coll deductible rule for vehicle and trailer rows, `standardChoice` for about 10 "Not selected" rows | `src/carriers/progressive.js` | about -60 | about -400 | same as C4 | estimate (inventory 32 + rows) |
| C6 | GEICO: inventory items only; no repeated shape above 5 rows | `src/carriers/geico.js` | about -25 | about -150 | none | estimate (inventory 22) |
| C7 | `filingsQuoted` (identical) and the federal-filing note shared by AmWINS and Progressive, into `src/answers/` | amwins.js, progressive.js, one `src/answers/` module | about -6 | about -60 | the two notes are worded differently on purpose; only `filingsQuoted` is identical. New export appears in the surface snapshot | estimate |

Family total that is allowed: about -410 lines and -2,900 tokens (3.7% of `src/carriers`, 3.0% of
the whole family's 13,893 lines). Measured part: -242 lines, -1,753 tokens.

What the two prototypes teach about the estimates:
- A factory pays when it replaces computed properties or closes over loop context (C1: 14 `agents`
  rows went from 11 lines to 1-7 each; `answered` saves 2 lines and about 12 tokens a row).
- A factory that only renames a fixed key set pays about 1 line a row: the call's arguments exceed
  100 columns, so Prettier prints one argument per line (C2: 27 rows, 7 lines to 6 or 1). The token
  cut is real (keys and colons go) but the line cut is small. C4 and C5 are of this kind, so their
  numbers should not be raised.

## 4. Rejected

| Idea | Why not | What it would have removed |
|---|---|---|
| One generic positional `rule(concept, steps, selector, name, kind, ...)` or tuple rows for all 616 rows | Line-cramming by another name: it removes key names to beat the formatter, hides which value is which, and needs a decoder per shape (long tail of shapes). Tokens would fall too, but only because the keys are gone. Forbidden by "no line-cramming, no clever metaprogramming" | up to about 2,500-2,900 of the 4,787 one-property lines |
| Rules as JSON or another data file | "No logic hidden in strings/JSON/config"; `data-files.csv` is measured to show it | - |
| One shared rule set for GEICO PA and Progressive PA, or for the three commercial carriers | Different pages, selectors, options and standards (`ownershipBucket` vs `geicoOwnershipLength`, `vehicleDeductible` vs `geicoVehicleDeductible`, `priorBiTier` vs `geicoPriorBiChoice` return different options; BI/PD value differs: GEICO `{ not }` pick vs Progressive `shortSplitBi`). The shared parsing already lives in `src/products/personal-auto/answers.js` | 0 |
| Rulebook entry factory (`standard(id, text)`) in `src/ai/rulebook/` | Entries are prose; a call saves about 1 line each (text exceeds the width) and removes the `kind: 'standard'` marker AGENTS.md names as the record of a TNI decision | about 250 lines, formatting effect |
| `src/concepts.js` | A frozen map of 200 concept sentences; the clone hit is the map's own shape | 0 |
| Shared file for the page adapters' network tracker (`ensureNetTracker`, `src/content/carriers/progressive-pa.js:303-376` and `geico-pa.js:436-508`, 88 raw lines each, 20 differing lines) | Adapters are classic scripts with no imports; `pageAdapter` in the carrier config is one path, injected as `[carrier.pageAdapter]` at `sidepanel/panel/fill.js:52`, `usage.js:228`, `dev-recording.js:132`. `test/geico-pa-adapter.test.mjs:84,214` and `test/progressive-pa-adapter.test.mjs:63` run each adapter file alone in a vm (line 214 with nothing else), and `test/geico-pa-adapter.test.mjs:616` pins the per-carrier global `__raterGpaNet`. A second file would change the config format and the tests' load. The only legal host is `src/content/field-key.js` (already injected with every adapter), which would put network tracking in the field-key script of every carrier and world: not one responsibility | about 60 net |
| `STEPS` maps and caption helpers shared across adapters | Same loading pin; other adapter clones are under 20 lines | under 20 |

## 5. Bottom line for the family

- Allowed and worth doing: about 410 of 13,893 measured lines (3.0%), about 2,900 tokens. Half of
  it is one file (GEICO PA), which is the only carrier written with the repeated
  `X(...).source / .value / .note` pattern (16 rows; Progressive PA has 4, the commercial carriers 0).
- The family cannot be halved without the positional or data encodings in the rejected table:
  59% of its lines are rule rows that are already one row per question and differ on purpose.
- If the adapter loading pin were lifted (tests that run an adapter alone, and `pageAdapter` as a
  single path), about 60 more lines. If positional rows were accepted, about 2,500-2,900 more
  lines, at the cost of readable rule tables.
