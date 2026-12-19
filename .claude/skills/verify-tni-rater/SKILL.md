---
name: verify-tni-rater
description: >-
  Drive TNI Rater Autofill the way an agent would: the packaged side panel on
  the AmWINS mock, the GEICO, Progressive and personal-auto carrier mocks, the
  Luna mock, and the panel preview, with this repo's Playwright harnesses and
  never the user's Chrome. Use when verifying a fill, panel, or quote-page
  change, or when asked to prove the extension works.
---

# Verify TNI Rater Autofill

Never drive the Chrome profile the human loaded the extension into: it holds their settings, OpenAI key and usage queue. Every harness here starts its own Chromium with a temporary profile.

Live carrier sites are out of scope unless the human asked for a live quote. Never bind, buy, submit, order reports (MVR, CLUE) or sign, in a mock or anywhere else.

Read [features/README.md](features/README.md), then the file for the feature you touched, and prove that feature. One feature is enough when the change is local; a change to the fill engine or the panel's shared code proves every feature that runs it.

## Launch

Run the doctor first (below), then start only what its `NOT READY` line for your lane names:

| Doctor says it lacks | Start | Ready when |
| --- | --- | --- |
| `chromium` | `npx playwright install chromium` (once per machine) | the doctor no longer lists it |
| `vite`, or "playwright missing" | `npm ci` | the doctor no longer lists it |
| `package` or `fresh package` | `npm run package` | it prints `dist/tni-rater-autofill-<version>.zip` and exits 0 |
| `replay` (panel lane) | `node scripts/replay.mjs` in the background. Keep its PID, which is the process listening on 8792. | it prints `Open http://localhost:8792/test/replay/` |
| preview (preview lane) | `node node_modules/vite/bin/vite.js` in the background. Keep its PID. | `http://127.0.0.1:5180/preview/` answers |

- **mocks lane:** nothing to start. Each mock and replay script runs its own server on a free port.
- **panel lane:** `npm run e2e:extension` doesn't start the replay; it expects it already listening on 8792, a port built into it. So a machine has one replay at a time.
  - If the doctor says 8792 is this checkout's replay, reuse it.
  - If it belongs to another checkout or to something else, stop and ask. Don't start a second one, and don't kill it.
- **The app's preview pane:** in `.claude/launch.json`, `replay` and `panel-preview` start the same two servers.

**A package built before your change proves the old code.** The doctor calls a package current when no packaged file has changed since the commit the package names: `manifest.json`, `background.js`, `icons/`, `sidepanel/`, `src/`, `vite.config.js` and the lockfile. That commit can be older than HEAD. Otherwise, run `npm run package`.

**What `dist/tni-rater-autofill` is.** It is the unpacked copy: channel `unpacked`, with developer parts such as the recording card shown. `npm run e2e:extension` loads it unless `E2E_EXT_DIR` names the extracted store ZIP (see [store-and-defaults](features/store-and-defaults.md)). Both are packaged builds; the preview is not.

## Doctor

Run it before the first drive, and whenever anything looks off:

```bash
node .claude/skills/verify-tni-rater/scripts/doctor.mjs          # every lane; exit 0 when all are ready
node .claude/skills/verify-tni-rater/scripts/doctor.mjs panel    # one lane: mocks, luna, panel or preview
```

It is read-only. Per lane it prints `READY <lane>`, or `NOT READY <lane>: <what is missing>` with the fix on the lines above. It checks:
- Playwright's Chromium;
- whether the package was built from the code as it is now (it reads the commit the package names);
- who owns 8792 and 5180;
- the Node version, which CI pins at 22. Another version is no reason to stop. If a run fails only on your machine, compare it with the same job in the latest `checks.yml` run before blaming the change.

## Drive

Prefer these scripts. They click the real controls and fail on a wrong answer, a missing hold, a submit or a request off the machine.

| Feature | Command | Lane | Pass (exit 0 and) | Time |
| --- | --- | --- | --- | --- |
| Packaged panel on AmWINS | `npm run e2e:extension -- <dir>` | panel | last line starts `OK:` | ~0.5–2 min |
| Store ZIP, agent defaults | see [store-and-defaults](features/store-and-defaults.md) | panel | last line starts `OK:` | ~0.5–2 min each |
| AmWINS rules, no panel | `npm run mock:amwins` | mocks | `All <n> answers as expected.` | ~20 s |
| GEICO commercial | `npm run mock:geico` | mocks | `All <n> answers as expected; …` | ~1.5 min |
| Progressive commercial | `npm run e2e -- --fixtures` | mocks | `No regressions.` | ~2 min |
| GEICO personal auto | `npm run mock:geico-pa` | mocks | `GEICO PA Phase 3 mock OK: …` | ~1 min |
| Progressive personal auto | `npm run mock:progressive-pa` | mocks | `Progressive PA mock OK: …` | ~20 s |
| Luna, mocked OpenAI | `npm run mock:luna -- <dir>` | luna | `Luna mock: <n> checks passed.` | ~1 min |
| Panel from source | `npm run preview` | preview | a look only, never a proof | — |

A failure exits 1:
- the panel run prints `FAILED: …`;
- the commercial mocks list `<n> problem(s):`;
- the personal-auto mocks throw an `AssertionError`.

Several mock lanes can run side by side, since each takes its own port. On a slow machine run them one at a time before calling a failure real.

Don't write a new Playwright script when one of these covers the path. If you must drive the panel yourself, start a **new** persistent Chromium that loads `dist/tni-rater-autofill`, as `scripts/extension-e2e.mjs` does. Take its handles (`#file`, `#fill`, `#details-row`, `#pop-out`, `#dock-back`, `#settings-btn`) and its waits from that script, and wait on the panel and the mock, never a sleep. Give it initials first (`agent` in the stored `settings`, as that script does): without them, a PDF waits behind the panel's "Your initials" question.

## Evidence

Make one folder per run: `reviews/verify-tni-rater/<yyyy-mm-dd>-<what>/`. The folder is git-ignored. Into it go:
- **Output.** Each command's stdout and stderr (`> <file> 2>&1`), as `<feature>.txt`. `<feature>` is the feature file's name, such as `fill-amwins`.
- **Exit codes.** Each command's exit code, in `summary.txt` as `<feature> exit=<code>`.
- **Screenshots.** `e2e:extension` and `mock:luna` write theirs, under names of their own, to the folder you pass. The `<feature>.txt` beside them says which run they belong to.
- **The Progressive report.** `npm run e2e` writes its report to `reviews/e2e-<date>.md`; copy it in.

Report the sub-feature IDs a run covered (such as `amwins-hold`) in your summary, not in file names.

Proof standards:
- **Drive the agent's path.** PDF in, Fill this page, the hold, the trusted answer, no Submit. Don't write to `chrome.storage` to fake a filled page.
- **Keep usage local.** It must reach only the throwaway server a script starts; a request off localhost fails the run.
- **Name the surface you drove.**
  - A mock pass is not a live GEICO, Progressive or AmWINS quote.
  - The carrier mocks and replays run the fill engine without the packaged panel: never report them as a panel proof.
  - The preview runs the panel from source with a stand-in for `chrome.*`, so it proves neither the packaged extension nor a carrier.
- **Report gaps as failures.** A lane doctor calls NOT READY is a failure with that reason; don't mark the feature verified through another command.

## Cleanup

Stop only what this run started, by the PID you kept (the replay, the preview), with a plain `kill <pid>`. Never kill by name. Then confirm the port is free:
- after the replay, `doctor.mjs panel` says `replay down`;
- after the preview, it says `preview port 5180 free`.

The harnesses close their own Chromium and throwaway servers.

Leave alone:
- the human's Chrome;
- `dist/`;
- a replay or preview you didn't start;
- `reviews/verify-tni-rater/`: the evidence outlives the run.

## Helpers

`scripts/doctor.mjs` is the only helper. Its invocation is under Doctor.

## Upkeep

When a change alters what a mapped feature does, update that feature's file in the same PR. A full audit of the map against the code and a live drive is `/maintain-verification-skill`. `npm test` checks the map's shape. `npm run skills:drift` flags a PR that changes a script named here and leaves this skill as it was.

## Live quotes

Give the human a loadable `dist/tni-rater-autofill` from `npm run package`, with its version (`manifest.json`) and the commit doctor reports. A live run is the human's to do, or to ask for. The mocks don't stand in for one.
