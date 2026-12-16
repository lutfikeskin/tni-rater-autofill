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
- **Census already holds the MC number and the active/inactive status.** So the first version needs no Motus queries to show them.

## When it runs

For a commercial-auto intake:

| Intake | Mode | Query |
| --- | --- | --- |
| `applicant.dot` is a valid number | **Verify** | One Census row by `dot_number` |
| Blank, `noDot`, or not a valid number (`id.invalid`) | **Find** | Census by phone, email, and name + state, in parallel |
| None of phone, email or name to search with | None | Nothing is sent |

- **When it runs.** Once when an intake is loaded or opened, and again after the agent changes `applicant.dot`, `.name`, `.phone`, `.email` or `garaging.state` in client details. A finished edit is what starts it, not each keystroke.
- **Stale answers.** Each run carries a sequence number, and an answer to an older run is dropped. There's no debounce.
- **Repeat runs.** A run with the same inputs for the same intake reuses the last answer (in memory, and in `chrome.storage.session` for 30 minutes), so reopening the panel doesn't query again.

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
   - **Name comparison** (exact or close match) ignores the trade words too: ENTERPRISES, TRUCKING, LOGISTICS, TRANSPORT(ATION), EXPRESS, FREIGHT, SERVICES.
   - **A core name of fewer than 3 letters** sends no query.
   - **No state** means no name query. A nationwide search on a name returns many unrelated businesses, and without a state an exact name reaches "Possible" only when the city or ZIP matches too.
4. **Verify.** `dot_number = '<digits, no leading zeros>'`.

- **Timeouts.** Each request times out after 6 s, with one retry after about 400 ms on a 429 or 5xx response.
- **Partial failures.** Find mode uses `Promise.allSettled`. If one query fails, the others' results still count, and the card says which search couldn't run.
- **Shared numbers.** If the phone query returns more than 5 different USDOT numbers, the phone is shared and scores nothing. The same goes for email. The shared value is noted on the card ("this phone is on 15+ registrations"). The `$limit` of 15 is enough to tell, so no extra query is needed.

## Scoring (Find mode)

Candidates are merged by `dot_number`, and each one's score is the sum of its signals below, capped at 100.

| Signal | Points |
| --- | --- |
| Phone or cell is the intake's phone (not shared) | 55 |
| Email is the intake's email (not shared) | 55 |
| Legal or DBA name is exactly the core name | 40 |
| *or else* the names are close: word overlap ≥ 0.75 | 25 |
| Same `phy_state` as the garaging state | 15 |
| Same city, *or* same 5-digit ZIP | 10 |

- **High match** at **70 or more**, **Possible match** from **45 to 69**. Below 45, nothing is shown.
- **A phone or email on 2 to 5 USDOT numbers** still scores, but a carrier found that way is at most a Possible match unless its name is exact or close too. Otherwise the same phone and state would mark several unrelated carriers High. The client may also have registered more than once, so they are still shown.
- **No "weak match" pill.** The earlier draft had one, but an agent can't act on it and it teaches them to ignore the card.
- **Status doesn't change the score.** Whether the number is active or inactive (`status_code`) is shown on the card, not scored.
  - *Inactive* plus a match is still worth seeing: the client may be running under a new entity.
- **The points are a starting guess.** Nobody has tested them on real intakes. An exact name ignores the trade words, so EAGLE TRUCKING and EAGLE LOGISTICS in the same state score 55 and show as Possible. Before release, run Find on past intakes whose USDOT is known, with the number hidden, and count how often the right carrier comes first and how often a wrong one is shown.
- **Some combinations:**
  - phone + state = 70 (High, when the phone is on one USDOT number only);
  - phone alone = 55 (Possible);
  - name + state + city = 65 (Possible);
  - name + state = 55 (Possible);
  - close name + state = 40 (not shown).

**Verify mode** puts the Census row beside the intake:

| Result | When | Shown as |
| --- | --- | --- |
| Confirmed | Name exact or close, same state | Info: "USDOT 1234567 is GOOD TRUCKING LLC, TX, active" |
| Name differs | Not even close, by legal or DBA name | Check: the number may be mistyped or another business's |
| State differs | Name matches, state doesn't | Info: the carrier may have moved; the card shows both states |
| Inactive | `status_code` is I | Info, beside any of the above |
| Not on the register | No row | Check: "FMCSA has no USDOT 1234567"; registered less than 2 days ago, or mistyped |

## In the panel

- **Find mode** adds one intake check, code `dot.found` and path `applicant.dot`, at level `check` for a High match and `info` for a Possible one. It's drawn in step 1's checks with a card that shows:
  - **the badge and reasons:** High match or Possible match, then the reasons in words ("Same phone, same state");
  - **the carrier:** USDOT number, MC number (when `docket1prefix` is MC), legal name and DBA if different, city and state, power units and drivers, Active or Inactive, and when the MCS-150 was last updated;
  - **what it contradicts:** when the intake says None or "within 60 days", one line saying so;
  - **Use this USDOT:** puts the number in `applicant.dot`, exactly as typing it in client details would, so `noDot` clears the same way and `id.invalid` goes. The MC number is left alone (see [open questions](#open-questions-for-tni)). The check becomes info ("You used the USDOT FMCSA found") and offers Undo, as other checked items do;
  - **Open in SAFER:** opens `https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY&query_type=queryCarrierSnapshot&query_param=USDOT&query_string=<n>` in a new tab;
  - **Not this carrier:** marks the check as checked for this intake. A later run that finds the same number doesn't raise it again;
  - **more candidates:** one link, "2 more possible matches", lists them with the same buttons.
- **Verify mode** adds `dot.verified` (info) or `dot.mismatch` / `dot.not-found` (check), with Open in SAFER.
- **While it runs**, the checks' title carries a quiet "Checking FMCSA…".
- **When nothing is found**, there's no check. The panel doesn't need to say it.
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
| `dot_lookup` | `mode` (find / verify), `outcome` (high, possible, none, verified, name-differs, state-differs, not-found, error, skipped), `signals` (the reasons of the best match, e.g. `["phone","state"]`), `candidates` (how many were shown), `shared` (phone and/or email found shared), `inactive`, `ms` |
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
  - core names: `"A&M Trucking, L.L.C."` → search `A M TRUCKING`, compare `A M`;
  - a core name under 3 letters sends nothing;
  - a DOT with leading zeros is trimmed.
- **`queries`:**
  - a name with `'` is quoted;
  - Find builds no name query without a state;
  - Verify builds one query.
- **`score`:**
  - every combination in the scoring list;
  - the cap at 100;
  - a shared phone (6 DOTs) scores nothing and is reported;
  - a phone on 2 to 5 DOTs with the same state is Possible, and High only when the name matches too;
  - exact and close name don't add up;
  - Verify's five results.
- **`client`** (fake `fetchImpl`):
  - one query failing still gives the others' results;
  - a 429 is retried once;
  - a time-out gives `error`;
  - the token is sent only when set.
- **Panel:**
  - Use this USDOT edits `applicant.dot` as an agent edit, clears `noDot`, and Undo restores both;
  - Not this carrier keeps a later run quiet;
  - a stale answer is dropped;
  - nothing is sent when there's nothing to search, or for a personal-auto intake.
- **Usage:** a consistency test that `dot_lookup` holds no digits run of 5+, no `@` and no name (`ID_LIKE`).
- **No live FMCSA calls in `npm test`.** A script run by hand can check that the dataset IDs and columns are still there.

## Open questions for TNI

1. **Should a High match block filling?** It would apply when the intake says None or "within 60 days", until the agent uses the number or says it isn't the client's. The proposal: no, it's a check like the others.
2. **Use this USDOT and the MC number.** When the intake's MC box is blank, should the button also fill the MC number from the same record, or should that be a second button?
3. **Non-trucking liability quotes leave the USDOT out.** Should the lookup still run for them?
4. **Phase 2 windows.** How recent is a "recent" BIPD cancellation (the earlier draft said 90 days) and a "recent" suspension order (40 days)?
5. **Luna.** Should the agent's answer to a `dot.found` check reach Luna for questions about prior authority or years under own authority?
