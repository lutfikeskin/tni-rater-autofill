# Browser filling and carrier page changes

Read this when changing control discovery, matching, repeated rows, helper actions, waits or navigation. The code says what each piece does; this says why, where the boundaries are, and what is not proven live.

## Execution

The side panel ([coordinator.js](../sidepanel/panel/coordinator.js), [fill.js](../sidepanel/panel/fill.js)) builds a plan and injects the page kit ([pagekit.js](../src/kit/pagekit.js)) into the quote tab's frames. The kit is built from `src/kit/` into one classic script ([kit.mjs](../scripts/lib/kit.mjs); [testing](testing.md)); bump `__raterKit.version` when the injected API changes. The carrier config's `world` says where it runs: the page's own `MAIN` world where the kit must reach the page's scripts (Progressive's ExtJS, the personal-auto carriers' XHR/fetch tracking), else the extension's isolated world. A frame can navigate between injection and call, so every panel call into the kit is optional (`globalThis.__raterKit?.…`) and a frame without the kit answers null, never an empty answer such as `[]` or `false`.

Three layers, so that a fix for one carrier changes only that carrier's file:
- **Pagekit** is the engine every carrier shares: plain HTML, ARIA, shadow roots and slots.
- **Drivers** ([drivers/](../src/kit/drivers/)) are widgets that write their own way (the address box with suggestions, select2 and search-select lists), asked in order by `apply`.
- **The page adapter** (`src/content/carriers/<carrier>.js`, the config's `pageAdapter`) holds what only that carrier's pages do: its components, step bar, spinners, selectors by role, page names, keys and rows. Its `shared` part is plain DOM, read by field-key.js, the recorder and pagekit alike; its `create` part returns the kit's own hooks. The hooks and their plain-HTML defaults are `PageAdapter` in [types.js](../types.js).

A field's key ([field-key.js](../src/content/field-key.js)) is what the agent's corrections are saved under, so an adapter's `keys` must keep giving every field the key it had. A Progressive or GEICO field is keyed by its data-model name (`ref:<name>`), never its render number: Progressive renumbers its questions, and GEICO renumbers on every redraw (a new step or unit form, a revealed follow-up, Recalculate). Keys never carry a vehicle's year, make, model, VIN or premium, and labels and current values do not decide them. Anonymous controls get a structural key anchored to their container and row, so repeated fields don't share edit protection.

Reading the page:
- Controls are read through open shadow roots in page order. Closed roots are read only where Chrome hands them over (`shadowOf` in [dom.js](../src/kit/dom.js), the isolated world only). No carrier closes its roots today.
- A text box showing only its input mask (`MM/DD/YYYY`, a VIN's underscores) is empty. It is filled, and the mask is never reported as the page's answer.
- An amount agrees with a box showing the same amount, never the same digits: `$450.00` is not 45000.
- A select2 list is answered the way the agent answers it: the box opened, the option typed, the one exact result clicked. A slow page can drop the opening press: a box still closed after 3 s is pressed once more, and one select2 already marks open is waited for, never pressed shut (6 s in all, W52-03). GEICO takes only select2's own pick and ignores a value set on the hidden `<select>`. A list that doesn't show the answer exactly once is the agent's.
- An address suggestion must match the intake's full house number (including a letter such as the A in `12A`) and, when both show one, its ZIP. Visible and hidden Google suggestions must also match the street and agree on the state when both show it. The fill prefers the intake's town among matching streets, accepting common abbreviations such as `St` for `Street`. If Google names the town another way, the first matching street still qualifies.
- After a keyboard selection or click, the fill checks the address in the box the page now shows, even if the page replaced the original box. A different house number, a different Google street, or no matching suggestion leaves the street for the agent. A later fill keeps that street flagged until the value changes, even when the page offered no suggestions at all.
- A field without a usable label is named by its humanized data-model name, never its render number.

The fill loop collects controls, assigns rules, applies answers, waits for the page, rereads values, judges the questions above its cursor (below), and rescans. Server-backed pages fill one answer per round. A carrier with `batch: true` fills a visible round before settling: enable it only with evidence about that carrier. One-at-a-time answers go down the page in control order, whatever order the rules are written in, so what an answer draws under its question is answered before the questions further down.

### Judged at the cursor

The carrier page is answered top to bottom, because what is above decides what appears below (the maintainer's decision). Each round's cursor is the first question in page order the fill still has to act on: an answer to give, or one waiting for the page (`waitFor`, an answer the page didn't keep, a `needs` prerequisite to give again). Questions above the cursor are judged: needs you, unfamiliar, failed, check, a kept answer that differs, a row no unit matched, an answer the page marks invalid. Questions below it are provisional: no item, no mark, no blocker, and nothing sent to the panel until the cursor reaches them. When nothing is left to act on, the round judges everything left on the page, and `reconcile` ([Only what is on the page](#only-what-is-on-the-page)) is the safety net.

- **Nothing passes an unsettled answer.** An answer the page didn't keep, a question waiting for the page and a prerequisite still to give hold the cursor. Nothing below them is answered or judged.
- **Late redraws are expected.** On a page that isn't ExtJS (GEICO), an answer's redraw can land after the page went quiet: a CSL limit takes Property Damage and UMPD off the page a moment later. So nothing below the last answer is judged until the next answer has gone in and the page settled again (`lagBound`). A question an answer above took away is never an item. A choice that found no option is retried in a later round instead of failing against options the page may still redraw.
- **Units off screen aren't judged.** A unit whose rows aren't shown (Progressive's Rates groups, `pager`) isn't read or judged until its group is. A section opened by a helper is read once its opener is pressed.
- **Helpers wait for the cursor.** A `whenClear` helper also waits while any question below the cursor is unjudged. A fill whose rounds run out with questions below its cursor halts rather than taking them for nothing left.
- **A batch carrier's cursor is the end of the visible batch**, so everything it shows is judged each round.

**The step on screen.** On a one-address application the kit reads the step from the adapter's `step` hook, else the step bar's part under way while `document.title` agrees, else the visible headings (`stepKey`). Mid-redraw the title and the bar can disagree. Then the fill halts, reads nothing for its report and says to fill again once the page settles. An automatic fill that halts so is tried once more. A fill ends when the step on screen changes (the agent's Next): nothing more is given or clicked, and the new step gets a fill of its own.

**Finding a question.** A carrier rule finds its question by what it is, never by a remembered question id: ids kept across a renumbering put answers into other questions. The field's data-model name (`field`) comes first, and the rule's wording (`ask`/`label`) is a check:
- A field found by name whose question reads differently is answered and flagged (`reworded`). A field with no caption of its own isn't flagged (`nameOnly`).
- A name missing from the page while its wording is there is a probable rename (`renamed`), and that field is left with the agent.
- Where pages or steps share names, the rule is fenced (`notPages`, `pageOnly`, `steps`, `whenShown`/`unlessShown`). A rule that isn't live there neither answers nor claims a field.
- Without a name, the question's text on the rule's page, after an anchor question when the text repeats (`askAfter`). A known question that isn't found stays with the agent rather than falling back to a looser label rule.

**Repeated rows.** Rows of one question are told apart by the page itself. The active vehicle index alone doesn't prove which column belongs to it. A row is matched to a unit by its VIN where the page shows one, else by year, make and model when that is unambiguous. A repeated selector rule can instead name a witness (`witness`): the row showing the unit's value. A label fallback never takes one of several rows. Ambiguous or unmatched rows are left to the agent as check items, never answered by guess. A row showing a unit the intake doesn't have is never answered or changed. It is one check item named by its place, never its value, and Continue waits until the agent removes it or confirms keeping it. That confirmation is bound to the row and document; a new document or VIN needs a new one.

**Choosing an option.** Matching goes in this order:
1. The option reading as the answer.
2. One of its aliases (`choiceAliases`).
3. The one option beginning with, else containing, the answer's words (whole words only: "No" doesn't begin "None", "Van" isn't in "Caravan").

A step-3 match is still given, but the engine isn't sure of it. It is a check item (amber, never green) on that fill and every later fill that finds it (the maintainer's decision).

Narrower rules:
- A yes/no answer takes no fallback: only Yes/No or the step's own aliases.
- `matchStart` takes only options that begin with the answer. Progressive's business types read "<name> <description>", so an option that only mentions the answer further on is never it.
- `matchName` takes only the option naming the same company, without fallback: "Garmin" is not "Garmin International" (TNI).
- A type-ahead list is narrowed first by the rule's `search` words, and the answer is picked among those results only.

Retries are bounded. Do not bypass acceptance checks to improve completion counts.

### DOM events, not the debugger

The kit acts on a carrier page the way a script can: it writes through the control's own setter, dispatches `input`, `change` and key events, and clicks with `click()` or from the page's own world ([page-press.js](../src/content/page-press.js)). It doesn't use the Chrome DevTools Protocol (`chrome.debugger`).

**Why not the protocol.**
- The `debugger` permission can't be optional. Chrome warns when it is installed or added, and disables the extension until the agent accepts.
- Chrome shows "is debugging this browser" on every tab while the debugger is attached. The developer recording turned it down for screenshots too ([Developer recording](developer-recording.md)).
- Every licensed agent would have to accept the warning, and the store review weighs the permission.
- The protocol's events are trusted, but that is all it would add. The DOM-event fill already works on the carriers.

**The cost: the page sees script events, not the agent's.** Each gap has its own fix:
- **React 18 clicks (GEICO):** pressed from inside a dispatch in the page's own world (`pressInPage`). The fill's own Recalculate otherwise went out without the button's part of the request, and GEICO rated its own coverages.
- **select2:** a `MouseEvent` with `button: 0` ([select2.js](../src/kit/drivers/select2.js)).
- **Google's address suggestions:** a `keyCode` set on the key events ([address.js](../src/kit/drivers/address.js)).
- **GEICO's Print Quote Proposal:** clicked by the kit (`kitClick` in [geico.js](../src/carriers/geico.js)), because the page-world press never opened the proposal. Why is not known.
- **Not covered:** a field that rejects one-write input (an input mask, a read-only date picker). That field is left for the agent.
- **The agent's select2 pick:** it sends only select2's jQuery events, so the edit guard and the recorder read the pointer on the option instead. The `<select>` sits before select2's box, which holds no input: they name it from the open list's id (`select2-<id>-results` for `#<id>`), or, where select2 changed the id, as the `<select>` before the box that owns the list. Only the pointer is read: a pick made with the keyboard alone (Enter on a result) is still not seen as the agent's. The fill's own picks are untrusted events and count only when the fill picks in the same list within 2 s of the agent pressing one of its options without changing it (the guard watches its `<select>` that long, as an ExtJS combo after a pick).

**When to look again.** Look again only when every agent's Chrome installs the extension by policy (a managed build, so no agent has to accept the warning), or when a carrier needs trusted input that page events can't give. Until then, a new gap gets a fix in the carrier's page adapter or a driver.

A malformed USDOT or MC number stays in client details with an `id.invalid` check. The plan leaves the number and any registration status that depends on it to the agent, including AmWINS' NONE. Progressive skips Verify USDOT. Correct the number in client details and fill again. TNI's non-trucking rule still omits USDOT independently of what the box says.

## Review and navigation

What the panel draws is in the views under `sidepanel/panel/`. This section holds the rules the fill and the panel keep about what the agent must decide, and what the extension may never do.

### Safety boundaries

These hold on every carrier, in every mode, whatever the intake or the AI says:

- **Never bind, buy, pay, submit or issue, sign, order reports (MVR, CLUE) or discard a form.** `NEVER_CLICK` and `NEVER_ADVANCE` ([restricted.js](../src/restricted.js)) are checked against a button's words, `aria-label` and `title`, so an icon button or a commit-worded Continue is held to them too.
- **Stop pages, steps and screens are the agent's.** A carrier's `stopPages` (refusals such as Progressive's DeclinationNotice; Progressive's payment and after-sale pages, `stopped: false`: `MakePayment`, `EnterCardInfo`, `BillingRBS`, `BillingPaymentsSummary`, `ContactInfo`, `HowToPay`, `OrderIDCard`, `OrderIDCardConfirm`, `QuoteSoldConfirm`), `stopSteps` (GEICO's Final Quote Details, MVR & CLUE, Payment Information) and `stopButtons` (screens known by a button only they show, such as GEICO's Add USDOT Number / Skip or its referral page) get no fill, follow-up, helper, Continue or AI request, and no layout capture. The kit checks the step itself as well, because the panel's word on it can lag. `agentPages` and `warnPages` only add a note; the page's rules still fill.
- **Automatic Continue only where the carrier's `advance` lists the page or step.** An advance that lists neither continues nowhere, and `exceptPages` is a second fence. On an unlisted page the fill answers what it can and the dock says to click Continue yourself. Continue is also held by any blocker, a pending AI approval, the agent's own edit on that step, Let me look first, an unconfirmed extra unit row, and a page the plan expects questions on that shows none yet.
- **Agent corrections are never overwritten.** The edit guard (`guardEdits`) catches a trusted edit during a fill, an AI apply or a panel pick, protects its key and halts. It is on from the fill's first wait through the wait before Continue. The protection survives retries, AI responses, panel reloads and intake switches. Without Replace existing answers, an answer an earlier fill gave that the page now shows otherwise is kept with a check, never replaced, even where `replaceChoices` or a rule's `replace` would replace a differing value, because it may be an edit no panel heard (`changedSince`). A direct edit on the rater page suppresses automatic Continue for that step. Panel picks and Mark done don't.
- **The agent's panel pick never reaches** report orders, exclusions, signatures, payment, a lookup identity to verify, or a stop page. On a settled question, picking the answer the page already shows skips the write. If the carrier reset the answer and the agent picks that new value, the panel updates the row and quote summary to match. If the agent edits that field on the page during the pick, the panel discards the stale pick and asks the agent to review the page.

### What the fill leaves to the agent

- **Unfamiliar questions.** An unfamiliar question blocks advance when it is required or unanswered. One that went away during the fill isn't reported.
- **Standards.** In review mode a TNI standard needs the agent's confirmation even where the carrier preselected a different answer. Its mark on the page (blue) tells an assumption from an intake fact.
- **Identity checks.** A step with `businessNames` isn't answered while the carrier's registered business name differs from the intake's. If that name shows only after the answer went in, the answer stays and becomes the agent's. A step with `labelHas` is answered only when its question shows each intake word (GEICO's "Is this the customer's business?").
- **Limits TNI doesn't name.** `onlyIf` and `unofferedNote` leave a coverage limit to the agent when the list doesn't offer what TNI names, and the AI doesn't suggest one there (`manualOnly`). `exactOnly` takes an option only when it equals the answer (or an alias): never the one option beginning with or containing it, so GEICO Personal Auto's "No" is not the single "No, <reason>" a list holds, whose reason is the agent's.
- **A limit below the state's list.** A personal-auto split liability limit (25/50/25) that no option reads, and that is below every limit of the same shape the list offers (the state's list starts higher: MI, TX, GA), takes the list's lowest as TNI's standard (`belowMinimum`; Bodily Injury and Property Damage on GEICO Personal Auto, Bodily Injury & Property Damage on Progressive Personal Auto). The report names the replaced limit and the one picked, and the panel marks the answer as a standard. A limit missing from the middle of the list or above its top, one with another shape (a CSL), and None are never taken; no other coverage uses it.
- **Replace (`overwrite`).** Replace existing answers replaces a value that differs from the answer; an agent edit (`skip`) is still kept. A control already holding the answer is left alone, so no change event fires. `keepPreset` answers only an empty list, with Replace or without.
- **A unit's leftovers.** On a form that names its unit, a field still showing what a fill gave another unit is given this unit's answer.
- **Intake corrections.** A correction after a page was filled is traced to the answers it fed, on every quote tab. The panel warns and says to fill again or change it on the page. Nothing refills by itself.
- **A prefilled value isn't data.** A prefilled or page-generated value alone does not resolve missing intake data.
- **The agent's typing.** A write waits while the agent is typing in another field, then gives their focus back.

### Helpers

A click alone is not a result: a helper with `verify` is done only once its result shows. A total premium only counts with no stale-rates text and, on GEICO, once its pay plans show.

**How many clicks:**
- **A helper that draws a new view (`loads`) is clicked once.** Repeated clicks of GEICO's "+" queued adds that held its spinner for a minute. One whose view never shows is the agent's.
- **`revealed` and `appears` helpers** get two more tries in a fill, then are left to the agent.
- **A helper whose result already shows is done without a click** (`unlessSelector`, `alreadyShown`). This is so an extra commodity row or a second lookup never appears.

**GEICO's Recalculate:**
- **It is clicked once a quote, after 2 s of quiet.** GEICO drew its own coverage choices again after each Recalculate, so clicking after every answer lost the fill's and the agent's choices.
- **Its server poll isn't activity.** The quiet ignores GEICO's steady 2 s server poll (`isBeat`); otherwise the quiet comes only when a beat runs late.
- **Answers are watched after it.** Each answer is read again until GEICO's redraw is over (`keepAnswers`). An answer GEICO changed is put back once and flagged. The fill never recalculates again, and the agent is told to.

**What waits on what:**
- **A `whenClear` helper waits until nothing on the page is left for the agent.** That includes Recalculate, View More Payment Plans and Print.
- **A helper that resets many answers isn't clicked over the agent's answer.** While one the agent gave is on the page, `skipIfProtected` holds it (AmWINS' Default all answers to No).
- **One question on two pages is protected on both.** The panel files an agent's edit under the page (and vehicle or driver) it was made on. A carrier lists pages that show the same questions as `sharedEditPages` (`types.js`), and an edit on one protects the answer on the others: Progressive's Business Owner Info and its business type popup (BECAPopup), and Add Vehicle and Most Common Vehicles. NoHit is not one of them; its owner boxes are their own questions. Only answers are shared: an edit on the popup doesn't hold Business Owner Info's own Continue (`pageEditScope`). `test/shared-edit-pages.test.mjs`.
- **A button the agent presses during a fill is that step's move.** The fill clicks nothing after it. If the click also restructures the page, the fill halts so that positional rows are never overwritten.

**Units added by helpers:**
- **A driver or trailer counts as entered only once the carrier took its page.** Opening it, or filling answers there, doesn't count.
- **A vehicle counts as added only once its list shows its VIN after the agent came back.** The USDOT lookup's vehicles are on the list before they are added.
- **A unit form is held when it isn't clearly the active unit's.** A form filled for another unit, or a new one while the active unit was filled elsewhere, gets one check item. Only the agent can tell whose it is.
- **Nothing is added while a list holds as many units as the intake.** A row no intake unit can be read for may be one of them.
- **Helper records are kept per intake and quote tab,** so a reloaded panel never adds a unit twice.

**Covered buttons.** Before it clicks a helper or Continue, the kit checks what is at the button's centre (`coveredBy`). A dialog, message, chat window or mask there would take the agent's click while a script's click goes through it. So a covered button isn't clicked, and the panel says to close what is over it.

### Waits

Read this before shortening any wait. Each exists for something a page did:
- **Quiet means more than no DOM changes.** A wait for a quiet page also waits for the carrier's components not yet defined: GEICO's `gds-` elements draw their shadow roots when defined, which no observer is told of. On a server-backed page (Progressive), it also waits while the page is busy and for its requests to finish.
- **Answer waits are short because the recordings showed it safe.** Progressive redrew an answer's questions at most 114 ms after its request ended, and the page did nothing during a wait before Continue.
- **Consecutive waits share the page's quiet.** A page already quiet doesn't wait its whole window again.
- **A page's changes aren't all observable.** Counting quiet from before the first wait was tried and dropped: spinners shown by style, shadow roots drawn on definition and script-set values aren't observable, so a page was read the moment a hold ended.
- **GEICO's waits run long because its page draws late.**
  - The loader shows only 3 s into a load, so the fill waits up to a minute for a premium.
  - The VIN decode redraws the vehicle form and clears answers given before it (`waitFor`).
  - A list with one distinct option is still loading.
  - GEICO draws follow-ups (the USDOT address check, team driving) a moment after their question, so before Continue the fill waits for the page to be quiet and answers what it drew meanwhile.
  - GEICO drew its own values 9 to 14 s after Recalculate (`keepAnswers`).
- **A reset choice is given again only on a quiet page.** It waits for a second of quiet with no request finishing. Giving it again at once on a slow page was reset again.
- **The Continue fill lasts until the page has answered.** On a page that waits on its server, a second Continue sent during the first's request took Progressive to its error page. So the agent's click on Continue is held meanwhile. A Continue the page refused (no request sent, still on the page) is reported as refused.
- **The kit reads fast, so the time is in the waits.** Reading costs 1 to 15 ms on saved live pages.

### Ending, stopping and context

- **Stop is prompt.** A fill that stops (the agent's Stop or edit) ends every wait at its next wake. The rating redraw after Recalculate ends too, with nothing put back.
- **A fill has bounds.** It has 5 minutes and 60 rounds in all, then stops as on Stop and says why.
- **A fill outlives no panel and runs beside no other fill.** The service worker stops a fill whose panel went (`fill-watch`). A new fill in a frame waits for the old one to end.
- **A frame that never loads holds nothing.** Chrome holds an all-frames call until every frame has loaded, and one unresponsive iframe once held every fill, Stop and Clear for good. So frames not ready are asked alone, with a bound (`framesReady` in [core.js](../sidepanel/panel/core.js)). The top frame is never left out.
- **A fill is for the page it was asked on.** If the tab moved on before the kit started, nothing is filled, marked or clicked (`pageMoved`), and the new page gets its own fill.
- **A fill whose page went ends quietly.** Chrome keeps a page the agent left frozen (back/forward cache), and the fill's call on it never returns: on AmWINS the agent's click on Open New Application during the start page's fill held the panel until the intake was closed, and the application was never filled (W53-01). `runKit` therefore asks the tab every half second which top document it holds; once it is another one, the call ends after a second as a frame that answered nothing (`pageGone`), an automatic fill says nothing, and the page in front gets its own fill. A page that only changes its address keeps its document, and the kit ends that fill itself. A Stop the page doesn't answer on a page that stays is still said (`stopUnanswered`).
- **A retry follows the current document.** If the page reloads between the kit check and the call, the panel injects the kit again. The retry watches the top document that received the kit. Stop works across progress updates and prevents a retry from starting during reinjection.
- **A fill that breaks says what it did.** Once filling begins, a crash keeps the answers and protected edits on their original step. Only dispatched helpers count as clicks. A canceled proposal remains available on the next fill. Automatic filling pauses, Luna skips the partial report and an uncertain Continue is never retried automatically. If the page or step has already changed, the new page can fill. A failure during the initial wait still rejects the call.
- **Every crash has a run.** Even an automatic follow-up that crashes before its first answer logs `fill_error` alongside `fill_run`. The panel redacts the message before shortening it. The kit substitutes a fixed diagnostic for messages over 200 characters so a partial client value cannot cross that limit.
- **A fill lets go of what it holds however it ends.** Each thing it takes of the frame (hidden selectors, request listener, edit guard, its place as the running fill) is registered in `held` as it is taken, and `release` undoes them all.
- **A fill keeps its context.** It keeps the run, tab, carrier, page and intake revision it started with (`fillContext`), so a late result never lands on another quote.
- **A click is not proof of navigation.** On one-address applications the panel waits for the step's questions to change and settle (`watchNextStep`). A Continue that didn't take is clicked once more, and the log says it was retried.
- **The quote's state must match.** When the state picked on the quote (`quoteState`) isn't the intake's garaging state, filling waits until the agent confirms it or the two agree ([quote-state.js](../src/quote-state.js)).
- **A tab is the loaded intake's quote only on evidence that the quote was started with it** ([quote-owner.js](../sidepanel/panel/quote-owner.js)). A tab that opened an existing quote from a list is not this client's.

**Timeline.** A fill that halts or fails an answer carries its last waits, presses and answers as its `timeline`, without values ([trace.js](../src/kit/trace.js)). A live halt is diagnosed from the usage log without a developer recording. What the panel couldn't save on this computer is logged as a `client_error` (`storage: couldn't <what>: <error name>`).

### Carrier-specific policy the fill applies

These are TNI's answers to the maintainer's questions; `src/ai/rulebook/` records them.

- **The client's current carrier is the tab's carrier.** A red card says the carrier may decline or route the quote, and to check with the client. This shows only for a commercial auto policy with that carrier or one of no type, never for AmWINS or no prior insurance. It is no stop. For a policy of no type, the carrier's own question is the agent's; an expired one of no type is No on Progressive.
- **The owner doesn't drive.** GEICO's owner is left off the driver list only once the agent confirms the intake's "owner doesn't drive", or the intake marks that row Excluded; until then the owner stays a driver. When the owner is the only driver, which driver the quote lists is the agent's.
- **GEICO's USDOT Skip screen** is a stop screen: on NTL quotes TNI adds no USDOT number.

## Only what is on the page

The review list never invents a value and never shows a question or a value the rater page doesn't have: in its review state it shows only what is on the page at that moment (the maintainer's decision). An answer can take questions off the page or redraw them after the fill read them. Judged at the cursor (above), the fill doesn't make those items at all. What follows is the safety net for whatever still changes after a question was judged, and it is one mechanism for every carrier.

- **The report agrees with the page as the fill ends.** `reconcile` in [pagekit.js](../src/kit/pagekit.js) uses the fill's last read.
  - An item left for the agent whose field is gone is dropped: no blocker, no row.
  - Every other item takes what its field shows and offers now.
  - Questions kept off screen (`offPage`: another unit group, a closed coverage section, a collapsed or disabled field, a failed answer the page took away) say nothing of what the page shows.
  - Answers listed keep what the fill did, for the log. The panel shows what the field shows now (`now`), marks one no longer the fill's as `changed` ('you' or 'page'), and drops one whose field left (`gone`).
- **During the fill too, only a question on the page holds a `whenClear` helper.** A choice that failed against options the page has since redrawn is tried once more against the new ones.
- **The panel shows only what the kit read as the page's.** Its reading (`checkItems`, the kit's `present`) runs when the page in front changes, when Show on page misses, and when the agent opens This page. An item whose field is gone leaves the list and holds nothing (back if the page draws it again). A settled item is left as it is. A page that can't be read changes nothing.
- **A kept report reopened is of the page as it is now.** Another page's report says nothing of its page until that page is in front and read.

## When the carrier changes

A new question becomes unfamiliar; a missing option or rejected answer becomes a fill failure. When a known field looks renamed, or at least five questions and 40% of a page are unfamiliar, the fill reports `pageChanged`: the panel says the carrier seems to have changed the page, and Continue waits. Renumbering is covered by tests:
- Progressive's questions are still found after one (`npm run e2e -- --fixtures --renumber` replays every layout with shifted ids).
- GEICO renumbers on every redraw and its rules hold no number (`npm run mock:geico` redraws with new numbers and checks that the agent's corrections stay protected).

Reworded text or a renamed data-model field leaves that question unfamiliar, never answered as another. Layouts record each field's data-model name, so a rule can move from text to `field`. Layout capture and rule-coverage reports provide evidence for review. Detection does not reliably catch a changed meaning under the same data-model name, or every changed conditional branch.

Capture the affected scenario and its predecessor answers. Classify the change as mapping, control or semantic, then update a scrubbed fixture and expected outcome. Do not infer applicability from a field's presence or absence in one saved page. Use [corrections](corrections.md) for an observed failure and [new carriers](new-carrier.md) for expanded scenario support.

## Related code and checks

Start from [pagekit.js](../src/kit/pagekit.js) (`fill`, `apply`, `reconcile`), [cursor.js](../src/kit/cursor.js) and [locator.js](../src/kit/locator.js) for the engine; [plan.js](../src/plan.js) for resolved steps; [src/content/carriers/](../src/content/carriers/) for page adapters; [recorder.js](../src/content/recorder.js) for page changes; [sidepanel/panel/](../sidepanel/panel/) for the panel's side. Focused tests: [pagekit](../test/pagekit.test.mjs), [recorder](../test/recorder.test.mjs), [panel safety](../test/sidepanel-safety.test.mjs), [restricted](../test/restricted.test.mjs); [testing](testing.md) covers real-browser harnesses.

Panel safety tests extract named functions from the panel's parts read as one text ([test/panel-source.mjs](../test/panel-source.mjs), which lists the parts in order: a new part goes there too), so preserve their top-level declarations or deliberately update that harness. Pagekit's unit harness uses a minimal DOM/ExtJS implementation (with bare shadow roots and slots); passing it does not establish live portal compatibility. [geico-mock.mjs](../scripts/geico-mock.mjs) (`npm run mock:geico`) runs field-key, GEICO's page adapter, pagekit and the recorder in an isolated world over the scrubbed GEICO quote ([fixture](../test/fixtures/geico/quote.html)), real shadow DOM included, with GEICO's behavior played by [its mock script](../test/fixtures/geico/mock.js): no proof of GEICO's own scripts either.

Not yet checked live:
- Whether GEICO reflects a radio pick on its host.
- Its date and VIN masks, and the street box's suggestion list.
- select2's open lists.
- The step the owner check form (with the SSN) shows under.
- Its validation messages, and render numbers across validation errors.
- How GEICO's React reads the page-world press.
- Whether a layer that takes clicks without showing covers a button.
- Progressive's unit-group paging.
- A GEICO unit form the agent discarded after a fill answered it.
