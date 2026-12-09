# Fill Progressive

Committed per-state Progressive layouts replayed in a real browser with the real fill engine and Progressive's rules; each page's outcome must match the accepted baseline. Not a live Progressive quote.

## Prove it

- Run `npm run e2e -- --fixtures` (Playwright only; it starts its own server, needs no network). Exit 0 and a baseline match. Point to its `reviews/e2e-<date>.md` report from `reviews/verify-tni-rater/fill-progressive/`.
- Only when the change is about question ids: `npm run e2e -- --fixtures --renumber`, with the same outcomes.
- Label the proof `Progressive fixtures`.

## Gotchas

- Never run `--update` during verification: accepting a new baseline is a product decision, not a proof.
- Without `--fixtures` the run also takes local captures and generated layouts; a pass that included unreviewed generated layouts is not the committed proof.
- The sample intake takes the layout's state, so Florida layouts get Florida answers such as PIP.
- A replay does not prove live navigation, server acceptance, or lookup reliability.
