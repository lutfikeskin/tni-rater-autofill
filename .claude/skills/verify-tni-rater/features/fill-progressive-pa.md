# Fill Progressive personal auto

The Progressive personal-auto fixture (`test/fixtures/progressive-pa/quote.html`) is served locally. Progressive PA's page adapter and the built fill engine walk its quote steps from the synthetic personal-auto intake, up to the Point of Sale stop. This is not a live Progressive quote.

## Sub-features

- `progressive-pa-steps`: fills Named Insured, Products, Household Members, Additional Details and Coverages. Additional Details includes TNI's standards for the renters limit, an excluded animal, compliant without insurance, PIP claims and Snowmobile (#649).
- `progressive-pa-advance`: Continue comes on its own where nothing is left: Named Insured to Products, and Additional Details to Coverages to Portfolio.
- `progressive-pa-hold`: holds on an invalid VIN and on Portfolio, for the agent. On a second page where Progressive is the prior carrier, it leaves the new-policy reason empty and holds Additional Details.
- `progressive-pa-stop`: Point of Sale fills nothing and never advances. Final Sale is a stop step too; the mock doesn't reach it.
- `progressive-pa-premium`: reads the quoted premium.

## How to get to it (user POV)

- On a Progressive personal-auto quote, choose **Fill this page** on each step.
- Fix what the bar holds (an invalid VIN, Portfolio), then continue.
- Point of Sale is the agent's.

## Driving it with the mocks lane

Preconditions:
- `doctor.mjs mocks` reports `READY mocks`. The script starts its own server.

Steps:
- **Run.** `npm run mock:progressive-pa > <evidence-dir>/fill-progressive-pa.txt`. It takes about 20 seconds.
- **Proof.** Exit 0, and the last line starts `Progressive PA mock OK:` with the answer count, `new-policy reason left for the agent`, `0 failures`, `stopStep held` and the premium. Label it "Progressive PA mock".
- **Failure.** Exit 1 and an `AssertionError`.

## Gotchas

- **The UM/UIM rule.** Progressive PA lowers UM/UIM bodily injury to match a requested split BI, and never raises it (TNI, 2026-12-08; `progressive-pa.optional-coverages` in the rulebook). A mock expectation that says otherwise is the maintainer's to settle.
- **Not the panel.** This is the engine and adapter without the packaged panel.
- **The #649 controls are drawn from the code.** Their ids and the answers the rules give are real. Their captions, other options and order on the page were never captured. The mock proves each rule answers its control; it doesn't prove the live page offers those answers. The PIP claims count left to the agent when the notes mention a claim is proved by `node --test test/progressive-pa.test.mjs` (`fail 0`).
