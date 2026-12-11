# Family findings: control center (web vs terminal) and CSS

Baseline measured lines / tokens: control center family 6,720 / ~55.5k (app.js 1,729/13,770; tui-view.mjs 1,434/13,068;
app.css 1,479/5,821; analytics.mjs 419/983; rest small). CSS: sidepanel.css 4,278/18,699; app.css 1,479/5,821; inline
`<style>` in guide.html (78 formatted lines), answer-key-sheet.html (277), preview/index.html (78).

## Family 1: control center

### How it is served and pinned
- `scripts/control-center/index.html` loads `/app.js` with `type="module"`; app.js already imports `./charts.js`.
  `scripts/control-center.mjs:28-33` serves a fixed `FILES` map (`/`, `/app.js`, `/charts.js`, `/app.css`) from
  `scripts/control-center/`; CSP is `script-src 'self'`. So the browser CAN import one more ES module, but only if a
  `FILES` entry is added (a new static path; `refactor_audit/baseline/surface.json` "routes" lists only server/ routes, so
  no snapshot pins it, but it is a new served path: maintainer's call). Node code under `scripts/lib/control-center/` can
  import a file from `scripts/control-center/` by relative path.
- Tests: `test/control-center.test.mjs:420-470` drives `createScreen` and matches terminal text (`7d 197 · 30d 487`,
  `Step 2 of 3: …`, `1:2\d · last time 1:35`, `running: Refresh everything 2/3 · 1:2\d`, `GEICO lower 1`);
  `:311` drives `handler` (routes, token). `tests/characterization/control-center.test.mjs` covers center/github/options
  only. No test imports or reads app.js, charts.js, app.css or index.html (test-reach.tsv: 0/0/0). app.js is untested, so
  any change to it is unverified by the suite: a reason to move little.

### Computed twice (web app.js raw lines / tui-view.mjs raw lines)
| Function | app.js | tui-view.mjs | Same? |
|---|---|---|---|
| `money` | 22 | 51 | identical |
| `pct` | 23 | 50 | identical |
| `dur` | 40 | 61 | identical |
| `clock` | 489-494 | 126-131 | identical |
| `runProgress` | 497-512 | 133-146 | identical, web returns one more field (`done`) |
| `n0` | 21 | 49 | DIFFERENT: TUI rounds first |
| `ago` | 24-32 | 52-60 | DIFFERENT wording ("5 min ago" vs "5m ago"), TUI takes `now` |
| carrier names | 12-13 `CARRIERS` | findings.mjs `carrierName` | DIFFERENT labels ("GEICO PA" vs "GEICO personal auto") |
| `MIN_N` | 9 (copy, with a comment naming the source) | imported from analytics.mjs | same value; analytics.mjs imports node/duckdb code, not browser-loadable |
| `table` + column lists | 59-75, 153-196 | 281-332 `SPECS` | DIFFERENT columns, headings (TUI abbreviates: "Decl.", "Chg %"), widths, cell kinds; web cells are closures drawing SVG |

### Renderer-specific (not shareable)
Everything else. The two views are not two renderings of one view model: they show different cards (web has Sales, Quote
lookup, record view, drop-a-PDF; TUI has 5 views, big-number KPIs with different titles and windows: "Quotes · 24h" vs
"Quotes this week"), different chart primitives (SVG strings in charts.js vs `tui` frame drawing with rect splitting),
different text. A shared view-model would have to carry two sets of titles/columns/kinds, i.e. it would be two tables in
one file, not a consolidation. Rejected.

### Self-clones
- tui-view.mjs lines 34-43 (`inks()`: `name: s({ fg: C.x, bg })` ×40) and 281-304 (`SPECS`, 24 rows of
  `[key, heading, width, kind]`): table shape, not logic. A loop over colour names would be metaprogramming for ~10 lines
  and loses `bold` exceptions. Essential.
- analytics.mjs: `ANALYTICS` is 24 `{title, read, sql}` entries, SQL in template strings (983 tokens for 419 lines).
  Table shape. The SQL repeats `count(*) FILTER (WHERE …)` phrases; composing SQL from JS fragments would hide logic in
  strings and risks the numeric test at test/control-center.test.mjs:70. Essential.

### Candidate (prototype-measured)
| Shared module | Holds | Files touched | Gross removed | New module | NET lines | NET tokens | Blocker / risk | Basis |
|---|---|---|---|---|---|---|---|---|
| `scripts/control-center/format.js` | `money`, `pct`, `dur`, `clock`, `runProgress` (web version, superset) | app.js (-34), tui-view.mjs (-33), control-center.mjs (+1 `FILES` entry) | 67 | 35 (+1) | **-31** | **-343** | New static path `/format.js` (not in any snapshot; adds a served file). TUI test :458-462 pins the text and still passes by construction (bodies identical). app.js side unverified by tests. | measured: proto-cc/before vs after, 3,355/28,495 → 3,324/28,152 |

Family 1 realistic net: **-31 lines (0.5% of the family), -343 tokens**. Without the new static path: 0.

### Rejected
- One view-model for web and TUI: different content, columns, wording (see above); terminal text pinned at
  test/control-center.test.mjs:436-462.
- Unifying `ago`, `n0`, carrier labels: changes visible output (TUI "m ago", rounding; web "GEICO PA").
- Sharing `MIN_N` with app.js: analytics.mjs is not browser-loadable; moving the constant to a browser file inverts the
  dependency (lib → web folder) for 1 line.
- server/dashboard.mjs has its own `pct(n, of)` (different signature, deployed separately in server/): not shareable.
- Other `pct`/`clock` copies in scripts/ (bakeoff-score, benchmark, ai-cases, ai-score, lib/ai-score, lib/proposals,
  learn-rules, lib/recording): outside this family; 4 distinct one-line shapes, each used once or twice; ~5 lines total.

## Family 2: CSS

### How each sheet loads
- `sidepanel/sidepanel.css`: `<link>` from sidepanel.html (extension page, packaged; test/package.test.mjs:55 lists it).
- `sidepanel/guide.html`: inline `<style>`, 7 own custom properties (5 share a NAME with sidepanel.css but a different
  value, 1 same); built as a separate Vite input (vite.config.js:101, pinned by test/panel/help-link.test.jsx:30).
- `scripts/control-center/app.css`: served by the localhost control center (`FILES`), 35 custom properties, 6 equal to
  the panel's.
- `scripts/lib/answer-key-sheet.html`: inline style in a file a script emits standalone (15 own properties, 0 shared).
- `preview/index.html`: inline style, dev preview only (5 own properties).
Four load contexts, four token sets. Identical rules between app.css and sidepanel.css: 5 (`*`, `[hidden]`,
`h1, h2, h3, p`, `button, input, select, textarea`, `button`), 16 measured lines; 48 selectors share a name but differ in
declarations. A shared sheet would need a new static path, a second `<link>` in two pages and a packaging change to save
<16 lines. Rejected.

### Tests that read CSS text
sidepanel.css only (app.css and the inline styles are unread): test/focus-rings.test.mjs:9-24 (selector lists of every
`overflow: hidden` rule; a merged selector list must be in NO_CONTROLS or the inset rule), test/panel-contrast.test.mjs:10
(hex tokens; exact one-line rules at :43-48), test/sidepanel-safety.test.mjs:4998 (`.past .change` rule ends
`{ display: none; }`), :8544, :11396-11402 (exact `.foot {`, `.view {`, `\nbody {`), :11626-11628, :13049-13056 (exactly
ONE rule may name `.carrier-logo`), test/pagekit.test.mjs:1031, test/panel/feed-view.test.jsx:229,
test/panel/screen-view.test.jsx:102. These match the raw one-line source form, so the file cannot be reformatted or have
pinned rules regrouped; they do not affect the measured count (Prettier expands either way).

### Identical-declaration rule blocks (script: proto-cc/cssdup.py, on the formatted copy, same @media context)
Saving per merged rule = its declaration lines + 1 closing brace (each selector keeps its own line).
| File | Rules | Upper bound, ignoring cascade | Heuristic (no clashing rule in between shares a class/id/tag with the moved rule) | Order-safe proven |
|---|---|---|---|---|
| sidepanel.css | 726 | 405 lines | 308 | **17** |
| app.css | 290 | 75 lines | 38 | **4** |
"Order-safe proven" = between the two rules no rule at all declares the same property or a shorthand/longhand of it
(selector-independent, so sound without a DOM). The heuristic tier is NOT proof: specificity ties between unrelated-looking
selectors on the same element (e.g. `.x[hidden]`-style and state classes) are exactly what it misses; proving it needs a
rendered-DOM diff of every panel state, which the frozen tests do not provide.
Shape of the upper bound: 248 of 405 lines are one-declaration rules (`display: none`, `color: var(--…)`, `display:
grid`) scattered across components; merging them means selector lists that join unrelated components, far from the
component they style. That trades the file's by-component layout for 2 lines each (about 6 tokens each): it is
de-structuring, not simplification, and reads as count-chasing.
No selector is declared twice in the same context in sidepanel.css (0) and once in app.css (`.seg`, different
declarations). No exact duplicate rules in either file.

### Dead selectors (every class/id in each sheet grepped as a whole word over src/, sidepanel/, scripts/, server/,
preview/, test/, tests/, plus template-built prefixes)
- sidepanel.css (382 names): only `.setup-more` and `.src-how` unreferenced, no dynamic prefix. Already in dead_code.md.
- app.css (151 names): none provable. `.h0`…`.h5` are built (`h${level}` charts.js:98, app.js:420); `c-*`, `span-*`,
  `t-*` are built from data (`c-${tone}`, `span-${n}`, `t-${type}`): cannot be ruled out statically.

### Custom properties
Repeated values are already tokens (78 in sidepanel.css, 35 in app.css). Nothing to gain.

### Candidates
| Change | Files | NET lines | NET tokens | Blocker / risk | Basis |
|---|---|---|---|---|---|
| Delete `.setup-more`, `.src-how` | sidepanel.css | -7 (as dead_code.md / inventory: 30 incl. their inventory's other items) | ~-25 | none (proof in dead_code.md) | counted in the inventory already; do not double count |
| Merge order-safe identical blocks | sidepanel.css | -17 | ~-60 | must avoid pinned rules (focus-rings :17-23 selector lists; safety :13053 one `.carrier-logo` rule) | script-measured |
| Merge order-safe identical blocks | app.css | -4 | ~-15 | untested file | script-measured |
| Heuristic merges | sidepanel.css / app.css | up to -291 / -34 more | ~-900 / -100 | not provable without a rendered-DOM comparison; cuts across components | estimate, NOT recommended |
| Shared base sheet panel + control center | 2 sheets, 2 pages, server FILES, package | <-16 gross, ~0 net | ~0 | new served path, packaging; different token values | rejected |

Family 2 realistic net: **-21 lines, about -75 tokens** (beyond the two dead selectors the inventory already counts).
Ceiling if the maintainer accepted unproven cross-component merges verified by eye/e2e only: about -345 lines
(6% of 5,757 CSS lines), about -1.1k tokens (4%).

## Bottom line
- Control center: -31 lines / -343 tokens (measured prototype), conditional on one new static path. No shared view-model.
- CSS: -21 lines / ~-75 tokens provable; ~-345 lines ceiling with unproven merges. No cross-sheet sharing; no new dead
  selectors.
- Together: about -52 measured lines of 12,477 in these two families (0.4%).
