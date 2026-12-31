# Developer recording of a quote

Read this when making, reading or changing the developer recording: one quote on a carrier's page recorded from start to finish, every action with its time, the page's redraws and requests, and the extension's own fills and waits in the same timeline.

## Why

The usage log sees an agent's run only to within the recorder's 1.5 s poll, sees a click only as the button's words, and is paused while a fill runs. It has no millisecond record of what the page did after each answer, so it can't say which part of a wait is slack or when a question a page draws late (GEICO's team driving and hazmat placard) appeared. A recording gives one timeline a person and a script can read, so the fill's order, its waits and a new carrier's flow are judged on evidence rather than on memory of a live run.

## Boundaries

- **The recorder only watches.** The trace never clicks, types, scrolls or navigates, and nothing in it can (`test/trace.test.mjs` keeps it so).
- **Unpacked and source builds only.** The store build never shows the recording card or its shortcut (`storeManifest` in [package.mjs](../scripts/lib/package.mjs) leaves Alt+Shift+R out of the store zip).
- **One tab.** A recording records the tab it was started on, and only that one; it doesn't follow the panel to another tab, so an unrelated carrier tab open beside the quote never ends up in it. Start it on the quoting page itself, before the quote.
- **An intake is required.** Without one there are no redaction terms, and the panel refuses to start, as it refuses a page capture.
- **Never uploaded.** The recording has no network path; it is saved as a file and nothing of it reaches the usage log.
- **No automatic tuning.** A recording is evidence; a wait or a rule changes through [corrections](corrections.md) with a test, and [browser filling](browser-filling.md) before any change to a wait.
- **No new permission that shows a warning**: one would disable the installed extension until every agent accepted it ([permissions](#permissions)).
- Not video, not network bodies, not the agent's other tabs or windows, and not a replacement for the usage log every agent runs.

## Making a recording

In an unpacked build, Settings → **Advanced, for setup only** has **Developer recording**: **Record this quote** (or Alt+Shift+R in the focused window's panel), do the quote, then **Stop and save**. While it runs the footer shows a pill with its time and events (and "memory only" when it can't write them), a Note box that adds a note and a moment, and Stop. Alt+Shift+C during a recording also adds a note naming the capture's file.

A fill asks for the trace as it starts, so a fill already under way when Record is pressed says nothing of its own: press Record before the quote. Luna's page reviews are traced only when they start while the recording runs on their tab.

The recording is saved as one zip, `recording-<id>.zip`, in Downloads, through an anchor as captures are (no `downloads` permission, no multiple-downloads prompt). Move it into ignored `layouts/recordings/`. It holds `recording.json` (the manifest), `events.jsonl` (the timeline, in order) and `layouts/` (a layout per moment).

A quote of another product is recorded the same way with that product's intake loaded; the recording is named by the carrier the panel fills (`geico-pa`, `progressive-pa`).

## Reading it

```bash
npm run recording -- layouts/recordings/recording-<id>.zip [--out file.md]    # or the unzipped folder
npm run recording -- --compare <a> <b> [--out file.md]                        # two recordings of one quote
```

([recording.mjs](../scripts/recording.mjs), [lib](../scripts/lib/recording.mjs).) It writes `reviews/recording-<id>.md` and its numbers as data beside it, `reviews/recording-<id>.summary.json` (`recordingSummary`), both ignored. The [recording-review skill](../.claude/skills/recording-review/SKILL.md) is the routine for reviewing one. The report gives:

- the build, the manifest's `session`, `rules`, `defaultsHash`, `settings`, `platform` and `versions` (what the run needs to be reproduced), and a warning when a recording's format is newer than the report reads;
- **Flow**: the steps in order, how long each was on screen, when its page loaded, and the button that left it, the agent's ("(you)") or the extension's;
- each step's lines in time order: the agent's clicks, keys and changes, each burst that drew or took away questions with the time since the last action, the first ten HTTP errors per step, each of the fill's answers with the wait after it, each other wait with what it was for, how it ended and its slack, each Luna call, and an `↑` on an answer above the previous one on its step;
- **Where the time went** (when the recording has the extension's account): per step, time on screen, while a fill ran, its answers, its waits and their slack, the page's requests, and time without a fill;
- **Request waterfall by frame, step & action** when requests were recorded, with slow or busy actions, HTTP errors, nearby answer losses and wait slack (see below)
- **Luna**: per call, each question with what Luna picked or left, the sources it cited and its explanation;
- **Waits by kind**: per wait kind, count, median, longest, how many ended quiet, at their limit or stopped, and the median slack;
- **Outcome of each fill**: each `fill_run` copied in, with the fields that failed, were left or were unfamiliar and why (by `code`); each `moment` names the layout file taken when a fill left something or at a note.

`--compare` flags first each answer A's fill gave and the page kept that B's didn't, and each field key the page kept fewer times in B, then the buttons, each wait kind's count and median in both, and the totals: the check that a shortened wait still answered the same things. Answers are matched by field key (by label where there is none); the trace names no vehicle or driver, so equal counts can still hide one missing in B.

For a quote without a recording, `npm run session -- <session, fill run or problem report id>` ([session.mjs](../scripts/session.mjs)) tells it from the central usage log in time order.

Keep recordings out of the usage scripts' inputs. Their events aren't usage events, yet [events.mjs](../scripts/lib/events.mjs) reads any `.jsonl` it is given without checking, so a recording passed to `npm run summary`, `npm run review` or another usage script would be counted as usage.

### Reading the request waterfall

The report picks up to three groups each for nearby answer losses, failures, summed duration, longest request and request count. Within each group, numbers follow request start order. Larger groups show the first request, the slowest, a failure and examples near answer losses. The summary JSON’s `waterfall` has every group and request with a known or recoverable start, including offsets in ms from recording start. JWT-shaped path segments appear as `:token`. Without requests it is empty and the Markdown section is omitted. Comparison is unchanged.

- A group follows the most recent action in that frame and step, using the start of a kit answer. A gap over three seconds starts a new group. An action over three seconds old is omitted unless its answer is still underway. Missing frame numbers use frame 0. A wait overlapping a request or starting within one second afterwards shows its own slack (see below).
- Known durations sum even when requests overlap. When the end is missing, the report uses start plus duration. Without either end or duration, completion stays unknown, the request gets no retention links and subsequent slack in that frame is uncertain. HTTP 200–399 counts as OK, 400 and up as failed, with 408 and 504 also counted as HTTP timeouts. Missing or zero status is unknown. Browser timeouts cannot be inferred.
- For a page change to an autofilled field (excluding same or formatting-only repeats), `answer.changed` or `answer.not-kept`, look for the latest completion within one second and any requests still running at observation. Each matching request’s `retention` gives the field key, reason and `afterMs` (null while in flight). These are timing clues only. Usage rows can arrive late and the panel stamps them as frame 0 regardless of origin. Check the step, tab and kit trace before drawing conclusions.

### Reading slack

A wait's *slack* is the time between the last thing the page did in the wait's own frame (its last burst or request, or the wait's own `lastChange` and `lastHeld` if later) and the moment the wait ended. A wait at its limit names what still held it (the page busy, changing, its requests). Caveats:

- The trace sees a request only once it has ended. One that began before a wait ended and ended after it counts as running then, and that wait had no slack; but a request still running when the recording stopped is never seen, so a wait near the end of a recording can show slack it didn't have.
- When the wait itself saw the page change or busy 250 ms or more after the trace's last change, the line says so: that part is not slack.
- A component still undefined once its 3 s are over no longer holds the wait, so slack after that is the fill no longer waiting on it, not evidence the component was ready.
- Waits that only poll (an address's suggestions, a list's options, GEICO's watch after Recalculate) have no event of their own; they show in an answer's `applyMs` or between the kit's events.
- Waits at the same time in several frames count once in **Where the time went**.
- The trace's observer changes the page's timing a little; compare a timing judged from a recording with `fill_field.timing` from runs without one.
- A recording is evidence for its own scenario: say how many recordings a claim rests on. A long pause before a click is a pause, not a problem.

## What a recording holds

Built ([trace.js](../src/content/trace.js), [src/kit/trace.js](../src/kit/trace.js), [dev-recording.js](../sidepanel/panel/dev-recording.js), [recording.js](../sidepanel/recording.js), [src/recording.js](../src/recording.js)):

- **The agent's actions**: pointer, click, key, input, change, focus, blur, scroll, visibility and resize events with millisecond times from the page's clock and the target's field key, label, kind and box. A key is kept by its name for Enter, Tab, arrows and the like, else only as `printable`; never a character, never on a password field. Who did a change follows the recorder's rule (the agent's only with a trusted gesture on that control within 2 s, since the kit's clicks on radios fire trusted events too), and the report is stricter: every change needs that gesture on that control.
- **The page**: a `burst` per run of mutations (including open shadow roots, which GEICO's components use) with the questions it drew and how many it removed; each same-origin `request` with its timing and HTTP status, its path without query or ids, redacted; each new document's `page` and, from load, its `load` times.
- **The extension**: under the `trace` fill option, the kit's own account (`kitTrace`) as `kit` events: the fill's start and end with its counts, each wait (what for, `quietMs`, `maxMs`, how it ended, what held it), each answer (`applyMs`, `timing`), each press. The trace rebuilds each from its documented fields only, since the page could dispatch the same event. AI answers and the agent's picks from the panel are traced the same way with their `source`. Without `trace` the fill is the same.
- **The panel**: every usage event it logs for the recording's session, as logged (already redacted); its fill spans with what was going in (`fill`, `pick`, `ai`) and the fill's `run`; moments (a layout from the kit's `capture()`, as Alt+Shift+C saves it); notes; `panel` events when it leaves or comes back to the recorded tab.
- **Luna**: each call of a page review that started while recording on that tab, as `luna` events: the request's state as sent (already redacted), Luna's raw answer before code checked it (so a decision there may still have been refused: the report's lines and the panel's cards say what was accepted), model, outcome, tokens and time. For Decisions refusals, match the field id in the panel’s `ai_context` event to `check.crossCheckReasons` (see [learning](learning.md)). The claims-box review and the driver-name check aren't traced.

Not built: screenshots, DOM snapshots, the page's `changed`, `message` and `lists` events, a burst's spinner, the panel's other markers (the automatic fill's timer, layout jobs), a page-world request watcher (one would see requests still running, but it changes the page's globals, so it would be injected only while recording), a full order-down-the-page section, a late-drawn-questions section and an agent-versus-extension section. Their constraints are below.

## Privacy, credentials and client data

- A recording holds client data: the questions' labels, the options picked, steps and page paths as the quote showed them (redacted where they name someone). The zip, its folder and `reviews/recording-<id>.md` stay in ignored `layouts/` and `reviews/` on the computer that made them; nothing from them goes into a commit, a pull request or an issue. The report's Luna section holds the intake values Luna cited: the redactor replaces names and identifiers, not numbers or yes/no answers, so the report is handled like the recording.
- Events are redacted as usage events are: labels, button texts, paths and field keys through the intake's redactor; text values as lengths and `matchesIntake`; choices as option texts. Typed text and keystroke characters are never kept; the developer's scenario name and notes are, redacted.
- Credentials stay out: password fields are never read, and the upload token and the agent's OpenAI key live in settings no content script can read (`setAccessLevel` in [background.js](../background.js)); the recording store never reads them.
- A fixture built from a recording goes through the same scrub and privacy scan as `geico-fixture.mjs` (`findPii`, token patterns; nothing written on a finding).

## Where the data lives

While recording, the panel writes to the extension's Origin Private File System in chunks (every 200 events or 5 s), and rewrites `live.json` every 10 s. A panel reload or close loses nothing already written: the next panel offers **Save the unfinished recording** and **Discard** (deleting it once the developer confirms; it can't be undone). One whose `live.json` was written in the last 30 s is another panel's recording and is never offered. A chunk the browser refuses stays in memory, and the panel says how many events are kept only there; a recording kept in memory only whose save fails is lost, and the panel says so.

With no panel answering, the trace in the page keeps up to 2,000 events (a `gap` event counts any it dropped) and stops itself after a minute. A recording saved from there has `ended: null`, and the report says it was cut short. A recording also stops and saves itself when its client goes (cleared, or another client's intake loaded), when the panel pops out or docks, and when the recorded tab closes. When the panel follows another tab, the recorded tab's new documents still get the trace, and the report says how long the panel was away. On Progressive the kit runs in the page's own world, so the trace can't read ExtJS state there; labels come from the recorder's readers.

## Permissions

The design adds no permission. A permission with a warning disables the installed extension until the user accepts it.

- Screenshots, if built: `captureVisibleTab` with host permissions alone is refused ("Either the '<all_urls>' or 'activeTab' permission is required", checked in the packaged build). `activeTab` shows no warning but is granted by a gesture on the extension, for the tab until it navigates, so Progressive's page loads would need it again; `<all_urls>` warns, so only in the unpacked copy's manifest or as an optional permission asked for when recording starts. That choice is the screenshot step's decision.
- No `debugger`: it can't be optional, adds a warning, and shows "is debugging this browser" on every tab. No `downloads` (anchor downloads suffice), no `tabCapture`, no `tabs`, no new host. The Alt+Shift+R command is not a permission.

## Decisions

The maintainer's:

1. **Who records**: unpacked and source builds only.
2. **Where recordings go**: one zip in Downloads, moved into `layouts/recordings/`; no folder picker, no local-server endpoint.
3. **One tab**: the tab it was started on, on the quoting page itself.
4. **Saved pages, when built, are raw with credentials removed**: text and values as the page shows them, since redaction can erase the evidence (a registered name block, a USDOT record); scripts dropped, hidden inputs emptied, URLs without query strings, token-shaped attributes (the patterns in [geico-fixture.mjs](../scripts/geico-fixture.mjs)) removed. Screenshots are raw too. Both stay in ignored `layouts/`.
5. **Every agent's version** comes only after the maintainer's own recordings, with TNI's privacy wording first.

Design choices:

- **A separate trace beside the recorder.** The recorder runs in every agent's quote page, polls, pauses during fills and has live history behind its judgement calls. The trace is its own script, injected only while recording, reading the page through the recorder's exported readers (`read`), so a recording's `ref:GiveYear` and a `fill_field`'s are the same question and a reading fix lands in one place, with no new code path for agents.
- **Screenshots, if built, through `captureVisibleTab` from the panel**, the viewport only, coalesced to at least 600 ms apart (Chrome allows two calls a second), with the scroll position; none on a stop step or while a password field is on the page. Never `chrome.debugger`, and never for a version agents run.

Open questions for the maintainer: screenshots as JPEG or PNG, and whether to skip them while an SSN field holds a value on GEICO's Business & Owner Info; whether the page-world request watcher is needed for the Recalculate wait; whether the recording routine replaces the manual new-carrier routine (a local note, `docs/kesif-plani.md`).

## From the developer's recording to every agent's

| Layer | Every agent |
| --- | --- |
| The fill's waits | Central already, as `fill_run.waits`: counts and ms per wait kind, no client data, on TNI's own server ([learning](learning.md)) |
| Events with ms timing, positions, bursts, requests, attribution | Not designed. Could go central as a new bounded event type, redacted as now, if the three conditions below hold; volume, the queue's cap and the review scripts' loaders would need sampling and a kill switch |
| Kit presses | Stay in recordings |
| Screenshots | Never: pixels can't be redacted and show names, premiums and SSNs as the page shows them |
| DOM snapshots | Never central; the redacted `page_layout` is the DOM's structured stand-in |

Before anything more goes to every agent: TNI's decision (the store listing's privacy practices describe what the usage server receives, [store release](chrome-web-store.md)); the server deployed with the new type before the extension sends it (an unknown type is refused and parked, [usage-log.js](../sidepanel/usage-log.js)); and a volume measured from developer recordings.

## Code and tests

Trace: [trace.js](../src/content/trace.js), the kit's [trace.js](../src/kit/trace.js). Store and panel: [recording.js](../sidepanel/recording.js), [src/recording.js](../src/recording.js) (`newManifest`), [dev-recording.js](../sidepanel/panel/dev-recording.js), [settings-view.jsx](../sidepanel/panel/settings-view.jsx). Report: [scripts/lib/recording.mjs](../scripts/lib/recording.mjs). Shapes: `TraceEvent` and `RecordingManifest` in [types.js](../types.js). Tests: `test/trace.test.mjs`, `test/recording.test.mjs`, `test/session.test.mjs`, the recording tests in `test/pagekit.test.mjs`, `test/sidepanel-safety.test.mjs` and `test/panel/settings-view.test.jsx`, and the recording in `npm run e2e:extension` ([testing](testing.md)).
