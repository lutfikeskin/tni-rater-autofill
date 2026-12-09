# TNI Rater Autofill verification map

Read this index before driving, then the matching feature file. The parent [SKILL.md](../SKILL.md) holds launch, doctor, evidence and cleanup.

## Preconditions

- The seed PDF is `test/fixtures/sample-intake.pdf` (committed, fake). Never load `test/TestIntakes/` or any client PDF into a proof: that is client data.

## Proof and skip reporting

- Record the feature ID with the command, exit code, stdout and screenshots.
- Label a mock or fixture pass as that mock, never as a live carrier quote.
- An unreachable path (replay down, no package, no Playwright) is a failure with that reason. Do not mark it verified through a different command.

## Features

- [Load intake](./load-intake.md): dropping the PDF and opening All client details.
- [Fill AmWINS](./fill-amwins.md): the packaged panel on the AmWINS mock, the agent hold, pop out, and no Submit.
- [Fill GEICO](./fill-geico.md): the GEICO quote mock, including stop steps and no SSN fill.
- [Fill Progressive](./fill-progressive.md): committed Progressive layout replays against the baseline.
- [Luna assistance](./luna-assistance.md): the packaged Luna mock, not live OpenAI.
