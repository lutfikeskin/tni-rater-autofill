# Luna assistance

Luna, the AI assistant, suggests answers to open choice questions for the agent to accept or turn down, and reads the intake's claims box and driver names for checks. The packaged mock intercepts OpenAI, so no request reaches a live provider.

## Sub-features

- `luna-key`: a missing OpenAI key focuses its dedicated field (`#ai-openai-key`). The key stays in that field and never comes from legacy settings.
- `luna-suggest`: suggestions only, while automatic selection is off. That is the default.
- `luna-auto`: an automatic pick holds Continue until the agent approves. The approval survives a panel reload and doesn't submit.
- `luna-reject`: a rejected pick keeps Continue held until the agent corrects the field. The correction survives a reload.
- `luna-manual`: facts left to the agent never reach Luna. Mark done lowers "left for you" without a refill.
- `luna-checks`: a new intake gets one claims-box review and one driver-name check (first names only). The GL and gender items say where they come from. The mock also covers an edited claims note whose duration matches the intake but whose start year conflicts. Expect one Decisions request, no second call to extract years, and a warning that leaves the intake age unchanged.
- `luna-conflict`: conflicting evidence leaves the field unanswered.

## How to get to it (user POV)

- Open Settings (the gear; its dot shows when the assistant needs a key) to add a key or to turn suggestions off.
- On a suggestion, choose **Use this answer** or **No thanks**. **Approve this answer** confirms one filled pick. Check the count in the bar before approving a group. Choose the **Clear** trash icon in the header beside PDF and the other file actions to clear a practice client between runs.

## Driving it with the luna lane

Preconditions:
- `doctor.mjs luna` reports `READY luna`: a current package and Chromium.

Steps:
- **Run.** `npm run mock:luna -- <evidence-dir>/luna > <evidence-dir>/luna-assistance.txt`. It takes about 1 minute.
- **Proof.** Exit 0, and stdout ends `Luna mock: <n> checks passed.`. The folder gets `summary.json` and `luna-settings.png`, `luna-settings-narrow.png` and `luna-intake-checks.png`. Label it "Luna mock".
- **Failure.** Exit 1. The folder gets `failure.png` and `failure.json`. Without a folder argument they go to a temporary folder.

## Gotchas

- **Not the live eval.** `npm run ai:eval -- --live` is not this feature. It needs a real `OPENAI_API_KEY`, and running it is a separate, explicit ask.
- **Server setting.** The mock blanks Server so nothing uploads. `e2e:extension` uses a throwaway local server instead.
- **Accuracy isn't measured.** Committed eval cases are synthetic, so a pass says nothing about live accuracy or billed tokens.
