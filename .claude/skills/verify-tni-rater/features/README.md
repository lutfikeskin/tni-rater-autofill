# TNI Rater Autofill verification map

This map is the maintained source for verifying what an agent sees, in the side panel and on a rater page. Read this index before driving, then the matching feature file.

## Baseline preconditions

- **Where.** Work in the repo root.
- **Doctor.** Run `node .claude/skills/verify-tni-rater/scripts/doctor.mjs <lane>` and require `READY <lane>` for the feature's lane (named in each file).
- **Browser.** Only the Chromium the scripts launch. Never attach to the human's Chrome.
- **Seed intakes.** These are committed and synthetic:
  - `test/fixtures/sample-intake.pdf` (commercial, Illinois);
  - `test/fixtures/personal-auto/intake-current.pdf` (personal auto).

  Never load `test/TestIntakes/` or any other client PDF into a proof: that is client data.
- **Evidence.** It goes in `reviews/verify-tni-rater/<yyyy-mm-dd>-<what>/` and survives cleanup.
- **Replay.** One replay per machine, on `127.0.0.1:8792`. Reuse it when doctor says it is this checkout's.

## Driving conventions

- Prefer the npm script the feature names. Run its commands as written, including the `--` before arguments.
- Each script uses its own temporary Chrome profile, so there is nothing to restore.
- Each run gets a fresh package when the panel or `src/` changed (doctor tells you).

## Proof and skip reporting

- Keep the command, its exit code and its stdout, plus any screenshots the script writes.
- Name the surface in the proof:
  - "AmWINS mock, packaged panel";
  - "GEICO mock";
  - "Progressive fixtures";
  - "GEICO PA mock", "Progressive PA mock";
  - "Luna mock";
  - "preview (look only)".
  None of them is a live carrier quote.
- Record the feature ID with every artifact.
- An unreachable lane (no package, replay down or someone else's, no Chromium) is a failure with that reason. Don't mark the feature verified through another command.

## Features

- [Load intake](./load-intake.md): dropping the PDF, the client strip, and All client details.
- [Rater board and experimental tiled workspace](./rater-board.md): This client's raters, Open all raters, and the unpacked experimental tiled multi-rater workspace.
- [Fill AmWINS](./fill-amwins.md): the packaged panel on the AmWINS mock, the hold, the agent's answer, pop out, the quote summary, and no Submit.
- [Store ZIP and agent defaults](./store-and-defaults.md): the build agents install, and whose defaults a quote takes.
- [Fill GEICO](./fill-geico.md): the GEICO commercial quote mock, including stop steps and no SSN.
- [Fill Progressive](./fill-progressive.md): committed Progressive commercial layouts replayed against the baseline.
- [Fill GEICO personal auto](./fill-geico-pa.md): the GEICO PA gateway and nine quote steps.
- [Fill Progressive personal auto](./fill-progressive-pa.md): the Progressive PA quote steps and the Point of Sale stop.
- [Luna assistance](./luna-assistance.md): the packaged Luna mock, never live OpenAI.
- [Keyboard and focus](./keyboard-focus.md): Escape, Tab and focus return over what covers the panel.
- [Panel preview](./panel-preview.md): the panel from source beside a practice page, a look and never a proof.
