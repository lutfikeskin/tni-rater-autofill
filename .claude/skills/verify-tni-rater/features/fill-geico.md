# Fill GEICO

The real fill engine and GEICO rules run on the saved one-file quote (`test/fixtures/geico/quote.html`), with GEICO's `gds-*` behaviour mocked. The agent's part is played with trusted clicks and keys. This is not a live `sales.geico.com` quote.

## Sub-features

- `geico-fill`: fills Business Class through Quote & Coverages against TNI's expected answers.
- `geico-units`: adds vehicle 2 and driver 2 itself (the list's "+") and continues only where nothing is left for the agent, never on Quote & Coverages.
- `geico-agent`: keeps the agent's corrections; the next fill must not overwrite them.
- `geico-stop`: fills and clicks nothing on Final Quote Details, MVR & CLUE, and Payment Information (GEICO's `stopSteps`).
- `geico-ssn`: never fills the owner's Social Security number.
- `geico-print`: on Quote & Coverages, clicks Recalculate once the page is quiet. It then picks the most payments (11 Payments under View More Payment Plans, or the most GEICO offers) and clicks Print Quote Proposal, once each.
- `geico-slow-select2`: a select2 list whose first press is dropped is pressed once more, and one still drawing its dropdown is waited for, never pressed shut (#648). Both pick the business description.
- `geico-agent-select2`: the fill's own pick in the business description is nobody's edit. The agent's own pick there (typed in the list's search box, its result clicked) is theirs to the edit guard and the recorder, and a follow-up fill with their key skipped keeps it.
- `geico-usdot`, `geico-gateway`: on the "Add USDOT Number / Skip" screen it stops for the agent. The gateway's Start New Quote ZIP carried over from the last quote is replaced.

## How to get to it (user POV)

- On a GEICO quote tab, choose **Fill this page**, or let "Fill pages when they open" run.
- Answer what the bar lists as needing you.
- Stop at Print Quote Proposal. Don't open MVR and CLUE: those reports cost the agency.

## Driving it with the mocks lane

Preconditions:
- `doctor.mjs mocks` reports `READY mocks`.
- No package or replay is needed: the script serves the fixture itself.

Steps:
- **Run.** `npm run mock:geico > <evidence-dir>/fill-geico.txt`. It takes about 1.5 minutes.
- **Proof.** Exit 0, and stdout ends `All <n> answers as expected; every needs-you item left for the agent; …`. Label it "GEICO mock".
- **Failure.** Exit 1 with `<n> problem(s):`, listed in the order they happened. The `## <step>` lines above them say how far the run got; `the run stopped: …` appears only when the run threw.

## Gotchas

- Each mock fill supplies both the page name and the address fingerprint used by the panel. The change-of-quote cases run separately in `tests/regression/follow-up.test.js` and `tests/regression/kit-life.test.js`.
- **Mac and Linux differ.** On macOS a closed list ignores the arrow keys, so there the mock's agent picks a list by typing the option's text (2026-12-09). If a pick fails only on a Mac, look at `choose()` in `scripts/geico-mock.mjs` before the extension.
- **Slow select2 runs alone.** The `## Slow select2` lines come from their own pages (`?select2=drop`, `?select2=late`), filling only the business description in one round. A later round would press the list again and hide a broken retry. A list that never opens is proved only by `node --test --test-name-pattern="slow select2" test/pagekit.test.mjs` (`fail 0`).
- **The agent's select2 pick runs alone.** The `## Agent's select2 pick` lines come from their own page. The guard there is an AI answer's (`answerEdits`), not a running fill's, and the agent only clicks: a pick made with Enter on a result is still not the agent's. Each select2 release's markup is proved by `node --test --test-name-pattern="select2" test/pagekit.test.mjs test/recorder.test.mjs` (`fail 0`).
- **Watching.** `npm run mock:geico -- --headed` is for watching, not extra proof.
- **Mock evidence only.** A mock pass is mock evidence, whatever live runs GEICO has had.
