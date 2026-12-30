# Fill AmWINS

This is the agent's path through the packaged extension:
- load an intake and fill the mock Business Auto application;
- answer a fact the intake left blank;
- open the quote summary at the declaration;
- go back a step;
- pop the panel into its own window;
- stop at the declaration.

Submit is never clicked.

## Sub-features

- `amwins-recording`: in the unpacked build, a developer recording of the first fill saves its page, fill and panel events and a layout.
- `amwins-hold`: the cleared second-driver marital status holds Save & Continue until the agent answers.
- `amwins-agent`: the agent's trusted answer (`DIVORCED`, chosen with keys) survives reloads and the next fill.
- `amwins-prev`: after the agent goes back a step, the panel leaves them there, with no second Save & Continue.
- `amwins-earlier`: an earlier step selected directly in page history shows read-only.
- `amwins-summary`: the quote summary lists every step read-only, and Save summary writes one HTML file. The carrier page doesn't change.
- `amwins-popout`: the panel moves to its own window, follows and fills the quote tab, and returns with Back to the side panel. Only one copy fills at a time.
- `amwins-no-submit`: the declaration stays unticked and Submit unpressed.
- `amwins-local`: usage reaches only the throwaway local server, and nothing leaves the machine.

## How to get to it (user POV)

- With the AmWINS application in the quote tab, choose **Fill this page**.
- When the bar says a fact needs you, check the driver number in the question. **Show on page** locates the field. Answer it on the rater page, then fill again.
- Expand **Raters** to switch tabs. Earlier reports are read only. Use **Back to live** to return to the current step.
- At the declaration, use the secondary **Quote summary** in the finished dock (finished-summary.png). Save, then use **Back** to return focus to it. Reopen Summary, go back a carrier step and check that the dock action disappears. Escape returns focus to the client name, even when the old Summary button now offers another fill. Then choose **Open in its own window**, then **Back to the side panel**.
- On Underwriting, the declaration and Submit are the agent's alone. In the mock, choose **Mark done** on the panel's declaration row. Check for **Autofill finished** with no **Quote done** or **Left for you 0**. Choose **Undo** to bring back the pending action. Leave the carrier controls untouched.

## Driving it with the panel lane

Preconditions:
- `doctor.mjs panel` reports `READY panel`. That means a current package, and this checkout's replay on 8792.

Steps:
- **Run.** `npm run e2e:extension -- <evidence-dir> > <evidence-dir>/fill-amwins.txt 2>&1`. It takes 0.5–2 minutes.
- **Proof.**
  - Exit 0.
  - The last line starts `OK:` and includes `manual facts held Continue`.
  - Stdout has `Usage: <n> events to the local server (…intake_loaded…), 0 requests off this machine` and `Errors: 0`.
  - The evidence folder holds `panel.png`, `earlier-page.png`, `earlier-page-narrow.png` and `popped.png`, plus `client-details.png` and `client-details-narrow.png` (Load intake's).
- **Failure.**
  - Exit 1. The last line usually starts `FAILED:` and names what broke; a step that throws (the sample intake no longer answering, a page that didn't settle) ends with a Node error instead.
  - Upper-case lines above it say which part: `MANUAL:` when the hold never came, `POP OUT:`, `QUOTE SUMMARY:`, `EARLIER PAGES:`, `LOST:`, `SCROLLED:`, `RECORDING:`, `CHANNEL:`, `OFF THIS MACHINE:`.

## Gotchas

- **Not this feature.** `npm run mock:amwins` runs the fill engine without the panel; don't report it as this feature. It is the quicker check of AmWINS rules alone, and `-- --reversed` swaps the imported rows' order.
- **The unpacked build's `OK:` line** starts with the developer recording, not with `manual facts`. Match the phrase anywhere in the line.
- **When the hold never comes.** If a TNI standard starts answering the cleared marital status, the run fails on purpose. Clear a different client fact in the script rather than drop the hold.
- **Two `MOCK ERROR` lines are expected.** One is a refused `cdn.jsdelivr.net` stylesheet, the other a 404 for `saved_resource.html`. Both are files the saved AmWINS page's own HTML asks for. The run exempts them (`MOCK_ASSETS`), so they count neither toward `Errors:` nor toward "requests off this machine". Any other `MOCK`, `PANEL`, `POPUP` or `WORKER` error, or an uncaught page error, does count.
- **The saved summary isn't kept.** Save summary's HTML goes to Playwright's temporary downloads, not `~/Downloads`. The run checks its size and contents, and the evidence is the `Quote summary:` line in stdout.
- **Live AmWINS** is a different surface; this run doesn't prove it.
