# Load intake

An agent drops a TNI quote application PDF into the side panel, sees which client it is, and opens every parsed field in Client details to fix a blank or a wrong value.

## Sub-features

- `intake-drop`: loads the PDF from the panel's file control (`#file`, or **Choose a PDF**).
- `intake-named`: the client strip shows the client name and the two-letter garaging state when recognized, even on a rater tab, and `#site` names the carrier tab in front.
- `intake-details`: Client details (`#details-row`) opens `#details-view`, where a fact can be cleared or edited.
- `intake-checks`: the intake checks list what the PDF leaves open (a failed VIN, for instance) before any fill.

## How to get to it (user POV)

- Drop the PDF onto the side panel, or choose **Choose a PDF**. While the button says **Reading PDF…**, a second drop or selection must not start another read.
- In **Client details**, choose **Trailer details** on the sample PDF. Its empty fields appear while **Additional notes** stays folded.
- With the sample open, type a draft in **Report a problem**, press Escape and clear the client. Reopen the report. The text and category must have reset.
- Choose **Client details**: the row under the intake checks, or the client's name at the top.

## Driving it with the panel lane

Preconditions:
- `doctor.mjs panel` reports `READY panel`.
- The evidence folder exists.

Steps:
- **Run.** `npm run e2e:extension -- <evidence-dir>`. This opens `chrome-extension://<id>/sidepanel/sidepanel.html` as a page, with the quote tab on `http://localhost:8792/test/fixtures/amwins/application.html`.
- **Drop.** The script sets `#file` to `test/fixtures/sample-intake.pdf`. The header shows **IL** beside the name. After editing, the script checks the **Change file**, **New quote** and **Clear** icons between PDF and Pop-out in the 40px header, Cancel focus and focus return after Cancel or Escape at 320, 340 and 400px (file-actions-<width>.png). Confirm **Change file** and select the same PDF. The header shows and announces **Reading PDF…** while the icons are disabled. Focus returns to **Change file** after reload unless you moved it. Summary is absent. Stdout prints `site:` followed by `AmWINS`.
- **Details.** The script clicks `#details-row`, changes the garaging state to TX and clears it, restoring IL after each and checking the badge after closing details. It then clears one fact, corrects the second vehicle's VIN, and writes `client-details.png` and `client-details-narrow.png`.
- **Proof.** The run checks that **IL** is visible immediately beside the client name before opening details. Both screenshots show Client details, and stdout has the `site:` line. The full run exits 0 only when the later fill steps pass too. If it fails after the intake, keep the screenshots and say which later step failed.

## Gotchas

- **The sample PDF.** It answers every AmWINS client fact, but its second vehicle's VIN fails the check digit, so that VIN is held until it is corrected in Client details. Any other hold appears only once a fact is cleared there (see Fill AmWINS).
- **The tab in front.** The panel follows the tab in front. If `#site` doesn't say AmWINS, the wrong tab was focused.
- **Client data.** A real client PDF is never a seed.
