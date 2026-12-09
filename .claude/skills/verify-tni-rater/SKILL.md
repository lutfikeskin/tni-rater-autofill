---
name: verify-tni-rater
description: >-
  Drive TNI Rater Autofill's Chrome side panel and carrier mocks the way an
  agent would, using this repo's Playwright harnesses and a packaged
  extension, never the user's Chrome. Use when verifying a fill, panel, or
  quote-page change, or when asked to prove the extension works.
---

# Verify TNI Rater Autofill

Do not drive the Chrome profile the human already loaded the unpacked extension into. It holds their settings, OpenAI key and usage queue, and two drivers on one instance corrupt it.

The proof surface is Playwright Chromium with the packaged `dist/tni-rater-autofill` plus the local mocks. Live carrier sites are out of scope unless the human asked for a live quote. Never bind, buy, submit, order reports, or sign.

Read the feature map under [features/](features/README.md) before driving, and prove the feature you touched. One mapped feature is enough when the change is local.

## Launch

From the repo root, after `npm ci` and `npx playwright install chromium` once on this machine:

```bash
npm run package     # ready when dist/tni-rater-autofill/manifest.json exists
npm run replay      # ready when it prints Open http://localhost:8792/test/replay/
```

The GEICO mock and Progressive `--fixtures` start their own servers. If 8792 is already this repo's replay, reuse it; if it is something else, stop. Never kill other people's processes.

## Doctor

Run it before the first drive of a session and whenever anything looks off:

```bash
node .claude/skills/verify-tni-rater/scripts/doctor.mjs
```

Read-only. `READY` (exit 0) means the packaged AmWINS proof is worth driving; exit 1 prints what is missing.

## Drive

Prefer the repo scripts: they click the real panel controls and fail on a wrong answer, a missing hold, a submit, or a request off the machine.

| What you are proving | Command | Needs |
| --- | --- | --- |
| Packaged panel on AmWINS: intake load, agent hold, pop out, no Submit | `npm run e2e:extension -- <evidence-dir>` | package, replay on 8792 |
| AmWINS rules without the panel | `npm run mock:amwins` | Playwright |
| GEICO quote mock | `npm run mock:geico` | Playwright |
| Progressive committed layouts | `npm run e2e -- --fixtures` | Playwright |

Pass a new directory under `reviews/verify-tni-rater/` (ignored) as `<evidence-dir>`.

Don't write a new Playwright script when one of those covers the path. If you must drive the panel yourself, launch a **new** persistent Chromium loading `dist/tni-rater-autofill`, as `scripts/extension-e2e.mjs` does, and take its control handles and waits from that script. Wait on the panel and mock, never a sleep.

For a change to what covers the panel (Settings, client details, the quote summary, the PDF sheet), drive it with the keyboard too: Escape closes the topmost one, Tab stays inside, and focus returns to the button that opened it. `document.activeElement` is the evidence, not a screenshot.

## Evidence

Keep each command's stdout and exit code in `reviews/verify-tni-rater/<run-id>/`: a pass prints a line starting `OK:` and exits 0, a fail prints `FAILED:` and exits 1.

Proof standards:

- Exercise the agent's path (PDF in, Fill this page, hold, trusted answer, no Submit). Do not poke `chrome.storage` to fake a filled page.
- Usage must reach only the throwaway local server the script starts; any request off localhost fails the run.
- A mock pass is not live GEICO, Progressive, or AmWINS acceptance. Say which surface you drove. `npm run mock:geico` and `npm run e2e -- --fixtures` prove the fill engine on saved pages without the packaged panel: never report them as a panel proof.

## Cleanup

Kill only processes this run started (the replay you launched, by its PID or Ctrl+C; never by image name). `e2e:extension` closes its own Chromium and throwaway server. Leave the human's Chrome, their `dist/` load, a replay you did not start, and `reviews/verify-tni-rater/`.

## Helpers

`scripts/doctor.mjs` is the only helper this skill ships. Invocation is under Doctor.

## Upkeep

When the extension changes what a mapped feature does, update its file under [features/](features/README.md) in the same PR. A full audit of the map against the code and a live drive is `/maintain-verification-skill`. `npm test` checks the map's shape.

## Live quotes

Give the human a loadable `dist/tni-rater-autofill` from `npm run package`, with the version in `manifest.json` and the git HEAD. Do not click Bind, Buy, Submit, order reports, or sign. A live run is the human's to do or to ask for; this skill's mocks don't stand in for one.
