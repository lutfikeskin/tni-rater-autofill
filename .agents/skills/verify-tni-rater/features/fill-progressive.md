# Fill Progressive

Committed Progressive commercial layouts are replayed in a real browser with the real fill engine and Progressive rules. Each page's outcomes must match the accepted baseline (`test/e2e-baseline.json`). This is not a live Progressive quote.

## Sub-features

- `progressive-fixtures`: fills the committed layouts in `test/fixtures/progressive/` and `test/bakeoff/course-*.json`.
- `progressive-baseline`: fails when an answer or rule changes, even with the counts unchanged, when blockers increase, or when a Continue it clicked is no longer clicked.
- `progressive-renumber`: the question ids are shifted, as Progressive did on 2026-10-07, and the outcomes must still match.

## How to get to it (user POV)

- On a Progressive page, choose **Fill this page**. Answers go in one at a time, and follow-ups appear as the page accepts values.
- Continue is clicked only when nothing is left for the agent and "Continue when the page is done" is on. Finish, Buy, Bind and Submit are never clicked.

## Driving it with the mocks lane

Preconditions:
- `doctor.mjs mocks` reports `READY mocks`.
- No network is needed: ExtJS is vendored in `test/replay/vendor/`. The command starts its own server.

Steps:
- **Run.** `npm run e2e -- --fixtures > <evidence-dir>/fill-progressive.txt`. It takes about 2 minutes. It prints one `<layout> … <filled>/<questions> filled, <n> failed` line per layout, the report path (`reviews/e2e-<date>.md`; copy it into the evidence folder), then `No regressions.`.
- **Renumber.** Only if the change is about question ids, run `npm run e2e -- --fixtures --renumber`. It needs exit 0 too.
- **Proof.** Exit 0 and `No regressions.`. Label it "Progressive fixtures".
- **Failure.** Exit 1 and a list of regressions.

## Gotchas

- **Failures in the baseline.** A layout line can show `1 failed` and still pass. The baseline records accepted outcomes, failures included; only a change from it is a regression.
- **Never pass `--update` while verifying.** Accepting a new baseline is the maintainer's decision, not a proof.
- **What `--fixtures` leaves out.** It drops only the generated layouts (`captures/progressive/generated/`). Local captures in `captures/progressive/*.json` still run, so a pass that included one is not the committed proof. Check the per-layout lines.
- **State follows the layout.** The sample intake takes the layout's state: Florida layouts get Florida answers such as PIP.
- **What a replay can't prove.** It doesn't prove live navigation, server acceptance or lookup reliability.
