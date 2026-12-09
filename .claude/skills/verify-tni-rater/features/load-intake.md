# Load intake

An agent drops a TNI quote application PDF into the side panel, sees which client it is, and opens All client details to correct a blank.

## Prove it

- Run `npm run e2e:extension -- reviews/verify-tni-rater/load-intake` (doctor `READY`, replay on 8792).
- Proof for this feature alone: `client-details.png` in the evidence directory shows All client details, and stdout has the `site:` line naming AmWINS. A full run exits 0 only if the later fill steps pass too; if it fails after the intake loaded, keep the screenshot and say which later step failed.

## Gotchas

- The sample PDF answers every AmWINS client fact, so no hold shows until a fact is cleared in All client details (see [Fill AmWINS](./fill-amwins.md)).
- The panel follows the tab in front. If the site isn't AmWINS, the wrong tab was focused.
