# Fill AmWINS

The agent's packaged-extension path: load an intake, fill the mock Business Auto application, answer a fact the intake left blank, pop the panel into its own window and back, and stop at the declaration. Submit is never clicked.

## Prove it

- Run `npm run e2e:extension -- reviews/verify-tni-rater/fill-amwins` (doctor `READY`, replay on 8792).
- Proof: exit 0; stdout contains `OK: manual facts held Continue`, a `Usage:` line with `intake_loaded`, and `0 requests off this machine`; the evidence directory holds the panel screenshots, including the popped-out window.

## Gotchas

- `npm run mock:amwins` fills with the engine only and does not open the packaged panel. Don't report it as this feature.
- If a TNI standard starts answering the fact the script clears, the hold never comes and the run fails on purpose (`Manual hold wasn't exercised`). Clear a different client fact; never drop the hold.
- Native clicks need the panel surface in front on Windows. A headed re-run you drive by hand must focus the panel tab before Fill this page.
- Live AmWINS is a different surface; this feature does not prove it.
