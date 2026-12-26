# Spec: USDOT lookup against FMCSA's public data

Status: **proposal**, nothing built. Written 2026-11-24, checked against `main` at 98ca1566 on 2026-12-16, revising an earlier draft ("Auto USDOT Validator") to fit the side panel. The figures under [What was measured](#what-was-measured) come from live queries on those two days, with no client data.

## Goal

Some clients leave the USDOT box blank or write "None" when they already have a number. Today an agent who suspects this leaves the panel, searches SAFER by company name and compares by eye. The panel should do that search when the intake loads, and show the agent any carrier on FMCSA's register that matches the client's phone, email or name and state. When the intake does give a number, it should check that the number belongs to this business.

What the lookup finds is evidence for the agent, not a client fact. Nothing here fills the USDOT box or answers a carrier's question by itself.

### Rules this can't break

- **The agent decides.** A match is shown as an intake check. Only the agent's click puts the number in the USDOT box, and the panel treats that click like any other edit the agent makes (`agentEdited`, `edited: true` on the steps that read it).
- **Nothing waits for it.** Loading, reviewing and filling never wait for the lookup. If it fails, the panel shows one quiet line with a Try again link.
- **No numbers in the logs.** Usage events say what kind of match was found and what the agent did. They never hold the number found, the name, phone, email or address (the same rule as `intake_profile`, [learning](learning.md)).
- **FMCSA's word doesn't overrule the intake.** If the client wrote "None" (`applicant.noDot`) or "will have one within 60 days" (`applicant.mcDotWithin60Days`) and FMCSA has an active number at their phone, the agent sees both side by side. Neither answer is changed until the agent acts.

## What exists today

- **The intake fields** ([schema.js](../src/schema.js), [normalize.js](../src/normalize.js)):
  - `applicant.dot` is digits only, 1–8 of them. Anything else stays as written and raises the check `id.invalid`.
  - `applicant.noDot` is true when the box says No, None or N/A.
  - `applicant.mcDotWithin60Days` holds the "will have in 60 days" answer, and `applicant.mc` the MC number.
  - `applicant.name` is the company name, `applicant.phone` is formatted `(XXX) XXX-XXXX` by `toPhone`, and `applicant.email` is lower case.
  - The address is `garaging.street`, `.city`, `.state` and `.zip`.
- **Existing DOT checks.** Intake checks are `intake.warnings` entries `{ code, path, level, msg }`, drawn as step 1's checks (`checks-view.jsx`). The DOT box already has `dot.none`, `dot.pending` and `filings.no-number` (filings needed but no USDOT or MC).
- **Adding checks after load.** The panel already does this from a network answer: Luna's NTL checks in [assistant.js](../sidepanel/panel/assistant.js) push and replace warnings by code once the intake has loaded.
- **Network calls.** They run in the panel, not the service worker: `callModel` in [luna.js](../src/ai/luna.js) takes a `fetchImpl`, so tests pass a fake one.
- **Logging.** The usage contract is [usage-schema.js](../src/usage-schema.js) (`SCHEMA_VERSION` 14). A new event type changes its fingerprint, so the server has to be deployed before the extension that sends the event.
- **Products.** The panel also quotes personal auto, whose intake has no USDOT number. The lookup is for commercial auto only.
- **No FMCSA code yet.** The manifest doesn't allow `data.transportation.gov`.

## What was measured

Datasets and times: 2026-11-24, from a desktop connection without an app token. Each time is one or two requests, so read them as rough. Counts: 2026-12-16, over the whole Census file.

| Dataset | ID | Status |
| --- | --- | --- |
| Company Census File | `az4n-8mr2` | Live. Has `dot_number`, `legal_name`, `dba_name`, `phy_*`, `phone`, `cell_phone`, `email_address`, `status_code` (A/I/P), `docket1prefix`/`docket1`/`docket1_status_code`, `power_units`, `total_drivers`, `safety_rating`, `carrier_operation`, `add_date`, `mcs150_date` |
| Motus Carrier – All With History | `inys-ebih` | Live. Has `usdot_number`, `docket_number`, `op_auth_type`, `op_auth_status`, `bipd_file`, `min_cov_amount` |
| Motus Insur – All With History | `c5y8-a4uz` | Live |
| Motus InsHist – All With History | `3uet-3z4i` | Live |
| Motus RevokeSuspend – All With History | `wb4f-neki` | Live |
| Motus AuthHist – All With History | `yu5v-wbh6` | Live |

Against Census (`az4n-8mr2`):

| Query | Time |
| --- | --- |
| `dot_number = '…'` | 0.74 s |
| `email_address in ('a@b.com','A@B.COM')` | 0.74 s |
| `$q=<name>` with `phy_state = 'TX'` | 1.2 s |
| `phone in (…) OR cell_phone in (…)` | 1.3 s |
| `lower(email_address) = '…'` | **4.6–5.7 s** (two runs; don't use it) |

- **Phones** are stored without dashes or brackets. 99.7% of the 4.4 million filled in have 10 digits. `cell_phone` is filled in on only about 3% of records.
- **Emails** are all lower case or all upper case in 99.95% of the 3.0 million filled in, so matching those two forms is enough.
- **About half the register is inactive:** 2.25 million records are active (`A`), 2.29 million inactive (`I`) and 1,467 have status `P`.
- **Some phone numbers are on many records.** In Texas the top one, on 2,126 records, is a placeholder (`1112223333`). The next seven are real-looking numbers on 162 to 425 records each, nearly all under different company names. Filing services that give their own number would explain those, but that wasn't checked.
- **Census already holds the MC number and registration status.** So the first version needs no Motus queries to show them.

## When it runs

For a commercial-auto intake:

| Intake | Mode | Query |
| --- | --- | --- |
| `applicant.dot` is a valid number | **Verify** | One Census row by `dot_number` |
| Blank, `noDot`, or invalid number (`id.invalid`), with at least one usable search | **Find** | Census by phone, email, and name + state, in parallel |
| No valid number and no usable search | None | Nothing is sent |

- **When it runs.** Start on load or open with a snapshot of `applicant.dot`, `.name`, `.phone`, `.email`, `garaging.state`, `garaging.city` and `garaging.zip`. Run again if any of those inputs change after a finished edit or when [address verification](../sidepanel/panel/intake.js) applies a correction after load.
- **Stale answers.** On each run, advance the sequence number and clear the previous result before checking the cache or deciding to skip the search. Ignore late responses and cache reads from older runs.
- **Repeat runs.** Reuse a successful result for 30 minutes in memory and in `chrome.storage.session` only for the same intake and all seven inputs. City and ZIP stay out of the queries. If only those change, the panel can reuse the original search responses but must rescore all candidates, including those previously below the display threshold.

## Queries (Census only)

Every query asks for `dot_number, legal_name, dba_name, phy_street, phy_city, phy_state, phy_zip, phone, cell_phone, email_address, status_code, docket1prefix, docket1, docket1_status_code, power_units, total_drivers, carrier_operation, add_date, mcs150_date` with `$limit=15`.

1. **Phone.** `phone = 'NNNNNNNNNN' OR cell_phone = 'NNNNNNNNNN'`, using the digits of `applicant.phone`. Placeholder numbers send no query:
   - all one digit repeated, `1234567890`, `0123456789` or `1112223333`;
   - area code `000`, `555` or `999`;
   - exchange `555-01XX`.
2. **Email.** `email_address in ('<lower>', '<UPPER>')`. A malformed email (`email.invalid`) sends no query.
3. **Name and state.** `$q=<core name>` with `phy_state = '<garaging.state>'`.
   - **The core name** is the company name in upper case, with punctuation and the business-form endings removed: LLC, L.L.C., INC, CORP, CO, LTD, LP.
   - **The search term** keeps words like TRUCKING or LOGISTICS, because without them the full-text search gets much noisier.
   - **Find** compares names after also removing these trade words from both sides: ENTERPRISES, TRUCKING, LOGISTICS, TRANSPORT(ATION), EXPRESS, FREIGHT, SERVICES. Empty names never match. **Verify** keeps trade words when deciding whether to confirm a number.
   - **A core name of fewer than 3 letters** sends no query.
   - **No state** means no name query. A nationwide search on a name returns many unrelated businesses, and without a state an exact name reaches "Possible" only when the city or ZIP matches too.
4. **Verify.** `dot_number = '<digits, no leading zeros>'`.

- **Timeouts.** Each request times out after 6 s, with one retry after about 400 ms on a 429 or 5xx response.
- **Partial failures.** Find uses `Promise.allSettled`. Keep each search's outcome and set of distinct USDOT numbers before merging rows. Score the surviving results and say which search failed.
- **Contact points.** Check phone and email independently. Only a successful search for that contact returning 1–5 distinct USDOT numbers can award points, and only to numbers it returned. A failed, skipped or empty search contributes no points or match reason, even when another query returns the same contact.
- **Shared contacts.** More than 5 distinct numbers means the contact is shared and scores nothing. Show the count on the card ("this phone is on 15+ registrations"). If a response hits the 15-row limit but duplicates leave only 1–5 distinct numbers, sharing is uncertain and the contact earns no points.

## Scoring (Find mode)

Candidates are merged by `dot_number`, and each one's score is the sum of its signals below, capped at 100.

| Signal | Points |
| --- | --- |
| Eligible phone match (phone or cell, once) | 55 |
| Eligible email match | 55 |
| Legal or DBA name matches exactly after Find's trade word removal | 40 |
| *or else* the names are close: word overlap ≥ 0.75 | 25 |
| `phy_state` and garaging state both present and equal | 15 |
| Same nonempty city, *or* same 5-digit ZIP (once) | 10 |

- **High match** at **70 or more**, **Possible match** from **45 to 69**. Below 45, nothing is shown.
- **An eligible phone or email on 2 to 5 USDOT numbers** still scores, but a carrier found that way is at most a Possible match unless its name is exact or close too. Otherwise the same phone and state would mark several unrelated carriers High. The client may also have registered more than once, so they are still shown.
- **No "weak match" pill.** The earlier draft had one, but an agent can't act on it and it teaches them to ignore the card.
- **Registration status never changes the score.** An inactive match is still worth seeing because the client may be running under a new entity.
- **The points are a starting guess.** Nobody has tested them on real intakes. An exact name ignores the trade words, so EAGLE TRUCKING and EAGLE LOGISTICS in the same state score 55 and show as Possible. Before release, run Find on past intakes whose USDOT is known, with the number hidden, and count how often the right carrier comes first and how often a wrong one is shown.
- **Some combinations:**
  - phone + state = 70 (High, when the phone is on one USDOT number only);
  - phone alone = 55 (Possible);
  - name + state + city = 65 (Possible);
  - name + state = 55 (Possible);
  - close name + state = 40 (not shown).

## Verify mode

Compare the intake's core name with the legal and DBA names using the same normalization on each, **keeping trade words**. EAGLE TRUCKING LLC matches EAGLE TRUCKING, INC. EAGLE LOGISTICS in the same state only qualifies for review. Use the first applicable row after a successful lookup.

| Result | When | Shown as |
| --- | --- | --- |
| Not on the register | No row | Check whether the number was mistyped or registered recently |
| Confirmed | Exact nonempty core name match to legal or DBA name and both states present and equal | Info showing the number, matching name and state |
| State differs | Exact nonempty core name match and both states present but different | Info showing both states in case the carrier moved |
| Needs review | Missing intake name, no usable Census name, either state missing, or only an exact or close match under Find's looser rules | Check showing the intake and Census details side by side |
| Name differs | Neither legal nor DBA name matches even under Find's rules | Check whether the number belongs to another business |

## In the panel

- **Registration status** appears separately beside every Census row in both modes. Read only the row's `status_code`. Show `A` as "Active", `I` as "Inactive", `P` as "Status P", any other code as "Unknown status" and a blank or missing value as "Status unavailable". A confirmed identity can have any of these statuses.
- **Find mode** adds one intake check, code `dot.found` and path `applicant.dot`, at level `check` for a High match and `info` for a Possible one. It's drawn in step 1's checks with a card that shows:
  - **the badge and reasons:** High match or Possible match, then the reasons in words ("Same phone, same state");
  - **the carrier:** USDOT number, MC number (when `docket1prefix` is MC), legal name and DBA if different, city and state, power units and drivers, registration status, and when the MCS-150 was last updated;
  - **what it contradicts:** when the intake says None or "within 60 days", one line saying so;
  - **Use this USDOT:** puts the number in `applicant.dot`, exactly as typing it in client details would, so `noDot` clears the same way and `id.invalid` goes. The MC number is left alone (see [open questions](#open-questions-for-tni)). The check becomes info ("You used the USDOT FMCSA found") and offers Undo, as other checked items do;
  - **Open in SAFER:** opens `https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY&query_type=queryCarrierSnapshot&query_param=USDOT&query_string=<n>` in a new tab;
  - **Not this carrier:** marks the check as checked for this intake. A later run that finds the same number doesn't raise it again;
  - **more candidates:** one link, "2 more possible matches", lists them with the same buttons.
- **Verify mode** uses `dot.verified` (info) only for Confirmed, `dot.not-found` (check) for no row and `dot.mismatch` for the remaining results (info for State differs, check otherwise). Each offers Open in SAFER.
- **While it runs**, the checks' title carries a quiet "Checking FMCSA…".
- **When Find has no qualifying candidate**, there's no match card. Still show any search failure.
- **When it fails** (time-out, error, offline), one info line says "FMCSA check didn't answer", with a Try again link.
- **The words** live in [messages.js](../sidepanel/panel/messages.js) by id.
- **Accessibility.** A finding is announced once, and the buttons work from the keyboard.
- **Luna** isn't told about the lookup in the first version.

A `check`-level finding is not a review blocker: the agent can fill without answering it, as with other checks. Whether a High match on an intake that says None should block filling is an [open question](#open-questions-for-tni).

## Code layout

| File | Holds |
| --- | --- |
| `src/fmcsa/datasets.js` | Base URL, dataset IDs, the columns each query asks for |
| `src/fmcsa/inputs.js` | Search inputs from the client record: phone digits and the placeholder filter, email, core name and the words ignored when comparing names, state, city, ZIP, DOT. Returns null when there's nothing to search |
| `src/fmcsa/queries.js` | The SoQL for each query, with values quoted (a `'` doubled) |
| `src/fmcsa/score.js` | Merge, shared-value guard, scoring, tiers, reasons; Verify's comparison |
| `src/fmcsa/client.js` | `lookup(inputs, { fetchImpl, token, signal })`: the requests, time-out, retry, `allSettled`. No DOM, no `chrome.*` |
| `sidepanel/panel/dot-lookup.js` | When to run, the sequence number and cache, turning a result into `intake.warnings` entries, the buttons, logging |

- **Everything under `src/fmcsa/` runs on Node**, so the tests need no browser. The panel module is the only part that touches the store, storage and `fetch`.
- **The shapes** shared between the two (inputs, candidate, result) are typedefs in [types.js](../types.js).
- **The token.** A new managed setting, `socrataToken` in [managed-schema.json](../src/managed-schema.json), sent as `X-App-Token`. Without it, the queries still work at Socrata's lower shared rate limit, so a token isn't needed to start.

## Logging

There are two new events, so `SCHEMA_VERSION` goes up by 1 and the server is deployed first ([hosting](hosting.md)).

| Event | Fields |
| --- | --- |
| `dot_lookup` | `mode` (find / verify), `outcome` (high, possible, none, verified, needs-review, name-differs, state-differs, not-found, error, skipped), `signals` (the reasons of the best match, e.g. `["phone","state"]`), `candidates` (how many were shown), `shared` (phone and/or email found shared), `registration` (active, inactive, p, unknown or missing for the top row, omitted without a row), `ms` |
| `dot_lookup_choice` | `choice` (used, dismissed, safer, undo), `rank` (1 for the top match) |

From these, a weekly review can tell how often a hidden USDOT turns up, which signals find it, and how often agents agree.

## Rollout

1. **Find and Verify, Census only.** Everything above, plus:
   - **Manifest permission.** `https://data.transportation.gov/*` is added to `host_permissions`. A new host permission disables the store copy after its update until each agent accepts it, so tell the pilot agents before it ships, or ask for it as an `optional_host_permissions` grant from Settings. The second is safer.
   - **Privacy and store listing.** The privacy policy ([server/privacy.html](../server/privacy.html)) and the store's data disclosure ([store release](chrome-web-store.md)) say that the client's USDOT number, company name, phone, email and state are sent, in the request's address, to the U.S. DOT's public data site to look up their registration.
   - **Docs.** [Learning](learning.md) describes the new events.
2. **Motus details** (separate PR), for the top 1–3 candidates with a score of 45 or more, in one parallel batch (`usdot_number in (…)`):
   - authority type and status (`inys-ebih`);
   - the active BIPD filing and its insurer (`c5y8-a4uz`);
   - any revocation or suspension order (`wb4f-neki`);
   - recent BIPD cancellations (`3uet-3z4i`);
   - authority status changes (`yu5v-wbh6`).

   These are shown as pills on the card. How recent counts as "recent" is TNI's decision, recorded beside the rule with its date before it ships (see open questions).
3. **Later, if the logs show a need:**
   - an address match (street number + street word and ZIP, with the same >5 shared guard);
   - a check that finds a replacement dataset ID automatically. Until then, a 404 or missing column gives the "didn't answer" line and a `dot_lookup` event with outcome `error`, and the new ID ships in a release.

### Left out of the earlier draft, and why

- **Latency targets** (<1.0 s, <1.5 s): measured queries took 0.7–1.3 s cold. Nothing waits on them, so no test should hold a number.
- **The weak-match pill** (30–44): it gives the agent nothing to do.
- **Name search without the state:** it finds mostly unrelated businesses.
- **Phone format variants:** no phone in Census has dashes or brackets.
- **A background service worker:** the panel already makes its network calls (Luna) and owns the intake.
- **Debounce and abort on live edits:** the lookup runs on a finished edit, and a sequence number drops stale answers.
- **Automatic dataset-ID replacement:** trusting a catalog search could quietly point the lookup at the wrong table.

## Tests to add

- **`inputs`:**
  - placeholder phones are refused;
  - an 11-digit phone with a leading 1 is kept;
  - a malformed email is refused;
  - `"A&M Trucking, L.L.C."` gives `A M TRUCKING` for search and Verify, `A M` for Find scoring;
  - a core name under 3 letters sends nothing;
  - a DOT with leading zeros is trimmed.
- **`queries`:**
  - a name with `'` is quoted;
  - Find builds no name query without a state;
  - Verify builds one query.
- **`score`:**
  - every combination in the scoring list;
  - the cap at 100;
  - test phone and email separately. With only a state match, a contact on 1 DOT gives High, on 2–5 gives Possible, and on 6 is flagged as shared and adds no points;
  - on 2–5 DOTs, a contact plus a matching name can still give High;
  - a matching contact on a row from another query earns no points or reason when its own search failed, was skipped, returned no rows, omitted that DOT or hit the limit with only 5 distinct DOTs;
  - exact and close name don't add up;
  - Verify's five results, including an exact DBA match with a different legal name, mismatched states, missing names or states, and a close name;
  - EAGLE TRUCKING and EAGLE LOGISTICS in TX score 55 (Possible) in Find and need review in Verify. EAGLE TRUCKING LLC and EAGLE TRUCKING INC in TX confirm.
- **`client`** (fake `fetchImpl`):
  - when phone times out and name search returns the same phone, an exact Find name and state still score 55. A successful email match on that row still adds its own points up to the cap;
  - a 429 is retried once;
  - if all attempted searches time out, the result is `error`;
  - the token is sent only when set.
- **Panel:**
  - Use this USDOT edits `applicant.dot` as an agent edit, clears `noDot`, and Undo restores both;
  - Not this carrier keeps a later run quiet;
  - a city or ZIP edit alone moves a close name and state from 40 (hidden) to 50 (Possible) and back, even after reopening the panel;
  - an applied address correction while a lookup is pending invalidates its response and cached score. An unchanged address leaves the current run alone;
  - both modes display `A`, `I`, `P`, an unknown code and a missing status independently of the match, including a Confirmed but Inactive carrier;
  - nothing is sent when there's nothing to search, or for a personal-auto intake.
- **Usage:** `dot_lookup` keeps `needs-review` distinct from `verified`, uses only the listed registration values and holds no digits run of 5+, no `@` and no name (`ID_LIKE`).
- **No live FMCSA calls in `npm test`.** A script run by hand can check that the dataset IDs and columns are still there.

## Open questions for TNI

1. **Should a High match block filling?** It would apply when the intake says None or "within 60 days", until the agent uses the number or says it isn't the client's. The proposal: no, it's a check like the others.
2. **Use this USDOT and the MC number.** When the intake's MC box is blank, should the button also fill the MC number from the same record, or should that be a second button?
3. **Non-trucking liability quotes leave the USDOT out.** Should the lookup still run for them?
4. **Phase 2 windows.** How recent is a "recent" BIPD cancellation (the earlier draft said 90 days) and a "recent" suspension order (40 days)?
5. **Luna.** Should the agent's answer to a `dot.found` check reach Luna for questions about prior authority or years under own authority?
