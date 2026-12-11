# Family: Playwright mock harnesses and e2e scripts

Scope (baseline measured lines / tokens): geico-mock 1987/16585, geico-fixture 1420/12478, luna-mock 1320/9434,
extension-e2e 1157/9609, ai-eval 1119/8610, geico-pa-mock 850/6288, intake-mocks 540/5153, progressive-pa-mock 514/3381,
amwins-mock 395/2742, e2e 251/2401, plus lib/kit.mjs 24 and lib/replay-server.mjs 70. Ten scripts: 9,553 lines, 76,681 tokens.

Prototypes: /private/tmp/claude-501/s/634761222982/scratchpad/arch/proto-mocks/ (measured with m.mjs, pinned Prettier + cloc + tokens.mjs).
None was run in a browser (repo is read-only); rewrites are behavior-preserving by inspection only. All parse (`node --check`).

## What the files really are
Each harness is one long, top-level scenario: carrier-specific steps, element ids, expected values and dated regression
notes. 85-90% of every file is scenario text that exists once. What repeats:
- Across files (small): the page bundle (`field-key.js` + carrier adapter + `kitCode()`, 5 files, 1-7 lines each); loopback
  `server.listen(0,'127.0.0.1')` + origin (5 files, 2-3 lines); the personal-auto intake PDF read (2 files, 7 lines each);
  "only my origin" route (2 files, 3 uses); goto + addScriptTag(KIT) (2 files, 5 uses); `activeStep`/`setStep` (2 files).
- Within a file (larger):
  - geico-pa-mock / progressive-pa-mock: the `failed.length === 0` + `unknown.length === 0` assert pair after every fill
    (12 + 6 pairs, 2-10 measured lines each); `/** @type {HTML…Element} */ (document.getElementById(id)).value|.checked|
    .selectedOptions[0]?.text` once per checked control (56 casts in progressive-pa, 3-5 measured lines each);
    progressive-pa repeats its page setup and its `__raterKit.fill` call for `page2` (the 56/271 self-clone).
  - geico-mock: "new page + pageerror + PRESS init script + refuse route" x5 and "CDP isolated world + `run(expression)` +
    chrome.runtime stand-in" x5 (main, sidePage, noElevenPayments, steadyBeat, interchangeAndGl), ~35 measured lines per copy.
- luna-mock and extension-e2e share only the 3-line service-worker wait; their launches, routes and settings differ on purpose.
- ai-eval is a tested library (97.9% covered, exports are surface), already factored through `runEach`; geico-fixture is a
  one-off fixture builder. No structural family in either.

## Pins and surface
| Pin | What it fixes |
|---|---|
| test/geico-mock-options.test.mjs:36-47 | In scripts/geico-mock.mjs text: `async function fill(` must exist, and the first `const options = {` after it must be an object literal whose top-level keys equal the panel's fill options. So `fill` and its options literal stay in geico-mock.mjs, not in a shared module, and not built by a helper. |
| test/extension-e2e-host.test.mjs:6-48 | Exact source text of scripts/extension-e2e.mjs: `const MOCK_HOST|MOCK_PREFIX|PORTAL_PATH|MOCK_PATH = '…'` literals, the `MOCK_URL` line, `url.hostname !== MOCK_HOST`, `await ctx.route((url) => url.hostname === MOCK_HOST,`, the `route.fetch({ url: \`http://localhost:8792…` line, `const OFFLINE = ['--host-resolver-rules=…', '--no-proxy-server'];`, and `launchPersistentContext(userDir, {… args: [… ...OFFLINE]`. The launch and routing cannot move to a shared "launch the extension" module. Both tests are in text-pinned-tests.tsv. |
| test/new-carrier.test.mjs:93-100 | scripts/intake-mocks.mjs text: `const RUNNERS = {…};` with `name: (` entries, and `arg('carrier', 'both') === 'both' ? Object.keys(RUNNERS)`. |
| test/ai-eval*.test.mjs, test/geico-fixture.test.mjs, tests/characterization/script-reports.test.mjs | Import ai-eval.mjs and geico-fixture.mjs exports (FAKE, PREFILLS, TOKEN_PATTERNS, privacyFindings, run*…): names and parameters fixed; ai-eval is also spawned with `--replay`. |
| test/pagekit, package, geico-pa, dev-tools tests | Import `kitCode` (lib/kit.mjs) and `createReplayServer` (lib/replay-server.mjs): unchanged by the proposal. |
| test/skill-drift.test.mjs:7-32 | The path scripts/e2e.mjs is watched (path must stay). |
| package.json (hashed) + refactor_audit/e2e.sh | `mock:amwins [--reversed]`, `mock:geico`, `mock:geico-pa`, `mock:progressive-pa`, `mock:luna [out-dir]`, `e2e [--fixtures --renumber --update --headed]`, `e2e:extension` (+ `E2E_DEFAULTS`, `E2E_CHANNEL`), `test:intakes`, `ai:eval`: script paths, flags, exit codes and printed summaries stay. |
| scripts/amwins-mock.mjs, geico-mock.mjs import `../test/resolution-check.mjs` | Shared code may not move into test/ (excluded folder); this existing import stays as is. |

## Candidates

| # | Shared module / change | Holds | Files touched | Gross removed | New code | NET lines | NET tokens | Blocker | Basis |
|---|---|---|---|---|---|---|---|---|---|
| 1 | new `scripts/lib/mock-page.mjs` + progressive-pa-mock rewrite | `root`, `headed`, `src`, `pageBundle(files)`, `personalAutoRecord()`, `listenLocal(server)`, `onlyOrigin(target, origin)`, `openWithKit(page, url, kit)`, `activeStep(page)`, `setStep(page, name)`, `assertClean(report, label)`, `readControls(page, {name: [kind, id]})`; in the mock, one `fillOn(page, record)` for both pages | progressive-pa-mock.mjs | 514 -> 376 = -138 (tokens 3381 -> 2342) | +58 lines / +602 tokens (module, counted once in row 1) | -80 | -437 | none (file untested, not text-pinned) | measured (full-file prototype) |
| 2 | same module, geico-pa-mock | bootstrap, `assertClean` (12 pairs), `openWithKit`, step helpers | geico-pa-mock.mjs | 850 -> 788 = -62 (tokens 6288 -> 5480) | 0 (module above) | -62 | -808 | none | measured (full-file prototype) |
| 3 | file-local helpers in geico-mock: `mockPage()`, `refuse`, `extensionWorld(page, worldName)`, `HEARING_CHROME` / `DEAF_CHROME` | the 5 copies of page setup and isolated-world evaluate | geico-mock.mjs | 1987 -> 1903 = -84 (tokens 16585 -> 15891) | included | -84 | -694 | test/geico-mock-options.test.mjs:44 (respected: `fill` and its `options` literal untouched) | measured (full-file prototype) |
| 4 | `pageBundle` / `listenLocal` in amwins-mock, intake-mocks (`kitFor`), e2e, luna-mock | 6-line bundle joins, 2-line listen | 4 files | about -12 | 0 | -12 | about -100 | new-carrier.test.mjs:93 (RUNNERS untouched) | estimate (line shapes read in formatted copy) |
| 5 | luna-mock's own static file server -> `createReplayServer(root)` | 15-line server | luna-mock.mjs | about -15 | 0 | -15 | about -110 | not strictly identical: replay server adds charset, 403/405 and builds pagekit.js on request; needs a `mock:luna` run to accept | estimate, conditional |
| 6 | geico-pa-mock: readers for `window.__…Clicks` counters and `sec.querySelector(id).value` | repeated counter/cast reads in 8a-8e and chain | geico-pa-mock.mjs | about -20 to -30 | about +8 | -15 to -20 | about -150 | none | estimate |

Measured total (rows 1-3): 3,351 -> 3,125 incl. the new module = **-226 lines, -1,939 tokens**.
With estimates (rows 4-6): about **-270 lines (range -250 to -290), about -2,300 tokens**.
That is 2.8% of the ten scripts' 9,553 lines and 3.0% of their tokens; 0.29% of the repository baseline.

Notes on honesty of the measured numbers:
- progressive-pa: 54 of the 138 lines come from splitting three mixed value-reading blocks into `readControls(...)` plus a
  small `page.evaluate` for the odd entries (two evaluates where there was one; page state is static between them). Without
  that split the file measures 441 (-73), and the family total is about -160 measured.
- Part of the progressive-pa gain is casts that Prettier wraps over 3-5 lines; tokens fell 31% there, so it is not a
  formatting-only effect. `readControls`' in-page readers may need two JSDoc param types under checkJs (+2 lines).
- Comment placement (the dated `TNI standards (#649, TNI 2026-12-09)` note in adVals) must be kept beside its entries in a real edit.

## Rejected
- **One data-driven "carrier mock runner"** (steps + expected values as a table for geico-pa / progressive-pa / amwins / geico):
  each step has its own preconditions, mid-step agent actions, held-advance reasons and regression traps; a table would
  either hide that logic in data (forbidden) or need a callback per step, which is the current code. Net <= 0.
- **Shared "launch the extension" module for luna-mock + extension-e2e**: extension-e2e's launch, OFFLINE args and routes are
  text-pinned (extension-e2e-host.test.mjs:27-47); with one remaining user the module saves nothing. Overlap is 3 lines.
- **Moving `fill` / fill options into a shared module** (geico-mock, amwins-mock, intake-mocks, PA mocks): each passes a
  different option set on purpose, and geico-mock's is pinned to the panel's by geico-mock-options.test.mjs.
- **geico-pa `columnValues(tbody, cells)`** replacing the twin in-page `colSel` / `colVal`: prototyped
  (rejected-geico-pa-columnValues.mjs), 791 vs 788 lines: the wrapper costs what the duplicate saved. Net +3.
- **Moving scenario data or assertions into test/fixtures or JSON**: logic into excluded folders / data. Not allowed.
- **Sharing the sample `record` between amwins-mock and geico-mock**: different synthetic clients on purpose (recorded quotes).
- **ai-eval, geico-fixture, e2e.mjs, extension-e2e body, luna-mock body**: no repeated structure beyond a few 4-6 line
  windows (clones-norm50); luna-mock already funnels its 86 checks through `verify`. Nothing above about 10 lines each.

## Family total
Realistic net: **about -270 measured lines and -2,300 tokens (about 3%)**, of which -226 / -1,939 is prototype-measured.
The family cannot contribute meaningfully to a 50% cut under the stated rules: the harnesses are single-use scenario text.
