# Decisions preserved from the panel test migration

The maintainer approved preserving these 14 dated notes here on 2026-12-13.
Each original comment block comes verbatim from test/sidepanel-safety.test.mjs at `98ca1566`.
The links follow the [approved test mapping](test_mapping.md). All decisions still stand.

## Original lines 683–684

[Replacement for the case at line 685](../tests/replacement/panel/safety-01.test.js#L874)

~~~js
// W43-32 (TNI, 2026-10-21): GEICO without 11 Payments; the fill picked the plan with the most payments
// offered (pagekit `orMost`). Said above the list, and nothing is left for the agent by it.
~~~

## Original lines 1017–1019

[Replacement for the case at line 999](../tests/replacement/panel/safety-01.test.js#L1580)

~~~js
  // An item with a field, or a helper's reminder, can be marked done here; one with neither (a
  // helper the fill couldn't click) has no Mark done, so its row says only where to do it (the
  // maintainer, 2026-10-26: a row said "mark it done here" with no button to press).
~~~

## Original lines 3604–3606

[Replacement for the case at line 3607](../tests/replacement/panel/safety-03.test.js#L2557)

~~~js
// Audit 2026-11-07, AI-13 (the maintainer, 2026-11-07: pseudonymize): a question whose choices name
// the client goes to Luna with placeholders and its pick comes back as the page's choice, never as an
// automatic one; one code can't map stays with the agent.
~~~

## Original lines 7055–7059

[Replacement for the case at line 7060](../tests/replacement/panel/safety-05.test.js#L1865)

~~~js
// Judged at the cursor (the maintainer, 2026-10-28: the page is answered top to bottom): while a fill
// runs, the panel lists what the fill has judged with the answers in so far, in the page's order, as
// each round streams it (pagekit progress `items`, one snapshot a round, asked for only when the panel
// doesn't have it), frame by frame. Nothing it lists is below where the fill has got to: the kit
// judges nothing there yet.
~~~

## Original lines 7304–7305

[Replacement for the case at line 7288](../tests/replacement/panel/safety-05.test.js#L2258)

~~~js
  // Switch off, what was left settled by the agent (on the page or here): Continue, the same fill
  // that replaces nothing as below (it read "Fill again and continue": the maintainer, 2026-10-23).
~~~

## Original lines 7323–7324

[Replacement for the case at line 7318](../tests/replacement/panel/safety-05.test.js#L2330)

~~~js
  // Only buttons left: the main button is the fill that clicks them in turn (nothing clicks them by
  // itself; it read "The fill clicks the rest in turn" with no button: the maintainer, 2026-10-23).
~~~

## Original lines 7370–7372

[Replacement for the case at line 7373](../tests/replacement/panel/safety-05.test.js#L2426)

~~~js
// Audit ENG-01 (the maintainer, 2026-11-07: automatic Continue only on recognized pages): a page the
// carrier's advance doesn't list, or a step the fill found it doesn't (`unlisted`), is answered and
// left: the word says the page isn't one the extension continues on, and offers no Continue.
~~~

## Original lines 8771–8772

[Replacement for the case at line 8773](../tests/replacement/panel/safety-06.test.js#L2410)

~~~js
// W44-14 (TNI, 2026-10-26; W43-49): Progressive's NoHit page should get more attention: its note is a
// yellow warning box (`warnPages`), above the answers; other agent pages' notes stay a line of text.
~~~

## Original lines 9764–9765

[Replacement for the case at line 9734](../tests/replacement/panel/safety-07.test.js#L1689)

~~~js
  // The owner who doesn't drive, whose row GEICO's quote leaves out (TNI, 2026-10-26: answer to PR
  // question, T1): an Add Driver form is never theirs either.
~~~

## Original lines 9865–9868

[Replacement for the case at line 9829](../tests/replacement/panel/safety-07.test.js#L1833)

~~~js
  // The plan clicks the "+" and the chooser's Next for it (`click`) with "Fill the pages" or "Click
  // Continue" on (W43-20, TNI, FL live run 5, 2026-10-21), and on the agent's own Fill this page with
  // both off (FL live run 6, 2026-10-21: Fill this page on the vehicle list did nothing); an automatic
  // fill with both off has the same unit, and only answers the chooser.
~~~

## Original lines 12168–12172

[Replacement for the case at line 12173](../tests/replacement/panel/safety-09.test.js#L818)

~~~js
/// The maintainer, 2026-10-25: "a ding when we finish the quote, not just one page". Their notification
// sound (sidepanel/sounds/quote-done.mp3) when the quote's finishing action is clicked (noteQuoteDone:
// the fill's click, rememberFill, or the agent's own, agentHelperDone; once a print, by the tab's done
// actions: the tests after the review of PR #171 below). Never with Sound when the quote is done off
// (Settings → Filling, `finish-sound`, saved as `finishSound`).
~~~

## Original lines 12413–12414

[Replacement for the case at line 12415](../tests/replacement/panel/safety-09.test.js#L1211)

~~~js
// The maintainer, 2026-10-26: Non-Trucking on the form's auto liability is NTL asked for. An edit
// of the claims box or notes that names NTL then asks nothing: NTL is already Yes.
~~~

## Original lines 12531–12533

[Replacement for the case at line 12534](../tests/replacement/panel/safety-09.test.js#L1983)

~~~js
// The maintainer, 2026-10-26: "Save the unfinished recording" said "Couldn't open it: A requested
// file or directory could not be found", and the button stayed. Its recording was gone from the
// browser (saved by another panel). Said in words, and the button drawn again.
~~~

## Original lines 12558–12560

[Replacement for the case at line 12561](../tests/replacement/panel/safety-09.test.js#L1463)

~~~js
// Review of PR 179: with no key of the agent's own, Assistant credited TNI's server whatever the
// Server setting: also with a test server set under Advanced (whose key it is). Its paragraph on what
// is sent is gone (the maintainer, 2026-10-29); the privacy policy says it (server/privacy.html).
~~~
