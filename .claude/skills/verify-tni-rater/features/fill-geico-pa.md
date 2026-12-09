# Fill GEICO personal auto

The GEICO personal-auto fixtures (`test/fixtures/geico-pa/`: the quote and the gateway's search results page, with the Print Quote page from the mock script itself) are served locally. GEICO PA's page adapter and the built fill engine fill them from the synthetic personal-auto intake (`test/fixtures/personal-auto/intake-current.pdf`). This is not a live GEICO quote.

## Sub-features

- `geico-pa-gateway`: on the gateway's search results page it replaces the carried-over ZIP and ticks Auto. It never clicks Search Products or Start Quote.
- `geico-pa-prefill`: on Vehicle Prefill, its card toggle is a real host click. Choosing Add Vehicle clears the prefilled cards, and Next comes on its own.
- `geico-pa-steps`: fills Policyholder Info, Current Insurance, Vehicle Information, Driver Information, License History, Incidents, and Groups or Organizations. A 10+ year-old vehicle's "3+ years" becomes "2 to 10 years".
- `geico-pa-quote`: on Quote Summary it uses the sticky-bar Recalculate, and lowers UMBI and UMPD to match BI and PD but never raises them. It adds ERS and rental reimbursement on full-coverage vehicles, and leaves liability-only vehicles declined.
- `geico-pa-print`: opens Print Quote in a panel tab (with an `a.click()` fallback). Print is guarded against a silent revert and a `.form-message`.
- `geico-pa-chain`: advances through all 9 steps on its own and stops on Quote Summary. It holds the Driver Details and Payment Plan stop steps.

## How to get to it (user POV)

- From GEICO's gateway, start a personal-auto quote, then choose **Fill this page** on each step, or let "Continue when the page is done" advance.
- On Quote Summary, check the coverages, then Print Quote Proposal yourself if the fill didn't open it.

## Driving it with the mocks lane

Preconditions:
- `doctor.mjs mocks` reports `READY mocks`. The script starts its own server on a free port.

Steps:
- **Run.** `npm run mock:geico-pa > <evidence-dir>/fill-geico-pa.txt`. It takes about 1 minute.
- **Proof.** Exit 0, and the last line starts `GEICO PA Phase 3 mock OK:` with the answer count. Label it "GEICO PA mock".
- **Failure.** Exit 1 and an `AssertionError` naming the step and the expected value.

## Gotchas

- **The UM/UIM rule.** Lowering UMBI and UMPD to match is TNI's rule (`geico-pa.optional-coverages` in `src/ai/rulebook/geico-pa.js`). If the mock disagrees with it, ask the maintainer; don't change the expectation.
- **Not the panel.** The mock runs the engine and adapter without the packaged panel, so it is not a panel proof.
- **Watching.** `npm run mock:geico-pa -- --headed` is for watching only.
