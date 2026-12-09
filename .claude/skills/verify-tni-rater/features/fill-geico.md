# Fill GEICO

The real fill engine on the saved GEICO quote fixture with GEICO's page behavior mocked: fill through Quote & Coverages, keep the agent's corrections, touch nothing on the stop steps, never fill the owner's Social Security number, and stop at Print Quote Proposal.

## Prove it

- Run `npm run mock:geico` (Playwright only; no package, no replay).
- Proof: exit 0, with stdout kept in `reviews/verify-tni-rater/fill-geico/stdout.txt`. There is no panel screenshot. Label the proof `GEICO mock`, never live GEICO.

## Gotchas

- A mock pass is mock evidence, whatever live runs GEICO has had.
- `--headed` is for watching, not extra proof.
- On a live quote, never order MVR or CLUE (they cost the agency) to "finish" a verification.
